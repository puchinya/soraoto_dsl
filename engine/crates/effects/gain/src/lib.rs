//! Gain: a linear factor.
#![no_std]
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
        self.values.each(frames, |range, [gain]| {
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
