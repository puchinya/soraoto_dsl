//! What a note is judged by. Recordings and the piano go through the same measurement.
use crate::clip::{Clip, RATE};
use soraoto_grand_piano::Data;
use std::f64::consts::PI;

const SIZE: usize = 1 << 17;
/// Seconds from the onset.
pub const WINDOWS: [(f64, f64); 3] = [(0.0, 0.5), (0.5, 1.5), (2.0, 3.5)];
/// Bands between these partials.
const EDGES: [f64; 7] = [0.75, 1.5, 2.5, 5.5, 11.5, 22.5, 45.5];
const BANDS: usize = EDGES.len() - 1;
const PARTIALS: usize = 48;
/// Seconds around the release, which comes after one second.
const RELEASE: [(f64, f64); 5] = [(0.85, 1.0), (1.1, 1.35), (1.35, 1.6), (1.6, 2.0), (2.0, 2.6)];
pub const RELEASE_FRAMES: usize = 2 * RATE + RATE * 6 / 10;

/// What a number says. Levels are in dB, `Pitch` in cents.
#[derive(Copy, Clone, PartialEq, Debug)]
pub enum Kind {
    /// Loudness in a window.
    Level(usize),
    /// Below the fundamental: the knock of the case.
    Knock,
    /// Left minus right.
    Balance,
    Band(usize),
    /// Early level at one side, and late level.
    Partial,
    Pitch,
    /// Left after the release, relative to the held tone.
    Release,
}

fn db(x: f64) -> f64 {
    10.0 * (x + 1e-20).log10()
}

/// In place, `re` and `im` apart.
fn fft(re: &mut [f64], im: &mut [f64]) {
    let n = re.len();
    let bits = n.trailing_zeros();
    for i in 0..n {
        let j = i.reverse_bits() >> (usize::BITS - bits);
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }
    let turns: Vec<(f64, f64)> = (0..n / 2).map(|k| (-2.0 * PI * k as f64 / n as f64).sin_cos()).collect();
    let mut half = 1;
    while half < n {
        let step = n / 2 / half;
        for start in (0..n).step_by(2 * half) {
            for k in 0..half {
                let ((s, c), a, b) = (turns[k * step], start + k, start + k + half);
                let (x, y) = (re[b] * c - im[b] * s, re[b] * s + im[b] * c);
                (re[b], im[b]) = (re[a] - x, im[a] - y);
                (re[a], im[a]) = (re[a] + x, im[a] + y);
            }
        }
        half *= 2;
    }
}

struct Spectrum {
    /// Left and right power of each bin.
    bins: Vec<[f64; 2]>,
    /// From the sum of bins to a mean square, and from the peak of a sinusoid to its own.
    density: f64,
    peak: f64,
}

fn hz_of(bin: f64) -> f64 {
    bin * RATE as f64 / SIZE as f64
}
fn bin_of(hz: f64) -> f64 {
    hz * SIZE as f64 / RATE as f64
}

impl Spectrum {
    /// `falling`: the window starts with full weight, so that the attack counts.
    fn new(clip: &Clip, (from, to): (f64, f64), falling: bool) -> Self {
        let (start, n) = ((from * RATE as f64) as usize, ((to - from) * RATE as f64) as usize);
        let (mut re, mut im) = (vec![0.0; SIZE], vec![0.0; SIZE]);
        let (mut sum, mut square) = (0.0, 0.0);
        for (i, x) in clip.iter().skip(start).take(n).enumerate() {
            let t = i as f64 / n as f64;
            let w = if falling { 0.5 + 0.5 * (PI * t).cos() } else { 0.5 - 0.5 * (2.0 * PI * t).cos() };
            (sum, square) = (sum + w, square + w * w);
            (re[i], im[i]) = (x[0] as f64 * w, x[1] as f64 * w);
        }
        fft(&mut re, &mut im);
        let split = |i: usize| {
            let j = (SIZE - i) % SIZE;
            let (lr, li) = ((re[i] + re[j]) / 2.0, (im[i] - im[j]) / 2.0);
            let (rr, ri) = ((im[i] + im[j]) / 2.0, (re[j] - re[i]) / 2.0);
            [lr * lr + li * li, rr * rr + ri * ri]
        };
        Self { bins: (0..SIZE / 2).map(split).collect(), density: 2.0 / (SIZE as f64 * square), peak: 2.0 / (sum * sum) }
    }

    fn band(&self, low: f64, high: f64, weight: impl Fn(f64) -> f64) -> [f64; 2] {
        let range = bin_of(low).ceil().max(1.0) as usize..(bin_of(high).ceil() as usize).min(SIZE / 2);
        range.fold([0.0; 2], |s, i| {
            let w = self.density * weight(hz_of(i as f64));
            [s[0] + w * self.bins[i][0], s[1] + w * self.bins[i][1]]
        })
    }

    /// The strongest frequency within some cents: its power on both sides, and its place in cents if the peak lies inside.
    fn partial(&self, hz: f64, cents: f64) -> ([f64; 2], Option<f64>) {
        let both = |i: usize| self.bins[i][0] + self.bins[i][1];
        let (low, high) = (bin_of(hz * (-cents / 1200.0).exp2()) as usize, bin_of(hz * (cents / 1200.0).exp2()) as usize + 1);
        let best = (low..=high).max_by(|a, b| both(*a).total_cmp(&both(*b))).unwrap();
        let place = (best > low && best < high).then(|| {
            let [a, b, c] = [best - 1, best, best + 1].map(|i| db(both(i)));
            1200.0 * (hz_of(best as f64 + 0.5 * (a - c) / (a - 2.0 * b + c)) / hz).log2()
        });
        (self.bins[best].map(|x| x * self.peak), place)
    }
}

/// Loudness weighting of BS.1770 as a power.
fn weighting(hz: f64) -> f64 {
    let part = |b: [f64; 3], a: [f64; 2]| {
        let (s1, c1) = (2.0 * PI * hz / 48000.0).sin_cos();
        let (s2, c2) = (4.0 * PI * hz / 48000.0).sin_cos();
        let power = |x: f64, y: f64, z: f64| (x + y * c1 + z * c2).powi(2) + (y * s1 + z * s2).powi(2);
        power(b[0], b[1], b[2]) / power(1.0, a[0], a[1])
    };
    part([1.53512485958697, -2.69169618940638, 1.19839281085285], [-1.69065929318241, 0.73248077421585]) * part([1.0, -2.0, 1.0], [-1.99004745483398, 0.99007225036621])
}

/// Where the partials of a key are looked for.
#[derive(Clone)]
pub struct Ruler {
    key: usize,
    partials: Vec<f64>,
    first: f64,
    stiffness: f64,
}

impl Ruler {
    pub fn new(data: &Data, key: usize) -> Self {
        let (b, m) = (&data.string_inharmonicity_law, key as f64);
        let stiffness = (b[0] * m + b[1]).exp() + (b[2] * m + b[3]).exp();
        let (x, y) = (&data.string_stretch_key, &data.string_stretch_cents);
        let i = x.iter().position(|x| m <= *x).unwrap_or(x.len() - 1).max(1);
        let cents = y[i - 1] + (y[i] - y[i - 1]) * (m - x[i - 1]) / (x[i] - x[i - 1]);
        let first = 440.0 * ((m - 69.0 + cents / 100.0) / 12.0).exp2();
        let row = |t: usize| data.partial_bend_cents[t.min(29)];
        let (a, t) = ((key - 21) / 3, ((key - 21) % 3) as f64 / 3.0);
        let bend = row(a) * (1.0 - t) + row(a + 1) * t;
        let mut ruler = Self { key, partials: Vec::new(), first, stiffness };
        ruler.partials = (1..=PARTIALS)
            .map(|n| ruler.place(n as f64) * (bend / 1200.0 * (n as f64).powi(3) / ((n as f64).powi(3) + 2744.0)).exp2())
            .take_while(|f| *f < 14000.0)
            .collect();
        ruler
    }
    /// Also between the partials.
    fn place(&self, n: f64) -> f64 {
        n * self.first * ((1.0 + self.stiffness * n * n) / (1.0 + self.stiffness)).sqrt()
    }

    pub fn kinds(&self, windows: usize, release: bool) -> Vec<Kind> {
        let mut kinds = Vec::new();
        for w in 0..windows {
            kinds.push(Kind::Level(w));
            kinds.extend([Kind::Band(w); BANDS]);
        }
        kinds.extend([Kind::Knock, Kind::Balance]);
        for _ in &self.partials {
            kinds.extend([Kind::Partial, Kind::Partial]);
            if windows > 1 {
                kinds.push(Kind::Pitch);
            }
            if windows > 2 {
                kinds.push(Kind::Partial);
            }
        }
        if release {
            kinds.extend([Kind::Release; RELEASE.len() - 1]);
        }
        kinds
    }

    /// The numbers of `kinds` without the release, and how much each may be off: infinite where a recording says nothing.
    pub fn measure(&self, clip: &Clip, windows: usize) -> (Vec<f64>, Vec<f64>) {
        /// Noise of the recordings.
        const FLOOR: f64 = -84.0;
        let (mut values, mut slack) = (Vec::new(), Vec::new());
        let mut put = |value: f64, sd: f64, heard: bool| {
            values.push(value);
            slack.push(if heard { sd } else { f64::INFINITY });
        };
        let whole: Vec<_> = (0..windows).map(|w| Spectrum::new(clip, WINDOWS[w], w == 0)).collect();
        let sum = |x: [f64; 2]| x[0] + x[1];
        for (w, s) in whole.iter().enumerate() {
            // Later the room covers the highest keys.
            let heard = self.key < [200, 103, 94][w];
            let level = db(sum(s.band(self.place(EDGES[0]), 15000.0, weighting)));
            put(level, [1.5, 2.2, 3.2][w], heard && level > FLOOR);
            for e in EDGES.windows(2) {
                let (low, high) = (self.place(e[0]), self.place(e[1]).min(15000.0));
                let x = if low < high { db(sum(s.band(low, high, |_| 1.0))) } else { -200.0 };
                put(x, [4.5, 5.5, 7.0][w], heard && x > FLOOR && x > level - 38.0);
            }
        }
        let tone = whole[0].band(self.place(EDGES[0]), 15000.0, |_| 1.0);
        let knock = db(sum(whole[0].band(30.0, self.place(EDGES[0]), |_| 1.0)));
        put(knock, 5.0, self.key >= 48 && knock > db(sum(tone)) - 45.0);
        put(db(tone[0]) - db(tone[1]), 1.5, true);
        let early = Spectrum::new(clip, WINDOWS[0], false);
        let reach = if self.key < 60 { 30.0 } else { 20.0 };
        for (i, hz) in self.partials.iter().enumerate() {
            let gap = 0.5 * self.first;
            let noise = |s: &Spectrum| db(sum(s.partial(hz + gap, 5.0).0).max(sum(s.partial((hz - gap).max(20.0), 5.0).0)));
            // The highest string of the recorded piano is out of tune.
            let usable = self.key < 108;
            let (sides, _) = early.partial(*hz, reach);
            let clear = usable && db(sum(sides)) > noise(&early) + 10.0;
            sides.iter().for_each(|x| put(db(*x), 8.0, clear && db(*x) > -80.0));
            if let Some(s) = whole.get(1) {
                let (power, place) = s.partial(*hz, reach + 10.0);
                let clear = usable && i < 16 && db(sum(power)) > noise(s).max(FLOOR) + 15.0;
                put(place.unwrap_or(0.0), 4.0, clear && place.is_some());
            }
            if let Some(s) = whole.get(2) {
                let late = db(sum(s.partial(*hz, reach).0));
                put(late, 10.0, usable && self.key < 94 && late > noise(s).max(FLOOR) + 10.0);
            }
        }
        (values, slack)
    }
}

/// What is left after the release.
pub fn released(clip: &Clip) -> Vec<f64> {
    let level = |(from, to): (f64, f64)| {
        let part = &clip[(from * RATE as f64) as usize..(to * RATE as f64) as usize];
        db(part.iter().flatten().map(|x| (x * x) as f64).sum::<f64>() / part.len() as f64)
    };
    RELEASE[1..].iter().map(|w| level(*w) - level(RELEASE[0])).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use soraoto_grand_piano::DATA;

    #[test]
    fn a_sinusoid_is_measured() {
        let ruler = Ruler::new(&DATA, 60);
        let hz = ruler.partials[0] * (7.0f64 / 1200.0).exp2();
        let clip: Clip = (0..4 * RATE).map(|i| [0.2, 0.1].map(|a| (a * (2.0 * PI * hz * i as f64 / RATE as f64).sin()) as f32)).collect();
        let (kinds, (values, _)) = (ruler.kinds(3, false), ruler.measure(&clip, 3));
        assert_eq!(kinds.len(), values.len());
        let of = |kind: Kind| values[kinds.iter().position(|k| *k == kind).unwrap()];
        // 0.2^2 / 2 is -16.99 dB, and the first band holds both sides.
        assert!((of(Kind::Partial) + 16.99).abs() < 0.02 && (of(Kind::Band(1)) + 16.02).abs() < 0.02 && (of(Kind::Band(0)) + 16.02).abs() < 0.02);
        assert!((of(Kind::Balance) - 6.02).abs() < 0.02 && (of(Kind::Pitch) - 7.0).abs() < 0.1, "{} {}", of(Kind::Balance), of(Kind::Pitch));
    }
}
