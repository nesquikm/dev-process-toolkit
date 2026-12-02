/**
 * STE-900 — the effective trunk-ok commit types for a project root.
 *
 * Reads `branching.trunk_ok_types` through the settings loader. Any refusal
 * (a malformed `branching` section, a `min_dpt_version` above the running
 * toolkit, any other loader error) falls back to the stricter default `[ci]`,
 * never a wider list, and carries a one-line note naming the refusal.
 *
 * CLI: `bun run trunk_ok.ts <root>` prints `trunk_ok_types: <comma list>`,
 * `source: settings|default` and, on a refusal, a `note:` line (also on
 * stderr). Exits 2 without a root argument.
 */
import { isForeignSettingsFile, loadProjectSection, settingsSectionValue } from "./project_settings";

/**
 * The gate's default, `TRUNK_OK_TYPES` in require_committable_branch.ts, spelled
 * as a literal: importing that module here would make module_reachability count
 * the gate as runnable through this CLI, which it is not.
 */
export const DEFAULT_TRUNK_OK_TYPES: readonly string[] = ["ci"];

export interface TrunkOkTypes {
  types: string[];
  source: "settings" | "default";
  note?: string;
}

function declaresTrunkOkTypes(root: string): boolean {
  // A foreign specs/settings.yaml is not ours: the loader ignores it, so it declares nothing.
  if (isForeignSettingsFile(root)) return false;
  const branching = settingsSectionValue(root, "branching")?.value;
  return typeof branching === "object" && branching !== null && "trunk_ok_types" in branching;
}

export function readTrunkOkTypes(root: string): TrunkOkTypes {
  try {
    const types = loadProjectSection(root, "branching").trunk_ok_types;
    if (declaresTrunkOkTypes(root)) return { types: [...types], source: "settings" };
    return { types: [...DEFAULT_TRUNK_OK_TYPES], source: "default" };
  } catch (err) {
    const first = (err instanceof Error ? err.message : String(err)).split("\n")[0];
    return { types: [...DEFAULT_TRUNK_OK_TYPES], source: "default", note: `settings refused, using the default [${DEFAULT_TRUNK_OK_TYPES.join(", ")}]: ${first}` };
  }
}

export function runTrunkOk(argv: string[]): number {
  const root = argv[0];
  if (!root) {
    process.stderr.write("usage: trunk_ok.ts <project-root>\n");
    return 2;
  }
  const r = readTrunkOkTypes(root);
  process.stdout.write(`trunk_ok_types: ${r.types.join(",")}\nsource: ${r.source}\n`);
  if (r.note) {
    process.stdout.write(`note: ${r.note}\n`);
    process.stderr.write(`note: ${r.note}\n`);
  }
  return 0;
}

if (import.meta.main) process.exit(runTrunkOk(process.argv.slice(2)));
