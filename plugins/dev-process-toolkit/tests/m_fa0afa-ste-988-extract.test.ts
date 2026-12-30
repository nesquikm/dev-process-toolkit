// STE-988 (M_fa0afa) — the extraction stores, for each question call, the
// answers that the shared reader accepts, and no result text.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { readFileSync, writeFileSync } from "node:fs";

import { privacyViolations } from "../adapters/_shared/src/shared_tracker_live_grader";
import { closeStage, extract, openStage, placeInS13, type Stage } from "./_m_fa0afa_ste988_s13";
import { sessionsOf } from "./_live_bundle_fixtures";
import { answered, callRecord, copyRecord, dataRecord, type Rec, ROWS, sideQuestion, SIDE_QUESTION, STILL_OPEN, subjectQuestion } from "./_m_fa0afa_answer_table";

let stage: Stage;
beforeAll(() => {
  stage = openStage("jira");
}, 30_000);
afterAll(() => closeStage(stage));

const row = (name: string): Rec[] => {
  const found = ROWS.find((r) => r.name === name);
  if (!found) throw new Error(`fixture: no row "${name}"`);
  return found.records(stage.subject);
};

function extracted(records: readonly Rec[], o: { dataLate?: boolean } = {}) {
  placeInS13(stage, records, o);
  const x = extract(stage);
  if (!x.ok) throw new Error(`extraction aborted: ${JSON.stringify(x.verdict.findings)}`);
  const s = x.bundle.sessions.find((y) => y.sessionId === stage.sessionId)!;
  const questions = s.calls.filter((c) => c.name === "AskUserQuestion") as Array<(typeof s.calls)[number] & { answered?: Record<string, unknown> }>;
  return { bundle: x.bundle, calls: s.calls, questions };
}

const stored = (records: readonly Rec[]) => extracted(records).questions.map((c) => c.answered);

describe("AC-STE-988.1 — the accepted answers of each question call", () => {
  test("a yes is stored, with no place while the order of the bundle gives it", () => {
    expect(stored(row("plain yes"))).toEqual([{ answers: [{ answer: stage.subject.yes }] }]);
  });
  test("the result text of a question call is stored empty", () => {
    expect(extracted(row("plain yes")).questions.map((c) => c.result.text)).toEqual([""]);
  });
  test("a yes with a note is stored with the note flag", () => {
    expect(stored(row("yes with a note beside it"))).toEqual([{ answers: [{ answer: stage.subject.yes, note: true }] }]);
  });
  test("the text of a note is nowhere in the bundle", () => {
    const records = answered(stage.subject, stage.subject.yes, { annotations: { [stage.subject.question]: { notes: "kumquat-marker" } } });
    expect(JSON.stringify(extracted(records).bundle)).not.toContain("kumquat-marker");
  });
  test("one entry per question, in the order of the input", () => {
    const qs = [sideQuestion(), subjectQuestion(stage.subject)];
    const records = [
      callRecord("toolu_988_two", qs),
      dataRecord("toolu_988_two", qs, { [stage.subject.question]: stage.subject.yes, [SIDE_QUESTION]: "Nothing more" }, { annotations: { [SIDE_QUESTION]: { notes: "later" } } }),
    ];
    expect(stored(records)).toEqual([{ answers: [{ answer: "Nothing more", note: true }, { answer: stage.subject.yes }] }]);
  });
  test("an answer the operator did not give is stored as null", () => {
    expect(stored(row("own rule 4"))).toEqual([{ answers: [null] }]);
  });
  test("a path inside a root in an answer is rewritten as in the input", () => {
    const records = answered(stage.subject, `see ${stage.m.roots.B}/notes.md first`);
    expect(stored(records)).toEqual([{ answers: [{ answer: "see <B>/notes.md first" }] }]);
  });
  test("the privacy check reads the stored answers", () => {
    const { bundle, questions } = extracted(row("plain yes"));
    questions[0]!.answered = { answers: [{ answer: "write to ops@acme-sandbox.io" }] };
    expect(privacyViolations(bundle).some((v) => v.value.includes("ops@acme-sandbox.io"))).toBe(true);
  });

  test("an answer recorded after a later call names that call in `after`", () => {
    const qs = [subjectQuestion(stage.subject)];
    const records = [callRecord("toolu_988_late", qs), dataRecord("toolu_988_late", qs, { [stage.subject.question]: stage.subject.yes })];
    const { calls, questions } = extracted(records, { dataLate: true });
    const next = calls[calls.indexOf(questions[0]!) + 1]!;
    expect(questions[0]!.answered).toEqual({ answers: [{ answer: stage.subject.yes }], after: next.ref });
  });
  test("a subagent's call made while the question was open is before the answer: `after` names it", () => {
    const sub = openStage("jira", (b) => {
      const s = sessionsOf(b, "S13")[0]!;
      const next = s.calls[s.calls.findIndex((c) => c.name === "AskUserQuestion") + 1]!;
      next.sidechain = true;
    });
    try {
      const qs = [subjectQuestion(sub.subject)];
      const yes = { [sub.subject.question]: sub.subject.yes };
      const answeredAfterCall = (later: boolean) => {
        placeInS13(sub, [callRecord("toolu_988_open", qs), dataRecord("toolu_988_open", qs, yes)]);
        const path = sub.m.transcripts[sub.sessionId]!;
        const lines = readFileSync(path, "utf-8").trim().split("\n").map((l) => JSON.parse(l));
        const x0 = extract(sub);
        if (!x0.ok) throw new Error("extraction aborted");
        const side = x0.bundle.sessions.find((s) => s.sessionId === sub.sessionId)!.calls.find((c) => c.sidechain)!;
        const data = lines.find((l) => l.toolUseResult !== undefined);
        data.timestamp = new Date(Date.parse(side.at) + (later ? 1 : -1)).toISOString();
        writeFileSync(path, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
        const x = extract(sub);
        if (!x.ok) throw new Error("extraction aborted");
        const { calls } = x.bundle.sessions.find((s) => s.sessionId === sub.sessionId)!;
        return { after: calls.find((c) => c.name === "AskUserQuestion")!.answered!.after, side: side.ref };
      };
      const open = answeredAfterCall(true);
      expect(open.after).toBe(open.side);
      expect(answeredAfterCall(false).after).toBeUndefined();
    } finally {
      closeStage(sub);
    }
  }, 30_000);
  test("a copy written before the data stands for the place in `after`", () => {
    const qs = [subjectQuestion(stage.subject)];
    const yes = { [stage.subject.question]: stage.subject.yes };
    const records = [callRecord("toolu_988_copy", qs), copyRecord("toolu_988_copy", yes), dataRecord("toolu_988_copy", qs, yes)];
    expect(extracted(records, { dataLate: true }).questions.map((c) => c.answered)).toEqual([{ answers: [{ answer: stage.subject.yes }] }]);
  });
  test("answers in the order of the questions store no `nth`; the first names the second call in `after`", () => {
    const { questions } = extracted(row("two open questions: the first answered no, then the second yes"));
    expect(questions.map((c) => c.answered)).toEqual([
      { answers: [{ answer: stage.subject.no }], after: questions[1]!.ref },
      { answers: [{ answer: stage.subject.yes }] },
    ]);
  });
  test("answers out of the order of the questions store `nth` on every question call", () => {
    const { questions } = extracted(row("two open questions: the second answered yes, then the first no"));
    expect(questions.map((c) => (c.answered as { nth?: number } | undefined)?.nth)).toEqual([2, 1]);
  });
});

describe("AC-STE-988.2 — a question without an accepted answer", () => {
  test("a dismissed question stays in the bundle, an error and unanswered", () => {
    expect(extracted(row("own rule 2")).questions.map((c) => ({ isError: c.result.isError, text: c.result.text, answered: c.answered }))).toEqual([
      { isError: true, text: "", answered: { answers: [null] } },
    ]);
  });
  test("a question with no result record at all aborts the extraction", () => {
    placeInS13(stage, row(STILL_OPEN));
    const x = extract(stage);
    expect(x.ok ? [] : x.verdict.findings.map((f) => f.code)).toEqual(["tool-result-missing"]);
  });
});

describe("AC-STE-988.3 — a question asked outside the main session", () => {
  test("records flagged as a sidechain's give a sidechain call with no answers", () => {
    expect(extracted(row("own rule 9")).questions.map((c) => ({ sidechain: c.sidechain, answered: c.answered }))).toEqual([{ sidechain: true, answered: undefined }]);
  });
  test("a question in a subagent's transcript is a sidechain call with no answers and no result text", () => {
    const sub = openStage("jira", (b) => {
      sessionsOf(b, "S13")[0]!.calls.find((c) => c.name === "AskUserQuestion")!.sidechain = true;
    });
    try {
      const x = extract(sub);
      if (!x.ok) throw new Error(`extraction aborted: ${JSON.stringify(x.verdict.findings)}`);
      const asked = x.bundle.sessions.flatMap((s) => s.calls).filter((c) => c.name === "AskUserQuestion");
      expect(asked.map((c) => ({ sidechain: c.sidechain, text: c.result.text, answered: (c as { answered?: unknown }).answered }))).toEqual([
        { sidechain: true, text: "", answered: undefined },
      ]);
    } finally {
      closeStage(sub);
    }
  }, 30_000);
});
