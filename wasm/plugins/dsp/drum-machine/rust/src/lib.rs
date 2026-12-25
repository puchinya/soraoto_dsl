//! Drum machine: nine sounds, each a few sine waves, filtered noise and their envelopes.
#![cfg_attr(not(test), no_std)]
use soraoto_dsp::{rest::SILENCE, simd::F32x4};
use soraoto_plugin_sdk::{export_plugin, include_metadata, Audio, Change, Config, Event, Heap, Metadata, Plugin, Values};

include_metadata!();
export_plugin!(DrumMachine);

const OUT: u32 = 2;
const VOICES: usize = 48;
const SEED: u32 = 0x3141_5926;
/// Partials of a metal plate, relative to its lowest one, and their levels.
const METAL: [f32; 4] = [1.0, 1.4142, 1.732, 2.137];
const METAL_LEVELS: [f32; 4] = [0.46, 0.56 * 0.46, 0.38 * 0.46, 0.23 * 0.46];
const PURE: [f32; 4] = [1.0, 0.0, 0.0, 0.0];

#[derive(Copy, Clone, Debug, Default, PartialEq)]
enum Kind {
    #[default]
    Kick,
    Snare,
    Clap,
    ClosedHat,
    OpenHat,
    Tom,
    Ride,
    Crash,
    Rim,
}

/// General MIDI percussion.
fn kind_of(key: i32) -> Kind {
    match key {
        35 | 36 => Kind::Kick,
        38 | 40 => Kind::Snare,
        39 => Kind::Clap,
        46 => Kind::OpenHat,
        41 | 43 | 45 | 47 | 48 | 50 => Kind::Tom,
        51 | 53 | 59 => Kind::Ride,
        49 | 52 | 55 | 57 => Kind::Crash,
        37 => Kind::Rim,
        _ => Kind::ClosedHat,
    }
}

/// Decay with a soft start and the given speed.
#[inline(always)]
fn decay(t: f32, speed: f32) -> f32 {
    let x = t * speed;
    1.0 / (1.0 + x + x * x * 0.72 + x * x * x * 0.2)
}

/// Parabolic approximation of `sin(2 pi p)` in four lanes, for p >= 0.
#[inline(always)]
fn sine(p: F32x4) -> F32x4 {
    let one = F32x4::splat(1.0);
    let x = (p - p.floor()) * F32x4::splat(2.0) - one;
    let y = F32x4::splat(4.0) * x * (one - x.abs());
    -(F32x4::splat(0.225) * (y * y.abs() - y) + y)
}

fn wrap(x: f32) -> f32 {
    if x >= 1.0 {
        x - 1.0
    } else if x < 0.0 {
        x + 1.0
    } else {
        x
    }
}

/// Linear congruential noise in -1..1. All voices draw from one sequence.
struct Noise(u32);

impl Noise {
    #[inline(always)]
    fn next(&mut self) -> f32 {
        self.0 = self.0.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        ((self.0 >> 8) & 0xff_ffff) as f32 / 8_388_607.5 - 1.0
    }
}

/// A frequency that falls while the sound rings: `(floor + sweep / (1 + t * speed)) * scale`.
#[derive(Copy, Clone, Default)]
struct Glide {
    floor: f32,
    sweep: f32,
    speed: f32,
    scale: f32,
    /// Second sine wave relative to the first.
    ratio: f32,
}

/// Everything a voice needs that depends on the parameters.
#[derive(Copy, Clone)]
struct Sound {
    /// Turns per sample of the three oscillators, unless they glide.
    steps: [f32; 3],
    glide: Option<Glide>,
    /// Levels of the partials of each oscillator, and how many oscillators there are.
    levels: [F32x4; 3],
    oscillators: usize,
    speed: f32,
    /// Smoothing factors of the noise band, its level and the speed of its envelope. No band: no noise.
    band: Option<[f32; 2]>,
    noise: f32,
    noise_speed: f32,
    /// Level on the left and right.
    gain: [f32; 2],
    seconds: f32,
}

#[derive(Copy, Clone)]
struct Voice {
    active: bool,
    kind: Kind,
    id: u64,
    key: i32,
    age: f32,
    velocity: f32,
    /// Random deviation of the pitch, and position between left and right.
    variation: f32,
    pan: f32,
    phases: [f32; 3],
    /// Fast and slow average of the noise. Their difference is the band.
    averages: [f32; 2],
    sound: Sound,
}

impl Voice {
    fn idle() -> Self {
        let zero = F32x4::splat(0.0);
        let sound = Sound { steps: [0.0; 3], glide: None, levels: [zero; 3], oscillators: 0, speed: 0.0, band: None, noise: 0.0, noise_speed: 0.0, gain: [0.0; 2], seconds: 0.0 };
        Self { active: false, kind: Kind::Kick, id: 0, key: 0, age: 0.0, velocity: 0.0, variation: 0.0, pan: 0.0, phases: [0.0; 3], averages: [0.0; 2], sound }
    }

    /// The step of each oscillator has to stay exactly as it is written: an error in the last bit adds up over a long cymbal.
    fn tune(&mut self, kit: usize, tone: f32, punch: f32, rate: f32) {
        // Studio, pop, rock, EDM, lo-fi.
        let of = |values: [f32; 5]| values[kit];
        let vary = |amount: f32| 1.0 + self.variation * amount;
        let band = |low: f32, high: f32| Some([high, low].map(|hz| (6.283_185_3 * hz / rate).clamp(0.0001, 0.96)));
        let levels = |partials: [f32; 4], amounts: [f32; 3]| amounts.map(|a| F32x4::new(partials) * F32x4::splat(a));
        let bright = |kits: [f32; 5], base: f32, amount: f32| of(kits) * (base + amount * tone);
        let s = Sound { steps: [0.0; 3], glide: None, oscillators: 2, gain: [1.0; 2], ..self.sound };
        let mut gain = 1.0;
        let mut s = match self.kind {
            Kind::Kick => {
                let base = of([47.0, 50.0, 44.0, 43.0, 49.0]);
                gain = 1.0 + 0.18 * punch;
                Sound {
                    glide: Some(Glide { floor: base, sweep: of([150.0, 165.0, 138.0, 178.0, 120.0]) - base, speed: 42.0 + 30.0 * punch, scale: vary(0.025), ratio: 0.505 }),
                    levels: levels(PURE, [0.9, 0.16, 0.0]),
                    speed: 7.0 + 4.5 * punch,
                    band: band(1800.0, 7000.0),
                    noise: of([0.06, 0.075, 0.08, 0.11, 0.035]),
                    noise_speed: 95.0,
                    seconds: of([0.56, 0.48, 0.66, 0.42, 0.45]),
                    ..s
                }
            }
            Kind::Snare => {
                let f = of([185.0, 198.0, 174.0, 205.0, 166.0]) * vary(0.035);
                Sound {
                    steps: [f / rate, (f * 1.79) / rate, 0.0],
                    levels: levels(PURE, [0.64 * 0.58, 0.22 * 0.58, 0.0]),
                    speed: 15.5,
                    band: band(of([900.0, 1200.0, 850.0, 1450.0, 650.0]), of([5200.0, 6500.0, 4800.0, 7800.0, 3600.0])),
                    noise: of([0.32, 0.38, 0.34, 0.43, 0.24]) * (0.72 + 0.45 * tone),
                    noise_speed: 20.0,
                    seconds: of([0.38, 0.32, 0.46, 0.29, 0.34]),
                    ..s
                }
            }
            Kind::Clap => Sound {
                oscillators: 0,
                band: band(of([900.0, 1300.0, 1000.0, 1600.0, 650.0]), of([6200.0, 7600.0, 6500.0, 9000.0, 4200.0])),
                noise: of([0.62, 0.68, 0.7, 0.76, 0.48]),
                noise_speed: 24.0,
                seconds: 0.22,
                ..s
            },
            Kind::ClosedHat => {
                let b = bright([1.0, 1.08, 0.94, 1.18, 0.74], 0.86, 0.28);
                let mut levels = levels(METAL_LEVELS, [0.52 * 0.88, 0.29 * 0.88, 0.0]);
                levels[2] = F32x4::new(PURE) * F32x4::splat(0.1 * 0.88);
                Sound {
                    steps: [(6100.0 * b) * vary(0.04) / rate, (8350.0 * b) * vary(-0.03) / rate, (10100.0 * b) / rate],
                    levels,
                    oscillators: 3,
                    speed: of([39.0, 45.0, 34.0, 52.0, 27.0]),
                    band: band(5000.0 * b, 12000.0 * b),
                    noise: 0.12,
                    seconds: of([0.115, 0.095, 0.13, 0.085, 0.15]),
                    ..s
                }
            }
            Kind::OpenHat => {
                let b = bright([1.0, 1.08, 0.95, 1.16, 0.72], 0.86, 0.28);
                Sound {
                    steps: [(5750.0 * b) * vary(0.04) / rate, (7900.0 * b) / rate, 0.0],
                    levels: levels(METAL_LEVELS, [0.64 * 0.82, 0.27 * 0.82, 0.0]),
                    speed: of([6.2, 7.4, 5.4, 8.5, 4.5]),
                    band: band(4300.0 * b, 11500.0 * b),
                    noise: 0.14,
                    seconds: of([0.62, 0.48, 0.72, 0.42, 0.78]),
                    ..s
                }
            }
            Kind::Tom => {
                let semitones = [(41, -5.0), (43, -3.0), (45, -1.0), (47, 1.0), (48, 3.0)].iter().find(|k| k.0 == self.key).map_or(5.0, |k| k.1);
                let f = of([126.0, 136.0, 112.0, 142.0, 104.0]) * (1.0 + semitones * 0.045) * vary(0.035);
                Sound {
                    glide: Some(Glide { floor: 0.0, sweep: f, speed: 1.45, scale: 1.0, ratio: 2.02 }),
                    levels: levels(PURE, [0.82, 0.11, 0.0]),
                    speed: of([5.2, 6.4, 4.3, 7.0, 3.9]),
                    band: None,
                    seconds: of([0.58, 0.48, 0.76, 0.42, 0.82]),
                    ..s
                }
            }
            Kind::Ride => {
                let b = bright([1.0, 1.06, 0.92, 1.12, 0.72], 0.9, 0.2);
                Sound {
                    steps: [(4300.0 * b) / rate, (6250.0 * b) / rate, 0.0],
                    levels: levels(METAL_LEVELS, [0.6 * 0.86, 0.3 * 0.86, 0.0]),
                    speed: of([2.2, 2.6, 1.85, 3.0, 1.55]),
                    band: band(3600.0 * b, 10500.0 * b),
                    noise: 0.1,
                    seconds: of([1.25, 1.0, 1.55, 0.9, 1.65]),
                    ..s
                }
            }
            Kind::Crash => {
                let b = bright([1.0, 1.08, 0.94, 1.16, 0.7], 0.9, 0.22);
                Sound {
                    steps: [(3900.0 * b) / rate, (5700.0 * b) / rate, (8200.0 * b) / rate],
                    levels: levels(METAL_LEVELS, [0.5 * 0.82, 0.3 * 0.82, 0.16 * 0.82]),
                    oscillators: 3,
                    speed: of([1.55, 1.8, 1.35, 2.2, 1.15]),
                    band: band(3000.0 * b, 11000.0 * b),
                    noise: 0.12,
                    seconds: of([1.8, 1.5, 2.2, 1.35, 2.4]),
                    ..s
                }
            }
            Kind::Rim => Sound {
                steps: [920.0 / rate, 1780.0 / rate, 0.0],
                levels: levels(PURE, [0.58, 0.25, 0.0]),
                speed: 45.0,
                band: band(1200.0, 5200.0),
                noise: 0.12,
                seconds: 0.1,
                ..s
            },
        };
        if matches!(self.kind, Kind::ClosedHat | Kind::OpenHat | Kind::Ride | Kind::Crash | Kind::Rim) {
            s.noise_speed = s.speed;
        }
        let gain = gain * self.velocity * (0.46 + 0.34 * punch) * 0.7071;
        s.gain = [gain * (1.0 - self.pan * 0.58), gain * (1.0 + self.pan * 0.58)];
        self.sound = s;
    }

    /// The next sample, before `Sound::gain`.
    #[inline(always)]
    fn next(&mut self, noise: &mut Noise, rate: f32, period: f32) -> f32 {
        let (s, t) = (&self.sound, self.age);
        let mut out = 0.0;
        if s.oscillators > 0 {
            let mut steps = s.steps;
            if let Some(g) = &s.glide {
                let f = (g.floor + g.sweep / (1.0 + t * g.speed)) * g.scale;
                steps = [f / rate, (f * g.ratio) / rate, 0.0];
            }
            let mut sum = F32x4::splat(0.0);
            for i in 0..s.oscillators {
                self.phases[i] = wrap(self.phases[i] + steps[i]);
                sum = sum + sine(F32x4::splat(self.phases[i]) * F32x4::new(METAL)) * s.levels[i];
            }
            out = sum.sum() * decay(t, s.speed);
        }
        if let Some(factors) = s.band {
            let x = noise.next();
            for (average, factor) in self.averages.iter_mut().zip(factors) {
                *average += factor * (x - *average);
            }
            let envelope = if self.kind == Kind::Clap {
                // Three hands, then the room.
                let hands = if t < 0.012 { 1.0 } else if t > 0.02 && t < 0.032 { 0.72 } else if t > 0.04 && t < 0.052 { 0.48 } else { 0.0 };
                hands * 0.62 + decay(t, s.noise_speed) * 0.2
            } else {
                decay(t, s.noise_speed)
            };
            out += (self.averages[0] - self.averages[1]) * s.noise * envelope;
        }
        self.active = t <= s.seconds;
        self.age += period;
        out
    }
}

struct DrumMachine {
    sample_rate: f32,
    /// Kit, tone, punch, room, humanize, output gain.
    values: Values<6>,
    voices: [Voice; VOICES],
    noise: Noise,
    room: [f32; 2],
}

impl DrumMachine {
    fn note_on(&mut self, id: u64, pitch: f32, velocity: f32) {
        let humanize = self.values.get()[4];
        // Takes the first free voice, or the oldest one.
        let oldest = (0..VOICES).fold(0, |a, b| if self.voices[b].age > self.voices[a].age { b } else { a });
        let slot = self.voices.iter().position(|v| !v.active).unwrap_or(oldest);
        let key = (pitch + 0.5) as i32;
        let noise = &mut self.noise;
        let variation = noise.next() * humanize;
        let phases = [(); 3].map(|_| wrap(noise.next() * 0.25));
        let pan = (noise.next() * humanize * 0.28).clamp(-0.18, 0.18);
        self.voices[slot] = Voice { active: true, kind: kind_of(key), id, key, velocity: velocity.clamp(0.0, 1.0), variation, phases, pan, ..Voice::idle() };
    }
}

impl Plugin for DrumMachine {
    const METADATA: &'static Metadata = &METADATA;

    fn new(config: &Config, _: &mut Heap) -> Self {
        Self { sample_rate: config.sample_rate, values: Values::default(), voices: [Voice::idle(); VOICES], noise: Noise(SEED), room: [0.0; 2] }
    }

    fn set_param(&mut self, index: usize, change: Change) {
        self.values.set(index, change);
    }

    /// A drum rings until its end, so a note-off changes nothing.
    fn event(&mut self, event: Event) {
        match event {
            Event::NoteOn { id, pitch, velocity, .. } => self.note_on(id, pitch, velocity),
            Event::Expression { id, expression: 4, value } => {
                self.voices.iter_mut().filter(|v| v.active && v.id == id).for_each(|v| v.velocity = (value as f32).clamp(0.0, 1.0));
            }
            _ => {}
        }
    }

    fn process(&mut self, audio: &mut Audio) {
        let (frames, rate) = (audio.frames(), self.sample_rate);
        let period = 1.0 / rate;
        let Some([left, right]) = audio.stereo_output(OUT) else { return };
        let mut playing = [0u8; VOICES];
        let mut count = 0;
        for (i, _) in self.voices.iter().enumerate().filter(|(_, v)| v.active) {
            playing[count] = i as u8;
            count += 1;
        }
        let playing = &playing[..count];
        let (voices, noise, room) = (&mut self.voices, &mut self.noise, &mut self.room);
        self.values.each(frames, |range, &[kit, tone, punch, wet, _, gain]| {
            for i in playing {
                voices[*i as usize].tune((kit as usize).min(4), tone, punch, rate);
            }
            let soft = |x: f32| x / (1.0 + 0.42 * x.abs());
            for i in range {
                // Voice by voice within each sample, because they share the noise.
                let (mut l, mut r) = (0.0, 0.0);
                for k in playing {
                    let v = &mut voices[*k as usize];
                    if v.active {
                        let x = v.next(noise, rate, period);
                        l += x * v.sound.gain[0];
                        r += x * v.sound.gain[1];
                    }
                }
                *room = [room[0] * 0.68 + r * 0.08, room[1] * 0.68 + l * 0.08];
                left[i] = soft((l + room[0] * wet * 0.16) * gain);
                right[i] = soft((r + room[1] * wet * 0.16) * gain);
            }
        });
        if room.iter().all(|x| x.abs() < SILENCE) && voices.iter().all(|v| !v.active) {
            *room = [0.0; 2];
        }
    }

    /// Restarts the noise as well, so that every playback from the start sounds the same.
    fn reset(&mut self) {
        self.voices.iter_mut().for_each(|v| v.active = false);
        self.noise = Noise(SEED);
        self.room = [0.0; 2];
    }

    fn can_sleep(&self) -> bool {
        self.room == [0.0; 2] && self.voices.iter().all(|v| !v.active)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use soraoto_plugin_sdk::testing::{Rig, Stereo};

    const RATE: f32 = 48000.0;
    const KEYS: [f32; 9] = [36.0, 38.0, 39.0, 42.0, 46.0, 45.0, 51.0, 49.0, 37.0];

    fn hit(rig: &mut Rig<DrumMachine>, id: u64, pitch: f32) {
        rig.plugin.event(Event::NoteOn { id, pitch, velocity: 0.8, channel: 0xffff, articulation: 0, length: 0 });
    }
    fn run(rig: &mut Rig<DrumMachine>, frames: usize) -> Stereo {
        rig.run(&[(1, &[vec![0.0; frames], vec![0.0; frames]])], OUT)
    }
    fn peak(c: &[f32]) -> f32 {
        c.iter().fold(0.0, |m, x| x.abs().max(m))
    }

    #[test]
    fn every_drum_sounds_in_every_kit_and_ends() {
        for kit in 0..5 {
            for key in KEYS {
                let mut rig = Rig::<DrumMachine>::new(RATE).with(&[(1, kit as f32)]);
                hit(&mut rig, 1, key);
                rig.plugin.event(Event::NoteOff { id: 1, velocity: 0.0 });
                let [l, r] = run(&mut rig, 48000 * 5 / 2);
                assert!(peak(&l[..4800]) > 0.005 && peak(&r[..4800]) > 0.005 && peak(&l) < 0.5, "kit {kit}, key {key}: {}", peak(&l));
                assert!(peak(&l[l.len() - 128..]) == 0.0 && rig.plugin.can_sleep(), "kit {kit}, key {key}");
            }
        }
    }

    /// The C version divided integers here, so its rim had no tone.
    #[test]
    fn the_rim_has_its_two_tones() {
        let mut rig = Rig::<DrumMachine>::new(RATE);
        hit(&mut rig, 1, 37.0);
        let [l, _] = run(&mut rig, 4800);
        let level = |hz: f32| {
            let part = |f: fn(f32) -> f32| l.iter().enumerate().map(|(i, x)| x * f(core::f32::consts::TAU * hz * i as f32 / RATE)).sum::<f32>();
            part(f32::sin).hypot(part(f32::cos))
        };
        assert!(level(920.0) > 4.0 * level(500.0) && level(1780.0) > 4.0 * level(2600.0));
    }

    #[test]
    fn plays_the_same_again_after_a_reset() {
        let mut rig = Rig::<DrumMachine>::new(RATE);
        let play = |rig: &mut Rig<DrumMachine>| {
            KEYS.iter().enumerate().for_each(|(i, k)| hit(rig, i as u64, *k));
            run(rig, 4800)
        };
        let first = play(&mut rig);
        rig.plugin.reset();
        assert!(rig.plugin.can_sleep());
        assert!(first == play(&mut rig));
    }

    #[test]
    fn the_oldest_voice_makes_room() {
        let mut rig = Rig::<DrumMachine>::new(RATE);
        for id in 0..60 {
            hit(&mut rig, id, 49.0);
            run(&mut rig, 128);
        }
        let ids: Vec<_> = rig.plugin.voices.iter().filter(|v| v.active).map(|v| v.id).collect();
        assert!(ids.len() == VOICES && (12..60).all(|id| ids.contains(&id)));
    }

    #[test]
    fn volume_expression_reaches_only_its_note() {
        let mut rig = Rig::<DrumMachine>::new(RATE).with(&[(5, 0.0)]);
        hit(&mut rig, 1, 49.0);
        rig.plugin.event(Event::Expression { id: 2, expression: 4, value: 0.0 });
        assert!(peak(&run(&mut rig, 1280)[0]) > 0.01);
        rig.plugin.event(Event::Expression { id: 1, expression: 4, value: 0.0 });
        assert!(peak(&run(&mut rig, 1280)[0][128..]) < 1e-6);
    }
}
