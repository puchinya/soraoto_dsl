//! Gate host: the dataflow scheduler and look-ahead ring of the engine design, reduced to one chain.
#![no_std]
#![feature(stdarch_wasm_atomic_wait)]
#![allow(
    improper_ctypes_definitions,
    clippy::missing_safety_doc,
    clippy::too_many_arguments
)]
use core::arch::wasm32::*;
use core::sync::atomic::{AtomicU32, Ordering::*};

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    unreachable()
}

const FRAMES: usize = 128;
const NODES: usize = 6;
const DEPTH: u32 = 8;
const RING: u32 = 96;

type Process = unsafe extern "C" fn(u32, *const f32, *mut f32, u32) -> i32;
type Store8 = unsafe extern "C" fn(u32, v128, v128, v128, v128, v128, v128, v128, v128);
type Pull = unsafe extern "C" fn(*mut f32, u32, u32);

#[repr(C)]
struct Node {
    busy: AtomicU32,
    done: AtomicU32,
    /// Table slots. `store == 0` means the plugin shares the engine memory.
    process: u32,
    store: u32,
    pull: u32,
    inst: u32,
    /// Buffers inside an isolated plugin's memory.
    far_in: u32,
    far_out: u32,
    failed: AtomicU32,
    _pad: [u32; 7],
}

#[repr(C, align(64))]
struct Block([f32; FRAMES]);

#[repr(C, align(64))]
pub struct Control {
    epoch: AtomicU32,
    read: AtomicU32,
    lead: AtomicU32,
    total: AtomicU32,
    stop: AtomicU32,
    underruns: AtomicU32,
    _pad: [u32; 10],
    nodes: [Node; NODES],
    buffers: [[Block; DEPTH as usize]; NODES],
    ring: [Block; RING as usize],
    sink: Block,
}

#[no_mangle]
pub extern "C" fn control_size() -> u32 {
    core::mem::size_of::<Control>() as u32
}
#[no_mangle]
pub extern "C" fn node_count() -> u32 {
    NODES as u32
}
#[no_mangle]
pub extern "C" fn node_offset(i: u32) -> u32 {
    (core::mem::offset_of!(Control, nodes) + i as usize * core::mem::size_of::<Node>()) as u32
}
#[no_mangle]
pub extern "C" fn ring_offset() -> u32 {
    core::mem::offset_of!(Control, ring) as u32
}

#[no_mangle]
pub unsafe extern "C" fn engine_store8(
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

unsafe fn bump(c: &Control) {
    c.epoch.fetch_add(1, AcqRel);
    memory_atomic_notify(c.epoch.as_ptr().cast(), u32::MAX);
}

fn runnable(c: &Control, i: usize, q: u32) -> bool {
    q < c.total.load(Relaxed)
        && q < c.read.load(Acquire) + c.lead.load(Relaxed)
        && (i == 0 || c.nodes[i - 1].done.load(Acquire) > q)
        && (i + 1 == NODES || c.nodes[i + 1].done.load(Acquire) + DEPTH > q)
}

unsafe fn source(q: u32, out: *mut f32) {
    let mut x = q.wrapping_mul(0x9E37_79B9) | 1;
    for i in 0..FRAMES {
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        *out.add(i) = (x as i32) as f32 * (0.25 / 2147483648.0);
    }
}

unsafe fn run_node(c: *mut Control, i: usize, q: u32) {
    let slot = (q % DEPTH) as usize;
    let out = core::ptr::addr_of_mut!((*c).buffers[i][slot]) as *mut f32;
    let mut first = Block([0.0; FRAMES]);
    let input = if i == 0 {
        source(q, first.0.as_mut_ptr());
        first.0.as_ptr()
    } else {
        core::ptr::addr_of!((*c).buffers[i - 1][slot]) as *const f32
    };
    let n = &(*c).nodes[i];
    if n.failed.load(Acquire) != 0 {
        core::ptr::write_bytes(out, 0, FRAMES);
    } else {
        // Stays set if the plugin traps; `recover` then mutes the node.
        n.failed.store(1, Release);
        let process: Process = core::mem::transmute(n.process as usize);
        if n.store == 0 {
            process(n.inst, input, out, FRAMES as u32);
        } else {
            let store: Store8 = core::mem::transmute(n.store as usize);
            let pull: Pull = core::mem::transmute(n.pull as usize);
            for k in 0..FRAMES / 32 {
                let p = input.add(k * 32) as *const v128;
                store(
                    n.far_in + k as u32 * 128,
                    v128_load(p),
                    v128_load(p.add(1)),
                    v128_load(p.add(2)),
                    v128_load(p.add(3)),
                    v128_load(p.add(4)),
                    v128_load(p.add(5)),
                    v128_load(p.add(6)),
                    v128_load(p.add(7)),
                );
            }
            process(
                n.inst,
                n.far_in as *const f32,
                n.far_out as *mut f32,
                FRAMES as u32,
            );
            pull(out, n.far_out, (FRAMES / 32) as u32);
        }
        n.failed.store(0, Release);
    }
    if i + 1 == NODES {
        let ring = core::ptr::addr_of_mut!((*c).ring[(q % RING) as usize]) as *mut f32;
        core::ptr::copy_nonoverlapping(out, ring, FRAMES);
    }
}

/// Runs until every block is rendered or `stop` is set. Never calls JS.
#[no_mangle]
pub unsafe extern "C" fn worker_run(c: *mut Control) -> u32 {
    let ctl = &*c;
    let mut ran = 0;
    loop {
        if ctl.stop.load(Acquire) != 0
            || ctl.nodes[NODES - 1].done.load(Acquire) >= ctl.total.load(Relaxed)
        {
            return ran;
        }
        let seen = ctl.epoch.load(Acquire);
        let mut progressed = false;
        // Downstream first: drains finished work before starting new blocks.
        for i in (0..NODES).rev() {
            let n = &ctl.nodes[i];
            if !runnable(ctl, i, n.done.load(Acquire))
                || n.busy.compare_exchange(0, 1, AcqRel, Relaxed).is_err()
            {
                continue;
            }
            let q = n.done.load(Acquire);
            let ok = runnable(ctl, i, q);
            if ok {
                run_node(c, i, q);
                n.done.store(q + 1, Release);
                ran += 1;
                progressed = true;
            }
            n.busy.store(0, Release);
            if ok {
                bump(ctl);
            }
        }
        if !progressed {
            memory_atomic_wait32(ctl.epoch.as_ptr().cast(), seen as i32, -1);
        }
    }
}

/// After a trap in a plugin: mute the node that was running and release it.
#[no_mangle]
pub unsafe extern "C" fn recover(c: *mut Control) -> i32 {
    for (i, n) in (*c).nodes.iter().enumerate() {
        if n.failed.load(Acquire) != 0 && n.busy.load(Acquire) != 0 {
            n.busy.store(0, Release);
            bump(&*c);
            return i as i32;
        }
    }
    -1
}

/// AudioWorklet side: takes one block. Must not wait.
#[no_mangle]
pub unsafe extern "C" fn sink_pull(c: *mut Control) -> *const f32 {
    let ctl = &*c;
    let q = ctl.read.load(Relaxed);
    let sink = core::ptr::addr_of_mut!((*c).sink) as *mut f32;
    if ctl.nodes[NODES - 1].done.load(Acquire) > q {
        let ring = core::ptr::addr_of!((*c).ring[(q % RING) as usize]) as *const f32;
        core::ptr::copy_nonoverlapping(ring, sink, FRAMES);
        ctl.read.store(q + 1, Release);
        bump(ctl);
    } else {
        core::ptr::write_bytes(sink, 0, FRAMES);
        if q < ctl.total.load(Relaxed) {
            ctl.underruns.fetch_add(1, Relaxed);
        }
    }
    sink
}
