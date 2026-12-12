<!-- agent-doc-type: specification -->
<!-- agent-doc-schema: 2 -->

# Issue #7 — Physical Model Revision v3: Reciprocal Grand Piano Structure

- Status: Draft — no runtime authority until the owner approves the complete material design
- Owning Issue: [#7](https://github.com/puchinya/soraoto_dsl/issues/7)
- Implementation PR: [#8](https://github.com/puchinya/soraoto_dsl/pull/8)
- Proposed source contract: [Issue comment #7569353198](https://github.com/puchinya/soraoto_dsl/issues/7#issuecomment-7569353198), SHA-256 `1e6be90aa0042ff39483ccd5252cf9cf68e40e1839cfaf159caddd87762964f4`
- Related design: [Physical Model Revision v3 design](../../../../design/plugins/dsp/super-synth/physical-model-v3-design.md)

## Purpose

Record the proposed engine-9 physical-model changes and the gates that must pass before implementation. The proposal follows the Issue owner's physical-model-first direction and does not authorize new acoustic renders or product acceptance.

This document is a draft. Until the owner approves the final design, the current product specification, the approved Physical Model Revision v2 amendment, and the approved Physical Bridge Termination Revision v1 amendment remain authoritative. The approved v2 hammer contact, fixed-end sign, positive impedances, and power-conjugate bridge scattering remain in force.

## Scope

The proposal applies only to `concert_grand` / engine 9. It preserves the engine ID, Plugin ABI, public parameter list and ranges, factory preset identities, lifecycle timing, real-time allocation limits, `GRAND_SEG_MAX`, and SIMD requirements. It does not revise engine 2, other engines, Stage3D snapshots, frozen C08 evidence, prior experiments, or historical evidence.

The proposed revision replaces the nonreciprocal closed board loop with one shared passive three-zone mechanical board port. It retains the four traveling-wave segments per active string and the v2 aggregate unilateral hammer contact. Acoustic radiation observes the resulting states and does not feed the mechanical model.

## Normative requirements

The requirements below are a proposal only. This document remains Draft and has no normative effect until the owner approves the complete material design.

### Engine-9 pitch conversion

Use the endpoint-consistent `grand_midi_hz(float)` polynomial specified in Issue #7 addendum #7539585054 at every engine-9 lane-preparation and sympathetic-frequency call site, including diagnostic coherent-unison preparation. Compute the exponent in double precision and scale by exact powers of two before the final float conversion. Do not change shared `fast_exp2`, `midi_hz`, `cents_factor`, filter tracking, or any other engine.

### String geometry, inharmonicity, and dispersion

For each prepared lane, derive

`B = interpolated_profile_inharmonicity_b * note_snapshot / 0.06597007256584347`.

The denominator is the pinned `concert_grand` baseline snapshot. `B=0` is the ideal flexible-string limit. This mapping is provisional and is not an SI measurement. The target modes are

`f_n = n * f1 * sqrt((1 + B*n*n)/(1 + B))`,

where `f1` is the corrected lane fundamental. Preserve lane count, unison offsets, and strike position. Remove the one-sample geometric phase heuristic and the arbitrary v5 dispersion fields from the new recurrence.

The proposed lossless section uses the normalized lattice update

`y = a*x + sqrt(1-a*a)*s; s_new = sqrt(1-a*a)*x - a*s`,

with `|a| < 1`, which preserves `x*x + s*s`. Exact integer delay is a ring only. Fractional delay uses an allpass realization and must preserve actual segment length, without a silent minimum-length or capacity clamp. Fixed passive string-loss shape is taken from profile coefficients at zero damping; the current held/released time-normalized scalar loss remains live and contractive.

The proposed dispersion search uses eight equal first-order sections for MIDI <= 64 and two above, split evenly between string terminations; `B=0` bypasses dispersion. For `B>0`, it searches a fixed 65-point grid over `a ∈ [-0.98,0.98]`, solves the shared one-way length `L` with 32 bisections, refines adjacent second-partial residual sign changes with 24 bisections, and chooses the candidate with the least maximum absolute modal-frequency error. The fundamental gate is <= 0.1 cent; modes 2–8 below `0.43 * internal_sample_rate` must be within 15 cents. Missing roots are invalid. These are numerical design gates, not acoustic fit targets.

Two tested one-pole fractional-delay coefficient policies do not meet the modal gate in the declared rate matrix: the current DC-maximally-flat coefficient and a per-segment coefficient phase-matched at `f1`, with the common length re-solved for the fundamental. This does not prove that every passive fractional-delay realization fails. The replacement realization remains unresolved and is not approved for implementation.

An exploratory zero-render scan of a factored second-order allpass passed the B=0 15-cent gate for all 222 active lanes at internal rates 88.2, 96, 176.4, 192, and 267 kHz, with worst errors of 7.6656, 5.4867, 0.3053, 0.2557, and 0.1077 cents respectively. It requires each geometric segment to be at least one sample; its fitted coefficients vary by lane and rate. A 384 kHz case exceeds the fixed ring capacity. A finite C8/lane 0 B>0 scan for two dispersion sections failed at 96, 176.4, and 192 kHz; an expanded scan of 2, 4, and 8 sections at 96 and 267 kHz also failed 15 cents. These limited searches do not prove general infeasibility. The result is a feasibility candidate only: it does not define the supported host-rate/oversampling domain, interpolation rule, B>0 realization, or unsupported-rate behavior, and it is not selected for implementation. Detailed inputs and outputs are retained in the private Drive evidence packages referenced by the design and status documents.

### Short-segment contact closure

The proposal retains the waveguide when the hammer-to-agraffe segment has a fractional allpass direct term. Let `q_i` be the same-sample round-trip direct coefficient for lane `i`, including its fixed-end reflection and passive loss. For a fixed end and nonnegative passive loss, `-1 < q_i <= 0`. Let `Z = sum(Z_i)` and

`kappa = sum(Z_i*q_i)/(2*Z*Z)`.

If `V00` is the weighted incident velocity with the force-dependent direct term removed, then the v2 relative-velocity equation becomes

`r(F) = v - V00 - F*(dt/(2*m) + 1/(2*Z) + kappa)`.

Since `-1/(2*Z) <= kappa <= 0`, the coefficient of `F` is at least `dt/(2*m) > 0`. The contact root therefore remains monotone under the v2 convex felt potential and nonnegative loss law. This algebraic closure is local to each hammer/string junction; the board-side waveguide segment must remain causal so the shared board solve is independent of the current nonlinear hammer solve.

The closure preserves the actual v2 force scatter: `out_a_i=b_i+F/(2Z)` and `out_b_i=a_i+F/(2Z)`. With `V_s=V0+F/(2Z)`,

`sum_i Z_i*(out_a_i^2+out_b_i^2-a_i^2-b_i^2)=F*V_s`.

The retained v2 contact identity is `delta_E_h + dt*F*V_s + D_contact=0`, where `D_contact=dt*(F-G)*r>=0`. Thus the hammer/contact exchange cancels the waveguide boundary-energy increase when ring samples are weighted by `dt*Z_i`. The direct-feedthrough closure uses the same force increments and does not change this identity.

For each fixed loss-filter section, use coefficients `0<a<=1` and `0<=h<=1` captured from the profile at zero damping. For input `x`, prior state `s`, and next state `s'`, use `y=(1-h)*x+h*s` and `s'=(1-a)*s+a*x`. When `h>0`, store `E_lp=dt*Z_i*(h/a)*s^2`; then

`x^2-y^2=(h/a)*(s'^2-s^2)+h*(2-a-h)*(x-s)^2`.

The last term is nonnegative. When `h=0`, bypass the unused state. Apply the held/released time-normalized scalar attenuation `lambda` after the fixed filter, with `0<=lambda<=1`; its loss is `dt*Z_i*(1-lambda^2)*y^2`. The allpass lattice preserves `x^2+s^2`, exact integer ring shifts are permutations, and fixed-end signs preserve wave energy.

At the bridge, string energy removed by scattering is `dt*(F_j^2/R_j+F_j*V_j)`. The reciprocal board identity adds `dt*(sum_j F_j*V_j-sum_m d_m*u_mid_m^2)`, canceling bridge work and leaving nonnegative resistance and modal damping losses. For a sympathetic oscillator, `F_s=C*(w^T*V-u_mid)` and its equal/opposite board force contribute `-dt*C*(w^T*V-u_mid)^2`, in addition to nonnegative modal damping. Reset, steal, profile, size, or mode-omission operations include each cleared state's old stored energy as `E_discard>=0`.

Therefore, for a sample without a new strike initialization, the design ledger is

`delta_E_total + D_contact + D_string_filters + D_bridge + D_board + D_sympathetic + E_discard = 0`.

`E_total` includes hammer kinetic/felt potential, directional ring samples, allpass states, fixed loss-filter states, board modes, and sympathetic modes. A strike's initialized hammer energy is an initial condition recorded separately. This is a mathematical design identity; the required native coupled-energy, lifecycle, and float-rounding tests remain NOT RUN until final material design approval.

### Shared reciprocal board and bridge port

Use energy-normalized board modal velocity `u` and displacement `x`. For each retained mode `j`,

`x' = u; u' = -omega^2*x - d*u + c_j^T*F; V = sum(c_j*u)`,

where `omega=2*pi*f`, `d=omega/Q`, and `c_j` is the three-zone coupling vector. Modal energy is `E=(u*u + omega^2*x*x)/2`.

At internal step `dt`, use implicit midpoint:

`D = 1 + dt*d/2 + dt*dt*omega^2/4`,
`h = (u - dt*omega^2*x/2)/D`, `b = dt/(2*D)`,
`u_mid = h + b*c^T*F`, `x_new = x + dt*u_mid`, `u_new = 2*u_mid - u`.

The resulting port is `V = H + Y*F`, with `H=sum(c*h)` and `Y=sum(b*c*c^T)`. `Y` is symmetric positive semidefinite and the modal energy identity is `deltaE = dt*(F^T*V - sum(d*u_mid^2))`.

At each bridge junction `j`, use positive string impedances and fixed zone weights `w_j`. Define `S_j=sum(Z_i)`, `A_j=sum(Z_i*a_i)`, and `R_j=S_j/mu_j > 0`. Then

`F_j = (2*A_j - S_j*V_j)/(1 + S_j/R_j) = p_j - k_j*V_j`,
`v_j = V_j + F_j/R_j`, `b_i = v_j - a_i`, and `V_j = w_j^T*V`.

The string-port power identity is `sum(Z_i*(a_i^2-b_i^2)) = F_j*v_j = F_j^2/R_j + F_j*V_j`. Gather all active voices, solve one common three-by-three system `(I+Y*K)*V = H+Y*p`, then scatter once. Do not use a delayed ad hoc return, clipping, voice-order feedback, or a per-voice board tick.

The board's old frequency and Q mapping may be preserved. The provisional reciprocal residue is the rank-one projection of existing proxy fields: `alpha=max(0,dot(w,r)/dot(w,w))`, and `c=sqrt(alpha*omega)*w`; zero `w` yields zero residue. This projection is not measured mobility. Old fields remain archival; new versioned profile fields separate normalized mechanical coupling from radiation weights. Missing fields are invalid; there is no runtime fallback.

### Sympathetic register and radiation observation

Replace the arbitrary feedback loop with two passive reduced oscillators per non-active key, with targets from the same inharmonicity law and existing damping controls. For normalized sympathetic level `ell`, positive key mobility `mu_key`, and active string impedance sum `Zsum`, set `C=ell*mu_key*Zsum/2` per oscillator. At `ell=0`, the damper and its common-solve `p/K` contributions are exactly zero, so the oscillators cannot drive the board while their own passive damping continues. Couple each through a relative-velocity damper `Fs=C*(w^T*V-u_mid)`, with `C>=0`; include it in the same common board solve and account for its dissipation. A key with any active grand voice, including release, has its reduced oscillators reset and disabled; returning to inactivity starts from zero state. Reset and discarded state energy must be explicit.

Radiation is a read-only output of board modal midpoint velocities and separate fixed legacy gain/pan weights, followed by the live output mix. The proposed mechanical drive and return exclude velocity-shaped amplitude, expression, envelope, gain, pan, soundboard mix, noise, and other output processing. Pedal and damping affect mechanical dissipation; hammer launch and felt hardness affect excitation.

This changes engine-9 expression behavior: per-note expression/envelope/level scale its direct acoustic observation only, and a shared board tail cannot be scaled by one voice after coupling. Shared master, mix, and stereo controls remain output controls. This compatibility change requires approval with the complete design.

### Profile and ownership

The proposal keeps rev5 profiles immutable and adds explicit versioned mechanical and radiation fields in a new profile schema (proposed revision 6). `presets.json` remains the authoring source; `wasm/cmake/super_synth_metadata.py` validates and generates complete immutable runtime fields. Runtime note caches own the resolved string geometry and dispersion state; the plugin instance owns shared board/sympathetic state; output code owns radiation and mix. No new public parameter, Plugin export, persistent state, runtime allocation, file access, or network access is added.

## Open feasibility gates before final approval

The zero-render calculation in the linked design measured two first-order fractional allpass coefficient policies with `B=0`, current rev5 unison/strike geometry, fixed ends, and all active lanes. The common one-way length was re-solved for the fundamental for each policy:

- At 48 kHz host x2 (`96 kHz` internal, the proposed smoke domain), all nominal segment delays are causal (`min=1.170` samples), but the worst mode errors are `42.02` cents with fundamental-matched coefficients and `42.01` cents with DC coefficients at MIDI 108/lane 0/mode 8. Both exceed 15 cents.
- At 44.1 kHz host x1, the minimum hammer-side segment is `0.538` samples and the worst B=0 modal errors are `138.32` and `137.11` cents at MIDI 106/lane 2/mode 5.
- At 48 kHz host x1, the corresponding worst errors are `129.52` and `129.04` cents at MIDI 107/lane 2/mode 5.
- At 96 kHz host x4 and 192 kHz host x2/x4, the low-key delay is `5,871.33` / `5,871.33` / `11,742.65` samples, above the fixed `GRAND_SEG_MAX-2 = 4094` capacity. The contract forbids silent clamping and a capacity increase.
- At the accepted runtime minimum `8001 Hz` x1, the 0.43-rate cutoff excludes MIDI 105–108; full-range MIDI 108 requires at least about `9735 Hz` internal rate. Thus the supported-rate/full-key domain is not yet defined.

The short-segment implicit closure does not fix the independent B=0 modal error or over-capacity long strings. No alternative passive fractional-delay design or complete supported-rate boundary has been selected. The owner must approve one complete final design that closes these gaps before any nontrivial runtime edit.

## Observable behavior

If approved and implemented, engine 9 will use a reciprocal shared board state. Output controls will not change the board's mechanical force history. Shared tails remain after voice expression changes. The public Plugin identity, ABI, parameter IDs, ranges, and preset IDs remain stable. No product-quality or acoustic-calibration claim follows from structural or synthetic verification.

## Error and boundary behavior

Invalid profile fields, nonfinite or negative parameters, invalid segment geometry, nonpositive impedance, nonfinite solve values, singular or ill-conditioned shared solves, and failed energy identities must fail closed through existing guard behavior; they must not be clipped into a passing result. Unsupported sample rates must not be silently degraded or clamped. Their exact user-visible failure behavior remains part of the unresolved supported-domain decision.

Reset, retrigger, voice steal, profile/size changes, release, and board-mode omission must explicitly account for any discarded stored energy. Modes above `0.43 * internal_sample_rate` are omitted on cache rebuild, not clamped to a different frequency.

## Security and privacy

The runtime path adds no allocation, import, file, network, or persisted data access. Profile generation is offline. Frozen acoustic evidence and private source files remain immutable and outside the repository. The proposed work uses no new acoustic render or reference call.

## Verification strategy

After final design approval, strict native tests must cover the actual engine-9 pitch helper, all 88 keys/active lanes and supported rate matrix, B=0 and snapshot endpoints, independent modal roots, short-segment nonlinear closure, allpass/loss energy storage, shared board reciprocity/passivity, sympathetic damping, lifecycle/reset/steal energy accounting, permutation invariance, and expression/output separation. Only after every declared smoke-domain mathematical and structural gate passes may the fixed maximum-24 synthetic WASM smoke executions run. No acoustic tuning, new reference renders, C08, reserve, Stage 3/4, or acceptance is authorized by this draft.
