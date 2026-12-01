// closing_summary_capability_keys (STE-238 AC-STE-238.4) —
// /gate-check probe. Severity: error.
//
// Globs `plugins/dev-process-toolkit/skills/{spec-write,gate-check,smoke-test}/SKILL.md`
// and `.claude/skills/{spec-write,gate-check,smoke-test}/SKILL.md`. For each
// capability key in the canonical set (sourced from /spec-write § 7's static
// plain-language map), asserts the spec-write skill body carries a literal
// "MUST emit `<key>`" directive (regex match on the documented directive
// shape). The probe is the source-level companion to /smoke-test Phase 9's
// behavioral fixture — Phase 9 catches LLM regressions where the directive
// is present but ignored at runtime; this probe catches drift where the
// directive itself goes missing from skill prose.
//
// Modeled on STE-232:AC.5 / STE-228 probe shape — substring + regex match,
// per-key violation row.

import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

export type Severity = "error" | "warning";

export interface ClosingSummaryCapabilityKeysViolation {
  file: string;
  line: number;
  reason: string;
  note: string;
  message: string;
  severity: Severity;
  missingKey: string;
}

export interface ClosingSummaryCapabilityKeysReport {
  violations: ClosingSummaryCapabilityKeysViolation[];
}

/**
 * The canonical set of capability keys emitted by /spec-write that have a
 * documented MUST-emit-literal-token directive in skill prose. Sourced from
 * /spec-write § 7's static plain-language map; covers STE-226 (draft +
 * commit gates), STE-228 (branch gate), STE-230 (spec-research seed), the
 * STE-238 additions (`branch_gate_skipped_already_non_main`), and the M84
 * STE-320 expansion that closes the 12→20 directive-coverage gap (Set A —
 * every key with a literal `MUST emit \`<key>\`` directive in /spec-write
 * SKILL.md, verified by the triple-pass audit at M84), the M97 STE-362
 * addition (`milestone_attach_failed` — loud permanent-failure surface for
 * the project-milestone attach), and the M97 STE-363 archival-assertion pair
 * (`milestone_label_asserted_at_archive` / `milestone_label_archive_refused`
 * — per-FR milestone-binding assertion outcomes emitted by /spec-archive and
 * /implement § Milestone Archival), and the M92 STE-345 addition
 * (`token_stats_rendered` — the FR's `## Token Stats` block was refreshed
 * from the token ledger riding the FR-file write), and the M100
 * skip-disposition pair (`deps_research_skipped_no_manifest` /
 * `deps_research_skipped_no_tech` — the two legal-skip dispositions the
 * deps-research fork reports when the deps manifest is absent/empty or the
 * run is `--no-tech`). Excluded by design:
 * `tracker_status_forced`, `tracker_status_skipped`, `tracker_status_cancelled`,
 * `tracker_status_unknown_encountered`, `tracker_tolerance_refused_non_tty`
 * — these appear only as table-header column labels at SKILL.md L330, not
 * as MUST-emit directives.
 */
export const CANONICAL_CAPABILITY_KEYS = [
  "spec_write_draft_default_applied",
  "spec_write_draft_declined",
  "spec_write_commit_default_applied",
  "spec_write_commit_declined",
  // M110 STE-401: the milestone-allocation gate's marker-present default-apply
  // token — routes through requireOrRefuse with the nextFreeMilestoneNumber
  // recommendation as defaultValue (marker absent + non-tty ⇒ RequiresInputRefusedError).
  "milestone_allocation_default_applied",
  "branch_gate_default_applied",
  "branch_gate_skipped_already_non_main",
  "branch_gate_created",
  "branch_gate_edited",
  "branch_gate_declined",
  "branch_gate_remote_probe_skipped",
  // The on-trunk no-op caused by the effective trunk-OK list
  // (`branching.trunk_ok_types`): the commit type is trunk-OK, so the gate
  // creates no branch and the commit lands on trunk.
  "branch_gate_skipped_trunk_ok",
  "spec_research_invoked",
  "spec_research_no_matches",
  "spec_research_shape_violation",
  // The spec-research fork's legal-skip disposition: a `--no-tech` run has no
  // `## Technical Design` interview to seed, so the fork is not invoked.
  "spec_research_skipped_no_tech",
  "deps_research_invoked",
  "deps_research_no_matches",
  "deps_research_shape_violation",
  "deps_research_skipped_no_manifest",
  "deps_research_skipped_no_tech",
  "tracker_status_advisory_non_tty",
  "tracker_status_genuine_drift",
  "tracker_local_orphan_local",
  "tracker_local_reconciled",
  "milestone_attach_failed",
  "milestone_label_asserted_at_archive",
  "milestone_label_archive_refused",
  // M101 STE-375: the Jira epic-binding Epic-absent fallback — the bound
  // project's issue-type metadata (getJiraProjectIssueTypesMetadata) lacks
  // the Epic type or the project cannot set `parent`, so the milestone
  // attach degraded to the legacy `milestone-<M-token>` label path.
  // Informational row, never a throw.
  "milestone_epic_unsupported",
  "token_stats_rendered",
  // M102 STE-379: the disabled-state disposition — the XOR partner of
  // `token_stats_rendered`. Exactly one of the two emits per /spec-write run:
  // `token_stats_rendered` when the `## Token Stats` flag is enabled (block
  // refreshed, or the vacuous-empty path), `token_stats_disabled` when the flag
  // is off (bundled hook reads the flag and no-ops; no block, no ledger accrual).
  "token_stats_disabled",
  // M100 STE-374 report-issue evidence gate: the selection-path pair records
  // which incident-session pick fired — a marker-matched session was chosen, or
  // the most-recent-mtime fallback was used. Exactly one emits per /report-issue
  // run; both route to spec-write's § 7 static map.
  "report_issue_session_matched_marker",
  "report_issue_session_fallback_mtime",
  // M100 STE-374 report-issue evidence gate: the verification-outcome pair
  // records the pre-publish evidence check — the severity was capped because a
  // high/critical report's incident was absent from the captured transcript
  // (tagged unverified), or the incident was found in the transcript (verified).
  // Both route to spec-write's § 7 static map.
  "report_issue_severity_capped_unverified",
  "report_issue_evidence_verified",
  // M110 STE-402: the /report-issue publish gate's marker-absent + non-tty
  // refusal token — the gist publish now routes through the three-branch
  // marker/refusal contract; this fires when the gate refuses (no gh gist create).
  "report_issue_publish_refused",
  // M124 STE-467: the /implement Phase 3 best-practices lens disposition pair.
  // Exactly one emits per /implement run (XOR — never both, never neither, no
  // silent skip): `_applied` when `specs/best-practices.yaml` carried ≥ 1 entry
  // and the lens ran, `_skipped_no_manifest` when the manifest was absent/empty.
  "best_practices_lens_applied",
  "best_practices_lens_skipped_no_manifest",
  // M126 STE-479: the /brainstorm Socratic first-turn refusal token — fires
  // when the non-tty first-turn gate refuses (AskUserQuestion unavailable, no
  // marker) instead of scaffolding. Pairs the machine-readable
  // `<dpt:requires-input-refused>` marker with a reportable capability row so a
  // refused run names itself in the closing summary rather than reading as
  // `vacuous`. Same "refusal ships as a set" shape as
  // `report_issue_publish_refused`.
  "brainstorm_socratic_refused",
  // M126 STE-482: the /setup allow-list merge report — names how many allow
  // entries step 6 added BEYOND the caller-supplied list. The merge itself is
  // intended and unchanged; what was missing is the signal, which is why the
  // same measurement kept being re-filed as a defect. Emits on every path,
  // including the two quiet ones (no caller list ⇒ the full scaffolded count;
  // zero added ⇒ a row saying so), because a silent skip and a broken report
  // read identically.
  "setup_allowlist_entries_added",
  // M132 STE-512: the /implement Phase 4 end-to-end authoring dispositions.
  // Exactly one of the four emits per run that reaches the hook with a real
  // `e2e_cmd`: `_authored` when the change added an end-to-end test,
  // `_edited` when it edited an existing one, `end_to_end_none_needed` when
  // the change RECORDED a non-blank reason that no end-to-end surface was
  // observable (the considered decision — silence is not a decision and does
  // not emit it), and `end_to_end_suite_red` when the suite came back red,
  // which outranks all three. One sentinel exception to the recorded-reason
  // clause: the literal `none` (there is no suite) also emits
  // `end_to_end_none_needed`, with no reason at all — a null reason, because a
  // project with no suite has nothing to explain away.
  // Spelled `end_to_end_` rather than `e2e_` so the
  // probe's reverse orphan scan (`MUST emit \`([a-z_]+)\``, digit-free) can
  // see them and the bidirectional const<->directive invariant stays two-way.
  "end_to_end_tests_authored",
  "end_to_end_tests_edited",
  "end_to_end_none_needed",
  "end_to_end_suite_red",
  // M139: the Linear scheme-changeover notice. /spec-write's Linear branch
  // emits it at the FIRST identifier-derived mint in a project whose
  // `specs/plan/` still holds sequential `M<N>` plans — a once-per-project
  // changeover row, not a per-run one, and it stops firing once such a
  // milestone exists. No state file backs it: the plan tree IS the record,
  // which is why no migration-registry entry ships with it.
  "linear_milestone_scheme_adopted",
  // M140: the external-link liveness check could not run at all (no network,
  // no fetch implementation, pre-flight offline). Every cited link is recorded
  // `unchecked` and NEVER `dead` — an unreachable checker is not evidence a
  // link is gone — and the run surfaces a capability row saying the check did
  // not run, so a silent skip cannot read as a clean bill of health.
  "external_link_check_unchecked_offline",
  // M_840a06 STE-579: the tracker idempotency-probe fall-through could not tell
  // a genuine miss from an eventual-consistency miss. On a board with no
  // `repo_tag` declared the run falls through to a fresh create and surfaces
  // this row so the operator manually verifies before downstream skills bind to
  // the new id. The loudest ambiguity signal the toolkit has on a board with no
  // delete tool — registering it moves it from ungraded prose to a key the
  // bidirectional invariant grades in both directions.
  "tracker_idempotency_uncertain",
  // M_0c14d0: the design-reference hand-off dispositions. Exactly one of the
  // two emits per /implement Phase 4b″ run (XOR — never both, never neither):
  // `design_references_passed` when the in-scope FR cited at least one design
  // reference and the rendered block travelled with the check-skill invocation
  // (or the `manual` reminder), `design_references_none_cited` when the FR
  // cited none and the invocation stayed byte-identical to a project that
  // never adopted the capability. The cited-none half is registered precisely
  // because it is the quiet one: an un-emitted vacuous path and a broken
  // hand-off read identically in a closing summary. Both spelled digit-free so
  // the probe's reverse orphan scan (`MUST emit \`([a-z_]+)\``) can see them
  // and the const<->directive invariant stays two-way.
  "design_references_passed",
  "design_references_none_cited",
  // /implement Phase 3 self-review: a finding that conflicts with the FR's
  // Acceptance Criteria, Technical Design or Testing section ends the round
  // as an operator escalation instead of an FR edit. Owned by `spec-write`
  // (the § 7 row) like every token /implement emits; /implement Phase 3
  // carries the emission-site MUST-emit directive of its own.
  "implement_spec_conflict_escalated",
] as const;

export type CapabilityKey = (typeof CANONICAL_CAPABILITY_KEYS)[number];

/**
 * Map each canonical key to the skill body that MUST carry its MUST-emit
 * directive. Most keys live in `spec-write`'s SKILL.md (the canonical
 * static map source); future keys can route to `gate-check` or
 * `smoke-test` SKILL.md by adding a row.
 */
export const KEY_OWNER_SKILL: Record<CapabilityKey, string> = {
  spec_write_draft_default_applied: "spec-write",
  spec_write_draft_declined: "spec-write",
  spec_write_commit_default_applied: "spec-write",
  spec_write_commit_declined: "spec-write",
  // M110 STE-401: milestone-allocation gate default-apply; directive lives in
  // spec-write § 3 (the milestone-allocation gate block) + § 7 static map.
  milestone_allocation_default_applied: "spec-write",
  branch_gate_default_applied: "spec-write",
  branch_gate_skipped_already_non_main: "spec-write",
  branch_gate_created: "spec-write",
  branch_gate_edited: "spec-write",
  branch_gate_declined: "spec-write",
  branch_gate_remote_probe_skipped: "spec-write",
  branch_gate_skipped_trunk_ok: "spec-write",
  spec_research_invoked: "spec-write",
  spec_research_no_matches: "spec-write",
  spec_research_shape_violation: "spec-write",
  spec_research_skipped_no_tech: "spec-write",
  deps_research_invoked: "spec-write",
  deps_research_no_matches: "spec-write",
  deps_research_shape_violation: "spec-write",
  // M100 skip-disposition pair: the two legal-skip outcomes the deps-research
  // fork reports when `specs/deps.yaml` is absent/empty or the run is
  // `--no-tech`; both route to spec-write's static map.
  deps_research_skipped_no_manifest: "spec-write",
  deps_research_skipped_no_tech: "spec-write",
  tracker_status_advisory_non_tty: "spec-write",
  tracker_status_genuine_drift: "spec-write",
  tracker_local_orphan_local: "spec-write",
  tracker_local_reconciled: "spec-write",
  milestone_attach_failed: "spec-write",
  // The archival-assertion pair routes to spec-write (the canonical static-
  // map source) — the fixture legs of the probe tests write only a fixture
  // spec-write SKILL.md and expect one violation per canonical key. The
  // /spec-archive + /implement MUST-emit directives are pinned separately
  // by the M97 archival-assertion meta-tests.
  milestone_label_asserted_at_archive: "spec-write",
  milestone_label_archive_refused: "spec-write",
  // M101 STE-375: the epic-binding Epic-absent fallback disposition; the § 7
  // static map is the canonical owner surface for the MUST-emit directive.
  milestone_epic_unsupported: "spec-write",
  // M92 STE-345: /spec-write § 0b step 7 renders the Token Stats block
  // riding the FR-file write; the MUST-emit directive lives in spec-write.
  token_stats_rendered: "spec-write",
  // M102 STE-379: the disabled-state disposition (XOR partner of
  // `token_stats_rendered`); the MUST-emit directive lives in spec-write § 0b
  // step 7 alongside its enabled-state partner.
  token_stats_disabled: "spec-write",
  // M100 STE-374: the /report-issue selection-path pair. Like every other key,
  // the § 7 static map is the canonical owner surface — the MUST-emit directives
  // for both live in spec-write's map row; report-issue wires the emission.
  report_issue_session_matched_marker: "spec-write",
  report_issue_session_fallback_mtime: "spec-write",
  // M100 STE-374: the /report-issue verification-outcome pair. The § 7 static
  // map carries both MUST-emit directives (canonical owner surface); report-issue
  // wires the emission at the evidence-check / severity-cap site.
  report_issue_severity_capped_unverified: "spec-write",
  report_issue_evidence_verified: "spec-write",
  // M110 STE-402: the /report-issue publish-refused token; the § 7 static map
  // carries the MUST-emit directive (canonical owner surface), report-issue
  // wires the emission on the marker-absent + non-tty refusal path.
  report_issue_publish_refused: "spec-write",
  // M124 STE-467: the best-practices lens disposition pair. The § 7 static map
  // is the canonical owner surface for both MUST-emit directives; /implement
  // wires the emission at the Phase 3 lens site.
  best_practices_lens_applied: "spec-write",
  best_practices_lens_skipped_no_manifest: "spec-write",
  // M126 STE-479: the /brainstorm Socratic-refusal token. Routes to spec-write
  // for the SAME reason as the archival-assertion pair above — the § 7 static
  // map is the canonical owner surface this probe enforces, and the probe's
  // fixture legs write only a fixture spec-write SKILL.md and expect one
  // violation per canonical key. /brainstorm carries the emission-site
  // MUST-emit directive in its own body (pinned by the STE-479 meta-tests),
  // exactly as /brainstorm already does for the deps-research skip pair.
  brainstorm_socratic_refused: "spec-write",
  // M126 STE-482: the /setup allow-list merge report. Routes to spec-write for
  // the SAME reason as the archival-assertion pair and the Socratic-refusal
  // token above — the § 7 static map is the canonical owner surface this probe
  // enforces, and the probe's fixture legs write only a fixture spec-write
  // SKILL.md and expect one violation per canonical key. /setup carries the
  // emission-site MUST-emit directive in its own step-6 merge bullet.
  setup_allowlist_entries_added: "spec-write",
  // M132 STE-512: the end-to-end authoring dispositions. Route to spec-write
  // for the SAME reason as the archival-assertion pair, the Socratic-refusal
  // token and the allow-list merge report above — the § 7 static map is the
  // canonical owner surface this probe enforces, and the probe's fixture legs
  // write only a fixture spec-write SKILL.md and expect one violation per
  // canonical key. /implement carries the emission-site MUST-emit directives
  // on its own Phase 4 end-to-end authoring hook line.
  end_to_end_tests_authored: "spec-write",
  end_to_end_tests_edited: "spec-write",
  end_to_end_none_needed: "spec-write",
  end_to_end_suite_red: "spec-write",
  // M139: the Linear scheme-adoption notice. Routes to spec-write for the same
  // reason as every row above — the § 7 static map is the canonical owner
  // surface this probe enforces — and the MUST-emit directive itself lives in
  // /spec-write's milestone-number allocation guard, at the Linear branch that
  // does the minting.
  linear_milestone_scheme_adopted: "spec-write",
  // M140: the external-link check-did-not-run disposition. Routes to
  // spec-write for the same reason as every row above — the § 7 static map is
  // the canonical owner surface this probe enforces — and the MUST-emit
  // directive itself lives in /spec-write § 0b step 6b, at the external-link
  // classification + liveness-check site.
  external_link_check_unchecked_offline: "spec-write",
  // M_840a06 STE-579: the tracker idempotency-uncertain disposition. Routes to
  // spec-write for the same reason as every row above — the § 7 static map is
  // the canonical owner surface this probe enforces — and the MUST-emit
  // directive itself lives in /spec-write's step 4 idempotency-hardening block,
  // at the backoff-probe fall-through that creates without a confirmed miss.
  tracker_idempotency_uncertain: "spec-write",
  // M_0c14d0: the design-reference hand-off pair. Routes to spec-write for the
  // same reason as every row above — the § 7 static map is the canonical owner
  // surface this probe enforces, and the probe's fixture legs write only a
  // fixture spec-write SKILL.md and expect one violation per canonical key.
  // /implement carries the emission-site MUST-emit directives of its own, on
  // the Phase 4b″ run-placement paragraph where the block is rendered.
  design_references_passed: "spec-write",
  design_references_none_cited: "spec-write",
  // STE-835: the self-review spec-conflict escalation. Routes to spec-write for
  // the same reason as every row above; /implement Phase 3 carries the
  // emission-site MUST-emit directive on its "Spec conflict." paragraph.
  implement_spec_conflict_escalated: "spec-write",
};

/**
 * Regex matching a MUST-emit directive for a specific capability key. The
 * directive shape is `MUST emit \`<key>\`` (case-sensitive; backticks
 * required so a stray prose mention of the key name doesn't satisfy the
 * directive). The shape is byte-checkable and matches the prose strengthening
 * landed in /spec-write SKILL.md under STE-238 AC.1 / AC.2 / AC.3.
 */
function buildMustEmitRegex(key: string): RegExp {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`MUST emit\\s*\`${escaped}\``);
}

function buildMessage(
  file: string,
  key: CapabilityKey,
): string {
  return [
    `closing_summary_capability_keys: ${file} — capability key \`${key}\` is in ` +
      `the canonical static map but the skill body does not carry a literal ` +
      `\`MUST emit \\\`${key}\\\`\` directive.`,
    `Remedy: add a sentence at the documented emission site that says ` +
      `\`MUST emit \\\`${key}\\\`\` (literal backticked token). The byte-checkable ` +
      `directive is the structural signal this probe greps for; narrative prose ` +
      `like "the closing summary will mention <key>" is insufficient (STE-220 ` +
      `lesson). See /spec-write § 7's static plain-language map for the ` +
      `canonical key set.`,
    `Context: file=${file}, key=${key}, probe=closing_summary_capability_keys, severity=error`,
  ].join("\n");
}

/**
 * Read a SKILL.md file and compute its project-relative path. Returns
 * `null` when the file is missing or unreadable — both scan legs treat
 * such failures as vacuous (no violations to emit).
 */
function readSkillFile(
  absPath: string,
  projectRoot: string,
): { content: string; rel: string } | null {
  if (!existsSync(absPath)) return null;
  let content: string;
  try {
    content = readFileSync(absPath, "utf-8");
  } catch {
    return null;
  }
  return { content, rel: relative(projectRoot, absPath) };
}

function scanSkillFile(
  absPath: string,
  projectRoot: string,
  ownedKeys: CapabilityKey[],
): ClosingSummaryCapabilityKeysViolation[] {
  const file = readSkillFile(absPath, projectRoot);
  if (file === null) return [];
  const { content, rel } = file;
  const violations: ClosingSummaryCapabilityKeysViolation[] = [];
  for (const key of ownedKeys) {
    if (buildMustEmitRegex(key).test(content)) continue;
    const reason = `MUST-emit directive missing for key \`${key}\``;
    violations.push({
      file: absPath,
      line: 1,
      reason,
      note: `${rel}:1 — ${reason}`,
      message: buildMessage(rel, key),
      severity: "error",
      missingKey: key,
    });
  }
  return violations;
}

/**
 * Build the orphan-directive violation message — fired when a SKILL.md body
 * carries a `MUST emit \`<key>\`` directive whose key is NOT registered in
 * the canonical const. This is the reverse leg of the bidirectional invariant
 * landed under STE-320 AC-4 (M84): the const and the SKILL.md directive set
 * MUST round-trip byte-for-byte; an unregistered directive means either the
 * const is missing an entry or the directive is stale prose that should be
 * deleted.
 */
function buildOrphanDirectiveMessage(file: string, key: string): string {
  return [
    `closing_summary_capability_keys: ${file} — SKILL.md carries a literal ` +
      `\`MUST emit \\\`${key}\\\`\` directive but the canonical const ` +
      `CANONICAL_CAPABILITY_KEYS does not register \`${key}\`.`,
    `Remedy: either (a) add \`${key}\` to CANONICAL_CAPABILITY_KEYS in ` +
      `adapters/_shared/src/closing_summary_capability_keys.ts and route it ` +
      `via KEY_OWNER_SKILL, or (b) delete the stale \`MUST emit\` directive ` +
      `from SKILL.md. The bidirectional invariant (STE-320 AC-4) requires ` +
      `the const and the SKILL.md directive set to round-trip exactly.`,
    `Context: file=${file}, key=${key}, probe=closing_summary_capability_keys, severity=error`,
  ].join("\n");
}

/**
 * Reverse-leg scan: walk every `MUST emit \`<key>\`` directive in the given
 * SKILL.md file and emit a violation for each key NOT present in the
 * canonical const. Implements the second half of STE-320 AC-4's bidirectional
 * invariant — the existing scanSkillFile() handles the forward leg
 * (const → directive presence), this handles the reverse (directive → const
 * membership).
 */
function scanSkillFileForOrphanDirectives(
  absPath: string,
  projectRoot: string,
  registeredKeys: ReadonlySet<string>,
): ClosingSummaryCapabilityKeysViolation[] {
  const file = readSkillFile(absPath, projectRoot);
  if (file === null) return [];
  const { content, rel } = file;
  const violations: ClosingSummaryCapabilityKeysViolation[] = [];
  // Mirror the AC-4 scope-clarification: regex captures the FIRST backticked
  // key after `MUST emit`. The compound-form `\` / \`` continuation case
  // (e.g., the `tracker_local_orphan_local` / `milestone_local_orphan` pair
  // at /spec-write SKILL.md L327) intentionally captures only the head key
  // per STE-320's Requirement-section spec-prose-hygiene carve-out.
  const re = /MUST emit\s*`([a-z_]+)`/g;
  const seen = new Set<string>();
  let match: RegExpExecArray | null;
  while ((match = re.exec(content)) !== null) {
    const key = match[1]!;
    if (registeredKeys.has(key)) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    const reason = `orphan MUST-emit directive: \`${key}\` not in CANONICAL_CAPABILITY_KEYS`;
    violations.push({
      file: absPath,
      line: 1,
      reason,
      note: `${rel}:1 — ${reason}`,
      message: buildOrphanDirectiveMessage(rel, key),
      severity: "error",
      missingKey: key,
    });
  }
  return violations;
}

export async function runClosingSummaryCapabilityKeysProbe(
  projectRoot: string,
): Promise<ClosingSummaryCapabilityKeysReport> {
  const skillsByOwner: Record<string, CapabilityKey[]> = {};
  for (const key of CANONICAL_CAPABILITY_KEYS) {
    const owner = KEY_OWNER_SKILL[key];
    (skillsByOwner[owner] ??= []).push(key);
  }
  const violations: ClosingSummaryCapabilityKeysViolation[] = [];
  for (const [owner, keys] of Object.entries(skillsByOwner)) {
    const candidates = [
      join(projectRoot, "plugins", "dev-process-toolkit", "skills", owner, "SKILL.md"),
      join(projectRoot, ".claude", "skills", owner, "SKILL.md"),
    ];
    // If neither candidate exists, the owner skill is missing — vacuous;
    // missing-skill hygiene belongs to `/setup`'s scaffolding contract,
    // not to this probe.
    for (const path of candidates) {
      if (!existsSync(path)) continue;
      violations.push(...scanSkillFile(path, projectRoot, keys));
    }
  }
  // Reverse leg of the bidirectional invariant (STE-320 AC-4): scan
  // /spec-write SKILL.md for `MUST emit \`<key>\`` directives whose key is
  // NOT registered in CANONICAL_CAPABILITY_KEYS. Scope is /spec-write only
  // per the AC's scope clarification — other skills (`deps`, `setup`,
  // `implement`, `gate-check`) carry their own MUST-emit directives that
  // live outside this probe's registry (deliberate carve-out — the registry
  // is /spec-write-anchored per STE-238 origin).
  const registeredKeys = new Set<string>(CANONICAL_CAPABILITY_KEYS);
  const specWriteCandidates = [
    join(projectRoot, "plugins", "dev-process-toolkit", "skills", "spec-write", "SKILL.md"),
    join(projectRoot, ".claude", "skills", "spec-write", "SKILL.md"),
  ];
  for (const path of specWriteCandidates) {
    if (!existsSync(path)) continue;
    violations.push(
      ...scanSkillFileForOrphanDirectives(path, projectRoot, registeredKeys),
    );
  }
  return { violations };
}
