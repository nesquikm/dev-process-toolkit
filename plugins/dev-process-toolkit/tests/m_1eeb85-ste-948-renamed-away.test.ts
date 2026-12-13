// STE-948 (M_1eeb85) — a test renamed away from the test names is graded as a
// deletion of its old path, and a no-patterns stack keeps renames inside its
// test tree. Hook-driven tests against the SHIPPED wrapper in temp git repos,
// built from the second review's attacks (N2, N13, L2). Mutation names
// (AC-STE-948.6) are bracketed in the test titles.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
// A namespace import, so a missing export reddens only the tests that use it.
import * as doors from "../adapters/_shared/src/test_change_doors";
import { STACK_LAYOUTS } from "../adapters/_shared/src/stack_layout";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const TDD_WRAPPER = join(PLUGIN_ROOT, "templates", "hooks", "process", "pre-commit-tdd-orchestrator.sh");
const DOCS = join(PLUGIN_ROOT, "docs");

const T = 120_000;
let tmpRoot: string;
let gitEnv: Record<string, string>;

beforeEach(() => {
  tmpRoot = realpathSync(mkdtempSync(join(tmpdir(), "ste-948-")));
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

const lines = (tag: string, n = 12): string => Array.from({ length: n }, (_, i) => `// ${tag} line ${i + 1}`).join("\n") + "\n";

function seedTs(): string {
  const dir = join(tmpRoot, "repo");
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  put(dir, "package.json", '{"name":"fixture","version":"0.0.0","private":true}\n');
  put(dir, "src/x.ts", "export const x = 1;\n");
  put(dir, "src/y.ts", "export const y = 1;\n");
  put(dir, "tests/a.test.ts", lines("a"));
  put(dir, "tests/b.test.ts", lines("b"));
  put(dir, "tests/helpers/util.ts", lines("util"));
  put(dir, "specs/frs/STE-1.md", "# fr\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "base");
  return dir;
}

function editTest(dir: string, rel: string, tag: string): void {
  put(dir, rel, readFileSync(join(dir, rel), "utf-8") + `// ${tag}\n`);
  git(dir, "add", "--", rel);
}

let seq = 0;
const userSays = (text: string): string =>
  JSON.stringify({ type: "user", timestamp: new Date().toISOString(), message: { role: "user", content: text } });

function transcript(claims: string[] = []): string {
  const file = join(tmpRoot, `transcript-${seq++}.jsonl`);
  writeFileSync(file, [userSays("nothing relevant here"), ...claims.map(userSays)].join("\n") + "\n");
  return file;
}

const wiring = (repo: string, paths: string[]): string =>
  `dpt-wiring-change: repo=${repo} ${paths.join(" ")} before=5/5 after=5/5`;
const mutation = (repo: string, paths: string[], mutated: string): string =>
  `dpt-mutation-proof: repo=${repo} ${paths.join(" ")} mutated=${mutated}`;
const retired = (repo: string, paths: string[], forPaths: string): string =>
  `dpt-test-retired: repo=${repo} ${paths.join(" ")} for=${forPaths}`;
const redBefore = (repo: string, ...paths: string[]): string => `dpt-red-before-proof: repo=${repo} ${paths.join(" ")}`;

interface RunResult { exitCode: number; stdout: string; stderr: string }

async function runHook(cwd: string, transcriptPath: string): Promise<RunResult> {
  const payload = JSON.stringify({
    session_id: "ste948-session",
    transcript_path: transcriptPath,
    cwd,
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command: "git commit -m 'x'" },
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

const show = (r: RunResult): string => `exit=${r.exitCode}\n--- stderr ---\n${r.stderr}`;

function expectRefusedNaming(r: RunResult, path: string): void {
  expect(r.exitCode, show(r)).toBe(2);
  expect(r.stderr).toContain("Refusing:");
  expect(r.stderr, show(r)).toContain(path);
}

function ownLines(r: RunResult, path: string): string {
  return r.stderr.split("\n").filter((l) => l.includes(path) && !l.startsWith("Remedy:")).join("\n");
}


function seedCargo(): string {
  const dir = join(tmpRoot, "cargo");
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  put(dir, "Cargo.toml", '[package]\nname = "fixture"\nversion = "0.0.0"\n');
  put(dir, "src/lib.rs", "pub fn x() -> i32 { 1 }\n");
  put(dir, "tests/a.rs", lines("a"));
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "base");
  return dir;
}

const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

function expectPassNaming(r: RunResult, ...paths: string[]): void {
  expect(r.exitCode, show(r)).toBe(1);
  expect(count(r.stderr, "Reminder:"), show(r)).toBe(1);
  expect(r.stderr, show(r)).not.toContain("Refusing:");
  for (const p of paths) expect(r.stderr, show(r)).toContain(p);
}

const layoutOf = (id: string) => {
  const e = STACK_LAYOUTS.find((x) => x.id === id);
  if (!e) throw new Error(`no stack layout ${id}`);
  return e.layout;
};

// ---------------------------------------------------------------------------
// The status read and the test-name predicate (unit)
// ---------------------------------------------------------------------------

describe("STE-948 — the status read and the test-name predicate", () => {
  test("[mutation: out-of-names rename read as modified] a test renamed to a helper name reads as the helper added and the old test deleted", async () => {
    const dir = seedTs();
    git(dir, "mv", "tests/a.test.ts", "tests/helpers/a-old.ts");
    const isTestName = doors.testNamePredicate(layoutOf("bun"));
    const facts = await doors.gatherStagedStatus(dir, isTestName);
    expect(Object.fromEntries(facts!)).toEqual({ "tests/helpers/a-old.ts": "A", "tests/a.test.ts": "D" });
  }, T);

  test("a test renamed to another test name stays a rename", async () => {
    const dir = seedTs();
    git(dir, "mv", "tests/a.test.ts", "tests/c.test.ts");
    const facts = await doors.gatherStagedStatus(dir, doors.testNamePredicate(layoutOf("bun")));
    expect(facts!.get("tests/c.test.ts")).toBe("R");
  }, T);

  test("[mutation: no-patterns test name read from the patterns only] on a no-patterns stack a test name is any path in the test tree", () => {
    const isTestName = doors.testNamePredicate(layoutOf("cargo"));
    expect(isTestName("tests/b.rs")).toBe(true);
    expect(isTestName("tests/nested/c.rs")).toBe(true);
    expect(isTestName("src/lib.rs")).toBe(false);
  });

  test("with test name patterns, a helper in the test tree is not a test name", () => {
    const isTestName = doors.testNamePredicate(layoutOf("bun"));
    expect(isTestName("tests/a.test.ts")).toBe(true);
    expect(isTestName("tests/helpers/util.ts")).toBe(false);
  });

  test("[mutation: old path left out of the graded set] testsRenamedAway lists the old path of each test renamed to a non-test name, and only those", async () => {
    const dir = seedTs();
    git(dir, "mv", "tests/a.test.ts", "src/a-old.ts");
    git(dir, "mv", "tests/b.test.ts", "tests/c.test.ts");
    expect(await doors.testsRenamedAway(dir, doors.testNamePredicate(layoutOf("bun")))).toEqual(["tests/a.test.ts"]);
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-948.1 — renamed to a helper name in the test tree
// ---------------------------------------------------------------------------

describe("AC-STE-948.1 — a test renamed to a helper name is the deletion of its old path", () => {
  test("[mutation: old path left out of the graded set] a wiring line naming the new path is refused, naming the old path", async () => {
    const dir = seedTs();
    git(dir, "mv", "tests/a.test.ts", "tests/helpers/a-old.ts");
    const r = await runHook(dir, transcript([wiring(dir, ["tests/helpers/a-old.ts"])]));
    expectRefusedNaming(r, "tests/a.test.ts");
    expect(r.stderr).not.toContain("Reminder:");
  }, T);

  test("a wiring line naming both paths is refused: the old path is a deletion, never wiring", async () => {
    const dir = seedTs();
    git(dir, "mv", "tests/a.test.ts", "tests/helpers/a-old.ts");
    const r = await runHook(dir, transcript([wiring(dir, ["tests/a.test.ts", "tests/helpers/a-old.ts"])]));
    expectRefusedNaming(r, "tests/a.test.ts");
    expect(ownLines(r, "tests/a.test.ts")).toContain("deleted");
  }, T);

  test("a mutation line naming the new path is refused, naming the old path", async () => {
    const dir = seedTs();
    git(dir, "mv", "tests/a.test.ts", "tests/helpers/a-old.ts");
    const r = await runHook(dir, transcript([mutation(dir, ["tests/helpers/a-old.ts", "tests/a.test.ts"], "src/x.ts")]));
    expectRefusedNaming(r, "tests/a.test.ts");
    expect(r.stderr).not.toContain("Reminder:");
  }, T);

  test("control: a test renamed to another test name still passes a matching wiring line", async () => {
    const dir = seedTs();
    git(dir, "mv", "tests/a.test.ts", "tests/c.test.ts");
    const r = await runHook(dir, transcript([wiring(dir, ["tests/c.test.ts"])]));
    expectPassNaming(r, "tests/c.test.ts");
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-948.2 — renamed out of the test tree
// ---------------------------------------------------------------------------

describe("AC-STE-948.2 — a test renamed out of the test tree is graded as its old path", () => {
  test("[mutation: old path left out of the graded set] the commit is refused naming the old test path", async () => {
    const dir = seedTs();
    git(dir, "mv", "tests/a.test.ts", "src/a-old.ts");
    const r = await runHook(dir, transcript([wiring(dir, ["src/a-old.ts"])]));
    expectRefusedNaming(r, "tests/a.test.ts");
  }, T);

  test("a red-before line naming the old path does not cover it: a deleted test was never red-before", async () => {
    const dir = seedTs();
    git(dir, "mv", "tests/a.test.ts", "src/a-old.ts");
    const r = await runHook(dir, transcript([redBefore(dir, "tests/a.test.ts")]));
    expectRefusedNaming(r, "tests/a.test.ts");
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-948.3 — the retired-test door covers it
// ---------------------------------------------------------------------------

describe("AC-STE-948.3 — a retired-test line naming the old path covers it", () => {
  test("renamed out of the test tree: a retired line with a staged for= passes, the Reminder naming the old path", async () => {
    const dir = seedTs();
    git(dir, "mv", "tests/a.test.ts", "src/a-old.ts");
    editTest(dir, "tests/b.test.ts", "carries a");
    const r = await runHook(dir, transcript([retired(dir, ["tests/a.test.ts"], "tests/b.test.ts"), redBefore(dir, "tests/b.test.ts")]));
    expectPassNaming(r, "tests/a.test.ts");
  }, T);

  test("renamed to a helper: a retired line for the old path plus a wiring line for the added helper pass", async () => {
    const dir = seedTs();
    git(dir, "mv", "tests/a.test.ts", "tests/helpers/a-old.ts");
    editTest(dir, "tests/b.test.ts", "carries a");
    const r = await runHook(
      dir,
      transcript([retired(dir, ["tests/a.test.ts"], "tests/b.test.ts"), redBefore(dir, "tests/b.test.ts"), wiring(dir, ["tests/helpers/a-old.ts"])]),
    );
    expectPassNaming(r, "tests/a.test.ts");
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-948.4 — a stack with no test name patterns
// ---------------------------------------------------------------------------

describe("AC-STE-948.4 — a no-patterns stack keeps renames inside its test tree", () => {
  test("[mutation: no-patterns test name read from the patterns only] tests/a.rs renamed to tests/b.rs passes a matching wiring line", async () => {
    const dir = seedCargo();
    git(dir, "mv", "tests/a.rs", "tests/b.rs");
    const r = await runHook(dir, transcript([wiring(dir, ["tests/b.rs"])]));
    expectPassNaming(r, "tests/b.rs");
    expect(r.stderr).not.toContain("not wiring");
  }, T);

  test("a rename from the test tree to outside it is refused, naming the old path", async () => {
    const dir = seedCargo();
    git(dir, "mv", "tests/a.rs", "src/a_old.rs");
    const r = await runHook(dir, transcript([wiring(dir, ["src/a_old.rs"])]));
    expectRefusedNaming(r, "tests/a.rs");
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-948.5 — the mutation door's recorded claim, in the docs
// ---------------------------------------------------------------------------

describe("AC-STE-948.5 — hooks reference", () => {
  test("the mutation door's 'What stays a recorded claim' names the two unchecked facts", () => {
    const text = readFileSync(join(DOCS, "hooks-reference.md"), "utf-8");
    const start = text.indexOf("- **The mutation door:**");
    expect(start).toBeGreaterThan(-1);
    const section = text.slice(start, text.indexOf("\n- **", start + 10));
    const claim = section.split("\n").find((l) => l.includes("**What stays a recorded claim.**"));
    expect(claim).toBeDefined();
    expect(claim!).toContain("exercises the `mutated=` file");
    expect(claim!).toContain("the code under test is unchanged");
  });
});
