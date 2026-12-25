//! From the board to the listener, and from the rate of the model to that of the caller.
use crate::partials::splat;
use core::f64::consts::PI;
use soraoto_dsp::{
    math64::{exp, sin_cos_any},
    simd::F32x4,
};

/// Two microphones. The board sounds nearly the same on both sides below 1 kHz, but the sound reaches them over
/// different paths. Two short all-pass paths add that part to one side and subtract it from the other: the energy of
/// every partial over both sides, and the mono sum, stay as they are apart from `MID`.
pub struct Room {
    low: f32,
    band: f32,
    share: [f32; 2],
    lines: [[f32; Self::SIZE]; 2],
    len: [usize; 2],
    at: usize,
}

impl Room {
    /// The longest path is 0.54 ms, below 60 kHz.
    const SIZE: usize = 32;
    const SIDE: f32 = 0.6;
    /// Taken from the middle so that the level stays the same.
    const MID: f32 = 0.16;
    const BAND_HZ: [f64; 2] = [200.0, 1200.0];
    const FEEDBACK: f32 = 0.5;
    /// Keeps the states out of the subnormal range.
    const FLOOR: f32 = 1e-20;

    pub fn init(&mut self, rate: f64) {
        self.share = Self::BAND_HZ.map(|hz| (1.0 - exp(-2.0 * PI * hz / rate)) as f32);
        self.len = [10.0, 26.0].map(|n| ((n / 48000.0 * rate + 0.5) as usize).clamp(1, Self::SIZE - 1));
        self.clear();
        self.at = 0;
    }
    pub fn clear(&mut self) {
        if self.low != 0.0 {
            (self.low, self.band, self.lines) = (0.0, 0.0, [[0.0; Self::SIZE]; 2]);
        }
    }

    #[inline(always)]
    pub fn next(&mut self, [l, r]: [f32; 2]) -> [f32; 2] {
        let (mid, side) = (0.5 * (l + r), 0.5 * (l - r));
        self.low += self.share[0] * (mid - self.low) + Self::FLOOR;
        self.band += self.share[1] * (mid - self.low - self.band);
        let mut y = self.band;
        for (line, len) in self.lines.iter_mut().zip(self.len) {
            let past = line[(self.at + Self::SIZE - len) % Self::SIZE];
            let x = y + Self::FEEDBACK * past + Self::FLOOR;
            y = past - Self::FEEDBACK * x;
            line[self.at] = x;
        }
        self.at = (self.at + 1) % Self::SIZE;
        let (mid, side) = (mid - Self::MID * self.band, side + Self::SIDE * y);
        [mid + side, mid - side]
    }
}

/// Most doublings of the rate: 48 kHz * 2^7 is more than any host uses.
pub const STAGES: usize = 7;
const RING: usize = 64;
const TAPS: [usize; 4] = [103, 63, 23, 15];

/// Interpolation by cascaded half-band filters.
pub struct Upsampler {
    taps: [[f32; 52]; 4],
    rings: [[F32x4; RING]; STAGES],
    at: [usize; STAGES],
    /// The first filter has to be steeper at 44.1 kHz.
    first: usize,
    pub stages: usize,
    out: [F32x4; 1 << STAGES],
    count: usize,
    read: usize,
    /// Zero samples in a row.
    quiet: u32,
}

impl Upsampler {
    /// Zeros after which every filter is empty.
    const EMPTY: u32 = 128;

    pub fn init(&mut self, rate: f64) {
        self.first = if rate < 46000.0 { 0 } else { 1 };
        // I0 of the Kaiser window.
        let bessel = |square: f64| {
            let (mut sum, mut term) = (1.0, 1.0);
            for i in 1..40 {
                term *= square / (i * i) as f64;
                sum += term;
            }
            sum
        };
        const BETA: f64 = 7.857;
        for (taps, n) in self.taps.iter_mut().zip(TAPS) {
            let centre = (n / 2) as f64;
            let mut exact = [0.0f64; 52];
            for (j, tap) in exact.iter_mut().enumerate().take(n.div_ceil(2)) {
                let d = 2.0 * j as f64 - centre;
                let r = d / (centre + 1.0);
                *tap = 2.0 * sin_cos_any(PI * d / 2.0).0 / (PI * d) * bessel(BETA * BETA / 4.0 * (1.0 - r * r)) / bessel(BETA * BETA / 4.0);
            }
            let sum: f64 = exact.iter().sum();
            *taps = exact.map(|x| x as f32 / sum as f32);
        }
        self.reset(0);
    }

    pub fn reset(&mut self, stages: usize) {
        self.rings = [[splat(0.0); RING]; STAGES];
        (self.at, self.stages, self.count, self.read, self.quiet) = ([0; STAGES], stages, 0, 0, u32::MAX);
    }
    pub fn empty(&self) -> bool {
        self.read == self.count
    }
    pub fn silent(&self) -> bool {
        self.quiet > Self::EMPTY
    }

    #[inline(always)]
    pub fn push(&mut self, [l, r]: [f32; 2]) {
        self.quiet = if l != 0.0 || r != 0.0 { 0 } else { self.quiet.saturating_add(1) };
        (self.count, self.read) = (1 << self.stages, 0);
        self.out[0] = F32x4::new([l, r, 0.0, 0.0]);
        if self.silent() {
            self.out[..self.count].fill(splat(0.0));
            return;
        }
        for stage in 0..self.stages {
            let filter = if stage == 0 { self.first } else { (stage + 1).min(3) };
            let taps = &self.taps[filter][..TAPS[filter].div_ceil(2)];
            let (ring, n) = (&mut self.rings[stage], 1 << stage);
            self.out.copy_within(..n, n);
            for i in 0..n {
                let at = (self.at[stage] + 1) % RING;
                self.at[stage] = at;
                ring[at] = self.out[n + i];
                let sum = taps.iter().enumerate().fold(splat(0.0), |s, (j, tap)| s + splat(*tap) * ring[(at + RING - j) % RING]);
                self.out[2 * i] = sum;
                self.out[2 * i + 1] = ring[(at + RING + 1 - taps.len() / 2) % RING];
            }
        }
    }

    #[inline(always)]
    pub fn pop(&mut self) -> [f32; 2] {
        let [l, r, ..] = self.out[self.read].to_array();
        self.read += 1;
        [l, r]
    }
}
