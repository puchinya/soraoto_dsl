<!-- agent-doc-type: design -->
<!-- agent-doc-schema: 2 -->

# Issue #7 — Physical Model Revision v3 Design

- Status: Draft — final material design approval required before runtime changes
- Owning Issue: [#7](https://github.com/puchinya/soraoto_dsl/issues/7)
- PR: [#8](https://github.com/puchinya/soraoto_dsl/pull/8)
- Proposed normative owner: [Physical Model Revision v3 amendment](../../../../specs/plugins/dsp/super-synth/physical-model-v3-amendment.md)
- Proposed contract: [Issue comment #7569353198](https://github.com/puchinya/soraoto_dsl/issues/7#issuecomment-7569353198), SHA-256 `1e6be90aa0042ff39483ccd5252cf9cf68e40e1839cfaf159caddd87762964f4`

## Context and goals

The owner directed the work toward a physically structured model before further acoustic calibration and superseded the proposed 180-render A/B/AB campaign. The latest contract asks for complete specifications, architecture, and mathematical feasibility work without new acoustic renders. It allows one final approval of the complete material design before nontrivial runtime edits.

This draft captures the requested architecture and derives the local short-segment hammer closure. It also records failures for two tested one-pole fractional-delay coefficient policies and the unresolved sample-rate/capacity boundary. No runtime implementation choice is hidden in this document. Until the complete design is approved, v2 contact and bridge termination remain the current authority.

## Requirements traceability

| Proposed requirement | Design owner | Planned evidence |
|---|---|---|
| Correct engine-9 pitch conversion without changing other engines | `grand_midi_hz` native helper and `plugin.c` call sites | 89,001-point numerical check, all active lanes, octave neighbors, engine-2 pinned parity |
| Preserve v2 aggregate hammer contact and traveling-wave topology | per-voice string/contact gather and finish/scatter phases | contact energy identity plus actual active-lane closure tests |
| Support sub-sample hammer-side path without an explicit reduced string | local direct-feedthrough closure below | derived monotone root and full contact/filter energy ledger |
| Meet B=0/B>0 mode gates | fractional-delay and dispersion design | all active keys/lanes, fixed-end independent phase roots below 0.43 Fs |
| Use one reciprocal, passive shared board | instance-owned three-mode-zone port | midpoint energy identity, PSD/reciprocity, common-solve residual, coupled energy test |
| Couple sympathetic states passively | two instance-owned oscillators per inactive key | zero-level disconnection, relative-damper loss identity, held/release/return lifecycle |
| Keep radiation outside mechanical feedback | output-only modal observation and radiation weights | bit-identical mechanical traces under expression/level/pan/mix changes |
| Preserve bounded real-time behavior and historical data | versioned rev6 profile generation and fixed buffers | generated-schema validation, bounded cost/memory/import report, immutable rev5/frozen fixtures |
| Define supported rates and expression compatibility | owner decision required | complete rate matrix and output-semantics review before runtime work |

## Architecture

### 1. Engine-9 preparation

`plugin.c` resolves the corrected fundamental with an engine-9-only helper. Note preparation snapshots inharmonicity and unison, computes lane-specific strike positions, actual one-way length, passive loss coefficients, and dispersion coefficients, and stores them until the voice ends. No active string is retimed by later parameter changes.

The current source uses a one-sample geometry subtraction and clamps each segment into `[1.05, GRAND_SEG_MAX-2]`. The proposed recurrence removes that subtraction and never substitutes a clamped length. A prepared lane either has a validated passive representation inside the approved domain or fails closed.

### 2. Contact and traveling-wave segment

The v2 aggregate contact stays local to the hammer and preserves its nonlinear felt potential. Each active lane retains four directional traveling-wave segments. Segment ring shifts and allpass states are energy-bearing state. The bridge-side segment must provide at least one sample of causal separation for the shared board solve; the hammer-side segment may have a direct allpass term and is closed algebraically as follows.

For lane `i`, write the hammer-side return as

`a_i = c_i + q_i*out_a_i`,

where `c_i` contains only previously stored state and `q_i` is the direct coefficient through the fractional allpass, fixed passive loss, and stationary fixed-end reflection. Under the proposed sign convention, `-1 < q_i <= 0`. The v2 force scatter increments `out_a_i` by `F/(2Z)`, so

`V0(F) = V00 + F/(2Z^2) * sum_i(Z_i*q_i)`.

Substituting into the v2 relative velocity yields

`r(F) = v - V00 - F*beta`,
`beta = dt/(2m) + 1/(2Z) + sum_i(Z_i*q_i)/(2Z^2)`.

Because `sum_i(Z_i*q_i)` lies in `[-Z,0]`, `beta >= dt/(2m) > 0`. The force residual remains strictly increasing: increasing `F` reduces trial compression and relative velocity, which cannot increase the convex felt-gradient/loss right-hand side. Thus the short-side direct term does not require a global nonlinear solve. The same v2 scatter signs also preserve the contact energy identity; the ring, allpass, fixed-loss, board, and reset terms are accounted for below.

### String propagation and full energy ledger

Use the actual v2 contact scatter signs for every active string:

`out_a_i = b_i + F/(2Z)` and `out_b_i = a_i + F/(2Z)`.

With `V_s = V0 + F/(2Z)`, this gives

`sum_i Z_i*(out_a_i^2 + out_b_i^2 - a_i^2 - b_i^2) = F*V_s`.

The retained v2 contact identity is `delta_E_h + dt*F*V_s + D_contact = 0`, where `D_contact = dt*(F-G)*r >= 0`. Store each directional ring sample with energy weight `dt*Z_i`; the contact scatter then increases waveguide energy by `dt*F*V_s` and cancels the hammer/contact exchange exactly. The direct-feedthrough closure solves the force using these same outgoing-wave increments, so it does not alter the identity.

For each fixed one-pole loss section, use its zero-damping coefficients `a` and `h`, with `0 < a <= 1` and `0 <= h <= 1`. For input `x`, prior low-pass state `s`, and next state `s'`, define

`y = (1-h)*x + h*s`, `s' = (1-a)*s + a*x`.

For `h > 0`, its stored energy is `E_lp = dt*Z_i*(h/a)*s^2`, and the exact identity is

`x^2-y^2 = (h/a)*(s'^2-s^2) + h*(2-a-h)*(x-s)^2`.

The last term is nonnegative. When `h=0`, bypass the unused state. Apply the existing held/released time-normalized scalar attenuation `lambda` only after this fixed filter, with `0 <= lambda <= 1`; it contributes the additional nonnegative loss `dt*Z_i*(1-lambda^2)*y^2`. Each allpass lattice update preserves `x^2+s^2`, each exact integer ring shift is a permutation, and each fixed-end sign reflection preserves wave energy. Their only energy changes are the stated filter losses and boundary exchanges.

At the bridge, the string energy removed by scattering is `dt*(F_j^2/R_j + F_j*V_j)`. The reciprocal board changes by `dt*(sum_j F_j*V_j - sum_m d_m*u_mid_m^2)`, so the exchanged bridge work cancels and leaves nonnegative bridge resistance and board damping losses. A sympathetic oscillator with force `F_s=C*(w^T*V-u_mid)` receives power `F_s*u_mid`, while its reaction applies `-w*F_s` to the board; together these contribute `-dt*C*(w^T*V-u_mid)^2`, plus the oscillator's own nonnegative modal damping. Clearing any wave, contact, board, or sympathetic state removes its explicitly computed stored energy `E_discard >= 0`.

For a sample with no new strike initialization, the resulting complete ledger is

`delta_E_total + D_contact + D_string_filters + D_bridge + D_board + D_sympathetic + E_discard = 0`.

Here `E_total` includes hammer kinetic/felt potential, every directional ring and allpass state, each fixed loss-filter state, board modes, and sympathetic modes. A note-on initializes the hammer energy as an initial condition and is recorded separately. This derivation is a design identity; native coupled-energy, reset/steal, and float-rounding tests remain NOT RUN until final design approval.

For the rev5 geometry at MIDI 108, lane 2, 44.1 kHz x1, the fundamental-matched short-segment allpass coefficient is `a=0.310540`; with an ideal fixed-end sign its round-trip direct coefficient is approximately `q=-0.310540` before loss. At 48 kHz x2, the minimum short segment is 1.170 samples, so the proposed smoke domain does not require this same-sample closure. Lower supported rates still do.

### 3. Shared board port

The plugin instance owns the board modal states. Each retained mode contributes a rank-one reciprocal port `b_j*c_j*c_j^T` to a symmetric positive-semidefinite 3x3 admittance matrix. The implicit-midpoint derivation is specified in the linked draft amendment. All active voice bridge junctions and all sympathetic oscillators contribute affine terms to one right-hand side and one matrix for each internal sample.

The processing order is:

1. Gather every active voice's bridge incident waves and frozen bridge weights.
2. Form each voice's affine bridge force and each active sympathetic damper term.
3. Accumulate `p` and symmetric positive-semidefinite `K` in deterministic fixed storage.
4. Advance the board response `H,Y` and solve `(I+Y*K)V=H+Y*p` once in double precision.
5. Check finite pivots and a scaled residual <= `1e-10`; fail closed on invalid or ill-conditioned input.
6. Scatter every bridge port from the solved shared `V`, then advance modal state once.
7. Produce radiation from read-only midpoint modal velocities and separate gain/pan weights.

The bridge identity is `sum(Z_i*(a_i^2-b_i^2))=F_j^2/R_j + F_j*V_j`. The board identity is `deltaE=dt*(F^T*V-sum(d*u_mid^2))`. The common solve uses `K=sum_j k_j*w_j*w_j^T` with positive `k_j`, plus the nonnegative sympathetic damper terms, so the same `F^T*V` exchange appears at both ports. Combined with the preceding ring/filter/contact ledger and explicit reset/steal storage, this specifies the complete global energy account. The derivation still requires native coupled-energy and float-rounding tests before it can pass runtime verification.

### 4. Provisional profile projection

The old board modal frequency/Q and size mapping are retained. For each old drive vector `w=(zone_b,zone_m,zone_t)` and legacy return vector `r=(feedback_b,feedback_m,feedback_t)*feedback_scale`, project to the reciprocal rank-one residue:

`alpha = max(0, dot(w,r)/dot(w,w))`,
`c = sqrt(alpha*omega)*w`.

If `w=0`, set `alpha=0` and `c=0`. A zero result is reported as a disconnected mode; do not manufacture a mobility. This is an orthogonal projection from a microphone-derived proxy, not a mechanical measurement. It is a provisional deterministic migration only and cannot claim calibrated physical values.

Keep rev5 authoring and generated fixtures unchanged. A proposed rev6 profile contains complete normalized mechanical coupling and separate radiation fields. The generator rejects missing, nonfinite, negative, or inconsistent fields; there is no C fallback. A complete migration report must enumerate zero residues and numerical ranges before the owner approves the design.

The deterministic inventory of the current 24-mode rev5 profile reports six zero residues (modes 19–24), retained as disconnected modes, with `alpha` in `[0, 0.000616251126993]`, `c` components in `[0, 1.96633295925]` across size scales `[0.88, 1.12]`, and rank-one residue entries in `[0, 0.000525236712]`. The source SHA-256 is `df80ba0cfb8a4f0c879335236f33bcb09393e1fd7053728ebd46419001cff6ba`. The full 24-row reproducible inventory and script are in the private [Issue #7 physical-model v3 evidence folder](https://drive.google.com/drive/folders/1CKQSy67gbPUwtCyjH6sKc4HvJzdrqjy6). This calculation does not change rev5 or claim measured mobility.

### 5. Sympathetic states and lifecycle

Each inactive key owns two normalized passive oscillators with frequencies from the approved B mapping. For normalized sympathetic level `ell`, positive key mobility `mu_key`, and active string impedance sum `Zsum`, set `C=ell*mu_key*Zsum/2` per oscillator. `ell=0` makes each damper exactly zero, so its contributions to common-solve `p` and `K` are exactly zero and the oscillators are disconnected from the board. Their own states and nonnegative damping continue without driving the board. A relative-velocity damper `Fs=C*(w^T*V-u_mid)`, `C>=0`, reduces to `Fs=(C/(1+C*b))*(w^T*V-h)`. Its force and nonnegative dissipation enter the common solve. A key with any active voice, including release, resets and disables both oscillators; returning to inactivity starts from zero state. This avoids double counting but intentionally remains a reduced approximation rather than exact 88-key string geometry.

Board, voice, size-change, profile-reset, retrigger, and steal transitions must account for discarded stored energy. Existing event/RNG ordering must be unchanged. The engine-2 and non-grand paths keep their existing processing order.

### 6. Radiation and expression boundary

Mechanical drive and return exclude per-note expression, envelope, level, gain, pan, soundboard mix, noise, and final output processing. Hammer launch/hardness and physical damping/pedal controls remain on the mechanical side. The board observation is shared. Consequently, a shared tail cannot be multiplied by one voice's current expression after the voices have coupled.

The proposal keeps shared master/mix/stereo output processing and applies per-note expression/envelope/level only to direct acoustic observation. This is an intentional engine-9 behavior change from the current `voice_amp`-scaled board drive. It requires owner approval as one part of the complete design.

## Data flow and ownership

| Data | Owner | Lifetime |
|---|---|---|
| Authored rev5 values and proposed rev6 profile values | `presets.json` | Versioned product source; rev5 immutable |
| Schema validation and generated constants | `wasm/cmake/super_synth_metadata.py` and generated profile header | Build time; complete profile required |
| Corrected pitch, lane geometry, dispersion/loss caches | engine-9 note preparation in `plugin.c` | Prepared note through release |
| Four waveguide directions, hammer/contact state | voice state in `plugin.c` and freestanding math helpers | Active grand voice |
| Board modes and sympathetic oscillators | plugin-instance state | Until reset/profile-size commit |
| 3x3 assembled system | fixed stack/instance scratch storage | One internal sample; no allocation |
| Radiation weights and output mix | output stage | Read-only observation; never returned to mechanics |
| Frozen C08/Stage3D/reference artifacts | existing immutable stores | Read-only; not v3 acceptance |

Runtime helpers are planned in `grand_passive_board_math.h`, `grand_dispersion_math.h`, and the existing v2 contact helper. The voice render loop must be split into a deterministic gather/prepare phase and a finish/scatter phase; a non-grand voice still follows its existing path. No new public export, import, runtime allocation, or persistent Plugin state is introduced.

## Mathematical feasibility snapshot

The calculation is reproducible with the ignored local script `.agent-state/issues/7/physical-model-v3-design-review/fractional_delay_feasibility.py`. It uses the rev5 strike/unison constants, current active string-count transitions, ideal fixed ends, `B=0`, and one first-order allpass per non-integer segment. It compares the current DC-maximally-flat coefficient `(1-d)/(1+d)` with the coefficient phase-matched at `f1`; for each policy, the common one-way length is solved so the fundamental is exact. Independent roots satisfy

`omega*(integer_short + integer_long) + phase_short(omega) + phase_long(omega) = n*pi`,

for modes 2–8 below `0.43*Fs`. No audio or WASM was loaded or rendered.

| Host rate | Oversampling | Internal Fs | Nominal shortest segment | Nominal largest segment | Worst B=0 mode error (fundamental / DC) | Capacity |
|---:|---:|---:|---:|---:|---:|---|
| 44.1 kHz | x1 | 44.1 kHz | 0.538 | 674.3 | 138.32¢ / 137.11¢, MIDI 106/lane 2/n=5 | within |
| 44.1 kHz | x2 | 88.2 kHz | 1.075 | 1,348.6 | 63.40¢ / 63.42¢, MIDI 108/lane 1/n=8 | within |
| 44.1 kHz | x4 | 176.4 kHz | 2.150 | 2,697.1 | 7.78¢ / 7.78¢, MIDI 108/lane 1/n=8 | within |
| 48 kHz | x1 | 48 kHz | 0.585 | 733.9 | 129.52¢ / 129.04¢, MIDI 107/lane 2/n=5 | within |
| 48 kHz | x2 | 96 kHz | 1.170 | 1,467.8 | 42.02¢ / 42.01¢, MIDI 108/lane 0/n=8 | within |
| 48 kHz | x4 | 192 kHz | 2.341 | 2,935.7 | 5.82¢ / 5.82¢, MIDI 108/lane 0/n=8 | within |
| 96 kHz | x1 | 96 kHz | 1.170 | 1,467.8 | 42.02¢ / 42.01¢, MIDI 108/lane 0/n=8 | within |
| 96 kHz | x2 | 192 kHz | 2.341 | 2,935.7 | 5.82¢ / 5.82¢, MIDI 108/lane 0/n=8 | within |
| 96 kHz | x4 | 384 kHz | 4.681 | 5,871.3 | 0.65¢ / 0.65¢, MIDI 108/lane 1/n=8 | exceeds 4094 |
| 192 kHz | x1 | 192 kHz | 2.341 | 2,935.7 | 5.82¢ / 5.82¢, MIDI 108/lane 0/n=8 | within |
| 192 kHz | x2 | 384 kHz | 4.681 | 5,871.3 | 0.65¢ / 0.65¢, MIDI 108/lane 1/n=8 | exceeds 4094 |
| 192 kHz | x4 | 768 kHz | 9.362 | 11,742.7 | 0.08¢ / 0.08¢, MIDI 108/lane 2/n=8 | exceeds 4094 |

The proposed 48 kHz x2 smoke case already fails the 15-cent B=0 mode gate under both tested coefficient policies, even though every nominal segment is causal. At 8001 Hz host x1, the 0.43 Fs cutoff is 3440.43 Hz, MIDI 105–108 have fundamentals above it, and the shortest bridge-side segment among keys below the cutoff is 1.058925 samples (MIDI 104/lane 1). Full MIDI 108 coverage at that cutoff needs at least 9734.9 Hz internal Fs.

At MIDI 21 / lane 0, the 4094-sample capacity is reached near 267758.3 Hz internal rate. This follows from `4094*2*f_MIDI21/(1-strike_bass)`. The 384 kHz and 768 kHz rows therefore cannot be represented by the current fixed ring. The direct-feedthrough closure can handle the short segment but cannot fix a long ring overrun.

These results falsify the two tested single first-order delay coefficient policies. They do not prove that every passive fractional-delay design fails. However, the owner contract currently does not select a higher-order representation, a capacity/rate boundary, or behavior for full-key rates below the 0.43 Fs limit. Implementation is blocked until those choices meet the fixed gates and receive one consolidated approval.

### Exploratory second-order fractional-delay candidate (B=0 only)

A separate zero-render scan in `fractional_delay_order2_qualified_feasibility.py` tested a strictly stable second-order allpass factorization. For each active lane and each listed internal rate, it independently searched `k_short` and `k_long`, re-solved the shared one-way length to match the fundamental, and evaluated modes 2–8 below `0.43*Fs`. The coarse `k` grid is 0.00–0.90 in 0.05 steps, followed by a local two-parameter refinement. Both geometric segments must be at least one sample, and the larger segment must fit the existing 4094-sample capacity.

| Internal Fs | Shortest segment | Largest segment | Lanes within 15¢ | Worst lane/mode | Worst error |
|---:|---:|---:|---:|---|---:|
| 88.2 kHz | 1.0752 | 1,348.6 | 222/222 | MIDI 107 / lane 1 / mode 8 | 7.6656¢ |
| 96 kHz | 1.1703 | 1,467.8 | 222/222 | MIDI 107 / lane 1 / mode 8 | 5.4867¢ |
| 176.4 kHz | 2.1504 | 2,697.1 | 222/222 | MIDI 108 / lane 0 / mode 8 | 0.3053¢ |
| 192 kHz | 2.3405 | 2,935.7 | 222/222 | MIDI 104 / lane 2 / mode 8 | 0.2557¢ |
| 267 kHz | 3.2548 | 4,082.4 | 222/222 | MIDI 105 / lane 2 / mode 8 | 0.1077¢ |
| 384 kHz | 4.6809 | 5,871.3 | not evaluated | fixed-capacity overflow | ineligible |

The scan reproduces the 96 kHz one-pole DC baseline error of 42.0087¢ at MIDI 108/lane 0/mode 8 when `k_short=k_long=0`. The geometric constraints alone imply a necessary internal-rate window of approximately 82,032.6–267,758.3 Hz for this one-sample-per-segment realization. Those endpoints are not an approved host-rate/oversampling policy, and the five passing points do not establish behavior between points. The fitted coefficients vary by lane and rate; no approved interpolation or coefficient-generation rule has been chosen. This scan is B=0 only: it does not pass the required B>0 modal gate. The candidate therefore remains exploratory and does not replace the unresolved fractional-delay design or authorize implementation.

Reproduction report, source, result JSON, and readback manifest are in the private [second-order candidate evidence folder](https://drive.google.com/drive/folders/1XY7glj3ekzv9ZS2pYPTV1i9K8lXr-8Oe). The folder and all five files were read back through the local Drive sync and Drive metadata; size and SHA-256 matched, with `shared=false`.

A bounded C8 B>0 probe then jointly searched the two-section dispersion coefficient and both fractional-delay fit parameters at 96, 176.4, and 192 kHz. Its best local-grid errors were 426.609¢, 70.780¢, and 80.104¢ respectively, so none met 15 cents. This is a finite local search for MIDI 108/lane 0 (`B=0.017716`), not proof that every passive design fails; the full-key/full-rate B>0 gate remains open. Its script, JSON, report, and manifest are in a separate private [C8 B>0 evidence folder](https://drive.google.com/drive/folders/1Zr1yhHQI8ryplxGlsusMXMg9L8vxCDO8).

An expanded finite scan tested 2, 4, and 8 dispersion sections at 96 and 267 kHz. All six local-search results were above 15 cents (range 121.729–515.384¢). This still covers only C8/lane 0 and two discrete rates; it does not prove general infeasibility. The expanded script, JSON, report, and manifest are in a separate private [expanded C8 scan folder](https://drive.google.com/drive/folders/1YI11IMuww8y2CSCxz16CxESb0dOxjFYd).

## Failure handling

Fail closed on invalid profiles, nonfinite values, nonpositive impedance, invalid geometry, missing target roots, excessive modal error, singular or ill-conditioned shared solve, or an energy-balance failure. Do not use output clipping or a hidden fallback model to pass a gate. A global board solve failure clears grand shared state under the existing guard and is not accepted as successful output.

Do not clamp inactive board modes to another frequency; omit modes above the specified cutoff at cache rebuild. Do not increase the fixed waveguide capacity or silently reduce oversampling. The exact supported rate set and externally observable failure mode remain unresolved.

## Alternatives considered

- **Single first-order fractional allpass per segment:** both DC-maximally-flat and fundamental-phase-matched policies miss the 15-cent gate in 44.1/48 kHz x1/x2 cases, including 48 kHz x2 smoke.
- **Causal minimum one sample on every segment:** cannot represent the observed 0.538-sample 44.1 kHz x1 path and changes the speaking length. Rejected by the current contract.
- **Reduced short-string fallback:** changes contact and state representation and is explicitly rejected by the owner contract.
- **Silent delay clamp or oversampling downgrade:** hides an unsupported state and is explicitly forbidden.
- **Increase fixed ring capacity:** conflicts with the no-capacity-increase boundary and changes instance memory.
- **Use board radiation/expression gain as compensation:** puts output processing in the mechanical loop and violates reciprocal energy accounting.
- **Empirical tuning against audio:** outside the physical-model-first contract and acoustic-render prohibition.

No replacement fractional-delay architecture is selected in this draft.

## Verification strategy

After approval, execute in this order:

1. Reproduce and extend the zero-render feasibility calculation over the fully declared host-rate/oversampling domain, active keys/lanes, B=0, baseline B, snapshot endpoints, and exact candidate fractional-delay realization. Missing roots, capacity overflow, or any error above 15 cents stops integration.
2. Test actual `grand_midi_hz` code at 89,001 pitches, 222 lane inputs, octave-neighbor floats, monotonicity, and <=0.01-cent error. Verify engine 2 source behavior and pinned PCM if its frozen budget permits.
3. Native board tests: analytic mode decay/impulse, reciprocal PSD transfer, positive-resistance one/two/three-string scattering, midpoint identity, allpass/delay/loss storage, short-segment nonlinear closure, sympathetic dissipation, zero input, order permutation, reset/steal/size-change energy accounting, and invalid inputs. Require double scaled solve residual <=1e-10 and float cumulative excess <=2e-5 of injected plus initial energy (energy floor 1e-9).
4. Actual string tests across the approved domain: all active keys/lanes, independent mode roots, no missing/half-integer modes, held/release/pedal/retrigger/steal/reset, and exact expression/output mechanical-trace isolation.
5. Only if every smoke-domain math and structural gate passes, run the fixed diagnostic/production WASM synthetic matrix at 48 kHz x2, MIDI 30/36/60/84/105/108, velocities .25/.90, 128-frame blocks, 1.6 seconds, note-off at .60 seconds: at most 24 started executions, no retry.

No audio acceptance, acoustic fitting, C08/reserve, Stage 3/4, full CTest, or merge is part of this design draft. All unrun checks must remain explicitly NOT RUN.

## Reviewer Checklist before implementation

- [ ] One approved design states the complete supported host-rate and oversampling domain, full-key cutoff semantics, failure behavior, and fixed-capacity boundary.
- [ ] A passive fractional-delay realization is specified for every segment length in that domain; its B=0 and B>0 mode errors pass <=15 cents for every required root below 0.43 Fs.
- [ ] The short-segment direct-feedthrough closure is checked against the actual v2 contact scatter sign and filter ordering, and the full ring/allpass/loss/contact energy identity is derived.
- [ ] The corrected pitch helper is engine-9-only and the exact implementation call sites include sympathetic and diagnostic coherent branches.
- [ ] The board midpoint state convention, units, rank-one residues, PSD matrix, force signs, common solve, and global energy ledger agree across specification and tests.
- [ ] Projection-generated zero residues and field ranges are enumerated; no measured-mobility claim is made for the old microphone-derived proxy.
- [ ] Rev5 and every frozen/source-pinned reader remain byte-identical; rev6 generation validates complete fields without fallback.
- [ ] Sympathetic zero-level, active-key exclusion, release, return-to-inactive, and discarded state energy are specified.
- [ ] Expression, envelope, level, pan, mix, noise, and output processing boundaries are explicit; the shared-tail behavior change has owner approval.
- [ ] Fixed memory, per-sample work, note-prepare search cost, SIMD behavior, and all invalid-state guards fit the existing real-time contract.
- [ ] Verification lists PASS/FAIL/BLOCKED/NOT RUN without treating smoke builds as acoustic behavior or acceptance.
- [ ] No acoustic render, C08/reserve, Stage 3/4, unrelated cleanup, or merge enters this scope.

## Document impact

- Specification: this draft amendment; it remains non-authoritative until approved.
- Design: this draft; it does not authorize runtime edits.
- Status: the SuperSynth status document records the exact current phase, static feasibility, and unrun work only.
