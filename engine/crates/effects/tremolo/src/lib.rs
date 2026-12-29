//! Tremolo and auto pan: a moving volume, computed for four samples at once.
#![no_std]
use soraoto_dsp::{lfo::Lfo, math::sine_turns_x4, rest::Rest, simd::F32x4};
use soraoto_plugin_sdk::{include_metadata, Audio, Change, Config, Heap, Metadata, Place, Plugin, Values};

include_metadata!();

const IN: u32 = 1;
const OUT: u32 = 2;
/// How long the square takes from one side to the other.
const EDGE: f64 = 0.004;

pub struct Tremolo {
    sample_rate: f32,
    values: Values<5>,
    lfo: Lfo,
    rest: Rest,
}

/// -1..1. The sine and the triangle are loudest at phase 0, the square is on in its first half.
#[inline(always)]
fn wave(shape: f32, steep: f32, phase: F32x4) -> F32x4 {
    let v = F32x4::splat;
    match shape as u32 {
        0 => sine_turns_x4(phase + v(0.25)),
        1 => v(4.0) * (phase - phase.floor() - v(0.5)).abs() - v(1.0),
        _ => (sine_turns_x4(phase) * v(steep)).clamp(v(-1.0), v(1.0)),
    }
}

impl Plugin for Tremolo {
    const METADATA: &'static Metadata = &METADATA;

    fn new(config: &Config, _: &mut Heap) -> Self {
        Self { sample_rate: config.sample_rate, values: Values::default(), lfo: Lfo::default(), rest: Rest::new(config.sample_rate) }
    }

    fn set_param(&mut self, index: usize, change: Change) {
        self.values.set(index, change);
    }

    fn position(&mut self, place: Place) {
        self.lfo.place(place);
    }

    fn process(&mut self, audio: &mut Audio) {
        let (frames, sample_rate) = (audio.frames(), self.sample_rate);
        let Some(([in_l, in_r], [out_l, out_r])) = audio.stereo_io(IN, OUT) else { return };
        if self.rest.resting() {
            self.lfo.loosen();
        }
        let now = self.values.get();
        self.lfo.begin(frames, now[0], now[1], sample_rate);
        let lfo = &mut self.lfo;
        self.values.each(frames, |range, &[rate, cycle, shape, depth, spread]| {
            let v = F32x4::splat;
            let step = Lfo::step(rate, cycle, sample_rate);
            let steep = (1.0 / (core::f64::consts::PI * EDGE * step * sample_rate as f64)).max(1.0) as f32;
            let (half, apart) = (v(depth * 0.5), v(spread * 0.5));
            for at in range.clone().step_by(4) {
                let count = (range.end - at).min(4);
                let phase = F32x4::new(core::array::from_fn(|k| if k < count { lfo.next(step) } else { 0.0 }));
                let gain = |phase| v(1.0) - half + half * wave(shape, steep, phase);
                (F32x4::load_part(in_l, at, count) * gain(phase)).store_part(out_l, at, count);
                (F32x4::load_part(in_r, at, count) * gain(phase + apart)).store_part(out_r, at, count);
            }
        });
        if self.rest.check(&[in_l, in_r], || true) {
            self.reset();
        }
    }

    fn reset(&mut self) {
        self.lfo.loosen();
    }

    fn can_sleep(&self) -> bool {
        self.rest.resting()
    }
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use soraoto_plugin_sdk::testing::{promises, Rig, Stereo};
    use std::vec;

    /// The gains over one second, one turn long.
    fn gains(ids: &[(u32, f32)]) -> Stereo {
        Rig::<Tremolo>::new(48000.0).with(&[(1, 1.0), (4, 1.0)]).with(ids).run(&[(IN, &[vec![1.0; 48000], vec![1.0; 48000]])], OUT)
    }

    #[test]
    fn shapes() {
        for (shape, quarters) in [(0.0, [1.0, 0.5, 0.0, 0.5]), (1.0, [1.0, 0.5, 0.0, 0.5]), (2.0, [0.5, 1.0, 0.5, 0.0])] {
            let [l, r] = gains(&[(3, shape)]);
            for (k, want) in quarters.iter().enumerate() {
                assert!((l[k * 12000] - want).abs() < 2e-3, "{shape}, {k}: {}", l[k * 12000]);
            }
            assert_eq!(l, r);
        }
        let [l, _] = gains(&[(3, 2.0)]);
        assert!(l[24000 - 100] > 0.999 && l[24000 + 100] < 0.001 && l[24000 - 90] - l[24000 + 90] > 0.8);
        let [l, _] = gains(&[(4, 0.3)]);
        assert!((l[24000] - 0.7).abs() < 1e-5);
    }

    #[test]
    fn both_sides_take_turns_and_the_place_in_the_song_decides() {
        let [l, r] = gains(&[(5, 1.0)]);
        assert!(l.iter().zip(&r).all(|(l, r)| (l + r - 1.0).abs() < 1e-3));
        let mut late = Rig::<Tremolo>::new(48000.0).with(&[(1, 1.0), (4, 1.0), (2, 0.5)]);
        late.at = 30_000;
        let [part, _] = late.run(&[(IN, &[vec![1.0; 9000], vec![1.0; 9000]])], OUT);
        let [whole, _] = gains(&[(2, 0.5)]);
        assert!(part.iter().zip(&whole[30_000..]).all(|(a, b)| (a - b).abs() < 1e-5));
    }

    #[test]
    fn keeps_its_promises() {
        for shape in 0..3 {
            promises::<Tremolo>(&[(1, 20.0), (3, shape as f32), (4, 1.0), (5, 1.0)], IN, OUT, 1.5);
        }
    }
}
