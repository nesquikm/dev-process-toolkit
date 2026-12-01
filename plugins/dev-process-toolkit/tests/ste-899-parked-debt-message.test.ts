// STE-899 AC-STE-899.4 — the unshipped-debt remedy from probe #63 ends with one
// conditional `--parked` line, after SHIP_CEREMONY_RECIPE and before Context:.
// Kept out of tests/gate-check-plan-ship-coherence.test.ts, whose declared test
// count AC-STE-551.7 pins.

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  SHIP_CEREMONY_RECIPE,
  runPlanShipCoherenceProbe,
} from "../adapters/_shared/src/plan_ship_coherence";

const pluginRoot = join(import.meta.dir, "..");

function makeFixture(changelog: string): { root: string; archiveDir: string; cleanup: () => void } {
  const root = mkdtempSync(join(tmpdir(), "ste-899-parked-debt-"));
  const archiveDir = join(root, "specs", "plan", "archive");
  mkdirSync(archiveDir, { recursive: true });
  writeFileSync(join(root, "CHANGELOG.md"), changelog);
  return { root, archiveDir, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

/** Minimal archived-plan file with neither a shipped_in stamp nor ship_state: parked. */
function writePlan(dir: string, name: string): void {
  const m = name.replace(/\.md$/, "");
  writeFileSync(
    join(dir, name),
    ["---", `milestone: ${m}`, "status: archived", "archived_at: 2026-07-01T00:00:00Z", "---", "", `# ${m}: fixture milestone`, "", "Body.", ""].join("\n"),
  );
}

const CHANGELOG_TWO_RELEASES = [
  "# Changelog",
  "",
  '## [2.40.0] — 2026-07-06 — "Ceremony"',
  "",
  "- stuff",
  "",
  '## [2.39.0] — 2026-07-06 — "Headless"',
  "",
  "- stuff",
  "",
].join("\n");

describe("AC-STE-899.4 — unshipped-debt remedy ends with a conditional --parked line", () => {
  test("the debt message carries --parked on a line after the ship recipe and before Context:", async () => {
    const fx = makeFixture(CHANGELOG_TWO_RELEASES);
    try {
      writePlan(fx.archiveDir, "M100.md"); // neither stamp nor parked
      const report = await runPlanShipCoherenceProbe(fx.root);
      expect(report.violations.length).toBe(1);
      const message = report.violations[0]!.message;
      const recipeAt = message.indexOf(SHIP_CEREMONY_RECIPE);
      expect(recipeAt, "the ship recipe is missing from the debt message").toBeGreaterThan(-1);
      const contextAt = message.indexOf("\nContext:");
      expect(contextAt, "the Context: line is missing").toBeGreaterThan(recipeAt);
      const between = message.slice(recipeAt + SHIP_CEREMONY_RECIPE.length, contextAt);
      const lines = between.split("\n").filter((l) => l.trim().length > 0);
      const parkedLines = lines.filter((l) => l.includes("--parked"));
      expect(parkedLines.length, `between the recipe and Context: ${JSON.stringify(between)}`).toBe(1);
      // Conditional wording: parking is for a milestone that will never ship.
      expect(parkedLines[0]!).toMatch(/never ship/);
    } finally {
      fx.cleanup();
    }
  });

  test("SHIP_CEREMONY_RECIPE is byte-unchanged", () => {
    expect(SHIP_CEREMONY_RECIPE).toBe(
      [
        "1. /spec-archive M<N> — only when FRs are still active (skip if already archived)",
        "2. /ship-milestone M<N> — bump the release files, regenerate docs, release commit",
        "3. /pr — push the branch and open the pull request",
      ].join("\n"),
    );
  });

  test("the docs/ship-milestone-reference.md mirror still carries the recipe verbatim", () => {
    const doc = readFileSync(join(pluginRoot, "docs", "ship-milestone-reference.md"), "utf-8");
    expect(doc).toContain("```text\n" + SHIP_CEREMONY_RECIPE + "\n```");
  });
});

// Fix round 1: the debt fires only for an already-archived plan, where /spec-archive cannot run,
// so the remedy names the write that works there.
describe("STE-899 — the debt remedy names what works for an already-archived plan", () => {
  test("the --parked line tells the operator to add `ship_state: parked` to the archived plan", async () => {
    const fx = makeFixture(CHANGELOG_TWO_RELEASES);
    try {
      writePlan(fx.archiveDir, "M100.md");
      const message = (await runPlanShipCoherenceProbe(fx.root)).violations[0]!.message;
      const line = message.split("\n").find((l) => l.includes("--parked")) ?? "";
      expect(line).toContain("ship_state: parked");
      expect(line).toContain("specs/plan/archive/M100.md");
      expect(line).not.toMatch(/retire it instead: \/spec-archive/);
    } finally {
      fx.cleanup();
    }
  });
});

describe("STE-899 — the debt remedy names the real milestone id", () => {
  test("the --parked line names M100, not the M<N> placeholder", async () => {
    const fx = makeFixture(CHANGELOG_TWO_RELEASES);
    try {
      writePlan(fx.archiveDir, "M100.md");
      const message = (await runPlanShipCoherenceProbe(fx.root)).violations[0]!.message;
      const line = message.split("\n").find((l) => l.includes("--parked")) ?? "";
      expect(line).toContain("superseded M100 ");
      expect(line).not.toContain("M<N>");
    } finally {
      fx.cleanup();
    }
  });
});
