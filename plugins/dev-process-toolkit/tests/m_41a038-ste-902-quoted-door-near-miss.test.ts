// STE-902 (M_41a038) — a command that only quotes or mentions the receipt call
// is not explained as a run of it.
//
// The field shape: a gate-check refusal adds the STE-893 near-miss sentence
// ("ran the … front door in a non-plain form. What made it non-plain: …") when a
// Bash call only MENTIONED the front door: an echo argument, a heredoc body, a
// `#` comment. The refusal is right; the sentence is false. The fix reads the
// near miss through the shared `shellInvocations` reader, so `bun` counts only in
// command position, as specs/frs/archive/STE-893.md already says.
//
// Every expected verdict below is a literal NON_PLAIN_CONSTRUCTS key (or null),
// never computed through the helper under test. The end-to-end rows drive the
// SHIPPED pre-commit-gate-check.sh on a recorded PreToolUse payload over a
// synthetic transcript whose receipt line is minted by SPAWNING the front door.
//
// Synthetic ids and paths only.

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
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

// Spawned children (git, bash, bun) under full-suite load exceed bun's 5 s default.
setDefaultTimeout(120_000);

const SID = "s902-session";
const PAST = new Date(Date.now() - 3_600_000).toISOString();
const GATE_HOOK = join(PLUGIN_ROOT, "templates", "hooks", "process", "pre-commit-gate-check.sh");
const GATE_SKILL = "dev-process-toolkit:gate-check";

/** The door, spelled as an absolute path with no quoting. */
const D = FRONT_DOOR;
/** A literal absolute checkout path for the direct rows. */
const ABS = "/srv/example/demo";
/** The door's tail below the plugin root: "/adapters/_shared/src/gate_receipt.ts". */
const DOOR_TAIL = FRONT_DOOR.slice(PLUGIN_ROOT.length);

const GATE = gateSubject("gate-check");
const TDD = gateSubject("tdd");

const NOTHING_READ = /no command in this session was read as a run/;
const WHAT_MADE = "What made it non-plain";
const FRONT_DOOR_SENTENCE = "front door in a non-plain form";

// ------------------------------------------------------------- mention rows

/** AC-STE-902.1 — commands that only mention the call; each must give null. */
const MENTION_ROWS: Array<{ label: string; command: string }> = [
  { label: "echo, bare words, `.`", command: `echo bun run ${D} gate-check .` },
  { label: "echo, bare words, `\"$PWD\"`", command: `echo bun run ${D} gate-check "$PWD"` },
  { label: "grep -rn with the words as arguments", command: `grep -rn bun run ${D} gate-check .` },
  { label: "printf … | tee", command: `printf '%s\\n' bun run ${D} gate-check . | tee /tmp/x` },
  { label: "`#` comment", command: `true # bun run ${D} gate-check "$PWD"` },
  { label: "cat heredoc body", command: `cat > /tmp/n.md <<'X'\nbun run ${D} gate-check "$PWD"\nX` },
  {
    label: "git commit -F - heredoc body",
    command: `git commit -F - <<'X'\nfix: a thing\n\nrun bun run ${D} gate-check . first\nbun run ${D} gate-check .\nX`,
  },
  { label: "cd prefix, then echo with `\"$PWD\"`", command: `cd /srv && echo bun run ${D} gate-check "$PWD"` },
  // Fix round 1 (supervisor review): a substitution inside an unquoted `#` comment runs nothing.
  { label: "`#` comment quoting a backtick call after git status", command: `git status # was: \`bun run ${D} gate-check .\`` },
  { label: "`#` comment holding a backtick call", command: `true # \`bun run ${D} gate-check .\`` },
  { label: "`#` comment holding a double-quoted `$(…)`", command: `true # "$(bun run ${D} gate-check .)"` },
  { label: "`#` comment holding a bare `$(…)`", command: `true # $(bun run ${D} gate-check .)` },
  { label: "a `#` comment line with a backtick call, then git status", command: `# \`bun run ${D} gate-check .\`\ngit status` },
  { label: "git status, then a `#` comment line with `$(…)`", command: `git status\n# then: $(bun run ${D} gate-check .)` },
];

const catHeredocRow = MENTION_ROWS.find((r) => r.label === "cat heredoc body")!;
const echoPwdRow = MENTION_ROWS.find((r) => r.label === "echo, bare words, `\"$PWD\"`")!;

// --------------------------------------------------------------- fixture

let scratch = "";
let B = "";
let bLine = "";

function git(cwd: string, ...args: string[]): void {
  const r = Bun.spawnSync(["git", "-C", cwd, ...args], { stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${r.stderr.toString()}`);
}

beforeAll(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "ste902-")));
  B = join(scratch, "b");
  mkdirSync(B, { recursive: true });
  git(B, "init", "-q", "-b", "main");
  writeManagedClaudeMd(B);
  writeFileSync(join(B, "README.md"), "# b\n");
  git(B, "add", "README.md");
  forgetAnnouncements();
  writeGateReceipt(B, "gate-check", SID);
  const line = mintedAnnouncements().at(-1);
  if (!line) throw new Error("fixture: the front door announced nothing");
  bLine = line;
});

afterAll(() => {
  if (scratch) rmSync(scratch, { recursive: true, force: true });
});

function skillCall(id: string, skill: string, ts: string): string[] {
  return [
    JSON.stringify({
      type: "assistant",
      timestamp: ts,
      message: { content: [{ type: "tool_use", id, name: "Skill", input: { skill } }] },
    }),
    JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: false }] } }),
  ];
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

interface Run {
  exitCode: number;
  stderr: string;
}

async function gateRowFor(command: string): Promise<Run> {
  const tr = transcript([...skillCall("tu1", GATE_SKILL, PAST), ...bashCall("b1", command, `gate=green\n${bLine}`)]);
  const payload = {
    transcript_path: tr,
    cwd: B,
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command: `git -C ${B} commit -m x` },
    session_id: SID,
  };
  const proc = Bun.spawn(["/bin/bash", GATE_HOOK], {
    cwd: B,
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT },
    stdin: new Response(JSON.stringify(payload)).body,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  return { exitCode: await proc.exited, stderr };
}

const show = (r: Run): string => `exit=${r.exitCode}\n--- stderr ---\n${r.stderr}`;

// ===========================================================================
// AC-STE-902.1 — a mention is not a near miss.
// ===========================================================================

describe("AC-STE-902.1 — a command that only mentions the call is no near miss", () => {
  for (const row of MENTION_ROWS) {
    test(`${row.label} → null with no subject`, () => {
      expect(gateReceiptNearMiss(row.command)).toBeNull();
    });
    test(`${row.label} → null for the gate-check subject`, () => {
      expect(gateReceiptNearMiss(row.command, GATE)).toBeNull();
    });
  }

  test("GUARD: a real `$(…)` run before the `#` is still a near miss", () => {
    const cmd = `x=$(bun run ${D} gate-check .) # note`;
    expect([gateReceiptNearMiss(cmd), gateReceiptNearMiss(cmd, GATE)]).toEqual(["commandSubstitution", "commandSubstitution"]);
  });

  test("GUARD: a real run followed by a trailing `#` comment is still a near miss", () => {
    const cmd = `bun run "${D}" gate-check "$PWD" # note`;
    // Amended by AC-STE-926.1 (M_29ab3f), then by review of #181: a comment leaves the call unread, so it is a near miss again.
    // Amended by AC-STE-951.3 (M_498ac7): the whole `$PWD` target is accepted, so the comment is named, not the variable.
    expect([announcesGateReceipt(cmd), gateReceiptNearMiss(cmd), gateReceiptNearMiss(cmd, GATE)]).toEqual([false, "comment", "comment"]);
  });

  // The near miss stays; the construct is the first by position (`#` mid-word is a refused character).
  test("GUARD: a `#` inside a word or a quote opens no comment", () => {
    const rows = [
      `x=a#b$(bun run ${D} gate-check .)`,
      `echo "a # b" $(bun run ${D} gate-check .)`,
      `echo 'a # b' $(bun run ${D} gate-check .)`,
    ];
    expect(rows.map((c) => gateReceiptNearMiss(c, GATE))).toEqual(["comment", "commandSubstitution", "commandSubstitution"]);
  });

  test("GUARD (already null before the fix): the fully quoted `echo \"bun run D gate-check .\"` stays null", () => {
    const cmd = `echo "bun run ${D} gate-check ."`;
    expect([gateReceiptNearMiss(cmd), gateReceiptNearMiss(cmd, GATE)]).toEqual([null, null]);
  });
});

// ===========================================================================
// AC-STE-902.2 — end to end, the refusal carries only the generic sentence.
// ===========================================================================

describe("AC-STE-902.2 — the shipped hook adds no near-miss sentence for a mention", () => {
  for (const row of [catHeredocRow, echoPwdRow]) {
    test(`${row.label}: exit 2, nothing-read sentence, no near-miss sentence`, async () => {
      const r = await gateRowFor(row.command);
      expect(
        {
          exit: r.exitCode,
          nothingRead: NOTHING_READ.test(r.stderr),
          whatMade: r.stderr.includes(WHAT_MADE),
          frontDoorSentence: r.stderr.includes(FRONT_DOOR_SENTENCE),
        },
        show(r),
      ).toEqual({ exit: 2, nothingRead: true, whatMade: false, frontDoorSentence: false });
    });
  }
});

// ===========================================================================
// AC-STE-902.3 — every pinned real-run verdict is kept.
// ===========================================================================

describe("AC-STE-902.3 — real runs keep their construct", () => {
  const literal = `bun run "${D}" gate-check "${ABS}"`;
  const rows: Array<{ label: string; command: string; expected: string | null }> = [
    { label: "`\"$PWD\"`", command: `bun run "${D}" gate-check "$PWD"`, expected: "variable" },
    { label: "`; echo done`", command: `${literal}; echo done`, expected: "semicolon" },
    { label: "`| tail -1`", command: `${literal} | tail -1`, expected: "pipe" },
    { label: "`2>&1`", command: `${literal} 2>&1`, expected: "redirection" },
    { label: "`cd <abs> && … \"$PWD\"`", command: `cd ${realpathSync(tmpdir())} && bun run "${D}" gate-check "$PWD"`, expected: "variable" },
    { label: "`git status && <literal>`", command: `git status && ${literal}`, expected: "andAnd" },
    {
      label: "quoted `\"${CLAUDE_PLUGIN_ROOT}/…\"` + `\"$PWD\"`",
      command: `bun run "\${CLAUDE_PLUGIN_ROOT}${DOOR_TAIL}" gate-check "$PWD"`,
      expected: "variable",
    },
    {
      label: "quoted `\"$CLAUDE_PLUGIN_ROOT/…\"` + `\"$PWD\"`",
      command: `bun run "$CLAUDE_PLUGIN_ROOT${DOOR_TAIL}" gate-check "$PWD"`,
      expected: "variable",
    },
    {
      label: "bare `${CLAUDE_PLUGIN_ROOT}/…` + `\"$PWD\"`",
      command: `bun run \${CLAUDE_PLUGIN_ROOT}${DOOR_TAIL} gate-check "$PWD"`,
      expected: "variable",
    },
    {
      label: "bare `$CLAUDE_PLUGIN_ROOT/…` + `\"$PWD\"`",
      command: `bun run $CLAUDE_PLUGIN_ROOT${DOOR_TAIL} gate-check "$PWD"`,
      expected: "variable",
    },
    { label: "the plain literal call", command: literal, expected: null },
    {
      label: "quoted `${CLAUDE_PLUGIN_ROOT}` door with a literal root",
      command: `bun run "\${CLAUDE_PLUGIN_ROOT}${DOOR_TAIL}" gate-check "${ABS}"`,
      expected: null,
    },
  ];
  // Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss.
  // Amended by review of #181 (M_29ab3f): only a call last in an `&&` chain, unredirected but for `2>&1`, piped only into head/tail, counts.
  const REFUSED = new Set(["`; echo done`"]);
  for (const row of rows) {
    test(`${row.label} → ${row.expected}`, () => {
      const counted = !REFUSED.has(row.label);
      expect([announcesGateReceipt(row.command), gateReceiptNearMiss(row.command)]).toEqual(counted ? [true, null] : [false, row.expected]);
    });
  }
});

// ===========================================================================
// AC-STE-902.4 — a call that mentions AND runs the door is still explained.
// ===========================================================================

describe("AC-STE-902.4 — mention plus run is still a near miss", () => {
  const rows: Array<{ label: string; command: string; expected: string }> = [
    {
      label: "echo mention; real run with `\"$PWD\"`",
      command: `echo "bun run ${D} gate-check"; bun run "${D}" gate-check "$PWD"`,
      expected: "semicolon",
    },
    { label: "timeout wrapper", command: `timeout 600 bun run "${D}" gate-check ${ABS}`, expected: "leadingWord" },
    { label: "xargs wrapper", command: `echo ${ABS} | xargs bun run ${D} gate-check`, expected: "pipe" },
    // Amended by AC-STE-951.3 (M_498ac7): the whole `$PWD` target is accepted, so the wrapper word is named, not the variable.
    { label: "env wrapper", command: `env bun run ${D} gate-check "$PWD"`, expected: "leadingWord" },
  ];
  for (const row of rows) {
    test(`${row.label} → ${row.expected}`, () => {
      // Amended by AC-STE-926.1 (M_29ab3f), then by review of #181: a `;`, a wrapper or a pipe into the door leaves it unread again.
      expect([announcesGateReceipt(row.command), gateReceiptNearMiss(row.command)]).toEqual([false, row.expected]);
    });
  }
});

// ===========================================================================
// AC-STE-902.5 — subject scoping.
// ===========================================================================

describe("AC-STE-902.5 — the near miss stays scoped to the refusing gate", () => {
  const tddRun = `bun run "${D}" tdd "$PWD"`;
  test("a real tdd run: `variable` for tdd and for no subject, null for gate-check", () => {
    // Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss.
    expect([announcesGateReceipt(tddRun), gateReceiptNearMiss(tddRun, TDD), gateReceiptNearMiss(tddRun), gateReceiptNearMiss(tddRun, GATE)]).toEqual([
      true,
      null,
      null,
      null,
    ]);
  });

  const tddHeredoc = `cat > n.md <<'X'\nbun run ${D} tdd "$PWD"\nX`;
  test("a tdd heredoc mention → null with the tdd subject", () => {
    expect(gateReceiptNearMiss(tddHeredoc, TDD)).toBeNull();
  });
  test("a tdd heredoc mention → null with no subject", () => {
    expect(gateReceiptNearMiss(tddHeredoc)).toBeNull();
  });
  test("a tdd heredoc mention → null with the gate-check subject", () => {
    expect(gateReceiptNearMiss(tddHeredoc, GATE)).toBeNull();
  });
});

// ===========================================================================
// AC-STE-902.6 — the intended widenings, and the two former losses STE-910 now reads.
// ===========================================================================

describe("AC-STE-902.6 — widenings and the former losses", () => {
  const rows: Array<{ label: string; command: string; expected: string | null }> = [
    { label: "bash -c body", command: `bash -c "bun run ${D} gate-check ${ABS}"`, expected: "shellBody" },
    {
      label: "double-quoted command substitution",
      command: `echo "$(bun run ${D} gate-check ${ABS})"`,
      expected: "commandSubstitution",
    },
    { label: "backslash-newline continuation", command: `bun run ${D} \\\ngate-check "$PWD"`, expected: "backslash" },
    // AC-STE-910.11 — the two former accepted losses, read since STE-910.
    {
      label: "bash fed a heredoc (STE-910: read as a script)",
      command: `bash <<'X'\nbun run ${D} gate-check ${ABS}\nX`,
      expected: "redirection",
    },
    {
      label: "`$(…)` in an unquoted heredoc body (STE-910: read as a substitution)",
      command: `cat <<EOF\n$(bun run ${D} gate-check ${ABS})\nEOF`,
      expected: "redirection",
    },
    // AC-STE-910.11 guards — a backslashed or mid-word-quoted delimiter keeps the body data.
    {
      label: "STE-910 guard: `$(…)` in a heredoc whose delimiter is backslashed",
      command: `cat <<\\EOF\n$(bun run ${D} gate-check ${ABS})\nEOF`,
      expected: null,
    },
    {
      label: "STE-910 guard: `$(…)` in a heredoc whose delimiter is quoted mid-word",
      command: `cat <<E"O"F\n$(bun run ${D} gate-check ${ABS})\nEOF`,
      expected: null,
    },
  ];
  // Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss.
  // A `bash -c` body, a backslash-newline continuation and a heredoc fed to bash are runs the reader reads.
  // Amended by review of #181 (M_29ab3f): none of these shapes is read now (a `-c` body, a continuation, a heredoc).
  const READ_NOW = new Set<string>([]);
  for (const row of rows) {
    test(`${row.label} → ${row.expected}`, () => {
      expect(gateReceiptNearMiss(row.command)).toBe(READ_NOW.has(row.label) ? null : row.expected);
    });
  }
  test("announcesGateReceipt is true exactly for the rows read now", () => {
    expect(rows.map((r) => announcesGateReceipt(r.command))).toEqual(rows.map((r) => READ_NOW.has(r.label)));
  });
});

// ===========================================================================
// AC-STE-902.7 — one reader, failing open.
// ===========================================================================

describe("AC-STE-902.7 — the near miss reads through shellInvocations and fails open", () => {
  const src = readFileSync(join(PLUGIN_ROOT, "adapters", "_shared", "src", "gate_receipt.ts"), "utf-8");
  const start = src.indexOf("export function gateReceiptNearMiss(");
  const docStart = src.lastIndexOf("/**", start);
  const doc = start >= 0 && docStart >= 0 ? src.slice(docStart, start) : "";
  const nextTop = src.indexOf("\n}\n", start);
  const body = start >= 0 ? src.slice(start, nextTop < 0 ? undefined : nextTop) : "";

  test("gate_receipt.ts declares no `function nearMissWords`", () => {
    expect(/function nearMissWords\b/.test(src)).toBe(false);
  });

  test("the body of gateReceiptNearMiss calls `shellInvocations(`", () => {
    expect({ found: start >= 0, callsReader: body.includes("shellInvocations(") }).toEqual({
      found: true,
      callsReader: true,
    });
  });

  test("a reader throw returns null (explanation only, fail open)", () => {
    const spy = spyOn(shellModule, "shellInvocations").mockImplementation(() => {
      throw new Error("synthetic reader failure");
    });
    let verdict: string | null | undefined;
    let calls = 0;
    try {
      // Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss. A call inside `$(…)` is still not read.
      verdict = gateReceiptNearMiss(`x=$(bun run "${D}" gate-check "$PWD")`);
      calls = spy.mock.calls.length;
    } finally {
      spy.mockRestore();
    }
    expect({ verdict, readerCalled: calls > 0 }).toEqual({ verdict: null, readerCalled: true });
  });

  test("the docstring says it fails open, unlike the fail-closed verdict rule", () => {
    expect({ failOpen: /fail(?:s)?[- ]open/i.test(doc), failClosed: /fail(?:s)?[- ]closed/i.test(doc) }).toEqual({
      failOpen: true,
      failClosed: true,
    });
  });
});

// ===========================================================================
// AC-STE-902.8 — announce verdicts unchanged; the STE-893 suite unedited.
// ===========================================================================

describe("AC-STE-902.8 — announcesGateReceipt verdicts are unchanged", () => {
  test("non-plain shapes announce nothing, the literal forms do", () => {
    const literal = `bun run "${D}" gate-check "${ABS}"`;
    expect([
      announcesGateReceipt(`bun run "${D}" gate-check "$PWD"`),
      announcesGateReceipt(`${literal}; echo done`),
      announcesGateReceipt(`${literal} | tail -1`),
      announcesGateReceipt(`${literal} 2>&1`),
      announcesGateReceipt(`cd /tmp && bun run "${D}" gate-check "$PWD"`),
      announcesGateReceipt(`echo bun run ${D} gate-check .`),
      announcesGateReceipt(`cat > /tmp/n.md <<'X'\nbun run ${D} gate-check "$PWD"\nX`),
      announcesGateReceipt(literal),
      announcesGateReceipt(`cd ${PLUGIN_ROOT} && bun run "${D}" gate-check "${ABS}"`),
    ]).toEqual([true, false, true, true, true, false, false, true, true]); // Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss. Amended by review of #181 (M_29ab3f): not after `;`.
  });

});

// ===========================================================================
// AC-STE-902.9 — hooks-reference documents the mention rule on the STE-893 line.
// ===========================================================================

describe("AC-STE-902.9 — the STE-893 line in hooks-reference.md names heredocs and mentions", () => {
  const doc = readFileSync(join(PLUGIN_ROOT, "docs", "hooks-reference.md"), "utf-8");
  const start = doc.indexOf("### pre-commit-gate-check");
  const end = doc.indexOf("\n### ", start + 1);
  const section = start >= 0 ? doc.slice(start, end < 0 ? undefined : end) : "";
  const line = section.split("\n").find((l) => l.includes("A non-plain receipt call is named (STE-893)")) ?? "";

  test("the line exists, mentions heredocs and quoting or mentioning, and still meets the AC-STE-893.7 filter", () => {
    expect({
      found: line !== "",
      heredoc: /heredoc/i.test(line),
      quoteOrMention: /(quot|mention)/i.test(line),
      ste893Filter: /non-?plain/i.test(line) && /receipt/i.test(line) && /literal/i.test(line),
    }).toEqual({ found: true, heredoc: true, quoteOrMention: true, ste893Filter: true });
  });
});

// AC-STE-902.10 (full `bun test` from plugins/dev-process-toolkit, 0 failures, skips
// equal to the trunk baseline by name) is a suite-level gate, not a test here.

// ===========================================================================
// Fix round 2 — the `#` comment cut is linear, not quadratic
// ===========================================================================

describe("STE-902 fix round 2 — many comment lines stay fast", () => {
  test("5000 `true # cK` lines then a real run: the verdict is unchanged and the read stays under 500 ms", () => {
    const comments = Array.from({ length: 5000 }, (_, k) => `true # c${k}`).join("\n");
    const command = `${comments}\nbun run "${D}" gate-check "$PWD"`;
    const t0 = performance.now();
    const verdict = gateReceiptNearMiss(command);
    const ms = performance.now() - t0;
    expect({ verdict, fast: ms < 500 }).toEqual({ verdict: "comment", fast: true }); // Amended by AC-STE-926.1 (M_29ab3f), then by review of #181 (M_29ab3f): a comment or newline leaves the call unread again.
  });

  test("a heredoc opened before a comment still hides its body", () => {
    const command = `cat <<EOF # note\nbun run ${D} gate-check "$PWD"\nEOF`;
    expect(gateReceiptNearMiss(command)).toBeNull();
  });
});
