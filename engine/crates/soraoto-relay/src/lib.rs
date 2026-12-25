//! Copies between the engine memory and an isolated plugin's memory, wasm to wasm.
//! This module imports the plugin memory; `engine_store8` is an export of the engine.
#![no_std]
#![feature(simd_ffi)]
#![allow(
    improper_ctypes,
    improper_ctypes_definitions,
    clippy::missing_safety_doc,
    clippy::too_many_arguments
)]
use core::arch::wasm32::*;

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    unreachable()
}

#[link(wasm_import_module = "engine")]
extern "C" {
    fn engine_store8(
        p: *mut v128,
        a: v128,
        b: v128,
        c: v128,
        d: v128,
        e: v128,
        f: v128,
        g: v128,
        h: v128,
    );
}

#[no_mangle]
pub unsafe extern "C" fn relay_store8(
    p: *mut v128,
    a: v128,
    b: v128,
    c: v128,
    d: v128,
    e: v128,
    f: v128,
    g: v128,
    h: v128,
) {
    v128_store(p, a);
    v128_store(p.add(1), b);
    v128_store(p.add(2), c);
    v128_store(p.add(3), d);
    v128_store(p.add(4), e);
    v128_store(p.add(5), f);
    v128_store(p.add(6), g);
    v128_store(p.add(7), h);
}

#[no_mangle]
pub unsafe extern "C" fn relay_pull(engine_dst: *mut v128, src: *const v128, chunks: u32) {
    for k in 0..chunks as usize {
        let q = src.add(k * 8);
        engine_store8(
            engine_dst.wrapping_add(k * 8),
            v128_load(q),
            v128_load(q.add(1)),
            v128_load(q.add(2)),
            v128_load(q.add(3)),
            v128_load(q.add(4)),
            v128_load(q.add(5)),
            v128_load(q.add(6)),
            v128_load(q.add(7)),
        );
    }
}
