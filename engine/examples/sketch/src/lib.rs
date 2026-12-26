//! Example instrument with a screen: one hand-drawn wave. Shows a state, files, commands and a canvas (spec §70).
//! `hang` and `crash` let the tests of a Host see what a faulty editor does.
#![no_std]
use soraoto_dsp::math;
use soraoto_plugin_sdk::{
    abi::{
        abi::{E_ASSET_UNAVAILABLE, E_INTERNAL, E_INVALID_ARGUMENT, E_OUT_OF_MEMORY},
        cbor::{Reader, Writer},
    },
    export_plugin,
    host::{Asset, Progress},
    include_metadata, Audio, Buffer, Change, Config, Event, Heap, Metadata, Plugin, Target,
};

include_metadata!();
export_plugin!(Sketch);

const OUT: u32 = 2;
const POINTS: usize = 32;
const TAKE: &str = "take.bin";
/// Bytes of a recording: one second of the wave at 48 kHz.
const TAKE_BYTES: u64 = 48_000 * 4;
/// The place for files of the user. A wave is in the last bytes of one, so that a large file shows that only this part is read.
const MODELS: &str = "models";
/// The place that this plugin writes itself.
const WAVES: &str = "waves";
const STORED: &str = "last.wave";
const SHAPES: [(&str, &str); 3] = [("sine", "Sine"), ("saw", "Saw"), ("square", "Square")];

#[derive(Copy, Clone)]
struct Voice {
    id: u64,
    step: f32,
    phase: f32,
    amplitude: f32,
    held: bool,
}
const IDLE: Voice = Voice { id: 0, step: 0.0, phase: 0.0, amplitude: 0.0, held: false };

/// What the last command or the last events answer.
#[derive(Copy, Clone, Default)]
struct Output {
    result: Answer,
    song: bool,
    user: bool,
    /// The drag that begins or ends.
    begin: bool,
    end: bool,
    note: Option<bool>,
    release: Option<f32>,
    /// The place and size of a file to write, and whether the stored wave goes.
    write: Option<(&'static str, u64)>,
    delete: bool,
    draw: bool,
}
#[derive(Copy, Clone, Default)]
enum Answer {
    #[default]
    None,
    Number(u32),
    File,
    Shapes,
}

/// A file of the user that the song names.
#[derive(Copy, Clone)]
struct Model {
    name: [u8; 255],
    length: usize,
    size: u64,
    wave: [f32; POINTS],
}
impl Model {
    fn read(name: &str, size: u64, uri: &str) -> Result<Self, i32> {
        let mut bytes = [0u8; POINTS];
        let at = size.checked_sub(POINTS as u64).filter(|_| name.len() <= 255).ok_or(E_INVALID_ARGUMENT)?;
        Asset::open(uri)?.read(at, &mut bytes)?;
        let mut own = [0; 255];
        own[..name.len()].copy_from_slice(name.as_bytes());
        Ok(Self { name: own, length: name.len(), size, wave: bytes.map(|b| (b as f32 - 128.0) / 128.0) })
    }
    fn name(&self) -> &str {
        core::str::from_utf8(&self.name[..self.length]).unwrap_or_default()
    }
}

struct Sketch {
    sample_rate: f32,
    level: Change,
    decay: f32,
    voices: [Voice; 16],
    wave: [f32; POINTS],
    /// The wave as it was recorded, and how often it was.
    take: Option<[f32; POINTS]>,
    revision: u32,
    model: Option<Model>,
    /// How many files the place `waves` had when the Host last told.
    stored: u32,
    zoom: f64,
    size: [f64; 2],
    drag: bool,
    output: Output,
    spare: usize,
    mix: Buffer<f32>,
}

fn sine() -> [f32; POINTS] {
    core::array::from_fn(|i| math::sin(i as f32 / POINTS as f32 * core::f32::consts::TAU))
}

/// Calls `f(key, reader at the value)` for each entry. The host has checked the encoding.
fn each<'a>(bytes: &'a [u8], mut f: impl FnMut(&'a str, Reader<'a>)) {
    let mut r = Reader::new(bytes);
    let Some(mut map) = r.map() else { return };
    while let Some(Some(key)) = r.next_key(&mut map) {
        f(core::str::from_utf8(key).unwrap_or_default(), r.clone());
        if r.item().is_none() {
            return;
        }
    }
}

fn wave_of(mut r: Reader) -> Option<[f32; POINTS]> {
    let mut wave = [0.0; POINTS];
    (r.array()? == POINTS as u64).then_some(())?;
    for w in &mut wave {
        *w = r.f64().filter(|v| (-1.0..=1.0).contains(v))? as f32;
    }
    Some(wave)
}

impl Sketch {
    fn sound(&self) -> &[f32; POINTS] {
        self.take.as_ref().or(self.model.as_ref().map(|m| &m.wave)).unwrap_or(&self.wave)
    }
    fn draw_at(&mut self, x: f64, y: f64) {
        let at = (x / self.size[0].max(1.0) * POINTS as f64) as usize;
        self.wave[at.min(POINTS - 1)] = (1.0 - 2.0 * y / self.size[1].max(1.0)).clamp(-1.0, 1.0) as f32;
        (self.take, self.model) = (None, None);
    }
    fn drawing(&self, w: &mut Writer) {
        let [width, height] = self.size;
        w.map(4);
        w.text("canvas");
        w.text("wave");
        w.text("commands");
        w.array(4);
        w.array(2);
        w.text("fill");
        w.u32(0x7c5c_ffff);
        w.array(7);
        w.text("rect");
        [0.0, height / 2.0, width, 1.0, 0.0].iter().for_each(|v| w.f64(*v));
        w.text("fill");
        w.array(3);
        w.text("stroke");
        w.u32(0x7c5c_ffff);
        w.f64(2.0 * self.zoom);
        w.array(4);
        w.text("line");
        w.bytes_with(POINTS * 8, |b| {
            for (i, (p, v)) in b.chunks_exact_mut(8).zip(self.sound()).enumerate() {
                p[..4].copy_from_slice(&(((i as f64 + 0.5) / POINTS as f64 * width) as f32).to_le_bytes());
                p[4..].copy_from_slice(&(((1.0 - *v as f64) / 2.0 * height) as f32).to_le_bytes());
            }
        });
        w.bool(false);
        w.text("stroke");
        w.text("cursor");
        w.text("crosshair");
        w.text("regions");
        w.array(2);
        let mut region = |id: &str, label: &str, x: f64, value: f64, parameter: Option<u32>| {
            w.map(11);
            w.text("height");
            w.f64(height);
            w.text("id");
            w.text(id);
            w.text("label");
            w.text(label);
            w.text("parameter_id");
            match parameter {
                Some(p) => w.u32(p),
                None => w.null(),
            }
            w.text("role");
            w.text("slider");
            w.text("unit_id");
            w.null();
            w.text("value");
            w.f64(value);
            w.text("value_text");
            w.null();
            w.text("width");
            w.f64(width / 2.0);
            w.text("x");
            w.f64(x);
            w.text("y");
            w.f64(0.0);
        };
        region("first", "First sample", 0.0, (self.wave[0] as f64 + 1.0) / 2.0, None);
        region("level", "Level", width / 2.0, self.level.value as f64, Some(1));
    }
}

impl Plugin for Sketch {
    const METADATA: &'static Metadata = &METADATA;

    fn heap_bytes(config: &Config) -> usize {
        Heap::bytes::<f32>(config.max_frames as usize)
    }

    fn new(config: &Config, heap: &mut Heap) -> Self {
        let mix = heap.take(config.max_frames as usize);
        let level = Change { value: 0.0, end: 0.0 };
        Self {
            sample_rate: config.sample_rate,
            level,
            decay: 0.0,
            voices: [IDLE; 16],
            wave: sine(),
            take: None,
            revision: 0,
            model: None,
            stored: 0,
            zoom: 1.0,
            size: [1.0, 1.0],
            drag: false,
            output: Output::default(),
            spare: heap.rest(),
            mix,
        }
    }

    fn set_param(&mut self, index: usize, change: Change) {
        match index {
            0 => self.level = change,
            _ => self.decay = math::exp(-6.9 / (change.value * self.sample_rate)),
        }
    }

    fn event(&mut self, event: Event) {
        match event {
            Event::NoteOn { id, pitch, velocity, .. } => {
                let quietest = (0..self.voices.len()).fold(0, |a, b| if self.voices[b].amplitude < self.voices[a].amplitude { b } else { a });
                self.voices[quietest] = Voice { id, step: math::pitch_to_hz(pitch) / self.sample_rate, phase: 0.0, amplitude: velocity, held: true };
            }
            Event::NoteOff { id, .. } => self.voices.iter_mut().filter(|v| v.id == id).for_each(|v| v.held = false),
            _ => {}
        }
    }

    fn process(&mut self, audio: &mut Audio) {
        let frames = audio.frames();
        let wave = *self.sound();
        let mix = &mut self.mix[..frames];
        mix.fill(0.0);
        for v in self.voices.iter_mut().filter(|v| v.amplitude != 0.0) {
            for out in mix.iter_mut() {
                let at = v.phase * POINTS as f32;
                let i = (at as usize).min(POINTS - 1);
                let (a, b) = (wave[i], wave[(i + 1) % POINTS]);
                *out += (a + (b - a) * (at - i as f32)) * v.amplitude;
                v.phase += v.step;
                if v.phase >= 1.0 {
                    v.phase -= 1.0;
                }
                if !v.held {
                    v.amplitude *= self.decay;
                    if v.amplitude < 1e-5 {
                        v.amplitude = 0.0;
                    }
                }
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
        self.voices.iter().all(|v| v.amplitude == 0.0)
    }

    fn check_state(target: Target, state: &[u8], say: &mut impl FnMut(&str, &str)) {
        let mut wave = false;
        each(state, |key, mut r| match (target, key) {
            (Target::Song, "wave") => {
                wave = true;
                if wave_of(r).is_none() {
                    say("wave", "needs 32 numbers with a decimal point, from -1.0 to 1.0");
                }
            }
            (Target::Song, "take") => {
                if r.text() != Some(TAKE.as_bytes()) {
                    say("take", "is \"take.bin\"");
                }
            }
            (Target::Song, "model") => {
                if r.text().is_none_or(|t| t.is_empty() || t.len() > 255) {
                    say("model", "is the name of a file");
                }
            }
            (Target::User, "zoom") => {
                if r.f64().is_none_or(|z| !(1.0..=4.0).contains(&z)) {
                    say("zoom", "is a number from 1.0 to 4.0");
                }
            }
            (_, key) => say(key, "is not known"),
        });
        if target == Target::Song && !wave {
            say("wave", "is missing");
        }
    }

    fn set_state(&mut self, target: Target, state: &[u8]) -> Result<(), i32> {
        if target == Target::User {
            self.zoom = 1.0;
            each(state, |_, mut r| self.zoom = r.f64().unwrap_or(1.0));
            return Ok(());
        }
        let (mut wave, mut named, mut model) = (sine(), false, None);
        each(state, |key, mut r| match key {
            "wave" => wave = wave_of(r).unwrap_or(wave),
            "model" => model = r.text(),
            _ => named = true,
        });
        let there = model.is_none_or(|name| self.model.is_some_and(|m| m.name().as_bytes() == name));
        if (named && self.take.is_none()) || !there {
            return Err(E_ASSET_UNAVAILABLE);
        }
        self.wave = wave;
        if !named {
            self.take = None;
        }
        if model.is_none() {
            self.model = None;
        }
        Ok(())
    }

    fn write_state(&self, target: Target, w: &mut Writer) {
        if target == Target::User {
            w.map(1);
            w.text("zoom");
            return w.f64(self.zoom);
        }
        w.map(1 + self.take.is_some() as usize + self.model.is_some() as usize);
        if let Some(m) = &self.model {
            w.text("model");
            w.text(m.name());
        }
        if self.take.is_some() {
            w.text("take");
            w.text(TAKE);
        }
        w.text("wave");
        w.array(POINTS);
        self.wave.iter().for_each(|v| w.f64(*v as f64));
    }

    fn set_file(&mut self, name: &str, _size: u64, uri: &str) -> Result<(), i32> {
        if name != TAKE {
            return Err(E_INVALID_ARGUMENT);
        }
        // Reads only the part that it plays.
        let mut bytes = [0; POINTS * 4];
        if Asset::open(uri)?.read(0, &mut bytes)? != bytes.len() {
            return Err(E_INVALID_ARGUMENT);
        }
        self.take = Some(core::array::from_fn(|i| f32::from_le_bytes(core::array::from_fn(|k| bytes[i * 4 + k])).clamp(-1.0, 1.0)));
        Ok(())
    }
    fn files(&self, each: &mut impl FnMut(&str, u64, u64)) {
        if self.take.is_some() {
            each(TAKE, TAKE_BYTES, self.revision as u64);
        }
    }
    fn set_slot_file(&mut self, slot: &str, name: &str, size: u64, uri: &str) -> Result<(), i32> {
        if slot != MODELS {
            return Err(E_INVALID_ARGUMENT);
        }
        self.model = Some(Model::read(name, size, uri)?);
        Ok(())
    }
    fn slot_files(&self, each: &mut impl FnMut(&str, &str, u64)) {
        if let Some(m) = &self.model {
            each(MODELS, m.name(), m.size);
        }
    }
    fn read_file(&self, _: &str, offset: u64, into: &mut [u8]) {
        let Some(take) = &self.take else { return };
        for (i, b) in into.iter_mut().enumerate() {
            let at = offset as usize + i;
            *b = take[at / 4 % POINTS].to_le_bytes()[at % 4];
        }
    }

    fn written_size(&self, slot: &str, name: &str) -> Option<u64> {
        self.output.write.filter(|w| w.0 == slot && name == STORED).map(|w| w.1)
    }
    fn read_written(&self, _: &str, _: &str, offset: u64, into: &mut [u8]) {
        for (i, b) in into.iter_mut().enumerate() {
            let at = offset as usize + i;
            *b = self.sound()[at / 4 % POINTS].to_le_bytes()[at % 4];
        }
    }

    fn command(&mut self, index: usize, mut arguments: Reader) -> Result<(), i32> {
        self.output = Output::default();
        arguments.array();
        match METADATA.commands[index].0 {
            "shapes" => self.output.result = Answer::Shapes,
            "shape" => {
                self.wave = match arguments.text() {
                    Some(b"sine") => sine(),
                    Some(b"saw") => core::array::from_fn(|i| 1.0 - (i as f32 + 0.5) / POINTS as f32 * 2.0),
                    Some(b"square") => core::array::from_fn(|i| if i < POINTS / 2 { 1.0 } else { -1.0 }),
                    _ => return Err(E_INVALID_ARGUMENT),
                };
                self.take = None;
                self.model = None;
                (self.output.song, self.output.draw) = (true, true);
            }
            "read_model" => {
                let count = arguments.array().unwrap_or(0);
                let mut uri = None;
                if count > 0 {
                    let bytes = arguments.item().unwrap_or(&[]);
                    each(bytes, |key, mut r| if key == "uri" { uri = r.text().and_then(|t| core::str::from_utf8(t).ok()) });
                }
                let mut bytes = [128u8; POINTS];
                Asset::open(uri.ok_or(E_INVALID_ARGUMENT)?)?.read(0, &mut bytes)?;
                self.wave = bytes.map(|b| (b as f32 - 128.0) / 128.0);
                self.take = None;
                self.model = None;
                (self.output.song, self.output.draw, self.output.result) = (true, true, Answer::Number(count as u32));
            }
            "play_model" => {
                let (mut name, mut size, mut uri) = ("", 0, "");
                if arguments.array().unwrap_or(0) > 0 {
                    each(arguments.item().unwrap_or(&[]), |key, mut r| match key {
                        "name" => name = r.text().and_then(|t| core::str::from_utf8(t).ok()).unwrap_or_default(),
                        "uri" => uri = r.text().and_then(|t| core::str::from_utf8(t).ok()).unwrap_or_default(),
                        "size" => size = r.u64().unwrap_or(0),
                        _ => {}
                    });
                }
                self.model = Some(Model::read(name, size, uri)?);
                self.take = None;
                (self.output.song, self.output.draw) = (true, true);
            }
            "record" => {
                self.take = Some(*self.sound());
                self.model = None;
                self.revision += 1;
                (self.output.song, self.output.result) = (true, Answer::File);
            }
            "store" => self.output.write = Some((WAVES, POINTS as u64 * 4)),
            "overstep" => self.output.write = Some((MODELS, POINTS as u64 * 4)),
            "forget" => self.output.delete = true,
            "stored" => self.output.result = Answer::Number(self.stored),
            "recall" => {
                let mut uri = None;
                for _ in 0..arguments.array().unwrap_or(0) {
                    let mut own = false;
                    let mut at = None;
                    each(arguments.item().unwrap_or(&[]), |key, mut r| match key {
                        "name" => own = r.text() == Some(STORED.as_bytes()),
                        "uri" => at = r.text().and_then(|t| core::str::from_utf8(t).ok()),
                        _ => {}
                    });
                    uri = if own { at } else { uri };
                }
                let mut bytes = [0; POINTS * 4];
                if Asset::open(uri.ok_or(E_INVALID_ARGUMENT)?)?.read(0, &mut bytes)? != bytes.len() {
                    return Err(E_INVALID_ARGUMENT);
                }
                self.wave = core::array::from_fn(|i| f32::from_le_bytes(core::array::from_fn(|k| bytes[i * 4 + k])).clamp(-1.0, 1.0));
                (self.take, self.model) = (None, None);
                (self.output.song, self.output.draw) = (true, true);
            }
            "wait" => {
                let progress = Progress::begin("Waiting");
                let mut x = 1.0f32;
                for i in 0..400 {
                    progress.update(i as f64 / 400.0)?;
                    for _ in 0..4_000_000 {
                        x = core::hint::black_box(x * 0.999_999 + 1e-6);
                    }
                }
                self.wave[0] = x.clamp(-1.0, 1.0);
                self.output.song = true;
            }
            "hang" => loop {
                core::hint::black_box(());
            },
            "crash" => panic!(),
            "grow" => {
                let wanted = arguments.number().unwrap_or(0.0) as usize;
                if wanted > self.spare {
                    return Err(E_OUT_OF_MEMORY);
                }
                self.output.result = Answer::Number(wanted as u32);
            }
            _ => return Err(E_INTERNAL),
        }
        Ok(())
    }

    fn ui_events(&mut self, mut events: Reader) -> Result<(), i32> {
        self.output = Output::default();
        for _ in 0..events.array().unwrap_or(0) {
            let (mut kind, mut x, mut y, mut value, mut region) = ("", 0.0, 0.0, 0.0, "");
            let mut size = self.size;
            each(events.item().ok_or(E_INVALID_ARGUMENT)?, |key, mut r| match key {
                "files" => self.stored = r.array().unwrap_or(0) as u32,
                "kind" => kind = r.text().and_then(|t| core::str::from_utf8(t).ok()).unwrap_or_default(),
                "region" => region = r.text().and_then(|t| core::str::from_utf8(t).ok()).unwrap_or_default(),
                "x" => x = r.f64().unwrap_or(0.0),
                "y" => y = r.f64().unwrap_or(0.0),
                "value" => value = r.f64().unwrap_or(0.0),
                "width" => size[0] = r.f64().unwrap_or(1.0),
                "height" => size[1] = r.f64().unwrap_or(1.0),
                _ => {}
            });
            match kind {
                "open" | "resize" => self.size = size,
                "pointer_down" => {
                    self.drag = true;
                    self.draw_at(x, y);
                    (self.output.begin, self.output.song, self.output.note) = (true, true, Some(true));
                }
                "pointer_move" if self.drag => {
                    self.draw_at(x, y);
                    self.output.song = true;
                }
                "pointer_up" | "pointer_cancel" if self.drag => {
                    self.drag = false;
                    (self.output.end, self.output.note) = (true, Some(false));
                }
                "wheel" => {
                    self.zoom = if y > 0.0 && self.zoom >= 4.0 { 1.0 } else { (self.zoom + 0.5).min(4.0) };
                    self.output.user = true;
                }
                "region_set" if region == "first" => {
                    self.wave[0] = (value * 2.0 - 1.0) as f32;
                    (self.take, self.model) = (None, None);
                    self.output.song = true;
                }
                "region_set" if region == "level" => self.output.release = Some(value as f32),
                _ => {}
            }
        }
        self.output.draw = true;
        Ok(())
    }

    fn write_ui_output(&self, w: &mut Writer) {
        let o = self.output;
        let named = !matches!(o.result, Answer::None);
        w.map(3 + named as usize);
        w.text("actions");
        w.array(o.begin as usize + o.note.is_some() as usize + o.song as usize + o.user as usize + o.release.is_some() as usize + o.end as usize + o.write.is_some() as usize + o.delete as usize);
        let kind = |w: &mut Writer, n: usize, kind: &str| {
            w.map(n);
            w.text("kind");
            w.text(kind);
        };
        if o.begin {
            kind(w, 1, "begin_edit");
        }
        if let Some(on) = o.note {
            w.map(if on { 4 } else { 2 });
            w.text("id");
            w.u32(1);
            w.text("kind");
            w.text(if on { "note_on" } else { "note_off" });
            if on {
                w.text("pitch");
                w.f64(60.0);
                w.text("velocity");
                w.f64(0.6);
            }
        }
        for (on, target) in [(o.song, "song"), (o.user, "user")] {
            if on {
                kind(w, 2, "state_changed");
                w.text("target");
                w.text(target);
            }
        }
        if let Some(v) = o.release {
            kind(w, 2, "set_parameters");
            w.text("values");
            w.array(1);
            w.map(2);
            w.text("parameter_id");
            w.u32(1);
            w.text("value");
            w.map(2);
            w.text("kind");
            w.text("numeric");
            w.text("normalized");
            w.f64(v as f64);
        }
        if o.end {
            kind(w, 1, "end_edit");
        }
        if let Some((slot, size)) = o.write {
            kind(w, 4, "write_file");
            w.text("name");
            w.text(STORED);
            w.text("size");
            w.u64(size);
            w.text("slot");
            w.text(slot);
        }
        if o.delete {
            kind(w, 3, "delete_file");
            w.text("name");
            w.text(STORED);
            w.text("slot");
            w.text(WAVES);
        }
        w.text("drawings");
        w.array(o.draw as usize);
        if o.draw {
            self.drawing(w);
        }
        w.text("next_timer_ms");
        w.null();
        match o.result {
            Answer::None => {}
            Answer::Number(n) => {
                w.text("result");
                w.u32(n);
            }
            Answer::File => {
                w.text("result");
                w.text(TAKE);
            }
            Answer::Shapes => {
                w.text("result");
                w.array(SHAPES.len());
                for (value, label) in SHAPES {
                    w.map(2);
                    w.text("label");
                    w.text(label);
                    w.text("value");
                    w.text(value);
                }
            }
        }
    }
}
