// STE-923: fork agent prefix. Covers AC-STE-923.1, AC-STE-923.2, AC-STE-923.3 and AC-STE-923.4.

import { afterEach, describe, expect, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  agentStemOf,
  parseFrontmatterFields,
  pluginAgentName,
} from "../adapters/_shared/src/tdd_probe_helpers";
import { runTddOrchestratorIntegrityProbe } from "../adapters/_shared/src/tdd_orchestrator_integrity";
import { runTddSpecReviewerInvariantsProbe } from "../adapters/_shared/src/tdd_spec_reviewer_invariants";
import { runDepsResearcherInvariantsProbe } from "../adapters/_shared/src/deps_researcher_invariants";
import { runAuditFixLoopPatternInvariantsProbe } from "../adapters/_shared/src/audit_fix_loop_pattern";

// STE-923 — fork skills name their agent with the plugin prefix.
//
// A bare `agent: <stem>` in a plugin skill is not matched to the plugin's
// agent by the harness, so the fork ran as general-purpose with every tool.
// The seven fork skills must declare `agent: dev-process-toolkit:<stem>`.

const PREFIX = "dev-process-toolkit";
const pluginDir = join(import.meta.dir, "..");
const skillsDir = join(pluginDir, "skills");
const agentsDir = join(pluginDir, "agents");

const FORK_PAIRS: ReadonlyArray<{ skill: string; stem: string }> = [
  { skill: "tdd-write-test", stem: "tdd-test-writer" },
  { skill: "tdd-implement", stem: "tdd-implementer" },
  { skill: "tdd-refactor", stem: "tdd-refactorer" },
  { skill: "tdd-spec-review", stem: "tdd-spec-reviewer" },
  { skill: "spec-research", stem: "spec-researcher" },
  { skill: "deps-research", stem: "deps-researcher" },
  { skill: "spec-review-audit", stem: "spec-reviewer" },
];

const AGENT_STEMS = readdirSync(agentsDir)
  .filter((f) => f.endsWith(".md"))
  .map((f) => f.slice(0, -3));

function readFm(skill: string, base = skillsDir): Record<string, string> {
  return parseFrontmatterFields(readFileSync(join(base, skill, "SKILL.md"), "utf-8"));
}

// ---------------------------------------------------------------------------
// Temp tree copied from the shipped plugin (skills/ + agents/).
// ---------------------------------------------------------------------------

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function copyPluginTree(): { root: string; skills: string; agents: string } {
  const root = mkdtempSync(join(tmpdir(), "fork-agent-prefix-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const base = join(root, "plugins", "dev-process-toolkit");
  const skills = join(base, "skills");
  const agents = join(base, "agents");
  cpSync(skillsDir, skills, { recursive: true });
  cpSync(agentsDir, agents, { recursive: true });
  return { root, skills, agents };
}

function setAgent(skills: string, skill: string, value: string): void {
  const p = join(skills, skill, "SKILL.md");
  const body = readFileSync(p, "utf-8");
  const next = body.replace(/^agent:.*$/m, `agent: ${value}`);
  if (next === body && !body.includes(`agent: ${value}`)) {
    throw new Error(`fixture: no agent: line in ${p}`);
  }
  writeFileSync(p, next);
}

/** Copy the plugin and put every fork pair on the prefixed form. */
function prefixedTree(): { root: string; skills: string; agents: string } {
  const t = copyPluginTree();
  for (const { skill, stem } of FORK_PAIRS) setAgent(t.skills, skill, `${PREFIX}:${stem}`);
  return t;
}

// ---------------------------------------------------------------------------
// Helpers named by the Technical Design.
// ---------------------------------------------------------------------------

describe("STE-923 helpers — pluginAgentName / agentStemOf", () => {
  test("pluginAgentName prefixes the stem with the plugin name", () => {
    expect(pluginAgentName("spec-researcher")).toBe(
      "dev-process-toolkit:spec-researcher",
    );
  });

  test("agentStemOf returns the stem of a prefixed value", () => {
    expect(agentStemOf("dev-process-toolkit:tdd-implementer")).toBe(
      "tdd-implementer",
    );
  });

  test("agentStemOf returns no stem for a bare value", () => {
    expect(agentStemOf("tdd-implementer")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// AC-STE-923.1 — the shipped fork skills declare the prefixed form.
// ---------------------------------------------------------------------------

describe("AC-STE-923.1 — shipped fork skills name their agent with the plugin prefix", () => {
  for (const { skill, stem } of FORK_PAIRS) {
    test(`${skill} declares agent: ${PREFIX}:${stem}`, () => {
      const fm = readFm(skill);
      expect(fm.context).toBe("fork");
      expect(fm.agent).toBe(`${PREFIX}:${stem}`);
      expect(existsSync(join(agentsDir, `${stem}.md`))).toBe(true);
    });
  }

  test("no context: fork skill carries a bare agent: value", () => {
    const bare: string[] = [];
    for (const dir of readdirSync(skillsDir)) {
      const p = join(skillsDir, dir, "SKILL.md");
      if (!existsSync(p)) continue;
      const fm = readFm(dir);
      if (fm.context !== "fork") continue;
      if (!(fm.agent ?? "").startsWith(`${PREFIX}:`)) bare.push(`${dir}: ${fm.agent ?? "<absent>"}`);
    }
    expect(bare).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// AC-STE-923.2 — probes #39 / #50 / #51 / #54: three rows each.
// ---------------------------------------------------------------------------

interface ProbeCase {
  label: string;
  run: (root: string) => Promise<{ violations: Array<{ note: string; message: string }> }>;
  skill: string;
  stem: string;
}

const PROBES: ReadonlyArray<ProbeCase> = [
  { label: "#39 tdd-orchestrator-integrity", run: runTddOrchestratorIntegrityProbe, skill: "tdd-write-test", stem: "tdd-test-writer" },
  { label: "#50 tdd_spec_reviewer_subagent_invariants", run: runTddSpecReviewerInvariantsProbe, skill: "tdd-spec-review", stem: "tdd-spec-reviewer" },
  { label: "#51 deps_researcher_subagent_invariants", run: runDepsResearcherInvariantsProbe, skill: "deps-research", stem: "deps-researcher" },
  { label: "#54 audit_fix_loop_pattern_invariants", run: runAuditFixLoopPatternInvariantsProbe, skill: "spec-review-audit", stem: "spec-reviewer" },
];

describe("AC-STE-923.2 — fork probes accept only the prefixed agent name", () => {
  for (const p of PROBES) {
    const expected = `${PREFIX}:${p.stem}`;

    test(`${p.label} passes on the prefixed form`, async () => {
      const t = prefixedTree();
      const r = await p.run(t.root);
      expect(r.violations.map((v) => v.note)).toEqual([]);
    });

    test(`${p.label} fails on the bare form, naming ${expected}`, async () => {
      const t = prefixedTree();
      setAgent(t.skills, p.skill, p.stem);
      const r = await p.run(t.root);
      const hits = r.violations.filter((v) => v.note.includes(`skills/${p.skill}/SKILL.md`));
      expect(hits.length).toBeGreaterThan(0);
      expect(hits.some((v) => v.note.includes(expected))).toBe(true);
    });

    test(`${p.label} fails on a prefixed name with no agent file, naming ${expected}`, async () => {
      const t = prefixedTree();
      setAgent(t.skills, p.skill, `${PREFIX}:ghost-agent`);
      const r = await p.run(t.root);
      const hits = r.violations.filter((v) => v.note.includes(`skills/${p.skill}/SKILL.md`));
      expect(hits.length).toBeGreaterThan(0);
      expect(hits.some((v) => v.note.includes(expected))).toBe(true);
    });

    // Technical Design: each probe compares `agent:` against
    // pluginAgentName(expected), so a prefixed name that resolves to a
    // different, existing agent is refused too.
    test(`${p.label} fails on a prefixed name of another existing agent, naming ${expected}`, async () => {
      const t = prefixedTree();
      const other = p.stem === "tdd-implementer" ? "tdd-refactorer" : "tdd-implementer";
      setAgent(t.skills, p.skill, `${PREFIX}:${other}`);
      const r = await p.run(t.root);
      const hits = r.violations.filter((v) => v.note.includes(`skills/${p.skill}/SKILL.md`));
      expect(hits.length).toBeGreaterThan(0);
      expect(hits.some((v) => v.note.includes(expected))).toBe(true);
    });
  }
});

// ---------------------------------------------------------------------------
// AC-STE-923.3 — sweep over every skills/*/SKILL.md with context: fork.
// ---------------------------------------------------------------------------

interface SweepFinding {
  skill: string;
  reason: "not-prefixed" | "unresolved";
  value: string;
}

function sweepForkAgents(skills: string, agents: string): { forks: number; findings: SweepFinding[] } {
  const findings: SweepFinding[] = [];
  let forks = 0;
  for (const dir of readdirSync(skills).sort()) {
    const p = join(skills, dir, "SKILL.md");
    if (!existsSync(p)) continue;
    const fm = parseFrontmatterFields(readFileSync(p, "utf-8"));
    if (fm.context !== "fork") continue;
    forks++;
    const value = fm.agent ?? "";
    const stem = agentStemOf(value);
    if (!stem) {
      findings.push({ skill: dir, reason: "not-prefixed", value });
    } else if (!existsSync(join(agents, `${stem}.md`))) {
      findings.push({ skill: dir, reason: "unresolved", value });
    }
  }
  return { forks, findings };
}

describe("AC-STE-923.3 — fork-agent sweep", () => {
  test("passes on the shipped tree (seven fork skills, zero findings)", () => {
    const r = sweepForkAgents(skillsDir, agentsDir);
    expect(r.forks).toBe(7);
    expect(r.findings).toEqual([]);
  });

  test("fails on a planted bare agent: value", () => {
    const t = prefixedTree();
    setAgent(t.skills, "spec-research", "spec-researcher");
    const r = sweepForkAgents(t.skills, t.agents);
    expect(r.findings).toEqual([
      { skill: "spec-research", reason: "not-prefixed", value: "spec-researcher" },
    ]);
  });

  test("fails on a prefixed value whose stem has no agents/<stem>.md", () => {
    const t = prefixedTree();
    setAgent(t.skills, "spec-research", `${PREFIX}:ghost-agent`);
    const r = sweepForkAgents(t.skills, t.agents);
    expect(r.findings).toEqual([
      { skill: "spec-research", reason: "unresolved", value: `${PREFIX}:ghost-agent` },
    ]);
  });
});

// ---------------------------------------------------------------------------
// AC-STE-923.4 — docs show the prefixed form for a plugin agent.
// ---------------------------------------------------------------------------

const DOCS = [
  join(pluginDir, "docs", "patterns.md"),
  join(pluginDir, "skills", "spec-review", "SKILL.md"),
  join(pluginDir, "docs", "skill-anatomy.md"),
];

function bareAgentMentions(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/agent:\s+([A-Za-z0-9_:-]+)/g)) {
    const v = m[1]!;
    if (AGENT_STEMS.includes(v)) out.push(m[0]);
  }
  return out;
}

describe("AC-STE-923.4 — docs show the prefixed plugin agent name", () => {
  for (const doc of DOCS) {
    const rel = doc.slice(pluginDir.length + 1);

    test(`${rel} shows agent: ${PREFIX}:<stem>`, () => {
      const text = readFileSync(doc, "utf-8");
      expect(text).toMatch(new RegExp(`agent: ${PREFIX}:(${AGENT_STEMS.join("|")})\\b`));
    });

    test(`${rel} shows no bare plugin agent name`, () => {
      expect(bareAgentMentions(readFileSync(doc, "utf-8"))).toEqual([]);
    });
  }

  // Spec-review drift fix: a probe's Remedy text and the /gate-check probe
  // catalogue told the operator to write the bare name while the probe refused
  // it. Every shipped surface — prose AND probe source — is swept, not only the
  // three docs above.
  test("no shipped skill, doc, agent or probe source names a plugin agent bare", () => {
    const hits: string[] = [];
    const walk = (dir: string): void => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(md|ts)$/.test(e.name) && !/\.test\.ts$/.test(e.name)) {
          for (const m of bareAgentMentions(readFileSync(p, "utf-8"))) hits.push(`${p.slice(pluginDir.length + 1)}: ${m}`);
        }
      }
    };
    for (const d of ["skills", "docs", "agents", join("adapters", "_shared", "src")]) walk(join(pluginDir, d));
    expect(hits).toEqual([]);
  });

  test("skill-anatomy.md states a plugin skill must prefix its plugin's agent name", () => {
    const text = readFileSync(join(pluginDir, "docs", "skill-anatomy.md"), "utf-8");
    const sentences = text.split(/(?<=[.!?])\s+|\n\n/);
    const stating = sentences.filter(
      (s) => /plugin skill/i.test(s) && /\bmust\b/i.test(s) && /prefix/i.test(s),
    );
    expect(stating.length).toBeGreaterThan(0);
  });
});
