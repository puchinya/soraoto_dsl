//! A small, damped room: four delay lines that feed each other.
use soraoto_dsp::{math::exp, simd::F32x4};
use soraoto_plugin_sdk::{Buffer, Heap};

/// Seconds of the lines, without a common factor.
const LINES: [f32; 4] = [0.0113, 0.0167, 0.0229, 0.0293];
/// Seconds for 60 dB.
const LENGTH: f32 = 0.42;

pub struct Room {
    lines: Buffer<f32>,
    /// Samples of each line, which all have the room of the longest.
    lengths: [usize; 4],
    size: usize,
    at: usize,
    keep: F32x4,
    damped: F32x4,
    share: f32,
    /// Samples that sound at most until the room is silent.
    left: usize,
    longest: usize,
}

impl Room {
    fn size(rate: f32) -> usize {
        (LINES[3] * rate) as usize + 2
    }
    pub fn heap_bytes(rate: f32) -> usize {
        Heap::bytes::<f32>(4 * Self::size(rate))
    }
    pub fn new(rate: f32, heap: &mut Heap) -> Self {
        let size = Self::size(rate);
        let zero = F32x4::splat(0.0);
        let mut keep = LINES.map(|s| exp(-6.907_755 * s / LENGTH) * 0.5);
        keep[1] = -keep[1];
        Self {
            lines: heap.take(4 * size), lengths: LINES.map(|s| (s * rate) as usize), size, at: 0, keep: F32x4::new(keep), damped: zero,
            share: 1.0 - exp(-core::f32::consts::TAU * 5200.0 / rate), left: 0, longest: (3.0 * LENGTH * rate) as usize,
        }
    }
    pub fn silent(&self) -> bool {
        self.left == 0
    }
    pub fn clear(&mut self) {
        self.lines.fill(0.0);
        (self.damped, self.left) = (F32x4::splat(0.0), 0);
    }
    pub fn feed(&mut self) {
        self.left = self.longest;
    }
    /// The reflections of what came before, left and right.
    #[inline(always)]
    pub fn next(&mut self, [l, r]: [f32; 2]) -> [f32; 2] {
        let size = self.size;
        let mut heard = [0.0; 4];
        for k in 0..4 {
            let from = self.at + size - self.lengths[k];
            heard[k] = self.lines[k * size + if from >= size { from - size } else { from }];
        }
        self.damped = self.damped + (F32x4::new(heard) - self.damped) * F32x4::splat(self.share);
        let [a, b, c, d] = self.damped.to_array();
        // A matrix without losses spreads every reflection over all lines.
        let mixed = F32x4::new([a + b + c + d, a - b + c - d, a + b - c - d, a - b - c + d]) * self.keep + F32x4::new([l, r, r, l]);
        for (k, x) in mixed.to_array().into_iter().enumerate() {
            self.lines[k * size + self.at] = x;
        }
        self.at = if self.at + 1 == size { 0 } else { self.at + 1 };
        [a + c, b + d]
    }
    pub fn rest(&mut self, frames: usize) {
        if self.left > 0 {
            self.left = self.left.saturating_sub(frames);
            if self.left == 0 {
                self.clear();
            }
        }
    }
}
