// STE-977 — whether the operator approved one thing in this session: by the
// answer to its question, or by a line in an answers block.

import { type Dirent, readdirSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { AUTO_ANSWERS_CLOSE, AUTO_ANSWERS_OPEN, resolveInterviewAnswer } from "./auto_answers";
import { repositoryOf } from "./best_practices_base";
import { receiptsRoot } from "./dpt_paths";
import { sessionTranscriptPath } from "./find_current_session";
import { jsonLines } from "./fork_child_tokens";
import { type AskedQuestion, lastOtherQuestion, operatorAnswer, operatorQuestions } from "./operator_answer";
import { isOperatorRecord, messageText, queuedOperatorText } from "./operator_record";
import { assertReceiptSession, type Receipt, type ReceiptInput, readSessionReceipts, writeReceipt } from "./tracker_receipts";

type Json = Record<string, unknown>;

interface Decision {
  yes: boolean;
  approved: "question" | "answers";
  time: string | null;
  notes: string | null;
  cwd: string | null;
  at: number;
}

/**
 * What the operator's last message says for `key` in its answers block; null
 * when it says nothing. An earlier message no longer counts.
 */
function answersLine(records: Json[], key: string): Decision | null {
  const messages = records.flatMap((record, at) => {
    const own = isOperatorRecord(record); // mutation: operator-record
    const text = own ? messageText((record.message as { content?: unknown } | undefined)?.content) : queuedOperatorText(record);
    return text === null ? [] : [{ record, text, at }];
  });
  const message = messages.at(-1); // mutation: last-message
  if (message === undefined) return null;
  const value = resolveInterviewAnswer(message.text, key);
  if (value === undefined) return null;
  const { record, text, at } = message;
  const oneBlock = text.split(AUTO_ANSWERS_OPEN).length === 2; // mutation: one-block
  // Two lines for one key contradict or repeat each other: no approval.
  const open = text.indexOf(AUTO_ANSWERS_OPEN);
  const block = text.slice(open, text.indexOf(AUTO_ANSWERS_CLOSE, open));
  const once = block.split("\n").filter((line) => line.split(":")[0]!.trim() === key).length === 1; // mutation: one-line
  const string = (v: unknown): string | null => (typeof v === "string" ? v : null);
  return { yes: oneBlock && once && value === "approve", approved: "answers", time: string(record.timestamp), notes: null, cwd: string(record.cwd), at };
}

/** The records of this session's transcript. */
function sessionRecords(root: string, refuse: (reason: string) => never): Json[] {
  try {
    assertReceiptSession(root);
  } catch (e) {
    refuse(`the session is not known: ${e instanceof Error ? e.message : String(e)}.`);
  }
  const path = sessionTranscriptPath(process.env.CLAUDE_CODE_SESSION_ID!, root);
  if (path === null) refuse("the transcript of this session was not found.");
  return jsonLines(path);
}

/** True when a session that worked in `cwd` worked on this project: the same repository, or a folder above it. */
function sameProject(root: string, cwd: string): boolean {
  const below = relative(resolve(cwd), resolve(root));
  if (below === "" || (!below.startsWith("..") && !isAbsolute(below))) return true;
  const repository = repositoryOf(root);
  return repository !== null && repositoryOf(cwd) === repository;
}

/**
 * The operator's approval of `id`, the latest decision there is in this
 * session; `last` is when the same thing was approved before. Refuses otherwise.
 */
export function operatorApproval(
  root: string,
  { id, question, answersKey, last }: { id: string; question: AskedQuestion; answersKey: string; last: number | null },
  refuse: (reason: string) => never,
): { approved: Decision["approved"]; notes: string[] } {
  const records = sessionRecords(root, refuse);
  const line = answersLine(records, answersKey);
  const questions = operatorQuestions(records);
  const answer = operatorAnswer(questions, question);
  // Asked and not answered counts too: it ends an earlier answers line.
  const heard = answer !== null; // mutation: unanswered-question
  const asked: Decision | null = heard ? { ...answer!, yes: answer!.answer === question.options[0]!.label, approved: "question" } : null;
  const latest = asked !== null && (line === null || asked.at > line.at) ? asked : line; // mutation: latest-decision
  if (latest === null) refuse(`this session's transcript holds no answer of the operator to the question about \`${id}\`.`);
  if (latest === asked && answer!.answer === null) refuse(`the last question about \`${id}\` got no answer of the operator that counts.`);
  if (!latest.yes) refuse(`the operator's latest answer about \`${id}\` is not an approval of it.`);
  const replaced = lastOtherQuestion(questions, id, question) >= latest.at; // mutation: later-question
  if (replaced) refuse(`a later question about \`${id}\` replaced the approval.`);
  const elsewhere = latest.cwd !== null && !sameProject(root, latest.cwd); // mutation: other-project
  if (elsewhere) refuse(`the operator answered in another project, in ${JSON.stringify(latest.cwd)}.`);
  if (last !== null) {
    const time = latest.time === null ? NaN : Date.parse(latest.time);
    if (Number.isNaN(time)) refuse(`\`${id}\` was approved before, and the operator's answer has no time to compare.`);
    if (time <= last) refuse(`\`${id}\` was approved before, and the operator's answer is not newer than that approval.`);
  }
  const note = latest.notes?.replace(/[\s\p{Cc}\p{Bidi_Control}]+/gu, " ").trim();
  return { approved: latest.approved, notes: note ? [`note from the operator: ${note}`] : [] };
}

/** Writes a receipt; when it cannot be written, refuses and says what that means. */
export function storeReceipt(root: string, input: ReceiptInput, means: string, refuse: (reason: string) => never): void {
  try {
    writeReceipt(root, input);
  } catch (e) {
    refuse(`the receipt cannot be written, so ${means}: ${e instanceof Error ? e.message : String(e)}.`);
  }
}

/** The receipts of one kind in this checkout, whatever session wrote them. */
export function receiptsOfKind(root: string, kind: string): Receipt[] {
  const dir = receiptsRoot(root);
  let sessions: Dirent[];
  try {
    sessions = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return sessions
    .filter((session) => session.isDirectory())
    .flatMap((session) => {
      try {
        return readSessionReceipts(root, session.name).receipts;
      } catch {
        return []; // no session has that name
      }
    })
    .filter((receipt) => receipt.kind === kind && typeof receipt.createdAt === "string" && !Number.isNaN(Date.parse(receipt.createdAt)));
}
