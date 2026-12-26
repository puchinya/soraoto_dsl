//! The struck tine of an electric piano, in front of its pickup.
use crate::{lerp, resonator::Body, Play, State, Tuning};
use soraoto_dsp::{math, rng::Noise, simd::F32x4};

#[derive(Copy, Clone)]
pub struct Tine {
    rate: f32,
    contact: f32,
    /// Seconds until middle C has lost 60 dB, and how the higher partials compare.
    decay: f32,
    ratios: F32x4,
    levels: F32x4,
    /// Distance of the tine from the middle of the pickup, and how wide it swings there.
    offset: f32,
    swing: f32,
    knock: f32,
    body: Body,
    body_mix: f32,
}

impl Tine {
    /// Hammer hardness, damping, stiffness, pickup position, pickup drive, body, bell mix.
    pub fn new([hardness, decay, stiffness, position, drive, body, bell]: [f32; 7], rate: f32) -> Self {
        const MODES: [[f32; 3]; 8] = [[180.0, 3.0, 1.0], [310.0, 5.0, 0.7], [520.0, 6.0, 0.5], [880.0, 6.0, 0.4], [1400.0, 5.0, 0.3], [2300.0, 4.0, 0.3], [3500.0, 4.0, 0.2], [95.0, 3.0, 0.5]];
        Self {
            rate,
            contact: lerp(0.004, 0.0007, hardness),
            decay: 14.0 * math::exp2(-4.2 * decay),
            // The tone bar rings with the tine at its pitch. The free end of the tine adds two notes far above.
            ratios: F32x4::new([1.0, 1.0012, lerp(5.2, 7.1, stiffness), lerp(15.0, 19.5, stiffness)]),
            levels: F32x4::new([0.8, 0.2, 0.006 + 0.06 * bell, 0.001 + 0.012 * bell]),
            offset: 0.577 - 0.95 * (position - 0.5).abs(),
            swing: 0.3 + 2.4 * drive,
            knock: 0.25 + 0.75 * hardness,
            body: Body::new(MODES, lerp(0.9, 1.3, body), rate),
            body_mix: body,
        }
    }

    #[inline(always)]
    pub(crate) fn next(&self, s: &mut State, play: &Play, noise: &mut Noise) -> [f32; 2] {
        let white = noise.next();
        let omega = core::f32::consts::TAU * play.hz;
        // Hard keys press the felt together, so that it leaves sooner. High tines are struck by harder tips.
        let contact = (self.contact * (1.35 - 0.6 * play.velocity)).min(1.6 / omega);
        let strike = if play.age < contact {
            let x = play.age / contact;
            // The same push for every pitch and contact.
            6.0 * x * (1.0 - x) / (contact * omega)
        } else {
            0.0
        };
        let hz = F32x4::splat(play.hz) * self.ratios;
        // Low tines ring longer, and the overtones die away in a part of the time.
        let long = self.decay / (0.35 + 0.65 * play.hz / 262.0);
        let seconds = F32x4::new([long, long * 0.8, (long * 0.16).min(0.9), (long * 0.05).min(0.25)]);
        let damping = F32x4::splat(2.2) / (hz * seconds);
        let (speed, place) = s.banks[0][0].motion(strike, &Tuning::new(hz, damping, self.rate));
        // The field of the pickup is strong near its middle: what it hears is the change of 1 / (1 + place^2).
        let swing = self.swing * (0.15 + 0.85 * play.velocity * play.velocity);
        let u = self.offset + swing * (place * self.levels).sum();
        let field = 1.0 + u * u;
        let heard = (speed * self.levels * F32x4::new([1.0, 1.0, 2.2, 2.6])).sum() * u * 2.0 / (field * field);
        // The hammer and the damper are heard through the case.
        s.smooth[0] = s.smooth[0] + (F32x4::splat(white * strike * contact * omega) - s.smooth[0]) * F32x4::splat(crate::share(1800.0 / self.rate));
        let knock = s.smooth[0].to_array()[0] * self.knock * play.velocity * 0.25;
        let [_, low, high] = &mut s.banks[0];
        let x = heard * 0.75 + knock * 0.15;
        let case = self.body.next(low, high, heard * 0.35 + knock);
        [x + case * self.body_mix; 2]
    }
}
