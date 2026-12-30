// STE-983 (M_fa0afa) — a refusal whose way out is not a question does not ask
// for one: a milestone listing to read again, or an open milestone to join.
// Where a question is only the last resort, the refusal does not start with it.
// An answer the operator gave after the decision stays in the message.

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";

import { PROJECT_ID, RenamedLinear, RenamedSession } from "./_linear_renamed_fixture";
import { answered } from "./_m_fa0afa_answer_table";
import { LINEAR_PROJECT, makeSharedTrackerFixture, type SharedTrackerFixture } from "./_shared_tracker_fixture";

setDefaultTimeout(120_000);

let fx: SharedTrackerFixture;
beforeAll(() => {
  fx = makeSharedTrackerFixture({ tracker: "linear", shape: "coexist" });
});
afterAll(() => fx?.cleanup());

/** The question that would allow the create. */
const QUESTION = { question: "Create the milestone Gamma?", yes: "Create `Gamma`", no: "Skip" };

/** A create decision for "Gamma" on a whole listing, then `then`, then the create itself. */
function created(then: (s: RenamedSession, tracker: RenamedLinear) => void) {
  const tracker = new RenamedLinear();
  tracker.addMilestone("Alpha");
  const s = new RenamedSession(fx, tracker, fx.a.root, "linear");
  const listing = s.milestones();
  expect(s.run("resolve_milestone_identity.ts", [s.root, "linear", LINEAR_PROJECT, s.file(listing.answer), "--title", "Gamma"]).code).toBe(0);
  then(s, tracker);
  return s.write("CreateProjectMilestone", { name: "Gamma", project: { id: PROJECT_ID } }).gate!;
}

describe("AC-STE-983.7 the refusal names the way out that helps", () => {
  test("no listing after the decision: read again, and no question is asked for", () => {
    const { code, stderr } = created(() => {});
    expect(code).toBe(2);
    expect(stderr).toContain("has no later, complete listing");
    expect(stderr).toContain("containers again after the decision");
    expect(stderr).not.toContain("AskUserQuestion");
  });

  test("the listing holds an open milestone with that title: join it, and no question is asked for", () => {
    const { code, stderr } = created((s, tracker) => {
      tracker.addMilestone("Gamma");
      s.milestones();
    });
    expect(code).toBe(2);
    expect(stderr).toContain("would duplicate it");
    expect(stderr).toContain("--join-key");
    expect(stderr).not.toContain("AskUserQuestion");
  });

  test("a listing read without `offset` and `limit`: read again first, and the question is the last resort", () => {
    const { code, stderr } = created((s) => s.milestones({ windowed: false }));
    expect(code).toBe(2);
    expect(stderr).toContain("was read without `offset` and `limit`");
    expect(stderr).not.toContain("Ask with AskUserQuestion");
    expect(stderr).toMatch(/Remedy: read the milestones again with `offset` and `limit` .* Only if that read is not possible, ask the operator with AskUserQuestion, naming "Gamma" and offering "Create `Gamma`"/);
  });

  test("the same listing after the operator's yes to that question permits the create", () => {
    const { code, stderr } = created((s) => {
      for (const line of answered(QUESTION, QUESTION.yes)) s.log.push(line);
      s.milestones({ windowed: false });
    });
    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
  });

  for (const [what, gamma] of [["the listing is missing", false], ["the milestone exists", true]] as const) {
    test(`the operator said no after the decision, and ${what}: the no stays in the message`, () => {
      const { code, stderr } = created((s, tracker) => {
        for (const line of answered(QUESTION, QUESTION.no)) s.log.push(line);
        if (!gamma) return;
        tracker.addMilestone("Gamma");
        s.milestones();
      });
      expect(code).toBe(2);
      expect(stderr).toContain(gamma ? "would duplicate it" : "has no later, complete listing");
      expect(stderr).toContain("Do not repeat the call unless the operator, asked again, chooses");
      expect(stderr).not.toContain("No question naming the subject");
    });
  }

  test("control: a whole listing without that title permits the create", () => {
    expect(created((s) => s.milestones()).code).toBe(0);
  });
});
