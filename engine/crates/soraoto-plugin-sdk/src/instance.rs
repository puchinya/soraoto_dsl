use crate::{
    audio::{Buses, StereoBus},
    config::Config,
    params::{clamp01, constant, Automation, Track},
    Audio, Event, Lyric, Metadata, Plugin, Target,
};
use core::{
    mem::{align_of, size_of},
    ops::{Deref, DerefMut},
};
use soraoto_dsp::Zeroed;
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

    /// Bytes that are left. An editor has `Config::spare_bytes` more than the plugin declared.
    pub fn rest(&self) -> usize {
        self.left
    }

    /// Zeroed, 16-byte aligned buffer. Panics when the plugin declared too few bytes.
    pub fn take<T: Zeroed>(&mut self, len: usize) -> Buffer<T> {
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

fn heap_bytes<P: Plugin>(config: &Config) -> usize {
    P::heap_bytes(config).saturating_add(config.spare_bytes as usize)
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
        let heap_bytes = heap_bytes::<P>(&config);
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

/// The letters of a lyric lie in `text`. `None` when they do not.
fn lyric<'a>(e: &SoraotoRealtimeEventV1, text: &'a [u8]) -> Option<Lyric<'a>> {
    let part = |at: usize| {
        let (from, len) = (e.u32_at(at) as usize, e.u32_at(at + 4) as usize);
        core::str::from_utf8(text.get(from..from.checked_add(len)?)?).ok()
    };
    let flags = e.u32_at(60);
    Some(Lyric {
        note: e.event_id,
        group: e.u32_at(24) as u64 | (e.u32_at(28) as u64) << 32,
        surface: part(32)?,
        reading: part(40)?,
        language: part(48)?,
        index: e.u16_at(56),
        count: e.u16_at(58),
        word_after: flags & 1 != 0,
        phrase_start: flags & 2 != 0,
        phrase_end: flags & 4 != 0,
    })
}

/// Writes an answer, or only returns its size when it does not fit. `write` runs twice.
unsafe fn answer(res: *mut u8, capacity: u32, mut write: impl FnMut(&mut Writer)) -> i32 {
    let mut count = Writer::new(None);
    write(&mut count);
    let need = count.len();
    if need > i32::MAX as usize {
        return E_OUT_OF_MEMORY;
    }
    if need <= capacity as usize {
        write(&mut Writer::new(Some(core::slice::from_raw_parts_mut(res, need))));
    }
    need as i32
}

/// Largest state, and the most that `GET_FILE` gives at once.
const MEBIBYTE: usize = 1 << 20;

/// Whether an argument of a command has its declared type.
fn argument(r: &mut Reader, kind: &str) -> Option<()> {
    match kind {
        "bool" => drop(r.bool()?),
        "int" if !r.is_float() => drop(r.number()?),
        "float" => drop(r.f64()?),
        "string" => drop(r.text()?),
        "bytes" => drop(r.bytes()?),
        "files" => {
            for _ in 0..r.array()? {
                let mut map = r.map()?;
                let mut seen = 0;
                while let Some(key) = r.next_key(&mut map)? {
                    match key {
                        b"name" | b"slot" | b"uri" => drop(r.text()?),
                        b"size" => drop(r.u64()?),
                        _ => return None,
                    }
                    seen += 1;
                }
                (seen == 4).then_some(())?;
            }
        }
        _ => return None,
    }
    Some(())
}

impl<P: Plugin> Instance<P> {
    /// The operations of §70.4.
    unsafe fn extra(&mut self, op: i32, req: &[u8], res: *mut u8, capacity: u32) -> i32 {
        use opcode::*;
        let m: &'static Metadata = P::METADATA;
        let state = self.state();
        let query = matches!(op, GET_STATE | CHECK_STATE | LIST_FILES | GET_FILE | GET_UI_OUTPUT);
        let has = match op {
            GET_STATE | SET_STATE | CHECK_STATE => m.state[0] || m.state[1],
            LIST_FILES | GET_FILE | SET_FILE => m.files,
            RUN_COMMAND => !m.commands.is_empty(),
            UI_EVENTS => m.canvases || m.writes,
            _ => m.canvases || m.writes || !m.commands.is_empty(),
        };
        if !has {
            return E_UNSUPPORTED;
        }
        if state < State::Configured && op != CHECK_STATE {
            return E_BAD_STATE;
        }
        if res.is_null() != (capacity == 0) || (!query && capacity != 0) || capacity > i32::MAX as u32 {
            return E_INVALID_ARGUMENT;
        }
        let editor = state >= State::Configured && Config::parse(self.config()).is_ok_and(|c| c.editor);
        if matches!(op, RUN_COMMAND | UI_EVENTS | GET_UI_OUTPUT) && !editor {
            return E_BAD_STATE;
        }

        let mut fields: [Option<&[u8]>; 8] = [None; 8];
        const NAMES: [&[u8]; 8] = [b"target", b"state", b"name", b"size", b"uri", b"offset", b"length", b"slot"];
        const EVENTS: [&[u8]; 3] = [b"id", b"arguments", b"events"];
        let mut more: [Option<&[u8]>; 3] = [None; 3];
        let wanted: (&[usize], &[usize]) = match op {
            GET_STATE => (&[0], &[]),
            SET_STATE | CHECK_STATE => (&[0, 1], &[]),
            GET_FILE => (&[2, 5, 6], &[]),
            SET_FILE => (&[2, 3, 4], &[]),
            RUN_COMMAND => (&[], &[0, 1]),
            UI_EVENTS => (&[], &[2]),
            _ => (&[], &[]),
        };
        if wanted.0.is_empty() && wanted.1.is_empty() {
            if req != [0xf6] {
                return E_INVALID_ARGUMENT;
            }
        } else {
            let mut r = Reader::new(req);
            let read = (|| {
                let mut map = r.map()?;
                while let Some(key) = r.next_key(&mut map)? {
                    let at = NAMES.iter().position(|n| *n == key).filter(|i| wanted.0.contains(i) || (matches!(op, SET_FILE | GET_FILE) && *i == 7));
                    let other = EVENTS.iter().position(|n| *n == key).filter(|i| wanted.1.contains(i));
                    let value = r.item()?;
                    match (at, other) {
                        (Some(i), _) => fields[i] = Some(value),
                        (_, Some(i)) => more[i] = Some(value),
                        _ if key.starts_with(b"x-") => {}
                        _ => return None,
                    }
                }
                let all = wanted.0.iter().all(|i| fields[*i].is_some()) && wanted.1.iter().all(|i| more[*i].is_some());
                (all && r.at_end()).then_some(())
            })();
            if read.is_none() {
                return E_INVALID_ARGUMENT;
            }
        }
        let text = |v: Option<&'static [u8]>| core::str::from_utf8(Reader::new(v?).text()?).ok();
        // SAFETY: the request outlives this call, and nothing keeps the parts of it.
        let longer = |v: Option<&[u8]>| unsafe { core::mem::transmute::<Option<&[u8]>, Option<&'static [u8]>>(v) };
        let number = |v: Option<&[u8]>| Reader::new(v?).u64();
        let [target, value, name, size, uri, offset, length, slot] = fields;
        let done = |r: Result<(), i32>| r.err().unwrap_or(OK);

        match op {
            GET_STATE | SET_STATE | CHECK_STATE => {
                let target = match text(longer(target)) {
                    Some("song") if m.state[0] => Target::Song,
                    Some("user") if m.state[1] => Target::User,
                    Some("song" | "user") => return E_UNSUPPORTED,
                    _ => return E_INVALID_ARGUMENT,
                };
                if target == Target::User && !editor && op != CHECK_STATE {
                    return E_BAD_STATE;
                }
                if op == GET_STATE {
                    return answer(res, capacity, |w| {
                        w.map(1);
                        w.text("state");
                        self.plugin().write_state(target, w);
                    });
                }
                let value = value.unwrap_or(&[]);
                if value.len() > MEBIBYTE || Reader::new(value).map().is_none() {
                    return E_INVALID_ARGUMENT;
                }
                let mut problems = 0;
                P::check_state(target, value, &mut |_, _| problems += 1);
                if op == SET_STATE {
                    return if problems > 0 { E_INVALID_ARGUMENT } else { done(self.plugin().set_state(target, value)) };
                }
                answer(res, capacity, |w| {
                    w.map(1);
                    w.text("problems");
                    w.array(problems);
                    P::check_state(target, value, &mut |path, message| {
                        w.map(2);
                        w.text("message");
                        w.text(message);
                        w.text("path");
                        w.text(path);
                    });
                })
            }
            LIST_FILES => {
                let mut count = 0;
                self.plugin().files(&mut |_, _, _| count += 1);
                self.plugin().slot_files(&mut |_, _, _| count += 1);
                answer(res, capacity, |w| {
                    w.map(1);
                    w.text("files");
                    w.array(count);
                    self.plugin().files(&mut |name, size, revision| {
                        w.map(3);
                        w.text("name");
                        w.text(name);
                        w.text("revision");
                        w.u64(revision);
                        w.text("size");
                        w.u64(size);
                    });
                    self.plugin().slot_files(&mut |slot, name, size| {
                        w.map(4);
                        w.text("name");
                        w.text(name);
                        w.text("revision");
                        w.u64(0);
                        w.text("size");
                        w.u64(size);
                        w.text("slot");
                        w.text(slot);
                    });
                })
            }
            GET_FILE => {
                let (Some(name), Some(offset), Some(length)) = (text(longer(name)), number(offset), number(length).filter(|n| *n <= MEBIBYTE as u64)) else { return E_INVALID_ARGUMENT };
                // Without a place it is a file of the song.
                let place = match slot {
                    None => None,
                    slot => match text(longer(slot)) {
                        None => return E_INVALID_ARGUMENT,
                        place => place,
                    },
                };
                let mut size = None;
                match place {
                    Some(slot) => size = self.plugin().written_size(slot, name),
                    None => self.plugin().files(&mut |n, s, _| size = if n == name { Some(s) } else { size }),
                }
                let Some(size) = size else { return E_INVALID_ARGUMENT };
                let bytes = size.saturating_sub(offset).min(length) as usize;
                answer(res, capacity, |w| {
                    w.map(1);
                    w.text("data");
                    w.bytes_with(bytes, |into| match place {
                        Some(slot) => self.plugin().read_written(slot, name, offset, into),
                        None => self.plugin().read_file(name, offset, into),
                    });
                })
            }
            SET_FILE => {
                let (Some(name), Some(size), Some(uri)) = (text(longer(name)), number(size), text(longer(uri))) else { return E_INVALID_ARGUMENT };
                match slot {
                    None => done(self.plugin().set_file(name, size, uri)),
                    slot => text(longer(slot)).map_or(E_INVALID_ARGUMENT, |slot| done(self.plugin().set_slot_file(slot, name, size, uri))),
                }
            }
            RUN_COMMAND => {
                let [id, arguments, _] = more;
                let Some(index) = text(longer(id)).and_then(|id| m.commands.iter().position(|c| c.0 == id)) else { return E_INVALID_ARGUMENT };
                let types = m.commands[index].1;
                let arguments = Reader::new(arguments.unwrap_or(&[]));
                let mut r = arguments.clone();
                let right = r.array() == Some(types.len() as u64) && types.iter().all(|t| argument(&mut r, t).is_some());
                if right { done(self.plugin().command(index, arguments)) } else { E_INVALID_ARGUMENT }
            }
            UI_EVENTS => {
                let events = Reader::new(more[2].unwrap_or(&[]));
                if events.clone().array().is_none() {
                    return E_INVALID_ARGUMENT;
                }
                done(self.plugin().ui_events(events))
            }
            _ => answer(res, capacity, |w| self.plugin().write_ui_output(w)),
        }
    }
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
        Parts::new::<P>(config_capacity(config.len()), heap_bytes::<P>(&parsed)).ok_or(E_OUT_OF_MEMORY)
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
        if (opcode::GET_STATE..=opcode::GET_UI_OUTPUT).contains(&op) {
            return i.extra(op, req, res, capacity);
        }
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
        answer(res, capacity, |w| write(&mut i, w))
    }

    unsafe fn step<P: Plugin>(inst: *mut u8, from: State, to: State) -> i32 {
        Instance::<P>::open(inst).map_or(E_BAD_STATE, |mut i| i.step(from, to))
    }
    pub unsafe fn activate<P: Plugin>(inst: *mut u8) -> i32 {
        if configured::<P>(inst).is_some_and(|mut i| Config::parse(i.config()).is_ok_and(|c| c.editor)) {
            return E_BAD_STATE;
        }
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
    pub unsafe fn process_linked<P: Plugin>(inst: *mut u8, frames: u32, inputs: &[StereoBus], output: StereoBus, events: &[SoraotoRealtimeEventV1], points: &[SoraotoParameterPointV1], context: &SoraotoProcessContextV1) -> Result<bool, i32> {
        let mut i = Instance::<P>::open(inst).filter(|i| (*i.base.cast::<Header>()).state == State::Processing).ok_or(E_BAD_STATE)?;
        tell(&mut i, context);
        segments(&mut i, frames, Buses::Stereo(inputs), Buses::Stereo(&[output]), events, points, &[])?;
        let silent = output.channels.iter().all(|c| soraoto_dsp::simd::is_silent(core::slice::from_raw_parts(*c, frames as usize)));
        Ok(silent && i.plugin().can_sleep())
    }

    /// Splits the call at events and parameter points.
    unsafe fn segments<P: Plugin>(i: &mut Instance<P>, frames: u32, inputs: Buses, outputs: Buses, events: &[SoraotoRealtimeEventV1], points: &[SoraotoParameterPointV1], text: &[u8]) -> Result<(), i32> {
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
                if e.kind == event_kind::VOCAL_LYRIC {
                    plugin.lyric(&lyric(e, text).ok_or(E_INVALID_ARGUMENT)?);
                } else if let Some(event) = decode(e) {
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

    /// Passes on what the Host says about the song.
    fn tell<P: Plugin>(i: &mut Instance<P>, context: &SoraotoProcessContextV1) {
        /// Bits of the valid flags.
        const MUSICAL: u32 = 1 << 1;
        const TEMPO: u32 = 1 << 3;
        let tempo = context.valid_flags & TEMPO != 0 && context.tempo_bpm.is_finite() && context.tempo_bpm > 0.0;
        if tempo {
            i.plugin().tempo(context.tempo_bpm as f32);
        }
        let musical = tempo && context.valid_flags & MUSICAL != 0 && context.beat_position.is_finite();
        i.plugin().position(crate::Place { sample: context.project_sample, beat: musical.then_some((context.beat_position, context.tempo_bpm)) });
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
        if b.context_ptr != 0 {
            tell(i, &array::<SoraotoProcessContextV1>(b.context_ptr, 1)?[0]);
        }
        let text: &[u8] = array(b.input_blob_ptr, b.input_blob_size)?;
        segments(i, frames, Buses::Abi(inputs), Buses::Abi(outputs), events, points, text)?;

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
