// STE-951 (M_498ac7) — a refused gate receipt call is named for what really
// blocked it (dpt#194 item 4, and the `"$PWD"; …` wording from a bug report's
// review).
//
// Explanation only: the near miss never counts a call. Near-miss rows are pure
// calls of `gateReceiptNearMiss` with literal expected keys; the refusal rows
// drive the SHIPPED gate-check wrapper on a synthetic transcript, as the
// STE-937 suite does. Synthetic ids and paths only.

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FRONT_DOOR, PLUGIN_ROOT, forgetAnnouncements, mintedAnnouncements, writeGateReceipt, writeManagedClaudeMd } from "./_gate_receipt_fixture";
import { announcesGateReceipt, gateReceiptNearMiss } from "../adapters/_shared/src/gate_receipt";

setDefaultTimeout(120_000);

const SID = "s951-session";
const PAST = new Date(Date.now() - 3_600_000).toISOString();
const WRAPPER = join(PLUGIN_ROOT, "templates", "hooks", "process", "pre-commit-gate-check.sh");
const REL = "adapters/_shared/src/gate_receipt.ts";
const GATE = "gate-check";

// ---------------------------------------------------------------------------
// AC-STE-951.1 / .2 — the `cd` into a variable, in any `&&` segment
// ---------------------------------------------------------------------------

const LATER_CD = [
  `true && cd $VAR && bun run gate_receipt.ts ${GATE} .`,
  `echo a && cd $VAR && bun run ${REL} ${GATE} .`,
  `cd /abs && cd $VAR && bun run gate_receipt.ts ${GATE} .`,
];

describe("AC-STE-951.1 [regression dpt#194 item 4] a cd into a variable after an earlier && segment names the variable", () => {
  for (const command of LATER_CD) {
    test(command, () => {
      expect(gateReceiptNearMiss(command)).toBe("variable");
    });
  }
  test("the first-segment form keeps its answer", () => {
    expect(gateReceiptNearMiss(`cd $VAR && bun run gate_receipt.ts ${GATE} .`)).toBe("variable");
  });
});

describe("AC-STE-951.2 the cd read is the last one before the door", () => {
  // A later literal `cd` decides where the relative door is, as the shell does: the near miss then
  // names what blocks the call (here a `;`), not an earlier `cd`.
  test("cd /tmp && cd <plugin root> && relative door; echo x -> semicolon (the door is found through the last cd)", () => {
    expect(gateReceiptNearMiss(`cd /tmp && cd ${PLUGIN_ROOT} && bun run ${REL} ${GATE} .; echo x`)).toBe("semicolon");
  });
  test("cd $VAR && cd <plugin root> && relative door; echo x -> semicolon, not the earlier variable", () => {
    expect(gateReceiptNearMiss(`cd $VAR && cd ${PLUGIN_ROOT} && bun run ${REL} ${GATE} .; echo x`)).toBe("semicolon");
  });
  test("a later literal cd into a directory without the door names nothing", () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "ste951-empty-")));
    try {
      expect(gateReceiptNearMiss(`cd $VAR && cd ${dir} && bun run ${REL} ${GATE} .; echo x`)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// Review of STE-951 — a construct BEFORE the last `cd` still blocked the call, so it is still named
// (and AC-STE-951.7: a subshell keeps today's text).
// ---------------------------------------------------------------------------

describe("AC-STE-951.7 / review: a construct before the last cd is named, not a false cause", () => {
  const rows: Array<[string, string]> = [
    [`X=$(pwd) && cd ${PLUGIN_ROOT} && bun run ${FRONT_DOOR} ${GATE} /x`, "commandSubstitution"],
    [`cd $(git rev-parse --show-toplevel) && cd ${PLUGIN_ROOT} && bun run ${FRONT_DOOR} ${GATE} "$PWD"`, "commandSubstitution"],
    [`git status | head -1 && cd ${PLUGIN_ROOT} && bun run ${FRONT_DOOR} ${GATE} /x`, "pipe"],
    [`git status; true && cd ${PLUGIN_ROOT} && bun run ${FRONT_DOOR} ${GATE} /x`, "semicolon"],
    [`ls || true && cd ${PLUGIN_ROOT} && bun run ${FRONT_DOOR} ${GATE} /x`, "orOr"],
    [`sleep 1 & true && cd ${PLUGIN_ROOT} && bun run ${FRONT_DOOR} ${GATE} /x`, "background"],
    [`(cd $VAR) && cd ${PLUGIN_ROOT} && bun run ${FRONT_DOOR} ${GATE} "$PWD"`, "subshell"],
    [`export A=$B && cd ${PLUGIN_ROOT} && bun run ${FRONT_DOOR} ${GATE} /x`, "variable"],
  ];
  for (const [command, expected] of rows) {
    test(`${expected}: ${command.replaceAll(PLUGIN_ROOT, "<root>")}`, () => {
      expect(announcesGateReceipt(command)).toBe(false);
      expect(gateReceiptNearMiss(command)).toBe(expected);
    });
  }
});

describe("AC-STE-951.7 / review round 2: the first segment that blocks is named; harmless segments are read past", () => {
  const R = PLUGIN_ROOT;
  const rows: Array<[string, string]> = [
    [`cd /tmp && X=$(pwd) && cd ${R} && bun run ${FRONT_DOOR} ${GATE} /x`, "commandSubstitution"],
    [`true && git status | head -1 && cd ${R} && bun run ${FRONT_DOOR} ${GATE} /x`, "pipe"],
    [`git fetch && git status; true && cd ${R} && bun run ${FRONT_DOOR} ${GATE} /x`, "semicolon"],
    [`true && ls || true && cd ${R} && bun run ${FRONT_DOOR} ${GATE} /x`, "orOr"],
    [`true && (cd $VAR) && cd ${R} && bun run ${FRONT_DOOR} ${GATE} /x`, "subshell"],
    [`git status | head -1 && cd ${R} && bun run ${REL} ${GATE} .`, "pipe"],
    [`X=$(pwd) && git status | head -1 && cd ${R} && bun run ${REL} ${GATE} .`, "commandSubstitution"],
    [`git status | head -1 && cd ${R} && bun run ${REL} ${GATE} .; echo x`, "pipe"],
    [`echo "a && b" | cat && cd ${R} && bun run ${REL} ${GATE} .`, "pipe"],
    [`(true && false) && cd ${R} && bun run ${REL} ${GATE} .`, "subshell"],
    [`FOO=1 && cd ${R} && bun run ${REL} ${GATE} .`, "andAnd"],
    [`true && cd ${R} && FOO=1 bun run ${REL} ${GATE} .`, "leadingWord"],
    [`X=$(pwd) && cd ${R} && FOO=1 bun run ${REL} ${GATE} .`, "commandSubstitution"],
  ];
  for (const [command, expected] of rows) {
    test(`${expected}: ${command.replaceAll(PLUGIN_ROOT, "<root>")}`, () => {
      expect(announcesGateReceipt(command)).toBe(false);
      expect(gateReceiptNearMiss(command)).toBe(expected);
    });
  }
  // Review round 3: an earlier blocking segment is named before anything about the last `cd`'s folder.
  const beforeCd: Array<[string, string]> = [
    [`X=$(pwd) && cd /nope-ste951 && bun run ${FRONT_DOOR} ${GATE} /x`, "commandSubstitution"],
    [`X=$(pwd) && cd .. && bun run ${FRONT_DOOR} ${GATE} /x`, "commandSubstitution"],
    [`X=$(pwd) && cd \${CLAUDE_PLUGIN_ROOT} && bun run ${FRONT_DOOR} ${GATE} /x`, "commandSubstitution"],
    [`cd ${R} && bun run ${REL} ${GATE} .\n`, "newline"],
  ];
  for (const [command, expected] of beforeCd) {
    test(`${expected}: ${JSON.stringify(command.replaceAll(PLUGIN_ROOT, "<root>"))}`, () => {
      expect(announcesGateReceipt(command)).toBe(false);
      expect(gateReceiptNearMiss(command)).toBe(expected);
    });
  }
  const counted = [
    `true && cd ${R} && bun run ${REL} ${GATE} /x`,
    `git fetch > /dev/null && cd ${R} && bun run ${REL} ${GATE} /x`,
    `echo 'a && b' && cd ${R} && bun run ${REL} ${GATE} .`,
    `echo "$PWD" && cd ${R} && bun run ${FRONT_DOOR} ${GATE} /x`,
  ];
  for (const command of counted) {
    test(`counted, no near miss: ${command.replaceAll(PLUGIN_ROOT, "<root>")}`, () => {
      expect(announcesGateReceipt(command)).toBe(true);
      expect(gateReceiptNearMiss(command)).toBeNull();
    });
  }
});

describe("AC-STE-951.2: how the last cd before the door is found", () => {
  test("a cd after the door is not the door's cd", () => {
    expect(gateReceiptNearMiss(`cd ${PLUGIN_ROOT} && bun run ${REL} ${GATE} .; echo x && cd /tmp`)).toBe("semicolon");
  });
  test("an && inside single quotes splits nothing", () => {
    expect(gateReceiptNearMiss(`cd ${PLUGIN_ROOT} && echo '&& cd /tmp' && bun run ${REL} ${GATE} .; echo x`)).toBe("andAnd");
  });
  test("an && inside double quotes splits nothing", () => {
    expect(gateReceiptNearMiss(`cd ${PLUGIN_ROOT} && echo "&& cd /tmp" && bun run ${REL} ${GATE} .; echo x`)).toBe("andAnd");
  });
  test('an escaped quote opens no quote: the shell enters `/tmp"`, which holds no door', () => {
    expect(gateReceiptNearMiss(`cd ${PLUGIN_ROOT} && echo \\"&& cd /tmp\\" && bun run ${REL} ${GATE} .; echo x`)).toBeNull();
  });
  test("a later cd into the plugin-root variable is read against the plugin root: a wrong relative door names nothing", () => {
    expect(gateReceiptNearMiss(`true && cd \${CLAUDE_PLUGIN_ROOT} && bun run src/gate_receipt.ts ${GATE} .`)).toBeNull();
    expect(gateReceiptNearMiss(`true && cd \${CLAUDE_PLUGIN_ROOT} && bun run ${REL} ${GATE} .`)).toBe("variable");
  });
});

// ---------------------------------------------------------------------------
// AC-STE-951.3 / .4 — a whole $PWD target is read past in the bare form
// ---------------------------------------------------------------------------

describe("AC-STE-951.3 [regression] a whole $PWD target in the bare form: the blocking construct is named", () => {
  test('"$PWD"; echo done -> semicolon', () => {
    expect(gateReceiptNearMiss(`bun run "${FRONT_DOOR}" ${GATE} "$PWD"; echo done`)).toBe("semicolon");
  });
  test('"${PWD}"; echo done -> semicolon', () => {
    expect(gateReceiptNearMiss(`bun run "${FRONT_DOOR}" ${GATE} "\${PWD}"; echo done`)).toBe("semicolon");
  });
  test('"$PWD" && echo done -> andAnd', () => {
    expect(gateReceiptNearMiss(`bun run "${FRONT_DOOR}" ${GATE} "$PWD" && echo done`)).toBe("andAnd");
  });
  test("unquoted $PWD ; echo done -> semicolon", () => {
    expect(gateReceiptNearMiss(`bun run ${FRONT_DOOR} ${GATE} $PWD ; echo done`)).toBe("semicolon");
  });
});

describe("AC-STE-951.4 any other $ target is still the variable", () => {
  test('"$X"; echo done -> variable', () => {
    expect(gateReceiptNearMiss(`bun run "${FRONT_DOOR}" ${GATE} "$X"; echo done`)).toBe("variable");
  });
  test('"$PWD/sub"; echo done -> variable', () => {
    expect(gateReceiptNearMiss(`bun run "${FRONT_DOOR}" ${GATE} "$PWD/sub"; echo done`)).toBe("variable");
  });
});

// ---------------------------------------------------------------------------
// AC-STE-951.6 — no verdict changes
// ---------------------------------------------------------------------------

const VERDICTS: Array<[string, boolean]> = [
  ...LATER_CD.map((c) => [c, false] as [string, boolean]),
  [`cd $VAR && cd ${PLUGIN_ROOT} && bun run ${REL} ${GATE} .`, true],
  [`cd $VAR && cd ${PLUGIN_ROOT} && bun run ${REL} ${GATE} .; echo x`, false],
  [`cd /tmp && cd ${PLUGIN_ROOT} && bun run ${REL} ${GATE} .; echo x`, false],
  [`bun run "${FRONT_DOOR}" ${GATE} "$PWD"; echo done`, false],
  [`bun run "${FRONT_DOOR}" ${GATE} "$PWD" && echo done`, false],
  [`bun run ${FRONT_DOOR} ${GATE} $PWD ; echo done`, false],
  [`bun run "${FRONT_DOOR}" ${GATE} "$X"; echo done`, false],
  [`bun run "${FRONT_DOOR}" ${GATE} "$PWD"`, true],
  [`bun run "${FRONT_DOOR}" ${GATE} /x`, true],
];

describe("AC-STE-951.6 the receipt reader's verdict is unchanged for every command here", () => {
  for (const [command, counted] of VERDICTS) {
    test(`${counted ? "counted" : "not counted"}: ${command}`, () => {
      expect(announcesGateReceipt(command)).toBe(counted);
    });
  }
});

// ---------------------------------------------------------------------------
// AC-STE-951.5 — the refusal through the shipped wrapper
// ---------------------------------------------------------------------------

let scratch = "";
let B = "";
let bLine = "";
let seq = 0;

function git(cwd: string, ...args: string[]): void {
  const r = Bun.spawnSync(["git", "-C", cwd, ...args], { stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr.toString()}`);
}

beforeAll(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "ste951-")));
  B = join(scratch, "b");
  mkdirSync(B, { recursive: true });
  git(B, "init", "-q", "-b", "main");
  writeManagedClaudeMd(B);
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

async function refuse(command: string): Promise<{ exitCode: number; stderr: string }> {
  const records = [
    JSON.stringify({ type: "assistant", timestamp: PAST, message: { content: [{ type: "tool_use", id: "tu1", name: "Skill", input: { skill: "dev-process-toolkit:gate-check" } }] } }),
    JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu1", is_error: false }] } }),
    ...bashCall("b0", command, `ok\n${bLine}`),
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

const NON_PLAIN = "What made it non-plain:";
const reasonOf = (stderr: string): string => {
  const at = stderr.indexOf(NON_PLAIN);
  return at < 0 ? "" : stderr.slice(at + NON_PLAIN.length).split(". ")[0]!.trim();
};

describe("AC-STE-951.5 the unvouched refusal carries the real cause", () => {
  test("a later-segment cd into a variable: the refusal names a `$` variable", async () => {
    const r = await refuse(`true && cd $VAR && bun run gate_receipt.ts ${GATE} .`);
    expect(r.exitCode, r.stderr).toBe(2);
    expect(reasonOf(r.stderr), r.stderr).toBe("a `$` variable");
  });
  test('"$PWD"; echo done: the refusal names the `;`, not the variable', async () => {
    const r = await refuse(`bun run "${FRONT_DOOR}" ${GATE} "$PWD"; echo done`);
    expect(r.exitCode, r.stderr).toBe(2);
    expect(reasonOf(r.stderr), r.stderr).toBe("`;`");
  });
  test('"$PWD" && echo done: the refusal names the `&&`', async () => {
    const r = await refuse(`bun run "${FRONT_DOOR}" ${GATE} "$PWD" && echo done`);
    expect(r.exitCode, r.stderr).toBe(2);
    expect(reasonOf(r.stderr), r.stderr).toBe("`&&`");
  });
});
