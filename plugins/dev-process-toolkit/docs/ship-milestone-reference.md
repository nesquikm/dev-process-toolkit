# `/ship-milestone` Reference

Extended reference for `/dev-process-toolkit:ship-milestone` — overflow content from `skills/ship-milestone/SKILL.md` (NFR-1 362-line cap). The skill carries the condensed flow; consult this file when debugging a weird bump result, editing the generated CHANGELOG entry, or adding a new stack to the test-output parser.

## CHANGELOG subsection policy

The generated CHANGELOG entry follows [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/). FR frontmatter drives category selection via the `changelog_category` field (default `Added`):

| Frontmatter value | CHANGELOG subsection |
|-------------------|----------------------|
| `Added` (default) | `### Added` |
| `Changed` | `### Changed` |
| `Removed` | `### Removed` |
| `Fixed` | `### Fixed` |

**Bullet-line shape:**

```
- **STE-X — <FR title>.** <first paragraph of FR `## Requirement`, trimmed to ~3 sentences>.
```

The LLM is prompted to summarize, not paraphrase. The ground truth is the FR's `## Requirement` section — the prompt pins it verbatim and tells the model to summarize, not invent.

**Cross-refs:** inside the body, other FRs are referenced as bare tracker IDs `(STE-Y)`. Do not use Markdown links to tracker URLs — release-note consumers read the raw Markdown more often than the rendered form.

**Empty subsections:** if a category has zero FRs, omit its heading entirely. Do not emit empty `### Removed\n\n` blocks.

**Closing line:**

```
Total test count at release: <N> tests, <F> failures, <E> errors.
```

Lives as the last line of the release entry, one blank line below the final subsection. Suppressed entirely when `changelog_ci_owned: true` — CI owns the CHANGELOG; the closing line goes there.

**`e` edit-in-loop.** At the approval prompt, typing `e` opens `$EDITOR` (falling back to `vi`) on the proposed CHANGELOG entry alone (not the whole diff). After save-exit, the diff is recomputed and the prompt re-asked. Unlimited edit iterations, terminating on `y` or `N`.

## Migration-coverage declaration + pre-flight

Before any Release Files bump, `/ship-milestone` runs the migration-coverage
pre-flight `assertMigrationDeclared`, implemented in
`adapters/_shared/src/migrations/coverage.ts`. It gates the release on the
milestone plan's `migration:` frontmatter declaration — the contract that binds
each shipped milestone to the `/upgrade` registry.

**The declaration contract.** Every milestone plan must carry a `migration:` key
in its frontmatter, and its value takes one of exactly two shapes:

| Value | Meaning |
|-------|---------|
| `none` | The release touches no consumer-facing artifacts — nothing for a bootstrapped project to migrate. |
| `<registry entry id>` | The release retires state that an already-bootstrapped tree still carries, and this id is the `/upgrade` migration registry entry that heals it. |

**When the pre-flight resolves.** The helper returns without throwing only when
the plan declares `migration: none`, or a registry entry id whose
`introduced_in` equals the version being shipped. Anything else refuses the
release before a single file is bumped.

**Refusal conditions.** `assertMigrationDeclared` throws (release refused) when:

1. **Key absent** — the plan frontmatter declares no `migration:` key at all.
   Remedy: add `migration: none` or `migration: <registry entry id>`.
2. **Id not in the registry** — the plan declares an id, but no entry in
   `adapters/_shared/src/migrations/index.ts` carries it.
3. **Version mismatch** — the declared id exists, but its `introduced_in` does
   not equal the version being shipped. The entry that heals *this* release's
   legacy state is the one whose `introduced_in` is this release's version.

Each refusal follows the NFR-10 canonical three-line shape and exits non-zero,
so a malformed or missing declaration stops the release rather than shipping a
milestone with no migration story. The archived-plan counterpart of this gate is
`/gate-check` probe #68 (`migration_coverage`), which enforces the same
declaration across shipped plans from the coverage epoch forward.

## Version bump rules

Implemented in `adapters/_shared/src/version_bump.ts`. The `inferBump(ctx)` function applies these rules in order:

1. **Override wins.** If `ctx.override` parses as `<major>.<minor>.<patch>`, use it verbatim. Rationale: `override: --version <X.Y.Z> (user-provided)`.
2. **Major bump.** Any FR with frontmatter `breaking: true`. Rationale: `major bump: FR <STE-X> marked breaking`.
3. **Patch bump.** Every FR's `changelog_category` is `Fixed` or `Removed` (pure fix-class milestone). Rationale: `patch bump: milestone contains only fix-class FRs (N)`.
4. **Minor bump.** Default. Rationale: `minor bump: milestone shipped N additive FRs`, where N counts the ADDITIVE FRs — those whose category is neither `Fixed` nor `Removed` — not the milestone's total. The two differ on exactly the mixed milestones this branch exists for; before STE-556 the label reported the total, so `[Added, Fixed, Fixed, Removed]` claimed four additive FRs over one.

Each FR reaches the function exactly as read from disk: the value passed as its category is that FR's `changelog_category` frontmatter value, and `inferBump` accepts both that snake spelling and the camel `changelogCategory` (STE-544).

Empty FR list is still a minor bump, labelled `default minor bump (no FRs in milestone)` — but `/ship-milestone`'s unshipped-FR pre-flight refusal catches the real cases first.

## README structure counts (not auto-refreshed)

`/ship-milestone` does not auto-refresh README structure counts. The byte-checkable enforcement layer is `/gate-check` probe #57 (`public_surface_count_drift`) — see STE-315 for the probe contract; release commits inherit its result through the standard pre-flight gate.

## Test-count parser

`adapters/_shared/src/test_count_parser.ts` ships three parsers keyed on the detected stack — bun, pytest, and flutter; adding more stacks requires a new FR.

| Stack | Input shape | Parse rule |
|-------|-------------|------------|
| `bun` | `Ran T tests across M files`, else the last `N pass` / `F fail` / `S skip` | total = T, else N+F+S (STE-683); failures = F, errors = 0 |
| `pytest` | `N passed, F failed [, E errors] in TIME` | total = N+F+E, failures = F, errors = E |
| `flutter` | `00:04 +N -F: ...` | total = N+F, failures = F, errors = 0 |
| `unknown` | — | `{ ok: false, reason: "unknown stack..." }` → NFR-10 fallback |

**Unrecognized output.** For a known stack with unparseable output, the parser returns `{ ok: false, reason: <...> }` and `/ship-milestone` surfaces an NFR-10 asking the user to specify the counts or skip the line. Default behavior is refuse; operator decides.

**Stack detection.** Infer from the presence of `bun.lock` (bun), `pytest.ini` / `pyproject.toml` (pytest), or `pubspec.yaml` (flutter). Everything else (npm, jest, mocha, cargo, go test, …) hits the `unknown` branch and the user is prompted to specify the test count or skip the CHANGELOG closing line — adding a new stack is an FR, not a library bump.

## Expected-modified set

The set of files `/ship-milestone` is allowed to stage is derived, not hard-coded:

- every `path` listed in the host's `## Release Files` block (in this repository: `plugin.json`, `marketplace.json`, `CHANGELOG.md`, `README.md` and `specs/requirements.md`)
- every file under `docs/` (for the two `/docs` invocations in step 5)
- the resolved plan path — `specs/plan/M<N>.md`, or `specs/plan/archive/M<N>.md` on the archive-fallback leg — for the `shipped_in` frontmatter stamp

Anything else in `git status --porcelain` triggers pre-flight refusal 2. `/ship-milestone` never runs `git add -A`; it `git add`s each path explicitly.

## Interaction with `/implement M<N>` close-prompt chain

`/implement`'s milestone-close prompt adds an opt-in prompt at the end of a milestone-scope run: `Run /ship-milestone M<N> now? (y/n):` — the literal in `skills/implement/SKILL.md` and `docs/implement-reference.md`. On `y`, `/implement` chains into `/ship-milestone M<N>`. The chain is **not a bypass** — `/ship-milestone`'s own unified-diff approval gate (step 6) still fires, and the user must type `y` again. Before the prompt, `/implement` runs this skill's refusal #4 front door, `adapters/_shared/src/sibling_release.ts`, on the milestone's plan; a refusal is printed in place of the prompt, so a busy sibling is named before any release is offered.

## Mode: none compatibility

`/ship-milestone` works in `mode: none` projects. It does not read tracker metadata; it only reads the milestone plan file + FR frontmatter, both of which are the same across modes.

- No tracker calls during the flow (zero MCP budget).
- No `Provider.releaseLock` / `getTicketStatus` — `/implement` already released each FR's lock at its own Phase 4 Close.
- The CHANGELOG bullet references use `short-ULID.tail.STE-X`-style per M16's AC-prefix convention when FRs have no tracker binding.

## Dry run (`--dry-run`)

`--dry-run` is the flag step 4 runs, and it is how the ceremony previews a release without touching the tree. It computes every rewrite exactly as the real run does — same `## Release Files` parse, same `bumpFile` dispatch per `kind`, same refusals with the same verdicts and the same exit code — then, instead of writing, prints `would rewrite <path> (dry-run)` followed by a unified-diff hunk for each changed path, plus `would skip <path> (<reason>) (dry-run)` for each entry a config gate (e.g. `changelog_ci_owned: true`) skipped. It writes nothing and exits zero.

Those hunks are the release-file half of the step-6 approval diff: the preview holds both the old and the new content in memory, so both sides reach the operator instead of being re-derived by hand. Step 7 re-runs the identical command line without the flag, so what lands on disk is what the operator approved — and a declined release leaves no bumped version and no written CHANGELOG section behind.

## Self-hosting risk

`/ship-milestone` ships its own releases. If the skill itself has a bug, the release commit could be malformed. Mitigations:

- Manual rollback plan: `git reset --hard HEAD~1` on the release branch before pushing.
- The unified diff at step 6 IS the dogfood test — if the diff looks wrong, refuse.
- Run `/gate-check` after the commit lands but before `git push` — if the repo fails its own gate, the release isn't ready.

## Refusal #1 remedy shapes

Refusal #1 (unshipped FRs) fires with one of two remedy shapes. The branch probes each `status: active` FR's tracker ticket via `Provider.getTicketStatus` and partitions on equality with the adapter's `status_mapping.done`.

| Partition | When | Remedy emitted |
|-----------|------|---------------|
| All unshipped are tracker-Done | Every probed ticket returns `status_mapping.done` | Run `/spec-archive M<N>` to bulk-archive the file side, then re-run `/ship-milestone`. |
| Any is genuinely unshipped | Any probed ticket returns anything else (including no binding or `local-no-tracker` in `mode: none`) | Finish each FR via `/implement`, or move the unfinished FR to a later milestone's plan, then re-run. |
| Mixed | Some tracker-Done, some not | Genuinely-unshipped shape wins — safer to not misdirect to `/spec-archive` when a ticket genuinely isn't done yet. |

Both shapes preserve the canonical `Context: milestone=M<N>, unshipped=<count>, skill=ship-milestone` line, and both exit non-zero. `mode: none` always flows through the genuinely-unshipped branch because `LocalProvider.getTicketStatus` returns the `local-no-tracker` sentinel, which never equals any tracker's `status_mapping.done`.

## Refusal #4 sibling gate decision matrix

The skill's pre-flight refusal #4 runs the sibling gate before any file is written. It classifies each sibling repository declared in `spans_repos:` into one closed set of states, read from the sibling's git state — every worktree, local branch and remote-tracking ref, without fetching — and releases without `--partial` only when every sibling is `idle`. It never asks whether the sibling has shipped, because two repositories that each waited for the other to ship would deadlock; two idle repositories that declare each other both pass. `--partial` is the only escape.

Every refusal is exit 1 with the three-line refusal on stderr, empty stdout and nothing written. A held sibling's verdict names the milestone, the sibling, its declared path and its state; its remedy is the state's own and also names `--partial`.

| State | Outcome |
|-------|---------|
| `idle` — located, a git repository, toolkit-managed, bound to this repository's tracker project, holds the `M<N>` plan and at least one FR bound to it, none active | Ship; footer `<repo>@pending` while the sibling's plan is unstamped, `<repo>@v<X.Y.Z>` once it carries a stamp (live or archived path). |
| `busy` — an FR bound to `M<N>` is active in some worktree, local branch or remote-tracking ref and archived in none | Refuse, naming each active FR id with the source that holds it. Remedy: finish the sibling's active FRs. |
| `not-started` — the sibling holds the plan but no FR bound to `M<N>` | Refuse. Remedy: bind at least one FR to the milestone in the sibling and finish it. |
| `no-plan` — the sibling holds no `specs/plan/M<N>.md` | Refuse. Remedy: add the plan to the sibling. |
| `unlocatable` — the declared path does not exist; a relative path resolves against the main worktree root | Refuse. Remedy: correct the path under `spans_repos:`, or check the sibling out there. |
| `not-a-repository` — the path exists but is not a git checkout | Refuse. Remedy: point the path at the sibling's git checkout. |
| `not-toolkit-managed` — a git checkout with no toolkit-managed CLAUDE.md | Refuse. Remedy: run `/dev-process-toolkit:setup` in the sibling, or point the path at the toolkit-managed checkout. |
| `different-container` — the sibling binds another tracker project (tracker modes only; not applicable under `mode: none`) | Refuse. Remedy: bind the sibling to this repository's tracker project, or drop it from `spans_repos:`. |
| `unreadable` — a git read of the sibling failed, or its CLAUDE.md tracker declaration refuses | Refuse, carrying the reader's own text. Remedy: repair the sibling so every worktree, branch, remote-tracking ref and its tracker declaration can be read. |
| `one-sided` — the sibling's plan does not name this repository back under its own `spans_repos:` (or declares none) | Refuse. Remedy: run `bun run ${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/spans_repos.ts <planFile> M<N> --declare <siblingPath>` in the sibling, from its own session, naming this repository as `<siblingPath>` — it writes that plan only, never this checkout; if the sibling's declaration names another repository, correct it there first. |
| Shared repository (`repo_tag` declared), neither `--children` nor `--offer` | Refuse, naming both flags. |
| `--children` listing missing, unreadable, malformed, not proved the last page, `children=0`, or omitting one of this repository's own FR tickets bound to `M<N>` | Refuse as incomplete: a release needs the milestone's whole child list. |
| A child carrying neither this repository's tag nor a declared sibling's tag | Refuse without `--partial`, naming each such child key and its labels. |
| `--offer` (the offer surfaces) | Every sibling state is still graded; the children check is skipped and one stderr line says `children=not checked (offer)`. |
| Sibling busy, `--partial` | Ship; step 7 also stamps `ship_partial: true`; the footer is measured as in the `idle` row — `Spans: <repo>@pending`, or `<repo>@v<X.Y.Z>` once the sibling's plan carries a stamp. |
| Any other held state, `--partial` | Ship, stamped `ship_partial: true`, footer measured the same way; an `unlocatable` sibling also prints one `not checked` line on stderr, and probe #63 later reports it as a note, never a violation. |
| `--partial` on a plan declaring no sibling | Refuse: there is no second half to leave pending. |
| Malformed `spans_repos:` declaration — locally, or in the sibling's own plan | Refuse, carrying the reader's own refusal text. |
| A declaration in which zero entries, or two or more, resolve to this repository | Refuse, naming each entry and what it resolved to. |

## Refusal summary (NFR-10 canonical shapes)

All refusals carry the three-line shape: one-line verdict / `Remedy: <action>` / `Context: milestone=..., version=..., skill=ship-milestone`. The five refusal verdicts:

1. `milestone M<N> has <count> unshipped FR(s): <list>`
2. `working tree has uncommitted changes outside the release files: <list>`
3. `cannot tag release with <F> test failure(s)`
4. `/docs <flag> failed; cannot proceed with release` — `<flag>` names which of the two step-5 invocations failed
5. `M<N> spans a sibling that still holds active work — <sibling> is busy: <count> active FRs (<id> in <source>; …)`, or `M<N> spans a sibling that cannot be proved idle — <sibling> at <path> is <state>: <reason>` — the skill's pre-flight refusal #4; its states are in the decision matrix above

## Refusal #5 traceability coverage

Refusal #5 checks that the Traceability Matrix keeps up with fix rounds. It grades only the milestone being shipped. It reads each fix commit after that milestone's archive commit whose `Refs:` line names one of the milestone's FRs. Every file such a commit touched must appear in a Traceability Matrix row of one of those FRs.

Some files are never graded: anything under `specs/`, `CHANGELOG.md`, deleted files, and files absent from the graded tree.

A commit that names several FRs needs its file in at least one of those FRs' rows. It does not need a row in each.

With gaps, the CLI exits 1 and stderr is exactly three lines. The first line is the verdict:

```
/ship-milestone: traceability rows miss fix-round files: <frId> <file> (<sha8>); …
Remedy: run traceability_coverage.ts <root> M<N> --write, then commit specs/requirements.md alone and re-run /ship-milestone
Context: milestone=M<N>, archive=<sha8>, gaps=<count>, skill=ship-milestone
```

Each gap is named as `<frId> <file> (<sha8>)`, with every commit that touched the file listed inside the parentheses. This verdict is refusal #5's own; the `## Refusal summary` list above does not include it, and keeps its five verdicts.

The remedy is the same command with `--write`. It adds the missing files to the matrix rows. The remedy commit stages `specs/requirements.md` alone.

Exit 0 lets the release continue. Two kinds of stdout line can come with it. When the check cannot grade, it prints `traceability: not graded (<reason>)`, where the reason is one of:

- `no-archive-commit` — no archive commit for the milestone was found.
- `no-requirements-file` — `specs/requirements.md` does not exist.
- `no-matrix-heading` — `specs/requirements.md` has no Traceability Matrix heading.
- `shallow-history` — the clone is shallow, so the history cannot be read in full.
- `not-repo-root` — the project root is not the repository root.
- `git log failed for <path or range>` — a `git log` the check runs failed, so the history could not be read.
- `git ls-tree failed` — listing the graded tree failed, so the check cannot tell which files it holds.
- `no-milestone-frs` — no archived FR names the milestone at the graded revision, so no `Refs:` line can be matched.

When any FR of the milestone has no matrix row at all, it prints `traceability: no row for <ids> (not graded)`. Those FRs are skipped, not refused.

The check has limits. Fix commits made after the release commit are not graded. Squash-merged histories are not graded either, because the fix commits no longer exist on their own.

## `## Release Files` block schema

`/ship-milestone` reads the `release.files` key from the host project's `specs/settings.yaml` (legacy home: a `## Release Files` block in `CLAUDE.md`) and bumps every listed file by its `kind`. The block is the single source of truth for which paths get rewritten on a release — no path is hard-coded in the skill body. Parser + per-kind bump helpers live in `adapters/_shared/src/release_config.ts`.

The block carries one fenced-yaml payload:

```yaml
files:
  - path: <repo-relative path>
    kind: json | toml | yaml | changelog | regex
    # kind-specific fields:
    #   json/toml/yaml → field: <dot-path>
    #   regex          → pattern + replace
    # optional: bool (default false)
```

| Field | Required? | Notes |
|-------|-----------|-------|
| `path` | yes | Repo-relative path |
| `kind` | yes | `json` / `toml` / `yaml` / `changelog` / `regex` |
| `field` | iff json/toml/yaml | Dot-path (e.g. `version`, `project.version`, `plugins[0].version`) |
| `pattern` | iff regex | Regex with named `(?<version>...)` group. EVERY occurrence it matches is rewritten. |
| `replace` | iff regex | Template with `{version}` and `{codename}` placeholders, written literally (`$&`, `$1`, `` $` ``, `$'`, `$$` land as those characters). Naming `{codename}` with no codename on the release refuses. |
| `optional` | no | Default `false`. A missing path, AND a pattern that matches nothing, emit `n/a` instead of failing. Non-optional entries refuse on both. |

### Per-kind worked examples

**`kind: json`** — top-level or nested dot-path:

```yaml
- path: package.json
  kind: json
  field: version
- path: .claude-plugin/marketplace.json
  kind: json
  field: plugins[0].version
```

**`kind: toml`** — supports zero- or one-level dotting:

```yaml
- path: pyproject.toml
  kind: toml
  field: project.version
```

**`kind: yaml`** — top-level scalar; preserves Flutter `+<build>` suffix:

```yaml
- path: pubspec.yaml
  kind: yaml
  field: version
```

`version: 0.1.0+15` → `version: 0.2.0+15` (build suffix passes through unchanged).

**`kind: changelog`** — inserts `## [X.Y.Z] — YYYY-MM-DD — "Codename"` above the topmost prior version section. When the topmost section is `## [Unreleased]`, the release goes directly below it, so Unreleased stays on top as Keep a Changelog orders them; an Unreleased heading further down is left where it is. Skipped entirely when `docs.changelog_ci_owned` in `specs/settings.yaml` (legacy: CLAUDE.md `## Docs`) is `true` — CI owns the file.

**`kind: regex`** — universal escape hatch for free-form patterns:

```yaml
- path: README.md
  kind: regex
  pattern: 'Latest: \*\*v(?<version>\d+\.\d+\.\d+) — "(?<codename>[^"]+)"'
  replace: 'Latest: **v{version} — "{codename}"'
  optional: true
```

The pattern must contain a `(?<version>...)` named group; `replace` substitutes `{version}` with the new version string and `{codename}` with the release codename. Capture only what the template rewrites: a pattern reaching past the fields you substitute leaves the rest of the matched text replaced by the template, and a template naming `{codename}` on a release that supplies none is refused rather than written out as the literal placeholder.

Per-stack defaults still ship the version-only form of this entry; a banner with no quoted codename would stop matching a codename-capturing pattern, and — since `optional: true` now skips a miss instead of aborting — would silently stop being bumped at all. Widening the defaults needs a pattern whose codename group is optional, which the current renderer cannot express.

### Per-stack defaults (consumed by `/setup`)

`/setup` populates the block from `examples/<stack>/release.yml`:

- `examples/typescript-node/release.yml`
- `examples/flutter-dart/release.yml`
- `examples/python/release.yml`
- `examples/kotlin/release.yml`
- `examples/plugin/release.yml` — carries a `plugins/<your-plugin>/` placeholder plus a marketplace entry marked `optional: true`; edit both paths for your plugin before the first release

Unrecognized stacks get a commented stub plus a "fill this in before running /ship-milestone" pointer.

### Writing your own override

Reach for `kind: regex` first — it covers any free-form line that doesn't fit the structured kinds. `/setup` re-runs preserve user-edited blocks: if the host settings file already has `release.files` (legacy: a CLAUDE.md `## Release Files` block), `/setup` leaves it alone — user edits win.

### Refusals

`MissingReleaseFilesBlockError` fires when:

- The `## Release Files` block is absent.
- The block is present but contains zero entries (`files: []` or empty payload).

`MalformedReleaseFilesError` fires when an entry violates the schema (missing required field, unknown `kind`, regex pattern without `(?<version>)` group, etc.). Both follow the NFR-10 canonical refusal shape.

## `release.mode` — who writes the version files

`release.mode` in `specs/settings.yaml` names who rewrites the version files on a release. It takes two values:

- `files` — the default, and what an absent key means. `/ship-milestone` rewrites every entry in `release.files`, as the schema above describes.
- `external` — an outside releaser (a CI release job, a release tool) owns the version files. The run still resolves the milestone, infers the version (a `breaking: true` FR still means a major bump), resolves the codename and runs the test-gate refusal #3; the release-file step rewrites no file and prints one line naming the mode. The only file the run rewrites is the plan's `shipped_in: vX.Y.Z` stamp.

The settings loader refuses three shapes, each in the NFR-10 canonical refusal shape:

- **Any other value.** `` specs/settings.yaml: `release.mode` must be one of files | external ``.
- **`external` with a non-empty `release.files`.** `` specs/settings.yaml: `release.mode` is `external`, so `release.files` must be empty or absent — the outside releaser owns the version files ``. An empty list or no `release.files` key at all is accepted.
- **`external` with `docs.changelog_unversioned: true`.** `` specs/settings.yaml: `release.mode` is `external`, which cannot be combined with `docs.changelog_unversioned: true` ``. An unversioned run writes no version at all, so it has nothing to hand an outside releaser.

## The release commit message — `release_commit_message.ts`

`/ship-milestone` step 7 does not hand-assemble the release commit message. It prints it with one front door, `adapters/_shared/src/release_commit_message.ts`, and commits what it prints:

```bash
bun run ${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/release_commit_message.ts <projectRoot> <planPath> <version> \
  --codename <name> --summary <text> [--spans-file <file>]
```

- `<projectRoot>` — the project's root directory.
- `<planPath>` — the milestone's plan file, absolute or relative to `<projectRoot>` (`specs/plan/M<N>.md`, or `specs/plan/archive/M<N>.md` once archived).
- `<version>` — the release version, `X.Y.Z`.
- `--codename <name>` — the release codename (required, non-empty).
- `--summary <text>` — the message summary (required, non-empty), printed verbatim after the subject; the FR list follows it.
- `--spans-file <file>` — optional; a relative path resolves against `<projectRoot>`, as `<planPath>` does. One `<repo>@<version>` per line, blank lines ignored. Each line becomes a `Spans:` footer. A line that already starts with `Spans: `, as refusal #4's stdout does, keeps a single prefix, so that output can be saved to the file as printed.

**Bound FRs.** The script reads the plan's `milestone:` and then every `*.md` FR file under `specs/frs/` and `specs/frs/archive/` — active and archived alike — whose frontmatter `milestone:` equals it. Each bound FR contributes its `title:`, listed in the body, and its `breaking:` flag; FRs bound to another milestone are ignored.

**Output.** On success it prints the message on stdout, exits 0 and writes nothing on stderr:

```text
chore(release): v<version>

<summary>

FRs:
- <title>                      (one line per bound FR)

Release: v<version> "<codename>"
Spans: <repo>@<version>        (one per --spans-file line, if any)
Refs: <milestone>
BREAKING CHANGE: <title>; <title>   (only when a bound FR has breaking: true)
```

The `BREAKING CHANGE:` footer joins the titles of every bound FR carrying `breaking: true`, in file order. With no breaking FR the message is the old hand-written step-7 template plus the `FRs:` list (STE-922), in files mode, with or without `Spans:` lines.

**Refusals.** Every refusal is printed on stderr in the NFR-10 canonical shape (verdict / `Remedy:` / `Context:`), exits 1, and leaves stdout empty, so no partial message can reach `git commit`:

- A flag (`--codename`, `--summary`, `--spans-file`) given with no value.
- Not exactly three positional arguments.
- A `<version>` that is not `X.Y.Z`.
- A missing or blank `--codename`.
- A missing or blank `--summary`.
- A `<planPath>` that does not exist.
- A plan whose frontmatter names no `milestone:` (absent, empty or `null`).
- A `--spans-file` that does not exist.
- A plan with no bound FR: no FR file under `specs/frs/` or `specs/frs/archive/` names the plan's milestone.
- Any other error while reading the spec files, reported with a generic remedy.

## Grade the written tree — `release_written_tree.ts`

Why: the pre-flight test run (refusal #3) runs before the release files are written, and the commit hook accepts any earlier gate run of the checkout. A release whose own files break a test therefore needs a run on the written tree.

Order in step 7: bump, stamp, codename, agreement check, Token Stats rollup, then `start <projectRoot> <version>`, the gate with its test output and exit code saved by `<test command> > <path> 2>&1; echo $? > <path>.exit` (never `| tee`), then `check <projectRoot>`, then `git add`.

```
bun run ${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/release_written_tree.ts start <projectRoot> <version>
bun run ${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/release_written_tree.ts check <projectRoot> [--stack <name> | --no-count] [--driven]
```

`start` refuses when `.dpt/ledger/` is not git-ignored or when the worktree digest cannot be taken (an untracked nested repository). Otherwise it writes the record (HEAD, worktree digest, time, version, mode) and prints a fresh output path under `.dpt/ledger/`; the gate's test output goes there.

`check` refuses when (the FR's letters):

- (a) no record exists;
- (b) HEAD or the worktree digest differs from the record;
- (c) the output file is missing or empty;
- (d) `CLAUDE_CODE_SESSION_ID` is unset, or the session holds no gate-check receipt newer than the record;
- (e) a gate outcome recorded for that receipt is `fail`;
- (f) the output shows failures or errors, naming the first failing tests;
- (g) the stack is detected and the output does not parse (an incomplete run).

It also refuses a missing or non-zero exit code in `<path>.exit` (an output can read green while the command failed), bun's `N error` line, a run of 0 tests, a filtered run (`N filtered out`), and a total below the closing line's count unless `--lower-total <N>` names that count as intended (tests removed on purpose). With more than one declared `verification.test_commands` entry, each entry writes its own `<path>.N` and `<path>.N.exit` (in the declared order; `start` prints the lines to paste), and `check` grades each with that entry's own stack and adds the counts, refusing a missing output, a missing exit file or a non-zero code by entry. Colour codes are stripped before anything is read. The stack is the first `verification.test_commands` entry when one is declared, else the project's files; `--stack` and `--no-count` are allowed only when that guess cannot read the output at all (a cut-off run of the guessed runner stays an incomplete run). Under `optimizations.gate_commands: reuse`, door lines are decided line by line: a `dpt-gate-step:` line whose log lies under `.dpt/ledger/gate-steps/<session>/` is the door's, its exit always counts, and its log must be this run's (by the start time in its name); a `dpt-reuse:` line in the door's full form is refused, since nothing ran on the written tree; any other such text is the project's own output. It also refuses a flag the tree does not allow (`--stack` or `--no-count` on a detected stack; `--no-count` with `--driven`, on empty output, or when any parser reads the output), and a CHANGELOG section for the version that has no closing line, more than one, or one that is not the section's last line.

The count line applies only in files mode, when the CHANGELOG is not CI-owned and not unversioned. It touches only the `## [<version>]` section's single closing line, rewritten when the counts differ and verified by read-back. A repeated `check` on an unchanged tree answers from the record without a new run. `--stack` and `--no-count` are for a project where no stack is detected; with no stack detected and neither flag, `check` refuses and names both. A `--no-count` pass prints a "not graded by code" line, and the final report quotes it.

Limits: it stops mistakes, not deliberate forgery — an operator who edits the output or the record can still pass it. It parses one test output; other gate commands are covered only by the skill's GATE FAILED abort.

## Post-merge ceremony

The recipe for shipping a milestone whose implementation PR already merged to `main` without a release commit. Start from a **fresh branch off `main`**, then run the three steps in order:

```text
1. /spec-archive M<N> — only when FRs are still active (skip if already archived)
2. /ship-milestone M<N> — bump the release files, regenerate docs, release commit
3. /pr — push the branch and open the pull request
```

This block mirrors the `SHIP_CEREMONY_RECIPE` constant exported from `adapters/_shared/src/plan_ship_coherence.ts` **verbatim** — a single canonical string that never drifts. Edit the constant, then mirror it here; a meta-test pins the two copies to each other.

Step 3 needs no separate invocation when the release commit lands off-trunk: `/ship-milestone` offers to chain `/pr` in-process, so the chained `/pr` closes the loop with all of its own gates intact (`/ship-milestone` itself still never pushes).

### Already-archived milestones

The already-archived case is fully supported today — no special flag or migration needed:

- **STE-210 archive fallback** — `/ship-milestone` resolves the plan from `specs/plan/archive/M<N>.md` when the live path is gone, so a milestone whose FRs were archived before the merge still ships.
- **STE-228 off-trunk branch-gate no-op** — the branch gate is a no-op off `main`, so the fresh ceremony branch flows through without prompting.

Skip step 1 (`/spec-archive M<N>`) whenever the FRs are already archived on `main`; run it only when FRs are still active there.

## See also

- `skills/ship-milestone/SKILL.md` — the canonical skill file.
- `CLAUDE.md` § Release Files — the toolkit's own block (it dogfoods the contract).
- `examples/<stack>/release.yml` — per-stack defaults `/setup` copies in.
- `adapters/_shared/src/release_config.ts` — parser + per-kind bumpers.
- `docs/docs-reference.md` — the docs-regen half of the ship flow, run as `/docs --commit` then `/docs --full`.
