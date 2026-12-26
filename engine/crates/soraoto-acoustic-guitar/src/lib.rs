//! An acoustic guitar as a physical model: six strings that answer each other through the bridge, a wooden body, two
//! microphones and a small room. It takes notes, decides the string and the fret, and plays chords as strokes.
//!
//! The model comes from <https://github.com/puchinya/soraoto_dsp_guitar_phys/tree/1.0.0>
//! (commit a163055070ecba745bd2aa260550487c139ce9e4, `crates/guitar-phys-core`), MIT, Copyright (c) 2026 puchinya.
#![cfg_attr(not(test), no_std)]
#![allow(clippy::excessive_precision, clippy::too_many_arguments, clippy::needless_range_loop)]

mod allocator;
mod bodies;
mod body_convolver;
mod generated_profiles;
mod math;
mod profile;
mod string_wg;
mod strum;

use allocator::StringAllocator;
use bodies::Body;
use body_convolver::BodyConvolver;
use generated_profiles::FACTORY_PROFILES;
use math::{abs_f32, clamp, exp_f32, sanitize, tanh_f32, Rng};
#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
use core::arch::wasm32::{f32x4, f32x4_extract_lane, f32x4_mul, f32x4_splat};
#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
use math::{simd::sin_f32x4, TWO_PI};
use profile::{BodyWood, GuitarProfile, StringMaterial, STRING_COUNT};
use soraoto_dsp::Zeroed;
use string_wg::{Articulation, GlobalStringParams, PhysicalString, PickDirection, PluckParams};
use strum::{chord_change_lift_sec, plan_strum, StrumParams, StrumStroke};

/// Standard open-string MIDI pitches ordered from String 1 (high) to String 6 (low).
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum TuningPreset {
    Standard = 0, // E4 B3 G3 D3 A2 E2
    DropD = 1,    // E4 B3 G3 D3 A2 D2
    Dadgad = 2,   // D4 A3 G3 D3 A2 D2
    OpenG = 3,    // D4 B3 G3 D3 G2 D2
    OpenD = 4,    // D4 A3 F#3 D3 A2 D2
}

impl TuningPreset {
    pub fn from_index(idx: i32) -> Self {
        match idx {
            1 => Self::DropD,
            2 => Self::Dadgad,
            3 => Self::OpenG,
            4 => Self::OpenD,
            _ => Self::Standard,
        }
    }

    pub fn open_midi(self) -> [f32; STRING_COUNT] {
        match self {
            Self::Standard => [64.0, 59.0, 55.0, 50.0, 45.0, 40.0],
            Self::DropD => [64.0, 59.0, 55.0, 50.0, 45.0, 38.0],
            Self::Dadgad => [62.0, 57.0, 55.0, 50.0, 45.0, 38.0],
            Self::OpenG => [62.0, 59.0, 55.0, 50.0, 43.0, 38.0],
            Self::OpenD => [62.0, 57.0, 54.0, 50.0, 45.0, 38.0],
        }
    }
}

/// How many numbers `set` takes, in the order of `Param`.
pub const PARAMS: usize = 37;

#[derive(Copy, Clone)]
#[repr(usize)]
enum Param {
    Model,
    BodyWood,
    StringMaterial,
    BodySize,
    BodyMix,
    BodyAirResonance,
    BodyBrightness,
    PickPosition,
    PickHardness,
    PickNoise,
    FingerMix,
    PalmMuteDepth,
    FretBuzz,
    SqueakLevel,
    TuningPreset,
    Capo,
    StringMode,
    StringDamping,
    Inharmonicity,
    PitchGlide,
    SympatheticLevel,
    TuningDrift,
    PolarizationCoupling,
    StrumSpeed,
    StrumTempoSync,
    StrumVelSpeed,
    StrumCurve,
    StrumUpStrings,
    StrumHumanize,
    ChordChangeGap,
    MicBlend,
    StereoWidth,
    RoomMix,
    RoomSize,
    Gain,
    VibratoRate,
    VibratoDepth,
}

#[derive(Copy, Clone)]
struct Parameters {
    master_gain: f32,
    poly_fallback: bool,
    tuning_preset: TuningPreset,
    capo: i32,
    pick_position: f32,
    pick_hardness: f32,
    pick_noise: f32,
    finger_mix: f32,
    fret_buzz: f32,
    squeak_level: f32,
    string_damping: f32,
    inharmonicity: f32,
    palm_mute_depth: f32,
    pitch_glide: f32,
    sympathetic_level: f32,
    tuning_drift: f32,
    polarization_coupling: f32,
    body_size: f32,
    body_mix: f32,
    body_air_resonance: f32,
    body_brightness: f32,
    stereo_width: f32,
    mic_blend: f32,
    vibrato_rate: f32,
    vibrato_depth: f32,
    strum: StrumParams,
    room_mix: f32,
    room_size: f32,
    body_wood: BodyWood,
    string_material: StringMaterial,
}

/// Notes that may wait at once. A guitar needs six; the rest are for chords that it has to thin out.
/// Power of the body below which it has died away, −100 dB.
const SILENCE: f32 = 1e-10;
const WAITING: usize = 16;
/// A stroke has at least this many notes. One or two are plucked together.
const STROKE: usize = 3;
const NEVER: u32 = u32::MAX;

/// A note between its event and its pluck.
#[derive(Copy, Clone)]
struct Waiting {
    id: u64,
    pitch: f32,
    velocity: f32,
    articulation: Articulation,
    direction: PickDirection,
    string: usize,
    fret: i32,
    pick_offset: f32,
    /// Frames until the pluck.
    delay: u32,
    /// Frames until the finger leaves the string, or `NEVER`.
    lift: u32,
    bend: f32,
    pressure: f32,
    timbre: Option<f32>,
    volume: f32,
    /// `delay` when it was planned.
    offset: u32,
    /// In frames as written, 0 when nobody knows.
    length: u32,
    /// It has a string. Notes without one came since the last call of `process`.
    planned: bool,
}

/// Lives in zeroed memory, because it is too large for a stack. `init` makes it ready.
pub struct AcousticGuitar {
    /// Nothing sounds, and nothing is left of the last sound.
    resting: bool,
    sample_rate: f32,
    model: usize,
    /// What `set` got last.
    given: [f32; PARAMS],
    set_once: bool,
    params: Parameters,
    strings: [PhysicalString; STRING_COUNT],
    /// Loudness of each string as the expression of its note asks.
    level: [f32; STRING_COUNT],
    level_target: [f32; STRING_COUNT],
    /// Frames until the left hand leaves the string, or `NEVER`.
    lift: [u32; STRING_COUNT],
    /// The string of the latest note. A slur stays on it.
    latest: usize,
    waiting: [Option<Waiting>; WAITING],
    bpm: f32,
    body: BodyConvolver,
    allocator: StringAllocator,
    rng: Rng,

    gain_smooth: f32,
    rms_sq_env: f32,
    sc_hp_l: f32,
    sc_hp_r: f32,
    sc_hp_a: f32,
    comp_gain_smooth: f32,
    peak_env: f32,
    peak_gain_smooth: f32,
    last_bridge_bus: f32,
    last_bridge_raw: f32,
    last_string_lp: [f32; STRING_COUNT],
    symp_hp_state: f32,
    symp_hp_a: f32,
    body_mode_g: [f32; 3],
    body_mode_a1: [f32; 3],
    body_mode_a2: [f32; 3],
    body_mode_x1: [f32; 3],
    body_mode_x2: [f32; 3],
    body_mode_y1: [f32; 3],
    body_mode_y2: [f32; 3],
    symp_lp_a: f32,
    gain_alpha: f32,
    rms_alpha: f32,
    gain_att: f32,
    gain_rel: f32,
    peak_att: f32,
    peak_rel: f32,
    body_dirty: bool,
    body_air_dirty: bool,
    body_fast_dirty: bool,
}

// SAFETY: numbers, booleans, arrays and options of them, and enums that all have a value 0.
unsafe impl Zeroed for AcousticGuitar {}

const SEED: u64 = 0x51a7_9b3c_2026_1219;

fn index(v: f32) -> i32 {
    (v + 0.5) as i32
}
fn nearest_fret(pitch: f32, open: f32) -> i32 {
    math::floor_f32(pitch - open + 0.5) as i32
}

impl AcousticGuitar {
    /// Strings the guitar for this sample rate. It is silent afterwards and waits for `set`.
    pub fn init(&mut self, sample_rate: f32) {
        // SAFETY: all-zero bytes are a value of this type.
        unsafe { core::ptr::write_bytes(self, 0, 1) };
        self.sample_rate = clamp(sample_rate, 8_000.0, 192_000.0);
        let sr = self.sample_rate;
        self.symp_lp_a = math::one_pole_coeff(1750.0, sr);
        self.symp_hp_a = math::one_pole_coeff(65.0, sr);
        self.sc_hp_a = math::one_pole_coeff(130.0, sr);
        self.gain_alpha = 1.0 - math::one_pole_coeff(80.0, sr);
        self.rms_alpha = 1.0 - exp_f32(-1.0 / (0.028 * sr).max(1.0));
        self.gain_att = 1.0 - exp_f32(-1.0 / (0.018 * sr).max(1.0));
        self.gain_rel = 1.0 - exp_f32(-1.0 / (0.220 * sr).max(1.0));
        self.peak_att = 1.0 - exp_f32(-1.0 / (0.000085 * sr).max(1.0));
        self.peak_rel = 1.0 - exp_f32(-1.0 / (0.180 * sr).max(1.0));
        self.body.init();
        for (i, s) in self.strings.iter_mut().enumerate() {
            s.init(i);
            s.prepare(sr);
        }
        self.bpm = 120.0;
        self.reset();
    }

    /// Stops every string and starts the random numbers again. Keeps the settings.
    pub fn reset(&mut self) {
        self.strings.iter_mut().for_each(PhysicalString::reset);
        self.allocator.reset();
        self.rng = Rng::new(SEED);
        (self.level, self.level_target) = ([1.0; STRING_COUNT], [1.0; STRING_COUNT]);
        (self.lift, self.latest) = ([NEVER; STRING_COUNT], 0);
        self.waiting = [None; WAITING];
        self.settle();
        self.gain_smooth = self.params.master_gain;
        self.sync_open_pitches();
    }

    /// Takes away what is left in the body and the filters behind the strings.
    fn settle(&mut self) {
        self.body.reset();
        (self.rms_sq_env, self.sc_hp_l, self.sc_hp_r) = (0.0, 0.0, 0.0);
        (self.comp_gain_smooth, self.peak_env, self.peak_gain_smooth) = (1.0, 0.0, 1.0);
        (self.last_bridge_bus, self.last_bridge_raw, self.symp_hp_state) = (0.0, 0.0, 0.0);
        self.last_string_lp = [0.0; STRING_COUNT];
        (self.body_mode_x1, self.body_mode_x2) = ([0.0; 3], [0.0; 3]);
        (self.body_mode_y1, self.body_mode_y2) = ([0.0; 3], [0.0; 3]);
        self.resting = true;
    }

    fn profile(&self) -> &'static GuitarProfile {
        FACTORY_PROFILES[self.model]
    }

    fn sync_open_pitches(&mut self) {
        let open = self.open_strings();
        for (s, pitch) in self.strings.iter_mut().zip(open) {
            s.sync_open_pitch(pitch);
        }
    }

    /// The pitch of each open string with the capo, from the highest.
    fn open_strings(&self) -> [f32; STRING_COUNT] {
        self.params.tuning_preset.open_midi().map(|p| p + self.params.capo as f32)
    }

    /// Takes over the settings. Costs next to nothing when they stayed the same; another body takes a moment.
    pub fn set(&mut self, values: &[f32; PARAMS]) {
        use Param as P;
        if self.set_once && *values == self.given {
            return;
        }
        let (old, first) = (self.given, !self.set_once);
        (self.given, self.set_once) = (*values, true);
        let changed = |of: &[usize]| first || of.iter().any(|&p| old[p] != values[p]);
        let v = |p: P| sanitize(values[p as usize]);
        let unit = |p: P| clamp(v(p), 0.0, 1.0);
        self.model = index(v(P::Model)).clamp(0, FACTORY_PROFILES.len() as i32 - 1) as usize;
        self.params = Parameters {
            master_gain: unit(P::Gain),
            poly_fallback: v(P::StringMode) >= 0.5,
            tuning_preset: TuningPreset::from_index(index(v(P::TuningPreset))),
            capo: index(v(P::Capo)).clamp(0, 12),
            pick_position: clamp(v(P::PickPosition), 0.05, 0.50),
            pick_hardness: unit(P::PickHardness),
            pick_noise: unit(P::PickNoise),
            finger_mix: unit(P::FingerMix),
            fret_buzz: unit(P::FretBuzz),
            squeak_level: unit(P::SqueakLevel),
            string_damping: unit(P::StringDamping),
            inharmonicity: unit(P::Inharmonicity),
            palm_mute_depth: unit(P::PalmMuteDepth),
            pitch_glide: unit(P::PitchGlide),
            sympathetic_level: unit(P::SympatheticLevel),
            tuning_drift: clamp(v(P::TuningDrift), 0.0, 15.0),
            polarization_coupling: unit(P::PolarizationCoupling),
            body_size: unit(P::BodySize),
            body_mix: unit(P::BodyMix),
            body_air_resonance: unit(P::BodyAirResonance),
            body_brightness: unit(P::BodyBrightness),
            stereo_width: unit(P::StereoWidth),
            mic_blend: unit(P::MicBlend),
            vibrato_rate: clamp(v(P::VibratoRate), 1.0, 10.0),
            vibrato_depth: clamp(v(P::VibratoDepth), 0.0, 80.0),
            strum: StrumParams {
                strum_speed: unit(P::StrumSpeed),
                strum_tempo_sync: unit(P::StrumTempoSync),
                strum_vel_speed: unit(P::StrumVelSpeed),
                strum_curve: clamp(v(P::StrumCurve), -1.0, 1.0),
                strum_up_strings: index(v(P::StrumUpStrings)).clamp(2, 6) as u8,
                strum_humanize: unit(P::StrumHumanize),
                chord_change_gap: unit(P::ChordChangeGap),
            },
            room_mix: unit(P::RoomMix),
            room_size: unit(P::RoomSize),
            body_wood: BodyWood::from_index(index(v(P::BodyWood))),
            string_material: StringMaterial::from_index(index(v(P::StringMaterial))),
        };
        if changed(&[P::Model as usize, P::BodyWood as usize, P::BodySize as usize, P::RoomSize as usize]) {
            self.reconfigure_body();
        }
        self.body_air_dirty |= changed(&[P::BodyAirResonance as usize]);
        self.body_fast_dirty |= changed(&[P::BodyMix as usize, P::BodyBrightness as usize, P::StereoWidth as usize, P::MicBlend as usize, P::RoomMix as usize]);
        if changed(&[P::TuningPreset as usize, P::Capo as usize]) {
            self.sync_open_pitches();
        }
        if first {
            self.gain_smooth = self.params.master_gain;
        }
    }

    pub fn tempo(&mut self, bpm: f32) {
        self.bpm = bpm;
    }

    /// `articulation` is a number of the list in the guitar's documentation, 0 or 1 for a plain pluck. `length` is in
    /// frames, 0 when nobody knows it.
    pub fn note_on(&mut self, id: u64, pitch: f32, velocity: f32, articulation: u32, length: u32) {
        let articulation = Articulation::from_id(articulation);
        let note = Waiting { id, pitch, velocity, articulation, direction: PickDirection::Auto, string: 0, fret: 0, pick_offset: 0.0, delay: 0, lift: NEVER, bend: 0.0, pressure: 0.0, timbre: None, volume: 1.0, offset: 0, length, planned: false };
        if let Some(free) = self.waiting.iter_mut().find(|w| w.is_none()) {
            *free = Some(note);
        }
    }

    pub fn note_off(&mut self, id: u64, velocity: f32) {
        let velocity = if velocity > 0.0 { velocity } else { 0.5 };
        if let Some(w) = self.waiting.iter_mut().flatten().find(|w| w.id == id) {
            // It sounds as long as written, only later. `stroke` adds the delay of one that has no plan yet.
            w.lift = w.lift.min(w.offset);
        } else if let Some(s) = self.string_of(id) {
            self.strings[s].release(velocity, 0.0);
            self.lift[s] = NEVER;
        }
    }

    /// `expression`: 1 pitch in semitones, 2 pressure, 3 timbre, 4 volume.
    pub fn express(&mut self, id: u64, expression: u32, value: f32) {
        let value = sanitize(value);
        if let Some(w) = self.waiting.iter_mut().flatten().find(|w| w.id == id) {
            match expression {
                1 => w.bend = value,
                2 => w.pressure = value,
                3 => w.timbre = Some(clamp(value, 0.0, 1.0)),
                4 => w.volume = clamp(value, 0.0, 1.0),
                _ => {}
            }
        } else if let Some(s) = self.string_of(id) {
            match expression {
                1 => self.strings[s].set_bend(value),
                2 => self.strings[s].set_pressure(value),
                3 => self.strings[s].set_brightness(value),
                4 => self.level_target[s] = clamp(value, 0.0, 1.0),
                _ => {}
            }
        }
    }

    fn string_of(&self, id: u64) -> Option<usize> {
        self.strings.iter().position(|s| s.active && s.active_event_id == id)
    }

    fn sounding(&self) -> u8 {
        self.strings.iter().enumerate().fold(0, |mask, (i, s)| mask | (s.active as u8) << i)
    }

    pub fn silent(&self) -> bool {
        self.sounding() == 0 && self.waiting.iter().all(Option::is_none) && self.body.energy() < SILENCE
    }

    /// Decides about the notes that came since the last call: strings, frets, and the times of a stroke.
    fn plan(&mut self) {
        let mut fresh = [0usize; WAITING];
        let mut count = 0;
        for (i, w) in self.waiting.iter().enumerate() {
            if w.is_some_and(|w| !w.planned) {
                fresh[count] = i;
                count += 1;
            }
        }
        if count == 0 {
            return;
        }
        let note = |guitar: &Self, i: usize| guitar.waiting[i].unwrap();
        let pitches = [note(self, fresh[0]).pitch, note(self, fresh[count - 1]).pitch];
        // From the highest, as the strings are.
        for a in 1..count {
            let mut b = a;
            while b > 0 && note(self, fresh[b - 1]).pitch < note(self, fresh[b]).pitch {
                fresh.swap(b - 1, b);
                b -= 1;
            }
        }
        // The highest five and the lowest.
        while count > STRING_COUNT {
            count -= 1;
            self.waiting[fresh[count - 1]] = None;
            fresh[count - 1] = fresh[count];
        }
        let shape = if count > 1 { self.shape(&fresh[..count]) } else { None };
        let mut taken = 0u8;
        for (n, &i) in fresh[..count].iter().enumerate() {
            let mut w = note(self, i);
            (w.string, w.fret) = match shape {
                Some(strings) => {
                    let s = strings[n];
                    let fret = nearest_fret(w.pitch, self.open_strings()[s]);
                    self.allocator.record_fret(s, fret);
                    (s, fret)
                }
                None => self.choose(&w, taken),
            };
            taken |= 1 << w.string;
            w.planned = true;
            self.waiting[i] = Some(w);
        }
        if count >= STROKE {
            self.stroke(&fresh[..count], pitches[0] <= pitches[1]);
        }
    }

    /// Strings for a chord whose notes come from the highest: in order, one note each, with the least stretch of the
    /// hand and then the lowest frets. Two notes also spare the strings that still sound.
    fn shape(&self, notes: &[usize]) -> Option<[usize; STRING_COUNT]> {
        let (open, max_fret) = (self.open_strings(), self.max_fret());
        let busy = if notes.len() < STROKE { self.sounding() } else { 0 };
        let mut best = None;
        for mask in 1u32..1 << STRING_COUNT {
            if mask.count_ones() as usize != notes.len() {
                continue;
            }
            let (mut strings, mut rest) = ([0; STRING_COUNT], mask);
            let (mut low, mut high, mut sum, mut fits) = (i32::MAX, 0, 0, true);
            for (n, &i) in notes.iter().enumerate() {
                let s = rest.trailing_zeros() as usize;
                rest &= rest - 1;
                strings[n] = s;
                let fret = self.waiting[i].map_or(-1, |w| nearest_fret(w.pitch, open[s]));
                fits &= (0..=max_fret).contains(&fret);
                if fret > 0 {
                    (low, high) = (low.min(fret), high.max(fret));
                }
                sum += fret;
            }
            let cost = ((mask as u8 & busy).count_ones(), if high > 0 { high - low } else { 0 }, sum);
            if fits && best.is_none_or(|(least, _)| cost < least) {
                best = Some((cost, strings));
            }
        }
        best.map(|(_, strings)| strings)
    }

    fn max_fret(&self) -> i32 {
        24 - self.params.capo
    }

    /// The string and the fret of one note. `taken` are the strings of its chord so far.
    fn choose(&mut self, w: &Waiting, taken: u8) -> (usize, i32) {
        let (open, max_fret) = (self.open_strings(), self.max_fret());
        // A slur stays on the string, and a mute goes to the one that sounds.
        let slur = matches!(w.articulation, Articulation::Hammer | Articulation::Pull | Articulation::Slide | Articulation::Gliss);
        let same = |s: usize| w.articulation == Articulation::Mute && abs_f32(self.strings[s].current_pitch() - w.pitch) < 0.5;
        let stay = if slur { Some(self.latest) } else { (0..STRING_COUNT).find(|&s| self.strings[s].active && same(s)) };
        if let Some(s) = stay.filter(|&s| self.strings[s].active && taken & 1 << s == 0) {
            let fret = nearest_fret(w.pitch, open[s]);
            if (0..=max_fret).contains(&fret) {
                self.allocator.record_fret(s, fret);
                return (s, fret);
            }
        }
        let waiting = self.waiting.iter().flatten().filter(|w| w.planned).fold(taken, |mask, w| mask | 1 << w.string);
        let busy = self.sounding() | waiting;
        if self.params.poly_fallback {
            self.allocator.choose_poly_fallback(w.pitch, &open, busy, max_fret)
        } else {
            self.allocator.choose(w.pitch, &open, busy, max_fret)
        }
    }

    /// Spreads a chord over the time that the hand needs. The first string sounds when the chord is written.
    fn stroke(&mut self, notes: &[usize], down: bool) {
        let mut voicing = [None; STRING_COUNT];
        let mut of = [usize::MAX; STRING_COUNT];
        let (mut sum, mut length, mut articulation) = (0.0, 0, Articulation::Normal);
        for &i in notes {
            let w = self.waiting[i].unwrap();
            // From the lowest string.
            voicing[STRING_COUNT - 1 - w.string] = Some(w.fret);
            of[w.string] = i;
            sum += w.velocity;
            length = length.max(w.length);
            articulation = w.articulation;
        }
        let velocity = (sum / notes.len() as f32).max(0.01);
        let beats = if length > 0 { length as f32 / self.sample_rate * self.bpm / 60.0 } else { 1.0 };
        let stroke = StrumStroke { voicing, down, velocity, bpm: self.bpm, duration_beats: beats, articulation, is_arp: false, is_fermata: false, soft_thumb: false };
        let plan = plan_strum(&self.params.strum, &stroke, &mut self.rng);
        let first = plan.as_slice().iter().fold(f32::MAX, |m, h| m.min(h.offset_sec));
        let gap = chord_change_lift_sec(&self.params.strum, self.bpm, voicing);
        for hit in plan.as_slice() {
            let i = core::mem::replace(&mut of[hit.string as usize - 1], usize::MAX);
            let Some(w) = self.waiting.get_mut(i).and_then(Option::as_mut) else { continue };
            w.delay = ((hit.offset_sec - first) * self.sample_rate) as u32;
            w.offset = w.delay;
            w.velocity = clamp(hit.velocity * w.velocity / velocity, 0.02, 1.0);
            (w.direction, w.pick_offset) = (hit.direction, plan.pick_position_delta);
            if w.lift != NEVER {
                w.lift = w.lift.saturating_add(w.delay);
            } else if w.length > 0 && w.articulation != Articulation::LetRing {
                w.lift = w.length.saturating_sub((gap * self.sample_rate) as u32).max(w.length / 2).max(w.delay);
            }
        }
        // The hand does not reach the others.
        for i in of {
            if let Some(w) = self.waiting.get_mut(i) {
                *w = None;
            }
        }
    }

    fn pluck(&mut self, w: &Waiting) {
        let s = w.string;
        let position = w.timbre.map_or(self.params.pick_position, |t| 0.05 + 0.45 * t);
        let muted = w.articulation == Articulation::Mute && self.strings[s].active;
        let pluck = PluckParams {
            event_id: w.id,
            pitch_semitones: w.pitch,
            fret: w.fret,
            velocity: w.velocity,
            // Nothing to mute: what stays is the sound of the muted string.
            articulation: if w.articulation == Articulation::Mute && !muted { Articulation::DeadNote } else { w.articulation },
            pick_direction: w.direction,
            pick_position: clamp(position + w.pick_offset, 0.05, 0.50),
            pick_hardness: self.params.pick_hardness,
            pick_noise: self.params.pick_noise,
            finger_mix: self.params.finger_mix,
            harmonic_node: 0,
            tuning_drift_cents: self.params.tuning_drift,
            string_material: self.params.string_material,
        };
        let profile = self.profile();
        self.strings[s].trigger(&pluck, &profile.strings[s], &profile.excitation, &mut self.rng);
        if muted {
            return;
        }
        self.level_target[s] = w.volume;
        self.strings[s].set_bend(w.bend);
        self.strings[s].set_pressure(w.pressure);
        (self.lift[s], self.latest) = (w.lift, s);
    }

    pub fn process(&mut self, left: &mut [f32], right: &mut [f32]) {
        self.plan();
        let (mut at, frames) = (0, left.len());
        while at < frames {
            for i in 0..WAITING {
                if let Some(w) = self.waiting[i].filter(|w| w.delay == 0) {
                    self.waiting[i] = None;
                    self.pluck(&w);
                }
            }
            for s in 0..STRING_COUNT {
                if self.lift[s] == 0 {
                    self.lift[s] = NEVER;
                    self.strings[s].release(0.5, 0.0);
                }
            }
            let next = self.waiting.iter().flatten().map(|w| w.delay).chain(self.lift).fold((frames - at) as u32, u32::min);
            let end = at + next as usize;
            self.render(&mut left[at..end], &mut right[at..end]);
            let pass = |t: &mut u32| if *t != NEVER { *t = t.saturating_sub(next) };
            self.lift.iter_mut().for_each(pass);
            self.waiting.iter_mut().flatten().for_each(|w| {
                w.delay -= next;
                pass(&mut w.lift);
            });
            at = end;
        }
    }

    fn effective_body_modes_hz(&self) -> [f32; 3] {
        // Unified single-source-of-truth body_size warp matching BodyConvolver::load_ir_sized
        let size_freq_scale = 1.0 + (0.56 - clamp(self.params.body_size, 0.0, 1.0)) * 0.16;
        let is_mahogany = self.params.body_wood == BodyWood::Mahogany;
        [
            clamp(
                self.profile().body.mode_freq_hz[0] * size_freq_scale * if is_mahogany { 1.032 } else { 1.0 },
                55.0,
                220.0,
            ),
            clamp(
                self.profile().body.mode_freq_hz[1] * size_freq_scale * if is_mahogany { 1.020 } else { 1.0 },
                110.0,
                380.0,
            ),
            clamp(
                self.profile().body.mode_freq_hz[2] * size_freq_scale * if is_mahogany { 1.055 } else { 1.0 },
                140.0,
                460.0,
            ),
        ]
    }

    fn update_body_mode_resonators(&mut self) {
        let sr = self.sample_rate.max(8_000.0);
        let freqs = self.effective_body_modes_hz();
        let qs = [7.0f32, 9.0f32, 8.5f32];
        for m in 0..3 {
            let r = clamp(exp_f32(-math::PI * freqs[m] / (qs[m] * sr)), 0.0, 0.9992);
            self.body_mode_g[m] = 0.5 * (1.0 - r * r);
            self.body_mode_a1[m] = -2.0 * r * math::cos_f32(math::TWO_PI * freqs[m] / sr);
            self.body_mode_a2[m] = r * r;
        }
    }

    fn reconfigure_body(&mut self) {
        let ir = Body::new(self.profile().id, self.params.body_wood);
        self.body.set_body_wood(self.params.body_wood);
        self.body.set_base_modes(
            self.profile().body.mode_freq_hz[0],
            self.profile().body.mode_freq_hz[1],
            self.profile().body.mode_freq_hz[3],
        );
        self.body.configure(
            self.sample_rate,
            self.profile().id,
            &ir,
            &self.profile().bridge,
            self.params.body_size,
            self.params.body_mix,
            self.params.body_air_resonance,
            self.params.body_brightness,
            self.params.stereo_width,
            self.params.mic_blend,
            self.params.room_mix,
            self.params.room_size,
        );
        self.update_body_mode_resonators();
        self.body_dirty = false;
        self.body_air_dirty = false;
        self.body_fast_dirty = false;
    }

    /// Renders without looking at the notes that wait.
    fn render(&mut self, out_l: &mut [f32], out_r: &mut [f32]) {
        if self.sounding() == 0 && self.body.energy() < SILENCE {
            if !self.resting {
                self.settle();
            }
            out_l.fill(0.0);
            out_r.fill(0.0);
            return;
        }
        self.resting = false;
        let profile = self.profile();
        if self.body_dirty {
            self.reconfigure_body();
        } else {
            if self.body_air_dirty {
                self.body.update_air_filter(self.params.body_size, self.params.body_air_resonance);
                self.update_body_mode_resonators();
                self.body_air_dirty = false;
            }
            if self.body_fast_dirty {
                self.body.set_fast_params(
                    self.params.body_mix,
                    self.params.body_brightness,
                    self.params.stereo_width,
                    self.params.mic_blend,
                    self.params.room_mix,
                );
                self.body_fast_dirty = false;
            }
        }
        let frames = out_l.len().min(out_r.len());
        let is_mahogany = self.params.body_wood == BodyWood::Mahogany;
        let body_modes_hz = self.effective_body_modes_hz();
        let gp = GlobalStringParams {
            string_damping: self.params.string_damping,
            inharmonicity: self.params.inharmonicity,
            palm_mute_depth: self.params.palm_mute_depth,
            pitch_glide: self.params.pitch_glide,
            fret_buzz: self.params.fret_buzz,
            squeak_level: self.params.squeak_level,
            polarization_coupling: self.params.polarization_coupling,
            vibrato_rate_hz: self.params.vibrato_rate,
            vibrato_depth_cents: self.params.vibrato_depth,
            cc_palm_mute: 0.0,
            cc_let_ring: 0.0,
            body_modes_hz,
            string_material: self.params.string_material,
        };
        let wood_symp_mul = if is_mahogany { 0.84 } else { 1.0 };
        let wood_fb_mul = if is_mahogany { 0.88 } else { 1.0 };
        let symp_gain = profile.bridge.sympathetic_return * self.params.sympathetic_level * wood_symp_mul;
        let body_fb_gain = profile.bridge.sympathetic_return
            * (0.45 + 0.55 * self.params.body_air_resonance)
            * 0.90
            * wood_fb_mul;
        let symp_lp_a = self.symp_lp_a;
        let symp_hp_a = self.symp_hp_a;
        let sc_hp_a = self.sc_hp_a;
        let target_gain = self.params.master_gain;
        let gain_alpha = self.gain_alpha;
        // Ultra-clean true-RMS optical acoustic leveler (28 ms RMS integration -> ZERO bass-cycle ripple,
        // ZERO intermodulation sizzle; smooth 18 ms attack / 220 ms release preserves pristine acoustic clarity).
        let rms_alpha = self.rms_alpha;
        let gain_att = self.gain_att;
        let gain_rel = self.gain_rel;
        let peak_att = self.peak_att;
        let peak_rel = self.peak_rel;
        // RMS threshold = 0.095 (-20.4 dBFS RMS)
        const RMS_THRESH_SQ: f32 = 0.095 * 0.095;
        // Transparent peak-limiter knee (instant peak capture + single-stage 0.085 ms smooth attack /
        // 180 ms slow release -> zero transient soft_ceil clipping AND zero bass-cycle IM buzz!)
        const PEAK_THRESH: f32 = 0.60;
        // Wide smooth C1-continuous emergency safety ceiling (never engages on normal or ff acoustic playing)
        const SOFT_KNEE_T: f32 = 0.82;
        const SOFT_KNEE_CEIL: f32 = 0.96;
        const SOFT_KNEE_SPAN: f32 = SOFT_KNEE_CEIL - SOFT_KNEE_T;

        #[inline]
        fn soft_ceil(x: f32) -> f32 {
            let ax = abs_f32(x);
            if ax <= SOFT_KNEE_T {
                x
            } else {
                // C1-continuous emergency safety ceiling (never engages under normal acoustic playing)
                let mag = SOFT_KNEE_T + SOFT_KNEE_SPAN * tanh_f32((ax - SOFT_KNEE_T) / SOFT_KNEE_SPAN);
                if x < 0.0 { -mag } else { mag }
            }
        }

        // Per-string physical spatial bias along bridge saddle:
        // String 1 (index 0, treble E4) -> +1.0 (12F/treble mic R), String 6 (index 5, bass E2) -> -1.0 (soundhole mic L)
        const STRING_PAN: [f32; STRING_COUNT] = [1.0, 0.6, 0.2, -0.2, -0.6, -1.0];

        #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
        let vib_inc = if gp.vibrato_depth_cents > 0.0 {
            TWO_PI * gp.vibrato_rate_hz / self.sample_rate
        } else {
            0.0
        };
        #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
        let vib_scale = gp.vibrato_depth_cents * 0.01;

        for i in 0..frames {
            let mut bridge_sum = 0.0f32;
            let mut bridge_x_sum = 0.0f32;
            let mut bridge_tilt = 0.0f32;
            let mut tap_sum = 0.0f32;
            let total_lp = self.last_bridge_bus;

            // Bidirectional low-frequency Helmholtz A0, top-plate T(1,1) & back-plate B1 bridge-body resonators:
            // Negative reactive return acts as passive mechanical loading at exact mode resonance (zero runaway)
            // while feeding back phase-shifted wooden cavity/top/back bloom & cross-string sympathy.
            let raw_in = self.last_bridge_raw;
            let mut y_modes = [0.0f32; 3];
            for m in 0..3 {
                let ym = sanitize(
                    self.body_mode_g[m] * (raw_in - self.body_mode_x2[m])
                        - self.body_mode_a1[m] * self.body_mode_y1[m]
                        - self.body_mode_a2[m] * self.body_mode_y2[m],
                );
                self.body_mode_x2[m] = self.body_mode_x1[m];
                self.body_mode_x1[m] = raw_in;
                self.body_mode_y2[m] = self.body_mode_y1[m];
                self.body_mode_y1[m] = ym;
                y_modes[m] = ym;
            }

            let body_mode_fb = clamp(
                -(y_modes[0] * 0.48 + y_modes[1] * 0.36 + y_modes[2] * 0.16) * body_fb_gain,
                -0.045,
                0.045,
            );

            // Batched 6-string vibrato LFO using WASM `simd128` branchless `sin_f32x4`
            #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
            let vib_semi = {
                let (p0, e0) = self.strings[0].step_vibrato_phase(vib_inc);
                let (p1, e1) = self.strings[1].step_vibrato_phase(vib_inc);
                let (p2, e2) = self.strings[2].step_vibrato_phase(vib_inc);
                let (p3, e3) = self.strings[3].step_vibrato_phase(vib_inc);
                let (p4, e4) = self.strings[4].step_vibrato_phase(vib_inc);
                let (p5, e5) = self.strings[5].step_vibrato_phase(vib_inc);
                if (e0 + e1 + e2 + e3 + e4 + e5) > 0.0 {
                    let vs = f32x4_splat(vib_scale);
                    let v03 = f32x4_mul(
                        f32x4_mul(sin_f32x4(f32x4(p0, p1, p2, p3)), f32x4(e0, e1, e2, e3)),
                        vs,
                    );
                    let v45 = if (e4 + e5) > 0.0 {
                        f32x4_mul(
                            f32x4_mul(sin_f32x4(f32x4(p4, p5, 0.0, 0.0)), f32x4(e4, e5, 0.0, 0.0)),
                            vs,
                        )
                    } else {
                        f32x4_splat(0.0)
                    };
                    [
                        f32x4_extract_lane::<0>(v03),
                        f32x4_extract_lane::<1>(v03),
                        f32x4_extract_lane::<2>(v03),
                        f32x4_extract_lane::<3>(v03),
                        f32x4_extract_lane::<0>(v45),
                        f32x4_extract_lane::<1>(v45),
                    ]
                } else {
                    [0.0f32; STRING_COUNT]
                }
            };

            for s in 0..STRING_COUNT {
                // True cross-string wooden bridge coupling + bidirectional A0/T(1,1)/B1 body-mode reaction
                let symp_drive = (total_lp - self.last_string_lp[s]) * symp_gain
                    + body_mode_fb * profile.strings[s].bridge_admittance;
                #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
                let (bf, bx, tap) = self.strings[s].process_sample_with_vib(
                    symp_drive,
                    vib_semi[s],
                    &profile.strings[s],
                    &profile.excitation,
                    &gp,
                    &mut self.rng,
                );
                #[cfg(not(all(target_arch = "wasm32", target_feature = "simd128")))]
                let (bf, bx, tap) = self.strings[s].process_sample(
                    symp_drive,
                    &profile.strings[s],
                    &profile.excitation,
                    &gp,
                    &mut self.rng,
                );
                self.last_string_lp[s] =
                    sanitize((1.0 - symp_lp_a) * bf + symp_lp_a * self.last_string_lp[s]);
                self.level[s] += (self.level_target[s] - self.level[s]) * gain_alpha;
                let (bf, bx, tap) = (bf * self.level[s], bx * self.level[s], tap * self.level[s]);
                bridge_sum += bf;
                bridge_x_sum += bx;
                bridge_tilt += bf * STRING_PAN[s];
                tap_sum += tap;
            }
            self.last_bridge_raw = sanitize(bridge_sum);
            // Band-limited (65 Hz HPF .. 1750 Hz LPF) wooden bridge bus for musical harmonic sympathy
            let raw_symp_bus = self.last_string_lp[0]
                + self.last_string_lp[1]
                + self.last_string_lp[2]
                + self.last_string_lp[3]
                + self.last_string_lp[4]
                + self.last_string_lp[5];
            self.symp_hp_state = sanitize((1.0 - symp_hp_a) * raw_symp_bus + symp_hp_a * self.symp_hp_state);
            self.last_bridge_bus = sanitize(raw_symp_bus - self.symp_hp_state);

            let (bl, br) = self.body.process_sample_full(bridge_sum, bridge_x_sum, bridge_tilt, tap_sum);
            self.gain_smooth += (target_gain - self.gain_smooth) * gain_alpha;

            // Leaves room before the limiter
            let drive = self.gain_smooth * 0.84;
            let dl = sanitize(bl * drive);
            let dr = sanitize(br * drive);

            // 130 Hz sidechain HPF (68% HPF + 32% fullband) prevents low E2/A0 boom from pumping treble sparkle
            self.sc_hp_l = sanitize((1.0 - sc_hp_a) * dl + sc_hp_a * self.sc_hp_l);
            self.sc_hp_r = sanitize((1.0 - sc_hp_a) * dr + sc_hp_a * self.sc_hp_r);
            let scl = dl - 0.68 * self.sc_hp_l;
            let scr = dr - 0.68 * self.sc_hp_r;

            // Stereo-linked max-channel true-RMS energy integration (catches panned treble & bass peaks equally!)
            let inst_sq = (scl * scl).max(scr * scr);
            self.rms_sq_env = sanitize(self.rms_sq_env + (inst_sq - self.rms_sq_env) * rms_alpha);

            // Gentle optical gain curve computed smoothly in power domain (no sqrt/log needed)
            let target_comp_g = if self.rms_sq_env > RMS_THRESH_SQ {
                let ratio = self.rms_sq_env / RMS_THRESH_SQ;
                1.0 / (1.0 + 0.32 * (ratio - 1.0))
            } else {
                1.0
            };
            let target_comp_g = clamp(target_comp_g, 0.45, 1.0);
            let g_rate = if target_comp_g < self.comp_gain_smooth {
                gain_att
            } else {
                gain_rel
            };
            self.comp_gain_smooth += (target_comp_g - self.comp_gain_smooth) * g_rate;

            let makeup = self.comp_gain_smooth * 1.15;
            let ml = sanitize(dl * makeup);
            let mr = sanitize(dr * makeup);

            // Transparent peak-hold envelope + single-stage 0.12 ms attack / 180 ms slow-release leveler:
            // Eliminates 2-stage attack lag so ff 6-string strum transients NEVER slam into soft_ceil!
            let inst_pk = abs_f32(ml).max(abs_f32(mr));
            if inst_pk > self.peak_env {
                self.peak_env = inst_pk;
            } else {
                self.peak_env = sanitize(self.peak_env + (inst_pk - self.peak_env) * peak_rel);
            }
            let target_pk_g = if self.peak_env > PEAK_THRESH {
                clamp(PEAK_THRESH / self.peak_env, 0.35, 1.0)
            } else {
                1.0
            };
            let pg_rate = if target_pk_g < self.peak_gain_smooth { peak_att } else { peak_rel };
            self.peak_gain_smooth += (target_pk_g - self.peak_gain_smooth) * pg_rate;

            out_l[i] = soft_ceil(sanitize(ml * self.peak_gain_smooth));
            out_r[i] = soft_ceil(sanitize(mr * self.peak_gain_smooth));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{alloc, boxed::Box, vec, vec::Vec};

    /// The defaults, in the order of `Param`.
    const USUAL: [f32; PARAMS] = [
        0.0, 0.0, 0.0, 0.58, 0.78, 0.64, 0.52, 0.2, 0.58, 0.36, 0.0, 0.72, 0.22, 0.32, 0.0, 0.0, 0.0, 0.3, 0.42, 0.38, 0.28, 1.8, 0.45, 0.5, 0.7, 0.6, 0.25, 4.0, 0.35, 0.4, 0.48, 0.56, 0.35, 0.45, 0.72, 5.4, 22.0,
    ];
    type Sound = [Vec<f32>; 2];

    fn guitar(rate: f32, changes: &[(Param, f32)]) -> Box<AcousticGuitar> {
        // SAFETY: the type is `Zeroed`, and the box owns memory of its layout.
        let mut g = unsafe { Box::from_raw(alloc::alloc_zeroed(alloc::Layout::new::<AcousticGuitar>()).cast::<AcousticGuitar>()) };
        g.init(rate);
        let mut values = USUAL;
        changes.iter().for_each(|(p, v)| values[*p as usize] = *v);
        g.set(&values);
        g
    }
    fn run(g: &mut AcousticGuitar, seconds: f32) -> Sound {
        let frames = (seconds * g.sample_rate) as usize;
        let mut out = [vec![0.0; frames], vec![0.0; frames]];
        let [l, r] = &mut out;
        l.chunks_mut(128).zip(r.chunks_mut(128)).for_each(|(l, r)| g.process(l, r));
        out
    }
    fn peak(x: &Sound) -> f32 {
        x.iter().flatten().fold(0.0, |m, v| if v.is_finite() { m.max(v.abs()) } else { f32::INFINITY })
    }
    fn chord(g: &mut AcousticGuitar, pitches: &[f32], velocity: f32, articulation: u32, length: u32) {
        pitches.iter().for_each(|p| g.note_on(*p as u64, *p, velocity, articulation, length));
    }
    const G: [f32; 6] = [43.0, 47.0, 50.0, 55.0, 59.0, 67.0];

    #[test]
    fn every_key_is_in_tune() {
        let still = [(Param::TuningDrift, 0.0), (Param::PitchGlide, 0.0), (Param::BodyMix, 0.0), (Param::RoomMix, 0.0), (Param::SympatheticLevel, 0.0)];
        for rate in [44100.0, 48000.0, 96000.0] {
            for pitch in (40..=84).step_by(4) {
                let mut g = guitar(rate, &still);
                g.note_on(1, pitch as f32, 0.6, 1, 0);
                run(&mut g, 0.15);
                let [l, _] = run(&mut g, 0.35);
                // The strongest pitch near the wanted one, by the correlation with a sine and a cosine under a window.
                let level = |cents: f64| {
                    let step = std::f64::consts::TAU * 440.0 * ((pitch as f64 - 69.0 + cents / 100.0) / 12.0).exp2() / rate as f64;
                    let n = l.len() as f64;
                    let part = |f: fn(f64) -> f64| l.iter().enumerate().map(|(i, x)| *x as f64 * f(step * i as f64) * (std::f64::consts::PI * i as f64 / n).sin().powi(2)).sum::<f64>();
                    part(f64::sin).hypot(part(f64::cos))
                };
                let best = (-60..=60).map(|c| c as f64).max_by(|a, b| level(*a).total_cmp(&level(*b))).unwrap();
                assert!(best.abs() <= 12.0, "key {pitch} at {rate}: {best} cents");
            }
        }
    }

    #[test]
    fn stays_finite_below_full_level_and_ends() {
        for rate in [44100.0, 48000.0, 96000.0] {
            for model in 0..4 {
                let mut g = guitar(rate, &[(Param::Model, model as f32)]);
                assert!(g.silent());
                chord(&mut g, &G, 0.9, 1, 0);
                assert!(!g.silent());
                let loud = peak(&run(&mut g, 1.0));
                assert!((0.05..1.0).contains(&loud), "model {model} at {rate}: {loud}");
                G.iter().for_each(|p| g.note_off(*p as u64, 0.5));
                let seconds = (0..20).find(|_| {
                    run(&mut g, 1.0);
                    g.silent()
                });
                assert!(seconds.is_some(), "model {model} at {rate} does not end");
            }
        }
    }

    #[test]
    fn every_setting_is_heard() {
        // A slur, a palm mute, a vibrato, a bent and a wound string, and both strokes.
        let play = |changes: &[(Param, f32)]| {
            let mut g = guitar(48000.0, changes);
            g.tempo(150.0);
            let mut all = Vec::new();
            for (n, articulation) in [1, 9, 7, 4].into_iter().enumerate() {
                g.note_on(n as u64 + 100, 45.0 + n as f32 * 2.0, 0.9, articulation, 0);
                all.extend(run(&mut g, 0.12).concat());
                g.note_off(n as u64 + 100, 0.9);
            }
            chord(&mut g, &G, 0.5, 1, 9600);
            all.extend(run(&mut g, 0.25).concat());
            chord(&mut g, &[67.0, 59.0, 55.0, 50.0, 47.0, 43.0], 0.9, 1, 9600);
            all.extend(run(&mut g, 0.25).concat());
            // More low notes than low strings.
            for p in [40.0, 41.0, 42.0] {
                g.note_on(p as u64, p, 0.8, 1, 0);
                all.extend(run(&mut g, 0.05).concat());
            }
            all
        };
        let usual = play(&[]);
        assert!(usual == play(&[]));
        for i in 0..PARAMS {
            // SAFETY: the numbers of `Param` go from 0 to `PARAMS - 1`.
            let p: Param = unsafe { core::mem::transmute(i) };
            let value = match p {
                Param::Capo | Param::StrumUpStrings | Param::Model => 2.0,
                Param::BodyWood | Param::StringMaterial | Param::StringMode | Param::TuningPreset => 1.0,
                Param::VibratoRate => 8.0,
                Param::VibratoDepth => 60.0,
                Param::TuningDrift => 12.0,
                _ if USUAL[i] > 0.5 => 0.1,
                _ => 0.9,
            };
            assert!(usual != play(&[(p, value)]), "parameter {i}");
        }
    }

    #[test]
    fn every_articulation_is_heard() {
        let play = |articulation: u32| {
            let mut g = guitar(48000.0, &[]);
            g.note_on(1, 52.0, 0.8, 1, 0);
            run(&mut g, 0.1);
            g.note_off(1, 0.5);
            g.note_on(2, 54.0, 0.8, articulation, 0);
            let mut out = run(&mut g, 0.3).concat();
            g.note_off(2, 0.5);
            out.extend(run(&mut g, 0.3).concat());
            assert!(out.iter().all(|x| x.is_finite() && x.abs() < 1.0), "articulation {articulation}");
            out
        };
        let sounds: Vec<_> = (1..=15).map(play).collect();
        for a in 0..15 {
            for b in 0..a {
                // A bend comes as a pitch curve, so its pluck is a plain one. A mute without a sounding string is a dead note.
                assert_eq!(sounds[a] == sounds[b], (a, b) == (5, 0) || (a, b) == (10, 7), "{} {}", a + 1, b + 1);
            }
        }
    }

    #[test]
    fn a_slur_stays_on_the_string_and_let_ring_goes_on() {
        let mut g = guitar(48000.0, &[]);
        g.note_on(1, 52.0, 0.8, 1, 0);
        run(&mut g, 0.1);
        g.note_off(1, 0.5);
        g.note_on(2, 54.0, 0.8, 2, 0);
        run(&mut g, 0.01);
        assert_eq!(g.sounding().count_ones(), 1);
        let rest = |articulation| {
            let mut g = guitar(48000.0, &[]);
            g.note_on(1, 52.0, 0.8, articulation, 0);
            run(&mut g, 0.2);
            g.note_off(1, 0.5);
            run(&mut g, 0.8);
            peak(&run(&mut g, 0.2))
        };
        assert!(rest(13) > 4.0 * rest(1), "{} {}", rest(13), rest(1));
    }

    /// When each string of a stroke sounds, in milliseconds, from the first string that does.
    fn stroke(pitches: &[f32], changes: &[(Param, f32)], bpm: f32) -> Vec<(usize, f32)> {
        let mut g = guitar(48000.0, changes);
        g.tempo(bpm);
        chord(&mut g, pitches, 0.7, 1, 24000);
        let mut times = Vec::new();
        for frame in 0..9600 {
            g.process(&mut [0.0], &mut [0.0]);
            for s in 0..STRING_COUNT {
                if g.strings[s].active && times.iter().all(|(known, _)| *known != s) {
                    times.push((s, frame as f32 / 48.0));
                }
            }
        }
        times
    }

    #[test]
    fn a_chord_is_a_stroke_in_the_order_it_is_written() {
        let exact = (Param::StrumHumanize, 0.0);
        let strings = |t: &[(usize, f32)]| t.iter().map(|t| t.0).collect::<Vec<_>>();
        let last = |t: &[(usize, f32)]| t.last().unwrap().1;
        let down = stroke(&G, &[exact], 100.0);
        assert_eq!(strings(&down), [5, 4, 3, 2, 1, 0]);
        assert!(down[0].1 == 0.0 && (15.0..60.0).contains(&last(&down)), "{down:?}");
        let mut up = G;
        up.reverse();
        assert_eq!(strings(&stroke(&up, &[(Param::StrumHumanize, 0.0)], 100.0)), [0, 1, 2, 3]);
        assert_eq!(strings(&stroke(&up, &[(Param::StrumHumanize, 0.0), (Param::StrumUpStrings, 2.0)], 100.0)), [0, 1]);
        assert!(last(&stroke(&G, &[(Param::StrumHumanize, 0.0)], 180.0)) < 0.8 * last(&down));
        assert!(last(&stroke(&G, &[(Param::StrumHumanize, 0.0), (Param::StrumSpeed, 1.0)], 100.0)) < 0.6 * last(&down));
        // Two notes are not a stroke.
        assert_eq!(last(&stroke(&G[..2], &[], 100.0)), 0.0);
    }

    #[test]
    fn the_hand_leaves_the_strings_before_the_next_chord() {
        let lifted = |gap: f32, articulation: u32| {
            let mut g = guitar(48000.0, &[(Param::ChordChangeGap, gap), (Param::StrumHumanize, 0.0)]);
            chord(&mut g, &G, 0.7, articulation, 24000);
            (0..24000).find(|_| {
                g.process(&mut [0.0], &mut [0.0]);
                g.waiting.iter().all(Option::is_none) && g.lift.iter().all(|t| *t == NEVER)
            })
        };
        let [short, long] = [0.1, 1.0].map(|gap| lifted(gap, 1).unwrap());
        assert!(long < short && short < 24000 - 300, "{long} {short}");
        assert!(lifted(1.0, 13).unwrap() < 9600);
    }

    #[test]
    fn a_seventh_note_takes_a_string() {
        let mut g = guitar(48000.0, &[]);
        chord(&mut g, &[43.0, 47.0, 50.0, 55.0, 59.0, 62.0, 67.0, 71.0], 0.8, 1, 0);
        run(&mut g, 0.2);
        assert_eq!(g.sounding(), 0b111111);
        g.note_on(99, 76.0, 0.8, 1, 0);
        assert!(peak(&run(&mut g, 0.2)) < 1.0);
        assert!(g.string_of(99).is_some());
        (43..=99).for_each(|id| g.note_off(id, 0.5));
        run(&mut g, 15.0);
        assert!(g.silent());
    }

    #[test]
    fn expressions_wait_with_their_note() {
        let play = |events: &[(u32, f32)]| {
            let mut g = guitar(48000.0, &[]);
            chord(&mut g, &G, 0.8, 1, 0);
            g.process(&mut [0.0; 8], &mut [0.0; 8]);
            for (expression, value) in events {
                G.iter().for_each(|p| g.express(*p as u64, *expression, *value));
            }
            run(&mut g, 0.3)
        };
        let usual = play(&[]);
        for (expression, value) in [(1, 2.0), (2, 1.0), (3, 1.0), (4, 0.3)] {
            assert!(usual != play(&[(expression, value)]), "expression {expression}");
        }
        assert!(peak(&play(&[(4, 0.0)])) < 0.5 * peak(&usual));
    }

    #[test]
    fn a_short_note_of_a_stroke_still_sounds() {
        let mut g = guitar(48000.0, &[(Param::StrumSpeed, 0.0)]);
        chord(&mut g, &G, 0.8, 1, 0);
        run(&mut g, 0.01);
        G.iter().for_each(|p| g.note_off(*p as u64, 0.5));
        run(&mut g, 0.1);
        assert!(g.sounding() & 1 != 0);
        run(&mut g, 15.0);
        assert!(g.silent());
    }

    #[test]
    fn plays_the_same_again_after_a_reset() {
        let mut g = guitar(48000.0, &[]);
        let play = |g: &mut AcousticGuitar| {
            chord(g, &G, 0.8, 1, 9600);
            run(g, 0.5)
        };
        let first = play(&mut g);
        g.reset();
        assert!(g.silent());
        assert!(first == play(&mut g));
    }
}
