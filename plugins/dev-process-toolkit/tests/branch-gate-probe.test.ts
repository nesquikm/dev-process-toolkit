// Tests for the branch-gate check module `commit_producing_skill_branch_gate`
// (STE-228 AC-STE-228.9). No numbered /gate-check entry registers it; these
// tests call it. Severity: error.
//
// Reads each commit-producing skill's SKILL.md and flags any commit site
// (a `git commit` reference or an `Apply commit` approval prompt, STE-907)
// that is not preceded (in document order) by a documented call to
// `requireCommittableBranch`. Catches future drift when a new skill is
// added or an existing skill grows a new commit site.

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as BRANCH_GATE_MODULE from "../adapters/_shared/src/commit_producing_skill_branch_gate";
import {
  COMMIT_PRODUCING_SKILLS,
  NON_COMMIT_PRODUCING_SKILLS,
  runCommitProducingSkillBranchGateProbe,
} from "../adapters/_shared/src/commit_producing_skill_branch_gate";

function makeFixture(skills: { name: string; content: string }[]): {
  root: string;
  cleanup: () => void;
} {
  const root = mkdtempSync(join(tmpdir(), "branch-gate-probe-"));
  const skillsDir = join(
    root,
    "plugins",
    "dev-process-toolkit",
    "skills",
  );
  mkdirSync(skillsDir, { recursive: true });
  for (const s of skills) {
    const dir = join(skillsDir, s.name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), s.content);
  }
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

// -----------------------------------------------------------------------------
// Positive cases — probe passes when every commit ref is preceded by a
// documented call to requireCommittableBranch.
// -----------------------------------------------------------------------------

describe("commit_producing_skill_branch_gate — positive cases", () => {
  test("SKILL.md with requireCommittableBranch before a fenced 'git commit' → no violation", () => {
    const content = [
      "# /spec-write",
      "",
      "Step 1: call `requireCommittableBranch({ ... })`.",
      "",
      "Step 2: stage and commit.",
      "",
      "```bash",
      "git add specs/frs/STE-X.md",
      "git commit -m 'chore(specs): write FR'",
      "```",
      "",
    ].join("\n");
    const { root, cleanup } = makeFixture([{ name: "spec-write", content }]);
    try {
      const report = runCommitProducingSkillBranchGateProbe(root);
      expect(report.violations).toEqual([]);
    } finally {
      cleanup();
    }
  });

  test("requireCommittableBranch reference can be inline-coded, not just bare prose", () => {
    const content = [
      "# /spec-archive",
      "",
      "First, run the gate via `requireCommittableBranch`.",
      "Then run `git commit`.",
      "",
    ].join("\n");
    const { root, cleanup } = makeFixture([
      { name: "spec-archive", content },
    ]);
    try {
      const report = runCommitProducingSkillBranchGateProbe(root);
      expect(report.violations).toEqual([]);
    } finally {
      cleanup();
    }
  });

  test("multiple git commit references all covered by a single preceding gate call", () => {
    const content = [
      "# /implement",
      "",
      "Call requireCommittableBranch.",
      "",
      "```bash",
      "git commit -m 'first'",
      "git commit -m 'second'",
      "```",
    ].join("\n");
    const { root, cleanup } = makeFixture([{ name: "implement", content }]);
    try {
      const report = runCommitProducingSkillBranchGateProbe(root);
      expect(report.violations).toEqual([]);
    } finally {
      cleanup();
    }
  });

  test("SKILL.md with no git commit references at all → vacuously passes", () => {
    const content = "# /docs\n\nNo commits here.\n";
    const { root, cleanup } = makeFixture([{ name: "docs", content }]);
    try {
      const report = runCommitProducingSkillBranchGateProbe(root);
      expect(report.violations).toEqual([]);
    } finally {
      cleanup();
    }
  });
});

// -----------------------------------------------------------------------------
// Negative cases — probe fails when a git commit appears before any gate
// call (or no gate call exists).
// -----------------------------------------------------------------------------

describe("commit_producing_skill_branch_gate — negative cases", () => {
  test("git commit with NO preceding requireCommittableBranch → violation with file + line", () => {
    const content = [
      "# /spec-write",
      "",
      "Just commit and move on:",
      "",
      "```bash",
      "git commit -m 'chore(specs): write FR'",
      "```",
      "",
    ].join("\n");
    const { root, cleanup } = makeFixture([{ name: "spec-write", content }]);
    try {
      const report = runCommitProducingSkillBranchGateProbe(root);
      expect(report.violations.length).toBe(1);
      const v = report.violations[0]!;
      expect(v.file).toContain("spec-write");
      expect(v.file).toContain("SKILL.md");
      expect(v.line).toBeGreaterThan(0);
      expect(v.severity).toBe("error");
    } finally {
      cleanup();
    }
  });

  test("git commit BEFORE the gate call (out of document order) → violation", () => {
    const content = [
      "# /implement",
      "",
      "```bash",
      "git commit -m 'oops'",
      "```",
      "",
      "Later, call requireCommittableBranch.",
    ].join("\n");
    const { root, cleanup } = makeFixture([{ name: "implement", content }]);
    try {
      const report = runCommitProducingSkillBranchGateProbe(root);
      expect(report.violations.length).toBeGreaterThan(0);
      expect(report.violations[0]!.severity).toBe("error");
    } finally {
      cleanup();
    }
  });

  test("inline `git commit` reference without preceding gate call → violation", () => {
    const content = [
      "# /ship-milestone",
      "",
      "Run `git commit -m 'chore(release)'` to ship.",
      "",
    ].join("\n");
    const { root, cleanup } = makeFixture([
      { name: "ship-milestone", content },
    ]);
    try {
      const report = runCommitProducingSkillBranchGateProbe(root);
      expect(report.violations.length).toBeGreaterThan(0);
    } finally {
      cleanup();
    }
  });

  test("violation message names the literal probe ID and the offending file:line", () => {
    const content = [
      "# /spec-archive",
      "",
      "```bash",
      "git commit -m 'chore: archive'",
      "```",
    ].join("\n");
    const { root, cleanup } = makeFixture([
      { name: "spec-archive", content },
    ]);
    try {
      const report = runCommitProducingSkillBranchGateProbe(root);
      expect(report.violations.length).toBeGreaterThan(0);
      const v = report.violations[0]!;
      // The message starts with the module's slug-style id.
      expect(v.message).toContain("commit_producing_skill_branch_gate");
      // Cite the file path + 1-based line number.
      expect(v.message).toContain(":");
    } finally {
      cleanup();
    }
  });
});

// -----------------------------------------------------------------------------
// Scope — probe only inspects SKILL.md files under the commit-producing
// skill list. Non-commit-producing skills (e.g. /gate-check, /docs)
// are ignored by the probe even if they happen to mention `git commit`.
// -----------------------------------------------------------------------------

describe("commit_producing_skill_branch_gate — scope", () => {
  test("the canonical commit-producing skill list is exhaustive", () => {
    // STE-228 called out the first 5; STE-391 added `upgrade`, whose step-4
    // batch approval is a real commit. STE-907 added `deps` and
    // `best-practices`, which commit through an `Apply commit "..."?`
    // approval prompt rather than a literal `git commit`.
    expect(new Set(COMMIT_PRODUCING_SKILLS)).toEqual(
      new Set([
        "setup",
        "spec-write",
        "spec-archive",
        "ship-milestone",
        "implement",
        "upgrade",
        "deps",
        "best-practices",
      ]),
    );
  });
});

// -----------------------------------------------------------------------------
// STE-229 AC-STE-229.10 — explicit non-commit-producing allowlist.
//
// `NON_COMMIT_PRODUCING_SKILLS` documents skills that are intentionally
// exempt from the `requireCommittableBranch` contract — they never
// commit (retro writes `specs/settings.yaml` on approval but leaves the
// commit to the operator). The check skips these unconditionally so prose mentions
// of `git commit` (e.g. in a refusal-message example) do not trigger
// false positives. Disjointness with `COMMIT_PRODUCING_SKILLS` is
// asserted so the lists cannot drift into overlap.
// -----------------------------------------------------------------------------

describe("commit_producing_skill_branch_gate — non-commit-producing allowlist (STE-229)", () => {
  test("`report-issue` is on the canonical NON_COMMIT_PRODUCING_SKILLS allowlist", () => {
    expect(NON_COMMIT_PRODUCING_SKILLS).toContain("report-issue");
  });

  test("the allowlist and the commit-producing list are disjoint", () => {
    const commit = new Set(COMMIT_PRODUCING_SKILLS);
    for (const skill of NON_COMMIT_PRODUCING_SKILLS) {
      expect(commit.has(skill)).toBe(false);
    }
  });

  test("an allowlisted skill mentioning `git commit` in prose is exempt — no violations", () => {
    // Plant an allowlisted skill alongside a real commit-producing
    // skill. The allowlisted entry is silently skipped even when its
    // SKILL.md references `git commit` in prose; the probe still
    // returns clean because the commit-producing skill satisfies the
    // gate.
    const reportContent = [
      "# /report-issue",
      "",
      "If `gh` is unauthenticated, refuse with a remedy:",
      "",
      "```bash",
      "git commit -m 'never reached'",
      "```",
      "",
      "(prose only — the skill writes nothing under VCS).",
    ].join("\n");
    const implContent = [
      "Call requireCommittableBranch first.",
      "Then `git commit`.",
    ].join("\n");
    const { root, cleanup } = makeFixture([
      { name: "report-issue", content: reportContent },
      { name: "implement", content: implContent },
    ]);
    try {
      const report = runCommitProducingSkillBranchGateProbe(root);
      expect(report.violations).toEqual([]);
    } finally {
      cleanup();
    }
  });

  test("the probe still refuses unguarded `git commit` in non-allowlisted commit-producing skills", () => {
    // Regression guard: the allowlist must NOT short-circuit the
    // universal-refusal case for skills genuinely on
    // COMMIT_PRODUCING_SKILLS. Without a preceding gate call, the probe
    // refuses.
    const content = [
      "# /spec-write",
      "",
      "```bash",
      "git commit -m 'no gate first'",
      "```",
    ].join("\n");
    const { root, cleanup } = makeFixture([{ name: "spec-write", content }]);
    try {
      const report = runCommitProducingSkillBranchGateProbe(root);
      expect(report.violations.length).toBeGreaterThan(0);
      expect(report.violations[0]!.severity).toBe("error");
    } finally {
      cleanup();
    }
  });
});

// -----------------------------------------------------------------------------
// STE-907 — `deps` and `best-practices` join the list, and an `Apply commit`
// approval prompt counts as a commit site alongside a `git commit` reference.
// -----------------------------------------------------------------------------

describe("AC-STE-907.1 — the NON list is unchanged", () => {
  test("AC-STE-907.1: NON_COMMIT_PRODUCING_SKILLS keeps its 9 entries, still holding retro and report-issue", () => {
    expect(new Set(NON_COMMIT_PRODUCING_SKILLS)).toEqual(
      new Set([
        "report-issue",
        "spec-research",
        "deps-research",
        "spec-review-audit",
        "tdd-write-test",
        "tdd-implement",
        "tdd-refactor",
        "tdd-spec-review",
        "retro",
      ]),
    );
    expect(NON_COMMIT_PRODUCING_SKILLS.length).toBe(9);
  });

  test("AC-STE-907.1: deps and best-practices are on the commit list and off the NON list", () => {
    const non = new Set(NON_COMMIT_PRODUCING_SKILLS);
    for (const skill of ["deps", "best-practices"]) {
      expect(COMMIT_PRODUCING_SKILLS).toContain(skill);
      expect(non.has(skill)).toBe(false);
    }
  });
});

function commitSiteRe(): RegExp {
  const re = (BRANCH_GATE_MODULE as Record<string, unknown>).COMMIT_SITE_RE;
  if (!(re instanceof RegExp)) {
    throw new Error("commit_producing_skill_branch_gate does not export COMMIT_SITE_RE as a RegExp");
  }
  return re;
}

describe("AC-STE-907.2 — COMMIT_SITE_RE matches both commit-site forms", () => {
  for (const site of [
    "git commit -m x",
    'Apply commit "chore(specs): sync deps checkouts"? [y / n / edit]',
  ]) {
    test(`AC-STE-907.2: COMMIT_SITE_RE matches ${JSON.stringify(site)}`, () => {
      expect(commitSiteRe().test(site)).toBe(true);
    });
  }

  for (const notSite of [
    "Approve and proceed? [y / n / edit]",
    "fire interactive [y / n / edit] prompt",
    "=== Apply? [y/N] ===",
  ]) {
    test(`AC-STE-907.2: COMMIT_SITE_RE does not match ${JSON.stringify(notSite)}`, () => {
      expect(commitSiteRe().test(notSite)).toBe(false);
    });
  }
});

const APPLY_PROMPT = 'Apply commit "chore(specs): add dep"? [y / n / edit]';

function ungatedApplyPage(title: string): { content: string; promptLine: number } {
  const lines = [
    `# ${title}`,
    "",
    "Write the manifest entry, then prompt:",
    "",
    "```",
    APPLY_PROMPT,
    "```",
    "",
  ];
  return { content: lines.join("\n"), promptLine: lines.indexOf(APPLY_PROMPT) + 1 };
}

describe("AC-STE-907.2 — an ungated Apply commit prompt is a violation", () => {
  for (const skill of ["deps", "best-practices"]) {
    test(`AC-STE-907.2: skills/${skill}/SKILL.md with an ungated Apply commit prompt → exactly 1 error at the prompt's line`, () => {
      const { content, promptLine } = ungatedApplyPage(`/${skill}`);
      const { root, cleanup } = makeFixture([{ name: skill, content }]);
      try {
        const report = runCommitProducingSkillBranchGateProbe(root);
        expect(report.violations.length).toBe(1);
        const v = report.violations[0]!;
        expect(v.file.endsWith(join("skills", skill, "SKILL.md"))).toBe(true);
        expect(v.line).toBe(promptLine);
        expect(v.severity).toBe("error");
      } finally {
        cleanup();
      }
    });
  }

  test("AC-STE-907.2: skills/spec-write/SKILL.md with an ungated `Apply commit?` → exactly 1 violation", () => {
    const content = ["# /spec-write", "", "Then ask: Apply commit? [y / n / edit]", ""].join("\n");
    const { root, cleanup } = makeFixture([{ name: "spec-write", content }]);
    try {
      const report = runCommitProducingSkillBranchGateProbe(root);
      expect(report.violations.length).toBe(1);
      expect(report.violations[0]!.line).toBe(3);
    } finally {
      cleanup();
    }
  });

  test("AC-STE-907.2: a gate on the line before the Apply commit prompt → 0 violations", () => {
    const content = [
      "# /deps",
      "",
      "Call `requireCommittableBranch` first, then prompt:",
      APPLY_PROMPT,
      "",
    ].join("\n");
    const { root, cleanup } = makeFixture([{ name: "deps", content }]);
    try {
      const report = runCommitProducingSkillBranchGateProbe(root);
      expect(report.violations).toEqual([]);
    } finally {
      cleanup();
    }
  });
});

describe("AC-STE-907.10 — an Apply commit violation names both commit-site forms", () => {
  test("AC-STE-907.10: message starts with the probe prefix and names Apply commit; reason names git commit and Apply commit", () => {
    const { content } = ungatedApplyPage("/deps");
    const { root, cleanup } = makeFixture([{ name: "deps", content }]);
    try {
      const report = runCommitProducingSkillBranchGateProbe(root);
      expect(report.violations.length).toBe(1);
      const v = report.violations[0]!;
      expect(v.message.startsWith("commit_producing_skill_branch_gate: ")).toBe(true);
      expect(v.message).toContain("Apply commit");
      expect(v.reason).toContain("git commit");
      expect(v.reason).toContain("Apply commit");
    } finally {
      cleanup();
    }
  });
});
