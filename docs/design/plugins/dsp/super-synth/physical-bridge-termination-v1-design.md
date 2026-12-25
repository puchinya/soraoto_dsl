<!-- agent-doc-type: design -->
<!-- agent-doc-schema: 2 -->

# Issue #7 — Physical Bridge Termination Revision v1 Design

- Issue: [#7](https://github.com/puchinya/soraoto_dsl/issues/7)
- PR: [#8](https://github.com/puchinya/soraoto_dsl/pull/8)
- Normative owner: [Physical Bridge Termination Revision v1](../../../../specs/plugins/dsp/super-synth/physical-bridge-termination-v1-amendment.md)
- Approved contract: [Issue comment #7255766711](https://github.com/puchinya/soraoto_dsl/issues/7#issuecomment-7255766711), SHA-256 `b98efb54b019f4d9f7dc97f375ba1c211144533c692a0a106bd15c9a41137716`

## Context and goals

The current engine-9 bridge profile values are small beside the string impedances. Using them directly as a mechanical load yields a positive near-unity velocity reflection for a stationary board. The captured PCM and bridge-arrival traces show a half-integer modal family before soundboard radiation. This design normalizes the existing profile values as a bridge mobility ratio so the stationary-board boundary has the correct fixed-end sign and limit.

## Requirements traceability

| Requirement | Implementation owner | Evidence |
|---|---|---|
| Existing bridge profile values map to `Zb_eff = Zs / mu_b` | `plugin.c`, `plugin_stage3d.c` | Native boundary mapping test and runtime diagnostic assertions |
| String, bridge, and moving-board powers agree | Engine-9 bridge scatter | One/two/three-string unequal-impedance identity tests |
| Stationary board approaches a fixed end | Bridge boundary | Fixed/free and fixed/fixed synthetic modal counterexample |
| Octave/half-frequency error is independently observable | `piano-pitch-estimator.cjs` analysis helper | Synthetic half-integer family fixture outside the expected-f0 search |
| No acoustic evidence or acceptance is fabricated | Issue #7 / PR #8 status | No new reference captures; historical evidence remains read-only |

## Architecture

Keep the existing aggregate contact solve, bridge wave variables, active-string gather/scatter ordering, board velocity source, bridge force destination, and passive bridge filters. Interpret the existing profile values as `mu_b` without changing their JSON keys or numeric values. For each sample, gather active bridge port impedances and waves, calculate `Zs`, derive `Zb_eff = Zs / mu_b`, solve the shared bridge velocity, derive force and reflected waves, apply existing filters, then write delay lines.

The same scalar equations are used by SIMD and non-SIMD paths. `plugin_stage3d.c` must use the same mapping anywhere it implements this engine-9 boundary; its diagnostic ratios may not bypass the normalization. Diagnostic bridge-impedance fields report the effective `Zb_eff` used in the solve.

No board state, modal coefficient, radiation path, sample mapping, or profile value is retuned. Since `F_bridge` will change scale with the normalized load, synthetic guard/finite/output checks must pass; if they fail, stop without compensating through gains or a new parameter search.

## Data flow and ownership

The active bridge ports own `Z_i`, incident waves `a_i`, and reflected waves `b_i`. The profile owns the key-interpolated normalized mobility `mu_b`. The board model continues to own `v_board`. The shared boundary calculates `Zb_eff`, `v_bridge`, and `F_bridge`; the existing board excitation and feedback code consumes the same force and velocity signals as before. This preserves a single power-conjugate boundary without claiming that the board itself is passive.

## Failure handling

Reject nonfinite or nonpositive `mu_b`, active port impedance, `Zs`, `Zb_eff`, or nonfinite scattering results through the existing guarded engine-9 invalid-contact path. Do not replace them with fallback values. Keep the PR open and product acceptance blocked if a local synthetic regression fails.

## Alternatives considered

- Keeping the existing raw `Zb` values preserves a near-free-end reflection and reproduces the measured half-integer family; rejected.
- Flipping the reflection sign without changing force/velocity coupling violates the existing power-conjugate junction; rejected.
- Shortening the waveguide to hide the half-integer modes changes the configured speaking length and conceals the boundary defect; rejected.
- Changing board/radiation gains or tuning from the captured levels before fixing the string modes would confound separate mechanisms; excluded.

## Verification strategy

Add or extend the strict native boundary test with unequal string impedances for one, two, and three ports, stationary and moving board cases, invalid values, fixed-end reflection, and the string/bridge/board power identity. Extend the synthetic modal test to demonstrate the old fixed/free odd half-integer sequence and the revised integer sequence. Add an independent broad-spectrum helper and fixtures for expected-pitch-local and half-integer-only signals; the helper must report the latter as an octave/modal-family mismatch rather than accepting a local pitch estimate.

Exercise MIDI 30, 36, 60, and 84 (one, two, three, and three active strings) in scalar and SIMD engine-9 builds at 44.1, 48, 96, and 192 kHz. The diagnostic matrix must require guard and active-string-count exports, assert zero guards before and after each render, and verify the actual active count. It analyzes captured production waveguide incident/reflected traces and final output, measuring the first eight modal peaks within 1% of integer multiples; peak prominence and relative energy must reject missing modes. Integrated half-integer bands must be at least 24 dB below the strongest integer-family component. Do not require the fundamental to be the strongest component. Report release comparison separately. Also verify finite samples, scalar/SIMD consistency, diagnostic/release consistency, and unaffected non-grand output.

Run the strict native test, focused diagnostic/release builds and CTest tests, JS syntax and tests, docs validation, and the canonical five-file P3-pinned frozen suite in its historical source context. Inspect CTest registrations before selecting targets; do not run reference-audio or acceptance captures. The known full-CTest baseline remains 47/50 and must be disclosed as such.

## Boundaries

This design supersedes only the v2 bridge-preservation decision for engine 9. The v2 hammer/contact solver stays unchanged. There are no profile-value, public ABI, schema, DSL, quality-threshold, soundboard-model, or radiation changes. No new audio call, dataset, tuning sweep, promotion, Stage 3/4, merge, or Issue closure is authorized. Existing private captures and all frozen C08 artifacts remain unchanged.
