//! Second-order filters of spec §65.3. Coefficients and state are f64: in f32, low frequencies miss the 0.05 dB limit.
use crate::{
    math64::{pow10, sin_cos},
    simd::F64x2,
};
use core::f64::consts::PI;

pub const BUTTERWORTH: f64 = core::f64::consts::FRAC_1_SQRT_2;

#[derive(Copy, Clone, Debug, PartialEq)]
pub enum Shape {
    HighPass,
    LowPass,
    Peak,
    LowShelf,
    HighShelf,
    Notch,
    /// 6 dB per octave. `q` and `gain` have no effect.
    HighPass1,
    LowPass1,
}

#[derive(Copy, Clone, Debug, Default, PartialEq)]
pub struct Biquad {
    pub b: [f64; 3],
    /// a1 and a2; a0 is 1.
    pub a: [f64; 2],
}

impl Biquad {
    /// `frequency` is limited to just below half the sample rate.
    pub fn new(shape: Shape, frequency: f64, q: f64, gain_db: f64, sample_rate: f64) -> Self {
        let w = 2.0 * PI * (frequency / sample_rate).clamp(1e-6, 0.4999);
        if matches!(shape, Shape::HighPass1 | Shape::LowPass1) {
            let (s, c) = sin_cos(w / 2.0);
            let k = s / c;
            let (b0, b1) = if shape == Shape::LowPass1 { (k, k) } else { (1.0, -1.0) };
            return Self { b: [b0 / (1.0 + k), b1 / (1.0 + k), 0.0], a: [(k - 1.0) / (k + 1.0), 0.0] };
        }
        let (s, c) = sin_cos(w);
        let alpha = s / (2.0 * q);
        // The root of A is the exact power of half the decibels.
        let (a, root) = (pow10(gain_db / 40.0), pow10(gain_db / 80.0));
        let beta = root * core::f64::consts::SQRT_2 * s;
        let (p, m) = (a + 1.0, a - 1.0);
        let (b, d) = match shape {
            Shape::LowPass => ([(1.0 - c) / 2.0, 1.0 - c, (1.0 - c) / 2.0], [1.0 + alpha, -2.0 * c, 1.0 - alpha]),
            Shape::HighPass => ([(1.0 + c) / 2.0, -(1.0 + c), (1.0 + c) / 2.0], [1.0 + alpha, -2.0 * c, 1.0 - alpha]),
            Shape::Peak => ([1.0 + alpha * a, -2.0 * c, 1.0 - alpha * a], [1.0 + alpha / a, -2.0 * c, 1.0 - alpha / a]),
            Shape::Notch => ([1.0, -2.0 * c, 1.0], [1.0 + alpha, -2.0 * c, 1.0 - alpha]),
            Shape::LowShelf => ([a * (p - m * c + beta), 2.0 * a * (m - p * c), a * (p - m * c - beta)], [p + m * c + beta, -2.0 * (m + p * c), p + m * c - beta]),
            _ => ([a * (p + m * c + beta), -2.0 * a * (m + p * c), a * (p + m * c - beta)], [p - m * c + beta, 2.0 * (m - p * c), p - m * c - beta]),
        };
        Self { b: b.map(|x| x / d[0]), a: [d[1] / d[0], d[2] / d[0]] }
    }
}

/// Left and right through the same filter side by side, Transposed Direct Form II.
#[derive(Copy, Clone, Debug, Default)]
pub struct State([[f64; 2]; 2]);

impl State {
    #[inline(always)]
    pub fn run(&mut self, f: &Biquad, x: [f64; 2]) -> [f64; 2] {
        let (v, x, [z1, z2]) = (F64x2::splat, F64x2::new(x), self.0.map(F64x2::new));
        let y = v(f.b[0]) * x + z1;
        self.0 = [v(f.b[1]) * x - v(f.a[0]) * y + z2, v(f.b[2]) * x - v(f.a[1]) * y].map(F64x2::to_array);
        y.to_array()
    }

    pub fn peak(&self) -> f32 {
        self.0.iter().flatten().fold(0.0, |m, x| if x.abs() > m { x.abs() } else { m }) as f32
    }
}

/// A filter of 12 dB per octave that can be off, such as the ones in front of a detector. 0 Hz is off.
#[derive(Default)]
pub struct KeyFilter {
    frequency: f32,
    filter: Biquad,
    pub state: State,
}

impl KeyFilter {
    pub fn tune(&mut self, shape: Shape, frequency: f32, rate: f32) {
        if frequency != self.frequency {
            self.frequency = frequency;
            self.filter = Biquad::new(shape, frequency.max(10.0) as f64, BUTTERWORTH, 0.0, rate as f64);
        }
    }
    #[inline(always)]
    pub fn run(&mut self, x: [f64; 2]) -> [f64; 2] {
        if self.frequency > 0.0 {
            self.state.run(&self.filter, x)
        } else {
            x
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db(f: Biquad, hz: f64, rate: f64) -> f64 {
        let w = 2.0 * PI * hz / rate;
        let at = |c: [f64; 3]| (c[0] + c[1] * w.cos() + c[2] * (2.0 * w).cos()).hypot(c[1] * w.sin() + c[2] * (2.0 * w).sin());
        20.0 * (at(f.b) / at([1.0, f.a[0], f.a[1]])).log10()
    }

    #[test]
    fn known_points() {
        let f = |shape, gain| Biquad::new(shape, 1000.0, BUTTERWORTH, gain, 48000.0);
        for (shape, gain, hz, want) in [
            (Shape::LowPass, 0.0, 1000.0, -3.0103),
            (Shape::HighPass, 0.0, 1000.0, -3.0103),
            (Shape::LowPass1, 0.0, 1000.0, -3.0103),
            (Shape::HighPass1, 0.0, 1000.0, -3.0103),
            (Shape::LowPass, 0.0, 1.0, 0.0),
            (Shape::Peak, 9.0, 1000.0, 9.0),
            (Shape::LowShelf, -7.0, 1.0, -7.0),
            (Shape::LowShelf, -7.0, 23999.0, 0.0),
            (Shape::HighShelf, 7.0, 23999.0, 7.0),
            (Shape::HighShelf, 7.0, 1000.0, 3.5),
            (Shape::HighShelf, 7.0, 1.0, 0.0),
        ] {
            let got = db(f(shape, gain), hz, 48000.0);
            assert!((got - want).abs() < 1e-3, "{shape:?} {hz}: {got}");
        }
        assert!(db(f(Shape::Notch, 0.0), 1000.0, 48000.0) < -200.0);
    }
}
