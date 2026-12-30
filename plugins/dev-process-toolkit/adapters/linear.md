---
name: linear
mcp_server: linear
ticket_id_regex: '^(?:[A-Z]{2,10})-([0-9]+)$'
ticket_id_source: branch-name
ac_storage_convention: description-section
status_mapping:
  in_progress: In Progress
  in_review: In Review
  done: Done
capabilities:
  - pull_acs
  - push_ac_toggle
  - transition_status
  - upsert_ticket_metadata
project_milestone: true
list_project_statuses: true
ticket_description_template: |
  {fr_body}

  ---

  Source: specs/frs/{tracker_id}.md
helpers_dir: adapters/linear/src
resolver:
  id_pattern: '^[A-Z]+-\d+$'
  url_host: 'linear.app'
  url_path_regex: '/[^/]+/issue/([A-Z]+-\d+)'
---

# Linear Adapter

ACs live as `- [ ]` / `- [x]` checkboxes under a `## Acceptance Criteria`
heading in the Linear issue description (AC-37.1). Linear normalizes markdown
on the server side — `normalize.ts` applies the same canonical form on both
pull and push so round-trips converge on the first iteration (AC-39.6,
AC-37.5).

## Bug tickets — `linear_bug_label`

`/spec-write --bug` files the FR as a Linear issue carrying the bug label. The
label name is read from the optional `linear_bug_label:` key under `### Linear`
in `## Task Tracking` and defaults to `Bug`. The create payload appends it to
`labels` (no duplicate when `default_labels` already holds it, compared without case). Before any
tracker write or FR file, the label must exist and not be retired; otherwise
the run refuses in NFR-10 canonical shape, naming `linear_bug_label`. The Jira
counterpart is `jira_bug_issue_type` (see `adapters/jira.md`).
The run appends `--bug` to each `create_idempotency_probe.ts` `decide` call
below, which is how the create payload gets the bug type.

## MCP tool names

The tables and steps below name the older tools; § Renamed server gives the call for each on the renamed one.

> **Verified 2026-04-22 against the live authenticated Linear MCP.** The
> introspected surface is a single `mcp__linear__save_issue` tool for
> creates + updates; `mcp__linear__get_issue` is the sole read. Earlier
> `create_issue` / `update_issue` references in this adapter were incorrect
> and have been removed (FR-67).

| Operation | MCP tool | Canonical parameters | Notes |
|-----------|----------|----------------------|-------|
| `pull_acs` | `mcp__linear__get_issue` | `id` | Parse description section `## Acceptance Criteria`. |
| `push_ac_toggle` | `mcp__linear__save_issue` | `id`, `description` | Rewrite description with toggled box via semantic markdown diff (AC-37.5). |
| `transition_status` | `mcp__linear__save_issue` | `id`, **`state`** (accepts state type, name, or ID — no team.states lookup needed) | Pass the canonical status name resolved via `status_mapping` (e.g., `"In Progress"`). **Never** pass `stateId`, `status`, or any other variant — Linear silently ignores unknown keys. |
| `upsert_ticket_metadata` | `mcp__linear__save_issue` (omit `id` to create, pass `id` to update) | `id?`, `title`, `description`, **`assignee`** (accepts user ID, name, email, or `"me"`), **`team?`** (required on create — sourced from `### Linear`.team if not passed), **`project?`** (required on create — sourced from `### Linear`.project if not passed), **`labels?`** (optional on create — sourced from `### Linear`.default_labels when populated) | Body MUST include the back-link to `specs/frs/<TICKET-ID>.md`. **Never** pass `assigneeId` or `assigneeEmail` — Linear silently ignores unknown keys. On create, both `team` and `project` MUST be present (resolved from the call argument or from the workspace binding sub-section); reject the call if neither source supplies a value. **Labels:** when `### Linear`.default_labels is populated (free-form sub-section field, parsed as inline-YAML array per `docs/patterns.md`) **or** the call argument carries `labels`, forward every entry as the `labels` parameter to `save_issue` (Linear MCP accepts either label IDs or names). Empty array or missing key ⇒ no `labels` field is forwarded. On update (with `id`), `team`, `project`, and `labels` are not forwarded — Linear cannot reassign team/project/labels on an existing issue without explicit operator intent (`save_issue.labels` REPLACES the full label set on update — the append-only field is `addLabels` — so a forwarded set would silently drop every label it omits). The one exception is the claim on import in a shared repository: importing an `unowned` ticket writes `labels` as the union of the ticket's current labels (read off the saved container page or fetched ticket) and this repository's ownership tag — a union precisely because `labels` replaces, so the set never drops a label (`docs/spec-write-tracker-mode.md` § Orphan listing). |
| `list_project_statuses` | `mcp__linear__list_issue_statuses` | `team` (required — sourced from `### Linear`.team in CLAUDE.md; on a settings-file tree that sub-section is the generated stub rendered from `task_tracking.linear` in `specs/settings.yaml` and is never edited by hand) | Fetch the full per-team status list scoped to the team bound in `## Task Tracking` § `### Linear`. Output: ordered array of status names verbatim from Linear (preserves casing, whitespace, special chars). Used by `/setup` Step Nb (STE-303) to seed `specs/tracker-config.yaml` with the workspace-bound status vocabulary. The team binding is resolved via `readWorkspaceBinding(claudeMdPath, "linear")` — reject the call with NFR-10 canonical shape when `team` is unresolved (mirrors the create-path silent-landing guard). Pure read; no mutation. |
| `create_milestone` | `mcp__linear__save_milestone` (omit `id` to create) | `project` (required), `name` (required on create) | The op `mintMilestoneLinear` binds as `provider.createMilestone`. Create with the **human title alone** — the canonical `M_<id> — <Title>` name embeds the identifier this very call allocates, so it cannot be sent. The response carries the allocated `id` as a UUID (verified live: creating in project `DPT — Dev Process Toolkit` returned `{"id":"41d5aa02-1fdb-4a32-a339-b59b1ee8438b", "name": …}`), and that `id` is what the milestone identity derives from. Passing `id` UPDATES an existing milestone instead of creating one — never pass it on the mint path. |
| `list_milestones` | `mcp__linear__list_milestones` | `project` (required) | Returns each milestone's `id` and `name`. `mintMilestoneLinear` uses it for the find-before-create leg, and `attachProjectMilestone`'s by-id arm derives each candidate's `id` forward to compare against the token. A row carrying no `id` is SKIPPED on that arm rather than derived from. |
| `list_active_frs` | `mcp__linear__list_issues` | `team`, `project`, `fields: [id, title, labels, description, createdBy, project, team, statusType, completedAt, canceledAt]`, `limit: 250` | The orphan-listing read: `list_issues(team, project, fields: [id, title, labels, description, createdBy, project, team, statusType, completedAt, canceledAt], limit: 250)`, then follow its `cursor` until the response carries `hasNextPage: false`. Save every page verbatim as a JSON file — each page after the first with the cursor it was fetched with added as a top-level `requestCursor`, so a dropped or reordered page shows as a broken chain; the saved pages feed the front doors — `container_ownership.ts` (`list` / `consent`, see `docs/spec-write-tracker-mode.md` § Orphan listing) and probe #49's `tracker_local_reconciliation_drift.ts` — which classify each issue by its labels and refuse a page lacking `labels` or `description` in shared mode, or one carrying an issue from another project or team. An issue whose `statusType` is `completed` or `canceled`, or whose `completedAt` / `canceledAt` is set, is closed: listed, never offered (the closed values are not yet measured live — the live bundles read back only `backlog` and null stamps). Linear milestones are not issues, so no issue on these pages is a container. Pure read; no mutation. |

### Renamed server (`CreateIssue`, `RetrieveEntities`, …)

Linear renamed its MCP tools; a session has either the older set above or the renamed one. **Use the set the session's tool list has.** Every step in this file and in the skills that names an older tool is made on the renamed server with the call in this table. The front doors and the tracker-write hook read both sets; never rewrite an answer of one into the shape of the other, and never mix the two in one listing.

| Step | Older tool | Renamed tool and arguments |
|------|------------|----------------------------|
| Test call, pick the team | `list_teams` | `ListTeams` (`limit: 50`, `skip` until `page.hasMore: false`); the binding records the team's `key` |
| Pick the project | `list_projects` | `ListProjects` with `view: {type: "Team", teamId: <team id>}`, `limit: 50`; raise `skip` by the page's `count` until it reaches `totalCount` (this answer has no `hasMore`) |
| Fetch one ticket (`pull_acs`, claim, release, ownership, import) | `get_issue(id)` | `RetrieveEntities` with `entities: [{type: "Issue", id: <KEY>}]` and `selectByType: {Issue: {identifier: true, title: true, description: true, labels: true, creator: true, project: true, team: true, projectMilestone: true, assignee: true, status: true, statusType: true, startedAt: true, completedAt: true, canceledAt: true, updatedAt: true}}`; one ticket per call when the answer goes into a file |
| Create a ticket | `save_issue` without `id` | `CreateIssue` with `title`, `description`, `team: {key}`, `project: {id}`, `labels: [{name}, …]` and, when the decision has one, `milestone: {id}` — the values of the printed `createPayload` |
| Update a ticket (status, assignee, description, milestone) | `save_issue` with `id` | `UpdateIssue` with `issue: {id: <uuid>}` and only the fields that change: `state: {name: <status>}`, `assignee: {id: <user id>}` (yours from `GetCurrentUser`), `description` as a string, `milestone: {id}` |
| Add or remove one label | `save_issue` with `addLabels` / `removeLabels` | `UpdateIssue` with `labels: [{type: "add"\|"remove", labels: [{name}]}]` |
| Relate tickets | `save_issue` with `relatedTo`, `blocks`, `blockedBy`, `duplicateOf` | `CreateIssue.relationships` or `UpdateIssue.issueRelations`: `[{isRelatedTo\|isBlocking\|isBlockedBy\|isDuplicateOf: <uuid>}]` |
| Comment on a ticket | `save_comment` | `PostComment` with `target: {type: "Issue", id: <uuid>}` and `body` |
| List a project's milestones | `list_milestones(project)` | `RetrieveEntities` with `entities: [{type: "Project", id: <project id>}]` and `selectByType: {Project: {name: true, milestones: {offset: 0, limit: 100, select: {name: true}}}}`; raise `offset` by the page's `count` until `page.hasMore: false` |
| Create a milestone | `save_milestone(project, name)` | `CreateProjectMilestone` with `project: {id}` and `name`; the answer's `projectMilestone.id` is the identifier |
| Search before a create | `list_issues` | `ListIssues` with exactly the arguments `query … --linear-project-id <project id>` prints; raise `skip` by the page's `count` until `page.hasMore: false` |
| List a project's tickets (orphan listing, drift, a release's children) | `list_issues` | `ListIssues` with `view: {type: "Project", projectId}`, `archiveMode: "all"`, `orderBy: "createdAt"`, `orderDirection: "ASC"`, `limit: 50`, `skip` the same way, and `select: {identifier: true, title: true, labels: true, description: true, creator: true, project: true, team: true, projectMilestone: true, statusType: true, completedAt: true, canceledAt: true}` |
| Read the label named by `repo_tag`, the free-form field of `### Linear` in the binding | — | `ListIssueLabels` with `name: <repo_tag>`, `view: {type: "Team", team: {key}}`, `archiveMode: "all"` |
| Check the bug label | `list_issue_labels(name)` | `ListIssueLabels` with `name`, `view: {type: "Team", team: {key}}`, `archiveMode: "all"` and `select: {name: true, isGroup: true, retiredAt: true, archivedAt: true}` |
| Create the `repo_tag` label | `create_issue_label` | `CreateIssueLabel` with `name` |
| `list_project_statuses` | `list_issue_statuses(team)` | `RetrieveEntities` with `entities: [{type: "Team", id: <team id>}]` and `selectByType: {Team: {key: true, issueStates: {offset: 0, limit: 50, select: {name: true, stateType: true}}}}`, read by `offset` until `page.hasMore: false` |

**Pages.** An answer of the renamed server says itself where its page starts and whether more follow (`page: {offset, count, hasMore}`); a `ListProjects` answer has no `hasMore`, and its `totalCount` says it instead. Save one raw answer, or a JSON array of the raw answers in the order they were read, from offset 0 to the last page: the one with `hasMore: false`, or the one whose `offset` and `count` add up to `totalCount`. Add no `requestCursor`. A project's milestones read without `offset` and `limit` come as a plain array that never proves it is whole.

**Ids.** The renamed tools take uuids where the older ones took keys and names. Find the project's id once with `SearchEntities` (or `ListProjects`), then read the project with the milestone read above; read a ticket's id with the fetch above. The tracker-write hook accepts an id only when a non-error answer in this session, on the same server, shows whose it is. These answers make an id known: `RetrieveEntities`, `ListIssues`, `SearchEntities`, `ListIssueLabels`, `CreateIssue`, `UpdateIssue`, `CreateProjectMilestone`, `UpdateProjectMilestone`. A `CreateIssueLabel` or `BulkUpdateIssue` answer does not make an id known: read the entity before you write it. So a new session reads a ticket before it writes it, also when an FR file binds it. Select each field with `true`: a field that was filtered, windowed or cut proves neither a ticket's owner nor a milestone's name, and an older whole read does not count after it. Name teams by `key` and labels by `name`, which need no read. Name a milestone by its id, never as `active`, `current` or `next`.

**The search before a create** follows the four steps of § `upsert_ticket_metadata`, on the fast path and on every retry, with three differences. Before step 1, read the project (its milestones read does it) and, when a `repo_tag` is declared, the `repo_tag` label: the search's label filter compares case, and `decide` refuses without that label's answer. In step 1, add `--linear-project-id <project id>` to `query`; `decide` takes the id from the search itself. In step 3, use `--from-transcript`: a saved empty listing names no project, so a shared repository refuses it.

**Labels on an update.** Remove a label with `removeLabels: [<name>]` on the older tool, or a `remove` operation with that name on the renamed one. Never send a `labels` set to clear one label. In a shared repository the hook refuses an update that takes the repository's own tag off; a person undoes a wrong claim, in Linear.

### Mint and join

**Mint — create, read the identifier back, derive the id, then write the plan file.**
A Linear project milestone is minted in the only order whose values exist at the
moment each is needed — the same order `adapters/jira.md` documents for an Epic,
and for the same reason. `adapters/_shared/src/mint_milestone_linear.ts` performs
steps 1–3; its caller performs step 4. Steps 1–2 are wrapped in a
find-before-create retry on the canonical `1s + 2s + 4s` schedule: a create that
lands in Linear and then times out is FOUND on the retry and reused, never
created a second time. That protection is why a timeout does not mint a
duplicate milestone.

1. Create the milestone with the **human title alone** —
   `mcp__linear__save_milestone(project=<project>, name=<human title>)`, with no
   `id` (passing one updates an existing milestone). The canonical
   `M_<id> — <Title>` name is not available here: it embeds the identifier
   Linear is about to allocate for this very milestone, so ordering it would
   order a value that does not yet exist.
2. **read the identifier back** from the create response, verbatim — the `id`
   field, a UUID.
3. **derive the id** from that identifier via `milestoneIdFromLinearMilestone`
   (`3fa85f64-…` → `M_3fa85f`, the leading six hex): an identifier that will not
   sanitize into a well-formed id refuses rather than yielding a malformed one.
4. (caller) write the plan file at `specs/plan/M_<6-hex>.md` and bind each FR
   with `milestone: M_<6-hex>` frontmatter.

**Joining, never minting.** A repo joining a milestone another repo already
minted calls the mint with `{ join: true }`. Its find leg compares titles after
normalizing whitespace and case: exactly one match joins that milestone, two or
more refuse and name every candidate with its identifier, and no match — or a
provider carrying no `listMilestones` — refuses instead of creating. A join
never creates. The toolkit makes every other mint with the approved decision of
`resolve_milestone_identity.ts` as `expect`, so it performs that act or refuses; only a bare mint with neither option still finds by title. A decision printed with `default=forbidden` (a listing of exactly 50 milestones, possibly capped) also prints `options=` — ``Create `<title>` `` / ``Skip `<title>` `` — and in a shared repository the tracker-write hook permits the `save_milestone` create only after an `AskUserQuestion` offering those labels was answered exactly ``Create `<title>` `` after the decision.

**Re-list before a container create.** A create decision goes stale the moment another repository mints the same milestone. In a shared repository the tracker-write hook therefore permits a `save_milestone` create only when, after the permitting decision, the session re-listed the project's milestones with `list_milestones` for the create's project — every row carrying a `name` — and sent the create within 120 s of that listing. A milestone of the create's title in that listing refuses the create by its id: join it instead. An answer of exactly 50 milestones may be capped and never proves absence; only an answered ``Create `<title>` `` consent on the decision permits a create over it. The hook makes no tracker call; it reads what the transcript recorded.

The milestone KEEPS the human title — it is never renamed to the canonical form.
That is deliberate and is why the binding above matches by KEY: once the identity
is derived from the identifier, the milestone's name and the plan heading can
never be byte-equal again, so a name comparison could only ever fail.

### Silent no-op trap (FR-67 AC-67.2)

`mcp__linear__save_issue` accepts *any* keys in its input and returns a
successful-looking response even when the keys it received are unknown —
the server echoes the pre-call state and never mutates the ticket. There
is no validation error.

Dogfooded 2026-04-22 during `/implement FR-57 FR-58`: `claimLock`'s
first attempt passed `status: "In Progress"` + `assigneeEmail: "..."`.
The response echoed the pre-call `updatedAt` and `status: "Backlog"`;
the session falsely believed the transition landed.

**Rule for every `save_issue` caller:** after the call, re-fetch the
ticket via `mcp__linear__get_issue` (or the returned payload) and assert
that at least one of `updatedAt` / `startedAt` / `completedAt` advanced
past the pre-call value before treating the call as successful. If none
advanced, the write was silently no-op'd — treat it as a hard failure
and surface an NFR-10 canonical-shape error.

**Missing `project` on create is a silent landing failure.**
Linear's `mcp__linear__save_issue` requires `team` (the call fails loudly
without it) but treats `project` as optional. A create call that omits
`project` succeeds — the ticket lands in the team's default view, outside
the user's expected project board. The adapter MUST read `### Linear`.project
from `CLAUDE.md` (on a settings-file tree, the generated stub) via `readWorkspaceBinding` and
forward it as the `project` field. If neither the call argument nor the
sub-section value is available, **reject the create** with NFR-10 canonical
shape rather than silently landing in the no-project default. Discovered
2026-04-27 when newly created tickets landed outside the user's project
board because the adapter dropped the missing-project signal.

`adapters/_shared/src/tracker_provider.ts` encodes this as
`TrackerWriteNoOpError`; `TrackerProvider.claimLock` and
`TrackerProvider.releaseLock` perform the post-call `updatedAt` check
automatically. Adapter driver implementations MUST populate
`TicketStatusSummary.updatedAt` so the guard can fire — see
`docs/tracker-adapters.md` § Silent no-op trap for the cross-adapter
pattern.

### claimLock-skipped trap

Symmetric trap on the release side. If `/implement` Phase 1 step 0.c
(`Provider.claimLock`) is skipped — either by a manual invocation that
started later than entry, or by a session that resumed mid-run without
the claim firing — the ticket stays in `Backlog` while implementation
proceeds. At Phase 4 Close, a naive `releaseLock` would call
`transitionStatus('done')` and leap `Backlog → Done`, skipping
`In Progress` entirely (no `startedAt` ever set on the Linear ticket —
the silent failure mode the per-FR claim runbook closes).

`TrackerProvider.releaseLock` now re-fetches the ticket's current status
before `transitionStatus` and asserts the pre-state is `"in_progress"`.
Any other pre-state (`backlog`, `unstarted`, `cancelled`, `done`,
`completed`) raises `TrackerReleaseLockPreconditionError` without calling
`transitionStatus`. Complement to the post-write `TrackerWriteNoOpError`:
pre-write asserts the ticket is in the expected state, post-write asserts
the write landed. Both layers together make `releaseLock` fail-closed.

No extra MCP call — the pre-state check reuses the `getTicketStatus`
fetch that the post-write `updatedAt` guard already does (NFR-8 call
budget preserved). The error carries the ticket ref, tracker key, and
observed status; operators fix either by transitioning the ticket to
`In Progress` manually or by rerunning `/implement` from Phase 1 so
`claimLock` fires.

## Operations

### `pull_acs(ticket_id) → AcList`

1. Call `mcp__linear__get_issue(id=ticket_id)`.
2. Extract the full description blob.
3. Pipe the blob through `stripLinearACFences` (`adapters/linear/src/format_description.ts`) — strips backtick-wrapped AC prefixes and legacy `<issue id>` auto-link wrappers in the AC-prefix shape, leaving bare issue references in prose untouched.
4. Pipe the stripped blob through `bun run adapters/linear/src/normalize.ts`
   (stdin = full blob, stdout = canonical-form `## Acceptance Criteria`
   block; empty string if no AC section).
4. Parse the normalized block into Schema N `AcceptanceCriterion[]`:
   - Each canonical line matches `^(?<indent>\s*)- \[(?<state>[ x])\] (?<text>.*)$`.
   - `id` is the leading `AC-X.Y` token in `text` when present; otherwise
     assign an adapter-local `linear-<n>` id (the mirror in
     `specs/requirements.md` is canonical for ID semantics — Path B).
   - `completed = state === "x"`.
5. If the parsed list is empty, fail the skill with NFR-10 canonical shape
   (`"No acceptance criteria found in ticket <ID>"`, Remedy, Context) per
   AC-35.4. Never silently proceed on empty.

### `push_ac_toggle(ticket_id, ac_id, state) → void`

1. `mcp__linear__get_issue(id=ticket_id)` to read the current description.
2. Pipe through `normalize.ts` to get the canonical block.
3. Toggle the single bullet whose `id` matches `ac_id`; leave all other
   bullets byte-identical to the canonical form (semantic markdown diff —
   AC-37.5).
4. Reassemble the full description: preamble + canonical block + suffix.
5. `mcp__linear__save_issue(id=ticket_id, description=<new body>)`.
6. On Linear's server-side re-normalization round-trip, the canonical form
   is a fixpoint (AC-39.6); `pull_acs` immediately after push returns the
   same list.

### `transition_status(ticket_id, status) → void`

1. Resolve the target status name: look up `status_mapping[status]` (e.g.,
   `in_review → "In Review"`). No team.states lookup is needed — Linear's
   `save_issue` accepts the state name directly via the `state` parameter.
2. `mcp__linear__save_issue(id=ticket_id, state=<resolved name>)`. **Never
   pass `stateId` or `status`** — Linear silently ignores unknown keys
   (§ Silent no-op trap). Callers MUST verify `updatedAt`/`startedAt`
   advanced before treating the call as successful.
3. Unknown `status` values fail with NFR-10 canonical shape.

### `upsert_ticket_metadata(ticket_id_or_null, title, description, team?, project?, labels?) → ticket_id`

**Backtick-wrap AC prefixes on emit.** Before passing `description` to `mcp__linear__save_issue`, run `formatLinearDescription(description)` from `adapters/linear/src/format_description.ts` to wrap AC prefixes in inline-code fences. Linear's auto-linker treats backticked tokens as literal code and skips them, so the round-trip stays byte-identical after the pull-side strip. Idempotent — applying twice is a no-op. Linear-only; Jira / custom adapters do not auto-link, so wrapping there would be cosmetic noise.

**Emit acceptance criteria as task-list checkboxes.** In the same push composition, also run `checkboxifyLinearACs(description)` from `adapters/linear/src/format_description.ts` so every criterion inside the `## Acceptance Criteria` section lands as `- [ ] <text>` rather than a plain `- <text>` bullet. Linear only renders a native, togglable box when the source line carries task-list syntax, so without this transform `pull_acs` has no box to read and `push_ac_toggle` has no box to flip. The transform is scoped to that section (it stops at the next `#`..`###` heading; bullets elsewhere and bodies with no AC section are returned byte-identical) and is idempotent — an existing box is canonicalized rather than left as-is, and whatever checked state the input body already carries is preserved. That preservation is a property of the input, not a promise about re-syncing: the update path above re-renders the description from `{fr_body}`, and an FR file carries plain `- AC-<id>.<n>:` bullets with no checkbox state at all, so a re-render from the FR file supplies no state to preserve and every criterion comes back unchecked — operator toggles set in Linear ARE reset by that path, and `push_ac_toggle` is the surface that writes a toggle back durably. Canonicalization matters because GFM only treats a bullet as a task-list marker when there is exactly one character between the brackets: slack forms such as `- [x ]`, `- [ x]` or `- [  ]` — which the pull-side `normalize` accepts — would otherwise reach Linear as literal text with no togglable box. The push side is the last writer before the description is saved, so it emits `- [x] ` / `- [ ] ` (indent preserved, marker canonicalized to `-`); already-canonical lines come back byte-identical. It commutes with `formatLinearDescription`, so composition order does not matter: the checkbox is a line prefix while the fences wrap the AC-ID token. Linear-only; Jira / custom adapters do not call it.


1. If `ticket_id_or_null === null`:
   - Resolve `team` and `project` per the workspace binding contract: if
     not passed by the caller, read them from `### Linear` in CLAUDE.md (the generated stub of `specs/settings.yaml` on a settings-file tree) via
     `readWorkspaceBinding(claudeMdPath, "linear")`. Reject the call with
     NFR-10 canonical shape if either is unresolved (the silent-landing
     trap is the precise failure mode this guards against).
   - Resolve `labels` per the same workspace binding contract:
     if not passed by the caller, read `default_labels` from `### Linear`
     via `readWorkspaceBinding(...)` (parsed as `defaultLabels: string[]`).
     Empty array or absent key ⇒ no `labels` field is forwarded; the
     create call lands without labels and Linear's per-team default
     labelling applies.
   - **Pre-create idempotency probe (single-shot fast path) — the decision
     is a command, not prose.** Before the create call fires, run these four
     steps in order, passing the milestone container
     (`--linear-milestone <milestone id>`, when it is already known)
     identically to both commands. This is the same fast path in an
     undeclared and a shared-mode (`repo_tag` declared) repository; only
     what `query` prints and what `decide` refuses differ.

     1. `bun run ${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/create_idempotency_probe.ts query <projectRoot> --title <title> [--linear-milestone <id>]`
        (on the renamed server also `--linear-project-id <project id>`)
        — prints ONE JSON line: the `mcp__linear__list_issues` arguments
        object itself (`team`, `project`, `label` = the binding's
        `repo_tag` when one is declared, `fields`, `limit`). It reads
        `### Linear`.`repo_tag` (a free-form sub-section field, parsed like
        `default_labels`) from the binding itself (no tag is ever
        passed by hand) and refuses, non-zero, a tag the create would not
        forward.
     2. `mcp__linear__list_issues` with exactly those arguments, following
        the top-level `cursor` page by page until `hasNextPage: false`
        (renamed: `ListIssues`, raising `skip` until `page.hasMore: false`).
     3. In a session, `create_idempotency_probe.ts decide` takes `--from-transcript <transcript_path> <tool_use_id>...` in place of the page files:
        the `transcript_path` from the hook payload, then the `tool_use` id
        of every search call, in page order.
        Outside a session, save every returned page verbatim as a JSON file (each page after the first with its `requestCursor`, the cursor it was fetched with), then
        `bun run ${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/create_idempotency_probe.ts decide <projectRoot> <page.json>... --title <title> [--linear-milestone <id>] --attempt fast`
        — either form prints ONE JSON line `{ outcome, key?, reason?, capability?, createPayload? }`.
        Run it as ONE plain command (no `cd … &&`, `;`, pipe or redirection):
        in a shared repository the tracker-write gate ignores the receipt of
        any other shape. A title with a backtick, `$` or `\` goes in a file
        passed as `--title-file <path>` in place of `--title <title>`.
     4. Act on `outcome` and nothing else: `reused` → return `key`, no
        write; `refused` → stop and surface `tracker_idempotency_uncertain`
        with `reason`; `create` → the `mcp__linear__save_issue` create
        below, from the printed `createPayload`. A `dpt-receipt:` line,
        printed in a shared repository, names the receipt the decision
        wrote.

     **The cap.** A page set whose last page still reports
     `hasNextPage: true` after cursor pagination has reached the cap: the
     ticket has NOT been proven absent, and `decide` refuses it as
     uncertainty rather than a miss.
   - `mcp__linear__save_issue(team=<resolved>, project=<resolved>, title, description=<rendered template>, labels=<resolved or omitted>)` (create: omit `id`),
     carrying the `createPayload`'s `labels` and, when present, its
     `milestone` — so the new ticket lands already inside its milestone
     container and a retry can find it. Create only on a `create` decision.
   - Capture the returned issue ID.
2. Else:
   - `mcp__linear__save_issue(id=ticket_id_or_null, title, description=<rendered template>)` (update: pass `id`). `team` / `project` /
     `labels` are **not** forwarded on update — once a ticket is bound to a
     workspace, reassignment requires explicit operator intent.
3. When setting the assignee, pass `assignee` (accepts ID, name, email, or
   `"me"`). **Never pass `assigneeId` or `assigneeEmail`** — Linear
   silently ignores unknown keys (§ Silent no-op trap).
4. Render `ticket_description_template` with `{fr_body}` = full FR
   description body and `{tracker_id}` = the FR's Linear ticket ID (e.g.
   `LIN-67`). The back-link line `Source: specs/frs/{tracker_id}.md` is
   mandatory and routes readers to the file-per-FR spec file. The legacy
   `{fr_anchor}` variable + `specs/requirements.md#...` path has been
   retired — the v1 monolithic-requirements layout has no v2 equivalent.
   On a new issue `{tracker_id}` is rendered on the post-create update,
   not on the create: the ID is unknown at create time, so the create
   carries the FR body and the update that follows it re-renders the
   description with the returned ID substituted.
5. Return the issue ID. After the call, the `TrackerProvider` post-write
   guard verifies `updatedAt` advanced; a silent no-op raises
   `TrackerWriteNoOpError`.

### `attach_project_milestone(ticket_id, milestone_name) → void`

Idempotent binding from a Linear issue to a project milestone named by the local plan-file milestone heading. What that heading's leading token *matches on* differs per arm — the identifier-keyed arm joins on the milestone's Linear identifier, never on its name (steps 2-4 below). Implemented by `attachProjectMilestone(provider, project, milestoneName, ticketId)` in `adapters/_shared/src/attach_project_milestone.ts`; called by `/implement` Phase 1 step 0.e when the adapter declares `project_milestone: true` (see frontmatter above). Procedure:

0. **Read the ticket first** via `mcp__linear__get_issue(id=ticket_id)` (STE-611). When it is already bound to this milestone (`milestoneBindingPresent`), stop: no enumeration and no write. The steps below run only for an unbound ticket, and the container is found by `resolveAttachTarget` — the same find leg the attach front door runs before any create.
1. List milestones in `project` via `mcp__linear__list_milestones`.
2. **Numeric `M<N>` arm only** — if `milestone_name` is absent from the list, create it via `mcp__linear__save_milestone(project, name=milestone_name)`. On the identifier-keyed arm a token with no matching milestone is *refused* (`MilestoneObjectNotFoundError`), never created: a freshly minted milestone gets a fresh identifier that can never derive back to the token.
3. Attach the ticket via `mcp__linear__save_issue(id=ticket_id, milestone=…)`. The tool schema documents this parameter as **"Milestone name or ID"** — both forms are accepted, and the arm decides which one is sent:
   - **Identifier-keyed token** (`M_<6 hex>`, derived from the milestone's own Linear identifier): send the matched milestone's **identifier**. If a workspace rejects the identifier form, the adapter retries the same write once with the matched milestone's own `name` — the single `mcp__linear__list_milestones` lookup from step 1 serves both attempts, so the fallback never re-enumerates.
   - **Grandfathered numeric token** (`M<N>`): send the milestone **name**, byte-equal to the canonical plan-file heading.

   Linear silently dropping `milestone:` would cause `getIssue` to round-trip `projectMilestone == null`; the post-write verify catches the silent no-op (FR-67 pattern).
4. Re-fetch via `mcp__linear__get_issue(id=ticket_id)` and verify — the check differs per arm. Identifier-keyed: re-derive the token from the read-back `projectMilestone.id` and assert it equals the token (a name-only assertion would accept a silent swap that kept the name and changed the milestone). Numeric: assert `projectMilestone.name === milestone_name`. Mismatch → raise `MilestoneAttachmentError` (NFR-10 canonical shape).

**Capability-gap surfacing in FR `## Notes` (STE-194).** When the adapter cannot attach (e.g., Linear project starts with zero milestones and the smoke driver has not seeded one), `/spec-write` declares the gap by writing the canonical `milestone_attach_unavailable` capability key into the new FR's `## Notes` section (per `skills/spec-write/SKILL.md` § Step 7's capability-key map). `/gate-check` probe #26 (`tracker-project-milestone-attached`) reads the same token from `## Notes` and downgrades the missing-binding outcome from GATE FAILED to ADVISORY (see `skills/gate-check/SKILL.md` § probe #26 decision table). The round-trip — write the token in spec-write, read the token in gate-check — keeps the audit trail visible without false-positive gate failures on intentional capability gaps.

> **Symmetric note (Gateway-Timeout idempotency hardening).** Linear's
> `save_issue` shares the same Gateway-Timeout class of failure mode as
> Jira's `createJiraIssue` — the Linear MCP can return a network-error
> response while the server-side write has already landed. Smoke #6
> surfaced the defect on Jira only, but the mitigation applies to both
> adapters: on a network error during create, retry the idempotency probe
> with backoff (`1s + 2s + 4s`, three attempts via
> `mcp__linear__list_issues`) before deciding anything.
>
> **Never join on `query`.** `mcp__linear__list_issues`' `query` parameter
> is a **ranked relevance search** over an issue's **title or description**
> — it scores and orders, it does not filter, so it must
> **never be joined on**. Measured read-only:
> `list_issues(query="Reward banner", team=STE)`
> returned nine issues and not one of their titles carried that string; an
> exact-title query returned the intended issue at rank 1 *plus* nine
> unrelated titles with `hasNextPage: true`. A naive "first hit wins" read
> does not merely duplicate — it mis-binds this repo's FR onto an
> unrelated ticket, and every later write lands on someone else's issue.
>
> **Narrow with the structured parameters instead.** Build the probe as
> conjuncts from `mcp__linear__list_issues`' own typed parameters, in this
> order:
>
> - `team` — the team bound in `### Linear`;
> - `project` — the project bound in `### Linear`;
> - `label` — the repo tag, when `### Linear`.`repo_tag` is declared (a
>   free-form `### Linear` sub-section field, parsed like `default_labels`).
>
> The milestone container is never a search argument: `decide` checks each
> candidate's milestone id client-side against `--linear-milestone`.
>
> **Every retry attempt runs the same four steps.** For attempt `N` of
> three (`retry-1`, `retry-2`, `retry-3`), after that attempt's wait:
>
> 1. `bun run ${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/create_idempotency_probe.ts query <projectRoot> --title <title> [--linear-milestone <id>]`
>    (on the renamed server also `--linear-project-id <project id>`);
> 2. `mcp__linear__list_issues` with the printed arguments, cursor-paginated
>    to `hasNextPage: false` (renamed: `ListIssues`, by `skip` to
>    `page.hasMore: false`);
> 3. in a session, `create_idempotency_probe.ts decide` takes
>    `--from-transcript <transcript_path> <tool_use_id>...` in place of the
>    page files (the `transcript_path` from the hook payload, then this
>    attempt's search call ids, in page order); outside a session, save
>    the page(s), then
>    `bun run ${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/create_idempotency_probe.ts decide <projectRoot> <page.json>... --title <title> [--linear-milestone <id>] --attempt retry-<N>`;
> 4. act on `outcome`: `reused` → return `key`; `miss` (attempts 1-2 only)
>    → wait and run the next attempt; `refused` → stop with
>    `tracker_idempotency_uncertain`; `create` (attempt 3 only, no
>    `repo_tag` declared) → one `mcp__linear__save_issue` create from the
>    printed `createPayload`, plus the warning row below.
>
> In a shared repository a create decision authorises one create call: a
> create that times out again goes back through `decide`, never straight
> to a second create.
>
> **The parameters narrow the page; the client decides the join.** A
> non-empty page is NOT a hit. `decide` compares each candidate's `title`
> against `title` under the ONE normalizer, `normalizeTitleForCompare`
> (trim, collapse ASCII space runs, fold en/em dashes and NBSP, drop a
> heading anchor), and joins only on that — never re-derive it by hand.
>
> **A candidate that fails a conjunct the arguments carried refuses the
> page.** `list_issues` filtered on this repository's tag never returns a
> sibling's differently-tagged issue, so one on the page means the page came
> from some other search: `decide` refuses it as `page-violates-query` with
> `tracker_idempotency_uncertain`. Re-run the listing `query` printed, and
> never join or create beside it.
>
> **A page that reaches the cap is uncertainty, not a miss.** The cap is
> reached when the last page still reports `hasNextPage: true` after
> cursor pagination; the ticket has NOT been proven absent — do not create
> on it, surface `tracker_idempotency_uncertain` instead.
>
> **If all three attempts miss, the fall-through splits on the repo tag.**
>
> A capped page is uncertainty and OUTRANKS the split below: it never reaches
> a create, whether or not a tag is declared. On an UNCAPPED page:
>
> - **No repo tag declared** — today's behaviour, unchanged: fall through
>   to a fresh `save_issue` create AND surface a
>   `tracker_idempotency_uncertain` warning row in /spec-write Step 7 (same
>   canonical capability key as Jira).
> - **Repo tag declared** — do NOT create. Refuse in NFR-10 canonical
>   shape, naming the `title`, the container conjuncts and the repo tag
>   that were searched. On a shared board a spurious refusal costs one
>   re-run; a spurious create costs a ticket nobody can delete.
>
> See `adapters/jira.md` § `upsert_ticket_metadata` for the full schedule
> and rationale.

## Helper: `normalize.ts`

Pure function over text (Schema P):

- CRLF → LF
- Trailing whitespace per line stripped
- Bullet syntax canonicalized (`- [ ] `, `- [x] ` with exact spacing)
- Non-AC preamble / trailing headings excluded from output
- Idempotent: `normalize(normalize(x)) === normalize(x)` for all inputs
- No network; no auth; JSON stdin not required (the helper takes a raw
  description blob)

Run the unit tests with `bun test adapters/linear/src/normalize.test.ts`.
