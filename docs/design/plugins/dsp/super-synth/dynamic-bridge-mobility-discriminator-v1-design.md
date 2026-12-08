<!-- agent-doc-type: design -->
<!-- agent-doc-schema: 2 -->

# Issue #7 — Dynamic Bridge Mobility Discriminator v1

- Issue: [#7](https://github.com/puchinya/soraoto_dsl/issues/7)
- PR: [#8](https://github.com/puchinya/soraoto_dsl/pull/8)
- Approval: [Issue #7 owner decision and contract](https://github.com/puchinya/soraoto_dsl/issues/7), marker `ISSUE7_DYNAMIC_BRIDGE_MOBILITY_DISCRIMINATOR_V1_APPROVED`
- Normative boundary: [Physical Bridge Termination Revision v1](../../../../specs/plugins/dsp/super-synth/physical-bridge-termination-v1-amendment.md)
- Input: pinned private R13 archive, SHA-256 `7cd3a5a4e6f53c4f0c8c9eda1eb5cd9b139f50ea7f6787f322a5063851953823`

## Purpose and boundary

This is a zero-render, offline feasibility discriminator for one synthetic relative bridge-mobility branch. It uses the 30 final AP4 physical `B_map` rows and evaluates stationary-board results. The historical moving-board calculation is retained as an exploratory approximation only; its 60 configurations are **NOT EVALUATED for production recurrence parity**. It is not a piano admittance fit, production proposal, acoustic acceptance result, or timbre claim. The normative specification and production source remain unchanged.

The analyzer authenticates the R13 archive, its AP4/AP6 results, the pinned R10/R11/R12 dependencies, and the source preset snapshot before recomputing any row. Each row preserves AP4 geometry, rings, impedance, fitted AP4 float32 coefficients, and loss assumptions. Its exact key set is MIDI 21/36/60/84/108 × 352800/384000 Hz × id72 0/0.5/1.

## Junction and synthetic branch

For active lanes, `Zs = sum(Zi)`, `F = 2*sum(Zi*ai) - Zs*v_bridge`, and `u = v_bridge - v_board`. The source baseline uses `Y0 = mu_b/Zs` and `u = Y0*F`. The candidate adds one shared branch:

```text
Yb(s) = k*s / (s^2 + 2*zeta*omega*s + omega^2)
u = Y0*F + w
x' = w
w' = -omega^2*x - 2*zeta*omega*w + k*F
```

The single fixed feasibility point is `omega = 2*pi*1000 rad/s`, `zeta = 0.1`, and `k = 2*zeta*omega*Y0`, so the branch peak admittance equals `Y0`. It is discretized with implicit midpoint at the row's internal sample rate. The report checks the storage-aware midpoint power balance with nonzero state and arbitrary force and checks zero-force decay. `k=0` removes the state and returns exactly zero branch mobility.

The unchanged scattering filters and loop transfer come from the pinned R13 model. At each complex discrete frequency, the junction map uses `lambda = 2*Y/(1+Zs*Y)` with `Y = Y0 + Yb + Yboard`; this retains the single shared junction rather than adding one branch per string or per radiation zone.

## Moving-board approximation and source parity

The moving-board approximation uses the pinned `concert_grand` preset, source TPT mode coefficients and source mode-zone tables. It keeps soundboard feedback and sympathetic return in the same three-zone linear feedback loop. It does **not** reproduce the production sympathetic group scheduler: `plugin.c::grand_update_symp_mask` builds active-lane masks over groups of four keys for each of two modes, and `grand_sympathetic_step` skips a group when `active_lanes == 0 && state_energy < 1e-8`. `ExistingGrandFeedback.mobility()` instead sums all 176 sympathetic modes continuously. A held key therefore activates two source groups, while the approximation includes every key/mode response.

The focused unit fixture mirrors only that source skip predicate and confirms the two active groups for one held key. It does not verify the full recurrence. Consequently none of the 60 historical baseline/candidate moving-board configurations establishes production recurrence parity. Their numerical values remain available as exploratory approximations and must not be used for production stability, Q/decay, or source-parity claims.

Source ordering is preserved: per-voice bridge drive is collected first; sympathetic return from the previous internal sample is added; the sympathetic bank and soundboard are stepped; the next sympathetic return is carried to the following sample; contact reads the previous soundboard feedback. The model includes the source bridge-difference term at a declared normalized note velocity of 0.5, master gain 0.65, held envelope 1, and sympathetic control 1. These are diagnostic linearization assumptions because the AP4 rows have no velocity axis. Hammer collision, release damping, envelope transitions, nonzero-signal clamps, radiation output, and other nonlinear paths are outside this small-signal analysis.

For the TPT resonator, the transfer is derived from the exact stored-state update, not substituted with a continuous board oscillator. All carried board/sympathetic paths use one internal-sample delay. The output radiation mix is excluded because it does not feed the bridge junction.

## Root and energy checks

For each row, the stationary-board analyzer refines H1–H8 phase crossings (only harmonics present in the pinned R13 model), checks active-lane root counts and unique crossings, solves modeled complex poles, and computes signed pitch residual, decay and Q. The alternate matrix path independently reassembles lane filters and scattering terms, but shares the same `board.mobility()`, synthetic branch mobility and bridge-junction `lambda`. Its delta is **algebraic matrix-assembly consistency only**, not independent board or production-source validation. Baseline stationary roots must reproduce the authenticated AP4 R13 roots within the approved root tolerance. The soundboard work term at 1 kHz is reported separately from branch energy; branch passivity is not treated as full-instrument passivity.

`eigenBranchIndex` identifies a zero-frequency solver seed; it is not a continuation-based modal identity across candidate and baseline models. Cross-model pole pairing is `NOT_ESTABLISHED_MODAL_IDENTITY`, and Q/decay deltas are not evaluated as matched-mode comparisons. A terminal verdict is `REJECTED` only when an unstable pole is uniquely identified, independently verified, and recurrence parity is verified. Otherwise unresolved, ambiguous, or incomplete evidence remains `INCONCLUSIVE`; stable observed H1–H8 roots do not establish full-system stability.

The report also records the isolated midpoint branch poles. This is separate from full coupled-pole coverage. H1–H8 are not every delay-line mode, soundboard mode, sympathetic mode, or pole through Nyquist. Therefore a full-system stability PASS is unavailable unless complete coupled-pole coverage is established. Missing or ambiguous roots fail closed; roots are not cherry-picked.

## Verification and limits

The approved R13 checker regression covers exact AP4 keys, comparison CSV cardinality, duplicates/missing rows, and rejection of stale archived roots/scores through the normal comparator. The dynamic test file is named per the Issue contract and is also exposed through a discoverable underscore-named unittest loader because the contract's hyphenated `unittest discover -p` pattern discovers zero tests in this Python runtime. Both invocation results are reported separately.

The analyzer accepts only a new output path outside the repository, the pinned package, and dependency inputs. It does not write to R13 or canonical evidence. The terminal interpretation remains `INCONCLUSIVE` unless the bounded evidence supports a physical violation; one synthetic branch cannot establish piano suitability. No render, acoustic call, Stage 3/4, C08 write, promotion, or production change is authorized by this design.
