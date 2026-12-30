// tdd_halt_report — STE-225 AC.5 / AC.8(d). Deterministic formatter for
// the halt-path report. Renders failure mode, retry count, and the last
// `tdd-result` block (or raw subagent output if none) so the operator
// can resume manually. The orchestrator emits this body, then exits
// non-zero — exit-code handling is orchestrator-level prose, not the
// formatter's concern.

import type { TddRole } from "./tdd_result";
import type { FailureMode } from "./tdd_retry_state";

export interface HaltReport {
  mode: FailureMode;
  role: TddRole;
  /** The FR the run was for — lets the resume command be copied as it stands. */
  fr?: string;
  /**
   * Which skill started the run. A run `/implement` started resumes through
   * `/implement`, so its gate, review, commit and tracker close still run.
   * Absent means `/tdd` was invoked directly.
   */
  entry?: "tdd" | "implement";
  ac?: string;
  /**
   * True when an implementer halted in the AUDIT stage's retry round. Every
   * AC is GREEN by then, so the resume point is `audit`, never the AC — an
   * AC resume would re-dispatch implementers for the GREEN ACs after it.
   */
  auditRound?: boolean;
  retryCount: number;
  lastBlock?: string;
  rawOutput?: string;
  /**
   * STE-880 AC.6 — the files a `--tests-provided` run used. Rendered on any
   * halt of such a run so the report says the tests were provided, not written.
   */
  testsProvided?: string[];
  /**
   * STE-986 AC.10 — the files that are new or changed since Stage RED started.
   * Rendered only for a test-writer halt without a result block, outside the
   * audit round.
   */
  leftFiles?: string[];
  /**
   * STE-296 AC.7 — unresolved missing ACs from the second audit. Set when
   * `mode === "spec-gap"`. Each entry is rendered in the report body so
   * the operator can see which ACs the spec-reviewer flagged as still
   * unimplemented after the bounded audit-round retry.
   */
  missingAcs?: string[];
}

const MODE_DESCRIPTIONS: Record<FailureMode, string> = {
  A: "false-RED — test-writer's tests did not fail when run",
  B: "implementer could not reach GREEN",
  C: "refactorer broke GREEN",
  D: "format violation — invalid or missing tdd-result block",
  E: "maxTurns exhaustion — subagent stopped without producing a block",
  "spec-gap":
    "spec-review audit still reports missing ACs after the bounded retry",
  "not-load-bearing":
    "defect check — the AC's test stayed GREEN under two different plants with the behavior broken",
  "provided-tests-pass":
    "Stage RED — every provided test passed, so no test fails for the code to make pass",
};

/** The command that runs the FR again, through the skill that started the run. */
function runCommand(report: HaltReport): string {
  return `/dev-process-toolkit:${report.entry ?? "tdd"} ${report.fr ?? "<FR-id>"}`;
}

/**
 * The resume command for a halt: the skill that started the run, the FR, and
 * the point to resume at — an AC, `refactor` or `audit`. Placeholders stand in
 * for what the report lacks.
 */
function resumeCommand(report: HaltReport, at: string = report.ac ?? "<AC-id>"): string {
  return `${runCommand(report)} --resume-at ${at}${providedFlag(report)}`;
}

/** A path as one shell word: bare when it is plain, single-quoted otherwise. */
function shellWord(path: string): string {
  return /^[A-Za-z0-9_\-.\/@%+=:,]+$/.test(path) ? path : `'${path.replace(/'/g, "'\\''")}'`;
}

/**
 * ` --tests-provided <files>` on a provided run, else "" (STE-880). A provided
 * run resumes or re-runs as a provided run — without the flag the next GREEN
 * falls back to the whole project test command — and each path is one shell
 * word, so the printed command runs as it stands when pasted.
 */
function providedFlag(report: HaltReport): string {
  return report.testsProvided && report.testsProvided.length > 0
    ? ` --tests-provided ${report.testsProvided.map(shellWord).join(" ")}`
    : "";
}

/**
 * The resume sentence for a halt that is not `not-load-bearing`, or "" when a
 * plain re-run is right. When it is non-empty it is the whole remedy: the
 * re-run clause would restart at Stage RED and contradict it. Once a test is
 * GREEN, a re-run from Stage RED would halt in mode A, so every later halt
 * resumes where it stopped. A first-pass Stage GREEN halt resumes at its AC.
 * A refactorer halt resumes at `refactor`. An audit halt resumes at `audit`:
 * any spec-reviewer halt, and an implementer halt in the audit retry round.
 * A test-writer halt in Stage RED has nothing implemented yet, so a re-run is
 * the remedy; one in the audit retry round comes after every test is GREEN, so
 * it resumes at `audit` too.
 */
function resumeSentence(report: HaltReport): string {
  if (report.role === "test-writer" && report.auditRound) {
    return `The halt came in the audit retry round, after every test was GREEN, so a re-run would halt again: write the missing test by hand, then resume with ${resumeCommand(report, "audit")}.`;
  }
  if (report.mode === "spec-gap") {
    return `After the audit, every test is GREEN: implement the ACs it reports missing, or correct the FR, then resume with ${resumeCommand(report, "audit")}.`;
  }
  if (report.role === "spec-reviewer") {
    return `At the audit, every test is GREEN: fix what stopped the spec-reviewer, then resume with ${resumeCommand(report, "audit")}.`;
  }
  if (report.role === "refactorer") {
    return `After GREEN, every test passes: fix or revert the refactor, then resume with ${resumeCommand(report, "refactor")}.`;
  }
  if (report.role === "implementer" && report.auditRound) {
    return `The halt came in the audit retry round, after every AC was GREEN: fix what stopped the implementer, then resume with ${resumeCommand(report, "audit")}.`;
  }
  if (report.role === "implementer" && report.ac) {
    return `The ACs before this one are GREEN: fix what stopped the implementer, then resume at its AC with ${resumeCommand(report)}.`;
  }
  return "";
}

/**
 * The remedy for a halt whose report lists left files (STE-986): run them as
 * provided tests, but only after checking them. The check and the command are
 * one string, so the command never appears without the check.
 */
function leftFilesRemedy(report: HaltReport, files: string[]): string {
  const run = runCommand(report);
  return (
    "Remedy: check first that every criterion has a test and that the files are the writer's. " +
    "Leave every file that isn't a test out of the command. " +
    `Then run \`${run}${providedFlag({ ...report, testsProvided: files })}\`. ` +
    `If a test is missing, do a plain re-run instead: \`${run}\`.`
  );
}

/**
 * The two routes for an FR the code already satisfies, each with its condition
 * and what it proves. Both halts that reach that case print them verbatim.
 */
function satisfiedFrRoutes(report: HaltReport): string {
  return (
    "Only when something the FR should do is really missing: add a criterion for it, " +
    `then run /dev-process-toolkit:${report.entry ?? "tdd"} ${report.fr ?? "<FR-id>"} without \`--tests-provided\`. ` +
    "When nothing is missing: in a new session, use the mutation door (`dpt-mutation-proof:`) in the plugin's docs/hooks-reference.md; " +
    "it commits the tests and proves they notice a break, not that /tdd built the FR."
  );
}

/**
 * The whole remedy for a false-RED test-writer halt the report cannot place.
 * The orchestrator sets `auditRound` for implementer halts only, so this text
 * reaches three readers: a test writer in the audit retry round, a Stage RED
 * run whose code already does what the FR asks, and one whose tests check
 * nothing. Every sentence carries its own condition. The audit-round sentence
 * comes first, the bug-FR sentence last.
 */
function falseRedExits(report: HaltReport): string {
  if (report.role !== "test-writer" || report.mode !== "A" || report.auditRound) return "";
  return (
    "Remedy: If every test was already GREEN after REFACTOR (the audit retry round), " +
    `write the missing test by hand and resume with ${resumeCommand(report, "audit")}. ` +
    "If the code already does what the FR asks, a re-run halts again: /tdd has no path for that (issue #156 of the toolkit). " +
    satisfiedFrRoutes(report) +
    " Tests that check nothing pass too, though the code may be missing. " +
    "On a bug FR whose fix is already in the working tree, take the fix out and re-run, so Stage RED runs on the code before the fix."
  );
}

export function formatHaltReport(report: HaltReport): string {
  const lines: string[] = [];
  // not-load-bearing and provided-tests-pass halt on their first occurrence:
  // no budget ran out, so neither header may say one did.
  lines.push(
    report.mode === "not-load-bearing"
      ? "/dev-process-toolkit:tdd: halt — a test does not guard its acceptance criterion."
      : report.mode === "provided-tests-pass"
      ? "/dev-process-toolkit:tdd: halt — every provided test already passes."
      : "/dev-process-toolkit:tdd: halt — bounded retry budget exhausted.",
  );
  lines.push("");
  lines.push(`failure mode: ${report.mode} (${MODE_DESCRIPTIONS[report.mode]})`);
  lines.push(`role: ${report.role}`);
  if (report.role === "implementer" && report.ac) {
    lines.push(`AC: ${report.ac}`);
  }
  lines.push(`retry count: ${report.retryCount}`);
  if (report.testsProvided && report.testsProvided.length > 0) {
    lines.push(`tests provided, not written: ${report.testsProvided.join(", ")}`);
  }
  if (
    report.mode === "spec-gap" &&
    report.missingAcs &&
    report.missingAcs.length > 0
  ) {
    lines.push("");
    lines.push("Unresolved missing ACs:");
    for (const acId of report.missingAcs) {
      lines.push(`  - ${acId}`);
    }
  }
  lines.push("");
  const block = report.lastBlock?.trim() ? report.lastBlock : undefined;
  if (block) {
    lines.push("Last tdd-result block:");
    lines.push(block.trimEnd());
  } else {
    lines.push("Last raw output (no parseable tdd-result block emitted):");
    lines.push((report.rawOutput ?? "").trimEnd());
  }
  lines.push("");
  const listedFiles =
    report.role === "test-writer" && !report.auditRound && !block
      ? report.leftFiles ?? []
      : [];
  if (listedFiles.length > 0) {
    lines.push(
      "Files that are new or changed since Stage RED started. " +
        "They are known by comparing `git status` with the record taken before the first test writer. " +
        "Files that were already changed before are not listed.",
    );
    for (const file of listedFiles) {
      lines.push(`  - ${file}`);
    }
    lines.push("");
  }
  if (report.mode === "not-load-bearing") {
    // The test-writer is not user-invocable, so the one remedy the operator can
    // act on is a hand fix to the test. A plain re-run of the FR restarts at
    // Stage RED: the test-writer is dispatched again over the tests, the hand
    // fix among them, and after a halt on the last AC every test is GREEN,
    // which reads as mode A. `--resume-at` skips Stage RED and re-enters
    // Stage GREEN at this AC.
    lines.push(
      `Remedy: the test is the defect, not the implementation — fix the test for ${report.ac ?? "this AC"} by hand ` +
        "so it fails at its assertion when the behavior breaks, " +
        (report.auditRound
          ? `then resume with ${resumeCommand(report, "audit")}.`
          : report.ac
          ? `then resume with ${resumeCommand(report)}.`
          : "then resume at that AC (this report did not record its id)."),
    );
    lines.push(
      `Context: skill=tdd, mode=${report.mode}, role=${report.role}` +
        (report.ac ? `, ac=${report.ac}` : "") +
        `, retries=${report.retryCount}`,
    );
    return lines.join("\n");
  }
  if (report.mode === "provided-tests-pass") {
    // Nothing failed, so nothing is left for an implementer to make pass. The
    // remedy says the same-files re-run halts again, asks whether the files are
    // this FR's tests, and gives the two routes when the code already exists.
    const files = report.testsProvided?.join(", ") ?? "the provided files";
    lines.push(
      "Remedy: these tests passed before anything was built. " +
        "A re-run with the same files halts again. " +
        "/tdd has no path for an FR the code already satisfies (issue #156 of the toolkit). " +
        `Check that ${files} are the tests for ${report.fr ?? "this FR"}. ` +
        satisfiedFrRoutes(report),
    );
    lines.push(`Context: skill=tdd, mode=${report.mode}, role=${report.role}, retries=${report.retryCount}`);
    return lines.join("\n");
  }
  const resume = resumeSentence(report);
  const falseRed = falseRedExits(report);
  lines.push(
    falseRed && !resume
      ? falseRed
      : resume
      ? `Remedy: inspect the report above. ${resume}`
      : listedFiles.length > 0
      ? leftFilesRemedy(report, listedFiles)
      : "Remedy: inspect the report above and resume manually. " +
          `Re-run /dev-process-toolkit:${report.entry ?? "tdd"} against the FR ` +
          `(\`${runCommand(report)}${providedFlag(report)}\`) after fixing the ` +
          "identified failure mode (test-writer false-RED, implementer GREEN " +
          "miss, refactorer regression, format drift, subagent maxTurns, or " +
          "spec-review reporting unimplemented acceptance criteria).",
  );
  lines.push(
    `Context: skill=tdd, mode=${report.mode}, role=${report.role}` +
      (report.ac ? `, ac=${report.ac}` : "") +
      `, retries=${report.retryCount}`,
  );
  return lines.join("\n");
}
