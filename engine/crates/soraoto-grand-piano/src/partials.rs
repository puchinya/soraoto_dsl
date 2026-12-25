//! The partials of a string, four at a time: where they are, how strongly they reach the bridge and how fast they fade.
//!
//! A real board has far more modes than the 24 modelled ones, so each partial reaches the listener with its own strength
//! and loss. Both were measured at every third key: partials 1 to 32 one by one, higher ones in third-octave bands.
//! Within a band, and for the sign of the coupling, fixed pseudo-random values stand for the missing modes; without
//! them the partials of a low string stay aligned and its tone sweeps.
use crate::data::*;
use soraoto_dsp::{math64::ln, simd::F32x4};

const VOICED: usize = 32;
const COLUMNS: usize = 42;
/// First partial of the band after each one.
const BANDS: [usize; 9] = [41, 51, 64, 81, 102, 128, 162, 204, 256];
const SCATTER_LOSS: f32 = 0.8;
/// Groups of the sideways motion: partials 1 to 16.
pub const SIDE_GROUPS: usize = 4;

pub fn splat(x: f32) -> F32x4 {
    F32x4::splat(x)
}
/// sin for |x| <= pi/2.
#[inline(always)]
pub fn sin4(x: F32x4) -> F32x4 {
    let u = x * x;
    let sum = [-2.505_210_8e-8, 2.755_731_9e-6, -1.984_127e-4, 8.333_333e-3, -0.166_666_67, 1.0].into_iter().fold(splat(1.605_904_4e-10), |s, c| s * u + splat(c));
    x * sum
}
/// cos for 0 <= x <= pi.
#[inline(always)]
pub fn cos4(x: F32x4) -> F32x4 {
    sin4(splat(1.570_796_4) - x)
}

/// Coupling and loss of the partials of every key relative to an ideal string on the modelled board.
pub struct Voicing {
    port: [[f32; COLUMNS]; KEYS],
    loss: [[f32; COLUMNS]; KEYS],
    /// A string also moves sideways. That motion reaches the bridge weakly, so it fades slowly and forms the
    /// aftersound. One record for each key stands for all its strings.
    side_port: [[f32; 4 * SIDE_GROUPS]; KEYS],
    side_loss: [f32; KEYS],
}

/// What decides the partials of one string. Frequencies are pi f / rate.
pub struct Law {
    pub first: f32,
    pub stiffness: f32,
    pub inverse: f32,
    /// Loss per step: constant, with the square of the frequency, of the damper everywhere and under its felt.
    pub loss: [f32; 2],
    pub damper: f32,
    pub least: f32,
    pub felt: f32,
    pub bend: f32,
    pub key: usize,
    pub side: bool,
}

/// Four partials. `port` has the sign of the coupling.
pub struct Partials {
    pub n: F32x4,
    pub x: F32x4,
    pub port: F32x4,
    pub loss: F32x4,
}

/// Fixed pseudo-random bits of partials n+1 to n+4.
fn hash(n: usize, key: usize, a: i32, b: i32) -> [i32; 4] {
    core::array::from_fn(|lane| {
        let i = (n + lane + 1) as i32;
        i.wrapping_mul(i.wrapping_mul(a).wrapping_add((key + LOWEST + 1) as i32 * b))
    })
}

impl Voicing {
    pub fn init(&mut self) {
        for key in 0..KEYS {
            let (a, b, t) = rows(key, 30);
            for c in 0..COLUMNS {
                self.port[key][c] = db(data().partial_port_db[a][c] * (1.0 - t) + data().partial_port_db[b][c] * t) as f32;
                // A power, not an amplitude.
                self.loss[key][c] = db(2.0 * (data().partial_loss_db[a][c] * (1.0 - t) + data().partial_loss_db[b][c] * t)) as f32;
            }
            for c in 0..4 * SIDE_GROUPS {
                let (x, y) = (data().side_port[a][c], data().side_port[b][c]);
                let size = soraoto_dsp::math64::exp(ln(x.abs()) * (1.0 - t) + ln(y.abs()) * t);
                self.side_port[key][c] = if (if t < 0.5 { x } else { y }) < 0.0 { -size } else { size } as f32;
            }
            self.side_loss[key] = db(2.0 * between(&data().side_loss_db, key)) as f32;
        }
    }

    /// Strength of the coupling, without its sign, and loss of partials n+1 to n+4.
    #[inline(always)]
    pub fn at(&self, n: usize, key: usize) -> (F32x4, F32x4) {
        let (port, loss) = (&self.port[key], &self.loss[key]);
        if n < VOICED {
            return (F32x4::load(&port[n..]), F32x4::load(&loss[n..]));
        }
        let column = |lane: usize| VOICED + BANDS.iter().take_while(|top| n + lane + 1 >= **top).count();
        let c: [usize; 4] = core::array::from_fn(column);
        let scatter = F32x4::new(hash(n, key, 24571, 40503).map(|h| (h & 65535) as f32)) * splat(1.0 / 32768.0) - splat(1.0);
        // Where partials are densest, they scatter most.
        let share = 0.3 + 0.65 * ((54.0 - (key + LOWEST) as f64) / 18.0).clamp(0.0, 1.0);
        (F32x4::new(c.map(|c| port[c])) * (splat(1.0) + splat(share as f32) * scatter), F32x4::new(c.map(|c| loss[c])) * (splat(1.0) + splat(SCATTER_LOSS) * scatter))
    }

    /// Group `g` of a string.
    pub fn partials(&self, g: usize, law: &Law) -> Partials {
        let first = (4 * g) as f32;
        let n = F32x4::new([first + 1.0, first + 2.0, first + 3.0, first + 4.0]);
        // The windings of a bass string make it less stiff for high partials.
        let cube = n * n * n;
        let bend = splat(1.0) + splat(law.bend) * cube / (cube + splat(2744.0));
        let x = n * splat(law.first) * ((splat(1.0) + splat(law.stiffness) * n * n) * splat(law.inverse)).sqrt() * bend;
        let (mut port, mut loss) = self.at(4 * g, law.key);
        // The few partials of the top keys must not add up to a peak.
        let regular = if law.key + LOWEST > 101 { 1000 } else { 1 };
        let flips = hash(4 * g, law.key, 9001, 21001);
        let sign = F32x4::new(core::array::from_fn(|lane| {
            let flip = flips[lane] & 32768 != 0 && 4 * g + lane + 1 > regular;
            if flip == (lane % 2 == 1) { 1.0 } else { -1.0 }
        }));
        if law.side {
            port = port * F32x4::load(&self.side_port[law.key][4 * g..]);
            loss = loss * splat(self.side_loss[law.key]);
        }
        Partials { n, x, port: port * sign, loss: loss * (splat(law.loss[0]) + splat(law.loss[1]) * x * x) }
    }
}

impl Law {
    /// Loss per step, without the board. The damper spares partials with a node under its felt, averaged over its width.
    #[inline(always)]
    pub fn loss_of(&self, p: &Partials) -> F32x4 {
        if self.damper <= 0.0 {
            return p.loss;
        }
        let t = p.n * splat(data().string_damper_position as f32);
        let t = t - (t + splat(0.5)).floor();
        let a = sin4(t * splat(core::f32::consts::PI));
        let u = p.n * splat(self.felt);
        let y = (u - splat(2.0) * (u * splat(0.5) + splat(0.5)).floor()) * splat(core::f32::consts::FRAC_PI_2);
        let spared = (splat(1.0) - splat(2.0) * a * a) * splat(2.0) * sin4(y) * cos4(y) / (u * splat(core::f32::consts::PI));
        p.loss + splat(self.damper) * (splat(1.0) - spared) + splat(self.least)
    }
}
