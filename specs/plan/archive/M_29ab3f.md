---
milestone: M_29ab3f
status: archived
archived_at: 2026-12-09T14:21:40Z
kickoff_branch: null
frozen_at: null
migration: none
codename: Second Wind
shipped_in: v3.18.0
---

# Implementation Plan

## M_29ab3f — A new app's first gates pass and driven runs keep going {#M_29ab3f}

**Goal:** A fresh project passes its first gate, a milestone close commits on a green gate, a gate receipt counts whatever command it was chained in, /tdd fork test runs cannot leave orphans, /setup takes "no docs" at once, and a driven stage says what it continues with.

**Prerequisites:** v3.17.0 on main (1d074aae).

**Release target:** v3.18.0, a minor: STE-927 adds a shipped wrapper and a new guard refusal. All six FRs are Fixed. Verify against `CHANGELOG.md` before the release.

**Operator ruling (2026-12-07, again 2026-12-09):** the owner allowed the orchestrating session to bump the version and release DPT ("drive fixes to release"). The items come from a second test app: dpt#175 to dpt#179, and the latest comments on dpt#165 and dpt#156. dpt#156's "satisfied on entry" path is left out by ruling, as a decision for the owner.

**Migration:** none. No settings key and no file layout change.

### FRs

| FR | Title | Tracker |
|----|-------|---------|
| STE-924 | Probe #23 does not read links inside HTML comments | linear:`STE-924` |
| STE-925 | The archive commit passes probe #63 while its plan awaits release on the same branch | linear:`STE-925` |
| STE-926 | A gate receipt counts by the receipt it wrote, whatever the command around it | linear:`STE-926` |
| STE-927 | TDD fork test runs go through a shipped bounded wrapper, and the fork guard refuses a bare run | linear:`STE-927` |
| STE-928 | /setup accepts no docs on the first answer | linear:`STE-928` |
| STE-929 | A driven stage ends by naming the step it continues with | linear:`STE-929` |

### Tasks

- [x] Probe #23 blanks HTML comments; the template example names no path (STE-924)
  verify: `plugins/dev-process-toolkit/tests/m_29ab3f-ste-924-traceability-comments.test.ts` green
- [x] Probe #63's gate entry notes a plan archived on this branch (STE-925)
  verify: `plugins/dev-process-toolkit/tests/m_29ab3f-ste-925-archive-window-gate.test.ts` green; STE-574, STE-690 and STE-847 suites unmodified and green
- [x] The receipt call is read at any position, and evidence is the receipt file (STE-926)
  verify: `plugins/dev-process-toolkit/tests/m_29ab3f-ste-926-receipt-by-effect.test.ts` green; amended receipt-form pins green
- [x] The bounded-run wrapper and the fork guard's test-runner leg (STE-927)
  verify: `plugins/dev-process-toolkit/tests/m_29ab3f-ste-927-bounded-run.test.ts` and `plugins/dev-process-toolkit/tests/tdd-fork-test-runs.test.ts` green
- [x] /setup step 7d drops the both-false refusal (STE-928)
  verify: `plugins/dev-process-toolkit/tests/m_29ab3f-ste-928-setup-docs-all-false.test.ts` green
- [x] The driven continuation line and the marker-inheritance rule (STE-929)
  verify: `plugins/dev-process-toolkit/tests/m_29ab3f-ste-929-driven-continuation.test.ts` green
- [x] One full suite run per PR, then /gate-check
  verify: 0 fail; skip identities equal main's baseline by name

### PR split

1. The spec commit, STE-924 and STE-925 (gate probes).
2. STE-926 and STE-927 (hooks).
3. STE-928 and STE-929 (skill prose and the driven renderer).

### Dependency graph

```
STE-924   STE-925   STE-926   STE-927   STE-928   STE-929
```

All six are independent. PRs 2 and 3 branch from PR 1's spec commit, so each carries the FR files.
