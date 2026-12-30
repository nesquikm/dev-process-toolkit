import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { formatHaltReport, type HaltReport } from "../adapters/_shared/src/tdd_halt_report";
import * as state from "../adapters/_shared/src/tdd_retry_state";
import {
  newRetryBudget,
  recordAuditRoundFailure,
  recordTddFailure,
  type RetryBudget,
  type RetryKey,
} from "../adapters/_shared/src/tdd_retry_state";

// STE-986 — a fork that stops at its turn limit is continued, at most twice per
// key, before a failure is counted; a halted test writer's report names the
// files it left.

// Read off the namespace, so a missing export fails only the tests that use it.
const turnLimit = (budget: RetryBudget, key: RetryKey, reachable = true) =>
  (state as any).recordTurnLimit(budget, key, { reachable }) as {
    decision: string;
    retryKind?: string;
    attemptNumber: number;
    reason: string;
  };

const WRITER: RetryKey = { role: "test-writer" };
const KEYS: RetryKey[] = [
  WRITER,
  { role: "implementer", ac: "AC.1" },
  { role: "refactorer" },
  { role: "spec-reviewer" },
];

const FIRST_ATTEMPT = { decision: "retry", retryKind: "semantic", attemptNumber: 1 };

describe("AC-STE-986.1 — two continuations per key, before any failure", () => {
  for (const key of KEYS) {
    test(`${key.role}: two stops are continued`, () => {
      const budget = newRetryBudget();
      expect([turnLimit(budget, key).decision, turnLimit(budget, key).decision]).toEqual([
        "continue",
        "continue",
      ]);
    });
  }

  test("MUTATION third continuation: the third stop is a mode E failure, not a continuation", () => {
    const budget = newRetryBudget();
    turnLimit(budget, WRITER);
    turnLimit(budget, WRITER);
    expect(turnLimit(budget, WRITER)).toMatchObject(FIRST_ATTEMPT);
  });

  test("MUTATION count reset by a new fork: after a new fork the next stop is not continued", () => {
    const budget = newRetryBudget();
    turnLimit(budget, WRITER);
    turnLimit(budget, WRITER);
    expect(turnLimit(budget, WRITER).decision).toBe("retry"); // a new fork
    expect(turnLimit(budget, WRITER).decision).toBe("halt");
  });

  test("a new fork after a reported failure or a format retry keeps the count", () => {
    const budget = newRetryBudget();
    turnLimit(budget, WRITER);
    recordTddFailure(budget, WRITER, "D");
    turnLimit(budget, WRITER);
    recordTddFailure(budget, WRITER, "A");
    expect(turnLimit(budget, WRITER).decision).toBe("halt");
  });

  test("the audit's retry round keeps the count", () => {
    const budget = newRetryBudget();
    turnLimit(budget, WRITER);
    turnLimit(budget, WRITER);
    recordAuditRoundFailure(budget);
    expect(turnLimit(budget, WRITER)).toMatchObject(FIRST_ATTEMPT);
  });

  test("the count is per criterion for the implementer", () => {
    const budget = newRetryBudget();
    turnLimit(budget, { role: "implementer", ac: "AC.1" });
    turnLimit(budget, { role: "implementer", ac: "AC.1" });
    expect(turnLimit(budget, { role: "implementer", ac: "AC.2" }).decision).toBe("continue");
  });

  for (const mode of ["B", "D"] as const) {
    test(`MUTATION continuation uses an attempt: mode ${mode} after two continuations is attempt 1`, () => {
      const budget = newRetryBudget();
      const key: RetryKey = { role: "implementer", ac: "AC.1" };
      expect(turnLimit(budget, key).decision).toBe("continue");
      expect(turnLimit(budget, key).decision).toBe("continue");
      expect(recordTddFailure(budget, key, mode)).toMatchObject({
        decision: "retry",
        attemptNumber: 1,
      });
    });
  }

  test("an attempt already used carries into the audit's retry round", () => {
    const budget = newRetryBudget();
    recordTddFailure(budget, WRITER, "A");
    recordAuditRoundFailure(budget);
    expect(turnLimit(budget, WRITER, false).decision).toBe("halt");
  });
});

describe("AC-STE-986.2 — the continuation message", () => {
  test("is the one fixed text", () => {
    expect((state as any).CONTINUATION_MESSAGE).toBe(
      "You stopped at your turn limit. Go on with the same task under the same rules, " +
        "and end with the one result block your instructions name.",
    );
  });
});

describe("AC-STE-986.4 — a stop that can't be continued is mode E", () => {
  test("an unreachable fork uses one semantic attempt", () => {
    const budget = newRetryBudget();
    const decision = turnLimit(budget, WRITER, false);
    expect(decision).toMatchObject(FIRST_ATTEMPT);
    expect(decision.reason).toContain("mode E");
    expect(recordTddFailure(budget, WRITER, "A").decision).toBe("halt");
  });

  for (const mode of ["A", "B", "C"] as const) {
    test(`halts at once when mode ${mode} already used the first attempt`, () => {
      const budget = newRetryBudget();
      recordTddFailure(budget, WRITER, mode);
      expect(turnLimit(budget, WRITER, false)).toMatchObject({ decision: "halt", attemptNumber: 2 });
    });
  }
});

describe("AC-STE-986.5 — the whole path", () => {
  test("MUTATION used-up continuation uses none: stop, two continuations, stop, new fork, stop, halt", () => {
    const budget = newRetryBudget();
    const path = [1, 2, 3, 4].map(() => turnLimit(budget, WRITER));
    expect(path.map((d) => d.decision)).toEqual(["continue", "continue", "retry", "halt"]);
    expect(path[3]!.attemptNumber).toBe(2);
  });
});

describe("AC-STE-986.8 — the audit fork's own key", () => {
  test("its stops leave the audit-round budget untouched", () => {
    const budget = newRetryBudget();
    const key: RetryKey = { role: "spec-reviewer" };
    const path = [1, 2, 3, 4].map(() => turnLimit(budget, key).decision);
    expect(path).toEqual(["continue", "continue", "retry", "halt"]);
    expect(recordAuditRoundFailure(budget)).toMatchObject({ decision: "retry", attemptNumber: 1 });
  });

  test("the audit-round retry uses no continuation and no attempt", () => {
    const budget = newRetryBudget();
    const key: RetryKey = { role: "spec-reviewer" };
    recordAuditRoundFailure(budget);
    const path = [1, 2, 3].map(() => turnLimit(budget, key));
    expect(path.map((d) => d.decision)).toEqual(["continue", "continue", "retry"]);
    expect(path[2]!.attemptNumber).toBe(1);
  });
});

const HALT: HaltReport = {
  mode: "E",
  role: "test-writer",
  fr: "STE-1",
  retryCount: 2,
  rawOutput: "partial text",
};
const FILES = ["tests/a.test.ts", "tests/b c.test.ts", "tests/it's.test.ts"];
const QUOTED = "--tests-provided tests/a.test.ts 'tests/b c.test.ts' 'tests/it'\\''s.test.ts'";
const withFiles = (extra: Partial<HaltReport> = {}) =>
  formatHaltReport({ ...HALT, leftFiles: FILES, ...extra } as HaltReport);

describe("AC-STE-986.10 — the report lists the files the test writer left", () => {
  for (const file of FILES) {
    test(`lists ${file}`, () => {
      expect(withFiles()).toMatch(new RegExp(`^\\s*(- )?${file.replace(/\./g, "\\.")}$`, "m"));
    });
  }

  test("says it knows them by comparing git status", () => {
    expect(withFiles()).toMatch(/git status/);
    expect(withFiles()).toMatch(/new or changed since/i);
  });

  test("says files already changed before are not listed", () => {
    expect(withFiles()).toMatch(/already (changed|modified)[^.]*not listed/i);
  });
});

describe("AC-STE-986.11 — the --tests-provided command and its check", () => {
  for (const entry of ["tdd", "implement"] as const) {
    test(`gives the command for /${entry}, each path one shell word`, () => {
      expect(withFiles({ entry })).toContain(`/dev-process-toolkit:${entry} STE-1 ${QUOTED}`);
    });
  }

  test("MUTATION command without the check: every criterion, the writer's files, tests only — all before the command", () => {
    const out = withFiles();
    const at = out.indexOf("--tests-provided");
    expect(at).toBeGreaterThan(-1);
    const before = out.slice(0, at);
    expect(before).toMatch(/check[^.]*every (criterion|AC) has a test/i);
    expect(before).toMatch(/files are the (test )?writer's/i);
    expect(before).toMatch(/leave (every|any) file that (isn't|is not) a test out/i);
  });

  test("names the plain re-run for a missing test", () => {
    const out = withFiles();
    expect(out).toMatch(/\/dev-process-toolkit:tdd STE-1(?! --)/);
    expect(out).toMatch(/test is missing/i);
  });

  for (const [name, extra] of [
    ["an implementer halt", { role: "implementer", ac: "AC.1" }],
    ["a test-writer halt in the audit retry round", { auditRound: true }],
  ] as const) {
    test(`${name} gets neither the list nor the command`, () => {
      expect(withFiles(extra)).not.toContain("tests/a.test.ts");
      expect(withFiles(extra)).not.toContain("Files that are new or changed");
      expect(withFiles(extra)).not.toContain("--tests-provided");
    });
  }
});

describe("AC-STE-986.12 — without a list every report is today's", () => {
  const roles = ["test-writer", "implementer", "refactorer", "spec-reviewer"] as const;
  const modes = [
    "A", "B", "C", "D", "E", "spec-gap", "not-load-bearing", "provided-tests-pass",
  ] as const;
  const shapes: HaltReport[] = roles.flatMap((role) =>
    modes.flatMap((mode) =>
      [false, true].flatMap((auditRound) =>
        [{}, { entry: "implement" as const }, { lastBlock: "block" }, { testsProvided: ["a b.ts", "c.ts"] }].map(
          (extra) => ({
            mode,
            role,
            auditRound,
            fr: "STE-1",
            ac: "AC.1",
            retryCount: 2,
            rawOutput: "raw",
            missingAcs: ["AC.1"],
            ...extra,
          }),
        ),
      ),
    ),
  );
  const digest = (reports: HaltReport[]) =>
    createHash("sha256").update(reports.map(formatHaltReport).join("\u0000")).digest("hex");

  test("with no leftFiles, byte-identical over every role and mode", () => {
    expect(digest(shapes)).toBe("bf31df78dc421d474a5ffc966589b624eb9b2012056112deec83c58765cfc5e4");
  });

  test("with an empty leftFiles, byte-identical too", () => {
    expect(digest(shapes.map((s) => ({ ...s, leftFiles: [] }) as HaltReport))).toBe("bf31df78dc421d474a5ffc966589b624eb9b2012056112deec83c58765cfc5e4");
  });
});
