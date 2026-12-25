/* Issue #7 v3 final design candidate: key-owned modal string bank.
 * Diagnostic reference model (double precision). Not production code.
 * All physical values are provisional SI engineering values, not measurements
 * of the calibration instrument. */
#ifndef ISSUE7_V3_KEYBANK_MODEL_H
#define ISSUE7_V3_KEYBANK_MODEL_H
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#define PI 3.14159265358979323846
#define KEYS 88
#define NBOARD 24
#define NMAX 760
#define REST_MODES 4            /* one SIMD group */
#define MAXS 310                /* 222 strings, and one record per key for their sideways motion */
#define SIDE 16                 /* sideways partials */

static double clampd(double x, double a, double b) { return x < a ? a : x > b ? b : x; }
static double midi_hz(double p) { return 440.0 * exp2((p - 69.0) / 12.0); }
static const double stretch_key[18] = {21, 24, 27, 30, 33, 36, 39, 42, 48, 60, 72, 78, 84, 90, 96, 102, 105, 108}, stretch_cents[18] = {-24, -21, -16, -12, -9, -8, -6, -4, 0, 0, 3, 5, 8, 13, 21, 28, 37, 46};
static double stretch(int m);
static double table(const double *x, const double *y, int n, double v, int logy) {
    if (v <= x[0]) return y[0];
    for (int i = 1; i < n; ++i) if (v <= x[i]) {
        double t = (v - x[i-1]) / (x[i] - x[i-1]);
        return logy ? exp(log(y[i-1]) + t * (log(y[i]) - log(y[i-1]))) : y[i-1] + t * (y[i] - y[i-1]);
    }
    return y[n-1];
}
/* Speaking length (m) and tension (N). */
static double key_length(double m) {
    static const double x[] = {21, 40, 52, 60, 73, 91, 108}, y[] = {1.95, 1.35, 0.95, 0.62, 0.326, 0.124, 0.052};
    return table(x, y, 7, m, 1);
}
static double key_tension(double m) {
    static const double x[] = {21, 40, 52, 60, 73, 108}, y[] = {1500, 900, 780, 720, 684, 650};
    return table(x, y, 6, m, 1);
}
/* Replaceable physical data. Defaults are the provisional values; a fitted file replaces them. */
#define HKNOTS 10
typedef struct { double b[4], loss[2], hK[HKNOTS], hP[HKNOTS], bf[NBOARD], bq[NBOARD], bc[NBOARD][3], out[NBOARD][2], vp[30][42], vl[30][42], bend[30], side[30][SIDE + 3]; /* vp, vl: dB; bend: cents; side: signed port of each partial, hammer share, loss dB, cents */
#ifdef KEYBANK_FIT_PROFILE /* extra unknowns of issue7-v3-keybank-fit-sustain.c */
#define SKNOTS 5
    double hm[HKNOTS], hl[HKNOTS], sx[SKNOTS], ls[2], hv[4];
#endif
    int ready; } Profile;
static const double hammer_key[HKNOTS] = {21, 30, 39, 48, 57, 66, 75, 84, 96, 108}, hammer_mass[HKNOTS] = {0.00944471, 0.00675954, 0.00673525, 0.00640229, 0.00588058, 0.00588058, 0.00353586, 0.00311135, 0.00311135, 0.00221147}, hammer_loss[HKNOTS] = {0.639, 1.0345, 0.9052, 0.9918, 0.7842, 0.9471, 0.5597, 0.4088, 0.2542, 0.2836};
static const double strike_key[5] = {21, 60, 72, 90, 108}, strike_position[5] = {0.11948, 0.11983, 0.1077, 0.075468, 0.078909}; /* hammer contact as a share of the string length */
static Profile g_prof = {.b = {9.256e-2, -13.64, -8.465e-2, -5.82}, .loss = {0.35, 4.5e-9},
    .hK = {2e8, 4e8, 4.5e9, 3.67e10, 3e11, 1e12}, .hP = {2.2, 2.3, 2.5, 2.7, 2.9, 3.0}};
/* Two-asymptote inharmonicity law. */
static double key_b(double m) { return exp(g_prof.b[0] * m + g_prof.b[1]) + exp(g_prof.b[2] * m + g_prof.b[3]); }
/* Deviation of a wound string from the stiffness law, as a frequency factor. */
static double bend(int m, int n, double B) { int i = m - 21, a = i / 3, b = a < 29 ? a + 1 : a; double t = (i % 3) / 3.0, c = (double)n * n * n; return B > 0 ? 1 + 5.7762265e-4 * (g_prof.bend[a] * (1 - t) + g_prof.bend[b] * t) * c / (c + 2744) : 1; }
static int key_lanes(int m) { return m < 36 ? 1 : m < 48 ? 2 : 3; }
/* Unison strings: small constant mistuning, and unevenly struck so that a triple keeps an aftersound without deep beats. */
/* mistuning and strike of the strings of one key, fitted at MIDI 36, 39, ... 93 */
static const double unison_cents[25][3] = {{-0.446, 0.116, 0}, {0.007, -0.008, 0}, {-0.096, 0.175, 0}, {-0.445, 0.131, 0}, {-0.445, 0.131, 0}, {0.027, 0.717, -0.337}, {0.196, -0.42, -0.043}, {-0.205, 0.012, 0.109}, {-0.208, -0.429, 0.239}, {0.333, -0.114, 0.006}, {0.027, -0.334, 0.817}, {0.32, -0.066, -0.043}, {0.076, -0.501, 0.117}, {-0.253, 0.155, -0.058}, {-0.008, -0.287, 0.447}, {0.417, 0.002, -0.145}, {0.15, 0.021, -0.333}, {-0.298, 0.107, -0.001}, {0.491, 0.428, -0.4}, {0.131, -0.236, -0.252}, {0.131, -0.236, -0.252}, {0.131, -0.236, -0.252}, {0.163, -0.32, -0.298}, {0.229, -0.104, -0.487}, {-0.018, -0.275, 0.168}},
    unison_strike[25][3] = {{0.41, 1.59, 0}, {1.08, 0.92, 0}, {1.29, 0.71, 0}, {0.45, 1.55, 0}, {0.45, 1.55, 0}, {1.72, 0.36, 0.91}, {1.51, 0.62, 0.87}, {0.74, 0.97, 1.28}, {0.58, 0.69, 1.74}, {0.51, 1.53, 0.97}, {1.41, 1.16, 0.43}, {0.44, 1.24, 1.32}, {1.12, 0.5, 1.39}, {0.87, 1.61, 0.53}, {1.69, 0.78, 0.53}, {0.53, 0.93, 1.54}, {1.12, 1.29, 0.59}, {0.54, 1.51, 0.95}, {0.56, 0.85, 1.59}, {1.95, 0.49, 0.56}, {1.95, 0.49, 0.56}, {1.95, 0.49, 0.56}, {1.96, 0.37, 0.68}, {1.82, 0.41, 0.77}, {0.93, 0.75, 1.33}};
static int unison_row(int m) { int r = (m - 35) / 3; if (m >= 45 && m < 48) r = 3; return r < 0 ? 0 : r > 24 ? 24 : r; }
static double key_share(int m, int lanes, int l) { return lanes < 2 ? 1.0 : unison_strike[unison_row(m)][l] / lanes; }
/* Board modes that the 24 modelled ones leave out: coupling strength and loss of each partial, measured at every third
 * key (partials 1-32, then third-octave bands), and pseudo-random values inside the bands and for the coupling sign. */
#define SCATTER_LOSS 0.8
static int voice_column(int n) { static const int top[9] = {41, 51, 64, 81, 102, 128, 162, 204, 256}; int c = 0; if (n <= 32) return n - 1; while (c < 9 && n >= top[c]) ++c; return 32 + c; }
static double voice(double y[30][42], double scale, int m, int n) { int i = m - 21, a = i / 3, b = a < 29 ? a + 1 : a, c = voice_column(n); double t = (i % 3) / 3.0; return pow(10, (y[a][c] * (1 - t) + y[b][c] * t) / scale); }
/* Sideways motion between the measured keys: ports by logarithm with the sign of the nearer key, the rest linear. */
static double side(int m, int c) { int i = m - 21, a = i / 3, b = a < 29 ? a + 1 : a; double t = (i % 3) / 3.0, x = g_prof.side[a][c], y = g_prof.side[b][c]; if (c >= SIDE) return x * (1 - t) + y * t; return copysign(x && y ? pow(fabs(x), 1 - t) * pow(fabs(y), t) : 0, t < .5 ? x : y); }
static double scatter(int m, int n) { return n <= 32 ? 0 : ((unsigned)n * ((unsigned)n * 24571u + (unsigned)(m + 1) * 40503u) & 65535u) / 32768.0 - 1; }
static double scatter_port(int m, int n) { return voice(g_prof.vp, 20, m, n) * (1 + (0.3 + 0.65 * clampd((54 - m) / 18.0, 0, 1)) * scatter(m, n)); }
static double port_sign(int m, int n) { return ((n & 1) ? 1 : -1) * (n > 1 && m <= 101 && ((unsigned)n * ((unsigned)n * 9001u + (unsigned)(m + 1) * 21001u) & 32768u) ? -1 : 1); }
static void key_zone(int m, double w[3]) {
    double k = (m - 21) / 87.0;
    w[0] = 1 - clampd(k / 0.5, 0, 1); w[2] = clampd((k - 0.5) / 0.5, 0, 1); w[1] = 1 - w[0] - w[2];
}
/* The shortest strings have their own fitted share of the frequency-squared loss. */
static double sigma_string(int midi, int n, double f, double damp) {
    static const double key[] = {96, 102}, share[] = {1, 1.6};
    double w = 2 * PI * f;
    return voice(g_prof.vl, 10, midi, n) * (1 + SCATTER_LOSS * scatter(midi, n)) * (g_prof.loss[0] + g_prof.loss[1] * table(key, share, 2, midi, 1) * w * w) * (1 + 4 * damp);
}
static double g_damper[7] = {0.667, 2.333, 1.417, 0.015, 0.012, 0.009, 0.127}; /* mean T60 and felt width at MIDI 21, 60, 88; position */
static double damper_table(const double *y, int m) { double t = m < 60 ? (m - 21) / 39.0 : (m - 60) / 28.0; const double *a = m < 60 ? y : y + 1; if (t < 0) t = 0; return exp(log(a[0]) + t * log(a[1] / a[0])); }
/* Felt of finite width: a partial with a node under it is hardly damped. */
#define DAMPER_LEAST 18.0 /* 1/s, no partial escapes the felt entirely */
static double stretch(int m) { return table(stretch_key, stretch_cents, 18, m, 0) / 100; }
static double sigma_damper(int m, int n, double L) { if (m >= 89) return 0; double w = damper_table(g_damper + 3, m) / L;
    return DAMPER_LEAST + 6.907755 / damper_table(g_damper, m) * (1 - cos(2 * PI * n * g_damper[6]) * sin(PI * n * w) / (PI * n * w)); }

/* Exact damped pole -> passive midpoint K/m, D/m. */
static void pole_map(double f, double sigma, double fs, double *k, double *d) {
    double w = 2 * PI * f, wd = sqrt(fmax(w * w - sigma * sigma, 0)), r = exp(-sigma / fs);
    double re = r * cos(wd / fs), im = r * sin(wd / fs);
    double den = (re + 1) * (re + 1) + im * im;
    double sr = 2 * fs * (re * re + im * im - 1) / den, si = 2 * fs * (2 * im) / den;
    *k = sr * sr + si * si; *d = -2 * sr;
}
typedef struct {
    int key, lane, pol, n, active, sub, damper; /* active: all n modes released; sub: local substeps */
    double f1, B, mu, L, T, m, xh, w[3], share, damp;
    double Mres, KL;          /* omitted-mode inertia, static lift stiffness T/L */
    /* q: modal displacement relative to the bridge lift; v: absolute modal velocity p/m. */
    double q[NMAX], v[NMAX], e[NMAX], f[NMAX], a[NMAX], k[NMAX], d[NMAX], r[NMAX], phi[NMAX];
    double q0[NMAX], v0[NMAX], slope;
} String;
typedef struct { double f, k, d, a, c[3], q, v, vm; } BMode;
typedef struct { int on, key; double x, v, m, K, p, loss, d0, F; } Hammer;
typedef struct {
    double fs, dt, fc; int ns; String *s; BMode b[NBOARD]; Hammer h[32];
    double loss_total, work_total, tol; int max_iter, max_outer; double max_res;
} Piano;

static const double YC = 5.0e-4; /* provisional mean bridge mobility, s/kg */
static void profile_defaults(void) {
    double f[NBOARD];
    if (g_prof.ready) return;
    g_prof.ready = 1;
    for (int j = 0; j < NBOARD; ++j)
        f[j] = j < 16 ? 55 + 50 * j + 15 * sin(2.399963 * j) : 1000 * pow(16.0, (j - 16) / 7.0);
    for (int j = 0; j < NBOARD; ++j) {
        double df = j == 0 ? f[1] - f[0] : j == NBOARD - 1 ? (f[j] - f[j-1]) : 0.5 * (f[j+1] - f[j-1]);
        double q = j < 16 ? 20.0 : 2.0, sh[3], nn = 0;
        for (int z = 0; z < 3; ++z) { sh[z] = cos((z + 0.5) * PI * (j % 3) / 3.0 + 0.35 * j) + 0.25; nn += sh[z] * sh[z] / 3; }
        g_prof.bf[j] = f[j]; g_prof.bq[j] = q;
        for (int z = 0; z < 3; ++z) g_prof.bc[j][z] = sh[z] / sqrt(nn) * sqrt(4 * YC * df);
        g_prof.out[j][0] = 1.2 * g_prof.bc[j][0] + g_prof.bc[j][1] + 0.6 * g_prof.bc[j][2];
        g_prof.out[j][1] = 0.6 * g_prof.bc[j][0] - 0.9 * g_prof.bc[j][1] + 1.2 * g_prof.bc[j][2];
    }
}
/* Text profile: named rows of numbers, as written by profile_save. */
__attribute__((unused)) static int profile_load(const char *path) {
    FILE *f = fopen(path, "r"); char k[32]; int j, ok = 1, rows = 0; if (!f) return 0;
    while (ok && fscanf(f, "%31s", k) == 1) { double *d = 0; int n = 0; ++rows;
        if (!strcmp(k, "b")) { d = g_prof.b; n = 4; } else if (!strcmp(k, "loss")) { d = g_prof.loss; n = 2; }
        else if (!strcmp(k, "hammer_K")) { d = g_prof.hK; n = HKNOTS; } else if (!strcmp(k, "hammer_p")) { d = g_prof.hP; n = HKNOTS; }
        else if (!strcmp(k, "mode")) { ok = fscanf(f, "%d", &j) == 1 && j >= 0 && j < NBOARD;
            if (ok) ok = fscanf(f, "%lf %lf %lf %lf %lf %lf %lf", &g_prof.bf[j], &g_prof.bq[j], &g_prof.bc[j][0], &g_prof.bc[j][1], &g_prof.bc[j][2], &g_prof.out[j][0], &g_prof.out[j][1]) == 7; }
        else if (!strcmp(k, "side")) { ok = fscanf(f, "%d", &j) == 1 && j >= 0 && j < 30; if (ok) d = g_prof.side[j]; n = SIDE + 3; --rows; }
        else if (!strcmp(k, "bend")) { d = g_prof.bend; n = 30; --rows; }
        else if (!strcmp(k, "port") || !strcmp(k, "ploss")) { ok = fscanf(f, "%d", &j) == 1 && j >= 0 && j < 30; if (ok) d = k[1] == 'o' ? g_prof.vp[j] : g_prof.vl[j]; n = 42; --rows; }
        else ok = 0;
        for (int i = 0; ok && i < n; ++i) ok = fscanf(f, "%lf", d + i) == 1; }
    fclose(f); g_prof.ready = ok; return ok && rows == 4 + NBOARD;
}
static void board_init(Piano *p, double size) {
    profile_defaults();
    for (int j = 0; j < NBOARD; ++j) { BMode *b = &p->b[j];
        b->f = g_prof.bf[j] * size;
        pole_map(b->f, PI * b->f / g_prof.bq[j], p->fs, &b->k, &b->d);
        for (int z = 0; z < 3; ++z) b->c[z] = g_prof.bc[j][z];
        b->a = 2 / p->dt + b->d + p->dt * b->k / 2; }
}
static int string_modes(const String *s) { if (s->pol) return s->active ? s->n : 0; return s->active ? s->n : (s->n < REST_MODES ? s->n : REST_MODES); }
/* Coefficients at rate sub*fs. Switching sub maps q so every modal energy is unchanged. */
static void string_coeffs(Piano *p, String *s, double damp, int damper, int sub) {
    double fs = p->fs * sub, dt = 1 / fs; int live = string_modes(s);
    s->slope = 0; s->damp = damp; s->damper = damper;
    for (int i = 0; i < s->n; ++i) {
        double km, dm, x = PI * s->f[i] / fs, ko = s->k[i];
        pole_map(s->f[i], sigma_string(s->key + 21, i + 1, s->f[i], damp) * (s->pol ? pow(10, side(s->key + 21, SIDE + 1) / 10) : 1), fs, &km, &dm);
        if (damper) dm += 2 * sigma_damper(s->key + 21, i + 1, s->L) / (cos(x) * cos(x)); /* K fixed, D >= 0 */
        s->k[i] = s->m * km; s->d[i] = s->m * dm; s->a[i] = 2 * s->m / dt + s->d[i] + dt * s->k[i] / 2;
        if (ko > 0 && s->sub != sub) s->q[i] *= sqrt(ko / s->k[i]);
        int n = i + 1;                                   /* both ports are residue matched */
        s->phi[i] = sin(n * PI * s->xh) / cos(x);
        s->r[i] = 2 * port_sign(s->key + 21, n) / (n * PI) * x / sin(x) * scatter_port(s->key + 21, n) * (s->pol ? side(s->key + 21, i) : 1);
        if (i < live) s->slope += s->r[i] * s->r[i] * s->k[i] * dt / 2 * (1 - s->k[i] * dt / 2 / s->a[i]);
    }
    s->sub = sub;
}
static int g_pols = 2; /* 1 leaves out the sideways motion */
/* bmode: 0 => B=0, 1 => nominal law, 2 => legal maximum snapshot (1/0.06597). */
static void piano_init(Piano *p, double fs, int bmode, int lo, int hi, int lanes_max) {
    static const double soff[3] = {0, 1, -0.82};
    memset(p, 0, sizeof *p);
    p->tol = 1e-13; p->fs = fs; p->dt = 1 / fs; p->fc = fmin(20000.0, 0.45 * fs);
    p->s = calloc(MAXS, sizeof(String));
    for (int m = lo; m <= hi; ++m) for (int nk = key_lanes(m) < lanes_max ? key_lanes(m) : lanes_max, l = 0; l < nk + g_pols - 1; ++l) { int pol = l == nk;
        String *s = &p->s[p->ns++]; double uni = clampd((m - 29) / 43.0, 0, 1);
        s->key = m - 21; s->lane = l; s->pol = pol; s->L = key_length(m); s->T = key_tension(m);
        s->f1 = midi_hz(m + stretch(m) + (pol ? side(m, SIDE + 2) : key_lanes(m) < 2 || lanes_max < 2 ? 0 : unison_cents[unison_row(m)][l]) / 100);
        s->B = bmode == 0 ? 0 : key_b(m) * (bmode == 2 ? 1 / 0.06597007256584347 : 1);
        s->xh = table(strike_key, strike_position, 5, m, 0) * (1 + (0.0157 + 0.0464 * uni) * (pol ? 0 : soff[l]));
        double c = 2 * s->L * s->f1 / sqrt(1 + s->B);
        s->mu = s->T / (c * c); s->m = s->mu * s->L / 2; s->KL = s->T / s->L;
        s->share = pol ? side(m, SIDE) : key_share(m, nk, l);
        key_zone(m, s->w);
        for (int n = 1; ; ++n) {
            double f = n * s->f1 * sqrt((1 + s->B * n * n) / (1 + s->B)) * bend(s->key + 21, n, s->B);
            if (!(f < p->fc) || (pol && n > SIDE)) break;
            if (s->n >= NMAX) { fprintf(stderr, "NMAX\n"); exit(2); }
            s->f[s->n++] = f;
        }
        s->Mres = s->mu * s->L / 3;
        for (int n = 1; n <= s->n; ++n) s->Mres -= s->m * 4 / (n * n * PI * PI);
        /* keep the omitted-mode reactance at the band edge after bilinear warping */
        s->Mres = fmax(0, s->Mres) * (PI * p->fc / fs) / tan(PI * p->fc / fs);
        if (pol) s->Mres = s->KL = 0;
        string_coeffs(p, s, 0, 0, 1);
    }
    board_init(p, 0.88 + 0.24 * 0.72);
}
static void zone_state(const Piano *p, double vz[3], double xz[3]) {
    for (int z = 0; z < 3; ++z) { vz[z] = xz[z] = 0;
        for (int j = 0; j < NBOARD; ++j) { vz[z] += p->b[j].c[z] * p->b[j].v; xz[z] += p->b[j].c[z] * p->b[j].q; } }
}
static double dot3(const double *a, const double *b) { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2]; }
static double felt_U(const Hammer *h, double d) { return d > 0 ? h->K * pow(d, h->p + 1) / (h->p + 1) : 0; }
__attribute__((unused)) static double energy(const Piano *p) {
    double E = 0, vz[3], xz[3]; zone_state(p, vz, xz);
    for (int j = 0; j < NBOARD; ++j) E += 0.5 * (p->b[j].v * p->b[j].v + p->b[j].k * p->b[j].q * p->b[j].q);
    for (int i = 0; i < p->ns; ++i) { const String *s = &p->s[i]; double yv = dot3(s->w, vz), yx = dot3(s->w, xz);
        E += 0.5 * s->Mres * yv * yv + 0.5 * s->KL * yx * yx;
        for (int n = 0; n < string_modes(s); ++n)
            E += 0.5 * s->m * s->v[n] * s->v[n] + 0.5 * s->k[n] * s->q[n] * s->q[n];
    }
    for (int i = 0; i < 32; ++i) if (p->h[i].on) E += 0.5 * p->h[i].m * p->h[i].v * p->h[i].v + felt_U(&p->h[i], p->h[i].d0);
    return E;
}
static int solve3(double A[3][3], double *b) {
    for (int i = 0; i < 3; ++i) { int pv = i;
        for (int r = i + 1; r < 3; ++r) if (fabs(A[r][i]) > fabs(A[pv][i])) pv = r;
        if (!(fabs(A[pv][i]) > 1e-300)) return 0;
        for (int c = 0; c < 3; ++c) { double t = A[i][c]; A[i][c] = A[pv][c]; A[pv][c] = t; }
        double t = b[i]; b[i] = b[pv]; b[pv] = t;
        for (int r = i + 1; r < 3; ++r) { double g = A[r][i] / A[i][i]; b[r] -= g * b[i];
            for (int c = i; c < 3; ++c) A[r][c] -= g * A[i][c]; } }
    for (int i = 2; i >= 0; --i) { for (int c = i + 1; c < 3; ++c) b[i] -= A[i][c] * b[c]; b[i] /= A[i][i]; }
    return 1;
}
/* v2 law: secant of U times bounded passive loss factor. Returns F and dF/dr. */
static double contact_force(const Hammer *h, double r, double dt, double *dF) {
    double d1 = h->d0 + dt * r, G, dG;
    double f1 = d1 > 0 ? h->K * pow(d1, h->p) : 0, f0 = h->d0 > 0 ? h->K * pow(h->d0, h->p) : 0;
    double g1 = d1 > 0 ? h->K * h->p * pow(d1, h->p - 1) : 0, big = fmax(fabs(d1), fabs(h->d0));
    if (fabs(d1 - h->d0) > 1e-5 * big) { G = (felt_U(h, d1) - felt_U(h, h->d0)) / (d1 - h->d0); dG = (f1 - G) / (d1 - h->d0); }
    else { G = 0.5 * (f0 + f1); dG = 0.5 * g1; }
    double lf = clampd(1 + h->loss * r, 0, 1.8), dl = (lf > 0 && lf < 1.8) ? h->loss : 0;
    *dF = dt * dG * lf + G * dl;
    return G * lf;
}
static int contact_substeps(int midi) { return midi < 48 ? 1 : midi < 72 ? 2 : 4; }
/* Advance one key from its saved state with a constant bridge velocity V over the
 * core step. Returns mean bridge force; h may be NULL. commit accumulates loss. */
static int key_step(Piano *p, String **ls, int nl, Hammer *h, double y, double *Rm, int commit) {
    int sub = ls[0]->sub; double dt = p->dt / sub; *Rm = 0;
    for (int u = 0; u < sub; ++u) {
        double Se = 0, W = 0, F = 0;
        for (int l = 0; l < nl; ++l) { String *s = ls[l];
            for (int n = 0; n < string_modes(s); ++n) {
                s->e[n] = (2 * s->m * s->v[n] / dt - s->k[n] * s->q[n] + s->k[n] * dt / 2 * s->r[n] * y) / s->a[n];
                Se += s->share * s->phi[n] * s->e[n]; W += s->share * s->share * s->phi[n] * s->phi[n] / s->a[n]; } }
        if (h && h->on) {
            /* scalar monotone solve: g(F) = F - f(r0 - D F) is strictly increasing */
            double D = W + dt / (2 * h->m), r0 = h->v - Se, lo = 0, hi, dF, res = 0; int it;
            hi = contact_force(h, r0, dt, &dF); F = clampd(h->F, lo, hi);
            for (it = 1; it <= 60; ++it) { double c = contact_force(h, r0 - D * F, dt, &dF), g = F - c; res = fabs(g) / fmax(1, c);
                if (res < 1e-11) break;
                if (g > 0) hi = F; else lo = F;
                double nF = F - g / (1 + D * dF); F = nF > lo && nF < hi ? nF : 0.5 * (lo + hi); }
            if (it > p->max_iter) p->max_iter = it;
            if (res > p->max_res) p->max_res = res;
            if (res > 1e-10) return 0;
            double r = r0 - D * F, d1 = h->d0 + dt * r, Fc = contact_force(h, r, dt, &dF);
            if (commit) p->loss_total += dt * Fc * r - (felt_U(h, d1) - felt_U(h, h->d0));
            h->v -= dt * F / h->m; h->d0 = d1; h->F = F;
            if (d1 <= 0 && r <= 0) { h->on = 0; h->d0 = 0; if (commit) p->work_total -= 0.5 * h->m * h->v * h->v; }
        }
        for (int l = 0; l < nl; ++l) { String *s = ls[l];
            for (int n = 0; n < string_modes(s); ++n) {
                double vm = s->e[n] + s->phi[n] * s->share * F / s->a[n], qd = vm - s->r[n] * y;
                *Rm += s->r[n] * s->k[n] * (s->q[n] + dt / 2 * qd) / sub;
                if (commit) p->loss_total += dt * s->d[n] * vm * vm;
                s->q[n] += dt * qd; s->v[n] = 2 * vm - s->v[n]; } }
    }
    return 1;
}
static int piano_step(Piano *p) {
    double dt = p->dt, vz[3], xz[3], S[3][3] = {{0}}, Rc[3] = {0}, V[3], T3[3][3] = {{0}}, Vf[3] = {0};
    Hammer hs[32]; String *ls[KEYS][6]; int nl[KEYS] = {0}, hk[KEYS];
    zone_state(p, vz, xz); memcpy(hs, p->h, sizeof hs); for (int k = 0; k < KEYS; ++k) hk[k] = -1;
    for (int i = 0; i < 32; ++i) if (p->h[i].on) hk[p->h[i].key] = i;
    for (int i = 0; i < p->ns; ++i) { String *s = &p->s[i]; int want = hk[s->key] >= 0 ? contact_substeps(s->key + 21) : 1;
        if (want != s->sub) string_coeffs(p, s, s->damp, s->damper, want);
        ls[s->key][nl[s->key]++] = s; int nm = string_modes(s);
        memcpy(s->q0, s->q, nm * sizeof(double)); memcpy(s->v0, s->v, nm * sizeof(double));
        double g = s->slope + 2 * s->Mres / dt + s->KL * dt / 2, c = s->KL * dot3(s->w, xz) - 2 * s->Mres / dt * dot3(s->w, vz);
        for (int a = 0; a < 3; ++a) { Rc[a] -= s->w[a] * c; for (int b = 0; b < 3; ++b) S[a][b] += g * s->w[a] * s->w[b]; } }
    for (int j = 0; j < NBOARD; ++j) { BMode *b = &p->b[j]; b->vm = (2 * b->v / dt - b->k * b->q) / b->a;
        for (int a = 0; a < 3; ++a) { Vf[a] += b->c[a] * b->vm; for (int c = 0; c < 3; ++c) T3[a][c] += b->c[a] * b->c[c] / b->a; } }
    for (int a = 0; a < 3; ++a) V[a] = vz[a];
    double f[3], err = 0; int it;
    for (it = 1; it <= 20; ++it) { /* quasi-Newton on the three zone velocities */
        double loss = p->loss_total, work = p->work_total; memcpy(p->h, hs, sizeof hs);
        for (int a = 0; a < 3; ++a) f[a] = Rc[a];
        for (int k = 0; k < KEYS; ++k) if (nl[k]) { double R, y = dot3(ls[k][0]->w, V);
            for (int l = 0; l < nl[k]; ++l) { String *s = ls[k][l]; int nm = string_modes(s); memcpy(s->q, s->q0, nm * sizeof(double)); memcpy(s->v, s->v0, nm * sizeof(double));
                double g = 2 * s->Mres / dt + s->KL * dt / 2; for (int a = 0; a < 3; ++a) f[a] -= g * y * s->w[a]; }
            if (!key_step(p, ls[k], nl[k], hk[k] >= 0 ? &p->h[hk[k]] : NULL, y, &R, 1)) return 0;
            for (int a = 0; a < 3; ++a) f[a] += ls[k][0]->w[a] * R; }
        double A[3][3], b[3]; err = 0;
        for (int a = 0; a < 3; ++a) { b[a] = Vf[a] + dot3(T3[a], f) - V[a]; err = fmax(err, fabs(b[a]));
            for (int c = 0; c < 3; ++c) { A[a][c] = a == c; for (int k = 0; k < 3; ++k) A[a][c] += T3[a][k] * S[k][c]; } }
        if (err < p->tol) break;
        if (!solve3(A, b)) return 0;
        for (int a = 0; a < 3; ++a) V[a] += b[a];
        p->loss_total = loss; p->work_total = work;
    }
    if (it > p->max_outer) p->max_outer = it;
    if (err > 10 * p->tol) return 0;
    for (int j = 0; j < NBOARD; ++j) { BMode *b = &p->b[j]; b->vm += dot3(b->c, f) / b->a;
        p->loss_total += dt * b->d * b->vm * b->vm; b->q += dt * b->vm; b->v = 2 * b->vm - b->v; }
    return 1;
}
/* Sideways motion starts with a blow. */
static void set_side(Piano *p, int key) { for (int i = 0; i < p->ns; ++i) if (p->s[i].pol && p->s[i].key == key && !p->s[i].active) { p->s[i].active = 1; string_coeffs(p, &p->s[i], p->s[i].damp, p->s[i].damper, p->s[i].sub); } }
/* Activation releases modes that are exactly zero; deactivation drops nonnegative modal energy. */
static void set_active(Piano *p, int key, int on) {
    for (int i = 0; i < p->ns; ++i) if (!p->s[i].pol && p->s[i].key == key && p->s[i].active != on) { String *s = &p->s[i];
        if (!on) for (int n = REST_MODES; n < s->n; ++n) s->q[n] = s->v[n] = 0;
        s->active = on; string_coeffs(p, s, s->damp, s->damper, s->sub); }
}
static int strike(Piano *p, int midi, double vel) {
    set_active(p, midi - 21, 1); set_side(p, midi - 21);
    /* one hammer per key: a restrike returns the old hammer's remaining energy first */
    for (int i = 0; i < 32; ++i) if (p->h[i].on && p->h[i].key == midi - 21) { p->work_total -= 0.5 * p->h[i].m * p->h[i].v * p->h[i].v + felt_U(&p->h[i], p->h[i].d0); p->h[i].on = 0; }
    for (int i = 0; i < 32; ++i) if (!p->h[i].on) { Hammer *h = &p->h[i]; memset(h, 0, sizeof *h);
        h->on = 1; h->key = midi - 21; h->m = table(hammer_key, hammer_mass, HKNOTS, midi, 1); h->K = table(hammer_key, g_prof.hK, HKNOTS, midi, 1); h->p = table(hammer_key, g_prof.hP, HKNOTS, midi, 0);
        h->loss = table(hammer_key, hammer_loss, HKNOTS, midi, 0); h->v = vel; p->work_total += 0.5 * h->m * vel * vel; return i; }
    return -1;
}
#endif
