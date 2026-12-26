//! Musical time to sample positions (spec §33.1) and the shared curve shapes (§62.20).
use alloc::vec::Vec;

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Shape {
    Step,
    Linear,
    EaseIn,
    EaseOut,
    EaseInOut,
}

impl Shape {
    pub fn from_index(i: u32) -> Option<Self> {
        [Self::Step, Self::Linear, Self::EaseIn, Self::EaseOut, Self::EaseInOut].get(i as usize).copied()
    }

    /// `t` is in `0..1`.
    pub fn apply(self, t: f64) -> f64 {
        match self {
            Self::Step => 0.0,
            Self::Linear => t,
            Self::EaseIn => t * t,
            Self::EaseOut => 1.0 - (1.0 - t) * (1.0 - t),
            Self::EaseInOut if t < 0.5 => 2.0 * t * t,
            Self::EaseInOut => 1.0 - (2.0 - 2.0 * t) * (2.0 - 2.0 * t) / 2.0,
        }
    }
}

/// Nearest integer, ties to even. `core` has no `f64::round_ties_even`.
pub fn round(x: f64) -> i64 {
    const EXACT: f64 = (1u64 << 52) as f64;
    if x >= EXACT || x <= -EXACT {
        return x as i64;
    }
    if x < 0.0 {
        -((EXACT - x) - EXACT) as i64
    } else {
        ((EXACT + x) - EXACT) as i64
    }
}

/// Tempo from `beat` until the next segment. `end_beat` is infinite for a constant tempo.
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct Tempo {
    pub beat: f64,
    pub end_beat: f64,
    pub bpm: f64,
    pub end_bpm: f64,
    pub shape: Shape,
}

impl Tempo {
    fn ramps(&self) -> bool {
        self.shape != Shape::Step && self.bpm != self.end_bpm && self.end_beat.is_finite()
    }

    fn bpm_at(&self, beat: f64) -> f64 {
        if !self.ramps() {
            return self.bpm;
        }
        let u = ((beat - self.beat) / (self.end_beat - self.beat)).clamp(0.0, 1.0);
        self.bpm + (self.end_bpm - self.bpm) * self.shape.apply(u)
    }

    fn seconds(&self, to: f64) -> f64 {
        if !self.ramps() {
            return (to - self.beat) * 60.0 / self.bpm;
        }
        // Each half of a ramp is smooth, so Gauss-Legendre converges far below the 0.25 sample limit.
        let middle = (self.beat + self.end_beat) / 2.0;
        self.integrate(self.beat, to.min(middle)) + if to > middle { self.integrate(middle, to) } else { 0.0 }
    }

    fn integrate(&self, from: f64, to: f64) -> f64 {
        const NODES: [(f64, f64); 2] = [(0.339_981_043_584_856_26, 0.652_145_154_862_546_1), (0.861_136_311_594_052_6, 0.347_854_845_137_453_85)];
        const PANELS: u32 = 16;
        let half = (to - from) / (2 * PANELS) as f64;
        let mut sum = 0.0;
        for i in 0..PANELS {
            let center = from + half * (2 * i + 1) as f64;
            for (x, w) in NODES {
                sum += w * (60.0 / self.bpm_at(center - half * x) + 60.0 / self.bpm_at(center + half * x));
            }
        }
        sum * half
    }
}

#[derive(Copy, Clone, Debug)]
pub struct Meter {
    pub beat: f64,
    pub numerator: u32,
    pub denominator: u32,
}

/// Position in musical time, for the process context.
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct Musical {
    pub beat: f64,
    pub bar_beat: f64,
    pub bpm: f64,
    pub numerator: u32,
    pub denominator: u32,
}

pub struct TimeMap {
    sample_rate: f64,
    /// Segments with their start in seconds.
    tempo: Vec<(f64, Tempo)>,
    meter: Vec<Meter>,
}

impl TimeMap {
    /// `None` when the segments are not in order or a tempo is not positive.
    pub fn new(sample_rate: f64, tempo: &[Tempo], meter: &[Meter]) -> Option<Self> {
        let mut out: Vec<(f64, Tempo)> = Vec::new();
        for t in tempo {
            if !(t.bpm > 0.0 && t.end_bpm > 0.0 && t.end_beat > t.beat && t.bpm.is_finite() && t.end_bpm.is_finite()) {
                return None;
            }
            let start = match out.last() {
                None if t.beat == 0.0 => 0.0,
                Some((s, last)) if t.beat > last.beat && (!last.ramps() || t.beat >= last.end_beat) => {
                    if last.ramps() && t.beat > last.end_beat {
                        return None;
                    }
                    s + last.seconds(t.beat)
                }
                _ => return None,
            };
            out.push((start, *t));
        }
        if out.last().is_none_or(|(_, t)| t.end_beat.is_finite()) || !(sample_rate > 0.0) {
            return None;
        }
        let ordered = meter.windows(2).all(|m| m[0].beat < m[1].beat) && meter.iter().all(|m| m.numerator > 0 && m.denominator > 0);
        ordered.then(|| Self { sample_rate, tempo: out, meter: meter.to_vec() })
    }

    /// Whether every beat falls on the same sample.
    pub fn same_tempo(&self, other: &Self) -> bool {
        self.tempo == other.tempo
    }

    pub fn sample(&self, beat: f64) -> i64 {
        round(self.exact(beat))
    }

    /// Without rounding, for lengths that do not depend on the place.
    pub fn exact(&self, beat: f64) -> f64 {
        let i = self.tempo.partition_point(|(_, t)| t.beat <= beat).max(1) - 1;
        let (start, t) = &self.tempo[i];
        (start + t.seconds(beat)) * self.sample_rate
    }

    pub fn musical(&self, sample: i64) -> Musical {
        let seconds = sample as f64 / self.sample_rate;
        let i = self.tempo.partition_point(|(s, _)| *s <= seconds).max(1) - 1;
        let (start, t) = &self.tempo[i];
        let left = seconds - start;
        let mut beat = t.beat + left * t.bpm / 60.0;
        if t.ramps() {
            beat = beat.min(t.end_beat);
            for _ in 0..4 {
                beat = (beat - (t.seconds(beat) - left) * t.bpm_at(beat) / 60.0).clamp(t.beat, t.end_beat);
            }
        }
        let i = self.meter.partition_point(|m| m.beat <= beat);
        let m = if i == 0 { Meter { beat: 0.0, numerator: 4, denominator: 4 } } else { self.meter[i - 1] };
        let bar = 4.0 * m.numerator as f64 / m.denominator as f64;
        let bars = (beat - m.beat) / bar;
        let floor = bars as i64 as f64 - if bars < 0.0 && bars != bars as i64 as f64 { 1.0 } else { 0.0 };
        Musical { beat, bar_beat: m.beat + floor * bar, bpm: t.bpm_at(beat), numerator: m.numerator, denominator: m.denominator }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn step(beat: f64, bpm: f64) -> Tempo {
        Tempo { beat, end_beat: f64::INFINITY, bpm, end_bpm: bpm, shape: Shape::Step }
    }

    #[test]
    fn rounds_ties_to_even() {
        assert_eq!([0.5, 1.5, 2.5, -0.5, -1.5, 2.4, -2.6].map(round), [0, 2, 2, 0, -2, 2, -3]);
    }

    #[test]
    fn steps_are_exact() {
        let m = TimeMap::new(48000.0, &[step(0.0, 120.0), step(4.0, 60.0)], &[]).unwrap();
        assert_eq!([-1.0, 0.0, 4.0, 5.0].map(|b| m.sample(b)), [-24000, 0, 96000, 144000]);
        assert_eq!(m.musical(120000), Musical { beat: 4.5, bar_beat: 4.0, bpm: 60.0, numerator: 4, denominator: 4 });
    }

    #[test]
    fn ramps_match_the_integral() {
        for shape in [Shape::Linear, Shape::EaseIn, Shape::EaseOut, Shape::EaseInOut] {
            let ramp = Tempo { beat: 0.0, end_beat: 32.0, bpm: 60.0, end_bpm: 180.0, shape };
            let m = TimeMap::new(48000.0, &[ramp, step(32.0, 180.0)], &[]).unwrap();
            for beat in [1.0, 15.0, 17.0, 32.0, 40.0] {
                let n = 200_000;
                let reference: f64 = (0..n)
                    .map(|i| {
                        let b = beat * (i as f64 + 0.5) / n as f64;
                        60.0 / if b < 32.0 { 60.0 + 120.0 * shape.apply(b / 32.0) } else { 180.0 }
                    })
                    .sum::<f64>()
                    * beat
                    / n as f64;
                assert!((m.sample(beat) as f64 - reference * 48000.0).abs() < 0.75, "{shape:?} {beat}");
                assert!((m.musical(m.sample(beat)).beat - beat).abs() < 1e-4);
            }
        }
    }

    #[test]
    fn rejects_bad_maps() {
        assert!(TimeMap::new(48000.0, &[], &[]).is_none());
        assert!(TimeMap::new(48000.0, &[step(1.0, 120.0)], &[]).is_none());
        assert!(TimeMap::new(48000.0, &[step(0.0, 120.0), step(0.0, 90.0)], &[]).is_none());
        assert!(TimeMap::new(48000.0, &[step(0.0, 0.0)], &[]).is_none());
    }
}
