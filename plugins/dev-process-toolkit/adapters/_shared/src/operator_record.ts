// STE-973 — which transcript records are the operator's own messages.
//
// The harness writes `user` records that no one typed: compaction summaries,
// task notifications, command output, messages from other sessions and
// sidechain prompts. An answer read from one of those is not the operator's.
//
// This module imports nothing, so any hook can use it.

/** A record carrying any of these as `true` was written by the harness. */
const REFUSED_FLAGS = ["isMeta", "isCompactSummary", "isSidechain"] as const;

/** Without `origin`, text that opens with a tag counts only for these tags. */
const ALLOWED_OPENING_TAGS: ReadonlySet<string> = new Set([
  "command-name",
  "command-message",
  "dpt:auto-approve",
  "dpt:answers",
  "pasted_content",
]);

/** Sentences only the harness opens a message with. */
const REFUSED_OPENING_SENTENCES = [
  "This session is being continued from a previous conversation",
  "Another Claude session sent a message",
] as const;

/**
 * One terminal control sequence, in its 7-bit or 8-bit form. As in a terminal, CAN, SUB
 * or the start of another sequence cuts it short. One that the text ends in is its
 * introducer alone, so the text after it counts. A string holds no introducer and no
 * terminator, so matching stays linear.
 */
const TERMINAL_SEQUENCE = new RegExp(
  [
    // CSI: parameter bytes, intermediate bytes, final byte.
    /(?:\x1b\[|\x9b)(?:[0-?]*[ -\/]*(?:[@-~\x18\x1a]|(?=[\x1b\x90\x98\x9b-\x9f])))?/,
    // OSC, DCS, SOS, PM and APC, ended by BEL, ESC backslash or ST.
    /(?:\x1b[\]PX^_]|[\x90\x98\x9d-\x9f])(?:[^\x07\x18\x1a\x1b\x90\x98\x9b-\x9f]*(?:[\x07\x18\x1a\x9c]|\x1b\\|(?=[\x1b\x90\x98\x9b-\x9f])))?/,
    // Any other escape: intermediate bytes, then a final byte.
    /\x1b[ -\/]*[0-~]/,
  ]
    .map((part) => part.source)
    .join("|"),
  "g",
);

/** A message's text: a string as it is, or its text blocks joined; null for any other content. */
export function messageText(content: unknown): string | null {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return null;
  const blocks = content as Array<{ type?: unknown; text?: unknown } | null>;
  return blocks.map((b) => (b?.type === "text" && typeof b.text === "string" ? b.text : "")).join("\n");
}

/**
 * Whether `record`, one parsed transcript line, is the operator's own message.
 * A recorded `origin` decides by its kind. Without one the opening of the text
 * decides, and untagged text counts: a `claude -p` prompt may carry no origin.
 */
export function isOperatorRecord(record: unknown): boolean {
  if (typeof record !== "object" || record === null) return false;
  const r = record as Record<string, unknown>;
  if (r.type !== "user") return false;
  if (REFUSED_FLAGS.some((flag) => r[flag] === true)) return false;

  const content = (r.message as { content?: unknown } | undefined)?.content;
  if (Array.isArray(content) && content.some((b) => (b as { type?: unknown } | null)?.type === "tool_result")) return false;
  const text = messageText(content);
  if (text === null) return false;

  if (r.origin !== undefined) return (r.origin as { kind?: unknown } | null)?.kind === "human";

  // Terminal control sequences are not part of the text. Leading blanks, control characters
  // and format characters are not part of the opening.
  const opening = text.replace(TERMINAL_SEQUENCE, "").replace(/^[\s\p{Cc}\p{Cf}]+/u, "");
  // Any `<` followed by something other than a blank, a digit, `=` or `>` opens a tag,
  // comments and closing tags included.
  const tag = /^<([^\s\d=>][^\s/>]*)/.exec(opening)?.[1];
  if (tag !== undefined) return ALLOWED_OPENING_TAGS.has(tag);
  return !REFUSED_OPENING_SENTENCES.some((sentence) => opening.startsWith(sentence));
}

/**
 * The text of a message the operator queued while Claude was working, stored as
 * an `attachment` record; `null` for any other record. The attachment must
 * record a human `origin`: the opening of the text does not stand in for it.
 */
export function queuedOperatorText(record: unknown): string | null {
  if (typeof record !== "object" || record === null) return null;
  const r = record as Record<string, unknown>;
  if (r.type !== "attachment" || typeof r.attachment !== "object" || r.attachment === null) return null;
  const a = r.attachment as Record<string, unknown>;
  if (a.type !== "queued_command" || a.commandMode !== "prompt") return null;
  if ((a.origin as { kind?: unknown } | null | undefined)?.kind !== "human") return null;
  if (REFUSED_FLAGS.some((flag) => r[flag] === true || a[flag] === true)) return null;
  return messageText(a.prompt);
}
