// STE-981 (M_fa0afa) — a /tdd run that did not count keeps the lines shut.
//
// The shipped /tdd hook runs over two real temporary checkouts. `here` is the
// checkout of the commit, `there` is another managed checkout. The lines and
// the merge door open only when nothing in the session points to a /tdd run for
// `here` that did not count.

import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";

import { childResult } from "./_child_result";
import { FRONT_DOOR, runFrontDoor } from "./_gate_receipt_fixture";
import {
  cleanup,
  codeRepo,
  git,
  PLUGIN_ROOT,
  runHook,
  SID,
  show,
  tempDir,
  userSays,
  writeAt,
  writeTranscript,
  type Run,
} from "./_m_24ce48_ste974_fixture";

import * as frontDoor from "../adapters/_shared/src/gate_receipt";

setDefaultTimeout(90_000);
afterEach(cleanup);

const TDD_SHIM = join(PLUGIN_ROOT, "templates", "hooks", "process", "pre-commit-tdd-orchestrator.sh");
const TEST = "tests/a.test.ts";
const SOURCE = "src/app.ts";
const DOOR = '"${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/gate_receipt.ts"';

// ---------------------------------------------------------------- the hook

/** The shipped shim, spawned as the harness spawns it. */
function hook(repo: string, transcript: string): Promise<Run> {
  return runShim(repo, transcript, 'git commit -m "test: stronger"');
}

async function runShim(cwd: string, transcript: string, command: string, shim = TDD_SHIM): Promise<Run> {
  const env = { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT, CLAUDE_CODE_SESSION_ID: SID, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } as Record<string, string>;
  for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "CLAUDE_PROJECT_DIR", "DPT_LOCAL_GIT_LIMIT_MS"]) delete env[k];
  const started = Date.now();
  const stdin = JSON.stringify({ session_id: SID, transcript_path: transcript, cwd, hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command } });
  const proc = Bun.spawn(["bash", shim], { cwd, env, stdin: new Response(stdin).body, stdout: "pipe", stderr: "pipe", timeout: 60_000, killSignal: "SIGKILL" });
  const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  const child = childResult(proc, ["bash", TDD_SHIM]);
  return { exitCode: child.code, stdout, stderr: stderr + (child.note ? `\n${child.note}\n` : ""), ms: Date.now() - started };
}

// ------------------------------------------------------------ repositories

/** A managed checkout; with `outcomes`, recorded gate outcomes are on and committed. */
function base(outcomes: boolean): string {
  const repo = codeRepo();
  if (outcomes) {
    // `## Verification` beside a settings file would switch outcomes off.
    writeAt(repo, "CLAUDE.md", "# Fixture Project\n\n## Task Tracking\n\nmode: none\n");
    writeAt(repo, "specs/settings.yaml", 'schema_version: 1\nmin_dpt_version: "2.0.0"\ntracking:\n  gate_outcomes:\n    enabled: true\n');
    git(repo, "add", "CLAUDE.md", "specs/settings.yaml");
    git(repo, "commit", "-q", "-m", "chore: outcomes on");
  }
  return repo;
}

/** A commit of a source file and a strengthened test. */
function committing(outcomes: boolean): string {
  const repo = base(outcomes);
  writeAt(repo, TEST, readFileSync(join(repo, TEST), "utf-8") + "// stronger assertion\n");
  writeAt(repo, SOURCE, "export const app = 981;\n");
  git(repo, "add", TEST, SOURCE);
  return repo;
}

/** A one-head merge whose conflict in the test is resolved by hand and staged. */
function merging(outcomes: boolean): string {
  const repo = base(outcomes);
  const body = readFileSync(join(repo, TEST), "utf-8");
  git(repo, "checkout", "-q", "-b", "incoming-981");
  writeAt(repo, TEST, body + "// theirs\n");
  git(repo, "commit", "-q", "-am", "test: theirs");
  git(repo, "checkout", "-q", "-");
  writeAt(repo, TEST, body + "// ours\n");
  git(repo, "commit", "-q", "-am", "test: ours");
  const args = ["merge", "--no-commit", "--no-ff", "incoming-981"];
  const merge = childResult(spawnSync("git", args, { cwd: repo, encoding: "utf-8" }), ["git", ...args]);
  if (merge.code !== 1) throw new Error(`fixture: the merge must conflict, got ${merge.code} ${merge.note}`);
  writeAt(repo, TEST, body + "// ours\n// theirs\n");
  git(repo, "add", TEST);
  return repo;
}

// ----------------------------------------------------------------- records

let seq = 0;

function call(command: string): { id: string; record: unknown } {
  const id = `bash-981-${seq++}`;
  return { id, record: { type: "assistant", timestamp: new Date().toISOString(), message: { content: [{ type: "tool_use", id, name: "Bash", input: { command } }] } } };
}

const answer = (id: string, content: string, isError = false): unknown => ({
  type: "user",
  timestamp: new Date().toISOString(),
  message: { content: [{ type: "tool_result", tool_use_id: id, is_error: isError, content }] },
});

function skillCall(skill: Gate): unknown[] {
  const id = `sk-981-${seq++}`;
  return [
    { type: "assistant", timestamp: new Date(Date.now() - 3_600_000).toISOString(), message: { content: [{ type: "tool_use", id, name: "Skill", input: { skill: `dev-process-toolkit:${skill}` } }] } },
    answer(id, "ok"),
  ];
}

/** The line a real receipt run for `repo` prints. */
function receiptLine(repo: string, skill: Gate = "tdd", session = SID): string {
  const r = runFrontDoor(skill, repo, session);
  if (r.exitCode !== 0) throw new Error(`front door ${skill}: ${r.stderr}`);
  return r.stdout;
}

/** The line a real outcome call for `repo` prints. */
function outcomeLine(repo: string, verdict: "pass" | "fail", skill: "tdd" | "gate-check" = "tdd"): string {
  const args = ["run", FRONT_DOOR, "outcome", skill, repo, verdict];
  const run = spawnSync("bun", args, { env: { ...process.env, CLAUDE_CODE_SESSION_ID: SID }, encoding: "utf-8" });
  const { code, note } = childResult(run, ["bun", ...args]);
  if (code !== 0 || !run.stdout.includes("dpt-gate-outcome: ")) throw new Error(`outcome ${verdict}: ${note} ${run.stdout} ${run.stderr}`);
  return run.stdout;
}

/** The lines door: a valid wiring line. The merge door: a gate-check run on the staged tree. */
type Door = "lines" | "merge";

function scene(door: Door, outcomes: boolean): { here: string; there: string; after: () => unknown[] } {
  const here = door === "lines" ? committing(outcomes) : merging(outcomes);
  const there = base(outcomes);
  const after = (): unknown[] => {
    if (door === "lines") return [userSays(`dpt-wiring-change: repo=${here} ${TEST} before=3/3 after=3/3`)];
    const c = call(`bun run ${DOOR} gate-check "${here}"`);
    const records = [...skillCall("gate-check"), c.record, answer(c.id, receiptLine(here, "gate-check"))];
    if (outcomes) {
      const o = call(`bun run ${DOOR} outcome gate-check "${here}" pass`);
      records.push(o.record, answer(o.id, outcomeLine(here, "pass", "gate-check")));
    }
    return records;
  };
  return { here, there, after };
}

type Want = "shut" | "open" | "covered";

function expectWant(r: Run, want: Want, door: Door): void {
  const got = { exit: r.exitCode, refusals: r.stderr.split("Refusing:").length - 1 };
  if (want === "shut") {
    expect(got, show(r)).toEqual({ exit: 2, refusals: 1 });
  } else if (want === "covered") {
    expect(got, show(r)).toEqual({ exit: 0, refusals: 0 });
  } else {
    expect(got, show(r)).toEqual({ exit: 1, refusals: 0 });
    expect(r.stderr, show(r)).toContain(door === "lines" ? `wiring: ${TEST}` : "let this merge commit through");
  }
}

// --------------------------------------------------------------- the table

type Form = "plain" | "echo after" | "substitution" | "tee" | "option with a value";
type Target =
  | "here" | "there" | "subfolder of there" | "symlink to here" | "symlink to there"
  | "dot" | "variable" | "no argument" | "missing path" | "cd there first"
  | "there and here" | "here and there" | "there and there" | "subfolder of here" | "here, filed by another session" | "there, printing another session's receipt of here"
  | "there, beside a stored receipt of here that no result shows";
type Result = "pass" | "fail" | "other verdict" | "errored" | "pending" | "no line";

interface Row {
  form: Form;
  target: Target;
  result: Result;
  skill: boolean;
  want: Want;
}

const row = (target: Target, result: Result, want: Want, form: Form = "plain", skill = true): Row => ({ form, target, result, skill, want });

const ROWS: Row[] = [
  // a call placed here
  row("here", "pass", "covered"),
  row("here", "pass", "shut", "plain", false),
  row("here", "pass", "shut", "substitution"),
  row("here", "fail", "shut"),
  row("here", "fail", "shut", "echo after", false),
  row("here", "other verdict", "shut", "substitution"),
  row("here", "errored", "shut"),
  row("here", "errored", "shut", "tee", false),
  row("here", "pending", "shut", "echo after"),
  row("here", "pending", "shut", "plain", false),
  row("here", "no line", "shut", "substitution", false),
  row("here", "no line", "shut", "tee"),
  row("symlink to here", "errored", "shut", "plain", false),
  row("symlink to here", "pass", "covered"),
  row("here, filed by another session", "pass", "shut"),
  row("here, filed by another session", "pass", "shut", "plain", false),
  row("here", "errored", "shut", "option with a value"),
  row("here", "no line", "shut", "option with a value", false),
  row("subfolder of here", "errored", "shut"),
  row("subfolder of here", "pending", "shut", "plain", false),
  // a call placed in the other checkout
  row("there", "errored", "open", "option with a value"),
  row("there", "pass", "open"),
  row("there", "pass", "open", "plain", false),
  row("there", "fail", "open", "echo after"),
  row("there", "other verdict", "open"),
  row("there", "errored", "open", "substitution"),
  row("there", "errored", "open", "plain", false),
  row("there", "pending", "open", "tee"),
  row("there", "no line", "open", "echo after", false),
  row("subfolder of there", "errored", "open"),
  row("subfolder of there", "pending", "open", "plain", false),
  row("symlink to there", "no line", "open"),
  row("symlink to there", "fail", "open", "plain", false),
  row("there, printing another session's receipt of here", "pass", "shut"),
  row("there, beside a stored receipt of here that no result shows", "pass", "shut"),
  // a target the hook cannot place counts as this checkout
  row("dot", "errored", "shut", "plain", false),
  row("dot", "pending", "shut", "echo after"),
  row("variable", "no line", "shut", "plain", false),
  row("variable", "errored", "shut", "substitution"),
  row("variable", "fail", "shut", "tee"),
  row("no argument", "errored", "shut"),
  row("no argument", "pending", "shut", "plain", false),
  row("missing path", "errored", "shut"),
  row("missing path", "no line", "shut", "plain", false),
  row("cd there first", "errored", "shut"),
  row("cd there first", "pending", "shut", "plain", false),
  row("cd there first", "no line", "shut", "substitution"),
  row("cd there first", "other verdict", "shut"),
  // two calls in one command
  row("there and here", "errored", "shut"),
  row("there and here", "pending", "shut", "echo after", false),
  row("here and there", "errored", "shut", "plain", false),
  row("here and there", "no line", "shut"),
  row("there and there", "errored", "open"),
  row("there and there", "no line", "open", "plain", false),
];

/** The records of one row's /tdd calls. */
function tddRecords(r: Row, here: string, there: string): unknown[] {
  const links = tempDir("links");
  const link = (to: string, name: string): string => {
    const path = join(links, name);
    symlinkSync(to, path);
    return path;
  };
  const q = (p: string): string => `"${p}"`;
  const args: Record<Target, () => string[]> = {
    here: () => [q(here)],
    there: () => [q(there)],
    "subfolder of there": () => [q(join(there, "tests"))],
    "symlink to here": () => [q(link(here, "to-here"))],
    "symlink to there": () => [q(link(there, "to-there"))],
    dot: () => ["."],
    variable: () => ['"$CHECKOUT"'],
    "no argument": () => [""],
    "missing path": () => [q(join(links, "no-such-checkout"))],
    "cd there first": () => ["."],
    "there and here": () => [q(there), q(here)],
    "here and there": () => [q(here), q(there)],
    "subfolder of here": () => [q(join(here, "tests"))],
    "there and there": () => [q(there), q(there)],
    "here, filed by another session": () => [q(here)],
    "there, printing another session's receipt of here": () => [q(there)],
    "there, beside a stored receipt of here that no result shows": () => [q(there)],
  };
  const paths = args[r.target]();
  const form = (c: string): string => {
    const shaped = { plain: c, "echo after": `${c}; echo done`, substitution: `echo "$(${c})"`, tee: `${c} | tee /dev/null`, "option with a value": c.replaceAll("bun run", "bun --cwd / run") }[r.form];
    return r.target === "cd there first" ? `cd ${q(there)} || exit 1; ${shaped}` : shaped;
  };
  const receipt = call(form(paths.map((p) => `bun run ${DOOR} tdd ${p}`.trim()).join("; ")));
  const records: unknown[] = [...(r.skill ? skillCall("tdd") : []), receipt.record];
  if (r.result === "pending") return records;
  if (r.result === "errored") return [...records, answer(receipt.id, "Exit code 1\ngate_receipt: no receipt was written", true)];
  if (r.result === "no line") return [...records, answer(receipt.id, "done")];

  // The checkout the call really ran in.
  const inHere = ["here", "symlink to here", "here, filed by another session", "there, printing another session's receipt of here"].includes(r.target);
  const real = inHere ? here : there;
  const foreign = r.target === "here, filed by another session" || r.target === "there, printing another session's receipt of here";
  records.push(answer(receipt.id, receiptLine(real, "tdd", foreign ? "s-981-other" : SID)));
  if (foreign) return records;
  if (r.target === "there, beside a stored receipt of here that no result shows") receiptLine(here);
  const verdict = r.result === "other verdict" ? "maybe" : r.result;
  const outcome = call(form(`bun run ${DOOR} outcome tdd ${paths[0]} ${verdict}`));
  records.push(outcome.record);
  records.push(
    r.result === "other verdict"
      ? answer(outcome.id, 'Exit code 1\nthe verdict "maybe" is neither pass nor fail, so no outcome was recorded', true)
      : answer(outcome.id, outcomeLine(real, r.result as "pass" | "fail")),
  );
  return records;
}

for (const door of ["lines", "merge"] as const) {
  describe(`AC-STE-981.1, .2, .3, .7 — the ${door === "lines" ? "lines" : "merge door"}`, () => {
    for (const r of ROWS) {
      test(`${r.target}, ${r.result}, ${r.form}, ${r.skill ? "with" : "without"} a Skill call → ${r.want}`, async () => {
        const outcomes = ["pass", "fail", "other verdict"].includes(r.result);
        const { here, there, after } = scene(door, outcomes);
        const records = [userSays("hello"), ...tddRecords(r, here, there), ...after()];
        expectWant(await hook(here, writeTranscript(records)), r.want, door);
      });
    }
  });
}

// ------------------------------------------- calls no reader can see

/** Forms that run the door; `seen` when the reader finds the call in the command. */
const INDIRECT: Array<[string, boolean, (here: string) => string]> = [
  ["the door without .ts", true, (h) => `bun run ${DOOR.replace(/\.ts"$/, '"')} tdd "${h}"`],
  ["arguments through xargs", true, (h) => `echo tdd "${h}" | xargs bun run ${DOOR}`],
  ["the door as a glob", true, (h) => `bun run ${DOOR.replace('receipt.ts"', '"rec*.ts')} tdd "${h}"`],
  ["a command in a variable", false, (h) => `c='bun run ${DOOR} tdd ${h}'; $c`],
  ["a text piped to a shell", false, (h) => `echo 'bun run ${DOOR} tdd ${h}' | sh`],
  ["a script file", false, () => "sh ./run-tdd.sh"],
  ["another program", false, () => "python3 run_tdd.py"],
  ["a git alias", false, (h) => `git -c alias.t='!bun run ${DOOR} tdd ${h}' t`],
];

describe("AC-STE-981.2, .7 — a printed receipt of this checkout, whatever printed it", () => {
  const SCENES: Array<[Door, boolean]> = [["lines", true], ["lines", false], ["merge", false]];
  for (const [door, skill] of SCENES) {
    for (const [name, seen, command] of INDIRECT) {
      test(`${name}, ${door}, ${skill ? "with" : "without"} a Skill call → shut`, async () => {
        const { here, after } = scene(door, false);
        const c = call(command(here));
        const records = [userSays("hello"), ...(skill ? skillCall("tdd") : []), c.record, answer(c.id, receiptLine(here)), ...after()];
        const r = await hook(here, writeTranscript(records));
        expectWant(r, "shut", door);
        if (!seen) expect(r.stderr, show(r)).toContain("no /tdd receipt call can be read in that command");
      });
    }
  }

  test("a receipt in the store that no result shows, with a Skill call → shut, with its reason", async () => {
    const { here, after } = scene("lines", false);
    receiptLine(here);
    const c = call("sh ./run-tdd.sh > run.log");
    const records = [userSays("hello"), ...skillCall("tdd"), c.record, answer(c.id, ""), ...after()];
    const r = await hook(here, writeTranscript(records));
    expectWant(r, "shut", "lines");
    expect(r.stderr, show(r)).toContain("that no call the hook can see accounts for");
  });

  test("a receipt of the other checkout printed by a script → open", async () => {
    const { here, there, after } = scene("lines", false);
    const c = call("sh ./run-tdd.sh");
    const records = [userSays("hello"), ...skillCall("tdd"), c.record, answer(c.id, receiptLine(there)), ...after()];
    expectWant(await hook(here, writeTranscript(records)), "open", "lines");
  });
});

// ------------------------------------------------- one gate, one receipt

type Gate = "tdd" | "gate-check" | "spec-review";
const shim = (name: string): string => join(PLUGIN_ROOT, "templates", "hooks", "process", `${name}.sh`);

describe("AC-STE-981.1 — a receipt counts through the line its own gate printed", () => {
  const COMMIT = 'git commit -m "test: stronger"';
  const HOOK: Record<Gate, [string, string]> = {
    tdd: [TDD_SHIM, COMMIT],
    "gate-check": [shim("pre-commit-gate-check"), COMMIT],
    "spec-review": [shim("pre-pr-spec-review"), "gh pr create --title foo --body bar"],
  };
  const finished = (gate: Gate, repo: string): unknown[] => {
    const c = call(`bun run ${DOOR} ${gate} "${repo}"`);
    return [...skillCall(gate), c.record, answer(c.id, receiptLine(repo, gate))];
  };
  const run = (gate: Gate, repo: string, records: unknown[]): Promise<Run> =>
    runShim(repo, writeTranscript([userSays("hello"), ...records]), HOOK[gate][1], HOOK[gate][0]);

  for (const [gate, other] of [["tdd", "gate-check"], ["gate-check", "tdd"], ["spec-review", "gate-check"]] as Array<[Gate, Gate]>) {
    test(`the ${gate} hook refuses a receipt that only a ${other} run stands beside`, async () => {
      const { here } = scene("lines", false);
      receiptLine(here, gate);
      const r = await run(gate, here, [...skillCall(gate), ...finished(other, here)]);
      expect(r.exitCode, show(r)).toBe(2);
      expect(r.stderr, show(r)).toContain(`the dev-process-toolkit:${gate} gate receipt`);
    });

    test(`the ${gate} hook passes a finished run here, with a ${other} run on either side`, async () => {
      const { here } = scene("lines", false);
      const r = await run(gate, here, [...finished(other, here), ...finished(gate, here), ...finished(other, here)]);
      expect(r.exitCode, show(r)).toBe(0);
    });

    test(`the ${gate} hook passes a finished run here after a ${other} run for the other checkout`, async () => {
      const { here, there } = scene("lines", false);
      const c = call(`bun run ${DOOR} ${gate} "${here}"`);
      const r = await run(gate, here, [...skillCall(gate), ...finished(other, there), c.record, answer(c.id, receiptLine(here, gate))]);
      expect(r.exitCode, show(r)).toBe(0);
    });
  }
});

describe("AC-STE-981.5 — another gate's run that went wrong never ends the wait for this gate's result", () => {
  const COMMIT = 'git commit -m "test: stronger"';
  const HOOK: Record<Gate, [string, string]> = {
    tdd: [TDD_SHIM, COMMIT],
    "gate-check": [shim("pre-commit-gate-check"), COMMIT],
    "spec-review": [shim("pre-pr-spec-review"), "gh pr create --title foo --body bar"],
  };
  const WRONG: Array<[string, (repo: string, other: Gate) => { content: string; isError: boolean }]> = [
    ["failed", () => ({ content: "Exit code 1", isError: true })],
    ["printed no line", () => ({ content: "done", isError: false })],
    ["lost its receipt", (repo, other) => {
      const line = receiptLine(repo, other);
      rmSync(/dpt-receipt: (\S+)/.exec(line)![1]!);
      return { content: line, isError: false };
    }],
  ];
  /** The hook runs while this gate's result is not in the transcript; it is written 300 ms later, or never. */
  const late = async (gate: Gate, repo: string, records: unknown[], result: unknown | null): Promise<Run> => {
    const transcript = writeTranscript([userSays("hello"), ...records]);
    const timer = result === null ? null : setTimeout(() => appendFileSync(transcript, `${JSON.stringify(result)}\n`), 300);
    try {
      return await runShim(repo, transcript, HOOK[gate][1], HOOK[gate][0]);
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  };

  for (const [gate, other] of [["tdd", "gate-check"], ["gate-check", "spec-review"], ["spec-review", "tdd"]] as Array<[Gate, Gate]>) {
    for (const [what, wrong] of WRONG) for (const retried of [true, false]) {
      const session = (here: string): { records: unknown[]; result: unknown } => {
        const first = call(`bun run ${DOOR} ${other} "${here}"`);
        const { content, isError } = wrong(here, other);
        const records = [...skillCall(other), first.record, answer(first.id, content, isError)];
        if (retried) {
          const again = call(`bun run ${DOOR} ${other} "${here}"`);
          records.push(again.record, answer(again.id, receiptLine(here, other)));
        }
        const own = call(`bun run ${DOOR} ${gate} "${here}"`);
        return { records: [...records, ...skillCall(gate), own.record], result: answer(own.id, receiptLine(here, gate)) };
      };
      const title = `${gate}, after a ${other} run that ${what}${retried ? " and its good retry" : ""}`;

      test(`${title}: the late result counts`, async () => {
        const { here } = scene("lines", false);
        const { records, result } = session(here);
        const r = await late(gate, here, records, result);
        expect({ exit: r.exitCode, stderr: r.stderr }, show(r)).toEqual({ exit: 0, stderr: "" });
      });

      test(`${title}: with no result it is refused as a transcript that has not caught up`, async () => {
        const { here } = scene("lines", false);
        const r = await late(gate, here, session(here).records, null);
        expect(r.exitCode, show(r)).toBe(2);
        expect(r.stderr, show(r)).toMatch(/has not (yet )?caught up/i);
      });
    }

    test(`${gate}: its own failed run is still named`, async () => {
      const { here } = scene("lines", false);
      receiptLine(here, gate);
      const own = call(`bun run ${DOOR} ${gate} "${here}"`);
      const r = await late(gate, here, [...skillCall(gate), own.record, answer(own.id, "Exit code 1", true)], null);
      expect(r.exitCode, show(r)).toBe(2);
      expect(r.stderr, show(r)).toContain("came back errored");
    });
  }
});

describe("AC-STE-981.5 — the three gates of one session, in every order", () => {
  const ORDERS: Gate[][] = [
    ["gate-check", "tdd", "spec-review"], ["gate-check", "spec-review", "tdd"],
    ["tdd", "gate-check", "spec-review"], ["tdd", "spec-review", "gate-check"],
    ["spec-review", "gate-check", "tdd"], ["spec-review", "tdd", "gate-check"],
  ];
  for (const order of ORDERS) {
    test(`${order.join(", ")}: every hook passes`, async () => {
      const { here } = scene("lines", false);
      const records: unknown[] = [userSays("hello")];
      for (const gate of order) {
        const c = call(`bun run ${DOOR} ${gate} "${here}"`);
        records.push(...skillCall(gate), c.record, answer(c.id, receiptLine(here, gate)));
      }
      const transcript = writeTranscript(records);
      for (const [name, command] of [
        ["pre-commit-gate-check", 'git commit -m "test: stronger"'],
        ["pre-commit-tdd-orchestrator", 'git commit -m "test: stronger"'],
        ["pre-pr-spec-review", "gh pr create --title foo --body bar"],
      ] as const) {
        const r = await runShim(here, transcript, command, shim(name));
        expect({ hook: name, exit: r.exitCode, stderr: r.stderr }, show(r)).toEqual({ hook: name, exit: 0, stderr: "" });
      }
    });
  }
});

// ------------------------------------------------------------- mentions

const MENTIONS: Array<[string, (here: string) => string]> = [
  ["echo", (h) => `echo bun run ${DOOR} tdd "${h}"`],
  ["grep", () => "grep -n 'gate_receipt.ts tdd' docs/notes.md"],
  ["a quoted text", (h) => `printf '%s\\n' 'bun run gate_receipt.ts outcome tdd ${h} fail'`],
];

describe("AC-STE-981.4 — a mention points to nothing", () => {
  for (const door of ["lines", "merge"] as const) for (const [name, command] of MENTIONS) {
    test(`${name}, ${door} → open`, async () => {
      const { here, after } = scene(door, false);
      const c = call(command(here));
      const records = [userSays("hello"), c.record, answer(c.id, "done"), ...after()];
      expectWant(await hook(here, writeTranscript(records)), "open", door);
    });
  }
});

// ------------------------------------------------------------- unchanged

describe("AC-STE-981.5 — unchanged answers", () => {
  const finished = (repo: string): unknown[] => {
    const c = call(`bun run ${DOOR} tdd "${repo}"`);
    return [...skillCall("tdd"), c.record, answer(c.id, receiptLine(repo))];
  };
  const redBefore = (repo: string): unknown => userSays(`dpt-red-before-proof: repo=${repo} ${TEST}`);
  const failedHere = (repo: string): unknown[] => {
    const c = call(`bun run ${DOOR} tdd "${repo}"`);
    return [c.record, answer(c.id, "Exit code 1", true)];
  };
  const CASES: Array<[string, Want, (here: string, there: string) => unknown[]]> = [
    ["a finished run here passes", "covered", (h) => finished(h)],
    ["a finished run here passes beside a call that errored", "covered", (h) => [...failedHere(h), ...finished(h)]],
    ["a valid red-before line passes with no run", "covered", (h) => [redBefore(h)]],
    ["a valid red-before line passes after a call that errored here", "covered", (h) => [...failedHere(h), redBefore(h)]],
    ["no trace of a run", "open", () => []],
    ["a finished run for the other checkout only", "open", (_h, t) => finished(t)],
  ];
  for (const door of ["lines", "merge"] as const) for (const [name, want, session] of CASES) {
    test(`${name}, ${door}`, async () => {
      const { here, there, after } = scene(door, false);
      const records = [userSays("hello"), ...session(here, there), ...after()];
      expectWant(await hook(here, writeTranscript(records)), want, door);
    });
  }
});

// ------------------------------------------------------------ the refusal

describe("AC-STE-981.6 — the refusal", () => {
  async function refused(result: Result, skill = false): Promise<{ r: Run; here: string }> {
    const { here, there, after } = scene("lines", result === "fail");
    const records = [userSays("hello"), ...tddRecords(row("here", result, "shut", "plain", skill), here, there), ...after()];
    const r = await hook(here, writeTranscript(records));
    expectWant(r, "shut", "lines");
    return { r, here };
  }

  const WHY: Array<[Result, RegExp]> = [
    ["errored", /errored|ended in an error/i],
    ["pending", /pending|no result|not finished|unfinished/i],
    ["no line", /no (dpt-)?receipt(:)? line/i],
    ["fail", /outcome[^\n]*fail|fail[^\n]*outcome/i],
  ];
  for (const [result, why] of WHY) {
    test(`${result}: says a /tdd run may have been for this checkout`, async () => {
      const { r } = await refused(result);
      expect(r.stderr, show(r)).toMatch(/\/tdd run may have been for this checkout/i);
    });
    test(`${result}: says why the run did not count`, async () => {
      const { r } = await refused(result);
      expect(r.stderr, show(r)).toMatch(why);
    });
    for (const skill of [false, true]) test(`${result}, ${skill ? "with" : "without"} a Skill call: names both ways on`, async () => {
      const { r, here } = await refused(result, skill);
      expect(r.stderr, show(r)).toMatch(/may have been for this checkout/);
      const root = here.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      expect(r.stderr, show(r)).toMatch(new RegExp(`checkout root (out: ${root}\\.|written out[^\\n]*\\(${root}\\))`));
      expect(r.stderr, show(r)).toContain("/dev-process-toolkit:tdd");
      expect(r.stderr, show(r)).toContain(`dpt-red-before-proof: repo=${here}`);
    });
  }
});

describe("AC-STE-981.6 — the reason, when a target is not placed", () => {
  const cases: Array<[string, (gone: string) => string, string]> = [
    ["a variable", () => '"$CHECKOUT"', "its target can't be read from the command"],
    ["a path that is gone", (gone) => `"${gone}"`, "its target no longer exists"],
  ];
  for (const [name, target, reason] of cases) {
    test(`${name}, with the receipt of the other checkout printed`, async () => {
      const { here, there, after } = scene("lines", false);
      const c = call(`bun run ${DOOR} tdd ${target(join(tempDir("gone"), "checkout"))}`);
      const r = await hook(here, writeTranscript([userSays("hello"), c.record, answer(c.id, receiptLine(there)), ...after()]));
      expectWant(r, "shut", "lines");
      expect(r.stderr, show(r)).toContain(reason);
    });
  }
});

describe("AC-STE-981.6 — the reason, when an outcome call says pass", () => {
  const said = async (commands: (here: string, there: string) => Array<[string, string]>): Promise<string> => {
    const { here, there, after } = scene("lines", true);
    const records = [userSays("hello")];
    for (const [command, result] of commands(here, there)) {
      const c = call(command);
      records.push(c.record as never, answer(c.id, result) as never);
    }
    const r = await hook(here, writeTranscript([...records, ...after()]));
    expectWant(r, "shut", "lines");
    return r.stderr;
  };
  const outcome = (repo: string, verdict: string): string => `bun run ${DOOR} outcome tdd "${repo}" ${verdict}`;

  test("a printed receipt that does not count is the reason, not the outcome's missing receipt line", async () => {
    const err = await said((here) => [[`bun run ${DOOR} tdd "${here}"`, receiptLine(here)], [outcome(here, "pass"), outcomeLine(here, "pass")]]);
    expect(err).toContain("its receipt does not vouch for this commit");
  });

  test("a passing outcome alone says that no receipt counts", async () => {
    const err = await said((here) => [[outcome(here, "pass"), "done"]]);
    expect(err).toContain("its outcome call says pass, but no receipt of the run counts");
  });

  test("a failing outcome of the other checkout is not given as the reason", async () => {
    const err = await said((here, there) => [[`${outcome(there, "fail")}; ${outcome(here, "pass")}`, "done"]]);
    expect(err).not.toContain("says fail");
  });
});

test("AC-STE-981.5 — a /tdd run there and a gate-check run here in one command leave the lines open", async () => {
  const { here, there, after } = scene("lines", false);
  const c = call(`bun run ${DOOR} tdd "${there}" && bun run ${DOOR} gate-check "${here}"`);
  const records = [userSays("hello"), c.record, answer(c.id, receiptLine(there) + receiptLine(here, "gate-check")), ...after()];
  expectWant(await hook(here, writeTranscript(records)), "open", "lines");
});

// ------------------------------------------------------- the command reader

describe("AC-STE-981.3, .4 — tddCallTargets", () => {
  const targets = (command: string): Array<string | null> =>
    ((frontDoor as any).tddCallTargets(command) as Array<{ target: string | null }>).map((c) => c.target);
  const tdd = (arg: string): string => `bun run ${DOOR} tdd ${arg}`.trim();

  const CASES: Array<[string, string, Array<string | null>]> = [
    ["a literal absolute path", tdd("/work/repo"), ["/work/repo"]],
    ["a quoted absolute path with a space", tdd('"/work/my repo"'), ["/work/my repo"]],
    ["an outcome call", `bun run ${DOOR} outcome tdd /work/repo fail`, ["/work/repo"]],
    ["a missing argument", tdd(""), [null]],
    ["a relative path", tdd("../repo"), [null]],
    ["a dot", tdd("."), [null]],
    ["a variable", tdd('"$CHECKOUT"'), [null]],
    ["a variable inside an absolute path", tdd('"/work/$NAME"'), [null]],
    ["a command substitution", tdd('"$(pwd)"'), [null]],
    ["a cd before a dot", `cd /work/repo || exit 1; ${tdd(".")}`, [null]],
    ["two calls, in order", `${tdd("/work/a")} && ${tdd("/work/b")}`, ["/work/a", "/work/b"]],
    ["a receipt call and an outcome call", `${tdd("/work/a")}; bun run ${DOOR} outcome tdd . pass`, ["/work/a", null]],
    ["a call behind a semicolon", `true; ${tdd("/work/a")}`, ["/work/a"]],
    ["a call behind &&", `true && ${tdd("/work/a")}`, ["/work/a"]],
    ["a call behind a pipe", `echo x | ${tdd("/work/a")}`, ["/work/a"]],
    ["a call inside a command substitution", `echo "$(${tdd("/work/a")})"`, ["/work/a"]],
    ["an echo", `echo ${tdd("/work/a")}`, []],
    ["a grep", "grep -n 'gate_receipt.ts tdd /work/a' notes.md", []],
    ["a quoted text", "printf '%s' 'bun run gate_receipt.ts outcome tdd /work/a fail'", []],
    ["another gate's call", `bun run ${DOOR} gate-check /work/a`, []],
    ["the door without .ts", "bun run /p/gate_receipt tdd /work/a", ["/work/a"]],
    ["the door in upper case", "bun run /p/GATE_RECEIPT.TS tdd /work/a", ["/work/a"]],
    ["the door as a glob", "bun run /p/gate_rec?ipt.* tdd /work/a", ["/work/a"]],
    ["a glob that names nothing", "cp * tdd", []],
    ["a glob for another file", "bun run /p/gate_report* tdd /work/a", []],
    ["arguments through xargs", `echo x | xargs bun run ${DOOR}`, [null]],
    ["the door with no arguments", `bun run ${DOOR}`, []],
    ["an option with a value before `run`", `bun --cwd /x run ${DOOR} tdd /work/a`, ["/work/a"]],
    ["an option with a value after `run`", `bun run --cwd /x ${DOOR} tdd /work/a`, ["/work/a"]],
    ["another runner", `npx bun run ${DOOR} tdd /work/a`, ["/work/a"]],
    ["the program from a variable", "$RUN tdd /work/a", ["/work/a"]],
    ["the text of an eval", `eval 'bun run ${DOOR} tdd /work/a'`, ["/work/a"]],
    ["more nested shells than the reader follows", Array.from({ length: 12 }).reduce<string>((c) => `bash -c ${JSON.stringify(c)}`, tdd("/work/a")), [null]],
    ["a gate name from a variable", `bun run ${DOOR} $GATE /work/a`, [null]],
    ["an outcome call with a gate name from a variable", `bun run ${DOOR} outcome "$GATE" /work/a pass`, [null]],
  ];
  for (const [name, command, want] of CASES) {
    test(name, () => {
      expect(targets(command)).toEqual(want);
    });
  }
});

// ----------------------------------------------------------------- the docs

describe("AC-STE-981.8 — docs/hooks-reference.md", () => {
  /** The paragraphs that name the lines, the merge door and a run that does not count. */
  const paragraph = (): string =>
    readFileSync(join(PLUGIN_ROOT, "docs", "hooks-reference.md"), "utf-8")
      .split("\n")
      .filter((p) => /\blines\b/i.test(p) && /merge door/i.test(p) && /does not count/i.test(p))
      .join("\n");

  const SAYS: Array<[string, RegExp[]]> = [
    ["a receipt or outcome that does not count keeps them shut", [/receipt/i, /outcome/i, /shut/i]],
    ["the cost: an unreadable target counts as this checkout", [/target[^.]*(can(no|')t|can not) be read[^.]*this checkout/i]],
    ["the limit: a script file, an alias or an eval of a variable is not seen", [/script file/i, /\beval\b/i, /\balias/i]],
  ];
  for (const [name, patterns] of SAYS) {
    test(name, () => {
      const text = paragraph();
      for (const p of patterns) expect(text).toMatch(p);
    });
  }
});
