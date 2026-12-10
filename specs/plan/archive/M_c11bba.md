---
milestone: M_c11bba
status: archived
archived_at: 2026-12-08T00:33:33Z
kickoff_branch: null
frozen_at: null
migration: none
codename: Clean Hands
shipped_in: v3.17.0
---

# Implementation Plan

## M_c11bba — Forks keep the tree and every fix gets reviewed {#M_c11bba}

**Goal:** A /tdd fork never mutates the shared working tree through git and never runs in the background, and every fork test run is bounded by a process-group timeout. The defect check keeps stale Python bytecode out without deleting files, and its plants must change the behaviour. /implement reviews its own review fixes, the commit subject is checked before approval, and the release writer keeps Unreleased on top and lists its FRs.

**Prerequisites:** v3.16.0 on main (f9eb6504).

**Release target:** v3.17.0, a minor: two FRs are Changed, the rest Fixed. Verify against `CHANGELOG.md` before the release.

**Operator ruling (2026-12-07):** the owner allowed the orchestrating session to bump the version and release DPT. The items come from a downstream proof-build retro (fix plan rows A15–A18, B6 and the triage of dpt#158, dpt#159, dpt#161).

**Migration:** none. No settings key and no file layout change.

### FRs

| FR | Title | Tracker |
|----|-------|---------|
| STE-923 | Fork skills name their agent with the plugin prefix, so a fork runs as the agent it names | linear:`STE-923` |
| STE-916 | A /tdd fork never mutates the shared tree through git, and never runs in the background | linear:`STE-916` |
| STE-917 | Every /tdd fork test run is bounded by a process-group timeout, and tests release what they hold | linear:`STE-917` |
| STE-918 | The defect check keeps stale Python bytecode out without deleting files | linear:`STE-918` |
| STE-919 | Defect-check plants must change the behaviour, and a guard can mask a line | linear:`STE-919` |
| STE-920 | /implement reviews its own fixes: round-1 fixes in round 2, round-2 fixes in one narrow pass | linear:`STE-920` |
| STE-921 | The commit subject is checked against the hook before approval | linear:`STE-921` |
| STE-922 | The release writer keeps Unreleased on top and lists its FRs | linear:`STE-922` |

### Tasks

- [x] The seven fork skills use the prefixed agent name, and probes #39/#50/#51/#54 plus a sweep refuse the bare form (STE-923)
  verify: `plugins/dev-process-toolkit/tests/fork-agent-prefix.test.ts` and the amended probe tests green
- [x] The fork git guard hook, its registration and the fork prompt rule (STE-916)
  verify: `plugins/dev-process-toolkit/tests/pre-fork-git-guard.test.ts` and the amended `plugins/dev-process-toolkit/tests/bundled-hooks-shape.test.ts` green
- [x] The fork test-run rule doc, cited by all eight fork files, with the teardown rule (STE-917)
  verify: `plugins/dev-process-toolkit/tests/tdd-fork-test-runs.test.ts` green, behavioural rows included
- [x] The defect check exports a cache prefix and removes no bytecode (STE-918)
  verify: the A18 rows of `plugins/dev-process-toolkit/tests/tdd-defect-check-contract.test.ts` and `plugins/dev-process-toolkit/tests/ste-897-defect-check-python-bytecode.test.ts` green
- [x] Plant validity, the masked-by-guard outcome and the value-equal copy check (STE-919)
  verify: `plugins/dev-process-toolkit/tests/tdd-plant-validity.test.ts` green
- [x] /implement's fix base, round-2 fix diff and the fix-diff pass (STE-920)
  verify: `plugins/dev-process-toolkit/tests/implement-fix-diff-review.test.ts` green
- [x] The subject draft runs through the installed commit-msg hook before approval (STE-921)
  verify: the dpt#159 rows of `plugins/dev-process-toolkit/tests/release-writer-and-subject-cap.test.ts` green
- [x] bumpChangelog below Unreleased, and the FR list in the release body (STE-922)
  verify: the dpt#161 rows of `plugins/dev-process-toolkit/tests/release-writer-and-subject-cap.test.ts` green; pinned release-message tests amended
- [x] One full suite run, then /gate-check
  verify: 0 fail; skip identities equal main's baseline by name

### PR split

0. STE-923 (fork agent prefix), alone, ahead of STE-916; STE-916 stacks on it.
1. STE-916 (fork git guard).
2. STE-917, STE-918, STE-919: they all edit the implementer's defect-check paragraph, so they ship together.
3. STE-920.
4. STE-921 and STE-922.

### Dependency graph

```
STE-923 -> STE-916   STE-917 -> STE-918 -> STE-919   STE-920   STE-921   STE-922
```

STE-917, STE-918 and STE-919 share the defect-check text of `agents/tdd-implementer.md` and `skills/tdd-implement/SKILL.md`; implement them in that order. The rest are independent.
