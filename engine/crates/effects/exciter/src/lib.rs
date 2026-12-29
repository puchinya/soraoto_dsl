//! Exciter: bends the highs at four times the sample rate and adds the result to the original.
#![no_std]
use soraoto_dsp::{
    biquad::{KeyFilter, Shape},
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
const LINE: usize = DelayLine::len_for(LATENCY + 1);

pub struct Exciter {
    sample_rate: f32,
    values: Values<4>,
    filters: Filters,
    channels: [Channel; 2],
    last: [f32; 2],
    before: KeyFilter,
    /// Takes out what the curve makes below the highs, and the constant part.
    after: KeyFilter,
    line: DelayLine,
    buffers: [Buffer<f32>; 2],
    rest: Rest,
}

impl Plugin for Exciter {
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
            before: KeyFilter::default(),
            after: KeyFilter::default(),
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
        let ([left, right], [last_l, last_r]) = (&mut self.channels, &mut self.last);
        let (filters, before, after) = (&self.filters, &mut self.before, &mut self.after);
        self.values.each(frames, |range, &[mode, frequency, drive, harmonics]| {
            before.tune(Shape::HighPass, frequency, rate);
            after.tune(Shape::HighPass, frequency, rate);
            let curve = Curve::soft(if mode < 0.5 { 0.5 } else { 0.0 });
            let drive = F32x4::splat(db_to_gain(drive));
            for i in range {
                let [l, r] = before.run([in_l[i] as f64, in_r[i] as f64]);
                let l = left.run(filters, l as f32, |x| curve.mean(x * drive, last_l));
                let r = right.run(filters, r as f32, |x| curve.mean(x * drive, last_r));
                let [l, r] = after.run([l as f64, r as f64]);
                self.line.write(buffer_l, in_l[i]);
                self.line.write(buffer_r, in_r[i]);
                self.line.advance();
                out_l[i] = self.line.read(buffer_l, LATENCY + 1) + l as f32 * harmonics;
                out_r[i] = self.line.read(buffer_r, LATENCY + 1) + r as f32 * harmonics;
            }
        });
        let settled = || [left.peak(), right.peak(), before.state.peak(), after.state.peak(), peak(buffer_l), peak(buffer_r)].iter().all(|p| *p < SILENCE);
        if self.rest.check(&[in_l, in_r], settled) {
            self.reset();
        }
    }

    fn reset(&mut self) {
        self.buffers.iter_mut().for_each(|b| b.fill(0.0));
        self.channels = Default::default();
        self.last = [0.0; 2];
        (self.before.state, self.after.state) = Default::default();
    }

    fn latency(&self) -> i32 {
        LATENCY as i32
    }

    fn can_sleep(&self) -> bool {
        self.rest.resting()
    }
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use soraoto_plugin_sdk::testing::{folded, power, promises, sine, Rig};

    const RATE: f32 = 48000.0;

    #[test]
    fn what_folds_back_is_quiet() {
        for mode in 0..2 {
            for (hz, most) in [(1050.0, -80.0), (5050.0, -50.0)] {
                let db = folded::<Exciter>(&[(1, mode as f32), (2, 1000.0), (3, 24.0), (4, 1.0)], IN, OUT, hz);
                assert!(db < most, "mode {mode}, {hz} Hz: {db} dB");
            }
        }
    }

    #[test]
    fn adds_overtones_only_to_the_highs() {
        let run = |hz: f64, ids: &[(u32, f32)]| {
            let x = sine(hz, 0.3, 96000);
            let [y, _] = Rig::<Exciter>::new(RATE).with(ids).run(&[(IN, &x)], OUT);
            (x[0].clone(), y)
        };
        // Without them the sound is only late.
        let (x, y) = run(5000.0, &[(4, 0.0)]);
        assert_eq!(y[31..], x[..96000 - 31]);
        let second = |hz: f64, mode: f32| power(&run(hz, &[(1, mode), (4, 0.3)]).1[86400..], 2.0 * hz);
        let third = |hz: f64, mode: f32| power(&run(hz, &[(1, mode), (4, 0.3)]).1[86400..], 3.0 * hz);
        assert!(second(5000.0, 0.0) > 0.01 && second(5000.0, 1.0) < 1e-4 && third(5000.0, 1.0) > 0.01, "{} {} {}", second(5000.0, 0.0), second(5000.0, 1.0), third(5000.0, 1.0));
        assert!(second(200.0, 0.0) < 1e-3 && third(200.0, 0.0) < 1e-3);
    }

    #[test]
    fn keeps_its_promises() {
        promises::<Exciter>(&[], IN, OUT, 3.0);
        promises::<Exciter>(&[(1, 1.0), (2, 1000.0), (3, 36.0), (4, 1.0)], IN, OUT, 4.0);
    }
}
