# `/spec-write` Tracker Mode Flow

> See `docs/layout-reference.md` — canonical authority on FR file shape (per-FR file path, AC-prefix derivation, `## Acceptance Criteria` section).

Detailed tracker-mode procedures for `/spec-write`. Pointed at from
`skills/spec-write/SKILL.md` step 0 to keep the skill under NFR-1.

In `mode: none`, this document is unused.

## Tracker ID Assignment Order

**Rule:** create the tracker ticket **first**, read the returned ID, substitute the placeholder globally, **then** write the FR file. **Never guess** the next sequential tracker number.

The order is load-bearing. Trackers skip cancelled numbers, renumber across workspace renames, and allocate IDs atomically on ticket creation — an implementer's guess ("`<TKR>-NN` was last, so the next is `<TKR>-NN+1`") can be wrong silently, and the misalignment ships into every downstream artifact (AC prefixes, filename, plan-file row, every prose cross-reference).

### Concrete flow

1. **Draft with placeholder.** Use `<tracker-id>` (or adapter-specific rendering — `STE-<N>` for Linear, `PROJ-<N>` for Jira) throughout the draft:
   - AC lines: `AC-<tracker-id>.1`, `AC-<tracker-id>.2`, …
   - Filename: `<tracker-id>.md`
   - Plan-file table row: `| <tracker-id> | Title | <tracker>:<tracker-id> |`
   - Prose cross-references: `"closes <tracker-id>"`, `"supersedes <tracker-id>"`
2. **Create the tracker ticket.** Call `Provider.sync(spec)` → `upsertTicketMetadata(null, …)`. **Workspace binding.** Before invoking, call `readWorkspaceBinding(claudeMdPath, "linear" | "jira")` from `adapters/_shared/src/workspace_binding.ts` and pass `team` + `project` + `defaultLabels` into the call so the new ticket lands on the correct project board with the configured labels. Linear adapter rejects creates that lack `project` per the silent-landing trap; Jira adapter rejects creates that lack `project` per the Jira API requirement. **Labels** are optional and forwarded only when `defaultLabels` is populated (Linear → `save_issue.labels`, or `CreateIssue.labels` by name; Jira → `createJiraIssue.additional_fields.labels` on v1, the top-level `labels` input on v2). The tracker allocator returns the real ID (e.g., `<TKR>-NN`).
3. **Substitute globally.** Replace every `<tracker-id>` with the returned ID in one pass.
4. **Write the FR file.** Only after substitution completes — the file on disk never contains a placeholder.
5. **Re-sync the ticket.** Call `Provider.sync(spec)` again. With its `tracker:` binding the FR is now an update of the returned key, which sends title and description — the substituted AC ids and the back-link rendered with the real key — and, since the re-sync passes no labels on the spec, leaves labels untouched. Without this step the ticket keeps the placeholder-era description written at create time.

### Worked example

Draft AC line: `AC-<tracker-id>.1: releaseLock asserts pre-state in_progress`

Linear assigns the next free ID (let's call it `<TKR>-NN`) on save.

Final AC line in file: `AC-<TKR>-NN.1: releaseLock asserts pre-state in_progress`
Filename: `specs/frs/<TKR>-NN.md`
Plan row: `| <TKR>-NN | Hide full 26-char ULIDs | linear:<TKR>-NN |`

### Mode: none exemption

Mode: none projects mint the short-ULID tail locally (collision-proof by Crockford Base32 randomness + scan). No tracker allocator, no race. The placeholder rule is tracker-mode only.

## Post-save behavior (tracker mode)

After each AC-list save in `specs/frs/<tracker-id>.md`'s
`## Acceptance Criteria` section:

1. Resolve the ticket-id for the edited FR directly from the filename
   (`<tracker-id>.md`) — the filename IS the binding, no separate
   traceability matrix is consulted. If the FR is brand-new and the
   filename still carries the `<tracker-id>` placeholder, prompt the
   user for a fresh `upsert_ticket_metadata(null, ...)` invocation that
   creates the ticket and substitutes the returned ID per the
   placeholder rule above.
2. Run ticket-binding confirmation per `docs/ticket-binding.md`.
3. Call `pull_acs(ticket_id)` — fresh fetch, just like `/implement` does.
4. Classify the local AC list vs the tracker AC list via the bidirectional
   diff classifier (`adapters/_shared/src/classify_diff.ts`). Full procedure
   in `docs/ac-sync.md`.
5. If any AC is non-`identical`, surface the Schema K diff and run the
   per-AC prompt loop. **Cancel aborts the save** — local changes revert
   to the in-memory draft state (the user re-decides).
6. On resolution (including `all identical` fast path), call
   `upsert_ticket_metadata(ticket_id, title, <rebuilt description>)` to
   push the converged state to the tracker.
   `git log` captures the sync event via the commit; no separate audit
   trail is written.

`/spec-write` on a brand-new FR (no ticket bound yet) skips steps 1–5 and
goes straight to `upsert_ticket_metadata(null, title, description)` to
mint a new ticket; the returned ID becomes the FR filename
(`specs/frs/<tracker-id>.md`) — the filename IS the binding (no
separate traceability matrix is maintained). Once the FR file is
written, it re-syncs the ticket with one more `Provider.sync(spec)` —
an update of the returned key that sends title and description (the
substituted AC ids, the real back-link) and, carrying no labels on the spec, leaves labels untouched.

## Cancel semantics

- **During diff/resolve cancel (step 5):** local draft stays in memory;
  tracker untouched. User can retry or abandon.
- **During mint-new cancel:** no `upsert_ticket_metadata` call; no FR
  file is written to disk (the draft stays in memory — cancel here means
  "don't push to tracker, don't land the file yet").

## Orphan listing

`/spec-write` § 0.5 never improvises the tracker-orphan list. Fetch the
container with the adapter's `list_active_frs` read (see `adapters/jira.md`
and `adapters/linear.md`), save every page verbatim as a JSON file, then run:

```bash
bun run ${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/container_ownership.ts list <projectRoot> <page.json>...
```

Page fields the listing needs:

- **Jira** (`searchJiraIssuesUsingJql`, paginated to `isLast: true`): `key`,
  `summary`, `issuetype`, `labels`, `description`, `creator`, `project`,
  `status` (its `statusCategory.key` `done` marks the ticket closed). On v2, also pass `view: "full"`:
  the compact default carries no `project`.
- **Linear** (`list_issues`, cursor followed to `hasNextPage: false`, or
  `ListIssues`, `skip` raised to `page.hasMore: false`): `id` / `identifier`,
  `title`, `labels`, `description`, `createdBy` (`creator` on `ListIssues`),
  `project`, `team`, `statusType`, `completedAt`, `canceledAt` (a
  `completed` / `canceled` status type, or either timestamp set, marks the
  issue closed; the closed values are not yet measured live).

A repository that declares a shared tracker refuses a page whose ticket lacks
`labels` or `description`, naming the file or the key; a missing or non-JSON
page file refuses too, and nothing is listed from a page that failed to parse.
It also refuses a page carrying a ticket from another Jira project (or another
Linear project or team), naming the ticket, its project and the bound one:
nothing is listed, consented or imported from that read.

The listing prints one table row per unbound ticket — `Key`, `Class`, `Owner`
(the creator), `Toolkit-written` (the `Source: specs/frs/<key>.md` back-link,
reported only; it is not ownership evidence) and `Title` — then a `summary:`
line counting every class, the excluded ones included. Classes: `ours` (carries
this repository's `repo_tag`), `unowned` (no owner label — hand-filed, or a
client too old to tag), `sibling` (another repository's label — a
`milestone-` label, a label the toolkit itself writes such as
`needs-technical-review`, and this repository's default labels are not) and
`container` (a Jira Epic or any hierarchy level above the FR). `sibling` and
`container` tickets are counted and never offered. A closed ticket keeps its
class, is marked `(closed)` in the `Class` column, is counted as
`closed=<n> (not offered)` on the summary line, and is never offered. A ticket
an archived FR binds counts as `bound`, like an active binding. Each offerable
ticket gets one line carrying the two option labels to show verbatim:

```
options: Import <KEY> | Skip <KEY>
```

The tracker-write hook counts an `Import <KEY>` answer only when the question's own text names the ticket key (options alone do not count), and the latest such answer before the write governs.
On an explicit `Import <KEY>` answer, record consent before the import:

```bash
bun run ${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/container_ownership.ts consent <projectRoot> <KEY> <page.json>...
```

`consent` re-classifies the same pages and, in a shared repository, writes an
`import` receipt for an `ours` or `unowned` key only; it refuses a `sibling`,
`container`, closed or unlisted key, or a foreign-project page, with nothing
written. An undeclared repository
writes no receipt.

Then hand the same saved pages to the import as its ownership context,
`importFromTracker(trackerKey, trackerId, provider, specsDir, promptMilestone,
{ projectRoot, pages })`. With the pages, a `sibling` or `container` key
refuses before any write. Importing an `unowned` ticket claims it: the sync
adds this repository's tag to the labels the page shows, so the sibling's next
listing classifies it `sibling`. In a shared repository, a page that lacks the
ticket or its `labels` refuses rather than risk a label set that drops a
label. Where the tag write never lands, probe #49's `bound-ticket-untagged`
row names the ticket.

## MCP call budget (NFR-8)

Per FR save: at most **1** MCP call (`upsert_ticket_metadata`, ≤ 1 per
spec). The additional `pull_acs` in step 3 is shared with the same skill's
pre-flight work and counts toward the 2-call `/implement` budget in
sessions where `/spec-write` chains into `/implement`.
