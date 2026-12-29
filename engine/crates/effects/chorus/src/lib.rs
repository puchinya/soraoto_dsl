//! Chorus: up to four moving copies on each side, computed side by side.
#![no_std]
use soraoto_dsp::{
    biquad::{KeyFilter, Shape},
    delay::DelayLine,
    lfo::Lfo,
    math::sine_turns_x4,
    rest::{peak, Rest, SILENCE},
    simd::F32x4,
};
use soraoto_plugin_sdk::{include_metadata, Audio, Buffer, Change, Config, Heap, Metadata, Plugin, Values};

include_metadata!();

const IN: u32 = 1;
const OUT: u32 = 2;
/// The longest delay, twice, as the movement can double it.
const MAX_SECONDS: f32 = 0.08;

pub struct Chorus {
    sample_rate: f32,
    values: Values<7>,
    lfo: Lfo,
    line: DelayLine,
    buffers: [Buffer<f32>; 2],
    low_cut: KeyFilter,
    rest: Rest,
}

fn line_len(config: &Config) -> usize {
    DelayLine::len_for((MAX_SECONDS * config.sample_rate) as usize + 4)
}

/// Each lane at its own delay, by a cubic through four samples. A delay of 0 is the newest sample.
#[inline(always)]
fn read(line: &DelayLine, buffers: [&[f32]; 4], delay: F32x4) -> F32x4 {
    let whole = delay.floor();
    let (t, at) = (delay - whole, whole.to_indices());
    let rows = core::array::from_fn(|k| {
        let (b, at) = (buffers[k], at[k]);
        F32x4::new([line.read(b, at), line.read(b, at + 1), line.read(b, at + 2), line.read(b, at + 3)])
    });
    let [a, b, c, d] = F32x4::transpose(rows);
    let v = F32x4::splat;
    let c1 = v(0.5) * (c - a);
    let c2 = a - v(2.5) * b + v(2.0) * c - v(0.5) * d;
    let c3 = v(0.5) * (d - a) + v(1.5) * (b - c);
    ((c3 * t + c2) * t + c1) * t + b
}

impl Plugin for Chorus {
    const METADATA: &'static Metadata = &METADATA;

    fn heap_bytes(config: &Config) -> usize {
        2 * Heap::bytes::<f32>(line_len(config))
    }

    fn new(config: &Config, heap: &mut Heap) -> Self {
        let len = line_len(config);
        Self {
            sample_rate: config.sample_rate,
            values: Values::default(),
            lfo: Lfo::default(),
            line: DelayLine::new(len),
            buffers: [heap.take(len), heap.take(len)],
            low_cut: KeyFilter::default(),
            rest: Rest::new(config.sample_rate),
        }
    }

    fn set_param(&mut self, index: usize, change: Change) {
        self.values.set(index, change);
    }

    fn position(&mut self, sample: i64) {
        self.lfo.place(sample);
    }

    fn process(&mut self, audio: &mut Audio) {
        let (frames, rate) = (audio.frames(), self.sample_rate);
        let Some(([in_l, in_r], [out_l, out_r])) = audio.stereo_io(IN, OUT) else { return };
        if self.rest.resting() {
            self.lfo.loosen();
        }
        self.lfo.begin(frames, self.values.get()[0] as f64 / rate as f64);
        let [buffer_l, buffer_r] = &mut self.buffers;
        let (line, lfo, low_cut) = (&mut self.line, &mut self.lfo, &mut self.low_cut);
        self.values.each(frames, |range, &[speed, depth, delay, voices, width, low, mix]| {
            low_cut.tune(Shape::HighPass, low, rate);
            let (step, voices) = (speed as f64 / rate as f64, voices as usize);
            // Half the distance between two copies lies between the sides at the full width.
            let (apart, across) = (1.0 / voices as f32, width * 0.5 / voices as f32);
            let level = [1.0, 0.707_106_77, 0.577_350_3, 0.5][voices - 1];
            let v = F32x4::splat;
            // One or two copies of both sides fit into one vector.
            let pair = voices <= 2;
            let first = if pair { F32x4::new([0.0, apart, across, apart + across]) } else { F32x4::new([0.0, apart, 2.0 * apart, 3.0 * apart]) };
            let gains = if pair { F32x4::new([level, if voices == 2 { level } else { 0.0 }, level, if voices == 2 { level } else { 0.0 }]) } else { F32x4::new([level, level, level, if voices == 4 { level } else { 0.0 }]) };
            // One sample is the least that the cubic can read.
            let middle = delay * rate;
            let (middle, swing, least) = (v(middle), v(middle * depth), v(1.0));
            for i in range {
                line.write(buffer_l, in_l[i]);
                line.write(buffer_r, in_r[i]);
                line.advance();
                let phase = v(lfo.next(step)) + first;
                let at = |phase: F32x4| (middle + swing * sine_turns_x4(phase)).max(least);
                let (l, r) = if pair {
                    let [a, b, c, d] = (read(line, [buffer_l, buffer_l, buffer_r, buffer_r], at(phase)) * gains).to_array();
                    (a + b, c + d)
                } else {
                    let sum = |x: F32x4| { let [a, b, c, d] = (x * gains).to_array(); (a + b) + (c + d) };
                    (sum(read(line, [buffer_l; 4], at(phase))), sum(read(line, [buffer_r; 4], at(phase + v(across)))))
                };
                let [l, r] = low_cut.run([l as f64, r as f64]);
                out_l[i] = in_l[i] * (1.0 - mix) + l as f32 * mix;
                out_r[i] = in_r[i] * (1.0 - mix) + r as f32 * mix;
            }
        });
        if self.rest.check(&[in_l, in_r], || peak(buffer_l) < SILENCE && peak(buffer_r) < SILENCE && low_cut.state.peak() < SILENCE) {
            self.reset();
        }
    }

    fn reset(&mut self) {
        self.buffers.iter_mut().for_each(|b| b.fill(0.0));
        self.low_cut.state = Default::default();
        self.lfo.loosen();
    }

    fn tail(&self) -> i64 {
        (MAX_SECONDS * self.sample_rate) as i64
    }

    fn can_sleep(&self) -> bool {
        self.rest.resting()
    }
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use soraoto_plugin_sdk::testing::{Rig, Stereo};
    use std::{f32::consts::TAU, vec, vec::Vec};

    const RATE: f32 = 48000.0;

    fn sine(hz: f32, from: usize, frames: usize) -> Stereo {
        let x: Vec<f32> = (from..from + frames).map(|i| 0.5 * (TAU * ((hz * i as f32 / RATE) % 1.0)).sin()).collect();
        [x.clone(), x]
    }

    #[test]
    fn a_still_copy_is_the_sound_later() {
        // 10.25 samples: between two samples the cubic is close, not exact.
        for (delay, tolerance) in [(480.0, 1e-6), (480.25, 1e-3)] {
            let x = sine(500.0, 0, 4800);
            let [l, _] = Rig::<Chorus>::new(RATE).with(&[(2, 0.0), (3, delay / RATE), (4, 1.0), (7, 1.0)]).run(&[(IN, &x)], OUT);
            let want = |i: usize| 0.5 * (TAU * 500.0 * (i as f32 - delay) / RATE).sin();
            for i in 1000..4800 {
                assert!((l[i] - want(i)).abs() < tolerance + 2e-3, "{i}: {} {}", l[i], want(i));
            }
        }
    }

    #[test]
    fn copies_differ_between_the_sides_only_with_width() {
        let x = sine(440.0, 0, 48000);
        for voices in 1..=4 {
            let run = |width: f32| Rig::<Chorus>::new(RATE).with(&[(2, 0.5), (4, voices as f32), (5, width)]).run(&[(IN, &x)], OUT);
            let [l, r] = run(0.0);
            assert_eq!(l, r, "{voices} voices");
            let [l, r] = run(1.0);
            assert!(l.iter().zip(&r).any(|(l, r)| (l - r).abs() > 0.1), "{voices} voices");
        }
    }

    #[test]
    fn from_the_middle_it_sounds_like_from_the_beginning() {
        let with = [(1, 0.7), (2, 0.4), (4, 3.0)];
        let mut whole = Rig::<Chorus>::new(RATE).with(&with);
        whole.run(&[(IN, &sine(440.0, 0, 96000))], OUT);
        let [want, _] = whole.run(&[(IN, &sine(440.0, 96000, 9600))], OUT);
        let mut part = Rig::<Chorus>::new(RATE).with(&with);
        part.at = 96000;
        let [l, _] = part.run(&[(IN, &sine(440.0, 96000, 9600))], OUT);
        assert!(l[4000..].iter().zip(&want[4000..]).all(|(a, b)| (a - b).abs() < 1e-3));
        // Also after a silence in which the engine did not call it.
        let zero = [vec![0.0; 96000], vec![0.0; 96000]];
        part.run(&[(IN, &zero)], OUT);
        assert!(part.plugin.can_sleep());
        part.at = 96000;
        let [l, _] = part.run(&[(IN, &sine(440.0, 96000, 9600))], OUT);
        assert!(l[4000..].iter().zip(&want[4000..]).all(|(a, b)| (a - b).abs() < 1e-3));
    }

    #[test]
    fn the_ends_of_the_ranges_are_finite() {
        for (rate, delay, voices) in [(10.0, 0.001, 1.0), (10.0, 0.04, 4.0), (0.01, 0.04, 2.0)] {
            for sample_rate in [44100.0, 96000.0] {
                let [l, r] = Rig::<Chorus>::new(sample_rate).with(&[(1, rate), (2, 1.0), (3, delay), (4, voices), (6, 1000.0), (7, 1.0)]).run(&[(IN, &sine(3000.0, 0, 48000))], OUT);
                assert!(peak(&l) < 2.0 && peak(&r) < 2.0);
            }
        }
    }
}
