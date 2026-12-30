// STE-715 (M_7bc805) AC.18 — line guards for skills/tdd/SKILL.md and
// skills/spec-review/SKILL.md against their v3.0.0 bytes.
//
// Neither file had a line freeze before this FR. This is a `driftBeyond`-style
// check in the AC-STE-618.8 shape: the v3.0.0 bytes are pinned by their sha256
// (a literal, verified against the v3.0.0 merge commit), and today's file must
// equal them once the outcome lines this FR adds are taken out. So any other
// new instruction — a Read, a Grep, a reworded line — is drift, which a model
// of `bun run` calls alone cannot see.
//
// Amended by AC-STE-738.3 (operator ruling 2026-11-11), which amends
// AC-STE-715.18 by name for skills/tdd/SKILL.md only: PR #121's defect check,
// stranded-plant sweep, resume points and halt rows live in the orchestrator's
// own instructions, so no reshaping of that PR passes a one-added-line guard.
// The tdd freeze is re-based to the file's post-change digest — any one other
// changed line still reads as drift. spec-review's guard is untouched.
//
// Amended by AC-STE-774.4 (M_4daa6e): each file carries one STE-774 record
// sentence gated on `review_findings: on`, admitted by its exact bytes — a
// whole added line in spec-review (beside the outcome line), and an exact
// in-line sentence in tdd's § 5 AUDIT parse paragraph, taken out before the
// AC-STE-738.3 digest is compared. The digest pin itself does not move.
//
// Amended by AC-STE-880 (M_43bc84): the tdd digest pin moves once more, to the
// post-change digest of skills/tdd/SKILL.md after STE-880's edits. Every control
// is unchanged and still rejects any unadmitted change to the new file.
//
// Amended by AC-STE-923 (M_c11bba): the pin moves again, to the digest after the mode-E line
// names each role's maxTurns. Every control is unchanged.
//
// Amended by AC-STE-939.9 (M_09d60c, review r2 of dpt#207): the pin moves once more, to the digest after
// the exit 2 bullet of the stranded-plant sweep. Negative control: the prior pin must now reject the file
// (test "the prior pin of AC-STE-940.7 no longer matches"); every other control is unchanged.
//
// Amended by AC-STE-940.7 (M_f406bd): the pin moves once more, to the digest after STE-940's edits to
// skills/tdd/SKILL.md. Negative control: the prior pin must now reject the file (test "the prior pin of
// AC-STE-939.9 no longer matches"); every other control is unchanged.
//
// Amended by AC-STE-939.9 (M_f406bd): the pin moves once more, to the digest after STE-939's edits to
// skills/tdd/SKILL.md (the stranded-plant sweep runs through `defect_check.ts sweep`, the refactorer gets a
// read-only cross-FR list, the spec-reviewer gets the `removed:` lines, the report lists `cross-FR duplication:`
// follow-ups). Negative control: the prior pin must now reject the file (test "the prior pin of AC-STE-923 no
// longer matches"), and every other control is unchanged and still rejects any unadmitted change.
//
// Amended by AC-STE-953.12 (M_60f2d9): the pin moves once more, to the digest after AC-STE-953.10's one sentence in
// skills/tdd/SKILL.md (a report that names a backup or plant path that does not exist is recorded the same way),
// decided by the release orchestrator, 2026-12-26. A test shows the file with exactly that sentence taken out has the
// prior digest, so nothing else changed. Negative control: the prior pin must now reject the file (test "the prior pin
// of AC-STE-953.12 no longer matches"); every other control is unchanged.
//
// Amended by AC-STE-738.3's amendment in STE-980 (M_be0bd0): the pin moves once more, to the digest after its
// texts on the best-practices documents. A test shows the file with exactly those taken out has the prior
// digest, so nothing else changed. Negative control: the prior pin must now reject the file (test "the prior pin
// before STE-980 no longer matches"); every other control is unchanged.
//
// Amended by STE-986 (M_fa0afa): the pin moves once more, to the digest after its texts on a fork that stops at its
// turn limit (tests/_m_fa0afa_ste986_texts.ts). A test shows the file with exactly those taken out has the prior
// digest, so nothing else changed. Negative control: the prior pin must now reject the file (test "the prior pin
// before STE-986 no longer matches"); every other control is unchanged.

import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { PLUGIN_REL, PLUGIN_ROOT, atV300 } from "./_m_7bc805_gate_outcome_fixture";
import { undoSte929 } from "./_m_29ab3f_ste929_clause"; // Amended by AC-STE-929.3 (M_29ab3f)
import { beforeSte984 } from "./_m_fa0afa_ste984_texts"; // Amended by STE-984 (M_fa0afa)
import { beforeSte986 } from "./_m_fa0afa_ste986_texts"; // Amended by STE-986 (M_fa0afa)

const sha = (s: string): string => createHash("sha256").update(s).digest("hex");

/** The v3.0.0 (6c62b32c) bytes of each guarded file, pinned by digest, and the outcome lines this FR adds. */
const GUARDED: Record<string, { v300Sha256: string; addedLines: number }> = {
  tdd: { v300Sha256: "437ef7034c03ab2c0225a19f87a4360a0684318334972559fd1f6936897c6ef2", addedLines: 1 },
  "spec-review": { v300Sha256: "6bcfb014120363c9ca957caef899be59a851ba3da963ed80f757fcb036528498", addedLines: 1 },
};

// Amended by AC-STE-774.4 (M_4daa6e): the exact STE-774 lines each guarded file admits.
/** skills/spec-review/SKILL.md step 1: one whole added line, after the outcome line. */
const SPEC_REVIEW_STE774_LINE =
  '   Only if that receipt call also printed `review_findings: on`, after the audit result is parsed write the fork\'s full output to a temp file and record its counts with `bun run "${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/review_findings_receipt.ts" record "<that checkout root>" spec-review "<that file>"`.';
/** skills/tdd/SKILL.md § 5 AUDIT: one sentence inserted into the parse paragraph. */
const TDD_STE774_SENTENCE =
  ' Only if the § 1 receipt call also printed `review_findings: on`, write the fork\'s full output to a temp file and record its counts with `bun run "${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/review_findings_receipt.ts" record "<that checkout root>" tdd-audit "<that file>"` once per audit.';
// Amended by AC-STE-826.3 (M_d1e7b1): skills/spec-review/SKILL.md step 3 gains one
// whole line, directly after the parsed-block fence, that re-checks the audit's
// file-existence claims against the tree. It is admitted by its exact bytes.
const SPEC_REVIEW_STE826_LINE =
  "   **Re-check the tree before rendering.** Re-check each file-existence claim in the audit result (a file exists, is absent, or was deleted) against the tree with one Glob per claimed path. A contradicted claim is dropped from the traceability rows and findings before the report is rendered; a claim is contradicted when Glob finds a file the audit called absent or deleted, or finds nothing where it said a file exists. The report says so in one line: `dropped <N> file-existence claim(s) the tree contradicts: <path>, \u2026`.";
// Amended by AC-STE-923.4 (M_c11bba): skills/spec-review/SKILL.md step 2 names the
// fork's agent with the plugin prefix. One line is SUBSTITUTED, not added: it is
// admitted by its exact bytes and compared as the v3.0.0 line it replaces.
const SPEC_REVIEW_STE923_FROM = "agent: spec-reviewer`. It runs in an isolated context";
const SPEC_REVIEW_STE923_TO = "agent: dev-process-toolkit:spec-reviewer`. It runs in an isolated context";
const SPEC_REVIEW_STE923_LINE =
  "   The child skill carries `context: fork` + `user-invocable: false` + `agent: dev-process-toolkit:spec-reviewer`. It runs in an isolated context with a read-only toolset (`Read, Grep, Glob`); it cannot Write, Edit, run Bash, or spawn nested Agents. It does the trace + classify + drift-scan work and ends its turn with exactly one fenced ` ```spec-review-result ` block.";
/** The admitted STE-774 lines per line-guarded skill. */
const STE774_LINES: Record<string, number> = { "spec-review": 1 };

/** The skills AC-STE-715.18's v3.0.0-plus-outcome-line guard still applies to. */
const LINE_GUARDED: ReadonlyArray<string> = ["spec-review"];

/**
 * AC-STE-738.3 amends AC-STE-715.18: skills/tdd/SKILL.md is pinned at its
 * post-change digest. The reason is recorded with the pin.
 */
const TDD_REBASE = {
  amends: "AC-STE-715.18",
  by: "AC-STE-738.3",
  reason:
    "PR #121 puts its defect check, stranded-plant sweep, resume points and halt rows in the orchestrator's own instructions; " +
    "the operator ruled (2026-11-11) to re-base the tdd freeze at the post-change digest rather than widen the line guard",
  // Amended by AC-STE-880 (M_43bc84): STE-880 edits skills/tdd/SKILL.md (ACs AC-STE-880.1–.4, .6), so the pin is
  // re-based to the post-change digest of that file, the same way AC-STE-738.3 re-based AC-STE-715.18.
  // Prior pin (AC-STE-738.3): 6012ecf504e9741c00b0db3ee86b31998bea5f76a464db95779673ede92214f1.
  // Amended by AC-STE-923 (M_c11bba): the mode-E line names each role's own maxTurns (12 for the
  // test-writer and implementer, 8 for the refactorer and spec-reviewer), so the pin is re-based once more.
  // Prior pin (AC-STE-880): 1591e93dcf2c46b5597304255d90f2c10adc22987fef4472ebc1c2aad5dd3942.
  // Amended by AC-STE-939.9 (M_f406bd): re-based to the digest after STE-939's edits to skills/tdd/SKILL.md
  // (the helper sweep, the refactor inputs, the audit's removed: lines, and the review fixes: clean on
  // exit 4, a restored file in a mixed sweep, the FR path and AC list for the refactorer).
  // Prior pin (AC-STE-923): 289622469002c21f83d09ff80f86a48d0ae806bd6e29e79aa18880187e2ff381.
  // Amended by AC-STE-940.7 (M_f406bd): re-based to the digest after STE-940's edits to skills/tdd/SKILL.md
  // (the backup and plant layout, the bounded re-runs, the shared scratch place).
  // Prior pin (AC-STE-939.9): e244669973b3a8fb962bcc13780bb7fedbf8aee647b714eef902d2edd70e103a.
  // Amended by AC-STE-939.9 (M_09d60c, review r2 of dpt#207): re-based to the digest after the sweep's
  // exit 2 bullet (what a refusal means and that an unreadable entry is kept by name, not exit 2).
  // Prior pin (AC-STE-940.7): f623e43c22c5c53f8539d8f9957be6fd2ef3fe722591f8ba68c524acb930ddcf.
  // Amended by AC-STE-953.12 (M_60f2d9): re-based to the digest after AC-STE-953.10's one sentence (decided by the
  // release orchestrator, 2026-12-26).
  // Prior pin (AC-STE-939.9, M_09d60c): 4f4704672929e7b2d92b04d852164c25d8bc31b11576ebeb4bbbe14180435b86.
  // Amended by AC-STE-972.5 (M_498ac7): re-based to the digest after one sentence appended to each of the
  // (A) false-RED and provided-tests-pass bullets of § Failure modes.
  // Prior pin (AC-STE-953.12): 549611cddecf5d2eea749d0441685f6ad3979ddbfc1151070266e47643d91114.
  // Amended by STE-980 (M_be0bd0): re-based to the digest after its texts (the prompt blocks in § 1, the lines of
  // the success report, and a few words where a fork is dispatched or retried).
  // Prior pin (AC-STE-972.5): 3a408107b3eac9b72f7c06fe0729a88829497d7b94fefbcebe23c84647dadc1d.
  // Amended by STE-986 (M_fa0afa): re-based to the digest after its texts (the continuation rules, the turn table,
  // the record before the first test writer, and the stranded-plant rule around a continuation).
  // Prior pin (STE-980): a6ad86786d6efef0075338ab5cc0a4fbedb8dfbd47b4716a83aa58d13a84c498.
  // Amended by STE-984 (M_fa0afa): re-based to the digest after its texts (the AC id in the implementer's retry),
  // decided by the release orchestrator, 2026-12-29.
  // Prior pin (STE-986): 65d97a14402d6effb1cf703ebc3a052c613173a79073849ca3d54b294e7ad225.
  sha256: "7dadd40b24621a0bbe0ee62a3fca15009a70792ee07f5b58f3856e651f01dd1c",
} as const;

/** AC-STE-953.10's one sentence, appended to the paragraph that ends "that check is unverified too.". */
const TDD_STE953_SENTENCE =
  " A report that names a backup or plant path that does not exist is recorded the same way, since a plant with no file to compare has no proof of its restore.";
const TDD_PRIOR_PIN_STE953 = "4f4704672929e7b2d92b04d852164c25d8bc31b11576ebeb4bbbe14180435b86";

/** AC-STE-972.5's two sentences: one appended to the provided-tests-pass bullet, one to the (A) false-RED bullet. */
const TDD_STE972_SENTENCE = " A re-run halts again, since /tdd has no path for an FR the code already satisfies.";
const TDD_STE972_SENTENCE_A = " If the code already does what the FR asks, a re-run halts again, since /tdd has no path for that.";
const TDD_PRIOR_PIN_STE972 = "549611cddecf5d2eea749d0441685f6ad3979ddbfc1151070266e47643d91114";

/** STE-980's texts, each after the words that stand before it: two paragraphs, and a few words where a fork is dispatched or retried. */
const TDD_STE980_TEXTS: [string, string][] = [
  ["", "\nOnly if the receipt call also printed `best_practices: on`, print the best-practices blocks of the writing forks once, before the first fork is dispatched, with `bun run \"${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/tdd_documents.ts\" prompt --root \"<that checkout root>\" --file <path>`, one `--file` per test file known by then, or none. Put each block unchanged into every prompt of the fork it names, a retry's too. A pure format retry (\"re-emit your last message\") doesn't need it, and the audit fork gets none. Details: `docs/best-practices-reference.md` § What the /tdd forks read."],
  ["", "Only if the § 1 receipt call also printed `best_practices: on`, run `bun run \"${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/tdd_documents.ts\" report --root \"<that checkout root>\"`, and put the lines it prints, unchanged, under the heading **Best-practices documents**. `not verified` is never told as opened. When the receipt call said instead that the manifest is broken, repeat that line there. These lines halt and fail nothing; `/implement` states in its step-14 closing summary how many forks have documents not opened.\n\n"],
  ["test command (the failing-test command target)", ", and its § 1 best-practices block when there is one"],
  ["that AC's text + the failing-test command target", ", and its § 1 best-practices block when there is one"],
  ["Also pass the refactorer ", "its § 1 best-practices block when there is one, "],
  ["injects only raw failing-test output**", ", below the fork's § 1 best-practices block when there is one (it is no analysis)"],
  ["retry prompt injects only raw failing-test output", ", below the § 1 block"],
];
const TDD_PRIOR_PIN_STE980 = "3a408107b3eac9b72f7c06fe0729a88829497d7b94fefbcebe23c84647dadc1d";
/** The pin before STE-986 (M_fa0afa). */
const TDD_PRIOR_PIN_STE986 = "a6ad86786d6efef0075338ab5cc0a4fbedb8dfbd47b4716a83aa58d13a84c498";
/** The pin before STE-984 (M_fa0afa). */
const TDD_PRIOR_PIN_STE984 = "65d97a14402d6effb1cf703ebc3a052c613173a79073849ca3d54b294e7ad225";
/** The file before STE-980; each text must be there exactly once. */
function beforeSte980(text: string): string {
  return TDD_STE980_TEXTS.reduce((rest, [before, own]) => {
    const parts = rest.split(before + own);
    if (parts.length !== 2) throw new Error(`an STE-980 text is there ${parts.length - 1} times, not once`);
    return parts.join(before);
  }, text);
}

/** The guard after the re-base: drift is any byte that moves the digest. */
function driftFromRebase(text: string): string[] {
  // Amended by AC-STE-774.4 (M_4daa6e): the STE-774 sentence, carried exactly once, is taken out first.
  const parts = text.split(TDD_STE774_SENTENCE);
  if (parts.length !== 2) return [`skills/tdd/SKILL.md carries the AC-STE-774.4 sentence ${parts.length - 1} times, not once`];
  const base = parts.join("");
  return sha(base) === TDD_REBASE.sha256 ? [] : [`skills/tdd/SKILL.md digest ${sha(base)} ≠ pinned ${TDD_REBASE.sha256}`];
}

const OUTCOME_ORDER = 'bun run "${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/gate_receipt.ts" outcome';

/** A line this FR may add: it orders the outcome verb and names the `outcome: on` condition. */
function isOutcomeLine(line: string): boolean {
  return line.includes(OUTCOME_ORDER) && line.includes("`outcome: on`");
}

/**
 * The guard. Returns every drift beyond the permitted added outcome lines,
 * named by the v3.0.0 line it sits at, plus the count of added outcome lines.
 */
// Amended by AC-STE-774.4 (M_4daa6e): also counts, and takes out, the exact STE-774 line (`ste774`).
// Amended by AC-STE-826.3 (M_d1e7b1): also counts, and takes out, the exact STE-826 line (`ste826`).
function driftBeyondOutcomeLines(before: string, after: string): { drift: string[]; added: number; ste774: number; ste826: number } {
  const a = before.split("\n");
  const kept: string[] = [];
  let added = 0;
  let ste774 = 0;
  let ste826 = 0;
  const afterLines = after.split("\n");
  for (let i = 0; i < afterLines.length; i++) {
    const line = afterLines[i]!;
    if (isOutcomeLine(line) && !a.includes(line)) added++;
    else if (line === SPEC_REVIEW_STE774_LINE && !a.includes(line)) ste774++;
    else if (line === SPEC_REVIEW_STE826_LINE && !a.includes(line)) ste826++;
    // Amended by AC-STE-923.4 (M_c11bba): the exact substituted line reads as its v3.0.0 form.
    else if (line === SPEC_REVIEW_STE923_LINE && !a.includes(line)) kept.push(line.replace(SPEC_REVIEW_STE923_TO, SPEC_REVIEW_STE923_FROM));
    // Amended by AC-STE-826.3 (M_d1e7b1): the one blank line that separates the
    // STE-826 paragraph from the fence above it, admitted only in that position.
    else if (line === "" && afterLines[i + 1] === SPEC_REVIEW_STE826_LINE && !a.includes(SPEC_REVIEW_STE826_LINE)) continue;
    else kept.push(line);
  }
  const drift: string[] = [];
  if (kept.length !== a.length) drift.push(`line count ${a.length} → ${kept.length} (outcome lines excluded)`);
  const n = Math.min(kept.length, a.length);
  for (let i = 0; i < n; i++) if (kept[i] !== a[i]) drift.push(`line ${i + 1}`);
  return { drift, added, ste774, ste826 };
}

const rel = (skill: string): string => `${PLUGIN_REL}/skills/${skill}/SKILL.md`;
// Amended by AC-STE-929.3 (M_29ab3f): graded with the STE-929 clause sentence taken out (tests/_m_29ab3f_ste929_clause.ts).
const now = (skill: string): string => undoSte929(readFileSync(join(PLUGIN_ROOT, "skills", skill, "SKILL.md"), "utf-8"));

describe("AC-STE-715.18 line guards for tdd and spec-review", () => {
  for (const [skill, pin] of Object.entries(GUARDED)) {
    test(`CONTROL: the pinned digest is skills/${skill}/SKILL.md at the v3.0.0 merge commit`, () => {
      expect(sha(atV300(rel(skill)))).toBe(pin.v300Sha256);
    });
  }

  for (const skill of LINE_GUARDED) {
    const pin = GUARDED[skill];
    test(`skills/${skill}/SKILL.md differs from v3.0.0 only by ${pin.addedLines} added outcome line(s)`, () => {
      const r = driftBeyondOutcomeLines(atV300(rel(skill)), now(skill));
      // Amended by AC-STE-774.4 (M_4daa6e): plus exactly the admitted STE-774 line(s).
      // Amended by AC-STE-826.3 (M_d1e7b1): plus exactly the admitted STE-826 line.
      expect({ skill, ...r }).toEqual({ skill, drift: [], added: pin.addedLines, ste774: STE774_LINES[skill] ?? 0, ste826: skill === "spec-review" ? 1 : 0 });
    });

    test(`NEIGHBOUR CONTROL: one other changed line in a temp copy of skills/${skill}/SKILL.md is reported`, () => {
      const lines = now(skill).split("\n");
      // Amended by AC-STE-774.4 (M_4daa6e): the neighbour is never the admitted STE-774 line itself.
      const target = lines.findIndex((l, i) => i > 20 && l.trim().length > 0 && !isOutcomeLine(l) && l !== SPEC_REVIEW_STE774_LINE && l !== SPEC_REVIEW_STE826_LINE && l !== SPEC_REVIEW_STE923_LINE);
      lines[target] = `${lines[target]} Then Read every file under specs/ first.`;
      const r = driftBeyondOutcomeLines(atV300(rel(skill)), lines.join("\n"));
      expect(r.drift.length).toBe(1);
      expect(r.drift[0]).toMatch(/^line \d+$/);
    });

    // Amended by AC-STE-923.4 (M_c11bba). Kills: the STE-923 admission widened past its exact bytes.
    test(`CONTROL: the admitted STE-923 line of skills/${skill}/SKILL.md, edited by one clause, is reported`, () => {
      const lines = now(skill).split("\n");
      const at = lines.indexOf(SPEC_REVIEW_STE923_LINE);
      expect(at).toBeGreaterThan(0);
      lines[at] = `${lines[at]} Then Read every file under specs/ first.`;
      expect(driftBeyondOutcomeLines(atV300(rel(skill)), lines.join("\n")).drift).not.toEqual([]);
    });

    // Amended by AC-STE-774.4 (M_4daa6e). Kills: the STE-774 admission widened past its exact bytes.
    test(`CONTROL: the admitted STE-774 line of skills/${skill}/SKILL.md, edited by one clause, is reported`, () => {
      const lines = now(skill).split("\n");
      const at = lines.indexOf(SPEC_REVIEW_STE774_LINE);
      expect(at).toBeGreaterThan(0);
      lines[at] = `${lines[at]} Then Read every file under specs/ first.`;
      expect(driftBeyondOutcomeLines(atV300(rel(skill)), lines.join("\n")).drift).not.toEqual([]);
    });

    // Amended by AC-STE-826.3 (M_d1e7b1). Kills: the blank-line admission widened past its one position.
    test(`CONTROL: a blank line added anywhere else in skills/${skill}/SKILL.md is reported`, () => {
      const lines = now(skill).split("\n");
      const at = lines.findIndex((l, i) => i > 20 && l.trim().length > 0 && !isOutcomeLine(l) && l !== SPEC_REVIEW_STE774_LINE && l !== SPEC_REVIEW_STE826_LINE && l !== SPEC_REVIEW_STE923_LINE);
      lines.splice(at, 0, "");
      expect(driftBeyondOutcomeLines(atV300(rel(skill)), lines.join("\n")).drift).not.toEqual([]);
    });

    // Amended by AC-STE-826.3 (M_d1e7b1). Kills: the STE-826 admission widened past its exact bytes.
    test(`CONTROL: the admitted STE-826 line of skills/${skill}/SKILL.md, edited by one clause, is reported`, () => {
      const lines = now(skill).split("\n");
      const at = lines.indexOf(SPEC_REVIEW_STE826_LINE);
      expect(at).toBeGreaterThan(0);
      lines[at] = `${lines[at]} Then Read every file under specs/ first.`;
      expect(driftBeyondOutcomeLines(atV300(rel(skill)), lines.join("\n")).drift).not.toEqual([]);
    });

    test(`CONTROL: an added non-outcome line in a temp copy of skills/${skill}/SKILL.md is reported`, () => {
      const lines = now(skill).split("\n");
      lines.splice(30, 0, "Before dispatching, Grep the repository for TODO markers.");
      expect(driftBeyondOutcomeLines(atV300(rel(skill)), lines.join("\n")).drift).not.toEqual([]);
    });
  }
});

describe("AC-STE-738.3 amends AC-STE-715.18 — skills/tdd/SKILL.md is re-based to its post-change digest", () => {
  test("the re-base names both AC ids and records its reason", () => {
    expect({ amends: TDD_REBASE.amends, by: TDD_REBASE.by }).toEqual({ amends: "AC-STE-715.18", by: "AC-STE-738.3" });
    expect(TDD_REBASE.reason).toMatch(/PR #121/);
    expect(TDD_REBASE.reason).toMatch(/operator ruled/);
    // spec-review keeps the v3.0.0 line guard; only tdd moved.
    expect([...LINE_GUARDED]).toEqual(["spec-review"]);
  });

  test("the pin is a sha256 digest (AC-STE-738.3 amends AC-STE-715.18)", () => {
    expect(TDD_REBASE.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  test("skills/tdd/SKILL.md matches its post-change digest (AC-STE-738.3 amends AC-STE-715.18)", () => {
    expect(driftFromRebase(now("tdd"))).toEqual([]);
  });

  // Kills: a re-base that stops reading the file (or pins whatever is there).
  // The unmodified file passes; any ONE other changed line, anywhere, fails.
  test("NEIGHBOUR CONTROL: one other changed line in a temp copy of skills/tdd/SKILL.md is rejected (AC-STE-738.3 amends AC-STE-715.18)", () => {
    const text = now("tdd");
    expect(driftFromRebase(text)).toEqual([]);
    const lines = text.split("\n");
    const targets = [lines.findIndex((l, i) => i > 20 && l.trim().length > 0 && !isOutcomeLine(l)), lines.length - 2, 1];
    for (const target of targets) {
      const copy = [...lines];
      copy[target] = `${copy[target]} Then Read every file under specs/ first.`;
      expect({ target, drift: driftFromRebase(copy.join("\n")).length }).toEqual({ target, drift: 1 });
    }
  });

  // Amended by AC-STE-939.9 (M_f406bd). Kills: a re-base that leaves the old pin in place.
  test("the prior pin of AC-STE-923 no longer matches (AC-STE-939.9 negative control)", () => {
    expect(TDD_REBASE.sha256).not.toBe("289622469002c21f83d09ff80f86a48d0ae806bd6e29e79aa18880187e2ff381");
    expect(sha(now("tdd").split(TDD_STE774_SENTENCE).join(""))).not.toBe("289622469002c21f83d09ff80f86a48d0ae806bd6e29e79aa18880187e2ff381");
  });

  // Amended by AC-STE-940.7 (M_f406bd). Kills: a re-base that leaves the AC-STE-939.9 pin in place.
  test("the prior pin of AC-STE-939.9 no longer matches (AC-STE-940.7 negative control)", () => {
    const prior = "e244669973b3a8fb962bcc13780bb7fedbf8aee647b714eef902d2edd70e103a";
    expect(TDD_REBASE.sha256).not.toBe(prior);
    expect(sha(now("tdd").split(TDD_STE774_SENTENCE).join(""))).not.toBe(prior);
  });

  // Amended by AC-STE-939.9 (M_09d60c, review r2). Kills: a re-base that leaves the AC-STE-940.7 pin in place.
  test("the prior pin of AC-STE-940.7 no longer matches (review r2 negative control)", () => {
    const prior = "f623e43c22c5c53f8539d8f9957be6fd2ef3fe722591f8ba68c524acb930ddcf";
    expect(TDD_REBASE.sha256).not.toBe(prior);
    expect(sha(now("tdd").split(TDD_STE774_SENTENCE).join(""))).not.toBe(prior);
  });

  // Amended by AC-STE-953.12 (M_60f2d9). Kills: a re-base that changes more than AC-STE-953.10's one sentence.
  test("skills/tdd/SKILL.md with the AC-STE-953.10 sentence taken out has the prior digest (AC-STE-953.12)", () => {
    // Amended by AC-STE-972.5 (M_498ac7): AC-STE-972.5's two sentences are taken out first, so this
    // control still measures AC-STE-953.10's sentence alone.
    const base = beforeSte980(beforeSte986(beforeSte984(now("tdd")))).split(TDD_STE774_SENTENCE).join("").split(TDD_STE972_SENTENCE).join("").split(TDD_STE972_SENTENCE_A).join(""); // STE-980 taken out first
    expect(base.split(TDD_STE953_SENTENCE).length - 1).toBe(1);
    expect(sha(base.split(TDD_STE953_SENTENCE).join(""))).toBe(TDD_PRIOR_PIN_STE953);
  });

  // Amended by AC-STE-953.12 (M_60f2d9). Kills: a re-base that leaves the prior pin in place.
  test("the prior pin of AC-STE-953.12 no longer matches", () => {
    expect(TDD_REBASE.sha256).not.toBe(TDD_PRIOR_PIN_STE953);
    expect(sha(now("tdd").split(TDD_STE774_SENTENCE).join(""))).not.toBe(TDD_PRIOR_PIN_STE953);
  });

  // Amended by AC-STE-972.5 (M_498ac7). Kills: a re-base that changes more than AC-STE-972.5's two sentences.
  test("skills/tdd/SKILL.md with the AC-STE-972.5 sentences taken out has the prior digest (AC-STE-972.5)", () => {
    const base = beforeSte980(beforeSte986(beforeSte984(now("tdd")))).split(TDD_STE774_SENTENCE).join(""); // STE-980 taken out first
    expect(base.split(TDD_STE972_SENTENCE).length - 1).toBe(1);
    expect(base.split(TDD_STE972_SENTENCE_A).length - 1).toBe(1);
    expect(sha(base.split(TDD_STE972_SENTENCE).join("").split(TDD_STE972_SENTENCE_A).join(""))).toBe(TDD_PRIOR_PIN_STE972);
  });

  // Amended by AC-STE-972.5 (M_498ac7). Kills: a re-base that leaves the prior pin in place.
  test("the prior pin of AC-STE-972.5 no longer matches", () => {
    expect(TDD_REBASE.sha256).not.toBe(TDD_PRIOR_PIN_STE972);
    expect(sha(now("tdd").split(TDD_STE774_SENTENCE).join(""))).not.toBe(TDD_PRIOR_PIN_STE972);
  });

  // Amended by STE-980 (M_be0bd0). Kills: a re-base that changes more than STE-980's texts.
  test("skills/tdd/SKILL.md with the STE-980 texts taken out has the prior digest", () => {
    expect(sha(beforeSte980(beforeSte986(beforeSte984(now("tdd")))).split(TDD_STE774_SENTENCE).join(""))).toBe(TDD_PRIOR_PIN_STE980);
  });

  // Amended by STE-980 (M_be0bd0). Kills: a re-base that leaves the prior pin in place.
  test("the prior pin before STE-980 no longer matches", () => {
    expect(TDD_REBASE.sha256).not.toBe(TDD_PRIOR_PIN_STE980);
    expect(sha(now("tdd").split(TDD_STE774_SENTENCE).join(""))).not.toBe(TDD_PRIOR_PIN_STE980);
  });

  // Amended by STE-986 (M_fa0afa). Kills: a re-base that changes more than STE-986's texts.
  test("skills/tdd/SKILL.md with the STE-986 texts taken out has the prior digest", () => {
    expect(sha(beforeSte986(beforeSte984(now("tdd"))).split(TDD_STE774_SENTENCE).join(""))).toBe(TDD_PRIOR_PIN_STE986);
  });

  // Amended by STE-986 (M_fa0afa). Kills: a re-base that leaves the prior pin in place.
  test("the prior pin before STE-986 no longer matches", () => {
    expect(TDD_REBASE.sha256).not.toBe(TDD_PRIOR_PIN_STE986);
    expect(sha(now("tdd").split(TDD_STE774_SENTENCE).join(""))).not.toBe(TDD_PRIOR_PIN_STE986);
  });

  // Amended by STE-984 (M_fa0afa). Kills: a re-base that changes more than STE-984's texts.
  test("skills/tdd/SKILL.md with the STE-984 texts taken out has the prior digest", () => {
    expect(sha(beforeSte984(now("tdd")).split(TDD_STE774_SENTENCE).join(""))).toBe(TDD_PRIOR_PIN_STE984);
  });

  // Amended by STE-984 (M_fa0afa). Kills: a re-base that leaves the prior pin in place.
  test("the prior pin before STE-984 no longer matches", () => {
    expect(TDD_REBASE.sha256).not.toBe(TDD_PRIOR_PIN_STE984);
    expect(sha(now("tdd").split(TDD_STE774_SENTENCE).join(""))).not.toBe(TDD_PRIOR_PIN_STE984);
  });

  // Amended by AC-STE-774.4 (M_4daa6e). Kills: the STE-774 sentence admitted loosely, or more than once.
  test("CONTROL: the STE-774 sentence of skills/tdd/SKILL.md dropped, doubled or reworded is rejected", () => {
    const text = now("tdd");
    expect(driftFromRebase(text)).toEqual([]);
    const dropped = text.replace(TDD_STE774_SENTENCE, "");
    const doubled = text.replace(TDD_STE774_SENTENCE, TDD_STE774_SENTENCE + TDD_STE774_SENTENCE);
    const reworded = text.replace(TDD_STE774_SENTENCE, TDD_STE774_SENTENCE.replace("once per audit", "once per round"));
    for (const [name, copy] of [["dropped", dropped], ["doubled", doubled], ["reworded", reworded]] as const) {
      expect(copy).not.toBe(text);
      expect({ name, drift: driftFromRebase(copy).length }).toEqual({ name, drift: 1 });
    }
  });

  test("CONTROL: an added line in a temp copy of skills/tdd/SKILL.md is rejected (AC-STE-738.3 amends AC-STE-715.18)", () => {
    const lines = now("tdd").split("\n");
    expect(driftFromRebase(lines.join("\n"))).toEqual([]);
    lines.splice(30, 0, "Before dispatching, Grep the repository for TODO markers.");
    expect(driftFromRebase(lines.join("\n"))).not.toEqual([]);
  });
});
