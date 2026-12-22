<!-- agent-doc-type: design -->
<!-- agent-doc-schema: 2 -->

# Issue #7 — Physical Model v3 final design: key-owned modal piano

- Status: Approved by the owner on 2026-12-22; runtime implementation not started
- Owning Issue: [#7](https://github.com/puchinya/soraoto_dsl/issues/7), `phase:ready`
- PR: [#8](https://github.com/puchinya/soraoto_dsl/pull/8)
- Answers: [design review #7674035329](https://github.com/puchinya/soraoto_dsl/pull/8#issuecomment-7674035329)
- Existing contract: [#7593892922](https://github.com/puchinya/soraoto_dsl/issues/7#issuecomment-7593892922), SHA-256 `1e6be90aa0042ff39483ccd5252cf9cf68e40e1839cfaf159caddd87762964f4`, unchanged
- Evidence: [verification output](physical-model-v3-keybank-verification.txt), [CPU report](physical-model-v3-keybank-cpu-report.json)

## 1. Decision

Model one piano, not 32 independent voices. All 222 strings belong to their keys, exist for the lifetime of the engine, and are represented by every mode below 20 kHz. They share one 24-mode soundboard through a reciprocal three-zone bridge. MIDI voices own only hammers and output controls.

This replaces three earlier candidates: the four-segment waveguide, the per-voice full-order modal bank, and the low-waveguide/high-modal hybrid. It needs no delay lines, dispersion fit, register split, separate sympathetic oscillators, or attach work.

## 2. Evaluation of the previous candidate

The measured CPU miss was only one of its problems. These were found by evaluating the pinned rev5 profile under the v3 equations.

| Finding | Evidence | Consequence |
| :--- | :--- | :--- |
| Strings are almost disconnected from the board | Projected mobility gives a bridge-limited T60 of about 24,000,000 s at MIDI 21 and 114 s at MIDI 69 | The board would hardly sound and could not cause piano decay |
| Loss is too small once the old bridge loss is removed | Fundamental T60 is 25 s at MIDI 69 and 49 s at MIDI 81; bass partials all share about 11.8 s | Unrealistic, metallic sustain |
| Rev5 `inharmonicity_b` is not physical | B is 0.02 at MIDI 21, and 0 at MIDI 27, 33, 51 and 105 | The 8th partial of A0 is 696 cents sharp; neighbouring keys differ erratically |
| The CPU workload was not a piano workload | 32 copies of MIDI 21 with 1,501 modes each, up to 41 kHz | A key-owned piano has one MIDI 21 string, and modes above 20 kHz are inaudible |

The CPU rejection stays valid for the kernel and workload that were measured.

## 3. Physical model

String `i` has speaking length `L`, tension `T`, linear density `mu`, inharmonicity `B`, and modal mass `m = mu*L/2`. Its displacement is `y*x/L + sum(q_n*sin(n*pi*x/L))`, where `y` is the bridge displacement. The state is the relative modal displacement `q_n` and the absolute modal velocity `v_n` (modal momentum divided by `m`):

```text
f_n     = n*f1*sqrt((1 + B*n*n)/(1 + B)),  f_n < fc
r_n     = 2*(-1)^(n+1)/(n*pi)
q_n'    = v_n - r_n*y'
m*v_n'  = -k_n*q_n - d_n*v_n + phi_n*a_i*F_hammer
F_board = sum(r_n*k_n*q_n) - (T/L)*y - M_res*y''
```

The bridge enters only through its velocity, so the coupling is skew-symmetric and exchanges energy without creating it. Stored energy is a sum of separate nonnegative terms, with no string/board cross term. `M_res` is the inertia of the omitted modes.

- **Board:** 24 mass-normalized modes with a 3x24 shape matrix `C`. The same `C` maps force in and velocity out. Sixteen modes cover 55–800 Hz with Q=20. Eight broad modes cover 1–16 kHz with Q=2.
- **Unison strings:** 1, 2 or 3 strings per key (from MIDI 36 and 48), each with its own detune. Two-stage decay follows from their shared bridge.
- **Hammer:** the approved v2 felt law, `F = secant(U)*clamp(1 + c*r, 0, 1.8)`, split equally over the key's strings.
- **Damper:** an additional nonnegative `d_n`. Keys from MIDI 89 up have none. Changing damping changes no stored energy.
- **Sympathetic resonance:** the same strings. An unstruck key keeps its lowest two modes per string free and holds the rest at zero.

Longitudinal sound, hammer noise and radiation gains remain output-only observations.

## 4. Discrete scheme

Each mode uses the implicit midpoint rule. `k_n` and `d_n` come from the exact damped pole through the inverse bilinear map, so frequency and decay are both exact. With `x = pi*f_n/Fs`, the ports are scaled to keep their modal residues:

```text
phi_n = sin(n*pi*x_h)/cos(x)
r_n   = 2*(-1)^(n+1)/(n*pi) * x/sin(x)
```

Any real `r_n` keeps the scheme passive because the coupling is skew. `M_res` is scaled by `x_c/tan(x_c)` at the band edge.

Per core sample:

1. Compute free string, board and bridge responses.
2. Solve the three bridge-zone velocities. Strings without a hammer are linear and use a constant 3x3 inverse.
3. For keys in contact, solve one scalar monotone equation per substep for the hammer force. Iterate with the zone velocities until they agree.
4. Advance all modes once with the solved forces.

**Contact substeps.** The bridge velocity is constant within a core sample, so a key may take `s` smaller steps while power still balances exactly. Use `s=1` below MIDI 48, 2 below MIDI 72 and 4 above. Entering or leaving substeps rescales `q_n` by `sqrt(k_old/k_new)`, which preserves the energy of every mode. The first ten simultaneous contacts receive substeps; further contacts use `s=1`, which remains passive but reproduces weak treble partials less accurately.

**Failure.** If a solve is nonfinite or misses its tolerance, clear the engine-9 mechanical state and record the existing guard. Never clip a state inside the recurrence.

## 5. Rates

```text
k_rate = max(0, floor(log2(host_rate/44100)))
core   = host_rate / 2^k_rate
fc     = min(20000, 0.45*core)
```

All twelve required combinations run at one of two core rates: 44.1 kHz or 48 kHz. Oversampling does not change the mechanics. This also bounds hosts above 192 kHz. Hosts below 44.1 kHz use `core = host_rate`; a string whose fundamental is at or above `fc` is silent.

The core output is interpolated to the existing internal rate by cascaded half-band FIR filters, so saturation, decimation, chorus and width keep their present order. Reference Kaiser designs keep images of the 0–`fc` band about 80 dB down:

| Stage output | Taps | Added delay |
| ---: | ---: | ---: |
| 88.2 kHz | 103 | 0.578 ms |
| 96 kHz | 63 | 0.323 ms |
| 192 kHz | 23 | 0.057 ms |
| 384 kHz | 15 | 0.018 ms |
| 768 kHz | 15 | 0.009 ms |

Events take effect at the next core sample, at most 23 microseconds late.

## 6. Notes, pedals and controls

| Event | Mechanical behavior |
| :--- | :--- |
| Note-on | Free the key's remaining modes from exact zero (no energy change), then launch a hammer. Its kinetic energy is the only external work |
| Same key again | New hammer on the still-moving string. An old hammer still in contact is removed with its remaining energy |
| Note-off, pedals | Select damped or undamped coefficients per key. No reset |
| More than 32 notes | Reuse the MIDI voice and hammer slot by the existing rule. Strings are never stolen |
| CPU limit | At most 32 keys have all modes free. The lowest-energy unheld key returns to two modes; this can only remove energy |
| Fractional or glided pitch | The nearest key takes the pitch at note-on, with energy-preserving retuning. A sounding string is not bent |
| Pitch outside MIDI 21–108 | Use the end key's string at the requested pitch |
| Board size or core-rate change | Rebuild, then scale all string and board states down if stored energy rose. Notes keep ringing |
| `piano_string_damping` | Multiplies string loss. Rebuild strings in a bounded background sweep |
| `piano_sympathetic` | Adds nonnegative loss to unstruck strings; zero holds them at rest |
| `piano_inharmonicity` | Multiplies the B law by `value/0.06597007256584347`; zero is a legal ideal string |
| Expression, envelope, filter, pan, per-voice level | Scale only that voice's direct sound. They do not change the mechanics or the shared board tail |
| Board mix, stereo width, master | Scale the shared output as now |

The shared-tail behavior is an intentional compatibility change: turning down one voice does not mute board vibration it has already caused.

## 7. Revision 6 physical data

Rev5 and all frozen evidence stay unchanged. A new revision 6 stores SI values, interpolated over MIDI key. They are engineering starting values, not measurements of the Salamander instrument.

| Quantity | Starting value |
| :--- | :--- |
| Speaking length, m | 21: 1.95; 40: 1.35; 52: 0.95; 60: 0.62; 73: 0.326; 91: 0.124; 108: 0.052 (log interpolation) |
| Tension, N | 21: 1500; 40: 900; 52: 780; 60: 720; 73: 684; 108: 650 (log interpolation) |
| Inharmonicity | `exp(0.09256*key - 13.64) + exp(-0.08465*key - 5.82)` |
| String loss rate, 1/s | `0.35 + 4.5e-9*(2*pi*f)^2`, times `1 + 4*damping` |
| Mean bridge mobility, s/kg | `5.0e-4`; each mode's strength is `4*mobility*mode_spacing` |
| Hammer mass, g | 21: 11; 36: 9; 60: 7.5; 96: 5; 108: 4.5 |
| Felt stiffness | 21: 2e8; 36: 4e8; 60: 4.5e9; 96: 3e11; 108: 1e12 |
| Felt exponent | 21: 2.2; 36: 2.3; 60: 2.5; 96: 2.9; 108: 3.0 |
| Damper T60, s | 0.5 at MIDI 21, falling linearly to 0.15 at MIDI 89 |

The two-asymptote form of B follows the published model of Rigaud, David and Daudet (JASA 133, 2013). Its coefficients here are remembered typical values and were not confirmed against the paper. As an independent check, the stiff-wire formula `pi^3*E*d^4/(64*T*L^2)` with plausible plain-wire diameters gives about 3.6e-4 at MIDI 60 and 0.020 at MIDI 108, against 3.3e-4 and 0.026 from the law. Board loss and mode density were chosen with reference to [Ege and Boutillon](https://arxiv.org/abs/1305.3057).

The board moves coupled fundamentals by up to 9.57 cents in this data set, by first-order estimate at MIDI 33. Preparation must therefore retune each key so that its coupled fundamental, not its fixed-end fundamental, matches the note.

## 8. Verification

Commands, from the repository root:

```text
clang -std=c11 -O2 -Wall -Wextra -Werror -ffp-contract=off wasm/plugins/dsp/super-synth/test/tools/issue7-v3-keybank-fixture.c -lm -o <binary>
<binary>
node wasm/plugins/dsp/super-synth/test/tools/benchmark-issue7-v3-keybank.cjs
```

The fixture runs the complete double-precision model at both core rates. Worst result of the two:

| Check | Result |
| :--- | :--- |
| Pole frequency and decay, all strings, B=0/nominal/maximum | PASS: 1.4e-8 cent; 8.6e-5 cent with float coefficients |
| String port transfer against a 4,000-mode reference, limit 1% | PASS: strike 0.76% to `fc`; bridge 0.59% to `0.95*fc` |
| Energy balance, 222 strings, board, 13 strikes | PASS: 2.6e-13 of peak energy, no energy rise beyond hammer work |
| Note attach | PASS: exactly 0 J |
| Returning a moving key to two modes | PASS: energy only decreases |
| 32 simultaneous 6 m/s strikes | PASS: at most 4 contact iterations |
| Same strikes at a 1e-7 m/s bridge tolerance | PASS: 4 bridge iterations, 5.8e-10 energy error against a 2e-5 limit |
| Contact against a 16x-rate reference, bands within 50 dB of total, limit 1 dB | PASS: 0.75 dB; peak force within 0.7% |
| Damper and sympathetic response | PASS: MIDI 60 T60 0.47 s; held C3 receives over 1,000 times the energy of damped C#3 |

Coupled T60 now falls from about 10–12 s at MIDI 21 to 1–2 s at MIDI 105, with early decay faster than late decay through MIDI 93.

Two limits were set in this work and should be reviewed as part of the design. The bridge transfer is judged to `0.95*fc` because modes just above the cutoff are missing; judged to `fc`, its error is 5.1%. Contact is judged for bands within 50 dB of the total; a band near -60 dB at MIDI 96 differs by 2.81 dB at 44.1 kHz.

### CPU

p90 share of the real-time deadline on an Apple M1, 200 blocks of 128 core samples. Contacts are held in every sample, although real ones last 1–5 ms. The machine had a background load of about 4 during the run.

| Workload | Contacts | Modes | 44.1 kHz native | 44.1 kHz WASM | 48 kHz native | 48 kHz WASM |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: |
| nominal B, lowest 32 keys full | 0 | 7,053 | 30% | 38% | 31% | 37% |
| nominal B, lowest 32 keys full | 10, MIDI 21-108 spread | 7,053 | 47% | 102% | 51% | 66% |
| nominal B, lowest 32 keys full | 32, MIDI 21-108 spread | 7,053 | 50% | 60% | 47% | 59% |
| nominal B, lowest 32 keys full | 32, MIDI 77-108 | 7,053 | 70% | 76% | 52% | 72% |
| nominal B, all 88 keys full | 0 | 10,938 | 40% | 44% | 44% | 51% |
| nominal B, all 88 keys full | 10, MIDI 21-108 spread | 10,938 | 59% | 78% | 68% | 79% |
| nominal B, all 88 keys full | 32, MIDI 21-108 spread | 10,938 | 63% | 68% | 100% | 84% |
| nominal B, all 88 keys full | 32, MIDI 77-108 | 10,938 | 70% | 85% | 81% | 99% |
| B=0, lowest 32 keys full | 0 | 15,318 | 45% | 53% | 53% | 65% |
| B=0, lowest 32 keys full | 10, MIDI 21-108 spread | 15,318 | 64% | 86% | 81% | 103% |
| B=0, lowest 32 keys full | 32, MIDI 21-108 spread | 15,318 | 70% | 84% | 83% | 103% |
| B=0, lowest 32 keys full | 32, MIDI 77-108 | 15,318 | 72% | 88% | 75% | 103% |
| B=0, all 88 keys full | 0 | 20,805 | 69% | 76% | 72% | 82% |
| B=0, all 88 keys full | 10, MIDI 21-108 spread | 20,805 | 86% | 109% | 99% | 126% |
| B=0, all 88 keys full | 32, MIDI 21-108 spread | 20,805 | 92% | 113% | 106% | 124% |
| B=0, all 88 keys full | 32, MIDI 77-108 | 20,805 | 106% | 123% | 107% | 130% |

The operating limit in section 6 is 32 full keys. At nominal B every such row fits except one outlier: 10 contacts in WASM at 44.1 kHz, with a 67% median and a 102% p90. At B=0, sustained sound fits, but WASM rows with held contacts at 48 kHz reach 103%, so that worst case is a **FAIL** by a small margin. All 88 keys full at B=0 with contacts also exceeds the deadline and is outside the operating limit. The kernel uses representative coefficients and excludes output filters, interpolation, longitudinal modes and host overhead.

The benchmark reserves 3.15 MB for strings, against 6.29 MB for the present delay rings. A second coefficient set for dampers adds under 0.5 MB.

### Not run

Float production recurrence, plugin or WASM integration, whole-plugin CPU and memory, coupled-pitch compensation, interpolation inside the plugin, audio renders, and acoustic comparison with Salamander.

## 9. Approved specification delta

Apply as the first implementation step to the [v3 amendment](../../../../specs/plugins/dsp/super-synth/physical-model-v3-amendment.md) and the owning SuperSynth specification:

1. Replace the string topology, attach, sympathetic and steal rules with sections 3, 4 and 6.
2. Define engine-9 mechanics by core rate and `fc`. All host rates and oversampling settings stay accepted.
3. Define expression, envelope and per-voice level as direct-sound controls for engine 9.
4. Add the revision 6 SI fields with required-field validation. Rev5 stays readable only as archived evidence.

Engine ID, Plugin ABI, the 157 parameters, preset identities, 32-voice polyphony and all other engines are unchanged.

## 10. Implementation and Reviewer Checklist

Expected files: new `grand_keybank_math.h` and `grand_contact_port_math.h`, engine-9 paths in `plugin.c`, preset schema and generator for revision 6, focused native tests, and the documents above. `plugin_stage3d.c`, C08 evidence and other engines are excluded.

- [ ] Float recurrence matches the double model: poles within 0.1 cent, energy excess at most 2e-5 of injected energy.
- [ ] Coupled fundamentals are within 0.1 cent of the note at nominal B on every key.
- [ ] Note-on, restrike, note-off, both pedals, voice reuse, key limit, size change and rate change add no energy beyond hammer work.
- [ ] Output controls leave the mechanical state bit-identical.
- [ ] `piano_sympathetic = 0` gives exactly zero motion in unstruck strings.
- [ ] All twelve rate/oversampling pairs give the same mechanical trace for the same core rate.
- [ ] Whole-plugin WASM p90 stays below the deadline with 32 full keys and ten contacts at nominal B. The B=0 result is reported.
- [ ] No allocation occurs in the process callback; coefficient rebuilds are bounded per block.
- [ ] Other engines produce unchanged output; rev5 and frozen evidence hashes are unchanged.
- [ ] Acoustic calibration starts only after these checks pass.

## 11. Owner approval

The owner approved this design on 2026-12-22. The approval covers the whole design: key-owned strings, the 20 kHz modal limit, the 44.1/48 kHz-class core rate, SI revision 6 data, and shared-tail expression behavior. It also accepts the small B=0 contact overrun as an optimization target rather than a design blocker. It does not claim acoustic acceptance or authorize merge. Audio renders wait until the checks in section 10 pass.
