//! Flanger: one moving copy on each side that feeds itself. Both sides are read side by side.
#![no_std]
use soraoto_dsp::{
    delay::{cubic_x4, DelayLine},
    lfo::Lfo,
    math::sine_turns_x4,
    rest::{peak, Rest, SILENCE},
    simd::F32x4,
};
use soraoto_plugin_sdk::{include_metadata, Audio, Buffer, Change, Config, Heap, Metadata, Place, Plugin, Values};

include_metadata!();

const IN: u32 = 1;
const OUT: u32 = 2;
/// The longest delay, twice, as the movement can double it.
const MAX_SECONDS: f32 = 0.02;

pub struct Flanger {
    sample_rate: f32,
    values: Values<7>,
    lfo: Lfo,
    line: DelayLine,
    buffers: [Buffer<f32>; 2],
    rest: Rest,
}

fn line_len(config: &Config) -> usize {
    DelayLine::len_for((MAX_SECONDS * config.sample_rate) as usize + 4)
}

impl Plugin for Flanger {
    const METADATA: &'static Metadata = &METADATA;

    fn heap_bytes(config: &Config) -> usize {
        2 * Heap::bytes::<f32>(line_len(config))
    }

    fn new(config: &Config, heap: &mut Heap) -> Self {
        let len = line_len(config);
        Self { sample_rate: config.sample_rate, values: Values::default(), lfo: Lfo::default(), line: DelayLine::new(len), buffers: [heap.take(len), heap.take(len)], rest: Rest::new(config.sample_rate) }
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
        let [buffer_l, buffer_r] = &mut self.buffers;
        let (line, lfo) = (&mut self.line, &mut self.lfo);
        self.values.each(frames, |range, &[rate, cycle, depth, delay, feedback, spread, mix]| {
            let v = F32x4::splat;
            let step = Lfo::step(rate, cycle, sample_rate);
            let middle = delay * sample_rate;
            let (apart, middle, swing) = (F32x4::new([0.0, spread * 0.5, 0.0, 0.0]), v(middle), v(middle * depth));
            for i in range {
                // The newest sample in the line is the one before this one, so the shortest delay is two samples.
                let delay = (middle + swing * sine_turns_x4(v(lfo.next(step)) + apart)).max(v(2.0)) - v(1.0);
                let [l, r, ..] = cubic_x4(line, [buffer_l, buffer_r, buffer_l, buffer_r], delay).to_array();
                line.write(buffer_l, in_l[i] + l * feedback);
                line.write(buffer_r, in_r[i] + r * feedback);
                line.advance();
                out_l[i] = in_l[i] * (1.0 - mix) + l * mix;
                out_r[i] = in_r[i] * (1.0 - mix) + r * mix;
            }
        });
        if self.rest.check(&[in_l, in_r], || peak(buffer_l) < SILENCE && peak(buffer_r) < SILENCE) {
            self.reset();
        }
    }

    fn reset(&mut self) {
        self.buffers.iter_mut().for_each(|b| b.fill(0.0));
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
    use std::{vec, vec::Vec};

    #[test]
    fn the_copy_comes_after_the_delay_and_comes_back() {
        // 48 samples, without movement.
        let mut x = vec![0.0; 480];
        x[0] = 1.0;
        let [l, _] = Rig::<Flanger>::new(48000.0).with(&[(3, 0.0), (4, 0.001), (5, 0.5), (7, 0.5)]).run(&[(IN, &[x.clone(), x])], OUT);
        for (i, want) in [(0, 0.5), (48, 0.5), (96, 0.25), (144, 0.125), (47, 0.0), (49, 0.0)] {
            assert!((l[i] - want).abs() < 2e-3, "{i}: {}", l[i]);
        }
    }

    #[test]
    fn the_cycle_counts_instead_of_the_rate() {
        let x: Vec<f32> = (0..24000).map(|i| (i as f32 * 0.1).sin()).collect();
        let run = |ids: &[(u32, f32)]| Rig::<Flanger>::new(48000.0).with(ids).run(&[(IN, &[x.clone(), x.clone()])], OUT);
        assert_eq!(run(&[(1, 2.0)]), run(&[(1, 7.0), (2, 0.5)]));
        let [l, r] = run(&[(6, 0.0)]);
        assert_eq!(l, r);
    }

    #[test]
    fn keeps_its_promises() {
        promises::<Flanger>(&[], IN, OUT, 8.0);
        for feedback in [-0.95, 0.95] {
            promises::<Flanger>(&[(1, 10.0), (3, 1.0), (4, 0.01), (5, feedback), (6, 1.0), (7, 1.0)], IN, OUT, 40.0);
            promises::<Flanger>(&[(4, 0.0001), (5, feedback)], IN, OUT, 40.0);
        }
    }
}
