//! Phaser: a chain of allpass filters of the first order whose corner moves. Both sides are computed side by side.
#![no_std]
use soraoto_dsp::{
    lfo::Lfo,
    math::{exp2x4, sine_turns_x4, tan_half_turns_x4},
    rest::{Rest, SILENCE},
    simd::F32x4,
};
use soraoto_plugin_sdk::{include_metadata, Audio, Change, Config, Heap, Metadata, Place, Plugin, Values};

include_metadata!();

const IN: u32 = 1;
const OUT: u32 = 2;
const MAX_STAGES: usize = 12;
/// Octaves up and down at the full depth.
const SWING: f32 = 2.0;

pub struct Phaser {
    sample_rate: f32,
    values: Values<8>,
    lfo: Lfo,
    /// Left and right in the first two lanes.
    stages: [F32x4; MAX_STAGES],
    back: F32x4,
    rest: Rest,
}

impl Plugin for Phaser {
    const METADATA: &'static Metadata = &METADATA;

    fn new(config: &Config, _: &mut Heap) -> Self {
        let zero = F32x4::splat(0.0);
        Self { sample_rate: config.sample_rate, values: Values::default(), lfo: Lfo::default(), stages: [zero; MAX_STAGES], back: zero, rest: Rest::new(config.sample_rate) }
    }

    fn set_param(&mut self, index: usize, change: Change) {
        self.values.set(index, change);
    }

    fn position(&mut self, place: Place) {
        self.lfo.place(place);
    }

    fn process(&mut self, audio: &mut Audio) {
        let (frames, sample_rate) = (audio.frames(), self.sample_rate);
        let Some(([in_l, in_r], [out_l, out_r])) = audio.stereo_io(IN, OUT) else { return };
        if self.rest.resting() {
            self.lfo.loosen();
        }
        let now = self.values.get();
        self.lfo.begin(frames, now[0], now[1], sample_rate);
        let (stages, back, lfo) = (&mut self.stages, &mut self.back, &mut self.lfo);
        self.values.each(frames, |range, &[rate, cycle, depth, frequency, count, feedback, spread, mix]| {
            let v = F32x4::splat;
            let step = Lfo::step(rate, cycle, sample_rate);
            let (used, unused) = stages.split_at_mut((count as usize).min(MAX_STAGES));
            unused.fill(v(0.0));
            let (apart, middle, swing) = (F32x4::new([0.0, spread * 0.5, 0.0, 0.0]), v(frequency / sample_rate), v(depth * SWING));
            let (feedback, dry, wet) = (v(feedback), v(1.0 - mix), v(mix));
            for i in range {
                let corner = (middle * exp2x4(swing * sine_turns_x4(v(lfo.next(step)) + apart))).min(v(0.45));
                let t = tan_half_turns_x4(corner);
                let a = (t - v(1.0)) / (t + v(1.0));
                let x = F32x4::new([in_l[i], in_r[i], 0.0, 0.0]);
                let mut y = x + *back * feedback;
                for z in used.iter_mut() {
                    let out = a * y + *z;
                    *z = y - a * out;
                    y = out;
                }
                *back = y;
                [out_l[i], out_r[i], ..] = (x * dry + y * wet).to_array();
            }
        });
        let settled = || stages.iter().chain([&*back]).all(|z| z.abs().to_array().iter().all(|z| *z < SILENCE));
        if self.rest.check(&[in_l, in_r], settled) {
            self.reset();
        }
    }

    fn reset(&mut self) {
        self.stages.fill(F32x4::splat(0.0));
        self.back = F32x4::splat(0.0);
        self.lfo.loosen();
    }

    fn tail(&self) -> i64 {
        (2.0 * self.sample_rate) as i64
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

    /// Level of a steady sine.
    fn passes(hz: f32, ids: &[(u32, f32)]) -> f32 {
        let x: Vec<f32> = (0..48000).map(|i| (core::f32::consts::TAU * (hz * i as f32 / 48000.0).fract()).sin()).collect();
        let [l, _] = Rig::<Phaser>::new(48000.0).with(&[(3, 0.0), (4, 1000.0), (6, 0.0)]).with(ids).run(&[(IN, &[x.clone(), x])], OUT);
        (l[24000..].iter().map(|y| y * y).sum::<f32>() / 12000.0).sqrt()
    }

    #[test]
    fn two_stages_make_one_notch_and_the_turned_sound_has_none() {
        // At the corner each stage turns by a quarter, so two of them are opposite to the original.
        assert!(passes(1000.0, &[(5, 2.0)]) < 0.01);
        assert!(passes(1000.0, &[(5, 4.0)]) > 0.99);
        assert!(passes(100.0, &[(5, 2.0)]) > 0.97 && passes(12000.0, &[(5, 2.0)]) > 0.97);
        for hz in [200.0, 1000.0, 6000.0] {
            assert!((passes(hz, &[(5, 6.0), (8, 1.0)]) - 1.0).abs() < 0.01);
        }
    }

    #[test]
    fn keeps_its_promises() {
        promises::<Phaser>(&[], IN, OUT, 4.0);
        for feedback in [-0.9, 0.9] {
            promises::<Phaser>(&[(1, 10.0), (3, 1.0), (4, 8000.0), (5, 12.0), (6, feedback), (7, 1.0), (8, 1.0)], IN, OUT, 20.0);
            promises::<Phaser>(&[(3, 1.0), (4, 50.0), (5, 3.0), (6, feedback)], IN, OUT, 20.0);
        }
    }
}
