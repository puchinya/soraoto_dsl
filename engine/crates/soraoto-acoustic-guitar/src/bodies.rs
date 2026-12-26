//! How eight guitar bodies answer a push at the bridge: computed, not recorded. Each has 6144 samples at 48 kHz for the
//! left microphone and as many for the right one. The program that made them is `tools/generate_body_irs.py` of the origin.
use crate::profile::BodyWood;

pub const BODY_IR_LEN: usize = 6144;
const BYTES: usize = 2 * 2 * BODY_IR_LEN;
/// Little-endian 16-bit numbers: the four models in rosewood, then in mahogany.
static SAMPLES: &[u8; 8 * BYTES] = include_bytes!("../bodies.i16");
const SCALES: [f32; 8] = [7.131_03e-6, 6.510_69e-6, 8.936_578e-6, 4.559_481e-6, 6.071_993_7e-6, 5.236_25e-6, 6.321_316e-6, 5.342_284_5e-6];

pub struct Body {
    pub scale: f32,
    samples: &'static [u8],
}

impl Body {
    /// `id` counts the models from 1.
    pub fn new(id: u32, wood: BodyWood) -> Self {
        let at = (id as usize - 1) + if wood == BodyWood::Mahogany { 4 } else { 0 };
        Self { scale: SCALES[at], samples: &SAMPLES[at * BYTES..][..BYTES] }
    }
    pub fn sample(&self, side: usize, n: usize) -> i16 {
        let at = 2 * (side * BODY_IR_LEN + n);
        i16::from_le_bytes([self.samples[at], self.samples[at + 1]])
    }
}
