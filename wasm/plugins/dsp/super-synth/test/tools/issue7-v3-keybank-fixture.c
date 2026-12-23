/* Zero-audio verification of the Issue #7 key-owned modal bank design. */
#include "issue7-v3-keybank-model.h"
#include <complex.h>
static int failures = 0;
#define CHECK(name, ok, ...) do { int o_ = (ok); if (!o_) ++failures; printf("%s %-28s ", o_ ? "PASS" : "FAIL", name); printf(__VA_ARGS__); printf("\n"); } while (0)

static void poles(double fs) { /* actual 2x2 transition matrix read back, double and float state form */
    double mc = 0, mr = 0, mcf = 0; int total[3]; int maxn = 0;
    for (int b = 0; b < 3; ++b) { Piano p; piano_init(&p, fs, b, 21, 108, 3); total[b] = 0;
        for (int i = 0; i < p.ns; ++i) { String *s = &p.s[i]; total[b] += s->n; if (s->n > maxn) maxn = s->n;
            if (!s->n) ++failures;
            for (int n = 0; n < s->n; ++n) for (int fl = 0; fl < 2; ++fl) {
                double c1 = 2 * s->m / (p.dt * s->a[n]), c2 = s->k[n] / s->a[n], dt = p.dt;
                if (fl) { c1 = (float)c1; c2 = (float)c2; dt = (float)dt; }
                double A = 1 - dt * c2, Bm = dt * c1, C = -2 * c2, D = 2 * c1 - 1;
                double tr = A + D, det = A * D - Bm * C, sg = sigma_string(s->key + 21, n + 1, s->f[n], 0), wt = sqrt(pow(2 * PI * s->f[n], 2) - sg * sg);
                double disc = det - tr * tr / 4; if (disc <= 0 || det > 1) { ++failures; continue; }
                double w = atan2(sqrt(disc), tr / 2) * fs, ce = fabs(1200 * log2(w / wt)), se = fabs(-0.5 * log(det) * fs / sg - 1);
                if (fl) { if (ce > mcf) mcf = ce; } else { if (ce > mc) mc = ce; if (se > mr) mr = se; } } }
        free(p.s); }
    printf("INFO modes fs=%.0f all88 B0/nominal/max=%d/%d/%d max per string=%d\n", fs, total[0], total[1], total[2], maxn);
    CHECK("string poles", mc < 1e-6 && mr < 1e-6 && mcf < 0.1, "fs=%.0f max cents double=%.2e float=%.2e decay rel=%.2e", fs, mc, mcf, mr);
}
/* Strike mobility and bridge impedance of one string against a 20000-mode continuous reference. */
static void ports(double fs) {
    double worst[2] = {0}, edge = 0, sedge = 0; int wk[2] = {0};
    for (int b = 0; b < 3; ++b) for (int m = 21; m <= 108; m += 3) { Piano p; piano_init(&p, fs, b, m, m, 1); String *s = &p.s[0];
        double pk[2] = {0}, er[2] = {0}, full = 0, sfull = 0; int NR = 4000;
        for (int g = 0; g < 1500; ++g) {
            /* log grid plus on-resonance points */
            double f = g < 1000 ? 20 * pow(p.fc / 20, g / 999.0) : (g - 1000 < s->n ? s->f[g - 1000] : 0); if (!f) break;
            double complex jw = I * 2 * PI * f, jd = I * 2 * fs * tan(PI * f / fs), H = 0, Hd = 0, Z = s->KL / jw, Zd = jd * s->Mres + s->KL / jd;
            for (int n = 1; n <= NR; ++n) { double fn = n * s->f1 * sqrt((1 + s->B * n * n) / (1 + s->B)) * bend(s->key + 21, n, s->B), wn = 2 * PI * fn;
                /* The loss law is defined only inside the band; hold it constant above. */
                double sg = fmin(sigma_string(s->key + 21, n, fmin(fn, 20000), 0), wn);
                double complex den = s->m * (jw * jw + 2 * sg * jw + wn * wn);
                double ph = sin(n * PI * s->xh), rr = 2 / (n * PI) * scatter_port(s->key + 21, n);
                H += ph * ph * jw / den; Z += rr * rr * s->m * wn * wn * s->m * (jw + 2 * sg) / den; }
            for (int n = 0; n < s->n; ++n) { double complex den = s->m * jd * jd + s->d[n] * jd + s->k[n];
                Hd += s->phi[n] * s->phi[n] * jd / den; Zd += s->r[n] * s->r[n] * s->k[n] * (s->m * jd + s->d[n]) / den; }
            pk[0] = fmax(pk[0], cabs(H)); if (f <= 0.95 * p.fc) er[0] = fmax(er[0], cabs(H - Hd)); sfull = fmax(sfull, cabs(H - Hd)); pk[1] = fmax(pk[1], cabs(Z)); if (f <= 0.95 * p.fc) er[1] = fmax(er[1], cabs(Z - Zd)); full = fmax(full, cabs(Z - Zd)); }
        edge = fmax(edge, full / pk[1]); sedge = fmax(sedge, sfull / pk[0]);
        for (int k = 0; k < 2; ++k) if (er[k] / pk[k] > worst[k]) { worst[k] = er[k] / pk[k]; wk[k] = m; }
        free(p.s); }
    CHECK("port transfer", worst[0] < 0.01 && worst[1] < 0.01, "fs=%.0f sup error to 0.95 fc: strike=%.4f (MIDI %d) bridge=%.4f (MIDI %d); to fc: strike=%.4f bridge=%.4f", fs, worst[0], wk[0], worst[1], wk[1], sedge, edge);
}
static void coupled(double fs) {
    Piano p; piano_init(&p, fs, 1, 21, 108, 3); double Emax = 0, wr = 0, base = 0, up = 0, last = 0; int ok = 1; double at = 0, det = 0, dup = 0;
    static const int ch[] = {21, 33, 40, 48, 52, 55, 60, 64, 67, 72, 84, 108};
    for (int t = 0; t < (int)(0.25 * fs) && ok; ++t) {
        double e0 = 0; int ev = 0;
        if (t % 400 == 0 && t / 400 < 12) { e0 = energy(&p); set_active(&p, ch[t / 400] - 21, 1); at = fmax(at, fabs(energy(&p) - e0)); strike(&p, ch[t / 400], 3.0); ev = 1; }
        if (t == 6000) { e0 = energy(&p); double w0 = p.work_total; strike(&p, 60, 4.0); dup = fabs(energy(&p) - e0 - (p.work_total - w0)); }
        if (t == 8000 || t == 8001) { e0 = energy(&p); set_active(&p, (t == 8000 ? 60 : 33) - 21, 0); double de = energy(&p) - e0; det = t == 8000 ? de : fmax(det, de); p.work_total += de; }
        (void)ev;
        ok = piano_step(&p);
        if (t % 50 == 0) { double E = energy(&p); Emax = fmax(Emax, E); wr = fmax(wr, fabs(E + p.loss_total - p.work_total - base)); if (t) up = fmax(up, E - p.work_total - last); last = E - p.work_total; }
    }
    CHECK("coupled energy", ok && wr < 1e-9 * Emax, "fs=%.0f all strings+24 board: residual/peak=%.2e outer=%d", fs, wr / Emax, p.max_outer);
    CHECK("passive", up <= 1e-12 * Emax, "largest rise of stored energy minus hammer work=%.2e J", up);
    CHECK("attach energy", at == 0 && dup <= 1e-12 * Emax, "activation dE=%.2e duplicate-strike dE-work=%.2e", at, dup);
    CHECK("detach passive", det <= 0, "largest dE on moving board=%.3e J", det);
    /* coefficient commit: board size change with energy-bounded rescale */
    double e0 = energy(&p); board_init(&p, 1.12); double e1 = energy(&p), g = e1 > e0 ? sqrt(e0 / e1) : 1;
    for (int j = 0; j < NBOARD; ++j) { p.b[j].q *= g; p.b[j].v *= g; }
    for (int i = 0; i < p.ns; ++i) for (int n = 0; n < p.s[i].n; ++n) { p.s[i].q[n] *= g; p.s[i].v[n] *= g; }
    CHECK("size commit", energy(&p) <= e0 * (1 + 1e-12), "before=%.4e raw=%.4e after=%.4e scale=%.4f", e0, e1, energy(&p), g);
    free(p.s);
    /* 32 simultaneous hard strikes */
    piano_init(&p, fs, 1, 21, 108, 3); for (int k = 0; k < 32; ++k) strike(&p, 21 + (k * 87) / 31, 6.0);
    ok = 1; Emax = energy(&p); wr = 0; for (int t = 0; t < 1500 && ok; ++t) { ok = piano_step(&p); wr = fmax(wr, fabs(energy(&p) + p.loss_total - p.work_total)); }
    CHECK("32 contacts", ok && p.max_iter <= 12 && wr < 1e-9 * Emax, "fs=%.0f contact iter=%d outer=%d scaled residual=%.1e energy=%.1e", fs, p.max_iter, p.max_outer, p.max_res, wr / Emax);
    free(p.s);
    /* the same strikes at the bridge tolerance proposed for float runtime */
    piano_init(&p, fs, 1, 21, 108, 3); p.tol = 1e-7; for (int k = 0; k < 32; ++k) strike(&p, 21 + (k * 87) / 31, 6.0);
    ok = 1; wr = 0; for (int t = 0; t < 1500 && ok; ++t) { ok = piano_step(&p); wr = fmax(wr, fabs(energy(&p) + p.loss_total - p.work_total)); }
    CHECK("runtime tolerance", ok && p.max_outer <= 4 && wr < 2e-5 * Emax, "fs=%.0f outer=%d energy=%.1e", fs, p.max_outer, wr / Emax);
    free(p.s);
}
/* Contact at the core rate versus a 16x reference, with the same 20 kHz mode set. */
static void contact(double fs) {
    static const int ks[] = {21, 36, 48, 60, 72, 84, 96, 108};
    double wdb = 0, w60 = 0, wpk = 0; int wm = 0;
    for (int i = 0; i < 8; ++i) for (int vi = 0; vi < 2; ++vi) { double band[2][10] = {{0}}, pk[2] = {0}, du[2] = {0};
        for (int r = 0; r < 2; ++r) { Piano p; double rate = r ? fs * 16 : fs; piano_init(&p, rate, 1, ks[i], ks[i], 1);
            if (r) { String *s = &p.s[0]; while (s->n && s->f[s->n - 1] >= fmin(20000, .45 * fs)) --s->n; string_coeffs(&p, s, 0, 0, 1); }
            int h = strike(&p, ks[i], vi ? 5.0 : 0.8); int N = (int)(0.012 * rate);
            for (int t = 0; t < N; ++t) { if (!piano_step(&p)) { ++failures; break; } if (p.h[h].on) { pk[r] = fmax(pk[r], p.h[h].F); du[r] += 1e3 / rate; } }
            String *s = &p.s[0]; for (int n = 0; n < s->n; ++n) { int b = (int)clampd(floor(log2(s->f[n] / 27.0)), 0, 9);
                band[r][b] += 0.5 * s->m * s->v[n] * s->v[n] + 0.5 * s->k[n] * s->q[n] * s->q[n]; } free(p.s); }
        double tot = 0, w = 0; for (int b = 0; b < 10; ++b) tot += band[1][b];
        for (int b = 0; b < 10; ++b) { double x = fabs(10 * log10(band[0][b] / band[1][b])); if (band[1][b] > 1e-5 * tot) w = fmax(w, x); if (band[1][b] > 1e-6 * tot) w60 = fmax(w60, x); }
        double pe = fabs(pk[0] / pk[1] - 1); if (pe > wpk) wpk = pe; if (w > wdb) { wdb = w; wm = ks[i]; }
        printf("INFO contact MIDI%3d v=%.1f peak=%6.1fN dur=%.2fms ref=%6.1fN %.2fms worst octave=%.2fdB\n", ks[i], vi ? 5.0 : 0.8, pk[0], du[0], pk[1], du[1], w); }
    CHECK("contact convergence", wdb < 1.0, "fs=%.0f worst octave-band error (above -50 dB)=%.2f dB at MIDI %d; above -60 dB=%.2f dB; peak force=%.1f%%", fs, wdb, wm, w60, 100 * wpk);
}
/* Coupled decay per key from the energy envelope of one struck key. */
static void decay(double fs) {
    for (int m = 21; m <= 105; m += 12) { Piano p; piano_init(&p, fs, 1, m, m, 3); strike(&p, m, 2.0);
        int N = (int)(1.2 * fs); double e1 = 0, e2 = 0, e3 = 0;
        for (int t = 0; t < N; ++t) { piano_step(&p); if (t == (int)(.05 * fs)) e1 = energy(&p); if (t == (int)(.25 * fs)) e2 = energy(&p); if (t == (int)(1.0 * fs)) e3 = energy(&p); }
        printf("INFO decay MIDI%3d T60 early=%.2fs late=%.2fs\n", m, 0.2 * 60 / (10 * log10(e1 / e2)), 0.75 * 60 / (10 * log10(e2 / e3))); free(p.s); }
}
/* Physical dampers, silently held sympathetic strings, and coupled pitch. */
static double key_energy(const Piano *p, int midi) {
    double E = 0;
    for (int i = 0; i < p->ns; ++i) {
        const String *s = &p->s[i];
        if (s->key != midi - 21) continue;
        for (int n = 0; n < string_modes(s); ++n) E += 0.5 * s->m * s->v[n] * s->v[n] + 0.5 * s->k[n] * s->q[n] * s->q[n];
    }
    return E;
}
static void damp_key(Piano *p, int midi, int on) { for (int i = 0; i < p->ns; ++i) if (p->s[i].key == midi - 21) string_coeffs(p, &p->s[i], 0, on, p->s[i].sub); }
static void lifecycle(double fs) {
    Piano p; piano_init(&p, fs, 1, 48, 60, 3); double e[4], jump;
    for (int m = 48; m <= 60; ++m) damp_key(&p, m, m != 48 && m != 60);
    set_active(&p, 48 - 21, 1); strike(&p, 60, 3.0);
    for (int t = 0; t < (int)(0.3 * fs); ++t) piano_step(&p);
    e[0] = energy(&p); damp_key(&p, 60, 1); jump = energy(&p) - e[0]; e[0] = key_energy(&p, 60);
    for (int t = 0; t < (int)(0.2 * fs); ++t) piano_step(&p);
    e[1] = key_energy(&p, 60); e[2] = key_energy(&p, 48); e[3] = key_energy(&p, 49);
    CHECK("damper", jump == 0 && e[1] < 0.05 * e[0], "note-off dE=%.1e, MIDI 60 T60=%.2fs", jump, 0.2 * 60 / (10 * log10(e[0] / e[1])));
    CHECK("sympathetic", e[2] > 100 * e[3], "held C3 after staccato C4: %.2e J, damped C#3: %.2e J", e[2], e[3]); free(p.s);
    double worst = 0; int wk = 0; piano_init(&p, fs, 1, 21, 108, 1);
    for (int i = 0; i < p.ns; ++i) { String *s = &p.s[i]; double w = 2 * PI * s->f1, Y = 0;
        for (int j = 0; j < NBOARD; ++j) { double c = dot3(s->w, p.b[j].c), wj = 2 * PI * p.b[j].f, q = j < 16 ? 20 : 2; Y += c * c * cimag(I * w / (wj * wj - w * w + I * w * wj / q)); }
        double ce = fabs(1200 / log(2) * key_lanes(s->key + 21) * s->T / (2 * s->L * s->f1) * Y / PI); if (ce > worst) { worst = ce; wk = s->key + 21; } }
    printf("INFO coupled fundamental shift: largest %.2f cents at MIDI %d before tuning compensation\n", worst, wk); free(p.s);
}
/* usage: fixture [poles|ports|coupled|contact|lifecycle|decay] [core rate]; no arguments runs everything */
int main(int argc, char **argv) {
    const char *prof = getenv("KEYBANK_PROFILE");
    if (prof && !profile_load(prof)) { fprintf(stderr, "bad profile\n"); return 1; }
    static const char *names[] = {"poles", "ports", "coupled", "contact", "lifecycle", "decay"};
    static void (*const run[])(double) = {poles, ports, coupled, contact, lifecycle, decay};
    static const double r[] = {44100, 48000}; int ran = 0;
    for (int i = 0; i < 2; ++i) for (int k = 0; k < 6; ++k)
        if ((argc < 2 || !strcmp(argv[1], names[k])) && (argc < 3 || atof(argv[2]) == r[i]) && (k < 4 || r[i] == 48000)) { run[k](r[i]); ++ran; }
    if (!ran) { fprintf(stderr, "unknown section or rate\n"); return 64; }
    printf("%s failures=%d\n", failures ? "FAIL" : "PASS", failures); return failures != 0;
}
