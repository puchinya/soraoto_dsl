//! Everything a plugin needs to follow Plugin ABI 1.0: lifecycle, control plane, parameters, events.
//!
//! A plugin implements [`Plugin`], includes its generated metadata and calls [`export_plugin!`].
//! All state lives in the block the Host allocates; a plugin must not have mutable statics.
#![cfg_attr(not(test), no_std)]

mod audio;
mod config;
pub mod host;
mod instance;
mod params;
#[cfg(feature = "testing")]
pub mod testing;

pub use audio::{Audio, StereoBus};
pub use config::Config;
pub use instance::{raw, Buffer, Heap};
pub use params::{Metadata, ParamDef, Scale, Values};
pub use soraoto_plugin_abi as abi;

/// A value change that applies from the start of the next segment.
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct Change {
    pub value: f32,
    /// Value at the end of the segment. Equal to `value` unless the parameter is ramping.
    pub end: f32,
}

#[derive(Copy, Clone, Debug, PartialEq)]
pub enum Event {
    NoteOn { id: u64, pitch: f32, velocity: f32, channel: u16, articulation: u32, length: u32 },
    NoteOff { id: u64, velocity: f32 },
    /// `expression`: 1 pitch, 2 pressure, 3 timbre, 4 volume, 5 pan, or plugin-defined.
    Expression { id: u64, expression: u32, value: f64 },
    Controller { id: u32, channel: u16, value: f64 },
}

/// The words of the note `note`, right after it began (§29.6). A plugin gets them when its event bus has the dialect
/// `soraoto-vocal-v1`.
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct Lyric<'a> {
    pub note: u64,
    /// The same for all notes of one syllable.
    pub group: u64,
    pub surface: &'a str,
    pub reading: &'a str,
    pub language: &'a str,
    /// Place of the note in the group, and their count.
    pub index: u16,
    pub count: u16,
    pub word_after: bool,
    pub phrase_start: bool,
    pub phrase_end: bool,
}

/// Where a state is kept (§70.5).
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Target {
    /// In the song. It belongs to the sound.
    Song,
    /// Beside the song. It belongs to the screen, and only an editor instance has it.
    User,
}

pub use soraoto_dsp::lfo::Place;

pub trait Plugin: Sized {
    const METADATA: &'static Metadata;
    /// Longest segment while a parameter ramps. `Change::end` lets a plugin interpolate inside it.
    const RAMP_FRAMES: u32 = 16;

    /// Bytes `new` takes from the heap. Must not depend on anything but `config`.
    fn heap_bytes(_config: &Config) -> usize {
        0
    }
    /// Builds the plugin. Every parameter is set right after this returns.
    fn new(config: &Config, heap: &mut Heap) -> Self;
    /// `index` is the position in the descriptor's parameter list.
    fn set_param(&mut self, index: usize, change: Change);
    fn event(&mut self, _event: Event) {}
    /// The tempo at the start of a block, in beats per minute, when the Host tells it.
    fn tempo(&mut self, _bpm: f32) {}
    /// The place in the song at the start of a block. It jumps where the song does.
    fn position(&mut self, _place: Place) {}
    fn lyric(&mut self, _lyric: &Lyric) {}
    /// Renders one segment. No parameter point or event falls inside it.
    fn process(&mut self, audio: &mut Audio);
    /// Clears voices, delay lines and envelopes but keeps parameter values.
    fn reset(&mut self);
    fn latency(&self) -> i32 {
        0
    }
    /// Samples until silence after the input ends; -1 is infinite.
    fn tail(&self) -> i64 {
        0
    }
    /// True when the plugin will stay silent until it receives input or an event.
    fn can_sleep(&self) -> bool {
        false
    }

    // State, files, commands and screens (§70). The descriptor says which of them a plugin has.

    /// Tells everything that is wrong with `state`, an encoded map, with the place of each problem.
    fn check_state(_target: Target, _state: &[u8], _say: &mut impl FnMut(&str, &str)) {}
    /// Replaces the whole state. `check_state` found nothing wrong with it.
    fn set_state(&mut self, _target: Target, _state: &[u8]) -> Result<(), i32> {
        Err(abi::abi::E_UNSUPPORTED)
    }
    /// Writes one map. Called twice, first to count the bytes.
    fn write_state(&self, _target: Target, _to: &mut abi::cbor::Writer) {}

    /// Takes over a file of the song. `uri` stays valid while the instance lives.
    fn set_file(&mut self, _name: &str, _size: u64, _uri: &str) -> Result<(), i32> {
        Err(abi::abi::E_UNSUPPORTED)
    }
    /// Name, size and revision of each file that the state uses.
    fn files(&self, _each: &mut impl FnMut(&str, u64, u64)) {}
    /// Takes over a file of the user from the place `slot`. The song only names it, so it is never written.
    fn set_slot_file(&mut self, _slot: &str, _name: &str, _size: u64, _uri: &str) -> Result<(), i32> {
        Err(abi::abi::E_UNSUPPORTED)
    }
    /// Slot, name and size of each file of the user that the state uses.
    fn slot_files(&self, _each: &mut impl FnMut(&str, &str, u64)) {}
    /// Fills `into` with the bytes from `offset`, which lie inside the file.
    fn read_file(&self, _name: &str, _offset: u64, _into: &mut [u8]) {}

    /// Size of a file that the last output wants to write into the place `slot`.
    fn written_size(&self, _slot: &str, _name: &str) -> Option<u64> {
        None
    }
    /// Fills `into` with the bytes of such a file from `offset`, which lie inside it.
    fn read_written(&self, _slot: &str, _name: &str, _offset: u64, _into: &mut [u8]) {}

    /// Runs a command. The types of `arguments`, an encoded list, are right. An error must leave everything as it was.
    fn command(&mut self, _index: usize, _arguments: abi::cbor::Reader) -> Result<(), i32> {
        Err(abi::abi::E_UNSUPPORTED)
    }
    /// Takes `events`, an encoded list of `UiEventV1`.
    fn ui_events(&mut self, _events: abi::cbor::Reader) -> Result<(), i32> {
        Err(abi::abi::E_UNSUPPORTED)
    }
    /// Writes the `UiOutputV1` of the last command or events. Called twice, first to count the bytes.
    fn write_ui_output(&self, _to: &mut abi::cbor::Writer) {}
}

/// Includes the output of `soraoto_plugin_build::generate`, which defines `METADATA`.
#[macro_export]
macro_rules! include_metadata {
    () => {
        include!(concat!(env!("OUT_DIR"), "/plugin_metadata.rs"));
    };
}

/// Puts the descriptor into the module's `soraoto.plugin.v1` section, and the files of `archive/` into `soraoto.archive`.
/// Part of `export_plugin!`.
#[macro_export]
macro_rules! descriptor_section {
    () => {
        include!(concat!(env!("OUT_DIR"), "/plugin_sections.rs"));
    };
}

/// Makes the crate a plugin module: the ABI exports, the descriptor section and the panic handler.
#[macro_export]
macro_rules! export_plugin {
    ($plugin:ty) => {
        $crate::descriptor_section!();

        #[cfg(target_arch = "wasm32")]
        #[panic_handler]
        fn panic(_: &core::panic::PanicInfo) -> ! {
            core::arch::wasm32::unreachable()
        }

        #[no_mangle]
        pub extern "C" fn soraoto_plugin_abi_version() -> u32 {
            $crate::abi::abi::ABI_VERSION
        }
        #[no_mangle]
        pub unsafe extern "C" fn soraoto_plugin_layout(config: *const u8, len: u32, out: *mut $crate::abi::abi::SoraotoInstanceLayoutV1) -> i32 {
            $crate::raw::layout::<$plugin>(config, len, out)
        }
        #[no_mangle]
        pub unsafe extern "C" fn soraoto_plugin_create(inst: *mut u8, config: *const u8, len: u32) -> i32 {
            $crate::raw::create::<$plugin>(inst, config, len)
        }
        #[no_mangle]
        pub unsafe extern "C" fn soraoto_plugin_destroy(inst: *mut u8) {
            $crate::raw::destroy::<$plugin>(inst)
        }
        #[no_mangle]
        pub unsafe extern "C" fn soraoto_plugin_control(inst: *mut u8, opcode: i32, request: *const u8, request_len: u32, response: *mut u8, capacity: u32) -> i32 {
            $crate::raw::control::<$plugin>(inst, opcode, request, request_len, response, capacity)
        }
        #[no_mangle]
        pub unsafe extern "C" fn soraoto_plugin_activate(inst: *mut u8) -> i32 {
            $crate::raw::activate::<$plugin>(inst)
        }
        #[no_mangle]
        pub unsafe extern "C" fn soraoto_plugin_deactivate(inst: *mut u8) {
            $crate::raw::deactivate::<$plugin>(inst)
        }
        #[no_mangle]
        pub unsafe extern "C" fn soraoto_plugin_start_processing(inst: *mut u8) -> i32 {
            $crate::raw::start_processing::<$plugin>(inst)
        }
        #[no_mangle]
        pub unsafe extern "C" fn soraoto_plugin_stop_processing(inst: *mut u8) {
            $crate::raw::stop_processing::<$plugin>(inst)
        }
        #[no_mangle]
        pub unsafe extern "C" fn soraoto_plugin_process(inst: *mut u8, block: *mut $crate::abi::abi::SoraotoProcessBlockV1) -> i32 {
            $crate::raw::process::<$plugin>(inst, block)
        }
        #[no_mangle]
        pub unsafe extern "C" fn soraoto_plugin_reset(inst: *mut u8) {
            $crate::raw::reset::<$plugin>(inst)
        }
        #[no_mangle]
        pub unsafe extern "C" fn soraoto_plugin_latency_samples(inst: *mut u8) -> i32 {
            $crate::raw::latency::<$plugin>(inst)
        }
        #[no_mangle]
        pub unsafe extern "C" fn soraoto_plugin_tail_samples(inst: *mut u8) -> i64 {
            $crate::raw::tail::<$plugin>(inst)
        }
    };
}
