use soraoto_dsp::{math::sine_turns_x4, simd::F32x4};

fn splat(x: f32) -> F32x4 {
    F32x4::splat(x)
}

/// Four band-pass resonators next to each other.
#[derive(Copy, Clone)]
pub struct Bank {
    state: [F32x4; 2],
}

/// Frequencies and widths of a bank, ready for use.
#[derive(Copy, Clone)]
pub struct Tuning {
    g: F32x4,
    scale: F32x4,
}

/// 1/Q of four resonators.
pub fn damping(q: [f32; 4]) -> F32x4 {
    splat(1.0) / F32x4::new(q).clamp(splat(0.55), splat(2400.0))
}

/// tan(pi n) for n up to 0.43. Below 0.22 it is exact for tuning.
#[inline(always)]
fn tangent(n: F32x4) -> F32x4 {
    let x = splat(core::f32::consts::PI) * n;
    let x2 = x * x;
    let x4 = x2 * x2;
    let exact = x * (splat(105.0) - splat(10.0) * x2 + x4) / (splat(105.0) - splat(45.0) * x2 + splat(6.0) * x4);
    let limit = splat(0.22);
    if (n.max(limit) - limit).is_zero() {
        return exact;
    }
    let half = n * splat(0.5);
    let rough = sine_turns_x4(half) / sine_turns_x4(half + splat(0.25)).max(splat(0.04));
    limit.select_gt(n, exact, rough.min(splat(7.0)))
}

impl Tuning {
    #[inline(always)]
    pub fn new(hz: F32x4, damping: F32x4, rate: f32) -> Self {
        let g = tangent(hz.clamp(splat(20.0), splat(rate * 0.43)) / splat(rate)).max(splat(0.0001));
        Self { g, scale: splat(1.0) / (splat(1.0) + g * (g + damping)) }
    }
    /// A bank that does not follow the pitch.
    pub fn fixed(hz: [f32; 4], q: [f32; 4], rate: f32) -> Self {
        Self::new(F32x4::new(hz), damping(q), rate)
    }
}

impl Bank {
    pub fn silent() -> Self {
        Self { state: [splat(0.0); 2] }
    }
    /// The band-pass outputs. At its centre a resonator has the gain Q.
    #[inline(always)]
    pub fn next(&mut self, x: f32, t: &Tuning) -> F32x4 {
        self.motion(x, t).0
    }
    /// Speed and place of what swings: the band-pass outputs and the low-pass outputs, a quarter of a turn behind.
    #[inline(always)]
    pub fn motion(&mut self, x: f32, t: &Tuning) -> (F32x4, F32x4) {
        let [s1, s2] = self.state;
        let band = (s1 + t.g * (splat(x) - s2)) * t.scale;
        let low = s2 + t.g * band;
        self.state = [band + band - s1, low + low - s2];
        (band, low)
    }
}

/// Eight fixed resonances of a body, for the left and the right side.
#[derive(Copy, Clone)]
pub struct Body {
    tunings: [Tuning; 2],
    levels: [F32x4; 2],
}

impl Body {
    /// Frequency, Q and gain at the centre of each resonance.
    pub fn new(modes: [[f32; 3]; 8], scale: f32, rate: f32) -> Self {
        let half = |from: usize| [0, 1, 2, 3].map(|i| modes[from + i]);
        let tuning = |m: [[f32; 3]; 4]| Tuning::fixed(m.map(|m| m[0] * scale), m.map(|m| m[1]), rate);
        let level = |m: [[f32; 3]; 4]| F32x4::new(m.map(|m| m[2] / m[1]));
        Self { tunings: [half(0), half(4)].map(tuning), levels: [half(0), half(4)].map(level) }
    }
    #[inline(always)]
    pub fn next(&self, low: &mut Bank, high: &mut Bank, x: f32) -> f32 {
        (low.next(x, &self.tunings[0]) * self.levels[0] + high.next(x, &self.tunings[1]) * self.levels[1]).sum()
    }
}
