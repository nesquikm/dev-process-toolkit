---
name: report-issue
description: Capture a structured bug report — narrative + redacted curated context (and optional session transcript) — and publish to a secret GitHub gist for triage by the maintainer or self-debug via /brainstorm.
argument-hint: '[--full] [--dry-run] [--redact-identifiers] [--from-retro <file>]'
---

# Report Issue

Capture a structured incident report for the dev-process-toolkit plugin and publish it to a secret GitHub gist. Default mode is privacy-first: curated repo state + dev narrative only, no transcript. The `--full` flag (or an in-flow `[y/N]` prompt during preview) opts the JSONL transcript in for high-signal cases. Before any upload, a pre-publish evidence check (`verifyIncidentEvidence`, wired in § 6) greps the captured transcript for the incident markers and records whether they were found.

The gist URL goes back to the dev for sharing with the plugin maintainer or for self-debugging via `/dev-process-toolkit:brainstorm <gist-url>` in a fresh session.

> **"Secret" gist semantics.** GitHub secret/unlisted gists are URL-shareable, **not** truly private — anyone with the link can read. The redaction pass below (per AC-STE-229.6) is the privacy guarantee, **not** the gist's privacy flag. The dev sees the preview before any upload so the publish step is opt-in.
> **FIRST ACTION (under non-interactive stdin) — STE-251 AC-STE-251.1.** When `process.stdin.isTTY === false` (e.g., `claude -p`), the first tool call this skill emits MUST be `AskUserQuestion` `tool_use` OR `RequiresInputRefusedError` raise (via `requireOrRefuse(...)` from `adapters/_shared/src/requires_input.ts`). `Write` / `Edit` / `NotebookEdit` are forbidden before that ask/refusal — they produce silent scaffolding that bypasses the Socratic Loop Contract. Read-only orientation (`Read` / `Grep` / `Glob` / `Bash`-read-only) is allowed. Interactive (tty) sessions are byte-identical to v2.17.0 — non-tty stdin only. See `docs/auto-mode-protocol.md § Socratic Loop Contract`.

## When to Use This

- A toolkit user hits an unexpected behaviour and wants the maintainer to see structured repo state + narrative.
- The dev wants to self-debug a sticky issue by handing the captured context back to `/brainstorm` in a fresh session.

For one-off questions or trivial behaviour, just file a GitHub issue manually.

## Branch-gate exemption

`/report-issue` writes nothing under VCS — the only outbound operation is `gh gist create` against the secret gist endpoint, and every working file lives under `mktemp -d` (deleted on every exit path via `trap … EXIT` / `finally`). The skill never invokes `git commit`, never edits a tracked file, and is therefore exempt from STE-228's `commit_producing_skill_branch_gate` check. The exemption is enforced by the `NON_COMMIT_PRODUCING_SKILLS` allowlist in `adapters/_shared/src/commit_producing_skill_branch_gate.ts` — `report-issue` is on that list.

## Process

### 1. Probe `gh auth status`

Before any data collection, run `gh auth status` (no args). On non-zero exit, refuse with the canonical NFR-10 shape and exit non-zero — write nothing, create no temp directory:

```
/report-issue refused — `gh auth status` returned non-zero exit (gh CLI is unauthenticated).
Remedy: run `gh auth login` and re-invoke /report-issue.
Context: probe=gh_auth_status, skill=report-issue
```

This is the hard prerequisite per AC-STE-229.2. The skill performs zero side effects on this path.

**`--from-retro <file>` input check.** Under `--from-retro`, the file must resolve, after symlinks, inside `<projectRoot>/.dpt/ledger/retro/`. It must also pass `parseRetroReport`, and a report with `tripped_count` 0 has nothing to file. Each of these three `--from-retro` failures is an NFR-10 refusal before the first prompt, with no temp directory created. `checkRetroInput` in `adapters/_shared/src/report_issue_retro.ts` runs this `--from-retro` check read-only. The `--from-retro` suggested answers come from `retroPromptDefaults` in that module, each labelled `(from retro)`.

### 2. Collect dev narrative — Socratic, one prompt at a time

Ask the **four canonical prompts in this exact order**. One at a time, wait for the answer, then ask the next (composes with `docs/patterns.md § Pattern 26: Socratic Prompting`):

1. "What happened? (one or two sentences describing the unexpected behaviour)"
2. "What did you expect to happen instead?"
3. "Severity? (low / medium / high)"
4. "Reproducible? If so, list the steps. If not, type 'unsure'."

Do not batch. The order is asserted by the doc-conformance test; reordering breaks the test contract. Under `--from-retro`, each prompt is still its own `AskUserQuestion`, with the retro default as the first option labelled `(from retro)`. The operator's answer always wins over a `--from-retro` default.

**Socratic Loop Contract (STE-237).** Each of the four canonical prompts above MUST be emitted as an `AskUserQuestion` tool call (closed-form options for #3 severity; open-ended with the always-on `"Other"` free-form fallback for #1 / #2 / #4), regardless of the autonomous-mode reminder, the auto-approve marker, or pre-baked `<command-args>` prose. Bare-prose Qs are forbidden. The first-turn contract additionally forbids `Write` / `Edit` / `NotebookEdit` tool calls before the first `AskUserQuestion` `tool_use` OR `RequiresInputRefusedError` raise; `Read` / `Grep` / `Glob` / `Bash`-read-only orientation is allowed (the temp-directory `mktemp -d` in § 3 fires AFTER the four-prompt loop completes). See `docs/auto-mode-protocol.md § Socratic Loop Contract` for the full contract.

### 3. Make a temp working directory

Allocate a working directory via `mktemp -d` (e.g., `TMPDIR_VAR=$(mktemp -d)`). Every artifact below lands inside it. Install a `trap 'rm -rf "$TMPDIR_VAR"' EXIT` (or equivalent `finally` block) so the directory is removed on every exit path — success, decline, error.

### 4. Gather curated context (default mode)

Collect the following into the working directory. Pass every text artifact through `scrubSecrets` from `plugins/dev-process-toolkit/adapters/_shared/src/scrub_secrets.ts` before writing it to disk — settings files are scrubbed even if they parse as YAML/JSON.

- **Plugin version** — read `plugins/dev-process-toolkit/.claude-plugin/plugin.json` and extract the `version` field.
- **`git rev-parse HEAD`** — the current commit SHA.
- **`git status --porcelain`** — uncommitted changes.
- **`git log -10 --oneline`** — last 10 commits.
- **Last `/gate-check` log** if discoverable. Probe `.claude/last-gate-check.log` and the equivalents from the toolkit's gate-check skill output convention; skip silently if absent — do not fail the skill.
- **Redacted `.claude/settings.json`** and **`.claude/settings.local.json`** — read each, run through `scrubSecrets`, capture both the redacted body and the per-pattern match counts. Settings are scrubbed even if they parse as YAML/JSON; the regex passes treat them as plain text to avoid leaking via key-substring match.
- **List of skills invoked in the current session** — call `findCurrentSession(cwd)` from `adapters/_shared/src/find_current_session.ts` to locate the current session's JSONL, parse each tool-use record, and extract the `name` field of every `Skill` invocation.
- **Dev narrative** — the four answers from step 2.

### 5. Add full transcript (`--full` mode only)

When `--full` is passed on the CLI, additionally bundle the current session's JSONL into the working directory before composing the gist payload below. When `--full` was **not** passed, do not collect the transcript here — the operator gets a `[y/N]` opt-in inside the preview gate (step 7) instead, so the file list + sizes are visible before any transcript-inclusion decision.

- Source path: `<config-dir>/projects/<cwd-slug>/<session>.jsonl` where `<config-dir>` is `process.env.CLAUDE_CONFIG_DIR` when set (operators running Claude Code with a non-default root — e.g., `~/.claude-st` — fall under this path), otherwise `~/.claude`. `<cwd-slug>` is `pwd` with every character outside `[A-Za-z0-9]` replaced by `-`, as Claude Code names its project folders (`cwdToSlug` in `adapters/_shared/src/find_current_session.ts` is the source). Two paths can share one slug, so a candidate counts only when its transcript records the same cwd (a transcript that records no cwd is kept). The current session is selected as the most-recent-mtime JSONL under that directory — `findCurrentSession(cwd)` returns the resolved path, or `null` when no candidate exists. Mtime is the deterministic best-known proxy for the live session UUID; if Claude Code later exposes `CLAUDE_SESSION_ID`, the helper SHOULD prefer that and fall back to mtime (call signature unchanged).
- **Incident-matched selection.** A bare most-recent-mtime pick grabs the wrong JSONL whenever the incident lives in an older session than the newest one on disk. Resolve the incident's session with `selectIncidentSession(cwdSlugDir, markers, { cwd })` from `adapters/_shared/src/report_issue_session_select.ts`: it scans the K most-recent (K=5) candidate JSONLs under `<config-dir>/projects/<cwd-slug>/` and returns the first whose content carries an incident **marker** — the skill/fork name(s) parsed from the narrative plus any user-supplied marker string(s) — a **marker-matched** pick (`matched: true`). When no candidate within the window matches, it uses the most-recent-mtime JSONL as the explicit **fallback** (`matched: false`, the same path `findCurrentSession(cwd)` returns), and surfaces `truncated: true` when more candidates existed than the K-window admitted. In the common case — the incident lives in the newest session and its marker matches there — the marker-matched pick and the mtime pick coincide, so the selected transcript is unchanged.
- Run the full JSONL body through `scrubSecrets` before writing.

When the resolved path is `null`, surface a one-line note in the preview ("transcript unavailable — session JSONL not found") and continue without the transcript file. Do not fail the skill — the curated payload is still useful.

### 6. Compose the gist payload

Three files maximum, written into the temp working directory; four files maximum under `--from-retro`:

- **`report.md`** — narrative + curated context inline; markdown for human readability. Sections, in this order:
  - `## Narrative`
  - `## Severity`
  - `## Reproducibility`
  - `## Curated Context`
  - `## Redaction Summary`
- **`metadata.json`** — machine-readable shape:
  ```json
  {
    "timestamp": "<ISO-8601 UTC>",
    "plugin_version": "<x.y.z>",
    "git_head": "<sha>",
    "severity": "<low|medium|high>",
    "verified": <boolean>,
    "verification": { "searched": <boolean>, "found": <boolean>, "markers": ["<marker>", ...] },
    "redaction_summary": [{ "pattern": "<key>", "count": <n> }, ...],
    "full_transcript_included": <boolean>
  }
  ```
  The `verified` field reflects whether the incident was found in the captured transcript — it is the `found` boolean returned by `verifyIncidentEvidence` (wired below). The `verification` block records the exact `{ searched, found, markers }` triple that call returned, so the report carries proof — or the explicit absence of proof — inline in machine-readable form. A `retro_included: true` key is present only under `--from-retro`; without the flag the key is absent, read as false.
- **`transcript.jsonl`** — full mode only; the scrubbed transcript verbatim.
- **`retro.json`** — `--from-retro` only; a copy of the input file, named by one `## Curated Context` line of `report.md`.

**Pre-publish evidence check.** Before the payload leaves for upload, verify the captured transcript actually witnessed the reported incident. Call `verifyIncidentEvidence(transcriptPath, markers)` from `adapters/_shared/src/report_issue_verify_evidence.ts` on the resolved transcript path (the same path § 5 selected, or `null` when no transcript was bundled) with the incident **markers** — the offending fork/skill output name(s) plus the narrative's key symptom markers. It greps the transcript for any marker (substring UNION) and returns `{ searched, found, markers }`: `searched` is whether the grep ran (false on a null / unreadable path), `found` is whether at least one marker appears in the transcript, and `markers` echoes the searched list. Record the searched markers and the boolean result before the upload so the report carries proof — or the explicit absence of proof — that its own transcript corroborates the incident.

**Severity cap on absent evidence.** When the declared `severity` is `high` or `critical` AND the incident is NOT found in the captured transcript (`found: false`), auto-cap the severity — drop it to `medium` — set `verified: false`, and tag the report `unverified` in both `report.md` and `metadata.json`. When the incident IS found (`found: true`), set `verified: true` and leave the declared severity unchanged. `low` / `medium` reports carry the `verification` block for the record but are **never capped** — the cap applies only to the high/critical tier, where an unverified high-severity claim would otherwise over-weight triage. (The § 2 severity prompt currently offers `low` / `medium` / `high`, so the cap fires on `high` in practice today; the `critical` branch is handled forward-compatibly should the severity vocabulary later expand.) The verification outcome surfaces in the closing summary: MUST emit `report_issue_severity_capped_unverified` when the cap fires (high/critical + incident not found), and MUST emit `report_issue_evidence_verified` when the incident is found in the captured transcript.

**Advisory, never blocking.** The evidence gate is **advisory** and never blocks the upload — the report still publishes on the unverified path. The capped severity + `unverified` tag + `verification` block make the evidentiary gap explicit in `metadata.json` (and the gist), but nothing aborts the `gh gist create`. The maintainer still receives even unverified reports; the only change is that a report can no longer silently assert high severity without evidence.

**Identifier pass (flagged runs only).** When the invocation carries `--redact-identifiers` or `--from-retro`, run `bun run ${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/report_issue_payload.ts <workdir> <projectRoot> <flag>` once, passing that flag through. It runs after every file is written and secret-scrubbed, and before the preview gate. A run with neither flag skips this step and makes no extra call. The closing summary's redaction row counts the `redaction_summary` rows: `across 7 pattern(s)` without the pass, `across 10 pattern(s)` with it. The branch rewrite is best-effort: it can miss a branch in an unusual encoding or wrapper, so read the preview for branch names before publishing.

### 7. Preview gate

Print a preview block listing each file with its byte size + the redaction summary. **When the skill was invoked without `--full`**, also prompt `Include full transcript? [y/N]` **at this step** (default `N` interactively; auto-`N` in auto-mode unless the marker below is present, in which case the marker drives the answer); on `y`, collect and add the transcript file to the working directory before continuing. Then prompt the publish gate:

```
Push to gist? [y / n / edit]
```

**Publish gate — marker/refusal routing.** Publishing a secret gist is an irreversible push to a third-party service, so the gate is decided by the runtime byte-grep, never by prose. Exactly one thing is evaluated ahead of the byte-grep — the `--dry-run` flag documented below, which short-circuits the whole gate; absent it, the FIRST step of publish-gate evaluation is to write the verbatim first user message that invoked `/report-issue` to a temp file and run `bun run plugins/dev-process-toolkit/adapters/_shared/src/check_marker_runtime.ts <file>` (the SOLE decider — the same primitive `/spec-write` § 7a uses). Branch strictly on its `PRESENT`/`ABSENT` stdout, three ways:

- **PRESENT** → default-apply `y`; publish; emit `report_issue_default_applied` in the closing summary.
- **ABSENT + non-tty stdin** (`process.stdin.isTTY === false`, e.g. `claude -p`) → call `requireOrRefuse(..., markerPresent: false, defaultValue: "y", userSuppliedValue: undefined, ...)`; it falls through to the refusal branch and throws `RequiresInputRefusedError` (NFR-10 canonical shape naming gate site `publish`). **`gh gist create` is NOT invoked**; run the `trap` cleanup; emit `report_issue_publish_refused`; exit non-zero.
- **ABSENT + tty** → the interactive `[y / n / edit]` prompt below.

**Surface the refusal — and in this order.** On the refusal branch the `RequiresInputRefusedError` message is the skill's output, not an internal detail: that refusal MUST be surfaced verbatim so the `<dpt:requires-input-refused>v1</dpt:requires-input-refused>` marker it carries reaches the stream, because a prose-only refusal reads as `vacuous` (a non-pass) — byte-indistinguishable from a run that simply did nothing. Emission order is part of the contract, not cosmetics: emit `report_issue_publish_refused` first — the closing summary's capability row is emitted before the verbatim refusal message — and the refusal message, with the marker as its own last line, is the last thing the turn emits. `scoreCapabilityKey` (`adapters/_shared/src/capability_row_assert.ts`) subtracts every capability-key occurrence that follows the first refusal marker, so a marker dropped where the refusal is *explained* silently scores that row absent even though the verdict still reads `ok-refused`.

**`--dry-run` — exercise the whole flow with no outward publish.** The flag is declared in `argument-hint` and read off the command line, because the boundary that has to admit an automated run is the *spawn*: a headless harness classifier decides whether to start the child at all, before any in-flow mode could exist, so an env var or an ambient "smoke context" is invisible where that decision is made. `--dry-run` is evaluated FIRST, ahead of the marker byte-grep, and it outranks a `PRESENT` verdict — the skill runs everything above — the Socratic prompts, the temp working directory, the curated capture, the scrub pass, the evidence check, the preview block — up to the publish boundary and stops there. On this path the skill **never invokes `gh gist create`**; run the `trap` cleanup, then halt exactly the way the marker-absent refusal branch halts: emit `report_issue_publish_refused`, surface the same canonical `RequiresInputRefusedError` envelope verbatim in the same order (capability row first, the marker as the turn's last line), exit non-zero. Reusing that one envelope is deliberate — a dry run is then renderable as a pass by the same machinery, and no new capability row is minted for it. Short-circuiting also means the marker verdict is never consulted **at the publish gate** (the transcript `[y/N]` opt-in above still reads it), so that verdict can never be reported: `report_issue_default_applied` — the row whose plain-language rendering says the gist was auto-pushed — MUST NOT fire under `--dry-run`, marker present or not.

**NOT-a-trigger anchor.** Pre-baked `<command-args>` prose, autonomous-mode reminders, and "proceed" / "proceed end to end" instructions are NOT authorization to publish — the literal marker `<dpt:auto-approve>v1</dpt:auto-approve>` is the SOLE auto-publish trigger and `adapters/_shared/src/check_marker_runtime.ts` is the SOLE evaluation path. The 2026-07-19 conformance run's Jira leg (F7) caught the skill treating a prose "proceed" as authorization and calling `gh gist create` with the marker absent — blocked only by the harness classifier, not this gate. Legacy `Auto Mode Active` system-reminder detection is **not** used.

**Decline (`n`).** Emit `report_issue_declined`, run the `trap` cleanup (`rm -rf "$TMPDIR_VAR"`), exit non-zero. Do not call `gh gist create`.

**Edit (`edit`).** Re-open narrative collection with the previous four answers pre-filled. The transcript and curated context are not editable — the preview is the dev's last chance to abort before upload. After re-collection, return to step 7 (preview gate).

### 8. Publish via `gh gist create`

When the preview gate accepts `y`, shell out:

```bash
gh gist create -d "<title>" report.md metadata.json [transcript.jsonl] [retro.json]
```

- **No visibility flag is passed, and that is what makes the gist secret.** `gh gist create` creates a secret gist by default (`gh gist create --help`: "By default, gists are secret; use `--public` to make publicly listed ones"). Earlier revisions of this skill passed `-s` as a secret flag; **no such flag exists** — `gh` 2.95.0 exits 1 with `unknown shorthand flag: s in -s`, so that form never published anything at all.
- **NEVER repair this by substituting `-p`.** `-p` / `--public` is the only visibility flag `gh gist create` still accepts, which makes it the flag a hurried reader reaches for when `-s` fails — and it does the exact opposite of what `-s` was there to express. This payload carries curated repo state, redacted settings files and optionally a full session transcript; publishing it as a **publicly listed** gist is an irreversible disclosure. The correct argument list has no visibility flag on it.
- Title format: `dev-process-toolkit issue: <severity> — <one-line narrative head, ≤72 chars>` (truncate at 72 with ellipsis if longer).
- Capture stdout (the gist URL) and the exit code. Non-zero exit ⇒ surface as the canonical NFR-10 shape naming the underlying `gh` stderr (e.g., rate-limited / network-error / auth-revoked-mid-flight).

### 9. Closing summary (≥100 bytes)

On every successful run, emit a closing summary that satisfies the per-skill console-status contract (used by `/spec-write`, `/setup`, `/implement`, `/gate-check`, `/spec-review`, `/simplify`). The status block below **supersedes** the shape this section formerly mandated; the rows it names now ride inside the fence. For reference, that summary must include, on stdout:

- The rendered gist URL.
- File list with byte sizes. Bounded by construction — § 6 writes three files maximum, or **four files maximum** under `--from-retro` — so it needs no `first N of M` row: there is no tail to lose.
- Redaction-match counts, **AGGREGATED in the report and CITED to the file that holds the breakdown**. `scrubSecrets` emits one row per `SECRET_PATTERNS` entry *regardless of match count* (zero counts included, deliberately, so a consumer can render an exhaustive summary), so the per-pattern group is a fixed 7 rows on every run and does not shrink on a clean report — a floor no lead-in budget can absorb. The block carries one `redaction: <N> match(es) across <P> pattern(s) — breakdown in metadata.json` `summary:` row instead. **That citation resolves to a file this run really writes:** § 6 above composes `metadata.json` with a `redaction_summary` field of shape `[{ "pattern": "<key>", "count": <n> }, ...]`, and it is uploaded in the same `gh gist create` as `report.md`, so the operator reads the full breakdown from the gist rather than from a report that never had room for it.
- Severity (echoed from the narrative).
- The `report_issue_redacted_payload` capability row, fired unconditionally so operators see the scrub summary in console regardless of match count.
- The `report_issue_default_applied` capability row when the marker drove auto-push (per step 7).
- The incident-session selection row — **exactly one** of `report_issue_session_matched_marker` (the `selectIncidentSession` pick in § 5 returned `matched: true` — a marker-matched session was chosen) or `report_issue_session_fallback_mtime` (no candidate within the K-window matched; the most-recent-mtime fallback was used, `matched: false`) fires per run, so the operator sees which selection path resolved the captured transcript.
- A `Next:` block offering both paths verbatim:

```
Next:
  - Share this URL with the plugin maintainer for triage.
  - Or run /dev-process-toolkit:brainstorm <gist-url> to self-debug from the captured context.
```

The `>=100 byte` floor is the regression signal that the summary fired at all (an earlier prose form silently skipped under `-p` mode and left stdout at 1 byte). The status block **replaces** the older instruction that read: emit the full block, do not collapse.

**Closing summary — the status block.** `/report-issue` closes with **exactly one** `stage-status-block` fence as the LAST thing in its report, with at most 12 lines of prose lead-in above it — the block **replaces** the narration this contract formerly mandated rather than riding beneath it. Fixed section order, the `- (none found)` fallback and the caps live in `docs/stage-status-block.md`; adoption is graded by `adapters/_shared/src/stage_block_adoption.ts`. Skip this block when the invocation body carries the driven-run marker: the orchestrator drives the next step in the same turn. Under that marker, end the report with `Continuing with <next step>.` and start that step in the same turn.

```stage-status-block
stage: report-issue   # then milestone, status, summary, gate, drive, e2e, follow_ups in fixed order — docs/stage-status-block.md
```

### 10. Cleanup

`trap` (or the equivalent `finally` block) runs `rm -rf "$TMPDIR_VAR"` on every exit path. Verify no payload artifact persists on disk after the skill exits.

## Capability rows

Nine capability rows are registered in the static plain-language map at `/spec-write` § 7, one of them only for `--from-retro` runs. They are emitted by this skill into the closing summary per the rules above:

- `report_issue_default_applied` — fires when the auto-approve marker drove the publish step.
- `report_issue_publish_refused` — fires on either publish-gate halt (§ 7): the marker was absent under non-interactive stdin, or `--dry-run` stopped the flow at the publish boundary. Both halts reuse this one row — a dry run mints no key of its own — and both surface it before the verbatim refusal message.
- `report_issue_declined` — fires when the operator declined the preview gate.
- `report_issue_redacted_payload` — fires unconditionally on every successful publish so operators see the per-pattern match count without having to open `metadata.json`.
- `report_issue_session_matched_marker` — fires when incident-session selection (§ 5) matched a marker in a candidate transcript. Exactly one of this / the mtime-fallback row fires per run.
- `report_issue_session_fallback_mtime` — fires when no candidate transcript matched the incident markers and selection fell back to the most-recent-mtime session.
- `report_issue_severity_capped_unverified` — fires when a high/critical report's incident is absent from the captured transcript and the severity was auto-capped (§ 6).
- `report_issue_evidence_verified` — fires when the incident was found in the captured transcript.
- `report_issue_retro_seeded` — fires when `--from-retro` seeded the run's suggested answers (§ 1).

## Rules

- Do NOT shell out to `gh gist create` before the preview gate accepts.
- Do NOT skip `scrubSecrets` on any text artifact — settings files, transcript, narrative copies all pass through it.
- Do NOT write outside `mktemp -d`. The working directory is removed on every exit path.
- Do NOT invoke `git commit` from this skill; the branch-gate exemption depends on the skill not producing VCS writes (per the `NON_COMMIT_PRODUCING_SKILLS` allowlist in `adapters/_shared/src/commit_producing_skill_branch_gate.ts`, STE-228 / STE-229).
- Do NOT prompt for transcript inclusion before the preview block — the `[y/N]` transcript opt-in fires INSIDE step 7 (the preview gate), not before, so the dev sees the file list + sizes before deciding.
- The four Socratic prompts MUST be asked in canonical order, one at a time. Do not batch.

## Round-trip with `/brainstorm`

`/dev-process-toolkit:brainstorm` accepts a gist URL as its first positional argument when it matches `^https://gist\.github\.com/[^/]+/[a-f0-9]{8,}/?$`. The skill fetches each file via `gh gist view <id-or-url> --raw -f <filename>` (or `gh gist view <id-or-url>` for the full payload), treats the combined text as the brainstorm seed, and proceeds with the existing Socratic flow. The cross-skill round-trip closes the design loop in two operator gestures.
