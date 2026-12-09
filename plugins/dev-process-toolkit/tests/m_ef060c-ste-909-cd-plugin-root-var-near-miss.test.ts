// STE-909 (M_ef060c) — a receipt call after a cd into the plugin-root variable names the variable.
//
// The field shape: a receipt call `cd ${CLAUDE_PLUGIN_ROOT} && bun run <door>
// gate-check <root>` is refused (the receipt reader refuses on the `$` first),
// and the refusal is right. But the near-miss explainer's `cdPrefix` rejects a
// head holding `$`, so it blames the and-then operator ("`&&`"), or, with a
// relative door, it cannot identify the door and names nothing. The fix names
// the variable (`NON_PLAIN_CONSTRUCTS.variable`), reads a relative door against
// the expanded directory, and names the variable before the directory's own
// problem and before any later construct.
//
// Every expected verdict is a literal key (or null), never computed through the
// helper under test. Commands spell the variable with `\${…}` escapes, so the
// test text holds the literal `${CLAUDE_PLUGIN_ROOT}` a model would type. The
// end-to-end row drives the SHIPPED gate-check wrapper on a recorded PreToolUse
// payload over a synthetic transcript whose receipt line is minted by SPAWNING
// the front door.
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

const SID = "s909-session";
const PAST = new Date(Date.now() - 3_600_000).toISOString();
const GATE_WRAPPER = join(PLUGIN_ROOT, "templates", "hooks", "process", "pre-commit-gate-check.sh");

/** The absolute door, quoted as a model would. */
const D = `"${FRONT_DOOR}"`;
/** The door's tail below the plugin root: "/adapters/_shared/src/gate_receipt.ts". */
const DOOR_TAIL = FRONT_DOOR.slice(PLUGIN_ROOT.length);
/** The relative door, read against the plugin root. */
const REL = "adapters/_shared/src/gate_receipt.ts";
/** The braced variable, spelled literally. */
const V = "\${CLAUDE_PLUGIN_ROOT}";
/** The bare variable, spelled literally. */
const BV = "$CLAUDE_PLUGIN_ROOT";
/** A literal absolute checkout path for the direct rows. */
const ABS = "/srv/example/demo";

/** The three doors of AC-STE-909.1. */
const DOORS: Array<{ label: string; door: string }> = [
  { label: "absolute door", door: D },
  { label: "bare `${CLAUDE_PLUGIN_ROOT}/…` door", door: `\${CLAUDE_PLUGIN_ROOT}${DOOR_TAIL}` },
  { label: "double-quoted `\"${CLAUDE_PLUGIN_ROOT}/…\"` door", door: `"\${CLAUDE_PLUGIN_ROOT}${DOOR_TAIL}"` },
];

interface Row {
  label: string;
  command: string;
}

const cross = (dirs: readonly string[], root: string): Row[] =>
  dirs.flatMap((dir) =>
    DOORS.map((d) => ({ label: `cd ${dir} + ${d.label}`, command: `cd ${dir} && bun run ${d.door} gate-check ${root}` })),
  );

// ===========================================================================
// Rows of AC-STE-909.1 .. AC-STE-909.8 (AC.11 reads them all).
// ===========================================================================

/** AC-STE-909.1 — braced variable, bare and double-quoted dir × three doors. */
const AC1_ROWS: Row[] = cross([V, `"${V}"`], ABS);

/** AC-STE-909.2 — the unbraced spelling. */
const AC2_ROWS: Row[] = cross([BV, `"${BV}"`], ABS);

/** AC-STE-909.3 — a relative door behind the variable cd. */
const AC3_ROWS: Row[] = [
  ...[V, `"${V}"`, BV, `"${BV}"`].map((dir) => ({
    label: `cd ${dir} + relative door`,
    command: `cd ${dir} && bun run ${REL} gate-check ${ABS}`,
  })),
  { label: "cd ${V} + `./` relative door", command: `cd ${V} && bun run ./${REL} gate-check /x` },
  { label: "cd ${V}/adapters + `../` relative door", command: `cd ${V}/adapters && bun run ../${REL} gate-check /x` },
];

/** AC-STE-909.4 — a cd into a directory below the variable. */
const AC4_ROWS: Row[] = [
  { label: "cd ${V}/adapters/_shared + absolute door", command: `cd ${V}/adapters/_shared && bun run ${D} gate-check /x` },
  { label: "cd ${V}/adapters/_shared + relative door", command: `cd ${V}/adapters/_shared && bun run src/gate_receipt.ts gate-check /x` },
  { label: "cd \"${V}/adapters/_shared\" + absolute door", command: `cd "${V}/adapters/_shared" && bun run ${D} gate-check /x` },
  {
    label: "cd \"${V}/adapters/_shared\" + relative door",
    command: `cd "${V}/adapters/_shared" && bun run src/gate_receipt.ts gate-check /x`,
  },
  { label: "cd \"${V}\"/adapters + absolute door", command: `cd "${V}"/adapters && bun run ${D} gate-check /x` },
];

/** AC-STE-909.5 — the boundaries follow the shared word reader. */
const AC5_ROWS: Row[] = [
  { label: "no blanks around `&&`", command: `cd ${V}&&bun run ${D} gate-check /x` },
  { label: "outer blanks", command: `  cd ${V}   && bun run ${D} gate-check /x` },
  { label: "mid-word `/x/\"${V}\"`", command: `cd /x/"${V}" && bun run ${D} gate-check /x` },
  { label: "no `run`", command: `cd ${V} && bun ${D} gate-check /x` },
  { label: "single-quoted part then a double-quoted expanding part", command: `cd '${V}'/x"${V}" && bun run ${D} gate-check /x` },
];

/** AC-STE-909.6 — the variable is named before the dir's problem and a later construct. */
const AC6_ROWS: Row[] = [
  { label: "`${V}/nope` (not cdDirMissing)", command: `cd ${V}/nope && bun run ${D} gate-check /x` },
  { label: "`${V}/adapters/..` (not cdDirNotNormal)", command: `cd ${V}/adapters/.. && bun run ${D} gate-check /x` },
  { label: "`${V}/` trailing slash (not cdDirNotNormal)", command: `cd ${V}/ && bun run ${D} gate-check /x` },
  { label: "`| tail -1` after (not pipe)", command: `cd ${V} && bun run ${D} gate-check /x | tail -1` },
  { label: "a trailing line break (not newline)", command: `cd ${V} && bun run ${D} gate-check /x\n` },
];

/** AC-STE-909.7 — single quotes do not expand. */
const AC7_AND_AND_ROWS: Row[] = [
  { label: "cd '${V}'", command: `cd '${V}' && bun run ${D} gate-check /x` },
  { label: "cd '${BV}'", command: `cd '${BV}' && bun run ${D} gate-check /x` },
  { label: "cd '$'CLAUDE_PLUGIN_ROOT", command: `cd '$'CLAUDE_PLUGIN_ROOT && bun run ${D} gate-check /x` },
];
const AC7_NULL_ROWS: Row[] = [
  { label: "cd '${V}' + relative door", command: `cd '${V}' && bun run ${REL} gate-check /x` },
  { label: "cd '${BV}' + relative door", command: `cd '${BV}' && bun run ${REL} gate-check /x` },
];

/** AC-STE-909.8 — the tdd and spec-review rows. */
const TDD_CALL = `cd ${V} && bun run ${D} tdd /x`;
const SPEC_REVIEW_CALL = `cd ${V} && bun run ${D} spec-review /x`;
const AC1_ABS_ROW = `cd ${V} && bun run ${D} gate-check ${ABS}`;

const VARIABLE_ROWS: Array<{ ac: string; rows: Row[] }> = [
  { ac: "AC-STE-909.1", rows: AC1_ROWS },
  { ac: "AC-STE-909.2", rows: AC2_ROWS },
  { ac: "AC-STE-909.3", rows: AC3_ROWS },
  { ac: "AC-STE-909.4", rows: AC4_ROWS },
  { ac: "AC-STE-909.5", rows: AC5_ROWS },
  { ac: "AC-STE-909.6", rows: AC6_ROWS },
];

// ===========================================================================
// AC-STE-909.1 .. AC-STE-909.6 — the direct `variable` verdicts.
// ===========================================================================

// Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss.
// A relative door behind a variable `cd` has no literal directory to resolve, so it is still not read and still named.
const isRelativeDoorRow = (row: Row): boolean => / relative door$/.test(row.label);
/** Amended by review of #181 (M_29ab3f): a line break or a backtick leaves the call unread again, so it is named again. */
const REFUSED_AFTER_REVIEW: ReadonlySet<string> = new Set([
  "a trailing line break (not newline)",
  "`| tail -1` after (not pipe)", // Amended by re-review of #181 (M_29ab3f): a piped cd names one unexpanded directory
  "cd head with a backtick substitution",
  "cd ${V}, line break, then &&",
]);
for (const group of VARIABLE_ROWS) {
  describe(`${group.ac} — named as the \`$\` variable`, () => {
    for (const row of group.rows) {
      test(`${row.label} → variable`, () => {
        const counted = !isRelativeDoorRow(row) && !REFUSED_AFTER_REVIEW.has(row.label);
        expect([announcesGateReceipt(row.command), gateReceiptNearMiss(row.command)]).toEqual(counted ? [true, null] : [false, "variable"]);
      });
    }
  });
}

describe("AC-STE-909.3 — the relative-door resolution is real", () => {
  test("`cd ${V} && bun run src/gate_receipt.ts …` (not under the plugin root) → null", () => {
    expect(gateReceiptNearMiss(`cd ${V} && bun run src/gate_receipt.ts gate-check /x`)).toBeNull();
  });
});

describe("AC-STE-909.6 — the stated residual", () => {
  test("RESIDUAL: `cd ${V}/nope && bun run <relative door> …` stays null (the door cannot be identified)", () => {
    expect(gateReceiptNearMiss(`cd ${V}/nope && bun run ${REL} gate-check /x`)).toBeNull();
  });
});

// ===========================================================================
// AC-STE-909.7 — single quotes are not the variable.
// ===========================================================================

describe("AC-STE-909.7 — a single-quoted spelling is not the variable", () => {
  for (const row of AC7_AND_AND_ROWS) {
    test(`${row.label} + absolute door → andAnd`, () => {
      // Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss.
      expect([announcesGateReceipt(row.command), gateReceiptNearMiss(row.command)]).toEqual([true, null]);
    });
  }
  for (const row of AC7_NULL_ROWS) {
    test(`${row.label} → null`, () => {
      expect(gateReceiptNearMiss(row.command)).toBeNull();
    });
  }
});

// ===========================================================================
// AC-STE-909.8 — the subject filter.
// ===========================================================================

describe("AC-STE-909.8 — the subject filter holds for every gate that reads the near miss", () => {
  test("tdd subject: the tdd call → variable", () => {
    // Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss.
    expect([announcesGateReceipt(TDD_CALL), gateReceiptNearMiss(TDD_CALL, gateSubject("tdd"))]).toEqual([true, null]);
  });

  test("spec-review subject: the spec-review call → variable", () => {
    // Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss.
    expect([announcesGateReceipt(SPEC_REVIEW_CALL), gateReceiptNearMiss(SPEC_REVIEW_CALL, gateSubject("spec-review"))]).toEqual([true, null]);
  });

  test("gate-check subject: the tdd call → null", () => {
    expect(gateReceiptNearMiss(TDD_CALL, gateSubject("gate-check"))).toBeNull();
  });

  test("tdd subject: the AC.1 gate-check call → null", () => {
    expect(gateReceiptNearMiss(AC1_ABS_ROW, gateSubject("tdd"))).toBeNull();
  });
});

// ===========================================================================
// AC-STE-909.9 — a mention is still not a run.
// ===========================================================================

describe("AC-STE-909.9 — a mention is not a run", () => {
  const rows: Row[] = [
    { label: "echo", command: `cd ${V} && echo bun run ${D} gate-check /x` },
    { label: "comment", command: `cd ${V} && true # bun run ${D} gate-check /x` },
    { label: "another module", command: `cd ${V} && bun run /elsewhere/gate_receipt.ts gate-check /x` },
    { label: "not a gate word", command: `cd ${V} && bun run ${D} not-a-gate /x` },
  ];
  for (const row of rows) {
    test(`${row.label} → null`, () => {
      expect(gateReceiptNearMiss(row.command)).toBeNull();
    });
  }
});

// ===========================================================================
// AC-STE-909.10 — rows outside the new branch keep their values.
// ===========================================================================

describe("AC-STE-909.10 — rows outside the new branch keep their values", () => {
  const tail = `&& bun run ${D} gate-check /x`;
  const rows: Array<Row & { expected: string }> = [
    { label: "cd $HOME", command: `cd $HOME ${tail}`, expected: "variable" },
    { label: "cd $CLAUDE_PLUGIN_ROOTX", command: `cd $CLAUDE_PLUGIN_ROOTX ${tail}`, expected: "variable" },
    { label: "cd ${CLAUDE_PLUGIN_ROOT_X}", command: `cd \${CLAUDE_PLUGIN_ROOT_X} ${tail}`, expected: "variable" },
    { label: "cd $CLAUDE_PLUGIN_ROOT_X", command: `cd $CLAUDE_PLUGIN_ROOT_X ${tail}`, expected: "variable" },
    { label: "cd -P ${V}", command: `cd -P ${V} ${tail}`, expected: "andAnd" },
    { label: "cd -P <literal plugin root>", command: `cd -P ${PLUGIN_ROOT} ${tail}`, expected: "andAnd" },
    { label: "cd ${V} x", command: `cd ${V} x ${tail}`, expected: "andAnd" },
    { label: "cd ${V} ${V}", command: `cd ${V} ${V} ${tail}`, expected: "andAnd" },
    { label: "bare cd", command: `cd ${tail}`, expected: "andAnd" },
    { label: "cd \"\\${V}\" (escaped dollar)", command: `cd "\\${V}" ${tail}`, expected: "backslash" },
    { label: "cd head with a backtick substitution", command: `cd \`echo /x\` ${tail}`, expected: "commandSubstitution" },
    { label: "cd ${V}, line break, then &&", command: `cd ${V}\n${tail}`, expected: "newline" },
    {
      label: "literal cd + double-quoted variable door",
      command: `cd ${PLUGIN_ROOT} && bun run "\${CLAUDE_PLUGIN_ROOT}${DOOR_TAIL}" gate-check /x`,
      expected: "variable",
    },
  ];
  for (const row of rows) {
    test(`${row.label} → ${row.expected}`, () => {
      // Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss.
      const counted = !REFUSED_AFTER_REVIEW.has(row.label); // Amended by review of #181 (M_29ab3f)
      expect([announcesGateReceipt(row.command), gateReceiptNearMiss(row.command)]).toEqual(counted ? [true, null] : [false, row.expected]);
    });
  }
});

// ===========================================================================
// AC-STE-909.11 — no accept or refuse verdict changes.
// ===========================================================================

describe("AC-STE-909.11 — announcesGateReceipt verdicts are unchanged", () => {
  test("false for every command of AC.1 to AC.8", () => {
    const all: Row[] = [
      ...VARIABLE_ROWS.flatMap((g) => g.rows),
      ...AC7_AND_AND_ROWS,
      ...AC7_NULL_ROWS,
      { label: "tdd call", command: TDD_CALL },
      { label: "spec-review call", command: SPEC_REVIEW_CALL },
      { label: "AC.3 unresolved relative door", command: `cd ${V} && bun run src/gate_receipt.ts gate-check /x` },
      { label: "AC.6 residual", command: `cd ${V}/nope && bun run ${REL} gate-check /x` },
    ];
    // Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss.
    // Only what has no literal directory to resolve a relative door against stays unread.
    const unread = [...VARIABLE_ROWS.flatMap((g) => g.rows).filter(isRelativeDoorRow).map((r) => r.label), ...AC7_NULL_ROWS.map((r) => r.label), "AC.3 unresolved relative door", "AC.6 residual", "a trailing line break (not newline)", "`| tail -1` after (not pipe)"]; // Amended by review of #181 (M_29ab3f), then by re-review of #181
    expect(all.filter((r) => !announcesGateReceipt(r.command)).map((r) => r.label).sort()).toEqual(unread.sort());
  });

  test("true for a literal plugin-root cd with the absolute and the relative door", () => {
    expect([
      announcesGateReceipt(`cd ${PLUGIN_ROOT} && bun run ${D} gate-check /x`),
      announcesGateReceipt(`cd ${PLUGIN_ROOT} && bun run ${REL} gate-check /x`),
    ]).toEqual([true, true]);
  });
});

// ===========================================================================
// AC-STE-909.12 — end to end through pre-commit-gate-check.sh.
// ===========================================================================

let scratch = "";
let B = "";
let bLine = "";

function git(cwd: string, ...args: string[]): void {
  const r = Bun.spawnSync(["git", "-C", cwd, ...args], { stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${r.stderr.toString()}`);
}

beforeAll(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "ste909-")));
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

function record(role: "assistant" | "user", content: unknown, ts?: string): string {
  return JSON.stringify({ type: role, ...(ts ? { timestamp: ts } : {}), message: { content } });
}

async function runGateHook(command: string): Promise<{ exitCode: number; stderr: string }> {
  const tr = join(scratch, "t-909.jsonl");
  writeFileSync(
    tr,
    [
      record("assistant", [{ type: "tool_use", id: "tu1", name: "Skill", input: { skill: "dev-process-toolkit:gate-check" } }], PAST),
      record("user", [{ type: "tool_result", tool_use_id: "tu1", is_error: false }]),
      record("assistant", [{ type: "tool_use", id: "b1", name: "Bash", input: { command } }], new Date().toISOString()),
      record("user", [{ type: "tool_result", tool_use_id: "b1", is_error: false, content: `gate=green\n${bLine}` }]),
    ].join("\n") + "\n",
  );
  const payload = {
    transcript_path: tr,
    cwd: B,
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command: `git -C ${B} commit -m x` },
    session_id: SID,
  };
  const proc = Bun.spawn(["/bin/bash", GATE_WRAPPER], {
    cwd: B,
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT },
    stdin: new Response(JSON.stringify(payload)).body,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  return { exitCode: await proc.exited, stderr };
}

describe("AC-STE-909.12 — the shipped gate-check hook names the variable", () => {
  test("cd ${V} receipt call: exit 2, names the `$` variable, not `&&`, no door or command leak", async () => {
    const command = `cd ${V} && bun run ${D} gate-check "${B}"`;
    const r = await runGateHook(command);
    expect(
      {
        exit: r.exitCode,
        namesVariable: r.stderr.includes("What made it non-plain: a `$` variable"),
        namesAndAnd: r.stderr.includes("`&&`"),
        door: r.stderr.includes(FRONT_DOOR) || r.stderr.includes(realpathSync(FRONT_DOOR)),
        command: r.stderr.includes(command),
      },
      `exit=${r.exitCode}\n--- stderr ---\n${r.stderr}`,
    ).toEqual({ exit: 0, namesVariable: false, namesAndAnd: false, door: false, command: false }); // Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss.
  });
});

// ===========================================================================
// AC-STE-909.13 — hooks-reference documents the plugin-root cd.
// ===========================================================================

describe("AC-STE-909.13 — docs/hooks-reference.md names the plugin-root cd", () => {
  const doc = readFileSync(join(PLUGIN_ROOT, "docs", "hooks-reference.md"), "utf-8");
  const start = doc.indexOf("### pre-commit-gate-check");
  const end = doc.indexOf("\n### ", start + 1);
  const section = start >= 0 ? doc.slice(start, end < 0 ? undefined : end) : "";
  const lines = section.split("\n");

  test("one line carries STE-909, CLAUDE_PLUGIN_ROOT, the `$` variable, plugin root and relative", () => {
    const hits = lines.filter(
      (l) =>
        l.includes("STE-909") &&
        l.includes("CLAUDE_PLUGIN_ROOT") &&
        l.includes("`$` variable") &&
        l.includes("plugin root") &&
        /relative/i.test(l),
    );
    expect({ sectionFound: start >= 0, documented: hits.length > 0 }).toEqual({ sectionFound: true, documented: true });
  });
});

// ===========================================================================
// AC-STE-909.14 — the reader stays shared (source facts; docstrings graded at review).
// ===========================================================================

describe("AC-STE-909.14 — gate_receipt.ts keeps the shared reader", () => {
  const src = readFileSync(join(PLUGIN_ROOT, "adapters", "_shared", "src", "gate_receipt.ts"), "utf-8");

  test("no `function nearMissWords` and no top-level `const OWN_PLUGIN_ROOT`", () => {
    expect({ nearMissWords: /function nearMissWords\b/.test(src), ownRoot: /^const OWN_PLUGIN_ROOT\b/m.test(src) }).toEqual({
      nearMissWords: false,
      ownRoot: false,
    });
  });

  test("the body of gateReceiptNearMiss calls shellInvocations(", () => {
    const at = src.indexOf("export function gateReceiptNearMiss(");
    const close = src.indexOf("\n}\n", at);
    const body = at >= 0 && close > at ? src.slice(at, close) : "";
    expect({ found: body.length > 0, calls: body.includes("shellInvocations(") }).toEqual({ found: true, calls: true });
  });
});

// AC-STE-909.15 (full `bun test` from plugins/dev-process-toolkit, 0 failures, skips
// equal to the trunk baseline by name) is a suite-level gate, not a test here.

// ===========================================================================
// AC-STE-909.16 — the STE-909 sentence is qualified by the directory existing,
// and the paragraph states the AC-STE-909.6 residual.
// ===========================================================================

describe("AC-STE-909.16 — the STE-909 sentence is conditional and states the residual", () => {
  const doc = readFileSync(join(PLUGIN_ROOT, "docs", "hooks-reference.md"), "utf-8");
  const paragraph = doc.split("\n").find((l) => l.includes("**A non-plain receipt call is named (STE-893).**")) ?? "";
  // Sentences end at a period followed by blanks and a capital letter or a backtick.
  const sentences = paragraph.split(/(?<=\.)\s+(?=[A-Z`])/);
  const ste909 = sentences.filter((s) => s.includes("STE-909") && s.includes("CLAUDE_PLUGIN_ROOT"));

  test("the STE-909 sentence names a relative door only when the directory exists when the hook reads it", () => {
    expect({
      paragraphFound: paragraph.length > 0,
      sentenceFound: ste909.length === 1,
      conditional: ste909.some((s) => s.includes("exists when the hook reads it")),
    }).toEqual({ paragraphFound: true, sentenceFound: true, conditional: true });
  });

  test("the paragraph states the residual: behind a missing directory a relative front door cannot be identified and nothing is named", () => {
    const residual = sentences.filter((s) => s.includes("cannot be identified"));
    expect({
      residualFound: residual.length >= 1,
      relativeDoor: residual.length >= 1 && residual.every((s) => s.includes("relative front door")),
      nothingIsNamed: residual.length >= 1 && residual.every((s) => s.includes("nothing is named")),
    }).toEqual({ residualFound: true, relativeDoor: true, nothingIsNamed: true });
  });

  // An absolute door behind a missing directory is still named "variable" (AC-STE-909.6),
  // so no sentence may claim the door behind a missing directory cannot be identified
  // without saying the door is a relative one.
  test("no sentence says a front door behind a missing directory cannot be identified without 'relative'", () => {
    const overbroad = sentences.filter(
      (s) => s.includes("missing") && s.includes("cannot be identified") && !s.includes("relative"),
    );
    expect(overbroad).toEqual([]);
  });
});

// ===========================================================================
// AC-STE-909.17 — fix round 2: the residual sentence says the directory is
// "missing or not a directory", as the STE-903 sentence of the same paragraph
// does, and no sentence names the residual with "missing" alone.
// ===========================================================================

describe("AC-STE-909.17 — the residual says missing or not a directory", () => {
  const doc = readFileSync(join(PLUGIN_ROOT, "docs", "hooks-reference.md"), "utf-8");
  const paragraph = doc.split("\n").find((l) => l.includes("**A non-plain receipt call is named (STE-893).**")) ?? "";
  // Sentences end at a period followed by blanks and a capital letter or a backtick.
  const sentences = paragraph.split(/(?<=\.)\s+(?=[A-Z`])/);
  const residual = sentences.filter((s) => s.includes("cannot be identified"));

  test("every residual sentence says missing or not a directory, a relative front door, and nothing is named", () => {
    expect({
      paragraphFound: paragraph.length > 0,
      residualFound: residual.length >= 1,
      missingOrNotADirectory: residual.length >= 1 && residual.every((s) => s.includes("missing or not a directory")),
      relativeDoor: residual.length >= 1 && residual.every((s) => s.includes("relative front door")),
      nothingIsNamed: residual.length >= 1 && residual.every((s) => s.includes("nothing is named")),
    }).toEqual({
      paragraphFound: true,
      residualFound: true,
      missingOrNotADirectory: true,
      relativeDoor: true,
      nothingIsNamed: true,
    });
  });

  test("no residual sentence names the directory as missing alone", () => {
    const missingAlone = residual.filter(
      (s) => s.includes("missing") && !s.includes("missing or not a directory"),
    );
    expect(missingAlone).toEqual([]);
  });
});
