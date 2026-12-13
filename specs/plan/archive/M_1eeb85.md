---
milestone: M_1eeb85
status: archived
archived_at: 2026-12-13T18:26:58Z
kickoff_branch: null
frozen_at: null
migration: none
codename: Own Door
shipped_in: v3.21.0
---

# Implementation Plan

## M_1eeb85 — Test changes that cannot be red-before commit through their own door {#M_1eeb85}

**Goal:** Each of the three honest kinds of test change that can never be red before the change (wiring-only edits, retired tests, test-only strengthening proved by a mutation) commits through its own recorded door, never a blanket bypass, a false red claim or `--no-verify`.

**Prerequisites:** v3.20.0 on main (824f47b4).

**Release target:** v3.21.0 (minor: three Added, plus Changed lines). Verify against `CHANGELOG.md` before the release.

**Ruling (2026-12-13):** st-68 approved the design (`/tmp/claude-work/dpt-hook/design.md`, not shipped) and the three FR drafts as written, with these answers: the full process (milestone, three tickets, /implement with /tdd, /ship-milestone v3.21.0); a visible `Reminder:` on every pass through a new door; red-before no longer covering a staged deletion ships in this minor, with a CHANGELOG line saying why. Additions: the docs say plainly that the lines are recorded claims resting on self-discipline and what git does and does not check for each; the mutation door refuses a mutated file with any unstaged change. STE-748 (a no-behaviour test edit) stays out: related, not closed. The milestone create was answered in the worker's tab by st-68, not by the operator. The three tickets were checked for duplicates by a title search instead of the idempotency front door's full project listing; st-68 accepted that, since this repository declares no `repo_tag`, so the create decision is not gated. After an independent review returned CHANGES on the first release attempt (b8a8b8f7, never pushed), st-68 ruled: drop the local archive and release commits, add STE-946 for the review's door findings, amend STE-942's Technical Design, and re-ship from a gate run on the uncommitted release tree. After a second review returned CHANGES on the re-ship (d52f1036, never pushed), st-68 ruled: drop the archive and release commits again, add STE-948 (a test renamed away from the test names is graded as the deletion of its old path; a no-patterns stack keeps renames in its test tree; the mutation door's doc clause), and re-ship from a gate run on the committed release head.

**Migration:** none. New claim markers only; the hook's existing doors are unchanged except that red-before no longer covers a staged deletion.

### FRs

| FR | Title | Tracker |
|----|-------|---------|
| STE-942 | A wiring-only test edit commits on a recorded wiring claim | linear:`STE-942` |
| STE-943 | A retired test commits on a recorded retirement claim | linear:`STE-943` |
| STE-944 | A test that strengthens unchanged code commits on a recorded mutation claim | linear:`STE-944` |
| STE-946 | The test-change doors grade only tests and read renames as git staged them | linear:`STE-946` |
| STE-948 | A test renamed away from the test names is graded as a deletion | linear:`STE-948` |

### Tasks

- [x] A shared door module parses the three markers (whole tokens, repo scope) and grades paths against injected git facts; one gatherer reads the facts (STE-942)
  verify: the module's unit tests green
- [x] The /tdd hook grades each path as a union of doors, prints the door `Reminder:`, refuses named misses, and names every door in its refusal (STE-942)
  verify: `plugins/dev-process-toolkit/tests/m_1eeb85-ste-942-wiring-door.test.ts` green; existing hook suites green, edited only where AC-STE-942.9 (amended) allows
- [x] The merge door counts a path covered by a new door as covered (STE-942)
  verify: the same suite's merge case green; `tests/m_958969-ste-934-merge-door.test.ts` green, its refusal pins amended under AC-STE-942.9
- [x] `docs/hooks-reference.md` and `docs/honored-contracts.md` document the doors, their git checks and the self-discipline threat model (STE-942)
  verify: the same suite's docs case green
- [x] The retired door, and red-before no longer covering a staged deletion (STE-943)
  verify: `plugins/dev-process-toolkit/tests/m_1eeb85-ste-943-retired-door.test.ts` green
- [x] The mutation door, with the index and working-tree checks on each mutated file (STE-944)
  verify: `plugins/dev-process-toolkit/tests/m_1eeb85-ste-944-mutation-door.test.ts` green
- [x] The doors grade only tests, read renames as staged, refuse cyclic or non-code for= and flagged mutated= files; docs name every door (STE-946)
  verify: `plugins/dev-process-toolkit/tests/m_1eeb85-ste-946-review-fixes.test.ts` green
- [x] A test renamed away from the test names is graded as the deletion of its old path; a no-patterns stack keeps renames in its test tree (STE-948)
  verify: `plugins/dev-process-toolkit/tests/m_1eeb85-ste-948-renamed-away.test.ts` green
