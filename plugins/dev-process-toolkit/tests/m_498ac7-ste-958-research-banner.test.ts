// STE-958 (M_498ac7) — the research agents show their banner directly above
// the result fence.
//
// Before: agents/spec-researcher.md and agents/deps-researcher.md showed the
// expected output as two blocks — the banner in a fence of its own, a blank
// line, then the result fence (dpt#205). A fork copying that example wrote the
// blank line and the shape probe rejected the persisted block. Here each
// agent's example is extracted exactly as written and handed to the shipped
// probe, so the example and the probe cannot drift apart again.
//
// AC coverage: AC-STE-958.1 – .4 (.5 is the named existing suites, run unedited).

import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runDepsResearchResultShapeProbe } from "../adapters/_shared/src/deps_research_result_shape";
import { runSpecResearchResultShapeProbe } from "../adapters/_shared/src/spec_research_result_shape";

const PLUGIN = join(import.meta.dir, "..");
const made: string[] = [];
afterAll(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

interface Agent {
  file: string;
  tag: string;
  result: string;
  probe: (root: string) => { violations: unknown[] };
}

const AGENTS: Agent[] = [
  { file: "agents/spec-researcher.md", tag: "spec-research-result", result: "spec-research-result.txt", probe: runSpecResearchResultShapeProbe },
  { file: "agents/deps-researcher.md", tag: "deps-research-result", result: "deps-research-result.txt", probe: runDepsResearchResultShapeProbe },
];

/** The body of the first four-backtick fence under `## Output contract`, or null. */
function outputExample(markdown: string): string | null {
  const start = markdown.indexOf("## Output contract");
  if (start < 0) return null;
  const rest = markdown.slice(start);
  const open = /^````[^\n`]*\n/m.exec(rest);
  if (open === null) return null;
  const bodyStart = open.index + open[0].length;
  const close = rest.indexOf("\n````", bodyStart - 1);
  if (close < 0) return null;
  return rest.slice(bodyStart, close + 1);
}

function probeExample(agent: Agent, example: string): unknown[] {
  const root = mkdtempSync(join(tmpdir(), "ste958-"));
  made.push(root);
  mkdirSync(join(root, ".dpt", "scratch", "x"), { recursive: true });
  writeFileSync(join(root, ".dpt", "scratch", "x", agent.result), example);
  return agent.probe(root).violations;
}

for (const agent of AGENTS) {
  describe(`${agent.file}`, () => {
    const text = readFileSync(join(PLUGIN, agent.file), "utf8");

    test("AC-STE-958.1 the output contract shows one four-backtick block: banner, then the result fence on the next line", () => {
      const example = outputExample(text);
      expect(example).not.toBeNull();
      const lines = example!.split("\n");
      const fence = lines.findIndex((l) => l === "```" + agent.tag);
      expect(fence).toBeGreaterThan(0);
      expect(lines[fence - 1]!.startsWith("> [")).toBe(true);
      expect(lines.slice(0, fence - 1).some((l) => l.startsWith("```"))).toBe(false);
    });

    test("AC-STE-958.2 the example, copied as written, passes the shipped shape probe", () => {
      const example = outputExample(text);
      expect(example).not.toBeNull();
      expect(probeExample(agent, example!)).toEqual([]);
    });

    test("AC-STE-958.3 the probe still rejects a blank line or a wrapper fence between banner and fence", () => {
      const example = outputExample(text)!;
      const lines = example.split("\n");
      const fence = lines.findIndex((l) => l === "```" + agent.tag);
      const banner = lines[fence - 1]!;
      const blank = [...lines.slice(0, fence), "", ...lines.slice(fence)].join("\n");
      const wrapped = ["```", banner, "```", "", ...lines.slice(fence)].join("\n");
      expect(probeExample(agent, blank).length).toBeGreaterThan(0);
      expect(probeExample(agent, wrapped).length).toBeGreaterThan(0);
    });
  });
}

describe("AC-STE-958.4 the probes and the parents' persistence steps are unchanged", () => {
  test("no persistence step strips or normalises a line of the block", () => {
    for (const skill of ["skills/spec-write/SKILL.md", "skills/brainstorm/SKILL.md"]) {
      const text = readFileSync(join(PLUGIN, skill), "utf8");
      expect(text).not.toMatch(/strip(?:s|ping)? the blank line|normali[sz]e the (?:blank line|banner)/i);
    }
  });
  // Review rounds: pin each parent's WHOLE persistence sentence,
  // so an added clause such as "after removing empty lines" turns this red.
  const sentence = (file: string, probe: string, tail: string): string =>
    "After the fork returns, persist the returned block decoded to `.dpt/scratch/<ulid>/" + file +
    "` — real newlines and quotes, never `\\n` or `\\\"` escapes (the deterministic gate reads it — the `" + probe +
    "` probe, not the LLM, validates its shape)" + tail + ".";
  const SENTENCES = [
    sentence("spec-research-result.txt", "spec_research_result_shape", ", exactly as the deps-research seed below does"),
    sentence("deps-research-result.txt", "deps_research_result_shape", ""),
  ];
  test("both parents carry each persistence sentence whole and unchanged", () => {
    for (const skill of ["skills/spec-write/SKILL.md", "skills/brainstorm/SKILL.md"]) {
      const text = readFileSync(join(PLUGIN, skill), "utf8");
      for (const want of SENTENCES) expect(text).toContain(want);
    }
  });
  // The probes' own rule — banner on the line directly above the fence — is pinned by
  // behaviour in AC-STE-958.3 (each probe still rejects a blank line or a wrapper fence).
});
