//! Expander: turns down what is below a threshold, both channels linked. The level, the curve and the gain are computed for
//! four samples at once. A sidechain filter at 0 Hz stands for no filter.
#![no_std]
use soraoto_dsp::{
    biquad::{KeyFilter, Shape},
    math::{exp2x4, log2x4},
    math64::one_pole,
    rest::{Rest, SILENCE},
    simd::F32x4,
};
use soraoto_plugin_sdk::{include_metadata, Audio, Change, Config, Heap, Metadata, Plugin, Values};

include_metadata!();

const IN: u32 = 1;
const OUT: u32 = 2;
/// Time constant with which the measured level falls, so that it does not follow the wave itself.
const FALL: f64 = 0.002;
/// Decibels of one octave of gain.
const DB: f32 = 6.020_6;

pub struct Expander {
    sample_rate: f32,
    values: Values<8>,
    high_pass: KeyFilter,
    low_pass: KeyFilter,
    fall: f32,
    level: f32,
    /// Decibels. f64, because the steps of a long time constant are smaller than those of f32.
    gain: f64,
    rest: Rest,
}

/// Change of level in dB that the static curve asks for at `x` dB. `knee` is above 0.
#[inline(always)]
fn curve(x: F32x4, threshold: f32, slope: f32, knee: f32, most: f32) -> F32x4 {
    let v = F32x4::splat;
    let under = v(threshold) - x;
    let into = (under + v(knee * 0.5)).clamp(v(0.0), v(knee));
    let bent = into * into * v(0.5 / knee) + (under - v(knee * 0.5)).max(v(0.0));
    (v(-slope) * bent).max(v(most))
}

impl Plugin for Expander {
    const METADATA: &'static Metadata = &METADATA;

    fn new(config: &Config, _: &mut Heap) -> Self {
        Self {
            sample_rate: config.sample_rate,
            values: Values::default(),
            high_pass: KeyFilter::default(),
            low_pass: KeyFilter::default(),
            fall: (1.0 - one_pole(FALL, config.sample_rate as f64)) as f32,
            level: 0.0,
            gain: 0.0,
            rest: Rest::new(config.sample_rate),
        }
    }

    fn set_param(&mut self, index: usize, change: Change) {
        self.values.set(index, change);
    }

    fn process(&mut self, audio: &mut Audio) {
        let (frames, rate, fall) = (audio.frames(), self.sample_rate, self.fall);
        let Some(([in_l, in_r], [out_l, out_r])) = audio.stereo_io(IN, OUT) else { return };
        let (high_pass, low_pass, level, gain) = (&mut self.high_pass, &mut self.low_pass, &mut self.level, &mut self.gain);
        self.values.each(frames, |range, &[threshold, ratio, knee, most, attack, release, high, low]| {
            let v = F32x4::splat;
            high_pass.tune(Shape::HighPass, high, rate);
            low_pass.tune(Shape::LowPass, low, rate);
            let filtered = high > 0.0 || low > 0.0;
            let factor = |seconds: f32| one_pole(seconds as f64, rate as f64);
            let (attack, release, knee) = (factor(attack), factor(release), knee.max(1e-3));
            for at in range.clone().step_by(4) {
                let count = (range.end - at).min(4);
                let (l, r) = (F32x4::load_part(in_l, at, count), F32x4::load_part(in_r, at, count));
                let (mut key_l, mut key_r) = (l, r);
                if filtered {
                    let mut both = [[0.0; 4]; 2];
                    for k in 0..count {
                        let y = low_pass.run(high_pass.run([in_l[at + k] as f64, in_r[at + k] as f64]));
                        (both[0][k], both[1][k]) = (y[0] as f32, y[1] as f32);
                    }
                    (key_l, key_r) = (F32x4::new(both[0]), F32x4::new(both[1]));
                }
                let mut levels = key_l.abs().max(key_r.abs()).to_array();
                for x in &mut levels[..count] {
                    *level *= fall;
                    *level = if *x > *level { *x } else { *level };
                    *x = *level;
                }
                // The floor is -160 dB.
                let target = curve(v(DB) * log2x4(F32x4::new(levels).max(v(1e-8))), threshold, ratio - 1.0, knee, most);
                let mut gains = target.to_array();
                for x in &mut gains[..count] {
                    let target = *x as f64;
                    *gain += (target - *gain) * if target > *gain { attack } else { release };
                    *x = *gain as f32;
                }
                let gains = exp2x4(F32x4::new(gains) * v(1.0 / DB));
                (l * gains).store_part(out_l, at, count);
                (r * gains).store_part(out_r, at, count);
            }
        });
        // The gain stays while it rests, so that the next sound begins as after any other silence.
        let &[threshold, ratio, knee, most, ..] = self.values.get();
        let floor = curve(F32x4::splat(-160.0), threshold, ratio - 1.0, knee.max(1e-3), most).to_array()[0] as f64;
        let settled = || *level < SILENCE && (*gain - floor).abs() < 1e-2 && high_pass.state.peak() < SILENCE && low_pass.state.peak() < SILENCE;
        if self.rest.check(&[in_l, in_r], settled) {
            (self.high_pass.state, self.low_pass.state, self.level) = Default::default();
        }
    }

    fn reset(&mut self) {
        (self.high_pass.state, self.low_pass.state) = Default::default();
        (self.level, self.gain) = (0.0, 0.0);
    }

    fn can_sleep(&self) -> bool {
        self.rest.resting()
    }
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use soraoto_plugin_sdk::testing::{promises, Rig, Stereo};
    use std::{vec, vec::Vec};

    fn level(db: f32, frames: usize) -> Stereo {
        let x = 10f32.powf(db / 20.0);
        [vec![x; frames], vec![-x; frames]]
    }
    fn db(x: f32) -> f32 {
        20.0 * x.abs().log10()
    }

    #[test]
    fn static_curve() {
        for (knee, input, want) in [(0.0, -30.0, -30.0), (0.0, -50.0, -70.0), (0.0, -70.0, -100.0), (12.0, -34.0, -34.0), (12.0, -40.0, -43.0), (12.0, -46.0, -58.0)] {
            let [l, r] = Rig::<Expander>::new(48000.0).with(&[(1, -40.0), (2, 3.0), (3, knee), (4, -30.0)]).run(&[(IN, &level(input, 96000))], OUT);
            assert!((db(l[95999]) - want).abs() < 0.01 && l[95999] == -r[95999], "knee {knee}, {input} dB: {}", db(l[95999]));
        }
        let x = level(-70.0, 4800);
        let same = Rig::<Expander>::new(48000.0).with(&[(2, 1.0)]).run(&[(IN, &x)], OUT);
        assert!(same[0].iter().zip(&x[0]).all(|(y, x)| (y / x - 1.0).abs() < 1e-5));
    }

    #[test]
    fn times_and_filters() {
        let mut rig = Rig::<Expander>::new(48000.0).with(&[(1, -20.0), (2, 2.0), (3, 0.0), (5, 0.01), (6, 0.1)]);
        rig.run(&[(IN, &level(-40.0, 96000))], OUT);
        let [l, _] = rig.run(&[(IN, &level(0.0, 4800))], OUT);
        assert!((db(l[479]) + 20.0 * 0.367_88).abs() < 0.05, "{}", db(l[479]));
        let hum: Vec<f32> = (0..96000).map(|i| 0.5 * (core::f32::consts::TAU * 50.0 * i as f32 / 48000.0).sin()).collect();
        let heard = |ids: &[(u32, f32)]| Rig::<Expander>::new(48000.0).with(&[(1, -30.0)]).with(ids).run(&[(IN, &[hum.clone(), hum.clone()])], OUT)[0][90000..].iter().fold(0.0f32, |m, y| m.max(y.abs()));
        assert!(heard(&[]) > 0.49 && heard(&[(7, 2000.0)]) < 0.05 && heard(&[(8, 2000.0)]) > 0.49);
    }

    #[test]
    fn keeps_its_promises() {
        promises::<Expander>(&[], IN, OUT, 1.5);
        promises::<Expander>(&[(1, 0.0), (2, 20.0), (3, 24.0), (4, -80.0), (5, 0.0), (6, 0.5), (7, 100.0), (8, 9000.0)], IN, OUT, 1.5);
    }
}
