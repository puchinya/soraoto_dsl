//! Enveloper: finds the start and the end of each note from how its level moves, not from how loud it is, and gives each a
//! gain. Both channels linked. The comparison and the gain are computed for four samples at once.
#![no_std]
use soraoto_dsp::{
    math::{exp2x4, log2x4},
    math64::one_pole,
    rest::Rest,
    simd::F32x4,
};
use soraoto_plugin_sdk::{include_metadata, Audio, Change, Config, Heap, Metadata, Plugin, Values};

include_metadata!();

const IN: u32 = 1;
const OUT: u32 = 2;
/// Time constant with which the measured level falls, so that it does not follow the wave itself.
const FALL: f64 = 0.03;
/// Time constant of the gain.
const SMOOTH: f64 = 0.001;
/// Decibels of one octave of gain.
const DB: f32 = 6.020_6;
/// Differences in dB at which a gain begins and is complete. The ripple of a steady low note stays below the first.
const DIFFERENCE: (f32, f32) = (3.0, 15.0);
/// -100 dB. What is quieter counts as this, so that noise after a note does not count as its end.
const FLOOR: f32 = 1e-5;

pub struct Enveloper {
    sample_rate: f32,
    values: Values<5>,
    fall: f32,
    smooth: f64,
    /// The level, one that rises later, and one that falls later.
    level: f32,
    slow: f32,
    long: f32,
    /// Decibels.
    gain: f64,
    rest: Rest,
}

impl Plugin for Enveloper {
    const METADATA: &'static Metadata = &METADATA;

    fn new(config: &Config, _: &mut Heap) -> Self {
        let rate = config.sample_rate as f64;
        Self { sample_rate: config.sample_rate, values: Values::default(), fall: (1.0 - one_pole(FALL, rate)) as f32, smooth: one_pole(SMOOTH, rate), level: FLOOR, slow: FLOOR, long: FLOOR, gain: 0.0, rest: Rest::new(config.sample_rate) }
    }

    fn set_param(&mut self, index: usize, change: Change) {
        self.values.set(index, change);
    }

    fn process(&mut self, audio: &mut Audio) {
        let (frames, rate, fall, smooth) = (audio.frames(), self.sample_rate, self.fall, self.smooth);
        let Some(([in_l, in_r], [out_l, out_r])) = audio.stereo_io(IN, OUT) else { return };
        let (level, slow, long, gain) = (&mut self.level, &mut self.slow, &mut self.long, &mut self.gain);
        self.values.each(frames, |range, &[attack, sustain, attack_time, sustain_time, output]| {
            let v = F32x4::splat;
            let factor = |seconds: f32| one_pole(seconds as f64, rate as f64) as f32;
            let (rise, decay) = (factor(attack_time), 1.0 - factor(sustain_time));
            let share = |ratio: F32x4| ((v(DB) * log2x4(ratio) - v(DIFFERENCE.0)) * v(1.0 / (DIFFERENCE.1 - DIFFERENCE.0))).clamp(v(0.0), v(1.0));
            for at in range.clone().step_by(4) {
                let count = (range.end - at).min(4);
                let (l, r) = (F32x4::load_part(in_l, at, count), F32x4::load_part(in_r, at, count));
                let loud = l.abs().max(r.abs()).max(v(FLOOR)).to_array();
                let (mut levels, mut slows, mut longs) = ([1.0; 4], [1.0; 4], [1.0; 4]);
                for k in 0..count {
                    let max = |a: f32, b: f32| if a > b { a } else { b };
                    *level = max(*level * fall, loud[k]);
                    *slow += (*level - *slow) * rise;
                    *slow = if *slow > *level { *level } else { *slow };
                    *long = max(*long * decay, *level);
                    (levels[k], slows[k], longs[k]) = (*level, *slow, *long);
                }
                let levels = F32x4::new(levels);
                let wanted = v(attack) * share(levels / F32x4::new(slows)) + v(sustain) * share(F32x4::new(longs) / levels);
                let mut gains = wanted.to_array();
                for x in &mut gains[..count] {
                    *gain += (*x as f64 - *gain) * smooth;
                    *x = *gain as f32;
                }
                let gains = exp2x4((F32x4::new(gains) + v(output)) * v(1.0 / DB));
                (l * gains).store_part(out_l, at, count);
                (r * gains).store_part(out_r, at, count);
            }
        });
        // After a second of silence the note has ended, however slowly its end is followed.
        if self.rest.check(&[in_l, in_r], || *level <= FLOOR) {
            self.reset();
        }
    }

    fn reset(&mut self) {
        (self.level, self.slow, self.long, self.gain) = (FLOOR, FLOOR, FLOOR, 0.0);
    }

    fn can_sleep(&self) -> bool {
        self.rest.resting()
    }
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use soraoto_plugin_sdk::testing::{promises, Rig};
    use std::vec::Vec;

    /// A note that starts at 4800, holds for 300 ms and then falls with a time constant of 100 ms.
    fn note(level: f32) -> Vec<f32> {
        (0..48000).map(|i| match i {
            0..4800 => 0.0,
            4800..19200 => level * (i as f32 * 0.2).sin(),
            _ => level * (i as f32 * 0.2).sin() * (-((i - 19200) as f32) / 4800.0).exp(),
        }).collect()
    }
    /// Gain in dB around a sample.
    fn gain(ids: &[(u32, f32)], level: f32, at: usize) -> f32 {
        let x = note(level);
        let y = &Rig::<Enveloper>::new(48000.0).with(&[(1, 0.0)]).with(ids).run(&[(IN, &[x.clone(), x.clone()])], OUT)[0];
        let power = |x: &[f32]| x[at..at + 64].iter().map(|v| v * v).sum::<f32>();
        10.0 * (power(y) / power(&x)).log10()
    }

    #[test]
    fn the_start_and_the_end_have_their_gains_at_any_level() {
        for level in [0.9, 0.02] {
            let start = |at| gain(&[(1, 9.0), (3, 0.03)], level, at);
            assert!((start(4800 + 200) - 9.0).abs() < 0.5 && start(14000).abs() < 0.01 && start(30000).abs() < 0.01, "{} {}", start(5000), start(14000));
            let end = |at| gain(&[(2, -12.0), (4, 1.0)], level, at);
            assert!(end(5000).abs() < 0.01 && end(14000).abs() < 0.01, "{} {}", end(5000), end(14000));
            assert!((end(19200 + 13000) + 12.0).abs() < 0.5, "{}", end(19200 + 13000));
        }
    }

    #[test]
    fn a_steady_low_note_stays_as_it_is() {
        let x: Vec<f32> = (0..96000).map(|i| 0.5 * (core::f32::consts::TAU * 45.0 * i as f32 / 48000.0).sin()).collect();
        let y = &Rig::<Enveloper>::new(48000.0).with(&[(1, 24.0), (2, 24.0)]).run(&[(IN, &[x.clone(), x.clone()])], OUT)[0];
        assert!(y[48000..].iter().zip(&x[48000..]).all(|(a, b)| (a - b).abs() < 1e-3));
    }

    #[test]
    fn keeps_its_promises() {
        promises::<Enveloper>(&[], IN, OUT, 3.0);
        promises::<Enveloper>(&[(1, 24.0), (2, 24.0), (3, 0.2), (4, 2.0), (5, 12.0)], IN, OUT, 100.0);
        promises::<Enveloper>(&[(1, -24.0), (2, -24.0), (3, 0.001), (4, 0.02)], IN, OUT, 2.0);
    }
}
