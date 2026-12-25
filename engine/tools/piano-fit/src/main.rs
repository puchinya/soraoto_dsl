//! Fits the physical data of the concert grand to recordings, with the piano of the product itself.
mod clip;
mod data;
mod fit;
mod measure;

use clip::{played, recorded, write_wav, Clip, Result, RATE};
use data::File;
use fit::{fit, parallel, Bench, Cell};
use measure::{Kind, Ruler, WINDOWS};
use soraoto_grand_piano::Data;
use std::{collections::HashMap, path::PathBuf, time::Instant};

const USAGE: &str = "usage: piano-fit compare|fit|listen [options]
  compare  how far the piano is from the recordings
  fit      fits --fields and writes --out
  listen   writes a WAV file to --out: each note recorded, then played
options
  --samples DIR       FLAC files of Salamander Grand Piano V3, or $SALAMANDER_SAMPLES
  --data FILE         start of the fit (the data of the product)
  --out FILE          result (build/piano-fit/grand-piano.json, or listen.wav)
  --fields A,B        what to fit, by the beginning of the name, such as hammer or partial.port_db
  --keys A,B          only these keys of 21, 24, ... 108
  --velocities A,B    MIDI velocities (31,54,77,109)
  --windows 1|2|3     listens to 0.5, 1.5 or 3.5 s (3)
  --release           also fits the sound after the release; needed for the dampers
  --rounds N          how often the slopes are measured (3)
  --hold X            weight of staying at the start (1)
  --hold-out          every third key is only judged
  --threads N         (two less than there are)";

/// Mean error of a kind of number, fitted and held out.
fn report(bench: &Bench, got: &[Vec<f64>], label: &str) {
    let mean = |held: bool, kinds: &[Kind]| {
        let (mut sum, mut count) = (0.0, 0);
        for (cell, got) in bench.cells.iter().zip(got).filter(|(c, _)| c.held_out == held) {
            for i in (0..got.len()).filter(|i| kinds.contains(&cell.kinds[*i]) && cell.slack[*i].is_finite()) {
                (sum, count) = (sum + (got[i] - cell.wanted[i]).abs(), count + 1);
            }
        }
        if count > 0 { format!("{:.2}", sum / count as f64) } else { "-".into() }
    };
    for held in [false, true].into_iter().filter(|h| bench.cells.iter().any(|c| c.held_out == *h)) {
        let each = |kind: fn(usize) -> Kind| (0..bench.windows).map(|w| mean(held, &[kind(w)])).collect::<Vec<_>>().join(" ");
        println!(
            "{label}{}: level {} | bands {} | partials {} | knock {} | balance {} | release {} dB | pitch {} cents",
            if held { " (held out)" } else { "" },
            each(Kind::Level),
            each(Kind::Band),
            mean(held, &[Kind::Partial]),
            mean(held, &[Kind::Knock]),
            mean(held, &[Kind::Balance]),
            mean(held, &[Kind::Release]),
            mean(held, &[Kind::Pitch])
        );
    }
}

/// One line for each key: level errors by window and velocity, then the mean error of the partials.
fn table(bench: &Bench, got: &[Vec<f64>]) {
    println!("key: level of the piano minus the recording, dB, a column for each velocity | next window ... | mean error of the partials");
    let mut keys: Vec<usize> = bench.cells.iter().map(|c| c.key).collect();
    keys.dedup();
    for key in keys {
        let cells = || bench.cells.iter().zip(got).filter(|(c, _)| c.key == key && c.velocity.is_some());
        print!("{key:3}");
        for w in 0..bench.windows {
            print!(" |");
            for (cell, got) in cells() {
                let i = cell.kinds.iter().position(|k| *k == Kind::Level(w)).unwrap();
                if cell.slack[i].is_finite() { print!("{:6.1}", got[i] - cell.wanted[i]) } else { print!("     -") }
            }
        }
        let off: Vec<f64> = cells().flat_map(|(c, g)| (0..g.len()).filter(|i| c.kinds[*i] == Kind::Partial && c.slack[*i].is_finite()).map(|i| (g[i] - c.wanted[i]).abs()).collect::<Vec<_>>()).collect();
        if off.is_empty() { println!(" |   -") } else { println!(" | {:.1}", off.iter().sum::<f64>() / off.len() as f64) }
    }
}

/// Adds the mean difference to the recordings: they fill the scale, the product leaves room for chords.
fn level_out(cells: &mut [Cell], got: &[Vec<f64>]) -> f64 {
    let first = |c: &Cell| c.kinds.iter().position(|k| *k == Kind::Level(0));
    let off: Vec<f64> = cells.iter().zip(got).filter_map(|(c, g)| first(c).map(|i| g[i] - c.wanted[i])).collect();
    let offset = off.iter().sum::<f64>() / off.len() as f64;
    for cell in cells {
        for (wanted, kind) in cell.wanted.iter_mut().zip(&cell.kinds) {
            if !matches!(kind, Kind::Balance | Kind::Pitch | Kind::Release) {
                *wanted += offset;
            }
        }
    }
    offset
}

fn main() -> Result<()> {
    let mut args = std::env::args().skip(1);
    let command = args.next().unwrap_or_default();
    if !["compare", "fit", "listen"].contains(&command.as_str()) {
        println!("{USAGE}\nfields: {}", data::fittable().collect::<Vec<_>>().join(" "));
        return Err("no such command".into());
    }
    let mut options = HashMap::new();
    while let Some(name) = args.next() {
        let name = name.strip_prefix("--").ok_or(format!("unknown argument {name}"))?.to_string();
        if !["samples", "data", "out", "fields", "keys", "velocities", "windows", "release", "rounds", "hold", "hold-out", "threads"].contains(&name.as_str()) {
            return Err(format!("unknown option --{name}\n{USAGE}").into());
        }
        let value = if ["release", "hold-out"].contains(&name.as_str()) { String::new() } else { args.next().ok_or(format!("--{name} needs a value"))? };
        options.insert(name, value);
    }
    let get = |name: &str, default: &str| options.get(name).cloned().unwrap_or(default.into());
    let list = |name: &str, default: &str| get(name, default).split(',').map(|x| x.parse::<usize>()).collect::<std::result::Result<Vec<_>, _>>().map_err(|e| format!("--{name}: {e}"));

    let engine = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..").canonicalize()?;
    let root = engine.parent().unwrap();
    let crate_dir = engine.join("crates/soraoto-grand-piano");
    let start = options.get("data").map_or(crate_dir.join("grand-piano.json"), PathBuf::from);
    let out = options.get("out").map_or(root.join("build/piano-fit").join(if command == "listen" { "listen.wav" } else { "grand-piano.json" }), PathBuf::from);
    let samples = options.get("samples").map(PathBuf::from).or(std::env::var_os("SALAMANDER_SAMPLES").map(PathBuf::from)).ok_or("where are the recordings? --samples DIR")?;
    let every: Vec<String> = (21..=108).step_by(3).map(|k| k.to_string()).collect();
    let keys = list("keys", &every.join(","))?;
    if keys.iter().any(|k| !(21..=108).contains(k) || k % 3 != 0) || keys.windows(2).any(|k| k[0] >= k[1]) {
        return Err("--keys: recorded are 21, 24, ... 108, in rising order".into());
    }
    let velocities = list("velocities", "31,54,77,109")?;
    if velocities.iter().any(|v| !(1..=127).contains(v)) {
        return Err("--velocities: 1 to 127".into());
    }
    let windows: usize = get("windows", "3").parse()?;
    if !(1..=WINDOWS.len()).contains(&windows) {
        return Err("--windows: 1, 2 or 3".into());
    }
    let threads: usize = get("threads", &std::thread::available_parallelism()?.get().saturating_sub(2).max(1).to_string()).parse()?;
    let (mut file, data) = File::read(&start)?;
    let preset = data::preset(&root.join("wasm/plugins/dsp/super-synth/presets.json"))?;
    let mut parameters = Vec::new();
    if command == "fit" {
        let fields: Vec<String> = options.get("fields").ok_or(format!("--fields: some of {}", data::fittable().collect::<Vec<_>>().join(" ")))?.split(',').map(String::from).collect();
        parameters = data::parameters(&data, &fields)?;
    }
    if let Some(dir) = out.parent() {
        std::fs::create_dir_all(dir)?;
    }

    let rulers: Vec<Ruler> = (21..=108).step_by(3).map(|k| Ruler::new(&data, k)).collect();
    let notes: Vec<(usize, u8)> = keys.iter().flat_map(|k| velocities.iter().map(|v| (*k, *v as u8))).collect();
    let recordings: Vec<Clip> = parallel(threads, notes.len(), |i| recorded(&samples, notes[i].0, notes[i].1, Bench::frames(windows))).into_iter().collect::<Result<_>>()?;
    let mut cells: Vec<Cell> = parallel(threads, notes.len(), |i| {
        let (key, velocity) = notes[i];
        let ruler = &rulers[(key - 21) / 3];
        let (wanted, slack) = ruler.measure(&recordings[i], windows);
        let held_out = options.contains_key("hold-out") && (key - 21) / 3 % 3 == 1;
        Cell { key, velocity: Some(velocity), kinds: ruler.kinds(windows, false), wanted, slack, held_out }
    });
    if options.contains_key("release") {
        let releases: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(crate_dir.join("recordings/release.json"))?)?;
        for key in &keys {
            if let Some(levels) = releases["keys"][key.to_string()].as_array() {
                let wanted: Vec<f64> = levels.iter().filter_map(|x| x.as_f64()).collect();
                cells.push(Cell { key: *key, velocity: None, kinds: vec![Kind::Release; 4], wanted, slack: vec![3.0, 4.0, 5.0, 6.0], held_out: false });
            }
        }
        cells.sort_by_key(|c| c.key);
    }
    let mut bench = Bench { preset, rulers, cells, windows, threads };
    let clock = Instant::now();
    let got = bench.all(&data);
    let offset = level_out(&mut bench.cells, &got);
    println!("{} recordings, {:.1} dB louder than the piano; one version of the piano takes {:.1} s", notes.len(), -offset, clock.elapsed().as_secs_f64());
    report(&bench, &got, "start");
    match command.as_str() {
        "compare" => table(&bench, &got),
        "listen" => {
            let gain = 10f64.powf(offset / 20.0) as f32;
            let length = Bench::frames(windows);
            let plays = parallel(threads, notes.len(), |i| played(&data, &preset, notes[i].0, &[(notes[i].1, length)], None).pop().unwrap());
            let mut clip = Clip::new();
            for (recording, play) in recordings.iter().zip(&plays) {
                for (sound, gain) in [(recording, gain), (play, 1.0)] {
                    clip.extend(sound.iter().enumerate().map(|(i, x)| x.map(|x| x * gain * ((length - i) as f32 / 4800.0).min(1.0))));
                    clip.extend(vec![[0.0; 2]; RATE / 4]);
                }
            }
            let top = clip.iter().flatten().fold(0.0f32, |a, x| a.max(x.abs()));
            clip.iter_mut().flatten().for_each(|x| *x *= 0.7 / top);
            write_wav(&out, &clip)?;
            println!("{}", out.display());
        }
        _ => {
            let mut last = got;
            let mut failed = None;
            fit(&bench, &data, &parameters, get("rounds", "3").parse()?, get("hold", "1").parse()?, |data: &Data, got| {
                last = got.to_vec();
                failed = file.write(&out, data).err();
            });
            if let Some(e) = failed {
                return Err(e);
            }
            report(&bench, &last, "end");
            table(&bench, &last);
            println!("{}", out.display());
        }
    }
    Ok(())
}
