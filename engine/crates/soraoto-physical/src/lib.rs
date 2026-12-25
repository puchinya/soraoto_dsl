//! Physical models of instruments: strings, bars, pipes, reeds, lips and the voice.
//!
//! [`Model`] holds what depends on the settings, [`State`] what one note remembers. The caller does the rest: pitch,
//! envelopes, panning and filters. Nothing here allocates or knows about plugins.
#![cfg_attr(not(test), no_std)]
mod pluck;
mod resonator;
mod sustained;
mod vocal;

pub use pluck::{Pluck, Position, Tuned};
pub use resonator::{Bank, Tuning};
pub use sustained::{Bowed, Brass, Flute, Reed};
pub use vocal::{Tine, Vocal};

use soraoto_dsp::rng::Noise;

/// What a model has to know about the note at this instant.
#[derive(Copy, Clone)]
pub struct Play {
    pub hz: f32,
    /// Position within the period, 0..1.
    pub phase: f32,
    /// Seconds since the note began.
    pub age: f32,
    pub velocity: f32,
    pub pressure: f32,
    pub timbre: f32,
    /// Shifts the formants of the voice.
    pub formant: f32,
}

#[derive(Copy, Clone)]
pub struct State {
    /// Resonators that follow the pitch, and those of the body.
    tone: Bank,
    body: Bank,
    lips: Bank,
    cup: Bank,
    /// Output one sample ago, limited: what the exciter feels.
    back: f32,
    /// Slow part of the flow.
    slow: f32,
    jet: [f32; 2],
}

impl State {
    pub fn silent() -> Self {
        let bank = Bank::silent();
        Self { tone: bank, body: bank, lips: bank, cup: bank, back: 0.0, slow: 0.0, jet: [0.0; 2] }
    }
}

/// Every model but the plucked string, which also needs a delay line.
#[derive(Copy, Clone)]
pub enum Model {
    Tine(Tine),
    Bowed(Bowed),
    Flute(Flute),
    Reed(Reed),
    Brass(Brass),
    Vocal(Vocal),
}

impl Model {
    #[inline(always)]
    pub fn next(&self, s: &mut State, play: &Play, noise: &mut Noise) -> f32 {
        match self {
            Model::Tine(m) => m.next(s, play, noise),
            Model::Bowed(m) => m.next(s, play, noise),
            Model::Flute(m) => m.next(s, play, noise),
            Model::Reed(m) => m.next(s, play, noise),
            Model::Brass(m) => m.next(s, play, noise),
            Model::Vocal(m) => m.next(s, play, noise),
        }
    }
}

#[inline(always)]
fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}
#[inline(always)]
fn soften(x: f32) -> f32 {
    x / (1.0 + 0.55 * x.abs())
}
/// Breath or bow pressure: the setting, raised by the pressure of the note.
#[inline(always)]
fn effort(setting: f32, play: &Play) -> f32 {
    setting * (0.72 + 0.28 * play.pressure)
}
fn sine(turns: f32) -> f32 {
    soraoto_dsp::math::sine_turns_x4(soraoto_dsp::simd::F32x4::splat(turns)).to_array()[0]
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{vec, vec::Vec};

    const RATE: f32 = 96000.0;
    const PLAY: Play = Play { hz: 220.0, phase: 0.0, age: 0.0, velocity: 0.8, pressure: 0.0, timbre: 0.5, formant: 0.0 };

    fn models() -> [(&'static str, Model); 6] {
        [
            ("tine", Model::Tine(Tine::new([0.62, 0.5, 0.58, 0.38, 0.28, 0.35, 0.38], RATE))),
            ("bowed", Model::Bowed(Bowed::new([0.58, 0.52, 0.18, 0.65, 0.08, 0.12, 0.18, 0.65, 0.6, 0.25], RATE))),
            ("flute", Model::Flute(Flute::new([0.62, 0.33, 0.5, 0.18, 0.1, 0.88, 0.45, 0.35], RATE))),
            ("reed", Model::Reed(Reed::new([0.68, 0.55, 0.45, 0.18, 0.1, 0.62, 0.2, 0.45], RATE))),
            ("brass", Model::Brass(Brass::new([0.72, 0.55, 0.45, 0.18, 0.5, 0.58, 0.18, 0.05, 0.5], RATE))),
            ("vocal", Model::Vocal(Vocal::new([0.55, 0.5, 0.08, 0.45, 0.0, 0.45, 0.55, 0.45, 0.35, 0.12], RATE))),
        ]
    }

    fn play(model: &Model, hz: f32, seconds: f32) -> Vec<f32> {
        let (mut s, mut p, mut noise) = (State::silent(), Play { hz, ..PLAY }, Noise(1));
        (0..(seconds * RATE) as usize)
            .map(|_| {
                let x = model.next(&mut s, &p, &mut noise);
                p.phase = (p.phase + hz / RATE).fract();
                p.age += 1.0 / RATE;
                x
            })
            .collect()
    }

    /// Strength of a sine wave in `x`.
    fn level(x: &[f32], hz: f32) -> f32 {
        let part = |f: fn(f64) -> f64| x.iter().enumerate().map(|(i, x)| *x as f64 * f(std::f64::consts::TAU * (hz / RATE) as f64 * i as f64)).sum::<f64>();
        (part(f64::sin).hypot(part(f64::cos)) / x.len() as f64) as f32
    }

    #[test]
    fn every_model_sounds_at_its_pitch() {
        for (name, model) in models() {
            for hz in [110.0, 440.0, 1760.0] {
                let x = play(&model, hz, 1.0);
                assert!(x.iter().all(|x| x.abs() < 4.0), "{name} {hz}");
                let x = &x[if name == "tine" { 0 } else { 48000 }..];
                assert!(level(x, hz) > 3.0 * level(x, hz * 1.06).max(level(x, hz * 0.94)) && level(x, hz) > 1e-5, "{name} {hz}");
            }
        }
    }

    /// Soft and low notes sound as well, soon, and alike at every rate.
    #[test]
    #[cfg(not(feature = "reference"))]
    fn a_reed_speaks_at_every_pitch_and_velocity() {
        for rate in [44100.0, 96000.0] {
            for aperture in [0.35, 0.48, 1.0] {
                let model = Reed::new([0.72, 0.58, aperture, 0.16, 0.16, 0.76, 0.2, 0.5], rate);
                let run = |hz: f32, velocity: f32| {
                    let (mut s, mut noise, p) = (State::silent(), Noise(1), Play { hz, velocity, ..PLAY });
                    let x: Vec<f32> = (0..rate as usize / 2).map(|_| model.next(&mut s, &p, &mut noise)).collect();
                    let rms = |x: &[f32]| (x.iter().map(|x| x * x).sum::<f32>() / x.len() as f32).sqrt();
                    let part = |from: f32, to: f32| rms(&x[(from * rate) as usize..(to * rate) as usize]);
                    (part(0.1, 0.15), part(0.4, 0.5))
                };
                let (_, usual) = run(262.0, 0.8);
                for hz in [58.0, 131.0, 262.0, 523.0, 1047.0] {
                    for velocity in [0.1, 0.5, 1.0] {
                        let (early, late) = run(hz, velocity);
                        assert!(late > 0.35 * usual && late < 2.0 * usual && early > 0.3 * late, "{hz} Hz, velocity {velocity}, aperture {aperture}, rate {rate}: {early} {late} {usual}");
                    }
                }
            }
        }
    }

    #[test]
    fn a_plucked_string_is_in_tune_and_follows_its_pitch() {
        let string = Pluck::new([0.22, 0.55, 0.28, 0.18, 0.55, 0.55, 0.15, 0.22], RATE);
        for hz in [82.4, 440.0, 1318.5, 2793.8] {
            for bent in [1.0, 1.1, 0.8] {
                let mut line = vec![0.0; Pluck::len(RATE)];
                let (mut s, mut noise) = (State::silent(), Noise(3));
                let mut at = string.pluck(&mut line, hz, 0.8, Tuned::Exactly, &mut noise);
                let x: Vec<_> = (0..96000).map(|_| string.next(&mut s, &mut line, &mut at, &Play { hz: hz * bent, ..PLAY })).collect();
                let x = &x[24000..];
                // The strongest of the frequencies around the wanted one, in steps of a cent.
                let best = (-40..=40i32).max_by(|a, b| level(x, hz * bent * 2f32.powf(*a as f32 / 1200.0)).total_cmp(&level(x, hz * bent * 2f32.powf(*b as f32 / 1200.0)))).unwrap();
                assert!(best.abs() <= 3, "{hz} Hz bent by {bent}: {best} cents");
            }
        }
    }

    #[test]
    fn a_string_forgets_the_note_before() {
        let string = Pluck::new([0.22, 0.55, 0.28, 0.18, 0.55, 0.55, 0.15, 0.22], RATE);
        for hz in [25.0, 47.3, 82.4, 440.0] {
            for bent in [1.0, 0.8, 0.5] {
                let run = |before: f32| {
                    let mut line = vec![before; Pluck::len(RATE)];
                    let (mut s, mut noise) = (State::silent(), Noise(3));
                    let mut at = string.pluck(&mut line, hz, 0.8, Tuned::Exactly, &mut noise);
                    (0..20000).map(|_| string.next(&mut s, &mut line, &mut at, &Play { hz: hz * bent, ..PLAY })).collect::<Vec<_>>()
                };
                assert!(run(0.0) == run(9.0), "{hz} {bent}");
            }
        }
    }
}
