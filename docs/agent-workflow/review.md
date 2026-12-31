# Review phase

Read this document while an associated Issue is labeled `phase:review` or its PR is open.

## Pull Request content

Keep the PR focused on the approved delta. Include:

- what changed and why;
- the owning Issue using `Closes #<issue-number>`;
- verification commands and PASS/FAIL/NOT RUN/BLOCKED results;
- a `Manual:` line that names the updated pages, or `N/A` with a specific reason;
- for a change that can affect the sound, a link to the Issue comment with the result of the [Waveform check](evidence.md#waveform-check);
- relevant evidence and any known limitation.

Do not copy the full requirements or design into the PR. Do not claim browser interaction, plugin lifecycle, or audio behavior without direct evidence.

For contract-driven changes, review the diff against the preserved contract, approved Reviewer Checklist, and owning normative sources. Confirm each acceptance criterion has evidence or an explicit `NOT RUN`/`BLOCKED` result, and that status documents remain nonnormative mirrors of the Issue and observed checks.

## Review handling

1. Read all actionable review comments and required CI results.
2. For each comment, make the change, explain why no change is appropriate, or create a follow-up Issue for valid out-of-scope work.
3. If review changes a material requirement or public contract decision, update the owning Issue/specification, return to `phase:design`, and obtain approval before continuing.
4. After code or specification remediation, rerun affected verification, check the manual impact again, inspect the complete updated diff, and repeat the self-review. Prior evidence is stale after a relevant change.
5. Keep unrelated cleanup and follow-up work out of the PR. Do not resolve review threads until they have been addressed or answered.

## Completion

When all review comments are addressed, required checks pass, and the PR is ready to merge, keep the Issue in `phase:review`. The Issue is complete when the PR is merged and GitHub closes it through `Closes #<issue-number>`.

## After the merge

Delete the Issue's local state so that it does not pile up. Do this for every Issue, as part of finishing it:

1. Confirm that the PR is merged and the Issue is closed. An Issue with several PRs is finished only after the last one.
2. Look at what `.agent-state/issues/<number>/` holds, in the main checkout and in every worktree of the Issue. Post anything that is still needed, such as a result or a decision that is recorded nowhere else, to the Issue first. Never post secrets.
3. Delete `.agent-state/issues/<number>/` of that Issue only.

The durable evidence roots of [Durable evidence preservation](evidence-preservation.md) are not local state. Do not delete them under this rule.
