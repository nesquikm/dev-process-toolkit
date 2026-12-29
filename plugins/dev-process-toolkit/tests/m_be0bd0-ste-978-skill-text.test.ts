// STE-978 — the /implement lens section and the reference it points to.
// The section's exact bytes are pinned in m_5f3c43-ste-738-implement-reference.test.ts.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PLUGIN } from "./_m_be0bd0_fixture";

const read = (...rel: string[]) => readFileSync(join(PLUGIN, ...rel), "utf8");

/** The text of one `## ` section, code blocks included. */
function section(doc: string, title: string): string {
  const from = doc.indexOf(`\n## ${title}\n`);
  expect(from).toBeGreaterThan(-1);
  const to = doc.indexOf("\n## ", from + 1);
  return doc.slice(from, to === -1 ? doc.length : to);
}

const missing = (text: string, wanted: readonly string[]) => wanted.filter((w) => !text.includes(w));

describe("AC-STE-978.13 the lens text", () => {
  test("the section points to § Lens, which names every command and every verdict of the module", () => {
    expect(read("skills", "implement", "SKILL.md")).toContain("`docs/best-practices-reference.md` § Lens");
    const lens = section(read("docs", "best-practices-reference.md"), "Lens");
    const verbs = ["files", "record", "verdict", "finish"].map((v) => `best_practices_lens.ts" ${v}`);
    const words = /const VERDICT_WORDS = \[(.*?)\];/.exec(read("adapters", "_shared", "src", "best_practices_lens.ts"));
    const verdicts = [...words![1]!.matchAll(/"([^"]+)"/g)].map((m) => `| \`${m[1]}\` |`);
    expect(verdicts.length).toBeGreaterThanOrEqual(5);
    expect(missing(lens, [...verbs, ...verdicts])).toEqual([]);
    // The control: a reference without one verdict is reported.
    expect(missing(lens.replaceAll("claim-false", "x"), verdicts)).toEqual(["| `claim-false` |"]);
  });

  test("the review file shown in § Lens has the shape `record` takes", () => {
    const lens = section(read("docs", "best-practices-reference.md"), "Lens");
    const review = JSON.parse(/```json\n([\s\S]*?)```/.exec(lens)![1]!);
    expect(Object.keys(review).sort()).toEqual(["documents", "findings"]);
    expect(Object.keys(review.findings[0]).sort()).toEqual(["document", "file", "line", "quote", "what"]);
  });
});
