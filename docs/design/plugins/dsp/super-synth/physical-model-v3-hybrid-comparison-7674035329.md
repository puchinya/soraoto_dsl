<!-- agent-doc-type: design -->
<!-- agent-doc-schema: 2 -->

> Superseded for owner review by [the key-owned modal bank design](physical-model-v3-final-design.md). This file is kept as historical evidence.

# Issue #7 — PR #8 review #7674035329 design comparison

- Status: design-only candidate; owner decision required before runtime work
- Review: [#7674035329](https://github.com/puchinya/soraoto_dsl/pull/8#issuecomment-7674035329)
- Reviewed HEAD: `b41f17a836b1254aba57ec0126ff2fa78f324482`
- Owning Issue: [#7](https://github.com/puchinya/soraoto_dsl/issues/7), currently `phase:design` + `blocked`
- Approved Implementation Contract: [#7593892922](https://github.com/puchinya/soraoto_dsl/issues/7#issuecomment-7593892922), SHA-256 `1e6be90aa0042ff39483ccd5252cf9cf68e40e1839cfaf159caddd87762964f4`
- Evidence: [compact diagnostic summary](physical-model-v3-math-supplement-7674035329.json), [hybrid feasibility analysis](../../../../../wasm/plugins/dsp/super-synth/test/tools/issue7-v3-hybrid-feasibility.py), [math fixture](../../../../../wasm/plugins/dsp/super-synth/test/tools/issue7-v3-math-design-fixture.py)

## Decision status

The measured full-order all-key modal candidate is **rejected** by the recorded 48 kHz x2 result. That result is a lower-bound proxy for that measured recurrence; it does not establish that every optimized modal realization is infeasible. The benchmark was not repeated and its recorded report/timings were not edited.

The preferred next design to qualify is a passive low-register propagation / high-register moving-boundary modal hybrid with one shared reciprocal board, physical boundary loss, radiation kept as an independent output, power-conjugate ports, and one shared coupled solve. This is a recommendation for the next design investigation, not an approved candidate. Current source geometry, phase qualification, and a linear CPU screen produce no common split across the 12 current rate/factor combinations. Therefore no split or runtime representation is selected here.

If that hybrid cannot meet the unchanged mode, phase, memory, and deadline gates, the single concrete fallback for owner decision is a passivity-preserving port-Hamiltonian order reduction with the audible-band and transfer limits specified below. The proposed 1% transfer tolerance and 20 Hz–20 kHz audible band are scope values requiring explicit owner approval; they are not current product requirements.

No public controls, 32-voice limit, tested rate/factor matrix, ABI, or supported-rate policy is changed by this comparison. No runtime, preset, normative spec, profile, render, or acceptance claim is authorized.

## Analytical string phase and passive propagation candidate

For tension-wave speed `c`, linear mass density `mu`, bending stiffness `EI`, and angular frequency `omega`, define `kappa = EI/mu`. The positive wavenumber is

```text
k^2 = 2*omega^2 / (c^2 + sqrt(c^4 + 4*kappa*omega^2))
x = k*L/pi
phase_one_way(omega) = -k*L = -pi*x
```

This is the positive root of `omega^2 = c^2*k^2 + kappa*k^4`; when `kappa=0`, `k=omega/c`. With the rev5 inharmonicity convention, `c=2*L*f0` and `kappa=B*c^2*L^2/pi^2`. Fixed-end string roots satisfy `k(f_n)*L = n*pi`; the complete round-trip propagation target is `-2*k*L`, plus the measured/pinned endpoint reflection phase. This gives a deterministic target from each key's `f0` and `B`, rather than a fitted frequency grid.

The low-register candidate keeps integer delay and uses a causal stable allpass cascade for the fractional/dispersion phase. A concrete first-order section parameterization is `a=tanh(theta)`, so finite `theta` gives `|a|<1`; cascaded allpass sections have unit magnitude and stable poles. Section count and integer delay are selected by a bounded minimax phase fit against the analytic target. The fit has fixed tie-breaking, a fixed search budget, and no coefficient grid search. At `B=0`, the target is the nondispersive delay and is checked against the same fixed-end root gates. Boundary losses are separate stable causal reflection operators constrained to be non-amplifying; live loss changes do not retune propagation stiffness. These are design constraints, not evidence that current engine-9 allpass coefficients already pass.

Before a split can qualify, independent zero-audio fixtures must cover all 88 keys, `B=0` and the legal per-key upper `B` endpoint, all 12 rate/factor combinations, all active unison lanes, and both sides of the split. They must measure the first root and every in-band fixed-end root against the analytic string reference using the current pitch/root tolerances, verify no extra in-band roots, and check stable poles and non-increasing energy with physical boundary loss. Do not revive the rejected equal-section scan or substitute a shared recurrence as independent validation.

## Deterministic split screen and resources

The diagnostic enumerates the current `prepare_grand_strings` strike geometry with `GRAND_SEG_MAX=4096` (maximum usable segment 4,094 samples), current active lane counts, MIDI 21–108, rev5 strike/unison/detune values, `B=0` and each key's profile-derived `Bmax`, and the existing 32-voice, 128-host-frame matrix. `Bmax` is computed from the rev5 profile using the existing `1/0.06597007256584347` legal endpoint scale. The table's split ranges are only candidates that satisfy current waveguide geometry plus a linear full-modal CPU projection from the historical lower-bound benchmark. They have not passed analytic phase, physical ports, or a measured hybrid CPU gate. For every possible split, the report also computes fixed ring bytes and a two-float-per-modal-DOF state-memory lower bound. There is no whole-model storage cap applied because no approved hybrid allocation layout or complete plugin memory budget exists; the reported storage therefore informs the design but is not silently used as a support restriction.

| Host rate | Factor | Internal rate | Waveguide-feasible MIDI interval at current 4,094-sample limit | Geometry + linear CPU screen split range | Deadline per host block |
| ---: | ---: | ---: | :--- | :--- | ---: |
| 44.1 kHz | x1 | 44.1 kHz | 21–96 | 21–96 | 2.902 ms |
| 44.1 kHz | x2 | 88.2 kHz | 21–107 | 57–107 | 2.902 ms |
| 44.1 kHz | x4 | 176.4 kHz | 21–108 | 81–107 | 2.902 ms |
| 48 kHz | x1 | 48 kHz | 21–97 | 21–97 | 2.667 ms |
| 48 kHz | x2 | 96 kHz | 21–108 | 59–107 | 2.667 ms |
| 48 kHz | x4 | 192 kHz | 21–108 | 83–107 | 2.667 ms |
| 96 kHz | x1 | 96 kHz | 21–108 | 59–107 | 1.333 ms |
| 96 kHz | x2 | 192 kHz | 21–108 | 83–107 | 1.333 ms |
| 96 kHz | x4 | 384 kHz | 28–108 | none | 1.333 ms |
| 192 kHz | x1 | 192 kHz | 21–108 | 83–107 | 0.667 ms |
| 192 kHz | x2 | 384 kHz | 28–108 | none | 0.667 ms |
| 192 kHz | x4 | 768 kHz | 40–108 | none | 0.667 ms |

There is no split common to all twelve configurations, even before the unqualified phase gate. At 768 kHz internal, MIDI 21 needs 11,742 samples in its longest current-geometry segment. A power-of-two ring of 16,384 samples would make the four-path, three-lane, 32-slot ring allocation 25,165,824 bytes, versus the current 6,291,456 bytes. That is ring storage only; it excludes all other plugin state. At 192 kHz host x4 and a hypothetical split after MIDI 107, the full low-band ring is 25,165,824 bytes and the high-band two-state modal lower bound is 59,904 bytes at `B=0`; this split still fails the current delay cap and the linear modal CPU projection. At 192 kHz host x2 and a split after MIDI 107, the corresponding values are 12,582,912 ring bytes and 29,952 modal state bytes; modal CPU projection is just within the 0.667 ms deadline, but the current 4,094-sample delay cap cannot cover MIDI 21. These calculations make the storage/work tradeoff explicit without treating a linear projection as a measurement.

At 192 kHz host x4, MIDI 108 at `B=0` has 78 modes per lane and three lanes, or 3,833,856 modal updates per 128-frame host block. Linear scaling of the prior measured full-order lower-bound result gives 2.640 ms native / 2.315 ms WASM SIMD128 for that case against 0.667 ms. These are projections, not measurements, and the old full-order miss is not evidence against every optimized compressed modal model.

The full per-key counts, storage/work proxies, feasible intervals, and per-rate candidate split sets are recorded in the compact summary. No arbitrary split, segment cap, mode cap, rate restriction, or polyphony reduction is proposed. A further fixed key/string mechanical bank also needs explicit whole-instance storage accounting; a conservative uniform 16,384-sample ring for four paths, three lanes, and all 88 keys would be 69,206,016 bytes, so static key ownership cannot be assumed to fit without a bounded representation and a measured memory map.

### Bounded CPU and physical transfer verification plan

Only after owner approval and successful offline phase/passivity/port gates, run one targeted native and WASM SIMD hybrid benchmark at the highest internal rate with the shortest host deadline (192 kHz x4, 128 host frames), using 32 active notes arranged by the deterministic split to maximize the hybrid's modeled work and including both boundary pitches. Keep the existing 0.667 ms deadline; use three warm-up blocks and nine timed blocks per backend; stop on the first p90 miss. This is a new hybrid measurement, not a rerun of the rejected full-order candidate and not a 12-point benchmark sweep. It cannot by itself qualify the other rates; those still require all-rate analytical phase, pole, port, and energy fixtures. If a worst-case hybrid workload cannot be bounded from the model before this targeted run, stop at design and request a revised owner scope instead of expanding the benchmark.

Physical verification must use a high-precision analytic fixed-end string plus an independently constructed passive board reference. At the common force/velocity ports, measure the string modal roots and the complex collocated port mobility/transfer; exercise both model sides and seam pitches with the same power-conjugate `F^T v` convention and the same reciprocal board coupling map. Run energy balance through free decay, hammer input, boundary loss, seam crossing, note-off/damping, size/rate rebuild, duplicate/restrike, and voice-steal events. Include MIDI 21–108, both legal `B` endpoints, and the twelve current rate/factor combinations. Report an explicit `NOT RUN` for native float/SIMD/plugin lifecycle/audio until those separate gates are authorized.

## One owner scope fallback if the hybrid fails

If the preferred hybrid cannot meet the existing phase, passivity, resource, and deadline gates, the concrete fallback to consider is:

- permit passivity-preserving port-Hamiltonian order reduction of the coupled string/board model, with mode order chosen as the smallest per-key/per-rate order that passes both the modal and transfer criteria below; do not impose one arbitrary constant cap;
- preserve all 32 voices, all twelve current host-rate/factor combinations, the current public controls, and the full supported pitch range;
- define the audible band as 20 Hz–20 kHz for the reduction comparison;
- require fundamental pitch error at most 0.1 cent, every retained in-band modal root within the existing 15-cent gate, and a passive/causal realization;
- require the reduced three-port collocated force/velocity transfer to satisfy `sup_(20 Hz <= f <= 20 kHz) ||Hred(j2*pi*f)-Href(j2*pi*f)||_2 / sup_(20 Hz <= f <= 20 kHz)||Href(j2*pi*f)||_2 <= 0.01`, using the same normalized analytic/reference port model at every tested rate and legal `B` endpoint.

The 20 Hz lower audible bound and 1% normalized port-transfer tolerance are proposed scope decisions, not inferred approvals. The 0.1-cent pitch and 15-cent modal values preserve the previously declared numeric gates. Approval of this fallback would permit a physically bounded in-band reduction; it would not approve a runtime change, a gate relaxation, a rate/polyphony restriction, or implementation before the design and Reviewer Checklist are complete.

## Note/string ownership and 32-voice behavior

The synthetic lifecycle witness reports `+0.0092578` energy at an ordinary zero-state attach while the board is moving, and the duplicate-key attach produces the same increase. The separate external hammer work is `+0.0253125`; the arithmetic ledger residual of `1.39e-17` only confirms those terms were added correctly. It does not identify a physical source for attach work. The witness therefore rejects note attachment as passive.

Preferred lifecycle proposal: mechanical string/key state is owned by a fixed key-addressed mechanical bank, independent of the 32 MIDI control/hammer slots. Note-on does not attach or rebuild string matrices; it sends an explicit hammer impulse through the power port. Key damping/note-off, sustain pedal, duplicate note-on, restrike, and all-notes-off act on key state with written energy maps. A duplicate note uses the already-existing key/string DOFs and a separate hammer input; it never creates a second string attach. String and board tails survive MIDI voice retirement.

Within 32 MIDI slots, an incoming note always receives a hammer event. Slot replacement retires only MIDI control/hammer-event state, never the key/string tail or shared board; if an old hammer has stored physical energy, the implementation must account a non-increasing detach map before reuse. Define a deterministic released-first / lowest-stored-energy victim order and tie-break before implementation. If no safe detach exists, defer the hammer event in a bounded ordered pending queue and apply it at the first safe slot, preserving the event and its velocity; overflow behavior must be explicit and cannot silently drop the note. The mechanical-bank size, queue bound, and whole-instance memory are unresolved design inputs; no static 88-key ring layout is approved by this proposal.

An alternative attach/detach map is acceptable only if it proves energy is non-increasing for arbitrary moving-board state without counting fictional attach work. A board reset, silent note loss, or global tail clear is not an acceptable resolution.

## Fixed-Q board poles, ports, and transitions

For each fixed-profile board mode at preparation/rebuild, use the exact target damped conjugate pole and inverse bilinear map:

```text
z = exp((-pi*f/Q + i*2*pi*f*sqrt(1 - 1/(4*Q^2)))/Fs)
s = (2/dt)*(z - 1)/(z + 1)
K/m = |s|^2
D/m = -2*Re(s)
```

This gives `K>0`, `D>=0` for the pinned underdamped board modes. Apply the same reciprocal `C_sb`/port coupling map and `F^T v` power convention as the selected string realization. Recompute normalized residues if their definition depends on `omega_c`; the current source-derived projection is not a reason to freeze a coefficient with an obsolete frequency normalization. Rebuild/size/rate transitions must retain a mapped state or explicitly ledger the removed energy. Live string-loss changes keep `K` fixed and update only `D`.

The revised double-precision fixture reads actual poles from the midpoint transition matrices for all 24 board modes at both size endpoints and 96/192/768 kHz. Mode 24 remains in the pole gate although its projected residue is zero; modes 19–24 are all zero-residue in the pinned projection. The 144 board cases use the exact fixed-Q inverse map and are passive. Maximum board damped-angle error is `1.10e-6` cent, maximum radius error across the combined board/sympathetic cases is `3.33e-16`, and maximum decay-rate error across those cases is `2.65e-10/s`. The 24-mode coupled synthetic fixture now uses the same exact fixed-Q board stiffness/damping map and renormalizes each residue from `sqrt(K/m)`; its energy residual is `2.17e-18` and reciprocal port symmetry residual is zero. The 32-contact synthetic fixture also retains all 24 exact-map board poles, including zero-residue mode 24. This is mathematical double-precision evidence only; it does not qualify production float/SIMD recurrence or board transition runtime behavior. The selected design must run exact pole, energy, and port checks at all twelve rates.

## Provenance and limits

The full-order CPU timing report remains immutable. Its `runner_sha256` and `compiler_flags` fields were supplemental values: the runner does not emit them. [Supplemental provenance](physical-model-v3-cpu-provenance-7674035329.md) records the runner/kernel hashes, exact compile command reconstructed from the pinned runner, and source for each value without claiming those fields came from the runner. The report's historical timings are not replaced.

The full diagnostic JSON, hybrid feasibility JSON, source copies, and readback manifest are in the local evidence bundle and the authorized local Google Drive sync copy at `soraoto_dsl/review-7674035329-hybrid-design`. All 14 copied files passed size/SHA-256 readback. The compact committed JSON preserves only review-relevant computed values. No CPU benchmark, native/WASM plugin build, runtime event test, render, audio comparison, broad phase search, or public behavior test was run for this response.

## Required owner decision

Choose one direction for the next consolidated design: (A) approve the hybrid as the preferred design investigation, with all current 32-voice/twelve-rate constraints and the gates above, or (B) authorize the concrete physically bounded order-reduction scope above if the hybrid cannot meet those gates. A different audible band or port-error tolerance is a material owner decision. Until that decision is recorded, Issue #7 remains `phase:design` + `blocked`, and no runtime or specification implementation begins.
