//! Sidechain Ducker: turns the main input down while the sidechain is above a fixed level.
#![no_std]
use soraoto_dsp::rest::Rest;
use soraoto_plugin_sdk::{include_metadata, Audio, Change, Config, Heap, Metadata, Plugin, Values};

include_metadata!();

const IN: u32 = 1;
const KEY: u32 = 2;
const OUT: u32 = 3;
/// Level of the sidechain above which the ducker closes.
const THRESHOLD: f32 = 0.025;

pub struct Sidechain {
    sample_rate: f32,
    values: Values<3>,
    envelope: f32,
    gain: f32,
    rest: Rest,
}

/// Steps of -6 dB with straight lines between them.
fn duck_gain(db: f32) -> f32 {
    let steps = -db / 6.0;
    let mut gain = 1.0;
    for _ in 0..steps as u32 {
        gain *= 0.501_187;
    }
    gain * (1.0 - (steps - steps as u32 as f32) * (1.0 - 0.501_187))
}

impl Plugin for Sidechain {
    const METADATA: &'static Metadata = &METADATA;

    fn new(config: &Config, _: &mut Heap) -> Self {
        Self { sample_rate: config.sample_rate, values: Values::default(), envelope: 0.0, gain: 1.0, rest: Rest::new(config.sample_rate) }
    }

    fn set_param(&mut self, index: usize, change: Change) {
        self.values.set(index, change);
    }

    fn process(&mut self, audio: &mut Audio) {
        let frames = audio.frames();
        let Some(([in_l, in_r], key, [out_l, out_r])) = audio.stereo_io_with_key(IN, KEY, OUT) else { return };
        let (mut envelope, mut gain, mut moving) = (self.envelope, self.gain, false);
        self.values.each(frames, |range, [amount, attack, release]| {
            let duck = duck_gain(*amount);
            let attack = 1.0 / (attack * self.sample_rate + 1.0);
            let release = 1.0 / (release * self.sample_rate + 1.0);
            for i in range {
                // An unconnected sidechain is silent.
                let level = key.map_or(0.0, |[l, r]| (l[i].abs() + r[i].abs()) * 0.5);
                envelope += (level - envelope) * if level > envelope { attack } else { release };
                let target = if envelope > THRESHOLD { duck } else { 1.0 };
                let before = gain;
                gain += (target - gain) * if target < gain { attack } else { release };
                moving = gain != before;
                out_l[i] = in_l[i] * gain;
                out_r[i] = in_r[i] * gain;
            }
        });
        (self.envelope, self.gain) = (envelope, gain);
        let [key_l, key_r] = key.unwrap_or([&[]; 2]);
        if self.rest.check(&[in_l, in_r, key_l, key_r], || envelope < 1e-6 && !moving) {
            // The gain keeps its value: in f32 the release stops slightly below 1.
            self.envelope = 0.0;
        }
    }

    fn reset(&mut self) {
        (self.envelope, self.gain) = (0.0, 1.0);
    }

    fn can_sleep(&self) -> bool {
        self.rest.resting()
    }
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use soraoto_plugin_sdk::testing::Rig;
    use std::vec;

    #[test]
    fn ducks_while_the_sidechain_sounds() {
        let level = |v: f32| [vec![v; 24000], vec![v; 24000]];
        let mut rig = Rig::<Sidechain>::new(48000.0).with(&[(1, -12.0)]);
        let [open, _] = rig.run(&[(IN, &level(0.5)), (KEY, &level(0.0))], OUT);
        assert_eq!(open[23999], 0.5);
        let [ducked, _] = rig.run(&[(IN, &level(0.5)), (KEY, &level(0.5))], OUT);
        assert!((ducked[23999] - 0.5 * 0.2512).abs() < 1e-3, "{}", ducked[23999]);
        // Without a sidechain it opens again.
        rig.run(&[(IN, &level(0.5))], OUT);
        let [opened, _] = rig.run(&[(IN, &level(0.5))], OUT);
        assert!(opened[23999] > 0.49);
        rig.run(&[(IN, &[vec![0.0; 480000], vec![0.0; 480000]])], OUT);
        assert!(rig.plugin.can_sleep());
    }
}
