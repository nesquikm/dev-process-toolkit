// STE-969 (M_498ac7) — the instructions, the first-turn check and the printed
// remedies name Linear's renamed tools beside the older ones.

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MilestoneAttachmentError } from "../adapters/_shared/src/attach_project_milestone";
import { checkBugTrackerType } from "../adapters/_shared/src/bug_tracker_type";
import { importFromTracker, ticketImportOwnership } from "../adapters/_shared/src/import";
import { readListingFile, UNWINDOWED_REMEDY } from "../adapters/_shared/src/resolve_milestone_identity";
import { gradeChildren } from "../adapters/_shared/src/sibling_release";
import { assertFirstTurnShape, SocraticFirstTurnViolationError } from "../adapters/_shared/src/socratic_first_turn";
import { TRACKER_CREATE_CLAUSE_REQUIRED_LITERALS } from "../adapters/_shared/src/spec_write_first_turn_tracker_create_clause";
import { runTrackerProjectMilestoneAttachedProbe } from "../adapters/_shared/src/tracker_project_milestone_attached";
import { PROJECT_ID, RenamedLinear, RenamedSession, uuid } from "./_linear_renamed_fixture";
import { LINEAR_PROJECT, makeSharedTrackerFixture, REAL_PLUGIN_ROOT, type SharedTrackerFixture, TAG_A, TAG_B, writePlanFile } from "./_shared_tracker_fixture";

setDefaultTimeout(120_000);

let fx: SharedTrackerFixture;
beforeAll(() => {
  fx = makeSharedTrackerFixture({ tracker: "linear", shape: "coexist" });
});
afterAll(() => fx?.cleanup());

const page = (rel: string): string => readFileSync(join(REAL_PLUGIN_ROOT, rel), "utf-8");
const thrown = (f: () => unknown): string => {
  try {
    f();
  } catch (e) {
    return (e as Error).message;
  }
  return "nothing thrown";
};

describe("AC-STE-969.1 and .2 — the first turn", () => {
  const turn = (...names: string[]) => names.map((name) => ({ type: "tool_use" as const, name }));
  const outcome = (...names: string[]): string => {
    try {
      return assertFirstTurnShape(turn(...names)).outcome;
    } catch (e) {
      if (e instanceof SocraticFirstTurnViolationError) return `violation by ${e.toolName}`;
      throw e;
    }
  };
  test("CreateIssue before the first question is a violation, under either Linear spelling", () => {
    for (const server of ["linear", "claude_ai_Linear"]) {
      expect(outcome(`mcp__${server}__CreateIssue`, "AskUserQuestion")).toBe(`violation by mcp__${server}__CreateIssue`);
      expect(outcome("AskUserQuestion", `mcp__${server}__CreateIssue`)).toBe("ok-asked");
      expect(outcome(`mcp__${server}__RetrieveEntities`, `mcp__${server}__ListIssues`, "AskUserQuestion")).toBe("ok-asked");
    }
  });
  test("the older creates give what they gave; another vendor's CreateIssue is no tracker create", () => {
    expect(outcome("mcp__linear__save_issue", "AskUserQuestion")).toContain("violation");
    expect(outcome("mcp__atlassian__createJiraIssue", "AskUserQuestion")).toContain("violation");
    expect(outcome("mcp__tracker__CreateIssue", "AskUserQuestion")).toBe("ok-asked");
  });
});

describe("AC-STE-969.3 and .4 — the adapter page", () => {
  const linear = page("adapters/linear.md");
  const section = linear.slice(linear.indexOf("### Renamed server"), linear.indexOf("### Mint and join"));
  test("each step gives both tools", () => {
    const pairs: [string, string][] = [
      ["list_teams", "ListTeams"], ["list_projects", "ListProjects"], ["get_issue", "RetrieveEntities"], ["save_issue", "CreateIssue"], ["save_issue", "UpdateIssue"],
      ["save_comment", "PostComment"], ["list_milestones", "RetrieveEntities"], ["save_milestone", "CreateProjectMilestone"], ["list_issues", "ListIssues"],
      ["list_issue_labels", "ListIssueLabels"], ["create_issue_label", "CreateIssueLabel"], ["list_issue_statuses", "RetrieveEntities"],
    ];
    const rows = section.split("\n").filter((l) => l.startsWith("| "));
    expect(pairs.filter(([a, b]) => !rows.some((r) => r.includes(`\`${a}`) && r.includes(`\`${b}\``)))).toEqual([]);
  });
  test("the reads the other two FRs need are written out", () => {
    for (const text of [
      "milestones: {offset: 0, limit: 100, select: {name: true}}", 'name: <repo_tag>`, `view: {type: "Team", team: {key}}`, `archiveMode: "all"',
      "issueStates: {offset: 0", "retiredAt: true, archivedAt: true", "identifier: true, title: true, description: true, labels: true, creator: true", "Use the set the session's tool list has",
      "SearchEntities", "accepts an id only when a non-error answer in this session, on the same server",
    ]) expect(section).toContain(text);
  });
  test("both places that order `query` add the project id", () => {
    const at = [...linear.matchAll(/create_idempotency_probe\.ts query <projectRoot>/g)].map((m) => linear.slice(m.index!, m.index! + 260));
    expect(at.length).toBe(2);
    for (const text of at) expect(text).toContain("--linear-project-id <project id>");
  });
});

describe("AC-STE-969.5 — no line sends a session to an older tool alone", () => {
  const OLD = /(?<![A-Za-z_]|[A-Za-z]_)(?:mcp__[A-Za-z_<>]+?__)?(?:save_issue|save_issue_label|get_issue_status|list_users|list_comments|get_issue|list_issues|list_milestones|save_milestone|save_comment|list_issue_labels|list_issue_statuses|list_teams|list_projects|get_project|get_milestone|get_team|create_issue_label|includeArchived|hasNextPage|requestCursor|createdBy)(?![A-Za-z_])/;
  const NEW = /(?<![A-Za-z])(?:CreateIssue|UpdateIssue|RetrieveEntities|ListIssues|CreateProjectMilestone|PostComment|ListIssueLabels|ListTeams|ListProjects|CreateIssueLabel)(?![A-Za-z])|adapters\/linear\.md|renamed server/;
  /** The lines that name an older spelling and neither a renamed one nor the adapter page, in their own or a neighbouring line of the same sentence. */
  function bad(text: string): string[] {
    const lines = text.split("\n");
    return lines.flatMap((l, i) => {
      if (!OLD.test(l)) return [];
      // A sentence wrapped at the usual width may carry the renamed name on the next line.
      if (NEW.test(l) || (l.length <= 90 && !l.startsWith("|") && NEW.test(lines[i + 1] ?? ""))) return [];
      if (/jira|Jira/.test(l) && !/[Ll]inear/.test(l)) return [];
      return [`${i + 1}: ${l.slice(0, 120)}`];
    });
  }
  const files = [
    ...readdirSync(join(REAL_PLUGIN_ROOT, "skills")).map((d) => `skills/${d}/SKILL.md`),
    "docs/resolver-entry.md", "docs/implement-tracker-mode.md", "docs/spec-write-tracker-mode.md", "docs/setup-reference.md", "docs/setup-tracker-mode.md",
  ];
  const WARNING = "On Linear's renamed server this command cannot read the project and status lists yet. Do not rebuild them by hand; stop and tell the operator.";
  for (const file of files) {
    test(file, () => {
      let text = page(file);
      if (file === "docs/setup-reference.md") {
        const from = text.indexOf("### Repoint preconditions");
        const to = text.indexOf("\n## ", from);
        expect(from).toBeGreaterThan(0);
        expect(text.slice(from, to).split("\n")).toContain(WARNING);
        text = text.slice(0, from) + text.slice(to);
      }
      expect(bad(text)).toEqual([]);
    });
  }
  test("CONTROL — a line with an older name alone is found; one that names both, or speaks of Jira alone, is not", () => {
    expect(bad("Call `mcp__linear__save_issue`.").length).toBe(1);
    expect(bad("Call `mcp__<tracker>__get_issue(<id>)`.").length).toBe(1);
    expect(bad(`${"x ".repeat(60)}\`get_issue\`\nuse \`RetrieveEntities\``).length).toBe(1);
    expect(bad("follow the cursor until `hasNextPage` is false").length).toBe(1);
    expect(bad("Call `save_issue` or `UpdateIssue`.")).toEqual([]);
    expect(bad("Jira: `issues.pageInfo.hasNextPage` is false")).toEqual([]);
  });
});

describe("AC-STE-969.6 — the spec-write clause", () => {
  test("the clause and the probe name CreateIssue", () => {
    expect(TRACKER_CREATE_CLAUSE_REQUIRED_LITERALS as readonly string[]).toContain("mcp__linear__CreateIssue");
    expect(page("skills/spec-write/SKILL.md")).toMatch(/Tracker-create MCP tools \([^)]*`mcp__linear__save_issue`, `mcp__linear__CreateIssue`\)/);
  });
});

describe("AC-STE-969.8 — each printed remedy names both tools", () => {
  const both = (text: string, older: string, renamed: string): void => {
    expect(text).toContain(older);
    expect(text).toContain(renamed);
  };
  const s = (): RenamedSession => new RenamedSession(fx, new RenamedLinear(), fx.a.root);

  test("the write gate: ownership, re-list, relations", () => {
    const older = s();
    const w = older.write("save_issue", { id: "STE-1", title: "x" });
    both(w.gate!.stderr, "get_issue", "RetrieveEntities");
    const related = older.write("save_issue", { id: "STE-1", relatedTo: ["OTH-1"] }).gate!.stderr;
    for (const field of ["relatedTo", "blockedBy", "blocks", "duplicateOf", "relationships", "issueRelations"]) expect(related).toContain(field);
    const m = s();
    const listing = m.milestones();
    expect(m.run("resolve_milestone_identity.ts", [m.root, "linear", LINEAR_PROJECT, m.file(listing.answer), "--title", "Gamma"]).code).toBe(0);
    both(m.write("save_milestone", { name: "Gamma", project: LINEAR_PROJECT }).gate!.stderr, "list_milestones", "RetrieveEntities");
  });
  test("the attach step, both arms", () => {
    for (const binding of ["milestone-id", "milestone"] as const) {
      const e = new (MilestoneAttachmentError as unknown as new (...a: unknown[]) => Error)("M_abc123", null, "STE-1", binding, "id");
      both(e.message, "get_issue", "RetrieveEntities");
      both(e.message, "save_issue", "UpdateIssue");
    }
  });
  test("the milestone decision's listing file", () => {
    const x = s();
    let said = "";
    try {
      readListingFile({ mode: "linear", project: LINEAR_PROJECT, listingFile: x.file({ nothing: true }) });
    } catch (e) {
      said = `${(e as Error).message} ${JSON.stringify(e)}`;
    }
    both(said, "list_milestones", "RetrieveEntities");
  });
  test("the bug label check", () => {
    both(thrown(() => checkBugTrackerType({ mode: "linear", label: "Bug", listing: {} })), "list_issue_labels", "ListIssueLabels");
  });
  test("a release's children listing", () => {
    const grade = (listing: unknown) => gradeChildren({ listing, adapter: "linear", milestone: "M_ab12cd", repoTag: TAG_A, declaredTags: [TAG_B], ownKeys: ["STE-5"], partial: false, source: "fixture" }).refusal!;
    both(grade({}), "includeArchived", 'archiveMode: "all"');
    both(grade({ issues: [], hasNextPage: true, cursor: "c" }), "hasNextPage", "page.hasMore");
  });
  /** A repository that shares nothing, with one active FR under `milestone` and that plan. */
  function plain(milestone: string, title: string): string {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "dpt-s969-")));
    made.push(root);
    for (const d of ["frs", "plan"]) mkdirSync(join(root, "specs", d), { recursive: true });
    writeFileSync(join(root, "CLAUDE.md"), "# Plain\n\n## Task Tracking\n\nmode: linear\nmcp_server: linear\n\n### Linear\n\nteam: STE\nproject: DPT\n");
    writeFileSync(join(root, "specs", "frs", "STE-1.md"), `---\ntitle: t\nmilestone: ${milestone}\nstatus: active\narchived_at: null\ntracker:\n  linear: STE-1\ncreated_at: 2026-04-27T00:00:00Z\n---\n\nbody\n`);
    writePlanFile(root, { token: milestone, key: milestone, title });
    return root;
  }
  const made: string[] = [];
  afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

  test("an import whose ticket cannot be read as a bug or not", async () => {
    const root = plain("M7", "Seventh");
    const ticket = { entities: [{ id: uuid("a0", 9), type: "Issue", identifier: "STE-9", title: "t", description: "", project: { id: PROJECT_ID, name: "DPT" }, statusType: "backlog", entityName: "Issue" }] };
    const provider = { getMetadata: async () => ({ title: "t" }) } as unknown as Parameters<typeof importFromTracker>[2];
    const e = await importFromTracker("linear", "STE-9", provider, join(root, "specs"), async () => "M7", ticketImportOwnership(root, ticket)).then(() => null, (x: Error) => x);
    expect(e?.message).toContain("cannot tell whether STE-9 is a bug");
    both(e!.message, "get_issue", "RetrieveEntities");
  });
  test("the milestone-attached probe: missing and mismatched, both arms", async () => {
    const say = async (milestone: string, projectMilestone: { name: string; id?: string } | null): Promise<string> => {
      const r = await runTrackerProjectMilestoneAttachedProbe(plain(milestone, "Seventh"), { getIssue: async () => ({ projectMilestone }) });
      expect(r.violations.length).toBe(1);
      return r.violations[0]!.message;
    };
    for (const said of [await say("M7", null), await say("M7", { name: "Other" }), await say("M_abc123", null)]) both(said, "save_issue", "UpdateIssue");
  });
  test("the attach front door says how to read a listing that proves nothing", async () => {
    // The unwindowed listing's remedy, the one sentence both front doors print.
    expect(UNWINDOWED_REMEDY).toContain("`offset` and `limit`");
  });
});

describe("AC-STE-969.9 — clearing needs-technical-review", () => {
  test("the step names the safe removal, and exactly those updates pass on an owned ticket", () => {
    const line = page("skills/spec-write/SKILL.md").split("\n").find((l) => l.includes("`needs-technical-review` tracker label is removed"))!;
    expect(line).toContain('`removeLabels: ["needs-technical-review"]` on `save_issue`');
    expect(line).toContain("a `remove` operation with that name on `UpdateIssue`, never a `labels` set");
    const tracker = new RenamedLinear();
    tracker.addLabel("needs-technical-review");
    const mine = tracker.addIssue("Ours", { labels: [TAG_A, "needs-technical-review"] });
    const s = new RenamedSession(fx, tracker, fx.a.root);
    s.ticket(mine.key);
    const code = (tool: string, input: Record<string, unknown>) => s.write(tool, input).gate?.code;
    expect({
      older: code("save_issue", { id: mine.key, removeLabels: ["needs-technical-review"] }),
      renamed: code("UpdateIssue", { issue: { id: mine.id }, labels: [{ type: "remove", labels: [{ name: "needs-technical-review" }] }] }),
      set: code("save_issue", { id: mine.key, labels: [] }),
    }).toEqual({ older: 0, renamed: 0, set: 2 });
  });
});
