// STE-978 — documents that start to apply late, verdicts whose ground is gone,
// partial clones, subfolders and damaged records.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  APP, BASE_FILES, DOC_REL, DOCUMENT, LENS_BASE, MANIFEST, MANIFEST_REL, NO_RECORD, PLUGIN, SRC, V,
  cleanup, commit, deliverVerdict, finding, git, implementReport, lens, lensOnly, lensRepo, loadLens, mutatedSrc, ok, put,
  record, recorded, repo, run, tempDir,
} from "./_m_be0bd0_fixture";

cleanup();
const T = 60_000;
const CLI = join(SRC, "best_practices_lens.ts");
const report = (root: string) => implementReport(root, { required: [], projectRoot: root });

const LIB_ENTRY = '  - name: lib-rules\n    path: docs/lib-rules.md\n    scope: ["lib/**"]\n    topics: [lib]\n';
const LIB_FILES = { [MANIFEST_REL]: MANIFEST + LIB_ENTRY, "docs/lib-rules.md": "# Lib rules\n\nKeep every library file small.\n" };

function recordFile(root: string): string {
  const dir = join(root, ".dpt/ledger/best-practices-lens");
  return join(dir, readdirSync(dir).find((n) => n.endsWith(".json"))!);
}

describe("AC-STE-978.11 a document that starts to apply after finish", () => {
  const LATE = "lens: lib-rules applies now and was not reviewed, run `record` and `finish`";

  test("is a reason in both paths until it is reviewed", () => {
    const root = lensRepo({ files: LIB_FILES });
    recorded(root, []);
    ok(root, ["finish"]);
    expect(report(root).reasons).toEqual([]);
    put(root, "lib/x.ts", V(1));
    expect(report(root).reasons).toEqual([LATE]);
    expect(report(root).ok).toBe(false);
    expect(lensOnly(deliverVerdict(root, "implement", { required: [], projectRoot: root }).reasons)).toEqual([LATE]);
    expect(record(root, { documents: { "api-rules": "read", "lib-rules": "read" }, findings: [] }).code).toBe(0);
    ok(root, ["finish"]);
    expect(report(root).reasons).toEqual([]);
  }, T);

  test("also when it cannot be read, or only the base selects it", () => {
    const refused = lensRepo({ files: LIB_FILES });
    recorded(refused, []);
    ok(refused, ["finish"]);
    rmSync(join(refused, "docs/lib-rules.md"));
    expect(report(refused).reasons).toEqual([]);
    put(refused, "lib/x.ts", V(1));
    expect(report(refused).reasons).toEqual([LATE]);

    const dropped = lensRepo({ files: LIB_FILES });
    put(dropped, MANIFEST_REL, MANIFEST);
    recorded(dropped, []);
    ok(dropped, ["finish"]);
    put(dropped, "lib/x.ts", V(1));
    expect(report(dropped).reasons).toEqual([LATE]);
  }, T);
});

describe("AC-STE-978.4 a rule-exception whose sentence is gone", () => {
  const ALLOWS = "Old handlers may return a plain string.";

  test("is open again at finish and in the report", () => {
    const root = lensRepo({ files: { [DOC_REL]: DOCUMENT } });
    const [id] = recorded(root);
    put(root, DOC_REL, `${DOCUMENT}\n${ALLOWS}\n`);
    ok(root, ["verdict", id!, "rule-exception", ALLOWS]);
    recorded(root, []);
    ok(root, ["finish"]);
    const open = `lens: open finding ${id} api-rules ${APP}:1 — returns a bare string`;
    expect(report(root).reasons).not.toContain(open);
    put(root, DOC_REL, DOCUMENT);
    expect(report(root).reasons).toContain(open);
    recorded(root, []);
    expect(ok(root, ["finish"])).toContain("open: 1, fixed: 0, departure: 0, rule-exception: 0,");
  }, T);
});

describe("AC-STE-978.16 the remedy works in the clone it is given in", () => {
  /** main has two commits; `feature` starts at the first one. */
  function origin(trunk = "main"): string {
    const top = tempDir();
    git(top, "init", "-q", "-b", trunk, "origin");
    const root = join(top, "origin");
    commit(root, LENS_BASE);
    git(root, "checkout", "-q", "-b", "feature");
    commit(root, { [APP]: V(2) });
    git(root, "checkout", "-q", trunk);
    commit(root, { "readme.txt": "hello\n" });
    return root;
  }
  function clone(from: string, ...args: string[]): string {
    const top = tempDir();
    git(top, "clone", "-q", ...args, `file://${from}`, "work");
    return join(top, "work");
  }
  function sh(root: string, command: string): void {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
    const r = Bun.spawnSync(["sh", "-c", command], { cwd: root, env, timeout: 30_000 });
    expect({ command, code: r.exitCode, err: r.exitCode === 0 ? "" : r.stderr.toString() }).toEqual({ command, code: 0, err: "" });
  }
  /** Runs what the refusal names, then expects `files` to find the base. */
  async function followRemedy(root: string, says: string, ref: string): Promise<void> {
    const refused = lens(root, ["files"]);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain(says);
    expect((await loadLens()).lensReasons(root).join("\n")).toContain(says);
    sh(root, /Run `([^`]+)`/.exec(refused.err)![1]!);
    const out = ok(root, ["files"]);
    expect(out).toContain(`(${ref})\n`);
    expect(out).toContain(`changed: ${APP}`);
  }

  test("a shallow clone of all branches", async () => {
    const root = clone(origin(), "--depth", "1", "--no-single-branch", "-b", "feature");
    await followRemedy(root, "the clone is shallow", "origin/main");
  }, T);

  test("a single-branch clone, with a trunk of any name", async () => {
    await followRemedy(clone(origin(), "--single-branch", "-b", "feature"), "this clone does not know the trunk", "origin/main");
    await followRemedy(clone(origin("develop"), "--single-branch", "-b", "feature"), "this clone does not know the trunk", "origin/develop");
  }, T);

  test("a clone that is both", async () => {
    await followRemedy(clone(origin(), "--depth", "1", "-b", "feature"), "this clone does not know the trunk", "origin/main");
  }, T);

  const FETCH = "this clone does not know the trunk. Run `git fetch origin && git remote set-head origin --auto`";

  test("a full clone that lost origin/HEAD", async () => {
    const root = clone(origin("develop"), "-b", "feature");
    git(root, "remote", "set-head", "origin", "-d");
    await followRemedy(root, FETCH, "origin/develop");
  }, T);

  test("a full clone without the trunk's ref and origin/HEAD", async () => {
    const root = clone(origin(), "-b", "feature");
    git(root, "remote", "set-head", "origin", "-d");
    git(root, "update-ref", "-d", "refs/remotes/origin/main");
    await followRemedy(root, FETCH, "origin/main");
  }, T);

  test("a checkout that fetched only the feature branch, with depth 1", async () => {
    const top = tempDir();
    git(top, "init", "-q", "-b", "start", "work");
    const root = join(top, "work");
    git(root, "remote", "add", "origin", `file://${origin()}`);
    git(root, "fetch", "-q", "--depth", "1", "origin", "+refs/heads/feature:refs/remotes/origin/feature");
    git(root, "checkout", "-q", "-b", "feature", "origin/feature");
    await followRemedy(root, "Run `git fetch --unshallow origin && git remote set-head origin --auto`", "origin/main");
  }, T);

  test("no common commit in a full clone asks for a ref", () => {
    const root = clone(origin());
    git(root, "checkout", "-q", "--orphan", "alone");
    commit(root);
    const r = lens(root, ["files"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("HEAD and origin/main have no commit in common. Run `files --base <ref>`");
  }, T);
});

describe("AC-STE-978.17 a run from a subfolder", () => {
  test("uses the project above it", () => {
    const root = lensRepo();
    mkdirSync(join(root, "src/deep"), { recursive: true });
    const inside = run(CLI, ["files"], join(root, "src/deep"));
    expect(inside.out).toBe(ok(root, ["files"]));
    recorded(root);
    expect(run(CLI, ["finish"], join(root, "src")).out).toContain("open: 1,");
  }, T);

  test("a project in a subfolder is found from inside it, also by /implement without a root", () => {
    const files = Object.fromEntries(Object.entries({ ...BASE_FILES, [APP]: V(1) }).map(([rel, text]) => [`app/${rel}`, text]));
    const root = repo({ files: { ".gitignore": ".dpt/\n", ...files } });
    put(root, `app/${APP}`, V(2));
    for (const dir of ["app", "app/src"]) {
      expect(run(CLI, ["files"], join(root, dir)).out).toContain(`changed: ${APP}\n`);
      const r = implementReport(join(root, dir), { required: [] });
      expect([r.ok, r.reasons]).toEqual([false, [NO_RECORD]]);
    }
  }, T);

  test("a review path stays relative to the current folder", () => {
    const root = lensRepo();
    put(root, ".dpt/review.json", JSON.stringify({ documents: { "api-rules": "read" }, findings: [finding()] }));
    expect(run(CLI, ["record", "../.dpt/review.json"], join(root, "src")).out).toMatch(/^f-[0-9a-f]{12} open/);
  }, T);
});

describe("AC-STE-978.6 a damaged record closes nothing", () => {
  type Damage = (file: any) => void;
  const DAMAGE: [string, Damage][] = [
    ["an unknown verdict word", (f) => (f.verdict = { word: "banana" })],
    ["a verdict without its text", (f) => (f.verdict = { word: "claim-false" })],
    ...["claim-false", "rule-exception", "departure"].map((word): [string, Damage] => [`the verdict ${word} and a blank text`, (f) => (f.verdict = { word, text: " \n" })]),
    ["a verdict that is no object", (f) => (f.verdict = "fixed")],
    ["no file", (f) => delete f.file],
    ["no digest", (f) => delete f.digest],
    ["a line that is no number", (f) => (f.line = "1")],
  ];
  test.each(DAMAGE)("a finding with %s is refused and reported", (_name, damage) => {
    const root = lensRepo();
    recorded(root);
    ok(root, ["finish"]);
    const path = recordFile(root);
    const stored = JSON.parse(readFileSync(path, "utf8"));
    for (const part of [stored.running, stored.finished]) part.findings.forEach(damage);
    writeFileSync(path, JSON.stringify(stored));
    expect(lens(root, ["finish"]).code).toBe(1);
    const { ok: fine, reasons } = report(root);
    expect(fine).toBe(false);
    expect(reasons).toHaveLength(1);
    expect(reasons[0]).toContain("does not have the shape of a record");
  }, T);

  test("so is a damaged document entry", () => {
    const root = lensRepo();
    recorded(root, []);
    ok(root, ["finish"]);
    const path = recordFile(root);
    const stored = JSON.parse(readFileSync(path, "utf8"));
    stored.running.documents["api-rules"].state = "skimmed";
    writeFileSync(path, JSON.stringify(stored));
    expect(lens(root, ["finish"]).code).toBe(1);
  }, T);

  test("a finding or a verdict in two lines, or a file name with a line break, is one line in `finish` and in the report", () => {
    const root = lensRepo();
    put(root, "src/x\ny.ts", V(3));
    const [first, second] = recorded(root, [finding({ file: "src/x\ny.ts", what: "bare\r\u2028string" }), finding({ what: "no\r\ntype" })]);
    ok(root, ["verdict", second!, "claim-false", "It has\none."]);
    const lines = ok(root, ["finish"]).split("\n");
    expect(lines).toContain(`${first} open api-rules src/x y.ts:1 — bare string`);
    expect(lines).toContain(`${second} claim-false api-rules src/a.ts:1 — no type — It has one.`);
    expect(report(root).reasons).toEqual([`lens: open finding ${first} api-rules src/x y.ts:1 — bare string`]);
  }, T);

  test("every reason is one line without the project's path", () => {
    const broken: ((root: string) => void)[] = [
      (root) => writeFileSync(recordFile(root), "{"),
      (root) => writeFileSync(recordFile(root), "{}"),
      (root) => {
        const file = recordFile(root);
        rmSync(file);
        mkdirSync(file);
      },
      (root) => put(root, MANIFEST_REL, "best_practices: [\n"),
      (root) => {
        rmSync(join(root, MANIFEST_REL));
        mkdirSync(join(root, MANIFEST_REL));
      },
    ];
    for (const [at, breakIt] of broken.entries()) {
      const root = lensRepo();
      recorded(root, []);
      ok(root, ["finish"]);
      breakIt(root);
      const { reasons } = report(root);
      expect({ at, count: reasons.length }).toEqual({ at, count: 1 });
      expect(reasons[0]).toStartWith("lens: ");
      expect(reasons[0]).not.toContain("\n");
      expect(reasons[0]).not.toContain(dirname(root));
    }
  }, T);
});

describe("AC-STE-978.2 the review file", () => {
  const REVIEW = ".dpt/scratch/best-practices-review.json";

  test("in the documented place it is never a changed file", async () => {
    const lensText = readFileSync(join(PLUGIN, "docs/best-practices-reference.md"), "utf8");
    expect(lensText).toContain(`best_practices_lens.ts" record ${REVIEW}\n`);
    const json = '  - name: json-rules\n    path: docs/json-rules.md\n    scope: ["**/*.json"]\n';
    const root = lensRepo({
      files: { ".gitignore": "*.log\n", [MANIFEST_REL]: MANIFEST + json, "docs/json-rules.md": "# JSON\n\nKeep every file sorted by key.\n" },
    });
    put(root, REVIEW, JSON.stringify({ documents: { "api-rules": "read" }, findings: [] }));
    ok(root, ["record", REVIEW]);
    ok(root, ["finish"]);
    rmSync(join(root, REVIEW));
    expect((await loadLens()).lensNotes(root)).toEqual([]);
  }, T);
});

describe("AC-STE-978.14 no manifest and no base", () => {
  test("files and finish say so and refuse nothing", async () => {
    const root = repo({ origin: false, trunk: "develop", files: { [APP]: V(1) } });
    put(root, APP, V(2));
    expect(ok(root, ["files"])).toBe("no-manifest: specs/best-practices.yaml has no entries\n");
    expect(ok(root, ["finish"])).toStartWith("best_practices_lens_skipped_no_manifest\nbase: none found\n");
    expect(existsSync(join(root, ".dpt"))).toBe(false);
    expect((await loadLens()).lensReasons(root)).toEqual([]);
  }, T);
});

describe("AC-STE-978.3 the reference says how to close what the module raises", () => {
  test("each of the three document findings has its way out", () => {
    const doc = readFileSync(join(PLUGIN, "docs/best-practices-reference.md"), "utf8");
    for (const kind of ["not-read:", "refused:", "changed:"]) expect(doc).toMatch(new RegExp(`\\| \`${kind}\` \\| [^|]+ \\| [^|]+ \\|`));
  });
});

describe("AC-STE-978.12 what the hook needs of the record", () => {
  const fileOf = async (root: string): Promise<string> => (await import(join(SRC, "dpt_paths.ts"))).lensRecordPath(root, git(root, "symbolic-ref", "--short", "HEAD"));

  test("it names its branch; one of an older version, without the name, is still read", async () => {
    const root = lensRepo();
    git(root, "switch", "-q", "-c", "feat/a");
    const [id] = recorded(root);
    ok(root, ["finish"]);
    const file = await fileOf(root);
    const stored = JSON.parse(readFileSync(file, "utf8"));
    expect(stored.branch).toBe("feat/a");
    const { branch: _, ...old } = stored;
    writeFileSync(file, JSON.stringify(old));
    expect(ok(root, ["finish"])).toContain(id!);
    expect(JSON.parse(readFileSync(file, "utf8")).branch).toBe("feat/a");
    writeFileSync(file, JSON.stringify({ ...old, branch: 7 }));
    expect(lens(root, ["finish"]).err).toContain("does not have the shape of a record");
  }, 60_000);

  test("a branch switched while it is written: each file still names the branch it is for", async () => {
    const { lensRecordPath } = await import(join(SRC, "dpt_paths.ts"));
    /** `finish`, with HEAD moved to feat/b right after the k-th question for the branch: [exit code, the names agree]. */
    const switched = async (src: string, k: number): Promise<[number | null, boolean]> => {
      const root = lensRepo();
      git(root, "switch", "-q", "-c", "feat/a");
      recorded(root);
      const file = await fileOf(root);
      git(root, "branch", "feat/b");
      const spy = join(tempDir(), "spy.ts");
      writeFileSync(spy, `const real = Bun.spawnSync; let n = 0;
Bun.spawnSync = (argv, ...rest) => {
  const r = real(argv, ...rest);
  if (Array.isArray(argv) && argv.includes("symbolic-ref") && argv.at(-1) === "HEAD" && ++n === ${k}) real(["git", "-C", ${JSON.stringify(root)}, "symbolic-ref", "HEAD", "refs/heads/feat/b"]);
  return r;
};
`);
      const r = Bun.spawnSync([process.execPath, "--preload", spy, join(src, "best_practices_lens.ts"), "finish", "--root", root], { cwd: root, timeout: T });
      const files = readdirSync(dirname(file)).filter((name) => name.endsWith(".json")).map((name) => join(dirname(file), name));
      expect(files).toContain(file);
      return [r.exitCode, files.every((path) => lensRecordPath(root, JSON.parse(readFileSync(path, "utf8")).branch) === path)];
    };
    const all = async (src: string) => [await switched(src, 1), await switched(src, 2), await switched(src, 3)];
    const now = await all(SRC);
    expect(now.map(([, agree]) => agree)).toEqual([true, true, true]);
    expect(now.map(([code]) => code)).toContain(0);
    // The branch asked for a second time, at the write.
    const twice = mutatedSrc("best_practices_lens.ts", (l) => l.includes("{ ...value, branch }"), (l) => l.replace("branch }", "branch: branchOf(root) }"));
    expect((await all(twice)).map(([, agree]) => agree)).toContain(false);
  }, 2 * T);

  test("the reasons take one look at the project", async () => {
    const root = lensRepo();
    recorded(root);
    ok(root, ["finish"]);
    const { lensReasons } = await loadLens();
    const real = Bun.spawnSync;
    const calls: string[] = [];
    (Bun as any).spawnSync = (argv: string[], ...rest: unknown[]) => (calls.push(argv.join(" ")), (real as any)(argv, ...rest));
    let reasons: string[];
    try {
      reasons = lensReasons(root);
    } finally {
      (Bun as any).spawnSync = real;
    }
    expect(reasons).toHaveLength(1);
    expect(calls.filter((c) => c.includes("ls-files --others"))).toHaveLength(1);
    expect(calls.filter((c) => c.includes(" merge-base "))).toHaveLength(1);
  }, 60_000);
});
