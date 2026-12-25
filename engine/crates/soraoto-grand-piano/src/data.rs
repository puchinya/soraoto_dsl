//! The measured data and what follows from it for one key.
use soraoto_dsp::math64::{exp, ln};

include!(concat!(env!("OUT_DIR"), "/data.rs"));

pub const KEYS: usize = 88;
/// MIDI key of the lowest string.
pub const LOWEST: usize = 21;
/// Inharmonicity setting at which the strings are as stiff as the measured ones.
pub const NOMINAL_STIFFNESS: f64 = 0.06597007256584347;

/// Straight lines through the points; the ends continue flat.
pub fn table(x: &[f64], y: &[f64], at: f64) -> f64 {
    lines(x, y, at, |a, b, t| a + t * (b - a))
}
/// The same with straight lines for the logarithm.
pub fn table_log(x: &[f64], y: &[f64], at: f64) -> f64 {
    lines(x, y, at, |a, b, t| exp(ln(a) + t * (ln(b) - ln(a))))
}
fn lines(x: &[f64], y: &[f64], at: f64, mix: impl Fn(f64, f64, f64) -> f64) -> f64 {
    if at <= x[0] {
        return y[0];
    }
    match x.iter().position(|x| at <= *x) {
        Some(i) => mix(y[i - 1], y[i], (at - x[i - 1]) / (x[i] - x[i - 1])),
        None => y[x.len() - 1],
    }
}

/// Every third key was measured: the rows around a key and how far it is from the first.
pub fn rows(key: usize, count: usize) -> (usize, usize, f64) {
    let a = key / 3;
    (a, (a + 1).min(count - 1), (key % 3) as f64 / 3.0)
}
pub fn between(y: &[f64; 30], key: usize) -> f64 {
    let (a, b, t) = rows(key, 30);
    y[a] * (1.0 - t) + y[b] * t
}
pub fn db(x: f64) -> f64 {
    exp(x * core::f64::consts::LN_10 / 20.0)
}

/// Index of the key nearest to a pitch.
pub fn key_of(pitch: f32) -> usize {
    ((pitch as f64 + 0.5) as usize).clamp(LOWEST, LOWEST + KEYS - 1) - LOWEST
}
/// The top keys have no damper.
pub fn has_damper(key: usize) -> bool {
    key + LOWEST <= STRING_DAMPER_LAST_KEY as usize
}
/// A piano's bass is tuned a little flat and its treble a little sharp, so that its stiff strings agree. In semitones.
pub fn stretch(key: usize) -> f64 {
    table(&STRING_STRETCH_KEY, &STRING_STRETCH_CENTS, (key + LOWEST) as f64) / 100.0
}
pub fn hz(semitones_from_a4: f64) -> f64 {
    440.0 * exp(semitones_from_a4 * core::f64::consts::LN_2 / 12.0)
}
/// Row of the unison tables: the nearest measured key with as many strings (36, 39, ... 108).
pub fn unison_row(key: usize) -> usize {
    let midi = key + LOWEST;
    if (45..48).contains(&midi) { 3 } else { (midi.saturating_sub(35) / 3).min(24) }
}
