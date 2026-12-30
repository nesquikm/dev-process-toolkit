// STE-984 AC-STE-984.8 — a semantic retry of the implementer names the AC id, so that its line in the
// report has it. The exact bytes of the skill are pinned in m_7bc805-ste-715-skill-freeze.test.ts.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { API, cleanup, docsProject, PLUGIN, reportLines, session } from "./_m_be0bd0_fixture";

cleanup();
const read = (...rel: string[]) => readFileSync(join(PLUGIN, ...rel), "utf8");
const TDD = read("skills", "tdd", "SKILL.md");
const RETRY = TDD.slice(TDD.indexOf("\n### Retry prompt"), TDD.indexOf("\n## Success report"));

/** The template every role's retry shares, as it was before the AC id. */
const TEMPLATE = [
  "The previous attempt did not satisfy the success criterion. Below is the",
  "raw output of running the failing-test command. Re-emit your work as a",
  "single `tdd-result` fenced block at the end of your turn.",
  "",
  "<raw stdout/stderr from the test runner — no analysis>",
].join("\n");
const RULE =
  "An implementer's retry has the AC id on a line of its own, written as in its first prompt (`AC-<prefix>.<N>`): below the best-practices block, above the text of the template. A retry of any other role has no such line.";

describe("AC-STE-984.8 the retry prompt", () => {
  test("the template is the same for every role, and holds no AC id", () => {
    expect(RETRY.split("```\n")[1]).toBe(`${TEMPLATE}\n`);
  });

  test("the skill says where the AC id goes, and which retry has none", () => {
    expect(RETRY.split(RULE).length - 1).toBe(1);
  });

  test("each sentence on what a retry holds names the AC id, and still forbids analysis", () => {
    expect(RETRY).toContain("(it is no analysis), and for the implementer the AC id — no orchestrator-side analysis");
    expect(TDD).toContain("injects only raw failing-test output, below the § 1 block, and the AC id for the implementer.");
    expect(read("docs", "patterns.md")).toContain("**injects only raw failing-test output**, and the AC id for the implementer — no orchestrator-side analysis.");
  });

  const root = () => docsProject([API]);
  const output = "(fail) AC-STE-1.2 another criterion's test";
  const text = TEMPLATE.replace(/<raw[^>]*>/, output);

  test("a retry built that way has its AC id in the report", () => {
    const at = root();
    expect(reportLines(at, session(at, [{ skill: "tdd-implement", files: ["src/a.ts"], args: `AC-STE-1.1\n\n${text}` }]))[0]).toStartWith("implementer AC-STE-1.1: ");
  }, 120_000);

  test("control: without the line, the report takes an id from the output", () => {
    const at = root();
    expect(reportLines(at, session(at, [{ skill: "tdd-implement", files: ["src/a.ts"], args: text }]))[0]).toStartWith("implementer AC-STE-1.2: ");
  }, 120_000);
});
