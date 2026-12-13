// STE-943 (M_1eeb85) — a retired test commits on a recorded retirement claim.
//
// Behaviour tests drive the SHIPPED wrapper (templates/hooks/process/
// pre-commit-tdd-orchestrator.sh) against a real temp git repo with JSONL
// transcripts, in the style of the STE-942 wiring-door test.
//
// Line shape: `dpt-test-retired: repo=<root> <paths> for=<path>[,<path>...]`.
// Contract assumed: a pass through the door exits 1 with exactly one
// `Reminder:` naming every graded path and the word `retired`; a refusal exits 2
// with `Refusing:`, the path and a reason (matched loosely, see REASON_*).
//
// Mutation names (AC-STE-943.6) are bracketed in the test titles.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const TDD_WRAPPER = join(PLUGIN_ROOT, "templates", "hooks", "process", "pre-commit-tdd-orchestrator.sh");
const HOOKS_REFERENCE = join(PLUGIN_ROOT, "docs", "hooks-reference.md");
const HONORED = join(PLUGIN_ROOT, "docs", "honored-contracts.md");

const T = 120_000;
const SID = "ste943-session";

let tmpRoot: string;
let gitEnv: Record<string, string>;

beforeEach(() => {
  tmpRoot = realpathSync(mkdtempSync(join(tmpdir(), "ste-943-retired-door-")));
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

const retired = (repo: string | null, paths: string[], forPaths: string[] | null): string =>
  `dpt-test-retired: ${repo === null ? "" : `repo=${repo} `}${paths.join(" ")}${forPaths === null ? "" : ` for=${forPaths.join(",")}`}`;

const redBefore = (repo: string, ...paths: string[]): string => `dpt-red-before-proof: repo=${repo} ${paths.join(" ")}`;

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
    tool_input: { command: "git commit -m 'retire'" },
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

function expectRetiredPass(r: RunResult, ...paths: string[]): void {
  expect(r.exitCode, show(r)).toBe(1);
  expect(count(r.stderr, "Reminder:"), show(r)).toBe(1);
  expect(r.stderr).not.toContain("Refusing:");
  expect(r.stderr, show(r)).toMatch(/retired/i);
  for (const p of paths) expect(r.stderr, show(r)).toContain(p);
}

function expectNamedRefusal(r: RunResult, path: string, reason: RegExp): void {
  expect(r.exitCode, show(r)).toBe(2);
  expect(r.stderr).toContain("Refusing:");
  expect(r.stderr).not.toContain("Reminder:");
  // The reason must sit on a stderr line of its own, not in the Remedy text,
  // which names every door and its `for=` form whatever the refusal is.
  const own = r.stderr.split("\n").filter((l) => l.includes(path) && !l.startsWith("Remedy:"));
  expect(own.length, show(r)).toBeGreaterThanOrEqual(1);
  expect(own.join("\n"), show(r)).toMatch(reason);
}

const REASON_NOT_REMOVALS = /removals?[- ]only|only removals/i;
const REASON_FOR_MISSING = /for=.*(missing|absent|without|no\b)|(missing|absent|without|no)\b.*for=/i;
const REASON_UNSTAGED = /not staged|unstaged|is not in the staged/i;
const REASON_SELF = /itself|covers|claim.*cover|names only/i;
const REASON_ADDED = /added|new (test )?file/i;

// ---------------------------------------------------------------------------
// AC-STE-943.1 — a deleted test passes on a retired line
// ---------------------------------------------------------------------------

describe("AC-STE-943.1 — a deleted test named in a retired line whose for= is staged passes", () => {
  test("exit 1, ONE Reminder naming the path and retired", async () => {
    const dir = seedTs("repo");
    remove(dir, "tests/a.test.ts");
    stageSrc(dir);
    const r = await runHook(dir, transcript([retired(dir, ["tests/a.test.ts"], ["src/x.ts"])]));
    expectRetiredPass(r, "tests/a.test.ts");
  }, T);

  test("forbid twin: the same deletion with no line is refused", async () => {
    const dir = seedTs("repo");
    remove(dir, "tests/a.test.ts");
    stageSrc(dir);
    const r = await runHook(dir, transcript());
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("Refusing:");
  }, T);

  test("a sibling checkout's repo= covers nothing", async () => {
    const dir = seedTs("repo");
    const sibling = seedTs("sibling");
    remove(dir, "tests/a.test.ts");
    stageSrc(dir);
    const r = await runHook(dir, transcript([retired(sibling, ["tests/a.test.ts"], ["src/x.ts"])]));
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("Refusing:");
  }, T);

  test("a path that is only a substring of a named path is not covered", async () => {
    const dir = seedTs("repo");
    remove(dir, "tests/a.test.ts");
    stageSrc(dir);
    const r = await runHook(dir, transcript([retired(dir, ["tests/a.test.ts.bak"], ["src/x.ts"])]));
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("Refusing:");
  }, T);

  test("for= may list several staged paths", async () => {
    const dir = seedTs("repo");
    remove(dir, "tests/a.test.ts");
    stageSrc(dir, "src/x.ts");
    stageSrc(dir, "src/y.ts");
    const r = await runHook(dir, transcript([retired(dir, ["tests/a.test.ts"], ["src/x.ts", "src/y.ts"])]));
    expectRetiredPass(r, "tests/a.test.ts");
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-943.2 — a trimmed file passes only if it is removals-only
// ---------------------------------------------------------------------------

describe("AC-STE-943.2 — a modified test path needs a removals-only diff", () => {
  test("a trimmed file (lines removed, none added) passes", async () => {
    const dir = seedTs("repo");
    trim(dir, "tests/a.test.ts");
    stageSrc(dir);
    const r = await runHook(dir, transcript([retired(dir, ["tests/a.test.ts"], ["src/x.ts"])]));
    expectRetiredPass(r, "tests/a.test.ts");
  }, T);

  test("[mutation: added line accepted in trimmed file] a trimmed file with one added line is refused as not removals-only", async () => {
    const dir = seedTs("repo");
    trimAndAdd(dir, "tests/a.test.ts");
    stageSrc(dir);
    const r = await runHook(dir, transcript([retired(dir, ["tests/a.test.ts"], ["src/x.ts"])]));
    expectNamedRefusal(r, "tests/a.test.ts", REASON_NOT_REMOVALS);
  }, T);

  test("a binary diff is refused as not removals-only", async () => {
    const dir = seedTs("repo");
    makeBinary(dir, "tests/a.test.ts");
    stageSrc(dir);
    const r = await runHook(dir, transcript([retired(dir, ["tests/a.test.ts"], ["src/x.ts"])]));
    expectNamedRefusal(r, "tests/a.test.ts", REASON_NOT_REMOVALS);
  }, T);

  test("the refusal for one path leaves a clean sibling unnamed", async () => {
    const dir = seedTs("repo");
    trimAndAdd(dir, "tests/a.test.ts");
    trim(dir, "tests/b.test.ts");
    stageSrc(dir);
    const r = await runHook(dir, transcript([retired(dir, ["tests/a.test.ts", "tests/b.test.ts"], ["src/x.ts"])]));
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("tests/a.test.ts");
    expect(r.stderr, show(r)).not.toContain("tests/b.test.ts");
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-943.3 — the line checks
// ---------------------------------------------------------------------------

describe("AC-STE-943.3 — the retired line is refused, naming the reason", () => {
  test("for= missing", async () => {
    const dir = seedTs("repo");
    remove(dir, "tests/a.test.ts");
    stageSrc(dir);
    const r = await runHook(dir, transcript([retired(dir, ["tests/a.test.ts"], null)]));
    expectNamedRefusal(r, "tests/a.test.ts", REASON_FOR_MISSING);
  }, T);

  test("[mutation: for= staged check dropped] for= names a path that exists but is not staged", async () => {
    const dir = seedTs("repo");
    remove(dir, "tests/a.test.ts");
    stageSrc(dir, "src/x.ts");
    put(dir, "src/y.ts", "export const y = 2; // edited, never staged\n");
    const r = await runHook(dir, transcript([retired(dir, ["tests/a.test.ts"], ["src/y.ts"])]));
    expectNamedRefusal(r, "tests/a.test.ts", REASON_UNSTAGED);
  }, T);

  test("for= names a path that does not exist at all", async () => {
    const dir = seedTs("repo");
    remove(dir, "tests/a.test.ts");
    stageSrc(dir);
    const r = await runHook(dir, transcript([retired(dir, ["tests/a.test.ts"], ["src/nowhere.ts"])]));
    expectNamedRefusal(r, "tests/a.test.ts", REASON_UNSTAGED);
  }, T);

  test("for= names only a path the claim itself covers", async () => {
    const dir = seedTs("repo");
    remove(dir, "tests/a.test.ts");
    stageSrc(dir);
    const r = await runHook(dir, transcript([retired(dir, ["tests/a.test.ts"], ["tests/a.test.ts"])]));
    expectNamedRefusal(r, "tests/a.test.ts", REASON_SELF);
  }, T);

  // Amended in review round 1: this was a permit twin, but the FR requires EVERY
  // for= path to be staged AND outside the claim, so naming a covered path in
  // for= is refused even beside a valid one. The permit twin is the case below.
  test("for= naming one covered path and one staged other path is refused (every for= path must be outside the claim)", async () => {
    const dir = seedTs("repo");
    remove(dir, "tests/a.test.ts");
    stageSrc(dir);
    const r = await runHook(dir, transcript([retired(dir, ["tests/a.test.ts"], ["tests/a.test.ts", "src/x.ts"])]));
    expectNamedRefusal(r, "tests/a.test.ts", REASON_SELF);
  }, T);

  test("permit twin: for= naming only staged paths outside the claim passes", async () => {
    const dir = seedTs("repo");
    remove(dir, "tests/a.test.ts");
    stageSrc(dir);
    const r = await runHook(dir, transcript([retired(dir, ["tests/a.test.ts"], ["src/x.ts"])]));
    expectRetiredPass(r, "tests/a.test.ts");
  }, T);

  test("an added test path named in the line is refused", async () => {
    const dir = seedTs("repo");
    addFile(dir, "tests/c.test.ts");
    stageSrc(dir);
    const r = await runHook(dir, transcript([retired(dir, ["tests/c.test.ts"], ["src/x.ts"])]));
    expectNamedRefusal(r, "tests/c.test.ts", REASON_ADDED);
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-943.4 — red-before no longer covers a deletion
// ---------------------------------------------------------------------------

describe("AC-STE-943.4 — a red-before line no longer covers a deleted test path", () => {
  test("[mutation: red-before covers a deletion again] red-before on a deleted path is refused, naming the path and the retired door", async () => {
    const dir = seedTs("repo");
    remove(dir, "tests/a.test.ts");
    stageSrc(dir);
    const r = await runHook(dir, transcript([redBefore(dir, "tests/a.test.ts")]));
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("Refusing:");
    expect(r.stderr, show(r)).toContain("tests/a.test.ts");
    expect(r.stderr, show(r)).toContain("dpt-test-retired:");
    expect(r.stderr, show(r)).toMatch(/red-before/i);
  }, T);

  test("a deletion beside a modified test: red-before on both covers only the modified one", async () => {
    const dir = seedTs("repo");
    remove(dir, "tests/a.test.ts");
    put(dir, "tests/b.test.ts", readFileSync(join(dir, "tests/b.test.ts"), "utf-8") + "// changed behaviour\n");
    git(dir, "add", "--", "tests/b.test.ts");
    const r = await runHook(dir, transcript([redBefore(dir, "tests/a.test.ts", "tests/b.test.ts")]));
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("tests/a.test.ts");
    expect(r.stderr, show(r)).not.toContain("tests/b.test.ts");
  }, T);

  test("a retired line plus a red-before line pass together, one Reminder naming both", async () => {
    const dir = seedTs("repo");
    remove(dir, "tests/a.test.ts");
    stageSrc(dir);
    put(dir, "tests/b.test.ts", readFileSync(join(dir, "tests/b.test.ts"), "utf-8") + "// changed behaviour\n");
    git(dir, "add", "--", "tests/b.test.ts");
    const r = await runHook(
      dir,
      transcript([retired(dir, ["tests/a.test.ts"], ["src/x.ts"]), redBefore(dir, "tests/b.test.ts")]),
    );
    expect(r.exitCode, show(r)).toBe(1);
    expect(count(r.stderr, "Reminder:"), show(r)).toBe(1);
    expect(r.stderr).not.toContain("Refusing:");
    expect(r.stderr).toContain("tests/a.test.ts");
    expect(r.stderr).toContain("tests/b.test.ts");
  }, T);

  test("a red-before line still covers a modified path", async () => {
    const dir = seedTs("repo");
    put(dir, "tests/a.test.ts", readFileSync(join(dir, "tests/a.test.ts"), "utf-8") + "// changed behaviour\n");
    git(dir, "add", "--", "tests/a.test.ts");
    const r = await runHook(dir, transcript([redBefore(dir, "tests/a.test.ts")]));
    expect(r.exitCode, show(r)).not.toBe(2);
    expect(r.stderr).not.toContain("Refusing:");
  }, T);

  test("a red-before line still covers an added path", async () => {
    const dir = seedTs("repo");
    addFile(dir, "tests/c.test.ts");
    const r = await runHook(dir, transcript([redBefore(dir, "tests/c.test.ts")]));
    expect(r.exitCode, show(r)).not.toBe(2);
    expect(r.stderr).not.toContain("Refusing:");
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-943.5 — the placeholder deletion exemption is unchanged
// ---------------------------------------------------------------------------

describe("AC-STE-943.5 — a deleted .placeholder.test.ts still needs no evidence", () => {
  test("deleting the placeholder with no line at all is not refused", async () => {
    const dir = seedTs("repo");
    remove(dir, "tests/.placeholder.test.ts");
    const r = await runHook(dir, transcript());
    expect(r.exitCode, show(r)).toBe(0);
    expect(r.stderr).not.toContain("Refusing:");
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-943.7 — docs and changelog
// ---------------------------------------------------------------------------

function tddHookSection(): string {
  const doc = readFileSync(HOOKS_REFERENCE, "utf-8");
  const start = doc.indexOf("### pre-commit-tdd-orchestrator");
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = doc.slice(start + 1);
  const next = rest.search(/\n#{2,3} /);
  return next === -1 ? rest : rest.slice(0, next);
}

describe("AC-STE-943.7 — docs and changelog", () => {
  test("hooks-reference documents the marker, for=, the git checks and the recorded-claim limit", () => {
    const s = tddHookSection();
    expect(s).toContain("dpt-test-retired:");
    expect(s).toContain("for=");
    expect(s).toMatch(/removals?[- ]only/i);
    expect(s).toMatch(/binary/i);
    expect(s).toMatch(/staged/i);
    expect(s).toMatch(/recorded claim/i);
    expect(s).toMatch(/replacement/i);
  });

  test("hooks-reference says a red-before line no longer covers a deleted path", () => {
    const s = tddHookSection();
    expect(s).toMatch(/red-before[^\n]*deleted|deleted[^\n]*red-before/i);
  });

  test("honored-contracts documents the retired door and the recorded-claim limit", () => {
    const doc = readFileSync(HONORED, "utf-8");
    expect(doc).toContain("dpt-test-retired:");
    expect(doc).toMatch(/recorded claim/i);
  });

  // The CHANGELOG half of AC-STE-943.7 is checked in the v3.21.0 release diff written by /ship-milestone.
});

// ---------------------------------------------------------------------------
// Review round 1 (Phase 3) — every for= path staged; the deletion refusal's shape;
// the Reminder names the door that covered the path.
// ---------------------------------------------------------------------------

describe("review round 1 — STE-943", () => {
  test("AC-STE-943.3 — a for= list naming one staged and one unstaged path is refused", async () => {
    const dir = seedTs("repo");
    remove(dir, "tests/a.test.ts");
    stageSrc(dir);
    const r = await runHook(dir, transcript([retired(dir, ["tests/a.test.ts"], ["src/x.ts", "src/y.ts"])]));
    expectNamedRefusal(r, "tests/a.test.ts", REASON_UNSTAGED);
  }, T);

  test("AC-STE-943.4 — the deletion refusal has a Remedy and a Context, and no named reason shares a line with a door form", async () => {
    const dir = seedTs("repo");
    remove(dir, "tests/a.test.ts");
    stageSrc(dir);
    const r = await runHook(dir, transcript([redBefore(dir, "tests/a.test.ts"), retired(dir, ["tests/a.test.ts"], ["src/nope.ts"])]));
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr, show(r)).toMatch(/^Remedy: /m);
    expect(r.stderr, show(r)).toMatch(/^Context: /m);
    for (const line of r.stderr.split("\n")) {
      if (line.includes("dpt-test-retired:") || line.includes("dpt-red-before-proof:")) {
        expect(line, show(r)).not.toMatch(/is refused/);
      }
    }
  }, T);

  test("a retired pass is not announced as a wiring claim", async () => {
    const dir = seedTs("repo");
    remove(dir, "tests/a.test.ts");
    stageSrc(dir);
    const r = await runHook(dir, transcript([retired(dir, ["tests/a.test.ts"], ["src/x.ts"])]));
    expectRetiredPass(r, "tests/a.test.ts");
    expect(r.stderr, show(r)).not.toMatch(/wiring claim|wiring-only test edit/);
  }, T);
});
