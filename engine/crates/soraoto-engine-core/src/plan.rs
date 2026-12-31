//! The song as the engine receives it: resolved, in beats, encoded as CBOR (engine/README.md describes the format).
//! Channels, plugins and tracks refer to each other by index.
use crate::time::{Meter, Shape, Tempo};
use alloc::{string::String, vec::Vec};
use soraoto_plugin_abi::cbor::Reader;

#[derive(Copy, Clone, Debug)]
pub struct Key {
    pub beat: f64,
    pub value: f64,
    /// How the value moves to the next key.
    pub shape: Shape,
}

/// Never empty.
#[derive(Clone, Debug)]
pub struct Curve(pub Vec<Key>);

impl Curve {
    pub fn constant(value: f64) -> Self {
        Self([Key { beat: 0.0, value, shape: Shape::Step }].into())
    }
}

/// A track, a shared instrument, a bus or the master: inputs, inserts, fader (spec §46.1).
#[derive(Clone, Debug)]
pub struct Channel {
    pub id: String,
    /// Instrument plugin that feeds the channel, before anything routed into it.
    pub source: Option<usize>,
    pub inserts: Vec<usize>,
    /// Decibels.
    pub gain: Curve,
    pub balance: Curve,
    pub width: Curve,
}

#[derive(Clone, Debug)]
pub struct Edge {
    pub id: String,
    pub from: usize,
    /// Another output bus of the instrument of `from`, whose sound goes past the inserts and the fader.
    pub output: Option<u32>,
    pub to: Target,
    /// Taps the signal before the fader.
    pub pre: bool,
    /// Decibels.
    pub gain: Curve,
}

#[derive(Copy, Clone, Debug, PartialEq)]
pub enum Target {
    Channel(usize),
    /// Plugin and the ID of its sidechain bus.
    Sidechain(usize, u32),
}

#[derive(Copy, Clone, Debug)]
pub enum Scale {
    Linear,
    Log,
    Power(f64),
}

#[derive(Copy, Clone, Debug)]
pub enum Wave {
    Sine,
    Triangle,
    Square,
    Saw,
}

impl Wave {
    /// `phase` is in `0..1`; every wave starts at zero or its lowest value and is in `-1..1`.
    pub fn at(self, phase: f64) -> f64 {
        match self {
            Self::Sine => soraoto_dsp::math::sin(phase as f32 * core::f32::consts::TAU) as f64,
            Self::Triangle if phase < 0.25 => 4.0 * phase,
            Self::Triangle if phase < 0.75 => 2.0 - 4.0 * phase,
            Self::Triangle => 4.0 * phase - 4.0,
            Self::Square => [-1.0, 1.0][(phase < 0.5) as usize],
            Self::Saw => 2.0 * phase - 1.0,
        }
    }
}

#[derive(Copy, Clone, Debug)]
pub struct Lfo {
    pub wave: Wave,
    /// Beats.
    pub period: f64,
    pub amount: f64,
    /// Scales the value by `1 + wave * amount` instead of adding `wave * amount`.
    pub relative: bool,
}

/// An automated parameter in plain units.
#[derive(Clone, Debug)]
pub struct Param {
    pub id: u32,
    pub min: f64,
    pub max: f64,
    pub scale: Scale,
    /// Combined by maximum. Pedals have one curve per track.
    pub curves: Vec<Curve>,
    pub lfo: Option<Lfo>,
    /// Value the plugin holds so far, when an edit changes a parameter that no curve moved.
    pub from: Option<f64>,
    /// Has no values in between, such as a switch.
    pub step: bool,
}

#[derive(Clone, Debug, Default)]
pub struct Plugin {
    pub event_bus: u32,
    pub input_bus: Option<u32>,
    /// Bus with the sound that the host has made before.
    pub rendered_bus: Option<u32>,
    pub output_bus: u32,
    /// The other outputs that edges take, each with the bus that gets the sound made for it before.
    pub outputs: Vec<(u32, Option<u32>)>,
    /// Notes of the same pitch share one physical key.
    pub merge: bool,
    /// Gets the words under its notes.
    pub vocal: bool,
    pub params: Vec<Param>,
}

#[derive(Copy, Clone, Debug)]
pub struct Expression {
    /// Beats after the start of the note.
    pub offset: f64,
    pub id: u32,
    pub value: f64,
}

/// What one note sings (spec §29.6).
#[derive(Clone, Debug, PartialEq)]
pub struct Lyric {
    /// The same for all notes of one syllable, and never 0.
    pub group: u32,
    /// Place of the note in the group, and their count.
    pub index: u16,
    pub count: u16,
    pub flags: u32,
    /// Surface, reading and language.
    pub texts: [String; 3],
}

#[derive(Clone, Debug)]
pub struct Note {
    pub beat: f64,
    pub length: f64,
    pub pitch: f64,
    pub velocity: f32,
    /// 0xffff is channel-less.
    pub channel: u16,
    pub articulation: u32,
    pub expressions: Vec<Expression>,
    pub lyric: Option<Lyric>,
}

#[derive(Clone, Debug)]
pub struct Track {
    pub id: String,
    /// `usize::MAX` for a track that has only clips.
    pub instrument: usize,
    /// Channel that belongs to this track alone, so muting the track silences it.
    pub channel: Option<usize>,
    /// Semitones.
    pub bend: Curve,
    pub notes: Vec<Note>,
}

#[derive(Copy, Clone, Debug, PartialEq)]
pub enum Place {
    PreEffects,
    PreFader,
    PostFader,
    /// Behind one of the inserts of the channel, counted from 0.
    Insert(usize),
}

/// A place where the sound of one channel is also given to the host (spec §52.5).
#[derive(Clone, Debug)]
pub struct Tap {
    pub from: usize,
    pub at: Place,
    /// Decibels.
    pub gain: Curve,
}

/// Seconds of the file. `count` has the first pass in it, and 0 goes on without end.
#[derive(Copy, Clone, Debug)]
pub struct Turns {
    pub from: f64,
    pub to: f64,
    pub count: u32,
    pub crossfade: f64,
}

/// A part of an audio file on a channel (spec §64).
#[derive(Clone, Debug)]
pub struct Clip {
    pub channel: usize,
    /// Number of the file for the host.
    pub audio: usize,
    /// Beats.
    pub at: f64,
    pub length: Option<f64>,
    /// Seconds of the file.
    pub from: f64,
    pub to: f64,
    /// Decibels.
    pub gain: f64,
    pub reverse: bool,
    pub turns: Option<Turns>,
    /// In and out: seconds and the number of the shape.
    pub fades: [Option<(f64, u32)>; 2],
}

#[derive(Clone, Debug)]
pub struct Plan {
    pub tempo: Vec<Tempo>,
    pub meter: Vec<Meter>,
    /// Beats.
    pub length: f64,
    pub channels: Vec<Channel>,
    pub master: usize,
    pub edges: Vec<Edge>,
    pub plugins: Vec<Plugin>,
    pub tracks: Vec<Track>,
    pub clips: Vec<Clip>,
    pub taps: Vec<Tap>,
}

fn list<T>(r: &mut Reader, mut item: impl FnMut(&mut Reader) -> Option<T>) -> Option<Vec<T>> {
    let n = r.array()?;
    // The count is not trusted for the allocation.
    let mut out = Vec::with_capacity(n.min(1 << 16) as usize);
    for _ in 0..n {
        out.push(item(r)?);
    }
    Some(out)
}

fn fields(r: &mut Reader, mut field: impl FnMut(&[u8], &mut Reader) -> Option<()>) -> Option<()> {
    let mut map = r.map()?;
    while let Some(key) = r.next_key(&mut map)? {
        field(key, r)?;
    }
    Some(())
}

fn text(r: &mut Reader) -> Option<String> {
    Some(core::str::from_utf8(r.text()?).ok()?.into())
}

fn index(r: &mut Reader) -> Option<usize> {
    Some(r.u32()? as usize)
}

fn shape(r: &mut Reader) -> Option<Shape> {
    Shape::from_index(r.u32()?)
}

/// A number, or `[[beat, value, shape], …]` in ascending order.
fn curve(r: &mut Reader) -> Option<Curve> {
    if r.major()? != 4 {
        return r.number().map(Curve::constant);
    }
    let keys = list(r, |r| (r.array()? == 3).then_some(Key { beat: r.number()?, value: r.number()?, shape: shape(r)? }))?;
    (!keys.is_empty() && keys.windows(2).all(|k| k[0].beat <= k[1].beat)).then_some(Curve(keys))
}

fn channel(r: &mut Reader) -> Option<Channel> {
    let mut c = Channel { id: String::new(), source: None, inserts: Vec::new(), gain: Curve::constant(0.0), balance: Curve::constant(0.0), width: Curve::constant(1.0) };
    fields(r, |key, r| {
        match key {
            b"id" => c.id = text(r)?,
            b"source" => c.source = Some(index(r)?),
            b"inserts" => c.inserts = list(r, index)?,
            b"gain" => c.gain = curve(r)?,
            b"balance" => c.balance = curve(r)?,
            b"width" => c.width = curve(r)?,
            _ => return None,
        }
        Some(())
    })?;
    Some(c)
}

fn edge(r: &mut Reader) -> Option<Edge> {
    let (mut id, mut from, mut output, mut to, mut pre, mut gain) = (String::new(), None, None, None, false, Curve::constant(0.0));
    fields(r, |key, r| {
        match key {
            b"id" => id = text(r)?,
            b"from" => from = Some(index(r)?),
            b"output" => output = Some(r.u32()?),
            b"to" => to = Some(Target::Channel(index(r)?)),
            b"sidechain" => to = (r.array()? == 2).then_some(Target::Sidechain(index(r)?, r.u32()?)),
            b"pre" => pre = r.bool()?,
            b"gain" => gain = curve(r)?,
            _ => return None,
        }
        Some(())
    })?;
    Some(Edge { id, from: from?, output, to: to?, pre, gain })
}

fn tap(r: &mut Reader) -> Option<Tap> {
    let (mut from, mut at, mut insert, mut gain) = (None, None, None, Curve::constant(0.0));
    fields(r, |key, r| {
        match key {
            b"from" => from = Some(index(r)?),
            b"at" => at = Some(index(r)?),
            b"insert" => insert = Some(index(r)?),
            b"gain" => gain = curve(r)?,
            _ => return None,
        }
        Some(())
    })?;
    let at = match (at?, insert) {
        (0, None) => Place::PreEffects,
        (1, None) => Place::PreFader,
        (2, None) => Place::PostFader,
        (3, Some(k)) => Place::Insert(k),
        _ => return None,
    };
    Some(Tap { from: from?, at, gain })
}

fn param(r: &mut Reader) -> Option<Param> {
    let mut p = Param { id: 0, min: 0.0, max: 1.0, scale: Scale::Linear, curves: Vec::new(), lfo: None, from: None, step: false };
    fields(r, |key, r| {
        match key {
            b"id" => p.id = r.u32()?,
            b"min" => p.min = r.number()?,
            b"max" => p.max = r.number()?,
            b"log" => p.scale = if r.bool()? { Scale::Log } else { p.scale },
            b"power" => p.scale = Scale::Power(r.number().filter(|e| *e > 0.0)?),
            b"step" => p.step = r.bool()?,
            b"from" => p.from = Some(r.number()?),
            b"curves" => p.curves = list(r, curve)?,
            b"lfo" => {
                (r.array()? == 4).then_some(())?;
                let wave = *[Wave::Sine, Wave::Triangle, Wave::Square, Wave::Saw].get(index(r)?)?;
                p.lfo = Some(Lfo { wave, period: r.number().filter(|p| *p > 0.0)?, amount: r.number()?, relative: r.bool()? });
            }
            _ => return None,
        }
        Some(())
    })?;
    (!p.curves.is_empty() && (!matches!(p.scale, Scale::Log) || p.min > 0.0)).then_some(p)
}

fn plugin(r: &mut Reader) -> Option<Plugin> {
    let mut p = Plugin::default();
    fields(r, |key, r| {
        match key {
            b"events" => p.event_bus = r.u32()?,
            b"input" => p.input_bus = Some(r.u32()?),
            b"rendered" => p.rendered_bus = Some(r.u32()?),
            b"output" => p.output_bus = r.u32()?,
            b"outputs" => p.outputs = list(r, |r| (r.array()? == 2).then_some((r.u32()?, maybe(r, |r| r.u32())?)))?,
            b"merge" => p.merge = r.bool()?,
            b"vocal" => p.vocal = r.bool()?,
            b"params" => p.params = list(r, param)?,
            _ => return None,
        }
        Some(())
    })?;
    Some(p)
}

/// `[group, index, count, flags, surface, reading, language]`
fn lyric(r: &mut Reader) -> Option<Lyric> {
    (r.array()? == 7).then_some(())?;
    let group = r.u32().filter(|g| *g != 0)?;
    let (index, count) = (r.u32()?.try_into().ok()?, r.u32()?.try_into().ok()?);
    Some(Lyric { group, index, count, flags: r.u32()?, texts: [text(r)?, text(r)?, text(r)?] })
}

/// `[beat, length, pitch, velocity, channel, articulation, [[offset, id, value], …]]`, and the words when there are any
fn note(r: &mut Reader) -> Option<Note> {
    let items = r.array().filter(|n| (7..=8).contains(n))?;
    let n = Note {
        beat: r.number()?,
        length: r.number().filter(|l| *l >= 0.0)?,
        pitch: r.number()?,
        velocity: r.number().filter(|v| (0.0..=1.0).contains(v))? as f32,
        channel: r.u32()?.try_into().ok()?,
        articulation: r.u32()?,
        expressions: list(r, |r| (r.array()? == 3).then_some(Expression { offset: r.number()?, id: r.u32()?, value: r.number()? }))?,
        lyric: if items == 8 { Some(lyric(r)?) } else { None },
    };
    n.expressions.windows(2).all(|e| e[0].offset <= e[1].offset).then_some(n)
}

fn track(r: &mut Reader) -> Option<Track> {
    let mut t = Track { id: String::new(), instrument: usize::MAX, channel: None, bend: Curve::constant(0.0), notes: Vec::new() };
    fields(r, |key, r| {
        match key {
            b"id" => t.id = text(r)?,
            b"instrument" => t.instrument = index(r)?,
            b"channel" => t.channel = Some(index(r)?),
            b"bend" => t.bend = curve(r)?,
            b"notes" => t.notes = list(r, note)?,
            _ => return None,
        }
        Some(())
    })?;
    Some(t)
}

/// `[beat, end beat or null, bpm, end bpm, shape]`
fn tempo(r: &mut Reader) -> Option<Tempo> {
    (r.array()? == 5).then_some(())?;
    let beat = r.number()?;
    let end_beat = if r.major()? == 7 && r.clone().null().is_some() { r.null().map(|_| f64::INFINITY)? } else { r.number()? };
    Some(Tempo { beat, end_beat, bpm: r.number()?, end_bpm: r.number()?, shape: shape(r)? })
}

/// `null`, or what `item` reads.
fn maybe<T>(r: &mut Reader, item: impl FnOnce(&mut Reader) -> Option<T>) -> Option<Option<T>> {
    if r.major()? == 7 && r.clone().null().is_some() { r.null().map(|_| None) } else { item(r).map(Some) }
}

/// `[channel, audio, beat, beats or null, from, to, gain, reverse, [from, to, count, crossfade] or null, [seconds, shape] or null, the same]`
fn clip(r: &mut Reader) -> Option<Clip> {
    (r.array()? == 11).then_some(())?;
    let positive = |r: &mut Reader| r.number().filter(|x| *x >= 0.0);
    let fade = |r: &mut Reader| maybe(r, |r| (r.array()? == 2).then_some((positive(r)?, r.u32().filter(|s| *s < 4)?)));
    Some(Clip {
        channel: index(r)?,
        audio: index(r)?,
        at: positive(r)?,
        length: maybe(r, positive)?,
        from: positive(r)?,
        to: positive(r)?,
        gain: r.number()?,
        reverse: r.bool()?,
        turns: maybe(r, |r| (r.array()? == 4).then_some(Turns { from: positive(r)?, to: positive(r)?, count: r.u32()?, crossfade: positive(r)? }))?,
        fades: [fade(r)?, fade(r)?],
    })
}

impl Plan {
    /// On failure returns the byte position of the first item that was not understood.
    pub fn decode(bytes: &[u8]) -> Result<Self, usize> {
        let mut p = Self { tempo: Vec::new(), meter: Vec::new(), length: 0.0, channels: Vec::new(), master: usize::MAX, edges: Vec::new(), plugins: Vec::new(), tracks: Vec::new(), clips: Vec::new(), taps: Vec::new() };
        let mut r = Reader::new(bytes);
        let done = fields(&mut r, |key, r| {
            match key {
                b"tempo" => p.tempo = list(r, tempo)?,
                b"meter" => p.meter = list(r, |r| (r.array()? == 3).then_some(Meter { beat: r.number()?, numerator: r.u32()?, denominator: r.u32()? }))?,
                b"length" => p.length = r.number()?,
                b"channels" => p.channels = list(r, channel)?,
                b"master" => p.master = index(r)?,
                b"edges" => p.edges = list(r, edge)?,
                b"plugins" => p.plugins = list(r, plugin)?,
                b"tracks" => p.tracks = list(r, track)?,
                b"clips" => p.clips = list(r, clip)?,
                b"taps" => p.taps = list(r, tap)?,
                _ => return None,
            }
            Some(())
        });
        if done.is_some() && r.at_end() {
            Ok(p)
        } else {
            Err(r.position())
        }
    }
}
