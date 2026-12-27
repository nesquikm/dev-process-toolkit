// STE-968 (M_498ac7) — the readers of Linear's renamed answers, the create
// decision's new search, and the front doors built on them.
//
// Answers copy recorded shapes; ids, keys and names are invented. Every
// refusal has its accepted twin beside it.

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkBugTrackerType } from "../adapters/_shared/src/bug_tracker_type";
import { renderSettingsPointer } from "../adapters/_shared/src/project_settings";
import { readListingFile } from "../adapters/_shared/src/resolve_milestone_identity";
import { gradeChildren } from "../adapters/_shared/src/sibling_release";
import { decideTicketOwnership, missingOwnershipFields } from "../adapters/_shared/src/ticket_ownership";
import { linearClosed, readTrackerItem, readTrackerListing } from "../adapters/_shared/src/tracker_answer";
import { OTHER_PROJECT_ID, PROJECT_ID, RenamedLinear, RenamedSession, uuid } from "./_linear_renamed_fixture";
import { LINEAR_PROJECT, LINEAR_TEAM, makeSharedTrackerFixture, type SharedTrackerFixture, TAG_A, TAG_B, tokenOfLinearMilestone, writePlanFile } from "./_shared_tracker_fixture";

setDefaultTimeout(120_000);

type Obj = Record<string, any>;
let fx: SharedTrackerFixture;
beforeAll(() => {
  fx = makeSharedTrackerFixture({ tracker: "linear", shape: "coexist" });
});
afterAll(() => fx?.cleanup());

const newSession = (tracker = new RenamedLinear(), server = "linear"): RenamedSession => new RenamedSession(fx, tracker, fx.a.root, server);
const why = (r: { ok: boolean; reason?: string }): string => (r.ok ? "accepted" : r.reason!);
const issueRow = (n: number, over: Obj = {}): Obj => ({ id: uuid("a0", n), identifier: `STE-${n}`, title: `Ticket ${n}`, ...over });
const issues = (offset: number, rows: Obj[], hasMore: boolean, over: Obj = {}): Obj => ({ page: { offset, count: rows.length, hasMore, ...over }, issues: rows });
const label = (n: number, over: Obj = {}): Obj => ({ id: uuid("d0", n), name: `label-${n}`, isGroup: false, ...over });
const labels = (offset: number, rows: Obj[], total: number, over: Obj = {}): Obj => ({ totalCount: total, page: { offset, count: rows.length, hasMore: offset + rows.length < total }, labels: rows, ...over });
const milestoneRow = (n: number): Obj => ({ id: uuid(`e${n.toString(16).padStart(5, "0")}`, n), name: `Milestone ${n}` });
const milestones = (offset: number, rows: Obj[], total: number, project: Obj = { id: PROJECT_ID, name: LINEAR_PROJECT }): Obj => ({
  entities: [{ ...project, type: "Project", milestones: { page: { offset, count: rows.length, totalCount: total, hasMore: offset + rows.length < total }, items: rows }, entityName: "Project" }],
});
const range = (from: number, count: number): number[] => Array.from({ length: count }, (_, i) => from + i);

describe("AC-STE-968.5 — what proves a listing whole", () => {
  const A = issueRow(1);
  const read = (page: Obj, key = "issues") => readTrackerListing("linear", [page], key);
  test("ListIssues: the last page says so; a `generatedFilter` beside `page` changes nothing", () => {
    expect(read(issues(0, [A], false))).toMatchObject({ ok: true, last: true });
    expect(read({ generatedFilter: { labels: {} }, ...issues(0, [A], false) })).toMatchObject({ ok: true, last: true });
    expect(read(issues(0, [], false))).toMatchObject({ ok: true, last: true, items: [] });
    expect(read(issues(0, [A], true))).toMatchObject({ ok: true, last: false });
  });
  test("a missing or non-boolean `hasMore`, and a `count` that is not the rows', are refused", () => {
    expect(why(read({ page: { offset: 0, count: 1 }, issues: [A] }))).toContain("hasMore");
    expect(why(read(issues(0, [A], false, { hasMore: "false" })))).toContain("hasMore");
    expect(why(read(issues(0, [A], false, { count: 2 })))).toContain("page.count");
    expect(why(read(issues(0, [A], false, { offset: undefined })))).toContain("page.offset");
  });
  test("an `offset`, a `count` or a `totalCount` that is no whole number is refused", () => {
    for (const bad of [-1, 1.5, "5", null]) {
      const answers: [string, unknown, string][] = [
        ["offset", issues(0, [A], false, { offset: bad }), "issues"],
        ["count", issues(0, [A], false, { count: bad }), "issues"],
        ["totalCount", { ...labels(0, [label(1)], 1), totalCount: bad }, "labels"],
      ];
      for (const [field, page, key] of answers) expect({ field, bad, why: why(readTrackerListing("linear", [page], key)) }).toEqual({ field, bad, why: expect.stringMatching(new RegExp(`no whole-number .*\`(page\\.)?${field}\``)) });
    }
  });
  test("labels and milestones also need a steady `totalCount` of different ids", () => {
    expect(read(labels(0, [label(1)], 1), "labels")).toMatchObject({ ok: true, last: true });
    expect(why(read({ ...labels(0, [label(1)], 1), totalCount: undefined }, "labels"))).toContain("totalCount");
    expect(why(read(labels(0, [label(1)], 3, { page: { offset: 0, count: 1, hasMore: false } }), "labels"))).toContain("contradicts its total");
    const page = labels(0, [label(1), label(2)], 3);
    expect(why(readTrackerListing("linear", [page, labels(2, [label(3)], 3)], "labels"))).toBe("accepted");
    expect(why(readTrackerListing("linear", [page, { ...labels(2, [label(3)], 3), totalCount: 4, page: { offset: 2, count: 1, hasMore: true } }], "labels"))).toContain("total of 4");
    expect(why(readTrackerListing("linear", [page, labels(2, [label(2)], 3)], "labels"))).toContain("appears twice");
    expect(why(readTrackerListing("linear", [milestones(0, [milestoneRow(1)], 1)], "milestones"))).toBe("accepted");
    const m = milestones(0, [milestoneRow(1)], 1);
    delete m.entities[0].milestones.page.totalCount;
    expect(why(readTrackerListing("linear", [m], "milestones"))).toContain("totalCount");
  });
});

describe("AC-STE-968.6 — pages in order", () => {
  const p1 = issues(0, [issueRow(1), issueRow(2)], true);
  const p2 = issues(2, [issueRow(3), issueRow(4)], true);
  const p3 = issues(4, [issueRow(5)], false);
  const read = (...pages: Obj[]): string => why(readTrackerListing("linear", pages));
  test("only 0, 2, 4 is one listing", () => {
    expect(read(p1, p2, p3)).toBe("accepted");
    for (const [name, pages] of Object.entries({ skipped: [p1, p3], repeated: [p1, p1, p2], reordered: [p2, p1, p3], headless: [p2, p3] })) expect({ name, why: read(...pages) }).toEqual({ name, why: expect.stringContaining("read in order from offset 0") });
    expect(read(p1, issues(2, [issueRow(2)], false))).toContain("appears twice");
    expect(read(p3, p1)).not.toBe("accepted");
    // The first page already says that nothing follows, so the second is no page of it.
    expect(read(issues(0, [issueRow(1)], false), issues(1, [issueRow(2)], false))).toContain("does not say more pages follow");
    expect(read(p1, { issues: [{ id: "STE-9", title: "x" }], hasNextPage: false })).toContain("another generation");
  });
});

/** A repository that shares nothing: its binding names no `repo_tag`. */
const plainRepo = (binding: string): string => {
  const root = mkdtempSync(join(fx.scratch, "plain-"));
  mkdirSync(join(root, "specs"));
  writeFileSync(join(root, "CLAUDE.md"), `# Plain\n\n## Project Settings\n\n${renderSettingsPointer("3.0.0")}`);
  writeFileSync(join(root, "specs", "settings.yaml"), `schema_version: 1\nmin_dpt_version: 3.0.0\ntask_tracking:\n${binding}`);
  return root;
};
const plainLinear = (): string => plainRepo(`  mode: linear\n  linear:\n    team: ${LINEAR_TEAM}\n    project: ${LINEAR_PROJECT}\n`);

/** What `decide` prints for saved files, each holding `contents[n]`. */
const decideSaved = (s: RenamedSession, title: string, contents: unknown[], root = s.root): Obj => {
  const r = s.run("create_idempotency_probe.ts", ["decide", root, ...contents.map((c) => s.file(c)), "--title", title, "--attempt", "fast"]);
  const line = r.stdout.split("\n").find((l) => l.startsWith("{"));
  if (!line) throw new Error(`decide printed no decision (exit ${r.code}): ${r.stderr}`);
  return JSON.parse(line);
};

describe("AC-STE-968.6 — decide reads a saved array of answers as the milestone door does", () => {
  const T = "Saved in one file";
  const saved = () => {
    const tracker = new RenamedLinear();
    for (let n = 1; n <= 5; n++) tracker.addIssue(`Ticket ${n}`);
    const s = newSession(tracker);
    const search = s.printed(T);
    const page = (skip: number, over: Obj = {}): Obj => tracker.answer("ListIssues", { ...search, limit: 2, skip, ...over });
    return { s, page, whole: tracker.answer("ListIssues", search), pages: [page(0), page(2), page(4)] };
  };

  test("an array decides as the same pages in files of their own", () => {
    const { s, whole, pages } = saved();
    const [p1, p2, p3] = pages;
    const outcome = (...contents: unknown[]): string => decideSaved(s, T, contents).outcome;
    expect({ raw: outcome(whole), one: outcome([whole]), array: outcome(pages), files: outcome(p1, p2, p3), both: outcome([p1, p2], p3) }).toEqual({ raw: "create", one: "create", array: "create", files: "create", both: "create" });
    // The wanted title stands on the last page only.
    expect(decideSaved(s, "Ticket 5", [pages])).toMatchObject({ outcome: "reused", key: `${LINEAR_TEAM}-105` });
  });

  test("an array proves no more than its pages do", () => {
    const { s, page, whole, pages } = saved();
    const [p1, p2, p3] = pages;
    const { page: _, ...incomplete } = p2!;
    const bad: Record<string, unknown[]> = {
      empty: [[]],
      "empty beside a whole one": [[], whole],
      nested: [[pages]],
      "nested beside a whole one": [[whole, []]],
      "no object": [[p1, null, p3]],
      "no paging": [[p1, incomplete, p3]],
      SearchEntities: [[{ results: [] }]],
      skipped: [[p1, p3]],
      headless: [[p2, p3]],
      repeated: [[p1, p1, p2, p3]],
      reordered: [[p2, p1, p3]],
      "no last page": [[p1, p2]],
      "a filter of another search": [[p1, page(2, { filter: { labels: { $any: [TAG_A, "Bug"] } } }), p3]],
      "a page read without the filter": [[p1, p2, page(4, { filter: undefined })]],
    };
    const outcomes = Object.fromEntries(Object.entries(bad).map(([name, contents]) => [name, decideSaved(s, T, contents).outcome]));
    expect(outcomes).toEqual(Object.fromEntries(Object.keys(bad).map((name) => [name, "refused"])));
  });

  test("a page of another search is named as that; without a filter there is none to compare", () => {
    const filtered = (f: unknown, p: Obj): Obj => ({ generatedFilter: f, ...p });
    const read = (...pages: Obj[]): string => why(readTrackerListing("linear", pages));
    const [p1, p2] = [issues(0, [issueRow(1)], true), issues(1, [issueRow(2)], false)];
    expect(read(filtered("a", p1), filtered("a", p2))).toBe("accepted");
    expect(read(p1, p2)).toBe("accepted");
    for (const [a, b] of [[filtered("a", p1), filtered("b", p2)], [filtered("a", p1), p2], [p1, filtered("b", p2)]]) expect(read(a!, b!)).toContain("another search");
  });

  test("a Jira file still holds one page", () => {
    const root = plainRepo("  mode: jira\n  jira:\n    project: GK\n");
    const s = newSession();
    const page = { issues: [], isLast: true };
    expect(decideSaved(s, T, [page], root).outcome).toBe("create");
    for (const contents of [[[page]], [[]]]) expect(decideSaved(s, T, contents, root)).toMatchObject({ outcome: "refused", reason: "page-unreadable" });
  });
});

describe("AC-STE-968.7 and .8 — milestone listings", () => {
  const decide = (answers: unknown, title = "Brand New") => {
    const s = newSession();
    return s.run("resolve_milestone_identity.ts", [s.root, "linear", LINEAR_PROJECT, s.file(answers), "--title", title]);
  };
  test("more than 50 windowed rows, proven whole, decide a create without a cap warning", () => {
    const r = decide([milestones(0, range(1, 50).map(milestoneRow), 60), milestones(50, range(51, 10).map(milestoneRow), 60)]);
    expect({ code: r.code, err: r.stderr }).toEqual({ code: 0, err: "" });
    expect(r.stdout).not.toMatch(/capped|not proven whole/);
  });
  test("a listing that stops before its last page is refused by both front doors, with the read to go on with", () => {
    const s = newSession();
    const file = s.file(milestones(0, [milestoneRow(1)], 2));
    const id = uuid("ab1234", 9);
    const plan = writePlanFile(s.root, { token: tokenOfLinearMilestone(id), key: id, title: "Never Listed" });
    for (const r of [s.run("resolve_milestone_identity.ts", [s.root, "linear", LINEAR_PROJECT, file, "--title", "Brand New"]), s.run("attach_project_milestone.ts", [s.root, "linear", LINEAR_PROJECT, plan, file])]) {
      expect(r.code).not.toBe(0);
      expect(r.stderr).toContain("read on with `offset` until `page.hasMore` is false");
      expect(r.stderr).not.toContain("list_milestones");
    }
  });
  test("an unwindowed array says to read with `offset` and `limit` first, then offers the question", () => {
    const flat = { entities: [{ id: PROJECT_ID, type: "Project", name: LINEAR_PROJECT, milestones: [milestoneRow(1)], entityName: "Project" }] };
    const s = newSession();
    expect(readListingFile({ mode: "linear", project: LINEAR_PROJECT, listingFile: s.file(flat) })).toMatchObject({ complete: false, unwindowed: true });
    const r = decide(flat);
    expect(r.stdout).toContain("`offset` and `limit`");
    expect(r.stdout.indexOf("Read the milestones again")).toBeLessThan(r.stdout.indexOf("Only if that read is not possible"));
    expect(r.stdout).not.toContain("list_milestones");
  });
  test("the attach front door refuses a miss in an unwindowed array, and says how to read it", () => {
    const s = newSession();
    const id = uuid("ab1234", 9);
    const plan = writePlanFile(s.root, { token: tokenOfLinearMilestone(id), key: id, title: "Never Listed" });
    const flat = { entities: [{ id: PROJECT_ID, type: "Project", name: LINEAR_PROJECT, milestones: [milestoneRow(1)], entityName: "Project" }] };
    const r = s.run("attach_project_milestone.ts", [s.root, "linear", LINEAR_PROJECT, plan, s.file(flat)]);
    expect(r.code).not.toBe(0);
    expect(r.stderr).not.toContain("list_milestones");
  });
  test("through the gate: a re-list without a window needs the operator's answer", () => {
    const s = newSession();
    const listing = s.milestones();
    expect(s.run("resolve_milestone_identity.ts", [s.root, "linear", LINEAR_PROJECT, s.file(listing.answer), "--title", "Gamma"]).code).toBe(0);
    s.milestones({ windowed: false });
    const input = { name: "Gamma", project: { id: PROJECT_ID } };
    const w = s.write("CreateProjectMilestone", input);
    expect(w.gate?.code).toBe(2);
    const remedy = w.gate!.stderr.split("\n").find((l) => l.startsWith("Remedy: "))!;
    expect(remedy).toMatch(/^Remedy: read the milestones again with `offset` and `limit` until .* Only if that read is not possible, ask the operator with AskUserQuestion/);
    s.milestones();
    expect(s.write("CreateProjectMilestone", input).gate).toMatchObject({ code: 0, stderr: "" });
  });
  test("a milestone row with an empty name proves nothing, in both front doors", () => {
    for (const name of ["", "  "]) {
      const r = decide(milestones(0, [milestoneRow(1), { ...milestoneRow(2), name }], 2));
      expect({ name, code: r.code === 0, err: r.stderr }).toEqual({ name, code: false, err: expect.stringContaining("no `name`") });
    }
  });
  test("through the gate: a re-list whose names were cut, or not asked for, does not count", () => {
    const tracker = new RenamedLinear();
    tracker.addMilestone("Alpha");
    const s = newSession(tracker);
    const listing = s.milestones();
    expect(s.run("resolve_milestone_identity.ts", [s.root, "linear", LINEAR_PROJECT, s.file(listing.answer), "--title", "Gamma"]).code).toBe(0);
    const input = { name: "Gamma", project: { id: PROJECT_ID } };
    expect(listing.answer.entities[0].milestones.items.length).toBe(1);
    const relist = (select: Obj | undefined, cut = false) => {
      const asked = { offset: 0, limit: 100, ...(select ? { select } : {}) };
      const answer = structuredClone(listing.answer);
      if (cut) for (const m of answer.entities[0].milestones.items) m.name = "";
      s.read("RetrieveEntities", { entities: [{ type: "Project", id: PROJECT_ID }], selectByType: { Project: { name: true, milestones: asked } } }, { answer });
      return s.write("CreateProjectMilestone", input).gate?.code;
    };
    // The answer still shows whole names: the request alone tells that they were cut.
    for (const name of [{ grep: "Alpha" }, { offset: 0, limit: 1 }, {}]) expect({ name, code: relist({ name }) }).toEqual({ name, code: 2 });
    expect(relist({ targetDate: true })).toBe(2);
    expect(relist({ name: true }, true)).toBe(2);
    expect(relist({ name: true })).toBe(0);
  });
  test("through the gate: a later partial re-list takes the proof from an older whole one", () => {
    const gated = (milestones: unknown, o: { entity?: Obj; more?: Obj[]; isError?: boolean; added?: string } = {}) => {
      const tracker = new RenamedLinear();
      tracker.addMilestone("Alpha");
      const s = newSession(tracker);
      const listing = s.milestones();
      expect(s.run("resolve_milestone_identity.ts", [s.root, "linear", LINEAR_PROJECT, s.file(listing.answer), "--title", "Gamma"]).code).toBe(0);
      s.milestones();
      if (o.added) tracker.addMilestone(o.added);
      const entity = o.entity ?? { type: "Project", id: PROJECT_ID };
      if (milestones !== null) s.read("RetrieveEntities", { entities: [entity, ...(o.more ?? [])], selectByType: { Project: { name: true, milestones } } }, { answer: tracker.answer("RetrieveEntities", { entities: [{ type: "Project", id: PROJECT_ID }], selectByType: { Project: { name: true, milestones: { offset: 0, limit: 100 } } } }), ...(o.isError ? { isError: true } : {}) });
      return s.write("CreateProjectMilestone", { name: "Gamma", project: { id: PROJECT_ID } }).gate!;
    };
    const run = (...a: Parameters<typeof gated>) => gated(...a).code;
    const cut = { offset: 0, limit: 100, select: { name: { grep: "Gam" } } };
    expect(run(null)).toBe(0);
    expect(run(cut, { added: "Gamma" })).toBe(2);
    expect(run(cut)).toBe(2);
    // The way out is to read again, not to ask the operator.
    const { stderr } = gated(cut);
    expect(stderr).toContain("a newer read shows them only in part");
    expect(stderr).toContain("every page, with `name`");
    expect(stderr).not.toContain("AskUserQuestion");
    expect(run({ offset: 0, limit: 100, select: { targetDate: true } }, { added: "Gamma" })).toBe(2);
    // By a slug the session cannot resolve, or beside another entity: it may be this project.
    expect(run(cut, { added: "Gamma", entity: { type: "Project", id: "dptshared-0a1b2c3d4e5f" } })).toBe(2);
    expect(run({ offset: 0, limit: 100 }, { added: "Gamma", more: [{ type: "Issue", id: `${LINEAR_TEAM}-1` }] })).toBe(2);
    // Allowed twins: a failed read, and a project read without milestones.
    expect(run(cut, { isError: true })).toBe(0);
    expect(run(undefined)).toBe(0);
  });
  test("through the gate: a read without a window, after a whole re-list, asks nothing more unless it shows the title", () => {
    const run = (added: string) => {
      const tracker = new RenamedLinear();
      tracker.addMilestone("Alpha");
      const s = newSession(tracker);
      const listing = s.milestones();
      expect(s.run("resolve_milestone_identity.ts", [s.root, "linear", LINEAR_PROJECT, s.file(listing.answer), "--title", "Gamma"]).code).toBe(0);
      s.milestones();
      const id = added === "" ? "" : tracker.addMilestone(added);
      s.milestones({ windowed: false });
      return { id, gate: s.write("CreateProjectMilestone", { name: "Gamma", project: { id: PROJECT_ID } }).gate! };
    };
    expect(run("").gate).toMatchObject({ code: 0, stderr: "" });
    expect(run("Beta").gate).toMatchObject({ code: 0, stderr: "" });
    const twin = run("Gamma");
    expect(twin.gate.code).toBe(2);
    expect(twin.gate.stderr.toLowerCase()).toContain(twin.id);
    expect(twin.gate.stderr).toContain("Gamma");
  });
  test("through the gate: a re-list window that is not read to its end takes the proof away, and a whole one gives it back", () => {
    const tracker = new RenamedLinear();
    tracker.addMilestone("Alpha");
    const s = newSession(tracker);
    const listing = s.milestones();
    expect(s.run("resolve_milestone_identity.ts", [s.root, "linear", LINEAR_PROJECT, s.file(listing.answer), "--title", "Gamma"]).code).toBe(0);
    s.milestones();
    tracker.addMilestone("Beta");
    s.milestones({ offset: 0, limit: 1 });
    const create = () => s.write("CreateProjectMilestone", { name: "Gamma", project: { id: PROJECT_ID } }).gate!.code;
    expect(create()).toBe(2);
    s.milestones();
    expect(create()).toBe(0);
  });
  test("through the gate: a re-list with no `select` counts", () => {
    const s = newSession();
    const listing = s.milestones();
    expect(s.run("resolve_milestone_identity.ts", [s.root, "linear", LINEAR_PROJECT, s.file(listing.answer), "--title", "Gamma"]).code).toBe(0);
    s.read("RetrieveEntities", { entities: [{ type: "Project", id: PROJECT_ID }], selectByType: { Project: { name: true, milestones: { offset: 0, limit: 100 } } } }, { answer: listing.answer });
    expect(s.write("CreateProjectMilestone", { name: "Gamma", project: { id: PROJECT_ID } }).gate).toMatchObject({ code: 0, stderr: "" });
  });
  test("a project entity without its `id` or its `name` does not show whose milestones it holds", () => {
    for (const project of [{ id: PROJECT_ID }, { name: LINEAR_PROJECT }]) expect({ project, why: why(readTrackerListing("linear", [milestones(0, [milestoneRow(1)], 1, project)], "milestones")) }).toEqual({ project, why: expect.stringContaining("nothing shows whose milestones these are") });
  });
  test("another project's milestones are refused, by name and by a second page's id", () => {
    const other = { id: OTHER_PROJECT_ID, name: "Someone Else" };
    expect(decide(milestones(0, [milestoneRow(1)], 1, other)).code).not.toBe(0);
    expect(decide(milestones(0, [milestoneRow(1)], 1)).code).toBe(0);
    expect(why(readTrackerListing("linear", [milestones(0, [milestoneRow(1)], 2), milestones(1, [milestoneRow(2)], 2, other)], "milestones"))).toContain("another project");
  });
});

describe("AC-STE-968.9 — one ticket", () => {
  const one = { ...issueRow(1), type: "Issue", entityName: "Issue" };
  const two = { ...issueRow(2), type: "Issue", entityName: "Issue" };
  const key = (answer: unknown, wanted?: string): string => {
    const r = readTrackerItem("linear", answer, wanted);
    return r.ok ? String(r.item.id) : r.reason;
  };
  test("the identifier is its key; the wanted entity is picked by key or id", () => {
    expect(key({ issue: { id: uuid("a0", 7), title: "x", identifier: "STE-7" } })).toBe("STE-7");
    expect(key({ entities: [one] })).toBe("STE-1");
    expect(key({ entities: [one, two] }, "STE-2")).toBe("STE-2");
    expect(key({ entities: [one, two] }, uuid("a0", 2))).toBe("STE-2");
    expect(key({ entities: [one, two] }, "STE-3")).toContain("does not hold STE-3");
    expect(key({ entities: [one, two] })).toContain("one ticket per call");
    expect(key({ entities: [{ ...one, identifier: undefined }] })).toContain("identifier");
  });
});

describe("AC-STE-968.10 — the printed search", () => {
  test("the ListIssues form, whole; without the option the old form, unchanged", () => {
    const s = newSession();
    expect(s.printed("Any title")).toEqual({
      view: { type: "Project", projectId: PROJECT_ID }, archiveMode: "all", orderBy: "createdAt", orderDirection: "ASC", limit: 50,
      filter: { labels: { $any: [TAG_A] } },
      select: { identifier: true, title: true, labels: true, project: true, team: true, projectMilestone: true, statusType: true },
    });
    const old = s.run("create_idempotency_probe.ts", ["query", s.root, "--title", "Any title"]);
    expect(old.stdout).toBe(`${JSON.stringify({ team: LINEAR_TEAM, project: LINEAR_PROJECT, label: TAG_A, fields: ["title", "labels", "projectMilestone", "project", "team", "statusType"], limit: 250 })}\n`);
  });
});

/** A session that read the project and the tag label, ready to search. */
function ready(tracker = new RenamedLinear(), o: { label?: boolean } = {}): RenamedSession {
  const s = newSession(tracker);
  s.milestones();
  if (o.label !== false) s.tagLabel();
  return s;
}
const refusal = (o: Obj): string => `${o.outcome} ${o.reason}: ${o.detail}`;

describe("AC-STE-968.11 — decide reads the printed search, and no other", () => {
  const T = "Same title";
  test("rows and a proven miss, over several pages", () => {
    const tracker = new RenamedLinear();
    for (const n of range(1, 60)) tracker.addIssue(`Filler ${n}`);
    const hit = tracker.addIssue(T);
    const s = ready(tracker);
    const ids = s.search(T);
    expect(ids.length).toBe(2);
    expect(s.decide(T, ids).out).toMatchObject({ outcome: "reused", key: hit.key });
    expect(s.decide("Unseen", s.search("Unseen")).out.outcome).toBe("create");
    expect(s.decide(T, ids.slice(1)).out.outcome).toBe("refused");
    expect(s.decide(T, ids.slice(0, 1)).out.outcome).not.toBe("create");
    const empty = ready();
    expect(empty.decide(T, empty.search(T)).out.outcome).toBe("create");
  });
  for (const [name, over] of Object.entries({
    "an extra filter": { filter: { labels: { $any: [TAG_A] }, title: { $contains: "x" } } },
    "another label": { filter: { labels: { $any: [TAG_B] } } },
    "active tickets only": { archiveMode: "active" },
    "a smaller page": { limit: 10 },
    "a narrower select": { select: { identifier: true, title: true } },
  })) {
    test(`refused with ${name}`, () => {
      const s = ready();
      expect(s.decide(T, s.search(T, { over })).out).toMatchObject({ outcome: "refused", reason: "page-violates-query" });
    });
  }
  test("a named call whose tool name is no text is not the search", () => {
    const s = ready();
    s.log.toolUse({ toString: 1 } as unknown as string, {});
    const lines = readFileSync(s.log.file, "utf-8").trimEnd().split("\n");
    const id = JSON.parse(lines[lines.length - 1]!).message.content[0].id;
    for (const ids of [[id], [...s.search(T), id]]) expect(s.decide(T, ids).out).toMatchObject({ outcome: "refused", reason: "page-unreadable" });
  });
  test("the project id must be shown to be the bound project's, and only one may carry its name", () => {
    const unread = newSession();
    unread.tagLabel();
    expect(refusal(unread.decide(T, unread.search(T)).out)).toContain("which project");
    const other = ready();
    other.milestones({ projectId: OTHER_PROJECT_ID });
    expect(refusal(other.decide(T, other.search(T, { projectId: OTHER_PROJECT_ID })).out)).toContain("Someone Else");
    const twin = ready();
    twin.read("RetrieveEntities", { entities: [{ type: "Project", id: uuid("b0", 9) }] }, { answer: { entities: [{ id: uuid("b0", 9), type: "Project", name: LINEAR_PROJECT, entityName: "Project" }] } });
    expect(refusal(twin.decide(T, twin.search(T)).out)).toContain("more than one project");
  });
});

describe("AC-STE-968.11 — the project id, and a call that names none", () => {
  test("a `ListIssues` call without a `view` is refused with the search to run", () => {
    const s = ready();
    const { view: _, ...input } = s.printed("Viewless");
    const { out } = s.decide("Viewless", [s.read("ListIssues", input, { answer: issues(0, [], false) }).id]);
    expect(refusal(out)).toContain("did not run the printed search");
    expect(refusal(out)).toContain("--linear-project-id <uuid>");
  });
  test("`query` takes a uuid for the project id, and no `--repo-tag`", () => {
    const s = ready();
    const code = (...args: string[]) => s.run("create_idempotency_probe.ts", ["query", s.root, "--title", "Asked", ...args]).code;
    expect(code("--linear-project-id", PROJECT_ID)).toBe(0);
    expect(code("--linear-project-id", LINEAR_PROJECT)).toBe(2);
    expect(code("--repo-tag", PROJECT_ID)).toBe(2);
  });
});

describe("AC-STE-968.22 — a row of another team", () => {
  const T = "Brand New Team Row";
  const OTHER_TEAM = { id: uuid("c0", 4), name: "Other", key: "OTH" };
  /** `decide` on the printed search, answered with these rows of title T, each changed by its own patch. */
  const decided = (rows: { key: string; team?: typeof OTHER_TEAM; patch?: (row: Obj) => void }[]) => {
    const tracker = new RenamedLinear();
    for (const r of rows) tracker.addIssue(T, { key: r.key, ...(r.team ? { team: r.team } : {}) });
    const s = ready(tracker);
    const page = tracker.answer("ListIssues", s.printed(T));
    expect(page.issues.length).toBe(rows.length);
    for (const r of rows) r.patch?.(page.issues.find((x: Obj) => x.identifier === r.key));
    return s.decide(T, [s.read("ListIssues", s.printed(T), { answer: page }).id]).out;
  };
  const REFUSED = { outcome: "refused", reason: "page-violates-query" };
  const retitled = (r: Obj) => (r.title = "Something Else");
  test("another team, read from the row, with another title: passed over, so the create goes on", () => {
    expect(decided([{ key: "OTH-4", team: OTHER_TEAM, patch: retitled }]).outcome).toBe("create");
  });
  test("a row of the older `list_issues` is never passed over, whatever its `team` holds", () => {
    const s = ready();
    const row = { id: "OTH-3", title: "Something Else", labels: [TAG_A], project: LINEAR_PROJECT, team: { key: "OTH", name: "Other" } };
    const saved = s.run("create_idempotency_probe.ts", ["decide", s.root, s.file({ issues: [row], hasNextPage: false }), "--title", T, "--attempt", "fast"]);
    expect(JSON.parse(saved.stdout.split("\n").find((l) => l.startsWith("{"))!)).toMatchObject(REFUSED);
  });
  test("another team's open ticket with the wanted title: refused, naming the ticket and both teams, from the transcript and from a file", () => {
    const tracker = new RenamedLinear();
    const theirs = tracker.addIssue(` ${T} `, { key: "OTH-4", team: OTHER_TEAM });
    const s = ready(tracker);
    const both = () => {
      const file = s.file(tracker.answer("ListIssues", s.printed(T)));
      const saved = s.run("create_idempotency_probe.ts", ["decide", s.root, file, "--title", T, "--attempt", "fast"]);
      return [s.decide(T, s.search(T)).out, JSON.parse(saved.stdout.split("\n").find((l) => l.startsWith("{"))!)];
    };
    for (const out of both()) {
      expect(out).toMatchObject(REFUSED);
      for (const word of ["OTH-4", "OTH", `"${LINEAR_TEAM}"`, "team", "another title"]) expect(out.detail).toContain(word);
    }
    theirs.statusType = "completed";
    for (const out of both()) expect(out.outcome).toBe("create");
    theirs.statusType = "backlog";
    theirs.title = "Something Else";
    for (const out of both()) expect(out.outcome).toBe("create");
  });
  test("a binding whose team is not the key Linear uses now never proves our ticket absent", () => {
    // The row is ours; only the binding's key is stale. The row's title is the wanted one.
    const ours = { key: "NEW-4", team: { id: uuid("c0", 5), name: "Renamed", key: "NEW" } };
    expect(decided([ours])).toMatchObject(REFUSED);
  });
  test("no team, and a team that cannot be read: not passed over", () => {
    for (const patch of [(r: Obj) => delete r.team, (r: Obj) => (r.team = null), (r: Obj) => (r.team = "Other"), (r: Obj) => (r.team = { id: OTHER_TEAM.id, name: "Other" }), (r: Obj) => (r.team = { ...OTHER_TEAM, key: 7 })])
      // Under another title too: the wanted one is refused already for being the wanted one.
      for (const retitle of [false, true]) expect(decided([{ key: "OTH-4", team: OTHER_TEAM, patch: (r) => (patch(r), retitle && retitled(r)) }])).toMatchObject(REFUSED);
  });
  test("a team that its own identifier contradicts: not passed over", () => {
    expect(decided([{ key: "OTH-4", team: OTHER_TEAM, patch: (r) => (r.team = { ...OTHER_TEAM, key: "THR" }) }])).toMatchObject(REFUSED);
    expect(decided([{ key: `${LINEAR_TEAM}-700`, patch: (r) => (r.team = OTHER_TEAM) }]).outcome).toBe("reused");
  });
  test("our own team's row beside another team's is found, in either order", () => {
    const own = { key: `${LINEAR_TEAM}-700` };
    const other = { key: "OTH-4", team: OTHER_TEAM };
    for (const rows of [[own, { ...other, patch: retitled }], [{ ...other, patch: retitled }, own]]) expect(decided(rows)).toMatchObject({ outcome: "reused", key: own.key });
    // Our own open ticket of that title shows that the binding's team is right: join it, make no second one.
    for (const rows of [[own, other], [other, own]]) expect(decided(rows)).toMatchObject({ outcome: "reused", key: own.key });
    // A closed one of ours, or one with another title, is no ticket to join, so the doubt stays.
    for (const patch of [(x: Obj) => (x.statusType = "completed"), retitled]) expect(decided([{ ...own, patch }, other])).toMatchObject(REFUSED);
  });
  test("our own team's row is not passed over when the binding spells the team another way", () => {
    const file = [join(fx.a.root, "specs", "settings.yaml"), join(fx.a.root, "CLAUDE.md")].find((f) => existsSync(f) && readFileSync(f, "utf-8").includes(`team: ${LINEAR_TEAM}`))!;
    const before = readFileSync(file, "utf-8");
    try {
      for (const [team, title] of [LINEAR_TEAM.toLowerCase(), new RenamedLinear().addIssue("x").team.name].flatMap((t) => [[t, T], [t, "Something Else"]])) {
        writeFileSync(file, before.replace(`team: ${LINEAR_TEAM}`, `team: ${team}`));
        const tracker = new RenamedLinear();
        tracker.addIssue(title, { key: `${LINEAR_TEAM}-700` });
        const s = ready(tracker, { label: false });
        s.tagLabel({ view: { type: "Team", team: { key: team } } });
        expect({ team, title, out: s.decide(T, s.search(T)).out }).toEqual({ team, title, out: expect.objectContaining(REFUSED) });
      }
    } finally {
      writeFileSync(file, before);
    }
  });
  test("another team's row that does not match the rest of the search is not passed over", () => {
    for (const patch of [(r: Obj) => (r.labels = []), (r: Obj) => (r.project = { id: OTHER_PROJECT_ID, name: "Someone Else" })])
      for (const retitle of [false, true]) expect(decided([{ key: "OTH-4", team: OTHER_TEAM, patch: (r) => (patch(r), retitle && retitled(r)) }])).toMatchObject(REFUSED);
  });
});

describe("AC-STE-968.12 and .13 — saved files, and SearchEntities", () => {
  const T = "From a file";
  const fromFile = (s: RenamedSession, answer: unknown) => s.run("create_idempotency_probe.ts", ["decide", s.root, s.file(answer), "--title", T, "--attempt", "fast"]);
  test("an empty saved listing is refused where the repository is shared; one with rows is read", () => {
    const tracker = new RenamedLinear();
    const s = newSession(tracker);
    const search = s.printed(T);
    const empty = fromFile(s, tracker.answer("ListIssues", search));
    expect(empty.stdout + empty.stderr).toContain("--from-transcript");
    expect(empty.stdout).not.toContain('"outcome":"create"');
    tracker.addIssue("Another");
    expect(fromFile(s, tracker.answer("ListIssues", search)).stdout).toContain('"outcome":"create"');
  });
  test("without a `repo_tag` an empty saved listing is accepted, as an empty old page is", () => {
    const root = plainLinear();
    const s = newSession();
    const empty = issues(0, [], false);
    for (const content of [empty, [empty], { issues: [], hasNextPage: false }]) expect(decideSaved(s, T, [content], root).outcome).toBe("create");
    for (const content of [empty, [empty]]) expect(decideSaved(s, T, [content])).toMatchObject({ outcome: "refused", detail: expect.stringContaining("--from-transcript") });
  });
  test("SearchEntities proves nothing, and the message names ListIssues", () => {
    const r = fromFile(newSession(), { results: [{ id: PROJECT_ID, type: "Project", name: LINEAR_PROJECT }] });
    expect(r.stdout).not.toContain('"outcome":"create"');
    expect(r.stdout + r.stderr).toContain("ListIssues");
  });
});

describe("AC-STE-968.14 — the bug label", () => {
  const live = label(1, { name: "Bug", retiredAt: null, archivedAt: null });
  const check = (listing: unknown): string => {
    try {
      return checkBugTrackerType({ mode: "linear", label: "Bug", listing });
    } catch (e) {
      return (e as Error).message;
    }
  };
  test("live passes; absent, retired, archived or undated is refused", () => {
    expect(check(labels(0, [live], 1))).toBe("Bug");
    expect(check([labels(0, [label(2)], 2), labels(1, [live], 2)])).toBe("Bug");
    expect(check(labels(0, [label(2)], 1))).toContain("does not exist");
    expect(check(labels(0, [label(2)], 2))).toContain("more pages follow");
    expect(check(labels(0, [{ ...live, name: "bug" }], 1))).toContain("does not exist");
    expect(check(labels(0, [{ ...live, retiredAt: "2026-01-01T00:00:00Z" }], 1))).toContain("is retired");
    expect(check(labels(0, [{ ...live, archivedAt: "2026-01-01T00:00:00Z" }], 1))).toContain("is retired");
    expect(check(labels(0, [label(1, { name: "Bug" })], 1))).toContain("`retiredAt` and `archivedAt`");
  });
});

describe("AC-STE-968.15 — ownership of a fetched ticket", () => {
  test("through the gate: our tag beside a label without a name shows no whole label list", () => {
    const tracker = new RenamedLinear();
    const mine = tracker.addIssue("Ours");
    const update = (more: Obj[]) => {
      const s = newSession(tracker);
      const select = { identifier: true, title: true, labels: true, description: true, creator: true, project: true, team: true };
      const input = { entities: [{ type: "Issue", id: mine.key }], selectByType: { Issue: select } };
      const answer = tracker.answer("RetrieveEntities", input);
      answer.entities[0].labels.push(...more);
      s.read("RetrieveEntities", input, { answer });
      return s.write("UpdateIssue", { issue: { id: mine.id }, title: "New" }).gate!;
    };
    expect(update([{ id: uuid("d0", 8), name: "Bug" }])).toMatchObject({ code: 0, stderr: "" });
    const gate = update([{ id: uuid("d0", 8) }]);
    expect(gate.code).toBe(2);
    expect(gate.stderr).toContain("missing fields the ownership verdict needs: labels");
  });
  test("through the gate: a cut fetch is the newest one, so an older whole one proves nothing any more", () => {
    const whole = { identifier: true, title: true, labels: true, description: true, creator: true, project: true, team: true, statusType: true };
    const run = (second: Obj | null, o: { id?: (i: { key: string; id: string }) => string; relabel?: boolean; isError?: boolean } = {}) => {
      const tracker = new RenamedLinear();
      const mine = tracker.addIssue("Ours");
      const s = newSession(tracker);
      s.ticket(mine.key, whole);
      if (o.relabel !== false) mine.labels = [TAG_B];
      if (second) {
        const answer = tracker.answer("RetrieveEntities", { entities: [{ type: "Issue", id: mine.key }], selectByType: { Issue: whole } });
        s.read("RetrieveEntities", { entities: [{ type: "Issue", id: o.id?.(mine) ?? mine.key }], selectByType: { Issue: second } }, { answer, ...(o.isError ? { isError: true } : {}) });
      }
      return s.write("UpdateIssue", { issue: { id: mine.id }, title: "New" }).gate!;
    };
    expect(run(null).code).toBe(0); // nothing newer was seen
    // However the request names it, the answer says which ticket was read.
    for (const id of [(i: { id: string }) => `https://linear.app/fixture/issue/${i.id}`, () => "OLD-9", (i: { key: string }) => ` ${i.key} `, () => "https://elsewhere.example/browse/9"]) {
      expect(run(whole, { id }).code).toBe(2);
      expect(run({ ...whole, labels: { limit: 1 } }, { id }).code).toBe(2);
      expect(run(whole, { id, relabel: false })).toMatchObject({ code: 0, stderr: "" });
    }
    // Nothing but the answer's id tells which ticket this narrow read by a former key shows.
    const tracker = new RenamedLinear();
    const mine = tracker.addIssue("Ours");
    const s = newSession(tracker);
    s.ticket(mine.key, whole);
    mine.labels = [TAG_B];
    const answer = tracker.answer("RetrieveEntities", { entities: [{ type: "Issue", id: mine.key }], selectByType: { Issue: { labels: true } } });
    expect(JSON.stringify(answer)).not.toContain(mine.key);
    s.read("RetrieveEntities", { entities: [{ type: "Issue", id: "OLD-9" }], selectByType: { Issue: { labels: true } } }, { answer });
    expect(s.write("UpdateIssue", { issue: { id: mine.id }, title: "New" }).gate!.code).toBe(2);
    const url = (i: { key: string }) => `https://linear.app/fixture/issue/${i.key}/ours`;
    for (const id of [undefined, (i: { id: string }) => i.id, url]) {
      const gate = run({ ...whole, description: { limit: 1 } }, { id });
      expect(gate.code).toBe(2);
      expect(gate.stderr).toContain("read `description` only in part");
      expect(gate.stderr).toContain("does not count");
      expect(run(whole, { id }).code).toBe(2);
      expect(run(whole, { id, relabel: false })).toMatchObject({ code: 0, stderr: "" });
    }
    // Still ours, yet the newest look at it was partial: read it again. A failed read showed nothing.
    expect(run({ ...whole, description: { limit: 1 } }, { relabel: false }).code).toBe(2);
    expect(run({ ...whole, description: { limit: 1 } }, { relabel: false, isError: true }).code).toBe(0);
  });
  test("through the gate: a later fetch that did not ask for the needed fields is named, with the read to repeat", () => {
    const whole = { identifier: true, title: true, labels: true, description: true, creator: true, project: true, team: true, statusType: true };
    const start = () => {
      const tracker = new RenamedLinear();
      const mine = tracker.addIssue("Ours");
      const s = newSession(tracker);
      s.ticket(mine.key, whole);
      return { s, mine, update: () => s.write("UpdateIssue", { issue: { id: mine.id }, title: "New" }).gate! };
    };
    for (const [select, lacks] of [
      [{ statusType: true }, ["identifier", "title", "labels", "description", "creator", "project"]],
      [{ identifier: true, statusType: true }, ["title", "labels", "description", "creator", "project"]],
      [{ ...whole, labels: undefined }, ["labels"]],
    ] as [Obj, string[]][]) {
      const { s, mine, update } = start();
      s.ticket(mine.key, JSON.parse(JSON.stringify(select)));
      const gate = update();
      expect(gate.code).toBe(2);
      expect(gate.stderr).toContain(`did not ask for ${lacks.map((f) => `\`${f}\``).join(", ")}`);
      expect(gate.stderr).toContain("does not count");
      s.read("RetrieveEntities", JSON.parse(/RetrieveEntities (\{.*?\}) on the same server/.exec(gate.stderr)![1]!));
      expect(update()).toMatchObject({ code: 0, stderr: "" });
    }
    // Both faults in one fetch; and a failed fetch is neither counted nor named.
    const both = start();
    both.s.ticket(both.mine.key, { identifier: true, title: true, description: true, creator: true, project: true, labels: { limit: 1 } });
    expect(both.update().stderr).toContain("read `labels` only in part");
    const failed = start();
    failed.s.read("RetrieveEntities", { entities: [{ type: "Issue", id: failed.mine.key }], selectByType: { Issue: { statusType: true } } }, { isError: true });
    expect(failed.update()).toMatchObject({ code: 0, stderr: "" });
    // Nor does a failed whole fetch hide the fault of the narrow one before it.
    const hidden = start();
    hidden.s.ticket(hidden.mine.key, { identifier: true, statusType: true });
    hidden.s.read("RetrieveEntities", { entities: [{ type: "Issue", id: hidden.mine.key }], selectByType: { Issue: whole } }, { isError: true });
    expect(hidden.update()).toMatchObject({ code: 2, stderr: expect.stringContaining("did not ask for `title`") });
    // A whole fetch of another repository's ticket is refused for what it says, not for how it was read.
    const { s, mine, update } = start();
    mine.labels = [TAG_B];
    s.ticket(mine.key, whole);
    expect(update().stderr).not.toContain("does not count");
  });
  test("through the gate: a fetch recorded without a readable input is passed over, not stumbled on", () => {
    const tracker = new RenamedLinear();
    const mine = tracker.addIssue("Ours");
    for (const input of [undefined, null, "text", { entities: null, selectByType: null }, { entities: [null, { type: "Issue", id: mine.key }], selectByType: { Issue: null } }]) {
      const s = newSession(tracker);
      s.ticket(mine.key);
      s.read("RetrieveEntities", input as unknown as Obj, { answer: { entities: [] } });
      const gate = s.write("UpdateIssue", { issue: { id: mine.id }, title: "New" }).gate!;
      expect({ input, code: gate.code, broke: /TypeError|undefined is not|null is not/.test(gate.stderr) }).toEqual({ input, code: input && typeof input === "object" && Array.isArray(input.entities) ? 2 : 0, broke: false });
    }
  });
  test("through the gate: a fetch that asked for a cut field shows no ownership", () => {
    const tracker = new RenamedLinear();
    const mine = tracker.addIssue("Ours");
    const whole = { identifier: true, title: true, labels: true, description: true, creator: true, project: true, team: true, statusType: true };
    const update = (select: Obj) => {
      const s = newSession(tracker);
      const answer = tracker.answer("RetrieveEntities", { entities: [{ type: "Issue", id: mine.key }], selectByType: { Issue: whole } });
      s.read("RetrieveEntities", { entities: [{ type: "Issue", id: mine.key }], selectByType: { Issue: select } }, { answer });
      return s.write("UpdateIssue", { issue: { id: mine.id }, title: "New" }).gate!;
    };
    expect(update(whole)).toMatchObject({ code: 0, stderr: "" });
    // The answer shown is whole: the request alone tells that a second repository's tag may be cut off.
    for (const cut of [{ labels: { select: { name: { grep: TAG_A } } } }, { labels: { offset: 0, limit: 1 } }, { description: { limit: 1 } }, { creator: { select: { id: true } }, project: { select: { name: true } } }]) {
      const gate = update({ ...whole, ...cut });
      expect({ cut, code: gate.code }).toEqual({ cut, code: 2 });
      // The refusal names each cut field and no other, and gives the read to repeat.
      const fields = Object.keys(cut);
      expect(gate.stderr).toContain(`read ${fields.map((f) => `\`${f}\``).join(", ")} only in part`);
      expect(gate.stderr).toContain("does not count");
      const again = JSON.parse(/RetrieveEntities (\{.*?\}) on the same server/.exec(gate.stderr)![1]!);
      expect(again).toEqual({ entities: [{ type: "Issue", id: mine.key }], selectByType: { Issue: expect.objectContaining(Object.fromEntries(["identifier", "labels", "description", "creator", "project", "team"].map((f) => [f, true]))) } });
      // Run as printed, that read opens the way.
      const s = newSession(tracker);
      s.read("RetrieveEntities", again);
      expect(s.write("UpdateIssue", { issue: { id: mine.id }, title: "New" }).gate).toMatchObject({ code: 0, stderr: "" });
    }
  });
  const fetched = (over: Partial<Parameters<RenamedLinear["addIssue"]>[1]> & Obj = {}, drop?: string): Obj => {
    const t = new RenamedLinear();
    const i = t.addIssue("Fetched", over);
    const a = t.answer("RetrieveEntities", { entities: [{ type: "Issue", id: i.key }], selectByType: { Issue: { identifier: true, title: true, labels: true, description: true, creator: true, project: true, team: true, statusType: true } } });
    if (drop) delete a.entities[0][drop];
    return a;
  };
  const verdict = (ticket: unknown): string => {
    try {
      return decideTicketOwnership({ projectRoot: fx.a.root, ticket }).verdict;
    } catch (e) {
      return (e as Error).message;
    }
  };
  test("the tag decides; a missing field is refused by its name; a trashed ticket is nobody's", () => {
    expect(verdict(fetched())).toBe("owned");
    expect(verdict(fetched({ labels: [TAG_B] }))).toBe("foreign-repo");
    expect(verdict(fetched({ labels: [] }))).toBe("unowned");
    for (const field of ["identifier", "labels", "description", "creator"]) expect({ field, said: verdict(fetched({}, field)) }).toEqual({ field, said: expect.stringContaining(field) });
    expect(missingOwnershipFields(fx.a.root, fetched({}, "creator"))).toEqual(["creator"]);
    expect(verdict(fetched({ trashed: true }))).toContain("trash");
  });
  test("a trashed ticket is not reused: the create decision passes over it as closed", () => {
    const tracker = new RenamedLinear();
    tracker.addIssue("Deleted one", { trashed: true });
    const s = ready(tracker);
    expect(s.decide("Deleted one", s.search("Deleted one")).out.outcome).toBe("create");
  });
  test("the milestone's children listing of a release reads the new pages", () => {
    const ms = uuid("ab12cd", 1);
    const row = { ...issueRow(5), labels: [{ id: uuid("d0", 1), name: TAG_A }], description: "", creator: { id: uuid("f0", 1), name: "X" }, project: { id: PROJECT_ID, name: LINEAR_PROJECT }, projectMilestone: { id: ms, name: "M" }, statusType: "backlog" };
    const grade = (listing: unknown) => gradeChildren({ listing, adapter: "linear", milestone: tokenOfLinearMilestone(ms), repoTag: TAG_A, declaredTags: [TAG_B], ownKeys: ["STE-5"], partial: false, source: "fixture" });
    expect(grade(issues(0, [row], false))).toEqual({ refusal: null, count: 1 });
    expect(grade(issues(0, [row], true)).refusal).toContain("last page");
  });
});

describe("AC-STE-968.16 — the re-list's age and place", () => {
  const at = (secondsAgo: number): string => new Date(Date.now() - secondsAgo * 1000).toISOString();
  const create = (relist: (s: RenamedSession) => void) => {
    const s = newSession();
    const first = s.milestones();
    expect(s.run("resolve_milestone_identity.ts", [s.root, "linear", LINEAR_PROJECT, s.file(first.answer), "--title", "Gamma"]).code).toBe(0);
    relist(s);
    return s.write("CreateProjectMilestone", { name: "Gamma", project: { id: PROJECT_ID } });
  };
  test("after the decision and within 120 s, or refused", () => {
    expect(create((s) => s.milestones({ at: at(100) })).gate?.code).toBe(0);
    expect(create((s) => s.milestones({ at: at(130) })).gate?.code).toBe(2);
    expect(create(() => {}).gate?.code).toBe(2);
  });
  test("a re-list whose `offset` is no number does not count, and is refused as one that was not made", () => {
    const relist = (offset: unknown) => (s: RenamedSession): void => {
      const input = { entities: [{ type: "Project", id: PROJECT_ID }], selectByType: { Project: { name: true, milestones: { offset, limit: 100, select: { name: true } } } } };
      s.read("RetrieveEntities", input, { answer: milestones(0, [], 0) });
    };
    for (const offset of [{ toString: 1 }, [0], {}, true]) expect({ offset, said: create(relist(offset)).gate?.stderr }).toEqual({ offset, said: expect.stringContaining("no later, complete listing") });
    expect(create(relist(0)).gate?.code).toBe(0);
  });
  test("a page chain counts from its first page to its last; half of one does not", () => {
    const tracker = new RenamedLinear();
    for (const n of range(1, 3)) tracker.addMilestone(`Old ${n}`);
    const go = (offsets: number[]) => {
      const s = newSession(tracker);
      expect(s.run("resolve_milestone_identity.ts", [s.root, "linear", LINEAR_PROJECT, s.file(s.milestones().answer), "--title", "Gamma"]).code).toBe(0);
      for (const offset of offsets) s.milestones({ offset, limit: 2 });
      return s.write("CreateProjectMilestone", { name: "Gamma", project: { id: uuid("b0", 1) } }).gate?.code;
    };
    expect({ first: go([0]), last: go([2]), swapped: go([2, 0]) }).toEqual({ first: 2, last: 2, swapped: 2 });
    expect(go([0, 2])).toBe(0);
  });
});

describe("AC-STE-968.17 — the older answers read as they did", () => {
  test("every recorded old-shape listing and item is still read, and not as a renamed one", () => {
    const dir = join(import.meta.dir, "fixtures", "live-shapes", "linear");
    const seen: string[] = [];
    for (const f of readdirSync(dir)) {
      const answer = JSON.parse(readFileSync(join(dir, f), "utf-8"));
      const body = answer.answer ?? answer.response ?? answer;
      const key = f.startsWith("list_issues") ? "issues" : f.startsWith("list_issue_labels") ? "labels" : f.startsWith("list_milestones") ? "milestones" : null;
      if (key === null || !Array.isArray(body[key])) continue;
      const r = readTrackerListing("linear", [body], key);
      seen.push(f);
      if (key !== "milestones") expect({ f, ok: r.ok, renamed: "renamed" in r }).toEqual({ f, ok: true, renamed: false });
    }
    expect(seen.length).toBeGreaterThanOrEqual(3);
  });
});

describe("AC-STE-968.18 — closed", () => {
  test("completed, canceled and duplicate are closed, for the verdict and for decide", () => {
    for (const [statusType, closed] of Object.entries({ completed: true, canceled: true, duplicate: true, backlog: false, started: false })) {
      expect({ statusType, closed: linearClosed({ statusType }) }).toEqual({ statusType, closed });
      const tracker = new RenamedLinear();
      tracker.addIssue("Closed or not", { statusType });
      const s = ready(tracker);
      const { out } = s.decide("Closed or not", s.search("Closed or not"));
      expect({ statusType, reused: out.outcome === "reused" }).toEqual({ statusType, reused: !closed });
    }
  });
});

describe("AC-STE-968.21 — the tag's own label", () => {
  const T = "Labelled";
  const answered = (rows: Obj[], o: { over?: Obj; answer?: unknown; server?: string; isError?: boolean } = {}) => {
    const s = ready(undefined, { label: false });
    s.tagLabel(o.over, { answer: o.answer ?? labels(0, rows, rows.length), ...(o.server ? { server: o.server } : {}), ...(o.isError ? { isError: true } : {}) });
    return s.decide(T, s.search(T));
  };
  const exact = label(1, { name: TAG_A });
  const upper = label(2, { name: TAG_A.toUpperCase() });
  const NEEDS = 'Call ListIssueLabels with {"name":"shr-app-a","view":{"type":"Team","team":{"key":"STE"}},"archiveMode":"all"}';

  test("the exact plain label lets it go on; another spelling beside it is named in one line", () => {
    expect(answered([exact]).out.outcome).toBe("create");
    const both = answered([exact, upper]);
    expect(both.out.outcome).toBe("create");
    expect(both.run.stdout.split("\n").filter((l) => l.startsWith("note: ")).length).toBe(1);
    expect(both.run.stdout).toContain(upper.name);
    expect(both.run.stdout.match(/dpt-receipt: /g)?.length).toBe(1);
  });
  test("only another spelling is refused, with both ways out", () => {
    const { out } = answered([upper]);
    expect(refusal(out)).toContain("Correct repo_tag in the binding");
    expect(refusal(out)).toContain("have a person rename the label");
  });
  test("a group of that name does not count, and a row that does not say is refused", () => {
    expect(refusal(answered([{ ...exact, isGroup: true }, upper]).out)).toContain("Correct repo_tag");
    const { isGroup: _, ...silent } = exact;
    expect(refusal(answered([silent]).out)).toContain("isGroup");
  });
  test("a row without a name, or with a name the read did not ask for, proves nothing", () => {
    const { name: _, ...nameless } = exact;
    expect(refusal(answered([nameless]).out)).toContain(NEEDS);
    expect(refusal(answered([{ ...exact, name: `area/${TAG_A}` }]).out)).toContain(NEEDS);
    expect(refusal(answered([exact, { ...upper, name: `area/${TAG_A}` }]).out)).toContain(NEEDS);
  });
  test("a later read that shows less than the whole takes the proof from an older one", () => {
    const later = (over: Obj, o: { isError?: boolean; server?: string } = {}) => {
      const s = ready();
      s.tagLabel(over, { answer: labels(0, [upper], 1), ...o });
      return s.decide(T, s.search(T)).out;
    };
    expect(refusal(later({}))).toContain("Correct repo_tag");
    for (const over of [{ archiveMode: "active" }, { name: TAG_A.toUpperCase() }, { name: undefined }, { view: { type: "Workspace" } }, { view: undefined }, { view: { type: "Team", team: { name: "Fixture" } } }, { onlyMine: true }]) expect({ over, says: refusal(later(over)) }).toEqual({ over, says: expect.stringContaining(NEEDS) });
    // Allowed twins: another label, another team, another server, a failed read.
    for (const [over, o] of [[{ name: "Bug" }], [{ view: { type: "Team", team: { key: "OTH" } } }], [{ archiveMode: "active" }, { isError: true }], [{ archiveMode: "active" }, { server: "other_linear" }]] as [Obj, Obj?][]) expect({ over, outcome: later(over, o).outcome }).toEqual({ over, outcome: "create" });
  });
  test("no such label in a complete answer: no ticket can carry it", () => {
    expect(answered([]).out.outcome).toBe("create");
  });
  test("an incomplete, narrower or other answer is refused, and the read is named", () => {
    const bad: Record<string, ReturnType<typeof answered>> = {
      incomplete: answered([], { answer: labels(0, [exact], 2) }),
      "another name": answered([exact], { over: { name: TAG_B } }),
      "another case": answered([exact], { over: { name: TAG_A.toUpperCase() } }),
      "active only": answered([exact], { over: { archiveMode: "active" } }),
      "another team": answered([exact], { over: { view: { type: "Team", team: { key: "OTH" } } } }),
      "workspace view": answered([exact], { over: { view: { type: "Workspace" } } }),
      "without workspace labels": answered([exact], { over: { view: { type: "Team", team: { key: LINEAR_TEAM }, includeWorkspaceLabels: false } } }),
      "without inherited labels": answered([exact], { over: { view: { type: "Team", team: { key: LINEAR_TEAM }, includeInheritedLabels: false } } }),
      "another server": answered([exact], { server: "claude_ai_Linear" }),
      "an error": answered([exact], { isError: true }),
    };
    for (const [name, r] of Object.entries(bad)) expect({ name, said: refusal(r.out) }).toEqual({ name, said: expect.stringContaining(NEEDS) });
  });
  test("a saved listing with rows needs no label answer", () => {
    const tracker = new RenamedLinear();
    tracker.addIssue("Another");
    const s = newSession(tracker);
    const file = s.file(tracker.answer("ListIssues", s.printed(T)));
    expect(s.run("create_idempotency_probe.ts", ["decide", s.root, file, "--title", T, "--attempt", "fast"]).stdout).toContain('"outcome":"create"');
  });
});
