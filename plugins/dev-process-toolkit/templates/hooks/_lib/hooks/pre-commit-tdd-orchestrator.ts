// STE-290 — Pre-commit /tdd orchestrator enforcement (per-hook entrypoint).
// STE-295 AC.1 — carve-out: spec-only commits skip the /tdd requirement.
// STE-360 AC.1 — carve-out: /setup's Bun zero-match placeholder test is exempt.
// STE-597 — a commit is recognised in three shapes (bare, `cd <dir> && git
//   commit`, `git -C <dir> commit`), and every git query and layout lookup runs
//   in the repository the commit WRITES TO rather than the hook process's own
//   directory. A target that cannot be resolved exits 1 with an NFR-10
//   `Reminder:` naming it — never a refusal.
//
// Refusing hook: on a recognised commit, runs `git diff --cached --name-only`
// in that resolved repository to find staged files, then asks
// `classifyStagedPaths` for a verdict:
//   - "spec-only"     → exit 0 (carve-out: pure spec/plan/requirements commit)
//   - "no-fr"         → exit 0 (no FR-related paths; STE-290 didn't flag)
//   - "stack-unknown" → exit 1 + an NFR-10 `Reminder:` on stderr (STE-548: no
//                        stack marker resolved, so the guard could not look).
//   - "tdd-required"  → require a `dev-process-toolkit:tdd` run that a receipt
//                        vouches for, or claim lines (exit 2 on miss).
//
// Spec-only carve-out fires iff the staged set is NON-EMPTY, EVERY path
// matches one of the SPEC_PATTERNS (shared, archive_only_change.ts), AND NO path matches the
// src/test patterns (`src/**`, `**/__tests__/**`, `*.{test,spec}.{ts,tsx,js}`).
// Mixed spec+src or spec+test still requires /tdd (preserves STE-290 semantics).
//
// STE-360 placeholder exemption (dual key): a staged path is exempt iff
//   (a) its basename is `.placeholder.test.ts` (guard, secondary), AND
//   (b) the STAGED BLOB carries the "Bun zero-match workaround" marker
//       comment (grep, primary) OR the path is staged as a DELETION
//       (the STE-215/STE-222 first-real-test-lands lifecycle).
// Exemption subtracts exempt placeholders from the tdd-REQUIRED set only —
// it never waives the check for other staged files, and it does not feed
// back into the spec-only carve-out (placeholder + FR file stays mixed,
// hence tdd-required).

import {
  collectReminder,
  emitNFR10,
  endHook,
  findRedBeforeProof,
  harnessAbsent,
  parseHookPayload,
  relayedAnnouncements,
  requireSkillToolUse,
  requireTddEvidence,
  answerDoorOne,
  uncoveredByClaim,
  claimTextsForMarkers,
  RED_BEFORE_PROOF_MARKER,
  type HookPayload,
  type ProofScope,
} from "../session.ts";
import { MUTATION_MARKER, RETIRED_MARKER, WIRING_MARKER, gatherMutatedFacts, type MutatedPathFacts, gatherRemovalsOnly, readStagedNameStatus, renamedAwayOf, stagedStatusOf, testNamePredicate, gradeMutationClaim, gradeRetiredClaim, gradeWiringClaim, doorStatus, mutatedPaths, claimTokens } from "../../../../adapters/_shared/src/test_change_doors.ts";
import {
  buildLayoutPredicates,
  resolveStackLayout,
  type LayoutPredicates,
  type StackLayoutEntry,
} from "../../../../adapters/_shared/src/stack_layout.ts";
import { gitTimedOut, runLocalGit } from "../../../../adapters/_shared/src/local_git_limit.ts";
import { checkoutRootOnDisk, resolveCommitTargetFromPayload } from "../../../../adapters/_shared/src/commit_target_repo.ts";
import {
  GATE_OUTCOME_KIND,
  GATE_RECEIPT_KIND,
  checkoutRootOf,
  gateEvidenceTarget,
  gateSubject,
  outcomesSwitchOn,
  sessionReceiptFiles,
} from "../../../../adapters/_shared/src/gate_receipt.ts";
import { mergeDoorClasses, stagedPathsNoRenames, stagedTree, uncoveredOperation, waivedMergePaths, worktreeDivergence } from "../../../../adapters/_shared/src/merge_provenance.ts";
import { receiptDigest } from "../../../../adapters/_shared/src/tracker_receipts.ts";
import { isSpecPath } from "../../../../adapters/_shared/src/archive_only_change.ts";
import { commitRefs, trackerIdsIn } from "../../../../adapters/_shared/src/commit_message_refs.ts";
import { unreachedRefusal } from "../../../../adapters/_shared/src/unreached_folder.ts";

// ---------------------------------------------------------------------------
// Pure classifier — exported for unit tests (AC-STE-295.1).
//
// STE-547: the source/test predicates are no longer hard-coded TypeScript path
// regexes. They are derived from the ONE marker table in `stack_layout.ts`, so a
// Dart, Python, Kotlin or Go commit staging a source file and its test gets the
// same verdict a TypeScript one already did.
// ---------------------------------------------------------------------------

// ACTIVE FRs only. `.*` used to cross the `archive/` segment, so filing a
// finished FR — the archive move `/implement` Phase 4 performs — was read as
// staging new work and demanded TDD evidence for a markdown record: there is no
// test to run red and no FR to `/tdd`, so the refusal named no path the session
// could take. Measured live on 2026-09-23, where it aborted a 26-step leg.
// Archived records are frozen history, the same rule every other walk applies.
const FR_RE = /^specs\/frs\/(?!archive\/)[^/]*\.md$/;

// Spec-only carve-out: `isSpecPath` (shared, STE-700) — every staged path
// must match it AND none may match the src/test patterns below for `spec-only`.

/**
 * The predicates for a RESOLVED table entry — one place, so the verdict below
 * and the STE-360 subtraction in the entrypoint read the same layout. A project
 * that used one stack's rules for the verdict and another's for the subtraction
 * could raise the requirement under one and waive it under the other.
 *
 * STE-548: there is no `null` leg any more. An unresolved marker no longer picks
 * a default layout to guess with — it never reaches a predicate at all.
 */
const predicatesFor = (entry: StackLayoutEntry): LayoutPredicates =>
  buildLayoutPredicates(entry.layout);

/**
 * The STE-290 trigger for ONE staged path: FR markdown (stack-independent) or a
 * file the resolved stack calls a test. Named once because the entrypoint filters
 * the tdd-required SET with the same rule the verdict is decided by. Two copies
 * of that rule could disagree: `required` would come back empty for a commit
 * already classified `tdd-required`, and the exemption's `required.length > 0`
 * guard would turn that into an unexplainable block rather than a waiver.
 */
const isTddRequiredPath = (
  path: string,
  isTest: (p: string) => boolean,
  entry: StackLayoutEntry,
): boolean => FR_RE.test(path) || (isTest(path) && !isDataFixture(path, entry));

const FIXTURES_DIR_RE = /(^|\/)fixtures\//;

/**
 * STE-616 — DATA in a `fixtures/` directory is not a test. The layout calls
 * everything in the test tree test material, which the spec-only carve-out
 * still reads; but the /tdd trigger asks "was a test written", and a JSON
 * evidence bundle a live smoke captured has no red to prove. Demanding one
 * deadlocked the smoke's own pre-flight, which requires the bundle committed.
 *
 * Narrow on purpose: a file whose NAME is a test (the stack's test globs), or
 * whose extension is one of the stack's SOURCE extensions, keeps the
 * requirement even inside `fixtures/` — code there is code.
 */
const isDataFixture = (path: string, entry: StackLayoutEntry): boolean => {
  if (!FIXTURES_DIR_RE.test(path)) return false;
  if (entry.layout.sourceExtensions.some((ext) => path.endsWith(ext))) return false;
  // Globs only: the same builder with no test directories answers "is this
  // file NAMED like a test", which is the question a fixtures dir leaves open.
  const byName = buildLayoutPredicates({ ...entry.layout, testDirs: [] }).isTest;
  return !byName(path);
};

export type StagedClassification =
  | "spec-only"
  | "tdd-required"
  | "no-fr"
  | "stack-unknown";

/**
 * Classify a staged-paths list into one of FOUR verdicts that drive the
 * pre-commit /tdd orchestrator's early-exit decision.
 *
 *   - "spec-only"     — staged set is non-empty and every path matches a spec
 *                        pattern (and, where a stack resolved, no path matches
 *                        its src/test rules). Hook exits 0 (carve-out).
 *   - "tdd-required"  — staged set contains an FR-markdown path or any path the
 *                        resolved stack calls a test. Hook requires a /tdd
 *                        Skill tool_use.
 *   - "no-fr"         — a stack resolved and neither carve-out nor the STE-290
 *                        trigger fired; hook exits 0 (empty set, pure
 *                        README/CHANGELOG). "Nothing to guard."
 *   - "stack-unknown" — STE-548: NO stack marker resolved, so nothing could be
 *                        classified. "Could not tell", which is not the same
 *                        claim as "nothing to guard" — hook exits 1 with an
 *                        NFR-10 `Reminder:` naming the project.
 *
 * `projectRoot` is OPTIONAL and only selects WHICH stack's conventions apply;
 * it defaults to walking up from the process cwd to the first stack marker (or
 * the enclosing `.git` checkout root, whichever comes first). Since STE-597 the
 * shipped entrypoint never takes that default — it resolves the repository the
 * commit writes to and passes it — so the process-cwd leg is an API
 * convenience for callers that have no payload, not the hook's reading.
 */
export function classifyStagedPaths(
  paths: string[],
  projectRoot?: string,
): StagedClassification {
  return classifyStagedPathsForEntry(
    paths,
    resolveStackLayout(projectRoot ?? process.cwd()),
  );
}

/**
 * The same classifier with the resolved table entry INJECTED rather than looked
 * up — one code path, two front doors. Emptying an entry's `layout` and passing
 * it here exercises the shipped predicate builder, not a copy of it.
 */
export function classifyStagedPathsForEntry(
  paths: string[],
  entry: StackLayoutEntry | null,
): StagedClassification {
  if (paths.length === 0) {
    return "no-fr";
  }
  // Computed ONCE and read by both branches below, because the question is
  // stack-independent by construction: `specs/frs/*.md` is spec material
  // whatever the project is written in. Two copies of this rule could drift,
  // and the no-entry branch is exactly where a drifted copy would silently
  // delete `spec-only` (AC-STE-548.6).
  const allSpec = paths.every(isSpecPath);
  if (entry === null) {
    // STE-548. The spec carve-out is answered FIRST and deliberately: a staged
    // set of nothing but spec files carries nothing a stack could have told us
    // about. Reporting "could not tell" ahead of the carve-out would fold
    // `spec-only` away in exactly the projects this FR is about.
    if (allSpec) {
      return "spec-only";
    }
    // Anything else: we cannot say whether this commit needed a guard, and
    // saying "no-fr" would claim we had looked.
    return "stack-unknown";
  }
  const { isSource, isTest } = predicatesFor(entry);
  const hasSrcOrTest = paths.some((p) => isSource(p) || isTest(p));
  if (!hasSrcOrTest && allSpec) {
    return "spec-only";
  }
  if (paths.some((p) => isTddRequiredPath(p, isTest, entry))) {
    return "tdd-required";
  }
  return "no-fr";
}

// ---------------------------------------------------------------------------
// Git plumbing — one spawn/collect helper shared by every `git` call below.
// ---------------------------------------------------------------------------

interface GitResult {
  exitCode: number;
  stdout: string;
  /**
   * True when the subprocess could not be RUN at all — `git` missing from the
   * hook's PATH, or `cwd` gone between resolution and the spawn. Distinct from a
   * non-zero exit, which means git ran and disagreed.
   */
  spawnFailed: boolean;
}

/**
 * Run `git <args>` in `cwd`; capture stdout, discard stderr, report exit code.
 *
 * STE-597 — `cwd` is REQUIRED at every call site. It used to be the hook
 * process's own directory, which is the one thing here that has nothing to do
 * with where the commit lands: the same staged set produced opposite verdicts
 * depending on which tree the calling session happened to sit in.
 *
 * STE-597 (FINDING B) — a git that cannot run is REPORTED, not propagated. Every
 * other failure mode in this file emits a worded NFR-10 block and exits 1 (a
 * visible, non-blocking Reminder — STE-601); an uncaught `Bun.spawn` made the
 * one remaining mode a raw stack trace, which is an unexplained interruption.
 */
async function gitOut(args: string[], cwd: string): Promise<GitResult> {
  const run = runLocalGit(args, undefined, cwd);
  return { exitCode: run.exitCode ?? -1, stdout: run.stdout.toString(), spawnFailed: run.exitCode === null };
}

// ---------------------------------------------------------------------------
// STE-360 — /setup Bun zero-match placeholder exemption.
// ---------------------------------------------------------------------------

const PLACEHOLDER_BASENAME = ".placeholder.test.ts";
const PLACEHOLDER_MARKER = "Bun zero-match workaround";

/**
 * True iff `path` is an exempt /setup placeholder per the STE-360 dual key:
 * basename must be `.placeholder.test.ts` AND the staged blob must carry the
 * `Bun zero-match workaround` marker comment (or the path must be staged as
 * a deletion). Reads the INDEX (`git show :<path>`), not the worktree, so a
 * marker-less file renamed to the placeholder basename stays tdd-required.
 */
async function isExemptPlaceholder(
  path: string,
  repoRoot: string,
): Promise<boolean> {
  if (path.split("/").pop() !== PLACEHOLDER_BASENAME) {
    return false;
  }
  // Deletion leg: `git rm`-ed placeholders have no staged blob to grep.
  const status = await gitOut(
    ["diff", "--cached", "--name-status", "--", path],
    repoRoot,
  );
  if (status.exitCode === 0 && status.stdout.trimStart().startsWith("D")) {
    return true;
  }
  // Marker leg: grep the staged blob for the workaround marker comment.
  const show = await gitOut(["show", `:${path}`], repoRoot);
  return show.exitCode === 0 && show.stdout.includes(PLACEHOLDER_MARKER);
}

// ---------------------------------------------------------------------------
// STE-942/943/944 — the test-change doors, graded once per commit.
// ---------------------------------------------------------------------------

type DoorName = "red-before" | "wiring" | "retired" | "mutation";

interface TestChangeDoors {
  /** Every graded path a door covers, by the door that covered it. */
  byDoor: Record<DoorName, string[]>;
  /** Graded paths no door covers; they fall through to the evidence check. */
  uncovered: string[];
  /** Deleted paths only a red-before line names: refused, never covered. */
  redOnDeleted: string[];
  /** One line per new-door line that names a path and fails its checks. */
  refusals: string[];
}

/**
 * Grade every graded path against the red-before line and the three new doors,
 * reading the transcript ONCE. `null` when git could not report the staged
 * statuses: the doors then stay shut and the commit meets today's evidence check.
 *
 * A reason line never carries a door marker. The hook's own refusal is written
 * into the transcript, so a line reading `<marker> ... <path> ...` there could
 * be read back as a claim naming that path on the next attempt.
 */
async function gradeTestChangeDoors(
  payload: HookPayload,
  repoRoot: string,
  entry: StackLayoutEntry,
  graded: string[],
  scope: ProofScope,
  status: ReadonlyMap<string, string> | null,
): Promise<TestChangeDoors | null> {
  if (status === null) return null;
  const texts = claimTextsForMarkers(payload, [RED_BEFORE_PROOF_MARKER, WIRING_MARKER, RETIRED_MARKER, MUTATION_MARKER], scope);
  const redTexts = texts.get(RED_BEFORE_PROOF_MARKER)!;
  const wiringTexts = texts.get(WIRING_MARKER)!;
  const retiredTexts = texts.get(RETIRED_MARKER)!;
  const mutationTexts = texts.get(MUTATION_MARKER)!;
  const stagedSet = new Set(status.keys());
  const removals = retiredTexts.length > 0 ? ((await gatherRemovalsOnly(repoRoot)) ?? new Map<string, boolean>()) : new Map<string, boolean>();
  const mutatedAll = [...new Set(mutationTexts.flatMap(mutatedPaths))];
  const rawFacts = mutatedAll.length > 0 ? ((await gatherMutatedFacts(repoRoot, mutatedAll)) ?? new Map<string, MutatedPathFacts>()) : new Map<string, MutatedPathFacts>();
  const layoutPreds = buildLayoutPredicates(entry.layout);
  const namedLikeTest = testNamePredicate(entry.layout);
  const mutatedFacts = new Map(
    mutatedAll.map((m) => [m, { tracked: false, staged: false, dirty: false, hidden: false, ...rawFacts.get(m), isTest: layoutPreds.isTest(m), isSource: layoutPreds.isSource(m) }] as const),
  );
  const retiredAll = new Set(retiredTexts.flatMap((t) => claimTokens(t).filter((x) => !x.startsWith("for=") && !x.startsWith("repo="))));
  const retiredCtx = { retiredAll, isCode: (x: string) => layoutPreds.isSource(x) || layoutPreds.isTest(x) };
  const out: TestChangeDoors = { byDoor: { "red-before": [], wiring: [], retired: [], mutation: [] }, uncovered: [], redOnDeleted: [], refusals: [] };
  for (const p of graded) {
    const letter = doorStatus(status, p);
    // The red-before reading is unchanged (a substring of the claim text), except
    // that it no longer covers a deletion: such a claim was never true.
    const redCovers = redTexts.some((t) => t.includes(p));
    if (redCovers && letter !== "D") {
      out.byDoor["red-before"].push(p);
      continue;
    }
    if (!layoutPreds.isTest(p)) {
      out.uncovered.push(p);
      if (redCovers) out.redOnDeleted.push(p);
      const named = [...wiringTexts.map((t) => ["wiring line", t] as const), ...retiredTexts.map((t) => ["retired-test line", t] as const), ...mutationTexts.map((t) => ["mutation line", t] as const)];
      for (const [label, t] of named) {
        if (t.split(/[\s`]+/).includes(p)) out.refusals.push(`The ${label} naming ${p} is refused: it is not a test path of the stack, so only the /tdd run or a red-before line covers it.`);
      }
      continue;
    }
    const helper = entry.layout.testGlobs.length > 0 && !namedLikeTest(p);
    const graded3: Array<[DoorName, string, ReturnType<typeof gradeWiringClaim>[]]> = [
      ["mutation", "mutation line", mutationTexts.map((t) => gradeMutationClaim(t, p, letter, mutatedFacts))],
      ["retired", "retired-test line", retiredTexts.map((t) => gradeRetiredClaim(t, p, { status: letter, removalsOnly: removals.get(p) === true }, stagedSet, retiredCtx))],
      ["wiring", "wiring line", wiringTexts.map((t) => gradeWiringClaim(t, p, { status: letter, helper }))],
    ];
    const opened = graded3.find(([, , gs]) => gs.some((g) => g.ok));
    if (opened) {
      out.byDoor[opened[0]].push(p);
      continue;
    }
    out.uncovered.push(p);
    if (redCovers) out.redOnDeleted.push(p);
    for (const [, label, gs] of graded3) {
      for (const g of gs) {
        if (g.named && g.reason !== null) out.refusals.push(`The ${label} naming ${p} is refused: ${g.reason}.`);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Entrypoint — only runs when this file is executed (not imported for tests).
// ---------------------------------------------------------------------------

if (import.meta.main) {
  const stdin = await Bun.stdin.text();
  const payload = parseHookPayload(stdin);
  // STE-614 AC.2 — one of two evidence-free legs (the other: the archive-only
  // pass of the commit and pull request gates), asked BEFORE any other verdict. The
  // advisory `Reminder:` legs below all exit 1, which is stderr shown to an
  // operator; with no harness there is no operator and no session to grade.
  if (!payload || harnessAbsent(payload)) {
    endHook(0);
  }
  // STE-597 — recognise the commit in all three shapes (bare, `cd`-prefixed,
  // `-C`) and resolve the tree it WRITES TO. The retired `/^git commit\b/`
  // matcher refused the careful path and waved the careless one through. Same
  // front door as the sibling gate-check hook, deliberately.
  const target = resolveCommitTargetFromPayload(payload);
  if (!target.isCommit) {
    endHook(0);
  }
  // A folder chosen by a part that may not be reached is refused before any pass
  // or evidence is read.
  if (target.unreached !== undefined) {
    const { what, remedy } = unreachedRefusal(target.unreached);
    emitNFR10("Refusing", what, remedy, "dev-process-toolkit:tdd", "pre-commit-tdd-orchestrator");
    process.exit(2);
  }

  /**
   * Every "could not tell" leg below: an NFR-10 `Reminder:`, then exit 1, not 0.
   * The harness shows no stderr on exit 0, so a Reminder there is a silent
   * allow; exit 1 is non-blocking and visible (AC-STE-601.7, AC-STE-601.16).
   */
  // A declaration, not an arrow: only a declared `never` narrows the caller.
  function remind(sentence: string, remedy: string): never {
    askTimeout();
    emitNFR10("Reminder", sentence, remedy, "dev-process-toolkit:tdd", "pre-commit-tdd-orchestrator");
    endHook(1);
  }

  if (target.repoRoot === null) {
    // AC-STE-597.4 — ADVISORY, never a refusal, and it NAMES what it could not
    // determine. The same shape the STE-548 stack-unknown leg already uses: not
    // knowing where the commit lands is the toolkit's limitation, not the
    // operator's mistake.
    remind(
      `${target.unresolved}, so the /tdd guard could not tell whether this ` +
        `commit stages a source file and its test.`,
      (target.unreadWord !== null
        ? "write the git command out"
        : "run the commit with a literal directory (for example `git -C /path/to/repo commit`)") +
        ", or run /dev-process-toolkit:tdd yourself when " +
        "this commit carries an FR.",
    );
  }
  // Every git query and every layout lookup below is anchored HERE, not at the
  // hook process's cwd (AC-STE-597.2).
  const repoRoot = target.repoRoot;

  // STE-974 — once a git call has timed out, only a /tdd run with its receipt
  // for this checkout passes. Asked before every verdict from the staged read on.
  function askTimeout(): void {
    const timedOut = gitTimedOut();
    if (timedOut === "") return;
    const { found } = requireSkillToolUse(
      "dev-process-toolkit:tdd",
      "pre-commit-tdd-orchestrator",
      payload!,
      gateEvidenceTarget("dev-process-toolkit:tdd", payload!.session_id, {
        roots: [checkoutRootOnDisk(repoRoot) ?? repoRoot],
        sessionRoot: checkoutRootOnDisk(payload!.cwd ?? process.cwd()),
      }),
    );
    if (found) endHook(0);
    emitNFR10(
      "Refusing",
      `${timedOut} (it took longer than the limit), so the /tdd guard could not grade this commit.`,
      "retry the commit; or run /dev-process-toolkit:tdd for this checkout.",
      "dev-process-toolkit:tdd",
      "pre-commit-tdd-orchestrator",
    );
    process.exit(2);
  }

  // AC-STE-601.8 — a merge, cherry-pick, revert, am or commit-tree writes a
  // commit whose content is NOT the staged set (only a `--continue` concludes
  // one from the index), so the staged-set classifier below cannot speak for
  // it. Say so, visibly, rather than grade the wrong subject.
  if (!target.fromIndex) {
    const sub = target.subcommand ?? "this git subcommand";
    remind(
      `\`git ${sub}\` writes a commit in ${repoRoot} from something other than ` +
        `the staged files, so the /tdd guard could not tell whether it carries ` +
        `a source file and its test.`,
      "run /dev-process-toolkit:tdd yourself when this commit carries an FR.",
    );
  }

  // AC-STE-597.4 — ADVISORY, never a refusal, and it NAMES what could not be
  // done: a git that cannot answer is not the operator's mistake.
  function remindUnreadStaged(): never {
    remind(
      `\`git\` could not be run in ${repoRoot}, so the /tdd guard could not read ` +
        `the staged files and could not tell whether this commit stages a ` +
        `source file and its test.`,
      "check that `git` is on the PATH this hook runs with and that " +
        `${repoRoot} still exists, then commit again; or run ` +
        "/dev-process-toolkit:tdd yourself when this commit carries an FR.",
    );
  }

  // Collect staged files via filesystem call (no $CLAUDE_STAGED_FILES env var).
  const stagedResult = await gitOut(["diff", "--cached", "--name-only", "-z"], repoRoot);
  askTimeout();
  // STE-974 — a failed read is not an empty staged set.
  if (stagedResult.spawnFailed || stagedResult.exitCode !== 0) remindUnreadStaged();
  const stagedNames = stagedResult.stdout.split("\0").filter((l) => l.length > 0);

  // ONE resolution, reused below: the verdict and the STE-360 subtraction must
  // read the same stack, or a placeholder could be exempted under one layout
  // while the requirement was raised under another.
  const entry = resolveStackLayout(repoRoot);
  // STE-948 — a test renamed to a path that is not a test name is the deletion
  // of the old test, but `--name-only` lists only the new path. Add the old
  // path, so the requirement is raised and the doors grade it as deleted even
  // when the new path is outside the test tree.
  // The status is read once, here: a git that fails later keeps the later outcome.
  const entries = entry ? await readStagedNameStatus(repoRoot) : [];
  askTimeout();
  if (entries === null) remindUnreadStaged();
  const renamedAway = entry ? renamedAwayOf(entries, testNamePredicate(entry.layout)) : [];
  const staged = [...stagedNames, ...renamedAway.filter((p) => !stagedNames.includes(p))];
  const verdict = classifyStagedPathsForEntry(staged, entry);
  if (verdict === "stack-unknown") {
    // STE-548 — ADVISORY, never a refusal (AC-STE-548.4). Not knowing the stack
    // is the toolkit's limitation, not the operator's mistake, so the commit
    // proceeds; the line names WHICH project so the reminder is actionable.
    //
    // That name MUST be the checkout root, never a cwd: `resolveStackLayout`
    // walked up to it, `git diff --cached` reported paths relative to it, and it
    // is the directory the remedy asks for a marker in. Naming a subdirectory
    // would tell the operator about the wrong project. Before STE-597 that took
    // a `git rev-parse --show-toplevel` round trip to recover from the cwd;
    // `target.repoRoot` now IS that root, so the lookup was deleted rather than
    // left to re-derive a value already in hand.
    remind(
      `no stack marker was identified for ${repoRoot}, so the /tdd guard ` +
        `could not tell whether this commit stages a source file and its test.`,
      "add a recognised stack marker at the project root (for example " +
        "`package.json`, `pubspec.yaml`, `pyproject.toml`, `go.mod`), or run " +
        "/dev-process-toolkit:tdd yourself when this commit carries an FR.",
    );
  }
  askTimeout();
  if (verdict !== "tdd-required") {
    endHook(0);
  }

  // STE-360 — subtract exempt placeholders from the tdd-required set. If
  // every path that triggered "tdd-required" is an exempt placeholder, the
  // commit passes without /tdd evidence; any remaining tdd-required path
  // (FR markdown, real test file) keeps the requirement in force.
  // `tdd-required` is unreachable with no entry resolved — the null case answers
  // `spec-only` or `stack-unknown` and has already exited above — so this is a
  // narrowing of a state the classifier has ruled out, not an unchecked guess.
  const { isTest } = predicatesFor(entry!);
  const required = staged.filter((p) => isTddRequiredPath(p, isTest, entry!));
  const exemptFlags = await Promise.all(required.map((p) => isExemptPlaceholder(p, repoRoot)));
  askTimeout();
  if (required.length > 0 && exemptFlags.every(Boolean)) {
    endHook(0);
  }

  // STE-676 — a merge commit is graded on its own changes. A required path whose
  // staged entry equals that path at a MERGE_HEAD commit was shipped by the
  // incoming side and is waived; a commit left with nothing else passes with a
  // visible Reminder, because a hand-made merge can forge the waiver.
  const unexempt = required.filter((_, i) => !exemptFlags[i]);
  const waived = await waivedMergePaths(repoRoot, unexempt);
  const waivedSet = new Set(waived.map((w) => w.path));
  const graded = required.filter((p) => !waivedSet.has(p));
  // Every path that still owed evidence was waived — what is left is placeholders.
  if (unexempt.length > 0 && unexempt.every((p) => waivedSet.has(p))) {
    remind(
      `the /tdd guard waived ${waived.map((w) => `${w.path} (equal to ${w.head})`).join(", ")} ` +
        `in ${repoRoot}, because each staged file matches the incoming side, or git's own result, of the merge in progress.`,
      "nothing to do when this is a merge of shipped work; a file edited by hand during the " +
        "merge still needs /dev-process-toolkit:tdd evidence.",
    );
  }

  // STE-934 — the merge door: a resolved merge commits on a gate receipt that
  // names the staged tree. Only while a one-head merge is in progress, and only
  // when neither of today's doors is open: the door is additive, so it never
  // refuses a commit that the /tdd run or a red-before proof would let through.
  const doorRoot = checkoutRootOf(repoRoot) ?? repoRoot;
  const doorSessionRoot = payload.cwd ? checkoutRootOf(payload.cwd) : null;

  // STE-942/943/944 — the test-change doors, graded ONCE, before the merge door,
  // so the merge door can count them among the doors that are already open: it
  // is additive and must never refuse a commit these doors let through.
  const doorLine = (marker: string, rest: string): string =>
    `\`${[marker, `repo=${doorRoot}`, rest].filter((x) => x !== "").join(" ")}\``;
  const doorsNote =
    "A test change that cannot be red before the change has its own line instead: a wiring-only edit, " +
    doorLine(WIRING_MARKER, "<paths> before=<passed>/<collected> after=<passed>/<collected>") +
    "; a retired test, " + doorLine(RETIRED_MARKER, "<paths> for=<path>") +
    "; a test that strengthens unchanged code, " + doorLine(MUTATION_MARKER, "<paths> mutated=<source path>") + ".";
  // Read once and shared: the doors grade against it, and the evidence check
  // below uses it to keep a red-before line off a staged deletion even when a
  // /tdd run for this checkout leaves the doors shut.
  const stagedStatus = graded.length > 0 ? stagedStatusOf(entries, testNamePredicate(entry!.layout)) : null;
  const deletedGraded = graded.filter((p) => stagedStatus?.get(p) === "D");
  // STE-975 — /tdd counts only when a receipt vouches for this commit's
  // checkout. Answered once: the line doors, the merge door and the evidence
  // check below all read it. A run here that failed, is unfinished or was
  // tampered with does not count, and keeps the lines and the merge door shut.
  // This commit is PLACED by here, so it grades exactly `repoRoot`, with the
  // session's own checkout counted as a peer. STE-614 AC.5 — an FE /tdd run is
  // not evidence about a commit aimed at BE.
  // STE-614 NF-2 — `proof` is door two's scope: a proof is a line an operator
  // typed rather than a receipt a gate minted, so nothing else places it. Both
  // roots are realpath'd through the lookup the receipt store keys on; a target
  // git cannot place falls back to the resolved root, never `undefined`.
  const tddTarget = {
    ...gateEvidenceTarget("dev-process-toolkit:tdd", payload.session_id, {
      roots: [repoRoot],
      sessionRoot: doorSessionRoot,
    }),
    proof: { targetRoot: doorRoot, sessionRoot: doorSessionRoot, excludePaths: deletedGraded },
  };
  const tddAnswer = answerDoorOne("dev-process-toolkit:tdd", payload, tddTarget, graded);
  // STE-989 — a commit about to pass whose `Refs:` footer names tickets, while no
  // ticket a /tdd call of this session named stands in its message. It never
  // changes the verdict.
  // Returns whether it gave the reminder.
  const remindOtherTicket = (): boolean => {
    const ran = trackerIdsIn(tddAnswer.args.join("\n"));
    if (ran.length === 0) return false;
    const refs = commitRefs(payload.tool_input?.command ?? "", payload.cwd ?? process.cwd(), ran);
    if (refs.length === 0) return false;
    emitNFR10(
      "Reminder",
      `the Refs: footer of this commit names ${refs.join(", ")}, but the /tdd calls of this session named ${ran.join(", ")}.`,
      `check the footer; if the work for ${refs.join(", ")} has not been through /dev-process-toolkit:tdd, run it.`,
      "dev-process-toolkit:tdd",
      "pre-commit-tdd-orchestrator",
    );
    return true;
  };
  const linesShut = !tddAnswer.linesOpen;
  const doors = graded.length > 0 && !linesShut
    ? await gradeTestChangeDoors(payload, repoRoot, entry!, graded, { targetRoot: doorRoot, sessionRoot: doorSessionRoot }, stagedStatus)
    : null;
  const doorsCoverAll = doors !== null && doors.uncovered.length === 0 && doors.redOnDeleted.length === 0;

  const todaysDoorOpen = () =>
    linesShut ||
    findRedBeforeProof(payload, graded, { targetRoot: doorRoot, sessionRoot: doorSessionRoot, excludePaths: deletedGraded }).found ||
    doorsCoverAll;
  // STE-982 — set when the merge door asked for the staged tree and got no
  // answer, so a refusal below names that as its cause.
  let treeUnread = false;
  if (graded.length > 0 && payload.session_id && !todaysDoorOpen()) {
    // Production code is what the stack calls source. Docs, a changelog or
    // config edited outside the conflicts are not guarded here.
    const { isSource } = predicatesFor(entry!);
    const plainStaged = await stagedPathsNoRenames(repoRoot);
    const production = (plainStaged ?? []).filter((p) => isSource(p) && !isTest(p) && !unexempt.includes(p));
    const all = plainStaged === null ? null : await mergeDoorClasses(repoRoot, [...unexempt, ...production]);
    const classes = all === null ? null : new Map([...all].filter(([p]) => unexempt.includes(p)));
    const tree = classes === null ? null : await stagedTree(repoRoot);
    if (classes !== null && tree === null) {
      // Open conflicts are git's answer, not a failed read: an unmerged index
      // has no tree to write.
      const unmerged = await gitOut(["ls-files", "-u", "-z"], repoRoot);
      treeUnread = !(unmerged.exitCode === 0 && unmerged.stdout !== "");
    }
    if (classes !== null && tree !== null) {
      const root = doorRoot;
      // Only a receipt whose digest a gate-check front-door run announced,
      // after a gate-check Skill call, counts: read by the same reader the
      // sibling gate-check hook trusts (`relayedAnnouncements`), so an echo, a
      // hand-written receipt file or another gate's run opens no door. An
      // unreadable transcript announces nothing.
      const relayed = payload.transcript_path
        ? relayedAnnouncements(
            "dev-process-toolkit:gate-check",
            payload.transcript_path,
            gateEvidenceTarget("dev-process-toolkit:gate-check", payload.session_id, { roots: [root], sessionRoot: doorSessionRoot }),
          )
        : null;
      // STE-950 — each announced digest, with the transcript line of its newest
      // announcement: a stale tree is named by the newest announcement, never
      // by the order receipt files happen to sort in the store.
      const announcedAt = new Map<string, number>();
      for (const a of relayed ?? []) announcedAt.set(a.digest, Math.max(announcedAt.get(a.digest) ?? -1, a.line));
      let opened = false;
      let otherTree: string | null = null;
      let otherTreeLine = -1;
      let outcomesRecorded = false;
      let unpassed = false;
      // A receipt naming the staged tree but minted while the working tree
      // differed from the index (unstaged changes or untracked files): the
      // tree is not stale, so it gets its own refusal, not the stale-tree one.
      let mintedDirty = false;
      try {
        const outcomesOn = await outcomesSwitchOn(root);
        const stored = sessionReceiptFiles(root, payload.session_id);
        const passed = new Set(
          stored.filter((s) => s.record.kind === GATE_OUTCOME_KIND && s.record.decision === "pass").map((s) => s.record.evidence?.run),
        );
        for (const s of stored) {
          const r = s.record;
          const ev = r.evidence as { tree?: unknown; index_matches_worktree?: unknown } | null;
          if (r.kind !== GATE_RECEIPT_KIND || r.subject !== gateSubject("gate-check")) continue;
          const line = announcedAt.get(receiptDigest(s.bytes));
          if (line === undefined) continue;
          if (ev?.tree === tree && ev?.index_matches_worktree === true) {
            if (!outcomesOn || passed.has(receiptDigest(s.bytes))) opened = true;
            else unpassed = true;
          } else if (ev?.tree === tree) mintedDirty = true;
          else if (typeof ev?.tree === "string" && line > otherTreeLine) {
            otherTree = ev.tree;
            otherTreeLine = line;
          }
        }
        outcomesRecorded = outcomesOn;
      } catch {
        opened = false;
      }
      if (!opened && mintedDirty) {
        const stray = (await worktreeDivergence(root)) ?? [];
        const shown = stray.slice(0, 5).join(", ");
        const listed = stray.length === 0
          ? ""
          : `: ${shown}${stray.length > 5 ? `, and ${stray.length - 5} more` : ""}`;
        askTimeout();
        emitNFR10(
          "Refusing",
          `the gate receipt for the staged tree ${tree} was minted while the working tree had unstaged changes or untracked files${listed}.`,
          "stage, ignore or remove them, then run /dev-process-toolkit:gate-check again.",
          "dev-process-toolkit:tdd",
          "pre-commit-tdd-orchestrator",
        );
        process.exit(2);
      }
      // STE-950 — a receipt for the staged tree with no pass is the cause, so it
      // is named before any receipt for another tree, which is only older work.
      if (!opened && outcomesRecorded && unpassed) {
        askTimeout();
        emitNFR10(
          "Refusing",
          "the gate receipt for the staged tree has no passing outcome recorded.",
          "run /dev-process-toolkit:gate-check on the staged tree until it passes and record the pass.",
          "dev-process-toolkit:tdd",
          "pre-commit-tdd-orchestrator",
        );
        process.exit(2);
      }
      if (!opened && otherTree !== null) {
        askTimeout();
        emitNFR10(
          "Refusing",
          `the staged tree ${tree} is not the tree ${otherTree} the gate receipt vouches for; something was staged after the gate ran.`,
          "re-stage the receipt's tree, or run /dev-process-toolkit:gate-check again on the staged tree.",
          "dev-process-toolkit:tdd",
          "pre-commit-tdd-orchestrator",
        );
        process.exit(2);
      }
      if (opened) {
        const smuggled = production.filter((p) => all!.get(p) === "merge-adaptation");
        if (smuggled.length > 0) {
          askTimeout();
          emitNFR10(
            "Refusing",
            `${smuggled.join(", ")} differs from both sides of the merge and from git's merge result, and it is outside the conflicted set.`,
            "restore the path to git's merge result, or commit the production change outside the merge.",
            "dev-process-toolkit:tdd",
            "pre-commit-tdd-orchestrator",
          );
          process.exit(2);
        }
        const adapted = [...classes].filter(([, c]) => c === "merge-adaptation").map(([p]) => p);
        const unclaimed = uncoveredByClaim(
          payload,
          adapted,
          "dpt-merge-red:",
          { targetRoot: root, sessionRoot: doorSessionRoot },
        );
        if (unclaimed.length > 0) {
          askTimeout();
          emitNFR10(
            "Refusing",
            `${unclaimed.join(", ")} was adapted by hand during the merge and no in-scope dpt-merge-red: claim covers it.`,
            "run the test as git merged it, before your edit, and see it red; then record `dpt-merge-red: repo=<checkout root> <path>` in the session.",
            "dev-process-toolkit:tdd",
            "pre-commit-tdd-orchestrator",
          );
          process.exit(2);
        }
        askTimeout();
        // The reminder below speaks of this list, so both readers get it.
        const classed = [...classes].map(([p, c]) => `  ${p}: ${c}\n`).join("");
        process.stderr.write(classed);
        collectReminder(classed);
        remindOtherTicket();
        remind(
          `the /tdd guard let this merge commit through in ${repoRoot} on a gate receipt for tree ${tree}${outcomesRecorded ? "" : " (the pass was not recorded: tracking.gate_outcomes is off)"}; each graded path is classed above.`,
          "nothing to do for a merge of shipped work; a hand-made merge can forge this evidence.",
        );
      }
    }
  }

  // STE-598 — EITHER door satisfies: the per-FR orchestrator's Skill tool_use,
  // or a red-before proof covering the very paths that raised the requirement.
  // `required` is that set, so a proof for some other file cannot open the door.
  // AC-STE-676.8 — squash, cherry-pick and revert get no waiver; say so, but
  // only while one is in progress, so an ordinary refusal stays byte-identical.
  const uncovered = await uncoveredOperation(repoRoot);
  const remedyNote = uncovered === null
    ? undefined
    : `This commit is a ${uncovered}: the merge waiver covers a merge or a rebase only, ` +
      "and squash, cherry-pick and revert are not covered.";

  // STE-942/943/944 — consume the doors graded above. A pass through a new door
  // is loud: one Reminder labels every graded path with the door that covered it.
  let evidenceFor = graded;
  if (doors !== null) {
    if (doors.redOnDeleted.length > 0) {
      askTimeout();
      emitNFR10(
        "Refusing",
        `a red-before line no longer covers a deleted test path: ${doors.redOnDeleted.join(", ")}. ` +
          "A deleted test cannot be red before the change, so such a claim was never true.",
        `claim a retired test with ${doorLine(RETIRED_MARKER, "<paths> for=<path>")} naming the staged replacement tests or the removed code.`,
        "dev-process-toolkit:tdd",
        "pre-commit-tdd-orchestrator",
      );
      if (doors.refusals.length > 0) process.stderr.write(doors.refusals.join("\n") + "\n");
      process.exit(2);
    }
    if (doorsCoverAll && doors.byDoor.wiring.length + doors.byDoor.retired.length + doors.byDoor.mutation.length > 0) {
      const groups = (["red-before", "wiring", "retired", "mutation"] as const)
        .filter((d) => doors.byDoor[d].length > 0)
        .map((d) => `${d}: ${doors.byDoor[d].join(", ")}`);
      askTimeout();
      remindOtherTicket();
      remind(
        `the /tdd guard let this commit through in ${repoRoot} on recorded test-change claims (${groups.join("; ")}).`,
        "nothing to do when every claim is true; each line rests on self-discipline, so a test whose behaviour changed still needs red-before evidence.",
      );
    }
    if (doors.uncovered.length > 0) evidenceFor = doors.uncovered;
  }

  askTimeout();
  // STE-982 — the same verdict, worded for its cause. The tree is asked for only
  // while the line doors are open, so only a /tdd run for this checkout or a
  // red-before line can still pass the commit.
  if (
    treeUnread &&
    !tddAnswer.ran &&
    !findRedBeforeProof(payload, evidenceFor, tddTarget.proof).found
  ) {
    askTimeout();
    emitNFR10(
      "Refusing",
      `the staged tree of ${doorRoot} could not be read, so the /tdd guard could not grade this commit.`,
      "try again: repeat the commit, and if it is refused this way once more, check that `git write-tree` works in this checkout.",
      "dev-process-toolkit:tdd",
      "pre-commit-tdd-orchestrator",
    );
    if (doors !== null && doors.refusals.length > 0) process.stderr.write(doors.refusals.join("\n") + "\n");
    process.exit(2);
  }
  const { found } = requireTddEvidence(
    "dev-process-toolkit:tdd",
    "pre-commit-tdd-orchestrator",
    payload,
    evidenceFor,
    tddTarget,
    [remedyNote ?? "", doors !== null ? doorsNote : ""].filter((x) => x !== "").join(" ") || undefined,
    tddAnswer,
  );
  if (!found && doors !== null && doors.refusals.length > 0) process.stderr.write(doors.refusals.join("\n") + "\n");
  // The evidence check runs git too.
  askTimeout();
  if (found) endHook(remindOtherTicket() ? 1 : 0);
  process.exit(2);
}
