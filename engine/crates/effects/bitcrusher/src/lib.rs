//! Bitcrusher: rounds the samples to a few levels, four at once, and holds them for a while. What folds back is the sound.
#![no_std]
use soraoto_dsp::{
    math::{db_to_gain, exp2},
    rest::Rest,
    simd::F32x4,
};
use soraoto_plugin_sdk::{include_metadata, Audio, Change, Config, Heap, Metadata, Plugin, Values};

include_metadata!();

const IN: u32 = 1;
const OUT: u32 = 2;
/// From this sample rate on nothing is held.
const NO_HOLD: f32 = 48000.0;

pub struct Bitcrusher {
    sample_rate: f32,
    values: Values<5>,
    /// A new sample is taken whenever this reaches 1.
    phase: f32,
    held: [f32; 2],
    rest: Rest,
}

impl Plugin for Bitcrusher {
    const METADATA: &'static Metadata = &METADATA;

    fn new(config: &Config, _: &mut Heap) -> Self {
        Self { sample_rate: config.sample_rate, values: Values::default(), phase: 1.0, held: [0.0; 2], rest: Rest::new(config.sample_rate) }
    }

    fn set_param(&mut self, index: usize, change: Change) {
        self.values.set(index, change);
    }

    fn process(&mut self, audio: &mut Audio) {
        let (frames, rate) = (audio.frames(), self.sample_rate);
        let Some(([in_l, in_r], [out_l, out_r])) = audio.stereo_io(IN, OUT) else { return };
        let (phase, held) = (&mut self.phase, &mut self.held);
        self.values.each(frames, |range, &[bits, hz, drive, output, mix]| {
            let v = F32x4::splat;
            let levels = exp2(bits - 1.0);
            let (drive, up, down) = (v(db_to_gain(drive)), v(levels), v(1.0 / levels));
            let (wet, dry) = (v(db_to_gain(output) * mix), v(1.0 - mix));
            let step = if hz >= NO_HOLD { 1.0 } else { (hz / rate).min(1.0) };
            for at in range.clone().step_by(4) {
                let count = (range.end - at).min(4);
                let x = [&*in_l, &*in_r].map(|x| F32x4::load_part(x, at, count));
                let mut y = x.map(|x| ((x * drive).clamp(v(-1.0), v(1.0)) * up).nearest() * down).map(F32x4::to_array);
                for k in 0..count {
                    if *phase >= 1.0 {
                        *phase -= 1.0;
                        *held = [y[0][k], y[1][k]];
                    }
                    *phase += step;
                    (y[0][k], y[1][k]) = (held[0], held[1]);
                }
                (x[0] * dry + F32x4::new(y[0]) * wet).store_part(out_l, at, count);
                (x[1] * dry + F32x4::new(y[1]) * wet).store_part(out_r, at, count);
            }
        });
        if self.rest.check(&[in_l, in_r], || *held == [0.0; 2]) {
            self.reset();
        }
    }

    fn reset(&mut self) {
        (self.phase, self.held) = (1.0, [0.0; 2]);
    }

    fn can_sleep(&self) -> bool {
        self.rest.resting()
    }
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use soraoto_plugin_sdk::testing::{promises, sine, Rig};
    use std::vec::Vec;

    fn run(ids: &[(u32, f32)], level: f32) -> (Vec<f32>, Vec<f32>) {
        let x = sine(100.0, level, 9600);
        let [y, _] = Rig::<Bitcrusher>::new(48000.0).with(&[(1, 16.0), (2, NO_HOLD)]).with(ids).run(&[(IN, &x)], OUT);
        (x[0].clone(), y)
    }

    #[test]
    fn rounds_to_the_levels_of_the_bits() {
        let (x, y) = run(&[(1, 3.0)], 1.0);
        assert!(x.iter().zip(&y).all(|(x, y)| (y * 4.0).fract() == 0.0 && (x - y).abs() <= 0.125));
        assert_eq!(y.iter().fold(0.0f32, |m, y| m.max(*y)), 1.0);
        let (x, y) = run(&[], 1.0);
        assert!(x.iter().zip(&y).all(|(x, y)| (x - y).abs() <= 0.5 / 32768.0));
        // Louder than full scale is cut off.
        assert!(run(&[(3, 24.0)], 1.0).1.iter().all(|y| y.abs() <= 1.0));
        let (x, y) = run(&[(1, 1.0), (5, 0.0)], 0.7);
        assert_eq!(x, y);
    }

    #[test]
    fn holds_as_often_as_the_sample_rate_says() {
        let (x, y) = run(&[(2, 12000.0)], 0.8);
        // Every fourth sample, from the first on.
        for (i, y) in y.iter().enumerate() {
            assert!((y - x[i / 4 * 4]).abs() <= 0.5 / 32768.0, "{i}");
        }
        let changes = run(&[(2, 7000.0)], 0.8).1.windows(2).filter(|w| w[0] != w[1]).count();
        assert!((changes as i32 - 1400).abs() < 30, "{changes}");
    }

    #[test]
    fn keeps_its_promises() {
        promises::<Bitcrusher>(&[], IN, OUT, 1.5);
        promises::<Bitcrusher>(&[(1, 1.0), (2, 200.0), (3, 36.0), (4, 12.0)], IN, OUT, 4.1);
        promises::<Bitcrusher>(&[(1, 5.5), (2, 44100.0), (5, 0.5)], IN, OUT, 1.5);
    }
}
