//! One note: oscillators, envelopes, modulation and filter.
use crate::{
    index as p,
    patch::{exp2, exp2x4, Patch, Source, Stage, Values},
    tables::{Morph, Tables},
};
use soraoto_dsp::{
    math::sine_turns_x4,
    rng::Noise,
    simd::{floor, F32x4},
};
use soraoto_grand_piano::GrandPiano;
use soraoto_physical::{self as physical, Bank, Play, Pluck, Position, Tuning};

/// Level at each side for a sound in the middle, and how far panning moves it.
const CENTRE: f32 = 0.707_106_78;
const PAN: f32 = 0.62;

/// What all voices share while one sample is computed.
pub struct Shared<'a> {
    pub values: &'a Values,
    pub patch: &'a Patch,
    pub tables: &'a Tables,
    pub cutoff: f32,
    pub lfo: [f32; 2],
    pub piano: &'a GrandPiano,
    pub noise: &'a mut Noise,
    /// Smoothed noise, for its colour.
    pub smooth_noise: &'a mut f32,
}

/// A value that follows its target within 4 ms, so that expressions do not click.
#[derive(Copy, Clone)]
struct Follow {
    now: f32,
    target: f32,
}

impl Follow {
    const fn at(x: f32) -> Self {
        Self { now: x, target: x }
    }
    #[inline(always)]
    fn next(&mut self, share: f32) -> f32 {
        self.now += (self.target - self.now) * share;
        self.now
    }
}

#[derive(Copy, Clone)]
struct Level {
    now: f32,
    stage: Stage,
    release_from: f32,
}

impl Level {
    const START: Self = Self { now: 0.0, stage: Stage::Attack, release_from: 0.0 };
    fn release(&mut self) {
        (self.stage, self.release_from) = (Stage::Release, self.now);
    }
}

#[derive(Copy, Clone)]
pub struct Voice {
    pub id: u64,
    pub key_down: bool,
    pub sostenuto: bool,
    pub age: f32,
    /// Pitch of the key, with its expression, and where the glide is.
    key: f32,
    pitch: f32,
    glide: f32,
    velocity: f32,
    pressure: Follow,
    timbre: Follow,
    volume: Follow,
    pan: Follow,
    amp: Level,
    filter: Level,
    a: [F32x4; 2],
    b: [F32x4; 2],
    sub: f32,
    lfo: [f32; 2],
    drift: f32,
    /// Fixed random deviations of this note.
    timbre_bias: f32,
    pan_bias: f32,
    /// State of the filter, left and right.
    state: [F32x4; 2],
    out: F32x4,
    /// Physical models: what the instrument remembers, where its string is, and the resonator of the modulation.
    model: physical::State,
    string: Position,
    extra: Bank,
    /// The piano: the noise of the felt, softened twice, and its level.
    felt: [f32; 2],
    hammer_noise: f32,
    /// The last output of the note this one replaced, fading out.
    tail: F32x4,
    fade: f32,
}

#[inline(always)]
fn wrap(x: f32) -> f32 {
    x - floor(x)
}
#[inline(always)]
fn wrap4(x: F32x4) -> F32x4 {
    x - x.floor()
}
#[inline(always)]
fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}
#[inline(always)]
fn splat(x: f32) -> F32x4 {
    F32x4::splat(x)
}
#[inline(always)]
pub fn soften(x: F32x4) -> F32x4 {
    x / (splat(1.0) + splat(0.55) * x.abs())
}

/// Moves the middle of the wave, at half a turn, to `middle`.
#[inline(always)]
fn bend(phase: F32x4, middle: f32) -> F32x4 {
    let (m, half) = (splat(middle), splat(0.5));
    let late = half + ((phase - m) / splat(1.0 - middle)) * half;
    m.select_gt(phase, (phase / m) * half, late)
}

#[inline(always)]
fn distort(phase: F32x4, amount: f32) -> F32x4 {
    if amount.abs() < 0.0001 {
        phase
    } else {
        bend(phase, (0.5 + amount * 0.42).clamp(0.08, 0.92))
    }
}

/// From `a` towards `b`, the shorter way around the turn.
#[inline(always)]
fn blend_phase(a: F32x4, b: F32x4, t: f32) -> F32x4 {
    let (d, one, half) = (b - a, splat(1.0), splat(0.5));
    let d = d.select_gt(half, d - one, d);
    let d = splat(-0.5).select_gt(d, d + one, d);
    wrap4(a + d * splat(t))
}

/// One wavetable oscillator of a group of four, with its pulse width and warp.
#[inline(always)]
fn oscillator(tables: &Tables, morph: &Morph, phase: F32x4, hz: F32x4, warp: f32, width: f32) -> F32x4 {
    let mut phase = wrap4(phase);
    if morph.pulse > 0.0001 {
        phase = phase + (bend(phase, width) - phase) * splat(morph.pulse);
    }
    if warp > 0.0001 {
        phase = wrap4(phase + sine_turns_x4(phase) * splat(warp) * splat(0.115));
    }
    tables.read(morph, phase, hz)
}

#[derive(Default)]
struct Modulation {
    pitch: f32,
    cutoff: f32,
    position: [f32; 2],
    formant: f32,
    body: f32,
    vibrato: f32,
    amplitude: f32,
    pan: f32,
}

impl Voice {
    pub fn idle() -> Self {
        let zero = splat(0.0);
        Self {
            id: 0,
            key_down: false,
            sostenuto: false,
            age: 0.0,
            key: 0.0,
            pitch: 0.0,
            glide: 0.0,
            velocity: 0.0,
            pressure: Follow::at(0.0),
            timbre: Follow::at(0.5),
            volume: Follow::at(1.0),
            pan: Follow::at(0.0),
            amp: Level::START,
            filter: Level::START,
            a: [zero; 2],
            b: [zero; 2],
            sub: 0.0,
            lfo: [0.0; 2],
            drift: 0.0,
            timbre_bias: 0.0,
            pan_bias: 0.0,
            state: [zero; 2],
            out: zero,
            model: physical::State::silent(),
            string: Position::START,
            extra: Bank::silent(),
            felt: [0.0; 2],
            hammer_noise: 0.0,
            tail: zero,
            fade: 0.0,
        }
    }

    /// Starts a note. `sounding`: the voice still plays another one, which fades out within 4 ms.
    pub fn start(&mut self, id: u64, pitch: f32, velocity: f32, sounding: bool, values: &Values, noise: &mut Noise) {
        let old = *self;
        *self = Self { id, key_down: true, key: pitch, pitch, glide: pitch, velocity: velocity.clamp(0.0, 1.0), ..Self::idle() };
        if values[p::PORTAMENTO] > 0.0001 && old.glide > 0.0 {
            self.glide = old.glide;
        }
        if sounding {
            (self.tail, self.fade) = (old.out, 1.0);
            if values[p::RETRIGGER] < 0.5 {
                (self.amp.now, self.filter.now) = (old.amp.now, old.filter.now);
            }
        }
        // The order of these draws decides what a note sounds like.
        self.lfo = [(); 2].map(|_| wrap(noise.next() * 0.5));
        self.drift = wrap(noise.next() * 0.5);
        self.timbre_bias = noise.next();
        self.pan_bias = noise.next();
        let random = values[p::PHASE_RANDOM];
        let (mut a, mut b) = ([[0.0; 4]; 2], [[0.0; 4]; 2]);
        for u in 0..8 {
            let phase = wrap((u + 1) as f32 * 0.173205 + noise.next() * 0.5 * random);
            a[u / 4][u % 4] = phase;
            b[u / 4][u % 4] = wrap(phase + 0.2718 + noise.next() * 0.35 * random);
        }
        (self.a, self.b) = (a.map(F32x4::new), b.map(F32x4::new));
        self.sub = wrap(noise.next() * 0.5 * random);
    }

    /// Plucks the string of this voice. In a legato phrase, each key does it again.
    pub fn pluck(&mut self, string: &Pluck, line: &mut [f32], noise: &mut Noise) {
        self.string = string.pluck(line, 440.0 * exp2((self.glide - 69.0) / 12.0), self.velocity, noise);
    }

    /// Where the hammer of this voice strikes and how hard, with its noise as it is set now.
    pub fn hammer(&mut self, values: &Values) -> (f32, f32) {
        self.hammer_noise = values[p::PIANO_HAMMER_NOISE];
        (self.key, self.velocity)
    }
    /// The key, if it or the sostenuto pedal holds the note.
    pub fn held_key(&self) -> Option<f32> {
        (self.key_down || self.sostenuto).then_some(self.key)
    }

    /// Goes on with another key without a new attack, unless the note was already ending.
    pub fn retarget(&mut self, id: u64, pitch: f32, velocity: f32) {
        (self.id, self.key, self.pitch, self.velocity) = (id, pitch, pitch, velocity.clamp(0.0, 1.0));
        (self.key_down, self.sostenuto) = (true, false);
        (self.pressure.target, self.timbre.target, self.volume.target, self.pan.target) = (0.0, 0.5, 1.0, 0.0);
        if self.releasing() {
            (self.amp.stage, self.filter.stage) = (Stage::Attack, Stage::Attack);
        }
    }

    pub fn release(&mut self) {
        if !self.releasing() {
            self.amp.release();
            self.filter.release();
        }
    }
    pub fn releasing(&self) -> bool {
        self.amp.stage == Stage::Release
    }

    /// How much this voice would be missed: least while it ends, then when it is quiet or old.
    pub fn importance(&self) -> f32 {
        self.amp.now - if self.releasing() { 2.0 } else { 0.0 } - 0.00005 * self.age
    }

    pub fn express(&mut self, expression: u32, value: f32) {
        match expression {
            1 => self.pitch = self.key + value.clamp(-48.0, 48.0),
            2 => self.pressure.target = value.clamp(0.0, 1.0),
            3 => self.timbre.target = value.clamp(0.0, 1.0),
            4 => self.volume.target = value.clamp(0.0, 1.0),
            5 => self.pan.target = value.clamp(-1.0, 1.0),
            _ => {}
        }
    }

    #[inline(always)]
    fn modulation(&self, patch: &Patch, lfo: [f32; 2]) -> Modulation {
        let mut m = Modulation::default();
        for route in &patch.routes[..patch.route_count] {
            let source = match route.source {
                1 => lfo[0],
                2 => lfo[1],
                3 => self.amp.now,
                4 => self.filter.now,
                5 => self.velocity,
                6 => self.pressure.now,
                7 => self.timbre.now,
                8 => self.age / (self.age + 1.0),
                _ => self.timbre_bias,
            };
            let x = source * route.amount;
            match route.destination {
                0 => m.pitch += x * 2.0,
                1 => m.cutoff += x * 4.0,
                2 => m.position[0] += x * 0.45,
                3 => m.position[1] += x * 0.45,
                4 => m.formant += x,
                5 => m.body += x,
                6 => m.vibrato += x,
                7 => m.amplitude += x,
                _ => m.pan += x,
            }
        }
        m
    }

    /// The next sample, left and right in the first two lanes. None when the note has ended.
    #[inline(always)]
    pub fn next(&mut self, s: &mut Shared, line: &mut [f32]) -> Option<F32x4> {
        let (v, patch) = (s.values, s.patch);
        self.amp.now = patch.amp.next(self.amp.now, &mut self.amp.stage, self.amp.release_from);
        self.filter.now = patch.filter.next(self.filter.now, &mut self.filter.stage, self.filter.release_from);
        if self.releasing() && self.amp.now == 0.0 {
            return None;
        }
        let share = patch.expression;
        let (volume, pan, pressure, timbre) = (self.volume.next(share), self.pan.next(share), self.pressure.next(share), self.timbre.next(share));
        let blow = if let Source::Piano = patch.source { s.piano.blow(self.key) } else { 0.0 };
        if let Source::Piano = patch.source {
            // Without the noise of its hammer this voice adds nothing.
            let [l, r, ..] = self.out.abs().to_array();
            if blow == 0.0 && self.fade <= 0.0 && l < 1e-7 && r < 1e-7 {
                (self.out, self.glide) = (splat(0.0), self.pitch);
                self.age += patch.period;
                return Some(self.out);
            }
        }
        self.glide += (self.pitch - self.glide) * patch.glide;

        let [lfo1, lfo2, drift, _] = sine_turns_x4(F32x4::new([self.lfo[0], self.lfo[1], self.drift, 0.0])).to_array();
        let own = v[p::VOICE_LFO_SPREAD];
        let lfo = [lerp(s.lfo[0], lfo1, own), lerp(s.lfo[1], lfo2, own)];
        let m = self.modulation(patch, lfo);
        self.lfo[0] = wrap(self.lfo[0] + (patch.lfo_steps[0] * (0.965 + 0.07 * self.drift)) / patch.rate);
        self.lfo[1] = wrap(self.lfo[1] + (patch.lfo_steps[1] * (0.94 + 0.12 * self.lfo[0])) / patch.rate);
        self.drift = wrap(self.drift + patch.drift_step);

        let vibrato = v[p::LFO1_PITCH] / 100.0 + m.vibrato * 0.55;
        // Several players of a physical model each have a vibrato of their own.
        let together = if patch.players { 0.0 } else { lfo[0] * vibrato };
        let bend = together + drift * v[p::VOICE_DRIFT] / 100.0 + m.pitch;
        let octaves = v[p::FILTER_ENV_AMOUNT] * self.filter.now * 4.0
            + (self.velocity - 0.5) * v[p::VELOCITY_TO_FILTER] * 2.0
            + pressure * v[p::PRESSURE_TO_FILTER] * 2.0
            + ((self.glide - 60.0) / 12.0) * v[p::KEYTRACK]
            + lfo[0] * v[p::LFO1_CUTOFF] * 1.5
            + m.cutoff;
        let [ratio, open, ..] = exp2x4(F32x4::new([(self.glide + bend - 69.0) / 12.0, octaves, 0.0, 0.0])).to_array();
        let hz = 440.0 * ratio;
        let cutoff = (s.cutoff * open).clamp(20.0, patch.rate * 0.445) / patch.rate;
        self.sub = wrap(self.sub + hz * patch.sub_ratio / patch.rate);
        let grown = (self.age / patch.age_seconds).min(1.0);
        let [ageing, sub, sin, cos] = sine_turns_x4(F32x4::new([self.drift * 0.73 + grown * 0.21, self.sub, cutoff * 0.5, cutoff * 0.5 + 0.25])).to_array();
        let ageing = ageing * v[p::VOICE_AGE_MOTION];

        let pan = v[p::PAN] + pan + m.pan * 0.72;
        let spread = v[p::VOICE_PAN_SPREAD];
        let [left, right] = match &patch.source {
            Source::Wavetable => self.wavetables(s, hz, pan + self.pan_bias * spread * 0.38 + ageing * spread * 0.08, [lfo[1], timbre, ageing], sub, &m),
            source => {
                let side = match source {
                    Source::Piano => (((self.glide - 21.0) / 87.0).clamp(0.0, 1.0) - 0.5) * v[p::PIANO_STEREO_WIDTH] * 0.52,
                    Source::Model(physical::Model::Bowed(_)) => sine_turns_x4(splat(self.lfo[1] + 0.17)).to_array()[0] * (0.012 + 0.032 * own),
                    _ => 0.0,
                };
                let mut x = if let Source::Piano = source {
                    /// Felt is soft: two poles at this frequency keep its noise from sounding as a click.
                    const FELT: f32 = core::f32::consts::TAU * 1200.0;
                    const NOISE: f32 = 5.0e-3;
                    let share = FELT / (patch.rate + FELT);
                    self.felt[0] += share * (s.noise.next() - self.felt[0]);
                    self.felt[1] += share * (self.felt[0] - self.felt[1]);
                    [blow * self.felt[1] * self.hammer_noise * NOISE; 2]
                } else {
                    let step = self.steps(patch, hz, vibrato);
                    // Breath and bow move with the vibrato, fully from a depth of 12 cents.
                    let sway = lfo[0] * (vibrato * 8.0).clamp(-1.0, 1.0);
                    let play = Play { hz, phase: self.a, step, ensemble: &patch.ensemble, age: self.age, velocity: self.velocity, pressure, timbre, formant: m.formant, sway };
                    let x = match source {
                        Source::String(string) => [string.next(&mut self.model, line, &mut self.string, &play); 2],
                        Source::Model(model) => model.next(&mut self.model, &play, s.noise),
                        _ => [0.0; 2],
                    };
                    for (phase, step) in self.a.iter_mut().zip(step).take(patch.groups) {
                        *phase = wrap4(*phase + step);
                    }
                    x
                };
                if m.body.abs() > 0.0001 {
                    let tuning = Tuning::fixed([lerp(145.0, 760.0, (0.5 + 0.5 * m.body).clamp(0.0, 1.0)); 4], [4.0 + m.body.abs() * 9.0; 4], patch.rate);
                    let more = self.extra.next((x[0] + x[1]) * 0.5, &tuning).to_array()[0] * m.body * 0.3;
                    x = x.map(|x| x + more);
                }
                let pan = (pan + side + self.pan_bias * spread * 0.28 + ageing * spread * 0.06).clamp(-1.0, 1.0) * PAN;
                [x[0] * CENTRE * (1.0 - pan), x[1] * CENTRE * (1.0 + pan)]
            }
        };
        let g = sin / cos;
        let filtered = if v[p::STEREO_FILTER] >= 0.5 {
            self.filter(patch, F32x4::new([left, right, 0.0, 0.0]), g, v[p::FILTER_MODE])
        } else {
            let (mid, side) = ((left + right) * 0.5, (left - right) * 0.5 * 0.72);
            self.filter(patch, splat(mid), g, v[p::FILTER_MODE]) + F32x4::new([side, -side, 0.0, 0.0])
        };
        // The piano's velocity is already in the force of its hammer.
        let velocity = if let Source::Piano = patch.source { 0.7 + 0.3 * self.velocity } else { self.velocity };
        let gain = velocity * volume * self.amp.now * v[p::VOICE_GAIN] * (1.0 + m.amplitude * 0.72).clamp(0.0, 1.72);
        let mut out = filtered * splat(gain);
        if self.fade > 0.0 {
            out = self.tail * splat(self.fade) + out * splat(1.0 - self.fade);
            self.fade -= 1.0 / (patch.rate * 0.004);
        }
        self.out = out;
        self.age += patch.period;
        Some(out)
    }

    /// Both oscillators, the sub-oscillator and the noise.
    #[inline(always)]
    fn wavetables(&mut self, s: &mut Shared, hz: f32, pan: f32, [lfo, timbre, ageing]: [f32; 3], sub: f32, m: &Modulation) -> [f32; 2] {
        let (v, patch) = (s.values, s.patch);
        let bias = self.timbre_bias * v[p::VOICE_TIMBRE_SPREAD] * 0.24;
        let touch = (timbre - 0.5) * v[p::TIMBRE_TO_POSITION];
        let positions = [
            v[p::OSC_A_POSITION] + lfo * v[p::LFO2_POSITION] * 0.25 + touch + bias + ageing * 0.045 + m.position[0],
            v[p::OSC_B_POSITION] - lfo * v[p::LFO2_POSITION] * 0.18 + touch * 0.7 - bias * 0.62 - ageing * 0.03 + m.position[1],
        ];
        let [left, right] = self.unison(s, hz, positions, pan);

        let white = s.noise.next();
        *s.smooth_noise += patch.noise_smoothing * (white - *s.smooth_noise);
        let color = v[p::NOISE_COLOR];
        let noise = if color < 0.0 { lerp(white, *s.smooth_noise, -color) } else { lerp(white, white - *s.smooth_noise, color) };
        let middle = sub * v[p::SUB_LEVEL] * 0.7071 + noise * v[p::NOISE_LEVEL] * 0.62;

        [left + middle, right + middle]
    }

    /// How far the next sample moves the phase of each player of a physical model. Players drift apart by about half of
    /// the detuning, each at its own pace.
    #[inline(always)]
    fn steps(&self, patch: &Patch, hz: f32, vibrato: f32) -> [F32x4; 2] {
        if !patch.players {
            return [splat(hz / patch.rate); 2];
        }
        const LANES: [[f32; 4]; 2] = [[0.0, 0.37, 0.71, 0.13], [0.55, 0.88, 0.29, 0.62]];
        /// Of a semitone, as a share of the frequency.
        const SEMITONE: f32 = core::f32::consts::LN_2 / 12.0;
        [0, 1].map(|group| {
            let lane = F32x4::new(LANES[group]);
            let own = sine_turns_x4(splat(self.lfo[0]) + lane + (lane - splat(0.4)) * splat(0.7 * self.age));
            let stray = sine_turns_x4(lane * splat(3.7) + (lane + splat(0.45)) * splat(0.6 * self.age));
            let bend = own * splat(vibrato) + stray * splat(patch.stray);
            patch.frequencies(group, hz)[0] / splat(patch.rate) * (splat(1.0) + bend * splat(SEMITONE))
        }).map(|step| step.max(splat(1e-9)))
    }

    /// All unison oscillators, left and right.
    #[inline(always)]
    fn unison(&mut self, s: &Shared, hz: f32, positions: [f32; 2], pan: f32) -> [f32; 2] {
        let (v, patch, tables) = (s.values, s.patch, s.tables);
        let (morph_a, morph_b) = (Morph::new(positions[0]), Morph::new(positions[1]));
        let (warp_a, warp_b, width) = (v[p::OSC_A_WARP], v[p::OSC_B_WARP], v[p::PULSE_WIDTH].clamp(0.05, 0.95));
        let (distortion, sync, fm) = (v[p::PHASE_DISTORTION], v[p::HARD_SYNC], v[p::FM_AMOUNT]);
        let (level_a, level_b, ring) = (splat(v[p::OSC_A_LEVEL]), splat(v[p::OSC_B_LEVEL]), splat(v[p::RING_MIX]));
        let rate = splat(patch.rate);
        let (mut left, mut right) = (0.0, 0.0);
        for group in 0..patch.groups {
            let [hz_a, hz_b] = patch.frequencies(group, hz);
            let phase_a = distort(self.a[group], distortion);
            let mut phase_b = distort(self.b[group], -distortion * 0.55);
            if sync > 0.0 {
                phase_b = blend_phase(phase_b, distort(wrap4(self.a[group] * splat(v[p::SYNC_RATIO])), -distortion * 0.65), sync);
            }
            let read_a = |phase| oscillator(tables, &morph_a, phase, hz_a, warp_a, width);
            let read_b = |phase| oscillator(tables, &morph_b, phase, hz_b, warp_b, width);
            let (a, b) = if v[p::FM_SOURCE] == 1.0 {
                let a = read_a(phase_a);
                (a, read_b(phase_b + a * splat(fm) * splat(0.18)))
            } else if v[p::FM_SOURCE] == 2.0 {
                let wander = sine_turns_x4(splat(self.drift * 7.13 + self.timbre_bias * 0.37));
                (read_a(phase_a + wander * splat(fm) * splat(0.12)), read_b(phase_b))
            } else {
                let b = read_b(phase_b);
                (read_a(phase_a + b * splat(fm) * splat(0.18)), b)
            };
            let sum = a * level_a + b * level_b;
            let [spread, used] = patch.spread(group);
            let mix = (sum + (a * b - sum) * ring) * used * splat(CENTRE);
            let pan = (splat(pan) + spread * splat(v[p::STEREO_SPREAD])).clamp(splat(-1.0), splat(1.0)) * splat(PAN);
            left += (mix - mix * pan).sum();
            right += (mix + mix * pan).sum();
            self.a[group] = wrap4(self.a[group] + hz_a / rate);
            self.b[group] = wrap4(self.b[group] + hz_b / rate);
        }
        [left / patch.unison, right / patch.unison]
    }

    /// State-variable filter whose input and states saturate. `g` is tan(pi f / rate).
    #[inline(always)]
    fn filter(&mut self, patch: &Patch, x: F32x4, g: f32, mode: f32) -> F32x4 {
        let [s1, s2] = self.state;
        let (g4, k) = (splat(g), patch.damping);
        let high = soften(x * splat(patch.drive)) - s2;
        let band = (s1 + g4 * high) * splat(1.0 / (1.0 + g * (g + k)));
        let low = s2 + g4 * band;
        let (band, low) = (soften(band * splat(1.04)), soften(low * splat(1.02)));
        self.state = [band + band - s1, low + low - s2];
        match mode {
            1.0 => band * splat(1.45),
            2.0 => high - splat(k) * band - low,
            _ => low,
        }
    }
}
