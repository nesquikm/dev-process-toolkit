# `/setup` Tracker Mode Flow

> See `docs/layout-reference.md` — canonical authority on FR file shape (per-FR file path, AC-prefix derivation, `## Acceptance Criteria` section).

This companion doc carries the detailed procedures that `/setup` uses when
the user opts into a tracker mode (Linear / Jira / custom). It is
pointed at from `skills/setup/SKILL.md` to keep that file under NFR-1
(≤362 lines) while still giving operators enough detail to audit the flow.

Applies to `mode: linear | jira | custom` only. `mode: none` (the
default) never reads this document — the `mode: none` branch runs unchanged.

## Core contract (read first)

- **Opt-in question near end of flow.** The question is step 7b in
  `skills/setup/SKILL.md`, just before spec-file generation (step 8). It has
  **no default** (`requires-input`): the operator answers it, and an
  autonomous run must pre-bake the answer (`--tracker=<mode>`) or be refused.
- **Recording.** A recorded mode writes `task_tracking` through `writeProjectSettings`;
  on a legacy tree it adds a `## Task Tracking` section to
  `CLAUDE.md` per Schema L (technical-spec §3 Cross-Skill Schema Definitions). Absence ≡ `none`
 — `/setup` never writes a `mode: none` line.
- **Never silent writes.** Every `settings.json` and `CLAUDE.md` edit is
  preview + explicit confirm.
- **Bun prerequisite.** `bun --version` runs before any tracker recording
; absence is an NFR-10 canonical-shape error.
- **Test call on completion.** After MCP detection / install /
  confirmation, `/setup` runs a harmless live call (Linear
  `list_teams` or `ListTeams`, Jira `search` no-criteria). On failure, surface NFR-10
  canonical shape and refuse to record mode.
- **Per-tenant discovery.** Jira AC custom-field. Records
  `jira_ac_field` in `## Task Tracking`.

## Task map (Phase C)

| Task | Section in this doc |
|------|---------------------|
| C.1 — Mode question (no default; `requires-input`) | The tracker-mode question |
| C.2 — Bun install check, hard-stop | Bun prerequisite check |
| C.3 — MCP detection via `claude mcp list` + dry-run settings.json diff | MCP detection |
| C.4 — settings.json confirm + write on approval | MCP detection |
| C.5 — Test-call verification, hard-stop on fail | Test-call verification |
| C.6 — Jira custom-field discovery (one-time) | Per-tenant discovery / Jira |

## The tracker-mode question

Ask exactly once, near the end of `/setup` — step 7b, after step 5 has
generated CLAUDE.md; a tracker answer is written into it by step 7f:

> ```
> Task Tracking (optional): where do ACs live?
>   1. none (ACs stay local in specs/frs/<short-ULID>.md)
>   2. linear
>   3. jira
>   4. custom (copy adapters/_template)
>
> [1-4, no default]:
> ```

If the user picks `1`, do NOT add `## Task Tracking` to a legacy CLAUDE.md (nor `task_tracking` to the settings file).
Continue the existing fresh-setup flow. If the user picks 2–4,
proceed through the remaining tracker-mode steps in order.

## Bun prerequisite check

Bun is a **universal** toolkit prerequisite — see the README `## Prerequisites`
section for the canonical statement. The toolkit's `adapters/_shared` helpers
and tracker adapters run on bun via `bun run` regardless of the consumer's own
stack; tracker mode is one consumer of bun, not the sole reason it's required.
The check below re-verifies that universal prerequisite at the point tracker
mode needs it.

Before any MCP work, verify:

```bash
bun --version
```

If `bun` isn't on PATH or the version is < 1.2, surface this canonical-shape
error and **do not record mode**:

```
Bun runtime not found (required for tracker mode).
Remedy: install Bun ≥ 1.2 (macOS: brew install bun; Linux: curl -fsSL https://bun.sh/install | bash; Windows: powershell -c "irm bun.sh/install.ps1 | iex") and re-run /setup.
Context: mode=<picked>, ticket=unbound, skill=setup
```

## MCP detection

Shell out to `claude mcp list` to enumerate currently configured MCP servers
across enterprise / user / project / local scopes. If the adapter
for the picked tracker has a matching `mcp_server:` entry in its
`<tracker>.md` frontmatter, the MCP is present.

If the MCP is **absent**, print the exact JSON diff that would be added to
`settings.json` (dry-run preview), then prompt for confirmation:

```
settings.json would gain this entry (nothing has been written yet):

  "mcpServers": {
    "linear": {
      "type": "http",
      "url": "https://mcp.linear.app/mcp"
    }
  }

Apply? [y/N]:
```

On `n`, abort the tracker-mode portion cleanly; leave all files untouched.
`mode: none` remains in effect.

## Test-call verification

After detection / install / confirmation, run exactly one harmless call:

| Tracker | Test call |
|---------|-----------|
| Linear  | `mcp__linear__list_teams`, or `ListTeams` on the renamed server |
| Jira    | `mcp__atlassian__search` with empty criteria |

If the call fails (network error, unauthorized, timeout), surface this
canonical-shape error and refuse to record mode:

```
Tracker MCP test call failed for <tracker>.
Remedy: <actionable — e.g., "complete OAuth in the MCP UI, then re-run /setup">
Context: mode=<picked>, ticket=unbound, skill=setup
```

Only on test-call success does `/setup` write `task_tracking` through
`writeProjectSettings` (the `## Task Tracking` section on a legacy tree).

## Per-tenant discovery

### Jira

**Pre-flight: Space (project) visibility.** Before any other Jira call,
`/setup` for `mode: jira` requires the operator to have **created the
Jira Space (project) in the Jira UI manually** — the Atlassian Rovo MCP
exposes no project-creation tool, so the toolkit cannot do this for them.
After the operator supplies the project key (`### Jira`.project), run
`mcp__atlassian__getVisibleJiraProjects` (v2: `mcp__atlassian__executeRead` with
name `listJiraProjects` and the key as `query`) and assert the configured key
appears in the response. On miss, refuse with NFR-10 canonical shape and
**do not record mode**:

```
Jira project '<key>' not visible to the authenticated principal.
Remedy: create the Space in the Jira UI before running /setup, or grant the OAuth principal membership; then re-run /setup.
Context: mode=jira, project=<key>, skill=setup
```

After visibility passes, run one-time AC-field discovery:

1. Fetch the project's fields: `mcp__atlassian__getJiraIssueTypeMetaWithFields`
   (v2: `mcp__atlassian__executeRead` with that name), with the project as
   `projectIdOrKey`, `requiredFieldsOnly: false` (an AC field is rarely required)
   and as `issueTypeId` the id of the type `/spec-write` creates, from
   `mcp__atlassian__getJiraProjectIssueTypesMetadata` (v2: `executeRead` with name
   `listJiraProjectIssueTypesMetadata`). While rows are missing from `total`, fetch
   the next page with `startAt`.
2. Pipe the answer verbatim (several pages: their JSON array) into
   `bun run ${CLAUDE_PLUGIN_ROOT}/adapters/jira/src/discover_field.ts` with
   `{"fields": <answer>}` on stdin; exit 1 is an unreadable answer, not a missing field.
3. On `{ok: true, gid: "customfield_XXXXX"}`, append
   `jira_ac_field: customfield_XXXXX` to the `## Task Tracking` section
   (legacy tree; `writeProjectSettings` sets `task_tracking.jira_ac_field` otherwise).
4. On `{ok: false}` — common on team-managed Kanban templates that ship
   without an AC custom field — prompt the operator to choose between two
   recorded outcomes (no silent fallback):

   ```
   No "Acceptance Criteria" custom field found in this Jira project.
     1. I'll create a custom field in Jira and re-run /setup
        → records `jira_ac_field: customfield_XXXXX` after re-run discovers it.
     2. Use the issue description body instead
        → records `jira_ac_field: description`.
        ACs live as a bullet list under a `## Acceptance Criteria` heading
        inside each issue's description; pull_acs / push_ac_toggle parse
        and rewrite that section atomically.

   [1-2]:
   ```

   On `1`, abort the tracker-mode portion cleanly so the operator can
   create the field and re-run `/setup`. On `2`, append
   `jira_ac_field: description` to `## Task Tracking` (legacy tree; `writeProjectSettings` otherwise) and continue.

The recorded value is the dispatch key for `pull_acs` / `push_ac_toggle`
(see `adapters/jira.md` § Operations).

**Jira site (optional).** A repository can declare the one Jira site it writes
to with two keys under `task_tracking.jira`: `site` (the host) and `cloud_id`
(the UUID). Both are optional; declare either one or both. Read the values from
`getAccessibleAtlassianResources`: `cloud_id` is the site's `id`, and `site` is
the host of its `url`. An older client refuses a settings file with an unknown
key. So when you add either key, raise the top-level `min_dpt_version` to the
release that added these keys. The older client checks that floor first, so it
then says to upgrade the plugin and does not report an unrecognised key.

## Writing `## Task Tracking` to a legacy CLAUDE.md

On successful completion of all the above, append this section to the
bottom of CLAUDE.md (Schema L):

```markdown
## Task Tracking

mode: <linear | jira | custom>
mcp_server: <server name from `claude mcp list`>
jira_ac_field: <customfield_XXXXX | description | blank>
branch_template: <`{type}/m{N}-{slug}` default or user value>
```

`jira_ac_field:` accepts three forms (only `mode: jira` projects use it
non-blank):

- `customfield_XXXXX` — per-tenant AC custom-field GID (recorded by
  `discover_field.ts` on `{ ok: true }`).
- `description` — sentinel; ACs live in the issue description body
  under a `## Acceptance Criteria` heading (recorded when the operator
  picks option `2` on the `{ ok: false }` prompt).
- blank — `mode: linear` / `mode: custom` / `mode: none` (key reserved
  for future trackers; ignored when blank).

Blank values for keys that don't apply to the picked mode are legal (Schema L).
`git log` is the audit trail for sync, mode-switch, and resolution events — no
separate subsection is maintained.

## Branch template (`/setup` step 7c)

Immediately after Schema L is authored (or after step 7b in `mode: none`),
prompt once:

> Branch-naming template? (default: `{type}/m{N}-{slug}`)

**Single seeded default**

`{type}/m{N}-{slug}` — the one default value; the per-mode split in the *value* is retired. It is **seeded (written) only in tracker mode**: Schema L is `task_tracking` (the `## Task Tracking` section on a legacy tree) and a `mode: none` project emits none, so there is nowhere to seed it. See § Skip conditions.

**Placeholders (substituted by `/implement` at prompt-time)**

- `{type}` — derived deterministically via `branchTypeFor` from the FR's `changelog_category`: `--no-tech` FRs ⇒ `chore`; `Fixed`/`Security` ⇒ `fix`; everything else ⇒ `feat` (unknown values clamp to `feat`).
- `{N}` — the BRANCH token derived from the `milestone:` frontmatter for milestone runs: bare digits for a numeric milestone (`19` for `M19`), or the full `M_<key>` token for any key-shaped milestone (Epic key, minted ULID tail, Linear 6-hex) — `M_<epic-key>` when it is an Epic key (`M_GK_78` ⇒ `m_gk_78`, never `m78`).
- `{ticket-id}` — tracker ID in tracker mode (e.g. `<TKR>-NN`, lowercased); short-ULID tail (chars 23–29, lowercased) in `mode: none`.
- `{slug}` — LLM-inferred 2–4 word kebab. `[a-z0-9-]` only after sanitization.

**Response handling**

- Empty ⇒ accept default.
- Non-empty ⇒ use verbatim. Skill sanitizes LLM output at render time, so templates need not be shell-safe.
- Rendered branch name > 60 chars ⇒ slug truncated (template prefix preserved).

**Skip conditions**

- `mode: none` projects that elected `1. none` in step 7b: skip writing `branch_template:` — there is no `## Task Tracking` section to write it into. That disables `/implement`'s branch **proposal** (§ 0.b″ is gated on the key) but **not** the universal pre-commit branch gate, which never reads the key — see § Consumer scope. Users can opt the proposal back in by re-running `/setup` or by hand-adding `task_tracking.branch_template` to `specs/settings.yaml` (legacy: the key in CLAUDE.md).
- Any project whose settings file already has `task_tracking.branch_template` (legacy: CLAUDE.md `branch_template:` under `## Task Tracking`): do not re-ask. `/setup --migrate` preserves existing keys by default.

**Consumer scope — two mechanisms, and only the first reads this key.** Only `/implement` § 0.b″ reads `branch_template:`, and read-only skills (`/tdd`, `/debug`, `/gate-check`, `/spec-review`, `/visual-check`, `/simplify`, `/brainstorm`) run on whatever branch they're invoked from. **The commit-producing skills do not** — `/spec-write`, `/setup`, `/spec-archive`, `/ship-milestone`, `/deps`, `/upgrade` and `/best-practices` each call `requireCommittableBranch` before staging, which has no tracker awareness, never reads Schema L, and will create and switch to a branch with no CLAUDE.md present at all. Measured: on a repo carrying no CLAUDE.md the gate returned `created` and moved `HEAD`. So an absent key narrows branch automation to that gate; it does not switch it off. Three entry points fit neither list: `/pr`, `/video` and `/gate-check --cleanup-stale-locks` are not read-only, yet each commits with no branch gate, on whatever branch it is invoked from.

## `/setup --migrate` entry

When invoked as `/setup --migrate`, skip steps 1–8 (project detection,
scaffolding, template write, spec creation) and route directly into tracker-mode
switching — see `skills/setup/SKILL.md` § 0b for the inline
procedure covering current-mode detection and target-mode prompt. The
single commit that lands the mode flip is the audit trail; if the switch
fails partway, rerun `/setup --migrate` from a clean working tree.

`--migrate` also re-seeds `branch_template:` when — and only when — the
existing value is byte-identical to the retired seeded default
`{type}/{ticket-id}-{slug}`: it is rewritten to `{type}/m{N}-{slug}` and the
re-seed is logged in `## /setup audit` (via `reseedBranchTemplate` in
`adapters/_shared/src/setup/migrate_branch_template.ts`). Any other value is
preserved verbatim, and an absent key stays absent.
