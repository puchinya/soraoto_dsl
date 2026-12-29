//! Distortion: a curve at four times the sample rate, between a low cut and a tone filter.
//!
//! Each step of the curve is replaced by its mean between two samples (antiderivative antialiasing), which lowers what
//! the filters cannot remove any more. All curves have means without logarithms, four samples side by side.
#![no_std]
use soraoto_dsp::{
    biquad::{Biquad, KeyFilter, Shape, State},
    curve::Curve,
    delay::DelayLine,
    math::db_to_gain,
    oversample::{Channel, Filters, LATENCY},
    rest::{peak, Rest, SILENCE},
    simd::F32x4,
};
use soraoto_plugin_sdk::{include_metadata, Audio, Buffer, Change, Config, Heap, Metadata, Plugin, Values};

include_metadata!();

const IN: u32 = 1;
const OUT: u32 = 2;
/// Removes the constant part that an uneven curve makes.
const DC_HZ: f64 = 5.0;
const NO_TONE: f32 = 20000.0;

fn curve(mode: f32) -> Curve {
    match mode as u32 {
        0 => Curve::soft(0.5),
        1 => Curve::soft(0.0),
        2 => Curve::Clip { gain: 1.0, low: -1.0, high: 1.0 },
        _ => Curve::Clip { gain: 1.0, low: -0.5, high: 1.0 },
    }
}

pub struct Distortion {
    sample_rate: f32,
    values: Values<6>,
    filters: Filters,
    channels: [Channel; 2],
    last: [f32; 2],
    low_cut: KeyFilter,
    tone: KeyFilter,
    dc: Biquad,
    dc_state: State,
    /// The original, as late as the distorted sound.
    line: DelayLine,
    buffers: [Buffer<f32>; 2],
    rest: Rest,
}

const LINE: usize = DelayLine::len_for(LATENCY + 1);

impl Plugin for Distortion {
    const METADATA: &'static Metadata = &METADATA;

    fn heap_bytes(_: &Config) -> usize {
        2 * Heap::bytes::<f32>(LINE)
    }

    fn new(config: &Config, heap: &mut Heap) -> Self {
        Self {
            sample_rate: config.sample_rate,
            values: Values::default(),
            filters: Filters::default(),
            channels: Default::default(),
            last: [0.0; 2],
            low_cut: KeyFilter::default(),
            tone: KeyFilter::default(),
            dc: Biquad::new(Shape::HighPass1, DC_HZ, 1.0, 0.0, config.sample_rate as f64),
            dc_state: State::default(),
            line: DelayLine::new(LINE),
            buffers: [heap.take(LINE), heap.take(LINE)],
            rest: Rest::new(config.sample_rate),
        }
    }

    fn set_param(&mut self, index: usize, change: Change) {
        self.values.set(index, change);
    }

    fn process(&mut self, audio: &mut Audio) {
        let (frames, rate) = (audio.frames(), self.sample_rate);
        let Some(([in_l, in_r], [out_l, out_r])) = audio.stereo_io(IN, OUT) else { return };
        let [buffer_l, buffer_r] = &mut self.buffers;
        let [left, right] = &mut self.channels;
        let [last_l, last_r] = &mut self.last;
        let (filters, low_cut, tone) = (&self.filters, &mut self.low_cut, &mut self.tone);
        self.values.each(frames, |range, &[mode, drive, low, high, output, mix]| {
            low_cut.tune(Shape::HighPass, low, rate);
            tone.tune(Shape::LowPass, if high >= NO_TONE { 0.0 } else { high }, rate);
            let (curve, drive, wet, dry) = (curve(mode), F32x4::splat(db_to_gain(drive)), db_to_gain(output) * mix, 1.0 - mix);
            for i in range {
                let [l, r] = low_cut.run([in_l[i] as f64, in_r[i] as f64]);
                let l = left.run(filters, l as f32, |x| curve.mean(x * drive, last_l));
                let r = right.run(filters, r as f32, |x| curve.mean(x * drive, last_r));
                let [l, r] = tone.run(self.dc_state.run(&self.dc, [l as f64, r as f64]));
                self.line.write(buffer_l, in_l[i]);
                self.line.write(buffer_r, in_r[i]);
                self.line.advance();
                out_l[i] = self.line.read(buffer_l, LATENCY + 1) * dry + l as f32 * wet;
                out_r[i] = self.line.read(buffer_r, LATENCY + 1) * dry + r as f32 * wet;
            }
        });
        let settled = || [left.peak(), right.peak(), low_cut.state.peak(), tone.state.peak(), self.dc_state.peak(), peak(buffer_l), peak(buffer_r)].iter().all(|p| *p < SILENCE);
        if self.rest.check(&[in_l, in_r], settled) {
            self.reset();
        }
    }

    fn reset(&mut self) {
        self.buffers.iter_mut().for_each(|b| b.fill(0.0));
        self.channels = Default::default();
        self.last = [0.0; 2];
        (self.low_cut.state, self.tone.state, self.dc_state) = Default::default();
    }

    fn latency(&self) -> i32 {
        LATENCY as i32
    }

    /// Until the filter for the constant part has fallen by 100 dB.
    fn tail(&self) -> i64 {
        (0.4 * self.sample_rate) as i64
    }

    fn can_sleep(&self) -> bool {
        self.rest.resting()
    }
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use soraoto_plugin_sdk::testing::{folded, sine, Rig};
    use std::vec;

    const RATE: f32 = 48000.0;

    /// The tolerance of the specification (§8).
    #[test]
    fn what_folds_back_is_quiet() {
        for mode in 0..4 {
            for (hz, most) in [(1050.0, -80.0), (5050.0, -50.0)] {
                let db = folded::<Distortion>(&[(1, mode as f32), (2, 24.0), (4, NO_TONE), (5, 0.0)], IN, OUT, hz);
                std::println!("mode {mode}, {hz} Hz: {db:.1} dB");
                assert!(db < most, "mode {mode}, {hz} Hz: {db} dB");
            }
        }
    }

    #[test]
    fn the_original_is_only_late() {
        let x = sine(700.0, 0.5, 4800);
        let mut rig = Rig::<Distortion>::new(RATE).with(&[(6, 0.0)]);
        assert_eq!(rig.plugin.latency(), 31);
        let [l, _] = rig.run(&[(IN, &x)], OUT);
        assert_eq!(l[31..], x[0][..4800 - 31]);
        // A quiet sound passes an even curve as it is, and exactly that late.
        let quiet = sine(700.0, 0.001, 9600);
        let [l, _] = Rig::<Distortion>::new(RATE).with(&[(1, 1.0), (2, 0.0), (4, NO_TONE), (5, 0.0)]).run(&[(IN, &quiet)], OUT);
        assert!(l[4800..].iter().zip(&quiet[0][4800 - 31..]).all(|(a, b)| (a - b).abs() < 1e-5));
    }

    #[test]
    fn the_curves_have_their_levels() {
        // Slow, so that the mean over a step changes nothing.
        for (mode, low, high) in [(0, -1.45, 0.56), (1, -1.0, 1.0), (2, -1.0, 1.0), (3, -0.5, 1.0)] {
            let [l, _] = Rig::<Distortion>::new(RATE).with(&[(1, mode as f32), (2, 48.0), (4, NO_TONE), (5, 0.0)]).run(&[(IN, &sine(200.0, 1.0, 96000))], OUT);
            let end = &l[90000..];
            let span = end.iter().copied().fold(f32::MIN, f32::max) - end.iter().copied().fold(f32::MAX, f32::min);
            // The filters ring at the edges of a square wave.
            assert!(span > high - low - 0.02 && span < (high - low) * 1.25, "mode {mode}: {span}");
        }
    }

    #[test]
    fn stays_finite_and_rests() {
        for mode in 0..4 {
            let mut rig = Rig::<Distortion>::new(RATE).with(&[(1, mode as f32), (2, 48.0), (3, 1000.0), (4, 500.0), (5, 12.0)]);
            let [l, _] = rig.run(&[(IN, &sine(3000.0, 8.0, 4800))], OUT);
            assert!(l.iter().all(|y| y.abs() < 8.0));
            let [l, r] = rig.run(&[(IN, &[vec![0.0; 48000 * 4], vec![0.0; 48000 * 4]])], OUT);
            assert!(rig.plugin.can_sleep() && l[l.len() - 1] == 0.0 && r[r.len() - 1] == 0.0, "mode {mode}");
        }
    }
}
