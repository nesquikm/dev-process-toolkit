// STE-977 — the operator's answer to one question, read from a transcript.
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
    if (record.type !== "user") continue;
    for (const block of blocksOf(record, "tool_result")) {
      const known = results.get(block.tool_use_id);
      if (known) known.push({ record, block, at });
      else results.set(block.tool_use_id, [{ record, block, at }]);
    }
  }
  return results;
}

/** The operator's answers to one call, as the harness recorded them; null when it recorded none that counts. */
function answersTo(input: Json, results: Result[]): { record: Json; at: number; answers: Json; annotations: unknown } | null {
  const answersItself = "answers" in input; // mutation: own-answers
  if (answersItself || results.some(({ block }) => block.is_error === true)) return null;
  // The harness may write a copy of the result without its data.
  const dataOf = (record: Json): unknown => record.toolUseResult; // mutation: recorded-only
  const [found, ...more] = results.filter(({ record }) => dataOf(record) !== undefined);
  if (found === undefined || more.length > 0) return null;
  const { record, at } = found;
  const allowed = byUser(record.permissionDecision); // mutation: answered-by-user
  const result = dataOf(record);
  if (!allowed || !isObject(result) || !isObject(result.answers)) return null;
  if (!isDeepStrictEqual(result.questions, input.questions)) return null;
  return { record, at, answers: result.answers, annotations: result.annotations };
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
    const results = byCall.get(call.id) ?? [];
    const given = answersTo(input, results);
    const record = given?.record ?? results.at(-1)?.record ?? asking;
    return questions.map((question) => {
      const text = isObject(question) ? textOrNull(question.question) : null;
      const once = questions.filter((q) => isObject(q) && q.question === text).length === 1; // mutation: asked-once
      const answered = given !== null && text !== null && once && Object.hasOwn(given.answers, text);
      const beside = answered && isObject(given.annotations) ? given.annotations[text] : null;
      const answer = answered ? textOrNull(given.answers[text]) : null;
      return {
        question,
        call: textOrNull(call.id),
        answer,
        time: textOrNull(record.timestamp),
        notes: isObject(beside) ? textOrNull(beside.notes) : null,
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
