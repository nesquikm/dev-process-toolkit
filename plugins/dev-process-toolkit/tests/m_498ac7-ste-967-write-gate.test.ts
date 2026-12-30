// STE-967 (M_498ac7) — the tracker write gate sees every Linear write, under
// old, new and unknown names.
//
// Sample payloads through the REGISTERED matcher and the SHIPPED script, over
// two repositories that share one Linear project. No tracker is called. Every
// refusal has its allow twin here, except the writes that are always refused.

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalLinearCall, KnownLinearIds, LINEAR_CORE_WRITES, LINEAR_ISSUE_KEYS, LINEAR_SERVER_WRITES, readsByName } from "../adapters/_shared/src/linear_call";
import { renderSettingsPointer } from "../adapters/_shared/src/project_settings";
import { TRACKER_WRITE_TOOL_NAMES } from "../adapters/_shared/src/shared_tracker_live_grader";
import { linearEntityRows } from "../adapters/_shared/src/tracker_answer";
import { TRACKER_READ_TOOLS, TRACKER_WRITE_MATCHER, TRACKER_WRITE_TOOLS, UNGATED_WRITE_TOOLS } from "../templates/hooks/_lib/hooks/pre-tracker-write-gate";
import { createIssueInput, gateMatches, OTHER_PROJECT, OTHER_PROJECT_ID, PROJECT_ID, RenamedLinear, RenamedSession, runGate, TEAM_ID, uuid, type Written } from "./_linear_renamed_fixture";
import { LINEAR_PROJECT, LINEAR_TEAM, makeSharedTrackerFixture, REAL_PLUGIN_ROOT, type SharedTrackerFixture, TAG_A, TAG_B } from "./_shared_tracker_fixture";

setDefaultTimeout(120_000);

type Obj = Record<string, any>;
let fx: SharedTrackerFixture;
beforeAll(() => {
  fx = makeSharedTrackerFixture({ tracker: "linear", shape: "coexist" });
});
afterAll(() => fx?.cleanup());

const NEW_WRITES = [...LINEAR_CORE_WRITES, ...LINEAR_SERVER_WRITES];
const session = (tracker = new RenamedLinear(), server = "linear"): RenamedSession => new RenamedSession(fx, tracker, fx.a.root, server);
/** Values JSON can hold that JavaScript cannot turn into text. */
const UNREADABLE = [{ toString: 1 }, { toString: null, valueOf: null }, [{ toString: 1 }]];
const said = (w: Written): string => (w.gate ? `exit ${w.gate.code}\n${w.gate.stdout}\n${w.gate.stderr}` : "the hook did not start");

function allowed(w: Written): void {
  expect({ matched: w.matched, code: w.gate?.code, out: w.gate?.stdout, err: w.gate?.stderr }, said(w)).toEqual({ matched: true, code: 0, out: "", err: "" });
}
function refused(w: Written, ...words: string[]): void {
  expect({ matched: w.matched, code: w.gate?.code }, said(w)).toEqual({ matched: true, code: 2 });
  expect(w.gate!.stderr).toMatch(/Refusing: \S/);
  expect(w.gate!.stderr).toMatch(/Remedy: \S/);
  for (const word of words) expect(w.gate!.stderr).toContain(word);
}

/** A session that read the ticket `labels` name as its own, and that ticket. */
function owning(over: Obj = {}, server = "linear") {
  const tracker = new RenamedLinear();
  const mine = tracker.addIssue("Ours", over);
  const theirs = tracker.addIssue("Theirs", { labels: [TAG_B] });
  const s = session(tracker, server);
  s.ticket(mine.key);
  return { tracker, s, mine, theirs, update: (input: Obj): Written => s.write("UpdateIssue", { issue: { id: mine.id }, ...input }) };
}

/** A session holding a create receipt for `title` under the repository's committed milestone (`bare`: naming none), and the create it permits. */
function decided(title: string, o: { tracker?: RenamedLinear; s?: RenamedSession; bare?: boolean } = {}) {
  const tracker = o.tracker ?? new RenamedLinear();
  const s = o.s ?? session(tracker);
  const m = fx.a.milestone;
  if (!tracker.milestones.some((x) => x.id === m.key)) tracker.addMilestone(m.title, PROJECT_ID, m.key);
  const attach = s.run("attach_project_milestone.ts", [s.root, "linear", LINEAR_PROJECT, join(s.root, "specs", "plan", `${m.token}.md`), s.file(s.milestones().answer)]);
  expect({ code: attach.code, err: attach.stderr }).toEqual({ code: 0, err: "" });
  s.tagLabel();
  const extra = o.bare ? [] : ["--linear-milestone", m.key];
  const { out, run } = s.decide(title, s.search(title, { extra }), extra);
  expect(out.outcome, run.stdout + run.stderr).toBe("create");
  return { s, tracker, input: createIssueInput(out.createPayload) };
}

describe("AC-STE-967.1 — every gated new name starts the hook and is refused without evidence", () => {
  for (const server of ["linear", "claude_ai_Linear"]) {
    test(`server ${server}`, () => {
      const bad: string[] = [];
      for (const tool of NEW_WRITES) {
        const w = session(undefined, server).write(tool, {});
        if (!w.matched || w.gate?.code !== 2 || !/Remedy: \S/.test(w.gate.stderr)) bad.push(`${tool}: ${said(w)}`);
      }
      expect(bad).toEqual([]);
    });
  }
});

describe("AC-STE-967.2 — a repository without a `repo_tag`", () => {
  let dir: string;
  const settle = (yaml: string): void => writeFileSync(join(dir, "specs", "settings.yaml"), yaml);
  const PLAIN = `schema_version: 1\nmin_dpt_version: 3.0.0\ntask_tracking:\n  mode: linear\n  linear:\n    team: ${LINEAR_TEAM}\n    project: ${LINEAR_PROJECT}\n`;
  beforeAll(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), "dpt-s967-plain-")));
    mkdirSync(join(dir, "specs"));
    writeFileSync(join(dir, "CLAUDE.md"), `# Plain\n\n## Project Settings\n\n${renderSettingsPointer("3.0.0")}`);
    settle(PLAIN);
    Bun.spawnSync(["git", "init", "-q", dir]);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const run = (tool: string, input: unknown, transcript: string) => runGate({ sessionId: "s967-plain", transcript, cwd: dir, toolName: `mcp__linear__${tool}`, input });

  test("every call, malformed input included, is allowed in silence, whatever the transcript", () => {
    const present = join(dir, "t.jsonl");
    writeFileSync(present, "");
    const malformed = [{}, { labels: "text" }, { issues: null, issue: 4 }, { labels: [null, 7], issueRelations: "x", milestone: [], project: "p" }, null, "text"];
    const bad: string[] = [];
    const check = (tool: string, input: unknown, transcript: string): void => {
      const r = run(tool, input, transcript);
      if (r.code !== 0 || r.stdout !== "" || r.stderr !== "") bad.push(`${tool} ${JSON.stringify(input)}: ${r.code} ${r.stderr}`);
    };
    for (const tool of [...NEW_WRITES, "FrobnicateIssue"]) check(tool, {}, present);
    for (const input of malformed) for (const tool of ["CreateIssue", "UpdateIssue", "BulkUpdateIssue"]) check(tool, input, present);
    for (const transcript of [join(dir, "absent.jsonl"), dir]) for (const tool of ["CreateIssue", "UpdateIssue"]) check(tool, {}, transcript);
    expect(bad).toEqual([]);
  });

  test("CONTROL — the same settings with a `repo_tag` are read, and the call is refused", () => {
    settle(`${PLAIN}    repo_tag: ${TAG_A}\n    default_labels: [${TAG_A}]\n    min_dpt_version: 3.0.0\n`);
    try {
      expect(run("CreateIssue", {}, join(dir, "absent.jsonl")).code).toBe(2);
    } finally {
      settle(PLAIN);
    }
  });

  test("the translator never throws on malformed input", () => {
    const known = new KnownLinearIds([{ name: 5, input: null, answer: [], isError: false }], "linear");
    const junk = [...UNREADABLE, ...UNREADABLE.map((v) => ({ id: v, type: v, key: v, name: v })), ...UNREADABLE.map((v) => [{ id: v, type: v, name: v, ids: [v], labels: [v], isBlocking: v }]), null, 7, "x", [], [null], [[]], { id: 7 }, { id: null }, [{ type: "remove" }], [{ type: "remove", ids: 4, labels: [3] }], [{ isBlocking: {} }]];
    for (const tool of NEW_WRITES) for (const v of junk) {
      const input = Object.fromEntries(["issue", "issues", "project", "team", "labels", "milestone", "relationships", "issueRelations", "target", "comment", "title", "name"].map((k) => [k, v]));
      expect(() => canonicalLinearCall(tool, input, known)).not.toThrow();
    }
  });

  test("a comment whose target type is no text is graded as one of an unknown type", () => {
    const known = new KnownLinearIds([], "linear");
    for (const type of UNREADABLE) {
      const target = { type, id: uuid("a0", 1) };
      for (const [tool, input] of [["PostComment", { target, body: "x" }], ["ResolveComment", { comment: target }]] as const) {
        expect(canonicalLinearCall(tool, input, known)?.problem?.why).toContain("is not readable");
        const present = join(dir, "t.jsonl");
        writeFileSync(present, "");
        expect(run(tool, input, present)).toEqual({ code: 0, stdout: "", stderr: "" });
        refused(session().write(tool, input), "names no ticket");
      }
      refused(session().write("PostComment", { target: { type: "Document", id: uuid("a0", 1) }, body: "x" }), "a Document, which names no ticket");
    }
  });

  test("an answer with a type that is no text shows no entity, and hides none beside it", () => {
    const id = uuid("a0", 1);
    const row = { id, identifier: `${LINEAR_TEAM}-1`, title: "x" };
    for (const type of [...UNREADABLE, "constructor", "__proto__"]) {
      expect(linearEntityRows("RetrieveEntities", { entities: [{ ...row, type, entityName: type }, { ...row, type: "Issue", entityName: "Issue" }] })).toEqual([{ type: "issue", id, key: `${LINEAR_TEAM}-1` }]);
    }
  });

  test("settings that cannot be read refuse a gated or unknown write, and let a read and an ungated write through", () => {
    settle(`${PLAIN}    repo_tag: [broken\n`);
    try {
      const absent = join(dir, "absent.jsonl");
      const code = (tool: string): number => run(tool, {}, absent).code;
      expect({ create: code("CreateIssue"), old: code("save_issue"), unknown: code("FrobnicateIssue"), read: code("ListIssues"), ungated: code("SetReminder") }).toEqual({ create: 2, old: 2, unknown: 2, read: 0, ungated: 0 });
    } finally {
      settle(PLAIN);
    }
  });
});

describe("AC-STE-967.3 and .21 — an id nobody read", () => {
  test("an update names the read to run, and passes after it", () => {
    const tracker = new RenamedLinear();
    const mine = tracker.addIssue("Ours");
    const s = session(tracker);
    const input = { issue: { id: mine.id }, title: "Ours, renamed" };
    refused(s.write("UpdateIssue", input), mine.id, "RetrieveEntities", '"type":"Issue"', "<ticket key>");
    s.ticket(mine.key);
    allowed(s.write("UpdateIssue", input));
  });

  test("a create names the project read, and is graded on the project's name after it", () => {
    const s = session();
    const input = createIssueInput({ title: "New", team: LINEAR_TEAM, labels: [TAG_A] });
    refused(s.write("CreateIssue", input), PROJECT_ID, "RetrieveEntities", '"type":"Project"');
    s.milestones();
    const w = s.write("CreateIssue", input);
    refused(w, "no create receipt");
    expect(w.gate!.stderr).not.toContain(PROJECT_ID);
  });

  test("a ticket bound by a tracked FR file still needs one read that shows its id", () => {
    const tracker = new RenamedLinear();
    // Its labels are not selected, so only the FR file can prove ownership.
    const mine = tracker.addIssue("Bound");
    const dir = join(fx.a.root, "specs", "frs");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${mine.key}.md`);
    writeFileSync(file, `---\ntitle: Bound\nmilestone: M_x\nstatus: active\narchived_at: null\ntracker:\n  linear: ${mine.key}\ncreated_at: 2026-12-01T00:00:00Z\n---\n\n# Bound\n`);
    Bun.spawnSync(["git", "-C", fx.a.root, "add", file]);
    try {
      const s = session(tracker);
      refused(s.write("UpdateIssue", { issue: { id: mine.id } }), "RetrieveEntities", '"type":"Issue"');
      s.ticket(mine.key, { identifier: true });
      allowed(s.write("UpdateIssue", { issue: { id: mine.id } }));
    } finally {
      Bun.spawnSync(["git", "-C", fx.a.root, "rm", "-qf", "--cached", file]);
      rmSync(file, { force: true });
    }
  });
});

describe("AC-STE-967.4 — where an id may be learned", () => {
  const ID = uuid("a0", 900);
  const row = { id: ID, type: "Issue", identifier: `${LINEAR_TEAM}-900`, title: "Ours", labels: [{ id: uuid("d0", 1), name: TAG_A }], description: "", creator: { id: uuid("f0", 1), name: "Fixture Author" }, project: { id: PROJECT_ID, name: LINEAR_PROJECT }, team: { id: TEAM_ID, key: LINEAR_TEAM, name: "Example" }, statusType: "backlog", entityName: "Issue" };
  const answer = { entities: [row] };
  const knows = (tool: string, a: unknown, o: { server?: string; isError?: boolean } = {}) =>
    new KnownLinearIds([{ name: `mcp__${o.server ?? "linear"}__${tool}`, input: {}, answer: a, isError: o.isError ?? false }], "linear").get("issue", ID)?.key;

  test("the entity positions of the listed tools make it known; nothing else does", () => {
    expect({
      retrieved: knows("RetrieveEntities", answer),
      listed: knows("ListIssues", { page: { offset: 0, count: 1, hasMore: false }, issues: [row] }),
      created: knows("CreateIssue", { issue: { id: ID, title: "Ours", identifier: row.identifier } }),
      described: knows("RetrieveEntities", { entities: [{ ...row, id: uuid("a0", 901), description: JSON.stringify(row) }] }),
      error: knows("RetrieveEntities", answer, { isError: true }),
      file: knows("ReadFile", answer),
      flatFile: knows("ReadFile", { id: ID, identifier: row.identifier }),
      server: knows("RetrieveEntities", answer, { server: "claude_ai_Linear" }),
      type: knows("RetrieveEntities", { entities: [{ id: ID, type: "Project", name: "X" }] }),
    }).toEqual({ retrieved: "STE-900", listed: "STE-900", created: "STE-900", described: undefined, error: undefined, file: undefined, flatFile: undefined, server: undefined, type: undefined });
  });

  test("the newest row that carries a key wins, and one without it changes nothing", () => {
    const call = (r: Obj) => ({ name: "mcp__linear__RetrieveEntities", input: {}, answer: { entities: [r] }, isError: false });
    const known = (...rows: Obj[]) => new KnownLinearIds(rows.map(call), "linear").get("issue", ID)?.key;
    const { identifier: _, ...bare } = row;
    expect(known(row, { ...row, identifier: "STE-901" })).toBe("STE-901");
    expect(known(row, bare)).toBe("STE-900");
  });

  for (const [name, o] of [
    ["an error result", { isError: true }],
    ["another server", { server: "claude_ai_Linear" }],
  ] as const) {
    test(`through the shipped gate: a read that was ${name} leaves the id unknown`, () => {
      const s = session();
      const input = { entities: [{ type: "Issue", id: row.identifier }] };
      s.read("RetrieveEntities", input, { answer, ...o });
      refused(s.write("UpdateIssue", { issue: { id: ID } }), ID);
      s.read("RetrieveEntities", input, { answer });
      allowed(s.write("UpdateIssue", { issue: { id: ID } }));
    });
  }
  test("through the shipped gate: a ReadFile answer leaves the id unknown", () => {
    const s = session();
    s.read("ReadFile", {}, { answer });
    refused(s.write("UpdateIssue", { issue: { id: ID } }), ID);
  });
});

describe("AC-STE-967.5 — a create is graded as a create", () => {
  test("the decided create passes, with the tag by name or by known id", () => {
    const one = decided("By name");
    allowed(one.s.write("CreateIssue", one.input));
    const two = decided("By id");
    allowed(two.s.write("CreateIssue", { ...two.input, labels: [{ id: two.tracker.labelId(TAG_A) }] }));
    const three = decided("By team id");
    three.s.read("RetrieveEntities", { entities: [{ type: "Team", id: TEAM_ID }] }, { answer: { entities: [{ id: TEAM_ID, type: "Team", key: LINEAR_TEAM, name: "Example", entityName: "Team" }] } });
    allowed(three.s.write("CreateIssue", { ...three.input, team: { id: TEAM_ID } }));
  });

  const cases: [string, (input: Obj) => Obj, string][] = [
    ["no team", ({ team: _, ...rest }) => rest, "team"],
    ["a team id nobody read", (i) => ({ ...i, team: { id: uuid("c0", 77) } }), uuid("c0", 77)],
    ["a label id nobody read", (i) => ({ ...i, labels: [{ id: uuid("d0", 77) }] }), uuid("d0", 77)],
    ["no tag", (i) => ({ ...i, labels: [{ name: "Bug" }] }), TAG_A],
    ["no labels", ({ labels: _, ...rest }) => rest, TAG_A],
    ["another title", (i) => ({ ...i, title: "Something else" }), "Something else"],
  ];
  for (const [name, change, word] of cases) {
    test(`refused with ${name}`, () => {
      const d = decided("Case");
      refused(d.s.write("CreateIssue", change(d.input)), word);
      allowed(d.s.write("CreateIssue", d.input));
    });
  }

  test("a label given by name and id is the label of its id", () => {
    const { s, tracker, theirs } = owning();
    s.ticket(theirs.key);
    const d = decided("Both", { s, tracker });
    const labelled = (id: string) => s.write("CreateIssue", { ...d.input, labels: [{ name: TAG_A, id }] });
    refused(labelled(tracker.labelId(TAG_B)), TAG_A);
    refused(labelled(uuid("d0", 77)), uuid("d0", 77));
    allowed(labelled(tracker.labelId(TAG_A)));
  });

  test("into the project another candidate declares: refused, by its tag and by ours", () => {
    const [root, tag] = [realpathSync(mkdtempSync(join(fx.scratch, "other-"))), "shr-app-other"];
    const tracker = new RenamedLinear();
    tracker.addLabel(tag);
    tracker.addIssue("Already there", { projectId: OTHER_PROJECT_ID, labels: [tag] });
    writeFileSync(join(root, "CLAUDE.md"), readFileSync(join(fx.b.root, "CLAUDE.md"), "utf-8").replaceAll(TAG_B, tag).replaceAll(LINEAR_PROJECT, OTHER_PROJECT));
    Bun.spawnSync(["git", "init", "-q", root]);
    const { s, input } = decided("Case", { tracker });
    const elsewhere = { ...input, project: { id: OTHER_PROJECT_ID } };
    s.milestones({ projectId: OTHER_PROJECT_ID });
    // A decision of its own makes the other repository a candidate of this session.
    const listing = s.file(tracker.answer("ListIssues", { view: { type: "Project", projectId: OTHER_PROJECT_ID }, filter: { labels: { $any: [tag] } } }));
    const r = s.run("create_idempotency_probe.ts", ["decide", root, listing, "--title", "Unrelated", "--attempt", "fast"]);
    expect(r.stdout, r.stderr).toContain('"outcome":"create"');
    refused(s.write("CreateIssue", elsewhere), `project "${OTHER_PROJECT}" differs from the receipt`);
    refused(s.write("CreateIssue", { ...elsewhere, labels: [{ name: tag }], milestone: undefined }), root, "Case");
    allowed(s.write("CreateIssue", input));
  });

  test("into a project no candidate declares: allowed only when project and team are known", () => {
    const s = session();
    const input = { title: "Elsewhere", project: { id: OTHER_PROJECT_ID }, team: { key: "OTH" } };
    refused(s.write("CreateIssue", input), OTHER_PROJECT_ID);
    s.milestones({ projectId: OTHER_PROJECT_ID });
    refused(s.write("CreateIssue", { title: "Elsewhere", project: { id: OTHER_PROJECT_ID } }), "team");
    refused(s.write("CreateIssue", { title: "Elsewhere", team: { key: "OTH" } }), "project");
    allowed(s.write("CreateIssue", input));
  });
});

describe("AC-STE-967.6 — every input key is in one class", () => {
  const parameters = JSON.parse(readFileSync(join(REAL_PLUGIN_ROOT, "adapters", "_shared", "data", "tracker-tool-inventory.json"), "utf-8")).linear_renamed.parameters as Record<string, string[]>;
  test("the classes are disjoint and hold exactly the recorded keys", () => {
    const classed = Object.values(LINEAR_ISSUE_KEYS).flat() as string[];
    expect(new Set(classed).size).toBe(classed.length);
    const recorded = new Set(["CreateIssue", "UpdateIssue", "BulkUpdateIssue"].flatMap((t) => parameters[t]!));
    expect([...recorded].sort()).toEqual([...classed].sort());
  });

  test("a refused or unknown key is refused by name; a harmless one passes", () => {
    const { update } = owning();
    for (const key of ["template", "formFieldValues", "brandNewKey"]) refused(update({ [key]: { id: "x" } }), `\`${key}\``);
    allowed(update(Object.fromEntries(LINEAR_ISSUE_KEYS.harmless.map((k) => [k, null]))));
    const d = decided("Templated");
    refused(d.s.write("CreateIssue", { ...d.input, template: { id: "x" } }), "`template`");
    allowed(d.s.write("CreateIssue", { ...d.input, priority: 2 }));
  });
});

describe("the fixture tells a killed gate from one that answered", () => {
  test("a child that did not exit by itself is named in its stderr", () => {
    const bin = join(fx.scratch, "killed-bun");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "bash"), "#!/bin/bash\nkill -9 $$\n", { mode: 0o755 });
    const s = session();
    const r = runGate({ sessionId: s.log.id, transcript: s.log.file, cwd: s.root, toolName: "mcp__linear__UpdateIssue", input: {}, env: { PATH: `${bin}:/usr/bin:/bin` } });
    expect(r.code).toBe(-1);
    expect(r.stderr).toContain("SIGKILL");
  });
});

describe("AC-STE-967.7 — an update is an update", () => {
  test("refused on a sibling's ticket, allowed on ours", () => {
    const { s, theirs, update } = owning();
    s.ticket(theirs.key);
    refused(s.write("UpdateIssue", { issue: { id: theirs.id }, title: "Taken" }), theirs.key);
    allowed(update({ title: "Renamed" }));
  });
  test("it spends no receipt", () => {
    const d = decided("Same title");
    const mine = d.tracker.addIssue("Other");
    d.s.ticket(mine.key);
    allowed(d.s.write("UpdateIssue", { issue: { id: mine.id }, title: "Same title" }));
    allowed(d.s.write("CreateIssue", d.input));
  });
});

describe("AC-STE-967.8 — the repository's own tag stays on", () => {
  const remove = (labels: Obj[]) => ({ labels: [{ type: "remove", labels }] });
  test("UpdateIssue: a removal of the tag by name, by other case, or by id", () => {
    const { tracker, update } = owning();
    const tagId = tracker.labelId(TAG_A);
    refused(update(remove([{ name: TAG_A }])), TAG_A, "a person has to undo it, in Linear");
    refused(update(remove([{ name: TAG_A.toUpperCase() }])), TAG_A);
    refused(update({ labels: [{ type: "remove", ids: [tagId] }] }), TAG_A);
    refused(update({ labels: [{ type: "remove", ids: [uuid("d0", 88)] }] }), uuid("d0", 88), '"name"');
    refused(update({ labels: "text" }), "`labels`");
    refused(update(remove([{ name: ` ${TAG_A} ` }])), TAG_A);
    // One field readable, the other not: the operation is not read by half.
    refused(update({ labels: [{ type: "remove", ids: [tagId], labels: { name: TAG_A } }] }), "`labels`");
    refused(update({ labels: [{ type: "remove", labels: [{ name: "Bug" }], ids: tagId }] }), "`labels`");
    refused(update({ labels: [{ type: "remove", ids: [], labels: TAG_A }] }), "`labels`");
  });
  test("allowed twins: another label by name or known id, and any added label", () => {
    const { s, tracker, update } = owning();
    allowed(update(remove([{ name: "Bug" }])));
    s.read("ListIssueLabels", { name: "Bug", view: { type: "Workspace" } });
    allowed(update({ labels: [{ type: "remove", ids: [tracker.labelId("Bug")] }] }));
    allowed(update({ labels: [{ type: "add", ids: [uuid("d0", 99)] }, { type: "add", labels: [{ name: "Anything" }] }] }));
  });
  test("BulkUpdateIssue: the same rule", () => {
    const { s, mine } = owning();
    refused(s.write("BulkUpdateIssue", { issues: [{ id: mine.id }], ...remove([{ name: TAG_A }]) }), TAG_A);
    allowed(s.write("BulkUpdateIssue", { issues: [{ id: mine.id }], ...remove([{ name: "Bug" }]) }));
  });
  test("save_issue: `removeLabels`, and a `labels` set without the tag", () => {
    const { s, tracker, mine } = owning();
    const old = (input: Obj): Written => s.write("save_issue", { id: mine.key, ...input });
    refused(old({ removeLabels: [TAG_A] }), TAG_A, "a person has to undo it, in Linear");
    refused(old({ removeLabels: [TAG_A.toUpperCase()] }), TAG_A);
    refused(old({ removeLabels: [` ${TAG_A} `] }), TAG_A);
    refused(old({ labels: [` ${TAG_A} `] }), `include "${TAG_A}"`);
    refused(old({ labels: ["Bug"] }), `include "${TAG_A}"`, "removeLabels");
    refused(old({ labels: [] }), TAG_A);
    refused(old({ removeLabels: [uuid("d0", 88)] }), uuid("d0", 88), "by its name");
    refused(old({ labels: [TAG_A, uuid("d0", 88)] }), uuid("d0", 88));
    allowed(old({ removeLabels: ["Bug"] }));
    allowed(old({ labels: ["Bug", TAG_A] }));
    allowed(old({ labels: [tracker.labelId(TAG_A)] }));
    allowed(old({ addLabels: ["Bug"] }));
  });
});

describe("AC-STE-967.9 — a milestone by position", () => {
  test("active, current and next are refused on create and update; an id and null are graded as today", () => {
    const d = decided("Positioned");
    const { update } = owning();
    for (const type of ["active", "current", "next"]) {
      refused(d.s.write("CreateIssue", { ...d.input, milestone: { type } }), `"${type}"`);
      refused(update({ milestone: { type } }), `"${type}"`);
    }
    refused(d.s.write("CreateIssue", { ...d.input, milestone: { id: uuid("e0", 5) } }), uuid("e0", 5));
    allowed(d.s.write("CreateIssue", d.input));
    allowed(update({ milestone: null }));
    allowed(update({ milestone: { id: uuid("e0", 5) } }));
  });

  test("a create whose receipt names no milestone is refused by position too", () => {
    const { s, input } = decided("No milestone", { bare: true });
    expect(input.milestone).toBeUndefined();
    for (const type of ["active", "current", "next"]) refused(s.write("CreateIssue", { ...input, milestone: { type } }), `"${type}"`);
    allowed(s.write("CreateIssue", input));
  });
});

describe("AC-STE-967.10 — a bulk update", () => {
  test("one unowned or unread issue refuses it, by name; all owned passes", () => {
    const { s, tracker, mine, theirs } = owning();
    const second = tracker.addIssue("Ours too");
    s.ticket(second.key);
    s.ticket(theirs.key);
    const bulk = (...ids: string[]): Written => s.write("BulkUpdateIssue", { issues: ids.map((id) => ({ id })), priority: 1 });
    refused(bulk(mine.id, theirs.id), theirs.key);
    refused(bulk(mine.id, uuid("a0", 77)), uuid("a0", 77));
    refused(s.write("BulkUpdateIssue", { issues: [] }), "no issue");
    allowed(bulk(mine.id, second.id));
  });
});

describe("AC-STE-967.11 — a second create of the same thing", () => {
  test("an issue the old tool made is not made again by the new one", () => {
    const d = decided("Twice");
    const old = { title: "Twice", team: LINEAR_TEAM, project: LINEAR_PROJECT, labels: [TAG_A], milestone: fx.a.milestone.title };
    const id = d.s.log.toolUse("mcp__linear__save_issue", old);
    d.s.log.toolResult(id, [{ type: "text", text: JSON.stringify({ id: "STE-700", title: "Twice" }) }]);
    refused(d.s.write("CreateIssue", d.input), "STE-700");
    const other = decided("Another", { s: d.s, tracker: d.tracker });
    allowed(d.s.write("CreateIssue", other.input));
  });
  test("an issue the new tool made is not made again by either", () => {
    const d = decided("Twice");
    const first = d.s.write("CreateIssue", d.input);
    allowed(first);
    const key = first.answer!.issue.identifier as string;
    refused(d.s.write("CreateIssue", d.input), key);
    refused(d.s.write("save_issue", { title: "Twice", team: LINEAR_TEAM, project: LINEAR_PROJECT, labels: [TAG_A], milestone: fx.a.milestone.key }), key);
  });
  test("an earlier create in a project nobody could place counts as possibly the same", () => {
    const d = decided("Twice");
    const id = d.s.log.toolUse("mcp__linear__CreateIssue", { ...d.input, project: { id: uuid("b0", 70) } });
    d.s.log.toolResult(id, [{ type: "text", text: JSON.stringify({ issue: { id: uuid("a0", 700), title: "Twice", identifier: "STE-700" } }) }]);
    refused(d.s.write("CreateIssue", d.input), "STE-700");
  });
  test("a milestone given by id in one create and by name in the other: one ticket when the names agree or the id's is not known, two when they differ", () => {
    const m = fx.a.milestone;
    /** The earlier create's milestone, then the create under test: decided and sent by id, or by name. */
    const after = (earlier: { id: string } | string | null, by: "id" | "name", listed?: string) => {
      const d = decided("Twice");
      if (listed !== undefined) {
        d.tracker.addMilestone("Another Milestone", PROJECT_ID, listed);
        d.s.milestones();
      }
      const older = { title: "Twice", team: LINEAR_TEAM, project: LINEAR_PROJECT, labels: [TAG_A] };
      if (by === "name") {
        const extra = ["--linear-milestone", m.title];
        expect(d.s.decide("Twice", d.s.search("Twice", { extra }), extra).out.outcome).toBe("create");
      }
      if (earlier !== null) {
        const byName = typeof earlier === "string";
        const call = d.s.log.toolUse(`mcp__linear__${byName ? "save_issue" : "CreateIssue"}`, byName ? { ...older, milestone: earlier } : { ...d.input, milestone: earlier });
        d.s.log.toolResult(call, [{ type: "text", text: JSON.stringify(byName ? { id: "STE-700", title: "Twice" } : { issue: { id: uuid("a0", 700), title: "Twice", identifier: "STE-700" } }) }]);
      }
      return by === "id" ? d.s.write("CreateIssue", d.input) : d.s.write("save_issue", { ...older, milestone: m.title });
    };
    allowed(after(null, "id"));
    refused(after(m.title, "id"), "STE-700");
    allowed(after("Another Milestone", "id"));
    allowed(after(null, "name"));
    refused(after({ id: m.key }, "name"), "STE-700");
    refused(after({ id: uuid("e00077", 77) }, "name"), "STE-700");
    allowed(after({ id: uuid("e00078", 78) }, "name", uuid("e00078", 78)));
  });
  test("a milestone made once is not made again", () => {
    const s = session();
    const decide = (title: string): void => {
      const r = s.run("resolve_milestone_identity.ts", [s.root, "linear", LINEAR_PROJECT, s.file(s.milestones().answer), "--title", title]);
      expect({ code: r.code, err: r.stderr }).toEqual({ code: 0, err: "" });
      s.milestones();
    };
    decide("Omega Release");
    const input = { name: "Omega Release", project: { id: PROJECT_ID } };
    const first = s.write("CreateProjectMilestone", input);
    allowed(first);
    const id = (first.answer!.projectMilestone.id as string).toUpperCase(); // a refusal prints a key in upper case
    refused(s.write("CreateProjectMilestone", input), id);
    refused(s.write("save_milestone", { name: "Omega Release", project: LINEAR_PROJECT }), id);
    decide("Psi Release");
    allowed(s.write("CreateProjectMilestone", { ...input, name: "Psi Release" }));
  });
});

describe("AC-STE-967.12 — relations", () => {
  test("only to a known ticket of the team", () => {
    const { s, tracker, theirs, update } = owning();
    const foreign = tracker.addIssue("Foreign", { key: "OTH-9", team: { id: uuid("c0", 9), name: "Other", key: "OTH" } });
    refused(update({ issueRelations: [{ isBlocking: theirs.id }] }), theirs.id);
    s.ticket(theirs.key);
    s.ticket(foreign.key);
    allowed(update({ issueRelations: [{ isBlocking: theirs.id }] }));
    refused(update({ issueRelations: [{ isRelatedTo: theirs.id }, { isRelatedTo: foreign.id }] }), "OTH-9");
    const d = decided("Related", { s, tracker });
    refused(s.write("CreateIssue", { ...d.input, relationships: [{ isBlockedBy: foreign.id }] }), "OTH-9");
    refused(s.write("CreateIssue", { ...d.input, relationships: [{ isBlockedBy: uuid("a0", 78) }] }), uuid("a0", 78));
    allowed(s.write("CreateIssue", { ...d.input, relationships: [{ isBlockedBy: theirs.id }] }));
  });
  test("CONTROL — a create with the older tool keeps its result, whatever it relates to", () => {
    const { s, tracker } = owning();
    const { title, labels, milestone } = decided("Related the old way", { s, tracker }).input as Record<string, any>;
    const older = { title, team: LINEAR_TEAM, project: LINEAR_PROJECT, labels: labels.map((l: { name: string }) => l.name), milestone: milestone.id };
    allowed(s.write("save_issue", { ...older, relatedTo: ["OTH-9"] }));
  });
});

describe("AC-STE-967.13 — comments, attachments, deletes", () => {
  test("PostComment follows its target", () => {
    const { s, mine, theirs } = owning();
    s.ticket(theirs.key);
    const post = (type: string, id: string): Written => s.write("PostComment", { body: "Hi", target: { type, id } });
    allowed(post("Issue", mine.id));
    refused(post("Issue", theirs.id), theirs.key);
    refused(post("Issue", uuid("a0", 77)), uuid("a0", 77));
    for (const type of ["PullRequest", "PullRequestComment"]) allowed(post(type, uuid("99", 1)));
    for (const type of ["Comment", "Project", "Document", "ProjectMilestone", "Initiative", "ProjectUpdate", "InitiativeUpdate", "Post"]) refused(post(type, uuid("99", 1)), type);
  });
  test("ResolveComment passes on a pull request comment only", () => {
    const { s } = owning();
    allowed(s.write("ResolveComment", { comment: { type: "PullRequestComment", id: "x" }, resolved: true }));
    refused(s.write("ResolveComment", { comment: { type: "Comment", id: "x" }, resolved: true }), "Comment");
  });
  test("an attachment follows its ticket; edits and deletes name none", () => {
    const { s, mine, theirs } = owning();
    s.ticket(theirs.key);
    const attach = (id: string): Written => s.write("CreateAttachmentFromUpload", { issue: { id }, assetUrl: "https://example.com/a" });
    allowed(attach(mine.id));
    refused(attach(theirs.id), theirs.key);
    refused(attach(uuid("a0", 77)), uuid("a0", 77));
    for (const tool of ["UpdateAttachment", "DeleteAttachment"]) refused(s.write(tool, { attachment: { id: "x" } }), "names an attachment and no ticket");
  });
  test("DeleteIssue and RestoreIssue are refused on our own ticket too", () => {
    const { s, mine } = owning();
    for (const tool of ["DeleteIssue", "RestoreIssue"]) refused(s.write(tool, { issue: { id: mine.id } }), tool, "a person in Linear");
  });
});

describe("AC-STE-967.14 — a new issue label", () => {
  test("only the repository's own tag, plain", () => {
    const create = (input: Obj): Written => session().write("CreateIssueLabel", input);
    allowed(create({ name: TAG_A }));
    allowed(create({ name: TAG_A, isGroup: false, team: { key: LINEAR_TEAM } }));
    refused(create({ name: "Bug" }), "Bug");
    refused(create({ name: TAG_B }), TAG_B);
    refused(create({ name: TAG_A, isGroup: true }));
    refused(create({ name: TAG_A, parent: { id: uuid("d0", 5) } }));
  });
});

describe("AC-STE-967.15 — writes no toolkit flow performs", () => {
  for (const tool of [
    "CreateProject", "UpdateProject", "DeleteProject", "RestoreProject", "CreateProjectSlackChannel",
    "CreateDocument", "UpdateDocument", "DeleteDocument", "RestoreDocument", "ShareDocument",
    "CreateProjectUpdate", "UpdateProjectUpdate", "DeleteProjectUpdate",
    "UpdateIssueLabel", "RetireIssueLabel", "RestoreIssueLabel", "MergeIssueLabels", "DeleteIssueLabel",
    "CreateProjectLabel", "UpdateProjectLabel", "RetireProjectLabel", "RestoreProjectLabel", "MergeProjectLabels", "DeleteProjectLabel",
    "UpdateProjectMilestone", "DeleteProjectMilestone", "EditComment", "DeleteComment",
    "UpdateTeam", "CreateAutomation", "EditAutomation", "UpdateAutomation", "RunAutomation",
  ]) {
    test(`${tool} is refused`, () => refused(session().write(tool, { id: uuid("99", 1), name: TAG_A }), tool, "a person in Linear"));
  }
});

describe("AC-STE-967.16 — a tool in no list", () => {
  const VERDICTS: Record<string, boolean> = {
    GetIssueSettings: true, ListReleaseNotes: true, get_release_note_text: true, List: true, QueryX: true,
    GetOrCreateIssueLabel: false, ListAndArchiveIssues: false, SearchReplaceIssueText: false, Listen: false, FrobnicateIssue: false, save_customer: false, get_and_UPDATE_x: false,
    GetAndUpdate2Issue: false, Get2update: false, QueryAndMarkIssue: false, GetTop10Issues: true, ListBookmarks: true,
  };
  test("read or refused by its name", () => {
    for (const [tool, reads] of Object.entries(VERDICTS)) {
      expect({ tool, reads: readsByName(tool) }).toEqual({ tool, reads });
      const w = session().write(tool, {});
      if (reads) allowed(w);
      else refused(w, tool, "does not know this tool");
    }
  });
  test("a listed name follows its list", () => {
    const { tools, classification } = JSON.parse(readFileSync(join(REAL_PLUGIN_ROOT, "adapters", "_shared", "data", "tracker-tool-inventory.json"), "utf-8")).linear_renamed as { tools: string[]; classification: Record<string, { class: string }> };
    expect(tools.length).toBeGreaterThan(100);
    const wrong = tools.flatMap((tool) => {
      const s = session();
      const toolName = `mcp__linear__${tool}`;
      const gate = runGate({ sessionId: s.log.id, transcript: s.log.file, cwd: s.root, toolName, input: {} });
      const code = classification[tool]!.class === "gated-write" ? 2 : 0;
      return gateMatches(toolName) && gate.code === code && (code === 2 ? /Refusing: \S/.test(gate.stderr) : gate.stderr === "") ? [] : [`${tool}: exit ${gate.code} ${gate.stderr}`];
    });
    expect(wrong).toEqual([]);
    for (const tool of ["list_issues", "submit_diff_review"]) allowed(session().write(tool, {}));
  });
});

describe("AC-STE-967.17 — servers", () => {
  test("the core names are gated on any server, and the refusal names it; the rest on a Linear server only", () => {
    const { s, mine } = owning({}, "tracker");
    for (const tool of LINEAR_CORE_WRITES) refused(session(undefined, "tracker").write(tool, {}), 'server "tracker"', "cannot tell whose tracker");
    for (const tool of LINEAR_SERVER_WRITES) allowed(session(undefined, "tracker").write(tool, {}));
    allowed(s.write("UpdateIssue", { issue: { id: mine.id } }));
    for (const server of ["linear", "claude_ai_Linear", "my-LINEAR-eu"]) {
      const w = session(undefined, server).write("CreateProject", {});
      refused(w);
      expect(w.gate!.stderr).not.toContain("cannot tell whose tracker");
    }
  });
});

describe("AC-STE-967.18 — the per-user switch", () => {
  test("`off` lets a new name through, unknown ones too", () => {
    const s = session();
    for (const tool of ["CreateIssue", "FrobnicateIssue"]) {
      const o = { sessionId: s.log.id, transcript: s.log.file, cwd: s.root, toolName: `mcp__linear__${tool}`, input: {} };
      expect(runGate(o).code).toBe(2);
      const off = runGate({ ...o, env: { CLAUDE_PLUGIN_OPTION_TRACKER_WRITE_GATE: "off" } });
      expect({ code: off.code, said: off.stderr.includes("off for this user") }).toEqual({ code: 0, said: true });
    }
  });
});

describe("AC-STE-967.19 — the lists agree", () => {
  const inv = JSON.parse(readFileSync(join(REAL_PLUGIN_ROOT, "adapters", "_shared", "data", "tracker-tool-inventory.json"), "utf-8")).linear_renamed as { count: number; tools: string[]; classification: Record<string, { class: string; reason?: string }> };
  const listsOf = (t: string): string[] => [
    ...(TRACKER_WRITE_TOOLS.includes(t) ? ["gated-write"] : []),
    ...(TRACKER_READ_TOOLS.includes(t) ? ["read"] : []),
    ...(Object.hasOwn(UNGATED_WRITE_TOOLS, t) ? ["out-of-scope"] : []),
  ];
  test("every recorded name is in exactly one list, the inventory's", () => {
    expect(inv.tools.length).toBe(inv.count);
    expect(inv.count).toBeGreaterThan(130);
    expect(inv.tools.filter((t) => listsOf(t).length !== 1 || listsOf(t)[0] !== inv.classification[t]?.class)).toEqual([]);
    expect(inv.tools.filter((t) => inv.classification[t]!.class === "out-of-scope" && inv.classification[t]!.reason !== UNGATED_WRITE_TOOLS[t])).toEqual([]);
    expect(listsOf("SubmitPullRequestReview")).toEqual(["out-of-scope"]);
    expect(NEW_WRITES.filter((t) => !inv.tools.includes(t))).toEqual([]);
  });
  test("hooks.json holds the generated matcher, and the live grader's list equals the hook's", () => {
    expect(readFileSync(join(REAL_PLUGIN_ROOT, "hooks", "hooks.json"), "utf-8")).toContain(JSON.stringify(TRACKER_WRITE_MATCHER));
    expect([...TRACKER_WRITE_TOOL_NAMES].sort()).toEqual([...TRACKER_WRITE_TOOLS].sort());
  });
});
