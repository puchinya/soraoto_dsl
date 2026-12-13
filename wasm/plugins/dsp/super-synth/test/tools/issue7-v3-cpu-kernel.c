#if defined(__wasm__)
extern double exp(double);
extern double exp2(double);
extern double sqrt(double);
extern double tan(double);
extern double sin(double);
extern double cos(double);
#else
#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#endif

#include "issue7_v3_cpu_profile.h"

#define VOICE_CAP 32
#define MODE_CAP 12008
#define BOARD_CAP 24

#if defined(ISSUE7_WASM_SIMD)
#include <wasm_simd128.h>
#elif defined(__ARM_NEON)
#include <arm_neon.h>
#endif

static int g_modes;
static int g_oversampling;
static int g_voices;
static int g_host_rate;
static float g_mode_b;
static float g_mode_q;
static float g_mode_coeff[6][MODE_CAP];
static float g_mode_port[MODE_CAP];
static float g_string_q[VOICE_CAP][MODE_CAP];
static float g_string_v[VOICE_CAP][MODE_CAP];
static float g_board_coeff[6][BOARD_CAP];
static float g_board_shape[3][BOARD_CAP];
static float g_board_q[BOARD_CAP];
static float g_board_v[BOARD_CAP];
static float g_board_port_v[3];
static float g_last_checksum;

static void configure_mode(int n, float fs) {
    const double f1 = 440.0 * exp2((21.0 - 69.0) / 12.0);
    const double f = (double)(n + 1) * f1 *
        sqrt((1.0 + (double)g_mode_b * (n + 1) * (n + 1)) / (1.0 + g_mode_b));
    const double dt = 1.0 / fs;
    const double omega_c = 2.0 * fs * tan(3.14159265358979323846 * f / fs);
    const double k = omega_c * omega_c;
    const double r = exp(-3.14159265358979323846 * f / ((double)g_mode_q * fs));
    const double d = (2.0 / dt) * (1.0 + k * dt * dt / 4.0) *
        (1.0 - r * r) / (1.0 + r * r);
    const double a = 2.0 / dt + d + dt * k / 2.0;
    g_mode_coeff[0][n] = (float)(1.0 - dt * k / a);
    g_mode_coeff[1][n] = (float)(2.0 / a);
    g_mode_coeff[2][n] = (float)(-2.0 * k / a);
    g_mode_coeff[3][n] = (float)(4.0 / (dt * a) - 1.0);
    g_mode_coeff[4][n] = (float)(dt / a);
    g_mode_coeff[5][n] = (float)(2.0 / a);
    g_mode_port[n] = (float)(((n & 1) ? 1.0 : -1.0) /
        ((double)(n + 1) * 3.14159265358979323846));
}

static void configure_board(int j, float fs) {
    const double dt = 1.0 / fs;
    const double f = issue7_board_frequency_hz[j] * issue7_board_size_scale_max;
    const double omega_c = 2.0 * fs * tan(3.14159265358979323846 * f / fs);
    const double k = omega_c * omega_c;
    const double q = issue7_board_q[j];
    const double r = exp(-3.14159265358979323846 * f / (q * fs));
    const double d = (2.0 / dt) * (1.0 + k * dt * dt / 4.0) *
        (1.0 - r * r) / (1.0 + r * r);
    const double a = 2.0 / dt + d + dt * k / 2.0;
    g_board_coeff[0][j] = (float)(1.0 - dt * k / a);
    g_board_coeff[1][j] = (float)(2.0 / a);
    g_board_coeff[2][j] = (float)(-2.0 * k / a);
    g_board_coeff[3][j] = (float)(4.0 / (dt * a) - 1.0);
    g_board_coeff[4][j] = (float)(dt / a);
    g_board_coeff[5][j] = (float)(2.0 / a);
    for (int z = 0; z < 3; ++z) {
        g_board_shape[z][j] = (float)issue7_board_zone_shape[z][j];
    }
}

void bench_prepare(int mode_count, int oversampling, int host_rate,
                   float inharmonicity_b, int voices) {
    if (mode_count < 1 || mode_count > MODE_CAP || oversampling < 1 ||
        oversampling > 4 || voices < 1 || voices > VOICE_CAP) return;
    g_modes = mode_count;
    g_oversampling = oversampling;
    g_host_rate = host_rate;
    g_voices = voices;
    g_mode_b = inharmonicity_b;
    g_mode_q = 18.0f;
    const float fs = (float)(host_rate * oversampling);
    for (int n = 0; n < g_modes; ++n) configure_mode(n, fs);
    for (int j = 0; j < BOARD_CAP; ++j) configure_board(j, fs);
    for (int voice = 0; voice < g_voices; ++voice) {
        for (int n = 0; n < g_modes; ++n) {
            g_string_q[voice][n] = (float)(1.0e-7 * sin((voice + 1.0) * (n + 1.0) * 0.013));
            g_string_v[voice][n] = (float)(1.0e-5 * cos((voice + 1.0) * (n + 1.0) * 0.017));
        }
    }
    for (int j = 0; j < BOARD_CAP; ++j) {
        g_board_q[j] = (float)(1.0e-7 * sin((j + 1.0) * 0.11));
        g_board_v[j] = (float)(1.0e-6 * cos((j + 1.0) * 0.07));
    }
    for (int z = 0; z < 3; ++z) g_board_port_v[z] = 0.0f;
    g_last_checksum = 0.0f;
}

static void run_internal_step(void) {
    float gathered[3] = {0.0f, 0.0f, 0.0f};
    const float bridge_drive = g_board_port_v[0];

    for (int voice = 0; voice < g_voices; ++voice) {
        float local_gather = 0.0f;
        int n = 0;
#if defined(ISSUE7_WASM_SIMD)
        v128_t gather4 = wasm_f32x4_splat(0.0f);
        const v128_t drive4 = wasm_f32x4_splat(bridge_drive);
        for (; n + 4 <= g_modes; n += 4) {
            const v128_t q0 = wasm_v128_load(&g_string_q[voice][n]);
            const v128_t v0 = wasm_v128_load(&g_string_v[voice][n]);
            const v128_t port = wasm_v128_load(&g_mode_port[n]);
            const v128_t force = wasm_f32x4_mul(port, drive4);
            const v128_t q1 = wasm_f32x4_add(
                wasm_f32x4_add(wasm_f32x4_mul(wasm_v128_load(&g_mode_coeff[0][n]), q0),
                               wasm_f32x4_mul(wasm_v128_load(&g_mode_coeff[1][n]), v0)),
                wasm_f32x4_mul(wasm_v128_load(&g_mode_coeff[4][n]), force));
            const v128_t v1 = wasm_f32x4_add(
                wasm_f32x4_add(wasm_f32x4_mul(wasm_v128_load(&g_mode_coeff[2][n]), q0),
                               wasm_f32x4_mul(wasm_v128_load(&g_mode_coeff[3][n]), v0)),
                wasm_f32x4_mul(wasm_v128_load(&g_mode_coeff[5][n]), force));
            wasm_v128_store(&g_string_q[voice][n], q1);
            wasm_v128_store(&g_string_v[voice][n], v1);
            gather4 = wasm_f32x4_add(gather4, wasm_f32x4_mul(v1, port));
        }
        float lanes[4];
        wasm_v128_store(lanes, gather4);
        local_gather = lanes[0] + lanes[1] + lanes[2] + lanes[3];
#elif defined(__ARM_NEON)
        float32x4_t gather4 = vdupq_n_f32(0.0f);
        const float32x4_t drive4 = vdupq_n_f32(bridge_drive);
        for (; n + 4 <= g_modes; n += 4) {
            const float32x4_t q0 = vld1q_f32(&g_string_q[voice][n]);
            const float32x4_t v0 = vld1q_f32(&g_string_v[voice][n]);
            const float32x4_t port = vld1q_f32(&g_mode_port[n]);
            const float32x4_t force = vmulq_f32(port, drive4);
            const float32x4_t q1 = vaddq_f32(
                vaddq_f32(vmulq_f32(vld1q_f32(&g_mode_coeff[0][n]), q0),
                          vmulq_f32(vld1q_f32(&g_mode_coeff[1][n]), v0)),
                vmulq_f32(vld1q_f32(&g_mode_coeff[4][n]), force));
            const float32x4_t v1 = vaddq_f32(
                vaddq_f32(vmulq_f32(vld1q_f32(&g_mode_coeff[2][n]), q0),
                          vmulq_f32(vld1q_f32(&g_mode_coeff[3][n]), v0)),
                vmulq_f32(vld1q_f32(&g_mode_coeff[5][n]), force));
            vst1q_f32(&g_string_q[voice][n], q1);
            vst1q_f32(&g_string_v[voice][n], v1);
            gather4 = vaddq_f32(gather4, vmulq_f32(v1, port));
        }
        float lanes[4];
        vst1q_f32(lanes, gather4);
        local_gather = lanes[0] + lanes[1] + lanes[2] + lanes[3];
#endif
        for (; n < g_modes; ++n) {
            const float q0 = g_string_q[voice][n];
            const float v0 = g_string_v[voice][n];
            const float port = g_mode_port[n];
            const float force = port * bridge_drive;
            const float q1 = g_mode_coeff[0][n] * q0 + g_mode_coeff[1][n] * v0 + g_mode_coeff[4][n] * force;
            const float v1 = g_mode_coeff[2][n] * q0 + g_mode_coeff[3][n] * v0 + g_mode_coeff[5][n] * force;
            g_string_q[voice][n] = q1;
            g_string_v[voice][n] = v1;
            local_gather += v1 * port;
        }
        gathered[0] += local_gather;
    }

    float next_port_v[3] = {0.0f, 0.0f, 0.0f};
    for (int j = 0; j < BOARD_CAP; ++j) {
        const float force = g_board_shape[0][j] * gathered[0] +
                            g_board_shape[1][j] * gathered[1] +
                            g_board_shape[2][j] * gathered[2];
        const float q0 = g_board_q[j];
        const float v0 = g_board_v[j];
        const float q1 = g_board_coeff[0][j] * q0 + g_board_coeff[1][j] * v0 + g_board_coeff[4][j] * force;
        const float v1 = g_board_coeff[2][j] * q0 + g_board_coeff[3][j] * v0 + g_board_coeff[5][j] * force;
        g_board_q[j] = q1;
        g_board_v[j] = v1;
        for (int z = 0; z < 3; ++z) next_port_v[z] += g_board_shape[z][j] * v1;
    }
    for (int z = 0; z < 3; ++z) g_board_port_v[z] = next_port_v[z];
}

void bench_run_block(int host_frames) {
    const int internal_frames = host_frames * g_oversampling;
    for (int i = 0; i < internal_frames; ++i) run_internal_step();
}

double bench_checksum(void) {
    double sum = 0.0;
    for (int voice = 0; voice < g_voices; ++voice) {
        for (int n = 0; n < g_modes; n += 97) {
            sum += (double)g_string_q[voice][n] * (n + 1) +
                   (double)g_string_v[voice][n] * (voice + 1);
        }
    }
    for (int j = 0; j < BOARD_CAP; ++j) sum += (double)g_board_q[j] * (j + 1) + g_board_v[j];
    g_last_checksum = (float)sum;
    return sum;
}

#ifndef __wasm__
#include <stdio.h>
#include <time.h>

static double now_ms(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (double)ts.tv_sec * 1000.0 + (double)ts.tv_nsec / 1000000.0;
}

int main(int argc, char **argv) {
    if (argc != 5) return 64;
    const int host = atoi(argv[1]);
    const int os = atoi(argv[2]);
    const float b = (float)atof(argv[3]);
    const int modes = atoi(argv[4]);
    bench_prepare(modes, os, host, b, VOICE_CAP);
    for (int i = 0; i < 3; ++i) bench_run_block(128);
    double samples[9];
    for (int i = 0; i < 9; ++i) {
        const double t0 = now_ms();
        bench_run_block(128);
        samples[i] = now_ms() - t0;
    }
    printf("{\"samples_ms\":[");
    for (int i = 0; i < 9; ++i) printf("%s%.9f", i ? "," : "", samples[i]);
    printf("],\"checksum\":%.17g}\n", bench_checksum());
    return 0;
}
#endif
