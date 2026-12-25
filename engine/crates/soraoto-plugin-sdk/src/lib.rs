//! Everything a plugin needs to follow Plugin ABI 1.0: lifecycle, control plane, parameters, events.
//!
//! A plugin implements [`Plugin`], includes its generated metadata and calls [`export_plugin!`].
//! All state lives in the block the Host allocates; a plugin must not have mutable statics.
#![cfg_attr(not(test), no_std)]

mod audio;
mod config;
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
}

/// Includes the output of `soraoto_plugin_build::generate`, which defines `METADATA`.
#[macro_export]
macro_rules! include_metadata {
    () => {
        include!(concat!(env!("OUT_DIR"), "/plugin_metadata.rs"));
    };
}

/// Puts the descriptor into the module's `soraoto.plugin.v1` section. Part of `export_plugin!`.
#[macro_export]
macro_rules! descriptor_section {
    () => {
        #[cfg(target_arch = "wasm32")]
        #[used]
        #[link_section = "soraoto.plugin.v1"]
        static DESCRIPTOR_SECTION: [u8; include_bytes!(concat!(env!("OUT_DIR"), "/descriptor.cbor")).len()] = *include_bytes!(concat!(env!("OUT_DIR"), "/descriptor.cbor"));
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
