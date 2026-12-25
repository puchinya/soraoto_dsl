//! Runs a prepared song: dataflow scheduling over worker threads, mixing, transport and the output ring.
use crate::{
    curve::{Curve, Lane},
    graph::{from_db, Error, Fader, Gain, Graph, Input, Kind},
    notes::{Player, Score},
    plan::Plan,
    time::TimeMap,
};
use alloc::{boxed::Box, vec::Vec};
use core::{
    cell::UnsafeCell,
    sync::atomic::{AtomicBool, AtomicU32, Ordering::*},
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
/// Shortest loop, in samples.
pub const MIN_LOOP: i64 = 1024;
const LIMIT: f32 = 64.0;

/// One block of stereo audio.
#[repr(C, align(64))]
pub struct Frame {
    pub channels: [[f32; FRAMES]; 2],
    pub silent: bool,
}

impl Frame {
    const ZERO: Self = Self { channels: [[0.0; FRAMES]; 2], silent: true };

    fn clear(&mut self) {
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
    pub output: (u32, *mut Frame),
    pub events: &'a [Event],
    pub params: &'a [Point],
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
    output_bus: u32,
}

/// Belongs to the worker that holds `Node::busy`.
struct State {
    delays: Vec<Option<Delay>>,
    plugin: Option<Instrument>,
    /// Buffers of the current call, by input.
    calls: Vec<(u32, *const Frame)>,
    started: bool,
    wraps: u32,
    asleep: bool,
    /// Gain of the mute, which moves in 5 ms.
    open: f32,
}
// SAFETY: the pointers in `calls` are only used during the block that wrote them.
unsafe impl Send for State {}

#[repr(align(64))]
struct Node {
    done: AtomicU32,
    busy: AtomicBool,
    dead: AtomicBool,
    kind: Kind,
    inputs: Vec<Input>,
    consumers: Vec<usize>,
    latency: i64,
    rank: u32,
    state: Guarded<State>,
    /// Slot `q % DEPTH` is written while computing block `q` and read by consumers until all have finished `q`.
    out: Box<[Guarded<Frame>]>,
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

pub struct Engine {
    time: TimeMap,
    nodes: Vec<Node>,
    master: usize,
    latency: i64,
    length: i64,
    sample_rate: f64,
    isolated: Vec<bool>,
    /// Channel owned by each track, and the state the mixer asked for.
    tracks: Vec<Option<usize>>,
    muted: Vec<AtomicBool>,
    closed: Vec<AtomicBool>,

    session: Guarded<Session>,
    sink: Guarded<Sink>,
    /// Slot `(q - discard) % RING` is written with the master's block `q` and read by the sink before `read` passes it.
    ring: Box<[Guarded<Frame>]>,
    meters: Box<[AtomicU32]>,

    epoch: AtomicU32,
    mode: AtomicU32,
    workers: AtomicU32,
    parked: AtomicU32,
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
}

impl Song {
    pub fn new(plan: Plan, sample_rate: f64) -> Result<Self, Error> {
        let time = TimeMap::new(sample_rate, &plan.tempo, &plan.meter).ok_or(Error::Plan("tempo or meter"))?;
        let instruments = plan.plugins.iter().enumerate().map(|(i, p)| {
            let score = Score::new(&plan, i, &time);
            let mut lanes: Vec<_> = p.params.iter().map(|p| (Lane::new(p, &time), f64::NAN)).collect();
            lanes.sort_by_key(|(l, _)| l.id);
            let points = lanes.iter().map(|(l, _)| l.capacity(FRAMES as i64)).sum();
            Instrument { player: Player::new(&score), events: Vec::with_capacity(score.capacity()), points: Vec::with_capacity(points), score, lanes, output_bus: p.output_bus }
        });
        Ok(Self { instruments: instruments.collect(), plan, time, sample_rate })
    }

    pub fn plugins(&self) -> usize {
        self.instruments.len()
    }
    /// Most events and parameter points in one call of a plugin.
    pub fn capacity(&self, plugin: usize) -> (usize, usize) {
        let i = &self.instruments[plugin];
        (i.events.capacity(), i.points.capacity())
    }
}

impl Engine {
    /// `plugins` describes the instances the platform created, in plan order. `workers` is the most threads that may run.
    pub fn new(song: Song, plugins: &[PluginInfo], workers: usize) -> Result<Self, Error> {
        let Song { plan, time, sample_rate, instruments } = song;
        let latencies: Vec<u32> = plugins.iter().map(|p| p.latency).collect();
        let graph = Graph::new(&plan, &latencies, &time)?;
        let mut instruments: Vec<_> = instruments.into_iter().map(Some).collect();
        let nodes = graph.nodes.into_iter().map(|n| {
            let plugin = match &n.kind {
                Kind::Plugin { plugin, .. } => instruments[*plugin].take(),
                Kind::Mix(_) => None,
            };
            let state = State {
                delays: n.inputs.iter().map(|i| (i.delay > 0).then(|| Delay::new(i.delay))).collect(),
                plugin,
                calls: Vec::with_capacity(n.inputs.len()),
                started: false,
                wraps: 0,
                asleep: false,
                open: 1.0,
            };
            Node {
                done: AtomicU32::new(0),
                busy: AtomicBool::new(false),
                dead: AtomicBool::new(false),
                kind: n.kind,
                inputs: n.inputs,
                consumers: n.consumers,
                latency: n.latency as i64,
                rank: n.rank,
                state: Guarded::new(state),
                out: all(DEPTH as usize, || Guarded::new(Frame::ZERO)),
            }
        });
        Ok(Self {
            nodes: nodes.collect(),
            master: graph.master,
            latency: graph.latency as i64,
            length: time.sample(plan.length),
            time,
            sample_rate,
            isolated: plugins.iter().map(|p| p.isolated).collect(),
            tracks: plan.tracks.iter().map(|t| t.channel).collect(),
            muted: plan.tracks.iter().map(|_| AtomicBool::new(false)).collect(),
            closed: plan.channels.iter().map(|_| AtomicBool::new(false)).collect(),
            session: Guarded::new(Session { origin: 0, cycle: None, discard: 0, total: 0, epoch: 0, continuous: 0, fade_in: false }),
            sink: Guarded::new(Sink { serial: 0, gain: 0.0 }),
            ring: all(RING as usize, || Guarded::new(Frame::ZERO)),
            meters: all(METERS as usize * plan.channels.len() * 2, || AtomicU32::new(0)),
            epoch: AtomicU32::new(0),
            mode: AtomicU32::new(PARK),
            workers: AtomicU32::new(0),
            parked: AtomicU32::new(0),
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

    pub fn length(&self) -> i64 {
        self.length
    }
    pub fn latency(&self) -> i64 {
        self.latency
    }
    pub fn sample(&self, beat: f64) -> i64 {
        self.time.sample(beat)
    }
    pub fn beat(&self, sample: i64) -> f64 {
        self.time.musical(sample).beat
    }

    // Transport. To move: `fade_out`, wait for `faded`, `park`, wait for `parked`, `start`.

    /// Starts at project sample `at` and plays `blocks` audible blocks. Every worker must be parked,
    /// and the sink faded out or not running.
    pub fn start<P: Platform>(&self, platform: &mut P, at: i64, cycle: Option<(i64, i64)>, blocks: u32) -> Result<(), Error> {
        if cycle.is_some_and(|(a, b)| b - a < MIN_LOOP || a < 0) {
            return Err(Error::Loop);
        }
        assert!(self.parked() && self.faded.load(Acquire));
        // Renders two seconds ahead of `at` for the state of reverbs, delays and filters, then the latency.
        // Rounded so that `at` is the first sample of a block.
        let block = FRAMES as i64;
        let ahead = at.clamp(0, (2.0 * self.sample_rate) as i64) + self.latency;
        let discard = (ahead + block - 1).div_euclid(block);
        // SAFETY: nobody else is running, as asserted above.
        let session = unsafe { &mut *self.session.0.get() };
        let rendered = self.nodes[self.master].done.load(Acquire) as i64 * block;
        *session = Session {
            origin: at + self.latency - discard * block,
            cycle: cycle.filter(|c| at < c.1),
            discard: discard as u32,
            total: (discard as u32).saturating_add(blocks),
            epoch: session.epoch.wrapping_add((session.continuous + rendered > 0) as u32),
            continuous: session.continuous + rendered,
            fade_in: at != 0,
        };
        for n in &self.nodes {
            // SAFETY: as above.
            let s = unsafe { &mut *n.state.0.get() };
            s.delays.iter_mut().flatten().for_each(Delay::reset);
            (s.started, s.wraps, s.asleep) = (false, 0, false);
            if let Kind::Mix(Some(f)) = &n.kind {
                s.open = if self.closed[f.channel].load(Relaxed) { 0.0 } else { 1.0 };
            }
            if let Kind::Plugin { plugin, .. } = n.kind {
                if rendered > 0 && !n.dead.load(Relaxed) {
                    platform.reset(plugin);
                }
            }
            n.done.store(0, Relaxed);
        }
        self.meters.iter().for_each(|m| m.store(0, Relaxed));
        self.read.store(0, Relaxed);
        self.serial.fetch_add(1, Release);
        self.fading.store(false, Relaxed);
        self.faded.store(false, Release);
        self.set_mode(platform, RUN);
        Ok(())
    }

    fn set_mode<P: Platform>(&self, platform: &mut P, mode: u32) {
        self.mode.store(mode, SeqCst);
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
    /// True when `start` was never called or every worker has stopped working.
    pub fn parked(&self) -> bool {
        self.mode.load(SeqCst) != RUN && self.parked.load(SeqCst) == self.workers.load(SeqCst)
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
        for (i, owned) in self.tracks.iter().enumerate() {
            self.muted[i].store(!audible(i), Relaxed);
            if let Some(c) = owned {
                self.closed[*c].store(!audible(i), Relaxed);
            }
        }
    }

    pub fn status(&self) -> Status {
        // SAFETY: only `start` writes, and it runs on the thread that calls this.
        let s = unsafe { *self.session.0.get() };
        let read = self.read.load(Acquire);
        let stream = (s.discard + read) as i64 * FRAMES as i64 - self.latency;
        Status {
            position: s.at(stream).project,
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
        for m in (heard.saturating_sub(blocks.min(RING))..heard).filter_map(|b| self.meter_slot(b, channel)) {
            peak.iter_mut().zip(m).for_each(|(p, m)| *p = p.max(f32::from_bits(m.load(Relaxed))));
        }
        peak
    }

    fn meter_slot(&self, block: u32, channel: usize) -> Option<&[AtomicU32]> {
        let at = ((block % METERS) as usize * self.closed.len() + channel) * 2;
        self.meters.get(at..at + 2)
    }

    // Output.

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
        // The first blocks take the longest, so the sound starts when some more lie ready.
        let ahead = if read == 0 { PREFILL.min(self.lead.load(Relaxed)).min(s.total.saturating_sub(s.discard)).max(1) } else { 1 };
        let ready = self.nodes[self.master].done.load(Acquire) >= s.discard + read + ahead;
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
            match self.mode.load(SeqCst) {
                STOP => break,
                PARK => {
                    self.parked.fetch_add(1, SeqCst);
                    let mut seen = seen;
                    while self.mode.load(SeqCst) == PARK {
                        self.sleep(platform, seen);
                        seen = self.epoch.load(SeqCst);
                    }
                    self.parked.fetch_sub(1, SeqCst);
                }
                _ => match self.pick() {
                    Some(n) => self.run(platform, worker, n),
                    None => self.sleep(platform, seen),
                },
            }
        }
        self.workers.fetch_sub(1, SeqCst);
    }

    /// After `work` was left by a trap. Returns whether the thread may call `work` again.
    pub fn recover<P: Platform>(&self, platform: &mut P, worker: usize) -> bool {
        let node = self.current[worker].swap(0, AcqRel);
        let plugin = (node as usize).checked_sub(1).and_then(|n| match self.nodes[n].kind {
            Kind::Plugin { plugin, .. } => Some((n, plugin)),
            _ => None,
        });
        let again = match plugin {
            Some((n, p)) if self.isolated[p] => {
                self.fault(p);
                self.nodes[n].dead.store(true, Release);
                self.nodes[n].busy.store(false, Release);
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
        // Last: until here `parked` must not report that this worker is done.
        self.workers.fetch_sub(1, SeqCst);
        again
    }

    fn fault(&self, plugin: usize) {
        self.faults.fetch_add(1, Relaxed);
        self.faulty.store(plugin as u32 + 1, Relaxed);
    }

    fn ready(&self, s: &Session, n: &Node, q: u32) -> bool {
        let ahead = s.discard.saturating_add(self.read.load(Acquire)).saturating_add(self.lead.load(Relaxed));
        q < s.total.min(ahead)
            && n.inputs.iter().all(|i| self.nodes[i.node].done.load(Acquire) > q)
            && n.consumers.iter().all(|c| self.nodes[*c].done.load(Acquire) + DEPTH > q)
    }

    /// The node with the earliest block, or the most work after it. Marks it busy.
    fn pick(&self) -> Option<usize> {
        // SAFETY: `start` waits until this worker is parked.
        let s = unsafe { &*self.session.0.get() };
        loop {
            let mut best: Option<(u32, u32, usize)> = None;
            for (i, n) in self.nodes.iter().enumerate() {
                let q = n.done.load(Acquire);
                let key = (q, u32::MAX - n.rank, i);
                if best.is_none_or(|b| key < b) && !n.busy.load(Relaxed) && self.ready(s, n, q) {
                    best = Some(key);
                }
            }
            let (.., i) = best?;
            let n = &self.nodes[i];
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
        let n = &self.nodes[index];
        self.current[worker].store(index as u32 + 1, Release);
        for _ in 0..BATCH {
            let q = n.done.load(Relaxed);
            if !self.ready(s, n, q) || self.mode.load(Relaxed) != RUN {
                break;
            }
            // SAFETY: this worker holds `busy`. No consumer reads the slot: all have finished block `q - DEPTH`.
            let (state, out) = unsafe { (&mut *n.state.0.get(), &mut *n.out[(q % DEPTH) as usize].0.get()) };
            self.block(platform, s, n, state, q, out);
            if index == self.master && q >= s.discard {
                // SAFETY: `ready` keeps `q` within RING blocks of what the sink has read.
                let slot = unsafe { &mut *self.ring[((q - s.discard) % RING) as usize].0.get() };
                slot.channels = out.channels;
            }
            n.done.store(q + 1, Release);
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
            let frame = unsafe { &*self.nodes[input.node].out[(q % DEPTH) as usize].0.get() };
            let frame = state.delays[i].as_mut().map_or(frame, |d| d.run(frame));
            state.calls.push((0, frame));
        }
        match &n.kind {
            Kind::Plugin { plugin, buses } => {
                state.calls.iter_mut().zip(buses).for_each(|(c, b)| c.0 = *b);
                if n.dead.load(Relaxed) {
                    return out.clear();
                }
                match self.plugin(platform, s, *plugin, state, stream, out) {
                    Ok(()) if valid(out) => {}
                    _ => {
                        self.fault(*plugin);
                        out.silent = false;
                        out.clear();
                        platform.reset(*plugin);
                    }
                }
            }
            Kind::Mix(fader) => {
                let fader = fader.as_ref();
                let closed = fader.is_some_and(|f| self.closed[f.channel].load(Relaxed));
                let sum = mix(s, &n.inputs, &state.calls, stream);
                let mut sum = match sum {
                    Mixed::Silent => {
                        state.open = if closed { 0.0 } else { 1.0 };
                        out.clear();
                        return self.measure(fader, q, out);
                    }
                    Mixed::Same(frame) => {
                        if fader.is_none_or(|f| f.neutral()) && !closed && state.open == 1.0 {
                            *out = Frame { channels: frame.channels, silent: false };
                            return self.measure(fader, q, out);
                        }
                        widen(frame)
                    }
                    Mixed::Sum(sum) => sum,
                };
                if let Some(f) = fader {
                    f.apply(s, stream, &mut sum);
                }
                let target = if closed { 0.0 } else { 1.0 };
                if state.open != target || closed {
                    let step = 1.0 / (0.005 * self.sample_rate as f32);
                    for i in 0..FRAMES {
                        state.open = if closed { (state.open - step).max(0.0) } else { (state.open + step).min(1.0) };
                        sum[0][i] *= state.open as f64;
                        sum[1][i] *= state.open as f64;
                    }
                }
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

    fn measure(&self, fader: Option<&Fader>, q: u32, out: &Frame) {
        let Some(slots) = fader.and_then(|f| self.meter_slot(q, f.channel)) else { return };
        for (slot, samples) in slots.iter().zip(&out.channels) {
            let peak = if out.silent { 0.0 } else { peak(samples) };
            slot.store(peak.to_bits(), Relaxed);
        }
    }

    fn plugin<P: Platform>(&self, platform: &mut P, s: &Session, index: usize, state: &mut State, stream: i64, out: &mut Frame) -> Result<(), i32> {
        let State { plugin, calls, started, wraps, asleep, .. } = state;
        let Some(i) = plugin else { return Ok(()) };
        let quiet = calls.iter().all(|(_, f)| unsafe { &**f }.silent);
        let muted = |t: usize| self.muted[t].load(Relaxed);
        let bus = out as *mut Frame;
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
            let mut to = end;
            if live {
                if !i.score.is_empty() {
                    to = i.player.events(&i.score, span.project, end, &muted, &mut i.events);
                }
                for (lane, last) in &mut i.lanes {
                    lane.points(&self.time, span.project, to, last, &mut i.points);
                }
                // The lanes are in ID order, so equal offsets stay in that order.
                if i.lanes.len() > 1 {
                    i.points.sort_unstable_by_key(|p| (p.sample_offset, p.parameter_id));
                }
            }
            let frames = (to - span.project) as usize;
            if *asleep && quiet && i.events.is_empty() && i.points.is_empty() {
                if rendered {
                    // SAFETY: `bus` points to `out`, which nothing else borrows.
                    unsafe { &mut *bus }.channels.iter_mut().for_each(|c| c[at as usize..at as usize + frames].fill(0.0));
                }
            } else {
                if !rendered {
                    // Parts of the block that were skipped so far are silent.
                    // SAFETY: as above.
                    unsafe { &mut *bus }.channels.iter_mut().for_each(|c| c[..at as usize].fill(0.0));
                    rendered = true;
                }
                let context = self.context(s, &span, stream + at, discontinuity);
                let call = Call { frames: frames as u32, offset: at as u32, inputs: calls, output: (i.output_bus, bus), events: &i.events, params: &i.points, context: &context };
                *asleep = platform.process(index, &call)?;
            }
            at += frames as i64;
        }
        if rendered {
            out.silent = false;
        } else {
            out.clear();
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
        let m = self.time.musical(span.project);
        let cycle = s.cycle.map(|(a, b)| (self.time.musical(a).beat, self.time.musical(b).beat));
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
fn mix<'a>(s: &Session, inputs: &[Input], frames: &[(u32, *const Frame)], stream: i64) -> Mixed<'a> {
    // SAFETY: the frames stay valid and unchanged while the caller computes this block.
    let mut sounding = inputs.iter().zip(frames).map(|(i, f)| (i, unsafe { &*f.1 })).filter(|(_, f)| !f.silent);
    let Some(first) = sounding.next() else { return Mixed::Silent };
    let mut rest = sounding.peekable();
    if rest.peek().is_none() && matches!(first.0.gain, Gain::Constant(g) if g == 1.0) {
        return Mixed::Same(first.1);
    }
    let mut sum = [[0.0; FRAMES]; 2];
    for (input, frame) in core::iter::once(first).chain(rest) {
        let g = match &input.gain {
            Gain::Constant(g) => [*g; FRAMES],
            Gain::Curve(c) => gains(s, stream, c, from_db),
        };
        for (o, x) in sum.iter_mut().zip(&frame.channels) {
            for i in 0..FRAMES {
                o[i] += x[i] as f64 * g[i];
            }
        }
    }
    Mixed::Sum(sum)
}

impl Fader {
    fn neutral(&self) -> bool {
        matches!(self.gain, Gain::Constant(g) if g == 1.0) && self.width.constant() == Some(1.0) && self.balance.constant() == Some(0.0)
    }

    /// Gain, width, then balance (spec §46.1, §4).
    fn apply(&self, s: &Session, stream: i64, sum: &mut Sum) {
        let [l, r] = sum;
        if self.width.constant() != Some(1.0) {
            let w = gains(s, stream, &self.width, |w| w.clamp(0.0, 2.0));
            for i in 0..FRAMES {
                let (m, d) = ((l[i] + r[i]) * 0.5, (l[i] - r[i]) * 0.5 * w[i]);
                (l[i], r[i]) = (m + d, m - d);
            }
        }
        if self.balance.constant() != Some(0.0) {
            let b = gains(s, stream, &self.balance, |b| b.clamp(-1.0, 1.0));
            for i in 0..FRAMES {
                l[i] *= 1.0 - b[i].max(0.0);
                r[i] *= 1.0 + b[i].min(0.0);
            }
        }
        let g = match &self.gain {
            Gain::Constant(g) if *g == 1.0 => return,
            Gain::Constant(g) => [*g; FRAMES],
            Gain::Curve(c) => gains(s, stream, c, from_db),
        };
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
