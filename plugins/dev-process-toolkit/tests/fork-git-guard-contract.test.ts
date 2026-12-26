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

/** AC-STE-940.8: true when the paragraph names `git <sub>` itself, not a longer subcommand. */
function namesGitSub(para: string, sub: string): boolean {
  // Amended by AC-STE-940.8: `\b` ends a word at `-`, so `merge-base` matched `merge`; a word end is no letter, digit, `_` or `-`.
  return new RegExp(`\\bgit ${sub}(?![\\w-])`).test(para);
}

/** Amended by AC-STE-955.4 (M_60f2d9), amends AC-STE-940.8: a bare subcommand word, ended by no letter, digit, `_` or `-`. */
function namesWord(text: string, sub: string): boolean {
  return new RegExp(`\\b${sub}(?![\\w-])`).test(text);
}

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
        // Amended by AC-STE-955.4 (M_60f2d9), amends AC-STE-940.8: anchored word end.
        expect(namesWord(para!, sub)).toBe(true);
      }
      expect(para!).toMatch(/git show/);
      expect(para!).toMatch(/worktree/);
      expect(para!).toMatch(/background/);
      // AC-STE-936.5: pull, rebase and merge are named outright, with no escape option.
      for (const sub of ["pull", "rebase", "merge"]) expect(namesGitSub(para!, sub)).toBe(true);
      expect(mentionsNoAutostash(para!)).toBe(false);
    });
  }

  test("CONTROL — a paragraph missing one subcommand is not a rule paragraph that passes", () => {
    const planted = "Never run `git stash`, `git reset`, `git checkout`, `git switch` or `git restore`; read with `git show` or a worktree, never in the background.";
    const para = ruleParagraph(planted)!;
    // Amended by AC-STE-955.4 (M_60f2d9): the control uses the anchored match too.
    expect(FORBIDDEN.every((s) => namesWord(para, s))).toBe(false);
  });
});

describe("AC-STE-940.8 — the per-file match anchors the word end", () => {
  // Negative control: `git merge-base` and `git pull-x` are other words; a paragraph naming only
  // them does not name merge or pull, so a swap in one file cannot pass the per-file check.
  test("NEGATIVE CONTROL — git merge-base and git pull-x do not count as git merge and git pull", () => {
    const planted = "Never run `git rebase`; `git merge-base` and `git pull-x` are fine.";
    expect(namesGitSub(planted, "merge")).toBe(false);
    expect(namesGitSub(planted, "pull")).toBe(false);
    expect(namesGitSub(planted, "rebase")).toBe(true);
  });
});

// Amended by AC-STE-955.4 (M_60f2d9), amends AC-STE-940.8.
describe("AC-STE-955.4 — the hooks-reference and six-subcommand matches anchor the word end", () => {
  test("NEGATIVE CONTROL — merge-base, pull-x, checkout-index and stash-y satisfy none of merge, pull, checkout, stash", () => {
    const planted = "`git merge-base`, `git pull-x`, `git checkout-index` and `git stash-y` are other commands.";
    for (const sub of ["merge", "pull"]) expect(namesGitSub(planted, sub)).toBe(false);
    for (const sub of ["checkout", "stash"]) {
      expect(namesGitSub(planted, sub)).toBe(false);
      expect(namesWord(planted, sub)).toBe(false);
    }
  });
  test("CONTROL — the real names still match", () => {
    expect(namesWord("never `git checkout` or `git stash`", "checkout")).toBe(true);
    expect(namesGitSub("never `git stash`", "stash")).toBe(true);
  });
});

// Amended by AC-STE-936.7 (M_f406bd), AC-STE-940.9: the `--no-autostash` pins below were inverted from
// "the paragraph names --no-autostash" to "no fork file mentions it". Negative control: a real fork
// paragraph with the old escape put back is caught by the same predicate the pins use.
const mentionsNoAutostash = (text: string): boolean => /--no-autostash/.test(text);
describe("AC-STE-940.9 — the inverted --no-autostash pins catch the escape put back", () => {
  test("NEGATIVE CONTROL — the escape re-added to a real paragraph is caught", () => {
    const para = ruleParagraph(read(FORK_FILES[0]!))!;
    expect(mentionsNoAutostash(para)).toBe(false);
    const planted = para.replace("never runs `git pull`, `git rebase` or `git merge`", "runs `git pull`, `git rebase` or `git merge` only with `--no-autostash`");
    expect(planted).not.toBe(para);
    expect(mentionsNoAutostash(planted)).toBe(true);
  });
});

describe("AC-STE-936.5 — the paragraph is identical in all eight files", () => {
  test("one distinct rule paragraph across the eight, none mentioning --no-autostash", () => {
    const paras = FORK_FILES.map((rel) => ruleParagraph(read(rel)));
    expect(paras.every((p) => p !== null)).toBe(true);
    expect(new Set(paras).size).toBe(1);
    expect(mentionsNoAutostash(paras[0]!)).toBe(false);
  });
  test("no fork file mentions --no-autostash anywhere", () => {
    for (const rel of FORK_FILES) expect(mentionsNoAutostash(read(rel))).toBe(false);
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
    // Amended by AC-STE-955.4 (M_60f2d9), amends AC-STE-940.8: anchored word end.
    for (const sub of FORBIDDEN) expect(namesWord(section, sub)).toBe(true);
    expect(section).toMatch(/run_in_background/);
    expect(section).toMatch(/git show/);
    // AC-STE-936.6: pull, rebase and merge are refused outright.
    for (const sub of ["pull", "rebase", "merge"]) expect(namesGitSub(section, sub)).toBe(true);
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
