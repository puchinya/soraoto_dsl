/* Per-partial descriptors of one 16/24-bit 48 kHz stereo WAV, for recordings and model renders alike.
 * usage: partials file.wav midi [f1 B]   (f1 and B are estimated when omitted)
 * stdout: "N midi f1 B rms early_T60 late_T60 octave energies(10)" then one "P" row per partial:
 * n f  early-energy dB L R  noise dB  sigma_early sigma_late */
#include <complex.h>
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#define FS 48000.0
static void fft(double complex *a, int n) {
    for (int i = 1, j = 0; i < n; ++i) { int b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { double complex t = a[i]; a[i] = a[j]; a[j] = t; } }
    for (int l = 2; l <= n; l <<= 1) { double complex w = cexp(-2 * I * M_PI / l); for (int i = 0; i < n; i += l) { double complex u = 1; for (int k = 0; k < l / 2; ++k, u *= w) { double complex x = a[i+k], y = a[i+k+l/2] * u; a[i+k] = x + y; a[i+k+l/2] = x - y; } } }
}
static double *x[2]; static int N;
static double amp2(int c, double f, int s, int w) { /* squared amplitude of a sinusoid at f under a Hann window */
    if (s < 0 || s + w > N) return 0;
    double complex z = 0, u = 1, r = cexp(-2 * I * M_PI * f / FS), h = 1, hr = cexp(2 * I * M_PI / w);
    for (int i = 0; i < w; ++i, u *= r, h *= hr) z += x[c][s+i] * (0.5 - 0.5 * creal(h)) * u;
    z *= 4.0 / w; return creal(z * conj(z)); }
static double db(double v) { return 10 * log10(v + 1e-20); }
static double slope(const double *e, int a, int b, double hop, double floor2) { /* least-squares decay rate of the amplitude, 1/s */
    double n = 0, sx = 0, sy = 0, xx = 0, xy = 0; for (int i = a; i < b; ++i) { if (e[i] < floor2) break; double t = i * hop, y = 0.5 * log(e[i]); n++; sx += t; sy += y; xx += t * t; xy += t * y; }
    return n < 4 ? NAN : -(n * xy - sx * sy) / (n * xx - sx * sx); }
int main(int c, char **v) {
    if (c < 3) return 64;
    FILE *f = fopen(v[1], "rb"); if (!f) return 1; char id[4]; uint32_t sz; int ch = 2, bits = 16; uint8_t *w = 0; fseek(f, 12, SEEK_SET);
    while (fread(id, 1, 4, f) == 4 && fread(&sz, 4, 1, f) == 1) {
        if (!memcmp(id, "fmt ", 4)) { uint16_t h[8]; if (fread(h, 2, 8, f) != 8) return 1; ch = h[1]; bits = h[7]; uint32_t r; memcpy(&r, h + 2, 4); if (r != 48000) return 2; fseek(f, (long)sz - 16, SEEK_CUR); }
        else if (!memcmp(id, "data", 4)) { uint32_t cap = (uint32_t)(5 * 48000 * ch * bits / 8); if (sz > cap) sz = cap; w = malloc(sz); N = (int)(fread(w, 1, sz, f) / (size_t)(ch * bits / 8)); break; }
        else fseek(f, sz + (sz & 1), SEEK_CUR); }
    if (!w || ch != 2) return 1;
    for (int k = 0; k < 2; ++k) { x[k] = calloc((size_t)N, sizeof(double)); for (int i = 0; i < N; ++i) { uint8_t *q = w + (i * 2 + k) * bits / 8; x[k][i] = bits == 16 ? (int16_t)(q[0] | q[1] << 8) / 32768.0 : (int32_t)((uint32_t)q[0] << 8 | (uint32_t)q[1] << 16 | (uint32_t)q[2] << 24) / 2147483648.0; } }
    double pk = 0; for (int i = 0; i < N; ++i) pk = fmax(pk, fmax(fabs(x[0][i]), fabs(x[1][i])));
    int on = 0; while (on < N && fabs(x[0][on]) < 0.05 * pk && fabs(x[1][on]) < 0.05 * pk) ++on; x[0] += on; x[1] += on; N -= on;
    int midi = atoi(v[2]), M = 1 << 18, len = N < 57600 ? N : 57600; double *P = calloc((size_t)M / 2, sizeof(double)), oct[10] = {0}; double complex *a = malloc((size_t)M * sizeof *a);
    for (int k = 0; k < 2; ++k) { memset(a, 0, (size_t)M * sizeof *a); for (int i = 0; i < len; ++i) a[i] = x[k][i] * (0.5 - 0.5 * cos(2 * M_PI * i / len)); fft(a, M); for (int i = 0; i < M / 2; ++i) P[i] += creal(a[i] * conj(a[i]));
        memset(a, 0, (size_t)M * sizeof *a); for (int i = 0; i < 24000 && i < N; ++i) a[i] = x[k][i] * (0.5 + 0.5 * cos(M_PI * i / 24000)); fft(a, M);
        for (int i = 1; i < M / 2; ++i) { int b = (int)floor(log2(i * FS / M / 22.1)); oct[b < 0 ? 0 : b > 9 ? 9 : b] += creal(a[i] * conj(a[i])); } }
    double f0 = 440 * exp2((midi - 69) / 12.0), f1 = f0, B = exp(9.256e-2 * midi - 13.64) + exp(-8.465e-2 * midi - 5.82);
    if (c > 4) { f1 = atof(v[3]); B = atof(v[4]); }
    else { double sw = 0, su = 0, sy = 0, uu = 0, uy = 0; int miss = 0; double A2 = f0 * f0;
        for (int n = 1; n <= 60 && miss < 6; ++n) { double g = n * sqrt(A2 * (1 + B * n * n)); if (g > 16000) break;
            double tol = fmax(g * (n < 4 ? 0.02 : 0.006), 1.0); if (tol > 0.3 * f0) tol = 0.3 * f0; int lo = (int)((g - tol) * M / FS), hi = (int)((g + tol) * M / FS), b = lo; for (int i = lo; i <= hi; ++i) if (P[i] > P[b]) b = i;
            double fl = 0; int q = 0; for (int i = (int)((g - 0.5 * f0) * M / FS); i <= (int)((g - 0.35 * f0) * M / FS); ++i) if (i > 0) { fl += P[i]; ++q; } fl /= q ? q : 1;
            if (b == lo || b == hi || P[b] < 30 * fl) { ++miss; continue; } miss = 0;
            double fr = b * FS / M, u = n * n, y = fr * fr / u, W = n * n < 100 ? n * n : 100; /* f^2/n^2 = A2 + A2 B n^2 */
            sw += W; su += W * u; sy += W * y; uu += W * u * u; uy += W * u * y;
            double den = sw * uu - su * su; if (n >= 5 && den > 0) { double s = (sw * uy - su * sy) / den, o = (sy - s * su) / sw; if (o > 0 && s > 0) { A2 = o; B = s / o; } } else A2 = y / (1 + B * u); }
        f1 = sqrt(A2 * (1 + B)); }
    double e[4] = {0}; const double t0[4] = {.05, .45, .95, 2.95}; double rms = 0;
    for (int k = 0; k < 2; ++k) { for (int q = 0; q < 4; ++q) for (int i = 0; i < 4800; ++i) { int j = (int)(t0[q] * FS) + i; if (j < N) e[q] += x[k][j] * x[k][j]; } for (int i = 0; i < 24000 && i < N; ++i) rms += x[k][i] * x[k][i] / 48000; }
    printf("N %d %.4f %.4e %.2f %.3f %.3f", midi, f1, B, db(rms), e[0] > e[1] ? 24 / (10 * log10(e[0] / e[1])) : -1, e[2] > e[3] ? 120 / (10 * log10(e[2] / (e[3] + 1e-20))) : -1);
    double tot = 0; for (int k = 0; k < 10; ++k) tot += oct[k]; for (int k = 0; k < 10; ++k) printf(" %.2f", db(oct[k] / tot)); puts("");
    double hop = 0.02; int W = (int)(FS * fmin(0.16, fmax(0.04, 4.2 / f0))), F = 150; double *E = calloc((size_t)F, sizeof *E);
    for (int n = 1; n <= 48; ++n) { double g = n * f1 * sqrt((1 + B * n * n) / (1 + B)); if (g > 15000) break;
        double L = 0, R = 0, nz = 0; int q = 0; for (int i = 0; i < F; ++i) { int s = (int)(i * hop * FS); double l = amp2(0, g, s, W), r = amp2(1, g, s, W); E[i] = l + r; if (i * hop + W / FS <= 0.5) { L += l; R += r; nz += amp2(0, g + f0 / 2, s, W) + amp2(1, g + f0 / 2, s, W); ++q; } }
        double fl = 2 * E[F-1]; (void)fl; int ea = 1, eb = (int)((0.5 - W / FS) / hop) + 1;
        printf("P %d %.2f %.2f %.2f %.2f %.3f %.3f\n", n, g, db(L / q), db(R / q), db(nz / q), slope(E, ea, eb, hop, 1e-13), slope(E, 50, F, hop, 1e-12)); }
    return 0;
}
