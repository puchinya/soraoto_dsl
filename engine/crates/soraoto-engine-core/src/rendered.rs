//! Sound that the host has made before it is needed, and that a plugin gets as an audio input (spec §31.16).
use crate::engine::{Frame, FRAMES};
use alloc::{boxed::Box, vec::Vec};
use core::ptr::null;

/// Samples in which a part that changes while it sounds passes over to the new one, about 10 ms.
pub const PASSING: i64 = 512;

/// Samples of one phrase. They stay valid and unchanged while a list with this part is in use.
#[repr(C)]
#[derive(Copy, Clone)]
pub struct Part {
    /// Project sample of the first one.
    pub at: i64,
    pub length: u32,
    pub channels: [*const f32; 2],
    /// Output of the plugin that it belongs to: 0 is the main one, and then those of the plan.
    pub output: u32,
}

/// Everything that one plugin gets, in the order of `at`. Parts may overlap.
pub struct Parts {
    parts: Vec<Part>,
    longest: i64,
}
// SAFETY: the samples are only read, as `Part` says.
unsafe impl Send for Parts {}
unsafe impl Sync for Parts {}

impl Parts {
    pub fn new(mut parts: Vec<Part>) -> Self {
        parts.sort_by_key(|p| p.at);
        let longest = parts.iter().map(|p| p.length as i64).max().unwrap_or(0);
        Self { parts, longest }
    }

    /// The parts that sound somewhere in `from..to`.
    fn sounding(&self, from: i64, to: i64) -> impl Iterator<Item = &Part> {
        let first = self.parts.partition_point(|p| p.at <= from - self.longest);
        self.parts[first..].iter().take_while(move |p| p.at < to).filter(move |p| p.at + p.length as i64 > from)
    }

    /// Whether the same samples begin at the same place.
    fn has(&self, part: &Part, at: i64) -> bool {
        let first = self.parts.partition_point(|p| p.at < at);
        self.parts[first..].iter().take_while(|p| p.at == at).any(|p| p.channels == part.channels && p.length == part.length)
    }
}

/// What one instance hears. Belongs to the worker that computes its node.
pub struct Voice {
    now: *const Parts,
    /// The list before, until its sound has passed over. Its places lie `shift` samples behind those of `now`.
    before: *const Parts,
    shift: i64,
    /// Project sample at which `now` came, and samples since then.
    place: i64,
    passed: i64,
    /// By output.
    out: Box<[Frame]>,
}

impl Voice {
    pub fn new(outputs: usize) -> Self {
        Self { now: null(), before: null(), shift: 0, place: 0, passed: PASSING, out: (0..outputs).map(|_| Frame::ZERO).collect() }
    }

    /// Hears `list` at once, as at the start of a song.
    pub fn begin(&mut self, list: *const Parts) {
        (self.now, self.before, self.passed) = (list, null(), PASSING);
    }
    /// Passes from what `old` hears to `list` at project sample `place`, which an edit has moved by `shift`.
    pub fn follow(&mut self, old: &Self, list: *const Parts, place: i64, shift: i64) {
        (self.now, self.before, self.shift, self.place, self.passed) = (list, old.now, shift, place, 0);
    }
    /// The list that is heard, once nothing of an earlier one is.
    pub fn settled(&self) -> Option<*const Parts> {
        (self.passed >= PASSING).then_some(self.now)
    }
    /// Takes a newer list, unless it still passes over to the last one.
    pub fn turn(&mut self, list: *const Parts, place: i64) {
        if list != self.now && self.passed >= PASSING {
            (self.before, self.now, self.shift, self.place, self.passed) = (self.now, list, 0, place, 0);
        }
    }

    pub fn clear(&mut self) {
        self.out.iter_mut().for_each(Frame::clear);
    }
    pub fn frame(&self, output: usize) -> *const Frame {
        &raw const self.out[output]
    }

    /// Adds `count` samples from project sample `from` at `offset` of the frame.
    ///
    /// # Safety
    /// The lists are alive.
    pub unsafe fn add(&mut self, offset: usize, from: i64, count: usize) {
        let to = from + count as i64;
        let (now, before) = (self.now.as_ref(), self.before.as_ref().filter(|_| self.passed < PASSING));
        for p in now.iter().flat_map(|l| l.sounding(from, to)) {
            // What begins later, or has sounded already, needs no transition.
            let rises = self.passed < PASSING && p.at < self.place && !before.is_some_and(|b| b.has(p, p.at - self.shift));
            mix(&mut self.out, p, p.at, (offset, from, count), rises.then_some((self.passed, true)));
        }
        for p in before.iter().flat_map(|l| l.sounding(from - self.shift, to - self.shift)) {
            let at = p.at + self.shift;
            if !now.is_some_and(|n| n.has(p, at)) {
                mix(&mut self.out, p, at, (offset, from, count), Some((self.passed, false)));
            }
        }
    }
    /// Ends a block.
    pub fn pass(&mut self) {
        self.passed = (self.passed + FRAMES as i64).min(PASSING);
        if self.passed == PASSING {
            self.before = null();
        }
    }
}

unsafe fn mix(out: &mut [Frame], p: &Part, at: i64, (offset, from, count): (usize, i64, usize), passing: Option<(i64, bool)>) {
    let Some(out) = out.get_mut(p.output as usize) else { return };
    let first = (at - from).max(0) as usize;
    let last = (at + p.length as i64 - from).min(count as i64) as usize;
    for (o, samples) in out.channels.iter_mut().zip(p.channels) {
        for i in first..last {
            let x = *samples.offset((from + i as i64 - at) as isize);
            let k = offset + i;
            o[k] += match passing {
                None => x,
                Some((passed, rises)) => {
                    let u = ((passed + k as i64) as f32 / PASSING as f32).min(1.0);
                    x * if rises { u } else { 1.0 - u }
                }
            };
        }
    }
    out.silent = false;
}

#[cfg(test)]
mod tests {
    use super::*;
    use alloc::{boxed::Box, vec, vec::Vec};

    fn part(at: i64, samples: &'static [f32]) -> Part {
        Part { at, length: samples.len() as u32, channels: [samples.as_ptr(); 2], output: 0 }
    }
    fn constant(value: f32, length: usize) -> &'static [f32] {
        Box::leak(vec![value; length].into_boxed_slice())
    }
    /// `turns` are blocks with the lists that come there.
    fn play(first: &Parts, turns: &[(i64, &Parts)], blocks: i64) -> Vec<f32> {
        let (mut v, mut out, mut list) = (Voice::new(1), vec![], first as *const Parts);
        v.begin(first);
        for b in 0..blocks {
            list = turns.iter().find(|t| t.0 == b).map_or(list, |t| t.1);
            let at = b * FRAMES as i64;
            v.clear();
            v.turn(list, at);
            // In two pieces, as at a loop.
            unsafe { v.add(0, at, 50) };
            unsafe { v.add(50, at + 50, FRAMES - 50) };
            v.pass();
            out.extend(unsafe { &*v.frame(0) }.channels[1]);
        }
        out
    }

    #[test]
    fn parts_lie_where_they_belong_and_add_up() {
        let list = Parts::new(vec![part(300, constant(2.0, 100)), part(-10, constant(1.0, 20)), part(100, constant(1.0, 1000)), part(350, constant(4.0, 1))]);
        let out = play(&list, &[], 10);
        for (i, x) in out.iter().enumerate() {
            let i = i as i64;
            let want = (i < 10) as u8 as f32 + (100..1100).contains(&i) as u8 as f32 + 2.0 * (300..400).contains(&i) as u8 as f32 + 4.0 * (i == 350) as u8 as f32;
            assert_eq!(*x, want, "{i}");
        }
    }

    #[test]
    fn each_output_gets_its_own_parts() {
        let list = Parts::new(vec![part(0, constant(1.0, 128)), Part { output: 1, ..part(0, constant(2.0, 128)) }, Part { output: 9, ..part(0, constant(4.0, 128)) }]);
        let mut v = Voice::new(3);
        v.begin(&list);
        v.clear();
        unsafe { v.add(0, 0, FRAMES) };
        assert_eq!([0, 1, 2].map(|k| unsafe { &*v.frame(k) }.channels[0][5]), [1.0, 2.0, 0.0]);
        assert!(unsafe { &*v.frame(2) }.silent);
    }

    #[test]
    fn only_what_changes_passes_over() {
        let (kept, old, new) = (constant(1.0, 4000), constant(8.0, 4000), constant(16.0, 4000));
        let before = Parts::new(vec![part(0, kept), part(0, old)]);
        let after = Parts::new(vec![part(0, kept), part(0, new), part(700, constant(32.0, 1))]);
        let out = play(&before, &[(5, &after)], 12);
        assert!(out[..640].iter().all(|x| *x == 9.0));
        assert_eq!(out[640], 9.0);
        // The new part begins after the exchange, so it is there at once.
        assert_eq!(out[700] - out[699] - 8.0 / 512.0, 32.0);
        assert!(out.windows(2).enumerate().all(|(i, w)| [699, 700].contains(&i) || (w[1] - w[0]).abs() < 0.02));
        assert!(out[1152..].iter().all(|x| *x == 17.0));
        // The same list again changes nothing.
        let same = Parts::new(vec![part(0, kept), part(0, old)]);
        assert!(play(&before, &[(3, &same)], 12).iter().all(|x| *x == 9.0));
    }
}
