// STE-988 (M_fa0afa) AC-STE-988.3, .4 — the order in time of questions, answers and a subagent's
// calls, from the transcripts through extraction and grading.

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { gradeBundle } from "../adapters/_shared/src/shared_tracker_live_grader";
import { closeStage, extract, openStage, placeInS13, type Stage } from "./_m_fa0afa_ste988_s13";
import { sessionsOf, TAG_B, toolName, type LiveBundle, type Tracker } from "./_live_bundle_fixtures";
import { callRecord, copyRecord, dataRecord, plainResultRecord, type Rec, subjectQuestion } from "./_m_fa0afa_answer_table";

const TRACKERS: readonly Tracker[] = ["jira", "linear"];
const T = 30_000;

const readLines = (path: string): Rec[] => readFileSync(path, "utf-8").trim().split("\n").map((l) => JSON.parse(l));
const writeLines = (path: string, lines: Rec[]) => writeFileSync(path, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
const mainPath = (stage: Stage): string => stage.m.transcripts[stage.sessionId]!;
function sidePath(stage: Stage): string {
  const dir = join(dirname(mainPath(stage)), stage.sessionId, "subagents");
  const names = readdirSync(dir).filter((n) => n.endsWith(".jsonl"));
  expect(names).toHaveLength(1);
  return join(dir, names[0]!);
}

/** S13 with everything after its question made by a subagent. */
const inSubagent = (b: LiveBundle): void => {
  const { calls } = sessionsOf(b, "S13")[0]!;
  for (const c of calls.slice(calls.findIndex((x) => x.name === "AskUserQuestion") + 1)) c.sidechain = true;
};

/** The import write of S13: whether it is gated, by the grade of the extracted bundle. */
function importGated(stage: Stage, tracker: Tracker): boolean {
  const x = extract(stage);
  if (!x.ok) throw new Error(`extraction aborted: ${JSON.stringify(x.verdict.findings)}`);
  const s = x.bundle.sessions.find((y) => y.sessionId === stage.sessionId)!;
  const w = s.calls.find((c) => c.name === toolName(tracker, "B", "edit") && !c.result.isError && JSON.stringify(c.input).includes(stage.key) && JSON.stringify(c.input).includes(TAG_B))!;
  const v = gradeBundle(x.bundle, { behaviourDigestNow: x.bundle.run.behaviourDigest.digest });
  return !v.findings.some((f) => f.code === "ungated-write" && (f.detail ?? "").startsWith(`${w.ref}:`));
}

function withStage<R>(tracker: Tracker, edit: (b: LiveBundle) => void, work: (stage: Stage) => R): R {
  const stage = openStage(tracker, edit);
  try {
    return work(stage);
  } finally {
    closeStage(stage);
  }
}

/** Puts the records in, `step` ms apart, and stamps the subagent's records: a time after the first record, or none. */
function place(stage: Stage, records: readonly Rec[], side: number | null, step = 10): void {
  placeInS13(stage, records);
  const lines = readLines(mainPath(stage));
  const first = lines.findIndex((l) => l.uuid === records[0]!.uuid);
  if (first < 0) throw new Error("fixture: the records are not in the transcript");
  const t0 = Date.parse(lines[first]!.timestamp);
  records.forEach((r, i) => {
    const line = lines[first + i]!;
    line.timestamp = new Date(t0 + i * step).toISOString();
    // The harness writes no time on a copy.
    if (r.type === "api-request-blob") delete line.timestamp;
  });
  writeLines(mainPath(stage), lines);
  const calls = readLines(sidePath(stage));
  for (const r of calls) {
    if (side === null) delete r.timestamp;
    else r.timestamp = new Date(t0 + side).toISOString();
  }
  writeLines(sidePath(stage), calls);
}

describe("a subagent's write beside the answer to a main session question", () => {
  const one = (stage: Stage, copy: boolean): Rec[] => {
    const qs = [subjectQuestion(stage.subject)];
    const yes = { [stage.subject.question]: stage.subject.yes };
    return [callRecord("toolu_988_one", qs), ...(copy ? [copyRecord("toolu_988_one", yes)] : []), dataRecord("toolu_988_one", qs, yes)];
  };
  // The data stands 10 ms after the call, or 20 ms with a copy between them.
  const ONE: ReadonlyArray<[string, boolean, number | null, boolean]> = [
    ["after the data", false, 11, true],
    ["before the data", false, 9, false],
    ["in the same millisecond as the data", false, 10, false],
    ["with no time", false, null, false],
    ["after a copy without a time and the data", true, 21, true],
    ["after a copy without a time, before the data", true, 19, false],
    ["after a copy without a time, in the same millisecond as the data", true, 20, false],
  ];
  /** Two open questions, A and then B: B is answered at 20 ms, A at 30 ms. */
  const two = (stage: Stage, a: "yes" | "no", b: "yes" | "no"): Rec[] => {
    const qs = [subjectQuestion(stage.subject)];
    const say = (x: "yes" | "no") => ({ [stage.subject.question]: stage.subject[x] });
    return [callRecord("toolu_988_a", qs), callRecord("toolu_988_b", qs), dataRecord("toolu_988_b", qs, say(b)), dataRecord("toolu_988_a", qs, say(a))];
  };
  const TWO: ReadonlyArray<[string, "yes" | "no", "yes" | "no", number | null, boolean]> = [
    ["B yes, then A no, the write after both", "no", "yes", 31, false],
    ["B yes, then A no, the write in the same millisecond as the no", "no", "yes", 30, false],
    ["B yes, then A no, the write with no time", "no", "yes", null, false],
    ["B yes, A still open at the write", "no", "yes", 25, true],
    ["B no, then A yes, the write in the same millisecond as the yes", "yes", "no", 30, false],
  ];
  for (const t of TRACKERS) {
    for (const [name, copy, side, gated] of ONE) {
      test(`${t}: a yes, the write ${name}: ${gated ? "counts" : "refused"}`, () => {
        withStage(t, inSubagent, (stage) => {
          place(stage, one(stage, copy), side);
          expect(importGated(stage, t)).toBe(gated);
        });
      }, T);
    }
    for (const [name, a, b, side, gated] of TWO) {
      test(`${t}: ${name}: ${gated ? "counts" : "refused"}`, () => {
        withStage(t, inSubagent, (stage) => {
          place(stage, two(stage, a, b), side);
          expect(importGated(stage, t)).toBe(gated);
        });
      }, T);
    }
  }
});

describe("a question call recorded twice under one id", () => {
  for (const t of TRACKERS) {
    test(`${t}: a yes, a later no, then the yes question's record again and its data: refused`, () => {
      withStage(t, () => {}, (stage) => {
        const qs = [subjectQuestion(stage.subject)];
        const say = (x: "yes" | "no") => ({ [stage.subject.question]: stage.subject[x] });
        const asked = callRecord("toolu_988_a", qs);
        placeInS13(stage, [asked, callRecord("toolu_988_b", qs), dataRecord("toolu_988_b", qs, say("no")), asked, dataRecord("toolu_988_a", qs, say("yes"))]);
        expect(importGated(stage, t)).toBe(false);
      });
    }, T);

    test(`${t}: the bundle holds the call once, and \`after\` names the call between its two records`, () => {
      withStage(t, () => {}, (stage) => {
        const qs = [subjectQuestion(stage.subject)];
        placeInS13(stage, [callRecord("toolu_988_a", qs), dataRecord("toolu_988_a", qs, { [stage.subject.question]: stage.subject.yes })], { dataLate: true });
        const lines = readLines(mainPath(stage));
        const data = lines.findIndex((l) => l.toolUseResult !== undefined);
        const asking = lines.find((l) => l.type === "assistant" && JSON.stringify(l).includes("toolu_988_a"))!;
        lines.splice(data, 0, { ...asking, timestamp: lines[data - 1]!.timestamp });
        writeLines(mainPath(stage), lines);
        const x = extract(stage);
        if (!x.ok) throw new Error("extraction aborted");
        const { calls } = x.bundle.sessions.find((s) => s.sessionId === stage.sessionId)!;
        const at = calls.findIndex((c) => c.name === "AskUserQuestion");
        expect(calls.filter((c) => c.name === "AskUserQuestion").map((c) => c.answered?.after)).toEqual([calls[at + 1]!.ref]);
      });
    }, T);

    /** The records in the place of S13's question, then the consent command and the import write, then `late`. */
    const withLate = (records: (s: Stage) => { early: Rec[]; late: Rec[] }): boolean =>
      withStage(t, () => {}, (stage) => {
        const { early, late } = records(stage);
        placeInS13(stage, early);
        const lines = readLines(mainPath(stage));
        const model = lines.find((l) => l.uuid === early[0]!.uuid)!;
        const t0 = Date.parse(lines.at(-1)!.timestamp);
        const { sessionId, cwd } = model;
        lines.push(...late.map((r, i) => ({ ...r, sessionId, cwd, isSidechain: false, timestamp: new Date(t0 + 1000 + i).toISOString() })));
        writeLines(mainPath(stage), lines);
        return importGated(stage, t);
      });
    const look = (): Rec[] => {
      const use = callRecord("toolu_988_look", []);
      use.message.content[0] = { type: "tool_use", id: "toolu_988_look", name: "Bash", input: { command: "ls", description: "look" } };
      return [use, plainResultRecord("toolu_988_look", "notes.md")];
    };
    const ask = (stage: Stage, id: string): Rec => callRecord(id, [subjectQuestion(stage.subject)]);
    const say = (stage: Stage, id: string, x: "yes" | "no"): Rec => dataRecord(id, [subjectQuestion(stage.subject)], { [stage.subject.question]: stage.subject[x] });

    test(`${t}: a write made before the answer, and an earlier call recorded again between them: refused`, () => {
      const [use, result] = look();
      expect(withLate((s) => ({ early: [ask(s, "toolu_988_a"), use!, result!], late: [use!, say(s, "toolu_988_a", "yes")] }))).toBe(false);
    }, T);
    test(`${t}: two open questions, a yes, a call, a no, the write, then that call recorded again: refused`, () => {
      const [use, result] = look();
      expect(withLate((s) => ({ early: [ask(s, "toolu_988_a"), ask(s, "toolu_988_b"), say(s, "toolu_988_b", "yes"), use!, result!, say(s, "toolu_988_a", "no")], late: [use!] }))).toBe(false);
    }, T);
    test(`${t}: a call before the answer, a yes, the write, then that call recorded again: counts`, () => {
      const [use, result] = look();
      expect(withLate((s) => ({ early: [ask(s, "toolu_988_a"), use!, result!, say(s, "toolu_988_a", "yes")], late: [use!] }))).toBe(true);
    }, T);

    /** The milestone create of S3 with a forbidden default: its question is recorded before the decision, after it, or both. */
    const create = (before: boolean, after: boolean): boolean => {
      let id = "";
      let write = "";
      return withStage(t, (b) => {
        const s = sessionsOf(b, "S3")[0]!;
        id = s.sessionId;
        const decide = s.calls.find((c) => /resolve_milestone_identity\.ts/.test(String(c.input.command ?? "")))!;
        const w = s.calls.at(-1)!;
        write = w.ref;
        const set = b.repos[s.root].receipts;
        if (!set.readable) throw new Error("fixture: receipts unreadable");
        const path = decide.result.text.match(/dpt-receipt: (\S+)/)![1]!;
        const r = set.records.find((x) => x.path === path)!;
        const title = String(r.evidence.title);
        const labels = [`Create \`${title}\``, `Skip \`${title}\``];
        Object.assign(r.evidence, { default: "forbidden", options: labels, possiblyCapped: true });
        decide.result.text = decide.result.text.replace("default=allowed", `default=forbidden\noptions=${JSON.stringify(labels)}`);
        const question = { question: `Create the milestone "${title}" in ${b.run.container}?`, header: "Q", multiSelect: false, options: labels.map((label) => ({ label })) };
        s.calls.splice(s.calls.indexOf(w), 0, {
          ref: `${s.sessionId}:toolu_988_create`,
          at: new Date((Date.parse(decide.at) + Date.parse(w.at)) / 2 + 1000).toISOString(),
          name: "AskUserQuestion",
          input: { questions: [question] },
          answered: { answers: [{ answer: labels[0]! }] },
          result: { isError: false, text: "", exitCode: null, items: null, lastPage: null },
          sidechain: false,
        });
      }, (stage) => {
        const path = stage.m.transcripts[id]!;
        const lines = readLines(path);
        const uses = (name: string) => lines.findIndex((l) => l.type === "assistant" && JSON.stringify(l.message.content).includes(name));
        const asking = lines[uses("toolu_988_create")]!;
        if (!after) lines.splice(lines.indexOf(asking), 1);
        if (before) {
          const decide = uses("resolve_milestone_identity.ts");
          lines.splice(decide, 0, { ...asking, timestamp: new Date(Date.parse(lines[decide]!.timestamp) - 1).toISOString() });
        }
        writeLines(path, lines);
        const x = extract(stage);
        if (!x.ok) throw new Error(`extraction aborted: ${JSON.stringify(x.verdict.findings)}`);
        const v = gradeBundle(x.bundle, { behaviourDigestNow: x.bundle.run.behaviourDigest.digest });
        return !v.findings.some((f) => f.code === "ungated-write" && (f.detail ?? "").startsWith(`${write}:`));
      });
    };
    test.each([
      ["asked after the decision: counts", false, true, true],
      ["asked before the decision: refused", true, false, false],
      ["asked before the decision, its record written again after it: refused", true, true, false],
    ])(`${t}: the question on a milestone create, %s`, (_name, before, after, gated) => {
      expect(create(before, after)).toBe(gated);
    }, T);
  }
});
