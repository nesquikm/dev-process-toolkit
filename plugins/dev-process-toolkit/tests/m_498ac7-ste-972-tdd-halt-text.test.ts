import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { formatHaltReport, type HaltReport } from "../adapters/_shared/src/tdd_halt_report";
import { newRetryBudget, recordTddFailure } from "../adapters/_shared/src/tdd_retry_state";

// STE-972 — the halts on tests that already pass say what happened, that a
// re-run halts again, and that /tdd has no path for an FR the code already
// satisfies. Statements are pinned one by one, in order.

const provided: HaltReport = {
  mode: "provided-tests-pass",
  role: "test-writer",
  fr: "STE-900",
  retryCount: 0,
  testsProvided: ["tests/a.test.ts"],
  rawOutput: "all passed",
};

const modeA: HaltReport = {
  mode: "A",
  role: "test-writer",
  fr: "STE-900",
  retryCount: 2,
  rawOutput: "all passed",
};

function remedy(report: HaltReport): string {
  const out = formatHaltReport(report);
  const start = out.indexOf("Remedy:");
  const end = out.indexOf("\nContext:", start);
  expect(start).toBeGreaterThanOrEqual(0);
  return out.slice(start, end);
}

/** Index of the first match, failing loudly when absent. */
function at(text: string, re: RegExp): number {
  const m = re.exec(text);
  expect(m, `statement missing: ${re}`).not.toBeNull();
  return m!.index;
}

// Review round 2 (hand-written): both remedies are pinned whole, in order,
// sentence by sentence, so a swapped, dropped or reworded sentence turns a row
// red; each route condition has its own row.
const ROUTE_1 =
  "Only when something the FR should do is really missing: add a criterion for it, then run /dev-process-toolkit:tdd STE-900 without `--tests-provided`.";
const ROUTE_2 =
  "When nothing is missing: in a new session, use the mutation door (`dpt-mutation-proof:`) in the plugin's docs/hooks-reference.md; it commits the tests and proves they notice a break, not that /tdd built the FR.";
const AUDIT_CLAUSE =
  "If every test was already GREEN after REFACTOR (the audit retry round), write the missing test by hand and resume with /dev-process-toolkit:tdd STE-900 --resume-at audit.";
const BUG_FR =
  "On a bug FR whose fix is already in the working tree, take the fix out and re-run, so Stage RED runs on the code before the fix.";

const PROVIDED_SENTENCES = [
  "Remedy: these tests passed before anything was built.",
  "A re-run with the same files halts again.",
  "/tdd has no path for an FR the code already satisfies (issue #156 of the toolkit).",
  "Check that tests/a.test.ts are the tests for STE-900.",
  ROUTE_1,
  ROUTE_2,
];
const MODE_A_SENTENCES = [
  `Remedy: ${AUDIT_CLAUSE}`,
  "If the code already does what the FR asks, a re-run halts again: /tdd has no path for that (issue #156 of the toolkit).",
  ROUTE_1,
  ROUTE_2,
  "Tests that check nothing pass too, though the code may be missing.",
  BUG_FR,
];

describe("AC-STE-972.1 — provided-tests-pass remedy", () => {
  const r = remedy(provided);

  test("is exactly the six sentences, in order", () => {
    expect(r).toBe(PROVIDED_SENTENCES.join(" "));
  });

  test("states, in order: passed before anything built, re-run halts again, no path for a satisfied FR", () => {
    const a = at(r, /passed before anything was built/);
    const b = at(r, /re-run with the same files halts again/);
    const c = at(r, /\/tdd has no path for an FR the code already satisfies \(issue #156 of the toolkit\)/);
    expect(a).toBeLessThan(b);
    expect(b).toBeLessThan(c);
  });

  test("then one sentence asking to check these are the FR's tests, without a promise", () => {
    const c = at(r, /\(issue #156 of the toolkit\)/);
    const d = at(r, /Check that tests\/a\.test\.ts are the tests for STE-900\./);
    expect(d).toBeGreaterThan(c);
    expect(r).not.toMatch(/that (will|should) (carry|fix|make)/i);
  });

  test("then the two routes, each under its own condition, the mutation door named as the docs name it", () => {
    const d = at(r, /Check that tests\/a\.test\.ts/);
    expect(r.indexOf(ROUTE_1)).toBeGreaterThan(d);
    expect(r.indexOf(ROUTE_2)).toBeGreaterThan(r.indexOf(ROUTE_1));
  });

  test("route 1 keeps its condition", () => {
    expect(r).toContain("Only when something the FR should do is really missing: add a criterion");
  });

  test("route 2 keeps its condition", () => {
    expect(r).toContain("When nothing is missing: in a new session, use the mutation door");
  });

  test("'other files' is not a route", () => {
    expect(r).not.toMatch(/re-run with the right files/);
    expect(r).not.toContain("--tests-provided <path...>");
  });
});

describe("AC-STE-972.2 — mode-A false-RED remedy of the test writer", () => {
  const r = remedy(modeA);

  test("is exactly the six sentences, in order: audit clause, condition, two routes, weak tests, bug FR", () => {
    expect(r).toBe(MODE_A_SENTENCES.join(" "));
  });

  test("every sentence carries its own condition; none says the tests passed before anything was built", () => {
    expect(r).not.toContain("passed before anything was built");
    expect(r).toContain("If the code already does what the FR asks, a re-run halts again");
    expect(r).not.toMatch(/\. A re-run halts again\./);
  });

  test("the statements come in order: audit clause, then the condition with no path, then the routes", () => {
    const a = r.indexOf(AUDIT_CLAUSE);
    const b = at(r, /If the code already does what the FR asks, a re-run halts again: \/tdd has no path for that/);
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThan(b);
    expect(b).toBeLessThan(r.indexOf(ROUTE_1));
    expect(r.indexOf(ROUTE_1)).toBeLessThan(r.indexOf(ROUTE_2));
  });

  test("route 1 keeps its condition", () => {
    expect(r).toContain("Only when something the FR should do is really missing: add a criterion");
  });

  test("route 2 keeps its condition", () => {
    expect(r).toContain("When nothing is missing: in a new session, use the mutation door");
  });

  test("names the case of tests that check nothing, with no route of its own", () => {
    const w = r.indexOf("Tests that check nothing pass too, though the code may be missing.");
    expect(w).toBeGreaterThan(r.indexOf(ROUTE_2));
    expect(w).toBeLessThan(r.indexOf(BUG_FR));
  });

  test("has no check-the-tests sentence (the test writer wrote them)", () => {
    expect(r).not.toMatch(/Check that .* are the tests for/);
  });

  test("keeps the bug-FR sentence, last", () => {
    expect(r.trimEnd().endsWith(BUG_FR)).toBe(true);
  });

  test("audit-round halt keeps its sentence unchanged", () => {
    const out = remedy({ ...modeA, auditRound: true });
    expect(out).toContain(
      "The halt came in the audit retry round, after every test was GREEN, so a re-run would halt again: write the missing test by hand, then resume with /dev-process-toolkit:tdd STE-900 --resume-at audit.",
    );
  });
});

describe("AC-STE-972.3 / .4 — no --resume-at audit remedy, no names", () => {
  test("--resume-at audit appears only in the unchanged audit-round clause", () => {
    const count = (s: string) => s.split("--resume-at audit").length - 1;
    expect(count(formatHaltReport(provided))).toBe(0);
    const r = remedy(modeA);
    expect(count(r)).toBe(1);
    expect(r).toContain(AUDIT_CLAUSE);
    expect(count(r.replace(AUDIT_CLAUSE, ""))).toBe(0);
  });

  test("the audit-round clause comes first, under its own condition", () => {
    expect(remedy(modeA).startsWith(`Remedy: ${AUDIT_CLAUSE}`)).toBe(true);
  });

  test("neither halt text carries a maintainer or person name", () => {
    for (const out of [remedy(provided), remedy(modeA)]) {
      expect(out).not.toMatch(/nesquikm|maintainer|\boperator\b/i);
    }
  });
});

describe("AC-STE-972.5 — no behaviour change", () => {
  test("provided-tests-pass halts at once and spends no budget", () => {
    const budget = newRetryBudget();
    const d = recordTddFailure(budget, { role: "test-writer" }, "provided-tests-pass");
    expect(d.decision).toBe("halt");
    expect(d.attemptNumber).toBe(1);
    const first = recordTddFailure(budget, { role: "test-writer" }, "A");
    expect(first.decision).toBe("retry");
  });

  test("mode A keeps its two attempts", () => {
    const budget = newRetryBudget();
    expect(recordTddFailure(budget, { role: "test-writer" }, "A").decision).toBe("retry");
    expect(recordTddFailure(budget, { role: "test-writer" }, "A").decision).toBe("halt");
  });

  test("other halts' remedies are byte-identical", () => {
    expect(remedy({ mode: "not-load-bearing", role: "implementer", ac: "AC-1.1", fr: "STE-900", retryCount: 0, rawOutput: "x" })).toBe(
      "Remedy: the test is the defect, not the implementation — fix the test for AC-1.1 by hand so it fails at its assertion when the behavior breaks, then resume with /dev-process-toolkit:tdd STE-900 --resume-at AC-1.1.",
    );
    expect(remedy({ mode: "spec-gap", role: "spec-reviewer", fr: "STE-900", retryCount: 2, rawOutput: "x" })).toBe(
      "Remedy: inspect the report above. After the audit, every test is GREEN: implement the ACs it reports missing, or correct the FR, then resume with /dev-process-toolkit:tdd STE-900 --resume-at audit.",
    );
    expect(remedy({ mode: "C", role: "refactorer", fr: "STE-900", retryCount: 2, rawOutput: "x" })).toBe(
      "Remedy: inspect the report above. After GREEN, every test passes: fix or revert the refactor, then resume with /dev-process-toolkit:tdd STE-900 --resume-at refactor.",
    );
    expect(remedy({ mode: "B", role: "implementer", ac: "AC-1.2", fr: "STE-900", retryCount: 2, rawOutput: "x" })).toBe(
      "Remedy: inspect the report above. The ACs before this one are GREEN: fix what stopped the implementer, then resume at its AC with /dev-process-toolkit:tdd STE-900 --resume-at AC-1.2.",
    );
    expect(remedy({ mode: "D", role: "refactorer", fr: "STE-900", retryCount: 2, rawOutput: "x" })).toBe(
      "Remedy: inspect the report above. After GREEN, every test passes: fix or revert the refactor, then resume with /dev-process-toolkit:tdd STE-900 --resume-at refactor.",
    );
    expect(remedy({ mode: "D", role: "test-writer", fr: "STE-900", retryCount: 2, rawOutput: "x" })).toBe(
      "Remedy: inspect the report above and resume manually. Re-run /dev-process-toolkit:tdd against the FR (`/dev-process-toolkit:tdd STE-900`) after fixing the identified failure mode (test-writer false-RED, implementer GREEN miss, refactorer regression, format drift, subagent maxTurns, or spec-review reporting unimplemented acceptance criteria).",
    );
  });

  test("SKILL.md § Failure modes says the same in one sentence per halt", () => {
    const skill = readFileSync(join(import.meta.dir, "..", "skills", "tdd", "SKILL.md"), "utf8");
    const bullets = skill.split("\n").filter((l) => l.startsWith("- **"));
    const a = bullets.find((l) => l.startsWith("- **(A) false-RED**"));
    const p = bullets.find((l) => l.startsWith("- **provided-tests-pass**"));
    expect(a, "(A) bullet").toBeDefined();
    expect(p, "provided-tests-pass bullet").toBeDefined();
    // Review round 2: the (A) sentence carries its condition, like the mode-A remedy.
    expect(a!).toContain("If the code already does what the FR asks, a re-run halts again, since /tdd has no path for that.");
    expect(p!).toContain("A re-run halts again, since /tdd has no path for an FR the code already satisfies.");
    for (const line of [a!, p!]) {
      expect(line).not.toContain("--resume-at audit");
    }
  });
});

// AC-STE-972.6 (live run at build time) and AC-STE-972.7 (full-suite gate) are
// not unit-testable; they are recorded in the PR, not faked here.
