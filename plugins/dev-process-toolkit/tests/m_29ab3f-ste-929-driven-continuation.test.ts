// STE-929 (M_29ab3f) — a driven stage report names the next step, and the
// driven marker is inherited by every skill a driven session invokes.
//
// Field shape: a worker driven through a chain stopped after a stage's closing
// summary. With the status block stripped, the report ended on a summary that
// read like a finished turn. A driven report now ends with one line,
// `Continuing with <next>.`, and the step starts in the same turn.

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import * as itb from "../adapters/_shared/src/inline_terminal_block";
import { DRIVEN_MARKER } from "../adapters/_shared/src/driven_run_signal";
import { DELIVER_STAGE_FENCE_BANNER } from "../adapters/_shared/src/deliver_stage_capture";
import { STAGE_BLOCK_FENCE_BANNER } from "../adapters/_shared/src/stage_status_block";
import { STE_929_CLAUSE_HEAD, STE_929_SENTENCE, undoSte929 } from "./_m_29ab3f_ste929_clause";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const mod = itb as unknown as {
  DRIVEN_CONTINUATION?: string;
  DRIVEN_SUPPRESSION_CLAUSE: string;
  stageReportFor: (report: string, body: string, next?: string) => string;
};

// The shipped stage report fixture, on the adopting stages' own fence (as the STE-550 suite builds it).
const REPORT = readFileSync(join(import.meta.dir, "fixtures", "deliver-stage-capture", "worker-stage-report.txt"), "utf-8")
  .replace(/\n+$/, "")
  .replace(DELIVER_STAGE_FENCE_BANNER, STAGE_BLOCK_FENCE_BANNER);
const DRIVEN_BODY = `M7\n${DRIVEN_MARKER}\n`;

describe("STE-929 the driven continuation line", () => {
  test("a driven report ends with the continuation line", () => {
    expect(mod.DRIVEN_CONTINUATION).toBe("Continuing with ");
    const out = mod.stageReportFor(REPORT, DRIVEN_BODY, "/ship-milestone M7");
    expect(out.endsWith("\nContinuing with /ship-milestone M7.")).toBe(true);
    expect(out).not.toContain(STAGE_BLOCK_FENCE_BANNER);
    expect(REPORT).toContain(STAGE_BLOCK_FENCE_BANNER);
  });

  test("without the marker, the report comes back byte for byte, next or not", () => {
    expect(mod.stageReportFor(REPORT, "M7", "/ship-milestone M7")).toBe(REPORT);
    expect(mod.stageReportFor(REPORT, "M7")).toBe(REPORT);
  });

  test("a driven report with no next step keeps the earlier shape", () => {
    expect(mod.stageReportFor(REPORT, DRIVEN_BODY)).not.toContain("Continuing with");
  });

  test("the clause says the report ends with that line and the step starts in the same turn", () => {
    const c = mod.DRIVEN_SUPPRESSION_CLAUSE;
    expect(c).toContain("Continuing with <next step>.");
    expect(c).toMatch(/same turn/);
    expect(c).not.toContain("\n");
  });

  test("review of #182: the continuation sentence is scoped to the marker, so a standalone close has no continuation line", () => {
    // Every sentence of the clause that names the continuation line carries the marker condition.
    const sentences = mod.DRIVEN_SUPPRESSION_CLAUSE.split(/(?<=\.)\s+(?=[A-Z])/);
    const naming = sentences.filter((x) => x.includes("Continuing with"));
    expect(naming.length).toBeGreaterThan(0);
    for (const x of naming) expect(x).toMatch(/^Under that marker, /);
    // And the renderer agrees: a standalone close, next step or not, ends with no continuation line.
    const standalone = mod.stageReportFor(REPORT, "/dev-process-toolkit:spec-write STE-1", "/implement STE-1");
    expect(standalone).toBe(REPORT);
    expect(standalone).not.toContain(mod.DRIVEN_CONTINUATION);
  });

  test("every skill that carried the clause carries the updated one", () => {
    const skillsDir = join(PLUGIN_ROOT, "skills");
    const adopters = readdirSync(skillsDir).filter((d) => {
      try {
        return readFileSync(join(skillsDir, d, "SKILL.md"), "utf-8").includes("Skip this block when the invocation body carries the driven-run marker");
      } catch {
        return false;
      }
    });
    expect(adopters.length).toBeGreaterThan(0);
    for (const d of adopters) {
      const text = readFileSync(join(skillsDir, d, "SKILL.md"), "utf-8");
      expect({ d, has: text.includes(mod.DRIVEN_SUPPRESSION_CLAUSE) }).toEqual({ d, has: true });
      // review of #182: red on trunk — the adopter carries the marker-scoped continuation sentence itself.
      expect({ d, scoped: text.includes(STE_929_CLAUSE_HEAD + STE_929_SENTENCE) }).toEqual({ d, scoped: true });
    }
  });

  test("the marker-inheritance rule is stated in the stage-status doc and /deliver", () => {
    for (const rel of ["docs/stage-status-block.md", "skills/deliver/SKILL.md"]) {
      const flat = readFileSync(join(PLUGIN_ROOT, rel), "utf-8").replace(/\s+/g, " ");
      // review of #182 (st-68 decision): inherited only by the chain's stages and their documented nested calls.
      expect({ rel, rule: /in the arguments of each stage (?:its|the) (?:kickoff )?chain names, and of the nested toolkit calls those stages document/.test(flat) }).toEqual({ rel, rule: true });
      expect({ rel, why: /reads only its own invocation/.test(flat) }).toEqual({ rel, why: true });
      expect({ rel, outside: /outside the chain[^.]*`\/upgrade`[^.]*`\/retro`[^.]*runs? without it/.test(flat) }).toEqual({ rel, outside: true });
      expect({ rel, wide: /every toolkit skill it invokes/.test(flat) }).toEqual({ rel, wide: false });
    }
  });
});

describe("STE-929 freeze admission (AC-STE-929.3)", () => {
  test("the admitted sentence is the clause's new tail, byte for byte", () => {
    expect(itb.DRIVEN_SUPPRESSION_CLAUSE.endsWith(STE_929_CLAUSE_HEAD + STE_929_SENTENCE)).toBe(true);
  });

  test("undoSte929 takes the sentence out once and leaves anything else alone", () => {
    const head = "a\n" + STE_929_CLAUSE_HEAD;
    expect(undoSte929(head + STE_929_SENTENCE + "\nb")).toBe(head + "\nb");
    const twice = head + STE_929_SENTENCE + "\n" + STE_929_CLAUSE_HEAD + STE_929_SENTENCE;
    expect(undoSte929(twice)).toBe(twice);
    const drifted = head + STE_929_SENTENCE.replace("same turn", "next turn");
    expect(undoSte929(drifted)).toBe(drifted);
  });
});
