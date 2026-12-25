//! Notes to compare: from the recordings and from the piano of the product.
use soraoto_grand_piano::{tuned, Data, GrandPiano, Settings};
use std::{
    alloc,
    io::Read,
    path::Path,
    process::{Command, Stdio},
};

pub const RATE: usize = 48000;
/// Left and right, from the onset.
pub type Clip = Vec<[f32; 2]>;
pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

/// Highest MIDI velocity of each layer of the recordings.
const LAYERS: [u8; 16] = [26, 34, 36, 43, 46, 50, 56, 64, 72, 80, 88, 96, 104, 112, 120, 127];
/// Two recordings are faulty; their neighbours take their place.
const REPLACED: [(usize, usize); 2] = [(30, 33), (48, 45)];

/// A recorded note of Salamander Grand Piano V3. `samples` holds its FLAC files.
pub fn recorded(samples: &Path, key: usize, velocity: u8, frames: usize) -> Result<Clip> {
    let source = REPLACED.iter().find(|r| r.0 == key).map_or(key, |r| r.1);
    let ratio = ((key as f64 - source as f64) / 12.0).exp2();
    let layer = LAYERS.iter().position(|top| velocity <= *top).ok_or("velocity above 127")? + 1;
    let name = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"][source % 12];
    let file = samples.join(format!("{name}{}v{layer}.flac", source / 12 - 1));
    let mut decoder = Command::new("flac")
        .args(["-dcs", "--force-raw-format", "--endian=little", "--sign=signed"])
        .arg(&file)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("flac: {e}"))?;
    let wanted = (frames as f64 * ratio.max(1.0)) as usize + RATE / 4;
    let mut bytes = Vec::new();
    decoder.stdout.take().unwrap().take(6 * wanted as u64).read_to_end(&mut bytes)?;
    // It may still have samples to write.
    let _ = decoder.kill();
    decoder.wait()?;
    if bytes.is_empty() {
        return Err(format!("cannot decode {}", file.display()).into());
    }
    let sample = |b: &[u8]| i32::from_le_bytes([0, b[0], b[1], b[2]]) as f32 / 2147483648.0;
    let clip: Clip = bytes.chunks_exact(6).map(|b| [sample(&b[..3]), sample(&b[3..])]).collect();
    let clip = if ratio == 1.0 { clip } else { resampled(&clip, ratio) };
    Ok(from_onset(clip, frames))
}

/// Plays `ratio` times as fast.
fn resampled(x: &Clip, ratio: f64) -> Clip {
    const REACH: isize = 32;
    let cutoff = (1.0 / ratio).min(1.0);
    (0..(x.len() as f64 / ratio) as usize)
        .map(|i| {
            let at = i as f64 * ratio;
            let mut out = [0.0f64; 2];
            for j in at as isize - REACH + 1..=at as isize + REACH {
                let (Some(s), d) = (x.get(j as usize), (j as f64 - at) * std::f64::consts::PI) else { continue };
                let sinc = if d.abs() < 1e-9 { cutoff } else { (d * cutoff).sin() / d };
                let w = sinc * (0.5 + 0.5 * (d / (REACH + 1) as f64).cos());
                (out[0], out[1]) = (out[0] + w * s[0] as f64, out[1] + w * s[1] as f64);
            }
            out.map(|x| x as f32)
        })
        .collect()
}

/// Starts where the energy of 2 ms reaches 2% of its greatest value within half a second.
fn from_onset(clip: Clip, frames: usize) -> Clip {
    let power = |x: &[f32; 2]| (x[0] * x[0] + x[1] * x[1]) as f64;
    let mut sum = 0.0;
    let energy: Vec<f64> = (0..clip.len().min(RATE / 2))
        .map(|i| {
            sum += power(&clip[i]) - if i >= 96 { power(&clip[i - 96]) } else { 0.0 };
            sum
        })
        .collect();
    let top = energy.iter().fold(0.0f64, |a, b| a.max(*b));
    let onset = energy.iter().position(|e| *e >= 0.02 * top).unwrap_or(0);
    let mut clip = clip[onset..].to_vec();
    clip.resize(frames, [0.0; 2]);
    clip
}

/// How the preset `concert_grand` sets the piano.
#[derive(Copy, Clone)]
pub struct Preset {
    pub settings: Settings,
    pub hardness: f32,
}

/// Notes of the product's piano built from `data`: each velocity with its length in frames, released after `release`.
pub fn played(data: &Data, preset: &Preset, key: usize, notes: &[(u8, usize)], release: Option<usize>) -> Vec<Clip> {
    const BLOCK: usize = 128;
    tuned(data, || {
        let layout = alloc::Layout::new::<GrandPiano>();
        // SAFETY: the type is `Zeroed`, and the box owns memory of its layout.
        let mut piano = unsafe {
            let memory = alloc::alloc_zeroed(layout);
            if memory.is_null() {
                alloc::handle_alloc_error(layout);
            }
            Box::from_raw(memory.cast::<GrandPiano>())
        };
        piano.init(RATE as f64, true);
        piano.set(preset.settings);
        piano.set_oversampling(0);
        let bit = 1u128 << (key - 21);
        let one = |(velocity, frames): &(u8, usize)| {
            piano.silence();
            // The new coefficients of all keys are ready before the note.
            for _ in 0..RATE / 50 {
                piano.next();
            }
            piano.strike(key as f32, *velocity as f32 / 127.0, preset.hardness);
            let mut clip = Vec::with_capacity(frames + RATE / 50);
            for i in 0..frames + RATE / 50 {
                if i % BLOCK == 0 {
                    let keys = if release.is_some_and(|at| i >= at) { 0 } else { bit };
                    piano.hold(keys, keys, BLOCK as f32 / RATE as f32);
                }
                clip.push(piano.next());
            }
            clip
        };
        notes.iter().map(one).zip(notes).map(|(clip, note)| if release.is_some() { clip } else { from_onset(clip, note.1) }).collect()
    })
}

/// 16-bit stereo WAV.
pub fn write_wav(path: &Path, clip: &Clip) -> Result<()> {
    let bytes = 4 * clip.len() as u32;
    let mut out = Vec::with_capacity(44 + bytes as usize);
    out.extend(b"RIFF");
    out.extend((36 + bytes).to_le_bytes());
    out.extend(b"WAVEfmt ");
    out.extend(16u32.to_le_bytes());
    [1u16, 2].iter().for_each(|x| out.extend(x.to_le_bytes()));
    [RATE as u32, 4 * RATE as u32].iter().for_each(|x| out.extend(x.to_le_bytes()));
    [4u16, 16].iter().for_each(|x| out.extend(x.to_le_bytes()));
    out.extend(b"data");
    out.extend(bytes.to_le_bytes());
    clip.iter().flatten().for_each(|x| out.extend(((x.clamp(-1.0, 1.0) * 32767.0).round() as i16).to_le_bytes()));
    Ok(std::fs::write(path, out)?)
}
