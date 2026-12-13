// STE-942 (M_1eeb85) — a wiring-only test edit commits on a recorded wiring claim.
//
// Behaviour tests drive the SHIPPED wrapper (templates/hooks/process/
// pre-commit-tdd-orchestrator.sh) against a real temp git repo with JSONL
// transcripts. Unit tests drive the new shared door module
// adapters/_shared/src/test_change_doors.ts, assumed API:
//   WIRING_MARKER                                  "dpt-wiring-change:"
//   gradeWiringClaim(claimText, path, {status, helper})
//        -> { named: boolean; ok: boolean; reason: string | null }
//      claimText = the bounded text after the marker with `repo=<root>` already
//      stripped; `status` is git's name-status letter for the staged path
//      (M | R | A | D); `helper` = in the stack's test tree, not named like a test.
//   gatherStagedStatus(repoRoot) -> Promise<Map<path, status letter> | null>
//      (renames keyed by the NEW path with letter "R").
//
// Reminder contract assumed: a pass through a new door exits 1 with exactly one
// `Reminder:` that names every graded path and, for a wiring pass, the word
// `wiring`. A named refusal exits 2 with `Refusing:`, names the path and a
// reason (reason words matched loosely, see REASON_*).
//
// Mutation names (AC-STE-942.9) are bracketed in the test titles.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { WIRING_MARKER, gatherStagedStatus, gradeWiringClaim } from "../adapters/_shared/src/test_change_doors";
import { findRedBeforeProof, type HookPayload } from "../templates/hooks/_lib/session";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const TDD_WRAPPER = join(PLUGIN_ROOT, "templates", "hooks", "process", "pre-commit-tdd-orchestrator.sh");
const HOOKS_REFERENCE = join(PLUGIN_ROOT, "docs", "hooks-reference.md");
const HONORED = join(PLUGIN_ROOT, "docs", "honored-contracts.md");

const T = 120_000;
const SID = "ste942-session";
const PAST = new Date(Date.now() - 3_600_000).toISOString();

let tmpRoot: string;
let gitEnv: Record<string, string>;

beforeEach(() => {
  tmpRoot = realpathSync(mkdtempSync(join(tmpdir(), "ste-942-wiring-door-")));
  const globalCfg = join(tmpRoot, "gitconfig");
  writeFileSync(globalCfg, "");
  gitEnv = {
    ...(process.env as Record<string, string>),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: globalCfg,
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@t",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@t",
    GIT_EDITOR: "true",
    GIT_TERMINAL_PROMPT: "0",
  };
});

afterEach(() => {
  if (tmpRoot && existsSync(tmpRoot)) {
    Bun.spawnSync(["rm", "-rf", tmpRoot]);
    if (existsSync(tmpRoot)) rmSync(tmpRoot, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// git + fixture helpers
// ---------------------------------------------------------------------------

function git(cwd: string, ...args: string[]): string {
  const r = Bun.spawnSync(["git", "-c", "commit.gpgsign=false", ...args], { cwd, env: gitEnv, stdout: "pipe", stderr: "pipe" });
  if ((r.exitCode ?? -1) !== 0) throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${r.stderr.toString()}`);
  return r.stdout.toString().trim();
}

function put(dir: string, rel: string, content: string): void {
  const full = join(dir, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

const body = (tag: string): string => Array.from({ length: 12 }, (_, i) => `// ${tag} line ${i + 1}`).join("\n") + "\n";

/** A TypeScript repo: tests/a.test.ts, tests/b.test.ts, tests/helpers/util.ts, src/x.ts, one base commit. */
function seedTs(name: string): string {
  const dir = join(tmpRoot, name);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  put(dir, "package.json", '{"name":"fixture","version":"0.0.0","private":true}\n');
  put(dir, "src/x.ts", "export const x = 1;\n");
  put(dir, "tests/a.test.ts", body("a"));
  put(dir, "tests/b.test.ts", body("b"));
  put(dir, "tests/helpers/util.ts", body("util"));
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "base");
  return dir;
}

/** A Cargo repo: its layout has a test tree (tests/) and NO test globs. */
function seedCargo(name: string): string {
  const dir = join(tmpRoot, name);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  put(dir, "Cargo.toml", '[package]\nname = "fixture"\nversion = "0.0.0"\n');
  put(dir, "src/lib.rs", "pub fn x() -> i32 { 1 }\n");
  put(dir, "tests/a.rs", body("a"));
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "base");
  return dir;
}

function edit(dir: string, rel: string): void {
  put(dir, rel, readFileSync(join(dir, rel), "utf-8") + "// wiring edit\n");
  git(dir, "add", "--", rel);
}

function addFile(dir: string, rel: string): void {
  put(dir, rel, body("new"));
  git(dir, "add", "--", rel);
}

// ---------------------------------------------------------------------------
// Transcripts and claims
// ---------------------------------------------------------------------------

let seq = 0;

const userSays = (text: string): string =>
  JSON.stringify({ type: "user", timestamp: new Date().toISOString(), message: { role: "user", content: text } });

function bashCall(command: string, stdout: string): string[] {
  const id = `b${seq++}`;
  return [
    JSON.stringify({
      type: "assistant",
      timestamp: new Date().toISOString(),
      message: { content: [{ type: "tool_use", id, name: "Bash", input: { command } }] },
    }),
    JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: false, content: stdout }] } }),
  ];
}

function tddSkillCall(): string[] {
  return [
    JSON.stringify({
      type: "assistant",
      timestamp: PAST,
      message: { content: [{ type: "tool_use", id: "tdd1", name: "Skill", input: { skill: "dev-process-toolkit:tdd" } }] },
    }),
    JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tdd1", is_error: false }] } }),
  ];
}

function transcript(opts: { claims?: string[]; bash?: string[]; tdd?: boolean } = {}): string {
  const records: string[] = [userSays("nothing relevant here")];
  if (opts.tdd === true) records.push(...tddSkillCall());
  for (const c of opts.claims ?? []) records.push(userSays(c));
  // Unquoted echo: the claim ends at the closing quote of the JSON command string.
  for (const c of opts.bash ?? []) records.push(...bashCall(`echo ${c}`, c));
  const file = join(tmpRoot, `transcript-${seq++}.jsonl`);
  writeFileSync(file, records.join("\n") + "\n");
  return file;
}

const wiring = (repo: string | null, paths: string[], tail = "before=5/5 after=5/5"): string =>
  `dpt-wiring-change: ${repo === null ? "" : `repo=${repo} `}${paths.join(" ")}${tail === "" ? "" : ` ${tail}`}`;

const redBefore = (repo: string, ...paths: string[]): string => `dpt-red-before-proof: repo=${repo} ${paths.join(" ")}`;

interface RunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

async function runHook(cwd: string, transcriptPath: string, command = "git commit -m 'wiring'"): Promise<RunResult> {
  const payload = JSON.stringify({
    session_id: SID,
    transcript_path: transcriptPath,
    cwd,
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command },
  });
  const proc = Bun.spawn(["bash", TDD_WRAPPER], {
    cwd,
    env: { ...gitEnv, CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT },
    stdin: new Response(payload).body,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  return { exitCode: await proc.exited, stdout, stderr };
}

const count = (hay: string, needle: string): number => hay.split(needle).length - 1;
const show = (r: RunResult): string => `exit=${r.exitCode}\n--- stderr ---\n${r.stderr}`;

function expectWiringPass(r: RunResult, ...paths: string[]): void {
  expect(r.exitCode, show(r)).toBe(1);
  expect(count(r.stderr, "Reminder:"), show(r)).toBe(1);
  expect(r.stderr).not.toContain("Refusing:");
  for (const p of paths) expect(r.stderr, show(r)).toContain(p);
}

/** A named refusal: exit 2, a Refusing line, the path and a reason word. */
function expectNamedRefusal(r: RunResult, path: string, reason: RegExp): void {
  expect(r.exitCode, show(r)).toBe(2);
  expect(r.stderr).toContain("Refusing:");
  expect(r.stderr).not.toContain("Reminder:");
  expect(r.stderr, show(r)).toContain(path);
  expect(r.stderr, show(r)).toMatch(reason);
}

const REASON_DIFFER = /differ|identical|same/i;
const REASON_BELOW = /below|fewer|failing|failed|less than|not all/i;
const REASON_ZERO = /\bzero\b|collected 0|0 collected|collected is 0|nothing (was )?collected/i;
const REASON_MISSING = /missing|absent|without|no `?(before|after)/i;
const REASON_DELETED = /deleted|deletion|removed/i;
const REASON_ADDED = /added|new (test )?file|not wiring/i;

const newRemedy = (dir: string): string =>
  `Remedy: run /dev-process-toolkit:tdd; or, for an audit-driven fix with no FR, run those tests against the pre-change bytes and record the red result in this session as a line reading \`dpt-red-before-proof: repo=${dir} <paths>\` naming every staged test path it covers. A test change that cannot be red before the change has its own line instead: a wiring-only edit, \`dpt-wiring-change: repo=${dir} <paths> before=<passed>/<collected> after=<passed>/<collected>\`; a retired test, \`dpt-test-retired: repo=${dir} <paths> for=<path>\`; a test that strengthens unchanged code, \`dpt-mutation-proof: repo=${dir} <paths> mutated=<source path>\`.`;

// ---------------------------------------------------------------------------
// AC-STE-942.1 — a modified or renamed test passes on a matching line, loudly
// ---------------------------------------------------------------------------

describe("AC-STE-942.1 — a wiring line covers a staged modified or renamed test path", () => {
  test("[mutation: door pass exit code] wiring-door-pass-exits-1 — modified path: exit 1, ONE Reminder naming the path and wiring", async () => {
    const dir = seedTs("repo");
    edit(dir, "tests/a.test.ts");
    const r = await runHook(dir, transcript({ claims: [wiring(dir, ["tests/a.test.ts"])] }));
    expect(r.exitCode, show(r)).toBe(1);
    expect(r.exitCode).not.toBe(0);
    expect(count(r.stderr, "Reminder:"), show(r)).toBe(1);
    expect(r.stderr).not.toContain("Refusing:");
    expect(r.stderr).toContain("tests/a.test.ts");
    expect(r.stderr).toMatch(/wiring/i);
  }, T);

  test("a renamed path (named by its new path) passes", async () => {
    const dir = seedTs("repo");
    git(dir, "mv", "tests/a.test.ts", "tests/a2.test.ts");
    const r = await runHook(dir, transcript({ claims: [wiring(dir, ["tests/a2.test.ts"])] }));
    expectWiringPass(r, "tests/a2.test.ts");
    expect(r.stderr).toMatch(/wiring/i);
  }, T);

  test("forbid twin: the same staged edit with no line is refused", async () => {
    const dir = seedTs("repo");
    edit(dir, "tests/a.test.ts");
    const r = await runHook(dir, transcript());
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("Refusing:");
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-942.2 — the line checks
// ---------------------------------------------------------------------------

describe("AC-STE-942.2 — the line checks refuse by name", () => {
  const cases: Array<[string, string, RegExp]> = [
    ["[mutation: before/after equality] before and after differ", "before=5/5 after=4/4", REASON_DIFFER],
    ["passed below collected (both tokens agree)", "before=4/5 after=4/5", REASON_BELOW],
    ["collected is 0", "before=0/0 after=0/0", REASON_ZERO],
    ["the before token is missing", "after=5/5", REASON_MISSING],
    ["the after token is missing", "before=5/5", REASON_MISSING],
  ];
  for (const [title, tail, reason] of cases) {
    test(`refused, naming path and reason: ${title}`, async () => {
      const dir = seedTs("repo");
      edit(dir, "tests/a.test.ts");
      const r = await runHook(dir, transcript({ claims: [wiring(dir, ["tests/a.test.ts"], tail)] }));
      expectNamedRefusal(r, "tests/a.test.ts", reason);
    }, T);
  }

  test("the named reason of a refused wiring line is on its own stderr line, not on the Remedy line", async () => {
    const dir = seedTs("repo");
    edit(dir, "tests/a.test.ts");
    const r = await runHook(dir, transcript({ claims: [wiring(dir, ["tests/a.test.ts"], "before=5/5 after=4/4")] }));
    expect(r.exitCode, show(r)).toBe(2);
    const lines = r.stderr.split("\n");
    const reasonLines = lines.filter((l) => l.includes("tests/a.test.ts") && REASON_DIFFER.test(l) && !l.startsWith("Remedy:"));
    expect(reasonLines.length, show(r)).toBeGreaterThanOrEqual(1);
    const remedy = lines.find((l) => l.startsWith("Remedy:")) ?? "";
    expect(remedy, show(r)).toBe(newRemedy(dir));
    expect(remedy).not.toContain("tests/a.test.ts");
  }, T);

  test("permit twin: identical 7/7 tokens pass", async () => {
    const dir = seedTs("repo");
    edit(dir, "tests/a.test.ts");
    const r = await runHook(dir, transcript({ claims: [wiring(dir, ["tests/a.test.ts"], "before=7/7 after=7/7")] }));
    expectWiringPass(r, "tests/a.test.ts");
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-942.3 — the git checks
// ---------------------------------------------------------------------------

describe("AC-STE-942.3 — git decides which kind of change counts as wiring", () => {
  test("[mutation: deleted counted as wiring] a deleted test path named in the line is refused as not wiring", async () => {
    const dir = seedTs("repo");
    git(dir, "rm", "-q", "--", "tests/a.test.ts");
    const r = await runHook(dir, transcript({ claims: [wiring(dir, ["tests/a.test.ts"])] }));
    expectNamedRefusal(r, "tests/a.test.ts", REASON_DELETED);
  }, T);

  test("an added path named like a test is refused", async () => {
    const dir = seedTs("repo");
    addFile(dir, "tests/c.test.ts");
    const r = await runHook(dir, transcript({ claims: [wiring(dir, ["tests/c.test.ts"])] }));
    expectNamedRefusal(r, "tests/c.test.ts", REASON_ADDED);
  }, T);

  test("an added helper (test tree, not named like a test) passes", async () => {
    const dir = seedTs("repo");
    addFile(dir, "tests/helpers/extra.ts");
    const r = await runHook(dir, transcript({ claims: [wiring(dir, ["tests/helpers/extra.ts"])] }));
    expectWiringPass(r, "tests/helpers/extra.ts");
  }, T);

  test("a stack with no test globs has no helpers: an added path in its test tree is refused", async () => {
    const dir = seedCargo("cargo");
    addFile(dir, "tests/helper.rs");
    const r = await runHook(dir, transcript({ claims: [wiring(dir, ["tests/helper.rs"])] }));
    expectNamedRefusal(r, "tests/helper.rs", REASON_ADDED);
  }, T);

  test("permit twin on the no-globs stack: a modified path passes", async () => {
    const dir = seedCargo("cargo");
    edit(dir, "tests/a.rs");
    const r = await runHook(dir, transcript({ claims: [wiring(dir, ["tests/a.rs"])] }));
    expectWiringPass(r, "tests/a.rs");
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-942.4 — whole tokens and repo scope
// ---------------------------------------------------------------------------

describe("AC-STE-942.4 — the line covers only what it names, in the checkout it names", () => {
  test("[mutation: substring matching] a staged path that is a substring of a named path is not covered", async () => {
    const dir = seedTs("repo");
    edit(dir, "tests/a.test.ts");
    const r = await runHook(dir, transcript({ claims: [wiring(dir, ["tests/a.test.ts.bak"])] }));
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("Refusing:");
    expect(r.stderr).not.toContain("Reminder:");
    expect(r.stderr).toContain("tests/a.test.ts");
  }, T);

  test("the refusal's own <paths> placeholder form covers nothing", async () => {
    const dir = seedTs("repo");
    edit(dir, "tests/a.test.ts");
    const echoed = `dpt-wiring-change: repo=${dir} <paths> before=<passed>/<collected> after=<passed>/<collected>`;
    const r = await runHook(dir, transcript({ claims: [echoed] }));
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("Refusing:");
  }, T);

  test("a sibling checkout's repo= covers nothing", async () => {
    const dir = seedTs("repo");
    const sibling = seedTs("sibling");
    edit(dir, "tests/a.test.ts");
    const r = await runHook(dir, transcript({ claims: [wiring(sibling, ["tests/a.test.ts"])] }));
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("Refusing:");
  }, T);

  test("a relative repo= covers nothing", async () => {
    const dir = seedTs("repo");
    edit(dir, "tests/a.test.ts");
    const r = await runHook(dir, transcript({ claims: [wiring("./repo", ["tests/a.test.ts"])] }));
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("Refusing:");
  }, T);

  test("a named wiring refusal's own denial record, appended to the transcript, covers nothing: the retry is refused again", async () => {
    const dir = seedTs("repo");
    edit(dir, "tests/a.test.ts");
    const bad = wiring(dir, ["tests/a.test.ts"], "before=5/5 after=4/4");
    const t1 = transcript({ claims: [bad] });
    const first = await runHook(dir, t1);
    expect(first.exitCode, show(first)).toBe(2);
    expect(first.stderr).toContain("tests/a.test.ts");
    // Claude Code writes a denied tool_result carrying the hook's stderr, twice.
    const record = JSON.stringify({
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: "denied1", is_error: true, content: first.stderr }] },
      toolUseResult: first.stderr,
    });
    writeFileSync(t1, readFileSync(t1, "utf-8") + record + "\n");
    const retry = await runHook(dir, t1);
    expect(retry.exitCode, show(retry)).toBe(2);
    expect(retry.stderr).toContain("Refusing:");
    expect(retry.stderr).not.toContain("Reminder:");
  }, T);

  test("a no-evidence refusal's own denial record covers nothing for a modified path either (the new Remedy text names every door)", async () => {
    const dir = seedTs("repo");
    edit(dir, "tests/a.test.ts");
    const t1 = transcript();
    const first = await runHook(dir, t1);
    expect(first.exitCode, show(first)).toBe(2);
    const record = JSON.stringify({
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: "denied2", is_error: true, content: first.stderr }] },
      toolUseResult: first.stderr,
    });
    writeFileSync(t1, readFileSync(t1, "utf-8") + record + "\n");
    const retry = await runHook(dir, t1);
    expect(retry.exitCode, show(retry)).toBe(2);
    expect(retry.stderr).toContain("Refusing:");
  }, T);

  test("permit twin: the in-scope absolute repo= covers the path", async () => {
    const dir = seedTs("repo");
    edit(dir, "tests/a.test.ts");
    const r = await runHook(dir, transcript({ claims: [wiring(dir, ["tests/a.test.ts"])] }));
    expectWiringPass(r, "tests/a.test.ts");
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-942.5 — the union per path
// ---------------------------------------------------------------------------

describe("AC-STE-942.5 — each path is graded on its own, doors unite", () => {
  const stage = (): string => {
    const dir = seedTs("repo");
    edit(dir, "tests/a.test.ts"); // covered by red-before
    edit(dir, "tests/b.test.ts"); // covered by wiring
    return dir;
  };

  test("a red-before line for one test and a wiring line for the other pass, with one Reminder naming both", async () => {
    const dir = stage();
    const r = await runHook(dir, transcript({ claims: [redBefore(dir, "tests/a.test.ts"), wiring(dir, ["tests/b.test.ts"])] }));
    expectWiringPass(r, "tests/a.test.ts", "tests/b.test.ts");
  }, T);

  test("dropping the wiring line refuses and names only the uncovered path", async () => {
    const dir = stage();
    const r = await runHook(dir, transcript({ claims: [redBefore(dir, "tests/a.test.ts")] }));
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("Refusing:");
    expect(r.stderr).toContain("tests/b.test.ts");
    expect(r.stderr, show(r)).not.toContain("tests/a.test.ts");
  }, T);

  test("dropping the red-before line refuses and names only the uncovered path", async () => {
    const dir = stage();
    const r = await runHook(dir, transcript({ claims: [wiring(dir, ["tests/b.test.ts"])] }));
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("Refusing:");
    expect(r.stderr).toContain("tests/a.test.ts");
    expect(r.stderr, show(r)).not.toContain("tests/b.test.ts");
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-942.6 — the no-evidence refusal names every door
// ---------------------------------------------------------------------------

describe("AC-STE-942.6 — the no-evidence refusal names every door with this checkout's repo=", () => {
  test("names the /tdd door, the red-before line and each new door in its exact form", async () => {
    const dir = seedTs("repo");
    edit(dir, "tests/a.test.ts");
    const r = await runHook(dir, transcript());
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("dev-process-toolkit:tdd");
    expect(r.stderr).toContain(`dpt-red-before-proof: repo=${dir} <paths>`);
    expect(r.stderr).toContain(
      `dpt-wiring-change: repo=${dir} <paths> before=<passed>/<collected> after=<passed>/<collected>`,
    );
    expect(r.stderr).toContain(`dpt-test-retired: repo=${dir}`);
    expect(r.stderr).toContain(`dpt-mutation-proof: repo=${dir}`);
  }, T);

  test("the Remedy line for a modified path is the exact text, on one line", async () => {
    const dir = seedTs("repo");
    edit(dir, "tests/a.test.ts");
    const r = await runHook(dir, transcript());
    expect(r.exitCode, show(r)).toBe(2);
    const remedy = r.stderr.split("\n").find((l) => l.startsWith("Remedy:")) ?? "";
    expect(remedy, show(r)).toBe(newRemedy(dir));
  }, T);

  test("a newly added test file as the only staged test path: the refusal still carries the full line", async () => {
    const dir = seedTs("repo");
    addFile(dir, "tests/c.test.ts");
    const r = await runHook(dir, transcript());
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("tests/c.test.ts");
    const remedy = r.stderr.split("\n").find((l) => l.startsWith("Remedy:")) ?? "";
    expect(remedy, show(r)).toBe(newRemedy(dir));
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-942.7 — a worker's own tool-call line counts; /tdd leaves output unchanged
// ---------------------------------------------------------------------------

describe("AC-STE-942.7 — a line echoed from a Bash tool call counts", () => {
  test("the wiring line in a Bash tool call's command opens the door", async () => {
    const dir = seedTs("repo");
    edit(dir, "tests/a.test.ts");
    const r = await runHook(dir, transcript({ bash: [wiring(dir, ["tests/a.test.ts"])] }));
    expectWiringPass(r, "tests/a.test.ts");
  }, T);

  test("with the /tdd run present, exit code and output are the same with or without a wiring line", async () => {
    const dir = seedTs("repo");
    edit(dir, "tests/a.test.ts");
    const alone = await runHook(dir, transcript({ tdd: true }));
    const both = await runHook(dir, transcript({ tdd: true, claims: [wiring(dir, ["tests/a.test.ts"])] }));
    expect(alone.exitCode, show(alone)).toBe(0);
    expect(both.exitCode, show(both)).toBe(alone.exitCode);
    expect(both.stderr).toBe(alone.stderr);
    expect(both.stdout).toBe(alone.stdout);
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-942.8 — the merge door counts a new door as covered
// ---------------------------------------------------------------------------

describe("AC-STE-942.8 — the merge door treats a wiring-covered path as covered", () => {
  function mergeRepo(): string {
    const dir = join(tmpRoot, "merge");
    mkdirSync(dir, { recursive: true });
    git(dir, "init", "-q", "-b", "main");
    put(dir, "package.json", '{"name":"fixture","version":"0.0.0","private":true}\n');
    put(dir, "src/c.ts", "// c base\n");
    put(dir, "tests/k.test.ts", "// k base\n");
    put(dir, "tests/m.test.ts", body("m"));
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "base");
    git(dir, "checkout", "-q", "-b", "feature");
    put(dir, "src/c.ts", "// c feature\n");
    put(dir, "tests/k.test.ts", "// k feature\n");
    git(dir, "commit", "-qam", "feature work");
    git(dir, "checkout", "-q", "main");
    put(dir, "src/c.ts", "// c main\n");
    put(dir, "tests/k.test.ts", "// k main\n");
    git(dir, "commit", "-qam", "main work");
    git(dir, "checkout", "-q", "feature");
    Bun.spawnSync(["git", "merge", "--no-ff", "--no-commit", "main"], { cwd: dir, env: gitEnv, stdout: "pipe", stderr: "pipe" });
    put(dir, "tests/k.test.ts", "// k resolved by hand\n");
    put(dir, "src/c.ts", "// c resolved by hand\n");
    put(dir, "tests/m.test.ts", readFileSync(join(dir, "tests/m.test.ts"), "utf-8") + "// hand edit\n");
    git(dir, "add", "--", "tests/k.test.ts", "src/c.ts", "tests/m.test.ts");
    return dir;
  }

  test("control: with no evidence at all the merge commit is refused", async () => {
    const dir = mergeRepo();
    const r = await runHook(dir, transcript(), "git commit -m 'merge main'");
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("Refusing:");
  }, T);

  test("a wiring line covering the graded paths passes the merge commit loudly, as a red-before line does", async () => {
    const dir = mergeRepo();
    const r = await runHook(
      dir,
      transcript({ claims: [wiring(dir, ["tests/k.test.ts", "tests/m.test.ts"])] }),
      "git commit -m 'merge main'",
    );
    expectWiringPass(r, "tests/k.test.ts", "tests/m.test.ts");
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-942.10 — docs
// ---------------------------------------------------------------------------

function tddHookSection(): string {
  const doc = readFileSync(HOOKS_REFERENCE, "utf-8");
  const start = doc.indexOf("### pre-commit-tdd-orchestrator");
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = doc.slice(start + 1);
  const next = rest.search(/\n#{2,3} /);
  return next === -1 ? rest : rest.slice(0, next);
}

describe("AC-STE-942.10 — docs state the door, its git checks and what stays a recorded claim", () => {
  test("hooks-reference documents the marker, the git checks, the line checks and the Reminder", () => {
    const s = tddHookSection();
    expect(s).toContain("dpt-wiring-change:");
    expect(s).toMatch(/before=<passed>\/<collected>/);
    expect(s).toMatch(/modified or renamed/i);
    expect(s).toMatch(/helper/i);
    expect(s).toMatch(/deleted/i);
  });

  test("hooks-reference states the self-discipline threat model and that a worker's own tool-call line counts", () => {
    const s = tddHookSection();
    expect(s).toMatch(/self-discipline/i);
    expect(s).toMatch(/recorded claim/i);
    expect(s).toMatch(/same ids|same test ids/i);
    expect(s).toMatch(/tool[- ]call/i);
    expect(s).toMatch(/own line|worker's own|own tool/i);
  });

  test("honored-contracts documents the door and the recorded-claim limit", () => {
    const doc = readFileSync(HONORED, "utf-8");
    expect(doc).toContain("dpt-wiring-change:");
    expect(doc).toMatch(/self-discipline/i);
    expect(doc).toMatch(/recorded claim/i);
  });
});

// ---------------------------------------------------------------------------
// Unit tests — the shared door module
// ---------------------------------------------------------------------------

describe("door module — gradeWiringClaim", () => {
  const mod = { status: "M", helper: false };
  const claim = (paths: string, tail = "before=5/5 after=5/5"): string => ` ${paths} ${tail}`;

  test("the marker is the literal documented one", () => {
    expect(WIRING_MARKER).toBe("dpt-wiring-change:");
  });

  test("a modified path named as a whole token with equal full counts is ok", () => {
    expect(gradeWiringClaim(claim("tests/a.test.ts"), "tests/a.test.ts", mod)).toEqual({ named: true, ok: true, reason: null });
  });

  test("a renamed path is ok", () => {
    expect(gradeWiringClaim(claim("tests/a.test.ts"), "tests/a.test.ts", { status: "R", helper: false }).ok).toBe(true);
  });

  test("[mutation: substring matching] a path that is a substring of a named path is not named", () => {
    const g = gradeWiringClaim(claim("tests/a.test.ts.bak"), "tests/a.test.ts", mod);
    expect(g.named).toBe(false);
    expect(g.ok).toBe(false);
  });

  test("the <paths> placeholder names nothing", () => {
    const g = gradeWiringClaim(" <paths> before=<passed>/<collected> after=<passed>/<collected>", "tests/a.test.ts", mod);
    expect(g.named).toBe(false);
    expect(g.ok).toBe(false);
  });

  test("backticks around a path do not stop it being a whole token", () => {
    expect(gradeWiringClaim(" `tests/a.test.ts` before=5/5 after=5/5", "tests/a.test.ts", mod).ok).toBe(true);
  });

  test("[mutation: before/after equality] differing counts are named but not ok, with a reason", () => {
    const g = gradeWiringClaim(claim("tests/a.test.ts", "before=5/5 after=6/6"), "tests/a.test.ts", mod);
    expect(g.named).toBe(true);
    expect(g.ok).toBe(false);
    expect(g.reason).toMatch(REASON_DIFFER);
  });

  test("passed below collected is not ok", () => {
    const g = gradeWiringClaim(claim("tests/a.test.ts", "before=4/5 after=4/5"), "tests/a.test.ts", mod);
    expect(g.named).toBe(true);
    expect(g.ok).toBe(false);
    expect(g.reason).toMatch(REASON_BELOW);
  });

  test("collected 0 is not ok", () => {
    const g = gradeWiringClaim(claim("tests/a.test.ts", "before=0/0 after=0/0"), "tests/a.test.ts", mod);
    expect(g.named).toBe(true);
    expect(g.ok).toBe(false);
    expect(g.reason).toMatch(REASON_ZERO);
  });

  test("a missing token is not ok, for each token", () => {
    for (const tail of ["before=5/5", "after=5/5", ""]) {
      const g = gradeWiringClaim(claim("tests/a.test.ts", tail), "tests/a.test.ts", mod);
      expect(g.named, tail).toBe(true);
      expect(g.ok, tail).toBe(false);
      expect(g.reason, tail).toMatch(REASON_MISSING);
    }
  });

  test("[mutation: deleted counted as wiring] a deleted path is not ok", () => {
    const g = gradeWiringClaim(claim("tests/a.test.ts"), "tests/a.test.ts", { status: "D", helper: false });
    expect(g.named).toBe(true);
    expect(g.ok).toBe(false);
    expect(g.reason).toMatch(REASON_DELETED);
  });

  test("an added path is ok only as a helper", () => {
    const asTest = gradeWiringClaim(claim("tests/c.test.ts"), "tests/c.test.ts", { status: "A", helper: false });
    expect(asTest.ok).toBe(false);
    expect(asTest.reason).toMatch(REASON_ADDED);
    expect(gradeWiringClaim(claim("tests/h.ts"), "tests/h.ts", { status: "A", helper: true }).ok).toBe(true);
  });
});

describe("door module — gatherStagedStatus", () => {
  test("reads M, A, D and R (keyed by the new path) from the staged set", async () => {
    const dir = seedTs("gather");
    edit(dir, "tests/a.test.ts");
    git(dir, "rm", "-q", "--", "tests/b.test.ts");
    addFile(dir, "tests/helpers/extra.ts");
    git(dir, "mv", "src/x.ts", "src/y.ts");
    const facts = await gatherStagedStatus(dir);
    expect(facts).not.toBeNull();
    // Amended by AC-STE-946.3: the status read also reports a rename's old path
    // as a deletion, so it covers every path the staged list can hold whatever
    // the rename setting.
    expect(Object.fromEntries(facts!)).toEqual({
      "tests/a.test.ts": "M",
      "tests/b.test.ts": "D",
      "tests/helpers/extra.ts": "A",
      "src/y.ts": "R",
      "src/x.ts": "D",
    });
  }, T);

  test("a directory that is not a repository yields null, not an empty map", async () => {
    const plain = join(tmpRoot, "plain");
    mkdirSync(plain, { recursive: true });
    expect(await gatherStagedStatus(plain)).toBeNull();
  }, T);
});

// ---------------------------------------------------------------------------
// Review round 1 (Phase 3) — the merge door sees the new doors; the Reminder
// labels every path by the door that covered it.
// ---------------------------------------------------------------------------

describe("review round 1 — STE-942", () => {
  const FRONT_DOOR = join(PLUGIN_ROOT, "adapters", "_shared", "src", "gate_receipt.ts");

  function mergeRepoForReceipt(): string {
    const dir = join(tmpRoot, "merge-r1");
    mkdirSync(dir, { recursive: true });
    git(dir, "init", "-q", "-b", "main");
    put(dir, "package.json", '{"name":"fixture","version":"0.0.0","private":true}\n');
    put(dir, "tests/k.test.ts", "// k base\n");
    put(dir, "tests/m.test.ts", body("m"));
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "base");
    git(dir, "checkout", "-q", "-b", "feature");
    put(dir, "tests/k.test.ts", "// k feature\n");
    git(dir, "commit", "-qam", "feature work");
    git(dir, "checkout", "-q", "main");
    put(dir, "tests/k.test.ts", "// k main\n");
    git(dir, "commit", "-qam", "main work");
    git(dir, "checkout", "-q", "feature");
    Bun.spawnSync(["git", "merge", "--no-ff", "--no-commit", "main"], { cwd: dir, env: gitEnv, stdout: "pipe", stderr: "pipe" });
    put(dir, "tests/k.test.ts", "// k resolved by hand\n");
    git(dir, "add", "--", "tests/k.test.ts");
    return dir;
  }

  test("AC-STE-942.8 — a stale gate receipt does not refuse a merge that a wiring line covers", async () => {
    const dir = mergeRepoForReceipt();
    const minted = Bun.spawnSync(["bun", "run", FRONT_DOOR, "gate-check", dir], {
      cwd: dir,
      env: { ...gitEnv, CLAUDE_CODE_SESSION_ID: SID },
      stdout: "pipe",
      stderr: "pipe",
    });
    const mintOut = minted.stdout.toString();
    expect(mintOut, minted.stderr.toString()).toContain("dpt-receipt: ");
    // Stage after the receipt: the receipt now vouches for another tree.
    put(dir, "tests/m.test.ts", readFileSync(join(dir, "tests/m.test.ts"), "utf-8") + "// rewired import\n");
    git(dir, "add", "--", "tests/m.test.ts");
    const records = [
      userSays("merging main"),
      JSON.stringify({
        type: "assistant",
        timestamp: PAST,
        message: { content: [{ type: "tool_use", id: "gc1", name: "Skill", input: { skill: "dev-process-toolkit:gate-check" } }] },
      }),
      JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "gc1", is_error: false }] } }),
      ...bashCall(`bun run "${FRONT_DOOR}" gate-check "${dir}"`, mintOut),
      userSays(wiring(dir, ["tests/k.test.ts", "tests/m.test.ts"])),
    ];
    const file = join(tmpRoot, `transcript-${seq++}.jsonl`);
    writeFileSync(file, records.join("\n") + "\n");
    const r = await runHook(dir, file, "git commit -m 'merge main'");
    expectWiringPass(r, "tests/k.test.ts", "tests/m.test.ts");
  }, T);

  test("AC-STE-942.5 — the Reminder labels a red-before path as red-before and a wiring path as wiring", async () => {
    const dir = seedTs("repo");
    edit(dir, "tests/a.test.ts");
    edit(dir, "tests/b.test.ts");
    const r = await runHook(dir, transcript({ claims: [redBefore(dir, "tests/a.test.ts"), wiring(dir, ["tests/b.test.ts"])] }));
    expectWiringPass(r, "tests/a.test.ts", "tests/b.test.ts");
    const reminder = r.stderr.split("\n").find((l) => l.startsWith("Reminder:")) ?? "";
    expect(reminder, show(r)).toMatch(/red-before: [^;)]*tests\/a\.test\.ts/);
    expect(reminder, show(r)).toMatch(/wiring: [^;)]*tests\/b\.test\.ts/);
  }, T);
});

// ---------------------------------------------------------------------------
// Review round 2 (Phase 3) — ordering paths the round-1 fix touched, pinned.
// ---------------------------------------------------------------------------

describe("review round 2 — door ordering", () => {
  const mutationLine = (repo: string, paths: string[], mutated: string): string =>
    `dpt-mutation-proof: repo=${repo} ${paths.join(" ")} mutated=${mutated}`;

  test("a deleted path with /tdd in the session: the result is the same with or without a red-before line naming it", async () => {
    const stage = (): string => {
      const dir = seedTs(`repo-${seq++}`);
      git(dir, "rm", "-q", "--", "tests/a.test.ts");
      put(dir, "src/x.ts", readFileSync(join(dir, "src/x.ts"), "utf-8") + "// production change\n");
      git(dir, "add", "--", "src/x.ts");
      return dir;
    };
    const d1 = stage();
    const without = await runHook(d1, transcript({ tdd: true }));
    const d2 = stage();
    const withRed = await runHook(d2, transcript({ tdd: true, claims: [redBefore(d2, "tests/a.test.ts")] }));
    expect(withRed.exitCode, show(withRed)).toBe(without.exitCode);
    expect(withRed.stderr.split(d2).join("<dir>"), show(withRed)).toBe(without.stderr.split(d1).join("<dir>"));
  }, T);

  test("AC-STE-943.4 — a red-before claim never covers a path the scope excludes (the staged deletions)", () => {
    const dir = seedTs("repo-unit");
    const file = transcript({ claims: [redBefore(dir, "tests/a.test.ts")] });
    const payload = { session_id: SID, transcript_path: file, cwd: dir } as unknown as HookPayload;
    expect(findRedBeforeProof(payload, ["tests/a.test.ts"], { targetRoot: dir, sessionRoot: dir }).found).toBe(true);
    expect(findRedBeforeProof(payload, ["tests/a.test.ts"], { targetRoot: dir, sessionRoot: dir, excludePaths: ["tests/a.test.ts"] }).found).toBe(false);
  });

  test("precedence: a path a red-before line and a wiring line both cover is credited to red-before (no new door used, no Reminder)", async () => {
    const dir = seedTs("repo");
    edit(dir, "tests/a.test.ts");
    const r = await runHook(dir, transcript({ claims: [redBefore(dir, "tests/a.test.ts"), wiring(dir, ["tests/a.test.ts"])] }));
    expect(r.exitCode, show(r)).toBe(0);
    expect(r.stderr, show(r)).not.toContain("Reminder:");
  }, T);

  test("precedence: a path a mutation line and a wiring line both cover is credited to mutation", async () => {
    const dir = seedTs("repo");
    edit(dir, "tests/a.test.ts");
    const r = await runHook(dir, transcript({ claims: [wiring(dir, ["tests/a.test.ts"]), mutationLine(dir, ["tests/a.test.ts"], "src/x.ts")] }));
    expectWiringPass(r, "tests/a.test.ts");
    const reminder = r.stderr.split("\n").find((l) => l.startsWith("Reminder:")) ?? "";
    expect(reminder, show(r)).toMatch(/mutation: [^;)]*tests\/a\.test\.ts/);
    expect(reminder, show(r)).not.toMatch(/wiring: [^;)]*tests\/a\.test\.ts/);
  }, T);

  test("a failing line's reason is not printed when another door covers the path", async () => {
    const dir = seedTs("repo");
    edit(dir, "tests/a.test.ts");
    const r = await runHook(dir, transcript({ claims: [wiring(dir, ["tests/a.test.ts"]), mutationLine(dir, ["tests/a.test.ts"], "src/nope.ts")] }));
    expectWiringPass(r, "tests/a.test.ts");
    expect(r.stderr, show(r)).not.toMatch(/is refused/);
  }, T);
});
