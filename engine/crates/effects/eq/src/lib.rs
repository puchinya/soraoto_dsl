//! EQ of spec §65.3: up to eight bands in order.
#![no_std]
use soraoto_dsp::{
    biquad::{Biquad, Shape, State},
    math64::sin_cos,
    rest::{Rest, SILENCE},
};
use soraoto_plugin_sdk::{include_metadata, Audio, Buffer, Change, Config, Heap, Metadata, Plugin, Values};

include_metadata!();

const IN: u32 = 1;
const OUT: u32 = 2;
const BANDS: usize = 8;
/// Parameters of a band: enabled, type, frequency, q, gain, slope.
const FIELDS: usize = 6;
/// Length of the crossfade when the structure of a band changes.
const FADE: usize = 64;

/// What a band consists of. A change of it needs a crossfade.
#[derive(Copy, Clone, Default, PartialEq)]
struct Structure {
    enabled: bool,
    kind: u32,
    slope: u32,
}

#[derive(Copy, Clone, Default)]
struct Sections {
    count: usize,
    filters: [Biquad; 2],
    states: [State; 2],
}

impl Sections {
    fn tune(&mut self, s: Structure, [frequency, q, gain]: [f32; 3], rate: f32) {
        let new = |shape| Biquad::new(shape, frequency as f64, q as f64, gain as f64, rate as f64);
        let (first, second) = if s.kind == 0 { (Shape::HighPass1, Shape::HighPass) } else { (Shape::LowPass1, Shape::LowPass) };
        let shapes = match (s.kind, s.slope) {
            (2, _) => [Some(Shape::Peak), None],
            (3, _) => [Some(Shape::LowShelf), None],
            (4, _) => [Some(Shape::HighShelf), None],
            (5, _) => [Some(Shape::Notch), None],
            (_, 0) => [Some(first), None],
            (_, 1) => [Some(second), None],
            (_, 2) => [Some(first), Some(second)],
            _ => [Some(second), Some(second)],
        };
        self.count = if s.enabled { shapes.iter().flatten().count() } else { 0 };
        if s.enabled {
            self.filters = shapes.map(|s| s.map_or(Biquad::default(), new));
        }
    }

    #[inline(always)]
    fn run(&mut self, mut x: [f64; 2]) -> [f64; 2] {
        for (filter, state) in self.filters.iter().zip(&mut self.states).take(self.count) {
            x = state.run(filter, x);
        }
        x
    }
}

#[derive(Copy, Clone, Default)]
struct Band {
    structure: Structure,
    /// Frequency, q and gain that `now` is tuned to.
    tuning: [f32; 3],
    now: Sections,
    old: Sections,
    /// Samples of the crossfade that are left.
    fade: usize,
}

impl Band {
    fn update(&mut self, p: &[f32], rate: f32, sounding: bool) {
        let &[enabled, kind, frequency, q, gain, slope] = p else { return };
        let (structure, tuning) = (Structure { enabled: enabled >= 0.5, kind: kind as u32, slope: slope as u32 }, [frequency, q, gain]);
        if structure != self.structure {
            if sounding && (structure.enabled || self.structure.enabled) {
                (self.old, self.fade) = (self.now, FADE);
            }
            self.now = Sections::default();
        } else if tuning == self.tuning {
            return;
        }
        (self.structure, self.tuning) = (structure, tuning);
        self.now.tune(structure, tuning, rate);
    }

    fn run(&mut self, samples: &mut [[f64; 2]]) {
        let (fading, rest) = samples.split_at_mut(self.fade.min(samples.len()));
        for x in fading {
            let (new, old) = (self.now.run(*x), self.old.run(*x));
            let (s, c) = sin_cos((FADE - self.fade + 1) as f64 / FADE as f64 * core::f64::consts::FRAC_PI_2);
            *x = [0, 1].map(|i| new[i] * s + old[i] * c);
            self.fade -= 1;
        }
        // One loop per number of sections, so that the compiler can keep the state in registers.
        let mut now = self.now;
        match now.count {
            0 => return,
            1 => rest.iter_mut().for_each(|x| *x = now.states[0].run(&now.filters[0], *x)),
            _ => rest.iter_mut().for_each(|x| *x = now.run(*x)),
        }
        self.now = now;
    }
}

pub struct Eq {
    sample_rate: f32,
    values: Values<{ BANDS * FIELDS }>,
    bands: [Band; BANDS],
    samples: Buffer<[f64; 2]>,
    /// Something was rendered since the last reset, so a change must not click.
    sounding: bool,
    rest: Rest,
}

impl Plugin for Eq {
    const METADATA: &'static Metadata = &METADATA;

    fn heap_bytes(config: &Config) -> usize {
        Heap::bytes::<[f64; 2]>(config.max_frames as usize)
    }

    fn new(config: &Config, heap: &mut Heap) -> Self {
        Self {
            sample_rate: config.sample_rate,
            values: Values::default(),
            bands: [Band::default(); BANDS],
            samples: heap.take(config.max_frames as usize),
            sounding: false,
            rest: Rest::new(config.sample_rate),
        }
    }

    fn set_param(&mut self, index: usize, change: Change) {
        self.values.set(index, change);
    }

    fn process(&mut self, audio: &mut Audio) {
        let (frames, rate, sounding) = (audio.frames(), self.sample_rate, self.sounding);
        let Some(([in_l, in_r], [out_l, out_r])) = audio.stereo_io(IN, OUT) else { return };
        let samples = &mut self.samples[..frames];
        for (i, x) in samples.iter_mut().enumerate() {
            *x = [in_l[i] as f64, in_r[i] as f64];
        }
        let bands = &mut self.bands;
        self.values.each(frames, |range, values| {
            for (band, p) in bands.iter_mut().zip(values.chunks(FIELDS)) {
                band.update(p, rate, sounding);
                band.run(&mut samples[range.clone()]);
            }
        });
        for (i, x) in samples.iter().enumerate() {
            (out_l[i], out_r[i]) = (x[0] as f32, x[1] as f32);
        }
        self.sounding = true;
        let still = |b: &Band| b.fade == 0 && b.now.states.iter().all(|s| s.peak() < SILENCE);
        if self.rest.check(&[in_l, in_r], || bands.iter().all(still)) {
            bands.iter_mut().for_each(|b| b.now.states = Default::default());
        }
    }

    fn reset(&mut self) {
        for b in &mut self.bands {
            (b.now.states, b.fade) = (Default::default(), 0);
        }
        self.sounding = false;
    }

    /// Until the slowest band has fallen by 100 dB.
    fn tail(&self) -> i64 {
        let ring = |p: &[f32]| if p[0] >= 0.5 { 11.5 * p[3].max(0.5) / (core::f32::consts::PI * p[2]) } else { 0.0 };
        (self.values.get().chunks(FIELDS).map(ring).fold(0.0, f32::max) * self.sample_rate) as i64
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

    /// `band` values: enabled, type, frequency, q, gain, slope.
    fn with(rig: Rig<Eq>, band: u32, p: [f32; 6]) -> Rig<Eq> {
        let ids: Vec<_> = p.iter().enumerate().map(|(i, v)| (band * 10 + i as u32 + 1, *v)).collect();
        rig.with(&ids)
    }
    fn magnitude(b: &[f64], w: f64) -> f64 {
        let (re, im) = b.iter().enumerate().fold((0.0, 0.0), |(r, i), (n, x)| (r + x * (w * n as f64).cos(), i + x * (w * n as f64).sin()));
        re.hypot(im)
    }

    /// The response of the impulse against the formulas of the spec, as §65.3.11 asks.
    #[test]
    fn magnitude_is_within_0_05_db() {
        for rate in [44100.0f32, 96000.0] {
            for kind in 0..6 {
                for (frequency, q, gain) in [(30.0, 0.7071, 12.0), (1000.0, 4.0, -18.0), (15000.0, 0.7071, 6.0)] {
                    for slope in 0..if kind < 2 { 4 } else { 1 } {
                        let mut click = [vec![0.0; 131072], vec![0.0; 131072]];
                        click[0][0] = 1.0;
                        let [l, r] = with(Rig::new(rate), 1, [1.0, kind as f32, frequency, q, gain, slope as f32]).run(&[(IN, &click)], OUT);
                        assert!(r.iter().all(|x| *x == 0.0));
                        let l: Vec<f64> = l.iter().map(|x| *x as f64).collect();
                        let shape = [Shape::HighPass, Shape::LowPass, Shape::Peak, Shape::LowShelf, Shape::HighShelf, Shape::Notch][kind];
                        let first = [Shape::HighPass1, Shape::LowPass1][kind.min(1)];
                        let shapes = if kind > 1 { vec![shape] } else { [vec![first], vec![shape], vec![first, shape], vec![shape; 2]][slope].clone() };
                        for hz in [20.0, 31.0, 100.0, 950.0, 3000.0, 14000.0, 20000.0] {
                            let w = 2.0 * core::f64::consts::PI * hz / rate as f64;
                            let one = |s: &Shape| { let f = Biquad::new(*s, frequency as f64, q as f64, gain as f64, rate as f64); magnitude(&f.b, w) / magnitude(&[1.0, f.a[0], f.a[1]], w) };
                            let want: f64 = shapes.iter().map(one).product();
                            let error = 20.0 * (magnitude(&l, w) / want).log10();
                            assert!(want < 1e-5 || error.abs() < 0.05, "{shape:?} {frequency} Hz slope {slope} at {hz}: {error} dB");
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn a_new_band_fades_in_without_a_click() {
        let sine: Vec<f32> = (0..12800).map(|i| (i as f32 * 0.02).sin() * 0.5).collect();
        let input: Stereo = [sine.clone(), sine.clone()];
        let mut rig = Rig::<Eq>::new(48000.0);
        assert_eq!(rig.run(&[(IN, &input)], OUT), input);
        let [l, _] = with(rig, 3, [1.0, 1.0, 100.0, 0.7, 0.0, 1.0]).run(&[(IN, &input)], OUT);
        // The input continues at 0 while the last sample was not, so only the steps after the first count.
        let step = l.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0, f32::max);
        assert!(step < 0.03, "{step}");
        assert!(l[6400..].iter().all(|x| x.abs() < 0.3));
    }
}
