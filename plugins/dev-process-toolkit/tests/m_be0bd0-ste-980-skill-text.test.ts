// STE-980: what /tdd's own text and the reference say about the two commands.
// The exact bytes are pinned in m_7bc805-ste-715-skill-freeze.test.ts, the calls
// in m_7bc805-ste-715-modelled-calls.test.ts, the fork texts in m_43bc84-ste-878.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PLUGIN } from "./_m_be0bd0_fixture";

const read = (...rel: string[]) => readFileSync(join(PLUGIN, ...rel), "utf8");
const TDD = read("skills", "tdd", "SKILL.md");
const MODULE = read("adapters", "_shared", "src", "tdd_documents.ts");

const section = (doc: string, heading: string): string => {
  const from = doc.indexOf(`\n${heading}\n`);
  const level = heading.split(" ")[0]!;
  const to = doc.indexOf(`\n${level} `, from + 1);
  return from === -1 ? "" : doc.slice(from, to === -1 ? doc.length : to);
};
const missing = (text: string, wanted: readonly string[]): string[] => wanted.filter((w) => !text.includes(w));

const START = ["Only if the receipt call also printed `best_practices: on`", "A pure format retry (\"re-emit your last message\") doesn't need it", "before the first fork is dispatched", "Put each block unchanged into every prompt of the fork it names, a retry's too", "the audit fork gets none"];
const END = [
  "`best_practices: on`", "put the lines it prints, unchanged, under the heading **Best-practices documents**", "`not verified` is never told as opened",
  "the manifest is broken, repeat that line there", "These lines halt and fail nothing", "`/implement` states in its step-14 closing summary how many forks have documents not opened",
];

const BLOCK = "§ 1 best-practices block when there is one";
/** Where a fork is dispatched or retried, the nearest rule names the block too. */
const PLACES: [string, string][] = [
  ["### 2. Stage RED — invoke `tdd-write-test` once with the batched AC list", `(the failing-test command target), and its ${BLOCK}`],
  ["### 3. Stage GREEN — invoke `tdd-implement` once per AC", `**only** that AC's text + the failing-test command target, and its ${BLOCK}`],
  ["### 4. Stage REFACTOR — invoke `tdd-refactor` exactly once at end of FR", `Also pass the refactorer its ${BLOCK}`],
  ["### Retry prompt — isolation rule (load-bearing)", `below the fork's ${BLOCK} (it is no analysis)`],
  ["## Red flags", "raw failing-test output, below the § 1 block"],
];

describe("AC-STE-980.1 and AC-STE-980.7 the text of /tdd", () => {
  test.each(PLACES)("%s names the block; without it, that is noticed", (heading, words) => {
    expect(missing(section(TDD, heading), [words])).toEqual([]);
    expect(missing(section(TDD.replace(words, "x"), heading), [words])).toEqual([words]);
  });

  test("/implement's step-14 report states the count", () => {
    const words = "the closing summary also states how many forks have documents not opened, how many prompts did not name them, and how many forks could not be verified";
    const row = (doc: string) => doc.split("\n").find((l) => l.startsWith("**The AC row of the step-14 report.**")) ?? "";
    const doc = read("docs", "implement-reference.md");
    expect([row(doc).includes(words), row(doc.replace(words, "x")).includes(words)]).toEqual([true, false]);
  });

  for (const [name, heading, wanted] of [["the start", "### 1. Resolve the FR + collect ACs", START], ["the success report", "## Success report", END]] as const) {
    test(`${name} says what to do with the lines`, () => {
      expect(missing(section(TDD, heading), wanted)).toEqual([]);
    });
    test(`NEGATIVE CONTROL: ${name} without one of the statements is noticed`, () => {
      for (const text of wanted) expect(missing(section(TDD.replaceAll(text, "x"), heading), wanted)).toEqual([text]);
    });
  }
});

describe("the reference page", () => {
  const forks = section(read("docs", "best-practices-reference.md"), "## What the /tdd forks read");
  test("names both commands, the switch line and every word of the report", () => {
    const words = ["not opened", "not verified", "read in part", "opened by shell, may be partial"];
    expect(missing(MODULE, words)).toEqual([]);
    const wanted = ['tdd_documents.ts" prompt', 'tdd_documents.ts" report', "`best_practices: on`", ...words, "It does not mean opened."];
    expect(missing(forks, wanted)).toEqual([]);
    expect(missing(forks.replaceAll("not verified", "x"), wanted)).toEqual(["not verified"]);
  });
  test("/tdd points to it", () => {
    expect(TDD).toContain("`docs/best-practices-reference.md` § What the /tdd forks read");
    expect(forks).not.toBe("");
  });
});
