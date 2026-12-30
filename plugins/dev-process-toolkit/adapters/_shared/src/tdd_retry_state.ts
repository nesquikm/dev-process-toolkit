// tdd_retry_state — STE-225 AC.5. Bounded retry state machine for the
// TDD orchestrator. Five retried failure modes, plus the audit's spec-gap
// (STE-296, its own round budget) and not-load-bearing (below):
//
//   (A) false-RED — test-writer's tests pass when run (must show RED)
//   (B) implementer can't reach GREEN
//   (C) refactorer breaks GREEN
//   (D) format violation — no `tdd-result` block, wrong role, or missing
//       required field
//   (E) maxTurns exhaustion — once the fork can't be continued (below), a
//       failed attempt under whichever semantic mode (A/B/C) applies to the
//       calling role
//
// Budget:
//   A/B/C/E (semantic): max 2 attempts per role per AC. After the second
//                       failure the orchestrator halts and escalates.
//   D (format)        : single targeted retry. After the second format
//                       failure the orchestrator halts.
//
// The two budgets are independent so a format violation does not consume
// the semantic-failure budget (the retry is a cheaper class of fix —
// "re-emit your last message with a valid tdd-result block").
//
// A fork that stops at its turn limit is continued first (STE-986): at most 2
// times per key in the whole run, spending neither budget above. After that, or
// when the fork can't be reached, the stop is a mode E failure.
//
// not-load-bearing (a failed defect check) halts on its first attempt and
// spends neither budget: the implementer reached GREEN, planted two different
// bugs in the end state its AC's test reads, each proven to change the file,
// and the test stayed GREEN under both. The test is the defect, the
// implementer may not edit tests, so a retry cannot change it.
//
// provided-tests-pass (STE-880) halts on its first occurrence and spends
// neither budget: on a `--tests-provided` run every named test already
// passes at Stage RED, and re-running tests nobody may edit cannot make them
// fail.
//
// Keying:
//   test-writer / refactorer / spec-reviewer ⇒ key = role (one per FR run)
//   implementer               ⇒ key = role + ac    (run per AC)

import type { TddRole } from "./tdd_result";

export type FailureMode =
  | "A"
  | "B"
  | "C"
  | "D"
  | "E"
  | "spec-gap"
  | "not-load-bearing"
  | "provided-tests-pass";

export interface RetryKey {
  role: TddRole;
  /** Required for `implementer`; ignored for every other role. */
  ac?: string;
}

export interface RetryDecision {
  decision: "retry" | "halt";
  /** Set when decision === 'retry'. */
  retryKind?: "semantic" | "format";
  /** 1-based attempt number after recording this event. */
  attemptNumber: number;
  /** Human-readable explanation; surfaces failure mode + role + ac. */
  reason: string;
}

export interface RetryBudget {
  semantic: Map<string, number>;
  format: Map<string, number>;
  /** Continuations of a fork stopped at its turn limit — STE-986. */
  continuation: Map<string, number>;
  /** Independent audit-round counter — STE-296 AC.6, cap = 1. */
  auditRound: number;
}

const SEMANTIC_CAP = 2;
const FORMAT_CAP = 2;
const AUDIT_ROUND_CAP = 1;
const CONTINUATION_CAP = 2;

/**
 * The one message that continues a fork stopped at its turn limit, the same
 * for every role. Nothing is added to it: no test output, file name or analysis.
 */
export const CONTINUATION_MESSAGE =
  "You stopped at your turn limit. Go on with the same task under the same rules, and end with the one result block your instructions name.";

export function newRetryBudget(): RetryBudget {
  return { semantic: new Map(), format: new Map(), continuation: new Map(), auditRound: 0 };
}

export type TurnLimitDecision =
  | RetryDecision
  | { decision: "continue"; attemptNumber: number; reason: string };

/**
 * Record a fork that stopped at its turn limit with no result block — STE-986.
 * `reachable` is false when the fork can't be sent a message.
 */
export function recordTurnLimit(
  budget: RetryBudget,
  key: RetryKey,
  { reachable }: { reachable: boolean },
): TurnLimitDecision {
  const k = keyToString(key);
  const used = budget.continuation.get(k) ?? 0;
  if (!reachable || used >= CONTINUATION_CAP) return recordTddFailure(budget, key, "E");
  const attemptNumber = used + 1;
  budget.continuation.set(k, attemptNumber);
  return {
    decision: "continue",
    attemptNumber,
    reason: `turn limit on ${k} — continuation ${attemptNumber}/${CONTINUATION_CAP}`,
  };
}

/**
 * Record an audit-round failure — STE-296 AC.6 stub. The audit-round
 * budget is independent from per-AC semantic / format budgets. Cap = 1
 * (one retry after the first audit; halt on the second). Full
 * implementation lands under AC.6's fork.
 */
export function recordAuditRoundFailure(budget: RetryBudget): RetryDecision {
  budget.auditRound += 1;
  const attemptNumber = budget.auditRound;
  const decision: "retry" | "halt" =
    attemptNumber > AUDIT_ROUND_CAP ? "halt" : "retry";
  return {
    decision,
    retryKind: decision === "retry" ? "semantic" : undefined,
    attemptNumber,
    reason:
      decision === "retry"
        ? `audit-round attempt ${attemptNumber} — retrying RED→GREEN sub-loop for missing ACs`
        : `audit-round attempt ${attemptNumber} exceeds cap ${AUDIT_ROUND_CAP} — halting`,
  };
}

function keyToString(key: RetryKey): string {
  if (key.role === "implementer") return `implementer:${key.ac ?? ""}`;
  return key.role;
}

function isFormatMode(mode: FailureMode): boolean {
  return mode === "D";
}

export function recordTddFailure(
  budget: RetryBudget,
  key: RetryKey,
  mode: FailureMode,
): RetryDecision {
  const acFragment = key.role === "implementer" && key.ac ? ` for ${key.ac}` : "";
  if (mode === "not-load-bearing") {
    return {
      decision: "halt",
      attemptNumber: 1,
      reason: `mode ${mode} on ${key.role}${acFragment} — the test stayed GREEN with the behavior broken; a retry cannot fix a test, halt`,
    };
  }
  if (mode === "provided-tests-pass") {
    return {
      decision: "halt",
      attemptNumber: 1,
      reason: `mode ${mode} — every provided test passes at Stage RED; re-running them cannot make one fail, halt`,
    };
  }
  const k = keyToString(key);
  const isFormat = isFormatMode(mode);
  const map = isFormat ? budget.format : budget.semantic;
  const cap = isFormat ? FORMAT_CAP : SEMANTIC_CAP;
  const prior = map.get(k) ?? 0;
  const attemptNumber = prior + 1;
  map.set(k, attemptNumber);
  const decision: "retry" | "halt" = attemptNumber >= cap ? "halt" : "retry";
  const reason = decision === "retry"
    ? `mode ${mode} on ${key.role}${acFragment} — attempt ${attemptNumber}/${cap}, retry queued`
    : `mode ${mode} on ${key.role}${acFragment} — attempt ${attemptNumber}/${cap}, halt`;
  if (decision === "retry") {
    return {
      decision,
      retryKind: isFormat ? "format" : "semantic",
      attemptNumber,
      reason,
    };
  }
  return { decision, attemptNumber, reason };
}
