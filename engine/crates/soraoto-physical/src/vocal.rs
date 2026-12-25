//! The voice, and the struck tine of an electric piano.
use crate::{lerp, resonator::damping, sine, soften, Play, State, Tuning};
use soraoto_dsp::{math, rng::Noise, simd::F32x4};

fn exp2(x: f32) -> f32 {
    if cfg!(feature = "reference") { math::exp2_cubic(x) } else { math::exp2(x) }
}

#[derive(Copy, Clone)]
pub struct Tine {
    rate: f32,
    hardness: f32,
    contact: f32,
    stretch: [f32; 2],
    damping: F32x4,
    levels: [f32; 3],
    drive: f32,
    bell: f32,
    body: f32,
    body_hz: f32,
    widths: F32x4,
}

impl Tine {
    /// Hammer hardness, damping, stiffness, pickup position, pickup drive, body, bell mix.
    pub fn new([hardness, decay, stiffness, position, drive, body, bell]: [f32; 7], rate: f32) -> Self {
        let q = 90.0 + (1.0 - decay) * 620.0;
        let bend = 0.0002 + 0.0032 * stiffness;
        Self {
            rate,
            hardness,
            contact: lerp(0.0075, 0.0016, hardness),
            stretch: [1.0 + bend * 2.0, 1.0 + bend * 4.5],
            damping: damping([q, q * 0.55, q * 0.38, 1.0]),
            levels: [0.72 + 0.28 * position, -(0.1 + 0.42 * (position - 0.5).abs()), 0.04 + 0.18 * (1.0 - position)],
            drive: 1.0 + drive * 7.0,
            bell,
            body,
            body_hz: lerp(170.0, 420.0, body),
            widths: damping([18.0 + bell * 70.0, 4.0 + body * 7.0, 1.0, 1.0]),
        }
    }

    #[inline(always)]
    pub(crate) fn next(&self, s: &mut State, play: &Play, noise: &mut Noise) -> f32 {
        let white = noise.next();
        let strike = if play.age < self.contact {
            (white * (0.2 + 0.65 * self.hardness) + sine(play.phase) * 0.22) * (1.0 - play.age / self.contact) * (0.12 + 0.48 * play.velocity)
        } else {
            0.0
        };
        let hz = F32x4::splat(play.hz) * F32x4::new([1.0, 2.0, 3.0, 0.0]) * F32x4::new([1.0, self.stretch[0], self.stretch[1], 0.0]);
        let [a, b, c, _] = s.tone.next(strike, &Tuning::new(hz, self.damping, self.rate));
        let pickup = soften((a * self.levels[0] + b * self.levels[1] + c * self.levels[2]) * self.drive);
        let [bell, body, ..] = s.body.next(pickup, &Tuning::new(F32x4::new([play.hz * 4.03, self.body_hz, 0.0, 0.0]), self.widths, self.rate));
        pickup * 0.72 + bell * self.bell * 0.26 + body * self.body * 0.18
    }
}

#[derive(Copy, Clone)]
pub struct Vocal {
    rate: f32,
    drive: f32,
    /// Part of the period in which the glottis is open.
    open: f32,
    breath: f32,
    vowel: f32,
    shift: f32,
    damping: F32x4,
    widths: F32x4,
    levels: [f32; 4],
    chest_hz: f32,
    chest: f32,
    nasal: f32,
}

impl Vocal {
    /// Tension, open quotient, breathiness, vowel, formant shift in octaves, formant width, levels of formants 3 and 4,
    /// chest, nasality.
    pub fn new([tension, open, breath, vowel, shift, width, third, fourth, chest, nasal]: [f32; 10], rate: f32) -> Self {
        Self {
            rate,
            drive: 1.0 + tension * 1.7,
            open: lerp(0.28, 0.72, open),
            breath: breath * 0.018,
            vowel,
            shift,
            damping: damping([lerp(14.0, 4.5, width), lerp(17.0, 5.0, width), lerp(21.0, 6.0, width), lerp(25.0, 7.0, width)]),
            widths: damping([5.5, 3.0 + chest * 7.0, 1.0, 1.0]),
            levels: [0.84, 0.58, 0.12 + 0.38 * third, 0.06 + 0.28 * fourth],
            chest_hz: lerp(105.0, 235.0, chest),
            chest,
            nasal,
        }
    }

    #[inline(always)]
    pub(crate) fn next(&self, s: &mut State, play: &Play, noise: &mut Noise) -> f32 {
        let pulse = if play.phase < self.open {
            let t = play.phase / self.open;
            sine(t * 0.5) * (1.0 - 0.25 * t)
        } else {
            let t = (play.phase - self.open) / (1.0 - self.open);
            -0.2 * sine(t * 0.5) * (1.0 - t)
        };
        let source = soften(pulse * self.drive) + noise.next() * self.breath;
        let vowel = (self.vowel + (play.timbre - 0.5) * 0.3 + play.formant * 0.28).clamp(0.0, 1.0);
        // From an open vowel to a closed one.
        let (from, to) = (F32x4::new([730.0, 1090.0, 2440.0, 3400.0]), F32x4::new([270.0, 2290.0, 3010.0, 3700.0]));
        let hz = (from + (to - from) * F32x4::splat(vowel)) * F32x4::splat(exp2(self.shift + play.formant * 0.45));
        let [a, b, c, d] = s.tone.next(source, &Tuning::new(hz, self.damping, self.rate));
        let [nasal, chest, ..] = s.body.next(source, &Tuning::new(F32x4::new([lerp(240.0, 315.0, vowel), self.chest_hz, 0.0, 0.0]), self.widths, self.rate));
        let l = self.levels;
        source * 0.08 + a * l[0] + b * l[1] + c * l[2] + d * l[3] + nasal * self.nasal * 0.28 + chest * self.chest * 0.18
    }
}
