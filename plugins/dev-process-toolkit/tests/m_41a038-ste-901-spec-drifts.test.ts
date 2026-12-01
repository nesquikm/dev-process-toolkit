// STE-901 (M_41a038) — three spec drifts from v3.14.1 are corrected.
//
// AC-STE-901.2..4 grade the FR file's own text (active or archived home).
// AC-STE-901.6 scans gate_capture.ts for the old wording.
// AC-STE-901.8..10 grade the two hand-edited traceability rows of
// specs/requirements.md against the v3.14.1 merge commit (a96eb3da). Only
// membership and byte order are pinned per row, and the line-by-line base diff
// exempts what later work legitimately writes: the release-owned
// `**Latest shipped release:**` line and any `| AC-` row absent at the base.
//
// AC-STE-901.1 is graded at review; AC-STE-901.5 and .7 live in
// tests/ste-895-pytest-lock-gate.test.ts; AC-STE-901.11 is the full suite.

import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const PLUGIN = join(import.meta.dir, "..");
const REPO = join(PLUGIN, "..", "..");
const BASE = "a96eb3da";

function frText(): string {
  const active = join(REPO, "specs", "frs", "STE-901.md");
  const archived = join(REPO, "specs", "frs", "archive", "STE-901.md");
  const path = existsSync(active) ? active : archived;
  return readFileSync(path, "utf8");
}

/**
 * The FR's prose, without its own AC statements: AC-STE-901.2 and .4 quote the
 * very needles they grade, so counting those lines would make .2 match itself
 * and .4 fail on its own wording.
 */
function frProse(): string {
  return frText()
    .split("\n")
    .filter((l) => !l.startsWith("- AC-STE-901."))
    .join("\n");
}

function baseFile(rel: string): string {
  const r = Bun.spawnSync(["git", "show", `${BASE}:${rel}`], { cwd: REPO });
  if (r.exitCode !== 0) throw new Error(`git show ${BASE}:${rel} failed: ${r.stderr.toString()}`);
  return r.stdout.toString();
}

// ===========================================================================
// AC-STE-901.2..4 — the FR file's own text
// ===========================================================================

describe("AC-STE-901.2 — one FR line carries the STE-899 amendment", () => {
  test("a single line holds Amends STE-899, ship_state: parked, both doc paths and 'grading is unchanged'", () => {
    const needles = ["Amends STE-899", "ship_state: parked", "skills/spec-archive/SKILL.md", "docs/layout-reference.md", "grading is unchanged"];
    const hits = frProse().split("\n").filter((l) => needles.every((n) => l.includes(n)));
    expect(hits.length).toBe(1);
  });
});

describe("AC-STE-901.3 — the FR names STE-713 and the archived-FRs-stay-frozen rule", () => {
  test("the FR contains STE-713", () => {
    expect(frProse()).toContain("STE-713");
  });

  test("a line saying archived FRs stay frozen names layout-reference.md", () => {
    const hits = frProse().split("\n").filter((l) => /archived FRs stay frozen/.test(l) && l.includes("layout-reference.md"));
    expect(hits.length).toBeGreaterThanOrEqual(1);
  });
});

describe("AC-STE-901.4 — the FR holds no absolute home path", () => {
  test("no /Users/ substring outside the AC statement that names it", () => {
    expect(frProse()).not.toContain("/Users/");
  });
});

// ===========================================================================
// AC-STE-901.6 — the old wording is gone from the source
// ===========================================================================

describe("AC-STE-901.6 — gate_capture.ts no longer says 'example below'", () => {
  test("the source contains no 'example below'", () => {
    const src = readFileSync(join(PLUGIN, "adapters", "_shared", "src", "gate_capture.ts"), "utf8");
    expect(src.split("\n").filter((l) => l.includes("example below"))).toEqual([]);
  });
});

// ===========================================================================
// AC-STE-901.8..10 — the two traceability rows
// ===========================================================================

type Row = { line: string; key: string; impl: string[]; test: string };

function rowOf(text: string, key: string): Row[] {
  return text
    .split("\n")
    .filter((l) => l.startsWith(`| ${key} |`))
    .map((line) => {
      const cells = line.split("|").map((c) => c.trim());
      // cells: ["", key, impl, test, ""]
      return { line, key: cells[1] ?? "", impl: (cells[2] ?? "").split(", "), test: cells[3] ?? "" };
    });
}

function byteSorted(xs: readonly string[]): string[] {
  return [...xs].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
}

function gradeRow(key: string, added: string) {
  const now = readFileSync(join(REPO, "specs", "requirements.md"), "utf8");
  const base = baseFile("specs/requirements.md");
  const rows = rowOf(now, key);
  const baseRows = rowOf(base, key);

  test(`exactly one row starts '| ${key} |'`, () => {
    expect(rows.length).toBe(1);
    expect(baseRows.length).toBe(1);
  });

  test(`its impl column contains ${added}`, () => {
    expect(rows[0]?.impl ?? []).toContain(added);
  });

  test("its impl column is in ascending byte order", () => {
    const impl = rows[0]?.impl ?? [];
    expect(impl).toEqual(byteSorted(impl));
  });

}

describe("AC-STE-901.8 — the AC-STE-899.1..6 row gains docs/layout-reference.md", () => {
  gradeRow("AC-STE-899.1..6", "plugins/dev-process-toolkit/docs/layout-reference.md");
});

describe("AC-STE-901.9 — the AC-STE-894.1..6 row gains skills/setup/SKILL.md", () => {
  gradeRow("AC-STE-894.1..6", "plugins/dev-process-toolkit/skills/setup/SKILL.md");
});

describe("AC-STE-901.10 — no other requirements.md line differs from the base", () => {
  test("apart from the two edited rows, appended rows and the release line, every line is unchanged and in order", () => {
    const edited = (l: string) => l.startsWith("| AC-STE-899.1..6 |") || l.startsWith("| AC-STE-894.1..6 |");
    // /ship-milestone rewrites this line on every release (release.files in specs/settings.yaml).
    const releaseOwned = (l: string) => l.startsWith("**Latest shipped release:**");
    const baseLines = baseFile("specs/requirements.md").split("\n");
    const nowLines = readFileSync(join(REPO, "specs", "requirements.md"), "utf8").split("\n");
    const baseSet = new Set(baseLines);
    // Traceability rows appended after the base: this milestone's archive rows,
    // and every later milestone's.
    const appended = (l: string) => l.startsWith("| AC-") && !baseSet.has(l);
    const keptNow = nowLines.filter((l) => !edited(l) && !releaseOwned(l) && !appended(l));
    const keptBase = baseLines.filter((l) => !edited(l) && !releaseOwned(l));
    expect(keptNow).toEqual(keptBase);
  });

  test("the two edited rows stay where they were", () => {
    const baseLines = baseFile("specs/requirements.md").split("\n");
    const nowLines = readFileSync(join(REPO, "specs", "requirements.md"), "utf8").split("\n");
    for (const key of ["| AC-STE-894.1..6 |", "| AC-STE-899.1..6 |"]) {
      expect(nowLines.findIndex((l) => l.startsWith(key)), key).toBe(baseLines.findIndex((l) => l.startsWith(key)));
    }
  });
});
