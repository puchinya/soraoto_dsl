/// Xorshift64* noise source. Deterministic for a given seed.
#[derive(Copy, Clone)]
pub struct Rng(u64);

impl Rng {
    pub const fn new(seed: u64) -> Self {
        Self(if seed == 0 { 0x9e37_79b9_7f4a_7c15 } else { seed })
    }

    #[inline]
    pub fn next_u32(&mut self) -> u32 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        (self.0.wrapping_mul(0x2545_f491_4f6c_dd1d) >> 32) as u32
    }

    /// Uniform in -1.0..1.0.
    #[inline]
    pub fn bipolar(&mut self) -> f32 {
        (self.next_u32() >> 8) as f32 * (1.0 / 8_388_608.0) - 1.0
    }
}

/// Linear congruential white noise in -1..1. Its upper 24 bits are the sample.
#[derive(Copy, Clone)]
pub struct Noise(pub u32);

impl Noise {
    #[inline(always)]
    pub fn next(&mut self) -> f32 {
        self.0 = self.0.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        ((self.0 >> 8) & 0xff_ffff) as f32 / 8_388_607.5 - 1.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn is_deterministic_and_centred() {
        let (mut a, mut b) = (Rng::new(7), Rng::new(7));
        let mut sum = 0.0;
        for _ in 0..100_000 {
            let v = a.bipolar();
            assert_eq!(v, b.bipolar());
            assert!((-1.0..1.0).contains(&v));
            sum += v;
        }
        assert!((sum / 100_000.0f32).abs() < 0.01);
    }
}
