//! What follows the voices: decimation, chorus and the output guard.
use soraoto_dsp::{math::sine_turns_x4, rest::SILENCE, simd::F32x4};
use soraoto_plugin_sdk::{Buffer, Config, Heap};

const TAPS: usize = 31;
/// Half of the symmetric low-pass at a quarter of the rate. The last one is the centre.
const HALF: [f32; 16] = [
    -0.00210427764, 0.00000193441, 0.00464657820, -0.00000073722, -0.00942193859, 0.00000287440, 0.01720493230, -0.00000203912, -0.02977845220, 0.00000516903, 0.05152179480, -0.00000413558,
    -0.09841637850, 0.00000478497, 0.31567875700, 0.49999566700,
];

/// Halves the sample rate. Left and right are the first two lanes.
pub struct Decimator {
    /// The last 31 samples, twice, so that they can be read in one piece.
    past: [F32x4; 2 * TAPS],
    at: usize,
    /// Zero samples in a row.
    quiet: usize,
}

impl Decimator {
    pub fn new() -> Self {
        Self { past: [F32x4::splat(0.0); 2 * TAPS], at: 0, quiet: TAPS }
    }
    #[inline(always)]
    pub fn push(&mut self, x: F32x4) {
        (self.past[self.at], self.past[self.at + TAPS]) = (x, x);
        self.at = if self.at + 1 == TAPS { 0 } else { self.at + 1 };
        self.quiet = if x.is_zero() { (self.quiet + 1).min(TAPS) } else { 0 };
    }
    #[inline(always)]
    pub fn read(&self) -> F32x4 {
        if self.silent() {
            return F32x4::splat(0.0);
        }
        let past = &self.past[self.at..][..TAPS];
        (0..TAPS / 2).fold(past[TAPS / 2] * F32x4::splat(HALF[TAPS / 2]), |sum, k| sum + (past[k] + past[TAPS - 1 - k]) * F32x4::splat(HALF[k]))
    }
    pub fn silent(&self) -> bool {
        self.quiet == TAPS
    }
}

pub struct Chorus {
    lines: [Buffer<f32>; 2],
    at: usize,
    phase: f32,
    rate: f32,
    /// Silent samples written in a row.
    quiet: usize,
}

pub struct ChorusSettings {
    pub mix: f32,
    pub rate: f32,
    pub depth: f32,
    pub feedback: f32,
}

impl Chorus {
    /// Longest delay: 27 ms.
    fn len(config: &Config) -> usize {
        ((config.sample_rate * 0.027) as usize + 4).next_power_of_two().max(4096)
    }
    pub fn heap_bytes(config: &Config) -> usize {
        2 * Heap::bytes::<f32>(Self::len(config))
    }
    pub fn new(config: &Config, heap: &mut Heap) -> Self {
        let len = Self::len(config);
        Self { lines: [heap.take(len), heap.take(len)], at: 0, phase: 0.0, rate: config.sample_rate, quiet: len }
    }
    pub fn reset(&mut self) {
        self.clear();
        (self.at, self.phase) = (0, 0.0);
    }
    fn clear(&mut self) {
        if self.quiet < self.lines[0].len() {
            self.lines.iter_mut().for_each(|l| l.fill(0.0));
        }
        self.quiet = self.lines[0].len();
    }
    pub fn silent(&self) -> bool {
        self.quiet == self.lines[0].len()
    }

    #[inline(always)]
    pub fn next(&mut self, dry: [f32; 2], s: &ChorusSettings) -> [f32; 2] {
        let len = self.lines[0].len();
        if s.mix <= 0.0001 {
            self.clear();
            return dry;
        }
        let base = (0.014 + 0.004 * s.depth) * self.rate;
        let swing = (0.0015 + 0.0075 * s.depth) * self.rate;
        let waves = sine_turns_x4(F32x4::new([self.phase, self.phase + 0.31, 0.0, 0.0])).to_array();
        let wet = [0, 1].map(|c| {
            let at = self.at as f32 - (base + swing * (0.5 + 0.5 * waves[c]));
            let at = if at < 0.0 { at + len as f32 } else { at };
            let i = at as usize;
            let (a, b) = (self.lines[c][i & (len - 1)], self.lines[c][(i + 1) & (len - 1)]);
            a + (b - a) * (at - i as f32)
        });
        // Without its tiny end the tail would never become exactly zero.
        let written = [dry[0] + wet[1] * s.feedback, dry[1] + wet[0] * s.feedback].map(|x| if x.abs() < SILENCE { 0.0 } else { x });
        for c in 0..2 {
            self.lines[c][self.at] = written[c];
        }
        self.quiet = if written == [0.0; 2] { (self.quiet + 1).min(len) } else { 0 };
        self.at = (self.at + 1) & (len - 1);
        self.phase += s.rate / self.rate;
        if self.phase >= 1.0 {
            self.phase -= 1.0;
        }
        [0, 1].map(|c| dry[c] + (wet[c] - dry[c]) * s.mix)
    }
}

/// Leaves -1..1 as it is and bends what is above.
#[inline(always)]
pub fn guard(x: f32) -> f32 {
    let over = x.abs() - 1.0;
    if over > 0.0 {
        (1.0 + over / (1.0 + 3.0 * over)).min(1.2).copysign(x)
    } else {
        x
    }
}
