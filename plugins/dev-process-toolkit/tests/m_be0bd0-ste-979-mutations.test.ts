// AC-STE-979.10 — each mutation makes `design` accept what it must refuse; the
// unchanged copy (the control) refuses it.

import { describe, expect, test } from "bun:test";
import {
  BASE_FILES, DESIGN_BASE, FILE_REL,
  assign, cleanup, design, mutatedSrc, put, repo, row, yamlOf,
} from "./_m_be0bd0_fixture";

cleanup();
const T = 120_000;

const FILE = "best_practices_departure.ts";
const marked = (mark: string) => (l: string) => l.trimEnd().endsWith(`// mutation: ${mark}`);

describe("AC-STE-979.10 mutations", () => {
  test("accept a missing result", () => {
    const attempt = (src: string) => design(repo({ files: DESIGN_BASE }), "ABC-12", ["api-rules=follows"], src);
    const control = attempt(mutatedSrc(FILE, marked("design-missing"), null));
    expect(control.code).toBe(1);
    expect(control.err).toContain("Refusing:");
    const mutant = attempt(mutatedSrc(FILE, marked("design-missing"), assign("[]")));
    expect({ code: mutant.code, err: mutant.err }).toEqual({ code: 0, err: "" });
  }, T);

  test("accept `departs` with a row that does not count", async () => {
    const uncounted = await row({ files: ["src/**"] });
    const attempt = (src: string) => {
      const root = repo({ files: BASE_FILES });
      put(root, FILE_REL, yamlOf([uncounted]));
      return design(root, "ABC-12", [`api-rules=departs ${uncounted.id}`], src);
    };
    const control = attempt(mutatedSrc(FILE, marked("design-counts"), null));
    expect(control.code).toBe(1);
    expect(control.err).toContain("Refusing:");
    const mutant = attempt(mutatedSrc(FILE, marked("design-counts"), assign("true")));
    expect({ code: mutant.code, err: mutant.err }).toEqual({ code: 0, err: "" });
  }, T);

  test("accept `departs` with a row whose globs match none of the files", async () => {
    const elsewhere = await row({ files: ["src/legacy/**"] });
    const attempt = (src: string) =>
      design(repo({ files: { ...BASE_FILES, [FILE_REL]: yamlOf([elsewhere]) } }), "ABC-12", [`api-rules=departs ${elsewhere.id}`], src);
    const control = attempt(mutatedSrc(FILE, marked("design-globs"), null));
    expect(control.code).toBe(1);
    expect(control.err).toContain("src/legacy/**");
    const mutant = attempt(mutatedSrc(FILE, marked("design-globs"), assign("[]")));
    expect({ code: mutant.code, err: mutant.err }).toEqual({ code: 0, err: "" });
  }, T);
});
