//! Hammers. While one touches its key, the strings of that key are stepped in up to four parts of a sample, against a
//! felt whose force grows with a power of its compression.
use crate::{
    data::*,
    partials::{cos4, sin4, splat},
    strings::{only, wrap_half_turns, Group, Strand, FREE},
    GrandPiano, CONTACT_WORDS, SLOTS,
};
use soraoto_dsp::{
    math::powx4,
    math64::{exp, ln},
    simd::F32x4,
};

const SUBSTEPS: usize = 4;
/// From so many hammers at once they are stepped once a sample.
const CROWD: usize = 10;

#[derive(Copy, Clone)]
pub struct Contact {
    pub on: bool,
    pub key: usize,
    pub substeps: usize,
    /// Which contact began first.
    order: u32,
    /// Velocity, compression and mass of the hammer.
    velocity: f32,
    depth: f32,
    mass: f32,
    /// The felt: force at one metre, exponent and loss.
    stiffness: f32,
    exponent: f32,
    loss: f32,
    /// Seconds of a substep.
    step: f32,
    /// Force in each substep.
    force: [f32; SUBSTEPS],
    /// Velocity of the string at the hammer: free, for the bridge moving and after a force.
    free: [f32; SUBSTEPS],
    bridge: [f32; SUBSTEPS],
    pushed: [f32; SUBSTEPS],
    /// Force on the bridge: free, for the bridge moving and for a force of the hammer.
    pub bridge_force: f32,
    pub bridge_slope: f32,
    bridge_push: [f32; SUBSTEPS],
    /// How much the case takes from the blow.
    pub knock: f32,
    /// The hammer after the last solution.
    next: [f32; 2],
    touching: bool,
}

/// Words for each group: the step of the modes, what the bridge does to them, their force on it, two units, and for each
/// substep the velocity at the hammer and the effect of its force.
const fn words(substeps: usize) -> usize {
    10 + 4 * substeps
}
const YQ: usize = 4;
const RQ: usize = 6;
const UNIT: usize = 8;
const SUB: usize = 10;

/// Advances the modes by one sample if `step` is set, then projects them onto the hammer and the bridge.
#[inline(always)]
fn modes<const N: usize>(c: &mut Contact, strands: &[Strand], groups: &mut [Group], table: &[F32x4], y: f32, step: bool) {
    let (mut at, mut force) = ([splat(0.0); N], splat(0.0));
    let y = splat(y);
    let mut rows = table.chunks_exact(words(N));
    for strand in strands {
        for (g, w) in groups[strand.first..][..strand.live].iter_mut().zip(&mut rows) {
            let (mut q, mut v) = (g.q, g.e);
            if step {
                (q, v) = (w[0] * q + w[1] * v + w[YQ] * y, w[2] * q + w[3] * v + w[YQ + 1] * y);
                for u in 0..N {
                    let f = splat(c.force[u]);
                    q = q + w[SUB + 4 * u + 2] * f;
                    v = v + w[SUB + 4 * u + 3] * f;
                }
                (g.q, g.e) = (q, v);
            }
            force = force + w[RQ] * q + w[RQ + 1] * v;
            for u in 0..N {
                at[u] = at[u] + w[SUB + 4 * u] * q + w[SUB + 4 * u + 1] * v;
            }
        }
    }
    c.bridge_force = force.sum();
    for u in 0..N {
        c.free[u] = at[u].sum();
    }
}

impl Contact {
    /// Mean of K x^p over a substep in which the compression changes at `rate`, times the bounded loss factor. Also its slope.
    #[inline(always)]
    fn felt(&self, from: f32, rate: f32) -> (f32, f32) {
        let to = from + self.step * rate;
        let loss = 1.0 + self.loss * rate;
        let (loss, loss_slope) = if loss < 0.0 { (0.0, 0.0) } else if loss > 1.8 { (1.8, 0.0) } else { (loss, self.loss) };
        let end = to.max(0.0);
        let big = end.max(from);
        if big <= 0.0 {
            return (0.0, 0.0);
        }
        const LEAST: f32 = 1e-12;
        let middle = 0.5 * (from + end);
        let f = (powx4(F32x4::new([end, middle, from, 1.0]).max(splat(LEAST)), self.exponent) * splat(self.stiffness)).to_array();
        let (f1, fm, f0) = (if end > LEAST { f[0] } else { 0.0 }, f[1], if from > 0.0 { f[2] } else { 0.0 });
        let change = to - from;
        let (mean, slope) = if change.abs() < 0.1 * big && to > 0.0 {
            ((f0 + 4.0 * fm + f1) * (1.0 / 6.0), 0.5 * self.exponent * f1 / end)
        } else {
            let mean = (f1 * end - f0 * from) / (self.exponent + 1.0) / change;
            (mean, (f1 - mean) / change)
        };
        (mean * loss, self.step * slope * loss + mean * loss_slope)
    }

    /// The force on the bridge when it moves with `y`. Starts from the previous forces; the hammer waits for `commit`.
    pub fn solve(&mut self, y: f32, steps: usize) -> f32 {
        let (mut velocity, mut depth) = (self.velocity, self.depth);
        let mut out = self.bridge_force + self.bridge_slope * y;
        let mut touching = true;
        let give = self.pushed[0] + self.step / (2.0 * self.mass);
        for u in 0..self.substeps {
            let mut string = self.free[u] + self.bridge[u] * y;
            for j in 0..u {
                string += self.force[j] * self.pushed[u - j];
            }
            let mut f = 0.0;
            if touching {
                let free = velocity - string;
                f = self.force[u];
                let (mut low, mut high) = (0.0, 1e30);
                for _ in 0..steps {
                    let (felt, slope) = self.felt(depth, free - give * f);
                    let error = f - felt;
                    // A few steps of f32.
                    if error.abs() <= 3e-6 * felt.max(1e-3) {
                        break;
                    }
                    if error > 0.0 {
                        high = f;
                    } else {
                        low = f;
                    }
                    let next = f - error / (1.0 + give * slope);
                    f = if next >= low && next <= high { next } else { 0.5 * (low + high) };
                }
                let rate = free - give * f;
                velocity -= self.step * f / self.mass;
                depth += self.step * rate;
                if depth <= 0.0 && rate <= 0.0 {
                    (touching, depth) = (false, 0.0);
                }
            }
            self.force[u] = f;
            out += self.bridge_push[u] * f;
        }
        (self.next, self.touching) = ([velocity, depth], touching);
        out
    }
}

impl GrandPiano {
    fn project(&mut self, slot: usize, y: f32, step: bool) {
        let c = &mut self.contacts[slot];
        let key = &self.keys[c.key];
        let (strands, table) = (&self.strands[key.first..=key.first + key.strings], &self.tables[slot * CONTACT_WORDS..][..CONTACT_WORDS]);
        match c.substeps {
            1 => modes::<1>(c, strands, &mut self.groups, table, y, step),
            2 => modes::<2>(c, strands, &mut self.groups, table, y, step),
            _ => modes::<4>(c, strands, &mut self.groups, table, y, step),
        }
    }

    /// Accepts the last solution. Returns whether the hammer still touches the string.
    pub(crate) fn commit(&mut self, slot: usize, y: f32) -> bool {
        self.project(slot, y, true);
        let c = &mut self.contacts[slot];
        [c.velocity, c.depth] = c.next;
        self.blows[c.key] = c.force[..c.substeps].iter().fold(0.0, |s, f| s + f / c.substeps as f32);
        c.touching
    }

    /// The hammer leaves: the key returns to the units of the free strings, and every mode keeps its energy.
    pub(crate) fn lift_hammer(&mut self, slot: usize) {
        let c = &mut self.contacts[slot];
        c.on = false;
        let key = &mut self.keys[c.key];
        key.slot = FREE;
        let mut rows = self.tables[slot * CONTACT_WORDS..].chunks_exact(words(c.substeps));
        let mut force = 0.0;
        for strand in &self.strands[key.first..=key.first + key.strings] {
            let mut sum = splat(0.0);
            for (g, w) in self.groups[strand.first..][..strand.live].iter_mut().zip(&mut rows) {
                g.q = only(g.c1, g.q / w[UNIT]);
                g.e = g.c1 * only(g.c1, g.e / w[UNIT + 1]) - g.c2 * g.q;
                sum = sum + g.q + g.e;
            }
            force += strand.mass * 0.5 * sum.sum();
        }
        (self.force[c.key], self.blows[c.key]) = (force, 0.0);
        self.matrix_dirty = true;
    }

    /// Strikes a key with a velocity of 0 to 1. `hardness` of the felt from 0 to 1.
    pub fn strike(&mut self, pitch: f32, velocity: f32, hardness: f32) {
        /// Hardness of the measured hammers.
        const NOMINAL: f64 = 0.3719079878026494;
        /// From the softest to the hardest felt, the stiffness changes 16 times.
        const RANGE: f64 = 4.0 * core::f64::consts::LN_2;
        let i = key_of(pitch);
        let midi = (i + LOWEST) as f64;
        // Speed in m/s, regulated key by key.
        let speed = if velocity > 0.0 { table_log(&data().hammer_midi_velocity, &data().hammer_launch_velocity_mps, velocity as f64 * 127.0) } else { 0.0 } * db(between(&data().partial_strike_db, i));
        let stiffness = exp(RANGE * (hardness.clamp(0.0, 1.0) as f64 - NOMINAL));

        if self.keys[i].slot != FREE {
            self.lift_hammer(self.keys[i].slot);
        }
        let slot = self.contacts.iter().position(|c| !c.on).unwrap_or_else(|| {
            let oldest = (1..SLOTS).fold(0, |a, b| if self.contacts[b].order < self.contacts[a].order { b } else { a });
            self.lift_hammer(oldest);
            oldest
        });
        self.strike_strings(i, pitch);
        self.awake = true;

        let crowded = self.contacts.iter().filter(|c| c.on).count() >= CROWD;
        let substeps = if crowded || midi < 48.0 { 1 } else if midi < 72.0 { 2 } else { 4 };
        let mass = table_log(&data().hammer_key, &data().hammer_mass_kg, midi);
        let force = |power: f64| exp(power * ln(speed / 3.6));
        // Felt under the key makes hard blows knock more. The lightest hammers knock less.
        let top = if midi > 102.0 { exp(-0.23 * (midi - 102.0).min(3.0)) } else { 1.0 };
        let knock = if speed > 0.0 { force(0.25) / (mass.max(0.0036) * self.rate) * top } else { 0.0 };
        if speed > 0.0 && midi > data().bed_silent_key {
            let share = ((midi - data().bed_silent_key) / (data().bed_full_key - data().bed_silent_key)).clamp(0.0, 1.0);
            self.case.land((data().bed_gain * share * force(data().bed_velocity_power) * 48000.0 / self.rate) as f32);
        }
        self.order += 1;
        self.contacts[slot] = Contact {
            on: true,
            key: i,
            substeps,
            order: self.order,
            velocity: speed as f32,
            depth: 0.0,
            mass: mass as f32,
            stiffness: (table_log(&data().hammer_key, &data().hammer_stiffness, midi) * stiffness) as f32,
            exponent: table(&data().hammer_key, &data().hammer_exponent, midi) as f32,
            loss: table(&data().hammer_key, &data().hammer_loss, midi) as f32,
            step: (1.0 / (self.rate * substeps as f64)) as f32,
            force: [0.0; SUBSTEPS],
            free: [0.0; SUBSTEPS],
            bridge: [0.0; SUBSTEPS],
            pushed: [0.0; SUBSTEPS],
            bridge_force: 0.0,
            bridge_slope: 0.0,
            bridge_push: [0.0; SUBSTEPS],
            knock: knock as f32,
            next: [0.0; 2],
            touching: true,
        };
        self.tabulate(slot);
        self.keys[i].slot = slot;
        self.force[i] = 0.0;
        self.matrix_dirty = true;
        self.project(slot, 0.0, false);
    }

    /// Tabulates how the key answers within one sample.
    fn tabulate(&mut self, slot: usize) {
        let c = self.contacts[slot];
        let (i, n, key) = (c.key, c.substeps, self.keys[c.key]);
        let (part, zero, half) = (splat(1.0 / n as f32), splat(0.0), splat(0.5));
        let uneven = ((i as f64 - 8.0) / 43.0).clamp(0.0, 1.0);
        let place = table(&data().hammer_strike_key, &data().hammer_strike_position, (i + LOWEST) as f64);
        let (mut bridge, mut pushed, mut bridge_push, mut bridge_slope) = ([zero; SUBSTEPS], [zero; SUBSTEPS], [zero; SUBSTEPS], zero);
        let mut row = slot * CONTACT_WORDS;
        for l in key.first..=key.first + key.strings {
            let (lane, side) = (l - key.first, l == key.first + key.strings);
            let strand = self.strands[l];
            let law = self.law(i, side, strand.hz());
            // The strings of a key are struck unevenly, which keeps the aftersound.
            let place = place * (1.0 + (0.0157 + 0.0464 * uneven) * if side { 0.0 } else { [0.0, 1.0, -0.82][lane] });
            let share = if side {
                between(&data().side_share, i) as f32
            } else if key.strings < 2 {
                1.0
            } else {
                data().string_unison_strike[unison_row(i)][lane] as f32 / key.strings as f32
            };
            let mass = splat(strand.mass / self.rate as f32);
            for g in 0..strand.live {
                let p = self.voicing.partials(g, &law);
                let limit = splat(strand.partials as f32);
                let on = |x: F32x4, other: F32x4| p.n.select_gt(limit, other, x);
                let whole = on(p.x, splat(0.1));
                let x = whole * part;
                // The shape of the partial at the hammer.
                let turned = F32x4::new(core::array::from_fn(|lane| {
                    let t = wrap_half_turns((4 * g + lane + 1) as f64 * place) as f32;
                    if t > 0.5 { 1.0 - t } else if t < -0.5 { -1.0 - t } else { t }
                }));
                let (sin, cos) = (sin4(x), cos4(x));
                let t = sin / cos;
                let kappa = splat(4.0) * t * t;
                let alpha = splat(2.0) + law.loss_of(&p) * part / (cos * cos) + kappa * half;
                let coupling = p.port * splat(core::f32::consts::FRAC_2_PI) / p.n;
                let r = coupling * x / sin;
                let shape = on(sin4(turned * splat(core::f32::consts::PI)) / cos, zero) * splat(share);
                // Units of the free strings.
                let tangent = sin4(whole) / cos4(whole);
                let s = coupling * whole / sin4(whole) * splat(4.0) * tangent * tangent;
                let (uq, uv) = (tangent / t / (s + s), splat(1.0) / s);
                let mode = &mut self.groups[strand.first + g];
                mode.e = only(mode.c1, (mode.e + mode.c2 * mode.q) / mode.c1 * uv);
                mode.q = mode.q * uq;

                let (qv, vv) = (-kappa / alpha, splat(2.0) / alpha);
                let from_bridge = kappa * r * half / alpha;
                let from_hammer = shape * splat(c.step) / (mass * alpha);
                let to_bridge = on(mass * kappa * r / splat(c.step), zero) * part;
                let (mut a, mut b, mut v, mut w) = (splat(1.0), zero, zero, splat(1.0));
                let (mut rq, mut rv, mut yq, mut yv, mut hq, mut hv, mut rf) = (zero, zero, zero, zero, zero, zero, zero);
                let table = &mut self.tables[row..row + words(n)];
                row += words(n);
                for u in 0..n {
                    let (ma, mb) = (qv * a + vv * v, qv * b + vv * w);
                    (table[SUB + 4 * u], table[SUB + 4 * u + 1]) = (shape * ma, shape * mb);
                    rq = rq + to_bridge * (a + half * ma);
                    rv = rv + to_bridge * (b + half * mb);
                    (a, b, v, w) = (a + ma, b + mb, ma + ma - v, mb + mb - w);
                    let my = qv * yq + vv * yv + from_bridge;
                    bridge[u] = bridge[u] + shape * my;
                    bridge_slope = bridge_slope + to_bridge * (yq + half * (my - r));
                    (yq, yv) = (yq + my - r, my + my - yv);
                    let mf = qv * hq + vv * hv + if u == 0 { from_hammer } else { zero };
                    pushed[u] = pushed[u] + shape * mf;
                    rf = rf + to_bridge * (hq + half * mf);
                    (hq, hv) = (hq + mf, mf + mf - hv);
                    // The effect of the force `n - 1 - u` substeps before the end.
                    let at = SUB + 4 * (n - 1 - u);
                    (table[at + 2], table[at + 3]) = (hq, hv);
                    bridge_push[n - 1 - u] = bridge_push[n - 1 - u] + rf;
                }
                table[..SUB].copy_from_slice(&[a, b, v, w, yq, yv, rq, rv, uq, uv]);
            }
        }
        let c = &mut self.contacts[slot];
        (c.bridge, c.pushed, c.bridge_push, c.bridge_slope) = (bridge.map(F32x4::sum), pushed.map(F32x4::sum), bridge_push.map(F32x4::sum), bridge_slope.sum());
    }
}
