//! Allocator over the shared memory. Only the thread that controls the engine allocates and frees, so the lock is
//! always free. Edits of a playing song return what they replace.
use core::{
    alloc::{GlobalAlloc, Layout},
    arch::wasm32::{memory_grow, memory_size},
    cell::UnsafeCell,
    hint::spin_loop,
    ptr::null_mut,
    sync::atomic::{AtomicBool, Ordering::*},
};

extern "C" {
    static __heap_base: u8;
}

const PAGE: usize = 65_536;
/// Every size and address is a multiple of this, so that each gap can hold a `Gap`.
const UNIT: usize = 16;

/// Written into free memory. The gaps are sorted by address and never touch.
#[repr(C)]
struct Gap {
    next: *mut Gap,
    size: usize,
}

struct Heap {
    gaps: *mut Gap,
    /// First byte that was never allocated. 0 before the first allocation.
    end: usize,
}

pub struct Shared {
    locked: AtomicBool,
    heap: UnsafeCell<Heap>,
}

// SAFETY: the lock guards the heap.
unsafe impl Sync for Shared {}

fn rounded(layout: Layout) -> Option<(usize, usize)> {
    Some((layout.size().checked_next_multiple_of(UNIT)?, layout.align().max(UNIT)))
}

impl Heap {
    /// Takes the first gap that is large enough, or new memory.
    unsafe fn take(&mut self, size: usize, align: usize) -> *mut u8 {
        let mut link = &raw mut self.gaps;
        while !(*link).is_null() {
            let gap = *link;
            let (start, end) = (gap as usize, gap as usize + (*gap).size);
            let at = start.next_multiple_of(align);
            if at + size <= end {
                let mut next = (*gap).next;
                if at + size < end {
                    let rest = (at + size) as *mut Gap;
                    rest.write(Gap { next, size: end - at - size });
                    next = rest;
                }
                if at > start {
                    (*gap).size = at - start;
                    (*gap).next = next;
                } else {
                    *link = next;
                }
                return at as *mut u8;
            }
            link = &raw mut (*gap).next;
        }
        if self.end == 0 {
            // Only the address of the linker symbol is used.
            self.end = (&raw const __heap_base as usize).next_multiple_of(UNIT);
        }
        let start = self.end;
        let Some(end) = start.checked_next_multiple_of(align).and_then(|at| at.checked_add(size)) else { return null_mut() };
        // The last page stays unused, so that `end` always fits in 32 bits.
        if end > (u32::MAX as usize) - PAGE {
            return null_mut();
        }
        let missing = end.div_ceil(PAGE).saturating_sub(memory_size::<0>());
        if missing > 0 && memory_grow::<0>(missing) == usize::MAX {
            return null_mut();
        }
        self.end = end;
        if end - size > start {
            self.give(start, end - size - start);
        }
        (end - size) as *mut u8
    }

    unsafe fn give(&mut self, at: usize, size: usize) {
        let mut before: *mut Gap = null_mut();
        let mut after = self.gaps;
        while !after.is_null() && (after as usize) < at {
            (before, after) = (after, (*after).next);
        }
        let gap = at as *mut Gap;
        if at + size == after as usize {
            gap.write(Gap { next: (*after).next, size: size + (*after).size });
        } else {
            gap.write(Gap { next: after, size });
        }
        if before.is_null() {
            self.gaps = gap;
        } else if before as usize + (*before).size == at {
            (*before).size += (*gap).size;
            (*before).next = (*gap).next;
        } else {
            (*before).next = gap;
        }
    }
}

impl Shared {
    pub const fn new() -> Self {
        Self { locked: AtomicBool::new(false), heap: UnsafeCell::new(Heap { gaps: null_mut(), end: 0 }) }
    }

    pub fn used(&self) -> u32 {
        self.with(|h| h.end as u32)
    }

    fn with<T>(&self, f: impl FnOnce(&mut Heap) -> T) -> T {
        while self.locked.swap(true, Acquire) {
            spin_loop();
        }
        // SAFETY: the lock is held.
        let out = f(unsafe { &mut *self.heap.get() });
        self.locked.store(false, Release);
        out
    }
}

// SAFETY: `take` hands out ranges that do not overlap, and `give` gets them back with the size they had.
unsafe impl GlobalAlloc for Shared {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        rounded(layout).map_or(null_mut(), |(size, align)| self.with(|h| h.take(size, align)))
    }
    unsafe fn dealloc(&self, pointer: *mut u8, layout: Layout) {
        if let Some((size, _)) = rounded(layout) {
            self.with(|h| h.give(pointer as usize, size));
        }
    }
}
