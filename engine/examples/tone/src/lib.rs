//! Example instrument: sixteen sine voices, four partials of each computed at once.
#![no_std]
use soraoto_dsp::{math, simd::F32x4};
use soraoto_plugin_sdk::{export_plugin, include_metadata, Audio, Buffer, Change, Config, Event, Heap, Metadata, Plugin};

include_metadata!();
export_plugin!(Tone);

const OUT: u32 = 2;

#[derive(Copy, Clone)]
struct Voice {
    id: u64,
    /// Turns per sample and the current position in turns.
    step: f32,
    phase: f32,
    amplitude: f32,
    held: bool,
}

const IDLE: Voice = Voice { id: 0, step: 0.0, phase: 0.0, amplitude: 0.0, held: false };

struct Tone {
    sample_rate: f32,
    level: Change,
    decay: f32,
    square: bool,
    voices: [Voice; 16],
    mix: Buffer<f32>,
}

impl Tone {
    fn idle(&self) -> bool {
        self.voices.iter().all(|v| v.amplitude == 0.0)
    }
}

impl Plugin for Tone {
    const METADATA: &'static Metadata = &METADATA;

    fn heap_bytes(config: &Config) -> usize {
        Heap::bytes::<f32>(config.max_frames as usize)
    }

    fn new(config: &Config, heap: &mut Heap) -> Self {
        let mix = heap.take(config.max_frames as usize);
        Self { sample_rate: config.sample_rate, level: Change { value: 0.0, end: 0.0 }, decay: 0.0, square: false, voices: [IDLE; 16], mix }
    }

    fn set_param(&mut self, index: usize, change: Change) {
        match index {
            0 => self.level = change,
            1 => self.decay = math::exp(-6.9 / (change.value * self.sample_rate)),
            _ => self.square = change.value >= 0.5,
        }
    }

    fn event(&mut self, event: Event) {
        match event {
            Event::NoteOn { id, pitch, velocity, .. } => {
                // Takes an idle voice, or the quietest one.
                let quietest = (0..self.voices.len()).fold(0, |a, b| if self.voices[b].amplitude < self.voices[a].amplitude { b } else { a });
                self.voices[quietest] = Voice { id, step: math::pitch_to_hz(pitch) / self.sample_rate, phase: 0.0, amplitude: velocity, held: true };
            }
            Event::NoteOff { id, .. } => self.voices.iter_mut().filter(|v| v.id == id).for_each(|v| v.held = false),
            _ => {}
        }
    }

    fn process(&mut self, audio: &mut Audio) {
        let frames = audio.frames();
        let mix = &mut self.mix[..frames];
        mix.fill(0.0);
        // Partials 1, 3, 5, 7: enough for a band-limited soft square.
        let partials = F32x4::new([1.0, 3.0, 5.0, 7.0]) * F32x4::splat(core::f32::consts::TAU);
        let weights = F32x4::new(if self.square { [1.0, 0.333, 0.2, 0.143] } else { [1.0, 0.0, 0.0, 0.0] });
        for v in self.voices.iter_mut().filter(|v| v.amplitude != 0.0) {
            for out in mix.iter_mut() {
                *out += (math::sinx4(partials * F32x4::splat(v.phase)) * weights).sum() * v.amplitude;
                v.phase += v.step;
                if v.phase >= 1.0 {
                    v.phase -= 1.0;
                }
                if !v.held {
                    v.amplitude *= self.decay;
                    // Decided per sample, so that the sound does not depend on the division into segments.
                    if v.amplitude < 1e-5 {
                        v.amplitude = 0.0;
                    }
                }
            }
            if v.amplitude == 0.0 {
                *v = IDLE;
            }
        }
        let slope = (self.level.end - self.level.value) / frames as f32;
        if let Some([left, right]) = audio.stereo_output(OUT) {
            for i in 0..frames {
                left[i] = mix[i] * (self.level.value + slope * i as f32);
            }
            right.copy_from_slice(left);
        }
        self.level.value = self.level.end;
    }

    fn reset(&mut self) {
        self.voices = [IDLE; 16];
    }

    fn can_sleep(&self) -> bool {
        self.idle()
    }
}
