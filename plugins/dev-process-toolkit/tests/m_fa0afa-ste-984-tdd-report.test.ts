// STE-984 AC-STE-984.6 and .7 — the report of a TDD run says `not verified` where it cannot tell:
// a Glob call that names a document, and a fork that cannot be judged although its prompt named nothing.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { API, API_DOC, cleanup, docsProject, reportLines, session, type Call, type Fork, type ParentEntry } from "./_m_be0bd0_fixture";

cleanup();
const T = 120_000;
const AC = "AC-STE-1.1";

function report(entry: (root: string) => ParentEntry): string[] {
  const root = docsProject([API]);
  return reportLines(root, session(root, [entry(root)]));
}
const fork = (over: Partial<Fork> = {}): Fork => ({ skill: "tdd-implement", files: ["src/a.ts"], ...over });
const glob = (input: Record<string, unknown>): Call => ({ name: "Glob" as Call["name"], input });

describe("AC-STE-984.6 a Glob call that names a document", () => {
  test.each<[string, (root: string) => Record<string, unknown>]>([
    ["by its path as the pattern", () => ({ pattern: API_DOC })],
    ["by a pattern that matches it", () => ({ pattern: "docs/rules/*.md" })],
    ["by the folder that holds it", (root) => ({ pattern: "*.md", path: join(root, "docs/rules") })],
    ["by a folder further up", (root) => ({ pattern: "**/*", path: join(root, "docs") })],
  ])("%s: the document is `not verified`", (_name, input) => {
    expect(report((root) => fork({ calls: [glob(input(root))] }))).toEqual([
      `implementer ${AC}: not verified: api-rules`,
      "forks with documents not opened: 0 of 1, not verified: 1",
    ]);
  }, T);

  test.each<[string, (root: string) => Record<string, unknown>]>([
    ["a pattern for sources", () => ({ pattern: "src/**/*.ts" })],
    ["a folder of sources", (root) => ({ pattern: "*.ts", path: join(root, "src") })],
    ["another folder of the documents' parent", () => ({ pattern: "docs/guides/*.md" })],
  ])("control: %s changes nothing", (_name, input) => {
    expect(report((root) => fork({ calls: [glob(input(root))] }))).toEqual([
      `implementer ${AC}: not opened: api-rules`,
      "forks with documents not opened: 1 of 1",
    ]);
  }, T);
});

describe("AC-STE-984.6 a pattern with many alternatives", () => {
  const groups = (n: number) => "{a,b}".repeat(n);

  test("one that stands for too many names is not expanded: the document is `not verified`", () => {
    const lines = report(() => fork({ calls: [glob({ pattern: `src/${groups(18)}.ts` })] }));
    expect(lines[0]).toBe(`implementer ${AC}: not verified: api-rules`);
  }, T);

  test("control: one that stands for a few names is read name by name", () => {
    expect(report(() => fork({ calls: [glob({ pattern: `src/${groups(6)}.ts` })] }))[0]).toBe(`implementer ${AC}: not opened: api-rules`);
    expect(report(() => fork({ calls: [glob({ pattern: "docs/{guides,rules}/*.md" })] }))[0]).toBe(`implementer ${AC}: not verified: api-rules`);
  }, T);
});

describe("AC-STE-984.7 a fork that cannot be judged, with a prompt that names no documents", () => {
  const bare = { bare: true, args: `${AC}: do the thing.` };
  const UNREADABLE = "its transcript is missing, unreadable or of an unknown layout";
  const lines = (reason: string) => [
    `implementer ${AC}: not verified (${reason})`,
    "forks with documents not opened: 0 of 1, not verified: 1",
  ];

  test.each(["missing", "unknown-layout"] as const)("a transcript that is %s", (child) => {
    expect(report(() => fork({ ...bare, child }))).toEqual(lines(UNREADABLE));
  }, T);

  test("a fork that returned an error", () => {
    const use = "toolu_invented_error";
    const failed = (root: string): ParentEntry => ({
      raw: [
        { type: "assistant", cwd: root, message: { role: "assistant", content: [{ type: "tool_use", id: use, name: "Skill", input: { skill: "dev-process-toolkit:tdd-implement", args: bare.args } }] } },
        { type: "user", cwd: root, message: { role: "user", content: [{ type: "tool_result", tool_use_id: use, content: "Invented failure.", is_error: true }] } },
      ],
    });
    expect(report(failed)).toEqual(lines("it returned an error"));
  }, T);

  test("a readable transcript without a result block is certain: it is reported as not named", () => {
    expect(report(() => fork({ ...bare, files: null }))).toEqual([
      `implementer ${AC}: its prompt did not name the documents`,
      "forks with documents not opened: 0 of 1, not named in the prompt: 1",
    ]);
  }, T);

  test("control: a readable fork is still reported as not named", () => {
    expect(report(() => fork(bare))).toEqual([
      `implementer ${AC}: its prompt did not name the documents`,
      "forks with documents not opened: 0 of 1, not named in the prompt: 1",
    ]);
  }, T);
});

test("AC-STE-984.9 the reference names every cause of `not verified` that overrides `did not name the documents`", () => {
  const reference = readFileSync(join(import.meta.dir, "..", "docs", "best-practices-reference.md"), "utf-8");
  const sentence = reference.split("\n").find((l) => l.startsWith("At the end of the run, `report` looks into"))!;
  expect(sentence).toMatch(/unless its transcript cannot be read, it ended in an error, or the report met an unexpected error/);
});
