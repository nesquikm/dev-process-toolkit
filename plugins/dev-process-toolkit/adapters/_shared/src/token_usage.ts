// token_usage — per-skill token-usage capture layer (STE-344).
//
// AC-STE-344.1 — ledger schema + location. An append-only JSONL ledger at
// `<projectRoot>/.dpt/ledger/token-ledger.jsonl` (re-pointed into the
// consolidated `.dpt` tree by AC-STE-382.4; the path is composed by
// `dpt_paths`); each line is one
// `token-ledger/v1` aggregate for a `(session_id, skill, model, git branch)`
// key — plus the FR, since STE-811, for lines a recorded run start attributes
// (`claimed_by` + `claim_source: "run"`). The branch is each transcript line's
// own, and a row kept that way is marked `by_branch` (STE-970). The
// key's `skill` is the transcript's `attributionSkill` string or the
// literal sentinel `(main-loop)`.
//
// Write semantics (`writeSessionRows`): read ledger → drop rows matching
// `session_id` → append fresh rows, each carrying the `claimed_by` of the
// dropped row with the same scope, skill, model and branch (STE-698, STE-970;
// an older unmarked row is split by branch; run-claimed rows, fresh or prior,
// take no part in that carry — STE-811) → write. Append-only
// across sessions, replace within a session (so a SessionEnd re-fire never
// duplicates), and a claim made mid-session survives the re-derive.

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";

import { branchOwners } from "./branch_owner";
import { ledgerPath as dptLedgerPath } from "./dpt_paths";
import type { RunStartRow } from "./run_start_ledger";

/**
 * The `claimed_by` sentinel for a row shared by two FRs of one session, booked
 * to the milestone design bucket rather than to either FR (STE-396). Its one
 * home is here, so a reader of the ledger needs no import of the renderer.
 */
export const DESIGN_BUCKET = "design/exploration";

/** Schema discriminator carried on every ledger line. */
export const TOKEN_LEDGER_SCHEMA = "token-ledger/v1";

/** One `token-ledger/v1` JSONL line — an aggregate per (session, skill, model, branch). */
export interface TokenLedgerRow {
  schema: string;
  ts: string;
  session_id: string;
  git_branch: string;
  skill: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
  message_count: number;
  /** Tracker ID of the FR that claimed this row (brainstorm→FR bridging, STE-345). */
  claimed_by?: string;
  /** STE-811 — `"run"` when `claimed_by` came from the run that produced the row. */
  claim_source?: "run";
  /** STE-812 — `"fork"` on a row read from a forked child skill's own transcript. */
  scope?: "fork";
  /** STE-812 — on a fork row: false unless the child's meta.json says `finished: true`. */
  complete?: boolean;
  /** STE-970 — set on a row kept apart by the git branch of its transcript lines. */
  by_branch?: true;
}

/**
 * Fixed ledger location: `<projectRoot>/.dpt/ledger/token-ledger.jsonl`.
 *
 * Kept as a re-export under this module's own name (many modules import
 * `ledgerPath` from here); the path itself is composed by `dpt_paths`, the
 * sole composer of `.dpt` literals (AC-STE-382.1/.4).
 */
export function ledgerPath(projectRoot: string): string {
  return dptLedgerPath(projectRoot);
}

/**
 * The STE-698 carry key: one prior claim per (scope, skill, model, branch). STE-812
 * fork rows share skill and model with parent rows, so scope keeps the two from
 * trading claims. STE-970: with no `branch`, the key of an older toolkit's row,
 * which holds all branches of its session in one.
 */
function carryKey(row: TokenLedgerRow, branch?: string): string {
  return JSON.stringify([row.scope ?? "", row.skill, row.model, branch ?? null]);
}

/** STE-970 — FR ids are compared without regard to case. */
export const sameFR = (a: string | undefined, b: string): boolean => a?.toUpperCase() === b.toUpperCase();

/**
 * STE-970 — the claim one branch's part takes from an older row claimed by `held`,
 * `owners` being the FRs that branch belongs to. The design bucket is held by no FR,
 * so its part leaves it only for one owner; shared work stays there.
 */
function splitClaim(held: string, owners: string[]): string | undefined {
  if (owners.length === 0) return held;
  const holder = owners.find((id) => sameFR(id, held));
  if (holder !== undefined) return holder;
  if (owners.length === 1) return owners[0];
  return held === DESIGN_BUCKET ? held : undefined;
}

/**
 * Persist one session's aggregates: read the ledger, drop any rows already
 * recorded for `sessionId`, append the fresh rows, and write the file back.
 * Rows from other sessions are preserved verbatim (append-only across
 * sessions, replace within a session). Token counts are replaced, but claims
 * are not: each fresh row inherits the `claimed_by` of the dropped row with
 * the same scope, skill, model and branch (a design-bucket demotion included;
 * for an older, unmarked row see `splitClaim`), because the
 * transcript the rows are re-derived from knows nothing of claims (STE-698).
 * Run-claimed rows (`claim_source: "run"`, STE-811) are exempt both ways: a
 * fresh one keeps its own claim, and a prior one is never carried.
 */
export function writeSessionRows(
  projectRoot: string,
  sessionId: string,
  rows: TokenLedgerRow[],
): void {
  const path = ledgerPath(projectRoot);

  // Fail-open read: a corrupted line on disk must never wedge the capture
  // path (the hook would silently drop every future session's rows). The
  // capture write is mandatory, so malformed lines are dropped here
  // (self-heal) — unlike claimRowsForFR, which has no obligation to write
  // and therefore declines to persist over bytes it could not fully parse.
  const all = readLedgerRows(projectRoot);
  const existing = all.filter((row) => row.session_id !== sessionId);

  // STE-698: carry each prior row's claim onto the fresh row of the same
  // session, scope, skill, model and branch — the re-derive must not erase a
  // claim. A fresh row with no prior twin stays unclaimed, and other sessions'
  // claims are never consulted. STE-970: a prior row without `by_branch` covers
  // every branch, so its claim is split over them; a marked row for the exact
  // key, claimed or not, wins over it. STE-811: the carry applies to
  // unattributed rows only — a run claim is re-derived from the run starts,
  // so it is neither carried from nor overwritten.
  const byBranch = new Map<string, string | undefined>();
  const older = new Map<string, string>();
  for (const row of all) {
    if (row.session_id !== sessionId || row.claim_source === "run") continue;
    if (row.by_branch) byBranch.set(carryKey(row, row.git_branch), row.claimed_by);
    else if (row.claimed_by !== undefined) older.set(carryKey(row), row.claimed_by);
  }
  // Built on first need: an ordinary capture reads no FR files and starts no git.
  let ownersOf: ReturnType<typeof branchOwners> | undefined;
  const fresh = rows.map((row) => {
    if (row.claim_source === "run") return row;
    const exact = carryKey(row, row.git_branch);
    let claim = byBranch.get(exact);
    const held = byBranch.has(exact) ? undefined : older.get(carryKey(row));
    if (held !== undefined) {
      ownersOf ??= branchOwners(projectRoot);
      claim = splitClaim(held, ownersOf(row.git_branch));
    }
    return claim === undefined ? row : { ...row, claimed_by: claim };
  });

  const next = [...existing, ...fresh];
  atomicWriteLedger(path, next);
}

/**
 * Whole-ledger write via temp-file + rename so a crash or concurrent reader
 * never observes a torn (half-written) file. Concurrent read-modify-write
 * cycles can still lose the slower writer's update (last writer wins) — an
 * accepted limitation for this advisory ledger. Token counts self-correct
 * (every SessionEnd/Stop fire re-derives its whole session from the
 * transcript); a claim does not, so a claim written between a capture's read
 * and its write is lost until the next `claimRowsForFR` run re-claims it.
 * Claims already on disk at a capture's read are carried forward by
 * `writeSessionRows`.
 */
function atomicWriteLedger(path: string, rows: TokenLedgerRow[]): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
  renameSync(tmp, path);
}

/**
 * Fail-open ledger read: `[]` when the ledger is absent or unreadable;
 * malformed lines are skipped. `sawMalformed` (when provided) is set so
 * callers that rewrite the ledger can decline to persist over garbage.
 */
export function readLedgerRows(
  projectRoot: string,
  state?: { sawMalformed?: boolean },
): TokenLedgerRow[] {
  const path = ledgerPath(projectRoot);
  if (!existsSync(path)) return [];

  let body: string;
  try {
    body = readFileSync(path, "utf-8");
  } catch {
    return [];
  }

  const rows: TokenLedgerRow[] = [];
  for (const line of body.split("\n")) {
    if (line.trim() === "") continue;
    try {
      rows.push(JSON.parse(line) as TokenLedgerRow);
    } catch {
      if (state) state.sawMalformed = true;
    }
  }
  return rows;
}

/** Rewrite the whole ledger file from `rows` (claim-persistence path). */
export function rewriteLedgerRows(
  projectRoot: string,
  rows: TokenLedgerRow[],
): void {
  atomicWriteLedger(ledgerPath(projectRoot), rows);
}

/** Sentinel `skill` value for transcript lines carrying no attributionSkill. */
const MAIN_LOOP_SENTINEL = "(main-loop)";

/** The four `message.usage` counters accumulated into every ledger row. */
const TOKEN_FIELDS = [
  "input_tokens",
  "output_tokens",
  "cache_read_input_tokens",
  "cache_creation_input_tokens",
] as const;

/** Read a numeric usage field, treating anything non-numeric as 0. */
function tokenField(usage: Record<string, unknown>, field: string): number {
  const value = usage[field];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/**
 * Pure transcript parser (AC-STE-344.2) — group assistant-turn usage by
 * `(attributionSkill ?? "(main-loop)") × message.model × gitBranch`.
 *
 * Reads the JSONL transcript and, for every line carrying `message.usage`,
 * accumulates the four token fields into a bucket keyed by
 * `(attributionSkill ?? "(main-loop)", message.model, gitBranch)`; returns one row per
 * non-empty bucket with `message_count` set to the number of contributing
 * lines.
 *
 * Fail-open (same posture as `templates/hooks/_lib/session.ts`): a missing,
 * unreadable, or whitespace-only transcript returns `[]`; malformed
 * individual lines are skipped, never thrown.
 */
export function parseTranscriptTokenUsage(
  transcriptPath: string,
): TokenLedgerRow[] {
  return aggregateTranscript(transcriptPath, () => null);
}

/** Epoch ms of an ISO timestamp, or NaN. */
function epoch(iso: unknown): number {
  return typeof iso === "string" ? Date.parse(iso) : Number.NaN;
}

/**
 * STE-811 (AC-STE-811.1) — the FR a usage line belongs to: the `fr` of the
 * latest same-skill run start at or before the line; when that `fr` is null,
 * the latest non-null `fr` (any skill) started between that run and the line.
 * `(main-loop)` lines and lines with no such run are unattributed (`null`).
 */
// Precondition: `starts` holds ONE session's run starts (the hook passes
// readRunStarts(root, sessionId)); this function never compares session ids.
/** A start's `fr` names an FR only as a non-empty string; anything else claims nothing. */
function namesFr(fr: unknown): fr is string {
  return typeof fr === "string" && fr !== "";
}

export function attributeLine(skill: string, timestamp: unknown, starts: RunStartRow[]): string | null {
  if (skill === MAIN_LOOP_SENTINEL) return null;
  const t = epoch(timestamp);
  if (Number.isNaN(t)) return null;
  const run = latestStart(starts, (s, st) => s.skill === skill && st <= t);
  if (run === null) return null;
  if (namesFr(run.fr)) return run.fr;
  const from = epoch(run.started_at);
  const inherited = latestStart(starts, (s, st) => namesFr(s.fr) && st >= from && st <= t)?.fr;
  return namesFr(inherited) ? inherited : null;
}

/** The latest-started row matching `keep` (ties go to the later row), or null. */
function latestStart(
  starts: RunStartRow[],
  keep: (start: RunStartRow, startedAt: number) => boolean,
): RunStartRow | null {
  let best: RunStartRow | null = null;
  let bestAt = Number.NEGATIVE_INFINITY;
  for (const s of starts) {
    const st = epoch(s.started_at);
    if (!keep(s, st) || st < bestAt) continue;
    best = s;
    bestAt = st;
  }
  return best;
}

/**
 * STE-811 — the parser above, with each usage line attributed to the run that
 * produced it (`attributeLine`): one row per (skill, model, FR, branch)
 * carrying `claimed_by` + `claim_source: "run"`, one per (skill, model, branch)
 * for the rest.
 * `starts` are the session's run-start rows.
 */
export function parseTranscriptTokenUsageByRun(
  transcriptPath: string,
  starts: RunStartRow[],
): TokenLedgerRow[] {
  return aggregateTranscript(transcriptPath, (skill, ts) => attributeLine(skill, ts, starts));
}

function aggregateTranscript(
  transcriptPath: string,
  frOf: (skill: string, timestamp: unknown) => string | null,
): TokenLedgerRow[] {
  if (!existsSync(transcriptPath)) {
    return [];
  }

  let body: string;
  try {
    body = readFileSync(transcriptPath, "utf-8");
  } catch {
    return [];
  }
  if (body.trim() === "") {
    return [];
  }

  const buckets = new Map<string, TokenLedgerRow>();

  for (const rawLine of body.split("\n")) {
    if (rawLine.trim() === "") continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawLine);
    } catch {
      continue; // malformed line — skip, never throw
    }
    if (typeof parsed !== "object" || parsed === null) continue;

    const entry = parsed as Record<string, unknown>;
    const message = entry.message;
    if (typeof message !== "object" || message === null) continue;

    const { model, usage } = message as Record<string, unknown>;
    if (typeof model !== "string") continue;
    if (typeof usage !== "object" || usage === null) continue;

    const usageRecord = usage as Record<string, unknown>;
    const skill =
      typeof entry.attributionSkill === "string"
        ? entry.attributionSkill
        : MAIN_LOOP_SENTINEL;

    const fr = frOf(skill, entry.timestamp);
    const branch = typeof entry.gitBranch === "string" ? entry.gitBranch : "";
    const key = `${skill}\u0000${model}\u0000${fr ?? ""}\u0000${branch}`;
    let row = buckets.get(key);
    if (!row) {
      row = {
        schema: TOKEN_LEDGER_SCHEMA,
        ts:
          typeof entry.timestamp === "string"
            ? entry.timestamp
            : new Date().toISOString(),
        session_id: typeof entry.sessionId === "string" ? entry.sessionId : "",
        git_branch: branch,
        skill,
        model,
        input_tokens: 0,
        output_tokens: 0,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
        message_count: 0,
        by_branch: true,
      };
      if (fr !== null) {
        row.claimed_by = fr;
        row.claim_source = "run";
      }
      buckets.set(key, row);
    }

    for (const field of TOKEN_FIELDS) {
      row[field] += tokenField(usageRecord, field);
    }
    row.message_count += 1;
  }

  return [...buckets.values()];
}
