// STE-964 — /setup offers to record a test command only where detection cannot be right.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { checkTrunkOkTypes, loadProjectSettings, settingsKeyPathLine, settingsSectionValue } from "../project_settings";
import { compareSemver } from "../migrations/coverage";
import { writeProjectSettings } from "../project_settings_writer";
import { detectStackLayout } from "../stack_layout";

const SKIPPED_DIRS = new Set([".venv", "venv", "node_modules"]);
const MAX_DEPTH = 3;
const MIN_SUBPROJECTS = 2;
/** The offer's documented default (STE-900). A literal on purpose: /setup never reads the effective trunk-OK list. */
const TRUNK_OK_OFFER_DEFAULT: readonly string[] = ["ci"];

function declaresUvWorkspace(pyproject: string): boolean {
  let text: string;
  try {
    text = readFileSync(pyproject, "utf8");
  } catch {
    return false;
  }
  try {
    const doc = Bun.TOML.parse(text) as Record<string, any>;
    return doc.tool?.uv?.workspace !== undefined;
  } catch {
    return false; // an unreadable manifest declares nothing
  }
}

function countSubprojects(dir: string, depth: number): number {
  let n = 0;
  let entries: import("node:fs").Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith(".") || SKIPPED_DIRS.has(e.name)) continue;
    const sub = join(dir, e.name);
    if (existsSync(join(sub, "pyproject.toml"))) n++;
    if (depth < MAX_DEPTH) n += countSubprojects(sub, depth + 1);
  }
  return n;
}

/** True when the pytest stack cannot be detected correctly: a multi-project tree that is not a uv workspace. */
export function detectionCannotBeRight(projectRoot: string): boolean {
  if (detectStackLayout(projectRoot)?.id !== "pytest") return false;
  if (declaresUvWorkspace(join(projectRoot, "pyproject.toml"))) return false;
  return countSubprojects(projectRoot, 1) >= MIN_SUBPROJECTS;
}

/**
 * AC-STE-964.8: the `min_dpt_version` update that goes into the SAME write as a key first read by
 * `firstVersion` — the key's version when the declared floor is lower, else nothing (never lowered).
 * Reads the file through the loader, so a file the loader refuses (no floor) is refused here too.
 */
function floorFor(projectRoot: string, firstVersion: string): { min_dpt_version?: string } {
  const floor = loadProjectSettings(projectRoot).settings.min_dpt_version;
  if (floor === undefined) return {};
  return (compareSemver(floor, firstVersion) ?? 0) < 0 ? { min_dpt_version: firstVersion } : {};
}

/**
 * AC-STE-964.9: a value `section.key` already recorded in specs/settings.yaml, rendered for the
 * refusal, with where to change it — or null when the file records none. Read from the file itself,
 * never from the loader, which fills in defaults.
 */
function recordedValue(projectRoot: string, section: string, key: string, render: (v: unknown) => string): string | null {
  const raw = settingsSectionValue(projectRoot, section)?.value;
  if (raw === null || typeof raw !== "object" || !(key in (raw as Record<string, unknown>))) return null;
  const line = settingsKeyPathLine(projectRoot, `${section}.${key}`);
  const where = line === null ? "specs/settings.yaml" : `specs/settings.yaml:${line}`;
  return `\`${section}.${key}\` is already recorded as ${render((raw as Record<string, unknown>)[key])} at ${where}; change it there by hand, /setup does not replace it.`;
}

export interface TestCommandEntry {
  stack: string;
  command: string[];
}

/** An argv element that is absolute, home-relative or drive-lettered is not portable across checkouts. */
function isNonRelativeArg(arg: string): boolean {
  return arg.startsWith("/") || arg.startsWith("~") || /^[A-Za-z]:/.test(arg);
}

/** Record `verification.test_commands`; throws before writing when any argv element is not relative. */
export function recordTestCommands(projectRoot: string, entries: TestCommandEntry[]): void {
  for (const entry of entries) {
    const bad = entry.command.find(isNonRelativeArg);
    if (bad !== undefined) {
      throw new Error(`verification.test_commands: argv element "${bad}" is not relative; record a relative command such as "uv run --directory <dir> pytest"`);
    }
  }
  const recorded = recordedValue(projectRoot, "verification", "test_commands", (v) =>
    Array.isArray(v) && v.length === 0 ? "[]" : Array.isArray(v) ? v.map((e) => (Array.isArray((e as { command?: unknown })?.command) ? (e as { command: string[] }).command.join(" ") : JSON.stringify(e))).join("; ") : JSON.stringify(v));
  if (recorded !== null) throw new Error(recorded);
  // `verification.test_commands` is first read by 3.4.0 (STE-730).
  const floor = floorFor(projectRoot, "3.4.0");
  writeProjectSettings(projectRoot, { ...floor, verification: { test_commands: entries.map((e) => ({ stack: e.stack, command: [...e.command] })) } });
}

/** Record `branching.trunk_ok_types`; the default `[ci]` writes nothing, an invalid list is refused (never thrown) and nothing is written. */
export function recordTrunkOkTypes(projectRoot: string, types: string[]): { ok: true } | { ok: false; reason: string } {
  try {
    checkTrunkOkTypes(types);
  } catch (err) {
    return { ok: false, reason: (err instanceof Error ? err.message : String(err)).split("\n")[0] };
  }
  // A recorded list is refused before the default no-op, so a `[ci]` answer never hides it.
  const recorded = recordedValue(projectRoot, "branching", "trunk_ok_types", (v) => (Array.isArray(v) ? `[${v.join(", ")}]` : JSON.stringify(v)));
  if (recorded !== null) return { ok: false, reason: recorded };
  if (types.length === TRUNK_OK_OFFER_DEFAULT.length && types.every((t, i) => t === TRUNK_OK_OFFER_DEFAULT[i])) return { ok: true };
  // `branching.trunk_ok_types` is first read by 3.15.0 (STE-900).
  // A refusal from the loader or the writer (a foreign file, a both-homes tree) is returned, never thrown.
  try {
    writeProjectSettings(projectRoot, { ...floorFor(projectRoot, "3.15.0"), branching: { trunk_ok_types: [...types] } });
  } catch (err) {
    return { ok: false, reason: (err instanceof Error ? err.message : String(err)).split("\n")[0] };
  }
  return { ok: true };
}
