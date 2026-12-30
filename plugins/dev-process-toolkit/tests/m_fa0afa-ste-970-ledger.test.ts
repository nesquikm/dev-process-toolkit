// STE-970 — the token ledger keeps a row per git branch.
//
// AC-STE-970.1, .2, .3, .13, .16, and the ledger mutations of .15.
// All ids, branches, sessions and token numbers are invented.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { forkChildRows } from "../adapters/_shared/src/fork_child_tokens";
import {
  DESIGN_BUCKET,
  ledgerPath,
  parseTranscriptTokenUsage,
  parseTranscriptTokenUsageByRun,
  readLedgerRows,
  writeSessionRows,
  type TokenLedgerRow,
} from "../adapters/_shared/src/token_usage";
import { claimRowsForFR } from "../adapters/_shared/src/token_stats_render";
import type { RunStartRow } from "../adapters/_shared/src/run_start_ledger";

/** `by_branch` is the mark AC-STE-970.1 adds. */
type Row = TokenLedgerRow & { by_branch?: true };

const SID = "syn-session-970";
const MODEL = "claude-opus-synthetic";
const SKILL = "dev-process-toolkit:implement";
const MAIN_LOOP = "(main-loop)";
const A_BRANCH = "fix/ste-1-alpha";
const B_BRANCH = "fix/ste-2-beta";

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ste-970-ledger-"));
  writeFileSync(
    join(root, "CLAUDE.md"),
    "# Synthetic\n\n## Task Tracking\n\nmode: linear\n\n### Linear\n\nteam: STE\nproject: Synthetic\n",
  );
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** One transcript usage line; `n` scales all four counters. */
function line(branch: string, n: number, skill: string | null = SKILL, minute = 0): string {
  return JSON.stringify({
    type: "assistant",
    timestamp: `2026-12-01T10:${String(minute).padStart(2, "0")}:00.000Z`,
    sessionId: SID,
    gitBranch: branch,
    ...(skill === null ? {} : { attributionSkill: skill }),
    message: {
      role: "assistant",
      model: MODEL,
      usage: {
        input_tokens: n,
        output_tokens: 2 * n,
        cache_read_input_tokens: 3 * n,
        cache_creation_input_tokens: 4 * n,
      },
    },
  });
}

function transcript(lines: string[], name = "transcript.jsonl"): string {
  const file = join(root, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, lines.join("\n") + "\n");
  return file;
}

/** A ledger row; output_tokens is `n`. */
function row(branch: string, n: number, extra: Partial<Row> = {}): Row {
  return {
    schema: "token-ledger/v1",
    ts: "2026-12-01T10:00:00.000Z",
    session_id: SID,
    git_branch: branch,
    skill: SKILL,
    model: MODEL,
    input_tokens: n,
    output_tokens: n,
    cache_read_input_tokens: n,
    cache_creation_input_tokens: n,
    message_count: 1,
    ...extra,
  };
}

const marked = (branch: string, n: number, extra: Partial<Row> = {}): Row =>
  row(branch, n, { by_branch: true, ...extra });

function seed(rows: Row[]): void {
  mkdirSync(dirname(ledgerPath(root)), { recursive: true });
  writeFileSync(ledgerPath(root), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
}

const onDisk = (): Row[] => readLedgerRows(root) as Row[];

/** [branch, scope, claim, output tokens] per ledger row, sorted. */
function claims(): [string, string, string, number][] {
  return onDisk()
    .map((r): [string, string, string, number] => [
      r.git_branch,
      r.scope ?? "parent",
      r.claimed_by ?? "(unclaimed)",
      r.output_tokens,
    ])
    .sort((a, b) => `${a[0]} ${a[1]}`.localeCompare(`${b[0]} ${b[1]}`));
}

const outputSum = (rows: TokenLedgerRow[]): number => rows.reduce((s, r) => s + r.output_tokens, 0);

describe("AC-STE-970.1 — one captured row per branch", () => {
  test("MUTATION: dropping the branch from the capture key", () => {
    const file = transcript([
      line(A_BRANCH, 1, SKILL, 0),
      line(B_BRANCH, 10, SKILL, 1),
      line(A_BRANCH, 100, SKILL, 2),
    ]);

    const rows = parseTranscriptTokenUsage(file) as Row[];

    const base = { schema: "token-ledger/v1", session_id: SID, skill: SKILL, model: MODEL, by_branch: true as const };
    expect(rows).toEqual([
      {
        ...base,
        ts: "2026-12-01T10:00:00.000Z",
        git_branch: A_BRANCH,
        input_tokens: 101,
        output_tokens: 202,
        cache_read_input_tokens: 303,
        cache_creation_input_tokens: 404,
        message_count: 2,
      },
      {
        ...base,
        ts: "2026-12-01T10:01:00.000Z",
        git_branch: B_BRANCH,
        input_tokens: 10,
        output_tokens: 20,
        cache_read_input_tokens: 30,
        cache_creation_input_tokens: 40,
        message_count: 1,
      },
    ]);
  });

  test("run-attributed lines are kept apart by FR and by branch", () => {
    const start = (fr: string, minute: number): RunStartRow =>
      ({
        schema: "dpt-run-start/1",
        session_id: SID,
        skill: SKILL,
        fr,
        started_at: `2026-12-01T10:${String(minute).padStart(2, "0")}:00.000Z`,
        settings_hash: "0".repeat(64),
        settings: {},
        plugin_version: "0.0.0-synthetic",
        registration: "current",
      }) as RunStartRow;
    const file = transcript([
      line("main", 1, SKILL, 1),
      line(A_BRANCH, 10, SKILL, 2),
      line("main", 100, SKILL, 11),
      line(A_BRANCH, 1000, SKILL, 12),
    ]);

    const rows = parseTranscriptTokenUsageByRun(file, [start("STE-1", 0), start("STE-2", 10)]) as Row[];

    expect(rows.map((r) => [r.claimed_by, r.git_branch, r.input_tokens, r.claim_source, r.by_branch])).toEqual([
      ["STE-1", "main", 1, "run", true],
      ["STE-1", A_BRANCH, 10, "run", true],
      ["STE-2", "main", 100, "run", true],
      ["STE-2", A_BRANCH, 1000, "run", true],
    ]);
  });
});

describe("AC-STE-970.2 — a claim carries over to the same branch only", () => {
  test("MUTATION: dropping the branch from the carry-over key", () => {
    seed([marked(A_BRANCH, 1, { claimed_by: "STE-1" }), marked("main", 2, { claimed_by: "STE-2" })]);

    writeSessionRows(root, SID, [marked(A_BRANCH, 10), marked("main", 20), marked("wip/idea", 40)]);

    expect(claims()).toEqual([
      [A_BRANCH, "parent", "STE-1", 10],
      ["main", "parent", "STE-2", 20],
      ["wip/idea", "parent", "(unclaimed)", 40],
    ]);
  });
});

describe("AC-STE-970.3 — forked children are kept apart by branch", () => {
  const CHILD = "dev-process-toolkit:tdd-implement";

  /** A parent transcript and one finished child per entry of `children`. */
  function forkLayout(children: Record<string, string[]>): string {
    const parent = transcript(
      Object.keys(children).map((id) =>
        JSON.stringify({
          type: "user",
          timestamp: "2026-12-01T10:00:00.000Z",
          sessionId: SID,
          toolUseResult: { status: "forked", agentId: id },
        }),
      ),
      `${SID}.jsonl`,
    );
    for (const [id, lines] of Object.entries(children)) {
      transcript(lines, join(SID, "subagents", `agent-${id}.jsonl`));
      const dir = join(root, SID, "subagents");
      writeFileSync(join(dir, `agent-${id}.forked-skill.json`), JSON.stringify({ skillName: CHILD }));
      writeFileSync(join(dir, `agent-${id}.meta.json`), JSON.stringify({ finished: true }));
    }
    return parent;
  }

  test("MUTATION: dropping the branch from the fork key", () => {
    const parent = forkLayout({
      a0000000000000001: [line(A_BRANCH, 1, null, 1), line(B_BRANCH, 10, null, 2)],
      a0000000000000002: [line(B_BRANCH, 100, null, 3)],
    });

    const rows = forkChildRows(parent, SID) as Row[];

    expect(rows.map((r) => [r.git_branch, r.skill, r.scope, r.input_tokens, r.message_count, r.by_branch])).toEqual([
      [A_BRANCH, CHILD, "fork", 1, 1, true],
      [B_BRANCH, CHILD, "fork", 110, 2, true],
    ]);
  });

  test("a fork row's claim stays on its own branch across a re-capture", () => {
    seed([marked(A_BRANCH, 1, { scope: "fork", claimed_by: "STE-1" }), marked(A_BRANCH, 2)]);

    writeSessionRows(root, SID, [
      marked(A_BRANCH, 10, { scope: "fork" }),
      marked(B_BRANCH, 20, { scope: "fork" }),
      marked(A_BRANCH, 40),
    ]);

    expect(claims()).toEqual([
      [A_BRANCH, "fork", "STE-1", 10],
      [A_BRANCH, "parent", "(unclaimed)", 40],
      [B_BRANCH, "fork", "(unclaimed)", 20],
    ]);
  });
});

describe("AC-STE-970.13 — an old ledger row splits by branch on re-capture", () => {
  /** What an older toolkit left: one unmarked row under the first branch's name. */
  const oldRow = (n: number, claim = "STE-1"): Row => row("main", n, { claimed_by: claim });

  test("MUTATION: an old claim kept on one part only (control)", () => {
    seed([oldRow(7)]);

    writeSessionRows(root, SID, [marked("main", 1), marked(A_BRANCH, 2), marked("wip/idea", 4)]);

    expect(claims()).toEqual([
      [A_BRANCH, "parent", "STE-1", 2],
      ["main", "parent", "STE-1", 1],
      ["wip/idea", "parent", "STE-1", 4],
    ]);
    expect(outputSum(onDisk())).toBe(7);
  });

  test("MUTATION: an old claim kept on a part of another FR's branch", () => {
    seed([oldRow(7)]);

    writeSessionRows(root, SID, [marked("main", 1), marked(A_BRANCH, 2), marked(B_BRANCH, 4)]);

    expect(claims()).toEqual([
      [A_BRANCH, "parent", "STE-1", 2],
      [B_BRANCH, "parent", "STE-2", 4],
      ["main", "parent", "STE-1", 1],
    ]);
  });

  test("a branch of two other FRs stays unclaimed, and one that also names the old holder keeps the claim", () => {
    seed([oldRow(7)]);

    writeSessionRows(root, SID, [
      marked("main", 1),
      marked("fix/ste-2-ste-3-joint", 2),
      marked("fix/ste-1-ste-2-joint", 4),
    ]);

    expect(claims()).toEqual([
      ["fix/ste-1-ste-2-joint", "parent", "STE-1", 4],
      ["fix/ste-2-ste-3-joint", "parent", "(unclaimed)", 2],
      ["main", "parent", "STE-1", 1],
    ]);
  });

  test("an old holder written in lower case is the same FR, and its branch's part gets the owner's spelling", () => {
    seed([oldRow(7, "ste-1")]);

    writeSessionRows(root, SID, [marked(A_BRANCH, 1), marked("fix/ste-1-ste-2-joint", 2), marked(B_BRANCH, 4)]);

    expect(claims()).toEqual([
      [A_BRANCH, "parent", "STE-1", 1],
      ["fix/ste-1-ste-2-joint", "parent", "STE-1", 2],
      [B_BRANCH, "parent", "STE-2", 4],
    ]);
  });

  test("an old row in the design bucket: the part of one FR's branch goes to that FR, the rest stays", () => {
    seed([oldRow(15, DESIGN_BUCKET)]);

    writeSessionRows(root, SID, [
      marked("main", 1),
      marked(A_BRANCH, 2),
      marked(B_BRANCH, 4),
      marked("fix/ste-1-ste-2-joint", 8),
    ]);

    expect(claims()).toEqual([
      [A_BRANCH, "parent", "STE-1", 2],
      ["fix/ste-1-ste-2-joint", "parent", DESIGN_BUCKET, 8],
      [B_BRANCH, "parent", "STE-2", 4],
      ["main", "parent", DESIGN_BUCKET, 1],
    ]);
  });

  test("an old row that nobody claimed gives unclaimed parts", () => {
    seed([row("main", 3)]);

    writeSessionRows(root, SID, [marked("main", 1), marked(B_BRANCH, 2)]);

    expect(claims().map((c) => c[2])).toEqual(["(unclaimed)", "(unclaimed)"]);
  });

  test("fork rows of an old ledger split by the same rule", () => {
    seed([row("main", 6, { scope: "fork", claimed_by: "STE-1" })]);

    writeSessionRows(root, SID, [marked("main", 2, { scope: "fork" }), marked(B_BRANCH, 4, { scope: "fork" })]);

    expect(claims()).toEqual([
      [B_BRANCH, "fork", "STE-2", 4],
      ["main", "fork", "STE-1", 2],
    ]);
  });

  test("each FR's milestone gets its own part, both together keep the total, and a second split changes nothing", () => {
    seed([oldRow(7)]);
    const fresh = (): Row[] => [marked("main", 1), marked(A_BRANCH, 2), marked(B_BRANCH, 4)];

    writeSessionRows(root, SID, fresh());
    const of = (fr: string): number => outputSum(onDisk().filter((r) => r.claimed_by === fr));
    expect([of("STE-1"), of("STE-2"), outputSum(onDisk())]).toEqual([3, 4, 7]);

    const first = readFileSync(ledgerPath(root), "utf-8");
    writeSessionRows(root, SID, fresh());
    expect(readFileSync(ledgerPath(root), "utf-8")).toBe(first);
  });

  test("the part given to the second FR is counted once when it renders later", () => {
    seed([oldRow(7)]);
    writeSessionRows(root, SID, [marked("main", 1), marked(A_BRANCH, 2), marked(B_BRANCH, 4)]);

    const opts = { branch: B_BRANCH, sessionLineage: [SID], brainstormClaim: "STE-2" };
    claimRowsForFR(root, opts);
    const again = claimRowsForFR(root, opts);

    expect(again.map((r) => [r.git_branch, r.output_tokens])).toEqual([[B_BRANCH, 4]]);
    expect(outputSum(onDisk())).toBe(7);
  });

  test("an old row not captured again is read by the branch it records", () => {
    seed([row(A_BRANCH, 7)]);

    const selected = claimRowsForFR(root, { branch: B_BRANCH, sessionLineage: [SID], brainstormClaim: "STE-2" });

    expect(selected).toEqual([]);
    expect(claims()).toEqual([[A_BRANCH, "parent", "(unclaimed)", 7]]);
  });
});

describe("AC-STE-970.16 — a ledger shared with an older toolkit", () => {
  test("(control) reading and rewriting the ledger keeps a mark the reader doesn't know", () => {
    const odd = { ...row("main", 1), a_later_mark: true } as Row;
    seed([odd, row("main", 2, { session_id: "syn-session-other" })]);

    writeSessionRows(root, "syn-session-other", [marked("main", 2, { session_id: "syn-session-other" })]);

    expect(onDisk().find((r) => r.output_tokens === 1)).toEqual(odd);
  });

  // The older toolkit's own behavior is not run here: these rows are the shape
  // it leaves after capturing a marked session again (one folded row, one claim,
  // no mark), next to a marked row of a session it did not capture.
  test("the next capture splits the folded row, keeps the total and leaves the other session's mark", () => {
    const untouched = marked(A_BRANCH, 50, { session_id: "syn-session-other", claimed_by: "STE-1" });
    seed([untouched, row("main", 6, { claimed_by: "STE-1", skill: MAIN_LOOP })]);

    writeSessionRows(root, SID, parseTranscriptTokenUsage(
      transcript([line("main", 1, null, 0), line(B_BRANCH, 2, null, 1)]),
    ));

    const mine = onDisk().filter((r) => r.session_id === SID);
    expect(mine.map((r) => [r.git_branch, r.claimed_by, r.output_tokens, r.by_branch])).toEqual([
      ["main", "STE-1", 2, true],
      [B_BRANCH, "STE-2", 4, true],
    ]);
    expect(onDisk().filter((r) => r.session_id !== SID)).toEqual([untouched]);
  });
});
