// STE-618 (M_2306b6) — the live-proof gate, SYNTHETIC suite.
//
// This suite grades synthetic plans and synthetic (unstamped) bundles through
// `adapters/_shared/src/live_proof_gate.ts`. The REAL-plan suite does not exist
// yet: it lands in one commit with the two live bundles, after the operator's
// live runs (STE-618 § What gets built item 5). Until then the real plan's
// Live proof rows read `pending`, the front door over it exits 1 naming
// `pending`, and the closing guard below stays quiet.
//
// THE CONTRACT THIS SUITE DEFINES (the implementer builds to it):
//
//   gradeLiveProof({ repoRoot, planPath }) → {
//     verdict: "pass" | "fail",
//     mode: "pre-release" | "post-release" | "stamp-without-release" | null,
//     reason?: string | null,          // plan-level code, e.g. plan-not-found
//     trackers: { jira: TrackerResult, linear: TrackerResult },
//   }
//   TrackerResult = { outcome: "pass" | "fail", reason: <bare code>, detail?: string }
//
//   `planPath` is repo-relative and spelled at the ACTIVE path
//   (`specs/plan/<M>.md`); the gate resolves it at that path or at
//   `specs/plan/archive/<M>.md`.
//
//   realPlanSuiteGuard({ repoRoot, fr, planPath, suitePath }) →
//     { ok: boolean, reason: "real-plan-suite-missing" | null, detail: string }
//
//   The bundle directory holds `bundle.json` (the grader's
//   `writeEvidenceBundle`) and `verdict.json` (the grader's verdict artifact —
//   the RECORDED outcome, and the recorded scenario id set as its `scenarios`
//   keys). The bundle is exactly those two files: the plan row's hash is the
//   grader's ONE exported `bundleHash(dir)` over them, and any other file in
//   the directory is ignored. A row's `Spaces` cell lists the keys the
//   bundle's items must carry: the Jira project keys every Jira item key
//   carries, or the Linear team key every Linear issue key carries.
//
//   Siblings (AC.10): for each property P the gate source carries exactly one
//   `@property-begin P` and one `@property-end P` marker, and between them
//   exactly one `= true;` — the switch. The sibling is the module with that
//   switch flipped to `= false;` (tests/_sited-mutation.ts), loaded from a
//   scratch copy whose relative imports point at the real source directory.

import { undoGateCheckM_d1e7b1 } from "./_m_d1e7b1_ste825_gate_check"; // Amended by AC-STE-825.3 (M_d1e7b1); Amended by AC-STE-756.6 (M_d1e7b1)
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";

import { behaviourDigest, gradeBundle, writeEvidenceBundle, type LiveBundle, type LiveVerdict } from "../adapters/_shared/src/shared_tracker_live_grader";
import { measurePlanSubsections, PLAN_NARRATIVE_WORD_CAP, scanPlanNarrativeAltitude } from "../adapters/_shared/src/scan_plan_narrative_altitude";
import { buildPassingBundle, breakScenario, NONCE, PLUGIN_VERSION, removeSessions, sessionsOf, type BuildOptions } from "./_live_bundle_fixtures";
import { mutateInRegion } from "./_sited-mutation";

// ---------------------------------------------------------------------------
// fixed places
// ---------------------------------------------------------------------------

const PLUGIN = realpathSync(join(import.meta.dir, ".."));
const REPO = realpathSync(join(PLUGIN, "..", ".."));
const SRC = join(PLUGIN, "adapters", "_shared", "src");
const GATE_PATH = join(SRC, "live_proof_gate.ts");
const GRADER_PATH = join(SRC, "shared_tracker_live_grader.ts");
const PLUGIN_REL = "plugins/dev-process-toolkit";
const BUNDLE_BASE = `${PLUGIN_REL}/tests/fixtures/shared-tracker-live`;
const VERDICT_FILE = "verdict.json";
const RUN_DATE = "2026-09-21";
// RE-BASED (operator ruling 2026-10-02, M_6c25dd): the freeze kept its line
// sets and moved its base from dafb1edb to 4abf5ec2, the last M_6c25dd
// implementation commit, whose step-3 rewrite (+5 lines) and probe row #86
// were drift against the old base. The epic-close line moved 260 -> 265 with it.
// RE-BASED (operator ruling 2026-10-13, M_866092 / STE-673): the gate-check half
// moved its base from 4abf5ec2 to 927ffeb6, the STE-673 implementation commit,
// whose probe row #87 and "#88" next-probe sentence were drift against the old
// base. The line sets are unchanged.
// RE-BASED (operator ruling 2026-10-21, M_7384cf / STE-680): the gate-check half
// moved its base from 927ffeb6 to 2215ee35, the STE-680 implementation commit,
// whose probe row #88, "#89" next-probe sentence and joined probe #29 line were
// drift against the old base. The line sets are unchanged.
// RE-BASED (operator-delegated ruling 2026-10-21, M_0cac80 / STE-681): the
// gate-check half moved its base from 2215ee35 to 5e3e3c7c, which rewrote probe
// #88's entry in place to describe placement and TODO-regression grading. The
// line sets are unchanged.
// RE-BASED (operator-delegated ruling 2026-10-22, M_bae31f / STE-693): the
// gate-check half moved its base from 5e3e3c7c to a4205f2d, the STE-693
// implementation commit, whose probe row #89, "#90" next-probe sentence and
// joined probe #30 line were drift against the old base. The line sets are
// unchanged.
// RE-BASED (operator pre-granted ruling 2026-11-04, M_94e6f7 / STE-713: one
// gate-check re-base per milestone): the gate-check half moved its base from
// a4205f2d to d2e99048, the single STE-713 gate-check edit commit, which rewrote
// in place lines 43, 51, 72, 73, 74, 76, 77, 80, 139, 150, 156, 161, 167 and 174
// (probes #12, #13, #17, #18, #19, #21, #22, #25, #52, #63, #69, #74, #80 and
// #87 gain their settings-file arms). Same line count; the line sets are unchanged.
// RE-BASED (operator ruling 2026-11-04, M_7bc805 / STE-715), pre-granted once for
// the milestone: the gate-check half moved its base from d2e99048 to c51843d8,
// the STE-715 line-9 edit commit, which changed line 9 and nothing else: it
// kept its v3.0.0 text and gained one sentence naming the outcome call. Same line
// count; PERMITTED_LINES and its pin are unchanged.
// RE-BASED (operator pre-granted ruling R5, 2026-11-04, M_fd9a03 / AC-STE-723.9,
// AC-STE-724.17, AC-STE-725.8), once for the milestone: the gate-check half moved
// its base from c51843d8 to 7378f22c, the milestone's single gate-check edit
// commit, which changed lines 177 (row 90, optimizations_reuse_only), 230 (the
// joined probe #31 line that pays for it), 248 (#90 -> #91), 252 (the reuse
// knob sentence), 265 (the `(reused)` clause), 268 (the `dpt-reuse:` fresh-run
// sentence) and the two `## Rules` lines 336 and 337. Same line count;
// PERMITTED_LINES and its pin are unchanged.
const KICKOFF = "7378f22c";
// RE-BASED (operator ruling 2026-10-12, M_1e0717 / STE-670): the ship-milestone
// half of the freeze moved its base to 134fe2e6 (the v2.95.1 merge, parent of
// the M_1e0717 spec commit), where lines 91 and 265 hold the same text as at
// 4abf5ec2. The new `### 9b. Explainer video offer` section (AC-STE-670.2) is
// admitted as ONE NAMED hunk — the only new region; every other line stays
// frozen. The gate-check half is NOT part of this ruling and stays on KICKOFF.
const SHIP_KICKOFF = "134fe2e6";
const REAL_PLAN = "specs/plan/M_2306b6.md";
const REAL_PLAN_SUITE = `${PLUGIN_REL}/tests/m_2306b6-ste-618-live-proof-real-plan.test.ts`;
/**
 * The real plan's text, found by the gate's own resolver (AC-STE-618.1: "at
 * either path"). Reading the live path only went red the moment the milestone
 * was archived on its way to the release, although the gate resolves both.
 */
async function realPlanText(): Promise<{ rel: string; text: string }> {
  const r = (await import(GATE_PATH)).resolvePlan(REPO, REAL_PLAN) as { ok: true; rel: string; abs: string } | { ok: false; reason: string; detail: string };
  if (!r.ok) throw new Error(`the real plan does not resolve: ${r.reason} — ${r.detail}`);
  return { rel: r.rel, text: readFileSync(r.abs, "utf-8") };
}
const RELEASED = "2.99.0"; // the base repo's CHANGELOG carries this heading
const UNRELEASED = "2.98.0"; // ...and not this one
const RUN_VERSION = PLUGIN_VERSION; // the plugin version every synthetic bundle records at its run; the base CHANGELOG carries it too
const NEXT_RELEASE = "2.91.0"; // one release newer than RUN_VERSION; the base CHANGELOG carries it
const TRACKERS = ["jira", "linear"] as const;
type Tracker = (typeof TRACKERS)[number];

const PROPERTIES = [
  "regrade",
  "freshness",
  "tracked-only",
  "bundle-hash",
  "registry-set",
  "row-required",
  "stamp-release",
  "live-only",
  "jira-repoint",
] as const;

// ---------------------------------------------------------------------------
// scratch bookkeeping
// ---------------------------------------------------------------------------

const SCRATCH = mkdtempSync(join(realpathSync(tmpdir()), "ste618-gate-"));
afterAll(() => {
  spawnSync("rm", ["-rf", SCRATCH]);
});

let seq = 0;
const uniq = (p: string) => `${p}${(++seq).toString(36)}${randomBytes(3).toString("hex")}`;

function sh(cwd: string, cmd: string, args: string[]): string {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf-8" });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} in ${cwd} exited ${r.status}: ${r.stderr}`);
  return r.stdout;
}

function git(cwd: string, args: string[]): string {
  return sh(cwd, "git", [
    "-c", "user.name=ste618",
    "-c", "user.email=ste618@example.invalid",
    "-c", "core.hooksPath=/dev/null",
    "-c", "commit.gpgsign=false",
    // A fresh `git init` of the whole plugin tree holds every object loose, and
    // `gc --auto` estimates the loose count from ONE fan-out bucket, so content
    // hashes alone decide whether a commit here detaches a background repack —
    // which then races removeTree and reds AC-STE-618.5 ("Directory not empty").
    "-c", "gc.auto=0",
    "-c", "maintenance.auto=false",
    ...args,
  ]);
}

/** rm -rf a directory Bun's rmSync may fail to remove (a git-created .git), and prove it is gone. */
function removeTree(p: string): void {
  spawnSync("rm", ["-rf", p]);
  if (existsSync(p)) throw new Error(`cleanup: ${p} survived rm -rf`);
}

// ---------------------------------------------------------------------------
// the base repository: the plugin tree (tests/ excluded) at HEAD, committed
// ---------------------------------------------------------------------------

interface Base {
  root: string;
  plugin: string;
  digest: { digest: string; files: Record<string, string> };
}

let baseMemo: Base | null = null;
function base(): Base {
  if (baseMemo) return baseMemo;
  const root = join(SCRATCH, "base");
  mkdirSync(root, { recursive: true });
  const tar = spawnSync("sh", ["-c", `git -C "${REPO}" archive HEAD -- ${PLUGIN_REL} ':(exclude)${PLUGIN_REL}/tests' | tar -x -C "${root}"`], { encoding: "utf-8" });
  if (tar.status !== 0) throw new Error(`base: archive failed: ${tar.stderr}`);
  writeFileSync(join(root, ".gitignore"), "node_modules/\n*.local-ignored\n");
  writeFileSync(
    join(root, "CHANGELOG.md"),
    `# Changelog\n\n${[RELEASED, NEXT_RELEASE, RUN_VERSION].map((v) => `## [${v}] — ${RUN_DATE} — "Synthetic"\n\n### Added\n\n- a synthetic release\n`).join("\n")}`,
  );
  mkdirSync(join(root, "specs", "plan", "archive"), { recursive: true });
  mkdirSync(join(root, "specs", "frs", "archive"), { recursive: true });
  writeFileSync(join(root, "specs", "plan", "archive", ".keep"), "");
  writeFileSync(join(root, "specs", "frs", "archive", ".keep"), "");
  git(root, ["init", "-q", "-b", "main"]);
  git(root, ["add", "-A"]);
  git(root, ["commit", "-q", "-m", "chore: synthetic base"]);
  const plugin = join(root, PLUGIN_REL);
  const d = behaviourDigest(plugin);
  if (!d.ok) throw new Error(`base: digest unavailable: ${d.message}`);
  baseMemo = { root, plugin, digest: { digest: d.digest, files: d.files } };
  return baseMemo;
}

/** A full copy of the base repository (its .git included) in a unique scratch directory. */
function copyOfBase(): string {
  const b = base();
  const dir = join(SCRATCH, uniq("copy-"));
  cpSync(b.root, dir, { recursive: true });
  return dir;
}

// ---------------------------------------------------------------------------
// the grader's ONE bundle-hash definition
// ---------------------------------------------------------------------------

async function bundleHashOf(dir: string): Promise<string> {
  const mod = (await import(GRADER_PATH)) as Record<string, unknown>;
  const f = mod.bundleHash;
  if (typeof f !== "function") {
    throw new Error("shared_tracker_live_grader.ts exports no bundleHash(dir) — the plan row's hash has no single definition");
  }
  return String((f as (d: string) => unknown)(dir));
}

// ---------------------------------------------------------------------------
// synthetic bundles and plans
// ---------------------------------------------------------------------------

function digestOver(files: Record<string, string>): string {
  const paths = Object.keys(files).sort();
  return createHash("sha256").update(paths.map((p) => `${files[p]}  ${p}\n`).join("")).digest("hex");
}

function recordedVerdictOf(b: LiveBundle): LiveVerdict {
  return gradeBundle(b, { behaviourDigestNow: b.run.behaviourDigest.digest });
}

/** The registry ids that apply to a tracker now, as the grader grades them. */
function currentIds(t: Tracker): string[] {
  return Object.keys(recordedVerdictOf(buildPassingBundle(t) as unknown as LiveBundle).scenarios).sort();
}

interface Side {
  build?: BuildOptions;
  /** Applied to the bundle BEFORE the recorded verdict is taken. */
  before?: (b: LiveBundle) => void;
  /** Applied to the bundle AFTER the recorded verdict is taken (tampering). */
  after?: (b: LiveBundle) => void;
  verdict?: (v: LiveVerdict) => void;
  synthetic?: boolean;
  recordedDigest?: { digest: string; files: Record<string, string> };
  /** Applied to the bundle directory after its hash was taken. */
  afterHash?: (absDir: string) => void;
  row?: Partial<Row> | "pending" | "absent";
  /** Write no bundle directory at all. */
  noBundle?: boolean;
  /** Raw bundle.json bytes instead of a built bundle. */
  rawBundle?: string;
}

interface Row {
  tracker: string;
  bundle: string;
  date: string;
  nonce: string;
  spaces: string;
  hash: string;
}

interface Scenario {
  m: string;
  planPath: string;
  dirs: Record<Tracker, string>;
  rows: Record<Tracker, Row | null>;
}

interface SetupOptions {
  jira?: Side;
  linear?: Side;
  shippedIn?: string;
  where?: "active" | "archive" | "both" | "neither";
  section?: boolean;
  extraRows?: Row[];
}

function renderPlan(m: string, rows: Row[], o: { shippedIn?: string; section?: boolean }): string {
  const lines = [
    "---",
    `milestone: ${m}`,
    "status: active",
    "archived_at: null",
    `shipped_in: ${o.shippedIn ?? "null"}`,
    "---",
    "",
    "# Implementation Plan",
    "",
    `## ${m} — Synthetic {#${m}}`,
    "",
    "**Goal:** a synthetic plan for the live-proof gate suite.",
    "",
  ];
  if (o.section !== false) {
    lines.push(
      "### Live proof",
      "",
      "| Tracker | Bundle | Run date | Nonce | Spaces | Bundle hash |",
      "|---------|--------|----------|-------|--------|-------------|",
      ...rows.map((r) => `| ${r.tracker} | ${r.bundle} | ${r.date} | ${r.nonce} | ${r.spaces} | ${r.hash} |`),
      "",
    );
  }
  lines.push("### Out of scope", "", "Nothing.", "");
  return lines.join("\n");
}

async function setup(repoRoot: string, o: SetupOptions = {}): Promise<Scenario> {
  const m = uniq("M_s");
  const dirs = {} as Record<Tracker, string>;
  const rows = {} as Record<Tracker, Row | null>;
  const digest = base().digest;
  for (const t of TRACKERS) {
    const side: Side = o[t] ?? {};
    const rel = `${BUNDLE_BASE}/${t}-${RUN_DATE}-${NONCE}-${m.toLowerCase()}`;
    dirs[t] = rel;
    const abs = join(repoRoot, rel);
    if (!side.noBundle) {
      if (side.rawBundle !== undefined) {
        mkdirSync(abs, { recursive: true });
        writeFileSync(join(abs, "bundle.json"), side.rawBundle);
        writeFileSync(join(abs, VERDICT_FILE), "{}\n");
      } else {
        const b = buildPassingBundle(t, side.build ?? {}) as unknown as LiveBundle;
        b.synthetic = side.synthetic ?? false;
        const rd = side.recordedDigest ?? digest;
        b.run.behaviourDigest = { digest: rd.digest, files: { ...rd.files } };
        b.run.belowFloorDigest = rd.digest; // S6: the below-floor copy ran the tree under test
        side.before?.(b);
        const v = recordedVerdictOf(b);
        side.verdict?.(v);
        side.after?.(b);
        const w = writeEvidenceBundle(b, abs);
        if (!w.ok) throw new Error(`fixture: the synthetic bundle was refused for privacy: ${JSON.stringify(w.violations.slice(0, 3))}`);
        writeFileSync(join(abs, VERDICT_FILE), `${JSON.stringify(v, null, 2)}\n`);
      }
    }
    const hash = side.noBundle ? "a".repeat(64) : await bundleHashOf(abs);
    side.afterHash?.(abs);
    if (side.row === "absent") {
      rows[t] = null;
    } else if (side.row === "pending") {
      rows[t] = { tracker: t, bundle: "pending", date: "pending", nonce: "pending", spaces: "pending", hash: "pending" };
    } else {
      rows[t] = {
        tracker: t,
        bundle: rel,
        date: RUN_DATE,
        nonce: NONCE,
        spaces: t === "jira" ? "DST, DST2" : "STE",
        hash,
        ...(side.row ?? {}),
      };
    }
  }
  const text = renderPlan(m, [...TRACKERS.map((t) => rows[t]).filter((r): r is Row => r !== null), ...(o.extraRows ?? [])], o);
  const where = o.where ?? "active";
  if (where === "active" || where === "both") writeFileSync(join(repoRoot, "specs", "plan", `${m}.md`), text);
  if (where === "archive" || where === "both") writeFileSync(join(repoRoot, "specs", "plan", "archive", `${m}.md`), text);
  return { m, planPath: `specs/plan/${m}.md`, dirs, rows };
}

// ---------------------------------------------------------------------------
// loading the gate (shipped, control copy, siblings)
// ---------------------------------------------------------------------------

// biome-ignore lint: the result shape is the contract under test
type AnyResult = any;
interface Gate {
  gradeLiveProof: (o: { repoRoot: string; planPath?: string }) => AnyResult;
  realPlanSuiteGuard: (o: { repoRoot: string; fr: string; planPath: string; suitePath: string }) => AnyResult;
}

async function shippedGate(): Promise<Gate> {
  return (await import(GATE_PATH)) as Gate;
}

/** A copy of the gate module with `property`'s switch flipped (null = the unmutated control copy). */
async function siblingGate(property: string | null): Promise<Gate> {
  const src = readFileSync(GATE_PATH, "utf-8");
  let out = src;
  if (property !== null) {
    const open = `@property-begin ${property}`;
    const close = `@property-end ${property}`;
    const opens = src.split(open).length - 1;
    const closes = src.split(close).length - 1;
    if (opens !== 1 || closes !== 1) {
      throw new Error(`sibling ${property}: the gate carries ${opens} "${open}" and ${closes} "${close}" markers, not exactly one each`);
    }
    const from = src.indexOf(open);
    const to = src.indexOf(close);
    if (to <= from) throw new Error(`sibling ${property}: its end marker precedes its begin marker`);
    out = mutateInRegion(src, from, to, "= true;", "= false;", { label: `the ${property} property region` });
  }
  out = out.replace(/(\bfrom\s*|\bimport\s*\(\s*)(["'])(\.{1,2}\/[^"']+)\2/g, (_m, pre: string, q: string, spec: string) => `${pre}${q}${resolve(SRC, spec)}${q}`);
  const dir = join(SCRATCH, uniq(`sibling-${property ?? "control"}-`));
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "live_proof_gate.ts");
  writeFileSync(file, out);
  return (await import(file)) as Gate;
}

async function grade(gate: Gate, repoRoot: string, planPath: string): Promise<AnyResult> {
  return await gate.gradeLiveProof({ repoRoot, planPath });
}

function codes(r: AnyResult): string[] {
  return [r?.reason, r?.trackers?.jira?.reason, r?.trackers?.linear?.reason].filter((x): x is string => typeof x === "string");
}

function frontDoor(repoRoot: string, planPath: string) {
  const r = spawnSync("bun", ["run", GATE_PATH, repoRoot, planPath], { cwd: PLUGIN, encoding: "utf-8" });
  return { code: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Does `text` name plugin path `p` (plugin-relative or repo-relative), as a whole path? */
function mentions(text: string, p: string): boolean {
  return new RegExp(`(?<![\\w./-])(?:${esc(PLUGIN_REL)}/)?${esc(p)}(?![\\w./-])`).test(text);
}

function trackedPluginFiles(repoRoot: string): string[] {
  return git(join(repoRoot, PLUGIN_REL), ["ls-files"]).split("\n").filter(Boolean);
}

function liveProofRows(planText: string): string[][] {
  const lines = planText.split("\n");
  const at = lines.findIndex((l) => /^###\s+Live proof\s*$/.test(l));
  if (at < 0) throw new Error("the plan has no ### Live proof section");
  const out: string[][] = [];
  for (let i = at + 1; i < lines.length && !/^#{1,3}\s/.test(lines[i]!); i++) {
    const l = lines[i]!.trim();
    if (!l.startsWith("|") || /^\|[\s|:-]+\|$/.test(l)) continue;
    out.push(l.slice(1, -1).split("|").map((c) => c.trim()));
  }
  return out; // header first
}

const T = 60_000;

/**
 * AC-STE-618.1's cap check: the plan's Live proof section is measured, and the
 * shipped narrative-cap scan (probe #67's) reports no `word_cap` row for it.
 * The scan, not a re-derivation from the measurement: a structural body is
 * graded per line there, so a table carrying one long prose line is a breach
 * that `kind === "structural"` alone would wave through.
 */
function liveProofCapBreaches(root: string, planRel: string): string[] {
  const measured = measurePlanSubsections(root).find((x) => x.file === planRel && x.section === "Live proof");
  if (measured === undefined) return [`${planRel}: no Live proof section was measured`];
  return scanPlanNarrativeAltitude(root)
    .filter((v) => v.file === planRel && v.section === "Live proof")
    .map((v) => `${v.file}:${v.line} ${v.rule} (${v.section})`);
}

// ===========================================================================
// AC-STE-618.1 — the table's shape (synthetic plan)
// ===========================================================================

describe("AC-STE-618.1 — the Live proof table", () => {
  test("a well-formed table at the ACTIVE path grades both trackers pass", async () => {
    const s = await setup(base().root);
    for (const t of TRACKERS) {
      const recorded = JSON.parse(readFileSync(join(base().root, s.dirs[t], VERDICT_FILE), "utf-8"));
      expect(recorded.outcome, `control: the ${t} fixture's recorded verdict is pass`).toBe("pass");
    }
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.trackers.jira.outcome).toBe("pass");
    expect(r.trackers.linear.outcome).toBe("pass");
    expect(r.verdict).toBe("pass");
  }, T);

  test("the same plan found only at the ARCHIVE path is read there and grades pass", async () => {
    const s = await setup(base().root, { where: "archive" });
    expect(existsSync(join(base().root, s.planPath))).toBe(false);
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.verdict).toBe("pass");
    expect(r.trackers.jira.outcome).toBe("pass");
  }, T);

  const shapeBreaks: Array<[string, Partial<Row>]> = [
    ["a bundle path outside tests/fixtures/shared-tracker-live/", { bundle: `${PLUGIN_REL}/tests/elsewhere/jira-bundle` }],
    ["a run date not shaped 20YY-MM-DD", { date: "21-09-2026" }],
    ["a bundle hash that is not 64 hex", { hash: "b".repeat(63) }],
  ];
  for (const [what, row] of shapeBreaks) {
    test(`${what} fails that tracker; the other tracker stays pass`, async () => {
      const root = base().root;
      const s = await setup(root, { jira: { row } });
      if (row.bundle) {
        // the same bundle, copied to the out-of-place path, so only the location differs
        cpSync(join(root, s.dirs.jira), join(root, row.bundle), { recursive: true });
      }
      const r = await grade(await shippedGate(), root, s.planPath);
      expect(r.trackers.jira.outcome).toBe("fail");
      expect(r.trackers.linear.outcome).toBe("pass");
      expect(r.verdict).toBe("fail");
    }, T);
  }

  test("a second jira row is not exactly one row per tracker, and fails jira", async () => {
    const root = base().root;
    const probe = await setup(root);
    const s = await setup(root, { extraRows: [probe.rows.jira!] });
    const r = await grade(await shippedGate(), root, s.planPath);
    expect(r.trackers.jira.outcome).toBe("fail");
    expect(r.verdict).toBe("fail");
  }, T);

  test("the section passes the plan narrative cap (synthetic and real plan)", async () => {
    const root = base().root;
    const s = await setup(root);
    expect(liveProofCapBreaches(root, s.planPath)).toEqual([]);
    // The narrative scan measures ACTIVE plans only and never enters
    // specs/plan/archive/. Once the milestone is archived, the same section is
    // measured from a scratch root holding the resolved plan's text at the
    // active path, so the cap is still checked rather than silently skipped.
    const real = await realPlanText();
    const scratch = mkdtempSync(join(tmpdir(), "ste618-cap-"));
    try {
      mkdirSync(join(scratch, "specs", "plan"), { recursive: true });
      writeFileSync(join(scratch, REAL_PLAN), real.text);
      expect(liveProofCapBreaches(scratch, REAL_PLAN)).toEqual([]);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }, T);

  test("NEGATIVE CONTROL — a Live proof section that breaches the plan narrative cap fails the same check", async () => {
    const root = base().root;
    const prose = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");
    const s = await setup(root);
    const text = readFileSync(join(root, s.planPath), "utf-8");
    const at = text.indexOf("### Out of scope");
    expect(at, "control: the synthetic plan has a section after Live proof").toBeGreaterThan(0);
    // (a) the table plus one long prose line: the body still reads structural by share of items
    const smuggled = `${text.slice(0, at - 1)}${prose(PLAN_NARRATIVE_WORD_CAP + 40)}\n\n${text.slice(at)}`;
    // (b) prose paragraphs outnumbering the table's rows: a narrative body over the cap
    const narrative = `${text.slice(0, at - 1)}${[1, 2, 3, 4, 5].map(() => prose(40)).join("\n\n")}\n\n${text.slice(at)}`;
    for (const [what, body] of [["smuggled", smuggled], ["narrative", narrative]] as const) {
      const rel = `specs/plan/${uniq("M_cap")}.md`;
      writeFileSync(join(root, rel), body);
      expect(liveProofCapBreaches(root, rel), `${what}: the over-cap section is reported`).not.toEqual([]);
    }
  }, T);
});

// ===========================================================================
// AC-STE-618.2 — pass only on a passing re-grade; the front door
// ===========================================================================

describe("AC-STE-618.2 — re-grade and the front door", () => {
  test("a bundle that re-grades fail (recorded fail too) is not pass", async () => {
    const s = await setup(base().root, { jira: { before: (b) => void breakScenario(b as never, "S3") } });
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.trackers.jira.outcome).toBe("fail");
    expect(r.trackers.linear.outcome).toBe("pass");
    expect(r.verdict).toBe("fail");
  }, T);

  test("the front door exits 0 when both pass, one stdout line per tracker, naming the mode", async () => {
    const s = await setup(base().root);
    const out = frontDoor(base().root, s.planPath);
    expect(out.code, out.stderr).toBe(0);
    const lines = out.stdout.split("\n");
    expect(lines.filter((l) => /^jira\b/.test(l))).toHaveLength(1);
    expect(lines.filter((l) => /^linear\b/.test(l))).toHaveLength(1);
    expect(lines.find((l) => /^jira\b/.test(l))).toMatch(/\bpass\b/);
    expect(lines.find((l) => /^linear\b/.test(l))).toMatch(/\bpass\b/);
    expect(out.stdout).toContain("mode=pre-release");
  }, T);

  test("the front door exits 1 when one tracker fails, refusing on stderr in the three-line NFR-10 shape", async () => {
    const s = await setup(base().root, { linear: { row: "pending" } });
    const out = frontDoor(base().root, s.planPath);
    expect(out.code).toBe(1);
    const lines = out.stdout.split("\n");
    expect(lines.filter((l) => /^jira\b/.test(l))).toHaveLength(1);
    expect(lines.find((l) => /^linear\b/.test(l))).toMatch(/\bpending\b/);
    const err = out.stderr.trim().split("\n");
    expect(err).toHaveLength(3);
    expect(err[1]).toMatch(/^Remedy: \S/);
    expect(err[2]).toMatch(/^Context: /);
  }, T);
});

// ===========================================================================
// AC-STE-618.3 — tampering and drift, each with its permit twin
// ===========================================================================

describe("AC-STE-618.3 — tampering and drift are named", () => {
  test("recorded pass, re-grade fail → recorded-verdict-disagrees", async () => {
    const s = await setup(base().root, { jira: { after: (b) => void breakScenario(b as never, "S3") } });
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.trackers.jira.outcome).toBe("fail");
    expect(r.trackers.jira.reason).toBe("recorded-verdict-disagrees");
    expect(r.trackers.linear.outcome).toBe("pass");
  }, T);

  test("a row nonce that differs from the bundle's → nonce-mismatch; the matching nonce is its twin", async () => {
    const bad = await setup(base().root, { linear: { row: { nonce: "zz9zz9" } } });
    const rb = await grade(await shippedGate(), base().root, bad.planPath);
    expect(rb.trackers.linear.reason).toBe("nonce-mismatch");
    expect(rb.trackers.linear.outcome).toBe("fail");
    const good = await setup(base().root, { linear: { row: { nonce: NONCE } } });
    expect((await grade(await shippedGate(), base().root, good.planPath)).trackers.linear.outcome).toBe("pass");
  }, T);

  test("one byte changed in a committed record → bundle-altered, naming the bundle", async () => {
    const alter = (abs: string) => {
      const p = join(abs, "bundle.json");
      const bytes = readFileSync(p, "utf-8");
      if (!bytes.endsWith("\n")) throw new Error("fixture: bundle.json does not end in a newline");
      writeFileSync(p, `${bytes.slice(0, -1)} `); // same length, one byte different, same JSON
    };
    const s = await setup(base().root, { jira: { afterHash: alter } });
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.trackers.jira.reason).toBe("bundle-altered");
    expect(JSON.stringify(r.trackers.jira)).toContain(s.dirs.jira.split("/").pop()!);
    expect(r.trackers.linear.outcome).toBe("pass");
  }, T);

  test("pre-release: a recorded id set unlike the registry's → registry-changed, naming the ids added and removed", async () => {
    const edit = (v: LiveVerdict) => {
      delete v.scenarios.S16;
      v.scenarios.S99 = { outcome: "pass", refs: [] };
    };
    const s = await setup(base().root, { linear: { verdict: edit } });
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.mode).toBe("pre-release");
    expect(r.trackers.linear.reason).toBe("registry-changed");
    const named = JSON.stringify(r.trackers.linear);
    expect(named).toMatch(/\bS16\b/);
    expect(named).toMatch(/\bS99\b/);
    expect(r.trackers.jira.outcome).toBe("pass");
  }, T);

  test("post-release: the same drift is graded on its recorded set and stays green", async () => {
    // S16 is "a scenario added after the run": the bundle has no S16 sessions and its recorded set lacks S16.
    const dropS16 = (b: LiveBundle) => removeSessions(b as never, sessionsOf(b as never, "S16").map((x) => x.sessionId));
    const noS16 = (v: LiveVerdict) => {
      delete v.scenarios.S16;
      v.outcome = "pass";
    };
    const pre = await setup(base().root, { jira: { before: dropS16, verdict: noS16 } });
    const rp = await grade(await shippedGate(), base().root, pre.planPath);
    expect(rp.trackers.jira.reason).toBe("registry-changed");
    const post = await setup(base().root, { shippedIn: `v${RELEASED}`, jira: { before: dropS16, verdict: noS16 } });
    const r = await grade(await shippedGate(), base().root, post.planPath);
    expect(r.mode).toBe("post-release");
    expect(r.trackers.jira.outcome).toBe("pass");
    expect(r.verdict).toBe("pass");
  }, T);

  test("a synthetic-stamped bundle → not-live; the unstamped twin passes", async () => {
    const s = await setup(base().root, { linear: { synthetic: true } });
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.trackers.linear.reason).toBe("not-live");
    const twin = await setup(base().root, { linear: { synthetic: false } });
    expect((await grade(await shippedGate(), base().root, twin.planPath)).trackers.linear.outcome).toBe("pass");
  }, T);

  test("a Jira item key outside the row's spaces → not-live; the row naming both spaces is the twin", async () => {
    const s = await setup(base().root, { jira: { row: { spaces: "DST" } } });
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.trackers.jira.reason).toBe("not-live");
    const twin = await setup(base().root, { jira: { row: { spaces: "DST, DST2" } } });
    expect((await grade(await shippedGate(), base().root, twin.planPath)).trackers.jira.outcome).toBe("pass");
  }, T);
});

// ===========================================================================
// AC-STE-618.4 — the Jira repoint is proven
// ===========================================================================

describe("AC-STE-618.4 — the Jira repoint", () => {
  test("S8 recorded as the repoint-space-not-given skip → jira-repoint-not-proven, though the recorded verdict is pass", async () => {
    const s = await setup(base().root, { jira: { build: { jiraRepointFrom: null } } });
    const recorded = JSON.parse(readFileSync(join(base().root, s.dirs.jira, VERDICT_FILE), "utf-8"));
    expect(recorded.outcome, "control: every other scenario passes and the recorded verdict is pass").toBe("pass");
    expect(recorded.scenarios.S8.reason).toBe("repoint-space-not-given");
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.trackers.jira.reason).toBe("jira-repoint-not-proven");
    expect(r.trackers.linear.outcome).toBe("pass");
  }, T);

  test("a Jira bundle carrying no S8 record → jira-repoint-not-proven (post-release, graded on its recorded set)", async () => {
    const noS8 = (b: LiveBundle) => {
      b.run.skips = [];
    };
    const drop = (v: LiveVerdict) => {
      delete v.scenarios.S8;
      v.outcome = "pass";
    };
    const s = await setup(base().root, { shippedIn: `v${RELEASED}`, jira: { build: { jiraRepointFrom: null }, before: noS8, verdict: drop } });
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.mode).toBe("post-release");
    expect(r.trackers.jira.reason).toBe("jira-repoint-not-proven");
  }, T);

  test("the same Jira bundle with S8 passing is the permit twin", async () => {
    const s = await setup(base().root, { jira: { build: { jiraRepointFrom: "DST2" } } });
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.trackers.jira.outcome).toBe("pass");
  }, T);

  test("a Linear bundle is never asked for S8", async () => {
    const drop = (v: LiveVerdict) => {
      delete v.scenarios.S8;
    };
    const s = await setup(base().root, { shippedIn: `v${RELEASED}`, linear: { verdict: drop } });
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.trackers.linear.outcome).toBe("pass");
  }, T);
});

// ===========================================================================
// AC-STE-618.5 — freshness
// ===========================================================================

describe("AC-STE-618.5 — freshness", () => {
  const CHANGED = "adapters/_shared/src/dpt_paths.ts";
  const ADDED = "adapters/_shared/src/smoke_verdict.ts";
  const REMOVED = "adapters/_shared/src/zz-removed-since-the-run.ts";

  function staleRecord(): { digest: string; files: Record<string, string> } {
    const files = { ...base().digest.files };
    if (!(CHANGED in files) || !(ADDED in files)) throw new Error("fixture: the named tracked files are not in the digest");
    files[CHANGED] = "0".repeat(64);
    delete files[ADDED];
    files[REMOVED] = "1".repeat(64);
    return { digest: digestOver(files), files };
  }

  test("a recorded digest unlike the tree's → stale-proof naming each added, removed and changed path, and no other", async () => {
    const rec = staleRecord();
    const s = await setup(base().root, { jira: { recordedDigest: rec }, linear: { recordedDigest: rec } });
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.mode).toBe("pre-release");
    const tracked = trackedPluginFiles(base().root);
    for (const t of TRACKERS) {
      expect(r.trackers[t].reason).toBe("stale-proof");
      const text = JSON.stringify(r.trackers[t]);
      expect(mentions(text, CHANGED)).toBe(true);
      expect(mentions(text, ADDED)).toBe(true);
      expect(mentions(text, REMOVED)).toBe(true);
      expect(tracked.filter((p) => p !== CHANGED && p !== ADDED && mentions(text, p))).toEqual([]);
    }
  }, T);

  test("editing one tracked file under adapters/ turns a passing gate red naming exactly that file", async () => {
    const root = copyOfBase();
    const s = await setup(root);
    expect((await grade(await shippedGate(), root, s.planPath)).verdict, "control: green before the edit").toBe("pass");
    const p = join(root, PLUGIN_REL, CHANGED);
    writeFileSync(p, `${readFileSync(p, "utf-8")}\n// edited after the run\n`);
    const r = await grade(await shippedGate(), root, s.planPath);
    const tracked = trackedPluginFiles(root);
    for (const t of TRACKERS) {
      expect(r.trackers[t].reason).toBe("stale-proof");
      const text = JSON.stringify(r.trackers[t]);
      expect(mentions(text, CHANGED)).toBe(true);
      expect(tracked.filter((x) => x !== CHANGED && mentions(text, x))).toEqual([]);
    }
    removeTree(root);
  }, T);

  test("editing the tool inventory the grader classifies tools by turns it red naming that file (measured)", async () => {
    const INV = "adapters/_shared/data/tracker-tool-inventory.json";
    const root = copyOfBase();
    const s = await setup(root);
    expect((await grade(await shippedGate(), root, s.planPath)).verdict, "control: green before the edit").toBe("pass");
    const p = join(root, PLUGIN_REL, INV);
    writeFileSync(p, `${readFileSync(p, "utf-8")}\n`); // whitespace only: the classification is unchanged, the bytes are not
    const r = await grade(await shippedGate(), root, s.planPath);
    expect(r.trackers.jira.reason).toBe("stale-proof");
    expect(mentions(JSON.stringify(r.trackers.jira), INV)).toBe(true);
    removeTree(root);
  }, T);

  test("editing only plugin.json's version stays green; editing any other plugin.json field turns it red", async () => {
    const root = copyOfBase();
    const s = await setup(root);
    const p = join(root, PLUGIN_REL, ".claude-plugin", "plugin.json");
    const orig = readFileSync(p, "utf-8");
    const bumped = orig.replace(/("version"\s*:\s*)"[^"]*"/, '$1"9.9.9"');
    expect(bumped, "control: the version edit applied").not.toBe(orig);
    writeFileSync(p, bumped);
    expect((await grade(await shippedGate(), root, s.planPath)).verdict).toBe("pass");
    const described = orig.replace(/("description"\s*:\s*")/, "$1Edited. ");
    expect(described, "control: the description edit applied").not.toBe(orig);
    writeFileSync(p, described);
    const r = await grade(await shippedGate(), root, s.planPath);
    expect(r.trackers.linear.reason).toBe("stale-proof");
    expect(mentions(JSON.stringify(r.trackers.linear), ".claude-plugin/plugin.json")).toBe(true);
    removeTree(root);
  }, T);

  test("an untracked file and an ignored file leave it green", async () => {
    const root = copyOfBase();
    const s = await setup(root);
    const plugin = join(root, PLUGIN_REL);
    writeFileSync(join(plugin, "adapters", "_shared", "src", "zz-untracked.ts"), "export const x = 1;\n");
    writeFileSync(join(plugin, "adapters", "zz.local-ignored"), "ignored\n");
    expect(git(root, ["status", "--porcelain", "--untracked-files=all"]), "control: the file is untracked").toContain("zz-untracked.ts");
    expect(git(root, ["check-ignore", `${PLUGIN_REL}/adapters/zz.local-ignored`]).trim(), "control: the file is ignored").toBe(`${PLUGIN_REL}/adapters/zz.local-ignored`);
    const r = await grade(await shippedGate(), root, s.planPath);
    expect(r.verdict).toBe("pass");
    removeTree(root);
  }, T);

  test("a second worktree of the same commit computes the same digest and passes there too", async () => {
    const root = copyOfBase();
    const s = await setup(root);
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", "test: the plan and its bundles"]);
    const beside = join(dirname(REPO), uniq("dpt-ste618-worktree-"));
    try {
      git(root, ["worktree", "add", "-q", "--detach", beside, "HEAD"]);
      const here = behaviourDigest(join(root, PLUGIN_REL));
      const there = behaviourDigest(join(beside, PLUGIN_REL));
      expect(here.ok && there.ok).toBe(true);
      expect(there.ok ? there.digest : "").toBe(here.ok ? here.digest : "x");
      const r = await grade(await shippedGate(), realpathSync(beside), s.planPath);
      expect(r.verdict).toBe("pass");
      expect(r.mode).toBe("pre-release");
    } finally {
      spawnSync("git", ["-C", root, "worktree", "remove", "--force", beside]);
      removeTree(beside);
    }
    expect(existsSync(beside)).toBe(false);
    removeTree(root);
  }, T);

  test("NEGATIVE CONTROL — a second worktree of a DIFFERENT commit computes a different digest and reds stale-proof there", async () => {
    const root = copyOfBase();
    const s = await setup(root);
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", "test: the plan and its bundles"]);
    const beside = join(dirname(REPO), uniq("dpt-ste618-worktree-other-"));
    try {
      git(root, ["worktree", "add", "-q", "--detach", beside, "HEAD"]);
      const p = join(beside, PLUGIN_REL, CHANGED);
      writeFileSync(p, `${readFileSync(p, "utf-8")}\n// a later commit\n`);
      git(beside, ["commit", "-q", "-am", "test: a later commit"]);
      expect(git(beside, ["rev-parse", "HEAD"]), "control: the worktree sits on another commit").not.toBe(git(root, ["rev-parse", "HEAD"]));
      const here = behaviourDigest(join(root, PLUGIN_REL));
      const there = behaviourDigest(join(beside, PLUGIN_REL));
      expect(here.ok && there.ok).toBe(true);
      expect(there.ok ? there.digest : "").not.toBe(here.ok ? here.digest : "");
      expect((await grade(await shippedGate(), root, s.planPath)).verdict, "the positive case stays: the run's own commit passes").toBe("pass");
      const r = await grade(await shippedGate(), realpathSync(beside), s.planPath);
      const tracked = trackedPluginFiles(beside);
      for (const t of TRACKERS) {
        expect(r.trackers[t].reason).toBe("stale-proof");
        const text = JSON.stringify(r.trackers[t]);
        expect(mentions(text, CHANGED)).toBe(true);
        expect(tracked.filter((x) => x !== CHANGED && mentions(text, x))).toEqual([]);
      }
    } finally {
      spawnSync("git", ["-C", root, "worktree", "remove", "--force", beside]);
      removeTree(beside);
    }
    expect(existsSync(beside)).toBe(false);
    removeTree(root);
  }, T);

  test("a root that is not a git checkout reds digest-unavailable, never a pass", async () => {
    const root = copyOfBase();
    const s = await setup(root);
    removeTree(join(root, ".git"));
    expect(existsSync(join(root, ".git"))).toBe(false);
    const r = await grade(await shippedGate(), root, s.planPath);
    expect(r.verdict).toBe("fail");
    expect(codes(r)).toContain("digest-unavailable");
    removeTree(root);
  }, T);

  test("post-release (shipped_in stamped, CHANGELOG heading present) does not assert freshness, and prints its name", async () => {
    const rec = staleRecord();
    const s = await setup(base().root, { shippedIn: `v${RELEASED}`, jira: { recordedDigest: rec }, linear: { recordedDigest: rec } });
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.mode).toBe("post-release");
    expect(r.verdict).toBe("pass");
    const out = frontDoor(base().root, s.planPath);
    expect(out.code, out.stderr).toBe(0);
    expect(out.stdout).toContain("mode=post-release");
  }, T);

  test("a stamp with no CHANGELOG release heading reds stamp-without-release", async () => {
    const rec = staleRecord();
    const s = await setup(base().root, { shippedIn: `v${UNRELEASED}`, jira: { recordedDigest: rec }, linear: { recordedDigest: rec } });
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.mode).toBe("stamp-without-release");
    expect(r.verdict).toBe("fail");
    expect(codes(r)).toContain("stamp-without-release");
  }, T);
});

// ===========================================================================
// AC-STE-618.6 — every failure is named, none skipped
// ===========================================================================

describe("AC-STE-618.6 — named failures", () => {
  test("no section → no-live-proof-section", async () => {
    const s = await setup(base().root, { section: false });
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.verdict).toBe("fail");
    expect(codes(r)).toContain("no-live-proof-section");
  }, T);

  test("a tracker without a row → missing-tracker:<tracker>", async () => {
    const s = await setup(base().root, { linear: { row: "absent" } });
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.trackers.linear.reason).toBe("missing-tracker:linear");
    expect(r.trackers.jira.outcome).toBe("pass");
    expect(r.verdict).toBe("fail");
  }, T);

  test("a row reading pending → pending", async () => {
    const s = await setup(base().root, { jira: { row: "pending" } });
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.trackers.jira.reason).toBe("pending");
    expect(r.trackers.jira.outcome).toBe("fail");
  }, T);

  test("an absent bundle path → bundle-unreadable naming the path", async () => {
    const s = await setup(base().root, { linear: { noBundle: true } });
    expect(existsSync(join(base().root, s.dirs.linear))).toBe(false);
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.trackers.linear.reason).toBe("bundle-unreadable");
    expect(JSON.stringify(r.trackers.linear)).toContain(s.dirs.linear.split("/").pop()!);
  }, T);

  test("an unparseable bundle → bundle-malformed", async () => {
    const s = await setup(base().root, { jira: { rawBundle: "{ this is not json\n" } });
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.trackers.jira.reason).toBe("bundle-malformed");
  }, T);

  test("a bundle holding zero scenario records → bundle-empty", async () => {
    const empty = (b: LiveBundle) => {
      b.sessions = [];
      b.ledger = [];
    };
    const none = (v: LiveVerdict) => {
      v.scenarios = {};
    };
    const s = await setup(base().root, { jira: { before: empty, verdict: none } });
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.trackers.jira.reason).toBe("bundle-empty");
  }, T);

  test("a plan at neither path → plan-not-found naming both", async () => {
    const s = await setup(base().root, { where: "neither" });
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.verdict).toBe("fail");
    expect(codes(r)).toContain("plan-not-found");
    const text = JSON.stringify(r);
    expect(text).toContain(`specs/plan/${s.m}.md`);
    expect(text).toContain(`specs/plan/archive/${s.m}.md`);
  }, T);

  test("a plan at both paths → plan-ambiguous naming both, never picks one", async () => {
    const s = await setup(base().root, { where: "both" });
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.verdict).toBe("fail");
    expect(codes(r)).toContain("plan-ambiguous");
    expect(r.trackers?.jira?.outcome).not.toBe("pass");
    expect(r.trackers?.linear?.outcome).not.toBe("pass");
    const text = JSON.stringify(r);
    expect(text).toContain(`specs/plan/${s.m}.md`);
    expect(text).toContain(`specs/plan/archive/${s.m}.md`);
  }, T);

  test("this suite carries no skip, todo, conditional test or early return", () => {
    expect(bannedTestForms(readFileSync(import.meta.path, "utf-8"))).toEqual([]);
  });

  test("NEGATIVE CONTROL — a scratch copy of this suite with a planted skip, conditional test or early return is caught by the same scan", () => {
    const own = readFileSync(import.meta.path, "utf-8");
    const anchor = "describe(\"AC-STE-618.6 — named failures\", () => {\n";
    expect(own.includes(anchor), "control: the plant's anchor is found").toBe(true);
    const plants: Array<[string, string]> = [
      ["a skipped test", `  test.sk${"ip"}("planted", () => {});\n`],
      ["a conditional test", `  test${".if"}(false)("planted", () => {});\n`],
      ["an early return", `  test("planted", () => {\n    if (existsSync("/")) ret${"urn"};\n  });\n`],
    ];
    for (const [what, plant] of plants) {
      const copy = join(SCRATCH, `${uniq("suite-copy-")}.test.ts`);
      writeFileSync(copy, own.replace(anchor, `${anchor}${plant}`));
      expect(bannedTestForms(readFileSync(copy, "utf-8")), `${what} is caught`).not.toEqual([]);
    }
  });
});

// ===========================================================================
// AC-STE-618.7 — one behaviourDigest (and one bundleHash)
// ===========================================================================

/** AC-STE-618.6: every skip, todo, conditional test form and early return in a suite's text. */
function bannedTestForms(text: string): string[] {
  const banned = [".sk" + "ip(", ".to" + "do(", "test" + ".if(", "skip" + "If(", "todo" + "If(", "describe" + ".if("];
  const hits = banned.filter((b) => text.includes(b));
  if (new RegExp("\\)\\s*ret" + "urn\\s*;").test(text)) hits.push("early return");
  return hits;
}

function definitionsOf(dir: string, name: string): string[] {
  const re = new RegExp(`(?:\\bfunction\\s*\\*?\\s*${name}\\s*[(<]|\\b(?:const|let|var)\\s+${name}\\s*[:=])`);
  const hits: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d)) {
      const p = join(d, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith(".ts")) {
        readFileSync(p, "utf-8").split("\n").forEach((l, i) => {
          if (re.test(l)) hits.push(`${relative(dir, p)}:${i + 1}`);
        });
      }
    }
  };
  walk(dir);
  return hits;
}

function expectOneDefinitionInGrader(dir: string, name: string): void {
  const hits = definitionsOf(dir, name);
  if (hits.length !== 1 || !hits[0]!.startsWith("shared_tracker_live_grader.ts:")) {
    throw new Error(`${name} must have exactly one definition, in shared_tracker_live_grader.ts; found ${JSON.stringify(hits)}`);
  }
}

describe("AC-STE-618.7 — one definition each", () => {
  test("behaviourDigest is defined once across adapters/_shared/src, in the grader, and the gate imports it", () => {
    expectOneDefinitionInGrader(SRC, "behaviourDigest");
    const gate = readFileSync(GATE_PATH, "utf-8");
    expect(gate).toMatch(/import\s*\{[^}]*\bbehaviourDigest\b[^}]*\}\s*from\s*["']\.\/shared_tracker_live_grader(?:\.ts)?["']/);
  });

  test("the gate re-grades through the grader's gradeBundle and hashes through its one bundleHash", () => {
    expectOneDefinitionInGrader(SRC, "bundleHash");
    const gate = readFileSync(GATE_PATH, "utf-8");
    expect(gate).toMatch(/import\s*\{[^}]*\bgradeBundle\b[^}]*\}\s*from\s*["']\.\/shared_tracker_live_grader(?:\.ts)?["']/);
    expect(gate).toMatch(/import\s*\{[^}]*\bbundleHash\b[^}]*\}\s*from\s*["']\.\/shared_tracker_live_grader(?:\.ts)?["']/);
  });

  test("a planted second behaviourDigest fails the meta-test", () => {
    const copy = join(SCRATCH, uniq("src-copy-"));
    cpSync(SRC, copy, { recursive: true });
    expect(() => expectOneDefinitionInGrader(copy, "behaviourDigest"), "control: the unplanted copy holds one").not.toThrow();
    writeFileSync(join(copy, "zz_planted.ts"), "export function behaviourDigest(root: string) {\n  return root;\n}\n");
    expect(definitionsOf(copy, "behaviourDigest")).toHaveLength(2);
    expect(() => expectOneDefinitionInGrader(copy, "behaviourDigest")).toThrow(/exactly one definition/);
    removeTree(copy);
  });

  test("bundleHash is 64 hex, independent of file creation order, and moves on one changed byte", async () => {
    const a = join(SCRATCH, uniq("hash-a-"));
    const b = join(SCRATCH, uniq("hash-b-"));
    mkdirSync(a);
    mkdirSync(b);
    writeFileSync(join(a, "bundle.json"), "{\"x\":1}\n");
    writeFileSync(join(a, VERDICT_FILE), "{\"y\":2}\n");
    writeFileSync(join(b, VERDICT_FILE), "{\"y\":2}\n");
    writeFileSync(join(b, "bundle.json"), "{\"x\":1}\n");
    const ha = await bundleHashOf(a);
    expect(ha).toMatch(/^[0-9a-f]{64}$/);
    expect(await bundleHashOf(b)).toBe(ha);
    writeFileSync(join(b, "bundle.json"), "{\"x\":2}\n");
    expect(await bundleHashOf(b)).not.toBe(ha);
  });
});

// ===========================================================================
// AC-STE-618.8 — the closing guard and byte-identity
// ===========================================================================

describe("AC-STE-618.8 — the closing guard", () => {
  async function arrangement(o: { archived: boolean; filled: boolean; suite: boolean }) {
    const root = base().root;
    const fr = uniq("STE-9");
    const frText = `---\ntitle: synthetic\nstatus: active\n---\n\n# synthetic\n`;
    writeFileSync(join(root, "specs", "frs", o.archived ? "archive" : "", `${fr}.md`), frText);
    const s = await setup(root, o.filled ? { linear: { row: "pending" } } : { jira: { row: "pending" }, linear: { row: "pending" } });
    const suite = `${PLUGIN_REL}/tests/${uniq("real-plan-")}.test.ts`;
    if (o.suite) {
      mkdirSync(dirname(join(root, suite)), { recursive: true });
      writeFileSync(join(root, suite), "// the real-plan suite\n");
    }
    const gate = await shippedGate();
    return await gate.realPlanSuiteGuard({ repoRoot: root, fr, planPath: s.planPath, suitePath: suite });
  }

  test("FR active, both rows pending, no real-plan suite → quiet", async () => {
    const r = await arrangement({ archived: false, filled: false, suite: false });
    expect(r.ok).toBe(true);
    expect(r.reason).toBeNull();
  }, T);

  test("FR archived, no real-plan suite → real-plan-suite-missing; with the suite → quiet", async () => {
    const miss = await arrangement({ archived: true, filled: false, suite: false });
    expect(miss.ok).toBe(false);
    expect(miss.reason).toBe("real-plan-suite-missing");
    const ok = await arrangement({ archived: true, filled: false, suite: true });
    expect(ok.ok).toBe(true);
  }, T);

  test("a row reading other than pending, no real-plan suite → real-plan-suite-missing; with the suite → quiet", async () => {
    const miss = await arrangement({ archived: false, filled: true, suite: false });
    expect(miss.ok).toBe(false);
    expect(miss.reason).toBe("real-plan-suite-missing");
    const ok = await arrangement({ archived: false, filled: true, suite: true });
    expect(ok.ok).toBe(true);
  }, T);

  // Until the second leg's evidence commit this test pinned the pre-proof state
  // ("the rows read pending, the guard is quiet"). That commit filled both rows
  // and landed the real-plan suite together, so the guard's trigger has fired
  // and it is satisfied by the suite existing — the state this now pins.
  test("AFTER THE LIVE PROOF: the real plan's rows are filled, the guard's trigger has fired, and the real-plan suite satisfies it", async () => {
    const rows = liveProofRows((await realPlanText()).text);
    const [header, ...body] = rows;
    expect(header![0]).toBe("Tracker");
    expect(body.map((r) => r[0]).sort()).toEqual(["jira", "linear"]);
    for (const r of body) expect(r.slice(1).some((c) => c === "pending"), `row ${r[0]} reads no pending cell`).toBe(false);
    expect(existsSync(join(REPO, REAL_PLAN_SUITE)), "the real-plan suite exists").toBe(true);
    const gate = await shippedGate();
    const g = await gate.realPlanSuiteGuard({ repoRoot: REPO, fr: "STE-618", planPath: REAL_PLAN, suitePath: REAL_PLAN_SUITE });
    expect(g.ok).toBe(true);
    expect(g.reason).toBeNull();
    expect(g.detail).toMatch(/reads other than pending/);
    const missing = await gate.realPlanSuiteGuard({ repoRoot: REPO, fr: "STE-618", planPath: REAL_PLAN, suitePath: `${PLUGIN_REL}/tests/no-such-real-plan-suite.test.ts` });
    expect(missing.ok, "CONTROL: the same guard without the suite refuses").toBe(false);
    expect(missing.reason).toBe("real-plan-suite-missing");
  }, T);
});

describe("AC-STE-618.8 — byte-identity with the kickoff", () => {
  const kickoff = (rel: string) => sh(REPO, "git", ["show", `${KICKOFF}:${rel}`]);
  const shipKickoff = (rel: string) => sh(REPO, "git", ["show", `${SHIP_KICKOFF}:${rel}`]);
  const SHIP = `${PLUGIN_REL}/skills/ship-milestone/SKILL.md`;
  const GATE_CHECK = `${PLUGIN_REL}/skills/gate-check/SKILL.md`;
  // The gate-check SKILL's permitted lines: a CLOSED, ENUMERATED set, never a
  // criterion. Line 128 is probe #49's entry (this milestone). Line 120 is
  // probe #41's entry, whose last sentence called the unregistered
  // `commit_producing_skill_branch_gate` module a colocated probe — admitted
  // by name under operator ruling R2 (STE-648, AC-STE-648.8), corrected
  // without registering the probe.
  // RULING (STE-661, M_1ef45e, operator 2026-10-05): line 154 is probe #67
  // `fr_summary_altitude`'s entry, rewritten in place by AC-STE-661.8 to name
  // the sentence_cap rule. It is the THIRD line, admitted by this named ruling;
  // a fourth permitted line needs a fresh one. KICKOFF moved to d2e99048 (M_94e6f7 ruling above).
  // RULING (STE-697, M_46b121, operator 2026-10-28): line 124 is probe #45
  // `socratic_first_turn_post_hoc_drift`'s entry, rewritten in place to name the
  // third marker, `spec_write_commit_operator_approved`. It is the FOURTH line,
  // admitted by this named ruling; a fifth permitted line needs a fresh one.
  // Amended by AC-STE-735.3 (operator ruling 2026-11-10, M_b2fdc0 / STE-735):
  // line 149 is probe #62 `spawn_pattern_allowlist`'s entry, rewritten in place
  // to state the scaffold scope. It is the FIFTH line, admitted by this named
  // ruling; a sixth permitted line needs a fresh one.
  const PERMITTED_LINES: readonly number[] = [120, 124, 128, 149, 154];

  /** The guard: same line count, and every differing line is a permitted one. */
  function driftBeyond(before: string, after: string, permitted: readonly number[]): string[] {
    const a = before.split("\n");
    const b = after.split("\n");
    if (a.length !== b.length) return [`line count ${a.length} → ${b.length}`];
    const out: string[] = [];
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && !permitted.includes(i + 1)) out.push(`line ${i + 1}`);
    return out;
  }

  /** The byte-identity guard: nothing differs; a difference names its lines. */
  function byteDrift(before: string, after: string): string[] {
    if (before === after) return [];
    const lines = driftBeyond(before, after, []);
    return lines.length > 0 ? lines : ["bytes differ"];
  }

  // The ship-milestone SKILL's ONE permitted line: a CLOSED, ENUMERATED entry,
  // never a criterion. Line 91 told a model to chain Linear listing pages with
  // `endCursor` until `hasNextPage` — Linear has never sent `endCursor` (measured
  // 2026-09-21: list_issues answers `{issues, hasNextPage, cursor?}`, pinned in
  // tests/fixtures/live-shapes/linear/list_issues.more.json), so a child
  // following it records a cursor from a field that does not exist and the
  // sibling check refuses the chain. It was false before this milestone; this
  // milestone found it. Correcting a paging field adds no probe and no refusal
  // to the ceremony. A third permitted line anywhere needs a fresh ruling.
  //
  // RULING (STE-653, M_a85e46, operator 2026-10-01): line 260 is the second
  // entry — the post-ship checklist's item 3 names closing the milestone Epic
  // `<P>-<N>` and the sharing condition (AC-STE-653.23), rewritten in place.
  // The freeze is exactly {91, 260}; a third line still needs a fresh ruling.
  // Re-based by M_6c25dd: the same checklist item now sits at line 265.
  const SHIP_PERMITTED_LINE = 91;
  const SHIP_EPIC_CLOSE_LINE = 265;
  // RULING (STE-713, M_94e6f7, operator 2026-11-05, answered in the supervisor
  // session): the three lines that named `CLAUDE.md` as the home of the
  // release files are rewritten in place by the single STE-713 ship-milestone
  // edit commit to name `specs/settings.yaml`, or the legacy `## Release Files`
  // block on an unmigrated tree. Lines are in base coordinates (the admitted
  // Unversioned-run hunk sits above two of them, so they are live lines 9, 153
  // and 165): 9 is the skill's opening paragraph, 151 the step-4 writer
  // sentence and 163 the step-4 refusal paragraph. SHIP_KICKOFF stays on
  // 134fe2e6, because moving it would fold the two admitted hunks into the
  // base and void their own pins. The freeze is exactly {9, 91, 151, 163, 265};
  // a sixth line needs a fresh ruling.
  const SHIP_SETTINGS_HOME_LINES = [9, 151, 163] as const;
  // RULING (STE-900, M_41a038, operator 2026-12-01): base line 200 (live 204, below the
  // two admitted regions above step 1) is step 7's universal pre-commit branch gate
  // sentence, rewritten in place to pass the effective `trunkOkTypes` list from
  // `trunk_ok.ts` (AC-STE-900.8). Admitted as these exact bytes only, never a range:
  // the freeze is exactly {9, 75, 89, 91, 151, 163, 200, 226, 265} as of AC-STE-970.14, plus the written-tree region; a tenth line needs a fresh ruling.
  const SHIP_TRUNK_OK_GATE_LINE = 200;
  const SHIP_TRUNK_OK_GATE_TEXT =
    "**Universal pre-commit branch gate (STE-228):** it runs FIRST, with the effective `trunkOkTypes` list from `trunk_ok.ts`, before the rewrites below put a single byte on disk — the write depends on nothing this gate produces, so ordering it after would leave a declined run with bumped files it cannot take back. Call `requireCommittableBranch({ commitType: \"chore\", proposedBranchName, currentBranch, isAutoMode, trunkOkTypes })` from `adapters/_shared/src/require_committable_branch.ts`, with `trunkOkTypes` set to the `trunk_ok_types:` list that `${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/trunk_ok.ts <projectRoot>` prints and `proposedBranchName` returned by `branchNameFor({ version })` from `skills/ship-milestone/branch_name_for.ts` (release shape → `release/v<X.Y.Z>`; collision-suffix per STE-228 AC-STE-228.11 is exceedingly rare for this skill). On `created` / `edited` the gate runs `git checkout -b <branchName>` so the release commit lands on the new branch; `declined` exits non-zero before any release file is rewritten — no release file is touched, nothing is staged, nothing is written, and the tree is left exactly as the run found it, so a re-run reads the un-bumped version at step 2 instead of double-bumping and inserting a second CHANGELOG section; `no-op` (off-trunk OR `commitType` in that effective list, which is `[\"ci\"]` unless `branching.trunk_ok_types` widens it) is silent. Auto-mode default-apply uses the `<dpt:auto-approve>v1</dpt:auto-approve>` marker per STE-226. See STE-228 § Branch-name canonical table for the full builder catalogue.";
  // Amended by AC-STE-931.12 (the orchestrator approved under the owner's delegation, 2026-12-10, dpt#162): base line 75 is refusal #1's dirty-tree remedy, rewritten in place so that it no longer offers a stash. Admitted as these exact bytes only, never a range; a further line needs a fresh ruling.
  const SHIP_DIRTY_TREE_REMEDY_LINE = 75;
  const SHIP_DIRTY_TREE_REMEDY_TEXT =
    "   Remedy: commit unrelated changes (never `git stash`: every worktree shares the stash), then re-run /ship-milestone. Release commits must not bundle unrelated work.";
  // RULING (STE-966, M_498ac7): the release orchestrator under the owner's delegation, 2026-12-26, dpt#200 — one named region (Grade the written tree) and base line 89 by exact bytes; a further line needs a fresh ruling.
  // Base line 89 is the pre-flight "Keep that run's parsed `TestCount`" paragraph, rewritten in place to name the written-tree run. Admitted as these exact bytes only.
  const SHIP_WRITTEN_TREE_LINE_89_TEXT =
    "   **Keep that run's parsed `TestCount`.** It is the measured side of both the CHANGELOG closing line (step 4) and the write-boundary check that grades it — the same run, parsed once. The gate runs a second time only at step 7's \"Grade the written tree\" step, where the written-tree run grades the committed tree (and its count replaces this one's in the closing line when they differ); never re-run the gate merely to re-measure the count, because a re-measure costs the whole ceremony's wall time again to re-derive a number this run already produced.";
  // Amended by AC-STE-969.11 (M_498ac7; decided by the release orchestrator, 2026-12-26, dpt#217): line 91, permitted by its number until now,
  // also names the renamed Linear server's listing (AC-STE-969.10). It is admitted by its exact bytes only from here on.
  const SHIP_LINE_91_TEXT =
    "4. **Sibling not provably idle**. A plan that declares `spans_repos:` has a copy in each sibling repository it names; refuse unless every declared sibling is provably `idle` — located, a git repository, toolkit-managed, bound to this repository's tracker project, holding the `M<N>` plan and at least one FR bound to it, with no active one in any worktree, local branch or remote-tracking ref. Run `bun run ${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/sibling_release.ts <projectRoot> <planFile> <milestone> [--partial] [--children <listingFile>]`, `--children` required only in a repository declaring a shared container (`repo_tag`), `<listingFile>` the milestone's children as the tracker returns them (Jira: the milestone Epic's child issues, with fields `summary`, `issuetype`, `labels`, `description`, `creator`, `status` and `parent`, and on v2 `view: \"full\"`; Linear: the project's issues, fetched with `includeArchived: true`, or on the renamed server with `ListIssues` and `archiveMode: \"all\"`, raising `skip` until `page.hasMore` is false (save those pages as they come, with no `requestCursor`); a listing past one page is the JSON array of every page in order, each fetched with the previous page's top-level `cursor` until `hasNextPage` is false (Jira: `nextPageToken` until `isLast`, or — when the Atlassian server answers in its wrapped shape — `issues.pageInfo.endCursor` until `issues.pageInfo.hasNextPage` is false; save each page verbatim either way), each page after the first saved with that cursor as `requestCursor`): exit 1 ⇒ refuse with its stderr verbatim; exit 0 ⇒ its stdout lines are the `Spans:` footer. `--children` is not required for a numeric `M<N>` milestone under a Jira shared binding — it has no Epic, so no child listing — and the front door prints `children=none (no container)` in place of the count.";
  // RULING (STE-970, M_fa0afa): the release orchestrator's, 2026-12-29 — base line 226, the token rollup of the release, says that the ledger keeps rows
  // per branch (AC-STE-970.14). Admitted as these exact bytes only.
  const SHIP_ROLLUP_LINE = 226;
  const SHIP_ROLLUP_TEXT =
    "**Render the `## Token Stats` rollup.** Opt-in gate: skip this rollup render when `readTokenStatsConfig(projectRoot).enabled === false`. Alongside the stamp, read the token ledger (`.dpt/ledger/token-ledger.jsonl`; absent or no rows for this milestone ⇒ skip, vacuously), scope rows to this milestone first — a row belongs when its `claimed_by` names an in-scope FR, when it is unclaimed and its `git_branch` is on the milestone's branch lineage, or when it carries the `DESIGN_BUCKET` sentinel as its `claimed_by` (a demoted row) and its `git_branch` is on that same lineage: a demoted row names no in-scope FR and is not unclaimed, so without its own leg it would be dropped before the render and shrink the milestone total — the sentinel marks shared-session cost, not another milestone's cost. That keeps a shared ledger from leaking another milestone's rows. The ledger keeps rows per branch, and a row on another FR's branch stays that FR's. Then call `renderMilestoneRollup(rows, { frOrder })` / its upsert counterpart `upsertMilestoneRollup` from `adapters/_shared/src/token_stats_render.ts` to write the milestone rollup into the resolved plan file (`specs/plan/M<N>.md`, or the archive-fallback path): one per-FR subtotal line per model for each in-scope FR (plan order), a `(main-loop)` line per model for unattributed orchestrator rows, a `design/exploration` line covering both unclaimed `brainstorm` rows and rows demoted there from any skill when two FRs of one session claim the same rows (demoted rows carry the sentinel as their `claimed_by`, so shared-session cost stays visible on one line instead of being double-counted), and a milestone `total` row.";
  // Lines admitted by their exact bytes only, never by their number. A new entry takes one more ruling and no code change.
  const SHIP_EXACT_LINES: { line: number; text: string; ruling: string }[] = [
    { line: SHIP_DIRTY_TREE_REMEDY_LINE, text: SHIP_DIRTY_TREE_REMEDY_TEXT, ruling: "the orchestrator approved under the owner's delegation, 2026-12-10, dpt#162" },
    { line: 89, text: SHIP_WRITTEN_TREE_LINE_89_TEXT, ruling: "the release orchestrator under the owner's delegation, 2026-12-26, dpt#200" },
    { line: SHIP_PERMITTED_LINE, text: SHIP_LINE_91_TEXT, ruling: "decided by the release orchestrator, 2026-12-26, dpt#217" },
    { line: SHIP_ROLLUP_LINE, text: SHIP_ROLLUP_TEXT, ruling: "the release orchestrator's, 2026-12-29, STE-970" },
  ];
  const SHIP_PERMITTED = [SHIP_PERMITTED_LINE, SHIP_EPIC_CLOSE_LINE, ...SHIP_SETTINGS_HOME_LINES, SHIP_TRUNK_OK_GATE_LINE, ...SHIP_EXACT_LINES.map((e) => e.line)];

  // RULING (STE-670, M_1e0717, operator 2026-10-12): the ONE admitted new
  // region is the `### 9b. Explainer video offer` section, from its heading up
  // to (not including) the `### 10. Opt-in /pr chain` heading that must follow
  // it directly. It is a NAMED hunk, not a criterion: it is stripped whole and
  // the rest of the file must line up with SHIP_KICKOFF on {91, 265}. A second
  // heading inside the region, or a region that does not end at step 10, is
  // not this hunk and is refused.
  const SHIP_9B_HEADING = "### 9b. Explainer video offer";
  const SHIP_10_HEADING = "### 10. Opt-in /pr chain";

  /** Strip the admitted 9b hunk; `error` names why the region is not the admitted one. */
  function stripAdmitted9b(text: string): { text: string; region: string[]; error: string | null } {
    const lines = text.split("\n");
    const start = lines.indexOf(SHIP_9B_HEADING);
    if (start === -1) return { text, region: [], error: null };
    if (lines.indexOf(SHIP_9B_HEADING, start + 1) !== -1) return { text, region: [], error: "9b heading occurs twice" };
    let end = start + 1;
    while (end < lines.length && !/^#{1,3} /.test(lines[end]!)) end++;
    if (lines[end] !== SHIP_10_HEADING) return { text, region: [], error: `9b region ends at ${JSON.stringify(lines[end] ?? "<eof>")}, not step 10` };
    return { text: [...lines.slice(0, start), ...lines.slice(end)].join("\n"), region: lines.slice(start, end), error: null };
  }

  // RULING (STE-689, M_7a948e, operator 2026-10-21): the SECOND admitted new
  // region is the `**Unversioned run (`changelog_unversioned: true` in `## Docs`).**`
  // paragraph that sits directly under `## Flow` (AC-STE-689.8). The region is
  // exactly two lines: the one-line paragraph opening with that start marker,
  // and its blank-line terminator, which must sit directly before
  // `### 1. Resolve milestone + FR list`.
  // It is a NAMED hunk, not a criterion: it must occur exactly once, it is
  // stripped whole alongside the 9b hunk, and the rest of the file must still
  // line up with SHIP_KICKOFF on {91, 265}. The same ruling admits STE-691's
  // refusal #4 sentence, in place on line 91 — see the STE-691 ruling below.
  const SHIP_UNVERSIONED_MARKER = "**Unversioned run (`changelog_unversioned: true` in `## Docs`).**";
  const SHIP_STEP1_HEADING = "### 1. Resolve milestone + FR list";

  /** Strip the admitted Unversioned-run hunk; `error` names why the region is not the admitted one. */
  function stripAdmittedUnversioned(text: string): { text: string; region: string[]; error: string | null } {
    const lines = text.split("\n");
    const starts = lines.flatMap((l, i) => (l.startsWith(SHIP_UNVERSIONED_MARKER) ? [i] : []));
    if (starts.length === 0) return { text, region: [], error: null };
    if (starts.length > 1) return { text, region: [], error: "Unversioned-run paragraph occurs twice" };
    // Exactly two lines: the one-line paragraph and its blank terminator, then step 1.
    const start = starts[0]!;
    const end = start + 1;
    if (lines[end] !== "" || lines[end + 1] !== SHIP_STEP1_HEADING)
      return { text, region: [], error: `Unversioned-run region is not paragraph + blank line directly before step 1 (next: ${JSON.stringify(lines[end] ?? "<eof>")})` };
    return { text: [...lines.slice(0, start), ...lines.slice(end + 1)].join("\n"), region: lines.slice(start, end + 1), error: null };
  }

  // RULING (STE-887, M_569e22, operator 2026-11-29): "drive all follow-ups to
  // release by yourself pls". The THIRD admitted new region is the
  // `**External run (`release.mode: external` in `specs/settings.yaml`).**`
  // paragraph (AC-STE-887.3). The region is exactly two lines: the one-line
  // paragraph opening with that start marker, and its blank-line terminator. It
  // must sit directly after the Unversioned-run region (that paragraph and its
  // blank line) and directly before `### 1. Resolve milestone + FR list`. It is a
  // NAMED hunk, not a criterion: it must occur exactly once, it is stripped whole
  // BEFORE the Unversioned-run hunk (which then again sits directly before step
  // 1), and the rest of the file must still line up with SHIP_KICKOFF on
  // SHIP_PERMITTED. A duplicate, a moved region or a glued line is refused.
  const SHIP_EXTERNAL_MARKER = "**External run (`release.mode: external` in `specs/settings.yaml`).**";

  /** Strip the admitted External-run hunk; `error` names why the region is not the admitted one. */
  function stripAdmittedExternal(text: string): { text: string; region: string[]; error: string | null } {
    const lines = text.split("\n");
    const starts = lines.flatMap((l, i) => (l.startsWith(SHIP_EXTERNAL_MARKER) ? [i] : []));
    if (starts.length === 0) return { text, region: [], error: null };
    if (starts.length > 1) return { text, region: [], error: "External-run paragraph occurs twice" };
    const start = starts[0]!;
    if (lines[start - 1] !== "" || !(lines[start - 2] ?? "").startsWith(SHIP_UNVERSIONED_MARKER))
      return { text, region: [], error: `External-run region does not sit directly after the Unversioned-run region (previous: ${JSON.stringify(lines[start - 1] ?? "<bof>")})` };
    if (lines[start + 1] !== "" || lines[start + 2] !== SHIP_STEP1_HEADING)
      return { text, region: [], error: `External-run region is not paragraph + blank line directly before step 1 (next: ${JSON.stringify(lines[start + 1] ?? "<eof>")})` };
    return { text: [...lines.slice(0, start), ...lines.slice(start + 2)].join("\n"), region: lines.slice(start, start + 2), error: null };
  }

  // RULING (STE-887, M_569e22, operator 2026-11-29): "drive all follow-ups to
  // release by yourself pls". The FOURTH admitted new region is step 7's two
  // front-door bullets (AC-STE-887.4): exactly two consecutive lines, the one
  // opening `- **Breaking-change footer** —` and then the one opening
  // `- **Message front door** —`, directly after the `- **Footers** —` bullet.
  // It is a NAMED hunk, not a criterion: each bullet occurs exactly once, both
  // or neither, stripped whole after the Unversioned-run hunk and before 9b; the
  // rest of the file must still line up with SHIP_KICKOFF on SHIP_PERMITTED. A
  // duplicate, a lone bullet, a split pair or a moved region is refused.
  const SHIP_FOOTERS_BULLET = "- **Footers** —";
  const SHIP_BREAKING_BULLET = "- **Breaking-change footer** —";
  const SHIP_FRONT_DOOR_BULLET = "- **Message front door** —";

  /** Strip the admitted front-door bullets; `error` names why the region is not the admitted one. */
  function stripAdmittedFrontDoorBullets(text: string): { text: string; region: string[]; error: string | null } {
    const lines = text.split("\n");
    const b = lines.flatMap((l, i) => (l.startsWith(SHIP_BREAKING_BULLET) ? [i] : []));
    const d = lines.flatMap((l, i) => (l.startsWith(SHIP_FRONT_DOOR_BULLET) ? [i] : []));
    if (b.length === 0 && d.length === 0) return { text, region: [], error: null };
    if (b.length > 1 || d.length > 1) return { text, region: [], error: "front-door bullet occurs twice" };
    if (b.length !== 1 || d.length !== 1) return { text, region: [], error: "front-door bullets are not both present" };
    const start = b[0]!;
    if (d[0] !== start + 1) return { text, region: [], error: "front-door bullets are not two consecutive lines" };
    if (!(lines[start - 1] ?? "").startsWith(SHIP_FOOTERS_BULLET))
      return { text, region: [], error: `front-door bullets do not sit directly after the Footers bullet (previous: ${JSON.stringify(lines[start - 1] ?? "<bof>")})` };
    return { text: [...lines.slice(0, start), ...lines.slice(start + 2)].join("\n"), region: lines.slice(start, start + 2), error: null };
  }

  // RULING (STE-906, M_ef060c, operator 2026-12-02): "lets fix all findings/follow-ups -- drive them to release too".
  // The FIFTH admitted new region is pre-flight refusal #5 (AC-STE-906.13): exactly two
  // lines, the paragraph below byte for byte and its blank-line terminator, sitting after
  // the whole #4 block (a blank line before it) and directly before `## Flow`. It is a
  // NAMED hunk, not a criterion: it must occur exactly once, it is stripped whole FIRST,
  // and the rest of the file must still line up with SHIP_KICKOFF on SHIP_PERMITTED. A
  // duplicate, a moved region, a glued line or one changed byte is refused.
  const SHIP_TRACEABILITY_MARKER = "5. **Traceability rows miss fix-round files**";
  const SHIP_TRACEABILITY_PARAGRAPH =
    "5. **Traceability rows miss fix-round files**. Run `bun run ${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/spec_archive/traceability_coverage.ts <projectRoot> <milestone>`. It grades only this milestone: each file that a fix commit after the archive commit touched, under a `Refs:` line naming one of its FRs, must appear in one of those FRs' Traceability Matrix rows. Exit 1 ⇒ refuse with its stderr verbatim; the remedy is the same command with `--write`, then a commit of `specs/requirements.md` alone. Exit 0 ⇒ continue, including after its `not graded` and `no row` lines.";
  const SHIP_FLOW_HEADING = "## Flow";
  const SHIP_REFUSAL_4_MARKER = "4. **Sibling not provably idle**";

  /** Strip the admitted refusal #5 hunk; `error` names why the region is not the admitted one. */
  function stripAdmittedTraceability(text: string): { text: string; region: string[]; error: string | null } {
    const lines = text.split("\n");
    const starts = lines.flatMap((l, i) => (l.startsWith(SHIP_TRACEABILITY_MARKER) ? [i] : []));
    if (starts.length === 0) return { text, region: [], error: null };
    if (starts.length > 1) return { text, region: [], error: "Traceability paragraph occurs twice" };
    const start = starts[0]!;
    if (lines[start] !== SHIP_TRACEABILITY_PARAGRAPH) return { text, region: [], error: "Traceability paragraph is not the admitted bytes" };
    const four = lines.findIndex((l) => l.startsWith(SHIP_REFUSAL_4_MARKER));
    if (four === -1 || four > start) return { text, region: [], error: "Traceability paragraph does not sit after refusal #4" };
    if (lines[start - 1] !== "")
      return { text, region: [], error: `Traceability region does not follow a blank line (previous: ${JSON.stringify(lines[start - 1] ?? "<bof>")})` };
    if (lines[start + 1] !== "" || lines[start + 2] !== SHIP_FLOW_HEADING)
      return { text, region: [], error: `Traceability region is not paragraph + blank line directly before ## Flow (next: ${JSON.stringify(lines[start + 1] ?? "<eof>")})` };
    return { text: [...lines.slice(0, start), ...lines.slice(start + 2)].join("\n"), region: lines.slice(start, start + 2), error: null };
  }

  // RULING (STE-966, M_498ac7): the release orchestrator under the owner's delegation, 2026-12-26, dpt#200. The SIXTH admitted new region is the
  // `**Grade the written tree.**` paragraph (AC-STE-966.8): exactly two lines, the paragraph below byte for byte and its blank-line terminator,
  // directly before the line opening `git add` the expected-modified set. A NAMED hunk: exactly once, stripped whole, one changed byte, a moved
  // region or a glued line is refused.
  const SHIP_WRITTEN_TREE_MARKER = "**Grade the written tree.**";
  const SHIP_WRITTEN_TREE_PARAGRAPH =
    "**Grade the written tree.** After the last write and before `git add`, run `bun run ${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/release_written_tree.ts start <projectRoot> <newVersion>`, which prints a fresh output path under `.dpt/ledger/`. Then run /dev-process-toolkit:gate-check on the written tree and save its test command's output and exit code with `<test command> > <path> 2>&1; echo $? > <path>.exit` (a redirect, never `| tee`, which hides the exit code); with more than one declared test command, run instead the one line per entry that `start` prints, each into its own `<path>.N` and `<path>.N.exit`. Then run `bun run ${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/release_written_tree.ts check <projectRoot>` (add `--driven` in a driven run; add `--stack <name>` or `--no-count` only when its refusal offers them; add `--lower-total <N>` only when tests were removed on purpose and its refusal names that count). Abort on GATE FAILED whatever `check` says. On `check` exit 1, abort before `git add` exactly like the agreement check: nothing is staged, there is no commit, the bumped files stay, and the refusal is quoted. This step is the last before `git add`; it ties the graded run to the tree by a worktree digest, and when its count differs from the pre-flight's it replaces the CHANGELOG closing line (only that line). The final report names both runs: the pre-flight count, and the written-tree verdict and count, quoting `check`'s \"not graded by code\" line when `--no-count` was used. The check stops mistakes, not deliberate forgery.";
  const SHIP_GIT_ADD_MARKER = "`git add` the expected-modified set";

  /** Strip the admitted Grade-the-written-tree hunk; `error` names why the region is not the admitted one. */
  function stripAdmittedWrittenTree(text: string): { text: string; region: string[]; error: string | null } {
    const lines = text.split("\n");
    const starts = lines.flatMap((l, i) => (l.startsWith(SHIP_WRITTEN_TREE_MARKER) ? [i] : []));
    if (starts.length === 0) return { text, region: [], error: null };
    if (starts.length > 1) return { text, region: [], error: "Written-tree paragraph occurs twice" };
    const start = starts[0]!;
    if (lines[start] !== SHIP_WRITTEN_TREE_PARAGRAPH) return { text, region: [], error: "Written-tree paragraph is not the admitted bytes" };
    if (lines[start + 1] !== "" || !(lines[start + 2] ?? "").startsWith(SHIP_GIT_ADD_MARKER))
      return { text, region: [], error: `Written-tree region is not paragraph + blank line directly before the git add line (next: ${JSON.stringify(lines[start + 1] ?? "<eof>")})` };
    return { text: [...lines.slice(0, start), ...lines.slice(start + 2)].join("\n"), region: lines.slice(start, start + 2), error: null };
  }

  /** The live text with the four admitted regions above step 9 stripped: base coordinates through step 9. */
  function shipAboveBase(text: string): string {
    return stripAdmittedFrontDoorBullets(stripAdmittedUnversioned(stripAdmittedExternal(stripAdmittedTraceability(stripAdmittedWrittenTree(text).text).text).text).text).text;
  }

  /** The number of admitted lines above step 9 in `text` (refusal #5 + External + Unversioned + front-door bullets). */
  function shipAdmittedAbove(text: string): number {
    const w = stripAdmittedWrittenTree(text);
    const t = stripAdmittedTraceability(w.text);
    const e = stripAdmittedExternal(t.text);
    const u = stripAdmittedUnversioned(e.text);
    return w.region.length + t.region.length + e.region.length + u.region.length + stripAdmittedFrontDoorBullets(u.text).region.length;
  }

  /** The ship guard: every admitted hunk stripped, then line-for-line on SHIP_PERMITTED. */
  function shipDrift(before: string, after: string): string[] {
    const w = stripAdmittedWrittenTree(after);
    if (w.error) return [w.error];
    const t = stripAdmittedTraceability(w.text);
    if (t.error) return [t.error];
    const e = stripAdmittedExternal(t.text);
    if (e.error) return [e.error];
    const u = stripAdmittedUnversioned(e.text);
    if (u.error) return [u.error];
    const f = stripAdmittedFrontDoorBullets(u.text);
    if (f.error) return [f.error];
    const s = stripAdmitted9b(f.text);
    if (s.error) return [s.error];
    const out = driftBeyond(before, s.text, SHIP_PERMITTED);
    if (out.length > 0 && out[0]!.startsWith("line count")) return out;
    // Lines 75 (AC-STE-931.12), 89 (AC-STE-966.8) and 91 (AC-STE-969.11) are admitted by their exact bytes only, never by their number.
    for (const x of SHIP_EXACT_LINES) {
      const was = before.split("\n")[x.line - 1];
      const is = s.text.split("\n")[x.line - 1];
      if (is !== was && is !== x.text) out.push(`line ${x.line}`);
    }
    return out.sort((x, y) => Number(x.slice(5)) - Number(y.slice(5)));
  }

  /** The live skill with both STE-887 regions present: synthesised where they have not landed yet. */
  function withSte887Regions(text: string): string[] {
    const ls = text.split("\n");
    const u = ls.findIndex((l) => l.startsWith(SHIP_UNVERSIONED_MARKER));
    const withExt = ls.some((l) => l.startsWith(SHIP_EXTERNAL_MARKER))
      ? ls
      : [...ls.slice(0, u + 2), `${SHIP_EXTERNAL_MARKER} Synthesised for the controls.`, "", ...ls.slice(u + 2)];
    const f = withExt.findIndex((l) => l.startsWith(SHIP_FOOTERS_BULLET));
    return withExt.some((l) => l.startsWith(SHIP_BREAKING_BULLET))
      ? withExt
      : [...withExt.slice(0, f + 1), `${SHIP_BREAKING_BULLET} synthesised.`, `${SHIP_FRONT_DOOR_BULLET} synthesised.`, ...withExt.slice(f + 1)];
  }

  test("skills/ship-milestone/SKILL.md differs from the 134fe2e6 base only on lines 9, 75, 89, 91, 151, 163, 200, 226 and 265, each rewritten in place, plus the admitted 9b section and the written-tree region", () => {
    const now = readFileSync(join(REPO, SHIP), "utf-8");
    const then = shipKickoff(SHIP);
    expect(shipDrift(then, now)).toEqual([]);
    // STE-713: each settings-home line names the settings file AND still names the legacy block,
    // and opens as its base line did, so it is the same sentence rewritten in place, not a new one.
    // Read in base coordinates: every admitted region above them is stripped first.
    const stripped = shipAboveBase(now).split("\n");
    for (const n of SHIP_SETTINGS_HOME_LINES) {
      const was = then.split("\n")[n - 1]!;
      const is = stripped[n - 1]!;
      expect(was, `base line ${n} named the CLAUDE.md block`).toContain("`## Release Files` block");
      expect(was, `base line ${n} did not name the settings file`).not.toContain("specs/settings.yaml");
      expect(is, `line ${n} names the settings file`).toContain("specs/settings.yaml");
      expect(is, `line ${n} keeps the legacy block for unmigrated trees`).toContain("`## Release Files` block");
      expect(is.slice(0, 20), `line ${n} is the same sentence`).toBe(was.slice(0, 20));
    }
    // The admitted hunk is the 9b section itself, carrying the AC-STE-670.2 literals.
    const { region, error } = stripAdmitted9b(now);
    expect(error).toBeNull();
    expect(region[0]).toBe(SHIP_9B_HEADING);
    expect(region.join("\n")).toContain("Make an explainer video for M<N>? [y/N]");
    expect(region.join("\n")).toContain("Run: /video <slug>");
    expect(then.includes(SHIP_9B_HEADING), "the base has no 9b section").toBe(false);
    // The second admitted hunk is the Unversioned-run paragraph, carrying the AC-STE-689.8 literals.
    // Read past the External-run hunk, which sits between this region and step 1 once it lands.
    const u = stripAdmittedUnversioned(stripAdmittedExternal(now).text);
    expect(u.error).toBeNull();
    expect(u.region.length, "the Unversioned-run region is the paragraph + its blank line").toBe(2);
    expect(u.region[0]!.startsWith(SHIP_UNVERSIONED_MARKER)).toBe(true);
    expect(u.region[u.region.length - 1], "the region ends at its blank-line terminator").toBe("");
    expect(now.split("\n")[now.split("\n").indexOf(u.region[0]!) - 2], "the paragraph sits directly under ## Flow").toBe("## Flow");
    const uText = u.region.join("\n");
    expect(uText).toContain("shipped_in: unreleased");
    expect(uText).toContain("Release: unreleased");
    expect(uText).toContain("release/<milestone-lowercase>-unreleased");
    expect(then.includes(SHIP_UNVERSIONED_MARKER), "the base has no Unversioned-run paragraph").toBe(false);
    // Line 265 is read past every admitted hunk above it (Unversioned run, External run, front-door bullets).
    const epic = shipAboveBase(now).split("\n")[SHIP_EPIC_CLOSE_LINE - 1]!;
    expect(then.split("\n")[SHIP_EPIC_CLOSE_LINE - 1], "line 265 was the checklist's item 3 at the kickoff").toMatch(/^  3\. Update any external references/);
    expect(epic).toMatch(/^  3\. Update any external references/);
    expect(epic, "line 265 names closing the milestone Epic by its key").toContain("close the milestone Epic <P>-<N>");
    expect(epic, "and the sharing condition").toMatch(/spans_repos.*shared/);
    // RULING (STE-900, M_41a038): the admitted gate line carries exactly its pinned bytes.
    expect(shipAboveBase(now).split("\n")[SHIP_TRUNK_OK_GATE_LINE - 1], "base line 200 is the STE-900 gate sentence, exact bytes").toBe(SHIP_TRUNK_OK_GATE_TEXT);
    expect(then.split("\n")[SHIP_TRUNK_OK_GATE_LINE - 1]!.startsWith("**Universal pre-commit branch gate (STE-228)."), "base line 200 was the gate sentence at the kickoff").toBe(true);
    const line = now.split("\n")[SHIP_PERMITTED_LINE - 1]!;
    expect(line).toMatch(/^4\. \*\*Sibling not provably idle\*\*/);
    expect(then.split("\n")[SHIP_PERMITTED_LINE - 1]).toMatch(/^4\. \*\*Sibling not provably idle\*\*/);
    expect(line, "the corrected line names Linear's measured cursor field").toContain("top-level `cursor`");
    expect(line, "and no longer tells a Linear child to follow `endCursor` at top level").not.toMatch(/previous page's `endCursor`/);
  });

  test("NEGATIVE CONTROL — a changed line in ship-milestone outside {9, 75, 89, 91, 151, 163, 200, 226, 265}, or an added line outside the 9b, Unversioned-run or written-tree regions, fails the guard", () => {
    const now = readFileSync(join(REPO, SHIP), "utf-8");
    const then = shipKickoff(SHIP);
    const lines = now.split("\n");
    const third = [...lines];
    third[39] = `${third[39]} (edited)`;
    expect(shipDrift(then, third.join("\n"))).toEqual(["line 40"]);
    const added = [...lines.slice(0, 50), "an added line", ...lines.slice(50)];
    expect(shipDrift(then, added.join("\n"))).toHaveLength(1);
    // Just past the region: an added line inside step 10 is not part of 9b.
    const ten = lines.indexOf(SHIP_10_HEADING);
    expect(ten, "control: step 10's heading is present").toBeGreaterThan(0);
    const afterRegion = [...lines.slice(0, ten + 1), "an added line", ...lines.slice(ten + 1)];
    expect(shipDrift(then, afterRegion.join("\n"))).toHaveLength(1);
    // A changed line right after the region (step 10 body) is drift too.
    const tenBody = [...lines];
    tenBody[ten + 2] = `${tenBody[ten + 2]} (edited)`;
    expect(shipDrift(then, tenBody.join("\n"))).toHaveLength(1);
    // A second heading smuggled into the region is not the admitted hunk.
    const nine = lines.indexOf(SHIP_9B_HEADING);
    if (nine !== -1) {
      const smuggled = [...lines.slice(0, nine + 1), "### 9c. Another section", ...lines.slice(nine + 1)];
      expect(shipDrift(then, smuggled.join("\n"))).toHaveLength(1);
    }
    // The admitted region does not admit a stray edit before it: base line 268 (step 9 body) stays frozen.
    // In the live file it sits lower by the admitted lines above it: 2 for the Unversioned-run paragraph
    // (live line 270), plus 2 for the External-run paragraph and 2 for the front-door bullets once they land.
    const before9b = [...lines];
    const live268 = 267 + shipAdmittedAbove(now);
    expect(shipAdmittedAbove(now), "control: the Unversioned-run region is at least admitted above step 9").toBeGreaterThanOrEqual(2);
    expect(before9b[live268], `control: live line ${live268 + 1} is base line 268`).toBe(then.split("\n")[267]);
    before9b[live268] = `${before9b[live268]} (edited)`;
    expect(shipDrift(then, before9b.join("\n"))).toEqual(["line 268"]);

    // STE-689: the Unversioned-run region admits nothing beyond itself.
    const uStart = lines.findIndex((l) => l.startsWith(SHIP_UNVERSIONED_MARKER));
    expect(uStart, "control: the Unversioned-run paragraph is present").toBeGreaterThan(0);
    const step1 = lines.indexOf(SHIP_STEP1_HEADING);
    // Step 1 follows the region's blank terminator, past the External-run region (2 lines) once it lands.
    const ext = stripAdmittedExternal(now);
    expect(ext.error).toBeNull();
    expect(step1, "control: step 1 follows the region's blank terminator").toBe(uStart + 2 + ext.region.length);
    // (a) A stray added line just BEFORE the region (between ## Flow's blank and the paragraph).
    const strayBefore = [...lines.slice(0, uStart), "a stray line", ...lines.slice(uStart)];
    expect(shipDrift(then, strayBefore.join("\n"))).toHaveLength(1);
    // (a) A stray added line just AFTER the region (directly after step 1's heading).
    const strayAfter = [...lines.slice(0, step1 + 1), "a stray line", ...lines.slice(step1 + 1)];
    expect(shipDrift(then, strayAfter.join("\n"))).toHaveLength(1);
    // (a) A stray line glued to the paragraph's end (no blank terminator before step 1) is not the hunk.
    const glued = [...lines.slice(0, uStart + 1), "a stray line", ...lines.slice(uStart + 1)];
    expect(shipDrift(then, glued.join("\n"))).toHaveLength(1);
    // (a) Removing the blank terminator, so the paragraph runs straight into step 1, is refused.
    const noBlank = [...lines.slice(0, uStart + 1), ...lines.slice(uStart + 2)];
    expect(shipDrift(then, noBlank.join("\n"))).toHaveLength(1);
    // (a) An edit to step 1's heading line (right after the region) is drift.
    const step1Edit = [...lines];
    step1Edit[step1] = `${step1Edit[step1]} (edited)`;
    expect(shipDrift(then, step1Edit.join("\n"))).toHaveLength(1);
    // (b) A duplicated region fails, in place or elsewhere in the file.
    const dupInPlace = [...lines.slice(0, uStart + 2), lines[uStart]!, "", ...lines.slice(uStart + 2)];
    expect(shipDrift(then, dupInPlace.join("\n"))).toEqual(["Unversioned-run paragraph occurs twice"]);
    const ten2 = lines.indexOf(SHIP_10_HEADING);
    const dupElsewhere = [...lines.slice(0, ten2), lines[uStart]!, "", ...lines.slice(ten2)];
    expect(shipDrift(then, dupElsewhere.join("\n"))).toEqual(["Unversioned-run paragraph occurs twice"]);
    // The region moved away from directly before step 1 is not the admitted hunk.
    const moved = [...lines.slice(0, uStart), ...lines.slice(uStart + 2, ten2), lines[uStart]!, "", ...lines.slice(ten2)];
    expect(shipDrift(then, moved.join("\n"))).toHaveLength(1);
  });

  test("AC-STE-931.12 — the live skill's base line 75 is the dirty-tree remedy in its exact bytes, and the freeze still holds", () => {
    const now = readFileSync(join(REPO, SHIP), "utf-8");
    const then = shipKickoff(SHIP);
    expect(shipAboveBase(now).split("\n")[SHIP_DIRTY_TREE_REMEDY_LINE - 1], "base line 75 is the STE-931 remedy, exact bytes").toBe(SHIP_DIRTY_TREE_REMEDY_TEXT);
    expect(then.split("\n")[SHIP_DIRTY_TREE_REMEDY_LINE - 1]!.startsWith("   Remedy: commit or stash unrelated changes"), "base line 75 offered a stash at the kickoff").toBe(true);
    expect(shipDrift(then, now)).toEqual([]);
  });

  test("NEGATIVE CONTROL — STE-931: the freeze guard reports base line 75 carrying any other bytes as drift", () => {
    const now = readFileSync(join(REPO, SHIP), "utf-8");
    const then = shipKickoff(SHIP);
    expect(shipDrift(then, now), "control: the live skill passes the guard").toEqual([]);
    const lines = now.split("\n");
    const at = lines.indexOf(SHIP_DIRTY_TREE_REMEDY_TEXT);
    expect(at, "the live remedy line is present, once").toBeGreaterThanOrEqual(0);
    const altered = [...lines];
    altered[at] = `${SHIP_DIRTY_TREE_REMEDY_TEXT} extra`;
    expect(shipDrift(then, altered.join("\n")).length, "line 75 with other bytes must be drift").toBeGreaterThan(0);
  });

  test("AC-STE-966.8 — the live skill carries the Grade-the-written-tree region and base line 89 by exact bytes, and the freeze still holds", () => {
    const now = readFileSync(join(REPO, SHIP), "utf-8");
    const then = shipKickoff(SHIP);
    const w = stripAdmittedWrittenTree(now);
    expect(w.error).toBeNull();
    expect(w.region, "the region is the paragraph + its blank line").toEqual([SHIP_WRITTEN_TREE_PARAGRAPH, ""]);
    expect(shipAboveBase(now).split("\n")[88], "base line 89 is the STE-966 sentence, exact bytes").toBe(SHIP_WRITTEN_TREE_LINE_89_TEXT);
    expect(shipDrift(then, now)).toEqual([]);
  });

  test("AC-STE-969.10 — line 91 names the renamed server's `archiveMode` and `skip`, and is admitted by its exact bytes only", () => {
    const now = readFileSync(join(REPO, SHIP), "utf-8");
    const then = shipKickoff(SHIP);
    expect(shipDrift(then, now)).toEqual([]);
    expect(now.split("\n")[SHIP_PERMITTED_LINE - 1]).toBe(SHIP_LINE_91_TEXT);
    expect(SHIP_LINE_91_TEXT).toContain('`archiveMode: "all"`');
    expect(SHIP_LINE_91_TEXT).toContain("`skip`");
    const edit = (n: number, f: (l: string) => string): string => now.split("\n").map((l, i) => (i === n - 1 ? f(l) : l)).join("\n");
    // One byte changed, early on the line, inside the new text, or at its end.
    for (const at of [SHIP_LINE_91_TEXT.indexOf("refuse unless"), SHIP_LINE_91_TEXT.indexOf("archiveMode"), SHIP_LINE_91_TEXT.length - 1]) expect(shipDrift(then, edit(SHIP_PERMITTED_LINE, (l) => `${l.slice(0, at)}\u0000${l.slice(at + 1)}`))).toEqual([`line ${SHIP_PERMITTED_LINE}`]);
    // An edit to a neighbouring line.
    for (const n of [SHIP_PERMITTED_LINE - 1, SHIP_PERMITTED_LINE + 1]) expect(shipDrift(then, edit(n, (l) => `${l}x`))).toEqual([`line ${n}`]);
  });

  test("AC-STE-970.14 — the rollup line says that rows are kept per branch, and is admitted by its exact bytes only", () => {
    const now = readFileSync(join(REPO, SHIP), "utf-8");
    const then = shipKickoff(SHIP);
    expect(shipDrift(then, now)).toEqual([]);
    const lines = now.split("\n");
    const at = lines.indexOf(SHIP_ROLLUP_TEXT);
    expect(at).toBeGreaterThan(-1);
    const edit = (i: number, f: (l: string) => string): string => lines.map((l, n) => (n === i ? f(l) : l)).join("\n");
    for (const f of [(l: string) => `${l}x`, (l: string) => l.replace("per branch", "per FR"), (l: string) => `x${l}`]) {
      expect(shipDrift(then, edit(at, f))).toEqual([`line ${SHIP_ROLLUP_LINE}`]);
    }
    for (const n of [-1, 1]) expect(shipDrift(then, edit(at + n, (l) => `${l}x`))).toEqual([`line ${SHIP_ROLLUP_LINE + n}`]);
  });

  test("NEGATIVE CONTROL — STE-966: the written-tree region and base line 89 admit nothing beyond their exact bytes", () => {
    const now = readFileSync(join(REPO, SHIP), "utf-8");
    const then = shipKickoff(SHIP);
    const lines = now.split("\n");
    const p = lines.indexOf(SHIP_WRITTEN_TREE_PARAGRAPH);
    expect(p, "control: the region is present, once").toBeGreaterThan(0);
    expect(shipDrift(then, now), "control: the live skill passes the guard").toEqual([]);
    // Moved: after the git add line.
    const without = [...lines.slice(0, p), ...lines.slice(p + 2)];
    const g = without.findIndex((l) => l.startsWith(SHIP_GIT_ADD_MARKER));
    const moved = [...without.slice(0, g + 1), SHIP_WRITTEN_TREE_PARAGRAPH, "", ...without.slice(g + 1)];
    expect(shipDrift(then, moved.join("\n")).length, "region moved after git add").toBeGreaterThan(0);
    // Doubled.
    const doubled = [...lines.slice(0, p), SHIP_WRITTEN_TREE_PARAGRAPH, "", ...lines.slice(p)];
    expect(shipDrift(then, doubled.join("\n"))).toEqual(["Written-tree paragraph occurs twice"]);
    // One byte changed.
    const changed = [...lines];
    changed[p] = SHIP_WRITTEN_TREE_PARAGRAPH.replace("forgery.", "forgery!");
    expect(changed[p], "control: exactly one byte differs").not.toBe(SHIP_WRITTEN_TREE_PARAGRAPH);
    expect(changed[p]!.length).toBe(SHIP_WRITTEN_TREE_PARAGRAPH.length);
    expect(shipDrift(then, changed.join("\n"))).toEqual(["Written-tree paragraph is not the admitted bytes"]);
    // Line 89 with one byte changed.
    const at = lines.indexOf(SHIP_WRITTEN_TREE_LINE_89_TEXT);
    expect(at, "the live line 89 is present, once").toBeGreaterThanOrEqual(0);
    const l89 = [...lines];
    l89[at] = SHIP_WRITTEN_TREE_LINE_89_TEXT.replace("re-derive", "re-derivE");
    expect(l89[at], "control: exactly one byte differs").not.toBe(SHIP_WRITTEN_TREE_LINE_89_TEXT);
    expect(shipDrift(then, l89.join("\n"))).toEqual(["line 89"]);
  });

  test("AC-STE-887.5 — the live skill carries the External-run paragraph and the two front-door bullets, each admitted whole, and the freeze still holds", () => {
    const now = readFileSync(join(REPO, SHIP), "utf-8");
    const then = shipKickoff(SHIP);
    expect(then.includes(SHIP_EXTERNAL_MARKER), "the base has no External-run paragraph").toBe(false);
    expect(then.includes(SHIP_BREAKING_BULLET), "the base has no Breaking-change footer bullet").toBe(false);
    expect(then.includes(SHIP_FRONT_DOOR_BULLET), "the base has no Message front door bullet").toBe(false);
    const e = stripAdmittedExternal(now);
    expect(e.error).toBeNull();
    expect(e.region.length, "the External-run region is the paragraph + its blank line").toBe(2);
    expect(e.region[0]!.startsWith(SHIP_EXTERNAL_MARKER)).toBe(true);
    expect(e.region[1]).toBe("");
    const f = stripAdmittedFrontDoorBullets(stripAdmittedUnversioned(e.text).text);
    expect(f.error).toBeNull();
    expect(f.region.length, "the front-door region is exactly two bullets").toBe(2);
    expect(f.region[0]!.startsWith(SHIP_BREAKING_BULLET)).toBe(true);
    expect(f.region[1]!.startsWith(SHIP_FRONT_DOOR_BULLET)).toBe(true);
    expect(shipDrift(then, now)).toEqual([]);
  });

  test("NEGATIVE CONTROL — STE-887: the External-run and front-door regions admit nothing beyond themselves", () => {
    const then = shipKickoff(SHIP);
    // Synthesised from the live file, so the controls hold whether or not the regions have landed yet.
    const lines = withSte887Regions(readFileSync(join(REPO, SHIP), "utf-8"));
    const e = lines.findIndex((l) => l.startsWith(SHIP_EXTERNAL_MARKER));
    const b = lines.findIndex((l) => l.startsWith(SHIP_BREAKING_BULLET));
    const ten = lines.indexOf(SHIP_10_HEADING);
    expect(e, "control: the External-run paragraph is present").toBeGreaterThan(0);
    expect(b, "control: the front-door bullets are present").toBeGreaterThan(e);
    expect(ten, "control: step 10's heading is present").toBeGreaterThan(b);
    // (positive) both regions in place are admitted.
    expect(shipDrift(then, lines.join("\n"))).toEqual([]);

    // A one-word change elsewhere in the skill still reds the freeze, with both regions present.
    // The edited line is the first worded line of the pre-flight refusals, above every admitted region.
    const w = lines.findIndex((l, i) => i >= 33 && /[A-Za-z]{4,}/.test(l));
    expect(w, "control: a worded line sits above refusal #4's line 91").toBeLessThan(SHIP_PERMITTED_LINE - 1);
    const word = [...lines];
    word[w] = word[w]!.replace(/[A-Za-z]{4,}/, "Changed");
    expect(word[w], `control: line ${w + 1} changed by one word`).not.toBe(lines[w]);
    expect(shipDrift(then, word.join("\n"))).toEqual([`line ${w + 1}`]);
    // A one-word change to the Footers bullet the region hangs from is drift on its base line.
    const footers = b - 1;
    const baseFooters = then.split("\n").indexOf(lines[footers]!) + 1;
    expect(baseFooters, "control: the Footers bullet is a base line").toBeGreaterThan(0);
    const footWord = [...lines];
    footWord[footers] = footWord[footers]!.replace(/[A-Za-z]+(?=[^A-Za-z]*$)/, "Changed");
    expect(footWord[footers]).not.toBe(lines[footers]);
    expect(shipDrift(then, footWord.join("\n"))).toEqual([`line ${baseFooters}`]);
    // A one-word change to step 1's heading, right after the External-run region, is drift.
    const step1Word = [...lines];
    step1Word[e + 2] = step1Word[e + 2]!.replace("Resolve", "Changed");
    expect(step1Word[e + 2]).not.toBe(lines[e + 2]);
    expect(shipDrift(then, step1Word.join("\n"))).toHaveLength(1);

    // External run: a stray line just BEFORE the region (after the Unversioned-run blank line).
    const extBefore = [...lines.slice(0, e), "a stray line", ...lines.slice(e)];
    expect(shipDrift(then, extBefore.join("\n"))).toHaveLength(1);
    // External run: a stray line just AFTER the region (between its blank line and step 1).
    const extAfter = [...lines.slice(0, e + 2), "a stray line", ...lines.slice(e + 2)];
    expect(shipDrift(then, extAfter.join("\n"))).toHaveLength(1);
    // External run: a line glued to the paragraph (before its blank terminator).
    const extGlued = [...lines.slice(0, e + 1), "a stray line", ...lines.slice(e + 1)];
    expect(shipDrift(then, extGlued.join("\n"))).toHaveLength(1);
    // External run: a duplicate elsewhere in the file.
    const extDup = [...lines.slice(0, ten), lines[e]!, "", ...lines.slice(ten)];
    expect(shipDrift(then, extDup.join("\n"))).toEqual(["External-run paragraph occurs twice"]);
    // External run: the region moved away from directly after the Unversioned-run region.
    const extMoved = [...lines.slice(0, e), ...lines.slice(e + 2, ten), lines[e]!, "", ...lines.slice(ten)];
    expect(shipDrift(then, extMoved.join("\n"))).toHaveLength(1);

    // Front-door bullets: a stray line just BEFORE the region (after the Footers bullet).
    const fdBefore = [...lines.slice(0, b), "a stray line", ...lines.slice(b)];
    expect(shipDrift(then, fdBefore.join("\n"))).toHaveLength(1);
    // Front-door bullets: a stray line just AFTER the region (before the blank line).
    const fdAfter = [...lines.slice(0, b + 2), "a stray line", ...lines.slice(b + 2)];
    expect(shipDrift(then, fdAfter.join("\n"))).toHaveLength(1);
    // Front-door bullets: a stray line between the two bullets.
    const fdSplit = [...lines.slice(0, b + 1), "a stray line", ...lines.slice(b + 1)];
    expect(shipDrift(then, fdSplit.join("\n"))).toHaveLength(1);
    // Front-door bullets: a duplicate bullet elsewhere in the file.
    const fdDup = [...lines.slice(0, ten), lines[b]!, ...lines.slice(ten)];
    expect(shipDrift(then, fdDup.join("\n"))).toEqual(["front-door bullet occurs twice"]);
    // Front-door bullets: one bullet alone is not the admitted region.
    const fdLone = [...lines.slice(0, b + 1), ...lines.slice(b + 2)];
    expect(shipDrift(then, fdLone.join("\n"))).toHaveLength(1);
    // Front-door bullets: the pair moved away from the Footers bullet.
    const fdMoved = [...lines.slice(0, b), ...lines.slice(b + 2, ten), lines[b]!, lines[b + 1]!, ...lines.slice(ten)];
    expect(shipDrift(then, fdMoved.join("\n"))).toHaveLength(1);
  });

  /** The live skill with the STE-906 refusal #5 region present: synthesised directly before ## Flow where it has not landed yet. */
  function withSte906Region(text: string): string[] {
    const ls = text.split("\n");
    if (ls.includes(SHIP_TRACEABILITY_PARAGRAPH)) return ls;
    const flow = ls.indexOf(SHIP_FLOW_HEADING);
    return [...ls.slice(0, flow), SHIP_TRACEABILITY_PARAGRAPH, "", ...ls.slice(flow)];
  }

  test("AC-STE-906.14 — the live skill carries refusal #5, admitted whole directly before ## Flow, and the freeze still holds", () => {
    const now = readFileSync(join(REPO, SHIP), "utf-8");
    const then = shipKickoff(SHIP);
    expect(then.includes(SHIP_TRACEABILITY_MARKER), "the base has no refusal #5").toBe(false);
    const t = stripAdmittedTraceability(now);
    expect(t.error).toBeNull();
    expect(t.region, "the region is the paragraph + its blank line").toEqual([SHIP_TRACEABILITY_PARAGRAPH, ""]);
    const ls = now.split("\n");
    expect(ls[ls.indexOf(SHIP_TRACEABILITY_PARAGRAPH) + 2]).toBe(SHIP_FLOW_HEADING);
    expect(shipDrift(then, now)).toEqual([]);
  });

  test("NEGATIVE CONTROL — STE-906: the refusal #5 region admits nothing beyond itself", () => {
    const then = shipKickoff(SHIP);
    // Synthesised from the live file, so the controls hold whether or not the region has landed yet.
    const lines = withSte906Region(withSte887Regions(readFileSync(join(REPO, SHIP), "utf-8")).join("\n"));
    const p = lines.indexOf(SHIP_TRACEABILITY_PARAGRAPH);
    const four = lines.findIndex((l) => l.startsWith(SHIP_REFUSAL_4_MARKER));
    const ten = lines.indexOf(SHIP_10_HEADING);
    expect(p, "control: the paragraph is present").toBeGreaterThan(four);
    expect(four, "control: refusal #4 is present").toBeGreaterThan(0);
    // (positive) the region in place is admitted.
    expect(shipDrift(then, lines.join("\n"))).toEqual([]);
    // The paragraph twice.
    const twice = [...lines.slice(0, ten), SHIP_TRACEABILITY_PARAGRAPH, "", ...lines.slice(ten)];
    expect(shipDrift(then, twice.join("\n"))).toEqual(["Traceability paragraph occurs twice"]);
    // The paragraph moved before the #4 item.
    const without = [...lines.slice(0, p), ...lines.slice(p + 2)];
    const moved = [...without.slice(0, four), SHIP_TRACEABILITY_PARAGRAPH, "", ...without.slice(four)];
    expect(moved.indexOf(SHIP_TRACEABILITY_PARAGRAPH), "control: the paragraph now sits above #4").toBeLessThan(moved.findIndex((l) => l.startsWith(SHIP_REFUSAL_4_MARKER)));
    expect(shipDrift(then, moved.join("\n"))).toHaveLength(1);
    // A stray line glued after it.
    const glued = [...lines.slice(0, p + 1), "a stray line", ...lines.slice(p + 1)];
    expect(shipDrift(then, glued.join("\n"))).toHaveLength(1);
    // One changed byte in it.
    const changed = [...lines];
    changed[p] = SHIP_TRACEABILITY_PARAGRAPH.replace("alone.", "alone!");
    expect(changed[p], "control: exactly one byte differs").not.toBe(SHIP_TRACEABILITY_PARAGRAPH);
    expect(changed[p]!.length).toBe(SHIP_TRACEABILITY_PARAGRAPH.length);
    expect(shipDrift(then, changed.join("\n"))).toHaveLength(1);
  });

  // RULING (STE-691, M_7a948e, operator 2026-10-21 — the same ruling as STE-689
  // above, which said it would admit STE-691's refusal #4 sentence when that FR
  // lands): refusal #4 IS line 91, already a permitted line rewritten in place,
  // so the line sets stay exactly {91, 265} and NO new region is admitted. The
  // admitted hunk is ONE named sentence appended IN PLACE to line 91 — never a
  // new line after it (that would shift every later line and is drift). It is
  // identified by a fixed marker, must occur exactly once in the file, only on
  // line 91, and must carry the `--children` + numeric + Jira wording and the
  // front door's literal `children=none (no container)` (AC-STE-691.6).
  // Anything else touching refusal #4's neighbourhood still needs a fresh ruling.
  const SHIP_NUMERIC_JIRA_MARKER = "`--children` is not required for a numeric `M<N>` milestone under a Jira shared binding";
  const SHIP_NUMERIC_JIRA_SENTENCE =
    "`--children` is not required for a numeric `M<N>` milestone under a Jira shared binding — it has no Epic, so no child listing — and the front door prints `children=none (no container)` in place of the count.";

  /** `null` when the numeric-Jira sentence is the admitted in-place hunk on line 91; otherwise why not. */
  function numericJiraSentenceError(text: string): string | null {
    const lines = text.split("\n");
    const hits = lines.flatMap((l, i) => (l.includes(SHIP_NUMERIC_JIRA_MARKER) ? [i + 1] : []));
    if (hits.length === 0) return "numeric-Jira sentence absent";
    if (hits.length > 1 || text.split(SHIP_NUMERIC_JIRA_MARKER).length - 1 > 1) return "numeric-Jira sentence occurs more than once";
    if (hits[0] !== SHIP_PERMITTED_LINE) return `numeric-Jira sentence sits on line ${hits[0]}, not refusal #4's line ${SHIP_PERMITTED_LINE}`;
    const line = lines[SHIP_PERMITTED_LINE - 1]!;
    if (!/^4\. \*\*Sibling not provably idle\*\*/.test(line)) return "line 91 is not refusal #4";
    if (!line.includes(SHIP_NUMERIC_JIRA_SENTENCE)) return "numeric-Jira sentence is not the admitted text";
    return null;
  }

  test("AC-STE-691.6 — refusal #4 (line 91) carries the admitted numeric-Jira sentence once, in place, and the freeze still holds on {91, 265}", () => {
    const now = readFileSync(join(REPO, SHIP), "utf-8");
    const then = shipKickoff(SHIP);
    expect(numericJiraSentenceError(now)).toBeNull();
    expect(shipDrift(then, now)).toEqual([]);
    const line = now.split("\n")[SHIP_PERMITTED_LINE - 1]!;
    expect(line).toContain("children=none (no container)");
    expect(line).toContain("--children");
    expect(line).toContain("numeric");
    expect(then.includes(SHIP_NUMERIC_JIRA_MARKER), "the base has no numeric-Jira sentence").toBe(false);
  });

  test("NEGATIVE CONTROL — STE-691: the numeric-Jira sentence admits nothing beyond itself appended in place to line 91", () => {
    const now = readFileSync(join(REPO, SHIP), "utf-8");
    const then = shipKickoff(SHIP);
    const lines = now.split("\n");
    const i91 = SHIP_PERMITTED_LINE - 1;
    expect(lines[i91], "control: line 91 is refusal #4").toMatch(/^4\. \*\*Sibling not provably idle\*\*/);
    // Synthesised from the live file, so the controls hold whether or not the sentence has landed yet.
    const base91 = lines[i91]!.includes(SHIP_NUMERIC_JIRA_MARKER) ? lines[i91]! : `${lines[i91]} ${SHIP_NUMERIC_JIRA_SENTENCE}`;
    const withSentence = [...lines];
    withSentence[i91] = base91;
    // (positive) the in-place append is admitted.
    expect(numericJiraSentenceError(withSentence.join("\n"))).toBeNull();
    expect(shipDrift(then, withSentence.join("\n"))).toEqual([]);
    // (a) A stray line directly AFTER refusal #4 fails the freeze.
    const strayAfter = [...withSentence.slice(0, i91 + 1), "a stray line", ...withSentence.slice(i91 + 1)];
    expect(shipDrift(then, strayAfter.join("\n"))).toHaveLength(1);
    // (a) A stray line directly BEFORE refusal #4 fails the freeze.
    const strayBefore = [...withSentence.slice(0, i91), "a stray line", ...withSentence.slice(i91)];
    expect(shipDrift(then, strayBefore.join("\n"))).toHaveLength(1);
    // (a) An edit to the line after refusal #4 is drift.
    const nextEdit = [...withSentence];
    nextEdit[i91 + 1] = `${nextEdit[i91 + 1]} (edited)`;
    expect(shipDrift(then, nextEdit.join("\n"))).toEqual([`line ${SHIP_PERMITTED_LINE + 1}`]);
    // (b) The sentence as its own NEW line after refusal #4 is not the admitted hunk.
    const ownLine = [...lines.slice(0, i91 + 1), SHIP_NUMERIC_JIRA_SENTENCE, ...lines.slice(i91 + 1)];
    expect(numericJiraSentenceError(ownLine.join("\n"))).not.toBeNull();
    expect(shipDrift(then, ownLine.join("\n"))).toHaveLength(1);
    // (c) The sentence twice — on line 91 and again elsewhere, or twice on line 91 — is refused.
    const twiceOnLine = [...withSentence];
    twiceOnLine[i91] = `${base91} ${SHIP_NUMERIC_JIRA_SENTENCE}`;
    expect(numericJiraSentenceError(twiceOnLine.join("\n"))).toBe("numeric-Jira sentence occurs more than once");
    const ten = withSentence.indexOf(SHIP_10_HEADING);
    const twiceElsewhere = [...withSentence];
    twiceElsewhere[ten + 2] = `${twiceElsewhere[ten + 2]} ${SHIP_NUMERIC_JIRA_SENTENCE}`;
    expect(numericJiraSentenceError(twiceElsewhere.join("\n"))).toBe("numeric-Jira sentence occurs more than once");
    // (d) The marker without the rest of the admitted text is not the admitted sentence.
    const truncated = [...lines];
    truncated[i91] = `${lines[i91]!.includes(SHIP_NUMERIC_JIRA_MARKER) ? lines[i91]!.replace(SHIP_NUMERIC_JIRA_SENTENCE, "") : lines[i91]} ${SHIP_NUMERIC_JIRA_MARKER}.`;
    expect(numericJiraSentenceError(truncated.join("\n"))).toBe("numeric-Jira sentence is not the admitted text");
  });

  test("NEGATIVE CONTROL — a ship-milestone sibling with one changed line fails the byte-identity guard", () => {
    const then = shipKickoff(SHIP);
    const lines = then.split("\n");
    expect(lines.length, "control: the kickoff file has a line 40").toBeGreaterThan(40);
    const sibling = [...lines];
    sibling[39] = `${sibling[39]} (edited)`;
    expect(byteDrift(then, sibling.join("\n"))).toEqual(["line 40"]);
    expect(byteDrift(then, `${then}\n`), "a trailing byte is a difference too").not.toEqual([]);
  });

  // STE-661: title + pin follow the 2026-10-05 ruling admitting line 154 (probe #67).
  // Amended by AC-STE-735.3 (operator ruling 2026-11-10): title + pin admit line 149 (probe #62).
  test("AC-STE-648.8 + AC-STE-661.8 + STE-697 + AC-STE-735.3: skills/gate-check/SKILL.md differs from the kickoff only on lines 120, 124, 128, 149 and 154, probe #41's, #45's, #49's, #62's and #67's entries, rewritten in place", () => {
    const now = undoGateCheckM_d1e7b1(readFileSync(join(REPO, GATE_CHECK), "utf-8")); // Amended by AC-STE-825.3 (M_d1e7b1): graded with probe #14's admitted edit undone (tests/_m_d1e7b1_ste825_gate_check.ts) // Amended by AC-STE-756.6 (M_d1e7b1): every M_d1e7b1 admission undone, the probe-runner block included
    const then = kickoff(GATE_CHECK);
    expect(PERMITTED_LINES).toEqual([120, 124, 128, 149, 154]);
    // AC-STE-735.3: line 149 is probe #62's entry at BOTH the kickoff and now, and now states the scaffold scope.
    expect(now.split("\n")[149 - 1]).toMatch(/^62\. \*\*`spawn_pattern_allowlist`\*\*/);
    expect(then.split("\n")[149 - 1]).toMatch(/^62\. \*\*`spawn_pattern_allowlist`\*\*/);
    expect(now.split("\n")[149 - 1]).toContain("Scoped to the scaffold:");
    // STE-697: line 124 is probe #45's entry at BOTH the kickoff and now, and now names all three markers.
    expect(now.split("\n")[124 - 1]).toMatch(/^45\. \*\*`socratic_first_turn_post_hoc_drift`\*\*/);
    expect(then.split("\n")[124 - 1]).toMatch(/^45\. \*\*`socratic_first_turn_post_hoc_drift`\*\*/);
    expect(now.split("\n")[124 - 1]).toContain("`spec_write_commit_operator_approved`");
    // STE-661: line 154 is probe #67's entry at BOTH the kickoff and now — rewritten in place, not moved.
    expect(now.split("\n")[154 - 1]).toMatch(/^67\. \*\*`fr_summary_altitude`\*\*/);
    expect(then.split("\n")[154 - 1]).toMatch(/^67\. \*\*`fr_summary_altitude`\*\*/);
    expect(driftBeyond(then, now, PERMITTED_LINES)).toEqual([]);
    expect(now.split("\n")[128 - 1]).toMatch(/^49\. \*\*`tracker_local_reconciliation_drift`\*\*/);
    expect(then.split("\n")[128 - 1]).toMatch(/^49\. \*\*`tracker_local_reconciliation_drift`\*\*/);
    expect(now.split("\n")[120 - 1]).toMatch(/^41\. \*\*`spec_research_result_shape`\*\*/);
    expect(then.split("\n")[120 - 1]).toMatch(/^41\. \*\*`spec_research_result_shape`\*\*/);
  });

  test("AC-STE-648.8: line 120 carries the corrected sentence, path-free, and keeps its trailer", () => {
    const line = undoGateCheckM_d1e7b1(readFileSync(join(REPO, GATE_CHECK), "utf-8")).split("\n")[120 - 1]!; // Amended by AC-STE-825.3 (M_d1e7b1): graded with probe #14's admitted edit undone (tests/_m_d1e7b1_ste825_gate_check.ts) // Amended by AC-STE-756.6 (M_d1e7b1): every M_d1e7b1 admission undone, the probe-runner block included
    expect(line).toContain(
      "Sibling module: `commit_producing_skill_branch_gate` (M61) — no numbered entry registers it, so /gate-check does not run it.",
    );
    expect(line, "the false colocated-probe claim is gone").not.toContain("colocated with the `commit_producing_skill_branch_gate` probe");
    expect(line, "no module path lands on line 120 (it would raise orderedUnreachable)").not.toContain("commit_producing_skill_branch_gate.ts");
    expect(line.endsWith("(STE-230 AC-STE-230.12)"), "the trailer is kept").toBe(true);
  });

  test("AC-STE-648.8 NEGATIVE CONTROL — a changed line 121 (next to the permitted 120) fails the guard", () => {
    const now = undoGateCheckM_d1e7b1(readFileSync(join(REPO, GATE_CHECK), "utf-8")); // Amended by AC-STE-825.3 (M_d1e7b1): graded with probe #14's admitted edit undone (tests/_m_d1e7b1_ste825_gate_check.ts) // Amended by AC-STE-756.6 (M_d1e7b1): every M_d1e7b1 admission undone, the probe-runner block included
    const then = kickoff(GATE_CHECK);
    const lines = now.split("\n");
    const neighbour = [...lines];
    neighbour[120] = `${neighbour[120]} (edited)`;
    expect(driftBeyond(then, neighbour.join("\n"), PERMITTED_LINES)).toEqual(["line 121"]);
    // STE-661: the newly admitted 154 does not widen to its neighbour — a changed 155 still fails.
    const next = [...lines];
    next[154] = `${next[154]} (edited)`;
    expect(driftBeyond(then, next.join("\n"), PERMITTED_LINES)).toEqual(["line 155"]);
    // STE-697: the newly admitted 124 does not widen to its neighbour — a changed 125 still fails.
    const after124 = [...lines];
    after124[124] = `${after124[124]} (edited)`;
    expect(driftBeyond(then, after124.join("\n"), PERMITTED_LINES)).toEqual(["line 125"]);
    // Amended by AC-STE-735.3: the newly admitted 149 does not widen to its neighbours — a changed 148 or 150 still fails.
    const before149 = [...lines];
    before149[147] = `${before149[147]} (edited)`;
    expect(driftBeyond(then, before149.join("\n"), PERMITTED_LINES)).toEqual(["line 148"]);
    const after149 = [...lines];
    after149[149] = `${after149[149]} (edited)`;
    expect(driftBeyond(then, after149.join("\n"), PERMITTED_LINES)).toEqual(["line 150"]);
  });

  test("negative controls: a second changed line, or an added line, fails the guard", () => {
    const now = undoGateCheckM_d1e7b1(readFileSync(join(REPO, GATE_CHECK), "utf-8")); // Amended by AC-STE-825.3 (M_d1e7b1): graded with probe #14's admitted edit undone (tests/_m_d1e7b1_ste825_gate_check.ts) // Amended by AC-STE-756.6 (M_d1e7b1): every M_d1e7b1 admission undone, the probe-runner block included
    const then = kickoff(GATE_CHECK);
    const lines = now.split("\n");
    const second = [...lines];
    second[199] = `${second[199]} (edited)`;
    expect(driftBeyond(then, second.join("\n"), PERMITTED_LINES)).toEqual(["line 200"]);
    const added = [...lines.slice(0, 50), "an added line", ...lines.slice(50)];
    expect(driftBeyond(then, added.join("\n"), PERMITTED_LINES)).toHaveLength(1);
  });
});

// ===========================================================================
// AC-STE-618.9 — the milestone acceptance row, and the real plan today
// ===========================================================================

describe("AC-STE-618.9 — the real plan", () => {
  test("the milestone-level acceptance table carries the front-door command with expected exit 0", async () => {
    // The command spells the live path; the gate resolves it at either path, so it stays right once archived.
    const { text } = await realPlanText();
    const row = text.split("\n").find((l) => l.startsWith("|") && l.includes("live_proof_gate.ts"));
    expect(row, "a milestone-level acceptance row runs the gate").not.toBeUndefined();
    const cells = row!.slice(1, -1).split("|").map((c) => c.trim());
    expect(cells[1]).toContain(`live_proof_gate.ts . ${REAL_PLAN}`);
    expect(cells[2]).toMatch(/^exit 0\b/);
  });

  // Pinned "exits 1 naming pending" until the evidence commit filled the table.
  // Now it pins the plan's own milestone-acceptance row: exit 0, both trackers
  // pass, and a mode line (pre-release until /ship-milestone stamps shipped_in).
  test("AFTER THE LIVE PROOF the front door over the real plan exits 0 with jira pass and linear pass", () => {
    const out = frontDoor(REPO, REAL_PLAN);
    expect(out.code, `${out.stdout}\n${out.stderr}`).toBe(0);
    const lines = out.stdout.split("\n");
    expect(lines[0]).toMatch(/^mode=(pre-release|post-release)$/);
    expect(lines.find((l) => /^jira\b/.test(l))).toBe("jira pass");
    expect(lines.find((l) => /^linear\b/.test(l))).toBe("linear pass");
  }, T);
});

// ===========================================================================
// Audit fixes (STE-618 § Falsifiability, "audit" rows) — each refusal with its
// permit twin, differing in one variable
// ===========================================================================

describe("AUDIT 1 — tracker identity: a row is graded only against its own tracker's bundle", () => {
  test("a linear row pointed at the Jira bundle (same nonce, the Jira bundle's hash) → tracker-mismatch naming both", async () => {
    const root = base().root;
    const own = await setup(root);
    const s = await setup(root, { linear: { row: { bundle: own.dirs.jira, hash: own.rows.jira!.hash } } });
    const r = await grade(await shippedGate(), root, s.planPath);
    expect(r.trackers.linear.reason).toBe("tracker-mismatch");
    const named = JSON.stringify(r.trackers.linear);
    expect(named).toMatch(/\bjira\b/);
    expect(named).toMatch(/\blinear\b/);
    expect(r.trackers.jira.outcome).toBe("pass");
  }, T);

  test("a jira row pointed at the Linear bundle → tracker-mismatch (not a Jira-only reason)", async () => {
    const root = base().root;
    const own = await setup(root);
    const s = await setup(root, { jira: { row: { bundle: own.dirs.linear, hash: own.rows.linear!.hash } } });
    const r = await grade(await shippedGate(), root, s.planPath);
    expect(r.trackers.jira.reason).toBe("tracker-mismatch");
  }, T);

  test("a Jira bundle whose recorded verdict names tracker linear → tracker-mismatch", async () => {
    const s = await setup(base().root, { jira: { verdict: (v) => void (v.tracker = "linear") } });
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.trackers.jira.reason).toBe("tracker-mismatch");
    expect(r.trackers.linear.outcome).toBe("pass");
  }, T);

  test("PERMIT TWIN — each row pointing at its own tracker's bundle passes both", async () => {
    const s = await setup(base().root);
    const r = await grade(await shippedGate(), base().root, s.planPath);
    for (const t of TRACKERS) {
      const b = JSON.parse(readFileSync(join(base().root, s.dirs[t], "bundle.json"), "utf-8"));
      expect(b.run.tracker, `control: the ${t} bundle records its tracker`).toBe(t);
      expect(r.trackers[t].outcome).toBe("pass");
    }
  }, T);
});

describe("AUDIT 2 — the recorded outcome is compared with the re-grade, in both directions", () => {
  test("recorded fail, re-grade pass → recorded-verdict-disagrees", async () => {
    const s = await setup(base().root, { linear: { verdict: (v) => void (v.outcome = "fail") } });
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.trackers.linear.reason).toBe("recorded-verdict-disagrees");
    expect(JSON.stringify(r.trackers.linear)).toMatch(/fail.*pass|pass.*fail/);
    expect(r.trackers.jira.outcome).toBe("pass");
  }, T);

  test("recorded abort, re-grade pass → recorded-verdict-disagrees", async () => {
    const s = await setup(base().root, { jira: { verdict: (v) => void (v.outcome = "abort") } });
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.trackers.jira.reason).toBe("recorded-verdict-disagrees");
  }, T);

  test("recorded fail, re-grade fail → regrade-not-pass (they agree, and neither is pass)", async () => {
    const s = await setup(base().root, { jira: { before: (b) => void breakScenario(b as never, "S3") } });
    const recorded = JSON.parse(readFileSync(join(base().root, s.dirs.jira, VERDICT_FILE), "utf-8"));
    expect(recorded.outcome, "control: the recorded verdict is fail").toBe("fail");
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.trackers.jira.reason).toBe("regrade-not-pass");
  }, T);

  test("PERMIT TWIN — recorded pass, re-grade pass → pass", async () => {
    const s = await setup(base().root, { linear: { verdict: (v) => void (v.outcome = "pass") } });
    expect((await grade(await shippedGate(), base().root, s.planPath)).trackers.linear.outcome).toBe("pass");
  }, T);
});

describe("AUDIT 3 — the stamp must be newer than the version every bundle recorded", () => {
  test("hand-stamping the run's own pre-bump version (CHANGELOG heading present) → stamp-without-release", async () => {
    const s = await setup(base().root, { shippedIn: `v${RUN_VERSION}` });
    const b = JSON.parse(readFileSync(join(base().root, s.dirs.jira, "bundle.json"), "utf-8"));
    expect(b.run.pluginVersion, "control: the bundle recorded the stamped version").toBe(RUN_VERSION);
    expect(readFileSync(join(base().root, "CHANGELOG.md"), "utf-8"), "control: the CHANGELOG carries its heading").toContain(`## [${RUN_VERSION}]`);
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.mode).toBe("stamp-without-release");
    expect(r.verdict).toBe("fail");
    expect(codes(r)).toContain("stamp-without-release");
    expect(JSON.stringify(r)).toContain(RUN_VERSION);
  }, T);

  test("a stamp OLDER than the version one bundle recorded → stamp-without-release", async () => {
    const s = await setup(base().root, { shippedIn: `v${NEXT_RELEASE}`, linear: { before: (b) => void (b.run.pluginVersion = RELEASED) } });
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.mode).toBe("stamp-without-release");
    expect(codes(r)).toContain("stamp-without-release");
  }, T);

  test("PERMIT TWIN — a stamp one release newer than the recorded version, with its CHANGELOG heading, enters post-release", async () => {
    const s = await setup(base().root, { shippedIn: `v${NEXT_RELEASE}` });
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.mode).toBe("post-release");
    expect(r.verdict).toBe("pass");
  }, T);
});

describe("AUDIT 4 — bundle-empty counts bundle.json's sessions too", () => {
  test("bundle.json holding zero sessions under a full verdict.json → bundle-empty", async () => {
    const s = await setup(base().root, { jira: { after: (b) => void (b.sessions = []) } });
    const v = JSON.parse(readFileSync(join(base().root, s.dirs.jira, VERDICT_FILE), "utf-8"));
    expect(Object.keys(v.scenarios).length, "control: verdict.json is full").toBeGreaterThan(0);
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.trackers.jira.reason).toBe("bundle-empty");
  }, T);

  test("bundle.json with no sessions field under a full verdict.json → bundle-empty", async () => {
    const s = await setup(base().root, { linear: { after: (b) => void delete (b as Partial<LiveBundle>).sessions } });
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.trackers.linear.reason).toBe("bundle-empty");
  }, T);

  test("PERMIT TWIN — the same bundle with its sessions intact passes", async () => {
    const s = await setup(base().root, { jira: { after: () => {} } });
    expect((await grade(await shippedGate(), base().root, s.planPath)).trackers.jira.outcome).toBe("pass");
  }, T);
});

describe("AUDIT 5 — the closing guard fails closed when it cannot read the rows", () => {
  async function guard(o: { plan: "neither" | "both" | "no-section" | "no-table" | "no-linear-row" | "pending"; fr?: "active" | "neither"; suite: boolean }) {
    const root = base().root;
    const fr = uniq("STE-9");
    if ((o.fr ?? "active") === "active") writeFileSync(join(root, "specs", "frs", `${fr}.md`), `---\ntitle: synthetic\nstatus: active\n---\n\n# synthetic\n`);
    const pending = { row: "pending" as const };
    let planPath: string;
    if (o.plan === "no-table") {
      const m = uniq("M_g");
      writeFileSync(join(root, "specs", "plan", `${m}.md`), `---\nmilestone: ${m}\nshipped_in: null\n---\n\n# Plan\n\n### Live proof\n\nNo table yet.\n\n### Out of scope\n\nNothing.\n`);
      planPath = `specs/plan/${m}.md`;
    } else {
      const s = await setup(root, {
        jira: pending,
        linear: o.plan === "no-linear-row" ? { row: "absent" } : pending,
        where: o.plan === "neither" ? "neither" : o.plan === "both" ? "both" : "active",
        section: o.plan !== "no-section",
      });
      planPath = s.planPath;
    }
    const suite = `${PLUGIN_REL}/tests/${uniq("real-plan-")}.test.ts`;
    if (o.suite) {
      mkdirSync(dirname(join(root, suite)), { recursive: true });
      writeFileSync(join(root, suite), "// the real-plan suite\n");
    }
    return await (await shippedGate()).realPlanSuiteGuard({ repoRoot: root, fr, planPath, suitePath: suite });
  }

  const unreadable = [
    ["the plan found at neither path", { plan: "neither" }],
    ["the plan found at both paths", { plan: "both" }],
    ["a plan with no Live proof section", { plan: "no-section" }],
    ["a Live proof section holding no table", { plan: "no-table" }],
    ["a table with no linear row", { plan: "no-linear-row" }],
    ["an FR found at neither specs/frs/ nor specs/frs/archive/", { plan: "pending", fr: "neither" }],
  ] as const;
  for (const [what, o] of unreadable) {
    test(`${what}, no real-plan suite → real-plan-suite-missing; with the suite → quiet`, async () => {
      const miss = await guard({ ...o, suite: false });
      expect(miss.ok, miss.detail).toBe(false);
      expect(miss.reason).toBe("real-plan-suite-missing");
      const ok = await guard({ ...o, suite: true });
      expect(ok.ok, ok.detail).toBe(true);
    }, T);
  }

  test("PERMIT TWIN — the FR plainly active and a readable plan with every row pending stays quiet without the suite", async () => {
    const r = await guard({ plan: "pending", suite: false });
    expect(r.ok, r.detail).toBe(true);
    expect(r.reason).toBeNull();
  }, T);
});

describe("AUDIT 6 — the bundle is exactly bundle.json and verdict.json", () => {
  function pair(): string {
    const d = join(SCRATCH, uniq("hash-pair-"));
    mkdirSync(d);
    writeFileSync(join(d, "bundle.json"), "{\"x\":1}\n");
    writeFileSync(join(d, VERDICT_FILE), "{\"y\":2}\n");
    return d;
  }

  test("a stray .DS_Store (and any other file or subdirectory) leaves the hash unchanged", async () => {
    const d = pair();
    const h = await bundleHashOf(d);
    writeFileSync(join(d, ".DS_Store"), "\u0000\u0001finder\n");
    mkdirSync(join(d, "sub"));
    writeFileSync(join(d, "sub", "notes.txt"), "stray\n");
    expect(await bundleHashOf(d)).toBe(h);
  });

  test("editing bundle.json moves the hash; editing verdict.json moves it too", async () => {
    const d = pair();
    const h = await bundleHashOf(d);
    writeFileSync(join(d, "bundle.json"), "{\"x\":2}\n");
    const h2 = await bundleHashOf(d);
    expect(h2).not.toBe(h);
    writeFileSync(join(d, VERDICT_FILE), "{\"y\":3}\n");
    expect(await bundleHashOf(d)).not.toBe(h2);
  });

  test("a missing verdict.json hashes as absent: different from any present one, and not a crash", async () => {
    const d = pair();
    const h = await bundleHashOf(d);
    spawnSync("rm", [join(d, VERDICT_FILE)]);
    const absent = await bundleHashOf(d);
    expect(absent).toMatch(/^[0-9a-f]{64}$/);
    expect(absent).not.toBe(h);
    writeFileSync(join(d, VERDICT_FILE), "");
    expect(await bundleHashOf(d), "an empty verdict.json is not the same as an absent one").not.toBe(absent);
  });

  test("the gate: a .DS_Store dropped into a bundle after hashing still passes", async () => {
    const s = await setup(base().root, { jira: { afterHash: (abs) => writeFileSync(join(abs, ".DS_Store"), "finder\n") } });
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.trackers.jira.outcome, JSON.stringify(r.trackers.jira)).toBe("pass");
  }, T);
});

describe("AUDIT 7 — the Spaces cell is validated on both trackers", () => {
  test("a Linear issue key whose team prefix is not in the row's Spaces → not-live; the row naming STE is the twin", async () => {
    const s = await setup(base().root, { linear: { row: { spaces: "OPS" } } });
    const r = await grade(await shippedGate(), base().root, s.planPath);
    expect(r.trackers.linear.reason).toBe("not-live");
    expect(JSON.stringify(r.trackers.linear)).toMatch(/\bSTE-9\d\d\b/);
    const twin = await setup(base().root, { linear: { row: { spaces: "STE" } } });
    expect((await grade(await shippedGate(), base().root, twin.planPath)).trackers.linear.outcome).toBe("pass");
  }, T);

  for (const t of TRACKERS) {
    test(`an empty Spaces cell on ${t} → row-malformed`, async () => {
      const s = await setup(base().root, { [t]: { row: { spaces: "" } } });
      const r = await grade(await shippedGate(), base().root, s.planPath);
      expect(r.trackers[t].reason).toBe("row-malformed");
    }, T);

    test(`a Spaces cell reading pending on ${t} (every other cell filled) → pending`, async () => {
      const s = await setup(base().root, { [t]: { row: { spaces: "pending" } } });
      const r = await grade(await shippedGate(), base().root, s.planPath);
      expect(r.trackers[t].reason).toBe("pending");
    }, T);
  }
});

describe("AUDIT 8 — the grade and the gate agree on Linear items that carry no issue key", () => {
  // One definition (the grader's keysOutsideSpaces) decides which items are
  // space-keyed for both: projects and milestones read by name never are; an
  // issue with no readable key always is, and is outside every space. So a
  // bundle the grade passes cannot then fail the gate's not-live key check —
  // a disagreement found only after the live run, whose fix would stale the proof.
  const unkeyedIssue = (b: LiveBundle) => {
    const s = b.sessions.find((x) => x.marker === "S4")!;
    s.calls[0]!.result.items = [{ key: "", summary: "", labels: [], status: "", parent: null, milestone: null, issueType: null, kind: "issue", container: "" }];
  };
  const cases: Array<{ what: string; before?: (b: LiveBundle) => void; pass: boolean }> = [
    { what: "the passing bundle, holding project and milestone items read by name", pass: true },
    { what: "the same bundle plus one issue item with no readable key", before: unkeyedIssue, pass: false },
  ];
  for (const c of cases) {
    test(`linear: ${c.what} — grade ${c.pass ? "pass" : "refuses"}, and the gate agrees`, async () => {
      const b = buildPassingBundle("linear") as unknown as LiveBundle;
      const items = b.sessions.flatMap((s) => s.calls).flatMap((x) => x.result.items ?? []);
      expect(items.some((i) => i.kind === "project") && items.some((i) => i.kind === "milestone"), "control: project and milestone items are present").toBe(true);
      c.before?.(b);
      const graded = gradeBundle(b, { behaviourDigestNow: b.run.behaviourDigest.digest }).outcome;
      const s = await setup(base().root, c.before ? { linear: { before: c.before } } : {});
      const gate = (await grade(await shippedGate(), base().root, s.planPath)).trackers.linear;
      expect({ grade: graded === "pass", gate: gate.outcome === "pass" }).toEqual({ grade: c.pass, gate: c.pass });
    }, T);
  }
});

// ===========================================================================
// AC-STE-618.10 — every property fails on the sibling that lacks it
// ===========================================================================

interface SiblingCase {
  property: (typeof PROPERTIES)[number];
  what: string;
  /** Builds the input; returns the repo root, plan path and a cleanup. */
  input: () => Promise<{ root: string; planPath: string; done: () => void }>;
  /** The shipped gate on this input. */
  shipped: (r: AnyResult) => void;
  /** The sibling on the same input: the opposite verdict. */
  sibling: (r: AnyResult) => void;
}

const inBase = async (o: SetupOptions) => {
  const s = await setup(base().root, o);
  return { root: base().root, planPath: s.planPath, done: () => {} };
};

const SIBLING_CASES: SiblingCase[] = [
  {
    property: "regrade",
    what: "trusts the recorded outcome",
    input: () => inBase({ jira: { after: (b) => void breakScenario(b as never, "S3") } }),
    shipped: (r) => expect(r.trackers.jira.reason).toBe("recorded-verdict-disagrees"),
    sibling: (r) => expect(r.trackers.jira.outcome).toBe("pass"),
  },
  {
    property: "freshness",
    what: "skips freshness",
    input: () => {
      const files = { ...base().digest.files, "adapters/_shared/src/dpt_paths.ts": "0".repeat(64) };
      const rec = { digest: digestOver(files), files };
      return inBase({ jira: { recordedDigest: rec }, linear: { recordedDigest: rec } });
    },
    shipped: (r) => expect(r.trackers.jira.reason).toBe("stale-proof"),
    sibling: (r) => expect(r.verdict).toBe("pass"),
  },
  {
    property: "tracked-only",
    what: "hashes ignored files",
    input: async () => {
      const root = copyOfBase();
      const s = await setup(root);
      writeFileSync(join(root, PLUGIN_REL, "adapters", "zz.local-ignored"), "ignored\n");
      writeFileSync(join(root, PLUGIN_REL, "adapters", "_shared", "src", "zz-untracked.ts"), "export const y = 2;\n");
      return { root, planPath: s.planPath, done: () => removeTree(root) };
    },
    shipped: (r) => expect(r.verdict).toBe("pass"),
    sibling: (r) => expect(r.verdict).toBe("fail"),
  },
  {
    property: "bundle-hash",
    what: "skips the bundle hash",
    input: () =>
      inBase({
        linear: {
          afterHash: (abs) => {
            const p = join(abs, "bundle.json");
            const t = readFileSync(p, "utf-8");
            writeFileSync(p, `${t.slice(0, -1)} `);
          },
        },
      }),
    shipped: (r) => expect(r.trackers.linear.reason).toBe("bundle-altered"),
    sibling: (r) => expect(r.trackers.linear.outcome).toBe("pass"),
  },
  {
    property: "registry-set",
    what: "grades on the recorded id set in pre-release mode",
    input: () => inBase({ jira: { verdict: (v) => void delete v.scenarios.S16 } }),
    shipped: (r) => expect(r.trackers.jira.reason).toBe("registry-changed"),
    sibling: (r) => expect(r.trackers.jira.outcome).toBe("pass"),
  },
  {
    property: "row-required",
    what: "reads a pending row as a pass",
    input: () => inBase({ jira: { row: "pending" } }),
    shipped: (r) => expect(r.trackers.jira.reason).toBe("pending"),
    sibling: (r) => expect(r.trackers.jira.outcome).toBe("pass"),
  },
  {
    property: "row-required",
    what: "reads a missing tracker as a pass",
    input: () => inBase({ linear: { row: "absent" } }),
    shipped: (r) => expect(r.trackers.linear.reason).toBe("missing-tracker:linear"),
    sibling: (r) => expect(r.trackers.linear.outcome).toBe("pass"),
  },
  {
    property: "stamp-release",
    what: "accepts an unmatched stamp",
    input: () => inBase({ shippedIn: `v${UNRELEASED}` }),
    shipped: (r) => expect(codes(r)).toContain("stamp-without-release"),
    sibling: (r) => {
      expect(r.mode).toBe("post-release");
      expect(r.verdict).toBe("pass");
    },
  },
  {
    property: "live-only",
    what: "accepts a synthetic bundle",
    input: () => inBase({ linear: { synthetic: true } }),
    shipped: (r) => expect(r.trackers.linear.reason).toBe("not-live"),
    sibling: (r) => expect(r.trackers.linear.outcome).toBe("pass"),
  },
  {
    property: "jira-repoint",
    what: "accepts a Jira bundle whose repoint scenario was skipped",
    input: () => inBase({ jira: { build: { jiraRepointFrom: null } } }),
    shipped: (r) => expect(r.trackers.jira.reason).toBe("jira-repoint-not-proven"),
    sibling: (r) => expect(r.trackers.jira.outcome).toBe("pass"),
  },
  // --- the sibling cases first measured only in a scratch copy (STE-618 § Falsifiability) ---
  {
    property: "bundle-hash",
    what: "skips the bundle hash, and with it the nonce check under the same switch,",
    input: () => inBase({ linear: { row: { nonce: "zz9zz9" } } }),
    shipped: (r) => expect(r.trackers.linear.reason).toBe("nonce-mismatch"),
    sibling: (r) => expect(r.trackers.linear.outcome).toBe("pass"),
  },
  {
    property: "live-only",
    what: "accepts a Jira item key outside the row's spaces",
    input: () => inBase({ jira: { row: { spaces: "DST" } } }),
    shipped: (r) => expect(r.trackers.jira.reason).toBe("not-live"),
    sibling: (r) => expect(r.trackers.jira.outcome).toBe("pass"),
  },
  {
    property: "jira-repoint",
    what: "accepts a Jira bundle carrying no S8 record (post-release)",
    input: () =>
      inBase({
        shippedIn: `v${RELEASED}`,
        jira: {
          build: { jiraRepointFrom: null },
          before: (b) => {
            b.run.skips = [];
          },
          verdict: (v) => {
            delete v.scenarios.S8;
            v.outcome = "pass";
          },
        },
      }),
    shipped: (r) => {
      expect(r.mode).toBe("post-release");
      expect(r.trackers.jira.reason).toBe("jira-repoint-not-proven");
    },
    sibling: (r) => expect(r.trackers.jira.outcome).toBe("pass"),
  },
  {
    property: "freshness",
    what: "skips freshness, so a root with no .git (digest-unavailable) is not refused,",
    input: async () => {
      const root = copyOfBase();
      const s = await setup(root);
      removeTree(join(root, ".git"));
      expect(existsSync(join(root, ".git")), "control: the .git is gone").toBe(false);
      return { root, planPath: s.planPath, done: () => removeTree(root) };
    },
    shipped: (r) => {
      expect(r.verdict).toBe("fail");
      expect(codes(r)).toContain("digest-unavailable");
    },
    sibling: (r) => expect(r.verdict).toBe("pass"),
  },
  {
    property: "freshness",
    what: "skips freshness, so an edited tool inventory (stale-proof) is not refused,",
    input: async () => {
      const root = copyOfBase();
      const s = await setup(root);
      const p = join(root, PLUGIN_REL, "adapters/_shared/data/tracker-tool-inventory.json");
      writeFileSync(p, `${readFileSync(p, "utf-8")}\n`);
      return { root, planPath: s.planPath, done: () => removeTree(root) };
    },
    shipped: (r) => {
      expect(r.trackers.jira.reason).toBe("stale-proof");
      expect(mentions(JSON.stringify(r.trackers.jira), "adapters/_shared/data/tracker-tool-inventory.json")).toBe(true);
    },
    sibling: (r) => expect(r.verdict).toBe("pass"),
  },
  {
    property: "freshness",
    what: "skips freshness, so one edited tracked adapters/ file (stale-proof) is not refused,",
    input: async () => {
      const root = copyOfBase();
      const s = await setup(root);
      const p = join(root, PLUGIN_REL, "adapters/_shared/src/dpt_paths.ts");
      writeFileSync(p, `${readFileSync(p, "utf-8")}\n// edited after the run\n`);
      return { root, planPath: s.planPath, done: () => removeTree(root) };
    },
    shipped: (r) => {
      for (const t of TRACKERS) {
        expect(r.trackers[t].reason).toBe("stale-proof");
        expect(mentions(JSON.stringify(r.trackers[t]), "adapters/_shared/src/dpt_paths.ts")).toBe(true);
      }
    },
    sibling: (r) => expect(r.verdict).toBe("pass"),
  },  // --- the audit's sibling cases (STE-618 § Falsifiability, audit rows) ---
  {
    property: "live-only",
    what: "accepts a Linear issue key outside the row's spaces",
    input: () => inBase({ linear: { row: { spaces: "OPS" } } }),
    shipped: (r) => expect(r.trackers.linear.reason).toBe("not-live"),
    sibling: (r) => expect(r.trackers.linear.outcome).toBe("pass"),
  },
  {
    property: "stamp-release",
    what: "accepts a stamp no newer than the version the run recorded",
    input: () => inBase({ shippedIn: `v${RUN_VERSION}` }),
    shipped: (r) => expect(codes(r)).toContain("stamp-without-release"),
    sibling: (r) => {
      expect(r.mode).toBe("post-release");
      expect(r.verdict).toBe("pass");
    },
  },
];

describe("AC-STE-618.10 — sibling gates", () => {
  test("every listed property has a case", () => {
    expect([...new Set(SIBLING_CASES.map((c) => c.property))].sort()).toEqual([...PROPERTIES].sort());
  });

  for (const c of SIBLING_CASES) {
    test(`${c.property}: a gate that ${c.what} gives the opposite verdict to the shipped gate`, async () => {
      const x = await c.input();
      try {
        const shipped = await grade(await shippedGate(), x.root, x.planPath);
        c.shipped(shipped);
        // control: the unmutated copy, loaded the same way, agrees with the shipped gate
        const control = await grade(await siblingGate(null), x.root, x.planPath);
        c.shipped(control);
        // the sibling LOADS and GRADES (a module-absent failure is not evidence) ...
        const sib = await grade(await siblingGate(c.property), x.root, x.planPath);
        expect(["pass", "fail"]).toContain(sib.verdict);
        // ... and lacks exactly the property this clause asserts
        c.sibling(sib);
      } finally {
        x.done();
      }
    }, T);
  }
});
