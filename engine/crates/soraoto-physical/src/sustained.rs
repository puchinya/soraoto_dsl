//! Instruments that sound as long as the player gives them energy. The exciter gives the wave that the string or the air
//! column of the real instrument settles into, with all of its overtones. What the player does shapes it.
use crate::{effort, lerp, resonator::{damping, Body}, saw, share, sines, Play, State, Tuning};
use soraoto_dsp::{math::exp2, rng::Noise, simd::F32x4};

#[inline(always)]
fn splat(x: f32) -> F32x4 {
    F32x4::splat(x)
}

/// How a player starts, holds and moves a note.
#[derive(Copy, Clone)]
struct Player {
    rate: f32,
    /// Shares per sample: how fast the breath or the bow builds up, how fast the noise of the beginning fades, and how
    /// slowly the player wavers.
    build: f32,
    fade: f32,
    waver: f32,
    /// Brings the wavering to about -1..1, whatever the rate.
    size: f32,
}

/// What the player gives at this instant.
struct Force {
    /// The setting with the pressure and the velocity of the note, built up so far.
    now: f32,
    /// Whether anything is given at all: 0 without pressure, near 1 for usual ones.
    level: f32,
    onset: f32,
    unrest: f32,
}

impl Player {
    fn new(build: f32, onset: f32, rate: f32) -> Self {
        let waver = share(9.0 / rate);
        Self { rate, build: 1.0 / (1.0 + build * rate), fade: 1.0 / (1.0 + onset * rate), waver, size: 1.1 / F32x4::splat(waver).sqrt().to_array()[0] }
    }
    #[inline(always)]
    fn next(&self, setting: f32, s: &mut State, play: &Play, noise: f32) -> Force {
        let pressure = effort(setting, play) * (1.0 + 0.14 * play.sway);
        let target = pressure / (pressure + 0.06) * 1.12;
        s.level += self.build * (target - s.level);
        s.onset -= self.fade * s.onset;
        s.unrest += self.waver * (noise * self.size - s.unrest);
        Force { now: pressure * s.level.min(1.0) * (0.21 + 1.18 * play.velocity * play.velocity) * (0.5 + play.timbre) * (1.0 + 0.07 * s.unrest), level: s.level * (1.0 + 0.04 * s.unrest), onset: s.onset, unrest: s.unrest }
    }
}

/// Two low-passes in a row.
#[inline(always)]
fn round(state: &mut [F32x4], x: F32x4, share: f32) -> F32x4 {
    state[0] = state[0] + (x - state[0]) * splat(share);
    state[1] = state[1] + (state[0] - state[1]) * splat(share);
    state[1]
}
/// What is above a low-pass.
#[inline(always)]
fn above(state: &mut F32x4, x: F32x4, share: f32) -> F32x4 {
    *state = *state + (x - *state) * splat(share);
    x - *state
}

/// A bowed string sticks to the bow and slips once in each period: at the bridge that is a saw whose corner the pressure
/// sharpens.
#[derive(Copy, Clone)]
pub struct Bowed {
    player: Player,
    pressure: f32,
    speed: f32,
    position: f32,
    bright: f32,
    scratch: f32,
    rosin: f32,
    body: Body,
    body_mix: f32,
    strings: Tuning,
    sympathetic: f32,
}

impl Bowed {
    /// Pressure, speed, position, friction, rosin noise, damping, stiffness, body size, body mix, sympathetic resonance.
    pub fn new([pressure, speed, position, friction, rosin, loss, stiffness, size, body_mix, sympathetic]: [f32; 10], rate: f32) -> Self {
        /// The air in the box, its wood, and the hill of the bridge, of a violin at a size of 0.65. Below a half they go
        /// down faster, to a double bass at 0.
        const MODES: [[f32; 3]; 8] = [[275.0, 13.0, 1.0], [455.0, 20.0, 0.8], [545.0, 22.0, 1.2], [720.0, 12.0, 0.7], [1180.0, 8.0, 0.8], [1750.0, 6.0, 0.75], [2650.0, 3.2, 1.5], [4100.0, 3.5, 0.7]];
        Self {
            player: Player::new(lerp(0.09, 0.012, friction), 0.05, rate),
            pressure,
            speed: 0.45 + 0.75 * speed,
            position,
            bright: 9500.0 * (1.0 - 0.5 * loss) * (1.0 - 0.45 * stiffness),
            scratch: 0.1 + 0.5 * friction,
            rosin,
            body: Body::new(MODES, if size < 0.5 { lerp(0.24, 0.93, size * 2.0) } else { lerp(0.7, 1.16, size) }, rate),
            body_mix,
            strings: Tuning::fixed([196.0, 293.66, 440.0, 659.26], [180.0 + 260.0 * sympathetic; 4], rate),
            sympathetic,
        }
    }

    #[inline(always)]
    pub(crate) fn next(&self, s: &mut State, play: &Play, noise: &mut Noise) -> [f32; 2] {
        let white = noise.next();
        let force = self.player.next(self.pressure, s, play, white);
        let rosin = white * (self.rosin * 0.5 + self.scratch * force.onset * 0.35);
        let shift = splat(self.position);
        // The bow stops the waves that have a node under it, but not completely. Its noise comes while the string slips.
        let string = play.ensemble.sum(|g| {
            let wave = saw(play.phase[g], play.step[g]) - saw(play.phase[g] + shift, play.step[g]) * splat(0.35);
            wave * splat(0.36) + shift.select_gt(play.phase[g], splat(rosin), splat(rosin * 0.3))
        });
        let cutoff = (700.0 + self.bright * force.now) / self.player.rate;
        let string = round(&mut s.smooth[..2], string * splat(force.level * self.speed), share(cutoff * 1.6));
        let mix = self.body_mix;
        play.ensemble.sides(string, &mut s.banks, |[low, high, strings], x| {
            let wood = self.body.next(low, high, x);
            let ring = if self.sympathetic > 0.0 { strings.next(x, &self.strings).sum() * self.sympathetic * 0.0016 } else { 0.0 };
            x * (0.8 - 0.55 * mix) + wood * mix * 0.85 + ring
        })
    }
}

/// A flute: a jet of air that swings into the pipe and out of it, and the breath around it.
#[derive(Copy, Clone)]
pub struct Flute {
    player: Player,
    pressure: f32,
    drive: f32,
    offset: f32,
    bright: f32,
    air: f32,
    tone: f32,
    damping: F32x4,
    body: Body,
    body_mix: f32,
}

impl Flute {
    /// Breath pressure, jet ratio, embouchure, air noise, loss of the bore, reflection at its end, body size, body mix.
    pub fn new([pressure, ratio, embouchure, air, loss, reflection, size, body_mix]: [f32; 8], rate: f32) -> Self {
        const MODES: [[f32; 3]; 8] = [[620.0, 2.0, 0.9], [1250.0, 2.5, 0.6], [2100.0, 3.0, 0.5], [3300.0, 3.0, 0.5], [4700.0, 3.0, 0.4], [6400.0, 3.0, 0.3], [8800.0, 3.0, 0.2], [380.0, 2.0, 0.3]];
        let q = (14.0 + 30.0 * reflection) * (1.0 - 0.6 * loss);
        Self {
            player: Player::new(lerp(0.012, 0.06, ratio), 0.035, rate),
            pressure,
            drive: 0.35 + 3.4 * embouchure,
            offset: 0.15 + 0.5 * embouchure,
            bright: lerp(11000.0, 2500.0, ratio),
            air: air * (1.0 + 0.8 * loss),
            tone: (1.0 - 0.45 * loss) * (0.75 + 0.25 * reflection),
            damping: damping([q, q * 1.2, q * 1.3, q * 1.4]),
            body: Body::new(MODES, lerp(0.8, 1.35, size), rate),
            body_mix,
        }
    }

    #[inline(always)]
    pub(crate) fn next(&self, s: &mut State, play: &Play, noise: &mut Noise) -> [f32; 2] {
        let white = noise.next();
        let force = self.player.next(self.pressure, s, play, white);
        // The harder it blows, the further the jet leaves the edge on both sides: that adds the overtones.
        let (drive, offset) = (splat(0.25 + self.drive * force.now), splat(self.offset));
        let level = splat(0.62 * self.tone) / (splat(0.45) + drive);
        let tone = play.ensemble.sum(|g| {
            let x = drive * (sines(play.phase[g]) + offset);
            // Together with the octave, which speaks first.
            (x / (splat(1.0) + x * x).sqrt()) * level * splat(1.6) + sines(play.phase[g] + play.phase[g]) * splat(0.22 * force.onset)
        });
        let tone = round(&mut s.smooth[..2], tone, share((1200.0 + self.bright * force.now * 1.6) / self.player.rate));
        let tone = above(&mut s.smooth[2], tone, share(60.0 / self.player.rate));
        // The pipe colours the breath with its own pitches; the rest of it hisses past.
        let breath = white * force.level * (self.air * (0.25 + force.now) + 0.10 * force.onset);
        let pipe = Tuning::new(splat(play.hz) * F32x4::new([1.0, 2.0, 3.0, 4.0]), self.damping, self.player.rate);
        let [bank, ..] = &mut s.banks[0];
        let colour = (bank.next(breath, &pipe) * F32x4::new([0.09, 0.07, 0.05, 0.035])).sum();
        play.ensemble.sides(tone * splat(force.level) + splat(colour), &mut s.banks, |[_, low, high], x| {
            let near = self.body.next(low, high, x * 0.5 + breath * 0.22);
            x + near * (0.25 + self.body_mix)
        })
    }
}

/// A reed opens and shuts the pipe: a pulse, half as long as the period in a cylinder and shorter in a cone.
#[derive(Copy, Clone)]
pub struct Reed {
    player: Player,
    pressure: f32,
    shut: f32,
    bright: f32,
    level: f32,
    noise: f32,
    even: f32,
    body: Body,
    body_mix: f32,
}

impl Reed {
    /// Breath pressure, stiffness, aperture, damping, noise, conicity of the bore, loss at the bell, body mix.
    pub fn new([pressure, stiffness, aperture, loss, noise, conicity, bell, body_mix]: [f32; 8], rate: f32) -> Self {
        const MODES: [[f32; 3]; 8] = [[420.0, 3.0, 0.7], [760.0, 4.0, 1.0], [1350.0, 5.0, 1.0], [2050.0, 5.0, 0.6], [2900.0, 5.0, 0.8], [4200.0, 4.0, 0.5], [6200.0, 3.0, 0.3], [240.0, 2.0, 0.3]];
        let q = lerp(1.25, 0.6, bell);
        Self {
            player: Player::new(lerp(0.012, 0.03, loss), 0.03, rate),
            pressure,
            shut: 0.5 - 0.33 * conicity,
            bright: 7200.0 * (1.0 - 0.55 * loss) * (1.25 - 0.5 * stiffness) * (0.6 + 0.8 * aperture),
            level: aperture / (aperture + 0.25) * (1.3 - 0.35 * stiffness),
            noise: noise * (0.8 + bell),
            even: 0.3 * conicity,
            body: Body::new(MODES.map(|[hz, width, gain]| [hz, width * q, gain]), lerp(1.12, 0.96, conicity), rate),
            body_mix,
        }
    }

    #[inline(always)]
    pub(crate) fn next(&self, s: &mut State, play: &Play, noise: &mut Noise) -> [f32; 2] {
        let white = noise.next();
        let force = self.player.next(self.pressure, s, play, white);
        let breath = white * (self.noise * (0.12 + 0.3 * force.now) + 0.12 * force.onset);
        let shut = splat(self.shut);
        let reed = play.ensemble.sum(|g| {
            let (phase, step) = (play.phase[g], play.step[g]);
            let wave = saw(phase, step);
            let pulse = wave - saw(phase + shut, step);
            // Air passes only while the reed is open.
            pulse * splat(0.3) + wave * splat(self.even * 0.4) + shut.select_gt(phase, splat(breath * 0.25), splat(breath))
        });
        let cutoff = (420.0 + self.bright * force.now + 0.6 * play.hz) / self.player.rate;
        let reed = round(&mut s.smooth[..2], reed * splat(force.level * self.level), share(cutoff));
        let reed = above(&mut s.smooth[2], reed, share(110.0 / self.player.rate));
        let mix = self.body_mix;
        play.ensemble.sides(reed, &mut s.banks, |[low, high, _], x| {
            let tube = self.body.next(low, high, x);
            x * (0.75 - 0.4 * mix) + tube * mix
        })
    }
}

/// Lips that buzz into a cup. The air steepens on its way through the tube, so loud notes are much brighter than soft
/// ones, and the brightness swells with the breath.
#[derive(Copy, Clone)]
pub struct Brass {
    player: Player,
    pressure: f32,
    bright: f32,
    air: f32,
    scoop: f32,
    bell: f32,
    body: Body,
    body_mix: f32,
}

impl Brass {
    /// Breath pressure, tension, mass and damping of the lips, mouthpiece, flare, loss at the bell, air noise, body mix.
    pub fn new([pressure, tension, mass, loss, mouthpiece, flare, bell, air, body_mix]: [f32; 9], rate: f32) -> Self {
        let cup = lerp(620.0, 1500.0, mouthpiece);
        let (q, warm) = (lerp(1.2, 0.7, bell), lerp(260.0, 520.0, flare));
        Self {
            player: Player::new(lerp(0.016, 0.06, mass), 0.045, rate),
            pressure,
            bright: 13500.0 * (0.55 + 0.8 * tension) * (0.6 + 0.6 * flare) * (1.0 - 0.6 * loss),
            air,
            scoop: 0.1 + 0.2 * mass,
            bell: lerp(420.0, 180.0, flare),
            body: Body::new([[cup, 2.2 * q, 1.1], [cup * 1.95, 3.0 * q, 0.7], [cup * 3.1, 3.0 * q, 0.5], [cup * 4.6, 3.0 * q, 0.35], [warm, 2.0 * q, 0.7], [warm * 1.7, 2.5 * q, 0.5], [7800.0, 2.0, 0.2], [150.0, 1.5, 0.3]], 1.0, rate),
            body_mix,
        }
    }

    #[inline(always)]
    pub(crate) fn next(&self, s: &mut State, play: &Play, noise: &mut Noise) -> [f32; 2] {
        let white = noise.next();
        let force = self.player.next(self.pressure, s, play, white);
        // The lips find their pitch from below, and never repeat a period exactly.
        let late = splat(self.scoop * force.onset + force.unrest * (0.004 + 0.03 * self.air));
        let breath = white * (self.air * 0.4 * (0.2 + force.now) + 0.05 * force.onset);
        let lips = play.ensemble.sum(|g| {
            let phase = play.phase[g] + late;
            (saw(phase, play.step[g]) - saw(phase + splat(0.12), play.step[g]) * splat(0.3)) * splat(0.42) + splat(breath)
        });
        let cutoff = (260.0 + self.bright * force.now * force.now + 0.7 * play.hz) / self.player.rate;
        let tube = round(&mut s.smooth[..2], lips * splat(force.level), share(cutoff));
        // The bell sends high partials out and low ones back.
        let tube = tube - (tube - above(&mut s.smooth[2], tube, share(self.bell / self.player.rate))) * splat(0.6);
        let mix = self.body_mix;
        play.ensemble.sides(tube, &mut s.banks, |[low, high, _], x| {
            let horn = self.body.next(low, high, x);
            x * (0.95 - 0.35 * mix) + horn * (0.25 + 0.6 * mix)
        })
    }
}

/// The voice: folds that open and close, breath that passes while they are open, and five formants.
#[derive(Copy, Clone)]
pub struct Vocal {
    player: Player,
    tilt: f32,
    open: f32,
    breath: f32,
    vowel: f32,
    shift: f32,
    damping: F32x4,
    levels: F32x4,
    chest: f32,
    nasal: f32,
    chest_hz: f32,
    widths: F32x4,
}

impl Vocal {
    /// Tension, open quotient, breathiness, vowel, formant shift in octaves, formant width, levels of formants 3 and 4,
    /// chest, nasality.
    pub fn new([tension, open, breath, vowel, shift, width, third, fourth, chest, nasal]: [f32; 10], rate: f32) -> Self {
        let q = [[13.0, 5.0], [17.0, 7.0], [24.0, 10.0], [26.0, 11.0]].map(|[narrow, wide]| lerp(narrow, wide, width));
        let gain = [1.0, -0.62, 0.2 + 0.55 * third, -(0.12 + 0.5 * fourth)];
        Self {
            player: Player::new(0.02, 0.05, rate),
            tilt: 500.0 + 3600.0 * tension,
            open: lerp(0.32, 0.8, open),
            breath,
            vowel,
            shift,
            damping: damping(q),
            levels: F32x4::new([0, 1, 2, 3].map(|i| gain[i] / q[i])),
            chest,
            nasal,
            chest_hz: lerp(130.0, 260.0, chest),
            widths: damping([12.0, 4.0, 2.0 + 2.0 * chest, 1.0]),
        }
    }

    #[inline(always)]
    pub(crate) fn next(&self, s: &mut State, play: &Play, noise: &mut Noise) -> [f32; 2] {
        let rate = self.player.rate;
        let white = noise.next();
        let force = self.player.next(1.0, s, &Play { pressure: 1.0, timbre: 0.5, ..*play }, white);
        let breath = white * self.breath * (0.5 + 0.8 * force.onset);
        let (open, round_part) = (splat(self.open), splat(0.55 * self.open));
        let folds = play.ensemble.sum(|g| {
            let phase = play.phase[g];
            let phase = phase - phase.floor();
            // The flow stops at once when the folds close: that excites the formants. A longer opening is rounder.
            saw(phase, play.step[g]) * splat(0.5) + sines(phase) * round_part + open.select_gt(phase, splat(breath), splat(breath * 0.25))
        });
        let folds = round(&mut s.smooth[..2], folds * splat(force.level), share((self.tilt * (0.45 + 0.9 * force.now) + play.hz) / rate));
        let folds = above(&mut s.smooth[2], folds, share(90.0 / rate));
        let vowel = (self.vowel + (play.timbre - 0.5) * 0.3 + play.formant * 0.28).clamp(0.0, 1.0);
        let size = exp2(self.shift + play.formant * 0.45);
        // From an open vowel to a closed one.
        let (from, to) = (F32x4::new([730.0, 1090.0, 2440.0, 3400.0]), F32x4::new([270.0, 2290.0, 3010.0, 3700.0]));
        // A singer opens the mouth so that the first formant stays above the note.
        let lowest = F32x4::new([play.hz * 1.04, 0.0, 0.0, 0.0]);
        let mouth = Tuning::new(((from + (to - from) * splat(vowel)) * splat(size)).max(lowest), self.damping, rate);
        let head = Tuning::new(F32x4::new([4500.0 * size, lerp(240.0, 315.0, vowel), self.chest_hz, 0.0]), self.widths, rate);
        let weights = F32x4::new([0.3 / 12.0, self.nasal * 0.25, self.chest * 0.2, 0.0]);
        play.ensemble.sides(folds, &mut s.banks, |[throat, rest, _], x| x * 0.06 + ((throat.next(x, &mouth) * self.levels).sum() + (rest.next(x, &head) * weights).sum()) * 1.6)
    }
}

#[cfg(test)]
macro_rules! stop {
    ($($model:ident)*) => { $(impl $model { pub(crate) fn stop(&mut self) { self.pressure = 0.0; } })* };
}
#[cfg(test)]
stop!(Bowed Flute Reed Brass);
