//! Test fixture for `soraoto_abi_check.py`: a unity gain that breaks one ABI rule on request.
//! The test replaces the number after the marker in the finished module; 0 is a conforming plugin.
#![no_std]
#![allow(static_mut_refs)]
use soraoto_plugin_sdk::{abi::abi::*, include_metadata, raw, Audio, Change, Config, Heap, Metadata, Plugin};

include_metadata!();
soraoto_plugin_sdk::descriptor_section!();

#[used]
static FAULT: [u8; 16] = *b"SORAOTO-FAULT:00";
/// Initialised, so that it does not create a `.bss`.
static mut SHARED: [f32; 2] = [1.0, 1.0];

fn fault() -> u32 {
    // SAFETY: plain reads; volatile keeps the number out of constant folding.
    let digit = |i: usize| unsafe { (&raw const FAULT[i]).read_volatile() - b'0' } as u32;
    digit(14) * 10 + digit(15)
}

struct Faults {
    gain: f32,
    kept: f32,
}

impl Plugin for Faults {
    const METADATA: &'static Metadata = &METADATA;
    fn new(_: &Config, _: &mut Heap) -> Self {
        Self { gain: 0.0, kept: 0.0 }
    }
    fn set_param(&mut self, _: usize, change: Change) {
        self.gain = change.end;
    }
    fn process(&mut self, audio: &mut Audio) {
        let fault = fault();
        let frames = audio.frames();
        let input = audio.input(1, 0).map_or(core::ptr::null_mut(), |s| s.as_ptr().cast_mut());
        for c in 0..2 {
            let Some((inputs, outputs)) = audio.stereo_io(1, 2) else { return };
            for i in 0..frames {
                self.kept = self.kept * 0.5 + inputs[c][i];
                outputs[c][i] = inputs[c][i] * self.gain;
                // SAFETY: deliberately wrong; runs only in the checker's sandbox.
                unsafe {
                    match fault {
                        1 => {
                            SHARED[c] = SHARED[c] * 0.5 + inputs[c][i];
                            outputs[c][i] = SHARED[c];
                        }
                        2 => outputs[c][i] = f32::NAN,
                        3 => input.add(i).write_volatile(0.0),
                        4 => outputs[c].as_mut_ptr().add(frames + 64).write_volatile(1.0),
                        5 => core::arch::wasm32::unreachable(),
                        8 => loop {},
                        _ => {}
                    }
                }
            }
        }
    }
    fn reset(&mut self) {
        self.kept = 0.0;
    }
    fn latency(&self) -> i32 {
        if fault() == 6 { -1 } else { 0 }
    }
    fn tail(&self) -> i64 {
        if fault() == 7 { -2 } else { 0 }
    }
}

// Not `export_plugin!`: some faults change the exports themselves.
#[cfg(target_arch = "wasm32")]
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

mod exports {
    use super::*;

    #[no_mangle]
    extern "C" fn soraoto_plugin_abi_version() -> u32 {
        if fault() == 10 { 0x0002_0000 } else { ABI_VERSION }
    }
    #[no_mangle]
    unsafe extern "C" fn soraoto_plugin_layout(config: *const u8, len: u32, out: *mut SoraotoInstanceLayoutV1) -> i32 {
        let status = raw::layout::<Faults>(config, len, out);
        match fault() {
            11 if status == OK => (*out).align = 24,
            // Declares less than it uses.
            12 if status == OK => (*out).size = 64,
            13 => return OK,
            _ => {}
        }
        status
    }
    #[no_mangle]
    unsafe extern "C" fn soraoto_plugin_create(inst: *mut u8, config: *const u8, len: u32) -> i32 {
        raw::create::<Faults>(inst, config, len)
    }
    #[no_mangle]
    unsafe extern "C" fn soraoto_plugin_destroy(inst: *mut u8) {
        raw::destroy::<Faults>(inst)
    }
    #[no_mangle]
    unsafe extern "C" fn soraoto_plugin_control(inst: *mut u8, op: i32, request: *const u8, len: u32, response: *mut u8, capacity: u32) -> i32 {
        let status = raw::control::<Faults>(inst, op, request, len, response, capacity);
        match fault() {
            14 if op == opcode::GET_DESCRIPTOR && capacity as i32 >= status && status > 0 => response.write(0xa0),
            15 if status == E_INVALID_ARGUMENT => return OK,
            16 if op == opcode::SET_PARAMETER_VALUES => return OK,
            17 if op == opcode::GET_PARAMETER_SNAPSHOT && capacity > 0 && (capacity as i32) < status => response.write(1),
            _ => {}
        }
        status
    }
    #[no_mangle]
    unsafe extern "C" fn soraoto_plugin_activate(inst: *mut u8) -> i32 {
        let status = raw::activate::<Faults>(inst);
        if fault() == 18 { OK } else { status }
    }
    #[no_mangle]
    unsafe extern "C" fn soraoto_plugin_deactivate(inst: *mut u8) {
        raw::deactivate::<Faults>(inst)
    }
    #[no_mangle]
    unsafe extern "C" fn soraoto_plugin_start_processing(inst: *mut u8) -> i32 {
        raw::start_processing::<Faults>(inst)
    }
    #[no_mangle]
    unsafe extern "C" fn soraoto_plugin_stop_processing(inst: *mut u8) {
        raw::stop_processing::<Faults>(inst)
    }
    #[no_mangle]
    unsafe extern "C" fn soraoto_plugin_process(inst: *mut u8, block: *mut SoraotoProcessBlockV1) -> i32 {
        let status = raw::process::<Faults>(inst, block);
        if fault() == 19 && status == OK {
            (*block).output_events_count = 1_000_000;
        }
        status
    }
    #[no_mangle]
    unsafe extern "C" fn soraoto_plugin_reset(inst: *mut u8) {
        raw::reset::<Faults>(inst)
    }
    #[no_mangle]
    unsafe extern "C" fn soraoto_plugin_latency_samples(inst: *mut u8) -> i32 {
        raw::latency::<Faults>(inst)
    }
    #[no_mangle]
    unsafe extern "C" fn soraoto_plugin_tail_samples(inst: *mut u8) -> i64 {
        raw::tail::<Faults>(inst)
    }
}
