//! What sounds in the engine for an instrument of a sound server (spec §71.7): it gives out what the server has rendered.
//! It has no descriptor of its own. The Host adds that of the instrument, so this module takes every parameter and state.
#![no_std]
use core::{mem::size_of, slice::from_raw_parts, slice::from_raw_parts_mut};
use soraoto_plugin_abi::abi::*;

#[cfg(target_arch = "wasm32")]
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

/// The states of spec §23.2. The block has nothing else.
const INITIALIZED: u32 = 1;
const CONFIGURED: u32 = 2;
const ACTIVE: u32 = 3;
const PROCESSING: u32 = 4;
const BLOCK: u32 = 64;

unsafe fn step(inst: *mut u8, from: u32, to: u32) -> i32 {
    let state = inst.cast::<u32>();
    if state.is_null() || *state != from {
        return E_BAD_STATE;
    }
    *state = to;
    OK
}

#[no_mangle]
pub extern "C" fn soraoto_plugin_abi_version() -> u32 {
    ABI_VERSION
}
#[no_mangle]
pub unsafe extern "C" fn soraoto_plugin_layout(_: *const u8, _: u32, out: *mut SoraotoInstanceLayoutV1) -> i32 {
    if out.is_null() {
        return E_INVALID_ARGUMENT;
    }
    *out = SoraotoInstanceLayoutV1 { size: BLOCK, align: BLOCK };
    OK
}
#[no_mangle]
pub unsafe extern "C" fn soraoto_plugin_create(inst: *mut u8, _: *const u8, _: u32) -> i32 {
    if inst.is_null() || inst as usize % BLOCK as usize != 0 {
        return E_INVALID_ARGUMENT;
    }
    *inst.cast::<u32>() = INITIALIZED;
    OK
}
#[no_mangle]
pub unsafe extern "C" fn soraoto_plugin_destroy(inst: *mut u8) {
    if !inst.is_null() {
        *inst.cast::<u32>() = 0;
    }
}
#[no_mangle]
pub unsafe extern "C" fn soraoto_plugin_control(inst: *mut u8, op: i32, _: *const u8, _: u32, _: *mut u8, _: u32) -> i32 {
    match op {
        opcode::CONFIGURE => match step(inst, INITIALIZED, CONFIGURED) {
            OK => OK,
            _ => step(inst, CONFIGURED, CONFIGURED),
        },
        // The server gets them with each phrase.
        opcode::SET_PARAMETER_VALUES | opcode::SET_STATE | opcode::SET_FILE => OK,
        _ => E_UNSUPPORTED,
    }
}
#[no_mangle]
pub unsafe extern "C" fn soraoto_plugin_activate(inst: *mut u8) -> i32 {
    step(inst, CONFIGURED, ACTIVE)
}
#[no_mangle]
pub unsafe extern "C" fn soraoto_plugin_deactivate(inst: *mut u8) {
    step(inst, ACTIVE, CONFIGURED);
}
#[no_mangle]
pub unsafe extern "C" fn soraoto_plugin_start_processing(inst: *mut u8) -> i32 {
    step(inst, ACTIVE, PROCESSING)
}
#[no_mangle]
pub unsafe extern "C" fn soraoto_plugin_stop_processing(inst: *mut u8) {
    step(inst, PROCESSING, ACTIVE);
}
#[no_mangle]
pub extern "C" fn soraoto_plugin_reset(_: *mut u8) {}
#[no_mangle]
pub extern "C" fn soraoto_plugin_latency_samples(_: *mut u8) -> i32 {
    0
}
#[no_mangle]
pub extern "C" fn soraoto_plugin_tail_samples(_: *mut u8) -> i64 {
    0
}

unsafe fn buses(pointer: u32, count: u32) -> &'static mut [SoraotoAudioBusBufferV1] {
    if pointer == 0 || count == 0 { &mut [] } else { from_raw_parts_mut(pointer as usize as *mut _, count as usize) }
}
#[no_mangle]
pub unsafe extern "C" fn soraoto_plugin_process(inst: *mut u8, block: *mut SoraotoProcessBlockV1) -> i32 {
    if inst.is_null() || *inst.cast::<u32>() != PROCESSING {
        return E_BAD_STATE;
    }
    if block.is_null() || (*block).size < size_of::<SoraotoProcessBlockV1>() as u32 || (*block).abi_version >> 16 != ABI_VERSION >> 16 {
        return E_INVALID_ARGUMENT;
    }
    let b = &mut *block;
    (b.output_events_count, b.output_params_count, b.output_blob_size) = (0, 0, 0);
    (b.asset_requests_count, b.host_requests_count, b.data_exchange_packets_count) = (0, 0, 0);
    let frames = b.num_frames as usize;
    // Its inputs are what was rendered, in the order of the outputs.
    let rendered = buses(b.audio_inputs_ptr, b.audio_inputs_count);
    let channels = |bus: &SoraotoAudioBusBufferV1| from_raw_parts(bus.channels_ptr as usize as *const u32, if bus.channels_ptr == 0 { 0 } else { bus.channel_count as usize });
    let mut silent = true;
    for (n, bus) in buses(b.audio_outputs_ptr, b.audio_outputs_count).iter_mut().enumerate() {
        bus.silence_mask = 0;
        let from = rendered.get(n).map_or(&[][..], |r| channels(r));
        for (i, c) in channels(bus).iter().enumerate() {
            let to = from_raw_parts_mut(*c as usize as *mut f32, frames);
            match from.get(i).or(from.last()) {
                Some(p) => to.copy_from_slice(from_raw_parts(*p as usize as *const f32, frames)),
                None => to.fill(0.0),
            }
            if to.iter().all(|s| *s == 0.0) {
                bus.silence_mask |= 1 << (i & 63);
            } else {
                silent = false;
            }
        }
    }
    b.process_status_flags = if silent { STATUS_WANTS_SLEEP } else { 0 };
    OK
}
