# Dev Process Toolkit

A Claude Code plugin that adds **Spec-Driven Development (SDD)** and **TDD** workflows to any project. Includes 22 commands, 8 agents, spec templates, and documentation.

<p align="center">
  <img src="assets/dev-process-toolkit.jpg" alt="Dev Process Toolkit - spec-driven development and TDD workflows" width="600">
</p>

## Features

- **Spec-Driven Development (SDD)** — requirements, technical, testing, and plan files as the source of truth
- **End-to-end delivery pipeline** — `/deliver` takes a feature request from idea to merged milestones: it runs `/brainstorm` and `/spec-write` with you, then drives each milestone's `/implement` → `/ship-milestone` → `/pr` chain in a fresh visible worker, relaying every approval gate back to you
- **Multi-agent TDD orchestrator** — `/tdd` runs RED → GREEN → REFACTOR → AUDIT via four forked subagents (`tdd-test-writer`, `tdd-implementer`, `tdd-refactorer`, `tdd-spec-reviewer`) with context isolation, a strict `tdd-result` YAML hand-off, and bounded retries; `/implement` invokes it inline per FR
- **Bounded three-stage self-review** — Stage A spec compliance → Stage B two-pass `code-reviewer` agent (Pass 1 spec compliance, Pass 2 code quality, fail-fast) → Stage C hardening, capped before human escalation
- **Deterministic quality gates** — 92 numbered `/gate-check` probes (typecheck + lint + test + spec/plan/frontmatter/branch hygiene) override LLM judgment
- **Universal pre-commit branch gate** — every commit-producing skill calls `requireCommittableBranch`; the trunk-OK list defaults to `ci` only, so `chore`/`docs`/`feat` cannot land on `main` accidentally; a project can widen it on purpose with the opt-in `branching.trunk_ok_types` setting
- **Non-technical drafting (`--no-tech`)** — `/brainstorm` and `/spec-write` skip the technical-design + testing interviews; FR ships with `needs_technical_review: true` and `/implement` refuses until a reviewer fills it in
- **Topic-aware spec retrieval** — `spec-researcher` Read-only Haiku subagent (invoked by `/brainstorm` and `/spec-write` via the `spec-research` fork) returns related FRs from active + archived specs as a fixed-shape ≤ 25-line block, no parent-context pollution
- **Dependency docs catalog** — `/deps` manages a git-tracked `specs/deps.yaml` manifest of sibling packages (add/edit/delete/list/sync); a `deps-researcher` Read-only Haiku subagent (invoked by `/brainstorm` and `/spec-write` via the `deps-research` fork) folds each sibling's `docs/` tree into design context as a fixed-shape ≤ 25-line block, so consumer projects with several private packages stop rediscovering APIs
- **House best-practices catalog** — `/best-practices` manages a git-tracked `specs/best-practices.yaml` manifest of house best-practices docs (add/edit/delete/list) with scope globs and topics, so planning and implementation retrieve the conventions a project has already written down instead of re-deriving them
- **Privacy-first incident reports** — `/report-issue` bundles repo state + dev narrative, scrubs secrets via 7 patterns (Anthropic / OpenAI / GitHub PAT / AWS / JWT / generic / AWS-secret), previews before publish, then posts a secret GitHub gist; the URL round-trips into `/brainstorm <gist-url>` for self-debug
- **Diátaxis docs generation** — `/docs` stages fragments per FR (`--quick`), merges with human approval (`--commit`), or regenerates the canonical tree (`--full`)
- **Task tracker sync** — Linear, Jira, or `none`; auto-claim on FR start, auto-release on archive; adapter-agnostic `Provider` interface
- **Conventional Commits v1.0.0** — local `commit-msg` hook (POSIX shell by default or opt-in `commitlint`)
- **Atomic release commits** — `/ship-milestone` enforces the multi-file Release Checklist + folds staged doc fragments into the canonical tree in one commit
- **Spec lifecycle management** — ULID-keyed FRs, `/spec-archive` for manual archival by ULID / tracker ID / `M<N>`, post-archive drift checks
- **Browser-based UI verification** — `/visual-check` drives a rubber-duck MCP with Chrome browser tools (`chrome-devtools-mcp` is an optional extra for direct Chrome access), and falls back to a manual checklist when the duck is unconfigured
- **Project-authored verification skills** — declare a `verify_skill` in a `## Verification` block and `/implement`'s Phase 4b″ runs your project's own "does it actually run / look right?" check after the gate passes; `/setup` and `/implement` scaffold a stack-aware stub, or fall back to `/visual-check` (see [`plugins/dev-process-toolkit/docs/verification-skills.md`](./plugins/dev-process-toolkit/docs/verification-skills.md))
- **Stack-adaptive setup** — auto-detects TypeScript, Flutter, Python, Kotlin; generates `CLAUDE.md`, settings, and the `commit-msg` hook

## Install as Plugin

```
/plugin marketplace add nesquikm/dev-process-toolkit
```

```
/plugin install dev-process-toolkit@dev-process-toolkit
```

Then run the setup command in your project:

```
/dev-process-toolkit:setup
```

This detects your stack, generates a CLAUDE.md, configures settings, and optionally creates spec files — all adapted to your project.

## Prerequisites

**[bun](https://bun.sh) must be installed.** The toolkit's `adapters/_shared` TypeScript helpers and tracker adapters — invoked by skills via `bun run` — execute on bun, **regardless of your own project's stack**. This is a requirement of the toolkit's own machinery, not of your code: a Flutter project still gates via `fvm flutter`, a Python project via its own toolchain. You do not rewrite your project in TypeScript or adopt bun for your own gates.

Install bun and verify:

```
curl -fsSL https://bun.sh/install | bash
bun --version
```

## Workflow

The diagram below maps the 15 skills that sit inside the four-phase lifecycle. Read left-to-right for the phase path, or jump to whichever phase matches what you're doing now. Seven of the 22 user-invocable skills are deliberately not on it. `/deliver` is the pipeline that wraps all four phases. `/deps` and `/best-practices` are the two manifest-management surfaces that feed Plan and Build. `/video` turns a shipped feature into an explainer video. `/retro` grades a finished run against the retro rules. `/doc-review` turns an FR or another long document into a browser review page. `/merge` brings another branch into the feature branch before `/pr`. All seven have rows in the [Commands](#commands) table.

```mermaid
flowchart LR
    classDef spine fill:#e1f5e1,stroke:#2e7d32,stroke-width:3px,color:#000
    classDef secondary fill:#f5f5f5,stroke:#999,stroke-width:1px,color:#555
    subgraph Setup
        direction TB
        setup(["/setup"]):::spine
    end
    subgraph Plan
        direction TB
        brainstorm(["/brainstorm"]):::spine
        spec_write(["/spec-write"]):::spine
        brainstorm ~~~ spec_write
    end
    subgraph Build
        direction TB
        implement(["/implement"]):::spine
        tdd["/tdd"]:::secondary
        gate_check["/gate-check"]:::secondary
        debug["/debug"]:::secondary
        visual_check["/visual-check"]:::secondary
        simplify["/simplify"]:::secondary
        spec_review["/spec-review"]:::secondary
        report_issue["/report-issue"]:::secondary
        implement ~~~ tdd
        tdd ~~~ gate_check
        gate_check ~~~ debug
        debug ~~~ visual_check
        visual_check ~~~ simplify
        simplify ~~~ spec_review
        spec_review ~~~ report_issue
    end
    subgraph Ship
        direction TB
        spec_archive["/spec-archive"]:::secondary
        docs["/docs"]:::secondary
        pr["/pr"]:::secondary
        ship_milestone(["/ship-milestone"]):::spine
        spec_archive ~~~ docs
        docs ~~~ pr
        pr ~~~ ship_milestone
    end
    Setup --> Plan
    Plan --> Build
    Build --> Ship
```

Under the hood, `/implement` invokes the `/tdd` orchestrator inline per FR — `/tdd` forks four subagents (`tdd-test-writer`, `tdd-implementer`, `tdd-refactorer`, `tdd-spec-reviewer`) into isolated contexts and parses their `tdd-result` YAML hand-off. It runs gate commands inline (e.g., `bun test`) rather than invoking the `/gate-check` skill (which layers 92 probes on top of those commands), and invokes `/docs --quick` once per FR for the Phase 4b doc fragment. `/brainstorm` and `/spec-write` similarly fork the read-only `spec-research` skill (paired with the `spec-researcher` Haiku subagent) for topic-aware retrieval of related active + archived FRs. After self-review and human approval, `/implement` commits and stops — you open the PR via `/pr` separately. `/ship-milestone` invokes `/docs --commit` and then `/docs --full` — the flags are mutually exclusive — to fold staged fragments into the canonical docs tree and regenerate it before cutting the release commit.

Spine skills (bold, stadium-shaped) are the recommended invoke path; secondary skills (muted rectangles) are auxiliary tools and auto-invoked helpers. `/deliver` wraps the whole Plan → Build → Ship path into one supervised pipeline: it runs `/brainstorm` and `/spec-write` inline with you, then drives each milestone's `/implement` → `/ship-milestone` → `/pr` chain in a fresh visible spawned worker, relaying every approval gate back to you (like `/deps` and `/best-practices`, it is table-only above — it is the pipeline around the phases, not a fifth phase).

Tracker integration (Linear, Jira, or `mode: none`) threads through Plan → Build → Ship: `/spec-write` files the FR, `/implement` claims it on entry and releases on success, `/implement M<N>` (or `/spec-archive M<N>` by hand) archives the milestone group, and `/ship-milestone` refuses to cut the release while any FR in it is still active.

All commits in toolkit-managed repositories follow [Conventional Commits v1.0.0](https://www.conventionalcommits.org/en/v1.0.0/), enforced locally by a `commit-msg` hook that `/setup` installs (a POSIX-shell hook by default; opt into `--commitlint` for projects with Node/Bun tooling).

> The diagram above is a deliberately high-level lifecycle map. The seven skills it leaves out are `/deliver`, `/deps`, `/best-practices`, `/video`, `/retro`, `/doc-review` and `/merge`. They are an orchestrator that wraps the phases, two manifest-management surfaces that feed them, an explainer-video producer, a run grader, a review-page builder, and a branch merger that sit beside them. For the mechanics it omits — the TDD and self-review loops, the deterministic gates/evals, the `spec-research` / `deps-research` forks, and every artifact-write point — see [`docs/workflow-overview.md`](plugins/dev-process-toolkit/docs/workflow-overview.md).

## What You Get

### Commands

Commands are invoked with the `/dev-process-toolkit:` plugin-namespace prefix in actual use; the prefix is omitted from the table for readability (matches the Agents-table convention below). The `Args` column mirrors each skill's `argument-hint:` frontmatter — surfaced here because Claude Code does not yet render argument hints in autocomplete for plugin-namespaced skills (upstream issue [#43401](https://github.com/anthropics/claude-code/issues/43401)). `—` marks a skill that takes no arguments.

| Command           | Purpose                                                                                                                                                                                                                                                            | Args                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| `/setup`          | Set up SDD/TDD process for your project                                                                                                                                                                                                                            | `[new or existing] [--template <path>]`                                    |
| `/brainstorm`     | Socratic design session before writing specs (for open-ended features)                                                                                                                                                                                             | `[--no-tech] [<feature or problem description> \| <gist-url>]`             |
| `/spec-write`     | Guide through writing spec files (requirements, technical, testing, plan)                                                                                                                                                                                          | `[--no-tech] [--fetch \| --no-fetch] [requirements \| technical \| testing \| plan \| all]` |
| `/deliver`        | Full delivery pipeline orchestrator — inline `/brainstorm` + `/spec-write`, then one fresh visible spawned worker per milestone running `/implement` → `/ship-milestone` → `/pr` serially, with relayed approval gates and `merge_policy`-routed PR closure. An FR identity delivers that FR alone — `/implement <FR-id>` → `/pr`, auto-extending through `/spec-archive` + `/ship-milestone` only when it is the last active FR of its milestone       | `[feature request or idea, or a milestone or FR identity]`                 |
| `/implement`      | End-to-end feature implementation with TDD and bounded three-stage self-review (Stage A spec compliance → Stage B two-pass delegated review: Pass 1 spec compliance, Pass 2 code quality, fail-fast → Stage C hardening)                                           | `<milestone, task description, issue number, "next", or "all"> [--code-only]` |
| `/tdd`            | RED → GREEN → REFACTOR → AUDIT cycle                                                                                                                                                                                                                                         | `<FR-id>`                                                                  |
| `/gate-check`     | Deterministic quality gates (typecheck + lint + test)                                                                                                                                                                                                              | `[path to the checkout to grade] [--fix to auto-fix lint issues]`          |
| `/debug`          | Structured debugging protocol for failing tests or unclear gate failures                                                                                                                                                                                           | `<failing test, error message, or symptom>`                                |
| `/spec-review`    | Audit code against spec requirements                                                                                                                                                                                                                               | `[requirement-id or 'all']`                                                |
| `/spec-archive`   | Manually archive a FR (by ULID or tracker ref) or milestone (`M<N>` group) via `git mv` into `specs/frs/archive/` / `specs/plan/archive/` with diff approval; runs a post-archive drift check (Pass A grep + Pass B semantic scan) on finish (FR-17, FR-21, FR-45) | `<ULID, tracker ID, tracker URL, or M<N>> [--plan-only] [--parked] \| --backfill-milestone-labels [--apply \| --dry-run]` |
| `/visual-check`   | Browser-based UI verification via MCP                                                                                                                                                                                                                              | `[page-path] [checklist items...]`                                         |
| `/docs`           | Generate or update project docs — staged fragments (`--quick`), human-approved merge (`--commit`), or full canonical regeneration (`--full`). Requires at least one of `user_facing_mode` / `packages_mode` true in CLAUDE.md's `## Docs` block, which `/setup` writes                                                                                                                       | `<--quick \| --commit \| --full>`                                          |
| `/pr`             | Pull request creation                                                                                                                                                                                                                                              | `[--draft]`                                                                |
| `/merge`          | Merge another branch into the current feature branch — resolves conflicts, adapts tests, gates the final tree and commits; `--push` pushes the result | `[<source-ref>] [--push]` |
| `/simplify`       | Code quality review and cleanup                                                                                                                                                                                                                                    | `[focus area]`                                                             |
| `/report-issue`   | Capture a structured bug report (narrative + redacted curated context, optional session transcript), preview, and publish to a secret GitHub gist for triage or self-debug via `/brainstorm <gist-url>`                                                            | `[--full] [--dry-run]`                                                     |
| `/ship-milestone` | Bundle the Release Checklist + `/docs --commit` then `/docs --full` into one atomic, human-approved release commit                                                                                                                                                              | `[M<N>] [--version X.Y.Z] [--codename "<name>"] [--summary "<text>"] [--partial]` |
| `/deps`           | Manage a git-tracked `specs/deps.yaml` manifest of sibling packages — Socratic `add` / `edit` / `delete` / `list` / `sync` subcommands; underpins the `deps-research` retrieval fork that feeds `/brainstorm` and `/spec-write`                                    | `<subcommand> [args...]`                                                   |
| `/best-practices` | Manage a git-tracked `specs/best-practices.yaml` manifest of house best-practices docs — Socratic `add` / `edit` / `delete` / `list` subcommands over repo-relative document paths with scope globs and topics                                                     | `<subcommand> [args...]`                                                   |
| `/video`          | Turn a feature into a finished explainer video in your own session — `init` writes the video settings; `<slug>` asks the brief, checks every technical claim against the code, drafts a script with shots, and voices, records and renders only after you approve it | `init \| <slug>`                                                           |
| `/retro`          | Grade a finished run against the retro rules and write one report under `.dpt/ledger/retro/` | `[<milestone> \| <fr-id>]` |
| `/doc-review`     | Turn an FR or another long document into a self-contained HTML review page — the decisions to make, the ACs in plain words, reviewer aids, per-item OK / Question / Change, and a feedback export that comes back to the agent. `/spec-write` offers it for each FR it writes | `<path-to-doc> [focus: <what to look at hardest>]` |

Nine additional skills (`spec-research`, `spec-review-audit`, `tdd-write-test`, `tdd-implement`, `tdd-refactor`, `tdd-spec-review`, `deps-research`, `upgrade`, `setup-template`) are not user-invocable. The first seven are dispatch-only — they run only as `context: fork` children of `/brainstorm`, `/spec-write`, `/spec-review`, and `/tdd`. `/upgrade` and `setup-template` are the two non-fork exceptions: `/upgrade` is not a fork child and has no paired subagent — Claude still invokes it directly to migrate a bootstrapped project, and its discovery path is `/gate-check` probe #69 (`upgrade_staleness`) rather than a slot on the slash menu — while `setup-template` is likewise forkless and is dispatched exclusively by `/setup --template`.

### Agents

| Agent                | Purpose                                                                                                                                              |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `code-reviewer`      | Quality / security / patterns review rubric with pass-specific contracts; invoked twice by `/implement` Stage B (spec compliance → code quality)     |
| `spec-researcher`    | Read-only Haiku that scans `specs/frs/**` (active + archived) and emits a fixed-shape ≤ 25-line block of related FRs / prior decisions / reusable ACs |
| `tdd-test-writer`    | Writes failing tests for the full AC list of one FR and runs them once to confirm RED — invoked once per FR by `/tdd`                                |
| `tdd-implementer`    | Implements the minimum code to turn one AC's failing test GREEN — invoked once per AC by `/tdd`                                                      |
| `tdd-refactorer`     | Cleans up cross-AC duplication while keeping every test GREEN — invoked once at end of FR by `/tdd`                                                  |
| `tdd-spec-reviewer`  | Read-only Sonnet that traces every AC of one FR to file + test post-REFACTOR; emits a closed-schema audit block and blocks the pipeline only on missing ACs (bounded single-round auto-retry) — invoked once at end of FR by `/tdd`                                |
| `spec-reviewer`      | Read-only subagent that performs the entire `/spec-review` audit — traces every AC of one FR to file:line + test-file:line against shipped code, classifies Done / Missing / Partial, and emits a single `spec-review-result` block; invoked via the `spec-review-audit` fork |
| `deps-researcher`    | Read-only Haiku that scans manifest-listed sibling packages' `docs/` trees and emits a fixed-shape ≤ 25-line block of relevant packages + verbatim API signatures + reusable patterns — invoked by `/brainstorm` Step 1.5b and `/spec-write` § 0b step 2.5b           |

## What's Inside

```
dev-process-toolkit/
├── .claude-plugin/
│   └── marketplace.json            # Marketplace catalog
├── plugins/
│   └── dev-process-toolkit/         # The plugin
│       ├── .claude-plugin/
│       │   └── plugin.json          # Plugin manifest
│       ├── skills/                  # 31 (22 + 9) skills (22 user-invocable + 9 internal forks)
│       ├── agents/                  # 8 specialist agents (code-reviewer, spec-researcher, spec-reviewer, deps-researcher, tdd-{test-writer,implementer,refactorer,spec-reviewer})
│       ├── adapters/                # 3 tracker adapters (linear, jira, _template) + _shared helpers (every deterministic probe, parser and bumper)
│       ├── templates/               # CLAUDE.md and spec templates, permissions.json, git hooks
│       ├── docs/                    # Methodology and guides
│       ├── hooks/                   # hooks.json — the SessionEnd / Stop capture wiring PLUS the
│       │                            #   blocking PreToolUse gates: pre-commit-gate-check and
│       │                            #   pre-commit-tdd-orchestrator block `git commit`,
│       │                            #   pre-pr-spec-review blocks `gh pr create`,
│       │                            #   pre-tracker-write-gate blocks shared-container
│       │                            #   tracker writes that skipped the deciding commands;
│       │                            #   pre-fork-git-guard blocks a toolkit fork's git calls
│       │                            #   that rewrite the tree, and its background runs;
│       │                            #   an archive-only commit or PR passes its gate with no
│       │                            #   fresh run; docs/hooks-reference.md lists what counts
│       │                            #   (the hook scripts live in templates/hooks/process/)
│       ├── scripts/                 # One-shot migration helpers named by probe remedies (/upgrade uses adapters/_shared/src/migrations/)
│       ├── tests/                   # The `bun test` gate root — Pattern 9 regression fixture + capture/verify scripts + MCP/project fixtures
│       └── examples/                # Per-stack configs (typescript-node, bun-typescript, flutter-dart, kotlin, python, plugin)
├── .claude/                         # This repo's own skills + settings (the maintainer-only skills, incl. the declared verify_skill)
├── specs/                           # This repo's own SDD specs (frs/, plan/, requirements/technical/testing)
├── CHANGELOG.md
├── CLAUDE.md
├── README.md
└── LICENSE
```

## Release Notes

See [`CHANGELOG.md`](./CHANGELOG.md) for the full release history. Latest: **v3.22.0 — "Wrong Spelling"** (M_60f2d9, fork guards read what git and bash really run: three more of git's global options, git aliases and time bounds per command, and forks stay off git commands that rewrite the shared working tree; plus M_498ac7: receipts, readers and releases say what really happened, with gate receipts known by their installed door, Linear's renamed tools read and guarded, and /ship-milestone grading the tree it commits)

## Core Philosophy

Three layers prevent AI agents from going off the rails:

1. **Specs** — Human-written requirements are the source of truth
2. **Deterministic gates** — Typecheck + lint + test must pass (no LLM judgment)
3. **Bounded self-review** — Max 2 rounds, then escalate to human

The key insight: **deterministic checks always override LLM judgment**. A failing test means "fix it," not "maybe it's fine."

## Proven Across

- **TypeScript/React/Vite** — web analytics dashboard
- **TypeScript/Node/MCP** — MCP server
- **Flutter/Dart** — retail mobile app

### Examples Provided For

- **Python** — `gate-commands.md` (gate commands, TDD patterns, key conventions, settings example), `release.yml` (a `## Release Files` block), `check-skill-example.md` and a starter `.github/workflows/gate-check.yml` under `plugins/dev-process-toolkit/examples/python/`. `/setup` generates the CLAUDE.md itself from `templates/CLAUDE.md.template` — the example directories hold the stack-specific fragments it draws on, not a template of their own. (Not dogfooded in production by the plugin author, but the `/setup` detection path and example config are maintained alongside the TypeScript and Flutter examples.)
- **Kotlin** — `gate-commands.md`, `release.yml` and a starter `.github/workflows/gate-check.yml` under `plugins/dev-process-toolkit/examples/kotlin/`, on the same footing: `/setup` writes the CLAUDE.md, the directory supplies the stack fragments. (Not dogfooded in production by the plugin author, but the `/setup` detection path and example config are maintained alongside the TypeScript and Flutter examples.)

## Documentation

- [`plugins/dev-process-toolkit/docs/sdd-methodology.md`](plugins/dev-process-toolkit/docs/sdd-methodology.md) — What SDD is and how it works
- [`plugins/dev-process-toolkit/docs/skill-anatomy.md`](plugins/dev-process-toolkit/docs/skill-anatomy.md) — How Claude Code skills work
- [`plugins/dev-process-toolkit/docs/adaptation-guide.md`](plugins/dev-process-toolkit/docs/adaptation-guide.md) — Reference for customizing skills and configuration after `/setup`
- [`plugins/dev-process-toolkit/docs/patterns.md`](plugins/dev-process-toolkit/docs/patterns.md) — 32 proven patterns + anti-patterns
- [`plugins/dev-process-toolkit/docs/upgrade-reference.md`](plugins/dev-process-toolkit/docs/upgrade-reference.md) — `/upgrade` migration-registry contract + entry-authoring guide (detector purity, kind semantics, approval rails)
- [`plugins/dev-process-toolkit/docs/layout-reference.md`](plugins/dev-process-toolkit/docs/layout-reference.md) — spec layout behavioral contract (file-per-FR keyed by tracker ID / short-ULID; ULID in frontmatter; Provider interface; skill integration map)
- [`plugins/dev-process-toolkit/docs/hooks-reference.md`](plugins/dev-process-toolkit/docs/hooks-reference.md) — The manual for the bundled hooks: what each one does, the blocking `PreToolUse` gates that refuse `git commit` and `gh pr create` until the Skill they name has run in the session, the receipt-demanding `pre-tracker-write-gate` that refuses shared-container tracker writes no deciding command approved, their exact refusal text, and the override path
- [`plugins/dev-process-toolkit/docs/best-practices-reference.md`](plugins/dev-process-toolkit/docs/best-practices-reference.md) — Approved departures from a registered best-practices document: the file, which rows count, and the limits
- [`plugins/dev-process-toolkit/docs/honored-contracts.md`](plugins/dev-process-toolkit/docs/honored-contracts.md) — The prose-layer catalog of contracts between skills: each one's mandate, its named violation, and the byte-checkable evidence that proves it was honored
- [`plugins/dev-process-toolkit/docs/workflow-overview.md`](plugins/dev-process-toolkit/docs/workflow-overview.md) — End-to-end workflow map: phases, loops, evals, researcher forks, and artifact-write points

**Claude Code official docs:** https://code.claude.com/docs/en
