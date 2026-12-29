// AC-STE-978.12 — which record counts: a detached HEAD, a second worktree, a partial commit, and a git that cannot name the branch.
// Every commit here has valid gate evidence, so only the lens can refuse it.

import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { APP, SRC, V, cleanup, commit, finding, git, lens, lensRepo, ok, put, recorded, run } from "./_m_be0bd0_fixture";
import { GATE, gitWithoutBranch, hook, transcript } from "./_m_be0bd0_hook_fixture";

cleanup();
const T = 120_000;
const GIT_HINT = "the same commit may pass with a working git";
const DATE = /\b\d{4}-\d{2}-\d{2}\b/;

type Result = { code: number | null; err: string };
const passes = (r: Result) => expect({ code: r.code, err: r.err }).toEqual({ code: 0, err: "" });
const refuses = (r: Result, ...parts: string[]) => {
  expect({ code: r.code, start: r.err.slice(0, 10) }).toEqual({ code: 2, start: "Refusing: " });
  for (const part of parts) expect(r.err).toContain(part);
};
/** Commit through the hook what is staged now. */
const commitStaged = (root: string, env: Record<string, string> = {}) => hook(GATE, root, "git commit -m x", transcript(root), undefined, env);
const commitAll = (root: string, env: Record<string, string> = {}) => {
  git(root, "add", "-A");
  return commitStaged(root, env);
};
/** One finished record with one open finding in `file`, on whatever HEAD is now. */
function open(root: string, file: string = APP): string {
  const [id] = recorded(root, [finding({ file })]);
  ok(root, ["finish"]);
  return id!;
}

describe("a detached HEAD, with a healthy git", () => {
  test("no record of its own: the open record of a branch does not count", () => {
    const root = lensRepo();
    const id = open(root);
    refuses(commitAll(root), id);
    git(root, "switch", "-q", "--detach");
    passes(commitAll(root));
  }, T);

  test("its own record: the refusal names the record and its date, and a verdict is the way out", () => {
    const root = lensRepo();
    git(root, "switch", "-q", "--detach");
    const id = open(root);
    const r = commitAll(root);
    refuses(r, id, "detached", "`verdict", "`finish`");
    expect(r.err).toMatch(DATE);
    expect(r.err).not.toContain("branch is unknown");
    expect(r.err).not.toContain(GIT_HINT);
    // A second review keeps the finding (AC-STE-978.2), so it alone never clears it.
    recorded(root, []);
    ok(root, ["finish"]);
    refuses(commitAll(root), id);
    ok(root, ["verdict", id, "claim-false", "It returns a Result."]);
    ok(root, ["finish"]);
    passes(commitAll(root));
  }, T);

  test("an older record of another detached commit: it counts only while its file differs from the base", () => {
    const root = lensRepo();
    const start = git(root, "rev-parse", "HEAD");
    git(root, "switch", "-q", "--detach");
    const id = open(root);
    refuses(commitAll(root), id);
    commit(root);
    git(root, "switch", "-q", "--detach", start);
    put(root, "src/other.ts", V(5));
    passes(commitAll(root));
    put(root, APP, V(6));
    const r = commitAll(root);
    refuses(r, id, "detached");
    expect(r.err).toMatch(DATE);
  }, T);
});

test("a second worktree: the record of one checkout does not count in the other", () => {
  const root = lensRepo();
  const id = open(root);
  const other = join(root, "..", "second");
  git(root, "worktree", "add", "-q", "-b", "feat/second", other);
  put(other, APP, V(2));
  passes(commitAll(other));
  const own = open(other);
  expect(own).toBe(id);
  ok(root, ["verdict", id, "claim-false", "It returns a Result."]);
  ok(root, ["finish"]);
  passes(commitAll(root));
  refuses(commitAll(other), own);
}, T);

test("a commit that leaves out the finding's file is refused, and the message names that file", () => {
  const root = lensRepo();
  const id = open(root);
  put(root, "README.md", "Words.\n");
  git(root, "add", "README.md");
  expect(git(root, "diff", "--cached", "--name-only")).toBe("README.md");
  refuses(commitStaged(root), id, `${APP}:1`);
}, T);

describe("a git that cannot name the branch", () => {
  const FAILS = { killed: "kill -KILL $$", "exit 128": "echo 'fatal: broken' >&2; exit 128", "exit 127, silent": "exit 127", "exit 1 with words": "echo 'error: broken' >&2; exit 1" };

  for (const [name, body] of Object.entries(FAILS)) {
    test(`${name}: the branch is unknown, not detached`, () => {
      const root = lensRepo();
      git(root, "switch", "-q", "-c", "feat/mine");
      const id = open(root);
      const r = commitAll(root, gitWithoutBranch(body));
      refuses(r, id, "branch is unknown", "feat/mine");
      expect(r.err).not.toContain("detached");
    }, T);

    test(`${name}: no record, so nothing is refused`, () => {
      passes(commitAll(lensRepo(), gitWithoutBranch(body)));
    }, T);

    test(`${name}: the verbs refuse and write no record of a detached HEAD`, async () => {
      const root = lensRepo();
      const id = open(root);
      const { lensRecordPath } = await import(join(SRC, "dpt_paths.ts"));
      const r = run(join(SRC, "best_practices_lens.ts"), ["verdict", id, "claim-false", "No.", "--root", root], root, gitWithoutBranch(body));
      expect([r.code, r.err.startsWith("Refusing: git symbolic-ref failed")]).toEqual([1, true]);
      expect(existsSync(lensRecordPath(root, "(detached)"))).toBe(false);
      expect(lens(root, ["finish"]).out).toContain("open: 1");
    }, T);
  }

  test("many old records: the ten newest are written out, the rest are counted", async () => {
    const root = lensRepo();
    open(root);
    const { lensRecordPath } = await import(join(SRC, "dpt_paths.ts"));
    const text = readFileSync(lensRecordPath(root, "main"), "utf8");
    for (let i = 10; i < 22; i++) {
      const path = lensRecordPath(root, `old/${i}`);
      writeFileSync(path, text.replace('"branch": "main"', `"branch": "old/${i}"`));
      utimesSync(path, 1_700_000_000 + i, 1_700_000_000 + i);
    }
    const r = commitAll(root, gitWithoutBranch("kill -KILL $$"));
    refuses(r, "and 3 older records with open findings");
    expect([...(r.err.match(/record of branch `[^`]+`/g) ?? [])]).toEqual(["main", ...Array.from({ length: 9 }, (_, i) => `old/${21 - i}`)].map((b) => `record of branch \`${b}\``));
  }, T);

  test("several old records of merged branches: the refusal names each finding with its own branch, a healthy git passes", () => {
    const root = lensRepo();
    git(root, "checkout", "-q", APP);
    const old = ["old/one", "old/two"].map((branch, i) => {
      const file = `src/old${i}.ts`;
      git(root, "switch", "-q", "-c", branch);
      put(root, file, V(i));
      const id = open(root, file);
      commit(root);
      git(root, "switch", "-q", "main");
      git(root, "merge", "-q", "--ff-only", branch);
      git(root, "push", "-q", "origin", "main");
      return { branch, id };
    });
    git(root, "switch", "-q", "-c", "feat/now");
    put(root, "src/now.ts", V(7));
    passes(commitAll(root));
    // The search for the base asks for the branch too, so no finding can be checked again: each keeps its state.
    const r = commitAll(root, gitWithoutBranch("kill -KILL $$"));
    // Nobody should write verdicts for merged branches because git was down.
    refuses(r, "branch is unknown", "git failed", GIT_HINT, ...old.flatMap(({ branch, id }) => [branch, id]));
    expect(r.err).toMatch(DATE);
  }, T);
});
