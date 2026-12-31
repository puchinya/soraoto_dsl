//! Runs a plugin natively, without the ABI, for the tests of its crate.
extern crate std;
use crate::{
    audio::{Audio, Buses, StereoBus},
    params::constant,
    Config, Heap, Place, Plugin,
};
use std::{f64::consts::TAU, vec, vec::Vec};

const FRAMES: usize = 128;
pub type Stereo = [Vec<f32>; 2];

pub struct Rig<P: Plugin> {
    pub plugin: P,
    /// Sample of the song at the next block.
    pub at: i64,
    _heap: Vec<u128>,
}

/// A tone at 48 kHz on both sides.
pub fn sine(hz: f64, level: f32, frames: usize) -> Stereo {
    let x: Vec<f32> = (0..frames).map(|i| level * (TAU * hz * i as f64 / 48000.0).sin() as f32).collect();
    [x.clone(), x]
}

/// Level of one tone in a sound at 48 kHz.
pub fn power(x: &[f32], hz: f64) -> f64 {
    let (s, c) = x.iter().enumerate().fold((0.0, 0.0), |(s, c), (i, v)| {
        let (a, b) = (TAU * hz * i as f64 / 48000.0).sin_cos();
        (s + *v as f64 * a, c + *v as f64 * b)
    });
    (s * s + c * c).sqrt() * 2.0 / x.len() as f64
}

/// The loudest tone up to 20 kHz that is no overtone of a full sine, in dB against the sine. `hz` is a multiple of 50, so
/// that every overtone and everything folded back lies on a multiple of 50 Hz.
pub fn folded<P: Plugin>(ids: &[(u32, f32)], input: u32, output: u32, hz: f64) -> f64 {
    let [l, _] = Rig::<P>::new(48000.0).with(ids).run(&[(input, &sine(hz, 1.0, 96000))], output);
    let end = &l[96000 - 9600..];
    let worst = (1..400).map(|k| k as f64 * 50.0).filter(|f| f % hz != 0.0).map(|f| power(end, f)).fold(0.0, f64::max);
    20.0 * (worst / power(end, hz)).log10()
}

/// Checks what every effect promises with these values, on a sound that starts and stops: the output is finite and below
/// `most`, it does not depend on the lengths of the blocks, and after the sound it is exactly 0 and rests.
pub fn promises<P: Plugin>(ids: &[(u32, f32)], input: u32, output: u32, most: f32) {
    let rig = || Rig::<P>::new(48000.0).with(ids);
    let mut seed = 1u32;
    let x: Vec<f32> = (0..9600).map(|i| {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        let noise = seed as f32 / u32::MAX as f32 - 0.5;
        if i % 4000 < 2500 { (i as f32 * 0.03).sin() * 0.7 + noise * 0.6 } else { noise * 0.001 }
    }).collect();
    let x = [x.clone(), x.iter().map(|v| -0.5 * v).collect()];
    let whole = rig().run(&[(input, &x)], output);
    assert!(whole.iter().flatten().all(|y| y.is_finite() && y.abs() < most), "{ids:?}: {}", whole.iter().flatten().fold(0.0f32, |m, y| m.max(y.abs())));
    let (mut parts, mut at) = (rig(), 0);
    for n in [1, 3, 5, 126, 7, 9458] {
        let part = parts.run(&[(input, &[0, 1].map(|c| x[c][at..at + n].to_vec()))], output);
        assert!((0..2).all(|c| part[c] == whole[c][at..at + n]), "{ids:?}: other blocks, another sound");
        at += n;
    }
    let y = parts.run(&[(input, &[vec![0.0; 480_000], vec![0.0; 480_000]])], output);
    assert!(parts.plugin.can_sleep() && y.iter().all(|c| c[479_000..].iter().all(|v| *v == 0.0)), "{ids:?}: does not rest");
}

impl<P: Plugin> Rig<P> {
    /// Every parameter has its default.
    pub fn new(sample_rate: f32) -> Self {
        Self::with_buses(sample_rate, &[])
    }
    /// A song uses these audio buses. IDs are below 24.
    pub fn with_buses(sample_rate: f32, ids: &[u32]) -> Self {
        let buses: Vec<u8> = std::iter::once(0x80 | ids.len() as u8).chain(ids.iter().flat_map(|id| [&[0xa1, 0x66], &b"bus_id"[..], &[*id as u8]].concat())).collect();
        let mut fixed: [&[u8]; 11] = [&[]; 11];
        fixed[4] = &buses;
        let config = Config { sample_rate, max_frames: FRAMES as u32, offline: true, editor: false, state_bytes: 0, spare_bytes: 0, fixed };
        let bytes = P::heap_bytes(&config);
        let mut heap = vec![0u128; bytes.div_ceil(16)];
        let mut plugin = P::new(&config, &mut Heap { at: heap.as_mut_ptr().cast(), left: bytes });
        P::METADATA.params.iter().enumerate().for_each(|(i, p)| plugin.set_param(i, constant(p.plain(p.default))));
        Self { plugin, at: 0, _heap: heap }
    }

    /// Sets parameters by ID to plain values.
    pub fn with(mut self, values: &[(u32, f32)]) -> Self {
        for (id, value) in values {
            self.plugin.set_param(P::METADATA.index_of(*id).expect("parameter ID"), constant(*value));
        }
        self
    }

    pub fn preset(mut self, id: u32) -> Self {
        let (_, values) = P::METADATA.presets.iter().find(|p| p.0 == id).expect("preset ID");
        P::METADATA.params.iter().zip(*values).enumerate().for_each(|(i, (p, v))| self.plugin.set_param(i, constant(p.plain(*v))));
        self
    }

    /// Renders all of the input, given as bus ID and channels, block by block.
    pub fn run(&mut self, inputs: &[(u32, &Stereo)], output: u32) -> Stereo {
        let [out] = self.run_outputs(inputs, [output]);
        out
    }
    /// The same with several outputs.
    pub fn run_outputs<const N: usize>(&mut self, inputs: &[(u32, &Stereo)], outputs: [u32; N]) -> [Stereo; N] {
        let frames = inputs[0].1[0].len();
        // What the plugin does not write is seen.
        let mut out = [(); N].map(|_| [vec![f32::NAN; frames], vec![f32::NAN; frames]]);
        for at in (0..frames).step_by(FRAMES) {
            // The plugin only reads its inputs.
            let bus = |(id, c): &(u32, &Stereo)| StereoBus { id: *id, channels: [0, 1].map(|i| c[i][at..].as_ptr().cast_mut()) };
            let inputs: Vec<_> = inputs.iter().map(bus).collect();
            let outputs: Vec<_> = outputs.iter().zip(&mut out).map(|(id, o)| StereoBus { id: *id, channels: [0, 1].map(|i| o[i][at..].as_mut_ptr()) }).collect();
            self.plugin.position(Place { sample: self.at + at as i64, beat: None });
            self.plugin.process(&mut Audio { inputs: Buses::Stereo(&inputs), outputs: Buses::Stereo(&outputs), offset: 0, frames: FRAMES.min(frames - at) });
        }
        self.at += frames as i64;
        out
    }
}
