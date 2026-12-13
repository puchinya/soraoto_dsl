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

The 19-mode cap and its memory arithmetic are withdrawn. The single successor candidate preserves the existing tested host-rate/factor matrix `{44,100, 48,000, 96,000, 192,000} × {x1, x2, x4}` and the prior modal gate:

```text
Fs_internal = Fs_host * oversampling
fc = 0.43 * Fs_internal
```

No host-Nyquist truncation is applied to the mechanical model, so modes previously inside the `.43*Fs_internal` modal gate are not discarded. Existing decimator behavior remains an output observation and must pass its transient/alias gate before product acceptance. The finite resource accounting envelope is host integer rates 8,001–192,000 Hz and x1/x2/x4, reaching 768,000 Hz internal; it is not a newly approved support policy. The current source substitutes 48,000 Hz for requests at or below 8,000 Hz and accepts higher integer rates without a fixed maximum. Rates above this accounting envelope therefore remain an explicit compatibility/resource blocker; this package adds no zero-output guard, host-rate floor, factor downgrade, polyphony reduction, or new runtime rate behavior.

The lower accounting endpoint itself is not a viable all-key support claim: at host 8,001 Hz x1, `fc=3,440.43 Hz`, while the MIDI 108 lane-0 B=0 fundamental is `4,186.01 Hz`, so the strict inventory yields zero retained modes for that lane. This is an explicit counterexample recorded by the fixture, not a selected support floor or permission to change runtime behavior. The owner must decide the low-rate/high-key behavior together with the other compatibility items before implementation.

| MIDI | Reference B | 48 kHz host x2: N at B=0 / reference B | 192 kHz host x1: N at B=0 / reference B |
|---:|---:|---:|---:|
| 21 | 0.020000 | 1,501 / 103 | 3,002 / 146 |
| 60 | 0.001231 | 157 / 64 | 315 / 92 |
| 69 | 0.000102 | 93 / 74 | 187 / 119 |
| 84 | 0.002918 | 39 / 24 | 78 / 36 |
| 108 | 0.017716 | 9 / 7 | 19 / 11 |

The table uses the unchanged rev5 values and the reference parameter-73 snapshot `0.06597007256584347`; public parameter 73 spans `[0,1]`, so the profile-normalized `B_max` is also inventoried. `B=0` gives the maximum mode count. The reproducible JSON contains MIDI 21–108, every lane, both legal unison endpoints, B=0 and Bmax counts for each of the 12 tested rate/factor combinations, and per-key packed mode totals. The strict formula computes a count for every actual integer rate in the bounded envelope; source-accepted rates above 192,000 Hz are not bounded by this candidate.

## 2. Retained band and omitted-tail error

The retained band is every fixed-interface target mode satisfying `f_n < fc`; strike participation is `phi_n(x_h)=sin(n*pi*x_h/L)`. The mechanical ports used to assess reduction are the hammer driving point at every legal strike position, the three soundboard bridge zones generated by `C_sb`, and each retained sympathetic port. The bridge lifting participation is `p_i=C_sb^T*w_i` with its modal mass cross term, not an independent fitted return gain.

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
delta_H_bh,j(s) = -sum_(n>N) s*s*M_nj*phi_n(x_h) / z_n(s)
delta_Z_BB(s) = -sum_(n>N) s^4*M_nB^T*M_nB / z_n(s)
M_nj = mu*L*(-1)^(n+1)/(n*pi) * p_i[j]
M_nB = mu*L*(-1)^(n+1)/(n*pi) * p_i^T
```

For `omega <= 2*pi*fc < omega_(N+1)` and nonnegative damping, absolute hammer-compliance tail is bounded by

```text
sum_(n>N) phi_n(x_h)^2 / (m_n * (omega_n^2 - (2*pi*fc)^2))
```

The corresponding bridge cross-term and board-Schur tail bounds use the absolute values of `delta_H_bh` and `delta_Z_BB` with the same denominator. This specifies how to measure the port error and preserves the strike-position and moving-bridge effects. No numerical infinite-tail bound or approved tolerance is available yet. Therefore the candidate establishes zero omitted *target modes inside the declared band*, but does not claim zero port-transfer error from modes above the band. That numerical tail comparison is a remaining feasibility check, not a PASS.

## 3. One coupled matrix and one discrete recurrence

The soundboard has 24 modal coordinates `X`; there are no independent three-zone masses. Let `C_sb` be the three-port by 24-mode coupling matrix. Zone displacement and velocity are `x_zone=C_sb*X` and `v_zone=C_sb*V`. A string lane with zone vector `w_i` uses `q_b=w_i^T*x_zone=(C_sb^T*w_i)^T*X`; the reciprocal bridge force uses the identical `C_sb` and `w_i`. Define `p_i=C_sb^T*w_i`. There is no second bridge coordinate or separately added bridge mass.

Coordinates use speaking length `L=1` and `x∈[0,1]`. The stored characteristic impedances `Z_i` remain internal normalized values, not SI measurements. Let `f0=f1/sqrt(1+B)`, `c=2*L*f0`, `mu=Z_i/c`, `T=mu*c*c`, and `EI=B*T*L*L/(pi*pi)`. Strike and pickup positions are dimensionless fractions of L. These values reproduce the declared target `f_n=n*f1*sqrt((1+B*n*n)/(1+B))` without assigning unsupported physical units to the preset.

The candidate supersedes the old engine-9 normalized bridge mobility ratio `mu_b=bridge.impedance_bass/treble` and its post-scatter bridge filters with an ideal moving boundary coupled to the finite board modes. `mu_b` is not added as another resistor or returned force. This removes that old passive bridge loss and changes decay and the boundary reflection; the remaining string loss is counted once in `D_string`, board loss once in `D_board`, and no legacy bridge filter is applied on top. `Z_i` remains only in string normalization and impedance-weighted contact allocation. This material boundary change is unapproved and must be considered with the output and loss policy below.

For fixed-interface shapes `phi_n=sin(n*pi*x/L)` and lift `ell=x/L`, assemble the continuous physical matrices by integration:

```text
M_ab = integral(mu*psi_a*psi_b dx)
K_ab = integral(T*psi'_a*psi'_b + EI*psi''_a*psi''_b dx)
M_nn = mu*L/2
M_n,j = mu*L*(-1)^(n+1)/(n*pi) * p_i[j]
M_board += diag(m_j) + sum_i(mu_i*L/3 * p_i*p_i^T)
K_n,b = 0
K_board += diag(m_j*omega_j^2) + sum_i(T_i/L * p_i*p_i^T)
K_nn = m_n*(2*pi*f_n)^2
```

`m_j=1` is the candidate mass-normalized modal coordinate choice; modal port scaling is carried in `C_sb`. Sympathetic oscillator state is included in the same coupled solve. `M_phys` is retained in full, including string/board modal cross terms. `K_phys` retains physical lifting and native modal stiffness once. Rate-specific diagonal corrections produce `K_d` and `D_d`; they do not replace off-diagonal physical coupling terms:

```text
omega_c,n = 2*Fs_internal*tan(pi*f_n/Fs_internal)
K_d = K_phys + diag_string(m_n*(omega_c,n^2 - (2*pi*f_n)^2))
      + diag_board(m_j*(omega_c,j^2 - omega_j^2))
      + diag_sympathetic(m_s*(omega_c,s^2 - omega_s^2))
D_d = diag_string(2*m_n*(2*pi*f_n)/Q_n) + diag_board(2*m_j*omega_j/Q_j) + D_sympathetic
```

The 24-column `C_sb` comes from the rev5 reciprocal projection at the selected candidate rate and board size: for mode j, `u_j=(mode_zone_b,mode_zone_m,mode_zone_t)`, `r_j=(mode_feedback_b*feedback_scale_b,...)`, `alpha_j=max(0,u_j^T*r_j/(u_j^T*u_j))`, and `C_sb[:,j]=sqrt(alpha_j*omega_c,j)*u_j`. Modes with zero projected residue remain uncoupled; no residue is invented. This matrix is identical in displacement, velocity, and force paths. Microphone-derived radiation observations remain a separate readout matrix and cannot feed force back into the mechanics.

Only component modal diagonal stiffness entries are prewarped; `M_n,j`, `K_n,j=0`, physical lifting terms in board coordinates, and native cross-port matrices are not silently replaced. Every retained `f<fc<=Fs_internal/2`, so the diagonal additions are nonnegative. Positivity of the assembled matrices and actual transfer remain fixture obligations, not assumptions from component positivity.

Eliminating local string/hammer/sympathetic blocks leaves a modal board matrix `A_B+C_sb^T*S_3*C_sb`, where `S_3=H_3-G^T*A_L^-1*G` is the three-zone reaction matrix. Apply Woodbury:

```text
X0 = A_B^-1 * rhs_B
T3 = C_sb * A_B^-1 * C_sb^T
X  = X0 - A_B^-1*C_sb^T * inverse(I_3 + S_3*T3) * S_3*C_sb*X0
```

The full soundboard state remains 24 modal coordinates; only the port reaction solve is 3x3. `G` and `H_3` are assembled from the same sine/lift mass, stiffness, contact, and sympathetic port vectors. This reduction does not add physical zone masses.

The per-mode loss is defined from the existing passive agraffe recurrence only; the old bridge termination recurrence and normalized bridge mobility are removed as a mechanical boundary, with their loss not added a second time. At `Omega_n=2*pi*f_n/Fs_internal`, define the actual per-sample filter response

```text
H_ag(z) = g_ag * ((1-h_ag) + h_ag*a_ag/(1-(1-a_ag)*z^-1)) * A_ag(z)
A_ag(z) = (z^-1-a_disp)/(1-a_disp*z^-1)
rho_n = abs(H_ag(exp(i*Omega_n)))
```

Let `key=clamp((pitch-21)/87,0,1)` and `reference_loss=reference_loss_base*clamp((register_start-key)/register_width,0,1)`. The held reflection input is `clamp(reflection_loss_base-(key_loss_base+key_loss_coefficient*key)*(damping_base+damping_coefficient*damping)-reference_loss*reference_loss_multiplier, passive_min, passive_max)`; `g_ag` is that value passed through `grand_loss_time_normalize(gain,pitch,decay_reference_midi)`. `a_ag=clamp(lowpass_base-lowpass_damping_coefficient*damping-lowpass_key_coefficient*key,passive_min,passive_max)`. `h_ag=high_frequency_loss_base+high_frequency_loss_damping_coefficient*damping+high_frequency_loss_key_coefficient*key+high_frequency_loss_wound_coefficient*wound`. `disp=dispersion_base+inh_snapshot*(dispersion_inharmonicity_base+dispersion_inharmonicity_key_scale*key)` and `a_disp=clamp(disp*dispersion_multiplier,-.72,.72)`. These are the pinned rev5 held agraffe coefficients at the note's pitch/damping/wound snapshot. `rho_n` is the amplitude factor for one string circulation at the nth-mode frequency, not a per-sample oscillator pole. With `f_circ=c/(2L)=f0`, set `Q_n=-pi*f_n/(f_circ*ln(rho_n))` for `0<rho_n<1`; `rho_n=1` is undamped. `Q_n<=0.5`, nonfinite values, and `rho_n<=0` fail closed. For each mode `D_n=2*m_n*(2*pi*f_n)/Q_n`. Note-on freezes `M/K`; live string-damping and release/pedal changes recompute only nonnegative `D_n`. Pedal-held or sostenuto-latched notes remain in the held loss state. On note-off, once neither pedal holds the note, set `rho_release=1-(release_loss_base+release_loss_damping_scale*damping+release_loss_key_scale*key)` and derive `Q_n` from `rho_n*rho_release`; the pinned profile keeps this factor in `(0,1]`. Pressing a pedal after release does not restore held energy. The old bridge filter state is not retained. Sympathetic level changes only its nonnegative relative-velocity damper, and board mode Q comes from the pinned profile. This is a normalized decay proposal, not an SI loss measurement; release/pedal mapping still needs the consolidated owner decision.

At one internal sample, use `J_contact` for the contact incidence matrix (to distinguish it from `C_sb`):

```text
A       = 2*M_phys/dt + D_d + dt*K_d/2
rhs     = 2*M_phys*v0/dt - K_d*q0 - J_contact*F_contact + F_external
v_mid   = solve(A, rhs)
q1      = q0 + dt*v_mid
v1      = 2*v_mid - v0
```

The mechanical state includes all 24 soundboard modal coordinates. Eliminating the local string, hammer, and sympathetic blocks and applying Woodbury reduces their shared port reaction to one three-by-three solve; the 24 modal states are then back-substituted. A native or optimized path must match an independent dense solve and preserve the energy identity.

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

At note initialization the signed strike gap is zero and the existing launch mapping sets hammer velocity. Let `F_felt,max,j=k_j*d_cap,j^p_j`; the exact force bracket is `0<=F_j<=F_cap,j=loss_max*F_felt,max,j`, so the bounded passive loss law cannot exceed the frozen force limit. Solve all active contacts together. The Newton Jacobian is `I + diag(d target_j/d r_j)*W`, where `W=J_contact^T*A^-1*J_contact`; saturated contacts have zero target slope and are active at their force bound. Project every candidate into its per-contact bracket, damp the Newton step, and accept only a residual-decreasing line-search step. Each `A^-1` application uses the same rank-at-most-3 board-port Woodbury reduction; this yields the bounded `W` contact matrix and the active-contact Jacobian (at most 32×32). Since `A` is fixed during a sample, its board factorization may be reused across Newton iterations; recompute the active set, nonlinear slopes, force residual and Jacobian each iteration. Require at most eight iterations and scaled force residual `max_j(abs(F_j-target_j))/max(1,F_cap,j) <= 1e-10`. Singular solves, nonfinite terms, an empty force bracket, failed line search, or residual failure clear the engine-9 mechanical network and enter the existing guard. A failed solve is not evidence of passivity. The 32-contact zero-audio fixture uses simultaneous full-velocity/full-hardness strikes, a shared 24-mode board, an independent full-system dense solve and the 32×32 contact Jacobian solve; separate two-contact cases cover soft hardness, signed separation, and a fresh strike. This is a bounded synthetic case, not proof for all nonlinear states or production float/SIMD behavior. The joint solver supersedes v2's scalar bisection procedure and needs the same consolidated owner approval as the topology change.

On a separating step (`d1<=0 && r<=0`) keep the solved final impulse for this sample, store zero compression, and mark the contact inactive for the next sample. Preserve the approved v2 rule: an inactive hammer does not advance and cannot spontaneously recontact. A later MIDI strike or legato retrigger starts a new contact at zero gap with a new hardness/velocity snapshot. The zero-audio fixture includes signed separation and a subsequent new strike; it does not claim production lifecycle parity.

### Output observations and voice retirement

The candidate output is a read-only sum of mechanical observations and existing independent output sources: transverse string pickup, direct bridge/contact transient, `C_rad^T*V_board` from the pinned microphone-derived radiation matrix, the existing longitudinal resonator output, and noise. Only the string/hammer/board/sympathetic forces in the assembled `M/K/D` network drive mechanics. Longitudinal modes, contact-transient gain, noise, voice amplitude/envelope, expression, per-voice gain, pan, stereo width, board-radiation mix, and master are observation/output controls; none feed the mechanical port. The board excitation is the reciprocal string boundary force through `C_sb`, not the old `voice_amp*(bridge_radiated+longitudinal)` proxy. Applying per-voice gain after the shared board sum is not allowed; shared tails use the existing global board mix/radiation/stereo/master observation chain. This changes the old engine-9 expression and board-drive behavior and remains owner-gated.

Envelope reaching zero does not retire or clear mechanical state. A released voice slot becomes reusable only after its key/contact is inactive and clearing its local string/hammer state cannot increase the complete coupled network energy; the old/new total energy difference is written to the discard ledger. If that condition is not met when a new note needs a slot, the one bounded fail-safe candidate clears the complete engine-9 mechanical network, records its full energy, preserves MIDI held/key metadata, and starts the new strike; other engines remain untouched. This can interrupt other engine-9 tails and held notes and requires the same owner decision as the size/rate commit behavior. The shared 24-mode board and sympathetic tails continue independently of any voice envelope; a global clear is allowed only when no key/contact is active and the full normalized network energy is `<=1e-8`, or on an explicit reset/commit, with discarded energy recorded. The `1e-8` threshold is a candidate borrowed in magnitude from the current sympathetic-group skip, not an existing full-network predicate. These threshold and slot-steal semantics are design candidates, not production behavior.

## 5. Coefficient transitions and compatibility

For stored state `q,v`, any mechanical coefficient commit can change stored energy by

```text
E_new - E_old = 0.5*v^T*(M_new-M_old)*v + 0.5*q^T*(K_new-K_old)*q
```

Changed bridge cross terms are included in these matrices. Clearing only removed modes does not prevent injection. Candidate lifecycle:

- Freeze pitch, B, unison geometry, string `M/K`, and strike position for a voice at its note-on/retrigger snapshot.
- Hold `M/K` fixed during a note. A key-down or sostenuto-latched note uses held loss. Note-off enters release immediately unless sustain or sostenuto already holds it; when both holds are clear, the authored release-loss scalar multiplies the agraffe circulation attenuation and only nonnegative `D` changes. Pressing a pedal after release does not restore held energy. Live `piano_string_damping` changes recompute `D` only. A `piano_sympathetic` value of zero disconnects that port, records and clears its state energy, and re-enabling starts from zero; positive level changes only its nonnegative relative-velocity damper.
- At an actual host-rate/factor change, board-size commit, or global mechanical coefficient rebuild, record the old engine-9 energy as discarded and clear the entire engine-9 string/hammer/board/sympathetic state before using the new matrices. Other engines are untouched.
- Preserve held/key-down metadata across a board-size or rate/factor commit but do not synthesize new hammer strikes. A held grand note therefore loses its current tail and stays mechanically silent until a later note-on/retrigger; a subsequent note-off still follows its pedal/release lifecycle. This audible interruption needs owner approval.
- Master, voice, expression, envelope, pan, stereo-width, board-radiation mix, and noise controls are output-only. `piano_string_damping`, pedals, and the nonnegative `piano_sympathetic` relative damper are mechanical loss/lifecycle inputs.

This candidate preserves engine id 9, Plugin ABI, public parameter IDs/ranges, presets, the 32-voice maximum, all 12 combinations in the established `{44.1,48,96,192} kHz × {x1,x2,x4}` matrix, and other engines. It adds no zero-output unsupported-rate guard, new host-rate floor, oversampling downgrade, polyphony reduction, or mode cap. It restores the full earlier `0.43*Fs_internal` modal band; modes above host Nyquist remain in the mechanical solve and the existing decimator must prove its output alias/transient gate. The source's `dsp_init` currently substitutes 48 kHz for requests at or below 8 kHz and accepts higher integer rates without a maximum. The packed static-capacity proposal only bounds requests through 192 kHz host (768 kHz internal); behavior above that is not narrowed by this document, but remains an explicit unbounded resource and owner-compatibility blocker. The owner must decide the complete rate behavior, shared-board-tail gain, voice-steal interruption, and held-note transitions together.

## 6. Resource and board-profile bounds

The proposed packed modal slot remains 11 floats per lane mode: two state values and nine coefficient values. A single preallocated pool reserves `max_over_88_keys_and_unison(sum_lane_N)=12,008` modes per voice at the 192 kHz host x4 endpoint (MIDI 21, B=0), then 32 such voice partitions. It does not reserve the bass lane maximum in every hypothetical unison slot. Add 13 header floats per voice and the existing 288 board, 1,936 sympathetic, and 304 solver floats:

```text
32 * 12008 * 11 + 32 * 13 + 288 + 1936 + 304 = 4,229,760 floats
4,229,760 * 4 = 16,919,040 bytes
32 MiB - 16,919,040 = 16,635,392 bytes remaining
```

This leaves existing voice records, unrelated engines, compiler/runtime data, and test diagnostics unaccounted for. The fixed model-only pool is below 32 MiB; whole-WASM memory and stack remain unmeasured. Modes are packed by active key/lane, contiguous for four-mode SIMD blocks, with a masked/scalar tail; storage is fixed before processing and no heap or realtime allocation is proposed.

The exact B=0, MIDI 21, one-string/voice work bounds are 4,611,072,000 mode-lane updates/s at the prioritized 48 kHz host x2 core; 18,444,288,000 at 192 kHz x1; 73,777,152,000 at 192 kHz x2; and 295,108,608,000 at 192 kHz x4 (respectively 1,155,072,000, 4,614,144,000, 18,444,288,000, and 73,777,152,000 four-mode SIMD vector updates/s, counting a padded tail). These are exact arithmetic operation counts, not measured CPU throughput or deadline evidence; CPU is unverified and likely the binding resource risk at high rates. Full-order truncation error is exactly zero for target modes below `fc`; the infinite omitted-tail port-transfer error remains unmeasured. The single fallback candidate, only if a measured full-order CPU run misses its budget, is a passivity-preserving congruence reduction of the omitted tail on the four collocated ports (hammer point plus three zones), accepted only against a separately owner-approved complex port-transfer tolerance over the whole retained band and every strike endpoint. No reduced order/error is claimed or approved here. If no such reduction meets both budgets, the all-key model is infeasible under the approved 32-voice, rate, and memory contract and one explicit owner tradeoff is required.

Rev5 is read-only. Recomputing its provisional rank-one board mapping with `omega_c=2*Fs_internal*tan(pi*f/Fs_internal)`, the candidate integer-rate/size endpoints give:

- `alpha`: 0 to `0.0006162511269934166` (unchanged by frequency prewarp);
- retained board modes at maximum size: 19–24 of 24;
- `omega_c`: `231.76760685747527` to `324010.83276730764 rad/s`;
- maximum absolute coupling component `c`: `2.1245247855093914`;
- actual rank-one dynamic residue `R=c*c^T`: matrix-entry range 0 to `4.513605564243726` in provisional normalized units;
- disconnected modes 19–24 remain six zero-residue mechanical ports.

The older `0..0.000525236712` number was `alpha*w*w^T`, not `c*c^T` under the stated frequency-scaled coupling. It must not be presented as the dynamic residue. The source preset SHA-256 remains `df80ba0cfb8a4f0c879335236f33bcb09393e1fd7053728ebd46419001cff6ba`; no rev5 field changes are made. These are normalized projections of microphone-derived data, not measured mobility.

## 7. Zero-audio verification and limits

Command:

```text
rtk python3 wasm/plugins/dsp/super-synth/test/tools/issue7-v3-math-design-fixture.py
```

The deterministic fixture reads the pinned rev5 preset and emits the full MIDI 21–108/per-lane/unison-endpoint/B/rate matrix, packed 32-voice capacity, operation counts, prewarped board residues, and five synthetic zero-audio fixtures:

- **48 kHz x2 assembled recurrence:** 12 string modes, 3 board-port coordinates, one sympathetic oscillator, and two hammers; independent dense-vs-board-Schur midpoint error `3.18e-22` scaled, energy residual `1.73e-18`, reciprocal contact-port mobility residual `1.66e-24`. Four two-contact soft/hard/separation/new-strike cases meet the 8-step and `1e-10` residual bounds.
- **24 physical board modal coordinates:** three string lanes, local hammer/sympathetic state, common `C_sb` for displacement/velocity/force, and exact rank-3 Woodbury reaction versus full dense solve; scaled solve error `3.18e-22`, energy residual `1.73e-18`, cross-block reconstruction max `9.84e-11`, symmetric positive-semidefinite prewarped port transfer.
- **Coefficient/loss transitions:** 48 kHz x2→x4 at the same host rate changes rate-specific `M/K/C_sb`; the full-engine clear-and-discarded-energy ledger closes exactly, and the matrix energy-jump formula error is `7.37e-18`. A separate positive `D`-only release/pedal update has energy identity error `1.06e-17`.
- **Per-mode loss mapping:** 81 pinned rev5 agraffe rows cover selected keys, B snapshots, damping settings, and modes; the mapped circulation-pole identity error is 0 and release never reduces `D`. This translates normalized decay coefficients only; runtime and listening qualification remain open.
- **32 simultaneous contacts:** MIDI 21, rev5 bass-zone weights/strike location, maximum hardness and velocity, one retained string mode per voice, shared 24-mode board; dense and 32×32 contact-Schur solutions agree exactly in this fixture, both converge in one Newton iteration with scaled residual `3.46e-23`, and scaled energy balance residual is `1.85e-16`.

The B=0 all-key bound is 12,008 modes at 192 kHz host x4; packed 32-voice model storage is 16,919,040 bytes of the model-only 32 MiB budget, leaving 16,635,392 bytes before existing voice/runtime/stack allocation. Arithmetic is 4.611 billion mode-lane updates/s at the 48 kHz x2 core and 295.109 billion/s at 192 kHz x4. Those are exact counts, not measured CPU or deadline evidence.

These are synthetic Python double-precision fixtures, not native or production execution. They do not measure CPU or whole-WASM memory, prove all nonlinear 32-contact states/eight-step convergence, enumerate the infinite-beam port-tail supremum, validate float/SIMD runtime, execute plugin/WASM/CTest, or prove audio behavior. The bounded 8,001 Hz low endpoint also drops the MIDI 108 fundamental under the candidate cutoff, so that envelope is accounting only and its support behavior remains BLOCKED for owner decision. Source-accepted host rates above 192 kHz are not bounded by the static pool. Decimator transient aliasing, coupled full-system eigenvalues, and numerical transfer-tail/reduction error remain NOT RUN or BLOCKED pending design decisions.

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
