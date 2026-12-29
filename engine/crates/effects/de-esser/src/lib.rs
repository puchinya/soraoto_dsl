//! De-Esser: turns down the highs, or everything, while the highs are loud. Both channels linked. The level and the gain are
//! computed for four samples at once. A shelf whose gain moves turns down the highs: without a gain it changes nothing.
#![no_std]
use soraoto_dsp::{
    biquad::{KeyFilter, Shape},
    math::{exp2x4, log2x4, tan_half_turns_x4},
    math64::one_pole,
    rest::{Rest, SILENCE},
    simd::F32x4,
};
use soraoto_plugin_sdk::{include_metadata, Audio, Change, Config, Heap, Metadata, Plugin, Values};

include_metadata!();

const IN: u32 = 1;
const OUT: u32 = 2;
const ATTACK: f64 = 0.0005;
/// Time constant with which the measured level falls, so that it does not follow the wave itself.
const FALL: f64 = 0.001;
/// Decibels of one octave of gain.
const DB: f32 = 6.020_6;

pub struct DeEsser {
    sample_rate: f32,
    values: Values<6>,
    highs: KeyFilter,
    /// Of the shelf, left and right in the first two lanes.
    shelf: [F32x4; 2],
    fall: f32,
    attack: f64,
    level: f32,
    /// Decibels.
    gain: f64,
    rest: Rest,
}

impl Plugin for DeEsser {
    const METADATA: &'static Metadata = &METADATA;

    fn new(config: &Config, _: &mut Heap) -> Self {
        let rate = config.sample_rate as f64;
        Self { sample_rate: config.sample_rate, values: Values::default(), highs: KeyFilter::default(), shelf: [F32x4::splat(0.0); 2], fall: (1.0 - one_pole(FALL, rate)) as f32, attack: one_pole(ATTACK, rate), level: 0.0, gain: 0.0, rest: Rest::new(config.sample_rate) }
    }

    fn set_param(&mut self, index: usize, change: Change) {
        self.values.set(index, change);
    }

    fn process(&mut self, audio: &mut Audio) {
        let (frames, rate, fall, attack) = (audio.frames(), self.sample_rate, self.fall, self.attack);
        let Some(([in_l, in_r], [out_l, out_r])) = audio.stereo_io(IN, OUT) else { return };
        let (highs, [s1, s2], level, gain) = (&mut self.highs, &mut self.shelf, &mut self.level, &mut self.gain);
        self.values.each(frames, |range, &[frequency, threshold, most, release, wide, listen]| {
            let v = F32x4::splat;
            highs.tune(Shape::HighPass, frequency, rate);
            let release = one_pole(release as f64, rate as f64);
            let corner = tan_half_turns_x4(v((frequency / rate).min(0.45)));
            let k = v(core::f32::consts::SQRT_2);
            for at in range.clone().step_by(4) {
                let count = (range.end - at).min(4);
                let mut both = [[0.0; 4]; 2];
                for k in 0..count {
                    let y = highs.run([in_l[at + k] as f64, in_r[at + k] as f64]);
                    (both[0][k], both[1][k]) = (y[0] as f32, y[1] as f32);
                }
                let (high_l, high_r) = (F32x4::new(both[0]), F32x4::new(both[1]));
                let mut levels = high_l.abs().max(high_r.abs()).to_array();
                for x in &mut levels[..count] {
                    *level *= fall;
                    *level = if *x > *level { *x } else { *level };
                    *x = *level;
                }
                let over = v(DB) * log2x4(F32x4::new(levels).max(v(1e-8))) - v(threshold);
                let mut gains = (v(0.0) - over).clamp(v(most), v(0.0)).to_array();
                for x in &mut gains[..count] {
                    let target = *x as f64;
                    *gain += (target - *gain) * if target < *gain { attack } else { release };
                    *x = *gain as f32;
                }
                let gains = F32x4::new(gains);
                let (l, r) = (F32x4::load_part(in_l, at, count), F32x4::load_part(in_r, at, count));
                // The square root of the gain moves the corner, so that half of the decibels lie at the frequency.
                let root = exp2x4(gains * v(0.5 / DB));
                let (corners, roots) = ((corner * root.sqrt()).to_array(), root.to_array());
                let mut shelf = [[0.0; 4]; 2];
                for k4 in 0..count {
                    let (x, g, a) = (F32x4::new([in_l[at + k4], in_r[at + k4], 0.0, 0.0]), v(corners[k4]), v(roots[k4]));
                    let v1 = (*s1 + g * (x - *s2)) / (v(1.0) + g * (g + k));
                    let v2 = *s2 + g * v1;
                    *s1 = v(2.0) * v1 - *s1;
                    *s2 = v(2.0) * v2 - *s2;
                    let y = a * a * x + k * (v(1.0) - a) * a * v1 + (v(1.0) - a * a) * v2;
                    [shelf[0][k4], shelf[1][k4], ..] = y.to_array();
                }
                let [y_l, y_r] = if listen >= 0.5 {
                    [high_l, high_r]
                } else if wide >= 0.5 {
                    let gains = root * root;
                    [l * gains, r * gains]
                } else {
                    shelf.map(F32x4::new)
                };
                y_l.store_part(out_l, at, count);
                y_r.store_part(out_r, at, count);
            }
        });
        if self.rest.check(&[in_l, in_r], || *level < SILENCE && *gain > -1e-3 && highs.state.peak() < SILENCE && [&*s1, &*s2].iter().all(|s| s.abs().to_array().iter().all(|s| *s < SILENCE))) {
            self.reset();
        }
    }

    fn reset(&mut self) {
        self.highs.state = Default::default();
        self.shelf = [F32x4::splat(0.0); 2];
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
    use soraoto_plugin_sdk::testing::{promises, Rig};
    use std::vec::Vec;

    fn sine(hz: f32, level: f32) -> Vec<f32> {
        (0..48000).map(|i| level * (core::f32::consts::TAU * (hz * i as f32 / 48000.0).fract()).sin()).collect()
    }
    /// Change of a steady sound in dB.
    fn change(x: &[f32], ids: &[(u32, f32)]) -> f32 {
        let y = &Rig::<DeEsser>::new(48000.0).with(&[(2, -30.0), (3, -10.0)]).with(ids).run(&[(IN, &[x.to_vec(), x.to_vec()])], OUT)[0];
        let power = |x: &[f32]| x[24000..].iter().map(|v| v * v).sum::<f32>();
        10.0 * (power(y) / power(x)).log10()
    }

    #[test]
    fn only_loud_highs_are_turned_down() {
        let (low, high, quiet) = (sine(300.0, 0.5), sine(12000.0, 0.3), sine(12000.0, 0.01));
        assert!(change(&low, &[]).abs() < 0.01 && change(&quiet, &[]).abs() < 0.01);
        assert!((change(&high, &[]) + 10.0).abs() < 1.0, "{}", change(&high, &[]));
        assert!((change(&high, &[(5, 1.0)]) + 10.0).abs() < 0.01);
        // 5 dB above the threshold at the detector.
        let some = sine(15000.0, 10f32.powf(-25.0 / 20.0));
        assert!((change(&some, &[(5, 1.0)]) + 5.0).abs() < 0.5, "{}", change(&some, &[(5, 1.0)]));
    }

    #[test]
    fn the_lows_stay_beside_an_s() {
        let (low, high) = (sine(300.0, 0.5), sine(12000.0, 0.3));
        let x: Vec<f32> = low.iter().zip(&high).map(|(a, b)| a + b).collect();
        let y = &Rig::<DeEsser>::new(48000.0).with(&[(2, -30.0), (3, -24.0)]).run(&[(IN, &[x.clone(), x])], OUT)[0];
        let of = |hz: f32| { let s = sine(hz, 1.0); y[24000..].iter().zip(&s[24000..]).map(|(a, b)| a * b).sum::<f32>() / 12000.0 };
        // An octave above the frequency, a shelf of -24 dB has reached -19 dB.
        assert!((of(300.0) - 0.5).abs() < 0.01 && of(12000.0).abs() < 0.036, "{} {}", of(300.0), of(12000.0));
        assert!(change(&low, &[(6, 1.0)]) < -40.0);
        // While nothing is loud, the sound stays exactly as it is.
        let y = &Rig::<DeEsser>::new(48000.0).with(&[(2, 0.0)]).run(&[(IN, &[low.clone(), low.clone()])], OUT)[0];
        assert_eq!(*y, low);
    }

    #[test]
    fn keeps_its_promises() {
        promises::<DeEsser>(&[], IN, OUT, 2.0);
        for (wide, listen) in [(0.0, 0.0), (1.0, 0.0), (0.0, 1.0)] {
            promises::<DeEsser>(&[(1, 2000.0), (2, -60.0), (3, -24.0), (4, 0.5), (5, wide), (6, listen)], IN, OUT, 3.0);
        }
    }
}
