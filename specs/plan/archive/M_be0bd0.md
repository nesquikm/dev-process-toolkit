---
milestone: M_be0bd0
status: archived
archived_at: 2026-12-29T05:30:14Z
kickoff_branch: null
frozen_at: null
migration: none
codename: By the Book
shipped_in: v3.23.0
---

# Implementation Plan

## M_be0bd0 — House documents outrank the spec, and a departure needs a yes {#M_be0bd0}

**Goal:** A design or change that breaks a registered best-practices document is seen, and only the operator can approve it.

**Prerequisites:** v3.22.0 on main (dd5b756f). STE-977 merges after STE-973, which adds the shared operator-message check.

**Release target:** the next release, together with the other milestones of the same sweep.

**Ruling:** decided by the release orchestrator, 2026-12-28: the four FRs were approved as written after four reviews of their criteria, with a milestone of their own and four tickets (unassigned, Backlog, no label). Neither the milestone nor a ticket existed before.

**Build order:** STE-977, STE-978, STE-979, STE-980. STE-980 depends on none of the others. Three parts touch files that another milestone changes at the same time, and are built after its change is on main: the commit-hook part of STE-978 (AC-STE-978.12), the `SPEC_PATTERNS` entry of STE-979 (AC-STE-979.9) and the switch line of STE-980 (AC-STE-980.8).

**Ruling (pinned texts):** decided by the release orchestrator, 2026-12-28: a trial wording showed that STE-978 and STE-980 change texts and call lists that earlier criteria pin. Each FR lists those criteria by name under § Amendments, with old text, new text, reason and negative control. `/tdd` runs its two new commands only after the receipt call prints `best_practices: on`. In the build, all 368 test files of the trial run again with the final wording, and with them every test file that pins the probe count. The trial did not add a probe, so it says nothing about those pins.

**Migration:** none. A project without `specs/best-practices.yaml` sees no change, except that an `implement` report graded by `/deliver` without a project root can carry the note `lens: not checked, no project root`. For a project with entries, three things change:

- `/spec-write` asks about each departure from a document that applies.
- `/implement`'s report is not ok when a document applies and the lens did not run, and a commit is refused while a recorded finding is open.
- `/tdd`'s report says which documents a fork did not open.

### FRs

| FR | Title | Tracker |
|----|-------|---------|
| STE-977 | An approved departure from a best-practices document has a record that a program writes | linear:`STE-977` |
| STE-978 | In the best-practices lens a document outranks the spec | linear:`STE-978` |
| STE-979 | /spec-write asks before a design departs from a best-practices document | linear:`STE-979` |
| STE-980 | /tdd names the best-practices documents each fork must read and reports which stayed closed | linear:`STE-980` |

### Tasks

- [x] The base: `best_practices_base.ts` with the trunk-ref order and the printed base line (STE-977)
  verify: the five base cases of AC-STE-977.7 are green, and the unpushed-trunk test is red with today's `resolveTrunkSha`
- [x] Departures file and module: `ask`, `approve`, `list`, the quote rule, the receipt (STE-977)
  verify: every refusal of AC-STE-977.4 to AC-STE-977.6 has a green accepting twin
- [x] Gate probe for the departures file, registered at every probe-count-pinned site, and the first part of `docs/best-practices-reference.md` (STE-977)
  verify: the probe is silent without a manifest and red on a malformed file; the mutations of AC-STE-977.12 are red
- [x] Lens module: `files`, `record`, `verdict`, `finish` (STE-978)
  verify: the untracked-file and spec-is-no-defence tests are red before the change and green after
- [x] Comparison with the base for weakened documents and manifests, with the `confirmed` question (STE-978)
  verify: the weakened-document test is red with today's `resolveTrunkSha`; one green case per way of AC-STE-978.7
- [x] `lensRequired` in the shared renderer, from both callers, and the /deliver sentence (STE-978)
  verify: the same project state gives the same reason through both paths
- [x] The lens section of the /implement skill, with its line count unchanged (STE-978)
  verify: the pins of STE-978 § Amendments are green, and each negative control is red on the wrong text
- [x] Commit hook: refuse a recorded open finding (STE-978)
  verify: the shipped hook refuses an open finding and passes after its file is dropped
- [x] `design` verb, the /spec-write sentence and the reference steps (STE-979)
  verify: a missing result and a row that does not count are refused; the pinned line count of the skill is unchanged
- [x] One exact `SPEC_PATTERNS` path for the departures file (STE-979)
  verify: a neighbouring file in `specs/` is not exempted
- [x] The `best_practices: on` line of the receipt call, and the line for a broken manifest (STE-980)
  verify: the call's output is byte-identical without a manifest, and a broken file is named while the receipt is still written
- [x] `tdd_documents.ts prompt`, and the select step leaves the two child skills and two agents (STE-980)
  verify: the prompt-block cases of AC-STE-980.2 are green, and the pins of STE-980 § Amendments are green with their negative controls
- [x] `tdd_documents.ts report` and the two report surfaces (STE-980)
  verify: the transcript fixtures are green, and the mutations of AC-STE-980.10 are red
- [x] One live /tdd run on a scratch project with a manifest (STE-980)
  verify: the report lines are in the PR text, without private names
