//! The drums of General MIDI, each as the partials and bands of noise of one hit.
use crate::{kits::Kit, voice::{Band, Voice}};
use soraoto_dsp::{math::{exp, powf}, rng::Noise};

/// Kick, snare, hats, toms, cymbals, percussion.
pub const FAMILIES: usize = 6;

pub fn family(key: i32) -> usize {
    match key {
        35 | 36 => 0,
        37..=40 => 1,
        42 | 44 | 46 => 2,
        41 | 43 | 45 | 47 | 48 | 50 => 3,
        49 | 51 | 52 | 53 | 55 | 57 | 59 => 4,
        54 | 56 | 58 | 60..=82 => 5,
        _ => 2,
    }
}

/// Loudness of each sound, from key 35 on, so that the drums stand in the balance of a kit.
const LEVELS: [f32; 48] = [
    0.899, 0.856, 0.713, 0.576, 0.496, 0.597, 0.585, 0.316, 0.559, 0.510, 0.542, 0.206,
    0.536, 0.531, 0.237, 0.527, 0.310, 0.234, 0.298, 0.261, 0.197, 0.482, 0.239, 1.673,
    0.310, 0.558, 0.539, 0.829, 0.470, 0.445, 0.491, 0.489, 0.344, 0.362, 0.684, 0.686,
    0.805, 0.459, 1.172, 0.824, 0.547, 0.848, 0.819, 0.485, 0.412, 0.271, 0.119, 0.759,
];

pub fn level(key: i32) -> f32 {
    LEVELS[if (35..83).contains(&key) { key - 35 } else { 42 - 35 } as usize]
}

/// The keys that a hit stops, and in how many seconds: a closed hat the open one, a drum with a long tail itself.
pub fn stops(key: i32) -> (&'static [i32], f32) {
    match key {
        42 | 44 => (&[46], 0.03),
        46 => (&[46], 0.05),
        35 | 36 => (&[35, 36], 0.03),
        62 => (&[63, 62], 0.02),
        63 => (&[63, 62], 0.03),
        71 | 72 => (&[71, 72], 0.02),
        78 | 79 => (&[78, 79], 0.03),
        80 | 81 => (&[80, 81], 0.02),
        _ => (&[], 0.0),
    }
}

/// What a hit depends on besides its key.
pub struct Hit<'a> {
    pub kit: &'a Kit,
    pub tone: f32,
    pub punch: f32,
    pub click: f32,
    pub wires: f32,
    pub velocity: f32,
    /// Factors of the pitch and of the seconds.
    pub tune: f32,
    pub decay: f32,
    /// From 0 to 1, how much hits differ.
    pub human: f32,
}

/// A plate that swings in very many ways at once: partials between two frequencies, most of them around the `peak`.
struct Metal {
    count: usize,
    low: f32,
    high: f32,
    peak: f32,
    level: f32,
    /// Seconds up to 1 kHz, and how much shorter higher partials are, as an exponent.
    seconds: f32,
    shorter: f32,
    /// The same number always is the same piece of metal.
    piece: u32,
}

impl Metal {
    fn strike(&self, v: &mut Voice, noise: &mut Noise, human: f32) {
        let mut table = Noise(self.piece);
        (0..4).for_each(|_| _ = table.next());
        let scale = self.level / powf(self.count as f32, 0.5);
        for i in 0..self.count {
            let at = (i as f32 + 0.5 + 0.45 * table.next()) / self.count as f32;
            let hz = self.low * powf(self.high / self.low, powf(at, 0.8));
            let away = hz / self.peak;
            let tilt = 2.0 * away / (1.0 + away * away);
            // Every stroke meets the metal at another place.
            let here = (1.0 + 0.6 * table.next()) * (1.0 + 2.0 * human * noise.next());
            let seconds = self.seconds * powf(hz / 1000.0, -self.shorter).min(1.0) * (1.0 + 0.3 * table.next());
            v.partial([hz, scale * tilt * here, seconds, 0.7 * table.next()]);
        }
    }
}

const NONE: Band = [1000.0, 1.0, 0.0, 0.001, 0.001];
/// Partials of a skin that is struck beside its middle, over a closed body.
const SKIN: [f32; 8] = [1.0, 1.52, 1.98, 2.31, 2.89, 3.45, 4.1, 5.2];

/// Puts the sound of a key into an empty voice.
pub fn strike(v: &mut Voice, key: i32, h: &Hit, noise: &mut Noise) {
    let k = h.kit;
    let (t, d) = (h.tune, h.decay);
    // Strong hits are brighter. 1 at a velocity of 0.8.
    let edge = 0.36 + 0.8 * h.velocity;
    let bright = k.air * (0.55 + 0.9 * h.tone) * edge;
    let metal = |count, low: f32, high: f32, peak: f32, level: f32, seconds: f32, shorter: f32, piece: u32| Metal { count, low: low * t, high: high * t, peak: peak * t, level, seconds: seconds * d, shorter, piece };
    let skin = |levels: [f32; 8], seconds: f32, shorter: f32| core::array::from_fn(|i| [SKIN[i], levels[i], seconds * powf(SKIN[i], -shorter)]);
    let pure = |seconds: f32| [[1.0, 1.0, seconds], [2.0, 0.06, seconds * 0.4], [1.0, 0.0, 1.0], [1.0, 0.0, 1.0], [1.0, 0.0, 1.0], [1.0, 0.0, 1.0], [1.0, 0.0, 1.0], [1.0, 0.0, 1.0]];
    v.place(0.0, k.drive);
    match key {
        // Kicks.
        35 | 36 => {
            let deeper = if key == 35 { 0.9 } else { 1.0 };
            let [hz, fast, slow, seconds] = k.kick;
            let hz = hz * t * deeper;
            let seconds = seconds * d * (1.25 - 0.4 * h.punch) * 1.5;
            let fast = fast * (0.6 + 0.65 * h.punch) * (0.7 + 0.3 * edge);
            let parts = if k.analog { pure(seconds) } else { skin([1.0, 0.1 * edge, 0.05 * edge, 0.03, 0.02, 0.0, 0.0, 0.0], seconds, 1.6) };
            v.skin(hz, [[fast, 0.009], [slow, 0.045]], parts);
            let click = k.beater * h.click * 2.0 * (0.5 + 0.7 * h.punch) * edge * edge;
            v.hiss([[3400.0 * (0.8 + 0.2 * k.air), 0.8, 0.55 * click, 0.0003, 0.012], [1300.0, 0.9, 0.35 * click, 0.0003, 0.022], [6500.0, 0.8, 0.24 * click * k.air, 0.0003, 0.007], [240.0, 0.8, 0.22 * k.beater, 0.001, 0.09]], 0.0);
        }
        // Stick across the rim.
        37 => {
            if k.analog {
                [[1720.0, 0.8, 0.05, 0.0], [480.0, 0.7, 0.04, 0.0]].into_iter().for_each(|p: [f32; 4]| v.partial([p[0] * t, p[1], p[2] * d, p[3]]));
            } else {
                for (hz, level, seconds) in [(428.0, 0.45, 0.07), (920.0, 0.8, 0.075), (1780.0, 0.6, 0.055), (2540.0, 0.35 * edge, 0.04), (3630.0, 0.22 * edge, 0.03), (5150.0, 0.12 * edge, 0.02)] {
                    v.partial([hz * t, level, seconds * d, 0.0]);
                }
            }
            v.hiss([[2600.0, 0.9, 0.5 * bright, 0.0002, 0.014], [900.0, 1.0, 0.3, 0.0002, 0.03], [6200.0, 0.8, 0.2 * bright, 0.0002, 0.01], [220.0, 1.0, 0.16, 0.001, 0.06]], 0.0);
        }
        // Snares.
        38 | 40 => {
            let [hz, seconds, rattle, level] = k.snare;
            let second = key == 40;
            let hz = hz * t * if second { 1.14 } else { 1.0 };
            let seconds = seconds * d * if second { 0.8 } else { 1.0 };
            let level = level * h.wires * 2.8 * (0.62 + 0.76 * h.tone);
            let rattle = rattle * d;
            if k.analog {
                v.skin(hz, [[0.5, 0.008], [0.04, 0.05]], [[1.0, 0.75, seconds], [1.83, 0.4, seconds * 0.7], [1.0, 0.0, 1.0], [1.0, 0.0, 1.0], [1.0, 0.0, 1.0], [1.0, 0.0, 1.0], [1.0, 0.0, 1.0], [1.0, 0.0, 1.0]]);
            } else {
                v.skin(hz, [[0.3 * edge, 0.007], [0.07, 0.05]], skin([0.8, 0.42, 0.26, 0.2, 0.15 * edge, 0.1 * edge, 0.07 * edge, 0.04 * edge], seconds * 1.3, 0.75));
                // Ring of the shell.
                [(hz * 2.72, 0.06), (hz * 4.35, 0.045), (hz * 6.9, 0.03)].into_iter().for_each(|(hz, level)| v.partial([hz, level * edge, seconds * 1.2, 0.0]));
            }
            // The stick, then the wires, which come a little later and rattle on.
            v.hiss([[1900.0, 0.7, 0.3 * level, 0.0006, rattle * 0.75], [4300.0, 0.7, 0.42 * level * bright, 0.0008, rattle], [8200.0, 0.7, 0.36 * level * bright * edge, 0.0008, rattle * 0.85], [900.0, 0.8, 0.2 * level, 0.001, rattle * 0.5]], 0.28);
            v.hiss([[3000.0, 0.7, 0.75 * edge * k.air, 0.0002, 0.016], [6000.0, 0.7, 0.32 * level * bright, 0.0015, rattle * 1.25], [11500.0, 0.8, 0.22 * level * bright * edge, 0.001, rattle * 0.6], [420.0, 0.9, 0.3, 0.0005, 0.05]], -0.28);
        }
        // Hands.
        39 => {
            let tail = if k.analog { 0.26 } else { 0.3 } * d;
            v.hiss([[1080.0 * t, 1.5, 0.9, 0.0004, tail], [1750.0 * t, 1.2, 0.6, 0.0004, tail * 0.7], [2900.0 * t, 0.9, 0.42 * bright, 0.0003, tail * 0.55], [6200.0 * t, 0.8, 0.26 * bright, 0.0003, tail * 0.4]], 0.4);
            v.hiss([[980.0 * t, 1.6, 0.8, 0.0004, tail], [1500.0 * t, 1.3, 0.6, 0.0004, tail * 0.8], [2450.0 * t, 0.9, 0.42 * bright, 0.0003, tail * 0.6], [7600.0 * t, 0.8, 0.24 * bright, 0.0003, tail * 0.4]], -0.4);
            v.again([(0.0098, 0.85), (0.0201, 0.75), (0.0312, 1.0), (0.0, 0.0)]);
        }
        // Toms, and timbales over a shell of metal.
        41 | 43 | 45 | 47 | 48 | 50 | 65 | 66 => {
            let shell = key > 60;
            let hz = match key {
                41 => 74.0,
                43 => 88.0,
                45 => 106.0,
                47 => 126.0,
                48 => 148.0,
                50 => 174.0,
                65 => 330.0,
                _ => 246.0,
            };
            let [pitch, seconds, bend] = if shell { [1.0, 0.45, 0.06] } else { k.tom };
            let hz = hz * pitch * t;
            let seconds = seconds * d * powf(110.0 / hz, 0.25) * 1.6;
            let parts = if k.analog && !shell { pure(seconds * 0.8) } else { skin([1.0, 0.42, 0.2, 0.17, 0.1 * edge, 0.07 * edge, 0.05 * edge, 0.03 * edge], seconds, 1.25) };
            v.skin(hz, [[bend * 0.9 * edge, 0.012], [bend * 0.5, 0.09]], parts);
            if shell {
                [(2.72, 0.12, 0.5), (4.4, 0.1, 0.45), (6.3, 0.07, 0.35), (8.9, 0.05, 0.25)].into_iter().for_each(|(ratio, level, seconds): (f32, f32, f32)| v.partial([hz * ratio, level * edge, seconds * d, 0.0]));
            }
            v.hiss([[2700.0, 0.8, 0.34 * edge * edge * k.air, 0.0002, 0.014], [900.0, 0.8, 0.26 * edge, 0.0003, 0.03], [hz * 2.6, 1.2, 0.18, 0.001, 0.12 * d], [5500.0, 0.8, 0.1 * bright, 0.0003, 0.02]], 0.0);
            // High ones right, low ones left, as the audience sees it.
            v.place(if shell { 0.12 } else { 0.6 - 0.6 * powf(110.0 / hz, 0.5).clamp(0.6, 1.4) }, k.drive * 0.6);
        }
        // Hats: closed, by foot, open.
        46 | 44 | 42 | ..=34 | 83.. => {
            let [size, ring] = k.hat;
            let open = key == 46;
            // The harder a hat is struck, the wider it opens.
            let seconds = match key {
                46 => 1.15,
                44 => 0.075,
                _ => 0.075 + 0.05 * h.velocity,
            } * ring;
            let foot = if key == 44 { 0.55 } else { 1.0 };
            if k.analog {
                // Six square waves that do not fit together, above a high-pass.
                for (n, hz) in [205.3, 304.4, 369.6, 522.7, 540.0, 800.0].into_iter().enumerate() {
                    for i in 0..8 {
                        let harmonic = ((6200.0 / hz) as i32 | 1) as f32 + 2.0 * (i * (1 + (n < 3) as usize)) as f32;
                        v.partial([hz * harmonic * t, 0.09 * (1.0 + 0.1 * i as f32) * bright, seconds * d * 0.8, if n % 2 == 0 { 0.15 } else { -0.15 }]);
                    }
                }
            } else {
                metal(48, 2600.0 * size, 15500.0 * size, 8200.0 * size * (0.45 + 0.55 * edge), 0.72 * foot, seconds * 1.5, 0.22, if open { 7_771 } else { 7_772 }).strike(v, noise, h.human);
            }
            let (low, high) = (0.42 * foot, 0.5 * bright * edge * foot);
            v.hiss([[5200.0 * size * t, 0.8, low, 0.0006, seconds * d * 0.7], [8600.0 * size * t, 0.8, high, 0.0006, seconds * d], [12500.0 * size * t, 0.8, high, 0.0006, seconds * d * 0.8], [3400.0, 0.9, 0.35 * edge * foot, 0.0002, 0.012]], 0.35);
            v.hiss([[6400.0 * size * t, 0.8, low, 0.0008, seconds * d * 0.8], [10200.0 * size * t, 0.8, high, 0.0008, seconds * d], [14500.0 * size * t, 0.8, high * 0.8, 0.0006, seconds * d * 0.7], [430.0, 1.0, 0.1 * foot, 0.0006, 0.03]], -0.35);
            v.place(0.14, k.drive * 0.3);
        }
        // Rides, on the bow and on the bell.
        51 | 53 | 59 => {
            let [size, ring] = [k.cymbal[0], k.cymbal[1] * 1.4];
            let size = size * if key == 59 { 1.1 } else { 1.0 };
            let bell = key == 53;
            metal(34, 420.0 * size, 9500.0 * size, 3300.0 * size, if bell { 0.45 } else { 0.6 }, 4.2 * ring, 0.55, 5_101 + key as u32).strike(v, noise, h.human);
            let cup: [(f32, f32); 6] = if bell { [(782.0, 0.5), (1386.0, 0.42), (2077.0, 0.34), (2934.0, 0.25), (3961.0, 0.17), (5210.0, 0.12)] } else { [(1132.0, 0.09), (2318.0, 0.13), (3467.0, 0.16), (4590.0, 0.14), (5873.0, 0.1), (7411.0, 0.07)] };
            cup.into_iter().for_each(|(hz, level)| v.partial([hz * size * t, level, if bell { 2.6 } else { 0.7 } * ring * d * powf(hz / 1000.0, -0.4), 0.05]));
            let wash = if bell { 0.5 } else { 1.0 };
            v.hiss([[3800.0 * size, 0.8, 0.2 * wash, 0.004, 1.7 * ring * d], [6900.0 * size, 0.8, 0.26 * wash * bright, 0.004, 1.2 * ring * d], [11000.0 * size, 0.8, 0.2 * wash * bright, 0.003, 0.7 * ring * d], [5200.0, 0.8, 0.5 * edge * k.air, 0.0002, 0.018]], 0.4);
            v.hiss([[4900.0 * size, 0.8, 0.2 * wash, 0.005, 1.5 * ring * d], [8600.0 * size, 0.8, 0.24 * wash * bright, 0.004, 0.95 * ring * d], [13500.0 * size, 0.8, 0.14 * wash * bright, 0.003, 0.5 * ring * d], [2600.0, 0.8, 0.22 * edge, 0.0002, 0.012]], -0.4);
            v.place(-0.2, k.drive * 0.15);
        }
        // Crashes, china, splash.
        49 | 52 | 55 | 57 => {
            let [size, ring] = [k.cymbal[0], k.cymbal[1] * 1.7];
            let (size, ring, trash) = match key {
                49 => (size, ring, 1.0),
                57 => (size * 0.88, ring * 1.12, 1.0),
                52 => (size * 0.8, ring * 0.62, 1.6),
                _ => (size * 1.45, ring * 0.36, 1.0),
            };
            metal(48, 330.0 * size, 12500.0 * size, 3600.0 * size, 0.8, 4.4 * ring, 0.6, 4_900 + key as u32).strike(v, noise, h.human);
            // The metal needs a moment to swing in all its ways: the highs come after the stroke.
            v.hiss([[1900.0 * size, 0.7, 0.3 * trash, 0.006, 1.7 * ring * d], [4300.0 * size, 0.7, 0.5 * trash, 0.009, 1.9 * ring * d], [7900.0 * size, 0.7, 0.62 * bright, 0.012, 1.5 * ring * d], [12500.0, 0.8, 0.5 * bright, 0.008, 0.95 * ring * d]], 0.5);
            v.hiss([[2900.0 * size, 0.7, 0.36 * trash, 0.007, 1.8 * ring * d], [5900.0 * size, 0.7, 0.55 * bright, 0.010, 1.7 * ring * d], [9900.0 * size, 0.7, 0.6 * bright, 0.012, 1.2 * ring * d], [4600.0, 0.8, 0.8 * edge * k.air, 0.0002, 0.03]], -0.5);
            v.place(if key == 57 || key == 52 { -0.24 } else { 0.24 }, k.drive * 0.25);
        }
        // Tambourine: jingles that meet a few times.
        54 => {
            metal(40, 3900.0, 14500.0, 8300.0, 0.7, 0.42, 0.5, 5_401).strike(v, noise, h.human);
            v.hiss([[5200.0 * t, 1.0, 0.3, 0.001, 0.09 * d], [8300.0 * t, 1.0, 0.7 * bright, 0.001, 0.2 * d], [11800.0 * t, 0.9, 0.6 * bright, 0.001, 0.16 * d], [340.0, 1.2, 0.18, 0.0006, 0.05]], 0.3);
            v.hiss([[6400.0 * t, 1.1, 0.4, 0.001, 0.12 * d], [9700.0 * t, 1.0, 0.7 * bright, 0.001, 0.2 * d], [14000.0 * t, 0.9, 0.4 * bright, 0.001, 0.12 * d], NONE], -0.3);
            v.again([(0.021, 0.6), (0.046, 0.4), (0.0, 0.0), (0.0, 0.0)]);
            v.place(0.16, 0.1);
        }
        // Cowbell and agogos: two tones and their overtones.
        56 | 67 | 68 => {
            let (low, high, seconds) = match key {
                56 => (562.0, 845.0, 0.32),
                67 => (908.0, 1370.0, 0.5),
                _ => (680.0, 1022.0, 0.55),
            };
            let seconds = seconds * d;
            for (hz, level, share) in [(low, 0.55, 1.0), (high, 0.62, 0.9), (low * 2.71, 0.26, 0.6), (high * 2.43, 0.24, 0.5), (low * 4.9, 0.15 * edge, 0.35), (high * 4.4, 0.13 * edge, 0.3), (high * 6.2, 0.08 * edge, 0.2)] {
                v.partial([hz * t, level, seconds * share, 0.0]);
                v.partial([hz * t, level * 0.8, seconds * share * 0.18, 0.0]);
            }
            v.hiss([[3300.0, 0.9, 0.35 * edge, 0.0002, 0.012], [low * 1.5, 1.2, 0.2, 0.0004, 0.03], NONE, NONE], 0.0);
            v.place(0.14, 0.3);
        }
        // Vibraslap: teeth that rattle ever more softly.
        58 => {
            v.hiss([[2150.0 * t, 5.0, 1.5, 0.0003, 0.05], [3500.0 * t, 4.0, 1.0, 0.0003, 0.04], [5400.0 * t, 3.0, 0.5 * bright, 0.0003, 0.03], [2700.0 * t, 5.0, 0.32, 0.02, 0.75 * d]], 0.2);
            v.again([(0.042, 0.85), (0.083, 0.7), (0.123, 0.55), (0.162, 0.42)]);
            v.lasts(0.9 * d);
            v.place(-0.2, 0.2);
        }
        // Bongos and congas: high, low; muted, open, low.
        60..=64 => {
            let (hz, seconds, slap) = match key {
                60 => (412.0, 0.2, 0.6),
                61 => (306.0, 0.26, 0.5),
                62 => (232.0, 0.075, 1.1),
                63 => (222.0, 0.42, 0.45),
                _ => (168.0, 0.5, 0.35),
            };
            v.skin(hz * t, [[0.12 * edge, 0.01], [0.035, 0.06]], skin([1.0, 0.36, 0.22, 0.14, 0.12 * edge, 0.09 * edge, 0.06 * edge, 0.04 * edge], seconds * d * 1.3, 1.1));
            // The hand, and the air of the open body.
            v.hiss([[1500.0, 0.9, 0.5 * slap * edge, 0.0003, 0.02], [3600.0, 0.9, 0.4 * slap * edge * edge, 0.0002, 0.014], [hz * t * 1.9, 1.5, 0.2, 0.0006, 0.06], [700.0, 1.0, 0.25 * slap, 0.0004, 0.03]], 0.0);
            v.place(if key < 62 { -0.22 } else { 0.22 }, 0.35);
        }
        // Cabasa, maracas, shaker: grains that take a moment to meet the wall.
        69 | 70 | 82 => {
            let (rise, seconds, hz) = match key {
                69 => (0.012, 0.09, 7600.0),
                70 => (0.003, 0.05, 6200.0),
                _ => (0.022, 0.1, 6900.0),
            };
            v.hiss([[hz * t * 0.72, 1.3, 0.35, rise, seconds * d], [hz * t, 1.2, 0.9 * bright, rise, seconds * d], [hz * t * 1.5, 1.0, 0.6 * bright, rise, seconds * d * 0.8], NONE], 0.12);
            v.hiss([[hz * t * 0.86, 1.3, 0.5, rise, seconds * d], [hz * t * 1.22, 1.2, 0.8 * bright, rise, seconds * d], [hz * t * 1.85, 1.0, 0.4 * bright, rise, seconds * d * 0.7], NONE], -0.12);
            v.place(-0.18, 0.1);
        }
        // Whistles, short and long.
        71 | 72 => {
            let seconds = if key == 71 { 0.16 } else { 0.5 } * d;
            v.hiss([[2350.0 * t, 45.0, 6.0, 0.008, seconds], [2420.0 * t, 40.0, 5.0, 0.008, seconds], [4760.0 * t, 25.0, 1.2, 0.008, seconds * 0.8], [3600.0, 0.7, 0.2, 0.005, seconds * 0.7]], 0.0);
            v.place(0.1, 0.4);
        }
        // Guiro, short and long.
        73 | 74 => {
            let gap = if key == 73 { 0.016 } else { 0.052 } * d;
            v.hiss([[2500.0 * t, 2.2, 0.9, 0.002, gap * 1.6], [4100.0 * t, 1.8, 0.8 * bright, 0.002, gap * 1.4], [6500.0 * t, 1.2, 0.4 * bright, 0.002, gap], [1300.0 * t, 2.0, 0.3, 0.002, gap]], 0.0);
            v.again([1.0, 2.0, 3.0, 4.0].map(|n| (gap * n, 0.75 + 0.08 * n)));
            v.place(0.2, 0.2);
        }
        // Claves and wood blocks.
        75..=77 => {
            let (hz, seconds, ratio) = match key {
                75 => (2480.0, 0.09, 2.6),
                76 => (980.0, 0.075, 2.38),
                _ => (740.0, 0.09, 2.31),
            };
            v.partial([hz * t, 0.95, seconds * d, 0.0]);
            v.partial([hz * ratio * t, 0.28 * edge, seconds * d * 0.5, 0.0]);
            v.partial([hz * ratio * 1.93 * t, 0.12 * edge, seconds * d * 0.3, 0.0]);
            v.partial([hz * 0.52 * t, 0.16, seconds * d * 0.6, 0.0]);
            v.hiss([[hz * 1.6, 1.0, 0.4 * edge, 0.0002, 0.008], [hz * 0.8, 1.5, 0.3, 0.0003, 0.02], [5200.0, 0.8, 0.12 * bright, 0.0002, 0.006], NONE], 0.0);
            v.place(0.15, 0.3);
        }
        // Cuica: its pitch rises, muted high and open low.
        78 | 79 => {
            let (hz, seconds) = if key == 78 { (610.0, 0.11) } else { (430.0, 0.24) };
            v.skin(hz * t, [[-0.3, 0.05], [0.0, 0.05]], [[1.0, 0.8, seconds * 3.0 * d], [2.0, 0.4, seconds * 2.6 * d], [3.0, 0.2, seconds * 2.0 * d], [4.0, 0.08, seconds * 1.6 * d], [1.0, 0.0, 1.0], [1.0, 0.0, 1.0], [1.0, 0.0, 1.0], [1.0, 0.0, 1.0]]);
            v.hiss([[hz * 2.0, 1.5, 0.25, 0.004, 0.1 * d], NONE, NONE, NONE], 0.0);
        }
        // Triangle, muted and open.
        80 | 81 => {
            let seconds = if key == 80 { 0.1 } else { 2.3 } * d;
            for (i, (hz, level)) in [(1178.0, 0.1), (2560.0, 0.18), (4043.0, 0.5), (5265.0, 0.62), (6803.0, 0.42), (8362.0, 0.36), (10270.0, 0.22), (12540.0, 0.14)].into_iter().enumerate() {
                let place = if i % 2 == 0 { 0.12 } else { -0.12 };
                // Two ways to swing that are almost the same: it shimmers.
                v.partial([hz * t, level * edge, seconds * exp(-0.09 * i as f32), place]);
                v.partial([(hz + 3.1) * t, level * edge * 0.4, seconds * exp(-0.09 * i as f32), -place]);
            }
            v.hiss([[7200.0, 0.8, 0.3 * bright, 0.0002, 0.008], NONE, NONE, NONE], 0.0);
            v.place(0.2, 0.0);
        }
    }
}
