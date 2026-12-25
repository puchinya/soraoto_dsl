<!-- agent-doc-type: implementation-contract -->
<!-- agent-doc-schema: 2 -->
# Issue #7 / PR #8 — Experiment-02 Continuation-08 Recovery Contract

**Created:** 2026-11-29 JST  
**Intended final path:** `docs/design/plugins/dsp/super-synth/physical-contact-loss-v1-experiment-02-continuation-08-recovery-contract.md`  
**Issue:** [#7](https://github.com/puchinya/soraoto_dsl/issues/7)  
**PR:** [#8](https://github.com/puchinya/soraoto_dsl/pull/8)  
**Owner:** Issue #7 / PR #8  
**Approval marker:** `ISSUE7_CONTACT_LOSS_PREPARE_RECOVERY_CONTINUATION_08_APPROVED`  
**Input implementation contract:** `.agent-state/issues/7/continuation-08-implementation-contract-proposed.md`, SHA-256 `07d5abf07ba7ca370381703a0d9522476596f22439199365f2de25e80fc8e562` (12,304 bytes)

Owner approval of the exact bytes of this contract is required before implementation or live execution. Record this file's SHA-256 and the approval marker in Issue #7. Do not infer approval from this contract, the input implementation contract, or any previous review. After approval, preserve these exact bytes.

## 1. Baseline and observed state

At drafting, PR #8 is OPEN on `codex/issue-7-supersynth-v9`, HEAD `7c10d32fba49b8a7924aa264cf4efd2712bf51d5`, tree `ce21b645c72bc6af963674d3a04b0973ba090eae`. Issue #7 is OPEN with `phase:implementation` and `blocked`. The existing approved CTest-order contract is SHA-256 `106f22061781a2826a77d3ca0f83b85c79a7e03de4187c3407138090ae6d4ae3`; the approved continuation-07 contract is SHA-256 `0ac392630ebc956c1f5085067394bc372f7338c7d34e1fa2069ccedbe5bbd9ef`.

The single c07 recovery attempt is terminal and is never retried. Read-only inspection at this HEAD authenticated the exact 12-member experiment-02 prefix and c04 execution identity `be2d89ca21e2286954196b426a97995cb3b9540a`; state is READY, charged/completed/ambiguous `0/0/0`. The original prepared HEAD is `7f7fd1074be24bada371a517468f1ff4366ef1fc`, with prepare SHA-256 `37b1d47a1329a48298feea6bc93f6bf540e50b30853abe10bc7b40fcac9bd8fd`, plan SHA-256 `0eaa7f377420d893acb6692f08aa0a6fa0b9035f26422c7d284a15d5fa08f52a`, Gate3 SHA-256 `df8fd945bc2936e99c51c082b4ad92d31921321b5a8332643d1e56227c93fcc2`, and original preflight SHA-256 `07a26cee19ba84b588d33f6e5967be5b3913ce11daf1eb0e6039c350894f3cb1`. The c04 preflight SHA-256 is `65cdc8b22ffc4d7ee5bd9e5f84fe9ea4953dd54959b28918fec6d6ca4e4d858d`; c04 receipt SHA-256 is `96d24196e6e7b585675a790b26f9a926c435556085255b2ec54ccf518b1ddc2c`.

The 12 members are `gate3-analysis.json`, `plan.json`, `preflight-7f7fd1074be24bada371a517468f1ff4366ef1fc.json`, `prepare-recovery-continuation-02.json`, `prepare-recovery-continuation-03.json`, `prepare-recovery-continuation-04.json`, `prepare-recovery.json`, `prepare.json`, and recovery preflights for `3cde7239219e20e5366e0ee9174a9bfbb76c23cd`, `643862423efbb6a5790100289e2a9c358776e6f0`, `be2d89ca21e2286954196b426a97995cb3b9540a`, and `e0a59dbf13d4910f2a342bf50fe2d846464c2b27`. No c05/c06/c07 receipt or preflight is present. The production reader preserved this prefix during inspection.

For c08, pin existing analysis-26 only at report SHA-256 `5d3bf4f103ecdf900975e2aeb30e831bbbf9dd12f07a12b878bb3217bc6862eb` and manifest SHA-256 `d1dc1fcc07d45ce2c12028bf9569ee9cc9ee76104e72feb0c184b7f4de4651fc`. Both copies match these pins. The 2026-11-29 PR report records the reference archive SHA-256 `b7760e168494cf095344e217b0af013fc449ad033abbbdf1c65211cf11dc038b`, successful read-only SFZ/FLAC member reads, and the frozen P3-pinned regression at this HEAD as 65/65 PASS, zero skips.

## 2. Fixed decisions and boundaries

1. Continuation-08 is a distinct direct successor to c04, never to c07. Preserve c04 and every prior record, byte, per-copy mtime, source pin, analysis-01 through analysis-26 record, and accounting value. Reject any c05/c06/c07 artifact, orphan recovery preflight, or pre-existing `experiment/` or `acceptance/` directory before the one-shot recovery.
2. Append only one `recovery-preflight-<H>.json` and `prepare-recovery-continuation-08.json` to the 12-member root, yielding exactly 14 final root members. The writer may see only its owned `writer.lock` in addition to the expected prefix and current write; it must reject every other extra member, including directories. Release only the owned lock. Preserve partial bytes on failure; never repair or retry.
3. Bind c08 to final clean, pushed PR HEAD H, current source/build identities, exact c04 receipt chain, parent proof, frozen snapshot, Gate3 evidence, analysis-26 pins, analysis-27 evidence, zero counters, and the fixed budgets. The original prepared identity remains historical; execution identity changes only through a fully authenticated c08 receipt.
4. Keep the approved physical mechanism, alpha values, seven stress cells, thresholds, stage order, failure terminals, 42-call shared cap, 1,962 reserve, 3,251 historical calls, and 5,255 lifetime ceiling unchanged. Make no changes to DSP, presets, ABI, evaluator, build configuration, normative physical specification, or offline publisher.
5. Readiness checks may be repeated only before live start. Record the one-shot start at H in PR #8 before publication. From that point, any failure, partial write, lock conflict, crash, interruption, or unknown outcome is terminal, including failure before the first write. Do not retry, clean up evidence, publish another epoch, start a ledger cell, render, or call audio after such a failure.

## 3. Exact implementation scope

Only the existing contact-loss runner `R` (`wasm/plugins/dsp/super-synth/test/tools/run-issue7-contact-loss-v1.cjs`), its test `T` (`wasm/plugins/dsp/super-synth/test/tools/run-issue7-contact-loss-v1.test.cjs`), this C08 contract, the experiment-02 design append, required workflow metadata, and Issue/PR records may change. Keep `Closes #7`; do not open a parallel PR. Do not edit the normative specification or historical contracts.

Add C08 constants, exact-approval verification, mode `continuation08`, CLI `--recover-prepared-continuation-08`, exports, blocked exit handling, preflight property `continuation08`, and receipt kind `CONTACT_LOSS_PREPARE_RECOVERY_CONTINUATION_08[_PREFLIGHT]`. The immutable receipt path is `prepare-recovery-continuation-08.json`.

Extend `SOURCE_FILES` with this contract. C08's source delta from the original preparation is exactly `RECOVERY_CONTINUATION_07_ALLOWED_SOURCE_DELTA` plus this C08 contract. That historical set comprises the experiment-02 amendment, experiment-02 design, prepare-recovery contract, R, T, the c07 contract, and this C08 contract. The amendment and prepare-recovery contract are present only as already-authorized historical source changes; C08 does not edit them. `verifyRecoverySourceDelta` must validate each historical manifest set exactly: the original excludes first-recovery/c07/C08 contracts; older recovery sets remain unchanged; c07 retains its c07 set; c08 adds only C08. Current source, build, and promotion snapshots include C08. Additional changes against reviewed HEAD are limited to this section.

## 4. Epoch and evidence binding

For c08 only, resolve mode `continuation08` to `physical-root-cause-offline-v1/analysis-27`. Starting from analysis-17, require exactly ten append-only epochs, analysis-18 through analysis-27; reject 9/11 epochs, gaps, wrong latest epoch, and mixed modes. Pin analysis-26 for this c08 chain to the report/manifest hashes in §1 and keep every existing mode pin unchanged.

`previousOfflineHistory` is the authenticated c04 history plus the pinned analysis-24, analysis-25, and analysis-26 identities. `offlineHistory` appends only authenticated analysis-27. Snapshot actual analysis-01 through analysis-26 before publication and compare after append, excluding only analysis-27. Require exact history keys, original frozen proof, all prior pins, and dual-store identity. Bind the actual analysis-27 report and manifest to stored evidence.

At H, publish and immediately verify exactly one analysis-27 Gate 0–2 report/manifest. Require Gate0/1/2 PASS, 20 observations, 140 cells, mirrored hashes, unchanged historical inventory, and zero new acoustic calls. Do not publish or rewrite any other epoch.

## 5. Runner and receipt semantics

Add `verifyPrepareRecoveryContinuation08Approval`, `assertRecoveryContinuation08PreflightReceiptShape`, `assertPrepareRecoveryContinuation08ReceiptShape`, `verifyStoredPrepareRecoveryContinuation08`, `writeRecoveryContinuation08Receipt`, and `recoverPreparedContinuation08`, following the c07 receipt linkage and fail-closed invariants.

`preflightExperiment` must accept only c08 mode for this path; authenticate the exact c04 prefix, explicit Issue approval, initial Gate3, strict test matrix, real post-CTest Gate3 recomputation through the same mode-to-epoch resolver, current HEAD/source, frozen digest, parent and build identities. Write only the final-HEAD recovery preflight after every gate passes. The receipt writer rechecks the 12-member prefix and preflight under the owned lock before and after append; permit no unowned root member. Both writers must read back exact bytes from both stores. Same-HEAD `--status` and `--verify` must authenticate the complete c04 chain, exact c08 pair, 14-member final root, current approval and all execution identities before any call. Readers may accept legitimate `experiment/` or `acceptance/` directories after execution; writers must reject them.

Keep test-only adapters out of live roots. Preserve existing c04/c07 validation and all prior mode behavior. No historical receipt rewrite, pin replacement, hash relaxation, or validation bypass is permitted.

## 6. Implementation and execution sequence

1. Recheck clean tree/HEAD, Issue and PR identity, authorized host, archive hash/readability, authentic c04 prefix, and analysis-26 pins read-only. Draft approval is not an execution authorization. Obtain Owner approval of this exact C08 SHA and record the SHA/marker in Issue #7 before implementation or live execution.
2. Implement only §3 in the existing PR #8 branch. Run readiness before live start; fix only in-scope defects and repeat readiness at each changed HEAD. Environmental failures require restoring the environment, never weakening a guard. When ready, record one-shot start at H in PR before publication.
3. At H run existing offline runner `run-issue7-physical-root-cause-offline-v1.cjs --publish`, then immediate `--verify`; require exactly analysis-27, Gate0/1/2 PASS, 20 observations/140 cells, exact dual hashes, unchanged prior inventory, and zero new acoustic calls.
4. Invoke exactly once: `rtk node wasm/plugins/dsp/super-synth/test/tools/run-issue7-contact-loss-v1.cjs --recover-prepared-continuation-08`. Require `RECOVERY_CONTINUATION_08_READY`, exact 14-member dual root, execution HEAD H, and `0/0/0`. Then run same-HEAD `--status` and `--verify`; require READY / VERIFIED_IN_PROGRESS and zero counts. Exit 0 alone is insufficient.
5. Only after c08 receipt readback and same-HEAD status/verify pass may the existing `--run-bounded` resume the authorized shared 42-call experiment. Proceed through existing measured gates only: 25 confirmation → 4 headroom → two-file promotion → 24 release-equivalence → 486 Stage3 → 1,423 Stage4. Only measured official PASS gates permit the next stage. After Stage4, run mandatory full CTest all-pass using authenticated 1,408 + 15 lifecycle rows and the existing evaluator, without extra renders. Web Player and manual listening remain separate final gates.
6. Stop on any genuine failure. No automatic merge. Keep PR #8 open/unmerged until required review and acceptance are complete; keep Issue #7 OPEN/blocked on failure.

## 7. Required readiness tests and verification

Before live start, require `rtk node --check R`, `rtk node --check T`, `rtk git diff --check`, and `rtk python3 -m agent_workflow validate-docs --issue 7`.

Positive isolated integration must exercise the actual c08 preflight, the real post-CTest Gate3 recomputation twice, actual CTest classifier, both immutable writers, writer-to-reader, `verifyPreparedCurrent`, and status/verify. It must prove exactly ten epochs, a 12→14 root append, dual readback, and zero canonical calls. Historical adapters may be used only in isolated fixtures.

Negative fixtures must prove fail-closed behavior for 9/11 epochs, gaps, changed analysis-26 pins, wrong post-test epoch, HEAD/source/frozen drift, failed or skipped strict tests, wrong baseline signature, absent approval, c05/c06/c07 artifacts, orphan/one-sided/extra prefix members, altered bytes, and lock-time `experiment/` or `acceptance/` insertion. Verify prefix preservation, zero writes/renders/calls, and release of only the owned lock.

Run the existing diagnostic and production CMake build commands from `preflightExperiment`; use absolute build paths with `preflightTestEnvironment`, verify exports and pinned WASM bytes, and require bytes/sizes to remain identical to c04/original preparation. Run strict contact-loss Node tests with zero skips, focused CTest exactly:

`rtk ctest --test-dir <diagnostic> --output-on-failure --verbose -R '^wasm\.dsp\.super-synth\.(issue7-contact-loss-v1-core|run-issue7-contact-loss-v1)$'`

Run all five frozen files via `runOfflineFrozenWithP3Sources` with the runner's same arguments/environment, dirty-marker precondition, P3 source overlay, and cleanup; require 65/65 PASS and zero skips. Run full CTest with `SUPERSYNTH_LIFECYCLE_PATH` unset and `SUPERSYNTH_REPORT_DIR=''`, then use `verifyBaselineInputs` and `classifyFullCTestPreflight`. Only the exact approved 47/50 result, exit 8, zero skips, and all pinned signatures may be classified `BASELINE_FAILURES_DISCLOSED`, never PASS. Any mismatch blocks. The mandatory matrix repeats inside the one-shot c08 recovery; readiness is not a canonical receipt.

## 8. Fixed budgets and non-goals

All readiness and recovery work uses zero canonical experiment calls. Existing test-only PCM is permitted. Keep historical calls 3,251, downstream reserve 1,962, shared experiment cap 42, and lifetime cap 5,255 unchanged. No c05/06/07 retry, c09, experiment-03, extra publication except analysis-27, additional acoustic call, candidate/search expansion, budget reallocation, threshold relaxation, failure/skip suppression, evidence repair, or test-framework redesign. No offline PASS implies acoustic acceptance. Stage3/4 and product acceptance are PASS only after their measured gates pass.

## 9. Reviewer checklist

- [ ] Issue approval and exact C08 SHA/marker are present; source delta matches the approved scope.
- [ ] c08 directly follows c04, preserves the exact 12-member prefix, and binds analysis-26 plus ten epochs through analysis-27.
- [ ] Historical c04/c07 validation, all prior manifest sets, fixed counters, and budgets are unchanged.
- [ ] Real post-test Gate3, strict tests, CTest classifier, owned lock, receipt readback, and positive/negative integrations pass.
- [ ] Same-HEAD status/verify pass before the first call; no one-shot retry occurred.
- [ ] Full CTest classification matches the approved baseline exactly; post-Stage4 CTest is all-pass.
- [ ] Current PR report reflects exact HEAD/tree, C08 and analysis-27 hashes, dual readback, counters, stage results, and unrun gates.
- [ ] No merge, Issue closure, or product acceptance is claimed without required review and measured evidence.
