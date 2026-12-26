//! Physical models of instruments: strings, bars, pipes, reeds, lips and the voice.
//!
//! [`Model`] holds what depends on the settings, [`State`] what one note remembers. The caller does the rest: pitch,
//! envelopes, panning and filters. Nothing here allocates or knows about plugins.
#![cfg_attr(not(test), no_std)]
mod pluck;
mod resonator;
mod sustained;
mod tine;

pub use pluck::{Pluck, Position};
pub use resonator::{Bank, Tuning};
pub use sustained::{Bowed, Brass, Flute, Reed, Vocal};
pub use tine::Tine;

use soraoto_dsp::{math::sine_turns_x4 as sines, rng::Noise, simd::F32x4};

/// Players that sound the same note together, at most eight, and where they sit.
#[derive(Copy, Clone)]
pub struct Ensemble {
    left: [F32x4; 2],
    right: [F32x4; 2],
    groups: usize,
    /// One player sounds the same on both sides.
    alone: bool,
}

impl Ensemble {
    /// `width`: from everyone in the middle at 0 to the whole stage at 1.
    pub fn new(count: usize, width: f32) -> Self {
        let count = count.clamp(1, 8);
        let place = |i: usize| if count == 1 { 0.0 } else { (i as f32 / (count - 1) as f32 * 2.0 - 1.0) * width * 0.9 };
        // Together, players are louder by the root of their number, which is taken back here.
        let level = (F32x4::splat(1.0) / F32x4::splat(count as f32)).sqrt().to_array()[0];
        let gains = |side: f32| [0, 4].map(|from| F32x4::new([0, 1, 2, 3].map(|i| if from + i < count { level * (1.0 + side * place(from + i)) } else { 0.0 })));
        Self { left: gains(-1.0), right: gains(1.0), groups: if count > 4 { 2 } else { 1 }, alone: count == 1 }
    }

    /// The sum of what every player does, left and right in the first two lanes.
    #[inline(always)]
    fn sum(&self, mut player: impl FnMut(usize) -> F32x4) -> F32x4 {
        let x = player(0);
        if self.alone {
            return F32x4::splat(x.to_array()[0]);
        }
        let (mut left, mut right) = (x * self.left[0], x * self.right[0]);
        if self.groups == 2 {
            let x = player(1);
            (left, right) = (left + x * self.left[1], right + x * self.right[1]);
        }
        F32x4::new([left.sum(), right.sum(), 0.0, 0.0])
    }

    /// The same resonances on both sides, in the first two lanes.
    #[inline(always)]
    fn sides(&self, x: F32x4, banks: &mut [[Bank; 3]; 2], mut side: impl FnMut(&mut [Bank; 3], f32) -> f32) -> [f32; 2] {
        let [left, right, ..] = x.to_array();
        let [a, b] = banks;
        let left = side(a, left);
        [left, if self.alone { left } else { side(b, right) }]
    }
}

/// What a model has to know about the note at this instant.
#[derive(Copy, Clone)]
pub struct Play<'a> {
    pub hz: f32,
    /// Position of each player within the period, 0..1, and how far the next sample moves it.
    pub phase: [F32x4; 2],
    pub step: [F32x4; 2],
    pub ensemble: &'a Ensemble,
    /// Seconds since the note began.
    pub age: f32,
    pub velocity: f32,
    pub pressure: f32,
    pub timbre: f32,
    /// Shifts the formants of the voice.
    pub formant: f32,
    /// Where the vibrato is, -1..1, already scaled by its depth. Breath and bow follow it a little.
    pub sway: f32,
}

#[derive(Copy, Clone)]
pub struct State {
    /// Resonators of the left and the right side.
    banks: [[Bank; 3]; 2],
    /// Low-passes, one side per lane.
    smooth: [F32x4; 3],
    /// How far the breath or the bow has built up.
    level: f32,
    /// 1 when the note begins, soon 0.
    onset: f32,
    /// Slow random movement of the player.
    unrest: f32,
}

impl State {
    pub fn silent() -> Self {
        Self { banks: [[Bank::silent(); 3]; 2], smooth: [F32x4::splat(0.0); 3], level: 0.0, onset: 1.0, unrest: 0.0 }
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
    pub fn next(&self, s: &mut State, play: &Play, noise: &mut Noise) -> [f32; 2] {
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
/// Breath or bow pressure: the setting, raised by the pressure of the note.
#[inline(always)]
fn effort(setting: f32, play: &Play) -> f32 {
    setting * (0.72 + 0.28 * play.pressure)
}
/// Share a one-pole low-pass takes of its input, for a cutoff in turns per sample.
#[inline(always)]
fn share(cutoff: f32) -> f32 {
    let w = core::f32::consts::TAU * cutoff;
    w / (1.0 + w)
}
/// Falls from 1 to -1 within each turn. The corner is rounded over two samples, which keeps mirrored partials quiet.
#[inline(always)]
fn saw(phase: F32x4, step: F32x4) -> F32x4 {
    let (one, zero) = (F32x4::splat(1.0), F32x4::splat(0.0));
    let t = phase - phase.floor();
    let after = (one - t / step).max(zero);
    let before = (one - (one - t) / step).max(zero);
    one - t - t - after * after + before * before
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{vec, vec::Vec};

    const RATE: f32 = 96000.0;
    static SOLO: std::sync::LazyLock<Ensemble> = std::sync::LazyLock::new(|| Ensemble::new(1, 0.0));

    fn note(hz: f32, velocity: f32, rate: f32) -> Play<'static> {
        Play { hz, phase: [F32x4::splat(0.0); 2], step: [F32x4::splat(hz / rate); 2], ensemble: &SOLO, age: 0.0, velocity, pressure: 0.0, timbre: 0.5, formant: 0.0, sway: 0.0 }
    }

    fn models() -> [(&'static str, Model); 6] {
        models_at(RATE)
    }
    fn models_at(rate: f32) -> [(&'static str, Model); 6] {
        [
            ("tine", Model::Tine(Tine::new([0.62, 0.5, 0.58, 0.38, 0.28, 0.35, 0.38], rate))),
            ("bowed", Model::Bowed(Bowed::new([0.58, 0.52, 0.18, 0.65, 0.08, 0.12, 0.18, 0.65, 0.6, 0.25], rate))),
            ("flute", Model::Flute(Flute::new([0.62, 0.33, 0.5, 0.18, 0.1, 0.88, 0.45, 0.35], rate))),
            ("reed", Model::Reed(Reed::new([0.68, 0.55, 0.45, 0.18, 0.1, 0.62, 0.2, 0.45], rate))),
            ("brass", Model::Brass(Brass::new([0.72, 0.55, 0.45, 0.18, 0.5, 0.58, 0.18, 0.05, 0.5], rate))),
            ("vocal", Model::Vocal(Vocal::new([0.55, 0.5, 0.08, 0.45, 0.0, 0.45, 0.55, 0.45, 0.35, 0.12], rate))),
        ]
    }

    fn sound(model: &Model, mut p: Play, seconds: f32, rate: f32) -> [Vec<f32>; 2] {
        let (mut s, mut noise) = (State::silent(), Noise(1));
        let mut out = [Vec::new(), Vec::new()];
        for _ in 0..(seconds * rate) as usize {
            let x = model.next(&mut s, &p, &mut noise);
            out.iter_mut().zip(x).for_each(|(out, x)| out.push(x));
            for (phase, step) in p.phase.iter_mut().zip(p.step) {
                *phase = *phase + step;
                *phase = *phase - phase.floor();
            }
            p.age += 1.0 / rate;
        }
        out
    }
    fn play(model: &Model, hz: f32, seconds: f32) -> Vec<f32> {
        let [left, _] = sound(model, note(hz, 0.8, RATE), seconds, RATE);
        left
    }
    fn rms(x: &[f32]) -> f32 {
        (x.iter().map(|x| x * x).sum::<f32>() / x.len() as f32).sqrt()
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

    /// What lasts as long as the note has many overtones, and more of them when it is played hard.
    #[test]
    fn sustained_models_are_rich_and_answer_to_the_velocity() {
        for (name, model) in models().into_iter().filter(|(name, _)| *name != "tine") {
            let high = |velocity: f32| {
                let [x, _] = sound(&model, note(220.0, velocity, RATE), 1.0, RATE);
                let part = |k: usize| level(&x[48000..], 220.0 * k as f32);
                (5..=12).map(part).fold(0.0, f32::max) / (1..=4).map(part).fold(0.0, f32::max)
            };
            let (soft, hard) = (high(0.2), high(1.0));
            assert!(hard > 0.01 && hard > 1.15 * soft, "{name}: {soft} {hard}");
        }
    }

    /// Soft and low notes sound as well, soon, and alike at every rate.
    #[test]
    fn sustained_models_speak_at_every_pitch_and_velocity() {
        for rate in [44100.0, 96000.0] {
            for (name, model) in models_at(rate).into_iter().filter(|(name, _)| *name != "tine") {
                for hz in [58.0, 131.0, 262.0, 523.0, 1047.0] {
                    for velocity in [0.1, 0.5, 1.0] {
                        let [x, _] = sound(&model, note(hz, velocity, rate), 0.5, rate);
                        let part = |from: f32, to: f32| rms(&x[(from * rate) as usize..(to * rate) as usize]);
                        let (early, late) = (part(0.1, 0.15), part(0.4, 0.5));
                        assert!((0.01..1.0).contains(&late) && early > 0.3 * late, "{name}, {hz} Hz, velocity {velocity}, rate {rate}: {early} {late}");
                    }
                }
            }
        }
    }

    #[test]
    fn players_sit_apart_and_a_soloist_in_the_middle() {
        let many = Ensemble::new(6, 0.8);
        for (name, model) in models().into_iter().filter(|(name, _)| *name != "tine") {
            let [left, right] = sound(&model, note(220.0, 0.8, RATE), 0.5, RATE);
            assert!(left == right, "{name}");
            let step = [0, 4].map(|from| F32x4::new([0.0, 1.0, 2.0, 3.0].map(|i| 220.0 / RATE * (1.0 + 0.002 * (from as f32 + i)))));
            let [a, b] = sound(&model, Play { ensemble: &many, step, ..note(220.0, 0.8, RATE) }, 1.0, RATE);
            let apart: Vec<_> = a.iter().zip(&b).map(|(a, b)| a - b).collect();
            assert!(rms(&apart) > 0.2 * rms(&a) && (0.4..2.5).contains(&(rms(&a) / rms(&left))), "{name}: {} {}", rms(&apart) / rms(&a), rms(&a) / rms(&left));
        }
    }

    #[test]
    fn without_pressure_the_sound_fades() {
        for (name, model) in models().into_iter().filter(|(name, _)| !["tine", "vocal"].contains(name)) {
            let mut quiet = model;
            match &mut quiet {
                Model::Bowed(m) => m.stop(),
                Model::Flute(m) => m.stop(),
                Model::Reed(m) => m.stop(),
                Model::Brass(m) => m.stop(),
                _ => {}
            }
            let (mut s, mut noise, p) = (State::silent(), Noise(1), note(220.0, 0.8, RATE));
            let mut run = |model: &Model, n: usize| (0..n).map(|i| model.next(&mut s, &Play { phase: [F32x4::splat((i as f32 * 220.0 / RATE).fract()); 2], ..p }, &mut noise)[0]).collect::<Vec<_>>();
            let before = rms(&run(&model, 48000)[24000..]);
            assert!(rms(&run(&quiet, 96000)[90000..]) < 0.001 * before, "{name}");
        }
    }

    /// At every rate alike.
    #[test]
    fn a_plucked_string_dies_away_sooner_when_it_is_high() {
        for rate in [48000.0, 192000.0] {
            let string = Pluck::new([0.22, 0.55, 0.3, 0.18, 0.55, 0.0, 0.0, 0.2], rate);
            let seconds = |hz: f32| {
                let mut line = vec![0.0; Pluck::len(rate)];
                let (mut s, mut noise, p) = (State::silent(), Noise(3), note(hz, 0.8, rate));
                let mut at = string.pluck(&mut line, hz, 0.8, &mut noise);
                let x: Vec<_> = (0..(1.2 * rate) as usize).map(|_| string.next(&mut s, &mut line, &mut at, &p)).collect();
                let part = |from: f32| rms(&x[(from * rate) as usize..((from + 0.2) * rate) as usize]);
                0.6 * 60.0 / (20.0 * (part(0.4) / part(1.0)).log10())
            };
            let (low, high) = (seconds(98.0), seconds(784.0));
            assert!((2.0..12.0).contains(&low) && (0.4..3.0).contains(&high) && low > 2.0 * high, "{rate}: {low} {high}");
        }
    }

    #[test]
    fn a_plucked_string_is_in_tune_and_follows_its_pitch() {
        let string = Pluck::new([0.22, 0.55, 0.28, 0.18, 0.55, 0.55, 0.15, 0.22], RATE);
        for hz in [82.4, 440.0, 1318.5, 2793.8] {
            for bent in [1.0, 1.1, 0.8] {
                let mut line = vec![0.0; Pluck::len(RATE)];
                let (mut s, mut noise) = (State::silent(), Noise(3));
                let mut at = string.pluck(&mut line, hz, 0.8, &mut noise);
                let x: Vec<_> = (0..96000).map(|_| string.next(&mut s, &mut line, &mut at, &note(hz * bent, 0.8, RATE))).collect();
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
                    let mut at = string.pluck(&mut line, hz, 0.8, &mut noise);
                    (0..20000).map(|_| string.next(&mut s, &mut line, &mut at, &note(hz * bent, 0.8, RATE))).collect::<Vec<_>>()
                };
                assert!(run(0.0) == run(9.0), "{hz} {bent}");
            }
        }
    }
}
