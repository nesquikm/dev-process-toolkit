// STE-926 (M_29ab3f) — a gate receipt counts by the receipt it wrote, whatever
// the command around it.
//
// Field shape (dpt#165, latest comment): the TDD commit hook refused a commit
// whose receipt call was chained (`<cmd> && bun run …gate_receipt.ts …`) or run
// as `cd … && … "$PWD"`, although the receipt for the checkout was written. The
// receipt call is now read wherever it sits in the command; the evidence is the
// receipt file itself (in the graded checkout's store, intact, naming it). A
// receipt naming another checkout is refused by name.
//
// Every leg drives a SHIPPED `.sh` wrapper on a PreToolUse payload over a
// synthetic transcript; every receipt is minted by SPAWNING the front door.

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FRONT_DOOR, PLUGIN_ROOT, forgetAnnouncements, mintedAnnouncements, writeGateReceipt, writeManagedClaudeMd } from "./_gate_receipt_fixture";
import { announcesGateReceipt } from "../adapters/_shared/src/gate_receipt";

setDefaultTimeout(120_000);

const SID = "s926-session";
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

let scratch = "";
let A = "";
let B = "";
let TDD = "";
let PR = "";
let C = "";
let aLine = "";
let bLine = "";
let tddLine = "";
let prLine = "";
let cLine = "";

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
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "ste926-")));
  A = managedRepo("a");
  B = managedRepo("b");
  C = managedRepo("c");
  TDD = managedRepo("tdd");
  PR = managedRepo("pr");
  stage(B, { "README.md": "# b\n" });
  for (const root of [B, TDD, PR]) mkdirSync(join(root, "sub"), { recursive: true });
  stage(C, { "README.md": "# c\n" });
  stage(TDD, {
    "package.json": '{"name":"fixture","version":"0.0.0","private":true}\n',
    "specs/frs/STE-1.md": "---\ntitle: STE-1\nstatus: active\n---\n\n# STE-1\n",
    "src/x.ts": "export const x = 1;\n",
    "src/x.test.ts": "// test\n",
  });
  aLine = mint(A, "gate-check");
  bLine = mint(B, "gate-check");
  cLine = mint(C, "gate-check");
  tddLine = mint(TDD, "tdd");
  prLine = mint(PR, "spec-review");
});

afterAll(() => {
  if (scratch) rmSync(scratch, { recursive: true, force: true });
});

function skillCall(id: string, skill: string, ts: string): string[] {
  return [
    JSON.stringify({ type: "assistant", timestamp: ts, message: { content: [{ type: "tool_use", id, name: "Skill", input: { skill } }] } }),
    JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: false }] } }),
  ];
}

function bashCall(id: string, command: string, content: string, cwd?: string): string[] {
  return [
    JSON.stringify({
      type: "assistant",
      timestamp: new Date().toISOString(),
      ...(cwd === undefined ? {} : { cwd }),
      message: { content: [{ type: "tool_use", id, name: "Bash", input: { command } }] },
    }),
    JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: false, content }] } }),
  ];
}

let seq = 0;
function transcript(records: readonly string[]): string {
  const file = join(scratch, `t-${seq++}.jsonl`);
  writeFileSync(file, records.join("\n") + "\n");
  return file;
}

interface Run {
  exitCode: number;
  stderr: string;
}

async function runHook(hook: Hook, cwd: string, command: string, tr: string): Promise<Run> {
  const payload = { transcript_path: tr, cwd, hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, session_id: SID };
  const proc = Bun.spawn(["/bin/bash", WRAPPER[hook]], {
    cwd,
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT },
    stdin: new Response(JSON.stringify(payload)).body,
    stdout: "pipe",
    stderr: "pipe",
  });
  const stderr = await new Response(proc.stderr).text();
  await new Response(proc.stdout).text();
  return { exitCode: await proc.exited, stderr };
}

const show = (r: Run): string => `exit=${r.exitCode}\n--- stderr ---\n${r.stderr}`;
const commitInto = (root: string): string => `git -C ${root} commit -m x`;
const PR_CREATE = "gh pr create --title foo --body bar";

/** The hook's action and checkout for each subject. */
const ACTION: Record<Hook, { root: () => string; line: () => string; action: () => string }> = {
  gate: { root: () => B, line: () => bLine, action: () => commitInto(B) },
  tdd: { root: () => TDD, line: () => tddLine, action: () => commitInto(TDD) },
  pr: { root: () => PR, line: () => prLine, action: () => PR_CREATE },
};

async function rowFor(hook: Hook, command: string, content?: string, cwd?: string): Promise<Run> {
  const a = ACTION[hook];
  return runHook(
    hook,
    a.root(),
    a.action(),
    transcript([...skillCall("tu1", SKILL_OF[hook], PAST), ...bashCall("b1", command, content ?? `ok\n${a.line()}`, cwd)]),
  );
}

describe("STE-926 a chained or relocated receipt call counts by its receipt", () => {
  test("a chained receipt call counts", async () => {
    const r = await rowFor("gate", `true && bun run "${FRONT_DOOR}" gate-check "${B}"`);
    expect(r.exitCode, show(r)).toBe(0);
  });

  for (const hook of ["gate", "tdd", "pr"] as const) {
    const word = WORD_OF[hook];
    const forms: Array<[string, () => string]> = [
      ["after &&", () => `make lint && bun run "${FRONT_DOOR}" ${word} "${ACTION[hook].root()}"`],
      ["after ;", () => `echo start; bun run "${FRONT_DOOR}" ${word} "${ACTION[hook].root()}"`],
      ["piped", () => `bun run "${FRONT_DOOR}" ${word} "${ACTION[hook].root()}" | tail -5`],
      ["cd into the checkout, $PWD target", () => `cd "${ACTION[hook].root()}/sub" && bun run "${FRONT_DOOR}" ${word} "$PWD"`],
      ["cd into the checkout, . target", () => `cd "${ACTION[hook].root()}" && bun run "${FRONT_DOOR}" ${word} .`],
      ["plugin-root variable", () => `bun run "\${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/gate_receipt.ts" ${word} .`],
    ];
    for (const [name, form] of forms) {
      test(`${hook}: ${name} counts when its receipt names the checkout`, async () => {
        const r = await rowFor(hook, form());
        expect(r.exitCode, show(r)).toBe(0);
      });
    }
  }

  for (const hook of ["gate", "tdd", "pr"] as const) {
    test(`${hook}: a piped "$PWD" call counts where the transcript records it ran in the checkout`, async () => {
      const root = ACTION[hook].root();
      const r = await rowFor(hook, `bun run "${FRONT_DOOR}" ${WORD_OF[hook]} "$PWD" 2>&1 | tail -3`, undefined, root);
      expect(r.exitCode, show(r)).toBe(0);
    });
  }

  test("a piped \"$PWD\" call with no recorded directory binds nothing and is refused by name", async () => {
    const r = await rowFor("gate", `bun run "${FRONT_DOOR}" gate-check "$PWD" 2>&1 | tail -3`);
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("beside the call");
  });

  test("a receipt naming another checkout is refused, and the refusal names both", async () => {
    const r = await rowFor("gate", `true && bun run "${FRONT_DOOR}" gate-check "${A}"`, `ok\n${aLine}`);
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain(A);
    expect(r.stderr).toContain(B);
  });
});

describe("STE-926 what is still refused", () => {
  test("a line printed beside a call that targets another checkout is refused, and the refusal says so", async () => {
    // The call's own output goes to /dev/null; the one line in the result is B's receipt, printed by something else.
    const r = await rowFor("gate", `bun run "${FRONT_DOOR}" gate-check "${A}" > /dev/null; true`, `ok\n${bLine}`);
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("beside the call");
  });

  test("a line printed beside a call whose target cannot be named is refused", async () => {
    const r = await rowFor("gate", `bun run "${FRONT_DOOR}" gate-check "$X" > /dev/null; true`, `ok\n${bLine}`);
    expect(r.exitCode, show(r)).toBe(2);
  });

  test("an echo of an announcement line runs no front door", async () => {
    const r = await rowFor("gate", `echo '${bLine}'`);
    expect(r.exitCode, show(r)).toBe(2);
  });

  test("a call inside a command substitution is not read as a run", async () => {
    const r = await rowFor("gate", `x=$(bun run "${FRONT_DOOR}" gate-check "${B}"); echo "$x"`);
    expect(r.exitCode, show(r)).toBe(2);
  });

  test("a module word built by another expansion is not read as a run", async () => {
    const r = await rowFor("gate", `D="${FRONT_DOOR}"; bun run $D gate-check "${B}"`);
    expect(r.exitCode, show(r)).toBe(2);
  });

  test("a bun word built by an expansion is not read as a run", async () => {
    const r = await rowFor("gate", `B=bun; $B run "${FRONT_DOOR}" gate-check "${B}"`);
    expect(r.exitCode, show(r)).toBe(2);
  });

  test("a receipt rewritten after its announcement does not count, chained or not", async () => {
    const path = /dpt-receipt:\s+(\S+)/.exec(cLine)?.[1] ?? /(\/\S+\.json)/.exec(cLine)?.[1];
    expect(path, cLine).toBeDefined();
    appendFileSync(path!, " ");
    const r = await runHook(
      "gate",
      C,
      commitInto(C),
      transcript([...skillCall("tu1", SKILL_OF.gate, PAST), ...bashCall("b1", `true && bun run "${FRONT_DOOR}" gate-check "${C}"`, `ok\n${cLine}`)]),
    );
    expect(r.exitCode, show(r)).toBe(2);
  });
});

describe("STE-926 an outcome in the same command", () => {
  test("a receipt call chained with the outcome verb is not read as a receipt run", () => {
    expect(announcesGateReceipt(`bun run "${FRONT_DOOR}" gate-check . && bun run "${FRONT_DOOR}" outcome gate-check . fail`)).toBe(false);
    expect(announcesGateReceipt(`bun run "${FRONT_DOOR}" outcome gate-check . pass; bun run "${FRONT_DOOR}" gate-check .`)).toBe(false);
  });
});

describe("STE-926 the reader itself", () => {
  test("announcesGateReceipt reads the call at any position, and refuses the unreadable shapes", () => {
    const yes = [
      `true && bun run "${FRONT_DOOR}" tdd .`,
      `cd /tmp && bun run "${FRONT_DOOR}" tdd "$PWD"`,
      `bun run "${FRONT_DOOR}" tdd . 2>&1 | tail -3`.replace("tdd .", "tdd \"$PWD\""),
      `bun run "${FRONT_DOOR}" tdd . 2>&1 | tail -3`,
      `bun run "\${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/gate_receipt.ts" tdd .`,
      `bun "${FRONT_DOOR}" gate-check .`,
    ];
    const no = [
      `echo bun run "${FRONT_DOOR}" tdd .`,
      `x=$(bun run "${FRONT_DOOR}" tdd .)`,
      `bun run $D tdd .`,
      `$B run "${FRONT_DOOR}" tdd .`,
      `bun run "${FRONT_DOOR}" outcome tdd . pass`,
      `bun run "${FRONT_DOOR}" nonsense .`,
      `cat "${FRONT_DOOR}"`,
    ];
    expect(yes.filter((c) => !announcesGateReceipt(c))).toEqual([]);
    expect(no.filter((c) => announcesGateReceipt(c))).toEqual([]);
  });

  test("docs/hooks-reference.md states the effect rule", () => {
    const doc = readFileSync(join(PLUGIN_ROOT, "docs", "hooks-reference.md"), "utf-8");
    expect(doc).toMatch(/at any position/);
    expect(doc).toMatch(/receipt (?:file )?itself/);
  });
});
