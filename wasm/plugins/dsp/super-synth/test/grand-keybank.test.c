/* Float key-bank core against the double-precision Issue #7 reference model. */
#include "tools/issue7-v3-keybank-model.h"
#include "../src/grand_keybank.h"
static int failures;
#define CHECK(name, ok, ...) do { int o_ = (ok); printf("%s %-24s ", o_ ? "PASS" : "FAIL", name); printf(__VA_ARGS__); puts(""); if (!o_) ++failures; } while (0)
static double kb_energy(void) { double E = 0, fs = kb.fs;
  for (int i = 0; i < KB_KEYS; ++i) { KbKey *k = &kb_k[i]; KbContact *c = k->slot >= 0 ? &kb_c[k->slot] : 0; int j = 0;
    for (int l = k->first; l < k->end; ++l) for (int g = kb_s[l].g0; g < kb_s[l].g0 + kb_s[l].live; ++g, ++j) for (int n = 0; n < 4; ++n) { if (kb_g[g].c1[n] == 0) continue;
      double q = kb_g[g].q[n], v = c ? kb_g[g].e[n] : ((double)kb_g[g].e[n] + (double)kb_g[g].c2[n] * q) / kb_g[g].c1[n], ka = 4.0 * kb_g[g].c2[n] / kb_g[g].c1[n], s = sqrt(kb_g[g].h[n] * ka); if (c) { q /= c->m[j].cq[n]; v /= c->m[j].cv[n]; }
      E += .5 * kb_s[l].mdt / fs * (v * v / s / s + ka * q * q / s / s / 4); }
    double yv = kb_dot(k->w, kb.vz); E += .5 * k->lift_m / fs * yv * yv;
    if (c) { E += .5 * c->hm * c->hv * c->hv + (c->hd > 0 ? c->K * pow(c->hd, c->p + 1) / (c->p + 1) : 0); } }
  for (int j = 0; j < KB_BOARD; ++j) E += .5 * (kb.bv[j] * kb.bv[j] + 2.0 * kb.c2[j] / kb.c1[j] * kb.bq[j] * kb.bq[j]);
  return E + kb_lift_energy(); }
/* Longitudinal motion and the knock of the case only add to the output, so the reference model has neither. */
static void no_case(void) { for (int j = 0; j < KB_CASE / 4; ++j) kb_w.l[j] = kb_w.r[j] = kb_all(0); }
static void no_long(void) { for (int i = 0; i < KB_LONG; ++i) kb_l.h[i] = kb_all(0); no_case(); }
/* The same filters in double precision, driven by the float bridge force. */
static void longitudinal(double fs) { double worst = 0; int at = 0;
  for (int m = 21; m <= 81; m += 5) { kb_init(fs, 1); no_case(); kb_strike(m, 5.6, 1); int i = m - 21; double s1[4] = {0}, s2[4] = {0}, dc = 0, e = 0, r = 0; for (int t = 0; t < (int)(fs * .5); ++t) { if (!kb_tick()) { ++failures; break; }
      double R = kb_bridge(i), u = R * R, o = 0; dc += kb_l.low[i] * (u - dc); for (int j = 0; j < 4; ++j) { double g = kb_l.g[i][j], v3 = u - dc - s2[j], v1 = kb_l.a[i][j] * (s1[j] + g * v3), v2 = s2[j] + g * v1; s1[j] = 2 * v1 - s1[j]; s2[j] = 2 * v2 - s2[j]; o += kb_l.h[i][j] * v1; }
      double a = 0; for (int j = 0; j < KB_BOARD; ++j) a += (double)kb.out[j][0] * kb.bv[j]; double x = kb.outL - a - o * kb6_longitudinal_pan[0]; e += x * x; r += o * o; }
    double x = sqrt(e / r); if (!(x <= worst)) { worst = x; at = m; } }
  /* the force that drives it must not jump when the hammer leaves the string */
  double jump = 0; int jk = 0; for (int m = 21; m <= 81; m += 3) { kb_init(fs, 1); kb_strike(m, 2.2, 1); double r[4] = {0}, big = 0; int left = 0; while (left < 3 && kb_tick()) { if (kb_k[m-21].slot < 0) ++left; for (int j = 0; j < 3; ++j) r[j] = r[j+1]; r[3] = kb_bridge(m - 21); if (fabs(r[3]) > big) big = fabs(r[3]); if (left == 1 || left == 2) { double q = fabs(r[3] - 2 * r[2] + r[1]) / big; if (q > jump) { jump = q; jk = m; } } } }
  CHECK("bridge force at release", jump < .1, "fs=%.0f largest kink %.3f of the peak force (MIDI %d)", fs, jump, jk);
  CHECK("longitudinal", worst < .01, "fs=%.0f error/signal=%.2e (MIDI %d)", fs, worst, at); }
/* Both output channels together, and the board motion itself: one channel alone also measures how far its weights cancel. */
static void compare(double fs) { static const int n[] = {21, 30, 47, 60, 71, 72, 88, 96, 108}; double worst = 0, soft = 0; int at = 0;
  for (int i = 0; i < 9; ++i) { kb_init(fs, 0); no_long(); Piano *p = calloc(1, sizeof *p); piano_init(p, fs, 1, 21, 108, 3); p->tol = 1e-9;
    for (int s = 0; s < p->ns; ++s) string_coeffs(p, &p->s[s], 0, p->s[s].key != n[i] - 21, 1);
    for (int k = 89; k <= 108; ++k) set_active(p, k - 21, 1); /* strings without dampers have every mode free */
    strike(p, n[i], 4); kb_strike(n[i], 4, 1); double e = 0, r = 0, e2 = 0, r2 = 0, em = 0, rm = 0; int N = (int)(fs * .25);
    for (int t = 0; t < N; ++t) { if (!piano_step(p) || !kb_tick()) { ++failures; break; } double a = 0, b = 0;
      for (int j = 0; j < NBOARD; ++j) { double v = p->b[j].v, d = v - kb.bv[j]; a += g_prof.out[j][0] * v; b += g_prof.out[j][1] * v; em += d * d; rm += v * v; }
      double d = (a - kb.outL) * (a - kb.outL) + (b - kb.outR) * (b - kb.outR), s = a * a + b * b; e += d; r += s; if (t > N / 2) { e2 += d; r2 += s; } }
    double x = fmax(sqrt(e / r), sqrt(em / rm)), y = sqrt(e2 / r2); if (x > worst) { worst = x; at = n[i]; } if (y > soft) soft = y; free(p->s); free(p); }
  CHECK("reference match", worst < .001, "fs=%.0f error/signal=%.2e (MIDI %d), second half=%.2e", fs, worst, at, soft); }
static void energy_run(double fs) { kb_init(fs, 1); double in = 0, rise = 0; unsigned rng = 1; int steps = (int)(fs * 1.2);
  for (int t = 0; t < steps; ++t) { double e0 = kb_energy(), work = 0;
    if (t % 1500 == 0 && t < 40000) { rng = rng * 1664525 + 1013904223; int m = 21 + (rng >> 20) % 88; KbKey *k = &kb_k[m-21]; double old = 0; if (k->slot >= 0) { KbContact *c = &kb_c[k->slot]; old = .5 * c->hm * c->hv * c->hv + (c->hd > 0 ? c->K * pow(c->hd, c->p + 1) / (c->p + 1) : 0); }
      kb_strike(m, 5, 1); KbContact *c = &kb_c[k->slot]; work = .5 * c->hm * c->hv * c->hv; in += work; work -= old; }
    if (t == 41000) for (int m = 50; m < 82; ++m) { KbKey *k = &kb_k[m-21]; if (k->slot >= 0) continue; double b = kb_energy(); kb_strike(m, 6, 1); double w = .5 * kb_c[k->slot].hm * 36; in += w; work += w; if (kb_energy() - b - w > rise) rise = kb_energy() - b - w; }
    if (t == 9000 || t == 30000) for (int i = 0; i < KB_KEYS; ++i) kb_set_key(i, 1, kb_k[i].struck);
    if (t == 20000 || t == 45000) for (int i = 0; i < KB_KEYS; ++i) kb_set_key(i, 0, 0);
    if (t == 25000) kb_set_global(.4, .5, KB_B_REFERENCE * 3, .3, .72); if (t == 28000) kb_set_global(0, 1, 0, 1, .2); if (t == 33000) kb_set_global(0, 1, KB_B_REFERENCE, 1, .9);
    double mid = kb_energy(); if (mid - e0 - work > rise) rise = mid - e0 - work;
    if (!kb_tick()) { ++failures; break; } double e1 = kb_energy(); if (e1 - mid > rise) rise = e1 - mid; }
  CHECK("energy", rise <= 2e-5 * in && !kb.faults, "fs=%.0f largest rise=%.2e J of %.3f J injected (limit %.1e), outer=%d, left=%.2e", fs, rise, in, 2e-5 * in, kb.outer_max, kb_energy()); }
/* The compensation is exact for the vertical motion alone. The sideways motion has its own pull from the board, so the pitch
 * moves slightly while the vertical motion fades; that is checked on its own. */
static void tuning_of(double fs, int side) { double worst = 0; int at = 0; for (int m = 21; m <= 108; m += 1) { kb_init(fs, 1); no_long(); if (!side) kb_s[kb_k[m-21].first + kb_k[m-21].lanes].cap = 0;
    /* a key that fades faster than other keys' free strings ring would be measured at their pitch: it is measured, and compensated, without resonance */
    if (kb_k[m-21].decay > 10) { kb_set_global(0, 0, KB_B_REFERENCE, 1, kb.size); for (int i = 0; i < KB_KEYS; ++i) kb_build(i, 1); int lanes[KB_KEYS]; for (int i = 0; i < KB_KEYS; ++i) { lanes[i] = kb_k[i].lanes; if (i != m - 21) kb_k[i].lanes = 0; }
      kb_tune(m - 21); kb_tune(m - 21); for (int i = 0; i < KB_KEYS; ++i) kb_k[i].lanes = lanes[i]; kb_build(m - 21, 1); }
    kb_strike(m, 1, 1);
    /* phase of the fundamental's output over time, unison in phase */ kb.unison = kb_k[m-21].unison = 0; kb_build(m - 21, 0); /* bass: wait for the board's own transient */ /* fast-fading keys: measure before float rounding */ int fast = kb_k[m-21].decay > 10; int bass = m < 60, N = (int)(fs * (bass ? 1.6 : fast ? .5 : 1.0)), W = (int)(fs * (bass ? .5 : fast ? .15 : .3)), t0 = (int)(fs * (bass ? .5 : fast ? .1 : .2)), t1 = N - W; double f = midi_hz(m + stretch(m)), c0 = 0, s0 = 0, c1 = 0, s1 = 0;
    if (kb_k[m-21].slot >= 0) { while (kb_k[m-21].slot >= 0) kb_tick(); kb_build(m - 21, 0); }
    for (int t = 0; t < N; ++t) { kb_tick(); double a = 2 * PI * f / fs * t; double y = kb.outL; if (t >= t0 && t < t0 + W) { double h = .5 - .5 * cos(2 * PI * (t - t0) / W); c0 += h * y * cos(a); s0 -= h * y * sin(a); } if (t >= t1) { double h = .5 - .5 * cos(2 * PI * (t - t1) / W); c1 += h * y * cos(a); s1 -= h * y * sin(a); } }
    double d = atan2(s1, c1) - atan2(s0, c0); d -= 2 * PI * floor(d / (2 * PI) + .5); double cents = 1200 / log(2) * d / (2 * PI * f * (t1 - t0) / fs); if (getenv("KB_VERBOSE")) printf("%d:%.2f ", m, cents); if (fabs(cents) > worst) { worst = fabs(cents); at = m; } }
  CHECK(side ? "tuning with side motion" : "coupled tuning", worst < (side ? 1 : .1), "fs=%.0f worst=%.3f cents at MIDI %d", fs, worst, at); }
static void tuning(double fs) { tuning_of(fs, 0); tuning_of(fs, 1); }
int main(int argc, char **argv) {
  static const char *names[] = {"compare", "energy", "tuning"}; static void (*const run[])(double) = {compare, energy_run, tuning}; int ran = 0;
  if (!profile_load("../docs/design/plugins/dsp/super-synth/physical-model-v3-rev6-fit.txt") && !(getenv("KEYBANK_PROFILE") && profile_load(getenv("KEYBANK_PROFILE")))) { fprintf(stderr, "missing fitted profile\n"); return 2; }
  for (int i = 0; i < 3; ++i) for (int r = 44100; r <= 48000; r += 3900) if ((argc < 2 || !strcmp(argv[1], names[i])) && (argc < 3 || atoi(argv[2]) == r)) { run[i](r); if (!i) longitudinal(r); ++ran; }
  if (!ran) return 64;
  printf("%s failures=%d\n", failures ? "FAIL" : "PASS", failures); return failures != 0; }
