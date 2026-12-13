<!-- agent-doc-type: design -->
<!-- agent-doc-schema: 2 -->

# Issue #7 — Physical Model v3 Mathematical Review Response

- Status: zero-audio successor design candidate; not owner-approved for runtime
- Owning Issue: [#7](https://github.com/puchinya/soraoto_dsl/issues/7)
- PR: [#8](https://github.com/puchinya/soraoto_dsl/pull/8)
- Review addressed: [#7662037003](https://github.com/puchinya/soraoto_dsl/pull/8#issuecomment-7662037003); unchanged-head recheck [#7662069252](https://github.com/puchinya/soraoto_dsl/pull/8#issuecomment-7662069252)
- Earlier draft retained for history: [Physical Model v3 design](physical-model-v3-design.md)
- Prior owner contract (unchanged): [Issue comment #7593892922](https://github.com/puchinya/soraoto_dsl/issues/7#issuecomment-7593892922), SHA-256 `1e6be90aa0042ff39483ccd5252cf9cf68e40e1839cfaf159caddd87762964f4`
- Zero-audio fixture: [`issue7-v3-math-design-fixture.py`](../../../../wasm/plugins/dsp/super-synth/test/tools/issue7-v3-math-design-fixture.py)

## Purpose and authority

This successor candidate addresses the three P1 findings and the P2 rate, compatibility, and evidence findings in review #7662037003. It supplies exact mode-count arithmetic, an assembled recurrence and joint-contact fixture, and a fixed memory/work proposal. It does not amend the preserved Issue contract or the draft normative amendment. Those documents remain unchanged until the owner approves one consolidated successor design. This document does not authorize production code, preset changes, rate-policy changes, audio renders, or product acceptance.

The former 19-mode cap is withdrawn. It was based on C8, which is near the minimum mode count. Public parameter 73 has a legal zero value, so B=0 is in scope. A mode reduction cannot be described as complete when it omits any target mode below the selected model cutoff.

## 1. Per-lane mode inventory

For corrected lane fundamental `f1`, profile inharmonicity `B >= 0`, and the candidate cutoff `fc`, the target modes are

```text
f_n = n * f1 * sqrt((1 + B*n*n) / (1 + B)),  n = 1, 2, ...
N(f1,B,fc) = count of positive integers n for which f_n < fc
```

The strict inequality is part of the count. For `B=0`, `N = max(0, ceil(fc/f1) - 1)`. For `B>0`, let

```text
y* = (sqrt(1 + 4*B*(1+B)*(fc/f1)^2) - 1) / (2*B)
N  = max(0, ceil(sqrt(y*)) - 1)
```

The implementation must still check the original strict inequality around floating-point boundaries. There is no fixed mode cap. `B=0` maximizes N; lane detune and the corrected pitch helper determine `f1` per actual lane. For the table and byte bound, unison is evaluated at both legal endpoints and the lowest lane frequency is used. At every actual note preparation, N is computed from its exact snapped pitch, B, host rate, and oversampling factor.

The earlier draft's proposed candidate rate domain was integer host rates 9,742–192,000 Hz, x1/x2/x4 with `Fs_internal <= 192,000`, and

```text
fc = min(0.43 * Fs_internal, Fs_host / 2)
```

This is only the input domain used to bound the design arithmetic; it is not approved product support policy. It gives `fc=4,189.06 Hz` at 9,742 Hz x1 and `fc=82,560 Hz` at 192,000 Hz x1. The largest legal C8 lane in the rev5 mapping is `4,188.945687642309 Hz`, just below the proposed lower endpoint. The highest cutoff is set by the lowest key, not C8.

| MIDI | Reference B | 48 kHz host x2: N at B=0 / reference B | 192 kHz host x1: N at B=0 / reference B |
|---:|---:|---:|---:|
| 21 | 0.020000 | 872 / 78 | 3,002 / 146 |
| 60 | 0.001231 | 91 / 47 | 315 / 92 |
| 69 | 0.000102 | 54 / 48 | 187 / 119 |
| 84 | 0.002918 | 22 / 16 | 78 / 36 |
| 108 | 0.017716 | 5 / 4 | 19 / 11 |

The profile B column uses the unchanged rev5 values with the reference parameter snapshot `0.06597007256584347`. Parameter 73 can reduce that snapshot to zero, which is why the B=0 counts govern capacity. The reproducible JSON output contains the full MIDI 21–108 per-key/per-lane inventory and both unison endpoints.

## 2. Retained band and omitted-tail error

The retained band is every fixed-interface target mode satisfying `f_n < fc`; strike participation is `phi_n(x_h)=sin(n*pi*x_h/L)`. The mechanical ports used to assess reduction are the hammer driving point at every legal strike position, the three bridge-zone coordinates, and each retained sympathetic port. The bridge lifting participation is the actual `w` vector and its modal mass cross term, not an independent fitted return gain.

For a truncated linear network define

```text
Z_N(s) = s*s*M_N + s*D_N + K_N
H_N(s) = P_N^T * inverse(Z_N(s)) * P_N
E_N = sup_(0 <= omega <= 2*pi*fc) norm(H_infinity(i*omega) - H_N(i*omega))_2
```

`P_N` uses the same collocated hammer and bridge force/velocity vectors. `H_infinity` is the untruncated Euler–Bernoulli fixed-interface string with the same boundary lifting and board port. For omitted fixed-interface modes, the exact tail terms before the board Schur solve are

```text
z_n(s) = m_n*s*s + d_n*s + k_n
delta_H_hh(s) = sum_(n>N) phi_n(x_h)^2 / z_n(s)
delta_H_bh(s) = -sum_(n>N) s*s*M_nb*phi_n(x_h) / z_n(s)
delta_Z_bb(s) = -sum_(n>N) s^4*M_nb^T*M_nb / z_n(s)
M_nb = mu*L*(-1)^(n+1)/(n*pi) * w^T
```

For `omega <= 2*pi*fc < omega_(N+1)` and nonnegative damping, absolute hammer-compliance tail is bounded by

```text
sum_(n>N) phi_n(x_h)^2 / (m_n * (omega_n^2 - (2*pi*fc)^2))
```

The corresponding bridge cross-term and board-Schur tail bounds use the absolute values of `delta_H_bh` and `delta_Z_bb` with the same denominator. This specifies how to measure the port error and preserves the strike-position and moving-bridge effects. No numerical infinite-tail bound or approved tolerance is available yet. Therefore the candidate establishes zero omitted *target modes inside the declared band*, but does not claim zero port-transfer error from modes above the band. That numerical tail comparison is a remaining feasibility check, not a PASS.

## 3. One coupled matrix and one discrete recurrence

There is one board coordinate vector `x_board` with three zones. For each string lane, `q_b = w^T*x_board` is substituted directly into its lifting shape. There is no second bridge coordinate or separately added bridge mass. For fixed-interface shapes `phi_n=sin(n*pi*x/L)` and lift `ell=x/L`, assemble the continuous physical matrices by integration:

```text
M_ab = integral(mu*psi_a*psi_b dx)
K_ab = integral(T*psi'_a*psi'_b + EI*psi''_a*psi''_b dx)
M_nn = mu*L/2
M_n,b = mu*L*(-1)^(n+1)/(n*pi) * w^T
M_b,b += mu*L/3 * w*w^T
K_n,b = 0
K_b,b += T/L * w*w^T
K_nn = m_n*(2*pi*f_n)^2
```

The native board mass/stiffness is added once. Sympathetic oscillator state is included in the same board solve. `M_phys` is retained in full, including its string/board mass cross terms. `K_phys` retains its physical lifting and board terms. To make the rate-specific target frequency explicit without the prior conflicting inverse-bilinear definition, the candidate uses a separate discrete surrogate:

```text
omega_c,n = 2*Fs_internal*tan(pi*f_n/Fs_internal)
K_d = K_phys + diag_string(m_n*(omega_c,n^2 - (2*pi*f_n)^2))
      + diag_board(m_b*(omega_c,b^2 - omega_b^2))
      + diag_sympathetic(m_s*(omega_c,s^2 - omega_s^2))
D_d[n,n] = 2*m_n*(2*pi*f_n)/Q_n, Q_n > 0.5
```

Only component modal diagonal stiffness entries are prewarped; `M_n,b`, `K_n,b=0`, the physical lifting term in `K_b,b`, and native cross-port matrices are not silently replaced. Because each retained `f < fc <= Fs_internal/2`, each diagonal addition is nonnegative. Thus positive-definite physical M/K remain positive definite, and nonnegative modal/board/contact losses make D positive semidefinite. The actual assembled eigenvalues and port transfer still require independent verification at rate and board-size endpoints. The prewarp is a rate-specific discrete surrogate, not a new measured physical stiffness claim.

At one internal sample, use

```text
A       = 2*M_phys/dt + D_d + dt*K_d/2
rhs     = 2*M_phys*v0/dt - K_d*q0 - C*F_contact + F_external
v_mid   = solve(A, rhs)
q1      = q0 + dt*v_mid
v1      = 2*v_mid - v0
```

The board block is three-dimensional. Eliminating independent string, hammer, and sympathetic coordinates gives one three-by-three board Schur solve. A native or optimized path must match an independent dense solve and preserve the energy identity.

## 4. Aggregate contact and lifecycle

For active strings `i`, set `a_i=Z_i/sum(Z)`. Use the same fixed weights to gather displacement and velocity and to scatter force:

```text
x_string = sum(a_i * x_i(x_h))
v_string = sum(a_i * v_i(x_h))
d        = x_hammer - x_string
r        = v_hammer - v_string
F_i      = a_i * F
```

The contact incidence vector in the assembled system has hammer coefficient `+1` and string coefficients `-a_i*phi_n(x_h)` (and the corresponding bridge-lift term). With relative velocity `r=C^T*v`, its generalized force is `-C*F`; consequently the force and measured relative velocity are power-conjugate. Do not apply full F to each unison lane.

Keep the approved v2 potential, hardness snapshot, and passive loss law. `U(d)=U(max(d,0))`; its discrete gradient is the secant on signed `d0,d1`, including a step that crosses separation:

```text
G = (U(d1)-U(d0))/(d1-d0), or U'(d0) when d1=d0
F = G * clamp(1 + c*r, loss_min, loss_max)
0 <= loss_min <= 1 <= loss_max, c >= 0
D_contact = dt*(F-G)*r >= 0
```

At note initialization the signed strike gap is zero and the existing launch mapping sets hammer velocity. Solve all active contacts together. The Newton Jacobian is the derivative of this signed discrete-gradient equation, including the clamped loss derivative. Bound force by the frozen saturated felt force; use an active set plus a damped Newton step with residual-decreasing line search and a safeguarded force bracket. Recheck the three-zone Schur matrix on each iteration. Require at most eight iterations and scaled force residual `max_j(abs(F_j-G_j*L_j))/max(1,F_cap,j) <= 1e-10`. Singular solves, nonfinite terms, an unbracketed force, failed line search, or residual failure clear the engine-9 mechanical network and enter the existing guard. A failed solve is not evidence of passivity. This bounded joint solver supersedes v2's scalar bisection procedure and needs the same consolidated owner approval as the topology change.

On a separating step (`d1<=0 && r<=0`) keep the solved final impulse for this sample, store zero compression, and mark the contact inactive for the next sample. Preserve the approved v2 rule: an inactive hammer does not advance and cannot spontaneously recontact. A later MIDI strike or legato retrigger starts a new contact at zero gap with a new hardness/velocity snapshot. The zero-audio fixture includes signed separation and a subsequent new strike; it does not claim production lifecycle parity.

## 5. Coefficient transitions and compatibility

For stored state `q,v`, any mechanical coefficient commit can change stored energy by

```text
E_new - E_old = 0.5*v^T*(M_new-M_old)*v + 0.5*q^T*(K_new-K_old)*q
```

Changed bridge cross terms are included in these matrices. Clearing only removed modes does not prevent injection. Candidate lifecycle:

- Freeze pitch, B, unison geometry, string `M/K`, and strike position for a voice at its note-on/retrigger snapshot.
- Hold `M/K` fixed during a note. Release, pedals, string damping, and sympathetic level change only nonnegative `D` or relative-velocity damper coefficients; they add no stored-energy jump.
- At an actual host-rate/factor change, board-size commit, or global mechanical coefficient rebuild, record the old engine-9 energy as discarded and clear the entire engine-9 string/hammer/board/sympathetic state before using the new matrices. Other engines are untouched.
- Preserve held/key-down metadata across a board-size commit but do not synthesize a new hammer strike. A held grand note therefore loses its current tail and stays mechanically silent until a later note-on/retrigger; a subsequent note-off still follows the existing lifecycle. This audible interruption needs owner approval.
- Master, voice, expression, envelope, pan, stereo-width, board-radiation mix, and noise controls are output-only. `piano_string_damping`, pedals, and the nonnegative `piano_sympathetic` relative damper are mechanical loss/lifecycle inputs.

This candidate's output and rate rules remain material compatibility decisions. Keep engine id 9, Plugin ABI, public parameter IDs/ranges, presets, 32-voice limit, and other engines unchanged. Do not introduce a zero-output unsupported-rate guard, a new host-rate floor, oversampling downgrade, polyphony reduction, or silent mode cap. The candidate `min(0.43*Fs_internal, Fs_host/2)` omits some modes that the earlier `0.43*Fs_internal` checks included; those omissions cannot count as passes of the old modal gates. The current source's `dsp_init` handling is not itself an approved support policy. The owner must decide the complete rate/cutoff, shared-board-tail gain, and active-note transition behavior together.

## 6. Resource and board-profile bounds

The proposed sparse modal slot remains 11 floats per lane mode: two state values and nine coefficient values. A conservative static reservation of 3,002 modes in all 96 possible string slots, 13 header floats in each of 32 voices, plus the prior 288 board, 1,936 sympathetic, and 304 solver floats uses:

```text
96 * 3002 * 11 + 32 * 13 + 288 + 1936 + 304 = 3,173,056 floats
3,173,056 * 4 = 12,692,224 bytes
32 MiB - 12,692,224 = 20,862,208 bytes remaining
```

This leaves the existing voice records, unrelated engines, compiler/runtime data, and test diagnostics unaccounted for. Static modal storage fits the model-only 32 MiB budget; the whole WASM instance and stack have not been measured. No heap or realtime allocation is proposed.

The same worst case at B=0, MIDI 21, one active string per voice, gives 18,444,288,000 mode-lane updates per second at 192 kHz internal rate (4,611,072,000 four-lane SIMD vector updates per second). At 48 kHz host x2 it is 2,678,784,000 mode-lane updates per second. These are arithmetic work counts, not a CPU benchmark. They are unverified against the existing PR #8 CPU budgets; no resource pass is claimed. Any reduction must preserve hammer driving-point and bridge transfer and publish a bounded port-transfer error. No alternative model reduction or acoustic-band narrowing is owner-approved in this package.

If a measured full-order benchmark fails the CPU budget, the one fallback candidate is to keep every explicit mode below `fc` and replace only the omitted high-mode tail with a structure-preserving congruence reduction of `H_infinity(s)` on the four collocated ports (hammer strike point plus three bridge zones). Project the omitted passive M/D/K matrices through the same basis so the reduced matrices remain positive semidefinite; choose the smallest order whose error `E_r` meets one owner-approved tolerance over the full retained band and all strike-position endpoints. This preserves the 32-voice and host-rate proposal and does not discard in-band modes. No order or error tolerance is selected before CPU and transfer-error measurements; if no reduced model meets both budgets, v3 is infeasible under the current scope and requires one explicit owner tradeoff.

Rev5 is read-only. Recomputing its provisional rank-one board mapping with `omega_c=2*Fs_internal*tan(pi*f/Fs_internal)`, the candidate integer-rate/size endpoints give:

- `alpha`: 0 to `0.0006162511269934166` (unchanged by frequency prewarp);
- retained board modes at maximum size: 19–24 of 24;
- `omega_c`: `231.76763324179126` to `324010.83276730764 rad/s`;
- maximum absolute coupling component `c`: `2.067873653218253`;
- actual rank-one dynamic residue `R=c*c^T`: matrix-entry range 0 to `4.276101445674203` in provisional normalized units;
- disconnected modes 19–24 remain six zero-residue mechanical ports.

The older `0..0.000525236712` number was `alpha*w*w^T`, not `c*c^T` under the stated frequency-scaled coupling. It must not be presented as the dynamic residue. The source preset SHA-256 remains `df80ba0cfb8a4f0c879335236f33bcb09393e1fd7053728ebd46419001cff6ba`; no rev5 field changes are made. These are normalized projections of microphone-derived data, not measured mobility.

## 7. Zero-audio verification and limits

Command:

```text
rtk python3 wasm/plugins/dsp/super-synth/test/tools/issue7-v3-math-design-fixture.py
```

The deterministic fixture reads the pinned rev5 preset and checks the full MIDI 21–108 inventory, the candidate board prewarp range, static memory arithmetic, a symmetric assembled mass/stiffness/damping example, dense solve versus board Schur recurrence, contact-port reciprocity/passivity, and a two-simultaneous-contact nonlinear fixture. The example has 12 string modes, 3 board coordinates, one sympathetic oscillator, and two hammers. Dense and Schur midpoint velocities differ by `1.39e-17` scaled; the linear energy residual is `5.26e-19`; contact-port reciprocity residual is `1.66e-24`. Four two-contact soft/hard/separation/new-strike cases converge in one Newton iteration in this small fixture, with dense-vs-Schur force agreement 0 and contact energy residual below `5.1e-18`.

This is mathematical fixture evidence only. It does not measure CPU or total WASM memory, prove the 32-contact/eight-iteration bound, enumerate the infinite-beam port-tail supremum, validate float/SIMD runtime, execute a plugin/WASM build, or prove audio behavior. The full 32-contact worst-case, coupled eigenvalues, host-rate compatibility matrix, decimator transient aliasing, and numerical transfer-tail limit remain NOT RUN or BLOCKED pending design decisions.

## Document impact

- Specification: [Physical Model v3 amendment](../../../../specs/plugins/dsp/super-synth/physical-model-v3-amendment.md) remains unchanged and unapproved; its historic draft text is not made normative by this response.
- Design: this successor candidate owns the current mathematical review response; the [prior v3 design](physical-model-v3-design.md) remains a historical draft with a supersession banner.
- Status: [SuperSynth status](../../../../status/plugins/dsp/super-synth/super-synth-status.md) mirrors current evidence and phase.
- Tests/evidence tool: [`issue7-v3-math-design-fixture.py`](../../../../wasm/plugins/dsp/super-synth/test/tools/issue7-v3-math-design-fixture.py) is zero-audio analysis code; it does not modify runtime state or profiles.
- Runtime, presets, profiles, generated data, ABI, other engines, and audio evidence: unchanged.

## Owner decision and reviewer checklist

Issue #7 remains `phase:design` + `blocked`. Before runtime work, approve or revise this complete candidate once, including the exact mode band and support rates, port-tail error tolerance, measured CPU feasibility, prewarp surrogate, joint contact failure semantics, size/rate commit interruption, and engine-9 output-control compatibility. No per-component approval is requested.

- [ ] Every legal MIDI/lane/control/rate mode count follows the strict target-frequency inequality; no fixed 19-mode cap.
- [ ] Static bytes and exact worst-case mode-update counts meet the approved resource contract, with measured CPU and whole-instance memory.
- [ ] Hammer, moving bridge, and sympathetic ports use the same collocated M/K/D assembly; no second bridge mass or unequal force/velocity participation.
- [ ] Dense and Schur midpoint recurrence agree; assembled M/K are positive definite and D/contact loss are nonnegative.
- [ ] Signed v2 discrete-gradient contact passes simultaneous-contact, max hardness/velocity, separation, re-strike, force-bound, active-set, and eight-iteration tests at the approved residual scale.
- [ ] Coefficient commits cannot inject unaccounted energy; held-note behavior and discarded energy match the approved lifecycle.
- [ ] Port-transfer tails are numerically bounded over the retained band for hammer drive, bridge transfer, and strike-position endpoints.
- [ ] Rate behavior is reconciled with existing modal gates and host-visible compatibility; no unapproved rate, polyphony, or output narrowing.
- [ ] Rev5 and all frozen evidence remain immutable; corrected board residues are read back from the pinned source.
- [ ] No runtime, preset, render, or acceptance work occurs before the consolidated owner decision.
