//! Reverb: pre-delay, six parallel combs, two allpasses, early reflection from the pre-delay.
#![no_std]
use soraoto_dsp::{
    delay::DelayLine,
    rest::{peak, Rest, SILENCE},
};
use soraoto_plugin_sdk::{include_metadata, Audio, Buffer, Change, Config, Heap, Metadata, Plugin, Values};

include_metadata!();

const IN: u32 = 1;
const OUT: u32 = 2;
const MAX_PRE_DELAY: f32 = 0.2;
/// Comb lengths in seconds, before the room size.
const COMBS: [f32; 6] = [0.0297, 0.0371, 0.0411, 0.0437, 0.005, 0.0117];
const ALLPASSES: [f32; 2] = [0.0047, 0.0019];
/// The right allpasses are this many samples shorter.
const SPREAD: [usize; 2] = [7, 5];

/// A loop whose length may change while it runs.
struct Loop {
    at: usize,
    buffer: Buffer<f32>,
}

impl Loop {
    /// Replaces the oldest sample with `f(oldest)`.
    #[inline(always)]
    fn exchange(&mut self, len: usize, f: impl FnOnce(f32) -> f32) -> f32 {
        let buffer = &mut self.buffer[..len];
        if self.at >= buffer.len() {
            self.at = 0;
        }
        let old = buffer[self.at];
        buffer[self.at] = f(old);
        self.at += 1;
        old
    }

    #[inline(always)]
    fn allpass(&mut self, x: f32, len: usize) -> f32 {
        self.exchange(len, |old| x + old * 0.5) - x
    }
}

struct Channel {
    pre: Buffer<f32>,
    combs: [Loop; 6],
    /// Damping filters inside the combs.
    damped: [f32; 6],
    allpasses: [Loop; 2],
}

pub struct Reverb {
    sample_rate: f32,
    values: Values<7>,
    pre: DelayLine,
    channels: [Channel; 2],
    rest: Rest,
}

fn pre_len(sample_rate: f32) -> usize {
    DelayLine::len_for((MAX_PRE_DELAY * sample_rate) as usize + 1)
}
fn comb_len(seconds: f32, room: f32, sample_rate: f32) -> usize {
    ((seconds * (0.72 + room * 0.58) * sample_rate) as usize).max(31)
}
fn allpass_len(i: usize, sample_rate: f32) -> usize {
    ((ALLPASSES[i] * sample_rate) as usize).max([17, 11][i])
}
/// Room for rounding above the longest comb.
fn comb_buffer(i: usize, sample_rate: f32) -> usize {
    comb_len(COMBS[i], 1.0, sample_rate) + 2
}

impl Plugin for Reverb {
    const METADATA: &'static Metadata = &METADATA;

    fn heap_bytes(config: &Config) -> usize {
        let (rate, bytes) = (config.sample_rate, Heap::bytes::<f32>);
        2 * (bytes(pre_len(rate)) + (0..6).map(|i| bytes(comb_buffer(i, rate))).sum::<usize>() + (0..2).map(|i| bytes(allpass_len(i, rate))).sum::<usize>())
    }

    fn new(config: &Config, heap: &mut Heap) -> Self {
        let rate = config.sample_rate;
        let channels = [(); 2].map(|_| Channel {
            pre: heap.take(pre_len(rate)),
            combs: core::array::from_fn(|i| Loop { at: 0, buffer: heap.take(comb_buffer(i, rate)) }),
            damped: [0.0; 6],
            allpasses: core::array::from_fn(|i| Loop { at: 0, buffer: heap.take(allpass_len(i, rate)) }),
        });
        Self { sample_rate: rate, values: Values::default(), pre: DelayLine::new(pre_len(rate)), channels, rest: Rest::new(rate) }
    }

    fn set_param(&mut self, index: usize, change: Change) {
        self.values.set(index, change);
    }

    fn process(&mut self, audio: &mut Audio) {
        let (frames, rate) = (audio.frames(), self.sample_rate);
        let Some(([in_l, in_r], [out_l, out_r])) = audio.stereo_io(IN, OUT) else { return };
        let [left, right] = &mut self.channels;
        let pre = &mut self.pre;
        self.values.each(frames, |range, &[mix, decay, damping, pre_delay, width, early_late, room]| {
            let delay = ((pre_delay * rate) as usize).max(1);
            let lens = COMBS.map(|c| comb_len(c, room, rate));
            let feedback = 0.52 + ((decay - 0.2) / 11.8).clamp(0.0, 1.0) * 0.435;
            // How far the loss in the combs is open for the highs.
            let open = 0.04 + (1.0 - damping) * 0.86;
            let (first, second) = (allpass_len(0, rate), allpass_len(1, rate));
            // A long decay stores more energy. The trim keeps the level of a send independent of it.
            let trim = 0.72 - 0.18 * ((decay - 0.7) / 4.1).clamp(0.0, 1.0);
            for i in range {
                let (l, r) = (pre.read(&left.pre, delay), pre.read(&right.pre, delay));
                pre.write(&mut left.pre, in_l[i]);
                pre.write(&mut right.pre, in_r[i]);
                pre.advance();

                let (mut late_l, mut late_r) = (0.0, 0.0);
                for (c, len) in lens.into_iter().enumerate() {
                    // Alternate combs lean to alternate sides.
                    let (to_l, to_r) = if c % 2 == 1 { (0.13, 0.04) } else { (0.04, 0.13) };
                    let comb = |s: &mut Channel, x: f32| {
                        let damped = &mut s.damped[c];
                        s.combs[c].exchange(len, |old| {
                            *damped += open * (old - *damped);
                            x + *damped * feedback
                        })
                    };
                    late_l += comb(left, l + r * to_l);
                    late_r += comb(right, r + l * to_r);
                }
                let late_l = left.allpasses[0].allpass(late_l / 6.0, first);
                let late_r = right.allpasses[0].allpass(late_r / 6.0, first - SPREAD[0]);
                let late_l = left.allpasses[1].allpass(late_l, second);
                let late_r = right.allpasses[1].allpass(late_r, second - SPREAD[1]);

                let (early_l, early_r) = (l * 0.55 + r * 0.18, r * 0.55 + l * 0.18);
                let (l, r) = (early_l + (late_l - early_l) * early_late, early_r + (late_r - early_r) * early_late);
                let (mid, side) = ((l + r) * 0.5, (l - r) * 0.5 * width);
                out_l[i] = in_l[i] * (1.0 - mix) + (mid + side) * trim * mix;
                out_r[i] = in_r[i] * (1.0 - mix) + (mid - side) * trim * mix;
            }
        });
        let silent = |c: &Channel| c.combs.iter().chain(&c.allpasses).map(|l| &l.buffer).chain([&c.pre]).all(|b| peak(b) < SILENCE);
        if self.rest.check(&[in_l, in_r], || silent(left) && silent(right)) {
            self.clear();
        }
    }

    fn reset(&mut self) {
        self.clear();
        self.channels.iter_mut().flat_map(|c| c.combs.iter_mut().chain(&mut c.allpasses)).for_each(|l| l.at = 0);
    }

    fn tail(&self) -> i64 {
        ((self.values.get()[1] * 1.6 + 0.25) * self.sample_rate) as i64
    }

    fn can_sleep(&self) -> bool {
        self.rest.resting()
    }
}

impl Reverb {
    /// Leaves the loops where they are: later changes of their length depend on it.
    fn clear(&mut self) {
        for c in &mut self.channels {
            c.damped = [0.0; 6];
            c.pre.fill(0.0);
            for l in c.combs.iter_mut().chain(&mut c.allpasses) {
                l.buffer.fill(0.0);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use soraoto_plugin_sdk::testing::Rig;
    use std::vec;

    #[test]
    fn presets_ring_out_and_rest() {
        for (id, _) in METADATA.presets {
            let mut rig = Rig::<Reverb>::new(48000.0).preset(*id);
            let mut click = [vec![0.0; 28160], vec![0.0; 28160]];
            click[0][0] = 0.5;
            let [l, r] = rig.run(&[(IN, &click)], OUT);
            assert!(peak(&l[3200..]) > 1e-5 && peak(&r[3200..]) > 1e-5, "{id}: no tail");
            assert!(!rig.plugin.can_sleep());
            rig.run(&[(IN, &[vec![0.0; 48000 * 30], vec![0.0; 48000 * 30]])], OUT);
            assert!(rig.plugin.can_sleep(), "{id}");
        }
    }

    /// The wet signal of a dense input must stay below the input.
    #[test]
    fn return_level_does_not_depend_on_the_decay() {
        for (id, _) in METADATA.presets {
            let mut rig = Rig::<Reverb>::new(48000.0).preset(*id).with(&[(1, 1.0)]);
            let mut seed = 0x1234_5678u32;
            let noise: vec::Vec<_> = (0..384000)
                .map(|_| {
                    seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                    (seed as f32 / 2f32.powi(31) - 1.0) * 0.08
                })
                .collect();
            let [l, _] = rig.run(&[(IN, &[noise.clone(), noise.clone()])], OUT);
            let rms = |x: &[f32]| (x.iter().map(|v| v * v).sum::<f32>() / x.len() as f32).sqrt();
            let gain = 20.0 * (rms(&l[144000..]) / rms(&noise[144000..])).log10();
            assert!(gain <= -3.0 && peak(&l) < 0.2, "{id}: {gain} dB, peak {}", peak(&l));
        }
    }

    #[test]
    fn the_longest_settings_fit_at_every_rate() {
        for rate in [8000.0, 44100.0, 192000.0, 384000.0] {
            let mut rig = Rig::<Reverb>::new(rate).with(&[(4, 0.2), (7, 1.0)]);
            let [l, _] = rig.run(&[(IN, &[vec![0.1; 100000], vec![0.1; 100000]])], OUT);
            assert!(peak(&l) < 1.0);
        }
    }

    /// Share of the highs in the tail of a click, early and late.
    #[test]
    fn more_damping_ends_the_highs_sooner() {
        let bright = |damping: f32| {
            let mut rig = Rig::<Reverb>::new(48000.0).with(&[(1, 1.0), (2, 3.0), (3, damping), (6, 1.0)]);
            let mut click = [vec![0.0; 28800], vec![0.0; 28800]];
            click[0][0] = 0.5;
            let [l, _] = rig.run(&[(IN, &click)], OUT);
            [&l[4800..9600], &l[19200..24000]].map(|x| x.windows(2).map(|w| (w[1] - w[0]) * (w[1] - w[0])).sum::<f32>() / x.iter().map(|v| v * v).sum::<f32>())
        };
        let all = [0.0, 0.25, 0.5, 0.75, 1.0].map(bright);
        for w in all.windows(2) {
            assert!(w[1][0] < w[0][0] && w[1][1] < w[0][1], "{all:?}");
        }
    }
}
