//! Gate plugin: a position-independent module that keeps all mutable state in the instance block.
#![no_std]
use core::arch::wasm32::*;

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    unreachable()
}

/// Read-only data: reached through `__memory_base`.
static GAINS: [f32; 4] = [0.5, 0.25, 0.75, 1.0];
/// Read-only function pointers: need `__table_base` and data relocations.
static SHAPES: [fn(v128) -> v128; 2] = [soft, plain];

fn soft(x: v128) -> v128 {
    f32x4_div(x, f32x4_add(f32x4_splat(1.0), f32x4_abs(x)))
}
fn plain(x: v128) -> v128 {
    f32x4_mul(x, f32x4_splat(0.9))
}

#[repr(C, align(16))]
pub struct Instance {
    state: v128,
    blocks: u32,
}

#[no_mangle]
pub extern "C" fn gate_layout() -> u32 {
    core::mem::size_of::<Instance>() as u32
}

/// # Safety
/// `inst` must point to a zeroed, 16-byte aligned block of `gate_layout()` bytes.
#[no_mangle]
pub unsafe extern "C" fn gate_process(
    inst: *mut Instance,
    input: *const f32,
    output: *mut f32,
    frames: u32,
) -> i32 {
    let inst = &mut *inst;
    let gain = f32x4_splat(GAINS[(inst.blocks & 3) as usize]);
    // Volatile, so the optimizer cannot turn the table call into a direct one.
    let shape = core::ptr::addr_of!(SHAPES[((inst.blocks >> 2) & 1) as usize]).read_volatile();
    let mut i = 0;
    while i < frames as usize {
        let x = v128_load(input.add(i).cast());
        inst.state = f32x4_add(f32x4_mul(inst.state, f32x4_splat(0.97)), f32x4_mul(gain, x));
        v128_store(output.add(i).cast(), shape(inst.state));
        i += 4;
    }
    inst.blocks += 1;
    0
}

/// Faults on purpose: writes across memory, then traps.
/// # Safety
/// Test only.
#[no_mangle]
pub unsafe extern "C" fn gate_misbehave(
    _: *mut Instance,
    _: *const f32,
    _: *mut f32,
    _: u32,
) -> i32 {
    let mut p = 0x0020_0000usize;
    while p < 0x0030_0000 {
        (p as *mut u32).write_volatile(0xDEAD_BEEF);
        p += 4;
    }
    unreachable()
}
