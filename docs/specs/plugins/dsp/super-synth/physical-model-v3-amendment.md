<!-- agent-doc-type: specification -->
<!-- agent-doc-schema: 2 -->

> The current successor proposal is [the key-owned modal bank design](../../../../design/plugins/dsp/super-synth/physical-model-v3-final-design.md), section 9. The owner approved that delta on 2026-12-22. It replaces the conflicting text below, which will be rewritten as the first implementation step.

# Issue #7 — Physical Model Revision v3: Reciprocal Grand Piano Structure

- Status: Draft proposal; no runtime authority until one complete material design is approved
- Owning Issue: [#7](https://github.com/puchinya/soraoto_dsl/issues/7)
- Implementation PR: [#8](https://github.com/puchinya/soraoto_dsl/pull/8)
- Proposed source contract: [Issue comment #7593892922](https://github.com/puchinya/soraoto_dsl/issues/7#issuecomment-7593892922), SHA-256 `1e6be90aa0042ff39483ccd5252cf9cf68e40e1839cfaf159caddd87762964f4`
- Related design: [Physical Model Revision v3 design](../../../../design/plugins/dsp/super-synth/physical-model-v3-design.md)

## Purpose

This draft proposes a physically structured engine-9 model, corrects the saved C8 B>0 diagnostic, and replaces the prior waveguide-only topology proposal with a fixed-order stiff-string modal proposal. The topology change is material and needs one owner approval of the complete package before runtime changes. Until then, the approved v2 contact and Physical Bridge Termination v1 behavior remain authoritative.

This proposal makes no acoustic-quality, physical-measurement, or product-acceptance claim. It authorizes no render, reference call, C08/reserve use, Stage 3/4 operation, tuning, or merge.

## Scope

The proposal applies only to `concert_grand` / engine 9. It keeps the engine ID, Plugin ABI, parameter IDs and ranges, preset identities, maximum 32 voices, note lifecycle, and allocation-free process callback. It leaves engine 2, other engines, Stage3D snapshots, rev5 authoring data, frozen evidence, and historical C08 untouched.

The string candidate uses a fixed-interface modal basis for all 88 keys. No waveguide segment, delay clamp, or per-note fallback is selected: the saved B>0 waveguide scans are not qualified and none establishes a bounded passive realization. The existing 49,152-float per-voice string arena is a hard upper bound for any future state representation; the proposed modal state is smaller.

## Normative requirements

### Rate domain and observable cutoff

The source currently accepts any `dsp_init` integer above 8,000 Hz, substitutes 48 kHz at or below 8,000 Hz, and exposes non-automatable x1/x2/x4 oversampling. Engine 9 currently uses the requested factor without adaptive downgrade. That source behavior is not a reviewed product support policy.

The proposed v3 domain is:

- Integer host rate `Fs_host` from 9,742 through 192,000 Hz, inclusive.
- Oversampling factor `O` is x1, x2, or x4 and `Fs_internal = Fs_host * O <= 192,000 Hz`.
- `oversample` (parameter id 46) remains non-automatable; the requested x1/x2/x4 value is read at the next process-block boundary. `dsp_init` establishes the host rate and clears engine-9 state. Rebuilt or discarded state is included in the energy ledger.
- No rate or factor is silently clamped, downgraded, or interpolated to another supported rate. An unsupported engine-9 configuration produces zero engine-9 output, clears its mechanical state while recording discarded energy, and enters the existing invalid-state guard path. The ABI has no setup-error return; adding a host-readable status is outside this proposal.
- A mode is retained only when `f_n < min(0.43 * Fs_internal, Fs_host / 2)` and `n <= 19`. Modes above the cutoff are omitted, not folded to a lower mode. At the proposed maximum internal rate, B=0 at C8 has 19 modes below `0.43 Fs`; the 19-mode cap is therefore the worst-case B=0 count over this domain. Positive B can only reduce that count. The output decimator must still pass its anti-alias verification for contact transients.

The lower boundary uses the maximum legal `piano_string_unison=1.0` offset at C8: the highest lane is `f1=4188.945687642309 Hz`, and `ceil(f1/0.43)=9,742 Hz`; host Nyquist alone would require 8,378 Hz. Thus every active lane's corrected fundamental is below both the internal modal cutoff and host Nyquist at x1. This domain is a proposal, not an approved narrowing of the current host behavior. Coefficients use closed-form pole conversion at each legal integer rate; no finite rate table or interpolation is used. A rate or factor change takes effect at a block boundary, rebuilds discrete coefficients, and discards energy only for states whose mode or profile is removed.

### Engine-9 pitch and stiff-string modes

Use the endpoint-consistent `grand_midi_hz(float)` from Issue #7 addendum #7539585054 only at engine-9 lane preparation, sympathetic targets, and diagnostic coherent-unison preparation. Compute in double precision and scale by exact powers of two before converting to float. Do not change shared `fast_exp2`, `midi_hz`, `cents_factor`, filter tracking, or another engine.

For lane `i`, preserve its unison offset and snapshot

`B_i = interpolated_profile_inharmonicity_b * note_snapshot / 0.06597007256584347`.

This profile mapping is provisional and is not an SI measurement. With corrected lane fundamental `f1_i`, the target fixed-end modes are

`f_n_i = n * f1_i * sqrt((1 + B_i*n*n)/(1 + B_i))`, for `n = 1..8`.

The proposed reduced string has up to 19 fixed-interface modes per active lane, including every target mode below the declared cutoff in the supported domain. Hammer participation is evaluated at the physical strike position, `phi_n(x_h)=sin(n*pi*x_h/L)`. Bending rigidity and tension use the same B law; no fitted phase-delay coefficient or audio score selects the modes. The dimensionless B values in rev5 are microphone-derived profile estimates, not measured SI identification. `f1` is the corrected speaking fundamental; `f0=f1/sqrt(1+B)` is the unstiffened-string fundamental. The formula defines each retained target directly, so the fixed-boundary candidate has no numerical phase-root search or extra allpass roots; the complete coupled generalized eigenproblem is still checked separately.

### Modal mass, moving bridge, and contact

For positive characteristic impedance `Z_i`, lane length `L_i`, and `B_i`, set `f0_i=f1_i/sqrt(1+B_i)`, `c_i=2*L_i*f0_i`, `mu_i=Z_i/c_i`, `T_i=mu_i*c_i*c_i`, and `EI_i=B_i*T_i*L_i*L_i/(pi*pi)`. With fixed-interface shapes `phi_n=sin(n*pi*x/L_i)`, form the complete symmetric matrices by `M_ab=integral(mu_i*phi_a*phi_b dx)` and `K_ab=integral(T_i*phi'_a*phi'_b + EI_i*phi''_a*phi''_b dx)`. For the fixed end, this gives `m_n=mu_i*L_i/2` and `k_n=m_n*(2*pi*f_n)^2`. These normalized quantities are provisional where source impedance lacks measured SI provenance.

Use fixed-interface shapes plus a bridge constraint/lifting shape:

`u_i(x,t) = sum(n=1..8, q_i,n(t)*sin(n*pi*x/L_i)) + (x/L_i)*q_b,i(t)`.

The agraffe endpoint is fixed. The bridge endpoint is the shared board displacement `q_b,i = w_i^T*x_board`, with frozen zone weights `w_i`. Include the lifting shape in the same integral assembly: for one string its lifting mass is `mu_i*L_i/3`, its fixed-interface/lifting mass cross term is `mu_i*L_i*(-1)^(n+1)/(n*pi)`, its lifting tension stiffness is `T_i/L_i`, and its fixed-interface/lifting stiffness cross term is zero. Assemble board coupling from these same matrices. The assembled mass and stiffness must be symmetric positive definite; damping must be positive semidefinite. Apply bridge force and velocity at the same power-conjugate boundary coordinate. A sine-only fixed-end basis with zero bridge displacement is not a valid bridge coupling.

Retain the v2 hammer mass, unilateral contact, convex felt potential, and discrete-gradient energy law. The hammer compression is the physical hammer position minus the modal string displacement at `x_h`. Apply contact force through the collocated modal participation vector and apply the equal-and-opposite force to the hammer. Do not reuse the waveguide-specific `1/(2Z)` contact term.

Advance the assembled linear mechanical coordinates with `q1-q0=dt*v_mid` and `M*(v1-v0)/dt + D*v_mid + K*q_mid = G*F_contact + F_external`, using one shared trapezoidal step. Define each unilateral compression from the relative hammer/string displacement at `x_h`; use the v2 convex felt potential's discrete gradient so its potential-energy difference equals discrete force work. Apply each force through the same contact participation vector to the hammer and string. All simultaneous hammer contacts are solved together with the shared board. Eliminating independent string/modal blocks leaves a diagonal local contact compliance plus a rank-at-most-three board correction, so each semismooth Newton update uses at most 32 scalar residuals and one 3x3 solve. Bound the solver to eight iterations, require scaled residual `<=1e-10`, and fail closed if it does not converge. Voice-order updates are forbidden. The waveguide-only `1/(2Z)` closure is retired with the waveguide; it is not reused.

### Discrete poles, loss, and energy

For each isolated target mode, define continuous pole Q as `Q_n > 0.5` and the desired discrete stable pole

`f_d,n = f_n * sqrt(1 - 1/(4*Q_n*Q_n))`,
`r_n = exp(-pi*f_n/(Q_n*Fs_internal))`,
`z_n = r_n * exp(i*2*pi*f_d,n/Fs_internal)`.

Recover the continuous coefficients with the inverse bilinear map `s_n=2*Fs_internal*(z_n-1)/(z_n+1)`. For any chosen `m_n>0`, set `d_n=-2*m_n*Re(s_n)` and `k_n=m_n*abs(s_n)^2`. Then `d_n>=0`, `k_n>0`, and trapezoidal integration reproduces the desired discrete pole. In the undamped limit, this is the explicit prewarp `omega_c=2*Fs_internal*tan(pi*f_n/Fs_internal)`. The coupled string/board network uses the same bilinear step and reciprocal port scale; its coupled modes and admittance are verified separately because component target poles do not by themselves prove the coupled spectrum. `f_n` is the undamped target natural frequency; `f_d,n` is the continuous damped frequency and Q is the continuous pole quality factor.

Do not reuse the waveguide low-pass state in the modal recurrence. For legacy decay mapping, each old termination has `H_e(z)=g_e*((1-h_e)+h_e*a_e/(1-(1-a_e)*z^-1))*A_e(z)`, where `g_e` is its held/released scalar return gain and `A_e(z)=(z^-1-a_disp)/(1-a_disp*z^-1)` is the actual allpass; the agraffe's fixed-end sign does not affect magnitude. This transfer follows the implemented updated-state recurrence `lp1=(1-a_e)*lp0+a_e*x`, `y=(1-h_e)*x+h_e*lp1`. Evaluate `|H_agraffe(e^jΩ_n)*H_bridge(e^jΩ_n)|` at `Ω_n=2*pi*f_n/Fs_internal` to obtain amplitude `rho_n` per fundamental circulation. If `0<rho_n<1`, map the decay rate to `Q_n=-pi*f_n/(f1_i*ln(rho_n))`; `rho_n=1` maps to the undamped limit. A result outside `Q_n>0.5` is invalid pending a separately approved real-pole model. Omit the old dispersion allpass from the new recurrence because stiffness is represented by `B` and `f_n`; its phase does not move the specified eigenfrequency. This is an intentional topology change, not a claim of equivalence to the old waveguide.

The energy ledger includes hammer kinetic/felt potential, modal string `0.5*(v^T M v + q^T K q)`, board modes, sympathetic modes, nonnegative string/board/contact losses, and explicitly discarded energy on reset, retrigger, steal, release return, size/profile change, or invalid-state clear. The midpoint/Tustin update and collocated forces must make all internal port work cancel. Native coupled-energy and float-rounding tests remain NOT RUN.

### Shared board and sympathetic modes

Keep one reciprocal three-zone board owned by the plugin instance. Each board mode uses a rank-one residue and a symmetric positive-semidefinite port. Gather all string bridge forces and sympathetic terms, solve one common board system per internal sample, then scatter once. Board mode order, voice order, and SIMD lane order must not change the mathematical result.

For continuous target frequency `f` and `Q > 0.5`, use the same target damped pole and inverse bilinear coefficient mapping above. This replaces the unwarped `omega=2*pi*f` midpoint coefficients. Board size changes rebuild coefficients at the existing block boundary and account for discarded old state energy.

Keep two passive sympathetic oscillators per inactive key, with targets from the same B law and the same discrete-pole mapping. For oscillator velocity `u_mid`, board velocity `w^T*v_board`, and `C>=0`, set `F_s=C*(w^T*v_board-u_mid)`; apply `-w*F_s` to the board and `+F_s` to the oscillator. Their common-solve reduction is `F_s=(C/(1+C*b))*(w^T*v_board-h)` for the oscillator's passive discrete mobility `b` and free term `h`. This gives nonnegative loss `dt*C*(w^T*v_board-u_mid)^2`. Sympathetic level zero sets `C=0` exactly and contributes no board force or matrix term. Any held or releasing grand voice on a key disables and clears that key's sympathetic state; return to inactivity starts from zero with discarded energy recorded.

The old rev5 board-to-mechanical projection remains provisional: `alpha=max(0,dot(w,r)/dot(w,w))`, `c=sqrt(alpha*omega_c)*w`, and the exact same `c` is used at both reciprocal ports; zero `w` yields zero residue. The 24-row inventory has six disconnected modes (19–24), `alpha` range `0..0.000616251126993`, `c` range `0..1.96633295925`, and rank-one residue range `0..0.000525236712`. Those six modes remain mechanically disconnected and therefore produce no force-driven board response despite nonzero legacy radiation gains; this is an explicit calibration gap, not a license to invent residues. This is a projection of a microphone-derived proxy, not measured mobility. Keep rev5 immutable; rev6 fields must be complete and validated, with no runtime fallback.

## Observable behavior

| Control | Proposed engine-9 effect | Required compatibility evidence |
|---|---|---|
| `master_gain` (id 1) | Output-only gain on the completed engine-9 mix; zero mutes dry and board radiation while mechanics continue. | Mechanical traces unchanged at zero and nonzero gain. |
| `voice_gain` (id 2), per-note expression, amp envelope (ids 16–19), per-note amplitude modulation | Scale only that note's direct string/contact observation. Never scale shared board force or an already-coupled tail. | Compare old/new output and bit-identical mechanical traces under each control. |
| `piano_soundboard_mix` (id 75) | Output-only board-radiation gain; zero mutes board radiation while board mechanics and tails continue. | Mechanical traces unchanged at zero and nonzero mix. |
| `piano_soundboard_size` (id 74) | Physical board coefficients; commit at the next block boundary and account for energy discarded by rebuild. | Lifecycle and energy accounting. |
| `piano_sympathetic` (id 76), `piano_string_damping` (id 71), pedals | Nonnegative mechanical coupling/loss or note lifecycle; sympathetic zero disconnects exactly. | Zero-level disconnect, held/release/return and pedal tests. |
| `piano_string_unison` (id 72), `piano_inharmonicity` (id 73), hammer hardness (id 69), strike position | Physical string geometry, B hypothesis, or contact excitation. | Fixed-boundary spectrum, contact energy and lane participation. |
| `pan` (id 39), `piano_stereo_width` (id 77), generic noise and output filters | Output-only; do not enter board force or modal mechanics. | Mechanical traces unchanged. |
| `piano_hammer_noise` (id 70) | Direct impact-radiation component only; no random force is injected into the mechanical state. | Mechanical traces unchanged when varied. |

`plugin.c` currently multiplies `(bridge_radiated + longitudinal)` by `expr_volume * amp_env * voice_gain` before board drive. The proposal removes those factors from mechanical drive. A shared board tail therefore cannot be scaled by one note after voices have coupled. A note release still changes its physical damping and pedal-controlled lifecycle, but its amp envelope does not fade the shared mechanical tail. This is an observable engine-9 compatibility change and needs the same complete owner approval as the modal topology.

## Error and boundary behavior

Invalid rates/factors, missing profile data, nonfinite or negative coefficients, non-positive mass/impedance, non-PSD damping, a failed 32-contact solve, singular board solve, excessive residual, or failed energy identity must fail closed. Do not clamp a frequency, change mode number, silently reduce oversampling, add a delay, or switch to another model. Unsupported engine-9 settings produce zero engine-9 output under the existing ABI and clear mechanical state with discarded energy recorded; a host-readable error channel would require a separately approved ABI change.

Modes with `n>19`, `f_n>=0.43*Fs_internal`, or `f_n>=Fs_host/2` are omitted. They are not aliased into a lower mode. The existing decimator's response for nonlinear contact transients remains a required verification item.

## Security and privacy

The runtime path adds no allocation, import, file, network, or persisted project state. Profile generation remains offline. Frozen C08, reference, and historical evidence remains immutable. The proposed work uses no new acoustic render or reference call.

## Verification strategy

1. Reproduce the correction overlay without changing its historical JSON. Verify actual f1 residuals and section-convention sensitivity for the six saved rows.
2. Sweep all MIDI 21–108 active lanes over every legal integer host/internal rate combination; check corrected f1, B=0 and snapshot-endpoint modal poles, mode count, cutoff, and no alias or extra fixed-boundary roots. Preserve 15-cent gates.
3. Test the actual engine-9 pitch helper over 89,001 pitches, 222 lane inputs, octave-neighbor floats, monotonicity, and `<=0.01` cent; prove engine 2 unchanged.
4. Native tests: fixed-end modal spectrum, physical strike-position participation, moving bridge transfer, positive mass/stiffness, PSD damping, inverse-bilinear pole readback, board reciprocity, passivity, zero-input energy, simultaneous contact convergence, voice-order permutation, reset/steal/size energy, sympathetic zero-level and lifecycle, invalid-state rejection, SIMD/scalar agreement, and expression/output separation.
5. Measure worst-case state bytes, note preparation, 32-voice/3-string/19-mode work, 8-step joint contact bound, board solve, imports, and output-decimator anti-alias behavior. The fixed upper bound is 1,824 oscillator updates per internal sample (350.208 million updates/s at 192 kHz) plus at most 32 contact residuals and one 3x3 solve for each of eight Newton iterations. No capacity or dynamic voice limit may be silently changed.
6. Only after all declared math and structural gates pass may the existing maximum-24 synthetic WASM executions at 48 kHz x2 run. No audio acceptance, tuning, full CTest, C08/reserve, Stage 3/4, or merge is included.

## Open owner decision

Approve or revise one complete package: all-key 19-mode stiff-string topology; the exact proposed host/internal rate domain and mode cutoff; modal mass/stiffness and moving-boundary formulation; joint contact solver and eight-step bound; removal of the 49,152-float-per-voice waveguide arena and its replacement with a fixed 640-float-per-voice modal bank; discrete-pole/loss mapping; and the listed engine-9 control changes. At 32 voices the modal bank is 81,920 bytes; its bounded worst-case work is 1,824 oscillator updates per internal sample. The prior approved contract explicitly rejected a reduced string fallback, so this new all-key modal topology cannot authorize runtime work by itself. Issue #7 stays `phase:design` + `blocked` until this single approval is recorded.
