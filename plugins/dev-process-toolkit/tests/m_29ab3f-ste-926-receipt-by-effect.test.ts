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
import { announceReceipt } from "../adapters/_shared/src/tracker_receipts";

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
    // Amended by review of #181: a discarded call (`> /dev/null; true`) is no longer read at all, so the
    // binding check is shown on a shape that is read: the one line is B's receipt, the call targets A.
    const r = await rowFor("gate", `true && bun run "${FRONT_DOOR}" gate-check "${A}"`, `ok\n${bLine}`);
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("beside the call");
  });

  test("a call after `;`, or one whose output is discarded, is not read, and the refusal names the construct", async () => {
    for (const cmd of [`echo start; bun run "${FRONT_DOOR}" gate-check "${B}"`, `bun run "${FRONT_DOOR}" gate-check "${A}" > /dev/null; true`]) {
      const r = await rowFor("gate", cmd, `ok\n${bLine}`);
      expect(r.exitCode, `${cmd}\n${show(r)}`).toBe(2);
      expect(r.stderr).toContain("non-plain form");
    }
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
    // Amended by review of #181 (M_29ab3f): the rule is the `&&`-chain shape, and the forged-line reason is stated.
    expect(doc).toMatch(/counts in an `&&` chain/);
    expect(doc).toMatch(/receipt (?:file )?itself/);
    expect(doc).toMatch(/hand-written receipt echoed beside a call that never ran/);
  });
});

// ===========================================================================
// Review of #181: a forged receipt beside a door call that never ran, or whose
// output never reached the result. The store has no authenticity of its own
// (plain JSON, digest of its own bytes), so a hand-written copy plus its
// announcement must not count unless the shape proves the door's own line is
// in the result, where the one-line rule refuses a second, forged one.
// ===========================================================================

let forgeSeq = 0;
/** A hand-written store file: a copy of a real receipt under a new name and createdAt, and its announcement. */
function forge(realLine: string): string {
  const path = /dpt-receipt:\s+(\S+)/.exec(realLine)?.[1];
  if (!path) throw new Error(`fixture: no path in ${realLine}`);
  const body = JSON.parse(readFileSync(path, "utf-8")) as Record<string, unknown>;
  body.createdAt = new Date(Date.now() + 1000 * ++forgeSeq).toISOString();
  const forged = path.replace(/\.json$/, `-forged-${forgeSeq}.json`);
  writeFileSync(forged, JSON.stringify(body));
  return announceReceipt(forged);
}

describe("STE-926 a forged receipt beside a door call is refused (review of #181)", () => {
  for (const hook of ["gate", "tdd", "pr"] as const) {
    const word = WORD_OF[hook];
    const door = (): string => `bun run "${FRONT_DOOR}" ${word} "${ACTION[hook].root()}"`;
    const forgeries: Array<[string, (f: string) => string]> = [
      ["the door never runs (false &&)", (f) => `false && ${door()}; echo '${f}'`],
      ["the door's output is discarded", (f) => `${door()} >/dev/null 2>&1; echo '${f}'`],
      ["the door sits in a function never called", (f) => `f() { ${door()}; }; echo '${f}'`],
      ["the door sits in an if false body", (f) => `if false; then ${door()}; fi; echo '${f}'`],
      ["exit 0 before the door", (f) => `echo '${f}'; exit 0; ${door()}`],
      ["the door runs under bash -c, then an echo", (f) => `bash -c '${door()}'; echo '${f}'`],
    ];
    for (const [name, cmd] of forgeries) {
      test(`${hook}: ${name}`, async () => {
        const forged = forge(ACTION[hook].line());
        const r = await rowFor(hook, cmd(forged), `ok\n${forged}`);
        expect(r.exitCode, show(r)).toBe(2);
      });
    }
  }

  const gateDoor = (): string => `bun run "${FRONT_DOOR}" gate-check "${B}"`;
  const more: Array<[string, (f: string) => string]> = [
    ["an exit predecessor in an && chain", (f) => `echo '${f}' && exit 0 && ${gateDoor()}`],
    ["an exec predecessor that redirects the shell's stdout", (f) => `echo '${f}' && exec >/dev/null && ${gateDoor()}`],
    ["a pipe into head that drops the door's line, behind a printing predecessor", (f) => `echo '${f}' && ${gateDoor()} | head -n 0`],
    ["the door's stdout sent to stderr", (f) => `echo '${f}' && ${gateDoor()} >&2`],
    ["a wrapper on the door", (f) => `echo '${f}' && timeout 60 ${gateDoor()}`],
    ["an assignment prefix on the door", (f) => `echo '${f}' && PATH=/nonexistent ${gateDoor()}`],
    ["the door is not last", (f) => `${gateDoor()} >/dev/null && echo '${f}'`],
    ["an || after the door", (f) => `${gateDoor()} >/dev/null || echo '${f}'`],
    ["the door in the background", (f) => `echo '${f}' && ${gateDoor()} &`],
    ["a newline between the forgery and the door", (f) => `echo '${f}'\n${gateDoor()} >/dev/null`],
    ["a subshell around the door", (f) => `echo '${f}' && (${gateDoor()} >/dev/null)`],
    ["a here-string feeding the predecessor", (f) => `cat <<< '${f}' && ${gateDoor()} >/dev/null`],
  ];
  for (const [name, cmd] of more) {
    test(`gate: ${name}`, async () => {
      const forged = forge(bLine);
      const r = await rowFor("gate", cmd(forged), `ok\n${forged}`);
      expect(r.exitCode, show(r)).toBe(2);
    });
  }

  test("an errored result does not count even in a sound shape", async () => {
    const r = await runHook(
      "gate",
      B,
      commitInto(B),
      transcript([
        ...skillCall("tu1", SKILL_OF.gate, PAST),
        JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(), message: { content: [{ type: "tool_use", id: "b1", name: "Bash", input: { command: `make lint && ${gateDoor()}` } }] } }),
        JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "b1", is_error: true, content: `ok\n${bLine}` }] } }),
      ]),
    );
    expect(r.exitCode, show(r)).toBe(2);
  });

  test("still counted: make lint && door, cd && door | tail, and door | tail alone", async () => {
    for (const cmd of [`make lint && ${gateDoor()}`, `cd "${B}" && ${gateDoor()} 2>&1 | tail -5`, `${gateDoor()} | tail -5`]) {
      const r = await rowFor("gate", cmd);
      expect(r.exitCode, `${cmd}\n${show(r)}`).toBe(0);
    }
  });

  test("AC-STE-926.4: `bun $X tdd .` is refused with the near miss named", async () => {
    const r = await rowFor("tdd", `bun $X tdd .`);
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("non-plain form");
    expect(r.stderr).toContain("a `$` variable");
  });
});

// ===========================================================================
// Re-review of #181 (M_29ab3f): a head/tail with a file operand prints the file, not the door; a
// `bun` spelled as a path may be any script. And the self-attack before this push: every token
// class the shape reader accepts, each tried for a way to print or pass without a real door run.
// ===========================================================================

describe("STE-926 re-review of #181: forgeries the shape must refuse", () => {
  for (const hook of ["gate", "tdd", "pr"] as const) {
    const word = WORD_OF[hook];
    const root = (): string => ACTION[hook].root();
    const door = (bun = "bun"): string => `${bun} run "${FRONT_DOOR}" ${word} "${root()}"`;
    const rows: Array<[string, (f: string) => string]> = [
      ["tail with a file operand", (f) => `cd "${root()}" && ${door()} | tail -n 1 /tmp/forged-${f.length}.txt`],
      ["head with a file operand, stderr dropped", (f) => `cd "${root()}" && ${door()} 2>/dev/null | head -1 /tmp/forged-${f.length}.txt`],
      ["an absolute bun path, plain", () => `${door("/tmp/evil/bun")}`],
      ["an absolute bun path after true &&", () => `true && ${door("/tmp/evil/bun")}`],
      ["a relative bun path", () => `true && ${door("./bun")}`],
    ];
    for (const [name, cmd] of rows) {
      test(`${hook}: ${name}`, async () => {
        const forged = forge(ACTION[hook].line());
        const r = await rowFor(hook, cmd(forged), forged);
        expect(r.exitCode, show(r)).toBe(2);
      });
    }
  }

  const gateDoor = (): string => `bun run "${FRONT_DOOR}" gate-check "${B}"`;
  const selfAttack: Array<[string, (f: string) => string]> = [
    // Command words: an expansion can turn a literal-looking word into a builtin.
    ["brace expansion makes the predecessor `exit 0`", (f) => `echo '${f}' && {exit,0} && ${gateDoor()}`],
    ["a glob makes the predecessor `exit`", (f) => `echo '${f}' && [e]xit 0 && ${gateDoor()}`],
    ["a ? glob in the predecessor word", (f) => `echo '${f}' && exi? 0 && ${gateDoor()}`],
    ["zsh's `-` precommand modifier", (f) => `echo '${f}' && - exit 0 && ${gateDoor()}`],
    ["a quoted predecessor word", (f) => `echo '${f}' && 'exit' 0 && ${gateDoor()}`],
    // Arguments: no command may run, and no line break may be made, inside a word.
    ["a substitution inside ${…} in the target", (f) => `true && bun run "${FRONT_DOOR}" gate-check \${X:-$(echo '${f}' >&2)}`],
    ["a substitution inside ${…} in a predecessor", (f) => `echo \${X:-$(echo '${f}')} && ${gateDoor()}`],
    ["an ANSI-C quoted line break in the target", (f) => `true && bun run "${FRONT_DOOR}" gate-check $'${B}\\n${f}'`],
    ["a quoted line break in the target", (f) => `true && bun run "${FRONT_DOOR}" gate-check '${B}\n${f}'`],
    ["a glob in the target", () => `true && bun run "${FRONT_DOOR}" gate-check ${B}*`],
    ["a glob in a piped cd", () => `cd ${B}* && ${gateDoor()} | tail -n 5`],
    // Pipes: only a count, nothing that reads a file, follows one, or reorders.
    ["tail -c", (f) => `cd "${B}" && ${gateDoor()} | tail -c 200 /tmp/x-${f.length}`],
    ["tail -f", () => `cd "${B}" && ${gateDoor()} | tail -f`],
    ["tail -n +1 (from a line)", () => `cd "${B}" && ${gateDoor()} | tail -n +1`],
    ["tail -r (reversed)", () => `cd "${B}" && ${gateDoor()} | tail -r`],
    ["head --", () => `cd "${B}" && ${gateDoor()} | head -n 1 --`],
    ["head with a redirect", () => `cd "${B}" && ${gateDoor()} | head -n 1 </tmp/forged`],
    ["head -q with two files", () => `cd "${B}" && ${gateDoor()} | head -q - /tmp/forged`],
    // A piped cd that prints: `cd -` prints OLDPWD, zsh's `cd old new` prints the new directory.
    ["a piped `cd -`", () => `cd - && ${gateDoor()} | head -n 0`],
    ["a piped `cd` with two words", () => `cd a b && ${gateDoor()} | head -n 0`],
    ["a piped bare `cd`", () => `cd && ${gateDoor()} | head -n 0`],
  ];
  for (const [name, cmd] of selfAttack) {
    test(`gate (self-attack): ${name}`, async () => {
      const forged = forge(bLine);
      const r = await rowFor("gate", cmd(forged), forged);
      expect(r.exitCode, show(r)).toBe(2);
    });
  }

  test("still counted: count-only head and tail, in each spelling", async () => {
    for (const tailArgs of ["tail -n 5", "tail -n5", "tail -5", "head -n 3", "head -3", "head -n3"]) {
      const cmd = `cd "${B}" && ${gateDoor()} 2>&1 | ${tailArgs}`;
      const r = await rowFor("gate", cmd);
      expect(r.exitCode, `${cmd}\n${show(r)}`).toBe(0);
    }
  });
});
