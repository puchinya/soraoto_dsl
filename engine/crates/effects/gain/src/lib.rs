//! Gain of spec §65.1, in decibels.
#![no_std]
use soraoto_dsp::math::db_to_gain;
use soraoto_plugin_sdk::{include_metadata, Audio, Change, Config, Heap, Metadata, Plugin, Values};

include_metadata!();

const IN: u32 = 1;
const OUT: u32 = 2;

#[derive(Default)]
pub struct Gain {
    values: Values<1>,
}

impl Plugin for Gain {
    const METADATA: &'static Metadata = &METADATA;

    fn new(_: &Config, _: &mut Heap) -> Self {
        Self::default()
    }

    fn set_param(&mut self, index: usize, change: Change) {
        self.values.set(index, change);
    }

    fn process(&mut self, audio: &mut Audio) {
        let frames = audio.frames();
        let Some((input, mut output)) = audio.stereo_io(IN, OUT) else { return };
        self.values.each(frames, |range, &[gain]| {
            let gain = if gain == 0.0 { 1.0 } else { db_to_gain(gain) };
            for (x, y) in input.iter().zip(&mut output) {
                for (x, y) in x[range.clone()].iter().zip(&mut y[range.clone()]) {
                    *y = x * gain;
                }
            }
        });
    }

    fn reset(&mut self) {}

    fn can_sleep(&self) -> bool {
        true
    }
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use soraoto_plugin_sdk::testing::Rig;
    use std::vec;

    #[test]
    fn decibels() {
        let input = [vec![0.5; 256], vec![-0.25; 256]];
        assert_eq!(Rig::<Gain>::new(48000.0).run(&[(IN, &input)], OUT), input);
        for (db, factor) in [(6.0, 1.995_262_3), (-20.0, 0.1)] {
            let [l, r] = Rig::<Gain>::new(48000.0).with(&[(1, db)]).run(&[(IN, &input)], OUT);
            assert!((l[255] / 0.5 - factor).abs() < 1e-5 && (r[255] / -0.25 - factor).abs() < 1e-5, "{}", l[255]);
        }
    }
}
