---
name: tdd
description: Multi-agent TDD orchestrator. Runs RED → GREEN → REFACTOR → AUDIT for one FR via four forked subagents (test-writer / implementer / refactorer / spec-reviewer) with a strict tdd-result hand-off contract, bounded retries, and a deterministic halt path. Replaces the previous single-context /tdd.
argument-hint: '<FR-id> [--resume-at <AC-id>|refactor|audit] [--tests-provided <path...>]'
---

# TDD Orchestrator (Multi-Agent)

Execute the TDD cycle for `$ARGUMENTS` (an FR ID — `STE-NNN`, ULID, or `specs/frs/<id>.md` path) by orchestrating three **forked-subagent** stages. Each stage runs in an isolated context paired via Claude Code's `context: fork` + `agent:` mechanism, so the test-writer cannot see the implementer's plan, the implementer cannot see other ACs' implementations, and the refactorer cannot see per-AC reasoning.

The orchestrator itself runs in the **main context** (no `context: fork` on this skill) so it can drive the loop, parse hand-off blocks, and halt on bounded-retry exhaustion.

## Architecture

| Stage         | Child skill         | Subagent             | Cycle granularity                     |
|---------------|---------------------|----------------------|----------------------------------------|
| RED           | `tdd-write-test`    | `tdd-test-writer`    | **once per FR**, batched across all ACs |
| GREEN         | `tdd-implement`     | `tdd-implementer`    | **once per AC** — N forks for N ACs     |
| REFACTOR      | `tdd-refactor`      | `tdd-refactorer`     | **exactly once** at end after all GREEN |
| AUDIT         | `tdd-spec-review`   | `tdd-spec-reviewer`  | **exactly once** at end, post-REFACTOR  |

Children carry `context: fork` + `user-invocable: false` + an `agent:` field naming the subagent. The orchestrator invokes them via the **Skill tool** with the rendered prompt body.

## Inputs

- `$ARGUMENTS` resolves to a single FR, optionally followed by `--resume-at <AC-id>`, `--resume-at refactor` or `--resume-at audit` to resume a run that halted — see § Resume after a halt.
- `--tests-provided <path...>` takes one or more paths to existing test files the run uses instead of writing its own. Combined with `--resume-at` it is accepted, and Stage RED is skipped as on any resume.
- The FR's ACs come from `specs/frs/<id>.md` § Acceptance Criteria.
- The project test command comes from CLAUDE.md (Key Commands / Gating rule).

## Procedure

### 1. Resolve the FR + collect ACs

Read `specs/frs/<id>.md`. Extract the AC list (every `AC-<prefix>.<N>` line under `## Acceptance Criteria`). This is the batched input for the test-writer and the per-AC dispatch list for the implementer.

On a `--tests-provided` run, check every path first: one that does not exist, or lies outside the repository, refuses in the NFR-10 shape (`Refusing: --tests-provided <path> <does not exist | is outside the repository>`) before the receipt is recorded and before any fork is dispatched.

Once that FR file is resolved, its checkout is the one this cycle runs for. Record the run against it, before any stage is dispatched, with `bun run "${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/gate_receipt.ts" tdd "<that checkout root>"`. If it refuses, stop and report its block verbatim — the commit gate reads that receipt in the repository the commit targets, so without it the commit is refused later with no explanation.
Only if that call also printed `outcome: on`, record the cycle's verdict with `bun run "${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/gate_receipt.ts" outcome tdd "<that checkout root>" <pass|fail>`: `pass` after § 5 AUDIT returns `status: ok`, or `fail` on the Halt path.
Only if the receipt call also printed `best_practices: on`, print the best-practices blocks of the writing forks once, before the first fork is dispatched, with `bun run "${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/tdd_documents.ts" prompt --root "<that checkout root>" --file <path>`, one `--file` per test file known by then, or none. Put each block unchanged into every prompt of the fork it names, a retry's too. A pure format retry ("re-emit your last message") doesn't need it, and the audit fork gets none. Details: `docs/best-practices-reference.md` § What the /tdd forks read.

Then, before any stage, run the stranded-plant check (§ Stage GREEN) through `defect_check.ts sweep`, as `bun run "${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/defect_check.ts" sweep` (no AC id: it covers every AC directory already under `<git-dir>/dpt-defect-check/`, whichever FR it came from), reading its exit code as § Stage GREEN names: a run that died during a defect check left its plant in the source and its backup there. Since then the operator may have found the plant and kept working, so this sweep restores only what the rule below proves is a plant, and asks about the rest.

### 2. Stage RED — invoke `tdd-write-test` once with the batched AC list

Skipped on a resume (`--resume-at`): the tests from the halted run stand, the hand-fixed one included.

On a `--tests-provided` run no test-writer fork is dispatched: the orchestrator runs the named files with the project's test command and requires at least one failing test. When every named test passes, the run halts with failure mode `provided-tests-pass` and no implementer fork is dispatched.

Before the first test-writer fork, run `git -C "<that checkout root>" -c core.quotePath=false status --porcelain --untracked-files=all` and keep its output as the record. It names each file by its path from the checkout root, also a new one inside a folder that was already untracked. The halt path compares against it.

Pass the test-writer:

- The FR file path.
- The full AC list (batched — every AC, in order).
- The project test command (the failing-test command target), and its § 1 best-practices block when there is one.

The child fork runs in isolation with `tools: Read, Grep, Glob, Write, Edit, Bash` (allowlist; no `Agent`, no Web tools). It writes failing tests for every AC, runs them once to confirm RED, and ends with a single `tdd-result` fenced block.

A new test writer may start over test files an earlier one left. No halt comes earlier because such files exist.

### 3. Stage GREEN — invoke `tdd-implement` once per AC

For each AC in order:

- Pass the implementer **only** that AC's text + the failing-test command target, and its § 1 best-practices block when there is one. On a `--tests-provided` run that failing-test command is the project's test command run on the named files, the same for every AC.
- The child fork runs in isolation, writes the minimum code to turn the failing test GREEN, re-runs the command, runs the **defect check**, and ends with a single `tdd-result` fenced block.

The defect check is what makes RED load-bearing. A test that failed before the code existed may have failed only because a symbol was missing; the check plants the smallest bug in the end state the AC's test reads and requires that test to go RED **at its assertion**, then restores the source. The implementer reads the AC's test file to place the plant, which narrows the per-AC isolation for this check: the file may hold other ACs' tests, so it reads the file only to place the plant and never implements toward them. It proves each plant changed the file (`cmp`), and a test that stays GREEN gets a second, different plant before any verdict — one plant can be an equivalent mutant or sit in a branch the test never takes. It records the check in `notes`, which this stage always fills: `defect check: <plant> → red at <test>`; `defect check: n/a — <reason>` when there was no source line to plant in; `defect check: not run — <reason>` when no turn was left, no plant reached the assertion (it changed nothing, or went RED before it — a compile error, setup), or one plant left the test GREEN and no second valid plant ran — that line names the plant. Two plants that leave the test GREEN are never `not run`. A `status: failed` whose `notes` reads `defect check: <plant 1>; <plant 2> → still GREEN` is a test that does not guard its AC: failure mode **not-load-bearing**. `recordTddFailure(…, "not-load-bearing")` halts on the first attempt and spends no budget, because the implementer may not edit tests and two plants already failed to turn it RED; `formatHaltReport` renders it with its own header and a remedy naming the AC: fix the test by hand so it fails at its assertion when the behavior breaks, then resume at that AC — through `/implement` when `/implement` started the run.

**Check for a stranded plant after every implementer fork** — whatever its status, and when it returned no block at all. Skip it only right before a continuation is sent, since the implementer may be inside its own defect check. Run it after the last stop of every implementer fork: when the send is refused, before a new fork, before the next criterion or the next stage, and before every halt. The implementer backs the planted file up under `<git-dir>/dpt-defect-check/<AC-id>/` at its repository-relative path, `<git-dir>` being `git rev-parse --absolute-git-dir` of the checkout — a path both sides derive the same way, outside the working tree and one per worktree — and records each planted version beside the backup (`<path>.bak`, `<path>.plant1`, `<path>.plant2`, the paths `defect_check.ts path` prints) before applying it. Its `trap` cannot run when its shell is killed outright, and a plant left in an uncommitted file looks to `git diff` exactly like the implementation. So, at each of those points, run `bun run "${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/defect_check.ts" sweep <AC-id>`. The helper compares every backed-up file with its counterpart in the checkout, restores a file byte-equal to a recorded plant, removes the directory of every AC it left clean, and keeps the rest. It prints one line per file (`clean`, `restored`, `kept`, the last with a diff), and the exit code says what to do:

- **Exit 0** — every restore held, or there was nothing to check. Nothing more to do.
- **On exit 3** — the helper restored a plant left in place. Re-run the failing-test command to see GREEN and record `plant restored by the orchestrator in <file>` against the AC (that check is unverified).
- **On exit 4** — a file equal to neither the backup nor a recorded plant: it changed after the plant, by the implementer or, after a crash, by the operator. A difference alone cannot tell a plant from later work, so the helper restored nothing there and kept the directory. Ask the operator, showing the diff it printed, whether to restore the backup or keep the file and drop the backup; dropping it is `bun run "${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/defect_check.ts" clean <AC-id>`, never an `rm`. Record `backup kept for <file>` until they answer. Any file the same run printed as `restored` is handled as on exit 3: re-run the failing-test command for it and record the restore.
- **On exit 2** — the helper refused: an AC id that is not an AC-id shape, a git failure, or an error it could not handle. It changed nothing it did not print. Stop, show the operator its `Refusing:` block and output, and run no further AC until it is fixed. An entry it could not read (a dangling link in `<git-dir>/dpt-defect-check`) is not exit 2: the sweep names it as `kept <AC-id> (not readable: …)`, goes on, and exits 4.

A `notes` line that reports a plant (`red at`, `still GREEN`) with no directory to check has no proof of its restore: re-run the command to see GREEN and record `no backup to check the restore against` — that check is unverified too. A report that names a backup or plant path that does not exist is recorded the same way, since a plant with no file to compare has no proof of its restore.

Every test re-run the orchestrator makes (after the test-writer, after each implementer, after a restore, after the refactor) is bounded as `docs/tdd-fork-test-runs.md` says.

The orchestrator dispatches **N forks for N ACs** — each implementer invocation sees one AC, never the full list. This per-AC isolation is the load-bearing property: it stops the implementer from optimizing across ACs in ways the test-writer didn't anticipate. The defect check's read of the AC's test file, above, is its one exception.

### 4. Stage REFACTOR — invoke `tdd-refactor` exactly once at end of FR

After every AC is GREEN, run the refactorer **once** with the full list of source files modified across the per-AC implementer runs — on a resume, the implementer runs belong partly or wholly to the halted run, so pass every source file the working tree changes (`git status --porcelain`, tests excluded). The refactorer cleans up cross-AC duplication while keeping every test GREEN — empty refactor is a valid outcome (`files: []`).

Also pass the refactorer its § 1 best-practices block when there is one, the FR file path and its AC list, so it can tell what an AC names, and a read-only list of other files: those the branch changed since its merge base with trunk (`git diff --name-only $(git merge-base HEAD <trunk>)`) plus the working tree's changes, minus the FR's own files, at most 30. The refactorer may read them and never edits them, and reports a match as a `cross-FR duplication: <file>:<symbol> ~ <file>:<symbol>` line in `notes`; the success report lists each such line as a follow-up.

The single-once-at-end batching is by design. Per-AC isolation matters most for the test-writer-cannot-see-implementation guarantee; refactor isolation matters less because by then all tests are GREEN and the refactorer's correctness gate is "tests still pass." A single global pass costs less and sees cross-AC duplication that per-AC refactor wouldn't catch.

### 5. Stage AUDIT — invoke `tdd-spec-review` exactly once after REFACTOR

After `tdd-refactor` returns `status: ok` **and** re-running the refactor command still shows GREEN, the orchestrator forks `tdd-spec-review` exactly once — at end of FR, after every AC is GREEN and the cross-AC refactor pass has landed. The audit fork is the final stage in the state machine and runs **post-REFACTOR**, never per-AC.

Pass the spec-reviewer:

- The FR file path (so it can re-read the canonical AC list as authored).
- The AC list (the same batched list handed to the test-writer).
- The refactorer's `removed:` lines, verbatim, for the spec-reviewer (`tdd-spec-review`) to check against the AC list.
- The project test command, as reference context ONLY. The orchestrator has already verified GREEN; this fork cannot run it — see the read-only toolset below.

The child fork runs in isolation with a read-only toolset (no `Write`, no `Edit`, no `Bash`, no `Agent`). It traces each AC to the implementation + tests, classifies each as ✓ Done / ✗ Missing / ⚠ Partial, scans for cross-cutting spec drift, and ends with a single `tdd-spec-review-result` fenced block.

**Turn limit in AUDIT.** The audit fork follows the turn-limit rules in § Retry budget ("Turn limit", "The message", "The id", "Can't continue", "What counts") under its own key, `spec-reviewer`. It has 2 continuations and 2 semantic attempts for the whole run. Neither of them uses the audit-round budget. The audit-round retry uses neither of them. No re-run stands behind the audit fork. Its block is the only evidence, continued or not.

The orchestrator parses the returned block via `parseTddSpecReviewBlock(...)` from `adapters/_shared/src/tdd_spec_review_result.ts` (the AC.3 helper). Only if the § 1 receipt call also printed `review_findings: on`, write the fork's full output to a temp file and record its counts with `bun run "${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/review_findings_receipt.ts" record "<that checkout root>" tdd-audit "<that file>"` once per audit. It then branches on `missing_acs.length`:

- **`missing_acs.length === 0` ⇒ exit-ok.** The audit passed. `partial_acs`, `drift_count`, `advisory_findings`, and `cross_cutting_drift` are **advisory only** — they are surfaced in the human-readable report but do not halt the FR or consume the retry budget. A clean first audit always exits successfully regardless of advisory fields.
- **`missing_acs.length > 0` on the first audit ⇒ retry path.** The orchestrator re-enters the RED→GREEN sub-loop for the missing ACs only (write-test + implement), capped at a single audit-round retry (`recordAuditRoundFailure(...)` budget, cap = 1).
- **`missing_acs.length > 0` on the second audit ⇒ halt.** The orchestrator emits a halt report listing the unresolved `missing_acs` and exits non-zero. The audit-round retry budget is independent from the per-AC semantic budget — burning per-AC retries does not consume audit retries, and vice versa.

The AUDIT stage's halt path uses the same `formatHaltReport` channel as the other stages, with `mode` set to the audit-specific failure mode and `missingAcs` populated from the returned block.

This RED→GREEN→AUDIT-and-retry shape is the canonical instance of the **audit-fix loop** pattern — see [`docs/patterns.md#pattern-audit-fix-loop`](../../docs/patterns.md#pattern-audit-fix-loop) for the cross-skill catalogue (TDD's AUDIT stage, `/spec-review`, `/implement` Phase 3 Stage B, `/simplify`) and the in-process-fix exception.

## Hand-off contract — the `tdd-result` fenced block

Every child ends its turn with **exactly one** fenced ` ```tdd-result ` block, parsed deterministically by `parseTddResultBlock(...)` from `adapters/_shared/src/tdd_result.ts`. Locate via `extractTddResultBlock(stdout)` against the child's full output.

Required fields per role:

```tdd-result
role: test-writer | implementer | refactorer
status: ok | failed
files:
  - path/to/file.ts
command: bun test path/to/file.test.ts
output_excerpt: |
  first 40 lines of test runner output
notes: optional one-liner
```

- `role` must equal the role being invoked (test-writer / implementer / refactorer).
- `files` may be empty (`[]`) for the refactorer when no refactor was needed.
- `output_excerpt` is the first 40 lines of test runner output — must show RED for test-writer, GREEN for implementer + refactorer.
- `notes` is optional in the schema; the implementer always fills it with its defect-check line.

## Failure modes (5 retried modes, 1 immediate halt)

The orchestrator distinguishes:

- **(A) false-RED** — test-writer's `tdd-result` says `status: ok`, but re-running its `command` does not produce a failure (the tests don't actually fail). If the code already does what the FR asks, a re-run halts again, since /tdd has no path for that.
- **(B) implementer can't reach GREEN** — implementer's `tdd-result` says `status: failed` (other than a failed defect check), or `status: ok` but re-running the command shows RED.
- **(C) refactorer breaks GREEN** — refactorer's `tdd-result` says `status: failed`, or `status: ok` but re-running the command shows RED.
- **(D) format violation** — `extractTddResultBlock` or `parseTddResultBlock` rejects the child's output (no fenced block, multiple fences, missing role, missing required field, wrong role for the invocation, invalid status). A fork that stopped at its turn limit with no block is (E), not (D).
- **(E) maxTurns exhaustion** — child stopped after its `maxTurns` (12 for the test-writer and implementer, 8 for the refactorer and spec-reviewer) without producing a parseable block. Its stop message says so: `NOTE: this agent stopped at its 12-turn limit before finishing` (8 for the other two). First continue that fork through `SendMessage` (see § Retry budget). Only when it can't be continued does the stop count as a failed attempt, under whichever of (A) / (B) / (C) applies to the calling role.
- **not-load-bearing** — implementer's `status: failed` with `defect check: <plant 1>; <plant 2> → still GREEN`: the AC's test stayed GREEN under two different plants with the behavior broken. Not retried — see Stage GREEN.
- **provided-tests-pass** — on a `--tests-provided` run, every named test passed at Stage RED. Not retried: `recordTddFailure` halts on the first occurrence and spends no budget. A re-run halts again, since /tdd has no path for an FR the code already satisfies.

## Retry budget — bounded

Backed by `recordTddFailure(...)` from `adapters/_shared/src/tdd_retry_state.ts`:

- **Modes A / B / C / E (semantic):** max 2 attempts per role per AC. After the second failure, halt.
- **Mode D (format):** single targeted retry — re-prompt with "re-emit your last message with a valid `tdd-result` block." After the second format failure, halt.
- **not-load-bearing:** no retry and no budget spent — halt on the first occurrence.
- **Turn limit:** a fork that stops at its turn limit without a result block is continued through `SendMessage`, at most 2 times per role, and per criterion for the implementer. Decide with `recordTurnLimit(budget, key, { reachable })`. On `continue`, send the message. Any other answer is the mode E decision: follow it. The count covers every fork of that key in the run, the audit's retry round included. A new fork doesn't reset it. A continuation uses no semantic and no format attempt.
- **The message:** send `CONTINUATION_MESSAGE` from the same module, the same text for every role. Add nothing to it: `You stopped at your turn limit. Go on with the same task under the same rules, and end with the one result block your instructions name.` When `SendMessage` isn't loaded, load it first through `ToolSearch`. A tool that isn't loaded is not a refused send.
- **The answer:** The send returns at once. Wait for the fork's next stop message; that is the answer. Start nothing else for this FR until then.
- **The id:** continue a fork only by the id that its own start or stop message shows in the current context. Never search the disk or a list of agents for it: several implementers run under one name.
- **Can't continue:** the id isn't in the context, the send is refused, or 2 continuations are used. Record the stop as mode E: call `recordTurnLimit` with `reachable: false` for a missing id or a refused send. Mode E uses one semantic attempt. Do what `recordTddFailure` answers: start a new fork, or halt. It halts at once when an earlier A, B or C already used the first attempt. When the count of continuations is no longer in the context, both count as used.
- **What counts:** only the answer to the continuation is parsed for a result block, never the partial text the fork left when it stopped. After `status: ok`, still re-run the test command yourself. It must fail for the test-writer, and pass for the implementer and the refactorer.

Format and semantic budgets are independent — a format violation does not consume the semantic-failure budget.

The most turns one role can use in a run of the skill:

| Role | Turns per run | First pass | With the audit's retry round |
|---|---|---|---|
| test-writer | 12 | 5 runs, 60 | 6 runs, 72 |
| implementer | 12 | 5 runs, 60 | 6 runs, 72 |
| refactorer | 8 | 5 runs, 40 | the same |
| spec-reviewer | 8 | 5 runs, 40 | 6 runs, 48 |

A run is one of these: the first fork, one semantic retry, one format retry and two continuations (counted per criterion for the implementer).

### Retry prompt — isolation rule (load-bearing)

When retrying a child after a semantic failure, the orchestrator's retry prompt **injects only raw failing-test output**, below the fork's § 1 best-practices block when there is one (it is no analysis), and for the implementer the AC id — no orchestrator-side analysis, no "the test fails because X — fix Y." Anything more leaks information that defeats the test-writer-cannot-see-implementation guarantee. The retry prompt template is:

```
The previous attempt did not satisfy the success criterion. Below is the
raw output of running the failing-test command. Re-emit your work as a
single `tdd-result` fenced block at the end of your turn.

<raw stdout/stderr from the test runner — no analysis>
```

An implementer's retry has the AC id on a line of its own, written as in its first prompt (`AC-<prefix>.<N>`): below the best-practices block, above the text of the template. A retry of any other role has no such line.

For a mode-D format violation, the retry prompt is even narrower: "re-emit your last message with a valid `tdd-result` fenced block at the end of your turn." No semantic re-prompt.

## Success report

When AUDIT exits ok, the orchestrator ends with one row per AC dispatched in this run: the AC id and its defect-check line as the implementer recorded it, with `plant restored by the orchestrator in <file>` appended where the stranded-plant check fired. Below the rows comes a list headed **Unverified tests (the defect check covers one test per AC)**, so `none` there never reads as every new test having passed it. It names, each with the reason, every AC whose `ok` block carries any line other than `defect check: … → red at …` — `n/a`, `not run`, `still GREEN` on an `ok`, any other text, or no `defect check:` line at all (the parser accepts that block, so it is not retried) — and every AC whose plant the orchestrator restored or could not check; or it reads `none`. On a resume, ACs before `--resume-at` were not dispatched in this run, so this run cannot vouch for their checks: the list names each with `not dispatched in this run — resumed at <point>`.

On a `--tests-provided` run the report says the tests were provided, not written, and names the files.

A last list, **Backups**, names every restore and every kept backup the stranded-plant check produced in this run, the start-of-run sweep included — whichever AC or FR it belongs to — or reads `none`.

Each `cross-FR duplication:` line a refactorer reported in `notes` is listed as a follow-up.

Only if the § 1 receipt call also printed `best_practices: on`, run `bun run "${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/tdd_documents.ts" report --root "<that checkout root>"`, and put the lines it prints, unchanged, under the heading **Best-practices documents**. `not verified` is never told as opened. When the receipt call said instead that the manifest is broken, repeat that line there. These lines halt and fail nothing; `/implement` states in its step-14 closing summary how many forks have documents not opened.

Unverified tests do not halt or fail the run — a test that stayed GREEN under two plants already halted it, so it never reaches this list. They are reported so the check cannot vanish unseen: `/implement` states in its step-14 AC checklist how many ACs carry an unverified defect check.

## Resume after a halt

A halt leaves the code of every AC before it GREEN and every test the test-writer wrote in place — including, after a `not-load-bearing` halt, the halted AC's test, which the operator fixes by hand. A plain re-run from the top restarts at Stage RED: the test-writer is dispatched again over tests that include the hand fix, and once every test is GREEN — after a halt on the last AC, in REFACTOR or in AUDIT — Stage RED reads as mode A.

`/dev-process-toolkit:tdd <FR-id> --resume-at <point>` resumes instead. Step 1 runs as usual — the receipt and the stranded-plant sweep — after the point is checked: an `<AC-id>` that is not one of the FR's ACs, or any other word but `refactor` and `audit`, refuses before the receipt is recorded. Stage RED is skipped at every point, so no test-writer fork touches the tests; the AUDIT stage's retry round, scoped to the ACs the audit reports missing, still dispatches the test-writer for those.

- **`<AC-id>`** (a first-pass halt in Stage GREEN) — starts Stage GREEN at that AC, telling its implementer this is a resume: its test may already be GREEN, and then it goes straight to the defect check. Later ACs run as usual, then REFACTOR and AUDIT.
- **`refactor`** (a refactorer halt, after the operator fixed or reverted the refactor) — skips Stage GREEN, confirms the failing-test command is GREEN, then runs REFACTOR and AUDIT.
- **`audit`** (any spec-reviewer halt, or an implementer halt in the audit retry round — every AC is GREEN by then, so none is re-dispatched — after the operator fixed what stopped it, implemented the ACs it reported missing or corrected the FR) — confirms the command is GREEN, then runs AUDIT with its retry round.

When `/implement` started the run, the operator resumes through it instead — `/dev-process-toolkit:implement <FR-id> --resume-at <point>` — so Phase 2 passes the flag here and the later phases still run. A halt report names the right one.

## Halt path

When the bounded budget is exhausted — or at once on a `not-load-bearing` failure, which spends no budget — the orchestrator:

1. Calls `formatHaltReport(...)` from `adapters/_shared/src/tdd_halt_report.ts` with `{ mode, role, entry, fr, ac, auditRound, retryCount, lastBlock?, rawOutput?, testsProvided?, leftFiles? }` — `auditRound` (true for an implementer halt in the AUDIT retry round) makes it resume at `audit`, not the AC; `entry` (`implement` when `/implement` invoked this run, else `tdd`) and `fr` make its resume command one the operator can copy as it stands; `testsProvided` (the named files, on a `--tests-provided` run) adds the line `tests provided, not written: <files>`. Pass `leftFiles` only when a test writer halts in Stage RED without a result block and the Stage RED record exists: run the record's command again, `git -C "<that checkout root>" -c core.quotePath=false status --porcelain --untracked-files=all`, and pass the paths that are new in it, without the status letters. Drop the quotes that git puts around a name with a space. A path already in the record is left out. Without the record, pass no `leftFiles`.
2. Emits the rendered report (failure mode + retry count + last `tdd-result` block, or raw output if no block was emitted).
3. Exits non-zero — the halt is a real failure surfacing, not a routine pause.

## Pacing

The halt path **does** pause for the operator. This is intentional — the bounded-retry cap means halt only fires after a real failure. Routine TDD cycles (no retries needed) run end-to-end without operator interaction. `/implement` Phase 2 invokes this orchestrator inline.

## Rules

- Do NOT bypass the hand-off contract — `tdd-result` is the only return channel.
- Do NOT inject orchestrator-side analysis into retry prompts.
- Do NOT skip the per-AC implementer dispatch (one fork per AC; no batching).
- Do NOT run the refactorer per-AC — once at end of FR after all ACs are GREEN.
- Do NOT silently swallow format violations — surface mode D, retry once, halt.
- Do NOT modify or delete tests during the implementer/refactorer stage — if a test is wrong, the child emits `status: failed` and the operator decides.
- Do NOT start the next AC, or retry this one, before the stranded-plant check has run for the last implementer fork. Skip that check only right before a continuation is sent. Run it after the fork's last stop: when the send is refused, before a new fork, before the next AC or the next stage, and before every halt.
- Do NOT dispatch the test-writer for Stage RED on a `--resume-at` or `--tests-provided` run — only the AUDIT retry round's, for the ACs it reports missing.
- Do NOT restore a file the stranded-plant check cannot match to a recorded plant — ask.

## Red flags

- "I'll write the implementation alongside the tests for speed" → no — write tests in the test-writer fork only.
- "I'll skip the format-violation retry, just re-spawn the child" → no — single targeted retry, halt after that.
- "I'll feed the child my analysis of why its last attempt failed" → no — retry prompt injects only raw failing-test output, below the § 1 block, and the AC id for the implementer.
- "The test was RED before the code existed, so it guards the behavior" → no — RED from a missing symbol proves the code was absent; only the defect check proves the assertion.
- "The defect check failed, retry the implementer" → no — a test that stays GREEN with the behavior broken is a test problem; halt and let the operator decide.
- "The operator fixed the test, re-run `/tdd` on the FR" → no — that restarts at Stage RED; resume with `--resume-at <AC-id>`, or `refactor` / `audit` after GREEN.
