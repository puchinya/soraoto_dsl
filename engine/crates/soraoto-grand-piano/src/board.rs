//! What the strings make sound: the board through its bridge, and beside it the lengthwise motion of the strings and
//! the case, which only add to the output and take no energy.
use crate::{data::*, partials::splat, strings::FREE, GrandPiano, BOARD, SLOTS};
use core::f64::consts::PI;
use soraoto_dsp::{
    math64::{exp, ln, sin_cos_any, sqrt},
    simd::F32x4,
};

/// Four modes of the board: state, coefficients, strength in the zones of the bridge and at both sides.
#[derive(Copy, Clone)]
pub struct BoardModes {
    pub q: F32x4,
    pub v: F32x4,
    pub c1: F32x4,
    pub c2: F32x4,
    pub push: F32x4,
    pub zones: [F32x4; 3],
    pub out: [F32x4; 2],
}

/// Keys whose lengthwise motion is heard, from the lowest. Every third was measured.
pub const LENGTHWISE: usize = 61;

/// Stretching by the transverse motion drives a string lengthwise. The drive is the square of the force on the bridge,
/// which holds all sums and differences of partials; four resonances filter it.
#[derive(Copy, Clone)]
pub struct Lengthwise {
    g: F32x4,
    a: F32x4,
    gain: F32x4,
    state: [F32x4; 2],
    /// The slow part of the tension is not radiated.
    slow: f32,
    share: f32,
}

const CASE: usize = 96;
const LANDINGS: usize = SLOTS;

#[derive(Copy, Clone)]
struct CaseModes {
    re: F32x4,
    im: F32x4,
    turn: [F32x4; 2],
    out: [F32x4; 2],
}

/// The knock of a blow: the deceleration of the hammer, which stands for the reaction of action and key bed, rings many
/// fast-fading modes of case and plate. Some milliseconds later the key meets its bed: a few short, soft blows on the
/// same case. Below the treble the strings cover them.
pub struct Case {
    modes: [CaseModes; CASE / 4],
    /// Strength of the keys on their way and milliseconds since the strike.
    landings: [[f32; 2]; LANDINGS],
    last: usize,
    landing: bool,
    period: f32,
}

impl Case {
    pub fn init(&mut self, rate: f64) {
        for (b, m) in self.modes.iter_mut().enumerate() {
            let table = |f: &dyn Fn(usize) -> f64| F32x4::new(core::array::from_fn(|l| f(4 * b + l) as f32));
            let turn = |j: usize| (exp(-6.907755278982137 / (data().case_t60_s[j] * rate)), sin_cos_any(2.0 * PI * data().case_frequency_hz[j] / rate));
            m.turn = [table(&|j| turn(j).0 * turn(j).1 .1), table(&|j| turn(j).0 * turn(j).1 .0)];
            m.out = [0, 1].map(|side| table(&|j| data().case_output[j][side]));
        }
        self.period = 1000.0 / rate as f32;
    }

    pub fn land(&mut self, strength: f32) {
        self.last = (self.last + 1) % LANDINGS;
        self.landings[self.last] = [strength, 0.0];
        self.landing = true;
    }

    #[inline(always)]
    fn bed(&mut self) -> f32 {
        if !self.landing {
            return 0.0;
        }
        let (mut sum, width) = (0.0, data().bed_half_width_ms as f32);
        self.landing = false;
        for [strength, t] in self.landings.iter_mut().filter(|l| l[0] != 0.0) {
            *t += self.period;
            for p in 0..4 {
                let u = (*t - data().bed_time_ms[p] as f32) / width;
                if u > -1.0 && u < 1.0 {
                    let v = 1.0 - u * u;
                    sum += *strength * data().bed_force[p] as f32 * v * v;
                }
            }
            if *t > data().bed_time_ms[3] as f32 + width {
                *strength = 0.0;
            } else {
                self.landing = true;
            }
        }
        sum
    }

    #[inline(always)]
    pub fn next(&mut self, blow: f32) -> [f32; 2] {
        let blow = splat(blow + self.bed());
        let mut out = [splat(0.0); 2];
        for m in &mut self.modes {
            let re = m.turn[0] * m.re - m.turn[1] * m.im + blow;
            m.im = m.turn[1] * m.re + m.turn[0] * m.im;
            m.re = re;
            out = [out[0] + m.out[0] * re, out[1] + m.out[1] * re];
        }
        out.map(F32x4::sum)
    }

    pub fn silent(&self) -> bool {
        self.modes.iter().all(|m| (m.re * m.re + m.im * m.im).to_array().iter().all(|x| *x <= 1e-14))
    }

    pub fn silence(&mut self) {
        self.landings = [[0.0; 2]; LANDINGS];
        self.landing = false;
        self.modes.iter_mut().for_each(|m| (m.re, m.im) = (splat(0.0), splat(0.0)));
    }
}

impl GrandPiano {
    pub(crate) fn board_hz(&self, j: usize) -> f64 {
        data().board_frequency_hz[j] * (0.88 + 0.24 * self.settings.size)
    }

    pub(crate) fn init_lengthwise(&mut self) {
        for (key, m) in self.lengthwise.iter_mut().enumerate() {
            let (a, b, t) = rows(key, 21);
            m.share = (1.0 - exp(-2.0 * PI * data().longitudinal_frequency_hz[a][0] / self.rate)) as f32;
            let r = 1.0 / data().longitudinal_q;
            let tangent = |j: usize| {
                let hz = exp((1.0 - t) * ln(data().longitudinal_frequency_hz[a][j]) + t * ln(data().longitudinal_frequency_hz[b][j]));
                let (sin, cos) = sin_cos_any((PI * hz / self.rate).min(1.4));
                sin / cos
            };
            let table = |f: &dyn Fn(usize) -> f64| F32x4::new(core::array::from_fn(|j| f(j) as f32));
            m.g = table(&tangent);
            m.a = table(&|j| 1.0 / (1.0 + tangent(j) * (tangent(j) + r)));
            m.gain = table(&|j| r * db(data().longitudinal_gain_db[a][j] * (1.0 - t) + data().longitudinal_gain_db[b][j] * t));
        }
    }

    #[inline(always)]
    pub(crate) fn next_lengthwise(&mut self) -> f32 {
        let mut sum = splat(0.0);
        for (i, m) in self.lengthwise.iter_mut().enumerate() {
            let key = &self.keys[i];
            if !key.struck {
                continue;
            }
            // While the hammer touches the string, the contact holds the force.
            let force = if key.slot == FREE { self.force[i] } else { self.contacts[key.slot].bridge_force };
            let drive = force * force;
            m.slow += m.share * (drive - m.slow);
            let [s1, s2] = m.state;
            let band = m.a * (s1 + m.g * (splat(drive - m.slow) - s2));
            let low = s2 + m.g * band;
            m.state = [band + band - s1, low + low - s2];
            sum = sum + m.gain * band;
        }
        sum.sum()
    }

    pub(crate) fn silence_board(&mut self) {
        let zero = splat(0.0);
        self.board.iter_mut().for_each(|m| (m.q, m.v) = (zero, zero));
        self.lengthwise.iter_mut().for_each(|m| (m.state, m.slow) = ([zero; 2], 0.0));
        self.case.silence();
        (self.speed, self.place) = ([0.0; 3], [0.0; 3]);
    }

    fn lift_energy(&self) -> f64 {
        let mut sum = 0.0;
        for a in 0..3 {
            for b in 0..3 {
                sum += 0.5 * (self.lift[a][b] * self.place[a] * self.place[b]) as f64;
            }
        }
        sum
    }

    fn measure_zones(&mut self) {
        for z in 0..3 {
            let sum = |f: fn(&BoardModes) -> F32x4| self.board.iter().fold(splat(0.0), |s, m| s + m.zones[z] * f(m)).sum();
            (self.speed[z], self.place[z]) = (sum(|m| m.v), sum(|m| m.q));
        }
    }

    /// Changes the size of the board. The modes keep their energy; if that would lift the strings more, the board is
    /// scaled down.
    pub(crate) fn resize_board(&mut self, size: f64) {
        let before = self.lift_energy();
        self.settings.size = size;
        let (mut modal, step) = (0.0f64, 1.0 / self.rate);
        self.compliance = [[0.0; 3]; 3];
        for b in 0..BOARD / 4 {
            let old = self.board[b];
            let (q, v, c1, c2) = (old.q.to_array(), old.v.to_array(), old.c1.to_array(), old.c2.to_array());
            let mut new = [[0.0f32; 4]; 4];
            for l in 0..4 {
                let j = 4 * b + l;
                let w = 2.0 * PI * self.board_hz(j);
                let decay = 0.5 * w / data().board_q[j];
                let (sin, cos) = sin_cos_any(sqrt(w * w - decay * decay) * step);
                let r = exp(-decay * step);
                let (re, im) = (r * cos, r * sin);
                let d = (re + 1.0) * (re + 1.0) + im * im;
                let (sr, si) = (2.0 * (re * re + im * im - 1.0) / d, 4.0 * im / d);
                let k = sr * sr + si * si;
                let alpha = 2.0 - 2.0 * sr + 0.5 * k;
                let was = if c1[l] != 0.0 { 2.0 * c2[l] as f64 / c1[l] as f64 } else { k };
                let q = (q[l] as f64 * sqrt(was / k)) as f32;
                modal += 0.5 * ((v[l] * v[l]) as f64 + k * (q * q) as f64);
                let push = (step / alpha) as f32;
                [new[0][l], new[1][l], new[2][l], new[3][l]] = [q, (2.0 / alpha) as f32, (k / alpha) as f32, push];
                for a in 0..3 {
                    for z in 0..3 {
                        self.compliance[a][z] += push * data().board_zone_strength[j][a] as f32 * data().board_zone_strength[j][z] as f32;
                    }
                }
            }
            let [q, c1, c2, push] = new.map(F32x4::new);
            self.board[b] = BoardModes {
                q,
                v: old.v,
                c1,
                c2,
                push,
                zones: core::array::from_fn(|z| F32x4::new(core::array::from_fn(|l| data().board_zone_strength[4 * b + l][z] as f32))),
                out: core::array::from_fn(|side| F32x4::new(core::array::from_fn(|l| data().board_output[4 * b + l][side] as f32))),
            };
        }
        self.measure_zones();
        let after = self.lift_energy();
        if after > before {
            let g = splat(sqrt((modal + before) / (modal + after)) as f32);
            self.board.iter_mut().for_each(|m| (m.q, m.v) = (m.q * g, m.v * g));
            self.measure_zones();
        }
        self.matrix_dirty = true;
        self.tune_next = 0;
    }
}
