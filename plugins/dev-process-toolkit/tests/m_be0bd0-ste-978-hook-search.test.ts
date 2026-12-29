// AC-STE-978.12 — how the commit hook finds the projects of a checkout, and what it does when git does not list them.

import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { APP, DOCUMENT, DOC_REL, SRC, V, cleanup, finding, git, lensRepo, mutatedSrc, ok, put, recorded, repo, run, tempDir } from "./_m_be0bd0_fixture";
import { GATE, gitWhen, gitWithoutBranch, hook, transcript } from "./_m_be0bd0_hook_fixture";
import { broken, cleanup as cleanupGit } from "./_m_24ce48_ste974_fixture";

cleanup();
afterAll(cleanupGit);
const T = 180_000;
const MANIFEST = "best_practices:\n  - name: api-rules\n    path: docs/api-rules.md\n";
const MISSED = "Reminder: best-practices projects in subfolders could not all be checked: ";

type Env = Record<string, string>;
/** A checkout whose project is in `at`, with one finding left open there. */
function nested(at: string): { root: string; id: string } {
  const root = repo({ files: { ".gitignore": ".dpt/\n", "README.md": "x\n", [`${at}/specs/best-practices.yaml`]: MANIFEST, [`${at}/${DOC_REL}`]: DOCUMENT, [`${at}/${APP}`]: V(1) } });
  const project = join(root, at);
  put(project, APP, V(2));
  const [id] = recorded(project, [finding()]);
  ok(project, ["finish"]);
  git(root, "add", "-A");
  return { root, id: id! };
}
const commit = (root: string, env: Env = {}, command = "git commit -m x", cwd = root) => hook(GATE, cwd, command, transcript(root), undefined, env);
const lines = (text: string) => text.split("\n").filter((line) => line !== "");
const noSearch = () => broken("killed", "with-tree").env;

describe("git does not list the manifests", () => {
  test("a project in a subfolder is found on disk, from wherever the commit runs", () => {
    const { root, id } = nested("web");
    for (const command of ["git commit -m x", "cd web && git commit -m x", "git -C web commit -m x"]) {
      for (const env of [{}, noSearch()]) {
        const r = commit(root, env, command);
        expect([command, r.code, r.err.includes(id), r.err.includes(MISSED)]).toEqual([command, 2, true, false]);
      }
    }
  }, T);

  test("a project below the depth limit: one line and exit 1; found when the commit runs in its folder", () => {
    const deep = Array.from({ length: 12 }, (_, i) => `d${i}`).join("/");
    const { root, id } = nested(deep);
    expect(commit(root).err).toContain(id);
    const r = commit(root, noSearch());
    expect([r.code, lines(r.err).length, r.err.startsWith(MISSED), r.err.includes("killed by signal")]).toEqual([1, 1, true, true]);
    for (const command of [`cd ${deep} && git commit -m x`, `git -C ${deep} commit -m x`]) {
      const inside = commit(root, noSearch(), command);
      expect([inside.code, inside.err.includes(id), inside.err.includes(MISSED)]).toEqual([2, true, true]);
    }
  }, T);

  test("more folders than the limit: one line and exit 1", () => {
    const { root, id } = nested("web");
    for (let i = 0; i < 5_100; i++) mkdirSync(join(root, "a", `f${i}`), { recursive: true });
    // The search goes level by level, so the project beside them is still found.
    const r = commit(root, noSearch());
    expect([r.code, r.err.includes(id), r.err.includes(MISSED)]).toEqual([2, true, true]);
    ok(join(root, "web"), ["verdict", id, "claim-false", "No."]);
    ok(join(root, "web"), ["finish"]);
    const closed = commit(root, noSearch());
    expect([closed.code, lines(closed.err).length]).toEqual([1, 1]);
    expect(commit(root)).toEqual({ code: 0, out: "", err: "" });
  }, T);

  test("another checkout and `node_modules` below this one are not its projects", () => {
    const root = repo({ files: { ".gitignore": ".dpt/\nnode_modules/\ninner/\n", "README.md": "x\n" } });
    const other = nested("web").root;
    for (const place of ["inner", "node_modules/p"]) {
      mkdirSync(dirname(join(root, place)), { recursive: true });
      Bun.spawnSync(["cp", "-R", place === "inner" ? other : join(other, "web"), join(root, place)]);
    }
    put(root, "a.ts", V(1));
    git(root, "add", "-A");
    expect(commit(root, noSearch())).toEqual({ code: 0, out: "", err: "" });
  }, T);

  test("a repository without a commit: git still lists the index, and nothing is said", () => {
    const root = repo({ files: {} });
    git(root, "checkout", "-q", "--orphan", "fresh");
    put(root, "a.ts", V(1));
    git(root, "add", "-A");
    for (let i = 0; i < 5_100; i++) mkdirSync(join(root, "a", `f${i}`), { recursive: true });
    expect(commit(root)).toEqual({ code: 0, out: "", err: "" });
  }, T);
});

describe("mutations", () => {
  const code = (root: string, env: Env, file: string, name: string, change: ((line: string) => string) | null) => {
    const plugin = dirname(dirname(dirname(mutatedSrc(file, (l) => l.includes(`// mutation: ${name}`), change))));
    return hook(GATE, root, "git commit -m x", transcript(root), plugin, env).code;
  };
  const to = (value: string) => (line: string) => line.replace(/ = .*; \/\//, ` = ${value}; //`);
  const deep = Array.from({ length: 12 }, (_, i) => `d${i}`).join("/");

  test("each rule of the search is guarded", () => {
    const near = nested("web").root;
    const far = nested(deep).root;
    const cases = [
      [near, noSearch(), "best_practices_lens_gate.ts", "search-disk", "[] as string[]", 2],
      [far, noSearch(), "best_practices_lens_gate.ts", "search-missed", "null as string | null", 1],
    ] as const;
    for (const [root, env, file, name, value, expected] of cases) {
      expect([name, code(root, env, file, name, null)]).toEqual([name, expected]);
      expect([name, code(root, env, file, name, to(value))]).toEqual([name, 0]);
    }
    const plain = lensRepo();
    const words = gitWhen('*symbolic-ref*"origin/HEAD"', "echo 'error: cannot lock' >&2; exit 1");
    const files = (change: ((line: string) => string) | null) =>
      run(join(mutatedSrc("best_practices_base.ts", (l) => l.includes("// mutation: says-none"), change), "best_practices_lens.ts"), ["files", "--root", plain], plain, words).code;
    expect(files(null)).toBe(1);
    expect(files(to("(r: LocalGit): boolean => r.exitCode === 1"))).toBe(0);
  }, T);
});

describe("records and answers that cannot be read", () => {
  test("a dangling link among the records: skipped and counted, the others still count", () => {
    const root = lensRepo();
    const [id] = recorded(root);
    ok(root, ["finish"]);
    git(root, "add", "-A");
    const folder = join(root, ".dpt", "ledger", "best-practices-lens");
    symlinkSync(join(folder, "gone"), join(folder, "link.json"));
    writeFileSync(join(folder, "bad.json"), "{");
    const env = gitWithoutBranch("kill -9 $$");
    const r = commit(root, env);
    expect([r.code, r.err.includes(id!), r.err.includes("2 records could not be read")]).toEqual([2, true, true]);
    ok(root, ["verdict", id!, "claim-false", "No."]);
    ok(root, ["finish"]);
    const closed = commit(root, env);
    expect([closed.code, lines(closed.err).length, closed.err.includes("2 records could not be read")]).toEqual([1, 1, true]);
    expect(commit(root)).toEqual({ code: 0, out: "", err: "" });
  }, T);

  test("a record folder that cannot be read: one line, and the other projects are still checked", () => {
    const { root, id } = nested("web");
    const folder = join(root, ".dpt", "ledger", "best-practices-lens");
    mkdirSync(folder, { recursive: true });
    chmodSync(folder, 0o000);
    try {
      const r = commit(root);
      expect([r.code, r.err.includes(id), r.err.includes("records cannot be read (EACCES)")]).toEqual([2, true, true]);
      ok(join(root, "web"), ["verdict", id, "claim-false", "No."]);
      ok(join(root, "web"), ["finish"]);
      const closed = commit(root);
      expect([closed.code, lines(closed.err).length]).toEqual([1, 1]);
    } finally {
      chmodSync(folder, 0o755);
    }
  }, T);

  for (const [name, body] of Object.entries({
    "an empty answer": "exit 0",
    "a cut answer": "printf refs/heads/feat; exit 0",
    "a name outside refs/heads": "echo refs/other/x; exit 0",
  })) {
    test(`HEAD's branch, ${name}: unknown, never another branch's record`, () => {
      const root = lensRepo();
      const [id] = recorded(root);
      ok(root, ["finish"]);
      git(root, "add", "-A");
      const env = gitWithoutBranch(body);
      const r = commit(root, env);
      expect([r.code, r.err.includes(id!), r.err.includes("The branch is unknown")]).toEqual([2, true, true]);
      expect(run(join(SRC, "best_practices_lens.ts"), ["finish", "--root", root], root, env).code).toBe(1);
    }, T);
  }

  for (const [name, pattern, body] of [
    ["origin/HEAD, exit 1 with words", '*symbolic-ref*"origin/HEAD"', "echo 'error: cannot lock' >&2; exit 1"],
    ["origin/HEAD, an empty answer", '*symbolic-ref*"origin/HEAD"', "exit 0"],
    ["origin/HEAD, exit 1 with a warning and an error", '*symbolic-ref*"origin/HEAD"', "echo 'warning: a setting is old' >&2; echo 'error: cannot lock' >&2; exit 1"],
    ["origin/HEAD, exit 1 with an error that quotes a warning", '*symbolic-ref*"origin/HEAD"', "echo 'fatal: bad git: warning: x' >&2; exit 1"],
    ["origin/HEAD, exit 128 with a warning", '*symbolic-ref*"origin/HEAD"', "echo 'warning: a setting is old' >&2; exit 128"],
    ["the merge base, exit 1 with words", "*merge-base*", "echo 'error: cannot read' >&2; exit 1"],
    ["the merge base, an empty answer", "*merge-base*", "exit 0"],
  ] as const) {
    test(`${name}: a failure, not "there is none"`, () => {
      const root = lensRepo();
      const [id] = recorded(root);
      ok(root, ["finish"]);
      git(root, "add", "-A");
      const env = gitWhen(pattern, body);
      const files = run(join(SRC, "best_practices_lens.ts"), ["files", "--root", root], root, env);
      expect([files.code, files.out, files.err.startsWith("Refusing: git ")]).toEqual([1, "", true]);
      const r = commit(root, env);
      expect([r.code, r.err.includes(id!), r.err.includes("git failed")]).toEqual([2, true, true]);
    }, T);
  }

  // A file of its own, never the reader's own git configuration.
  const configured = (): Env => {
    const file = join(tempDir(), "gitconfig");
    writeFileSync(file, "[trace2]\n\tnormalTarget = 2\n\teventTarget = 2\n\tperfTarget = 2\n");
    return { GIT_CONFIG_GLOBAL: file };
  };
  for (const [name, noisy] of Object.entries({
    "GIT_TRACE": () => ({ GIT_TRACE: "1" }),
    "trace2 from the environment": () => ({ GIT_TRACE2: "1", GIT_TRACE2_EVENT: "1", GIT_TRACE2_PERF: "1" }),
    "trace2 from a git configuration": configured,
    "a warning on every call": () => gitWhen("*", "echo 'warning: a setting is old' >&2"),
    "a system warning on every call": () => gitWhen("*", "echo 'git: warning: confstr() failed with code 5' >&2; echo '/usr/bin/git: warning: using /tmp instead' >&2"),
  } as Record<string, () => Env>)) {
    test(`${name} writes words beside every answer and changes none`, () => {
      const env = noisy();
      const said = Bun.spawnSync(["sh", "-c", 'exec git "$@"', "git", "symbolic-ref", "-q", "refs/remotes/origin/HEAD"], { cwd: repo({ files: {} }), env: { ...process.env, ...env }, stderr: "pipe" });
      expect(said.stderr.toString()).not.toBe("");
      const root = lensRepo();
      const [id] = recorded(root);
      ok(root, ["finish"]);
      git(root, "remote", "set-head", "origin", "--delete");
      const verb = (args: string[], over: Env) => run(join(SRC, "best_practices_lens.ts"), [...args, "--root", root], root, over);
      for (const args of [["files"], ["finish"]]) expect(verb(args, env)).toEqual(verb(args, {}));
      git(root, "add", "-A");
      expect(commit(root, env).err).toContain(id!);
      // The finding is gone, so the commit passes without a word.
      put(root, APP, V(1));
      put(root, "b.ts", V(1));
      git(root, "add", "-A");
      expect(commit(root, env)).toEqual({ code: 0, out: "", err: "" });
      git(root, "checkout", "-q", "--detach");
      expect(verb(["files"], env)).toEqual(verb(["files"], {}));
    }, T);
  }
});
