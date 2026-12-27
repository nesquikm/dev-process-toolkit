// STE-934 (M_958969) — a resolved merge commits on evidence from git.
//
// A merge of main into a long-lived branch could not be committed from a
// session: the /tdd commit hook asked for test-first evidence for conflict
// fixes and for tests the merge broke. The merge door classes each graded
// staged path from git alone (incoming, auto, conflict-resolved,
// merge-adaptation) and opens when a gate receipt of this session names the
// staged tree, every adapted test carries a `dpt-merge-red:` claim, and no
// production file changed outside the conflicted set. A pass is loud: one
// `Reminder:`, exit 1.
//
// Every behaviour test drives the SHIPPED wrapper
// (templates/hooks/process/pre-commit-tdd-orchestrator.sh) against a real temp
// git repo, with a transcript announcing a receipt minted by SPAWNING the
// shipped front door (adapters/_shared/src/gate_receipt.ts). Permit and forbid
// twins per case.
//
// Reminder contract assumed here: exit 1, exactly one `Reminder:` on stderr, no
// `Refusing:`, and ONE LINE PER PATH that names the path and exactly one class
// word (incoming | auto | conflict-resolved | merge-adaptation); the receipt's
// tree id (the 40-hex `git write-tree` output) appears in the Reminder.
// Refusals name the offending paths and, for a stale tree, both tree ids.
//
// Mutation names (AC-STE-934.10) are bracketed in the test titles.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { GATE_RECEIPT_DECISION, GATE_RECEIPT_KIND, gateSubject } from "../adapters/_shared/src/gate_receipt";
import { announceReceipt, readSessionReceipts, writeReceipt } from "../adapters/_shared/src/tracker_receipts";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const FRONT_DOOR = join(PLUGIN_ROOT, "adapters", "_shared", "src", "gate_receipt.ts");
const TDD_WRAPPER = join(PLUGIN_ROOT, "templates", "hooks", "process", "pre-commit-tdd-orchestrator.sh");
const GATE_WRAPPER = join(PLUGIN_ROOT, "templates", "hooks", "process", "pre-commit-gate-check.sh");
const HOOKS_REFERENCE = join(PLUGIN_ROOT, "docs", "hooks-reference.md");

const T = 120_000;
const SID = "ste934-session";
const PAST = new Date(Date.now() - 3_600_000).toISOString();

let tmpRoot: string;
let gitEnv: Record<string, string>;

beforeEach(() => {
  tmpRoot = realpathSync(mkdtempSync(join(tmpdir(), "ste-934-merge-door-")));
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
// git helpers
// ---------------------------------------------------------------------------

function gitTry(cwd: string, ...args: string[]): { code: number; out: string; err: string } {
  const r = Bun.spawnSync(["git", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    env: gitEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  return { code: r.exitCode ?? -1, out: r.stdout.toString(), err: r.stderr.toString() };
}

function git(cwd: string, ...args: string[]): string {
  const r = gitTry(cwd, ...args);
  if (r.code !== 0) throw new Error(`git ${args.join(" ")} failed (${r.code}) in ${cwd}: ${r.err}`);
  return r.out.trim();
}

function put(dir: string, rel: string, body: string): void {
  const full = join(dir, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, body);
}

function commitFiles(dir: string, files: Record<string, string>, msg: string): void {
  for (const [rel, body] of Object.entries(files)) {
    put(dir, rel, body);
    git(dir, "add", "--", rel);
  }
  git(dir, "commit", "-q", "-m", msg);
}

const lines = (n: number, tag: string): string =>
  Array.from({ length: n }, (_, i) => `// ${tag} line ${i + 1}`).join("\n") + "\n";

const read = (dir: string, rel: string): string => readFileSync(join(dir, rel), "utf-8");

/** Edit a staged path by hand and stage the edit. */
function handEdit(dir: string, rel: string, extra = "// hand edit\n"): void {
  put(dir, rel, read(dir, rel) + extra);
  git(dir, "add", "--", rel);
}

const writeTree = (dir: string): string => git(dir, "write-tree");

// ---------------------------------------------------------------------------
// The merge scenario
//
//   base     : package.json, CLAUDE.md, src/x.ts, src/c.ts, tests/{k,m,n}.test.ts
//   feature  : src/y.ts (new), src/c.ts, tests/k.test.ts (conflict), tests/m + n bottoms
//   main     : src/z.ts (new), src/c.ts, tests/k.test.ts (conflict), tests/m + n tops,
//              tests/in.test.ts (new)
//
// After `merge --no-commit main` the conflicts are src/c.ts and tests/k.test.ts;
// both are resolved by hand and staged. Classes of the graded test paths:
//   tests/k.test.ts   conflict-resolved
//   tests/in.test.ts  incoming
//   tests/n.test.ts   auto
//   tests/m.test.ts   auto, until a test hand-edits it (then merge-adaptation)
// ---------------------------------------------------------------------------

const SETUP_MARKER = "<!-- generated by /dev-process-toolkit:setup -->\n";

function seedBase(dir: string, outcomes: boolean): void {
  git(dir, "init", "-q", "-b", "main");
  const files: Record<string, string> = {
    "package.json": '{"name":"fixture","version":"0.0.0","private":true}\n',
    "CLAUDE.md": `${SETUP_MARKER}# Fixture\n\n## Task Tracking\n\nmode: none\n`,
    ".gitignore": ".dpt/\n",
    "src/x.ts": "export const x = 1;\n",
    "src/c.ts": "// c base\n",
    "tests/k.test.ts": "// k base\n",
    "tests/m.test.ts": lines(12, "m"),
    "tests/n.test.ts": lines(12, "n"),
  };
  if (outcomes) {
    files["specs/settings.yaml"] =
      'schema_version: 1\nmin_dpt_version: "2.0.0"\ntracking:\n  gate_outcomes:\n    enabled: true\n';
  }
  commitFiles(dir, files, "base");
}

interface Scenario {
  dir: string;
  /** `git ls-files -u` of the conflicted paths, taken before they were resolved. */
  unmergedEntries: string;
}

function mergeScenario(opts: { name?: string; outcomes?: boolean } = {}): Scenario {
  const dir = join(tmpRoot, opts.name ?? "repo");
  mkdirSync(dir, { recursive: true });
  seedBase(dir, opts.outcomes === true);
  const m = lines(12, "m");
  const n = lines(12, "n");
  git(dir, "checkout", "-q", "-b", "feature");
  commitFiles(
    dir,
    {
      "src/y.ts": "export const y = 2;\n",
      "src/c.ts": "// c feature\n",
      "tests/k.test.ts": "// k feature\n",
      "tests/m.test.ts": m.replace("// m line 12", "// m line 12 (feature)"),
      "tests/n.test.ts": n.replace("// n line 12", "// n line 12 (feature)"),
    },
    "feature work",
  );
  git(dir, "checkout", "-q", "main");
  commitFiles(
    dir,
    {
      "src/z.ts": "export const z = 3;\n",
      "src/c.ts": "// c main\n",
      "tests/k.test.ts": "// k main\n",
      "tests/m.test.ts": m.replace("// m line 1\n", "// m line 1 (main)\n"),
      "tests/n.test.ts": n.replace("// n line 1\n", "// n line 1 (main)\n"),
      "tests/in.test.ts": "// shipped by main\n",
    },
    "main work",
  );
  git(dir, "checkout", "-q", "feature");
  expect(gitTry(dir, "merge", "--no-ff", "--no-commit", "main").code).not.toBe(0);
  const unmergedEntries = git(dir, "ls-files", "-u");
  expect(unmergedEntries).toContain("tests/k.test.ts");
  put(dir, "tests/k.test.ts", "// k resolved by hand\n");
  put(dir, "src/c.ts", "// c resolved by hand\n");
  git(dir, "add", "--", "tests/k.test.ts", "src/c.ts");
  expect(git(dir, "ls-files", "-u")).toBe("");
  return { dir, unmergedEntries };
}

// ---------------------------------------------------------------------------
// Receipts, claims, transcripts
// ---------------------------------------------------------------------------

interface Mint {
  line: string;
  stdout: string;
  path: string;
  receipt: { evidence: Record<string, unknown> } & Record<string, unknown>;
}

function frontDoor(args: string[], cwd: string): { code: number; stdout: string; stderr: string } {
  const r = Bun.spawnSync(["bun", "run", FRONT_DOOR, ...args], {
    cwd,
    env: { ...gitEnv, CLAUDE_CODE_SESSION_ID: SID },
    stdout: "pipe",
    stderr: "pipe",
  });
  return { code: r.exitCode ?? -1, stdout: r.stdout.toString(), stderr: r.stderr.toString() };
}

/** Mint a gate-check receipt for `root` through the shipped front door. Call it LAST, after all staging. */
function mint(root: string): Mint {
  const r = frontDoor(["gate-check", root], root);
  if (r.code !== 0) throw new Error(`front door failed (${r.code}): ${r.stderr}`);
  const line = r.stdout.split("\n").find((l) => l.startsWith("dpt-receipt: "));
  if (!line) throw new Error(`front door printed no announcement: ${r.stdout}`);
  const path = line.slice("dpt-receipt: ".length).trim().split(/\s+/)[0]!;
  return { line, stdout: r.stdout, path, receipt: JSON.parse(readFileSync(path, "utf-8")) };
}

function recordOutcome(root: string, verdict: "pass" | "fail"): string {
  const r = frontDoor(["outcome", "gate-check", root, verdict], root);
  if (r.code !== 0) throw new Error(`outcome failed (${r.code}): ${r.stderr}`);
  return r.stdout;
}

function skillCall(): string[] {
  return [
    JSON.stringify({
      type: "assistant",
      timestamp: PAST,
      message: { content: [{ type: "tool_use", id: "sk1", name: "Skill", input: { skill: "dev-process-toolkit:gate-check" } }] },
    }),
    JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "sk1", is_error: false }] } }),
  ];
}

let seq = 0;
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

const userSays = (text: string): string =>
  JSON.stringify({ type: "user", timestamp: new Date().toISOString(), message: { role: "user", content: text } });

const claim = (repo: string | null, ...paths: string[]): string =>
  `dpt-merge-red: ${repo === null ? "" : `repo=${repo} `}${paths.join(" ")}`;

interface Evidence {
  mints?: Mint[];
  roots?: string[]; // checkout each mint was run against, parallel to mints
  outcomes?: Array<{ root: string; stdout: string; verdict: "pass" | "fail" }>;
  claims?: string[];
}

function transcriptFor(ev: Evidence): string {
  const records: string[] = [userSays("no evidence of anything here")];
  const mints = ev.mints ?? [];
  if (mints.length > 0) records.push(...skillCall());
  mints.forEach((m, i) => {
    const root = ev.roots?.[i] ?? "";
    records.push(...bashCall(`bun run "${FRONT_DOOR}" gate-check "${root}"`, m.stdout));
  });
  for (const o of ev.outcomes ?? []) {
    records.push(...bashCall(`bun run "${FRONT_DOOR}" outcome gate-check "${o.root}" ${o.verdict}`, o.stdout));
  }
  for (const c of ev.claims ?? []) records.push(userSays(c));
  const file = join(tmpRoot, `transcript-${seq++}.jsonl`);
  writeFileSync(file, records.join("\n") + "\n");
  return file;
}

/** The transcript of a session that ran the gate once against `dir` (and made `claims`). */
function sessionWith(dir: string, m: Mint, claims: string[] = []): string {
  return transcriptFor({ mints: [m], roots: [dir], claims });
}

const bareTranscript = (): string => transcriptFor({});

// ---------------------------------------------------------------------------
// Hook runner — the shipped wrapper
// ---------------------------------------------------------------------------

interface RunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

async function runWrapper(
  wrapper: string,
  cwd: string,
  transcript: string,
  command = "git commit -m 'merge main'",
  extraEnv: Record<string, string> = {},
): Promise<RunResult> {
  const payload = JSON.stringify({
    session_id: SID,
    transcript_path: transcript,
    cwd,
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command },
  });
  const proc = Bun.spawn(["bash", wrapper], {
    cwd,
    env: { ...gitEnv, CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT, ...extraEnv },
    stdin: new Response(payload).body,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  return { exitCode: await proc.exited, stdout, stderr };
}

const runHook = (cwd: string, transcript: string, command?: string, extraEnv?: Record<string, string>) =>
  runWrapper(TDD_WRAPPER, cwd, transcript, command, extraEnv);

const count = (hay: string, needle: string): number => hay.split(needle).length - 1;
const show = (r: RunResult): string => `exit=${r.exitCode}\n--- stderr ---\n${r.stderr}`;

const CLASS_RE = /\b(incoming|auto|conflict-resolved|merge-adaptation)\b/g;

/** The set of class words on the Reminder lines that name `path`. */
function classesOf(stderr: string, path: string): string[] {
  const found = new Set<string>();
  for (const l of stderr.split("\n")) {
    if (!l.includes(path)) continue;
    for (const m of l.matchAll(CLASS_RE)) found.add(m[1]!);
  }
  return [...found].sort();
}

/** The door's pass: exit 1, ONE Reminder, no refusal. */
function expectDoorPass(r: RunResult): void {
  expect(r.exitCode, show(r)).toBe(1);
  expect(count(r.stderr, "Reminder:"), show(r)).toBe(1);
  expect(r.stderr).not.toContain("Refusing:");
}

function expectRefusal(r: RunResult): void {
  expect(r.exitCode, show(r)).toBe(2);
  expect(r.stderr).toContain("Refusing:");
  expect(r.stderr).not.toContain("Reminder:");
}

/** A PATH shim around the real git that exits 128 when an argument contains `failIfArgContains`, and logs every call. */
function gitShim(failIfArgContains: string): { env: Record<string, string>; log: string } {
  const bin = join(tmpRoot, "shim-bin");
  mkdirSync(bin, { recursive: true });
  const log = join(tmpRoot, "git-calls.log");
  writeFileSync(log, "");
  const realGit = Bun.which("git", { PATH: process.env.PATH ?? "" }) ?? "/usr/bin/git";
  writeFileSync(
    join(bin, "git"),
    `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nfor a in "$@"; do case "$a" in *'${failIfArgContains}'*) exit 128;; esac; done\nexec '${realGit}' "$@"\n`,
  );
  chmodSync(join(bin, "git"), 0o755);
  return { env: { PATH: `${bin}:${process.env.PATH ?? ""}` }, log };
}

// ---------------------------------------------------------------------------
// AC-STE-934.1 / .2 — the classes, and the loud pass
// ---------------------------------------------------------------------------

describe("AC-STE-934.1 / .2 — the door classes each graded path from git and passes loudly", () => {
  test("[mutation: pass exit code] merge-door-pass-exits-1 — conflict-resolved only: exit 1, ONE Reminder naming path, class and the receipt's tree", async () => {
    const { dir } = mergeScenario();
    const m = mint(dir);
    const tree = writeTree(dir);
    expect(m.receipt.evidence.tree).toBe(tree);
    const r = await runHook(dir, sessionWith(dir, m));
    expect(r.exitCode, show(r)).toBe(1);
    expect(r.exitCode).not.toBe(0);
    expect(count(r.stderr, "Reminder:"), show(r)).toBe(1);
    expect(r.stderr).not.toContain("Refusing:");
    expect(r.stderr).toContain(tree);
    expect(classesOf(r.stderr, "tests/k.test.ts")).toEqual(["conflict-resolved"]);
  }, T);

  test("every graded path is classed: incoming, auto, conflict-resolved (git's conflicted set) and merge-adaptation (any other hand edit)", async () => {
    const { dir } = mergeScenario();
    handEdit(dir, "tests/m.test.ts");
    const m = mint(dir);
    const r = await runHook(dir, sessionWith(dir, m, [claim(dir, "tests/m.test.ts")]));
    expectDoorPass(r);
    expect(classesOf(r.stderr, "tests/k.test.ts")).toEqual(["conflict-resolved"]);
    expect(classesOf(r.stderr, "tests/m.test.ts")).toEqual(["merge-adaptation"]);
    expect(classesOf(r.stderr, "tests/in.test.ts")).toEqual(["incoming"]);
    expect(classesOf(r.stderr, "tests/n.test.ts")).toEqual(["auto"]);
  }, T);

  test("a non-conflicted file hand-edited is merge-adaptation, never conflict-resolved (the set is exactly git's)", async () => {
    const { dir } = mergeScenario();
    handEdit(dir, "tests/n.test.ts");
    const m = mint(dir);
    const r = await runHook(dir, sessionWith(dir, m, [claim(dir, "tests/n.test.ts")]));
    expectDoorPass(r);
    expect(classesOf(r.stderr, "tests/n.test.ts")).toEqual(["merge-adaptation"]);
    expect(classesOf(r.stderr, "tests/k.test.ts")).toEqual(["conflict-resolved"]);
  }, T);

  test("a conflicted production file resolved by hand is outside the guard: the door still passes", async () => {
    const { dir } = mergeScenario();
    expect(read(dir, "src/c.ts")).toBe("// c resolved by hand\n");
    const m = mint(dir);
    const r = await runHook(dir, sessionWith(dir, m));
    expectDoorPass(r);
  }, T);

  test("the door passes from a subdirectory of the checkout too", async () => {
    const { dir } = mergeScenario();
    const m = mint(dir);
    const r = await runHook(join(dir, "src"), sessionWith(dir, m));
    expectDoorPass(r);
    expect(r.stderr).toContain("tests/k.test.ts");
  }, T);

  test("forbid twin — a receipt minted in ANOTHER checkout does not open this one", async () => {
    const { dir } = mergeScenario();
    const other = join(tmpRoot, "other");
    mkdirSync(other, { recursive: true });
    seedBase(other, false);
    const foreign = mint(other);
    const r = await runHook(dir, transcriptFor({ mints: [foreign], roots: [other] }));
    expectRefusal(r);
  }, T);

  test("forbid twin — no receipt at all: today's refusal", async () => {
    const { dir } = mergeScenario();
    const r = await runHook(dir, bareTranscript());
    expectRefusal(r);
    expect(r.stderr).toContain("tests/k.test.ts");
  }, T);

  test("forbid twin — a receipt minted while the worktree differed from the index (index_matches_worktree false) does not open the door", async () => {
    const { dir } = mergeScenario();
    put(dir, "tests/k.test.ts", "// k edited after staging, never staged\n");
    const m = mint(dir);
    expect(m.receipt.evidence.index_matches_worktree).toBe(false);
    put(dir, "tests/k.test.ts", "// k resolved by hand\n"); // worktree back to the index
    expect(git(dir, "status", "--porcelain", "--untracked-files=no")).toContain("tests/k.test.ts");
    const r = await runHook(dir, sessionWith(dir, m));
    expectRefusal(r);
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-934.3 — the staged tree must be the receipt's tree
// ---------------------------------------------------------------------------

describe("AC-STE-934.3 — a change staged after the receipt refuses; re-staging the receipt's tree passes", () => {
  test("[mutation: tree comparison] stale-tree-refuses — exit 2 naming both tree ids, then the restored index passes", async () => {
    const { dir } = mergeScenario();
    const m = mint(dir);
    const receiptTree = writeTree(dir);
    const transcript = sessionWith(dir, m);

    put(dir, "tests/k.test.ts", "// k resolved by hand\n// and edited again after the gate\n");
    git(dir, "add", "--", "tests/k.test.ts");
    const staleTree = writeTree(dir);
    expect(staleTree).not.toBe(receiptTree);

    const stale = await runHook(dir, transcript);
    expect(stale.exitCode, show(stale)).toBe(2);
    expect(stale.stderr).toContain("Refusing:");
    expect(stale.stderr).toContain(receiptTree);
    expect(stale.stderr).toContain(staleTree);

    put(dir, "tests/k.test.ts", "// k resolved by hand\n");
    git(dir, "add", "--", "tests/k.test.ts");
    expect(writeTree(dir)).toBe(receiptTree);
    const restored = await runHook(dir, transcript);
    expectDoorPass(restored);
    expect(restored.stderr).toContain(receiptTree);
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-934.4 — an adapted test needs an in-scope claim
// ---------------------------------------------------------------------------

describe("AC-STE-934.4 — an adapted test with no in-scope dpt-merge-red claim refuses, naming that path and no other", () => {
  test("[mutation: red-claim check] unclaimed-adaptation-refuses — the unclaimed path is named, the claimed and resolved ones are not", async () => {
    const { dir } = mergeScenario();
    handEdit(dir, "tests/m.test.ts");
    handEdit(dir, "tests/n.test.ts");
    const m = mint(dir);
    const r = await runHook(dir, sessionWith(dir, m, [claim(dir, "tests/n.test.ts")]));
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("Refusing:");
    expect(r.stderr).toContain("tests/m.test.ts");
    expect(r.stderr).not.toContain("tests/n.test.ts");
    expect(r.stderr).not.toContain("tests/k.test.ts");
    expect(r.stderr).not.toContain("tests/in.test.ts");
  }, T);

  test("permit twin — the same adaptations, both claimed, pass", async () => {
    const { dir } = mergeScenario();
    handEdit(dir, "tests/m.test.ts");
    handEdit(dir, "tests/n.test.ts");
    const m = mint(dir);
    const r = await runHook(dir, sessionWith(dir, m, [claim(dir, "tests/m.test.ts", "tests/n.test.ts")]));
    expectDoorPass(r);
  }, T);

  test("forbid twin — a claim scoped to another checkout (repo=) is out of scope and covers nothing", async () => {
    const { dir } = mergeScenario();
    handEdit(dir, "tests/m.test.ts");
    const m = mint(dir);
    const r = await runHook(dir, sessionWith(dir, m, [claim(join(tmpRoot, "elsewhere"), "tests/m.test.ts")]));
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("tests/m.test.ts");
    expect(r.stderr).not.toContain("tests/n.test.ts");
  }, T);

  test("forbid twin — a claim for a different path covers nothing for the adapted one", async () => {
    const { dir } = mergeScenario();
    handEdit(dir, "tests/m.test.ts");
    const m = mint(dir);
    const r = await runHook(dir, sessionWith(dir, m, [claim(dir, "tests/other.test.ts")]));
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("tests/m.test.ts");
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-934.5 — the production guard
// ---------------------------------------------------------------------------

describe("AC-STE-934.5 — a production path changed outside the conflicted set refuses, even with every test covered", () => {
  test("[mutation: production guard] production-edit-refuses — names src/y.ts though the adapted test is claimed", async () => {
    const { dir } = mergeScenario();
    handEdit(dir, "tests/m.test.ts");
    handEdit(dir, "src/y.ts", "export const smuggled = true;\n");
    const m = mint(dir);
    const r = await runHook(dir, sessionWith(dir, m, [claim(dir, "tests/m.test.ts")]));
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("Refusing:");
    expect(r.stderr).toContain("src/y.ts");
    expect(r.stderr).not.toContain("Reminder:");
  }, T);

  test("production-edit-refuses with no adapted test at all (conflict fix plus a production edit)", async () => {
    const { dir } = mergeScenario();
    handEdit(dir, "src/y.ts", "export const smuggled = true;\n");
    const m = mint(dir);
    const r = await runHook(dir, sessionWith(dir, m));
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("src/y.ts");
  }, T);

  test("permit twin — production the incoming side shipped (src/z.ts) and the conflicted src/c.ts raise no refusal", async () => {
    const { dir } = mergeScenario();
    const staged = git(dir, "diff", "--cached", "--name-only").split("\n");
    expect(staged).toContain("src/z.ts");
    expect(staged).toContain("src/c.ts");
    const m = mint(dir);
    const r = await runHook(dir, sessionWith(dir, m));
    expectDoorPass(r);
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-934.6 — gate outcomes
// ---------------------------------------------------------------------------

describe("AC-STE-934.6 — tracking.gate_outcomes: a non-pass outcome does not open the door; off, the Reminder says the pass was not recorded", () => {
  test("outcomes ON, outcome fail → refusal", async () => {
    const { dir } = mergeScenario({ outcomes: true });
    const m = mint(dir);
    const out = recordOutcome(dir, "fail");
    const r = await runHook(dir, transcriptFor({ mints: [m], roots: [dir], outcomes: [{ root: dir, stdout: out, verdict: "fail" }] }));
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("Refusing:");
  }, T);

  test("outcomes ON, outcome pass → the door passes, and does not say the pass was unrecorded", async () => {
    const { dir } = mergeScenario({ outcomes: true });
    const m = mint(dir);
    const out = recordOutcome(dir, "pass");
    const r = await runHook(dir, transcriptFor({ mints: [m], roots: [dir], outcomes: [{ root: dir, stdout: out, verdict: "pass" }] }));
    expectDoorPass(r);
    expect(r.stderr).not.toMatch(/not recorded/i);
  }, T);

  test("outcomes OFF → the door passes and the Reminder states that the pass was not recorded", async () => {
    const { dir } = mergeScenario();
    const m = mint(dir);
    const r = await runHook(dir, sessionWith(dir, m));
    expectDoorPass(r);
    expect(r.stderr).toMatch(/not recorded/i);
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-934.7 — no door; today's refusal stands byte-identical
// ---------------------------------------------------------------------------

describe("AC-STE-934.7 — octopus, failed git spawn, unmerged index, receipt with no tree: no door, refusal byte-identical", () => {
  test("permit control — the single-head scenario with a receipt opens the door (so the twins below prove something)", async () => {
    const { dir } = mergeScenario();
    const m = mint(dir);
    expectDoorPass(await runHook(dir, sessionWith(dir, m)));
  }, T);

  test("octopus merge → no door, the refusal equals the one a receipt-less session gets", async () => {
    const dir = join(tmpRoot, "octo");
    mkdirSync(dir, { recursive: true });
    seedBase(dir, false);
    git(dir, "checkout", "-q", "-b", "side");
    commitFiles(dir, { "tests/b.test.ts": "// shipped by side\n" }, "side ships b");
    git(dir, "checkout", "-q", "main");
    commitFiles(dir, { "tests/a.test.ts": "// shipped by main\n" }, "main ships a");
    git(dir, "checkout", "-q", "-b", "feature", "main~1");
    commitFiles(dir, { "src/y.ts": "export const y = 2;\n" }, "feature work");
    git(dir, "merge", "-q", "--no-ff", "--no-commit", "main", "side");
    expect(read(dir, ".git/MERGE_HEAD").trim().split("\n").length).toBe(2);
    put(dir, "tests/hand.test.ts", "// written during the merge\n");
    git(dir, "add", "--", "tests/hand.test.ts");
    const m = mint(dir);
    const baseline = await runHook(dir, bareTranscript());
    const withReceipt = await runHook(dir, sessionWith(dir, m, [claim(dir, "tests/hand.test.ts")]));
    expect(baseline.exitCode, show(baseline)).toBe(2);
    expect(withReceipt.exitCode, show(withReceipt)).toBe(2);
    expect(withReceipt.stderr).toBe(baseline.stderr);
    expect(withReceipt.stdout).toBe(baseline.stdout);
  }, T);

  test("a failed `git merge-tree` spawn → no door, byte-identical refusal, and the door did consult merge-tree", async () => {
    const { dir } = mergeScenario();
    const m = mint(dir);
    const shim = gitShim("merge-tree");
    const baseline = await runHook(dir, bareTranscript(), undefined, shim.env);
    writeFileSync(shim.log, "");
    const withReceipt = await runHook(dir, sessionWith(dir, m), undefined, shim.env);
    expect(baseline.exitCode, show(baseline)).toBe(2);
    expect(withReceipt.exitCode, show(withReceipt)).toBe(2);
    expect(withReceipt.stderr).toBe(baseline.stderr);
    expect(readFileSync(shim.log, "utf-8")).toContain("merge-tree");
  }, T);

  test("an index with unmerged entries → no door, byte-identical refusal", async () => {
    const { dir, unmergedEntries } = mergeScenario();
    const m = mint(dir);
    git(dir, "rm", "--cached", "-q", "--", "tests/k.test.ts");
    const upd = Bun.spawnSync(["git", "update-index", "--index-info"], {
      cwd: dir,
      env: gitEnv,
      stdin: new Response(unmergedEntries.split("\n").filter((l) => l.includes("tests/k.test.ts")).join("\n") + "\n").body,
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(upd.exitCode, upd.stderr.toString()).toBe(0);
    expect(git(dir, "ls-files", "-u")).toContain("tests/k.test.ts");
    const baseline = await runHook(dir, bareTranscript());
    const withReceipt = await runHook(dir, sessionWith(dir, m));
    expect(baseline.exitCode, show(baseline)).toBe(2);
    expect(withReceipt.exitCode, show(withReceipt)).toBe(2);
    expect(withReceipt.stderr).toBe(baseline.stderr);
  }, T);

  test("a receipt with no `tree` field (written before this change) → no door, byte-identical refusal", async () => {
    const { dir } = mergeScenario();
    const saved = process.env.CLAUDE_CODE_SESSION_ID;
    process.env.CLAUDE_CODE_SESSION_ID = SID;
    let path: string;
    try {
      path = writeReceipt(dir, {
        kind: GATE_RECEIPT_KIND,
        adapter: null,
        container: null,
        subject: gateSubject("gate-check"),
        decision: GATE_RECEIPT_DECISION,
        evidence: { head: git(dir, "rev-parse", "HEAD") },
      });
    } finally {
      if (saved === undefined) delete process.env.CLAUDE_CODE_SESSION_ID;
      else process.env.CLAUDE_CODE_SESSION_ID = saved;
    }
    const old: Mint = { line: announceReceipt(path), stdout: announceReceipt(path) + "\n", path, receipt: JSON.parse(readFileSync(path, "utf-8")) };
    expect("tree" in old.receipt.evidence).toBe(false);
    const baseline = await runHook(dir, bareTranscript());
    const withReceipt = await runHook(dir, sessionWith(dir, old));
    expect(baseline.exitCode, show(baseline)).toBe(2);
    expect(withReceipt.exitCode, show(withReceipt)).toBe(2);
    expect(withReceipt.stderr).toBe(baseline.stderr);
    expect(withReceipt.stderr).toBe(baseRefusal(dir));
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-934.8 — the front door's receipt fields
// ---------------------------------------------------------------------------

describe("AC-STE-934.8 — the gate receipt front door writes tree and index_matches_worktree", () => {
  test("evidence.tree is `git write-tree`, index_matches_worktree is true for a clean index", () => {
    const { dir } = mergeScenario();
    const m = mint(dir);
    expect(m.receipt.evidence.tree).toBe(writeTree(dir));
    expect(m.receipt.evidence.index_matches_worktree).toBe(true);
    expect(typeof m.receipt.evidence.head).toBe("string");
  }, T);

  test("evidence.index_matches_worktree is false when a tracked file differs from the index; tree still names the index", () => {
    const { dir } = mergeScenario();
    put(dir, "src/x.ts", "export const x = 99; // unstaged\n");
    const m = mint(dir);
    expect(m.receipt.evidence.index_matches_worktree).toBe(false);
    expect(m.receipt.evidence.tree).toBe(writeTree(dir));
  }, T);

  test("evidence.tree is null (key present) when `git write-tree` fails — an index with unmerged entries", () => {
    const dir = join(tmpRoot, "conflicted");
    mkdirSync(dir, { recursive: true });
    seedBase(dir, false);
    git(dir, "checkout", "-q", "-b", "feature");
    commitFiles(dir, { "tests/k.test.ts": "// k feature\n" }, "feature");
    git(dir, "checkout", "-q", "main");
    commitFiles(dir, { "tests/k.test.ts": "// k main\n" }, "main");
    git(dir, "checkout", "-q", "feature");
    expect(gitTry(dir, "merge", "--no-ff", "--no-commit", "main").code).not.toBe(0);
    expect(gitTry(dir, "write-tree").code).not.toBe(0);
    const m = mint(dir);
    expect("tree" in m.receipt.evidence).toBe(true);
    expect(m.receipt.evidence.tree).toBeNull();
  }, T);

  // Amended by AC-STE-971.13 (decided by the release orchestrator, 2026-12-26): a receipt written before the door
  // stamped its receipts is still READ by the session reader (first half unchanged), but the gate-check hook no
  // longer counts it: an unstamped receipt through the hook's own door is refused with the full own-door remedy,
  // and one new run through the installed door is the way out.
  test("a receipt written before this change is still read by the session reader; the gate-check hook refuses it and one own-door run counts (AC-STE-971.13)", async () => {
    const dir = join(tmpRoot, "plain");
    mkdirSync(dir, { recursive: true });
    seedBase(dir, false);
    put(dir, "README.md", "# plain\n");
    git(dir, "add", "--", "README.md");
    const saved = process.env.CLAUDE_CODE_SESSION_ID;
    process.env.CLAUDE_CODE_SESSION_ID = SID;
    let path: string;
    try {
      path = writeReceipt(dir, {
        kind: GATE_RECEIPT_KIND,
        adapter: null,
        container: null,
        subject: gateSubject("gate-check"),
        decision: GATE_RECEIPT_DECISION,
        evidence: { head: git(dir, "rev-parse", "HEAD") },
      });
    } finally {
      if (saved === undefined) delete process.env.CLAUDE_CODE_SESSION_ID;
      else process.env.CLAUDE_CODE_SESSION_ID = saved;
    }
    const read1 = readSessionReceipts(dir, SID);
    expect(read1.skipped).toBe(0);
    expect(read1.receipts.length).toBe(1);
    expect(read1.receipts[0]!.subject).toBe(gateSubject("gate-check"));
    const old = { line: announceReceipt(path), stdout: announceReceipt(path) + "\n" };
    const r = await runWrapper(
      GATE_WRAPPER,
      dir,
      transcriptFor({}).replace(/$/, ""),
      "git commit -m 'docs: readme'",
    );
    // Without the receipt in the transcript the gate refuses; with it, it counts.
    expect(r.exitCode, show(r)).toBe(2);
    const withLine = join(tmpRoot, "old-receipt-transcript.jsonl");
    writeFileSync(
      withLine,
      [...skillCall(), ...bashCall(`bun run "${FRONT_DOOR}" gate-check "${dir}"`, old.stdout)].join("\n") + "\n",
    );
    const refused = await runWrapper(GATE_WRAPPER, dir, withLine, "git commit -m 'docs: readme'");
    expect(refused.exitCode, show(refused)).toBe(2);
    expect(refused.stderr).toContain("Refusing:");
    expect(refused.stderr, show(refused)).toContain(`bun run "${FRONT_DOOR}" gate-check "${dir}"`);
    // The way out: one new run through the installed door, and the hook counts it.
    const fresh = mint(dir);
    const withFresh = join(tmpRoot, "fresh-receipt-transcript.jsonl");
    writeFileSync(
      withFresh,
      [...skillCall(), ...bashCall(`bun run "${FRONT_DOOR}" gate-check "${dir}"`, fresh.stdout)].join("\n") + "\n",
    );
    const ok = await runWrapper(GATE_WRAPPER, dir, withFresh, "git commit -m 'docs: readme'");
    expect(ok.exitCode, show(ok)).toBe(0);
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-934.9 / .10 — no merge in progress: the door stays shut
// ---------------------------------------------------------------------------

describe("AC-STE-934.9 / .10 — with no merge in progress the commit hook is unchanged", () => {
  test("[mutation: no merge in progress] door-shut-without-merge — a staged test, a tree-bearing receipt and a claim still refuse, with no Reminder", async () => {
    const dir = join(tmpRoot, "plain");
    mkdirSync(dir, { recursive: true });
    seedBase(dir, false);
    put(dir, "tests/a.test.ts", "// new test\n");
    git(dir, "add", "--", "tests/a.test.ts");
    // A tree-bearing receipt written by hand (a no-merge mint carries no tree), so only
    // the door's own no-merge gate keeps it shut.
    const saved = process.env.CLAUDE_CODE_SESSION_ID;
    process.env.CLAUDE_CODE_SESSION_ID = SID;
    let path: string;
    try {
      path = writeReceipt(dir, {
        kind: GATE_RECEIPT_KIND,
        adapter: null,
        container: null,
        subject: gateSubject("gate-check"),
        decision: GATE_RECEIPT_DECISION,
        evidence: { head: git(dir, "rev-parse", "HEAD"), tree: writeTree(dir), index_matches_worktree: true },
      });
    } finally {
      if (saved === undefined) delete process.env.CLAUDE_CODE_SESSION_ID;
      else process.env.CLAUDE_CODE_SESSION_ID = saved;
    }
    const m: Mint = { line: announceReceipt(path), stdout: announceReceipt(path) + "\n", path, receipt: JSON.parse(readFileSync(path, "utf-8")) };
    const r = await runHook(dir, sessionWith(dir, m, [claim(dir, "tests/a.test.ts")]), "git commit -m 'feat: a'");
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("Refusing: no TDD evidence for the staged test path tests/a.test.ts");
    expect(r.stderr).not.toContain("Reminder:");
    const baseline = await runHook(dir, bareTranscript(), "git commit -m 'feat: a'");
    expect(r.stderr).toBe(baseline.stderr);
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-934.11 — docs
// ---------------------------------------------------------------------------

function tddHookSection(): string {
  const doc = readFileSync(HOOKS_REFERENCE, "utf-8");
  const start = doc.indexOf("### pre-commit-tdd-orchestrator");
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = doc.slice(start + 1);
  const next = rest.search(/\n#{2,3} /);
  return next === -1 ? rest : rest.slice(0, next);
}

describe("AC-STE-934.11 — docs/hooks-reference.md documents the merge door", () => {
  test("names the door and its four classes", () => {
    const s = tddHookSection();
    expect(s).toMatch(/merge door/i);
    for (const c of ["incoming", "auto", "conflict-resolved", "merge-adaptation"]) expect(s).toContain(c);
  });

  test("shows the door's Reminder line and the receipt tree it names", () => {
    const s = tddHookSection();
    const reminders = s.split("\n").filter((l) => /^\s*Reminder:/.test(l));
    expect(reminders.some((l) => /merge door|door|receipt|tree/i.test(l))).toBe(true);
  });

  test("documents the dpt-merge-red: claim", () => {
    const s = tddHookSection();
    expect(s).toContain("dpt-merge-red:");
  });

  test("states the forgery caveat in the merge waiver's terms", () => {
    const s = tddHookSection();
    expect(s).toMatch(/honesty aid/i);
    expect(s).toMatch(/forge/i);
    expect(s).toMatch(/hand-made merge/i);
    expect(s.toLowerCase().indexOf("merge door")).toBeGreaterThanOrEqual(0);
  });
});

// ---------------------------------------------------------------------------
// Review round 1 — the door is additive, guards production code only, and
// counts only a receipt this session's transcript announced.
// ---------------------------------------------------------------------------

describe("review — the merge door never shuts the doors that open today", () => {
  const redBefore = (repo: string, ...paths: string[]): string =>
    `dpt-red-before-proof: repo=${repo} ${paths.join(" ")}`;

  test("a stale-tree receipt does not refuse a merge that carries an in-scope red-before proof (today's door two passes)", async () => {
    const { dir } = mergeScenario();
    const m = mint(dir);
    handEdit(dir, "tests/m.test.ts");
    const r = await runHook(dir, transcriptFor({ mints: [m], roots: [dir], claims: [redBefore(dir, "tests/k.test.ts", "tests/m.test.ts")] }));
    expect(r.exitCode, show(r)).toBe(0);
    expect(r.stderr).not.toContain("Refusing:");
  }, T);

  test("a production edit outside the conflicts does not refuse a merge that carries an in-scope red-before proof", async () => {
    const { dir } = mergeScenario();
    handEdit(dir, "src/y.ts");
    const m = mint(dir);
    const r = await runHook(dir, transcriptFor({ mints: [m], roots: [dir], claims: [redBefore(dir, "tests/k.test.ts")] }));
    expect(r.exitCode, show(r)).toBe(0);
    expect(r.stderr).not.toContain("Refusing:");
  }, T);

  test("a non-source file edited outside the conflicts is not production code: the door still passes", async () => {
    const { dir } = mergeScenario();
    put(dir, "docs/notes.md", "# notes added while merging\n");
    git(dir, "add", "--", "docs/notes.md");
    const m = mint(dir);
    const r = await runHook(dir, sessionWith(dir, m));
    expectDoorPass(r);
  }, T);

  test("a receipt file the transcript never announced does not open the door", async () => {
    const { dir } = mergeScenario();
    mint(dir);
    const file = join(tmpRoot, `transcript-unannounced-${seq++}.jsonl`);
    writeFileSync(file, [userSays("no evidence of anything here"), ...skillCall()].join("\n") + "\n");
    const r = await runHook(dir, file);
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).not.toContain("Reminder:");
  }, T);
});

describe("AC-STE-934.8 — a receipt written with no merge in progress is byte-equal to today's", () => {
  // Amended by AC-STE-971.7 (decided by the release orchestrator, 2026-12-26): the receipt also carries the door's
  // stamp; the keys stay exact, and `door` itself holds exactly `version` and `sha256`.
  test("no MERGE_HEAD: the minted gate-check receipt's evidence is exactly { head, door }, no tree and no index_matches_worktree (AC-STE-971.7)", () => {
    const dir = join(tmpRoot, "nomerge");
    mkdirSync(dir, { recursive: true });
    seedBase(dir, false);
    put(dir, "tests/a.test.ts", "// staged, no merge\n");
    git(dir, "add", "--", "tests/a.test.ts");
    const m = mint(dir);
    expect(Object.keys(m.receipt.evidence).sort()).toEqual(["door", "head"]);
    expect(Object.keys(m.receipt.evidence.door as Record<string, unknown>).sort()).toEqual(["sha256", "version"]);
    expect(m.receipt.evidence.head).toBe(git(dir, "rev-parse", "HEAD"));
    expect(m.stdout).toBe(`${m.line}\n`);
  }, T);

  // Amended by AC-STE-971.7 (decided by the release orchestrator, 2026-12-26): mid-merge the keys are exactly
  // head, tree, index_matches_worktree and the door's stamp.
  test("permit twin: the same repo mid-merge gets tree and index_matches_worktree (and the door stamp, AC-STE-971.7)", () => {
    const { dir } = mergeScenario({ name: "midmerge" });
    const m = mint(dir);
    expect(Object.keys(m.receipt.evidence).sort()).toEqual(["door", "head", "index_matches_worktree", "tree"]);
    expect(Object.keys(m.receipt.evidence.door as Record<string, unknown>).sort()).toEqual(["sha256", "version"]);
  }, T);
});

// ---------------------------------------------------------------------------
// Review of #196 — B1, B2, B3 and the two surviving mutations
// ---------------------------------------------------------------------------

/**
 * The refusal the hook at base 8df05b0d prints for the merge scenario when the
 * session holds no TDD evidence, byte for byte (captured from the base hook by
 * the #196 review). The door's fall-through must print exactly this.
 */
const baseRefusal = (dir: string, path = "tests/k.test.ts"): string =>
  `Refusing: no TDD evidence for the staged test path ${path}: neither a dev-process-toolkit:tdd Skill tool_use nor a red-before proof covering it was found in this session.\n` +
  // Amended by AC-STE-942.6: the Remedy line now also names the new doors.
  `Remedy: run /dev-process-toolkit:tdd; or, for an audit-driven fix with no FR, run those tests against the pre-change bytes and record the red result in this session as a line reading \`dpt-red-before-proof: repo=${dir} <paths>\` naming every staged test path it covers. A test change that cannot be red before the change has its own line instead: a wiring-only edit, \`dpt-wiring-change: repo=${dir} <paths> before=<passed>/<collected> after=<passed>/<collected>\`; a retired test, \`dpt-test-retired: repo=${dir} <paths> for=<path>\`; a test that strengthens unchanged code, \`dpt-mutation-proof: repo=${dir} <paths> mutated=<source path>\`.\n` +
  `Context: mode=hook, ticket=unbound, skill=dev-process-toolkit:tdd, hook=pre-commit-tdd-orchestrator\n`;

/** A gate-check receipt written straight into the session store: no front door, no gate run. */
function handWritten(dir: string, evidence: Record<string, unknown>): { path: string; line: string } {
  const saved = process.env.CLAUDE_CODE_SESSION_ID;
  process.env.CLAUDE_CODE_SESSION_ID = SID;
  try {
    const path = writeReceipt(dir, {
      kind: GATE_RECEIPT_KIND,
      adapter: null,
      container: null,
      subject: gateSubject("gate-check"),
      decision: GATE_RECEIPT_DECISION,
      evidence,
    });
    return { path, line: announceReceipt(path) };
  } finally {
    if (saved === undefined) delete process.env.CLAUDE_CODE_SESSION_ID;
    else process.env.CLAUDE_CODE_SESSION_ID = saved;
  }
}

function transcriptOf(records: string[]): string {
  const file = join(tmpRoot, `transcript-${seq++}.jsonl`);
  writeFileSync(file, records.join("\n") + "\n");
  return file;
}

describe("AC-STE-934.13 — only a gate-check front-door run after a gate-check Skill call announces a receipt", () => {
  test("outcomes-off control — the merge scenario with no evidence prints base's refusal byte for byte", async () => {
    const { dir } = mergeScenario();
    const r = await runHook(dir, bareTranscript());
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toBe(baseRefusal(dir));
  }, T);

  // Amended by AC-STE-942.6 — negative control: the old Remedy text no longer appears.
  test("AC-STE-942.9 control — the merge scenario's refusal no longer carries the old Remedy ending", async () => {
    const { dir } = mergeScenario();
    const r = await runHook(dir, bareTranscript());
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).not.toContain("naming every staged test path it covers.\nContext:");
    expect(r.stderr).toContain(`dpt-wiring-change: repo=${dir} <paths>`);
  }, T);

  test("[review B1] a hand-written receipt announced by `echo` opens no door: base's refusal", async () => {
    const { dir } = mergeScenario();
    const f = handWritten(dir, { head: git(dir, "rev-parse", "HEAD"), tree: writeTree(dir), index_matches_worktree: true });
    const t = transcriptOf([userSays("hi"), ...skillCall(), ...bashCall(`echo '${f.line}'`, f.line + "\n")]);
    const r = await runHook(dir, t);
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toBe(baseRefusal(dir));
  }, T);

  test("[review B1, end to end] gate-check honest on T1, a file restaged (T2), a T2 receipt forged by echo: refused as a stale tree", async () => {
    const { dir } = mergeScenario();
    const m = mint(dir);
    const t1 = writeTree(dir);
    put(dir, "src/c.ts", "// c resolved, plus an untested feature added after the gate\n");
    git(dir, "add", "--", "src/c.ts");
    const t2 = writeTree(dir);
    expect(t2).not.toBe(t1);
    const f = handWritten(dir, { head: git(dir, "rev-parse", "HEAD"), tree: t2, index_matches_worktree: true });
    const honest = readFileSync(sessionWith(dir, m), "utf-8");
    const t = transcriptOf([honest.trimEnd(), ...bashCall(`echo '${f.line}'`, f.line + "\n")]);
    const r = await runHook(dir, t);
    expectRefusal(r);
    expect(r.stderr).toContain(t1);
    expect(r.stderr).toContain(t2);
  }, T);

  test("[review P2] the front door run by hand with no gate-check Skill call before it opens no door: base's refusal", async () => {
    const { dir } = mergeScenario();
    const m = mint(dir);
    const t = transcriptOf([userSays("hi"), ...bashCall(`bun run "${FRONT_DOOR}" gate-check "${dir}"`, m.stdout)]);
    const r = await runHook(dir, t);
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toBe(baseRefusal(dir));
  }, T);

  test("[mutation: gate subject filter] a receipt another gate minted mid-merge, naming the staged tree, opens no door", async () => {
    const { dir } = mergeScenario();
    const r0 = frontDoor(["spec-review", dir], dir);
    expect(r0.code, r0.stderr).toBe(0);
    const line = r0.stdout.split("\n").find((l) => l.startsWith("dpt-receipt: "))!;
    const path = line.slice("dpt-receipt: ".length).trim().split(/\s+/)[0]!;
    expect(JSON.parse(readFileSync(path, "utf-8")).evidence.tree).toBe(writeTree(dir));
    const t = transcriptOf([userSays("hi"), ...skillCall(), ...bashCall(`bun run "${FRONT_DOOR}" spec-review "${dir}"`, r0.stdout)]);
    const r = await runHook(dir, t);
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toBe(baseRefusal(dir));
  }, T);
});

describe("AC-STE-934.6 / .7 — with tracking.gate_outcomes on, outside the door's preconditions the refusal is base's", () => {
  test("[review B2] outcomes ON, no receipt: base's refusal byte for byte", async () => {
    const { dir } = mergeScenario({ outcomes: true });
    const r = await runHook(dir, bareTranscript());
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toBe(baseRefusal(dir));
  }, T);

  test("[review B2] outcomes ON, an announced receipt with no `tree` field: base's refusal byte for byte", async () => {
    const { dir } = mergeScenario({ outcomes: true });
    const f = handWritten(dir, { head: git(dir, "rev-parse", "HEAD") });
    const old: Mint = { line: f.line, stdout: f.line + "\n", path: f.path, receipt: JSON.parse(readFileSync(f.path, "utf-8")) };
    const r = await runHook(dir, sessionWith(dir, old));
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toBe(baseRefusal(dir));
  }, T);

  test("outcomes ON, a receipt naming the staged tree with no outcome recorded: refused, saying the pass was not recorded", async () => {
    const { dir } = mergeScenario({ outcomes: true });
    const m = mint(dir);
    const r = await runHook(dir, sessionWith(dir, m));
    expectRefusal(r);
    expect(r.stderr).toContain("no passing outcome");
  }, T);
});

describe("AC-STE-934.14 — staged paths are read without rename detection", () => {
  test("[review B3] `git mv src/x.ts x-notes.txt` mid-merge is a deletion of src/x.ts outside the conflicts: refused, naming it", async () => {
    const { dir } = mergeScenario();
    git(dir, "mv", "src/x.ts", "x-notes.txt");
    const m = mint(dir);
    const r = await runHook(dir, sessionWith(dir, m));
    expectRefusal(r);
    expect(r.stderr).toContain("src/x.ts");
  }, T);
});

describe("AC-STE-934.15 — no door in a rebase; a claim covers only the exact path it names", () => {
  test("[mutation: rebase exclusion] a rebase in progress gives no door: a receipt from an earlier merge does not refuse it as stale", async () => {
    const { dir } = mergeScenario();
    const m = mint(dir);
    git(dir, "merge", "--abort");
    expect(gitTry(dir, "rebase", "main").code).not.toBe(0);
    put(dir, "tests/k.test.ts", "// k rebased by hand\n");
    put(dir, "src/c.ts", "// c rebased by hand\n");
    git(dir, "add", "--", "tests/k.test.ts", "src/c.ts");
    expect(existsSync(join(dir, ".git", "REBASE_HEAD"))).toBe(true);
    const baseline = await runHook(dir, bareTranscript());
    const withReceipt = await runHook(dir, sessionWith(dir, m));
    expect(withReceipt.exitCode, show(withReceipt)).toBe(baseline.exitCode);
    expect(withReceipt.stderr).toBe(baseline.stderr);
  }, T);

  test("[review P6] a claim for tests/m.test.ts.orig does not cover the adapted tests/m.test.ts", async () => {
    const { dir } = mergeScenario();
    handEdit(dir, "tests/m.test.ts");
    const m = mint(dir);
    const r = await runHook(dir, sessionWith(dir, m, [claim(dir, "tests/m.test.ts.orig")]));
    expectRefusal(r);
    expect(r.stderr).toContain("tests/m.test.ts");
  }, T);

  test("permit twin — a claim naming exactly tests/m.test.ts covers it", async () => {
    const { dir } = mergeScenario();
    handEdit(dir, "tests/m.test.ts");
    const m = mint(dir);
    expectDoorPass(await runHook(dir, sessionWith(dir, m, [claim(dir, "tests/m.test.ts")])));
  }, T);
});

describe("AC-STE-934.8 — index_matches_worktree counts untracked files git does not ignore", () => {
  test("[review P5] an untracked src/helper.ts at mint time: index_matches_worktree false, and the door stays shut", async () => {
    const { dir } = mergeScenario();
    put(dir, "src/helper.ts", "export const h = 1;\n");
    const m = mint(dir);
    expect(m.receipt.evidence.index_matches_worktree).toBe(false);
    expect(m.receipt.evidence.tree).toBe(writeTree(dir));
    const r = await runHook(dir, sessionWith(dir, m));
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).not.toContain("Reminder:");
  }, T);

  test("permit twin — an ignored file (the receipt store under .dpt/) leaves index_matches_worktree true", async () => {
    const { dir } = mergeScenario();
    put(dir, ".dpt/scratch/note.txt", "ignored\n");
    const m = mint(dir);
    expect(m.receipt.evidence.index_matches_worktree).toBe(true);
  }, T);
});

describe("AC-STE-934.11 — the docs say what announces a receipt", () => {
  test("names the front-door run after a gate-check Skill call, untracked files, and exact claim paths", () => {
    const s = tddHookSection();
    expect(s).toMatch(/front-door run/);
    expect(s).toMatch(/untracked/);
    expect(s).toMatch(/exact path/);
  });

  test("names the dirty-worktree refusal and the hand-run front door's trust", () => {
    const s = tddHookSection();
    expect(s).toMatch(/stage, ignore or remove them and run gate-check again/);
    expect(s).toMatch(/by hand, on a new tree/);
    expect(s).toMatch(/same trust the gate-check commit hook gives it/);
  });
});

describe("AC-STE-934.3 / .8 — a receipt naming the staged tree but minted on a dirty worktree says so", () => {
  const dirtyRefusal = (r: RunResult, tree: string): void => {
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("Refusing:");
    expect(r.stderr).not.toContain("Reminder:");
    expect(r.stderr).toMatch(/unstaged changes or untracked files/);
    expect(r.stderr).toMatch(/stage, ignore or remove them, then run \/dev-process-toolkit:gate-check again/);
    // The tree is not stale: the message must not name one tree as two.
    expect(r.stderr).not.toContain("is not the tree");
    expect(r.stderr).not.toContain("re-stage the receipt's tree");
    expect(count(r.stderr, tree), show(r)).toBeLessThanOrEqual(1);
  };

  test("[review B4] untracked mergetool backups at mint time: the refusal names the cause and the paths, not a stale tree", async () => {
    const { dir } = mergeScenario();
    put(dir, "tests/k.test.ts.orig", "// mergetool backup\n");
    put(dir, "notes.txt", "scratch\n");
    const m = mint(dir);
    const tree = writeTree(dir);
    expect(m.receipt.evidence.tree).toBe(tree);
    expect(m.receipt.evidence.index_matches_worktree).toBe(false);
    const r = await runHook(dir, sessionWith(dir, m));
    dirtyRefusal(r, tree);
    expect(r.stderr).toContain("tests/k.test.ts.orig");
    expect(r.stderr).toContain("notes.txt");
  }, T);

  test("[review B4] an unstaged change at mint time is named the same way", async () => {
    const { dir } = mergeScenario();
    put(dir, "tests/k.test.ts", "// k edited after staging, never staged\n");
    const m = mint(dir);
    const tree = writeTree(dir);
    expect(m.receipt.evidence.tree).toBe(tree);
    const r = await runHook(dir, sessionWith(dir, m));
    dirtyRefusal(r, tree);
    expect(r.stderr).toContain("tests/k.test.ts");
  }, T);

  test("[review B4] many stray files: the first five are named and the rest are counted", async () => {
    const { dir } = mergeScenario();
    for (const i of [1, 2, 3, 4, 5, 6, 7]) put(dir, `stray-${i}.orig`, "x\n");
    const m = mint(dir);
    const r = await runHook(dir, sessionWith(dir, m));
    dirtyRefusal(r, writeTree(dir));
    const named = [1, 2, 3, 4, 5, 6, 7].filter((i) => r.stderr.includes(`stray-${i}.orig`));
    expect(named.length, show(r)).toBe(5);
    expect(r.stderr).toContain("and 2 more");
  }, T);

  test("[review B4] permit twin — remove the stray files, run gate-check again, and the door opens", async () => {
    const { dir } = mergeScenario();
    put(dir, "tests/k.test.ts.orig", "// mergetool backup\n");
    const dirty = mint(dir);
    dirtyRefusal(await runHook(dir, sessionWith(dir, dirty)), writeTree(dir));
    rmSync(join(dir, "tests/k.test.ts.orig"));
    const clean = mint(dir);
    expect(clean.receipt.evidence.index_matches_worktree).toBe(true);
    const r = await runHook(dir, transcriptFor({ mints: [dirty, clean], roots: [dir, dir] }));
    expectDoorPass(r);
  }, T);

  test("a genuinely stale tree still gets the stale-tree refusal naming both trees", async () => {
    const { dir } = mergeScenario();
    const m = mint(dir);
    const receiptTree = writeTree(dir);
    put(dir, "tests/k.test.ts", "// k resolved by hand\n// and again\n");
    git(dir, "add", "--", "tests/k.test.ts");
    const r = await runHook(dir, sessionWith(dir, m));
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr).toContain("is not the tree");
    expect(r.stderr).toContain(receiptTree);
    expect(r.stderr).not.toMatch(/unstaged changes or untracked files/);
  }, T);
});
