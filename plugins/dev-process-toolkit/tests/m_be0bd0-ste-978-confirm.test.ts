// STE-978: a document that this work weakened closes only by the operator's own yes to exactly that change.

import { describe, expect, test } from "bun:test";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  answered, answersBlock, APP, assign, cleanup, commit, DOC_REL, DOCUMENT, git, implementReport, lens, lensOnly, lensRepo, MANIFEST, MANIFEST_REL,
  mutatedSrc, ok, put, QUOTE, recorded, repo, said, SRC, V,
} from "./_m_be0bd0_fixture";

cleanup();
const T = 60_000;
const EDITED = DOCUMENT.replace(QUOTE, "Every handler may return anything.");
const LINE = "best_practices_change.api-rules: approve";
const BY_QUESTION = "approved by the operator's answer to a question";

function weakened(text: string | null = EDITED): string {
  const root = lensRepo();
  text === null ? rmSync(join(root, DOC_REL)) : put(root, DOC_REL, text);
  return root;
}
const questionOf = (root: string, name = "api-rules"): any => JSON.parse(ok(root, ["ask", name])).questions[0];
const confirm = (root: string, records: unknown[], src: string = SRC) => lens(root, ["confirm", "api-rules"], src, records);
function confirmed(root: string, records?: unknown[]): string {
  const r = confirm(root, records ?? answered(root, questionOf(root)));
  expect({ code: r.code, err: r.err }).toEqual({ code: 0, err: "" });
  return r.out;
}
const lineOf = (out: string): string | undefined => out.split("\n").find((l) => l.startsWith("changed:api-rules"));
const reasons = (root: string) => lensOnly(implementReport(root, { projectRoot: root, sections: {} }).reasons);

describe("AC-STE-978.8 the operator confirms a changed document", () => {
  test("ask prints one question about the document and what happened to it", () => {
    const root = weakened();
    const q = questionOf(root);
    expect(q.question).toMatch(/Change: chg-[0-9a-f]{12}\.$/);
    for (const part of ['"api-rules"', DOC_REL, "its text was edited (1 lines gone or changed, 1 lines new)"]) expect(q.question).toContain(part);
    const id = /chg-[0-9a-f]{12}/.exec(q.question)![0];
    expect([q.multiSelect, q.options.map((o: any) => o.label)]).toEqual([false, [`Confirm ${id}`, "Restore the document"]]);
    expect(existsSync(join(root, ".dpt"))).toBe(false);
  }, T);

  test.each([
    ["deleted", { [DOC_REL]: null }, "is missing or cannot be read"],
    ["unregistered", { [MANIFEST_REL]: "best_practices: []\n" }, "it is no longer registered"],
    ["out of scope", { [MANIFEST_REL]: MANIFEST.replace("src/**", "lib/**") }, 'its scope was "src/**" and is now "lib/**"'],
    ["another file", { [MANIFEST_REL]: MANIFEST.replace(DOC_REL, "docs/other.md"), "docs/other.md": "# Other\n" }, 'its entry names another file, "docs/other.md"'],
  ] as [string, Record<string, string | null>, string][])("a document that is %s can be confirmed", (_name, edits, says) => {
    const root = lensRepo();
    for (const [rel, text] of Object.entries(edits)) text === null ? rmSync(join(root, rel)) : put(root, rel, text);
    expect(questionOf(root).question).toContain(says);
    confirmed(root);
    expect(lineOf(ok(root, ["files"]))).toContain(`changed:api-rules confirmed api-rules ${DOC_REL} — `);
  }, T);

  test("the yes closes the finding in files, finish and the report", () => {
    const root = weakened();
    recorded(root, []);
    expect(ok(root, ["finish"])).toContain("open: 1, ");
    expect(reasons(root)).toEqual([expect.stringContaining("open finding changed:api-rules")]);
    expect(confirmed(root)).toMatch(/^confirmed: chg-[0-9a-f]{12} \(question\)\n$/);
    // The finished copy is judged by what holds now, so the reason is gone at once.
    expect(reasons(root)).toEqual([]);
    const out = ok(root, ["finish"]);
    expect(out).toContain("open: 0, fixed: 0, departure: 0, rule-exception: 0, claim-false: 0, confirmed: 1");
    expect(lineOf(out)).toEndWith(`— ${BY_QUESTION}`);
    expect(reasons(root)).toEqual([]);
    expect(ok(root, ["ask", "api-rules"])).toMatch(/^already confirmed as `chg-[0-9a-f]{12}`\n$/);
  }, T);

  test("the answer holds for that exact content only", () => {
    const root = weakened();
    confirmed(root);
    put(root, DOC_REL, EDITED.replaceAll("\n", "\r\n"));
    expect(lineOf(ok(root, ["files"]))).toContain("confirmed");
    const old = answered(root, questionOf(weakened()));
    put(root, DOC_REL, `${EDITED}\nOne more rule for everyone.\n`);
    expect(lineOf(ok(root, ["files"]))).toContain(" open ");
    expect(confirm(root, old).code).toBe(1);
    put(root, DOC_REL, EDITED);
    expect(lineOf(ok(root, ["files"]))).toContain("confirmed");
  }, T);

  test("a rule the base got later is asked about again", () => {
    const root = weakened();
    confirmed(root);
    commit(root);
    git(root, "checkout", "-q", "-b", "work");
    git(root, "checkout", "-q", "-B", "trunk", "origin/main");
    commit(root, { [DOC_REL]: `${DOCUMENT}\nEvery table has an owner column.\n` });
    git(root, "push", "-q", "origin", "trunk:main");
    git(root, "checkout", "-q", "work");
    git(root, "fetch", "-q", "origin");
    git(root, "merge", "-q", "-s", "ours", "-m", "merge", "origin/main");
    expect(lineOf(ok(root, ["files"]))).toContain(" open ");
  }, T);

  const narrowed = (scope: string): string => MANIFEST.replace("src/**", scope);
  /** The questions in different states of one project, its other changed files included. */
  function questions(src: string = SRC): string[] {
    const root = weakened();
    const ask = () => JSON.parse(ok(root, ["ask", "api-rules"], src)).questions[0].question as string;
    const seen = [ask()];
    put(root, MANIFEST_REL, narrowed("src/deep/**"));
    seen.push(ask());
    put(root, "src/deep/a.ts", "export const a = 1;\n");
    seen.push(ask());
    put(root, DOC_REL, `${EDITED}\nOne more rule for everyone.\n`);
    seen.push(ask());
    return seen;
  }
  /** True when one id stands in two different questions. */
  const ambiguous = (seen: string[]): boolean => new Set(seen).size !== new Set(seen.map((q) => /chg-[0-9a-f]{12}/.exec(q)![0])).size;

  test("the question names both scopes whatever files changed, and one id has one text", () => {
    const seen = questions();
    for (const q of seen.slice(1)) expect(q).toContain('its scope was "src/**" and is now "src/deep/**"');
    expect(seen[2]).toBe(seen[1]!);
    expect([new Set(seen).size, ambiguous(seen)]).toEqual([3, false]);
    const root = weakened();
    put(root, MANIFEST_REL, MANIFEST.replace(/ *scope: .*\n/, ""));
    expect(questionOf(root).question).toContain('its scope was "src/**" and is now every file');
  }, T);

  test("lines that only moved, or repeated lines that went", () => {
    const lines = DOCUMENT.split("\n");
    for (const text of [[...lines].reverse().join("\n"), DOCUMENT.replace("\n\n", "\n")]) {
      expect(questionOf(weakened(text)).question).toContain("its lines were reordered or repeated lines removed");
    }
  }, T);

  test("a receipt that cannot be written confirms nothing", () => {
    const root = weakened();
    const records = answered(root, questionOf(root));
    put(root, ".dpt/ledger/receipts", "in the way\n");
    const r = confirm(root, records);
    expect([r.code, r.err]).toEqual([1, expect.stringContaining("Refusing: the receipt cannot be written, so nothing is confirmed")]);
    expect(lineOf(ok(root, ["files"]))).toContain(" open ");
  }, T);

  test.each([
    ["leave the scopes out of the question", "both-scopes", "false", (seen: string[]) => !seen[1]!.includes("its scope was")],
    ["give two contents one id", "one-text", "name", ambiguous],
  ] as const)("AC-STE-978.15 mutation: %s", (_name, mark, change, wrong) => {
    const src = (to: string | null) => mutatedSrc("best_practices_lens.ts", (l) => l.trimEnd().endsWith(`// mutation: ${mark}`), to === null ? null : assign(to));
    expect(wrong(questions(src(null)))).toBe(false);
    expect(wrong(questions(src(change)))).toBe(true);
  }, T);

  test("one question per document", () => {
    const two = `${MANIFEST}  - name: extra\n    path: docs/extra.md\n`;
    const root = repo({ files: { ".gitignore": ".dpt/\n", [APP]: V(1), [DOC_REL]: DOCUMENT, [MANIFEST_REL]: two, "docs/extra.md": "# Extra\n\nKeep every library small.\n" } });
    put(root, APP, V(2));
    put(root, DOC_REL, EDITED);
    put(root, "docs/extra.md", "# Extra\n");
    confirmed(root);
    const out = ok(root, ["files"]);
    expect(lineOf(out)).toContain("confirmed");
    expect(out).toContain("changed:extra open extra");
  }, T);

  test("the answers line confirms, and every output says so", () => {
    const root = weakened();
    expect(confirmed(root, [said(root, answersBlock(LINE))])).toEndWith("(answers)\n");
    expect(lineOf(ok(root, ["files"]))).toEndWith("— approved by the answers line, not shown to the operator");
  }, T);

  test("anything but the operator's yes to this question confirms nothing", () => {
    const root = weakened();
    const q = questionOf(root);
    const cases: [string, unknown[]][] = [
      ["nothing", []],
      ["a no", answered(root, q, { answer: "Restore the document" })],
      ["yes, then no", [...answered(root, q), ...answered(root, q, { answer: "Restore the document" })]],
      ["a question with other options", answered(root, { ...q, options: [...q.options].reverse() }, { answer: q.options[0].label })],
      ["an answer no person gave", answered(root, q, { permission: { decision: "accept", source: "hook" } })],
      ["the line in a record of the harness", [said(root, answersBlock(LINE), { isMeta: true })]],
      ["the departure line", [said(root, answersBlock("best_practices_departure.api-rules: approve"))]],
      ["the line for another document", [said(root, answersBlock("best_practices_change.api: approve"))]],
      ["a line, then another message", [said(root, answersBlock(LINE)), said(root, "Go on.")]],
    ];
    for (const [name, records] of cases) {
      const r = confirm(root, records);
      expect([name, r.code, r.err]).toEqual([name, 1, expect.stringContaining("`ask api-rules`")]);
    }
    expect(lineOf(ok(root, ["files"]))).toContain(" open ");
    expect(existsSync(join(root, ".dpt"))).toBe(false);
  }, T);

  test("a document without that finding is refused, and `confirmed` is no verdict", () => {
    const root = lensRepo();
    for (const verb of ["ask", "confirm"]) expect(lens(root, [verb, "api-rules"]).err).toContain("has no `changed:` finding");
    const [id] = recorded(root);
    expect(lens(root, ["verdict", id!, "confirmed"]).code).toBe(1);
    const none = repo({ files: { "a.txt": "a\n" } });
    expect(ok(none, ["ask", "api-rules"])).toBe("no-manifest: specs/best-practices.yaml has no entries\n");
  }, T);

  test("AC-STE-978.15 mutation: take a confirmation for other content", () => {
    const src = (change: string | null) => mutatedSrc("best_practices_lens.ts", (l) => l.trimEnd().endsWith("// mutation: confirmed-content"), change === null ? null : assign(change));
    const root = weakened();
    confirmed(root);
    put(root, DOC_REL, `${EDITED}\nOne more rule for everyone.\n`);
    expect(lineOf(ok(root, ["files"], src(null)))).toContain(" open ");
    expect(lineOf(ok(root, ["files"], src("confirmations.size > 0")))).toContain("confirmed");
  }, T);
});
