/* Offline fit of revision 6 string-loss, hammer, board and output data to per-partial targets
 * from issue7-v3-keybank-partials. Damped Gauss-Newton with priors on a linearized piano:
 * the hammer/string contact runs in the time domain on a rigid bridge; the board, unison
 * decay and output are then evaluated per partial.
 * usage: fit <target dir> <out profile> <prior scale> [fold]
 * Every third note is held out; fold 1..4 also withholds training notes to choose the prior. */
#include "issue7-v3-keybank-model.h"
#include <complex.h>
#include <dispatch/dispatch.h>
typedef double complex cplx;
#define NN 30
#define NV 4
#define PMAX 48
#define NP (2 + 3 + 2 * HKNOTS + 7 * NBOARD)
static const int layer[NV] = {2, 6, 10, 14};
typedef struct { int midi, use, np; double f1, B; double f[PMAX]; struct { double oct[10], rms, t60, pl[PMAX], pr[PMAX], nz[PMAX]; int n; } v[NV]; } Note;
static Note nt[NN]; static double Fb[NN][NV][PMAX]; /* bridge force amplitude per partial */
static double x0[NP], sd[NP], scale_ = 1; static int fold = 0;
static double Z[3][3][2]; /* resting string load: stiffness, inertia */
static int held(int i) { return i % 3 == 1; }
static int train(int i) { static const int o[3] = {0, 0, 1}; return !held(i) && !(fold && ((i / 3) * 2 + o[i % 3]) % 4 == fold - 1); }
static void unpack(const double *x, Profile *P, double *vel) {
    *P = g_prof; P->loss[0] = exp(x[0]); P->loss[1] = exp(x[1]); for (int k = 0; k < 3; ++k) vel[k] = exp(x[2 + k]); vel[3] = 4.5;
    for (int k = 0; k < HKNOTS; ++k) { P->hK[k] = exp(x[5 + k]); P->hP[k] = x[5 + HKNOTS + k]; }
    for (int j = 0; j < NBOARD; ++j) { const double *y = x + 5 + 2 * HKNOTS + 7 * j; P->bf[j] = exp(y[0]); P->bq[j] = exp(y[1]); for (int z = 0; z < 3; ++z) P->bc[j][z] = y[2 + z]; P->out[j][0] = y[5]; P->out[j][1] = y[6]; } }
static void contact(const Profile *P, const double *vel, int i, int v, double *out) {
    static __thread Piano *p[NN]; int m = nt[i].midi; if (!p[i]) { p[i] = calloc(1, sizeof(Piano)); piano_init(p[i], 48000, 1, m, m, 3); for (int l = 0; l < p[i]->ns; ++l) { p[i]->s[l].active = 1; string_coeffs(p[i], &p[i]->s[l], 0, 0, contact_substeps(m)); } }
    Piano *q = p[i]; String *ls[3]; for (int l = 0; l < q->ns; ++l) { ls[l] = &q->s[l]; memset(ls[l]->q, 0, sizeof ls[l]->q); memset(ls[l]->v, 0, sizeof ls[l]->v); }
    Hammer h = {.on = 1, .key = m - 21, .v = vel[v], .loss = 0.15}; h.m = table(hammer_key, hammer_mass, HKNOTS, m, 1); h.K = table(hammer_key, P->hK, HKNOTS, m, 1); h.p = table(hammer_key, P->hP, HKNOTS, m, 0);
    double R; for (int t = 0; t < 576; ++t) if (!key_step(q, ls, q->ns, &h, 0, &R, 0)) { for (int n = 0; n < PMAX; ++n) out[n] = NAN; return; }
    for (int n = 0; n < nt[i].np; ++n) { double a = 0; for (int l = 0; l < q->ns; ++l) { String *s = ls[l]; if (n < s->n) a += fabs(s->r[n]) * s->k[n] * sqrt(s->q[n] * s->q[n] + s->m / s->k[n] * s->v[n] * s->v[n]); } out[n] = a; } }
static void contacts(const double *x, double Fo[NN][NV][PMAX], int all) { Profile P; double vel[4]; unpack(x, &P, vel); const Profile *pp = &P; const double *vv = vel;
    dispatch_apply(NN, dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^(size_t i) { if (all || train((int)i)) for (int v = 0; v < NV; ++v) contact(pp, vv, (int)i, v, Fo[i][v]); }); }
static double db(double v) { return 10 * log10(v + 1e-30); }
/* model descriptors of note i, layer v: octave dB, rms dB, ln T60, partial dB L/R */
typedef struct { double oct[10], rms, t60, l[PMAX], r[PMAX]; } Pred;
static void predict(const Profile *P, int i, const double Fi[NV][PMAX], Pred *o) {
    static const double off[3] = {0, 1, -0.84}; int m = nt[i].midi, N = key_lanes(m); double w[3], key = (m - 21) / 87.0, uni = clampd((m - 29) / 43.0, 0, 1), TL = key_tension(m) / key_length(m); key_zone(m, w);
    double e10[NV][10] = {{0}}, a1[NV] = {0}, a5[NV] = {0}, tot[NV] = {0};
    for (int n = 0; n < nt[i].np; ++n) { double f = nt[i].f[n], om = 2 * PI * f; cplx H[NBOARD], Y[3][3] = {{0}}, A[3][3], V[3], fe[3];
        for (int j = 0; j < NBOARD; ++j) { double wj = 2 * PI * P->bf[j] * 1.0528; H[j] = I * om / (wj * wj - om * om + I * om * wj / P->bq[j]); for (int a = 0; a < 3; ++a) for (int b = 0; b < 3; ++b) Y[a][b] += P->bc[j][a] * P->bc[j][b] * H[j]; }
        /* V = Y (F - Zv V) */
        for (int a = 0; a < 3; ++a) { V[a] = 0; for (int b = 0; b < 3; ++b) { A[a][b] = a == b; V[a] += Y[a][b] * w[b]; for (int c = 0; c < 3; ++c) A[a][b] += Y[a][c] * (Z[c][b][0] / (I * om) + I * om * Z[c][b][1]); } }
        for (int a = 0; a < 3; ++a) for (int r = 0; r < 3; ++r) if (r != a) { cplx g = A[r][a] / A[a][a]; for (int c = a; c < 3; ++c) A[r][c] -= g * A[a][c]; V[r] -= g * V[a]; }
        for (int a = 0; a < 3; ++a) V[a] /= A[a][a];
        for (int a = 0; a < 3; ++a) { fe[a] = w[a]; for (int b = 0; b < 3; ++b) fe[a] -= (Z[a][b][0] / (I * om) + I * om * Z[a][b][1]) * V[b]; }
        cplx y = w[0] * V[0] + w[1] * V[1] + w[2] * V[2], gl = 0, gr = 0;
        for (int j = 0; j < NBOARD; ++j) { cplx q = H[j] * (P->bc[j][0] * fe[0] + P->bc[j][1] * fe[1] + P->bc[j][2] * fe[2]); gl += P->out[j][0] * q; gr += P->out[j][1] * q; }
        double GL = creal(gl * conj(gl)), GR = creal(gr * conj(gr)), sg = P->loss[0] + P->loss[1] * om * om; cplx k = y * TL, M[3][3], a[3];
        /* unison envelope: a' = (i delta - sg) a - k sum(a), stepped by 25 ms */
        cplx D[3][3], Tm[3][3]; double h = 0.025 / 16; for (int r = 0; r < N; ++r) for (int c = 0; c < N; ++c) { double dl = om * off[r] * (0.045 + 1.02 * uni) * (0.68 + 0.46 * key) / 100 * 0.05776; D[r][c] = h * (r == c ? I * dl - sg - k : -k); M[r][c] = r == c; Tm[r][c] = r == c; }
        for (int q = 1; q <= 6; ++q) { cplx U[3][3]; for (int r = 0; r < N; ++r) for (int c = 0; c < N; ++c) { U[r][c] = 0; for (int u = 0; u < N; ++u) U[r][c] += Tm[r][u] * D[u][c] / q; } for (int r = 0; r < N; ++r) for (int c = 0; c < N; ++c) { Tm[r][c] = U[r][c]; M[r][c] += U[r][c]; } }
        for (int q = 0; q < 4; ++q) { cplx U[3][3]; for (int r = 0; r < N; ++r) for (int c = 0; c < N; ++c) { U[r][c] = 0; for (int u = 0; u < N; ++u) U[r][c] += M[r][u] * M[u][c]; } memcpy(M, U, sizeof U); }
        for (int r = 0; r < N; ++r) a[r] = 1.0 / N;
        double ew = 0, er = 0, E1 = 0, E5 = 0; for (int t = 0; t <= 20; ++t) { cplx s = 0; for (int r = 0; r < N; ++r) s += a[r]; double e = creal(s * conj(s)), wn = 0.5 + 0.5 * cos(PI * t / 20); if (t == 4) E1 = e; if (t == 20) E5 = e; double tr = t == 0 || t == 20 ? 0.5 : 1; ew += tr * e * wn * wn / 20; er += tr * e / 20; cplx b[3]; for (int r = 0; r < N; ++r) { b[r] = 0; for (int c = 0; c < N; ++c) b[r] += M[r][c] * a[c]; } memcpy(a, b, sizeof a); }
        int oc = (int)floor(log2(f / 22.1)); oc = oc < 0 ? 0 : oc > 9 ? 9 : oc;
        for (int v = 0; v < NV; ++v) { double F2 = Fi[v][n] * Fi[v][n], g = F2 * (GL + GR); o[v].l[n] = db(F2 * GL * er); o[v].r[n] = db(F2 * GR * er); e10[v][oc] += g * ew; tot[v] += g * er; a1[v] += g * E1; a5[v] += g * E5; } }
    for (int v = 0; v < NV; ++v) { double s = 0; for (int k = 0; k < 10; ++k) s += e10[v][k]; for (int k = 0; k < 10; ++k) o[v].oct[k] = db(e10[v][k] / s); o[v].rms = db(tot[v] / 4); o[v].t60 = log(24 / fmax(0.5, db(a1[v] / a5[v]))); } }
#define RMAX 12000
static int residuals(const double *x, double Fx[NN][NV][PMAX], double *r) { Profile P; double vel[4]; unpack(x, &P, vel); int k = 0;
    for (int i = 0; i < NN; ++i) if (train(i)) { Pred o[NV]; predict(&P, i, Fx[i], o); int fb = (int)floor(log2(nt[i].f1 / 22.1));
        for (int v = 0; v < NV; ++v) { for (int q = fb; q < 10; ++q) if (nt[i].v[v].oct[q] > -45) r[k++] = (o[v].oct[q] - nt[i].v[v].oct[q]) / 4;
            r[k++] = (o[v].rms - nt[i].v[v].rms) / 3; r[k++] = nt[i].v[v].t60 > 0 ? (o[v].t60 - log(nt[i].v[v].t60)) / 0.2 : 0; }
        for (int n = 0; n < nt[i].np && n < nt[i].v[2].n; ++n) for (int c = 0; c < 2; ++c) { double d = c ? nt[i].v[2].pr[n] : nt[i].v[2].pl[n]; r[k++] = d > nt[i].v[2].nz[n] + 10 ? ((c ? o[2].r[n] : o[2].l[n]) - d) / 12 : 0; } }
    for (int q = 0; q < NP; ++q) r[k++] = (x[q] - x0[q]) / (sd[q] * scale_);
    return k; }
static double cost(double *r, int n, int prior) { double c = 0; for (int i = 0; i < n; ++i) { double a = fabs(r[i]); c += i < n - prior && a > 1.5 ? 3 * a - 2.25 : a * a; } return c; }
static void report(const double *x, double Fx[NN][NV][PMAX], const char *tag) { Profile P; double vel[4]; unpack(x, &P, vel); double e[2] = {0}, l[2] = {0}; int c[2] = {0}, g[2] = {0}, t[2] = {0};
    for (int i = 0; i < NN; ++i) { int h = fold ? (held(i) ? -1 : !train(i)) : held(i); if (h < 0) continue; Pred o[NV]; predict(&P, i, Fx[i], o); int fb = (int)floor(log2(nt[i].f1 / 22.1));
        for (int v = 0; v < NV; ++v) { double s = 0; int n = 0; for (int q = fb; q < 10; ++q) if (nt[i].v[v].oct[q] > -45) { s += fabs(o[v].oct[q] - nt[i].v[v].oct[q]); ++n; } e[h] += s / n; l[h] += fabs(o[v].rms - nt[i].v[v].rms); ++c[h]; if (nt[i].v[v].t60 > 0) { ++t[h]; g[h] += fabs(o[v].t60 - log(nt[i].v[v].t60)) < log(1.3); } } }
    printf("%s train: octave %.2f dB, level %.2f dB, T60 ok %d/%d | withheld: octave %.2f dB, level %.2f dB, T60 ok %d/%d | v %.2f %.2f %.2f\n", tag, e[0] / c[0], l[0] / c[0], g[0], t[0], e[1] / c[1], l[1] / c[1], g[1], t[1], vel[0], vel[1], vel[2]); fflush(stdout); }
int main(int argc, char **argv) {
    if (argc < 4) return 64;
    scale_ = atof(argv[3]); fold = argc > 4 ? atoi(argv[4]) : 0;
    double Bx[NN]; for (int i = 0; i < NN; ++i) { Note *N = &nt[i]; N->midi = 21 + 3 * i;
        for (int v = 0; v < NV; ++v) { char f[512]; snprintf(f, sizeof f, "%s/%d-%d.txt", argv[1], N->midi, layer[v]); FILE *h = fopen(f, "r"); if (!h) { perror(f); return 1; } int d; double late;
            if (fscanf(h, " N %d %lf %lf %lf %lf %lf", &d, &N->f1, &N->B, &N->v[v].rms, &N->v[v].t60, &late) != 6) return 1;
            for (int k = 0; k < 10; ++k) if (fscanf(h, "%lf", &N->v[v].oct[k]) != 1) return 1;
            int n; double fr, a, b, z; char s1[32], s2[32]; while (fscanf(h, " P %d %lf %lf %lf %lf %31s %31s", &n, &fr, &a, &b, &z, s1, s2) == 7) { N->v[v].pl[n-1] = a; N->v[v].pr[n-1] = b; N->v[v].nz[n-1] = z; N->v[v].n = n; }
            fclose(h); }
        Bx[i] = N->B; }
    /* inharmonicity law: least squares on ln B, training notes with a measured value (MIDI <= 87) */
    { double *b = g_prof.b, lam = 1e-3; for (int it = 0; it < 200; ++it) { double A[4][5] = {{0}}; for (int i = 0; i < NN; ++i) if (!held(i) && nt[i].midi <= 87) { double m = nt[i].midi, u = exp(b[0]*m+b[1]), w = exp(b[2]*m+b[3]), s = u + w, g[4] = {u*m/s, u/s, w*m/s, w/s}, r = log(Bx[i] / s); for (int a = 0; a < 4; ++a) { for (int c = 0; c < 4; ++c) A[a][c] += g[a]*g[c]; A[a][4] += g[a]*r; } }
        for (int a = 0; a < 4; ++a) A[a][a] *= 1 + lam;
        for (int a = 0; a < 4; ++a) for (int r = 0; r < 4; ++r) if (r != a) { double g = A[r][a]/A[a][a]; for (int c = a; c < 5; ++c) A[r][c] -= g*A[a][c]; }
        for (int a = 0; a < 4; ++a) b[a] += A[a][4]/A[a][a]; }
      double e = 0, eh = 0; int c = 0, ch = 0; for (int i = 0; i < NN; ++i) if (nt[i].midi <= 87) { double d = fabs(log(Bx[i] / key_b(nt[i].midi))); if (held(i)) { eh += d; ++ch; } else { e += d; ++c; } } printf("B law %.5f %.4f %.5f %.4f mean |ln error| train %.3f held-out %.3f\n", b[0], b[1], b[2], b[3], e / c, eh / ch); }
    profile_defaults();
    { Piano *p = calloc(1, sizeof *p); piano_init(p, 48000, 1, 21, 108, 3); for (int i = 0; i < p->ns; ++i) { String *s = &p->s[i]; double K = s->KL; for (int n = 0; n < 2; ++n) (void)n; for (int a = 0; a < 3; ++a) for (int b = 0; b < 3; ++b) { Z[a][b][0] += s->w[a] * s->w[b] * K; Z[a][b][1] += s->w[a] * s->w[b] * s->Mres; } } }
    for (int i = 0; i < NN; ++i) { Note *N = &nt[i]; double B = key_b(N->midi), f0 = midi_hz(N->midi); for (int n = 1; n <= PMAX; ++n) { double f = n * f0 * sqrt((1 + B * n * n) / (1 + B)); if (f >= 15000) break; N->f[n-1] = f; N->np = n; } }
    /* start: 24 log-spaced board modes from 45 Hz to 12 kHz */
    double *y = x0; y[0] = log(.35); y[1] = log(4.5e-9); y[2] = log(.8); y[3] = log(1.6); y[4] = log(2.6); sd[0] = .5; sd[1] = .7; sd[2] = sd[3] = sd[4] = .4;
    for (int k = 0; k < HKNOTS; ++k) { y[5+k] = log(g_prof.hK[k]); sd[5+k] = 1.5; y[5+HKNOTS+k] = g_prof.hP[k]; sd[5+HKNOTS+k] = .3; }
    for (int j = 0; j < NBOARD; ++j) { double *q = y + 5 + 2*HKNOTS + 7*j, *s = sd + 5 + 2*HKNOTS + 7*j, f = 45 * pow(12000 / 45.0, j / (NBOARD - 1.0)), df = f * log(12000 / 45.0) / (NBOARD - 1), a = sqrt(4 * YC * df);
        q[0] = log(f / 1.0528); s[0] = .08; q[1] = log(5); s[1] = .6; for (int z = 0; z < 3; ++z) { q[2+z] = a * (cos((z + .5) * PI * (j % 3) / 3) * .8 + .2); s[2+z] = a * .7; } q[5] = .3 * a * (j % 2 ? 1 : -1); q[6] = .3 * a * (j % 4 < 2 ? 1 : -1); s[5] = s[6] = 3 * a; }
    double x[NP]; memcpy(x, x0, sizeof x); int nh0 = 2, nh1 = 5 + 2*HKNOTS;
    static double r[RMAX], rt[RMAX], Ft[NN][NV][PMAX]; double (*J)[NP] = malloc(sizeof(double) * RMAX * NP); double (*Fj)[NN][NV][PMAX] = malloc(sizeof(double) * 13 * NN * NV * PMAX);
    contacts(x, Fb, 1); { /* scale outputs once to the recorded level */ Profile P; double vel[4]; unpack(x, &P, vel); double d = 0; int c = 0; for (int i = 0; i < NN; ++i) if (train(i)) { Pred o[NV]; predict(&P, i, Fb[i], o); for (int v = 0; v < NV; ++v) { d += nt[i].v[v].rms - o[v].rms; ++c; } } double g = pow(10, d / c / 20); for (int j = 0; j < NBOARD; ++j) for (int k = 5; k < 7; ++k) { int q = 5 + 2*HKNOTS + 7*j + k; x[q] *= g; x0[q] = 0; sd[q] *= g; } }
    report(x, Fb, "start"); int M = residuals(x, Fb, r); double C = cost(r, M, NP), lam = 1e-2;
    for (int it = 0; it < 60; ++it) {
        if (it % 3 == 0) for (int k = nh0; k < nh1; ++k) { double z[NP]; memcpy(z, x, sizeof z); z[k] += 0.01; contacts(z, Fj[k - nh0], 0); }
        double (*JJ)[NP] = J, *xx = x; double (*FF)[NN][NV][PMAX] = Fj; const double *r0 = r;
        dispatch_apply(NP, dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^(size_t k) { double z[NP], *q = malloc(sizeof(double) * RMAX), h = 0.01 * (k < (size_t)nh1 ? 1 : sd[k]); if (k >= (size_t)nh0 && k < (size_t)nh1) h = 0.01; memcpy(z, xx, sizeof z); z[k] += h; int n = residuals(z, k >= (size_t)nh0 && k < (size_t)nh1 ? FF[k - (size_t)nh0] : Fb, q); for (int i = 0; i < n; ++i) JJ[i][k] = (q[i] - r0[i]) / h; free(q); });
        static double A[NP][NP], b[NP], Lc[NP][NP]; memset(A, 0, sizeof A); memset(b, 0, sizeof b);
        for (int i = 0; i < M; ++i) { double w = i < M - NP && fabs(r[i]) > 1.5 ? 1.5 / fabs(r[i]) : 1; for (int a = 0; a < NP; ++a) { double t = w * J[i][a]; if (t == 0) continue; b[a] -= t * r[i]; for (int c = 0; c <= a; ++c) A[a][c] += t * J[i][c]; } }
        int ok = 0; for (int tr = 0; tr < 8 && !ok; ++tr) { double z[NP], d[NP];
            for (int a = 0; a < NP; ++a) for (int c = 0; c <= a; ++c) { double s = A[a][c] * (a == c ? 1 + lam : 1); for (int k = 0; k < c; ++k) s -= Lc[a][k] * Lc[c][k]; Lc[a][c] = a == c ? sqrt(fmax(s, 1e-12)) : s / Lc[c][c]; }
            for (int a = 0; a < NP; ++a) { double s = b[a]; for (int k = 0; k < a; ++k) s -= Lc[a][k] * d[k]; d[a] = s / Lc[a][a]; } for (int a = NP - 1; a >= 0; --a) { double s = d[a]; for (int k = a + 1; k < NP; ++k) s -= Lc[k][a] * d[k]; d[a] = s / Lc[a][a]; }
            for (int a = 0; a < NP; ++a) z[a] = x[a] + d[a]; contacts(z, Ft, 0); int n = residuals(z, Ft, rt); double c = cost(rt, n, NP);
            if (c < C) { ok = 1; memcpy(x, z, sizeof x); memcpy(Fb, Ft, sizeof Fb); memcpy(r, rt, sizeof r); if (C - c < 1e-3 * C) ok = 2; C = c; lam = fmax(lam / 4, 1e-6); } else lam *= 5; }
        if (!ok || (ok == 2 && it > 6)) break; }
    contacts(x, Fb, 1); report(x, Fb, "fit  "); Profile P; double vel[4]; unpack(x, &P, vel); FILE *o = fopen(argv[2], "w"); if (!o) return 1;
    fprintf(o, "b %.8g %.8g %.8g %.8g\nloss %.8g %.8g\nhammer_K", P.b[0], P.b[1], P.b[2], P.b[3], P.loss[0], P.loss[1]); for (int k = 0; k < HKNOTS; ++k) fprintf(o, " %.8g", P.hK[k]); fprintf(o, "\nhammer_p"); for (int k = 0; k < HKNOTS; ++k) fprintf(o, " %.8g", P.hP[k]); fputs("\n", o);
    for (int j = 0; j < NBOARD; ++j) fprintf(o, "mode %d %.8g %.8g %.8g %.8g %.8g %.8g %.8g\n", j, P.bf[j], P.bq[j], P.bc[j][0], P.bc[j][1], P.bc[j][2], P.out[j][0], P.out[j][1]); fclose(o); return 0; }
