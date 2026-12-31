//! One hit: a skin whose pitch falls, a plate or bar of many partials, and noise in eight bands.
use soraoto_dsp::{math::{cos, exp, sin, sine_turns_x4}, rng::Noise, simd::F32x4, Zeroed};
use crate::resonator::{Bank, Tuning};

pub const BLOCK: usize = 64;
/// Groups of four partials.
const GROUPS: usize = 12;
/// Natural logarithm of 1000: a decay of 60 dB.
const T60: f32 = 6.907_755;

fn splat(x: f32) -> F32x4 {
    F32x4::splat(x)
}

/// Factor per sample of a decay by 60 dB in `seconds`.
fn fade(seconds: f32, rate: f32) -> f32 {
    exp(-T60 / (seconds.max(0.0005) * rate))
}

/// A partial that rings: its frequency, level, seconds for 60 dB, and place from -1 to 1.
pub type Partial = [f32; 4];
/// A band of noise: its middle, Q, level, and the seconds to rise and for 60 dB.
pub type Band = [f32; 5];

/// Four partials that turn and shrink.
#[derive(Copy, Clone)]
struct Ring {
    state: [F32x4; 2],
    turn: [F32x4; 2],
    sides: [F32x4; 2],
}

/// Four bands of noise with an envelope each, which rises while `rise` falls from 1.
#[derive(Copy, Clone)]
struct Hiss {
    bank: Bank,
    tuning: Tuning,
    level: F32x4,
    rise: F32x4,
    decay: F32x4,
    rising: F32x4,
    sides: [f32; 2],
}

/// Eight partials of a skin. All of them follow the pitch as it falls to its end in two steps, a fast and a slow one.
#[derive(Copy, Clone)]
struct Skin {
    phase: [F32x4; 2],
    step: [F32x4; 2],
    level: [F32x4; 2],
    decay: [F32x4; 2],
    bend: [f32; 2],
    unbend: [f32; 2],
}

#[derive(Copy, Clone)]
pub struct Voice {
    pub id: u64,
    pub key: u8,
    pub family: u8,
    /// Samples since the hit, and until the end. A voice that is over has none left.
    pub age: u32,
    pub left: u32,
    pub volume: f32,
    pub volume_of_kit: f32,
    rate: f32,
    sides: [f32; 2],
    drive: f32,
    rings: [Ring; GROUPS],
    partials: usize,
    skin: Skin,
    skinned: bool,
    hiss: [Hiss; 2],
    hisses: usize,
    /// More strokes of the noise: when, and how strong.
    again: [(u32, f32); 4],
    first: [F32x4; 2],
    noise: [Noise; 2],
    /// Falls after another hit has stopped this one.
    hold: f32,
    release: f32,
}

// SAFETY: numbers, and a `bool` that is false. The voice is over, as nothing is left of it.
unsafe impl Zeroed for Voice {}

impl Voice {
    pub fn idle() -> Self {
        let zero = splat(0.0);
        let ring = Ring { state: [zero; 2], turn: [zero; 2], sides: [zero; 2] };
        let hiss = Hiss { bank: Bank::silent(), tuning: Tuning::fixed([1000.0; 4], [1.0; 4], 48000.0), level: zero, rise: zero, decay: zero, rising: zero, sides: [0.0; 2] };
        let skin = Skin { phase: [zero; 2], step: [zero; 2], level: [zero; 2], decay: [zero; 2], bend: [0.0; 2], unbend: [0.0; 2] };
        Self {
            id: 0, key: 0, family: 0, age: 0, left: 0, volume: 0.0, volume_of_kit: 1.0, rate: 48000.0, sides: [1.0; 2], drive: 0.0, rings: [ring; GROUPS], partials: 0, skin, skinned: false,
            hiss: [hiss; 2], hisses: 0, again: [(0, 0.0); 4], first: [zero; 2], noise: [Noise(1), Noise(2)], hold: 1.0, release: 1.0,
        }
    }

    pub fn begin(&mut self, id: u64, key: u8, family: u8, volume: f32, seed: u32, rate: f32) {
        *self = Self { id, key, family, volume, rate, noise: [Noise(seed), Noise(seed ^ 0x5bd1_e995)], ..Self::idle() };
    }

    /// The loudest sound lasts longest in most drums, so 60 dB of the longest part are the end of the hit.
    pub fn lasts(&mut self, seconds: f32) {
        self.left = self.left.max((seconds * 1.1 * self.rate) as u32 + 1);
    }

    pub fn place(&mut self, pan: f32, drive: f32) {
        self.sides = [1.0 - pan, 1.0 + pan];
        self.drive = drive;
    }

    pub fn lean(&mut self, pan: f32) {
        self.sides = [self.sides[0] - pan, self.sides[1] + pan];
    }

    pub fn partial(&mut self, [hz, level, seconds, place]: Partial) {
        if self.partials == 4 * GROUPS || level == 0.0 || hz > self.rate * 0.45 {
            return;
        }
        let (group, lane) = (self.partials / 4, self.partials % 4);
        let angle = core::f32::consts::TAU * hz / self.rate;
        let shrink = fade(seconds, self.rate);
        let put = |x: &mut F32x4, v: f32| {
            let mut all = x.to_array();
            all[lane] = v;
            *x = F32x4::new(all);
        };
        let r = &mut self.rings[group];
        put(&mut r.state[0], level);
        put(&mut r.turn[0], cos(angle) * shrink);
        put(&mut r.turn[1], sin(angle) * shrink);
        put(&mut r.sides[0], 1.0 - place);
        put(&mut r.sides[1], 1.0 + place);
        self.partials += 1;
        self.lasts(seconds);
    }

    /// `parts`: frequency relative to `hz`, level and seconds. `bend`: how far above its end the pitch begins, and the
    /// seconds in which each of the two shares falls to a third.
    pub fn skin(&mut self, hz: f32, bend: [[f32; 2]; 2], parts: [[f32; 3]; 8]) {
        let half = |i: usize, f: &dyn Fn([f32; 3]) -> f32| F32x4::new([0, 1, 2, 3].map(|k| f(parts[4 * i + k])));
        let rate = self.rate;
        self.skin = Skin {
            phase: [splat(0.0); 2],
            step: [0, 1].map(|i| half(i, &|p| hz * p[0] / rate)),
            level: [0, 1].map(|i| half(i, &|p| p[1])),
            decay: [0, 1].map(|i| half(i, &|p| fade(p[2], rate))),
            bend: bend.map(|b| b[0]),
            unbend: bend.map(|b| exp(-1.0 / (b[1] * rate))),
        };
        self.skinned = true;
        let longest = parts.iter().filter(|p| p[1] != 0.0).fold(0.0, |m: f32, p| m.max(p[2]));
        self.lasts(longest);
    }

    pub fn hiss(&mut self, bands: [Band; 4], place: f32) {
        let all = |f: &dyn Fn(Band) -> f32| F32x4::new(bands.map(f));
        let rate = self.rate;
        let level = all(&|b| if b[0] > rate * 0.43 { 0.0 } else { b[2] / b[1] });
        self.first[self.hisses] = level;
        self.hiss[self.hisses] = Hiss {
            bank: Bank::silent(),
            tuning: Tuning::fixed(bands.map(|b| b[0]), bands.map(|b| b[1]), rate),
            level,
            rise: splat(1.0),
            rising: all(&|b| fade(b[3] * 3.0, rate)),
            decay: all(&|b| fade(b[4], rate)),
            sides: [1.0 - place, 1.0 + place],
        };
        self.hisses += 1;
        self.lasts(bands.iter().fold(0.0, |m: f32, b| m.max(b[3] + b[4])));
    }

    /// Strikes the noise again after the given seconds.
    pub fn again(&mut self, strokes: [(f32, f32); 4]) {
        self.again = strokes.map(|(t, level)| ((t * self.rate) as u32, level));
        let last = self.again.iter().fold(0, |m, s| m.max(s.0));
        self.left += last;
    }

    /// Another hit damps this one.
    pub fn choke(&mut self, seconds: f32) {
        self.release = fade(seconds, self.rate);
        self.left = self.left.min((seconds * 1.1 * self.rate) as u32);
    }

    /// Adds up to `BLOCK` samples.
    #[inline(always)]
    pub fn add(&mut self, out: [&mut [f32]; 2], gain: f32) {
        let frames = out[0].len().min(self.left as usize);
        let mut own = [[0.0f32; BLOCK]; 2];
        for r in &mut self.rings[..self.partials.div_ceil(4)] {
            if r.state[0].is_zero() && r.state[1].is_zero() {
                continue;
            }
            let ([mut x, mut y], [c, s]) = (r.state, r.turn);
            for i in 0..frames {
                (x, y) = (x * c - y * s, x * s + y * c);
                own[0][i] += (y * r.sides[0]).sum();
                own[1][i] += (y * r.sides[1]).sum();
            }
            // Zero, before the numbers get so small that they are slow.
            let quiet = splat(1e-9);
            r.state = if ((x.abs() + y.abs()).max(quiet) - quiet).is_zero() { [splat(0.0); 2] } else { [x, y] };
        }
        if self.skinned {
            let k = &mut self.skin;
            for i in 0..frames {
                let pitch = splat(1.0 + k.bend[0] + k.bend[1]);
                let mut x = splat(0.0);
                for h in 0..2 {
                    let phase = k.phase[h] + k.step[h] * pitch;
                    k.phase[h] = phase - phase.floor();
                    x = x + sine_turns_x4(k.phase[h]) * k.level[h];
                    k.level[h] = k.level[h] * k.decay[h];
                }
                k.bend = [k.bend[0] * k.unbend[0], k.bend[1] * k.unbend[1]];
                let x = x.sum();
                own[0][i] += x;
                own[1][i] += x;
            }
        }
        for (n, h) in self.hiss[..self.hisses].iter_mut().enumerate() {
            let struck = self.again.iter().any(|s| s.0 > 0 && (self.age..self.age + frames as u32).contains(&s.0));
            for i in 0..frames {
                if struck {
                    for (_, level) in self.again.iter().filter(|s| s.0 == self.age + i as u32) {
                        h.level = self.first[n] * splat(*level);
                        h.rise = splat(1.0);
                    }
                }
                let x = h.bank.next(self.noise[n].next(), &h.tuning) * h.level * (splat(1.0) - h.rise);
                h.level = h.level * h.decay;
                h.rise = h.rise * h.rising;
                let x = x.sum();
                own[0][i] += x * h.sides[0];
                own[1][i] += x * h.sides[1];
            }
            (h.level, h.rise) = (h.level.max(splat(1e-12)), h.rise.max(splat(1e-12)));
        }
        // The last 5 ms fade, as the end of a hit comes before its silence.
        let last = 0.005 * self.rate;
        for i in 0..frames {
            let end = ((self.left as usize - i) as f32 / last).min(1.0) * self.hold * gain * self.volume * self.volume_of_kit;
            self.hold *= self.release;
            for side in 0..2 {
                // Preamplifier: strong parts get denser, and not only louder.
                let x = own[side][i] * self.sides[side];
                out[side][i] += x * (1.0 + self.drive) / (1.0 + self.drive * x.abs()) * end;
            }
        }
        self.age += frames as u32;
        self.left -= frames as u32;
    }
}
