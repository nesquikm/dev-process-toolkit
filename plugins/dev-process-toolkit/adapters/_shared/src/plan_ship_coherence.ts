// plan_ship_coherence — /gate-check probe (STE-369).
//
// Invariant (AC-STE-369.1): every `specs/plan/archive/M<N>.md` carrying a
// `shipped_in: v<X.Y.Z>` frontmatter stamp must resolve to a `## [X.Y.Z]`
// heading in CHANGELOG.md. A missing heading or a malformed stamp value is
// an ERROR-severity violation (corrupt stamp) in the NFR-10 canonical shape
// naming the plan, the stamp value, and the remedy.
//
// STE-874: the heading lookup runs only for a project that keeps a changelog
// through the toolkit. When the release files the project declares
// (`release.files` in `specs/settings.yaml`, or the legacy CLAUDE.md
// `## Release Files` block) are readable and hold no entry of kind
// `changelog`, a well-formed `v<X.Y.Z>` stamp is not matched against
// CHANGELOG.md headings, whatever the file holds; it is counted in one notes
// row and the plan flows on to the sibling leg like a resolved one. A missing or unreadable declaration keeps the lookup.
// The malformed-stamp check does not depend on the declaration.
//
// Scope guard: the LOCAL walk is archive-only — live plans under `specs/plan/`
// are exempt by construction. The one reader outside that scope is the STE-588
// sibling leg: for a stamped plan that spans repositories it reads each
// sibling's plan at BOTH its live and its archive path, outside `projectRoot`,
// because a sibling that has not archived yet still holds its plan live.
//
// Violation shape mirrors probe #16 (`archive_plan_status.ts`): `note` is
// `<repo-relative-file>:<line> — <reason>`, `message` is the multi-line
// canonical shape with `Remedy:` and `Context:` sub-lines.

import { readdir, readFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { basename, isAbsolute, join, relative, sep } from "node:path";
// Union grammar: `M<N>` and `M_<epic-key>` archived plans are both walked.
import { PLAN_FILENAME_RE, compareMilestoneTokens } from "./milestone_token";
import { normalizeFrontmatterSource } from "./frontmatter";
// STE-546: probe #63 also grades the two RELEASE SURFACES against each other.
// Registered here by EXTENSION rather than as a new probe id — a new number
// drags sixty pinned sites across fifteen files, and the subject is the same
// one this probe already owns: what a plan's `shipped_in:` stamp claims shipped.
import { runReleaseSurfaceAgreement } from "./release_surface_agreement";
// STE-588: a shipped plan that spans repositories is graded against its
// sibling half too. Siblings are located through the shared spanning reader
// and the sibling's plan is read through `./sibling_release` — this module
// never parses the declaration itself.
import { SpansReposError, resolveSpansRepos, type SiblingState } from "./spans_repos";
import {
  malformedDeclarationReason,
  readSiblingPlan,
  refusalLine,
  siblingPlanPaths,
} from "./sibling_release";
import { sameRepository } from "./target_repo";
import { detectSettingsSource, SETTINGS_FILE } from "./project_settings";
import { UNRELEASED_STAMP, changelogUnversionedAt } from "./active_plan_ship_ready";
// STE-874: the declared release files come from the one release-config reader;
// this module never parses the declaration itself.
import { readDeclaredReleaseFiles, readReleaseMode } from "./release_config";
// STE-925: the gate entry asks where an unstamped plan's archive move lives.
import { PROTECTED_TRUNKS } from "./branch_proposal";
import { resolveTrunkSha } from "./skip_baseline";

const PROBE = "plan_ship_coherence";

/**
 * Canonical post-merge ship ceremony recipe. Shared verbatim with
 * docs/ship-milestone-reference.md (STE-370) — edit here, mirror there.
 */
export const SHIP_CEREMONY_RECIPE = [
  "1. /spec-archive M<N> — only when FRs are still active (skip if already archived)",
  "2. /ship-milestone M<N> — bump the release files, regenerate docs, release commit",
  "3. /pr — push the branch and open the pull request",
].join("\n");

/**
 * The closed set of conditions this probe reports (STE-574).
 *
 * `unshipped_debt` is legitimate transient state between /implement's archival
 * commit and /ship-milestone's release commit; the others are not. A
 * consumer that needs to tell them apart reads this field instead of matching
 * on `reason` prose, which is pinned bytes and not a classification.
 *
 * `sibling_unshipped` (STE-588) is a shipped spanning plan whose sibling half
 * cannot be graded as agreeing with it.
 */
export type PlanShipCoherenceViolationKind =
  | "unshipped_debt"
  | "corrupt_stamp"
  | "surface_disagreement"
  | "sibling_unshipped";

export interface PlanShipCoherenceViolation {
  kind: PlanShipCoherenceViolationKind;
  file: string;
  line: number;
  reason: string;
  note: string; // `file:line — reason` per STE-82
  message: string; // NFR-10 canonical multi-line shape
}

export interface PlanShipCoherenceReport {
  violations: PlanShipCoherenceViolation[];
  notes: string[];
}

const STAMP_RE = /^(?:v(\d+\.\d+\.\d+)|unreleased)$/;

interface FieldHit {
  present: boolean;
  value: string;
  line: number; // 1-based line number in the file
}

/** Scan the frontmatter block for a scalar key, keeping its line number. */
function scanFrontmatterField(content: string, key: string): FieldHit {
  const out: FieldHit = { present: false, value: "", line: 0 };
  // Fold BOM + CRLF/lone-CR first, or a Windows-authored file reads as
  // having no frontmatter and this check silently passes on an unparsed file.
  content = normalizeFrontmatterSource(content);
  if (!content.startsWith("---\n")) return out;
  const closeIdx = content.indexOf("\n---", 4);
  if (closeIdx < 0) return out;
  const fmLines = content.slice(4, closeIdx).split("\n");
  for (let i = 0; i < fmLines.length; i++) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/.exec(fmLines[i]!);
    if (!m || m[1] !== key) continue;
    // +2: one for the leading `---\n`, one for 1-based line numbering.
    out.present = true;
    out.value = (m[2] ?? "").trim();
    out.line = i + 2;
  }
  return out;
}

/** Build the full violation record: `note` per STE-82, `message` per NFR-10. */
function makeViolation(
  kind: PlanShipCoherenceViolationKind,
  file: string,
  rel: string,
  line: number,
  reason: string,
  remedy: string,
  stamp: string,
): PlanShipCoherenceViolation {
  return {
    kind,
    file,
    line,
    reason,
    note: `${rel}:${line} — ${reason}`,
    message: [
      `${PROBE}: ${reason}`,
      `Remedy: ${remedy}`,
      `Context: file=${rel}, shipped_in=${stamp}, probe=${PROBE}`,
    ].join("\n"),
  };
}

async function listArchivePlans(projectRoot: string): Promise<string[]> {
  const dir = join(projectRoot, "specs", "plan", "archive");
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((e) => e.isFile() && PLAN_FILENAME_RE.test(e.name))
      .map((e) => join(dir, e.name))
      .sort();
  } catch {
    return [];
  }
}

/** Collect the set of `## [X.Y.Z]` heading versions in CHANGELOG.md. */
async function readChangelogVersions(projectRoot: string): Promise<Set<string>> {
  const versions = new Set<string>();
  let content: string;
  try {
    content = await readFile(join(projectRoot, "CHANGELOG.md"), "utf-8");
  } catch {
    return versions;
  }
  for (const line of content.split("\n")) {
    const m = /^##\s*\[(\d+\.\d+\.\d+)\]/.exec(line);
    if (m) versions.add(m[1]!);
  }
  return versions;
}

/**
 * STE-874 — whether a `v<X.Y.Z>` stamp is held to a CHANGELOG.md heading.
 * False only when the declared release files are readable and none is of kind
 * `changelog`; a missing or unreadable declaration (the reader throws) keeps
 * the lookup. Also false under `release.mode: external`.
 */
function headingLookupApplies(projectRoot: string): boolean {
  // STE-883 — under `release.mode: external` an outside releaser writes the
  // CHANGELOG heading after the merge, maybe at another version, so the stamp
  // is not held to one. A settings file the loader refuses keeps the lookup.
  try {
    if (readReleaseMode(projectRoot) === "external") return false;
  } catch {
    return true;
  }
  try {
    return readDeclaredReleaseFiles(projectRoot).some((entry) => entry.kind === "changelog");
  } catch {
    return true;
  }
}

/** One shipped archived plan, as the sibling leg grades it. */
interface ShippedPlan {
  readonly file: string;
  readonly rel: string;
  readonly milestone: string;
  readonly content: string;
  readonly stampLine: number;
  readonly stamp: string;
}

/** One plan's sibling leg: its violation rows and its pending-note entries. */
interface SiblingLegResult {
  readonly violations: PlanShipCoherenceViolation[];
  readonly pending: string[];
}

/**
 * STE-588 — grade one shipped plan against its sibling halves. Vacuous unless
 * the plan spans repositories. Every row names the LOCAL plan, so the resume
 * classifier selects it.
 */
async function gradeSiblingLeg(projectRoot: string, plan: ShippedPlan): Promise<SiblingLegResult> {
  const { milestone, rel } = plan;
  const violations: PlanShipCoherenceViolation[] = [];
  const pending: string[] = [];
  // Every sibling row shares the local plan's file, stamp line and stamp.
  const violation = (reason: string, remedy: string): void => {
    violations.push(
      makeViolation("sibling_unshipped", plan.file, rel, plan.stampLine, reason, remedy, plan.stamp),
    );
  };
  const pend = (sibling: string, state: "unlocatable" | "no plan" | "unshipped"): void => {
    pending.push(`${milestone} → ${sibling} (${state})`);
  };
  const orDrop = (sibling: string): string =>
    `or drop ${sibling} from the repositories ${rel} declares if the milestone does not span it.`;

  let siblings: SiblingState[];
  try {
    siblings = await resolveSpansRepos({
      planBody: plan.content,
      milestone,
      invokingRepo: projectRoot,
    });
  } catch (e) {
    if (!(e instanceof SpansReposError)) throw e;
    // Per-plan containment: a refusing declaration is this plan's row, never a throw.
    // The parser's refusal is carried by its BODIES — its first line already rides
    // the reason — so this row keeps one Remedy: line and one Context: line.
    violation(
      malformedDeclarationReason(milestone, e.message),
      `rewrite the repository declaration in ${rel}: ${refusalLine(e.message, "Remedy")}`,
    );
    return { violations, pending };
  }
  const shipPartial = scanFrontmatterField(plan.content, "ship_partial").value === "true";
  for (const sibling of siblings) {
    if (sibling.self) continue;
    if (sibling.root === null) {
      // Unlocatable on this machine: a note, never a violation, and never silent.
      pend(sibling.name, "unlocatable");
      continue;
    }
    const siblingPlan = await readSiblingPlan(sibling.root, milestone);
    if (siblingPlan === null) {
      if (shipPartial) {
        // `ship_partial: true` downgrades ONLY the no-plan trigger, to a note.
        pend(sibling.name, "no plan");
        continue;
      }
      const [archived, live] = siblingPlanPaths(sibling.root, milestone);
      violation(
        `sibling ${sibling.name} holds no plan for ${milestone} at ${live} or ${archived} (no plan)`,
        `have ${sibling.name} plan ${milestone} from its own session — not from here, ${orDrop(sibling.name)}`,
      );
      continue;
    }
    // Disagreement: the sibling's own declaration must locate this repository.
    let namesBack: boolean;
    // A sibling whose OWN declaration refuses cannot name anything back; its
    // refusal is kept so the remedy points at that declaration, not at a
    // missing entry.
    let refusal: string | null = null;
    try {
      const back = await resolveSpansRepos({
        planBody: siblingPlan.body,
        milestone,
        invokingRepo: sibling.root,
      });
      namesBack = back.some((s) => s.root !== null && sameRepository(s.root, projectRoot));
    } catch (e) {
      if (!(e instanceof SpansReposError)) throw e;
      namesBack = false;
      refusal = e.message;
    }
    if (!namesBack) {
      const disagreement = `sibling ${sibling.name}'s ${milestone} plan at ${siblingPlan.file} does not name this repo back`;
      if (refusal === null) {
        violation(
          disagreement,
          `declare this repository in the repositories ${siblingPlan.file} spans, ${orDrop(sibling.name)}`,
        );
      } else {
        violation(
          `${disagreement}: its own repository declaration refuses to parse`,
          `repair the repository declaration in ${siblingPlan.file} — ${refusalLine(refusal, "Refusing")} ${refusalLine(refusal, "Remedy")}`,
        );
      }
      continue;
    }
    // An agreeing sibling with no well-formed stamp is pending, never a violation.
    const siblingStamp = siblingPlan.frontmatter["shipped_in"];
    // STE-690 — an `unreleased` sibling stamp is shipped only under the
    // SIBLING's own `changelog_unversioned: true`, never this repository's.
    const siblingUnreleased =
      typeof siblingStamp === "string" &&
      siblingStamp.trim() === UNRELEASED_STAMP &&
      !changelogUnversionedAt(sibling.root);
    if (typeof siblingStamp !== "string" || !STAMP_RE.test(siblingStamp.trim()) || siblingUnreleased) {
      pend(sibling.name, "unshipped");
    }
  }
  return { violations, pending };
}

/**
 * Scan every `specs/plan/archive/M*.md` under `projectRoot` and check each
 * `shipped_in` stamp against the CHANGELOG.md release headings — unless the
 * declared release files are readable and hold no changelog (STE-874), in
 * which case no heading is looked for; a stamped
 * plan that spans repositories also has its sibling halves graded (STE-588),
 * reading each sibling's plan at its live and its archive path. Pure
 * function — no side effects, no writes.
 *
 * Call site: `/gate-check` conformance probes + the STE-369 integration
 * test at `tests/gate-check-plan-ship-coherence.test.ts` and the STE-588
 * sibling suite at `tests/m_79b1f6-ste-588-sibling-coherence.test.ts`.
 */
export async function runPlanShipCoherenceProbe(
  projectRoot: string,
): Promise<PlanShipCoherenceReport> {
  const files = await listArchivePlans(projectRoot);
  const changelogVersions = await readChangelogVersions(projectRoot);
  const violations: PlanShipCoherenceViolation[] = [];
  const notes: string[] = [];
  const parked: string[] = [];
  const pendingSiblings: string[] = [];
  // STE-690 — the `unreleased` stamp is legal only under the project's own
  // `changelog_unversioned: true`; read the flag once per call.
  const unversioned = changelogUnversionedAt(projectRoot);
  // STE-874 — read the declared release files once per call.
  const lookupHeading = headingLookupApplies(projectRoot);
  let unresolvedStamps = 0;
  // STE-707 AC-STE-707.6 — cite the home the flag is read from.
  const onSettingsFile = detectSettingsSource(projectRoot) === "settings";
  const unversionedHome = onSettingsFile ? `\`${SETTINGS_FILE}\`` : "CLAUDE.md's `## Docs`";
  const unversionedKey = onSettingsFile ? "docs.changelog_unversioned" : "changelog_unversioned";

  for (const file of files) {
    let content: string;
    try {
      content = await readFile(file, "utf-8");
    } catch {
      continue;
    }
    const rel = relative(projectRoot, file);
    const shippedIn = scanFrontmatterField(content, "shipped_in");
    // `shipped_in: null` is the plan template's pre-ship sentinel (present
    // from plan creation, replaced by stampShippedIn at ship time). Treat it
    // — and an empty value — as unstamped so a mid-ceremony archived plan
    // classifies as unshipped debt, never as a corrupt stamp.
    if (!shippedIn.present || shippedIn.value === "null" || shippedIn.value === "") {
      const shipState = scanFrontmatterField(content, "ship_state");
      if (shipState.present && shipState.value === "parked") {
        // AC-STE-369.3 — parked plans pass, surfaced via a NOTES row so
        // parking never becomes a silent get-to-green stamp.
        // listArchivePlans filtered on PLAN_FILENAME_RE, so basename is the milestone.
        parked.push(basename(file, ".md"));
        continue;
      }
      // AC-STE-369.2 — neither stamped nor parked: unshipped debt.
      violations.push(
        makeViolation(
          "unshipped_debt",
          file,
          rel,
          1,
          `archived plan ${rel} has neither a shipped_in stamp nor ship_state: parked (unshipped debt)`,
          `run the post-merge ship ceremony:\n${SHIP_CEREMONY_RECIPE}\n` +
            `If new work superseded ${rel.split("/").pop()!.replace(/\.md$/, "")} and it will never ship, park it instead: add \`ship_state: parked\` to the frontmatter of ${rel} (the field /spec-archive --parked writes at move time)`,
          "<absent>",
        ),
      );
      continue;
    }

    const stampLine = shippedIn.line || 1;
    const stampMatch = STAMP_RE.exec(shippedIn.value);
    const isUnreleased = shippedIn.value === UNRELEASED_STAMP;
    if (!stampMatch || (isUnreleased && !unversioned)) {
      const remedy = isUnreleased
        ? `the \`${UNRELEASED_STAMP}\` stamp is legal only when ${unversionedHome} declares ` +
          `\`${unversionedKey}: true\`; declare it, or rewrite the shipped_in stamp in ${rel} as v<X.Y.Z> ` +
          `matching the \`## [X.Y.Z]\` CHANGELOG.md heading of the release that shipped this milestone.`
        : `rewrite the shipped_in stamp in ${rel} as v<X.Y.Z> matching the ` +
          `\`## [X.Y.Z]\` CHANGELOG.md heading of the release that shipped this milestone.`;
      violations.push(
        makeViolation(
          "corrupt_stamp",
          file,
          rel,
          stampLine,
          `malformed shipped_in stamp in ${rel}: expected v<X.Y.Z>, observed: ${shippedIn.value} (corrupt stamp)`,
          remedy,
          shippedIn.value,
        ),
      );
      continue;
    }

    const version = stampMatch[1];
    if (version === undefined) {
      // STE-690 — under `changelog_unversioned: true` an `unreleased` stamp
      // names no CHANGELOG heading, so none is looked for.
    } else if (!lookupHeading) {
      // STE-874 — no changelog is declared, so the stamp names no heading to find.
      // Counted for the notes row whatever a stray CHANGELOG.md holds.
      unresolvedStamps += 1;
    } else if (!changelogVersions.has(version)) {
      violations.push(
        makeViolation(
          "corrupt_stamp",
          file,
          rel,
          stampLine,
          `shipped_in stamp ${shippedIn.value} in ${rel} has no matching ## [${version}] heading in CHANGELOG.md (corrupt stamp)`,
          `fix the shipped_in stamp in ${rel} to the version of the CHANGELOG.md ` +
            `release heading that actually shipped this milestone, or ship the release so the \`## [${version}]\` heading exists.`,
          shippedIn.value,
        ),
      );
      continue;
    }

    // STE-588 — the sibling leg, graded per plan so one plan's rows stay together.
    const leg = await gradeSiblingLeg(projectRoot, {
      file,
      rel,
      milestone: basename(file, ".md"),
      content,
      stampLine,
      stamp: shippedIn.value,
    });
    violations.push(...leg.violations);
    pendingSiblings.push(...leg.pending);
  }

  // STE-546 — the release-surface agreement rows, in this probe's own shape.
  // Vacuous (zero rows) unless the README carries the banner marker, the
  // CHANGELOG has a parseable release heading, and some plan carries a real
  // shipped stamp; see `checkReleaseSurfaceAgreement`.
  for (const row of await runReleaseSurfaceAgreement(projectRoot)) {
    const reason = `release surfaces disagree on ${row.field}: ${row.detail}`;
    violations.push({
      kind: "surface_disagreement",
      file: join(projectRoot, "README.md"),
      line: 1,
      reason,
      note: `README.md:1 — ${reason}`,
      message: [
        `${PROBE}: ${reason}`,
        `Remedy: rewrite README.md's \`Latest:\` line so its version, codename and milestone ` +
          `match the CHANGELOG entry of the released version and the plan whose \`shipped_in:\` ` +
          `stamp names it. The \`kind: regex\` release-file entry rewrites the version ONLY, so ` +
          `the codename and the milestone are hand-written.`,
        `Context: file=README.md, field=${row.field}, expected=${row.expected ?? "<none>"}, ` +
          `found=${row.found ?? "<none>"}, probe=${PROBE}`,
      ].join("\n"),
    });
  }

  if (parked.length > 0) {
    // Single GATE PASSED WITH NOTES row enumerating every parked milestone.
    // Numeric ids sort numerically and precede epic-keyed ids (lexical).
    parked.sort(compareMilestoneTokens);
    notes.push(`parked milestones: ${parked.join(", ")}`);
  }
  if (pendingSiblings.length > 0) {
    // STE-588 — one aggregated row for every pending sibling, never silent.
    notes.push(`siblings awaiting release: ${pendingSiblings.join(", ")}`);
  }
  if (unresolvedStamps > 0) {
    // STE-874 — one row per report for every stamp whose heading lookup was skipped.
    notes.push(
      `shipped_in stamps not resolved to a CHANGELOG heading: ${unresolvedStamps} (no changelog release file is declared)`,
    );
  }

  return { violations, notes };
}

// ---------------------------------------------------------------------------
// STE-925 — the gate entry: a plan archived on this branch awaits its release.
//
// /implement M<N> close archives the plan in the same commit as the work, and
// only /ship-milestone's release commit stamps shipped_in. So the gate run
// before the close commit always reported unshipped debt, and every close
// needed an operator to commit on a red gate.
//
// The PROBE does not change: `runPlanShipCoherenceProbe` still reports the
// debt, so epic close, the resume classifier and /ship-milestone's debt scan
// read it as before. Only the entry the gate runs for #63 grades where the
// archive move lives. A plan whose archived file is absent from
// merge-base(HEAD, trunk), for the local trunk and every remote-tracking
// trunk, was archived on this branch: it is one notes row. A plan already
// archived on any trunk is still debt, and every doubt — no git, no local
// trunk, a path outside the repository, any git error — keeps the violation
// (fail closed). Not covered: an untracked or ignored archived plan reads as
// archived on this branch (see STE-925's known limits).
// ---------------------------------------------------------------------------

function gitLine(cwd: string, args: readonly string[]): { ok: boolean; out: string } {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
  const proc = Bun.spawnSync(["git", "-C", cwd, ...args], { stdout: "pipe", stderr: "pipe", env });
  return { ok: proc.exitCode === 0, out: proc.stdout.toString().trim() };
}

/**
 * Every trunk commit this checkout may have departed from: the local trunk's merge-base with HEAD
 * (`resolveTrunkSha`), then each remote-tracking trunk's (`refs/remotes/<remote>/<trunk>`), so a
 * branch cut from `origin/main` while local `main` lags is graded against what it was cut from.
 * `null` when there is no local trunk or any lookup fails (fail closed).
 */
function trunkBases(cwd: string): string[] | null {
  const local = resolveTrunkSha(cwd);
  if (local === null) return null;
  const refs = gitLine(cwd, ["for-each-ref", "--format=%(refname)", ...PROTECTED_TRUNKS.map((t) => `refs/remotes/*/${t}`)]);
  if (!refs.ok) return null;
  const bases = [local];
  for (const ref of refs.out.split("\n").filter((r) => r !== "")) {
    const base = gitLine(cwd, ["merge-base", "HEAD", ref]);
    if (!base.ok || base.out === "") return null;
    bases.push(base.out);
  }
  return bases;
}

/**
 * True only on a definite answer that `file` is absent from every trunk commit
 * this checkout may have departed from. Any doubt answers false.
 */
export function archivedOnBranch(projectRoot: string, file: string): boolean {
  const top = gitLine(projectRoot, ["rev-parse", "--show-toplevel"]);
  if (!top.ok || top.out === "") return false;
  let root: string;
  let abs: string;
  try {
    root = realpathSync(top.out);
    abs = realpathSync(file);
  } catch {
    return false;
  }
  const rel = relative(root, abs);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return false;
  const bases = trunkBases(projectRoot);
  if (bases === null) return false;
  const path = rel.split(sep).join("/");
  return bases.every((base) => {
    const listed = gitLine(root, ["ls-tree", "--name-only", base, "--", path]);
    return listed.ok && listed.out === "";
  });
}

/**
 * The entry `/gate-check` runs for probe #63: the probe, with every
 * `unshipped_debt` row whose plan was archived on this branch moved into one
 * notes row. Every other row, and every other kind, is unchanged.
 */
export async function runPlanShipCoherenceGate(projectRoot: string): Promise<PlanShipCoherenceReport> {
  const report = await runPlanShipCoherenceProbe(projectRoot);
  const awaiting: string[] = [];
  const violations = report.violations.filter((v) => {
    if (v.kind !== "unshipped_debt" || !archivedOnBranch(projectRoot, v.file)) return true;
    awaiting.push(basename(v.file, ".md"));
    return false;
  });
  if (awaiting.length === 0) return report;
  const notes = [
    ...report.notes,
    `awaiting release: ${awaiting.join(", ")} (archived on this branch; /ship-milestone stamps shipped_in)`,
  ];
  return { violations, notes };
}
