//! The engine as a WebAssembly module on shared memory. `engine/host` drives the exports.
//!
//! Every thread instantiates this module and the plugins on the same memory and fills its function table in the
//! same order, so that a table index means the same function on every thread.
#![no_std]
#![feature(stdarch_wasm_atomic_wait)]
#![allow(clippy::missing_safety_doc, improper_ctypes_definitions, clippy::too_many_arguments)]
extern crate alloc;

#[path = "alloc.rs"]
mod memory;
mod builtin;

use ::alloc::{boxed::Box, vec::Vec};
use core::{
    arch::wasm32::*,
    cell::UnsafeCell,
    mem::{size_of, transmute, zeroed},
    sync::atomic::AtomicU32,
};
use soraoto_engine_core::{
    clips::Sound,
    engine::{Call, Engine, Frame, Next, Platform, PluginInfo, Song, FRAMES, SEEN},
    graph::Error,
    plan::Plan,
    rendered::{Part, Parts},
};
use soraoto_plugin_abi::abi::*;
use soraoto_plugin_sdk::StereoBus;

#[global_allocator]
static MEMORY: memory::Shared = memory::Shared::new();

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    unreachable()
}

type Process = unsafe extern "C" fn(u32, u32) -> i32;
type Step = unsafe extern "C" fn(u32);
type Start = unsafe extern "C" fn(u32) -> i32;
type Store8 = unsafe extern "C" fn(u32, v128, v128, v128, v128, v128, v128, v128, v128);
type Pull = unsafe extern "C" fn(*mut v128, u32, u32);

/// Written by the host for each plugin, as 32-bit words. Functions are table indices.
#[repr(C)]
#[derive(Copy, Clone)]
pub struct Slot {
    inst: u32,
    latency: u32,
    process: u32,
    stop: u32,
    reset: u32,
    start: u32,
    /// Relay into the plugin's own memory. 0 when the plugin shares the engine's memory.
    store: u32,
    pull: u32,
    /// Area of `far_size` bytes in the plugin's own memory.
    far: u32,
    /// Number of the linked effect plus one, which has no functions above. 0 for a plugin module.
    builtin: u32,
}

/// Main input and sidechains.
const MAX_INPUTS: usize = 4;
/// The outputs beside the main one (spec §25.1). For each output there may be an input with its rendered sound.
const MAX_OTHERS: usize = 32;
const MAX_BUSES: usize = MAX_INPUTS + 2 * (1 + MAX_OTHERS);
const BUS: usize = size_of::<SoraotoAudioBusBufferV1>();
const AUDIO: u32 = (FRAMES * 4) as u32;

/// The arguments of one process call. In an isolated plugin's memory, the events, the points, the audio and the text follow it.
#[repr(C, align(64))]
struct Arguments {
    block: SoraotoProcessBlockV1,
    context: SoraotoProcessContextV1,
    /// Inputs, then outputs, as `SoraotoAudioBusBufferV1`. Behind the last one come the addresses of the two channels of each.
    /// So a plugin with few buses gets few bytes.
    buses: [u64; MAX_BUSES * (BUS + 8) / 8],
}
const BUSES: usize = core::mem::offset_of!(Arguments, buses);
const _: () = assert!(BUSES % 16 == 0 && BUS % 8 == 0);

const ARGUMENTS: u32 = size_of::<Arguments>().next_multiple_of(128) as u32;

/// Offsets behind `Slot::far`.
#[derive(Copy, Clone)]
struct Far {
    audio: u32,
    events: u32,
    points: u32,
    text: u32,
    size: u32,
}

impl Far {
    fn new([events, points, text]: [usize; 3], outputs: usize) -> Self {
        let audio = ARGUMENTS;
        let list = audio + (MAX_INPUTS + 2 * outputs) as u32 * 2 * AUDIO;
        let after = list + (events * size_of::<SoraotoRealtimeEventV1>()).next_multiple_of(128) as u32;
        let last = after + (points * size_of::<SoraotoParameterPointV1>()).next_multiple_of(128) as u32;
        Self { audio, events: list, points: after, text: last, size: last + text.next_multiple_of(128) as u32 }
    }
}

type Slots = Box<[(Slot, Far)]>;

struct Thread {
    /// `Host::slots`, which changes only while no worker runs.
    slots: *const [(Slot, Far)],
    arguments: Box<Arguments>,
}

pub struct Host {
    engine: Engine,
    slots: UnsafeCell<Slots>,
    /// One per worker and one for the threads that control and listen. Each is used by its own thread only.
    threads: Vec<UnsafeCell<Thread>>,
    out: UnsafeCell<[[f32; FRAMES]; 2]>,
}

/// Copies into the plugin's memory in pieces of 128 bytes.
unsafe fn push(store: Store8, to: u32, from: *const u8, bytes: usize) {
    let mut last = [0u8; 128];
    for at in (0..bytes).step_by(128) {
        let mut p = from.add(at);
        if bytes - at < 128 {
            core::ptr::copy_nonoverlapping(p, last.as_mut_ptr(), bytes - at);
            p = last.as_ptr();
        }
        let v = |i: usize| v128_load(p.cast::<v128>().add(i));
        store(to + at as u32, v(0), v(1), v(2), v(3), v(4), v(5), v(6), v(7));
    }
}

impl Thread {
    fn slot(&self, plugin: usize) -> (Slot, Far) {
        // SAFETY: the slots live as long as the threads that use them.
        unsafe { (*self.slots)[plugin] }
    }
}

impl Platform for Thread {
    fn process(&mut self, plugin: usize, call: &Call) -> Result<bool, i32> {
        let (slot, far) = self.slot(plugin);
        let a = &mut *self.arguments;
        let isolated = slot.store != 0;
        let count = call.inputs.len();
        if count > MAX_INPUTS + call.outputs.len() || call.outputs.len() > 1 + MAX_OTHERS {
            return Err(E_UNSUPPORTED);
        }
        if slot.builtin != 0 {
            let bus = |(id, frame): (u32, *const Frame)| {
                let samples = frame.cast_mut().cast::<f32>().wrapping_add(call.offset as usize);
                StereoBus { id, channels: [samples, samples.wrapping_add(FRAMES)] }
            };
            if count > MAX_INPUTS {
                return Err(E_UNSUPPORTED);
            }
            let mut inputs = [bus((0, core::ptr::null())); MAX_INPUTS];
            inputs.iter_mut().zip(call.inputs).for_each(|(to, from)| *to = bus(*from));
            // SAFETY: the host made this instance with the same number; the engine keeps the frames valid during the call.
            return unsafe { builtin::process(slot.builtin - 1, slot.inst as *mut u8, call.frames, &inputs[..count], bus((call.outputs[0].0, call.outputs[0].1)), call.events, call.params, call.context) };
        }
        let skip = if isolated { 0 } else { call.offset * 4 };
        let base = if isolated { slot.far } else { &raw const *a as u32 };
        let all = count + call.outputs.len();
        let table = (&raw mut a.buses).cast::<u8>();
        for (i, (id, frame)) in call.inputs.iter().copied().chain(call.outputs.iter().map(|o| (o.0, o.1.cast_const()))).enumerate() {
            let audio = if isolated { slot.far + far.audio + i as u32 * 2 * AUDIO } else { frame as u32 };
            // SAFETY: the engine keeps the frames valid during the call, and `buses` has room for `MAX_BUSES`.
            unsafe {
                let silent = i < count && (*frame).silent;
                let channels = all * BUS + i * 8;
                table.add(channels).cast::<[u32; 2]>().write([audio + skip, audio + AUDIO + skip]);
                table.cast::<SoraotoAudioBusBufferV1>().add(i).write(SoraotoAudioBusBufferV1 {
                    bus_id: id,
                    channel_count: 2,
                    channels_ptr: base + (BUSES + channels) as u32,
                    flags: 0,
                    silence_mask: if silent { 3 } else { 0 },
                    reserved: 0,
                });
            }
        }
        a.context = *call.context;
        let buses = base + BUSES as u32;
        let list = |empty: bool, own: u32, offset: u32| if empty { 0 } else if isolated { slot.far + offset } else { own };
        let b = &mut a.block;
        b.num_frames = call.frames;
        b.audio_inputs_ptr = if count == 0 { 0 } else { buses };
        b.audio_inputs_count = count as u32;
        b.audio_outputs_ptr = buses + (count * BUS) as u32;
        b.audio_outputs_count = call.outputs.len() as u32;
        b.input_events_ptr = list(call.events.is_empty(), call.events.as_ptr() as u32, far.events);
        b.input_events_count = call.events.len() as u32;
        b.input_params_ptr = list(call.params.is_empty(), call.params.as_ptr() as u32, far.points);
        b.input_params_count = call.params.len() as u32;
        b.input_blob_ptr = list(call.text.is_empty(), call.text.as_ptr() as u32, far.text);
        b.input_blob_size = call.text.len() as u32;
        b.context_ptr = base + core::mem::offset_of!(Arguments, context) as u32;
        b.process_status_flags = 0;

        // SAFETY: the host put functions of these types into the table and sized the far area with `engine_far_size`.
        unsafe {
            let process: Process = transmute(slot.process as usize);
            if !isolated {
                let status = process(slot.inst, base);
                return if status == OK { Ok(a.block.process_status_flags & STATUS_WANTS_SLEEP != 0) } else { Err(status) };
            }
            let (store, pull): (Store8, Pull) = (transmute(slot.store as usize), transmute(slot.pull as usize));
            push(store, slot.far, (&raw const *a).cast(), BUSES + all * (BUS + 8));
            push(store, slot.far + far.events, call.events.as_ptr().cast(), core::mem::size_of_val(call.events));
            push(store, slot.far + far.points, call.params.as_ptr().cast(), core::mem::size_of_val(call.params));
            push(store, slot.far + far.text, call.text.as_ptr(), call.text.len());
            let bytes = call.frames as usize * 4;
            for (i, (_, frame)) in call.inputs.iter().enumerate() {
                for (c, samples) in (**frame).channels.iter().enumerate() {
                    push(store, slot.far + far.audio + (i * 2 + c) as u32 * AUDIO, samples.as_ptr().add(call.offset as usize).cast(), bytes);
                }
            }
            let status = process(slot.inst, slot.far);
            if status != OK {
                return Err(status);
            }
            let mut back = [v128_const_zero(); 8];
            let sides = call.outputs.iter().flat_map(|o| (*o.1).channels.iter_mut());
            for (c, samples) in sides.enumerate() {
                let from = slot.far + far.audio + (count * 2 + c) as u32 * AUDIO;
                let to = samples.as_mut_ptr().add(call.offset as usize);
                let whole = bytes / 128;
                if whole > 0 {
                    pull(to.cast(), from, whole as u32);
                }
                if bytes % 128 != 0 {
                    pull(back.as_mut_ptr(), from + whole as u32 * 128, 1);
                    core::ptr::copy_nonoverlapping(back.as_ptr().cast(), to.add(whole * 32), bytes / 4 - whole * 32);
                }
            }
            const FLAGS: usize = core::mem::offset_of!(SoraotoProcessBlockV1, process_status_flags);
            pull(back.as_mut_ptr(), slot.far + (FLAGS / 128 * 128) as u32, 1);
            let flags = back.as_ptr().cast::<u32>().add(FLAGS % 128 / 4).read();
            Ok(flags & STATUS_WANTS_SLEEP != 0)
        }
    }

    fn reset(&mut self, plugin: usize) {
        let slot = self.slot(plugin).0;
        // SAFETY: as in `process`.
        unsafe {
            if slot.builtin != 0 {
                builtin::reset(slot.builtin - 1, slot.inst as *mut u8);
                return;
            }
            transmute::<usize, Step>(slot.stop as usize)(slot.inst);
            transmute::<usize, Step>(slot.reset as usize)(slot.inst);
            transmute::<usize, Start>(slot.start as usize)(slot.inst);
        }
    }

    fn wait(&mut self, epoch: &AtomicU32, seen: u32) {
        // SAFETY: only workers wait, and an atomic has the layout of its integer.
        unsafe { memory_atomic_wait32(epoch.as_ptr().cast(), seen as i32, -1) };
    }

    fn wake(&mut self, epoch: &AtomicU32) {
        Listener.wake(epoch);
    }
}

/// The audio thread: it takes blocks and wakes the workers, but never runs a plugin or waits.
struct Listener;

impl Platform for Listener {
    fn process(&mut self, _: usize, _: &Call) -> Result<bool, i32> {
        Err(E_BAD_STATE)
    }
    fn reset(&mut self, _: usize) {}
    fn wait(&mut self, _: &AtomicU32, _: u32) {}
    fn wake(&mut self, epoch: &AtomicU32) {
        // SAFETY: an atomic has the layout of its integer.
        unsafe { memory_atomic_notify(epoch.as_ptr().cast(), u32::MAX) };
    }
}

const fn v128_const_zero() -> v128 {
    u32x4(0, 0, 0, 0)
}

impl Host {
    /// SAFETY: one thread uses each index.
    #[allow(clippy::mut_from_ref)]
    unsafe fn thread(&self, i: usize) -> &mut Thread {
        &mut *self.threads[i].get()
    }
    unsafe fn control(&self) -> &mut Thread {
        self.thread(self.threads.len() - 1)
    }
}

/// Reported by `engine_song` and `engine_new` as a negative value.
fn code(e: Error) -> i32 {
    match e {
        Error::Plan(_) => -1,
        Error::Cycle => -2,
        Error::Loop => -3,
    }
}

// Preparation, on one thread.

/// Zeroed bytes in the engine's memory, or 0.
#[no_mangle]
pub extern "C" fn engine_alloc(size: u32, align: u32) -> *mut u8 {
    let Ok(layout) = core::alloc::Layout::from_size_align(size.max(1) as usize, align as usize) else { return core::ptr::null_mut() };
    // SAFETY: the size is not zero. Memory that was freed before may hold old values.
    unsafe { ::alloc::alloc::alloc_zeroed(layout) }
}

#[no_mangle]
pub unsafe extern "C" fn engine_free(p: *mut u8, size: u32, align: u32) {
    ::alloc::alloc::dealloc(p, core::alloc::Layout::from_size_align_unchecked(size.max(1) as usize, align as usize));
}

/// First byte that was never allocated. It does not move while a song plays.
#[no_mangle]
pub extern "C" fn engine_used() -> u32 {
    MEMORY.used()
}

/// Where decoding a plan stopped, for error messages.
#[no_mangle]
pub unsafe extern "C" fn engine_check(plan: *const u8, len: u32) -> i32 {
    Plan::decode(core::slice::from_raw_parts(plan, len as usize)).map_or_else(|at| at as i32, |_| -1)
}

/// Returns the song, or a negative error.
#[no_mangle]
pub unsafe extern "C" fn engine_song(plan: *const u8, len: u32, sample_rate: f64) -> i32 {
    let Ok(plan) = Plan::decode(core::slice::from_raw_parts(plan, len as usize)) else { return -1 };
    match Song::new(plan, sample_rate) {
        Ok(s) => Box::into_raw(Box::new(s)) as i32,
        Err(e) => code(e),
    }
}

#[no_mangle]
pub unsafe extern "C" fn engine_song_free(song: *mut Song) {
    drop(Box::from_raw(song));
}

/// Sample of a beat in a song that does not play yet, without rounding.
#[no_mangle]
pub unsafe extern "C" fn engine_song_sample(song: *const Song, beat: f64) -> f64 {
    (*song).sample(beat)
}
#[no_mangle]
pub unsafe extern "C" fn engine_song_beat(song: *const Song, sample: f64) -> f64 {
    (*song).beat(sample as i64)
}

/// A list of sound that the host has made before, from `count` parts of 24 bytes: the project sample as `i64`, the
/// length, the addresses of the left and the right samples, and the number of the output, where 0 is the main one.
#[no_mangle]
pub unsafe extern "C" fn engine_parts(parts: *const Part, count: u32) -> *mut Parts {
    let parts = if count == 0 { Vec::new() } else { core::slice::from_raw_parts(parts, count as usize).to_vec() };
    Box::into_raw(Box::new(Parts::new(parts)))
}
#[no_mangle]
pub unsafe extern "C" fn engine_parts_free(list: *mut Parts) {
    drop(Box::from_raw(list));
}
/// Gives a list to a plugin of a song that does not play yet.
#[no_mangle]
pub unsafe extern "C" fn engine_song_rendered(song: *mut Song, plugin: u32, list: *const Parts) {
    (*song).set_rendered(plugin as usize, list);
}

/// Gives a song that does not play yet the samples of the file with this number in its clips, at the rate of the engine.
/// Both sides of a mono file have the same address.
#[no_mangle]
pub unsafe extern "C" fn engine_song_sound(song: *mut Song, number: u32, left: *const f32, right: *const f32, frames: u32) {
    (*song).set_sound(number as usize, Sound { channels: [left, right], frames });
}

/// `kind`: 0 events, 1 parameter points, 2 bytes the plugin needs behind `Slot::far` when isolated, 3 bytes of text.
#[no_mangle]
pub unsafe extern "C" fn engine_capacity(song: *const Song, plugin: u32, kind: u32) -> u32 {
    let c = (*song).capacity(plugin as usize);
    match kind {
        0 => c[0] as u32,
        1 => c[1] as u32,
        3 => c[2] as u32,
        _ => Far::new(c, (*song).outputs(plugin as usize)).size,
    }
}

fn info(slots: &Slots) -> Vec<PluginInfo> {
    slots.iter().map(|(s, _)| PluginInfo { latency: s.latency, isolated: s.store != 0 }).collect()
}

/// Consumes the song. `slots` holds one `Slot` per plugin. Returns the engine, or a negative error.
#[no_mangle]
pub unsafe extern "C" fn engine_new(song: *mut Song, slots: *const Slot, workers: u32) -> i32 {
    let song = Box::from_raw(song);
    let slots: Slots = core::slice::from_raw_parts(slots, song.plugins()).iter().enumerate().map(|(i, s)| (*s, Far::new(song.capacity(i), song.outputs(i)))).collect();
    let engine = match Engine::new(*song, &info(&slots), workers as usize) {
        Ok(e) => e,
        Err(e) => return code(e),
    };
    let threads = (0..=workers).map(|_| {
        // SAFETY: these structures are valid when zeroed.
        let mut arguments: Box<Arguments> = Box::new(zeroed());
        arguments.block.size = size_of::<SoraotoProcessBlockV1>() as u32;
        arguments.block.abi_version = ABI_VERSION;
        UnsafeCell::new(Thread { slots: &raw const *slots, arguments })
    });
    let threads = threads.collect();
    Box::into_raw(Box::new(Host { engine, slots: UnsafeCell::new(slots), threads, out: UnsafeCell::new([[0.0; FRAMES]; 2]) })) as i32
}

// Editing, on the control thread. `Engine::prepare` and the functions behind it describe the order.

/// Whether plugin `old` of the playing song can go on as `plugin` of `song`.
#[no_mangle]
pub unsafe extern "C" fn engine_fits(h: *const Host, old: u32, song: *const Song, plugin: u32) -> u32 {
    (*h).engine.fits(old as usize, &*song, plugin as usize) as u32
}

pub struct Prepared {
    next: Next,
    slots: Slots,
}

/// Consumes the song. `reuse` holds for each plugin the one of the playing song that goes on, or -1.
/// The slots of those are not read. Behind them come a count and as many pairs of a plugin and an instance that rings on
/// beside it, as `Engine::prepare` describes. Returns the edit, or a negative error.
#[no_mangle]
pub unsafe extern "C" fn engine_prepare(h: *const Host, song: *mut Song, slots: *const Slot, reuse: *const i32) -> i32 {
    let song = Box::from_raw(song);
    let pairs = reuse.add(song.plugins());
    let ringing: Vec<(usize, usize)> = core::slice::from_raw_parts(pairs.add(1).cast::<[i32; 2]>(), *pairs as usize).iter().map(|p| (p[0] as usize, p[1] as usize)).collect();
    let reuse: Vec<Option<usize>> = core::slice::from_raw_parts(reuse, song.plugins()).iter().map(|r| usize::try_from(*r).ok()).collect();
    let old = &*(*h).slots.get();
    let own = reuse.iter().enumerate().map(|(i, r)| r.map_or_else(|| (*slots.add(i), Far::new(song.capacity(i), song.outputs(i))), |r| old[r]));
    let slots: Slots = own.chain(ringing.iter().map(|(_, r)| old[*r])).collect();
    match (*h).engine.prepare(*song, &info(&slots), &reuse, &ringing) {
        Ok(next) => Box::into_raw(Box::new(Prepared { next, slots })) as i32,
        Err(e) => code(e),
    }
}
#[no_mangle]
pub unsafe extern "C" fn engine_cut(h: *const Host, edit: *const Prepared) -> u32 {
    (*h).engine.cut((*h).control(), &(*edit).next) as u32
}
#[no_mangle]
pub unsafe extern "C" fn engine_reached(h: *const Host) -> u32 {
    (*h).engine.reached() as u32
}
/// Consumes the edit. The output ends `tail` samples after the song.
#[no_mangle]
pub unsafe extern "C" fn engine_swap(h: *const Host, edit: *mut Prepared, tail: f64) {
    let Prepared { next, slots } = *Box::from_raw(edit);
    let end = next.length() + tail as i64;
    (*h).engine.swap(next, end);
    for t in &(*h).threads {
        (*t.get()).slots = &raw const *slots;
    }
    *(*h).slots.get() = slots;
}

// Control thread.

#[no_mangle]
pub unsafe extern "C" fn engine_length(h: *const Host) -> f64 {
    (*h).engine.length() as f64
}
#[no_mangle]
pub unsafe extern "C" fn engine_sample(h: *const Host, beat: f64) -> f64 {
    (*h).engine.sample(beat) as f64
}
#[no_mangle]
pub unsafe extern "C" fn engine_beat(h: *const Host, sample: f64) -> f64 {
    (*h).engine.beat(sample as i64)
}
/// Lets a plugin hear another list, as `Engine::set_rendered` describes.
#[no_mangle]
pub unsafe extern "C" fn engine_rendered(h: *const Host, plugin: u32, list: *const Parts) {
    (*h).engine.set_rendered(plugin as usize, list);
}
/// The only list that a plugin still hears, or 0.
#[no_mangle]
pub unsafe extern "C" fn engine_heard(h: *const Host, plugin: u32) -> *const Parts {
    (*h).engine.heard(plugin as usize)
}
/// A negative `cycle_end` means no loop.
#[no_mangle]
pub unsafe extern "C" fn engine_start(h: *const Host, at: f64, cycle_start: f64, cycle_end: f64, blocks: u32) -> i32 {
    let cycle = (cycle_end >= 0.0).then_some((cycle_start as i64, cycle_end as i64));
    (*h).engine.start((*h).control(), at as i64, cycle, blocks).map_or_else(code, |_| 0)
}
#[no_mangle]
pub unsafe extern "C" fn engine_park(h: *const Host) {
    (*h).engine.park((*h).control())
}
#[no_mangle]
pub unsafe extern "C" fn engine_parked(h: *const Host) -> u32 {
    (*h).engine.parked() as u32
}
#[no_mangle]
pub unsafe extern "C" fn engine_stop(h: *const Host) {
    (*h).engine.stop((*h).control())
}
#[no_mangle]
pub unsafe extern "C" fn engine_fade_out(h: *const Host) {
    (*h).engine.fade_out()
}
#[no_mangle]
pub unsafe extern "C" fn engine_faded(h: *const Host) -> u32 {
    (*h).engine.faded() as u32
}
#[no_mangle]
pub unsafe extern "C" fn engine_assume_faded(h: *const Host) {
    (*h).engine.assume_faded()
}
#[no_mangle]
pub unsafe extern "C" fn engine_set_lead(h: *const Host, blocks: u32) {
    (*h).engine.set_lead((*h).control(), blocks)
}
/// `audible` holds one byte per track of the plan.
#[no_mangle]
pub unsafe extern "C" fn engine_set_audible(h: *const Host, audible: *const u8) {
    (*h).engine.set_audible(|t| *audible.add(t) != 0)
}
/// Writes position, finished, underruns, faults, failed plugin or -1, broken.
#[no_mangle]
pub unsafe extern "C" fn engine_status(h: *const Host, out: *mut [f64; 6]) {
    let s = (*h).engine.status();
    *out = [s.position as f64, s.finished as u32 as f64, s.underruns as f64, s.faults as f64, s.faulty.map_or(-1.0, |p| p as f64), s.broken as u32 as f64];
}
#[no_mangle]
pub unsafe extern "C" fn engine_meter(h: *const Host, channel: u32, blocks: u32, out: *mut [f32; 2]) {
    *out = (*h).engine.meter(channel as usize, blocks);
}
/// Keeps the sound of a channel after its fader for `engine_kept`, or of none for a negative number.
#[no_mangle]
pub unsafe extern "C" fn engine_look(h: *const Host, channel: i32) {
    (*h).engine.look(usize::try_from(channel).ok())
}
/// Writes the last blocks that were heard, at most 64: for each one 128 left and 128 right samples.
#[no_mangle]
pub unsafe extern "C" fn engine_kept(h: *const Host, blocks: u32, out: *mut [f32; 2 * FRAMES]) {
    (*h).engine.kept(core::slice::from_raw_parts_mut(out, blocks.min(SEEN) as usize))
}

/// Audio thread. Returns 128 left and 128 right samples, or 0 when no block is ready. Never waits.
#[no_mangle]
pub unsafe extern "C" fn engine_pull(h: *const Host) -> *const f32 {
    let out = &mut *(*h).out.get();
    let ready = (*h).engine.pull(&mut Listener, out);
    if ready {
        out.as_ptr().cast()
    } else {
        core::ptr::null()
    }
}

/// Instead of an audio thread, before `engine_pull`: the block of a tap that belongs to the next one, or 0 when it is not
/// ready. It is valid until that call.
#[no_mangle]
pub unsafe extern "C" fn engine_tap(h: *const Host, tap: u32) -> *const f32 {
    (*h).engine.tap(tap as usize).map_or(core::ptr::null(), |b| b.as_ptr().cast())
}

// Worker threads.

/// Returns after `engine_stop`. Never calls JavaScript.
#[no_mangle]
pub unsafe extern "C" fn engine_work(h: *const Host, worker: u32) {
    (*h).engine.work((*h).thread(worker as usize), worker as usize)
}
/// Instead of `engine_work`, for a page whose threads cannot share memory: computes a little on the control thread, as
/// worker `worker`, and returns 0 when there is nothing to do. Never waits.
#[no_mangle]
pub unsafe extern "C" fn engine_step(h: *const Host, worker: u32) -> u32 {
    (*h).engine.step((*h).thread(worker as usize), worker as usize) as u32
}
/// Blocks that `engine_pull` can take now, for the thread that calls it.
#[no_mangle]
pub unsafe extern "C" fn engine_available(h: *const Host) -> u32 {
    (*h).engine.available()
}
/// After `engine_work` or `engine_step` trapped. Returns 1 when the thread may call it again.
#[no_mangle]
pub unsafe extern "C" fn engine_recover(h: *const Host, worker: u32) -> u32 {
    (*h).engine.recover((*h).thread(worker as usize), worker as usize) as u32
}

/// Used by the relays only.
#[no_mangle]
pub unsafe extern "C" fn engine_store8(p: *mut v128, a: v128, b: v128, c: v128, d: v128, e: v128, f: v128, g: v128, h: v128) {
    for (i, v) in [a, b, c, d, e, f, g, h].into_iter().enumerate() {
        v128_store(p.add(i), v);
    }
}

const _: () = assert!(size_of::<Part>() == 24);
const _: () = assert!(size_of::<Frame>() % 64 == 0 && core::mem::offset_of!(Frame, channels) == 0);
