// STE-719 (M_d1b4b7) AC.1, AC.13, AC.14, AC.15 — the skill file, the closing
// block and branch-gate allowlists, the skill counts on every surface, and the
// front door's reachability.
//
// The existing count tests (m137 stage-block adoption 12 -> 13, m84 allowlist
// 8 -> 9, the public-surface and video/best-practices counts) are re-keyed by
// the implementer; this file grades the shipped surfaces directly.

import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { PLUGIN_ROOT, REPO_ROOT, SRC } from "./_m_d1b4b7_retro_fixture";

const SKILLS = join(PLUGIN_ROOT, "skills");
const RETRO_SKILL = join(SKILLS, "retro", "SKILL.md");
const read = (p: string) => readFileSync(p, "utf-8");

function frontmatter(text: string): string {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  return m ? m[1]! : "";
}

function skillCounts(root: string): { total: number; invocable: number; dispatch: number } {
  const names = readdirSync(root).filter((n) => existsSync(join(root, n, "SKILL.md")));
  const dispatch = names.filter((n) => /^user-invocable:\s*false\s*$/m.test(frontmatter(read(join(root, n, "SKILL.md"))))).length;
  return { total: names.length, invocable: names.length - dispatch, dispatch };
}

describe("AC-STE-719.1 skills/retro/SKILL.md", () => {
  test("exists, is user-invocable and carries argument-hint '[<milestone> | <fr-id>]'", () => {
    expect(existsSync(RETRO_SKILL)).toBe(true);
    const fm = frontmatter(read(RETRO_SKILL));
    expect(fm).toMatch(/^name:\s*retro\s*$/m);
    expect(fm).not.toMatch(/^user-invocable:\s*false/m);
    expect(fm).toContain("argument-hint: '[<milestone> | <fr-id>]'");
  });

  test("is at most 362 lines (the NFR-1 cap)", () => { // Amended by AC-STE-745.1 (M_d1e7b1): NFR-1 raised 358 -> 362.
    expect(read(RETRO_SKILL).split("\n").length).toBeLessThanOrEqual(362); // Amended by AC-STE-745.1 (M_d1e7b1): NFR-1 raised 358 -> 362.
  });

  test("runs the front door and its overflow lives in docs/retro-reference.md", () => {
    const text = read(RETRO_SKILL);
    expect(text).toContain("adapters/_shared/src/retro.ts");
    expect(text).toContain("docs/retro-reference.md");
    expect(existsSync(join(PLUGIN_ROOT, "docs", "retro-reference.md"))).toBe(true);
  });
});

describe("AC-STE-719.13 the closing block and the branch-gate allowlist", () => {
  test("ADOPTING_STAGES contains retro and holds 13 stages", async () => {
    const { ADOPTING_STAGES } = await import("../adapters/_shared/src/stage_block_adoption");
    expect(ADOPTING_STAGES as readonly string[]).toContain("retro");
    expect(ADOPTING_STAGES.length).toBe(13);
  });

  test("NON_COMMIT_PRODUCING_SKILLS contains retro and holds 9 skills", async () => {
    const { NON_COMMIT_PRODUCING_SKILLS } = await import("../adapters/_shared/src/commit_producing_skill_branch_gate");
    expect(NON_COMMIT_PRODUCING_SKILLS).toContain("retro");
    expect(NON_COMMIT_PRODUCING_SKILLS.length).toBe(9);
  });

  test("the skill closes with a stage-status-block", () => {
    expect(read(RETRO_SKILL)).toContain("stage-status-block");
  });

  test("the m137 report-conformance matrix carries a retro row", () => {
    const matrix = read(join(PLUGIN_ROOT, "tests", "m137-ste-533-report-conformance-matrix.test.ts"));
    expect(matrix).toMatch(/^\s{2}retro:\s*\{/m);
  });
});

describe("AC-STE-719.14 skill counts: 31 skills, 22 user-invocable, 9 dispatch, 34 across both roots", () => { // Amended by AC-STE-935.8: one more user-invocable skill — Amended by AC-STE-941.6: /merge
  test("the plugin's own skills tree counts 31 / 22 / 9", () => { // Amended by AC-STE-941.6: /merge
    expect(skillCounts(SKILLS)).toEqual({ total: 31, invocable: 22, dispatch: 9 }); // Amended by AC-STE-941.6: /merge
  });

  test("both roots together hold 34 skills", () => { // Amended by AC-STE-941.6: /merge
    const maint = join(REPO_ROOT, ".claude", "skills");
    expect(skillCounts(SKILLS).total + skillCounts(maint).total).toBe(34); // Amended by AC-STE-941.6: /merge
  });

  test("CLAUDE.md structure lines read 34 across both roots, 31 the plugin's, 31 slash commands (22 + 9)", () => { // Amended by AC-STE-941.6: /merge
    const md = read(join(REPO_ROOT, "CLAUDE.md"));
    expect(md).toContain("34 skills ship across the two roots, and only the 31 below are the plugin's."); // Amended by AC-STE-941.6: /merge
    expect(md).toContain("31 slash commands (22 user-invocable + 9 dispatch"); // Amended by AC-STE-941.6: /merge
  });

  test("README: line 3 says 22 commands; the tree row reads 31 (22 + 9); the diagram paragraph and the note name seven off-diagram skills", () => { // Amended by AC-STE-941.6: /merge
    const readme = read(join(REPO_ROOT, "README.md"));
    const lines = readme.split("\n");
    expect(lines[2]).toContain("22 commands"); // Amended by AC-STE-941.6: /merge
    expect(readme).toContain("# 31 (22 + 9) skills (22 user-invocable + 9 internal forks)"); // Amended by AC-STE-941.6: /merge
    const diagram = lines.find((l) => l.startsWith("The diagram below maps"))!;
    expect(diagram).toContain("of the 22 user-invocable skills"); // Amended by AC-STE-941.6: /merge
    expect(diagram).toContain("`/retro`");
    expect(diagram).toContain("Seven of the 22 user-invocable skills"); // Amended by AC-STE-941.6: /merge is off the diagram too
    expect(diagram).toContain("`/merge`"); // Amended by AC-STE-941.6: /merge is off the diagram too
    const note = lines.find((l) => l.startsWith("> The diagram above is a deliberately high-level lifecycle map."))!;
    expect(note).toContain("seven skills"); // Amended by AC-STE-941.6: /merge is off the diagram too
    expect(note).toContain("`/merge`"); // Amended by AC-STE-941.6: /merge is off the diagram too
    expect(note).toContain("`/retro`");
  });

  test("README: the Commands table has a /retro row whose Args mirror the argument-hint", () => {
    const readme = read(join(REPO_ROOT, "README.md"));
    const row = readme.split("\n").find((l) => /^\|\s*`\/retro`\s*\|/.test(l));
    expect(row).toBeDefined();
    // The table cell escapes the pipe, as every other Commands row does, so GitHub keeps one cell.
    expect(row!).toContain("`[<milestone> \\| <fr-id>]`");
  });

  test("specs/technical-spec.md reads 22 user-invocable SKILL.md files; specs/testing-spec.md reads all 31 skills", () => { // Amended by AC-STE-941.6: /merge
    expect(read(join(REPO_ROOT, "specs", "technical-spec.md"))).toContain("22 user-invocable SKILL.md files"); // Amended by AC-STE-941.6: /merge
    expect(read(join(REPO_ROOT, "specs", "testing-spec.md"))).toContain("all 31 skills"); // Amended by AC-STE-941.6: /merge
  });
});

describe("AC-STE-719.15 retro.ts is a guarded front door every reference reaches", () => {
  test("retro.ts carries the `if (import.meta.main)` guard", () => {
    expect(read(join(SRC, "retro.ts"))).toMatch(/^if \(import\.meta\.main\)/m);
  });

  test("module_reachability (probe #81) classifies every retro reference reachable", async () => {
    const mod = (await import("../adapters/_shared/src/module_reachability")) as {
      runModuleReachabilityProbe: (root: string) => Promise<{ records: { module: string; reachable: boolean; surface: string; line: number }[] }>;
    };
    const report = await mod.runModuleReachabilityProbe(REPO_ROOT);
    const mine = report.records.filter((r) => /\/(retro|retro_rules|retro_report|retro_scope|session_aliases)\.ts$/.test(r.module));
    // ANTI-VACUITY: the skill's own front-door line is a reference.
    expect(mine.filter((r) => r.module.endsWith("/retro.ts")).length).toBeGreaterThan(0);
    expect(mine.filter((r) => !r.reachable)).toEqual([]);
  });
});
