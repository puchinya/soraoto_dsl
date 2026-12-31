//! Example instrument whose voice a renderer makes before it is heard (spec §31.16). `renderer/main.js` sings, and this
//! part only sets the level. `marks` shows that the words arrive.
#![no_std]
use soraoto_plugin_sdk::{
    abi::{
        abi::{E_ASSET_UNAVAILABLE, E_INVALID_ARGUMENT},
        cbor::{Reader, Writer},
    },
    export_plugin, include_metadata, Audio, Change, Config, Heap, Lyric, Metadata, Plugin, Target,
};

include_metadata!();
export_plugin!(Singer);

const OUT: u32 = 2;
const VOICE: u32 = 3;
/// The hiss of each "s", when the song has an output for it, and what the renderer made of it.
const HISS_OUT: u32 = 4;
const HISS: u32 = 5;
const VOICES: &str = "voices";
const MOST_NAME: usize = 255;

/// The file of the user that the renderer reads. This part only knows its name.
#[derive(Copy, Clone)]
struct Named {
    name: [u8; MOST_NAME],
    length: usize,
    size: u64,
}
impl Named {
    fn name(&self) -> &str {
        core::str::from_utf8(&self.name[..self.length]).unwrap_or_default()
    }
}

struct Singer {
    level: Change,
    marks: bool,
    /// Click at the next sample.
    mark: f32,
    voice: Option<Named>,
    changed: bool,
}

/// The value of `voice`, if there is one.
fn voice_of(state: &[u8]) -> Option<&[u8]> {
    let mut r = Reader::new(state);
    let mut map = r.map()?;
    while let Some(key) = r.next_key(&mut map)? {
        if key == b"voice" {
            return r.text();
        }
        r.item()?;
    }
    None
}

impl Plugin for Singer {
    const METADATA: &'static Metadata = &METADATA;

    fn new(_: &Config, _: &mut Heap) -> Self {
        Self { level: Change { value: 0.0, end: 0.0 }, marks: false, mark: 0.0, voice: None, changed: false }
    }

    fn set_param(&mut self, index: usize, change: Change) {
        match index {
            0 => self.level = change,
            2 => self.marks = change.value >= 0.5,
            _ => {}
        }
    }

    fn lyric(&mut self, lyric: &Lyric) {
        if self.marks {
            self.mark += 0.01 * lyric.reading.chars().count() as f32 + 0.1 * lyric.index as f32;
        }
    }

    fn process(&mut self, audio: &mut Audio) {
        let frames = audio.frames();
        let slope = (self.level.end - self.level.value) / frames as f32;
        if let Some((input, output)) = audio.stereo_io(VOICE, OUT) {
            for (from, to) in input.into_iter().zip(output) {
                for i in 0..frames {
                    to[i] = from[i] * (self.level.value + slope * i as f32);
                }
                to[0] += self.mark;
            }
        }
        if let Some((input, output)) = audio.stereo_io(HISS, HISS_OUT) {
            for (from, to) in input.into_iter().zip(output) {
                for i in 0..frames {
                    to[i] = from[i] * (self.level.value + slope * i as f32);
                }
            }
        }
        (self.mark, self.level.value) = (0.0, self.level.end);
    }

    fn reset(&mut self) {
        self.mark = 0.0;
    }
    fn can_sleep(&self) -> bool {
        true
    }

    fn check_state(_: Target, state: &[u8], say: &mut impl FnMut(&str, &str)) {
        let mut r = Reader::new(state);
        let Some(mut map) = r.map() else { return };
        while let Some(Some(key)) = r.next_key(&mut map) {
            let good = r.clone().text().is_some_and(|t| !t.is_empty() && t.len() <= MOST_NAME);
            if key != b"voice" {
                say(core::str::from_utf8(key).unwrap_or_default(), "is not known");
            } else if !good {
                say("voice", "is the name of a file");
            }
            if r.item().is_none() {
                return;
            }
        }
    }
    fn set_state(&mut self, _: Target, state: &[u8]) -> Result<(), i32> {
        match voice_of(state) {
            None => self.voice = None,
            Some(name) if self.voice.is_some_and(|v| v.name().as_bytes() == name) => {}
            Some(_) => return Err(E_ASSET_UNAVAILABLE),
        }
        Ok(())
    }
    fn write_state(&self, _: Target, w: &mut Writer) {
        w.map(self.voice.is_some() as usize);
        if let Some(v) = &self.voice {
            w.text("voice");
            w.text(v.name());
        }
    }
    fn set_slot_file(&mut self, slot: &str, name: &str, size: u64, _: &str) -> Result<(), i32> {
        if slot != VOICES || name.len() > MOST_NAME {
            return Err(E_INVALID_ARGUMENT);
        }
        let mut own = [0; MOST_NAME];
        own[..name.len()].copy_from_slice(name.as_bytes());
        self.voice = Some(Named { name: own, length: name.len(), size });
        Ok(())
    }
    fn slot_files(&self, each: &mut impl FnMut(&str, &str, u64)) {
        if let Some(v) = &self.voice {
            each(VOICES, v.name(), v.size);
        }
    }

    fn command(&mut self, _: usize, mut arguments: Reader) -> Result<(), i32> {
        arguments.array();
        let (mut name, mut size, mut uri) = (None, 0, "");
        if arguments.array().is_some_and(|n| n > 0) {
            let mut map = arguments.map().ok_or(E_INVALID_ARGUMENT)?;
            while let Some(Some(key)) = arguments.next_key(&mut map) {
                match key {
                    b"name" => name = arguments.text().and_then(|t| core::str::from_utf8(t).ok()),
                    b"size" => size = arguments.u64().unwrap_or(0),
                    b"uri" => uri = arguments.text().and_then(|t| core::str::from_utf8(t).ok()).unwrap_or_default(),
                    _ => drop(arguments.item()),
                }
            }
        }
        self.set_slot_file(VOICES, name.ok_or(E_ASSET_UNAVAILABLE)?, size, uri)?;
        self.changed = true;
        Ok(())
    }
    fn write_ui_output(&self, w: &mut Writer) {
        w.map(3);
        w.text("actions");
        w.array(self.changed as usize);
        if self.changed {
            w.map(2);
            w.text("kind");
            w.text("state_changed");
            w.text("target");
            w.text("song");
        }
        w.text("drawings");
        w.array(0);
        w.text("next_timer_ms");
        w.null();
    }
}
