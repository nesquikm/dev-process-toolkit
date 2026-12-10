// STE-706 — one settings file (`specs/settings.yaml`) and one loader.
//
// `loadProjectSettings(projectRoot)` returns `{ source, settings }` where
// `source` says which home the values came from: the settings file, the
// legacy CLAUDE.md homes, or neither.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { checkVersionFloor, runningDptVersion, STRICT_SEMVER_RE } from "./dpt_version";
import {
  CLOSED_KEYS as VERIFICATION_KEYS,
  EFFORT_LEVELS,
  hasLegacyHome,
  legacyHomesBesideSettings,
  MERGE_POLICIES,
  MOVED_HEADINGS,
  parseTaskTrackingSection,
  readLegacyDocs,
  readLegacyOrchestration,
  readLegacyRelease,
  readLegacyTaskTracking,
  readLegacyTracking,
  readLegacyVerification,
  readLegacyVideo,
  sectionEnd,
  TRACKING_STUB_MARKER,
  VERIFY_MODES,
} from "./project_settings_legacy";
import { SETTINGS_COMMENT_POINTER } from "./migrations/legacy_paths";
import { VALID_KINDS } from "./release_config";
import { CANONICAL_KEYS } from "./task_tracking_canonical_keys";
import { STACKS } from "./test_count_parser";
import { CANONICAL_ROLES, type TrackerConfig, validateTrackerConfig } from "./tracker_config";
import { parseVideoConfig, VIDEO_CONFIG_ACCEPTED_KEYS, type VideoConfig } from "./video/config";
// video/style.ts imports this module back (viewProjectSection). The cycle is safe only because
// VIDEO_*_ACCEPTED_KEYS are read at call time (recognisedChildKeys), never at module top level.
import { parseVideoStyle, VIDEO_STYLE_ACCEPTED_KEYS, type VideoStyle } from "./video/style";
import { writeProjectSettings } from "./project_settings_writer";

export const SETTINGS_FILE = "specs/settings.yaml";

/** Settings-file `task_tracking` objects whose `mode` the loader defaulted (the file declared none). */
const MODE_DEFAULTED = new WeakSet<object>();

/** Dotted paths of the keys with no v2.101.4 reader (the AC-STE-706.12 `new` rows). */
export const NEW_KEYS: readonly string[] = ["close_out.upgrade_offer", "tracking.gate_outcomes", "tracking.tool_calls", "tracking.review_findings", "retro", "doc_review", "optimizations.gate_commands", "verification.test_commands", "release.mode", "branching.trunk_ok_types"];

/** STE-775: the three retro metrics `retro.priority` orders, and their default order. */
export const RETRO_METRICS = ["waste", "tokens", "time"] as const;
export type RetroMetric = (typeof RETRO_METRICS)[number];
export const DEFAULT_RETRO_PRIORITY: readonly RetroMetric[] = RETRO_METRICS;

export type SettingsSource = "settings" | "legacy" | "none" | "both";

export interface ProjectSettings {
  schema_version?: number;
  min_dpt_version?: string;
  task_tracking: Record<string, unknown> & { mode: string; status_vocabulary?: TrackerConfig | null };
  verification: Record<string, unknown>;
  docs: Record<string, unknown>;
  orchestration: Record<string, unknown>;
  tracking: {
    token_stats: { enabled: boolean };
    gate_outcomes: { enabled: boolean };
    tool_calls: { enabled: boolean };
    review_findings: { enabled: boolean };
  } & Record<string, unknown>;
  close_out: { upgrade_offer: { enabled: boolean } };
  retro: { enabled: boolean; priority: RetroMetric[] };
  doc_review: { enabled: boolean };
  release: { files: unknown[]; mode?: ReleaseMode };
  video: { config: VideoConfig | null; style: VideoStyle | null };
  branching: { trunk_ok_types: string[] };
  optimizations: Record<string, unknown>;
}

/** STE-883 — `release.mode`: who writes the version files; absent ⇒ `files`. */
export const RELEASE_MODES = ["files", "external"] as const;
export type ReleaseMode = (typeof RELEASE_MODES)[number];

/** NFR-10 refusal shape: Refusing / Remedy / Context. */
export class SettingsShapeError extends Error {
  readonly reason: string;
  constructor(reason: string, remedy?: string, context?: string) {
    super(
      [
        `Refusing: ${reason}`,
        `Remedy: ${remedy ?? `fix ${SETTINGS_FILE} to conform to the documented schema and re-run.`}`,
        `Context: ${context ?? `file=${SETTINGS_FILE}`}`,
      ].join("\n"),
    );
    this.name = "SettingsShapeError";
    this.reason = reason;
  }
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function readSettingsText(projectRoot: string): string | null {
  const p = join(projectRoot, SETTINGS_FILE);
  return existsSync(p) ? readFileSync(p, "utf8") : null;
}

/** The settings file's text; an existing file that cannot be read is an NFR-10 refusal, never "absent". */
function readSettingsTextOrRefuse(projectRoot: string): string | null {
  try {
    return readSettingsText(projectRoot);
  } catch (e) {
    throw new SettingsShapeError(
      `${SETTINGS_FILE} cannot be read: ${errorMessage(e)}`,
      `make ${SETTINGS_FILE} readable (check its permissions), then re-run.`,
      `file=${SETTINGS_FILE}`,
    );
  }
}

/**
 * True when CLAUDE.md marks the tree as one the toolkit moved to (or created
 * with) the settings file (review round 3, R3-B1): its `## Project Settings`
 * section holds the pointer line `renderSettingsPointer` renders, for any
 * floor. A bare `## Project Settings` heading of the user's own does not count.
 *
 * R3-LOW: a column-0 line only a 3.x settings-file writer ever puts in CLAUDE.md
 * (the tracking-stub marker or the comment pointer; neither exists anywhere in
 * v2.101.5) also counts, so a migrated tree whose `## Project Settings` section
 * was deleted still refuses a file that lost `min_dpt_version` instead of
 * silently reading the stub. Never throws: an unreadable CLAUDE.md is not a badge.
 */
function isMigratedTree(projectRoot: string): boolean {
  let lines: string[];
  try {
    lines = readFileSync(join(projectRoot, "CLAUDE.md"), "utf8").split("\n").map((l) => l.replace(/\r$/, ""));
  } catch {
    return false;
  }
  if (lines.some((l) => l === TRACKING_STUB_MARKER || l === SETTINGS_COMMENT_POINTER)) return true;
  const section = projectSettingsSection(lines.join("\n"));
  return section !== null && section.lines.some((l) => pointerLine().test(l));
}

/**
 * True when `specs/settings.yaml` exists and is not the toolkit's.
 *
 * On a migrated tree ({@link isMigratedTree}) the file is always the
 * toolkit's: the loader is strict there, so a file that cannot be read, lacks
 * `min_dpt_version`, or sits beside a keyed legacy home is refused, never
 * ignored (AC-STE-709.1, review #3).
 *
 * On every other tree (review round 3, R3-B1) the file is the toolkit's ONLY
 * when it carries a column-0 `min_dpt_version:` line, the key every 3.x writer
 * writes. Anything else is the project's own file: `schema_version` beside
 * section-named keys, quoted keys, YAML that does not parse, several
 * documents, a file that cannot be read, a directory at the path. Every
 * reader, hook and the ledger ignore it, as v2.101.5 (dbdb9572) does, and the
 * move refuses to overwrite it.
 */
export function isForeignSettingsFile(projectRoot: string): boolean {
  if (!existsSync(join(projectRoot, SETTINGS_FILE))) return false;
  if (isMigratedTree(projectRoot)) return false;
  let text: string | null;
  try {
    text = readSettingsText(projectRoot);
  } catch {
    return true;
  }
  if (text === null) return false;
  const body = text.startsWith(BOM) ? text.slice(1) : text;
  return !/^min_dpt_version\s*:/m.test(body);
}

const BOM = String.fromCharCode(0xfeff);

function hasSettingsFile(projectRoot: string): boolean {
  try {
    return existsSync(join(projectRoot, SETTINGS_FILE)) && !isForeignSettingsFile(projectRoot);
  } catch {
    return false;
  }
}

/** The single home to read from; a settings file beside a legacy home is refused (AC-STE-706.7). */
function resolveSingleSource(projectRoot: string): Exclude<SettingsSource, "both"> {
  const source = detectSettingsSource(projectRoot);
  // An unreadable settings file refuses as itself, before any two-homes verdict (review #3).
  if (source === "settings" || source === "both") readSettingsTextOrRefuse(projectRoot);
  if (source === "both") throw bothHomesError(projectRoot);
  return source;
}

export function detectSettingsSource(projectRoot: string): SettingsSource {
  if (hasSettingsFile(projectRoot)) {
    return legacyHomesBesideSettings(projectRoot, recognisedHeadingKeys()).length > 0 ? "both" : "settings";
  }
  try {
    if (hasLegacyHome(projectRoot)) return "legacy";
  } catch {
    // detection never throws
  }
  return "none";
}

/**
 * STE-710 — the home a writer writes: the source `loadProjectSettings(projectRoot)`
 * reports, resolved without parsing a legacy home (so a legacy or empty tree
 * keeps its v2.101.5 writer bytes). A both-homes tree refuses, as the loader does.
 */
export function settingsWriteSource(projectRoot: string): Exclude<SettingsSource, "both"> {
  return resolveSingleSource(projectRoot);
}

/** The both-homes refusal (AC-STE-706.7): the loader never merges two homes. */
function bothHomesError(projectRoot: string): SettingsShapeError {
  const legacy = legacyHomesBesideSettings(projectRoot, recognisedHeadingKeys());
  return new SettingsShapeError(
    `project settings live in two homes: ${SETTINGS_FILE} and ${legacy.join(", ")}; the loader never merges two homes`,
    `run /dev-process-toolkit:upgrade to move the legacy home into ${SETTINGS_FILE}, or remove ${legacy.join(", ")}, then re-run.`,
    `file=${SETTINGS_FILE}, legacy=${legacy.join(",")}`,
  );
}

function defaults(): ProjectSettings {
  return {
    task_tracking: { mode: "none" },
    verification: {},
    docs: {},
    orchestration: {},
    tracking: { token_stats: { enabled: false }, gate_outcomes: { enabled: false }, tool_calls: { enabled: false }, review_findings: { enabled: false } },
    close_out: { upgrade_offer: { enabled: false } },
    retro: { enabled: false, priority: [...DEFAULT_RETRO_PRIORITY] },
    doc_review: { enabled: false },
    release: { files: [] },
    video: { config: null, style: null },
    branching: { trunk_ok_types: ["ci"] },
    optimizations: Object.fromEntries(OPTIMIZATION_KEYS.map((k) => [k, "run"])),
  };
}

// ---------------------------------------------------------------------------
// Closed key sets (AC-STE-706.2). Each set reuses its v2.101.4 reader's
// constants where that reader exports them.
// ---------------------------------------------------------------------------

const TOP_KEYS = [
  "schema_version",
  "min_dpt_version",
  "task_tracking",
  "verification",
  "docs",
  "orchestration",
  "tracking",
  "close_out",
  "retro",
  "doc_review",
  "release",
  "video",
  "branching",
  "optimizations",
] as const;
// A function, not a const: `CANONICAL_KEYS` may still be uninitialised while an
// import cycle through probe #21 (which reads the settings file through this
// module) evaluates this module.
function taskTrackingKeys(): string[] {
  return [...CANONICAL_KEYS, "milestone_scan_fetch", "secondary_tracker", "linear", "jira", "status_vocabulary"];
}
const BINDING_KEYS = [
  "team",
  "project",
  "default_labels",
  "repo_tag",
  "min_dpt_version",
  "linear_bug_label",
  "jira_bug_issue_type",
  "jira_issue_type",
];
/** STE-871 — the Jira binding's own keys on top; `task_tracking.linear` stays closed to them. */
const JIRA_BINDING_KEYS = [...BINDING_KEYS, "site", "cloud_id", "jira_bug_type_standard"];
const STATUS_VOCABULARY_KEYS = ["tracker_key", "statuses", "roles"];
const DOCS_KEYS = ["user_facing_mode", "packages_mode", "changelog_ci_owned", "changelog_unversioned"];
const ORCHESTRATION_KEYS = ["default_effort", "merge_policy"];
const RELEASE_ENTRY_KEYS = ["path", "kind", "field", "pattern", "replace", "optional"];
/**
 * STE-723 — the closed `optimizations` knob set (key order and every knob's `run` default).
 * Equals `OPTIMIZATION_KNOBS` in optimizations_config.ts, which imports this
 * module, so the list stays local here rather than closing an import cycle.
 */
const OPTIMIZATION_KEYS = ["gate_commands"];
/** STE-882 — the stacks a `verification.test_commands` entry may name: the `Stack` union less its `unknown` fallback. */
const DECLARABLE_STACKS: readonly string[] = STACKS.filter((s) => s !== "unknown");
const TEST_COMMAND_ENTRY_KEYS = ["stack", "command"];

/** The moved CLAUDE.md headings (stub slot excluded) and the keys that make each a second home. */
// A function, not a const: the legacy module's key sets may still be
// uninitialised while an import cycle through a reader evaluates this module.
export function recognisedHeadingKeys(): Readonly<Record<string, readonly string[]>> {
  const [, verification, docs, orchestration, tokenStats, releaseFiles] = MOVED_HEADINGS;
  return {
    [verification]: VERIFICATION_KEYS,
    [docs]: DOCS_KEYS,
    [orchestration]: ORCHESTRATION_KEYS,
    [tokenStats]: ["enabled"],
    [releaseFiles]: ["files"],
  };
}

/**
 * STE-710 — the fixed key order of the map at dotted `path` (`[]` marks a list item); [] when unordered.
 * It is also each map's closed key set: every `closeKeys` call in this module reads its set from here,
 * so a walk of this function sees exactly the keys the loader accepts (AC-STE-706.12, review T1).
 */
export function settingsKeyOrder(path: string): readonly string[] {
  const orders: Record<string, readonly string[]> = {
    "": TOP_KEYS,
    task_tracking: taskTrackingKeys(),
    "task_tracking.linear": BINDING_KEYS,
    "task_tracking.jira": JIRA_BINDING_KEYS,
    "task_tracking.status_vocabulary": STATUS_VOCABULARY_KEYS,
    // STE-730: `test_commands` has no legacy home — the `## Verification` heading stays closed to
    // VERIFICATION_KEYS, so it never supplies the key. Spread here, not at module load (import cycle).
    verification: [...VERIFICATION_KEYS, "test_commands"],
    "verification.test_commands[]": TEST_COMMAND_ENTRY_KEYS,
    docs: DOCS_KEYS,
    orchestration: ORCHESTRATION_KEYS,
    tracking: ["token_stats", "gate_outcomes", "tool_calls", "review_findings"],
    "tracking.token_stats": ["enabled"],
    "tracking.gate_outcomes": ["enabled"],
    "tracking.tool_calls": ["enabled"],
    "tracking.review_findings": ["enabled"],
    close_out: ["upgrade_offer"],
    "close_out.upgrade_offer": ["enabled"],
    retro: ["enabled", "priority"],
    doc_review: ["enabled"],
    release: ["mode", "files"],
    "release.files[]": RELEASE_ENTRY_KEYS,
    video: ["config", "style"],
    branching: ["trunk_ok_types"],
    optimizations: OPTIMIZATION_KEYS,
  };
  return orders[path] ?? [];
}

function shapeError(path: string, reason: string): SettingsShapeError {
  return new SettingsShapeError(
    `${SETTINGS_FILE}: \`${path}\` ${reason}`,
    undefined,
    `file=${SETTINGS_FILE}, key=${path}`,
  );
}

function at(prefix: string, key: string | number): string {
  return prefix === "" ? String(key) : `${prefix}.${key}`;
}

function requireMap(v: unknown, path: string): Record<string, unknown> {
  if (!isObj(v)) throw shapeError(path, "must be a mapping");
  return v;
}

function closeKeys(obj: Record<string, unknown>, prefix: string, allowed: readonly string[]): void {
  for (const k of Object.keys(obj)) {
    if (!allowed.includes(k)) {
      const label = prefix === "" ? "the top level" : `\`${prefix}\``;
      throw shapeError(at(prefix, k), `is not a recognised key; ${label} is closed to {${allowed.join(", ")}}`);
    }
  }
}

function checkString(obj: Record<string, unknown>, prefix: string, key: string): void {
  if (key in obj && typeof obj[key] !== "string") throw shapeError(at(prefix, key), "must be a string");
}

function checkBool(obj: Record<string, unknown>, prefix: string, key: string): void {
  if (key in obj && typeof obj[key] !== "boolean") throw shapeError(at(prefix, key), "must be a boolean (true or false)");
}

function checkEnum(obj: Record<string, unknown>, prefix: string, key: string, values: readonly string[]): void {
  if (key in obj && !values.includes(obj[key] as string)) {
    throw shapeError(at(prefix, key), `must be one of ${values.join(" | ")}`);
  }
}

function checkEnabledMap(parent: Record<string, unknown>, prefix: string, key: string): void {
  if (!(key in parent)) return;
  const path = at(prefix, key);
  const m = requireMap(parent[key], path);
  closeKeys(m, path, settingsKeyOrder(path));
  checkBool(m, path, "enabled");
}

/** AC-STE-775.1: `retro.priority` is a permutation of RETRO_METRICS — each word exactly once. */
export function checkRetroPriority(v: unknown): void {
  const ok =
    Array.isArray(v) &&
    v.length === RETRO_METRICS.length &&
    RETRO_METRICS.every((m) => v.filter((x) => x === m).length === 1);
  if (!ok) throw shapeError("retro.priority", `must list ${RETRO_METRICS.join(", ")}, each exactly once, in any order`);
}

/** STE-900: the Conventional Commits types, in the commit-msg hook's `cc_re` order. */
export const CONVENTIONAL_COMMIT_TYPES: readonly string[] = ["feat", "fix", "docs", "style", "refactor", "perf", "test", "build", "ci", "chore", "revert"];

/** AC-STE-900.5: `branching.trunk_ok_types` — a non-empty, duplicate-free list drawn from the 11 types, holding `ci`. */
export function checkTrunkOkTypes(v: unknown): void {
  const path = "branching.trunk_ok_types";
  const refuse = (reason: string): never => {
    throw new SettingsShapeError(
      `${SETTINGS_FILE}: \`${path}\` ${reason}`,
      `set \`${path}\` to a list drawn from ${CONVENTIONAL_COMMIT_TYPES.join(", ")} (case-sensitive, no duplicates); \`ci\` is required.`,
      `file=${SETTINGS_FILE}, key=${path}`,
    );
  };
  if (!Array.isArray(v)) refuse("must be a list");
  const list = v as unknown[];
  if (list.length === 0) refuse("must not be empty");
  for (const t of list) {
    if (typeof t !== "string" || !CONVENTIONAL_COMMIT_TYPES.includes(t)) refuse(`holds \`${String(t)}\`, which is not a Conventional Commits type`);
  }
  if (new Set(list).size !== list.length) refuse("must not list a type twice");
  if (!list.includes("ci")) refuse("must contain `ci`");
}

function validateBinding(v: unknown, path: string): void {
  const b = requireMap(v, path);
  const keys = settingsKeyOrder(path);
  closeKeys(b, path, keys);
  for (const k of keys) {
    if (k === "default_labels") continue;
    if (k === "jira_bug_type_standard") checkBool(b, path, k);
    else checkString(b, path, k);
  }
  if ("default_labels" in b) {
    const labels = b.default_labels;
    if (!Array.isArray(labels) || labels.some((l) => typeof l !== "string")) {
      throw shapeError(at(path, "default_labels"), "must be a list of strings");
    }
  }
}

function validateTaskTracking(v: unknown): void {
  const tt = requireMap(v, "task_tracking");
  closeKeys(tt, "task_tracking", settingsKeyOrder("task_tracking"));
  for (const k of [...CANONICAL_KEYS, "secondary_tracker"]) checkString(tt, "task_tracking", k);
  checkBool(tt, "task_tracking", "milestone_scan_fetch");
  for (const adapter of ["linear", "jira"]) {
    if (adapter in tt) validateBinding(tt[adapter], `task_tracking.${adapter}`);
  }
  if (tt.status_vocabulary !== undefined && tt.status_vocabulary !== null) {
    const sv = requireMap(tt.status_vocabulary, "task_tracking.status_vocabulary");
    closeKeys(sv, "task_tracking.status_vocabulary", settingsKeyOrder("task_tracking.status_vocabulary"));
    try {
      validateTrackerConfig(sv as unknown as TrackerConfig);
    } catch (e) {
      throw shapeError("task_tracking.status_vocabulary", `is invalid: ${errorMessage(e)}`);
    }
  }
}

function validateRelease(v: unknown): void {
  const rel = requireMap(v, "release");
  closeKeys(rel, "release", settingsKeyOrder("release"));
  checkEnum(rel, "release", "mode", RELEASE_MODES);
  if (!("files" in rel)) return;
  if (!Array.isArray(rel.files)) throw shapeError("release.files", "must be a list of release file entries");
  if (rel.mode === "external" && rel.files.length > 0) {
    throw shapeError("release.mode", "is `external`, so `release.files` must be empty or absent — the outside releaser owns the version files");
  }
  rel.files.forEach((entry, i) => {
    const path = `release.files.${i}`;
    const e = requireMap(entry, path);
    closeKeys(e, path, settingsKeyOrder("release.files[]"));
    for (const k of ["path", "field", "pattern", "replace"]) checkString(e, path, k);
    checkBool(e, path, "optional");
    if (!("path" in e)) throw shapeError(at(path, "path"), "is required");
    if (!("kind" in e)) throw shapeError(at(path, "kind"), "is required");
    checkEnum(e, path, "kind", [...VALID_KINDS]);
  });
}

/** STE-730 — `verification.test_commands`: a non-empty list of `{ stack, command }` entries. */
function validateTestCommands(ver: Record<string, unknown>): void {
  if (!("test_commands" in ver)) return;
  const list = ver.test_commands;
  const listPath = "verification.test_commands";
  if (!Array.isArray(list) || list.length === 0) {
    throw shapeError(listPath, "must be a non-empty list of `{ stack, command }` entries");
  }
  list.forEach((entry, i) => {
    const path = `${listPath}[${i}]`;
    const e = requireMap(entry, path);
    closeKeys(e, path, settingsKeyOrder("verification.test_commands[]"));
    if (!("stack" in e)) throw shapeError(at(path, "stack"), "is required");
    checkEnum(e, path, "stack", DECLARABLE_STACKS);
    if (!("command" in e)) throw shapeError(at(path, "command"), "is required");
    const cmd = e.command;
    if (!Array.isArray(cmd) || cmd.length === 0 || cmd.some((w) => typeof w !== "string" || w === "")) {
      throw shapeError(at(path, "command"), "must be a non-empty list of non-empty strings");
    }
  });
}

/** The header every read checks: schema version, the version floor, the closed top level (AC-STE-706.2). */
function validateHeader(parsed: Record<string, unknown>): void {
  if (!("schema_version" in parsed)) throw shapeError("schema_version", "is required (set `schema_version: 1`)");
  if (parsed.schema_version !== 1) throw shapeError("schema_version", "must be 1");
  if (!("min_dpt_version" in parsed)) throw shapeError("min_dpt_version", "is required (set it to the oldest toolkit version that reads this file, as X.Y.Z)");
  if (typeof parsed.min_dpt_version !== "string" || !STRICT_SEMVER_RE.test(parsed.min_dpt_version)) {
    throw shapeError("min_dpt_version", "must be a strict X.Y.Z version");
  }
  const floor = checkVersionFloor({ minDptVersion: parsed.min_dpt_version }, runningDptVersion());
  if (!floor.ok) {
    throw new SettingsShapeError(
      `the running toolkit version ${floor.running} is below ${SETTINGS_FILE}'s min_dpt_version ${floor.floor}`,
      `upgrade the dev-process-toolkit plugin to ${floor.floor} or later.`,
      `file=${SETTINGS_FILE}, running=${floor.running}, min_dpt_version=${floor.floor}`,
    );
  }
  // After the floor: a key a newer 3.x added reads as "upgrade the plugin", not "not a recognised key".
  // The top level is closed on every read: a misspelled section name would otherwise drop that
  // section silently. It names no section, so it is no section's to own (review #4 ruling).
  closeKeys(parsed, "", settingsKeyOrder(""));
}

type SectionKey = Exclude<keyof ProjectSettings, "schema_version" | "min_dpt_version">;

/** One validator per top-level section; each checks its own section only (review #4). */
const SECTION_VALIDATORS: Record<SectionKey, (v: unknown) => void> = {
  task_tracking: validateTaskTracking,
  verification: (v) => {
    const ver = requireMap(v, "verification");
    closeKeys(ver, "verification", settingsKeyOrder("verification"));
    for (const k of VERIFICATION_KEYS) if (k !== "verify_mode") checkString(ver, "verification", k);
    if ("verify_mode" in ver && !VERIFY_MODES.includes(ver.verify_mode as string)) {
      throw shapeError(
        at("verification", "verify_mode"),
        `must be one of ${VERIFY_MODES.join(" | ")}; use \`blocking\` for a check that blocks the commit`,
      );
    }
    validateTestCommands(ver);
  },
  docs: (v) => {
    const docs = requireMap(v, "docs");
    closeKeys(docs, "docs", settingsKeyOrder("docs"));
    for (const k of DOCS_KEYS) checkBool(docs, "docs", k);
  },
  orchestration: (v) => {
    const orch = requireMap(v, "orchestration");
    closeKeys(orch, "orchestration", settingsKeyOrder("orchestration"));
    checkEnum(orch, "orchestration", "default_effort", EFFORT_LEVELS);
    checkEnum(orch, "orchestration", "merge_policy", MERGE_POLICIES);
  },
  tracking: (v) => {
    const tr = requireMap(v, "tracking");
    closeKeys(tr, "tracking", settingsKeyOrder("tracking"));
    checkEnabledMap(tr, "tracking", "token_stats");
    checkEnabledMap(tr, "tracking", "gate_outcomes");
    checkEnabledMap(tr, "tracking", "tool_calls");
    checkEnabledMap(tr, "tracking", "review_findings");
  },
  close_out: (v) => {
    const co = requireMap(v, "close_out");
    closeKeys(co, "close_out", settingsKeyOrder("close_out"));
    checkEnabledMap(co, "close_out", "upgrade_offer");
  },
  retro: (v) => {
    const rt = requireMap(v, "retro");
    closeKeys(rt, "retro", settingsKeyOrder("retro"));
    checkBool(rt, "retro", "enabled");
    if ("priority" in rt) checkRetroPriority(rt.priority);
  },
  doc_review: (v) => {
    const dr = requireMap(v, "doc_review");
    closeKeys(dr, "doc_review", settingsKeyOrder("doc_review"));
    checkBool(dr, "doc_review", "enabled");
  },
  release: validateRelease,
  video: (v) => closeKeys(requireMap(v, "video"), "video", settingsKeyOrder("video")),
  branching: (v) => {
    const br = requireMap(v, "branching");
    closeKeys(br, "branching", settingsKeyOrder("branching"));
    if ("trunk_ok_types" in br) checkTrunkOkTypes(br.trunk_ok_types);
  },
  // STE-723: the knob name is closed here; the value is graded by validateOptimizations.
  optimizations: (v) => closeKeys(requireMap(v, "optimizations"), "optimizations", settingsKeyOrder("optimizations")),
};

/** Whole-file shape check of a parsed settings file (AC-STE-706.2). */
export function validateSettingsShape(parsed: Record<string, unknown>): void {
  validateHeader(parsed);
  for (const section of Object.keys(SECTION_VALIDATORS) as SectionKey[]) {
    if (section in parsed) SECTION_VALIDATORS[section](parsed[section]);
  }
  // STE-883: the one cross-section rule — an outside releaser owns the CHANGELOG's version headings.
  if (isObj(parsed.release) && parsed.release.mode === "external" && isObj(parsed.docs) && parsed.docs.changelog_unversioned === true) {
    throw shapeError("release.mode", "is `external`, which cannot be combined with `docs.changelog_unversioned: true`");
  }
}

/** Run a delegated video parser, re-raising its refusal as a SettingsShapeError naming the file. */
function delegateVideo<T>(path: string, fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    throw shapeError(path, `is invalid: ${errorMessage(e)}`);
  }
}

/** The settings file parsed to a mapping; unreadable, invalid YAML or a non-mapping refuses. */
function parseSettingsFile(projectRoot: string): Record<string, unknown> {
  const text = readSettingsTextOrRefuse(projectRoot) ?? "";
  let parsed: unknown;
  try {
    parsed = Bun.YAML.parse(text);
  } catch (e) {
    throw new SettingsShapeError(`${SETTINGS_FILE} is not valid YAML: ${errorMessage(e)}`);
  }
  if (!isObj(parsed)) throw new SettingsShapeError(`${SETTINGS_FILE} is not a mapping`);
  return parsed;
}

/** One section of a parsed (and for that section, validated) settings file, defaults filled in. */
function buildSection<K extends SectionKey>(parsed: Record<string, unknown>, section: K): ProjectSettings[K] {
  const d = defaults();
  const built: { [S in SectionKey]: () => ProjectSettings[S] } = {
    task_tracking: () => {
      const tt = isObj(parsed.task_tracking) ? { ...parsed.task_tracking } : d.task_tracking;
      const taskTracking = { mode: "none", ...tt } as ProjectSettings["task_tracking"];
      if (!isObj(parsed.task_tracking) || !("mode" in parsed.task_tracking)) MODE_DEFAULTED.add(taskTracking);
      return taskTracking;
    },
    verification: () => (isObj(parsed.verification) ? parsed.verification : d.verification),
    docs: () => (isObj(parsed.docs) ? parsed.docs : d.docs),
    orchestration: () => (isObj(parsed.orchestration) ? parsed.orchestration : d.orchestration),
    // AC-STE-715.21: a parsed map passes through with each absent NEW key
    // filled from defaults(); keys v3.0.0 knows (token_stats) read as written.
    tracking: () => {
      if (!isObj(parsed.tracking)) return d.tracking;
      const tr: Record<string, unknown> = { ...parsed.tracking };
      if (!("gate_outcomes" in tr)) tr.gate_outcomes = d.tracking.gate_outcomes;
      if (!("tool_calls" in tr)) tr.tool_calls = d.tracking.tool_calls;
      if (!("review_findings" in tr)) tr.review_findings = d.tracking.review_findings;
      return tr as ProjectSettings["tracking"];
    },
    close_out: () => ({
      upgrade_offer: {
        enabled:
          isObj(parsed.close_out) && isObj(parsed.close_out.upgrade_offer)
            ? parsed.close_out.upgrade_offer.enabled === true
            : d.close_out.upgrade_offer.enabled,
      },
    }),
    retro: () => {
      const rt: ProjectSettings["retro"] = { enabled: isObj(parsed.retro) ? parsed.retro.enabled === true : d.retro.enabled, priority: d.retro.priority };
      if (isObj(parsed.retro) && Array.isArray(parsed.retro.priority)) rt.priority = [...parsed.retro.priority] as RetroMetric[];
      return rt;
    },
    doc_review: () => ({ enabled: isObj(parsed.doc_review) ? parsed.doc_review.enabled === true : d.doc_review.enabled }),
    release: () => (isObj(parsed.release) ? parsed.release : d.release) as ProjectSettings["release"],
    video: () => {
      const video = isObj(parsed.video) ? parsed.video : {};
      return {
        config:
          video.config === undefined
            ? null
            : delegateVideo("video.config", () => parseVideoConfig(JSON.stringify(video.config))),
        style:
          video.style === undefined ? null : delegateVideo("video.style", () => parseVideoStyle(JSON.stringify(video.style))),
      };
    },
    branching: () => ({ ...d.branching, ...(isObj(parsed.branching) ? parsed.branching : {}) }) as ProjectSettings["branching"],
    optimizations: () => ({ ...d.optimizations, ...(isObj(parsed.optimizations) ? parsed.optimizations : {}) }),
  };
  return built[section]() as ProjectSettings[K];
}

/** The settings file alone, as the loader reads it — no single-home check (the cleanup reads it beside a leftover). */
export function loadFromSettingsFile(projectRoot: string): ProjectSettings {
  const parsed = parseSettingsFile(projectRoot);
  validateSettingsShape(parsed);
  return {
    schema_version: parsed.schema_version as number,
    min_dpt_version: parsed.min_dpt_version as string,
    task_tracking: buildSection(parsed, "task_tracking"),
    verification: buildSection(parsed, "verification"),
    docs: buildSection(parsed, "docs"),
    orchestration: buildSection(parsed, "orchestration"),
    tracking: buildSection(parsed, "tracking"),
    close_out: buildSection(parsed, "close_out"),
    retro: buildSection(parsed, "retro"),
    doc_review: buildSection(parsed, "doc_review"),
    release: buildSection(parsed, "release"),
    video: buildSection(parsed, "video"),
    branching: buildSection(parsed, "branching"),
    optimizations: buildSection(parsed, "optimizations"),
  };
}

/**
 * One section of the settings file: the header and that section are validated,
 * no other section is — a malformed section breaks only its own readers, as a
 * malformed CLAUDE.md section did in v2.101.5 (review #4). The whole-file check
 * stays with `loadProjectSettings` and the probes that grade the file.
 */
function loadSectionFromSettingsFile<K extends keyof ProjectSettings>(projectRoot: string, section: K): ProjectSettings[K] {
  const parsed = parseSettingsFile(projectRoot);
  validateHeader(parsed);
  if (section === "schema_version" || section === "min_dpt_version") return parsed[section] as ProjectSettings[K];
  const key = section as SectionKey;
  if (key in parsed) SECTION_VALIDATORS[key](parsed[key]);
  return buildSection(parsed, key) as ProjectSettings[K];
}

function statusVocabularyError(e: unknown): never {
  throw new SettingsShapeError(
    `specs/tracker-config.yaml is invalid: ${errorMessage(e)}`,
    "fix specs/tracker-config.yaml and re-run.",
    "file=specs/tracker-config.yaml, key=task_tracking.status_vocabulary",
  );
}

/** One legacy section, parsed from its own home only (section isolation). */
function loadLegacySection<K extends keyof ProjectSettings>(projectRoot: string, section: K): ProjectSettings[K] {
  const readers: { [S in keyof ProjectSettings]?: () => ProjectSettings[S] } = {
    task_tracking: () => readLegacyTaskTracking(projectRoot, statusVocabularyError),
    verification: () => readLegacyVerification(projectRoot),
    docs: () => readLegacyDocs(projectRoot),
    orchestration: () => readLegacyOrchestration(projectRoot),
    tracking: () => readLegacyTracking(projectRoot),
    release: () => readLegacyRelease(projectRoot),
    video: () => readLegacyVideo(projectRoot),
  };
  const read = readers[section];
  return read ? (read() as ProjectSettings[K]) : defaults()[section];
}

function loadLegacy(projectRoot: string): ProjectSettings {
  return {
    task_tracking: loadLegacySection(projectRoot, "task_tracking"),
    verification: loadLegacySection(projectRoot, "verification"),
    docs: loadLegacySection(projectRoot, "docs"),
    orchestration: loadLegacySection(projectRoot, "orchestration"),
    tracking: loadLegacySection(projectRoot, "tracking"),
    close_out: defaults().close_out,
    retro: defaults().retro,
    doc_review: defaults().doc_review,
    release: loadLegacySection(projectRoot, "release"),
    video: loadLegacySection(projectRoot, "video"),
    branching: defaults().branching,
    optimizations: defaults().optimizations,
  };
}

export function loadProjectSettings(projectRoot: string): { source: SettingsSource; settings: ProjectSettings } {
  const source = resolveSingleSource(projectRoot);
  if (source === "settings") return { source, settings: loadFromSettingsFile(projectRoot) };
  return { source, settings: loadLegacy(projectRoot) };
}

export function loadProjectSection<K extends keyof ProjectSettings>(projectRoot: string, section: K): ProjectSettings[K] {
  if (resolveSingleSource(projectRoot) === "settings") return loadSectionFromSettingsFile(projectRoot, section);
  return loadLegacySection(projectRoot, section);
}

/**
 * STE-712 — the close-out switch `close_out.upgrade_offer.enabled`, read
 * through the loader. True only for an explicit `true`; any loader refusal (a
 * malformed settings file, a both-homes tree) reads as off, so a tree that
 * never opted in prints exactly what it printed before the switch existed.
 */
export function upgradeOfferSwitchOn(projectRoot: string): boolean {
  try {
    return loadProjectSection(projectRoot, "close_out")?.upgrade_offer?.enabled === true;
  } catch {
    return false;
  }
}

/**
 * STE-719 — the close-out retro offer switch `retro.enabled`, read through the
 * loader in the `upgradeOfferSwitchOn` shape: true only for an explicit
 * `true`; any loader refusal (a malformed `retro` section, a both-homes tree)
 * reads as off.
 */
export function retroSwitchOn(projectRoot: string): boolean {
  try {
    return loadProjectSection(projectRoot, "retro")?.enabled === true;
  } catch {
    return false;
  }
}

/**
 * STE-935 — the doc-review switch `doc_review.enabled`, read through the
 * loader in the `retroSwitchOn` shape: true only for an explicit `true`; any
 * loader refusal reads as off.
 */
export function docReviewSwitchOn(projectRoot: string): boolean {
  try {
    return loadProjectSection(projectRoot, "doc_review")?.enabled === true;
  } catch {
    return false;
  }
}

/**
 * STE-715 — the gate-outcome switch `tracking.gate_outcomes.enabled`, read
 * through the loader in the `upgradeOfferSwitchOn` shape: true only for an
 * explicit `true`; any loader refusal (a malformed `tracking` section, a
 * both-homes tree) reads as off.
 */
export function gateOutcomesSwitchOn(projectRoot: string): boolean {
  try {
    return loadProjectSection(projectRoot, "tracking")?.gate_outcomes?.enabled === true;
  } catch {
    return false;
  }
}

/**
 * STE-716 — the tool-call capture switch `tracking.tool_calls.enabled`, read
 * through the loader in the `gateOutcomesSwitchOn` shape: true only for an
 * explicit `true`; any loader refusal reads as off.
 */
export function toolCallsSwitchOn(projectRoot: string): boolean {
  try {
    return loadProjectSection(projectRoot, "tracking")?.tool_calls?.enabled === true;
  } catch {
    return false;
  }
}

/**
 * STE-774 — the review_findings switch `tracking.review_findings.enabled`, read
 * through the loader in the `gateOutcomesSwitchOn` shape: true only for an
 * explicit `true`; any loader refusal reads as off.
 */
export function reviewFindingsSwitchOn(projectRoot: string): boolean {
  try {
    return loadProjectSection(projectRoot, "tracking")?.review_findings?.enabled === true;
  } catch {
    return false;
  }
}

/**
 * STE-707 — the one dispatch every settings reader goes through. On a
 * settings-file tree the reader's view of `loadProjectSection(projectRoot,
 * section)`; on a legacy or empty tree the reader's own v2.101.4 parse (which
 * lives in the loader's legacy module), so a malformed legacy section still
 * breaks only its own readers. A both-homes tree is refused, as the loader
 * refuses it.
 */
export function viewProjectSection<K extends keyof ProjectSettings, T>(
  projectRoot: string,
  section: K,
  fromSettings: (value: ProjectSettings[K]) => T,
  fromLegacy: () => T,
): T {
  if (resolveSingleSource(projectRoot) === "settings") return fromSettings(loadProjectSection(projectRoot, section));
  return fromLegacy();
}

/** True when the settings file itself declared `task_tracking.mode` (false for the loader's default). */
export function declaresMode(taskTracking: ProjectSettings["task_tracking"]): boolean {
  return !MODE_DEFAULTED.has(taskTracking);
}

/** The 1-based line of a top-level key in `specs/settings.yaml`, or null. Never throws. */
export function settingsKeyLine(projectRoot: string, key: string): number | null {
  try {
    const text = readSettingsText(projectRoot);
    if (text === null) return null;
    const idx = text.split("\n").findIndex((l) => l.startsWith(`${key}:`));
    return idx < 0 ? null : idx + 1;
  } catch {
    return null;
  }
}

/**
 * STE-709 — the 1-based line of a dotted key path (`task_tracking.status_vocabulary`)
 * in `specs/settings.yaml`, found by indentation; null when absent. Never throws.
 */
export function settingsKeyPathLine(projectRoot: string, dotted: string): number | null {
  try {
    const text = readSettingsText(projectRoot);
    if (text === null) return null;
    const lines = text.split("\n");
    let from = 0;
    let parentIndent = -1;
    let found = -1;
    for (const seg of dotted.split(".")) {
      found = -1;
      for (let i = from; i < lines.length; i++) {
        const l = lines[i]!;
        if (l.trim() === "" || l.trimStart().startsWith("#")) continue;
        const indent = l.length - l.trimStart().length;
        if (indent <= parentIndent) break;
        if (l.trimStart().startsWith(`${seg}:`)) {
          found = i;
          parentIndent = indent;
          from = i + 1;
          break;
        }
      }
      if (found < 0) return null;
    }
    return found + 1;
  } catch {
    return null;
  }
}

/**
 * STE-709 — the direct child keys of top-level section `section` in
 * `specs/settings.yaml`, each with its 1-based line, read from the raw text
 * (so a key the loader would refuse is still listed); null when the file or
 * the section is absent. Never throws.
 */
export function settingsSectionKeys(projectRoot: string, section: string): { key: string; line: number }[] | null {
  try {
    const text = readSettingsText(projectRoot);
    if (text === null) return null;
    const lines = text.split("\n");
    const start = lines.findIndex((l) => l.startsWith(`${section}:`));
    if (start < 0) return null;
    const out: { key: string; line: number }[] = [];
    let childIndent = -1;
    for (let i = start + 1; i < lines.length; i++) {
      const l = lines[i]!;
      if (l.trim() === "" || l.trimStart().startsWith("#")) continue;
      const indent = l.length - l.trimStart().length;
      if (indent === 0) break;
      if (childIndent < 0) childIndent = indent;
      if (indent !== childIndent) continue;
      const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*:/.exec(l.trimStart());
      if (m) out.push({ key: m[1]!, line: i + 1 });
    }
    return out;
  } catch {
    return null;
  }
}

/**
 * STE-723 — the parsed value of top-level section `section`, through the
 * loader's own `Bun.YAML.parse`: `{ value }` (`null` for a bare key, `undefined`
 * for an absent one), or null when the file is absent, unreadable, not valid
 * YAML or not a mapping. Validates nothing; never throws.
 */
export function settingsSectionValue(projectRoot: string, section: string): { value: unknown } | null {
  try {
    const text = readSettingsText(projectRoot);
    if (text === null) return null;
    const parsed: unknown = Bun.YAML.parse(text);
    if (!isObj(parsed)) return null;
    return { value: parsed[section] };
  } catch {
    return null;
  }
}

/** STE-709 — the CLAUDE.md section that carries the settings pointer (and a shared stop paragraph). */
export const PROJECT_SETTINGS_HEADING = "## Project Settings";

/**
 * STE-709 — the `## Project Settings` section of CLAUDE.md text: the 1-based
 * heading line and the lines up to the next `#`/`##` heading; null when absent.
 */
export function projectSettingsSection(claudeMdContent: string): { line: number; lines: string[] } | null {
  const lines = claudeMdContent.split("\n").map((l) => l.replace(/\r$/, ""));
  const start = lines.findIndex((l) => l === PROJECT_SETTINGS_HEADING);
  if (start < 0) return null;
  return { line: start + 1, lines: lines.slice(start + 1, sectionEnd(lines, start)) };
}

/** STE-709 — a probe violation cited as `specs/settings.yaml:<line>`. */
export interface SettingsCitedViolation {
  file: string;
  line: number;
  reason: string;
  note: string;
  message: string;
}

/** STE-709 — build a violation against the settings file, cited as `specs/settings.yaml:<line>`. */
export function settingsViolation(projectRoot: string, line: number, reason: string, message: string): SettingsCitedViolation {
  return { file: join(projectRoot, SETTINGS_FILE), line, reason, note: `${SETTINGS_FILE}:${line} — ${reason}`, message };
}

/**
 * STE-709 — a loader refusal as probes report it: the full error `text` and a
 * one-line `reason` (`specs/settings.yaml is refused by the loader: <first line>`).
 */
export function settingsRefusal(err: unknown): { text: string; reason: string } {
  const text = err instanceof Error ? err.message : String(err);
  return { text, reason: `${SETTINGS_FILE} is refused by the loader: ${text.split("\n")[0]}` };
}

/** The pointer line older CLAUDE.md homes carry once settings move to `specs/settings.yaml`. */
export function renderSettingsPointer(floor: string): string {
  return `Project settings live in \`${SETTINGS_FILE}\`, which requires dev-process-toolkit ${floor} or newer. If the installed plugin is older than ${floor}, or you cannot tell its version, stop and ask the operator to upgrade the plugin before reading or writing any setting.\n`;
}

/** Any floor's pointer line, as `renderSettingsPointer` renders it (the migrated-tree badge, R3-B1). */
let pointerLineCache: RegExp | null = null;
function pointerLine(): RegExp {
  if (pointerLineCache === null) {
    const esc = (t: string): string => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const parts = renderSettingsPointer("\u0000").replace(/\n$/, "").split("\u0000").map(esc);
    pointerLineCache = new RegExp(`^${parts.join("\\d+\\.\\d+\\.\\d+")}$`);
  }
  return pointerLineCache;
}

export { renderTrackingStub } from "./project_settings_legacy";
export { writeProjectSettings } from "./project_settings_writer";

/** STE-710 — the closed list of dotted keys the front door's `set` verb writes. */
export const SETTABLE_KEYS: readonly string[] = ["verification.verify_skill"];

// ---------------------------------------------------------------------------
// Front door (AC-STE-706.10): `mode <projectRoot>` / `get <section> <projectRoot>`.
// ---------------------------------------------------------------------------

const FOREIGN_NOTE = `note: ${SETTINGS_FILE} ignored: not a toolkit settings file`;

/**
 * STE-896 — whether `key` names a real settings key, so the `set` refusal only
 * calls hand-editing it supported when it is one (a typo is not).
 */
function isRecognisedSettingsKey(key: string): boolean {
  // Walk the loader's own closed key sets, plus the delegated tables (STE-905): every segment must
  // be a real key. A numeric index (`<list>.<n>` or `<list>[<n>]`) steps into a list of maps only,
  // and never ends the key.
  const segments: string[] = [];
  for (const part of key.split(".")) {
    const m = /^(.+)\[(\d+)\]$/.exec(part);
    if (m) segments.push(m[1] as string, m[2] as string);
    else segments.push(part);
  }
  let parent = "";
  for (const [i, segment] of segments.entries()) {
    if (/^(0|[1-9]\d*)$/.test(segment)) {
      if (i === segments.length - 1 || settingsKeyOrder(`${parent}[]`).length === 0) return false;
      parent = `${parent}[]`;
      continue;
    }
    if (!recognisedChildKeys(parent).includes(segment)) return false;
    parent = parent === "" ? segment : `${parent}.${segment}`;
  }
  return true;
}

/** STE-905 — the recogniser's child keys at `path`: the loader table, else a delegated table row. */
function recognisedChildKeys(path: string): readonly string[] {
  const own = settingsKeyOrder(path);
  if (own.length > 0) return own;
  const delegated: Record<string, readonly string[]> = { "task_tracking.status_vocabulary.roles": CANONICAL_ROLES };
  for (const [base, table] of [
    ["video.config", VIDEO_CONFIG_ACCEPTED_KEYS],
    ["video.style", VIDEO_STYLE_ACCEPTED_KEYS],
  ] as const) {
    for (const [row, keys] of Object.entries(table)) delegated[row === "root" ? base : `${base}.${row}`] = keys;
  }
  return Object.hasOwn(delegated, path) ? (delegated[path] as readonly string[]) : [];
}

/**
 * STE-710 — `set <dotted key> <value> <projectRoot>`. A settings-file tree gets
 * the write; a legacy or empty tree gets none (the caller writes the legacy
 * home); a both-homes tree and a key outside `SETTABLE_KEYS` refuse (NFR-10).
 */
function runSet(key: string, value: string, projectRoot: string): string {
  if (!SETTABLE_KEYS.includes(key)) {
    throw new SettingsShapeError(
      `\`${key}\` is not a key the set verb writes`,
      `set one of: ${SETTABLE_KEYS.join(", ")}; edit ${SETTINGS_FILE} by hand for any other key.` +
        (isRecognisedSettingsKey(key) ? ` Hand-editing \`${key}\` in ${SETTINGS_FILE} is supported.` : ""),
      `key=${key}`,
    );
  }
  const source = resolveSingleSource(projectRoot);
  if (source === "settings") {
    const [section, leaf] = key.split(".") as [string, string];
    writeProjectSettings(projectRoot, { [section]: { [leaf]: value } });
  }
  return `source: ${source}\n`;
}

function runFrontDoor(argv: readonly string[]): number {
  const [verb, ...rest] = argv;
  const projectRoot = rest[rest.length - 1];
  if (
    (verb !== "mode" && verb !== "get" && verb !== "set") ||
    projectRoot === undefined ||
    (verb === "get" && rest.length < 2) ||
    (verb === "set" && rest.length !== 3)
  ) {
    process.stderr.write(
      "usage: project_settings.ts mode <projectRoot> | get <section> <projectRoot> | set <dotted key> <value> <projectRoot>\n",
    );
    return 2;
  }
  try {
    let out: string;
    if (verb === "set") {
      out = runSet(rest[0]!, rest[1]!, projectRoot);
    } else if (verb === "mode") {
      const source = resolveSingleSource(projectRoot);
      const mode =
        source === "settings"
          ? loadSectionFromSettingsFile(projectRoot, "task_tracking").mode
          : (parseTaskTrackingSection(join(projectRoot, "CLAUDE.md")).mode ?? "none");
      out = `mode: ${mode}\nsource: ${source}\n`;
    } else {
      const section = rest[0]!;
      const sections = TOP_KEYS.filter((k) => k !== "schema_version" && k !== "min_dpt_version");
      if (!sections.includes(section as (typeof sections)[number])) {
        throw new SettingsShapeError(
          `\`${section}\` is not a settings section`,
          `get one of: ${sections.join(", ")}.`,
          `verb=get, section=${section}`,
        );
      }
      out = `${JSON.stringify(loadProjectSection(projectRoot, section as keyof ProjectSettings), null, 2)}\n`;
    }
    if (isForeignSettingsFile(projectRoot)) process.stderr.write(`${FOREIGN_NOTE}\n`);
    process.stdout.write(out);
    return 0;
  } catch (e) {
    process.stderr.write(`${errorMessage(e)}\n`);
    return 1;
  }
}

if (import.meta.main) process.exit(runFrontDoor(process.argv.slice(2)));
