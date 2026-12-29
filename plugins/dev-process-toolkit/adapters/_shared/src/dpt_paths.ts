// STE-382 AC-STE-382.1 — `.dpt` path single-source-of-truth.
//
// The sole composer of `.dpt` path literals. Every consumer that needs a
// toolkit-owned path imports from here; no other module composes a `.dpt`
// string literal. Pure path composition — no I/O, no mkdir, no existence
// checks — mirroring `token_usage.ts`'s `ledgerPath()`, the one genuine
// single-source that already existed pre-M104. Callers that need a directory
// on disk own the mkdir themselves.
//
// AC-STE-382.7 — the canonical tree keeps `locks`, `ledger`, and `scratch` as
// disjoint sibling subtrees directly under `.dpt`:
//
//   <projectRoot>/.dpt/
//   ├── locks/                      → plan locks (flat files only)
//   ├── ledger/token-ledger.jsonl   → append-only token ledger
//   └── scratch/<ulid>/             → per-run research scratch
//
// That disjointness is what dissolves the EISDIR collision by layout: pre-M104
// the research scratch lived one level *inside* the flat lock folder itself,
// putting a directory inside the very folder `findStaleLocks` readFileSync's
// without an isDirectory guard. The new tree makes that shape unrepresentable.
// (The retired folder names are recorded in the M104 FRs + CHANGELOG; naming
// them here would resurrect the literals STE-384's drift meta-test retires.)

import { createHash } from "node:crypto";
import { join } from "node:path";

/** The toolkit-owned root: `<projectRoot>/.dpt`. */
export function dptRoot(projectRoot: string): string {
  return join(projectRoot, ".dpt");
}

/** Plan-lock directory: `<projectRoot>/.dpt/locks`. Flat lock files only. */
export function locksDir(projectRoot: string): string {
  return join(dptRoot(projectRoot), "locks");
}

/** Token ledger: `<projectRoot>/.dpt/ledger/token-ledger.jsonl`. */
export function ledgerPath(projectRoot: string): string {
  return join(dptRoot(projectRoot), "ledger", "token-ledger.jsonl");
}

/**
 * Research-scratch root: `<projectRoot>/.dpt/scratch`.
 *
 * The subtree the probe walkers (#41, #64) recurse from; per-run writers want
 * `scratchDir` instead. Exported so that walking the root never requires a
 * caller to compose a `.dpt` sub-path itself (AC-STE-382.1).
 */
export function scratchRoot(projectRoot: string): string {
  return join(dptRoot(projectRoot), "scratch");
}

/** Per-run research scratch: `<projectRoot>/.dpt/scratch/<ulid>`. */
export function scratchDir(projectRoot: string, ulid: string): string {
  return join(scratchRoot(projectRoot), ulid);
}

/**
 * Advisory-note store: `<projectRoot>/.dpt/ledger/advisory-notes.md` (STE-533).
 *
 * The FULL advisory list every `/implement` run appends, and the path the
 * step-14 report's bounded `## Advisory notes` line cites. It sits under
 * `ledger/` for the reason `checkoutIdPath` does: that subtree is this layout's
 * declared home for state that must OUTLIVE a run, it is already covered by
 * `.dpt/.gitignore`'s CLOSED rule set (STE-383 AC-STE-383.1) so no fourth rule
 * is needed, and it is not the per-run `scratch/` tree, which is pruned.
 *
 * Composed here rather than in `implement_advisory_notes.ts` so that module
 * carries no `.dpt` literal of its own (AC-STE-382.1).
 */
export function advisoryNotesPath(projectRoot: string): string {
  return join(dptRoot(projectRoot), "ledger", "advisory-notes.md");
}

/** The lock on the departures file of this checkout (STE-977); `ledger/` is ignored by git. */
export function departuresLockPath(projectRoot: string): string {
  return join(dptRoot(projectRoot), "ledger", "best-practices-departures.lock");
}

/** Design-check record of one FR: `<projectRoot>/.dpt/ledger/best-practices-design/<FR id>.json` (STE-979). */
export function designRecordPath(projectRoot: string, frId: string): string {
  return join(dptRoot(projectRoot), "ledger", "best-practices-design", `${frId}.json`);
}

/**
 * Skip baseline: `<projectRoot>/.dpt/skip-baseline.json` (STE-509).
 *
 * One store of the pre-work skip count, keyed by TRUNK COMMIT (M136 /
 * STE-527; it was branch-keyed under STE-509).
 * Composed here rather than in `skip_baseline.ts` so that module carries no
 * `.dpt` literal of its own (AC-STE-382.1).
 */
export function skipBaselinePath(projectRoot: string): string {
  return join(dptRoot(projectRoot), "skip-baseline.json");
}

/**
 * Checkout identity: `<projectRoot>/.dpt/ledger/checkout-id` (STE-527).
 *
 * One opaque id minted once per working tree, so a skip baseline can say which
 * checkout measured it. Composed here for the same reason the store's path is
 * (AC-STE-382.1): `skip_baseline.ts` carries no `.dpt` literal of its own.
 *
 * It sits UNDER `ledger/` rather than directly under `.dpt/` on purpose. The id
 * must never be committed — a travelling id is exactly the thing AC-STE-527.7
 * refuses — and `.dpt/.gitignore`'s rule set is deliberately CLOSED (STE-383
 * AC-STE-383.1). Living inside the already-ignored, durable machine-local
 * subtree makes the id untracked by layout instead of by a fourth rule, and
 * keeps it out of the disposable `scratch/` tree, which is pruned per run and
 * walked by the research probes. `ledger/` is a flat, ignored home for state
 * that must outlive a run; `token-ledger.jsonl` is its other occupant.
 */
export function checkoutIdPath(projectRoot: string): string {
  return join(dptRoot(projectRoot), "ledger", "checkout-id");
}

/**
 * Smoke run ledger: `<projectRoot>/.dpt/ledger/smoke-run-<runId>.jsonl` (STE-594).
 *
 * One append-only file per `/conformance-loop` or `/smoke-test` run, naming
 * every `claude -p` session that run spawned, so a run's cleanup can be scoped
 * to exactly the sessions it owned. It sits under `ledger/` for the reason
 * `checkoutIdPath` does: durable machine-local state that the CLOSED
 * `.dpt/.gitignore` rule set already ignores (STE-383), and outside `/tmp`, so
 * it survives a reboot. Composed here so `smoke_run_ledger.ts` carries no
 * `.dpt` literal of its own (AC-STE-382.1).
 */
export function smokeRunLedgerPath(projectRoot: string, runId: string): string {
  return join(dptRoot(projectRoot), "ledger", `smoke-run-${runId}.jsonl`);
}

/** A session id is path-safe when it is one non-dot path segment of `[A-Za-z0-9._-]`. */
function assertPathSafeSessionId(sessionId: string): void {
  if (
    typeof sessionId !== "string" ||
    !/^[A-Za-z0-9._-]+$/.test(sessionId) ||
    sessionId === "." ||
    sessionId === ".."
  ) {
    throw new Error(`receiptsDir: session id ${JSON.stringify(sessionId)} is not path-safe`);
  }
}

/**
 * Run-start ledger: `<projectRoot>/.dpt/ledger/run-starts.jsonl` (STE-810).
 *
 * One append-only file of `dpt-run-start/1` rows, one per skill start, each
 * carrying the settings snapshot that run started under. The only composer of
 * the path, so `run_start.ts` carries no `.dpt` literal (AC-STE-382.1).
 */
export function runStartLedgerPath(projectRoot: string): string {
  return join(dptRoot(projectRoot), "ledger", "run-starts.jsonl");
}

/**
 * Tracker-write receipts: `<projectRoot>/.dpt/ledger/receipts/<sessionId>` (STE-602).
 *
 * The ONLY composer of the receipts path (AC-STE-602.7). It sits under
 * `ledger/` so the CLOSED `.dpt/.gitignore` rule set already ignores it — no
 * fourth rule, no nested ignore file. Throws on an empty or path-unsafe
 * session id rather than composing an escaping path.
 */
export function receiptsDir(projectRoot: string, sessionId: string): string {
  assertPathSafeSessionId(sessionId);
  return join(receiptsRoot(projectRoot), sessionId);
}

/**
 * The directory holding every session's receipts, `<projectRoot>/.dpt/ledger/receipts`.
 * Composed here, beside `receiptsDir`, so a reader that walks all sessions (the
 * live grader) does not become a second composer of the segment (AC-STE-602.7).
 */
export function receiptsRoot(projectRoot: string): string {
  return join(dptRoot(projectRoot), "ledger", "receipts");
}

/**
 * Tool-call capture rows: `<projectRoot>/.dpt/ledger/tool-calls/<sessionId>.jsonl` (STE-716).
 *
 * The only composer of the tool-call ledger path. Under `ledger/`, so the
 * `.dpt/.gitignore` rule set already ignores it. Throws on a path-unsafe
 * session id rather than composing an escaping path.
 */
export function toolCallLedgerPath(projectRoot: string, sessionId: string): string {
  assertPathSafeSessionId(sessionId);
  return join(dptRoot(projectRoot), "ledger", "tool-calls", `${sessionId}.jsonl`);
}

/**
 * Tool-call timeline: `<projectRoot>/.dpt/ledger/tool-calls/<sessionId>.timeline.json` (STE-717).
 *
 * The only composer of the timeline path, beside the capture rows it folds.
 * Throws on a path-unsafe session id rather than composing an escaping path.
 */
export function toolCallTimelinePath(projectRoot: string, sessionId: string): string {
  assertPathSafeSessionId(sessionId);
  return join(dptRoot(projectRoot), "ledger", "tool-calls", `${sessionId}.timeline.json`);
}

/**
 * Gate-step logs: `<projectRoot>/.dpt/ledger/gate-steps/<sessionId>` (STE-724).
 *
 * The only composer of the directory the reuse front door writes each gated
 * command's stdout and stderr to. Under `ledger/`, so the `.dpt/.gitignore`
 * rule set already ignores it and a log never dirties the reuse key. Throws on
 * a path-unsafe session id rather than composing an escaping path.
 */
export function gateStepLogsDir(projectRoot: string, sessionId: string): string {
  assertPathSafeSessionId(sessionId);
  return join(dptRoot(projectRoot), "ledger", "gate-steps", sessionId);
}

/**
 * /retro reports: `<projectRoot>/.dpt/ledger/retro` (STE-719).
 *
 * The only composer of the report directory. Under `ledger/`, so the
 * `.dpt/.gitignore` rule set already ignores it.
 */
export function retroReportsDir(projectRoot: string): string {
  return join(dptRoot(projectRoot), "ledger", "retro");
}

/**
 * /doc-review pages: `<projectRoot>/.dpt/ledger/doc-review`.
 *
 * The only composer of the page directory. A page is a working artifact, never
 * a source, so it lives under `ledger/`, which `.dpt/.gitignore` already ignores.
 */
export function docReviewPagesDir(projectRoot: string): string {
  return join(dptRoot(projectRoot), "ledger", "doc-review");
}

/**
 * Best-practices lens record, one per branch:
 * `<projectRoot>/.dpt/ledger/best-practices-lens/<sha256 of the branch>.json` (STE-978).
 *
 * The only composer of the path. The branch is hashed, so any branch name
 * yields one plain file name.
 */
export function lensRecordPath(projectRoot: string, branch: string): string {
  const name = createHash("sha256").update(branch).digest("hex");
  return join(dptRoot(projectRoot), "ledger", "best-practices-lens", `${name}.json`);
}

/**
 * Feature-video workspace root: `<projectRoot>/.dpt/video` (STE-663).
 *
 * The only composer of the video subtree (AC-STE-663.1). `config.yaml`,
 * `style.yaml` and `scenarios/` are tracked; `work/` is machine-local.
 */
export function videoRoot(projectRoot: string): string {
  return join(dptRoot(projectRoot), "video");
}

/** Video config: `<projectRoot>/.dpt/video/config.yaml`. */
export function videoConfigPath(projectRoot: string): string {
  return join(videoRoot(projectRoot), "config.yaml");
}

/** Video style: `<projectRoot>/.dpt/video/style.yaml`. */
export function videoStylePath(projectRoot: string): string {
  return join(videoRoot(projectRoot), "style.yaml");
}

/** Video scenarios: `<projectRoot>/.dpt/video/scenarios`. */
export function videoScenariosDir(projectRoot: string): string {
  return join(videoRoot(projectRoot), "scenarios");
}

/** Video work root: `<projectRoot>/.dpt/video/work` (machine-local, ignored). */
export function videoWorkRoot(projectRoot: string): string {
  return join(videoRoot(projectRoot), "work");
}

/** Per-video work dir: `<projectRoot>/.dpt/video/work/<slug>`. */
export function videoWorkDir(projectRoot: string, slug: string): string {
  return join(videoWorkRoot(projectRoot), slug);
}

/** Video footage: `<projectRoot>/.dpt/video/footage` (the footage recorder's sources). */
export function videoFootageDir(projectRoot: string): string {
  return join(videoRoot(projectRoot), "footage");
}

/** Toolkit key file: `<projectRoot>/.dpt/.env` (machine-local, ignored). */
export function dptEnvPath(projectRoot: string): string {
  return join(dptRoot(projectRoot), ".env");
}
