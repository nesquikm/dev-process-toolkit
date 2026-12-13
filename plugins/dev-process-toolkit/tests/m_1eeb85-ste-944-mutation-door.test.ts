// STE-944 (M_1eeb85) — mutation door: `dpt-mutation-proof: repo=<root> <paths> mutated=<src>[,<src>]`.
// Hook-driven temp git repos; mutation names (AC-STE-944.4) are bracketed in titles.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const TDD_WRAPPER = join(PLUGIN_ROOT, "templates", "hooks", "process", "pre-commit-tdd-orchestrator.sh");
const HOOKS_REFERENCE = join(PLUGIN_ROOT, "docs", "hooks-reference.md");
const HONORED = join(PLUGIN_ROOT, "docs", "honored-contracts.md");

const T = 120_000;
const SID = "ste944-session";

let tmpRoot: string;
let gitEnv: Record<string, string>;

beforeEach(() => {
  tmpRoot = realpathSync(mkdtempSync(join(tmpdir(), "ste-944-mutation-door-")));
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

function put(dir: string, rel: string, content: string | Uint8Array): void {
  const full = join(dir, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

const lines = (tag: string, n = 12): string => Array.from({ length: n }, (_, i) => `// ${tag} line ${i + 1}`).join("\n") + "\n";

/** A TypeScript repo: tests/a.test.ts, tests/b.test.ts, src/x.ts, src/y.ts, one base commit. */
function seedTs(name: string): string {
  const dir = join(tmpRoot, name);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  put(dir, "package.json", '{"name":"fixture","version":"0.0.0","private":true}\n');
  put(dir, "src/x.ts", "export const x = 1;\n");
  put(dir, "src/y.ts", "export const y = 1;\n");
  put(dir, "tests/a.test.ts", lines("a"));
  put(dir, "tests/b.test.ts", lines("b"));
  put(dir, "tests/.placeholder.test.ts", "// Bun zero-match workaround\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "base");
  return dir;
}

function stageSrc(dir: string, rel = "src/x.ts"): void {
  put(dir, rel, readFileSync(join(dir, rel), "utf-8") + "// production change\n");
  git(dir, "add", "--", rel);
}

function remove(dir: string, rel: string): void {
  git(dir, "rm", "-q", "--", rel);
}

/** Keep the first `keep` lines of a 12-line file: removals only. */
function trim(dir: string, rel: string, keep = 6): void {
  put(dir, rel, lines(rel.includes("b.test") ? "b" : "a", keep));
  git(dir, "add", "--", rel);
}

function trimAndAdd(dir: string, rel: string): void {
  put(dir, rel, lines("a", 6) + "// a brand new line\n");
  git(dir, "add", "--", rel);
}

function makeBinary(dir: string, rel: string): void {
  put(dir, rel, new Uint8Array([0, 1, 2, 3, 0, 255, 254, 0, 9, 9]));
  git(dir, "add", "--", rel);
}

function addFile(dir: string, rel: string): void {
  put(dir, rel, lines("new"));
  git(dir, "add", "--", rel);
}

// ---------------------------------------------------------------------------
// Transcripts and claims
// ---------------------------------------------------------------------------

let seq = 0;

const userSays = (text: string): string =>
  JSON.stringify({ type: "user", timestamp: new Date().toISOString(), message: { role: "user", content: text } });

function transcript(claims: string[] = []): string {
  const records: string[] = [userSays("nothing relevant here")];
  for (const c of claims) records.push(userSays(c));
  const file = join(tmpRoot, `transcript-${seq++}.jsonl`);
  writeFileSync(file, records.join("\n") + "\n");
  return file;
}


const mutation = (repo: string | null, paths: string[], mutated: string[] | null): string =>
  `dpt-mutation-proof: ${repo === null ? "" : `repo=${repo} `}${paths.join(" ")}${mutated === null ? "" : ` mutated=${mutated.join(",")}`}`;

interface RunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

async function runHook(cwd: string, transcriptPath: string): Promise<RunResult> {
  const payload = JSON.stringify({
    session_id: SID,
    transcript_path: transcriptPath,
    cwd,
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command: "git commit -m 'strengthen'" },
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

function strengthen(dir: string, rel = "tests/a.test.ts"): void {
  put(dir, rel, readFileSync(join(dir, rel), "utf-8") + "// stronger assertion\n");
  git(dir, "add", "--", rel);
}

function expectMutationPass(r: RunResult, ...paths: string[]): void {
  expect(r.exitCode, show(r)).toBe(1);
  expect(count(r.stderr, "Reminder:"), show(r)).toBe(1);
  expect(r.stderr).not.toContain("Refusing:");
  expect(r.stderr, show(r)).toMatch(/mutation/i);
  for (const p of paths) expect(r.stderr, show(r)).toContain(p);
}

/** Refusal: exit 2, and a non-Remedy stderr line names `named` and carries the reason. */
function expectNamedRefusal(r: RunResult, named: string[], reason: RegExp): void {
  expect(r.exitCode, show(r)).toBe(2);
  expect(r.stderr).toContain("Refusing:");
  expect(r.stderr).not.toContain("Reminder:");
  // The generic "no TDD evidence" line is what an unrecognised line gets today; it is not a reason.
  const own = r.stderr.split("\n").filter((l) => !l.startsWith("Remedy:") && !l.includes("no TDD evidence"));
  const text = own.join("\n");
  for (const n of named) expect(text, show(r)).toContain(n);
  expect(text, show(r)).toMatch(reason);
}

const REASON_STAGED = /\bstaged\b|\bindex\b/i;
const REASON_DIRTY = /unstaged|working tree|dirty|uncommitted/i;
const REASON_UNTRACKED = /not tracked|untracked/i;
const REASON_TEST = /test file|is a test|not a source/i;
const REASON_NONSOURCE = /not a source|source file/i;
const REASON_MISSING = /mutated=[^\n]*(missing|absent)|(missing|absent)[^\n]*mutated=/i;
const REASON_DELETED = /deleted|deletion/i;

describe("AC-STE-944.1 — a clean, tracked, unstaged mutated source file passes", () => {
  test("a modified test path passes with one Reminder naming the path and mutation", async () => {
    const dir = seedTs("repo");
    strengthen(dir);
    const r = await runHook(dir, transcript([mutation(dir, ["tests/a.test.ts"], ["src/x.ts"])]));
    expectMutationPass(r, "tests/a.test.ts");
  }, T);

  test("an added test path passes", async () => {
    const dir = seedTs("repo");
    addFile(dir, "tests/c.test.ts");
    const r = await runHook(dir, transcript([mutation(dir, ["tests/c.test.ts"], ["src/x.ts"])]));
    expectMutationPass(r, "tests/c.test.ts");
  }, T);

  test("several mutated= files, all clean, pass", async () => {
    const dir = seedTs("repo");
    strengthen(dir);
    const r = await runHook(dir, transcript([mutation(dir, ["tests/a.test.ts"], ["src/x.ts", "src/y.ts"])]));
    expectMutationPass(r, "tests/a.test.ts");
  }, T);

  test("forbid twin: the same change with no line is refused", async () => {
    const dir = seedTs("repo");
    strengthen(dir);
    const r = await runHook(dir, transcript());
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("Refusing:");
  }, T);

  test("a sibling checkout's repo= covers nothing", async () => {
    const dir = seedTs("repo");
    const sibling = seedTs("sibling");
    strengthen(dir);
    const r = await runHook(dir, transcript([mutation(sibling, ["tests/a.test.ts"], ["src/x.ts"])]));
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("Refusing:");
  }, T);
});

describe("AC-STE-944.2 — the line is refused by name on a bad mutated= file", () => {
  test("a mutated file staged in this commit is refused", async () => {
    const dir = seedTs("repo");
    strengthen(dir);
    stageSrc(dir, "src/x.ts");
    const r = await runHook(dir, transcript([mutation(dir, ["tests/a.test.ts"], ["src/x.ts"])]));
    expectNamedRefusal(r, ["src/x.ts"], REASON_STAGED);
  }, T);

  test("a mutated file with an unstaged content change is refused", async () => {
    const dir = seedTs("repo");
    strengthen(dir);
    put(dir, "src/x.ts", "export const x = 2;\n");
    const r = await runHook(dir, transcript([mutation(dir, ["tests/a.test.ts"], ["src/x.ts"])]));
    expectNamedRefusal(r, ["src/x.ts"], REASON_DIRTY);
  }, T);

  test("a mutated file with an unstaged mode change is refused", async () => {
    const dir = seedTs("repo");
    strengthen(dir);
    chmodSync(join(dir, "src/x.ts"), 0o755);
    const r = await runHook(dir, transcript([mutation(dir, ["tests/a.test.ts"], ["src/x.ts"])]));
    expectNamedRefusal(r, ["src/x.ts"], REASON_DIRTY);
  }, T);

  test("a mutated file deleted in the working tree is refused", async () => {
    const dir = seedTs("repo");
    strengthen(dir);
    rmSync(join(dir, "src/x.ts"));
    const r = await runHook(dir, transcript([mutation(dir, ["tests/a.test.ts"], ["src/x.ts"])]));
    expectNamedRefusal(r, ["src/x.ts"], REASON_DIRTY);
  }, T);

  test("a mutated file not tracked at HEAD is refused", async () => {
    const dir = seedTs("repo");
    strengthen(dir);
    put(dir, "src/z.ts", "export const z = 1;\n");
    const r = await runHook(dir, transcript([mutation(dir, ["tests/a.test.ts"], ["src/z.ts"])]));
    expectNamedRefusal(r, ["src/z.ts"], REASON_UNTRACKED);
  }, T);

  test("a mutated file that is a test file is refused", async () => {
    const dir = seedTs("repo");
    strengthen(dir);
    const r = await runHook(dir, transcript([mutation(dir, ["tests/a.test.ts"], ["tests/b.test.ts"])]));
    expectNamedRefusal(r, ["tests/b.test.ts"], REASON_TEST);
  }, T);

  test("a mutated file that is not a source file of the stack is refused", async () => {
    const dir = seedTs("repo");
    strengthen(dir);
    const r = await runHook(dir, transcript([mutation(dir, ["tests/a.test.ts"], ["package.json"])]));
    expectNamedRefusal(r, ["package.json"], REASON_NONSOURCE);
  }, T);

  test("a line with no mutated= token is refused", async () => {
    const dir = seedTs("repo");
    strengthen(dir);
    const r = await runHook(dir, transcript([mutation(dir, ["tests/a.test.ts"], null)]));
    expectNamedRefusal(r, ["tests/a.test.ts"], REASON_MISSING);
  }, T);

  test("one bad file among several refuses the line", async () => {
    const dir = seedTs("repo");
    strengthen(dir);
    put(dir, "src/y.ts", "export const y = 2;\n");
    const r = await runHook(dir, transcript([mutation(dir, ["tests/a.test.ts"], ["src/x.ts", "src/y.ts"])]));
    expectNamedRefusal(r, ["src/y.ts"], REASON_DIRTY);
  }, T);
});

describe("AC-STE-944.3 — a deleted test path named in the line is refused", () => {
  test("deleting a test while naming it on a mutation line is refused", async () => {
    const dir = seedTs("repo");
    remove(dir, "tests/a.test.ts");
    const r = await runHook(dir, transcript([mutation(dir, ["tests/a.test.ts"], ["src/x.ts"])]));
    expectNamedRefusal(r, ["tests/a.test.ts"], REASON_DELETED);
  }, T);
});

describe("AC-STE-944.4 — each mutation reddens a named test", () => {
  test("[mutation: drop the index check] a staged mutated file is refused, not passed", async () => {
    const dir = seedTs("repo");
    strengthen(dir);
    stageSrc(dir, "src/y.ts");
    const r = await runHook(dir, transcript([mutation(dir, ["tests/a.test.ts"], ["src/y.ts"])]));
    expectNamedRefusal(r, ["src/y.ts"], REASON_STAGED);
  }, T);

  test("[mutation: drop the working-tree check] a dirty mutated file is refused, not passed", async () => {
    const dir = seedTs("repo");
    strengthen(dir);
    put(dir, "src/y.ts", "export const y = 99;\n");
    const r = await runHook(dir, transcript([mutation(dir, ["tests/a.test.ts"], ["src/y.ts"])]));
    expectNamedRefusal(r, ["src/y.ts"], REASON_DIRTY);
  }, T);

  test("[mutation: accept a test file as mutated=] a test file as mutated= is refused, not passed", async () => {
    const dir = seedTs("repo");
    strengthen(dir);
    const r = await runHook(dir, transcript([mutation(dir, ["tests/a.test.ts"], ["tests/b.test.ts"])]));
    expectNamedRefusal(r, ["tests/b.test.ts"], REASON_TEST);
  }, T);
});

function tddHookSection(): string {
  const doc = readFileSync(HOOKS_REFERENCE, "utf-8");
  const start = doc.indexOf("### pre-commit-tdd-orchestrator");
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = doc.slice(start + 1);
  const next = rest.search(/\n#{2,3} /);
  return next === -1 ? rest : rest.slice(0, next);
}

describe("AC-STE-944.5 — docs", () => {
  test("hooks-reference documents the marker, mutated=, the git checks and the recorded-claim limit", () => {
    const s = tddHookSection();
    expect(s).toContain("dpt-mutation-proof:");
    expect(s).toContain("mutated=");
    expect(s).toMatch(/staged/i);
    expect(s).toMatch(/unstaged|working tree/i);
    expect(s).toMatch(/tracked/i);
    expect(s).toMatch(/recorded claim/i);
    expect(s).toMatch(/red against the mutant|reddened|ran red/i);
  });

  test("honored-contracts documents the mutation door and the recorded-claim limit", () => {
    const doc = readFileSync(HONORED, "utf-8");
    expect(doc).toContain("dpt-mutation-proof:");
    expect(doc).toMatch(/recorded claim/i);
  });
});

// ---------------------------------------------------------------------------
// Review round 1 (Phase 3) — on a stack whose tests share the source extension,
// the test-file guard alone refuses a test as mutated=; a renamed test counts as
// modified.
// ---------------------------------------------------------------------------

describe("review round 1 — STE-944", () => {
  function seedGo(name: string): string {
    const dir = join(tmpRoot, name);
    mkdirSync(dir, { recursive: true });
    git(dir, "init", "-q", "-b", "main");
    put(dir, "go.mod", "module fixture\n\ngo 1.22\n");
    put(dir, "pkg/x.go", "package pkg\n\nfunc X() int { return 1 }\n");
    put(dir, "pkg/x_test.go", "package pkg\n\nimport \"testing\"\n\nfunc TestX(t *testing.T) {}\n");
    put(dir, "pkg/y_test.go", "package pkg\n\nimport \"testing\"\n\nfunc TestY(t *testing.T) {}\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "base");
    return dir;
  }

  test("AC-STE-944.2 — on a Go stack a _test.go file named as mutated= is refused as a test file", async () => {
    const dir = seedGo("go");
    put(dir, "pkg/x_test.go", readFileSync(join(dir, "pkg/x_test.go"), "utf-8") + "\nfunc TestX2(t *testing.T) {}\n");
    git(dir, "add", "--", "pkg/x_test.go");
    const r = await runHook(dir, transcript([mutation(dir, ["pkg/x_test.go"], ["pkg/y_test.go"])]));
    expect(r.exitCode, show(r)).toBe(2);
    const reasonLines = r.stderr.split("\n").filter((l) => !l.startsWith("Remedy:") && l.includes("pkg/y_test.go"));
    expect(reasonLines.join("\n"), show(r)).toMatch(/test file|is a test/i);
  }, T);

  test("a renamed test path counts as modified on a mutation line", async () => {
    const dir = seedTs("repo");
    git(dir, "mv", "tests/a.test.ts", "tests/a2.test.ts");
    put(dir, "tests/a2.test.ts", readFileSync(join(dir, "tests/a2.test.ts"), "utf-8") + "// stronger assertion\n");
    git(dir, "add", "--", "tests/a2.test.ts");
    const r = await runHook(dir, transcript([mutation(dir, ["tests/a2.test.ts"], ["src/x.ts"])]));
    expectMutationPass(r, "tests/a2.test.ts");
  }, T);
});
