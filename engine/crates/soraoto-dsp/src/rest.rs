//! Lets an effect end its tail: feedback otherwise decays into denormal numbers, which are slow and never reach zero.

/// -180 dB.
pub const SILENCE: f32 = 1e-9;

pub fn peak(x: &[f32]) -> f32 {
    let mut lanes = [0.0f32; 4];
    let (chunks, rest) = x.as_chunks::<4>();
    for c in chunks {
        for (m, v) in lanes.iter_mut().zip(c) {
            let v = v.abs();
            *m = if v > *m { v } else { *m };
        }
    }
    lanes.iter().chain(rest).fold(0.0, |m, v| if v.abs() > m { v.abs() } else { m })
}

pub struct Rest {
    period: usize,
    quiet: usize,
    resting: bool,
}

impl Rest {
    pub fn new(sample_rate: f32) -> Self {
        Self { period: sample_rate as usize, quiet: 0, resting: false }
    }

    /// Call after each segment. After every second of silent input, asks whether the state of the effect is silent too.
    /// Returns true once, when it is: the effect must then clear its state.
    pub fn check(&mut self, inputs: &[&[f32]], settled: impl FnOnce() -> bool) -> bool {
        if inputs.iter().any(|x| peak(x) > SILENCE) {
            (self.quiet, self.resting) = (0, false);
            return false;
        }
        if self.resting {
            return false;
        }
        self.quiet += inputs[0].len();
        if self.quiet < self.period {
            return false;
        }
        self.quiet = 0;
        self.resting = settled();
        self.resting
    }

    /// The state is clear and stays so while the input is silent.
    pub fn resting(&self) -> bool {
        self.resting
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn peak_of_any_length() {
        assert_eq!(peak(&[0.0, -3.0, 1.0, 2.0, 0.5, -4.0]), 4.0);
        assert_eq!(peak(&[]), 0.0);
    }

    #[test]
    fn asks_once_per_second_and_wakes_on_input() {
        let (mut r, zero) = (Rest::new(1000.0), [0.0; 100]);
        let asked = (0..30).filter(|i| { let mut asked = false; r.check(&[&zero], || { asked = true; *i > 15 }); asked }).collect::<Vec<_>>();
        assert_eq!(asked, [9, 19]);
        assert!(r.resting());
        r.check(&[&zero, &[0.1; 100]], || true);
        assert!(!r.resting());
    }
}
