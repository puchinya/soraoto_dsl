//! Wavetables: sixteen spectra between eight basic waves, each in seven versions with fewer and fewer partials.
use soraoto_dsp::{math::sine_turns_x4, simd::F32x4};
use soraoto_plugin_sdk::{Buffer, Config, Heap};

pub const FRAMES: usize = 16;
const BASIC: usize = 8;
const MIPS: usize = 7;
const SIZE: usize = 1024;
/// Neighbouring spectra take turns, so that a read finds its four samples together. The first pair comes again at the end,
/// so that interpolation needs no wrap.
const STRIDE: usize = 2 * (SIZE + 1);
const PAIRS: usize = FRAMES - 1;
/// Between the square and the thin pulse, among the basic waves, and how far from there the pulse width applies.
const PULSE: (f32, f32) = (3.5, 1.5);

pub struct Tables {
    samples: Buffer<f32>,
    /// Highest frequency for which 64 partials stay below the limit.
    full: f32,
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
        Self { base: (from * MIPS * STRIDE) as f32, part: F32x4::splat(p - from as f32), pulse: 1.0 - ((wave - PULSE.0).abs() / PULSE.1).clamp(0.0, 1.0) }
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
        4 => sine_turns_x4(F32x4::splat(0.19 * h)).to_array()[0] / h,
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

impl Tables {
    pub fn heap_bytes() -> usize {
        Heap::bytes::<f32>(PAIRS * MIPS * STRIDE)
    }

    pub fn new(config: &Config, heap: &mut Heap) -> Self {
        let mut samples = heap.take(PAIRS * MIPS * STRIDE);
        let mut wave = [F32x4::splat(0.0); SIZE / 4];
        for frame in 0..FRAMES {
            let p = frame as f32 * (BASIC - 1) as f32 / (FRAMES - 1) as f32;
            let (low, part) = (p as usize, p - p as usize as f32);
            let level = |n| {
                let (a, b) = (basic(low, n), basic((low + 1).min(BASIC - 1), n));
                a + (b - a) * part
            };
            wave.fill(F32x4::splat(0.0));
            // From the poorest version to the richest: each adds partials to the one before.
            for mip in (0..MIPS).rev() {
                let top = 64 >> mip;
                for n in if top == 1 { 1..=1 } else { top / 2 + 1..=top } {
                    let w = level(n);
                    if w != 0.0 {
                        for (i, x) in wave.iter_mut().enumerate() {
                            let at = F32x4::new([0.0, 1.0, 2.0, 3.0].map(|k| (4 * i) as f32 + k)) * F32x4::splat(1.0 / SIZE as f32);
                            *x = *x + F32x4::splat(w) * sine_turns_x4(at * F32x4::splat(n as f32));
                        }
                    }
                }
                let peak = wave.iter().fold(0.000_001, |m: f32, x| x.abs().to_array().iter().fold(m, |m, x| if *x > m { *x } else { m }));
                // The second of one pair and the first of the next.
                for (pair, side) in [(frame.wrapping_sub(1), 1), (frame, 0)].into_iter().filter(|(pair, _)| *pair < PAIRS) {
                    let table = &mut samples[(pair * MIPS + mip) * STRIDE..][..STRIDE];
                    for (i, x) in wave.iter().enumerate() {
                        for (k, x) in (*x * F32x4::splat(0.92 / peak)).to_array().into_iter().enumerate() {
                            table[2 * (4 * i + k) + side] = x;
                        }
                    }
                    table[2 * SIZE + side] = table[side];
                }
            }
        }
        Self { samples, full: config.sample_rate * 0.43 / 64.0 }
    }

    /// Four oscillators at the same position. `phase` is in 0..=1, `hz` chooses the version.
    #[inline(always)]
    pub fn read(&self, m: &Morph, phase: F32x4, hz: F32x4) -> F32x4 {
        let at = phase * F32x4::splat(SIZE as f32);
        // One version less for each doubling of the frequency.
        let mip = (hz / F32x4::splat(self.full)).ceil_log2().clamp(F32x4::splat(0.0), F32x4::splat((MIPS - 1) as f32));
        // Whole numbers below 2^24 are exact.
        let start = F32x4::splat(m.base) + mip * F32x4::splat(STRIDE as f32) + at.floor() * F32x4::splat(2.0);
        let [a0, b0, a1, b1] = F32x4::transpose(start.to_indices().map(|i| F32x4::load(&self.samples[i..])));
        let t = at - at.floor();
        let a = a0 + (a1 - a0) * t;
        a + (b0 + (b1 - b0) * t - a) * m.part
    }
}
