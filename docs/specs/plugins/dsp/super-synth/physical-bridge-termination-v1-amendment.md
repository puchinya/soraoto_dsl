<!-- agent-doc-type: specification -->
<!-- agent-doc-schema: 2 -->

# Issue #7 — Physical Bridge Termination Revision v1

- Issue: [#7](https://github.com/puchinya/soraoto_dsl/issues/7)
- Implementation: [PR #8](https://github.com/puchinya/soraoto_dsl/pull/8)
- Approved contract: [Issue comment #7255766711](https://github.com/puchinya/soraoto_dsl/issues/7#issuecomment-7255766711), SHA-256 `b98efb54b019f4d9f7dc97f375ba1c211144533c692a0a106bd15c9a41137716`
- Design: [Physical Bridge Termination Revision v1](../../../../design/plugins/dsp/super-synth/physical-bridge-termination-v1-design.md)

## Purpose

Define the engine-9 bridge boundary normalization that replaces the current near-free-end reflection with a fixed-end limit when the board is stationary. This amendment responds to the independent spectral and bridge-wave finding in PR comment [#7255518019](https://github.com/puchinya/soraoto_dsl/pull/8#issuecomment-7255518019).

## Scope

This amendment applies to `concert_grand` engine 9 only. It supersedes the bridge-preservation requirement in the approved [Physical Model Revision v2 amendment](physical-model-revision-v2-amendment.md) for this source revision. The v2 aggregate hammer/string contact solver and all other v2 requirements remain in force.

The private profile values currently stored as `bridge.impedance_bass` and `bridge.impedance_treble` retain their names and numeric values but represent a positive, dimensionless normalized bridge mobility ratio `mu_b`. This is an internal model normalization, not a measured mechanical admittance or SI calibration.

## Normative requirements

### Normalized bridge mobility

For active bridge-arrival velocity waves `a_i` and finite positive characteristic impedances `Z_i`, let `Zs = sum_i(Z_i)`. Interpolate `mu_b` from the existing bass/treble profile values for the current key. Require finite `mu_b > 0` and compute:

```text
Zb_eff   = Zs / mu_b
v_bridge = (2 * sum_i(Z_i * a_i) + Zb_eff * v_board) / (Zs + Zb_eff)
b_i      = v_bridge - a_i
F_bridge = Zb_eff * (v_bridge - v_board)
```

`Zb_eff`, `Zs`, the numerator, and the resulting velocity and force must remain finite, with `Zb_eff > 0` and `Zs > 0`. No invalid-impedance fallback is permitted. A failure uses the existing engine-9 contact guard path.

For one string and a stationary board, the velocity-wave reflection coefficient is:

```text
R = b/a = (mu_b - 1) / (mu_b + 1)
```

Thus `0 < mu_b < 1` gives a negative reflection, and `mu_b -> 0+` approaches the fixed-end limit `R -> -1`. With the existing profile range near `0.003–0.00405` and `Z_i≈1`, the expected reflection is approximately `-0.994` to `-0.992`. The private profile values and preset schema remain unchanged.

### Power-conjugate scattering

For the shared string/bridge port, preserve the algebraic identity:

```text
P_string = sum_i Z_i * (a_i^2 - b_i^2)
         = F_bridge * v_bridge
         = F_bridge^2 / Zb_eff + F_bridge * v_board
```

The first term in the final expression is nonnegative for positive `Zb_eff`; the second is work exchanged with the moving board. This local junction identity does not establish passivity of the complete board, radiation, or instrument model. Existing passive per-string bridge filters remain after scattering and retain their current order and bounds.

### Modal boundary behavior

With both ends fixed in the deterministic zero-dispersion test fixture, the string mode sequence is integer multiples of its configured fundamental. The prior low-load reflection is retained only as a test counterexample and exhibits the fixed/free odd half-integer sequence. Runtime pitch qualification must include a broad spectral/modal analysis independent of the expected pitch search window; it must not require the fundamental to be the loudest partial.

## Observable behavior

The stationary-board reflection changes sign for engine 9 while the board velocity and bridge force remain power-conjugate. The engine-9 scalar and SIMD waveguide paths use the same normalized mobility mapping. The final output no longer has a dominant synthetic odd half-integer family under the contracted test threshold.

## Error and boundary behavior

Nonfinite or nonpositive active string impedances, `Zs`, or `mu_b`, overflow in the normalization or scattering arithmetic, and nonfinite outputs terminate the current contact through the existing guarded invalid-state path. The runtime does not substitute unit impedances or clamp invalid values into the valid range.

## Security and privacy

The production path adds no public exports, runtime allocation, file access, network access, or persisted data. Verification uses synthetic notes and fixtures only. Existing private C08 waveforms remain immutable and are not recaptured or republished.

## Verification strategy

Use a strict native C test for one-, two-, and three-string scattering with unequal impedances, moving-board velocity, invalid inputs, the fixed-end limit, and the power identity. Use deterministic synthetic modal fixtures to distinguish fixed/free odd half-integer modes from fixed/fixed integer modes. A separate broad-spectrum analyzer must flag a half-integer synthetic signal even when its expected-f0-constrained estimate falls within the old local search window. Exercise the actual engine-9 scalar and SIMD paths and final output at MIDI 30, 36, 60, and 84. MIDI 30 adds the one-string case; MIDI 36/60/84 retain the existing two/three/three-string coverage, with actual active counts asserted, at sample rates 44.1, 48, 96, and 192 kHz. The first eight modes in the zero-dispersion fixture must lie within 1% of the integer sequence; integrated half-integer-band amplitude in the runtime fixture must be at least 24 dB below the strongest integer-family component.

Run focused diagnostic and release build/CTest selections, the strict native tests, JS syntax checks, docs validation, and the canonical P3-pinned frozen regression. Inspect and explicitly exclude reference-audio, acceptance, full-range calibration, and production-lifecycle targets from this synthetic-only verification. Disclose the historical 47/50 full-CTest baseline and do not claim full-suite PASS.

## Compatibility and acceptance boundary

The public Plugin ABI, engine identity, public parameter list, preset values and schema, contact solver, bridge filters, soundboard modal model, radiation gains, launch mapping, and unrelated engines remain unchanged. This revision does not establish acoustic acceptance. It authorizes no new reference render, capture, parameter sweep, tuning, promotion, Stage 3/4, or use of the 1,962-call reserve. Keep Issue #7 open and blocked for acoustic acceptance and keep PR #8 open and unmerged.
