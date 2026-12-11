// STE-907 — the deps and best-practices skills join the commit-producing
// list, and an `Apply commit` approval prompt counts as a commit site.
//
// Rows here: live-copy mutation (AC-STE-907.3), site census (AC-STE-907.4),
// gate module path on the two pages (AC-STE-907.5), the patterns paragraph
// (AC-STE-907.7), the caller-list twins (AC-STE-907.8) and the
// classification completeness check (AC-STE-907.9), plus the fix-round-1
// doc rows (AC-STE-907.12).
//
// Every row reads live files at test time. No row pins a base SHA or a
// literal line number. Filter by AC with `bun test -t "AC-STE-907.N"`.

import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as BRANCH_GATE_MODULE from "../adapters/_shared/src/commit_producing_skill_branch_gate";
import {
  COMMIT_PRODUCING_SKILLS,
  NON_COMMIT_PRODUCING_SKILLS,
  runCommitProducingSkillBranchGateProbe,
} from "../adapters/_shared/src/commit_producing_skill_branch_gate";
import { ORDERED_UNREACHABLE_PIN, runModuleReachabilityProbe } from "../adapters/_shared/src/module_reachability";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const REPO_ROOT = join(PLUGIN_ROOT, "..", "..");
const SKILLS_DIR = join(PLUGIN_ROOT, "skills");

// The two commit-site forms as the FR spells them, kept test-local so the
// expected line of a mutated copy is not computed through the module.
const SITE_FORMS = /\bgit\s+commit\b|\bApply commit\b/;

function readSkill(skill: string): string {
  return readFileSync(join(SKILLS_DIR, skill, "SKILL.md"), "utf-8");
}

function commitSiteRe(): RegExp {
  const re = (BRANCH_GATE_MODULE as Record<string, unknown>).COMMIT_SITE_RE;
  if (!(re instanceof RegExp)) {
    throw new Error("commit_producing_skill_branch_gate does not export COMMIT_SITE_RE as a RegExp");
  }
  return re;
}

const tmpRoots: string[] = [];
afterAll(() => {
  for (const r of tmpRoots) rmSync(r, { recursive: true, force: true });
});

function fixtureWith(skill: string, content: string): string {
  const root = mkdtempSync(join(tmpdir(), "ste-907-live-copy-"));
  tmpRoots.push(root);
  const dir = join(root, "plugins", "dev-process-toolkit", "skills", skill);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), content);
  return root;
}

// -----------------------------------------------------------------------------
// AC-STE-907.3 — live-copy mutation, no base SHA.
// -----------------------------------------------------------------------------

describe("AC-STE-907.3 — removing the first gate line from a live page is caught", () => {
  for (const skill of ["deps", "best-practices"]) {
    test(`AC-STE-907.3: live skills/${skill}/SKILL.md minus its first requireCommittableBranch line → first violation at the first commit site`, () => {
      const lines = readSkill(skill).split("\n");
      const gateIdx = lines.findIndex((l) => l.includes("requireCommittableBranch"));
      expect(gateIdx).toBeGreaterThanOrEqual(0);
      const mutated = [...lines.slice(0, gateIdx), ...lines.slice(gateIdx + 1)];
      const firstSiteIdx = mutated.findIndex((l) => SITE_FORMS.test(l));
      expect(firstSiteIdx).toBeGreaterThanOrEqual(0);

      const root = fixtureWith(skill, mutated.join("\n"));
      const report = runCommitProducingSkillBranchGateProbe(root);
      expect(report.violations.length).toBeGreaterThanOrEqual(1);
      expect(report.violations[0]!.line).toBe(firstSiteIdx + 1);
    });

    test(`AC-STE-907.3: an unmutated tmpdir copy of skills/${skill}/SKILL.md → 0 violations`, () => {
      const root = fixtureWith(skill, readSkill(skill));
      expect(runCommitProducingSkillBranchGateProbe(root).violations).toEqual([]);
    });
  }
});

// -----------------------------------------------------------------------------
// AC-STE-907.4 — site census from live files.
// -----------------------------------------------------------------------------

// Listed skills whose pages hold no visible commit site: the probe certifies
// them vacuously. Follow-up: give each a visible commit-site marker.
const NO_LITERAL_SITE: ReadonlySet<string> = new Set(["setup", "spec-archive", "ship-milestone", "upgrade"]);

describe("AC-STE-907.4 — commit-site census over the listed skills", () => {
  test("AC-STE-907.4: listed skills with ≥ 1 commit site are exactly {spec-write, implement, deps, best-practices}; the rest equal NO_LITERAL_SITE", () => {
    const re = commitSiteRe();
    const withSite = new Set<string>();
    const withoutSite = new Set<string>();
    for (const skill of COMMIT_PRODUCING_SKILLS) {
      const count = readSkill(skill).split("\n").filter((l) => re.test(l)).length;
      (count >= 1 ? withSite : withoutSite).add(skill);
    }
    expect(withSite).toEqual(new Set(["spec-write", "implement", "deps", "best-practices"]));
    expect(
      withoutSite,
      `the probe certifies NO_LITERAL_SITE vacuously: ${[...NO_LITERAL_SITE].join(", ")} hold no visible commit site`,
    ).toEqual(NO_LITERAL_SITE);
  });

  test("AC-STE-907.4 guard: the probe over the live repo reports no violations", () => {
    expect(runCommitProducingSkillBranchGateProbe(REPO_ROOT).violations).toEqual([]);
  });
});

// -----------------------------------------------------------------------------
// AC-STE-907.5 — the gate call names require_committable_branch.ts.
// -----------------------------------------------------------------------------

const GATE_PATH_RE = /`requireCommittableBranch` \(`([^`]+)`\)/g;

describe("AC-STE-907.5 — both pages name the gate module, not the probe module", () => {
  for (const skill of ["deps", "best-practices"]) {
    test(`AC-STE-907.5: every module path after the requireCommittableBranch span in skills/${skill}/SKILL.md is require_committable_branch.ts`, () => {
      const paths = [...readSkill(skill).matchAll(GATE_PATH_RE)].map((m) => m[1]);
      expect(paths.length).toBeGreaterThanOrEqual(1);
      for (const p of paths) {
        expect(p).toBe("adapters/_shared/src/require_committable_branch.ts");
      }
    });

    test(`AC-STE-907.5: no line of skills/${skill}/SKILL.md names commit_producing_skill_branch_gate.ts`, () => {
      const hits = readSkill(skill)
        .split("\n")
        .filter((l) => l.includes("commit_producing_skill_branch_gate.ts"));
      expect(hits).toEqual([]);
    });
  }

  test("AC-STE-907.5 guard: live module reachability equals the shipped pin", async () => {
    const report = await runModuleReachabilityProbe(REPO_ROOT);
    expect(report.orderedUnreachable).toBe(ORDERED_UNREACHABLE_PIN);
  });
});

// -----------------------------------------------------------------------------
// AC-STE-907.7 — the patterns paragraph.
// -----------------------------------------------------------------------------

function branchGateSafetyNetParagraph(): string {
  const text = readFileSync(join(PLUGIN_ROOT, "docs", "patterns.md"), "utf-8");
  const hits = text
    .split("\n")
    .filter((l) => l.startsWith("**Read-side safety net**") && l.includes("requireCommittableBranch"));
  expect(hits.length).toBe(1);
  return hits[0]!;
}

describe("AC-STE-907.7 — the Read-side safety net paragraph in docs/patterns.md", () => {
  test("AC-STE-907.7: the paragraph no longer says the test references both requireCommittableBranch and STE-228", () => {
    expect(branchGateSafetyNetParagraph()).not.toContain("references both");
  });

  test("AC-STE-907.7: the paragraph names both commit-site forms", () => {
    const para = branchGateSafetyNetParagraph();
    expect(para).toContain("git commit");
    expect(para).toContain("Apply commit");
  });

  test("AC-STE-907.7: the sentence naming the STE-228 anchor limits it to skills with a row in the canonical table", () => {
    const sentences = branchGateSafetyNetParagraph()
      .split(/(?<=\.)\s+/)
      .filter((s) => s.includes("STE-228"));
    expect(sentences.length).toBeGreaterThanOrEqual(1);
    expect(sentences.some((s) => /\bonly\b/.test(s) && /\brow\b/.test(s) && /canonical[- ]table|canonical branch-name table/.test(s))).toBe(true);
  });
});

// -----------------------------------------------------------------------------
// AC-STE-907.8 — caller-list twins.
// -----------------------------------------------------------------------------

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function namesSkill(line: string, skill: string): boolean {
  return new RegExp(`/${escapeRe(skill)}(?![\\w-])`).test(line);
}

const TWINS: { label: string; file: string; pick: (l: string) => boolean }[] = [
  {
    label: "skills/setup/SKILL.md `called before staging by` line",
    file: join(PLUGIN_ROOT, "skills", "setup", "SKILL.md"),
    pick: (l) => l.includes("called before staging by"),
  },
  {
    label: "docs/setup-tracker-mode.md `**Consumer scope` line",
    file: join(PLUGIN_ROOT, "docs", "setup-tracker-mode.md"),
    pick: (l) => l.startsWith("**Consumer scope"),
  },
];

describe("AC-STE-907.8 — both caller lists name every listed skill but implement", () => {
  for (const twin of TWINS) {
    test(`AC-STE-907.8: ${twin.label} names /<skill> for every COMMIT_PRODUCING_SKILLS entry except implement`, () => {
      const lines = readFileSync(twin.file, "utf-8").split("\n").filter(twin.pick);
      expect(lines.length).toBe(1);
      const missing = COMMIT_PRODUCING_SKILLS.filter((s) => s !== "implement").filter((s) => !namesSkill(lines[0]!, s));
      expect(missing).toEqual([]);
    });
  }
});

// -----------------------------------------------------------------------------
// AC-STE-907.9 — every skill directory is classified exactly once.
// -----------------------------------------------------------------------------

// Skills that never commit and carry no prose that would trip the probe.
const NEVER_COMMITS: ReadonlySet<string> = new Set([
  "brainstorm",
  "debug",
  "deliver",
  "doc-review", // Amended by AC-STE-935.11: writes only its ignored page, never commits
  "docs",
  "setup-template",
  "simplify",
  "spec-review",
  "tdd",
  "visual-check",
]);

// Skills that commit but call no branch gate today. A follow-up ticket is
// filed for each: it gives the skill a branch gate, then moves it to
// COMMIT_PRODUCING_SKILLS.
const KNOWN_UNGATED_COMMITTERS: ReadonlySet<string> = new Set([
  // /pr commits with no branch gate: follow-up STE-911.
  "pr",
  // skills/video/SKILL.md commits through `video_commit_nudge.ts --commit`
  // with no branch gate: follow-up STE-911.
  "video",
  // gate-check's SKILL `--cleanup-stale-locks` deletes stale locks in a
  // single commit with no branch gate: follow-up STE-912.
  "gate-check",
]);

// AC-STE-941.8 — skills that refuse on a protected branch and never create one.
// Read through the namespace import, so a missing export fails at an assertion.
const SELF_GATED_COMMITTERS: readonly string[] =
  ((BRANCH_GATE_MODULE as Record<string, unknown>).SELF_GATED_COMMITTERS as readonly string[] | undefined) ?? [];

describe("AC-STE-907.9 — classification completeness over skills/", () => {
  const sets: [string, ReadonlySet<string>][] = [
    ["COMMIT_PRODUCING_SKILLS", new Set(COMMIT_PRODUCING_SKILLS)],
    ["NON_COMMIT_PRODUCING_SKILLS", new Set(NON_COMMIT_PRODUCING_SKILLS)],
    ["SELF_GATED_COMMITTERS", new Set(SELF_GATED_COMMITTERS)], // Amended by AC-STE-941.8: a fifth set
    ["NEVER_COMMITS", NEVER_COMMITS],
    ["KNOWN_UNGATED_COMMITTERS", KNOWN_UNGATED_COMMITTERS],
  ];

  test("AC-STE-907.9: every directory under skills/ is in exactly one of the five sets", () => { // Amended by AC-STE-941.8: four sets -> five
    const dirs = readdirSync(SKILLS_DIR).filter((d) => statSync(join(SKILLS_DIR, d)).isDirectory());
    expect(dirs.length).toBeGreaterThan(0);
    const misclassified = dirs
      .map((d) => ({ dir: d, in: sets.filter(([, s]) => s.has(d)).map(([n]) => n) }))
      .filter((x) => x.in.length !== 1);
    expect(misclassified).toEqual([]);
  });

  test("AC-STE-907.9: the five sets are pairwise disjoint", () => { // Amended by AC-STE-941.8: four sets -> five
    const overlaps: string[] = [];
    for (let i = 0; i < sets.length; i++) {
      for (let j = i + 1; j < sets.length; j++) {
        for (const s of sets[i]![1]) {
          if (sets[j]![1].has(s)) overlaps.push(`${s} in ${sets[i]![0]} and ${sets[j]![0]}`);
        }
      }
    }
    expect(overlaps).toEqual([]);
  });

  test("AC-STE-907.9: pr is not on NON_COMMIT_PRODUCING_SKILLS", () => {
    expect(NON_COMMIT_PRODUCING_SKILLS).not.toContain("pr");
    expect(existsSync(join(SKILLS_DIR, "pr", "SKILL.md"))).toBe(true);
  });
});

// -----------------------------------------------------------------------------
// AC-STE-907.12 — fix round 1 docs: the workflow-overview caller cell and the
// Consumer-scope paragraph.
// -----------------------------------------------------------------------------

function consumerScopeParagraph(): string {
  const hits = readFileSync(join(PLUGIN_ROOT, "docs", "setup-tracker-mode.md"), "utf-8")
    .split("\n")
    .filter((l) => l.startsWith("**Consumer scope"));
  expect(hits.length).toBe(1);
  return hits[0]!;
}

describe("AC-STE-907.12 — fix round 1 docs", () => {
  test("AC-STE-907.12: docs/workflow-overview.md requireCommittableBranch row lists ship/archive/setup/spec-write/deps/best-practices/upgrade", () => {
    const rows = readFileSync(join(PLUGIN_ROOT, "docs", "workflow-overview.md"), "utf-8")
      .split("\n")
      .filter((l) => l.startsWith("| requireCommittableBranch (STE-228) |"));
    expect(rows.length).toBe(1);
    const cells = rows[0]!.split("|").map((c) => c.trim());
    expect(cells[2]).toBe("ship/archive/setup/spec-write/deps/best-practices/upgrade");
  });

  test("AC-STE-907.12: the Consumer-scope read-only list no longer names /pr", () => {
    const m = consumerScopeParagraph().match(/read-only skills \(([^)]*)\)/);
    expect(m).not.toBeNull();
    expect(m![1]!.length).toBeGreaterThan(0);
    expect(namesSkill(m![1]!, "pr")).toBe(false);
  });

  test("AC-STE-907.12: the Consumer-scope paragraph says /pr, /video and /gate-check --cleanup-stale-locks commit with no branch gate", () => {
    const sentences = consumerScopeParagraph()
      .split(/(?<=\.)\s+/)
      .filter(
        (s) =>
          namesSkill(s, "pr") &&
          namesSkill(s, "video") &&
          s.includes("/gate-check --cleanup-stale-locks") &&
          /\bno branch gate\b/.test(s),
      );
    expect(sentences.length).toBeGreaterThanOrEqual(1);
  });

  test("AC-STE-907.12: docs/implement-reference.md read-only-with-respect-to-the-branch sentence no longer names /pr", () => {
    const sentences = implementReferenceReadOnlyLine()
      .split(/(?<=\.)\s+/)
      .filter((s) => s.includes("read-only with respect to the branch"));
    expect(sentences.length).toBe(1);
    expect(namesSkill(sentences[0]!, "tdd")).toBe(true);
    expect(namesSkill(sentences[0]!, "pr")).toBe(false);
  });

  test("AC-STE-907.12: docs/implement-reference.md read-only line says /pr, /video and /gate-check --cleanup-stale-locks commit with no branch gate", () => {
    const sentences = implementReferenceReadOnlyLine()
      .split(/(?<=\.)\s+/)
      .filter(
        (s) =>
          namesSkill(s, "pr") &&
          namesSkill(s, "video") &&
          s.includes("/gate-check --cleanup-stale-locks") &&
          /\bno branch gate\b/.test(s),
      );
    expect(sentences.length).toBeGreaterThanOrEqual(1);
  });
});

function implementReferenceReadOnlyLine(): string {
  const hits = readFileSync(join(PLUGIN_ROOT, "docs", "implement-reference.md"), "utf-8")
    .split("\n")
    .filter((l) => l.includes("read-only with respect to the branch"));
  expect(hits.length).toBe(1);
  return hits[0]!;
}

// -----------------------------------------------------------------------------
// AC-STE-907.13 — fix round 2 follow-up ids: the KNOWN_UNGATED_COMMITTERS
// comments and the FR Notes name the filed tickets, not "filed".
// -----------------------------------------------------------------------------

// Built from pieces so this file's own source does not carry the phrase.
const FILED_NEEDLE = "Follow-up" + " filed";

function ownSource(): string {
  return readFileSync(import.meta.path, "utf-8");
}

/** The contiguous `//` comment lines directly above `"<member>",` inside the set literal. */
function commentAboveMember(member: string): string {
  const lines = ownSource().split("\n");
  const start = lines.findIndex((l) => l.startsWith("const KNOWN_UNGATED_COMMITTERS"));
  expect(start).toBeGreaterThanOrEqual(0);
  const end = lines.findIndex((l, i) => i > start && l.trim() === "]);");
  expect(end).toBeGreaterThan(start);
  const at = lines.findIndex((l, i) => i > start && i < end && l.trim() === `"${member}",`);
  expect(at).toBeGreaterThan(start);
  const comment: string[] = [];
  for (let i = at - 1; i > start && lines[i]!.trim().startsWith("//"); i--) {
    comment.unshift(lines[i]!.trim().replace(/^\/\/\s?/, ""));
  }
  expect(comment.length).toBeGreaterThan(0);
  return comment.join(" ");
}

function fr907Notes(): string {
  const text = readFileSync(join(REPO_ROOT, "specs", "frs", "archive", "STE-907.md"), "utf-8");
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.trim() === "## Notes");
  expect(start).toBeGreaterThanOrEqual(0);
  const rel = lines.slice(start + 1).findIndex((l) => l.startsWith("## "));
  const body = rel === -1 ? lines.slice(start + 1) : lines.slice(start + 1, start + 1 + rel);
  return body.join("\n").trim();
}

function notesClauses(): string[] {
  return fr907Notes().split(/[.;]\s+|\n+/).map((s) => s.trim()).filter((s) => s.length > 0);
}

describe("AC-STE-907.13 — fix round 2 follow-up ids", () => {
  test("AC-STE-907.13: the comment above \"pr\" names follow-up STE-911", () => {
    expect(commentAboveMember("pr")).toMatch(/\bfollow-up STE-911\b/i);
  });

  test("AC-STE-907.13: the comment above \"video\" names follow-up STE-911", () => {
    expect(commentAboveMember("video")).toMatch(/\bfollow-up STE-911\b/i);
  });

  test("AC-STE-907.13: the comment above \"gate-check\" names follow-up STE-912", () => {
    expect(commentAboveMember("gate-check")).toMatch(/\bfollow-up STE-912\b/i);
  });

  test("AC-STE-907.13: this test file does not contain the filed-follow-up phrase", () => {
    expect(ownSource().includes(FILED_NEEDLE)).toBe(false);
  });

  test("AC-STE-907.13: the STE-907 Notes do not contain the filed-follow-up phrase", () => {
    expect(fr907Notes().includes(FILED_NEEDLE)).toBe(false);
  });

  test("AC-STE-907.13: the Notes name STE-911 for pr and video", () => {
    const hits = notesClauses().filter(
      (s) => s.includes("STE-911") && /(^|[\s/(])pr\b/.test(s) && /\bvideo\b/.test(s),
    );
    expect(hits.length).toBeGreaterThanOrEqual(1);
  });

  test("AC-STE-907.13: the Notes name STE-912 for the gate-check cleanup commit", () => {
    const hits = notesClauses().filter(
      (s) => s.includes("STE-912") && /\bgate-check\b/.test(s) && /\bcleanup\b/.test(s),
    );
    expect(hits.length).toBeGreaterThanOrEqual(1);
  });

  test("AC-STE-907.13: the STE-907 Notes stay within 60 words", () => {
    const words = fr907Notes().split(/\s+/).filter((w) => w.length > 0);
    expect(words.length).toBeLessThanOrEqual(60);
  });
});

// -----------------------------------------------------------------------------
// AC-STE-941.8 — SELF_GATED_COMMITTERS earns its membership.
// -----------------------------------------------------------------------------

describe("AC-STE-941.8 — SELF_GATED_COMMITTERS: refuses on a protected branch, never creates a branch", () => {
  test("the source module exports the set, holding only merge", () => {
    expect((BRANCH_GATE_MODULE as Record<string, unknown>).SELF_GATED_COMMITTERS).toEqual(["merge"]);
  });

  test("the set is disjoint from COMMIT_PRODUCING_SKILLS and NON_COMMIT_PRODUCING_SKILLS", () => {
    const others = new Set([...COMMIT_PRODUCING_SKILLS, ...NON_COMMIT_PRODUCING_SKILLS]);
    expect(SELF_GATED_COMMITTERS.length).toBeGreaterThan(0);
    expect(SELF_GATED_COMMITTERS.filter((s) => others.has(s))).toEqual([]);
  });

  test("[review 9] no member's SKILL.md creates a branch or calls requireCommittableBranch", () => {
    expect(SELF_GATED_COMMITTERS.length).toBeGreaterThan(0);
    const creates: string[] = [];
    for (const skill of SELF_GATED_COMMITTERS) {
      const text = readFileSync(join(SKILLS_DIR, skill, "SKILL.md"), "utf-8");
      for (const line of text.split("\n")) {
        if (/git (switch|checkout) (-c|-C|-b|-B|--create|--orphan)\b|git branch (?!--show-current|--list|-a\b|-r\b|-v\b)[A-Za-z<]|git worktree add (-b|-B)\b|requireCommittableBranch/.test(line)) {
          creates.push(`${skill}: ${line.trim()}`);
        }
      }
    }
    expect(creates).toEqual([]);
  });

  test("every member's SKILL.md runs the merge_skill.ts preflight front door before its first commit site", () => {
    // The preflight's refusal on main, master and every remote's default
    // branch is AC-STE-941.1's test in m_958969-ste-941-merge-skill.test.ts.
    expect(SELF_GATED_COMMITTERS.length).toBeGreaterThan(0);
    const late: string[] = [];
    for (const skill of SELF_GATED_COMMITTERS) {
      const lines = readFileSync(join(SKILLS_DIR, skill, "SKILL.md"), "utf-8").split("\n");
      const preflight = lines.findIndex((l) => /merge_skill\.ts preflight\b/.test(l));
      const commit = lines.findIndex((l) => SITE_FORMS.test(l));
      if (preflight === -1 || commit === -1 || preflight >= commit) late.push(`${skill}: preflight ${preflight}, commit site ${commit}`);
    }
    expect(late).toEqual([]);
  });
});
