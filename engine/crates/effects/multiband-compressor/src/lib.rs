//! Compressor for three bands. Lows, mids and highs lie side by side: their levels, curves and gains are computed at once.
//!
//! Each border is a crossover of 24 dB per octave whose two sides add up to an even response. The lows also pass the
//! turn of phase of the second border, so that all three bands stay in step.
#![no_std]
use soraoto_dsp::{
    math::{db_to_gain, exp2x4, log2x4},
    math64::one_pole,
    rest::{Rest, SILENCE},
    simd::F32x4,
    svf::{Svf, Tuning, FLAT},
};
use soraoto_plugin_sdk::{include_metadata, Audio, Change, Config, Heap, Metadata, Plugin, Values};

include_metadata!();

const IN: u32 = 1;
const OUT: u32 = 2;
/// Time constants with which the measured levels fall, so that they do not follow the waves themselves.
const FALL: [f64; 3] = [0.05, 0.005, 0.002];
/// Decibels of one octave of gain.
const DB: f32 = 6.020_6;

pub struct MultibandCompressor {
    sample_rate: f32,
    values: Values<20>,
    /// Two halves of each border.
    borders: [[Svf; 2]; 2],
    fall: F32x4,
    level: F32x4,
    /// Decibels, never above 0.
    reduction: F32x4,
    rest: Rest,
}

/// One border. The first two lanes are split; the other two only get the turn of phase that both sides together have.
/// Returns the low sides, the high sides and the turned ones.
#[inline(always)]
fn split([first, second]: &mut [Svf; 2], t: &Tuning, x: F32x4) -> ([f32; 2], [f32; 2], [f32; 2]) {
    let [low, band, high] = first.run(t, x);
    let turned = low - F32x4::splat(FLAT) * band + high;
    let ([l0, l1, ..], [h0, h1, ..], [_, _, a0, a1]) = (low.to_array(), high.to_array(), turned.to_array());
    let [low, _, high] = second.run(t, F32x4::new([l0, l1, h0, h1]));
    let ([l0, l1, ..], [_, _, h0, h1]) = (low.to_array(), high.to_array());
    ([l0, l1], [h0, h1], [a0, a1])
}

impl Plugin for MultibandCompressor {
    const METADATA: &'static Metadata = &METADATA;

    fn new(config: &Config, _: &mut Heap) -> Self {
        let [a, b, c] = FALL.map(|s| (1.0 - one_pole(s, config.sample_rate as f64)) as f32);
        Self { sample_rate: config.sample_rate, values: Values::default(), borders: Default::default(), fall: F32x4::new([a, b, c, 0.0]), level: F32x4::splat(0.0), reduction: F32x4::splat(0.0), rest: Rest::new(config.sample_rate) }
    }

    fn set_param(&mut self, index: usize, change: Change) {
        self.values.set(index, change);
    }

    fn process(&mut self, audio: &mut Audio) {
        let (frames, rate, fall) = (audio.frames(), self.sample_rate, self.fall);
        let Some(([in_l, in_r], [out_l, out_r])) = audio.stereo_io(IN, OUT) else { return };
        let ([first, second], level, reduction) = (&mut self.borders, &mut self.level, &mut self.reduction);
        self.values.each(frames, |range, v| {
            let one = F32x4::splat;
            let bands = |k: usize| F32x4::new([v[2 + k], v[7 + k], v[12 + k], 0.0]);
            let factor = |k: usize| {
                let [a, b, c] = [2, 7, 12].map(|b| one_pole(v[b + k] as f64, rate as f64) as f32);
                F32x4::new([a, b, c, 1.0])
            };
            let (low, high) = (Tuning::new(v[0], FLAT, rate), Tuning::new(v[1].max(v[0]), FLAT, rate));
            let (threshold, slope, attack, release, gain) = (bands(0), F32x4::new([1.0 / v[3] - 1.0, 1.0 / v[8] - 1.0, 1.0 / v[13] - 1.0, 0.0]), factor(2), factor(3), bands(4));
            let (knee, output, mix) = (v[17], db_to_gain(v[18]), v[19]);
            let (half, bend) = (one(knee * 0.5), one(0.5 / knee.max(1e-6)));
            for i in range {
                let (lows, rest, _) = split(first, &low, F32x4::new([in_l[i], in_r[i], 0.0, 0.0]));
                let (mids, highs, lows) = split(second, &high, F32x4::new([rest[0], rest[1], lows[0], lows[1]]));
                let (l, r) = (F32x4::new([lows[0], mids[0], highs[0], 0.0]), F32x4::new([lows[1], mids[1], highs[1], 0.0]));
                *level = l.abs().max(r.abs()).max(*level * fall);
                // Nothing below the knee, a parabola inside it, and a line above it.
                let into = one(DB) * log2x4(level.max(one(1e-8))) - threshold + half;
                let inside = into.clamp(one(0.0), half + half);
                let target = slope * (inside * inside * bend + (into - inside).max(one(0.0)));
                let step = target - *reduction;
                *reduction = *reduction + step * step.select_gt(one(0.0), release, attack);
                let gains = one(1.0 - mix) + exp2x4((*reduction + gain) * one(1.0 / DB)) * one(mix);
                out_l[i] = (l * gains).sum() * output;
                out_r[i] = (r * gains).sum() * output;
            }
        });
        let settled = || self.borders.iter().flatten().all(|b| b.peak() < SILENCE) && self.level.to_array().iter().all(|x| *x < SILENCE) && self.reduction.to_array().iter().all(|x| *x > -1e-3);
        if self.rest.check(&[in_l, in_r], settled) {
            self.reset();
        }
    }

    fn reset(&mut self) {
        self.borders = Default::default();
        (self.level, self.reduction) = (F32x4::splat(0.0), F32x4::splat(0.0));
    }

    fn can_sleep(&self) -> bool {
        self.rest.resting()
    }
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use soraoto_plugin_sdk::testing::{promises, Rig};
    use std::vec::Vec;

    const RATE: f32 = 48000.0;
    const OFF: [(u32, f32); 3] = [(4, 1.0), (9, 1.0), (14, 1.0)];

    fn sine(hz: f32, level: f32) -> Vec<f32> {
        (0..48000).map(|i| level * (core::f32::consts::TAU * (hz * i as f32 / RATE).fract()).sin()).collect()
    }
    /// Change of a steady tone in dB.
    fn change(x: &[f32], ids: &[(u32, f32)]) -> f32 {
        let y = &Rig::<MultibandCompressor>::new(RATE).with(ids).run(&[(IN, &[x.to_vec(), x.to_vec()])], OUT)[0];
        let power = |x: &[f32]| x[24000..].iter().map(|v| v * v).sum::<f32>();
        10.0 * (power(y) / power(x)).log10()
    }

    #[test]
    fn the_bands_add_up_to_an_even_response() {
        for borders in [[150.0, 3000.0], [1000.0, 1000.0], [1000.0, 500.0], [30.0, 16000.0]] {
            for hz in [40.0, 150.0, 400.0, 1000.0, 3000.0, 9000.0, 18000.0] {
                let c = change(&sine(hz, 0.5), &[&OFF[..], &[(1, borders[0]), (2, borders[1])]].concat());
                assert!(c.abs() < 0.02, "{borders:?}, {hz} Hz: {c} dB");
            }
        }
    }

    #[test]
    fn each_band_has_its_own_curve() {
        // 20 dB above a threshold at 4:1 is 15 dB of reduction, only in its own band.
        let of = |band: u32| [(3 + 5 * band, -26.0), (4 + 5 * band, 4.0), (18, 0.0)];
        for (band, hz) in [(0, 45.0), (1, 700.0), (2, 14000.0)] {
            for other in 0..3 {
                let c = change(&sine(hz, 0.501_187), &[&OFF[..], &of(other)].concat());
                let want = if other == band { -15.0 } else { 0.0 };
                // What a border lets through of the next band still sounds beside the reduced one.
                assert!((c - want).abs() < 0.7, "{hz} Hz, band {other}: {c} dB");
            }
            let c = change(&sine(hz, 0.5), &[&OFF[..], &[(7 + 5 * band, 6.0), (19, -2.0)]].concat());
            assert!((c - 4.0).abs() < 0.1, "{hz} Hz: {c} dB");
        }
        assert!(change(&sine(700.0, 0.5), &[&of(1)[..], &[(20, 0.0)]].concat()).abs() < 0.02);
    }

    #[test]
    fn keeps_its_promises() {
        promises::<MultibandCompressor>(&[], IN, OUT, 2.0);
        promises::<MultibandCompressor>(&[(1, 30.0), (2, 500.0), (3, -80.0), (4, 20.0), (5, 0.0), (6, 0.005), (7, 24.0), (8, -80.0), (9, 20.0), (10, 0.0), (13, -80.0), (14, 20.0), (15, 0.5), (18, 0.0)], IN, OUT, 50.0);
    }
}
