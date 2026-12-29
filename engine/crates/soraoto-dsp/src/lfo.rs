//! A slow oscillator whose phase follows from the position in the song, so that playing from the middle sounds like
//! playing from the beginning.
use crate::math64::floor;

pub struct Lfo {
    /// Turns, 0..1.
    phase: f64,
    /// Sample of the song at the start of the next segment.
    at: i64,
    loose: bool,
}

impl Default for Lfo {
    fn default() -> Self {
        Self { phase: 0.0, at: 0, loose: true }
    }
}

impl Lfo {
    /// The next segment begins at this sample of the song.
    pub fn place(&mut self, sample: i64) {
        self.at = sample;
    }

    /// The next segment takes its phase from the song. Only while nothing sounds: the phase may jump. A loop of the
    /// song goes on without it, so its seam does not click.
    pub fn loosen(&mut self) {
        self.loose = true;
    }

    /// Call before each segment, with the turns per sample at its start.
    pub fn begin(&mut self, frames: usize, step: f64) {
        if self.loose {
            let turns = self.at as f64 * step;
            (self.phase, self.loose) = (turns - floor(turns), false);
        }
        self.at += frames as i64;
    }

    /// The phase of this sample. `step` is at most 1.
    #[inline(always)]
    pub fn next(&mut self, step: f64) -> f32 {
        let phase = self.phase;
        let next = phase + step;
        self.phase = if next >= 1.0 { next - 1.0 } else { next };
        phase as f32
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_phase_belongs_to_the_place_in_the_song() {
        let step = 0.7 / 48000.0;
        let (mut whole, mut part) = (Lfo::default(), Lfo::default());
        whole.begin(100_000, step);
        (0..100_000).for_each(|_| _ = whole.next(step));
        part.place(100_000);
        part.begin(10, step);
        for _ in 0..10 {
            let (a, b) = (whole.next(step), part.next(step));
            assert!((a - b).abs() < 1e-6, "{a} {b}");
        }
        let mut before = Lfo::default();
        before.place(-24000);
        before.begin(1, 1.0 / 96000.0);
        assert_eq!(before.next(0.0), 0.75);
    }
}
