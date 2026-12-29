//! Runs a plugin natively, without the ABI, for the tests of its crate.
extern crate std;
use crate::{
    audio::{Audio, Buses, StereoBus},
    params::constant,
    Config, Heap, Plugin,
};
use std::{vec, vec::Vec};

const FRAMES: usize = 128;
pub type Stereo = [Vec<f32>; 2];

pub struct Rig<P: Plugin> {
    pub plugin: P,
    /// Sample of the song at the next block.
    pub at: i64,
    _heap: Vec<u128>,
}

impl<P: Plugin> Rig<P> {
    /// Every parameter has its default.
    pub fn new(sample_rate: f32) -> Self {
        let config = Config { sample_rate, max_frames: FRAMES as u32, offline: true, editor: false, state_bytes: 0, spare_bytes: 0, fixed: [&[]; 11] };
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
        let frames = inputs[0].1[0].len();
        let mut out = [vec![0.0; frames], vec![0.0; frames]];
        for at in (0..frames).step_by(FRAMES) {
            // The plugin only reads its inputs.
            let bus = |(id, c): &(u32, &Stereo)| StereoBus { id: *id, channels: [0, 1].map(|i| c[i][at..].as_ptr().cast_mut()) };
            let inputs: Vec<_> = inputs.iter().map(bus).collect();
            let output = [StereoBus { id: output, channels: [0, 1].map(|i| out[i][at..].as_mut_ptr()) }];
            self.plugin.position(self.at + at as i64);
            self.plugin.process(&mut Audio { inputs: Buses::Stereo(&inputs), outputs: Buses::Stereo(&output), offset: 0, frames: FRAMES.min(frames - at) });
        }
        self.at += frames as i64;
        out
    }
}
