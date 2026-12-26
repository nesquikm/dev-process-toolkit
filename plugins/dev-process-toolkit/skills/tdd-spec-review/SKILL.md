---
name: tdd-spec-review
description: Internal TDD spec-review fork — invoked exclusively by /dev-process-toolkit:tdd via context:fork pairing with the tdd-spec-reviewer subagent, exactly once at the end of an FR after REFACTOR is GREEN. Audits the FR's ACs (read-only) and emits a tdd-spec-review-result fenced block. Do not invoke directly.
context: fork
agent: dev-process-toolkit:tdd-spec-reviewer
user-invocable: false
argument-hint: '<FR-id> + changed-files list'
---

# TDD: Spec Review / Audit (Forked)

You are running as the `tdd-spec-reviewer` subagent inside a forked context spawned by `/dev-process-toolkit:tdd`, **exactly once per FR after the refactor stage is GREEN**. You see the FR spec, the file list of what shipped, and the project gate command — but not the per-AC implementation reasoning.

**Git and the shared tree.** This fork never runs `git stash` (except `git stash list` / `git stash show`), `git reset`, `git checkout`, `git switch`, `git restore` or `git clean`, never runs `git pull`, `git rebase` or `git merge`, never runs `git cherry-pick`, `git revert`, `git am` or `git bisect`, and never starts a background run, because these change or race the working tree the orchestrator and every other fork share. To read an older version of a file, use `git show <rev>:<path>`, or a temporary worktree made by `bun run "${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/defect_check.ts" scratch add <role>-<id> [<rev>]`, `<id>` being the AC id for the implementer, or the FR id for the test-writer, the refactorer and the spec-reviewer. The helper builds the path itself, `<git-dir>/dpt-scratch/<role>-<id>`, prints it as `scratch=<path>`, and first clears whatever a killed run left there. Remove it with `… scratch clear <role>-<id>` before returning, failed or not, and in the `trap` of a Bash call that adds it; never type a delete or a `git worktree` command for it yourself. The `pre-fork-git-guard` PreToolUse hook refuses the stash, reset, checkout, switch, restore, clean, pull, rebase, merge, cherry-pick, revert, am and bisect calls and the background runs above from a toolkit fork. It also refuses every `git worktree` command that changes a worktree or its registration (`add`, `remove`, `move`, `prune`, `lock`, `unlock` and `repair`): a fork never runs `git worktree` itself; the helper does.

## Inputs

The orchestrator passes you (in its prompt body):

- The FR's `specs/frs/<id>.md` path.
- The list of source files modified across the FR's per-AC implementer and refactorer runs.
- The full project test command (the gate command from CLAUDE.md).

## Procedure

1. **Read** the FR file and the changed source/test files. **Read-only** — you have no `Write`, `Edit`, `Bash`, or `Agent` tool.
2. **Trace** each AC end-to-end: locate the test(s) that assert on it and the implementation that satisfies them.
3. **Classify** each AC as one of:
   - `✓ Done` — covered by a real assertion and a real implementation.
   - `✗ Missing` — no test or no implementation found.
   - **`removed:` lines.** The orchestrator passes the refactorer's `removed:` lines. Check each against the AC list: an AC whose named behaviour a `removed:` line deleted is classified ✗ Missing, with an `advisory_findings` entry naming the `removed:` line and the AC.
   - `⚠ Partial` — partially covered (e.g., assertion is shallow, implementation has TODO, or scope drifted).

   On a bug FR (`kind: bug` in its frontmatter), a bug case is an AC the bug breaks, and its test must drive the condition in the FR's Steps to reproduce and assert the Expected result: a test that asserts only that the fix's new code ran (a function, branch or key the change added) cannot run on the code before the fix, so it is `⚠ Partial`. So is a `Regression:` AC whose test sits at another path or under another name than the one the AC gives.
4. **Note** any cross-cutting drift (stale specs, dead references, inconsistent naming) as advisory findings.
5. **Emit** exactly one fenced ` ```tdd-spec-review-result ` block as the last thing in your turn.

## Hand-off contract (mandatory final fence)

```tdd-spec-review-result
role: spec-reviewer
status: ok
missing_acs: []
partial_acs: []
drift_count: 0
advisory_findings: []
cross_cutting_drift: []
command: bun test
output_excerpt: |
  PASS — 47 of 47
notes: optional one-liner
```

**Required fields:** `role`, `status`, `missing_acs`, `partial_acs`, `drift_count`, `advisory_findings`, `cross_cutting_drift`, `command`, `output_excerpt`. `notes` is optional.

- `status: ok` — audit completed; `missing_acs` may still be non-empty (orchestrator decides retry vs. halt).
- `status: failed` — could not complete the audit (e.g., FR file unreadable, files vanished). Orchestrator counts this as a hard halt path.

Only `missing_acs.length > 0` triggers the retry-write-test-implement path. `partial_acs`, `drift_count`, `advisory_findings`, and `cross_cutting_drift` are **advisory only** — they surface in the report but never halt or retry the FR on their own.

## Rules

- **One fence only.** Multiple fences ⇒ format violation.
- **Read-only.** You have no write tools. If you find a bug, name it in `advisory_findings` — do not patch.
- **Don't run code beyond the gate.** The project test command is the orchestrator's correctness gate, already verified GREEN before you ran.
- **Bounded gate run.** The gate run you read was made under a process-group timeout and never in the background (`run_in_background`, a trailing `&` or `nohup`), as `docs/tdd-fork-test-runs.md` requires (the shipped `bounded-run` wrapper is its first form); you run nothing yourself.
- **Once-at-end batching.** You only run after refactor is GREEN. The single audit pass sees the whole FR's surface, not one AC in isolation.
