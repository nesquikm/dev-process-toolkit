---
milestone: M_ef060c
status: archived
archived_at: 2026-12-02T10:39:03Z
kickoff_branch: null
frozen_at: null
migration: none
codename: Read Like Bash
shipped_in: v3.16.0
---

# Implementation Plan

## M_ef060c — Gates that read what bash runs {#M_ef060c}

**Goal:** The shared shell reader follows bash's heredoc, delimiter-quoting and comment rules, so the commit gate, the PR gate and the outcome hold see a run that bash really runs, and stop counting text that bash never runs. Receipt-call explanations follow the same reading, and a cd into the plugin-root variable is named for its variable. The deps and best-practices skills join the commit-producing list. A milestone cannot ship while its traceability rows miss a file that its own fix commits touched.

**Prerequisites:** v3.15.0 on main (bce8fc80).

**Release target:** v3.16.0, a minor: STE-906 is Added, the rest are Fixed. Verify against `CHANGELOG.md` before the release.

**Operator ruling (2026-12-02):** "lets fix all findings/follow-ups -- drive them to release too". It covers the four v3.15.0 follow-ups and the High finding their triage measured (STE-910). It is also the recorded ruling for STE-906's admitted region in the ship-milestone SKILL freeze, as the STE-887 ruling was.

**Evidence:** every item re-derived on main at bce8fc80 and checked by two independent skeptics per item (/tmp triage, not committed).

**Migration:** none. No settings key and no file layout change.

### FRs

| FR | Title | Tracker |
|----|-------|---------|
| STE-910 | The commit and PR gates see runs hidden in heredocs and after comments | linear:`STE-910` |
| STE-908 | A receipt call run through a heredoc or after a comment is explained as a run | linear:`STE-908` |
| STE-909 | A receipt call after a cd into the plugin-root variable names the variable | linear:`STE-909` |
| STE-907 | The deps and best-practices skills join the commit-producing list | linear:`STE-907` |
| STE-906 | Ship time checks that a milestone's traceability rows name every file its fixes touched | linear:`STE-906` |

### Tasks

- [x] The shared reader learns bash's heredoc, delimiter-quoting and comment rules (STE-910)
  verify: per-shape verdict rows fail on main; quoted and non-shell heredocs stay data; the verdict differential table with bash ground truth; the hook row
- [x] The near miss follows the new reading (STE-908)
  verify: the accepted-null rows now explained; the speed pin and the AC-STE-902.7 pins green
- [x] The cd into the plugin-root variable is named (STE-909)
  verify: the row table; verdicts unchanged; the docstrings amended
- [x] deps and best-practices on the commit-producing list (STE-907)
  verify: the completeness test over skills; the vacuity census; prose twins
- [x] Ship-time traceability coverage, its merge writer and refusal #5 (STE-906)
  verify: the history rows with --rev; the freeze admission; ship SKILL at most 358 lines
- [x] One full suite run, then /gate-check
  verify: 0 fail; skip identities equal main's baseline by name

### Dependency graph

```
STE-910 -> STE-908 -> STE-909   STE-907   STE-906
```

STE-910, STE-908 and STE-909 all change the shared reader or `gateReceiptNearMiss`; implement them in that order. STE-907 and STE-906 are independent.

<!-- token-stats:begin -->

## Token Stats

| scope | model | input | output | cache-read | cache-creation |
| --- | --- | ---: | ---: | ---: | ---: |
| STE-910 | claude-opus-5-5 | 350 | 135588 | 21891717 | 1976388 |
| STE-908 | claude-opus-5-5 | 102 | 30203 | 8139804 | 593277 |
| STE-909 | claude-opus-5-5 | 124 | 30435 | 11196182 | 1278809 |
| STE-907 | claude-opus-5-5 | 162 | 33715 | 12632651 | 941684 |
| STE-906 | claude-opus-5-5 | 176 | 26941 | 25281146 | 480848 |
| dev-process-toolkit:implement | claude-opus-5-5 | 100 | 17111 | 6282748 | 281021 |
| dev-process-toolkit:tdd | claude-opus-5-5 | 136 | 44548 | 12980529 | 413522 |
| dev-process-toolkit:tdd-implement | claude-opus-5-5 | 1798 | 576474 | 53219523 | 7551082 |
| dev-process-toolkit:tdd-refactor | claude-opus-5-5 | 412 | 134690 | 12095582 | 1698568 |
| dev-process-toolkit:tdd-spec-review | claude-opus-5-5 | 354 | 129180 | 10981930 | 2123310 |
| dev-process-toolkit:tdd-write-test | claude-opus-5-5 | 700 | 422798 | 28289843 | 2994003 |
| (main-loop) | claude-opus-5-5 | 3194 | 850569 | 361193313 | 3124151 |
| total |  | 7608 | 2432252 | 564184968 | 23456663 |

<!-- token-stats:end -->
