//! Four times the sample rate for a nonlinear stage, by two linear-phase filters with 80 dB of rejection.
//! At 48 kHz they are flat up to 20 kHz, and what lies above 28 kHz cannot come back.
use crate::{
    math64::{sin_cos_any, sqrt},
    simd::F32x4,
};

/// Delay of both filters, for a stage that adds half a sample at the high rate, as the mean over a step does.
pub const LATENCY: usize = 31;

const UP: usize = 129;
const DOWN: usize = 126;
/// Samples of the input that the first filter sees, and groups of four that the second one sees.
const HEARD: usize = UP.div_ceil(4);
const GROUPS: usize = DOWN.div_ceil(4);
const BETA: f64 = 7.86;

/// The coefficients, shared by the channels.
pub struct Filters {
    /// For the oldest sample first; the four outputs side by side.
    up: [[f32; 4]; HEARD],
    /// For the oldest group first.
    down: [[f32; 4]; GROUPS],
}

fn bessel(x: f64) -> f64 {
    let (mut sum, mut term) = (1.0, 1.0);
    for k in 1..40 {
        term *= (x / 2.0 / k as f64) * (x / 2.0 / k as f64);
        sum += term;
    }
    sum
}

/// Windowed sinc with its corner at half the low sample rate.
fn low_pass(i: usize, len: usize) -> f64 {
    if i >= len {
        return 0.0;
    }
    let centre = (len - 1) as f64 / 2.0;
    let t = i as f64 - centre;
    let x = core::f64::consts::PI * t / 4.0;
    let sinc = if t == 0.0 { 1.0 } else { sin_cos_any(x).0 / x };
    sinc * bessel(BETA * sqrt(1.0 - (t / centre) * (t / centre)))
}

impl Default for Filters {
    fn default() -> Self {
        // Each phase sums to 1, so that a constant stays one.
        let sums: [f64; 4] = core::array::from_fn(|p| (0..HEARD).map(|k| low_pass(4 * k + p, UP)).sum());
        let total: f64 = (0..DOWN).map(|i| low_pass(i, DOWN)).sum();
        Self {
            up: core::array::from_fn(|i| core::array::from_fn(|p| (low_pass(4 * (HEARD - 1 - i) + p, UP) / sums[p]) as f32)),
            down: core::array::from_fn(|i| core::array::from_fn(|p| (low_pass(4 * GROUPS - 1 - (4 * i + p), DOWN) / total) as f32)),
        }
    }
}

/// Sum of the terms 0..count. Four sums side by side, as an addition takes longer than the time until the next one could start.
#[inline(always)]
fn sum(count: usize, term: impl Fn(usize) -> F32x4) -> F32x4 {
    let mut sums = [F32x4::splat(0.0); 4];
    let whole = count / 4 * 4;
    for i in (0..whole).step_by(4) {
        sums = core::array::from_fn(|k| sums[k] + term(i + k));
    }
    let rest = (whole..count).fold(F32x4::splat(0.0), |s, i| s + term(i));
    ((sums[0] + sums[1]) + (sums[2] + sums[3])) + rest
}

/// What one channel remembers. Everything is written twice, so that a run of it is always in one piece.
pub struct Channel {
    low: [f32; 2 * HEARD],
    high: [[f32; 4]; 2 * GROUPS],
    at: usize,
    group: usize,
}

impl Default for Channel {
    fn default() -> Self {
        Self { low: [0.0; 2 * HEARD], high: [[0.0; 4]; 2 * GROUPS], at: 0, group: 0 }
    }
}

impl Channel {
    /// One sample through `stage`, which gets four at the high rate.
    #[inline(always)]
    pub fn run(&mut self, f: &Filters, x: f32, stage: impl FnOnce(F32x4) -> F32x4) -> f32 {
        (self.low[self.at], self.low[self.at + HEARD]) = (x, x);
        self.at = if self.at + 1 == HEARD { 0 } else { self.at + 1 };
        let low = &self.low[self.at..self.at + HEARD];
        let y = stage(sum(HEARD, |i| F32x4::splat(low[i]) * F32x4::load(&f.up[i])));
        y.store(&mut self.high[self.group]);
        y.store(&mut self.high[self.group + GROUPS]);
        self.group = if self.group + 1 == GROUPS { 0 } else { self.group + 1 };
        let high = &self.high[self.group..self.group + GROUPS];
        let [a, b, c, d] = sum(GROUPS, |i| F32x4::load(&high[i]) * F32x4::load(&f.down[i])).to_array();
        (a + b) + (c + d)
    }

    pub fn peak(&self) -> f32 {
        crate::rest::peak(&self.low).max(crate::rest::peak(self.high.as_flattened()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::TAU;

    /// Level in dB of a sine after both filters with the mean over a step between them.
    fn level(hz: f64) -> f64 {
        let (f, mut c, mut last) = (Filters::default(), Channel::default(), 0.0);
        let out: Vec<f64> = (0..9600).map(|i| {
            c.run(&f, (TAU * hz * i as f64 / 48000.0).sin() as f32, |x| {
                let x = x.to_array();
                let before = [last, x[0], x[1], x[2]];
                last = x[3];
                F32x4::new(core::array::from_fn(|i| 0.5 * (x[i] + before[i])))
            }) as f64
        }).collect();
        let part = |shift: f64| out[4800..].iter().enumerate().map(|(i, y)| y * (TAU * hz * (i + 4800 - LATENCY) as f64 / 48000.0 + shift).sin()).sum::<f64>() / 2400.0;
        // The part a quarter turn away would show an error of the delay.
        assert!(part(TAU / 4.0).abs() < 1e-3, "{hz} Hz: {}", part(TAU / 4.0));
        20.0 * part(0.0).log10()
    }

    #[test]
    fn keeps_what_is_audible_and_its_delay_is_exact() {
        for (hz, least) in [(100.0, -0.001), (5000.0, -0.04), (16000.0, -0.4), (20000.0, -0.6)] {
            let db = level(hz);
            assert!(db < 0.01 && db > least, "{hz} Hz: {db} dB");
        }
    }

    #[test]
    fn a_constant_stays_one() {
        let (f, mut c) = (Filters::default(), Channel::default());
        let y = (0..200).map(|_| c.run(&f, 1.0, |x| x)).last().unwrap();
        assert!((y - 1.0).abs() < 1e-5, "{y}");
    }
}
