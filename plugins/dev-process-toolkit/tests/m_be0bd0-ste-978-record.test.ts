// STE-978 — `record`, `verdict` and `finish`.

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  APP, DOC_REL, DOCUMENT, FILE_REL, MANIFEST, MANIFEST_REL, OTHER_QUOTE, QUOTE, V,
  cleanup, finding, lens, lensRepo, loadLens, newDocRepo, ok, put, record, recorded, row, yamlOf,
} from "./_m_be0bd0_fixture";

cleanup();
const T = 60_000;
const read = { "api-rules": "read" };
const counts = (o: number, f = 0, d = 0, r = 0, c = 0) => `open: ${o}, fixed: ${f}, departure: ${d}, rule-exception: ${r}, claim-false: ${c}, confirmed: 0`;

describe("AC-STE-978.2 record", () => {
  test("stores a finding and prints it", () => {
    const root = lensRepo();
    const r = record(root, { documents: read, findings: [finding()] });
    expect(r.out).toMatch(/^f-[0-9a-f]{12} open api-rules src\/a\.ts:1$/m);
  }, T);

  test("a missing document entry is refused by name", () => {
    const r = record(lensRepo(), { documents: {}, findings: [] });
    expect(r.code).toBe(1);
    expect(r.err).toContain("api-rules");
  }, T);

  const BAD: [string, unknown][] = [
    ["an unknown document", { documents: { ...read, ghost: "read" }, findings: [] }],
    ["a quote that is part of a sentence", { documents: read, findings: [finding({ quote: "handler returns a typed" })] }],
    ["a file that did not change", { documents: read, findings: [finding({ file: DOC_REL })] }],
    ["a blank what", { documents: read, findings: [finding({ what: "  " })] }],
    ["line 0", { documents: read, findings: [finding({ line: 0 })] }],
    ["a fractional line", { documents: read, findings: [finding({ line: 1.5 })] }],
    ["another shape", { documents: read }],
  ];
  test.each(BAD)("%s is refused and nothing is stored", (_name, input) => {
    const root = lensRepo();
    // A good finding beside the bad one must not be stored either.
    expect(record(root, input).code).toBe(1);
    expect(ok(root, ["files"])).not.toMatch(/f-[0-9a-f]{12}/);
    expect(recorded(root)).toHaveLength(1);
  }, T);
});

describe("AC-STE-978.2 the record file", () => {
  test("the same finding twice in one review is refused; told apart, both are stored", () => {
    const root = lensRepo();
    const twice = record(root, { documents: read, findings: [finding(), finding({ line: 9 })] });
    expect(twice.code).toBe(1);
    for (const part of ["finding 1", "finding 2", "drop the copy", "`what`"]) expect(twice.err).toContain(part);
    expect(recorded(root, [finding(), finding({ line: 9, what: "the second handler too" })])).toHaveLength(2);
  }, T);

  test("the same review recorded again in a later round is no duplicate", () => {
    const root = lensRepo();
    const [id] = recorded(root);
    expect(recorded(root)).toEqual([id!]);
    expect(ok(root, ["finish"])).toContain(counts(1));
  }, T);

  test("a project that does not ignore .dpt/ does not see the record as a changed file", async () => {
    const root = lensRepo({ files: { ".gitignore": "*.log\n" } });
    recorded(root, []);
    ok(root, ["finish"]);
    expect(ok(root, ["files"])).not.toContain("changed: .dpt/ledger/");
    expect((await loadLens()).lensNotes(root)).toEqual([]);
  }, T);

  test.each(["null", "{}", '{"running": {}, "finished": null}', "{"])("a record file holding %p is refused, not overwritten", async (text) => {
    const root = lensRepo();
    recorded(root);
    const dir = join(root, ".dpt/ledger/best-practices-lens");
    const file = join(dir, readdirSync(dir).find((n) => n.endsWith(".json"))!);
    writeFileSync(file, text);
    const r = record(root, { documents: read, findings: [] });
    expect(r.code).toBe(1);
    expect(r.err).toContain("findings are lost");
    expect(readFileSync(file, "utf8")).toBe(text);
    expect((await loadLens()).lensReasons(root)).toHaveLength(1);
  }, T);
});

describe("AC-STE-978.3 findings nobody files", () => {
  test("not read is open until a later record reads it", () => {
    const root = lensRepo();
    recorded(root, [], "not read");
    expect(ok(root, ["finish"])).toMatch(/^not-read:api-rules open /m);
    recorded(root, []);
    expect(ok(root, ["finish"])).toContain(counts(0));
  }, T);

  test("a refused document is open until select accepts it", () => {
    const root = lensRepo({ files: { [MANIFEST_REL]: `${MANIFEST}    max_bytes: 1000\n` } });
    put(root, DOC_REL, DOCUMENT + "x".repeat(2000));
    expect(record(root, { documents: {}, findings: [] }).code).toBe(0);
    expect(ok(root, ["finish"])).toMatch(/^refused:api-rules open /m);
    put(root, DOC_REL, DOCUMENT);
    recorded(root, []);
    expect(ok(root, ["finish"])).toContain(counts(0));
  }, T);

  test("read, then edited: finish shows it open", () => {
    const root = newDocRepo();
    recorded(root, []);
    put(root, DOC_REL, `${DOCUMENT}One more line of the rules.\n`);
    expect(ok(root, ["finish"])).toMatch(/^not-read:api-rules open /m);
  }, T);

  test("edited after finish: only the note", async () => {
    const root = newDocRepo();
    recorded(root, []);
    expect(ok(root, ["finish"])).toContain(counts(0));
    put(root, DOC_REL, `${DOCUMENT}One more line of the rules.\n`);
    const m = await loadLens();
    expect(m.lensReasons(root)).toEqual([]);
    expect(m.lensNotes(root)).toContain("1 files changed after the lens");
  }, T);
});

async function departureRepo(approved = "question") {
  const rows = [await row({ files: ["src/**"], approved }), await row({ files: ["lib/**"] }), await row({ quote: OTHER_QUOTE, files: ["src/**"] })];
  const root = lensRepo({ files: { [FILE_REL]: yamlOf(rows) } });
  const [id] = recorded(root);
  return { root, id: id!, rows };
}

describe("AC-STE-978.4 and .5 the closed set of verdicts", () => {
  test.each([
    ["approved by the operator's answer to a question", "question"],
    ["approved by the answers line, not shown to the operator", "answers"],
  ])("departure is shown as %s", async (shown, approved) => {
    const { root, id, rows } = await departureRepo(approved);
    ok(root, ["verdict", id, "departure", rows[0].id]);
    const out = ok(root, ["finish"]);
    expect(out).toContain(counts(0, 0, 1));
    expect(out).toContain(`${id} departure api-rules ${APP}:1 — returns a bare string — ${shown}`);
  }, T);

  test.each([
    ["rule-exception", OTHER_QUOTE, counts(0, 0, 0, 1)],
    ["claim-false", "The function returns a Result object.", counts(0, 0, 0, 0, 1)],
  ])("%s is stored and listed with its text", (word, text, line) => {
    const root = lensRepo();
    const [id] = recorded(root);
    ok(root, ["verdict", id!, word, text]);
    const out = ok(root, ["finish"]);
    expect(out).toContain(line);
    expect(out).toContain(`${id} ${word} api-rules ${APP}:1 — returns a bare string — ${text}`);
  }, T);

  const SPEC_SENTENCE = "The design chooses a plain string here.";
  const REFUSED: [string, string[]][] = [
    ["not-a-violation", ["not-a-violation", "The spec chose it."]],
    ["a quote from the spec only", ["rule-exception", SPEC_SENTENCE]],
    ["the rule's own quote", ["rule-exception", QUOTE]],
    ["a missing text", ["claim-false"]],
    ["a blank text", ["claim-false", " "]],
    ["an unknown departure", ["departure", "dep-000000000000"]],
  ];
  test.each(REFUSED)("%s is refused and the old verdict stays", (_name, args) => {
    const root = lensRepo({ files: { "specs/technical-spec.md": `# Design\n\n${SPEC_SENTENCE}\n` } });
    const [id] = recorded(root);
    ok(root, ["verdict", id!, "claim-false", "It returns a Result."]);
    expect(lens(root, ["verdict", id!, ...args]).code).toBe(1);
    expect(ok(root, ["finish"])).toContain(counts(0, 0, 0, 0, 1));
    ok(root, ["verdict", id!, "open"]);
    expect(ok(root, ["finish"])).toContain(counts(1));
  }, T);

  test("a departure whose globs or quote do not fit is refused", async () => {
    const { root, id, rows } = await departureRepo();
    for (const other of [rows[1], rows[2]]) expect(lens(root, ["verdict", id, "departure", other.id]).code).toBe(1);
    const fitting = lens(root, ["verdict", id, "departure", rows[0].id]);
    expect({ code: fitting.code, err: fitting.err }).toEqual({ code: 0, err: "" });
  }, T);

  test("an unknown finding and a document finding take no verdict", () => {
    const root = lensRepo();
    recorded(root, [], "not read");
    for (const id of ["f-000000000000", "not-read:api-rules"]) expect(lens(root, ["verdict", id, "claim-false", "No."]).code).toBe(1);
    expect(ok(root, ["finish"])).toContain(counts(1));
  }, T);

  test("fixed needs other bytes, at verdict and again at finish", async () => {
    const root = lensRepo();
    const [id] = recorded(root);
    expect(lens(root, ["verdict", id!, "fixed"]).code).toBe(1);
    put(root, APP, V(3));
    ok(root, ["verdict", id!, "fixed"]);
    expect(ok(root, ["finish"])).toContain(counts(0, 1));
    const m = await loadLens();
    expect(m.lensReasons(root)).toEqual([]);
    put(root, APP, V(2));
    expect(m.lensReasons(root)).toEqual([`lens: open finding ${id} api-rules ${APP}:1 — returns a bare string`]);
    expect(ok(root, ["finish"])).toContain(counts(1));
  }, T);
});

describe("AC-STE-978.6 a recorded finding stays", () => {
  test("a second record without it leaves it open", () => {
    const root = lensRepo();
    const [id] = recorded(root);
    recorded(root, []);
    expect(ok(root, ["finish"])).toContain(`${id} open api-rules ${APP}:1`);
  }, T);

  test("left out it keeps its verdict; filed again, also on another line, it is open again", () => {
    const root = lensRepo();
    const [id] = recorded(root);
    ok(root, ["verdict", id!, "claim-false", "It returns a Result."]);
    recorded(root, []);
    expect(ok(root, ["finish"])).toContain(counts(0, 0, 0, 0, 1));
    expect(recorded(root, [finding({ line: 7 })])).toEqual([id!]);
    expect(ok(root, ["finish"])).toContain(counts(1));
  }, T);
});

describe("AC-STE-978.10 finish", () => {
  test("prints the token, the base and the counts; with nothing to apply it needs no record", () => {
    const root = lensRepo();
    put(root, APP, V(1));
    put(root, "readme.txt", "hello\n");
    const out = ok(root, ["finish"]);
    expect(out).toContain("best_practices_lens_applied");
    expect(out).toMatch(/^base: [0-9a-f]{40} \(origin\/main\)$/m);
    expect(out).toContain(counts(0));
  }, T);

  test("refuses when a document applies now that record did not cover", () => {
    const root = lensRepo();
    expect(lens(root, ["finish"]).code).toBe(1);
    recorded(root, []);
    expect(lens(root, ["finish"]).code).toBe(0);
  }, T);

  test("files changed or dropped after finish are a note, never a reason", async () => {
    const root = lensRepo();
    recorded(root, []);
    ok(root, ["finish"]);
    const m = await loadLens();
    expect(m.lensNotes(root)).toEqual([]);
    put(root, APP, V(9));
    put(root, "src/later.ts", V(1));
    expect(m.lensNotes(root)).toEqual(["2 files changed after the lens"]);
    expect(m.lensReasons(root)).toEqual([]);
    rmSync(join(root, "src/later.ts"));
    expect(m.lensNotes(root)).toEqual(["1 files changed after the lens"]);
  }, T);
});
