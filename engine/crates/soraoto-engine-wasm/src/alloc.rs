//! Bump allocator over the shared memory. A song gets a new memory, so nothing has to be returned.
use core::{
    alloc::{GlobalAlloc, Layout},
    arch::wasm32::{memory_grow, memory_size},
    ptr::null_mut,
    sync::atomic::{AtomicU32, Ordering::*},
};

extern "C" {
    static __heap_base: u8;
}

const PAGE: usize = 65_536;

pub struct Bump {
    /// First free byte. 0 before the first allocation.
    next: AtomicU32,
}

impl Bump {
    pub const fn new() -> Self {
        Self { next: AtomicU32::new(0) }
    }

    pub fn used(&self) -> u32 {
        self.next.load(Relaxed)
    }

    fn claim(&self, start: impl Fn(usize) -> Option<(usize, usize)>) -> *mut u8 {
        loop {
            let seen = self.next.load(Relaxed);
            // Only the address of the linker symbol is used.
            let free = if seen == 0 { &raw const __heap_base as usize } else { seen as usize };
            let Some((at, end)) = start(free) else { return null_mut() };
            // The last page stays unused, so that `end` always fits in 32 bits.
            if end > (u32::MAX as usize) - PAGE {
                return null_mut();
            }
            if self.next.compare_exchange(seen, end as u32, Relaxed, Relaxed).is_err() {
                continue;
            }
            let missing = end.div_ceil(PAGE).saturating_sub(memory_size::<0>());
            if missing > 0 && memory_grow::<0>(missing) == usize::MAX {
                return null_mut();
            }
            return at as *mut u8;
        }
    }
}

// SAFETY: every range is handed out once; `realloc` only extends the newest one.
unsafe impl GlobalAlloc for Bump {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        self.claim(|free| {
            let at = free.checked_next_multiple_of(layout.align())?;
            Some((at, at.checked_add(layout.size())?))
        })
    }

    unsafe fn dealloc(&self, pointer: *mut u8, layout: Layout) {
        let _ = self.next.compare_exchange((pointer as usize + layout.size()) as u32, pointer as u32, Relaxed, Relaxed);
    }

    unsafe fn realloc(&self, pointer: *mut u8, layout: Layout, size: usize) -> *mut u8 {
        let at = pointer as usize;
        if size > layout.size() {
            let grown = self.claim(|free| if free == at + layout.size() { Some((at, at.checked_add(size)?)) } else { None });
            if !grown.is_null() {
                return grown;
            }
            let new = self.alloc(Layout::from_size_align_unchecked(size, layout.align()));
            if !new.is_null() {
                core::ptr::copy_nonoverlapping(pointer, new, layout.size());
            }
            return new;
        }
        pointer
    }
}
