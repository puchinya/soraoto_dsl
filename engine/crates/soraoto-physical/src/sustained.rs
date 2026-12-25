//! Instruments that sound as long as the player gives them energy. An exciter works against what the string or the
//! air column sends back.
use crate::{effort, lerp, resonator::damping, sine, soften, Play, State, Tuning};
use soraoto_dsp::{rng::Noise, simd::F32x4};

/// Partials 1 to 4, stretched.
#[inline(always)]
fn partials(hz: f32, stretch: [f32; 4]) -> F32x4 {
    F32x4::splat(hz) * F32x4::new([1.0, 2.0, 3.0, 4.0]) * F32x4::new(stretch)
}
#[inline(always)]
fn mix(x: [f32; 4], levels: [f32; 4]) -> f32 {
    x[0] * levels[0] + x[1] * levels[1] + x[2] * levels[2] + x[3] * levels[3]
}
/// With no pressure, the rest of the sound fades.
#[inline(always)]
fn rest(s: &mut State, share: f32) -> f32 {
    s.back *= share;
    s.back
}

#[derive(Copy, Clone)]
pub struct Bowed {
    rate: f32,
    pressure: f32,
    speed: f32,
    friction: f32,
    rosin: f32,
    stretch: [f32; 4],
    damping: F32x4,
    levels: [f32; 4],
    /// Two resonances of the body, and the size of the third, sympathetic one.
    body: [f32; 2],
    widths: F32x4,
    body_mix: f32,
    sympathetic: f32,
}

impl Bowed {
    /// Pressure, speed, position, friction, rosin noise, damping, stiffness, body size, body mix, sympathetic resonance.
    pub fn new([pressure, speed, position, friction, rosin, loss, stiffness, size, body_mix, sympathetic]: [f32; 10], rate: f32) -> Self {
        let q = (105.0 + (1.0 - loss) * 560.0) * (0.95 + 0.12 * size);
        let node = |turns: f32| sine(position * turns).abs();
        Self {
            rate,
            pressure,
            speed: 0.035 + 0.34 * speed,
            friction: 2.8 + 15.0 * friction,
            rosin,
            stretch: [1.0, 1.0 + stiffness * 0.0014, 1.0 + stiffness * 0.0032, 1.0 + stiffness * 0.0058],
            damping: damping([q, q * 0.56, q * 0.4, q * 0.3]),
            levels: [0.82 + 0.18 * node(0.5), 0.11 + 0.24 * node(1.0), 0.04 + 0.15 * node(1.5), 0.015 + 0.09 * node(2.0)],
            body: [lerp(140.0, 255.0, size), lerp(380.0, 650.0, size)],
            widths: damping([4.0 + size * 7.0, 5.0 + size * 9.0, 30.0 + sympathetic * 130.0, 1.0]),
            body_mix,
            sympathetic,
        }
    }

    #[inline(always)]
    pub(crate) fn next(&self, s: &mut State, play: &Play, noise: &mut Noise) -> f32 {
        let pressure = effort(self.pressure, play);
        if pressure <= 0.000_001 {
            return rest(s, 0.995);
        }
        let slip = (self.speed * (0.7 + 0.3 * play.velocity) - s.back) * (self.friction + 7.0 * pressure);
        let grip = slip / (1.0 + slip * slip * (0.5 + 2.8 * pressure));
        let drive = (grip * (0.014 + 0.075 * pressure) + noise.next() * self.rosin * pressure * 0.0045) * (0.55 + 0.45 * play.velocity);
        let string = mix(s.tone.next(drive, &Tuning::new(partials(play.hz, self.stretch), self.damping, self.rate)), self.levels);
        s.back = string.clamp(-0.38, 0.38);
        let body = Tuning::new(F32x4::new([self.body[0], self.body[1], play.hz * 1.5006, 0.0]), self.widths, self.rate);
        let [low, high, ring, _] = s.body.next(string, &body);
        string * (0.9 - 0.16 * self.body_mix) + (low * 0.22 + high * 0.12) * self.body_mix + ring * self.sympathetic * 0.14
    }
}

#[derive(Copy, Clone)]
pub struct Flute {
    rate: f32,
    pressure: f32,
    embouchure: f32,
    air: f32,
    /// How fast the jet and its slow part follow.
    jet: f32,
    slow: f32,
    damping: F32x4,
    levels: [f32; 4],
    body: Tuning,
    body_mix: f32,
}

impl Flute {
    /// Breath pressure, jet ratio, embouchure, air noise, loss of the bore, reflection at its end, body size, body mix.
    pub fn new([pressure, ratio, embouchure, air, loss, reflection, size, body_mix]: [f32; 8], rate: f32) -> Self {
        let q = (105.0 + (1.0 - loss) * 430.0) * (0.86 + 0.32 * reflection);
        Self {
            rate,
            pressure,
            embouchure,
            air: 0.01 + 0.06 * air,
            jet: 0.01 + 0.06 * (1.0 - ratio),
            slow: 0.006 + 0.01 * ratio,
            damping: damping([q, q * 0.44, q * 0.28, 1.0]),
            levels: [1.0, 0.05 + 0.2 * embouchure, 0.012 + 0.075 * embouchure, 0.0],
            body: Tuning::fixed([lerp(560.0, 1160.0, size), 0.0, 0.0, 0.0], [3.0 + size * 5.0, 1.0, 1.0, 1.0], rate),
            body_mix,
        }
    }

    /// The jet makes broad noise and the bore selects the pitch.
    #[inline(always)]
    pub(crate) fn next(&self, s: &mut State, play: &Play, noise: &mut Noise) -> f32 {
        let pressure = effort(self.pressure, play);
        if pressure <= 0.000_001 {
            return rest(s, 0.992);
        }
        let turbulence = noise.next() * pressure * self.air;
        let target = pressure * (0.16 + 0.42 * play.velocity) + turbulence - s.back * (0.055 + 0.085 * self.embouchure);
        s.jet[0] += self.jet * (target - s.jet[0]);
        s.jet[1] += self.jet * (s.jet[0] - s.jet[1]);
        let jet = s.jet[1];
        let bent = jet * (1.0 - (jet * jet * (0.7 + 1.05 * self.embouchure)).clamp(0.0, 0.94));
        s.slow += self.slow * (bent - s.slow);
        let edge = (bent - s.slow) * 0.015 + turbulence * (0.95 + 0.75 * pressure);
        let tuning = Tuning::new(F32x4::splat(play.hz) * F32x4::new([1.0, 2.001, 3.003, 0.0]), self.damping, self.rate);
        let bore = mix(s.tone.next(edge, &tuning), self.levels) * 5.0 + turbulence * 0.018;
        s.back = bore.clamp(-0.38, 0.38);
        bore + s.body.next(bore, &self.body)[0] * self.body_mix * 0.14
    }
}

/// The four partials of a bore that is not quite harmonic.
#[inline(always)]
fn bore(hz: f32) -> F32x4 {
    F32x4::splat(hz) * F32x4::new([1.0, 2.002, 3.006, 4.012])
}

/// Sound like the C version, for comparison.
const REFERENCE: bool = cfg!(feature = "reference");
/// A bore that rings shorter than in C fills faster, and more of the flow drives it: together, notes start in time.
const REED_WIDTH: f32 = 0.25;
const REED_GAIN: f32 = 4.0;
/// Brings the reed to the level of the other wind instruments.
const REED_LEVEL: f32 = 0.115;

#[derive(Copy, Clone)]
pub struct Reed {
    rate: f32,
    pressure: f32,
    stiffness: f32,
    aperture: f32,
    loss: f32,
    noise: f32,
    back: f32,
    damping: F32x4,
    levels: [f32; 4],
    body: Tuning,
    body_mix: f32,
}

impl Reed {
    /// Breath pressure, stiffness, aperture, damping, noise, conicity of the bore, loss at the bell, body mix.
    pub fn new([pressure, stiffness, aperture, loss, noise, conicity, bell, body_mix]: [f32; 8], rate: f32) -> Self {
        let q = (95.0 + (1.0 - bell) * 340.0) * (0.88 + 0.18 * conicity) * if REFERENCE { 1.0 } else { REED_WIDTH };
        Self {
            rate,
            pressure,
            stiffness,
            aperture,
            loss,
            noise,
            back: 0.62 + 0.2 * conicity,
            damping: damping([q, q * 0.6, q * 0.44, q * 0.33]),
            levels: [1.0, 0.06 + 0.34 * conicity, 0.12 + 0.1 * (1.0 - conicity), 0.03 + 0.08 * conicity],
            body: Tuning::fixed([lerp(480.0, 980.0, conicity), 0.0, 0.0, 0.0], [4.0 + body_mix * 6.0, 1.0, 1.0, 1.0], rate),
            body_mix,
        }
    }

    #[inline(always)]
    pub(crate) fn next(&self, s: &mut State, play: &Play, noise: &mut Noise) -> f32 {
        let pressure = effort(self.pressure, play);
        if pressure <= 0.000_001 {
            return rest(s, 0.992);
        }
        let breath = if REFERENCE {
            pressure * (0.22 + 0.58 * play.velocity)
        } else {
            // A reed sounds from the pressure that closes it halfway up to the one that shuts it.
            let shut = self.aperture / (0.36 + 1.1 * self.stiffness);
            shut * (0.62 + 0.3 * pressure * (0.3 + 0.7 * play.velocity))
        };
        let difference = breath - s.back * self.back;
        let opening = (self.aperture - difference * (0.36 + 1.1 * self.stiffness)).clamp(0.0, 1.0);
        let flow = soften(difference * (1.8 + 2.0 * self.stiffness)) * opening / (1.0 + self.loss * difference.abs() * 3.0);
        let flow = flow + noise.next() * self.noise * pressure * opening * 0.014;
        // Far below the note, or the bore would be driven out of phase and low notes would not start.
        let share = if REFERENCE { 0.012 + 0.03 * (1.0 - self.loss) } else { play.hz * (0.4 + 1.0 * (1.0 - self.loss)) / self.rate };
        s.slow += share * (flow - s.slow);
        let drive = (flow - s.slow) * (0.075 + 0.08 * pressure) * if REFERENCE { 1.0 } else { REED_GAIN };
        let out = mix(s.tone.next(drive, &Tuning::new(bore(play.hz), self.damping, self.rate)), self.levels);
        s.back = out.clamp(-0.36, 0.36);
        let level = if REFERENCE { 1.0 } else { REED_LEVEL };
        (out + s.body.next(out, &self.body)[0] * self.body_mix * 0.14) * level
    }
}

#[derive(Copy, Clone)]
pub struct Brass {
    rate: f32,
    pressure: f32,
    tension: f32,
    loss: f32,
    air: f32,
    flare: f32,
    /// Pitch of the lips relative to the note, and their width.
    lips: f32,
    lip_damping: F32x4,
    cup: Tuning,
    damping: F32x4,
    body: Tuning,
    body_mix: f32,
}

impl Brass {
    /// Breath pressure, tension, mass and damping of the lips, mouthpiece, flare, loss at the bell, air noise, body mix.
    pub fn new([pressure, tension, mass, loss, mouthpiece, flare, bell, air, body_mix]: [f32; 9], rate: f32) -> Self {
        let q = (120.0 + (1.0 - bell) * 430.0) * (0.92 + 0.18 * flare);
        Self {
            rate,
            pressure,
            tension,
            loss,
            air: 0.0035 + 0.03 * air,
            flare,
            // The bore sets the pitch. The lips only move within the range in which it can hold them.
            lips: 1.0 + (tension - 0.5) * 0.01 - (mass - 0.5) * 0.008,
            lip_damping: damping([lerp(42.0, 12.0, loss) * (0.88 + 0.22 * tension); 4]),
            cup: Tuning::fixed([lerp(380.0, 1050.0, mouthpiece), 0.0, 0.0, 0.0], [4.0 + mouthpiece * 9.0, 1.0, 1.0, 1.0], rate),
            damping: damping([q, q * 0.6, q * 0.45, q * 0.34]),
            body: Tuning::fixed([lerp(240.0, 620.0, flare), 0.0, 0.0, 0.0], [3.5 + body_mix * 5.0, 1.0, 1.0, 1.0], rate),
            body_mix,
        }
    }

    #[inline(always)]
    pub(crate) fn next(&self, s: &mut State, play: &Play, noise: &mut Noise) -> f32 {
        let pressure = effort(self.pressure, play);
        if pressure <= 0.000_001 {
            return rest(s, 0.992);
        }
        let air = noise.next() * pressure * self.air;
        let [lip, ..] = s.lips.next(air, &Tuning::new(F32x4::splat(play.hz * self.lips), self.lip_damping, self.rate));
        let difference = pressure * (0.3 + 0.62 * play.velocity) - s.back * (0.5 + 0.18 * self.flare);
        let opening = (0.34 + lip * (3.0 + 2.2 * self.tension) - difference * (0.035 + 0.08 * self.loss)).clamp(0.0, 0.92);
        let flow = opening * soften(difference * (1.65 + 1.45 * self.tension));
        s.slow += (0.01 + 0.014 * self.loss) * (flow - s.slow);
        let flow = flow - s.slow;
        let [cup, ..] = s.cup.next(flow + lip * 0.3, &self.cup);
        let drive = (lip * (0.7 + 0.4 * pressure) + flow * 0.24 + cup * 0.1) * (0.42 + 0.38 * pressure);
        let bright = (0.1 + pressure * 0.56 + self.flare * 0.34).clamp(0.0, 1.0);
        let levels = [1.0, 0.08 + 0.34 * bright, 0.025 + 0.22 * bright, 0.008 + 0.11 * bright];
        let out = mix(s.tone.next(drive, &Tuning::new(bore(play.hz), self.damping, self.rate)), levels) * 3.0;
        s.back = out.clamp(-0.42, 0.42);
        out + cup * 0.06 + s.body.next(out, &self.body)[0] * self.body_mix * 0.12
    }
}
