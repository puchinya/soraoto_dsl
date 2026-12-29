//! A slow oscillator whose phase follows from the position in the song, so that playing from the middle sounds like
//! playing from the beginning.
use crate::math64::floor;

/// A place in the song.
#[derive(Copy, Clone, Default)]
pub struct Place {
    /// From its first bar.
    pub sample: i64,
    /// Quarter notes from its first bar, and how many there are in a minute here.
    pub beat: Option<(f64, f64)>,
}

pub struct Lfo {
    /// Turns, 0..1.
    phase: f64,
    /// Start of the next segment.
    at: Place,
    loose: bool,
}

impl Default for Lfo {
    fn default() -> Self {
        Self { phase: 0.0, at: Place::default(), loose: true }
    }
}

impl Lfo {
    /// The next segment begins here.
    pub fn place(&mut self, at: Place) {
        self.at = at;
    }

    /// The next segment takes its phase from the song. Only while nothing sounds: the phase may jump. A loop of the
    /// song goes on without it, so its seam does not click.
    pub fn loosen(&mut self) {
        self.loose = true;
    }

    /// Call before each segment, with the values at its start. A `cycle` belongs to the beats, so it keeps to them also
    /// after the tempo has changed.
    pub fn begin(&mut self, frames: usize, hz: f32, cycle: f32, sample_rate: f32) {
        if self.loose {
            let turns = match self.at.beat {
                Some((beat, bpm)) if cycle > 0.0 => beat * 60.0 / (cycle as f64 * bpm),
                _ => self.at.sample as f64 * Self::step(hz, cycle, sample_rate),
            };
            (self.phase, self.loose) = (turns - floor(turns), false);
        }
        self.at.sample += frames as i64;
        if let Some((beat, bpm)) = &mut self.at.beat {
            *beat += frames as f64 * *bpm / (60.0 * sample_rate as f64);
        }
    }

    /// Turns per sample. A `cycle` in seconds counts instead of `hz`, unless it is 0.
    #[inline(always)]
    pub fn step(hz: f32, cycle: f32, sample_rate: f32) -> f64 {
        if cycle > 0.0 { 1.0 / (cycle as f64 * sample_rate as f64) } else { hz as f64 / sample_rate as f64 }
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
        whole.begin(100_000, 0.7, 0.0, 48000.0);
        (0..100_000).for_each(|_| _ = whole.next(step));
        part.place(Place { sample: 100_000, beat: None });
        part.begin(10, 0.7, 0.0, 48000.0);
        for _ in 0..10 {
            let (a, b) = (whole.next(step), part.next(step));
            assert!((a - b).abs() < 1e-6, "{a} {b}");
        }
        let mut before = Lfo::default();
        before.place(Place { sample: -24000, beat: None });
        before.begin(1, 0.5, 0.0, 48000.0);
        assert_eq!(before.next(0.0), 0.75);
    }

    #[test]
    fn a_cycle_keeps_to_the_beats() {
        // Half a second for one beat at 120, wherever the sample is.
        let mut l = Lfo::default();
        l.place(Place { sample: 12345, beat: Some((7.25, 120.0)) });
        l.begin(1, 9.0, 0.5, 48000.0);
        assert!((l.next(0.0) - 0.25).abs() < 1e-6);
    }
}
