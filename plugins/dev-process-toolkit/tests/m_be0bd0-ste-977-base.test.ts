// STE-977: the base (merge base of HEAD and the trunk ref), and its mutation.

import { describe, expect, test } from "bun:test";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { BASE_FILES, DOCUMENT, assign, cleanup, commit, git, listThroughCopy, loadBase, put, repo, row, yamlOf, FILE_REL } from "./_m_be0bd0_fixture";

cleanup();

async function resolveIn(root: string) {
  return (await loadBase()).resolveBestPracticesBase(root);
}

/** A feature branch pushed to origin, with origin/HEAD naming it while it is checked out. */
function headNamesFeature(): { root: string; trunk: string } {
  const root = repo();
  const trunk = git(root, "rev-parse", "HEAD");
  git(root, "checkout", "-q", "-b", "feature");
  commit(root, { "src/a.ts": "a\n" });
  git(root, "push", "-q", "origin", "feature");
  git(root, "remote", "set-head", "origin", "feature");
  return { root, trunk };
}

describe("AC-STE-977.7 the base", () => {
  test("a normal clone takes origin/main", async () => {
    const root = repo();
    const trunk = git(root, "rev-parse", "HEAD");
    git(root, "checkout", "-q", "-b", "feature");
    commit(root, { "src/a.ts": "a\n" });
    expect(await resolveIn(root)).toEqual({ sha: trunk, ref: "origin/main" });
  });

  test("origin/HEAD naming the checked-out feature branch is skipped", async () => {
    const { root, trunk } = headNamesFeature();
    expect(await resolveIn(root)).toEqual({ sha: trunk, ref: "origin/main" });
  });

  test("origin/HEAD naming the checked-out branch is kept when there is no origin/main or origin/master", async () => {
    const root = repo({ trunk: "develop" });
    const pushed = git(root, "rev-parse", "HEAD");
    commit(root, { "src/a.ts": "a\n" });
    expect(await resolveIn(root)).toEqual({ sha: pushed, ref: "origin/develop" });
  });

  test("a default branch develop wins over main at the last release", async () => {
    const root = repo({ trunk: "develop" });
    git(root, "push", "-q", "origin", "develop:main");
    const tip = commit(root, { "src/a.ts": "a\n" });
    git(root, "push", "-q", "origin", "develop");
    git(root, "checkout", "-q", "-b", "feature");
    commit(root, { "src/b.ts": "b\n" });
    expect(await resolveIn(root)).toEqual({ sha: tip, ref: "origin/develop" });
  });

  test("a dangling origin/HEAD falls back to origin/main", async () => {
    const root = repo();
    const trunk = git(root, "rev-parse", "HEAD");
    git(root, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/gone");
    git(root, "checkout", "-q", "-b", "feature");
    commit(root, { "src/a.ts": "a\n" });
    expect(await resolveIn(root)).toEqual({ sha: trunk, ref: "origin/main" });
  });

  test("origin/master is used when there is no origin/HEAD and no origin/main", async () => {
    const root = repo({ trunk: "master" });
    const trunk = git(root, "rev-parse", "HEAD");
    git(root, "remote", "set-head", "origin", "--delete");
    git(root, "checkout", "-q", "-b", "feature");
    commit(root, { "src/a.ts": "a\n" });
    expect(await resolveIn(root)).toEqual({ sha: trunk, ref: "origin/master" });
  });

  test("with no origin at all the local main is the trunk", async () => {
    const root = repo({ origin: false });
    const trunk = git(root, "rev-parse", "HEAD");
    git(root, "checkout", "-q", "-b", "feature");
    commit(root, { "src/a.ts": "a\n" });
    expect(await resolveIn(root)).toEqual({ sha: trunk, ref: "main" });
  });

  test("with no trunk ref there is no base and the line says so", async () => {
    const root = repo({ origin: false, trunk: "work" });
    const m = await loadBase();
    expect(m.resolveBestPracticesBase(root)).toBeNull();
    expect(m.formatBaseLine(null)).toBe("base: none found");
  });

  test("the base line names the sha and the ref", async () => {
    const m = await loadBase();
    expect(m.formatBaseLine({ sha: "abc123", ref: "origin/develop" })).toBe("base: abc123 (origin/develop)");
  });

  test("a symlink is followed inside the tree at the base; any other link cannot be read there", async () => {
    const m = await loadBase();
    const root = repo();
    git(root, "checkout", "-q", "-b", "work");
    mkdirSync(join(root, "app/docs"), { recursive: true });
    for (const [link, target] of [
      ["app/docs/ok.md", "../../docs/api-rules.md"],
      ["app/docs/twice.md", "ok.md"],
      ["app/docs/out.md", "../../../elsewhere.md"],
      ["app/docs/rooted.md", join(root, "docs/api-rules.md")],
      ["app/docs/gone.md", "nothing.md"],
      ["app/docs/loop.md", "loop.md"],
    ] as const) {
      symlinkSync(target, join(root, link));
    }
    symlinkSync("docs", join(root, "app/linked"));
    commit(root);
    git(root, "push", "-q", "origin", "work:main");
    git(root, "fetch", "-q", "origin");
    put(root, "docs/api-rules.md", "changed since\n");
    const base = m.resolveBestPracticesBase(root);
    const app = join(root, "app");
    for (const path of ["docs/ok.md", "docs/twice.md", "linked/ok.md"]) expect([path, m.fileAtBase(app, base, path)]).toEqual([path, { text: DOCUMENT }]);
    expect(m.readFileAtBase(app, base, "docs/ok.md")).toBe(DOCUMENT);
    for (const path of ["docs/out.md", "docs/rooted.md", "docs/gone.md", "docs/loop.md"]) {
      expect([path, m.fileAtBase(app, base, path)]).toEqual([path, { refused: expect.any(String) }]);
      expect(m.readFileAtBase(app, base, path)).toBeNull();
    }
    expect(m.fileAtBase(app, base, "docs/absent.md")).toBeNull();
    expect(m.fileAtBase(app, base, "docs")).toBeNull();
  });

  test("readFileAtBase reads the base text, not the working text, and null for a missing file", async () => {
    const root = repo({ files: { ...BASE_FILES, "notes.txt": "old\n" } });
    git(root, "checkout", "-q", "-b", "feature");
    commit(root, { "notes.txt": "new\n", "added.txt": "x\n" });
    const m = await loadBase();
    const base = m.resolveBestPracticesBase(root);
    expect([
      m.readFileAtBase(root, base, "notes.txt"),
      m.readFileAtBase(root, base, "added.txt"),
      m.readFileAtBase(root, null, "notes.txt"),
    ]).toEqual(["old\n", null, null]);
  });
});

describe("AC-STE-977.12 mutation: origin/HEAD naming the checked-out branch", () => {
  async function fixture() {
    const { root } = headNamesFeature();
    commit(root, { [FILE_REL]: yamlOf([await row()]) });
    git(root, "push", "-q", "origin", "feature");
    return root;
  }

  test("the unchanged copy does not count the row pushed on the feature branch", async () => {
    const result = listThroughCopy(await fixture(), "origin-head", null);
    expect([result.base.ref, result.rows.map((r: any) => r.counts)]).toEqual(["origin/main", [false]]);
  });

  test("taking origin/HEAD anyway counts it", async () => {
    const result = listThroughCopy(await fixture(), "origin-head", assign("false"));
    expect([result.base.ref, result.rows.map((r: any) => r.counts)]).toEqual(["origin/feature", [true]]);
  });
});
