//! `F32x4`: `v128` on wasm32, a plain array elsewhere.
use core::ops::{Add, Div, Mul, Neg, Sub};

#[cfg(target_arch = "wasm32")]
mod imp {
    use core::arch::wasm32::*;

    #[derive(Copy, Clone)]
    pub struct F32x4(pub v128);

    impl F32x4 {
        #[inline(always)]
        pub fn splat(v: f32) -> Self {
            Self(f32x4_splat(v))
        }
        #[inline(always)]
        pub fn new(v: [f32; 4]) -> Self {
            Self(f32x4(v[0], v[1], v[2], v[3]))
        }
        #[inline(always)]
        pub fn to_array(self) -> [f32; 4] {
            [f32x4_extract_lane::<0>(self.0), f32x4_extract_lane::<1>(self.0), f32x4_extract_lane::<2>(self.0), f32x4_extract_lane::<3>(self.0)]
        }
        #[inline(always)]
        pub fn load(s: &[f32]) -> Self {
            let s = &s[..4];
            // SAFETY: four elements are in bounds and wasm loads need no alignment.
            Self(unsafe { v128_load(s.as_ptr().cast()) })
        }
        #[inline(always)]
        pub fn store(self, s: &mut [f32]) {
            let s = &mut s[..4];
            // SAFETY: as in `load`.
            unsafe { v128_store(s.as_mut_ptr().cast(), self.0) }
        }
        #[inline(always)]
        pub(super) fn add(self, o: Self) -> Self {
            Self(f32x4_add(self.0, o.0))
        }
        #[inline(always)]
        pub(super) fn sub(self, o: Self) -> Self {
            Self(f32x4_sub(self.0, o.0))
        }
        #[inline(always)]
        pub(super) fn mul(self, o: Self) -> Self {
            Self(f32x4_mul(self.0, o.0))
        }
        #[inline(always)]
        pub(super) fn div(self, o: Self) -> Self {
            Self(f32x4_div(self.0, o.0))
        }
        #[inline(always)]
        pub fn abs(self) -> Self {
            Self(f32x4_abs(self.0))
        }
        #[inline(always)]
        pub fn floor(self) -> Self {
            Self(f32x4_floor(self.0))
        }
        /// Rounds to nearest, ties to even.
        #[inline(always)]
        pub fn nearest(self) -> Self {
            Self(f32x4_nearest(self.0))
        }
        /// `if o < self { o } else { self }` in each lane.
        #[inline(always)]
        pub fn min(self, o: Self) -> Self {
            Self(f32x4_pmin(self.0, o.0))
        }
        /// `if self < o { o } else { self }` in each lane.
        #[inline(always)]
        pub fn max(self, o: Self) -> Self {
            Self(f32x4_pmax(self.0, o.0))
        }
        /// `a` where `self > limit`, otherwise `b`.
        #[inline(always)]
        pub fn select_gt(self, limit: Self, a: Self, b: Self) -> Self {
            Self(v128_bitselect(a.0, b.0, f32x4_gt(self.0, limit.0)))
        }
        /// Magnitude of `self` with the sign of `sign`.
        #[inline(always)]
        pub fn copysign(self, sign: Self) -> Self {
            Self(v128_bitselect(sign.0, self.0, i32x4_splat(i32::MIN)))
        }
        /// 2^self for integral lanes within the normal exponent range.
        #[inline(always)]
        pub fn exp2_integral(self) -> Self {
            Self(i32x4_shl(i32x4_add(i32x4_trunc_sat_f32x4(self.0), i32x4_splat(127)), 23))
        }
        /// `ceil(log2(self))` for positive normal lanes.
        #[inline(always)]
        pub fn ceil_log2(self) -> Self {
            Self(f32x4_convert_i32x4(i32x4_sub(i32x4_shr(i32x4_add(self.0, i32x4_splat(0x7f_ffff)), 23), i32x4_splat(127))))
        }
        /// Square root of lanes that are not negative.
        #[inline(always)]
        pub fn sqrt(self) -> Self {
            Self(f32x4_sqrt(self.0))
        }
        /// Mantissa within 1/sqrt(2)..sqrt(2) and exponent of positive normal lanes.
        #[inline(always)]
        pub fn split(self) -> (Self, Self) {
            let e = i32x4_shr(i32x4_sub(self.0, i32x4_splat(0x3f35_04f3)), 23);
            (Self(i32x4_sub(self.0, i32x4_shl(e, 23))), Self(f32x4_convert_i32x4(e)))
        }
        /// The lanes as indices. Negative ones become 0.
        #[inline(always)]
        pub fn to_indices(self) -> [usize; 4] {
            let i = u32x4_trunc_sat_f32x4(self.0);
            [u32x4_extract_lane::<0>(i), u32x4_extract_lane::<1>(i), u32x4_extract_lane::<2>(i), u32x4_extract_lane::<3>(i)].map(|i| i as usize)
        }
        /// Rows to columns.
        #[inline(always)]
        pub fn transpose([a, b, c, d]: [Self; 4]) -> [Self; 4] {
            let (ab, cd) = (i32x4_shuffle::<0, 4, 1, 5>(a.0, b.0), i32x4_shuffle::<0, 4, 1, 5>(c.0, d.0));
            let (ef, gh) = (i32x4_shuffle::<2, 6, 3, 7>(a.0, b.0), i32x4_shuffle::<2, 6, 3, 7>(c.0, d.0));
            [i64x2_shuffle::<0, 2>(ab, cd), i64x2_shuffle::<1, 3>(ab, cd), i64x2_shuffle::<0, 2>(ef, gh), i64x2_shuffle::<1, 3>(ef, gh)].map(Self)
        }
        #[inline(always)]
        pub fn is_zero(self) -> bool {
            !v128_any_true(v128_and(self.0, i32x4_splat(i32::MAX)))
        }
    }
}

#[cfg(not(target_arch = "wasm32"))]
mod imp {
    #[derive(Copy, Clone)]
    pub struct F32x4(pub [f32; 4]);

    impl F32x4 {
        fn zip(self, o: Self, f: impl Fn(f32, f32) -> f32) -> Self {
            Self(core::array::from_fn(|i| f(self.0[i], o.0[i])))
        }
        pub fn splat(v: f32) -> Self {
            Self([v; 4])
        }
        pub fn new(v: [f32; 4]) -> Self {
            Self(v)
        }
        pub fn to_array(self) -> [f32; 4] {
            self.0
        }
        pub fn load(s: &[f32]) -> Self {
            Self([s[0], s[1], s[2], s[3]])
        }
        pub fn store(self, s: &mut [f32]) {
            s[..4].copy_from_slice(&self.0);
        }
        pub(super) fn add(self, o: Self) -> Self {
            self.zip(o, |a, b| a + b)
        }
        pub(super) fn sub(self, o: Self) -> Self {
            self.zip(o, |a, b| a - b)
        }
        pub(super) fn mul(self, o: Self) -> Self {
            self.zip(o, |a, b| a * b)
        }
        pub(super) fn div(self, o: Self) -> Self {
            self.zip(o, |a, b| a / b)
        }
        pub fn abs(self) -> Self {
            Self(self.0.map(|v| f32::from_bits(v.to_bits() & 0x7fff_ffff)))
        }
        pub fn floor(self) -> Self {
            Self(self.0.map(super::floor))
        }
        pub fn nearest(self) -> Self {
            Self(self.0.map(super::nearest))
        }
        pub fn min(self, o: Self) -> Self {
            self.zip(o, |a, b| if b < a { b } else { a })
        }
        pub fn max(self, o: Self) -> Self {
            self.zip(o, |a, b| if a < b { b } else { a })
        }
        pub fn select_gt(self, limit: Self, a: Self, b: Self) -> Self {
            Self(core::array::from_fn(|i| if self.0[i] > limit.0[i] { a.0[i] } else { b.0[i] }))
        }
        pub fn copysign(self, sign: Self) -> Self {
            self.zip(sign, |a, s| f32::from_bits((a.to_bits() & 0x7fff_ffff) | (s.to_bits() & 0x8000_0000)))
        }
        pub fn exp2_integral(self) -> Self {
            Self(self.0.map(|v| f32::from_bits(((v as i32 + 127) as u32) << 23)))
        }
        pub fn ceil_log2(self) -> Self {
            Self(self.0.map(|v| (((v.to_bits() + 0x7f_ffff) >> 23) as i32 - 127) as f32))
        }
        pub fn sqrt(self) -> Self {
            Self(self.0.map(|v| crate::math64::sqrt(v as f64) as f32))
        }
        pub fn split(self) -> (Self, Self) {
            let e = self.0.map(|v| (v.to_bits() as i32 - 0x3f35_04f3) >> 23);
            (Self(core::array::from_fn(|i| f32::from_bits((self.0[i].to_bits() as i32 - (e[i] << 23)) as u32))), Self(e.map(|e| e as f32)))
        }
        pub fn to_indices(self) -> [usize; 4] {
            self.0.map(|v| v as usize)
        }
        pub fn transpose(rows: [Self; 4]) -> [Self; 4] {
            core::array::from_fn(|c| Self(rows.map(|r| r.0[c])))
        }
        pub fn is_zero(self) -> bool {
            self.0.iter().all(|v| *v == 0.0)
        }
    }
}

pub use imp::F32x4;

/// Two `f64`, for left and right in a filter.
#[cfg(target_arch = "wasm32")]
mod double {
    use core::arch::wasm32::*;

    #[derive(Copy, Clone)]
    pub struct F64x2(v128);

    impl F64x2 {
        #[inline(always)]
        pub fn splat(v: f64) -> Self {
            Self(f64x2_splat(v))
        }
        #[inline(always)]
        pub fn new(v: [f64; 2]) -> Self {
            Self(f64x2(v[0], v[1]))
        }
        #[inline(always)]
        pub fn to_array(self) -> [f64; 2] {
            [f64x2_extract_lane::<0>(self.0), f64x2_extract_lane::<1>(self.0)]
        }
        #[inline(always)]
        pub(super) fn add(self, o: Self) -> Self {
            Self(f64x2_add(self.0, o.0))
        }
        #[inline(always)]
        pub(super) fn sub(self, o: Self) -> Self {
            Self(f64x2_sub(self.0, o.0))
        }
        #[inline(always)]
        pub(super) fn mul(self, o: Self) -> Self {
            Self(f64x2_mul(self.0, o.0))
        }
    }
}

#[cfg(not(target_arch = "wasm32"))]
mod double {
    #[derive(Copy, Clone)]
    pub struct F64x2([f64; 2]);

    impl F64x2 {
        pub fn splat(v: f64) -> Self {
            Self([v; 2])
        }
        pub fn new(v: [f64; 2]) -> Self {
            Self(v)
        }
        pub fn to_array(self) -> [f64; 2] {
            self.0
        }
        pub(super) fn add(self, o: Self) -> Self {
            Self([self.0[0] + o.0[0], self.0[1] + o.0[1]])
        }
        pub(super) fn sub(self, o: Self) -> Self {
            Self([self.0[0] - o.0[0], self.0[1] - o.0[1]])
        }
        pub(super) fn mul(self, o: Self) -> Self {
            Self([self.0[0] * o.0[0], self.0[1] * o.0[1]])
        }
    }
}

pub use double::F64x2;

impl Add for F64x2 {
    type Output = Self;
    #[inline(always)]
    fn add(self, o: Self) -> Self {
        F64x2::add(self, o)
    }
}
impl Sub for F64x2 {
    type Output = Self;
    #[inline(always)]
    fn sub(self, o: Self) -> Self {
        F64x2::sub(self, o)
    }
}
impl Mul for F64x2 {
    type Output = Self;
    #[inline(always)]
    fn mul(self, o: Self) -> Self {
        F64x2::mul(self, o)
    }
}

/// `floor` without `std`. Values at or above 2^23 are already integral.
#[inline]
pub fn floor(x: f32) -> f32 {
    if !(x > -8_388_608.0 && x < 8_388_608.0) {
        return x;
    }
    let t = x as i32 as f32;
    if t > x {
        t - 1.0
    } else {
        t
    }
}

#[cfg_attr(target_arch = "wasm32", allow(dead_code))]
fn nearest(x: f32) -> f32 {
    let f = floor(x);
    let d = x - f;
    if d > 0.5 || (d == 0.5 && (f as i32) & 1 != 0) {
        f + 1.0
    } else {
        f
    }
}

macro_rules! op {
    ($t:ident, $f:ident) => {
        impl $t for F32x4 {
            type Output = Self;
            #[inline(always)]
            fn $f(self, o: Self) -> Self {
                F32x4::$f(self, o)
            }
        }
    };
}
op!(Add, add);
op!(Sub, sub);
op!(Mul, mul);
op!(Div, div);

impl Neg for F32x4 {
    type Output = Self;
    #[inline(always)]
    fn neg(self) -> Self {
        F32x4::splat(-1.0) * self
    }
}

impl F32x4 {
    /// Up to four samples from `at`; the others are 0.
    #[inline(always)]
    pub fn load_part(x: &[f32], at: usize, count: usize) -> Self {
        if count == 4 {
            Self::load(&x[at..])
        } else {
            Self::new(core::array::from_fn(|k| if k < count { x[at + k] } else { 0.0 }))
        }
    }
    #[inline(always)]
    pub fn store_part(self, x: &mut [f32], at: usize, count: usize) {
        if count == 4 {
            self.store(&mut x[at..]);
        } else {
            x[at..at + count].copy_from_slice(&self.to_array()[..count]);
        }
    }
    /// Keeps each lane inside `lo..=hi`.
    #[inline(always)]
    pub fn clamp(self, lo: Self, hi: Self) -> Self {
        self.max(lo).min(hi)
    }
    #[inline(always)]
    pub fn sum(self) -> f32 {
        let [a, b, c, d] = self.to_array();
        (a + c) + (b + d)
    }
}

/// True when every sample is zero.
pub fn is_silent(samples: &[f32]) -> bool {
    let mut chunks = samples.chunks_exact(4);
    chunks.by_ref().all(|c| F32x4::load(c).is_zero()) && chunks.remainder().iter().all(|v| *v == 0.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lanes_to_indices_octaves_and_columns() {
        assert_eq!(F32x4::new([1.0, 1.001, 2.0, 0.4]).ceil_log2().to_array(), [0.0, 1.0, 1.0, -1.0]);
        assert_eq!(F32x4::new([0.0, 7.9, 1024.0, -1.0]).to_indices(), [0, 7, 1024, 0]);
        let rows = [0.0, 4.0, 8.0, 12.0].map(|x| F32x4::new([x, x + 1.0, x + 2.0, x + 3.0]));
        assert_eq!(F32x4::transpose(rows).map(F32x4::to_array)[1], [1.0, 5.0, 9.0, 13.0]);
    }
}
