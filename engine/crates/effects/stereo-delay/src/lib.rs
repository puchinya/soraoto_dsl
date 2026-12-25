//! Stereo Delay: two lines with filtered feedback, crossed in ping-pong mode.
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

pub struct StereoDelay {
    sample_rate: f32,
    values: Values<8>,
    line: DelayLine,
    buffers: [Buffer<f32>; 2],
    filters: [Filter; 2],
    rest: Rest,
}

#[derive(Copy, Clone, Default)]
struct Filter {
    low: f32,
    high: f32,
    high_input: f32,
}

impl Filter {
    /// `None` bypasses a stage.
    #[inline(always)]
    fn run(&mut self, x: f32, low_pass: Option<f32>, high_pass: Option<f32>) -> f32 {
        match low_pass {
            Some(a) => self.low += a * (x - self.low),
            None => self.low = x,
        }
        let x = self.low;
        self.high = high_pass.map_or(x, |a| a * (self.high + x - self.high_input));
        self.high_input = x;
        self.high
    }
}

/// Linear up to 1.5, then bends towards 3, so that feedback near 1 cannot grow without limit.
#[inline(always)]
fn guard(x: f32) -> f32 {
    let a = x.abs();
    if a <= 1.5 {
        return x;
    }
    let d = a - 1.5;
    (1.5 + 1.5 * (d / (1.5 + d))).copysign(x)
}

fn line_len(config: &Config) -> usize {
    DelayLine::len_for((MAX_SECONDS * config.sample_rate) as usize + 1)
}

impl StereoDelay {
    fn delays(&self) -> [f32; 2] {
        let [time, _, _, left, right, ..] = *self.values.get();
        [left, right].map(|own| if own > 0.0 { own } else { time })
    }
}

impl Plugin for StereoDelay {
    const METADATA: &'static Metadata = &METADATA;

    fn heap_bytes(config: &Config) -> usize {
        2 * Heap::bytes::<f32>(line_len(config))
    }

    fn new(config: &Config, heap: &mut Heap) -> Self {
        let len = line_len(config);
        Self {
            sample_rate: config.sample_rate,
            values: Values::default(),
            line: DelayLine::new(len),
            buffers: [heap.take(len), heap.take(len)],
            filters: [Filter::default(); 2],
            rest: Rest::new(config.sample_rate),
        }
    }

    fn set_param(&mut self, index: usize, change: Change) {
        self.values.set(index, change);
    }

    fn process(&mut self, audio: &mut Audio) {
        let frames = audio.frames();
        let Some(([in_l, in_r], [out_l, out_r])) = audio.stereo_io(IN, OUT) else { return };
        let rate = self.sample_rate;
        let [buffer_l, buffer_r] = &mut self.buffers;
        let [filter_l, filter_r] = &mut self.filters;
        self.values.each(frames, |range, &[time, feedback, mix, left, right, high_pass, low_pass, ping_pong]| {
            let samples = |own: f32| ((if own > 0.0 { own } else { time } * rate) as usize).max(1);
            let (left, right) = (samples(left), samples(right));
            let low_pass = (low_pass > 0.0 && low_pass < 20000.0).then(|| low_pass / (low_pass + rate * 0.159_154_94));
            let high_pass = (high_pass > 0.0).then(|| 1.0 / (1.0 + core::f32::consts::TAU * high_pass / rate));
            for i in range {
                let (delayed_l, delayed_r) = (self.line.read(buffer_l, left), self.line.read(buffer_r, right));
                let (mut back_l, mut back_r) = (filter_l.run(delayed_l, low_pass, high_pass), filter_r.run(delayed_r, low_pass, high_pass));
                if ping_pong >= 0.5 {
                    (back_l, back_r) = (back_r, back_l);
                }
                self.line.write(buffer_l, guard(in_l[i] + back_l * feedback));
                self.line.write(buffer_r, guard(in_r[i] + back_r * feedback));
                self.line.advance();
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
        self.filters = [Filter::default(); 2];
    }

    /// Repeats until the feedback has fallen by 100 dB.
    fn tail(&self) -> i64 {
        let [left, right] = self.delays();
        let feedback = self.values.get()[1];
        let repeats = if feedback > 0.0 { math::ln(1e-5) / math::ln(feedback) } else { 0.0 };
        (left.max(right) * self.sample_rate) as i64 * (repeats as i64 + 1)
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
    use std::vec;

    const RATE: f32 = 48000.0;

    #[test]
    fn echoes_cross_over_and_end() {
        let mut rig = Rig::<StereoDelay>::new(RATE).with(&[(1, 0.01), (2, 0.5), (3, 1.0)]);
        let mut click = [vec![0.0; 2048], vec![0.0; 2048]];
        click[0][0] = 1.0;
        let [l, r] = rig.run(&[(IN, &click)], OUT);
        assert_eq!([l[480], r[480], l[960], r[960]], [1.0, 0.0, 0.0, 0.5]);
        rig.run(&[(IN, &[vec![0.0; 400000], vec![0.0; 400000]])], OUT);
        assert!(rig.plugin.can_sleep());
    }

    #[test]
    fn feedback_near_one_stays_bounded() {
        let mut rig = Rig::<StereoDelay>::new(RATE).with(&[(1, 0.05), (2, 0.98), (3, 1.0)]);
        let level = [vec![0.25; 320000], vec![0.25; 320000]];
        let [l, _] = rig.run(&[(IN, &level)], OUT);
        assert!(peak(&l) < 2.1, "{}", peak(&l));
    }
}
