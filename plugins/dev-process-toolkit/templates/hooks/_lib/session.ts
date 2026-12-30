// Shared helper for Process-category enforcement hooks (STE-285 / STE-290).
//
// Reads the current Claude Code session log (JSONL stream at the hook
// payload's `transcript_path`) and looks for a `Skill` tool_use entry naming
// a specific skill. Fail-open when the payload is unparseable / missing
// `transcript_path` (hook invoked outside a Claude Code session, e.g. a bare
// `git commit`).
//
// Public API:
//   parseHookPayload(stdin) => HookPayload | null
//   readTranscriptLines(payload) => string[] | null           (THE reader)
//   harnessAbsent(payload) => boolean                         (one of two evidence-free legs)
//   findSkillToolUse(skill, payload) => { found: boolean }   (no stderr emit)
//   requireSkillToolUse(skill, hook, payload) => { found: boolean }
//   findRedBeforeProof(payload, requiredPaths) => { found, uncovered }
//   requireTddEvidence(skill, hook, payload, requiredPaths) => { found: boolean }
//   emitNFR10(verdict, why, how, skill, hook) => void
//   RED_BEFORE_PROOF_MARKER                                  (operator contract)
//
// STE-598 — the /tdd requirement has TWO satisfying doors, not one. The
// orchestrator Skill tool_use is the first; a recorded red-before proof naming
// the staged test paths is the second, for audit-driven work that has no FR and
// therefore cannot run the per-FR orchestrator honestly. Both doors are read
// through the SAME transcript reader (`readTranscriptLines`) — no second
// discovery mechanism ships (AC-STE-598.3).

import { existsSync, readFileSync, realpathSync, writeSync } from "node:fs";

// ---------------------------------------------------------------------------
// Hook payload shape (Claude Code 2.1.x stdin JSON contract)
// ---------------------------------------------------------------------------

export type HookPayload = {
  session_id: string;
  transcript_path: string;
  cwd: string;
  permission_mode?: string;
  hook_event_name: string;
  tool_name?: string;
  tool_input?: {
    command?: string;
    description?: string;
    [k: string]: unknown;
  };
  tool_use_id?: string;
  prompt?: string;
  agent_id?: string;
  agent_type?: string;
};

// ---------------------------------------------------------------------------
// parseHookPayload — fail-open JSON parser
// ---------------------------------------------------------------------------

/**
 * Parse a Claude Code hook stdin JSON payload. Returns `null` on:
 *   - empty / whitespace-only stdin
 *   - unparseable JSON
 *   - missing `transcript_path` field
 *
 * Fail-open by design: hooks invoked outside a Claude Code session (e.g. a
 * bare `git commit` from the terminal) get an empty stdin and must not
 * block the user.
 */
export function parseHookPayload(stdin: string): HookPayload | null {
  if (!stdin || stdin.trim() === "") {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdin);
  } catch {
    return null;
  }
  if (
    !parsed ||
    typeof parsed !== "object" ||
    typeof (parsed as Record<string, unknown>).transcript_path !== "string"
  ) {
    return null;
  }
  return parsed as HookPayload;
}

// ---------------------------------------------------------------------------
// findCheckoutRoot — nearest ancestor holding a `.git` entry (STE-716)
// ---------------------------------------------------------------------------

/**
 * Walk up from `cwd` to the nearest directory holding a `.git` entry (a
 * directory or a worktree's `.git` file) and return it, or `null` when no
 * ancestor has one. No child process; the path is split and joined with string
 * operations so this file keeps its one import, `node:fs`.
 */
export function findCheckoutRoot(cwd: unknown): string | null {
  if (typeof cwd !== "string" || !cwd.startsWith("/")) return null;
  const segments = cwd.split("/").filter((s) => s !== "" && s !== ".");
  for (let n = segments.length; n >= 0; n--) {
    const dir = "/" + segments.slice(0, n).join("/");
    const probe = dir === "/" ? "/.git" : `${dir}/.git`;
    if (existsSync(probe)) return dir;
  }
  return null;
}

// ---------------------------------------------------------------------------
// emitNFR10 — byte-stable NFR-10 stderr block (STE-286 §104)
// ---------------------------------------------------------------------------

/**
 * Collapse every run of control characters and Unicode line separators to one
 * space, then trim: the same rule as `oneLine` in `tracker_receipts.ts`, kept
 * here because this file stays free of relative imports (its suites load it
 * from a temp copy); a parity test pins the two together. A refusal quotes
 * words the model wrote, and the transcript records hook stderr verbatim, so an
 * embedded newline must never start a line of its own — a forged
 * `dpt-receipt:` among them (STE-601 review).
 */
export function oneLine(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029]+/g, " ").trim();
}


/**
 * The sentence a refusal owes when it blocks a CHAINED command.
 *
 * A PreToolUse refusal blocks the WHOLE Bash call, so everything chained after
 * the refused part never ran — and the refusal used to say nothing about it.
 * Measured live 2026-09-23: a child's `git … && git … ; cd … ; repoint …` was
 * refused, the child could not tell that its repoint had not run, and concluded
 * deadlock. Empty for a plain command, so a refusal that blocks nothing else
 * says nothing else.
 */
export function chainedCallNote(command: unknown): string {
  if (typeof command !== "string") return "";
  // `&&`, `||`, `;`, a pipe, or a newline: anything that puts a second command
  // in the same call. A `&&` inside quotes is not worth parsing for — the note
  // is advisory and over-stating it costs a sentence, not a verdict.
  if (!/(?:&&|\|\||;|\||\n)/.test(command)) return "";
  return " This refusal blocked the WHOLE command, so anything chained after it did not run either — re-run those parts as their own commands once this is satisfied.";
}

/**
 * Emit a 3-line NFR-10-shape block.
 *
 * Byte-stable substrings (per STE-286 §104):
 *   "<verdict>: <why>"
 *   "Remedy: <how>"
 *   "Context: mode=hook, ticket=unbound, skill=<skill>, hook=<hook>"
 *
 * STDERR by default, and "stdout" for the one thing a hook says while PERMITTING
 * (M_85e846 review round 3). A PreToolUse hook that exits 0 surfaces no stderr
 * at all, so a finding reported alongside a permitted action has to leave by
 * the other channel (the JSON `endHook` prints) or it is not reported at all —
 * which is the defect: a DETECTED forgery thrown away because the commit was
 * legitimately vouched for by a second announcement. The exit code is unchanged
 * and the action still runs; the words reach the operator and the agent.
 *
 * With "stdout" this function prints nothing by itself: a caller that permits
 * has to end with `endHook`, which prints it.
 */
export function emitNFR10(
  verdict: "Refusing" | "Reminder",
  why: string,
  how: string,
  skill: string,
  hook: string,
  stream: "stderr" | "stdout" = "stderr",
): void {
  const block =
    `${verdict}: ${oneLine(why)}\n` +
    `Remedy: ${oneLine(how)}\n` +
    `Context: mode=hook, ticket=unbound, skill=${skill}, hook=${hook}\n`;
  if (stream === "stderr") process.stderr.write(block);
  if (verdict === "Reminder") collectReminder(block);
}

// ---------------------------------------------------------------------------
// endHook — the one way a blocking hook passes or reminds
// ---------------------------------------------------------------------------

const reminders: string[] = [];

/** Set when an error was thrown where no code of the hook waits for it. */
let looseError = false;

// Bun goes on after such an error while the hook is waiting for something else.
// A run under the launcher then may still refuse, but its pass is no longer
// proven. Other importers of this file keep Bun's own handling.
if (process.env.DPT_HOOK_PROOF) {
  const onLooseError = (error: unknown): void => {
    looseError = true;
    process.exitCode = 1;
    process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  };
  process.on("uncaughtException", onLooseError);
  process.on("unhandledRejection", onLooseError);
}

/**
 * Keep a reminder's text for the JSON object `endHook` prints, which cuts a very
 * long one. The text is not written to stderr. A refusal (exit 2) drops what was collected, so a reminder
 * that must be seen there too goes to stderr as well.
 */
export function collectReminder(text: string): void {
  reminders.push(text.replace(/\n+$/, ""));
}

/** The most characters of all reminders together in the JSON object. */
const MAX_REMINDER_TEXT = 4000;

/**
 * The collected reminders as one text of a bounded length: the launcher needs
 * time by the square of what a hook prints. Each reminder gets a fair share, so
 * a long one never pushes out another. A cut one says how much is missing.
 */
function reminderText(): string {
  const shares = new Map<number, number>();
  let left = MAX_REMINDER_TEXT;
  const byLength = reminders.map((_, i) => i).sort((a, b) => reminders[a]!.length - reminders[b]!.length);
  byLength.forEach((i, k) => {
    const share = Math.min(reminders[i]!.length, Math.floor(left / (byLength.length - k)));
    shares.set(i, share);
    left -= share;
  });
  return reminders
    .map((text, i) => {
      let end = shares.get(i)!;
      if (end >= text.length) return text;
      if (/[\uD800-\uDBFF]/.test(text.charAt(end - 1))) end -= 1; // never half a character
      return `${text.slice(0, end)}… and ${text.length - end} more characters, see stderr`;
    })
    .join("\n");
}

/**
 * End a blocking hook on purpose: print the collected reminders as one JSON
 * object, then the proof line the launcher asked for, in one write, and exit
 * with `code`. After a loose error it gives no proof and exits 1, which the
 * launcher takes for a crash.
 */
export function endHook(code: 0 | 1): never {
  if (looseError) process.exit(1);
  let out = "";
  if (reminders.length > 0) {
    const text = reminderText();
    out += `${JSON.stringify({
      systemMessage: text,
      hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: text },
    })}\n`;
  }
  const proof = process.env.DPT_HOOK_PROOF;
  if (proof) out += `dpt-hook-end ${proof} ${code}\n`;
  if (out !== "") writeSync(1, out);
  process.exit(code);
  throw new Error("unreachable");
}

// ---------------------------------------------------------------------------
// readTranscriptLines — the ONE transcript reader (STE-598 AC.3)
// ---------------------------------------------------------------------------

/**
 * Read the session transcript at `payload.transcript_path` and return its JSONL
 * lines. Returns `null` when the transcript is missing or unreadable — callers
 * translate that into their own fail-open verdict.
 *
 * This is the only place in the guard family that touches the filesystem for a
 * transcript. Every evidence check (Skill tool_use, red-before proof) reads
 * through it, so a change to how sessions are discovered lands once.
 */
export function readTranscriptLines(payload: HookPayload): string[] | null {
  const transcript = payload.transcript_path;
  if (!transcript || !existsSync(transcript)) {
    return null;
  }
  try {
    return readFileSync(transcript, "utf-8").split("\n");
  } catch {
    return null;
  }
}

/**
 * One of two evidence-free legs (STE-614 AC.2; the other is the archive-only
 * pass of the commit and pull request gates), named so it is a DECISION rather than an
 * accident of where each hook happens to consult the transcript.
 *
 * True when no harness spoke to this hook at all: stdin was empty or
 * unparseable (`payload === null`), or `transcript_path` names a file that does
 * not exist or cannot be read. In that state the guard has no session to grade —
 * not a session that skipped its gate — so every blocking hook exits 0, on a
 * toolkit-managed target with no receipt just as on any other.
 *
 * Callers ask this ONCE, before any other verdict. The /tdd hook in particular
 * used to reach its advisory `Reminder:` legs first, so a bare `git commit` run
 * outside Claude Code could exit 1 on a target the guard could not place —
 * stderr shown for a session with nobody in it.
 */
export function harnessAbsent(payload: HookPayload | null): boolean {
  return payload === null || readTranscriptLines(payload) === null;
}

// ---------------------------------------------------------------------------
// STE-614 AC.5 — the repository-scoped leg, INJECTED.
// ---------------------------------------------------------------------------

/** The two sentences a failed repository-scoped leg refuses with. */
export interface EvidenceMiss {
  why: string;
  how: string;
  /** The checkout this miss is about, so a multi-root refusal can name them all. */
  root?: string;
  /** STE-650 — the receipt leg's machine reason, when it gave one. */
  reason?: string;
  /** STE-650 — the leg also detected a rewritten receipt; never renamed as lag. */
  tampered?: boolean;
}

/**
 * STE-650 — reasons a pending receipt run can explain: the grade lacked the one
 * result that could change it. Any other reason (a tampered announcement, a
 * foreign root, a wrong subject, an errored run, an unreadable store) is a
 * finding that holds whatever the pending run returns, and keeps its refusal.
 */
const LAG_EXPLAINABLE = new Set(["outside-window", "between-windows", "no-receipt", "nothing-announced", "run-unresolved", "outcome-pending"]);

/**
 * STE-650 — whether `run` is a still-unresolved run of THIS gate's receipt
 * front door. Another gate's pending run cannot vouch here, so it never makes
 * this gate wait or call its miss lag. The target answers which runs are its
 * own; a target that cannot say keeps the pre-STE-650 reading (every run).
 */
function pendingRunOf(target: EvidenceTarget | undefined, run: IncompleteRun): boolean {
  if (run.outcome !== "unresolved") return false;
  if (target?.announcesOwnRun === undefined || run.command === undefined) return true;
  return target.announcesOwnRun(run.command);
}

/**
 * One vouching window, `[start, end)` in epoch milliseconds (STE-614).
 *
 * A receipt is a file, and a file proves only that something wrote it. What
 * places a gate run is the TRANSCRIPT: each non-error Skill call for the skill
 * opens a window that runs to the next Skill call for it, or to the end of the
 * transcript, and the receipts written inside that window are the ones that
 * call vouches for. Computed here because this is where the transcript is
 * already parsed — the receipt leg is handed the windows rather than re-reading
 * the file, which keeps this module's one `readFileSync` the only one.
 *
 * Declared here rather than imported: this file carries no relative import (its
 * suites load it from a temp copy), so the leg's own module declares a
 * structurally identical shape and the two meet as values.
 */
export interface VouchWindow {
  start: number;
  /** `Infinity` for the window the end of the transcript closes. */
  end: number;
  /** Transcript line the opening Skill call sits on; `-1` when unknown. */
  startLine: number;
  /** Transcript line the next Skill call sits on, or `Infinity`. */
  endLine: number;
}

/**
 * A receipt's OWN announcement, as the front door printed it into the result of
 * the Bash call that ran it: `dpt-receipt: <absolute path> sha256:<digest>`.
 *
 * A receipt is a file any Bash call can write, so the file alone proves only
 * that something wrote it — and `createdAt` inside it is written by whoever
 * wrote the file. Measured: a hand-written receipt naming an ungated checkout,
 * with a `createdAt` one millisecond earlier than the genuine one, took the
 * window and its commit was permitted. So a receipt counts only when the
 * transcript carries its announcement, and the ORDER that decides which root a
 * window vouched for is transcript order, which no file content can forge.
 * The sibling tracker-write gate (M_947c79) already binds its receipts this
 * way; this is the same rule for the gate receipt.
 */
export interface ReceiptAnnouncement {
  /** The absolute path the front door printed. */
  path: string;
  /** The sha256 the front door printed over the bytes it wrote. */
  digest: string;
  /** Transcript line it was announced on — the ordering key. */
  line: number;
  /** STE-825 — set on an outcome-verb call that counts for nothing: no result yet, or one that was not read. */
  unread?: "pending" | "unreadable";
  /** STE-926 — the Bash command whose result carried this line; the receipt leg binds a non-plain one to its target. */
  command?: string;
  /** STE-926 — the directory the transcript recorded that command running in, when it recorded one. */
  cwd?: string;
}

/**
 * A result that WAS read as a front-door run and still contributed no
 * announcement, because it did not carry exactly one.
 *
 * Carried out rather than dropped. "Nothing in this session was read as a run
 * of the front door" is a claim about COMMANDS, and it is false of a session
 * where a command WAS read and its OUTPUT is what failed the rule. Without
 * this record the receipt leg can only see an empty announcement list and has
 * to guess which of the two happened — a cause read off a count, which is the
 * defect this whole leg exists to stop making.
 */
export interface AnnouncementMisread {
  /** How many `dpt-receipt:` lines the result carried — anything but 1. */
  count: number;
  /** Transcript line the result sits on. */
  line: number;
  /** The run's command, so another gate's run never explains this gate's miss. */
  command?: string;
}

/**
 * A front-door run that left NO READABLE RESULT AT ALL — the state
 * `AnnouncementMisread` cannot express, because there is no output to count.
 *
 * Two ways an ordinary session reaches it, and they are different facts:
 *
 *   `errored`     the call came back with `is_error: true`. The operator hit
 *                 ESC during the mint, or the front door exited 1 by one of its
 *                 five named refusals — which makes this the COMMON way a real
 *                 session gets here, not an exotic one.
 *   `unresolved`  the transcript carries no `tool_result` for the call at all.
 *                 The gate is still running, or the session ended first.
 *
 * Carried out rather than dropped, for the same reason `AnnouncementMisread` is
 * (M_85e846 review round 3). Before this, the scanner recorded a result ONLY on
 * its `is_error !== true` branch, so an interrupted mint contributed neither an
 * announcement nor a misread and the leg fell through to "no command in this
 * session was read as a run of the front door" — false of a session in which
 * the operator watched the command run.
 */
export interface IncompleteRun {
  /** WHY nothing could be read from it — a VALUE, never inferred from a count. */
  outcome: "errored" | "unresolved";
  /** Transcript line: the result's for `errored`, the call's for `unresolved`. */
  line: number;
  /** STE-650 — the run's command, so a wait can tell this gate's run from another's. */
  command?: string;
}

/**
 * Where the action writes, and how to grade the repository-scoped leg there.
 *
 * The grading itself is a VALUE, not an import. This file is loaded from a temp
 * copy by its own suite, so it carries no relative import of its own, and the
 * transcript's `readFileSync` stays the only file read in it: receipts are read
 * behind `receiptLeg`, inside `adapters/_shared/src/gate_receipt.ts`, which is
 * where the receipt envelope is written and therefore where "valid" is defined.
 *
 * A caller that passes NO target keeps today's session-wide rule exactly — the
 * shape the advisory hooks and every pre-STE-614 suite are written against.
 */
export interface EvidenceTarget {
  /** Every checkout the action writes to. Empty ⇒ nothing repository-scoped to grade. */
  roots: readonly string[];
  /**
   * One root's verdict: `null` when satisfied or not applicable, the refusal
   * otherwise. `windows` is what the transcript leg vouched for (see
   * `VouchWindow`): a receipt outside every window is a file nobody's gate run
   * accounts for.
   */
  receiptLeg(
    root: string,
    windows: readonly VouchWindow[],
    announcements: readonly ReceiptAnnouncement[],
    misreads?: readonly AnnouncementMisread[],
    incomplete?: readonly IncompleteRun[],
    outcomes?: readonly ReceiptAnnouncement[],
    nonPlain?: readonly string[],
  ): EvidenceMiss | null;
  /**
   * What this root is owed a word about although it did NOT refuse — one
   * NFR-10 pair per finding, empty when there is nothing to report.
   *
   * A SECOND question rather than a field on the miss, because it is asked on
   * the other branch: `receiptLeg` answers "is this action refused?", and a
   * permitted action has no miss to hang a finding on. The finding that made
   * this necessary is a receipt of this session REWRITTEN after it was
   * announced, in a session where a second, genuine announcement still vouches
   * for the checkout — permitting is right there, and dropping the detected
   * forgery on the floor is not.
   *
   * OPTIONAL, so every pre-existing target keeps its exact behaviour: a target
   * that answers nothing reports nothing.
   */
  receiptNotes?(
    root: string,
    windows: readonly VouchWindow[],
    announcements: readonly ReceiptAnnouncement[],
    misreads?: readonly AnnouncementMisread[],
    incomplete?: readonly IncompleteRun[],
    outcomes?: readonly ReceiptAnnouncement[],
  ): EvidenceMiss[];
  /**
   * Whether a Bash command RAN the receipt front door — ONE plain
   * `bun [run] <the front door's own file> <gate skill>`.
   *
   * A VALUE, exactly like `receiptLeg` above and for the same reason: this file
   * is loaded from a temp copy by its own suite, so it holds no relative import
   * and cannot reach the front door's module by name. It therefore holds no
   * reading of the command text either — the module that IS the front door
   * answers whether a command ran it, with the same tokeniser the sibling
   * tracker-write gate reads its own deciding modules with, so a command that
   * merely mentions the module (an echo, a `#` comment, a `cd … &&` chain)
   * announces nothing.
   */
  announcesReceipts(command: string): boolean;
  /** STE-893 — the non-plain construct of a front-door call NOT read as a run; explanation only, never an announcement. */
  nearMiss?(command: string): string | null;
  /**
   * STE-825 — whether a Bash command RAN the front door's `outcome` verb, whose
   * one announcement line (starting `outcomePrefix`) is the only thing that
   * makes an outcome file count. Injected for the reason `announcesReceipts`
   * is — and so is the prefix, since this library names no outcome kind
   * (STE-715.8). Either absent ⇒ no outcome announcement is collected.
   */
  announcesOutcomes?(command: string): boolean;
  /** STE-825 — the line prefix an outcome write is announced with. */
  outcomePrefix?: string;
  /** STE-825 — the line prefix the outcome verb prints when outcomes are off and it recorded nothing: that line is no outcome. */
  outcomeOffPrefix?: string;
  /**
   * STE-825 — the looser reading: whether a command names the outcome verb at
   * all, a compound command included, for THIS target's gate or for no gate it
   * can place. Such a call that is not counted is an unreadable outcome, never
   * nothing. Fails closed.
   */
  mentionsOutcomes?(command: string): boolean;
  /**
   * STE-650 — whether a command ran the front door for THIS target's gate, so a
   * pending run of another gate never makes this one wait. Absent ⇒ every
   * pending run counts, the pre-STE-650 reading.
   */
  announcesOwnRun?(command: string): boolean;
  /**
   * STE-975 — whether an announcement names a receipt of this gate in a graded
   * checkout (`here`), also when that file is gone or changed, and whether the
   * receipt rule counts it. Absent ⇒ every announcement counts, and
   * `answerDoorOne` never opens the lines.
   */
  placeAnnouncement?(announcement: ReceiptAnnouncement): { here: boolean; counts: boolean };
  /**
   * STE-975 — which checkout a receipt run without a readable announcement was
   * for. Absent ⇒ `unknown`, which keeps the lines shut.
   */
  placeRun?(command: string, cwd?: string): "here" | "elsewhere" | "unknown";
  /** /tdd only. Where a command's receipt and outcome calls point; `none` when it has none. */
  placeCalls?(command: string): "none" | "elsewhere" | "here";
  /** /tdd only. Why a command placed "here" could not be placed: a target it cannot read, or a path that is gone. */
  whyNotPlaced?(command: string): "unread" | "gone" | null;
  /** /tdd only. Whether `text` prints a receipt stored in a graded checkout. */
  printedHere?(text: string): boolean;
  /** /tdd only. The literal verdict of the last outcome call in the command that is not placed elsewhere, else null. */
  outcomeVerdict?(command: string): string | null;
  /**
   * STE-614 NF-2 — where a red-before proof has to say it ran (see `ProofScope`).
   * Absent ⇒ the second door keeps its pre-STE-614 session-wide reading, which
   * is what every caller with no repository in hand wants.
   */
  proof?: ProofScope;
}

/**
 * The repository a red-before proof is graded against (STE-614 NF-2).
 *
 * Door two is not placed by the receipt leg — a proof is a line an operator
 * typed, not a receipt a gate minted — so it has to carry its own scope, or an
 * FE session's honest proof about FE would open a commit aimed at BE.
 *
 * Both roots are REALPATHS, resolved by the caller: the same checkout reached
 * through a symlink is one checkout, exactly as it is for the receipt store.
 */
export interface ProofScope {
  /** The checkout the required paths are staged in. */
  targetRoot: string;
  /** The session's own checkout root, or `null` when it sits in none. */
  sessionRoot: string | null;
  /**
   * STE-943 — paths a red-before claim never covers: the staged deletions. A
   * deleted test cannot be red before the change, so such a claim was never true.
   */
  excludePaths?: readonly string[];
}

/**
 * The repository-scoped miss to refuse with, or `null` when every root passes
 * (and when there is no target at all).
 *
 * EVERY failing root is named, not just the first. The FR's rule for several
 * checkouts is that "the refusal names each checkout that lacks it": a command
 * writing to two checkouts, refused one root at a time, costs the operator one
 * gate run per attempt to discover a list the guard already had. The remedy
 * stays the first root's, because it is the first thing to do.
 */
function firstReceiptMiss(
  windows: readonly VouchWindow[] | null,
  target?: EvidenceTarget,
  announcements: readonly ReceiptAnnouncement[] = [],
  misreads: readonly AnnouncementMisread[] = [],
  incomplete: readonly IncompleteRun[] = [],
  outcomes: readonly ReceiptAnnouncement[] = [],
  nonPlain: readonly string[] = [],
): EvidenceMiss | null {
  // `windows === null` is the fail-open state: no transcript was readable at
  // all, so there is nothing to grade a receipt against and nothing to refuse.
  if (target === undefined || windows === null) {
    return null;
  }
  const misses: EvidenceMiss[] = [];
  for (const root of target.roots) {
    const miss = target.receiptLeg(root, windows, announcements, misreads, incomplete, outcomes, nonPlain);
    if (miss !== null) misses.push(miss);
  }
  const first = misses[0];
  if (first === undefined) return null;
  if (misses.length === 1) return first;
  // Same remedy (the first root's), one `why` that names them all in order.
  return {
    why: `${first.why} ${misses.length - 1} further checkout(s) in this command lack it too: ${misses
      .slice(1)
      .map((m) => m.root ?? "an unnamed checkout")
      .join(", ")}.`,
    how: first.how,
    root: first.root,
    // A lag rename needs EVERY root's miss to be one lag can explain, so the
    // reason carried is the first that cannot, when any root has one.
    // STE-975 — `not-vouched` is explainable in one state only, so any other
    // finding is carried ahead of it.
    reason:
      misses.find((m) => m.reason !== undefined && m.reason !== "not-vouched" && !LAG_EXPLAINABLE.has(m.reason))?.reason ??
      misses.find((m) => m.reason === "not-vouched")?.reason ??
      first.reason,
    tampered: misses.some((m) => m.tampered === true),
  };
}

/**
 * Everything the graded roots are owed a word about although none of them
 * refused — in `target.roots` order, EVERY root, not just the first.
 *
 * The mirror of `firstReceiptMiss` on the other branch. A miss is collapsed to
 * one sentence because there is one action to refuse; a report is not, because
 * each finding names a different file and the operator has to look at all of
 * them.
 */
function receiptReports(
  windows: readonly VouchWindow[] | null,
  target?: EvidenceTarget,
  announcements: readonly ReceiptAnnouncement[] = [],
  misreads: readonly AnnouncementMisread[] = [],
  incomplete: readonly IncompleteRun[] = [],
  outcomes: readonly ReceiptAnnouncement[] = [],
): EvidenceMiss[] {
  if (target === undefined || windows === null || target.receiptNotes === undefined) {
    return [];
  }
  const notes: EvidenceMiss[] = [];
  for (const root of target.roots) {
    notes.push(...target.receiptNotes(root, windows, announcements, misreads, incomplete, outcomes));
  }
  return notes;
}

// ---------------------------------------------------------------------------
// findSkillToolUse / requireSkillToolUse — atomic-line check (STE-285),
// structural since STE-614 (NF-3).
// ---------------------------------------------------------------------------

/**
 * One content block of a transcript record — the few fields this file reads.
 * Deliberately the same field set the tracker-write gate's `ContentBlock`
 * carries (`templates/hooks/_lib/hooks/pre-tracker-write-gate.ts`), because
 * STE-614's pairing rule IS that hook's pairing rule: a `tool_result` belongs
 * to the `tool_use` whose `id` equals its `tool_use_id`, and `is_error: true`
 * marks the call as denied or failed.
 */
interface TranscriptBlock {
  type?: string;
  id?: string;
  name?: string;
  input?: { skill?: unknown; command?: unknown };
  tool_use_id?: string;
  is_error?: boolean;
  /** A `tool_result`'s payload: a string, or content blocks carrying text. */
  content?: unknown;
  /** Record-level only: the wall-clock stamp Claude Code writes on each line. */
  timestamp?: unknown;
}

/**
 * One JSONL line as a parsed record — an OBJECT, never a substring — or `null`.
 *
 * `firstCopies` reads its blocks: the real Claude Code record, whose blocks sit
 * under `message.content[]`, and the bare block a fixture writes at top level.
 *
 * A line that does not parse is SKIPPED, never thrown on (STE-614 NF-3): a
 * transcript is an append-only log that can be truncated mid-write, and a
 * guard that throws on one bad line decides nothing at all — which, in a
 * PreToolUse hook, is an unexplained interruption rather than a verdict.
 */
function parseRecord(line: string): unknown {
  if (!line || line.trim() === "") return null;
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

/**
 * A Bash call that runs a receipt or outcome call of this target's gate, or
 * (`unseen`) one with no such call to see whose result prints a receipt.
 */
interface PlacedCall {
  where: "here" | "elsewhere" | "unseen";
  command: string;
  state: "pending" | "errored" | "answered";
  /** The text of its result, empty while pending. */
  result: string;
}

/**
 * The whole verdict on `skill`'s calls in this session — the shape the finders
 * and the refusals below are all built from.
 *
 * `found` answers the guards' question: is there a Skill call for `skill` that
 * did NOT end in an error or a denial? `denied` distinguishes the two ways
 * `found: false` happens, because they are different facts and a refusal that
 * confuses them sends the remedy the wrong way.
 *
 * Kept OFF the exported `findSkillToolUse` return on purpose: that object is
 * compared whole (`toEqual({ found })`) by the STE-290 contract suite, and a
 * published API grows a field only when a caller outside this file needs one.
 */
interface SkillCallScan {
  found: boolean;
  /** STE-989 — the arguments of every Skill call for the skill, in order. */
  args?: string[];
  /** STE-893 — the first non-plain construct of each front-door call seen but not read as a run. */
  nonPlain?: string[];
  /** The skill WAS called, and every call for it ended in an error or denial. */
  denied: boolean;
  /**
   * Every gate-receipt announcement the transcript carries, in order.
   */
  announcements: ReceiptAnnouncement[];
  /**
   * Every result that WAS read as a front-door run and announced nothing,
   * because it did not carry exactly one `dpt-receipt:` line.
   *
   * The reason half of the line above: an empty `announcements` means one
   * thing when this is empty too (no command was read as a run at all) and a
   * different thing when it is not (a run WAS read; its output is what failed
   * the rule). A refusal that cannot tell those apart is reading its cause off
   * a count.
   */
  misreads: AnnouncementMisread[];
  /**
   * Every front-door run that left no readable result at all — errored, or
   * still unresolved. The third thing an empty `announcements` can mean, and
   * the one the leg used to be told nothing about (see `IncompleteRun`).
   */
  incomplete: IncompleteRun[];
  /**
   * STE-975 — the command, and the directory it ran in, of every front-door run
   * that announced no receipt: pending, errored or misread. Only `noRunHere`
   * reads it; the receipt leg keeps the two lists above.
   */
  unannounced: Array<{ command: string; cwd?: string }>;
  /** Every Bash call `placeCalls` places, with or without a Skill call. */
  placed: PlacedCall[];
  /**
   * STE-825 — every outcome announcement, in transcript order: one
   * per non-error result of a Bash call that ran the outcome verb (per
   * `target.announcesOutcomes`). Kept apart from `announcements`, which decide
   * vouching; these only say which outcome files count.
   */
  outcomes: ReceiptAnnouncement[];
  /**
   * The windows the standing calls opened, for the receipt leg to place
   * receipts in. `null` ONLY in the fail-open state (no readable transcript),
   * where there is nothing to place anything against.
   */
  windows: VouchWindow[] | null;
}

/**
 * A transcript record's `timestamp` as epoch milliseconds, or `null`.
 *
 * Null for anything that is not a parseable stamp — absent, a non-string, or a
 * string `Date.parse` cannot read. A call the transcript cannot place in time
 * opens NO window (STE-614): a window with no start bounds nothing, and
 * treating it as unbounded would vouch for every receipt in the store, which is
 * exactly the session-wide reading this rule replaces.
 */
function recordTimestamp(value: unknown): number | null {
  if (typeof value !== "string") {
    return null;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** One content block of a transcript, read once per call (see `firstCopies`). */
export interface FirstCopy {
  /** The FIRST copy's content block. */
  block: Record<string, unknown>;
  /** The record that first copy sits in. */
  record: Record<string, unknown>;
  /** That record's index in the records handed in. */
  line: number;
  /**
   * Epoch ms of the record's stamp; for a `tool_use`, the stamp of the first
   * copy (in line order) whose record carries a parseable one, else `null`.
   */
  at: number | null;
}

/**
 * Every record's `message.content` object blocks in transcript order, each
 * tool call and each tool result read ONCE (STE-695, STE-696).
 *
 * Claude Code can write one tool call — or one tool result — twice in the log
 * under the same id, one copy stamped and one not. Those copies are one call:
 *   - a `tool_use` whose non-empty `id` an earlier yielded `tool_use` carries is
 *     a copy and is not yielded; it only fills a missing `at` on the first one;
 *   - a `tool_use` with no id, or an empty one, cannot be told apart and is
 *     never merged;
 *   - a `tool_result` whose `tool_use_id` an earlier yielded `tool_result`
 *     carries is a copy and is not yielded — the first copy decides.
 *
 * `records[i]` is transcript line i, already parsed; anything that is not a
 * plain object carries no blocks but still occupies its index.
 *
 * `topLevel: true` also reads each record ITSELF as a block, ahead of its
 * content — the bare top-level block shape the Skill-call scanner has always
 * accepted. Off by default, so the tracker write gate reads exactly the
 * `message.content` blocks it read before this helper existed: a reader that
 * decides what authorises a write must not widen what counts as evidence.
 */
export function firstCopies(records: ReadonlyArray<unknown>, options: { topLevel?: boolean } = {}): FirstCopy[] {
  const out: FirstCopy[] = [];
  /** Each id's first `tool_use`, so a later copy folds into it. */
  const uses = new Map<string, FirstCopy>();
  /** `tool_use_id`s whose first result was already yielded. */
  const results = new Set<string>();
  records.forEach((raw, index) => {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return;
    const record = raw as Record<string, unknown>;
    const at = recordTimestamp(record.timestamp);
    // Under `topLevel`, the record itself comes first, then its content blocks.
    const content = (record as { message?: { content?: unknown } }).message?.content;
    const blocks: unknown[] = [...(options.topLevel === true ? [record] : []), ...(Array.isArray(content) ? content : [])];
    for (const b of blocks) {
      if (b === null || typeof b !== "object" || Array.isArray(b)) continue;
      const block = b as Record<string, unknown>;
      if (block.type === "tool_use") {
        const id = typeof block.id === "string" && block.id !== "" ? block.id : null;
        const earlier = id === null ? undefined : uses.get(id);
        if (earlier !== undefined) {
          if (earlier.at === null) earlier.at = at;
          continue;
        }
        const entry: FirstCopy = { block, record, line: index, at };
        if (id !== null) uses.set(id, entry);
        out.push(entry);
        continue;
      }
      if (block.type === "tool_result" && typeof block.tool_use_id === "string") {
        if (results.has(block.tool_use_id)) continue;
        results.add(block.tool_use_id);
      }
      out.push({ block, record, line: index, at });
    }
  });
  return out;
}

/**
 * One Skill call for the subject: its pairing id and when the transcript put it.
 *
 * One CALL, not one record (STE-695): every record carrying the same `id` is
 * the same call and folds into a single entry. Id-less records cannot be told
 * apart, so each stays its own call.
 */
interface SkillCall {
  /** `null` when the call carries no id, so nothing can retire it. */
  id: string | null;
  /**
   * Epoch ms, or `null` when no record of the call carried a parseable
   * timestamp — the first stamped copy fills it.
   */
  at: number | null;
  /** The line of the call's FIRST record — the forge-proof ordering key. */
  line: number;
}

/** The text a `tool_result` carries, whether it is a string or content blocks. */
function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block) =>
      block !== null && typeof block === "object" && typeof (block as { text?: unknown }).text === "string"
        ? (block as { text: string }).text
        : "",
    )
    .join("\n");
}

/**
 * Every `<prefix> <absolute path> sha256:<digest>` line in `text` — `prefix`
 * is `dpt-receipt:` for run receipts, or the target's `outcomePrefix` for
 * STE-825 outcome announcements.
 *
 * Both halves are required: a path with no digest cannot be checked against the
 * bytes on disk, and an unchecked announcement would re-admit the file-writing
 * forgery this rule exists to close.
 */
function announcementsIn(
  text: string,
  prefix = "dpt-receipt:",
): Array<{ path: string; digest: string }> {
  const out: Array<{ path: string; digest: string }> = [];
  const lead = prefix.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`^${lead}\\s+(\\/\\S+)\\s+sha256:([0-9a-f]{64})\\s*$`);
  for (const line of text.split("\n")) {
    const match = pattern.exec(line.trim());
    if (match !== null) out.push({ path: match[1]!, digest: match[2]! });
  }
  return out;
}

/**
 * Scan the transcript for `skill`'s calls and report both halves of the verdict.
 *
 * The atomic-line invariant (STE-285) is unchanged and now structural: the
 * block must be a `tool_use` named `Skill` whose `input.skill` IS `skill`,
 * all on one parsed JSONL record. Two halves on two lines still match
 * nothing — and neither does a JSON-escaped TEXT mention of the needles,
 * which the retired substring check happily accepted (STE-614 NF-3): the
 * bytes `\"name\":\"Skill\"` inside a quoted message contain the old needle
 * verbatim, so an assistant merely SAYING it would run the skill counted as
 * having run it.
 *
 * STE-614 NF-3 — a call the operator DENIED, or that errored, is not evidence.
 * A `tool_result` whose `tool_use_id` matches the call and whose `is_error` is
 * `true` retires that call; `is_error` absent or `false` leaves it standing,
 * and a call with NO paired result at all is still evidence (the gate fires
 * WHILE the skill runs, before its result is written). A Skill call carrying no
 * `id` cannot be paired with anything, so nothing can retire it either.
 *
 * STE-695 — Claude Code can write one tool call as more than one record under
 * the same `tool_use` id. Records sharing an id are ONE call: a Skill call is
 * kept at its first record's line (a later copy only supplies a missing
 * stamp), a minting Bash call likewise, and a mint's result is graded once —
 * the first result for that id decides, later copies add nothing.
 *
 * Fail-open (`found: true`) when the transcript is missing or unreadable, via
 * the ONE shared reader (`readTranscriptLines`).
 */
function scanSkillCalls(
  skill: string,
  payload: HookPayload,
  target?: EvidenceTarget,
): SkillCallScan {
  const lines = readTranscriptLines(payload);
  if (lines === null) {
    // Fail-open: no transcript file ⇒ behave as if the hook fired outside
    // a Claude Code session.
    return {
      found: true,
      denied: false,
      windows: null,
      announcements: [],
      misreads: [],
      incomplete: [],
      unannounced: [],
      placed: [],
      outcomes: [],
    };
  }

  const calls: SkillCall[] = [];
  const args: string[] = [];
  const erroredIds = new Set<string>();
  /**
   * Bash `tool_use` ids whose command ran the receipt front door, and the line
   * each call's FIRST record sits on.
   *
   * A MAP, not a set, because a run with no result has no result line to name
   * and the CALL's line is the only thing there is to report it by.
   */
  const minting = new Map<string, { line: number; command: string; cwd?: string }>();
  /** Minting calls something in the transcript answered, however it answered. */
  const resolved = new Set<string>();
  const announcements: ReceiptAnnouncement[] = [];
  const misreads: AnnouncementMisread[] = [];
  const incomplete: IncompleteRun[] = [];
  const announced = new Set<string>();
  /** STE-825 — the Bash ids whose command names the outcome verb: the line each call sits on, whether it is a plain outcome call (`strict`, the only kind whose result can count), and whether anything answered it yet. A map, so the graded-ids guard below stays the scanner's only `.has(block.tool_use_id)` set check. */
  const outcomeCalls = new Map<string, { line: number; strict: boolean; answered: boolean; command: string }>();
  const outcomes: ReceiptAnnouncement[] = [];
  const nonPlain: { construct: string; line: number }[] = [];
  const placed = new Map<string, PlacedCall>();

  // STE-695 / STE-696 — one call (or one result) written as more than one
  // record under the same id is read ONCE, through the shared view: a Skill
  // call keeps its first record's line (a later copy only supplies a missing
  // stamp), a mint likewise, and a mint's result is graded once — the first
  // copy decides. The rule lives in `firstCopies`, not here.
  for (const { block: raw, record, line: index, at } of firstCopies(lines.map(parseRecord), { topLevel: true })) {
    const block = raw as TranscriptBlock;
    if (
      block.type === "tool_use" &&
      block.name === "Skill" &&
      block.input !== null &&
      typeof block.input === "object" &&
      block.input.skill === skill
    ) {
      // An empty or missing id cannot be paired, so the call carries none.
      calls.push({ id: (typeof block.id === "string" && block.id) || null, at, line: index });
      const given = (block.input as { args?: unknown }).args;
      if (typeof given === "string") args.push(given);
    } else if (
      block.type === "tool_result" &&
      block.is_error === true &&
      typeof block.tool_use_id === "string"
    ) {
      erroredIds.add(block.tool_use_id);
    }
    if (block.type === "tool_use" && block.name === "Bash" && typeof block.id === "string") {
      const command = (block.input as { command?: unknown } | null | undefined)?.command;
      const where = typeof command === "string" ? target?.placeCalls?.(command) : undefined;
      if (where !== undefined) placed.set(block.id, { where: where === "none" ? "unseen" : where, command: command as string, state: "pending", result: "" });
    } else if (block.type === "tool_result" && typeof block.tool_use_id === "string") {
      const call = placed.get(block.tool_use_id);
      if (call !== undefined) {
        call.state = block.is_error === true ? "errored" : "answered";
        const text = resultText(block.content);
        if (call.where !== "unseen" || text.includes("dpt-receipt:")) call.result = text;
      }
    }
    // The announcement half: a Bash call that RAN the front door (the target's
    // own injected reading — see `EvidenceTarget.announcesReceipts`), and the
    // non-error result it printed its `dpt-receipt:` line into.
    if (block.type === "tool_use" && block.name === "Bash" && typeof block.id === "string") {
      const command = block.input === null || typeof block.input !== "object" ? undefined : block.input.command;
      const near = typeof command === "string" ? target?.nearMiss?.(command) : null;
      if (near) nonPlain.push({ construct: near, line: index });
      if (
        target !== undefined &&
        typeof command === "string" &&
        target.announcesReceipts(command)
      ) {
        const cwd = (record as { cwd?: unknown } | null)?.cwd; // STE-926: where the call ran, for `.` and `$PWD`
        minting.set(block.id, { line: index, command, ...(typeof cwd === "string" && cwd.startsWith("/") ? { cwd } : {}) });
      } else if (
        target?.announcesOutcomes !== undefined &&
        target.outcomePrefix !== undefined &&
        typeof command === "string"
      ) {
        const strict = target.announcesOutcomes(command);
        if (strict || target.mentionsOutcomes?.(command) === true) {
          outcomeCalls.set(block.id, { line: index, strict, answered: false, command });
        }
      }
    } else if (
      block.type === "tool_result" &&
      typeof block.tool_use_id === "string" &&
      outcomeCalls.get(block.tool_use_id) !== undefined
    ) {
      // STE-825 — an outcome counts only through its own announcement: exactly
      // one `outcomePrefix` line in a non-error result of one plain outcome
      // call. Any other answer (a compound command, an error result, no line
      // or several) is an UNREADABLE outcome, kept in order so a later counted
      // outcome can clear it and an older one cannot decide past it.
      const call = outcomeCalls.get(block.tool_use_id)!;
      call.answered = true;
      // STE-825 — with outcomes off the plain outcome call prints one line saying it recorded nothing: no outcome at all.
      const readable = call.strict && block.is_error !== true;
      const body = resultText(block.content);
      const text = body.replace(/(?:\r\n|\r|\n)$/, "");
      const off = target?.outcomeOffPrefix;
      if (readable && off !== undefined && !/[\r\n]/.test(text) && text.startsWith(off)) continue;
      const found =
        readable && target?.outcomePrefix !== undefined ? announcementsIn(body, target.outcomePrefix) : [];
      if (found.length === 1) outcomes.push({ ...found[0]!, line: index, command: call.command });
      else outcomes.push({ path: "", digest: "", line: index, unread: "unreadable", command: call.command });
    } else if (
      block.type === "tool_result" &&
      typeof block.tool_use_id === "string" &&
      minting.has(block.tool_use_id)
    ) {
      // Whatever it says, the transcript ANSWERED this call, so nothing below
      // may report it as still running.
      resolved.add(block.tool_use_id);
      const { command, cwd } = minting.get(block.tool_use_id)!;
      if (block.is_error === true) {
        // The call came back errored — ESC during the mint, or one of the
        // front door's five named exit-1 refusals. There is no output to read
        // an announcement out of, and that is a fact about the RUN, not about
        // whether a command was read as one. Recorded, for the same reason a
        // misread result is: the leg cannot otherwise tell this session from
        // one where the gate was never run.
        incomplete.push({ outcome: "errored", line: index, command });
        continue;
      }
      // The rule is graded per RESULT, not per run: THIS result is kept only
      // when IT carries exactly one announcement, and a result carrying any
      // other number announces none of them. (One run writes one receipt is
      // why the number is one; what is counted is one result's lines.) The
      // sibling tracker-write gate's rule, and the reason a replayed line
      // appended to a genuine run's output cannot ride along on it —
      // including the genuine line: a result someone added to cannot be told
      // from one they did not.
      //
      // A result that fails the rule is RECORDED rather than dropped: it was
      // read as a front-door run, so "nothing was read as a run" is false of
      // this session, and only a record says so.
      const found = announcementsIn(resultText(block.content));
      if (found.length === 1) {
        announcements.push({ ...found[0]!, line: index, command, ...(cwd === undefined ? {} : { cwd }) });
        announced.add(block.tool_use_id);
      }
      else misreads.push({ count: found.length, line: index, command });
    }
  }

  // The runs nothing ever answered. A PreToolUse hook fires WHILE the session
  // is being written, so a mint whose result has not been flushed yet is an
  // ordinary state — and it is still not a session in which no command was read
  // as a run of the front door.
  for (const [id, { line, command }] of minting) {
    if (!resolved.has(id)) incomplete.push({ outcome: "unresolved", line, command });
  }
  incomplete.sort((a, b) => a.line - b.line);
  // STE-825 — an outcome-verb call nothing answered yet is a PENDING outcome,
  // placed by the call's own line and waited for like a receipt run.
  for (const call of outcomeCalls.values()) {
    if (!call.answered) outcomes.push({ path: "", digest: "", line: call.line, unread: "pending" });
  }
  outcomes.sort((a, b) => a.line - b.line);

  // A call with no `id` is unpairable, so nothing can retire it.
  const standing = (call: SkillCall): boolean => call.id === null || !erroredIds.has(call.id);
  const found = calls.some(standing);

  // A window ends at the NEXT Skill call for this skill, whatever became of
  // that call: the next run is what makes the previous one's window stale, and
  // a run that errored still happened. Only a STANDING call opens one.
  const bounds = calls
    .map((call) => call.at)
    .filter((at): at is number => at !== null)
    .sort((a, b) => a - b);
  const lineBounds = calls
    .map((call) => call.line)
    .sort((a, b) => a - b);
  const windows = calls
    .filter((call) => standing(call) && call.at !== null)
    .map((call) => ({
      start: call.at!,
      end: bounds.find((bound) => bound > call.at!) ?? Number.POSITIVE_INFINITY,
      startLine: call.line,
      endLine: lineBounds.find((bound) => bound > call.line) ?? Number.POSITIVE_INFINITY,
    }))
    .sort((a, b) => a.start - b.start);

  // STE-893 — the earliest Skill call's line; Infinity with no call, so no near miss survives.
  const firstCallLine = Math.min(...calls.map((call) => call.line));
  return {
    found,
    args,
    denied: !found && calls.length > 0,
    windows,
    announcements,
    misreads,
    incomplete,
    unannounced: [...minting].filter(([id]) => !announced.has(id)).map(([, { command, cwd }]) => ({ command, cwd })),
    placed: [...placed.values()].filter((c) => c.where !== "unseen" || c.result !== ""),
    outcomes,
    // STE-893 — only the near misses at or after the earliest Skill call for the subject explain a refusal.
    nonPlain: nonPlain.filter((n) => n.line >= firstCallLine).map((n) => n.construct),
  };
}

/**
 * Look for a Skill tool_use for `skill` that did NOT end in an error or a
 * denial — the boolean half of `scanSkillCalls`, which carries the full rule
 * and the reasoning behind it.
 *
 * Pure boolean check: returns `{ found: true }` on hit, `{ found: false }`
 * on miss. Fail-open (returns `{ found: true }`) when the transcript file
 * is missing or unreadable. Never writes to stderr — callers that need an
 * NFR-10 Refusing emit on miss should use `requireSkillToolUse` instead.
 */
export function findSkillToolUse(
  skill: string,
  payload: HookPayload,
): { found: boolean } {
  return { found: scanSkillCalls(skill, payload).found };
}

/**
 * STE-733 AC.3 — the receipt announcements ANOTHER session's transcript vouches
 * for: each one a front-door run's result (per `target.announcesReceipts`)
 * that a standing `skill` Skill call precedes in transcript order.
 *
 * The same reader the in-session gate uses (`scanSkillCalls`), pointed at the
 * owner's transcript, so the trust path is one path: an echo, a Read or a typed
 * line announces nothing, and a Skill call written after the announcement
 * vouches for nothing before it. `null` when the transcript cannot be read —
 * a refusal for the relay, never the in-session fail-open.
 *
 * The digest is NOT checked here: the caller holds the receipt bytes.
 */
export function relayedAnnouncements(
  skill: string,
  transcriptPath: string,
  target: EvidenceTarget,
): ReceiptAnnouncement[] | null {
  const scan = scanSkillCalls(skill, { transcript_path: transcriptPath } as HookPayload, target);
  if (scan.windows === null) return null;
  const firstCall = Math.min(...scan.windows.map((w) => w.startLine).filter((l) => l >= 0));
  return scan.announcements.filter((a) => a.line > firstCall);
}

/**
 * STE-650 — how long the command gates (gate-check, spec-review and, since
 * STE-655, the tdd commit gate) wait for a pending receipt run's
 * tool_result to reach the transcript. The tracker gate's
 * `GATED_LINE_WAIT_MS` is defined as this value, so the bound is one number.
 */
export const RECEIPT_RESULT_WAIT_MS = 2000;
const RECEIPT_RESULT_POLL_MS = 25;

/** STE-975 — what is left of the one wait this hook process may spend. */
let receiptWaitLeftMs = RECEIPT_RESULT_WAIT_MS;

/**
 * STE-975 — a Skill call made after an announced run, with no announcement of
 * its own that counts and this gate's receipt run pending inside its window.
 */
function unusedLaterCallPending(s: SkillCallScan, target?: EvidenceTarget): boolean {
  const counted = s.announcements.filter((a) => target?.placeAnnouncement?.(a).counts ?? true);
  return (s.windows ?? []).some((w) => {
    const inWindow = (line: number): boolean => line >= w.startLine && line < w.endLine;
    return (
      counted.some((a) => a.line < w.startLine) &&
      !counted.some((a) => inWindow(a.line)) &&
      s.incomplete.some((run) => inWindow(run.line) && pendingRunOf(target, run))
    );
  });
}

/**
 * STE-650 / STE-655 — a receipt miss a pending receipt run could explain: no
 * detected forgery, and a reason (if any) the missing result could change.
 * STE-975 — a run claimed by another checkout is one only while a later Skill
 * call is still waiting for its own receipt run.
 */
function lagCanExplain(m: EvidenceMiss, s: SkillCallScan, target?: EvidenceTarget): boolean {
  if (m.tampered === true) return false;
  if (m.reason === "not-vouched") return unusedLaterCallPending(s, target);
  return m.reason === undefined || LAG_EXPLAINABLE.has(m.reason);
}

/**
 * STE-655 — the ONE bounded wait for transcript lag, shared by every evidence
 * reader (`requireSkillToolUse`, `answerDoorOne`, `requireTddEvidence`).
 *
 * A receipt run whose tool_use is on disk but whose tool_result has not been
 * flushed yet is transcript LAG, not a missing receipt. Only in that state (a
 * miss a pending result could change AND this gate's own unresolved run,
 * `pendingRunOf`) re-read the transcript via `rescan` and `grade` again once
 * the result lands, bounded by wall-clock time: one hook process waits
 * RECEIPT_RESULT_WAIT_MS in all (STE-975: a later call gets only what is
 * left), and a re-scan started just before the deadline may finish just after,
 * so the worst case is that plus one re-scan and grade. The permit path and a
 * genuinely old receipt with its result on disk never wait.
 *
 * `lagging` is true when the wait ended with the miss standing, still
 * lag-explainable, and this gate's receipt run STILL unresolved: the grade was
 * computed without the one result that could change it, so the caller names
 * the lag (`emitReceiptLagRefusal`) rather than the graded miss.
 */
export function waitOutReceiptLag(
  first: SkillCallScan,
  rescan: () => SkillCallScan,
  grade: (s: SkillCallScan) => EvidenceMiss | null,
  target?: EvidenceTarget,
): { scan: SkillCallScan; miss: EvidenceMiss | null; lagging: boolean } {
  let scan = first;
  let miss = grade(scan);
  const runPending = (s: SkillCallScan): boolean => s.incomplete.some((run) => pendingRunOf(target, run));
  // STE-825 — a pending outcome call is waited for the same way; when it is
  // still missing, its own miss names it, never the receipt-lag sentence.
  const pending = (s: SkillCallScan): boolean => runPending(s) || s.outcomes.some((o) => o.unread === "pending");
  const started = Date.now();
  const deadline = started + receiptWaitLeftMs;
  while (miss !== null && lagCanExplain(miss, scan, target) && Date.now() < deadline && pending(scan)) {
    Bun.sleepSync(Math.max(1, Math.min(RECEIPT_RESULT_POLL_MS, deadline - Date.now())));
    // The fail-open leg is asked ONCE, before any other verdict: a re-read
    // that finds no transcript (or no Skill call) leaves the miss already
    // graded standing, never turns it into a pass (review FO-1).
    const next = rescan();
    if (!next.found || next.windows === null) break;
    scan = next;
    miss = grade(scan);
  }
  receiptWaitLeftMs = Math.max(0, receiptWaitLeftMs - (Date.now() - started));
  return {
    scan,
    miss,
    lagging: miss !== null && lagCanExplain(miss, scan, target) && miss.reason !== "outcome-pending" && runPending(scan),
  };
}

/**
 * STE-650 AC.10 / STE-655 — the lag refusal, one wording for every gate that
 * waits. The bounded wait ran out with a receipt run STILL unresolved: any
 * order claim the graded miss makes (e.g. `outside-window`) is unmeasured, so
 * name the lag and send the operator to retry unchanged.
 */
function emitReceiptLagRefusal(miss: EvidenceMiss, skill: string, hook: string, note = "", otherWays = ""): void {
  emitNFR10(
    "Refusing",
    `this action writes to ${miss.root ?? "a toolkit-managed checkout"}, and the ` +
      `transcript has not caught up: a run of the ${skill} receipt front door in ` +
      `this session still has no result on disk after waiting ${RECEIPT_RESULT_WAIT_MS} ms, ` +
      `so the receipt it announced cannot be read back yet — this is transcript ` +
      `lag, not evidence that the gate did not run.${note}`,
    `retry this action unchanged in a moment; if the result never comes, for ` +
      `example after an interruption, run /${skill} for this checkout again and ` +
      `let it finish first.${otherWays}`,
    skill,
    hook,
  );
}

/**
 * Same check as `findSkillToolUse`, but emits the byte-stable NFR-10
 * `Refusing:` block to stderr on miss. Use this in Refusing hooks
 * (gate-check, spec-review, tdd-orchestrator) where a miss must produce
 * the canonical refusal template. Use `findSkillToolUse` in advisory hooks
 * (brainstorm-reminder) that emit their own `Reminder:` block instead.
 *
 * TWO misses, two sentences. The plain miss — the skill was never called — keeps
 * its text byte-for-byte (STE-614 AC.1): operators, docs and suites quote it.
 * The STE-614 miss is a DIFFERENT fact and says so, because "not found in
 * current session" is false when the operator watched themself deny the call,
 * and a refusal that misdescribes what happened sends the remedy the wrong way.
 *
 * STE-650 — a receipt miss graded while a receipt run's tool_result is not on
 * disk yet is transcript LAG. This path serves the gate-check and spec-review
 * gates; since STE-655 the tdd commit gate waits through the same helper
 * (`waitOutReceiptLag`) on door one, in `answerDoorOne` or `requireTddEvidence`.
 * The gate re-reads for up to
 * RECEIPT_RESULT_WAIT_MS; if the result lands it grades again, and if it never
 * does (and the miss is one a pending result could explain, LAG_EXPLAINABLE)
 * the refusal says the transcript has not caught up and to retry unchanged,
 * never outside-window. A receipt with its result on disk never waits, and a
 * re-read that finds no transcript never turns the graded miss into a pass.
 */
export function requireSkillToolUse(
  skill: string,
  hook: string,
  payload: HookPayload,
  target?: EvidenceTarget,
  remedyNote?: string,
  /** STE-990 — a cause that comes before the missing evidence: it replaces the reason and opens the remedy. */
  firstCause?: { why: string; how: string },
): { found: boolean } {
  // STE-733 AC.5 — a caller-supplied route appended to every graded refusal's
  // remedy (never to the lag refusal, whose remedy is to retry unchanged).
  const withNote = (how: string): string =>
    (firstCause ? `${firstCause.how} ` : "") + (remedyNote ? `${how} ${remedyNote}` : how);
  const first = scanSkillCalls(skill, payload, target);
  if (first.found) {
    // STE-614 AC.5 — the repository-scoped leg, demanded IN ADDITION to the
    // transcript leg and never instead of it. The transcript says the gate ran
    // in this session; only the receipt says it ran against THIS checkout.
    // STE-650 AC.9 — graded through the shared bounded wait for transcript lag.
    const { scan, miss, lagging } = waitOutReceiptLag(
      first,
      () => scanSkillCalls(skill, payload, target),
      (s) => firstReceiptMiss(s.windows, target, s.announcements, s.misreads, s.incomplete, s.outcomes, s.nonPlain),
      target,
    );
    if (miss === null) {
      // PERMITTED, and still not necessarily silent. See `receiptNotes`: a
      // detected forgery alongside a genuine vouch is permitted correctly and
      // reported anyway. On STDOUT, because a PreToolUse exit 0 surfaces no
      // stderr — the exit code is untouched and the action goes ahead.
      for (const note of receiptReports(
        scan.windows,
        target,
        scan.announcements,
        scan.misreads,
        scan.incomplete,
        scan.outcomes,
      )) {
        emitNFR10("Reminder", note.why, note.how, skill, hook, "stdout");
      }
      return { found: true };
    }
    // STE-650 AC.10 — the wait ran out with this gate's receipt run STILL
    // unresolved: name the lag, never the unmeasured graded miss.
    if (lagging) {
      emitReceiptLagRefusal(miss, skill, hook);
      return { found: false };
    }
    emitNFR10("Refusing", firstCause?.why ?? miss.why, withNote(miss.how), skill, hook);
    return { found: false };
  }
  emitNFR10(
    "Refusing",
    firstCause !== undefined
      ? firstCause.why
      : first.denied
      ? `every ${skill} Skill tool_use in this session ended in an error or a ` +
          `denial, so none of them is evidence that the skill ran.`
      : `required ${skill} Skill tool_use not found in current session.`,
    withNote(
      first.denied
        ? `run /${skill} again and let it finish before retrying this action.`
        : `run /${skill} before retrying this action.`,
    ),
    skill,
    hook,
  );
  return { found: false };
}

// ---------------------------------------------------------------------------
// STE-598 — the second door: a recorded red-before proof.
// ---------------------------------------------------------------------------

/**
 * The canonical marker an operator types to record that the covered tests were
 * run against the PRE-CHANGE bytes and were red. Byte-stable on purpose: it is
 * a contract a human has to reproduce from the refusal text, so it must not
 * drift.
 */
export const RED_BEFORE_PROOF_MARKER = "dpt-red-before-proof:";

/**
 * Where a claim stops. A marker occurrence claims the path list it actually
 * names, not the rest of the JSONL line — a line carries far more than one
 * message, and the guard's own denial record carries its stderr TWICE, so an
 * unbounded slice from the first marker swallows the second copy's `Refusing:`
 * line and lets a refusal satisfy the door it just refused.
 *
 * A path list ends at the first of: an escaped newline (the message moved on to
 * another line of prose), or a double quote — escaped (`\"`, a quote inside the
 * message text) or bare (`"`, the close of the JSON string value carrying this
 * message). Failing both, at the end of the JSONL line.
 *
 * The BACKTICK is deliberately NOT a terminator (STE-598, second audit). It is
 * also what an operator writes AROUND a path, so
 * `<marker> ` + "`a.test.ts` `b.test.ts`" bounded at the first backtick claimed
 * an empty string and covered nothing: the honest operator was refused and the
 * remedy handed back the very form it had just rejected. Dropping it is safe
 * because within one copy of the refusal `emitNFR10` prints the paths BEFORE
 * the marker, so the escaped newline ending the `Remedy:` line still lands
 * between copy #1's marker and copy #2's paths — measured on the shipped bytes,
 * not assumed. The bare quote is the second, independent bound: it stops a claim
 * at the end of its own JSON string value even when no escaped newline follows
 * the marker, and it cannot truncate an honest proof because a path contains no
 * quote character.
 */
const CLAIM_TERMINATORS = ['\\"', '"', "\\n"];

/** The optional leading token by which a claim names the checkout it covers. */
const REPO_PREFIX = "repo=";

/** One bounded marker occurrence, split into the repository it names and its paths. */
interface ProofClaim {
  /** The `repo=` value, or `null` when the claim named no repository. */
  repo: string | null;
  /** The text that claims paths — the claim minus its `repo=` token. */
  paths: string;
}

/**
 * Split a bounded claim into `repo=<value>` and the path list after it.
 *
 * Leading whitespace and backticks are stepped over because an operator writes
 * the proof in prose and wraps things in code spans (the same reason a backtick
 * is not a claim terminator). A claim that does not open with `repo=` names no
 * repository, and keeps its WHOLE text as the path list — dropping nothing that
 * the pre-STE-614 reading would have counted.
 */
function splitRepo(claim: string): ProofClaim {
  const rest = claim.replace(/^[\s`]+/, "");
  if (!rest.startsWith(REPO_PREFIX)) {
    return { repo: null, paths: claim };
  }
  const after = rest.slice(REPO_PREFIX.length);
  const end = after.search(/[\s`]/);
  return end === -1
    ? { repo: after, paths: "" }
    : { repo: after.slice(0, end), paths: after.slice(end) };
}

/**
 * Every marker occurrence on `line`, each bounded to the text it claims and
 * split into the repository it names and the paths it covers.
 *
 * EVERY occurrence, not just the first and not just the last: two honest proofs
 * in one assistant message share a JSONL line, and each covers its own paths.
 */
function claimsOnLine(line: string, marker: string = RED_BEFORE_PROOF_MARKER): ProofClaim[] {
  const claims: ProofClaim[] = [];
  let from = 0;
  for (;;) {
    const at = line.indexOf(marker, from);
    if (at === -1) {
      return claims;
    }
    const start = at + marker.length;
    let end = line.length;
    for (const terminator of CLAIM_TERMINATORS) {
      const hit = line.indexOf(terminator, start);
      if (hit !== -1 && hit < end) {
        end = hit;
      }
    }
    claims.push(splitRepo(line.slice(start, end)));
    from = start;
  }
}

/** The realpath of `path`, or `null` when it cannot be resolved. */
function realOrNull(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

/**
 * Does this claim speak about the checkout the required paths are staged in?
 *
 * With NO scope the question does not arise and every claim speaks — the
 * pre-STE-614 session-wide reading, kept for callers that hold no repository.
 *
 * With a scope (STE-614 NF-2):
 *
 *   - `repo=<absolute path>` covers only the checkout whose REALPATH is the
 *     target's. A symlink to it is it; a sibling checkout is not.
 *   - A `repo=` that is not absolute names nothing resolvable — a relative
 *     `./b` depends on a directory the guard does not share, and an unexpanded
 *     `$X` is a variable the transcript never expanded — so it covers nothing
 *     rather than being guessed at.
 *   - An absolute `repo=` that resolves nowhere, or to a directory that is not
 *     this target, covers nothing for the same reason.
 *   - NO `repo=` at all is the pre-STE-614 form, and it means the session's own
 *     checkout: it covers only when the action writes there. A proof typed in
 *     an FE session says nothing about a commit aimed at BE.
 */
function claimInScope(claim: ProofClaim, scope?: ProofScope): boolean {
  if (scope === undefined) {
    return true;
  }
  if (claim.repo === null) {
    return scope.sessionRoot !== null && scope.sessionRoot === scope.targetRoot;
  }
  if (!claim.repo.startsWith("/")) {
    return false;
  }
  return realOrNull(claim.repo) === scope.targetRoot;
}

/**
 * Look for a red-before proof covering EVERY path in `requiredPaths`.
 *
 * A path is covered iff some transcript line carries the marker and names that
 * path AFTER it. Two invariants are deliberate:
 *
 *   - ATOMIC LINE (STE-285, re-applied). The marker and the path must share one
 *     JSONL line. A marker on one line and a path on another is two unrelated
 *     claims, not one proof.
 *   - POSITION. Only text after the marker counts, so a path merely mentioned
 *     earlier in the same message is not silently swept into the claim.
 *   - BOUNDED CLAIM. Only text up to the end of that occurrence's path list
 *     counts (see `claimsOnLine`), so a path mentioned LATER on the same line
 *     in other business is not swept in either — the guard's own denial record
 *     carries its stderr twice and would otherwise satisfy the door it refused.
 *
 *   - REPOSITORY (STE-614 NF-2, when `scope` is given). A claim covers paths
 *     only in the checkout it names with `repo=<absolute root>`, and a claim
 *     naming none covers only the session's own checkout. Without a scope this
 *     rule does not apply and the reading is session-wide, as it was before.
 *
 * Coverage is a UNION across marker lines, so a session that proved two files
 * red in two messages satisfies a commit staging both.
 *
 * An EMPTY `requiredPaths` returns `found: false`: a proof that covers nothing
 * proves nothing, and `[].every(...)` is `true` — the shape that has shipped as
 * a bug here before.
 *
 * Fail-open (`found: true`) when the transcript is missing or unreadable,
 * matching the existing door.
 */
export function findRedBeforeProof(
  payload: HookPayload,
  requiredPaths: string[],
  scope?: ProofScope,
): { found: boolean; uncovered: string[] } {
  const lines = readTranscriptLines(payload);
  if (lines === null) {
    return { found: true, uncovered: [] };
  }
  return proofCoverage(lines, requiredPaths, scope);
}

/** STE-942 — the path text of every `marker` claim in scope (`repo=` stripped); a missing transcript has none. */
export function claimTextsInScope(payload: HookPayload, marker: string, scope?: ProofScope): string[] {
  return claimTextsForMarkers(payload, [marker], scope).get(marker) ?? [];
}

/**
 * The in-scope claim texts of several markers from ONE transcript read, keyed by
 * marker. The commit hook grades every staged test path against every door, and
 * a rename can stage dozens of paths: reading the transcript once per path and
 * door made that cost grow with the commit. A missing transcript has none.
 */
export function claimTextsForMarkers(payload: HookPayload, markers: readonly string[], scope?: ProofScope): Map<string, string[]> {
  const out = new Map<string, string[]>(markers.map((m) => [m, []]));
  const lines = readTranscriptLines(payload);
  if (lines === null) return out;
  for (const line of lines) {
    for (const marker of markers) {
      for (const claim of claimsOnLine(line, marker)) {
        if (claimInScope(claim, scope)) out.get(marker)!.push(claim.paths);
      }
    }
  }
  return out;
}

/** STE-934 — which of `paths` a `marker` claim in scope covers; a missing transcript covers nothing. */
export function uncoveredByClaim(
  payload: HookPayload,
  paths: string[],
  marker: string,
  scope?: ProofScope,
): string[] {
  const lines = readTranscriptLines(payload);
  if (lines === null) return paths;
  const covered = new Set(paths.filter((p) => proofCoverage(lines, [p], scope, marker, true).found));
  return paths.filter((p) => !covered.has(p));
}

/**
 * The red-before coverage of already-read transcript `lines` — the pure half of
 * `findRedBeforeProof`, so a caller that must not read the transcript twice
 * (STE-655: `requireTddEvidence`'s door two) grades the one read it made.
 */
function proofCoverage(
  lines: string[],
  requiredPaths: string[],
  scope?: ProofScope,
  marker: string = RED_BEFORE_PROOF_MARKER,
  exact: boolean = false,
): { found: boolean; uncovered: string[] } {
  if (requiredPaths.length === 0) {
    return { found: false, uncovered: [] };
  }
  const covered = new Set<string>();
  for (const line of lines) {
    for (const claim of claimsOnLine(line, marker)) {
      if (!claimInScope(claim, scope)) {
        continue;
      }
      for (const path of requiredPaths) {
        if (scope?.excludePaths?.includes(path)) continue;
        // STE-934: a merge-red claim covers a path only as a whole token.
        const hit = exact ? claim.paths.split(/[\s`]+/).includes(path) : claim.paths.includes(path);
        if (hit) {
          covered.add(path);
        }
      }
    }
  }
  const uncovered = requiredPaths.filter((p) => !covered.has(p));
  return { found: uncovered.length === 0, uncovered };
}

/** Door one's grade: the repository-scoped miss one scan leaves standing. */
function receiptGrade(target?: EvidenceTarget): (sc: SkillCallScan) => EvidenceMiss | null {
  return (sc) => firstReceiptMiss(sc.windows, target, sc.announcements, sc.misreads, sc.incomplete, sc.outcomes, sc.nonPlain);
}

/**
 * STE-975 — the receipt misses that can mean "no run for this checkout". A
 * POSITIVE list: a new kind of miss keeps the lines shut until it is added.
 */
const NO_RUN_HERE: ReadonlySet<string> = new Set(["no-receipt", "wrong-subject", "not-vouched"]);

/** Whether a placed call points at a graded checkout, by its command or by what its result prints. */
function pointsHere(call: PlacedCall, target: EvidenceTarget): boolean {
  return call.where === "here" || target.printedHere?.(call.result) === true;
}

/**
 * With a Skill call: whether the miss speaks of a receipt or run of this
 * checkout, so it is not one that means "no run here". `not-vouched` speaks of
 * one: the store holds a receipt, whatever checkout the other runs were for.
 */
const missSpeaksOfRun = (miss: EvidenceMiss | null, s: SkillCallScan): boolean =>
  s.found &&
  miss !== null &&
  (miss.tampered === true || miss.reason === undefined || miss.reason === "not-vouched" || !NO_RUN_HERE.has(miss.reason));

/** Why the last placed call that points here did not count, as a sentence to add to a refusal; empty with none. */
function uncountedRunNote(s: SkillCallScan, target: EvidenceTarget, miss: EvidenceMiss | null): string {
  const here = s.placed.filter((c) => pointsHere(c, target));
  const verdict = (c: PlacedCall): string | null => (c.state === "answered" ? (target.outcomeVerdict?.(c.command) ?? null) : null);
  const printed = (c: PlacedCall): boolean => target.printedHere?.(c.result) === true;
  // A passing outcome explains nothing while another call is there to name.
  const call = here.filter((c) => verdict(c) !== "pass" || printed(c)).at(-1) ?? here.at(-1);
  if (call === undefined) {
    return missSpeaksOfRun(miss, s)
      ? " A /tdd run may have been for this checkout: its store holds a receipt of this session that no call the hook can see accounts for."
      : "";
  }
  const said = verdict(call);
  const unplaced = call.where === "here" ? (target.whyNotPlaced?.(call.command) ?? null) : null;
  const reason =
    call.state === "pending"
      ? "its receipt or outcome call has no result yet"
      : call.state === "errored"
        ? "its receipt or outcome call ended in an error"
        : said !== null && said !== "pass"
          ? `its outcome call says ${said}`
          : printed(call)
            ? call.where === "unseen"
              ? "a command printed its receipt, but no /tdd receipt call can be read in that command"
              : "its receipt does not vouch for this commit"
            : unplaced === "gone"
              ? "its target no longer exists"
            : unplaced === "unread" && call.result.includes("dpt-receipt:")
              ? "its target can't be read from the command"
            : said === "pass"
              ? "its outcome call says pass, but no receipt of the run counts"
              : "its result has no receipt line that can be read";
  return ` A /tdd run may have been for this checkout: ${reason}.`;
}

/**
 * STE-975 — whether a session with no run that counted leaves the claim lines
 * and the merge door open. The miss reason alone cannot say it: a receipt deleted or overwritten after its
 * announcement also reads as a missing one, and so does a run that is pending,
 * failed or printed no single receipt line. So no announcement may name this
 * checkout, and every run without one must have been for another checkout.
 *
 * A target with `placeCalls` needs no Skill call to be answered: no receipt or
 * outcome call may point here by its command, and no Bash result may print a
 * receipt of this checkout. With a Skill call the miss must also mean "no run
 * here", which catches a receipt in the store that no result shows.
 */
function noRunHere(miss: EvidenceMiss | null, s: SkillCallScan, target: EvidenceTarget): boolean {
  if (target.placeCalls !== undefined) {
    return !missSpeaksOfRun(miss, s) && !s.placed.some((call) => pointsHere(call, target));
  }
  // Without `placeCalls`: open with no Skill call, else read the miss.
  if (!s.found) return true;
  if (miss === null) return false;
  const place = target.placeAnnouncement;
  if (place === undefined || miss.tampered === true) return false;
  if (miss.reason === undefined || !NO_RUN_HERE.has(miss.reason)) return false;
  return (
    !s.announcements.some((a) => place(a).here) &&
    s.unannounced.every((run) => target.placeRun?.(run.command, run.cwd) === "elsewhere")
  );
}

/** Door one, answered: see `answerDoorOne`. */
export interface DoorOneAnswer {
  /** A standing Skill call that the receipts of every graded checkout vouch for. */
  ran: boolean;
  /** No run for this checkout: the claim lines and the merge door may decide. */
  linesOpen: boolean;
  /** The arguments of every Skill call for the skill. */
  args: string[];
  first: SkillCallScan;
  waited: ReturnType<typeof waitOutReceiptLag> | null;
}

/**
 * STE-975 — whether `skill` counts as run for the target's checkouts, after the
 * wait for a late receipt. A caller that needs this before `requireTddEvidence`
 * hands the answer back to it, so both decide alike and the wait happens once.
 * A red-before proof covering all of `requiredPaths` permits whatever the
 * receipt says, so then there is no wait (STE-655). Silent.
 */
export function answerDoorOne(
  skill: string,
  payload: HookPayload,
  target: EvidenceTarget,
  requiredPaths: string[],
): DoorOneAnswer {
  const first = scanSkillCalls(skill, payload, target);
  const grade = receiptGrade(target);
  const proven = (): boolean => {
    const lines = readTranscriptLines(payload);
    return lines !== null && proofCoverage(lines, requiredPaths, target.proof).found;
  };
  const waited = first.found && (grade(first) === null || !proven())
    ? waitOutReceiptLag(first, () => scanSkillCalls(skill, payload, target), grade, target)
    : null;
  const miss = waited === null ? grade(first) : waited.miss;
  const ran = waited !== null && waited.miss === null;
  return {
    ran,
    linesOpen: !ran && noRunHere(miss, waited?.scan ?? first, target),
    args: (waited?.scan ?? first).args ?? [],
    first,
    waited,
  };
}

/**
 * The /tdd requirement, satisfied by EITHER door (AC-STE-598.1):
 *
 *   1. a `dev-process-toolkit:tdd` Skill tool_use in this session, which a
 *      receipt must vouch for when the target asks for one, or
 *   2. a red-before proof covering every path that raised the requirement.
 *
 * With neither present the commit is refused exactly as before, and the
 * refusal NAMES BOTH doors (AC-STE-598.4) so the second one is learned rather
 * than rediscovered. Silent on success: a satisfied requirement must not print
 * a refusal it then ignores.
 */
export function requireTddEvidence(
  skill: string,
  hook: string,
  payload: HookPayload,
  requiredPaths: string[],
  target?: EvidenceTarget,
  remedyNote?: string,
  answered?: DoorOneAnswer,
): { found: boolean } {
  // Door one first, and via the NON-emitting check: `requireSkillToolUse`
  // would write its own refusal before door two had been asked.
  const doorOne = answered?.first ?? scanSkillCalls(skill, payload, target);
  // STE-614 AC.5 — door one is session-wide, so a /tdd run in the session's own
  // checkout says nothing about a commit aimed at a second one; the receipt leg
  // is what places it. Door two is NOT graded against it: a red-before proof
  // names the repository it covers (NF-2), so it carries its own scope.
  const grade = receiptGrade(target);
  const permitDoorOne = (sc: SkillCallScan): { found: boolean } => {
    // Same permit-path report as `requireSkillToolUse`, for the same reason:
    // the finding belongs to the receipt, not to the door it came through.
    for (const note of receiptReports(sc.windows, target, sc.announcements, sc.misreads, sc.incomplete, sc.outcomes)) {
      emitNFR10("Reminder", note.why, note.how, skill, hook, "stdout");
    }
    return { found: true };
  };
  // A clean door one permits at once, without waiting.
  if (doorOne.found && grade(doorOne) === null) return permitDoorOne(doorOne);
  // Door two, read ONCE (STE-655 review). Door one got here only by reading a
  // READABLE transcript (an unreadable one fails open inside `scanSkillCalls`
  // and never reaches this line), so a read here that finds none is not a
  // proof: it can never turn the miss door one graded into a pass (FO-1), and
  // a single read leaves no window between a check and a re-check. A covering
  // proof permits BEFORE any lag wait (AC-STE-655.5).
  const lines = readTranscriptLines(payload);
  if (lines !== null && proofCoverage(lines, requiredPaths, target?.proof).found) {
    return { found: true };
  }
  // STE-655 — only now does door one wait out transcript lag, through the
  // shared helper; a receipt with its result on disk never waits. STE-975 — a
  // caller's `answered` wait is taken as it is, never run a second time.
  const waited = answered?.waited ?? (doorOne.found
    ? waitOutReceiptLag(doorOne, () => scanSkillCalls(skill, payload, target), grade, target)
    : null);
  const repoMiss = waited?.miss ?? null;
  if (waited !== null && repoMiss === null) return permitDoorOne(waited.scan);
  // With the lines shut by a run that did not count, both refusals say why.
  const note =
    answered?.linesOpen === false && target?.placeCalls !== undefined
      ? uncountedRunNote(waited?.scan ?? doorOne, target, repoMiss)
      : "";
  // STE-614 NF-2 — the remedy hands back the EXACT form the door now accepts,
  // repository and all. The `<paths>` placeholder stays literal: it is the one
  // part the operator has to replace, and it is also what keeps the guard's own
  // refusal record from satisfying the door it just refused — this claim names
  // the right repository and covers no path at all (the STE-598 bound,
  // re-pinned against the new text).
  const proofForm =
    target?.proof === undefined
      ? `${RED_BEFORE_PROOF_MARKER} <paths>`
      : `${RED_BEFORE_PROOF_MARKER} repo=${target.proof.targetRoot} <paths>`;
  const lineRoute =
    `record the red result in this session as a line reading \`${proofForm}\` ` +
    `naming every staged test path it covers.${remedyNote ? ` ${remedyNote}` : ""}`;
  // Both ways on, once a run that did not count shut the lines: the receipt call
  // needs the root itself, because a variable or a relative path places nothing.
  const root = target?.proof?.targetRoot ?? target?.roots[0];
  const rootNote = note === "" || root === undefined ? "" : ` In its receipt call, write the checkout root out: ${root}.`;
  const redBefore = ` Or, for an audit-driven fix with no FR, run the staged tests against the pre-change bytes and ${lineRoute}`;
  if (repoMiss !== null && waited?.lagging === true) {
    // STE-655 — the same lag refusal `requireSkillToolUse` gives.
    emitReceiptLagRefusal(repoMiss, skill, hook, note, note === "" ? "" : `${rootNote}${redBefore}`);
    return { found: false };
  }
  if (repoMiss !== null) {
    // STE-975 — with no run for this checkout the line doors are open, so the
    // one refusal names them beside the receipt remedy.
    // A run that did not count leaves the red-before line as a way on, beside /tdd.
    const runHere = note === "" || repoMiss.how.includes(`/${skill}`) ? "" : ` Or run /${skill} here.`;
    emitNFR10(
      "Refusing",
      `${repoMiss.why}${note}`,
      answered?.linesOpen === false && note === ""
        ? repoMiss.how
        : `${repoMiss.how}${runHere}${rootNote}${redBefore}`,
      skill,
      hook,
    );
    return { found: false };
  }
  // The operator is told to name "every staged test path it covers" — so name
  // them here. `requiredPaths` is the set that raised the requirement, already
  // computed by the caller; withholding it makes the operator re-derive it.
  const one = requiredPaths.length === 1;
  const subject = requiredPaths.length === 0
    ? "the staged test paths"
    : `the staged test ${one ? "path" : "paths"} ${requiredPaths.join(", ")}`;
  const them = one ? "it" : "them";
  // STE-614 NF-3 — when door one was CALLED and every call ended in an error or
  // a denial, say that instead of "was found": the operator saw the call happen
  // and a refusal claiming it never did points the remedy at the wrong thing.
  const doorOneState = doorOne.denied
    ? `every ${skill} Skill tool_use in this session ended in an error or a ` +
      `denial, and no red-before proof covering ${them} was found`
    : `neither a ${skill} Skill tool_use nor a red-before proof covering ` +
      `${them} was found in this session`;
  emitNFR10(
    "Refusing",
    `no TDD evidence for ${subject}: ${doorOneState}.${note}`,
    `run /${skill}${note === "" ? "" : ` here, with the checkout root written out in its receipt call (${root})`}; or, for an audit-driven fix with no FR, run those ` +
      `tests against the pre-change bytes and ${lineRoute}` +
      chainedCallNote(payload.tool_input?.command),
    skill,
    hook,
  );
  return { found: false };
}
