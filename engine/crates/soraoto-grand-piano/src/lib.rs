//! A concert grand: 88 keys, their 222 strings, a board that couples all of them, and hammers with a felt.
//!
//! The strings belong to the keys, not to notes. The caller says which keys are free of their dampers
//! ([`GrandPiano::hold`]) and strikes them ([`GrandPiano::strike`]). Equations and conventions are in the design document
//! of SuperSynth's grand piano. Nothing here allocates or knows about plugins.
#![cfg_attr(not(any(test, feature = "tune")), no_std)]
mod board;
mod data;
mod hammer;
mod output;
mod partials;
mod strings;

use board::{BoardModes, Case, Lengthwise, LENGTHWISE};
pub use data::{key_of, KEYS};
use data::{data, NOMINAL_STIFFNESS};
#[cfg(feature = "tune")]
pub use data::{tuned, Data, DATA, FIELDS};
use hammer::Contact;
use output::{Room, Upsampler};
use partials::{splat, Voicing};
use soraoto_dsp::{simd::F32x4, Zeroed};
use strings::{Group, Key, Strand, FREE, TUNE_STEPS};

/// Modes of the board.
const BOARD: usize = 24;
const STRANDS: usize = 222 + KEYS;
/// Groups of four modes: every partial below 20 kHz of strings without stiffness.
const GROUPS: usize = 6152;
/// Hammers that touch their strings at once.
const SLOTS: usize = 32;
/// Words of the table of one hammer: 200 groups stepped once a sample. Keys with more substeps have fewer groups.
const CONTACT_WORDS: usize = 200 * 14;
/// Highest frequency of a partial.
const HIGHEST_HZ: f64 = 20000.0;

/// How the instrument is built. The first four apply to a sounding key from its next strike.
#[derive(Copy, Clone, PartialEq)]
pub struct Settings {
    /// Additional loss of the strings.
    pub damping: f64,
    /// How freely strings that are not played resonate.
    pub sympathetic: f64,
    pub inharmonicity: f64,
    /// Detuning within the strings of a key.
    pub unison: f64,
    /// Size of the board.
    pub size: f64,
}

/// About 2 MB. Create it in zeroed memory, then call [`GrandPiano::init`].
pub struct GrandPiano {
    settings: Settings,
    /// Rate of the model, below 88.2 kHz, and how often the caller's rate is a double of it.
    rate: f64,
    doublings: usize,
    /// Computes every partial, however many there are.
    complete: bool,
    /// Highest partials: of all strings, and what the budget leaves to struck and to resonating ones.
    limit: f64,
    cut_struck: f64,
    cut_free: f64,

    voicing: Voicing,
    keys: [Key; KEYS],
    strands: [Strand; STRANDS],
    groups: [Group; GROUPS],
    /// For each key: force of its strings on the bridge, and that of its hammer.
    force: [f32; KEYS],
    blows: [f32; KEYS],
    zones: [[f32; KEYS]; 3],
    lift_k: [f32; KEYS],
    lift_m: [f32; KEYS],

    contacts: [Contact; SLOTS],
    tables: [F32x4; SLOTS * CONTACT_WORDS],
    order: u32,

    board: [BoardModes; BOARD / 4],
    lengthwise: [Lengthwise; LENGTHWISE],
    case: Case,
    /// Velocity and displacement of the bridge in its zones.
    speed: [f32; 3],
    place: [f32; 3],
    lift: [[f32; 3]; 3],
    compliance: [[f32; 3]; 3],
    response: [[f32; 3]; 3],
    impedance: [[f32; 3]; 3],

    /// Something moves.
    awake: bool,
    matrix_dirty: bool,
    /// Keys wait for new coefficients. 2: the budget as well.
    sweep: u8,
    tune_next: usize,
    clock: u32,
    tidy_key: usize,
    tidy_strand: usize,

    room: Room,
    upsampler: Upsampler,
}

// SAFETY: numbers, booleans and arrays of them.
unsafe impl Zeroed for GrandPiano {}

#[inline(always)]
fn dot(a: &[f32; 3], b: &[f32; 3]) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

impl GrandPiano {
    /// Builds and tunes the instrument for a caller at `rate`. It is silent afterwards. `complete` computes every partial
    /// and is meant for rendering without a deadline.
    pub fn init(&mut self, rate: f64, complete: bool) {
        // SAFETY: all-zero bytes are a value of this type.
        unsafe { core::ptr::write_bytes(self, 0, 1) };
        (self.rate, self.complete) = (rate, complete);
        while self.rate >= 88200.0 && self.doublings < output::STAGES - 2 {
            self.rate *= 0.5;
            self.doublings += 1;
        }
        self.limit = (0.45 * self.rate).min(HIGHEST_HZ);
        (self.cut_struck, self.cut_free) = (self.limit, self.limit);
        self.settings = Settings { damping: 0.0, sympathetic: 1.0, inharmonicity: NOMINAL_STIFFNESS, unison: 1.0, size: 0.72 };
        self.voicing.init();
        self.init_strings();
        for a in 0..3 {
            for b in 0..3 {
                self.lift[a][b] = self.keys.iter().fold(0.0, |s, k| s + k.lift() / self.rate as f32 * k.zones[a] * k.zones[b]);
            }
        }
        self.init_lengthwise();
        self.case.init(self.rate);
        self.room.init(self.rate);
        self.upsampler.init(self.rate);
        self.resize_board(self.settings.size);
        (0..KEYS).for_each(|i| self.rebuild(i, true));
        while self.tune_next < TUNE_STEPS {
            self.tune(self.tune_next % KEYS);
            self.tune_next += 1;
        }
        (0..KEYS).for_each(|i| self.rebuild(i, true));
        self.budget();
        self.solve_bridge();
        self.sweep = 0;
    }

    /// The caller asks for 2^`doublings` samples for each of its own.
    pub fn set_oversampling(&mut self, doublings: usize) {
        let stages = self.doublings + doublings;
        if self.upsampler.stages != stages {
            self.upsampler.reset(stages);
        }
    }

    pub fn set(&mut self, settings: Settings) {
        if settings.size != self.settings.size {
            self.resize_board(settings.size);
        }
        if settings == self.settings {
            return;
        }
        if settings.inharmonicity != self.settings.inharmonicity {
            self.tune_next = 0;
        }
        self.settings = settings;
        self.mark_all();
    }

    /// Stops everything at once.
    pub fn silence(&mut self) {
        if !self.awake && self.upsampler.silent() {
            return;
        }
        self.rest();
        self.blows = [0.0; KEYS];
        self.contacts.iter_mut().for_each(|c| c.on = false);
        self.still();
        self.sweep = 2;
        self.upsampler.reset(self.upsampler.stages);
    }

    fn still(&mut self) {
        let zero = splat(0.0);
        self.groups.iter_mut().for_each(|g| (g.q, g.e) = (zero, zero));
        self.force = [0.0; KEYS];
        self.silence_board();
        self.awake = false;
    }

    /// Nothing sounds and no work is left for the background.
    pub fn silent(&self) -> bool {
        !self.awake && self.sweep == 0 && self.tune_next >= TUNE_STEPS && self.upsampler.silent()
    }

    /// Force between the hammer and the strings of a key in newtons, 0 once the hammer has left.
    #[inline(always)]
    pub fn blow(&self, pitch: f32) -> f32 {
        self.blows[key_of(pitch)]
    }

    /// The next sample, left and right.
    #[inline(always)]
    pub fn next(&mut self) -> [f32; 2] {
        if self.upsampler.empty() {
            let mut out = self.step();
            if self.awake {
                out = self.room.next(out);
            } else {
                self.room.clear();
            }
            self.upsampler.push(out);
        }
        self.upsampler.pop()
    }

    /// One sample of the model.
    fn step(&mut self) -> [f32; 2] {
        self.background();
        if !self.awake {
            return [0.0; 2];
        }
        if self.matrix_dirty {
            self.solve_bridge();
        }
        let (mut hot, mut count) = ([0; SLOTS], 0);
        for (slot, _) in self.contacts.iter().enumerate().filter(|(_, c)| c.on) {
            hot[count] = slot;
            count += 1;
        }
        let hot = &hot[..count];

        // Forces on the bridge and its velocity if it did not answer.
        let (mut x, mut y) = ([splat(0.0); 3], [splat(0.0); 3]);
        let (place, speed) = (self.place.map(splat), self.speed.map(splat));
        for i in (0..KEYS).step_by(4) {
            let w: [F32x4; 3] = core::array::from_fn(|z| F32x4::load(&self.zones[z][i..]));
            let at = |v: &[F32x4; 3]| w[0] * v[0] + w[1] * v[1] + w[2] * v[2];
            let mass = F32x4::load(&self.lift_m[i..]);
            let force = F32x4::load(&self.force[i..]) - F32x4::load(&self.lift_k[i..]) * at(&place) + (mass + mass) * at(&speed);
            for z in 0..3 {
                x[z] = x[z] + w[z] * force;
            }
        }
        let mut free = [splat(0.0); BOARD / 4];
        for (free, m) in free.iter_mut().zip(&self.board) {
            *free = m.c1 * m.v - m.c2 * m.q;
            for z in 0..3 {
                y[z] = y[z] + m.zones[z] * *free;
            }
        }
        let (push, drift) = (x.map(F32x4::sum), y.map(F32x4::sum));

        // Strings at rest answer in proportion; hammers add their own force until bridge and hammers agree.
        let mut v = self.speed;
        let last = if hot.is_empty() { 1 } else { 6 };
        let mut round = 0;
        let force = loop {
            let mut force: [f32; 3] = core::array::from_fn(|a| push[a] - dot(&self.impedance[a], &v));
            for slot in hot {
                let zones = self.keys[self.contacts[*slot].key].zones;
                let f = self.contacts[*slot].solve(dot(&zones, &v), if round > 0 { 6 } else { 20 });
                for a in 0..3 {
                    force[a] += zones[a] * f;
                }
            }
            let off: [f32; 3] = core::array::from_fn(|a| drift[a] + dot(&self.compliance[a], &force) - v[a]);
            if round >= last || (round > 0 && off.iter().all(|x| x.abs() < 1e-7)) {
                break force;
            }
            for a in 0..3 {
                v[a] += dot(&self.response[a], &off);
            }
            round += 1;
        };

        let (mut leaving, mut blow) = (0u32, 0.0);
        for slot in hot {
            let key = self.contacts[*slot].key;
            if !self.commit(*slot, dot(&self.keys[key].zones, &v)) {
                leaving |= 1 << slot;
            }
            blow += self.blows[key] * self.contacts[*slot].knock;
        }
        for i in 0..KEYS {
            if self.keys[i].slot == FREE {
                let zones = [self.zones[0][i], self.zones[1][i], self.zones[2][i]];
                self.force[i] = self.advance(i, dot(&zones, &v));
            }
        }
        let (mut out, mut speed, mut place) = ([splat(0.0); 2], [splat(0.0); 3], [splat(0.0); 3]);
        for (free, m) in free.iter().zip(&mut self.board) {
            let middle = *free + m.push * (m.zones[0] * splat(force[0]) + m.zones[1] * splat(force[1]) + m.zones[2] * splat(force[2]));
            m.q = m.q + middle;
            m.v = middle + middle - m.v;
            for side in 0..2 {
                out[side] = out[side] + m.out[side] * m.v;
            }
            for z in 0..3 {
                speed[z] = speed[z] + m.zones[z] * m.v;
                place[z] = place[z] + m.zones[z] * m.q;
            }
        }
        (self.speed, self.place) = (speed.map(F32x4::sum), place.map(F32x4::sum));
        for slot in hot {
            if leaving >> slot & 1 != 0 {
                self.lift_hammer(*slot);
            }
        }
        let (board, along, case) = (out.map(F32x4::sum), self.next_lengthwise(), self.case.next(blow));
        let out: [f32; 2] = core::array::from_fn(|side| board[side] + along * data().longitudinal_pan[side] as f32 + case[side]);
        // Not a number, or far too loud: start again from silence.
        if !out.iter().all(|x| x.abs() < 1e6) {
            self.silence();
            return [0.0; 2];
        }
        if self.tidy() && count == 0 && self.at_rest() {
            self.still();
        }
        out
    }

    fn at_rest(&self) -> bool {
        self.board.iter().all(|m| m.v.to_array().iter().all(|v| v.abs() <= 1e-10)) && self.force.iter().all(|f| f.abs() <= 1e-7) && self.case.silent()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{alloc, boxed::Box, vec::Vec};

    const NOMINAL: Settings = Settings { damping: 0.0, sympathetic: 1.0, inharmonicity: NOMINAL_STIFFNESS, unison: 1.0, size: 0.72 };

    fn piano(rate: f64, complete: bool) -> Box<GrandPiano> {
        // SAFETY: the type is `Zeroed`, and the box owns memory of its layout.
        let mut p = unsafe { Box::from_raw(alloc::alloc_zeroed(alloc::Layout::new::<GrandPiano>()).cast::<GrandPiano>()) };
        p.init(rate, complete);
        p
    }
    fn bit(key: usize) -> u128 {
        1 << (key - 21)
    }
    /// Left and right with these keys down, told every 128 samples.
    fn run(p: &mut GrandPiano, seconds: f64, keys: u128) -> [Vec<f32>; 2] {
        let frames = (seconds * p.rate * (1 << p.upsampler.stages) as f64) as usize;
        let mut out = [Vec::new(), Vec::new()];
        for i in 0..frames {
            if i % 128 == 0 {
                p.hold(keys, keys, 128.0 / p.rate as f32);
            }
            let x = p.next();
            out.iter_mut().zip(x).for_each(|(o, x)| o.push(x));
        }
        out
    }
    fn peak(x: &[f32]) -> f32 {
        x.iter().fold(0.0, |m, x| m.max(x.abs()))
    }
    fn energy(p: &GrandPiano, key: usize) -> f32 {
        let k = &p.keys[key - 21];
        p.strands[k.first..k.first + k.strings].iter().flat_map(|s| &p.groups[s.first..][..s.live]).map(|g| (g.q * g.q + g.e * g.e).sum()).sum()
    }

    /// Every string finds room for its partials and every hammer for its table.
    #[test]
    fn all_keys_sound_at_all_rates() {
        for rate in [44100.0, 88000.0, 192000.0] {
            let mut p = piano(rate, true);
            p.set_oversampling(0);
            for key in 21..=108 {
                p.strike(key as f32, 1.0, 0.37);
                let x = run(&mut p, 0.01, bit(key));
                assert!(x.iter().all(|x| peak(x) > 0.01 && peak(x) < 4.0), "{key} at {rate}: {}", peak(&x[0]));
            }
            let all = (1 << KEYS) - 1;
            (21..=108).for_each(|key| p.strike(key as f32, 1.0, 0.37));
            assert!(p.contacts.iter().all(|c| c.on) && run(&mut p, 0.02, all).iter().all(|x| peak(x) < 20.0));
        }
    }

    /// Checks every third key. The tests share the keys, because they run side by side.
    fn in_tune(keys: std::ops::RangeInclusive<usize>) {
        let mut p = piano(48000.0, true);
        for key in keys.step_by(3) {
            p.silence();
            p.strike(key as f32, 0.6, 0.37);
            run(&mut p, 0.1, bit(key));
            let [x, _] = run(&mut p, 1.0, bit(key));
            let hz = data::hz(key as f64 - 69.0 + data::stretch(key - 21));
            let level = |cents: f64| {
                let w = std::f64::consts::TAU * hz * (cents / 1200.0).exp2() / 48000.0;
                let window = |i: usize| 1.0 - (std::f64::consts::TAU * i as f64 / x.len() as f64).cos();
                let part = |f: fn(f64) -> f64| x.iter().enumerate().map(|(i, x)| *x as f64 * window(i) * f(w * i as f64)).sum::<f64>();
                part(f64::sin).hypot(part(f64::cos))
            };
            // Peaks are wide where the fundamental is weak or fades fast.
            let limit = if key < 36 { 12 } else if key > 104 { 8 } else { 4 };
            let best: i32 = (-2 * limit..=2 * limit).max_by(|a, b| level(*a as f64).total_cmp(&level(*b as f64))).unwrap();
            assert!(best.abs() <= limit, "{key}: {best} cents");
        }
    }
    #[test]
    fn low_fundamentals_are_in_tune() {
        in_tune(21..=48);
    }
    #[test]
    fn middle_fundamentals_are_in_tune() {
        in_tune(51..=78);
    }
    #[test]
    fn high_fundamentals_are_in_tune() {
        in_tune(81..=108);
    }

    #[test]
    fn dampers_and_resonance() {
        let mut p = piano(48000.0, false);
        p.set(NOMINAL);
        p.strike(48.0, 0.8, 0.37);
        run(&mut p, 0.5, bit(48) | bit(60));
        let held = energy(&p, 48);
        assert!(energy(&p, 60) > 1e-9 && energy(&p, 60) < 0.1 * held);
        run(&mut p, 1.0, bit(60));
        assert!(energy(&p, 48) < 1e-3 * held, "{} {held}", energy(&p, 48));
        let mut dry = piano(48000.0, false);
        dry.set(Settings { sympathetic: 0.0, ..NOMINAL });
        run(&mut dry, 0.01, 0);
        dry.strike(48.0, 0.8, 0.37);
        run(&mut dry, 0.2, bit(48));
        assert!(energy(&dry, 60) == 0.0);
    }

    #[test]
    fn goes_to_rest_and_repeats() {
        let mut p = piano(48000.0, false);
        assert!(p.silent());
        p.strike(72.0, 0.7, 0.37);
        let first = run(&mut p, 0.3, bit(72));
        let seconds = (0..30).find(|_| {
            run(&mut p, 1.0, 0);
            p.silent()
        });
        assert!(seconds.is_some() && run(&mut p, 0.01, 0).iter().all(|x| peak(x) == 0.0));
        p.init(48000.0, false);
        p.strike(72.0, 0.7, 0.37);
        assert!(run(&mut p, 0.3, bit(72)) == first);
        p.silence();
        assert!(run(&mut p, 0.01, 0).iter().all(|x| peak(x) == 0.0));
    }

    /// While playing live the number of modes is limited, and settings may change at any time.
    #[test]
    fn stays_within_the_budget() {
        let mut p = piano(48000.0, false);
        let all = (1 << KEYS) - 1;
        for i in 0..88 {
            p.strike((21 + i * 37 % 88) as f32, 1.0, 0.8);
            p.set(Settings { size: 0.5 + (i % 5) as f64 * 0.1, inharmonicity: 0.05 + (i % 3) as f64 * 0.1, ..NOMINAL });
            assert!(run(&mut p, 0.02, all).iter().all(|x| peak(x) < 20.0));
        }
        run(&mut p, 0.2, all);
        let (modes, resonating) = p.modes_now();
        assert!(modes <= 11000 + 4 * 222 && resonating <= 4000, "{modes} {resonating}");
        assert!(p.sweep == 0 && p.tune_next >= TUNE_STEPS);
    }

    /// The sharpest corner of each millisecond.
    fn corners(x: &[f32]) -> Vec<f32> {
        let corner = |w: &[f32]| (w[0] + w[6] - 6.0 * (w[1] + w[5]) + 15.0 * (w[2] + w[4]) - 20.0 * w[3]) / 64.0;
        x.windows(7).map(corner).collect::<Vec<_>>().chunks(48).map(peak).collect()
    }
    /// The sharpest corner against those of the 10 ms before it. A click is far above 1.
    fn click(x: &[f32]) -> f32 {
        // Corners below -155 dB are rounding.
        corners(x).windows(11).map(|w| w[10] / peak(&w[..10]).max(1.6e-8)).fold(0.0, f32::max)
    }

    /// Strings lose modes when a note ends and when the budget is short.
    #[test]
    fn modes_go_without_a_click() {
        let mut p = piano(48000.0, false);
        p.set(NOMINAL);
        let all = (1 << KEYS) - 1;
        for i in 0..16 {
            p.strike((28 + 2 * i) as f32, 0.6, 0.37);
            run(&mut p, 0.05, all);
        }
        run(&mut p, 0.05, all);
        let [pedal, _] = run(&mut p, 1.2, all);
        assert!(p.cut_free < p.limit && click(&pedal) < 4.0, "{}", click(&pedal));
        // What fades out does not pile up.
        let moving: usize = p.strands.iter().map(|s| 4 * s.live).sum();
        assert!(moving < 11000 + 4 * 222, "{moving}");
        run(&mut p, 0.1, 0);
        let [end, _] = run(&mut p, 1.2, 0);
        assert!(click(&end) < 4.0, "{}", click(&end));
    }

    /// The pedal gives all strings their modes back while the bridge moves.
    #[test]
    fn modes_come_without_a_click() {
        for low in [24, 33] {
            let mut p = piano(48000.0, false);
            p.set(NOMINAL);
            // Low, soft notes have few high partials to hide a click.
            let keys = [low, low + 7, low + 12];
            keys.iter().for_each(|k| p.strike(*k as f32, 0.15, 0.0));
            run(&mut p, 0.45, keys.iter().fold(0, |all, k| all | bit(*k)));
            let [x, _] = run(&mut p, 0.1, (1 << KEYS) - 1);
            let level = 20.0 * peak(&corners(&x)).log10();
            assert!(level < -125.0, "{low}: {level} dB");
        }
    }
}
