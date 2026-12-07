// dpt#159: the subject the operator approves is the subject that lands — the
// draft goes through the project's own commit-msg hook BEFORE the approval
// gate, not first at `git commit`.
// dpt#161 items 4 and 5: a new release section goes BELOW `## [Unreleased]`
// (Keep a Changelog order), and the release commit body lists the FRs it ships.

import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bumpChangelog, releaseCommitMessage } from "../adapters/_shared/src/release_config";

const PLUGIN = join(import.meta.dir, "..");

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe("dpt#161 item 4 — a release section goes below Unreleased", () => {
  const INTRO = "# Changelog\n\nIntro.\n\n";
  const UNRELEASED = "## [Unreleased]\n\n### Added\n\n- pending note\n\n";

  test("with an earlier release, Unreleased stays on top", () => {
    const before = `${INTRO}${UNRELEASED}## [1.0.0] — 2026-01-01 — "One"\n\n- first\n`;
    const after = bumpChangelog(before, "1.1.0", "Two", "2026-02-01", "- second");
    const u = after.indexOf("## [Unreleased]");
    const n = after.indexOf("## [1.1.0]");
    const o = after.indexOf("## [1.0.0]");
    expect(u).toBeGreaterThan(-1);
    expect(u).toBeLessThan(n);
    expect(n).toBeLessThan(o);
  });

  test("with no earlier release, Unreleased stays on top", () => {
    const after = bumpChangelog(`${INTRO}${UNRELEASED}`, "0.1.0", "First", "2026-02-01", "- first");
    expect(after.indexOf("## [Unreleased]")).toBeGreaterThan(-1);
    expect(after.indexOf("## [Unreleased]")).toBeLessThan(after.indexOf("## [0.1.0]"));
  });

  test("an Unreleased heading below the newest release is not on top, so the release goes first", () => {
    const before = `${INTRO}## [1.0.0] — 2026-01-01 — "One"\n\n- first\n\n## [Unreleased]\n\n## [0.9.0] — 2025-12-01 — "Zero"\n\n- zero\n`;
    const after = bumpChangelog(before, "1.1.0", "Two", "2026-02-01", "- second");
    expect(after.indexOf("## [1.1.0]")).toBeGreaterThan(-1);
    expect(after.indexOf("## [1.1.0]")).toBeLessThan(after.indexOf("## [1.0.0]"));
    expect(after.startsWith(INTRO)).toBe(true);
  });

  test("without an Unreleased section, the release still goes above the newest release", () => {
    const before = `${INTRO}## [1.0.0] — 2026-01-01 — "One"\n\n- first\n`;
    const after = bumpChangelog(before, "1.1.0", "Two", "2026-02-01", "- second");
    expect(after.indexOf("## [1.1.0]")).toBeLessThan(after.indexOf("## [1.0.0]"));
    expect(after.startsWith(INTRO)).toBe(true);
  });
});

describe("dpt#161 item 5 — the release body lists its FRs", () => {
  test("each bound FR's title is listed between the summary and the footers", () => {
    const msg = releaseCommitMessage({
      version: "1.2.0",
      codename: "Lists",
      milestone: "M9",
      summary: "Two fixes ship.",
      frs: [{ title: "Forks keep the tree" }, { title: "Bytecode stays out" }],
    });
    expect(msg).toContain("Two fixes ship.\n\nFRs:\n- Forks keep the tree\n- Bytecode stays out\n\nRelease: v1.2.0");
  });
});
