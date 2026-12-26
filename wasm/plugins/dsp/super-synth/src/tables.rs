//! Wavetables: sixteen spectra between eight basic waves, each in ten versions with fewer and fewer partials.
use soraoto_dsp::{math::sin, math64::sin_cos, simd::F32x4};
use soraoto_plugin_sdk::{Buffer, Config, Heap};

pub const FRAMES: usize = 16;
const BASIC: usize = 8;
const MIPS: usize = 10;
/// Partials of the richest version: enough for the lowest notes to reach the end of hearing.
const PARTIALS: usize = 512;
/// Neighbouring spectra take turns, so that a read finds its four samples together. The first pair comes again at the end,
/// so that interpolation needs no wrap.
const PAIRS: usize = FRAMES - 1;
/// Samples of a wave: eight for each period of its highest partial, and no fewer than 1024.
const fn size(mip: usize) -> usize {
    let size = 8 * PARTIALS >> mip;
    if size > 1024 { size } else { 1024 }
}
/// Where each version begins in the tables of a pair.
const STARTS: [usize; MIPS + 1] = {
    let mut starts = [0; MIPS + 1];
    let mut mip = 0;
    while mip < MIPS {
        starts[mip + 1] = starts[mip] + 2 * (size(mip) + 1);
        mip += 1;
    }
    starts
};
const PAIR: usize = STARTS[MIPS];
/// Between the square and the thin pulse, among the basic waves, and how far from there the pulse width applies.
const PULSE: (f32, f32) = (3.5, 1.5);

pub struct Tables {
    samples: Buffer<f32>,
    /// Highest frequency for which all partials stay below the limit.
    full: f32,
    /// Size and start of each version. A mask of the index replaces the check.
    sizes: [f32; 16],
    starts: [f32; 16],
}

/// Where a position between 0 and 1 falls between two spectra.
#[derive(Copy, Clone)]
pub struct Morph {
    /// Where the tables of the pair begin.
    base: f32,
    part: F32x4,
    /// How strongly the pulse width applies: only around the square and the thin pulse.
    pub pulse: f32,
}

impl Morph {
    #[inline(always)]
    pub fn new(position: f32) -> Self {
        let position = position.clamp(0.0, 1.0);
        let (p, wave) = (position * (FRAMES - 1) as f32, position * (BASIC - 1) as f32);
        let from = (p as usize).min(PAIRS - 1);
        Self { base: (from * PAIR) as f32, part: F32x4::splat(p - from as f32), pulse: 1.0 - ((wave - PULSE.0).abs() / PULSE.1).clamp(0.0, 1.0) }
    }
}

/// Level of partial `n` in a basic wave.
fn basic(wave: usize, n: usize) -> f32 {
    let h = n as f32;
    let odd = n % 2 == 1;
    match wave {
        0 => (n == 1) as u8 as f32,
        1 if !odd => 0.0,
        1 => (if n % 4 == 1 { 1.0 } else { -1.0 }) / (h * h),
        2 => 1.0 / h,
        3 => odd as u8 as f32 / h,
        4 => sin(core::f32::consts::TAU * 0.19 * h) / h,
        5 => (if (4..=7).contains(&n) { 1.0 } else if (11..=14).contains(&n) { 0.55 } else { 0.15 }) / h * 2.2,
        6 => match n {
            1 => 0.8,
            2 => -0.45,
            5 => 0.72,
            7 => -0.55,
            11 => 0.42,
            13 => -0.32,
            _ => 0.0,
        },
        _ => (if odd { 1.0 } else { -0.45 }) / (0.55 + 0.48 * h),
    }
}

/// Turns the levels of partials into one period of the wave that they make, in `re`. Both lists are as long as a power of
/// two. This is an inverse Fourier transform of sines.
fn wave(level: impl Fn(usize) -> f32, partials: usize, re: &mut [f32], im: &mut [f32]) {
    let n = re.len();
    let turn = n.trailing_zeros();
    re.fill(0.0);
    im.fill(0.0);
    let place = |i: usize| i.reverse_bits() >> (usize::BITS - turn);
    for k in 1..=partials {
        // The imaginary part of the sum of exp(i k x) is the wave of sines.
        re[place(k)] = level(k);
    }
    let mut half = 1;
    while half < n {
        for k in 0..half {
            let (s, c) = sin_cos(core::f64::consts::PI * k as f64 / half as f64);
            let (s, c) = (s as f32, c as f32);
            for a in (k..n).step_by(2 * half) {
                let b = a + half;
                let (x, y) = (re[b] * c - im[b] * s, re[b] * s + im[b] * c);
                (re[b], im[b]) = (re[a] - x, im[a] - y);
                (re[a], im[a]) = (re[a] + x, im[a] + y);
            }
        }
        half *= 2;
    }
    re.copy_from_slice(im);
}

impl Tables {
    pub const WORK: usize = (2 + BASIC) * size(0);

    pub fn heap_bytes() -> usize {
        Heap::bytes::<f32>(PAIRS * PAIR)
    }

    /// `work`: room for `WORK` samples while the tables are made.
    pub fn new(config: &Config, heap: &mut Heap, work: &mut [f32]) -> Self {
        let mut samples = heap.take(PAIRS * PAIR);
        let (work, basics) = work.split_at_mut(2 * size(0));
        let mut gains = [0.0; FRAMES];
        for mip in 0..MIPS {
            let size = size(mip);
            for (n, basic_wave) in basics.chunks_exact_mut(size).take(BASIC).enumerate() {
                let (re, im) = work[..2 * size].split_at_mut(size);
                wave(|k| basic(n, k), PARTIALS >> mip, re, im);
                basic_wave.copy_from_slice(re);
            }
            for frame in 0..FRAMES {
                let p = frame as f32 * (BASIC - 1) as f32 / (FRAMES - 1) as f32;
                let (low, part) = (p as usize, p - p as usize as f32);
                let high = (low + 1).min(BASIC - 1);
                let at = |i: usize| {
                    let (a, b) = (basics[low * size + i], basics[high * size + i]);
                    a + (b - a) * part
                };
                // All versions of a wave are equally loud, so that a glide does not step.
                if mip == 0 {
                    gains[frame] = 0.92 / (0..size).fold(0.000_001, |m: f32, i| m.max(at(i).abs()));
                }
                // The second of one pair and the first of the next.
                for (pair, side) in [(frame.wrapping_sub(1), 1), (frame, 0)].into_iter().filter(|(pair, _)| *pair < PAIRS) {
                    let table = &mut samples[pair * PAIR + STARTS[mip]..][..2 * (size + 1)];
                    for i in 0..=size {
                        table[2 * i + side] = at(i % size) * gains[frame];
                    }
                }
            }
        }
        let each = |f: fn(usize) -> usize| core::array::from_fn(|mip| f(mip.min(MIPS - 1)) as f32);
        Self { samples, full: config.sample_rate * 0.43 / PARTIALS as f32, sizes: each(size), starts: each(|mip| STARTS[mip]) }
    }

    /// Four oscillators at the same position. `phase` is in 0..=1, `hz` chooses the version.
    #[inline(always)]
    pub fn read(&self, m: &Morph, phase: F32x4, hz: F32x4) -> F32x4 {
        // One version less for each doubling of the frequency.
        let mip = (hz / F32x4::splat(self.full)).ceil_log2().clamp(F32x4::splat(0.0), F32x4::splat((MIPS - 1) as f32));
        let mips = mip.to_indices();
        let at = phase * F32x4::new(mips.map(|mip| self.sizes[mip & 15]));
        // Whole numbers below 2^24 are exact.
        let start = F32x4::splat(m.base) + F32x4::new(mips.map(|mip| self.starts[mip & 15])) + at.floor() * F32x4::splat(2.0);
        let [a0, b0, a1, b1] = F32x4::transpose(start.to_indices().map(|i| F32x4::load(&self.samples[i..])));
        let t = at - at.floor();
        let a = a0 + (a1 - a0) * t;
        a + (b0 + (b1 - b0) * t - a) * m.part
    }
}
