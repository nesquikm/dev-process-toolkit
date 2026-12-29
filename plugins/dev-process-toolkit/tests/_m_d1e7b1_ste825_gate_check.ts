/**
 * STE-825 (M_d1e7b1) — the one probe #14 edit to skills/gate-check/SKILL.md, as exact bytes.
 *
 * AC-STE-825.3 adds the not-started row to probe #14's truth table (one new line, so every line
 * from old line 62 on moves down by one) and rewrites three of the probe's own lines in place.
 * Freeze and byte-identity guards over this file admit exactly this edit through undoSte825():
 * it reverts the three lines and drops the row only where each sits byte-for-byte, so any other
 * change to the file, or this edit drifting, still fails the guard that applies it.
 *
 * Amended by AC-STE-825.3 (M_d1e7b1)
 */
import { undoSte929 } from "./_m_29ab3f_ste929_clause"; // Amended by AC-STE-929.3 (M_29ab3f)

/** 1-based line of the inserted truth-table row in the current file. */
export const STE_825_ROW_LINE = 62;
export const STE_825_ROW = "    | active    | initial       | any          | no checked task names the FR; no lock; no started evidence | any | **pass** (not started carve-out) |";

/** The in-place rewrites: current 1-based line, bytes before, bytes after. */
export const STE_825_EDITS: ReadonlyArray<{ line: number; before: string; after: string }> = [
  { line: 52, before: "14. **Ticket-state drift — active side** — mirrors probe #8 symmetrically with two carve-outs. For every FR file under `specs/frs/*.md` (excluding `archive/**`) whose frontmatter has `status: active` AND a non-null `tracker.<key>` binding, resolve `Provider` once (same rule as `/implement` / probe #8) and call `Provider.getTicketStatus(<tracker-ref>)`. Then read the FR's milestone plan state via `readPlanTaskState(specsDir, milestone)` from `adapters/_shared/src/plan_task_state.ts` and decide via `activeTicketDriftPasses(summary, planTaskState, statusMapping, currentUser)` from `adapters/_shared/src/active_ticket_drift_predicate.ts`. The composed predicate passes if (a) the ticket is in the `status_mapping.in_progress` lane AND `assignee == currentUser`, OR (b) the **single-FR-clean (STE-151)** exemption applies — ticket=done, plan=active, plan has at least one `[ ]` task remaining, OR (c) the **fully-checked-single-FR (STE-180)** exemption applies — ticket=done, plan=active, plan has zero `[ ]` tasks AND at least one task total. Both exemptions recognise the canonical mid-canonical-chain state where `/implement <FR-id>` Phase 4 Close transitioned the ticket to **Done** but the FR file intentionally stays `status: active` per the milestone-bulk-archive design (`skills/implement/SKILL.md` § Invocation forms). Truth table:", after: "14. **Ticket-state drift — active side** — mirrors probe #8 symmetrically with three carve-outs. For every FR file under `specs/frs/*.md` (excluding `archive/**`) whose frontmatter has `status: active` AND a non-null `tracker.<key>` binding, resolve `Provider` once (same rule as `/implement` / probe #8) and call `Provider.getTicketStatus(<tracker-ref>)`. Then read the FR's milestone plan state via `readPlanTaskState(specsDir, milestone)` from `adapters/_shared/src/plan_task_state.ts` and decide via `activeTicketDriftPasses(summary, planTaskState, statusMapping, currentUser, frRef?)` from `adapters/_shared/src/active_ticket_drift_predicate.ts`. The composed predicate passes if (a) the ticket is in the `status_mapping.in_progress` lane AND `assignee == currentUser`, OR (b) the **single-FR-clean (STE-151)** exemption applies — ticket=done, plan=active, plan has at least one `[ ]` task remaining, OR (c) the **fully-checked-single-FR (STE-180)** exemption applies — ticket=done, plan=active, plan has zero `[ ]` tasks AND at least one task total, OR (d) the **not-started** exemption applies — ticket in the `status_mapping.initial` lane, no checked plan task (`[x]` or `[X]`) names the FR's tracker id, no `.dpt/locks/` entry names it, and nothing shows the work began (`frRef` carries that id, the FR's own `id:` when it has one, `readLockIds(projectRoot)` from `lock.ts`, and `startedBy` from `workStartedEvidence(projectRoot, trackerId, frId)` in `fr_work_started.ts`: a run-start ledger row of `/implement` or `/tdd` naming the FR, or a commit on HEAD or a local branch naming the tracker id, in any letter case, that touches a path outside `specs/`, and a history git cannot read, or a directory git does not know, counts as begun; a lock filed under either id names the FR; without `frRef` or its `startedBy` list (d) never fires). Exemptions (b) and (c) recognise the canonical mid-canonical-chain state where `/implement <FR-id>` Phase 4 Close transitioned the ticket to **Done** but the FR file intentionally stays `status: active` per the milestone-bulk-archive design (`skills/implement/SKILL.md` § Invocation forms). Truth table:" },
  { line: 66, before: "    **Advisory (STE-180 carve-out only).** When the fully-checked branch fires, render exactly this advisory line in the gate-check report (severity = note, NOT GATE FAILED): `M<N> plan fully checked but not archived — run /spec-archive M<N> or /implement M<N> to close`. The probe returns `{ ok: true, advisory: { kind: \"milestone_ready_to_close\", milestone: \"M<N>\" } }` and the renderer formats it; carve-out provenance is logged via `carve_out: fully_checked_milestone` (vs. STE-151's `carve_out: partial_milestone`). One advisory per affected milestone, deduplicated — if FRs A and B both target M5 and both fire the carve-out, render once mentioning M5.", after: "    **Advisory (STE-180 carve-out only).** When the fully-checked branch fires, render exactly this advisory line in the gate-check report (severity = note, NOT GATE FAILED): `M<N> plan fully checked but not archived — run /spec-archive M<N> or /implement M<N> to close`. The probe returns `{ ok: true, advisory: { kind: \"milestone_ready_to_close\", milestone: \"M<N>\" } }` and the renderer formats it; carve-out provenance is logged via `carve_out: fully_checked_milestone` (vs. STE-151's `carve_out: partial_milestone`; a pass through the not-started row is logged as `carve_out: not_started`). One advisory per affected milestone, deduplicated — if FRs A and B both target M5 and both fire the carve-out, render once mentioning M5." },
  { line: 68, before: "    Every drifted ticket → **GATE FAILED** reporting a row with the FR's **ULID** + **tracker ID** + **observed** status vs. **expected** `in_progress` + **observed** assignee vs. **expected** `currentUser` so the operator can manually transition, reassign, or rerun `/implement` Phase 1 step 0.c. The failure-row shape is unchanged across the strict and relaxed branches — callers see the same row format. **Skipped for `mode: none`** — `LocalProvider.getTicketStatus` returns the `local-no-tracker` sentinel and there's nothing to compare. The probe is over observed tracker state, not over call-history: the `already-ours` claim shape (`in_progress` + `currentUser`) passes regardless of whether this session or a prior one called `claimLock`. Catches the regression where `/implement` Phase 1 step 0.c is skipped entirely (an early dogfood case had a ticket sitting at Backlog while implementation proceeded) and symmetrically completes the archive-side ticket-state probe. Both carve-outs strictly weaken the predicate — every prior failing case where the drift was real still fails (Phase 1 step 0.c skipped, wrong assignee, missing plan, archived plan vacuous to probe #27).", after: "    Every drifted ticket → **GATE FAILED** reporting a row with the FR's **ULID** + **tracker ID** + **observed** status vs. **expected** `in_progress` + **observed** assignee vs. **expected** `currentUser` so the operator can manually transition, reassign, or rerun `/implement` Phase 1 step 0.c. The failure-row shape is unchanged across the strict and relaxed branches — callers see the same row format. **Skipped for `mode: none`** — `LocalProvider.getTicketStatus` returns the `local-no-tracker` sentinel and there's nothing to compare. The probe is over observed tracker state, not over call-history: the `already-ours` claim shape (`in_progress` + `currentUser`) passes regardless of whether this session or a prior one called `claimLock`. Catches the regression where `/implement` Phase 1 step 0.c is skipped entirely (an early dogfood case had a ticket sitting at Backlog while implementation proceeded) and symmetrically completes the archive-side ticket-state probe. Carve-outs (b) and (c) strictly weaken the predicate — every prior failing case where the drift was real still fails (Phase 1 step 0.c skipped, wrong assignee, missing plan, archived plan vacuous to probe #27). Carve-out (d) admits an unclaimed ticket only while nothing shows its work began, so a skipped 0.c fails once a run-start row or a commit names the FR. Residual: the run-start ledger is opt-in, so with tracking off a skipped 0.c still passes (d) until the FR's first commit." }
];

/** The file with the STE-825 edit taken out, or the input unchanged if any part is not at its place. */
export function undoSte825(text: string): string {
  const lines = text.split("\n");
  if (lines[STE_825_ROW_LINE - 1] !== STE_825_ROW) return text;
  for (const e of STE_825_EDITS) if (lines[e.line - 1] !== e.after) return text;
  for (const e of STE_825_EDITS) lines[e.line - 1] = e.before;
  lines.splice(STE_825_ROW_LINE - 1, 1);
  return lines.join("\n");
}

/** Where a pre-STE-825 1-based line of gate-check/SKILL.md sits now. */
export function currentGateCheckLine(oldLine: number): number {
  return oldLine >= STE_825_ROW_LINE ? oldLine + 1 : oldLine;
}

/**
 * STE-756 (M_d1e7b1) — the probe-runner paragraphs AC-STE-756.6 inserts after the
 * "Full details" line: four lines (two paragraphs, each followed by a blank line).
 * Amended by AC-STE-756.6 (M_d1e7b1)
 */
export const STE_756_BLOCK_LINE = 182;
export const STE_756_BLOCK: readonly string[] = ["Run `bun \"${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/gate_probe_runner.ts\" \"<projectRoot>\"` as its own Bash call, with nothing before or after it, and quote its rows verbatim. Never retype or reword a row. Each row has one shape: `probe #<N> <probe-id>: <verdict> (<count>)`. The verdict is one of `pass`, `notes`, `fail` or `vacuous`.", "", "The runner does not call every probe. The tracker and MCP probes, such as #8, #14 and #26, and the prose-defined probes are run by the model. The model renders each of their rows in the same grammar.", ""];

/** The file with the STE-756 block taken out, or the input unchanged if it is not byte-for-byte in place. */
export function undoSte756(text: string): string {
  const lines = text.split("\n");
  const at = STE_756_BLOCK_LINE - 1;
  if (STE_756_BLOCK.some((l, i) => lines[at + i] !== l)) return text;
  lines.splice(at, STE_756_BLOCK.length);
  return lines.join("\n");
}

/**
 * STE-869 (M_b054b1) — probe #26's one in-place insertion: the v2 name of the
 * parent write, on the probe's own line. Amended by AC-STE-869.3 (M_b054b1)
 */
export const STE_869_LINE = 82;
export const STE_869_BEFORE = "`mcp__atlassian__editJiraIssue additional_fields.parent` write that binds it";
export const STE_869_AFTER = "`mcp__atlassian__editJiraIssue additional_fields.parent` (v2: `fields.parent`) write that binds it";

/** The file with the STE-869 insertion taken out, or the input unchanged if it is not byte-for-byte in place. */
export function undoSte869(text: string): string {
  const lines = text.split("\n");
  const line = lines[STE_869_LINE - 1];
  if (line === undefined || !line.startsWith("26. ") || line.split(STE_869_AFTER).length !== 2) return text;
  lines[STE_869_LINE - 1] = line.replace(STE_869_AFTER, STE_869_BEFORE);
  return lines.join("\n");
}

/**
 * STE-879 (M_43bc84) — probe #91's registration, net zero: row 91 directly after row 90, paid for
 * by joining the two probe-authoring-contract lines that open "Every new `/gate-check` probe ships
 * with a corresponding", and the next-probe sentence moved #91 -> #92. All three as exact bytes, at
 * their place in the shipped file. Amended by AC-STE-879.4 (M_43bc84)
 */
export const STE_879_ROW_LINE = 179;
export const STE_879_ROW = "91. **`best_practices_digest_match`** — call `runBestPracticesDigestMatchProbe(projectRoot)` from `adapters/_shared/src/best_practices_digest_match.ts`. **Severity: error.** Every `specs/best-practices.yaml` entry that declares `sha256` must match the digest of its document's bytes, computed by the same `documentSha256` helper the manifest's `select` leg uses; each mismatch is one **GATE FAILED** violation naming the entry, the path, the declared and the actual digest. Violation shape follows probe #16/#63: `note` is `<repo-relative-file>:<line> — <reason>`, `message` is the NFR-10 canonical shape with `Remedy:` and `Context:` sub-lines. Vacuous when the manifest is absent or empty, and for every entry without the key; a malformed manifest or a dangling `path` is probe #76's to report. The module carries the `if (import.meta.main)` front door probe #81 requires, so this registration is ordered AND reachable. Test coverage: `tests/m_43bc84-ste-879-cli-sha256-probe.test.ts`. (M_43bc84)";
/** The joined line in the shipped file, and the two lines it was. */
export const STE_879_JOIN_LINE = 207;
export const STE_879_JOIN_BEFORE: readonly [string, string] = ["Every new `/gate-check` probe ships with a corresponding", "`tests/gate-check-<slug>.test.ts` test file. Self-review refuses a probe"];
export const STE_879_NEXT_LINE = 253;
export const STE_879_NEXT_BEFORE = "registering probe #91 will turn probe #81 red";
export const STE_879_NEXT_AFTER = "registering probe #92 will turn probe #81 red";

/** The file with the STE-879 edit taken out, or the input unchanged if any part is not byte-for-byte in place. Amended by AC-STE-879.4 (M_43bc84) */
export function undoSte879(text: string): string {
  const lines = text.split("\n");
  if (lines[STE_879_ROW_LINE - 1] !== STE_879_ROW) return text;
  if (!lines[STE_879_ROW_LINE - 2]?.startsWith("90. ")) return text;
  if (lines[STE_879_JOIN_LINE - 1] !== STE_879_JOIN_BEFORE.join(" ")) return text;
  const next = lines[STE_879_NEXT_LINE - 1];
  if (next === undefined || !next.startsWith("**Registering a probe now costs one line probe #81 counts.**") || next.split(STE_879_NEXT_AFTER).length !== 2 || next.includes(STE_879_NEXT_BEFORE)) return text;
  lines[STE_879_NEXT_LINE - 1] = next.replace(STE_879_NEXT_AFTER, STE_879_NEXT_BEFORE);
  lines.splice(STE_879_JOIN_LINE - 1, 1, ...STE_879_JOIN_BEFORE);
  lines.splice(STE_879_ROW_LINE - 1, 1);
  return lines.join("\n");
}

/**
 * STE-894 (M_8a3c35) — probe #22's one in-place rewrite: entry 22 says a staged file with no
 * unstaged edits passes, and names the order stage → /gate-check → commit. One phrase on the
 * entry's own line, as exact bytes; nothing else in the file moves. Amended by AC-STE-894.5 (M_8a3c35)
 */
export const STE_894_LINE = 78;
export const STE_894_BEFORE = "MUST be committed (no `??` or `M` status in `git status --porcelain`).";
export const STE_894_AFTER = "MUST be committed or staged and clean: a staged file with no unstaged edits passes (every porcelain line has index column A/M/R/C and a blank work-tree column), so stage → `/gate-check` → commit works; `??` or an unstaged edit fails.";

/** The file with the STE-894 rewrite taken out, or the input unchanged if it is not byte-for-byte in place. Amended by AC-STE-894.5 (M_8a3c35) */
export function undoSte894(text: string): string {
  const lines = text.split("\n");
  const line = lines[STE_894_LINE - 1];
  if (line === undefined || !line.startsWith("22. ") || line.split(STE_894_AFTER).length !== 2) return text;
  lines[STE_894_LINE - 1] = line.replace(STE_894_AFTER, STE_894_BEFORE);
  return lines.join("\n");
}

/**
 * STE-898 (M_8a3c35) — probes #41 and #64 each gain one in-place sentence: an escaped result
 * file is decoded before grading. One insertion per entry line, as exact bytes; nothing else in
 * the file moves. Amended by AC-STE-898.6 (M_8a3c35)
 */
export const STE_898_EDITS: ReadonlyArray<{ line: number; prefix: string; before: string; after: string }> = [
  {
    line: 121,
    prefix: "41. ",
    before: "for inspection). On each block, the probe asserts",
    after: "for inspection). A JSON-escaped file, quoted or bare, is decoded by `decodePersistedResearchBlock` (`adapters/_shared/src/research_result_decode.ts`) before grading, and only when no line already equals the opening fence. On each block, the probe asserts",
  },
  {
    line: 152,
    prefix: "64. ",
    before: "in NFR-10 canonical shape. The parser enforces",
    after: "in NFR-10 canonical shape. A JSON-escaped file, quoted or bare, is decoded by `decodePersistedResearchBlock` before grading, and only when no line already equals the opening fence; the parser itself stays strict. The parser enforces",
  },
];

/** The file with the STE-898 insertions taken out, or the input unchanged if either is not byte-for-byte in place. Amended by AC-STE-898.6 (M_8a3c35) */
export function undoSte898(text: string): string {
  const lines = text.split("\n");
  for (const e of STE_898_EDITS) {
    const line = lines[e.line - 1];
    if (line === undefined || !line.startsWith(e.prefix) || line.split(e.after).length !== 2) return text;
  }
  for (const e of STE_898_EDITS) lines[e.line - 1] = lines[e.line - 1]!.replace(e.after, e.before);
  return lines.join("\n");
}

/**
 * STE-923 (M_c11bba) — probes #50 and #51 name their fork skill's agent with the plugin prefix,
 * and the #39 and #54 entries say the value must be prefixed and name the paired agent:
 * one in-place rewrite per entry line, as exact bytes; nothing else in the file moves.
 * Amended by AC-STE-923.4 (M_c11bba)
 */
export const STE_923_EDITS: ReadonlyArray<{ line: number; prefix: string; before: string; after: string }> = [
  { line: 138, prefix: "50. ", before: "`agent: tdd-spec-reviewer`", after: "`agent: dev-process-toolkit:tdd-spec-reviewer`" },
  { line: 139, prefix: "51. ", before: "`agent: deps-researcher`", after: "`agent: dev-process-toolkit:deps-researcher`" },
  { line: 119, prefix: "39. ", before: "(c) each child's `agent:` field resolves to an existing `agents/*.md`", after: "(c) each child's `agent:` field is `dev-process-toolkit:<name>` and resolves to its paired `agents/<name>.md`" },
  { line: 142, prefix: "54. ", before: "an `agent:` resolving to an existing `plugins/dev-process-toolkit/agents/<name>.md`", after: "an `agent:` of `dev-process-toolkit:<name>` resolving to the paired `plugins/dev-process-toolkit/agents/<name>.md`" },
];

/** The file with the STE-923 rewrites taken out, or the input unchanged if any is not byte-for-byte in place. Amended by AC-STE-923.4 (M_c11bba) */
export function undoSte923(text: string): string {
  const lines = text.split("\n");
  for (const e of STE_923_EDITS) {
    const line = lines[e.line - 1];
    if (line === undefined || !line.startsWith(e.prefix) || line.split(e.after).length !== 2) return text;
  }
  for (const e of STE_923_EDITS) lines[e.line - 1] = lines[e.line - 1]!.replace(e.after, e.before);
  return lines.join("\n");
}

/**
 * STE-924 (M_29ab3f) — probe #23's entry gains one clause: references inside HTML comments are
 * not read. One in-place insertion on the entry line, as exact bytes; nothing else in the file
 * moves. Amended by AC-STE-924.4 (M_29ab3f)
 */
export const STE_924_EDITS: ReadonlyArray<{ line: number; prefix: string; before: string; after: string }> = [
  {
    line: 79,
    prefix: "23. ",
    before: "OR `specs/frs/archive/<id>.md`. Broken link",
    after: "OR `specs/frs/archive/<id>.md`; references inside HTML comments are not read. Broken link",
  },
];

/** The file with the STE-924 insertion taken out, or the input unchanged if it is not byte-for-byte in place. Amended by AC-STE-924.4 (M_29ab3f) */
export function undoSte924(text: string): string {
  const lines = text.split("\n");
  for (const e of STE_924_EDITS) {
    const line = lines[e.line - 1];
    if (line === undefined || !line.startsWith(e.prefix) || line.split(e.after).length !== 2) return text;
  }
  for (const e of STE_924_EDITS) lines[e.line - 1] = lines[e.line - 1]!.replace(e.after, e.before);
  return lines.join("\n");
}

/**
 * STE-925 (M_29ab3f) — probe #63's entry names the gate entry it runs and gains one closing sentence:
 * a plan archived on this branch is a notes row. Two in-place rewrites on the entry line, as exact bytes; nothing else in the
 * file moves. Amended by AC-STE-925.6 (M_29ab3f)
 */
export const STE_925_EDITS: ReadonlyArray<{ line: number; prefix: string; before: string; after: string }> = [
  {
    line: 151,
    prefix: "63. ",
    before: "— call `runPlanShipCoherenceProbe(projectRoot)` from",
    after: "— call `runPlanShipCoherenceGate(projectRoot)`, which runs `runPlanShipCoherenceProbe(projectRoot)` and adds the window note at the end of this entry, from",
  },
  {
    line: 151,
    prefix: "63. ",
    before: "naming every pending sibling. (STE-369)",
    after: "naming every pending sibling. An archived plan with neither key whose file is absent from HEAD's merge-base with the local trunk and with every remote-tracking trunk was archived on this branch: it is one **GATE PASSED WITH NOTES** row `awaiting release: <M> (archived on this branch; /ship-milestone stamps shipped_in)` instead, and any git doubt keeps the failure. (STE-369)",
  },
];

/** The file with the STE-925 insertion taken out, or the input unchanged if it is not byte-for-byte in place. Amended by AC-STE-925.6 (M_29ab3f) */
export function undoSte925(text: string): string {
  const lines = text.split("\n");
  for (const e of STE_925_EDITS) {
    const line = lines[e.line - 1];
    if (line === undefined || !line.startsWith(e.prefix) || line.split(e.after).length !== 2) return text;
  }
  for (const e of STE_925_EDITS) lines[e.line - 1] = lines[e.line - 1]!.replace(e.after, e.before);
  return lines.join("\n");
}

/**
 * STE-969 (M_498ac7) — probes #26, #49 and #72 name the tools, or the paging, of Linear's renamed server
 * beside the older ones. Five in-place rewrites on lines 82, 129 and 160, as exact bytes; nothing else in
 * the file moves. Amended by AC-STE-969.11 (M_498ac7; decided by the release orchestrator, 2026-12-26, dpt#217)
 */
export const STE_969_EDITS: ReadonlyArray<{ line: number; prefix: string; before: string; after: string }> = [
  {
    line: 82,
    prefix: "26. ",
    before: "(Linear; `mcp__linear__get_issue`) routes",
    after: "(Linear; `mcp__linear__get_issue`, or `RetrieveEntities` on the renamed server) routes",
  },
  {
    line: 82,
    prefix: "26. ",
    before: "canonical heading via `mcp__linear__save_issue`, or — when",
    after: "canonical heading via `mcp__linear__save_issue` (renamed server: attach the milestone by id with `UpdateIssue`), or — when",
  },
  {
    line: 82,
    prefix: "26. ",
    before: "`mcp__linear__save_issue(milestone=<identifier>)` write that restores",
    after: "`mcp__linear__save_issue(milestone=<identifier>)` / `UpdateIssue` (`milestone: {id}`) write that restores",
  },
  {
    line: 129,
    prefix: "49. ",
    before: "equal to the previous page's cursor) or the final",
    after: "equal to the previous page's cursor; pages of Linear's renamed server carry their own offsets instead) or the final",
  },
  {
    line: 160,
    prefix: "72. ",
    before: "`mcp__linear__save_issue`) as `forbidden before",
    after: "`mcp__linear__save_issue`, `mcp__linear__CreateIssue`) as `forbidden before",
  },
];

/** The file with the STE-969 rewrites taken out, or the input unchanged if one is not byte-for-byte in place. Amended by AC-STE-969.11 (M_498ac7) */
export function undoSte969(text: string): string {
  const lines = text.split("\n");
  for (const e of STE_969_EDITS) {
    const line = lines[e.line - 1];
    if (line === undefined || !line.startsWith(e.prefix) || line.split(e.after).length !== 2) return text;
  }
  for (const e of STE_969_EDITS) lines[e.line - 1] = lines[e.line - 1]!.replace(e.after, () => e.before);
  return lines.join("\n");
}

/**
 * STE-977 (M_be0bd0) — probe #92's registration, net zero: row 92 directly after row 91, paid for
 * by joining the two probe-authoring-contract lines that open "integration test can drift", and the
 * next-probe sentence moved #92 -> #93. All three as exact bytes, at their place in the shipped
 * file. Amended by AC-STE-977.10 (M_be0bd0)
 */
export const STE_977_ROW_LINE = 180;
export const STE_977_ROW = "92. **`best_practices_departures`** — call `runBestPracticesDeparturesProbe(projectRoot)` from `adapters/_shared/src/best_practices_departures_probe.ts`. **Severity: error.** Every row of `specs/best-practices-departures.yaml`, the file of approved departures from a registered best-practices document, must parse, name a registered document and quote a sentence or line that document still holds; a malformed file is one **GATE FAILED** violation, and each row that names an unregistered document or a quote that is gone is one more, naming the row's id. A new row with no receipt in this checkout is a **GATE PASSED WITH NOTES** row, never a failure, because another checkout or CI never has the receipt. Violation shape follows probe #16/#63: `note` is `<repo-relative-file>:<line> — <reason>`, `message` is the NFR-10 canonical shape with `Remedy:` and `Context:` sub-lines. Vacuous when the manifest is absent or empty, or when the departures file is absent; a malformed manifest is probe #76's to report. The module carries the `if (import.meta.main)` front door probe #81 requires, so this registration is ordered AND reachable. Test coverage: `tests/m_be0bd0-ste-977-probe.test.ts`. (M_be0bd0)";
/** The joined line in the shipped file, and the two lines it was. */
export const STE_977_JOIN_LINE = 210;
export const STE_977_JOIN_BEFORE: readonly [string, string] = ["integration test can drift from the implementation without detection. The", "test must cover both a positive fixture (probe passes clean) and a"];
export const STE_977_NEXT_LINE = 253;
export const STE_977_NEXT_BEFORE = "registering probe #92 will turn probe #81 red";
export const STE_977_NEXT_AFTER = "registering probe #93 will turn probe #81 red";

/** The file with the STE-977 registration taken out, or the input unchanged if any part is not byte-for-byte in place. Amended by AC-STE-977.10 (M_be0bd0) */
export function undoSte977(text: string): string {
  const lines = text.split("\n");
  if (lines[STE_977_ROW_LINE - 1] !== STE_977_ROW) return text;
  if (!lines[STE_977_ROW_LINE - 2]?.startsWith("91. ")) return text;
  if (lines[STE_977_JOIN_LINE - 1] !== STE_977_JOIN_BEFORE.join(" ")) return text;
  const next = lines[STE_977_NEXT_LINE - 1];
  if (next === undefined || !next.startsWith("**Registering a probe now costs one line probe #81 counts.**") || next.split(STE_977_NEXT_AFTER).length !== 2 || next.includes(STE_977_NEXT_BEFORE)) return text;
  lines[STE_977_NEXT_LINE - 1] = next.replace(STE_977_NEXT_AFTER, STE_977_NEXT_BEFORE);
  lines.splice(STE_977_JOIN_LINE - 1, 1, ...STE_977_JOIN_BEFORE);
  lines.splice(STE_977_ROW_LINE - 1, 1);
  return lines.join("\n");
}

/** Every admission to gate-check/SKILL.md undone, later edits first. Amended by AC-STE-756.6 (M_d1e7b1); Amended by AC-STE-869.3 (M_b054b1); Amended by AC-STE-879.4 (M_43bc84); Amended by AC-STE-894.5 (M_8a3c35); Amended by AC-STE-898.6 (M_8a3c35); Amended by AC-STE-923.4 (M_c11bba); Amended by AC-STE-924.4 (M_29ab3f); Amended by AC-STE-925.6 (M_29ab3f); Amended by AC-STE-929.3 (M_29ab3f); Amended by AC-STE-969.11 (M_498ac7); Amended by AC-STE-977.10 (M_be0bd0) */
export function undoGateCheckM_d1e7b1(text: string): string {
  return undoSte825(undoSte756(undoSte869(undoSte879(undoSte894(undoSte898(undoSte923(undoSte924(undoSte925(undoSte929(undoSte969(undoSte977(text))))))))))));
}

/** Where a pre-M_d1e7b1 1-based line of gate-check/SKILL.md sits now (both insertions). */
export function currentGateCheckLineM_d1e7b1(oldLine: number): number {
  const after825 = currentGateCheckLine(oldLine);
  return after825 >= STE_756_BLOCK_LINE ? after825 + STE_756_BLOCK.length : after825;
}
