//! Curves that bend a wave, as the mean between two samples (antiderivative antialiasing). It lowers what folds back, and
//! delays by half a sample.
use crate::simd::F32x4;

#[derive(Copy, Clone)]
pub enum Curve {
    /// x / sqrt(1 + x^2) around a point off its middle, less its value there.
    Soft { bias: f32, rest: f32 },
    /// The input times a gain, cut off at two levels.
    Clip { gain: f32, low: f32, high: f32 },
}

impl Curve {
    /// A soft curve whose value at rest is exactly 0.
    pub fn soft(bias: f32) -> Self {
        let mut last = 0.0;
        let [.., rest] = Curve::Soft { bias, rest: 0.0 }.mean(F32x4::splat(0.0), &mut last).to_array();
        Curve::Soft { bias, rest }
    }

    /// The mean of the curve between each sample and the one before it.
    #[inline(always)]
    pub fn mean(self, x: F32x4, last: &mut f32) -> F32x4 {
        let v = F32x4::splat;
        let [a, b, c, d] = x.to_array();
        let before = F32x4::new([core::mem::replace(last, d), a, b, c]);
        match self {
            // The integral is sqrt(1 + x^2). Its difference over that of x has no difference left in it.
            Curve::Soft { bias, rest } => {
                let (x, before) = (x + v(bias), before + v(bias));
                (x + before) / ((v(1.0) + x * x).sqrt() + (v(1.0) + before * before).sqrt()) - v(rest)
            }
            Curve::Clip { gain, low, high } => {
                let (x, before) = (x * v(gain), before * v(gain));
                let (y, was) = (x.clamp(v(low), v(high)), before.clamp(v(low), v(high)));
                let step = x - before;
                // Of a step this small, both ends are on the same side of the corner.
                let step = step.abs().select_gt(v(1e-20), step, v(1.0));
                y + (y - was) / step * (before - (y + was) * v(0.5))
            }
        }
    }
}
