// STE-941 (M_958969) — /dev-process-toolkit:merge: a branch takes in another
// branch through one guarded command.
//
// The deterministic parts live in adapters/_shared/src/merge_skill.ts behind an
// `import.meta.main` front door. This file pins the CONTRACT of that door:
//
//   preflight                      (cwd = the checkout)
//     exit 0, stdout names the branch; or exit 1, stderr `Refusing: <cause>`.
//     Reads git state only: HEAD, the index and every ref are byte-equal after.
//   message                        (stdin JSON, stdout = the commit message)
//     {"source": s, "branch": b,
//      "conflicts":   [{"path","method","reason"}],   method in ours|theirs|combined
//      "adaptations": [{"path","reason"}]}
//     exit 1 + stderr naming the offending method on an unknown method.
//   push-decision --remote <r> [--branch <b>] [--push] [--interactive | --headless]   (cwd = the checkout)
//     the branch is read from git; a --branch that differs refuses; <r> must be a
//     configured remote name. stdout is one JSON object:
//       {"action":"push","argv":["git","push","--",<r>,"refs/heads/<b>:refs/heads/<b>"]}
//       {"action":"ask"}                      (interactive, no --push)
//       {"action":"skip","reason":"..."}      (headless or no mode, no --push; the reason says so)
//     exit 1 + stderr `Refusing:` on an unknown flag (force or otherwise), a
//     protected branch, a refspec, or a remote that is not a configured name.
//
// Permit and forbid twins per case.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const REPO_ROOT = join(PLUGIN_ROOT, "..", "..");
const MERGE_SKILL = join(PLUGIN_ROOT, "adapters", "_shared", "src", "merge_skill.ts");
const GATE_FRONT_DOOR = join(PLUGIN_ROOT, "adapters", "_shared", "src", "gate_receipt.ts");
const TDD_WRAPPER = join(PLUGIN_ROOT, "templates", "hooks", "process", "pre-commit-tdd-orchestrator.sh");
const COMMIT_MSG_HOOK = join(PLUGIN_ROOT, "templates", "git-hooks", "commit-msg.sh");
const SKILL_MD = join(PLUGIN_ROOT, "skills", "merge", "SKILL.md");

const T = 120_000;
const SID = "ste941-session";
const PAST = new Date(Date.now() - 3_600_000).toISOString();

let tmpRoot: string;
let gitEnv: Record<string, string>;

beforeEach(() => {
  tmpRoot = realpathSync(mkdtempSync(join(tmpdir(), "ste-941-merge-skill-")));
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
// helpers
// ---------------------------------------------------------------------------

function gitTry(cwd: string, ...args: string[]): { code: number; out: string; err: string } {
  const r = Bun.spawnSync(["git", "-c", "commit.gpgsign=false", ...args], { cwd, env: gitEnv, stdout: "pipe", stderr: "pipe" });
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

const read = (dir: string, rel: string): string => readFileSync(join(dir, rel), "utf-8");
const lines = (n: number, tag: string): string => Array.from({ length: n }, (_, i) => `// ${tag} line ${i + 1}`).join("\n") + "\n";

interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

function mergeSkill(args: string[], cwd: string, stdin?: string): Run {
  const r = Bun.spawnSync(["bun", "run", MERGE_SKILL, ...args], {
    cwd,
    env: gitEnv,
    stdin: stdin === undefined ? undefined : new Response(stdin).body ?? undefined,
    stdout: "pipe",
    stderr: "pipe",
  });
  return { code: r.exitCode ?? -1, stdout: r.stdout.toString(), stderr: r.stderr.toString() };
}

const preflight = (cwd: string): Run => mergeSkill(["preflight"], cwd);

function composeMessage(cwd: string, input: unknown): Run {
  return mergeSkill(["message"], cwd, JSON.stringify(input));
}

/** Run the shipped commit-msg hook over `text`; returns its exit code and stderr. */
function commitMsgHook(text: string): { code: number; stderr: string } {
  const file = join(tmpRoot, `msg-${Math.random().toString(36).slice(2)}.txt`);
  writeFileSync(file, text);
  const r = Bun.spawnSync(["sh", COMMIT_MSG_HOOK, file], { stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode ?? -1, stderr: r.stderr.toString() };
}

// ---------------------------------------------------------------------------
// AC-STE-941.1 — preflight
// ---------------------------------------------------------------------------

/** A repo on branch `feature`, one commit, `main` also present. */
function featureRepo(name = "repo"): string {
  const dir = join(tmpRoot, name);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  commitFiles(dir, { "a.txt": "a\n", "b.txt": "b\n" }, "base");
  git(dir, "checkout", "-q", "-b", "feature");
  return dir;
}

interface Snapshot {
  head: string;
  headFile: string;
  index: string;
  refs: string;
}

function snapshot(dir: string): Snapshot {
  const gitDir = git(dir, "rev-parse", "--absolute-git-dir");
  const indexPath = join(gitDir, "index");
  return {
    head: gitTry(dir, "rev-parse", "HEAD").out,
    headFile: readFileSync(join(gitDir, "HEAD"), "utf-8"),
    index: existsSync(indexPath) ? createHash("sha256").update(readFileSync(indexPath)).digest("hex") : "none",
    refs: git(dir, "for-each-ref", "--format=%(refname) %(objectname)") + "\n" + gitTry(dir, "symbolic-ref", "-q", "HEAD").out.trim(),
  };
}

function expectRefusal(dir: string, cause: RegExp): void {
  const before = snapshot(dir);
  const r = preflight(dir);
  expect(r.code, `stdout=${r.stdout} stderr=${r.stderr}`).toBe(1);
  expect(r.stderr).toContain("Refusing:");
  expect(r.stderr).toMatch(cause);
  expect(snapshot(dir)).toEqual(before);
}

describe("AC-STE-941.1 — the preflight refuses before any git write, naming the cause", () => {
  test("permit twin — a clean feature branch passes and the output names the branch", () => {
    const dir = featureRepo();
    const before = snapshot(dir);
    const r = preflight(dir);
    expect(r.code, r.stderr).toBe(0);
    expect(r.stdout).toContain("feature");
    expect(snapshot(dir)).toEqual(before);
  }, T);

  test("permit twin — an untracked file is not a tracked change: the preflight passes", () => {
    const dir = featureRepo();
    put(dir, "scratch.txt", "untracked\n");
    const r = preflight(dir);
    expect(r.code, r.stderr).toBe(0);
  }, T);

  test("forbid — on main: refuses naming the protected branch", () => {
    const dir = featureRepo();
    git(dir, "checkout", "-q", "main");
    expectRefusal(dir, /protected[\s\S]*main|main[\s\S]*protected/i);
  }, T);

  test("[review 5] forbid — on main with a tag also named main: the branch is read by full refname", () => {
    const dir = featureRepo();
    git(dir, "checkout", "-q", "main");
    git(dir, "tag", "main");
    expect(git(dir, "symbolic-ref", "--short", "HEAD")).toBe("heads/main");
    expectRefusal(dir, /protected[\s\S]*main|main[\s\S]*protected/i);
  }, T);

  test("forbid — on master: refuses naming the protected branch", () => {
    const dir = featureRepo();
    git(dir, "checkout", "-q", "-b", "master");
    expectRefusal(dir, /protected[\s\S]*master|master[\s\S]*protected/i);
  }, T);

  test("forbid — on the remote's default branch (origin/HEAD -> develop): refuses naming it", () => {
    const src = join(tmpRoot, "src");
    mkdirSync(src, { recursive: true });
    git(src, "init", "-q", "-b", "develop");
    commitFiles(src, { "a.txt": "a\n" }, "base");
    const clone = join(tmpRoot, "clone");
    git(tmpRoot, "clone", "-q", src, clone);
    expect(git(clone, "symbolic-ref", "--short", "refs/remotes/origin/HEAD")).toBe("origin/develop");
    expect(git(clone, "branch", "--show-current")).toBe("develop");
    expectRefusal(clone, /default branch[\s\S]*develop|develop[\s\S]*default branch/i);
  }, T);

  test("[audit] forbid — the default branch of a remote not named origin (upstream/HEAD -> develop)", () => {
    const src = join(tmpRoot, "src-up");
    mkdirSync(src, { recursive: true });
    git(src, "init", "-q", "-b", "develop");
    commitFiles(src, { "a.txt": "a\n" }, "base");
    const clone = join(tmpRoot, "clone-up");
    git(tmpRoot, "clone", "-q", "-o", "upstream", src, clone);
    expect(git(clone, "symbolic-ref", "--short", "refs/remotes/upstream/HEAD")).toBe("upstream/develop");
    expect(git(clone, "branch", "--show-current")).toBe("develop");
    expectRefusal(clone, /default branch[\s\S]*develop|develop[\s\S]*default branch/i);
  }, T);

  test("permit twin — the same clone on a feature branch passes", () => {
    const src = join(tmpRoot, "src");
    mkdirSync(src, { recursive: true });
    git(src, "init", "-q", "-b", "develop");
    commitFiles(src, { "a.txt": "a\n" }, "base");
    const clone = join(tmpRoot, "clone");
    git(tmpRoot, "clone", "-q", src, clone);
    git(clone, "checkout", "-q", "-b", "feature");
    const r = preflight(clone);
    expect(r.code, r.stderr).toBe(0);
  }, T);

  test("forbid — a detached HEAD", () => {
    const dir = featureRepo();
    git(dir, "checkout", "-q", "--detach");
    expectRefusal(dir, /detached/i);
  }, T);

  test("forbid — a staged tracked change", () => {
    const dir = featureRepo();
    put(dir, "a.txt", "a changed\n");
    git(dir, "add", "--", "a.txt");
    expectRefusal(dir, /staged/i);
  }, T);

  test("forbid — an unstaged tracked change", () => {
    const dir = featureRepo();
    put(dir, "b.txt", "b changed\n");
    expect(git(dir, "diff", "--cached", "--name-only")).toBe("");
    expectRefusal(dir, /unstaged/i);
  }, T);

  test("forbid — a merge in progress (MERGE_HEAD), tree otherwise clean", () => {
    const dir = featureRepo();
    const gitDir = git(dir, "rev-parse", "--absolute-git-dir");
    writeFileSync(join(gitDir, "MERGE_HEAD"), git(dir, "rev-parse", "main") + "\n");
    expect(git(dir, "status", "--porcelain", "--untracked-files=no")).toBe("");
    expectRefusal(dir, /merge[^\n]*in progress/i);
  }, T);

  test("forbid — a rebase in progress (rebase-merge/), tree otherwise clean", () => {
    const dir = featureRepo();
    const gitDir = git(dir, "rev-parse", "--absolute-git-dir");
    mkdirSync(join(gitDir, "rebase-merge"), { recursive: true });
    expectRefusal(dir, /rebase[^\n]*in progress/i);
  }, T);

  test("forbid — a cherry-pick in progress (CHERRY_PICK_HEAD), tree otherwise clean", () => {
    const dir = featureRepo();
    const gitDir = git(dir, "rev-parse", "--absolute-git-dir");
    writeFileSync(join(gitDir, "CHERRY_PICK_HEAD"), git(dir, "rev-parse", "main") + "\n");
    expectRefusal(dir, /cherry-pick[^\n]*in progress/i);
  }, T);

  test("forbid — a revert in progress (REVERT_HEAD), tree otherwise clean", () => {
    const dir = featureRepo();
    const gitDir = git(dir, "rev-parse", "--absolute-git-dir");
    writeFileSync(join(gitDir, "REVERT_HEAD"), git(dir, "rev-parse", "main") + "\n");
    expectRefusal(dir, /revert[^\n]*in progress/i);
  }, T);

  test("[review 6] forbid — an unborn branch, even with staged files", () => {
    const dir = join(tmpRoot, "unborn");
    mkdirSync(dir, { recursive: true });
    git(dir, "init", "-q", "-b", "feature");
    put(dir, "a.txt", "a\n");
    git(dir, "add", "a.txt");
    expectRefusal(dir, /unborn|no commits?/i);
  }, T);

  test("[review 6] forbid — a pending sequencer (a multi-commit cherry-pick or revert)", () => {
    const dir = featureRepo();
    const gitDir = git(dir, "rev-parse", "--absolute-git-dir");
    mkdirSync(join(gitDir, "sequencer"), { recursive: true });
    writeFileSync(join(gitDir, "sequencer", "todo"), "pick 0000000 x\n");
    expectRefusal(dir, /(sequencer|cherry-pick or revert)[^\n]*in progress/i);
  }, T);

  test("[review 6] forbid — a bisect in progress (BISECT_LOG)", () => {
    const dir = featureRepo();
    const gitDir = git(dir, "rev-parse", "--absolute-git-dir");
    writeFileSync(join(gitDir, "BISECT_LOG"), "git bisect start\n");
    expectRefusal(dir, /bisect[^\n]*in progress/i);
  }, T);

  test("[review 5] forbid — origin's default branch when refs/remotes/origin/HEAD is unset: read through ls-remote", () => {
    const bare = join(tmpRoot, "dev-remote.git");
    git(tmpRoot, "init", "-q", "--bare", "-b", "develop", bare);
    const dir = join(tmpRoot, "nohead");
    mkdirSync(dir, { recursive: true });
    git(dir, "init", "-q", "-b", "develop");
    commitFiles(dir, { "a.txt": "a\n" }, "base");
    git(dir, "remote", "add", "origin", bare);
    git(dir, "push", "-q", "-u", "origin", "develop");
    expect(gitTry(dir, "symbolic-ref", "-q", "refs/remotes/origin/HEAD").code).not.toBe(0);
    expectRefusal(dir, /default branch[\s\S]*develop|develop[\s\S]*default branch/i);
  }, T);

  test("[review 5] permit — an unreachable remote: a feature branch passes and the output says the default is unknown", () => {
    const dir = featureRepo();
    git(dir, "remote", "add", "origin", join(tmpRoot, "no-such-remote.git"));
    const r = preflight(dir);
    expect(r.code, r.stderr).toBe(0);
    expect(r.stdout + r.stderr).toMatch(/default[^\n]*unknown|unknown[^\n]*default/i);
  }, T);

  test("[review 5] forbid — an unreachable remote does not open main", () => {
    const dir = featureRepo();
    git(dir, "remote", "add", "origin", join(tmpRoot, "no-such-remote.git"));
    git(dir, "checkout", "-q", "main");
    expectRefusal(dir, /protected[\s\S]*main|main[\s\S]*protected/i);
  }, T);

  test("[review 5] forbid — a local branch named origin/develop does not hide origin's default branch develop", () => {
    const src = join(tmpRoot, "src-amb");
    mkdirSync(src, { recursive: true });
    git(src, "init", "-q", "-b", "develop");
    commitFiles(src, { "a.txt": "a\n" }, "base");
    const clone = join(tmpRoot, "clone-amb");
    git(tmpRoot, "clone", "-q", src, clone);
    git(clone, "branch", "origin/develop");
    expect(git(clone, "branch", "--show-current")).toBe("develop");
    expectRefusal(clone, /default branch[\s\S]*develop|develop[\s\S]*default branch/i);
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-941.2 — the push decision
// ---------------------------------------------------------------------------


/** A feature repo whose `origin` is a bare repository that already holds `main`. */
function repoWithRemote(name = "pushrepo", remoteBranch = "main"): { dir: string; bare: string } {
  const bare = join(tmpRoot, `${name}-remote.git`);
  git(tmpRoot, "init", "-q", "--bare", "-b", remoteBranch, bare);
  const dir = featureRepo(name);
  git(dir, "remote", "add", "origin", bare);
  git(dir, "push", "-q", "origin", "main");
  return { dir, bare };
}

function decideIn(dir: string, args: string[]): Run & { json: Record<string, unknown> | null } {
  const r = mergeSkill(["push-decision", ...args], dir);
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(r.stdout) as Record<string, unknown>;
  } catch {
    json = null; // read only by tests that first assert the exit code is 0
  }
  return { ...r, json };
}

const EXACT = (remote: string, b: string) => ["git", "push", "--", remote, `refs/heads/${b}:refs/heads/${b}`];

function expectPushRefused(dir: string, args: string[], label: string): void {
  const r = decideIn(dir, args);
  expect(r.code, `${label}: ${r.stdout}`).toBe(1);
  expect(r.stderr, label).toContain("Refusing:");
  expect(r.stdout, label).not.toContain("argv");
}

describe("AC-STE-941.2 — the push decision pushes only the current branch, only on --push, never forced", () => { // Amended by AC-STE-941.2: the branch comes from git and the argv is an exact refspec
  test("--push (interactive): the argv is exactly git push -- <remote> refs/heads/<b>:refs/heads/<b>", () => {
    const { dir } = repoWithRemote();
    const r = decideIn(dir, ["--remote", "origin", "--branch", "feature", "--push", "--interactive"]);
    expect(r.code, r.stderr).toBe(0);
    expect(r.json).toEqual({ action: "push", argv: EXACT("origin", "feature") });
  }, T);

  test("--push (headless): the same argv; --branch may be left out, the branch is read from git", () => {
    const { dir } = repoWithRemote();
    const r = decideIn(dir, ["--remote", "origin", "--push", "--headless"]);
    expect(r.code, r.stderr).toBe(0);
    expect(r.json).toEqual({ action: "push", argv: EXACT("origin", "feature") });
  }, T);

  test("the argv, run against a bare remote, creates refs/heads/feature and leaves the remote main alone", () => {
    const { dir, bare } = repoWithRemote();
    const mainBefore = git(bare, "rev-parse", "refs/heads/main");
    commitFiles(dir, { "c.txt": "c\n" }, "feature work");
    const r = decideIn(dir, ["--remote", "origin", "--push", "--headless"]);
    expect(r.code, r.stderr).toBe(0);
    const argv = (r.json!.argv as string[]).slice(1);
    git(dir, ...argv);
    expect(git(bare, "rev-parse", "refs/heads/main")).toBe(mainBefore);
    expect(git(bare, "rev-parse", "refs/heads/feature")).toBe(git(dir, "rev-parse", "HEAD"));
  }, T);

  test("no --push, interactive: asks, and does not return an argv", () => {
    const { dir } = repoWithRemote();
    const r = decideIn(dir, ["--remote", "origin", "--interactive"]);
    expect(r.code, r.stderr).toBe(0);
    expect(r.json).toEqual({ action: "ask" });
  }, T);

  test("no --push, headless: does not push and says so", () => {
    const { dir } = repoWithRemote();
    const r = decideIn(dir, ["--remote", "origin", "--headless"]);
    expect(r.code, r.stderr).toBe(0);
    expect(r.json?.action).toBe("skip");
    expect(r.json).not.toHaveProperty("argv");
    expect(String(r.json?.reason)).toMatch(/not push/i);
    expect(String(r.json?.reason)).toContain("--push");
  }, T);

  test("[review P9] no --push and no mode flag: does not push and says so", () => {
    const { dir } = repoWithRemote();
    const r = decideIn(dir, ["--remote", "origin"]);
    expect(r.code, r.stderr).toBe(0);
    expect(r.json?.action).toBe("skip");
    expect(r.json).not.toHaveProperty("argv");
    expect(String(r.json?.reason)).toMatch(/not push/i);
  }, T);

  test("forbid — a force flag is refused, whatever its spelling, and no argv is printed", () => {
    const { dir } = repoWithRemote();
    for (const flag of ["--force", "-f", "--force-with-lease", "--force-if-includes"]) {
      expectPushRefused(dir, ["--remote", "origin", "--branch", "feature", "--push", "--interactive", flag], flag);
    }
  }, T);

  test("[review 1] forbid — a --branch that is a refspec or another branch is refused: feat:main, :feat, HEAD:refs/heads/main, *:*, +feature, -f, main", () => {
    const { dir, bare } = repoWithRemote();
    git(dir, "push", "-q", "origin", "feature");
    const before = git(bare, "for-each-ref", "--format=%(refname) %(objectname)");
    for (const branch of ["feature:main", ":feature", "HEAD:refs/heads/main", "*:*", "+feature", "-f", "refs/heads/feature:refs/tags/x", "main"]) {
      expectPushRefused(dir, ["--remote", "origin", "--branch", branch, "--push", "--interactive"], branch);
    }
    expect(git(bare, "for-each-ref", "--format=%(refname) %(objectname)")).toBe(before);
  }, T);

  test("[review 1] forbid — on a protected branch the push decision refuses even with --push", () => {
    const { dir } = repoWithRemote();
    git(dir, "checkout", "-q", "main");
    expectPushRefused(dir, ["--remote", "origin", "--branch", "main", "--push", "--headless"], "on main");
  }, T);

  test("[review 1] forbid — the remote must be a configured name: a URL, a path or an unknown name is refused", () => {
    const { dir, bare } = repoWithRemote();
    for (const remote of [bare, `file://${bare}`, "https://example.invalid/x.git", "ext::sh -c touch% /tmp/x", "nosuchremote", "-o"]) {
      expectPushRefused(dir, ["--remote", remote, "--branch", "feature", "--push", "--headless"], remote);
    }
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-941.3 — the commit message
// ---------------------------------------------------------------------------

const INPUT = {
  source: "main",
  branch: "feat/ste-9-long-lived",
  conflicts: [
    { path: "src/c.ts", method: "theirs", reason: "main rewrote the module" },
    { path: "tests/k.test.ts", method: "combined", reason: "both sides added cases" },
    { path: "docs/notes.md", method: "ours", reason: "the branch owns this page" },
  ],
  adaptations: [
    { path: "tests/m.test.ts", reason: "the header was renamed upstream" },
    { path: "tests/n.test.ts", reason: "a fixture moved" },
  ],
};

describe("AC-STE-941.3 — the composed message and the shipped commit-msg hook", () => {
  test("the subject is `chore(merge): merge <source> into <branch>`", () => {
    const r = composeMessage(tmpRoot, INPUT);
    expect(r.code, r.stderr).toBe(0);
    expect(r.stdout.split("\n")[0]).toBe("chore(merge): merge main into feat/ste-9-long-lived");
  }, T);

  test("the shipped commit-msg hook accepts the whole message", () => {
    const r = composeMessage(tmpRoot, INPUT);
    expect(r.code, r.stderr).toBe(0);
    const hook = commitMsgHook(r.stdout);
    expect(hook.code, hook.stderr).toBe(0);
  }, T);

  test("the hook accepts a message with no conflicts and no adaptations too", () => {
    const r = composeMessage(tmpRoot, { source: "main", branch: "feature", conflicts: [], adaptations: [] });
    expect(r.code, r.stderr).toBe(0);
    expect(r.stdout.split("\n")[0]).toBe("chore(merge): merge main into feature");
    expect(commitMsgHook(r.stdout).code).toBe(0);
  }, T);

  test("the body lists every conflict on a line with its path, method and reason", () => {
    const r = composeMessage(tmpRoot, INPUT);
    expect(r.code, r.stderr).toBe(0);
    const body = r.stdout.split("\n").slice(1);
    for (const c of INPUT.conflicts) {
      const hits = body.filter((l) => l.includes(c.path));
      expect(hits.length, `one line for ${c.path}`).toBe(1);
      expect(hits[0]).toContain(c.method);
      expect(hits[0]).toContain(c.reason);
    }
  }, T);

  test("the body lists every adaptation on a line with its path and reason", () => {
    const r = composeMessage(tmpRoot, INPUT);
    expect(r.code, r.stderr).toBe(0);
    const body = r.stdout.split("\n").slice(1);
    for (const a of INPUT.adaptations) {
      const hits = body.filter((l) => l.includes(a.path));
      expect(hits.length, `one line for ${a.path}`).toBe(1);
      expect(hits[0]).toContain(a.reason);
    }
  }, T);

  test("the three methods ours, theirs and combined are each accepted", () => {
    for (const method of ["ours", "theirs", "combined"]) {
      const r = composeMessage(tmpRoot, { source: "main", branch: "feature", conflicts: [{ path: "x.ts", method, reason: "r" }], adaptations: [] });
      expect(r.code, `${method}: ${r.stderr}`).toBe(0);
      expect(r.stdout, method).toContain(method);
    }
  }, T);

  test("forbid — an unknown method refuses, names it, and prints no message", () => {
    const r = composeMessage(tmpRoot, { source: "main", branch: "feature", conflicts: [{ path: "x.ts", method: "mine", reason: "r" }], adaptations: [] });
    expect(r.code, r.stdout).toBe(1);
    expect(r.stderr).toContain("Refusing:");
    expect(r.stderr).toContain("mine");
    expect(r.stdout).toBe("");
  }, T);

  const expectMessageRefused = (input: unknown, label: string): void => {
    const r = composeMessage(tmpRoot, input);
    expect(r.code, `${label}: ${r.stdout}`).toBe(1);
    expect(r.stderr, label).toContain("Refusing:");
    expect(r.stderr, label).not.toMatch(/TypeError|\n\s+at /);
    expect(r.stdout, label).toBe("");
  };

  test("[review 3] forbid — a newline in a reason cannot forge a Signed-off-by trailer", () => {
    expectMessageRefused({ ...INPUT, conflicts: [{ path: "x.ts", method: "ours", reason: "r\n\nSigned-off-by: Mallory <m@x>" }] }, "reason");
  }, T);

  test("[review 3] forbid — a newline in the source cannot cut the subject", () => {
    expectMessageRefused({ ...INPUT, source: "origin/main\n\nfeat!: forged" }, "source");
  }, T);

  test("[review 3] forbid — a newline in a path (git allows one) cannot forge footer lines", () => {
    expectMessageRefused({ ...INPUT, adaptations: [{ path: "a.ts\n\nRefs: STE-999\nBREAKING CHANGE: forged", reason: "r" }] }, "path");
  }, T);

  test("[review 3] forbid — a carriage return, a tab or another control character in any field", () => {
    expectMessageRefused({ ...INPUT, branch: "feat\rx" }, "CR in branch");
    expectMessageRefused({ ...INPUT, conflicts: [{ path: "x.ts", method: "ours", reason: "a\u0007b" }] }, "BEL in reason");
    expectMessageRefused({ ...INPUT, adaptations: [{ path: "x\u001b[31m.ts", reason: "r" }] }, "ESC in path");
  }, T);

  test("[review 7] forbid — a malformed input refuses by name, never with a stack trace", () => {
    expectMessageRefused({ source: "main", branch: "feature", conflicts: [] }, "missing adaptations");
    expectMessageRefused({ source: "main", branch: "feature", adaptations: [] }, "missing conflicts");
    expectMessageRefused({ ...INPUT, conflicts: [{ path: "x.ts", method: "ours" }] }, "conflict without reason");
    expectMessageRefused({ ...INPUT, adaptations: [{ path: "x.ts", reason: 7 }] }, "non-string reason");
    expectMessageRefused({ branch: "feature", conflicts: [], adaptations: [] }, "missing source");
  }, T);

  test("[review 4] a 60-character branch name: the subject stays within 72 and the hook accepts the message", () => {
    const branch = "feat/ste-941-" + "a-really-long-branch-name-that-goes-on-and-on".padEnd(47, "x");
    expect(branch.length).toBe(60);
    const r = composeMessage(tmpRoot, { source: "origin/main", branch, conflicts: [], adaptations: [] });
    expect(r.code, r.stderr).toBe(0);
    const subject = r.stdout.split("\n")[0]!;
    expect(subject.length).toBeLessThanOrEqual(72);
    expect(subject.startsWith("chore(merge): merge ")).toBe(true);
    expect(subject).toContain("…");
    const body = r.stdout.split("\n").slice(1).join("\n");
    expect(body).toContain(branch);
    expect(body).toContain("origin/main");
    const hook = commitMsgHook(r.stdout);
    expect(hook.code, hook.stderr).toBe(0);
  }, T);

  test("[review 4] permit twin — a short subject is not shortened and carries no ellipsis", () => {
    const r = composeMessage(tmpRoot, { source: "main", branch: "feature", conflicts: [], adaptations: [] });
    expect(r.stdout.split("\n")[0]).toBe("chore(merge): merge main into feature");
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-941.4 — the prescribed sequence, end to end
// ---------------------------------------------------------------------------

function seedMergeRepo(dir: string): void {
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  commitFiles(
    dir,
    {
      "package.json": '{"name":"fixture","version":"0.0.0","private":true}\n',
      "CLAUDE.md": "<!-- generated by /dev-process-toolkit:setup -->\n# Fixture\n\n## Task Tracking\n\nmode: none\n",
      ".gitignore": ".dpt/\n",
      "src/c.ts": "// c base\n",
      "tests/k.test.ts": "// k base\n",
      "tests/m.test.ts": lines(12, "m"),
    },
    "base",
  );
  const m = lines(12, "m");
  git(dir, "checkout", "-q", "-b", "feature");
  commitFiles(
    dir,
    {
      "src/y.ts": "export const y = 2;\n",
      "src/c.ts": "// c feature\n",
      "tests/k.test.ts": "// k feature\n",
      "tests/m.test.ts": m.replace("// m line 12", "// m line 12 (feature)"),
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
    },
    "main work",
  );
  git(dir, "checkout", "-q", "feature");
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

function bashCall(id: string, command: string, stdout: string): string[] {
  return [
    JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(), message: { content: [{ type: "tool_use", id, name: "Bash", input: { command } }] } }),
    JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: false, content: stdout }] } }),
  ];
}

const userSays = (text: string): string =>
  JSON.stringify({ type: "user", timestamp: new Date().toISOString(), message: { role: "user", content: text } });

describe("AC-STE-941.4 — the prescribed sequence passes the commit-msg hook and the /tdd merge door", () => {
  test("preflight, merge, resolution, an adapted test with its claim, a gate receipt, the composed commit: two parents", async () => {
    const dir = join(tmpRoot, "e2e");
    seedMergeRepo(dir);

    // 1. preflight on the clean feature branch
    const pre = preflight(dir);
    expect(pre.code, pre.stderr).toBe(0);

    // 2. merge, no commit: conflicted
    expect(gitTry(dir, "merge", "--no-ff", "--no-commit", "main").code).not.toBe(0);
    expect(git(dir, "ls-files", "-u")).toContain("tests/k.test.ts");

    // a second preflight now refuses: a merge is in progress
    const mid = preflight(dir);
    expect(mid.code).toBe(1);
    expect(mid.stderr).toMatch(/merge[^\n]*in progress/i);

    // 3. resolution
    put(dir, "tests/k.test.ts", "// k resolved by hand\n");
    put(dir, "src/c.ts", "// c resolved by hand\n");
    git(dir, "add", "--", "tests/k.test.ts", "src/c.ts");
    expect(git(dir, "ls-files", "-u")).toBe("");

    // 4. adaptation of a test the merge broke, with its claim
    put(dir, "tests/m.test.ts", read(dir, "tests/m.test.ts") + "// adapted to the merged header\n");
    git(dir, "add", "--", "tests/m.test.ts");
    const claimLine = `dpt-merge-red: repo=${dir} tests/m.test.ts`;

    // 5. the gate receipt on the staged tree, minted by the shipped front door
    const mintArgs = ["gate-check", dir];
    const mintRun = Bun.spawnSync(["bun", "run", GATE_FRONT_DOOR, ...mintArgs], {
      cwd: dir,
      env: { ...gitEnv, CLAUDE_CODE_SESSION_ID: SID },
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(mintRun.exitCode, mintRun.stderr.toString()).toBe(0);
    const mintOut = mintRun.stdout.toString();
    expect(mintOut).toContain("dpt-receipt: ");

    // 6. the composed message, in a file outside the checkout
    const msg = composeMessage(dir, {
      source: "main",
      branch: "feature",
      conflicts: [
        { path: "tests/k.test.ts", method: "combined", reason: "both sides rewrote the case" },
        { path: "src/c.ts", method: "theirs", reason: "main rewrote the module" },
      ],
      adaptations: [{ path: "tests/m.test.ts", reason: "the header moved upstream" }],
    });
    expect(msg.code, msg.stderr).toBe(0);
    const msgFile = join(tmpRoot, "merge-msg.txt");
    writeFileSync(msgFile, msg.stdout);
    const hook = Bun.spawnSync(["sh", COMMIT_MSG_HOOK, msgFile], { stdout: "pipe", stderr: "pipe" });
    expect(hook.exitCode, hook.stderr.toString()).toBe(0);

    // the /tdd merge door opens: exit 1, one Reminder, no refusal
    const transcript = join(tmpRoot, "transcript.jsonl");
    writeFileSync(
      transcript,
      [userSays("merge main"), ...skillCall(), ...bashCall("b1", `bun run "${GATE_FRONT_DOOR}" gate-check "${dir}"`, mintOut), userSays(claimLine)].join("\n") + "\n",
    );
    const payload = JSON.stringify({
      session_id: SID,
      transcript_path: transcript,
      cwd: dir,
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
      tool_input: { command: `git commit -F ${msgFile}` },
    });
    const proc = Bun.spawn(["bash", TDD_WRAPPER], {
      cwd: dir,
      env: { ...gitEnv, CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT },
      stdin: new Response(payload).body,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
    const exit = await proc.exited;
    expect(exit, stderr).toBe(1);
    expect(stderr.split("Reminder:").length - 1, stderr).toBe(1);
    expect(stderr).not.toContain("Refusing:");

    // 7. commit with the message file, under the shipped commit-msg hook
    mkdirSync(join(dir, ".git", "hooks"), { recursive: true });
    copyFileSync(COMMIT_MSG_HOOK, join(dir, ".git", "hooks", "commit-msg"));
    chmodSync(join(dir, ".git", "hooks", "commit-msg"), 0o755);
    const commit = gitTry(dir, "commit", "-q", "-F", msgFile);
    expect(commit.code, commit.err).toBe(0);

    expect(git(dir, "log", "-1", "--format=%s")).toBe("chore(merge): merge main into feature");
    expect(git(dir, "rev-list", "--parents", "-n", "1", "HEAD").split(" ").length).toBe(3);
    expect(git(dir, "status", "--porcelain", "--untracked-files=no")).toBe("");
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-941.5 / .6 — the SKILL.md
// ---------------------------------------------------------------------------

function skillText(): string {
  expect(existsSync(SKILL_MD), `${SKILL_MD} exists`).toBe(true);
  return readFileSync(SKILL_MD, "utf-8");
}

function frontmatter(text: string): string {
  const m = text.match(/^---\n([\s\S]*?)\n---\n/);
  expect(m, "SKILL.md opens with frontmatter").not.toBeNull();
  return m![1]!;
}

describe("AC-STE-941.5 — SKILL.md orders the steps, states every stop, never forks", () => {
  test("the seven steps appear in order", () => {
    const text = skillText();
    const landmarks: Array<[string, RegExp]> = [
      ["preflight front door", /merge_skill\.ts\s+preflight/],
      ["merge with no commit", /git merge --no-ff --no-commit/],
      ["resolution", /resol(ution|ve)/i],
      ["adaptation with claims", /dpt-merge-red:/],
      ["gate-check Skill", /dev-process-toolkit:gate-check/],
      ["commit with a message file", /git commit -F/],
      ["push decision", /merge_skill\.ts\s+push-decision/],
    ];
    let from = 0;
    for (const [name, re] of landmarks) {
      const rest = text.slice(from);
      const m = rest.match(re);
      expect(m, `${name} appears after position ${from}`).not.toBeNull();
      from += m!.index! + m![0].length;
    }
  });

  test("the commit message comes from the front door's message verb", () => {
    expect(skillText()).toMatch(/merge_skill\.ts\s+message/);
  });

  test("each stop is stated: red at HEAD or the source, a production edit outside the conflicts, more than ten adaptations, a gate red after two rounds", () => {
    const text = skillText();
    expect(text).toMatch(/red at (`?HEAD`?|the source)/i);
    expect(text).toMatch(/red at[^\n]*(source)|source[^\n]*red/i);
    expect(text).toMatch(/production[^\n]*outside[^\n]*conflict/i);
    expect(text).toMatch(/more than (ten|10)[^\n]*adaptation|adaptation[^\n]*more than (ten|10)/i);
    expect(text).toMatch(/two (fix )?rounds/i);
  });

  test("a stopped merge is left in place and `git merge --abort` is suggested, never run", () => {
    const text = skillText();
    expect(text).toMatch(/leaves? the merge in place|merge (is )?left in place|leave the merge in place/i);
    const abortLines = text.split("\n").filter((l) => l.includes("git merge --abort"));
    expect(abortLines.length).toBeGreaterThan(0);
    expect(abortLines.some((l) => /\b(never|do not|don't|without running|not run|only suggest|suggest)/i.test(l))).toBe(true);
  });

  test("[review P5] every line that names `git merge --abort` says never to run it", () => {
    // Each mention is checked on its own: the words just before it must forbid
    // running it or merely suggest it, so a negation elsewhere on the line
    // ("do not undo anything; run `git merge --abort`") does not excuse it.
    const text = skillText();
    const mentions = [...text.matchAll(/`?git merge --abort`?/g)];
    expect(mentions.length).toBeGreaterThan(0);
    const imperative = mentions
      .map((m) => text.slice(Math.max(0, m.index! - 40), m.index!))
      .filter((before) => !/(never run|do not run|don't run|not run|without running|suggests?|recommends?)\s*$/i.test(before));
    expect(imperative).toEqual([]);
  });

  test("[review P8] no line checks out or restores a ref in this checkout", () => {
    const lines = skillText().split("\n").filter((l) => /git (checkout|switch|restore)\b/.test(l));
    const inCheckout = lines.filter((l) => !/\b(never|do not|don't)\b/i.test(l));
    expect(inCheckout).toEqual([]);
  });

  test("[review 8] a merge that is already up to date is a stop", () => {
    const text = skillText();
    expect(text).toMatch(/already up to date/i);
    const stops = text.slice(text.indexOf("## Stops"));
    expect(stops).toMatch(/already up to date/i);
  });

  test("it never runs as a fork: no context: fork, no agent key, and the prose says so", () => {
    const text = skillText();
    const fm = frontmatter(text);
    expect(fm).not.toMatch(/^context:\s*fork/m);
    expect(fm).not.toMatch(/^agent:/m);
    expect(text).toMatch(/never (runs?|run) as a fork|not (a|run as a) fork|no fork|never forks?/i);
  });
});

describe("AC-STE-941.6 — user-invocable, model-invocable, listed in the README", () => {
  test("frontmatter names the skill, takes [<source-ref>] [--push], and is neither hidden from the menu nor from the model", () => {
    const fm = frontmatter(skillText());
    expect(fm).toMatch(/^name:\s*merge\s*$/m);
    expect(fm).toMatch(/^description:\s*\S/m);
    expect(fm).toMatch(/^argument-hint:.*--push/m);
    expect(fm).not.toMatch(/^user-invocable:\s*false/m);
    expect(fm).not.toMatch(/^disable-model-invocation:\s*true/m);
  });

  test("README's Commands table has a /merge row that shows --push", () => {
    const readme = readFileSync(join(REPO_ROOT, "README.md"), "utf-8");
    const rows = readme.split("\n").filter((l) => /^\|\s*`\/merge`\s*\|/.test(l));
    expect(rows.length).toBe(1);
    expect(rows[0]).toContain("--push");
  });
});

// ---------------------------------------------------------------------------
// Review round 2 leftovers (R2-1, P10b, P19, step 5)
// ---------------------------------------------------------------------------

/** A remote whose transport helper hangs: it logs each call, its env and its pids, then sleeps. */
function hangingRemote(dir: string): { env: Record<string, string>; log: string } {
  const bin = join(tmpRoot, "hang-bin");
  const log = join(tmpRoot, "hang-log");
  mkdirSync(bin, { recursive: true });
  mkdirSync(log, { recursive: true });
  const helper = join(bin, "git-remote-hang");
  writeFileSync(
    helper,
    '#!/bin/sh\necho call >> "$HANG_LOG/calls"\necho "${GIT_SSH_COMMAND-unset}" >> "$HANG_LOG/ssh"\necho $$ >> "$HANG_LOG/pids"\nsleep 300 &\necho $! >> "$HANG_LOG/pids"\nwait\n',
  );
  chmodSync(helper, 0o755);
  git(dir, "remote", "add", "origin", "hang::x");
  return { env: { ...gitEnv, PATH: `${bin}:${process.env.PATH}`, HANG_LOG: log, DPT_MERGE_LSREMOTE_TIMEOUT_S: "1" }, log };
}

function runWith(args: string[], cwd: string, env: Record<string, string>): Run & { ms: number } {
  const t0 = Date.now();
  const r = Bun.spawnSync(["bun", "run", MERGE_SKILL, ...args], { cwd, env, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode ?? -1, stdout: r.stdout.toString(), stderr: r.stderr.toString(), ms: Date.now() - t0 };
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("AC-STE-941.1 — [review R2-1] the ls-remote fallback is bounded, leaves no child behind, and never prompts", () => {
  test("a hanging transport helper: the preflight returns within its bound, says the default is unknown, and no helper process survives", async () => {
    const dir = featureRepo();
    const { env, log } = hangingRemote(dir);
    const r = runWith(["preflight"], dir, env);
    expect(r.code, r.stderr).toBe(0);
    expect(r.ms).toBeLessThan(8000);
    expect(r.stdout + r.stderr).toMatch(/default[^\n]*unknown|unknown[^\n]*default/i);
    const pids = readFileSync(join(log, "pids"), "utf-8").split("\n").filter(Boolean).map(Number);
    expect(pids.length).toBeGreaterThanOrEqual(2);
    let left = pids.filter(alive);
    for (let i = 0; i < 20 && left.length > 0; i++) {
      await Bun.sleep(100);
      left = pids.filter(alive);
    }
    for (const p of left) process.kill(p, "SIGKILL"); // never leave the fixture's sleeper running
    expect(left).toEqual([]);
  }, T);

  test("ssh cannot prompt: GIT_SSH_COMMAND is `ssh -o BatchMode=yes` when the caller set none, and the caller's own is kept", () => {
    const dir = featureRepo();
    const { env, log } = hangingRemote(dir);
    delete env.GIT_SSH_COMMAND;
    delete env.GIT_SSH;
    runWith(["preflight"], dir, env);
    runWith(["preflight"], dir, { ...env, GIT_SSH_COMMAND: "ssh -o Custom=yes" });
    const seen = readFileSync(join(log, "ssh"), "utf-8").split("\n").filter(Boolean);
    expect(seen).toEqual(["ssh -o BatchMode=yes", "ssh -o Custom=yes"]);
  }, T);

  test("push-decision looks each remote's default up at most once per call", () => {
    const dir = featureRepo();
    const { env, log } = hangingRemote(dir);
    const r = runWith(["push-decision", "--remote", "origin", "--headless"], dir, env);
    expect(r.code, r.stderr).toBe(0);
    expect(readFileSync(join(log, "calls"), "utf-8").split("\n").filter(Boolean).length).toBe(1);
  }, T);
});

describe("AC-STE-941.1 — [review R3-1] the lookup timeout is finite whole seconds, clamped, and leaves no child behind", () => {
  test("lsRemoteTimeoutSeconds: whole seconds pass, above 60 clamps to 60, anything else falls back to 10, and the old _MS name is not read", async () => {
    const { lsRemoteTimeoutSeconds } = await import(MERGE_SKILL);
    const of = (v: string | undefined) => lsRemoteTimeoutSeconds(v === undefined ? {} : { DPT_MERGE_LSREMOTE_TIMEOUT_S: v });
    expect(of("1")).toBe(1);
    expect(of("60")).toBe(60);
    expect(of("61")).toBe(60);
    expect(of("1e12")).toBe(60);
    for (const bad of ["Infinity", "-Infinity", "NaN", "0", "-5", "abc", "1.5", "", " ", undefined]) expect(of(bad), String(bad)).toBe(10);
    expect(lsRemoteTimeoutSeconds({ DPT_MERGE_LSREMOTE_TIMEOUT_MS: "1" })).toBe(10);
  });

  test("Infinity does not kill the bound: the preflight waits out the 10 s default, reports the default unknown, and no helper survives", async () => {
    const dir = featureRepo();
    const { env, log } = hangingRemote(dir);
    const r = runWith(["preflight"], dir, { ...env, DPT_MERGE_LSREMOTE_TIMEOUT_S: "Infinity" });
    expect(r.code, r.stderr).toBe(0);
    expect(r.ms).toBeGreaterThanOrEqual(9000);
    expect(r.ms).toBeLessThan(25000);
    expect(r.stdout + r.stderr).toMatch(/default[^\n]*unknown|unknown[^\n]*default/i);
    const pids = readFileSync(join(log, "pids"), "utf-8").split("\n").filter(Boolean).map(Number);
    let left = pids.filter(alive);
    for (let i = 0; i < 20 && left.length > 0; i++) {
      await Bun.sleep(100);
      left = pids.filter(alive);
    }
    for (const p of left) process.kill(p, "SIGKILL");
    expect(left).toEqual([]);
  }, T);

  test("an empty GIT_SSH_COMMAND counts as unset: ssh still runs in batch mode", () => {
    const dir = featureRepo();
    const { env, log } = hangingRemote(dir);
    delete env.GIT_SSH;
    runWith(["preflight"], dir, { ...env, GIT_SSH_COMMAND: "" });
    expect(readFileSync(join(log, "ssh"), "utf-8").split("\n").filter(Boolean)).toEqual(["ssh -o BatchMode=yes"]);
  }, T);
});

describe("AC-STE-941.3 — [review P10b, P19] C1 and line-separator characters, and a cut inside a multi-byte character", () => {
  test("[P10b] U+0085, U+2028 and U+2029 in a field are refused", () => {
    for (const ch of ["\u0085", " ", " "]) {
      const r = composeMessage(tmpRoot, { ...INPUT, conflicts: [{ path: "x.ts", method: "ours", reason: `a${ch}b` }] });
      expect(r.code, JSON.stringify(ch)).toBe(1);
      expect(r.stderr).toContain("Refusing:");
      expect(r.stdout).toBe("");
    }
  }, T);

  test("[P19] when the cut point falls inside a multi-byte character, the subject stays valid UTF-8 within 72 bytes", () => {
    const branch = "feat/ste-1-" + "日本語".repeat(10);
    const r = composeMessage(tmpRoot, { source: "main", branch, conflicts: [], adaptations: [] });
    expect(r.code, r.stderr).toBe(0);
    const subject = r.stdout.split("\n")[0]!;
    expect(subject).not.toContain("�");
    expect(Buffer.byteLength(subject)).toBeLessThanOrEqual(72);
    expect(subject.endsWith("…")).toBe(true);
    expect(branch.startsWith(subject.slice("chore(merge): merge main into ".length, -1))).toBe(true);
    const hook = commitMsgHook(r.stdout);
    expect(hook.code, hook.stderr).toBe(0);
  }, T);
});

describe("AC-STE-941.5 — [review 8] the gate's fix rounds are bound by step 3's limits", () => {
  test("step 5 says its fix rounds stay within step 3's limits", () => {
    const text = skillText();
    const step5 = text.slice(text.indexOf("## 5."), text.indexOf("## 6."));
    expect(step5).toMatch(/step 3/i);
    expect(step5).toMatch(/conflicted paths and tests/i);
  });
});
