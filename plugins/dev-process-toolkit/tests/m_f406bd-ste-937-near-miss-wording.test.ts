// STE-937 (M_f406bd) — a gate-receipt near miss names the construct that matters.
//
// Explanation only, no verdict changes. Near-miss rows are pure calls of
// `gateReceiptNearMiss` with literal expected keys; the refusal rows drive the
// SHIPPED gate-check wrapper on a synthetic transcript whose receipt line is
// minted by SPAWNING the front door. Synthetic ids and paths only.
//
// AC-STE-937.6 (no verdict changes) is covered by the existing suites, which
// must pass unmodified: m_29ab3f-ste-926-receipt-by-effect,
// m_8a3c35-ste-893-nonplain-receipt-refusal, m_41a038-ste-902-quoted-door-near-miss,
// m_41a038-ste-903-cd-dir-near-miss, m_ef060c-ste-908-heredoc-comment-near-miss,
// m_ef060c-ste-909-cd-plugin-root-var-near-miss, m_ef060c-ste-910-heredoc-comment-grammar.
// The refusal rows below also pin the exit code (2) of the commands they change.

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FRONT_DOOR, PLUGIN_ROOT, forgetAnnouncements, mintedAnnouncements, writeGateReceipt, writeManagedClaudeMd } from "./_gate_receipt_fixture";
import { gateReceiptNearMiss } from "../adapters/_shared/src/gate_receipt";

setDefaultTimeout(120_000);

const SID = "s937-session";
const PAST = new Date(Date.now() - 3_600_000).toISOString();
const WRAPPER = join(PLUGIN_ROOT, "templates", "hooks", "process", "pre-commit-gate-check.sh");
const REL = "adapters/_shared/src/gate_receipt.ts";
const GATE = "gate-check";

describe("AC-STE-937.1 a semicolon after an accepted $PWD target is named as the semicolon", () => {
  test('"$PWD"; echo done -> semicolon', () => {
    expect(gateReceiptNearMiss(`cd ${PLUGIN_ROOT} && bun run ${REL} ${GATE} "$PWD"; echo done`)).toBe("semicolon");
  });
  test("${PWD}; echo done -> semicolon", () => {
    expect(gateReceiptNearMiss(`cd ${PLUGIN_ROOT} && bun run ${REL} ${GATE} "\${PWD}"; echo done`)).toBe("semicolon");
  });
  test('"$PWD" | cat -> pipe', () => {
    expect(gateReceiptNearMiss(`cd ${PLUGIN_ROOT} && bun run ${REL} ${GATE} "$PWD" | cat`)).toBe("pipe");
  });
});

describe("AC-STE-937.2 only a whole $PWD / ${PWD} target word is read past", () => {
  // The near miss only speaks once a later construct refuses the call, and then it must still
  // name the variable, not the `;`.
  test('"$HOME" target with a trailing construct -> variable', () => {
    expect(gateReceiptNearMiss(`cd ${PLUGIN_ROOT} && bun run ${REL} ${GATE} "$HOME"; echo done`)).toBe("variable");
  });
  test('"$PWD/x" target with a trailing construct -> variable', () => {
    expect(gateReceiptNearMiss(`cd ${PLUGIN_ROOT} && bun run ${REL} ${GATE} "$PWD/x"; echo done`)).toBe("variable");
  });
});

describe("AC-STE-937.3 a cd into a variable names the variable", () => {
  for (const spelling of ["$ROOT", '"$ROOT"', "${ROOT}"]) {
    test(`cd ${spelling} && relative door -> variable`, () => {
      expect(gateReceiptNearMiss(`cd ${spelling} && bun run ${REL} ${GATE} .`)).toBe("variable");
    });
  }
  test("a relative module not named gate_receipt.ts -> null", () => {
    expect(gateReceiptNearMiss(`cd $ROOT && bun run adapters/_shared/src/other.ts ${GATE} .`)).toBeNull();
  });
  test("another gate as subject -> null", () => {
    expect(gateReceiptNearMiss(`cd $ROOT && bun run ${REL} ${GATE} .`, "dev-process-toolkit:tdd")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// AC-STE-937.4 / .5 — the refusal text
// ---------------------------------------------------------------------------

let scratch = "";
let A = "";
let B = "";
let bLine = "";
let seq = 0;

function git(cwd: string, ...args: string[]): void {
  const r = Bun.spawnSync(["git", "-C", cwd, ...args], { stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr.toString()}`);
}

function managedRepo(label: string): string {
  const dir = join(scratch, label);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  writeManagedClaudeMd(dir);
  return dir;
}

beforeAll(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "ste937-")));
  A = managedRepo("a");
  B = managedRepo("b");
  writeFileSync(join(B, "README.md"), "# b\n");
  git(B, "add", "README.md");
  forgetAnnouncements();
  writeGateReceipt(B, GATE, SID);
  const line = mintedAnnouncements().at(-1);
  if (!line) throw new Error("fixture: the front door announced nothing");
  bLine = line;
});

afterAll(() => {
  if (scratch) rmSync(scratch, { recursive: true, force: true });
});

function bashCall(id: string, command: string, content: string): string[] {
  return [
    JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(), message: { content: [{ type: "tool_use", id, name: "Bash", input: { command } }] } }),
    JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: false, content }] } }),
  ];
}

async function refuse(commands: readonly string[]): Promise<{ exitCode: number; stderr: string }> {
  const records = [
    JSON.stringify({ type: "assistant", timestamp: PAST, message: { content: [{ type: "tool_use", id: "tu1", name: "Skill", input: { skill: "dev-process-toolkit:gate-check" } }] } }),
    JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu1", is_error: false }] } }),
    ...commands.flatMap((c, n) => bashCall(`b${n}`, c, `ok\n${bLine}`)),
  ];
  const tr = join(scratch, `t-${seq++}.jsonl`);
  writeFileSync(tr, records.join("\n") + "\n");
  const payload = { transcript_path: tr, cwd: B, hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: `git -C ${B} commit -m x` }, session_id: SID };
  const proc = Bun.spawn(["/bin/bash", WRAPPER], {
    cwd: B,
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT },
    stdin: new Response(JSON.stringify(payload)).body,
    stdout: "pipe",
    stderr: "pipe",
  });
  const stderr = await new Response(proc.stderr).text();
  await new Response(proc.stdout).text();
  return { exitCode: await proc.exited, stderr };
}

describe("AC-STE-937.4 a `$` variable checkout target gets its own cause", () => {
  test("singular: names a `$` variable, says a literal path is read, not 'printed beside the call'", async () => {
    const r = await refuse([`true && bun run "${FRONT_DOOR}" ${GATE} "$ROOT"`]);
    expect(r.exitCode, r.stderr).toBe(2);
    expect(r.stderr).toContain("a `$` variable");
    expect(r.stderr).toMatch(/literal checkout path,? is always read/);
    expect(r.stderr).not.toContain("printed beside the call");
  });

  test("plural: two such announcements are counted and told the same way", async () => {
    const r = await refuse([`true && bun run "${FRONT_DOOR}" ${GATE} "$ROOT"`, `true && bun run "${FRONT_DOOR}" ${GATE} "\${ROOT}"`]);
    expect(r.exitCode, r.stderr).toBe(2);
    expect(r.stderr).toContain("a `$` variable");
    expect(r.stderr).toMatch(/\b2 receipts\b/);
    expect(r.stderr).not.toContain("printed beside the call");
  });
});

// AC-STE-940.10 (dpt#194 item 3): a command substitution is as unreadable as a `$` variable, and the
// refusal, the predicate and its comment all speak of every front-door call, not "the only" one.
describe("AC-STE-940.10 a command substitution is an unread target, and every call is checked", () => {
  // Re-derived (dpt#194 item 3 was read from the code): a command whose front-door target is a
  // backtick or `$(…)` substitution is never read as a run — it is refused earlier as non-plain — so it
  // never reaches the announcement-drop causes, and was never told "printed beside the call".
  for (const target of ['"\`pwd\`"', "\`pwd\`", '"$(pwd)"']) {
    test(`a ${target} target is refused as non-plain, never as 'printed beside the call'`, async () => {
      const r = await refuse([`true && bun run "${FRONT_DOOR}" ${GATE} ${target}`]);
      expect(r.exitCode, r.stderr).toBe(2);
      expect(r.stderr).toContain("non-plain");
      expect(r.stderr).not.toContain("printed beside the call");
    });
  }

  // Review r2 of dpt#207, finding 2: the words read under `substitutions: false` are the same for a
  // live substitution and a single-quoted literal of one, and the live one is refused earlier as
  // non-plain, so a single-quoted literal is the input that reaches the backtick term. It must get the
  // variable-target cause (reverting the term sends it to "printed beside the call"), and that cause
  // must name what it is: a single-quoted word, not a substitution whose value went unread.
  for (const target of ["'`pwd`'", "'$HOME'"]) {
    test(`a single-quoted ${target} target gets the variable-target cause, worded for a literal`, async () => {
      const r = await refuse([`true && bun run "${FRONT_DOOR}" ${GATE} ${target}`]);
      expect(r.exitCode, r.stderr).toBe(2);
      expect(r.stderr).not.toContain("printed beside the call");
      expect(r.stderr).toContain("every front-door call");
      expect(r.stderr).toContain("single-quoted");
    });
  }

  test("the refusal says every front-door call, not the only one", async () => {
    const r = await refuse([`true && bun run "${FRONT_DOOR}" ${GATE} "$ROOT"`]);
    expect(r.stderr).toContain("every front-door call");
    expect(r.stderr).not.toContain("the only front-door call");
  });

  test("the predicate's comment says every call, as its code checks", () => {
    const src = readFileSync(join(PLUGIN_ROOT, "adapters", "_shared", "src", "gate_receipt.ts"), "utf-8");
    const i = src.indexOf("function targetsOnlyVariable");
    expect(i).toBeGreaterThan(-1);
    const doc = src.slice(src.lastIndexOf("/**", i), i);
    expect(doc).toMatch(/every front-door call|calls all/);
    expect(doc).toMatch(/substitution/);
  });
});

describe("AC-STE-937.5 a literal path that is not the checkout keeps the existing cause", () => {
  test("literal other checkout -> printed beside the call", async () => {
    const r = await refuse([`true && bun run "${FRONT_DOOR}" ${GATE} "${A}"`]);
    expect(r.exitCode, r.stderr).toBe(2);
    expect(r.stderr).toContain("printed beside the call");
    expect(r.stderr).not.toContain("a `$` variable");
  });
});
