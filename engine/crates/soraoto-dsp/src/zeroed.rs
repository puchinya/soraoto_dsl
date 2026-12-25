/// Types for which all-zero bytes are a value, so that a plugin can place them in fresh memory.
///
/// # Safety
/// All-zero bytes must be a valid value and the type must not need `Drop`.
pub unsafe trait Zeroed {}

macro_rules! zeroed {
    ($($t:ty),*) => { $(
        // SAFETY: numbers.
        unsafe impl Zeroed for $t {}
    )* };
}
zeroed!(f32, f64, u8, u16, u32, i32, u64, crate::simd::F32x4);
// SAFETY: every element is one.
unsafe impl<T: Zeroed, const N: usize> Zeroed for [T; N] {}
