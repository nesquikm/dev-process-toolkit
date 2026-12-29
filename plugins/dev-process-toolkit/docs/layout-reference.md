# Spec Layout Reference

This document is the canonical reference for spec-layout behavior across spec-touching skills. Skills include a short preamble that points here rather than inlining the full behavior, to keep individual skills under the NFR-1 362-line cap.

Spec-touching skills operate against the file-per-FR tree (`specs/frs/<Provider.filenameFor(spec)>`, `specs/plan/<M#>.md`) unconditionally.

## Provider resolution

Skills that interact with trackers or locks resolve a `Provider` implementation **once per invocation**:

- Read `task_tracking.mode` from `specs/settings.yaml` (legacy home: the CLAUDE.md `## Task Tracking` section) → if `mode: none`, use `LocalProvider`; otherwise use `TrackerProvider` wrapping the configured tracker adapter.
- Provider selection never re-resolves mid-execution.
- Skills depend on the `Provider` interface via injection — never import `LocalProvider` or `TrackerProvider` directly.

Construction example (TypeScript):

```typescript
import { LocalProvider } from "adapters/_shared/src/local_provider";
import { TrackerProvider } from "adapters/_shared/src/tracker_provider";

const provider = mode === "none"
  ? new LocalProvider({ repoRoot })
  : new TrackerProvider({ driver, currentUser });
```

## FR file access

- FR filename is governed by `Provider.filenameFor(spec)`. Tracker mode: `specs/frs/<tracker-id>.md` (e.g., `<TKR>-NN.md`). `mode: none`: `specs/frs/<short-ULID>.md` where `<short-ULID>` is `spec.id.slice(23, 29)` (matching the AC-prefix tail, e.g., `VDTAF4.md`). The full 26-char ULID is preserved in frontmatter `id:` in `mode: none` only; tracker mode has no `id:` line (the tracker ID is the canonical identity).
- Archived FRs live at `specs/frs/archive/<name>.md` with the same stem as the active file — archival never renames.
- Frontmatter shape is enforced at gate time by `/gate-check` probes #2 (`required-frontmatter`), #13 (`identity_mode_conditional`), and #27 (`frontmatter_milestone_not_archived`). The canonical emitter is `buildFRFrontmatter` in `adapters/_shared/src/fr_frontmatter.ts`.
- Each FR has these required top-level sections, in order: `## Requirement`, `## Acceptance Criteria`, `## Technical Design`, `## Testing`, `## Notes`. An FR may optionally carry a `## Summary` section — plain-language prose — placed first in the FR body, immediately after the H1 title and before `## Requirement` (see `/spec-write` § 0b for the authoring rule). An FR may optionally carry one additional `## Design References` section placed immediately after `## Acceptance Criteria` — purely additive, leaving the five required sections' order and required status unchanged (see `/spec-write` § 0b for its shape and a worked example). An FR may optionally carry a `## External References` section — informational (non-blocking) external links — placed immediately after `## Design References`, created only when such a link is first recorded (see `/spec-write` § 0b step 6b). An FR may also optionally carry a `## Token Stats` section — fenced between `<!-- token-stats:begin -->` / `<!-- token-stats:end -->` sentinel markers, machine-managed (never hand-edited), and placed after `## Notes`, always last in the FR body. These four are the only optional sections; all are purely additive. No `/gate-check` probe enforces this FR body section set or order, so an FR carrying the optional `## Summary`, `## Design References`, `## External References`, or `## Token Stats` section never trips a false-positive GATE FAILED.
- Skills **never rename** FR files after creation except during `/setup --migrate` mode transitions, which re-run `Provider.filenameFor` for the *new* mode and `git mv` each active FR to its new name in the migration commit. Archive is frozen by mode transitions.

## Plan file access

- Plan files live at `specs/plan/<M#>.md` (active or in-flight) or `specs/plan/archive/<M#>.md` (archived milestones).
- Milestone id is governed by mode. Tracker mode with Jira derives `M_<epic-key>` from the milestone Epic; Linear is tracker-first too (STE-541) — it creates the project milestone and derives `M_<id>` from the identifier the tracker allocates, and no longer consults the sequential `M<N>` scan. In `mode: none` there is no tracker key to claim from, so the identity is minted locally — since STE-537 `/setup` step 8 mints it when it writes the bootstrap plan and `/spec-write` ADOPTS that recorded value, minting only when there is nothing to adopt; either way `Provider.mintId()` returns the full `fr_<26-char ULID>`, and `milestoneIdFromUlid` derives the plan id `M_<short-ULID>` from `ulid.slice(23, 29)` (the same tail offsets the FR filename and AC prefix use). The minted value is preserved verbatim in plan frontmatter `id:` in `mode: none` only; tracker mode has no `id:` line. Existing sequential `M<N>` plans in a tracker-less project keep resolving, archiving and shipping unchanged alongside minted ones — coexistence, no migration.
- Frontmatter shape is enforced at gate time by `/gate-check` probes #16 (`archive-plan-status`), #27 (`frontmatter-milestone-not-archived`), and #73 (`plan_identity_mode_conditional`, the mode-conditional `id:` invariant); the read-side parser is `parseFrontmatter` in `adapters/_shared/src/frontmatter.ts`.
- Once `status: active`, content is immutable; any write fails with: *"Plan for <M#> is frozen. Create a `plan/<M#>-replan-<N>` branch to revise."*.

## Design-reference storage

Design-reference images (mockups, screenshots, design-system artifacts) live under `specs/design/`, split into two subtrees:

- `specs/design/system/` — durable design-system artifacts (color tokens, type scales, component sheets) referenced by many FRs over time. Not keyed to any single FR.
- `specs/design/frs/<id>/` — per-feature mockups, one folder per FR keyed by the FR's `Provider.filenameFor(spec)` stem (the tracker ID in tracker mode, or the short-ULID tail in `mode: none`). All images for one FR live in that FR's folder.

**Never-archived rule:** `specs/design/` paths are immutable with respect to archival. No skill performs `git mv` on any `specs/design/` path, and no skill applies `rewriteArchiveLinks` rewrites to references that point under `specs/design/`. When an FR is archived (`specs/frs/<id>.md` → `specs/frs/archive/<id>.md`), its `specs/design/frs/<id>/` folder stays put — design references are never archived. Repo-root-relative image paths therefore remain valid across an FR's whole lifetime.

## The `.dpt/` tree

Toolkit-owned state lives in one folder at the project root. Every path under it is composed by `adapters/_shared/src/dpt_paths.ts` (`dptRoot`, `locksDir`, `ledgerPath`, `scratchRoot`, `scratchDir`, `skipBaselinePath`, `checkoutIdPath`, `advisoryNotesPath`, `smokeRunLedgerPath`, `receiptsRoot`, `receiptsDir`, `departuresLockPath`, `lensRecordPath`, `designRecordPath`, `toolCallLedgerPath`, `toolCallTimelinePath`, `runStartLedgerPath`, `gateStepLogsDir`, `retroReportsDir`, `docReviewPagesDir`, `videoRoot`, `videoConfigPath`, `videoStylePath`, `videoScenariosDir`, `videoWorkRoot`, `videoWorkDir`, `videoFootageDir`, `dptEnvPath`) — no other module composes a `.dpt` literal.

```
.dpt/
├── .gitignore          ← tracked — ships the rules itself ("ledger/" + "scratch/" + "skip-baseline.json" + ".env" + "video/work/")
├── locks/<id>          ← TRACKED — cross-branch coordination signal
├── ledger/…jsonl       ← ignored — token-ledger capture
├── scratch/<ulid>/     ← ignored — spec/deps research results
├── ledger/checkout-id  ← ignored — this checkout's identity (STE-527)
├── ledger/advisory-notes.md ← ignored — every run's FULL advisory-note list (STE-533)
├── ledger/smoke-run-<run>.jsonl ← ignored — one smoke run's spawn ledger, a row per recorded session (STE-594)
├── ledger/receipts/<session>/ ← ignored — one session's shared-container tracker decisions, a JSON receipt per decision (STE-602)
├── ledger/best-practices-departures.lock ← ignored — there only while `approve` or `assign` writes the departures file
├── ledger/best-practices-lens/<sha256 of the branch>.json ← ignored — the best-practices review of one branch: its findings, verdicts and last finished state
├── ledger/best-practices-design/<FR id>.json ← ignored — the design check of one FR: a result per document that applies
└── skip-baseline.json  ← ignored — per-trunk-commit skip baseline (STE-527)
```

The tracked-vs-ignored split is governed by `.dpt/.gitignore`, a toolkit-owned file `/setup` writes on every run (idempotent by byte-compare; a drifted baseline is restored). It carries exactly five relative rules — `ledger/`, `scratch/`, `skip-baseline.json`, `.env` and `video/work/` — so `.dpt/ledger/token-ledger.jsonl`, `.dpt/scratch/<ulid>/`, `.dpt/skip-baseline.json`, `.dpt/.env` and `.dpt/video/work/<slug>/` are **ignored** while `.dpt/locks/<id>` and `.dpt/video/config.yaml`, `style.yaml` and `scenarios/` stay **tracked**. Locks are tracked because they are a cross-branch coordination signal: a lock git cannot see cannot coordinate anything. The rules are relative rather than rooted, so the file is position-independent — it resolves against its own directory and behaves identically when `.dpt/` sits in a subdirectory instead of the repo root. The consumer's root `.gitignore` needs no toolkit entry at all, and this repo's own root `.gitignore` deliberately carries no `.dpt` line.

**The polarity is tracked-by-default, deliberately.** The inverse — blanket-ignore `.dpt/` and re-include locks via `!.dpt/locks/` — silently unversions every lock, because git never descends into an excluded directory to read the negation. The failure modes are asymmetric: a forgotten rule under this polarity leaks scratch into a commit (loud, visible, harmless); a forgotten rule under the negate form stops tracking a coordination signal (silent, invisible, correctness-breaking).

**Accepted hole.** A consumer whose **root** `.gitignore` carries a blanket `.dpt/` rule defeats the nested file entirely: git never descends into an excluded directory, so `.dpt/.gitignore` is never read, and the locks — along with the ignore file itself — resolve as ignored. No nested-file design can defeat a root exclusion, and `/setup` deliberately does not detect or warn on the conflict. This is a documented, **accepted** risk rather than a defended one; a future FR can add the detection if it bites in practice.

## Verification

Projects may opt in to a post-gate verification pass by declaring an optional `verification` key in `specs/settings.yaml` (legacy home: a `## Verification` section in CLAUDE.md). The section's top-level key set is **closed** at exactly four keys — `{verify_skill, verify_mode, run_cmd, e2e_cmd}`; any other key inside the section is a config error surfaced to the operator, never silently ignored.

- `verify_skill` — the slug of a project-local skill (a `.claude/skills/<name>` directory name) or the literal `visual-check` (the toolkit's built-in web-UI verification skill).
- `verify_mode` — one of `advisory | blocking | manual`. A written value always wins; when the section or the key is absent the default is resolved from `run_cmd` — `blocking` when `run_cmd` declares a command that is neither empty nor the literal `none`, `advisory` otherwise. `advisory` reports the check outcome without blocking; `blocking` gates commit approval on a passing check (or an explicit operator override); `manual` never auto-runs — the operator gets a one-line reminder naming the skill instead.
- `run_cmd` — declares how the project is run (e.g. `bun run dev`). The literal `run_cmd: none` is an answer — "this project cannot be run" — and is distinct from an absent key, which is no answer at all; an absent key parses to `null`.
- `e2e_cmd` — declares how the project's end-to-end suite is invoked (e.g. `bun run test:e2e`), under the same convention: `e2e_cmd: none` answers "there is no e2e suite", while an absent key answers nothing and parses to `null`.

A section that declares only `verify_skill` and `verify_mode` keeps exactly its previous behaviour: the newer keys are absent, so they parse to `null`, and no re-authoring is required.

The read-side parser is `readVerificationConfig` in `adapters/_shared/src/verification_config.ts`. It follows the same Schema-L conventions as `## Docs`: the section terminates at the next heading line, flat `key: value` pairs only. An out-of-set key or an out-of-set `verify_mode` value throws `MalformedVerificationConfigError` carrying the offending key and value.

## Token Stats

Per-skill token-usage stats (M92) are opt-in and default-off, gated by an **always-emitted** `## Token Stats` section in CLAUDE.md. On a legacy tree `/setup` writes the section unconditionally (a settings-file tree takes `tracking.token_stats` through `writeProjectSettings`) — like `## Docs`, it is present even when the feature is off — so the bundled token-stats hook and the read-side parser always have something to read. The section's top-level key set is **closed** — exactly `{enabled}`; any other key inside the section is a config error, never silently ignored.

- `enabled` — one of `true | false`, lowercase literal (no quoting, no `yes`/`no`). Defaults to `false`. When `false`, the bundled hook reads the flag and no-ops (fail-off), and no capture or render happens.

The read-side parser is `readTokenStatsConfig` in `adapters/_shared/src/token_stats_config.ts`, which follows the same Schema-L conventions as `## Docs` and `## Verification`: the section terminates at the next heading line, flat `key: value` pairs only. **Absent section ⇒ OFF** — existing projects (whose settings file or legacy CLAUDE.md predates this section) stay off until they re-run `/setup`, which splices the section in. This makes off the safe default in both the absent-section (fail-off) and malformed-config (fail-open) cases.

## Skill-specific behavior

### `/spec-write`
- Create new FR. In `mode: none`: call `Provider.mintId()` → write `specs/frs/<Provider.filenameFor(spec)>` with the full ULID in frontmatter `id:`, filename = short-ULID tail. In tracker mode: skip the `mintId()` call and omit `id:` from frontmatter; filename = tracker ID (`<tracker-id>.md`). The tracker ID is the canonical identity.
- Call `Provider.sync(spec)` on save.
- Never write to `specs/requirements.md`.

### `/implement`
- Entry: `Provider.claimLock(id, currentBranch)` before any code is written.
  - `claimed` → proceed.
  - `already-ours` → proceed (session resume).
  - `taken-elsewhere` → STOP with message naming the holding branch.
- Phase 4 (completion): per FR, `git mv specs/frs/<name> specs/frs/archive/<name>` where `<name>` is `Provider.filenameFor(spec)` + flip frontmatter `status: active` → `status: archived` + set `archived_at: <ISO>`, in one atomic commit. Then `Provider.releaseLock(id)`.
- ACs read from the FR file's `## Acceptance Criteria` section, not `specs/requirements.md`.

### `/spec-archive`
- Shared code path with `/implement` Phase 4: `git mv` + frontmatter flip.
- Argument can be a ULID (direct) or `M<N>` (milestone-group; archives all FRs where `milestone == M<N>`). The milestone-group case produces N moves in one commit.
- `--parked` additionally writes `ship_state: parked` into the plan's frontmatter during the flip (the opt-out the `plan_ship_coherence` gate probe reads); see `skills/spec-archive/SKILL.md` for the flag + exit hints. A plan already archived unshipped is parked by adding `ship_state: parked` to its frontmatter by hand, the one write to an archived plan sanctioned after the move.

### `/ship-milestone`
- `--partial` additionally writes `ship_partial: true` beside `shipped_in:` in the plan's frontmatter during the release stamp (the downgrade the `plan_ship_coherence` gate probe reads for a sibling holding no plan); see `skills/ship-milestone/SKILL.md` for the flag + the sibling refusal.

### `/gate-check`
- Conformance probes:
  1. **Filename ↔ `Provider.filenameFor(spec)`** for every `specs/frs/**/*.md` (strict — every base name must equal `Provider.filenameFor(spec)`).
  2. **Required frontmatter fields** present for every FR file — the mode-invariant Schema Q keys `title`, `milestone`, `status`, `archived_at`, `created_at`. BOTH `id:` and `tracker:` are **mode-conditional mirrors**: `id` is required in `mode: none` and absent in tracker mode (where the tracker ID is the canonical identity), and `tracker` is required in tracker mode and absent in `mode: none`. Mode-conditional enforcement lives in probe #13 `identity_mode_conditional`; see `skills/gate-check/SKILL.md:26` for the full contract. Missing a mode-invariant field = fail. The plan-side twin of the same bimodal rule — a minted `M_<short-ULID>` plan carries `id:` in `mode: none`, no plan carries it in tracker mode — is a separate module enforced by probe #73 `plan_identity_mode_conditional`.
  3. **Stale lock scan** — list `.dpt/locks/<ulid>` entries whose branch is merged or deleted. Offer `--cleanup-stale-locks` action that deletes them in one commit.
  4. **Plan post-freeze edit scan** — for each `specs/plan/<M#>.md` with `status: active` + non-null `frozen_at`, list commits to that path whose authored date is after `frozen_at`. No auto-revert (warning semantics).

### `/spec-review`
- Read FRs from `specs/frs/` (glob active, optionally archive/).
- Traceability cross-references resolve against FR files' `## Notes` or inline links.
- Cross-references resolve against the FR file's `## Notes` or inline links. The only file-rewrite the toolkit ships is `specs/frs/<id>.md` → `specs/frs/archive/<id>.md` on archival (see `adapters/_shared/src/spec_archive/rewrite_links.ts`).

### `/setup --migrate`

Tracker-mode switching. See `skills/setup/SKILL.md` § 0b for the full flow: current-mode detection via Schema L probe, target-mode prompt, and atomicity guarantee (CLAUDE.md `mode:` line rewritten only on success).

### Skills that remain layout-agnostic (read-only or no spec reads)

`/brainstorm`, `/tdd`, `/simplify`, `/debug`, `/pr`, `/visual-check` do not read spec files in ways that depend on the layout. Their regression is verified at gate time by `bun test` and `/gate-check`.

## One-ticket-one-branch enforcement

| Mode | Strict? | Mechanism |
|------|---------|-----------|
| Tracker | Strict | `TrackerProvider.getMetadata(id)`: if `status=in_progress` AND `assignee != currentUser` → refuse |
| Tracker-less | Best-effort | `git fetch --all` (skippable via `DPT_SKIP_FETCH=1`) + `git ls-tree -r <remote-branch> -- .dpt/locks/<ulid>` walked over every remote tip → refuse if present on another branch |

The tracker-less scan walks each remote tip with `ls-tree` because git has no command that asks which branches contain a given *path* — `--contains` takes a commit, not a path. `LocalProvider.findRemoteBranchWithLock` in `adapters/_shared/src/local_provider.ts` is the implementation.

Tracker-less races (two devs committing locks on separate branches without fetching first) are detectable at merge-time — the colliding `.dpt/locks/` paths conflict — but not preventable. This is documented as a deliberate trade-off.

## A bug found after ship, before merge

Once a milestone ships, its FRs and plan are archived, but the branch may not have merged yet. A bug found in that window gets its own milestone: run `/spec-write --bug` on the same branch to open a new milestone, implement it, and ship it as the next patch release.

Archived FRs and plans stay frozen, apart from the hand-added `ship_state: parked` that parks an already-archived unshipped plan. Do not reopen them, and do not write a new FR into `specs/frs/archive/` — writing there skips every check on active FRs, so the fix would ship with no gate looking at it.

## Test fixtures

- `tests/fixtures/projects/mode-none-*` — fixture spec trees consumed by the live Schema L probe via `tests/scripts/verify-regression.test.ts`. The pre-M18 v2-minimal fixture and Schema M script-mode probe were removed in M39.
