// Path tracer for one picture of a drum kit. Every object is a lathe: segments of cones around an axis.
use std::ops::*;
#[derive(Copy, Clone, Debug)]
struct V(f32, f32, f32);
impl Add for V {
    type Output = V;
    fn add(self, o: V) -> V {
        V(self.0 + o.0, self.1 + o.1, self.2 + o.2)
    }
}
impl Sub for V {
    type Output = V;
    fn sub(self, o: V) -> V {
        V(self.0 - o.0, self.1 - o.1, self.2 - o.2)
    }
}
impl Mul<f32> for V {
    type Output = V;
    fn mul(self, k: f32) -> V {
        V(self.0 * k, self.1 * k, self.2 * k)
    }
}
impl Mul for V {
    type Output = V;
    fn mul(self, o: V) -> V {
        V(self.0 * o.0, self.1 * o.1, self.2 * o.2)
    }
}
impl Neg for V {
    type Output = V;
    fn neg(self) -> V {
        V(-self.0, -self.1, -self.2)
    }
}
impl V {
    fn dot(self, o: V) -> f32 {
        self.0 * o.0 + self.1 * o.1 + self.2 * o.2
    }
    fn cross(self, o: V) -> V {
        V(
            self.1 * o.2 - self.2 * o.1,
            self.2 * o.0 - self.0 * o.2,
            self.0 * o.1 - self.1 * o.0,
        )
    }
    fn len(self) -> f32 {
        self.dot(self).sqrt()
    }
    fn unit(self) -> V {
        self * (1.0 / self.len())
    }
}
struct R(u32);
impl R {
    fn f(&mut self) -> f32 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        self.0 = x;
        (x >> 8) as f32 / 16777216.0
    }
    fn g(&mut self) -> f32 {
        (-2.0 * (self.f() + 1e-7).ln()).sqrt() * (6.2831853 * self.f()).cos()
    }
}
fn frame(n: V) -> (V, V) {
    let a = if n.0.abs() > 0.8 {
        V(0., 1., 0.)
    } else {
        V(1., 0., 0.)
    };
    let t = n.cross(a).unit();
    (t, n.cross(t))
}
#[derive(Copy, Clone, PartialEq)]
enum M {
    Shell,
    Chrome,
    Steel,
    Brass,
    Coat,
    Front,
    Black,
    Felt,
    Wood,
    Floor,
    Rug,
    Wall,
}
struct Lathe {
    o: V,
    x: V,
    y: V,
    z: V,
    p: Vec<(f32, f32)>,
    smooth: bool,
    m: M,
    c: V,
    rad: f32,
}
struct Group {
    c: V,
    r: f32,
    l: Vec<Lathe>,
}
struct Hit {
    t: f32,
    p: V,
    n: V,
    m: M,
    l: V,
    lr: V, /*radial*/
}
fn lathe(base: V, axis: V, p: Vec<(f32, f32)>, smooth: bool, m: M) -> Lathe {
    let y = axis.unit();
    let (x, z) = frame(y);
    let (lo, hi) = p
        .iter()
        .fold((1e9f32, -1e9f32), |a, q| (a.0.min(q.1), a.1.max(q.1)));
    let mid = (lo + hi) / 2.;
    let rad = p.iter().fold(0f32, |a, q| {
        a.max((q.0 * q.0 + (q.1 - mid) * (q.1 - mid)).sqrt())
    }) + 1e-4;
    Lathe {
        o: base,
        x,
        y,
        z,
        p,
        smooth,
        m,
        c: base + y * mid,
        rad,
    }
}
fn tube(a: V, b: V, r: f32, m: M) -> Lathe {
    let l = (b - a).len();
    lathe(a, b - a, vec![(0., 0.), (r, 0.), (r, l), (0., l)], false, m)
}
impl Lathe {
    fn hit(&self, o: V, d: V, best: &mut Option<Hit>) {
        let q = self.c - o;
        let b = q.dot(d);
        let c = q.dot(q) - self.rad * self.rad;
        if c > 0. && (b < 0. || b * b < c) {
            return;
        }
        let oo = o - self.o;
        let (ox, oy, oz) = (oo.dot(self.x), oo.dot(self.y), oo.dot(self.z));
        let (dx, dy, dz) = (d.dot(self.x), d.dot(self.y), d.dot(self.z));
        let n = self.p.len();
        for i in 0..n - 1 {
            let ((r0, y0), (r1, y1)) = (self.p[i], self.p[i + 1]);
            let mut tt = [-1f32; 2];
            if (y1 - y0).abs() < 1e-6 {
                if dy.abs() > 1e-7 {
                    let t = (y0 - oy) / dy;
                    let (hx, hz) = (ox + t * dx, oz + t * dz);
                    let r = (hx * hx + hz * hz).sqrt();
                    if r >= r0.min(r1) && r <= r0.max(r1) {
                        tt[0] = t
                    }
                }
            } else {
                let k = (r1 - r0) / (y1 - y0);
                let e = r0 + k * (oy - y0);
                let a = dx * dx + dz * dz - k * k * dy * dy;
                let b = ox * dx + oz * dz - k * dy * e;
                let c = ox * ox + oz * oz - e * e;
                let di = b * b - a * c;
                if di >= 0. && a.abs() > 1e-9 {
                    let s = di.sqrt();
                    for (j, t) in [(-b - s) / a, (-b + s) / a].iter().enumerate() {
                        let y = oy + t * dy;
                        if y >= y0.min(y1) && y <= y0.max(y1) && e + k * t * dy >= 0. {
                            tt[j] = *t
                        }
                    }
                }
            }
            for t in tt {
                if t > 2e-4 && best.as_ref().map_or(true, |h| t < h.t) {
                    let (hx, hy, hz) = (ox + t * dx, oy + t * dy, oz + t * dz);
                    let r = (hx * hx + hz * hz).sqrt().max(1e-6);
                    let nr = |i: usize| {
                        let ((r0, y0), (r1, y1)) = (self.p[i], self.p[i + 1]);
                        let (a, b) = (y1 - y0, -(r1 - r0));
                        let l = (a * a + b * b).sqrt().max(1e-9);
                        (a / l, b / l)
                    };
                    let mut m = nr(i);
                    if self.smooth {
                        let u = if (r1 - r0).abs() > (y1 - y0).abs() {
                            (r - r0) / (r1 - r0)
                        } else {
                            (hy - y0) / (y1 - y0)
                        }
                        .clamp(0., 1.);
                        let a = if i > 0 { nr(i - 1) } else { m };
                        let c = if i + 2 < n { nr(i + 1) } else { m };
                        let (p0, p1) = (
                            ((a.0 + m.0) / 2., (a.1 + m.1) / 2.),
                            ((c.0 + m.0) / 2., (c.1 + m.1) / 2.),
                        );
                        m = (p0.0 * (1. - u) + p1.0 * u, p0.1 * (1. - u) + p1.1 * u)
                    }
                    let rad = (self.x * hx + self.z * hz) * (1. / r);
                    let nn = (rad * m.0 + self.y * m.1).unit();
                    *best = Some(Hit {
                        t,
                        p: o + d * t,
                        n: if nn.dot(d) > 0. { -nn } else { nn },
                        m: self.m,
                        l: V(hx, hy, hz),
                        lr: rad,
                    })
                }
            }
        }
    }
}
struct Light {
    c: V,
    u: V,
    v: V,
    n: V,
    e: V,
}
struct Scene {
    g: Vec<Group>,
    l: Vec<Light>,
}
impl Scene {
    fn hit(&self, o: V, d: V) -> Option<Hit> {
        let mut b = None;
        for g in &self.g {
            let q = g.c - o;
            let k = q.dot(d);
            let c = q.dot(q) - g.r * g.r;
            if c > 0. && (k < 0. || k * k < c) {
                continue;
            }
            for l in &g.l {
                l.hit(o, d, &mut b)
            }
        }
        let lim = |b: &Option<Hit>| b.as_ref().map_or(1e9, |h: &Hit| h.t);
        if d.1.abs() > 1e-7 {
            let t = -o.1 / d.1;
            if t > 1e-3 && t < lim(&b) {
                let p = o + d * t;
                let rug = p.0.abs() < 1.55 && p.2 > -1.15 && p.2 < 0.95;
                b = Some(Hit {
                    t,
                    p,
                    n: V(0., if d.1 < 0. { 1. } else { -1. }, 0.),
                    m: if rug { M::Rug } else { M::Floor },
                    l: p,
                    lr: V(1., 0., 0.),
                })
            }
        }
        if d.2.abs() > 1e-7 {
            let t = (-2.6 - o.2) / d.2;
            if t > 1e-3 && t < lim(&b) {
                let p = o + d * t;
                b = Some(Hit {
                    t,
                    p,
                    n: V(0., 0., 1.),
                    m: M::Wall,
                    l: p,
                    lr: V(1., 0., 0.),
                })
            }
        }
        b
    }
    fn blocked(&self, o: V, d: V, t: f32) -> bool {
        let mut b = None;
        for g in &self.g {
            let q = g.c - o;
            let k = q.dot(d);
            let c = q.dot(q) - g.r * g.r;
            if c > 0. && (k < 0. || k * k < c) {
                continue;
            }
            for l in &g.l {
                l.hit(o, d, &mut b);
                if let Some(h) = &b {
                    if h.t < t {
                        return true;
                    }
                }
            }
        }
        false
    }
    fn lit(&self, o: V, d: V, far: f32) -> Option<(V, f32)> {
        let mut best = far;
        let mut e = None;
        let s_len = self.l.len() as f32;
        for l in &self.l {
            let k = d.dot(l.n);
            if k >= -1e-5 {
                continue;
            }
            let t = (l.c - o).dot(l.n) / k;
            if t <= 1e-3 || t >= best {
                continue;
            }
            let q = o + d * t - l.c;
            let (a, b) = (q.dot(l.u) / l.u.dot(l.u), q.dot(l.v) / l.v.dot(l.v));
            if a.abs() < 1. && b.abs() < 1. {
                best = t;
                let soft = (1. - a.abs().powi(6)) * (1. - b.abs().powi(6));
                e = Some((
                    l.e * (0.35 + 0.65 * soft),
                    t * t / (-k * 4. * l.u.len() * l.v.len() * s_len),
                ))
            }
        }
        e
    }
}
fn hash(a: i32, b: i32, c: i32) -> u32 {
    let mut h = (a as u32).wrapping_mul(374761393)
        ^ (b as u32).wrapping_mul(668265263)
        ^ (c as u32).wrapping_mul(2147483647);
    h ^= h >> 13;
    h = h.wrapping_mul(1274126177);
    h ^= h >> 16;
    h = h.wrapping_mul(2246822519);
    h ^ (h >> 15) | 1
}
fn noise(p: V) -> f32 {
    let (i, j, k) = (p.0.floor(), p.1.floor(), p.2.floor());
    let s = |x: f32| x * x * (3. - 2. * x);
    let (u, v, w) = (s(p.0 - i), s(p.1 - j), s(p.2 - k));
    let h = |a: i32, b: i32, c: i32| {
        (hash(i as i32 + a, j as i32 + b, k as i32 + c) >> 8) as f32 / 16777216.
    };
    let m = |a: f32, b: f32, t: f32| a + (b - a) * t;
    m(
        m(
            m(h(0, 0, 0), h(1, 0, 0), u),
            m(h(0, 1, 0), h(1, 1, 0), u),
            v,
        ),
        m(
            m(h(0, 0, 1), h(1, 0, 1), u),
            m(h(0, 1, 1), h(1, 1, 1), u),
            v,
        ),
        w,
    )
}
fn refl(d: V, n: V) -> V {
    d - n * (2. * d.dot(n))
}
fn trace(s: &Scene, mut o: V, mut d: V, r: &mut R) -> V {
    let mut thr = V(1., 1., 1.);
    let mut out = V(0., 0., 0.);
    let mut spec = true;
    let mut pdf = 0f32;
    for depth in 0..9 {
        let h = s.hit(o, d);
        let far = h.as_ref().map_or(1e9, |h| h.t);
        if let Some((e, pl)) = s.lit(o, d, far) {
            if spec {
                out = out + thr * e
            } else if pdf > 0. {
                out = out + thr * e * (pdf / (pdf + pl))
            }
            break;
        }
        let Some(h) = h else {
            let a = d.0.atan2(d.2);
            let panel = ((a * 2.6).sin() * 0.5 + 0.5).powi(3);
            let high = (d.1 * 1.6 + 0.35).clamp(0., 1.);
            out = out + thr * (V(0.10, 0.105, 0.12) * (0.25 + high + 1.6 * panel * high));
            break;
        };
        let mut n = h.n;
        let bump = |r: &mut R, n: V, a: f32| {
            let (t, b) = frame(n);
            (n + t * (a * r.g()) + b * (a * r.g())).unit()
        };
        let cosv = (-d.dot(n)).max(0.001);
        let fres = |f0: f32, c: f32| f0 + (1. - f0) * (1. - c).powi(5);
        enum K {
            S(V, V),
            D(V),
            G(V, V, V, f32, f32, V),
        }
        let k = match h.m {
            M::Chrome => {
                let m = bump(r, n, 0.012);
                let f = fres(0.62, cosv);
                K::S(m, V(f * 0.98, f * 0.99, f))
            }
            M::Steel => {
                let (t, _) = frame(h.lr);
                let _ = t;
                let m = (n + V(0., 1., 0.) * (0.05 * r.g()) + bump(r, n, 0.02) * 0.0).unit();
                let f = fres(0.6, cosv);
                K::S(m, V(f, f * 0.985, f * 0.96))
            }
            M::Brass => {
                let q = (h.l.0 * h.l.0 + h.l.2 * h.l.2).sqrt();
                let band = noise(V(q * 260., 0., 0.));
                let fine = noise(V(q * 1900., 3., 0.));
                let ham = noise(h.l * 70.) - 0.5;
                let ham2 = noise(V(h.l.0 * 70. + 40., h.l.1, h.l.2 * 70.)) - 0.5;
                let (t, _) = (h.lr.cross(n).unit(), 0);
                let wide = 0.075;
                let m = (n
                    + h.lr
                        * (wide * r.g() + 0.10 * (fine - 0.5) + 0.05 * (band - 0.5) + 0.06 * ham)
                    + t * (wide * 0.22 * r.g() + 0.05 * ham2))
                    .unit();
                let f = fres(0.0, cosv);
                let stain = 0.86 + 0.14 * noise(h.l * 14.);
                let c = V(0.95, 0.60, 0.20) * ((0.74 + 0.22 * band) * stain);
                let c = c + (V(1., 1., 1.) - c) * f;
                let _ = m;
                let nn = (n
                    + h.lr * (0.045 * (fine - 0.5) + 0.09 * (band - 0.5) + 0.06 * ham)
                    + t * (0.05 * ham2))
                    .unit();
                let rr = (h.lr - nn * h.lr.dot(nn)).unit();
                let (sa, sb) = if r.f() < 0.6 {
                    (0.34, 0.10)
                } else {
                    (0.13, 0.045)
                };
                K::G(nn, rr, nn.cross(rr), sa, sb, c * 0.62)
            }
            M::Shell => {
                let f = fres(0.045, cosv);
                if r.f() < f.max(0.12) {
                    let p = f.max(0.12);
                    let w = noise(h.l * 9.) - 0.5;
                    let m = (n + V(0., 1., 0.) * (0.004 * w) + n * 0.).unit();
                    K::S(m, V(f / p, f / p, f / p))
                } else {
                    let w = (1. - f) / (1. - f.max(0.12));
                    let gr = noise(V(h.l.0 * 26., h.l.1 * 3., h.l.2 * 26.));
                    let fi = noise(V(h.l.0 * 240., h.l.1 * 9., h.l.2 * 240.));
                    let k = 0.55 + 0.5 * gr + 0.25 * fi;
                    if r.f() < 0.4 {
                        let (t, b) = frame(n);
                        K::G(n, t, b, 0.34, 0.34, V(0.62, 0.045, 0.035) * (w * k))
                    } else {
                        K::D(V(0.40, 0.016, 0.016) * (w * k))
                    }
                }
            }
            M::Coat => {
                let grain = noise(h.p * 900.) - 0.5;
                n = (n + V(grain, 0., noise(h.p * 900. + V(9., 9., 9.)) - 0.5) * 0.05).unit();
                let q = (h.l.0 * h.l.0 + h.l.2 * h.l.2).sqrt();
                let worn = noise(h.l * 16.) * (1. - q * 4.5).max(0.);
                if r.f() < fres(0.035, cosv) {
                    {
                        let (t, b) = frame(n);
                        K::G(n, t, b, 0.25, 0.25, V(1., 1., 1.))
                    }
                } else {
                    K::D(V(0.82, 0.81, 0.77) * (1. - 0.16 * worn))
                }
            }
            M::Front => {
                if r.f() < fres(0.045, cosv) {
                    K::S(bump(r, n, 0.05), V(1., 1., 1.))
                } else {
                    let q = (h.l.0 * h.l.0 + h.l.2 * h.l.2).sqrt();
                    let ring = if (0.222..0.226).contains(&q) {
                        0.25
                    } else {
                        1.
                    };
                    K::D(V(0.80, 0.79, 0.75) * ring)
                }
            }
            M::Black => {
                if r.f() < fres(0.04, cosv) {
                    {
                        let (t, b) = frame(n);
                        K::G(n, t, b, 0.2, 0.2, V(1., 1., 1.))
                    }
                } else {
                    K::D(V(0.018, 0.018, 0.02))
                }
            }
            M::Felt => K::D(V(0.05, 0.05, 0.055)),
            M::Wood => {
                if r.f() < fres(0.045, cosv) {
                    K::S(bump(r, n, 0.02), V(1., 1., 1.))
                } else {
                    K::D(V(0.36, 0.01, 0.015))
                }
            }
            M::Floor => {
                let plank = (h.p.0 / 0.14).floor();
                let g = noise(V(h.p.0 * 60., plank * 7., h.p.2 * 3. + plank * 5.));
                let seam = ((h.p.0 / 0.14).fract().abs() - 0.5).abs() > 0.488;
                let c = V(0.115, 0.066, 0.036)
                    * (0.55 + 0.75 * g)
                    * (0.75 + 0.5 * ((hash(plank as i32, 3, 1) >> 8) as f32 / 16777216.))
                    * if seam { 0.15 } else { 1. };
                if r.f() < fres(0.04, cosv) {
                    K::S(bump(r, n, 0.05 + 0.05 * g), V(1., 1., 1.))
                } else {
                    K::D(c)
                }
            }
            M::Rug => {
                let (x, z) = (h.p.0.abs(), (h.p.2 + 0.1).abs());
                let e = (1.55 - x).min(1.05 - z);
                let w = 0.85 + 0.3 * noise(h.p * 160.);
                let c = if e < 0.05 {
                    V(0.018, 0.018, 0.02)
                } else if e < 0.065 {
                    V(0.20, 0.16, 0.09)
                } else if e < 0.2 {
                    V(0.05, 0.012, 0.014)
                } else if e < 0.212 {
                    V(0.20, 0.16, 0.09)
                } else {
                    V(0.026, 0.027, 0.034)
                };
                K::D(c * w)
            }
            M::Wall => K::D(V(0.05, 0.053, 0.062) * 1.0),
        };
        let k = match k {
            K::G(m, a, b, sa, sb, c) => {
                let v = -d;
                let p = h.p + h.n * 3e-4;
                let i = ((r.f() * s.l.len() as f32) as usize).min(s.l.len() - 1);
                let l = &s.l[i];
                let (e, g) = (2. * r.f() - 1., 2. * r.f() - 1.);
                let q = l.c + l.u * e + l.v * g - p;
                let dd = q.dot(q);
                let t = dd.sqrt();
                let w = q * (1. / t);
                let (cs, cl) = (w.dot(m), -w.dot(l.n));
                let hv = (w + v).unit();
                let hn = hv.dot(m);
                if cs > 0. && cl > 0. && hn > 0.02 && w.dot(h.n) > 0. {
                    let (x, y) = (hv.dot(a) / hn / sa, hv.dot(b) / hn / sb);
                    let den = (-0.5 * (x * x + y * y)).exp() / (6.2831853 * sa * sb * hn * hn * hn);
                    if den > 1e-4 && !s.blocked(p, w, t - 1e-3) {
                        let area = 4. * l.u.len() * l.v.len();
                        let soft = 0.35 + 0.65 * (1. - e.abs().powi(6)) * (1. - g.abs().powi(6));
                        let pb = den / (4. * hv.dot(v).max(0.02));
                        let pl = dd / (cl * area * s.l.len() as f32);
                        out = out + thr * c * l.e * (soft * pb / (pl + pb))
                    }
                }
                let (x, y) = (r.g(), r.g());
                let mm = (m + a * (sa * x) + b * (sb * y)).unit();
                spec = false;
                let hn = mm.dot(m);
                pdf = (-0.5 * (x * x + y * y)).exp()
                    / (6.2831853 * sa * sb * hn * hn * hn)
                    / (4. * mm.dot(v).max(0.02));
                K::S(mm, c)
            }
            k => {
                spec = true;
                k
            }
        };
        match k {
            K::G(..) => unreachable!(),
            K::S(m, c) => {
                let m = if m.dot(d) >= 0. { n } else { m };
                let mut q = refl(d, m);
                if q.dot(h.n) <= 0. {
                    q = q - h.n * (1.9 * q.dot(h.n))
                }
                thr = thr * c;
                d = q.unit();
                o = h.p + h.n * 3e-4
            }
            K::D(c) => {
                thr = thr * c;
                let p = h.p + h.n * 3e-4;
                let i = ((r.f() * s.l.len() as f32) as usize).min(s.l.len() - 1);
                let l = &s.l[i];
                let (a, b) = (2. * r.f() - 1., 2. * r.f() - 1.);
                let q = l.c + l.u * a + l.v * b - p;
                let dd = q.dot(q);
                let t = dd.sqrt();
                let w = q * (1. / t);
                let (cs, cl) = (w.dot(n), -w.dot(l.n));
                if cs > 0. && cl > 0. && w.dot(h.n) > 0. && !s.blocked(p, w, t - 1e-3) {
                    let area = 4. * l.u.len() * l.v.len();
                    let soft = 0.35 + 0.65 * (1. - a.abs().powi(6)) * (1. - b.abs().powi(6));
                    out = out
                        + thr * l.e * (soft * cs * cl * area / (dd * 3.14159265) * s.l.len() as f32)
                }
                let (t1, b1) = frame(n);
                let (u, v) = (r.f(), 6.2831853 * r.f());
                let sr = u.sqrt();
                d = (t1 * (sr * v.cos()) + b1 * (sr * v.sin()) + n * (1. - u).sqrt()).unit();
                if d.dot(h.n) <= 0. {
                    break;
                }
                o = p;
                spec = false;
                pdf = 0.
            }
        }
        if depth > 2 {
            let q = thr.0.max(thr.1).max(thr.2).min(0.95);
            if r.f() > q {
                break;
            }
            thr = thr * (1. / q)
        }
    }
    let m = out.0.max(out.1).max(out.2);
    if m > 6. {
        out * (6. / m)
    } else {
        out
    }
}
fn drum(top: V, axis: V, r: f32, h: f32, lugs: usize, shell: M, wood: bool) -> Vec<Lathe> {
    let y = axis.unit();
    let (x, z) = frame(y);
    let mut v = vec![];
    let at = |q: f32, a: f32, k: f32| top + x * (a.cos() * q) + z * (a.sin() * q) - y * k;
    let base = top - y * h;
    v.push(lathe(base, y, vec![(r, 0.), (r, h)], false, shell));
    for (e, s) in [(top, 1.), (base, -1.)] {
        let a = y * s;
        if wood {
            v.push(lathe(
                e,
                a,
                vec![
                    (r + 0.002, -0.034),
                    (r + 0.017, -0.034),
                    (r + 0.019, -0.031),
                    (r + 0.019, 0.007),
                    (r + 0.017, 0.010),
                    (r + 0.003, 0.010),
                    (r + 0.003, -0.006),
                ],
                false,
                M::Wood,
            ));
            v.push(lathe(
                e,
                a,
                vec![
                    (0., -0.004),
                    (r - 0.012, -0.004),
                    (r - 0.003, -0.002),
                    (r + 0.003, -0.012),
                ],
                true,
                if s > 0. { M::Front } else { M::Coat },
            ))
        } else {
            v.push(lathe(
                e,
                a,
                vec![
                    (r + 0.003, -0.026),
                    (r + 0.011, -0.026),
                    (r + 0.011, -0.023),
                    (r + 0.005, -0.021),
                    (r + 0.005, 0.006),
                    (r + 0.007, 0.009),
                    (r + 0.011, 0.0105),
                    (r + 0.0115, 0.012),
                    (r + 0.010, 0.013),
                    (r + 0.004, 0.011),
                    (r + 0.002, 0.007),
                    (r + 0.002, -0.01),
                ],
                true,
                M::Chrome,
            ));
            v.push(lathe(
                e,
                a,
                vec![
                    (0., 0.),
                    (r - 0.012, 0.),
                    (r - 0.005, -0.001),
                    (r + 0.001, -0.006),
                    (r + 0.003, -0.012),
                ],
                true,
                M::Coat,
            ))
        }
    }
    for i in 0..lugs {
        let a = 6.2831853 * (i as f32 + 0.5) / lugs as f32;
        let q = r + 0.011;
        let w = if wood { r + 0.021 } else { r + 0.0095 };
        let l = if h > 0.25 {
            [0.075, h - 0.075]
        } else {
            [h * 0.5; 2]
        };
        for (k, e) in [(l[0], 0.), (l[1], h)] {
            let len = if h > 0.25 {
                0.026
            } else {
                (h * 0.22).min(0.03)
            };
            let (c0, c1) = (at(q, a, k - len), at(q, a, k + len));
            v.push(lathe(
                c1,
                c0 - c1,
                {
                    let n = (c0 - c1).len();
                    vec![
                        (0., 0.),
                        (0.006, 0.001),
                        (0.0095, 0.006),
                        (0.0105, n * 0.5),
                        (0.0095, n - 0.006),
                        (0.006, n - 0.001),
                        (0., n),
                    ]
                },
                true,
                M::Chrome,
            ));
            v.push(tube(at(r - 0.002, a, k), at(q, a, k), 0.007, M::Chrome));
            let end = if e == 0. { -0.016 } else { h + 0.016 };
            v.push(tube(at(w, a, end), at(q.min(w), a, k), 0.0028, M::Chrome));
            let s = if e == 0. { 0.012 } else { -0.012 };
            v.push(tube(at(w, a, end), at(w, a, end + s), 0.0052, M::Chrome));
            if wood {
                v.push(tube(
                    at(w, a, end),
                    at(r + 0.004, a, end + s * 0.3),
                    0.0055,
                    M::Chrome,
                ))
            }
        }
    }
    v
}
fn cymbal(c: V, axis: V, r: f32, china: bool) -> Vec<Lathe> {
    let bell = r * 0.2;
    let hb = 0.024;
    let bow = r * 0.085;
    let mut p = vec![];
    for i in 0..=8 {
        let u = i as f32 / 8.;
        p.push((
            0.006 + (bell - 0.006) * u,
            bow + hb * (1. - u * u * (1.6 - 0.6 * u)),
        ))
    }
    for i in 1..=14 {
        let u = i as f32 / 14.;
        let q = bell + (r - bell) * u;
        let y = bow * (1. - u.powf(1.7));
        p.push((
            q,
            if china && u > 0.75 {
                y + (u - 0.75) * 0.16
            } else {
                y
            },
        ))
    }
    let y = p.last().unwrap().1;
    p.push((r, y - 0.0012));
    let a = axis.unit();
    vec![
        lathe(c, a, p, true, M::Brass),
        lathe(
            c,
            a,
            vec![
                (0., bow + hb - 0.002),
                (0.016, bow + hb - 0.002),
                (0.016, bow + hb + 0.013),
                (0., bow + hb + 0.013),
            ],
            false,
            M::Felt,
        ),
        lathe(
            c,
            a,
            vec![
                (0., bow + hb + 0.013),
                (0.010, bow + hb + 0.013),
                (0.010, bow + hb + 0.021),
                (0.004, bow + hb + 0.024),
                (0.004, bow + hb + 0.04),
                (0., bow + hb + 0.04),
            ],
            false,
            M::Chrome,
        ),
        lathe(
            c,
            a,
            vec![
                (0., bow + hb - 0.03),
                (0.015, bow + hb - 0.03),
                (0.015, bow + hb - 0.012),
            ],
            false,
            M::Felt,
        ),
    ]
}
fn tripod(x: f32, z: f32, h: f32, turn: f32) -> Vec<Lathe> {
    let mut v = vec![
        tube(V(x, 0.07, z), V(x, h * 0.55, z), 0.0135, M::Chrome),
        tube(V(x, h * 0.5, z), V(x, h, z), 0.0095, M::Chrome),
        tube(
            V(x, h * 0.55 - 0.02, z),
            V(x, h * 0.55 + 0.02, z),
            0.019,
            M::Chrome,
        ),
        tube(
            V(x + 0.0, h * 0.55, z),
            V(x + 0.045, h * 0.55, z + 0.01),
            0.005,
            M::Chrome,
        ),
    ];
    for i in 0..3 {
        let a = turn + 2.0944 * i as f32;
        let (c, s) = (a.cos(), a.sin());
        let f = V(x + 0.27 * c, 0.012, z + 0.27 * s);
        for w in [-0.008, 0.008] {
            v.push(tube(
                V(x - s * w, 0.27, z + c * w),
                V(f.0 - s * w, f.1, f.2 + c * w),
                0.0055,
                M::Chrome,
            ))
        }
        v.push(tube(
            V(x, 0.09, z),
            V(x + 0.15 * c, 0.135, z + 0.15 * s),
            0.005,
            M::Chrome,
        ));
        v.push(tube(
            f + V(-0.012 * c, 0., -0.012 * s),
            f + V(0.022 * c, -0.002, 0.022 * s),
            0.0125,
            M::Black,
        ))
    }
    v
}
fn group(l: Vec<Lathe>) -> Group {
    let mut lo = V(1e9, 1e9, 1e9);
    let mut hi = -lo;
    for q in &l {
        lo = V(
            lo.0.min(q.c.0 - q.rad),
            lo.1.min(q.c.1 - q.rad),
            lo.2.min(q.c.2 - q.rad),
        );
        hi = V(
            hi.0.max(q.c.0 + q.rad),
            hi.1.max(q.c.1 + q.rad),
            hi.2.max(q.c.2 + q.rad),
        )
    }
    let c = (lo + hi) * 0.5;
    let r = l.iter().fold(0f32, |a, q| a.max((q.c - c).len() + q.rad));
    Group { c, r, l }
}
static BAD: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let (w, h, spp) = (
        a[2].parse::<usize>().unwrap(),
        a[3].parse::<usize>().unwrap(),
        a[4].parse::<usize>().unwrap(),
    );
    let up = V(0., 1., 0.);
    let mut g = vec![];
    // Kick, with its spurs.
    let mut k = drum(
        V(0., 0.305, 0.30),
        V(0., 0.02, 1.),
        0.279,
        0.43,
        8,
        M::Shell,
        true,
    );
    for s in [-1f32, 1.] {
        k.push(tube(
            V(s * 0.27, 0.22, 0.16),
            V(s * 0.43, 0.012, 0.36),
            0.007,
            M::Chrome,
        ));
        k.push(tube(
            V(s * 0.422, 0.022, 0.35),
            V(s * 0.436, 0.002, 0.366),
            0.012,
            M::Black,
        ));
        k.push(tube(
            V(s * 0.262, 0.24, 0.15),
            V(s * 0.30, 0.19, 0.185),
            0.015,
            M::Chrome,
        ))
    }
    g.push(group(k));
    // Toms on the kick.
    for (x, r, d, t) in [
        (0.205f32, 0.140f32, 0.185f32, -0.05f32),
        (-0.215, 0.158, 0.20, 0.05),
    ] {
        let ax = V(t, 1., -0.05);
        let top = V(x, 0.925, 0.03);
        g.push(group(drum(top, ax, r, d, 6, M::Shell, false)));
        let q = top - ax.unit() * (d * 0.55);
        g.push(group(vec![
            tube(
                q + V(-x.signum() * (r - 0.002), 0., 0.),
                V(x.signum() * 0.035, q.1 - 0.01, 0.03),
                0.0095,
                M::Chrome,
            ),
            tube(
                V(x.signum() * 0.035, q.1 + 0.035, 0.03),
                V(x.signum() * 0.035, 0.56, 0.03),
                0.0125,
                M::Chrome,
            ),
            tube(
                V(x.signum() * 0.035, q.1 - 0.03, 0.03),
                V(x.signum() * 0.035, q.1 + 0.01, 0.03),
                0.02,
                M::Chrome,
            ),
            tube(
                V(x - x.signum() * (r + 0.004), q.1 - 0.035, 0.03),
                V(x - x.signum() * (r + 0.004), q.1 + 0.035, 0.03),
                0.014,
                M::Chrome,
            ),
        ]))
    }
    // Floor tom.
    let (fx, fz) = (-0.585f32, 0.02f32);
    g.push(group(drum(
        V(fx, 0.665, fz),
        V(0.03, 1., 0.0),
        0.203,
        0.38,
        8,
        M::Shell,
        false,
    )));
    let mut l = vec![];
    for i in 0..3 {
        let t = 0.9 + 2.0944 * i as f32;
        let (c, s) = (t.cos(), t.sin());
        let q = |r: f32, y: f32| V(fx + r * c, y, fz + r * s);
        l.push(tube(q(0.222, 0.60), q(0.226, 0.17), 0.006, M::Chrome));
        l.push(tube(q(0.226, 0.17), q(0.262, 0.03), 0.006, M::Chrome));
        l.push(tube(q(0.262, 0.036), q(0.267, 0.002), 0.0125, M::Black));
        l.push(tube(q(0.215, 0.38), q(0.215, 0.46), 0.013, M::Chrome))
    }
    g.push(group(l));
    // Snare on its stand.
    let (sx, sz) = (0.545f32, 0.05f32);
    g.push(group(drum(
        V(sx, 0.655, sz),
        V(0.02, 1., 0.03),
        0.178,
        0.14,
        10,
        M::Steel,
        false,
    )));
    let mut l = tripod(sx, sz, 0.44, 0.3);
    for i in 0..3 {
        let t = 0.6 + 2.0944 * i as f32;
        let (c, s) = (t.cos(), t.sin());
        l.push(tube(
            V(sx, 0.42, sz),
            V(sx + 0.185 * c, 0.505, sz + 0.185 * s),
            0.007,
            M::Chrome,
        ));
        l.push(tube(
            V(sx + 0.185 * c, 0.50, sz + 0.185 * s),
            V(sx + 0.192 * c, 0.55, sz + 0.192 * s),
            0.009,
            M::Black,
        ))
    }
    g.push(group(l));
    // Hats.
    let (hx, hz) = (0.945f32, -0.02f32);
    let mut l = cymbal(V(hx, 0.86, hz), V(0.02, 1., 0.03), 0.180, false);
    l.extend(
        cymbal(V(hx, 0.848, hz), V(-0.01, -1., 0.), 0.180, false)
            .into_iter()
            .take(1),
    );
    g.push(group(l));
    let mut l = tripod(hx, hz, 0.82, 0.9);
    l.push(tube(V(hx, 0.8, hz), V(hx, 1.03, hz), 0.0035, M::Chrome));
    l.push(tube(V(hx, 0.89, hz), V(hx, 0.93, hz), 0.011, M::Chrome));
    l.push(tube(V(hx, 0.80, hz), V(hx, 0.835, hz), 0.02, M::Black));
    g.push(group(l));
    // Crash, ride, china: camera side is lower, as they lean to the front.
    for (x, y, z, r, ax, t, ch) in [
        (
            0.60f32,
            1.17f32,
            -0.22f32,
            0.225f32,
            V(-0.10, 1., 0.30),
            0.2f32,
            false,
        ),
        (-0.53, 1.13, -0.26, 0.265, V(0.12, 1., 0.32), 1.3, false),
        (-1.04, 0.98, -0.10, 0.195, V(0.22, 1., 0.30), 0.7, true),
    ] {
        let a = ax.unit();
        g.push(group(cymbal(V(x, y, z), a, r, ch)));
        let bx = x + 0.10 * x.signum();
        let mut l = tripod(bx, z - 0.16, y - 0.06, t);
        l.push(tube(
            V(bx, y - 0.10, z - 0.18),
            V(x, y, z) - a * 0.05,
            0.0085,
            M::Chrome,
        ));
        l.push(tube(
            V(x, y, z) - a * 0.06,
            V(x, y, z) + a * 0.05,
            0.0042,
            M::Chrome,
        ));
        l.push(tube(
            V(bx - 0.02, y - 0.08, z - 0.16),
            V(bx + 0.02, y - 0.08, z - 0.16),
            0.018,
            M::Chrome,
        ));
        g.push(group(l))
    }
    let light = |c: V, to: V, wu: f32, wv: f32, e: V| {
        let n = (to - c).unit();
        let u = up.cross(n).unit();
        let v = n.cross(u);
        Light {
            c,
            u: u * wu,
            v: v * wv,
            n,
            e,
        }
    };
    let l = vec![
        light(
            V(-0.7, 3.1, 2.1),
            V(0., 0.5, 0.),
            1.1,
            0.7,
            V(5.4, 5.2, 4.9),
        ),
        light(
            V(-3.0, 1.7, 1.6),
            V(0., 0.7, 0.),
            0.22,
            1.2,
            V(7., 7.6, 8.8),
        ),
        light(V(3.1, 1.6, 1.3), V(0., 0.7, 0.), 0.2, 1.1, V(9.5, 7.4, 5.2)),
        light(V(0.3, 2.7, -2.2), V(0., 0.7, 0.), 1.7, 0.2, V(6., 7., 9.5)),
    ];
    let s = Scene { g, l };
    let cam = V(0.0, 1.72, 4.0);
    let look = V(-0.045, 0.600, 0.0);
    let f = (look - cam).unit();
    let right = f.cross(up).unit();
    let vu = right.cross(f);
    let half = 0.335f32;
    let n = std::thread::available_parallelism()
        .unwrap()
        .get()
        .saturating_sub(2)
        .max(1);
    let next = std::sync::atomic::AtomicUsize::new(0);
    let img = std::sync::Mutex::new(vec![0u8; w * h * 3]);
    std::thread::scope(|sc| {
        for _ in 0..n {
            sc.spawn(|| loop {
                let y = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                if y >= h {
                    break;
                }
                let mut row = vec![0u8; w * 3];
                for x in 0..w {
                    let mut r = R(hash(x as i32, y as i32, 7));
                    let mut c = V(0., 0., 0.);
                    for _ in 0..spp {
                        let (px, py) = (
                            (x as f32 + r.f()) / w as f32 * 2. - 1.,
                            1. - (y as f32 + r.f()) / h as f32 * 2.,
                        );
                        let d = (f + right * (px * half) + vu * (py * half * h as f32 / w as f32))
                            .unit();
                        let focus = cam + d * (4.15 / d.dot(f));
                        let (a, q) = (6.2831853 * r.f(), 0.006 * r.f().sqrt());
                        let o = cam + right * (q * a.cos()) + vu * (q * a.sin());
                        let q = trace(&s, o, (focus - o).unit(), &mut r);
                        if (q.0 + q.1 + q.2).is_finite() {
                            c = c + q
                        } else {
                            BAD.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                        }
                    }
                    c = c * (1.15 / spp as f32);
                    let v = 1.
                        - 0.25
                            * (((x as f32 / w as f32 - 0.5) * 2.).powi(2) * 0.7
                                + ((y as f32 / h as f32 - 0.5) * 2.).powi(2) * 0.4);
                    for (i, q) in [c.0, c.1, c.2].into_iter().enumerate() {
                        let q = q * v;
                        let t =
                            (q * (2.51 * q + 0.03) / (q * (2.43 * q + 0.59) + 0.14)).clamp(0., 1.);
                        row[x * 3 + i] = (t.powf(1. / 2.2) * 255. + 0.5) as u8
                    }
                }
                img.lock().unwrap()[y * w * 3..(y + 1) * w * 3].copy_from_slice(&row)
            });
        }
    });
    let mut o = format!("P6\n{w} {h}\n255\n").into_bytes();
    o.extend(img.into_inner().unwrap());
    std::fs::write(&a[1], o).unwrap();
    eprintln!("bad {}", BAD.load(std::sync::atomic::Ordering::Relaxed))
}
