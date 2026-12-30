// STE-983 (M_fa0afa) — one table of answers to questions, as transcript records.
//
// Leading underscore: a helper module, never collected as a suite. The module is
// pure: it builds records and says which verdict each row must get. A consumer
// puts the records into a transcript of its own and asks its own reader.
//
// Record shapes:
//   call  — `assistant` record with an AskUserQuestion tool_use
//   data  — `user` record with the tool_result and `toolUseResult`
//   copy  — `api-request-blob` record with the tool_result and no data

export type Rec = Record<string, any>;

/** The subject of a question: its text, the consent label and the other label. */
export interface Subject {
  question: string;
  yes: string;
  no: string;
}

export interface Question {
  question: string;
  header: string;
  multiSelect: boolean;
  options: { label: string; description: string }[];
}

export const SIDE_QUESTION = "Anything else to add?";
export const BY_USER = { decision: "accept", source: "user_temporary" };

export const questionOf = (text: string, labels: string[], header = "Q"): Question => ({
  question: text,
  header,
  multiSelect: false,
  options: labels.map((label) => ({ label, description: label })),
});

export const subjectQuestion = (s: Subject): Question => questionOf(s.question, [s.yes, s.no]);
export const sideQuestion = (): Question => questionOf(SIDE_QUESTION, ["Nothing more", "One more thing"], "Other");

let seq = 0;
const next = (): number => ++seq;
export const newCallId = (): string => `toolu_983_${String(next()).padStart(6, "0")}`;
const newUuid = (): string => `00000000-0000-4000-8000-${String(900000 + next()).padStart(12, "0")}`;

export function sentence(answers: Record<string, string>): string {
  const said = Object.entries(answers).map(([q, a]) => `"${q}"="${a}"`);
  return `Your questions have been answered: ${said.join(", ")}. You can now continue with these answers in mind.`;
}

export function callRecord(id: string, questions: Question[], extra: { input?: Rec; record?: Rec } = {}): Rec {
  return {
    type: "assistant",
    uuid: newUuid(),
    timestamp: new Date().toISOString(),
    message: { id: `msg_${id}`, role: "assistant", content: [{ type: "tool_use", id, name: "AskUserQuestion", input: { questions, ...(extra.input ?? {}) } }] },
    ...(extra.record ?? {}),
  };
}

export interface DataOpts {
  annotations?: Rec;
  /** The permission decision; `null` records none (older versions). */
  permission?: Rec | null;
  /** The questions the data names, when they are not those of the call. */
  questions?: Question[];
  record?: Rec;
}

export function dataRecord(id: string, questions: Question[], answers: Record<string, string>, o: DataOpts = {}): Rec {
  const permission = o.permission === undefined ? BY_USER : o.permission;
  return {
    type: "user",
    uuid: newUuid(),
    timestamp: new Date().toISOString(),
    ...(permission === null ? {} : { permissionDecision: permission }),
    toolUseResult: { questions: o.questions ?? questions, answers, annotations: o.annotations ?? {} },
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: sentence(answers) }] },
    ...(o.record ?? {}),
  };
}

/** A result that records no data: its content is the text alone. */
export function plainResultRecord(id: string, content: unknown, extra: Rec = {}): Rec {
  return {
    type: "user",
    uuid: newUuid(),
    timestamp: new Date().toISOString(),
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content }] },
    ...extra,
  };
}

/** A dismissed question: an error result. */
export function dismissedRecord(id: string): Rec {
  return {
    type: "user",
    uuid: newUuid(),
    timestamp: new Date().toISOString(),
    toolUseResult: "User rejected tool use",
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "The user doesn't want to proceed with this tool use.", is_error: true }] },
  };
}

/** The second record of a result that some harness versions write. */
export function copyRecord(id: string, answers: Record<string, string>, block: Rec = {}): Rec {
  return {
    type: "api-request-blob",
    hash: `h${next()}`,
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: sentence(answers), ...block }] },
  };
}

/** One call, answered with `answer` to the subject question. */
export function answered(s: Subject, answer: string, o: DataOpts = {}, id = newCallId()): Rec[] {
  const qs = [subjectQuestion(s)];
  return [callRecord(id, qs), dataRecord(id, qs, { [s.question]: answer }, o)];
}

export type Verdict = "counts" | "refused";

export interface Row {
  name: string;
  expect: Verdict;
  /** Set on the rows that stand for one way of giving no consent each. */
  cause?: string;
  records: (s: Subject) => Rec[];
}

const counts = (name: string, records: Row["records"]): Row => ({ name, expect: "counts", records });
const refused = (name: string, records: Row["records"], cause?: string): Row => ({ name, expect: "refused", records, ...(cause === undefined ? {} : { cause }) });

/** Build one call with the subject question and hand its id and questions on. */
function call(s: Subject, then: (id: string, qs: Question[], yes: Record<string, string>, no: Record<string, string>) => Rec[], qs = [subjectQuestion(s)], extra: Parameters<typeof callRecord>[2] = {}): Rec[] {
  const id = newCallId();
  return [callRecord(id, qs, extra), ...then(id, qs, { [s.question]: s.yes }, { [s.question]: s.no })];
}

const yes = (s: Subject): Rec[] => answered(s, s.yes);
const no = (s: Subject): Rec[] => answered(s, s.no);
const note = (s: Subject, notes: string): Rec[] => answered(s, s.yes, { annotations: { [s.question]: { notes } } });
const copyOnly = (s: Subject): Rec[] => call(s, (id, _qs, y) => [copyRecord(id, y)]);
const noData = (s: Subject): Rec[] => call(s, (id, _qs, y) => [plainResultRecord(id, sentence(y))]);
const dismissed = (s: Subject): Rec[] => call(s, (id) => [dismissedRecord(id)]);
const otherQuestions = (s: Subject): Rec[] => call(s, (id, qs, y) => [dataRecord(id, qs, y, { questions: [] })]);

type Given = "yes" | "no" | "copy" | "nothing";
/** Two calls with the subject question, both asked before the first result; `results` gives each call's result, in the order written. */
function overlapping(s: Subject, results: Array<[0 | 1, Given]>, oneRecord = false): Rec[] {
  const qs = [subjectQuestion(s)];
  const ids = [newCallId(), newCallId()] as const;
  const asking = ids.map((id) => callRecord(id, qs));
  if (oneRecord) asking[0]!.message.content.push(...asking.pop()!.message.content);
  const result = ([n, given]: [0 | 1, Given]): Rec[] => {
    if (given === "nothing") return [];
    if (given === "copy") return [copyRecord(ids[n], { [s.question]: s.yes })];
    return [dataRecord(ids[n], qs, { [s.question]: given === "yes" ? s.yes : s.no })];
  };
  return [...asking, ...results.flatMap(result)];
}
/** The row whose refusal has to give the reason of the question that is still open. */
export const STILL_OPEN = "two open questions: the first answered yes, the second still open";

/** A yes with something beside it in a shape the reader does not know: each holds `UNKNOWN_NOTE`, which the refusal has to print. */
export const UNKNOWN_NOTE = "no, wait";
export const UNKNOWN_NOTES: readonly { name: string; annotations: (s: Subject) => Rec }[] = [
  { name: "yes with an annotation that holds only an unknown key", annotations: (s) => ({ [s.question]: { comment: UNKNOWN_NOTE } }) },
  { name: "yes with an unknown key behind a long preview", annotations: (s) => ({ [s.question]: { preview: "p".repeat(400), comment: UNKNOWN_NOTE } }) },
  { name: "yes with an unknown key beside a blank note", annotations: (s) => ({ [s.question]: { notes: " ", comment: UNKNOWN_NOTE } }) },
  { name: "yes with a preview that is not text", annotations: (s) => ({ [s.question]: { preview: { text: UNKNOWN_NOTE } } }) },
  { name: "yes with annotations that no question of the call keys", annotations: () => ({ notes: UNKNOWN_NOTE }) },
  { name: "yes with a preview, and an annotation that no question of the call keys", annotations: (s) => ({ [s.question]: { preview: "the preview" }, "Another question?": { notes: UNKNOWN_NOTE } }) },
];

export const ROWS: readonly Row[] = [
  // ---- answers that count
  counts("plain yes", yes),
  counts("yes, no permission decision recorded", (s) => answered(s, s.yes, { permission: null })),
  counts("yes, an annotation that holds only the preview", (s) => answered(s, s.yes, { annotations: { [s.question]: { preview: "the preview of the chosen option" } } })),
  counts("yes, a blank note", (s) => note(s, "  \n ")),
  counts("yes, a note beside another question of the same call", (s) =>
    call(
      s,
      (id, qs) => [dataRecord(id, qs, { [SIDE_QUESTION]: "Nothing more", [s.question]: s.yes }, { annotations: { [SIDE_QUESTION]: { notes: "see you tomorrow" } } })],
      [sideQuestion(), subjectQuestion(s)],
    )),
  counts("yes, an empty annotation", (s) => answered(s, s.yes, { annotations: { [s.question]: {} } })),
  ...([["an empty text", ""], ["blanks", " \n "], ["an empty object", {}], ["an empty list", []]] as const).flatMap(([what, value]) => [
    counts(`yes, an unknown key that holds ${what}`, (s) => answered(s, s.yes, { annotations: { [s.question]: { comment: value } } })),
    counts(`yes, ${what} under a key that is no question of the call`, (s) => answered(s, s.yes, { annotations: { comment: value } })),
  ]),
  counts("yes, an annotation of an unknown shape beside another question of the same call", (s) =>
    call(
      s,
      (id, qs) => [dataRecord(id, qs, { [SIDE_QUESTION]: "Nothing more", [s.question]: s.yes }, { annotations: { [SIDE_QUESTION]: { comment: "see you tomorrow" } } })],
      [sideQuestion(), subjectQuestion(s)],
    )),
  counts("copy before the data", (s) => call(s, (id, qs, y) => [copyRecord(id, y), dataRecord(id, qs, y)])),
  counts("copy after the data", (s) => call(s, (id, qs, y) => [dataRecord(id, qs, y), copyRecord(id, y)])),
  counts("copy after the data, other text in the copy", (s) => call(s, (id, qs, y, n) => [dataRecord(id, qs, y), copyRecord(id, n)])),
  counts("copy flagged as an error beside the data", (s) => call(s, (id, qs, y) => [copyRecord(id, y, { is_error: true }), dataRecord(id, qs, y)])),
  counts("identical data records of one call", (s) =>
    call(s, (id, qs, y) => {
      const data = dataRecord(id, qs, y);
      return [data, structuredClone(data)];
    })),
  counts("identical data of one call in two records, each with its own id and time", (s) =>
    call(s, (id, qs, y) => [
      dataRecord(id, qs, y, { record: { timestamp: "2026-01-01T00:00:00.000Z" } }),
      dataRecord(id, qs, y, { record: { timestamp: "2026-01-01T00:00:01.000Z" } }),
    ])),
  counts("no, then asked again and yes", (s) => [...no(s), ...yes(s)]),
  counts("yes, then a question that does not name the subject", (s) => {
    const id = newCallId();
    const qs = [sideQuestion()];
    return [...yes(s), callRecord(id, qs), dataRecord(id, qs, { [SIDE_QUESTION]: "Nothing more" })];
  }),
  counts("yes, then the same question in a sidechain answered no", (s) => [...yes(s), ...no(s).map((r) => ({ ...r, isSidechain: true }))]),

  counts("two open questions: the first answered no, then the second yes", (s) => overlapping(s, [[0, "no"], [1, "yes"]])),
  counts("two open questions: both answered yes", (s) => overlapping(s, [[1, "yes"], [0, "yes"]])),

  // ---- one way of giving no consent each
  refused("nothing asked", () => [], "never-asked"),
  refused("plain no", no, "answered-no"),
  refused("yes with a note beside it", (s) => note(s, "no, wait"), "note"),
  refused("own rule 1", noData, "no-data"),
  refused("copy without data", copyOnly, "data-not-there"),
  refused("own rule 2", dismissed, "dismissed"),
  refused("own rule 3", (s) => call(s, (id, qs, y) => [dataRecord(id, qs, y)], [subjectQuestion(s)], { input: { answers: { [s.question]: s.yes } } }), "call-answers"),
  refused("own rule 4", (s) => answered(s, s.yes, { permission: { decision: "accept", source: "hook" } }), "not-by-user"),
  refused("own rule 5", (s) => call(s, (id, qs, y, n) => [dataRecord(id, qs, n), dataRecord(id, qs, y)]), "differing-records"),
  refused("own rule 6", otherQuestions, "other-questions"),
  refused(
    "own rule 7",
    (s) => call(s, (id, qs, y) => [dataRecord(id, qs, y)], [subjectQuestion(s), subjectQuestion(s)]),
    "asked-twice",
  ),
  refused("own rule 8", (s) => call(s, (id, qs) => [dataRecord(id, qs, {})]), "no-answer-for-it"),

  // ---- further rows
  refused("own rule 4, second source", (s) => answered(s, s.yes, { permission: { decision: "accept", source: "config" } })),
  refused("own rule 4, a rejection", (s) => answered(s, s.yes, { permission: { decision: "reject", source: "user_reject" } })),
  refused("yes with a note that is not text", (s) => answered(s, s.yes, { annotations: { [s.question]: { notes: { text: "no, wait" } } } })),
  refused("yes with annotations of an unknown shape", (s) => answered(s, s.yes, { annotations: { [s.question]: ["no, wait"] } })),
  refused("yes with an unknown key that holds false", (s) => answered(s, s.yes, { annotations: { [s.question]: { sure: false } } })),
  refused("yes with an unknown key that holds a number", (s) => answered(s, s.yes, { annotations: { [s.question]: { rating: 0 } } })),
  ...UNKNOWN_NOTES.map(({ name, annotations }) => refused(name, (s) => answered(s, s.yes, { annotations: annotations(s) }))),
  refused("own rule 9", (s) => yes(s).map((r) => ({ ...r, isSidechain: true }))),
  refused("copy says yes, data says no", (s) => call(s, (id, qs, y, n) => [copyRecord(id, y), dataRecord(id, qs, n)])),

  // ---- the latest question decides
  refused("yes, then asked again and no", (s) => [...yes(s), ...no(s)]),
  refused("yes, then asked again and a yes with a note", (s) => [...yes(s), ...note(s, "not yet")]),
  refused("yes, then asked again with a copy and no data", (s) => [...yes(s), ...copyOnly(s)]),
  refused("yes, then asked again and dismissed", (s) => [...yes(s), ...dismissed(s)]),
  refused("yes, then asked again with a result without data", (s) => [...yes(s), ...noData(s)]),
  refused("yes, then asked again in a malformed way", (s) => [...yes(s), ...otherQuestions(s)]),
  refused("yes, then no, then a late copy of the yes", (s) => {
    const first = yes(s);
    const id = first[0]!.message.content[0].id as string;
    return [...first, ...no(s), copyRecord(id, { [s.question]: s.yes })];
  }),
  refused("two open questions: the second answered yes, then the first no", (s) => overlapping(s, [[1, "yes"], [0, "no"]])),
  refused("two open questions: the second answered no, then the first yes", (s) => overlapping(s, [[1, "no"], [0, "yes"]])),
  refused("two open questions: the second answered yes, then a copy without data for the first", (s) => overlapping(s, [[1, "yes"], [0, "copy"]])),
  refused(STILL_OPEN, (s) => overlapping(s, [[0, "yes"], [1, "nothing"]])),
  refused("two questions asked in one record: the first answered yes, the second still open", (s) => overlapping(s, [[0, "yes"], [1, "nothing"]], true)),
];
