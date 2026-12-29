//! Amplifier: two bent stages at four times the sample rate, tone controls and a cabinet made of filters.
#![no_std]
use soraoto_dsp::{
    biquad::{Biquad, Shape, State, BUTTERWORTH},
    curve::Curve,
    math::db_to_gain,
    math64::exp,
    oversample::{Channel, Filters, LATENCY},
    rest::{Rest, SILENCE},
    simd::F32x4,
};
use soraoto_plugin_sdk::{include_metadata, Audio, Change, Config, Heap, Metadata, Plugin, Values};

include_metadata!();

const IN: u32 = 1;
const OUT: u32 = 2;
/// Removes the constant part that the uneven first stage makes.
const DC_HZ: f64 = 5.0;
/// The low pass between the two stages. It keeps the edges of the first from folding back in the second.
const BETWEEN_HZ: f64 = 10000.0;

/// Shape, frequency, Q and decibels of a filter.
type Band = (Shape, f64, f64, f64);

struct Model {
    /// Decibels on top of the drive.
    gain: f32,
    /// How unevenly the first stage bends.
    bias: f32,
    /// Gain between the two stages.
    power: f32,
    before: [Band; 2],
}

const MODELS: [Model; 4] = [
    Model { gain: 0.0, bias: 0.3, power: 1.5, before: [(Shape::HighPass, 40.0, BUTTERWORTH, 0.0), (Shape::Peak, 800.0, 0.5, 0.0)] },
    Model { gain: 6.0, bias: 0.5, power: 1.5, before: [(Shape::HighPass, 100.0, BUTTERWORTH, 0.0), (Shape::Peak, 700.0, 0.6, 4.0)] },
    Model { gain: 6.0, bias: 0.4, power: 4.0, before: [(Shape::HighPass, 180.0, BUTTERWORTH, 0.0), (Shape::Peak, 900.0, 0.6, 8.0)] },
    Model { gain: 0.0, bias: 0.5, power: 1.5, before: [(Shape::HighPass, 25.0, BUTTERWORTH, 0.0), (Shape::Peak, 500.0, 0.5, 3.0)] },
];

const SPEAKER: usize = 6;
/// The two parts of a low pass of 24 dB per octave without a peak.
const STEEP: [f64; 2] = [0.541_196_1, 1.306_563];

const fn speaker(low: f64, body: (f64, f64), dip: (f64, f64), bite: (f64, f64), high: f64) -> [Band; SPEAKER] {
    [
        (Shape::HighPass, low, 0.9, 0.0),
        (Shape::Peak, body.0, 1.1, body.1),
        (Shape::Peak, dip.0, 0.7, dip.1),
        (Shape::Peak, bite.0, 1.0, bite.1),
        (Shape::LowPass, high, STEEP[0], 0.0),
        (Shape::LowPass, high, STEEP[1], 0.0),
    ]
}

/// Combo, stack and bass.
const CABINETS: [[Band; SPEAKER]; 3] = [
    speaker(90.0, (140.0, 3.0), (400.0, -3.0), (2800.0, 5.0), 5200.0),
    speaker(70.0, (110.0, 5.0), (500.0, -4.0), (3200.0, 4.0), 4500.0),
    speaker(40.0, (80.0, 3.0), (600.0, -3.0), (2000.0, 3.0), 3500.0),
];

/// Filters one after another.
struct Chain<const N: usize>([(Biquad, State); N]);

impl<const N: usize> Default for Chain<N> {
    fn default() -> Self {
        Self([Default::default(); N])
    }
}

impl<const N: usize> Chain<N> {
    fn tune(&mut self, bands: &[Band; N], rate: f32) {
        for (f, (shape, hz, q, db)) in self.0.iter_mut().zip(bands) {
            f.0 = Biquad::new(*shape, *hz, *q, *db, rate as f64);
        }
    }
    #[inline(always)]
    fn run(&mut self, x: [f64; 2]) -> [f64; 2] {
        self.0.iter_mut().fold(x, |x, (f, state)| state.run(f, x))
    }
    fn clear(&mut self) {
        self.0.iter_mut().for_each(|f| f.1 = State::default());
    }
    fn quiet(&self) -> bool {
        self.0.iter().all(|f| f.1.peak() < SILENCE)
    }
}

/// A low pass of 6 dB per octave for four samples at once: each output is a sum of the inputs up to it and the last output.
struct Smooth {
    /// Share of each input in the four outputs, and that of the last output.
    inputs: [F32x4; 4],
    state: F32x4,
}

impl Smooth {
    fn new(hz: f64, rate: f64) -> Self {
        let keep = exp(-core::f64::consts::TAU * hz / rate);
        let powers = [1.0, keep, keep * keep, keep * keep * keep];
        let column = |from: usize| F32x4::new(core::array::from_fn(|k| if k < from { 0.0 } else { ((1.0 - keep) * powers[k - from]) as f32 }));
        Self { inputs: core::array::from_fn(column), state: F32x4::new(powers.map(|p| (p * keep) as f32)) }
    }
    #[inline(always)]
    fn run(&self, x: F32x4, last: &mut f32) -> F32x4 {
        let [a, b, c, d] = x.to_array().map(F32x4::splat);
        let y = (self.inputs[0] * a + self.inputs[1] * b) + (self.inputs[2] * c + self.inputs[3] * d) + self.state * F32x4::splat(*last);
        [.., *last] = y.to_array();
        y
    }
}

pub struct AmpSimulator {
    sample_rate: f32,
    values: Values<7>,
    filters: Filters,
    channels: [Channel; 2],
    between: Smooth,
    /// Of the two stages and the filter between them, left and right.
    last: [[f32; 3]; 2],
    before: Chain<2>,
    /// The constant part and the tone controls.
    tone: Chain<4>,
    speaker: Chain<SPEAKER>,
    /// What the filters are set to: model, bass, middle, treble, cabinet.
    set: [f32; 5],
    rest: Rest,
}

impl Plugin for AmpSimulator {
    const METADATA: &'static Metadata = &METADATA;

    fn new(config: &Config, _: &mut Heap) -> Self {
        Self {
            sample_rate: config.sample_rate,
            values: Values::default(),
            filters: Filters::default(),
            channels: Default::default(),
            between: Smooth::new(BETWEEN_HZ, 4.0 * config.sample_rate as f64),
            last: [[0.0; 3]; 2],
            before: Chain::default(),
            tone: Chain::default(),
            speaker: Chain::default(),
            set: [f32::NAN; 5],
            rest: Rest::new(config.sample_rate),
        }
    }

    fn set_param(&mut self, index: usize, change: Change) {
        self.values.set(index, change);
    }

    fn process(&mut self, audio: &mut Audio) {
        let (frames, rate) = (audio.frames(), self.sample_rate);
        let Some(([in_l, in_r], [out_l, out_r])) = audio.stereo_io(IN, OUT) else { return };
        let ([left, right], [last_l, last_r]) = (&mut self.channels, &mut self.last);
        let (between, filters, before, tone, speaker, set) = (&self.between, &self.filters, &mut self.before, &mut self.tone, &mut self.speaker, &mut self.set);
        self.values.each(frames, |range, &[model, drive, bass, middle, treble, cabinet, output]| {
            let Model { gain, bias, power, before: bands } = &MODELS[(model as usize).min(3)];
            if set[0] != model {
                before.tune(bands, rate);
            }
            if set[1..4] != [bass, middle, treble] {
                let shelf = BUTTERWORTH;
                tone.tune(&[(Shape::HighPass1, DC_HZ, 1.0, 0.0), (Shape::LowShelf, 120.0, shelf, bass as f64), (Shape::Peak, 600.0, 0.7, middle as f64), (Shape::HighShelf, 2500.0, shelf, treble as f64)], rate);
            }
            let boxed = cabinet >= 0.5;
            if set[4] != cabinet {
                speaker.clear();
                if boxed {
                    speaker.tune(&CABINETS[(cabinet as usize).min(3) - 1], rate);
                }
            }
            *set = [model, bass, middle, treble, cabinet];
            let (first, second) = (Curve::soft(*bias), Curve::soft(0.0));
            let (drive, output) = (F32x4::splat(db_to_gain(drive + gain)), db_to_gain(output) as f64);
            let stages = |x: F32x4, last: &mut [f32; 3]| {
                let y = first.mean(x * drive, &mut last[0]);
                let y = between.run(y, &mut last[2]);
                second.mean(y * F32x4::splat(*power), &mut last[1])
            };
            for i in range {
                let [l, r] = before.run([in_l[i] as f64, in_r[i] as f64]);
                let l = left.run(filters, l as f32, |x| stages(x, last_l));
                let r = right.run(filters, r as f32, |x| stages(x, last_r));
                let y = tone.run([l as f64, r as f64]);
                let [l, r] = if boxed { speaker.run(y) } else { y };
                (out_l[i], out_r[i]) = ((l * output) as f32, (r * output) as f32);
            }
        });
        let settled = || left.peak() < SILENCE && right.peak() < SILENCE && last_l[2].abs().max(last_r[2].abs()) < SILENCE && before.quiet() && tone.quiet() && speaker.quiet();
        if self.rest.check(&[in_l, in_r], settled) {
            self.reset();
        }
    }

    fn reset(&mut self) {
        self.channels = Default::default();
        self.last = [[0.0; 3]; 2];
        self.before.clear();
        self.tone.clear();
        self.speaker.clear();
    }

    /// The second stage adds an eighth of a sample.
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
    use soraoto_plugin_sdk::testing::{folded, power, promises, sine, Rig};

    /// Level of the tone itself in dB.
    fn level(hz: f64, input: f32, ids: &[(u32, f32)]) -> f64 {
        let [y, _] = Rig::<AmpSimulator>::new(48000.0).with(&[(1, 0.0), (2, 0.0), (6, 0.0), (7, 0.0)]).with(ids).run(&[(IN, &sine(hz, input, 96000))], OUT);
        20.0 * power(&y[86400..], hz).log10()
    }

    #[test]
    fn what_folds_back_is_quiet() {
        for model in 0..4 {
            for (hz, most) in [(1050.0, -80.0), (5050.0, -50.0)] {
                let db = folded::<AmpSimulator>(&[(1, model as f32), (2, 24.0), (6, 0.0)], IN, OUT, hz);
                std::println!("model {model}, {hz} Hz: {db:.1} dB");
                assert!(db < most, "model {model}, {hz} Hz: {db} dB");
            }
        }
    }

    #[test]
    fn a_quiet_clean_sound_stays_clean() {
        // Both stages pass it with one gain, so that its level follows.
        let (a, b) = (level(1000.0, 0.001, &[]), level(1000.0, 0.01, &[]));
        assert!((b - a - 20.0).abs() < 0.01, "{a} {b}");
        // With all of the drive there is nothing left to follow.
        let of = |x: f32| level(1000.0, x, &[(1, 2.0), (2, 36.0)]);
        assert!(of(0.5) - of(0.05) < 1.0);
    }

    #[test]
    fn the_tone_controls_and_the_cabinet_shape_it() {
        let flat = |hz: f64| level(hz, 0.001, &[]);
        for (id, hz) in [(3, 60.0), (4, 600.0), (5, 9000.0)] {
            let c = level(hz, 0.001, &[(id, 9.0)]) - flat(hz);
            assert!((c - 9.0).abs() < 1.0, "{hz} Hz: {c} dB");
        }
        for cabinet in 1..4 {
            let of = |hz: f64| level(hz, 0.001, &[(6, cabinet as f32)]) - flat(hz);
            assert!(of(10000.0) < -20.0 && of(20.0) < -10.0 && of(1000.0).abs() < 4.0, "{cabinet}: {} {} {}", of(20.0), of(1000.0), of(10000.0));
        }
    }

    #[test]
    fn keeps_its_promises() {
        for model in 0..4 {
            promises::<AmpSimulator>(&[(1, model as f32), (2, 48.0), (3, 12.0), (4, 12.0), (5, 12.0), (6, model as f32), (7, 12.0)], IN, OUT, 40.0);
        }
    }
}
