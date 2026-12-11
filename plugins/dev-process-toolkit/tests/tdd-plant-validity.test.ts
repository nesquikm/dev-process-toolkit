// STE-919: defect-check plant validity. Covers AC-STE-919.1 (the fork prompts' plant rules).

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// STE-919: a defect-check plant must change the behaviour the AC describes,
// a timeout is not RED at the assertion, a guard can mask the planted line,
// and test-only product code is named. The test writer checks identity-based
// equality before trusting its RED. The rules live in prose the forks follow,
// so each one is pinned in every file that owns it.

const PLUGIN = join(import.meta.dir, "..");
const read = (rel: string) => readFileSync(join(PLUGIN, rel), "utf8");

const IMPLEMENTER_FILES = ["agents/tdd-implementer.md", "skills/tdd-implement/SKILL.md"] as const;
const TEST_WRITER_FILES = ["agents/tdd-test-writer.md", "skills/tdd-write-test/SKILL.md"] as const;

const MASKED_OUTCOME = "defect check: masked by guard — <guard>; guard and line planted together → <result>";

for (const file of IMPLEMENTER_FILES) {
  describe(`${file} — plant validity in the defect check`, () => {
    test("rejects a plant that only renames an identifier, key or name", () => {
      expect(read(file)).toMatch(/only an identifier, key or name/i);
    });

    test("says a RED caused by a timeout is not RED at the assertion", () => {
      expect(read(file)).toMatch(
        /timeout[^.\n]*not (?:\*\*)?RED at the assertion|not (?:\*\*)?RED at the assertion[^.\n]*timeout/i,
      );
    });

    test("carries the masked-by-guard outcome verbatim", () => {
      expect(read(file)).toContain(MASKED_OUTCOME);
    });

    test("prefers test-side seams to product-code accommodations", () => {
      expect(read(file)).toMatch(/test-side seams?/i);
    });

    test("names each test-only product line in notes as `test-only: `", () => {
      expect(read(file)).toContain("test-only: <file>:<line> — <why>");
    });
  });
}

for (const file of TEST_WRITER_FILES) {
  describe(`${file} — identity equality check`, () => {
    test("checks each expected value against a value-equal copy of itself", () => {
      expect(read(file)).toMatch(/value-equal copy/i);
    });

    test("names identity as the equality that can make a comparison never pass", () => {
      expect(read(file)).toMatch(/\bidentity\b/i);
    });
  });
}
