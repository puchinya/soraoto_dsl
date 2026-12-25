//! f64 functions for filter coefficients and slow envelopes, where f32 is too coarse. For setup, not for every sample.
use core::f64::consts::{FRAC_PI_2, FRAC_PI_4, LN_2, LOG2_10, PI};

/// sin and cos for 0 <= x <= pi.
pub fn sin_cos(x: f64) -> (f64, f64) {
    if x > 3.0 * FRAC_PI_4 {
        let (s, c) = small(PI - x);
        (s, -c)
    } else if x > FRAC_PI_4 {
        let (s, c) = small(x - FRAC_PI_2);
        (c, -s)
    } else {
        small(x)
    }
}

/// Taylor series for |x| <= pi/4.
fn small(x: f64) -> (f64, f64) {
    let (mut s, mut c, mut term) = (0.0, 0.0, 1.0);
    for n in 1..=10 {
        let k = 2.0 * n as f64;
        c += term;
        term *= x / (k - 1.0);
        s += term;
        term *= -x / k;
    }
    (s, c)
}

pub fn exp2(x: f64) -> f64 {
    let x = x.clamp(-1000.0, 1000.0);
    let n = (x + if x < 0.0 { -0.5 } else { 0.5 }) as i64;
    let y = (x - n as f64) * LN_2;
    let sum = (1..=14).rev().fold(1.0, |acc, k| 1.0 + acc * y / k as f64);
    sum * f64::from_bits(((n + 1023) as u64) << 52)
}

/// sin and cos for any x of moderate size.
pub fn sin_cos_any(x: f64) -> (f64, f64) {
    let n = floor(x / PI + 0.5);
    let (s, c) = small(x - n * PI);
    if n as i64 & 1 == 0 {
        (s, c)
    } else {
        (-s, -c)
    }
}

pub fn floor(x: f64) -> f64 {
    let t = x as i64 as f64;
    t - if t > x { 1.0 } else { 0.0 }
}

/// Natural logarithm of a positive normal number.
pub fn ln(x: f64) -> f64 {
    let bits = x.to_bits();
    // The mantissa within 1/sqrt(2)..sqrt(2).
    let e = (bits as i64 - 0x3fe6_a09e_667f_3bcd) >> 52;
    let m = f64::from_bits((bits as i64 - (e << 52)) as u64);
    let t = (m - 1.0) / (m + 1.0);
    let sum = (0..11).rev().fold(0.0, |s, k| s * t * t + 1.0 / (2 * k + 1) as f64);
    2.0 * t * sum + e as f64 * LN_2
}

pub fn exp(x: f64) -> f64 {
    exp2(x * core::f64::consts::LOG2_E)
}

/// Square root. 0 for numbers that are not positive.
pub fn sqrt(x: f64) -> f64 {
    if !(x > 0.0) {
        return 0.0;
    }
    let mut y = f64::from_bits((x.to_bits() >> 1) + (1023 << 51));
    for _ in 0..5 {
        y = 0.5 * (y + x / y);
    }
    y
}

pub fn pow10(x: f64) -> f64 {
    exp2(x * LOG2_10)
}

/// Factor of `y += (x - y) * factor` that covers 1 - 1/e of a step in `seconds`. 1 for no time.
pub fn one_pole(seconds: f64, sample_rate: f64) -> f64 {
    let samples = seconds * sample_rate;
    if samples < 1e-3 {
        return 1.0;
    }
    let x = 1.0 / samples;
    if x < 0.01 {
        x * (1.0 - x / 2.0 * (1.0 - x / 3.0 * (1.0 - x / 4.0 * (1.0 - x / 5.0))))
    } else {
        1.0 - exp2(-x / LN_2)
    }
}

/// Whole samples that cover `seconds`. A value that is a whole number apart from f32 rounding stays that number.
pub fn samples(seconds: f32, sample_rate: f32) -> usize {
    let x = seconds as f64 * sample_rate as f64 - 0.01;
    if x <= 0.0 {
        0
    } else {
        x as usize + 1
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_std() {
        for i in 0..=1000 {
            let x = i as f64 * PI / 1000.0;
            let (s, c) = sin_cos(x);
            assert!((s - x.sin()).abs() < 1e-15 && (c - x.cos()).abs() < 1e-15, "{x}");
            let y = i as f64 * 0.05 - 25.0;
            let (s, c) = sin_cos_any(y);
            assert!((s - y.sin()).abs() < 1e-13 && (c - y.cos()).abs() < 1e-13 && floor(y) == y.floor(), "{y}");
            let z = y.exp();
            assert!((ln(z) - y).abs() < 1e-14 * y.abs().max(1.0) && (exp(y) / z - 1.0).abs() < 1e-14 && (sqrt(z) / z.sqrt() - 1.0).abs() < 1e-15, "{y}");
            assert!((exp2(y) / y.exp2() - 1.0).abs() < 1e-15 && (pow10(y) / 10f64.powf(y) - 1.0).abs() < 1e-13, "{y}");
        }
        for t in [1e-5, 1e-3, 2e-3, 0.1, 10.0] {
            let want = -(-1.0 / (t * 48000.0f64)).exp_m1();
            assert!((one_pole(t, 48000.0) / want - 1.0).abs() < 1e-10, "{t}");
        }
        assert_eq!(one_pole(0.0, 48000.0), 1.0);
        assert_eq!([0.0, 0.001, 0.0015, 0.00101].map(|s| samples(s, 48000.0)), [0, 48, 72, 49]);
    }
}
