//! True Peak Master Limiter: gain reduction with lookahead, from a detector with four times the sample rate.
#![no_std]
use soraoto_dsp::{
    delay::DelayLine,
    math::db_to_gain_cubic,
    rest::{peak, Rest, SILENCE},
    simd::F32x4,
};
use soraoto_plugin_sdk::{include_metadata, Audio, Buffer, Change, Config, Heap, Metadata, Plugin, Values};

include_metadata!();

const IN: u32 = 1;
const OUT: u32 = 2;
const MAX_LOOKAHEAD: f32 = 0.01;
const TAPS: usize = 16;
/// Interpolation at four phases, newest sample first. The third phase is the sample itself.
const FIR: [[f32; 4]; TAPS] = [
    [0.0, 0.0, 0.0, 0.0],
    [0.0008206534, 0.0006062182, 0.0, -0.0006831121],
    [-0.0044606124, -0.0033192024, 0.0, 0.0038032097],
    [0.0142018460, 0.0106808112, 0.0, -0.0125491048],
    [-0.0358343932, -0.0274107296, 0.0, 0.0335832023],
    [0.0802155793, 0.0633070493, 0.0, -0.0843815279],
    [-0.1802155157, -0.1536063898, 0.0, 0.2654048624],
    [0.6252724426, 0.8882498471, 1.0, 0.9208438353],
    [0.6252724426, 0.2960832824, 0.0, -0.1841687671],
    [-0.1802155157, -0.1097188498, 0.0, 0.0884682875],
    [0.0802155793, 0.0517966767, 0.0, -0.0454362073],
    [-0.0358343932, -0.0237559656, 0.0, 0.0217303074],
    [0.0142018460, 0.0095565153, 0.0, -0.0089636463],
    [-0.0044606124, -0.0030305761, 0.0, 0.0028904394],
    [0.0008206534, 0.0005613131, 0.0, -0.0005417785],
    [0.0, 0.0, 0.0, 0.0],
];
/// Covers the error of the finite detector and of the moving gain.
const MARGIN: f32 = 0.97;

/// The last samples twice in a row, so that they are always available as one slice, newest first.
struct Detector {
    history: [[f32; 2 * TAPS]; 2],
    at: usize,
}

impl Detector {
    const CLEAR: Self = Self { history: [[0.0; 2 * TAPS]; 2], at: 0 };

    #[inline(always)]
    fn peak(&mut self, samples: [f32; 2]) -> f32 {
        self.at = self.at.wrapping_sub(1) % TAPS;
        let mut most = F32x4::splat(0.0);
        for (history, x) in self.history.iter_mut().zip(samples) {
            history[self.at] = x;
            history[self.at + TAPS] = x;
            let recent: &[f32; TAPS] = history[self.at..].first_chunk().unwrap();
            let mut sum = F32x4::splat(0.0);
            for (x, c) in recent.iter().zip(&FIR) {
                sum = sum + F32x4::splat(*x) * F32x4::new(*c);
            }
            most = most.max(sum.abs());
        }
        most.to_array().into_iter().fold(0.0, |m, v| if v > m { v } else { m })
    }
}

/// Gain reduction. It falls in a straight line so that it arrives when the peak leaves the delay.
struct Envelope {
    gain: f32,
    target: f32,
    step: f32,
    hold: usize,
    /// The gain changed in the last sample. In f32 the release stops slightly below 1.
    moving: bool,
}

impl Envelope {
    const OPEN: Self = Self { gain: 1.0, target: 1.0, step: 0.0, hold: 0, moving: false };

    #[inline(always)]
    fn next(&mut self, wanted: f32, horizon: usize, release: f32) -> f32 {
        let before = self.gain;
        if wanted < 1.0 {
            if wanted < self.target {
                self.target = wanted;
                self.step = ((self.gain - wanted) / horizon as f32).max(0.0);
            }
            self.hold = self.hold.max(horizon);
        }
        if self.hold > 0 {
            if self.gain > self.target {
                self.gain = (self.gain - self.step).max(self.target);
            }
            self.hold -= 1;
            if self.hold == 0 {
                self.gain = self.gain.min(self.target);
            }
        } else {
            (self.target, self.step) = (1.0, 0.0);
            self.gain = (self.gain + (1.0 - self.gain) * release).min(1.0);
        }
        self.moving = self.gain != before || self.hold > 0;
        self.gain
    }
}

/// Transparent below a knee under the ceiling, then bends towards the ceiling. `amount` 0 is off.
#[inline(always)]
fn soft_knee(x: f32, ceiling: f32, amount: f32) -> f32 {
    if amount <= 0.0 {
        return x;
    }
    let a = x.abs();
    let knee = ceiling * (1.0 - 0.5 * amount);
    if a <= knee {
        return x;
    }
    let (span, d) = (ceiling - knee, a - knee);
    (knee + span * (d / (span + d))).copysign(x)
}

pub struct MasterLimiter {
    sample_rate: f32,
    values: Values<5>,
    lookahead: usize,
    line: DelayLine,
    buffers: [Buffer<f32>; 2],
    detector: Detector,
    envelope: Envelope,
    rest: Rest,
}

/// One more than the lookahead, because the newest sample is written before the oldest is read.
fn line_len(config: &Config) -> usize {
    DelayLine::len_for((MAX_LOOKAHEAD * config.sample_rate) as usize + 2)
}

impl Plugin for MasterLimiter {
    const METADATA: &'static Metadata = &METADATA;

    fn heap_bytes(config: &Config) -> usize {
        2 * Heap::bytes::<f32>(line_len(config))
    }

    fn new(config: &Config, heap: &mut Heap) -> Self {
        let len = line_len(config);
        Self {
            sample_rate: config.sample_rate,
            values: Values::default(),
            lookahead: 1,
            line: DelayLine::new(len),
            buffers: [heap.take(len), heap.take(len)],
            detector: Detector::CLEAR,
            envelope: Envelope::OPEN,
            rest: Rest::new(config.sample_rate),
        }
    }

    fn set_param(&mut self, index: usize, change: Change) {
        self.values.set(index, change);
        if index == 2 {
            self.lookahead = ((change.value * self.sample_rate) as usize).max(1);
        }
    }

    fn process(&mut self, audio: &mut Audio) {
        let (frames, rate, lookahead) = (audio.frames(), self.sample_rate, self.lookahead);
        let Some(([in_l, in_r], [out_l, out_r])) = audio.stereo_io(IN, OUT) else { return };
        let [buffer_l, buffer_r] = &mut self.buffers;
        let horizon = lookahead.saturating_sub(8).max(1);
        self.values.each(frames, |range, &[ceiling, release, _, soft_clip, input_gain]| {
            let (ceiling, input_gain) = (db_to_gain_cubic(ceiling), db_to_gain_cubic(input_gain));
            let release = (1.0 / (release * rate)).min(1.0);
            let detect = ceiling * MARGIN;
            for i in range {
                let l = soft_knee(in_l[i] * input_gain, ceiling, soft_clip);
                let r = soft_knee(in_r[i] * input_gain, ceiling, soft_clip);
                let peak = self.detector.peak([l, r]);
                let gain = self.envelope.next(if peak > detect { detect / peak } else { 1.0 }, horizon, release);
                self.line.write(buffer_l, l);
                self.line.write(buffer_r, r);
                self.line.advance();
                out_l[i] = (self.line.read(buffer_l, lookahead + 1) * gain).clamp(-ceiling, ceiling);
                out_r[i] = (self.line.read(buffer_r, lookahead + 1) * gain).clamp(-ceiling, ceiling);
            }
        });
        let still = !self.envelope.moving;
        if self.rest.check(&[in_l, in_r], || still && peak(buffer_l) < SILENCE && peak(buffer_r) < SILENCE) {
            self.clear();
        }
    }

    fn reset(&mut self) {
        self.clear();
        self.envelope = Envelope::OPEN;
    }

    fn latency(&self) -> i32 {
        self.lookahead as i32
    }

    fn can_sleep(&self) -> bool {
        self.rest.resting()
    }
}

impl MasterLimiter {
    fn clear(&mut self) {
        self.buffers.iter_mut().for_each(|b| b.fill(0.0));
        self.detector = Detector::CLEAR;
    }
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use soraoto_plugin_sdk::testing::{Rig, Stereo};
    use std::vec::Vec;

    const RATE: f32 = 48000.0;

    fn sine(hz: f64, level: f64, phase: f64) -> Stereo {
        let x: Vec<_> = (0..28160).map(|i| (level * (core::f64::consts::TAU * hz * i as f64 / RATE as f64 + phase).sin()) as f32).collect();
        [x.clone(), x]
    }

    #[test]
    fn quiet_input_is_only_delayed() {
        let mut rig = Rig::<MasterLimiter>::new(RATE).with(&[(4, 0.08)]);
        let latency = rig.plugin.latency() as usize;
        let input = sine(1000.0, 0.5, 0.0);
        let [l, _] = rig.run(&[(IN, &input)], OUT);
        assert!((239..=240).contains(&latency));
        assert_eq!(l[latency..], input[0][..input[0].len() - latency]);
    }

    #[test]
    fn rests_after_the_release() {
        let mut rig = Rig::<MasterLimiter>::new(RATE);
        rig.run(&[(IN, &sine(200.0, 3.0, 0.0))], OUT);
        assert!(!rig.plugin.can_sleep());
        rig.run(&[(IN, &sine(0.0, 0.0, 0.0).map(|x| x.repeat(6)))], OUT);
        assert!(rig.plugin.can_sleep() && rig.plugin.envelope.gain > 0.999);
    }

    /// True peak by Catmull-Rom interpolation at four phases.
    #[test]
    fn holds_the_true_peak() {
        let ceiling = 10f32.powf(-1.0 / 20.0);
        for (input, input_gain) in [(sine(20000.0, 1.35, 0.77), 0.0), (sine(24000.0, 2.4, 1.0), 0.0), (sine(997.0, 1.0, 0.0), 12.0)] {
            let [l, _] = Rig::<MasterLimiter>::new(RATE).with(&[(5, input_gain)]).run(&[(IN, &input)], OUT);
            let most = l[3000..].windows(4).flat_map(|w| {
                let &[a, b, c, d] = w.first_chunk().unwrap();
                [0.0f32, 0.25, 0.5, 0.75].map(|t| (0.5 * (2.0 * b + (c - a) * t + (2.0 * a - 5.0 * b + 4.0 * c - d) * t * t + (3.0 * b - a - 3.0 * c + d) * t * t * t)).abs())
            });
            let most = most.fold(0.0, f32::max);
            assert!(most <= ceiling * 1.001 && most > ceiling * 0.5, "{most}");
        }
    }
}
