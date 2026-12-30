// STE-290 — Pre-commit gate-check enforcement (per-hook entrypoint).
// STE-597 — commit recognition in all three shapes.
//
// Refusing hook: blocks commit-bearing Bash calls when no
// `dev-process-toolkit:gate-check` Skill tool_use is present in the current
// session transcript. Other commands early-exit 0; unparseable stdin
// fails open.
//
// AC-STE-597.3 — the commit is recognised in the same three shapes the sibling
// /tdd hook recognises (bare, `cd <dir> && git commit`, `git -C <dir> commit`),
// closing the same bypass: the retired `/^git commit\b/` matcher saw no commit
// in the two careful shapes and waved them straight through.
//
// This hook deliberately gains NO staged-path classification: inventing a
// classification it does not perform is out of scope, and an UNRESOLVABLE
// target therefore spoils nothing here — `isCommit` is still true and the
// evidence is still required.
//
// STE-614 — the question it asks DOES now carry a repository. "Was /gate-check
// run in this session?" was answerable once per session and then spent
// everywhere, which is how a gate run for one checkout let a commit into
// another one through (HS-1). So the evidence is graded per checkout the
// command writes to, and for a target that cannot be placed, per checkout it
// could write to.

import {
  collectReminder,
  emitNFR10,
  endHook,
  harnessAbsent,
  oneLine,
  parseHookPayload,
  requireSkillToolUse,
} from "../session.ts";
import { checkoutRootOf, resolveCommitTargetFromPayload } from "../../../../adapters/_shared/src/commit_target_repo.ts";
// `checkoutRootOrOnDisk` comes from the RECEIPT module, not from the commit resolver:
// the session's own root is a key into the receipt store, and the store keys on
// git's own top level, realpath'd. The sibling /tdd hook reads it from the same
// place, so the two gates cannot disagree about which checkout a session is in.
import {
  checkoutRootOrOnDisk,
  gateEvidenceTarget,
} from "../../../../adapters/_shared/src/gate_receipt.ts";
import { brokenGitNote } from "../../../../adapters/_shared/src/local_git_limit.ts";
import { isSpecOnlyAfterAdding, isStagedArchiveOnly, isStagedSpecOnly, isWorkingTreeClean } from "../../../../adapters/_shared/src/archive_only_change.ts";
import { unreachedRefusal } from "../../../../adapters/_shared/src/unreached_folder.ts";

/** An NFR-10 `Reminder:`, then exit 1: visible and non-blocking (the sibling /tdd hook's idiom). */
function remind(sentence: string, remedy: string): never {
  emitNFR10("Reminder", sentence, remedy, "dev-process-toolkit:gate-check", "pre-commit-gate-check");
  endHook(1);
}

const stdin = await Bun.stdin.text();
const payload = parseHookPayload(stdin);
// STE-614 AC.2 — one of two evidence-free legs (the other: the
// archive-only pass of the commit and pull request gates), asked BEFORE any
// other verdict: empty or unparseable stdin, or a `transcript_path` naming a
// file that is not there.
if (!payload || harnessAbsent(payload)) {
  endHook(0);
}
// The SAME front door the sibling /tdd hook uses, so "is this a commit?" cannot
// be answered one way here and another way there.
// `commitFolders` keeps every folder the command names for it (STE-978).
const commitFolders = new Set([payload.cwd ?? process.cwd()]);
const target = resolveCommitTargetFromPayload(payload, (dir) => {
  commitFolders.add(dir);
  return checkoutRootOf(dir);
});
if (!target.isCommit) {
  // AC-STE-601.9 — `pull`, `rebase`, `stash` and the writing `notes` forms are
  // out of scope for this gate but never silent. Exit 1, not 0: the harness
  // shows no stderr on exit 0. Exit 1 is visible and lets the command proceed.
  if (target.advisory !== null) {
    remind(
      `${target.advisory}.`,
      "run /dev-process-toolkit:gate-check yourself if this changes what you are about to ship.",
    );
  }
  endHook(0);
}
// A folder chosen by a part that may not be reached is refused before any pass
// or evidence is read.
if (target.unreached !== undefined) {
  const { what, remedy } = unreachedRefusal(target.unreached);
  emitNFR10("Refusing", what, remedy, "dev-process-toolkit:gate-check", "pre-commit-gate-check");
  process.exit(2);
}
// AC-STE-700.4 — a commit placed in exactly one checkout whose staged set is
// archive-only (FR/plan moves into archive/, traceability rows) needs no
// gate-check evidence: it carries no code for the gate to grade. Only a plain
// `git commit` over a tracked working tree that matches its index qualifies, so
// no `-a` / pathspec can carry content outside the graded staged set.
if (
  !target.unplaced &&
  target.repoRoots.length === 1 &&
  target.subcommand === "commit" &&
  isWorkingTreeClean(target.repoRoots[0]!) &&
  isStagedArchiveOnly(target.repoRoots[0]!)
) {
  endHook(0);
}
// AC-STE-733.1 — a spec-only commit needs no gate-check evidence either: every
// staged path is a spec file (`isSpecPath`), so there is no code for the gate to
// grade. Stricter than the archive-only pass about the command: only a PLAIN
// `git commit` qualifies — no `-a`, no pathspec, no `--amend` — placed in
// exactly one checkout whose tracked working tree matches its index.
if (
  !target.unplaced &&
  target.repoRoots.length === 1 &&
  target.plainCommit &&
  isWorkingTreeClean(target.repoRoots[0]!) &&
  isStagedSpecOnly(target.repoRoots[0]!)
) {
  endHook(0);
}
// AC-STE-741.1 — the same pass for `git add <spec paths> && git commit`: the
// add names literal existing spec files, the staged set plus them is
// spec-only, and no tracked change outside them is left unstaged.
// AC-STE-791.5 — `git rm <spec paths> && git commit` too, and a named spec
// path whose file was deleted counts when git tracks it.
if (
  !target.unplaced &&
  target.repoRoots.length === 1 &&
  target.addThenCommit !== null &&
  isSpecOnlyAfterAdding(target.repoRoots[0]!, target.addThenCommit.dir, target.addThenCommit.paths, target.addThenCommit.verb)
) {
  endHook(0);
}
// STE-614 AC.9 — WHERE this commit writes, described for the one rule to grade.
// `repoRoots` carries the checkouts a PLACED commit writes to: one, or every one
// of several (`git -C A commit && git -C B commit`), or none when the directory
// it named holds no checkout at all. An UNPLACED commit could land anywhere, so
// `gateEvidenceTarget` grades it against the session's own checkout plus every
// root the command named — which is what stops `sudo git -C <B> commit`, a
// wrapper the reader cannot see through around a literal foreign target, from
// getting easier treatment than the bare `git -C <B> commit` it runs.
//
// Which roots that becomes, and which count as vouching peers, is decided ONCE,
// beside the rule, rather than assembled again in each hook.
const evidence = gateEvidenceTarget("dev-process-toolkit:gate-check", payload.session_id, {
  roots: target.repoRoots,
  unplaced: target.unplaced,
  candidateRoots: target.candidateRoots,
  sessionRoot: checkoutRootOrOnDisk(payload.cwd ?? process.cwd()),
});
// STE-978 — an open best-practices finding refuses the commit in every checkout
// graded here, whatever the gate evidence says. An error of the step itself is
// shown and decides nothing: a bug in it must not stop all commits.
let lensFailed = false;
try {
  const { openFindingsAnswer } = await import("../../../../adapters/_shared/src/best_practices_lens_gate.ts");
  const answer = await openFindingsAnswer(evidence.roots, [...commitFolders]);
  if (answer !== null) {
    process.stderr.write(answer.text);
    if (answer.refuse) process.exit(2);
    collectReminder(answer.text);
    lensFailed = true;
  }
} catch (error) {
  lensFailed = true;
  const said = error instanceof Error ? error.message : String(error);
  const line = `Reminder: the check for open best-practices findings did not run: ${oneLine(said)}\n`;
  process.stderr.write(line);
  collectReminder(line);
}
const { found } = requireSkillToolUse(
  "dev-process-toolkit:gate-check",
  "pre-commit-gate-check",
  payload,
  evidence,
  undefined,
  // STE-990 — the hook can't tell what git runs, and that comes before any missing gate run.
  target.unreadWord === null
    ? undefined
    : {
        why:
          `the word \`${target.unreadWord}\` stands where a git command should be, so the hook can't ` +
          `tell what git runs there. The command is graded as a commit, and the gate evidence for that is not complete.`,
        how: "write the git command out. If the command writes a commit, then",
      },
);
if (!found) {
  // AC-STE-601.11 — an unplaced commit (`GIT_DIR=<B>/.git git commit`) still
  // needs the evidence, but the refusal names the checkouts it could write to,
  // so the operator sees WHICH repository the refused commit was aimed at.
  if (target.repoRoot === null && target.candidateRoots.length > 0) {
    process.stderr.write(
      `Target: ${oneLine(target.unresolved ?? "unplaced")}; candidate checkouts: ${oneLine(target.candidateRoots.join(", "))}\n`,
    );
  }
  process.stderr.write(brokenGitNote());
  process.exit(2);
}
// STE-614 AC.9 — the evidence holds in every checkout this command could land
// in, but the guard still could not say WHICH, and that is worth saying out
// loud. Exit 1, not 0: a PreToolUse exit 0 surfaces no stderr at all, so an
// exit-0 notice would be a silent allow — and the command runs either way.
if (target.unplaced) {
  remind(
    `${oneLine(target.unresolved ?? "the commit's target repository is unplaced")}.`,
    (target.unreadWord === null ? "" : "write the git command out: ") +
      "re-run the command naming the checkout it commits to, and run " +
      "/dev-process-toolkit:gate-check for that checkout if the gate has not seen it.",
  );
}
// Exit 1 for the same reason: the line about the failed lens step has to be seen.
endHook(lensFailed ? 1 : 0);
