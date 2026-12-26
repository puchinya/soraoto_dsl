use crate::{lerp, resonator::Body, Play, State, Tuning};
use soraoto_dsp::{math, rng::Noise, simd::F32x4};

/// A plucked string: a wave that goes round in a delay line as long as its period, and the body it rests on.
#[derive(Copy, Clone)]
pub struct Pluck {
    rate: f32,
    pick_position: f32,
    hardness: f32,
    /// Seconds until the G below middle C has lost 60 dB, for the string and for its partials at `HIGH`.
    long: f32,
    short: f32,
    body: Body,
    body_mix: f32,
    sympathetic: f32,
}

/// Where a string is in its delay line, and what each round costs it.
#[derive(Copy, Clone)]
pub struct Position {
    write: usize,
    loss: f32,
    /// Part of the last value that the bridge keeps, the value, and the time that takes in samples.
    bridge: f32,
    kept: f32,
    late: f32,
}

impl Position {
    pub const START: Self = Self { write: 0, loss: 0.0, bridge: 0.0, kept: 0.0, late: 0.0 };
}

/// Neighbours an interpolated read needs on each side.
const MARGIN: usize = 3;
const LOWEST: f32 = 20.0;
const HIGH: f32 = 5000.0;

fn root(x: f32) -> f32 {
    F32x4::splat(x.max(0.0)).sqrt().to_array()[0]
}

impl Pluck {
    /// Pick position, hardness, damping, dispersion, body size, body mix, sympathetic resonance, loss at the bridge.
    pub fn new([pick_position, hardness, damping, dispersion, size, body_mix, sympathetic, bridge]: [f32; 8], rate: f32) -> Self {
        const MODES: [[f32; 3]; 8] = [[108.0, 12.0, 0.9], [205.0, 16.0, 1.1], [390.0, 14.0, 0.7], [560.0, 12.0, 0.6], [900.0, 9.0, 0.5], [1500.0, 7.0, 0.5], [2600.0, 5.0, 0.4], [4200.0, 4.0, 0.3]];
        Self {
            rate,
            pick_position,
            hardness,
            long: 16.0 * math::exp2(-5.6 * damping - 0.6 * bridge),
            short: 3.4 * math::exp2(-4.6 * damping - 2.0 * bridge - 0.8 * dispersion),
            body: Body::new(MODES, lerp(0.75, 1.3, size), rate),
            body_mix,
            sympathetic,
        }
    }

    /// Samples the delay line of one string needs.
    pub fn len(rate: f32) -> usize {
        (rate / LOWEST) as usize + 4 * MARGIN
    }

    /// Fills the line of a string with a new pluck.
    pub fn pluck(&self, line: &mut [f32], hz: f32, velocity: f32, noise: &mut Noise) -> Position {
        let hz = hz.max(LOWEST);
        let len = ((self.rate / hz + 0.5) as usize).clamp(8, line.len() - 3 * MARGIN);
        let size = line.len();
        let (wave, rest) = line.split_at_mut(len);
        // At the bridge, a string pulled to a corner pushes for one part of the period and pulls for the other. The rest
        // is the scratch of the pick.
        let corner = ((self.pick_position * len as f32) as usize).clamp(2, len - 2);
        let part = corner as f32 / len as f32;
        let level = 0.30 / root(part * (1.0 - part));
        let scratch = 0.12 + 0.2 * self.hardness;
        for (i, x) in wave.iter_mut().enumerate() {
            *x = ((i < corner) as u8 as f32 - part) * level + noise.next() * scratch;
        }
        // A soft or slow pick rounds the corners. The second time round, the low-pass knows how the wave ends.
        let cutoff = 420.0 * math::exp2(2.4 * self.hardness + 2.6 * velocity) + 1.5 * hz;
        let share = crate::share(cutoff / self.rate);
        let mut last = wave[len - 1];
        for _ in 0..2 {
            for x in wave.iter_mut() {
                last += share * (*x - last);
                *x = last;
            }
        }
        let mean = wave.iter().sum::<f32>() / len as f32;
        let scale = velocity * (0.55 + 0.35 * self.hardness);
        wave.iter_mut().for_each(|x| *x = (*x - mean) * scale);
        // The string has always moved like this: a bend may lengthen the period at once. Behind `write`, the wave
        // continues from before the start of the line.
        let write = size / len * len;
        for i in len..size {
            rest[i - len] = wave[if i < write { i % len } else { (i + write + len - size) % len }];
        }

        // High strings are shorter and die away sooner. One round takes what the time to lose 60 dB says.
        let brief = math::exp2(-0.62 * (math::ln(hz / 196.0) / core::f32::consts::LN_2));
        let round = |seconds: f32| math::exp(-6.9078 / (hz * seconds));
        let (loss, high) = (round(self.long * brief), round((self.short * root(brief)).min(self.long * brief)));
        // The low-pass that takes `high / loss` from a partial at `HIGH`.
        let w = core::f32::consts::TAU * HIGH / self.rate;
        let l = (high / loss).min(0.999_99);
        let (a, b) = (1.0 - l * l, 1.0 - l * l * math::cos(w));
        let bridge = ((b - root(b * b - a * a)) / a).clamp(0.0, 0.97);
        // Its delay at the pitch of the string, sin/(1 - cos) of a small angle.
        let w = core::f32::consts::TAU * hz / self.rate;
        let tangent = bridge * math::sin(w) / (1.0 - bridge * math::cos(w));
        let late = tangent * (1.0 - tangent * tangent * (1.0 / 3.0 - tangent * tangent * 0.2)) / w;
        Position { write, loss, bridge, kept: wave[len - 1], late }
    }

    #[inline(always)]
    pub fn next(&self, s: &mut State, line: &mut [f32], at: &mut Position, play: &Play) -> f32 {
        let size = line.len();
        let past = |delay: usize| line[if at.write >= delay { at.write - delay } else { at.write + size - delay }];
        // The bridge answers late, which lengthens the period by as much.
        let period = (self.rate / play.hz - at.late).clamp(2.0 * MARGIN as f32, (size - MARGIN) as f32);
        let whole = period as usize;
        let t = period - whole as f32;
        // Cubic through four samples.
        let taps = [-t * (t - 1.0) * (t - 2.0) / 6.0, (t + 1.0) * (t - 1.0) * (t - 2.0) / 2.0, -(t + 1.0) * t * (t - 2.0) / 2.0, (t + 1.0) * t * (t - 1.0) / 6.0];
        let now = (0..4).fold(0.0, |sum, k| sum + taps[k] * past(whole - 1 + k));
        at.kept = now + (at.kept - now) * at.bridge;
        line[at.write] = at.kept * at.loss;
        at.write = if at.write + 1 == size { 0 } else { at.write + 1 };

        let [low, high, strings] = &mut s.banks[0];
        let wood = self.body.next(low, high, now);
        // Other strings, at the partials of this one but never quite in tune with them.
        let ring = if self.sympathetic > 0.0 {
            let hz = F32x4::splat(play.hz) * F32x4::new([1.0013, 1.9985, 2.9975, 4.004]);
            let width = F32x4::splat(1.0 / (120.0 + 900.0 * self.sympathetic));
            (strings.next(now, &Tuning::new(hz, width, self.rate)) * width).sum() * self.sympathetic * 1.1
        } else {
            0.0
        };
        now * (0.95 - 0.35 * self.body_mix) + wood * self.body_mix * 0.8 + ring
    }
}
