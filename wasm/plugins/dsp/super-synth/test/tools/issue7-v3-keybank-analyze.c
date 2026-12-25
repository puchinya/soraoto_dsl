/* Coarse descriptors for one 16-bit stereo WAV: octave balance and centroid over
 * the first 0.5 s after onset, broadband decay, and per-partial decay.
 * usage: analyze file.wav midi */
#include <complex.h>
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
static void fft(double complex *a, int n) {
    for (int i = 1, j = 0; i < n; ++i) { int b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { double complex t = a[i]; a[i] = a[j]; a[j] = t; } }
    for (int l = 2; l <= n; l <<= 1) { double complex w = cexp(-2 * I * M_PI / l); for (int i = 0; i < n; i += l) { double complex u = 1; for (int k = 0; k < l / 2; ++k, u *= w) { double complex x = a[i+k], y = a[i+k+l/2] * u; a[i+k] = x + y; a[i+k+l/2] = x - y; } } }
}
static double *x; static int N;
static double partial(double f, double t) { /* Hann-windowed energy near f, 170 ms */
    int n = 8192, s = (int)(t * 48000); double best = 0; if (s + n > N) return 0;
    for (int k = -4; k <= 4; ++k) { double complex z = 0, u = 1, w = cexp(-2 * I * M_PI * (f * (1 + k * 0.0012)) / 48000); for (int i = 0; i < n; ++i, u *= w) z += x[s+i] * (0.5 - 0.5 * cos(2 * M_PI * i / n)) * u; best = fmax(best, creal(z * conj(z))); }
    return best; }
static double level(double t, double d) { double e = 0; int s = (int)(t * 48000), n = (int)(d * 48000); if (s + n > N) return 0; for (int i = 0; i < n; ++i) e += x[s+i] * x[s+i]; return e / n; }
static double t60(double a, double b, double dt) { return a > 0 && b > 0 && a > b ? 60 * dt / (10 * log10(a / b)) : -1; }
int main(int c, char **v) {
    if (c < 3) return 64;
    FILE *f = fopen(v[1], "rb"); if (!f) return 1; char id[4]; uint32_t sz; int ch = 2; fseek(f, 12, SEEK_SET); int16_t *w = 0;
    while (fread(id, 1, 4, f) == 4 && fread(&sz, 4, 1, f) == 1) { if (!memcmp(id, "fmt ", 4)) { uint16_t h[8]; if (fread(h, 2, 8, f) != 8) return 1; ch = h[1]; fseek(f, (long)sz - 16, SEEK_CUR); }
        else if (!memcmp(id, "data", 4)) { w = malloc(sz); N = (int)(fread(w, 1, sz, f) / 2) / ch; break; } else fseek(f, sz, SEEK_CUR); }
    if (!w) return 1; x = calloc((size_t)N, sizeof *x); double pk = 0; for (int i = 0; i < N; ++i) { for (int k = 0; k < ch; ++k) x[i] += w[i*ch+k] / (32768.0 * ch); pk = fmax(pk, fabs(x[i])); }
    int on = 0; while (on < N && fabs(x[on]) < 0.05 * pk) ++on; x += on; N -= on;
    int n = 32768, m = 24000; double complex *a = calloc((size_t)n, sizeof *a); for (int i = 0; i < m && i < N; ++i) a[i] = x[i] * (0.5 + 0.5 * cos(M_PI * i / m)); fft(a, n);
    double b[10] = {0}, tot = 0, ce = 0; for (int i = 1; i < n / 2; ++i) { double fr = i * 48000.0 / n, e = creal(a[i] * conj(a[i])); int k = (int)floor(log2(fr / 22.1)); if (k < 0) k = 0; if (k > 9) k = 9; b[k] += e; tot += e; ce += fr * e; }
    printf("%-9s cent=%5.0f oct(31..16k):", strrchr(v[1], '/') ? strrchr(v[1], '/') + 1 : v[1], ce / tot); for (int k = 0; k < 10; ++k) printf(" %4.0f", 10 * log10(b[k] / tot + 1e-9));
    printf(" T60 .1-.5=%5.1f 1-3=%5.1f |", t60(level(.05, .1), level(.45, .1), .4), t60(level(.95, .1), level(2.95, .1), 2));
    double f1 = 440 * exp2((atoi(v[2]) - 69) / 12.0), key = atoi(v[2]), B = exp(9.256e-2 * key - 13.64) + exp(-8.465e-2 * key - 5.82);
    for (int p = 1; p <= 8 && p * f1 < 9000; p += p < 4 ? 1 : 2) { double g = p * f1 * sqrt((1 + B * p * p) / (1 + B)); printf(" p%d %.1f/%.1f", p, t60(partial(g, .05), partial(g, .5), .45), t60(partial(g, 1), partial(g, 3), 2)); }
    puts(""); return 0; }
