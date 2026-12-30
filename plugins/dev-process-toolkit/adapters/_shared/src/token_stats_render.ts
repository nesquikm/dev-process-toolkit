// token_stats_render — render half of the per-skill token-usage feature
// (STE-345 FR block + STE-346 milestone rollup).
//
// AC-STE-345.1 — block shape. A `## Token Stats` section fenced by literal
// `<!-- token-stats:begin -->` / `<!-- token-stats:end -->` markers, placed
// last in the FR body. Between the fences is a per-skill × per-model
// markdown table (columns: skill, model, input, output, cache-read,
// cache-creation) with per-row values kept separate plus a `subtotal` row;
// the render is byte-stable for a given ledger input.

import { branchOwners, frIdAsWritten } from "./branch_owner";
import {
  DESIGN_BUCKET,
  readLedgerRows,
  rewriteLedgerRows,
  sameFR,
  type TokenLedgerRow,
} from "./token_usage";

/** Literal sentinel opening the fenced Token Stats region. */
export const TOKEN_STATS_BEGIN = "<!-- token-stats:begin -->";

/** Literal sentinel closing the fenced Token Stats region. */
export const TOKEN_STATS_END = "<!-- token-stats:end -->";

/** Section heading rendered inside the fenced region. */
export const TOKEN_STATS_HEADING = "## Token Stats";

/** The four token columns rendered (and summed into `subtotal`). */
const TOKEN_COLUMNS = [
  "input_tokens",
  "output_tokens",
  "cache_read_input_tokens",
  "cache_creation_input_tokens",
] as const;

/** The four token counters, keyed by column name. */
type TokenCounts = Record<(typeof TOKEN_COLUMNS)[number], number>;

/** Fresh all-zero counter set. */
function zeroTokenCounts(): TokenCounts {
  return {
    input_tokens: 0,
    output_tokens: 0,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0,
  };
}

/** Accumulate `source`'s four token columns into `target`. */
function addTokenCounts(target: TokenCounts, source: TokenCounts): void {
  for (const column of TOKEN_COLUMNS) {
    target[column] += source[column];
  }
}

/** One aggregated (label, model) table row — label is a skill or a rollup bucket. */
type LabeledRow = TokenCounts & { label: string; model: string };

/** Aggregate ledger rows into one table row per (label, model) bucket. */
function aggregateByLabelModel(
  rows: TokenLedgerRow[],
  labelOf: (row: TokenLedgerRow) => string,
): LabeledRow[] {
  const buckets = new Map<string, LabeledRow>();

  // NUL-separated composite key below — same idiom as token_usage.ts buckets.
  for (const row of rows) {
    const label = labelOf(row);
    const key = `${label}\u0000${row.model}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { label, model: row.model, ...zeroTokenCounts() };
      buckets.set(key, bucket);
    }
    addTokenCounts(bucket, row);
  }

  return [...buckets.values()];
}

/** Format one markdown table line from its cells. */
function tableLine(cells: string[]): string {
  return `| ${cells.join(" | ")} |`;
}

/**
 * Shared fenced-block scaffold for both renderers: sentinel pair around the
 * `## Token Stats` heading and a markdown table (label column + model + the
 * four token columns), closed by a summary row carrying the column sums.
 * Deterministic given pre-sorted rows: same rows in, same bytes out.
 */
function renderFencedTable(
  labelHeader: string,
  tableRows: LabeledRow[],
  summaryLabel: string,
  note?: string,
): string {
  const summary = zeroTokenCounts();
  for (const row of tableRows) {
    addTokenCounts(summary, row);
  }

  const lines: string[] = [
    TOKEN_STATS_BEGIN,
    "",
    TOKEN_STATS_HEADING,
    "",
    tableLine([
      labelHeader,
      "model",
      "input",
      "output",
      "cache-read",
      "cache-creation",
    ]),
    tableLine(["---", "---", "---:", "---:", "---:", "---:"]),
    ...tableRows.map((row) =>
      tableLine([
        row.label,
        row.model,
        ...TOKEN_COLUMNS.map((column) => String(row[column])),
      ]),
    ),
    tableLine([
      summaryLabel,
      "",
      ...TOKEN_COLUMNS.map((column) => String(summary[column])),
    ]),
    "",
    ...(note === undefined ? [] : [note, ""]),
    TOKEN_STATS_END,
  ];

  return lines.join("\n") + "\n";
}

/**
 * Pure renderer (AC-STE-345.1): ledger rows → the fenced `## Token Stats`
 * block. Per-skill × per-model rows are kept separate (so e.g. `brainstorm`
 * and `spec-write` each get their own line) and a trailing `subtotal` row
 * carries the column sums. With `withheld` > 0 a line under the table says how
 * many rows were left out for another FR (STE-970). Deterministic: same input,
 * same bytes out.
 */
export function renderTokenStatsBlock(rows: TokenLedgerRow[], withheld = 0): string {
  // Deterministic order (byte-stable render): sort by skill, then model.
  const tableRows = aggregateByLabelModel(rows, (row) => row.skill).sort(
    (a, b) => a.label.localeCompare(b.label) || a.model.localeCompare(b.model),
  );

  return renderFencedTable("skill", tableRows, "subtotal", withheldNote(withheld));
}

/** STE-970 — the block's line about rows left out; none when nothing was. */
function withheldNote(withheld: number): string | undefined {
  if (withheld <= 0) return undefined;
  return withheld === 1
    ? "1 row of this FR's sessions is left out: it belongs to another FR."
    : `${withheld} rows of this FR's sessions are left out: they belong to another FR.`;
}

/**
 * Shared idempotent fenced-upsert mechanics for both body upserts: when the
 * body already carries a sentinel-fenced Token Stats region, the fenced
 * bytes from `<!-- token-stats:begin -->` through `<!-- token-stats:end -->`
 * are swapped for the fresh `block` render **in place** (everything outside
 * is byte-preserved). When absent, the block is appended after the final
 * section, separated by one blank line. Re-rendering never yields a second
 * block: upsert(upsert(body)) === upsert(body).
 */
function upsertFencedBlock(body: string, block: string): string {
  // The fenced region proper: begin marker through end marker, inclusive
  // (the renderers append one trailing newline after the end marker, which
  // belongs to the surrounding body, not the region).
  const region = block.slice(
    0,
    block.lastIndexOf(TOKEN_STATS_END) + TOKEN_STATS_END.length,
  );

  const begin = body.indexOf(TOKEN_STATS_BEGIN);
  const end = body.indexOf(TOKEN_STATS_END);

  if (begin !== -1 && end > begin) {
    // Replace the existing fenced region in place; bytes outside it are
    // untouched.
    return (
      body.slice(0, begin) + region + body.slice(end + TOKEN_STATS_END.length)
    );
  }

  // Insert: append as the last section, one blank line after the body.
  return body.replace(/\n*$/, "") + "\n\n" + block;
}

/**
 * Idempotent FR-body upsert (AC-STE-345.2): shared `upsertFencedBlock`
 * mechanics over the FR render — an existing fenced region is re-rendered
 * in place (bytes outside preserved verbatim); when absent, the block lands
 * after the final section (`## Notes` is last by template).
 */
export function upsertTokenStatsBlock(
  frBody: string,
  rows: TokenLedgerRow[],
  withheld = 0,
): string {
  return upsertFencedBlock(frBody, renderTokenStatsBlock(rows, withheld));
}

/** Skill name whose detached rows are eligible for FR bridging. */
const BRAINSTORM_SKILL = "dev-process-toolkit:brainstorm";

/** Skill whose presence in a session marks it as having written its own specs. */
const SPEC_WRITE_SKILL = "dev-process-toolkit:spec-write";

/** Milestone-rollup bucket for brainstorm rows never claimed by any FR (one home: ./token_usage). */
export { DESIGN_BUCKET } from "./token_usage";

/** Ledger `skill` value for unattributed orchestrator (main-loop) rows. */
const MAIN_LOOP_LABEL = "(main-loop)";

/** Options for the milestone rollup renderers (AC-STE-346.2). */
export interface MilestoneRollupOptions {
  /** In-scope FR ids in plan order — pins the subtotal-row ordering. */
  frOrder: string[];
}

/**
 * Milestone bucket for one ledger row: the claiming FR when `claimed_by` is
 * set; the `design/exploration` bucket for unclaimed brainstorm rows
 * (AC-STE-346.3); otherwise the skill itself — which keeps `(main-loop)`
 * orchestrator rows on their own line.
 */
function rollupLabel(row: TokenLedgerRow): string {
  if (row.claimed_by !== undefined) return row.claimed_by;
  if (row.skill === BRAINSTORM_SKILL) return DESIGN_BUCKET;
  return row.skill;
}

/** Sort group for a rollup bucket: FRs (plan order) → other → main-loop → design. */
function rollupGroup(label: string, frOrder: string[]): number {
  if (frOrder.includes(label)) return 0;
  if (label === MAIN_LOOP_LABEL) return 2;
  if (label === DESIGN_BUCKET) return 3;
  return 1;
}

/**
 * Pure milestone-rollup renderer (AC-STE-346.2): ledger rows → the fenced
 * `## Token Stats` rollup for `specs/plan/M<N>.md`. One subtotal line per
 * in-scope FR × model (FR attribution via `claimed_by`), a `(main-loop)`
 * line per model for unattributed orchestrator rows, a `design/exploration`
 * line for brainstorm rows never claimed by any FR, and a trailing milestone
 * `total` row. Deterministic: same rows in, same bytes out.
 */
export function renderMilestoneRollup(
  rows: TokenLedgerRow[],
  opts: MilestoneRollupOptions,
): string {
  const { frOrder } = opts;

  // Deterministic order (byte-stable render): FR subtotals in `frOrder`,
  // then any other buckets, then `(main-loop)`, then `design/exploration`;
  // per-model lines sorted within each bucket.
  const tableRows = aggregateByLabelModel(rows, rollupLabel).sort(
    (a, b) =>
      rollupGroup(a.label, frOrder) - rollupGroup(b.label, frOrder) ||
      frOrder.indexOf(a.label) - frOrder.indexOf(b.label) ||
      a.label.localeCompare(b.label) ||
      a.model.localeCompare(b.model),
  );

  return renderFencedTable("scope", tableRows, "total");
}

/**
 * Idempotent plan-body upsert (AC-STE-346.2/.4): shared `upsertFencedBlock`
 * mechanics over the rollup render — an existing sentinel-fenced region is
 * re-rendered **in place** (bytes outside it preserved verbatim); when
 * absent, the block is appended after the plan's final section, one blank
 * line separated. Never a second block. Pure: writing the result to disk is
 * the caller's explicit, staged act.
 */
export function upsertMilestoneRollup(
  planBody: string,
  rows: TokenLedgerRow[],
  opts: MilestoneRollupOptions,
): string {
  return upsertFencedBlock(planBody, renderMilestoneRollup(rows, opts));
}

/** Selector options for `filterRowsForFR` (see AC-STE-345.6). */
export interface FilterRowsForFROptions {
  branch: string;
  sessionLineage: string[];
  brainstormClaim: string;
  /** STE-970 — the FRs a git branch belongs to. Without it no branch has an owner. */
  owners?: (branch: string) => readonly string[];
}

/** STE-970 — the branch has owners and the claimant is not one of them. */
function belongsToOtherFRsOnly(owners: readonly string[], claimant: string): boolean {
  return owners.length > 0 && !owners.some((id) => sameFR(id, claimant));
}

/**
 * STE-970 — a row of the FR's sessions that is left out because its branch belongs to
 * other FRs only. Whoever holds it, the design bucket included, doesn't matter, unless
 * this FR does; so a claim of another FR never changes the answer.
 */
function isWithheld(row: TokenLedgerRow, opts: FilterRowsForFROptions): boolean {
  return (
    opts.sessionLineage.includes(row.session_id) &&
    !sameFR(row.claimed_by, opts.brainstormClaim) &&
    belongsToOtherFRsOnly(opts.owners?.(row.git_branch) ?? [], opts.brainstormClaim)
  );
}

/**
 * Ledger-row selector for one FR (AC-STE-345.6, AC-STE-396.1/.2).
 *
 * **Mutates `claimed_by` in place** on the rows it resolves; persisting those
 * marks is `claimRowsForFRReport`'s job.
 *
 * Selection rules:
 * - **Direct** — rows whose `session_id` is in `sessionLineage` (the FR's own
 *   sessions). An *unclaimed* one is selected and marked `claimed_by =
 *   brainstormClaim` (AC-STE-396.1), unless its branch belongs to other FRs
 *   only: then it is left out and gets no mark, also when that branch is the
 *   one checked out (STE-970). One already claimed by a *different* FR moves to
 *   the `design/exploration` bucket, returned to **neither** FR, only when it
 *   is on the rendered branch and that branch does not belong to other FRs only
 *   (AC-STE-396.2, narrowed by STE-970). On any other branch it never changes.
 * - **Previously claimed** — rows with `claimed_by === brainstormClaim` stay
 *   attached to this FR, wherever they came from. A row already demoted to the
 *   design bucket is terminal: never re-claimed, by this FR or any other.
 * - **Off-lineage** — left exactly as they are: one claimed by another FR stays
 *   claimed (and unselected); an unclaimed one falls through to bridging below
 *   or to the milestone rollup.
 * - **Bridging** — when the FR has no brainstorm of its own — none in its
 *   lineage in any claim state (a demoted one still counts, STE-726; one left
 *   out as another FR's does not, STE-970) and none
 *   previously claimed — the most-recent
 *   **unclaimed** detached `brainstorm` session on the FR's branch — one that
 *   wrote no `spec-write` row of its own (STE-703) — is claimed, unless that
 *   branch belongs to other FRs only (STE-970):
 *   its rows are selected and marked `claimed_by = brainstormClaim` so no
 *   other FR double-counts them. Older / off-branch / non-brainstorm detached
 *   rows are left alone (they fall through to the milestone "design" bucket).
 */
export function filterRowsForFR(
  ledger: TokenLedgerRow[],
  opts: FilterRowsForFROptions,
): TokenLedgerRow[] {
  const { branch, sessionLineage, brainstormClaim } = opts;
  const lineage = new Set(sessionLineage);
  const isForeign = (rowBranch: string): boolean =>
    belongsToOtherFRsOnly(opts.owners?.(rowBranch) ?? [], brainstormClaim);

  // Resolve every row against this FR per the selection rules above; the
  // marking here is what makes the claim durable via `claimRowsForFR`.
  const selected: TokenLedgerRow[] = [];
  for (const row of ledger) {
    // Terminal — shared cost already booked to the milestone design bucket.
    if (row.claimed_by === DESIGN_BUCKET) continue;

    if (sameFR(row.claimed_by, brainstormClaim)) {
      row.claimed_by = brainstormClaim; // one spelling per FR
      selected.push(row);
      continue;
    }

    // STE-811 — a run claim is settled: never demoted or re-claimed by
    // another FR, even when its session is in that FR's lineage.
    if (row.claim_source === "run") continue;

    // Off-lineage rows are never touched, claimed or not.
    if (!lineage.has(row.session_id)) continue;

    if (row.claimed_by === undefined) {
      // STE-970 — another FR's branch: left unmarked for its owner to claim.
      if (isForeign(row.git_branch)) continue;
      // Direct path (AC-STE-396.1) — mark so a later FR sharing this session
      // sees the claim rather than re-reporting the same rows.
      row.claimed_by = brainstormClaim;
      selected.push(row);
    } else if (row.git_branch === branch && !isForeign(row.git_branch)) {
      // Claimed by another FR, in this run's lineage, on the rendered branch ⇒
      // shared work. Demote (AC-STE-396.2); neither FR gets it, and the
      // original claimant loses it on its next run too.
      row.claimed_by = DESIGN_BUCKET;
    }
  }

  // Bridge a detached brainstorm only when the FR has none of its own —
  // bridging is a fallback. "Its own" is a lineage brainstorm in any claim
  // state (STE-726: one demoted to the design bucket above still counts — the
  // FR had its own brainstorm, its cost was just shared) or one this FR
  // previously claimed; another FR's, left out above, is not (STE-970). After the loop, `claimed_by === brainstormClaim` is
  // exactly the selected set.
  const hasBrainstorm = ledger.some(
    (row) =>
      row.skill === BRAINSTORM_SKILL &&
      (lineage.has(row.session_id) || row.claimed_by === brainstormClaim) &&
      !isWithheld(row, opts),
  );
  if (!hasBrainstorm && !isForeign(branch)) {
    // STE-703 — a session that ran spec-write itself is not detached: its
    // design work belongs to the specs it wrote, never to another FR.
    const wroteOwnSpecs = new Set(
      ledger.filter((row) => row.skill === SPEC_WRITE_SKILL).map((row) => row.session_id),
    );
    const candidates = ledger.filter(
      (row) =>
        row.skill === BRAINSTORM_SKILL &&
        row.git_branch === branch &&
        row.claimed_by === undefined &&
        !lineage.has(row.session_id) &&
        !wroteOwnSpecs.has(row.session_id),
    );

    // Most-recent unclaimed session wins (ISO-8601 `ts` compares
    // lexicographically); its rows are claimed, older sessions left alone.
    let bridgedSession: string | undefined;
    let bridgedTs = "";
    for (const row of candidates) {
      if (bridgedSession === undefined || row.ts > bridgedTs) {
        bridgedSession = row.session_id;
        bridgedTs = row.ts;
      }
    }
    if (bridgedSession !== undefined) {
      for (const row of candidates) {
        if (row.session_id === bridgedSession) {
          row.claimed_by = brainstormClaim;
          selected.push(row);
        }
      }
    }
  }

  return selected;
}

/**
 * Durable FR-row claim (AC-STE-345.6): the rows of `claimRowsForFRReport`.
 */
export function claimRowsForFR(
  projectRoot: string,
  opts: FilterRowsForFROptions,
): TokenLedgerRow[] {
  return claimRowsForFRReport(projectRoot, opts).rows;
}

/**
 * Durable FR-row claim plus the count of rows left out (STE-970): read the
 * ledger, select this FR's rows via `filterRowsForFR`, and — when that run changed any row's claim, whether
 * by claiming it or by demoting it to the design bucket (AC-STE-396.2) —
 * persist the `claimed_by` marks back to `.dpt/ledger/token-ledger.jsonl` so
 * no other FR double-counts them across separate runs. The marks also survive
 * a later capture of a still-live session: `writeSessionRows` carries each
 * claim onto the re-derived row of the same skill and model (STE-698), so
 * claiming mid-session is durable. Fail-open: absent or
 * unreadable ledger returns no rows with no write; a ledger containing malformed
 * lines is selected from but never rewritten (claims stay in-memory rather
 * than persisting over bytes we could not fully parse); no claim changes ⇒
 * the ledger bytes stay untouched.
 *
 * `withheld` counts the rows of the FR's sessions on a branch that belongs to
 * other FRs only, whoever holds them, the design bucket included, so it stays the
 * same when other FRs claim. Rows this FR holds are not counted.
 * The claimant may come in any case; it claims under the id as its FR file writes it.
 */
export function claimRowsForFRReport(
  projectRoot: string,
  opts: FilterRowsForFROptions,
): { rows: TokenLedgerRow[]; withheld: number } {
  const state: { sawMalformed?: boolean } = {};
  const ledger = readLedgerRows(projectRoot, state);
  if (ledger.length === 0) return { rows: [], withheld: 0 };

  // Snapshot each row's claim *value*, keyed by the row object. Comparing
  // values (not just "was it claimed at all") is what catches a shared-session
  // demotion (AC-STE-396.2), which rewrites an already-claimed row in place —
  // a set-membership check would miss it and the demotion would never reach
  // disk. Keying by identity rather than by index keeps the check correct
  // however `filterRowsForFR` treats the array; the size guard covers a resize.
  const claimsBefore = new Map<TokenLedgerRow, string | undefined>(
    ledger.map((row) => [row, row.claimed_by]),
  );
  const claim: FilterRowsForFROptions = {
    ...opts,
    brainstormClaim: frIdAsWritten(projectRoot, opts.brainstormClaim),
    owners: opts.owners ?? branchOwners(projectRoot),
  };
  const selected = filterRowsForFR(ledger, claim);

  const claimsChanged =
    ledger.length !== claimsBefore.size ||
    ledger.some((row) => row.claimed_by !== claimsBefore.get(row));
  if (claimsChanged && !state.sawMalformed) {
    rewriteLedgerRows(projectRoot, ledger);
  }

  return { rows: selected, withheld: ledger.filter((row) => isWithheld(row, claim)).length };
}
