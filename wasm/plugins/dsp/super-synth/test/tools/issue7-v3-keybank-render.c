/* Offline listening renders of the Issue #7 reference model. The radiation
 * weights are provisional; this is a design aid, not product audio. */
#include "issue7-v3-keybank-model.h"
#include <stdint.h>
static void damp_key(Piano *p, int midi, int on) { for (int i = 0; i < p->ns; ++i) if (p->s[i].key == midi - 21) string_coeffs(p, &p->s[i], 0, on, p->s[i].sub); }
typedef struct { double t; int midi; double v; } Ev; /* v<0: note off */
int main(int argc, char **argv) {
    const char *prof = getenv("KEYBANK_PROFILE"), *gain = getenv("KEYBANK_GAIN"); /* fitted data; fixed gain instead of peak normalization */
    if (prof && !profile_load(prof)) { fprintf(stderr, "bad profile\n"); return 1; }
    if (argc < 6) { fprintf(stderr, "usage: render out.wav seconds pedal(0|1|2: unstruck keys keep two modes) polarizations(1|2) t:midi:velocity...\n"); return 64; }
    double sec = atof(argv[2]), fs = 48000; int pedal = atoi(argv[3]), ne = argc - 5, lo = 108, hi = 21; Ev ev[64]; g_pols = atoi(argv[4]);
    if (ne > 64) return 64;
    for (int i = 0; i < ne; ++i) { if (sscanf(argv[5 + i], "%lf:%d:%lf", &ev[i].t, &ev[i].midi, &ev[i].v) != 3) return 64; if (ev[i].midi < lo) lo = ev[i].midi; if (ev[i].midi > hi) hi = ev[i].midi; }
    if (pedal) { lo = 21; hi = 108; }
    Piano *p = calloc(1, sizeof *p); piano_init(p, fs, 1, lo, hi, 3); p->tol = 1e-9;
    for (int m = lo; m <= hi; ++m) { if (pedal == 1) set_active(p, m - 21, 1); if (!pedal) damp_key(p, m, 1); }
    int N = (int)(sec * fs); float *o = calloc(2 * (size_t)N, sizeof *o); double lp[NBOARD] = {0};
    for (int t = 0; t < N; ++t) {
        for (int i = 0; i < ne; ++i) if ((int)(ev[i].t * fs) == t) { if (ev[i].v < 0) { if (!pedal) damp_key(p, ev[i].midi, 1); } else { damp_key(p, ev[i].midi, 0); strike(p, ev[i].midi, ev[i].v); } }
        if (!piano_step(p)) { fprintf(stderr, "solve failed at %d\n", t); return 1; }
        double L = 0, R = 0;
        for (int j = 0; j < NBOARD; ++j) { /* radiation: velocity high-passed near 400 Hz */
            double v = p->b[j].v; lp[j] += 0.0511 * (v - lp[j]); double r = prof ? v : v - lp[j]; /* a fitted profile includes radiation */
            L += r * g_prof.out[j][0]; R += r * g_prof.out[j][1]; }
        o[2*t] = (float)L; o[2*t+1] = (float)R; }
    double pk = 1e-30; for (int i = 0; i < 2 * N; ++i) pk = fmax(pk, fabs(o[i]));
    int16_t *w = malloc(4 * (size_t)N); for (int i = 0; i < 2 * N; ++i) w[i] = (int16_t)lrint(clampd(gain ? o[i] * atof(gain) * 32767 : o[i] / pk * 23000, -32767, 32767));
    FILE *f = fopen(argv[1], "wb"); if (!f) return 1; uint32_t d = 4u * (uint32_t)N, h[11] = {0x46464952, 36 + d, 0x45564157, 0x20746d66, 16, 0x00020001, 48000, 192000, 0x00100004, 0x61746164, d};
    fwrite(h, 4, 11, f); fwrite(w, 1, d, f); fclose(f); printf("%s peak=%.3e strings=%d\n", argv[1], pk, p->ns); return 0;
}
