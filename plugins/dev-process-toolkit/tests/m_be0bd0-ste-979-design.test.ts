// STE-979 — the design check: `best_practices_departure.ts design`, and the
// lens report's `design check:` line.

import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  APP, BASE_FILES, DB_DOCUMENT, DB_REL, DEPARTURE_CLI, DESIGN_BASE, DOC_REL, DOCUMENT, FILE_REL, LENS_BASE,
  MANIFEST_REL, QUOTE, SRC, V, WEB_DOCUMENT, WEB_REL,
  cleanup, design, designRecordFile, implementReport, lens, lensRepo, ok, put, recorded,
  repo, row, run, tempDir, yamlOf,
} from "./_m_be0bd0_fixture";

cleanup();
const T = 60_000;
const FR = "ABC-12";
const NO_MATCH = "no-match: entries exist but none scoped to the files the design names; not there yet: README.md";
const NO_MANIFEST = `no-manifest: ${MANIFEST_REL} has no entries`;
const HEAD = "| Document | Path | Result |\n| --- | --- | --- |\n";
const BOTH = ["web-rules=follows", "api-rules=not relevant"];

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const line = (name: string, path: string, text: string) => `${name}\t${path}\t${Buffer.byteLength(text)}\t${sha(text)}`;

/** A design command without the helper's fixed argument list. */
const cli = (root: string, ...args: string[]) => run(DEPARTURE_CLI, ["design", ...args], root);

/** Every file under `root` but `.git`, with its bytes. */
function tree(root: string, rel = ""): [string, string][] {
  return readdirSync(join(root, rel))
    .filter((name) => !(rel === "" && name === ".git"))
    .sort()
    .flatMap((name) => {
      const path = join(rel, name);
      return statSync(join(root, path)).isDirectory()
        ? tree(root, path)
        : [[path, readFileSync(join(root, path), "utf8")] as [string, string]];
    });
}

function recordOf(root: string, fr = FR): any {
  const value = JSON.parse(readFileSync(designRecordFile(root, fr), "utf8"));
  value.results.sort((a: any, b: any) => a.document.localeCompare(b.document));
  return value;
}

/** Exit 1 with the three-part refusal. */
function expectRefusal(r: { code: number | null; err: string }): void {
  expect({ code: r.code, err: r.err }).toEqual({ code: 1, err: expect.stringContaining("Refusing:") });
  expect(r.err).toContain("Remedy:");
  expect(r.err).toContain("Context:");
}

describe("AC-STE-979.2 design prints the selected documents", () => {
  test("one `select` line per document scoped to the named files, in manifest order, writing nothing", () => {
    const root = repo({ files: DESIGN_BASE });
    const before = tree(root);
    const r = cli(root, "--file", "src/not/yet.ts", "--file", "README.md");
    expect(r.err).toBe("");
    expect(r.out).toBe(`${line("web-rules", WEB_REL, WEB_DOCUMENT)}\n${line("api-rules", DOC_REL, DOCUMENT)}\n`);
    expect(tree(root)).toEqual(before);
    expect(r.code).toBe(0);
  }, T);

  test("every file of the list selects, and --root names the project", () => {
    const root = repo({ files: DESIGN_BASE });
    const r = run(DEPARTURE_CLI, ["design", "--file", "docs/none.md", "--file", "db/schema.sql", "--root", root], tempDir());
    expect(r.out).toBe(`${line("db-rules", DB_REL, DB_DOCUMENT)}\n`);
    expect(r.code).toBe(0);
  }, T);

  test("no document selected prints the no-match line", () => {
    const r = cli(repo({ files: DESIGN_BASE }), "--file", "README.md");
    expect(r.out).toBe(`${NO_MATCH}\n`);
    expect(r.code).toBe(0);
  }, T);
});

describe("AC-STE-979.2 design records one result per selected document", () => {
  test("prints the table in manifest order and stores the results", () => {
    const root = repo({ files: DESIGN_BASE });
    const r = design(root, FR, ["api-rules=not relevant", "web-rules=follows"], SRC, ["src/a.ts", "src/b.ts"]);
    expect(r.err).toBe("");
    expect(r.out).toBe(`${HEAD}| web-rules | ${WEB_REL} | follows |\n| api-rules | ${DOC_REL} | not relevant |\n`);
    expect(recordOf(root)).toEqual({
      fr: FR,
      files: ["src/a.ts", "src/b.ts"],
      results: [
        { document: "api-rules", sha256: sha(DOCUMENT), result: "not relevant" },
        { document: "web-rules", sha256: sha(WEB_DOCUMENT), result: "follows" },
      ],
    });
    expect(r.code).toBe(0);
  }, T);

  test("a departure row that counts is accepted, its quote in the cell and `|` escaped", async () => {
    const quote = "The output is one of json | text only.";
    const counting = await row({ quote, files: ["src/**"] });
    const root = repo({ files: { ...BASE_FILES, [DOC_REL]: `${DOCUMENT}\n${quote}\n`, [FILE_REL]: yamlOf([counting]) } });
    const r = design(root, FR, [`api-rules=departs ${counting.id}`]);
    expect(r.err).toBe("");
    const cell = `departs ${counting.id} (ABC-12): "The output is one of json \\| text only."`;
    expect(r.out).toBe(`${HEAD}| api-rules | ${DOC_REL} | ${cell} |\n`);
    expect(recordOf(root).results).toEqual([
      { document: "api-rules", sha256: sha(`${DOCUMENT}\n${quote}\n`), result: "departs", departure: counting.id },
    ]);
  }, T);

  test("no document selected and no result stores an empty result", () => {
    const root = repo({ files: DESIGN_BASE });
    const r = design(root, FR, [], SRC, "README.md");
    expect(r.out).toBe(`${NO_MATCH}\n`);
    expect(recordOf(root)).toEqual({ fr: FR, files: ["README.md"], results: [] });
    expect(r.code).toBe(0);
  }, T);

  test("a second recording for the same FR replaces the first", () => {
    const root = repo({ files: DESIGN_BASE });
    expect(design(root, FR, BOTH).code).toBe(0);
    expect(design(root, FR, [], SRC, "README.md").code).toBe(0);
    expect(recordOf(root)).toEqual({ fr: FR, files: ["README.md"], results: [] });
  }, T);

  test("writes .dpt/.gitignore when it is missing", () => {
    const root = repo({ files: DESIGN_BASE });
    expect(design(root, FR, BOTH).code).toBe(0);
    expect(readFileSync(join(root, ".dpt", ".gitignore"), "utf8")).toContain("ledger/\n");
  }, T);

  test("leaves an existing .dpt/.gitignore alone", () => {
    const root = repo({ files: DESIGN_BASE });
    put(root, ".dpt/.gitignore", "mine\n");
    expect(design(root, FR, BOTH).code).toBe(0);
    expect(readFileSync(join(root, ".dpt", ".gitignore"), "utf8")).toBe("mine\n");
  }, T);

  test("designRecordPath names one file per FR in the ledger", async () => {
    const { designRecordPath } = await import(join(SRC, "dpt_paths.ts"));
    expect(designRecordPath("/project", FR)).toBe("/project/.dpt/ledger/best-practices-design/ABC-12.json");
  });
});

describe("AC-STE-979.2 design refuses, storing nothing", () => {
  type Case = [name: string, results: string[], names: string];
  const CASES: Case[] = [
    ["a selected document has no result", ["api-rules=follows"], "web-rules"],
    ["no result at all", [], "web-rules"],
    ["a result for a document that is not selected", [...BOTH, "db-rules=follows"], "db-rules"],
    ["two results for one document", [...BOTH, "web-rules=follows"], "web-rules"],
    ["another result word", ["web-rules=follows", "api-rules=ignored"], "api-rules"],
    ["departs without an id", ["web-rules=follows", "api-rules=departs"], "api-rules"],
    ["departs with an id that is no row", ["web-rules=follows", "api-rules=departs dep-000000000000"], "dep-000000000000"],
  ];

  test.each(CASES)("%s: nothing is stored", (_name, results, names) => {
    const root = repo({ files: DESIGN_BASE });
    const r = design(root, FR, results);
    expectRefusal(r);
    expect(r.err).toContain(names);
    expect(existsSync(designRecordFile(root, FR))).toBe(false);
  }, T);

  test.each(CASES)("%s: an earlier record stays as it was", (_name, results) => {
    const root = repo({ files: DESIGN_BASE });
    expect(design(root, FR, BOTH).code).toBe(0);
    const before = readFileSync(designRecordFile(root, FR), "utf8");
    expectRefusal(design(root, FR, results));
    expect(readFileSync(designRecordFile(root, FR), "utf8")).toBe(before);
  }, T);

  test("departs with a row that is neither at the base nor receipted", async () => {
    const uncounted = await row();
    const root = repo({ files: BASE_FILES });
    put(root, FILE_REL, yamlOf([uncounted]));
    const r = design(root, FR, [`api-rules=departs ${uncounted.id}`]);
    expectRefusal(r);
    expect(r.err).toContain(uncounted.id);
    expect(existsSync(designRecordFile(root, FR))).toBe(false);
  }, T);

  test("departs with a row whose quote the document no longer holds", async () => {
    const stopped = await row();
    const root = repo({ files: { ...BASE_FILES, [FILE_REL]: yamlOf([stopped]) } });
    put(root, DOC_REL, DOCUMENT.replace(QUOTE, "Every handler may return anything."));
    const r = design(root, FR, [`api-rules=departs ${stopped.id}`]);
    expectRefusal(r);
    expect(r.err).toContain(stopped.id);
  }, T);

  test("departs with a row that counts, but for another document", async () => {
    const counting = await row();
    const root = repo({ files: { ...DESIGN_BASE, [FILE_REL]: yamlOf([counting]) } });
    const r = design(root, FR, [`web-rules=departs ${counting.id}`, "api-rules=follows"]);
    expectRefusal(r);
    expect(r.err).toContain(counting.id);
    expect(existsSync(designRecordFile(root, FR))).toBe(false);
  }, T);

  test("a selected document that `select` refuses is named with its reason", () => {
    const root = repo({ files: DESIGN_BASE });
    rmSync(join(root, WEB_REL));
    const r = design(root, FR, BOTH);
    expectRefusal(r);
    expect(r.err).toMatch(/web-rules.*missing/);
    expect(existsSync(designRecordFile(root, FR))).toBe(false);
  }, T);

  test.each(["../escape", "a.b", "a b", "_x"])("the FR id %p is no file name", (fr) => {
    const root = repo({ files: DESIGN_BASE });
    expectRefusal(design(root, fr, BOTH));
    expect(existsSync(join(root, ".dpt", "ledger"))).toBe(false);
  }, T);

  test("a manifest that cannot be read is named", () => {
    const root = repo({ files: DESIGN_BASE });
    put(root, MANIFEST_REL, "best_practices: [\n");
    const r = design(root, FR, BOTH);
    expectRefusal(r);
    expect(r.err).toContain("best-practices.yaml");
    expect(existsSync(designRecordFile(root, FR))).toBe(false);
  }, T);

  test("a departures file that cannot be read is named", () => {
    const root = repo({ files: BASE_FILES });
    put(root, FILE_REL, "departures: [\n");
    const r = design(root, FR, ["api-rules=departs dep-000000000000"]);
    expectRefusal(r);
    expect(r.err).toContain(FILE_REL);
    expect(existsSync(designRecordFile(root, FR))).toBe(false);
  }, T);
});

describe("AC-STE-979.2 the files a design names", () => {
  test("`./` and an absolute path inside the project select like the plain path", () => {
    const root = repo({ files: DESIGN_BASE });
    const plain = cli(root, "--file", "src/a.ts").out;
    expect(cli(root, "--file", "./src/a.ts").out).toBe(plain);
    expect(cli(root, "--file", join(root, "src/a.ts")).out).toBe(plain);
    const r = design(root, FR, [], SRC, "./src/a.ts");
    expectRefusal(r);
    expect(r.err).toContain("web-rules");
    expect(design(root, FR, BOTH, SRC, "./src/a.ts").code).toBe(0);
    expect(recordOf(root).files).toEqual(["src/a.ts"]);
  }, T);

  test.each([
    ["an empty name", ""],
    ["a folder still to be made", "src/new/"],
    ["a file outside the project", "../src/a.ts"],
    ["a folder", "src/"],
    ["the project itself", "."],
  ])("%s is refused in both forms, storing nothing", (_name, files) => {
    const root = repo({ files: DESIGN_BASE });
    expectRefusal(cli(root, "--file", files));
    expectRefusal(design(root, FR, [], SRC, files));
    expect(existsSync(designRecordFile(root, FR))).toBe(false);
  }, T);

  test("a folder that exists is refused without its slash too", () => {
    expectRefusal(cli(repo({ files: DESIGN_BASE }), "--file", "docs"));
  }, T);
});

describe("AC-STE-979.2 a refused departure says why", () => {
  test("a row that does not count: the reason `list` gives, and a remedy that fits", async () => {
    const uncounted = await row();
    const root = repo({ files: BASE_FILES });
    put(root, FILE_REL, yamlOf([uncounted]));
    const reason = run(DEPARTURE_CLI, ["list"], root).out.match(/does not count: (.+)/)![1]!;
    const { err } = design(root, FR, [`api-rules=departs ${uncounted.id}`]);
    expect(err).toContain(reason);
    expect(err).toMatch(/Remedy: .*follow/);
  }, T);

  test("an id that is no row, and a row for another document", async () => {
    const counting = await row();
    const root = repo({ files: { ...DESIGN_BASE, [FILE_REL]: yamlOf([counting]) } });
    const none = design(root, FR, ["web-rules=follows", "api-rules=departs dep-000000000000"]).err;
    expect(none).toContain(`not in ${FILE_REL}`);
    expect(none).toMatch(/Remedy: .*follow/);
    expect(design(root, FR, [`web-rules=departs ${counting.id}`, "api-rules=follows"]).err).toMatch(/Remedy: .*follow/);
  }, T);
});

describe("AC-STE-979.2 design usage errors exit 2", () => {
  const USAGE: [string, string[]][] = [
    ["no --file", ["--fr", FR, "--result", "api-rules=follows"]],
    ["an unknown option", ["--file", "src/a.ts", "--force"]],
    ["an option without a value", ["--file"]],
    ["the old --files", ["--files", "src/a.ts"]],
    ["--fr twice", ["--file", "src/a.ts", "--fr", FR, "--fr", FR, "--result", "api-rules=follows"]],
  ];
  test.each(USAGE)("%s", (_name, args) => {
    const root = repo({ files: BASE_FILES });
    const r = cli(root, ...args);
    expect(r.code).toBe(2);
    expect(r.err).toContain("design");
    expect(existsSync(designRecordFile(root, FR))).toBe(false);
  }, T);
});

describe("AC-STE-979.2 before the FR has an id", () => {
  test("the results are checked and shown, and nothing is stored", () => {
    const root = repo({ files: DESIGN_BASE });
    const before = tree(root);
    const draft = design(root, null, BOTH);
    expect(draft.err).toBe("");
    expect(draft.code).toBe(0);
    expect(tree(root)).toEqual(before);
    const stored = design(root, FR, BOTH);
    expect(draft.out).toBe(`${stored.out}not stored: run this again with \`--fr\` once the FR has an id\n`);
    expect(existsSync(designRecordFile(root, FR))).toBe(true);
    expectRefusal(design(root, null, ["web-rules=follows"]));
  }, T);
});

describe("AC-STE-979.2 the files a departure covers", () => {
  const start = async (files: string[]) => {
    const counting = await row({ files });
    return { root: repo({ files: { ...BASE_FILES, [FILE_REL]: yamlOf([counting]) } }), result: [`api-rules=departs ${counting.id}`], id: counting.id };
  };

  test("a row whose globs match none of the files is refused, with globs and files", async () => {
    const { root, result, id } = await start(["src/legacy/**"]);
    const r = design(root, FR, result, SRC, ["src/a.ts", "src/b.ts"]);
    expectRefusal(r);
    for (const text of [id, "src/legacy/**", "src/a.ts", "src/b.ts"]) expect(r.err).toContain(text);
    expect(existsSync(designRecordFile(root, FR))).toBe(false);
  }, T);

  test("a row that matches some of them is accepted, and the others are named", async () => {
    const { root, result, id } = await start(["src/legacy/**"]);
    // README.md is not named: api-rules does not apply to it.
    const r = design(root, FR, result, SRC, ["src/legacy/a.ts", "src/b.ts", "README.md"]);
    expect(r.code).toBe(0);
    expect(r.out).toEndWith(`\n\`${id}\` does not cover: src/b.ts\n`);
    expect(design(root, FR, result, SRC, ["src/legacy/a.ts", "README.md"]).out).not.toContain("does not cover");
  }, T);
});

describe("AC-STE-979.2 names that are no file", () => {
  test("a path below a file is refused", () => {
    const root = repo({ files: { ...DESIGN_BASE, "src/a.ts": "x\n" } });
    const r = design(root, null, [], SRC, "src/a.ts/b");
    expectRefusal(r);
    expect(r.err).toContain("`src/a.ts/b`");
    expect(r.err).not.toContain("ENOTDIR");
  }, T);

  test.each(["`src/a.ts`", "src/a.ts,src/b.ts", "src/*.ts"])("%p is refused unless that file exists", (name) => {
    const root = repo({ files: DESIGN_BASE });
    expectRefusal(design(root, null, [], SRC, name));
    put(root, name, "x\n");
    expect(design(root, null, [], SRC, name).code).toBe(0);
  }, T);

  test("a name with a space is one file", () => {
    const root = repo({ files: DESIGN_BASE });
    expect(design(root, FR, BOTH, SRC, "src/a b.ts").code).toBe(0);
    expect(recordOf(root).files).toEqual(["src/a b.ts"]);
  }, T);

  test("a folder's refusal asks for the files in it", () => {
    expect(design(repo({ files: DESIGN_BASE }), null, [], SRC, "src/new/").err).toContain("name the files in it");
  }, T);

  test("the no-match line names only the files that are not there yet", () => {
    const root = repo({ files: { ...DESIGN_BASE, "README.md": "x\n" } });
    expect(design(root, null, [], SRC, ["README.md", "notes.md"]).out).toEndWith("; not there yet: notes.md\n");
    expect(design(root, null, [], SRC, "README.md").out).toEndWith("the files the design names\n");
  }, T);
});

describe("AC-STE-979.2 a result that is refused says what is wanted", () => {
  test("a value without a result, and a document that is not selected", () => {
    const root = repo({ files: DESIGN_BASE });
    for (const value of ["api-rules", "db-rules=follows"]) {
      const { err } = design(root, FR, ["web-rules=follows", value]);
      expect(err).toContain("selected documents: web-rules, api-rules");
    }
    expect(design(root, FR, ["api-rules"]).err).toContain("needs `<document>=<result>`");
    expect(design(root, FR, []).err).toContain("no result for `web-rules`, `api-rules`");
  }, T);
});

describe("AC-STE-979.2 the project of the current folder", () => {
  test("a run from a subfolder finds it", () => {
    const root = repo({ files: { ...DESIGN_BASE, "src/deep/x.ts": "x\n" } });
    const r = run(DEPARTURE_CLI, ["design", "--file", "src/a.ts"], join(root, "src/deep"));
    expect(r.out).toBe(cli(root, "--file", "src/a.ts").out);
    expect(r.out).toContain("web-rules");
  }, T);
});

describe("AC-STE-979.7 no manifest", () => {
  /** The file calls a design run makes under `root`, seen by a preload over node:fs. */
  function fileCalls(root: string, args: string[]): { calls: string[]; out: string; code: number | null } {
    const spy = join(tempDir(), "spy.ts");
    put(
      join(spy, ".."),
      "spy.ts",
      `const fs = require("node:fs");
for (const n of ["existsSync", "accessSync", "statSync", "lstatSync", "openSync", "readFileSync", "readdirSync", "mkdirSync", "writeFileSync"]) {
  const real = fs[n];
  fs[n] = (...a) => { process.stderr.write("SPY " + n + " " + a[0] + "\\n"); return real(...a); };
}\n`,
    );
    const r = Bun.spawnSync([process.execPath, "--preload", spy, DEPARTURE_CLI, "design", ...args, "--root", root], {
      cwd: tempDir(),
      timeout: 60_000,
    });
    const calls = r.stderr
      .toString()
      .split("\n")
      .filter((l) => l.startsWith("SPY ") && l.includes(` ${root}`))
      .map((l) => l.slice(4).replace(`${root}/`, ""));
    return { calls, out: r.stdout.toString(), code: r.exitCode };
  }

  const ABSENT: Record<string, string> = { [DOC_REL]: DOCUMENT, [FILE_REL]: "departures: [\n" };
  const EMPTY: Record<string, string> = { ...ABSENT, [MANIFEST_REL]: "best_practices: []\n" };
  const FORMS: [string, string[]][] = [
    ["listing", ["--file", "src/a.ts"]],
    ["recording", ["--fr", "../not an id", "--file", "src/a.ts", "--result", "nothing=whatever"]],
  ];

  describe.each([["an absent file", ABSENT], ["`best_practices: []`", EMPTY]])("%s", (_kind, files) => {
    test.each(FORMS)("%s prints the one line and writes no file", (_form, args) => {
      const root = repo({ files });
      const before = tree(root);
      const r = cli(root, ...args);
      expect(r.err).toBe("");
      expect(r.out).toBe(`${NO_MANIFEST}\n`);
      expect(tree(root)).toEqual(before);
      expect(existsSync(join(root, ".dpt"))).toBe(false);
      expect(r.code).toBe(0);
    }, T);
  });

  test.each(FORMS)("an absent file costs one existence check when %s", (_form, args) => {
    // The preload does see reads: a project with a document is read.
    expect(fileCalls(repo({ files: BASE_FILES }), ["--file", "src/a.ts"]).calls).toContain(`readFileSync ${DOC_REL}`);
    const r = fileCalls(repo({ files: ABSENT }), args);
    expect(r.out).toBe(`${NO_MANIFEST}\n`);
    expect(r.calls).toEqual([`existsSync ${MANIFEST_REL}`]);
  }, T);

  test.each(FORMS)("an empty list reads nothing but the manifest when %s", (_form, args) => {
    const r = fileCalls(repo({ files: EMPTY }), args);
    expect(r.out).toBe(`${NO_MANIFEST}\n`);
    expect(r.calls.filter((c) => !c.endsWith(` ${MANIFEST_REL}`))).toEqual([]);
    expect(r.calls).toContain(`readFileSync ${MANIFEST_REL}`);
  }, T);
});

describe("AC-STE-979.6 the lens report says whether the design check was recorded", () => {
  const COUNTS = /^open: \d+, /;
  /** The line right after the counts line. */
  const afterCounts = (out: string) => {
    const lines = out.split("\n");
    const at = lines.findIndex((l) => COUNTS.test(l));
    expect(at).toBeGreaterThan(-1);
    return lines[at + 1];
  };
  const checks = (out: string) => out.split("\n").filter((l) => l.startsWith("design check:"));

  test("not recorded when the FR has none", () => {
    const root = lensRepo();
    recorded(root, []);
    const out = ok(root, ["finish", "--fr", FR]);
    expect(afterCounts(out)).toBe("design check: not recorded in this checkout");
    expect(checks(out)).toHaveLength(1);
  }, T);

  test("recorded after `design` stored a result for that FR, and only that FR", () => {
    const root = lensRepo();
    expect(design(root, FR, ["api-rules=follows"]).code).toBe(0);
    recorded(root, []);
    expect(afterCounts(ok(root, ["finish", "--fr", FR]))).toBe("design check: recorded");
    expect(afterCounts(ok(root, ["finish", "--fr", "ABC-13"]))).toBe("design check: not recorded in this checkout");
  }, T);

  describe("what no longer holds", () => {
    const LIB = '  - name: lib-rules\n    path: docs/lib-rules.md\n    scope: ["lib/**"]\n    topics: [lib]\n';
    const noteOf = (root: string): string => {
      recorded(root, []);
      return checks(ok(root, ["finish", "--fr", FR]))[0]!.replace("design check: ", "");
    };

    test("a document without a result, and a record without any", () => {
      const root = lensRepo({ files: { [MANIFEST_REL]: `${BASE_FILES[MANIFEST_REL]}${LIB}`, "docs/lib-rules.md": "# Lib\n\nKeep every file small.\n" } });
      expect(design(root, FR, [], SRC, "README.md").code).toBe(0);
      expect(noteOf(root)).toBe("recorded, no document applied to the named files; without api-rules");
      expect(design(root, FR, ["lib-rules=follows"], SRC, "lib/x.ts").code).toBe(0);
      expect(noteOf(root)).toBe("recorded, without api-rules");
    }, T);

    test("a document that changed since", () => {
      const root = lensRepo();
      expect(design(root, FR, ["api-rules=follows"]).code).toBe(0);
      expect(noteOf(root)).toBe("recorded");
      put(root, DOC_REL, `${DOCUMENT}\nOne more line of the rules.\n`);
      expect(noteOf(root)).toBe("recorded, api-rules changed since");
    }, T);

    test("a departure that no longer counts, also when the file is broken", async () => {
      const counting = await row({ files: ["src/**"] });
      const root = lensRepo({ files: { [FILE_REL]: yamlOf([counting]) } });
      expect(design(root, FR, [`api-rules=departs ${counting.id}`]).code).toBe(0);
      expect(noteOf(root)).toBe("recorded");
      for (const text of ["departures: []\n", "departures: [\n"]) {
        put(root, FILE_REL, text);
        expect(noteOf(root)).toBe(`recorded, ${counting.id} no longer counts`);
      }
    }, T);

    test.each([
      ["broken JSON", "{"],
      ["another shape", "[]\n"],
      ["the record of another FR", JSON.stringify({ fr: "ABC-13", files: [], results: [] })],
    ])("%s is no record", (_name, text) => {
      const root = lensRepo();
      put(root, `.dpt/ledger/best-practices-design/${FR}.json`, text);
      expect(noteOf(root)).toBe("not recorded in this checkout");
    }, T);
  });

  test("without --fr it says no FR was named", () => {
    const root = lensRepo();
    recorded(root, []);
    expect(afterCounts(ok(root, ["finish"]))).toBe("design check: no FR named");
  }, T);

  test("it is a note: no count, finding, stored record, reason or evidence changes", () => {
    const root = lensRepo();
    recorded(root);
    const lensFiles = () => tree(root).filter(([path]) => path.startsWith(".dpt/ledger/best-practices-lens/"));
    const evidence = () => implementReport(root, { required: [], projectRoot: root });
    const rest = (out: string) => out.split("\n").filter((l) => !l.startsWith("design check:"));
    const without = ok(root, ["finish"]);
    const [stored, report] = [lensFiles(), evidence()];
    const named = ok(root, ["finish", "--fr", FR]);
    expect(checks(named)).toEqual(["design check: not recorded in this checkout"]);
    expect(rest(named)).toEqual(rest(without));
    expect(lensFiles()).toEqual(stored);
    expect(evidence()).toEqual(report);
  }, T);

  test("a manifest only at the base still gets the line", () => {
    const root = lensRepo();
    rmSync(join(root, MANIFEST_REL));
    expect(checks(ok(root, ["finish", "--fr", FR]))).toEqual(["design check: not recorded in this checkout"]);
  }, T);

  test.each([[["finish"]], [["finish", "--fr", FR]]])("no manifest here nor at the base prints no line: %p", (args) => {
    const { [MANIFEST_REL]: _dropped, ...files } = LENS_BASE;
    const root = repo({ files });
    put(root, APP, V(2));
    const out = ok(root, args);
    expect(out).toContain("best_practices_lens_skipped_no_manifest");
    expect(checks(out)).toEqual([]);
  }, T);

  test("a malformed FR id is refused", () => {
    const root = lensRepo();
    recorded(root, []);
    const r = lens(root, ["finish", "--fr", "../escape"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("Refusing:");
  }, T);
});
