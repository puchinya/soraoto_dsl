<!-- agent-doc-type: design -->
<!-- agent-doc-schema: 2 -->

> This 2026-12-12 proposal is superseded for review by [the zero-audio mathematical successor package](physical-model-v3-review-7662037003.md). Its 19-mode cap, recurrence/contact details, rate cutoff, and residue ranges are withdrawn from the current candidate. This file is retained as historical draft only; neither it nor the successor authorizes runtime work before one consolidated owner approval.

> Superseded for owner review by [the key-owned modal bank design](physical-model-v3-final-design.md). This file is kept as historical evidence.

# Issue #7 — Physical Model Revision v3 Design

- Status: Draft decision package; owner approval is still required before runtime changes
- Owning Issue: [#7](https://github.com/puchinya/soraoto_dsl/issues/7)
- PR: [#8](https://github.com/puchinya/soraoto_dsl/pull/8)
- Proposed normative owner: [Physical Model Revision v3 amendment](../../../../specs/plugins/dsp/super-synth/physical-model-v3-amendment.md)
- Canonical contract: [Issue comment #7593892922](https://github.com/puchinya/soraoto_dsl/issues/7#issuecomment-7593892922), SHA-256 `1e6be90aa0042ff39483ccd5252cf9cf68e40e1839cfaf159caddd87762964f4`
- Reviews addressed: [#7637397096](https://github.com/puchinya/soraoto_dsl/pull/8#issuecomment-7637397096), [#7646922756](https://github.com/puchinya/soraoto_dsl/pull/8#issuecomment-7646922756)

## Context and goals

Use one all-key, fixed-interface stiff-string modal model with a moving bridge constraint, up to 19 modes per active string, one reciprocal three-zone board, and one joint solve for every simultaneous hammer contact. The proposed engine-9 model retains no traveling-wave segment, fractional delay, dispersion allpass, per-note fallback, or runtime topology switch. The saved waveguide scans do not qualify B>0 and cannot justify a hybrid crossover. The modal topology changes the prior contract's explicit fallback prohibition, so this proposal does not authorize implementation until the owner approves the complete package once.

The selected mode count is derived from the worst-case B=0 mode count under the proposed rate domain, not an audio score: at 192 kHz internal rate the C8 limit `0.43 Fs` includes the 19th B=0 harmonic and excludes the 20th. The proposed fixed modal storage and operation bounds are listed below. No runtime timing claim has been established.

## Requirements traceability

| Proposed requirement | Design decision | Evidence required after approval |
|---|---|---|
| Correct engine-9 pitch and preserve other engines | Engine-9-only `grand_midi_hz`; no shared pitch helper change | 89,001-point helper check, all lane inputs, engine-2 parity |
| Preserve stiff-string targets across rate domain | Closed-form 19-mode B-law targets and per-rate discrete poles | Every legal integer host/internal rate and B=0/profile endpoints |
| Couple a moving bridge passively | Fixed-interface modes plus lifting coordinate and shared zone vector | SPD M/K, PSD D, coupled eigenvalues and reciprocal port tests |
| Preserve hammer energy law | v2 convex felt potential with modal contact participation | Independent joint-contact solve and discrete energy identity |
| Bound rate, memory, and work | Proposed exact rate rule, fixed 640-float voice bank, 8-step solve | Linked WASM memory and worst-case timing after approval |
| Separate mechanics from output controls | Output-only master/per-note gain and radiation controls | Identical mechanical traces under output-control changes |
| Preserve historical evidence | Keep old JSON/profile snapshots immutable; attach correction overlay | Hash readback and document/source impact audit |

## Architecture

### Scope and rate proposal

The proposal affects only `concert_grand` / engine 9. It keeps engine ID 9, Plugin ABI, public parameter IDs/ranges, presets, 32-voice limit, and allocation-free processing. It does change the engine-9 string representation, rate policy, shared-tail gain behavior, and old profile interpretation. Engine 2, other engines, Stage3D snapshots, rev5 source data, frozen evidence, and historical reports remain untouched.

Proposed domain:

- Integer `Fs_host` in `[9742, 192000]` Hz.
- Requested `O ∈ {1,2,4}` with `Fs_internal=O*Fs_host <=192000` Hz.
- No host rate or oversampling downgrade, clamp, or table interpolation. `oversample` id 46 is non-automatable and latched at the next process block; `dsp_init` establishes host rate and clears engine-9 state.
- Unsupported combinations produce zero engine-9 output, clear its mechanical state with stored energy counted as discarded, and enter the existing invalid-state guard. The ABI has no setup-error return; no ABI change is proposed.
- Retain target mode `n` only if `f_n < min(0.43*Fs_internal, Fs_host/2)` and `n<=19`. The output decimator still needs a separate transient anti-alias test.

At the legal `piano_string_unison=1.0` maximum, the highest C8 lane is `4188.945687642309 Hz`. The lower bound is therefore `ceil(4188.945687642309/0.43)=9742` Hz; the host Nyquist constraint alone would be `ceil(2*4188.945687642309)=8378` Hz. The tighter internal modal cutoff is used. These limits narrow existing host behavior and require owner approval. All coefficients are derived for the actual integer rate; there is no rate-grid interpolation. A block-boundary rate/factor change rebuilds pole coefficients and clears only modes removed by the new cutoff, accounting for their energy.

### String basis and physical parameters

For each prepared lane `i`, preserve its corrected pitch, unison offset, physical strike position, and parameter snapshot. Use only the engine-9 `grand_midi_hz(float)` conversion from Issue #7 addendum #7539585054; do not alter shared `fast_exp2`, `midi_hz`, `cents_factor`, filter tracking, or another engine.

The current rev5 dimensionless profile estimate becomes

`B_i = interpolated_profile_inharmonicity_b * note_snapshot / 0.06597007256584347`.

This B is a provisional microphone-derived estimate, not SI identification. `f1_i` is the corrected speaking fundamental and `f0_i=f1_i/sqrt(1+B_i)` is the unstiffened-string fundamental. Set

`f_n_i = n*f1_i*sqrt((1+B_i*n*n)/(1+B_i))`, for `n=1..19`.

These are fixed-boundary Euler–Bernoulli targets. `B=EI*pi*pi/(T*L*L)`. With positive lane impedance `Z_i`, set `c_i=2*L_i*f0_i`, `mu_i=Z_i/c_i`, `T_i=mu_i*c_i*c_i`, and `EI_i=B_i*T_i*L_i*L_i/(pi*pi)`. These quantities preserve the target frequency ratios but are normalized while `Z_i` lacks measured SI provenance. The old arbitrary dispersion coefficients are not reused.

At B=0 and maximum rate, the mode count is 19 at C8; for positive B, the same cutoff retains fewer high modes. There is no root search, so the fixed-boundary candidate has no numerical phase roots or extra allpass roots. The generalized eigensystem of the assembled truncated string/board system is still enumerated and compared with the declared component targets; coupling-induced shifts are reported, not mislabeled as fixed-string errors. Modes above `n=19` or the cutoff are omitted and make no physical claim.

### Moving boundary and collocated ports

For one lane use fixed-interface shapes `phi_n(x)=sin(n*pi*x/L)` plus one lifting shape `ell(x)=x/L`:

`u(x,t)=sum(n=1..N, q_n(t)*phi_n(x)) + q_b(t)*ell(x)`,
`q_b(t)=w^T*x_board(t)`.

For the full shapes `psi_a ∈ {phi_1..phi_N,ell}`, form

`M_ab=integral_0^L mu*psi_a*psi_b dx`,
`K_ab=integral_0^L (T*psi'_a*psi'_b + EI*psi''_a*psi''_b) dx`.

For the sine/lifting pair, `M_nn=mu*L/2`, `M_n,b=mu*L*(-1)^(n+1)/(n*pi)`, `M_b,b=mu*L/3`, `K_nn=T*n*n*pi*pi/(2*L)+EI*n^4*pi^4/(2*L^3)`, `K_n,b=0`, and `K_b,b=T/L`. Apply the same bridge zone vector `w` to boundary displacement and conjugate force. Assemble the three-zone board with these terms so the complete M and K are symmetric positive definite. Damping is assembled from nonnegative loss terms and is symmetric positive semidefinite. The fixed-end sine basis alone is insufficient because it gives no bridge motion or force coupling.

An energy-normalized modal coordinate uses Hamiltonian `E=0.5*(v^T M v+q^T K q)`. A bridge port contributes equal and opposite work `F_b*v_b` to string and board. Its force and velocity use the same lifting vector and `w`; no independently fitted return gain may break reciprocity. `Z_i` is used only to derive normalized `mu_i,T_i`, not as an additional `1/(2Z)` contact or bridge term.

### Discrete poles, loss and passivity

For each isolated component target `f_n` below the cutoff and continuous `Q>0.5`, set

`f_d=f_n*sqrt(1-1/(4*Q*Q))`, `r=exp(-pi*f_n/(Q*Fs_internal))`, `z=r*exp(i*2*pi*f_d/Fs_internal)`.

Map its desired stable discrete pole back through the inverse bilinear transform `s=2*Fs_internal*(z-1)/(z+1)`. For any positive normalization mass `m`, choose `d=-2*m*Re(s)` and `k=m*abs(s)^2`. Then `d>=0`, `k>0`, and the trapezoidal update reproduces the desired pole. At `Q→∞`, this is the explicit prewarp `omega_c=2*Fs_internal*tan(pi*f_n/Fs_internal)`. `f_n` means undamped natural frequency, `f_d` the continuous damped frequency, and Q the continuous pole Q. Use one shared step size and reciprocal port scale for string, board, and sympathetic modes. The isolated pole formula alone is not evidence that the coupled eigenvalues remain exact; test the actual coupled poles and port admittance at every supported rate and board-size endpoint.

Do not carry the old waveguide LP state into the modal recurrence. For decay migration only, evaluate each implemented termination transfer as `H_e(z)=g_e*((1-h_e)+h_e*a_e/(1-(1-a_e)z^-1))*A_e(z)`, where `g_e` is the held/released gain and the actual allpass is `A_e(z)=(z^-1-a_disp)/(1-a_disp*z^-1)`. This follows the implemented updated-state LP recurrence. The allpass magnitude is one. Let `rho_n=|H_agraffe(e^jΩ_n)*H_bridge(e^jΩ_n)|` at `Ω_n=2*pi*f_n/Fs_internal`, per one fundamental circulation. For `0<rho_n<1`, map the decay rate to `Q_n=-pi*f_n/(f1*ln(rho_n))`; `rho_n=1` is undamped. `Q<=0.5`, a nonfinite value, or invalid profile fields fail closed until a real-pole model is separately approved. This mapping is a provisional decay hypothesis, not a claim that microphone-derived losses are physical measurements. No dispersion phase is used to move `f_n`; stiffness is represented by B and the modal frequencies.

For any sample, the linear network uses one trapezoidal step:

`q1-q0=dt*v_mid`,
`M*(v1-v0)/dt + D*v_mid + K*q_mid = G*F_contact + F_external`.

The v2 unilateral felt potential is retained. For compression `delta=max(0, relative hammer/string displacement at x_h)`, use its discrete gradient so `U(delta1)-U(delta0)=F_mid*(delta1-delta0)`. Scatter the same contact force through the collocated hammer and string participation vector. Positive-semidefinite D makes dissipation nonnegative. Summing the discrete identities cancels all internal contact and bridge work; the ledger includes hammer kinetic/felt energy, string/board/sympathetic energy, damping, and explicit discarded energy on reset, retrigger, steal, rate/mode rebuild, release return, size change, or invalid-state clear. The old waveguide-specific short-segment feedthrough closure is retired because the selected model has no delay line; its `q` and `1/(2Z)` equations are not reused.

### Joint contact and shared board solve

At most 32 active voices can contact simultaneously. Each voice's hammer contacts its 1–3 active string lanes at the same physical position; these local string blocks remain independent except through the three board coordinates. Eliminate the linear modal blocks to a diagonal local contact compliance plus a board correction of rank at most three. One semismooth Newton iteration therefore evaluates at most 32 scalar contact residuals and one 3x3 board solve. Cap at eight iterations, use scaled residual `<=1e-10`, and fail closed on nonconvergence. Never update voices sequentially. Native independent-solve comparison, contact energy identity, and contact-state lifecycle remain untested.

The board remains one reciprocal three-zone mechanical system. The rev5 projection is provisional: `alpha=max(0,dot(w,r)/dot(w,w))`, `c=sqrt(alpha*omega_c)*w`, with the same `c` at both ports and zero `w` producing zero residue. Its 24-row inventory has six disconnected mechanical modes (19–24), despite nonzero legacy radiation gains. They remain unexcited and contribute no forced board response; this is an explicit calibration gap. Rev5 and its microphone-derived source remain immutable, and no residue is fabricated. Complete rev6 physical fields and provenance are still required before any runtime work.

Keep two passive sympathetic oscillators per inactive key, with frequencies from the same provisional B map and target-pole mapping. For oscillator velocity `u_mid`, board velocity `w^T*v_board`, and `C>=0`, use `F_s=C*(w^T*v_board-u_mid)`, scatter `-w*F_s` to the board and `+F_s` to the oscillator, and account for `dt*C*(w^T*v_board-u_mid)^2` as nonnegative loss. Eliminate the passive oscillator to the common board solve with its matching discrete mobility and free term. A key with a held or releasing engine-9 voice clears and disables its sympathetic state; return to inactivity begins from zero and records discarded energy. Sympathetic level zero gives exactly zero coupling and zero board force. Board-size coefficient updates occur at the next block boundary and record any discarded state energy.

### Control and compatibility decision

The exact proposed engine-9 behavior is:

| Control | Proposed behavior | Change/evidence |
|---|---|---|
| `master_gain` id 1 | Output-only gain on direct plus board radiation; zero mutes output while mechanics continue. | Mechanical trace must not change. |
| `voice_gain` id 2, per-note expression, amp envelope ids 16–19, per-note amplitude modulation | Scale that note's direct string/contact observation only; never scale shared force or board tail. | Current code includes expression, envelope, and voice gain in board drive; this is an observable compatibility change. |
| `piano_soundboard_size` id 74 | Changes physical board coefficients, committed at block boundary. | Record energy discarded by rebuild. |
| `piano_soundboard_mix` id 75 | Output-only board radiation gain; zero leaves board mechanics running. | Mechanical trace must not change. |
| `piano_sympathetic` id 76 | Nonnegative mechanical coupling; zero disconnects exactly. | Test zero-level and active/release/return lifecycle. |
| `piano_string_damping` id 71, pedals | Nonnegative loss and note lifecycle. | Preserve held/release/sustain/sostenuto semantics. |
| `piano_string_unison` id 72, `piano_inharmonicity` id 73, hammer hardness id 69, strike position | Physical geometry, dimensionless B hypothesis, and contact excitation. | Test basis participation and contact energy. |
| pan id 39, piano stereo width id 77, output filters and generic output noise | Output-only; no return to mechanical network. | Mechanical trace must not change. |
| `piano_hammer_noise` id 70 | Direct impact radiation only; no random mechanical force. | Mechanical trace must not change. |

The shared board tail remains audible after one note's envelope or voice gain reaches zero, until its physical decay ends. Master mute and board radiation mix mute output without stopping the mechanical state. These are owner decisions inside the single package, not runtime changes made by this review.

### Fixed resource and work bounds

No waveguide is retained, so the existing `3 lanes * 4 directions * 4096 floats = 49,152 floats/voice` grand ring arena is removed rather than increased. Reserve a fixed `640 floats/voice` modal bank: 114 dynamic state floats (`3*19*{q,v}`), 513 per-mode coefficient floats (`3*19*9`: mass, stiffness, damping, pole radius, pole cosine, pole sine, strike participation, bridge-lift mass term, radiation observation weight), and 13 lane/header floats (three mode counts, three B snapshots, three f1 values, three lengths, and the lane count). The bridge-zone weights are derived from the existing key/profile data at the block boundary and are not stored per mode. For 32 voices this is 20,480 floats / 81,920 bytes. Use fixed instance arrays only; no heap and no shared voice storage.

The design budget also reserves 288 floats / 1,152 bytes for 24 board modes (`2` state + `10` coefficients each), 1,936 floats / 7,744 bytes for 88 keys × 2 sympathetic modes (`2` state + `9` coefficients each, including the three-zone port vector), and 304 floats / 1,216 bytes for 32-contact plus 3x3 fixed solver scratch. These proposed model pools total 92,032 bytes, excluding the existing `Voice` records, unrelated engines, compiler/runtime data, and test diagnostics. Removing the four grand ring arrays releases 6,291,456 bytes, for a modeled net reduction of 6,199,424 bytes before compiled-layout details. A linked WASM memory/map readback is still required after approval and before claiming the compiled total.

Worst case is 32 voices × 3 strings × 19 modes = 1,824 mode updates per internal sample, or 350.208 million at 192 kHz. A contact sample additionally has at most 1,824 modal projection terms to prepare and 1,824 force-scatter terms (each 350.208 million MAC/s at 192 kHz), 32 residual evaluations × eight iterations, and eight 3x3 solves. Board and sympathetic caps are 24 and 176 oscillator updates per internal sample. These are deterministic loop bounds, not a CPU deadline pass; target runtime measurements are NOT RUN.

## Data flow and ownership

| Data | Owner and lifetime |
|---|---|
| Rev5 source and provisional B/loss inputs | Existing preset profile; immutable until a separately approved rev6 migration |
| Corrected pitch, B snapshot, strike position, modal poles and coefficients | Engine-9 voice bank, prepared at note-on and rebuilt at an approved rate/block boundary |
| Modal displacement/velocity and hammer/contact state | Fixed per-voice storage through release; explicitly cleared on steal/reset/failure |
| Board modes and three-zone residues | Plugin-instance state through reset or board-size commit |
| Sympathetic modes | Two fixed oscillators per inactive key; cleared while a same-key voice is held or releasing |
| Contact Newton residual/compliance and 3x3 solve | Fixed plugin-instance scratch, reused once per internal sample |
| Radiation gains, pan, filters, output mix | Output stage only; never feed the mechanical network |
| Historical C08, reference and prior reports | Immutable read-only evidence |

## Alternatives considered

- A one-pole fractional allpass is rejected as the selected design because the declared B=0 cases fail the unchanged 15-cent gate.
- The finite second-order allpass scans are retained as historical feasibility evidence only. Their B=0 points do not prove behavior between rates, while saved C8 B>0 candidates fail or have invalid f1 geometry; they do not qualify a production realization.
- Adding more equal-section coefficients or re-running grids is not selected. The latest review requests an architecture decision, and more counts would not resolve the physical section convention, exact loss model, and full-rate domain.
- A register split or per-note fallback is not selected because no low-register passive B>0 realization has passed the full domain. It would add a topology crossover without evidence.
- Silent rate clamping, oversampling downgrade, delay clamp, and capacity growth are rejected. The proposed rate rule is explicit and remains subject to one owner decision.

## Failure handling

Reject unsupported host/internal-rate pairs, missing or nonfinite profile coefficients, `B<0`, nonpositive mass/tension, a non-SPD assembled M/K, non-PSD damping, invalid discrete poles, singular board/contact systems, contact residual above `1e-10`, failed energy identity, or nonfinite state. For engine 9, output zero and clear affected mechanical states while recording their stored energy as discarded. Do not clamp the frequency, substitute another rate, lower the mode count outside the declared cutoff, switch to a waveguide, or continue with a partial solve. The ABI does not expose setup errors; a host-readable failure code would require a separate contract.

## Evidence and correction

The historical JSON at SHA-256 `da881d3edeee7b760179e28581b3226273619f0be2a495bc1dfcc51d18d78fe2` remains immutable. Its saved C8/lane-0 B>0 coefficients were re-solved without another search using the saved phase equation. The 96 kHz rows with 2/4/8 dispersion sections have actual `f1` errors `+1.877910946999`, `+2.563317642204`, and `+3.825029446478` cents; all fail the 0.1-cent gate. The 267 kHz rows pass only that recomputed f1 check; their other modal errors and the convention, loss, and extra-root concerns remain open. The diagnostic half-round-trip split is recorded separately and does not choose a physical convention. The JSON's top-level `search.dispersion_sections=2` is not authoritative for candidate rows that contain 2/4/8.

Correction overlay SHA-256 `2b662e4b664137f4807ddc1b883ae251435adb2a986b0e821326d363683c9e35`; source pins both the historical JSON SHA and phase-code SHA `2360f7ded8710ab1aa397d01406d9e29562c5275c9e4e0197879e219f3d37207`. This is a reporting correction only. It runs no coefficient search, claims no B>0 realization, and does not validate a candidate. The old waveguide ideal-lossless/one-pole/two-pole scans remain historical evidence, not the selected architecture.

## Verification strategy

1. Reproduce the correction overlay and its two source hashes; preserve the historical JSON byte-for-byte.
2. Enumerate all legal integer host/internal rates, all 88 keys and active lanes, B=0 plus profile baseline/endpoints. Check exact f1, every retained mode below cutoff, 19-mode cap, host Nyquist, all generalized eigenvalues, and no nonfinite or missing modes. Keep the existing 15-cent and 0.1-cent gates unchanged.
3. Check `grand_midi_hz` over 89,001 pitches, 222 lane inputs, octave-neighbor floats, monotonicity, and <=0.01-cent error; prove engine 2 unchanged.
4. Native tests: fixed-end eigenfrequencies, moving-boundary transfer, SPD M/K, PSD D, inverse-bilinear pole readback, actual coupled free-decay poles, board reciprocity/passivity, common solve, zero-input energy, simultaneous-contact residual vs an independent full solve, voice-order permutation, release/reset/steal/size/rate energy accounting, sympathetic zero and lifecycle, invalid-state fail-closed behavior, and SIMD/scalar agreement.
5. After approval, measure exact linked memory and 32-voice worst-case CPU at all legal rates. Test note-prepare cost, decimator alias response for contact transients, imports, allocation, and fixed loop bounds. No capacity or dynamic voice limit may change silently.
6. Only if all declared math and structural gates pass, run the existing maximum-24 synthetic WASM executions at 48 kHz x2. No audio acceptance, tuning, full CTest, C08/reserve, Stage 3/4, or merge is included.

## Reviewer checklist for this package

- [x] The prior 4094-sample-per-segment limit is removed with the waveguide; fixed memory bounds and total arena removal are stated.
- [x] Host/internal rate range, oversampling combination rule, host Nyquist, 0.43-Fs cutoff, block changes, and unsupported behavior are explicit proposals.
- [x] Modal order is fixed at the worst-case B=0 cutoff count; no per-note topology fallback is used.
- [x] B, speaking `f1`, unstiffened `f0`, physical mass/stiffness basis, extra-root scope, and measured-vs-provisional provenance are distinguished.
- [x] Moving bridge has a lifting shape and symmetric M/K/D, reciprocal ports, and explicit integrals.
- [x] Implicit-midpoint warping is corrected with target-pole inverse bilinear mapping and prewarp; coupled-mode checks remain required.
- [x] No old waveguide short-segment closure is used; its scope and `1/(2Z)` removal are explicit.
- [x] The exact updated-state fixed-loss transfer is documented; impedance values share a consistent mechanical coordinate and force/velocity port.
- [x] Master/voice gain, expression, envelope, mix, size, pan, noise, pedals, lifecycle, and compatibility behavior are explicit with correct parameter IDs.
- [x] Rev5 disconnected modes and nonzero legacy radiation consequences are disclosed without inventing residues.
- [ ] Owner approves the complete material design; current state remains `phase:design` + `blocked`.
- [ ] Native math, energy, CPU/memory, SIMD and decimator checks are run after approval.
- [x] No audio render, reference call, C08/reserve, Stage 3/4, gate change, production tuning, or merge occurred in this design follow-up.

## Document impact

- Specification: the linked v3 amendment remains a Draft; it has no normative effect before one complete owner approval.
- Design: this Draft decision package selects the all-key modal candidate for review only.
- Status: the SuperSynth status document records the exact review corrections, current phase, evidence hashes, check results, and unrun runtime work.
