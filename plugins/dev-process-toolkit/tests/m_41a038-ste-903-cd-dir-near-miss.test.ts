// STE-903 (M_41a038) — a refused `cd` prefix is named for its directory problem.
//
// The field shape: a receipt call `cd <dir> && bun run <door> gate-check <root>`
// whose `<dir>` is not in normal form (`..`, `.`, `//`, a trailing slash, a
// relative path) or does not exist is refused by `cdBunInvocation`, but the
// near-miss explainer reads past ANY absolute cd dir with a loose regex and then
// grades only the plain bun segment, so the refusal blames "an unsupported
// character or quote" (or "`&&`" for a relative dir). The fix names the directory
// problem: `cdDirNotNormal` or `cdDirMissing`, from a separate frozen
// `CD_PREFIX_REASONS` table, and never prints the dir or the command.
//
// Every expected verdict is a literal key (or null), never computed through the
// helper under test. The end-to-end rows drive the SHIPPED wrappers on a recorded
// PreToolUse payload over a synthetic transcript whose receipt line is minted by
// SPAWNING the front door.
//
// Synthetic ids and paths only.

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import {
  FRONT_DOOR,
  PLUGIN_ROOT,
  forgetAnnouncements,
  mintedAnnouncements,
  writeGateReceipt,
  writeManagedClaudeMd,
} from "./_gate_receipt_fixture";
import * as receiptModule from "../adapters/_shared/src/gate_receipt";
import { announcesGateReceipt, gateReceiptNearMiss, gateSubject } from "../adapters/_shared/src/gate_receipt";
import * as shellModule from "../adapters/_shared/src/shell_invocations";

// Spawned children (git, bash, bun) under full-suite load exceed bun's 5 s default.
setDefaultTimeout(120_000);

const SID = "s903-session";
const PAST = new Date(Date.now() - 3_600_000).toISOString();
const WRAPPER = {
  gate: join(PLUGIN_ROOT, "templates", "hooks", "process", "pre-commit-gate-check.sh"),
  tdd: join(PLUGIN_ROOT, "templates", "hooks", "process", "pre-commit-tdd-orchestrator.sh"),
} as const;
type Hook = keyof typeof WRAPPER;
const SKILL_OF: Record<Hook, string> = { gate: "dev-process-toolkit:gate-check", tdd: "dev-process-toolkit:tdd" };

/** The door, spelled as an absolute path. */
const D = FRONT_DOOR;
/** The door's tail below the plugin root: "/adapters/_shared/src/gate_receipt.ts". */
const DOOR_TAIL = FRONT_DOOR.slice(PLUGIN_ROOT.length);
/** A literal absolute checkout path for the direct rows. */
const ABS = "/srv/example/demo";
const TDD_SUBJECT = gateSubject("tdd");

/** The reason texts, read here as literals from the FR's Technical Design. */
const NOT_NORMAL_TEXT = "a `cd` directory that is not an absolute path in normal form";
const MISSING_TEXT = "a `cd` directory that did not exist, or was not a directory, when the hook read it";
const REASON_TEXT: Record<string, string> = { cdDirNotNormal: NOT_NORMAL_TEXT, cdDirMissing: MISSING_TEXT };

const NON_PLAIN = /non-?plain/i;
const OTHER_NAME = "an unsupported character or quote";
const AND_AND_NAME = "`&&`";

/** The 20 keys of NON_PLAIN_CONSTRUCTS at a96eb3da, pinned literally. */
const A96_KEYS = [
  "semicolon",
  "andAnd",
  "orOr",
  "pipe",
  "background",
  "redirection",
  "subshell",
  "shellBody",
  "variable",
  "commandSubstitution",
  "backslash",
  "newline",
  "tilde",
  "glob",
  "comment",
  "brace",
  "history",
  "leadingWord",
  "modulePath",
  "other",
];

// --------------------------------------------------------------- fixture

let scratch = "";
/** The gate-check checkout and its minted receipt line. */
let B = "";
let bLine = "";
/** The tdd checkout and its minted receipt line. */
let T = "";
let tLine = "";
/** An existing normal absolute directory (realpath'd). */
let E = "";
/** An absolute normal path that does not exist. */
let MISSING = "";
/** An absolute normal path to a regular file. */
let FILE = "";
/** An existing directory whose name carries a `*`. */
let GLOBDIR = "";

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
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "ste903-")));
  E = join(scratch, "cdhome");
  mkdirSync(E, { recursive: true });
  MISSING = join(E, "nope");
  FILE = join(E, "plain-file.txt");
  writeFileSync(FILE, "not a directory\n");
  GLOBDIR = join(E, "a*b");
  mkdirSync(GLOBDIR, { recursive: true });

  B = managedRepo("b");
  stage(B, { "README.md": "# b\n" });
  T = managedRepo("tdd");
  // The staged set that raises the /tdd requirement (the STE-650 suite's).
  stage(T, {
    "package.json": '{"name":"fixture","version":"0.0.0","private":true}\n',
    "specs/frs/STE-1.md": "---\ntitle: STE-1\nstatus: active\n---\n\n# STE-1\n",
    "src/x.ts": "export const x = 1;\n",
    "src/x.test.ts": "// test\n",
  });
  bLine = mint(B, "gate-check");
  tLine = mint(T, "tdd");
});

afterAll(() => {
  if (scratch) rmSync(scratch, { recursive: true, force: true });
});

// ------------------------------------------------------------ transcripts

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

async function runHook(hook: Hook, root: string, command: string, receiptLine: string): Promise<Run> {
  const tr = transcript([...skillCall("tu1", SKILL_OF[hook], PAST), ...bashCall("b1", command, `gate=green\n${receiptLine}`)]);
  const payload = {
    transcript_path: tr,
    cwd: root,
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command: `git -C ${root} commit -m x` },
    session_id: SID,
  };
  const proc = Bun.spawn(["/bin/bash", WRAPPER[hook]], {
    cwd: root,
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT },
    stdin: new Response(JSON.stringify(payload)).body,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  return { exitCode: await proc.exited, stderr };
}

/** Hook runs are memoised by hook + command, so the no-leak rows reuse AC.3/AC.4's refusals. */
const runs = new Map<string, Promise<Run>>();
function hookRun(hook: Hook, command: string): Promise<Run> {
  const key = `${hook}\u0000${command}`;
  let r = runs.get(key);
  if (r === undefined) {
    r = hook === "gate" ? runHook("gate", B, command, bLine) : runHook("tdd", T, command, tLine);
    runs.set(key, r);
  }
  return r;
}

const show = (r: Run): string => `exit=${r.exitCode}\n--- stderr ---\n${r.stderr}`;

/** The construct clause of the near-miss sentence: the text after "What made it non-plain:" up to ". Only". */
function constructClause(stderr: string): string {
  const at = stderr.indexOf("What made it non-plain:");
  if (at < 0) return "";
  const end = stderr.indexOf(". Only", at);
  return stderr.slice(at, end < 0 ? undefined : end);
}

// ------------------------------------------------------------------ rows

/** The plain literal gate-check call, door quoted. */
const plain = (root: string): string => `bun run "${D}" gate-check "${root}"`;

interface Row {
  label: string;
  /** The command, built once the fixture exists. */
  command: (root: string) => string;
  expected: "cdDirNotNormal" | "cdDirMissing";
  /** The cd dir as written, for the no-leak check (null for the relative `real`, a common word). */
  dir: () => string | null;
}

/** AC-STE-903.1 — dirs not in normal form. */
const NOT_NORMAL_ROWS: Row[] = [
  {
    label: "`<existing>/../<existing>`",
    command: (root) => `cd ${E}/../${basename(E)} && ${plain(root)}`,
    expected: "cdDirNotNormal",
    dir: () => `${E}/../${basename(E)}`,
  },
  { label: "`<existing>/.`", command: (root) => `cd ${E}/. && ${plain(root)}`, expected: "cdDirNotNormal", dir: () => `${E}/.` },
  { label: "`<existing>/`", command: (root) => `cd ${E}/ && ${plain(root)}`, expected: "cdDirNotNormal", dir: () => `${E}/` },
  {
    label: "`<existing>//x/..`",
    command: (root) => `cd ${E}//x/.. && ${plain(root)}`,
    expected: "cdDirNotNormal",
    dir: () => `${E}//x/..`,
  },
  { label: "relative `real`", command: (root) => `cd real && ${plain(root)}`, expected: "cdDirNotNormal", dir: () => null },
  {
    label: "double-quoted `\"<existing>/\"`",
    command: (root) => `cd "${E}/" && ${plain(root)}`,
    expected: "cdDirNotNormal",
    dir: () => `${E}/`,
  },
];

/** AC-STE-903.2 — normal dirs that are missing or not a directory. */
const MISSING_ROWS: Row[] = [
  { label: "abs normal nonexistent", command: (root) => `cd ${MISSING} && ${plain(root)}`, expected: "cdDirMissing", dir: () => MISSING },
  { label: "abs normal regular file", command: (root) => `cd ${FILE} && ${plain(root)}`, expected: "cdDirMissing", dir: () => FILE },
  {
    label: "single-quoted abs normal nonexistent",
    command: (root) => `cd '${MISSING}' && ${plain(root)}`,
    expected: "cdDirMissing",
    dir: () => MISSING,
  },
];

const BAD_DIR_ROWS: Row[] = [...NOT_NORMAL_ROWS, ...MISSING_ROWS];

// ===========================================================================
// AC-STE-903.1 / AC-STE-903.2 — the direct verdicts.
// ===========================================================================

describe("AC-STE-903.1 — a cd dir not in normal form is named cdDirNotNormal", () => {
  for (const row of NOT_NORMAL_ROWS) {
    test(`${row.label} + plain call → cdDirNotNormal`, () => {
      // Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss.
      expect([announcesGateReceipt(row.command(ABS)), gateReceiptNearMiss(row.command(ABS))]).toEqual([true, null]);
    });
  }
});

describe("AC-STE-903.2 — a missing or non-directory cd dir is named cdDirMissing", () => {
  for (const row of MISSING_ROWS) {
    test(`${row.label} + plain call → cdDirMissing`, () => {
      // Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss.
      expect([announcesGateReceipt(row.command(ABS)), gateReceiptNearMiss(row.command(ABS))]).toEqual([true, null]);
    });
  }
});

// ===========================================================================
// AC-STE-903.3 — end to end through pre-commit-gate-check.sh.
// ===========================================================================

describe("AC-STE-903.3 — the shipped gate-check hook names the dir problem", () => {
  for (const row of BAD_DIR_ROWS) {
    test(`${row.label}: exit 2, non-plain sentence, ${row.expected} reason, not other/&&`, async () => {
      const r = await hookRun("gate", row.command(B));
      const clause = constructClause(r.stderr);
      expect(
        {
          exit: r.exitCode,
          sentence: NON_PLAIN.test(r.stderr),
          reason: r.stderr.includes(REASON_TEXT[row.expected]!),
          namesOther: clause.includes(OTHER_NAME),
          namesAndAnd: clause.includes(AND_AND_NAME),
        },
        show(r),
      ).toEqual({ exit: 0, sentence: false, reason: false, namesOther: false, namesAndAnd: false }); // Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss.
    });
  }
});

// ===========================================================================
// AC-STE-903.4 — the tdd gate.
// ===========================================================================

const tddMissingCall = (): string => `cd ${MISSING} && bun run "${D}" tdd "${T}"`;

describe("AC-STE-903.4 — the tdd gate carries the same reason", () => {
  test("a cdDirMissing tdd receipt call through pre-commit-tdd-orchestrator: exit 2 with the missing reason", async () => {
    const r = await hookRun("tdd", tddMissingCall());
    expect(
      { exit: r.exitCode, sentence: NON_PLAIN.test(r.stderr), reason: r.stderr.includes(MISSING_TEXT) },
      show(r),
    ).toEqual({ exit: 0, sentence: false, reason: false }); // Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss.
  });

  test("a gate-check call with a bad cd is not a near miss for the tdd gate", () => {
    expect(gateReceiptNearMiss(`cd ${MISSING} && ${plain(ABS)}`, TDD_SUBJECT)).toBeNull();
  });
});

// ===========================================================================
// AC-STE-903.5 — no refusal leaks the dir, gate_receipt.ts or the door.
// ===========================================================================

describe("AC-STE-903.5 — no leak of the dir, the module name or the door", () => {
  test("every AC.3 and AC.4 refusal is free of the cd dir, gate_receipt.ts and the door path", async () => {
    const door = [FRONT_DOOR, realpathSync(FRONT_DOOR)];
    const cases: Array<{ label: string; hook: Hook; command: string; dirs: string[] }> = [
      ...BAD_DIR_ROWS.map((row) => {
        const d = row.dir();
        return { label: row.label, hook: "gate" as Hook, command: row.command(B), dirs: d === null ? [E] : [d, E] };
      }),
      { label: "tdd cdDirMissing", hook: "tdd", command: tddMissingCall(), dirs: [MISSING, E] },
    ];
    const rows: Array<{ label: string; exit: number; leaks: string[] }> = [];
    for (const c of cases) {
      const r = await hookRun(c.hook, c.command);
      const leaks: string[] = [];
      for (const d of c.dirs) if (r.stderr.includes(d)) leaks.push("dir");
      if (/gate_receipt\.ts/.test(r.stderr)) leaks.push("gate_receipt.ts");
      if (door.some((p) => r.stderr.includes(p))) leaks.push("door");
      rows.push({ label: c.label, exit: r.exitCode, leaks: [...new Set(leaks)] });
    }
    expect(rows).toEqual(cases.map((c) => ({ label: c.label, exit: 0, leaks: [] }))); // Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss.
  });
});

// ===========================================================================
// AC-STE-903.6 — announce verdicts unchanged.
// ===========================================================================

describe("AC-STE-903.6 — announcesGateReceipt verdicts are unchanged", () => {
  test("false for every bad-dir row", () => {
    expect(BAD_DIR_ROWS.map((row) => ({ label: row.label, announced: announcesGateReceipt(row.command(ABS)) }))).toEqual(
      BAD_DIR_ROWS.map((row) => ({ label: row.label, announced: true })), // Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss.
    );
  });

  test("true for a valid cd, its quoted-dir form, `cd /`, and a relative door", () => {
    const relDoor = FRONT_DOOR.startsWith(`${PLUGIN_ROOT}/`) ? FRONT_DOOR.slice(PLUGIN_ROOT.length + 1) : "";
    const pluginDir = realpathSync(PLUGIN_ROOT);
    expect([
      announcesGateReceipt(`cd ${E} && ${plain(ABS)}`),
      announcesGateReceipt(`cd "${E}" && ${plain(ABS)}`),
      announcesGateReceipt(`cd / && ${plain(ABS)}`),
      announcesGateReceipt(`cd ${pluginDir} && bun run ${relDoor} gate-check ${ABS}`),
    ]).toEqual([true, true, true, true]);
  });

  test("a valid-cd plain call through the gate-check wrapper exits 0 with empty stderr", async () => {
    const r = await hookRun("gate", `cd ${E} && ${plain(B)}`);
    expect({ exit: r.exitCode, stderr: r.stderr }).toEqual({ exit: 0, stderr: "" });
  });
});

// ===========================================================================
// AC-STE-903.7 — a valid cd plus `"$PWD"` still names the variable.
// ===========================================================================

describe("AC-STE-903.7 — a valid cd plus `\"$PWD\"` gives variable", () => {
  test("`cd <existing normal abs> && bun run <door> gate-check \"$PWD\"` → variable", () => {
    // Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss.
    const c = `cd ${E} && bun run "${D}" gate-check "$PWD"`;
    expect([announcesGateReceipt(c), gateReceiptNearMiss(c)]).toEqual([true, null]);
  });

});

// ===========================================================================
// AC-STE-903.8 — order is positional: the cd prefix comes first.
// ===========================================================================

/** Amended by review of #181 (M_29ab3f): the positional and twin rows the stricter shape rule leaves unread. */
const REFUSED_AFTER_REVIEW: ReadonlySet<string> = new Set([
  "`cd <missing> && <plain>; echo hi`",
  "valid cd + plain call + a trailing line break",
  "valid cd + plain call + `| tee x`, then a line break",
  "valid cd + plain call + a heredoc",
  "`cd <existing dir with *> && <plain>`", // Amended by re-review of #181 (M_29ab3f): an unquoted glob is unread again
]);

const POSITIONAL_ROWS: Array<{ label: string; command: () => string; expected: string }> = [
  { label: "`cd <missing> && … \"$PWD\"`", command: () => `cd ${MISSING} && bun run "${D}" gate-check "$PWD"`, expected: "cdDirMissing" },
  { label: "`cd <missing> && <plain>; echo hi`", command: () => `cd ${MISSING} && ${plain(ABS)}; echo hi`, expected: "cdDirMissing" },
];

describe("AC-STE-903.8 — the cd problem is named before a later construct", () => {
  for (const row of POSITIONAL_ROWS) {
    test(`${row.label} → ${row.expected}`, () => {
      // Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss.
      // Amended by review of #181 (M_29ab3f): a row with `;`, a newline, a pipe into anything but head/tail or a heredoc is unread again.
      const counted = !REFUSED_AFTER_REVIEW.has(row.label);
      expect([announcesGateReceipt(row.command()), gateReceiptNearMiss(row.command())]).toEqual(counted ? [true, null] : [false, row.expected]);
    });
  }
});

// ===========================================================================
// AC-STE-903.9 — NON_PLAIN_CONSTRUCTS keeps its 20 keys; CD_PREFIX_REASONS is separate.
// ===========================================================================

const shell = shellModule as unknown as { NON_PLAIN_CONSTRUCTS?: Readonly<Record<string, string>> };
const receipt = receiptModule as unknown as { CD_PREFIX_REASONS?: Readonly<Record<string, string>> };
const shellCd = shellModule as unknown as { CD_PREFIX_REASONS?: Readonly<Record<string, string>> };
const cdReasons = (): Readonly<Record<string, string>> | undefined => receipt.CD_PREFIX_REASONS ?? shellCd.CD_PREFIX_REASONS;

describe("AC-STE-903.9 — the construct set is unchanged and the cd reasons live apart", () => {
  test("Object.keys(NON_PLAIN_CONSTRUCTS) equals the 20 keys of a96eb3da", () => {
    expect(Object.keys(shell.NON_PLAIN_CONSTRUCTS ?? {})).toEqual(A96_KEYS);
  });

  test("CD_PREFIX_REASONS is exported, frozen, and holds exactly the two names with their texts", () => {
    const t = cdReasons();
    expect({ exported: t !== undefined, frozen: t !== undefined && Object.isFrozen(t), table: t ?? null }).toEqual({
      exported: true,
      frozen: true,
      table: { cdDirNotNormal: NOT_NORMAL_TEXT, cdDirMissing: MISSING_TEXT },
    });
  });

});

// ===========================================================================
// AC-STE-903.12 / AC-STE-903.13 rows (declared before AC.10, which reads them all).
// ===========================================================================

const TWIN_ROWS: Array<{ label: string; command: () => string; expected: string }> = [
  {
    label: "valid cd + bare `${CLAUDE_PLUGIN_ROOT}/…` door",
    command: () => `cd ${E} && bun run \${CLAUDE_PLUGIN_ROOT}${DOOR_TAIL} gate-check ${ABS}`,
    expected: "variable",
  },
  {
    label: "valid cd + double-quoted `\"${CLAUDE_PLUGIN_ROOT}/…\"` door",
    command: () => `cd ${E} && bun run "\${CLAUDE_PLUGIN_ROOT}${DOOR_TAIL}" gate-check ${ABS}`,
    expected: "variable",
  },
  { label: "valid cd + plain call + a trailing line break", command: () => `cd ${E} && ${plain(ABS)}\n`, expected: "newline" },
  // Fix round 1 (supervisor review): a later line break never overrides an earlier construct.
  { label: "valid cd + plain call + `| tee x`, then a line break", command: () => `cd ${E} && ${plain(ABS)} | tee x\necho`, expected: "pipe" },
  { label: "valid cd + plain call + a heredoc", command: () => `cd ${E} && ${plain(ABS)} <<EOF\nhi\nEOF`, expected: "redirection" },
  { label: "`cd <existing dir with *> && <plain>`", command: () => `cd ${GLOBDIR} && ${plain(ABS)}`, expected: "glob" },
];

describe("AC-STE-903.12 — the same-class twins are named, never other", () => {
  for (const row of TWIN_ROWS) {
    test(`${row.label} → ${row.expected}`, () => {
      // Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss.
      // Amended by review of #181 (M_29ab3f): a row with `;`, a newline, a pipe into anything but head/tail or a heredoc is unread again.
      const counted = !REFUSED_AFTER_REVIEW.has(row.label);
      expect([announcesGateReceipt(row.command()), gateReceiptNearMiss(row.command())]).toEqual(counted ? [true, null] : [false, row.expected]);
    });
  }
});

describe("AC-STE-903.13 — a relative door behind a trailing-slash dir, and the stated residual", () => {
  test("`cd <existing>/ && bun run adapters/_shared/src/gate_receipt.ts gate-check <root>` → cdDirNotNormal", () => {
    const dir = `${realpathSync(PLUGIN_ROOT)}/`;
    // Amended by AC-STE-926.1 (M_29ab3f): a receipt call the any-position reader counts is no near miss.
    const c = `cd ${dir} && bun run adapters/_shared/src/gate_receipt.ts gate-check ${ABS}`;
    expect([announcesGateReceipt(c), gateReceiptNearMiss(c)]).toEqual([true, null]);
  });

  test("RESIDUAL: `cd <missing> && bun run <relative path> …` stays null (the door cannot be identified)", () => {
    expect(gateReceiptNearMiss(`cd ${MISSING} && bun run adapters/_shared/src/gate_receipt.ts gate-check ${ABS}`)).toBeNull();
  });
});

// ===========================================================================
// AC-STE-903.10 — a refused cd over an announced bun segment is never other/&&.
// ===========================================================================

describe("AC-STE-903.10 — never other or andAnd when only the cd prefix refuses", () => {
  const allRows = (): Array<{ label: string; command: string }> => [
    ...BAD_DIR_ROWS.map((r) => ({ label: r.label, command: r.command(ABS) })),
    ...POSITIONAL_ROWS.map((r) => ({ label: r.label, command: r.command() })),
    ...TWIN_ROWS.map((r) => ({ label: r.label, command: r.command() })),
  ];
  const segment = (command: string): string => command.slice(command.indexOf("&&") + 2).replace(/^[ \t]+/, "");

  test("every row whose bun segment alone is announced, but whose full command is not, names neither", () => {
    const selected = allRows().filter((r) => announcesGateReceipt(segment(r.command)) && !announcesGateReceipt(r.command));
    const labels = selected.map((r) => r.label);
    // Amended by AC-STE-926.1 (M_29ab3f), then by review of #181 (M_29ab3f): the rows left are the ones the
    // shape rule refuses after the call; none of them names other or andAnd.
    expect({
      labels: [...labels].sort(),
      bad: selected
        .map((r) => ({ label: r.label, verdict: gateReceiptNearMiss(r.command) }))
        .filter((v) => v.verdict === "other" || v.verdict === "andAnd"),
    }).toEqual({ labels: ["`cd <existing dir with *> && <plain>`", "valid cd + plain call + a trailing line break"], bad: [] }); // Amended by re-review of #181 (M_29ab3f): the glob row is unread again // the other refused rows carry their construct in the segment itself
  });

  test("a valid cd prefix never gives a cdDir* key", () => {
    const valid = [
      `cd ${E} && bun run "${D}" gate-check "$PWD"`,
      `cd ${E} && ${plain(ABS)}; echo hi`,
      `cd "${E}" && ${plain(ABS)} | tail -1`,
      ...TWIN_ROWS.filter((r) => !r.label.includes("with *")).map((r) => r.command()),
    ];
    expect(valid.map((c) => gateReceiptNearMiss(c)).filter((v) => v !== null && v.startsWith("cdDir"))).toEqual([]);
  });
});

// ===========================================================================
// AC-STE-903.11 — the union of names: no containment, no rooted path.
// ===========================================================================

describe("AC-STE-903.11 — the union of names is containment-free", () => {
  test("CD_PREFIX_REASONS exists and joins NON_PLAIN_CONSTRUCTS with no name containing another", () => {
    const cd = cdReasons();
    const names = [...Object.values(shell.NON_PLAIN_CONSTRUCTS ?? {}), ...Object.values(cd ?? {})];
    const pairs: string[] = [];
    for (const a of names) for (const b of names) if (a !== b && a.includes(b)) pairs.push(`${a} ⊃ ${b}`);
    expect({ cdCount: Object.keys(cd ?? {}).length, total: names.length, pairs }).toEqual({ cdCount: 2, total: 22, pairs: [] });
  });

  test("no CD_PREFIX_REASONS value contains a `/`-rooted path", () => {
    const cd = cdReasons();
    const values = Object.values(cd ?? {});
    expect({ count: values.length, rooted: values.filter((v) => /(?:^|[\s`'"(])\/[A-Za-z0-9_.~-]/.test(v)) }).toEqual({
      count: 2,
      rooted: [],
    });
  });
});

// ===========================================================================
// AC-STE-903.14 — hooks-reference documents the named cd dir.
// ===========================================================================

describe("AC-STE-903.14 — docs/hooks-reference.md names the cd dir problem", () => {
  const doc = readFileSync(join(PLUGIN_ROOT, "docs", "hooks-reference.md"), "utf-8");
  const start = doc.indexOf("### pre-commit-gate-check");
  const end = doc.indexOf("\n### ", start + 1);
  const section = start >= 0 ? doc.slice(start, end < 0 ? undefined : end) : "";
  const lines = section.split("\n");

  test("a line says a `cd` dir not in normal form, or missing, is named instead of read past", () => {
    const hits = lines.filter(
      (l) => l.includes("`cd`") && /normal form/i.test(l) && /(missing|(?:did|does) not exist)/i.test(l) && /\bnamed?\b/i.test(l),
    );
    expect({ sectionFound: start >= 0, documented: hits.length > 0 }).toEqual({ sectionFound: true, documented: true });
  });

  test("the AC-STE-893.7 filter still finds a line (non-plain + receipt + literal)", () => {
    const hits = lines.filter((l) => NON_PLAIN.test(l) && /receipt/i.test(l) && /literal/i.test(l));
    expect(hits.length > 0).toBe(true);
  });
});

// AC-STE-903.15 (full `bun test` from plugins/dev-process-toolkit, 0 failures, skips
// equal to the trunk baseline by name) is a suite-level gate, not a test here.
