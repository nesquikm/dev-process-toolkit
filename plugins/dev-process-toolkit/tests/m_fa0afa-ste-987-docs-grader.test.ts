// STE-987 — the docs, the known-id sentence and the live grader's message.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { gradeBundle, type LiveBundle as GradedBundle } from "../adapters/_shared/src/shared_tracker_live_grader";
import { isLinearKnowingTool } from "../adapters/_shared/src/tracker_answer";
import { buildPassingBundle, type Tracker } from "./_live_bundle_fixtures";

const PLUGIN = join(import.meta.dir, "..");
const REPO = join(PLUGIN, "..", "..");
const read = (...p: string[]): string => readFileSync(join(...p), "utf-8");

describe("AC-STE-987.10 — the docs name both servers' tools", () => {
  const section = (): string => {
    const text = read(PLUGIN, "docs", "setup-reference.md");
    const start = text.indexOf("### Repoint preconditions");
    expect(start).toBeGreaterThan(-1);
    const end = text.indexOf("\n## ", start);
    return text.slice(start, end);
  };

  test("§ Repoint preconditions no longer says the renamed server cannot be read", () => {
    expect(section()).not.toMatch(/cannot read the project and status lists/i);
  });

  for (const tool of ["list_projects", "ListProjects", "list_milestones", "list_issue_statuses", "RetrieveEntities", "issueStates"]) {
    test(`§ Repoint preconditions names ${tool}`, () => {
      expect(section()).toContain(tool);
    });
  }

  test("§ Repoint preconditions says how pages are handed over: one file, a JSON array, every page", () => {
    const s = section();
    expect(s).toMatch(/JSON array/i);
    expect(s).toMatch(/one file (holds|with) (every|all)/i);
  });

  /** The blank-line-delimited block around the line that holds `anchor`. */
  const block = (file: string[], anchor: RegExp): string => {
    const found = read(PLUGIN, ...file).split(/\n\s*\n/).filter((b) => anchor.test(b));
    expect(found.length, `a block holding ${anchor}`).toBeGreaterThan(0);
    return found.join("\n\n");
  };

  for (const [file, anchor, renamed] of [
    [["docs", "tracker-adapters.md"], /mcp__linear__save_issue/, /\b(CreateIssue|UpdateIssue)\b/],
    [["docs", "tracker-adapters.md"], /save_issue\.milestone/, /\b(CreateIssue|UpdateIssue)\b/],
    [["adapters", "_template.md"], /reference implementation \(Linear/, /\b(CreateIssue|UpdateIssue)\b/],
    [["adapters", "_template.md"], /mcp__linear__get_issue/, /\bRetrieveEntities\b/],
  ] as const) {
    test(`${file.join("/")}: the example at ${anchor.source} also names the renamed tool`, () => {
      expect(block([...file], anchor)).toMatch(renamed);
    });
  }
});

describe("AC-STE-987.11 — adapters/linear.md lists exactly the answers that make an id known", () => {
  /** The table's keys, read from the source: the table itself is not exported. */
  const knowing = (): string[] => {
    const src = read(PLUGIN, "adapters", "_shared", "src", "tracker_answer.ts");
    const table = /const LINEAR_KNOWING_TOOLS[\s\S]*?= \{\n([\s\S]*?)\n\};/.exec(src)![1]!;
    return [...table.matchAll(/^\s*(\w+):/gm)].map((m) => m[1]!);
  };
  const page = (): string => read(PLUGIN, "adapters", "linear.md");

  test("the sentence names exactly the tools of LINEAR_KNOWING_TOOLS", () => {
    const tools = knowing();
    expect(tools.length).toBeGreaterThan(0);
    expect(tools.filter((t) => !isLinearKnowingTool(t))).toEqual([]);
    const sentence = /These answers make an id known:([^.]*)\./.exec(page());
    expect(sentence, "the sentence `These answers make an id known: …`").not.toBeNull();
    const listed = [...sentence![1]!.matchAll(/`([A-Za-z_]+)`/g)].map((m) => m[1]!);
    expect(listed.sort()).toEqual(tools.sort());
  });

  test("the page says CreateIssueLabel and BulkUpdateIssue answers do not make an id known", () => {
    const said = page()
      .split(/(?<=\.)\s+/)
      .filter((s) => s.includes("CreateIssueLabel") && s.includes("BulkUpdateIssue"));
    expect(said.length, "a sentence naming both").toBeGreaterThan(0);
    expect(said.join(" ")).toMatch(/(\bnot\b|n't|neither|\bno\b)[\s\S]*known|known[\s\S]*(\bnot\b|n't|neither)/i);
  });
});

describe("AC-STE-987.12 — the grader says that it reads the older server only", () => {
  const OLDER_ONLY = /older (Linear )?server/i;

  function graded(tracker: Tracker, name: string) {
    const b = buildPassingBundle(tracker);
    const s = b.sessions.find((x) => x.calls.length > 0)!;
    const ref = `${s.sessionId}:toolu_987`;
    s.calls.push({ ...s.calls[0]!, ref, at: new Date(Date.parse(s.calls[0]!.at) + 1000).toISOString(), name, input: {}, result: { isError: false, text: "", exitCode: null, items: [], lastPage: null } });
    const v = gradeBundle(b as unknown as GradedBundle, { behaviourDigestNow: b.run.behaviourDigest.digest });
    return { ref, outcome: v.outcome, found: v.findings.filter((f) => f.code === "unclassified-tool") };
  }
  const plain = (ref: string, name: string): string => `${ref}: ${name} is absent from the tracker tool inventory, or listed there with no class`;

  for (const name of ["mcp__linear__RetrieveEntities", "mcp__claude_ai_Linear__ListProjects"]) {
    test(`${name}: the unclassified-tool message names the older server`, () => {
      const r = graded("linear", name);
      expect(r.found).toHaveLength(1);
      expect(r.found[0]!.detail).toContain(name);
      expect(r.found[0]!.detail).toMatch(OLDER_ONLY);
    });
  }

  test("the outcome on a renamed tool is the outcome on any unclassified tool", () => {
    expect(graded("linear", "mcp__linear__ListProjects").outcome).toBe(graded("linear", "mcp__linear__archive_issue").outcome);
  });

  for (const [tracker, name] of [
    ["linear", "mcp__linear__archive_issue"],
    ["jira", "mcp__atlassian__archiveJiraIssue"],
  ] as const) {
    test(`${name}: the message stays as it was (control)`, () => {
      const r = graded(tracker, name);
      expect(r.found.map((f) => f.detail)).toEqual([plain(r.ref, name)]);
    });
  }

  for (const skill of ["shared-tracker-smoke", "smoke-test"]) {
    test(`/${skill} says near the top that its Linear leg needs the older server`, () => {
      const body = read(REPO, ".claude", "skills", skill, "SKILL.md").replace(/^---\n[\s\S]*?\n---\n/, "");
      const top = body.split("\n").slice(0, 20).join("\n");
      expect(top).toMatch(/Linear leg[^.]*older (Linear )?server|older (Linear )?server[^.]*Linear leg/i);
    });
  }
});
