// STE-980: each mutation of `tdd_documents.ts` flips the line a named test of the
// report suite expects. Every mutation has its unchanged copy as the control.

import { describe, expect, test } from "bun:test";

import {
  API, API_DOC, assign, bash, cleanup, docsProject, mutatedSrc, readDoc, reportLines, session, type Call,
} from "./_m_be0bd0_fixture.ts";

cleanup();

const AC = "implementer AC-STE-1.1";
const OPENED = `${AC}: all documents that apply were opened`;
const NOT_OPENED = `${AC}: not opened: api-rules`;

function first(mark: string, value: string | null, calls: (root: string) => Call[]): string {
  const src = mutatedSrc("tdd_documents.ts", (l) => l.trimEnd().endsWith(`// mutation: ${mark}`), value === null ? null : assign(value));
  const root = docsProject([API]);
  const transcript = session(root, [{ skill: "tdd-implement", files: ["src/a.ts"], calls: calls(root) }]);
  return reportLines(root, transcript, src)[0]!;
}

describe("AC-STE-980.6 an error while one fork is read", () => {
  test("AC-STE-980.6 stays on that fork's line", () => {
    expect(first("own-files", '(() => { throw new Error("invented"); })()', () => [])).toBe(`${AC}: not verified (unexpected error)`);
  });
});

describe("AC-STE-980.10 mutations turn a named test red", () => {
  // "a document scoped src/** counts for an implementer that wrote src/a.ts"
  test("AC-STE-980.10 scope matched on test files only", () => {
    expect(first("own-files", null, () => [])).toBe(NOT_OPENED);
    expect(first("own-files", "[]", () => [])).toBe(`${AC}: no scoped document applies`);
  });

  // "its own prompt does not hold its block"
  test("AC-STE-980.4 the fork's own prompt not looked at", () => {
    const line = (value: string | null) => {
      const src = mutatedSrc("tdd_documents.ts", (l) => l.trimEnd().endsWith("// mutation: prompt-named"), value === null ? null : assign(value));
      const root = docsProject([API]);
      return reportLines(root, session(root, [{ skill: "tdd-implement", files: ["src/a.ts"], bare: true }]), src)[0]!;
    };
    expect(line(null)).toBe(`${AC}: its prompt did not name the documents`);
    expect(line("true")).toBe(NOT_OPENED);
  });

  // "its block was changed"
  test("AC-STE-980.4 a changed block told as not named", () => {
    const line = (value: string | null) => {
      const src = mutatedSrc("tdd_documents.ts", (l) => l.trimEnd().endsWith("// mutation: prompt-changed"), value === null ? null : assign(value));
      const root = docsProject([API]);
      return reportLines(root, session(root, [{ skill: "tdd-implement", files: ["src/a.ts"], bare: true, args: `AC-STE-1.1: read ${API_DOC}.` }]), src)[0]!;
    };
    expect(line(null)).toBe(`${AC}: not verified (its prompt does not hold its block as printed)`);
    expect(line("false")).toBe(`${AC}: its prompt did not name the documents`);
  });

  // "AC-STE-980.5 a failed Read does not"
  test("AC-STE-980.10 a failed Read counted", () => {
    const failed = (root: string) => [readDoc(root, API_DOC, { error: true })];
    expect(first("call-succeeded", null, failed)).toBe(NOT_OPENED);
    expect(first("call-succeeded", "true", failed)).toBe(OPENED);
  });

  // "AC-STE-980.5 a select call does not count"
  test("AC-STE-980.10 select counted as a sign of the document", () => {
    const select = () => [bash(`bun run /invented/best_practices_manifest.ts select --specs specs --files "${API_DOC}"`)];
    expect(first("select-part", null, select)).toBe(NOT_OPENED);
    expect(first("select-part", "false", select)).toBe(`${AC}: not verified: api-rules`);
  });
});
