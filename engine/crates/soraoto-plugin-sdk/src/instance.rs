use crate::{
    audio::{Buses, StereoBus},
    config::Config,
    params::{clamp01, constant, Automation, Track},
    Audio, Event, Metadata, Plugin,
};
use core::{
    mem::{align_of, size_of},
    ops::{Deref, DerefMut},
};
use soraoto_plugin_abi::{
    abi::*,
    cbor::{Reader, Writer},
};

/// A slice inside the instance block. Valid as long as the instance.
pub struct Buffer<T> {
    pointer: *mut T,
    len: usize,
}

// SAFETY: a buffer uniquely owns its range, and the Host never uses one instance from two threads at once.
unsafe impl<T: Send> Send for Buffer<T> {}

impl<T> Deref for Buffer<T> {
    type Target = [T];
    #[inline(always)]
    fn deref(&self) -> &[T] {
        // SAFETY: `Heap::take` handed out this range exactly once.
        unsafe { core::slice::from_raw_parts(self.pointer, self.len) }
    }
}
impl<T> DerefMut for Buffer<T> {
    #[inline(always)]
    fn deref_mut(&mut self) -> &mut [T] {
        // SAFETY: as in `deref`.
        unsafe { core::slice::from_raw_parts_mut(self.pointer, self.len) }
    }
}

mod sealed {
    /// Types for which all-zero bytes are a value.
    pub trait Zeroed: Copy {}
    impl Zeroed for f32 {}
    impl Zeroed for f64 {}
    impl Zeroed for u8 {}
    impl Zeroed for u16 {}
    impl Zeroed for u32 {}
    impl Zeroed for i32 {}
    impl Zeroed for u64 {}
    impl<T: Zeroed, const N: usize> Zeroed for [T; N] {}
}

/// Hands out the bytes declared by `Plugin::heap_bytes`, only while the plugin is built.
pub struct Heap {
    pub(crate) at: *mut u8,
    pub(crate) left: usize,
}

impl Heap {
    /// Bytes `take::<T>(len)` uses. Add these up in `Plugin::heap_bytes`.
    pub const fn bytes<T>(len: usize) -> usize {
        (len * size_of::<T>()).next_multiple_of(16)
    }

    /// Zeroed, 16-byte aligned buffer. Panics when the plugin declared too few bytes.
    pub fn take<T: sealed::Zeroed>(&mut self, len: usize) -> Buffer<T> {
        let bytes = Self::bytes::<T>(len);
        assert!(bytes <= self.left && align_of::<T>() <= 16);
        let pointer = self.at.cast();
        // SAFETY: the range is inside the heap and used once.
        self.at = unsafe { self.at.add(bytes) };
        self.left -= bytes;
        Buffer { pointer, len }
    }
}

const ALIGN: usize = 64;

#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u32)]
enum State {
    // The zeroed block of an instance that does not exist.
    Absent = 0,
    Initialized,
    Configured,
    Active,
    Processing,
}

#[repr(C, align(64))]
struct Header {
    state: State,
    size: u32,
    config_capacity: u32,
    config_len: u32,
}

/// Offsets inside the instance block: header, plugin, configuration, parameter tracks, heap.
struct Parts {
    plugin: usize,
    config: usize,
    tracks: usize,
    heap: usize,
    size: usize,
}

impl Parts {
    fn new<P: Plugin>(config_capacity: usize, heap_bytes: usize) -> Option<Self> {
        const { assert!(align_of::<P>() <= ALIGN) };
        let up = |v: usize| v.checked_next_multiple_of(ALIGN);
        let plugin = size_of::<Header>();
        let config = up(plugin.checked_add(size_of::<P>())?)?;
        let tracks = up(config.checked_add(config_capacity)?)?;
        let heap = up(tracks.checked_add(P::METADATA.params.len().max(1) * size_of::<Track>())?)?;
        let size = up(heap.checked_add(heap_bytes)?)?;
        (size <= i32::MAX as usize).then_some(Self { plugin, config, tracks, heap, size })
    }
}

/// Room for a later CONFIGURE that names more buses or a longer host name.
fn config_capacity(len: usize) -> usize {
    len.next_multiple_of(ALIGN).max(2048)
}

struct Instance<P: Plugin> {
    base: *mut u8,
    parts: Parts,
    _plugin: core::marker::PhantomData<P>,
}

impl<P: Plugin> Instance<P> {
    /// # Safety
    /// `base` is null or a block that `create` was called on, not in use by another call.
    unsafe fn open(base: *mut u8) -> Option<Self> {
        if base.is_null() || base as usize % ALIGN != 0 || (*base.cast::<Header>()).state == State::Absent {
            return None;
        }
        let parts = Parts::new::<P>((*base.cast::<Header>()).config_capacity as usize, 0)?;
        Some(Self { base, parts, _plugin: core::marker::PhantomData })
    }
    fn header(&mut self) -> &mut Header {
        // SAFETY: `open` checked the block; the header is initialised by `create`.
        unsafe { &mut *self.base.cast() }
    }
    fn state(&mut self) -> State {
        self.header().state
    }
    /// The plugin exists from CONFIGURE on.
    fn plugin(&mut self) -> &mut P {
        debug_assert!(self.state() >= State::Configured);
        // SAFETY: callers check the state; the part offsets do not overlap.
        unsafe { &mut *self.base.add(self.parts.plugin).cast() }
    }
    fn config(&mut self) -> &'static [u8] {
        let len = self.header().config_len as usize;
        // SAFETY: only `configure` writes this range, after the last use of the slice.
        unsafe { core::slice::from_raw_parts(self.base.add(self.parts.config), len) }
    }
    fn tracks(&mut self) -> &'static mut [Track] {
        // SAFETY: the range does not overlap the plugin, and only one caller holds it at a time.
        unsafe { core::slice::from_raw_parts_mut(self.base.add(self.parts.tracks).cast(), P::METADATA.params.len()) }
    }
    fn step(&mut self, from: State, to: State) -> i32 {
        if self.state() != from {
            return E_BAD_STATE;
        }
        self.header().state = to;
        OK
    }
    fn set_value(&mut self, index: usize, normalized: f32) {
        self.tracks()[index].value = normalized;
        self.plugin().set_param(index, constant(P::METADATA.params[index].plain(normalized)));
    }

    unsafe fn configure(&mut self, request: &[u8]) -> i32 {
        let config = match Config::parse(request) {
            Ok(c) => c,
            Err(e) => return e,
        };
        let heap_bytes = P::heap_bytes(&config);
        let fits = Parts::new::<P>(self.header().config_capacity as usize, heap_bytes).is_some_and(|p| p.size <= self.header().size as usize);
        if request.len() > self.header().config_capacity as usize || !fits {
            return E_INCOMPATIBLE_LAYOUT;
        }
        let rebuild = match self.state() {
            State::Initialized => true,
            _ => Config::parse(self.config()).map_or(true, |old| old.fixed != config.fixed),
        };
        if rebuild && self.state() == State::Active {
            return E_BAD_STATE;
        }
        core::ptr::copy(request.as_ptr(), self.base.add(self.parts.config), request.len());
        self.header().config_len = request.len() as u32;
        if rebuild {
            let heap = self.base.add(self.parts.heap);
            core::ptr::write_bytes(heap, 0, heap_bytes);
            let plugin = P::new(&config, &mut Heap { at: heap, left: heap_bytes });
            self.base.add(self.parts.plugin).cast::<P>().write(plugin);
            self.header().state = State::Configured;
            for (i, p) in P::METADATA.params.iter().enumerate() {
                self.set_value(i, p.default);
            }
        }
        OK
    }

    fn load_preset(&mut self, id: u32) -> i32 {
        let Some((_, values)) = P::METADATA.presets.iter().find(|p| p.0 == id) else { return E_INVALID_ARGUMENT };
        for (i, v) in values.iter().enumerate() {
            self.set_value(i, *v);
        }
        OK
    }

    fn set_values(&mut self, request: &[u8]) -> i32 {
        // Validate everything first: the request applies as a whole or not at all.
        for apply in [false, true] {
            let done = each_value(request, |id, value| {
                let index = P::METADATA.index_of(id).filter(|i| !P::METADATA.params[*i].read_only)?;
                if apply {
                    self.set_value(index, value);
                }
                Some(())
            });
            if done.is_none() {
                return E_INVALID_ARGUMENT;
            }
        }
        OK
    }

    fn write_snapshot(&mut self, w: &mut Writer) {
        let params = P::METADATA.params;
        w.map(1);
        w.text("values");
        w.array(params.iter().filter(|p| !p.read_only).count());
        for (p, t) in params.iter().zip(self.tracks()).filter(|(p, _)| !p.read_only) {
            w.map(2);
            w.text("parameter_id");
            w.u32(p.id);
            w.text("value");
            w.map(2);
            w.text("kind");
            w.text("numeric");
            w.text("normalized");
            w.f64(t.value as f64);
        }
    }
}

/// Calls `f(id, normalized)` for each entry of a `ParameterValueUpdateV1`. `None` when invalid.
fn each_value(request: &[u8], mut f: impl FnMut(u32, f32) -> Option<()>) -> Option<()> {
    let mut r = Reader::new(request);
    let mut map = r.map()?;
    if r.next_key(&mut map)?? != b"values" {
        return None;
    }
    let count = r.array()?;
    let list = r.clone();
    for i in 0..count {
        let (id, value) = entry(&mut r)?;
        let mut earlier = list.clone();
        for _ in 0..i {
            if entry(&mut earlier)?.0 == id {
                return None;
            }
        }
        f(id, value)?;
    }
    (r.next_key(&mut map)?.is_none() && r.at_end()).then_some(())
}

fn entry(r: &mut Reader) -> Option<(u32, f32)> {
    let (mut id, mut value, mut numeric) = (None, None, false);
    let mut map = r.map()?;
    while let Some(key) = r.next_key(&mut map)? {
        match key {
            b"parameter_id" => id = Some(r.u32()?),
            // Every SDK parameter is plugin-global.
            b"unit_id" => r.null()?,
            b"value" => {
                let mut inner = r.map()?;
                while let Some(key) = r.next_key(&mut inner)? {
                    match key {
                        b"kind" => numeric = r.text()? == b"numeric",
                        b"normalized" => value = r.f64().filter(|v| (0.0..=1.0).contains(v)),
                        _ => return None,
                    }
                }
            }
            _ => return None,
        }
    }
    numeric.then_some((id?, clamp01(value?)))
}

/// Reads a map that holds exactly the given `UInt32` fields.
fn u32_fields<const N: usize>(request: &[u8], names: [&[u8]; N]) -> Option<[u32; N]> {
    let mut r = Reader::new(request);
    let mut map = r.map()?;
    let mut out = [None; N];
    while let Some(key) = r.next_key(&mut map)? {
        if let Some(i) = names.iter().position(|n| *n == key) {
            out[i] = Some(r.u32()?);
        } else if key.starts_with(b"x-") {
            r.item()?;
        } else {
            return None;
        }
    }
    if !r.at_end() || out.contains(&None) {
        return None;
    }
    Some(out.map(|v| v.unwrap_or(0)))
}

unsafe fn array<'a, T>(pointer: u32, count: u32) -> Result<&'a [T], i32> {
    match (pointer, count) {
        (_, 0) => Ok(&[]),
        (0, _) => Err(E_INVALID_ARGUMENT),
        _ if pointer as usize % align_of::<T>() != 0 => Err(E_INVALID_ARGUMENT),
        _ => Ok(core::slice::from_raw_parts(pointer as usize as *const T, count as usize)),
    }
}

fn in_order(mut offsets: impl Iterator<Item = u32>, end: u32) -> bool {
    offsets.try_fold(0, |last, o| (o >= last && o < end).then_some(o)).is_some()
}

fn decode(e: &SoraotoRealtimeEventV1) -> Option<Event> {
    Some(match e.kind {
        event_kind::NOTE_ON => Event::NoteOn {
            id: e.event_id,
            pitch: e.f64_at(24) as f32,
            velocity: e.f32_at(32),
            channel: e.u16_at(40),
            articulation: e.u32_at(44),
            length: e.u32_at(48),
        },
        event_kind::NOTE_OFF => Event::NoteOff { id: e.event_id, velocity: e.f32_at(32) },
        event_kind::NOTE_EXPRESSION => Event::Expression { id: e.event_id, expression: e.u32_at(24), value: e.f64_at(32) },
        event_kind::CONTROLLER => Event::Controller { id: e.u32_at(24), channel: e.u16_at(28), value: e.f64_at(32) },
        _ => return None,
    })
}

/// The bodies of the ABI exports. Use them through `export_plugin!`.
#[allow(clippy::missing_safety_doc)]
pub mod raw {
    use super::*;

    unsafe fn request<'a>(pointer: *const u8, len: u32) -> &'a [u8] {
        if pointer.is_null() || len > i32::MAX as u32 {
            &[]
        } else {
            core::slice::from_raw_parts(pointer, len as usize)
        }
    }

    unsafe fn parts<P: Plugin>(config: &[u8]) -> Result<Parts, i32> {
        let parsed = Config::parse(config)?;
        Parts::new::<P>(config_capacity(config.len()), P::heap_bytes(&parsed)).ok_or(E_OUT_OF_MEMORY)
    }

    pub unsafe fn layout<P: Plugin>(config: *const u8, len: u32, out: *mut SoraotoInstanceLayoutV1) -> i32 {
        if out.is_null() {
            return E_INVALID_ARGUMENT;
        }
        match parts::<P>(request(config, len)) {
            Ok(p) => {
                out.write(SoraotoInstanceLayoutV1 { size: p.size as u32, align: ALIGN as u32 });
                OK
            }
            Err(e) => e,
        }
    }

    pub unsafe fn create<P: Plugin>(inst: *mut u8, config: *const u8, len: u32) -> i32 {
        if inst.is_null() || inst as usize % ALIGN != 0 {
            return E_INVALID_ARGUMENT;
        }
        if (*inst.cast::<Header>()).state != State::Absent {
            return E_BAD_STATE;
        }
        match parts::<P>(request(config, len)) {
            Ok(p) => {
                inst.cast::<Header>().write(Header { state: State::Initialized, size: p.size as u32, config_capacity: config_capacity(len as usize) as u32, config_len: 0 });
                OK
            }
            Err(e) => e,
        }
    }

    pub unsafe fn destroy<P: Plugin>(inst: *mut u8) {
        if let Some(mut i) = Instance::<P>::open(inst).filter(|i| (*i.base.cast::<Header>()).state <= State::Configured) {
            i.header().state = State::Absent;
        }
    }

    pub unsafe fn control<P: Plugin>(inst: *mut u8, op: i32, req: *const u8, req_len: u32, res: *mut u8, capacity: u32) -> i32 {
        let Some(mut i) = Instance::<P>::open(inst) else { return E_BAD_STATE };
        let state = i.state();
        if state == State::Processing {
            return E_BAD_STATE;
        }
        let m: &'static Metadata = P::METADATA;
        let req = request(req, req_len);
        let query = matches!(op, opcode::GET_DESCRIPTOR | opcode::GET_ACTIVE_CONFIG | opcode::GET_PARAMETER_SNAPSHOT | opcode::GET_PROGRAM_INFO);
        let needs_configured = !matches!(op, opcode::GET_DESCRIPTOR | opcode::CONFIGURE | opcode::GET_PARAMETER_SNAPSHOT | opcode::GET_PROGRAM_INFO);
        let known = query || matches!(op, opcode::CONFIGURE | opcode::SET_PARAMETER_VALUES | opcode::LOAD_FACTORY_PRESET | opcode::LOAD_PROGRAM);
        if !known {
            return E_UNSUPPORTED;
        }
        if needs_configured && state < State::Configured {
            return E_BAD_STATE;
        }
        if res.is_null() != (capacity == 0) || (!query && capacity != 0) || capacity > i32::MAX as u32 {
            return E_INVALID_ARGUMENT;
        }
        match op {
            opcode::CONFIGURE => return i.configure(req),
            opcode::SET_PARAMETER_VALUES => return i.set_values(req),
            opcode::LOAD_FACTORY_PRESET if m.presets.is_empty() => return E_UNSUPPORTED,
            opcode::LOAD_FACTORY_PRESET => return u32_fields(req, [b"preset_id"]).map_or(E_INVALID_ARGUMENT, |[id]| i.load_preset(id)),
            opcode::GET_PROGRAM_INFO | opcode::LOAD_PROGRAM if m.programs.is_empty() => return E_UNSUPPORTED,
            _ => {}
        }
        let mut program: &[u8] = &[];
        if matches!(op, opcode::GET_PROGRAM_INFO | opcode::LOAD_PROGRAM) {
            let found = u32_fields(req, [b"program_list_id", b"program_id"]).and_then(|[list, id]| m.programs.iter().find(|p| p.0 == list && p.1 == id));
            let Some((_, id, info)) = found else { return E_INVALID_ARGUMENT };
            if op == opcode::LOAD_PROGRAM {
                return i.load_preset(*id);
            }
            program = info;
        } else if req != [0xf6] {
            return E_INVALID_ARGUMENT;
        }
        let write = |i: &mut Instance<P>, w: &mut Writer| match op {
            opcode::GET_DESCRIPTOR => w.raw(m.descriptor),
            opcode::GET_ACTIVE_CONFIG => w.raw(i.config()),
            opcode::GET_PROGRAM_INFO => w.raw(program),
            _ => i.write_snapshot(w),
        };
        let mut count = Writer::new(None);
        write(&mut i, &mut count);
        let need = count.len();
        if need <= capacity as usize {
            write(&mut i, &mut Writer::new(Some(core::slice::from_raw_parts_mut(res, need))));
        }
        need as i32
    }

    unsafe fn step<P: Plugin>(inst: *mut u8, from: State, to: State) -> i32 {
        Instance::<P>::open(inst).map_or(E_BAD_STATE, |mut i| i.step(from, to))
    }
    pub unsafe fn activate<P: Plugin>(inst: *mut u8) -> i32 {
        step::<P>(inst, State::Configured, State::Active)
    }
    pub unsafe fn deactivate<P: Plugin>(inst: *mut u8) {
        step::<P>(inst, State::Active, State::Configured);
    }
    pub unsafe fn start_processing<P: Plugin>(inst: *mut u8) -> i32 {
        step::<P>(inst, State::Active, State::Processing)
    }
    pub unsafe fn stop_processing<P: Plugin>(inst: *mut u8) {
        step::<P>(inst, State::Processing, State::Active);
    }
    pub unsafe fn reset<P: Plugin>(inst: *mut u8) {
        if let Some(mut i) = Instance::<P>::open(inst).filter(|i| (*i.base.cast::<Header>()).state == State::Active) {
            i.plugin().reset();
        }
    }
    pub unsafe fn latency<P: Plugin>(inst: *mut u8) -> i32 {
        configured::<P>(inst).map_or(0, |mut i| i.plugin().latency())
    }
    pub unsafe fn tail<P: Plugin>(inst: *mut u8) -> i64 {
        configured::<P>(inst).map_or(0, |mut i| i.plugin().tail())
    }
    unsafe fn configured<P: Plugin>(inst: *mut u8) -> Option<Instance<P>> {
        Instance::open(inst).filter(|i| (*i.base.cast::<Header>()).state >= State::Configured)
    }

    pub unsafe fn process<P: Plugin>(inst: *mut u8, block: *mut SoraotoProcessBlockV1) -> i32 {
        let Some(mut i) = Instance::<P>::open(inst).filter(|i| (*i.base.cast::<Header>()).state == State::Processing) else { return E_BAD_STATE };
        if block.is_null() || (*block).size < size_of::<SoraotoProcessBlockV1>() as u32 || (*block).abi_version >> 16 != ABI_VERSION >> 16 {
            return E_INVALID_ARGUMENT;
        }
        let b = &mut *block;
        run(&mut i, b).map_or_else(|e| e, |_| OK)
    }

    /// `process` for an engine that links the plugin: no ABI structures and no function table. All buses are stereo.
    /// Returns whether the plugin stays silent until it receives something.
    pub unsafe fn process_linked<P: Plugin>(inst: *mut u8, frames: u32, inputs: &[StereoBus], output: StereoBus, events: &[SoraotoRealtimeEventV1], points: &[SoraotoParameterPointV1]) -> Result<bool, i32> {
        let mut i = Instance::<P>::open(inst).filter(|i| (*i.base.cast::<Header>()).state == State::Processing).ok_or(E_BAD_STATE)?;
        segments(&mut i, frames, Buses::Stereo(inputs), Buses::Stereo(&[output]), events, points)?;
        let silent = output.channels.iter().all(|c| soraoto_dsp::simd::is_silent(core::slice::from_raw_parts(*c, frames as usize)));
        Ok(silent && i.plugin().can_sleep())
    }

    /// Splits the call at events and parameter points.
    unsafe fn segments<P: Plugin>(i: &mut Instance<P>, frames: u32, inputs: Buses, outputs: Buses, events: &[SoraotoRealtimeEventV1], points: &[SoraotoParameterPointV1]) -> Result<(), i32> {
        // Offset 0 is the only one a zero-frame flush can carry.
        let last = frames.max(1);
        if !in_order(events.iter().map(|e| e.sample_offset), last) || !in_order(points.iter().map(|p| p.sample_offset), last) {
            return Err(E_INVALID_ARGUMENT);
        }
        let mut automation = Automation::new(P::METADATA, points, i.tracks());
        let plugin = i.plugin();
        let mut pending = events.iter().peekable();
        let mut start = 0;
        loop {
            let end = pending.clone().map(|e| e.sample_offset).find(|o| *o > start).unwrap_or(frames);
            let end = automation.begin_segment(plugin, start, end);
            while let Some(e) = pending.next_if(|e| e.sample_offset <= start) {
                if let Some(event) = decode(e) {
                    plugin.event(event);
                }
            }
            if end > start {
                plugin.process(&mut Audio { inputs, outputs, offset: start as usize, frames: (end - start) as usize });
            }
            start = end;
            if start >= frames {
                return Ok(());
            }
        }
    }

    unsafe fn run<P: Plugin>(i: &mut Instance<P>, b: &mut SoraotoProcessBlockV1) -> Result<(), i32> {
        let frames = b.num_frames;
        let inputs: &[SoraotoAudioBusBufferV1] = array(b.audio_inputs_ptr, b.audio_inputs_count)?;
        let outputs: &mut [SoraotoAudioBusBufferV1] = match array::<SoraotoAudioBusBufferV1>(b.audio_outputs_ptr, b.audio_outputs_count)? {
            [] => &mut [],
            o => core::slice::from_raw_parts_mut(o.as_ptr().cast_mut(), o.len()),
        };
        let events: &[SoraotoRealtimeEventV1] = array(b.input_events_ptr, b.input_events_count)?;
        let points: &[SoraotoParameterPointV1] = array(b.input_params_ptr, b.input_params_count)?;
        b.output_events_count = 0;
        b.output_params_count = 0;
        b.output_blob_size = 0;
        b.asset_requests_count = 0;
        b.host_requests_count = 0;
        b.data_exchange_packets_count = 0;
        segments(i, frames, Buses::Abi(inputs), Buses::Abi(outputs), events, points)?;

        let mut silent = true;
        for bus in outputs {
            bus.silence_mask = 0;
            for (c, p) in array::<u32>(bus.channels_ptr, bus.channel_count.min(64))?.iter().enumerate() {
                if soraoto_dsp::simd::is_silent(array(*p, frames)?) {
                    bus.silence_mask |= 1 << c;
                } else {
                    silent = false;
                }
            }
        }
        b.process_status_flags = if silent && i.plugin().can_sleep() { STATUS_WANTS_SLEEP } else { 0 };
        Ok(())
    }
}
