// STE-970 — AC-STE-970.14: the skill and doc texts that describe the claim.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const read = (path: string): string => readFileSync(join(PLUGIN_ROOT, path), "utf-8");

/** The one line of `path` that holds `needle`. */
function lineWith(path: string, needle: string): string {
  const found = read(path).split("\n").filter((l) => l.includes(needle));
  if (found.length === 0) throw new Error(`${path}: no line holds ${needle}`);
  return found.join("\n");
}

/** An FR's, with either apostrophe. */
const FRS = "FR['’]s";

const CLAIM_TEXTS = [
  "skills/spec-write/SKILL.md",
  "skills/implement/SKILL.md",
  "docs/implement-reference.md",
];

describe("AC-STE-970.14 — the claim call and the Second pass sentence", () => {
  for (const path of CLAIM_TEXTS) {
    test(`${path} calls claimRowsForFRReport and passes the number left out to the block`, () => {
      const text = lineWith(path, "Token Stats re" + (path.includes("spec-write") ? "nder" : "-render"));
      expect(text).toMatch(/claimRowsForFRReport\(\s*projectRoot/);
      expect(text).toMatch(/upsertTokenStatsBlock\(\s*frBody\s*,\s*[^,()]+,\s*[^()]*withheld[^()]*\)/);
    });

    test(`${path} says a row moves only on the rendered branch and another FR's branch never moves`, () => {
      const line = lineWith(path, "Second pass");
      const pass = line.slice(line.indexOf("Second pass"));
      expect(pass).toMatch(/only (when|if)[^.]*\bbranch\b[^.]*\brender/i);
      expect(pass).toMatch(
        new RegExp(`(another|other) ${FRS} branch[^.]*never|never[^.]*(another|other) ${FRS} branch`, "i"),
      );
    });
  }

  test("docs/implement-reference.md says the Second pass is unconditional, as the skill does", () => {
    const line = lineWith("docs/implement-reference.md", "Second pass");
    const pass = line.slice(line.indexOf("Second pass"));
    expect(pass).toMatch(/unconditional/i);
    expect(pass).toMatch(/zero(ed)? block|zeroed/i);
    expect(pass).not.toMatch(/still vacuous/i);
  });

  test("the ledger hook's header names what a row is kept by", () => {
    const header = read("templates/hooks/_lib/hooks/session-token-ledger.ts").split("\nimport ")[0]!.replace(/\n\/\/ ?/g, " ");
    expect(header).toMatch(/per[- ]\(skill, model, FR, git branch\)/);
  });

  test("skills/ship-milestone/SKILL.md says rows are kept per branch and stay that FR's", () => {
    const rollup = read("skills/ship-milestone/SKILL.md")
      .split("\n")
      .filter((l) => l.includes("## Token Stats"))
      .join("\n");
    expect(rollup).toMatch(/per (git )?branch/i);
    expect(rollup).toMatch(new RegExp(`(another|other) ${FRS} branch[^.]*stays`, "i"));
  });
});

describe("AC-STE-970.14 — docs/retro-reference.md states the known limits", () => {
  /** True when one paragraph of the doc matches every pattern. */
  const stated = (...patterns: RegExp[]): boolean =>
    read("docs/retro-reference.md")
      .split(/\n\s*\n|\n(?=\s*[-*|] )/)
      .some((paragraph) => patterns.every((p) => p.test(paragraph)));

  test("a row holding two FRs' work on a branch of none stays whole with the first", () => {
    expect(stated(/branch[^.]*belongs to (none|no FR)/i, /\bwhole\b/i, /\bfirst\b/i, /design/i)).toBe(true);
  });

  test("a session that starts on the last FR's branch counts the new work as that FR's", () => {
    expect(stated(/session/i, new RegExp(`(last|previous|other) ${FRS} branch`, "i"), /checked out/i)).toBe(true);
  });

  test("FRs that share a milestone branch behave as before", () => {
    expect(stated(/milestone branch/i, /\bfirst\b/i, /design/i)).toBe(true);
  });

  test("an old ledger row keeps its totals until its session is captured again", () => {
    expect(stated(/old(er)? (ledger )?row/i, /captured again|re-?captur/i)).toBe(true);
  });

  test("a branch that holds another ticket's id counts as that ticket's, and an old claim can move to it", () => {
    expect(stated(/another ticket['’]s id/i, /own prefix/i, /old row[^.]*captured again[^.]*claim[^.]*move/i)).toBe(true);
  });

  test("a project bound by its team's display name has no own prefix, so an id needs its FR file", () => {
    expect(stated(/display name/i, /no own prefix[^.]*only when its FR file/i)).toBe(true);
  });
});
