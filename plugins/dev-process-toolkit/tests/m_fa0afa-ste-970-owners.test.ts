// STE-970 — which FRs a branch belongs to, and what an FR's claim leaves out.
//
// AC-STE-970.4 to .12, and the ownership mutations of .15.
// All ids, branches, sessions and token numbers are invented.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
  ledgerPath,
  parseTranscriptTokenUsage,
  readLedgerRows,
  writeSessionRows,
  type TokenLedgerRow,
} from "../adapters/_shared/src/token_usage";
import * as render from "../adapters/_shared/src/token_stats_render";

type Row = TokenLedgerRow & { by_branch?: true };
type Opts = render.FilterRowsForFROptions;

const SID = "syn-session-970";
const MODEL = "claude-opus-synthetic";
const SKILL = "dev-process-toolkit:implement";
const BRAINSTORM = "dev-process-toolkit:brainstorm";
const SPEC_WRITE = "dev-process-toolkit:spec-write";
const DESIGN = "design/exploration";
const A = "STE-1";
const B = "STE-2";
const A_BRANCH = "fix/ste-1-alpha";
const B_BRANCH = "fix/ste-2-beta";

const LINEAR = "# Synthetic\n\n## Task Tracking\n\nmode: linear\n\n### Linear\n\nteam: STE\nproject: Synthetic\n";
const JIRA = "# Synthetic\n\n## Task Tracking\n\nmode: jira\n\n### Jira\n\nproject: ABC\n";
const NONE = "# Synthetic\n\n## Task Tracking\n\nmode: none\n";

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ste-970-owners-"));
  put("CLAUDE.md", LINEAR);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function put(path: string, body: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), body);
}

/** An FR file as the toolkit writes it: its identity is in the frontmatter. */
function putFR(id: string, dir = "specs/frs", identity = `tracker:\n  linear: ${id}`): void {
  put(`${dir}/${id}.md`, `---\ntitle: Synthetic\nmilestone: M7\n${identity}\n---\n\n# ${id}\n`);
}

/** Commits the whole fixture and points `branch` at the commit. */
function commitOnBranch(branch: string): void {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
  const git = (...args: string[]): void => {
    const r = spawnSync(
      "git",
      ["-c", "user.name=Synthetic", "-c", "user.email=synthetic@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args],
      { cwd: root, env, encoding: "utf-8" },
    );
    if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
  };
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "chore: seed");
  git("branch", branch);
}

const LOCAL_ID = "id: fr_01JZ0000000000000000VDTQ42";

async function owners(branch: string): Promise<string[]> {
  const { branchOwners } = await import("../adapters/_shared/src/branch_owner");
  return [...branchOwners(root)(branch)].sort();
}

/** `claimRowsForFRReport`, looked up at call time so its absence fails one test at a time. */
function report(opts: Opts): { rows: TokenLedgerRow[]; withheld: number } {
  const fn = (render as unknown as Record<string, unknown>).claimRowsForFRReport;
  if (typeof fn !== "function") throw new Error("token_stats_render does not export claimRowsForFRReport");
  return (fn as (r: string, o: Opts) => { rows: TokenLedgerRow[]; withheld: number })(root, opts);
}

const opts = (claimant: string, branch: string): Opts => ({
  branch,
  sessionLineage: [SID],
  brainstormClaim: claimant,
});

/** A marked ledger row; every counter is `n`, so `n` identifies the row. */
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
    by_branch: true,
    ...extra,
  };
}

function seed(rows: Row[]): void {
  put(".keep", "");
  mkdirSync(dirname(ledgerPath(root)), { recursive: true });
  writeFileSync(ledgerPath(root), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
}

const ledgerBytes = (): string => readFileSync(ledgerPath(root), "utf-8");

/** output tokens → claim, for every ledger row. */
function claims(): Record<number, string> {
  return Object.fromEntries(readLedgerRows(root).map((r) => [r.output_tokens, r.claimed_by ?? "(unclaimed)"]));
}

const picked = (rows: TokenLedgerRow[]): number[] => rows.map((r) => r.output_tokens).sort((a, b) => a - b);

describe("AC-STE-970.4 — the FRs a branch belongs to", () => {
  test("MUTATION: an own-prefix id that needs a file", async () => {
    expect(await owners("fix/ste-12-x")).toEqual(["STE-12"]);
    expect(await owners("feat/STE-12-X")).toEqual(["STE-12"]);
  });

  test("MUTATION: `STE-1` found in `ste-12`", async () => {
    putFR("STE-1");
    expect(await owners("fix/ste-12-x")).toEqual(["STE-12"]);
    expect(await owners("fix/xste-1-x")).toEqual([]);
  });

  test("MUTATION: an id with a foreign prefix and no FR file as an owner", async () => {
    expect(await owners("fix/retry-3-times")).toEqual([]);
  });

  test("a foreign-prefix id counts with a live FR file", async () => {
    putFR("RETRY-3");
    expect(await owners("fix/retry-3-times")).toEqual(["RETRY-3"]);
  });

  test("a foreign-prefix id counts with an archived FR file", async () => {
    putFR("OLD-8", "specs/frs/archive");
    expect(await owners("fix/old-8-again")).toEqual(["OLD-8"]);
  });

  test("a branch that holds two ids belongs to both", async () => {
    expect(await owners("fix/ste-2-and-ste-3")).toEqual(["STE-2", "STE-3"]);
  });

  test("branches that name no FR belong to none", async () => {
    for (const branch of ["main", "develop", "HEAD", "wip/idea", "feat/m7-synthetic-milestone", ""]) {
      expect([branch, await owners(branch)]).toEqual([branch, []]);
    }
  });

  test("a Jira project key is the own prefix", async () => {
    put("CLAUDE.md", JIRA);
    expect(await owners("fix/abc-4-x")).toEqual(["ABC-4"]);
    expect(await owners("fix/ste-4-x")).toEqual([]);
  });

  test("without a tracker an FR file in the checkout counts, and no file means no owner", async () => {
    put("CLAUDE.md", NONE);
    putFR("VDTQ42", "specs/frs", LOCAL_ID);
    expect(await owners("feat/vdtq42-local")).toEqual(["VDTQ42"]);
    expect(await owners("feat/ste-12-x")).toEqual([]);
  });

  test("without a tracker an FR file that is only on the named branch counts", async () => {
    put("CLAUDE.md", NONE);
    putFR("VDTQ42", "specs/frs", LOCAL_ID);
    commitOnBranch("feat/vdtq42-local");
    rmSync(join(root, "specs", "frs", "VDTQ42.md"));

    expect(await owners("feat/vdtq42-local")).toEqual(["VDTQ42"]);
  });

  test("a file in specs/frs that is no FR owns no branch, and its rows are claimed as today", async () => {
    put("specs/frs/README.md", "# About these files\n");
    put("specs/frs/index.md", "---\ntitle: Index\n---\n\n# Index\n");
    put("specs/frs/archive/notes.md", "# Notes\n");
    for (const branch of ["docs/readme-fix", "feat/index-speed", "docs/notes"]) {
      expect([branch, await owners(branch)]).toEqual([branch, []]);
    }
    seed([row("docs/readme-fix", 1)]);

    const result = report(opts(A, A_BRANCH));

    expect(picked(result.rows)).toEqual([1]);
    expect(result.withheld).toBe(0);
  });

  test("a README that is only on the named branch owns nothing either", async () => {
    put("CLAUDE.md", NONE);
    put("specs/frs/README.md", "# About these files\n");
    commitOnBranch("docs/readme-fix");
    rmSync(join(root, "specs", "frs", "README.md"));

    expect(await owners("docs/readme-fix")).toEqual([]);
  });

  test("an owner is spelled as its FR file is", async () => {
    putFR("ste-2");
    expect(await owners("fix/STE-2-beta")).toEqual(["ste-2"]);
  });
});

describe("AC-STE-970.5 — only another FR's branch withholds a row", () => {
  test("a row on another FR's branch gets no mark, also when that branch is checked out", () => {
    seed([row(A_BRANCH, 1), row(B_BRANCH, 2), row("fix/ste-1-ste-2-joint", 4), row("fix/ste-1-ste-3-joint", 8)]);

    const selected = render.claimRowsForFR(root, opts(B, A_BRANCH));

    expect(picked(selected)).toEqual([2, 4]);
    expect(claims()).toEqual({ 1: "(unclaimed)", 2: B, 4: B, 8: "(unclaimed)" });
  });

  test("MUTATION: withholding a row whose branch belongs to none", () => {
    seed([
      row("main", 1),
      row("develop", 2),
      row("HEAD", 4),
      row("wip/idea", 8),
      row("feat/m7-synthetic-milestone", 16),
      row("fix/retry-3-times", 32),
      row(A_BRANCH, 64),
      row(A_BRANCH, 128, { session_id: "syn-session-elsewhere" }),
    ]);

    const selected = render.claimRowsForFR(root, opts(B, B_BRANCH));

    expect(picked(selected)).toEqual([1, 2, 4, 8, 16, 32]);
  });
});

describe("AC-STE-970.6 — when a claimed row moves to the design bucket", () => {
  test("MUTATION: moving a claimed row on another branch", () => {
    seed([
      row("main", 1, { claimed_by: A }),
      row("wip/idea", 2, { claimed_by: A }),
      row(A_BRANCH, 4, { claimed_by: A }),
      row(B_BRANCH, 8, { claimed_by: A }),
    ]);

    const selected = render.claimRowsForFR(root, opts(B, B_BRANCH));

    expect(selected).toEqual([]);
    expect(claims()).toEqual({ 1: A, 2: A, 4: A, 8: DESIGN });
  });

  test("on the rendered branch that names both FRs the row moves", () => {
    seed([row("fix/ste-1-ste-2-joint", 1, { claimed_by: A }), row("main", 2, { claimed_by: A })]);

    render.claimRowsForFR(root, opts(B, "fix/ste-1-ste-2-joint"));

    expect(claims()).toEqual({ 1: DESIGN, 2: A });
  });

  test("without an owners function a claimed row still moves only on the rendered branch", () => {
    const ledger = [row("main", 1, { claimed_by: A }), row("wip/idea", 2, { claimed_by: A })];

    render.filterRowsForFR(ledger, opts(B, "wip/idea"));

    expect(ledger.map((r) => r.claimed_by)).toEqual([A, DESIGN]);
  });
});

describe("AC-STE-970.7 — a detached brainstorm and another FR's branch", () => {
  const detached = (branch: string): Row => row(branch, 1, { skill: BRAINSTORM, session_id: "syn-brainstorm" });
  const own = (branch: string): Row => row(branch, 2, { skill: SPEC_WRITE });

  test("it is not bridged from a branch that belongs to another FR only", () => {
    seed([detached(A_BRANCH), own(B_BRANCH)]);

    const selected = render.claimRowsForFR(root, opts(B, A_BRANCH));

    expect(picked(selected)).toEqual([2]);
    expect(claims()).toEqual({ 1: "(unclaimed)", 2: B });
  });

  test("another FR's brainstorm in the session does not stop the bridging of the FR's own", () => {
    seed([row(B_BRANCH, 4, { skill: BRAINSTORM }), detached(A_BRANCH), own(A_BRANCH)]);

    const selected = render.claimRowsForFR(root, opts(A, A_BRANCH));

    expect(picked(selected)).toEqual([1, 2]);
    expect(claims()).toEqual({ 1: A, 2: A, 4: "(unclaimed)" });
  });

  test("(control) the FR's own brainstorm in the session still stops the bridging", () => {
    seed([row(A_BRANCH, 4, { skill: BRAINSTORM }), detached(A_BRANCH)]);

    expect(picked(render.claimRowsForFR(root, opts(A, A_BRANCH)))).toEqual([4]);
  });

  test("(control) it is bridged from a branch that belongs to none", () => {
    seed([detached("main"), own("main")]);

    const selected = render.claimRowsForFR(root, opts(B, "main"));

    expect(picked(selected)).toEqual([1, 2]);
  });
});

describe("AC-STE-970.8 — the block says how many rows it left out", () => {
  const BODY = "# FR\n\n## Notes\n\nSynthetic.\n";
  const TODAY =
    "# FR\n\n## Notes\n\nSynthetic.\n\n<!-- token-stats:begin -->\n\n## Token Stats\n\n" +
    "| skill | model | input | output | cache-read | cache-creation |\n" +
    "| --- | --- | ---: | ---: | ---: | ---: |\n" +
    `| ${SKILL} | ${MODEL} | 5 | 5 | 5 | 5 |\n` +
    "| subtotal |  | 5 | 5 | 5 | 5 |\n\n<!-- token-stats:end -->\n";
  const upsert = render.upsertTokenStatsBlock as (body: string, rows: TokenLedgerRow[], withheld?: number) => string;
  const fenced = (body: string): string =>
    body.slice(body.indexOf(render.TOKEN_STATS_BEGIN), body.indexOf(render.TOKEN_STATS_END));

  test("the report counts the rows of the FR's sessions that another FR's branch holds", () => {
    seed([
      row(A_BRANCH, 1),
      row(B_BRANCH, 2),
      row("main", 4),
      row("fix/ste-1-ste-3-joint", 8),
      row(A_BRANCH, 16, { session_id: "syn-session-elsewhere" }),
    ]);

    const result = report(opts(B, B_BRANCH));

    expect(picked(result.rows)).toEqual([2, 4]);
    expect(result.withheld).toBe(2);
    expect(report(opts(B, B_BRANCH)).withheld).toBe(2);
  });

  test("the number stays the same after the other FR has claimed its rows", () => {
    seed([row(A_BRANCH, 1), row(B_BRANCH, 2)]);
    expect(report(opts(B, B_BRANCH)).withheld).toBe(1);

    render.claimRowsForFR(root, opts(A, A_BRANCH));

    expect(claims()).toEqual({ 1: A, 2: B });
    expect(report(opts(B, B_BRANCH)).withheld).toBe(1);
  });

  test("the number stays the same after two other FRs have moved a shared row to the design bucket", () => {
    const joint = "feat/ste-2-ste-3";
    seed([row(joint, 1)]);
    expect(report(opts(A, A_BRANCH)).withheld).toBe(1);

    render.claimRowsForFR(root, opts(B, joint));
    render.claimRowsForFR(root, opts("STE-3", joint));

    expect(claims()).toEqual({ 1: DESIGN });
    expect(report(opts(A, A_BRANCH)).withheld).toBe(1);
  });

  test("the number stays the same after the branch's FR has moved a third FR's row to the design bucket", () => {
    seed([row(B_BRANCH, 1, { claimed_by: "STE-9" })]);
    expect(report(opts(A, A_BRANCH)).withheld).toBe(1);

    render.claimRowsForFR(root, opts(B, B_BRANCH));

    expect(claims()).toEqual({ 1: DESIGN });
    expect(report(opts(A, A_BRANCH)).withheld).toBe(1);
  });

  test("a row this FR holds on another FR's branch is not counted", () => {
    seed([row(B_BRANCH, 1, { claimed_by: A, claim_source: "run" }), row(B_BRANCH, 2)]);

    const result = report(opts(A, A_BRANCH));

    expect(picked(result.rows)).toEqual([1]);
    expect(result.withheld).toBe(1);
  });

  test("the report counts none when no branch belongs to another FR", () => {
    seed([row("main", 1), row(B_BRANCH, 2)]);

    const result = report(opts(B, B_BRANCH));

    expect(picked(result.rows)).toEqual([1, 2]);
    expect(result.withheld).toBe(0);
  });

  test("one row left out is named in the singular, inside the fence", () => {
    const out = upsert(BODY, [row("main", 5)], 1);
    expect(fenced(out).split("\n")).toContain("1 row of this FR's sessions is left out: it belongs to another FR.");
    expect(upsert(out, [row("main", 5)], 1)).toBe(out);
  });

  test("several rows left out are named in the plural", () => {
    const out = upsert(BODY, [row("main", 5)], 3);
    expect(fenced(out).split("\n")).toContain("3 rows of this FR's sessions are left out: they belong to another FR.");
  });

  test("(control) with none left out the block is byte-identical to today's", () => {
    expect(upsert(BODY, [row("main", 5)])).toBe(TODAY);
    expect(upsert(BODY, [row("main", 5)], 0)).toBe(TODAY);
  });
});

describe("AC-STE-970.9 — one FR in one session keeps its figure", () => {
  const cases: [string, string, string][] = [
    ["main then its branch", "main", A_BRANCH],
    ["a detached HEAD then its branch", "HEAD", A_BRANCH],
    ["wip/idea then its branch", "wip/idea", A_BRANCH],
    ["spec/ste-1 then fix/ste-1-x", "spec/ste-1", "fix/ste-1-x"],
    ["develop then its branch", "develop", A_BRANCH],
  ];
  for (const [name, first, second] of cases) {
    test(`(control) ${name}: the claim equals everything spent`, () => {
      seed([row(first, 3), row(second, 4)]);

      const selected = render.claimRowsForFR(root, opts(A, second));

      expect(picked(selected)).toEqual([3, 4]);
      expect(selected.reduce((s, r) => s + r.output_tokens, 0)).toBe(7);
    });
  }
});

describe("AC-STE-970.10 — Regression: the reported case", () => {
  const usage = (branch: string, skill: string, n: number): string =>
    JSON.stringify({
      type: "assistant",
      timestamp: "2026-12-01T10:00:00.000Z",
      sessionId: SID,
      gitBranch: branch,
      attributionSkill: skill,
      message: {
        role: "assistant",
        model: MODEL,
        usage: { input_tokens: n, output_tokens: n, cache_read_input_tokens: n, cache_creation_input_tokens: n },
      },
    });

  /** A's implement work on A's branch, then B's spec-write (and more implement) on B's; no FR file for A. */
  function capture(): void {
    putFR("STE-2");
    put("transcript.jsonl", [usage(A_BRANCH, SKILL, 1), usage(B_BRANCH, SPEC_WRITE, 2), usage(B_BRANCH, SKILL, 4)].join("\n") + "\n");
    writeSessionRows(root, SID, parseTranscriptTokenUsage(join(root, "transcript.jsonl")));
  }

  test("B claims none of A's rows before A has claimed, and A then claims them all", () => {
    capture();

    expect(picked(render.claimRowsForFR(root, opts(B, B_BRANCH)))).toEqual([2, 4]);
    expect(claims()).toEqual({ 1: "(unclaimed)", 2: B, 4: B });
    expect(picked(render.claimRowsForFR(root, opts(A, A_BRANCH)))).toEqual([1]);
    expect(claims()).toEqual({ 1: A, 2: B, 4: B });
  });

  test("when A claims first, A's rows stay A's and the result is the same", () => {
    capture();

    expect(picked(render.claimRowsForFR(root, opts(A, A_BRANCH)))).toEqual([1]);
    expect(picked(render.claimRowsForFR(root, opts(B, B_BRANCH)))).toEqual([2, 4]);
    expect(claims()).toEqual({ 1: A, 2: B, 4: B });
  });
});

describe("AC-STE-970.11 — B rendered while A's branch is checked out", () => {
  test("B gets none of A's rows and they do not change", () => {
    seed([row(A_BRANCH, 1, { claimed_by: A }), row(A_BRANCH, 2), row(B_BRANCH, 4)]);

    const selected = render.claimRowsForFR(root, opts(B, A_BRANCH));

    expect(picked(selected)).toEqual([4]);
    expect(claims()).toEqual({ 1: A, 2: "(unclaimed)", 4: B });
    const settled = ledgerBytes();
    render.claimRowsForFR(root, opts(B, A_BRANCH));
    expect(ledgerBytes()).toBe(settled);
  });
});

describe("AC-STE-970.12 — two FRs written on main", () => {
  test("(control) a row the first FR claimed moves to the design bucket when the second claims", () => {
    seed([row("main", 1)]);

    expect(picked(render.claimRowsForFR(root, opts(A, "main")))).toEqual([1]);
    expect(render.claimRowsForFR(root, opts(B, "main"))).toEqual([]);
    expect(claims()).toEqual({ 1: DESIGN });
  });
});

describe("AC-STE-970.4 — an FR id in another case is the same FR", () => {
  test("a claimant in lower case keeps its FR's rows and claims under the id as the FR file writes it", () => {
    putFR(B);
    seed([row(B_BRANCH, 1, { claimed_by: B }), row("main", 2)]);

    const result = report(opts("ste-2", B_BRANCH));

    expect(picked(result.rows)).toEqual([1, 2]);
    expect(result.withheld).toBe(0);
    expect(claims()).toEqual({ 1: B, 2: B });
  });

  test("without its FR file a claimant with the own prefix claims in the tracker's spelling", () => {
    seed([row(B_BRANCH, 1)]);

    render.claimRowsForFR(root, opts("ste-2", B_BRANCH));

    expect(claims()).toEqual({ 1: B });
  });

  test("a row held in lower case stays with its FR and takes the FR file's spelling", () => {
    putFR(B);
    seed([row(B_BRANCH, 1, { claimed_by: "ste-2" })]);

    expect(picked(render.claimRowsForFR(root, opts(B, B_BRANCH)))).toEqual([1]);
    expect(claims()).toEqual({ 1: B });
  });

  test("(control) an id that no file and no prefix explains is claimed as it was given", () => {
    seed([row("main", 1)]);

    render.claimRowsForFR(root, opts("some-Thing", "main"));

    expect(claims()).toEqual({ 1: "some-Thing" });
  });
});
