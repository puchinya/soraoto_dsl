//! Runs whole songs on native threads. This `Platform` has no shared code with the WebAssembly one.
use soraoto_engine_core::{
    clips::Sound,
    engine::{Call, Engine, Platform, PluginInfo, Song as Prepared, FRAMES},
    graph::Error,
    plan::*,
    time::{Shape, Tempo},
};
use std::{ alloc::{GlobalAlloc, Layout, System}, cell::Cell,
    sync::{
        atomic::{AtomicU32, Ordering::SeqCst},
        Arc, Condvar, Mutex,
    },
    time::Duration,
};

const RATE: f64 = 48_000.0;

/// A plugin processes frames one at a time, so that its output cannot depend on the block division.
trait Processor: Send {
    fn event(&mut self, _kind: u16, _id: u64, _pitch: f64, _velocity: f32) {}
    fn param(&mut self, _value: f64) {}
    fn frame(&mut self, input: [[f32; 2]; 2]) -> [f32; 2];
    /// The same frame of the second output.
    fn other(&mut self) -> [f32; 2] {
        [0.0; 2]
    }
    fn reset(&mut self);
    fn latency(&self) -> u32 {
        0
    }
    fn quiet(&self) -> bool {
        false
    }
}

/// Decaying sines. The parameter is a sustain pedal.
#[derive(Default)]
struct Synth {
    voices: Vec<(u64, f64, f64, f64, bool)>,
    pedal: f64,
}
impl Processor for Synth {
    fn event(&mut self, kind: u16, id: u64, pitch: f64, velocity: f32) {
        match kind {
            1 => self.voices.push((id, 440.0 * 2f64.powf((pitch - 69.0) / 12.0) / RATE, 0.0, velocity as f64 * 0.2, true)),
            2 => self.voices.iter_mut().find(|v| v.0 == id && v.4).expect("the note is sounding").4 = false,
            _ => {}
        }
    }
    fn param(&mut self, value: f64) {
        self.pedal = value;
    }
    fn frame(&mut self, _: [[f32; 2]; 2]) -> [f32; 2] {
        let mut sum = 0.0;
        for v in &mut self.voices {
            sum += (v.2 * std::f64::consts::TAU).sin() * v.3;
            v.2 = (v.2 + v.1).fract();
            v.3 *= if v.4 || self.pedal >= 0.5 { 0.99995 } else { 0.998 };
        }
        self.voices.retain(|v| v.3 > 1e-6);
        [sum as f32, (sum * 0.7) as f32]
    }
    fn reset(&mut self) {
        self.voices.clear();
    }
    fn quiet(&self) -> bool {
        self.voices.is_empty()
    }
}

/// Feedback delay with the declared latency in front of it.
struct Echo {
    latency: usize,
    line: Vec<[f32; 2]>,
    at: usize,
    feedback: f32,
}
impl Echo {
    fn new(latency: usize, length: usize, feedback: f32) -> Box<dyn Processor> {
        Box::new(Self { latency, line: vec![[0.0; 2]; latency + length], at: 0, feedback })
    }
}
impl Processor for Echo {
    fn frame(&mut self, [x, _]: [[f32; 2]; 2]) -> [f32; 2] {
        let n = self.line.len();
        let (dry, wet) = (self.line[(self.at + n - self.latency) % n], self.line[self.at]);
        self.line[self.at] = [x[0], x[1]];
        let out = if self.latency == 0 { x } else { dry };
        self.at = (self.at + 1) % n;
        [out[0] + wet[0] * self.feedback, out[1] + wet[1] * self.feedback]
    }
    fn reset(&mut self) {
        self.line.fill([0.0; 2]);
    }
    fn latency(&self) -> u32 {
        self.latency as u32
    }
}

/// Emits a ramp of the frames since the reset: 1, 2, 3 … scaled down.
struct Counter(u32);
impl Processor for Counter {
    fn frame(&mut self, _: [[f32; 2]; 2]) -> [f32; 2] {
        self.0 += 1;
        [self.0 as f32 / 1e6, -(self.0 as f32) / 1e6]
    }
    fn reset(&mut self) {
        self.0 = 0;
    }
}

/// The sound of another one on the second output, and silence on the main one.
struct Aside(Synth, [f32; 2]);
impl Processor for Aside {
    fn event(&mut self, kind: u16, id: u64, pitch: f64, velocity: f32) {
        self.0.event(kind, id, pitch, velocity);
    }
    fn frame(&mut self, input: [[f32; 2]; 2]) -> [f32; 2] {
        self.1 = self.0.frame(input);
        [0.0; 2]
    }
    fn other(&mut self) -> [f32; 2] {
        self.1
    }
    fn reset(&mut self) {
        self.0.reset();
    }
    fn quiet(&self) -> bool {
        self.0.quiet()
    }
}

/// `Counter` with twice its frame on both sides of the second output.
struct Twice(Counter);
impl Processor for Twice {
    fn frame(&mut self, input: [[f32; 2]; 2]) -> [f32; 2] {
        self.0.frame(input)
    }
    fn other(&mut self) -> [f32; 2] {
        [self.0 .0 as f32 / 5e5; 2]
    }
    fn reset(&mut self) {
        self.0.reset();
    }
}

/// Main input on the left, sidechain on the right.
struct Compare;
impl Processor for Compare {
    fn frame(&mut self, [a, b]: [[f32; 2]; 2]) -> [f32; 2] {
        [a[0], b[0]]
    }
    fn reset(&mut self) {}
}

/// Turns into NaN after some frames, until it is reset.
struct Bad(u32);
impl Processor for Bad {
    fn frame(&mut self, _: [[f32; 2]; 2]) -> [f32; 2] {
        self.0 += 1;
        [if self.0 > 1000 { f32::NAN } else { 0.1 }; 2]
    }
    fn reset(&mut self) {
        self.0 = 0;
    }
}

thread_local! {
    /// Allocations and releases while the engine computes on this thread. -1 outside of the engine.
    static MEMORY_CALLS: Cell<i64> = const { Cell::new(-1) };
}
struct Counting;
fn count() {
    let _ = MEMORY_CALLS.try_with(|c| if c.get() >= 0 { c.set(c.get() + 1) });
}
// SAFETY: passes every call on.
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        count();
        System.alloc(layout)
    }
    unsafe fn dealloc(&self, p: *mut u8, layout: Layout) {
        count();
        System.dealloc(p, layout)
    }
}
#[global_allocator]
static COUNTING: Counting = Counting;

/// The platform of these tests allocates, which the engine is not blamed for.
fn outside<T>(f: impl FnOnce() -> T) -> T {
    let calls = MEMORY_CALLS.replace(-1);
    let out = f();
    MEMORY_CALLS.set(calls);
    out
}
fn work(engine: &Engine, host: &mut Host, worker: usize) {
    MEMORY_CALLS.set(0);
    engine.work(host, worker);
    assert_eq!(MEMORY_CALLS.replace(-1), 0, "a worker allocated or freed memory");
}

#[derive(Clone)]
struct Host {
    plugins: Arc<Vec<Mutex<Box<dyn Processor>>>>,
    signal: Arc<(Mutex<()>, Condvar)>,
    /// (kind, continuous sample, project sample) of every event.
    log: Arc<Mutex<Vec<(u16, i64, i64)>>>,
}

impl Host {
    fn process_outside(&mut self, plugin: usize, call: &Call) -> Result<bool, i32> {
        // Fails when two threads use one instance.
        let mut p = self.plugins[plugin].try_lock().expect("an instance is used by one worker at a time");
        // SAFETY: the engine keeps the buffers valid during the call.
        let (inputs, out) = unsafe { (call.inputs.iter().map(|(b, f)| (*b, &**f)).collect::<Vec<_>>(), &mut *call.outputs[0].1) };
        assert!(call.frames > 0 && call.offset + call.frames <= FRAMES as u32);
        let (mut events, mut params) = (call.events.iter().peekable(), call.params.iter().peekable());
        for i in 0..call.frames {
            while let Some(q) = params.next_if(|q| q.sample_offset <= i) {
                p.param(q.normalized_value);
            }
            while let Some(e) = events.next_if(|e| e.sample_offset <= i) {
                p.event(e.kind, e.event_id, e.f64_at(24), e.f32_at(32));
                self.log.lock().unwrap().push((e.kind, call.context.continuous_sample + i as i64, call.context.project_sample + i as i64));
            }
            let k = (call.offset + i) as usize;
            let mut x = [[0.0; 2]; 2];
            for (bus, f) in &inputs {
                x[*bus as usize - 1] = [f.channels[0][k], f.channels[1][k]];
            }
            let y = p.frame(x);
            (out.channels[0][k], out.channels[1][k]) = (y[0], y[1]);
            for (bus, frame) in &call.outputs[1..] {
                assert_eq!(*bus, 7);
                let (y, frame) = (p.other(), unsafe { &mut **frame });
                (frame.channels[0][k], frame.channels[1][k]) = (y[0], y[1]);
            }
        }
        assert!(events.next().is_none() && params.next().is_none());
        Ok(p.quiet())
    }
    fn reset_outside(&mut self, plugin: usize) {
        self.plugins[plugin].try_lock().unwrap().reset();
    }
    fn wait_outside(&mut self, epoch: &AtomicU32, seen: u32) {
        let guard = self.signal.0.lock().unwrap();
        if epoch.load(SeqCst) == seen {
            drop(self.signal.1.wait_timeout(guard, Duration::from_secs(5)).unwrap());
        }
    }
    fn wake_outside(&mut self, _: &AtomicU32) {
        drop(self.signal.0.lock().unwrap());
        self.signal.1.notify_all();
    }
}

impl Platform for Host {
    fn process(&mut self, plugin: usize, call: &Call) -> Result<bool, i32> {
        outside(|| self.process_outside(plugin, call))
    }
    fn reset(&mut self, plugin: usize) {
        outside(|| self.reset_outside(plugin))
    }
    fn wait(&mut self, epoch: &AtomicU32, seen: u32) {
        outside(|| self.wait_outside(epoch, seen))
    }
    fn wake(&mut self, epoch: &AtomicU32) {
        outside(|| self.wake_outside(epoch))
    }
}

type Pcm = Vec<[f32; 2]>;

struct Song {
    plan: Plan,
    /// The left and the right side of the files of the clips.
    sounds: Vec<[Vec<f32>; 2]>,
    make: Box<dyn Fn() -> Vec<Box<dyn Processor>>>,
}

fn channel(id: &str, source: Option<usize>, inserts: &[usize]) -> Channel {
    Channel { id: id.into(), source, inserts: inserts.to_vec(), gain: Curve::constant(0.0), balance: Curve::constant(0.0), width: Curve::constant(1.0) }
}
fn edge(id: &str, from: usize, to: usize) -> Edge {
    Edge { id: id.into(), from, output: None, to: Target::Channel(to), pre: false, gain: Curve::constant(0.0) }
}
fn note(beat: f64, length: f64, pitch: f64, velocity: f32) -> Note {
    Note { beat, length, pitch, velocity, channel: 0xffff, articulation: 0, expressions: vec![], lyric: None }
}
fn track(id: &str, instrument: usize, notes: Vec<Note>) -> Track {
    Track { id: id.into(), instrument, channel: None, bend: Curve::constant(0.0), notes }
}
fn steps(keys: &[(f64, f64)]) -> Curve {
    Curve(keys.iter().map(|&(beat, value)| Key { beat, value, shape: Shape::Step }).collect())
}
fn pedal(curves: Vec<Curve>) -> Param {
    Param { id: 5, min: 0.0, max: 1.0, scale: Scale::Linear, curves, lfo: None, from: None, step: false }
}

impl Song {
    /// 120 bpm, so one beat is 24000 samples. Every plugin has input bus 1, sidechain bus 2 and output bus 3.
    fn new(channels: Vec<Channel>, edges: Vec<Edge>, tracks: Vec<Track>, make: impl Fn() -> Vec<Box<dyn Processor>> + 'static) -> Self {
        let plugins = make().iter().map(|_| Plugin { event_bus: 0, input_bus: Some(1), rendered_bus: None, output_bus: 3, outputs: vec![], merge: true, vocal: false, params: vec![] }).collect();
        let tempo = vec![Tempo { beat: 0.0, end_beat: f64::INFINITY, bpm: 120.0, end_bpm: 120.0, shape: Shape::Step }];
        let master = channels.len() - 1;
        Self { plan: Plan { tempo, meter: vec![], length: 8.0, channels, master, edges, plugins, tracks, clips: vec![], taps: vec![] }, sounds: vec![], make: Box::new(make) }
    }

    fn prepared(&self) -> Prepared {
        let mut song = Prepared::new(self.plan.clone(), RATE).unwrap();
        for (i, sides) in self.sounds.iter().enumerate() {
            // SAFETY: the songs of a test outlive its engine.
            unsafe { song.set_sound(i, Sound { channels: [0, 1].map(|c| sides[c].as_ptr()), frames: sides[0].len() as u32 }) };
        }
        song
    }

    fn engine(&self, workers: usize) -> (Engine, Host) {
        let plugins = (self.make)();
        let infos: Vec<_> = plugins.iter().map(|p| PluginInfo { latency: p.latency(), isolated: true }).collect();
        let host = Host { plugins: Arc::new(plugins.into_iter().map(Mutex::new).collect()), signal: Default::default(), log: Default::default() };
        (Engine::new(self.prepared(), &infos, workers).unwrap(), host)
    }

    /// Runs `f` while the workers are running.
    fn run<T>(&self, workers: usize, f: impl FnOnce(&Engine, &mut Host) -> T) -> T {
        let (engine, mut host) = self.engine(workers);
        std::thread::scope(|scope| {
            for w in 0..workers {
                let (engine, mut host) = (&engine, host.clone());
                scope.spawn(move || work(engine, &mut host, w));
            }
            // Without this a failed assertion would leave the workers waiting.
            let out = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| f(&engine, &mut host)));
            engine.stop(&mut host);
            out.unwrap_or_else(|e| std::panic::resume_unwind(e))
        })
    }

    fn render(&self, workers: usize, at: i64, cycle: Option<(i64, i64)>, blocks: u32) -> Pcm {
        self.run(workers, |e, h| {
            e.start(h, at, cycle, blocks).unwrap();
            pull(e, h, blocks)
        })
    }
}

fn pull(e: &Engine, h: &mut Host, blocks: u32) -> Pcm {
    let mut out = Vec::new();
    let mut block = [[0.0; FRAMES]; 2];
    let started = std::time::Instant::now();
    while out.len() < blocks as usize * FRAMES {
        if e.pull(h, &mut block) {
            out.extend((0..FRAMES).map(|i| [block[0][i], block[1][i]]));
        } else {
            assert!(started.elapsed() < Duration::from_secs(60), "stalled");
            std::thread::yield_now();
        }
    }
    out
}

fn relocate(e: &Engine, h: &mut Host, at: i64, cycle: Option<(i64, i64)>, blocks: u32) {
    let mut block = [[0.0; FRAMES]; 2];
    e.fade_out();
    while !e.faded() {
        e.pull(h, &mut block);
    }
    e.park(h);
    while !e.parked() {
        std::thread::yield_now();
    }
    e.start(h, at, cycle, blocks).unwrap();
}

fn bits(p: &[[f32; 2]]) -> Vec<[u32; 2]> {
    p.iter().map(|x| x.map(f32::to_bits)).collect()
}
fn loudest(p: &[[f32; 2]]) -> f32 {
    p.iter().flatten().fold(0.0, |a, x| a.max(x.abs()))
}
fn difference(a: &[[f32; 2]], b: &[[f32; 2]]) -> f32 {
    assert_eq!(a.len(), b.len());
    a.iter().flatten().zip(b.iter().flatten()).fold(0.0, |m, (x, y)| m.max((x - y).abs()))
}

/// Eight instruments, inserts with and without latency, two buses, sends, automation and a sidechain.
fn large() -> Song {
    let mut channels: Vec<_> = (0..8).map(|i| channel(&format!("t{i}"), Some(i), if i % 2 == 0 { &[] } else { [&[8usize][..], &[9], &[10], &[11]][i / 2] })).collect();
    channels.push(channel("room", None, &[12]));
    channels.push(channel("group", None, &[13]));
    channels.push(channel("master", None, &[]));
    let mut edges = vec![];
    for i in 0..8 {
        channels[i].gain = Curve(vec![
            Key { beat: 0.0, value: -3.0, shape: Shape::EaseInOut },
            Key { beat: 3.0, value: -12.0 + i as f64, shape: Shape::Linear },
            Key { beat: 6.0, value: 0.0, shape: Shape::Step },
        ]);
        channels[i].balance = Curve::constant(i as f64 / 8.0 - 0.5);
        channels[i].width = Curve::constant(1.3);
        edges.push(edge(&format!("main{i}"), i, if i < 4 { 9 } else { 10 }));
        edges.push(Edge { pre: i % 3 == 0, gain: Curve::constant(-9.0), ..edge(&format!("send{i}"), i, 8) });
    }
    edges.push(edge("room", 8, 10));
    edges.push(edge("group", 9, 10));
    edges.push(Edge { to: Target::Sidechain(13, 2), ..edge("key", 7, 0) });
    let tracks = (0..8).map(|i| track(&format!("t{i}"), i, (0..40).map(|k| note(k as f64 * 0.17 + i as f64 * 0.013, 0.3, 40.0 + ((k * 7 + i * 5) % 40) as f64, 0.6)).collect()));
    let mut song = Song::new(channels, edges, tracks.collect(), || {
        let mut p: Vec<Box<dyn Processor>> = (0..8).map(|_| Box::<Synth>::default() as _).collect();
        p.extend([Echo::new(0, 700, 0.3), Echo::new(64, 300, 0.2), Echo::new(333, 1000, 0.4), Echo::new(0, 5000, 0.3), Echo::new(100, 9000, 0.5), Echo::new(17, 40, 0.1)]);
        p
    });
    for (i, p) in song.plan.plugins.iter_mut().enumerate().take(8) {
        p.params.push(pedal(vec![steps(&[(0.0, 0.0), (1.0 + i as f64 * 0.1, 1.0), (4.0, 0.0)])]));
    }
    song
}

#[test]
fn output_does_not_depend_on_workers_or_look_ahead() {
    let song = large();
    let reference = song.render(1, 0, None, 1500);
    assert!(loudest(&reference) > 0.1);
    for workers in [2, 4] {
        assert!(bits(&song.render(workers, 0, None, 1500)) == bits(&reference), "{workers} workers");
    }
    let varying = song.run(4, |e, h| {
        e.start(h, 0, None, 1500).unwrap();
        (0..15).flat_map(|i| { e.set_lead(h, [96, 8, 1, 30, 2][i % 5]); pull(e, h, 100) }).collect::<Pcm>()
    });
    assert!(bits(&varying) == bits(&reference));
    let cycle = Some((30_000, 77_777));
    assert!(bits(&song.render(1, 0, cycle, 1500)) == bits(&song.render(4, 0, cycle, 1500)));
}

/// A host learns that a thread is there before the thread is in `work`.
#[test]
fn a_song_can_start_while_workers_arrive() {
    let song = Song::new(vec![channel("t", Some(0), &[]), channel("master", None, &[])], vec![edge("a", 0, 1)], vec![], || vec![Box::new(Counter(0))]);
    let reference = song.render(1, 0, None, 4);
    for _ in 0..2000 {
        assert!(bits(&song.render(4, 0, None, 4)) == bits(&reference));
    }
}

#[test]
fn one_thread_can_control_and_compute() {
    let song = large();
    let reference = song.render(2, 0, None, 1500);
    let (engine, mut host) = song.engine(1);
    engine.start(&mut host, 0, None, 1500).unwrap();
    let mut out = Vec::new();
    while out.len() < 1500 * FRAMES {
        while engine.step(&mut host, 0) {}
        assert!(engine.available() > 0);
        while engine.available() > 0 {
            let mut block = [[0.0; FRAMES]; 2];
            assert!(engine.pull(&mut host, &mut block));
            out.extend((0..FRAMES).map(|i| [block[0][i], block[1][i]]));
        }
    }
    assert!(bits(&out) == bits(&reference) && engine.status().underruns == 0);
    engine.park(&mut host);
    assert!(engine.parked() && !engine.step(&mut host, 0));
}

fn tapped(song: &Song, workers: usize, at: i64, blocks: u32) -> (Pcm, Vec<Pcm>) {
    song.run(workers, |e, h| {
        e.start(h, at, None, blocks).unwrap();
        let mut taps = vec![Pcm::new(); song.plan.taps.len()];
        let mut out = Pcm::new();
        for _ in 0..blocks {
            for (i, t) in taps.iter_mut().enumerate() {
                let block = loop {
                    match e.tap(i) {
                        Some(b) => break b,
                        None => std::thread::yield_now(),
                    }
                };
                t.extend((0..FRAMES).map(|i| [block[0][i], block[1][i]]));
            }
            out.extend(pull(e, h, 1));
        }
        (out, taps)
    })
}

/// Spec §52.5.
#[test]
fn taps_add_up_to_the_master() {
    let mut song = large();
    // The buses go to the master, and so do half of the tracks.
    for (i, at) in [(8, Place::PostFader), (9, Place::PostFader)].into_iter().chain((4..8).map(|i| (i, Place::PostFader))) {
        song.plan.taps.push(Tap { from: i, at, gain: Curve::constant(0.0) });
    }
    let plain = large().render(2, 0, None, 1500);
    let (out, taps) = tapped(&song, 1, 0, 1500);
    assert!(bits(&out) == bits(&plain), "taps after the faders change nothing");
    let sum: Pcm = (0..out.len()).map(|i| [0, 1].map(|c| taps.iter().map(|t| t[i][c] as f64).sum::<f64>() as f32)).collect();
    assert!(loudest(&out) > 0.1 && difference(&sum, &out) < 1e-6, "{}", difference(&sum, &out));
    let (again, others) = tapped(&song, 4, 0, 1500);
    assert!(bits(&again) == bits(&out) && others.iter().zip(&taps).all(|(a, b)| bits(a) == bits(b)));
}

#[test]
fn taps_before_the_effects_and_the_fader() {
    let counted = |inserts: &[usize]| {
        let mut channels = vec![channel("t", Some(0), inserts), channel("late", Some(2), &[3]), channel("bus", None, &[]), channel("master", None, &[])];
        channels[0].gain = Curve::constant(-200.0);
        channels[2].gain = Curve::constant(-6.0);
        let mut song = Song::new(channels, vec![edge("a", 0, 2), edge("b", 1, 2), edge("c", 2, 3)], vec![], || vec![Box::new(Counter(0)), Echo::new(64, 700, 0.0), Box::new(Counter(0)), Echo::new(333, 1000, 0.0)]);
        if inserts.is_empty() {
            // Each plugin belongs to a channel.
            song.plan.channels[3].inserts.push(1);
        }
        song
    };
    for inserts in [&[][..], &[1]] {
        let mut song = counted(inserts);
        let muted = Curve(vec![Key { beat: 0.0, value: 0.0, shape: Shape::Step }, Key { beat: 0.5, value: -200.0, shape: Shape::Step }]);
        for (from, at) in [(0, Place::PreEffects), (0, Place::PreFader), (0, Place::PostFader), (1, Place::PreEffects), (2, Place::PreFader)] {
            song.plan.taps.push(Tap { from, at, gain: Curve::constant(0.0) });
        }
        song.plan.taps.push(Tap { from: 0, at: Place::PreEffects, gain: muted });
        for at in [0, 12_800] {
            let (_, taps) = tapped(&song, 2, at, 200);
            // The counters tell the sample. Before the song starts they have counted the latency.
            let first = taps[0][0][0];
            assert!(taps[0].windows(2).all(|w| w[1][0] > w[0][0]), "the source as it is");
            assert!(difference(&taps[0], &taps[3]) == 0.0, "two sources lie on the same sample");
            assert!((taps[0][1000][0] - first - 1000.0 / 1e6).abs() < 1e-7);
            assert!(loudest(&taps[2]) == 0.0 && loudest(&taps[1]) > 0.0, "the fader is closed");
            assert!(loudest(&taps[4]) > 0.0);
            let end = 12_000 - at.min(12_000) as usize;
            assert!(difference(&taps[5][..end], &taps[0][..end]) == 0.0 && loudest(&taps[5][end..]) == 0.0, "a mute of the song");
        }
    }
}

#[test]
fn taps_behind_each_insert() {
    let mut song = Song::new(vec![channel("t", Some(0), &[1, 2]), channel("master", None, &[])], vec![edge("a", 0, 1)], vec![], || vec![Box::new(Counter(0)), Echo::new(64, 700, 0.5), Echo::new(333, 1000, 0.25)]);
    for at in [Place::PreEffects, Place::Insert(0), Place::Insert(1), Place::PreFader] {
        song.plan.taps.push(Tap { from: 0, at, gain: Curve::constant(0.0) });
    }
    let (out, taps) = tapped(&song, 2, 12_800, 200);
    assert!(bits(&taps[2]) == bits(&taps[3]), "the last one is what the fader gets");
    // The song fades in where it starts within itself.
    let begun = 4800;
    assert!(difference(&taps[3][begun..].to_vec(), &out[begun..].to_vec()) < 1e-6, "{}", difference(&taps[3][begun..].to_vec(), &out[begun..].to_vec()));
    // Every tap is as late as the master, so the echoes are all that differs.
    let echo = |x: &Pcm, by: usize, gain: f32| (by..x.len()).map(|i| [0, 1].map(|c| x[i][c] + x[i - by][c] * gain)).collect::<Pcm>();
    assert!(difference(&echo(&taps[0], 700, 0.5), &taps[1][700..].to_vec()) < 1e-6);
    assert!(difference(&echo(&taps[1], 1000, 0.25), &taps[2][1000..].to_vec()) < 1e-6);
    song.plan.taps[1].at = Place::Insert(2);
    assert!(soraoto_engine_core::graph::Graph::new(&song.plan, &[0, 64, 333], &soraoto_engine_core::time::TimeMap::new(48000.0, &song.plan.tempo, &song.plan.meter).unwrap()).is_err());
}

#[test]
fn unity_gain_passes_the_signal_unchanged() {
    let song = Song::new(vec![channel("t", Some(0), &[]), channel("bus", None, &[]), channel("master", None, &[])], vec![edge("a", 0, 1), edge("b", 1, 2)], vec![], || vec![Box::new(Counter(0))]);
    let pcm = song.render(2, 0, None, 100);
    assert!(pcm.iter().enumerate().all(|(i, x)| *x == [(i + 1) as f32 / 1e6, -((i + 1) as f32) / 1e6]));
}

#[test]
fn faders_follow_the_spec() {
    let mut song = Song::new(vec![channel("t", Some(0), &[]), channel("master", None, &[])], vec![edge("a", 0, 1)], vec![], || vec![Box::new(Counter(0))]);
    song.plan.channels[0].balance = Curve::constant(-0.25);
    song.plan.channels[0].gain = Curve::constant(-6.0);
    let pcm = song.render(1, 0, None, 10);
    let x = pcm[999];
    let g = 10f32.powf(-6.0 / 20.0);
    assert!((x[0] - 1e-3 * g).abs() < 1e-8 && (x[1] + 1e-3 * g * 0.75).abs() < 1e-8, "{x:?}");
    song.plan.channels[0].width = Curve::constant(0.0);
    assert_eq!(loudest(&song.render(1, 0, None, 10)), 0.0);
}

#[test]
fn latency_is_compensated_on_every_path() {
    // The same source reaches the master directly and through 333 + 64 samples of latency.
    let channels = vec![channel("t", Some(0), &[]), channel("late", None, &[1, 2]), channel("master", None, &[])];
    let edges = vec![edge("a", 0, 1), edge("b", 0, 2), edge("c", 1, 2)];
    let song = Song::new(channels, edges, vec![], || vec![Box::new(Counter(0)), Echo::new(333, 10, 0.0), Echo::new(64, 10, 0.0)]);
    let pcm = song.render(2, 0, None, 50);
    // `Counter` runs from the start of the session, before the first audible sample.
    let first = pcm[0][0] as f64 * 1e6 / 2.0;
    assert!(pcm.iter().enumerate().all(|(i, x)| (x[0] as f64 * 1e6 / 2.0 - (first + i as f64)).abs() < 1e-2));
    // The start of the song is not cut off or delayed.
    let song = Song::new(vec![channel("t", Some(0), &[1]), channel("master", None, &[])], vec![edge("a", 0, 1)], vec![track("t", 0, vec![note(0.0, 1.0, 69.0, 1.0)])], || {
        vec![Box::<Synth>::default(), Echo::new(333, 10, 0.0)]
    });
    let late = song.render(1, 0, None, 50);
    let dry = Song::new(vec![channel("t", Some(0), &[]), channel("master", None, &[])], vec![edge("a", 0, 1)], song.plan.tracks.clone(), || vec![Box::<Synth>::default()]).render(1, 0, None, 50);
    assert!(bits(&late) == bits(&dry));
}

#[test]
fn sidechains_are_aligned() {
    let channels = vec![channel("t", Some(0), &[]), channel("late", None, &[1]), channel("duck", None, &[2]), channel("master", None, &[])];
    let edges = vec![edge("a", 0, 1), edge("b", 1, 3), edge("c", 0, 2), Edge { to: Target::Sidechain(2, 2), ..edge("d", 1, 0) }, edge("e", 2, 3)];
    let mut song = Song::new(channels, edges, vec![], || vec![Box::new(Counter(0)), Echo::new(200, 10, 0.0), Box::new(Compare)]);
    song.plan.channels[1].gain = Curve::constant(0.0);
    song.plan.edges[1].gain = Curve::constant(-300.0);
    let pcm = song.render(3, 0, None, 40);
    assert!(pcm[0][0] > 0.0 && pcm.iter().all(|x| x[0] == x[1]));
}

fn piano(tracks: Vec<Track>, pedals: Vec<Curve>) -> Song {
    let mut song = Song::new(vec![channel("Grand", Some(0), &[1]), channel("master", None, &[])], vec![edge("a", 0, 1)], tracks, || vec![Box::<Synth>::default(), Echo::new(0, 3000, 0.3)]);
    song.plan.plugins[0].params.push(pedal(pedals));
    song
}

#[test]
fn two_hands_play_one_instrument() {
    let left: Vec<_> = (0..12).map(|i| note(i as f64 * 0.5, 0.4, 40.0 + i as f64, 0.5)).collect();
    let right: Vec<_> = (0..24).map(|i| note(i as f64 * 0.25, 0.3, 64.0 + (i % 5) as f64, 0.7)).collect();
    let foot = steps(&[(0.0, 0.0), (1.0, 1.0), (1.9, 0.0), (2.0, 1.0), (5.0, 0.0)]);
    let both: Vec<_> = left.iter().chain(&right).cloned().collect();
    let split = piano(vec![track("a", 0, left), track("b", 0, right)], vec![steps(&[(0.0, 0.0)]), foot.clone()]);
    let single = piano(vec![track("a", 0, both)], vec![foot]);
    let pcm = split.render(2, 0, None, 1200);
    assert!(loudest(&pcm) > 0.1 && bits(&pcm) == bits(&single.render(1, 0, None, 1200)));
    // Without the pedal, which only the right hand uses, the left hand sounds different.
    let dry = piano(split.plan.tracks.clone(), vec![steps(&[(0.0, 0.0)])]);
    assert!(difference(&pcm, &dry.render(1, 0, None, 1200)) > 0.01);
}

#[test]
fn seeking_matches_continuous_playback() {
    // Every note starts and dies away within two seconds.
    let notes: Vec<_> = (0..24).map(|i| note(i as f64 * 0.33, 0.2, 50.0 + i as f64, 0.6)).collect();
    let mut song = piano(vec![track("a", 0, notes)], vec![steps(&[(0.0, 0.0)])]);
    song.plan.channels[0].gain = Curve(vec![Key { beat: 0.0, value: -20.0, shape: Shape::Linear }, Key { beat: 8.0, value: 0.0, shape: Shape::Step }]);
    let whole = song.render(2, 0, None, 1500);
    for at in [500i64 * 128, 1000 * 128 + 37] {
        let blocks = 400;
        let there = song.render(2, at, None, blocks);
        let fade = 480;
        let same = &whole[at as usize + fade..at as usize + blocks as usize * FRAMES];
        assert!(loudest(same) > 0.01);
        assert!(difference(&there[fade..], same) < 1e-4, "{at}");
        assert!(there[0][0].abs() < 1e-3);
    }
}

#[test]
fn moving_while_playing() {
    let song = large();
    let fresh = song.render(3, 96_000, None, 200);
    song.run(3, |e, h| {
        e.start(h, 0, None, 5000).unwrap();
        pull(e, h, 50);
        for _ in 0..5 {
            relocate(e, h, 96_000, None, 200);
            assert_eq!(e.status().position, 96_000);
            assert!(bits(&pull(e, h, 200)) == bits(&fresh));
            assert!(e.status().finished);
            assert_eq!(e.status().position, 96_000 + 200 * FRAMES as i64);
        }
    });
}

#[test]
fn a_held_note_is_struck_again_after_seeking() {
    let song = piano(vec![track("a", 0, vec![note(0.0, 7.9, 60.0, 0.8)])], vec![steps(&[(0.0, 0.0)])]);
    assert!(loudest(&song.render(1, 150_000, None, 100)[1000..]) > 2e-4);
}

#[test]
fn loops_are_sample_accurate() {
    // The note on the first sample of the loop, one inside and one that crosses the end.
    let (a, b) = (24_000, 24_000 + 30_001);
    let notes = vec![note(1.0, 0.1, 60.0, 0.5), note(1.5, 0.1, 62.0, 0.5), note(2.2, 1.0, 64.0, 0.5), note(2.5, 0.1, 65.0, 0.5)];
    let song = piano(vec![track("a", 0, notes)], vec![steps(&[(0.0, 0.0), (2.0, 1.0)])]);
    let log = song.run(2, |e, h| {
        e.start(h, a, Some((a, b)), 900).unwrap();
        pull(e, h, 900);
        assert_eq!(e.status().position, a + (900 * FRAMES as i64) % (b - a));
        h.log.lock().unwrap().clone()
    });
    let ons: Vec<_> = log.iter().filter(|e| e.0 == 1).map(|e| (e.1, e.2)).collect();
    let first = ons[0].0;
    let want: Vec<_> = (0..4i64).flat_map(|k| [a, 36_000, 52_800].map(|p| (first + k * (b - a) + p - a, p))).take_while(|x| x.0 < first + 900 * FRAMES as i64).collect();
    assert_eq!(ons, want);
    // The note over the end stops exactly at the wrap.
    let off = log.iter().filter(|e| e.0 == 2).map(|e| (e.1 - first, e.2)).nth(2);
    assert_eq!(off, Some((b - a, a)));
    let short = song.run(1, |e, h| e.start(h, 0, Some((0, 100)), 1).err());
    assert_eq!(short, Some(Error::Loop));
}

#[test]
fn echoes_continue_over_the_loop_end() {
    let song = piano(vec![track("a", 0, vec![note(0.45, 0.05, 80.0, 1.0)])], vec![steps(&[(0.0, 0.0)])]);
    let pcm = song.render(1, 0, Some((0, 12_000)), 200);
    assert_eq!(loudest(&pcm[..10_000]), 0.0);
    assert!(loudest(&pcm[13_500..15_000]) > 0.01);
}

#[test]
fn mute_and_solo() {
    let notes = |p: f64| vec![note(0.0, 6.0, p, 0.5)];
    let mut song = Song::new(vec![channel("a", Some(0), &[]), channel("b", Some(1), &[]), channel("master", None, &[])], vec![edge("a", 0, 2), edge("b", 1, 2)], vec![track("a", 0, notes(60.0)), track("b", 1, notes(67.0))], || {
        vec![Box::<Synth>::default(), Box::<Synth>::default()]
    });
    song.plan.tracks[0].channel = Some(0);
    song.plan.tracks[1].channel = Some(1);
    let without_a = {
        let mut s = Song::new(song.plan.channels.clone(), song.plan.edges.clone(), song.plan.tracks.clone(), || vec![Box::<Synth>::default(), Box::<Synth>::default()]);
        s.plan.tracks[0].notes.clear();
        s.render(1, 0, None, 100)
    };
    song.run(2, |e, h| {
        e.set_audible(|t| t == 1);
        e.start(h, 0, None, 1000).unwrap();
        assert!(bits(&pull(e, h, 100)) == bits(&without_a));
        assert_eq!(e.meter(0, 1), [0.0; 2]);
        assert!(e.meter(1, 1)[0] > 0.05 && e.meter(2, 1) == e.meter(1, 1));
        // Muting while playing closes the channel without a jump and ends its notes.
        e.set_audible(|_| false);
        let pcm = pull(e, h, 300);
        assert!(pcm.windows(2).all(|w| (w[0][0] - w[1][0]).abs() < 0.02));
        assert_eq!(loudest(&pcm[pcm.len() - 1000..]), 0.0);
    });
}

#[test]
fn a_failing_plugin_does_not_stop_the_song() {
    let song = Song::new(vec![channel("bad", Some(0), &[]), channel("good", Some(1), &[]), channel("master", None, &[])], vec![edge("a", 0, 2), edge("b", 1, 2)], vec![], || vec![Box::new(Bad(0)), Box::new(Counter(0))]);
    song.run(2, |e, h| {
        e.start(h, 0, None, 100).unwrap();
        let pcm = pull(e, h, 100);
        assert!(pcm.iter().flatten().all(|x| x.is_finite()));
        let i = 1000;
        assert_eq!(pcm[i][0], (i + 1) as f32 / 1e6);
        let s = e.status();
        assert!(s.faults > 5 && s.faulty == Some(0) && !s.broken);
    });
}

#[test]
fn stopping_fades_and_a_missing_block_counts() {
    let song = Song::new(vec![channel("a", Some(0), &[]), channel("master", None, &[])], vec![edge("a", 0, 1)], vec![track("a", 0, vec![note(0.0, 6.0, 69.0, 1.0)])], || vec![Box::<Synth>::default()]);
    song.run(1, |e, h| {
        e.start(h, 0, None, 1000).unwrap();
        pull(e, h, 20);
        std::thread::sleep(Duration::from_millis(200));
        e.fade_out();
        let (mut out, mut block) = (Pcm::new(), [[0.0; FRAMES]; 2]);
        while !e.faded() {
            e.pull(h, &mut block);
            out.extend((0..FRAMES).map(|i| [block[0][i], block[1][i]]));
        }
        assert!((480..=640).contains(&out.len()));
        assert!(out.windows(2).all(|w| (w[0][0] - w[1][0]).abs() < 0.03) && out[500][0] == 0.0);
        e.park(h);
        while !e.parked() {}
        // A sink that runs without workers.
        e.start(h, 0, None, 1000).unwrap();
        pull(e, h, 10);
        e.park(h);
        while !e.parked() {}
        while e.pull(h, &mut block) {}
        let (underruns, position) = (e.status().underruns, e.status().position);
        e.pull(h, &mut block);
        assert_eq!((e.status().underruns, e.status().position), (underruns + 1, position));
        e.assume_faded();
    });
}

/// Sends the second output of the instrument of channel 0 to channel `to`.
fn aside(mut song: Song, to: usize) -> Song {
    song.plan.plugins[0].outputs = vec![(7, None)];
    song.plan.edges.push(Edge { output: Some(7), ..edge("aside", 0, to) });
    song
}

#[test]
fn another_output_goes_past_the_channel_and_is_aligned() {
    let song = |gain: f64| {
        let mut channels = vec![channel("drums", Some(0), &[1]), channel("bus", None, &[]), channel("master", None, &[])];
        channels[0].gain = Curve::constant(gain);
        aside(Song::new(channels, vec![edge("a", 0, 2), edge("b", 1, 2)], vec![], || vec![Box::new(Twice(Counter(0))), Echo::new(100, 0, 0.0)]), 1)
    };
    for (gain, want) in [(0.0, [3.0, 1.0]), (-200.0, [2.0, 2.0])] {
        let out = song(gain).render(2, 0, None, 40);
        for (i, x) in out.iter().enumerate().skip(1) {
            // The latency is computed ahead in whole blocks.
            let n = (i + 1 + FRAMES - 100) as f32 / 1e6;
            assert!((x[0] - want[0] * n).abs() < 1e-7 && (x[1] - want[1] * n).abs() < 1e-7, "{i}: {x:?}, {n}");
        }
    }
}

#[test]
fn another_output_is_played_like_the_main_one() {
    // The last note changes. It comes long after the edit, as how far the engine has worked ahead differs each time.
    let notes = |last: f64| [(0.0, 60.0), (0.2, 64.0), (0.4, 67.0), (3.0, last)].map(|(beat, key)| note(beat, 0.5, key, 0.8)).to_vec();
    let main = |last| Song::new(vec![channel("a", Some(0), &[]), channel("bus", None, &[]), channel("master", None, &[])], vec![edge("a", 0, 1), edge("b", 1, 2)], vec![Track { channel: Some(0), ..track("t", 0, notes(last)) }], || vec![Box::new(Synth::default())]);
    let other = |last| aside(Song::new(vec![channel("a", Some(0), &[]), channel("bus", None, &[]), channel("master", None, &[])], vec![edge("a", 0, 2), edge("b", 1, 2)], vec![Track { channel: Some(0), ..track("t", 0, notes(last)) }], || vec![Box::new(Aside(Synth::default(), [0.0; 2]))]), 1);
    let (old, new) = (69.0, 72.0);
    let cycle = Some((0, 9600));
    let played = main(old).render(1, 0, cycle, 200);
    assert!(loudest(&played) > 0.05);
    for workers in 1..=3 {
        assert!(bits(&other(old).render(workers, 0, cycle, 200)) == bits(&played));
    }
    // An edit that keeps the instance, and one that lets it ring beside a new one.
    let edited = edit(&other(old), &other(new), &[Some(0)], 2, None, 40, 800).0;
    assert!(bits(&edited) == bits(&main(new).render(1, 0, None, 800)) && bits(&edited) != bits(&main(old).render(1, 0, None, 800)));
    let ring = |a: &Song, b: &Song| replace(a, b, &[None], &[(0, 0)], 2, None, 40, 200).0;
    let (a, b) = (ring(&other(old), &other(old)), ring(&main(old), &main(old)));
    assert!(loudest(&a) > 0.05 && difference(&a, &b) < 1e-6);
}

#[test]
fn a_mute_closes_the_other_outputs() {
    let song = aside(Song::new(vec![channel("drums", Some(0), &[]), channel("bus", None, &[]), channel("master", None, &[])], vec![edge("a", 0, 2), edge("b", 1, 2)], vec![Track { channel: Some(0), ..track("t", 0, vec![]) }], || vec![Box::new(Twice(Counter(0)))]), 1);
    song.run(2, |e, h| {
        e.set_audible(|_| false);
        e.start(h, 0, None, 40).unwrap();
        assert_eq!(loudest(&pull(e, h, 40)), 0.0);
    });
}

#[test]
fn invalid_plans_are_rejected() {
    let make = || vec![Box::new(Counter(0)) as Box<dyn Processor>];
    let base = || Song::new(vec![channel("a", Some(0), &[]), channel("b", None, &[]), channel("master", None, &[])], vec![edge("a", 0, 2), edge("b", 1, 2)], vec![], make);
    let check = |f: &dyn Fn(&mut Plan)| {
        let mut s = base();
        f(&mut s.plan);
        Prepared::new(s.plan, RATE).and_then(|p| Engine::new(p, &[PluginInfo { latency: 0, isolated: false }], 1)).err()
    };
    assert_eq!(check(&|_| {}), None);
    assert_eq!(check(&|p| p.edges.push(edge("c", 1, 1))), Some(Error::Cycle));
    for bad in [
        &(|p: &mut Plan| p.edges[0].id = "b".into()) as &dyn Fn(&mut Plan),
        &|p| p.edges[0].to = Target::Channel(9),
        &|p| p.edges[0].from = 2,
        &|p| p.channels[1].source = Some(0),
        &|p| p.channels[0].source = None,
        &|p| p.master = 3,
        &|p| p.edges[0].output = Some(7),
        &|p| p.tracks.push(track("x", 4, vec![])),
        &|p| p.tempo.clear(),
    ] {
        assert!(matches!(check(bad), Some(Error::Plan(_))));
    }
}

// Edits while playing.

/// A constant, so that every jump of a gain is heard.
struct Level(f32);
impl Processor for Level {
    fn frame(&mut self, _: [[f32; 2]; 2]) -> [f32; 2] {
        [self.0; 2]
    }
    fn reset(&mut self) {}
}
/// Multiplies by its parameter, which starts at 1.
struct Factor(f64);
impl Processor for Factor {
    fn param(&mut self, value: f64) {
        self.0 = value;
    }
    fn frame(&mut self, [x, _]: [[f32; 2]; 2]) -> [f32; 2] {
        x.map(|x| x * self.0 as f32)
    }
    fn reset(&mut self) {}
}

fn wait(done: impl Fn() -> bool) {
    let started = std::time::Instant::now();
    while !done() {
        assert!(started.elapsed() < Duration::from_secs(10), "stalled");
        std::thread::yield_now();
    }
}

/// Plays `old` for `at` blocks, then changes to `new` while the sound goes on.
fn edit(old: &Song, new: &Song, reuse: &[Option<usize>], workers: usize, cycle: Option<(i64, i64)>, at: u32, blocks: u32) -> (Pcm, Host) {
    replace(old, new, reuse, &[], workers, cycle, at, blocks)
}
/// As `edit`. `ringing` has pairs of a new plugin and the old one that rings on beside it.
#[allow(clippy::too_many_arguments)]
fn replace(old: &Song, new: &Song, reuse: &[Option<usize>], ringing: &[(usize, usize)], workers: usize, cycle: Option<(i64, i64)>, at: u32, blocks: u32) -> (Pcm, Host) {
    let (out, host, _) = watched(old, new, reuse, ringing, workers, cycle, at, blocks);
    (out, host)
}
/// As `replace`. Also returns the position before each block that is taken after the edit, and the number of the first one.
#[allow(clippy::too_many_arguments)]
fn watched(old: &Song, new: &Song, reuse: &[Option<usize>], ringing: &[(usize, usize)], workers: usize, cycle: Option<(i64, i64)>, at: u32, blocks: u32) -> (Pcm, Host, (usize, Vec<i64>)) {
    let (engine, mut host) = old.engine(workers);
    let work = |host: &mut Host, f: &mut dyn FnMut(&mut Host)| {
        std::thread::scope(|scope| {
            for w in 0..workers {
                let (engine, mut host) = (&engine, host.clone());
                scope.spawn(move || work(engine, &mut host, w));
            }
            let out = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| f(host)));
            engine.stop(host);
            out.unwrap_or_else(|e| std::panic::resume_unwind(e));
        })
    };
    let (mut out, mut next) = (vec![], None);
    let fresh = (new.make)();
    let mut infos: Vec<_> = fresh.iter().map(|p| PluginInfo { latency: p.latency(), isolated: true }).collect();
    infos.extend(ringing.iter().map(|_| PluginInfo { latency: 0, isolated: true }));
    work(&mut host, &mut |host| {
        engine.start(host, 0, cycle, blocks).unwrap();
        out = pull(&engine, host, at);
        let song = new.prepared();
        assert!(reuse.iter().enumerate().all(|(i, o)| o.is_none_or(|o| engine.fits(o, &song, i))));
        let n = engine.prepare(song, &infos, reuse, ringing).unwrap();
        engine.park(host);
        wait(|| engine.parked());
        assert!(engine.cut(host, &n));
        // The cut may lie behind the look-ahead, so the sound has to go on.
        while !engine.reached() {
            out.extend(pull(&engine, host, 1));
        }
        next = Some(n);
    });
    let mut boxes: Vec<_> = Arc::into_inner(host.plugins).unwrap().into_iter().map(Some).collect();
    let plugins = fresh.into_iter().zip(reuse).map(|(p, o)| o.map_or(Mutex::new(p), |o| boxes[o].take().unwrap()));
    let mut plugins: Vec<_> = plugins.collect();
    plugins.extend(ringing.iter().map(|(_, o)| boxes[*o].take().unwrap()));
    host = Host { plugins: Arc::new(plugins), signal: Default::default(), log: host.log };
    engine.swap(next.unwrap(), 2 * blocks as i64 * FRAMES as i64);
    let (first, mut places) = (out.len() / FRAMES, vec![]);
    work(&mut host, &mut |host| {
        for _ in first..blocks as usize {
            places.push(engine.status().position);
            out.extend(pull(&engine, host, 1));
        }
    });
    assert_eq!(engine.status().faults, 0);
    (out, host, (first, places))
}
fn all_kept(song: &Song) -> Vec<Option<usize>> {
    (0..song.plan.plugins.len()).map(Some).collect()
}
/// Largest step between neighbouring samples.
fn step(p: &[[f32; 2]]) -> f32 {
    p.windows(2).map(|w| (w[1][0] - w[0][0]).abs().max((w[1][1] - w[0][1]).abs())).fold(0.0, f32::max)
}

#[test]
fn an_edit_without_a_change_is_not_heard() {
    let song = large();
    for (workers, cycle) in [(1, None), (4, None), (4, Some((30_000, 77_777)))] {
        for at in [1, 333] {
            let (out, _) = edit(&song, &song, &all_kept(&song), workers, cycle, at, 1200);
            assert!(bits(&out) == bits(&song.render(1, 0, cycle, 1200)), "{workers} workers, block {at}");
        }
    }
}

#[test]
fn edited_notes_are_played_and_the_rest_goes_on() {
    let (old, mut new) = (large(), large());
    // Everything after beat 3 is two semitones higher on one track. The edit is made at beat 1.
    new.plan.tracks[2].notes.iter_mut().filter(|n| n.beat > 3.0).for_each(|n| n.pitch += 2.0);
    let (out, _) = edit(&old, &new, &all_kept(&old), 3, None, 190, 1400);
    let expected = new.render(1, 0, None, 1400);
    assert!(bits(&out) == bits(&expected) && bits(&out) != bits(&old.render(1, 0, None, 1400)));
}

/// Two constants with an insert each, into the master.
fn levels(make: impl Fn() -> Vec<Box<dyn Processor>> + 'static) -> Song {
    let channels = vec![channel("a", Some(0), &[2]), channel("b", Some(1), &[3]), channel("master", None, &[])];
    Song::new(channels, vec![edge("a", 0, 2), edge("b", 1, 2)], vec![], make)
}
fn plain() -> Vec<Box<dyn Processor>> {
    vec![Box::new(Level(0.2)), Box::new(Level(0.1)), Box::new(Factor(1.0)), Box::new(Factor(1.0))]
}

#[test]
fn edits_of_the_mix_do_not_click() {
    let old = levels(plain);
    let kept = all_kept(&old);
    let end = |p: &Pcm| p.last().unwrap()[0];
    // Steps of a straight line over 1024 samples.
    let within = |name: &str, p: &Pcm, expected: f32, held: f32| {
        assert!((end(p) - expected).abs() < 1e-5, "{name}: ends at {}", end(p));
        assert!((p[0][0] - 0.3).abs() < 1e-6 && step(p) < 0.32 / 1024.0 * held, "{name}: step {}", step(p));
    };
    let smooth = |name: &str, p: &Pcm, expected: f32| within(name, p, expected, 1.0);
    let run = |new: &Song, reuse: &[Option<usize>]| edit(&old, new, reuse, 2, None, 40, 400).0;

    let mut new = levels(plain);
    new.plan.channels[0].gain = Curve::constant(-200.0);
    new.plan.edges[1].gain = Curve::constant(20.0 * 0.5f64.log10());
    smooth("fader and send", &run(&new, &kept), 0.05);

    let mut new = levels(plain);
    new.plan.plugins[2].params = vec![Param { from: Some(1.0), ..pedal(vec![Curve::constant(0.25)]) }];
    // This plugin does not interpolate between the points, which are 32 samples apart.
    within("parameter", &run(&new, &kept), 0.15, 32.0);

    let mut new = levels(plain);
    new.plan.edges.remove(1);
    smooth("removed route", &run(&new, &kept), 0.2);

    let new = levels(|| vec![Box::new(Level(0.2)), Box::new(Level(0.1)), Box::new(Factor(0.5)), Box::new(Factor(1.0))]);
    smooth("replaced effect", &run(&new, &[Some(0), Some(1), None, Some(3)]), 0.2);

    // The new effect has latency, so the other path gets a delay.
    let new = levels(|| vec![Box::new(Level(0.2)), Box::new(Level(0.1)), Echo::new(300, 10, 0.0), Box::new(Factor(1.0))]);
    smooth("latency", &run(&new, &[Some(0), Some(1), None, Some(3)]), 0.3);

    let mut new = Song::new(vec![channel("b", Some(0), &[1]), channel("c", Some(2), &[]), channel("master", None, &[])], vec![edge("b", 0, 2), edge("c", 1, 2)], vec![], || {
        vec![Box::new(Level(0.1)), Box::new(Factor(1.0)), Box::new(Level(0.25))]
    });
    smooth("a track for another", &run(&new, &[Some(1), Some(3), None]), 0.35);
    new.plan.channels[0].inserts.clear();
    new.plan.channels[1].inserts.push(1);
    // Its input and its output fade at once.
    within("a moved effect", &run(&new, &[Some(1), Some(3), None]), 0.35, 2.0);
}

#[test]
fn a_replaced_plugin_rings_on() {
    // The new instance is like the old one, so the sum is what plays without an edit.
    let song = piano(vec![track("a", 0, (0..12).map(|i| note(i as f64 * 0.37, 0.9, 50.0 + i as f64, 0.8)).collect())], vec![]);
    let strikes = |h: &Host| h.log.lock().unwrap().iter().filter(|e| e.0 == 1).count();
    for cycle in [None, Some((20_000, 60_000))] {
        for at in [60, 190] {
            let whole = song.render(1, 0, cycle, 1200);
            let (out, host) = replace(&song, &song, &[None, Some(1)], &[(0, 0)], 3, cycle, at, 1200);
            assert!(difference(&out, &whole) < if cycle.is_some() { 0.25 } else { 2e-6 }, "{cycle:?} {at}: {}", difference(&out, &whole));
            assert!(step(&out) < 0.1 && loudest(&out) > 0.05);
            if cycle.is_none() {
                assert_eq!(strikes(&host), 12);
            }
        }
    }
    // An effect keeps its echoes, and new sound goes to the new one only.
    let echoes = |feedback: f32| levels(move || vec![Box::new(Level(0.2)), Box::new(Level(0.1)), Echo::new(0, 9_000, feedback), Box::new(Factor(1.0))]);
    let (old, kept) = (echoes(0.5), [Some(0), Some(1), None, Some(3)]);
    let (out, _) = replace(&old, &old, &kept, &[(2, 2)], 2, None, 300, 1200);
    assert!(difference(&out, &old.render(1, 0, None, 1200)) < 1e-6);
    // One that never ends is cut off after ten seconds, without a click.
    let forever = |level: f32| levels(move || vec![Box::new(Level(level)), Box::new(Level(0.1)), Box::new(Factor(1.0)), Box::new(Factor(1.0))]);
    let (out, _) = replace(&forever(0.2), &forever(0.0), &[None, Some(1), Some(2), Some(3)], &[(0, 0)], 2, None, 40, 4200);
    assert!((out[400_000][0] - 0.3).abs() < 1e-6 && (out.last().unwrap()[0] - 0.1).abs() < 1e-6 && step(&out) < 0.21 / 1024.0);
}

#[test]
fn a_new_tempo_keeps_the_place_in_a_loop() {
    // One beat is 24000 samples before the edit and 48000 after it.
    const LOOP: i64 = 60_000;
    for from in [0, 30_000] {
        for latency in [0, 700] {
            let song = |bpm: f64| {
                let beat = |sample: i64| (from + sample) as f64 / 24_000.0;
                let notes = vec![note(beat(3_000), 0.1, 60.0, 1.0), note(beat(57_000), 0.1, 64.0, 1.0)];
                let mut s = Song::new(vec![channel("a", Some(0), &[1]), channel("master", None, &[])], vec![edge("a", 0, 1)], vec![track("a", 0, notes)], move || vec![Box::<Synth>::default(), Echo::new(latency, 3000, 0.3)]);
                (s.plan.tempo[0].bpm, s.plan.tempo[0].end_bpm) = (bpm, bpm);
                s
            };
            let (old, new) = (song(120.0), song(60.0));
            // The first lap has as many blocks. The edit takes effect behind what is computed by then: in the first lap,
            // around its end, and in the second one.
            let lap = ((from + LOOP) / FRAMES as i64) as u32;
            for at in [lap - 300, lap - 110, lap - 100, lap - 90, lap - 40] {
                let (_, host, (first, places)) = watched(&old, &new, &all_kept(&new), &[], 2, Some((from, from + LOOP)), at, 2600);
                let name = format!("loop from {from}, latency {latency}, edit at {at}");
                let turn = |place: i64, from: i64, length: i64| if place < from + length { place } else { from + (place - from) % length };
                // Places in the old and in the new song, by the samples since the start. `cut` is where the edit takes effect.
                let before = |sample: i64| turn(sample, from, LOOP);
                let after = |sample: i64, cut: i64| {
                    let place = 2 * before(cut) + sample - cut;
                    turn(if cut >= from + LOOP && place < 2 * from { place + 2 * LOOP } else { place }, 2 * from, 2 * LOOP)
                };
                // The instrument plays ahead of what is heard, by the latency. The first note tells how its samples count.
                let log: Vec<_> = host.log.lock().unwrap().iter().filter(|e| e.0 == 1).map(|e| (e.1, e.2)).collect();
                let start = log[0].0 - log[0].1;
                assert!(log.len() >= 5, "{name}: {log:?}");
                let block = |k: usize| k as i64 * FRAMES as i64;
                let fits = |k: &usize| {
                    let cut = block(*k) + latency as i64;
                    log.iter().map(|&(sample, place)| (sample - start, place)).all(|(sample, place)| place == if sample < cut { before(sample) } else { after(sample, cut) })
                };
                let cut = (first..first + 200).find(fits).unwrap_or_else(|| panic!("{name}: the notes are not where they belong: {log:?}"));
                for (k, place) in (first..).zip(places) {
                    let expected = if k < cut { 2 * before(block(k)) } else { after(block(k), block(cut) + latency as i64) };
                    assert_eq!(place, expected, "{name}: block {k}, cut at {cut}");
                }
            }
        }
    }
}

#[test]
fn held_notes_survive_an_edit() {
    let song = |notes: Vec<Note>, bpm: f64| {
        let mut s = piano(vec![track("a", 0, notes)], vec![]);
        s.plan.plugins[0].merge = false;
        s.plan.tempo[0].bpm = bpm;
        s.plan.tempo[0].end_bpm = bpm;
        s
    };
    // The edit is made at 100 blocks, about beat 0.5, and takes effect some blocks later.
    let old = song(vec![note(0.0, 4.0, 60.0, 1.0), note(0.0, 4.0, 64.0, 1.0), note(6.0, 1.0, 67.0, 1.0)], 120.0);
    let play = |new: &Song| {
        let (out, host) = edit(&old, new, &all_kept(new), 2, None, 100, 2800);
        assert!(step(&out) < 0.1);
        let log = host.log.lock().unwrap().iter().filter(|e| e.0 < 3).map(|e| (e.0, e.1)).collect::<Vec<_>>();
        log
    };
    // One note gets shorter, one is removed, one that would have begun before is added, one moves.
    let log = play(&song(vec![note(0.0, 2.0, 60.0, 1.0), note(0.1, 5.0, 72.0, 1.0), note(3.0, 1.0, 67.0, 1.0)], 120.0));
    let removed = log[2].1;
    assert!(removed > 12_800 && removed < 30_000 && removed % 128 == 0, "{log:?}");
    assert_eq!(log, [(1, 0), (1, 0), (2, removed), (2, 48_000), (1, 72_000), (2, 96_000)]);
    // Half the tempo: the beat stays and the rest takes twice as long.
    let log = play(&song(old.plan.tracks[0].notes.clone(), 60.0));
    let cut = 192_000 - log[2].1;
    assert!(cut > 12_800 && cut < 30_000 && cut % 128 == 0, "{log:?}");
    assert_eq!(log, [(1, 0), (1, 0), (2, 192_000 - cut), (2, 192_000 - cut), (1, 288_000 - cut), (2, 336_000 - cut)]);
}

/// Two seconds of a file whose sides differ.
fn file(seed: f32) -> [Vec<f32>; 2] {
    [0.031, 0.047].map(|w| (0..96_000).map(|i| 0.3 * (i as f32 * w * seed).sin()).collect())
}
fn clip(channel: usize, audio: usize, at: f64) -> Clip {
    Clip { channel, audio, at, length: None, from: 0.0, to: 2.0, gain: 0.0, reverse: false, turns: None, fades: [None; 2] }
}
/// A track with only clips, one with an instrument and clips, and the master.
fn recorded(clips: Vec<Clip>) -> Song {
    let mut song = Song::new(vec![channel("audio", None, &[]), channel("both", Some(0), &[1]), channel("master", None, &[])], vec![edge("a", 0, 2), edge("b", 1, 2)], vec![track("audio", usize::MAX, vec![]), track("both", 0, vec![note(0.5, 1.0, 60.0, 0.5)])], || {
        vec![Box::<Synth>::default(), Echo::new(400, 3000, 0.3)]
    });
    (song.plan.tracks[0].channel, song.plan.tracks[1].channel) = (Some(0), Some(1));
    (song.plan.clips, song.sounds) = (clips, vec![file(1.0), file(1.7)]);
    song
}

#[test]
fn clips_play_the_samples_of_their_file() {
    let song = Song { sounds: vec![file(1.0)], ..Song::new(vec![channel("audio", None, &[]), channel("master", None, &[])], vec![edge("a", 0, 1)], vec![], Vec::new) };
    let song = Song { plan: Plan { clips: vec![clip(0, 0, 1.0)], ..song.plan.clone() }, ..song };
    let out = song.render(2, 0, None, 1000);
    for (i, x) in out.iter().enumerate() {
        let want = [0, 1].map(|c| i.checked_sub(24_000).and_then(|i| song.sounds[0][c].get(i)).copied().unwrap_or(0.0));
        // A start of the song fades in, where this clip is not yet.
        assert_eq!(*x, want, "{i}");
    }
}

#[test]
fn clips_sound_the_same_wherever_and_by_whomever_they_are_computed() {
    let turns = Some(Turns { from: 0.3, to: 0.7, count: 5, crossfade: 0.05 });
    let song = recorded(vec![clip(0, 0, 1.0), Clip { reverse: true, gain: -3.0, fades: [Some((0.2, 1)), Some((0.5, 3))], ..clip(0, 1, 1.7) }, Clip { turns, length: Some(6.0), ..clip(1, 1, 0.3) }]);
    let whole = song.render(1, 0, None, 1500);
    assert!(loudest(&whole) > 0.3);
    for workers in [2, 4] {
        assert!(bits(&song.render(workers, 0, None, 1500)) == bits(&whole), "{workers} workers");
    }
    // The echo needs a while until it has the past, so only the channel without one is compared here.
    let mut dry = recorded(song.plan.clips[..2].to_vec());
    dry.plan.tracks[1].notes.clear();
    let (whole, at) = (dry.render(1, 0, None, 1500), 60_037);
    let there = dry.render(3, at, None, 900);
    assert!(bits(&there[480..]) == bits(&whole[at as usize + 480..][..there.len() - 480]));
    // A cycle plays its part again, with the place exact to the sample.
    let (a, b) = (30_000, 30_000 + 40_001);
    let round = dry.render(2, a, Some((a, b)), 900);
    let turn = (b - a) as usize;
    assert!(bits(&round[480..turn]) == bits(&whole[a as usize + 480..b as usize]));
    assert!(bits(&round[turn..2 * turn]) == bits(&whole[a as usize..b as usize]));
}

#[test]
fn muting_and_edits_of_clips_do_not_click() {
    let song = recorded(vec![clip(0, 0, 0.0), clip(1, 1, 0.0), clip(1, 0, 6.0)]);
    song.run(2, |e, h| {
        e.start(h, 0, None, 700).unwrap();
        pull(e, h, 100);
        e.set_audible(|_| false);
        let out = pull(e, h, 300);
        assert!(step(&out) < 0.06, "{}", step(&out));
        assert_eq!(e.meter(0, 1), [0.0; 2]);
    });
    // An edit elsewhere leaves the clips alone.
    let (out, _) = edit(&song, &song, &all_kept(&song), 2, None, 200, 1700);
    assert!(bits(&out) == bits(&song.render(1, 0, None, 1700)));
    // One goes, one comes later, one is louder from here on.
    let louder = |c: &Clip| Clip { gain: 3.0, ..c.clone() };
    let new = recorded(vec![louder(&song.plan.clips[1]), clip(0, 1, 5.0), song.plan.clips[2].clone()]);
    for (workers, cycle) in [(1, None), (4, None), (4, Some((20_000, 60_000)))] {
        let (out, _) = edit(&song, &new, &all_kept(&song), workers, cycle, 200, 1700);
        // The end of a cycle cuts a clip, and comes at 60000.
        assert!(step(&out[..59_000]) < 0.08, "{}", step(&out[..59_000]));
        if cycle.is_none() {
            let want = new.render(1, 0, None, 1700);
            assert!(difference(&out[70_000..], &want[70_000..]) < 1e-4);
        }
    }
}
