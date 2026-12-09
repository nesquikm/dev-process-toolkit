---
milestone: M_f406bd
status: active
kickoff_branch: null
frozen_at: null
migration: none
codename: Loose Ends
---

# Implementation Plan

## M_f406bd — The open issues close: quieter locks, safer guards, drive skills adopted {#M_f406bd}

**Goal:** A local lock commits no email address, the skip-baseline refusals never send anyone to the shared stash, and a pytest project with a plain virtual environment gets counted gate runs.

**Prerequisites:** v3.18.0 on main (75956258).

**Release target:** the next release after M_29ab3f's v3.18.0. STE-930 to STE-932 are Fixed; STE-933 is Changed, which makes the release a minor. Verify against `CHANGELOG.md` before the release.

**Operator ruling (2026-12-09):** st-68, orchestrating for the owner, approved a triage of the remaining open issues (dpt#155, #162, #163, #168, #173, #160 items 2 and 3, and D2 of #156). Defaults accepted: #155 drops the claimer field, #162 documents the WIP-commit route, #160 item 2 only reports. #156 D3 waits for an owner decision. #118 shipped as STE-693 and needs no FR. Later PRs add their FRs to this plan once dpt#181 and dpt#182 merge, because they touch the same files.

**Migration:** none. No settings key and no file layout change. A lock file that still carries an old `claimer:` line reads as before.

### FRs

| FR | Title | Tracker |
|----|-------|---------|
| STE-930 | A local lock file records no email address | linear:`STE-930` |
| STE-931 | A dirty checkout gets its skip baseline from a clean sibling worktree | linear:`STE-931` |
| STE-932 | The pytest gate runs through the project's .venv when it has no lockfile | linear:`STE-932` |
| STE-933 | /setup adopts an existing drive skill instead of scaffolding a second one | linear:`STE-933` |

### Tasks

- [ ] `claimLock` drops the claimer line, the option and its reader (STE-930)
  verify: `plugins/dev-process-toolkit/tests/m_f406bd-ste-930-lock-no-email.test.ts` green
- [ ] The capture takes `--for`, the refusals print the sibling route, and a foreign record is replaced (STE-931)
  verify: `plugins/dev-process-toolkit/tests/m_f406bd-ste-931-sibling-capture.test.ts` green
- [ ] `pytestCommandFor` finds `.venv` and `venv` interpreters (STE-932)
  verify: `plugins/dev-process-toolkit/tests/m_f406bd-ste-932-pytest-venv.test.ts` green; `tests/ste-895-pytest-lock-gate.test.ts` unmodified and green
- [ ] `proposeVerification` lists drive skills and the `dev-up` target, and /setup step 8c offers adoption (STE-933)
  verify: `plugins/dev-process-toolkit/tests/m_f406bd-ste-933-setup-adopts-drive.test.ts` green
- [ ] One full suite run per PR, then /gate-check
  verify: 0 fail; skip identities equal main's baseline by name

### PR split

1. The spec commits, STE-930 and STE-932 (dpt#185).
2. STE-931, after its route is redesigned: the review of dpt#185 found that the printed WIP-commit route cannot be followed under the toolkit's own commit hooks.
3. STE-933 (dpt#163).

### Dependency graph

```
STE-930   STE-931   STE-932   STE-933
```

All four are independent.
