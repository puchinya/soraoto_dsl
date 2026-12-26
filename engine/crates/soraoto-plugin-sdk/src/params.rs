use crate::{Change, Plugin};
use soraoto_dsp::math;
use soraoto_plugin_abi::abi::SoraotoParameterPointV1 as Point;

#[derive(Copy, Clone, Debug)]
pub enum Scale {
    Linear,
    /// log2(max / min)
    Log(f32),
    Power(f32),
    /// Number of values of a bool, int or enum.
    Steps(u32),
}

pub struct ParamDef {
    pub id: u32,
    pub min: f32,
    pub max: f32,
    /// Normalized default.
    pub default: f32,
    pub scale: Scale,
    pub linear: bool,
    pub read_only: bool,
}

/// Generated from the descriptor by `soraoto-plugin-build`.
pub struct Metadata {
    pub descriptor: &'static [u8],
    pub params: &'static [ParamDef],
    /// `(parameter ID, index)` in ascending ID order.
    pub ids: &'static [(u32, u16)],
    /// Preset ID and one normalized value per parameter.
    pub presets: &'static [(u32, &'static [f32])],
    /// Program list ID, program ID and encoded `ProgramInfoV1`.
    pub programs: &'static [(u32, u32, &'static [u8])],
    /// Whether the plugin keeps a state in the song, and one for its user.
    pub state: [bool; 2],
    /// Whether it has files of its own in the song, or places for files of the user.
    pub files: bool,
    /// Whether it writes into one of the places for files of the user.
    pub writes: bool,
    /// ID of each command, and the types of its arguments.
    pub commands: &'static [(&'static str, &'static [&'static str])],
    pub canvases: bool,
}

impl Metadata {
    pub(crate) fn index_of(&self, id: u32) -> Option<usize> {
        let at = self.ids.binary_search_by_key(&id, |e| e.0).ok()?;
        Some(self.ids[at].1 as usize)
    }
}

impl ParamDef {
    pub fn plain(&self, normalized: f32) -> f32 {
        let n = normalized;
        match self.scale {
            Scale::Linear => self.min + n * (self.max - self.min),
            Scale::Log(octaves) => self.min * math::exp2(octaves * n),
            Scale::Power(e) => self.min + math::powf(n, e) * (self.max - self.min),
            Scale::Steps(count) => self.min + ((n * count as f32) as u32).min(count - 1) as f32,
        }
    }
}

/// NaN becomes 0.
pub(crate) fn clamp01(v: f64) -> f32 {
    if v > 0.0 {
        if v < 1.0 {
            v as f32
        } else {
            1.0
        }
    } else {
        0.0
    }
}

/// The plain values of all parameters, for a plugin that derives its coefficients from them.
pub struct Values<const N: usize> {
    now: [f32; N],
    end: [f32; N],
    ramping: bool,
}

impl<const N: usize> Default for Values<N> {
    fn default() -> Self {
        Self { now: [0.0; N], end: [0.0; N], ramping: false }
    }
}

impl<const N: usize> Values<N> {
    /// For `Plugin::set_param`.
    pub fn set(&mut self, index: usize, change: Change) {
        (self.now[index], self.end[index]) = (change.value, change.end);
        self.ramping |= change.value != change.end;
    }
    pub fn get(&self) -> &[f32; N] {
        &self.now
    }
    /// Passes the frames of a segment to `render`: together while the values are constant, one by one in a ramp.
    #[inline(always)]
    pub fn each(&mut self, frames: usize, mut render: impl FnMut(core::ops::Range<usize>, &[f32; N])) {
        if !self.ramping {
            return render(0..frames, &self.now);
        }
        for i in 0..frames {
            let t = i as f32 / frames as f32;
            render(i..i + 1, &core::array::from_fn(|k| self.now[k] + (self.end[k] - self.now[k]) * t));
        }
        (self.now, self.ramping) = (self.end, false);
    }
}

const NONE: u32 = u32::MAX;

/// Automation state of one parameter. All zero is a valid idle state.
#[repr(C)]
#[derive(Copy, Clone)]
pub struct Track {
    /// Current normalized value, kept between blocks.
    pub value: f32,
    anchor: f32,
    anchor_frame: u32,
    next: u32,
    /// Entries `0..touched` of the block list the parameters that have points.
    touched: u32,
}

/// Applies the parameter points of one block, segment by segment.
pub struct Automation<'a> {
    points: &'a [Point],
    tracks: &'a mut [Track],
    count: usize,
}

impl<'a> Automation<'a> {
    pub fn new(meta: &Metadata, points: &'a [Point], tracks: &'a mut [Track]) -> Self {
        let mut count = 0;
        for t in tracks.iter_mut().take(if points.is_empty() { 0 } else { usize::MAX }) {
            t.next = NONE;
        }
        for (i, p) in points.iter().enumerate() {
            let Some(index) = meta.index_of(p.parameter_id).filter(|i| !meta.params[*i].read_only) else { continue };
            if tracks[index].next == NONE {
                let t = &mut tracks[index];
                (t.next, t.anchor, t.anchor_frame) = (i as u32, t.value, 0);
                tracks[count].touched = index as u32;
                count += 1;
            }
        }
        Self { points, tracks, count }
    }

    /// Takes the points due at `start` and passes the values of the segment to the plugin.
    /// Returns the end of the segment, at most `end`.
    pub fn begin_segment<P: Plugin>(&mut self, plugin: &mut P, start: u32, mut end: u32) -> u32 {
        let params = P::METADATA.params;
        let mut ramping = false;
        for k in 0..self.count {
            let index = self.tracks[k].touched as usize;
            let t = &mut self.tracks[index];
            while t.next != NONE && self.points[t.next as usize].sample_offset <= start {
                let p = &self.points[t.next as usize];
                (t.anchor, t.anchor_frame, t.value) = (clamp01(p.normalized_value), start, clamp01(p.normalized_value));
                plugin.set_param(index, constant(params[index].plain(t.value)));
                let rest = &self.points[t.next as usize + 1..];
                t.next = rest.iter().position(|q| q.parameter_id == p.parameter_id).map_or(NONE, |n| t.next + 1 + n as u32);
            }
            if t.next != NONE {
                end = end.min(self.points[t.next as usize].sample_offset);
                ramping |= params[index].linear;
            }
        }
        if ramping {
            end = end.min((start / P::RAMP_FRAMES + 1) * P::RAMP_FRAMES);
            for k in 0..self.count {
                let index = self.tracks[k].touched as usize;
                let t = &mut self.tracks[index];
                if t.next == NONE || !params[index].linear {
                    continue;
                }
                let p = &self.points[t.next as usize];
                let slope = (clamp01(p.normalized_value) - t.anchor) / (p.sample_offset - t.anchor_frame) as f32;
                let at = |frame: u32| t.anchor + slope * (frame - t.anchor_frame) as f32;
                t.value = at(end);
                plugin.set_param(index, Change { value: params[index].plain(at(start)), end: params[index].plain(t.value) });
            }
        }
        end
    }
}

pub(crate) fn constant(value: f32) -> Change {
    Change { value, end: value }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Audio, Config, Heap};

    #[derive(Default)]
    struct Probe(Vec<(usize, Change)>);
    static META: Metadata = Metadata { state: [false; 2], files: false, writes: false, commands: &[], canvases: false,
        descriptor: &[],
        params: &[
            ParamDef { id: 9, min: 0.0, max: 10.0, default: 0.0, scale: Scale::Linear, linear: true, read_only: false },
            ParamDef { id: 4, min: 0.0, max: 10.0, default: 0.0, scale: Scale::Linear, linear: false, read_only: false },
        ],
        ids: &[(4, 1), (9, 0)],
        presets: &[],
        programs: &[],
    };
    impl Plugin for Probe {
        const METADATA: &'static Metadata = &META;
        fn new(_: &Config, _: &mut Heap) -> Self {
            Self::default()
        }
        fn set_param(&mut self, index: usize, change: Change) {
            self.0.push((index, change));
        }
        fn process(&mut self, _: &mut Audio) {}
        fn reset(&mut self) {}
    }

    fn point(parameter_id: u32, sample_offset: u32, normalized_value: f64) -> Point {
        Point { parameter_id, sample_offset, normalized_value, gesture_id: 0 }
    }

    /// Segment ends and the calls the plugin saw.
    fn run(points: &[Point], tracks: &mut [Track; 2], frames: u32) -> (Vec<u32>, Vec<(usize, Change)>) {
        let (mut a, mut p) = (Automation::new(&META, points, tracks), Probe::default());
        let (mut at, mut ends) = (0, vec![]);
        while at < frames {
            at = a.begin_segment(&mut p, at, frames);
            ends.push(at);
        }
        (ends, p.0)
    }

    const ZERO: [Track; 2] = [Track { value: 0.0, anchor: 0.0, anchor_frame: 0, next: 0, touched: 0 }; 2];

    #[test]
    fn no_points_is_one_segment() {
        let (ends, calls) = run(&[], &mut ZERO.clone(), 128);
        assert_eq!((ends, calls.len()), (vec![128], 0));
    }

    #[test]
    fn step_parameter_splits_only_at_its_points() {
        let mut t = ZERO;
        let (ends, calls) = run(&[point(4, 0, 0.5), point(4, 50, 1.0), point(77, 60, 1.0)], &mut t, 128);
        assert_eq!(ends, [50, 128]);
        assert_eq!(calls, [(1, constant(5.0)), (1, constant(10.0))]);
        assert_eq!(t[1].value, 1.0);
    }

    #[test]
    fn linear_parameter_ramps_from_the_previous_value_and_then_holds() {
        let mut t = ZERO;
        let (ends, calls) = run(&[point(9, 40, 1.0)], &mut t, 128);
        assert_eq!(ends, [16, 32, 40, 128]);
        for (i, (from, to)) in [(0.0, 4.0), (4.0, 8.0), (8.0, 10.0), (10.0, 10.0)].into_iter().enumerate() {
            assert!((calls[i].1.value - from).abs() < 1e-5 && (calls[i].1.end - to).abs() < 1e-5, "{i}: {:?}", calls[i]);
        }
        assert_eq!(t[0].value, 1.0);
        assert_eq!(run(&[point(9, 0, f64::NAN)], &mut t, 1).1, [(0, constant(0.0))]);
    }

    #[test]
    fn values_ramp_and_then_hold() {
        let mut v = Values::<2>::default();
        let run = |v: &mut Values<2>| {
            let mut calls = vec![];
            v.each(4, |r, p| calls.push((r, *p)));
            calls
        };
        v.set(0, constant(3.0));
        assert_eq!(run(&mut v), [(0..4, [3.0, 0.0])]);
        v.set(1, Change { value: 0.0, end: 4.0 });
        assert_eq!(run(&mut v), (0..4).map(|i| (i..i + 1, [3.0, i as f32])).collect::<Vec<_>>());
        assert_eq!(run(&mut v), [(0..4, [3.0, 4.0])]);
    }

    #[test]
    fn plain_values() {
        let def = |scale| ParamDef { id: 0, min: 20.0, max: 80.0, default: 0.0, scale, linear: false, read_only: false };
        assert!((def(Scale::Log(2.0)).plain(0.5) - 40.0).abs() < 1e-3);
        assert!((def(Scale::Power(2.0)).plain(0.5) - 35.0).abs() < 1e-3);
        assert_eq!([0.0, 0.34, 1.0].map(|n| def(Scale::Steps(3)).plain(n)), [20.0, 21.0, 22.0]);
    }
}
