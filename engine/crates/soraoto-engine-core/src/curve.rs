//! Automation curves in the sample domain and the parameter points made from them (spec §29.3, §29.4).
use crate::{
    plan::{self, Scale},
    time::{Shape, TimeMap},
};
use alloc::vec::Vec;
use core::cell::Cell;
use soraoto_dsp::math;
use soraoto_plugin_abi::abi::SoraotoParameterPointV1 as Point;

/// Samples between two values of a moving curve.
pub const GRID: i64 = 32;
/// Samples in which an edited value moves to the new one, about 20 ms.
pub const GLIDE: i64 = 1024;

#[derive(Copy, Clone, PartialEq)]
struct Key {
    at: i64,
    value: f64,
    shape: Shape,
}

/// Holds its first value before the first key and its last value after the last one.
#[derive(PartialEq)]
pub struct Curve {
    keys: Vec<Key>,
}

fn next_grid(t: i64) -> i64 {
    (t.div_euclid(GRID) + 1) * GRID
}

impl Curve {
    pub fn new(plan: &plan::Curve, time: &TimeMap) -> Self {
        Self { keys: plan.0.iter().map(|k| Key { at: time.sample(k.beat), value: k.value, shape: k.shape }).collect() }
    }

    pub fn zero() -> Self {
        Self { keys: [Key { at: 0, value: 0.0, shape: Shape::Step }].into() }
    }

    pub fn constant(&self) -> Option<f64> {
        let first = self.keys[0].value;
        self.keys.iter().all(|k| k.value == first).then_some(first)
    }

    fn last_key(&self, t: i64) -> Option<usize> {
        self.keys.partition_point(|k| k.at <= t).checked_sub(1)
    }

    fn moving(&self, i: usize) -> bool {
        self.keys[i].shape != Shape::Step && self.keys.get(i + 1).is_some_and(|n| n.value != self.keys[i].value)
    }

    pub fn eval(&self, t: i64) -> f64 {
        let Some(i) = self.last_key(t) else { return self.keys[0].value };
        let k = &self.keys[i];
        if !self.moving(i) {
            return k.value;
        }
        let n = &self.keys[i + 1];
        k.value + (n.value - k.value) * k.shape.apply((t - k.at) as f64 / (n.at - k.at) as f64)
    }

    /// First sample after `t` at which the value has to be evaluated again.
    pub fn next_change(&self, t: i64) -> i64 {
        let next = self.last_key(t).map_or(0, |i| i + 1);
        let key = self.keys.get(next).map_or(i64::MAX, |k| k.at);
        if next > 0 && self.moving(next - 1) {
            key.min(next_grid(t))
        } else {
            key
        }
    }

    /// Most keys inside any window of `frames` samples.
    fn density(&self, frames: i64) -> usize {
        let mut from = 0;
        (0..self.keys.len())
            .map(|i| {
                while self.keys[i].at - self.keys[from].at >= frames {
                    from += 1;
                }
                i - from + 1
            })
            .max()
            .unwrap_or(0)
    }
}

/// One automated parameter of a plugin. Several curves, such as the pedals of two hands, combine by maximum.
pub struct Lane {
    pub id: u32,
    min: f64,
    max: f64,
    scale: Scale,
    curves: Vec<Curve>,
    lfo: Option<plan::Lfo>,
    /// Sample and normalized value from which an edit moves to the curves.
    glide: Cell<Option<(i64, f64)>>,
    from: Option<f64>,
    step: bool,
}

impl Lane {
    pub fn new(p: &plan::Param, time: &TimeMap) -> Self {
        let curves: Vec<_> = p.curves.iter().map(|c| Curve::new(c, time)).collect();
        Self { id: p.id, min: p.min, max: p.max, scale: p.scale, curves, lfo: p.lfo, glide: Cell::new(None), from: p.from, step: p.step }
    }

    /// Moves to the curves from the value the plugin holds: `last`, unless that is unknown. Returns that value.
    pub fn glide(&self, time: &TimeMap, at: i64, last: f64) -> f64 {
        let held = if last.is_nan() { self.from.map_or(last, |v| self.normalize(v)) } else { last };
        // An unchanged curve goes on unchanged.
        if !held.is_nan() && !self.step && (self.normalized(time, at - 1) - held).abs() > 1e-9 {
            self.glide.set(Some((at, held)));
        }
        held
    }

    /// Forgets the movement of an edit.
    pub fn settle(&self) {
        self.glide.set(None);
    }

    /// Most points `points` writes for one block of `frames`, however it is divided.
    pub fn capacity(&self, frames: i64) -> usize {
        let keys: usize = self.curves.iter().map(|c| c.density(frames)).sum();
        2 * (keys + (frames / GRID) as usize + 3)
    }

    fn normalized(&self, time: &TimeMap, t: i64) -> f64 {
        let mut v = self.curves.iter().map(|c| c.eval(t)).fold(f64::NEG_INFINITY, f64::max);
        if let Some(lfo) = &self.lfo {
            let phase = time.musical(t).beat / lfo.period;
            let wave = lfo.wave.at(phase - floor(phase)) * lfo.amount;
            v = if lfo.relative { v * (1.0 + wave) } else { v + wave };
        }
        let n = self.normalize(v);
        match self.glide.get() {
            Some((at, held)) if t >= at && t - at < GLIDE => held + (n - held) * (t - at + 1) as f64 / GLIDE as f64,
            _ => n,
        }
    }

    fn normalize(&self, v: f64) -> f64 {
        let v = v.clamp(self.min, self.max);
        let n = match self.scale {
            _ if self.max <= self.min => 0.0,
            Scale::Linear => (v - self.min) / (self.max - self.min),
            Scale::Log => (math::ln((v / self.min) as f32) / math::ln((self.max / self.min) as f32)) as f64,
            Scale::Power(e) => math::powf(((v - self.min) / (self.max - self.min)) as f32, 1.0 / e as f32) as f64,
        };
        n.clamp(0.0, 1.0)
    }

    fn next_change(&self, t: i64) -> i64 {
        let next = self.curves.iter().map(|c| c.next_change(t)).min().unwrap_or(i64::MAX);
        let gliding = self.glide.get().is_some_and(|(at, _)| t >= at && t - at < GLIDE);
        if self.lfo.is_some() || gliding {
            next.min(next_grid(t))
        } else {
            next
        }
    }

    /// Writes the points for project samples `from..to`. `last` is the value the plugin holds, NaN when unknown.
    /// The plugin interpolates between neighbouring points, so each piece gets its first and last value.
    pub fn points(&self, time: &TimeMap, from: i64, to: i64, last: &mut f64, out: &mut Vec<Point>) {
        let mut t = from;
        while t < to {
            let next = self.next_change(t).min(to);
            let (first, end) = (self.normalized(time, t), self.normalized(time, next - 1));
            let mut push = |at: i64, value: f64| {
                debug_assert!(out.len() < out.capacity());
                out.push(Point { parameter_id: self.id, sample_offset: (at - from) as u32, normalized_value: value, gesture_id: 0 });
            };
            if first != *last || end != first {
                push(t, first);
            }
            // A constant piece needs its last value only when another point may follow in this block.
            if next - 1 > t && (end != first || next < to) {
                push(next - 1, end);
            }
            *last = end;
            t = next;
        }
        // A loop may come back to the same place.
        if self.glide.get().is_some_and(|(at, _)| to - at >= GLIDE) {
            self.glide.set(None);
        }
    }
}

fn floor(x: f64) -> f64 {
    let i = x as i64 as f64;
    if i > x {
        i - 1.0
    } else {
        i
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{plan::Key as K, time::Tempo};

    /// One beat is 1000 samples.
    fn time() -> TimeMap {
        let t = Tempo { beat: 0.0, end_beat: f64::INFINITY, bpm: 60.0, end_bpm: 60.0, shape: Shape::Step };
        TimeMap::new(1000.0, &[t], &[]).unwrap()
    }
    fn curve(keys: &[(f64, f64, Shape)]) -> plan::Curve {
        plan::Curve(keys.iter().map(|&(beat, value, shape)| K { beat, value, shape }).collect())
    }
    fn lane(curves: Vec<plan::Curve>) -> Lane {
        Lane::new(&plan::Param { id: 7, min: 0.0, max: 10.0, scale: Scale::Linear, curves, lfo: None, from: None, step: false }, &time())
    }
    /// What a plugin that follows §29.4 would hear, for any division into blocks.
    fn heard(lane: &Lane, blocks: &[i64]) -> Vec<f64> {
        let (mut last, mut value, mut from, mut out) = (f64::NAN, 0.0, 0, vec![]);
        for n in blocks {
            let mut points = Vec::with_capacity(lane.capacity(*n));
            lane.points(&time(), from, from + n, &mut last, &mut points);
            assert!(points.windows(2).all(|p| p[0].sample_offset < p[1].sample_offset));
            let mut anchor = (0u32, value);
            let mut next = 0;
            for i in 0..*n as u32 {
                while next < points.len() && points[next].sample_offset <= i {
                    anchor = (i, points[next].normalized_value);
                    next += 1;
                }
                value = match points.get(next) {
                    Some(p) => anchor.1 + (p.normalized_value - anchor.1) * (i - anchor.0) as f64 / (p.sample_offset - anchor.0) as f64,
                    None => anchor.1,
                };
                out.push(value);
            }
            from += n;
        }
        out
    }

    #[test]
    fn points_reproduce_the_curve() {
        use Shape::*;
        let c = curve(&[(0.05, 0.0, Linear), (0.2, 10.0, Step), (0.3, 2.0, Linear), (0.3, 8.0, Step), (0.301, 9.0, EaseIn), (0.5, 1.0, Step)]);
        let l = lane(vec![c]);
        for blocks in [&[128; 5][..], &[100, 1, 27, 128, 45, 83, 256]] {
            for (t, v) in heard(&l, blocks).into_iter().enumerate() {
                let want = l.curves[0].eval(t as i64) / 10.0;
                assert!((v - want).abs() < 0.006, "{t}: {v} {want}");
            }
        }
    }

    #[test]
    fn unchanged_values_cost_no_points() {
        let l = lane(vec![curve(&[(0.0, 5.0, Shape::Step)])]);
        let (mut last, mut out) = (f64::NAN, Vec::with_capacity(8));
        l.points(&time(), 0, 128, &mut last, &mut out);
        assert_eq!(out.len(), 1);
        l.points(&time(), 128, 256, &mut last, &mut out);
        assert_eq!(out.len(), 1);
    }

    #[test]
    fn curves_combine_by_maximum() {
        let l = lane(vec![curve(&[(0.0, 10.0, Shape::Step), (0.1, 0.0, Shape::Step)]), curve(&[(0.0, 0.0, Shape::Step), (0.05, 4.0, Shape::Step)])]);
        let v = heard(&l, &[128]);
        assert_eq!((v[0], v[99], v[100], v[127]), (1.0, 1.0, 0.4, 0.4));
    }
}
