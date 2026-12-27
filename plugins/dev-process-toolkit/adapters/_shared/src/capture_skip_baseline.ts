// capture_skip_baseline — the command-line front door of the skip ratchet's
// WRITE side.
//
// AC-STE-530.5 is why this module exists in this shape. The refusal a reader
// meets when no baseline stands ends on a command, and that command is asserted
// by being RUN in a throwaway project and having its record read back off disk,
// not by matching its text. A command naming a wrong path, a wrong flag, or a
// flag that does not exist reads identically to a correct one under a substring
// match, so the only assertion worth making is execution — and execution needs
// something to execute.
//
// Two rules hold here, and both exist because the number this milestone was
// opened over was typed by a human at a terminal:
//
//   1. NO ARGV POSITION CARRIES A COUNT. The count is derived here, from a gate
//      command this module runs itself, parsed through the shipped
//      `parseTestOutput`. A capture that can be handed a number will eventually
//      be handed the wrong one, and the store cannot tell the two apart
//      afterwards.
//   2. A REFUSAL IS LOUD AND WRITES NOTHING. Every path that cannot produce a
//      measurement says which precondition failed on stderr and exits non-zero.
//      A capture that reports success while writing nothing is the failure mode
//      the ratchet exists to detect; it must not be able to satisfy its own
//      test.

import { existsSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

import { declaredTestCommands, namedDeclaredCommands, runDeclaredTestCommands } from "./declared_test_commands";
import { runGateNamingSkips } from "./gate_identity_run";
import { assertCapturable, captureSkipBaseline, readSkipBaseline, resolveTrunkSha, type CaptureResult } from "./skip_baseline";
import { skipNamesSource } from "./skip_identities";
import {
  STACK_LAYOUTS,
  packageJsonNamesNonBunRunner,
  flutterCommandFor,
  pytestCommandFor,
  missingProgramNote,
  tableGateRefusal,
  type GateInvocation,
} from "./stack_layout";
import { parseTestOutput, type Stack } from "./test_count_parser";

// STE-547: the marker → runner mapping this module used to keep privately is now
// one half of the ONE table in `stack_layout.ts`, whose other half is the path
// layout the pre-commit classifier reads. There is no second copy: an entry this
// repo can parse no count out of (Kotlin, Go) carries `gate: null` and is a
// recognised LAYOUT the scan below steps PAST — never a stop that turns a
// gate-carrying project's answer into `null`.
export type { GateInvocation };

/** The gate to run in `projectRoot`, or `null` when no gated marker is found. */
export function detectGate(projectRoot: string): GateInvocation | null {
  for (const entry of STACK_LAYOUTS) {
    if (entry.gate === null) continue;
    if (existsSync(join(projectRoot, entry.marker))) {
      // STE-732/STE-882: a package.json naming a non-bun runner gets no table gate at all.
      if (entry.marker === "package.json" && packageJsonNamesNonBunRunner(projectRoot)) return null;
      // Rebuilt rather than returned by reference so this function's contract —
      // exactly `{ stack, command }` — cannot drift with the table's entry shape.
      // STE-895: a pytest project locked with uv or poetry runs its gate through that tool.
      const command =
        entry.gate.stack === "pytest"
          ? pytestCommandFor(projectRoot)
          : entry.gate.stack === "flutter"
            ? flutterCommandFor(projectRoot)
            : entry.gate.command;
      return { stack: entry.gate.stack, command };
    }
  }
  return null;
}

/** The checked-out branch of `projectRoot`, or `null` when git cannot say. */
export function currentBranch(projectRoot: string): string | null {
  const proc = Bun.spawnSync(["git", "-C", projectRoot, "rev-parse", "--abbrev-ref", "HEAD"], {
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode !== 0) return null;
  const name = proc.stdout.toString().trim();
  return name.length === 0 ? null : name;
}

/** What one capture run observed and what it did about it. */
export interface CaptureRun {
  readonly branch: string;
  /** The trunk commit the baseline is keyed by (STE-527). */
  readonly sha: string;
  readonly stack: Stack;
  readonly gate: string;
  readonly skipped: number;
  readonly result: CaptureResult;
  /** STE-931.16: the top level a `--for` record was written under; absent without `--for`. */
  readonly recordedFor?: string;
}

function gitPath(tree: string, flag: string): string | null {
  const proc = Bun.spawnSync(["git", "-C", tree, "rev-parse", flag], { stdout: "pipe", stderr: "pipe" });
  if (proc.exitCode !== 0) return null;
  const out = proc.stdout.toString().trim();
  if (out.length === 0) return null;
  return realpathSync(resolve(tree, out));
}

/** STE-931: the `--for` refusals that need no gate and no trunk; each reads differently. */
function refuseUnusableTarget(measuring: string, target: string): void {
  const inside = Bun.spawnSync(["git", "-C", target, "rev-parse", "--is-inside-work-tree"], {
    stdout: "pipe",
    stderr: "pipe",
  });
  if (inside.exitCode !== 0 || inside.stdout.toString().trim() !== "true") {
    throw new Error(`--for target ${target} is not a git work tree, so no record can be kept for it`);
  }
  if (gitPath(measuring, "--show-toplevel") === gitPath(target, "--show-toplevel")) {
    throw new Error(`--for target ${target} is the measuring tree itself; --for names a different checkout`);
  }
  if (gitPath(measuring, "--git-common-dir") !== gitPath(target, "--git-common-dir")) {
    throw new Error(
      `--for target ${target} and ${measuring} belong to different repositories, so the count would describe another project`,
    );
  }
}

/**
 * Measure `projectRoot`'s skip count and record it as the branch's baseline.
 *
 * Throws on every precondition that cannot be met — a missing root, a tree git
 * cannot name a branch for, a HEAD that is not the trunk commit or a dirty tree
 * (both refused BEFORE the gate runs, AC-STE-662.1), an unrecognised runner, or
 * output no counter could be read out of. Nothing is written on any of those
 * paths. The HEAD/clean-tree check runs again inside `captureSkipBaseline`
 * after the gate, since the run itself could have dirtied the tree.
 */
export function runCapture(projectRoot: string, typedTarget?: string): CaptureRun {
  if (!existsSync(projectRoot)) {
    throw new Error(`no such project root: ${projectRoot}`);
  }

  const branch = currentBranch(projectRoot);
  if (branch === null) {
    throw new Error(`${projectRoot} is not a git checkout git can name a branch for`);
  }

  if (typedTarget !== undefined) refuseUnusableTarget(projectRoot, typedTarget);
  // STE-931.16: a path below the checkout's top level stands for that top level.
  const target = typedTarget === undefined ? undefined : (gitPath(typedTarget, "--show-toplevel") ?? typedTarget);

  // The store is keyed by the TRUNK COMMIT, never by the branch name
  // (AC-STE-527.1): the sha is resolved here rather than accepted, for the same
  // reason no argv position carries a count.
  const sha = resolveTrunkSha(target ?? projectRoot);
  if (sha === null) {
    throw new Error(`${target ?? projectRoot} carries no protected trunk to measure a baseline against`);
  }

  // STE-931.5: --for never replaces a record the target can read.
  if (target !== undefined) {
    const standing = readSkipBaseline(target);
    if (standing.status === "ok") {
      throw new Error(
        `--for target ${target} already holds a readable baseline for ${sha}, captured ${standing.record.capturedAt} with ${standing.record.skipped} skip(s); --for does not replace it`,
      );
    }
  }

  // STE-931: with a target, the record is stored under the target and the tree
  // measured is `projectRoot`; the store root and the measured tree differ.
  const storeRoot = target ?? projectRoot;
  const measured = target === undefined ? undefined : { measuredIn: projectRoot };

  // Refuse an off-trunk HEAD or a dirty tree BEFORE the gate runs (AC-STE-662.1):
  // the same check `captureSkipBaseline` repeats after it, never a second copy.
  assertCapturable(projectRoot, sha, target);

  // STE-730: a declared `verification.test_commands` list replaces the table —
  // every entry runs, in order, and the table's command never does.
  const declared = declaredTestCommands(projectRoot);
  if (declared !== null) {
    const summed = runDeclaredTestCommands(projectRoot, declared);
    const named = namedDeclaredCommands(summed);
    return {
      branch,
      sha,
      stack: declared[0]!.stack,
      gate: summed.commands.join(", "),
      skipped: summed.skip,
      recordedFor: target,
      result: captureSkipBaseline(
        storeRoot,
        sha,
        summed.skip,
        { namesSource: `declared test commands ${named} — count-only, no machine-readable skip report` },
        measured,
      ),
    };
  }

  const gate = detectGate(projectRoot);
  if (gate === null) {
    const refusal = tableGateRefusal(projectRoot);
    if (refusal !== null) throw new Error(refusal);
    const markers = STACK_LAYOUTS.filter((entry) => entry.gate !== null)
      .map((entry) => entry.marker)
      .join(", ");
    throw new Error(`no test runner detected in ${projectRoot} — looked for ${markers}`);
  }

  // ONE RUN, BOTH SIGNALS (AC-STE-529.1), and THE REPORT IS WRITTEN OUTSIDE THE
  // PROJECT TREE (AC-STE-529.10) — both rules live in `runGateNamingSkips`,
  // shared with the ratchet's READ side rather than written out a second time
  // here. They matter to this caller for two specific reasons: the gate that is
  // actually executed still prints the summary `parseTestOutput` reads below,
  // and `captureSkipBaseline` refuses a dirty tree (AC-STE-527.2), so a report
  // dropped inside the project would make the capture refuse on its own artifact.
  const run = runGateNamingSkips(projectRoot, gate.stack, gate.command);

  // `unavailable` stays ABSENT rather than becoming an empty set: an unreadable
  // report — like a runner with no report at all — is not evidence that nothing
  // was skipped.
  const identityNames: readonly string[] | undefined =
    run.identities !== null && run.identities.status === "named" ? run.identities.names : undefined;

  const parsed = parseTestOutput(run.output, gate.stack);
  if (!parsed.ok) {
    const missing = missingProgramNote(gate.command);
    throw new Error(`${missing !== null ? `${missing} ` : ""}${gate.command.join(" ")} produced no readable count — ${parsed.reason}`);
  }

  return {
    branch,
    sha,
    stack: gate.stack,
    gate: gate.command.join(" "),
    skipped: parsed.count.skipped,
    recordedFor: target,
    // `namesSource` is written whether or not names were obtained — the degrade
    // is a fact in the record (AC-STE-529.8), not a missing key.
    result: captureSkipBaseline(
      storeRoot,
      sha,
      parsed.count.skipped,
      { names: identityNames, namesSource: skipNamesSource(gate.stack) },
      measured,
    ),
  };
}

function isDirectory(path: string): boolean {
  try {
    return statSync(resolve(path)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The one place the front door's arguments are read. Refuses what it does not
 * know: a repeated `--for`, any other `--` token, a single-dash token, `--for`
 * ahead of the sibling path, and a second positional that is an existing
 * directory (a likely misplaced `--for` value). Any other extra positional is
 * not refused: it comes back in `ignored` for the CLI to name on stderr.
 */
export function parseCaptureArgs(
  rootArg: string | undefined,
  args: readonly string[],
): { projectRoot: string | undefined; forValue: string | undefined; ignored: string[] } | { refusal: string } {
  const ignored: string[] = [];
  let projectRoot: string | undefined;
  let forValue: string | undefined;
  let sawFor = false;
  const forOnLine = args.some((a) => a === "--for" || a.startsWith("--for="));
  if (rootArg !== undefined) {
    if (rootArg === "") return { refusal: "empty argument; give a path or leave it out" };
    if (rootArg === "--for" || rootArg.startsWith("--for=")) {
      return { refusal: "--for must come after the sibling path: <sibling> --for <checkout>" };
    }
    if (rootArg.startsWith("--")) return { refusal: `unknown option ${rootArg}` };
    if (rootArg.startsWith("-")) return { refusal: `the only option is --for <checkout>, not ${rootArg}` };
    projectRoot = rootArg;
  }
  for (let i = 0; i < args.length; i++) {
    const token = args[i]!;
    if (token === "") return { refusal: "empty argument; give a path or leave it out" };
    const isFor = token === "--for" || token.startsWith("--for=");
    if (isFor) {
      if (sawFor) return { refusal: "--for was given more than once; give it once" };
      if (projectRoot === undefined) {
        return { refusal: "--for must come after the sibling path: <sibling> --for <checkout>" };
      }
      sawFor = true;
      const value = token === "--for" ? args[i + 1] : token.slice("--for=".length);
      if (value === undefined || value === "" || value.startsWith("-")) {
        return { refusal: "--for needs a checkout path" };
      }
      forValue = value;
      if (token === "--for") i++;
    } else if (token.startsWith("--")) {
      return { refusal: `unknown option ${token}` };
    } else if (token.startsWith("-")) {
      return { refusal: `the only option is --for <checkout>, not ${token}` };
    } else if (projectRoot === undefined) {
      projectRoot = token;
    } else if (!forOnLine && isDirectory(token)) {
      return { refusal: `unexpected second path ${token}; did you mean --for ${token}?` };
    } else {
      ignored.push(token);
    }
  }
  return { projectRoot, forValue, ignored };
}

// Read-only-to-the-operator CLI, mirroring `deliver_decision.ts`: imported by
// tests and by consumers wanting `runCapture`, `import.meta.main` is false and
// this block never runs, so the module is side-effect-free at import. Usage:
//
//   bun run capture_skip_baseline.ts [projectRoot] [--for <checkout> | --for=<checkout>]
//
// `projectRoot` defaults to `process.cwd()`. With `--for`, `projectRoot` is the
// sibling that is measured and `<checkout>` the tree the record is kept for
// (STE-931); `parseCaptureArgs` refuses any other option. There is deliberately no count
// positional — see rule 1 at the top of this file.
if (import.meta.main) {
  const parsed = parseCaptureArgs(process.argv[2], process.argv.slice(3));
  if ("refusal" in parsed) {
    console.error(`capture_skip_baseline: ${parsed.refusal}`);
    process.exit(1);
  }
  for (const extra of parsed.ignored) {
    console.error(`capture_skip_baseline: extra argument ${extra} ignored`);
  }
  const projectRoot = resolve(parsed.projectRoot ?? process.cwd());
  const forValue = parsed.forValue;
  const target = forValue === undefined ? undefined : resolve(forValue);
  try {
    const run = runCapture(projectRoot, target);
    const verb = run.result.written ? "captured" : "already recorded";
    const where =
      target === undefined
        ? ""
        : ` measured in ${realpathSync(projectRoot)}, recorded for ${run.recordedFor ?? realpathSync(target)}` +
          (run.recordedFor !== undefined && realpathSync(target) !== run.recordedFor ? ` (typed ${target})` : "");
    console.log(
      `skip baseline ${verb} for ${run.sha}: ${run.result.record.skipped} skip(s) ` +
        `via \`${run.gate}\` (${run.stack})${where}`,
    );
    const gone = run.result.displaced;
    if (gone !== undefined) {
      console.log(
        `displaced an unreadable record for ${run.sha}: checkout ${gone.checkoutId}, captured ${gone.capturedAt}, ${gone.skipped} skip(s)`,
      );
    }
  } catch (error) {
    console.error(`capture_skip_baseline: ${(error as Error).message}`);
    process.exitCode = 1;
  }
}
