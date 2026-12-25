//! Delay of spec §65.7: each channel feeds back into itself, and the delay time may glide.
#![no_std]
use soraoto_dsp::{
    delay::DelayLine,
    math,
    rest::{peak, Rest, SILENCE},
};
use soraoto_plugin_sdk::{include_metadata, Audio, Buffer, Change, Config, Heap, Metadata, Plugin, Values};

include_metadata!();

const IN: u32 = 1;
const OUT: u32 = 2;
const MAX_SECONDS: f32 = 4.0;

pub struct Delay {
    sample_rate: f32,
    values: Values<4>,
    line: DelayLine,
    buffers: [Buffer<f32>; 2],
    rest: Rest,
}

/// Room for the two older points of the cubic.
fn line_len(config: &Config) -> usize {
    DelayLine::len_for((MAX_SECONDS * config.sample_rate) as usize + 3)
}

/// Catmull-Rom between `b` and `c`.
#[inline(always)]
fn cubic([a, b, c, d]: [f32; 4], t: f32) -> f32 {
    b + 0.5 * t * (c - a + t * (2.0 * a - 5.0 * b + 4.0 * c - d + t * (3.0 * (b - c) + d - a)))
}

impl Plugin for Delay {
    const METADATA: &'static Metadata = &METADATA;

    fn heap_bytes(config: &Config) -> usize {
        2 * Heap::bytes::<f32>(line_len(config))
    }

    fn new(config: &Config, heap: &mut Heap) -> Self {
        let len = line_len(config);
        Self { sample_rate: config.sample_rate, values: Values::default(), line: DelayLine::new(len), buffers: [heap.take(len), heap.take(len)], rest: Rest::new(config.sample_rate) }
    }

    fn set_param(&mut self, index: usize, change: Change) {
        self.values.set(index, change);
    }

    fn process(&mut self, audio: &mut Audio) {
        let (frames, rate) = (audio.frames(), self.sample_rate);
        let Some(([in_l, in_r], [out_l, out_r])) = audio.stereo_io(IN, OUT) else { return };
        let [buffer_l, buffer_r] = &mut self.buffers;
        let line = &mut self.line;
        self.values.each(frames, |range, &[time, feedback, mix, interpolation]| {
            let smooth = interpolation >= 0.5;
            // The newest point of the interpolation must have been written already.
            let delay = (time * rate).max(if smooth { 2.0 } else { 1.0 });
            let (whole, part) = (delay as usize, delay - delay as usize as f32);
            let read = |line: &DelayLine, buffer: &[f32]| {
                if smooth {
                    cubic([whole - 1, whole, whole + 1, whole + 2].map(|d| line.read(buffer, d)), part)
                } else {
                    let (a, b) = (line.read(buffer, whole), line.read(buffer, whole + 1));
                    a + (b - a) * part
                }
            };
            for i in range {
                let (delayed_l, delayed_r) = (read(line, buffer_l), read(line, buffer_r));
                line.write(buffer_l, in_l[i] + delayed_l * feedback);
                line.write(buffer_r, in_r[i] + delayed_r * feedback);
                line.advance();
                out_l[i] = in_l[i] * (1.0 - mix) + delayed_l * mix;
                out_r[i] = in_r[i] * (1.0 - mix) + delayed_r * mix;
            }
        });
        if self.rest.check(&[in_l, in_r], || peak(buffer_l) < SILENCE && peak(buffer_r) < SILENCE) {
            self.reset();
        }
    }

    fn reset(&mut self) {
        self.buffers.iter_mut().for_each(|b| b.fill(0.0));
    }

    /// Repeats until the feedback has fallen by 100 dB.
    fn tail(&self) -> i64 {
        let [time, feedback, ..] = *self.values.get();
        let repeats = if feedback > 0.0 { math::ln(1e-5) / math::ln(feedback) } else { 0.0 };
        (time * self.sample_rate) as i64 * (repeats as i64 + 1)
    }

    fn can_sleep(&self) -> bool {
        self.rest.resting()
    }
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use soraoto_plugin_sdk::testing::Rig;
    use std::{vec, vec::Vec};

    #[test]
    fn channels_repeat_on_their_own_side() {
        for interpolation in [0.0, 1.0] {
            let mut click = [vec![0.0; 2048], vec![0.0; 2048]];
            click[0][0] = 1.0;
            let [l, r] = Rig::<Delay>::new(48000.0).with(&[(1, 0.01), (2, 0.5), (3, 0.25), (4, interpolation)]).run(&[(IN, &click)], OUT);
            for (at, want) in [(0, 0.75), (480, 0.25), (960, 0.125), (1440, 0.0625)] {
                assert!((l[at] - want).abs() < 1e-3, "{at}: {}", l[at]);
            }
            assert!(peak(&r) == 0.0);
        }
    }

    #[test]
    fn reads_between_samples() {
        let sine = |shift: f32| (0..4096).map(|i| ((i as f32 - shift) * 0.1).sin()).collect::<Vec<_>>();
        for (interpolation, limit) in [(0.0, 2e-3), (1.0, 5e-5)] {
            let input = [sine(0.0), sine(0.0)];
            let [l, _] = Rig::<Delay>::new(48000.0).with(&[(1, 100.5 / 48000.0), (2, 0.0), (3, 1.0), (4, interpolation)]).run(&[(IN, &input)], OUT);
            let error = l.iter().zip(sine(100.5)).skip(200).map(|(a, b)| (a - b).abs()).fold(0.0, f32::max);
            assert!(error < limit, "{error}");
        }
    }
}
