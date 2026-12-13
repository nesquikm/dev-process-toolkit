// STE-946 (M_1eeb85) — the test-change doors grade only tests and read renames
// as git staged them. Hook-driven tests against the SHIPPED wrapper in temp git
// repos, built from an independent review's attack cases. Mutation names
// (AC-STE-946.7) are bracketed in the test titles.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { doorStatus, gradeWiringClaim } from "../adapters/_shared/src/test_change_doors";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const TDD_WRAPPER = join(PLUGIN_ROOT, "templates", "hooks", "process", "pre-commit-tdd-orchestrator.sh");
const DOCS = join(PLUGIN_ROOT, "docs");

const T = 120_000;
let tmpRoot: string;
let gitEnv: Record<string, string>;

beforeEach(() => {
  tmpRoot = realpathSync(mkdtempSync(join(tmpdir(), "ste-946-")));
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
    session_id: "ste946-session",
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

// ---------------------------------------------------------------------------
// AC-STE-946.1 — tests only
// ---------------------------------------------------------------------------

describe("AC-STE-946.1 — an FR file is not covered by a door line", () => {
  test("[mutation: grading a non-test path] a new FR named on a wiring line is refused", async () => {
    const dir = seedTs();
    put(dir, "specs/frs/STE-2.md", "# new fr\n");
    git(dir, "add", "--", "specs/frs/STE-2.md");
    editTest(dir, "tests/b.test.ts", "w");
    const r = await runHook(dir, transcript([wiring(dir, ["specs/frs/STE-2.md", "tests/b.test.ts"])]));
    expectRefusedNaming(r, "specs/frs/STE-2.md");
  }, T);

  test("a new FR named on a mutation line is refused", async () => {
    const dir = seedTs();
    put(dir, "specs/frs/STE-2.md", "# new fr\n");
    git(dir, "add", "--", "specs/frs/STE-2.md");
    editTest(dir, "tests/b.test.ts", "w");
    const r = await runHook(dir, transcript([mutation(dir, ["specs/frs/STE-2.md", "tests/b.test.ts"], "src/x.ts")]));
    expectRefusedNaming(r, "specs/frs/STE-2.md");
  }, T);

  test("a deleted FR named on a retired line is refused", async () => {
    const dir = seedTs();
    git(dir, "rm", "-q", "--", "specs/frs/STE-1.md");
    put(dir, "src/x.ts", "export const x = 2;\n");
    git(dir, "add", "--", "src/x.ts");
    const r = await runHook(dir, transcript([retired(dir, ["specs/frs/STE-1.md"], "src/x.ts")]));
    expectRefusedNaming(r, "specs/frs/STE-1.md");
  }, T);

  test("forbid twin: the same FR covered by a red-before line is not refused for it", async () => {
    const dir = seedTs();
    put(dir, "specs/frs/STE-2.md", "# new fr\n");
    git(dir, "add", "--", "specs/frs/STE-2.md");
    const r = await runHook(dir, transcript([redBefore(dir, "specs/frs/STE-2.md")]));
    expect(r.exitCode, show(r)).not.toBe(2);
    expect(r.stderr).not.toContain("Refusing:");
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-946.2 — a rename from a non-test path is an added path
// ---------------------------------------------------------------------------

describe("AC-STE-946.2 — a rename whose old path is not named like a test", () => {
  test("[mutation: old-non-test rename read as modified] a helper renamed into a test and named on a wiring line is refused as added", async () => {
    const dir = seedTs();
    git(dir, "mv", "tests/helpers/util.ts", "tests/c.test.ts");
    put(dir, "tests/c.test.ts", readFileSync(join(dir, "tests/c.test.ts"), "utf-8") + "test('new', () => expect(1).toBe(2));\n");
    git(dir, "add", "--", "tests/c.test.ts");
    const r = await runHook(dir, transcript([wiring(dir, ["tests/c.test.ts"])]));
    expectRefusedNaming(r, "tests/c.test.ts");
    expect(ownLines(r, "tests/c.test.ts"), show(r)).toMatch(/added/i);
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-946.3 — diff.renames=false; a missing status covers nothing
// ---------------------------------------------------------------------------

describe("AC-STE-946.3 — diff.renames=false and missing statuses", () => {
  test("a test renamed away is a deleted path: a red-before line naming it does not cover it", async () => {
    const dir = seedTs();
    git(dir, "config", "diff.renames", "false");
    git(dir, "mv", "tests/a.test.ts", "tests/z.test.ts");
    editTest(dir, "tests/z.test.ts", "more");
    const r = await runHook(dir, transcript([redBefore(dir, "tests/a.test.ts", "tests/z.test.ts")]));
    expectRefusedNaming(r, "tests/a.test.ts");
    expect(r.stderr, show(r)).toContain("dpt-test-retired:");
  }, T);

  test("a test renamed away is refused on a wiring line", async () => {
    const dir = seedTs();
    git(dir, "config", "diff.renames", "false");
    git(dir, "mv", "tests/a.test.ts", "tests/z.test.ts");
    const r = await runHook(dir, transcript([wiring(dir, ["tests/a.test.ts", "tests/z.test.ts"])]));
    expectRefusedNaming(r, "tests/a.test.ts");
  }, T);

  // Hand fix after a not-load-bearing halt (AC-STE-946.7): the hook's staged list
  // and its status read come from one index, and the status read also records
  // each rename's old path as a deletion, so no hook-driven fixture can make a
  // graded path vanish from the status map. The guard is defensive; it is pinned
  // here as a unit test of the helper that applies it.
  test("[mutation: missing status defaults to modified] a path the status map lacks gets no door status, never \"M\"", () => {
    const status = new Map<string, string>([["tests/a.test.ts", "M"]]);
    expect(doorStatus(status, "tests/a.test.ts")).toBe("M");
    expect(doorStatus(status, "tests/missing.test.ts")).not.toBe("M");
    expect(doorStatus(status, "tests/missing.test.ts")).toBe("?");
    expect(gradeWiringClaim("tests/missing.test.ts before=5/5 after=5/5", "tests/missing.test.ts", { status: doorStatus(status, "tests/missing.test.ts"), helper: false }).ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// AC-STE-946.4 — retired for= targets
// ---------------------------------------------------------------------------

describe("AC-STE-946.4 — retired for= targets", () => {
  test("[mutation: for= path retired by another line accepted] two tests retiring each other are refused", async () => {
    const dir = seedTs();
    git(dir, "rm", "-q", "--", "tests/a.test.ts", "tests/b.test.ts");
    const r = await runHook(
      dir,
      transcript([retired(dir, ["tests/a.test.ts"], "tests/b.test.ts"), retired(dir, ["tests/b.test.ts"], "tests/a.test.ts")]),
    );
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("Refusing:");
    expect(r.stderr).not.toContain("Reminder:");
  }, T);

  test("a for= path that is a README is refused", async () => {
    const dir = seedTs();
    git(dir, "rm", "-q", "--", "tests/a.test.ts");
    put(dir, "README.md", "x\n");
    git(dir, "add", "--", "README.md");
    const r = await runHook(dir, transcript([retired(dir, ["tests/a.test.ts"], "README.md")]));
    expectRefusedNaming(r, "tests/a.test.ts");
    expect(r.stderr).not.toContain("Reminder:");
  }, T);

  test("permit twin: a staged source file as for= still passes", async () => {
    const dir = seedTs();
    git(dir, "rm", "-q", "--", "tests/a.test.ts");
    put(dir, "src/x.ts", "export const x = 2;\n");
    git(dir, "add", "--", "src/x.ts");
    const r = await runHook(dir, transcript([retired(dir, ["tests/a.test.ts"], "src/x.ts")]));
    expect(r.exitCode, show(r)).toBe(1);
    expect(r.stderr).not.toContain("Refusing:");
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-946.5 — mutation index flags
// ---------------------------------------------------------------------------

describe("AC-STE-946.5 — mutated= files hidden by an index flag", () => {
  for (const flag of ["--assume-unchanged", "--skip-worktree"]) {
    test(`a mutated= file marked ${flag.slice(2)} is refused`, async () => {
      const dir = seedTs();
      editTest(dir, "tests/a.test.ts", "stronger");
      git(dir, "update-index", flag, "src/x.ts");
      put(dir, "src/x.ts", "export const x = 999;\n");
      const r = await runHook(dir, transcript([mutation(dir, ["tests/a.test.ts"], "src/x.ts")]));
      expectRefusedNaming(r, "src/x.ts");
      expect(r.stderr).not.toContain("Reminder:");
    }, T);
  }

  test("permit twin: an unflagged clean mutated= file passes", async () => {
    const dir = seedTs();
    editTest(dir, "tests/a.test.ts", "stronger");
    const r = await runHook(dir, transcript([mutation(dir, ["tests/a.test.ts"], "src/x.ts")]));
    expect(r.exitCode, show(r)).toBe(1);
    expect(r.stderr).not.toContain("Refusing:");
  }, T);

  test("hooks-reference says git does not check the covered test exercises the mutated= file", () => {
    const doc = readFileSync(join(DOCS, "hooks-reference.md"), "utf-8");
    const start = doc.indexOf("### pre-commit-tdd-orchestrator");
    expect(start).toBeGreaterThanOrEqual(0);
    const rest = doc.slice(start + 1);
    const next = rest.search(/\n#{2,3} /);
    const s = next === -1 ? rest : rest.slice(0, next);
    expect(s).toMatch(/assume-unchanged/i);
    expect(s).toMatch(/skip-worktree/i);
    expect(s).toMatch(/(not|never)[^\n.]*check[^\n.]*exercis|exercis[^\n.]*(not|never)[^\n.]*check/i);
  });
});

// ---------------------------------------------------------------------------
// AC-STE-946.6 — docs
// ---------------------------------------------------------------------------

describe("AC-STE-946.6 — docs", () => {
  test("workflow-overview names the /tdd run, the red-before line, the three new lines and the deletion rule", () => {
    const doc = readFileSync(join(DOCS, "workflow-overview.md"), "utf-8");
    const hook = doc.split("\n").filter((l) => l.includes("pre-commit-tdd-orchestrator")).join("\n");
    expect(hook).toContain("dpt-red-before-proof:");
    for (const marker of ["dpt-wiring-change:", "dpt-test-retired:", "dpt-mutation-proof:"]) {
      expect(doc, `workflow-overview.md names ${marker}`).toContain(marker);
    }
    expect(doc).toMatch(/red-before[^\n]*deleted|deleted[^\n]*red-before/i);
  });

  test("honored-contracts numbers the five forms in order, no ordinal repeated", () => {
    const doc = readFileSync(join(DOCS, "honored-contracts.md"), "utf-8");
    const ord = (re: RegExp): number[] => [...doc.matchAll(re)].map((m) => m.index ?? -1);
    const third = ord(/\bA third (form|line)\b/g);
    const fourth = ord(/\bA fourth (form|line)\b/g);
    const fifth = ord(/\bA fifth (form|line)\b/g);
    expect(third.length, "one 'third' form").toBe(1);
    expect(fourth.length, "one 'fourth' form").toBe(1);
    expect(fifth.length, "one 'fifth' form").toBe(1);
    expect(third[0]).toBeLessThan(fourth[0]!);
    expect(fourth[0]).toBeLessThan(fifth[0]!);
    // the wiring form is third, the retired line fourth, the mutation form fifth
    expect(doc.indexOf("dpt-wiring-change:")).toBeLessThan(third[0]! + 400);
    expect(doc.slice(fourth[0], fourth[0]! + 200)).toContain("dpt-test-retired:");
    expect(doc.slice(fifth[0], fifth[0]! + 200)).toContain("dpt-mutation-proof:");
  });
});
