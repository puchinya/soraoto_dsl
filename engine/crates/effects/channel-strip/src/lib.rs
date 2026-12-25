//! Channel Strip: high-pass, three bells, low-pass, compressor, width and balance.
#![no_std]
use soraoto_dsp::{
    math::{db_to_gain_cubic, exp2_cubic},
    rest::{peak, Rest, SILENCE},
};
use soraoto_plugin_sdk::{include_metadata, Audio, Change, Config, Heap, Metadata, Plugin, Values};

include_metadata!();

const IN: u32 = 1;
const OUT: u32 = 2;

pub struct ChannelStrip {
    sample_rate: f32,
    values: Values<19>,
    channels: [Filters; 2],
    envelope: f32,
    rest: Rest,
}

#[derive(Copy, Clone, Default)]
struct Filters {
    high_pass: f32,
    low_pass: f32,
    bells: [Bell; 3],
}

/// State-variable filter.
#[derive(Copy, Clone, Default)]
struct Bell {
    low: f32,
    band: f32,
}

#[derive(Copy, Clone)]
struct BellCoefficients {
    frequency: f32,
    damping: f32,
    gain: f32,
}

struct Coefficients {
    high_pass: f32,
    low_pass: f32,
    bells: [BellCoefficients; 3],
}

impl Coefficients {
    fn new(p: &[f32; 19], sample_rate: f32) -> Self {
        let frequency = |hz: f32| (core::f32::consts::TAU * hz.clamp(10.0, sample_rate * 0.43) / sample_rate).clamp(0.0001, 0.92);
        let bell = |i: usize| BellCoefficients {
            frequency: frequency(p[i]),
            damping: (1.0 / p[i + 2].clamp(0.2, 8.0)).clamp(0.08, 2.0),
            gain: db_to_gain_cubic(p[i + 1]) - 1.0,
        };
        Self { high_pass: frequency(p[0]), low_pass: frequency(p[10]), bells: [bell(1), bell(4), bell(7)] }
    }
}

impl Filters {
    #[inline(always)]
    fn run(&mut self, x: f32, c: &Coefficients) -> f32 {
        self.high_pass += c.high_pass * (x - self.high_pass);
        let mut x = x - self.high_pass;
        for (s, c) in self.bells.iter_mut().zip(&c.bells) {
            let high = x - s.low - c.damping * s.band;
            s.band += c.frequency * high;
            s.low += c.frequency * s.band;
            x += s.band * c.gain * 0.78;
        }
        self.low_pass += c.low_pass * (x - self.low_pass);
        self.low_pass
    }

    fn peak(&self) -> f32 {
        let [a, b, c] = self.bells;
        peak(&[self.high_pass, self.low_pass, a.low, a.band, b.low, b.band, c.low, c.band])
    }
}

/// log2(x) for x >= 1, by a quartic.
fn log2(x: f32) -> f32 {
    let bits = x.to_bits();
    let f = f32::from_bits((bits & 0x007f_ffff) | (127 << 23)) - 1.0;
    ((bits >> 23) as i32 - 127) as f32 + f * (core::f32::consts::LOG2_E + f * (-0.721_347_5 + f * (0.480_898_35 - f * 0.360_673_76)))
}

impl Plugin for ChannelStrip {
    const METADATA: &'static Metadata = &METADATA;

    fn new(config: &Config, _: &mut Heap) -> Self {
        Self { sample_rate: config.sample_rate, values: Values::default(), channels: Default::default(), envelope: 0.0, rest: Rest::new(config.sample_rate) }
    }

    fn set_param(&mut self, index: usize, change: Change) {
        self.values.set(index, change);
    }

    fn process(&mut self, audio: &mut Audio) {
        let (frames, rate) = (audio.frames(), self.sample_rate);
        let Some(([in_l, in_r], [out_l, out_r])) = audio.stereo_io(IN, OUT) else { return };
        let [mut left, mut right] = self.channels;
        let mut envelope = self.envelope;
        self.values.each(frames, |range, p| {
            let c = Coefficients::new(p, rate);
            let [threshold_db, ratio, attack, release, makeup_db, width, balance, mix] = *p.last_chunk().unwrap();
            let (threshold, makeup, slope) = (db_to_gain_cubic(threshold_db), db_to_gain_cubic(makeup_db), 1.0 / ratio);
            let attack = 1.0 / (attack * rate + 1.0);
            let release = 1.0 / (release * rate + 1.0);
            let (balance_l, balance_r) = (1.0 - balance.max(0.0), 1.0 + balance.min(0.0));
            for i in range {
                let (l, r) = (left.run(in_l[i], &c), right.run(in_r[i], &c));
                let (a, b) = (l.abs(), r.abs());
                let level = if a > b { a } else { b };
                envelope += (level - envelope) * if level > envelope { attack } else { release };
                let mut gain = makeup;
                if envelope > threshold {
                    gain *= threshold * exp2_cubic(log2(envelope / threshold) * slope) / envelope;
                }
                let (l, r) = (l * gain, r * gain);
                let (mid, side) = ((l + r) * 0.5, (l - r) * 0.5 * width);
                out_l[i] = in_l[i] * (1.0 - mix) + (mid + side) * balance_l * mix;
                out_r[i] = in_r[i] * (1.0 - mix) + (mid - side) * balance_r * mix;
            }
        });
        (self.channels, self.envelope) = ([left, right], envelope);
        // The compressor may rest once it is far below its lowest threshold.
        if self.rest.check(&[in_l, in_r], || left.peak() < SILENCE && right.peak() < SILENCE && envelope < 1e-6) {
            self.reset();
        }
    }

    fn reset(&mut self) {
        (self.channels, self.envelope) = Default::default();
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
    use std::vec::Vec;

    const RATE: f32 = 48000.0;

    fn sine(hz: f32, level: f32) -> Stereo {
        let x: Vec<_> = (0..24000).map(|i| level * (core::f32::consts::TAU * hz * i as f32 / RATE).sin()).collect();
        [x.clone(), x]
    }
    /// Level of the second half in dB, against the input.
    fn response(rig: Rig<ChannelStrip>, hz: f32, level: f32) -> f32 {
        let mut rig = rig;
        let [l, _] = rig.run(&[(IN, &sine(hz, level))], OUT);
        20.0 * (peak(&l[12000..]) / level).log10()
    }
    /// Everything that can be neutral is neutral.
    fn open() -> Rig<ChannelStrip> {
        Rig::new(RATE).with(&[(1, 20.0), (11, 20000.0), (12, 0.0), (13, 1.0)])
    }

    #[test]
    fn filters_and_bells() {
        assert!(response(open(), 1000.0, 0.1).abs() < 0.3);
        assert!(response(open().with(&[(1, 1000.0)]), 60.0, 0.1) < -20.0);
        assert!(response(open().with(&[(11, 4000.0)]), 16000.0, 0.1) < -6.0);
        for (gain, id, hz) in [(9.0, 3, 180.0), (-12.0, 6, 1200.0), (9.0, 9, 7200.0)] {
            let change = response(open().with(&[(id, gain)]), hz, 0.1);
            assert!(change * gain > 0.0 && change.abs() > 3.0, "{id}: {change}");
        }
    }

    #[test]
    fn compresses_above_the_threshold_only() {
        let rig = || open().with(&[(12, -20.0), (13, 4.0), (14, 0.001)]);
        assert!(response(rig(), 1000.0, 0.05).abs() < 0.3);
        assert!(response(rig(), 1000.0, 0.8) < -10.0);
    }

    #[test]
    fn width_and_balance() {
        let mut input = sine(500.0, 0.3);
        input[1].iter_mut().for_each(|x| *x = -*x);
        let [l, _] = open().with(&[(17, 0.0)]).run(&[(IN, &input)], OUT);
        assert!(peak(&l) < 1e-6);
        let [l, r] = open().with(&[(18, 1.0)]).run(&[(IN, &sine(500.0, 0.3))], OUT);
        assert!(peak(&l) == 0.0 && peak(&r) > 0.2);
    }
}
