// STE-979: a departure approved while the FR has no id yet, and `assign`, which
// gives the row its FR afterwards.

import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  answered, answersBlock, assign as setTo, BASE_FILES, cleanup, consent, DEPARTURE_CLI, design, designRecordFile, FILE_REL,
  finding, frFile, git, lens, LINE, loadDeparture, loadProbe, mutatedSrc, ok, put, questionOf, QUOTE, REASON, recorded, repo, row, run, said, SRC,
  tempDir, transcriptOf, V, APP, yamlOf,
} from "./_m_be0bd0_fixture";

cleanup();
const T = 120_000;
const FILES = ["src/**"];
const DRAFT = { fr: null, files: FILES };

const project = (files: Record<string, string> = {}): string => {
  const root = repo({ files: { ".gitignore": ".dpt/\n", ...BASE_FILES, ...files } });
  git(root, "checkout", "-q", "-b", "work");
  return root;
};
const text = (root: string): string => readFileSync(join(root, FILE_REL), "utf8");
const list = async (root: string) => (await loadDeparture()).listDepartures(root).rows;
const receiptFiles = (root: string): string[] => {
  const dir = join(root, ".dpt/ledger");
  const names = existsSync(dir) ? (readdirSync(dir, { recursive: true }) as string[]) : [];
  return names.filter((n) => n.includes("receipts") && n.endsWith(".json")).sort().map((n) => join(dir, n));
};
const receipts = (root: string): any[] => receiptFiles(root).map((path) => JSON.parse(readFileSync(path, "utf8")));
const assign = (root: string, id: string, fr: string, src: string = SRC) =>
  run(join(src, "best_practices_departure.ts"), ["assign", "--id", id, "--fr", fr, "--root", root], root);
const done = (r: { code: number | null; out: string; err: string }): string => {
  expect({ code: r.code, err: r.err }).toEqual({ code: 0, err: "" });
  return r.out;
};

/** The command refuses and writes nothing. */
function refused(root: string, attempt: () => { code: number | null; out: string; err: string }): string {
  const before = [existsSync(join(root, FILE_REL)) && text(root), receipts(root)];
  const r = attempt();
  expect({ code: r.code, out: r.out }).toEqual({ code: 1, out: "" });
  expect(r.err).toStartWith("Refusing: ");
  expect([existsSync(join(root, FILE_REL)) && text(root), receipts(root)]).toEqual(before);
  return r.err;
}

/** A project whose departure was approved without an FR; returns the row's id. */
function drafted(root: string, over = {}): string {
  const values = { ...DRAFT, ...over };
  return /^approved: (dep-\w+) /.exec(done(consent("approve", root, values, answered(root, questionOf(root, values)))))![1]!;
}

describe("AC-STE-979.11 approved without an FR", () => {
  test("the question names no FR, and the row holds an empty one that never counts", async () => {
    const root = project();
    const q = questionOf(root, DRAFT);
    expect(q.question).toContain("for the FR being drafted");
    expect(q.question).not.toContain("FR:");
    const id = drafted(root);
    expect(text(root)).toContain('\n    fr: ""\n');
    const [only] = await list(root);
    expect({ ...only, row: only.row.id }).toEqual({ row: id, counts: false, stopped: false, waiting: true, reason: "approved, but no FR assigned; run assign" });
    expect(run(DEPARTURE_CLI, ["list", root], root).out).toContain("does not count: approved, but no FR assigned; run assign\n");
  }, T);

  test("only `fr` may be empty, and only as two double quotes", async () => {
    const { parseDeparturesText } = await loadDeparture();
    const good = yamlOf([await row({ fr: '""' })]);
    expect(parseDeparturesText(good)[0].fr).toBe("");
    for (const value of ["", " ", "''", "~", "null ", '" "']) {
      const parse = () => parseDeparturesText(good.replace('fr: ""', `fr: ${value}`));
      if (value === "null ") expect(parse()[0].fr).toBe("null");
      else expect(parse).toThrow("`fr`");
    }
    for (const key of ["document", "quote", "reason", "approved", "date"]) {
      expect(() => parseDeparturesText(good.replace(new RegExp(`${key}: .*`), `${key}: ""`))).toThrow(`\`${key}\``);
    }
  });

  test("`design` takes it without --fr only", () => {
    const root = project();
    const result = [`api-rules=departs ${drafted(root)}`];
    expect(done(design(root, null, result))).toContain("(no FR yet)");
    expect(refused(root, () => design(root, "ABC-12", result))).toContain("run assign");
    expect(existsSync(designRecordFile(root, "ABC-12"))).toBe(false);
  }, T);

  test("the lens does not take it, and says what to run", () => {
    const root = project({ [APP]: V(1) });
    put(root, APP, V(2));
    const id = drafted(root);
    const [found] = recorded(root, [finding()]);
    const r = lens(root, ["verdict", found!, "departure", id]);
    expect([r.code, r.err.includes("run assign")]).toEqual([1, true]);
    done(assign(root, id, "ABC-12"));
    expect(lens(root, ["verdict", found!, "departure", id]).code).toBe(0);
  }, T);

  test("without a valid approval nothing takes it, also not at the base", async () => {
    const mine = await row({ fr: '""', files: FILES });
    const atBase = project({ [FILE_REL]: yamlOf([mine]) });
    const fresh = project();
    put(fresh, FILE_REL, yamlOf([mine]));
    for (const root of [atBase, fresh]) {
      const [only] = await list(root);
      expect([only.counts, only.waiting]).toEqual([false, false]);
      expect(only.reason).toContain("No FR is assigned");
      refused(root, () => design(root, null, [`api-rules=departs ${mine.id}`]));
      refused(root, () => assign(root, mine.id, "ABC-12"));
    }
  }, T);

  test("the probe gives a note, not a failure", async () => {
    const root = project();
    const id = drafted(root);
    const { runBestPracticesDeparturesProbe } = await loadProbe();
    const report = await runBestPracticesDeparturesProbe(root);
    expect([report.violations, report.notes.length]).toEqual([[], 1]);
    expect(report.notes[0]).toContain(id);
    expect(report.notes[0]).toContain("run assign");
  }, T);

  test("a second draft and a known FR are not asked again", () => {
    const root = project();
    const id = drafted(root);
    const before = [text(root), receipts(root)];
    for (const verb of ["ask", "approve"] as const) {
      expect(done(consent(verb, root, DRAFT, null))).toBe(`already approved as \`${id}\`, no FR assigned yet\n`);
      expect(done(consent(verb, root, { files: FILES, fr: "ABC-13" }, null))).toBe(
        `already approved as \`${id}\`, no FR assigned yet; run \`assign --id ${id} --fr ABC-13\`\n`,
      );
    }
    expect([text(root), receipts(root)]).toEqual(before);
  }, T);

  test("a checkout without the approval may replace the row, with and without an FR", async () => {
    const mine = await row({ fr: '""', files: FILES, date: "2026-01-31" });
    const other = await row({ files: ["lib/**"] });
    for (const fr of [null, "ABC-13"]) {
      const root = project();
      put(root, FILE_REL, `# Kept.\n${yamlOf([mine, other])}`);
      const values = { files: FILES, fr };
      done(consent("approve", root, values, answered(root, questionOf(root, values))));
      const rows = await list(root);
      expect(rows.map((r: any) => [r.row.fr, r.counts, r.waiting])).toEqual([[fr ?? "", fr !== null, fr === null], ["ABC-12", false, false]]);
      expect(text(root)).toStartWith("# Kept.\n");
    }
  }, T);

  test("an approval asked without an id does not serve `approve --fr`, and the other way round", () => {
    const root = project();
    const [draft, known] = [DRAFT, { files: FILES, fr: "ABC-12" }];
    refused(root, () => consent("approve", root, known, answered(root, questionOf(root, draft))));
    refused(root, () => consent("approve", root, draft, answered(root, questionOf(root, known))));
  }, T);
});

describe("AC-STE-979.12 assign", () => {
  test("fills in the FR; then the row counts, and `design --fr` takes it", async () => {
    const root = project();
    const id = drafted(root);
    const before = text(root);
    expect(done(assign(root, id, "ABC-12"))).toBe(`assigned: ${id} to ABC-12\n`);
    expect(text(root)).toBe(before.replace('fr: ""', "fr: ABC-12"));
    expect((await list(root)).map((r: any) => [r.counts, r.reason])).toEqual([[true, null]]);
    expect(receipts(root).map((r) => r.decision)).toEqual(["approved", "assigned"]);
    expect(done(design(root, "ABC-12", [`api-rules=departs ${id}`]))).toContain(`departs ${id} (ABC-12)`);
    expect(done(consent("ask", root, DRAFT, null))).toBe(`already approved as \`${id}\` for \`ABC-12\`\n`);
  }, T);

  test("works after an approval by the answers line", async () => {
    const root = project();
    done(consent("approve", root, DRAFT, [said(root, answersBlock(LINE))]));
    const [only] = await list(root);
    done(assign(root, only.row.id, "ABC-12"));
    expect((await list(root))[0].counts).toBe(true);
  }, T);

  test("the same FR again changes nothing, another FR neither, and both are done", () => {
    const root = project();
    const id = drafted(root);
    done(assign(root, id, "ABC-12"));
    const before = [text(root), receipts(root)];
    expect(done(assign(root, id, "ABC-12"))).toBe(`already assigned: ${id} to ABC-12\n`);
    expect(done(assign(root, id, "ABC-13"))).toBe(`nothing to assign: \`${id}\` counts for \`ABC-12\`, and it covers other FRs too\n`);
    expect([text(root), receipts(root)]).toEqual(before);
  }, T);

  test("a run that stopped between the receipt and the row: the same FR finishes it, another is refused", async () => {
    const root = project();
    const id = drafted(root);
    const waiting = text(root);
    done(assign(root, id, "ABC-12"));
    put(root, FILE_REL, waiting);
    expect(refused(root, () => assign(root, id, "ABC-13"))).toContain("already used for `ABC-12`");
    done(assign(root, id, "ABC-12"));
    expect((await list(root))[0].counts).toBe(true);
  }, T);

  test("a wrong FR: delete the row, ask and approve again, assign the right one", async () => {
    const root = project();
    const id = drafted(root);
    done(assign(root, id, "ABC-12"));
    rmSync(join(root, FILE_REL));
    drafted(root);
    done(assign(root, id, "ABC-13"));
    expect((await list(root)).map((r: any) => [r.row.fr, r.counts])).toEqual([["ABC-13", true]]);
  }, T);

  test.each([
    ["another date", (t: string) => t.replace(/date: .*/, "date: 2020-01-01")],
    ["another way of approval", (t: string) => t.replace("approved: question", "approved: answers")],
  ])("a row changed after the yes is refused, before and after the FR: %s", async (_name, change) => {
    const root = project();
    const id = drafted(root);
    const waiting = text(root);
    put(root, FILE_REL, change(waiting));
    refused(root, () => assign(root, id, "ABC-12"));
    put(root, FILE_REL, waiting);
    done(assign(root, id, "ABC-12"));
    put(root, FILE_REL, change(text(root)));
    expect((await list(root))[0].counts).toBe(false);
  }, T);

  test("an FR written into the row by hand does not count, and is not assigned", async () => {
    const root = project();
    const id = drafted(root);
    put(root, FILE_REL, text(root).replace('fr: ""', "fr: ABC-12"));
    expect((await list(root))[0].counts).toBe(false);
    refused(root, () => assign(root, id, "ABC-12"));
  }, T);

  test("an assigned row counts no more when its approval is gone; at the base it counts", async () => {
    const root = project();
    const id = drafted(root);
    done(assign(root, id, "ABC-12"));
    for (const path of receiptFiles(root)) if (JSON.parse(readFileSync(path, "utf8")).decision === "approved") rmSync(path);
    expect((await list(root))[0].counts).toBe(false);
    const merged = project({ [FILE_REL]: text(root) });
    expect((await list(merged)).map((r: any) => [r.row.id, r.counts])).toEqual([[id, true]]);
  }, T);

  test("refused: no row, and no such option", () => {
    const root = project();
    expect(refused(root, () => assign(root, "dep-000000000000", "ABC-12"))).toContain(`not in ${FILE_REL}`);
    for (const args of [["--id", "x"], ["--fr", "ABC-12"], ["--id", "x", "--fr", "ABC-12", "--force", "1"], ["--id", "x", "--id", "x", "--fr", "y"]]) {
      const r = run(DEPARTURE_CLI, ["assign", ...args], root);
      expect([r.code, r.err.startsWith("usage: ")]).toEqual([2, true]);
    }
  }, T);
});

describe("AC-STE-979.12 the lookup of the FR", () => {
  const ULID = "fr_01HZ0000000000000000VDTAF4";
  const SETTINGS = 'schema_version: 1\nmin_dpt_version: 3.0.0\ntask_tracking:\n  mode: linear\n  linear:\n    team: ABC\n    project: Invented\n';
  const tracked = (id: string) => `---\ntitle: Invented\ntracker:\n  linear: ${id}\n---\n\n# Invented\n`;

  /** Each verb with `--fr <typed>`; true when it took the id. */
  const verbs = (root: string, typed: string) => ({
    ask: consent("ask", root, { files: FILES, fr: typed }, null),
    approve: consent("approve", root, { files: FILES, fr: typed }, [said(root, answersBlock(LINE))]),
    design: design(root, typed, ["api-rules=follows"]),
  });

  test.each([
    ["a short id", { "specs/frs/VDTAF4.md": frFile(ULID) }, "VDTAF4", "VDTAF4"],
    ["the whole id", { "specs/frs/VDTAF4.md": frFile(ULID) }, ULID, "VDTAF4"],
    ["a tracker id", { "specs/settings.yaml": SETTINGS, "specs/frs/ABC-77.md": tracked("ABC-77") }, "ABC-77", "ABC-77"],
  ])("%s: every command stores the name of the FR's file", async (_name, files, typed, name) => {
    const root = project(files);
    const id = drafted(root);
    done(assign(root, id, typed));
    expect((await list(root))[0].row.fr).toBe(name);
    done(design(root, typed, [`api-rules=departs ${id}`]));
    expect(JSON.parse(readFileSync(designRecordFile(root, name), "utf8")).fr).toBe(name);

    const direct = project(files);
    expect(questionOf(direct, { files: FILES, fr: typed }).question).toContain(`FR: ${name}.`);
    done(consent("approve", direct, { files: FILES, fr: typed }, [said(direct, answersBlock(LINE))]));
    expect((await list(direct))[0].row.fr).toBe(name);
  }, T);

  test("an id without a file, an archived FR, and a file whose lines name another FR are refused", () => {
    const root = project({
      "specs/frs/archive/ABC-50.md": frFile("ABC-50"),
      "specs/frs/ABC-51.md": frFile("ABC-52"),
    });
    const waiting = project();
    const id = drafted(waiting);
    for (const typed of ["ABC-49", "ABC-50", "ABC-51"]) {
      for (const [verb, r] of Object.entries(verbs(root, typed))) {
        expect([verb, typed, r.code, r.err.includes(`no FR \`${typed}\` in specs/frs`), r.err.includes("tracker id")]).toEqual([verb, typed, 1, true, true]);
      }
      refused(waiting, () => assign(waiting, id, typed));
    }
    expect(existsSync(join(root, FILE_REL))).toBe(false);
  }, T);

  test("in a tracker project an `id:` line names no FR", () => {
    const root = project({ "specs/settings.yaml": SETTINGS });
    for (const r of Object.values(verbs(root, "ABC-12"))) expect(r.code).toBe(1);
  }, T);

  test("`finish --fr` takes any spelling and an archived FR, and refuses no unknown id", () => {
    const root = project({ "specs/frs/VDTAF4.md": frFile(ULID), [APP]: V(1) });
    put(root, APP, V(2));
    done(design(root, "VDTAF4", ["api-rules=follows"]));
    recorded(root, []);
    const note = (typed: string) => ok(root, ["finish", "--fr", typed]).split("\n").filter((l) => l.startsWith("design check:"));
    expect(note(ULID)).toEqual(["design check: recorded"]);
    git(root, "add", "-A");
    put(root, "specs/frs/archive/VDTAF4.md", frFile(ULID));
    rmSync(join(root, "specs/frs/VDTAF4.md"));
    expect(note("VDTAF4")).toEqual(["design check: recorded"]);
    expect(note("ABC-49")).toEqual(["design check: not recorded in this checkout"]);
  }, T);
});

describe("AC-STE-979.10 mutations of the empty FR and of assign", () => {
  const mutated = (mark: string, change: string | null): string =>
    mutatedSrc("best_practices_departure.ts", (l) => l.trimEnd().endsWith(`// mutation: ${mark}`), change === null ? null : setTo(change));
  const taken = (root: string, src: string): boolean =>
    / counts\n/.test(done(run(join(src, "best_practices_departure.ts"), ["list", root], root)).replace(/: counts/g, " counts"));

  const cases: [string, string, string, (root: string) => void][] = [
    ["let a row with an empty `fr` count", "empty-fr", "false", (root) => void drafted(root)],
    ["accept an assigned row without an assign receipt", "assign-receipt", "approvals.map((r) => ({ digest, approval: approvalName(r), fr: row.fr }))", (root) => {
      drafted(root);
      put(root, FILE_REL, text(root).replace('fr: ""', "fr: ABC-12"));
    }],
    ["skip the comparison of an assigned row with its approval", "assign-compare", "own.length > 0", (root) => {
      done(assign(root, drafted(root), "ABC-12"));
      for (const path of receiptFiles(root)) {
        const receipt = JSON.parse(readFileSync(path, "utf8"));
        if (receipt.decision === "approved") writeFileSync(path, JSON.stringify({ ...receipt, evidence: { digest: "of another row" } }));
      }
    }],
  ];
  test.each(cases)("%s", (_name, mark, change, make) => {
    const root = project();
    make(root);
    expect(taken(root, mutated(mark, null))).toBe(false);
    expect(taken(root, mutated(mark, change))).toBe(true);
  }, T);

  test("accept a second FR for one approval", () => {
    const attempt = (change: string | null) => {
      const root = project();
      const id = drafted(root);
      const waiting = text(root);
      done(assign(root, id, "ABC-12"));
      put(root, FILE_REL, waiting);
      return assign(root, id, "ABC-13", mutated("assign-once", change)).code;
    };
    expect(attempt(null)).toBe(1);
    expect(attempt("undefined as Assignment | undefined")).toBe(0);
  }, T);
});

describe("AC-STE-977.7 what is written first", () => {
  test("`approve` writes the row and then the receipt, `assign` the receipt and then the row", () => {
    /** Runs the command with every write failing whose path holds `part`, an expression in that process. */
    const stopped = (root: string, part: string, args: string[], config = "") => {
      const spy = join(tempDir(), "spy.ts");
      writeFileSync(spy, `const fs = require("node:fs"); const real = fs.writeFileSync;\nfs.writeFileSync = (p, ...a) => { if (String(p).includes(${part})) throw new Error("stopped"); return real(p, ...a); };\n`);
      const env = { ...process.env, CLAUDE_CODE_SESSION_ID: "session-cli", CLAUDE_CONFIG_DIR: config };
      const r = Bun.spawnSync([process.execPath, "--preload", spy, DEPARTURE_CLI, ...args, "--root", root], { cwd: root, env, timeout: 60_000 });
      expect(r.exitCode).toBe(1);
    };
    const root = project();
    const config = transcriptOf(answered(root, questionOf(root, DRAFT)));
    stopped(root, `"/receipts/"`, ["approve", "--document", "api-rules", "--quote", QUOTE, "--reason", REASON, "--glob", FILES[0]!], config);
    expect(text(root)).toContain('fr: ""');
    expect(receipts(root)).toEqual([]);

    const other = project();
    const id = drafted(other);
    stopped(other, "`.lock.${process.pid}.tmp`", ["assign", "--id", id, "--fr", "ABC-12"]);
    expect(receipts(other).map((x) => x.decision)).toEqual(["approved", "assigned"]);
    expect(text(other)).toContain('fr: ""');
  }, T);
});

describe("AC-STE-979.2 names of files", () => {
  test("a comma in the project's own path does not count against a file", () => {
    const top = join(tempDir(), "a,b`c");
    for (const [rel, body] of Object.entries(BASE_FILES)) put(top, rel, body);
    const r = design(top, null, [], SRC, join(top, "src/new.ts"));
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(design(top, null, [], SRC, join(top, "src/new,er.ts")).code).toBe(1);
  }, T);
});
