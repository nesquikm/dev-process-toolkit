// STE-928 (M_29ab3f) — /setup accepts "no docs" on the first answer.
//
// Step 7d refused a project that declined both docs prompts, re-asked them, and
// on the second "no" wrote the very all-false section it had just refused. The
// refusal bought nothing but a second round trip. The three files that state
// the step now accept the first answer and record it as user-supplied.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const FILES = ["skills/setup/SKILL.md", "docs/setup-reference.md", "docs/setup-docs-mode.md"];
const read = (rel: string): string => readFileSync(join(PLUGIN_ROOT, rel), "utf-8");

describe("STE-928 declining both docs prompts", () => {
  test("no docs is accepted on the first answer", () => {
    for (const rel of FILES) {
      const body = read(rel);
      expect({ rel, refusal: body.includes("at least one docs mode must be enabled") }).toEqual({ rel, refusal: false });
      expect({ rel, reask: /re-ask(?:s|ed)? (?:only )?(?:those two|prompts 1(?:\+| and )2)/i.test(body) }).toEqual({ rel, reask: false });
      expect({ rel, retry: /declined? (?:both )?(?:again|on the re-ask)/i.test(body) }).toEqual({ rel, retry: false });
    }
  });

  test("each file states that declining both is accepted on the first answer and recorded as user-supplied", () => {
    for (const rel of FILES) {
      const flat = read(rel).replace(/\s+/g, " ");
      expect({ rel, accepted: /declin\w* both[^.]*accepted on the first answer/i.test(flat) }).toEqual({ rel, accepted: true });
      expect({ rel, userSupplied: /declin\w* both[^.]*\.[^.]*user-supplied|declin\w* both[^.]*user-supplied/i.test(flat) }).toEqual({
        rel,
        userSupplied: true,
      });
    }
  });
});
