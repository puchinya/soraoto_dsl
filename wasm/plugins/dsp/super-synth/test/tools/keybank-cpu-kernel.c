/* CPU kernel for the Issue #7 key-owned modal bank in momentum form: string
 * modes, 222-string rank-3 bridge solve, 24-mode board, and up to 32 implicit
 * felt contacts with key-local substeps. String response is linear in the
 * substep forces and the bridge velocity, so contacts iterate on precomputed
 * port responses and the modes are advanced once. Same source for native NEON and WASM
 * SIMD128 through Clang vectors. Coefficients are timing-representative;
 * accuracy is checked by the double-precision fixture, not here. */
typedef float f4 __attribute__((vector_size(16)));
#define G 6144 /* groups of four modes */
#define STRINGS 222
#define NB 24
#define OUTER 4
#define SUBMAX 4
#define SUBKEYS 10 /* contacts beyond this count run without substeps */
#define SUB(k) ((k) < SUBKEYS ? keysub[hk[k]] : 1)
static f4 q[G], v[G], e[G], B[G], C[G], c1[G], c2[G], ga[SUBMAX][G], gb[SUBMAX][G], fq[SUBMAX][G], fv[SUBMAX][G], t11[G], t12[G], t21[G], t22[G], yq[G], yv[G], rq[G], rv[G];
typedef int i4 __attribute__((vector_size(16)));
static int s0[STRINGS], sn[STRINGS], key0[88], keyn[88], keysub[88], nstr, nkey;
static float w[STRINGS][3], res[STRINGS], kl[STRINGS], R0[STRINGS], slope[STRINGS];
static float bq[NB], bv[NB], bc1[NB], bc2[NB], bia[NB], bc[3][NB], P[3][3], T3[3][3];
static float vz[3], xz[3], hv[32], hd[32], hF[SUBMAX][32], outL, outR; static int hk[32], nh; static unsigned char hot[STRINGS];
static inline float hsum(f4 x) { return x[0] + x[1] + x[2] + x[3]; }
static inline float d3(const float *a, const float *b) { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2]; }
void bench_reset(void) { nstr = nkey = nh = 0; }
void bench_add_string(int modes, float th0, int first, int sub) {
    int i = nstr++, b = i ? s0[i-1] + sn[i-1] : 0; s0[i] = b; sn[i] = (modes + 3) / 4;
    if (first) { key0[nkey] = i; keyn[nkey] = 0; keysub[nkey++] = sub; }
    ++keyn[nkey-1];
    for (int n = 0; n < sn[i] * 4; ++n) { float th = th0 * (n + 1), k = th * th, d = 1e-5f * (1 + k), a = 2 + d + k / 2;
        int g = b + n / 4, l = n & 3, live = n < modes;
        c1[g][l] = live ? 2 / a : 0; c2[g][l] = live ? k / 2 / a : 0; B[g][l] = live ? 1e-4f / (n + 1) / a : 0; C[g][l] = live ? 1e-4f / (n + 1) : 0;
        float a11 = 1 - 2 * c2[g][l], a12 = 2 * c1[g][l], a21 = -2 * c2[g][l], a22 = 2 * c1[g][l] - 1, x11 = 1, x12 = 0, x21 = 0, x22 = 1;
        float phi = live ? ((n * 7) % 13 - 6) * .15f : 0;
        for (int u = 0; u < SUBMAX; ++u) { ga[u][g][l] = phi * x21; gb[u][g][l] = phi * x22; fq[u][g][l] = 1e-7f * phi * (u + 1); fv[u][g][l] = 1e-7f * phi;
            if (u < sub) { float y11 = a11*x11 + a12*x21, y12 = a11*x12 + a12*x22, y21 = a21*x11 + a22*x21, y22 = a21*x12 + a22*x22; x11 = y11; x12 = y12; x21 = y21; x22 = y22; } }
        t11[g][l] = x11; t12[g][l] = x12; t21[g][l] = x21; t22[g][l] = x22; yq[g][l] = -C[g][l]; yv[g][l] = B[g][l]; rq[g][l] = .5f * (1 + x11); rv[g][l] = .5f * x12;
        q[g][l] = 1e-3f / (n + 1); v[g][l] = 1e-4f; e[g][l] = c1[g][l] * v[g][l] - c2[g][l] * q[g][l]; }
    float x = (nkey - 1) / 87.f; w[i][0] = x < .5f ? 1 - 2 * x : 0; w[i][2] = x > .5f ? 2 * x - 1 : 0; w[i][1] = 1 - w[i][0] - w[i][2];
    res[i] = 1e-5f; kl[i] = 1e-6f; R0[i] = 0; slope[i] = 1e-3f; hot[i] = 0;
}
/* first: lowest key index carrying a contact; contacts spread to the top key */
void bench_start(int contacts, int first) {
    nh = contacts; for (int i = 0; i < nh; ++i) { hk[i] = first + i * (nkey - 1 - first) / (nh - 1); hv[i] = .01f; hd[i] = 3e-4f; for (int u = 0; u < SUBMAX; ++u) hF[u][i] = 1;
        for (int l = 0; l < keyn[hk[i]]; ++l) hot[key0[hk[i]] + l] = 1; }
    for (int j = 0; j < NB; ++j) { float k = 1e-5f * (j + 1) * (j + 1), a = 2.001f + k / 2; bc1[j] = 2 / a; bc2[j] = k / a; bia[j] = 1 / a; bq[j] = bv[j] = 0;
        for (int z = 0; z < 3; ++z) bc[z][j] = .02f * ((j * (z + 2)) % 5 - 2); }
    for (int a = 0; a < 3; ++a) for (int b = 0; b < 3; ++b) { P[a][b] = a == b; T3[a][b] = a == b ? 1e-3f : 1e-4f; }
}
static inline float advance(int i, float y) { /* returns next-step free bridge force */
    f4 Y = {y, y, y, y}, S0 = {0}, S1 = {0}; int g = s0[i], end = g + sn[i];
    for (; g + 1 < end; g += 2) {
        f4 m0 = e[g] + B[g] * Y, m1 = e[g+1] + B[g+1] * Y; m0 += m0; m1 += m1;
        f4 a0 = q[g] + m0 - C[g] * Y, a1 = q[g+1] + m1 - C[g+1] * Y, b0 = m0 - v[g], b1 = m1 - v[g+1];
        f4 e0 = c1[g] * b0 - c2[g] * a0, e1 = c1[g+1] * b1 - c2[g+1] * a1;
        q[g] = a0; q[g+1] = a1; v[g] = b0; v[g+1] = b1; e[g] = e0; e[g+1] = e1; S0 += a0 + e0; S1 += a1 + e1; }
    for (; g < end; ++g) { f4 m0 = e[g] + B[g] * Y; m0 += m0; f4 a0 = q[g] + m0 - C[g] * Y, b0 = m0 - v[g], e0 = c1[g] * b0 - c2[g] * a0;
        q[g] = a0; v[g] = b0; e[g] = e0; S0 += a0 + e0; }
    return 1e-4f * hsum(S0 + S1);
}
/* x^p for x > 0: polynomial log2/exp2, about 2e-5 relative (runtime may refine). */
static inline f4 powv(f4 x, f4 p) {
    i4 b = (i4)x, ex = ((b >> 23) & 255) - 127; f4 m = (f4)((b & 0x7fffff) | 0x3f800000);
    f4 l = -3.0400402f + m * (6.1129661f + m * (-5.3419892f + m * (3.2865770f + m * (-1.2669720f + m * (.2771845f + m * -.0257326f)))));
    f4 y = p * (l + __builtin_convertvector(ex, f4)); y = (f4)((i4)y & (i4)(y > -120.f)); i4 n = __builtin_convertvector(y, i4); f4 f = y - __builtin_convertvector(n, f4);
    f4 z = 1 + f * (.69314718f + f * (.24022651f + f * (.05550411f + f * (.00961813f + f * .00133336f)))); return (f4)((i4)z + (n << 23));
}
static f4 Sg[SUBMAX][8], Rg[8]; /* free strike velocities and bridge force, four contacts per vector */
/* Solve all substeps of four contacts for bridge velocities y; returns mean bridge force. */
static f4 contact4(int c, f4 y, int newton, int sub) {
    f4 d0, hvv, K = {1e10f, 1e10f, 1e10f, 1e10f}, p = {2.5f, 2.6f, 2.7f, 2.8f}, ip = 1 / (p + 1), R = Rg[c] - y * 1e-3f;
    __builtin_memcpy(&d0, hd + 4 * c, 16); __builtin_memcpy(&hvv, hv + 4 * c, 16);
    f4 f0 = K * powv(d0, p), U0 = f0 * d0 * ip, hist = {0};
    for (int u = 0; u < sub; ++u) { f4 F; __builtin_memcpy(&F, hF[u] + 4 * c, 16); f4 r0 = hvv - Sg[u][c] - y * 1e-3f - hist * 1e-6f, d1 = d0;
        for (int it = 0; it < newton; ++it) {
            f4 rr = r0 - 1e-5f * F; d1 = d0 + 2e-5f * rr; d1 = (f4)(((i4)d1 & (i4)(d1 > 1e-7f)) | ((i4)(d1 * 0 + 1e-7f) & (i4)(d1 <= 1e-7f)));
            f4 f1 = K * powv(d1, p), dd = d1 - d0, U1 = f1 * d1 * ip; i4 small = (dd < 1e-7f) & (dd > -1e-7f);
            f4 g = (U1 - U0) / (dd + (f4)(small & (i4)(dd * 0 + 1))), avg = .5f * (f0 + f1); g = (f4)(((i4)avg & small) | ((i4)g & ~small));
            f4 lf = 1 + .15f * rr, J = f1 / d1 * p * 1e-5f * lf + g * .15f; F += (g * lf - F) / (1 + 1e-5f * J); }
        __builtin_memcpy(hF[u] + 4 * c, &F, 16); hist += F; hvv -= F * 1e-6f; R += F * 1e-4f; }
    return R;
}
#define INLINE static inline __attribute__((always_inline))
/* Without substeps the stored free response is reused: one extra gather, one extra force term. */
static void ports_1(int k) { float s1 = 0, R = 0; int i0 = key0[hk[k]];
    for (int i = i0; i < i0 + keyn[hk[k]]; ++i) { f4 s = {0}; for (int g = s0[i]; g < s0[i] + sn[i]; ++g) s += gb[0][g] * e[g]; s1 += hsum(s); R += R0[i]; }
    ((float *)&Sg[0])[k] = s1; ((float *)&Rg)[k] = R; }
INLINE void ports_n(int k, const int sub) {
    for (int u = 0; u < sub; ++u) ((float *)&Sg[u])[k] = 0;
    float R = 0; int i0 = key0[hk[k]];
    for (int i = i0; i < i0 + keyn[hk[k]]; ++i) { f4 s[SUBMAX] = {{0}}, rs = {0};
        for (int g = s0[i]; g < s0[i] + sn[i]; ++g) { for (int u = 0; u < sub; ++u) s[u] += ga[u][g] * q[g] + gb[u][g] * v[g]; rs += rq[g] * q[g] + rv[g] * v[g]; }
        for (int u = 0; u < sub; ++u) ((float *)&Sg[u])[k] += hsum(s[u]); R += 1e-4f * hsum(rs); }
    ((float *)&Rg)[k] = R;
}
static void contact_ports(int k, int sub) { if (sub == 1) ports_1(k); else if (sub == 2) ports_n(k, 2); else ports_n(k, 4); }
INLINE void commit_n(int k, float y, const int sub) {
    int i0 = key0[hk[k]]; f4 Y = {y, y, y, y}, F[SUBMAX]; for (int u = 0; u < sub; ++u) { float a = hF[u][k]; F[u] = (f4){a, a, a, a}; }
    for (int i = i0; i < i0 + keyn[hk[k]]; ++i) for (int g = s0[i]; g < s0[i] + sn[i]; ++g) {
        f4 a = t11[g] * q[g] + t12[g] * v[g] + yq[g] * Y, b = t21[g] * q[g] + t22[g] * v[g] + yv[g] * Y;
        for (int u = 0; u < sub; ++u) { a += fq[u][g] * F[u]; b += fv[u][g] * F[u]; }
        q[g] = a; v[g] = b; e[g] = c1[g] * b - c2[g] * a; }
}
static void contact_commit(int k, float y, int sub) { if (sub == 1) { float a = hF[0][k]; f4 F = {a, a, a, a}; for (int i = key0[hk[k]]; i < key0[hk[k]] + keyn[hk[k]]; ++i) { for (int g = s0[i]; g < s0[i] + sn[i]; ++g) e[g] += fv[0][g] * F; R0[i] = advance(i, y); } } else if (sub == 2) commit_n(k, y, 2); else commit_n(k, y, 4); }
static void step(void) {
    float fr[3] = {0}, Vf[3] = {0}, V[3], bm[NB];
    for (int i = 0; i < nstr; ++i) { float r = kl[i] * d3(w[i], xz) - res[i] * d3(w[i], vz) - (hot[i] ? 0 : R0[i]); for (int a = 0; a < 3; ++a) fr[a] -= w[i][a] * r; }
    for (int j = 0; j < NB; ++j) { bm[j] = bc1[j] * bv[j] - bc2[j] * bq[j]; for (int z = 0; z < 3; ++z) Vf[z] += bc[z][j] * bm[j]; }
    for (int a = 0; a < 3; ++a) V[a] = d3(P[a], Vf) + d3(T3[a], fr);
    float f[3] = {fr[0], fr[1], fr[2]};
    if (nh) {
        int sb[8] = {0}, nc = (nh + 3) / 4;
        for (int k = 0; k < nh; ++k) { int m = SUB(k); if (m > sb[k/4]) sb[k/4] = m; contact_ports(k, m); }
        for (int k = nh; k & 3; ++k) { for (int u = 0; u < SUBMAX; ++u) ((float *)&Sg[u])[k] = .01f; ((float *)&Rg)[k] = 0; hk[k] = hk[0]; hd[k] = 3e-4f; hv[k] = .01f; }
        for (int it = 0; it < OUTER; ++it) { f[0] = fr[0]; f[1] = fr[1]; f[2] = fr[2];
            for (int c = 0; c < nc; ++c) { f4 y; for (int l = 0; l < 4; ++l) y[l] = d3(w[key0[hk[4*c+l]]], V);
                f4 R = contact4(c, y, it ? 1 : 4, sb[c]); for (int l = 0; l < 4; ++l) for (int a = 0; a < 3; ++a) if (4*c+l < nh) f[a] += w[key0[hk[4*c+l]]][a] * R[l]; }
            float b[3]; for (int a = 0; a < 3; ++a) b[a] = Vf[a] + d3(T3[a], f) - V[a];
            if (it + 1 < OUTER) for (int a = 0; a < 3; ++a) V[a] += d3(P[a], b); }
        for (int k = 0; k < nh; ++k) contact_commit(k, d3(w[key0[hk[k]]], V), SUB(k)); }
    for (int i = 0; i < nstr; ++i) if (!hot[i]) R0[i] = advance(i, d3(w[i], V));
    float nv[3] = {0}, nx[3] = {0};
    for (int j = 0; j < NB; ++j) { float m = bm[j] + bia[j] * (bc[0][j]*f[0] + bc[1][j]*f[1] + bc[2][j]*f[2]); bq[j] += m; bv[j] = 2 * m - bv[j];
        for (int z = 0; z < 3; ++z) { nv[z] += bc[z][j] * bv[j]; nx[z] += bc[z][j] * bq[j]; } outL = bv[j] * .1f; outR = bv[j] * .2f; }
    for (int z = 0; z < 3; ++z) { vz[z] = nv[z]; xz[z] = nx[z]; }
}
void bench_run(int samples) { for (int i = 0; i < samples; ++i) step(); }
float bench_sum(void) { f4 s = {0}; int g = s0[nstr-1] + sn[nstr-1]; for (int i = 0; i < g; ++i) s += q[i]; return hsum(s) + outL + outR + hF[0][0]; }
int bench_state_bytes(void) { return (int)(sizeof q * (8 + 4 * SUBMAX + 8) + sizeof w + sizeof res * 4); }
#ifndef __wasm__
#include <stdio.h>
#include <time.h>
/* stdin: contacts first_key samples blocks strings, then modes theta first sub per string */
int main(void) { int c, fk, n, b, k; if (scanf("%d %d %d %d %d", &c, &fk, &n, &b, &k) != 5) return 64; bench_reset();
    for (int i = 0; i < k; ++i) { int m, f, s; float t; if (scanf("%d %f %d %d", &m, &t, &f, &s) != 4) return 64; bench_add_string(m, t, f, s); }
    bench_start(c, fk); struct timespec a, z;
    for (int i = 0; i < b; ++i) { clock_gettime(CLOCK_MONOTONIC, &a); bench_run(n); clock_gettime(CLOCK_MONOTONIC, &z); printf("%.6f ", (z.tv_sec - a.tv_sec) * 1e3 + (z.tv_nsec - a.tv_nsec) / 1e6); }
    printf("\n%g\n", bench_sum()); return 0; }
#endif
