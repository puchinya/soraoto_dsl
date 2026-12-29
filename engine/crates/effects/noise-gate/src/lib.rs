//! Noise Gate: both channels linked, opened and closed by the louder one.
//! `reduction` = -100 dB stands for silence, a sidechain filter at 0 Hz for no filter.
#![no_std]
use soraoto_dsp::{
    biquad::{KeyFilter, Shape},
    delay::DelayLine,
    math::db_to_gain,
    math64::{one_pole, samples},
    rest::{peak, Rest, SILENCE},
    simd::F32x4,
};
use soraoto_plugin_sdk::{include_metadata, Audio, Buffer, Change, Config, Heap, Metadata, Plugin, Values};

include_metadata!();

const IN: u32 = 1;
const OUT: u32 = 2;
const MAX_LOOKAHEAD: f32 = 0.05;
/// Index of the parameter.
const LOOKAHEAD: usize = 6;
/// Time constant with which the measured level falls, so that it does not follow the wave itself.
const FALL: f64 = 0.002;

pub struct NoiseGate {
    sample_rate: f32,
    values: Values<9>,
    lookahead: usize,
    line: DelayLine,
    buffers: [Buffer<f32>; 2],
    high_pass: KeyFilter,
    low_pass: KeyFilter,
    fall: f32,
    level: f32,
    open: bool,
    /// Samples until it may close.
    hold: usize,
    gain: f32,
    rest: Rest,
}

fn line_len(config: &Config) -> usize {
    DelayLine::len_for(samples(MAX_LOOKAHEAD, config.sample_rate) + 1)
}

/// Up to four samples from `at`.
#[inline(always)]
fn take(x: &[f32], at: usize, count: usize) -> F32x4 {
    if count == 4 {
        F32x4::load(&x[at..])
    } else {
        F32x4::new(core::array::from_fn(|k| if k < count { x[at + k] } else { 0.0 }))
    }
}
#[inline(always)]
fn put(y: F32x4, x: &mut [f32], at: usize, count: usize) {
    if count == 4 {
        y.store(&mut x[at..]);
    } else {
        x[at..at + count].copy_from_slice(&y.to_array()[..count]);
    }
}

impl Plugin for NoiseGate {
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
            fall: (1.0 - one_pole(FALL, config.sample_rate as f64)) as f32,
            level: 0.0,
            open: false,
            hold: 0,
            gain: 0.0,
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
        let (frames, rate, lookahead, fall) = (audio.frames(), self.sample_rate, self.lookahead, self.fall);
        let Some(([in_l, in_r], [out_l, out_r])) = audio.stereo_io(IN, OUT) else { return };
        let [buffer_l, buffer_r] = &mut self.buffers;
        let (high_pass, low_pass) = (&mut self.high_pass, &mut self.low_pass);
        let (mut level, mut open, mut hold, mut gain) = (self.level, self.open, self.hold, self.gain);
        self.values.each(frames, |range, &[threshold, hysteresis, reduction, attack, held, release, _, high, low]| {
            high_pass.tune(Shape::HighPass, high, rate);
            low_pass.tune(Shape::LowPass, low, rate);
            let filtered = high > 0.0 || low > 0.0;
            let factor = |seconds: f32| one_pole(seconds as f64, rate as f64) as f32;
            let (attack, release, held) = (factor(attack), factor(release), samples(held, rate));
            let (opens, closes) = (db_to_gain(threshold), db_to_gain(threshold - hysteresis));
            let floor = if reduction <= -100.0 { 0.0 } else { db_to_gain(reduction) };
            for at in range.clone().step_by(4) {
                let count = (range.end - at).min(4);
                let (l, r) = (take(in_l, at, count), take(in_r, at, count));
                let loud = if filtered {
                    let (l, r) = (l.to_array(), r.to_array());
                    let mut both = [[0.0; 4]; 2];
                    for k in 0..count {
                        let y = low_pass.run(high_pass.run([l[k] as f64, r[k] as f64]));
                        (both[0][k], both[1][k]) = (y[0] as f32, y[1] as f32);
                    }
                    F32x4::new(both[0]).abs().max(F32x4::new(both[1]).abs())
                } else {
                    l.abs().max(r.abs())
                }
                .to_array();
                // Each gain follows from the one before it.
                let mut gains = [0.0; 4];
                for k in 0..count {
                    level *= fall;
                    if loud[k] > level {
                        level = loud[k];
                    }
                    if level >= opens || (open && level >= closes) {
                        (open, hold) = (true, held);
                    } else if hold > 0 {
                        hold -= 1;
                    } else {
                        open = false;
                    }
                    gain += if open { (1.0 - gain) * attack } else { (floor - gain) * release };
                    gains[k] = gain;
                }
                let (l, r) = if lookahead == 0 {
                    (l, r)
                } else {
                    let (mut late_l, mut late_r) = ([0.0; 4], [0.0; 4]);
                    for k in 0..count {
                        self.line.write(buffer_l, in_l[at + k]);
                        self.line.write(buffer_r, in_r[at + k]);
                        self.line.advance();
                        (late_l[k], late_r[k]) = (self.line.read(buffer_l, lookahead + 1), self.line.read(buffer_r, lookahead + 1));
                    }
                    (F32x4::new(late_l), F32x4::new(late_r))
                };
                let gains = F32x4::new(gains);
                put(l * gains, out_l, at, count);
                put(r * gains, out_r, at, count);
            }
        });
        (self.level, self.open, self.hold, self.gain) = (level, open, hold, gain);
        let floor = self.values.get()[2];
        let settled = || {
            let floor = if floor <= -100.0 { 0.0 } else { db_to_gain(floor) };
            !open && (gain - floor).abs() < 1e-5 && [high_pass.state.peak(), low_pass.state.peak(), peak(buffer_l), peak(buffer_r)].iter().all(|p| *p < SILENCE)
        };
        if self.rest.check(&[in_l, in_r], settled) {
            self.reset();
            self.gain = if floor <= -100.0 { 0.0 } else { db_to_gain(floor) };
        }
    }

    fn reset(&mut self) {
        self.buffers.iter_mut().for_each(|b| b.fill(0.0));
        (self.high_pass.state, self.low_pass.state) = Default::default();
        (self.level, self.open, self.hold, self.gain) = (0.0, false, 0, 0.0);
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

    fn level(db: f32, frames: usize) -> Stereo {
        let x = 10f32.powf(db / 20.0);
        [vec![x; frames], vec![-x; frames]]
    }
    fn db(x: f32) -> f32 {
        20.0 * x.abs().log10()
    }
    fn gate(ids: &[(u32, f32)]) -> Rig<NoiseGate> {
        Rig::<NoiseGate>::new(RATE).with(&[(1, -40.0), (2, 6.0), (4, 0.0), (5, 0.0)]).with(ids)
    }

    #[test]
    fn opens_at_the_threshold_and_closes_below_the_hysteresis() {
        let mut rig = gate(&[]);
        let last = |rig: &mut Rig<NoiseGate>, x: f32| rig.run(&[(IN, &level(x, 96000))], OUT)[0][95999];
        assert_eq!(last(&mut rig, -41.0), 0.0);
        assert!((db(last(&mut rig, -39.0)) + 39.0).abs() < 0.001);
        assert!((db(last(&mut rig, -45.0)) + 45.0).abs() < 0.001, "still open");
        assert!(last(&mut rig, -47.0).abs() < 1e-6, "closed");
        let mut rig = gate(&[(3, -20.0)]);
        assert!((db(last(&mut rig, -60.0)) + 80.0).abs() < 0.01);
    }

    #[test]
    fn times() {
        // 1 - 1/e of the way after one attack.
        let [l, _] = gate(&[(4, 0.01)]).run(&[(IN, &level(0.0, 4800))], OUT);
        assert!((l[479] - 0.632_12).abs() < 1e-3, "{}", l[479]);
        // The measured level needs 2 ms for each 8.7 dB, here 46 dB; then come 100 ms of hold and one release.
        let mut rig = gate(&[(5, 0.1), (6, 0.05)]);
        rig.run(&[(IN, &level(0.0, 4800))], OUT);
        let quiet = level(-60.0, 48000);
        let [l, _] = rig.run(&[(IN, &quiet)], OUT);
        let open = |i: usize| l[i] / quiet[0][0];
        let closes = (0.002 * 46.0 / 8.686 * RATE) as usize + 4800;
        assert!(open(closes - 20) > 0.999 && open(closes + 20) < 0.999);
        assert!((open(closes + 2400) - 0.367_88).abs() < 0.01, "{}", open(closes + 2400));
    }

    #[test]
    fn lookahead_opens_before_the_sound() {
        let mut rig = gate(&[(4, 0.001), (7, 0.005)]);
        assert_eq!(rig.plugin.latency(), 240);
        let [l, _] = rig.run(&[(IN, &level(0.0, 960))], OUT);
        assert!(l[239] == 0.0 && l[240] > 0.99);
    }

    #[test]
    fn listens_through_its_filters() {
        let hum: Vec<f32> = (0..48000).map(|i| 0.1 * (core::f32::consts::TAU * 50.0 * i as f32 / RATE).sin()).collect();
        let hum = [hum.clone(), hum];
        let heard = |ids: &[(u32, f32)]| peak(&gate(ids).run(&[(IN, &hum)], OUT)[0][24000..]);
        assert!(heard(&[]) > 0.09 && heard(&[(8, 2000.0)]) == 0.0 && heard(&[(9, 2000.0)]) > 0.09);
    }

    #[test]
    fn parts_of_any_length_give_the_same_and_it_rests() {
        let x: Vec<f32> = (0..9600).map(|i| (i as f32 * 0.05).sin() * if i % 3000 < 1000 { 0.5 } else { 0.001 }).collect();
        let x = [x.clone(), x];
        let whole = gate(&[(7, 0.002)]).run(&[(IN, &x)], OUT);
        let mut rig = gate(&[(7, 0.002)]);
        let mut at = 0;
        for n in [1, 3, 5, 126, 7, 9458] {
            let part = rig.run(&[(IN, &[x[0][at..at + n].to_vec(), x[1][at..at + n].to_vec()])], OUT);
            assert_eq!(part[0], whole[0][at..at + n]);
            at += n;
        }
        let zero = [vec![0.0; 48000 * 5], vec![0.0; 48000 * 5]];
        rig.run(&[(IN, &zero)], OUT);
        assert!(rig.plugin.can_sleep());
    }
}
