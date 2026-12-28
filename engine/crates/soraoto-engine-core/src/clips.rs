//! Audio clips of a channel (spec §64). The samples of a file lie in memory once, and all that a clip does to them is
//! worked out for each project sample, so that every place sounds the same however it is reached.
use crate::{
    engine::{Frame, FRAMES},
    graph::from_db,
    plan,
    rendered::PASSING,
    time::{round, TimeMap},
};
use alloc::vec::Vec;
use soraoto_dsp::math::sin;

/// Samples of a decoded file at the rate of the engine. They stay valid and unchanged while a song uses them.
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct Sound {
    pub channels: [*const f32; 2],
    pub frames: u32,
}

#[derive(Copy, Clone, Debug, PartialEq)]
struct Loop {
    from: i64,
    to: i64,
    /// Times that it sounds, the first one too.
    count: i64,
    crossfade: i64,
}

#[derive(Copy, Clone, Debug, PartialEq)]
struct Fade {
    samples: i64,
    shape: u32,
}

impl Fade {
    fn gain(&self, at: i64) -> f32 {
        let u = at as f32 / self.samples as f32;
        match self.shape {
            0 => u,
            1 => sin(core::f32::consts::FRAC_PI_2 * u),
            2 => u * u,
            _ => 1.0 - (1.0 - u) * (1.0 - u),
        }
    }
}

/// Places count from the first sample that sounds, in the order in which they sound.
#[derive(Copy, Clone, Debug, PartialEq)]
struct Clip {
    /// Project sample.
    at: i64,
    length: i64,
    sound: Sound,
    /// Sample of the file that sounds first, and the direction.
    first: i64,
    step: i64,
    /// Samples of the file that the clip may use.
    region: i64,
    turns: Option<Loop>,
    gain: f32,
    fades: [Option<Fade>; 2],
}

impl Clip {
    fn new(c: &plan::Clip, sound: Sound, time: &TimeMap, rate: f64) -> Option<Self> {
        let frames = sound.frames as i64;
        let place = |s: f64| round(s * rate).clamp(0, frames);
        let (from, to) = (place(c.from), place(c.to));
        let region = to - from;
        let at = time.sample(c.at);
        let turns = c.turns.and_then(|t| {
            let (a, b) = (place(t.from).clamp(from, to), place(t.to).clamp(from, to));
            let (a, b) = if c.reverse { (to - b, to - a) } else { (a - from, b - from) };
            let count = if t.count == 0 { i64::MAX } else { t.count as i64 };
            (b > a && count > 1).then(|| Loop { from: a, to: b, count, crossfade: round(t.crossfade * rate).clamp(0, (b - a) / 2) })
        });
        let whole = turns.map_or(region, |t| (t.to - t.from).saturating_mul(t.count - 1).saturating_add(region));
        let length = c.length.map_or(whole, |l| whole.min(time.sample(c.at + l) - at));
        let fade = |f: Option<(f64, u32)>| f.map(|(s, shape)| Fade { samples: round(s * rate).min(length), shape }).filter(|f| f.samples > 0);
        (length > 0 && !sound.channels[0].is_null()).then(|| Self {
            at,
            length,
            sound,
            first: if c.reverse { to - 1 } else { from },
            step: if c.reverse { -1 } else { 1 },
            region,
            turns,
            gain: from_db(c.gain) as f32,
            fades: [fade(c.fades[0]), fade(c.fades[1])],
        })
    }

    /// The place in the region that sounds at `t`, the one that fades out under it with its age, and for how long that goes on.
    fn source(&self, t: i64) -> (i64, Option<(i64, i64)>, i64) {
        let Some(l) = self.turns.filter(|l| t >= l.to) else { return (t, None, self.turns.map_or(self.region, |l| l.to) - t) };
        let size = l.to - l.from;
        let (turn, phase) = ((t - l.from) / size, (t - l.from) % size);
        if turn >= l.count {
            let s = t - (l.count - 1) * size;
            return (s, None, self.region - s);
        }
        if phase < l.crossfade {
            return (l.from + phase, Some((l.to + phase, phase)), l.crossfade - phase);
        }
        (l.from + phase, None, size - phase)
    }

    /// Adds the samples from project sample `from` at `offset`. `passing` has the samples since an edit, and whether the
    /// clip came with it.
    unsafe fn add(&self, out: &mut Frame, offset: usize, from: i64, count: usize, passing: Option<(i64, bool)>) {
        let first = (self.at - from).max(0);
        let last = (self.at + self.length - from).min(count as i64);
        let mut i = first;
        while i < last {
            let t = from + i - self.at;
            let (s, under, left) = self.source(t);
            let end = last.min(i + left);
            let still = self.fades[0].is_none_or(|f| t >= f.samples) && self.fades[1].is_none_or(|f| t + end - i <= self.length - f.samples);
            for (o, samples) in out.channels.iter_mut().zip(self.sound.channels) {
                let read = |s: i64| *samples.offset((self.first + s * self.step) as isize);
                for k in 0..end - i {
                    let mut x = read(s + k);
                    if let (Some((other, age)), Some(l)) = (under, self.turns) {
                        let u = core::f32::consts::FRAC_PI_2 * (age + k) as f32 / l.crossfade as f32;
                        let y = if other + k < self.region { read(other + k) } else { 0.0 };
                        x = x * sin(u) + y * sin(core::f32::consts::FRAC_PI_2 - u);
                    }
                    x *= self.gain;
                    if !still {
                        let t = t + k;
                        if let Some(f) = self.fades[0].filter(|f| t < f.samples) {
                            x *= f.gain(t);
                        }
                        if let Some(f) = self.fades[1].filter(|f| self.length - t < f.samples) {
                            x *= f.gain(self.length - t);
                        }
                    }
                    let at = offset + (i + k) as usize;
                    if let Some((passed, rises)) = passing {
                        let u = ((passed + at as i64) as f32 / PASSING as f32).min(1.0);
                        x *= if rises { u } else { 1.0 - u };
                    }
                    o[at] += x;
                }
            }
            out.silent = false;
            i = end;
        }
    }
}

/// The clips of one channel, by their start.
#[derive(Default)]
pub struct Clips {
    clips: Vec<Clip>,
    longest: i64,
}
// SAFETY: the samples are only read, as `Sound` says.
unsafe impl Send for Clips {}
unsafe impl Sync for Clips {}

impl Clips {
    pub fn new<'a>(clips: impl Iterator<Item = &'a plan::Clip>, sounds: &[Sound], time: &TimeMap, rate: f64) -> Self {
        let mut clips: Vec<Clip> = clips.filter_map(|c| Clip::new(c, *sounds.get(c.audio)?, time, rate)).collect();
        clips.sort_by_key(|c| c.at);
        let longest = clips.iter().map(|c| c.length).max().unwrap_or(0);
        Self { clips, longest }
    }
    fn sounding(&self, from: i64, to: i64) -> impl Iterator<Item = &Clip> {
        let first = self.clips.partition_point(|c| c.at <= from.saturating_sub(self.longest));
        self.clips[first..].iter().take_while(move |c| c.at < to).filter(move |c| c.at + c.length > from)
    }
    /// Whether the same clip lies `shift` samples earlier.
    fn has(&self, clip: &Clip, shift: i64) -> bool {
        let moved = Clip { at: clip.at - shift, ..*clip };
        let first = self.clips.partition_point(|c| c.at < moved.at);
        self.clips[first..].iter().take_while(|c| c.at == moved.at).any(|c| *c == moved)
    }
}

/// What sounded before an edit, until it has passed over. Stays until the next edit, as workers free no memory.
pub struct Leaving {
    clips: Clips,
    /// Project samples that the edit moved this place, and the place.
    shift: i64,
    place: i64,
    passed: i64,
}

impl Leaving {
    pub fn new(clips: Clips, place: i64, shift: i64) -> Self {
        Self { clips, shift, place, passed: 0 }
    }
    pub fn pass(&mut self) {
        self.passed = (self.passed + FRAMES as i64).min(PASSING);
    }
}

/// Adds `count` samples from project sample `from` at `offset` of the frame.
///
/// # Safety
/// The sounds are alive.
pub unsafe fn add(now: &Clips, before: Option<&Leaving>, out: &mut Frame, offset: usize, from: i64, count: usize) {
    let to = from + count as i64;
    let before = before.filter(|b| b.passed < PASSING);
    for c in now.sounding(from, to) {
        // What begins later needs no transition.
        let rises = before.filter(|b| c.at < b.place && !b.clips.has(c, b.shift));
        c.add(out, offset, from, count, rises.map(|b| (b.passed, true)));
    }
    if let Some(b) = before {
        for c in b.clips.sounding(from - b.shift, to - b.shift).filter(|c| !now.has(c, -b.shift)) {
            c.add(out, offset, from - b.shift, count, Some((b.passed, false)));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use alloc::{boxed::Box, vec};

    const RATE: f64 = 1000.0;
    /// One sample is 1 ms, and a beat is 500 samples. Sample `i` of the file is `i + 1`.
    fn play(change: impl Fn(&mut plan::Clip), from: i64, count: usize) -> Vec<f32> {
        let samples: &'static [f32] = Box::leak((1..=1000).map(|i| i as f32).collect::<Vec<_>>().into_boxed_slice());
        let time = TimeMap::new(RATE, &[crate::time::Tempo { beat: 0.0, end_beat: f64::INFINITY, bpm: 120.0, end_bpm: 120.0, shape: crate::time::Shape::Step }], &[]).unwrap();
        let mut c = plan::Clip { channel: 0, audio: 0, at: 1.0, length: None, from: 0.0, to: 1.0, gain: 0.0, reverse: false, turns: None, fades: [None; 2] };
        change(&mut c);
        let clips = Clips::new([c].iter(), &[Sound { channels: [samples.as_ptr(); 2], frames: 1000 }], &time, RATE);
        let mut out = vec![];
        // Blocks that begin anywhere, in two pieces.
        for at in (from..from + count as i64).step_by(FRAMES) {
            let mut f = Frame::ZERO;
            unsafe { add(&clips, None, &mut f, 0, at, 37) };
            unsafe { add(&clips, None, &mut f, 37, at + 37, FRAMES - 37) };
            out.extend(f.channels[1]);
        }
        out.truncate(count);
        out
    }
    fn near(a: f32, b: f32) {
        assert!((a - b).abs() < 0.01 * b.abs().max(1.0), "{a} is not {b}");
    }

    #[test]
    fn a_plain_clip_is_the_file() {
        let out = play(|_| (), 0, 2000);
        for (i, x) in out.iter().enumerate() {
            assert_eq!(*x, if (500..1500).contains(&i) { (i - 499) as f32 } else { 0.0 }, "{i}");
        }
        assert_eq!(play(|_| (), 777, 500), out[777..1277]);
    }

    #[test]
    fn a_part_of_the_file_backwards_and_cut() {
        let out = play(|c| (c.from, c.to, c.reverse) = (0.1, 0.3, true), 500, 300);
        assert_eq!((out[0], out[199], out[200]), (300.0, 101.0, 0.0));
        let out = play(|c| c.length = Some(0.5), 500, 300);
        assert_eq!((out[249], out[250]), (250.0, 0.0));
        near(play(|c| c.gain = -20.0, 500, 200)[99], 10.0);
    }

    #[test]
    fn a_loop_goes_on_with_the_rest() {
        let turns = |count| Some(plan::Turns { from: 0.1, to: 0.3, count, crossfade: 0.0 });
        let out = play(|c| (c.to, c.turns) = (0.4, turns(3)), 500, 900);
        let want: Vec<f32> = (1..=300).chain(101..=300).chain(101..=300).chain(301..=400).map(|x| x as f32).chain([0.0; 100]).collect();
        assert_eq!(out, want);
        // Backwards it is the same part of the file.
        let out = play(|c| (c.to, c.reverse, c.turns) = (0.4, true, turns(2)), 500, 600);
        let want: Vec<f32> = (101..=400).rev().chain((101..=300).rev()).chain((1..=100).rev()).map(|x| x as f32).collect();
        assert_eq!(out, want);
        let out = play(|c| (c.length, c.turns) = (Some(8.0), turns(0)), 500, 4100);
        assert_eq!((out[300], out[3999], out[4000]), (101.0, 200.0, 0.0));
    }

    #[test]
    fn the_seam_of_a_loop_crossfades_and_keeps_its_time() {
        let turn = |to| Some(plan::Turns { from: 0.1, to, count: 2, crossfade: 0.05 });
        let out = play(|c| c.turns = turn(0.3), 500, 700);
        assert_eq!((out[299], out[350], out[500]), (300.0, 151.0, 301.0));
        near(out[300], 301.0);
        near(out[325], core::f32::consts::FRAC_1_SQRT_2 * (126.0 + 326.0));
        // Behind the end of the file there is nothing to fade out.
        assert_eq!(play(|c| c.turns = turn(1.0), 1500, 1)[0], 0.0);
    }

    #[test]
    fn fades_follow_their_curves() {
        for (shape, half) in [(0, 0.5), (1, core::f32::consts::FRAC_1_SQRT_2), (2, 0.25), (3, 0.75)] {
            let out = play(|c| c.fades = [Some((0.1, shape)), Some((0.2, shape))], 500, 1000);
            assert_eq!((out[0], out[100], out[800]), (0.0, 101.0, 801.0));
            near(out[50], 51.0 * half);
            near(out[900], 901.0 * half);
        }
        // Both at once multiply.
        near(play(|c| c.fades = [Some((1.0, 0)), Some((1.0, 0))], 500, 1000)[500], 501.0 * 0.25);
    }
}
