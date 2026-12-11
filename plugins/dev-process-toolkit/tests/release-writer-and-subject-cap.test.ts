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
import { STE_921_APPEND, STE_921_INDEX, STE_940_6_APPEND, undoSte921 } from "./_m_5f3c43_ste738_implement_admissions";

const PLUGIN = join(import.meta.dir, "..");
const IMPLEMENT = readFileSync(join(PLUGIN, "skills/implement/SKILL.md"), "utf8");
const HOOK = join(PLUGIN, "templates/git-hooks/commit-msg.sh");

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe("dpt#159 — the subject cap is checked while drafting", () => {
  const FORMAT = (() => {
    const start = IMPLEMENT.indexOf("### Commit message format");
    return IMPLEMENT.slice(start, IMPLEMENT.indexOf("\n### ", start + 4));
  })();

  test("the draft runs through the project's installed commit-msg hook before the approval gate", () => {
    expect(FORMAT).toContain('"$(git rev-parse --git-path hooks)/commit-msg"');
    expect(FORMAT).toMatch(/before[^.]*step 14 approval/);
  });

  test("a refused draft is shortened and re-checked, and the operator approves the final subject", () => {
    expect(FORMAT).toMatch(/re-?run|re-?check/i);
    expect(FORMAT).toMatch(/subject (the operator|you) approve[s]? is the (one|subject) that lands/i);
  });

  test("the freeze admits the passage only as the exact append to line 252", () => {
    const lines = IMPLEMENT.split("\n");
    const r = undoSte921(lines);
    expect("error" in r).toBe(false);
    if (!("error" in r)) expect(r.lines[STE_921_INDEX]!.endsWith("§ Commit message format.")).toBe(true);
    const reworded = [...lines];
    reworded[STE_921_INDEX] = reworded[STE_921_INDEX]!.replace("re-check", "recheck");
    expect("error" in undoSte921(reworded)).toBe(true);
    const doubled = [...lines];
    doubled[STE_921_INDEX] = doubled[STE_921_INDEX]! + STE_921_APPEND;
    expect("error" in undoSte921(doubled)).toBe(true);
  });

  // Amended by AC-STE-940.7 (M_f406bd). Kills: the STE-940.6 admission dropped, widened or doubled.
  test("AC-STE-940.7 negative control: the STE-940.6 append is admitted only once, exact, at the line's end", () => {
    const lines = IMPLEMENT.split("\n");
    expect("error" in undoSte921(lines)).toBe(false);
    const dropped = [...lines];
    dropped[STE_921_INDEX] = dropped[STE_921_INDEX]!.slice(0, -STE_940_6_APPEND.length);
    expect("error" in undoSte921(dropped)).toBe(true);
    const reworded = [...lines];
    reworded[STE_921_INDEX] = reworded[STE_921_INDEX]!.replace("re-check the redirected", "recheck the redirected");
    expect("error" in undoSte921(reworded)).toBe(true);
    const doubled = [...lines];
    doubled[STE_921_INDEX] = doubled[STE_921_INDEX]! + STE_940_6_APPEND;
    expect("error" in undoSte921(doubled)).toBe(true);
  });

  test("the hook a draft runs through refuses a 74-character subject and accepts 72", () => {
    const dir = mkdtempSync(join(tmpdir(), "dpt-159-"));
    dirs.push(dir);
    const check = (subject: string) => {
      const f = join(dir, "msg");
      writeFileSync(f, `${subject}\n\nRefs: STE-1\n`);
      return Bun.spawnSync(["bash", HOOK, f], { stdout: "pipe", stderr: "pipe" }).exitCode;
    };
    const head = "fix(skills/implement): ";
    expect(check(head + "x".repeat(74 - head.length))).toBe(1);
    expect(check(head + "x".repeat(72 - head.length))).toBe(0);
  });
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

  test("with Unreleased alone and trailing link definitions, the release goes above the links", () => {
    const links = "[unreleased]: https://example.com/compare/v0.0.0...HEAD\n[0.0.0]: https://example.com/tag/v0.0.0\n";
    const after = bumpChangelog(`${INTRO}${UNRELEASED}${links}`, "0.1.0", "First", "2026-02-01", "- first");
    const u = after.indexOf("## [Unreleased]");
    const n = after.indexOf("## [0.1.0]");
    expect(u).toBeGreaterThan(-1);
    expect(u).toBeLessThan(n);
    expect(n).toBeLessThan(after.indexOf("[unreleased]: "));
    expect(after.endsWith(links)).toBe(true);
  });

  test("a link definition inside the Unreleased body is not a trailing block", () => {
    const body = "## [Unreleased]\n\n- see [x]\n\n[x]: https://example.com/x\n\n- later note\n";
    const after = bumpChangelog(`${INTRO}${body}`, "0.1.0", "First", "2026-02-01", "- first");
    expect(after.indexOf("- later note")).toBeLessThan(after.indexOf("## [0.1.0]"));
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
