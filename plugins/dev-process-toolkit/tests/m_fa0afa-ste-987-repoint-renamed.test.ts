// STE-987 — `--projects` and `--statuses` read the renamed Linear server's answers.
//
// The two shapes are tests/fixtures/m_fa0afa-ste-987/ListProjects.json and
// RetrieveEntities.team-statuses.json. No test calls Linear. A refusal test
// first passes the whole answer, so it cannot go green by refusing everything.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { decideRows, parseRepointArgs, routeRepoint, type RowResult } from "../adapters/_shared/src/repoint_tracker_binding";
import { isLinearKnowingTool } from "../adapters/_shared/src/tracker_answer";
import {
  jiraProjects,
  linearClaudeMdText,
  linearStatuses,
  LINEAR_URL,
  readClaudeMd,
  receiptFiles,
  rowLine,
  runRepoint,
  verdict,
  writeMcpJson,
  writeTrackerConfig,
} from "./_repoint_fixture";
import { commitAll, makeSpanFixture } from "./_span_fixture";

type Obj = Record<string, any>;
const T = 120_000;
const shape = (name: string): Obj =>
  JSON.parse(readFileSync(join(import.meta.dir, "fixtures", "m_fa0afa-ste-987", name), "utf-8")).answer;
const clone = <V>(v: V): V => structuredClone(v);

const PROJECTS = shape("ListProjects.json");
const TEAM_READ = shape("RetrieveEntities.team-statuses.json");

/** The whole project list, cut into two pages. */
function projectPages(): Obj[] {
  return [0, 1].map((i) => ({ totalCount: 2, page: { offset: i, count: 1 }, projects: [clone(PROJECTS.projects[i])] }));
}

/** The whole status list, cut into two pages (2 rows, then 1). */
function statusPages(): Obj[] {
  const cut = (offset: number, end: number): Obj => {
    const a = clone(TEAM_READ);
    const states = a.entities[0].issueStates;
    states.items = states.items.slice(offset, end);
    states.page = { offset, count: end - offset, totalCount: 3, hasMore: end < 3 };
    return a;
  };
  return [cut(0, 2), cut(2, 3)];
}

/** The team read with one edit. */
function teamWith(edit: (team: Obj) => void): Obj {
  const a = clone(TEAM_READ);
  edit(a.entities[0]);
  return a;
}

/** A project page with one edit. */
function projectsWith(edit: (page: Obj) => void): Obj {
  const a = clone(PROJECTS);
  edit(a);
  return a;
}

const OLD_PROJECTS = { projects: [{ id: "p-1", name: "New Proj" }], hasNextPage: false };
const OLD_STATUSES = linearStatuses(["Todo", "In Progress", "Done"]) as Obj[];

interface Linear {
  root: string;
  file(content: unknown): string;
  cleanup(): void;
}

function makeLinear(team: string): Linear {
  const span = makeSpanFixture("M_ste987");
  const lst = mkdtempSync(join(tmpdir(), "dpt-ste987-"));
  writeFileSync(join(span.a, "CLAUDE.md"), linearClaudeMdText({ team, project: "Old Proj" }));
  writeMcpJson(span.a, { linear: LINEAR_URL });
  writeTrackerConfig(span.a, "linear", ["Todo", "In Progress", "Done"]);
  commitAll(span.a, "linear fixture");
  let n = 0;
  return {
    root: span.a,
    file(content) {
      const p = join(lst, `${++n}.json`);
      writeFileSync(p, JSON.stringify(content));
      return p;
    },
    cleanup() {
      try {
        span.cleanup();
      } finally {
        rmSync(lst, { recursive: true, force: true });
      }
    },
  };
}

let keyed: Linear;
let named: Linear;
beforeAll(() => {
  keyed = makeLinear("ABC");
  named = makeLinear("Example Team");
}, T);
afterAll(() => {
  keyed?.cleanup();
  named?.cleanup();
});

/** Decide the rows (nothing is written) and return rows 1 and 4. */
async function decide(projects: unknown, statuses: unknown, extra: string[] = [], f: Linear = keyed): Promise<{ r1: RowResult; r4: RowResult }> {
  const args = parseRepointArgs([
    f.root, "linear", "New Proj",
    "--projects", f.file(projects),
    "--containers", f.file({ milestones: [] }),
    "--statuses", f.file(statuses),
    ...extra,
  ]);
  const route = routeRepoint(args);
  if (route.kind !== "rows") throw new Error(`fixture: the route is ${route.kind}, not rows`);
  const rows = await decideRows(args, route);
  return { r1: rows.find((r) => r.row === 1)!, r4: rows.find((r) => r.row === 4)! };
}

async function row1(projects: unknown): Promise<RowResult> {
  return (await decide(projects, OLD_STATUSES)).r1;
}

async function row4(statuses: unknown, extra: string[] = [], f: Linear = keyed): Promise<RowResult> {
  return (await decide(OLD_PROJECTS, statuses, extra, f)).r4;
}

/** The whole answer passes row 1; the broken one refuses. Returns the refusal's reason. */
async function refusesProjects(broken: unknown, whole: unknown = projectPages()): Promise<string> {
  const ok = await row1(whole);
  expect(ok.verdict, ok.reason).toBe("PASS");
  const r = await row1(broken);
  expect(r.verdict, r.reason).toBe("REFUSE");
  return r.reason;
}

/** The whole answer passes row 4; the broken one refuses. Returns the refusal's reason. */
async function refusesStatuses(broken: unknown, whole: unknown = statusPages()): Promise<string> {
  const ok = await row4(whole);
  expect(ok.verdict, ok.reason).toBe("PASS");
  const r = await row4(broken);
  expect(r.verdict, r.reason).toBe("REFUSE");
  return r.reason;
}

describe("AC-STE-987.1 — the older server's answers still pass (control)", () => {
  test("an older project page and a bare status array pass rows 1 and 4", async () => {
    const { r1, r4 } = await decide(OLD_PROJECTS, OLD_STATUSES);
    expect([r1.verdict, r4.verdict]).toEqual(["PASS", "PASS"]);
  }, T);
});

describe("AC-STE-987.2 — one file holds one raw answer or an array of them", () => {
  test("one raw renamed project answer passes row 1", async () => {
    const r = await row1(PROJECTS);
    expect(r.verdict, r.reason).toBe("PASS");
  }, T);

  test("an array of renamed project pages passes row 1", async () => {
    const r = await row1(projectPages());
    expect(r.verdict, r.reason).toBe("PASS");
  }, T);

  test("one raw team read passes row 4", async () => {
    const r = await row4(TEAM_READ);
    expect(r.verdict, r.reason).toBe("PASS");
  }, T);

  test("an array of team read pages passes row 4", async () => {
    const r = await row4(statusPages());
    expect(r.verdict, r.reason).toBe("PASS");
  }, T);

  test("a missing project page is refused, saying that one file holds every page", async () => {
    const reason = await refusesProjects([projectPages()[0]]);
    expect(reason).toMatch(/every page|all (the |of the )?pages|one file/i);
  }, T);

  test("a missing status page is refused, saying that one file holds every page", async () => {
    const reason = await refusesStatuses([statusPages()[0]]);
    expect(reason).toMatch(/every page|all (the |of the )?pages|one file/i);
  }, T);

  test("an array that holds pages of the older server is refused", async () => {
    await refusesProjects([
      { projects: [{ id: "p-1", name: "New Proj" }], hasNextPage: true, cursor: "c1" },
      { projects: [{ id: "p-2", name: "Old Proj" }], hasNextPage: false },
    ]);
  }, T);

  test("an array that holds a Jira page is refused", async () => {
    await refusesProjects([jiraProjects(["New Proj"])]);
  }, T);

  test("an array that holds an older status array is refused", async () => {
    await refusesStatuses([OLD_STATUSES]);
  }, T);
});

describe("AC-STE-987.3 — renamed project pages count only as a whole list", () => {
  test("a first page that does not start at offset 0 is refused, naming the offset", async () => {
    const reason = await refusesProjects(projectsWith((a) => (a.page.offset = 1)), PROJECTS);
    expect(reason).toMatch(/offset|start|row 0/i);
  }, T);

  test("a gap between two pages is refused", async () => {
    const pages = projectPages();
    pages[1]!.page.offset = 2;
    await refusesProjects(pages);
  }, T);

  test("MUTATION: ignoring totalCount — fewer rows than totalCount is refused, naming the total", async () => {
    const reason = await refusesProjects(projectsWith((a) => (a.totalCount = 3)), PROJECTS);
    expect(reason).toMatch(/totalCount|\b3\b/);
  }, T);

  test("pages that give different totalCount values are refused", async () => {
    const pages = projectPages();
    pages[0]!.totalCount = 3;
    await refusesProjects(pages);
  }, T);

  test("a page with no totalCount is refused, naming it", async () => {
    const reason = await refusesProjects(projectsWith((a) => delete a.totalCount), PROJECTS);
    expect(reason).toMatch(/totalCount/);
  }, T);

  test("MUTATION: accepting a second page that repeats an id is caught — refused", async () => {
    const pages = projectPages();
    pages[1]!.projects[0].id = pages[0]!.projects[0].id;
    await refusesProjects(pages);
  }, T);

  test("two rows with one id are refused, although each has a uuid of its own", async () => {
    const reason = await refusesProjects(
      projectsWith((a) => {
        a.projects.forEach((row: Obj, i: number) => (row.uuid = `d0000000-0000-4000-8000-00000000000${i}`));
        a.projects[1].id = a.projects[0].id;
      }),
      PROJECTS,
    );
    expect(reason).toMatch(/\bid\b/);
  }, T);

  test("a page that holds every row and says hasMore: true contradicts itself and is refused", async () => {
    const reason = await refusesProjects(projectsWith((a) => (a.page.hasMore = true)), PROJECTS);
    expect(reason).toMatch(/hasMore/);
  }, T);

  test("a page that says hasMore: false although its total is higher is refused", async () => {
    const pages = projectPages();
    pages[0]!.page.hasMore = false;
    await refusesProjects(pages);
  }, T);

  test("the one-file hint stands only where a page is missing or out of order", async () => {
    const hint = /One file holds every page/;
    expect(await refusesProjects([projectPages()[0]])).toMatch(hint);
    expect(await refusesProjects(projectPages().reverse())).toMatch(hint);
    // Rows copied out by hand: the refusal names them as rows and says what to save.
    const copied = await refusesProjects(PROJECTS.projects, PROJECTS);
    expect(copied).toMatch(hint);
    expect(copied).toMatch(/project rows/);
    for (const other of [[OLD_PROJECTS, OLD_PROJECTS], [{}], [{ error: "x" }], [...PROJECTS.projects, {}]]) {
      expect(await refusesProjects(other, PROJECTS)).not.toMatch(/project rows|One file holds/);
    }
    expect(await refusesProjects(projectsWith((a) => (a.generatedFilter = {})), PROJECTS)).not.toMatch(hint);
    expect(await refusesProjects(projectsWith((a) => delete a.projects[1].id), PROJECTS)).not.toMatch(hint);
    expect(await refusesStatuses(teamWith((t) => (t.key = "XYZ")), TEAM_READ)).not.toMatch(hint);
  }, T);

  test("a row with no string id is refused, naming id", async () => {
    const reason = await refusesProjects(projectsWith((a) => delete a.projects[1].id), PROJECTS);
    expect(reason).toMatch(/\bid\b/);
  }, T);

  test("a row with no string name is refused, naming name", async () => {
    const reason = await refusesProjects(projectsWith((a) => (a.projects[1].name = 7)), PROJECTS);
    expect(reason).toMatch(/name/);
  }, T);
});

describe("AC-STE-987.4 — a filtered project list is refused", () => {
  const filtered = { and: [{ state: { eq: "started" } }] };

  test("MUTATION: accepting generatedFilter — a filtered answer is refused though its total fits", async () => {
    const reason = await refusesProjects(projectsWith((a) => (a.generatedFilter = filtered)), PROJECTS);
    expect(reason).toMatch(/generatedFilter|filter/i);
  }, T);

  test("a generatedFilter on the second page alone is refused", async () => {
    const pages = projectPages();
    pages[1]!.generatedFilter = filtered;
    const reason = await refusesProjects(pages);
    expect(reason).toMatch(/generatedFilter|filter/i);
  }, T);
});

describe("AC-STE-987.5 — renamed statuses count only as a whole list of the declared team", () => {
  test("a first page that does not start at offset 0 is refused", async () => {
    await refusesStatuses(teamWith((t) => (t.issueStates.page.offset = 1)), TEAM_READ);
  }, T);

  test("a last page that still says hasMore is refused", async () => {
    await refusesStatuses(teamWith((t) => Object.assign(t.issueStates.page, { hasMore: true, totalCount: 4 })), TEAM_READ);
  }, T);

  test("pages out of order are refused", async () => {
    await refusesStatuses(statusPages().reverse());
  }, T);

  test("fewer rows than totalCount is refused", async () => {
    await refusesStatuses(teamWith((t) => (t.issueStates.page.totalCount = 4)), TEAM_READ);
  }, T);

  test("more rows than totalCount is refused, naming the total", async () => {
    const reason = await refusesStatuses(teamWith((t) => (t.issueStates.page.totalCount = 2)), TEAM_READ);
    expect(reason).toMatch(/totalCount/);
  }, T);

  test("a repeated status row is refused", async () => {
    const pages = statusPages();
    pages[1]!.entities[0].issueStates.items[0] = clone(pages[0]!.entities[0].issueStates.items[0]);
    await refusesStatuses(pages);
  }, T);

  test("MUTATION: accepting another team's key — the read of team XYZ is refused, naming the keys", async () => {
    const reason = await refusesStatuses(teamWith((t) => (t.key = "XYZ")), TEAM_READ);
    expect(reason).toContain("XYZ");
    expect(reason).toContain("ABC");
  }, T);

  test("another team's key on the second page alone is refused", async () => {
    const pages = statusPages();
    pages[1]!.entities[0].key = "XYZ";
    await refusesStatuses(pages);
  }, T);

  test("a page that holds two teams is refused", async () => {
    const two = clone(TEAM_READ);
    two.entities.push(clone(two.entities[0]));
    await refusesStatuses(two, TEAM_READ);
  }, T);

  test("--team, when given, is the declared key: its read passes although the binding names another", async () => {
    const r = await row4(teamWith((t) => (t.key = "XYZ")), ["--team", "XYZ"]);
    expect(r.verdict, r.reason).toBe("PASS");
  }, T);

  test("a binding that holds a team name is refused with --team <KEY> as the way on", async () => {
    const r = await row4(TEAM_READ, [], named);
    expect(r.verdict, r.reason).toBe("REFUSE");
    expect(r.reason).toContain("--team <KEY>");
  }, T);

  test("a binding that holds a team name passes with --team", async () => {
    const r = await row4(TEAM_READ, ["--team", "ABC"], named);
    expect(r.verdict, r.reason).toBe("PASS");
  }, T);
});

describe("AC-STE-987.6 — a bare array is the older server's form only", () => {
  const rowsWith = (edit: (row: Obj) => void): Obj[] => {
    const a = clone(OLD_STATUSES);
    edit(a[1]!);
    return a;
  };

  test("MUTATION: accepting a bare array with stateType — refused, asking for the raw answers", async () => {
    const reason = await refusesStatuses(rowsWith((r) => (r.stateType = "started")), OLD_STATUSES);
    expect(reason).toMatch(/raw (answer|read)/i);
  }, T);

  test("a bare array with a row that carries position is refused, asking for the raw answers", async () => {
    const reason = await refusesStatuses(rowsWith((r) => (r.position = 1)), OLD_STATUSES);
    expect(reason).toMatch(/raw (answer|read)/i);
  }, T);

  test("MUTATION: accepting a bare array with a row that lacks type — refused, asking for the raw answers", async () => {
    const reason = await refusesStatuses(rowsWith((r) => delete r.type), OLD_STATUSES);
    expect(reason).toMatch(/raw (answer|read)/i);
  }, T);

  test("the items of a team read, copied out by hand, are refused", async () => {
    await refusesStatuses(TEAM_READ.entities[0].issueStates.items, OLD_STATUSES);
  }, T);
});

describe("AC-STE-987.7 — pages of the two servers in one file are refused", () => {
  test("a renamed project page followed by an older one is refused", async () => {
    await refusesProjects([projectPages()[0], { projects: [{ id: "p-2", name: "Old Proj" }], hasNextPage: false }]);
  }, T);

  test("a team read followed by an older status array is refused", async () => {
    await refusesStatuses([statusPages()[0], OLD_STATUSES]);
  }, T);
});

describe("AC-STE-987.8 — the whole command on renamed answers", () => {
  const PROJECT_ENTITY = {
    entities: [
      {
        id: "b0000000-0000-4000-8000-000000000001",
        name: "New Proj",
        entityName: "Project",
        milestones: { page: { offset: 0, count: 0, totalCount: 0, hasMore: false }, items: [] },
      },
    ],
  };
  const argv = (f: Linear, projects: unknown, statuses: unknown): string[] => [
    f.root, "linear", "New Proj",
    "--projects", f.file(projects),
    "--containers", f.file(PROJECT_ENTITY),
    "--statuses", f.file(statuses),
  ];

  test("every row passes, the binding moves and the receipt is written", () => {
    const f = makeLinear("ABC");
    try {
      const before = readClaudeMd(f.root);
      const r = runRepoint(argv(f, projectPages(), statusPages()));
      const seen = `${r.stdout}\n${r.stderr}`;
      expect([1, 4, 5, 6, 7].map((n) => verdict(r.stdout, n)), seen).toEqual(["PASS", "PASS", "PASS", "PASS", "PASS"]);
      expect(r.code, seen).toBe(0);
      expect(readClaudeMd(f.root)).toBe(before.replace("project: Old Proj\n", "project: New Proj\n"));
      expect(receiptFiles(f.root)).toHaveLength(1);
    } finally {
      f.cleanup();
    }
  }, T);

  for (const [left, projects, statuses, n] of [
    ["project", () => [projectPages()[0]], () => statusPages(), 1],
    ["status", () => projectPages(), () => [statusPages()[0]], 4],
  ] as const) {
    test(`with one ${left} page left out it exits 1 and writes nothing`, () => {
      const f = makeLinear("ABC");
      try {
        const before = readClaudeMd(f.root);
        const r = runRepoint(argv(f, projects(), statuses()));
        const other = n === 1 ? 4 : 1;
        expect(verdict(r.stdout, other), `the whole list passes its row\n${r.stdout}\n${r.stderr}`).toBe("PASS");
        expect(verdict(r.stdout, n), rowLine(r.stdout, n)).toBe("REFUSE");
        expect(r.code).toBe(1);
        expect(readClaudeMd(f.root)).toBe(before);
        expect(receiptFiles(f.root)).toHaveLength(0);
      } finally {
        f.cleanup();
      }
    }, T);
  }
});

describe("AC-STE-987.9 — the write gate's known tools are unchanged (control)", () => {
  test("the tools that make an id known stay; the two reads this FR parses do not join them", () => {
    expect(["RetrieveEntities", "ListIssues", "ListProjects", "CreateIssueLabel", "BulkUpdateIssue"].map(isLinearKnowingTool)).toEqual([
      true, true, false, false, false,
    ]);
  });
});
