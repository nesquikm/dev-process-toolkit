// STE-977, STE-983 — the operator's answers to questions, read from a
// transcript. The one reader of them: every consent is read through it.
//
// Only what the harness recorded as the operator's answer counts: never the
// call, which the agent writes, and never the sentence in the result's text.

import { isDeepStrictEqual } from "node:util";

/** One question of an AskUserQuestion call, as it was asked. */
export interface AskedQuestion {
  question: string;
  header: string;
  multiSelect: boolean;
  options: { label: string; description: string }[];
}

export interface OperatorAnswer {
  /** The operator's own answer; null when the record holds none that counts. */
  answer: string | null;
  /** When it was answered, or asked when there is no result; null when the record has no time. */
  time: string | null;
  /** What the operator wrote beside the answer. */
  notes: string | null;
  /** The folder the session worked in. */
  cwd: string | null;
  /**
   * The index of the last record of the call: its result, or the call itself.
   * It can be a copy of the result that the harness wrote without its data.
   */
  at: number;
  /** The record that holds the answer; null when there is none. */
  source: { at: number; uuid: string | null } | null;
}

/**
 * A note as a refusal prints it: one line, without control characters, cut
 * after 300 characters. Null when the operator wrote nothing beside the answer.
 */
export function printableNote(note: string | null): string | null {
  if (note === null || note.trim() === "") return null;
  const line = note.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]+/g, " ").trim();
  return Array.from(line).slice(0, 300).join("");
}

/** One question of one call, as it was asked, and what came of it. */
export interface OperatorQuestion extends OperatorAnswer {
  question: unknown;
  /** The id of the call that asked it. */
  call: string | null;
}

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const textOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);

function blocksOf(record: Json, type: string): Json[] {
  const content = isObject(record.message) ? record.message.content : null;
  return Array.isArray(content) ? content.filter((block): block is Json => isObject(block) && block.type === type) : [];
}

/** Older versions record no permission decision. */
function byUser(permission: unknown): boolean {
  if (permission === undefined) return true;
  return isObject(permission) && permission.decision === "accept" && String(permission.source).startsWith("user_");
}

/** The records of the session itself, without its subagents, each with its index in `records`. */
function mainRecords(records: readonly unknown[]): { record: Json; at: number }[] {
  // A line that could not be read stands for nothing, and keeps its place.
  const all = records.flatMap((record, at) => (isObject(record) ? [{ record, at }] : []));
  const main = all.filter(({ record }) => record.isSidechain !== true); // mutation: sidechain
  return main;
}

/** One AskUserQuestion call of the session, and what came of it. */
export interface AskedCall {
  id: string | null;
  /** The index of the record that asks. */
  asked: number;
  /**
   * The index the call stands at: its data; without data, the result without
   * data, or else its first copy; with none of them, the record that asks.
   */
  at: number;
  /** The index of the first copy of the result written without data. */
  copied: number | null;
  questions: unknown;
  /** The `uuid` of the record that holds the answers; null when unanswered. */
  uuid: string | null;
  /** Why no answer of this call counts; null when the call is answered. */
  unanswered: string | null;
  /** The call has a copy of its result, and no record with its data. */
  copyOnly: boolean;
  /** `unknown` says that `notes` is not a note in the shape the reader knows, but the JSON text of what stands there. */
  answer: (question: string) => { answer: string | null; notes: string | null; unknown?: true };
}

/** The AskUserQuestion calls, each with the index of its record. */
function questionCalls(main: { record: Json; at: number }[]): { record: Json; call: Json; input: Json; questions: unknown[]; at: number }[] {
  return main.flatMap(({ record, at }) =>
    (record.type === "assistant" ? blocksOf(record, "tool_use") : []).flatMap((call) => {
      const { name, input } = call;
      const usable = name === "AskUserQuestion" && isObject(input) && Array.isArray(input.questions);
      return usable ? [{ record, call, input, questions: input.questions as unknown[], at }] : [];
    }),
  );
}

interface Result {
  record: Json;
  block: Json;
  at: number;
}

/** The results of all calls, by the id of their call. */
function resultsByCall(main: { record: Json; at: number }[]): Map<unknown, Result[]> {
  const results = new Map<unknown, Result[]>();
  for (const { record, at } of main) {
    for (const block of blocksOf(record, "tool_result")) {
      const known = results.get(block.tool_use_id);
      if (known) known.push({ record, block, at });
      else results.set(block.tool_use_id, [{ record, block, at }]);
    }
  }
  return results;
}

/** A result the harness wrote as the operator's turn; any other record of it is a copy without data. */
const isResult = ({ record }: Result): boolean => record.type === "user";

interface Given {
  record: Json;
  at: number;
  answers: Json;
  annotations: unknown;
}

/**
 * The operator's answers to one call, as the harness recorded them, or why it
 * recorded none that counts. `results` are those of the call, without copies;
 * records that are `same` count as one.
 */
function answersTo(input: Json, results: Result[], same: (a: Json, b: Json) => boolean): Given | { unanswered: string } {
  const answersItself = "answers" in input; // mutation: own-answers
  if (answersItself) return { unanswered: "the call carries its own answers" };
  if (results.some(({ block }) => block.is_error === true)) return { unanswered: "the question was dismissed or ended in an error" };
  // The harness may write a copy of the result without its data.
  const dataOf = (record: Json): unknown => record.toolUseResult; // mutation: recorded-only
  const [found, ...more] = results.filter(({ record }) => dataOf(record) !== undefined);
  if (found === undefined) {
    return { unanswered: results.length > 0 ? "its result records no data" : "the data of its result is not in the transcript" };
  }
  if (more.some(({ record }) => !same(record, found.record))) return { unanswered: "its result records hold differing data" };
  const { record, at } = found;
  const allowed = byUser(record.permissionDecision); // mutation: answered-by-user
  if (!allowed) return { unanswered: "the record does not say the operator answered it" };
  const result = dataOf(record);
  if (!isObject(result) || !isObject(result.answers)) return { unanswered: "its data holds no answers" };
  if (!isDeepStrictEqual(result.questions, input.questions)) {
    return {
      unanswered:
        "its data names other questions than the call asked, as it does when a question holds a key the harness does not know; ask with only `question`, `header`, `multiSelect` and `options` (`label`, `description`, `preview`)",
    };
  }
  return { record, at, answers: result.answers, annotations: result.annotations };
}

/** The answer to one question of a call, and the note beside it. */
function answerOf(given: Given | null, questions: unknown[], text: string | null): { answer: string | null; notes: string | null } {
  const once = questions.filter((q) => isObject(q) && q.question === text).length === 1; // mutation: asked-once
  if (given === null || text === null || !once || !Object.hasOwn(given.answers, text)) return { answer: null, notes: null };
  const beside = isObject(given.annotations) ? given.annotations[text] : null;
  return { answer: textOrNull(given.answers[text]), notes: isObject(beside) ? textOrNull(beside.notes) : null };
}

/** What stands beside an answer, as text; `unknown` when it is not only a note in the shape the reader knows. */
interface Beside {
  notes: string | null;
  unknown?: true;
}

/** Whether a value says nothing: no value, a blank text, or an empty list or object. `false` and a number say something. */
function saysNothing(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "string") return printableNote(value) === null;
  return typeof value === "object" && Object.keys(value).length === 0;
}

/**
 * What stands beside the answer to `text`. The reader knows an annotation by
 * the question it stands under, and in it `notes` and `preview`, each a text.
 * Anything else that says something is returned as its JSON text, so that it is
 * never taken for no note; what stands under another question of the call is not.
 */
function noteBeside(annotations: unknown, questions: unknown[], text: string): Beside {
  const nothing: Beside = { notes: null };
  const unread = (value: unknown): Beside => (saysNothing(value) ? nothing : { notes: typeof value === "string" ? value : JSON.stringify(value), unknown: true });
  if (!isObject(annotations)) return unread(annotations);
  const own = Object.hasOwn(annotations, text) ? annotations[text] : null;
  if (!saysNothing(own)) {
    if (!isObject(own)) return unread(own);
    const said = Object.entries(own).filter(([key, value]) => !saysNothing(value) && !(key === "preview" && typeof value === "string"));
    if (said.length === 1 && said[0]![0] === "notes" && typeof said[0]![1] === "string") return { notes: said[0]![1] };
    if (said.length > 0) return unread(Object.fromEntries(said));
  }
  const asked = new Set(questions.map((q) => (isObject(q) ? q.question : null)));
  return unread(Object.fromEntries(Object.entries(annotations).filter(([key, value]) => !asked.has(key) && !saysNothing(value))));
}

/** What one call says about a subject: where it asked, where it stands, and whether it is a yes. */
export interface SubjectCall {
  asked: number;
  at: number;
  yes: boolean;
}

/**
 * STE-983 AC.4 — the yeses that count. `calls` are the calls with the subject
 * question, in the order they were asked. A yes counts only when no other call
 * that was asked later, or answered later, is without a yes.
 */
export function standingYeses<T extends SubjectCall>(calls: readonly T[]): T[] {
  return calls.filter((call, i) => call.yes && !calls.some((other, j) => !other.yes && (j > i || other.at >= call.at)));
}

/**
 * STE-983 AC.7 — why the answer to `question` of `call` gives no consent on
 * `label`, with what to do next; null when it gives it. `accepts` says whether
 * an answer consents; `retry` is what to repeat when only the data is missing.
 */
export function noConsentReason(call: AskedCall, question: string, label: string, accepts: (answer: string) => boolean, retry: string): string | null {
  const subject = `the question offering "${label}"`;
  const again = `Ask again with AskUserQuestion, offering "${label}"`;
  if (call.unanswered !== null) {
    const next = call.copyOnly ? `To go on, ${retry}, or ask again with AskUserQuestion, offering "${label}", if that does not help.` : `${again}.`;
    return `No answer to ${subject} counts: ${call.unanswered}. ${next}`;
  }
  const asked = Array.isArray(call.questions) ? call.questions.filter((q) => isObject(q) && q.question === question).length : 0;
  if (asked > 1) return `One call asked ${subject} twice, so neither answer counts. ${again}, once in the call.`;
  const given = call.answer(question);
  if (given.answer === null) return `The recorded data holds no answer to ${subject}. ${again}.`;
  if (!accepts(given.answer)) return `The operator answered ${subject} otherwise. Do not repeat the call unless the operator, asked again, chooses "${label}".`;
  const note = printableNote(given.notes);
  if (note !== null && given.unknown) return `Something of a kind that is not known here stands beside the answer to ${subject}, so it is no consent; it holds: "${note}". ${again}.`;
  return note === null ? null : `The operator wrote a note beside the answer to ${subject}, so it is no consent; the note: "${note}". ${again}.`;
}

/** Whether two records hold the same data; a record's own id and time are not data. */
const sameData = (a: Json, b: Json): boolean =>
  isDeepStrictEqual(a.toolUseResult, b.toolUseResult) && isDeepStrictEqual(a.permissionDecision, b.permissionDecision);

/**
 * Every AskUserQuestion call of the main session, in the order they were asked.
 * A call whose only results are in a sidechain was asked there, and is left out.
 * `records` are the parsed lines of one session's transcript.
 */
export function askedCalls(records: readonly unknown[]): AskedCall[] {
  const main = mainRecords(records);
  const byCall = resultsByCall(main);
  const inSidechain = new Set(
    records.flatMap((record) => (isObject(record) && record.isSidechain === true ? blocksOf(record, "tool_result").map((block) => block.tool_use_id) : [])),
  );
  const seen = new Set<string>();
  return questionCalls(main).flatMap(({ call, input, questions, at: asked }) => {
    const id = textOrNull(call.id);
    // The harness may write one call twice; the first record of it asks.
    if (id !== null && seen.has(id)) return [];
    if (id !== null) seen.add(id);
    const all = id === null ? [] : (byCall.get(id) ?? []);
    if (all.length === 0 && id !== null && inSidechain.has(id)) return [];
    const results = all.filter(isResult);
    const judged = answersTo(input, results, sameData);
    const given = "unanswered" in judged ? null : judged;
    const data = results.find(({ record }) => record.toolUseResult !== undefined);
    const copied = all.find((r) => !isResult(r))?.at ?? null;
    return [
      {
        id,
        asked,
        at: given?.at ?? data?.at ?? results[0]?.at ?? copied ?? asked,
        copied,
        questions,
        uuid: given === null ? null : textOrNull(given.record.uuid),
        unanswered: "unanswered" in judged ? judged.unanswered : null,
        copyOnly: results.length === 0 && all.length > 0 && !("answers" in input),
        answer: (question: string) => {
          const { answer } = answerOf(given, questions, question);
          return { answer, ...(given === null || answer === null ? { notes: null } : noteBeside(given.annotations, questions, question)) };
        },
      },
    ];
  });
}

/**
 * Every question the session asked the operator, in the order of the calls,
 * also those without an answer that counts. `records` are the parsed lines of
 * one session's transcript.
 */
export function operatorQuestions(records: readonly unknown[]): OperatorQuestion[] {
  const main = mainRecords(records);
  const byCall = resultsByCall(main);
  return questionCalls(main).flatMap(({ record: asking, call, input, questions, at }) => {
    const results = (byCall.get(call.id) ?? []).filter(isResult);
    // These consents take exactly one record with data, identical ones too.
    const judged = answersTo(input, results, () => false);
    const given = "unanswered" in judged ? null : judged;
    const record = given?.record ?? results.at(-1)?.record ?? asking;
    return questions.map((question) => {
      const text = isObject(question) ? textOrNull(question.question) : null;
      const { answer, notes } = answerOf(given, questions, text);
      return {
        question,
        call: textOrNull(call.id),
        answer,
        time: textOrNull(record.timestamp),
        notes,
        cwd: textOrNull(record.cwd),
        at: Math.max(at, ...results.map((r) => r.at)),
        source: answer !== null && given !== null ? { at: given.at, uuid: textOrNull(given.record.uuid) } : null,
      };
    });
  });
}

const asks = ({ question }: OperatorQuestion, wanted: AskedQuestion): boolean => isObject(question) && question.question === wanted.question;

/**
 * The index of the last record that asks, or answers, a question that names
 * `id` in any other wording than `question`; -1 when there is none.
 */
export function lastOtherQuestion(all: readonly OperatorQuestion[], id: string, question: AskedQuestion): number {
  const others = all.filter((q) => JSON.stringify(q.question).includes(id) && !asks(q, question));
  return others.reduce((last, q) => Math.max(last, q.at), -1);
}

/**
 * What came of `question` the last time it was asked, out of the list of
 * `operatorQuestions`; null when it never was.
 * An answer to other options than asked for here is none.
 */
export function operatorAnswer(questions: readonly OperatorQuestion[], question: AskedQuestion): OperatorAnswer | null {
  const all = questions.filter((q) => asks(q, question));
  const last = all.at(-1); // mutation: last-asked
  if (last === undefined) return null;
  const { question: asked, call: _call, answer, ...rest } = last;
  const asAsked = isDeepStrictEqual(asked, question); // mutation: same-question
  return asAsked ? { ...rest, answer } : { ...rest, answer: null, source: null };
}
