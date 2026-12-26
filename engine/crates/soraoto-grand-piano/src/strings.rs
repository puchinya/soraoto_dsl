//! The strings: 222 of them, and for each key one more record for their sideways motion.
//!
//! Units: velocities in m/s, displacements in (m/s) * samples. With kappa = 4 tan^2(pi f / rate), delta = loss per step,
//! alpha = 2 + delta + kappa / 2 and s = r kappa, a mode stores q = 2 s q', v = s v' and e = s (free midpoint velocity),
//! so that the free force of a string on the bridge is a plain sum.
use crate::{
    data::*,
    partials::{cos4, sin4, splat, Law, SIDE_GROUPS},
    GrandPiano, BOARD, GROUPS, SLOTS,
};
use core::f64::consts::PI;
use soraoto_dsp::{
    math64::{exp, floor, ln, sin_cos_any, sqrt},
    simd::F32x4,
};

/// Limits on the free modes while playing live: all of them, and those of strings that only resonate.
const MODE_LIMIT: usize = 11000;
const FREE_LIMIT: usize = 4000;
/// A cutoff above everything.
const FULL: f64 = 1e9;
/// Steps of the tuning: every key twice, since the keys see each other's compensation.
pub const TUNE_STEPS: usize = 2 * KEYS;
/// No hammer at the strings.
pub const FREE: usize = SLOTS;
/// Levels at which modes are taken for silent.
const INAUDIBLE: f32 = 1e-10;
/// The same for modes that are to go, since taking away louder ones is heard as a click. The second value applies relative
/// to all strings, whose sound hides them.
const GONE: [f32; 2] = [1e-16, 1e-12];
/// Seconds in which modes that are to go fade by 60 dB.
const LEAVE_S: f64 = 0.06;

/// Four modes: state and coefficients side by side, so that a string is one stream in memory. The velocity follows
/// from e = c1 v - c2 q. While a hammer touches the key, e holds the velocity itself. `h` is half the static response.
#[derive(Copy, Clone)]
pub struct Group {
    pub q: F32x4,
    pub e: F32x4,
    pub h: F32x4,
    pub c1: F32x4,
    pub c2: F32x4,
}

#[derive(Copy, Clone)]
pub struct Strand {
    pub first: usize,
    /// Groups that belong to it, partials below the limit of hearing, and groups in motion.
    capacity: usize,
    pub partials: usize,
    pub live: usize,
    /// Groups it should have. Those in motion above them are fading out.
    wanted: usize,
    /// Modal mass times the rate.
    pub mass: f32,
    detune: f64,
    hz: f64,
}

impl Strand {
    pub fn hz(&self) -> f64 {
        self.hz
    }
}

#[derive(Copy, Clone)]
pub struct Key {
    /// Its strings, followed by the record of the sideways motion, and the end of the records in motion.
    pub first: usize,
    pub strings: usize,
    end: usize,
    pub undamped: bool,
    pub struck: bool,
    /// It resonated without a hammer, and its damper is now silencing it.
    fading: bool,
    dirty: bool,
    /// Some of its modes are fading out to be removed.
    leaving: bool,
    /// How far its damper has settled, and when it last moved.
    ease: usize,
    since: u32,
    /// The hammer that touches it, or `FREE`.
    pub slot: usize,
    /// Partials above it have died away since the strike.
    cut: f64,
    /// Values a sounding key keeps from its strike.
    pitch: f64,
    unison: f64,
    inharmonicity: f64,
    /// Compensation of the board's pull in semitones, and the decay of the coupled fundamental.
    tune: f64,
    decay: f64,
    stiffness: f64,
    /// Share in the three zones of the bridge, and the static stiffness and mass of its strings there.
    pub zones: [f32; 3],
    lift_k: f32,
    lift_m: f32,
    slope: f32,
    /// Seconds since the released key could have been given up.
    idle: f32,
    damper_rate: f64,
    felt: f64,
    loss_square: f64,
}

impl Key {
    /// Static stiffness at the bridge.
    pub fn lift(&self) -> f32 {
        self.lift_k
    }
    fn stiffness(&self, key: usize) -> f64 {
        let (b, midi) = (&data().string_inharmonicity_law, (key + LOWEST) as f64);
        (exp(b[0] * midi + b[1]) + exp(b[2] * midi + b[3])) * self.inharmonicity / NOMINAL_STIFFNESS
    }
    /// The measured deviation from that law grows from 0 to this around partial 14.
    fn bend(&self, key: usize) -> f64 {
        5.776_226_5e-4 * (self.inharmonicity / NOMINAL_STIFFNESS).min(1.0) * between(&data().partial_bend_cents, key)
    }
    fn hz(&self, detune: f64) -> f64 {
        hz(self.pitch + stretch(key_of(self.pitch as f32)) + self.tune + self.unison * detune / 100.0 - 69.0)
    }
    fn cut(&self, struck: f64, free: f64) -> f64 {
        if self.struck { self.cut.min(struck) } else { free }
    }
    /// Has all its modes, not only those of a damped string at rest.
    fn full(&self) -> bool {
        self.undamped || self.struck || self.fading
    }
}

/// How many partials lie below a cutoff: f1^2 n^2 (1 + B n^2) = fc^2 (1 + B).
fn count(hz: f64, b: f64, cutoff: f64) -> usize {
    let c = cutoff / hz * (cutoff / hz) * (1.0 + b);
    let u = if b < 1e-12 { c } else { (sqrt(1.0 + 4.0 * b * c) - 1.0) / (2.0 * b) };
    (sqrt(u * (1.0 - 1e-9)) as usize).max((hz < cutoff) as usize)
}

/// Velocities of four modes. Only where c1 is not 0.
#[inline(always)]
fn velocity(g: &Group) -> F32x4 {
    (g.e + g.c2 * g.q) / g.c1
}
/// `x` in modes that exist, else 0. `c` is a coefficient that is positive for them.
#[inline(always)]
pub fn only(c: F32x4, x: F32x4) -> F32x4 {
    c.select_gt(splat(0.0), x, splat(0.0))
}

#[derive(Copy, Clone)]
struct Complex(f64, f64);
impl Complex {
    const ZERO: Self = Self(0.0, 0.0);
    fn add(self, o: Self) -> Self {
        Self(self.0 + o.0, self.1 + o.1)
    }
    fn mul(self, o: Self) -> Self {
        Self(self.0 * o.0 - self.1 * o.1, self.0 * o.1 + self.1 * o.0)
    }
    fn div(self, o: Self) -> Self {
        let d = o.size();
        Self((self.0 * o.0 + self.1 * o.1) / d, (self.1 * o.0 - self.0 * o.1) / d)
    }
    fn times(self, x: f64) -> Self {
        Self(self.0 * x, self.1 * x)
    }
    fn size(self) -> f64 {
        self.0 * self.0 + self.1 * self.1
    }
}

impl GrandPiano {
    pub(crate) fn init_strings(&mut self) {
        let (mut group, mut next) = (0, 0);
        for i in 0..KEYS {
            let midi = (i + LOWEST) as f64;
            let x = i as f64 / 87.0;
            let (low, high) = (1.0 - (2.0 * x).clamp(0.0, 1.0), (2.0 * x - 1.0).clamp(0.0, 1.0));
            let zones = [low as f32, 1.0 - low as f32 - high as f32, high as f32];
            let length = table_log(&data().string_length_key, &data().string_length_m, midi);
            let tension = table_log(&data().string_tension_key, &data().string_tension_n, midi);
            let strings = if i + LOWEST < 36 { 1 } else if i + LOWEST < 48 { 2 } else { 3 };
            let mut key = Key {
                first: next,
                strings,
                end: next,
                undamped: !has_damper(i),
                struck: false,
                fading: false,
                dirty: true,
                leaving: false,
                ease: 0,
                since: 0,
                slot: FREE,
                cut: FULL,
                pitch: midi,
                unison: self.settings.unison,
                inharmonicity: self.settings.inharmonicity,
                tune: 0.0,
                decay: 0.0,
                stiffness: 0.0,
                zones,
                lift_k: 0.0,
                lift_m: 0.0,
                slope: 0.0,
                idle: 0.0,
                damper_rate: if has_damper(i) { 6.907755 / table_log(&data().string_damper_key, &data().string_damper_t60_s, midi) } else { 0.0 },
                felt: table_log(&data().string_damper_key, &data().string_damper_felt_m, midi) / length,
                // The shortest strings have their own share of it.
                loss_square: data().string_loss_law[1] * table_log(&data().string_loss_key, &data().string_loss_scale, midi),
            };
            key.stiffness = key.stiffness(i);
            for l in 0..=strings {
                let side = l == strings;
                let detune = if side { between(&data().side_cents, i) } else if strings < 2 { 0.0 } else { data().string_unison_cents[unison_row(i)][l] };
                let f1 = key.hz(detune);
                let c = 2.0 * length * f1;
                let density = tension * (1.0 + key.stiffness) / (c * c);
                let modal = density * length / 2.0;
                let sum: f64 = (1..=count(f1, key.stiffness, self.limit)).rev().map(|n| 1.0 / (n * n) as f64).sum();
                // What the partials above the limit add to the mass at the bridge.
                let rest = (density * length / 3.0 - modal * 4.0 / (PI * PI) * sum).max(0.0);
                let edge = PI * self.limit / self.rate;
                let (sin, cos) = sin_cos_any(edge);
                let wanted = count(f1 * 0.97, 0.0, self.limit).div_ceil(4);
                let capacity = if side { wanted.min(SIDE_GROUPS) } else { wanted }.min(GROUPS - group);
                self.strands[next] = Strand { first: group, capacity, partials: 0, live: 0, wanted: 0, mass: (modal * self.rate) as f32, detune, hz: f1 };
                (group, next) = (group + capacity, next + 1);
                if !side {
                    key.lift_k += (tension / length / self.rate) as f32;
                    key.lift_m += (rest * edge * cos / sin * self.rate) as f32;
                }
            }
            self.keys[i] = key;
            for z in 0..3 {
                self.zones[z][i] = zones[z];
            }
            (self.lift_k[i], self.lift_m[i]) = (key.lift_k, key.lift_m);
        }
    }

    pub(crate) fn law(&self, i: usize, side: bool, hz: f64) -> Law {
        let (key, rate) = (&self.keys[i], self.rate);
        let stiffness = key.stiffness(i);
        let more = 1.0 + 4.0 * self.settings.damping;
        let quiet = 1.0 - self.settings.sympathetic;
        // A string that is not played resonates as long as the setting lets it.
        let muted = if key.struck { 0.0 } else { (2.0 / rate * 20.0 * quiet * quiet) as f32 };
        let damper = if key.undamped { 0.0 } else { data().string_damper_share[key.ease] * key.damper_rate };
        Law {
            first: (PI * hz / rate) as f32,
            stiffness: stiffness as f32,
            inverse: (1.0 / (1.0 + stiffness)) as f32,
            loss: [(2.0 * data().string_loss_law[0] * more / rate) as f32 + muted, (2.0 * key.loss_square * 4.0 * rate * rate * more / rate) as f32],
            damper: (2.0 * damper / rate) as f32,
            // No partial escapes the felt entirely.
            least: (2.0 * data().string_damper_least[key.ease] / rate) as f32,
            felt: key.felt as f32,
            bend: key.bend(i) as f32,
            key: i,
            side,
        }
    }

    /// Computes the coefficients of a key again. Every mode keeps its energy. Modes it should no longer have fade out first
    /// and are cleared once they are silent.
    pub(crate) fn rebuild(&mut self, i: usize, fresh: bool) {
        let key = &mut self.keys[i];
        key.dirty = false;
        if !key.struck {
            (key.unison, key.inharmonicity) = (self.settings.unison, self.settings.inharmonicity);
        }
        let key = *key;
        let (mut slope, mut force) = (0.0, 0.0);
        let leave = splat((2.0 * 6.907755 / LEAVE_S / self.rate) as f32);
        self.keys[i].leaving = false;
        // A mode that joins moves along with the bridge, as if it had always been there. At rest it would be plucked.
        let bridge = if fresh { 0.0 } else { self.bridge_at(i) };
        for l in key.first..=key.first + key.strings {
            let side = l == key.first + key.strings;
            let hz = key.hz(self.strands[l].detune);
            let law = self.law(i, side, hz);
            self.strands[l].hz = hz;
            let b = law.stiffness as f64;
            self.keys[i].stiffness = b;
            let raised = hz * (1.0 + law.bend.max(0.0) as f64);
            let all = count(raised, b, self.limit);
            let top = count(raised, b, key.cut(self.cut_struck, self.cut_free)).min(all);
            let all = all.min(4 * self.strands[l].capacity);
            // Sideways only the strings of played keys move.
            let live = if !key.struck && (side || self.settings.sympathetic <= 0.0) {
                0
            } else if key.full() {
                top.div_ceil(4)
            } else {
                1
            };
            let wanted = live.min(all.div_ceil(4));
            let live = if fresh { wanted } else { wanted.max(self.sounding(i, l, wanted)) };
            let strand = &mut self.strands[l];
            strand.wanted = wanted;
            self.keys[i].leaving |= live > wanted;
            let (mut sum, mut slopes) = (splat(0.0), splat(0.0));
            for (g, mode) in self.groups[strand.first..][..strand.capacity].iter_mut().enumerate() {
                if g >= live {
                    if g < strand.live || fresh {
                        *mode = Group { q: splat(0.0), e: splat(0.0), h: splat(0.0), c1: splat(0.0), c2: splat(0.0) };
                    }
                    continue;
                }
                let p = self.voicing.partials(g, &law);
                let limit = splat(all as f32);
                let on = |x: F32x4, other: F32x4| p.n.select_gt(limit, other, x);
                let zero = splat(0.0);
                let x = on(p.x, splat(0.1));
                let (sin, cos) = (sin4(x), cos4(x));
                let t = sin / cos;
                let kappa = splat(4.0) * t * t;
                let loss = if g < wanted { law.loss_of(&p) } else { law.loss_of(&p) + leave };
                let alpha = splat(2.0) + loss / (cos * cos) + kappa * splat(0.5);
                let r = p.port * splat(core::f32::consts::FRAC_2_PI) / p.n * x / sin;
                let z = r * kappa;
                let (mut q, mut v) = (zero, zero);
                if !fresh && g < strand.live {
                    // The old s and kappa follow from the coefficients: h = r^2 kappa.
                    let one = splat(1.0);
                    let old = mode.c1.select_gt(zero, splat(4.0) * mode.c2 / mode.c1, one);
                    let square = mode.c1.select_gt(zero, mode.h / old, one);
                    let m = z / (square.sqrt().copysign(p.port) * old);
                    v = on(only(mode.c1, velocity(mode) * m), zero);
                    q = on(only(mode.c1, mode.q * m * (old / kappa).sqrt()), zero);
                }
                let (c1, c2, h) = (on(splat(2.0) / alpha, zero), on(kappa * splat(0.5) / alpha, zero), on(z * r, zero));
                if !fresh {
                    v = mode.c1.select_gt(zero, v, h * splat(bridge));
                }
                let e = c1 * v - c2 * q;
                *mode = Group { q, e, h, c1, c2 };
                slopes = slopes + h - h * c2;
                sum = sum + q + e;
            }
            (strand.partials, strand.live) = (all, live);
            slope += strand.mass * 0.5 * slopes.sum();
            force += strand.mass * 0.5 * sum.sum();
        }
        let key = &mut self.keys[i];
        key.slope = slope;
        key.end = key.first + key.strings + (self.strands[key.first + key.strings].live > 0) as usize;
        self.force[i] = force;
        self.matrix_dirty = true;
    }

    /// Velocity of the bridge at a key.
    fn bridge_at(&self, i: usize) -> f32 {
        crate::dot(&self.keys[i].zones, &self.speed)
    }

    /// How many groups of a string reach to its last one that is not silent, or 0 if all from group `from` up are. A mode
    /// that only follows the bridge is silent.
    fn sounding(&self, i: usize, l: usize, from: usize) -> usize {
        let strand = &self.strands[l];
        let (weight, bridge) = (splat(strand.mass * strand.mass), splat(self.bridge_at(i)));
        let all = self.force.iter().fold(0.0, |sum, f| sum + f * f);
        let loud = |m: &Group| {
            let v = velocity(m) - m.h * bridge;
            (only(m.c1, v * v + m.q * m.q * m.c2) * weight).sum() > GONE[0] + GONE[1] * all
        };
        self.groups[strand.first..][..strand.live].iter().skip(from).rposition(loud).map_or(0, |g| from + g + 1)
    }

    /// Free modes with these cutoffs: all, and those of strings that only resonate.
    fn modes(&self, struck: f64, free: f64) -> (usize, usize) {
        let (mut all, mut resonating) = (0, 0);
        for key in &self.keys {
            if !key.full() {
                all += 4 * key.strings;
                continue;
            }
            if !key.struck && self.settings.sympathetic <= 0.0 {
                continue;
            }
            let modes = |l: usize| count(self.strands[l].hz, key.stiffness, key.cut(struck, free)).next_multiple_of(4);
            let n = (key.first..key.first + key.strings).map(modes).sum::<usize>();
            all += n;
            if !key.struck || key.cut < FULL {
                resonating += n;
            }
            if key.struck {
                let side = key.first + key.strings;
                all += modes(side).min(4 * self.strands[side].capacity);
            }
        }
        (all, resonating)
    }

    #[cfg(test)]
    pub(crate) fn modes_now(&self) -> (usize, usize) {
        self.modes(self.cut_struck, self.cut_free)
    }

    /// Keeps the number of free modes within the limits by lowering one cutoff. Offline there is no limit.
    pub(crate) fn budget(&mut self) {
        let limit = self.limit;
        let fits = |(all, resonating): (usize, usize)| self.complete || (all <= MODE_LIMIT && resonating <= FREE_LIMIT);
        let now = self.modes(self.cut_struck, self.cut_free);
        // The present cutoffs stay while they fit and are not much lower than necessary.
        let open = self.cut_struck == limit;
        if fits(now) && ((open && self.cut_free == limit) || now.0 > MODE_LIMIT - 600 || (open && now.1 > FREE_LIMIT - 400)) {
            return;
        }
        let (mut struck, mut free) = (limit, limit);
        if !fits(self.modes(struck, free)) {
            let halve = |steps: usize, fits: &dyn Fn(f64) -> bool| {
                (0..steps).fold((2000.0, limit), |(low, high), _| {
                    let middle = 0.5 * (low + high);
                    if fits(middle) { (middle, high) } else { (low, middle) }
                }).0
            };
            if self.modes(struck, 2000.0).0 <= MODE_LIMIT {
                free = halve(7, &|c| fits(self.modes(limit, c)));
            } else {
                free = 2000.0;
                struck = halve(6, &|c| self.modes(c, free).0 <= MODE_LIMIT);
            }
        }
        for key in &mut self.keys {
            key.dirty |= if key.struck { struck != self.cut_struck } else { key.full() && free != self.cut_free };
        }
        (self.cut_struck, self.cut_free) = (struck, free);
    }

    /// The response of the bridge to the strings: (I + T S)^-1 with S the impedance of the strings at the zones.
    pub(crate) fn solve_bridge(&mut self) {
        self.matrix_dirty = false;
        let (mut all, mut resting) = ([[0.0f64; 3]; 3], [[0.0f64; 3]; 3]);
        for key in &self.keys {
            let lift = 2.0 * key.lift_m as f64 + 0.5 * key.lift_k as f64;
            // Keys in contact answer in the solver of the hammers.
            let touched = key.slot != FREE;
            let own = if touched { -self.contacts[key.slot].bridge_slope as f64 } else { key.slope as f64 };
            for a in 0..3 {
                for b in 0..3 {
                    let w = key.zones[a] as f64 * key.zones[b] as f64;
                    all[a][b] += (lift + own) * w;
                    resting[a][b] += if touched { lift } else { lift + own } * w;
                }
            }
        }
        let mut m = [[0.0f64; 6]; 3];
        for a in 0..3 {
            for b in 0..3 {
                let one = (a == b) as u8 as f64;
                m[a][b + 3] = one;
                m[a][b] = one + (0..3).map(|c| self.compliance[a][c] as f64 * all[c][b]).sum::<f64>();
            }
        }
        for a in 0..3 {
            let d = 1.0 / m[a][a];
            m[a].iter_mut().for_each(|x| *x *= d);
            let pivot = m[a];
            for r in (0..3).filter(|r| *r != a) {
                let g = m[r][a];
                for c in 0..6 {
                    m[r][c] -= g * pivot[c];
                }
            }
        }
        for a in 0..3 {
            for b in 0..3 {
                self.response[a][b] = m[a][b + 3] as f32;
                self.impedance[a][b] = resting[a][b] as f32;
            }
        }
    }

    /// Finds the semitones that cancel the pull of the board on the coupled fundamental of a key.
    pub(crate) fn tune(&mut self, i: usize) {
        let key = self.keys[i];
        let w = 2.0 * PI * hz((i + LOWEST) as f64 - 69.0 + stretch(i));
        if w * 0.5 / PI >= self.limit {
            self.keys[i].tune = 0.0;
            return;
        }
        // The impedance of all strings at the pole of this key, in the zones of the bridge.
        let decay = key.decay;
        let mut z = [[Complex::ZERO; 3]; 3];
        for (n, other) in self.keys.iter().enumerate() {
            let mass = other.lift_m as f64 / self.rate;
            let spring = other.lift_k as f64 * self.rate / (w * w + decay * decay);
            let mut sum = Complex(-decay * (mass + spring), w * (mass - spring));
            // The free modes of the other, damped strings, and the higher partials of this key.
            let (b, bend) = (other.stiffness(n), other.bend(n));
            let damper = if n == i { 0.0 } else { other.damper_rate };
            for strand in &self.strands[other.first..other.first + other.strings] {
                let f1 = other.hz(strand.detune);
                let modal = strand.mass as f64 / self.rate;
                let last = if n == i || !has_damper(n) { 4 * strand.capacity } else { 4 };
                let mut voice = self.voicing.at(0, n);
                for q in 1..=last {
                    if q % 4 == 1 {
                        voice = self.voicing.at(q - 1, n);
                    }
                    if n == i && q == 1 {
                        continue;
                    }
                    let x = q as f64;
                    let wq = 2.0 * PI * f1 * x * sqrt((1.0 + b * x * x) / (1.0 + b)) * (1.0 + bend * x * x * x / (x * x * x + 2744.0));
                    if wq > 2.0 * PI * self.limit {
                        break;
                    }
                    let felt = if damper > 0.0 {
                        let width = PI * x * other.felt;
                        data().string_damper_least[0] + damper * (1.0 - sin_cos_any(2.0 * PI * x * data().string_damper_position).1 * sin_cos_any(width).0 / width)
                    } else {
                        0.0
                    };
                    let (port, loss) = (voice.0.to_array()[(q - 1) % 4] as f64, voice.1.to_array()[(q - 1) % 4] as f64);
                    let u = loss * (data().string_loss_law[0] + other.loss_square * wq * wq) + felt;
                    let r = 2.0 / (x * PI) * port;
                    let pole = Complex(wq * wq - w * w + decay * (decay - 2.0 * u), 2.0 * (u - decay) * w);
                    sum = sum.add(Complex(2.0 * u - decay, w).div(pole).times(r * r * wq * wq * modal));
                }
            }
            for a in 0..3 {
                for b in 0..3 {
                    z[a][b] = z[a][b].add(sum.times(other.zones[a] as f64 * other.zones[b] as f64));
                }
            }
        }
        // The board moves with V, where (I + Y Z) V = Y F.
        let mut y = [[Complex::ZERO; 3]; 3];
        for j in 0..BOARD {
            let wj = 2.0 * PI * self.board_hz(j);
            let width = wj / data().board_q[j];
            let pole = Complex(wj * wj - w * w + decay * (decay - width), w * (width - 2.0 * decay));
            let mode = Complex(-decay, w).div(pole);
            for a in 0..3 {
                for b in 0..3 {
                    y[a][b] = y[a][b].add(mode.times(data().board_zone_strength[j][a] as f32 as f64 * data().board_zone_strength[j][b] as f32 as f64));
                }
            }
        }
        let mut m = [[Complex::ZERO; 4]; 3];
        for a in 0..3 {
            for b in 0..3 {
                m[a][b] = (0..3).fold(Complex((a == b) as u8 as f64, 0.0), |s, c| s.add(y[a][c].mul(z[c][b])));
                m[a][3] = m[a][3].add(y[a][b].times(key.zones[b] as f64));
            }
        }
        for a in 0..3 {
            let pivot = (a..3).fold(a, |p, r| if m[r][a].size() > m[p][a].size() { r } else { p });
            m.swap(a, pivot);
            let row = m[a];
            for r in (0..3).filter(|r| *r != a) {
                let g = m[r][a].div(row[a]);
                for c in a..4 {
                    m[r][c] = m[r][c].add(g.mul(row[c]).times(-1.0));
                }
            }
        }
        let Complex(re, im) = (0..3).fold(Complex::ZERO, |s, a| s.add(m[a][3].div(m[a][a]).times(key.zones[a] as f64)));
        let (port, loss) = self.voicing.at(0, i);
        let (port, loss) = (port.to_array()[0] as f64, loss.to_array()[0] as f64);
        let u = loss * (data().string_loss_law[0] + key.loss_square * w * w);
        let k = key.lift_k as f64 * self.rate * port * port;
        let tune = 6.0 / core::f64::consts::LN_2 * ln(1.0 + (2.0 * k * (w * im + (decay - 2.0 * u) * re) + decay * (2.0 * u - decay)) / (w * w));
        let state = &mut self.keys[i];
        state.decay = u + k * (re + (2.0 * u - decay) / w * im);
        state.tune = tune;
        if (tune - key.tune).abs() > 1e-5 {
            state.dirty = true;
            self.sweep = self.sweep.max(1);
        }
    }

    /// One step of the strings of a free key while the bridge moves with `y`. Returns their force.
    #[inline(always)]
    pub(crate) fn advance(&mut self, i: usize, y: f32) -> f32 {
        #[inline(always)]
        fn step(m: &mut Group, y: F32x4) -> F32x4 {
            let t = m.h * y;
            let half = m.e + m.c2 * t;
            let v = half + half;
            let q = m.q + (v - (t + t));
            let e = m.c1 * v - m.e - m.c2 * (m.q + q);
            (m.q, m.e) = (q, e);
            q + e
        }
        let (key, y) = (&self.keys[i], splat(y));
        let mut force = splat(0.0);
        for strand in &self.strands[key.first..key.end] {
            let (mut a, mut b) = (splat(0.0), splat(0.0));
            let mut pairs = self.groups[strand.first..][..strand.live].chunks_exact_mut(2);
            for pair in &mut pairs {
                a = a + step(&mut pair[0], y);
                b = b + step(&mut pair[1], y);
            }
            for one in pairs.into_remainder() {
                a = a + step(one, y);
            }
            force = force + (a + b) * splat(strand.mass);
        }
        0.5 * force.sum()
    }

    /// The key gets new modes for a strike at `pitch`.
    pub(crate) fn strike_strings(&mut self, i: usize, pitch: f32) {
        let key = &mut self.keys[i];
        key.pitch = pitch as f64;
        (key.unison, key.inharmonicity) = (self.settings.unison, self.settings.inharmonicity);
        (key.struck, key.undamped, key.fading, key.cut, key.idle) = (true, true, false, FULL, 0.0);
        self.budget();
        self.rebuild(i, false);
    }

    /// Damper and ownership of a key; the coefficients follow in the background. A string that only resonated keeps its
    /// modes until its damper has silenced them; dropping them at once would be heard as a click.
    fn set_key(&mut self, i: usize, undamped: bool, struck: bool) {
        let undamped = undamped || !has_damper(i);
        let key = &mut self.keys[i];
        if key.undamped == undamped && key.struck == struck {
            return;
        }
        if key.undamped != undamped {
            (key.ease, key.since) = (0, self.clock);
        }
        key.fading = !undamped && !struck && key.undamped;
        (key.undamped, key.struck, key.dirty) = (undamped, struck, true);
        self.sweep = 2;
    }

    /// Tells which keys have no damper on them and which belong to a sounding note, one bit each. `seconds` have passed.
    /// A released key keeps its modes until its damper has silenced them.
    pub fn hold(&mut self, undamped: u128, owned: u128, seconds: f32) {
        const EARLIEST: f32 = 0.3;
        for i in 0..KEYS {
            let (up, own) = (undamped >> i & 1 != 0, owned >> i & 1 != 0);
            let mut struck = self.keys[i].struck;
            if struck && !own && self.keys[i].slot == FREE && (!up || !has_damper(i)) {
                self.keys[i].idle += seconds;
                if self.keys[i].idle > EARLIEST && self.silent_above(i, !self.keys[i].undamped as usize, 0.0) {
                    struck = false;
                }
            } else {
                self.keys[i].idle = 0.0;
            }
            self.set_key(i, up, struck);
        }
    }

    /// Whether the modes of a key from group `first` up, and above the cutoff `cut`, are inaudible. Sideways motion counts
    /// from its first group but may be 25 dB stronger: it ends at the level at which the vertical modes end.
    fn silent_above(&self, i: usize, first: usize, cut: f64) -> bool {
        let key = &self.keys[i];
        let mut sum = splat(0.0);
        for l in key.first..key.end {
            let (strand, side) = (&self.strands[l], l == key.first + key.strings);
            let from = if cut > 0.0 { count(strand.hz, key.stiffness, cut).div_ceil(4) } else { 0 };
            let from = if side { from } else { from.max(first) };
            let weight = strand.mass * strand.mass * if side && cut <= 0.0 { 0.003 } else { 1.0 };
            for m in self.groups[strand.first..][..strand.live].iter().skip(from) {
                let v = velocity(m);
                sum = sum + (only(m.c1, v * v) + m.q * m.q * m.c2) * splat(weight);
            }
        }
        sum.sum() < INAUDIBLE
    }

    /// A felt takes much from a large motion and little from a small one. The time since it fell stands for that: it brakes
    /// hard, then lets the rest fade slowly, and grips fully again once the string is at rest.
    fn ease(&mut self, i: usize) {
        let key = &mut self.keys[i];
        if key.undamped || key.since == 0 {
            return;
        }
        let t = self.clock.wrapping_sub(key.since) as f64 / self.rate;
        let ease = if t > 4.0 { 0 } else { data().string_damper_ease_s.iter().filter(|x| t > **x).count() };
        if t > 4.0 {
            key.since = 0;
        }
        if ease != key.ease {
            (key.ease, key.dirty) = (ease, true);
            self.sweep = 2;
        }
    }

    /// The work of one sample that is spread over time: tuning, dampers and new coefficients.
    #[inline(always)]
    pub(crate) fn background(&mut self) {
        self.clock = self.clock.wrapping_add(1);
        if self.tune_next < TUNE_STEPS && self.clock & 15 == 0 {
            self.tune(self.tune_next % KEYS);
            self.tune_next += 1;
        }
        if self.clock & 7 == 0 {
            self.ease((self.clock >> 3) as usize % KEYS);
        }
        if self.sweep == 2 {
            self.budget();
            self.sweep = 1;
        }
        if self.sweep != 0 && self.clock & 1 != 0 {
            if let Some(i) = self.keys.iter().position(|k| k.dirty && k.slot == FREE) {
                self.rebuild(i, false);
            } else if !self.keys.iter().any(|k| k.dirty) {
                self.budget();
                self.sweep = self.keys.iter().any(|k| k.dirty) as u8;
            }
        }
    }

    /// One string for each sample: removes states far below hearing before they become subnormal, and lets the string of
    /// a played key go on like a resonating one when its high partials have died away.
    pub(crate) fn tidy(&mut self) -> bool {
        let last = self.tidy_key + 1;
        if last < KEYS && self.keys[last].first <= self.tidy_strand {
            self.tidy_key = last;
        }
        let i = self.tidy_key;
        if self.keys[i].first == self.tidy_strand {
            self.trim(i);
        }
        if self.keys[i].slot == FREE {
            let strand = &self.strands[self.tidy_strand];
            for m in &mut self.groups[strand.first..][..strand.live] {
                let size = (m.e.abs() * splat(1e3)).max(m.q.abs());
                let kept = |x: F32x4| size.select_gt(splat(1e-15), x, splat(0.0));
                (m.q, m.e) = (kept(m.q), kept(m.e));
            }
        }
        self.tidy_strand += 1;
        let round = self.tidy_strand == self.strands.len();
        if round {
            (self.tidy_strand, self.tidy_key) = (0, 0);
        }
        round
    }

    fn trim(&mut self, i: usize) {
        let key = self.keys[i];
        if key.dirty {
            return;
        }
        if key.leaving && key.slot == FREE && (key.first..=key.first + key.strings).all(|l| self.sounding(i, l, self.strands[l].wanted) == 0) {
            self.keys[i].dirty = true;
            self.sweep = self.sweep.max(1);
        }
        if key.fading && self.silent_above(i, 1, 0.0) {
            (self.keys[i].fading, self.keys[i].dirty) = (false, true);
            self.sweep = 2;
        }
        if key.struck && key.slot == FREE && self.cut_free < 0.8 * key.cut(self.cut_struck, 0.0) && self.silent_above(i, 0, self.cut_free) {
            (self.keys[i].cut, self.keys[i].dirty) = (self.cut_free, true);
            self.sweep = 2;
        }
    }

    /// All strings at rest under their dampers.
    pub(crate) fn rest(&mut self) {
        for (i, key) in self.keys.iter_mut().enumerate() {
            (key.slot, key.struck, key.fading, key.ease, key.since, key.idle) = (FREE, false, false, 0, 0, 0.0);
            (key.undamped, key.dirty, key.cut, key.pitch) = (!has_damper(i), true, FULL, (i + LOWEST) as f64);
        }
        self.matrix_dirty = true;
    }

    pub(crate) fn mark_all(&mut self) {
        self.keys.iter_mut().for_each(|k| k.dirty = true);
        self.sweep = 2;
    }
}

/// Position within -1..=1 of `x` half turns.
pub fn wrap_half_turns(x: f64) -> f64 {
    x - 2.0 * floor(0.5 * x + 0.5)
}
