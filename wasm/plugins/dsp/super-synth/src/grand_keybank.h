/* Key-owned modal grand piano (physical model v3, revision 6 data).
 * Freestanding, single instance, no allocation. 88 keys own 222 strings; MIDI voices own only hammers.
 * One more string record per key stands for the sideways motion of its strings while the key is played.
 * Equations and sign conventions: docs/design/plugins/dsp/super-synth/physical-model-v3-final-design.md
 *
 * Units inside the recurrence: velocities in m/s, displacements in (m/s)*samples.
 * With kappa = 4 tan^2(pi f/fs), delta = loss per step, alpha = 2 + delta + kappa/2 and s = r*kappa,
 * a resting string stores q = 2 s q', v = s v' and e = s*(free midpoint velocity), so its free bridge
 * force is an unweighted sum. A key in hammer contact is converted to plain substep units. */
#ifndef SORAOTO_GRAND_KEYBANK_H
#define SORAOTO_GRAND_KEYBANK_H
#include "generated/super-synth_grand_revision6.h"
typedef float kb4 __attribute__((vector_size(16)));
typedef int kbi __attribute__((vector_size(16)));
#define KB_KEYS 88
#define KB_STRINGS 310          /* 222 strings and the sideways motion of each key */
#define KB_BOARD 24
#define KB_GROUPS 6152          /* groups of four modes: every partial below 20 kHz at B = 0 */
#define KB_SIDE_GROUPS 4        /* sideways motion: partials 1-16 */
#define KB_KEY_GROUPS 200       /* most groups owned by one key */
#define KB_REST_GROUPS 1        /* a damped, unstruck string keeps four modes */
#define KB_TUNE_STEPS (2 * KB_KEYS) /* two passes: keys see each other's compensation */
#define KB_SLOTS 32
#define KB_HAMMERS 10            /* tabulated hammers */
#define KB_SUBMAX 4
#define KB_SUBKEYS 10
#define KB_MODE_LIMIT 11000
#define KB_FREE_LIMIT 4000      /* modes of undamped strings that only resonate */
#define KB_FULL 1e9
#define KB_TAPS 103
#define KB_STAGES 7
#define KB_PI 3.14159265358979323846
#define KB_B_REFERENCE 0.06597007256584347

typedef struct { int g0, cap, n, live; float mdt, slope; double detune, Mres, f1; } KbString;
typedef struct { int first, lanes /* strings; the sideways motion follows them */, end /* records in motion */, undamped, struck, ease /* how far its damper has settled, 0-2 */, fading /* resonated without a hammer; its damper is now silencing it */, dirty, slot, built_live; unsigned since /* clock when the damper last moved */; double cut /* partials above it have died away since the strike */, pitch, tune, decay, B, unison, inharmonicity; /* a sounding key keeps its note-on values */ float w[3], lift_k, lift_m, slope; } KbKey;
typedef struct {
  int key, sub, on, groups; unsigned order;
  float hv, hd, hm, K, p, loss, h, F[KB_SUBMAX], Sy[KB_SUBMAX], W[KB_SUBMAX], Ry, Rf[KB_SUBMAX], S0[KB_SUBMAX], R0, knock;
  float nhv, nhd; int non; /* hammer state after the last solve */
  struct { kb4 t11, t12, t21, t22, yq, yv, rq, rv; struct { kb4 ga, gb, fq, fv; } u[KB_SUBMAX]; kb4 cq, cv; } m[KB_KEY_GROUPS];
} KbContact;
/* Four modes: state q, e and coefficients side by side, so a string is one stream in memory. The velocity
 * follows from e = c1 v - c2 q; while the key is in hammer contact, e holds the velocity itself.
 * h = s r is half the static response to the bridge. */
typedef struct { kb4 q, e, h, c1, c2; } KbGroup;
static inline kb4 kb_vel(const KbGroup *p) { return (p->e + p->c2 * p->q) / p->c1; } /* only where c1 != 0 */
static KbGroup kb_g[KB_GROUPS];
/* Per-key values in vector form: bridge weights, lift stiffness and mass, string force. A key in contact has R = 0. */
static struct { kb4 w[3][KB_KEYS/4], lift_k[KB_KEYS/4], lift_m[KB_KEYS/4]; float R[KB_KEYS] __attribute__((aligned(16))), y[KB_KEYS] __attribute__((aligned(16))); } kb_p;
static int kb_full_quality; /* no mode limits; set before kb_init */
static KbString kb_s[KB_STRINGS];
#define KB_LONG 61 /* keys whose longitudinal motion is heard: MIDI 21-81, tabulated at every third */
static struct { kb4 g[KB_LONG], a[KB_LONG], h[KB_LONG], s1[KB_LONG], s2[KB_LONG]; float dc[KB_LONG], low[KB_LONG]; } kb_l;
#define KB_CASE 96 /* modes of the case, plate and key bed that a blow excites */
static struct { kb4 re[KB_CASE/4], im[KB_CASE/4], c[KB_CASE/4], s[KB_CASE/4], l[KB_CASE/4], r[KB_CASE/4]; } kb_w;
static KbKey kb_k[KB_KEYS];
static KbContact kb_c[KB_SLOTS];
static struct {
  double fs, fc, cut_struck, cut_free; int factor_log2, ready, awake, matrix_dirty, sweep, flush, flush_key, compensate, tune_next; unsigned order, faults, clock;
  double damping, sympathetic, inharmonicity, unison, size;
  float bq[KB_BOARD] __attribute__((aligned(16))), bv[KB_BOARD] __attribute__((aligned(16))), c1[KB_BOARD] __attribute__((aligned(16))), c2[KB_BOARD] __attribute__((aligned(16))), ia[KB_BOARD] __attribute__((aligned(16))), c[KB_BOARD][3], out[KB_BOARD][2];
  kb4 cz[3][KB_BOARD/4], co[2][KB_BOARD/4]; /* c and out by column */
  float vz[3], xz[3], T[3][3], P[3][3], S[3][3], Kz[3][3], gain, outL, outR, force[KB_KEYS]; int outer_max;
} kb;

static inline double kb_abs(double x) { return x < 0 ? -x : x; }
static inline double kb_clamp(double x, double a, double b) { return x < a ? a : x > b ? b : x; }
static double kb_exp(double x) { /* argument halving with a degree-13 series */
  double n = __builtin_floor(x * 1.4426950408889634 + 0.5), r = (x - n * 0.693147180559945309), s = 1;
  if (n < -1000) return 0;
  for (int i = 13; i > 0; --i) s = 1 + s * r / i;
  union { unsigned long long u; double d; } e = {(unsigned long long)(long long)(n + 1023) << 52}; return s * e.d; }
static double kb_log(double x) {
  union { double d; unsigned long long u; } b = {x}; int e = (int)(b.u >> 52 & 2047) - 1023; b.u = (b.u & 0xfffffffffffffULL) | 0x3ff0000000000000ULL;
  if (b.d > 1.4142135623730951) { b.d *= 0.5; ++e; }
  double t = (b.d - 1) / (b.d + 1), u = t * t, s = 0; for (int i = 21; i > 0; i -= 2) s = s * u + 1.0 / i;
  return 2 * t * s + e * 0.693147180559945309; }
static double kb_sin(double x) { double n = __builtin_floor(x / KB_PI + 0.5), r = x - n * KB_PI, u = r * r, s = 1;
  for (int i = 10; i > 0; --i) s = 1 - s * u / (2 * i * (2 * i + 1));
  return ((long long)n & 1 ? -r : r) * s; }
static double kb_cos(double x) { return kb_sin(x + KB_PI / 2); }
static double kb_table(const double *x, const double *y, int n, double v, int logy) {
  if (v <= x[0]) return y[0];
  for (int i = 1; i < n; ++i) if (v <= x[i]) { double t = (v - x[i-1]) / (x[i] - x[i-1]);
    return logy ? kb_exp(kb_log(y[i-1]) + t * (kb_log(y[i]) - kb_log(y[i-1]))) : y[i-1] + t * (y[i] - y[i-1]); }
  return y[n-1]; }
#define KB_V(a) ((kb4 *)(void *)(a)) /* aligned float array as vectors */
static inline float kb_sum(kb4 x) { return x[0] + x[1] + x[2] + x[3]; }
static inline float kb_dot(const float *a, const float *b) { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2]; }
static inline kb4 kb_sel(kbi m, kb4 a, kb4 b) { return (kb4)(((kbi)a & m) | ((kbi)b & ~m)); }
static inline kb4 kb_all(float x) { return (kb4){x, x, x, x}; }
/* sin and cos for |x| <= pi/2 */
static inline kb4 kb_sin4(kb4 x) { kb4 u = x * x; return x * (1 + u * (-1.6666666667e-1f + u * (8.3333333333e-3f + u * (-1.9841269841e-4f + u * (2.7557319224e-6f + u * (-2.5052108385e-8f + u * 1.6059043837e-10f)))))); }
static inline kb4 kb_cos4(kb4 x) { return kb_sin4(1.5707963705f - x); }
/* x^p for normal x > 0, about 2e-6 relative for the felt range */
static inline kb4 kb_pow(kb4 x, float p) {
  kbi b = (kbi)x, e = ((b >> 23) & 255) - 127; kb4 m = (kb4)((b & 0x7fffff) | 0x3f800000); kbi hi = m > 1.41421356f;
  m = kb_sel(hi, m * 0.5f, m); e -= hi; /* true is -1 */
  kb4 t = (m - 1) / (m + 1), u = t * t, l = t * (2.8853900818f + u * (0.9617966939f + u * (0.5770780164f + u * (0.4121985831f + u * 0.3205988980f))));
  kb4 y = p * (l + __builtin_convertvector(e, kb4)); y = kb_sel(y > -120.f, y, kb_all(-120.f)); kbi n = __builtin_convertvector(y - 0.5f, kbi); kb4 f = y - __builtin_convertvector(n, kb4);
  kb4 z = 1 + f * (.6931471806f + f * (.2402265070f + f * (.0555041087f + f * (.0096181291f + f * (.0013333558f + f * 1.540353039e-4f))))); return (kb4)((kbi)z + (n << 23)); }

/* Share of a damper's loss felt by partial n, averaged over the felt's width: partials with a node
 * under the felt keep ringing. x and w are the felt's centre and width as fractions of the string. */
static inline kb4 kb_felt_share(kb4 n, float x, float w) {
  kb4 t = n * x; t -= __builtin_elementwise_floor(t + .5f); kb4 a = kb_sin4(t * 3.14159265f), u = n * w; kb4 y = (u - 2 * __builtin_elementwise_floor(u * .5f + .5f)) * 1.57079633f;
  return 1 - (1 - 2 * a * a) * 2 * kb_sin4(y) * kb_cos4(y) / (u * 3.14159265f); }
static double kb_damper_rate(int m) { /* mean loss, 1/s */
  return m > (int)kb6_string_damper_last_key ? 0 : 6.907755 / kb_table(kb6_string_damper_key, kb6_string_damper_t60_s, 3, m, 1); }
static double kb_damper_width(int m) { return kb_table(kb6_string_damper_key, kb6_string_damper_felt_m, 3, m, 1) / kb_table(kb6_string_length_key, kb6_string_length_m, 7, m, 1); }
/* Frequency-squared part of the string loss; the shortest strings have their own fitted share of it. */
static double kb_loss_square(int m) { return kb6_string_loss_law[1] * kb_table(kb6_string_loss_key, kb6_string_loss_scale, 2, m, 1); }
static double kb_key_b(const KbKey *k) { const double *b = kb6_string_inharmonicity_law; int m = 21 + (int)(k - kb_k); return (kb_exp(b[0] * m + b[1]) + kb_exp(b[2] * m + b[3])) * k->inharmonicity / KB_B_REFERENCE; }
static int kb_midi_key(double pitch) { int k = (int)__builtin_floor(pitch + .5) - 21; return k < 0 ? 0 : k > 87 ? 87 : k; }
/* A piano's bass is tuned a little flat and its treble a little sharp, so that its stiff strings agree with each other. */
static double kb_stretch(int m) { return kb_table(kb6_string_stretch_key, kb6_string_stretch_cents, 18, m, 0) / 100; }
/* Row of the unison tables: the nearest measured key with the same number of strings (36, 39, ... 108). */
static int kb_unison_row(int m) { int r = m < 48 ? (m < 45 ? (m - 35) / 3 : 3) : (m - 35) / 3; return r < 0 ? 0 : r > 24 ? 24 : r; }
static double kb_f1(const KbKey *k, const KbString *s) { double m = k->pitch;
  return 440 * kb_exp(0.0577622650466621 * (m + kb_stretch(kb_midi_key(m) + 21) + k->tune + k->unison * s->detune / 100 - 69)); }
/* number of partials below a cutoff: f1^2 n^2 (1 + B n^2) = fc^2 (1 + B) */
/* Winding makes a bass string's stiffness fall towards high partials; the measured deviation from the law grows from 0 to `bend` around partial 14. */
static double kb_bend_of(const KbKey *k) { double z = k->inharmonicity / KB_B_REFERENCE; int i = (int)(k - kb_k), a = i / 3, b = a < 29 ? a + 1 : a; double t = (i % 3) / 3.; return 5.7762265e-4 * (z < 1 ? z : 1) * (kb6_partial_bend_cents[a] * (1 - t) + kb6_partial_bend_cents[b] * t); }
static inline kb4 kb_bend(kb4 n, float a) { kb4 c = n * n * n; return 1 + a * c / (c + 2744); }
static int kb_count(double f1, double B, double fc) { double c = fc / f1; c *= c * (1 + B); double u = B < 1e-12 ? c : (__builtin_sqrt(1 + 4 * B * c) - 1) / (2 * B); int n = (int)__builtin_sqrt(u * (1 - 1e-9)); return n < 1 ? (f1 < fc ? 1 : 0) : n; }
/* The board has far more modes than the 24 modelled ones, so each partial reaches the listener with its own strength
 * and loss. Both were measured at every third key: partials 1-32 one by one, higher ones in third-octave bands of the
 * partial number. Keys between take the mean in dB. Within a band, and for the coupling sign, fixed pseudo-random
 * values stand for the missing modes; without them the partials of a low string stay aligned and its tone sweeps. */
#define KB_SCATTER_LOSS .8f
#define KB_VOICED 32
#define KB_VOICE 42 /* columns: 32 partials, 10 bands */
static float kb_voice_port[KB_KEYS][KB_VOICE], kb_voice_loss[KB_KEYS][KB_VOICE];
static inline int kb_column(int n) { static const short top[9] = {41, 51, 64, 81, 102, 128, 162, 204, 256}; if (n <= KB_VOICED) return n - 1; int c = 0; while (c < 9 && n >= top[c]) ++c; return KB_VOICED + c; }
/* A string also moves sideways. That motion reaches the bridge weakly, so it fades slowly and forms the aftersound once the
 * vertical motion has gone. One record per key stands for all its strings; its bridge coupling is relative to the vertical one. */
static float kb_side_port[KB_KEYS][4 * KB_SIDE_GROUPS], kb_side_share[KB_KEYS], kb_side_loss[KB_KEYS]; static double kb_side_cents[KB_KEYS];
static void kb_side_init(void) { for (int i = 0; i < KB_KEYS; ++i) { int a = i / 3, b = a < 29 ? a + 1 : a; double t = (i % 3) / 3.;
  for (int c = 0; c < 4 * KB_SIDE_GROUPS; ++c) { double x = kb6_side_port[a][c], y = kb6_side_port[b][c], g = kb_exp(kb_log(kb_abs(x)) * (1 - t) + kb_log(kb_abs(y)) * t); kb_side_port[i][c] = (float)((t < .5 ? x : y) < 0 ? -g : g); }
  kb_side_share[i] = (float)(kb6_side_share[a] * (1 - t) + kb6_side_share[b] * t); kb_side_cents[i] = kb6_side_cents[a] * (1 - t) + kb6_side_cents[b] * t;
  kb_side_loss[i] = (float)kb_exp(.23025850929940458 * (kb6_side_loss_db[a] * (1 - t) + kb6_side_loss_db[b] * t)); } }
static void kb_voice_init(void) { kb_side_init(); for (int i = 0; i < KB_KEYS; ++i) { int a = i / 3, b = a < 29 ? a + 1 : a; double t = (i % 3) / 3.; for (int c = 0; c < KB_VOICE; ++c) {
  kb_voice_port[i][c] = (float)kb_exp(.028782313662425574 * (kb6_partial_port_qdb[a][c] * (1 - t) + kb6_partial_port_qdb[b][c] * t)); /* quarter dB */
  kb_voice_loss[i][c] = (float)kb_exp(.05756462732485115 * (kb6_partial_loss_qdb[a][c] * (1 - t) + kb6_partial_loss_qdb[b][c] * t)); } } }
static inline float kb_scatter_port(int m) { return (float)(.3 + .65 * kb_clamp((54 - m) / 18., 0, 1)); } /* of the bridge coupling: densest partials, most scatter */
static inline kbi kb_partials(int n) { return (kbi){n + 1, n + 2, n + 3, n + 4}; }
static inline kb4 kb_scatter(int n, int m) { kbi i = kb_partials(n), h = (i * (i * 24571 + (m + 1) * 40503)) & 65535; return __builtin_convertvector(h, kb4) * (1 / 32768.f) - 1; }
static inline kb4 kb_sign(int n, int m) { kbi i = kb_partials(n), h = (i * (i * 9001 + (m + 1) * 21001)) & 32768; h &= i > (m > 101 ? 1000 : 1); /* the few partials of the top keys must not add up to a peak */ kb4 a = {1, -1, 1, -1}; return kb_sel(h != 0, -a, a); }
/* coupling strength and loss of partials n+1..n+4 relative to an ideal string on the modelled board */
static inline void kb_voice(int n, int m, kb4 *port, kb4 *loss) { const float *p = kb_voice_port[m - 21], *l = kb_voice_loss[m - 21];
  if (n < KB_VOICED) { __builtin_memcpy(port, p + n, 16); __builtin_memcpy(loss, l + n, 16); return; }
  kb4 s = kb_scatter(n, m); for (int j = 0; j < 4; ++j) { int c = kb_column(n + 1 + j); (*port)[j] = p[c]; (*loss)[j] = l[c]; }
  *port *= 1 + kb_scatter_port(m) * s; *loss *= 1 + KB_SCATTER_LOSS * s; }
/* Per-group partial data. x = pi f/fs at the core rate. */
typedef struct { float x1, ib, b, l0, l1, dmp, width, least, bend; int key, side; } KbLaw;
typedef struct { kb4 n, x, sign, port, loss; } KbPart; /* port: relative bridge coupling with its sign */
static inline KbPart kb_part(int g, const KbLaw *a) { KbPart p; float n = (float)(4 * g);
  p.n = (kb4){n + 1, n + 2, n + 3, n + 4}; p.x = p.n * a->x1 * __builtin_elementwise_sqrt((1 + a->b * p.n * p.n) * a->ib) * kb_bend(p.n, a->bend);
  p.sign = kb_sign(4 * g, a->key); kb_voice(4 * g, a->key, &p.port, &p.loss);
  if (a->side) { kb4 z; __builtin_memcpy(&z, kb_side_port[a->key - 21] + 4 * g, 16); p.sign = kb_sel(z < 0, -p.sign, p.sign); p.port *= kb_sel(z < 0, -z, z); p.loss *= kb_side_loss[a->key - 21]; }
  p.port *= p.sign; p.loss *= a->l0 + a->l1 * p.x * p.x; return p; }
/* loss per step of partial n, without the board */
#define KB_LOSS(part, law) ((part).loss + ((law).dmp > 0 ? (law).dmp * kb_felt_share((part).n, (float)kb6_string_damper_position, (law).width) + (law).least : kb_all(0)))
static KbLaw kb_law(const KbKey *k, const KbString *s) { int m = 21 + (int)(k - kb_k); double B = kb_key_b(k), mul = 1 + 4 * kb.damping, w = 2 * kb.fs; KbLaw a; a.key = m; a.side = s - kb_s == k->first + k->lanes; a.bend = (float)kb_bend_of(k);
  a.x1 = (float)(KB_PI * kb_f1(k, s) / kb.fs); a.b = (float)B; a.ib = (float)(1 / (1 + B));
  a.l0 = (float)(2 * kb6_string_loss_law[0] * mul / kb.fs); a.l1 = (float)(2 * kb_loss_square(m) * w * w * mul / kb.fs);
  double d = k->undamped ? 0 : kb6_string_damper_share[k->ease] * kb_damper_rate(m); a.dmp = (float)(2 * d / kb.fs); a.width = (float)kb_damper_width(m); a.least = (float)(2 * kb6_string_damper_least[k->ease] / kb.fs); /* no partial escapes the felt entirely */
  if (!k->struck) a.l0 += (float)(2 / kb.fs * 20 * (1 - kb.sympathetic) * (1 - kb.sympathetic));
  return a; }
static double kb_cut(const KbKey *k, double cs, double cf) { return !k->struck ? cf : k->cut < cs ? k->cut : cs; }
/* Rebuild one key's coefficients. Every mode keeps its energy; removed modes are cleared. */
static void kb_build(int key, int fresh) {
  KbKey *k = &kb_k[key]; k->dirty = 0; if (!k->struck) { k->unison = kb.unison; k->inharmonicity = kb.inharmonicity; } k->slope = 0; kb.matrix_dirty = 1; float R = 0;
  for (int i = k->first; i <= k->first + k->lanes; ++i) { KbString *s = &kb_s[i]; KbLaw a = kb_law(k, s); double f1 = kb_f1(k, s), B = a.b; s->f1 = f1; k->B = B;
    double up = 1 + (a.bend > 0 ? a.bend : 0); int n = kb_count(f1 * up, B, kb.fc), top = kb_count(f1 * up, B, kb_cut(k, kb.cut_struck, kb.cut_free)); if (top > n) top = n;
    int full = k->undamped || k->struck || k->fading, g1 = full ? (top + 3) / 4 : KB_REST_GROUPS; if (!k->struck && (a.side || kb.sympathetic <= 0)) g1 = 0; /* sideways motion only of played keys */
    if (n > 4 * s->cap) n = 4 * s->cap;
    if (g1 > (n + 3) / 4) g1 = (n + 3) / 4;
    kb4 sl = {0};
    for (int g = 0; g < s->cap; ++g) { int j = s->g0 + g; if (g >= g1) { if (g < s->live || fresh) { kb_g[j] = (KbGroup){0}; } continue; }
      KbPart p = kb_part(g, &a); kbi on = p.n <= (float)n; kb4 x = kb_sel(on, p.x, kb_all(.1f)), sn = kb_sin4(x), cs = kb_cos4(x), t = sn / cs, ka = 4 * t * t;
      kb4 al = 2 + KB_LOSS(p, a) / (cs * cs) + ka * .5f, r = p.port * 0.63661977f / p.n * x / sn, z = r * ka, v = kb_all(0);
      if (!fresh && g < s->live) { /* old s and kappa from the stored coefficients */
        kb4 oc = 2 * kb_g[j].h, ok = 4 * kb_g[j].c2 / kb_g[j].c1; kbi was = oc != 0; /* 2 h = 2 r^2 kappa */
        kb4 or2 = oc / (2 * ok), sgn = p.sign, orr = sgn * __builtin_elementwise_sqrt(kb_sel(was, or2, kb_all(1))), oz = orr * ok;
        kbi keep = on & was; kb4 m = z / oz; v = kb_sel(keep, kb_vel(&kb_g[j]) * m, kb_all(0)); kb_g[j].q = kb_sel(keep, kb_g[j].q * m * __builtin_elementwise_sqrt(ok / ka), kb_all(0)); }
      else kb_g[j].q = kb_all(0);
      kb_g[j].c1 = kb_sel(on, 2 / al, kb_all(0)); kb_g[j].c2 = kb_sel(on, ka * .5f / al, kb_all(0)); kb_g[j].h = kb_sel(on, z * r, kb_all(0));
      kb_g[j].e = kb_g[j].c1 * v - kb_g[j].c2 * kb_g[j].q; sl += kb_g[j].h - kb_g[j].h * kb_g[j].c2; }
    s->n = n; s->live = g1; s->slope = s->mdt * .5f * kb_sum(sl); k->slope += s->slope;
    kb4 t = {0}; for (int g = 0; g < g1; ++g) t += kb_g[s->g0+g].q + kb_g[s->g0+g].e;
    R += s->mdt * .5f * kb_sum(t); }
  k->end = k->first + k->lanes + (kb_s[k->first + k->lanes].live > 0); kb_p.R[key] = R; }
/* Keep the number of free modes, and the part of it in strings that only resonate, within the limits by lowering one cutoff. */
static int kb_modes_at(double cs, double cf, int *resting) { int t = 0, u = 0; for (int i = 0; i < KB_KEYS; ++i) { KbKey *k = &kb_k[i]; if (!k->undamped && !k->struck && !k->fading) { t += 4 * k->lanes; continue; }
    if (!k->struck && kb.sympathetic <= 0) continue;
    int n = 0; for (int j = k->first; j < k->first + k->lanes; ++j) n += (kb_count(kb_s[j].f1, k->B, kb_cut(k, cs, cf)) + 3) & ~3;
    t += n; if (!k->struck || k->cut < KB_FULL) u += n;
    if (k->struck) { const KbString *s = &kb_s[k->first + k->lanes]; n = (kb_count(s->f1, k->B, kb_cut(k, cs, cf)) + 3) & ~3; t += n < 4 * s->cap ? n : 4 * s->cap; } } *resting = u; return t; }
static int kb_fits(double cs, double cf) { int u; return kb_full_quality || (kb_modes_at(cs, cf, &u) <= KB_MODE_LIMIT && u <= KB_FREE_LIMIT); }
static void kb_budget(void) { double cs = kb.fc, cf = kb.fc; int u, now = kb_modes_at(kb.cut_struck, kb.cut_free, &u);
  /* keep the present cutoffs while they fit and are not much lower than necessary */
  if ((kb_full_quality || (now <= KB_MODE_LIMIT && u <= KB_FREE_LIMIT)) && ((kb.cut_struck == kb.fc && kb.cut_free == kb.fc) || now > KB_MODE_LIMIT - 600 || (kb.cut_struck == kb.fc && u > KB_FREE_LIMIT - 400))) return;
  if (!kb_fits(cs, cf)) { double lo = 2000, hi = kb.fc; if (kb_modes_at(cs, lo, &u) <= KB_MODE_LIMIT) { for (int i = 0; i < 7; ++i) { double c = .5 * (lo + hi); if (kb_fits(cs, c)) lo = c; else hi = c; } cf = lo; }
    else { cf = lo; for (int i = 0; i < 6; ++i) { double c = .5 * (lo + hi); if (kb_modes_at(c, cf, &u) <= KB_MODE_LIMIT) lo = c; else hi = c; } cs = lo; } }
  if (cs != kb.cut_struck) for (int i = 0; i < KB_KEYS; ++i) if (kb_k[i].struck) kb_k[i].dirty = 1;
  if (cf != kb.cut_free) for (int i = 0; i < KB_KEYS; ++i) if (!kb_k[i].struck && (kb_k[i].undamped || kb_k[i].fading)) kb_k[i].dirty = 1;
  kb.cut_struck = cs; kb.cut_free = cf; }
static void kb_matrix(void) { /* P = (I + T S)^-1 with S the string-side impedance of the zones */
  double S[3][3] = {{0}}, L[3][3] = {{0}}, A[3][6]; kb.matrix_dirty = 0; /* L leaves contact keys to the solver */
  for (int i = 0; i < KB_KEYS; ++i) { KbKey *k = &kb_k[i]; double g = 2.0 * k->lift_m + .5 * k->lift_k, h = k->slot >= 0 ? -(double)kb_c[k->slot].Ry : k->slope; for (int a = 0; a < 3; ++a) for (int b = 0; b < 3; ++b) { S[a][b] += (g + h) * k->w[a] * k->w[b]; L[a][b] += (k->slot >= 0 ? g : g + h) * k->w[a] * k->w[b]; } }
  for (int a = 0; a < 3; ++a) for (int b = 0; b < 3; ++b) { A[a][b] = a == b; A[a][b+3] = a == b; for (int c = 0; c < 3; ++c) A[a][b] += kb.T[a][c] * S[c][b]; }
  for (int a = 0; a < 3; ++a) { double d = 1 / A[a][a]; for (int c = 0; c < 6; ++c) A[a][c] *= d; for (int r = 0; r < 3; ++r) if (r != a) { double g = A[r][a]; for (int c = 0; c < 6; ++c) A[r][c] -= g * A[a][c]; } }
  for (int a = 0; a < 3; ++a) for (int b = 0; b < 3; ++b) { kb.P[a][b] = (float)A[a][b+3]; kb.S[a][b] = (float)L[a][b]; } }
/* Semitones that cancel the board's pull on each key's coupled fundamental (in-phase unison). */
static void kb_tune(int i) {
  { KbKey *k = &kb_k[i]; double w = 2 * KB_PI * 440 * kb_exp(0.0577622650466621 * (i - 48 + kb_stretch(i + 21))), A[6][7] = {{0}}, Z[3][3] = {{0}}, Zr[3][3] = {{0}}, dec = k->decay; /* pole s = -dec + jw */
    if (w * .5 / KB_PI >= kb.fc) { k->tune = 0; return; }
    for (int n = 0; n < KB_KEYS; ++n) for (int a = 0; a < 3; ++a) for (int b = 0; b < 3; ++b) { double M = kb_k[n].lift_m / kb.fs, K = kb_k[n].lift_k * kb.fs / (w * w + dec * dec), ww = (double)kb_k[n].w[a] * kb_k[n].w[b]; Z[a][b] += w * (M - K) * ww; Zr[a][b] -= dec * (M + K) * ww; }
    /* free modes of the other, damped strings, and this key's own higher partials */
    for (int n = 0; n < KB_KEYS; ++n) { KbKey *o = &kb_k[n]; double re = 0, im = 0, B = kb_key_b(o), bend = kb_bend_of(o); int m = 21 + n; double sg = n == i ? 0 : kb_damper_rate(m), wd = kb_damper_width(m), l1 = kb_loss_square(m);
      for (int l = o->first; l < o->first + o->lanes; ++l) { double f1 = kb_f1(o, &kb_s[l]), ms = kb_s[l].mdt / kb.fs; int full = n == i || m > (int)kb6_string_damper_last_key ? 4 * kb_s[l].cap : 4; kb4 vp, vl; kb_voice(0, m, &vp, &vl); for (int q = n == i ? 2 : 1; q <= full; ++q) { double wq = 2 * KB_PI * f1 * q * __builtin_sqrt((1 + B * q * q) / (1 + B)) * (1 + bend * q * q * q / (q * q * q + 2744.)); if (wq > 2 * KB_PI * kb.fc) break; if (!((q - 1) % 4)) kb_voice(q - 1, m, &vp, &vl); double u = vl[(q - 1) % 4] * (kb6_string_loss_law[0] + l1 * wq * wq) + (sg > 0 ? kb6_string_damper_least[0] + sg * (1 - kb_cos(2 * KB_PI * q * kb6_string_damper_position) * kb_sin(KB_PI * q * wd) / (KB_PI * q * wd)) : 0), r = 2 / (q * KB_PI) * vp[(q - 1) % 4], nr = 2 * u - k->decay, ni = w, dr = wq * wq - w * w + k->decay * (k->decay - 2 * u), di = 2 * (u - k->decay) * w, /* evaluated at the decaying pole */ d = dr * dr + di * di, c = r * r * wq * wq * ms / d; re += c * (nr * dr + ni * di); im += c * (ni * dr - nr * di); } }
      for (int a = 0; a < 3; ++a) for (int b = 0; b < 3; ++b) { Zr[a][b] += re * o->w[a] * o->w[b]; Z[a][b] += im * o->w[a] * o->w[b]; } }
    /* (Yb^-1 + jZ) V = F is solved as (I + Yb jZ) V = Yb F, split into real and imaginary parts. */
    double Yr[3][3] = {{0}}, Yi[3][3] = {{0}};
    for (int j = 0; j < KB_BOARD; ++j) { double wj = 2 * KB_PI * kb6_board_frequency_hz[j] * (0.88 + 0.24 * kb.size), bw = wj / kb6_board_q[j], dr = wj * wj - w * w + dec * (dec - bw), di = w * (bw - 2 * dec), d = dr * dr + di * di; for (int a = 0; a < 3; ++a) for (int b = 0; b < 3; ++b) { double c = (double)kb.c[j][a] * kb.c[j][b] / d; Yr[a][b] += c * (w * di - dec * dr); Yi[a][b] += c * (w * dr + dec * di); } }
    for (int a = 0; a < 3; ++a) { for (int b = 0; b < 3; ++b) { double yr = 0, yi = 0; for (int c = 0; c < 3; ++c) { yr += Yr[a][c] * Zr[c][b] - Yi[a][c] * Z[c][b]; yi += Yr[a][c] * Z[c][b] + Yi[a][c] * Zr[c][b]; } A[a][b] = A[a+3][b+3] = (a == b) + yr; A[a][b+3] = -yi; A[a+3][b] = yi; A[a][6] += Yr[a][b] * k->w[b]; A[a+3][6] += Yi[a][b] * k->w[b]; } }
    for (int a = 0; a < 6; ++a) { int p = a; for (int r = a + 1; r < 6; ++r) if (kb_abs(A[r][a]) > kb_abs(A[p][a])) p = r; for (int c = 0; c < 7; ++c) { double t = A[a][c]; A[a][c] = A[p][c]; A[p][c] = t; } for (int r = 0; r < 6; ++r) if (r != a) { double g = A[r][a] / A[a][a]; for (int c = a; c < 7; ++c) A[r][c] -= g * A[a][c]; } }
    double yr = 0, yi = 0; for (int a = 0; a < 3; ++a) { yr += k->w[a] * A[a][6] / A[a][a]; yi += k->w[a] * A[a+3][6] / A[a+3][a+3]; }
    double p1 = kb_voice_port[i][0], u = kb_voice_loss[i][0] * (kb6_string_loss_law[0] + kb_loss_square(21 + i) * w * w), K = k->lift_k * kb.fs * p1 * p1, was = k->tune;
    k->tune = 8.656170245333781 * kb_log(1 + (2 * K * (w * yi + (dec - 2 * u) * yr) + dec * (2 * u - dec)) / (w * w));
    k->decay = u + K * (yr + (2 * u - dec) / w * yi); if (kb_abs(k->tune - was) > 1e-5) { k->dirty = 1; if (!kb.sweep) kb.sweep = 1; } } }
static double kb_lift_energy(void) { double e = 0; for (int a = 0; a < 3; ++a) for (int b = 0; b < 3; ++b) e += .5 * kb.Kz[a][b] * kb.xz[a] * kb.xz[b]; return e; }
static void kb_zones(void) { for (int z = 0; z < 3; ++z) { float a = 0, b = 0; for (int j = 0; j < KB_BOARD; ++j) { a += kb.c[j][z] * kb.bv[j]; b += kb.c[j][z] * kb.bq[j]; } kb.vz[z] = a; kb.xz[z] = b; } }
/* Commit the board size. Modal energies are kept; if the string lift energy rises, the board is scaled down. */
static void kb_board(double size) {
  double dt = 1 / kb.fs, before = kb_lift_energy(), modal = 0; kb.size = size;
  for (int a = 0; a < 3; ++a) for (int b = 0; b < 3; ++b) kb.T[a][b] = 0;
  for (int j = 0; j < KB_BOARD; ++j) { double f = kb6_board_frequency_hz[j] * (0.88 + 0.24 * size), w = 2 * KB_PI * f, sg = .5 * w / kb6_board_q[j], wd = __builtin_sqrt(w * w - sg * sg) * dt, r = kb_exp(-sg * dt), re = r * kb_cos(wd), im = r * kb_sin(wd);
    double den = (re + 1) * (re + 1) + im * im, sr = 2 * (re * re + im * im - 1) / den, si = 4 * im / den, k = sr * sr + si * si, al = 2 - 2 * sr + .5 * k;
    double ok = kb.c1[j] != 0 ? 2.0 * kb.c2[j] / kb.c1[j] : k; kb.bq[j] = (float)(kb.bq[j] * __builtin_sqrt(ok / k)); modal += .5 * (kb.bv[j] * kb.bv[j] + k * kb.bq[j] * kb.bq[j]);
    kb.c1[j] = (float)(2 / al); kb.c2[j] = (float)(k / al); kb.ia[j] = (float)(dt / al);
    for (int z = 0; z < 3; ++z) kb.c[j][z] = (float)kb6_board_zone_strength[j][z];
    kb.out[j][0] = (float)kb6_board_output[j][0]; kb.out[j][1] = (float)kb6_board_output[j][1];
    for (int z = 0; z < 3; ++z) kb.cz[z][j/4][j%4] = kb.c[j][z]; for (int z = 0; z < 2; ++z) kb.co[z][j/4][j%4] = kb.out[j][z];
    for (int a = 0; a < 3; ++a) for (int b = 0; b < 3; ++b) kb.T[a][b] += kb.ia[j] * kb.c[j][a] * kb.c[j][b]; }
  kb_zones(); double after = kb_lift_energy();
  if (after > before) { float g = (float)__builtin_sqrt((modal + before) / (modal + after)); for (int j = 0; j < KB_BOARD; ++j) { kb.bq[j] *= g; kb.bv[j] *= g; } kb_zones(); }
  kb.matrix_dirty = 1; if (kb.compensate) kb.tune_next = 0; }
static void kb_long_init(void) { for (int i = 0; i < KB_LONG; ++i) { int c = i / 3, d = c < 20 ? c + 1 : c; double t = (i % 3) / 3.; kb_l.low[i] = (float)(1 - kb_exp(-2 * KB_PI * kb6_longitudinal_frequency_hz[c][0] / kb.fs)); /* the slow part of the tension is not radiated */ for (int j = 0; j < 4; ++j) { double x = KB_PI * kb_exp((1 - t) * kb_log(kb6_longitudinal_frequency_hz[c][j]) + t * kb_log(kb6_longitudinal_frequency_hz[d][j])) / kb.fs; if (x > 1.4) x = 1.4; double g = kb_sin(x) / kb_cos(x), r = 1 / kb6_longitudinal_q;
 kb_l.g[i][j] = (float)g; kb_l.a[i][j] = (float)(1 / (1 + g * (g + r))); kb_l.h[i][j] = (float)(r * kb_exp(.1151292546497 * (kb6_longitudinal_gain_db[c][j] * (1 - t) + kb6_longitudinal_gain_db[d][j] * t))); } } }
/* Stretching by the transverse motion drives the string lengthwise. The drive is the square of the bridge force, which holds all sums
 * and differences of partials; four resonances of the longitudinal motion filter it. It only adds to the output and takes no energy. */
/* Force of a key on the bridge; the contact holds it while the hammer touches the string. */
static inline float kb_bridge(int i) { return kb_k[i].slot >= 0 ? kb_c[kb_k[i].slot].R0 : kb_p.R[i]; }
static inline float kb_long(void) { kb4 o = {0}; for (int i = 0; i < KB_LONG; ++i) if (kb_k[i].struck) { float R = kb_bridge(i), e = R * R; kb_l.dc[i] += kb_l.low[i] * (e - kb_l.dc[i]);
    kb4 v3 = e - kb_l.dc[i] - kb_l.s2[i], v1 = kb_l.a[i] * (kb_l.s1[i] + kb_l.g[i] * v3), v2 = kb_l.s2[i] + kb_l.g[i] * v1; kb_l.s1[i] = 2 * v1 - kb_l.s1[i]; kb_l.s2[i] = 2 * v2 - kb_l.s2[i]; o += kb_l.h[i] * v1; }
  return kb_sum(o); }
/* The knock of a blow: the hammer's deceleration, which stands for the reaction of action and key bed, rings many fast-fading
 * modes of case and plate. Like the longitudinal motion it only adds to the output and takes no energy from the strings. */
static void kb_case_init(void) { for (int j = 0; j < KB_CASE; ++j) { double w = 2 * KB_PI * kb6_case_frequency_hz[j] / kb.fs, r = kb_exp(-6.907755278982137 / (kb6_case_t60_s[j] * kb.fs)); kb_w.c[j/4][j&3] = (float)(r * kb_cos(w)); kb_w.s[j/4][j&3] = (float)(r * kb_sin(w)); kb_w.l[j/4][j&3] = (float)kb6_case_output[j][0]; kb_w.r[j/4][j&3] = (float)kb6_case_output[j][1]; } }
static inline void kb_case(float blow, float *L, float *R) { kb4 l = {0}, r = {0}; for (int j = 0; j < KB_CASE / 4; ++j) { kb4 a = kb_w.re[j], b = kb_w.im[j], x = kb_w.c[j] * a - kb_w.s[j] * b + blow; kb_w.im[j] = kb_w.s[j] * a + kb_w.c[j] * b; kb_w.re[j] = x; l += kb_w.l[j] * x; r += kb_w.r[j] * x; } *L += kb_sum(l); *R += kb_sum(r); }
/* The key meets its bed some milliseconds after the hammer has left the string: a few short, soft blows on the same case.
 * Below the treble the strings cover them. */
static struct { float amp, t; } kb_land[KB_SLOTS]; static int kb_landing, kb_landed;
static float kb_bed(void) { if (!kb_landed) return 0;
  float o = 0; kb_landed = 0;
  for (int i = 0; i < KB_SLOTS; ++i) if (kb_land[i].amp != 0) { float t = kb_land[i].t += 1000 / (float)kb.fs, w = (float)kb6_bed_half_width_ms;
    for (int p = 0; p < 4; ++p) { float u = (t - (float)kb6_bed_time_ms[p]) / w; if (u > -1 && u < 1) { float v = 1 - u * u; o += kb_land[i].amp * (float)kb6_bed_force[p] * v * v; } }
    if (t > (float)kb6_bed_time_ms[3] + w) kb_land[i].amp = 0; else kb_landed = 1; }
  return o; }
static void kb_silence(void) {
  for (int i = 0; i < KB_SLOTS; ++i) kb_land[i].amp = 0;
  kb_landed = 0;
  for (int j = 0; j < KB_CASE / 4; ++j) kb_w.re[j] = kb_w.im[j] = kb_all(0);
  for (int i = 0; i < KB_LONG; ++i) { kb_l.s1[i] = kb_l.s2[i] = kb_all(0); kb_l.dc[i] = 0; }
  for (int g = 0; g < KB_GROUPS; ++g) kb_g[g].q = kb_g[g].e = kb_all(0);
  for (int i = 0; i < KB_KEYS; ++i) kb_p.R[i] = 0;
  for (int j = 0; j < KB_BOARD; ++j) kb.bq[j] = kb.bv[j] = 0;
  for (int z = 0; z < 3; ++z) kb.vz[z] = kb.xz[z] = 0;
  kb.outL = kb.outR = 0; kb.awake = 0; }
static void kb_clear(void) {
  for (int i = 0; i < KB_KEYS; ++i) { kb_k[i].slot = -1; kb_k[i].struck = kb_k[i].fading = kb_k[i].ease = 0; kb_k[i].since = 0; kb_k[i].undamped = i + 21 > (int)kb6_string_damper_last_key; kb_k[i].dirty = 1; kb_k[i].cut = KB_FULL; kb_k[i].pitch = i + 21; kb.force[i] = 0; }
  for (int i = 0; i < KB_SLOTS; ++i) kb_c[i].on = 0;
  kb_silence(); kb.matrix_dirty = 1; }
static void kb_up_design(void);
static void kb_init(double host_rate, int compensate) { kb_voice_init();
  int g = 0, ns = 0; double r = host_rate; kb.factor_log2 = 0; kb.compensate = compensate; kb.tune_next = KB_TUNE_STEPS; while (r >= 88200 && kb.factor_log2 < KB_STAGES - 2) { r *= .5; ++kb.factor_log2; }
  kb.fs = r; kb.fc = .45 * r < 20000 ? .45 * r : 20000; kb.cut_struck = kb.cut_free = kb.fc; kb.damping = 0; kb.sympathetic = 1; kb.inharmonicity = KB_B_REFERENCE; kb.unison = 1; kb.faults = 0; kb.gain = 1; kb.order = 0; kb.sweep = 0; kb.clock = 0; kb.flush = kb.flush_key = 0; kb.outer_max = 0;
  for (int i = 0; i < KB_KEYS; ++i) kb_k[i].tune = kb_k[i].decay = 0;
  for (int a = 0; a < 3; ++a) for (int b = 0; b < 3; ++b) kb.Kz[a][b] = 0;
  for (int i = 0; i < KB_KEYS; ++i) { KbKey *k = &kb_k[i]; int m = i + 21; double x = i / 87.0; k->first = ns; k->lanes = m < 36 ? 1 : m < 48 ? 2 : 3; k->pitch = m; k->unison = kb.unison; k->inharmonicity = kb.inharmonicity; k->lift_k = k->lift_m = 0;
    k->w[0] = (float)(1 - kb_clamp(2 * x, 0, 1)); k->w[2] = (float)kb_clamp(2 * x - 1, 0, 1); k->w[1] = 1 - k->w[0] - k->w[2];
    double L = kb_table(kb6_string_length_key, kb6_string_length_m, 7, m, 1), Tn = kb_table(kb6_string_tension_key, kb6_string_tension_n, 6, m, 1), B = kb_key_b(k);
    for (int l = 0; l <= k->lanes; ++l) { KbString *s = &kb_s[ns++]; int side = l == k->lanes; s->detune = side ? kb_side_cents[i] : k->lanes < 2 ? 0 : kb6_string_unison_cents[kb_unison_row(m)][l]; double f1 = kb_f1(k, s), c = 2 * L * f1, mu = Tn * (1 + B) / (c * c), ms = mu * L / 2, u = 0; int n = kb_count(f1, B, kb.fc);
      for (int j = n; j > 0; --j) u += 1.0 / ((double)j * j);
      double M = mu * L / 3 - ms * 4 / (KB_PI * KB_PI) * u, e = KB_PI * kb.fc / kb.fs; if (M < 0) M = 0;
      s->Mres = M * e * kb_cos(e) / kb_sin(e); s->mdt = (float)(ms * kb.fs); s->g0 = g; s->cap = (int)(kb_count(f1 * .97, 0, kb.fc) + 3) / 4; if (side && s->cap > KB_SIDE_GROUPS) s->cap = KB_SIDE_GROUPS; if (g + s->cap > KB_GROUPS) s->cap = KB_GROUPS - g; g += s->cap; s->live = 0;
      if (!side) { k->lift_k += (float)(Tn / L / kb.fs); k->lift_m += (float)(s->Mres * kb.fs); } }
    for (int a = 0; a < 3; ++a) for (int b = 0; b < 3; ++b) { kb.Kz[a][b] += k->lift_k / (float)kb.fs * k->w[a] * k->w[b]; }
    for (int a = 0; a < 3; ++a) kb_p.w[a][i/4][i%4] = k->w[a]; kb_p.lift_k[i/4][i%4] = k->lift_k; kb_p.lift_m[i/4][i%4] = k->lift_m; }
  for (int j = 0; j < KB_BOARD; ++j) kb.c1[j] = 0;
  kb_long_init(); kb_case_init(); kb_clear(); kb_board(.72); for (int i = 0; i < KB_KEYS; ++i) kb_build(i, 1);
  while (kb.tune_next < KB_TUNE_STEPS) kb_tune(kb.tune_next++ % KB_KEYS);
  for (int i = 0; i < KB_KEYS; ++i) if (kb_k[i].dirty) kb_build(i, 1);
  kb_budget(); kb_matrix(); kb_up_design(); kb.sweep = 1; kb.ready = 1; }
/* Leave contact: return the key to scaled core-rate units, keeping every modal energy. */
static void kb_contact_end(KbContact *c) { KbKey *k = &kb_k[c->key]; int j = 0; float R = 0;
  for (int i = k->first; i <= k->first + k->lanes; ++i) { KbString *s = &kb_s[i]; kb4 t = {0};
    for (int g = s->g0; g < s->g0 + s->live; ++g, ++j) { kbi on = kb_g[g].c1 != 0; kb_g[g].q = kb_sel(on, kb_g[g].q / c->m[j].cq, kb_all(0)); kb_g[g].e = kb_g[g].c1 * kb_sel(on, kb_g[g].e / c->m[j].cv, kb_all(0)) - kb_g[g].c2 * kb_g[g].q; t += kb_g[g].q + kb_g[g].e; }
    R += s->mdt * .5f * kb_sum(t); }
  kb_p.R[c->key] = R; k->slot = -1; c->on = 0; kb.force[c->key] = 0; kb.matrix_dirty = 1; }
/* Advance the key by one core step (step = 1) and project its state onto the string velocity and force of the next one. */
static inline __attribute__((always_inline)) void kb_contact_modes(KbContact *c, float y, const int sub, const int step) { const KbKey *k = &kb_k[c->key]; kb4 s[KB_SUBMAX] = {{0}}, R = {0}; __typeof__(&c->m[0]) m = c->m;
  for (int i = k->first; i <= k->first + k->lanes; ++i) for (KbGroup *p = kb_g + kb_s[i].g0, *e = p + kb_s[i].live; p < e; ++p, ++m) { kb4 q = p->q, v = p->e;
    if (step) { kb4 a = m->t11 * q + m->t12 * v + m->yq * y, b = m->t21 * q + m->t22 * v + m->yv * y; for (int u = 0; u < sub; ++u) { a += m->u[u].fq * c->F[u]; b += m->u[u].fv * c->F[u]; } p->q = q = a; p->e = v = b; }
    R += m->rq * q + m->rv * v; for (int u = 0; u < sub; ++u) s[u] += m->u[u].ga * q + m->u[u].gb * v; }
  c->R0 = kb_sum(R); for (int u = 0; u < sub; ++u) c->S0[u] = kb_sum(s[u]); }
/* Enter contact: tabulate the key's response over one core step of `sub` substeps. */
static void kb_contact_begin(KbContact *c, int key, int sub, double mass, double K, double p, double loss, double velocity) {
  KbKey *k = &kb_k[key]; int j = 0; float is = 1.f / sub, h = (float)(1 / (kb.fs * sub)); c->key = key; c->sub = sub; c->on = 1; c->order = ++kb.order; c->hv = (float)velocity; c->hd = 0; c->hm = (float)mass; c->K = (float)K; c->p = (float)p; c->loss = (float)loss; c->h = h;
  kb4 Sy[KB_SUBMAX] = {{0}}, W[KB_SUBMAX] = {{0}}, Rf[KB_SUBMAX] = {{0}}, Ry = {0};
  for (int i = k->first; i <= k->first + k->lanes; ++i) { KbString *s = &kb_s[i]; KbLaw a = kb_law(k, s); int lane = i - k->first; static const double so[3] = {0, 1, -.82};
    double uni = kb_clamp((key - 8) / 43.0, 0, 1), xh = kb_table(kb6_hammer_strike_key, kb6_hammer_strike_position, 5, key + 21, 0) * (1 + (.0157 + .0464 * uni) * (a.side ? 0 : so[lane])); /* strings of one key are struck unevenly, which keeps the aftersound */ float sh = a.side ? kb_side_share[key] : k->lanes < 2 ? 1 : (float)kb6_string_unison_strike[kb_unison_row(key + 21)][lane] / k->lanes, m = s->mdt / (float)kb.fs;
    for (int g = 0; g < s->live; ++g, ++j) { int d = s->g0 + g; KbPart P = kb_part(g, &a); kbi on = P.n <= (float)s->n; kb4 xc = kb_sel(on, P.x, kb_all(.1f)), x = xc * is;
      double ph[4]; for (int l = 0; l < 4; ++l) { double t = (4 * g + l + 1) * xh; t -= 2 * __builtin_floor(.5 * t + .5); ph[l] = t; }
      kb4 th = {(float)ph[0], (float)ph[1], (float)ph[2], (float)ph[3]}; th = kb_sel(th > .5f, 1 - th, kb_sel(th < -.5f, -1 - th, th));
      kb4 sn = kb_sin4(x), cs = kb_cos4(x), t = sn / cs, ka = 4 * t * t, al = 2 + KB_LOSS(P, a) * is / (cs * cs) + ka * .5f, r = P.port * 0.63661977f / P.n * x / sn, phi = kb_sel(on, kb_sin4(th * 3.14159265f) / cs, kb_all(0)) * sh;
      kb4 snc = kb_sin4(xc), csc = kb_cos4(xc), tc = snc / csc, rc = P.port * 0.63661977f / P.n * xc / snc, sc = rc * 4 * tc * tc;
      c->m[j].cq = tc / t / (2 * sc); c->m[j].cv = 1 / sc; kb_g[d].e = kb_sel(on, kb_vel(&kb_g[d]) * c->m[j].cv, kb_all(0)); kb_g[d].q *= c->m[j].cq;
      kb4 qv = -ka / al, vv = 2 / al, by = ka * r * .5f / al, bf = phi * h / (m * al), R = kb_sel(on, m * ka * r / h, kb_all(0)) * is;
      kb4 x11 = kb_all(1), x12 = kb_all(0), x21 = kb_all(0), x22 = kb_all(1), rq = kb_all(0), rv = rq, Yq = rq, Yv = rq, Zq = rq, Zv = rq, rf = rq;
      for (int u = 0; u < sub; ++u) {
        kb4 ma = qv * x11 + vv * x21, mb = qv * x12 + vv * x22; c->m[j].u[u].ga = phi * ma; c->m[j].u[u].gb = phi * mb; rq += R * (x11 + .5f * ma); rv += R * (x12 + .5f * mb);
        x11 += ma; x12 += mb; x21 = 2 * ma - x21; x22 = 2 * mb - x22;
        kb4 my = qv * Yq + vv * Yv + by; Sy[u] += phi * my; Ry += R * (Yq + .5f * (my - r)); Yq += my - r; Yv = 2 * my - Yv;
        kb4 mf = qv * Zq + vv * Zv + (u ? kb_all(0) : bf); W[u] += phi * mf; rf += R * (Zq + .5f * mf); Zq += mf; Zv = 2 * mf - Zv; c->m[j].u[sub-1-u].fq = Zq; c->m[j].u[sub-1-u].fv = Zv; Rf[sub-1-u] += rf; }
      c->m[j].t11 = x11; c->m[j].t12 = x12; c->m[j].t21 = x21; c->m[j].t22 = x22; c->m[j].yq = Yq; c->m[j].yv = Yv; c->m[j].rq = rq; c->m[j].rv = rv; } }
  for (int u = 0; u < sub; ++u) { c->Sy[u] = kb_sum(Sy[u]); c->W[u] = kb_sum(W[u]); c->Rf[u] = kb_sum(Rf[u]); c->F[u] = 0; }
  c->Ry = kb_sum(Ry); c->groups = j; k->slot = (int)(c - kb_c); kb_p.R[key] = 0; kb.matrix_dirty = 1;
  kb_contact_modes(c, 0, sub, 0); }
/* Felt force: mean of K x^p over the step times the bounded loss factor. */
static inline float kb_felt(const KbContact *c, float d0, float r, float *slope) {
  float d1 = d0 + c->h * r, lf = 1 + c->loss * r, dl = c->loss, a = d1 > 0 ? d1 : 0; if (lf < 0) { lf = 0; dl = 0; } if (lf > 1.8f) { lf = 1.8f; dl = 0; }
  float mid = .5f * (d0 + a); kb4 x = {a > 1e-12f ? a : 1e-12f, mid > 1e-12f ? mid : 1e-12f, d0 > 1e-12f ? d0 : 1e-12f, 1}, f = kb_pow(x, c->p); float f1 = a > 1e-12f ? c->K * f[0] : 0, fm = c->K * f[1], f0 = d0 > 0 ? c->K * f[2] : 0, dd = d1 - d0, big = a > d0 ? a : d0, G, dG;
  if ((dd < 0 ? -dd : dd) < .1f * big && d1 > 0) { G = (f0 + 4 * fm + f1) * (1 / 6.f); dG = .5f * c->p * f1 / a; }
  else if (big <= 0) { G = 0; dG = 0; } else { float ip = 1 / (c->p + 1); G = (f1 * a - f0 * d0) * ip / dd; dG = (f1 - G) / dd; }
  *slope = c->h * dG * lf + G * dl; return G * lf; }
/* Solve every substep for bridge velocity y, starting from the previous force. The hammer state is kept for the commit. */
static float kb_contact_solve(KbContact *c, float y, int newton) {
  float hv = c->hv, d0 = c->hd, R = c->R0 + c->Ry * y; int on = 1; const float D = c->W[0] + c->h / (2 * c->hm);
  for (int u = 0; u < c->sub; ++u) { float F = 0, S = c->S0[u] + c->Sy[u] * y; for (int j = 0; j < u; ++j) S += c->F[j] * c->W[u-j];
    if (on) { float r0 = hv - S, dF, lo = 0, hi = 1e30f, r; F = c->F[u];
      for (int it = 0; it < newton; ++it) { float Fc = kb_felt(c, d0, r0 - D * F, &dF), g = F - Fc; if ((g < 0 ? -g : g) <= 3e-6f * (Fc > 1e-3f ? Fc : 1e-3f)) break; /* a few float steps */ if (g > 0) hi = F; else lo = F; float n = F - g / (1 + D * dF); F = n >= lo && n <= hi ? n : .5f * (lo + hi); }
      r = r0 - D * F; hv -= c->h * F / c->hm; d0 += c->h * r; if (d0 <= 0 && r <= 0) { on = 0; d0 = 0; } }
    c->F[u] = F; R += c->Rf[u] * F; }
  c->nhv = hv; c->nhd = d0; c->non = on;
  return R; }
static void kb_contact_commit(KbContact *c, float y) { float mean = 0;
  if (c->sub == 1) kb_contact_modes(c, y, 1, 1); else if (c->sub == 2) kb_contact_modes(c, y, 2, 1); else kb_contact_modes(c, y, 4, 1);
  for (int u = 0; u < c->sub; ++u) mean += c->F[u] / c->sub;
  c->hv = c->nhv; c->hd = c->nhd; if (!c->non) c->on = 2; kb.force[c->key] = mean; }
/* One step of a free key's strings at bridge velocity y; returns their force. */
static inline float kb_advance(const KbKey *k, float y) { kb4 R = {0};
  for (int l = k->first; l < k->end; ++l) { const KbString *s = &kb_s[l]; kb4 A = {0}, A1 = {0}; KbGroup *p = kb_g + s->g0, *end = p + s->live;
#define KB_STEP(o, A) { kb4 t = p[o].h * y, q = p[o].q, m = p[o].e + p[o].c2 * t; m += m; kb4 a = q + (m - (t + t)), e = p[o].c1 * m - p[o].e - p[o].c2 * (q + a); p[o].q = a; p[o].e = e; A += a + e; }
    for (; end - p >= 2; p += 2) { KB_STEP(0, A) KB_STEP(1, A1) }
    if (p < end) KB_STEP(0, A)
#undef KB_STEP
    R += (A + A1) * s->mdt; }
  return .5f * kb_sum(R); }
static void kb_strike(double pitch, double mps, double stiffness_scale) {
  int key = kb_midi_key(pitch), live = 0; KbKey *k = &kb_k[key]; if (k->slot >= 0) kb_contact_end(&kb_c[k->slot]);
  int slot = -1; for (int i = 0; i < KB_SLOTS; ++i) { if (!kb_c[i].on) { slot = i; break; } } if (slot < 0) { slot = 0; for (int i = 1; i < KB_SLOTS; ++i) if (kb_c[i].order < kb_c[slot].order) slot = i; kb_contact_end(&kb_c[slot]); }
  k->pitch = pitch; k->unison = kb.unison; k->inharmonicity = kb.inharmonicity; k->struck = 1; k->undamped = 1; k->fading = 0; k->cut = KB_FULL; kb_budget(); kb_build(key, 0); kb.awake = 1;
  for (int i = 0; i < KB_SLOTS; ++i) live += kb_c[i].on != 0;
  int m = key + 21, sub = live >= KB_SUBKEYS || m < 48 ? 1 : m < 72 ? 2 : 4; const double *x = kb6_hammer_key;
  double heft = kb_table(x, kb6_hammer_mass_kg, KB_HAMMERS, m, 1); if (heft < .0036) heft = .0036; /* the lightest hammers knock less */
  kb_c[slot].knock = (float)(mps > 0 ? kb_exp(.25 * kb_log(mps / 3.6)) / (heft * kb.fs) * (m > 102 ? kb_exp(-.23 * (m > 105 ? 3 : m - 102)) : 1) : 0); /* felt under the key makes hard blows knock more */
  if (mps > 0 && m > kb6_bed_silent_key) { kb_landing = (kb_landing + 1) % KB_SLOTS; kb_land[kb_landing].t = 0; kb_landed = 1;
    kb_land[kb_landing].amp = (float)(kb6_bed_gain * kb_clamp((m - kb6_bed_silent_key) / (kb6_bed_full_key - kb6_bed_silent_key), 0, 1) * kb_exp(kb6_bed_velocity_power * kb_log(mps / 3.6)) * 48000 / kb.fs); }
  kb_contact_begin(&kb_c[slot], key, sub, kb_table(x, kb6_hammer_mass_kg, KB_HAMMERS, m, 1), kb_table(x, kb6_hammer_stiffness, KB_HAMMERS, m, 1) * stiffness_scale, kb_table(x, kb6_hammer_exponent, KB_HAMMERS, m, 0), kb_table(x, kb6_hammer_loss, KB_HAMMERS, m, 0), mps); }
/* Damper and ownership state of one key; coefficients follow in the bounded sweep. A string that only resonated keeps
 * its modes until its damper has silenced them; dropping them at once would be heard as a click. */
static void kb_set_key(int key, int undamped, int struck) { KbKey *k = &kb_k[key]; if (key + 21 > (int)kb6_string_damper_last_key) undamped = 1; if (k->undamped == undamped && k->struck == struck) return; if (k->undamped != undamped) { k->ease = 0; k->since = kb.clock; } k->fading = !undamped && !struck && k->undamped; k->undamped = undamped; k->struck = struck; k->dirty = 1; kb.sweep = 2; }
/* True when a key's modes from group `first` up, and above the cutoff `cut`, are inaudible. Sideways motion counts
 * from its first group but may be 25 dB stronger: it ends at the level at which the vertical modes end. */
static int kb_silent(int key, int first, double cut) { const KbKey *k = &kb_k[key]; kb4 e = {0};
  for (int l = k->first; l < k->end; ++l) { const KbString *s = &kb_s[l]; int g0 = cut > 0 ? (kb_count(s->f1, k->B, cut) + 3) / 4 : 0; int side = l == k->first + k->lanes; if (g0 < first && !side) g0 = first; float w = side && !(cut > 0) ? .003f * s->mdt * s->mdt : s->mdt * s->mdt;
    for (int g = s->g0 + g0; g < s->g0 + s->live; ++g) { kbi on = kb_g[g].c1 != 0; kb4 v = kb_vel(&kb_g[g]); e += (kb_sel(on, v * v, kb_all(0)) + kb_g[g].q * kb_g[g].q * kb_g[g].c2) * w; } }
  return kb_sum(e) < 1e-10f; }
/* The modes a released key would lose: all of them without a damper, otherwise those above the resting group. */
static int kb_settled(int key) { return kb_silent(key, kb_k[key].undamped ? 0 : KB_REST_GROUPS, 0); }
/* A struck string whose high partials have died away continues like a resonating string. */
static void kb_trim(int key) { KbKey *k = &kb_k[key]; if (k->fading && !k->dirty && kb_silent(key, KB_REST_GROUPS, 0)) { k->fading = 0; k->dirty = 1; kb.sweep = 2; } if (k->struck && k->slot < 0 && !k->dirty && kb.cut_free < .8 * kb_cut(k, kb.cut_struck, 0) && kb_silent(key, 0, kb.cut_free)) { k->cut = kb.cut_free; k->dirty = 1; kb.sweep = 2; } }
static void kb_set_global(double damping, double sympathetic, double inharmonicity, double unison, double size) {
  if (size != kb.size) kb_board(size);
  if (damping == kb.damping && sympathetic == kb.sympathetic && inharmonicity == kb.inharmonicity && unison == kb.unison) return;
  if (kb.compensate && inharmonicity != kb.inharmonicity) kb.tune_next = 0;
  kb.damping = damping; kb.sympathetic = sympathetic; kb.inharmonicity = inharmonicity; kb.unison = unison; for (int i = 0; i < KB_KEYS; ++i) kb_k[i].dirty = 1; kb.sweep = 2; }
/* Remove states far below audibility before they become subnormal, one string per sample;
 * stop computing once the whole instrument is silent. */
static void kb_flush(int contacts) { KbString *s = &kb_s[kb.flush]; if (kb.flush_key < KB_KEYS - 1 && kb_k[kb.flush_key + 1].first <= kb.flush) ++kb.flush_key; int key = kb.flush_key; if (kb_k[key].first == kb.flush) kb_trim(key);
  if (kb_k[key].slot < 0) for (int g = s->g0; g < s->g0 + s->live; ++g) { kb4 a = kb_g[g].e, q = kb_g[g].q; kbi z = (a < 1e-18f) & (a > -1e-18f) & (q < 1e-15f) & (q > -1e-15f); kb_g[g].q = kb_sel(z, kb_all(0), q); kb_g[g].e = kb_sel(z, kb_all(0), a); }
  if (++kb.flush < KB_STRINGS) return;
  kb.flush = kb.flush_key = 0; if (contacts) return;
  for (int j = 0; j < KB_BOARD; ++j) if (kb.bv[j] > 1e-10f || kb.bv[j] < -1e-10f) return;
  for (int j = 0; j < KB_CASE; ++j) { float a = kb_w.re[j/4][j&3], b = kb_w.im[j/4][j&3]; if (a * a + b * b > 1e-14f) return; }
  for (int i = 0; i < KB_KEYS; ++i) if (kb_p.R[i] > 1e-7f || kb_p.R[i] < -1e-7f) return;
  kb_silence(); }
/* Interpolation from the core rate to 2^stages times it by cascaded half-band filters. */
static float kb_hb[4][52]; static const int kb_hb_taps[4] = {103, 63, 23, 15};
static struct { float x[KB_STAGES][2][64]; int pos[KB_STAGES], stages, count, read; float out[2][1 << KB_STAGES]; int quiet; } kb_up;
static void kb_up_reset(int stages) { for (int i = 0; i < KB_STAGES; ++i) { for (int j = 0; j < 64; ++j) kb_up.x[i][0][j] = kb_up.x[i][1][j] = 0; kb_up.pos[i] = 0; } kb_up.stages = stages; kb_up.count = kb_up.read = 0; kb_up.quiet = 1 << 30; }
static void kb_up_design(void) {
  for (int f = 0; f < 4; ++f) { int N = kb_hb_taps[f], c = N / 2; double sum = 0, w0 = 1, b = 7.857, q = 1; for (int i = 1; i < 40; ++i) { q *= b * b / 4 / (i * i); w0 += q; }
    for (int j = 0; j < N; j += 2) { double d = j - c, r = d / (c + 1), y = b * b / 4 * (1 - r * r), w = 1, u = 1; for (int i = 1; i < 40; ++i) { u *= y / (i * i); w += u; } double h = 2 * kb_sin(KB_PI * d / 2) / (KB_PI * d) * w / w0; kb_hb[f][j/2] = (float)h; sum += h; }
    for (int j = 0; j < (N + 1) / 2; ++j) kb_hb[f][j] /= (float)sum; } }
static void kb_up_push(float l, float r) {
  int n = 1; kb_up.out[0][0] = l; kb_up.out[1][0] = r; if (l != 0 || r != 0) kb_up.quiet = 0; else if (kb_up.quiet < 1 << 30) ++kb_up.quiet;
  if (kb_up.quiet > 128) { for (int i = 0; i < 1 << kb_up.stages; ++i) kb_up.out[0][i] = kb_up.out[1][i] = 0; }
  else for (int s = 0; s < kb_up.stages; ++s) { int f = s ? (s + 1 < 3 ? s + 1 : 3) : kb.fs < 46000 ? 0 : 1, taps = (kb_hb_taps[f] + 1) / 2;
    for (int i = n - 1; i >= 0; --i) kb_up.out[0][i + n] = kb_up.out[0][i], kb_up.out[1][i + n] = kb_up.out[1][i];
    for (int i = 0; i < n; ++i) { int p = kb_up.pos[s] = (kb_up.pos[s] + 1) & 63; for (int c = 0; c < 2; ++c) { float *x = kb_up.x[s][c], y = 0; x[p] = kb_up.out[c][i + n]; for (int j = 0; j < taps; ++j) y += kb_hb[f][j] * x[(p - j) & 63]; kb_up.out[c][2*i] = y; kb_up.out[c][2*i+1] = x[(p - taps / 2 + 1) & 63]; } }
    n *= 2; }
  kb_up.count = 1 << kb_up.stages; kb_up.read = 0; }
/* A felt takes much from a large motion and little from a small one. That is approximated by the time since it fell: it
 * brakes hard, then lets the remainder fade slowly, and grips fully again once the string is at rest. */
static void kb_ease(int key) { KbKey *k = &kb_k[key]; if (k->undamped || !k->since) return;
  double t = (kb.clock - k->since) / kb.fs; int e = t > 4 ? 0 : (t > kb6_string_damper_ease_s[0]) + (t > kb6_string_damper_ease_s[1]);
  if (t > 4) k->since = 0;
  if (e != k->ease) { k->ease = e; k->dirty = 1; kb.sweep = 2; } }
/* One core-rate sample. Returns 0 after clearing a nonfinite state. */
static int kb_tick(void) {
  /* Background work is spread out: one key's tuning per 16 samples, one key's coefficients per 2 samples. */
  ++kb.clock;
  if (kb.tune_next < KB_TUNE_STEPS && !(kb.clock & 15)) kb_tune(kb.tune_next++ % KB_KEYS);
  if (!(kb.clock & 7)) kb_ease((kb.clock >> 3) % KB_KEYS);
  if (kb.sweep == 2) { kb_budget(); kb.sweep = 1; }
  if (kb.sweep && (kb.clock & 1)) { int i = 0; while (i < KB_KEYS && !(kb_k[i].dirty && kb_k[i].slot < 0)) ++i; if (i < KB_KEYS) kb_build(i, 0); else { int left = 0; for (i = 0; i < KB_KEYS; ++i) left |= kb_k[i].dirty; if (!left) { kb_budget(); left = 0; for (i = 0; i < KB_KEYS; ++i) left |= kb_k[i].dirty; if (!left) kb.sweep = 0; } } }
  if (!kb.awake) { kb.outL = kb.outR = 0; return 1; }
  if (kb.matrix_dirty) kb_matrix();
  float fr[3], Vf[3], V[3], f[3]; kb4 bm[KB_BOARD/4], X[3] = {{0}}, Y[3] = {{0}}, *bq = KB_V(kb.bq), *bv = KB_V(kb.bv); KbContact *hot[KB_SLOTS]; int nh = 0;
  for (int i = 0; i < KB_SLOTS; ++i) if (kb_c[i].on) hot[nh++] = &kb_c[i];
  for (int i = 0; i < KB_KEYS / 4; ++i) { const kb4 w0 = kb_p.w[0][i], w1 = kb_p.w[1][i], w2 = kb_p.w[2][i];
    kb4 R = KB_V(kb_p.R)[i] - kb_p.lift_k[i] * (w0 * kb.xz[0] + w1 * kb.xz[1] + w2 * kb.xz[2]) + 2 * kb_p.lift_m[i] * (w0 * kb.vz[0] + w1 * kb.vz[1] + w2 * kb.vz[2]); X[0] += w0 * R; X[1] += w1 * R; X[2] += w2 * R; }
  for (int j = 0; j < KB_BOARD / 4; ++j) { bm[j] = KB_V(kb.c1)[j] * bv[j] - KB_V(kb.c2)[j] * bq[j]; for (int z = 0; z < 3; ++z) Y[z] += kb.cz[z][j] * bm[j]; }
  for (int a = 0; a < 3; ++a) { fr[a] = kb_sum(X[a]); Vf[a] = kb_sum(Y[a]); }
  /* resting strings respond linearly: f(V) = fr - S V, contacts add their own force */
  float base[3], b[3]; for (int a = 0; a < 3; ++a) { f[a] = fr[a]; V[a] = kb.vz[a]; }
  int it = 0, last = nh ? 6 : 1;
  for (;; ++it) { for (int a = 0; a < 3; ++a) base[a] = fr[a] - kb_dot(kb.S[a], V);
    for (int n = 0; n < nh; ++n) { KbKey *k = &kb_k[hot[n]->key]; float R = kb_contact_solve(hot[n], kb_dot(k->w, V), it ? 6 : 20); for (int a = 0; a < 3; ++a) base[a] += k->w[a] * R; }
    float err = 0; for (int a = 0; a < 3; ++a) { b[a] = Vf[a] + kb_dot(kb.T[a], base) - V[a]; float q = b[a] < 0 ? -b[a] : b[a]; if (q > err) err = q; }
    if (it >= last || (it && err < 1e-7f)) break;
    for (int a = 0; a < 3; ++a) V[a] += kb_dot(kb.P[a], b); }
  if (it > kb.outer_max) kb.outer_max = it;
  for (int a = 0; a < 3; ++a) f[a] = base[a];
  for (int n = 0; n < nh; ++n) kb_contact_commit(hot[n], kb_dot(kb_k[hot[n]->key].w, V)); /* already solved for this V */
  for (int i = 0; i < KB_KEYS / 4; ++i) KB_V(kb_p.y)[i] = kb_p.w[0][i] * V[0] + kb_p.w[1][i] * V[1] + kb_p.w[2][i] * V[2];
  for (int i = 0; i < KB_KEYS; ++i) if (kb_k[i].slot < 0) kb_p.R[i] = kb_advance(&kb_k[i], kb_p.y[i]);
  float L, Rr, vz[3], xz[3]; kb4 oL = {0}, oR = {0}, sv[3] = {{0}}, sx[3] = {{0}};
  for (int j = 0; j < KB_BOARD / 4; ++j) { kb4 m = bm[j] + KB_V(kb.ia)[j] * (kb.cz[0][j] * f[0] + kb.cz[1][j] * f[1] + kb.cz[2][j] * f[2]), q = bq[j] + m, v = 2 * m - bv[j]; bq[j] = q; bv[j] = v; oL += kb.co[0][j] * v; oR += kb.co[1][j] * v; for (int z = 0; z < 3; ++z) { sv[z] += kb.cz[z][j] * v; sx[z] += kb.cz[z][j] * q; } }
  L = kb_sum(oL); Rr = kb_sum(oR); for (int z = 0; z < 3; ++z) { vz[z] = kb_sum(sv[z]); xz[z] = kb_sum(sx[z]); }
  for (int z = 0; z < 3; ++z) { kb.vz[z] = vz[z]; kb.xz[z] = xz[z]; }
  float blow = 0; for (int n = 0; n < nh; ++n) blow += kb.force[hot[n]->key] * hot[n]->knock;
  for (int n = 0; n < nh; ++n) if (hot[n]->on == 2) kb_contact_end(hot[n]);
  { float o = kb_long(); L += o * (float)kb6_longitudinal_pan[0]; Rr += o * (float)kb6_longitudinal_pan[1]; }
  kb_case(blow + kb_bed(), &L, &Rr);
  kb.outL = L; kb.outR = Rr;
  if (!(L > -1e6f && L < 1e6f && Rr > -1e6f && Rr < 1e6f)) { kb_clear(); kb.sweep = 2; ++kb.faults; return 0; }
  kb_flush(nh);
  return 1; }
#endif
