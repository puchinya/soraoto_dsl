//! A state variable filter of 12 dB per octave for four channels, by the trapezoidal rule. It stays stable while it moves.
use crate::{math::tan_half_turns_x4, simd::F32x4};

/// Damping without a peak (Butterworth).
pub const FLAT: f32 = core::f32::consts::SQRT_2;

/// Coefficients of one frequency.
#[derive(Copy, Clone)]
pub struct Tuning {
    g: F32x4,
    k: F32x4,
    a: F32x4,
}

impl Tuning {
    pub fn new(frequency: f32, damping: f32, sample_rate: f32) -> Self {
        let v = F32x4::splat;
        let (g, k) = (tan_half_turns_x4(v((frequency / sample_rate).min(0.45))), v(damping));
        Self { g, k, a: v(1.0) / (v(1.0) + g * (g + k)) }
    }
}

#[derive(Copy, Clone)]
pub struct Svf([F32x4; 2]);

impl Default for Svf {
    fn default() -> Self {
        Self([F32x4::splat(0.0); 2])
    }
}

impl Svf {
    /// The low part, the band, and the high part. The band times the damping is the rest between the others and the input.
    #[inline(always)]
    pub fn run(&mut self, t: &Tuning, x: F32x4) -> [F32x4; 3] {
        let [s1, s2] = self.0;
        let band = (s1 + t.g * (x - s2)) * t.a;
        let low = s2 + t.g * band;
        self.0 = [band + band - s1, low + low - s2];
        [low, band, x - t.k * band - low]
    }

    pub fn peak(&self) -> f32 {
        self.0.iter().flat_map(|s| s.to_array()).fold(0.0, |m, x| if x.abs() > m { x.abs() } else { m })
    }
}
