// AC-STE-978.12 — the lens step of the commit hook when git fails, and what it re-checks of each verdict.

import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  APP, DOC_REL, DOCUMENT, FILE_REL, LENS_BASE, OTHER_QUOTE, QUOTE, SRC, V,
  assign, cleanup, commit as commitFiles, finding, git, lensRepo, loadDeparture, mutatedSrc, newDocRepo, ok, put, recorded, repo, row, run, withSession, yamlOf,
} from "./_m_be0bd0_fixture";
import { GATE, hook, transcript } from "./_m_be0bd0_hook_fixture";
import { ALL_FAILURES, CRASH, HUNG_BOUND_MS, broken, cleanup as cleanupGit, gitSays } from "./_m_24ce48_ste974_fixture";

cleanup();
afterAll(cleanupGit);
const T = 180_000;
const HINT = "the same commit may pass with a working git";

type Env = Record<string, string>;
/** A commit of everything, with evidence written while git still works. */
function commit(root: string, env: Env = {}, plugin?: string) {
  git(root, "add", "-A");
  return hook(GATE, root, "git commit -m x", transcript(root), plugin, env);
}
function finishedWith(root: string, verdict: string[] | null, over: Record<string, unknown> = {}): string {
  const [id] = recorded(root, [finding(over)]);
  if (verdict !== null) ok(root, ["verdict", id!, ...verdict]);
  ok(root, ["finish"]);
  return id!;
}
/** An operator-approved row that covers `src/a.ts`. */
async function departed(root: string, fields: Parameters<typeof row>[0] = {}): Promise<string> {
  const r = await row({ files: ["src/**"], ...fields });
  put(root, FILE_REL, yamlOf([r]).replace(/fr: $/m, 'fr: ""'));
  const m = await loadDeparture();
  await withSession("session-cli", () => m.writeDepartureReceipt(root, r));
  return r.id;
}

describe("git fails on every call", () => {
  for (const failure of ALL_FAILURES) {
    test(`${failure}: open at \`finish\` is refused, also with its file dropped; the message says that git failed`, () => {
      const root = lensRepo();
      put(root, "src/b.ts", V(3));
      const id = finishedWith(root, null, { file: "src/b.ts" });
      for (const drop of [false, true]) {
        if (drop) git(root, "rm", "-q", "-f", "src/b.ts");
        const b = broken(failure);
        const started = Date.now();
        const r = commit(root, b.env);
        expect(Date.now() - started).toBeLessThan(HUNG_BOUND_MS);
        expect(r.code).toBe(2);
        for (const part of [id, "could not be checked again", HINT]) expect(r.err).toContain(part);
        expect(gitSays(r.err, b.how)).toBe(true);
        expect(r.err).not.toMatch(CRASH);
      }
      expect(commit(root)).toEqual({ code: 0, out: "", err: "" });
    }, T);

    test(`${failure}: closed at \`finish\` by an approved departure is never refused by the lens`, async () => {
      const root = lensRepo();
      const id = finishedWith(root, ["departure", await departed(root)]);
      expect(commit(root).code).toBe(0);
      const r = commit(root, broken(failure).env);
      expect(`${r.out}${r.err}`).not.toContain(id);
      expect(r.err).not.toContain("best-practices");
      expect(r.err).not.toMatch(CRASH);
    }, T);

    test(`${failure}: without a record the hook says what it said without the step`, () => {
      const root = lensRepo();
      git(root, "add", "-A");
      const src = mutatedSrc("best_practices_lens_gate.ts", (l) => l.startsWith("export async function openFindingsAnswer"), null);
      writeFileSync(join(src, "best_practices_lens_gate.ts"), "export const openFindingsAnswer = async () => null;\n");
      const { env } = broken(failure);
      for (const evidence of [transcript(root), transcript()]) {
        const [now, before] = [hook(GATE, root, "git commit -m x", evidence, undefined, env), hook(GATE, root, "git commit -m x", evidence, dirname(dirname(dirname(src))), env)];
        expect(now).toEqual(before);
      }
    }, T);
  }
});

describe("one git command fails", () => {
  for (const command of ["merge-base", "diff --name-only", "ls-files --others", "cat-file"]) {
    test(`${command}: the finding keeps its state`, async () => {
      const root = lensRepo();
      const id = finishedWith(root, null);
      const { env } = broken("killed", command);
      const r = commit(root, env);
      expect([r.code, r.err.includes(id), r.err.includes("could not be checked again"), r.err.includes(HINT)]).toEqual([2, true, true, true]);
      expect(r.err).not.toContain("branch is unknown");
      const other = lensRepo();
      finishedWith(other, ["departure", await departed(other)]);
      expect(commit(other, env).err).not.toContain("best-practices");
    }, T);
  }

  test("the search for projects: the ones at the checkout root and above the commit's folder are still found", () => {
    const { env } = broken("killed", "with-tree");
    const root = lensRepo();
    const id = finishedWith(root, null);
    expect(commit(root, env).err).toContain(id);
    const outer = repo({ files: { ".gitignore": ".dpt/\n", "web/specs/best-practices.yaml": "best_practices:\n  - name: api-rules\n    path: docs/api-rules.md\n", [`web/${DOC_REL}`]: DOCUMENT, [`web/${APP}`]: V(1) } });
    const web = join(outer, "web");
    put(web, APP, V(2));
    const inner = finishedWith(web, null);
    git(outer, "add", "-A");
    const r = hook(GATE, join(web, "src"), "git commit -m x", transcript(outer), undefined, env);
    expect([r.code, r.err.includes(inner)]).toEqual([2, true]);
  }, T);

  test("the question for origin/HEAD, on a trunk that is not main: no silent fall-back to origin/main", () => {
    // origin/main already holds the feature's version, so against it the finding would seem gone.
    const root = repo({ trunk: "develop", files: { ...LENS_BASE, [APP]: V(2) } });
    git(root, "push", "-q", "origin", "develop:main");
    commitFiles(root, { [APP]: V(1) });
    git(root, "push", "-q", "origin", "develop");
    git(root, "switch", "-q", "-c", "feature");
    put(root, APP, V(2));
    const id = finishedWith(root, null);
    expect(ok(root, ["files"])).toContain("(origin/develop)");
    const { env } = broken("killed", "refs/remotes/origin/HEAD$");
    const r = commit(root, env);
    expect([r.code, r.err.includes(id), r.err.includes(HINT)]).toEqual([2, true, true]);
    expect(r.err).toContain("each finding has the state it had at the last `finish`: git failed (symbolic-ref: it was killed");
    expect(run(join(SRC, "best_practices_lens.ts"), ["files", "--root", root], root, env)).toMatchObject({ code: 1, out: "", err: expect.stringContaining("Refusing: git symbolic-ref failed: it was killed") });
    // A git that answers "there is no such ref" still means origin/main.
    git(root, "remote", "set-head", "origin", "--delete");
    expect(ok(root, ["files"])).toContain("(origin/main)");
  }, T);

  test("`fixed` is compared without git: the old file restored is refused", () => {
    const root = lensRepo();
    const [id] = recorded(root);
    put(root, APP, V(4));
    ok(root, ["verdict", id!, "fixed"]);
    ok(root, ["finish"]);
    const { env } = broken("killed", "merge-base");
    expect(commit(root, env).err).not.toContain(id!);
    put(root, APP, V(2));
    expect(commit(root, env).err).toContain(id!);
  }, T);

  test("a finding whose file was not changed at `finish` does not count when git fails", () => {
    const root = lensRepo();
    const id = finishedWith(root, null);
    expect(commit(root, broken("killed", "merge-base").env).err).toContain(id);
    git(root, "checkout", "-q", "HEAD", "--", APP);
    ok(root, ["finish"]);
    expect(commit(root, broken("killed", "merge-base").env).err).not.toContain(id);
  }, T);
});

describe("what the hook re-checks", () => {
  test("a departure whose row is gone is open again; one without an FR says to run `assign` (AC-STE-979.11)", async () => {
    const root = lensRepo();
    const id = finishedWith(root, ["departure", await departed(root)]);
    expect(commit(root).code).toBe(0);
    put(root, FILE_REL, "departures: []\n");
    const gone = commit(root);
    expect([gone.code, gone.err.includes(id), gone.err.includes("assign")]).toEqual([2, true, false]);
    const draft = await departed(root, { fr: "" });
    const waiting = commit(root);
    expect(waiting.code).toBe(2);
    expect(waiting.err).toContain(`\`assign --id ${draft} --fr <FR>\``);
    put(root, FILE_REL, "departures: [\n");
    const bad = commit(root);
    expect([bad.code, bad.err.includes(id), bad.err.includes("no departure counts: ")]).toEqual([2, true, true]);
  }, T);

  test("a `rule-exception` is not checked again: an edit of the document after `finish` stops nothing", () => {
    const root = newDocRepo();
    put(root, ".gitignore", ".dpt/\n");
    finishedWith(root, ["rule-exception", OTHER_QUOTE]);
    expect(commit(root).code).toBe(0);
    put(root, DOC_REL, `# API rules\n\n${QUOTE}\n`);
    expect(commit(root)).toEqual({ code: 0, out: "", err: "" });
  }, T);

  const NO_EXCEPTION = `# API rules\n\n${QUOTE}\n`;
  const PASSES = { code: 0, out: "", err: "" };
  const refused = (r: { code: number; err: string }, id: string) => [r.code, r.err.includes(id)];
  /** `finish` for a finding whose verdict lost its ground: the sentence of a `rule-exception`, or the row of a departure. */
  async function reopened(kind: "rule-exception" | "departure", src: string = SRC): Promise<{ root: string; id: string }> {
    const root = newDocRepo();
    put(root, ".gitignore", ".dpt/\n");
    const id = finishedWith(root, kind === "departure" ? [kind, await departed(root)] : [kind, OTHER_QUOTE]);
    if (kind === "departure") put(root, FILE_REL, "departures: []\n");
    else {
      put(root, DOC_REL, NO_EXCEPTION);
      recorded(root, []); // else the finding `not-read:` refuses and hides this one
    }
    expect(ok(root, ["finish"], src)).toContain(`${id} open`);
    return { root, id };
  }
  /** Changes what `finish` stored, as an older version or a person would have left it. */
  function stored(root: string, change: (finished: any) => void): void {
    const folder = join(root, ".dpt");
    const path = (readdirSync(folder, { recursive: true }) as string[]).map((name) => join(folder, name)).find((name) => name.endsWith(".json") && readFileSync(name, "utf8").includes('"finished"'))!;
    const file = JSON.parse(readFileSync(path, "utf8"));
    change(file.finished);
    writeFileSync(path, JSON.stringify(file));
  }

  test.each(["rule-exception", "departure"] as const)("a `%s` that `finish` reopened is refused, also when git fails", async (kind) => {
    const { root, id } = await reopened(kind);
    expect(refused(commit(root), id)).toEqual([2, true]);
    for (const failure of ALL_FAILURES) expect(refused(commit(root, broken(failure).env), id)).toEqual([2, true]);
    expect(refused(commit(root, broken("killed", "cat-file").env), id)).toEqual([2, true]);
  }, T);

  test("the sentence is back: the refusal says to run `finish`, and then the commit passes", async () => {
    const { root, id } = await reopened("rule-exception");
    put(root, DOC_REL, DOCUMENT);
    recorded(root, []);
    const r = commit(root);
    expect(refused(r, id)).toEqual([2, true]);
    expect(r.err).toContain("when what its verdict relied on is back, run `finish` again");
    ok(root, ["finish"]);
    expect(commit(root)).toEqual(PASSES);
  }, T);

  test("a `rule-exception` that is gone counts for a file that was as at the base at `finish`", () => {
    const root = newDocRepo();
    put(root, ".gitignore", ".dpt/\n");
    const id = finishedWith(root, ["rule-exception", OTHER_QUOTE]);
    put(root, DOC_REL, NO_EXCEPTION);
    recorded(root, []);
    put(root, APP, V(1));
    expect(ok(root, ["finish"])).not.toContain(id);
    expect(commit(root)).toEqual(PASSES);
    put(root, APP, V(7));
    expect(refused(commit(root), id)).toEqual([2, true]);
  }, T);

  test("a record of an older version does not say what `finish` reopened, and is still read", () => {
    const root = newDocRepo();
    put(root, ".gitignore", ".dpt/\n");
    const [excused, open] = recorded(root, [finding(), finding({ what: "has no type" })]) as [string, string];
    ok(root, ["verdict", excused, "rule-exception", OTHER_QUOTE]);
    put(root, DOC_REL, NO_EXCEPTION);
    recorded(root, []);
    ok(root, ["finish"]);
    const named = () => { const r = commit(root); return [r.code, r.err.includes(excused), r.err.includes(open)]; };
    expect(named()).toEqual([2, true, true]);
    stored(root, (finished) => delete finished.reopened);
    expect(named()).toEqual([2, false, true]);
  }, T);

  test.each([
    ["a list of reopened findings that holds a number", (finished: any) => (finished.reopened = [1])],
    ["a verdict with a blank text", (finished: any) => (finished.findings.find((f: any) => f.verdict).verdict.text = " ")],
  ])("%s is a damaged record: `finish` refuses, and the hook names the file and refuses for its open finding", (_name, damage) => {
    const root = lensRepo();
    const [closed, open] = recorded(root, [finding(), finding({ what: "has no type" })]) as [string, string];
    ok(root, ["verdict", closed, "claim-false", "No."]);
    ok(root, ["finish"]);
    expect(refused(commit(root), open)).toEqual([2, true]);
    stored(root, damage);
    const r = commit(root);
    expect(refused(r, open)).toEqual([2, true]);
    expect(r.err).toMatch(/^Reminder: the best-practices record `.+\.json` could not be fully read: .+ Delete the file .+ then run `record` again\.$/m);
    const again = run(join(SRC, "best_practices_lens.ts"), ["finish"], root);
    expect([again.code, again.err.includes("does not have the shape of a record")]).toEqual([1, true]);
  }, T);

  test("a departure is still checked while git can read its row", async () => {
    const root = newDocRepo();
    put(root, ".gitignore", ".dpt/\n");
    const id = finishedWith(root, ["departure", await departed(root)]);
    const rows = readFileSync(join(root, FILE_REL), "utf8");
    const answers = () => ["diff --name-only", "ls-files --others", "cat-file"].map((command) => refused(commit(root, broken("killed", command).env), id));
    put(root, FILE_REL, "departures: []\n");
    expect(answers()).toEqual([[2, true], [2, true], [0, false]]);
    expect(ok(root, ["finish"])).toContain(`${id} open`);
    put(root, FILE_REL, rows);
    expect(answers()).toEqual([[0, false], [0, false], [2, true]]);
  }, T);

  test.each([["rule-exception", "exception-at-commit", undefined], ["departure", "departure-at-commit", "cat-file"]] as const)("mutation: the hook does not ask what `finish` reopened, %s", async (kind, mark, broke) => {
    const { root, id } = await reopened(kind);
    const env = broke === undefined ? {} : broken("killed", broke).env;
    const through = (change: ((line: string) => string) | null) =>
      refused(commit(root, env, dirname(dirname(dirname(mutatedSrc("best_practices_lens.ts", (l) => l.trimEnd().endsWith(`// mutation: ${mark}`), change))))), id);
    expect(through(null)).toEqual([2, true]);
    expect(through(assign("false"))).toEqual([0, false]);
  }, T);

  test("the printed command works when pasted from the commit's folder", () => {
    const root = lensRepo();
    const id = finishedWith(root, null);
    const err = commit(root).err;
    const tool = /verbs of `(bun run [^`]+)`, with `(--root [^`]+)`/.exec(err)!;
    const paste = (verb: string) => Bun.spawnSync(["sh", "-c", `${tool[1]} ${verb} ${tool[2]}`], { cwd: join(root, "src"), env: process.env });
    expect(paste(`verdict ${id} claim-false "No."`).stdout.toString()).toContain(`${id} claim-false`);
    expect(paste("finish").exitCode).toBe(0);
    expect(commit(root)).toEqual({ code: 0, out: "", err: "" });
  }, T);

  test("a lens module that does not load: one line, then the evidence decides", () => {
    const root = lensRepo();
    finishedWith(root, null);
    const src = mutatedSrc("best_practices_lens.ts", (l) => l.startsWith("export function recordsAtCommit"), (l) => l.replace("{", "{{{"));
    const plugin = dirname(dirname(dirname(src)));
    const r = commit(root, {}, plugin);
    expect(r.code).toBe(1);
    expect(r.err.split("\n").filter((l) => l !== "")).toHaveLength(1);
    expect(hook(GATE, root, "git commit -m x", transcript(), plugin).code).toBe(2);
    expect(existsSync(join(SRC, "best_practices_lens.ts"))).toBe(true);
  }, T);
});
