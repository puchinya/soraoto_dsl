//! Runs a prepared song: dataflow scheduling over worker threads, mixing, transport and the output ring.
use crate::{
    clips::{self, Clips, Leaving, Sound},
    curve::{Curve, Lane, GLIDE},
    graph::{from_db, Error, Fader, Gain, Graph, Input, Kind, Role},
    notes::{Player, Score},
    plan::Plan,
    rendered::{Parts, Voice},
    time::TimeMap,
};
use alloc::{boxed::Box, string::String, vec::Vec};
use core::{
    cell::UnsafeCell,
    ptr::{null, null_mut},
    sync::atomic::{AtomicBool, AtomicPtr, AtomicU32, Ordering::*},
};
use soraoto_plugin_abi::abi::{SoraotoParameterPointV1 as Point, SoraotoProcessContextV1 as Context, SoraotoRealtimeEventV1 as Event};

/// Frames per block.
pub const FRAMES: usize = 128;
/// Blocks a node may be ahead of its slowest consumer.
const DEPTH: u32 = 8;
/// Consecutive blocks a worker computes before it looks for the most urgent node again.
const BATCH: u32 = 4;
/// Blocks in the output ring, and the largest look-ahead.
pub const RING: u32 = 96;
/// Blocks that lie ready when the sound starts, about 85 ms.
const PREFILL: u32 = 32;
/// Blocks whose peaks are kept: the look-ahead and as many that were heard.
const METERS: u32 = 2 * RING;
/// Blocks whose sound is kept for the channel that is looked at: what is read, the look-ahead, and how far nodes may
/// be ahead of the master.
const KEPT: u32 = 256;
/// Most blocks that `kept` gives.
pub const SEEN: u32 = 64;
/// Blocks in which an edit fades out what it removes, and fades in what it adds.
const FADE: u32 = (GLIDE / FRAMES as i64) as u32;
/// Blocks that lie ready while an edit replaces the nodes, about 170 ms.
const RESERVE: u32 = 64;
/// Shortest loop, in samples.
pub const MIN_LOOP: i64 = 1024;
const LIMIT: f32 = 64.0;
/// Longest time that a replaced instance rings on.
const RINGING_SECONDS: f64 = 10.0;

/// One block of stereo audio.
#[repr(C, align(64))]
pub struct Frame {
    pub channels: [[f32; FRAMES]; 2],
    pub silent: bool,
}

impl Frame {
    pub(crate) const ZERO: Self = Self { channels: [[0.0; FRAMES]; 2], silent: true };

    pub(crate) fn clear(&mut self) {
        if !self.silent {
            *self = Self::ZERO;
        }
    }
}

/// One call of a plugin: `frames` samples from `offset` in every audio buffer.
pub struct Call<'a> {
    pub frames: u32,
    pub offset: u32,
    /// Bus ID and buffer. The buffers stay valid and unchanged during the call.
    pub inputs: &'a [(u32, *const Frame)],
    /// The main output, then the others that are used.
    pub outputs: &'a [(u32, *mut Frame)],
    pub events: &'a [Event],
    pub params: &'a [Point],
    /// Letters that events point to.
    pub text: &'a [u8],
    pub context: &'a Context,
}

/// What the engine needs from its surroundings. Each worker thread has its own value.
pub trait Platform {
    /// Returns whether the plugin stays silent until something happens, or its error status.
    fn process(&mut self, plugin: usize, call: &Call) -> Result<bool, i32>;
    fn reset(&mut self, plugin: usize);
    /// Blocks while `*epoch == seen`. May return early.
    fn wait(&mut self, epoch: &AtomicU32, seen: u32);
    fn wake(&mut self, epoch: &AtomicU32);
}

pub struct PluginInfo {
    pub latency: u32,
    /// A trap in this plugin cannot have damaged the engine's memory.
    pub isolated: bool,
}

/// Data that one thread at a time may use, under the protocol named at each field.
struct Guarded<T>(UnsafeCell<T>);
// SAFETY: see the fields.
unsafe impl<T: Send> Sync for Guarded<T> {}
impl<T> Guarded<T> {
    fn new(v: T) -> Self {
        Self(UnsafeCell::new(v))
    }
}

struct Delay {
    line: Box<[[f32; 2]]>,
    at: usize,
    out: Box<Frame>,
    /// Samples until the line holds only zeros.
    ring_out: usize,
}

impl Delay {
    fn new(samples: usize) -> Self {
        Self { line: alloc::vec![[0.0; 2]; samples].into(), at: 0, out: Box::new(Frame::ZERO), ring_out: 0 }
    }
    fn reset(&mut self) {
        self.line.fill([0.0; 2]);
        (self.at, self.ring_out) = (0, 0);
        self.out.clear();
    }
    fn run(&mut self, input: &Frame) -> &Frame {
        if input.silent && self.ring_out == 0 {
            self.out.clear();
            return &self.out;
        }
        self.ring_out = if input.silent { self.ring_out.saturating_sub(FRAMES) } else { self.line.len() };
        let [l, r] = &mut self.out.channels;
        for i in 0..FRAMES {
            let slot = &mut self.line[self.at];
            [l[i], r[i]] = core::mem::replace(slot, [input.channels[0][i], input.channels[1][i]]);
            self.at = if self.at + 1 == self.line.len() { 0 } else { self.at + 1 };
        }
        self.out.silent = false;
        &self.out
    }
}

struct Instrument {
    score: Score,
    player: Player,
    lanes: Vec<(Lane, f64)>,
    events: Vec<Event>,
    points: Vec<Point>,
    text: Vec<u8>,
}

/// An instance that another one has taken the place of. It gets no new input, and rings on beside it.
struct Ringing {
    /// Its number for the platform.
    plugin: usize,
    instrument: Instrument,
    inputs: Vec<(u32, *const Frame)>,
    silence: Box<Frame>,
    voice: Voice,
    /// By output, and the same for the calls.
    outs: Box<[Frame]>,
    outputs: Vec<(u32, *mut Frame)>,
    /// Project sample, which goes on without loops.
    at: i64,
    /// Samples until it is cut off. The last ones fade out.
    left: i64,
}

/// Belongs to the worker that holds `Node::busy`.
struct State {
    delays: Vec<Option<Delay>>,
    plugin: Option<Instrument>,
    /// Buffers of the current call, by input.
    calls: Vec<(u32, *const Frame)>,
    outputs: Vec<(u32, *mut Frame)>,
    voice: Voice,
    started: bool,
    wraps: u32,
    asleep: bool,
    /// Gain of the mute, which moves in 5 ms.
    open: f32,
    /// Inputs that an edit connects or disconnects.
    ramps: Vec<Option<Ramp>>,
    before: Option<Before>,
    ringing: Vec<Ringing>,
    leaving: Option<Leaving>,
}

/// Fades one input. Stays until the next edit, as workers free no memory.
struct Ramp {
    /// Sample since the start of the session at which the fade begins.
    from: i64,
    opens: bool,
    out: Box<Frame>,
}

impl Ramp {
    fn new(from: i64, opens: bool) -> Option<Self> {
        Some(Self { from, opens, out: Box::new(Frame::ZERO) })
    }
    /// `at` is the sample at which the block starts.
    fn run<'a>(&'a mut self, at: i64, input: &'a Frame) -> &'a Frame {
        let past = at - self.from;
        if past >= GLIDE && self.opens || past <= -(FRAMES as i64) && !self.opens {
            return input;
        }
        if input.silent {
            return input;
        }
        for (o, x) in self.out.channels.iter_mut().zip(&input.channels) {
            for i in 0..FRAMES {
                let u = ((past + i as i64) as f32 / GLIDE as f32).clamp(0.0, 1.0);
                o[i] = x[i] * if self.opens { u } else { 1.0 - u };
            }
        }
        self.out.silent = false;
        &self.out
    }
}

/// The mix before an edit, from which the gains move to the new ones.
struct Before {
    /// Block at which the edit begins.
    block: u32,
    /// Project samples that the edit moved this place.
    shift: i64,
    /// By input. `None` where nothing changed.
    gains: Vec<Option<Gain>>,
    fader: Option<Fader>,
}

/// The part of `Before` that acts on one block.
#[derive(Copy, Clone)]
struct Past<'a> {
    before: &'a Before,
    at: i64,
}

impl Past<'_> {
    /// Moves from the old values to those in `new`.
    fn blend(&self, s: &Session, stream: i64, new: &mut [f64; FRAMES], old: impl Fn(i64) -> f64) {
        s.each(stream, |i, p| {
            let u = ((self.at + i as i64) as f64 / GLIDE as f64).min(1.0);
            let held = old(p - self.before.shift);
            new[i] = held + (new[i] - held) * u;
        });
    }
}
// SAFETY: the pointers in `calls` and `outputs` are only used during the block that wrote them, those in `Ringing` point to
// its own frames, and those in `Voice` to lists that `Engine::set_rendered` keeps valid.
unsafe impl Send for State {}

/// Sound that the host makes before it is needed.
struct Rendered {
    /// Outputs, each with the input that has the sound for it.
    buses: Vec<(usize, u32)>,
    /// The list that the host has given last, and the only one that is heard, or null as long as another one is too.
    next: AtomicPtr<Parts>,
    heard: AtomicPtr<Parts>,
}

#[repr(align(64))]
struct Node {
    role: Role,
    done: AtomicU32,
    busy: AtomicBool,
    dead: AtomicBool,
    /// A worker is in an instance of `State::ringing`.
    ringing: AtomicBool,
    kind: Kind,
    inputs: Vec<Input>,
    rendered: Option<Rendered>,
    clips: Clips,
    consumers: Vec<usize>,
    latency: i64,
    rank: u32,
    state: Guarded<State>,
    /// Slot `q % DEPTH` is written while computing block `q` and read by consumers until all have finished `q`.
    out: Box<[Guarded<Frame>]>,
    /// The same for the other outputs of a plugin.
    others: Vec<Box<[Guarded<Frame>]>>,
}

/// Written by `start` only, while every worker is parked and the sink is faded out.
#[derive(Clone, Copy)]
struct Session {
    /// Project sample at stream position 0.
    origin: i64,
    cycle: Option<(i64, i64)>,
    /// Blocks rendered before the first audible one.
    discard: u32,
    total: u32,
    epoch: u32,
    /// Samples processed by earlier sessions.
    continuous: i64,
    fade_in: bool,
}

/// Where the blocks belong that were computed before an edit. Only the thread that controls the engine uses it.
struct Ahead {
    /// Audible block at which the edit takes effect.
    until: u32,
    /// Project sample of the edited song by block, modulo `RING`.
    places: [i64; RING as usize],
}

struct Span {
    project: i64,
    left: i64,
    wraps: u32,
}

impl Session {
    fn at(&self, stream: i64) -> Span {
        let p = self.origin + stream;
        if stream < 0 {
            return Span { project: p, left: -stream, wraps: 0 };
        }
        match self.cycle {
            Some((_, b)) if p < b => Span { project: p, left: b - p, wraps: 0 },
            Some((a, b)) => {
                let (n, r) = ((p - b) / (b - a), (p - b) % (b - a));
                Span { project: a + r, left: b - a - r, wraps: n as u32 + 1 }
            }
            None => Span { project: p, left: i64::MAX, wraps: 0 },
        }
    }

    /// Calls `f(offset, project sample)` for each frame of a block.
    fn each(&self, stream: i64, mut f: impl FnMut(usize, i64)) {
        let mut i = 0;
        while i < FRAMES {
            let s = self.at(stream + i as i64);
            for k in 0..s.left.min((FRAMES - i) as i64) {
                f(i, s.project + k);
                i += 1;
            }
        }
    }
}

/// Belongs to the thread that calls `pull`.
struct Sink {
    serial: u32,
    gain: f32,
}

const RUN: u32 = 0;
const PARK: u32 = 1;
const STOP: u32 = 2;
/// Above the modes in `Engine::state`.
const BUSY: u32 = 4;

pub struct Status {
    /// Project sample that is heard next.
    pub position: i64,
    pub finished: bool,
    pub underruns: u32,
    pub faults: u32,
    /// Index in the plan of the plugin that failed last.
    pub faulty: Option<usize>,
    /// A plugin that shares memory with the engine trapped. Nothing can run any more.
    pub broken: bool,
}

/// One version of the song. Replaced by `swap`, while no worker runs, on the thread that controls the engine.
/// The sink does not use it.
struct Net {
    time: TimeMap,
    nodes: Vec<Node>,
    master: usize,
    latency: i64,
    length: i64,
    isolated: Vec<bool>,
    /// IDs of the channels and tracks.
    channels: Vec<String>,
    names: Vec<String>,
    /// Channel owned by each track, and the state the mixer asked for.
    tracks: Vec<Option<usize>>,
    muted: Vec<AtomicBool>,
    closed: Vec<AtomicBool>,
    meters: Box<[AtomicU32]>,
    /// For each tap its node, and a ring like that of the output.
    taps: Vec<(usize, Box<[Guarded<Frame>]>)>,
}

/// An edited song that is ready to take the place of the playing one.
pub struct Next {
    net: Net,
    /// For each node the node it continues, and for each of its inputs the input.
    from: Vec<Option<usize>>,
    inputs: Vec<Vec<Option<usize>>>,
    /// Nodes that go on, with inputs that do not.
    closing: Vec<(usize, usize)>,
    /// For each instance that rings on, the plugin of the new song it belongs to, and its number so far.
    ringing: Vec<(usize, usize)>,
    /// Number of the plugins of the new song, after which come those that ring.
    count: usize,
}

impl Next {
    /// Samples.
    pub fn length(&self) -> i64 {
        self.net.length
    }
}

/// The sound of the one channel that is looked at, after its fader.
struct Look {
    /// Counts the choices in the upper half. The lower half has the number of the channel after 0, which is none.
    choice: AtomicU32,
    /// The count of the choice for which each block was written. 0 is none.
    counts: Box<[AtomicU32]>,
    /// Bits of the samples: for each block 128 of the left side, then 128 of the right one.
    samples: Box<[AtomicU32]>,
}

pub struct Engine {
    net: Guarded<Net>,
    look: Look,
    sample_rate: f64,
    session: Guarded<Session>,
    ahead: Guarded<Ahead>,
    sink: Guarded<Sink>,
    /// Slot `(q - discard) % RING` is written with the master's block `q` and read by the sink before `read` passes it.
    ring: Box<[Guarded<Frame>]>,
    /// Blocks the master has finished.
    made: AtomicU32,
    /// No node computes this block or a later one.
    barrier: AtomicU32,

    epoch: AtomicU32,
    /// The mode, plus `BUSY` for each worker that computes. In one number, so that no worker begins once the mode is not `RUN`.
    state: AtomicU32,
    /// Threads in `work` or `step`.
    workers: AtomicU32,
    sleepers: AtomicU32,
    /// Audible blocks taken by the sink.
    read: AtomicU32,
    lead: AtomicU32,
    serial: AtomicU32,
    fading: AtomicBool,
    faded: AtomicBool,
    underruns: AtomicU32,
    faults: AtomicU32,
    faulty: AtomicU32,
    broken: AtomicBool,
    /// Node each worker is computing, plus one.
    current: Box<[AtomicU32]>,
}

fn all<T>(n: usize, f: impl Fn() -> T) -> Box<[T]> {
    (0..n).map(|_| f()).collect()
}

/// A plan in the sample domain. The platform creates the plugins between this step and `Engine::new`,
/// because a plugin has to know the capacities, and the engine the plugin's latency.
pub struct Song {
    plan: Plan,
    time: TimeMap,
    sample_rate: f64,
    instruments: Vec<Instrument>,
    rendered: Vec<*const Parts>,
    /// By the number that the clips have.
    sounds: Vec<Sound>,
}

impl Song {
    pub fn new(plan: Plan, sample_rate: f64) -> Result<Self, Error> {
        let time = TimeMap::new(sample_rate, &plan.tempo, &plan.meter).ok_or(Error::Plan("tempo or meter"))?;
        let instruments = plan.plugins.iter().enumerate().map(|(i, p)| {
            let score = Score::new(&plan, i, &time);
            let mut lanes: Vec<_> = p.params.iter().map(|p| (Lane::new(p, &time), f64::NAN)).collect();
            lanes.sort_by_key(|(l, _)| l.id);
            let points: usize = lanes.iter().map(|(l, _)| l.capacity(FRAMES as i64)).sum();
            Instrument { player: Player::new(&score), events: Vec::with_capacity(score.capacity()), points: Vec::with_capacity(points.max(256)), text: Vec::with_capacity(score.text_capacity()), score, lanes }
        });
        Ok(Self { instruments: instruments.collect(), rendered: alloc::vec![null(); plan.plugins.len()], sounds: alloc::vec![Sound { channels: [null(); 2], frames: 0 }; plan.clips.iter().map(|c| c.audio + 1).max().unwrap_or(0)], plan, time, sample_rate })
    }

    pub fn plugins(&self) -> usize {
        self.instruments.len()
    }
    /// Number of outputs of a plugin that sound.
    pub fn outputs(&self, plugin: usize) -> usize {
        1 + self.plan.plugins[plugin].outputs.len()
    }
    /// Most events, parameter points and bytes of text in one call of a plugin, with room for edits.
    pub fn capacity(&self, plugin: usize) -> [usize; 3] {
        let i = &self.instruments[plugin];
        [i.events.capacity(), i.points.capacity(), i.text.capacity()]
    }
    /// Sample of a beat, without rounding.
    pub fn sample(&self, beat: f64) -> f64 {
        self.time.exact(beat)
    }
    pub fn beat(&self, sample: i64) -> f64 {
        self.time.musical(sample).beat
    }
    /// The sound that a plugin gets from the start.
    ///
    /// # Safety
    /// As for `Engine::set_rendered`.
    pub unsafe fn set_rendered(&mut self, plugin: usize, list: *const Parts) {
        self.rendered[plugin] = list;
    }
    /// The samples of a file that clips use.
    ///
    /// # Safety
    /// They stay valid and unchanged as long as this song plays, and `PASSING` samples more after an edit.
    pub unsafe fn set_sound(&mut self, number: usize, sound: Sound) {
        if let Some(s) = self.sounds.get_mut(number) {
            *s = sound;
        }
    }
}

impl Net {
    fn new(song: Song, plugins: &[PluginInfo]) -> Result<Self, Error> {
        let Song { plan, time, instruments, rendered, sounds, sample_rate } = song;
        let latencies: Vec<u32> = plugins.iter().take(plan.plugins.len()).map(|p| p.latency).collect();
        let graph = Graph::new(&plan, &latencies, &time)?;
        let mut instruments: Vec<_> = instruments.into_iter().map(Some).collect();
        let nodes = graph.nodes.into_iter().map(|n| {
            let plugin = match &n.kind {
                Kind::Plugin { plugin, .. } => instruments[*plugin].take(),
                _ => None,
            };
            let sound = match &n.kind {
                Kind::Plugin { plugin, .. } => plan.plugins[*plugin].rendered_bus.map(|bus| Rendered { buses: core::iter::once((0, bus)).chain(plan.plugins[*plugin].outputs.iter().enumerate().filter_map(|(k, o)| Some((k + 1, o.1?)))).collect(), next: AtomicPtr::new(rendered[*plugin].cast_mut()), heard: AtomicPtr::new(null_mut()) }),
                _ => None,
            };
            let clips = match n.kind {
                Kind::Clips(c) => Clips::new(plan.clips.iter().filter(|x| x.channel == c), &sounds, &time, sample_rate),
                _ => Clips::default(),
            };
            let outputs = if let Kind::Plugin { outputs, .. } = &n.kind { outputs.len() } else { 1 };
            let state = State {
                delays: n.inputs.iter().map(|i| (i.delay > 0).then(|| Delay::new(i.delay))).collect(),
                plugin,
                calls: Vec::with_capacity(n.inputs.len() + outputs),
                outputs: Vec::with_capacity(outputs),
                voice: Voice::new(outputs),
                started: false,
                wraps: 0,
                asleep: false,
                open: 1.0,
                ramps: n.inputs.iter().map(|_| None).collect(),
                before: None,
                ringing: Vec::new(),
                leaving: None,
            };
            Node {
                role: n.role,
                done: AtomicU32::new(0),
                busy: AtomicBool::new(false),
                dead: AtomicBool::new(false),
                ringing: AtomicBool::new(false),
                kind: n.kind,
                inputs: n.inputs,
                rendered: sound,
                clips,
                consumers: n.consumers,
                latency: n.latency as i64,
                rank: n.rank,
                state: Guarded::new(state),
                out: all(DEPTH as usize, || Guarded::new(Frame::ZERO)),
                others: (1..outputs).map(|_| all(DEPTH as usize, || Guarded::new(Frame::ZERO))).collect(),
            }
        });
        let nodes: Vec<Node> = nodes.collect();
        // The nodes of the taps are in the order of the plan.
        let taps = nodes.iter().enumerate().filter(|(_, n)| matches!(n.role, Role::Tap(_)));
        Ok(Self {
            taps: taps.map(|(i, _)| (i, all(RING as usize, || Guarded::new(Frame::ZERO)))).collect(),
            nodes,
            master: graph.master,
            latency: graph.latency as i64,
            length: time.sample(plan.length),
            time,
            isolated: plugins.iter().map(|p| p.isolated).collect(),
            tracks: plan.tracks.iter().map(|t| t.channel).collect(),
            muted: plan.tracks.iter().map(|_| AtomicBool::new(false)).collect(),
            closed: plan.channels.iter().map(|_| AtomicBool::new(false)).collect(),
            meters: all(METERS as usize * plan.channels.len() * 2, || AtomicU32::new(0)),
            channels: plan.channels.into_iter().map(|c| c.id).collect(),
            names: plan.tracks.into_iter().map(|t| t.id).collect(),
        })
    }

    fn meter_slot(&self, block: u32, channel: usize) -> Option<&[AtomicU32]> {
        let at = ((block % METERS) as usize * self.closed.len() + channel) * 2;
        self.meters.get(at..at + 2)
    }
}

impl Net {
    fn is_plugin(&self, number: usize) -> bool {
        self.nodes.iter().any(|n| n.role == Role::Plugin(number))
    }
}

impl Ringing {
    /// Adds the block to `outputs`, which has the same ones, and counts it.
    ///
    /// # Safety
    /// Nothing else uses the frames.
    unsafe fn fade(&mut self, outputs: &[(u32, *mut Frame)]) {
        let left = if self.left < 0 { i64::MAX } else { self.left };
        for ((_, to), from) in outputs.iter().zip(&self.outs) {
            let to = &mut **to;
            for (o, x) in to.channels.iter_mut().zip(&from.channels) {
                for i in 0..FRAMES {
                    o[i] += x[i] * ((left - i as i64) as f32 / GLIDE as f32).clamp(0.0, 1.0);
                }
            }
            to.silent = false;
        }
        self.left = (self.left - FRAMES as i64).max(0);
    }
}

impl Engine {
    /// `plugins` describes the instances the platform created, in plan order. `workers` is the most threads that may run.
    pub fn new(song: Song, plugins: &[PluginInfo], workers: usize) -> Result<Self, Error> {
        Ok(Self {
            sample_rate: song.sample_rate,
            net: Guarded::new(Net::new(song, plugins)?),
            session: Guarded::new(Session { origin: 0, cycle: None, discard: 0, total: 0, epoch: 0, continuous: 0, fade_in: false }),
            ahead: Guarded::new(Ahead { until: 0, places: [0; RING as usize] }),
            sink: Guarded::new(Sink { serial: 0, gain: 0.0 }),
            look: Look {
                choice: AtomicU32::new(0),
                counts: all(KEPT as usize, || AtomicU32::new(0)),
                samples: all(KEPT as usize * 2 * FRAMES, || AtomicU32::new(0)),
            },
            ring: all(RING as usize, || Guarded::new(Frame::ZERO)),
            made: AtomicU32::new(0),
            barrier: AtomicU32::new(u32::MAX),
            epoch: AtomicU32::new(0),
            state: AtomicU32::new(PARK),
            workers: AtomicU32::new(0),
            sleepers: AtomicU32::new(0),
            read: AtomicU32::new(0),
            lead: AtomicU32::new(RING),
            serial: AtomicU32::new(0),
            fading: AtomicBool::new(false),
            faded: AtomicBool::new(true),
            underruns: AtomicU32::new(0),
            faults: AtomicU32::new(0),
            faulty: AtomicU32::new(0),
            broken: AtomicBool::new(false),
            current: all(workers, || AtomicU32::new(0)),
        })
    }

    fn net(&self) -> &Net {
        // SAFETY: workers and the control thread call this, and `swap` runs on the latter without the former.
        unsafe { &*self.net.0.get() }
    }

    pub fn length(&self) -> i64 {
        self.net().length
    }
    pub fn latency(&self) -> i64 {
        self.net().latency
    }
    pub fn sample(&self, beat: f64) -> i64 {
        self.net().time.sample(beat)
    }
    pub fn beat(&self, sample: i64) -> f64 {
        self.net().time.musical(sample).beat
    }

    // Transport. To move: `fade_out`, wait for `faded`, `park`, wait for `parked`, `start`.

    /// Starts at project sample `at` and plays `blocks` audible blocks. Every worker must be parked,
    /// and the sink faded out or not running.
    pub fn start<P: Platform>(&self, platform: &mut P, at: i64, cycle: Option<(i64, i64)>, blocks: u32) -> Result<(), Error> {
        if cycle.is_some_and(|(a, b)| b - a < MIN_LOOP || a < 0) {
            return Err(Error::Loop);
        }
        assert!(self.parked() && self.faded.load(Acquire));
        let net = self.net();
        // Renders two seconds ahead of `at` for the state of reverbs, delays and filters, then the latency.
        // Rounded so that `at` is the first sample of a block.
        let block = FRAMES as i64;
        let ahead = at.clamp(0, (2.0 * self.sample_rate) as i64) + net.latency;
        let discard = (ahead + block - 1).div_euclid(block);
        // SAFETY: nobody else is running, as asserted above.
        let session = unsafe { &mut *self.session.0.get() };
        let rendered = self.made.load(Acquire) as i64 * block;
        *session = Session {
            origin: at + net.latency - discard * block,
            cycle: cycle.filter(|c| at < c.1),
            discard: discard as u32,
            total: (discard as u32).saturating_add(blocks),
            epoch: session.epoch.wrapping_add((session.continuous + rendered > 0) as u32),
            continuous: session.continuous + rendered,
            fade_in: at != 0,
        };
        // SAFETY: as above.
        unsafe { &mut *self.ahead.0.get() }.until = 0;
        for n in &net.nodes {
            // SAFETY: as above.
            let s = unsafe { &mut *n.state.0.get() };
            s.delays.iter_mut().flatten().for_each(Delay::reset);
            (s.started, s.wraps, s.asleep, s.before, s.leaving) = (false, 0, false, None, None);
            s.ringing.clear();
            if let Some(r) = &n.rendered {
                let list = r.next.load(Acquire);
                s.voice.begin(list);
                r.heard.store(list, Release);
            }
            s.ramps.iter_mut().for_each(|r| *r = None);
            s.plugin.iter_mut().flat_map(|p| &p.lanes).for_each(|(l, _)| l.settle());
            if let Kind::Mix(Some(Fader { channel, .. })) | Kind::Clips(channel) | Kind::Output { channel, .. } = &n.kind {
                s.open = if net.closed[*channel].load(Relaxed) { 0.0 } else { 1.0 };
            }
            if let Kind::Plugin { plugin, .. } = n.kind {
                if rendered > 0 && !n.dead.load(Relaxed) {
                    platform.reset(plugin);
                }
            }
            n.done.store(0, Relaxed);
        }
        net.meters.iter().for_each(|m| m.store(0, Relaxed));
        self.look.counts.iter().for_each(|c| c.store(0, Relaxed));
        self.made.store(0, Relaxed);
        self.barrier.store(u32::MAX, Relaxed);
        self.read.store(0, Relaxed);
        self.serial.fetch_add(1, Release);
        self.fading.store(false, Relaxed);
        self.faded.store(false, Release);
        self.set_mode(platform, RUN);
        Ok(())
    }

    fn mode(&self) -> u32 {
        self.state.load(SeqCst) % BUSY
    }
    fn change(&self, mode: u32) {
        let _ = self.state.try_update(SeqCst, SeqCst, |s| Some(s - s % BUSY + mode));
    }
    /// Counts the calling worker as computing. Returns false, and changes nothing, when the mode is not `RUN`.
    fn begin(&self) -> bool {
        self.state.try_update(SeqCst, SeqCst, |s| (s % BUSY == RUN).then_some(s + BUSY)).is_ok()
    }
    fn end(&self) {
        self.state.fetch_sub(BUSY, SeqCst);
    }
    fn set_mode<P: Platform>(&self, platform: &mut P, mode: u32) {
        self.change(mode);
        self.epoch.fetch_add(1, SeqCst);
        platform.wake(&self.epoch);
    }
    pub fn park<P: Platform>(&self, platform: &mut P) {
        self.set_mode(platform, PARK);
    }
    /// Lets `work` return on every thread.
    pub fn stop<P: Platform>(&self, platform: &mut P) {
        self.set_mode(platform, STOP);
    }
    /// True when `start` was never called or every worker has stopped working. Then it stays true until the engine runs
    /// again, also while threads enter `work`.
    pub fn parked(&self) -> bool {
        let state = self.state.load(SeqCst);
        state != RUN && state < BUSY
    }
    /// The sink fades out in 10 ms and then stops reading.
    pub fn fade_out(&self) {
        self.fading.store(true, Release);
    }
    pub fn faded(&self) -> bool {
        self.faded.load(Acquire)
    }
    /// For a host without a running sink, such as offline rendering.
    pub fn assume_faded(&self) {
        self.faded.store(true, Release);
    }

    pub fn set_lead<P: Platform>(&self, platform: &mut P, blocks: u32) {
        self.lead.store(blocks.clamp(1, RING), Relaxed);
        self.bump(platform);
    }

    /// Applies the mute and solo buttons of all tracks from the next block that is not computed yet.
    pub fn set_audible(&self, audible: impl Fn(usize) -> bool) {
        let net = self.net();
        for (i, owned) in net.tracks.iter().enumerate() {
            net.muted[i].store(!audible(i), Relaxed);
            if let Some(c) = owned {
                net.closed[*c].store(!audible(i), Relaxed);
            }
        }
    }

    fn rendered(&self, plugin: usize) -> Option<&Rendered> {
        self.net().nodes.iter().find(|n| n.role == Role::Plugin(plugin))?.rendered.as_ref()
    }
    /// Lets a plugin hear another list from the next block that is not computed yet. What differs passes over.
    ///
    /// # Safety
    /// The list and its samples stay valid and unchanged until another one is given and `heard` returns that one, or
    /// until the song is stopped.
    pub unsafe fn set_rendered(&self, plugin: usize, list: *const Parts) {
        if let Some(r) = self.rendered(plugin) {
            r.next.store(list.cast_mut(), Release);
        }
    }
    /// The only list that a plugin still hears. After a change it is the earlier one until that has ended.
    pub fn heard(&self, plugin: usize) -> *const Parts {
        self.rendered(plugin).map_or(null_mut(), |r| r.heard.load(Acquire))
    }

    /// Project sample at which audible block `block` begins. For the thread that controls the engine.
    fn place(&self, block: u32) -> i64 {
        // SAFETY: only `start` and `swap` write, and they run on the thread that calls this.
        let (s, ahead) = unsafe { (&*self.session.0.get(), &*self.ahead.0.get()) };
        if block < ahead.until {
            return ahead.places[(block % RING) as usize];
        }
        s.at((s.discard + block) as i64 * FRAMES as i64 - self.net().latency).project
    }

    pub fn status(&self) -> Status {
        // SAFETY: only `start` and `swap` write, and they run on the thread that calls this.
        let s = unsafe { *self.session.0.get() };
        let read = self.read.load(Acquire);
        Status {
            position: self.place(read),
            finished: s.discard.saturating_add(read) >= s.total,
            underruns: self.underruns.load(Relaxed),
            faults: self.faults.load(Relaxed),
            faulty: (self.faulty.load(Relaxed) as usize).checked_sub(1),
            broken: self.broken.load(Relaxed),
        }
    }

    /// Peak over the last `blocks` blocks that were heard. Values above 1 are over full scale.
    pub fn meter(&self, channel: usize, blocks: u32) -> [f32; 2] {
        // SAFETY: as in `status`.
        let s = unsafe { *self.session.0.get() };
        let heard = s.discard + self.read.load(Acquire);
        let mut peak = [0.0f32; 2];
        for m in (heard.saturating_sub(blocks.min(RING))..heard).filter_map(|b| self.net().meter_slot(b, channel)) {
            peak.iter_mut().zip(m).for_each(|(p, m)| *p = p.max(f32::from_bits(m.load(Relaxed))));
        }
        peak
    }

    /// Keeps the sound of a channel from the next blocks on, or of none. For the thread that controls the engine.
    pub fn look(&self, channel: Option<usize>) {
        let count = ((self.look.choice.load(Relaxed) >> 16) % 0xffff) + 1;
        self.look.choice.store(count << 16 | channel.map_or(0, |c| c as u32 + 1), Relaxed);
    }

    /// The last blocks that were heard of the channel of `look`, the oldest first, each as in `Frame::channels`.
    /// What was not kept is silent.
    pub fn kept(&self, out: &mut [[f32; 2 * FRAMES]]) {
        // SAFETY: as in `status`.
        let s = unsafe { *self.session.0.get() };
        let (heard, blocks) = (s.discard + self.read.load(Acquire), out.len() as u32);
        let count = self.look.choice.load(Relaxed) >> 16;
        for (i, o) in out.iter_mut().enumerate() {
            o.fill(0.0);
            let Some(b) = (heard + i as u32).checked_sub(blocks) else { continue };
            let at = (b % KEPT) as usize;
            if count != 0 && self.look.counts[at].load(Acquire) == count {
                o.iter_mut().zip(&self.look.samples[at * 2 * FRAMES..]).for_each(|(o, s)| *o = f32::from_bits(s.load(Relaxed)));
            }
        }
    }

    // Editing. While playing: `prepare`, `park`, wait for `parked`, `cut`, wait for `reached`, `stop`, wait until
    // every `work` has returned, `swap`, and run `work` again. While stopped: `prepare`, `stop`, wait, `swap`.

    /// Whether instance `old` works and can also play plugin `plugin` of `song` with the capacities it was made with.
    pub fn fits(&self, old: usize, song: &Song, plugin: usize) -> bool {
        let points: usize = song.instruments[plugin].lanes.iter().map(|(l, _)| l.capacity(FRAMES as i64)).sum();
        self.net().nodes.iter().find(|n| n.role == Role::Plugin(old) && !n.dead.load(Acquire)).is_some_and(|n| {
            // SAFETY: a worker writes only the player, the lanes' last values and the contents of the buffers.
            let i = unsafe { &*n.state.0.get() }.plugin.as_ref();
            i.is_some_and(|i| song.instruments[plugin].score.fits(&i.score, i.events.capacity(), i.text.capacity()) && points <= i.points.capacity())
        })
    }

    /// `reuse` names for each plugin the instance of the playing song that goes on. The song plays meanwhile.
    /// `ringing` has pairs of a plugin of `song` and an instance that it takes the place of, or that rings since an
    /// earlier edit. Such an instance gets no new input. For the platform it has the number after the plugins of the
    /// song, in this order, also in `plugins`.
    pub fn prepare(&self, song: Song, plugins: &[PluginInfo], reuse: &[Option<usize>], ringing: &[(usize, usize)]) -> Result<Next, Error> {
        let (old, count) = (self.net(), song.plugins());
        let net = Net::new(song, plugins)?;
        // A plugin that takes the place of another has the same connections.
        let reuse: Vec<_> = (0..count).map(|p| reuse[p].or_else(|| ringing.iter().find(|r| r.0 == p && old.is_plugin(r.1)).map(|r| r.1))).collect();
        let channel = |c: usize| old.channels.iter().position(|id| *id == net.channels[c]);
        let role = |r: Role| match r {
            Role::Plugin(p) => reuse[p].map(Role::Plugin),
            Role::Fader(c) => channel(c).map(Role::Fader),
            Role::Sum(c) => channel(c).map(Role::Sum),
            Role::Clips(c) => channel(c).map(Role::Clips),
            Role::Key(p, bus) => reuse[p].map(|p| Role::Key(p, bus)),
            Role::Output(p, bus) => reuse[p].map(|p| Role::Output(p, bus)),
            Role::Tap(_) => None,
        };
        let from: Vec<_> = net.nodes.iter().map(|n| role(n.role).and_then(|r| old.nodes.iter().position(|o| o.role == r))).collect();
        let mut closing = Vec::new();
        let source = |n: usize| from[n];
        let inputs = net.nodes.iter().zip(&from).map(|(n, from)| {
            let Some(o) = from else { return n.inputs.iter().map(|_| None).collect() };
            let was = &old.nodes[*o].inputs;
            let mut found: Vec<Option<usize>> = Vec::with_capacity(n.inputs.len());
            for i in &n.inputs {
                let same = |k: &usize| Some(was[*k].node) == source(i.node) && was[*k].delay == i.delay && !found.contains(&Some(*k));
                let at = (0..was.len()).find(same);
                found.push(at);
            }
            closing.extend((0..was.len()).filter(|k| !found.contains(&Some(*k))).map(|k| (*o, k)));
            found
        });
        let inputs = inputs.collect();
        Ok(Next { inputs, from, closing, net, ringing: ringing.to_vec(), count })
    }

    /// Lets all nodes run up to one block, and fades out until then what `next` removes. Every worker must be parked.
    /// Returns false when the song ends before. Then stop it instead.
    pub fn cut<P: Platform>(&self, platform: &mut P, next: &Next) -> bool {
        assert!(self.parked());
        // SAFETY: nobody else is running, as asserted above.
        let s = unsafe { *self.session.0.get() };
        let nodes = &self.net().nodes;
        let first = s.discard + self.read.load(Acquire);
        let done = nodes.iter().map(|n| n.done.load(Acquire)).max().unwrap_or(0);
        let barrier = (done + FADE).max(first + RESERVE);
        if barrier >= s.total || self.faded() {
            return false;
        }
        for (n, input) in &next.closing {
            // SAFETY: as above.
            let state = unsafe { &mut *nodes[*n].state.0.get() };
            state.ramps[*input] = Ramp::new((barrier - FADE) as i64 * FRAMES as i64, false);
        }
        for n in nodes {
            let left = barrier.saturating_sub(n.done.load(Acquire)) as i64 * FRAMES as i64;
            // SAFETY: as above.
            let state = unsafe { &mut *n.state.0.get() };
            state.ringing.iter_mut().filter(|r| !next.ringing.iter().any(|(_, o)| *o == r.plugin)).for_each(|r| r.left = r.left.min(left));
        }
        self.barrier.store(barrier, Release);
        self.set_mode(platform, RUN);
        true
    }
    pub fn reached(&self) -> bool {
        let barrier = self.barrier.load(Acquire);
        self.net().nodes.iter().all(|n| n.done.load(Acquire) >= barrier)
    }

    /// Puts `next` in place. No thread may be in `work`. Either every node has `reached` the cut, or the song is
    /// stopped. `end` is the sample of the new song at which the output ends.
    pub fn swap(&self, next: Next, end: i64) {
        assert!(self.workers.load(SeqCst) == 0);
        let Next { mut net, from, inputs, ringing, count, .. } = next;
        let block = FRAMES as i64;
        let barrier = self.barrier.swap(u32::MAX, AcqRel);
        let playing = barrier != u32::MAX && self.net().nodes.iter().all(|n| n.done.load(Acquire) >= barrier);
        let q = if playing { barrier } else { self.made.load(Acquire) };
        // At most `RING` blocks were computed and not heard yet.
        // SAFETY: no worker runs, and this is the thread that controls the engine.
        let discard = unsafe { &*self.session.0.get() }.discard;
        let until = if playing { q.saturating_sub(discard) } else { 0 };
        let heard = self.read.load(Acquire).min(until);
        let mut places = [0; RING as usize];
        (heard..until).for_each(|b| places[(b % RING) as usize] = self.place(b));
        // SAFETY: no worker runs, and this is the thread that controls the engine.
        let (old, s, ahead) = unsafe { (&mut *self.net.0.get(), &mut *self.session.0.get(), &mut *self.ahead.0.get()) };
        let (same, before) = (net.time.same_tempo(&old.time), *s);
        let tracks = net.names.clone();
        if playing && !same {
            // The beat stays, so the samples move.
            let at = |p: i64| net.time.sample(old.time.musical(p).beat);
            places.iter_mut().for_each(|p| *p = at(*p));
            let here = s.at(q as i64 * block);
            s.origin = at(here.project) - q as i64 * block;
            s.cycle = s.cycle.map(|(a, b)| (at(a), at(b).max(at(a) + MIN_LOOP)));
            // Laps are counted anew. The last one that ended stays, because nodes with latency are still in it.
            if let Some((a, b)) = s.cycle.filter(|_| here.wraps > 0) {
                s.origin += b - a;
                s.epoch = s.epoch.wrapping_add(here.wraps - 1);
            }
        }
        *ahead = Ahead { until, places };
        for (i, n) in net.nodes.iter_mut().enumerate() {
            n.done.store(q, Relaxed);
            let Some(o) = from[i] else { continue };
            let latency = n.latency;
            let was = &mut old.nodes[o];
            let (new, state) = (n.state.0.get_mut(), was.state.0.get_mut());
            let plugin = |r: Role| if let Role::Plugin(p) = r { Some(p) } else { None };
            let replaced = plugin(n.role).is_some_and(|p| ringing.iter().any(|(new, old)| *new == p && Some(*old) == plugin(was.role)));
            if replaced {
                if !playing {
                    continue;
                }
            } else if let (Some(p), Some(o)) = (&mut new.plugin, &mut state.plugin) {
                // The instance was made for buffers of this size.
                (p.events, p.points, p.text) = (core::mem::take(&mut o.events), core::mem::take(&mut o.points), core::mem::take(&mut o.text));
            }
            if !playing {
                continue;
            }
            (new.started, new.asleep, new.open) = (state.started, state.asleep && !replaced, state.open);
            new.wraps = if same { state.wraps } else { s.at(q as i64 * block - latency).wraps };
            n.dead.store(was.dead.load(Relaxed) && !replaced, Relaxed);
            let mut gains: Vec<Option<Gain>> = Vec::with_capacity(n.inputs.len());
            for (k, input) in n.inputs.iter().enumerate() {
                let kept = inputs[i][k];
                gains.push(kept.map(|k| core::mem::replace(&mut was.inputs[k].gain, Gain::Constant(1.0))).filter(|g| *g != input.gain));
                match kept {
                    Some(o) => new.delays[k] = state.delays[o].take(),
                    None => new.ramps[k] = Ramp::new(q as i64 * block + net.latency, true),
                }
            }
            if let Some(p) = plugin(n.role) {
                new.ringing.reserve(ringing.len());
                for (k, (_, past)) in ringing.iter().enumerate().filter(|(_, r)| r.0 == p) {
                    let number = count + k;
                    if let Some(at) = state.ringing.iter().position(|r| r.plugin == *past) {
                        let r = state.ringing.swap_remove(at);
                        new.ringing.push(Ringing { plugin: number, ..r });
                    } else if let Some(mut i) = state.plugin.take_if(|_| replaced && plugin(was.role) == Some(*past)) {
                        i.player.leave(&mut i.score, |id| tracks.iter().position(|t| t == id));
                        // Its notes ended here. The new instance begins with the next one, whatever its latency is.
                        let at = before.at(q as i64 * block - was.latency).project;
                        if let Some(p) = &mut new.plugin {
                            p.player.enter(&p.score, if same { at } else { net.time.sample(old.time.musical(at).beat) });
                        }
                        let silence = Box::new(Frame::ZERO);
                        let voice = core::mem::replace(&mut state.voice, Voice::new(1));
                        let Kind::Plugin { buses, outputs, .. } = &was.kind else { continue };
                        let own = was.rendered.iter().flat_map(|r| &r.buses).map(|(k, bus)| (*bus, voice.frame(*k)));
                        let inputs = buses.iter().map(|b| (*b, &raw const *silence)).chain(own).collect();
                        let mut outs: Box<[Frame]> = outputs.iter().map(|_| Frame::ZERO).collect();
                        let outputs = outputs.iter().zip(&mut outs).map(|(b, f)| (*b, &raw mut *f)).collect();
                        let left = if state.started && !was.dead.load(Relaxed) { (RINGING_SECONDS * self.sample_rate) as i64 } else { 0 };
                        new.ringing.push(Ringing { plugin: number, instrument: i, inputs, silence, voice, outs, outputs, at, left });
                    }
                }
            }
            let place = s.at(q as i64 * block - latency).project;
            let shift = place - before.at(q as i64 * block - latency).project;
            if let Some(r) = n.rendered.as_ref().filter(|_| !replaced) {
                new.voice.follow(&state.voice, r.next.load(Acquire), place, shift);
            }
            if let Kind::Clips(_) = n.kind {
                new.leaving = Some(Leaving::new(core::mem::take(&mut was.clips), place, shift));
            }
            if let (Some(p), Some(o)) = (&mut new.plugin, state.plugin.take()) {
                p.player.take(&mut p.score, &o.player, &o.score, place - shift, place);
                for (lane, last) in &mut p.lanes {
                    let held = o.lanes.iter().find(|(l, _)| l.id == lane.id).map_or(f64::NAN, |l| l.1);
                    *last = lane.glide(&net.time, place, held);
                }
            }
            let fader = match (&mut n.kind, &mut was.kind) {
                (Kind::Mix(Some(f)), Kind::Mix(o)) => o.take().filter(|o| (&o.gain, &o.balance, &o.width) != (&f.gain, &f.balance, &f.width)),
                _ => None,
            };
            if fader.is_some() || gains.iter().any(|g| g.is_some()) {
                new.before = Some(Before { block: q, shift, gains, fader });
            }
        }
        for (i, id) in net.names.iter().enumerate() {
            if let Some(o) = old.names.iter().position(|n| n == id) {
                net.muted[i].store(old.muted[o].load(Relaxed), Relaxed);
            }
        }
        for (i, id) in net.channels.iter().enumerate() {
            let Some(o) = old.channels.iter().position(|n| n == id) else { continue };
            net.closed[i].store(old.closed[o].load(Relaxed), Relaxed);
            for b in 0..METERS {
                let (Some(to), Some(from)) = (net.meter_slot(b, i), old.meter_slot(b, o)) else { continue };
                to.iter().zip(from).for_each(|(t, f)| t.store(f.load(Relaxed), Relaxed));
            }
        }
        // The channel that is looked at may have another number now, or be gone.
        let choice = self.look.choice.load(Relaxed);
        if let Some(o) = (choice as usize & 0xffff).checked_sub(1) {
            let now = old.channels.get(o).and_then(|id| net.channels.iter().position(|n| n == id));
            self.look.choice.store(choice & !0xffff | now.map_or(0, |c| c as u32 + 1), Relaxed);
        }
        if playing && s.cycle.is_none() {
            let frames = end - s.origin + net.latency;
            s.total = ((frames + block - 1).div_euclid(block)).clamp(q as i64, u32::MAX as i64) as u32;
        }
        self.faulty.store(0, Relaxed);
        self.change(if playing { RUN } else { PARK });
        *old = net;
    }

    // Output.

    /// Blocks after the first `read` ones that `pull` can take. The first blocks take the longest to compute, so the
    /// sound starts when some more lie ready.
    fn waiting(&self, s: &Session, read: u32) -> u32 {
        let least = if read == 0 { PREFILL.min(self.lead.load(Relaxed)).min(s.total.saturating_sub(s.discard)).max(1) } else { 1 };
        let ready = self.made.load(Acquire).saturating_sub(s.discard + read);
        if ready >= least { ready } else { 0 }
    }
    /// Blocks that `pull` can take now. For the thread that pulls.
    pub fn available(&self) -> u32 {
        // SAFETY: as in `status`.
        let s = unsafe { *self.session.0.get() };
        if self.faded.load(Acquire) { 0 } else { self.waiting(&s, self.read.load(Relaxed)) }
    }

    /// The block of a tap that belongs to the next block of `pull`, once both are there. It stays until that call.
    /// Only for the thread that controls the engine, when it pulls too.
    pub fn tap(&self, index: usize) -> Option<&[[f32; FRAMES]; 2]> {
        let (node, ring) = self.net().taps.get(index)?;
        // SAFETY: as in `status`.
        let s = unsafe { *self.session.0.get() };
        let read = self.read.load(Relaxed);
        if self.available() == 0 || self.net().nodes[*node].done.load(Acquire) <= s.discard + read {
            return None;
        }
        // SAFETY: the node wrote this slot before it published `done`, and writes it again only after `read` moves.
        Some(unsafe { &(*ring[(read % RING) as usize].0.get()).channels })
    }

    /// Takes the next audible block without waiting. Returns false and writes silence when there is none.
    pub fn pull<P: Platform>(&self, platform: &mut P, out: &mut [[f32; FRAMES]; 2]) -> bool {
        *out = [[0.0; FRAMES]; 2];
        if self.faded.load(Acquire) {
            return false;
        }
        // SAFETY: `start` does not run until `faded`, and one thread pulls.
        let (s, sink) = unsafe { (*self.session.0.get(), &mut *self.sink.0.get()) };
        let serial = self.serial.load(Acquire);
        if sink.serial != serial {
            *sink = Sink { serial, gain: if s.fade_in { 0.0 } else { 1.0 } };
        }
        let fading = self.fading.load(Acquire);
        let read = self.read.load(Relaxed);
        let ready = self.waiting(&s, read) > 0;
        if ready {
            // SAFETY: the master wrote this slot before it published `done`, and writes it again only after `read` moves.
            let frame = unsafe { &*self.ring[(read % RING) as usize].0.get() };
            let step = if fading { -1.0 } else { 1.0 } / (0.01 * self.sample_rate as f32);
            for i in 0..FRAMES {
                if fading || sink.gain < 1.0 {
                    sink.gain = (sink.gain + step).clamp(0.0, 1.0);
                }
                out[0][i] = frame.channels[0][i] * sink.gain;
                out[1][i] = frame.channels[1][i] * sink.gain;
            }
            self.read.store(read + 1, Release);
            self.bump(platform);
        } else if s.discard + read < s.total && read > 0 {
            self.underruns.fetch_add(1, Relaxed);
        }
        if fading && (sink.gain == 0.0 || !ready) {
            self.faded.store(true, Release);
        }
        ready
    }

    // Workers.

    fn bump<P: Platform>(&self, platform: &mut P) {
        self.epoch.fetch_add(1, SeqCst);
        if self.sleepers.load(SeqCst) > 0 {
            platform.wake(&self.epoch);
        }
    }

    fn sleep<P: Platform>(&self, platform: &mut P, seen: u32) {
        self.sleepers.fetch_add(1, SeqCst);
        platform.wait(&self.epoch, seen);
        self.sleepers.fetch_sub(1, SeqCst);
    }

    /// Computes blocks until `stop`. `worker` is unique among the running threads.
    pub fn work<P: Platform>(&self, platform: &mut P, worker: usize) {
        self.workers.fetch_add(1, SeqCst);
        loop {
            let seen = self.epoch.load(SeqCst);
            if self.begin() {
                self.compute(platform, worker);
                self.end();
            } else if self.mode() == STOP {
                break;
            } else {
                self.sleep(platform, seen);
            }
        }
        self.workers.fetch_sub(1, SeqCst);
    }

    /// Computes until the mode is not `RUN`.
    fn compute<P: Platform>(&self, platform: &mut P, worker: usize) {
        loop {
            let seen = self.epoch.load(SeqCst);
            if self.mode() != RUN {
                return;
            }
            match self.pick() {
                Some(n) => self.run(platform, worker, n),
                None => self.sleep(platform, seen),
            }
        }
    }

    /// Computes a few blocks of one node, for a thread that also controls the engine. Returns whether there was something
    /// to do. It never waits, and no thread may be in `work` meanwhile.
    pub fn step<P: Platform>(&self, platform: &mut P, worker: usize) -> bool {
        if !self.begin() {
            return false;
        }
        // Counts as in `work`, because `recover` takes the thread away after a trap.
        self.workers.fetch_add(1, SeqCst);
        let node = self.pick();
        if let Some(n) = node {
            self.run(platform, worker, n);
        }
        self.end();
        self.workers.fetch_sub(1, SeqCst);
        node.is_some()
    }

    /// After `work` or `step` was left by a trap. Returns whether the thread may call `work` again.
    pub fn recover<P: Platform>(&self, platform: &mut P, worker: usize) -> bool {
        let node = self.current[worker].swap(0, AcqRel);
        let plugin = (node as usize).checked_sub(1).and_then(|n| match self.net().nodes[n].kind {
            Kind::Plugin { plugin, .. } => Some((n, plugin)),
            _ => None,
        });
        let again = match plugin {
            Some((n, p)) if self.net().isolated[p] => {
                self.fault(p);
                let node = &self.net().nodes[n];
                if node.ringing.swap(false, Relaxed) {
                    // Only an instance that was replaced has failed. The block is computed again without it.
                    // SAFETY: this worker still holds `busy`.
                    unsafe { &mut *node.state.0.get() }.ringing.iter_mut().for_each(|r| r.left = 0);
                } else {
                    node.dead.store(true, Release);
                }
                node.busy.store(false, Release);
                self.bump(platform);
                true
            }
            other => {
                if let Some((_, p)) = other {
                    self.fault(p);
                }
                self.broken.store(true, Release);
                self.stop(platform);
                false
            }
        };
        // Last: until here `parked` must not report that this worker is done. A trap comes from computing only.
        self.end();
        self.workers.fetch_sub(1, SeqCst);
        again
    }

    fn fault(&self, plugin: usize) {
        self.faults.fetch_add(1, Relaxed);
        self.faulty.store(plugin as u32 + 1, Relaxed);
    }

    fn ready(&self, s: &Session, n: &Node, q: u32) -> bool {
        let ahead = s.discard.saturating_add(self.read.load(Acquire)).saturating_add(self.lead.load(Relaxed));
        let nodes = &self.net().nodes;
        q < s.total.min(ahead).min(self.barrier.load(Acquire))
            && n.inputs.iter().all(|i| nodes[i.node].done.load(Acquire) > q)
            && n.consumers.iter().all(|c| nodes[*c].done.load(Acquire) + DEPTH > q)
    }

    /// The node with the earliest block, or the most work after it. Marks it busy.
    fn pick(&self) -> Option<usize> {
        // SAFETY: `start` waits until this worker is parked.
        let s = unsafe { &*self.session.0.get() };
        loop {
            let mut best: Option<(u32, u32, usize)> = None;
            for (i, n) in self.net().nodes.iter().enumerate() {
                let q = n.done.load(Acquire);
                let key = (q, u32::MAX - n.rank, i);
                if best.is_none_or(|b| key < b) && !n.busy.load(Relaxed) && self.ready(s, n, q) {
                    best = Some(key);
                }
            }
            let (.., i) = best?;
            let n = &self.net().nodes[i];
            if n.busy.compare_exchange(false, true, AcqRel, Relaxed).is_ok() {
                if self.ready(s, n, n.done.load(Acquire)) {
                    return Some(i);
                }
                n.busy.store(false, Release);
            }
        }
    }

    fn run<P: Platform>(&self, platform: &mut P, worker: usize, index: usize) {
        // SAFETY: as in `pick`.
        let s = unsafe { &*self.session.0.get() };
        let n = &self.net().nodes[index];
        self.current[worker].store(index as u32 + 1, Release);
        for _ in 0..BATCH {
            let q = n.done.load(Relaxed);
            if !self.ready(s, n, q) || self.mode() != RUN {
                break;
            }
            // SAFETY: this worker holds `busy`. No consumer reads the slot: all have finished block `q - DEPTH`.
            let (state, out) = unsafe { (&mut *n.state.0.get(), &mut *n.out[(q % DEPTH) as usize].0.get()) };
            self.block(platform, s, n, state, q, out);
            let last = index == self.net().master;
            if last && q >= s.discard {
                // SAFETY: `ready` keeps `q` within RING blocks of what the sink has read.
                let slot = unsafe { &mut *self.ring[((q - s.discard) % RING) as usize].0.get() };
                slot.channels = out.channels;
            }
            if let (Role::Tap(i), true) = (n.role, q >= s.discard) {
                // SAFETY: as for the ring of the output. `tap` reads the slot after `done`.
                let slot = unsafe { &mut *self.net().taps[i].1[((q - s.discard) % RING) as usize].0.get() };
                slot.channels = out.channels;
            }
            n.done.store(q + 1, Release);
            if last {
                self.made.store(q + 1, Release);
            }
            self.bump(platform);
        }
        self.current[worker].store(0, Release);
        n.busy.store(false, Release);
        // Another worker may have skipped this node while it was busy.
        self.bump(platform);
    }

    fn block<P: Platform>(&self, platform: &mut P, s: &Session, n: &Node, state: &mut State, q: u32, out: &mut Frame) {
        let stream = q as i64 * FRAMES as i64 - n.latency;
        state.calls.clear();
        for (i, input) in n.inputs.iter().enumerate() {
            // SAFETY: `ready` checked that the input has finished block `q`; it does not write the slot
            // again until this node has finished `q`.
            let from = &self.net().nodes[input.node];
            let slots = if let Kind::Output { output, .. } = n.kind { &from.others[output] } else { &from.out };
            let frame = unsafe { &*slots[(q % DEPTH) as usize].0.get() };
            let frame = state.delays[i].as_mut().map_or(frame, |d| d.run(frame));
            let frame = state.ramps[i].as_mut().map_or(frame, |r| r.run(q as i64 * FRAMES as i64, frame));
            state.calls.push((0, frame));
        }
        match &n.kind {
            Kind::Plugin { plugin, buses, outputs } => {
                state.calls.iter_mut().zip(buses).for_each(|(c, b)| c.0 = *b);
                state.outputs.clear();
                let others = n.others.iter().map(|o| o[(q % DEPTH) as usize].0.get());
                state.outputs.extend(outputs.iter().copied().zip(core::iter::once(&raw mut *out).chain(others)));
                // SAFETY: as for `out`, this worker alone uses these slots until `done`. Each of these borrows ends at once.
                let clear = |outputs: &[(u32, *mut Frame)]| outputs.iter().for_each(|o| unsafe { &mut *o.1 }.clear());
                let sound = |outputs: &[(u32, *mut Frame)]| outputs.iter().all(|o| valid(unsafe { &*o.1 }));
                if n.dead.load(Relaxed) {
                    return clear(&state.outputs);
                }
                if let Some(r) = &n.rendered {
                    let v = &mut state.voice;
                    v.clear();
                    v.turn(r.next.load(Acquire), s.at(stream).project);
                    let mut at = 0;
                    while at < FRAMES {
                        let span = s.at(stream + at as i64);
                        let count = span.left.min((FRAMES - at) as i64) as usize;
                        // SAFETY: `set_rendered` keeps the lists valid until they are not heard any more.
                        unsafe { v.add(at, span.project, count) };
                        at += count;
                    }
                    v.pass();
                    state.calls.extend(r.buses.iter().map(|(k, bus)| (*bus, v.frame(*k))));
                }
                match self.plugin(platform, s, *plugin, state, stream) {
                    Ok(()) if sound(&state.outputs) => {}
                    _ => {
                        self.fault(*plugin);
                        // SAFETY: as above.
                        state.outputs.iter().for_each(|o| unsafe { *o.1 = Frame::ZERO });
                        platform.reset(*plugin);
                    }
                }
                let State { ringing, outputs, .. } = &mut *state;
                for r in ringing.iter_mut().filter(|r| r.left > 0) {
                    n.ringing.store(true, Relaxed);
                    let done = self.ring(platform, s, r, stream);
                    n.ringing.store(false, Relaxed);
                    match done {
                        // SAFETY: as above.
                        Ok(()) if r.outs.iter().all(valid) => unsafe { r.fade(outputs) },
                        _ => {
                            self.fault(*plugin);
                            r.left = 0;
                        }
                    }
                }
                if let Some(r) = &n.rendered {
                    let ended = state.ringing.iter().all(|r| r.left <= 0 || r.voice.settled() == Some(null()));
                    if let Some(list) = state.voice.settled().filter(|_| ended) {
                        r.heard.store(list.cast_mut(), Release);
                    }
                }
            }
            Kind::Output { channel, .. } => {
                // SAFETY: as in `calls` above.
                let from = unsafe { &*state.calls[0].1 };
                *out = Frame { channels: from.channels, silent: from.silent };
                let closed = self.net().closed[*channel].load(Relaxed);
                if out.silent {
                    state.open = if closed { 0.0 } else { 1.0 };
                    return;
                }
                self.shut(closed, &mut state.open, |i, open| {
                    out.channels[0][i] *= open;
                    out.channels[1][i] *= open;
                });
            }
            Kind::Clips(channel) => {
                out.clear();
                let mut at = 0;
                while at < FRAMES {
                    let span = s.at(stream + at as i64);
                    let count = span.left.min((FRAMES - at) as i64) as usize;
                    // SAFETY: `Song::set_sound` keeps the samples valid.
                    unsafe { clips::add(&n.clips, state.leaving.as_ref(), out, at, span.project, count) };
                    at += count;
                }
                if let Some(l) = &mut state.leaving {
                    l.pass();
                }
                // A muted track is silent before its fader too, like the notes of an instrument.
                self.shut(self.net().closed[*channel].load(Relaxed), &mut state.open, |i, open| {
                    out.channels[0][i] *= open;
                    out.channels[1][i] *= open;
                });
            }
            Kind::Mix(fader) => {
                let fader = fader.as_ref();
                let closed = fader.is_some_and(|f| self.net().closed[f.channel].load(Relaxed));
                let past = state.before.as_ref().filter(|b| q - b.block < FADE).map(|before| Past { before, at: (q - before.block) as i64 * FRAMES as i64 });
                let sum = mix(s, &n.inputs, &state.calls, stream, past);
                let mut sum = match sum {
                    Mixed::Silent => {
                        state.open = if closed { 0.0 } else { 1.0 };
                        out.clear();
                        return self.measure(fader, q, out);
                    }
                    Mixed::Same(frame) => {
                        if fader.is_none_or(|f| f.neutral()) && past.is_none() && !closed && state.open == 1.0 {
                            *out = Frame { channels: frame.channels, silent: false };
                            return self.measure(fader, q, out);
                        }
                        widen(frame)
                    }
                    Mixed::Sum(sum) => sum,
                };
                if let Some(f) = fader {
                    f.apply(s, stream, &mut sum, past);
                }
                self.shut(closed, &mut state.open, |i, open| {
                    sum[0][i] *= open as f64;
                    sum[1][i] *= open as f64;
                });
                for (o, s) in out.channels.iter_mut().zip(&sum) {
                    for i in 0..FRAMES {
                        o[i] = s[i] as f32;
                    }
                }
                out.silent = false;
                self.measure(fader, q, out);
            }
        }
    }

    /// Moves the gain of a mute in 5 ms, and gives it to `f` for each sample unless it stands at 1.
    fn shut(&self, closed: bool, open: &mut f32, mut f: impl FnMut(usize, f32)) {
        if *open == 1.0 && !closed {
            return;
        }
        let step = 1.0 / (0.005 * self.sample_rate as f32);
        for i in 0..FRAMES {
            *open = if closed { (*open - step).max(0.0) } else { (*open + step).min(1.0) };
            f(i, *open);
        }
    }

    fn measure(&self, fader: Option<&Fader>, q: u32, out: &Frame) {
        let Some(f) = fader else { return };
        let choice = self.look.choice.load(Relaxed);
        if choice & 0xffff == f.channel as u32 + 1 {
            let at = (q % KEPT) as usize;
            let slots = &self.look.samples[at * 2 * FRAMES..];
            for (slot, v) in slots.iter().zip(out.channels.iter().flatten()) {
                slot.store(if out.silent { 0 } else { v.to_bits() }, Relaxed);
            }
            self.look.counts[at].store(choice >> 16, Release);
        }
        let Some(slots) = self.net().meter_slot(q, f.channel) else { return };
        for (slot, samples) in slots.iter().zip(&out.channels) {
            let peak = if out.silent { 0.0 } else { peak(samples) };
            slot.store(peak.to_bits(), Relaxed);
        }
    }

    fn plugin<P: Platform>(&self, platform: &mut P, s: &Session, index: usize, state: &mut State, stream: i64) -> Result<(), i32> {
        let State { plugin, calls, outputs, started, wraps, asleep, .. } = state;
        let Some(i) = plugin else { return Ok(()) };
        let quiet = calls.iter().all(|(_, f)| unsafe { &**f }.silent);
        let net = self.net();
        // Notes that an edit has ended belong to no track.
        let muted = |t: usize| net.muted.get(t).is_some_and(|m| m.load(Relaxed));
        // SAFETY: the pointers are those of this block, which nothing else borrows.
        let hush = |from: usize, to: usize| outputs.iter().for_each(|o| unsafe { &mut *o.1 }.channels.iter_mut().for_each(|c| c[from..to].fill(0.0)));
        let mut rendered = false;
        let mut at = 0;
        while at < FRAMES as i64 {
            let span = s.at(stream + at);
            let end = span.project + span.left.min(FRAMES as i64 - at);
            let live = stream + at >= 0;
            let mut discontinuity = false;
            if live && !*started {
                (*started, discontinuity) = (true, true);
                i.player.start(&i.score, span.project, &muted);
                i.lanes.iter_mut().for_each(|l| l.1 = f64::NAN);
            }
            if span.wraps != *wraps {
                (*wraps, discontinuity) = (span.wraps, true);
                i.player.wrap(&i.score, span.project);
            }
            i.events.clear();
            i.points.clear();
            i.text.clear();
            let mut to = end;
            if live {
                if !i.score.is_empty() {
                    to = i.player.events(&i.score, span.project, end, &muted, &mut i.events, &mut i.text);
                }
                for (lane, last) in &mut i.lanes {
                    lane.points(&net.time, span.project, to, last, &mut i.points);
                }
                // The lanes are in ID order, so equal offsets stay in that order.
                if i.lanes.len() > 1 {
                    i.points.sort_unstable_by_key(|p| (p.sample_offset, p.parameter_id));
                }
            }
            let frames = (to - span.project) as usize;
            if *asleep && quiet && i.events.is_empty() && i.points.is_empty() {
                if rendered {
                    hush(at as usize, at as usize + frames);
                }
            } else {
                if !rendered {
                    // Parts of the block that were skipped so far are silent.
                    hush(0, at as usize);
                    rendered = true;
                }
                let context = self.context(s, &span, stream + at, discontinuity);
                let call = Call { frames: frames as u32, offset: at as u32, inputs: calls, outputs, events: &i.events, params: &i.points, text: &i.text, context: &context };
                *asleep = platform.process(index, &call)?;
            }
            at += frames as i64;
        }
        for (_, out) in outputs.iter() {
            // SAFETY: as above.
            let out = unsafe { &mut **out };
            if rendered {
                out.silent = false;
            } else {
                out.clear();
            }
        }
        Ok(())
    }

    /// One block of an instance that was replaced.
    fn ring<P: Platform>(&self, platform: &mut P, s: &Session, r: &mut Ringing, stream: i64) -> Result<(), i32> {
        let net = self.net();
        let muted = |t: usize| net.muted.get(t).is_some_and(|m| m.load(Relaxed));
        let (end, i) = (r.at + FRAMES as i64, &mut r.instrument);
        r.silence.silent = true;
        r.voice.clear();
        r.voice.turn(null(), r.at);
        // SAFETY: as in `block`.
        unsafe { r.voice.add(0, r.at, FRAMES) };
        r.voice.pass();
        let mut at = 0;
        let mut asleep = false;
        while at < FRAMES as i64 {
            let from = r.at + at;
            i.events.clear();
            i.points.clear();
            i.text.clear();
            let to = if i.score.is_empty() { end } else { i.player.events(&i.score, from, end, &muted, &mut i.events, &mut i.text) };
            for (lane, last) in &mut i.lanes {
                lane.points(&net.time, from, to, last, &mut i.points);
            }
            if i.lanes.len() > 1 {
                i.points.sort_unstable_by_key(|p| (p.sample_offset, p.parameter_id));
            }
            let context = self.context(s, &Span { project: from, left: i64::MAX, wraps: 0 }, stream + at, false);
            let call = Call { frames: (to - from) as u32, offset: at as u32, inputs: &r.inputs, outputs: &r.outputs, events: &i.events, params: &i.points, text: &i.text, context: &context };
            asleep = platform.process(r.plugin, &call)?;
            at += to - from;
        }
        r.at = end;
        if asleep && i.player.is_idle() {
            // This block is the last one.
            r.left = r.left.min(-1);
        }
        Ok(())
    }

    fn context(&self, s: &Session, span: &Span, stream: i64, discontinuity: bool) -> Context {
        const CONTINUOUS: u32 = 1;
        const MUSICAL: u32 = 1 << 1;
        const BAR: u32 = 1 << 2;
        const TEMPO: u32 = 1 << 3;
        const SIGNATURE: u32 = 1 << 4;
        const CYCLE: u32 = 1 << 5;
        let time = &self.net().time;
        let m = time.musical(span.project);
        let cycle = s.cycle.map(|(a, b)| (time.musical(a).beat, time.musical(b).beat));
        Context {
            size: 192,
            valid_flags: CONTINUOUS | MUSICAL | BAR | TEMPO | SIGNATURE | if cycle.is_some() { CYCLE } else { 0 },
            state_flags: 1 | (cycle.is_some() as u64) << 2 | (discontinuity as u64) << 4,
            project_sample: span.project,
            continuous_sample: s.continuous + stream,
            beat_position: m.beat,
            bar_start_beat: m.bar_beat,
            tempo_bpm: m.bpm,
            cycle_start_beat: cycle.map_or(0.0, |c| c.0),
            cycle_end_beat: cycle.map_or(0.0, |c| c.1),
            time_sig_num: m.numerator,
            time_sig_den: m.denominator,
            system_time_ns: 0,
            smpte_offset_subframes: 0,
            frame_rate_num: 0,
            frame_rate_den: 0,
            frame_rate_flags: 0,
            samples_to_next_clock: 0,
            input_presentation_latency_samples: 0,
            output_presentation_latency_samples: 0,
            transport_epoch: s.epoch.wrapping_add(span.wraps),
            chord_key_pitch_class: 0,
            chord_bass_pitch_class: 0,
            chord_interval_mask: 0,
            scale_root_pitch_class: 0,
            reserved0: 0,
            scale_pitch_class_mask: 0,
            channel_context_revision: 0,
            reserved: [0; 56],
        }
    }
}

type Sum = [[f64; FRAMES]; 2];

enum Mixed<'a> {
    Silent,
    /// A single input at unity gain, which must pass unchanged.
    Same(&'a Frame),
    Sum(Sum),
}

fn widen(frame: &Frame) -> Sum {
    let mut out = [[0.0; FRAMES]; 2];
    for (o, x) in out.iter_mut().zip(&frame.channels) {
        for i in 0..FRAMES {
            o[i] = x[i] as f64;
        }
    }
    out
}

fn gains(s: &Session, stream: i64, curve: &Curve, f: impl Fn(f64) -> f64) -> [f64; FRAMES] {
    let mut out = [0.0; FRAMES];
    s.each(stream, |i, p| out[i] = f(curve.eval(p)));
    out
}

/// Adds in f64, in the order of the inputs.
fn mix<'a>(s: &Session, inputs: &[Input], frames: &[(u32, *const Frame)], stream: i64, past: Option<Past>) -> Mixed<'a> {
    // SAFETY: the frames stay valid and unchanged while the caller computes this block.
    let mut sounding = inputs.iter().zip(frames).enumerate().map(|(k, (i, f))| (i, unsafe { &*f.1 }, k)).filter(|(_, f, _)| !f.silent);
    let Some(first) = sounding.next() else { return Mixed::Silent };
    let mut rest = sounding.peekable();
    if rest.peek().is_none() && past.is_none() && matches!(first.0.gain, Gain::Constant(g) if g == 1.0) {
        return Mixed::Same(first.1);
    }
    let mut sum = [[0.0; FRAMES]; 2];
    for (input, frame, k) in core::iter::once(first).chain(rest) {
        let mut g = input.gain.over(s, stream);
        if let Some((past, old)) = past.and_then(|p| Some((p, p.before.gains[k].as_ref()?))) {
            past.blend(s, stream, &mut g, |p| old.at(p));
        }
        for (o, x) in sum.iter_mut().zip(&frame.channels) {
            for i in 0..FRAMES {
                o[i] += x[i] as f64 * g[i];
            }
        }
    }
    Mixed::Sum(sum)
}

impl Gain {
    fn over(&self, s: &Session, stream: i64) -> [f64; FRAMES] {
        match self {
            Self::Constant(g) => [*g; FRAMES],
            Self::Curve(c) => gains(s, stream, c, from_db),
        }
    }
    fn at(&self, p: i64) -> f64 {
        match self {
            Self::Constant(g) => *g,
            Self::Curve(c) => from_db(c.eval(p)),
        }
    }
}

impl Fader {
    fn neutral(&self) -> bool {
        matches!(self.gain, Gain::Constant(g) if g == 1.0) && self.width.constant() == Some(1.0) && self.balance.constant() == Some(0.0)
    }

    /// Gain, width, then balance (spec §46.1, §4).
    fn apply(&self, s: &Session, stream: i64, sum: &mut Sum, past: Option<Past>) {
        let [l, r] = sum;
        let past = past.and_then(|p| Some((p, p.before.fader.as_ref()?)));
        if self.width.constant() != Some(1.0) || past.is_some() {
            let mut w = gains(s, stream, &self.width, |w| w.clamp(0.0, 2.0));
            if let Some((past, old)) = past {
                past.blend(s, stream, &mut w, |p| old.width.eval(p).clamp(0.0, 2.0));
            }
            for i in 0..FRAMES {
                let (m, d) = ((l[i] + r[i]) * 0.5, (l[i] - r[i]) * 0.5 * w[i]);
                (l[i], r[i]) = (m + d, m - d);
            }
        }
        if self.balance.constant() != Some(0.0) || past.is_some() {
            let mut b = gains(s, stream, &self.balance, |b| b.clamp(-1.0, 1.0));
            if let Some((past, old)) = past {
                past.blend(s, stream, &mut b, |p| old.balance.eval(p).clamp(-1.0, 1.0));
            }
            for i in 0..FRAMES {
                l[i] *= 1.0 - b[i].max(0.0);
                r[i] *= 1.0 + b[i].min(0.0);
            }
        }
        if past.is_none() && matches!(self.gain, Gain::Constant(g) if g == 1.0) {
            return;
        }
        let mut g = self.gain.over(s, stream);
        if let Some((past, old)) = past {
            past.blend(s, stream, &mut g, |p| old.gain.at(p));
        }
        for i in 0..FRAMES {
            l[i] *= g[i];
            r[i] *= g[i];
        }
    }
}

fn peak(x: &[f32; FRAMES]) -> f32 {
    let mut lanes = [0.0f32; 4];
    for c in x.chunks_exact(4) {
        for (m, v) in lanes.iter_mut().zip(c) {
            let v = v.abs();
            *m = if v > *m { v } else { *m };
        }
    }
    lanes.into_iter().fold(0.0, f32::max)
}

/// Finite and within the range that no working plugin leaves.
fn valid(f: &Frame) -> bool {
    f.silent || f.channels.iter().all(|c| c.iter().fold(true, |ok, x| ok & (x.abs() <= LIMIT)))
}
