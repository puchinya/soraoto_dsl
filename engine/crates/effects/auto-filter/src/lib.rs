//! Auto Filter: a state variable filter that an LFO and the level of the sound move. Both sides are computed side by side.
#![no_std]
use soraoto_dsp::{
    lfo::Lfo,
    math::{db_to_gain, exp2, exp2x4, sine_turns_x4, tan_half_turns_x4},
    math64::one_pole,
    rest::{Rest, SILENCE},
    simd::F32x4,
};
use soraoto_plugin_sdk::{include_metadata, Audio, Change, Config, Heap, Metadata, Place, Plugin, Values};

include_metadata!();

const IN: u32 = 1;
const OUT: u32 = 2;
/// Q without resonance, and the octaves by which the full resonance raises it.
const Q: (f32, f32) = (core::f32::consts::FRAC_1_SQRT_2, 4.5);

pub struct AutoFilter {
    sample_rate: f32,
    values: Values<12>,
    lfo: Lfo,
    /// Left and right in the first two lanes.
    state: [F32x4; 2],
    level: f32,
    rest: Rest,
}

impl Plugin for AutoFilter {
    const METADATA: &'static Metadata = &METADATA;

    fn new(config: &Config, _: &mut Heap) -> Self {
        Self { sample_rate: config.sample_rate, values: Values::default(), lfo: Lfo::default(), state: [F32x4::splat(0.0); 2], level: 0.0, rest: Rest::new(config.sample_rate) }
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
        self.lfo.begin(frames, now[3], now[4], sample_rate);
        let ([s1, s2], level, lfo) = (&mut self.state, &mut self.level, &mut self.lfo);
        self.values.each(frames, |range, &[mode, frequency, resonance, rate, cycle, swing, follow, sensitivity, attack, release, spread, mix]| {
            let v = F32x4::splat;
            let step = Lfo::step(rate, cycle, sample_rate);
            let factor = |seconds: f32| one_pole(seconds as f64, sample_rate as f64) as f32;
            let (attack, release, sensitivity) = (factor(attack), factor(release), db_to_gain(sensitivity));
            let k = v(1.0 / (Q.0 * exp2(Q.1 * resonance)));
            let (apart, middle) = (F32x4::new([0.0, spread * 0.5, 0.0, 0.0]), v(frequency / sample_rate));
            let (swing, follow, lowest) = (v(swing / 12.0), follow / 12.0, v(16.0 / sample_rate));
            let (dry, wet) = (v(1.0 - mix), v(mix));
            // How much of the band, the lowpass and the input make the output.
            let (band, low, all) = match mode as u32 {
                0 => (v(0.0), v(1.0), v(0.0)),
                1 => (k, v(0.0), v(0.0)),
                _ => (v(0.0) - k, v(-1.0), v(1.0)),
            };
            for i in range {
                let loud = (if in_l[i].abs() > in_r[i].abs() { in_l[i].abs() } else { in_r[i].abs() }) * sensitivity;
                *level += (loud - *level) * if loud > *level { attack } else { release };
                let open = v(if *level < 1.0 { *level } else { 1.0 } * follow);
                let octaves = swing * sine_turns_x4(v(lfo.next(step)) + apart) + open;
                let g = tan_half_turns_x4((middle * exp2x4(octaves)).clamp(lowest, v(0.45)));
                let x = F32x4::new([in_l[i], in_r[i], 0.0, 0.0]);
                let a1 = v(1.0) / (v(1.0) + g * (g + k));
                let above = x - *s2;
                let v1 = a1 * (*s1 + g * above);
                let v2 = *s2 + g * v1;
                *s1 = v(2.0) * v1 - *s1;
                *s2 = v(2.0) * v2 - *s2;
                let y = band * v1 + low * v2 + all * x;
                [out_l[i], out_r[i], ..] = (x * dry + y * wet).to_array();
            }
        });
        let settled = || *level < SILENCE && [&*s1, &*s2].iter().all(|s| s.abs().to_array().iter().all(|s| *s < SILENCE));
        if self.rest.check(&[in_l, in_r], settled) {
            self.reset();
        }
    }

    fn reset(&mut self) {
        (self.state, self.level) = ([F32x4::splat(0.0); 2], 0.0);
        self.lfo.loosen();
    }

    fn tail(&self) -> i64 {
        (2.0 * self.sample_rate) as i64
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

    /// Level in dB of a steady sine after the filter at 1 kHz without movement.
    fn passes(hz: f32, level: f32, ids: &[(u32, f32)]) -> f32 {
        let x: Vec<f32> = (0..48000).map(|i| level * (core::f32::consts::TAU * (hz * i as f32 / 48000.0).fract()).sin()).collect();
        let [l, _] = Rig::<AutoFilter>::new(48000.0).with(&[(2, 1000.0), (3, 0.0), (6, 0.0)]).with(ids).run(&[(IN, &[x.clone(), x])], OUT);
        20.0 * (l[24000..].iter().fold(0.0f32, |m, y| y.abs().max(m)) / level).log10()
    }

    #[test]
    fn the_three_filters() {
        for (mode, wants) in [(0.0, [0.0, -3.01, -40.0]), (1.0, [-20.0, 0.0, -20.0]), (2.0, [-40.0, -3.01, 0.0])] {
            for (hz, want) in [100.0, 1000.0, 10000.0].into_iter().zip(wants) {
                let got = passes(hz, 0.5, &[(1, mode)]);
                // The warping of the high frequencies makes the upper side steeper.
                assert!((got - want).abs() < 0.2 || (hz > 5000.0 && got < want && got > want - 6.0) || (mode == 1.0 && (got - want).abs() < 3.2), "{mode}, {hz} Hz: {got}");
            }
        }
        assert!((passes(1000.0, 0.1, &[(3, 1.0)]) - 24.08).abs() < 0.3, "{}", passes(1000.0, 0.1, &[(3, 1.0)]));
    }

    #[test]
    fn a_loud_sound_moves_it() {
        // Two octaves up at full level: 4 kHz.
        let heard = |level: f32| passes(4000.0, level, &[(7, 24.0), (8, 0.0), (10, 2.0), (9, 0.0)]);
        assert!((heard(1.0) + 3.0).abs() < 0.3 && heard(0.01) < -22.0, "{} {}", heard(1.0), heard(0.01));
    }

    #[test]
    fn keeps_its_promises() {
        promises::<AutoFilter>(&[], IN, OUT, 3.0);
        for mode in 0..3 {
            promises::<AutoFilter>(&[(1, mode as f32), (2, 20000.0), (3, 1.0), (4, 10.0), (6, 48.0), (7, 60.0), (8, 40.0), (9, 0.0), (10, 0.001), (11, 1.0)], IN, OUT, 40.0);
            promises::<AutoFilter>(&[(1, mode as f32), (2, 20.0), (3, 1.0), (6, 48.0), (7, -60.0)], IN, OUT, 40.0);
        }
    }
}
