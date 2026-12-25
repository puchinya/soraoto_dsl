use crate::{lerp, soften, Play, State, Tuning};
use soraoto_dsp::{rng::Noise, simd::F32x4};

/// A plucked string: noise that goes round in a delay line as long as its period, and the body it rests on.
#[derive(Copy, Clone)]
pub struct Pluck {
    rate: f32,
    pick_position: f32,
    hardness: f32,
    /// Share of the next sample in the loop: the low-pass of the bridge.
    bridge: f32,
    loss: f32,
    body: Tuning,
    body_mix: f32,
    sympathetic: f32,
}

/// How long the string of a note is.
#[derive(Copy, Clone, PartialEq)]
pub enum Tuned {
    /// Follows the pitch.
    Exactly,
    /// A whole number of samples, fixed when the note begins.
    ToWholeSamples,
}

/// Where a string is in its delay line.
#[derive(Copy, Clone)]
pub struct Position {
    write: usize,
    /// None: follows the pitch.
    fixed: Option<usize>,
}

impl Position {
    pub const START: Self = Self { write: 0, fixed: None };
}

/// Neighbours an interpolated read needs on each side.
const MARGIN: usize = 3;
const LOWEST: f32 = 20.0;

impl Pluck {
    /// Pick position, hardness, damping, dispersion, body size, body mix, sympathetic resonance, loss at the bridge.
    pub fn new([pick_position, hardness, damping, dispersion, size, body_mix, sympathetic, bridge]: [f32; 8], rate: f32) -> Self {
        let d = (damping + bridge * 0.28).clamp(0.0, 1.0);
        let stiffness = (1.0 - dispersion * 0.45).clamp(0.0, 1.0);
        Self {
            rate,
            pick_position,
            hardness,
            bridge: (0.1 + d * 0.82) * (1.0 - stiffness * 0.1) * 0.5,
            loss: 0.99988 - d * 0.014,
            body: Tuning::fixed([lerp(105.0, 250.0, size), lerp(300.0, 720.0, size), 20.0, 20.0], [4.0 + size * 7.0, 5.0 + size * 8.0, 1.0, 1.0], rate),
            body_mix,
            sympathetic,
        }
    }

    /// Samples the delay line of one string needs.
    pub fn len(rate: f32) -> usize {
        (rate / LOWEST) as usize + 4 * MARGIN
    }

    /// Fills the line of a string with a new pluck.
    pub fn pluck(&self, line: &mut [f32], hz: f32, velocity: f32, tuned: Tuned, noise: &mut Noise) -> Position {
        let len = ((self.rate / hz.max(LOWEST) + 0.5) as usize).clamp(8, line.len() - 3 * MARGIN);
        let smooth = 0.06 + (1.0 - self.hardness) * 0.8;
        let size = line.len();
        let (wave, rest) = line.split_at_mut(len);
        let mut last = 0.0;
        for x in wave.iter_mut() {
            let n = noise.next();
            last = n + (last - n) * smooth;
            *x = last;
        }
        // The pick stops the waves that have a node under it.
        let offset = ((self.pick_position * len as f32) as usize).clamp(2, len - 2);
        let scale = velocity * (0.14 + 0.46 * self.hardness);
        for i in 0..len {
            wave[i] = (wave[i] - wave[(i + offset) % len]) * scale;
        }
        // The string has always moved like this: a bend may lengthen the period at once. Behind `write`, the wave
        // continues from before the start of the line.
        let write = size / len * len;
        for i in len..size {
            rest[i - len] = wave[if i < write { i % len } else { (i + write + len - size) % len }];
        }
        Position { write, fixed: (tuned == Tuned::ToWholeSamples).then_some(len) }
    }

    #[inline(always)]
    pub fn next(&self, s: &mut State, line: &mut [f32], at: &mut Position, play: &Play) -> f32 {
        let size = line.len();
        let past = |delay: usize| line[if at.write >= delay { at.write - delay } else { at.write + size - delay }];
        let (now, next) = match at.fixed {
            Some(len) => (past(len), past(len - 1)),
            None => {
                // The bridge takes part of the following sample, which shortens the period by as much.
                let period = (self.rate / play.hz + self.bridge).clamp(2.0 * MARGIN as f32, (size - MARGIN) as f32);
                let whole = period as usize;
                let t = period - whole as f32;
                // Cubic through four samples, for the sample at the period and for the one after it.
                let taps = [-t * (t - 1.0) * (t - 2.0) / 6.0, (t + 1.0) * (t - 1.0) * (t - 2.0) / 2.0, -(t + 1.0) * t * (t - 2.0) / 2.0, (t + 1.0) * t * (t - 1.0) / 6.0];
                let read = |first: usize| (0..4).fold(0.0, |sum, k| sum + taps[k] * past(first + k));
                (read(whole - 1), read(whole - 2))
            }
        };
        let kept = now + (next - now) * self.bridge;
        line[at.write] = soften(kept * self.loss * 1.015);
        at.write = if at.write + 1 == size { 0 } else { at.write + 1 };

        let [low, high, ..] = s.body.next(now, &self.body);
        let sympathy = Tuning::new(F32x4::splat(play.hz * 1.5006), F32x4::splat(1.0 / (30.0 + self.sympathetic * 150.0)), self.rate);
        let [ring, ..] = s.tone.next(now, &sympathy);
        now * (0.9 - 0.22 * self.body_mix) + (low * 0.35 + high * 0.18) * self.body_mix + ring * self.sympathetic * 0.16
    }
}
