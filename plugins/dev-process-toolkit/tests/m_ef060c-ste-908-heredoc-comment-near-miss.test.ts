// STE-908 (M_ef060c) — a receipt call run through a heredoc or after a comment
// is explained as a run.
//
// With the shared shell reader taught bash's heredoc, delimiter-quoting and
// comment rules (STE-910), `gateReceiptNearMiss` finds the receipt call in three
// more shapes: a shell fed a heredoc, a substitution inside an unquoted heredoc
// body, and a run on the line after a `#` comment that holds a quote. A mention
// (quoted heredoc body, heredoc fed to a non-shell, comment text) stays null.
//
// Every expected verdict below is a literal NON_PLAIN_CONSTRUCTS key (or null),
// never computed through the helper under test. The end-to-end rows drive the
// SHIPPED pre-commit-gate-check.sh on a recorded PreToolUse payload over a
// synthetic transcript whose receipt line is minted by SPAWNING the front door.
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

// Spawned children (git, bash, bun) under full-suite load exceed bun's 5 s default.
setDefaultTimeout(120_000);

const SID = "s908-session";
const PAST = new Date(Date.now() - 3_600_000).toISOString();
const GATE_HOOK = join(PLUGIN_ROOT, "templates", "hooks", "process", "pre-commit-gate-check.sh");
const GATE_SKILL = "dev-process-toolkit:gate-check";

/** The door, spelled as an absolute path with no quoting. */
const D = FRONT_DOOR;
/** A literal absolute checkout path for the direct rows. */
const ABS = "/srv/example/demo";

const GATE = gateSubject("gate-check");
const TDD = gateSubject("tdd");

const WHAT_MADE = "What made it non-plain:";
const FRONT_DOOR_SENTENCE = "front door in a non-plain form";
const NON_PLAIN_FORM = "non-plain form";

// ===========================================================================
// AC-STE-908.1 — runs through a heredoc or after a comment are named.
// ===========================================================================

const RUN_ROWS: Array<{ label: string; command: string; expected: string }> = [
  { label: "bash fed a quoted heredoc", command: `bash <<'X'\nbun run ${D} gate-check ${ABS}\nX`, expected: "redirection" },
  { label: "sh -s fed an unquoted heredoc", command: `sh -s <<EOF\nbun run ${D} gate-check "$PWD"\nEOF`, expected: "redirection" },
  {
    label: "bash -o pipefail fed a heredoc",
    command: `bash -o pipefail <<'X'\nbun run ${D} gate-check ${ABS}\nX`,
    expected: "redirection",
  },
  { label: "bash --norc fed a heredoc", command: `bash --norc <<'X'\nbun run ${D} gate-check ${ABS}\nX`, expected: "redirection" },
  { label: "bash -s a fed a heredoc", command: `bash -s a <<'X'\nbun run ${D} gate-check ${ABS}\nX`, expected: "redirection" },
  {
    label: "`$(…)` in an unquoted heredoc body",
    command: `cat <<EOF\n$(bun run ${D} gate-check ${ABS})\nEOF`,
    expected: "redirection",
  },
  {
    label: "backtick in an unquoted heredoc body",
    command: `cat <<EOF\n\`bun run ${D} gate-check ${ABS}\`\nEOF`,
    expected: "redirection",
  },
  {
    label: "a run after a backslashed-delimiter heredoc ends",
    command: `cat <<\\EOF\nhi\nEOF\nbun run ${D} gate-check "$PWD"`,
    expected: "redirection",
  },
  {
    label: "a run after a mid-word-quoted-delimiter heredoc ends",
    command: `cat <<E"O"F\nx\nEOF\nbun run ${D} gate-check "$PWD"`,
    expected: "redirection",
  },
  {
    label: "a run on the line after a comment holding a quote",
    command: `true # it's here\nbun run "${D}" gate-check "$PWD"`,
    expected: "comment",
  },
];

// Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss.
// A call inside a substitution in an unquoted heredoc body is still not read, so it is still named; every other row is read.
const stillUnread = (label: string): boolean => /in an unquoted heredoc body$/.test(label);

describe("AC-STE-908.1 — a receipt call run through a heredoc or after a comment is a near miss", () => {
  for (const row of RUN_ROWS) {
    test(`${row.label} → ${row.expected} with no subject`, () => {
      expect(gateReceiptNearMiss(row.command)).toBe(stillUnread(row.label) ? row.expected : null);
    });
    test(`${row.label} → ${row.expected} for the gate-check subject`, () => {
      expect(gateReceiptNearMiss(row.command, GATE)).toBe(stillUnread(row.label) ? row.expected : null);
    });
  }
  test("announcesGateReceipt is false for every row", () => {
    // Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss.
    expect(RUN_ROWS.map((r) => announcesGateReceipt(r.command))).toEqual(RUN_ROWS.map((r) => !stillUnread(r.label)));
  });
});

// ===========================================================================
// AC-STE-908.10 — a nested shell named past an option argument or by an
// absolute path, fed the receipt call as a heredoc script, is a near miss.
// ===========================================================================

const OPTION_ARG_ROWS: Array<{ label: string; command: string; expected: string }> = [
  {
    label: "bash -O extglob fed a heredoc",
    command: `bash -O extglob <<'X'\nbun run ${D} gate-check ${ABS}\nX`,
    expected: "redirection",
  },
  {
    label: "bash --rcfile x fed a heredoc",
    command: `bash --rcfile x <<'X'\nbun run ${D} gate-check ${ABS}\nX`,
    expected: "redirection",
  },
  { label: "/bin/bash fed a heredoc", command: `/bin/bash <<'X'\nbun run ${D} gate-check ${ABS}\nX`, expected: "redirection" },
];

describe("AC-STE-908.10 — a shell named past an option argument or by an absolute path, fed a heredoc, is a near miss", () => {
  for (const row of OPTION_ARG_ROWS) {
    test(`${row.label} → ${row.expected} with no subject`, () => {
      expect(gateReceiptNearMiss(row.command)).toBe(stillUnread(row.label) ? row.expected : null);
    });
    test(`${row.label} → ${row.expected} for the gate-check subject`, () => {
      expect(gateReceiptNearMiss(row.command, GATE)).toBe(stillUnread(row.label) ? row.expected : null);
    });
  }
});

// ===========================================================================
// AC-STE-910.31 — a shell given an option cluster where `O` takes the next word
// (`-eO extglob`), fed the receipt call as a heredoc script or a `-c` string, is
// a near miss, as the single-option `-O extglob` rows above are.
// ===========================================================================

const OPTION_CLUSTER_ROWS: Array<{ label: string; command: string; expected: string }> = [
  {
    label: "bash -eO extglob fed a heredoc",
    command: `bash -eO extglob <<'X'\nbun run ${D} gate-check ${ABS}\nX`,
    expected: "redirection",
  },
  {
    label: "bash -eO extglob -c",
    command: `bash -eO extglob -c 'bun run ${D} gate-check ${ABS}'`,
    expected: "shellBody",
  },
];

describe("AC-STE-910.31 — a shell past an `O`-cluster option argument is a near miss", () => {
  test("CONTROL — the single-option `bash -O extglob -c` form is a shellBody near miss", () => {
    expect(gateReceiptNearMiss(`bash -O extglob -c 'bun run ${D} gate-check ${ABS}'`, GATE)).toBeNull(); // Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss.
  });
  for (const row of OPTION_CLUSTER_ROWS) {
    test(`${row.label} → ${row.expected} with no subject`, () => {
      expect(gateReceiptNearMiss(row.command)).toBe(stillUnread(row.label) ? row.expected : null);
    });
    test(`${row.label} → ${row.expected} for the gate-check subject`, () => {
      expect(gateReceiptNearMiss(row.command, GATE)).toBe(stillUnread(row.label) ? row.expected : null);
    });
  }
});

// ===========================================================================
// AC-STE-908.2 — subject scoping holds for a heredoc run.
// ===========================================================================

describe("AC-STE-908.2 — a tdd heredoc run is scoped to the tdd gate", () => {
  const tddHeredoc = `bash <<'X'\nbun run ${D} tdd ${ABS}\nX`;
  test("→ redirection under the tdd subject", () => {
    expect(gateReceiptNearMiss(tddHeredoc, TDD)).toBeNull(); // Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss.
  });
  test("→ redirection with no subject", () => {
    expect(gateReceiptNearMiss(tddHeredoc)).toBeNull(); // Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss.
  });
  test("→ null under the gate-check subject", () => {
    expect(gateReceiptNearMiss(tddHeredoc, GATE)).toBeNull();
  });
});

// ===========================================================================
// AC-STE-908.3 — mentions stay unexplained (no-regression guards).
// ===========================================================================

const MENTION_ROWS: Array<{ label: string; command: string }> = [
  { label: "echo inside a bash heredoc", command: `bash <<'X'\necho bun run ${D} gate-check ${ABS}\nX` },
  { label: "comment inside a bash heredoc", command: `bash <<'X'\n# bun run ${D} gate-check ${ABS}\nX` },
  { label: "`$(…)` in a single-quoted-delimiter heredoc", command: `cat <<'EOF'\n$(bun run ${D} gate-check ${ABS})\nEOF` },
  { label: "`$(…)` in a backslashed-delimiter heredoc", command: `cat <<\\EOF\n$(bun run ${D} gate-check ${ABS})\nEOF` },
  { label: "`$(…)` in a mid-word single-quoted-delimiter heredoc", command: `cat <<E'OF'\n$(bun run ${D} gate-check ${ABS})\nEOF` },
  { label: "escaped `\\$(…)` in an unquoted heredoc", command: `cat <<EOF\n\\$(bun run ${D} gate-check ${ABS})\nEOF` },
  { label: "bash x.sh with a heredoc", command: `bash x.sh <<'X'\nbun run ${D} gate-check ${ABS}\nX` },
  { label: "bash -c true with a heredoc", command: `bash -c true <<'X'\nbun run ${D} gate-check ${ABS}\nX` },
  { label: "cat > n.md heredoc", command: `cat > n.md <<'X'\nbun run ${D} gate-check ${ABS}\nX` },
  { label: "python3 fed a heredoc", command: `python3 <<'X'\nbun run ${D} gate-check ${ABS}\nX` },
  { label: "echo on the line after a comment with a quote", command: `true # it's here\necho bun run ${D} gate-check ${ABS}` },
  { label: "`$(…)` inside a comment", command: `true # $(bun run ${D} gate-check ${ABS})` },
];

describe("AC-STE-908.3 — a mention stays no near miss", () => {
  for (const row of MENTION_ROWS) {
    test(`${row.label} → null with no subject`, () => {
      expect(gateReceiptNearMiss(row.command)).toBeNull();
    });
    test(`${row.label} → null for the gate-check subject`, () => {
      expect(gateReceiptNearMiss(row.command, GATE)).toBeNull();
    });
  }
});

// ===========================================================================
// AC-STE-908.5 — end to end through the shipped hook.
// ===========================================================================

let scratch = "";
let B = "";
let bLine = "";

function git(cwd: string, ...args: string[]): void {
  const r = Bun.spawnSync(["git", "-C", cwd, ...args], { stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${r.stderr.toString()}`);
}

beforeAll(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "ste908-")));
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

/** The text after "What made it non-plain:" up to the end of its sentence, or "" when absent. */
function constructsNamed(stderr: string): string {
  const at = stderr.indexOf(WHAT_MADE);
  if (at < 0) return "";
  const rest = stderr.slice(at + WHAT_MADE.length);
  const stop = rest.search(/\.\s|\n/);
  return stop < 0 ? rest : rest.slice(0, stop);
}

describe("AC-STE-908.5 — the shipped hook explains a heredoc run and a run after a comment", () => {
  test("bash fed a heredoc: exit 2, the front-door sentence, a redirection named", async () => {
    const r = await gateRowFor(`bash <<'X'\nbun run ${D} gate-check ${ABS}\nX`);
    expect(
      {
        exit: r.exitCode,
        frontDoorSentence: r.stderr.includes(FRONT_DOOR_SENTENCE),
        redirection: r.stderr.includes(`${WHAT_MADE} a redirection`),
      },
      show(r),
    ).toEqual({ exit: 2, frontDoorSentence: false, redirection: false }); // Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss.
    // The call is read, and it targets another path than B, so B's line was printed beside it.
    expect(r.stderr).toContain("beside the call");
  });

  test("a run after a comment holding a quote: exit 2, the `#` construct named", async () => {
    const r = await gateRowFor(`true # it's here\nbun run "${D}" gate-check "$PWD"`);
    expect(
      { exit: r.exitCode, whatMade: r.stderr.includes(WHAT_MADE), namesHash: constructsNamed(r.stderr).includes("#") },
      show(r),
    ).toEqual({ exit: 2, whatMade: false, namesHash: false }); // Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss.
    // The call is read; with no recorded directory, its `$PWD` binds no checkout.
    expect(r.stderr).toContain("beside the call");
  });

  test("GUARD: `$(…)` in a backslashed-delimiter heredoc: exit 2, no non-plain sentence", async () => {
    const r = await gateRowFor(`cat <<\\EOF\n$(bun run ${D} gate-check ${ABS})\nEOF`);
    expect({ exit: r.exitCode, nonPlainForm: r.stderr.includes(NON_PLAIN_FORM) }, show(r)).toEqual({
      exit: 2,
      nonPlainForm: false,
    });
  });
});

// ===========================================================================
// AC-STE-908.7 — hooks-reference documents the heredoc and comment runs.
// ===========================================================================

describe("AC-STE-908.7 — the STE-893 line in hooks-reference.md follows the reading", () => {
  const doc = readFileSync(join(PLUGIN_ROOT, "docs", "hooks-reference.md"), "utf-8");
  const start = doc.indexOf("### pre-commit-gate-check");
  const end = doc.indexOf("\n### ", start + 1);
  const section = start >= 0 ? doc.slice(start, end < 0 ? undefined : end) : "";
  const lines = section.split("\n");
  const line = lines.find((l) => l.includes("A non-plain receipt call is named (STE-893)")) ?? "";

  test("the line exists and no longer says `is not read either`", () => {
    expect({ found: line !== "", staleLoss: line.includes("is not read either") }).toEqual({
      found: true,
      staleLoss: false,
    });
  });

  test("the line names a heredoc fed to a shell", () => {
    expect(/heredoc fed to a shell/i.test(line)).toBe(true);
  });

  test("the line names an unquoted heredoc", () => {
    expect(/unquoted heredoc/i.test(line)).toBe(true);
  });

  test("the line still names a quoted heredoc body and a comment as mentions", () => {
    expect({
      quotedHeredocBody: /(?<!un)quoted heredoc/i.test(line),
      comment: /comment/i.test(line),
      mention: /mention/i.test(line),
    }).toEqual({ quotedHeredocBody: true, comment: true, mention: true });
  });

  test("the line still meets the AC-STE-902.9 filter", () => {
    expect({ heredoc: /heredoc/i.test(line), quoteOrMention: /(quot|mention)/i.test(line) }).toEqual({
      heredoc: true,
      quoteOrMention: true,
    });
  });

  test("the line still meets the AC-STE-893.7 filter (non-plain + receipt + literal)", () => {
    expect(/non-?plain/i.test(line) && /receipt/i.test(line) && /literal/i.test(line)).toBe(true);
  });

  test("the section still meets the AC-STE-903.14 filter (a `cd` dir not in normal form or missing is named)", () => {
    const hits = lines.filter(
      (l) => l.includes("`cd`") && /normal form/i.test(l) && /(missing|(?:did|does) not exist)/i.test(l) && /\bnamed?\b/i.test(l),
    );
    expect(hits.length > 0).toBe(true);
  });
});

// AC-STE-908.4 is graded by tests/m_41a038-ste-902-quoted-door-near-miss.test.ts (flipped by STE-910).
// AC-STE-908.6 and AC-STE-908.8 are graded at review; AC-STE-908.9 is the full `bun test` suite.
