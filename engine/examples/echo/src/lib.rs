//! Example effect: a stereo feedback delay whose line is allocated for the sample rate.
#![no_std]
use soraoto_dsp::delay::DelayLine;
use soraoto_plugin_sdk::{export_plugin, include_metadata, Audio, Buffer, Change, Config, Heap, Metadata, Plugin};

include_metadata!();
export_plugin!(Echo);

const IN: u32 = 1;
const OUT: u32 = 2;
const MAX_SECONDS: f32 = 1.0;

struct Echo {
    sample_rate: f32,
    delay: usize,
    feedback: Change,
    mix: Change,
    lines: [(DelayLine, Buffer<f32>); 2],
}

fn line_len(config: &Config) -> usize {
    DelayLine::len_for((MAX_SECONDS * config.sample_rate) as usize + 1)
}

impl Plugin for Echo {
    const METADATA: &'static Metadata = &METADATA;

    fn heap_bytes(config: &Config) -> usize {
        2 * Heap::bytes::<f32>(line_len(config))
    }

    fn new(config: &Config, heap: &mut Heap) -> Self {
        let len = line_len(config);
        let zero = Change { value: 0.0, end: 0.0 };
        Self { sample_rate: config.sample_rate, delay: 1, feedback: zero, mix: zero, lines: [(); 2].map(|_| (DelayLine::new(len), heap.take(len))) }
    }

    fn set_param(&mut self, index: usize, change: Change) {
        match index {
            0 => self.delay = ((change.value * self.sample_rate + 0.5) as usize).max(1),
            1 => self.feedback = change,
            _ => self.mix = change,
        }
    }

    fn process(&mut self, audio: &mut Audio) {
        let frames = audio.frames();
        let ramp = |c: Change, i: usize| c.value + (c.end - c.value) * (i as f32 / frames as f32);
        let Some((inputs, outputs)) = audio.stereo_io(IN, OUT) else { return };
        for ((input, output), (line, buffer)) in inputs.into_iter().zip(outputs).zip(&mut self.lines) {
            for i in 0..frames {
                let delayed = line.read(buffer, self.delay);
                line.push(buffer, input[i] + delayed * ramp(self.feedback, i));
                output[i] = input[i] + delayed * ramp(self.mix, i);
            }
        }
        self.feedback.value = self.feedback.end;
        self.mix.value = self.mix.end;
    }

    fn reset(&mut self) {
        self.lines.iter_mut().for_each(|(_, buffer)| buffer.fill(0.0));
    }

    /// Repeats until the feedback has fallen by 100 dB.
    fn tail(&self) -> i64 {
        let repeats = if self.feedback.end > 0.0 { soraoto_dsp::math::ln(1e-5) / soraoto_dsp::math::ln(self.feedback.end) } else { 0.0 };
        self.delay as i64 * (repeats as i64 + 1)
    }
}
