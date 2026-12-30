// STE-975 (M_24ce48) — a /tdd run counts for its own checkout.
//
// The shipped hook runs over real temporary checkouts, with receipts minted by
// the shipped front door. `here` is the checkout of the commit, `elsewhere` is
// another managed checkout.

import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";

import { childResult } from "./_child_result";
import { FRONT_DOOR, runFrontDoor } from "./_gate_receipt_fixture";
import {
  broken,
  cleanup,
  codeRepo,
  GATE_HOOK,
  git,
  PR_HOOK,
  runHook,
  SID,
  show,
  TDD_HOOK,
  tempDir,
  userSays,
  writeAt,
  writeTranscript,
  type Run,
} from "./_m_24ce48_ste974_fixture";

import { gateEvidenceTarget } from "../adapters/_shared/src/gate_receipt";
import { answerDoorOne, type EvidenceTarget } from "../templates/hooks/_lib/session";

setDefaultTimeout(90_000);
afterEach(cleanup);

const TEST = "tests/a.test.ts";
const SOURCE = "src/app.ts";

// ------------------------------------------------------------- sessions

type Gate = "tdd" | "gate-check" | "spec-review";
let seq = 0;

const skillCall = (gate: Gate, fr?: string): unknown[] => {
  const id = `sk-975-${seq++}`;
  return [
    {
      type: "assistant",
      timestamp: new Date(Date.now() - 3_600_000).toISOString(),
      message: { content: [{ type: "tool_use", id, name: "Skill", input: { skill: `dev-process-toolkit:${gate}`, ...(fr ? { args: fr } : {}) } }] },
    },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: false, content: "ok" }] } },
  ];
};

/** A receipt run for `repo`: its call, and the result that announces it. */
function receiptRun(gate: Gate, repo: string): { call: unknown; result: unknown } {
  const r = runFrontDoor(gate, repo, SID);
  if (r.exitCode !== 0) throw new Error(`front door ${gate}: ${r.stderr}`);
  const id = `bash-975-${seq++}`;
  return {
    call: {
      type: "assistant",
      timestamp: new Date().toISOString(),
      message: {
        content: [
          { type: "tool_use", id, name: "Bash", input: { command: `bun run "\${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/gate_receipt.ts" ${gate} "${repo}"` } },
        ],
      },
    },
    result: { type: "user", timestamp: new Date().toISOString(), message: { content: [{ type: "tool_result", tool_use_id: id, is_error: false, content: r.stdout }] } },
  };
}

/** A finished run of `gate` for `repo`. */
function ran(gate: Gate, repo: string, fr?: string): unknown[] {
  const { call, result } = receiptRun(gate, repo);
  return [...skillCall(gate, fr), call, result];
}

// ---------------------------------------------------------------- commits

function strengthen(repo: string): void {
  writeAt(repo, TEST, readFileSync(join(repo, TEST), "utf-8") + "// stronger assertion\n");
  git(repo, "add", TEST);
}

/** A checkout whose commit strengthens a test of unchanged code. */
function here(): string {
  const repo = codeRepo();
  strengthen(repo);
  return repo;
}

/** The same commit in a checkout DPT does not manage. */
function unmanaged(): string {
  const repo = join(tempDir("plain"), "repo");
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  writeAt(repo, "package.json", '{"name":"plain","version":"0.0.0","private":true}\n');
  writeAt(repo, SOURCE, "export const app = 1;\n");
  writeAt(repo, TEST, "// a line\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "chore: base");
  strengthen(repo);
  return repo;
}

/** A one-head merge whose conflict in the test is resolved by hand and staged. */
function merging(): string {
  const repo = codeRepo();
  const body = readFileSync(join(repo, TEST), "utf-8");
  git(repo, "checkout", "-q", "-b", "incoming-975");
  writeAt(repo, TEST, body + "// theirs\n");
  git(repo, "commit", "-q", "-am", "test: theirs");
  git(repo, "checkout", "-q", "-");
  writeAt(repo, TEST, body + "// ours\n");
  git(repo, "commit", "-q", "-am", "test: ours");
  const args = ["merge", "--no-commit", "--no-ff", "incoming-975"];
  const merge = childResult(spawnSync("git", args, { cwd: repo, encoding: "utf-8" }), ["git", ...args]);
  if (merge.code !== 1) throw new Error(`fixture: the merge must conflict, got ${merge.code} ${merge.note}`);
  writeAt(repo, TEST, body + "// ours\n// theirs\n");
  git(repo, "add", TEST);
  return repo;
}

const mutation = (repo: string, source = SOURCE): unknown => userSays(`dpt-mutation-proof: repo=${repo} ${TEST} mutated=${source}`);
const commit = (fr?: string): string => `git commit -m "test: stronger"${fr ? ` -m "Refs: ${fr}"` : ""}`;

// --------------------------------------------------------------- outcomes

type Outcome = "silent" | "ticket reminder" | "line reminder" | "merge reminder" | "refused" | "refused, three parts";

/** STE-981: a refusal that names a /tdd run with the checkout root written out, and the red-before line. */
function expectBothWaysOn(r: Run, repo: string): void {
  expect(r.stderr, show(r)).toMatch(/Remedy: [^\n]*run \/dev-process-toolkit:tdd/);
  expect(r.stderr, show(r)).toContain(`write the checkout root out: ${repo}.`);
  expect(r.stderr, show(r)).toContain(`dpt-red-before-proof: repo=${repo} `);
}

function expectOutcome(r: Run, outcome: Outcome, repo: string): void {
  const reminders = r.stderr.split("Reminder:").length - 1;
  const refusals = r.stderr.split("Refusing:").length - 1;
  const got = { exit: r.exitCode, reminders, refusals };
  switch (outcome) {
    case "silent":
      expect({ ...got, stderr: r.stderr }, show(r)).toEqual({ exit: 0, reminders: 0, refusals: 0, stderr: "" });
      return;
    case "ticket reminder": // STE-989
      expect(got, show(r)).toEqual({ exit: 1, reminders: 1, refusals: 0 });
      expect(r.stderr, show(r)).toContain("names STE-2, but the /tdd calls of this session named STE-1");
      return;
    case "line reminder":
      expect(got, show(r)).toEqual({ exit: 1, reminders: 1, refusals: 0 });
      expect(r.stderr, show(r)).toContain(`mutation: ${TEST}`);
      return;
    case "merge reminder":
      expect(got, show(r)).toEqual({ exit: 1, reminders: 1, refusals: 0 });
      expect(r.stderr, show(r)).toContain("let this merge commit through");
      return;
    case "refused":
    case "refused, three parts":
      expect(got, show(r)).toEqual({ exit: 2, reminders: 0, refusals: 1 });
      if (outcome === "refused, three parts") expectThreeParts(r, repo, ["mutation line"]);
  }
}

/** AC-STE-975.6 — the missing receipt, the line forms, and why each line failed. */
function expectThreeParts(r: Run, repo: string, failed: string[]): void {
  const refusal = r.stderr.split("\n").find((l) => l.startsWith("Refusing:")) ?? "";
  expect(refusal, show(r)).toMatch(/receipt/i);
  expect(refusal, show(r)).toContain(repo);
  for (const marker of ["dpt-red-before-proof:", "dpt-wiring-change:", "dpt-test-retired:", "dpt-mutation-proof:"]) {
    expect(r.stderr, show(r)).toContain(`${marker} repo=${repo} <paths>`);
  }
  for (const label of failed) expect(r.stderr, show(r)).toContain(`The ${label} naming ${TEST} is refused: `);
}

// ------------------------------------------------------------- case table

interface Row {
  n: number;
  name: string;
  repo?: () => string;
  /** The session before the line. */
  session: (repo: string) => unknown[];
  fr?: string;
  /** `broken`: a line that names the path and fails its check. */
  line: "none" | "valid" | "broken";
  want: Outcome;
}

const elsewhere = (): unknown[] => ran("tdd", codeRepo(), "STE-1");

const ROWS: Row[] = [
  { n: 1, name: "this checkout, same FR, no line", session: (r) => ran("tdd", r, "STE-1"), fr: "STE-1", line: "none", want: "silent" },
  { n: 2, name: "this checkout, other FR, no line", session: (r) => ran("tdd", r, "STE-1"), fr: "STE-2", line: "none", want: "ticket reminder" },
  { n: 3, name: "this checkout, no FR, no line", session: (r) => ran("tdd", r, "STE-1"), line: "none", want: "silent" },
  { n: 4, name: "this checkout, valid line", session: (r) => ran("tdd", r, "STE-1"), line: "valid", want: "silent" },
  { n: 5, name: "other checkout only, valid line", session: elsewhere, line: "valid", want: "line reminder" },
  { n: 6, name: "other checkout only, no valid line", session: elsewhere, line: "broken", want: "refused, three parts" },
  { n: 7, name: "no /tdd, valid line", session: () => [], line: "valid", want: "line reminder" },
  { n: 8, name: "no /tdd, no line", session: () => [], line: "none", want: "refused" },
  { n: 9, name: "unmanaged checkout, Skill call only", repo: unmanaged, session: () => skillCall("tdd"), line: "none", want: "silent" },
  { n: 10, name: "Skill call without a receipt, valid line", session: () => skillCall("tdd"), line: "valid", want: "line reminder" },
  { n: 11, name: "Skill call without a receipt, no valid line", session: () => skillCall("tdd"), line: "broken", want: "refused, three parts" },
  {
    n: 12,
    name: "other checkout only, merge in progress, gate receipt for the staged tree",
    repo: merging,
    session: (r) => [...elsewhere(), ...ran("gate-check", r)],
    line: "none",
    want: "merge reminder",
  },
];

describe("AC-STE-975.7 — the case table", () => {
  for (const row of ROWS) {
    test(`row ${row.n}: ${row.name} → ${row.want}`, async () => {
      const repo = (row.repo ?? here)();
      const records = row.session(repo);
      if (row.line !== "none") records.push(mutation(repo, row.line === "valid" ? SOURCE : "src/no-such.ts"));
      const r = await runHook(TDD_HOOK, repo, writeTranscript([userSays("hello"), ...records]), commit(row.fr));
      expectOutcome(r, row.want, repo);
    });
  }

  test("the table has twelve rows", () => {
    expect(ROWS.map((r) => r.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });
});

// ---------------------------------------------------------- the four lines

const other = (): { cwd: string; records: unknown[] } => {
  const cwd = codeRepo();
  return { cwd, records: ran("tdd", cwd, "STE-1") };
};

describe("AC-STE-975.1, .4 — a run elsewhere leaves this commit's lines in force", () => {
  test("a session that stands in the other checkout and commits here", async () => {
    const repo = here();
    const { cwd, records } = other();
    const r = await runHook(TDD_HOOK, cwd, writeTranscript([...records, mutation(repo)]), `git -C ${repo} commit -m x`);
    expectOutcome(r, "line reminder", repo);
  });

  test("a linked worktree is a checkout of its own", async () => {
    const main = codeRepo();
    const repo = join(tempDir("wt"), "linked");
    git(main, "worktree", "add", "-q", "-b", "linked-975", repo);
    strengthen(repo);
    const r = await runHook(TDD_HOOK, repo, writeTranscript([...ran("tdd", main), mutation(repo)]), commit());
    expectOutcome(r, "line reminder", repo);
  });

  test("a run for each checkout: this one's counts", async () => {
    const repo = here();
    const r = await runHook(TDD_HOOK, repo, writeTranscript([...other().records, ...ran("tdd", repo)]), commit());
    expectOutcome(r, "silent", repo);
  });

  test("a wiring line is graded", async () => {
    const repo = here();
    const line = userSays(`dpt-wiring-change: repo=${repo} ${TEST} before=3/3 after=3/3`);
    const r = await runHook(TDD_HOOK, repo, writeTranscript([...other().records, line]), commit());
    expect({ exit: r.exitCode, named: r.stderr.includes(`wiring: ${TEST}`) }, show(r)).toEqual({ exit: 1, named: true });
  });

  test("a retired line is graded", async () => {
    const repo = codeRepo();
    git(repo, "rm", "-q", TEST);
    writeAt(repo, SOURCE, "export const app = 975;\n");
    git(repo, "add", SOURCE);
    const line = userSays(`dpt-test-retired: repo=${repo} ${TEST} for=${SOURCE}`);
    const r = await runHook(TDD_HOOK, repo, writeTranscript([...other().records, line]), commit());
    expect({ exit: r.exitCode, named: r.stderr.includes(`retired: ${TEST}`) }, show(r)).toEqual({ exit: 1, named: true });
  });

  test("CONTROL a red-before line passes silently, as before", async () => {
    const repo = here();
    const line = userSays(`dpt-red-before-proof: repo=${repo} ${TEST}`);
    const r = await runHook(TDD_HOOK, repo, writeTranscript([...other().records, line]), commit());
    expectOutcome(r, "silent", repo);
  });

  test("a red-before line on a deleted test is refused for that reason", async () => {
    const repo = codeRepo();
    git(repo, "rm", "-q", TEST);
    const line = userSays(`dpt-red-before-proof: repo=${repo} ${TEST}`);
    const r = await runHook(TDD_HOOK, repo, writeTranscript([...other().records, line]), commit());
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr, show(r)).toContain("a red-before line no longer covers a deleted test path");
  });
});

// ------------------------------------------------------- the refusal text

describe("AC-STE-975.6 — the refusal after a run elsewhere", () => {
  test("every line that names the path says why it failed", async () => {
    const repo = here();
    const records = [
      ...other().records,
      mutation(repo, "src/no-such.ts"),
      userSays(`dpt-wiring-change: repo=${repo} ${TEST} before=2/3 after=2/3`),
      userSays(`dpt-test-retired: repo=${repo} ${TEST} for=${SOURCE}`),
    ];
    const r = await runHook(TDD_HOOK, repo, writeTranscript(records), commit());
    expect(r.exitCode, show(r)).toBe(2);
    expectThreeParts(r, repo, ["mutation line", "wiring line", "retired-test line"]);
  });

  test("with no line at all, the receipt and the line forms are named", async () => {
    const repo = here();
    const r = await runHook(TDD_HOOK, repo, writeTranscript(other().records), commit());
    expect(r.exitCode, show(r)).toBe(2);
    expectThreeParts(r, repo, []);
  });
});

// ------------------------------------------------------- a late transcript

/** Runs the hook and appends `late` to the transcript 300 ms after the start. */
async function runLate(repo: string, records: unknown[], late: unknown, hook = TDD_HOOK, command = commit()): Promise<Run> {
  const transcript = writeTranscript(records);
  const timer = setTimeout(() => appendFileSync(transcript, `${JSON.stringify(late)}\n`), 300);
  try {
    return await runHook(hook, repo, transcript, command);
  } finally {
    clearTimeout(timer);
  }
}

describe("AC-STE-975.3 — a receipt that lands while the hook waits", () => {
  const LINES = ["no line", "a valid mutation line", "a broken mutation line"] as const;
  const SESSIONS = [["the only run", () => []], ["after a run elsewhere", () => other().records]] as const;
  for (const [session, earlier] of SESSIONS) for (const line of LINES) {
    test(`${session}, ${line}: the run for this checkout counts, as in a fast transcript`, async () => {
      const repo = here();
      const before = earlier();
      const { call, result } = receiptRun("tdd", repo);
      const extra = line === "no line" ? [] : [mutation(repo, line === "a valid mutation line" ? SOURCE : "src/no-such.ts")];
      const records = [...before, ...skillCall("tdd"), ...extra, call];
      const fast = await runHook(TDD_HOOK, repo, writeTranscript([...records, result]), commit());
      expectOutcome(fast, "silent", repo);
      expectOutcome(await runLate(repo, records, result), "silent", repo);
    });
  }

  test("a late receipt for another checkout does not count: the line is graded", async () => {
    const repo = here();
    const { call, result } = receiptRun("tdd", codeRepo());
    expectOutcome(await runLate(repo, [...skillCall("tdd"), mutation(repo), call], result), "line reminder", repo);
  });
});

// ------------------------------------------- the wait all three hooks share

const WAITING: Array<{ gate: Gate; hook: string; command: string }> = [
  { gate: "tdd", hook: TDD_HOOK, command: commit() },
  { gate: "gate-check", hook: GATE_HOOK, command: commit() },
  { gate: "spec-review", hook: PR_HOOK, command: "gh pr create --title foo --body bar" },
];
/** The wait is 2 s in all. Two waits in a row take 4 s, whatever the machine does. */
const ONE_WAIT_MS = 3900;
const NOT_CAUGHT_UP = /has not (yet )?caught up/i;

describe("AC-STE-975.3 — the shared wait, after a run of the same gate elsewhere", () => {
  for (const { gate, hook, command } of WAITING) {
    /** A run elsewhere, then a second Skill call whose receipt run for `target` has no result yet. */
    const pending = (target: string): { records: unknown[]; result: unknown } => {
      const before = ran(gate, codeRepo());
      const { call, result } = receiptRun(gate, target);
      return { records: [...before, ...skillCall(gate), call], result };
    };

    test(`${gate}: the result lands during the wait and the action passes`, async () => {
      const repo = here();
      const { records, result } = pending(repo);
      const fast = await runHook(hook, repo, writeTranscript([...records, result]), command);
      expect(fast.exitCode, show(fast)).toBe(0);
      const late = await runLate(repo, records, result, hook, command);
      expect(late.exitCode, show(late)).toBe(0);
    });

    test(`${gate}: the result never comes: refused as lag, after one wait`, async () => {
      const repo = here();
      const r = await runHook(hook, repo, writeTranscript(pending(repo).records), command);
      expect(r.exitCode, show(r)).toBe(2);
      expect(r.stderr, show(r)).toMatch(NOT_CAUGHT_UP);
      expect(r.ms, show(r)).toBeLessThan(ONE_WAIT_MS);
    });

    test(`${gate}: three pending calls share one wait`, async () => {
      const repo = here();
      const { records } = pending(repo);
      const more = [receiptRun(gate, repo).call, receiptRun(gate, repo).call];
      const r = await runHook(hook, repo, writeTranscript([...records, ...more]), command);
      expect(r.exitCode, show(r)).toBe(2);
      expect(r.ms, show(r)).toBeLessThan(ONE_WAIT_MS);
    });

    test(`${gate}: the result comes back as an error: refused`, async () => {
      const repo = here();
      const { records, result } = pending(repo);
      const failed = structuredClone(result) as { message: { content: Array<{ is_error: boolean; content: string }> } };
      failed.message.content[0]!.is_error = true;
      failed.message.content[0]!.content = "Exit code 1";
      const r = await runLate(repo, records, failed, hook, command);
      expect(r.exitCode, show(r)).toBe(2);
    });

    test(`${gate}: the result names another checkout: refused`, async () => {
      const repo = here();
      const { records, result } = pending(codeRepo());
      const r = await runLate(repo, records, result, hook, command);
      expect(r.exitCode, show(r)).toBe(2);
    });
  }

  test("tdd: the result never comes and the commit has a valid line: refused as lag, after one wait", async () => {
    const repo = here();
    const before = other().records;
    const { call } = receiptRun("tdd", repo);
    const r = await runHook(TDD_HOOK, repo, writeTranscript([...before, ...skillCall("tdd"), mutation(repo), call]), commit());
    expectOutcome(r, "refused", repo);
    expect(r.stderr, show(r)).toMatch(NOT_CAUGHT_UP);
    expect(r.ms, show(r)).toBeLessThan(ONE_WAIT_MS);
  });
});

// ------------------------------------------------------------- merge door

describe("AC-STE-975.5 — the merge door asks the same question", () => {
  test("a Skill call without a receipt leaves the merge door open to the gate receipt", async () => {
    const repo = merging();
    const r = await runHook(TDD_HOOK, repo, writeTranscript([...skillCall("tdd"), ...ran("gate-check", repo)]), commit());
    expectOutcome(r, "merge reminder", repo);
  });

  test("CONTROL a run for this checkout passes the merge silently", async () => {
    const repo = merging();
    const r = await runHook(TDD_HOOK, repo, writeTranscript([...ran("tdd", repo), ...ran("gate-check", repo)]), commit());
    expectOutcome(r, "silent", repo);
  });

  test("a run elsewhere and a gate receipt for an older tree: refused as stale", async () => {
    const repo = merging();
    const records = [...other().records, ...ran("gate-check", repo)];
    writeAt(repo, TEST, "// something else\n");
    git(repo, "add", TEST);
    const r = await runHook(TDD_HOOK, repo, writeTranscript(records), commit());
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr, show(r)).toContain("something was staged after the gate ran");
  });
});

// ----------------------------------------------------- unmanaged checkouts

describe("AC-STE-975.2 — an unmanaged checkout keeps the Skill call", () => {
  test("CONTROL the same call stops counting once the checkout is managed", async () => {
    const repo = here();
    const r = await runHook(TDD_HOOK, repo, writeTranscript(skillCall("tdd")), commit());
    expect(r.exitCode, show(r)).toBe(2);
  });

  test("with a mutation line present the Skill call still passes silently", async () => {
    const repo = unmanaged();
    const r = await runHook(TDD_HOOK, repo, writeTranscript([...skillCall("tdd"), mutation(repo)]), commit());
    expectOutcome(r, "silent", repo);
  });
});

// ------------------------------------------- STE-974's timeout rule stands

describe("a timed-out git call still asks for a run of this checkout", () => {
  const LATER = "git-path";

  test("a run elsewhere and a valid line: refused with the limit", async () => {
    const repo = here();
    const b = broken("timeout", LATER);
    const r = await runHook(TDD_HOOK, repo, writeTranscript([...other().records, mutation(repo)]), commit(), b.env);
    expect(b.fake!.calls().some((c) => c.includes(LATER)), b.fake!.calls().join("\n")).toBe(true);
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr, show(r)).toContain("it took longer than the limit");
  });

  test("AC-STE-975.3 a receipt that never comes costs one wait, also when git times out", async () => {
    const repo = here();
    const before = other().records;
    const pendingRun = [...before, ...skillCall("tdd"), mutation(repo), receiptRun("tdd", repo).call];
    const base = await runHook(TDD_HOOK, repo, writeTranscript([...before, mutation(repo)]), commit(), broken("timeout", LATER).env);
    const r = await runHook(TDD_HOOK, repo, writeTranscript(pendingRun), commit(), broken("timeout", LATER).env);
    expect(base.exitCode, show(base)).toBe(2);
    expect(r.exitCode, show(r)).toBe(2);
    // It waits (2 s), and it does not wait again (4 s).
    expect(r.ms - base.ms, show(r)).toBeGreaterThan(1500);
    expect(r.ms - base.ms, show(r)).toBeLessThan(3000);
  });

  test("a run for this checkout: passes", async () => {
    const repo = here();
    const b = broken("timeout", LATER);
    const r = await runHook(TDD_HOOK, repo, writeTranscript([...ran("tdd", repo), mutation(repo)]), commit(), b.env);
    expect(b.fake!.calls().some((c) => c.includes(LATER)), b.fake!.calls().join("\n")).toBe(true);
    expect(r.exitCode, show(r)).toBe(0);
  });
});

// ------------------------ a run for this checkout that is not a clean pass

/** Turns `tracking.gate_outcomes` on in `repo`; `## Verification` beside a settings file would switch it off. */
function withOutcomes(repo: string): void {
  writeAt(repo, "CLAUDE.md", "# Fixture Project\n\n## Task Tracking\n\nmode: none\n");
  writeAt(repo, "specs/settings.yaml", 'schema_version: 1\nmin_dpt_version: "2.0.0"\ntracking:\n  gate_outcomes:\n    enabled: true\n');
}

/** An outcome call for `repo`, and its result. */
function outcomeRun(gate: Gate, repo: string, verdict: "pass" | "fail", prefix = ""): { call: unknown; result: unknown } {
  const args = ["run", FRONT_DOOR, "outcome", gate, repo, verdict];
  const run = spawnSync("bun", args, { env: { ...process.env, CLAUDE_CODE_SESSION_ID: SID }, encoding: "utf-8" });
  const { code, note } = childResult(run, ["bun", ...args]);
  if (code !== 0 || !run.stdout.includes("dpt-gate-outcome: ")) throw new Error(`outcome ${gate} ${verdict}: ${note} ${run.stdout} ${run.stderr}`);
  const id = `out-975-${seq++}`;
  const command = `${prefix}bun run "\${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/gate_receipt.ts" outcome ${gate} "${repo}" ${verdict}`;
  return {
    call: { type: "assistant", timestamp: new Date().toISOString(), message: { content: [{ type: "tool_use", id, name: "Bash", input: { command } }] } },
    result: { type: "user", timestamp: new Date().toISOString(), message: { content: [{ type: "tool_result", tool_use_id: id, is_error: false, content: run.stdout }] } },
  };
}

/** The receipt file that a receipt run announced. */
function receiptFile(result: unknown): string {
  const text = (result as { message: { content: Array<{ content: string }> } }).message.content[0]!.content;
  const path = /^dpt-receipt: (.+) sha256:/m.exec(text)?.[1];
  if (path === undefined) throw new Error(`no announcement in ${text}`);
  return path;
}

const rewrite = (path: string, change: (r: Record<string, unknown>) => void): void => {
  const record = JSON.parse(readFileSync(path, "utf-8")) as Record<string, unknown>;
  change(record);
  writeFileSync(path, JSON.stringify(record));
};

/** The call of a /tdd receipt run for `repo` that has written no receipt. */
function startedRun(repo: string): unknown {
  const { call, result } = receiptRun("tdd", repo);
  rmSync(receiptFile(result));
  return call;
}

/** The result of `call` when the receipt run failed. */
function failedResult(call: unknown): unknown {
  const id = (call as { message: { content: Array<{ id: string }> } }).message.content[0]!.id;
  return { type: "user", timestamp: new Date().toISOString(), message: { content: [{ type: "tool_result", tool_use_id: id, is_error: true, content: "Exit code 1" }] } };
}

/** A /tdd call for `repo` whose receipt run failed. */
function failedRun(repo: string, word = `"${repo}"`): unknown[] {
  const call = retarget(startedRun(repo), repo, word);
  return [...skillCall("tdd"), call, failedResult(call)];
}

/** A /tdd call for `repo` whose receipt run printed `text` instead of its line. */
function oddRun(repo: string, text: string): unknown[] {
  const call = startedRun(repo);
  return [...skillCall("tdd"), call, plainResult(call, text)];
}

/** The same call with its checkout given as `word`. */
function retarget(call: unknown, repo: string, word: string): unknown {
  const copy = structuredClone(call) as { message: { content: Array<{ input: { command: string } }> } };
  const input = copy.message.content[0]!.input;
  if (!input.command.includes(`"${repo}"`)) throw new Error(`fixture: ${input.command} does not name ${repo}`);
  input.command = input.command.replace(`"${repo}"`, word);
  return copy;
}

/** A result of `call` that carries `text`, which is not one announcement. */
function plainResult(call: unknown, text: string): unknown {
  const r = failedResult(call) as { message: { content: Array<{ is_error: boolean; content: string }> } };
  r.message.content[0]!.is_error = false;
  r.message.content[0]!.content = text;
  return r;
}

const RUN_AGAIN = /Remedy: .*\/dev-process-toolkit:tdd/;
/** Both ways out: try again, and a new run when the result never comes. */
const BOTH_WAYS_OUT = /Remedy: retry [^\n]*unchanged[^\n]*never comes[^\n]*run \/dev-process-toolkit:tdd for this checkout again/;

/** Sessions with a /tdd run for `repo` that must keep the lines and the merge door shut. */
const SHUT: Array<{ name: string; outcomes?: boolean; session: (repo: string) => unknown[]; says?: RegExp }> = [
  {
    name: "the run recorded `fail`",
    outcomes: true,
    session: (r) => {
      const run = ran("tdd", r);
      const o = outcomeRun("tdd", r, "fail");
      return [...run, o.call, o.result];
    },
    says: /fail/,
  },
  {
    name: "an outcome call that does not count",
    outcomes: true,
    session: (r) => {
      const run = ran("tdd", r);
      const o = outcomeRun("tdd", r, "fail", "true; ");
      return [...run, o.call, o.result];
    },
    says: /outcome/,
  },
  { name: "an outcome call with no result yet", outcomes: true, session: (r) => [...ran("tdd", r), outcomeRun("tdd", r, "fail").call], says: /outcome/ },
  {
    name: "the receipt was rewritten after its announcement",
    session: (r) => {
      const { call, result } = receiptRun("tdd", r);
      rewrite(receiptFile(result), (x) => (x.note = "changed"));
      return [...skillCall("tdd"), call, result];
    },
  },
  {
    name: "the same, after a run elsewhere",
    session: (r) => {
      const { call, result } = receiptRun("tdd", r);
      rewrite(receiptFile(result), (x) => (x.note = "changed"));
      return [...elsewhere(), ...skillCall("tdd"), call, result];
    },
  },
  {
    name: "the run recorded `fail` and its receipt was deleted",
    outcomes: true,
    session: (r) => {
      const { call, result } = receiptRun("tdd", r);
      const o = outcomeRun("tdd", r, "fail");
      rmSync(receiptFile(result));
      return [...skillCall("tdd"), call, result, o.call, o.result];
    },
  },
  {
    name: "the receipt was rewritten to name another gate",
    session: (r) => {
      const { call, result } = receiptRun("tdd", r);
      rewrite(receiptFile(result), (x) => (x.subject = "dev-process-toolkit:spec-review"));
      return [...skillCall("tdd"), call, result];
    },
  },
  {
    name: "the run sits in a call that another checkout claimed first",
    outcomes: true,
    session: (r) => {
      const { call, result } = receiptRun("tdd", r);
      const o = outcomeRun("tdd", r, "fail");
      return [...elsewhere(), call, result, o.call, o.result];
    },
    // The way out: run /tdd for this checkout again.
    says: /Remedy: .*\/dev-process-toolkit:tdd/,
  },
  { name: "the only receipt run has no result yet", session: (r) => [...skillCall("tdd"), receiptRun("tdd", r).call], says: BOTH_WAYS_OUT },
  { name: "the only receipt run is still going and has written no receipt", session: (r) => [...skillCall("tdd"), startedRun(r)], says: BOTH_WAYS_OUT },
  { name: "after a run elsewhere, a later call's receipt run has no result yet", session: (r) => [...elsewhere(), ...skillCall("tdd"), receiptRun("tdd", r).call], says: BOTH_WAYS_OUT },
  { name: "after a run elsewhere, a receipt run in the same call has no result yet", session: (r) => [...elsewhere(), receiptRun("tdd", r).call], says: RUN_AGAIN },
  { name: "a pending run here, then another finished run elsewhere", session: (r) => [...elsewhere(), ...skillCall("tdd"), receiptRun("tdd", r).call, ...elsewhere()], says: BOTH_WAYS_OUT },
  { name: "a pending run whose checkout is a variable", session: (r) => [...skillCall("tdd"), retarget(startedRun(r), r, '"$TARGET"')], says: BOTH_WAYS_OUT },
  { name: "the same, after a run elsewhere", session: (r) => [...elsewhere(), ...skillCall("tdd"), retarget(startedRun(r), r, '"$TARGET"')], says: BOTH_WAYS_OUT },
  { name: "the only receipt run failed", session: (r) => failedRun(r), says: RUN_AGAIN },
  { name: "after a run elsewhere, the receipt run failed", session: (r) => [...elsewhere(), ...failedRun(r)], says: RUN_AGAIN },
  { name: "a failed run whose checkout is a variable", session: (r) => [...elsewhere(), ...failedRun(r, '"$TARGET"')], says: RUN_AGAIN },
  { name: "a failed run whose path is no checkout", session: (r) => [...elsewhere(), ...failedRun(r, `"${r}-mistyped"`)], says: RUN_AGAIN },
  { name: "a receipt run that printed no receipt line", session: (r) => oddRun(r, ""), says: RUN_AGAIN },
  { name: "after a run elsewhere, a receipt run that printed no receipt line", session: (r) => [...elsewhere(), ...oddRun(r, "done")], says: RUN_AGAIN },
];

describe("AC-STE-975.4, .5 — only \"no run for this checkout\" opens the lines and the merge door", () => {
  for (const c of SHUT) {
    test(`${c.name}: a valid mutation line does not pass`, async () => {
      const repo = here();
      if (c.outcomes) withOutcomes(repo);
      const r = await runHook(TDD_HOOK, repo, writeTranscript([...c.session(repo), mutation(repo)]), commit());
      expectOutcome(r, "refused", repo);
      if (c.says) expect(r.stderr, show(r)).toMatch(c.says);
      // The refusal must not offer a line that this hook does not read here.
      expect(r.stderr, show(r)).not.toContain("dpt-mutation-proof:");
      expect(r.stderr, show(r)).not.toContain("dpt-wiring-change:");
      expect(r.stderr, show(r)).not.toContain("dpt-test-retired:");
      // STE-981: the red-before line is read here, so the refusal names it.
      expect(r.stderr, show(r)).toContain(`dpt-red-before-proof: repo=${repo} `);
    });

    test(`${c.name}: the merge door stays shut`, async () => {
      const repo = merging();
      if (c.outcomes) {
        withOutcomes(repo);
        git(repo, "add", "CLAUDE.md", "specs/settings.yaml");
      }
      const gate = ran("gate-check", repo);
      const pass = c.outcomes ? outcomeRun("gate-check", repo, "pass") : null;
      const gateRecords = [...gate, ...(pass ? [pass.call, pass.result] : [])];
      // CONTROL: without the /tdd run the same gate evidence opens the door.
      const open = await runHook(TDD_HOOK, repo, writeTranscript(gateRecords), commit());
      expectOutcome(open, "merge reminder", repo);
      const r = await runHook(TDD_HOOK, repo, writeTranscript([...gateRecords, ...c.session(repo)]), commit());
      expectOutcome(r, "refused", repo);
    });
  }

  const EARLIER: Array<[string, () => unknown[]]> = [["the only run", () => []], ["after a run elsewhere", () => elsewhere()]];
  for (const [session, earlier] of EARLIER) {
    // Runs for another checkout shut nothing, whatever became of them.
    const FOREIGN: Array<[string, (foreign: string) => unknown[]]> = [
      ["is still pending", (f) => [...skillCall("tdd"), startedRun(f)]],
      ["failed", (f) => failedRun(f)],
      ["printed no receipt line", (f) => oddRun(f, "done")],
    ];
    for (const [state, run] of FOREIGN) {
      test(`${session}: a receipt run for another checkout ${state}: the line is graded`, async () => {
        const repo = here();
        expectOutcome(await runHook(TDD_HOOK, repo, writeTranscript([...earlier(), ...run(codeRepo()), mutation(repo)]), commit()), "line reminder", repo);
      });
    }

    test(`${session}: a variable target whose receipt was for another checkout: the retry is refused and names both ways on`, async () => {
      const repo = here();
      const foreign = codeRepo();
      const { call, result } = receiptRun("tdd", foreign);
      const records = [...earlier(), ...skillCall("tdd"), mutation(repo), retarget(call, foreign, '"$TARGET"')];
      expectOutcome(await runHook(TDD_HOOK, repo, writeTranscript(records), commit()), "refused", repo);
      const r = await runHook(TDD_HOOK, repo, writeTranscript([...records, result]), commit());
      expectOutcome(r, "refused", repo);
      expectBothWaysOn(r, repo);
    });

    test(`${session}: a variable target whose receipt for another checkout lands during the wait: the commit is refused and names both ways on`, async () => {
      const repo = here();
      const foreign = codeRepo();
      const { call, result } = receiptRun("tdd", foreign);
      const records = [...earlier(), ...skillCall("tdd"), mutation(repo), retarget(call, foreign, '"$TARGET"')];
      const r = await runLate(repo, records, result);
      expectOutcome(r, "refused", repo);
      expectBothWaysOn(r, repo);
    });

    // Nobody is stuck: three ways out of a run here that never finished or failed.
    const STUCK: Array<[string, (repo: string) => unknown[]]> = [
      ["the result never comes", (r) => [...skillCall("tdd"), startedRun(r)]],
      ["the run failed", (r) => failedRun(r)],
    ];
    const WAYS_OUT: Array<[string, (repo: string) => unknown[]]> = [
      ["a new /tdd run here", (r) => ran("tdd", r)],
      ["the receipt call again, in the same /tdd call", (r) => Object.values(receiptRun("tdd", r))],
      ["a red-before line", (r) => [userSays(`dpt-red-before-proof: repo=${r} ${TEST}`)]],
    ];
    for (const [state, stuck] of STUCK) for (const [way, out] of WAYS_OUT) {
      test(`${session}, ${state}: ${way} is a way out`, async () => {
        const repo = here();
        const records = [...earlier(), ...stuck(repo), mutation(repo)];
        expectOutcome(await runHook(TDD_HOOK, repo, writeTranscript(records), commit()), "refused", repo);
        expectOutcome(await runHook(TDD_HOOK, repo, writeTranscript([...records, ...out(repo)]), commit()), "silent", repo);
      });
    }
  }

  test("which checkout a run was for, by the form of its command", () => {
    const [repo, foreign] = [codeRepo(), codeRepo()];
    const target = gateEvidenceTarget("dev-process-toolkit:tdd", SID, { roots: [repo], sessionRoot: foreign });
    const door = (gate: Gate, word: string): string => `bun run "${FRONT_DOOR}" ${gate} ${word}`;
    const cases: Array<[string, string | undefined, string]> = [
      [door("tdd", `"${repo}"`), undefined, "here"],
      [door("tdd", `"${repo}"`) + "\n", undefined, "here"],
      [door("tdd", `"${repo}/src"`), foreign, "here"],
      [door("tdd", "."), repo, "here"],
      [door("tdd", '"$PWD"'), repo, "here"],
      [`cd ${repo} && ${door("tdd", ".")}`, foreign, "here"],
      [door("tdd", `"${foreign}"`), repo, "elsewhere"],
      [door("tdd", "."), foreign, "elsewhere"],
      [`cd ${foreign} && ${door("tdd", ".")}`, repo, "elsewhere"],
      [door("gate-check", `"${repo}"`), repo, "elsewhere"],
      [door("tdd", "."), undefined, "unknown"],
      [door("tdd", '"$TARGET"'), repo, "unknown"],
      [door("tdd", `"${repo}-mistyped"`), repo, "unknown"],
      [door("tdd", ""), repo, "unknown"],
      ["true", repo, "unknown"],
    ];
    for (const [command, cwd, want] of cases) expect(target.placeRun!(command, cwd), `${command} in ${cwd}`).toBe(want as "here");
  });

  test("a target that cannot place a run keeps the lines shut", () => {
    const foreign = codeRepo();
    const target = gateEvidenceTarget("dev-process-toolkit:tdd", SID, { roots: [codeRepo()], sessionRoot: null });
    const transcript = writeTranscript(failedRun(foreign));
    const open = (t: EvidenceTarget): boolean => answerDoorOne("dev-process-toolkit:tdd", { transcript_path: transcript }, t, []).linesOpen;
    expect(open(target)).toBe(true);
    expect(open({ ...target, placeRun: undefined, placeCalls: undefined })).toBe(false);
  });

  test("a run for `.` counts as this checkout, whichever directory it ran in", async () => {
    const [repo, foreign] = [here(), codeRepo()];
    const at = (cwd: string): unknown[] => {
      const [skill, answer, call, result] = failedRun(cwd, ".");
      return [...elsewhere(), skill, answer, { ...(call as object), cwd }, result, mutation(repo)];
    };
    expectOutcome(await runHook(TDD_HOOK, repo, writeTranscript(at(repo)), commit()), "refused", repo);
    const r = await runHook(TDD_HOOK, repo, writeTranscript(at(foreign)), commit());
    expectOutcome(r, "refused", repo);
    expectBothWaysOn(r, repo);
  });

  test("CONTROL a gate-check run here that failed or is pending is no /tdd run", async () => {
    const repo = here();
    const { call } = receiptRun("gate-check", repo);
    const records = [...elsewhere(), ...skillCall("gate-check"), call, failedResult(call), receiptRun("gate-check", repo).call, mutation(repo)];
    expectOutcome(await runHook(TDD_HOOK, repo, writeTranscript(records), commit()), "line reminder", repo);
  });

  test("CONTROL only a run elsewhere, and other gates' receipts here: the lines are open", async () => {
    const repo = here();
    const records = [...elsewhere(), ...ran("gate-check", repo), ...ran("spec-review", repo), mutation(repo)];
    expectOutcome(await runHook(TDD_HOOK, repo, writeTranscript(records), commit()), "line reminder", repo);
  });

  test("a kind of miss nobody has listed keeps the lines shut", () => {
    const transcript = writeTranscript(skillCall("tdd"));
    const answer = (reason: string | undefined, tampered = false, places = true): { ran: boolean; linesOpen: boolean } => {
      const target: EvidenceTarget = {
        roots: ["/repo"],
        receiptLeg: () => ({ why: "why.", how: "how.", root: "/repo", ...(reason === undefined ? {} : { reason }), tampered }),
        announcesReceipts: () => false,
        ...(places ? { placeAnnouncement: () => ({ here: false, counts: true }) } : {}),
      };
      const { ran: counted, linesOpen } = answerDoorOne("dev-process-toolkit:tdd", { transcript_path: transcript }, target, []);
      return { ran: counted, linesOpen };
    };
    for (const reason of ["a-kind-of-the-future", undefined, "gate-failed", "outcome-unreadable", "outcome-pending", "announcement-tampered", "foreign-root", "store-unreadable"]) {
      expect(answer(reason), String(reason)).toEqual({ ran: false, linesOpen: false });
    }
    for (const reason of ["no-receipt", "wrong-subject", "not-vouched"]) {
      expect(answer(reason), reason).toEqual({ ran: false, linesOpen: true });
      expect(answer(reason, true), `${reason}, tampered`).toEqual({ ran: false, linesOpen: false });
      expect(answer(reason, false, false), `${reason}, no way to place an announcement`).toEqual({ ran: false, linesOpen: false });
    }
  });
});

// ------------------------------------------------ the wait, and only then

/** A receipt run whose target is a variable: it announces a receipt that the rule does not count. */
function droppedRun(gate: Gate, repo: string): unknown[] {
  const { call, result } = receiptRun(gate, repo);
  const use = (call as { message: { content: Array<{ input: { command: string } }> } }).message.content[0]!;
  use.input.command = use.input.command.replace(`"${repo}"`, '"$TARGET"');
  return [call, result];
}

describe("AC-STE-975.3 — the shared wait: only for a later call whose own run is pending", () => {
  for (const { gate, hook, command } of WAITING) {
    test(`${gate}: an announcement that does not count leaves the later call unused`, async () => {
      const repo = here();
      const before = [...ran(gate, codeRepo()), ...skillCall(gate), ...droppedRun(gate, repo)];
      const { call, result } = receiptRun(gate, repo);
      const fast = await runHook(hook, repo, writeTranscript([...before, call, result]), command);
      expect(fast.exitCode, show(fast)).toBe(0);
      const late = await runLate(repo, [...before, call], result, hook, command);
      expect(late.exitCode, show(late)).toBe(0);
    });

    const NO_WAIT: Array<[string, (repo: string) => unknown[]]> = [
      ["the pending run belongs to the call that was used elsewhere", (r) => [...ran(gate, codeRepo()), receiptRun(gate, r).call]],
      ["the later call is used too", (r) => [...ran(gate, codeRepo()), ...ran(gate, codeRepo()), receiptRun(gate, r).call]],
      ["the later call has no run, and the pending one is in the earlier call", (r) => [...ran(gate, codeRepo()), receiptRun(gate, r).call, ...skillCall(gate)]],
      ["the unused call came before the run elsewhere", (r) => [...skillCall(gate), receiptRun(gate, r).call, ...ran(gate, codeRepo())]],
    ];
    for (const [name, session] of NO_WAIT) {
      test(`${gate}: no wait when ${name}`, async () => {
        const repo = here();
        const r = await runHook(hook, repo, writeTranscript(session(repo)), command);
        expect(r.exitCode, show(r)).toBe(2);
        expect(r.stderr, show(r)).not.toMatch(NOT_CAUGHT_UP);
      });
    }
  }
});

describe("AC-STE-975.3 — one command, two checkouts", () => {
  const both = (a: string, b: string): string => `git -C ${a} commit -m x && git -C ${b} commit -m x`;

  test("a finding about the second checkout is not called lag", async () => {
    const [a, b] = [here(), here()];
    // a: claimed elsewhere, with an unused later call pending. b: only another gate's receipt.
    receiptRun("tdd", b);
    const records = [...ran("gate-check", codeRepo()), ...skillCall("gate-check"), receiptRun("gate-check", a).call];
    const r = await runHook(GATE_HOOK, a, writeTranscript(records), both(a, b));
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr, show(r)).toContain("1 further checkout(s)");
    expect(r.stderr, show(r)).not.toMatch(NOT_CAUGHT_UP);
  });

  test("a second checkout claimed elsewhere, with no unused later call, is not called lag", async () => {
    const [a, b] = [here(), here()];
    // a: no receipt at all, which a pending run could explain. b: claimed elsewhere.
    const records = [...ran("gate-check", codeRepo()), receiptRun("gate-check", b).call];
    const r = await runHook(GATE_HOOK, a, writeTranscript(records), both(a, b));
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr, show(r)).toContain("1 further checkout(s)");
    expect(r.stderr, show(r)).not.toMatch(NOT_CAUGHT_UP);
  });
});
