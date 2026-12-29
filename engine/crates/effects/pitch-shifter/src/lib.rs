//! Pitch shifter: reads a delay line faster or slower than it is written. Before the reader runs out of line it jumps to
//! a place that looks alike, and fades over. Left and right move together, so the stereo image stays.
#![no_std]
use soraoto_dsp::{
    delay::{cubic_at, DelayLine},
    math::exp2,
    math64::{floor, sqrt},
    rest::{peak, Rest, SILENCE},
    simd::F32x4,
    svf::{Svf, Tuning},
};
use soraoto_plugin_sdk::{include_metadata, Audio, Buffer, Change, Config, Heap, Metadata, Plugin, Values};

include_metadata!();

const IN: u32 = 1;
const OUT: u32 = 2;
/// Index of the parameter and its largest value.
const WINDOW: usize = 2;
const MAX_WINDOW: f32 = 0.1;
/// The search first compares averages of this many samples.
const COARSE: usize = 4;
/// Damping of the two parts of a low pass of 24 dB per octave without a peak.
const STEEP: [f32; 2] = [1.847_759, 0.765_366_9];
/// Samples that the curve between samples needs beside its place.
const EDGE: usize = 4;

/// A line whose samples are written twice, so that any run of it is in one piece.
struct Twice {
    buffer: Buffer<f32>,
    len: usize,
    /// Where the next sample goes.
    at: usize,
}

impl Twice {
    #[inline(always)]
    fn push(&mut self, x: f32) {
        (self.buffer[self.at], self.buffer[self.at + self.len]) = (x, x);
        self.at = (self.at + 1) & (self.len - 1);
    }
    /// `count` samples, the first one `delay` samples older than the newest.
    fn run(&self, delay: usize, count: usize) -> &[f32] {
        let from = (self.at + 2 * self.len - 1 - delay) & (self.len - 1);
        &self.buffer[from..from + count]
    }
    /// How alike two runs are, times the energy of the first, and the energy of the second.
    fn compare(&self, a: usize, b: usize, count: usize) -> (f32, f32) {
        let (a, b) = (self.run(a, count).as_chunks::<4>().0, self.run(b, count).as_chunks::<4>().0);
        let mut sums = [F32x4::splat(0.0); 4];
        for (a, b) in a.chunks_exact(2).zip(b.chunks_exact(2)) {
            let [a0, a1, b0, b1] = [a[0], a[1], b[0], b[1]].map(F32x4::new);
            sums = [sums[0] + a0 * b0, sums[1] + a1 * b1, sums[2] + b0 * b0, sums[3] + b1 * b1];
        }
        ((sums[0] + sums[1]).sum(), (sums[2] + sums[3]).sum())
    }
    /// The delay among `delays` whose run is most like the one at `like`.
    fn search(&self, like: usize, delays: impl Iterator<Item = usize>, count: usize) -> usize {
        let (mut best, mut most) = (None, f32::MIN);
        for delay in delays {
            let (both, own) = self.compare(like, delay, count);
            let score = both * both.abs() / (own + 1e-20);
            if best.is_none() || score > most {
                (best, most) = (Some(delay), score);
            }
        }
        best.unwrap_or(like)
    }
}

/// Lengths that follow from the window, in samples.
#[derive(Copy, Clone)]
struct Lengths {
    window: usize,
    /// The reader stays between these delays.
    low: usize,
    high: usize,
    /// The delay in the middle, which is reported.
    middle: usize,
}

impl Lengths {
    fn new(seconds: f32, sample_rate: f32) -> Self {
        // A quarter of it is still whole blocks of the search.
        let window = (seconds * sample_rate) as usize / 128 * 128;
        let low = window / 4 + EDGE;
        Self { window, low, high: low + window, middle: low + window / 2 }
    }
}

fn line_len(config: &Config) -> usize {
    DelayLine::len_for(Lengths::new(MAX_WINDOW, config.sample_rate).window * 5 / 2)
}

pub struct PitchShifter {
    sample_rate: f32,
    values: Values<4>,
    lengths: Lengths,
    line: DelayLine,
    /// The original left and right, and what is read.
    buffers: [Buffer<f32>; 4],
    /// Both sides together, and averages of it.
    both: Twice,
    coarse: Twice,
    sum: f32,
    summed: usize,
    /// Keep out what would lie above half the sample rate. They run all the time, so that they are ready when needed.
    filters: [Svf; 2],
    /// Delay of the reader, and of the one that fades out.
    delay: f64,
    old: f64,
    /// Samples of the fade, and how many of them are left.
    fade: usize,
    left: usize,
    /// How alike the two places are, 0..1.
    alike: f32,
    rest: Rest,
}

impl PitchShifter {
    /// Fades over to another delay.
    fn jump(&mut self, to: f64, ratio: f64) {
        let count = self.lengths.window / 2;
        let around = |delay: f64| (if delay > 0.0 { delay } else { 0.0 }) as usize + count / 2;
        let (both, own) = self.both.compare(around(self.delay), around(to), count);
        let (_, first) = self.both.compare(around(to), around(self.delay), count);
        self.alike = (both as f64 / sqrt(own as f64 * first as f64 + 1e-30)) as f32;
        self.alike = self.alike.clamp(0.0, 1.0);
        (self.old, self.delay) = (self.delay, to);
        let speed = (ratio - 1.0).abs();
        self.fade = (self.lengths.window as f64 / 4.0 / if speed > 1.0 { speed } else { 1.0 }) as usize;
        self.left = self.fade;
    }

    /// Looks for the place to go on from, half a window to a whole one away.
    fn seek(&mut self, older: bool, ratio: f64) {
        let window = self.lengths.window;
        let (from, count) = (self.delay as usize, window / 2);
        let centre = from + count / 2;
        let place = |jump: usize| if older { centre + jump } else { (centre - count / 2).saturating_sub(jump) + count / 2 };
        // The averages hide what is too fast for a step of four samples.
        let steps = window / 2 / COARSE..=window / COARSE;
        let near = self.coarse.search(centre / COARSE, steps.map(|j| place(j * COARSE) / COARSE), count / COARSE);
        let away = (near * COARSE).abs_diff(centre / COARSE * COARSE);
        let near = place(away.clamp(window / 2, window));
        let exact = self.both.search(centre, (near.max(count / 2 + COARSE) - COARSE..=near + COARSE).filter(|p| *p >= count / 2), count);
        self.jump(self.delay + exact as f64 - centre as f64, ratio);
    }
}

impl Plugin for PitchShifter {
    const METADATA: &'static Metadata = &METADATA;

    fn heap_bytes(config: &Config) -> usize {
        let len = line_len(config);
        4 * Heap::bytes::<f32>(len) + Heap::bytes::<f32>(2 * len) + Heap::bytes::<f32>(2 * len / COARSE)
    }

    fn new(config: &Config, heap: &mut Heap) -> Self {
        let (len, lengths) = (line_len(config), Lengths::new(0.05, config.sample_rate));
        Self {
            sample_rate: config.sample_rate,
            values: Values::default(),
            lengths,
            line: DelayLine::new(len),
            buffers: core::array::from_fn(|_| heap.take(len)),
            both: Twice { buffer: heap.take(2 * len), len, at: 0 },
            coarse: Twice { buffer: heap.take(2 * len / COARSE), len: len / COARSE, at: 0 },
            sum: 0.0,
            summed: 0,
            filters: Default::default(),
            delay: lengths.middle as f64,
            old: 0.0,
            fade: 1,
            left: 0,
            alike: 0.0,
            rest: Rest::new(config.sample_rate),
        }
    }

    fn set_param(&mut self, index: usize, change: Change) {
        self.values.set(index, change);
        if index == WINDOW {
            self.lengths = Lengths::new(change.value, self.sample_rate);
            (self.delay, self.left) = (self.lengths.middle as f64, 0);
        }
    }

    fn process(&mut self, audio: &mut Audio) {
        let (frames, rate) = (audio.frames(), self.sample_rate);
        let Some(([in_l, in_r], [out_l, out_r])) = audio.stereo_io(IN, OUT) else { return };
        let mut values = core::mem::take(&mut self.values);
        values.each(frames, |range, &[pitch, fine, _, mix]| {
            let ratio = exp2((pitch + fine * 0.01) * (1.0 / 12.0)) as f64;
            let Lengths { low, high, middle, .. } = self.lengths;
            let still = pitch + fine * 0.01 == 0.0;
            let up = ratio > 1.0;
            let tunings = STEEP.map(|k| Tuning::new(0.47 * rate / if up { ratio as f32 } else { 1.0 }, k, rate));
            let most = (self.buffers[0].len() - 2 * EDGE) as f64;
            for i in range {
                let mut x = F32x4::new([in_l[i], in_r[i], 0.0, 0.0]);
                for (f, t) in self.filters.iter_mut().zip(&tunings) {
                    [x, ..] = f.run(t, x);
                }
                let [low_l, low_r, ..] = x.to_array();
                let (l, r) = if up { (low_l, low_r) } else { (in_l[i], in_r[i]) };
                for (b, x) in self.buffers.iter_mut().zip([in_l[i], in_r[i], l, r]) {
                    self.line.write(b, x);
                }
                self.line.advance();
                // Uneven, so that opposite sides do not cancel.
                let both = l + 0.5 * r;
                self.both.push(both);
                self.sum += both;
                self.summed += 1;
                if self.summed == COARSE {
                    self.coarse.push(self.sum * (1.0 / COARSE as f32));
                    (self.sum, self.summed) = (0.0, 0);
                }
                if self.left == 0 {
                    if still {
                        if self.delay != middle as f64 {
                            self.jump(middle as f64, ratio);
                        }
                    } else if self.delay < low as f64 {
                        self.seek(true, ratio);
                    } else if self.delay > high as f64 {
                        self.seek(false, ratio);
                    }
                }
                let [.., wet_l, wet_r] = &self.buffers;
                let (old, new) = (place(self.old, most), place(self.delay, most));
                let [a_l, a_r, b_l, b_r] = cubic_at(&self.line, [wet_l, wet_r, wet_l, wet_r], [old.0, old.0, new.0, new.0], F32x4::new([old.1, old.1, new.1, new.1])).to_array();
                let (mut l, mut r) = (b_l, b_r);
                if self.left > 0 {
                    let a = self.left as f32 / self.fade as f32;
                    let b = 1.0 - a;
                    // Keeps the level: places that are alike add up, others only by their power.
                    let even = 1.0 / F32x4::splat(a * a + b * b + 2.0 * a * b * self.alike).sqrt().to_array()[0];
                    (l, r) = ((a_l * a + b_l * b) * even, (a_r * a + b_r * b) * even);
                    self.left -= 1;
                }
                self.old += 1.0 - ratio;
                self.delay += 1.0 - ratio;
                let [dry_l, dry_r, ..] = &self.buffers;
                out_l[i] = self.line.read(dry_l, middle + 1) * (1.0 - mix) + l * mix;
                out_r[i] = self.line.read(dry_r, middle + 1) * (1.0 - mix) + r * mix;
            }
        });
        self.values = values;
        let settled = || self.buffers.iter().all(|b| peak(b) < SILENCE) && self.filters.iter().all(|f| f.peak() < SILENCE);
        if self.rest.check(&[in_l, in_r], settled) {
            self.reset();
        }
    }

    fn reset(&mut self) {
        self.buffers.iter_mut().for_each(|b| b.fill(0.0));
        self.both.buffer.fill(0.0);
        self.coarse.buffer.fill(0.0);
        self.filters = Default::default();
        (self.sum, self.summed, self.left, self.delay) = (0.0, 0, 0, self.lengths.middle as f64);
    }

    fn latency(&self) -> i32 {
        self.lengths.middle as i32
    }

    /// What the reader may still have before it.
    fn tail(&self) -> i64 {
        self.lengths.window as i64
    }

    fn can_sleep(&self) -> bool {
        self.rest.resting()
    }
}

/// Whole samples of a delay inside the line, and what is over them.
#[inline(always)]
fn place(delay: f64, most: f64) -> (usize, f32) {
    let delay = if delay < 1.0 { 1.0 } else if delay > most { most } else { delay };
    let whole = floor(delay);
    (whole as usize, (delay - whole) as f32)
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use soraoto_plugin_sdk::testing::{power, promises, sine, Rig};
    use std::vec::Vec;

    fn run(x: &[Vec<f32>; 2], ids: &[(u32, f32)]) -> [Vec<f32>; 2] {
        Rig::<PitchShifter>::new(48000.0).with(ids).run(&[(IN, x)], OUT)
    }

    #[test]
    fn without_a_shift_it_is_only_late() {
        let x = sine(440.0, 0.5, 9600);
        for window in [0.02, 0.05, 0.1] {
            let late = Lengths::new(window, 48000.0).middle;
            assert_eq!(Rig::<PitchShifter>::new(48000.0).with(&[(3, window)]).plugin.latency() as usize, late);
            for mix in [0.0, 1.0] {
                assert_eq!(run(&x, &[(3, window), (4, mix)])[0][late..], x[0][..9600 - late]);
            }
        }
    }

    #[test]
    fn moves_a_tone_without_a_change_of_its_level() {
        for semitones in [-24.0f32, -12.0, -5.0, 0.1, 7.0, 12.0, 24.0] {
            for window in [0.03, 0.05, 0.1] {
                let [y, _] = run(&sine(440.0, 0.5, 96000), &[(1, semitones), (3, window)]);
                let hz = 440.0 * 2f64.powf(semitones as f64 / 12.0);
                let end = &y[48000..];
                let (tone, all) = (power(end, hz), (end.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / end.len() as f64 * 2.0).sqrt());
                std::println!("{semitones} st, {window} s: {tone:.3} of {all:.3}");
                assert!((tone - 0.5).abs() < 0.03 && all < 0.52, "{semitones} st, {window} s: {tone} of {all}");
            }
        }
    }

    #[test]
    fn keeps_the_level_of_chords_and_noise() {
        let chord: Vec<f32> = (0..96000).map(|i| [220.0f32, 277.18, 329.63].iter().map(|hz| 0.2 * (core::f32::consts::TAU * (hz * i as f32 / 48000.0).fract()).sin()).sum()).collect();
        let mut seed = 1u32;
        let noise: Vec<f32> = (0..96000).map(|_| { seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223); seed as f32 / u32::MAX as f32 - 0.5 }).collect();
        let level = |x: &[f32]| 10.0 * (x[24000..].iter().map(|v| v * v).sum::<f32>()).log10();
        for (name, x, most) in [("chord", chord, 1.0), ("noise", noise, 1.6)] {
            for semitones in [-7.0, -0.5, 0.5] {
                let c = level(&run(&[x.clone(), x.clone()], &[(1, semitones)])[0]) - level(&x);
                std::println!("{name} {semitones}: {c:.2} dB");
                assert!(c.abs() < most, "{name} {semitones}: {c} dB");
            }
        }
    }

    #[test]
    fn what_leaves_the_range_does_not_fold_back() {
        // Two octaves up, 9 kHz would come back as 12 kHz.
        let y = &run(&sine(9000.0, 0.5, 48000), &[(1, 24.0)])[0];
        assert!(power(&y[24000..], 12000.0) < 0.06, "{}", power(&y[24000..], 12000.0));
    }

    #[test]
    fn left_and_right_stay_together() {
        let [x, _] = sine(300.0, 0.5, 48000);
        let turned: Vec<f32> = x.iter().map(|v| -v).collect();
        let [l, r] = run(&[x, turned], &[(1, 5.0)]);
        assert!(l.iter().zip(&r).all(|(l, r)| l == &-r) && peak(&l[24000..]) > 0.4);
    }

    #[test]
    fn stays_whole_while_the_pitch_and_the_window_jump() {
        for rate in [44100.0, 48000.0, 96000.0] {
            let (x, mut rig) = (sine(330.0, 0.5, 700), Rig::<PitchShifter>::new(rate));
            for i in 0..200 {
                let pitch = [24.0, -24.0, 0.1, 0.0, 12.0, -0.1][i % 6];
                rig = rig.with(&[(1, pitch)]);
                if i % 7 == 0 {
                    rig = rig.with(&[(3, [0.02, 0.1, 0.05][i / 7 % 3])]);
                }
                let y = rig.run(&[(IN, &x)], OUT);
                assert!(y.iter().flatten().all(|v| v.abs() < 1.5), "{rate} Hz, {i}");
            }
            // Back at no shift it finds the place where it is only late.
            let mut rig = rig.with(&[(1, 0.0)]);
            let (late, long) = (rig.plugin.latency() as usize, sine(330.0, 0.5, 48000));
            assert_eq!(rig.run(&[(IN, &long)], OUT)[0][24000..], long[0][24000 - late..48000 - late], "{rate} Hz");
        }
    }

    #[test]
    fn keeps_its_promises() {
        promises::<PitchShifter>(&[], IN, OUT, 2.0);
        for (pitch, window, mix) in [(-24.0, 0.1, 1.0), (24.0, 0.02, 1.0), (12.0, 0.05, 0.5), (-0.1, 0.03, 1.0)] {
            promises::<PitchShifter>(&[(1, pitch), (3, window), (4, mix)], IN, OUT, 3.0);
        }
    }
}
