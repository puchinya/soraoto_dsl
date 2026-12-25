//! Compressor of spec §65.4: feed-forward, both channels linked, gain smoothed in decibels.
//! `max_reduction` = -200 dB stands for no limit, a sidechain filter at 0 Hz for no filter.
#![no_std]
use soraoto_dsp::{
    biquad::{Biquad, Shape, State, BUTTERWORTH},
    delay::DelayLine,
    math,
    math64::{one_pole, samples},
    rest::{peak, Rest, SILENCE},
};
use soraoto_plugin_sdk::{include_metadata, Audio, Buffer, Change, Config, Heap, Metadata, Plugin, Values};

include_metadata!();

const IN: u32 = 1;
const KEY: u32 = 2;
const OUT: u32 = 3;
const MAX_LOOKAHEAD: f32 = 0.05;
/// Index of the parameter.
const LOOKAHEAD: usize = 9;

/// A filter in front of the detector. 0 Hz is off.
#[derive(Default)]
struct KeyFilter {
    frequency: f32,
    filter: Biquad,
    state: State,
}

impl KeyFilter {
    fn tune(&mut self, shape: Shape, frequency: f32, rate: f32) {
        if frequency != self.frequency {
            self.frequency = frequency;
            self.filter = Biquad::new(shape, frequency.max(10.0) as f64, BUTTERWORTH, 0.0, rate as f64);
        }
    }
    #[inline(always)]
    fn run(&mut self, x: [f64; 2]) -> [f64; 2] {
        if self.frequency > 0.0 {
            self.state.run(&self.filter, x)
        } else {
            x
        }
    }
}

pub struct Compressor {
    sample_rate: f32,
    values: Values<13>,
    lookahead: usize,
    line: DelayLine,
    buffers: [Buffer<f32>; 2],
    high_pass: KeyFilter,
    low_pass: KeyFilter,
    /// f64, because the steps of a long time constant are smaller than those of f32.
    power: f64,
    reduction: f64,
    rest: Rest,
}

/// Change of level in dB that the static curve asks for at `x` dB.
#[inline(always)]
fn curve(x: f32, threshold: f32, slope: f32, knee: f32) -> f32 {
    let over = x - threshold;
    if over * 2.0 <= -knee {
        0.0
    } else if over * 2.0 >= knee {
        slope * over
    } else {
        let into = over + knee * 0.5;
        slope * into * into / (2.0 * knee)
    }
}

fn line_len(config: &Config) -> usize {
    DelayLine::len_for(samples(MAX_LOOKAHEAD, config.sample_rate) + 1)
}

impl Plugin for Compressor {
    const METADATA: &'static Metadata = &METADATA;

    fn heap_bytes(config: &Config) -> usize {
        2 * Heap::bytes::<f32>(line_len(config))
    }

    fn new(config: &Config, heap: &mut Heap) -> Self {
        let len = line_len(config);
        Self {
            sample_rate: config.sample_rate,
            values: Values::default(),
            lookahead: 0,
            line: DelayLine::new(len),
            buffers: [heap.take(len), heap.take(len)],
            high_pass: KeyFilter::default(),
            low_pass: KeyFilter::default(),
            power: 0.0,
            reduction: 0.0,
            rest: Rest::new(config.sample_rate),
        }
    }

    fn set_param(&mut self, index: usize, change: Change) {
        self.values.set(index, change);
        if index == LOOKAHEAD {
            self.lookahead = samples(change.value, self.sample_rate);
        }
    }

    fn process(&mut self, audio: &mut Audio) {
        let (frames, rate, lookahead) = (audio.frames(), self.sample_rate, self.lookahead);
        let Some(([in_l, in_r], key, [out_l, out_r])) = audio.stereo_io_with_key(IN, KEY, OUT) else { return };
        let [key_l, key_r] = key.unwrap_or([in_l, in_r]);
        let [buffer_l, buffer_r] = &mut self.buffers;
        let (high_pass, low_pass) = (&mut self.high_pass, &mut self.low_pass);
        let (mut power, mut reduction) = (self.power, self.reduction);
        self.values.each(frames, |range, &[threshold, ratio, knee, attack, release, rms, window, makeup, mix, _, most, high, low]| {
            high_pass.tune(Shape::HighPass, high, rate);
            low_pass.tune(Shape::LowPass, low, rate);
            let factor = |seconds: f32| one_pole(seconds as f64, rate as f64);
            let (attack, release) = (factor(attack), factor(release));
            let window = if rms >= 0.5 { factor(window) } else { 1.0 };
            let slope = 1.0 / ratio - 1.0;
            for i in range {
                let x = low_pass.run(high_pass.run([key_l[i] as f64, key_r[i] as f64]));
                let (l, r) = (x[0] * x[0], x[1] * x[1]);
                power += (if l > r { l } else { r } - power) * window;
                // 10 log10 of the power is the level in dB. The floor is -160 dB.
                let level = 10.0 / core::f32::consts::LN_10 * math::ln((power as f32).max(1e-16));
                let target = curve(level, threshold, slope, knee).max(most) as f64;
                reduction += (target - reduction) * if target < reduction { attack } else { release };
                let gain = math::db_to_gain(reduction as f32 + makeup);
                self.line.write(buffer_l, in_l[i]);
                self.line.write(buffer_r, in_r[i]);
                self.line.advance();
                let (l, r) = (self.line.read(buffer_l, lookahead + 1), self.line.read(buffer_r, lookahead + 1));
                let gain = (1.0 - mix) + gain * mix;
                (out_l[i], out_r[i]) = (l * gain, r * gain);
            }
        });
        (self.power, self.reduction) = (power, reduction);
        let settled = || {
            let filters = high_pass.state.peak() < SILENCE && low_pass.state.peak() < SILENCE;
            filters && power < 1e-12 && reduction > -1e-4 && peak(buffer_l) < SILENCE && peak(buffer_r) < SILENCE
        };
        if self.rest.check(&[in_l, in_r, key_l, key_r], settled) {
            self.reset();
        }
    }

    fn reset(&mut self) {
        self.buffers.iter_mut().for_each(|b| b.fill(0.0));
        (self.high_pass.state, self.low_pass.state) = Default::default();
        (self.power, self.reduction) = (0.0, 0.0);
    }

    fn latency(&self) -> i32 {
        self.lookahead as i32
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
    use std::{vec, vec::Vec};

    const RATE: f32 = 48000.0;

    /// A constant level has the same peak and RMS.
    fn level(db: f32, frames: usize) -> Stereo {
        let x = 10f32.powf(db / 20.0);
        [vec![x; frames], vec![-x; frames]]
    }
    fn db(x: f32) -> f32 {
        20.0 * x.abs().log10()
    }

    #[test]
    fn static_curve() {
        for detector in [0.0, 1.0] {
            for (knee, input, want) in [(0.0, -30.0, -30.0), (0.0, -8.0, -17.0), (6.0, -24.0, -24.0), (6.0, -20.0, -20.0 - 0.75 * 9.0 / 12.0), (6.0, 0.0, -15.0)] {
                let mut rig = Rig::<Compressor>::new(RATE).with(&[(1, -20.0), (3, knee), (6, detector)]);
                let [l, r] = rig.run(&[(IN, &level(input, 48000))], OUT);
                assert!((db(l[47999]) - want).abs() < 0.01 && l[47999] == -r[47999], "knee {knee}, {input} dB: {}", db(l[47999]));
            }
        }
    }

    #[test]
    fn time_constants_makeup_mix_and_limit() {
        // 20 dB above the threshold at 4:1 is 15 dB of reduction; after one time constant 1 - 1/e of it.
        let rig = || Rig::<Compressor>::new(RATE).with(&[(1, -20.0), (3, 0.0), (4, 0.01), (5, 0.1)]);
        let mut r = rig();
        let [l, _] = r.run(&[(IN, &level(0.0, 48000))], OUT);
        assert!((db(l[479]) + 15.0 * 0.632_12).abs() < 0.01, "{}", db(l[479]));
        let [l, _] = r.run(&[(IN, &level(-40.0, 9600))], OUT);
        assert!((db(l[4799]) + 40.0 + 15.0 * 0.367_88).abs() < 0.01, "{}", db(l[4799]));
        let last = |r: Rig<Compressor>| { let mut r = r; db(r.run(&[(IN, &level(0.0, 48000))], OUT)[0][47999]) };
        assert!((last(rig().with(&[(8, 6.0)])) + 9.0).abs() < 0.01);
        assert!((last(rig().with(&[(11, -5.0)])) + 5.0).abs() < 0.01);
        assert!((last(rig().with(&[(9, 0.0)]))).abs() < 0.001);
    }

    #[test]
    fn lookahead_delays_the_sound_but_not_the_detector() {
        let mut rig = Rig::<Compressor>::new(RATE).with(&[(1, -20.0), (3, 0.0), (4, 0.0), (10, 0.005)]);
        assert_eq!(rig.plugin.latency(), 240);
        let [l, _] = rig.run(&[(IN, &level(0.0, 960))], OUT);
        assert!(l[239] == 0.0 && (db(l[240]) + 15.0).abs() < 0.01);
    }

    #[test]
    fn listens_to_the_filtered_sidechain() {
        let hum: Vec<f32> = (0..48000).map(|i| (core::f32::consts::TAU * 50.0 * i as f32 / RATE).sin()).collect();
        let (hum, quiet) = ([hum.clone(), hum], level(-50.0, 48000));
        let reduced = |ids: &[(u32, f32)]| db(Rig::<Compressor>::new(RATE).with(&[(1, -30.0)]).with(ids).run(&[(IN, &quiet), (KEY, &hum)], OUT)[0][47999]) + 50.0;
        assert!(reduced(&[]) < -15.0);
        assert!(reduced(&[(12, 2000.0)]) > -0.1);
        assert!(reduced(&[(13, 2000.0)]) < -15.0);
    }

    #[test]
    fn rests_when_everything_has_settled() {
        let mut rig = Rig::<Compressor>::new(RATE).with(&[(1, -40.0), (5, 0.5), (10, 0.01)]);
        rig.run(&[(IN, &level(0.0, 9600))], OUT);
        assert!(!rig.plugin.can_sleep());
        rig.run(&[(IN, &[vec![0.0; 48000 * 9], vec![0.0; 48000 * 9]])], OUT);
        assert!(rig.plugin.can_sleep());
    }
}
