//! Damped least squares on notes of the real piano: every change of a number is rendered and measured.
use crate::{
    clip::{played, Clip, Preset, RATE},
    data::Parameter,
    measure::{released, Kind, Ruler, RELEASE_FRAMES, WINDOWS},
};
use soraoto_grand_piano::Data;
use std::{
    sync::{
        atomic::{AtomicUsize, Ordering},
        Mutex,
    },
    time::Instant,
};

/// Velocity of the recorded releases.
pub const RELEASE_VELOCITY: u8 = 91;

/// One recorded note, or the release of a key.
pub struct Cell {
    pub key: usize,
    /// None: the release.
    pub velocity: Option<u8>,
    pub kinds: Vec<Kind>,
    pub wanted: Vec<f64>,
    /// How much each number may be off.
    pub slack: Vec<f64>,
    /// Only judged, not fitted.
    pub held_out: bool,
}

pub struct Bench {
    pub preset: Preset,
    pub rulers: Vec<Ruler>,
    pub cells: Vec<Cell>,
    pub windows: usize,
    pub threads: usize,
}

/// For each cell what the piano gives, or None where it was not asked for.
type Taken = Vec<Option<Vec<f64>>>;

/// Runs `job` for 0..count on some threads and returns the results in order.
pub fn parallel<T: Send>(threads: usize, count: usize, job: impl Fn(usize) -> T + Sync) -> Vec<T> {
    let (next, out) = (AtomicUsize::new(0), Mutex::new((0..count).map(|_| None).collect::<Vec<_>>()));
    std::thread::scope(|scope| {
        for _ in 0..threads.min(count) {
            scope.spawn(|| loop {
                let i = next.fetch_add(1, Ordering::Relaxed);
                if i >= count {
                    break;
                }
                let done = job(i);
                out.lock().unwrap()[i] = Some(done);
            });
        }
    });
    out.into_inner().unwrap().into_iter().map(Option::unwrap).collect()
}

impl Bench {
    pub fn frames(windows: usize) -> usize {
        (WINDOWS[windows - 1].1 * RATE as f64) as usize
    }

    /// The same notes from several versions of the data. `asked` says which cells of a version are of interest.
    fn take(&self, versions: &[Data], asked: impl Fn(usize, &Cell) -> bool) -> Vec<Taken> {
        let mut jobs: Vec<(usize, usize, Vec<usize>)> = Vec::new();
        for v in 0..versions.len() {
            for (c, cell) in self.cells.iter().enumerate().filter(|(_, c)| asked(v, c)) {
                match jobs.last_mut() {
                    Some((version, key, cells)) if (*version, *key) == (v, cell.key) => cells.push(c),
                    _ => jobs.push((v, cell.key, vec![c])),
                }
            }
        }
        let done = parallel(self.threads, jobs.len(), |j| {
            let (v, key, cells) = &jobs[j];
            let (rest, notes): (Vec<usize>, Vec<usize>) = cells.iter().partition(|c| self.cells[**c].velocity.is_none());
            let mut out = Vec::new();
            if !notes.is_empty() {
                let list: Vec<_> = notes.iter().map(|c| (self.cells[*c].velocity.unwrap(), Self::frames(self.windows))).collect();
                let clips: Vec<Clip> = played(&versions[*v], &self.preset, *key, &list, None);
                out.extend(notes.iter().zip(&clips).map(|(c, clip)| (*c, self.rulers[(key - 21) / 3].measure(clip, self.windows).0)));
            }
            for c in rest {
                out.push((c, released(&played(&versions[*v], &self.preset, *key, &[(RELEASE_VELOCITY, RELEASE_FRAMES)], Some(RATE))[0])));
            }
            out
        });
        let mut out: Vec<Taken> = versions.iter().map(|_| self.cells.iter().map(|_| None).collect()).collect();
        for (job, results) in jobs.iter().zip(done) {
            for (c, values) in results {
                out[job.0][c] = Some(values);
            }
        }
        out
    }

    pub fn all(&self, data: &Data) -> Vec<Vec<f64>> {
        self.take(std::slice::from_ref(data), |_, _| true).pop().unwrap().into_iter().map(Option::unwrap).collect()
    }

    /// Numbers off, in units of their slack. No more than 25 dB counts.
    fn residuals(cell: &Cell, got: &[f64]) -> Vec<f64> {
        got.iter().zip(&cell.wanted).zip(&cell.slack).map(|((got, wanted), slack)| if slack.is_finite() { (got - wanted).clamp(-25.0, 25.0) / slack } else { 0.0 }).collect()
    }

    fn cost(&self, got: &[Vec<f64>], x: &[f64], hold: f64) -> f64 {
        // Beyond 1.5 a deviation counts linearly: single oddities of a recording must not rule.
        let each = |r: f64| if r.abs() > EDGE { EDGE * (2.0 * r.abs() - EDGE) } else { r * r };
        let notes: f64 = self.cells.iter().zip(got).filter(|(c, _)| !c.held_out).flat_map(|(c, g)| Self::residuals(c, g)).map(each).sum();
        notes + hold * x.iter().map(|x| x * x).sum::<f64>()
    }
}

const EDGE: f64 = 1.5;
/// Step of a derivative, as a share of the freedom.
const STEP: f64 = 0.1;

pub fn applied(data: &Data, parameters: &[Parameter], x: &[f64]) -> Data {
    let mut data = data.clone();
    for (p, x) in parameters.iter().zip(x) {
        data.values_mut()[p.index] = p.value(*x);
    }
    data
}

/// Numbers that change different notes share one version of the data.
fn groups(parameters: &[Parameter], cells: &[Cell]) -> Vec<Vec<usize>> {
    let mut out: Vec<(Vec<bool>, Vec<usize>)> = Vec::new();
    for (i, p) in parameters.iter().enumerate() {
        let reach: Vec<bool> = cells.iter().map(|c| p.reaches(c.key, c.velocity.unwrap_or(RELEASE_VELOCITY))).collect();
        match out.iter_mut().find(|(used, _)| !used.iter().zip(&reach).any(|(a, b)| *a && *b)) {
            Some((used, members)) => {
                used.iter_mut().zip(&reach).for_each(|(a, b)| *a |= b);
                members.push(i);
            }
            None => out.push((reach, vec![i])),
        }
    }
    out.into_iter().map(|g| g.1).collect()
}

/// Of one cell: which numbers change it, and the change of every residual for each of them.
struct Slopes {
    parameters: Vec<usize>,
    columns: Vec<Vec<f64>>,
}

/// Solves the symmetric system in place. False if it is not positive.
fn solve(a: &mut [Vec<f64>], b: &mut [f64]) -> bool {
    let n = b.len();
    for i in 0..n {
        let (above, rest) = a.split_at_mut(i);
        let row = &mut rest[0];
        for j in 0..i {
            let s: f64 = row[..j].iter().zip(&above[j][..j]).map(|(x, y)| x * y).sum();
            row[j] = (row[j] - s) / above[j][j];
        }
        let d = row[i] - row[..i].iter().map(|x| x * x).sum::<f64>();
        if d.is_nan() || d <= 0.0 {
            return false;
        }
        row[i] = d.sqrt();
        b[i] = (b[i] - row[..i].iter().zip(&*b).map(|(x, y)| x * y).sum::<f64>()) / row[i];
    }
    for i in (0..n).rev() {
        b[i] /= a[i][i];
        for j in 0..i {
            b[j] -= a[i][j] * b[i];
        }
    }
    true
}

/// `hold` is the weight of staying at the start. `keep` gets every improvement.
pub fn fit(bench: &Bench, data: &Data, parameters: &[Parameter], rounds: usize, hold: f64, mut keep: impl FnMut(&Data, &[Vec<f64>])) {
    let clock = Instant::now();
    let n = parameters.len();
    let groups = groups(parameters, &bench.cells);
    let fitted = |c: &Cell| !c.held_out;
    println!("{n} numbers, {} versions of the piano for each round", groups.len());
    let mut x = vec![0.0; n];
    let mut got = bench.all(data);
    let mut cost = bench.cost(&got, &x, hold);
    let mut damping = 1e-2;
    println!("start: cost {cost:.1}");
    for round in 1..=rounds {
        let before = cost;
        // A limit on the upper side is approached from below.
        let steps: Vec<f64> = (0..n).map(|i| if parameters[i].value(x[i] + STEP) == parameters[i].value(x[i]) { -STEP } else { STEP }).collect();
        let versions: Vec<Data> = groups
            .iter()
            .map(|g| {
                let mut z = x.clone();
                g.iter().for_each(|i| z[*i] += steps[*i]);
                applied(data, parameters, &z)
            })
            .collect();
        let reaches = |i: usize, c: &Cell| parameters[i].reaches(c.key, c.velocity.unwrap_or(RELEASE_VELOCITY));
        let taken = bench.take(&versions, |v, c| fitted(c) && groups[v].iter().any(|i| reaches(*i, c)));
        let mut slopes: Vec<Slopes> = bench
            .cells
            .iter()
            .enumerate()
            .map(|(c, cell)| {
                let mut out = Slopes { parameters: Vec::new(), columns: Vec::new() };
                if fitted(cell) {
                    let now = Bench::residuals(cell, &got[c]);
                    for (g, taken) in groups.iter().zip(&taken) {
                        if let Some(i) = g.iter().find(|i| reaches(**i, cell)) {
                            let moved = Bench::residuals(cell, taken[c].as_ref().unwrap());
                            out.parameters.push(*i);
                            out.columns.push(moved.iter().zip(&now).map(|(a, b)| (a - b) / steps[*i]).collect());
                        }
                    }
                }
                out
            })
            .collect();
        println!("round {round}: slopes after {:.0} s", clock.elapsed().as_secs_f64());

        // Steps with these slopes, corrected by what each step showed, as long as they help.
        for _ in 0..6 {
            let (mut a, mut b) = (vec![vec![0.0; n]; n], vec![0.0; n]);
            for (c, s) in slopes.iter().enumerate().filter(|(_, s)| !s.parameters.is_empty()) {
                let r = Bench::residuals(&bench.cells[c], &got[c]);
                let w: Vec<f64> = r.iter().map(|r| if r.abs() > EDGE { EDGE / r.abs() } else { 1.0 }).collect();
                for (i, column) in s.parameters.iter().zip(&s.columns) {
                    let weighted: Vec<f64> = column.iter().zip(&w).map(|(j, w)| j * w).collect();
                    b[*i] -= weighted.iter().zip(&r).map(|(j, r)| j * r).sum::<f64>();
                    for (k, other) in s.parameters.iter().zip(&s.columns).filter(|(k, _)| *k <= i) {
                        a[*i][*k] += weighted.iter().zip(other).map(|(x, y)| x * y).sum::<f64>();
                    }
                }
            }
            for i in 0..n {
                a[i][i] += hold;
                b[i] -= hold * x[i];
            }
            let mut better = None;
            for _ in 0..5 {
                let (mut m, mut d) = (a.clone(), b.clone());
                (0..n).for_each(|i| m[i][i] += damping * (a[i][i] + 0.1));
                if solve(&mut m, &mut d) {
                    let z: Vec<f64> = x.iter().zip(&d).map(|(x, d)| x + d).collect();
                    let new = bench.all(&applied(data, parameters, &z));
                    let c = bench.cost(&new, &z, hold);
                    if c < cost {
                        better = Some((z, d, new, c));
                        break;
                    }
                }
                damping *= 5.0;
            }
            let Some((z, d, new, c)) = better else { break };
            for ((cell, s), (old, new)) in bench.cells.iter().zip(&mut slopes).zip(got.iter().zip(&new)) {
                let size: f64 = s.parameters.iter().map(|i| d[*i] * d[*i]).sum();
                if size < 1e-12 {
                    continue;
                }
                let (old, new) = (Bench::residuals(cell, old), Bench::residuals(cell, new));
                let missed: Vec<f64> = (0..old.len()).map(|k| new[k] - old[k] - s.parameters.iter().zip(&s.columns).map(|(i, j)| j[k] * d[*i]).sum::<f64>()).collect();
                for (i, column) in s.parameters.iter().zip(&mut s.columns) {
                    column.iter_mut().zip(&missed).for_each(|(j, m)| *j += m * d[*i] / size);
                }
            }
            let gain = (cost - c) / cost;
            (x, got, cost) = (z, new, c);
            damping = (damping / 4.0).max(1e-6);
            println!("  cost {cost:.1} after {:.0} s", clock.elapsed().as_secs_f64());
            keep(&applied(data, parameters, &x), &got);
            if gain < 0.005 {
                break;
            }
        }
        if before - cost < 0.01 * before {
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::parameters;
    use soraoto_grand_piano::DATA;

    #[test]
    fn solves() {
        let (mut a, mut b) = (vec![vec![4.0, 0.0], vec![2.0, 3.0]], vec![10.0, 11.0]);
        assert!(solve(&mut a, &mut b) && (b[0] - 1.0).abs() < 1e-12 && (b[1] - 3.0).abs() < 1e-12);
        assert!(!solve(&mut [vec![-1.0]], &mut [1.0]));
    }

    /// The piano itself stands for the recordings. Data that were moved away from its own come back.
    #[test]
    fn finds_the_data_of_the_piano() {
        let preset = crate::data::preset(std::path::Path::new("../../../wasm/plugins/dsp/super-synth/presets.json")).unwrap();
        let rulers: Vec<Ruler> = (21..=108).step_by(3).map(|k| Ruler::new(&DATA, k)).collect();
        let cells = [57, 60, 63].into_iter().flat_map(|key| [40, 100].map(|v| (key, v))).map(|(key, velocity)| {
            let clip = played(&DATA, &preset, key, &[(velocity, Bench::frames(1))], None).pop().unwrap();
            let (wanted, slack) = rulers[(key - 21) / 3].measure(&clip, 1);
            Cell { key, velocity: Some(velocity), kinds: rulers[(key - 21) / 3].kinds(1, false), wanted, slack, held_out: false }
        });
        let bench = Bench { preset, cells: cells.collect(), rulers, windows: 1, threads: 4 };
        let mut moved = DATA.clone();
        // The hammer at MIDI 57, and the second and third partial of MIDI 60.
        moved.hammer_mass_kg[4] *= 1.3;
        moved.partial_port_db[13][1] += 4.0;
        moved.partial_port_db[13][2] -= 3.0;
        let all = parameters(&moved, &["hammer.mass".into(), "partial.port".into()]).unwrap();
        let own = moved.values().iter().zip(DATA.values()).map(|(a, b)| a != b).collect::<Vec<_>>();
        let chosen: Vec<_> = all.into_iter().filter(|p| own[p.index]).collect();
        assert_eq!(chosen.len(), 3);
        let mut found = moved.clone();
        fit(&bench, &moved, &chosen, 2, 1e-3, |data, _| found = data.clone());
        assert!((found.hammer_mass_kg[4] / DATA.hammer_mass_kg[4] - 1.0).abs() < 0.02, "{}", found.hammer_mass_kg[4]);
        for n in [1, 2] {
            assert!((found.partial_port_db[13][n] - DATA.partial_port_db[13][n]).abs() < 0.2, "{}", found.partial_port_db[13][n]);
        }
    }
}
