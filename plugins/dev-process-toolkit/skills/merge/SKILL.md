---
name: merge
description: Merge another branch into the current feature branch, resolve conflicts, adapt tests, gate the final tree, and commit. Use when asked to merge main or another branch into the current branch.
argument-hint: '[<source-ref>] [--push]'
---

Merge `<source-ref>` (default: the remote's default branch) into the current feature branch. This skill runs in the main session: it never runs as a fork, and it has no `context: fork` and no `agent` key.

The front door is `bun run ${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/merge_skill.ts <verb>`, run from the checkout root. Every refusal it prints is a stop: report it and do nothing else.

## 1. Preflight

Run `bun run ${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/merge_skill.ts preflight`. It refuses on `main`, `master` or a remote's default branch, a detached HEAD or an unborn branch, a tracked change, or a merge, rebase, cherry-pick, revert, pending sequencer or bisect in progress. When it cannot learn a remote's default branch it says so and still refuses `main` and `master`. A call looks each remote's default up at most once, bounded at 10 s unless `DPT_MERGE_LSREMOTE_TIMEOUT_S` sets a whole number of seconds (at most 60), so the push decision in step 7, which runs the preflight again, can wait that long a second time.

## 2. Merge with no commit

Run `git merge --no-ff --no-commit <source-ref>`. A clean merge with no conflicts still goes through steps 4 to 7.

## 3. Resolution

Resolve each conflicted path by hand and record its method: `ours`, `theirs` or `combined`, plus a one-line reason. Stage the result.

Stop if a production edit is needed outside the conflicts: a source file that git merged cleanly must not be edited here. Only conflicted paths and tests may change.

## 4. Adaptation with claims

Run the tests as git merged them. For each test that is red and needs an edit to fit the merged code:

1. If the incoming side did not change that test, run it at `HEAD` and at the source in a throwaway worktree (`git worktree add --detach <scratch dir> <ref>`, removed afterwards), never by checking out a ref in this checkout. Stop if it is red at HEAD or at the source: a red base cannot grade the merge, so report it and do not adapt it.
2. Print the claim line `dpt-merge-red: repo=<checkout root> <path>` once the test has been run as merged, before the edit, and went red. A claim covers only the exact path it names.
3. Adapt the test, and record the path and the reason.

Stop if there are more than ten adaptations: the merge is too large to adapt here.

## 5. Gate on the final tree

Stage everything, then call the Skill `dev-process-toolkit:gate-check` on the final tree. If the gate is red, fix and run it again; stop when it is still red after two rounds. A fix round is bound by step 3's limits: it may change only conflicted paths and tests, never a production file outside the conflicts.

## 6. Commit with a message file

Build the message from the recorded conflicts and adaptations:

`bun run ${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/merge_skill.ts message < input.json`

where the JSON holds `source`, `branch`, `conflicts` (`path`, `method`, `reason`) and `adaptations` (`path`, `reason`). Write its output to a file under the scratchpad or `/tmp/claude-work/`, and run `git commit -F <file>`. Never pass the message inline.

## 7. Push decision

Run `bun run ${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/merge_skill.ts push-decision --remote <remote> [--push] (--interactive|--headless)` from the checkout. The branch is read from git, so no `--branch` is needed. `<remote>` must be a configured remote name (it may itself contain `/`): the remote of the branch's upstream (`git config branch.<branch>.remote`), or `origin` when it has none. Pass `--interactive` only when an operator can answer a question in this session. With `--push` it prints the exact argv, a `git push` of the current branch with no force flag: run that argv. Without `--push`, when interactive it prints `ask`: ask the operator once, and if the answer is yes, run push-decision again with `--push` and run the argv it prints. When headless, do not push and say so.

## 8. Report

Report each conflict with its method, each adaptation with its reason, the gate result, the commit sha, and whether the branch was pushed.

## Stops

Every stop leaves the merge in place: do not undo anything. Name the cause and suggest `git merge --abort` to the operator, but never run `git merge --abort` yourself. The stops are:

- red at `HEAD` or red at the source (step 4)
- a production edit outside the conflicts (step 3)
- more than ten adaptations (step 4)
- a gate still red after two rounds (step 5)
- a merge that is already up to date (step 2): nothing to merge, report it and stop
- any refusal from the front door
