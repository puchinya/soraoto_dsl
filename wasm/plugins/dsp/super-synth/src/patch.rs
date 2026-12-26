//! What all voices derive from the parameters, computed once while they stand still.
use crate::index as p;
use soraoto_dsp::simd::F32x4;
use soraoto_physical::{Bowed, Brass, Ensemble, Flute, Model, Pluck, Reed, Tine, Vocal};

pub use soraoto_dsp::math::{exp, exp2, exp2x4};

pub type Values = [f32; p::COUNT];

/// How strongly the fall of a sound slows down: it reaches a half after 17% of the time and a tenth after 54%.
const CURVE: f32 = 4.0;

/// Way to a target that lies a little beyond the end, so that the end is reached in time: share per sample, and how far
/// beyond, relative to the whole way.
#[derive(Copy, Clone)]
struct Fall {
    share: f32,
    beyond: f32,
}

impl Fall {
    fn new(samples: f32) -> Self {
        // 1 - exp(-x), exact for the small x of long times.
        let x = CURVE / samples.max(CURVE);
        let share = x * (1.0 - x * (0.5 - x * (1.0 / 6.0 - x / 24.0)));
        Self { share, beyond: 1.0 / (exp(CURVE) - 1.0) }
    }
}

#[derive(Copy, Clone, Default)]
pub struct Envelope {
    /// Change per sample. The release is relative to the level at which it began.
    attack: f32,
    decay: f32,
    sustain: f32,
    release: f32,
    /// None for the hammer of the piano, which was fitted with straight lines.
    curve: Option<[Fall; 2]>,
}

#[derive(Copy, Clone, Debug, PartialEq)]
pub enum Stage {
    Attack,
    Decay,
    Sustain,
    Release,
}

impl Envelope {
    fn new([attack, decay, sustain, release]: [f32; 4], rate: f32, straight: bool) -> Self {
        let sustain = sustain.clamp(0.0, 1.0);
        let curve = (!straight).then(|| [decay.max(0.001), release.max(0.002)].map(|seconds| Fall::new(seconds * rate)));
        Self { curve, attack: 1.0 / (attack.max(0.0005) * rate), decay: (1.0 - sustain) / (decay.max(0.001) * rate), sustain, release: release.max(0.002) * rate }
    }

    #[inline(always)]
    pub fn next(&self, level: f32, stage: &mut Stage, release_from: f32) -> f32 {
        match stage {
            Stage::Attack if level + self.attack >= 1.0 => {
                *stage = Stage::Decay;
                1.0
            }
            Stage::Attack => level + self.attack,
            Stage::Decay => {
                let next = match &self.curve {
                    None => level - self.decay,
                    Some([fall, _]) => level + (self.sustain - fall.beyond * (1.0 - self.sustain) - level) * fall.share,
                };
                if next <= self.sustain {
                    *stage = Stage::Sustain;
                    return self.sustain;
                }
                next
            }
            Stage::Sustain => self.sustain,
            Stage::Release => {
                let level = match &self.curve {
                    None => level - (release_from + 0.0001) / self.release,
                    Some([_, fall]) => level - (level + fall.beyond * (release_from + 0.0001)) * fall.share,
                };
                if level <= 0.000_02 {
                    0.0
                } else {
                    level
                }
            }
        }
    }
}

/// Ratios of the unison oscillators.
#[derive(Copy, Clone)]
struct Detune {
    a: [F32x4; 2],
    b: [F32x4; 2],
    ratio_b: f32,
    /// Place of each oscillator between left and right, and 1 for those in use.
    spread: [F32x4; 2],
    used: [F32x4; 2],
}

#[derive(Copy, Clone, Default)]
pub struct Route {
    pub source: u8,
    pub destination: u8,
    pub amount: f32,
}

/// What makes the sound of a voice.
#[derive(Copy, Clone)]
pub enum Source {
    Wavetable,
    String(Pluck),
    /// The strings belong to the instrument. A voice only adds the noise of its hammer.
    Piano,
    Model(Model),
}

impl Source {
    pub fn new(v: &Values, rate: f32) -> Self {
        /// The settings of a model follow each other in the descriptor, in the order in which the model takes them.
        fn from<const N: usize>(v: &Values, first: usize) -> [f32; N] {
            core::array::from_fn(|i| v[first + i])
        }
        Self::Model(match v[p::ENGINE_MODEL] as u8 {
            0 => return Self::Wavetable,
            1 => return Self::String(Pluck::new(from(v, p::PLUCK_PICK_POSITION), rate)),
            2 => Model::Tine(Tine::new(from(v, p::TINE_HAMMER_HARDNESS), rate)),
            3 => Model::Bowed(Bowed::new(from(v, p::BOW_PRESSURE), rate)),
            4 => Model::Flute(Flute::new(from(v, p::FLUTE_BREATH_PRESSURE), rate)),
            5 => Model::Reed(Reed::new(from(v, p::REED_BREATH_PRESSURE), rate)),
            6 => Model::Brass(Brass::new(from(v, p::BRASS_BREATH_PRESSURE), rate)),
            8 => return Self::Piano,
            _ => Model::Vocal(Vocal::new(from(v, p::VOCAL_GLOTTAL_TENSION), rate)),
        })
    }
}

#[derive(Copy, Clone)]
pub struct Patch {
    pub source: Source,
    pub rate: f32,
    pub period: f32,
    pub amp: Envelope,
    pub filter: Envelope,
    /// Share of the way to an expression's target per sample, 4 ms.
    pub expression: f32,
    pub glide: f32,
    pub lfo_steps: [f32; 2],
    pub drift_step: f32,
    pub age_seconds: f32,
    detune: Detune,
    pub groups: usize,
    pub unison: f32,
    /// The players of a physical model, whether there are several, and how far each strays in semitones.
    pub ensemble: Ensemble,
    pub players: bool,
    pub stray: f32,
    pub sub_ratio: f32,
    pub noise_smoothing: f32,
    pub routes: [Route; 4],
    pub route_count: usize,
    pub drive: f32,
    pub damping: f32,
}

impl Patch {
    pub fn new(v: &Values, rate: f32) -> Self {
        let share = |seconds: f32| (1.0 / (seconds * rate)).min(1.0);
        let mut routes = [Route::default(); 4];
        let mut route_count = 0;
        for k in [p::MOD1_SOURCE, p::MOD2_SOURCE, p::MOD3_SOURCE, p::MOD4_SOURCE] {
            // Source, destination and amount follow each other in the descriptor.
            if v[k] != 0.0 && v[k + 2] != 0.0 {
                routes[route_count] = Route { source: v[k] as u8, destination: v[k + 1] as u8, amount: v[k + 2] };
                route_count += 1;
            }
        }
        let source = Source::new(v, rate);
        // One hammer strikes a tine, and one string is plucked. Breath, bow and voice can be many.
        let count = match source {
            Source::Model(Model::Tine(_)) => 1,
            Source::Model(_) => v[p::UNISON_VOICES] as usize,
            _ => 1,
        };
        let straight = matches!(source, Source::Piano);
        Self {
            source,
            ensemble: Ensemble::new(count, v[p::STEREO_SPREAD]),
            players: count > 1,
            stray: v[p::UNISON_DETUNE] * 0.005,
            rate,
            period: 1.0 / rate,
            amp: Envelope::new([p::AMP_ATTACK, p::AMP_DECAY, p::AMP_SUSTAIN, p::AMP_RELEASE].map(|i| v[i]), rate, straight),
            filter: Envelope::new([p::FILTER_ATTACK, p::FILTER_DECAY, p::FILTER_SUSTAIN, p::FILTER_RELEASE].map(|i| v[i]), rate, straight),
            expression: share(0.004),
            glide: if v[p::PORTAMENTO] > 0.0001 { share(v[p::PORTAMENTO]) } else { 1.0 },
            lfo_steps: [v[p::LFO1_RATE], v[p::LFO2_RATE]],
            drift_step: (0.055 + 0.11 * v[p::VOICE_LFO_SPREAD]) / rate,
            age_seconds: 0.2 + 2.8 * (1.0 - v[p::VOICE_AGE_MOTION]),
            groups: if v[p::UNISON_VOICES] > 4.0 { 2 } else { 1 },
            unison: v[p::UNISON_VOICES],
            detune: Detune::new([p::UNISON_VOICES, p::UNISON_DETUNE, p::OSC_B_SEMITONES, p::OSC_B_DETUNE].map(|i| v[i])),
            sub_ratio: exp2(v[p::SUB_OCTAVE]),
            noise_smoothing: (0.02 + (v[p::NOISE_COLOR] + 1.0) * 0.2).clamp(0.01, 0.42),
            routes,
            route_count,
            drive: 1.0 + v[p::FILTER_DRIVE].clamp(0.0, 1.0) * 6.0,
            damping: 2.0 - v[p::FILTER_RESONANCE].clamp(0.0, 0.96) * 1.9,
        }
    }

    /// Frequencies of the oscillators of a group for a voice at `hz`: A, B.
    #[inline(always)]
    pub fn frequencies(&self, group: usize, hz: f32) -> [F32x4; 2] {
        let d = &self.detune;
        [F32x4::splat(hz) * d.a[group], F32x4::splat(hz * d.ratio_b) * d.b[group]]
    }
    #[inline(always)]
    pub fn spread(&self, group: usize) -> [F32x4; 2] {
        [self.detune.spread[group], self.detune.used[group]]
    }
}

impl Detune {
    fn new([unison, detune, semitones, cents]: [f32; 4]) -> Self {
        let count = unison as usize;
        let mut d = Detune { a: [F32x4::splat(0.0); 2], b: [F32x4::splat(0.0); 2], ratio_b: exp2(semitones / 12.0), spread: [F32x4::splat(0.0); 2], used: [F32x4::splat(0.0); 2] };
        for group in 0..2 {
            let lanes = [0, 1, 2, 3].map(|i| i + 4 * group);
            let used = F32x4::new(lanes.map(|u| (u < count) as u8 as f32));
            let spread = lanes.map(|u| if count == 1 { 0.0 } else { u as f32 / (count - 1) as f32 * 2.0 - 1.0 });
            // An oscillator that is not in use stands still.
            d.a[group] = exp2x4(F32x4::new(spread.map(|s| s * detune / 1200.0))) * used;
            d.b[group] = exp2x4(F32x4::new(spread.map(|s| (cents - s * detune * 0.37) / 1200.0))) * used;
            (d.spread[group], d.used[group]) = (F32x4::new(spread), used);
        }
        d
    }
}
