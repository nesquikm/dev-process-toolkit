// STE-893 (M_8a3c35) — a gate-receipt refusal names what made the receipt call
// non-plain, and shows the form that is counted.
//
// The field shape: a session ran the gate-check front door as
// `bun run "<door>" gate-check "$PWD"`. The `$` takes the call outside the
// plain-invocation grammar, so its `dpt-receipt:` line was never read, and the
// commit was refused with "no command in this session was read as a run …" and
// nothing about WHY. The fix leaves every accept/reject verdict alone and only
// adds a sentence: the first non-plain construct of each front-door call the
// hook saw but could not read, plus the accepted form (its own Bash call with a
// literal checkout path).
//
// The contract these tests read:
//
//   SENTENCE   the new sentence is recognised by /non-?plain/i — the word the
//              STE-875 tracker-gate note already uses ("What made it
//              non-plain:"). No baseline refusal on these legs carries it.
//   CONSTRUCT  the construct is named by its NON_PLAIN_CONSTRUCTS name, read
//              here as literals ("a `$` variable", "`;`", "`|`", "a
//              redirection"), never through the helper under test.
//   REMEDY     the accepted form is named: a Bash call of its own, with a
//              literal checkout path.
//
// Every refusal leg drives a SHIPPED `.sh` wrapper on a recorded PreToolUse
// payload over a synthetic transcript; every receipt is written by SPAWNING the
// front door (`writeGateReceipt`), never hand-rolled. Spawns are serial.
//
// Synthetic ids and paths only.

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  FRONT_DOOR,
  PLUGIN_ROOT,
  forgetAnnouncements,
  mintedAnnouncements,
  writeGateReceipt,
  writeManagedClaudeMd,
} from "./_gate_receipt_fixture";
import { announcesGateReceipt, gateReceiptNearMiss, gateSubject } from "../adapters/_shared/src/gate_receipt";
import * as shellModule from "../adapters/_shared/src/shell_invocations";
import * as hookModule from "../templates/hooks/_lib/hooks/pre-tracker-write-gate";

// Spawned children (git, bash, bun) under full-suite load exceed bun's 5 s default.
setDefaultTimeout(120_000);

const SID = "s893-session";
const PAST = new Date(Date.now() - 3_600_000).toISOString();

const WRAPPER = {
  gate: join(PLUGIN_ROOT, "templates", "hooks", "process", "pre-commit-gate-check.sh"),
  tdd: join(PLUGIN_ROOT, "templates", "hooks", "process", "pre-commit-tdd-orchestrator.sh"),
  pr: join(PLUGIN_ROOT, "templates", "hooks", "process", "pre-pr-spec-review.sh"),
} as const;
type Hook = keyof typeof WRAPPER;

const SKILL_OF: Record<Hook, string> = {
  gate: "dev-process-toolkit:gate-check",
  tdd: "dev-process-toolkit:tdd",
  pr: "dev-process-toolkit:spec-review",
};
const WORD_OF: Record<Hook, string> = { gate: "gate-check", tdd: "tdd", pr: "spec-review" };

// ------------------------------------------------------------------ needles

/** The sentence the refusal has carried since M_85e846 r2 for the nothing-read state. */
const NOTHING_READ = /no command in this session was read as a run/i;
/** The new sentence, by its word. */
const NON_PLAIN = /non-?plain/i;
/** The not-vouched (claimed) clause. */
const CLAIMED = /already recorded/i;
/** The outside-window clause. */
const PREDATES = /written before the first/i;
/** The between-windows clause. */
const BETWEEN = /announced AFTER a \S+ Skill call and BEFORE the next one/;
/** The no-window clause. */
const NO_WINDOW = /carries a timestamp the transcript can place/i;
/** The accepted form: its own Bash call … a literal checkout path. */
const OWN_CALL = /(?:its own|one|a single|a separate) Bash call|Bash call of its own/i;
const LITERAL_PATH = /literal (?:absolute )?(?:checkout )?path/i;

const VARIABLE = "a `$` variable";
const SEMICOLON = "`;`";
const PIPE = "`|`";
const REDIRECTION = "a redirection";
const AND_AND = "`&&`";

// --------------------------------------------------------------- fixture

let scratch = "";
/** Two gate-check checkouts (A and B), a /tdd checkout, a PR checkout. */
let A = "";
let B = "";
let TDD = "";
let PR = "";
/** The `dpt-receipt:` line the front door printed for each. */
let aLine = "";
let bLine = "";
let tddLine = "";
let prLine = "";

function git(cwd: string, ...args: string[]): void {
  const r = Bun.spawnSync(["git", "-C", cwd, ...args], { stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${r.stderr.toString()}`);
}

function managedRepo(label: string): string {
  const dir = join(scratch, label);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  writeManagedClaudeMd(dir);
  return dir;
}

function stage(root: string, files: Record<string, string>): void {
  for (const [rel, body] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, body);
    git(root, "add", rel);
  }
}

function mint(root: string, word: string): string {
  forgetAnnouncements();
  writeGateReceipt(root, word, SID);
  const line = mintedAnnouncements().at(-1);
  if (!line) throw new Error(`fixture: the front door announced nothing for ${root}`);
  return line;
}

beforeAll(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "ste893-")));
  A = managedRepo("a");
  B = managedRepo("b");
  TDD = managedRepo("tdd");
  PR = managedRepo("pr");
  stage(B, { "README.md": "# b\n" });
  // The staged set that raises the /tdd requirement (the STE-650 suite's).
  stage(TDD, {
    "package.json": '{"name":"fixture","version":"0.0.0","private":true}\n',
    "specs/frs/STE-1.md": "---\ntitle: STE-1\nstatus: active\n---\n\n# STE-1\n",
    "src/x.ts": "export const x = 1;\n",
    "src/x.test.ts": "// test\n",
  });
  aLine = mint(A, "gate-check");
  bLine = mint(B, "gate-check");
  tddLine = mint(TDD, "tdd");
  prLine = mint(PR, "spec-review");
});

afterAll(() => {
  if (scratch) rmSync(scratch, { recursive: true, force: true });
});

// ------------------------------------------------------------ transcripts

function skillCall(id: string, skill: string, ts: string | null): string[] {
  const record: Record<string, unknown> = {
    type: "assistant",
    message: { content: [{ type: "tool_use", id, name: "Skill", input: { skill } }] },
  };
  if (ts !== null) record.timestamp = ts;
  return [
    JSON.stringify(record),
    JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: false }] } }),
  ];
}

/** A Skill tool_use with no result record (the STE-695 shape that retires a window untimed). */
function bareSkillUse(id: string, skill: string, ts: string | null): string[] {
  const record: Record<string, unknown> = {
    type: "assistant",
    message: { content: [{ type: "tool_use", id, name: "Skill", input: { skill } }] },
  };
  if (ts !== null) record.timestamp = ts;
  return [JSON.stringify(record)];
}

function bashCall(id: string, command: string, content: string): string[] {
  return [
    JSON.stringify({
      type: "assistant",
      timestamp: new Date().toISOString(),
      message: { content: [{ type: "tool_use", id, name: "Bash", input: { command } }] },
    }),
    JSON.stringify({
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: id, is_error: false, content }] },
    }),
  ];
}

let seq = 0;
function transcript(records: readonly string[]): string {
  const file = join(scratch, `t-${seq++}.jsonl`);
  writeFileSync(file, records.join("\n") + "\n");
  return file;
}

// ------------------------------------------------------------------ driver

interface Run {
  exitCode: number;
  stdout: string;
  stderr: string;
}

async function runHook(hook: Hook, cwd: string, command: string, tr: string): Promise<Run> {
  const payload = {
    transcript_path: tr,
    cwd,
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command },
    session_id: SID,
  };
  const proc = Bun.spawn(["/bin/bash", WRAPPER[hook]], {
    cwd,
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT },
    stdin: new Response(JSON.stringify(payload)).body,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  return { exitCode: await proc.exited, stdout, stderr };
}

const show = (r: Run): string => `exit=${r.exitCode}\n--- stderr ---\n${r.stderr}`;

const commitInto = (root: string): string => `git -C ${root} commit -m x`;
const PR_CREATE = "gh pr create --title foo --body bar";

/** The accepted form: one plain call with a literal checkout path. */
const literalCall = (word: string, root: string): string => `bun run "${FRONT_DOOR}" ${word} "${root}"`;
// Amended by AC-STE-926.1 (M_29ab3f): a receipt call at any position counts when its receipt names the checkout it targets.
/** A call inside `$(…)`: still never read as a run, so still the near miss these rows explain. */
const substCall = (word: string, root: string): string => `echo "$(bun run "${FRONT_DOOR}" ${word} "${root}")"`;
const SUBST = "a command substitution";
/** The refusal for a line the command's own call could not have printed (no recorded directory binds `$PWD`). */
const UNBOUND = /beside the call/;

/** The field shape: the checkout path held in `$PWD`. */
const pwdCall = (word: string): string => `bun run "${FRONT_DOOR}" ${word} "$PWD"`;

/** Commit into B after a gate-check Skill call and ONE front-door Bash call printing B's real receipt line. */
async function gateRowFor(command: string): Promise<Run> {
  return runHook(
    "gate",
    B,
    commitInto(B),
    transcript([...skillCall("tu1", SKILL_OF.gate, PAST), ...bashCall("b1", command, `gate=green\n${bLine}`)]),
  );
}

/** The baseline refusal: a Skill call and no front-door Bash call at all. */
async function baselineRefusal(): Promise<Run> {
  return runHook(
    "gate",
    B,
    commitInto(B),
    transcript([...skillCall("tu1", SKILL_OF.gate, PAST), ...bashCall("b1", "ls", "README.md")]),
  );
}

// ===========================================================================
// AC-STE-893.1 — the construct reader lives in shell_invocations.ts now.
// ===========================================================================

const shell = shellModule as unknown as {
  NON_PLAIN_CONSTRUCTS?: Readonly<Record<string, string>>;
  nonPlainConstruct?: (command: string) => string | null;
};
const hook = hookModule as unknown as {
  NON_PLAIN_CONSTRUCTS?: Readonly<Record<string, string>>;
  nonPlainConstruct?: (command: string) => string | null;
};

describe("AC-STE-893.1 — nonPlainConstruct moves into shell_invocations.ts", () => {
  test("shell_invocations exports NON_PLAIN_CONSTRUCTS, and the hook module re-exports the same object", () => {
    expect({
      exported: shell.NON_PLAIN_CONSTRUCTS !== undefined,
      sameObject: shell.NON_PLAIN_CONSTRUCTS === hook.NON_PLAIN_CONSTRUCTS,
    }).toEqual({ exported: true, sameObject: true });
  });

  test("shell_invocations exports nonPlainConstruct, and the hook module re-exports the same function", () => {
    expect({
      exported: typeof shell.nonPlainConstruct,
      sameFunction: shell.nonPlainConstruct === hook.nonPlainConstruct,
    }).toEqual({ exported: "function", sameFunction: true });
  });

  test("the set keeps its names: the four this FR's refusals print", () => {
    const set = shell.NON_PLAIN_CONSTRUCTS ?? {};
    expect({
      variable: set.variable,
      semicolon: set.semicolon,
      pipe: set.pipe,
      redirection: set.redirection,
      andAnd: set.andAnd,
    }).toEqual({ variable: VARIABLE, semicolon: SEMICOLON, pipe: PIPE, redirection: REDIRECTION, andAnd: AND_AND });
  });

  test("the moved reader names the first construct of a front-door call", () => {
    const keyOf = (c: string): string | null =>
      typeof shell.nonPlainConstruct === "function" ? shell.nonPlainConstruct(c) : "<not exported>";
    const root = "/srv/example/demo";
    expect([
      keyOf(pwdCall("gate-check")),
      keyOf(`${literalCall("gate-check", root)}; echo done`),
      keyOf(`${literalCall("gate-check", root)} | tail -1`),
      keyOf(`${literalCall("gate-check", root)} 2>&1`),
      keyOf(literalCall("gate-check", root)),
    ]).toEqual(["variable", "semicolon", "pipe", "redirection", null]);
  });

  test("the NonPlainConstruct type is declared in shell_invocations.ts, not in the hook module", () => {
    const shellSrc = readFileSync(join(PLUGIN_ROOT, "adapters", "_shared", "src", "shell_invocations.ts"), "utf-8");
    const hookSrc = readFileSync(
      join(PLUGIN_ROOT, "templates", "hooks", "_lib", "hooks", "pre-tracker-write-gate.ts"),
      "utf-8",
    );
    expect({
      inShell: /export type NonPlainConstruct\b/.test(shellSrc),
      declaredInHook: /export type NonPlainConstruct\s*=/.test(hookSrc),
    }).toEqual({ inShell: true, declaredInHook: false });
  });
});

// ===========================================================================
// AC-STE-893.2 — the `"$PWD"` row names a `$` variable.
// ===========================================================================

describe("AC-STE-893.2 — a `\"$PWD\"` receipt call is named as a `$` variable", () => {
  // Amended by AC-STE-926.1 (M_29ab3f): a receipt call at any position counts when its receipt names the checkout it targets.
  // With no directory recorded for the call, `$PWD` binds no checkout, so the line is refused as printed beside it.
  test("commit into a managed checkout → exit 2, the call is read, and its line binds no checkout", async () => {
    const r = await gateRowFor(pwdCall("gate-check"));
    expect(
      {
        exit: r.exitCode,
        nothingRead: NOTHING_READ.test(r.stderr),
        sentence: NON_PLAIN.test(r.stderr),
        unbound: UNBOUND.test(r.stderr),
      },
      show(r),
    ).toEqual({ exit: 2, nothingRead: false, sentence: false, unbound: true });
  });
});

// ===========================================================================
// AC-STE-893.3 — one row per construct, and the `cd` prefix is read past.
// ===========================================================================

describe("AC-STE-893.3 — each non-plain shape names its own construct", () => {
  const rows: Array<{ label: string; command: () => string; names: string }> = [
    { label: "`; echo done`", command: () => `${literalCall("gate-check", B)}; echo done`, names: SEMICOLON },
    { label: "`| tail -1`", command: () => `${literalCall("gate-check", B)} | tail -1`, names: PIPE },
    { label: "`2>&1`", command: () => `${literalCall("gate-check", B)} 2>&1`, names: REDIRECTION },
  ];
  // Amended by review of #181 (M_29ab3f): a call followed by `;` is unread again and names its construct; the pipe into tail and `2>&1` still count.
  for (const row of rows.filter((r) => r.names !== SEMICOLON)) {
    test(`${row.label} → counted: exit 0, nothing named (was ${row.names})`, async () => {
      const r = await gateRowFor(row.command());
      // Amended by AC-STE-926.1 (M_29ab3f): a receipt call at any position counts when its receipt names the checkout it targets.
      expect({ exit: r.exitCode, stderr: r.stderr }, show(r)).toEqual({ exit: 0, stderr: "" });
    });
  }
  for (const row of rows.filter((r) => r.names === SEMICOLON)) {
    test(`${row.label} → exit 2, nothing-read sentence, names ${row.names}`, async () => {
      const base = await baselineRefusal();
      const r = await gateRowFor(row.command());
      expect(
        {
          exit: r.exitCode,
          nothingRead: NOTHING_READ.test(r.stderr),
          sentence: NON_PLAIN.test(r.stderr),
          names: r.stderr.includes(row.names),
          baselineNames: base.stderr.includes(row.names),
        },
        show(r),
      ).toEqual({ exit: 2, nothingRead: true, sentence: true, names: true, baselineNames: false });
    });
  }

  test("`cd <abs> && bun run … \"$PWD\"` → counted: the `cd` names the checkout `$PWD` is", async () => {
    const r = await gateRowFor(`cd ${B} && ${pwdCall("gate-check")}`);
    // Amended by AC-STE-926.1 (M_29ab3f): a receipt call at any position counts when its receipt names the checkout it targets.
    expect({ exit: r.exitCode, stderr: r.stderr }, show(r)).toEqual({ exit: 0, stderr: "" });
  });
});

// ===========================================================================
// AC-STE-893.4 — the sentence rides on every unvouched reason.
// ===========================================================================

// Amended by AC-STE-926.1 (M_29ab3f): a receipt call at any position counts when its receipt names the checkout it targets. The not-read call here is a `$(…)` one.
describe("AC-STE-893.4 — the sentence rides on every unvouched reason", () => {
  test("not-vouched: a plain call for A, a `\"$PWD\"` call for B, commit into B", async () => {
    const r = await runHook(
      "gate",
      B,
      commitInto(B),
      transcript([
        ...skillCall("tu1", SKILL_OF.gate, PAST),
        ...bashCall("b1", literalCall("gate-check", A), `gate=green\n${aLine}`),
        ...bashCall("b2", substCall("gate-check", B), `gate=green\n${bLine}`),
      ]),
    );
    expect(
      {
        exit: r.exitCode,
        notVouched: CLAIMED.test(r.stderr),
        sentence: NON_PLAIN.test(r.stderr),
        namesVariable: r.stderr.includes(SUBST),
      },
      show(r),
    ).toEqual({ exit: 2, notVouched: true, sentence: true, namesVariable: true });
  });

  test("outside-window: B's plain call predates the Skill call, a `\"$PWD\"` call follows it", async () => {
    const r = await runHook(
      "gate",
      B,
      commitInto(B),
      transcript([
        ...bashCall("b1", literalCall("gate-check", B), `gate=green\n${bLine}`),
        ...skillCall("tu1", SKILL_OF.gate, PAST),
        ...bashCall("b2", substCall("gate-check", B), `gate=green\n${bLine}`),
      ]),
    );
    expect(
      {
        exit: r.exitCode,
        predates: PREDATES.test(r.stderr),
        sentence: NON_PLAIN.test(r.stderr),
        namesVariable: r.stderr.includes(SUBST),
      },
      show(r),
    ).toEqual({ exit: 2, predates: true, sentence: true, namesVariable: true });
  });

  test("between-windows: an untimed second Skill call closes the window, then the plain and `\"$PWD\"` calls", async () => {
    const r = await runHook(
      "gate",
      B,
      commitInto(B),
      transcript([
        ...bareSkillUse("tu1", SKILL_OF.gate, PAST),
        ...bareSkillUse("tu2", SKILL_OF.gate, null),
        ...bashCall("b1", literalCall("gate-check", B), `gate=green\n${bLine}`),
        ...bashCall("b2", substCall("gate-check", B), `gate=green\n${bLine}`),
      ]),
    );
    expect(
      {
        exit: r.exitCode,
        between: BETWEEN.test(r.stderr),
        sentence: NON_PLAIN.test(r.stderr),
        namesVariable: r.stderr.includes(SUBST),
      },
      show(r),
    ).toEqual({ exit: 2, between: true, sentence: true, namesVariable: true });
  });

  test("no-window: an untimed Skill call, then the plain and `\"$PWD\"` calls", async () => {
    const r = await runHook(
      "gate",
      B,
      commitInto(B),
      transcript([
        ...skillCall("tu1", SKILL_OF.gate, null),
        ...bashCall("b1", literalCall("gate-check", B), `gate=green\n${bLine}`),
        ...bashCall("b2", substCall("gate-check", B), `gate=green\n${bLine}`),
      ]),
    );
    expect(
      {
        exit: r.exitCode,
        noWindow: NO_WINDOW.test(r.stderr),
        sentence: NON_PLAIN.test(r.stderr),
        namesVariable: r.stderr.includes(SUBST),
      },
      show(r),
    ).toEqual({ exit: 2, noWindow: true, sentence: true, namesVariable: true });
  });
});

// ===========================================================================
// AC-STE-893.5 — no leak, the permit stands, no false sentence, the remedy.
// ===========================================================================

describe("AC-STE-893.5 — leaks, permit, absence and remedy", () => {
  // Amended by AC-STE-926.1 (M_29ab3f): a receipt call at any position counts when its receipt names the checkout it targets.
  // The rows still refused: a `$PWD` call no recorded directory binds, and a call inside `$(…)`.
  const NON_PLAIN_ROWS: Array<{ label: string; command: () => string }> = [
    { label: "`\"$PWD\"`", command: () => pwdCall("gate-check") },
    { label: "`$(…)`", command: () => substCall("gate-check", B) },
  ];

  test("no refusal quotes gate_receipt.ts or the front-door path", async () => {
    const door = [FRONT_DOOR, realpathSync(FRONT_DOOR)];
    const rows: Array<{ label: string; exit: number; leaks: boolean }> = [];
    for (const row of NON_PLAIN_ROWS) {
      const r = await gateRowFor(row.command());
      rows.push({
        label: row.label,
        exit: r.exitCode,
        leaks: /gate_receipt\.ts/.test(r.stderr) || door.some((d) => r.stderr.includes(d)),
      });
    }
    expect(rows).toEqual(NON_PLAIN_ROWS.map((row) => ({ label: row.label, exit: 2, leaks: false })));
  });

  test("the literal form still exits 0 with empty stderr", async () => {
    const r = await gateRowFor(literalCall("gate-check", B));
    expect({ exit: r.exitCode, stderr: r.stderr }).toEqual({ exit: 0, stderr: "" });
  });

  test("a Skill call and no front-door Bash call carries no non-plain sentence", async () => {
    const r = await baselineRefusal();
    expect({ exit: r.exitCode, nothingRead: NOTHING_READ.test(r.stderr), sentence: NON_PLAIN.test(r.stderr) }, show(r)).toEqual({
      exit: 2,
      nothingRead: true,
      sentence: false,
    });
  });

  test("the remedy names the accepted form: its own Bash call with a literal checkout path", async () => {
    const rows: Array<{ label: string; ownCall: boolean; literal: boolean }> = [];
    for (const row of NON_PLAIN_ROWS) {
      const r = await gateRowFor(row.command());
      rows.push({ label: row.label, ownCall: OWN_CALL.test(r.stderr), literal: LITERAL_PATH.test(r.stderr) });
    }
    expect(rows).toEqual(NON_PLAIN_ROWS.map((row) => ({ label: row.label, ownCall: true, literal: true })));
  });
});

// ===========================================================================
// AC-STE-893.6 — the other two blocking gates, and the recogniser's verdicts.
// ===========================================================================

describe("AC-STE-893.6 — /tdd and PR gates emit the same sentence; announcesGateReceipt unchanged", () => {
  test("pre-commit-tdd-orchestrator: a `\"$PWD\"` tdd receipt call → exit 2 naming a `$` variable", async () => {
    const r = await runHook(
      "tdd",
      TDD,
      commitInto(TDD),
      transcript([...skillCall("tu1", SKILL_OF.tdd, PAST), ...bashCall("b1", pwdCall(WORD_OF.tdd), tddLine)]),
    );
    expect(
      {
        exit: r.exitCode,
        nothingRead: NOTHING_READ.test(r.stderr),
        sentence: NON_PLAIN.test(r.stderr),
        namesVariable: r.stderr.includes(VARIABLE),
      },
      show(r),
    ).toEqual({ exit: 2, nothingRead: false, sentence: false, namesVariable: false }); // Amended by AC-STE-926.1 (M_29ab3f): a receipt call at any position counts when its receipt names the checkout it targets.
  });

  test("pre-pr-spec-review: a `\"$PWD\"` spec-review receipt call → exit 2 naming a `$` variable", async () => {
    const r = await runHook(
      "pr",
      PR,
      PR_CREATE,
      transcript([...skillCall("tu1", SKILL_OF.pr, PAST), ...bashCall("b1", pwdCall(WORD_OF.pr), prLine)]),
    );
    expect(
      {
        exit: r.exitCode,
        nothingRead: NOTHING_READ.test(r.stderr),
        sentence: NON_PLAIN.test(r.stderr),
        namesVariable: r.stderr.includes(VARIABLE),
      },
      show(r),
    ).toEqual({ exit: 2, nothingRead: false, sentence: false, namesVariable: false }); // Amended by AC-STE-926.1 (M_29ab3f): a receipt call at any position counts when its receipt names the checkout it targets.
  });

  test("PERMIT controls: the literal tdd and spec-review calls still exit 0", async () => {
    const tdd = await runHook(
      "tdd",
      TDD,
      commitInto(TDD),
      transcript([...skillCall("tu1", SKILL_OF.tdd, PAST), ...bashCall("b1", literalCall(WORD_OF.tdd, TDD), tddLine)]),
    );
    const pr = await runHook(
      "pr",
      PR,
      PR_CREATE,
      transcript([...skillCall("tu1", SKILL_OF.pr, PAST), ...bashCall("b1", literalCall(WORD_OF.pr, PR), prLine)]),
    );
    expect({ tdd: tdd.exitCode, pr: pr.exitCode }).toEqual({ tdd: 0, pr: 0 });
  });

  test("announcesGateReceipt's verdicts are unchanged: the non-plain shapes announce nothing, the literal forms do", () => {
    const root = "/srv/example/demo";
    expect([
      announcesGateReceipt(pwdCall("gate-check")),
      announcesGateReceipt(`${literalCall("gate-check", root)}; echo done`),
      announcesGateReceipt(`${literalCall("gate-check", root)} | tail -1`),
      announcesGateReceipt(`${literalCall("gate-check", root)} 2>&1`),
      announcesGateReceipt(`cd /tmp && ${pwdCall("gate-check")}`),
      announcesGateReceipt(literalCall("gate-check", root)),
      announcesGateReceipt(`cd ${PLUGIN_ROOT} && bun run "${FRONT_DOOR}" gate-check "${root}"`),
    ]).toEqual([true, false, true, true, true, true, true]); // Amended by AC-STE-926.1 (M_29ab3f): a receipt call at any position counts when its receipt names the checkout it targets. Amended by review of #181 (M_29ab3f): not after `;`.
  });
});

// ===========================================================================
// AC-STE-893.7 — the refusal table in docs/hooks-reference.md documents it.
// ===========================================================================

describe("AC-STE-893.7 — docs/hooks-reference.md documents the sentence", () => {
  test("the pre-commit-gate-check section carries a line about the non-plain receipt call and its literal form", () => {
    const doc = readFileSync(join(PLUGIN_ROOT, "docs", "hooks-reference.md"), "utf-8");
    const start = doc.indexOf("### pre-commit-gate-check");
    const end = doc.indexOf("\n### ", start + 1);
    const section = doc.slice(start, end < 0 ? undefined : end);
    const lines = section
      .split("\n")
      .filter((l) => NON_PLAIN.test(l) && /receipt/i.test(l) && /literal/i.test(l));
    expect({ sectionFound: start >= 0, documented: lines.length > 0 }).toEqual({ sectionFound: true, documented: true });
  });
});

// Phase 3 review fix: the near miss is scoped to the refusing gate, as announcesOutcomes is.
describe("STE-893 — a near miss names only the refusing gate's own front-door call", () => {
  test("a non-plain tdd call is a near miss for the tdd gate, never for gate-check", () => {
    const tddCall = substCall("tdd", "$PWD"); // Amended by AC-STE-926.1 (M_29ab3f): a receipt call at any position counts when its receipt names the checkout it targets.
    expect(gateReceiptNearMiss(tddCall, gateSubject("tdd"))).toBe("commandSubstitution");
    expect(gateReceiptNearMiss(tddCall, gateSubject("gate-check"))).toBeNull();
    expect(gateReceiptNearMiss(tddCall)).toBe("commandSubstitution");
  });
});

// Fix round 1: the shipped skills spell the door through the plugin-root variable.
describe("STE-893 — a plugin-root spelling of the door is still read as a near miss", () => {
  const doorTail = FRONT_DOOR.slice(PLUGIN_ROOT.length); // "/adapters/_shared/src/gate_receipt.ts"
  for (const spelling of ["${CLAUDE_PLUGIN_ROOT}", "$CLAUDE_PLUGIN_ROOT"]) {
    test(`bun run "${spelling}…" gate-check "$PWD" → exit 2, names a \`$\` variable`, async () => {
      const r = await gateRowFor(`bun run "${spelling}${doorTail}" gate-check "$PWD"`);
      expect(
        { exit: r.exitCode, nothingRead: NOTHING_READ.test(r.stderr), sentence: NON_PLAIN.test(r.stderr), namesVariable: r.stderr.includes(VARIABLE) },
        show(r),
      ).toEqual({ exit: 2, nothingRead: false, sentence: false, namesVariable: false }); // Amended by AC-STE-926.1 (M_29ab3f): a receipt call at any position counts when its receipt names the checkout it targets.
    });
  }
});

// Fix round 2: the remaining plugin-root spellings, and one binding for the plugin root.
describe("STE-893 — plugin-root spellings: literal root announces, bare spelling is a near miss", () => {
  const doorTail = FRONT_DOOR.slice(PLUGIN_ROOT.length);
  test("the quoted plugin-root door with a LITERAL root announces and is no near miss", () => {
    const cmd = `bun run "\${CLAUDE_PLUGIN_ROOT}${doorTail}" gate-check "${B}"`;
    expect(announcesGateReceipt(cmd)).toBe(true);
    expect(gateReceiptNearMiss(cmd)).toBeNull();
  });
  test("the bare unquoted plugin-root door with \"$PWD\" is a near miss naming a variable", () => {
    const cmd = `bun run \${CLAUDE_PLUGIN_ROOT}${doorTail} gate-check "$PWD"`;
    expect(announcesGateReceipt(cmd)).toBe(true); // Amended by AC-STE-926.1 (M_29ab3f): a receipt call at any position counts when its receipt names the checkout it targets.
    expect(gateReceiptNearMiss(cmd)).toBeNull();
  });
  test("gate_receipt.ts reads the shared OWN_PLUGIN_ROOT and declares no local copy", () => {
    const src = readFileSync(join(PLUGIN_ROOT, "adapters", "_shared", "src", "gate_receipt.ts"), "utf-8");
    expect(src).not.toMatch(/^const OWN_PLUGIN_ROOT\b/m);
  });
});
