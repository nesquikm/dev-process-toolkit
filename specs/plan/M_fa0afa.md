---
milestone: M_fa0afa
status: active
archived_at: null
kickoff_branch: null
frozen_at: null
migration: none
codename: Proven Ground
---

# Implementation Plan

## M_fa0afa — Hooks trust only a folder the command is sure to reach {#M_fa0afa}

**Goal:** A commit or PR command whose folder was set in a part that may never run is refused, with the plain form to use instead.

**Prerequisites:** the release that ships M_24ce48 is on main.

**Release target:** the release after the one that ships M_24ce48. Verify against `CHANGELOG.md` before the release.

**Ruling (2026-12-29):** decided by the release orchestrator. STE-976 moved here from M_24ce48. A trial of the reader change came to about 200 lines in a parser that several hooks share. The trial was a measurement, not the build.

**Open question:** does `cd X |& cat; git commit` have to be refused like `cd X | cat`? Today's reader treats `|&` as a subshell and keeps the commit in the session's folder. Check real bash and zsh before the build. The leaning is to refuse it.

**Migration:** none; no setting and no file changes. One behaviour changes for consumers:

- A commit or PR command whose folder was set in a part that may not run is refused, with the plain form to use instead (STE-976). Two honest forms are refused too; AC-STE-976.8 pins them.

### FRs

| FR | Title | Tracker |
|----|-------|---------|
| STE-976 | A folder set in a part that may not run is not trusted | linear:`STE-976` |

### Tasks

- [ ] The shell reader marks a folder or variable set in a part that may not be reached (STE-976)
  verify: the reader rows green; no old field changes over the existing reader corpus
- [ ] The three hooks refuse a marked command and show the plain form, and `docs/hooks-reference.md` lists the refused and the placed forms (STE-976)
  verify: the two-checkout cases green, and red before the fix; the placed forms unchanged
- [ ] Recount the refusals over recent real commit commands with the finished reader (STE-976)
  verify: the two numbers are reported before the merge
