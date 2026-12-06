# SuperSynth V9 status

> This document records current evidence. It is non-normative; the product specification and approved design define requirements and decisions.

## PR #8 review #7457406088 remediation — 2026-12-06

- **Review-scope fixes at source commit `4ad6b1a6ac4a74d0069d90a5fee5d93190042761`:** Engine-2 output now compares with pinned pre-lifecycle scalar and SIMD references for five controls, unchanged/changed streams, and 12,288 frames per stream. Both modes passed all 10 streams with max and RMS difference `0`; the same-mode absolute float32 tolerance is `1e-6` (−120 dBFS) and is recorded with the reference manifest. Same-profile preset/program readback is checked immediately after each load. Sostenuto is held beyond the matched unpedaled release-to-idle span and is asserted active with no board clear/commit before pedal release.
- **Historical C08 diagnostics:** Peak tracking now starts at the strongest noise-qualified peak, ignores sub-noise peaks, and reacquires after gaps. The 4096-sample Hann frame support at 48 kHz is reported as 85.333 ms; post-onset fits exclude crossing frames and report 30/40/50 ms onset-margin sensitivity. Slopes are labeled as integrated family-band power, with overlapping-frame OLS ranges labeled conditional. Paired tail windows compare equal available frame counts and expose coverage/completeness. New synthetic diagnostic tests PASS 4/4. Read-only authentication remains 42/42, zero eligible, no selection; historical prefix equality remains `NOT_VERIFIED`, with no new C08 calls or evidence writes.
- **Bounded physical-B comparison:** The private [R13 exact-root package](https://drive.google.com/file/d/14kEBJX0UpCKL49CLZ9BG48b7QTjHaeSu/view?usp=drivesdk) is pinned by archive SHA-256 `7cd3a5a4e6f53c4f0c8c9eda1eb5cd9b139f50ea7f6787f322a5063851953823`. Its 20 AP6/default-B rows were matched against preserved AP4 final incumbents at MIDI 21/36/60/84/108, 352.8/384 kHz, and id72 0/0.5/1. AP6 improved 14 rows and worsened 6; worst matched score fell from 15.554068¢ to 10.986305¢; 6/20 AP6 rows are at or below the proposed 1¢ diagnostic aim. All 20 rows passed the independent matrix/root check. A separate 30-row AP4 default initial replay is pinned by SHA-256 `5ad71528cbe6e2bb973b459512a033bbcef8a3091004663a37a71fa67a803c54`; AP6 scored lower on all 20 matched rows against that replay. This is bounded offline evidence, not all-key/control acceptance, a product threshold decision, or topology approval. Comparison output SHA-256: `55dc1c322ea2eb12004a23e3316c39ae60759392169921d3f39cddb9799200b7`.
- **Physical-mechanism recommendation for owner review:** Investigate one frequency-dependent, positive-real bridge mobility model, separately from dispersion accuracy. A zero-render discriminator would hold the AP coefficients, B, and delay geometry fixed, then compare the current constant bridge termination with the candidate mobility using a static complex-pole/energy-flux solver over frequency. Evaluate predicted decay/Q and modal-frequency shifts separately; reject the mechanism if it improves only the dispersion score or violates passivity. No model, threshold, or topology change is authorized by this recommendation.
- **Full CTest:** `rtk ctest --test-dir build/wasm --output-on-failure` completed 51/54 PASS, 3 FAIL on the source snapshot committed as `4ad6b1a6ac4a74d0069d90a5fee5d93190042761`. `supersynth-v9-production-lifecycle` measured 1,408 cells and 1,392 adjacent comparisons; 28 pitches exceeded tolerance and 18 adjacent steps exceeded tolerance, while nonfinite, guard, stuck-voice, release, and missing-note-off counts were zero. `concert-grand-regression` failed only its velocity-brightness gate (`1.062018`, margin `−0.187982`); C4/E5 pitch and safety checks passed. `supersynth-v9-full-range-calibration` failed closed because no persisted Stage4 lifecycle matrix was available. No gate was weakened. CTest’s Stage3/4 runner tests exercised synthetic/dry-run logic only; no Stage3/4 acceptance run or canonical evidence write occurred.
- **Exact-source focused checks:** After commit `4ad6b1a6ac4a74d0069d90a5fee5d93190042761`, SIMD CTest PASS 2/2 (lifecycle and diagnostic core), scalar CTest PASS 1/1 (lifecycle), and the AP6 exact-root comparison replay PASS. `git diff --check` PASS. Full 88-key/control physical-B acceptance, compiled float32/SIMD recurrence, 32 MiB capacity, CPU deadline, acoustic reference acceptance, and listening remain NOT RUN. Issue #7 remains OPEN / `phase:review` + `blocked`; PR #8 is not merge-ready.

## PR #8 review #7258013900 remediation — 2026-11-30

- **Scalar diagnostic coverage:** The forced-scalar diagnostic build now runs the same 16 MIDI/string-count/sample-rate cells as diagnostic SIMD; the 16 scalar release comparisons remain separate. `grand-bridge-termination-runtime.cjs` passes 48 combined cases (16 SIMD diagnostic, 16 scalar diagnostic, 16 scalar release). The two actual reflection probes pass with 128 captured frames and zero guards. Worst first-eight waveguide mode error is 0.56603%; final-output error is 0.55834%; worst half-integer ratio is about −77.29 dB.
- **Authorized capture and accounting:** The exact nine-cell run is authorized by [Issue #7 comment 7258211985](https://github.com/puchinya/soraoto_dsl/issues/7#issuecomment-7258211985), addressing [PR #8 review 7258013900](https://github.com/puchinya/soraoto_dsl/pull/8#issuecomment-7258013900). It completed once at source HEAD `68952dfb53834e0928597bb0ecf59f263372974a`, using unchanged `concert_grand`, MIDI 36/60/84 × velocity 32/80/120. Accounting is 3,311 / 5,273; reserve 1,962 is unchanged and acceptance calls remain zero.
- **Capture results and delivery:** All nine cells retain 15 float32 taps, the contact CSV, per-file hashes, and reference provenance. Guard hits, invalid contact rows, and non-finite trace values are zero in every cell. CSV size/SHA-256 is recorded in each cell manifest and the standalone manifest. Nine per-cell ZIPs, `README.md`, `manifest.json`, and `SHA256SUMS.txt` were uploaded to the designated private Google Drive source-HEAD folder. Google Drive Desktop readback matched all 12 file sizes and SHA-256 values; the `COMPLETE` marker was uploaded last and its 1,480-byte content was read back byte-for-byte. All items remain private; sharing permissions were not changed.
- **Focused verification:** Production scalar/SIMD matrix PASS (48 cases); acoustic capture test PASS 9/9 with zero skips; focused capture-build CTest PASS 3/3 (`grand-contact-math`, `grand-contact-runtime`, `plugin-interface-v1`); `grand-contact-runtime.test.js` PASS 1/1; canonical P3-pinned frozen regression PASS 65/65 with zero skips; docs validation and `git diff --check` PASS.
- **Remaining blocker and limits:** Stage3D still reproduces 402 output-limit guard hits (first right-output limiter sample 165; pre-limit peak 1.0055419; maximum 1.3072506). Its underlying physical cause is unproven and no tuning was performed. Acoustic acceptance, manual listening, full CTest, and Windows/Linux builds remain NOT RUN. Issue #7 stays OPEN + blocked and PR #8 stays OPEN; this evidence does not authorize merge or claim piano-timbre acceptance.

## PR #8 review #725692 remediation — 2026-11-29

- **Approved runtime matrix:** The scalar/SIMD production matrix now covers MIDI 30/36/60/84 with actual string counts 1/2/3/3 at 44.1/48/96/192 kHz: 16 diagnostic SIMD plus 16 release scalar cases (32 combined). PASS. It measures the first eight peaks in both captured production waveguide traces and final output; worst relative mode errors are 0.5661% (trace) and 0.5584% (output), under 1%. The least favorable half-integer ratio is −77.29 dB against the −24 dB limit. All diagnostic matrix cases start and finish with zero guards and assert active string/voice counts. Release comparison is reported separately.
- **Actual reflection capture:** Short 48 kHz MIDI 60 probes in diagnostic SIMD and forced-scalar builds each capture 128 production waveguide frames, assert measured pre-termination reflections against bridge velocity and incident waves, and verify measured string power against bridge-port power. Both pass with zero guards and one active voice; measured string power is 0.0124505743 versus bridge power 0.0124505596.
- **Analyzer/native counterexample:** `analyzeIntegerModalSequence` requires at least 8 dB local peak prominence and −66 dB relative peak energy. The weak-fundamental fixture remains credible; the missing-fifth-mode negative fixture fails. Analyzer-only sinusoid fixtures are identified separately from the production waveguide measurements, and the deterministic pitch/decay fixture requires `PASS`.
- **Stage3D A/P1 remains a blocker:** The isolated Stage3D 48 kHz MIDI 60, velocity 0.82, 1.6 s synthetic render reproduces 402 output-limit guard hits. First guard is type 3 (`output-right-limit`) at sample 165 with pre-limit peak 1.0055419; maximum pre-limit peak is 1.3072506. The isolated solver uses a velocity-first semi-implicit hammer/contact update; production uses `grand_contact_step` discrete-gradient contact. No tuning or gain compensation was made. I005 is not an unconditional PASS and this review does not authorize merge. An exploratory Stage3D MIDI 84, velocity 0.84 bridge probe accumulated 53 guard hits before the requested bridge snapshot; it was not used as a passing case, and high-register Stage3D stability is not claimed.
- **Focused verification:** Diagnostic and release focused CTest each PASS 3/3 (`grand-contact-math`, `grand-contact-runtime`, `plugin-interface-v1`). Production `grand-contact-runtime.test.js`, the Stage3D bridge/limiter diagnostic, and `grand-bridge-termination-runtime.cjs` PASS with the limiter recorded as the expected blocker. Pitch-estimator test PASS 1/1; modified JavaScript syntax and `rtk git diff --check` PASS. Full CTest, Windows/Linux builds, and acoustic acceptance remain NOT RUN; the known full-CTest baseline remains 47/50.

## Physical bridge termination revision v1 checkpoint — 2026-11-29

- **Authority and scope:** Issue #7 approved contract comment [7255766711](https://github.com/puchinya/soraoto_dsl/issues/7#issuecomment-7255766711), SHA-256 `b98efb54b019f4d9f7dc97f375ba1c211144533c692a0a106bd15c9a41137716`, addressing PR #8 review finding [7255518019](https://github.com/puchinya/soraoto_dsl/pull/8#issuecomment-7255518019). The amendment reinterprets the existing private `bridge.impedance_*` profile values as normalized mobility `mu_b`, derives `Zb_eff=Zs/mu_b`, and leaves the approved v2 contact solver and profile values unchanged.
- **Specification, design, and implementation:** Added the normative bridge termination amendment and design, indexed both documents, updated the existing design's bridge equation, and added shared scattering math used by `plugin.c` and `plugin_stage3d.c`. Diagnostic field 9 reports effective bridge impedance; field 11 reports normalized mobility. Stage3D's bridge diagnostics now expose the same junction values for synthetic verification.
- **Focused verification:** Strict native C11 bridge/contact math and modal tests PASS. Pitch-estimator tests PASS (96 existing fixtures plus synthetic half-integer and weak-fundamental integer-sequence counterexamples). Diagnostic and release CTest each PASS 3/3 (`grand-contact-math`, `grand-contact-runtime`, `plugin-interface-v1`). SIMD/scalar synthetic final-output matrix PASS 24 cases across MIDI 30/40/60 (one/two/three strings) and 44.1/48/96/192 kHz; worst first-eight mode error is 0.219% against 1%, the least favorable integrated half-integer result is −77.29 dB against the −24 dB limit, paired SIMD/scalar differences are <0.01 dB, and the diagnostic SIMD path reports zero guards. Stage3D bridge equation and power-identity checks PASS for actual one/two/three-string samples. The canonical P3-pinned frozen suite PASS 65/65, zero skips, at historical source HEAD `f52ea8950f9258e74d68e33e3354c11429ec6e34`; the temporary worktree and branch were removed.
- **Synthetic C4/v80 radiation recheck:** At 48 kHz on the production engine-9 path, final output peak is 0.1165 with zero guards. Diagnostic RMS is 0.0700/0.0874 post-radiation versus 0.00758 aggregate dry mix, so the earlier dry-dominated observation is not reproduced by this single post-correction synthetic note. This is component-level regression evidence only and does not establish reference balance or acoustic acceptance. The isolated Stage3D experiment source retains a different hammer/contact solver; its longer MIDI 60 diagnostic render can hit the output limiter and is not the production-path acceptance test.
- **Acoustic acceptance and delivery:** No reference audio, new capture, acoustic call, tuning sweep, promotion, Stage 3/4, or acceptance run occurred. Existing C08 data remains read-only. Product acoustic acceptance remains NOT RUN; Issue #7 remains blocked and PR #8 remains open. Full CTest was not run; the previously documented baseline is 47/50 with three known failures. Reference/acceptance audio, full-range calibration, production lifecycle, and capture targets were excluded from this synthetic-only verification.

## Acoustic diagnostic dataset follow-up — 2026-11-29

- **Authority and accounting:** Owner authorization and the exact amendment are recorded in [Issue #7 comment 7254664188](https://github.com/puchinya/soraoto_dsl/issues/7#issuecomment-7254664188), linked to [PR #8 follow-up contract comment 7253609970](https://github.com/puchinya/soraoto_dsl/pull/8#issuecomment-7253609970). The fixed protocol completed exactly nine diagnostic captures, one per approved cell. Historical accounting remains 3,293 / 5,255; with these nine calls the amended total is 3,302 / 5,264. The 1,962-call reserve is unchanged and acceptance calls remain zero. C08 remains terminal and unchanged.
- **Capture identity and protocol:** Captures used committed source HEAD `9d5f744dca3b276d0666fcc08f0b4d0dcaea90b1`, the unmodified `concert_grand` preset, a fresh reset per cell, 48 kHz host blocks of 128 frames, x2 oversampling (96 kHz internal), one held Note On at sample zero, and no note-off. Cells were MIDI 36 at velocities 32/80/120 for 10 seconds, and MIDI 60/84 at those velocities for 5 seconds. The authenticated Salamander archive SHA-256 was `b7760e168494cf095344e217b0af013fc449ad033abbbdf1c65211cf11dc038b`.
- **Trace results:** All nine manifests bind the capture, diagnostic, and release WASM hashes and contain 15 simultaneous raw float32 taps, the effective parameter snapshot, SFZ region/sample provenance, contact CSV, timing, and file hashes. Each contact CSV contains 9,600 internal samples through observed separation. All nine cells report zero guard hits, zero invalid contact rows, zero non-finite trace values, zero duplicate voice frames, and zero trace overflow. The terminal separation impulse is retained; no acoustic acceptance claim follows from these diagnostics.
- **Reference coverage:** The correct per-cell Salamander SFZ region and native sample were selected and included with decoded 48 kHz PCM and hashes. Evaluator-aligned reference PCM was not present in the configured read-only sources; no substitute was fabricated and frozen C08 rows were not reused.
- **Private archives and delivery:** The ignored local staging copy remains keyed by the capture source HEAD; no WAV/ZIP, Drive URL, or personal account path is committed. The owner-designated private Google Drive folder contains the source-HEAD run folder and the nine ZIPs, `README.md`, `manifest.json`, `SHA256SUMS.txt`, and final `COMPLETE` marker. Drive API listing and Google Drive Desktop readback verified all 12 payload files and the marker by size/SHA-256; all items report `shared:false`, and no sharing permissions were changed. ZIPs are split by cell because the three-cell groups exceed the 100 MiB archive limit.

| ZIP | Bytes | SHA-256 |
|---|---:|---|
| `C2-m036_v032.zip` | 77,204,016 | `3bb7bee310a54e2ae45fe9a0e9c987657b78fb7e1c1dad37ca6e404c7811f1e9` |
| `C2-m036_v080.zip` | 78,794,981 | `ba2c727520a25884c8c59ee4ce6866728fe2829998b414d1d09ca4ec5dfa7471` |
| `C2-m036_v120.zip` | 79,167,583 | `df47b31c6a3cf97d2aabd4e3560cd682735908a7c3d5ced507e31bb996e2d789` |
| `C4-m060_v032.zip` | 38,986,731 | `c7a867b44cac460f907b4b500891ed7e1b038b4c0109363e116ed9f40ac9d68f` |
| `C4-m060_v080.zip` | 40,177,481 | `c2e72b22410ee3445fd99209bb2704b2977f8eb8a7d24d9fcf04be5c6e4a2a2f` |
| `C4-m060_v120.zip` | 40,146,343 | `ea2801d9ede4a732bb63125856a06e7a6a558be08a176c6c6b3f836b3d55ce29` |
| `C6-m084_v032.zip` | 35,871,106 | `6932690112cb8db6ac3948cd621a04df24828491b6019a72e59f89439f8ec7a3` |
| `C6-m084_v080.zip` | 36,354,394 | `2f51632b7f8c07161a3cf4f3064e7622c6bd9ad7314bb54344d087b7c2828a94` |
| `C6-m084_v120.zip` | 36,403,179 | `76d1839f824e770c7ed2d8d19d7c218ed77629fc0cdd0fcc8e004369f94b9a20` |

- **Verification and delivery:** The capture harness tests pass 7/7; focused `grand-contact|plugin-interface-v1` CTest passes 3/3 in both diagnostic and capture builds; diagnostic, capture, and release WASM builds pass. Full CTest, manual listening, Stage 3, and Stage 4 were not run. An initial setup attempt on prior HEAD `48b9437` stopped while loading the harness, before any note-on or processing block; it produced zero renders. The build-path bug was fixed and regression-tested before the nine captures on `9d5f744`. PR #8 remains OPEN and unmerged; Issue #7 remains blocked pending product acoustic acceptance.

## Physical model revision v2 implementation checkpoint — 2026-11-29

- **Authorization and provenance:** Issue [#7](https://github.com/puchinya/soraoto_dsl/issues/7) approved and published the exact 15,804-byte contract with SHA-256 `4865a660c4e9f8880ba092de0381f89fb84b62855ec22131ebc83ed6c5ce8f79`. The original attachment is preserved at `.agent-state/issues/7/contracts/physical-model-revision-v2-contract.md`; the Issue contract verifier matched its recorded byte count and hash. Work remains on the existing PR #8 branch. C08 and its evidence are unchanged.
- **Specification and design:** Added the Issue #7 physical model revision v2 product amendment and approved design, linked them from their category indexes, and recorded the exact contract. The amendment supersedes the v1 no-equation-change restriction only for this source revision; ABI, engine version, parameter count, presets, profiles, and existing bridge/board/radiation architecture stay fixed.
- **Implementation:** Added the freestanding C11 discrete-gradient hammer/string junction and coupled nonnegative force solve. Engine 9 uses the full impedance-weighted incident velocity, retains separation-step force and solved hammer velocity, freezes felt hardness per strike, removes stochastic force multiplication, and guards invalid active impedances. The bridge and radiation equations remain unchanged.
- **Focused verification:** On Darwin arm64 with Node 26.7.0 and CMake 4.4.2, the strict native C11 host math test PASS; diagnostic, scalar, and release WASM builds PASS; diagnostic and release CTest math/runtime/plugin-interface selections PASS (3/3 each). The host bridge-port test verifies string-port power equals bridge-force work and reports a negative synthetic board-return term. Synthetic runtime checks PASS for voice lifecycle, dry-source ablations, board pre/post-radiation separation, finite output, scalar-vs-SIMD RMS difference `5.408329032148315e-10`, and diagnostic-vs-release difference `0`. Board pre-radiation RMS was `0.002514476 / 0.003172121` (L/R) for both mixes; applied radiation was zero at mix 0 and `0.000116967 / 0.000147559` at mix 0.62. These synthetic checks do not establish reference-audio quality.
- **Synthetic equivalence and pitch/decay:** Against the authenticated historical diagnostic WASM SHA-256 `f36b18c705a4ac1c965f10712ae2ebde86106c6048b3f5f6a59036e721163fd3`, both unchanged piano-engine and wavetable outputs were bit-identical (left/right RMS difference 0). Synthetic MIDI 60 pitch error was `−0.771 cents`; RMS was `0.001124` for 80–250 ms and `0.000768` for 250–600 ms (ratio `0.6831`). Informational runtime was approximately 778 ns/frame for the measured 8,192-frame render on this machine; it is not a performance gate.
- **Frozen regression suite:** PASS 65/65, 0 failures, 0 skips through `runOfflineFrozenWithP3Sources` in a temporary P3-pinned worktree at historical HEAD `cbd17ccbb099101ed501cdbb21819a92bc127943`. The 13-source manifest SHA-256 was `6a591037af9323e6d290d3eded96feab1e50ba77d0106451028e284f468c0baf`; original P1 diagnostic WASM SHA-256 was `1028c5a77b533ba97066d116f77aab80e5e91b45ef043394875614ee3efab99a`. Worktree and temporary branch were removed. This was an offline test run, not a render or acceptance run.
- **Read-only historical C08 analysis:** Authenticated the frozen 42/42 completed cells and six alpha reports from source HEAD `cbd17ccbb099101ed501cdbb21819a92bc127943` and original diagnostic WASM SHA-256 `f36b18c705a4ac1c965f10712ae2ebde86106c6048b3f5f6a59036e721163fd3`. No writes, renders, or acoustic calls occurred. Alpha 1 family loss was `25.284152432723115`; best research alpha 1.4 was `23.919710188760003` (−5.396%), but it was not eligible. All six alpha reports fail the official post-attack-shape condition at MIDI 96 / velocity 124. Research loss is not official acceptance.
- **Acoustic acceptance and delivery:** No new audio or candidate calls, tuning, promotion, Stage3, or Stage4 ran. The C08 terminal result remains `PHYSICAL_CONTACT_LOSS_FAMILY_INSUFFICIENT`; acoustic acceptance is BLOCKED / NOT RUN, and the 1,962-call reserve remains untouched. Prior full CTest evidence remains 47/50 with the three disclosed baseline failures; this checkpoint does not claim a full-suite PASS. PR #8 stays open and unmerged; source review and required checks remain delivery gates.

## Physical Fit v4 recovery — 2026-10-18

- **Authorization:** Issue #7 approved contract comment [6243950617](https://github.com/puchinya/soraoto_dsl/issues/7#issuecomment-6243950617), SHA-256 `ca3542c678e35cffa4766d2bd056febc3e2cff5e0ee2ff2dc964ce307c10567f`. New epoch `current-build-v4/physical-fit-recovery-v1`; cumulative acoustic cap 5,213, including 3,167 immutable historical calls.
- **v3 frozen result:** `BLOCKED_PHYSICAL_FIT_NO_ACCEPTABLE_CANDIDATE`; terminal result SHA-256 `71f72e01945c13942802c1e34dd9bc908aa441ac8f0a840bf223a1ea4e9e5908`. The existing P1 diagnostic WASM SHA-256 is `1028c5a77b533ba97066d116f77aab80e5e91b45ef043394875614ee3efab99a`. V4 will reuse these observations read-only.
- **V4 implementation:** P3 optimizer, full-WAV `physical-feature-loss-v2`, dual-store call ledger, and negative tests are being added under the approved new tool paths. The recovery permits at most 84 candidate calls, then exactly 25 confirmation + 4 headroom calls on PASS, a two-file P4 promotion commit, 24 release-equivalence calls, fresh Stage3 486, and gated Stage4 1,423.
- **Current acoustic state:** NOT RUN in v4. No v4 audio calls, builds, promotion, Stage3, or Stage4 have occurred. A candidate PASS is not established. Existing PR #8 remains open; Issue #7 stays in `phase:implementation` + `blocked` until the acoustic and final acceptance gates pass.
- **Evidence boundary:** primary and secondary v4 evidence remain private at the contract-defined roots. No raw reference audio, WASM build product, or machine-local path is to be committed. Stage4 remains locked until fresh Stage3 PASS.

## R10 implementation checkpoint — 2026-10-17

- **Contract and scope:** the current Issue #7 amendment authorizes the revision-5 private treble hammer-hardness profile and one resumed `--run-all` through the acceptance gate. R10 preserves the historical 2,857-call record and permits 12 T=1 equivalence calls, a 200-cell screen, then only the authorized Stage3/Stage4 phases after their gates pass.
- **Implementation:** `concert_grand` profile revision 5 adds `hammer.velocity_hardness_scale_treble`, default `1`; the independent smoothstep affects hardness only and preserves the revision-4 calculation at T=1. Production WASM omits the two diagnostic scale exports; a separate diagnostic build exposes them only with guard diagnostics enabled.
- **Verification at this checkpoint:** metadata tests 23/23 PASS; treble-hardness runner tests 17/17 PASS; R10 production and diagnostic WASM builds PASS. These checks do not establish acoustic acceptance.
- **Acoustic campaign:** NOT RUN at this checkpoint. Runtime revision R10 must be recorded against the committed and pushed implementation before the approved run. The later equivalence, screen, Stage3, Stage4, and final repository/Web Player results are recorded in the append-only Issue #7 progress updates and dual-store evidence.
- **Delivery:** PR #8 remains open; Issue #7 remains `phase:implementation` + `blocked` until all acoustic and final acceptance gates pass. No merge is authorized.

## Historical status — 2026-10-15 snapshot

- **Authoritative state:** Issue [#7](https://github.com/puchinya/soraoto_dsl/issues/7) is OPEN with `phase:implementation`, `blocked`, and `needs-user-decision`; PR [#8](https://github.com/puchinya/soraoto_dsl/pull/8) is OPEN on `codex/issue-7-supersynth-v9`. The Stage3E acoustic inputs remain bound to source HEAD `758c612f341975778a9b5d26fa7414ae9dacbda8`; the workflow correction ran from PR HEAD `5fbd714`.
- **Execution policy:** the approved [one-shot `--run-all` contract](https://github.com/puchinya/soraoto_dsl/issues/7#issuecomment-6170886664) keeps the no-per-phase-approval decision and replaces only the manual one-phase-at-a-time operation. The user-directed 2026-10-15 [Issue #7 body correction](https://github.com/puchinya/soraoto_dsl/issues/7) lets the fixed low-screen top five reach low-full when the pre-mid MIDI51 diagnostics are safe and complete but none pass. The final MIDI51 diagnostic after mid-screen remains mandatory. The 8 dB limit and all phase/cumulative render caps are unchanged.
- **Latest one-shot:** the corrected `rtk node wasm/plugins/dsp/super-synth/test/tools/run-issue7-current-build.cjs --run-all` reused the completed 1,632 cells and executed 603 new renders: low-full 415 PASS, mid-screen 108 COMPLETE, and final MIDI51 diagnostic 80 COMPLETE. It stopped before mid-full because 0/5 final candidates passed the unchanged 8 dB limit. Their errors were 8.935437, 10.475292, 11.993089, 13.489631, and 14.966406 dB; all were safe and diagnostically complete. The best fixed-grid tuple was `mid=0.6`, still 0.935437 dB over the limit. Cumulative count is 2,235/4,464; no selection, promotion, Production rebuild, Stage3, Stage4, six production regressions, or trailing verification suite ran. The append-only journal SHA-256 is `a28a135e27018c906508232c970b0bce5fec16c1d2165f4ed541e668805a2f6`.
- **Verification:** focused Issue #7 suite PASS (67/67) across the five current-build test files; `rtk git diff --check` PASS. Read-only `--verify` confirms all seven finalized Stage3E phases match their identities and reports zero builds, renders, or writes. Synthetic Stage3/Stage4 tests are structural evidence only and do not establish acoustic acceptance.
- **Earlier CTest limitation:** a prior fresh CTest run failed `wasm.audio-quality-regression` on `field-wind-over-lumeria: true peak -31.90121976740496`, then was interrupted in `wasm.dsp.super-synth.supersynth-v9-production-lifecycle` before its result JSON appeared. This run-all stopped before CTest, so that prior result remains the latest full CTest evidence; remaining CTest cases are NOT RUN.
- **Remaining acceptance and delivery:** Stage3E is BLOCKED at its final MIDI51 diagnostic. The fixed mid grid's top five all miss the threshold, so any added mid value or diagnostic budget needs a new Issue decision; no threshold was changed. Stage3 and Stage4 remain NOT RUN / LOCKED. PR #8 remains open; external review, merge, and Issue closure are outstanding. Do not mark acoustic acceptance ready or merge.

## Historical status — 2026-10-13

The following execution-gate statements describe the 2026-10-13 state and are retained for provenance; they are superseded by the 2026-10-14 execution-policy decision above.

- Gate 0 scope/provenance remediation was recorded in [`checkpoint-data-provenance-2026-10-13.md`](checkpoint-data-provenance-2026-10-13.md). Gate 1's three isolated fresh WASM builds passed; hashes, flags, exports, and toolchain are recorded in [`current-build-v1/build-identity.json`](current-build-v1/build-identity.json). The pre-existing `build/wasm` cache was preserved, so Gate 1 used fresh directories under `build/issue7-current-build-v1/`.
- The last accepted historical Stage3E result was `BLOCKED_STAGE3E_MID_RESPONSE_FAMILY`, MIDI 51 dynamic-span error `8.935437 dB` against the unchanged `8 dB` limit. It is not a current-build-v1 measurement.
- The path-by-path checkpoint audit is recorded in [`checkpoint-data-provenance-2026-10-13.md`](checkpoint-data-provenance-2026-10-13.md). Unsupported checkpoint values are classified as `UNVERIFIED_CHECKPOINT_DATA`; they are not current acceptance evidence.

## Historical status log — 2026-09-27 snapshot

The following status snapshot is retained for provenance. Its phase, HEAD, and PASS statements describe the 2026-09-27 state only; they are not current Issue #7 or PR #8 state.

**Owning Issue:** [#7](https://github.com/puchinya/soraoto_dsl/issues/7) — SuperSynth V9 Salamander Calibration and Full-Range Delivery
**Pull Request:** [#8](https://github.com/puchinya/soraoto_dsl/pull/8)
**Issue phase:** `phase:design`
**Updated:** 2026-09-27

## Progress

| Work item | Status | Evidence / limitation |
|---|---|---|
| Physical-model / SIMD / CPU contract | PASS | Exact user attachment preserved at `.agent-state/issues/7/implementation-contract-physical-model-simd-cpu.txt`; SHA-256 `3c260156dcd84e12e388b200fb691abb2e03d7f2f71f0aa8db602fa0b8a18bc4` |
| Preset-owned physical-configuration contract | PASS | Exact user attachment preserved at `.agent-state/issues/7/implementation-contract-preset-physical-config.txt`; SHA-256 `a84d8e9c591c5bfa96a2c9aeb93fb68d864d8854467866256663b4fe7806f9e6` |
| Owning Issue and phase | IN PROGRESS | Issue #7 is `phase:implementation`; all supplied contracts, approved design, normative updates, and Reviewer Checklist are recorded |
| PR #8 baseline identity | PASS | PR head and contract baseline are `6f4ab32bf20f9267eeb368aa4d7809e0fe846329`; working branch contains documentation and implementation changes that still require verification and push |
| Product specification and design | PASS | Project remains an ephemeral IR generated from DSL; no Project save/load or Plugin state restore path; `grand_piano_v1` remains at its existing revision |
| Existing V9 physical renderer | BASELINE | Hammer, waveguide strings, bridge, board, sympathetic, and longitudinal paths exist in `plugin.c`; sound-affecting coefficients remain split across C, `presets.json`, and `grand_physics_fit_v9.h` |
| Grand profile schema/generator | IN PROGRESS | Profile schema, deterministic generator, and metadata tests are being updated; build evidence is pending |
| Preset/runtime configuration | IN PROGRESS | Apply the DSL-selected factory preset and profile, remove state hooks, and clear incompatible transient DSP state on profile changes |
| Baseline migration equivalence | NOT RUN | Must pass before acoustic tuning: 8 MIDI keys × 3 velocities × sustain off/on, with contract deltas for lifecycle, peak, envelope, pitch, and spectral metrics |
| Post-migration acoustic calibration | NOT STARTED | After equivalence, follow expected-f0 pitch, independent hammer/radiation, windowed C4 harmonics, held-vs-release decay, bypass routing, and pan-fit order |
| Production-SIMD final matrix | NOT RUN | Final 480 direct-reference cells, 1,408 production lifecycle cells, 1,392 adjacent comparisons, and acoustic regressions are pending; SIMD/scalar and speed ratios are informational |
| Salamander reference and provenance | PASS (prior evidence) | Approved FreePats V3 SFZ+FLAC archive, 48 kHz/24-bit, CC BY 3.0; archive SHA `b7760e168494cf095344e217b0af013fc449ad033abbbdf1c65211cf11dc038b` |
| Per-file reference hash manifest | NOT RUN | Bind SFZ, all 641 referenced audio files, required license/provenance files, and archive hash; analyzer must verify before analysis |
| Repository/Web Player verification | NOT RUN | Full CTest and Web Player test/build must be rerun after implementation |
| Native browser/audio interaction | NOT RUN | No physical-device playback or listening evidence is claimed |
| Delivery | IN PROGRESS | Continue on the existing PR branch; commit/push, update PR #8, and move Issue to `phase:review` after all required evidence and self-review |

## Verification

| Check | Status | Result |
|---|---|---|
| Contract preservation | PASS | Physical-model, preset-owned, and architecture-delta copies match their attachments: `3c260156dcd84e12e388b200fb691abb2e03d7f2f71f0aa8db602fa0b8a18bc4`, `a84d8e9c591c5bfa96a2c9aeb93fb68d864d8854467866256663b4fe7806f9e6`, `2cd6f433881f81fc349199ca87b3c1e6aba603df0bfce33e4ba09aa8ea4a79ca` |
| Issue phase and PR head | PASS | Issue #7 is `phase:implementation`; open PR #8 head remains baseline `6f4ab32bf20f9267eeb368aa4d7809e0fe846329` until changes are pushed |
| Current baseline acoustic artifacts | BASELINE ONLY | Existing reports describe the pre-refactor renderer; they cannot prove migration equivalence or final calibration |
| Production-only lifecycle gate | NOT RUN | Dedicated production-SIMD evidence is required; scalar/SIMD differential `pass:false` is diagnostic only |
| WASM build and CTest | NOT RUN | Rerun after the profile loader/configuration changes |
| Web Player tests/build | NOT RUN | Rerun after implementation |
| Diff hygiene/privacy scan | NOT RUN | Run against final pushed diff |

The baseline renderer has previously reported a sparse C4 harmonic spectrum and output-guard/peak
failures. Those failures will be re-established after the presetization equivalence gate and resolved
only by changing the owning profile values or model behavior in the user's fixed calibration order.
The previous scalar/SIMD aggregate `pass:false` is not used as the production gate result.

## 2026-09-30 Stage2F Anchored Local Recovery

| Item | Status | Evidence |
|---|---|---|
| Anchor provenance | PASS | Resolved historical Stage2B results `stage2b-v1-0001/0015/0016` to Stage2 v3 candidates by preserved provenance and exact six-axis vectors; manifest SHA-256 `17a8a88df8b8644bfb497808383c910478544e5939c03a44688f775a420d43e6`. |
| Calibration-only unison lower bound | PASS | `active-search-space.json` now uses `piano_string_unison` range `[0.4, 1.0]`; public Plugin range remains `[0.0, 1.0]`. |
| Current anchor requalification | BLOCKED | Three fresh production-SIMD renders pass Stage1/Stage2 pitch, finite, peak, guard, and buzz gates. All three fail `release_tail2_min_violation` by 3.02%–4.34%; zero anchors qualify. |
| Stage2F local design | NOT RUN | Correctly locked because there is no current eligible anchor. 0/21 local points rendered; no Stage 3, Stage 4, or final bake. |
| Focused verification | PASS | Python tuning tests 52/52; WASM configure/build; pitch conformance 96 fixtures; candidate/floor overlays; board-fit test; concert-grand regression; soundboard diagnostic transparency. |
| Full parent acceptance | BLOCKED / NOT RUN | 480 direct, 1,408 lifecycle, 1,392 adjacent, CTest, and Web Player suites were not run after Stage2F; return to design is required before local tuning can proceed. |

Full copyable report: `.agent-state/issues/7/reports/2026-09-30-stage2f-anchor-blocked.md`. Issue #7 remains `phase:implementation` + `blocked`; PR #8 remains open.

Raw Salamander audio remains in the user's private reference store and is not included in Git or the
distributed plugin. No private Drive identifiers, credentials, or absolute reference paths are
committed.

## 2026-09-30 Post-Attack Residual Diagnostic

| Item | Status | Evidence |
|---|---|---|
| Signed post-attack residual decomposition | PASS (diagnostic) | 8 conditions × 90 direct cells; 720 matrix cells plus calibration/transparency renders. Used the exact Stage 3 residual formula and retained signed early/late values. |
| Residual-owning subsystem | IDENTIFIED | Center A amount 0 had 9/90 cells above the existing 10 dB shape limit; all nine were late-dominant. Existing string-damping 0↔1 OAT moved a coherent treble group by >2.5 dB. Classification: `STRING_TERMINATION_DECAY`. |
| Soundboard attribution | DIAGNOSTIC ONLY | Component RMS was captured for normal mix and `RADIATION_BYPASS_DELTA`. Bypass p90 residual movement was <0.4 dB in both centers; board is not the owner of this late residual. Production soundboard values/routing were not changed. |
| Pitch / render health | DIAGNOSTIC | Five invalid pitch measurements occurred only in bypass conditions; zero guard hits, zero non-finite cells, worst peak `-7.672 dBFS`. Center A worst valid pitch was `27.571 cents`, outside the unchanged ±15-cent requirement. |
| Focused regression | PASS | WASM build, Stage 3 residual tests, diagnostic matrix/provenance tests, pitch-estimator synthetic conformance, `concert-grand-regression.test.js`, and paired-build soundboard diagnostic transparency passed. Python tuning suite could not import seven tests because Optuna was not installed in an isolated venv. |
| Final Issue #7 acceptance | BLOCKED / NOT RUN | This subset is not the 480 direct, 1,408 lifecycle, or 1,392 adjacency acceptance. Stage 3/4 were not started. No new parameter or production DSP change was made. |

Full copyable diagnostic report: `.agent-state/issues/7/reports/2026-09-30-post-attack-residual-mechanism.md`. Issue #7 remains `phase:implementation` + `blocked`; PR #8 remains open.

## 2026-10-02 Stage2H Corrective Review and Stage2I Loss-Authority Audit

| Item | Status | Evidence |
|---|---|---|
| Stage2H fixture binding (A1) | PASS | Fixture test now requires schemaVersion 3 and preserves the 480 direct-cell / 641 referenced-audio coverage. Fixture data was not regenerated or edited. |
| Stage2H source comparison (A2) | PASS | Optional source comparison now uses only `envelopeDbfs[5]`, `envelope20msDbfs[18]`, and `peakDbfs`; onset is not required. Mock coverage verifies missing required metrics fail and a hash mismatch prevents decode. |
| Stage2H numeric reconstruction | PASS (diagnostic) | 21 candidates, 105 C8/control cells and 10 span curves reconcile from saved Stage2F evidence; 0 renders. All 105 C8 late residuals are negative; all 21 candidates have at least one C8 shape-limit failure; 8/10 velocity-span curves exceed the existing 8 dB limit. Original audio reanalysis is NOT AVAILABLE. |
| Stage2I loss-authority mapping | PASS (mathematical audit) | Current equations/config were evaluated against the preserved Stage2H probes. At MIDI 108 the register gate and `ref_loss` are exactly 0 at every requested velocity; at MIDI 45 the gate is 0.8980842912 and `ref_loss` falls from 0.0021746651 (velocity 14) to 0.0012816724 (velocity 124). |
| Evidence identity | QUALIFIED | Stage2F results identify sourceRevision `6f4ab32bf20f9267eeb368aa4d7809e0fe846329`; current HEAD at analysis was `f7a1050ec59c132960d5c46f944d57ab4d02673f`. The audit preserves both identities and makes no causal claim or acoustic-equivalence claim. |
| Focused verification | PASS | Fixture test; Stage2H tests 8/8; Stage2I tests 6/6; full tuning suite 88/88 in the Issue #7 calibration venv; Stage2F dry-run reports 0 builds / 0 renders; Stage2H and Stage2I analyses each report 0 renders; `git diff --check`. |
| Issue #7 acceptance | BLOCKED / NOT RUN | This audit does not unlock Stage 3/4 or change physical tuning. Full 480, 1,408, 1,392, CTest, Web Player and listening acceptance were not run. Issue remains `phase:implementation` + `blocked`; PR #8 remains open. |

Copyable report: `.agent-state/issues/7/reports/2026-10-02-stage2h-stage2i-loss-authority.md`. No production DSP, preset coefficient, threshold, source equation, or physical-candidate slot was changed.

## 2026-10-02 Stage2J final-budget C8 path diagnostic

| Item | Status | Evidence |
|---|---|---|
| Candidate selection | PASS | Validated Stage2F v2 + Stage2H/I evidence; selected `stage2f-split-v3-s2-0016-L1` by the required ranking tuple. `0001-L1` was filtered by positive independent pitch/buzz constraints; `0015-L1` ranked second. |
| Current-HEAD ordinary measurement | PARTIAL | One candidate identity `stage2j-2ddddab0412a5324` consumed the final budget slot. Stage2B direct proxy completed 284 cells: loss 0.413571, peak −6.168758 dBFS, guard 0, finite, invalid 0/25. It recorded one direct pitch failure, post-attack violation +2.10144 dB, and MIDI 45 span violation +3.528952 dB. |
| Held/release and 32-constraint result | BLOCKED | Required held/release-only mode and `HELD_RELEASE_METRICS` marker are absent from the contract-mandated PR HEAD regression. The full regression stopped at C4 H3 plausibility 1.7520574688; no complete constraint vector or Stage2 feasible result exists. |
| MIDI 45 velocity span | FAIL | 16/16 layers reconstructed from the completed Stage2B subset: synth 31.201901 dB vs reference 19.672949 dB; signed error +11.528952 dB, exceeding the existing 8 dB bound by +3.528952 dB. Synth min/max velocities 14/77; reference 14/124. |
| C8 output-path variants | NOT RUN | The first capture call failed before rendering due to a build-root path issue. The path fix changed diagnostic identity, so the partial attempt cannot be resumed under exact provenance. No path-authority or physical-cause conclusion is made. |
| Budget / protected evidence | BLOCKED AT LIMIT | Physical count is 25/25. All 75 protected input hashes match before/after. No further candidate, Stage 3, or Stage 4 was run. |
| Focused verification | PASS | Stage2J tests 13/13; full tuning suite 101/101; current-HEAD production-SIMD WASM preflight build; fixture test; Node syntax and `git diff --check`. Current dry-run correctly fails closed on partial provenance mismatch with 0 build / 0 render. |
| Issue #7 acceptance | BLOCKED / NOT RUN | Need a new requirements/design decision and explicit budget approval before any further candidate evaluation. Stage 3/4, full CTest, Web Player and manual listening remain unrun. Issue remains `phase:implementation` + `blocked`; PR #8 remains open. |

## 2026-10-02 Stage2K — Candidate-25 evidence completion

| Item | Status | Evidence |
|---|---|---|
| Acoustic artifact identity | PASS | Candidate `stage2j-2ddddab0412a5324`, source revision `3cd14834…`, exact parameter/config/subset identity; production-SIMD WASM SHA `0f8bc8c387df520c54abe7d26e73c83457610a9f6519542d9a0c362d9ec0612b` matched before and after all supplementary measurements. |
| Budget | PASS | 25/25 before and after; candidate count delta 0. Seven supplementary renders only: two held/release and five C8 variants. |
| Held / release | PASS (measured) | heldDecayRatio 0.748930; release tails 0.002176740 / 0.000561672 / 0.000030691; tail3/tail2 0.054642; finiteRelease=true; stuckVoiceCount=0; guard=0. |
| 32 Stage2E constraints | FAIL | Existing `stage2e_constraints` produced 32/32 finite values. Positive independent constraints: post-attack shape +2.101440 dB, MIDI 45 dynamic span +3.528952 dB. `stage2b_violation` repeats the max as an aggregate. |
| C8 path diagnostics | PASS (diagnostic) | Five required variants completed on the same WASM. All finite, guard=0. Normal mix=1; board-off mix=0; masks 0/0/1/2/4. Board-off shifted late residual by −0.0385 dB; dry-transverse ablation reduced peak by about 17.26 dB while relative shape error shifted about −0.0894 dB. Diagnostic differences do not prove physical root cause. |
| Protected inputs | PASS | 75/75 protected SHA-256 values unchanged; no production source, preset, fixture, threshold, or WASM modification. |
| Verification | PASS | Stage2K tests 7/7; full tuning suite 108/108; candidate export checks; preflight dry-run; reference fixture 480/480 cells / 641 samples; scoped privacy and diff checks. Existing candidate artifact was reused; no rebuild was needed. |
| Issue #7 acceptance | BLOCKED | Candidate 25 fails Stage2B shape/span constraints. Budget is exhausted, so further acoustic tuning requires a separate requirements/design contract and explicit budget approval. Stage 3/4, full CTest, Web Player, source-audio decode, and manual listening remain NOT RUN. Issue remains `phase:implementation` + `blocked`; PR #8 remains open. |

## 2026-10-03 Stage2L revision-2 model evaluation

| Item | Status | Evidence |
|---|---|---|
| Revision-2 implementation | PASS | Added time-normalized scalar string loss cached by prepared pitch, made passive loss velocity-independent, and replaced piecewise hardness with the approved continuous pivot mapping. Internal profile revision is 2; public ABI/product versions unchanged. |
| Candidate 1 | BLOCKED BY DIRECTION GATE | Production-SIMD Stage2E completed 284 direct-proxy cells and 16 MIDI 45 velocity layers. C8 post-attack violation improved from +2.101440 to −0.179817 dB, but MIDI 45 span violation worsened from +3.528952 to +4.674648 dB; pitch violation +0.966510 is also positive. |
| Safety / lifecycle | MIXED | Peak −5.340350 dBFS, guard 0, finite, invalid measurements 0, buzz 0.110870, release finite, stuck voices 0. |
| Revision-2 budget | STOPPED | 1/12 identities used. Candidate 1 failed the requirement to improve both primary failures without a new independent safety violation; no GPSampler proposal, Stage 3, or Stage 4 followed. |
| Focused verification | PASS / FAIL | Build, Stage2L 6/6, tuning suite 107 passed + 1 skipped, loss-math error 1.1920929e−7, dry-run zero render, and `git diff --check` PASS. Concert-grand regression still FAILS the independent soundboard-control check at 0.00039014785809495076. |
| Issue #7 | BLOCKED / NOT ACCEPTED | Further physical tuning requires a new requirements/design decision. Full CTest, Web Player, Stage 3/4, original audio decode, and manual listening remain NOT RUN. Issue stays `phase:implementation` + `blocked`; PR #8 remains open. |

Copyable report: [`stage2l-model-revision.md`](stage2l-model-revision.md).
