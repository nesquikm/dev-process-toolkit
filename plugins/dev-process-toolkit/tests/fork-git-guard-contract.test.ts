// dpt#157 / STE-916 — the prose half of the fork git guard. The hook refuses
// the commands; the four tdd agents and their four child skills say so up
// front, the hooks reference lists the hook, and the payload type names the
// two fields the hook keys on.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const read = (rel: string): string => readFileSync(join(PLUGIN_ROOT, rel), "utf-8");

const FORK_FILES = [
  "agents/tdd-test-writer.md",
  "agents/tdd-implementer.md",
  "agents/tdd-refactorer.md",
  "agents/tdd-spec-reviewer.md",
  "skills/tdd-write-test/SKILL.md",
  "skills/tdd-implement/SKILL.md",
  "skills/tdd-refactor/SKILL.md",
  "skills/tdd-spec-review/SKILL.md",
];

const FORBIDDEN = ["stash", "reset", "checkout", "switch", "restore", "clean"];

/** The one paragraph (blank-line delimited) that states the git rule. */
function ruleParagraph(body: string): string | null {
  const paras = body.split(/\n\s*\n/);
  return paras.find((p) => /git stash/.test(p) && /git show/.test(p)) ?? null;
}

describe("AC-STE-916.3 — every tdd fork file states the git rule", () => {
  for (const rel of FORK_FILES) {
    test(`${rel} names the six subcommands and the safe alternative in one paragraph`, () => {
      const para = ruleParagraph(read(rel));
      expect(para).not.toBeNull();
      for (const sub of FORBIDDEN) {
        expect(para!).toMatch(new RegExp(`\\b${sub}\\b`));
      }
      expect(para!).toMatch(/git show/);
      expect(para!).toMatch(/worktree/);
      expect(para!).toMatch(/background/);
      // AC-STE-936.5: pull, rebase and merge are named outright, with no escape option.
      for (const sub of ["pull", "rebase", "merge"]) expect(para!).toMatch(new RegExp(`\\bgit ${sub}\\b`));
      expect(para!).not.toMatch(/--no-autostash/);
    });
  }

  test("CONTROL — a paragraph missing one subcommand is not a rule paragraph that passes", () => {
    const planted = "Never run `git stash`, `git reset`, `git checkout`, `git switch` or `git restore`; read with `git show` or a worktree, never in the background.";
    const para = ruleParagraph(planted)!;
    expect(FORBIDDEN.every((s) => new RegExp(`\\b${s}\\b`).test(para))).toBe(false);
  });
});

describe("AC-STE-936.5 — the paragraph is identical in all eight files", () => {
  test("one distinct rule paragraph across the eight, none mentioning --no-autostash", () => {
    const paras = FORK_FILES.map((rel) => ruleParagraph(read(rel)));
    expect(paras.every((p) => p !== null)).toBe(true);
    expect(new Set(paras).size).toBe(1);
    expect(paras[0]!).not.toMatch(/--no-autostash/);
  });
  test("no fork file mentions --no-autostash anywhere", () => {
    for (const rel of FORK_FILES) expect(read(rel)).not.toMatch(/--no-autostash/);
  });
});

describe("AC-STE-916.4 — the hooks reference lists the guard", () => {
  test("docs/hooks-reference.md has a pre-fork-git-guard section naming its scope and refusals", () => {
    const doc = read("docs/hooks-reference.md");
    const start = doc.indexOf("### pre-fork-git-guard");
    expect(start).toBeGreaterThanOrEqual(0);
    const rest = doc.slice(start + 1);
    const next = rest.search(/\n### /);
    const section = next < 0 ? rest : rest.slice(0, next);
    expect(section).toMatch(/agent_type/);
    expect(section).toMatch(/agent_id/);
    for (const sub of FORBIDDEN) expect(section).toMatch(new RegExp(`\\b${sub}\\b`));
    expect(section).toMatch(/run_in_background/);
    expect(section).toMatch(/git show/);
    // AC-STE-936.6: pull, rebase and merge are refused outright.
    for (const sub of ["pull", "rebase", "merge"]) expect(section).toMatch(new RegExp(`\\bgit ${sub}\\b`));
    expect(section).not.toMatch(/--no-autostash/);
  });
});

describe("AC-STE-916.5 — HookPayload declares the fork fields", () => {
  test("templates/hooks/_lib/session.ts declares optional agent_id and agent_type strings", () => {
    const src = read("templates/hooks/_lib/session.ts");
    const m = /export type HookPayload = \{([\s\S]*?)\n\};/.exec(src);
    expect(m).not.toBeNull();
    expect(m![1]).toMatch(/\n\s*agent_id\?: string;/);
    expect(m![1]).toMatch(/\n\s*agent_type\?: string;/);
  });
});
