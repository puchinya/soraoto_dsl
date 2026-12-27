//! What makes a kit: the size, ring and touch of its drums.

pub const KITS: usize = 7;

#[derive(Copy, Clone)]
pub struct Kit {
    /// End of the pitch, how far above it the hit begins (fast and slow share), and seconds.
    pub kick: [f32; 4],
    /// Beater against the skin, and air in front of the drum.
    pub beater: f32,
    /// Pitch, seconds of the skin, seconds and level of the wires.
    pub snare: [f32; 4],
    /// Size of the metal of hats and of cymbals, as a factor of the pitch, and how long they ring.
    pub hat: [f32; 2],
    pub cymbal: [f32; 2],
    /// Pitch, seconds and bend of the toms.
    pub tom: [f32; 3],
    /// Highs of everything.
    pub air: f32,
    /// How dense strong parts get.
    pub drive: f32,
    /// Circuits instead of skins and metal.
    pub analog: bool,
    /// Loudness of the families, in the order of `FAMILIES`.
    pub levels: [f32; 6],
}

const STUDIO: Kit = Kit {
    kick: [52.0, 1.9, 0.35, 0.42], beater: 1.0, snare: [188.0, 0.24, 0.24, 1.0], hat: [1.0, 1.0], cymbal: [1.0, 1.0], tom: [1.0, 0.75, 0.24],
    air: 1.0, drive: 0.5, analog: false, levels: [1.0; 6],
};

/// Studio, pop, rock, EDM, lo-fi, jazz, analog.
pub const ALL: [Kit; KITS] = [
    STUDIO,
    Kit { kick: [55.0, 2.2, 0.35, 0.34], beater: 1.25, snare: [208.0, 0.2, 0.2, 1.1], hat: [1.06, 0.85], cymbal: [1.05, 0.85], tom: [1.08, 0.6, 0.26], air: 1.2, drive: 0.8, levels: [1.00, 0.99, 0.99, 1.00, 1.00, 1.00], ..STUDIO },
    Kit { kick: [48.0, 2.0, 0.4, 0.52], beater: 1.5, snare: [172.0, 0.32, 0.3, 1.0], hat: [0.95, 1.2], cymbal: [0.94, 1.2], tom: [0.9, 1.0, 0.3], air: 1.0, drive: 1.3, levels: [0.99, 0.99, 1.00, 1.00, 1.01, 1.00], ..STUDIO },
    Kit { kick: [47.0, 4.6, 0.7, 0.38], beater: 1.1, snare: [215.0, 0.16, 0.22, 1.45], hat: [1.12, 0.7], cymbal: [1.1, 0.75], tom: [1.12, 0.5, 0.6], air: 1.4, drive: 1.9, levels: [0.99, 0.99, 1.00, 1.00, 1.01, 1.00], ..STUDIO },
    Kit { kick: [51.0, 1.5, 0.3, 0.34], beater: 0.45, snare: [166.0, 0.2, 0.18, 0.75], hat: [0.8, 0.95], cymbal: [0.82, 1.0], tom: [0.84, 0.7, 0.2], air: 0.4, drive: 2.4, levels: [0.99, 1.00, 1.01, 1.00, 1.02, 1.00], ..STUDIO },
    Kit { kick: [66.0, 0.8, 0.2, 0.6], beater: 0.55, snare: [214.0, 0.36, 0.34, 0.8], hat: [0.9, 1.25], cymbal: [0.88, 1.25], tom: [1.24, 1.0, 0.14], air: 0.8, drive: 0.15, levels: [0.99, 1.00, 0.99, 1.00, 1.01, 1.01], ..STUDIO },
    Kit { kick: [48.0, 1.6, 0.12, 0.95], beater: 0.35, snare: [180.0, 0.2, 0.26, 1.2], hat: [1.0, 0.9], cymbal: [1.0, 0.9], tom: [0.95, 0.65, 0.5], air: 1.1, drive: 0.6, analog: true, levels: [0.99, 0.99, 0.99, 1.00, 1.00, 1.00], ..STUDIO },
];
