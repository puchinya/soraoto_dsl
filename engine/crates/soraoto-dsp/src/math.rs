//! Polynomial approximations. The scalar form is lane 0 of the vector form, so both agree exactly.
use crate::simd::F32x4;
use core::f32::consts::{FRAC_PI_2, LN_2, LOG2_E, PI, TAU};

#[inline(always)]
fn poly<const N: usize>(x: F32x4, c: [f32; N]) -> F32x4 {
    let mut acc = F32x4::splat(c[N - 1]);
    for k in c[..N - 1].iter().rev() {
        acc = acc * x + F32x4::splat(*k);
    }
    acc
}

/// 2^x, relative error below 1e-6. The input is limited to -126..=126.
#[inline]
pub fn exp2x4(x: F32x4) -> F32x4 {
    let x = x.clamp(F32x4::splat(-126.0), F32x4::splat(126.0));
    let k = x.floor();
    let p = poly(x - k, [1.0, 0.6931471229, 0.2402285635, 0.05548604578, 0.009678214788, 0.001241137972, 0.0002188922808]);
    p * k.exp2_integral()
}

/// sin(x), error below 2e-4 for |x| up to a few hundred turns.
#[inline]
pub fn sinx4(x: F32x4) -> F32x4 {
    let k = (x * F32x4::splat(1.0 / TAU)).nearest();
    let r = x - k * F32x4::splat(TAU);
    let folded = F32x4::splat(PI).copysign(r) - r;
    let r = r.abs().select_gt(F32x4::splat(FRAC_PI_2), folded, r);
    r * poly(r * r, [1.0, -0.166_666_67, 0.008_333_331, -0.000_198_409])
}

/// x^p for positive normal x and results of at least 2^-120, relative error about 2e-6 for |p log2 x| below 30.
#[inline(always)]
pub fn powx4(x: F32x4, p: f32) -> F32x4 {
    let one = F32x4::splat(1.0);
    let (m, e) = x.split();
    let t = (m - one) / (m + one);
    let log = t * poly(t * t, [2.885_39, 0.961_796_7, 0.577_078, 0.412_198_6, 0.320_598_9]);
    let y = (F32x4::splat(p) * (log + e)).clamp(F32x4::splat(-120.0), F32x4::splat(126.0));
    let n = y.nearest();
    poly(y - n, [1.0, 0.693_147_2, 0.240_226_5, 0.055_504_11, 0.009_618_129, 0.001_333_355_8, 1.540_353e-4]) * n.exp2_integral()
}

/// log2(x) for positive normal x, error below 1e-5.
#[inline(always)]
pub fn log2x4(x: F32x4) -> F32x4 {
    let one = F32x4::splat(1.0);
    let (m, e) = x.split();
    let t = (m - one) / (m + one);
    t * poly(t * t, [2.885_39, 0.961_796_7, 0.577_078, 0.412_198_6, 0.320_598_9]) + e
}

/// tan(pi x) for x in 0..0.49, relative error below 1e-3. The coefficient of a filter at x times the sample rate.
#[inline(always)]
pub fn tan_half_turns_x4(x: F32x4) -> F32x4 {
    let x = x * F32x4::splat(PI);
    sinx4(x) / sinx4(x + F32x4::splat(FRAC_PI_2))
}

#[inline]
pub fn exp2(x: f32) -> f32 {
    exp2x4(F32x4::splat(x)).to_array()[0]
}
#[inline]
pub fn exp(x: f32) -> f32 {
    exp2(x * LOG2_E)
}
#[inline]
pub fn sin(x: f32) -> f32 {
    sinx4(F32x4::splat(x)).to_array()[0]
}
#[inline]
pub fn cos(x: f32) -> f32 {
    sin(x + FRAC_PI_2)
}

/// Natural logarithm, error below 1e-5. Returns -87 for zero, negative and non-finite input.
#[inline]
pub fn ln(x: f32) -> f32 {
    if !(x.is_finite() && x >= f32::MIN_POSITIVE) {
        return -87.0;
    }
    let bits = x.to_bits();
    let mut e = ((bits >> 23) as i32 - 127) as f32;
    let mut m = f32::from_bits((bits & 0x007f_ffff) | (127 << 23));
    if m > core::f32::consts::SQRT_2 {
        m *= 0.5;
        e += 1.0;
    }
    let y = (m - 1.0) / (m + 1.0);
    let y2 = y * y;
    e * LN_2 + 2.0 * y * (1.0 + y2 * (1.0 / 3.0 + y2 * (0.2 + y2 * (1.0 / 7.0))))
}

/// x^e for x >= 0.
#[inline]
pub fn powf(x: f32, e: f32) -> f32 {
    if x <= 0.0 {
        0.0
    } else {
        exp(ln(x) * e)
    }
}

/// Parabolic approximation of `sin(2 pi p)`, error up to 0.0011, exact at the zeros and peaks. For LFOs and synthetic
/// partials. The product of turns and a frequency needs no wrapping before.
#[inline(always)]
pub fn sine_turns_x4(p: F32x4) -> F32x4 {
    let one = F32x4::splat(1.0);
    let x = (p - p.floor()) * F32x4::splat(2.0) - one;
    let y = F32x4::splat(4.0) * x * (one - x.abs());
    -(F32x4::splat(0.225) * (y * y.abs() - y) + y)
}

/// 2^x by a cubic, relative error up to 0.6%, exact at integers. The effects are tuned with it.
#[inline]
pub fn exp2_cubic(x: f32) -> f32 {
    let mut n = x as i32;
    if x < 0.0 && x != n as f32 {
        n -= 1;
    }
    let f = x - n as f32;
    let y = 1.0 + LN_2 * f + 0.240_226_51 * f * f + 0.055_504_11 * f * f * f;
    y * f32::from_bits(((n + 127) as u32) << 23)
}

/// `db_to_gain` with `exp2_cubic`.
#[inline]
pub fn db_to_gain_cubic(db: f32) -> f32 {
    exp2_cubic(db / 6.020_6)
}

#[inline]
pub fn db_to_gain(db: f32) -> f32 {
    exp2(db * (core::f32::consts::LOG2_10 / 20.0))
}

/// MIDI pitch to frequency, A4 = 69 = 440 Hz.
#[inline]
pub fn pitch_to_hz(pitch: f32) -> f32 {
    440.0 * exp2((pitch - 69.0) * (1.0 / 12.0))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn logarithm_and_tangent() {
        for i in 1..1000 {
            let (x, f) = (i as f32 * 0.037, i as f32 * 0.000_45);
            assert!((log2x4(F32x4::splat(x)).to_array()[0] - x.log2()).abs() < 1e-5, "{x}");
            let want = (std::f64::consts::PI * f as f64).tan() as f32;
            assert!((tan_half_turns_x4(F32x4::splat(f)).to_array()[0] / want - 1.0).abs() < 1e-3, "{f}");
        }
    }

    #[test]
    fn matches_std() {
        for i in -4000..=4000 {
            let x = i as f32 * 0.01;
            assert!((sin(x) - x.sin()).abs() < 2e-4, "sin {x}");
            assert!((cos(x) - x.cos()).abs() < 2e-4, "cos {x}");
            assert!((exp2(x) / x.exp2() - 1.0).abs() < 1e-6, "exp2 {x}");
        }
        for x in [1e-30f32, 0.001, 0.5, 1.0, 1.5, 440.0, 1e30] {
            assert!((ln(x) - x.ln()).abs() < 2e-5 * x.ln().abs().max(1.0), "ln {x}");
        }
        assert!((powf(0.25, 1.5) - 0.125).abs() < 1e-5);
        assert_eq!(powf(0.0, 2.0), 0.0);
        assert!((db_to_gain(-6.0) - 0.501_187).abs() < 1e-5);
        assert!((pitch_to_hz(60.0) - 261.625_58).abs() < 1e-3);
        assert_eq!(ln(0.0), -87.0);
        assert_eq!([-3.0, 0.0, 2.0].map(exp2_cubic), [0.125, 1.0, 4.0]);
        assert!((-400..400).all(|i| (exp2_cubic(i as f32 * 0.03) / (i as f32 * 0.03).exp2() - 1.0).abs() < 0.006));
    }

    #[test]
    fn powers_match_std() {
        for i in 1..400 {
            let x = i as f32 * 1e-5;
            for p in [1.6, 2.5, 3.2, 4.5] {
                let [y, ..] = powx4(F32x4::splat(x), p).to_array();
                assert!((y / x.powf(p) - 1.0).abs() < 6e-6, "{x}^{p}: {y}");
            }
        }
    }
}
