// STE-982 (M_fa0afa) — what the hooks ask git.
// AC-STE-982.10 to AC-STE-982.13. Every repository here is temporary.

import { afterAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
  chmodSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";

import { applyArchiveMove, git, makeArchiveRepo, writeAt } from "./_archive_only_fixture";
import {
  bareTranscript,
  baseEnv,
  cleanup,
  codeRepo,
  fakeGit,
  PR_HOOK,
  runHook,
  show,
  SRC,
  tempDir,
  TDD_HOOK,
} from "./_m_24ce48_ste974_fixture";
import { isRemoteHeadEqualToHead, isStagedArchiveOnly } from "../adapters/_shared/src/archive_only_change";

// Shared fixtures live for the whole file, so teardown runs once.
afterAll(cleanup);

/** Evaluate one export of a shared module in a child, under `env`. */
function evaluate(module: string, expression: string, env: Record<string, string> = {}): unknown {
  const code = `import * as m from ${JSON.stringify(join(SRC, module))};
process.stdout.write(JSON.stringify(await (async () => ${expression})()));`;
  const p = Bun.spawnSync([process.execPath, "-e", code], { env: baseEnv(env), timeout: 25_000 });
  if (p.exitCode !== 0) throw new Error(`child failed: ${p.stderr.toString()}`);
  return JSON.parse(p.stdout.toString());
}

// ------------------------------------------------------------ AC-STE-982.10

const BRANCH = "fix/x";

/** A checkout on `fix/x` holding one archive-only commit. */
function branchRepo(): string {
  const repo = makeArchiveRepo(join(tempDir("remote"), "repo"));
  git(repo, "checkout", "-q", "-b", BRANCH);
  applyArchiveMove(repo);
  git(repo, "commit", "-q", "-m", "chore(specs): archive FX-1");
  return repo;
}

/** Make `url` the remote of the checked-out branch. */
function track(repo: string, url: string, name = "other"): void {
  git(repo, "remote", "add", name, url);
  git(repo, "config", `branch.${BRANCH}.remote`, name);
}

describe("AC-STE-982.10 — a remote that is the same repository vouches for nothing", () => {
  const SAME: [string, (repo: string) => string][] = [
    ["its own path", (r) => r],
    ["its own git directory", (r) => join(r, ".git")],
    ["a file:// address", (r) => `file://${r}`],
    ["a relative path", (r) => `../${basename(r)}`],
    ["the path ./", () => "./"],
    [
      "a symlink to it",
      (r) => {
        const link = join(tempDir("link"), "alias");
        symlinkSync(r, link);
        return link;
      },
    ],
    [
      "a linked worktree of it",
      (r) => {
        const wt = join(tempDir("wt"), "wt");
        git(r, "worktree", "add", "-q", "--detach", wt);
        return wt;
      },
    ],
    [
      "an address git rewrites to it",
      (r) => {
        git(r, "config", `url.${r}.insteadOf`, "fixture:self");
        return "fixture:self";
      },
    ],
  ];

  test.each(SAME)("%s", (_name, url) => {
    const repo = branchRepo();
    track(repo, url(repo));
    expect(isRemoteHeadEqualToHead(repo)).toBe(false);
  });

  test("the default remote origin pointing at the same repository", () => {
    const repo = branchRepo();
    git(repo, "remote", "add", "origin", repo);
    expect(isRemoteHeadEqualToHead(repo)).toBe(false);
  });

  test("a linked worktree whose remote is the main checkout", () => {
    const repo = branchRepo();
    const wt = join(tempDir("wt"), "wt");
    git(repo, "checkout", "-q", "main");
    git(repo, "worktree", "add", "-q", wt, BRANCH);
    track(wt, repo);
    expect(isRemoteHeadEqualToHead(wt)).toBe(false);
  });

  test("a local bare repository keeps today's answer", () => {
    const repo = branchRepo();
    const bare = join(tempDir("bare"), "r.git");
    mkdirSync(bare);
    git(bare, "init", "-q", "--bare");
    track(repo, bare);
    git(repo, "push", "-q", "other", BRANCH);
    expect(isRemoteHeadEqualToHead(repo)).toBe(true);
  });

  test("a separate clone keeps today's answer", () => {
    const repo = branchRepo();
    const clone = join(tempDir("clone"), "c");
    git(repo, "clone", "-q", "--no-local", repo, clone);
    track(repo, clone);
    expect(isRemoteHeadEqualToHead(repo)).toBe(true);
  });

  test("the pull request hook gives no archive-only pass on a remote that is the same repository", async () => {
    const repo = branchRepo();
    git(repo, "remote", "add", "origin", `file://${repo}`);
    git(repo, "fetch", "-q", "origin");
    git(repo, "remote", "set-head", "origin", "main");
    const r = await runHook(PR_HOOK, repo, bareTranscript(), "gh pr create --fill --base main");
    expect(
      {
        exit: r.exitCode,
        refuses: r.stderr.includes("Refusing:"),
        note: r.stderr.includes("a remote that is this same repository"),
        remedy: r.stderr.includes("git push -u <remote>"),
      },
      show(r),
    ).toEqual({ exit: 2, refuses: true, note: true, remedy: true });
  });
});

// ------------------------------------------------------------ AC-STE-982.11

const tree = (repo: string, env: Record<string, string> = {}): unknown =>
  evaluate("merge_provenance.ts", `m.stagedTree(${JSON.stringify(repo)})`, env);

/** A checkout with a staged change, and the tree git itself writes for it. */
function stagedRepo(): { repo: string; expected: string } {
  const repo = makeArchiveRepo(join(tempDir("tree"), "repo"));
  writeAt(repo, "src/app.ts", "export const app = 2;\n");
  writeAt(repo, "src/more.ts", "export const more = 1;\n");
  git(repo, "add", "-A");
  return { repo, expected: git(repo, "write-tree").trim() };
}

/** Every file of the git directory, objects aside. */
const gitDirFiles = (repo: string): string[] =>
  (readdirSync(join(repo, ".git"), { recursive: true }) as string[]).filter((f) => !/^objects(\/|$)/.test(f)).sort();

/** A `git` that notes the index file of each `write-tree` call. */
function indexSpy(fail = false): { env: Record<string, string>; indexFiles(): string[] } {
  const dir = tempDir("spy");
  const log = join(dir, "index.log");
  writeFileSync(log, "");
  writeFileSync(
    join(dir, "git"),
    [
      "#!/bin/sh",
      'for a in "$@"; do',
      '  if [ "$a" = write-tree ]; then',
      `    printf '%s\\n' "$GIT_INDEX_FILE" >> '${log}'`,
      ...(fail ? ["    exit 1"] : []),
      "  fi",
      "done",
      `exec '${Bun.which("git")}' "$@"`,
      "",
    ].join("\n"),
  );
  chmodSync(join(dir, "git"), 0o755);
  return {
    env: { PATH: `${dir}:${process.env.PATH ?? ""}` },
    indexFiles: () => readFileSync(log, "utf-8").split("\n").slice(0, -1),
  };
}

describe("AC-STE-982.11 — the staged tree comes from a copy of the index", () => {
  test("a held index.lock changes no answer and stays in place", () => {
    const { repo, expected } = stagedRepo();
    writeFileSync(join(repo, ".git", "index.lock"), "held");
    expect({ tree: tree(repo), lock: readFileSync(join(repo, ".git", "index.lock"), "utf-8") }).toEqual({
      tree: expected,
      lock: "held",
    });
  });

  test("a held index.lock changes no answer in a linked worktree", () => {
    const { repo } = stagedRepo();
    const wt = join(tempDir("wt"), "wt");
    git(repo, "worktree", "add", "-q", "--detach", wt);
    writeAt(wt, "src/wt.ts", "export const wt = 1;\n");
    git(wt, "add", "-A");
    const expected = git(wt, "write-tree").trim();
    writeFileSync(join(repo, ".git", "worktrees", "wt", "index.lock"), "");
    expect(tree(wt)).toBe(expected);
  });

  test("each run has a copy of its own inside the git directory, removed afterwards", () => {
    const { repo, expected } = stagedRepo();
    const spy = indexSpy();
    const got = [tree(repo, spy.env), tree(repo, spy.env)];
    const used = spy.indexFiles();
    expect(got).toEqual([expected, expected]);
    expect({
      runs: used.length,
      distinct: new Set(used).size,
      insideGitDir: used.every((f) => f.startsWith(join(repo, ".git") + "/")),
      theIndexItself: used.includes(join(repo, ".git", "index")),
      leftOver: used.filter((f) => existsSync(f) && f !== join(repo, ".git", "index")),
    }).toEqual({ runs: 2, distinct: 2, insideGitDir: true, theIndexItself: false, leftOver: [] });
  });

  test("the copy is removed when write-tree fails", () => {
    const { repo } = stagedRepo();
    const before = gitDirFiles(repo);
    const spy = indexSpy(true);
    const got = tree(repo, spy.env);
    const [used] = spy.indexFiles();
    expect({
      tree: got,
      copy: used !== undefined && used !== "" && used !== join(repo, ".git", "index"),
      files: gitDirFiles(repo),
    }).toEqual({ tree: null, copy: true, files: before });
  });

  test("a copy left behind by a kill does no harm to later runs or to git", () => {
    const { repo, expected } = stagedRepo();
    const spy = indexSpy();
    tree(repo, spy.env);
    const [used] = spy.indexFiles();
    const index = join(repo, ".git", "index");
    expect(used !== undefined && used !== "" && used !== index, `write-tree read ${used}`).toBe(true);
    mkdirSync(dirname(used!), { recursive: true });
    writeFileSync(used!, "left behind");
    writeFileSync(`${used}.lock`, "");
    expect({ tree: tree(repo), status: git(repo, "status", "--porcelain").split("\n").filter(Boolean).length }).toEqual({
      tree: expected,
      status: 2,
    });
  });

  test("a split index gives the same tree, with index.lock held", () => {
    const { repo, expected } = stagedRepo();
    git(repo, "update-index", "--split-index");
    const shared = readdirSync(join(repo, ".git")).filter((f) => f.startsWith("sharedindex."));
    expect(shared.length).toBeGreaterThan(0);
    writeFileSync(join(repo, ".git", "index.lock"), "");
    expect(tree(repo)).toBe(expected);
  });
});

// ------------------------------------------------------------ AC-STE-982.12

/** A merge in progress whose conflicted test file is resolved and staged. */
function resolvedMerge(): string {
  const repo = codeRepo();
  const line = (first: string): string =>
    [first, ...Array.from({ length: 9 }, (_, i) => `// a line ${i + 1}`)].join("\n") + "\n";
  const commit = (first: string): void => {
    writeAt(repo, "tests/a.test.ts", line(first));
    git(repo, "commit", "-q", "-am", `test: ${first}`);
  };
  git(repo, "checkout", "-q", "-b", "side");
  commit("// side");
  git(repo, "checkout", "-q", "main");
  commit("// main");
  try {
    git(repo, "merge", "-q", "side");
  } catch {
    // The conflict is the point.
  }
  writeAt(repo, "tests/a.test.ts", line("// resolved by hand"));
  git(repo, "add", "-A");
  if (!existsSync(join(repo, ".git", "MERGE_HEAD"))) throw new Error("no merge in progress");
  return repo;
}

describe("AC-STE-982.12 — an unreadable staged tree is named in the refusal", () => {
  test("the /tdd hook says so and says to try again", async () => {
    const repo = resolvedMerge();
    const fake = fakeGit({ mode: "exit127", match: "(^| )write-tree( |$)" });
    const r = await runHook(TDD_HOOK, repo, bareTranscript(), "git commit --no-edit", fake.env);
    expect(
      {
        exit: r.exitCode,
        askedForTheTree: fake.calls().some((c) => /(^| )write-tree( |$)/.test(c)),
        saysTree: /staged tree[^\n]*(could not|cannot|can't|unable)|(could not|cannot|can't|unable)[^\n]*staged tree/i.test(r.stderr),
        saysAgain: /try again|retry/i.test(r.stderr),
        asksForTdd: /run \/dev-process-toolkit:tdd|tdd Skill tool_use not found/i.test(r.stderr),
      },
      show(r),
    ).toEqual({ exit: 2, askedForTheTree: true, saysTree: true, saysAgain: true, asksForTdd: false });
  });
});

// ------------------------------------------------------------ AC-STE-982.13

const frStub = (i: number): string =>
  ["---", `title: Stub ${i}`, "status: active", "archived_at: null", "---", "", `# Stub ${i}`, "", "Body.", ""].join("\n");

/** A checkout with `n` committed FR files, on a branch. */
function manyFrRepo(n: number): string {
  const repo = makeArchiveRepo(join(tempDir("many"), "repo"));
  for (let i = 0; i < n; i++) writeAt(repo, `specs/frs/S-${i}.md`, frStub(i));
  if (n > 0) {
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", "chore: stubs");
  }
  git(repo, "checkout", "-q", "-b", BRANCH);
  return repo;
}

/** Stage `sources` new source files and the archive move of `moves` FR files. */
function mixedRepo(sources: number, moves = 0): string {
  const repo = manyFrRepo(moves);
  for (let i = 0; i < sources; i++) writeAt(repo, `src/n${i}.ts`, `export const n = ${i};\n`);
  if (moves > 0) mkdirSync(join(repo, "specs/frs/archive"), { recursive: true });
  for (let i = 0; i < moves; i++) renameSync(join(repo, `specs/frs/S-${i}.md`), join(repo, `specs/frs/archive/S-${i}.md`));
  git(repo, "add", "-A");
  return repo;
}

/** The verdict of one archive-only reader, and how many git calls it cost. */
function counted(repo: string, expression: string): { verdict: unknown; calls: number } {
  const fake = fakeGit();
  const verdict = evaluate("archive_only_change.ts", expression, fake.env);
  return { verdict, calls: fake.calls().length };
}
const staged = (repo: string) => counted(repo, `m.isStagedArchiveOnly(${JSON.stringify(repo)})`);
const branch = (repo: string) => counted(repo, `m.isBranchArchiveOnly(${JSON.stringify(repo)}, "main")`);
const commitAll = (repo: string): string => {
  git(repo, "commit", "-q", "-m", "chore: change");
  return repo;
};

describe("AC-STE-982.13 — the list of changed files is read first", () => {
  test("500 staged source files cost the git calls of 1", () => {
    const one = staged(mixedRepo(1));
    expect(staged(mixedRepo(500))).toEqual({ verdict: false, calls: one.calls });
  });

  test("250 archive moves beside one source file cost the git calls of 1 source file", () => {
    const one = staged(mixedRepo(1));
    expect(staged(mixedRepo(1, 250))).toEqual({ verdict: false, calls: one.calls });
  });

  test("the branch check costs the same for 1 and for 500 files", () => {
    const one = branch(commitAll(mixedRepo(1)));
    expect(branch(commitAll(mixedRepo(500)))).toEqual({ verdict: false, calls: one.calls });
  });

  test("a staged set of archive moves alone is still compared and passes", () => {
    const repo = branchRepo();
    git(repo, "reset", "-q", "--soft", "HEAD~1");
    expect(isStagedArchiveOnly(repo)).toBe(true);
  });
});
