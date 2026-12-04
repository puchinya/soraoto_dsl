<!-- agent-doc-type: specification -->
<!-- agent-doc-schema: 2 -->

# Issue #7 — Physical Model Revision v2: Coupled Passive Hammer–String Junction

- Issue: [#7](https://github.com/puchinya/soraoto_dsl/issues/7)
- Implementation: [PR #8](https://github.com/puchinya/soraoto_dsl/pull/8)
- Approved implementation contract: Issue comment [#7250809405](https://github.com/puchinya/soraoto_dsl/issues/7#issuecomment-7250809405), SHA-256 4865a660c4e9f8880ba092de0381f89fb84b62855ec22131ebc83ed6c5ce8f79
- Owner approval record: Issue comment [#7250804580](https://github.com/puchinya/soraoto_dsl/issues/7#issuecomment-7250804580)
- Architecture: [Physical Model Revision v2 design](../../../../design/plugins/dsp/super-synth/physical-model-revision-v2-design.md)

## Purpose

Define the approved engine-9 coupled hammer/string contact revision so the local junction equation, state transitions, error behavior, compatibility boundary, and verification claims have one normative owner.

## Scope

This amendment defines a new source revision for engine 9, concert_grand. For this revision only, it supersedes the v1 experiment restriction against changing the contact equation. It does not rewrite or reinterpret the approved v1, experiment-02, or C08 contracts, reports, builds, calls, or terminal decision. Those remain historical authority for their original source and evidence.

The model change is a collocated unilateral aggregate hammer/string junction. It preserves existing traveling-wave strings, string impedances and their ratios, bridge junction, bridge termination, board, radiation gains, launch mapping, profiles, presets, parameter schema, engine value, and Plugin ABI. The aggregate contact has one hammer state shared across active strings. This amendment does not establish whole-instrument passivity, acoustic quality, or acceptance.

## Normative requirements

### Felt potential

For nonnegative normalized compression q, P(q,p) is the existing piecewise interpolation between q² and q³ for 2 ≤ p ≤ 3, and between q³ and q⁴ for 3 ≤ p ≤ 4. Given frozen strike hardness h in [0,1], scale s > 0, normalized cap C > 0, force scale S ≥ 0, and stiffness k ≥ 0:

K = S k

g(x) = K ((1-h) P(clamp(x/s, 0, C), p_soft) + h P(clamp(x/s, 0, C), p_hard))

U(x) = 0 for x ≤ 0. Integrate the polynomial exactly for 0 < x ≤ sC. For x > sC, continue U linearly using the saturated force g(sC). Compression state is not clipped at sC.

Define the discrete elastic gradient G(x,y) = (U(y)-U(x))/(y-x) when x and y differ, and G(x,x) = g(x). The implementation evaluates the interval average by splitting at 0 and sC and using the finite power-sum identity for close endpoints. It must avoid cancellation and division by zero.

### Coupled contact solve

For active strings i with incident velocity waves a_i and b_i and positive characteristic impedance Z_i, let Z = ΣZ_i and V0 = Σ Z_i(a_i+b_i)/Z. This is the full impedance-weighted wave sum. The half-sum remains only in the existing transverse radiation proxy.

For old compression x, hammer velocity v, sample interval dt, and nonnegative loss coefficient c, solve one nonnegative force F:

v1 = v - dt F/m

r = v - V0 - F(dt/(2m) + 1/(2Z))

y = x + dt r

G = G(x,y)

L = clamp(1 + cr, loss_min, loss_max), where 0 ≤ loss_min ≤ 1 ≤ loss_max

F = G L

Use monotone bisection on [0, g(sC) loss_max] for exactly 40 iterations for a nonzero root, then use the final midpoint. A zero right-hand side at force zero returns zero force exactly. A zero bracket is handled without division. Reject invalid or nonfinite inputs and results, an unbracketed root, or a force residual greater than 1e-7 max(1, upper).

The trial compression y stays signed through the solve and discrete gradient. If y ≤ 0 and r ≤ 0, store compression zero, set contact inactive for the next sample, preserve v1, and retain this sample's solved force for scattering. Otherwise store max(y,0). An inactive next sample applies no contact force and does not integrate the hammer until note initialization.

### Wave scattering and local energy identity

Each active string receives force allocation F_i = F Z_i/Z and outgoing waves:

out_a_i = b_i + F/(2Z)

out_b_i = a_i + F/(2Z)

The local aggregate port velocity is Vs = V0 + F/(2Z). The contact's local identities, in model units, are:

ΔEh = 0.5 m(v1²-v²) + U(y)-U(x)

ΔEwaves = dt Σ Z_i(out_a_i² + out_b_i² - a_i² - b_i²) = dt F Vs

D = dt(F-G)r ≥ 0

energy_residual = ΔEh + dt F Vs + D

The double helper tests require the absolute residual to be at most 1e-7 times max(1e-9, |ΔEh|+|dt F Vs|+|D|, 0.5 m v²+U(x)). Float scatter tests use a 2e-5 relative tolerance with an energy-scale floor of 1e-9. These identities establish local junction passivity only.

### Strike hardness, noise, and invalid state

Compute effective felt hardness once at each strike, including a legato retarget that starts a new contact. Store it on the voice and use that value for felt stiffness, mass, loss, and exponents throughout the contact. Reset it with hammer state on note initialization and voice reuse. UI hardness edits apply to a later strike. Preserve the existing launch mapping.

Keep the deterministic physical noise-filter state update and the existing contact-transient radiation path. Remove stochastic multiplication of contact force. Do not change the production radiation mix or the bridge algorithm.

All active string impedances must be finite and positive. Invalid inputs terminate contact, zero force, compression, and hammer velocity, and increment the existing guard count in guard builds. Invalid output is never treated as successful acoustic output. Do not replace an invalid impedance with a fallback value.

## Observable behavior

The public Plugin ABI, parameter list, engine identity, presets, and profile values remain the same. For an active concert-grand strike, the hammer exchanges force with the full impedance-weighted aggregate string port. A contact that separates retains its final impulse for the current scatter and becomes inactive on the next sample. Hardness changes affect later strikes, and the existing transverse/bridge/contact/longitudinal radiation paths remain independently diagnosable.

## Error and boundary behavior

Reject nonfinite or physically inadmissible solver inputs and any nonfinite intermediate, unbracketed root, excessive force residual, or excessive local energy residual. A zero right-hand side returns exact zero force. Compression may exceed the force cap without being clipped in state; potential continues linearly above the cap. At separation, signed trial compression participates in the solve before stored compression is reset to zero. Invalid runtime impedance or solve results terminate contact and increment the existing guard diagnostic when compiled in.

## Security and privacy

The production plugin path adds no public exports, runtime allocation, file or network access, or persisted data. The offline analyzer reads frozen C08 WAVs and private evidence only through authenticated read-only readers. No generated acceptance audio or private audio data is added to this change.

## Verification strategy

Compile the shared helper as strict native C11 and test force-root agreement against an independent refined reference, local energy/dissipation, one/two/three-string float scattering, signed separation impulse, caps, hardness endpoints, loss clamps, rates, and invalid values. Run synthetic-only diagnostic/scalar/release WASM tests for lifecycle, finite/guard behavior, ablations, board source separation, and bridge-port power identity. Historical C08 analysis is read-only and is not acceptance evidence. Do not run any new reference-audio or acceptance capture under this amendment.

## Compatibility and acceptance boundary

No parameter, preset value, generated profile, schema, engine number, sample mapping, interpolation, MIDI EQ, gain, limiter, quality threshold, or ABI changes are permitted. The new model is not an acoustic PASS. No new reference audio call, α sweep, budget allocation, Stage 3/4 run, promotion, or acceptance work is authorized by this amendment. A future comparison against stored α=1 requires a separate approval and budget amendment. Any new bridge or board model requires a separate design decision.

## Separate acoustic-diagnostic follow-up

The later owner-authored PR #8 follow-up contract [comment 7253609970](https://github.com/puchinya/soraoto_dsl/pull/8#issuecomment-7253609970) governs one private diagnostic dataset. Its nine-call budget amendment was explicitly approved and recorded in [Issue comment 7254664188](https://github.com/puchinya/soraoto_dsl/issues/7#issuecomment-7254664188), exact contract SHA-256 `cda69c3936922128b018fa9d5e04e1a3af601708bbce1ff47e74f9d4670296e3` (1,339 bytes). This does not revise this amendment's model equations or turn waveform diagnostics into acoustic acceptance.

The optional `SORAOTO_SUPERSYNTH_ACOUSTIC_CAPTURE` artifact is OFF by default and requires both `BUILD_TESTING=ON` and `SORAOTO_SUPERSYNTH_GUARD_DIAGNOSTICS=ON`. Capture-only exports and fixed trace buffers exist only in that isolated artifact. Release artifacts retain the production Plugin ABI and contain no capture exports or trace storage. The trace reads actual runtime values at a common 96 kHz internal sample index, drains after each 48 kHz host callback, and performs no allocation, random-number generation, DSP arithmetic, feedback, normalization, clipping, or resampling.

The authorized cells are C2/MIDI 36 for 10 seconds, C4/MIDI 60 and C6/MIDI 84 for 5 seconds, each at velocities 32, 80, and 120, using a fresh reset instance and one held Note On per cell. This separate diagnostic authorization adds exactly nine captures to the historical 3,293 charged calls, setting the cumulative cap to 5,264 while keeping the 1,962-call acceptance reserve unchanged. It authorizes no new evaluator/acceptance calls, tuning, Stage 3/4, promotion, or retry. The dataset remains private, raw, and explicitly non-acceptance evidence.
