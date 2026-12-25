<!-- agent-doc-type: design -->
<!-- agent-doc-schema: 2 -->

# Issue #7 — Physical Model Revision v2 Design

- Issue: [#7](https://github.com/puchinya/soraoto_dsl/issues/7)
- PR: [#8](https://github.com/puchinya/soraoto_dsl/pull/8)
- Normative owner: [Physical Model Revision v2 amendment](../../../../specs/plugins/dsp/super-synth/physical-model-revision-v2-amendment.md)
- Approved implementation contract: [Issue comment #7250809405](https://github.com/puchinya/soraoto_dsl/issues/7#issuecomment-7250809405), SHA-256 4865a660c4e9f8880ba092de0381f89fb84b62855ec22131ebc83ed6c5ce8f79
- Approval record: [Issue comment #7250804580](https://github.com/puchinya/soraoto_dsl/issues/7#issuecomment-7250804580)

## Context and goals

Replace the explicit hammer update with one collocated unilateral junction solve shared by scalar and SIMD wave gathering/scattering. The helper owns only the aggregate felt contact math. Existing bridge, termination, board, longitudinal, radiation, launch, delay-line, and profile behavior retain their ownership.

## Requirements traceability

| Approved requirement | Owner / evidence |
|---|---|
| Full impedance-weighted incident velocity and coupled nonnegative force root | `src/grand_contact_math.h`; `src/plugin.c::grand_strings_step`; `test/grand-contact-math.test.c` |
| Preserve terminal impulse and local energy balance | `GrandContactResult`; host separation, scatter, and multistep tests |
| Freeze hardness per strike and reset/reuse safely | `Voice::grand_hammer_felt_hardness`; synthetic runtime lifecycle and mid-contact edit tests |
| Keep ABI, profiles, bridge/board/radiation equations, and evidence immutable | Runtime descriptor assertions, diagnostic ablations, bridge-port test, frozen C08 authentication |
| No new acoustic calls or acceptance claim | Synthetic-only runtime suite; read-only C08 analyzer; delivery status remains BLOCKED |

## Architecture

1. Gather all active string waves and impedances before writing any delay line.
2. Compute the full impedance-weighted incident velocity for contact. Keep the prior half-sum average as the transverse radiation proxy.
3. Freeze effective hardness in voice state at strike or legato retrigger. Interpolate stiffness, mass, and loss from this stored value.
4. Call the freestanding C11 helper with double inputs. It computes the discrete gradient and 40-step force root. Cast the single solved force to float once for the existing scatter.
5. Preserve the terminal contact impulse in both outgoing waves, store the solved hammer state, and mark a separated contact inactive for the following sample.
6. Continue the existing bridge, termination, delay-line, longitudinal, soundboard, and dry-radiation sequence without changing its equations or order.

The helper has fixed work: three polynomial powers, fixed-size arithmetic, and exactly 40 bisection iterations for a nonzero root. It does not allocate, call libm, recurse, or loop based on an unbounded input.

## Data flow and ownership

- src/grand_contact_math.h defines the private input/result structures and scalar solver. It is included only by the SuperSynth implementation and the host math test.
- src/plugin.c supplies the current strike parameters and gathered string port, resets frozen hardness with hammer state, and applies guard behavior for invalid results.
- The production source has no runtime legacy/new switch and gains no public exports. Test-build ablation and soundboard diagnostics are used to measure existing dry transverse, bridge, contact-transient, longitudinal, board, and total-mix contributions.
- A synthetic bridge-port test evaluates the existing junction power identity before termination, including the board-return term's sign. It does not claim passive board feedback.
- test/tools/analyze-issue7-physical-model-v2.cjs reads authenticated C08 WAVs and reports official signed residuals, hard failures, absolute stereo window energy, measured-fundamental harmonic bands, and time-varying spectra. It never renders or publishes evidence.

## Historical C08 evidence

Read-only analysis used the authenticated six-alpha, seven-cell C08 ledger at HEAD cbd17ccbb099101ed501cdbb21819a92bc127943. Its original diagnostic WASM SHA-256 is f36b18c705a4ac1c965f10712ae2ebde86106c6048b3f5f6a59036e721163fd3. The final report verified all 42 saved cells, frozen evidence unchanged, and zero writes, renders, or acoustic calls during analysis. Every alpha fails the 96/124 post-attack-shape gate; no candidate is eligible.

| Alpha | Research loss | Official failures | Eligible |
|---:|---:|---|---|
| 1.0 | 25.284152 | 96/124 post-attack shape, 10.198791 dB | No |
| 0.5 | 27.536001 | 96/124 post-attack shape, 10.049051 dB | No |
| 0.65 | 27.637578 | 96/124 post-attack shape, 10.190600 dB | No |
| 0.8 | 26.442809 | 96/124 post-attack shape, 10.283159 dB | No |
| 1.2 | 24.409515 | 96/124 post-attack shape, 10.241609 dB | No |
| 1.4 | 23.919710 | 96/124 post-attack shape, 10.358623 dB | No |

Alpha 1.4 has the lowest stored research loss, 5.396% below α=1, and still fails the unchanged official shape threshold by 0.358623 dB. This historical parameter experiment is not a causal test of the new junction and does not authorize any new audio call.

## Failure handling

The helper rejects nonfinite and inadmissible values, an unbracketed or inaccurate root, and a local energy residual beyond tolerance. The plugin terminates the contact, clears its force/compression/velocity, and increments the existing guard counter for invalid ports or solver results in guard builds. It never substitutes a unit impedance. Diagnostic output is not treated as an acoustic PASS.

## Alternatives considered

- An explicit force update was rejected because it does not solve the hammer and string port together.
- Independent per-string felt contacts and rigidly tied string velocities were rejected; the approved model uses one aggregate felt state and preserves the existing multi-string waveguides.
- Zeroing the force on the terminal separation sample was rejected because it discards the final impulse.
- A board or bridge redesign was rejected for this revision; the existing junction is measured through synthetic power identities and source diagnostics.
- New parameter search, an α sweep, or reference-audio candidate calls were rejected because this contract authorizes structural implementation and synthetic verification only.

## Verification strategy

The host C test compiles the header directly with strict C11 warnings and checks force-root agreement against a refined long-double reference, signed-separation impulse, exact potential behavior, local energy/dissipation, invalid inputs, and float scatter at one, two, and three unequal-impedance strings.

The WASM runtime test uses synthetic notes only. It covers retrigger, legato, reset, voice steal, hardness edits during contact, no spurious recontact, finite/guard state, scalar/SIMD where supported, diagnostic/release equivalence, non-grand regression, source ablations, pitch/decay, and CPU timing. The host math CTest and runtime regression are explicitly selected; reference-audio, acceptance, full-range calibration, and production-lifecycle targets are excluded from this verification run and are not described as passing.

Build diagnostic and release artifacts in separate directories. Use the canonical P3-pinned frozen-suite runner against its historical source context. Preserve the three disclosed full-CTest baseline failures. No test in this design consumes the C08 experiment cap or 1,962-call acceptance reserve.

## Boundaries

Do not edit C08 evidence, the old contact-loss runner, offline publication code, presets, generated profile headers, ABI, thresholds, board/radiation architecture, or reference files. Do not run new Salamander captures, promotion, Stage 3/4, or acceptance. If local mathematics or synthetic runtime behavior fails, fix only the demonstrated defect and rerun its focused checks. Product acceptance remains blocked until a separate authorized acoustic plan passes.

## Separate synchronized acoustic diagnostics

The owner-authored [PR #8 follow-up contract](https://github.com/puchinya/soraoto_dsl/pull/8#issuecomment-7253609970) adds a data-only investigation after the v2 implementation. The owner explicitly approved the separate nine-call budget amendment in [Issue comment 7254664188](https://github.com/puchinya/soraoto_dsl/issues/7#issuecomment-7254664188), SHA-256 `cda69c3936922128b018fa9d5e04e1a3af601708bbce1ff47e74f9d4670296e3`. It authorizes an isolated capture artifact and one render for each fixed MIDI/velocity cell. This is not an acceptance run and does not modify the v2 model or its parameters.

- `src/grand_acoustic_capture.h` owns fixed buffers for up to 128 host frames / 256 internal frames per block, tap metadata, contact rows, overflow, and nonfinite counts. The capture build exposes an explicit block-begin function; `PluginHarness` drains every block so the buffers never grow with render duration.
- `src/plugin.c` records actual values at the existing contact, voice, soundboard, decimation, and final-guard points. Contact rows use the same internal sample cursor and include active-lane masks, actual waves/impedances, contact solve outputs, bridge pre-termination waves, and soundboard return. Empty lanes are marked inactive; unavailable solver fields remain blank in CSV.
- `wasm/cmake/wasm_plugin.cmake` keeps capture disabled by default and rejects it unless testing and guard diagnostics are enabled. Only the isolated capture artifact receives the new exports. Production and ordinary diagnostic artifacts do not gain capture exports.
- `test/tools/capture-grand-acoustic-diagnostics.cjs` writes raw float32 WAVs at each tap's native rate, contact CSV, hashes, reference provenance, and per-pitch ZIPs. The 2026-11-29 dataset used the approved cap `5264`; the separately approved corrected-head follow-up on 2026-11-30 requires the exact cumulative cap `5273` (3,302 charged before the new nine cells, 3,311 after, 1,962 reserved). Each dataset is isolated under its full source HEAD and earlier data remains immutable. The Salamander archive and selected SFZ samples are authenticated against the existing package manifest; decoded reference PCM is unmodified and SFZ transformations are recorded rather than applied.
- Its synthetic test compares capture and guard-diagnostic PCM byte-for-byte; checks callback sizes, continuity, zero-frame handling, release impulse, inactive lanes, WAV channels and nonfinite reporting, provenance rejection, and capture-export absence in release.

The v2 authorization remains read-only for its frozen C08 evidence. The first follow-up dataset used the 3,293 historical charged calls plus exactly nine diagnostic calls (cap 5,264). The separately authorized corrected-head dataset adds exactly nine calls to the 3,302 already charged (cap 5,273); the 1,962-call acceptance reserve and zero acceptance calls remain unchanged. A dataset identifies runtime differences only and cannot declare piano realism or acceptance.
