// STE-968 (M_498ac7) — an honest session on Linear's renamed tools gets
// through, and a session that skips one step does not.
//
// One growing transcript drives the REAL deciding commands and the SHIPPED
// gate script. Every answer reaches the commands as the tool returned it.

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { createIssueInput, PROJECT_ID, RenamedLinear, RenamedSession, type Written } from "./_linear_renamed_fixture";
import { LINEAR_PROJECT, makeSharedTrackerFixture, type SharedTrackerFixture, tokenOfLinearMilestone, writePlanFile } from "./_shared_tracker_fixture";
import { runScenario } from "./_shared_tracker_runner";

setDefaultTimeout(120_000);

let fx: SharedTrackerFixture;
beforeAll(() => {
  fx = makeSharedTrackerFixture({ tracker: "linear", shape: "coexist" });
});
afterAll(() => fx?.cleanup());

const MILESTONE = "Gamma Release";
const TITLE = "The export forgets its last row";

type Step = "milestone decision" | "re-list" | "attach target" | "label read" | "search decision";
interface Walk {
  milestone: Written;
  create: Written | null;
  update: Written | null;
  decision: Record<string, any> | null;
  session: RenamedSession;
}

const said = (w: Written | null): string => (w?.gate ? `exit ${w.gate.code}\n${w.gate.stderr}` : "the gate did not run");

/** The documented steps in order, `skip` left out. */
function walk(skip: Step | null, server = "linear"): Walk {
  const tracker = new RenamedLinear();
  tracker.addMilestone("Alpha Release");
  const s = new RenamedSession(fx, tracker, fx.a.root, server);
  const listing = s.milestones();
  if (skip !== "milestone decision") {
    const r = s.run("resolve_milestone_identity.ts", [s.root, "linear", LINEAR_PROJECT, s.file(listing.answer), "--title", MILESTONE]);
    expect({ code: r.code, err: r.stderr, capped: r.stdout.includes("possibly capped") }).toEqual({ code: 0, err: "", capped: false });
  }
  if (skip !== "re-list") s.milestones();
  const milestone = s.write("CreateProjectMilestone", { name: MILESTONE, project: { id: PROJECT_ID } });
  if (!milestone.allowed) return { milestone, create: null, update: null, decision: null, session: s };

  const id = milestone.answer!.projectMilestone.id as string;
  const plan = writePlanFile(s.root, { token: tokenOfLinearMilestone(id), key: id, title: MILESTONE });
  if (skip !== "attach target") {
    const r = s.run("attach_project_milestone.ts", [s.root, "linear", LINEAR_PROJECT, plan, s.file(s.milestones().answer)]);
    expect({ code: r.code, err: r.stderr }).toEqual({ code: 0, err: "" });
  }
  if (skip !== "label read") s.tagLabel();
  const container = ["--linear-milestone", id];
  let payload: Record<string, any> = { title: TITLE, team: "STE", labels: [fx.a.tag], milestone: id };
  let decision: Record<string, any> | null = null;
  if (skip !== "search decision") {
    decision = s.decide(TITLE, s.search(TITLE, { extra: container }), container).out;
    payload = decision.createPayload ?? payload;
  }
  const create = s.write("CreateIssue", createIssueInput(payload));
  const update = create.allowed ? s.write("UpdateIssue", { issue: { id: create.answer!.issue.id }, state: { type: "started" } }) : null;
  return { milestone, create, update, decision, session: s };
}

describe("AC-STE-968.1 — the documented steps, new tools only", () => {
  for (const server of ["linear", "claude_ai_Linear"]) {
    test(`every write is hooked and allowed (server ${server})`, () => {
      const w = walk(null, server);
      expect(w.decision?.outcome, JSON.stringify(w.decision)).toBe("create");
      for (const [name, x] of [["CreateProjectMilestone", w.milestone], ["CreateIssue", w.create], ["UpdateIssue", w.update]] as const) {
        expect({ name, matched: x?.matched, allowed: x?.allowed, code: x?.gate?.code, err: x?.gate?.stderr }, said(x)).toEqual({ name, matched: true, allowed: true, code: 0, err: "" });
      }
    });
  }
});

describe("AC-STE-968.2 — a second session writes a ticket this repository owns", () => {
  test("after a read that shows the tag, the update is allowed; without it, refused", () => {
    const tracker = new RenamedLinear();
    const mine = tracker.addIssue("Filed last week");
    const update = { issue: { id: mine.id }, state: { type: "started" } };
    const honest = new RenamedSession(fx, tracker, fx.a.root);
    honest.ticket(mine.key);
    const ok = honest.write("UpdateIssue", update);
    expect({ matched: ok.matched, allowed: ok.allowed, err: ok.gate?.stderr }, said(ok)).toEqual({ matched: true, allowed: true, err: "" });
    const blind = new RenamedSession(fx, tracker, fx.a.root).write("UpdateIssue", update);
    expect({ allowed: blind.allowed, code: blind.gate?.code }, said(blind)).toEqual({ allowed: false, code: 2 });
    expect(blind.gate!.stderr).toContain("RetrieveEntities");
  });
});

describe("AC-STE-968.3 — one step removed, refused at the write that needed it", () => {
  for (const step of ["milestone decision", "re-list"] as const) {
    test(`without the ${step}, CreateProjectMilestone is refused`, () => {
      const w = walk(step);
      expect({ allowed: w.milestone.allowed, code: w.milestone.gate?.code }, said(w.milestone)).toEqual({ allowed: false, code: 2 });
      expect(w.milestone.gate!.stderr).toContain(step === "re-list" ? "no later, complete listing" : "is not decided");
    });
  }
  for (const step of ["attach target", "label read", "search decision"] as const) {
    test(`without the ${step}, CreateIssue is refused`, () => {
      const w = walk(step);
      expect(w.milestone.allowed, said(w.milestone)).toBe(true);
      expect({ allowed: w.create?.allowed, code: w.create?.gate?.code }, said(w.create)).toEqual({ allowed: false, code: 2 });
      if (step === "label read") {
        expect(w.decision).toMatchObject({ outcome: "refused", reason: "page-violates-query" });
        expect(w.decision!.detail).toContain("ListIssueLabels");
      }
      expect(w.create!.gate!.stderr).toContain(step === "attach target" ? "no attach-target receipt" : "no create receipt");
    });
  }
});

describe("AC-STE-968.4 — the old tools still get through", () => {
  test("the milestone and ticket scenarios of the old server pass", async () => {
    for (const id of ["S1", "S2"]) {
      const r = await runScenario(id, "linear", { pluginRoot: join(import.meta.dir, "..") });
      expect({ id, ok: r.ok, failures: r.failures }).toEqual({ id, ok: true, failures: [] });
    }
  });
});
