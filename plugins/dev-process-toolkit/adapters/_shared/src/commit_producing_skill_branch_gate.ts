// commit_producing_skill_branch_gate (STE-228 AC-STE-228.9) — a branch-gate
// check module. No numbered /gate-check entry registers it, so /gate-check
// does not run it (STE-648); the branch-gate tests call it. Severity: error.
//
// Reads the SKILL.md of every skill in `COMMIT_PRODUCING_SKILLS` and flags
// each commit site that no `requireCommittableBranch` mention precedes (in
// document order). A commit site is either form (STE-907): a `git commit`
// reference (prose, inline code or a fenced block) or an
// `Apply commit ...? [y / n / edit]` approval prompt.
//
// Skills in `NON_COMMIT_PRODUCING_SKILLS` are skipped even when their
// SKILL.md mentions a commit site in prose. That list means "never
// commits", not "produces no VCS writes": retro, for one, writes
// `specs/settings.yaml` on approval but leaves the commit to the operator.
//
// Sibling module: `auto_approve_marker.ts` (M59 / STE-226), the
// prompt-bearing-spawn marker check.

import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

export type Severity = "error" | "warning";

export interface CommitProducingSkillBranchGateViolation {
  file: string;
  line: number;
  reason: string;
  note: string;
  message: string;
  severity: Severity;
}

export interface CommitProducingSkillBranchGateReport {
  violations: CommitProducingSkillBranchGateViolation[];
}

const PROBE_ID = "commit_producing_skill_branch_gate";

/**
 * Canonical commit-producing skill list (STE-228). Single source of
 * truth — imported by the doc-conformance and probe tests so a future
 * skill addition only edits one file.
 */
export const COMMIT_PRODUCING_SKILLS: readonly string[] = [
  "setup",
  "spec-write",
  "spec-archive",
  "ship-milestone",
  "implement",
  "upgrade",
  "deps",
  "best-practices",
];

/**
 * Skills that never commit (STE-229 AC-STE-229.10), so they are exempt
 * from the `requireCommittableBranch` contract. "Never commits" is not
 * "produces no VCS writes": retro writes `specs/settings.yaml` on
 * approval. The check skips these SKILL.md files unconditionally.
 *
 * Disjointness invariant: this list MUST NOT overlap with
 * `COMMIT_PRODUCING_SKILLS`. The `branch-gate-probe.test.ts` suite
 * asserts the disjointness so a future drift surfaces deterministically.
 */
export const NON_COMMIT_PRODUCING_SKILLS: readonly string[] = [
  "report-issue",
  "spec-research",
  "deps-research",
  "spec-review-audit",
  "tdd-write-test",
  "tdd-implement",
  "tdd-refactor",
  "tdd-spec-review",
  "retro",
];

/**
 * Skills that refuse on a protected branch themselves and never create a
 * branch (STE-941 AC-STE-941.8). Each member's SKILL.md runs the
 * `merge_skill.ts preflight` front door before its first commit site.
 * Disjoint from `COMMIT_PRODUCING_SKILLS` and `NON_COMMIT_PRODUCING_SKILLS`.
 */
export const SELF_GATED_COMMITTERS: readonly string[] = ["merge"];

// The gate symbol skills must reference (bare, in backticks, or in a
// fenced block) before any commit site (`git commit` or `Apply commit`).
// We match the literal identifier anywhere on the line.
const GATE_RE = /requireCommittableBranch/;

/**
 * Commit-site matcher (STE-907), both forms: a `git commit` reference
 * (prose, inline code or a fenced block) and an `Apply commit ...?
 * [y / n / edit]` approval prompt, used by skills that commit through the
 * shared prompt instead of a literal `git commit`.
 */
export const COMMIT_SITE_RE = /\bgit\s+commit\b|\bApply commit\b/;

// How the message and reason name a commit site: both forms, always.
const COMMIT_SITE = "commit site (`git commit` or `Apply commit`)";

function buildMessage(relFile: string, line: number): string {
  return [
    `${PROBE_ID}: ${relFile}:${line} — ` +
      `${COMMIT_SITE} is not preceded (in document order) by a ` +
      `documented call to \`requireCommittableBranch\`.`,
    `Remedy: add a step that calls \`requireCommittableBranch({ ... })\` ` +
      `before this commit site (STE-228 AC-STE-228.9). The gate refuses ` +
      `commits on protected trunk branches when the Conventional Commits ` +
      `type is not in the trunk-OK allowlist; without a preceding call, ` +
      `the skill can land a commit directly on \`main\` and the subsequent ` +
      `push will be rejected by branch protection.`,
    `Context: file=${relFile}, probe=${PROBE_ID}, severity=error`,
  ].join("\n");
}

/**
 * Scan a single SKILL.md document. Returns one violation per commit site
 * (`git commit` or `Apply commit`) with no preceding
 * `requireCommittableBranch` mention in document order.
 */
function scanSkillFile(
  absPath: string,
  projectRoot: string,
): CommitProducingSkillBranchGateViolation[] {
  if (!existsSync(absPath)) return [];
  let content: string;
  try {
    content = readFileSync(absPath, "utf-8");
  } catch {
    return [];
  }
  const rel = relative(projectRoot, absPath);
  const lines = content.split("\n");
  const violations: CommitProducingSkillBranchGateViolation[] = [];
  let gateSeen = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (GATE_RE.test(line)) {
      gateSeen = true;
      // A line might mention both — but per the document-order rule,
      // a gate-then-commit on the same line still satisfies the
      // invariant for this commit reference and any subsequent one.
    }
    if (COMMIT_SITE_RE.test(line) && !gateSeen) {
      const lineNo = i + 1;
      const reason =
        `${COMMIT_SITE} not preceded by a call to ` +
        `\`requireCommittableBranch\``;
      violations.push({
        file: absPath,
        line: lineNo,
        reason,
        note: `${rel}:${lineNo} — ${reason}`,
        message: buildMessage(rel, lineNo),
        severity: "error",
      });
    }
  }
  return violations;
}

/**
 * Run the check over a project root. Sync — the test fixture creates a
 * tmpdir with a couple of small SKILL.md files; no async I/O is
 * justified.
 *
 * The project root layout the check expects:
 *
 *   <root>/plugins/dev-process-toolkit/skills/<skill>/SKILL.md
 *
 * Skills outside the canonical commit-producing list are ignored. A
 * skill directory that does not contain a SKILL.md is silently skipped
 * (this is a doc-conformance check, not a structural one).
 */
export function runCommitProducingSkillBranchGateProbe(
  projectRoot: string,
): CommitProducingSkillBranchGateReport {
  const skillsDir = join(
    projectRoot,
    "plugins",
    "dev-process-toolkit",
    "skills",
  );
  const violations: CommitProducingSkillBranchGateViolation[] = [];
  if (!existsSync(skillsDir)) return { violations };
  const exempt = new Set(NON_COMMIT_PRODUCING_SKILLS);
  for (const skill of COMMIT_PRODUCING_SKILLS) {
    if (exempt.has(skill)) continue;
    const skillMd = join(skillsDir, skill, "SKILL.md");
    violations.push(...scanSkillFile(skillMd, projectRoot));
  }
  return { violations };
}
