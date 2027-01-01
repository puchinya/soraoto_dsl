# Repository Agent Workflow

This is the shared repository entry point for AI agents, including Codex and Claude Code. `CLAUDE.md` is only the Claude Code router and must defer to this file for shared rules.

Use `rtk` before shell commands. Use `rtk gh` for GitHub operations and `rtk git` for local Git operations.

## Task routing

For repository changes, identify the owning Issue or Pull Request before detailed investigation. Use an Issue or PR named by the user; otherwise make only the GitHub lookup needed to find an existing owner. If none exists, create an Issue with a concise scope and acceptance criteria, then set its phase to `phase:requirements` before broad investigation or edits.

Determine the current phase from the Issue label and PR state. Keep exactly one `phase:*` label on an active Issue; `blocked` and `needs-user-decision` are additional state labels. Read the relevant phase document before proceeding:

| State | Read |
|---|---|
| New request / `phase:requirements` | [`docs/agent-workflow/requirements.md`](docs/agent-workflow/requirements.md) |
| `phase:design` | [`docs/agent-workflow/design.md`](docs/agent-workflow/design.md) |
| `phase:ready` / `phase:implementation` | [`docs/agent-workflow/implementation.md`](docs/agent-workflow/implementation.md) |
| `phase:review` / open PR | [`docs/agent-workflow/review.md`](docs/agent-workflow/review.md) |
| Pause, resume, or evidence capture | [`docs/agent-workflow/checkpoint.md`](docs/agent-workflow/checkpoint.md) or [`docs/agent-workflow/evidence.md`](docs/agent-workflow/evidence.md) |

A supplied implementation contract is a handoff, not a workflow bypass. Associate it with the owning Issue, preserve its exact contents under `.agent-state/issues/<number>/` when it must survive a context or machine change, and resolve any conflict against the approved Issue and normative specification before implementation.

## Repository authority

Start documentation lookup at [`docs/README.md`](docs/README.md), then the relevant category README, then only the document or specification sections needed for the task.

- [`docs/specs/soraotoDSL/soraotoDSL.md`](docs/specs/soraotoDSL/soraotoDSL.md) and its `spec/*.md` modules are the complete normative DSL source. Edit the root or owning split module; no combined snapshot is maintained.
- `docs/specs/soraotoDSL/spec/09-conformance.md` defines conformance expectations. Run a repository spec validator only if that tool exists in the checkout.
- `docs/specs/plugins/` owns normative product contracts for individual plugins; it cannot redefine the shared DSL or Plugin ABI. `docs/design/` owns architecture decisions, and `docs/status/` is a nonnormative progress mirror.
- `docs/standard/` holds the rules that keep new work consistent with what exists. Before designing, adding, or changing a screen or control, including a mockup, read [`docs/standard/ui-design-rules.md`](docs/standard/ui-design-rules.md) and follow it. When a screen is added, or its layout or interaction changes, show the owner a working mockup first and write no screen code until it is approved.
- Write the release notes that users read (`web-player/changelog/`) as [`docs/standard/changelog-rules.md`](docs/standard/changelog-rules.md) says, and release a version only as [`docs/standard/release-procedure.md`](docs/standard/release-procedure.md) says. Push a release tag or publish to production only when the owner asks for it.
- Source code is the implementation, tests are executable evidence, and `web-player/README.md` plus `engine/README.md` document the available build and test entry points.
- Keep requirements, architecture decisions, implementation, and current status in documents with those responsibilities. Do not use implementation status or examples to override normative rules.

## Documents and versions

- Keep only the latest specification and design. Edit them in place; do not add `-v2`, amendment, or review files, and delete what is replaced. Git history holds the past.
- Put no version number in the filename of a specification, design, plugin source, test, or data file. Names of external material (`salamander-grand-piano-v3`) are exempt.
- A plugin's version is its crate `version` only.
- The product is unreleased: write no compatibility code, aliases, or migration steps.
- Write Markdown documents in Japanese. Files for AI agents (`AGENTS.md`, `CLAUDE.md`, `docs/agent-workflow/`) stay in English.

## User manual

The user manual in `web-player/manual/` is part of the product. A change that a user can see or hear is complete only when the manual describes it, in the same PR.

- **Triggers:** adding, changing, or removing a screen, control, label, key, setting, message, instrument, effect, preset, parameter (name, range, default, or effect), Soraoto DSL syntax or standard Macro, export, sync, plugin or sound-server behavior, supported browser, or limitation. A bug fix triggers it when a page describes the old behavior or a workaround.
- **Find every affected page:** search both `web-player/manual/ja/` and `web-player/manual/en/` for the old and new names, labels, and keys, then check the procedures, examples, figures, troubleshooting entries, search synonyms, and links that depend on them. Remove what no longer exists.
- **Both languages:** update Japanese and English together, with the same pages, heading IDs, figures, and examples. Quote labels exactly as `web-player/src/i18n/` shows them.
- **Derived content:** never edit generated tables by hand; change their source. Retake a figure with `rtk npm run figures` when the screen it shows has changed. The syntax of the pages is in `web-player/docs/design/manual-design.md`.
- **Verify:** follow each changed procedure in the running app and run the manual checks. Reading the code is not proof that a procedure works.
- **No impact:** state `Manual: N/A` with a specific reason in the PR. Internal refactoring, tests, CI, and performance work with no visible effect qualify. If the affected chapter is not written yet, name it and its owning Issue instead.

The manual explains behavior; it never defines it. When it disagrees with a specification, the specification wins: fix the manual, or the implementation if that is what is wrong.

## Terms

Use the terms that DAWs commonly use, in the screen, the messages, and the user manual. People who know another DAW must recognize them without an explanation.

- **Choose:** Logic Pro comes first. Use the term of its official user guide in that language (<https://support.apple.com/ja-jp/guide/logicpro/welcome/mac> for Japanese), including its spelling. Only when Logic Pro has no such term, take the one that most other established DAWs (such as Cubase, Ableton Live, and Studio One) share. Check the guide instead of relying on memory.
- **Do not paraphrase:** do not replace a common term with a plain description or a word of our own, such as 送り for センド or 左右 for パン. If beginners may not know it, keep the term and explain it in the glossary or a hint.
- **One term for one thing:** use the same term in `web-player/src/i18n/`, the descriptions of instruments and effects, and both languages of the manual. Before adding a term, search for the one already in use.
- **Exceptions:** names in Soraoto DSL stay as the specification defines them. Concepts that only Soraoto has, such as shared modules, may have their own names, listed in the glossary. What a track plays in one section stays クリップ (clip), not リージョン (region).

## Wording

These rules apply to every text that a user reads in Japanese: the screen, messages, the user manual, and the windows of the sound server. English follows the same intent.

- **Computer:** write コンピューター, never PC; a Mac is not a PC. The one the user is at is このコンピューター (This computer), any other is 他のコンピューター (Other computers). PC stays only in text quoted from another product, such as a Windows message, and in the English manual for a Windows PC.
- **Device:** write デバイス for what connects to a computer (他のデバイス), and この端末 for the device that shows the Web Player. Write スマートフォン, not スマホ, and only where a phone is really meant.
- **Product terms, not spoken ones:** on buttons, labels, headings, and messages, use the established term.

  | Use | Not |
  |---|---|
  | 接続 / 切断 / 再接続 | つなぐ / 切る / つなぎ直す |
  | 登録を解除 (Remove) | 忘れる (Forget) |
  | 許可を解除 (Remove permission) | 取り消す, for a permission |
  | 許可 / 拒否 | 許可する / 断る |
  | 使用する | 使う, in settings and messages |
  | 同時接続数 | 同時につなげる端末 |
  | 音声の圧縮 / 音声メモリ | 音の圧縮 / 音のメモリ |

  取り消す stays the term for undoing an edit. The body of the manual may use plain verbs such as 使う, but quotes labels exactly.
- **Kinds of connection:** このコンピューター is WebSocket and is not compressed; 他のコンピューター and 他のデバイス are WebRTC and are compressed. Keep the two apart wherever a connection is shown, and show the protocol as a small label, not as the name.
- **Same words everywhere:** the Web Player, the sound server ([soraoto_sound_server](https://github.com/puchinya/soraoto_sound_server)), and both manuals use the same term for the same thing. When one changes, change the others.

## Working rules

- Stay within the approved Issue scope. Do not combine unrelated cleanup or silently decide a material change to DSL semantics, plugin ABI, compatibility, architecture, or supported behavior.
- A public syntax, semantic, interchange, or ABI change must update its owning split normative specification and relevant conformance coverage.
- Keep the working set small: owning Issue/PR, active phase document, relevant spec sections, affected source/tests, and the task diff. Keep large logs and temporary screenshots out of committed source.
- After every branch change in a checkout (`git switch`, `git checkout <branch>`, `gh pr checkout`), delete its cargo output before building or testing. Plain `cargo clean` removes only the native output, so run this from the repository root. Never do it while a build or test is running in that checkout:

  ```bash
  (cd engine && for d in $(ls -d ../build/*/target-* 2>/dev/null); do cargo clean --target-dir "$d"; done)
  ```

- Run focused verification that covers the acceptance criteria. Report each check as PASS, FAIL, NOT RUN, or BLOCKED with the command and relevant result. Do not describe a build or page launch as proof of browser interaction or audio behavior.
- When a change can affect the sound (engine, instrument, effect, other plugin, or compiler and plan output), look at the rendered waveform and post the result to the owning Issue before reporting completion, as [Waveform check](docs/agent-workflow/evidence.md#waveform-check) describes. Passing tests and matching PCM hashes do not replace it.

## Delivery

Before implementation is reported complete, commit and push the scoped changes, open a PR containing `Closes #<issue-number>`, move the Issue to `phase:review`, and follow the review workflow. Report the exact blocker if a delivery transition cannot be completed. The Issue is complete after the PR is merged and GitHub closes it. Then delete its `.agent-state/issues/<number>/` as [After the merge](docs/agent-workflow/review.md#after-the-merge) describes.

For the full phase gates, read the [workflow guide](docs/agent-workflow/README.md).
