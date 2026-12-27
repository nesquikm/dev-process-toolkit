// STE-971 — which plugin roots a reader trusts as "this front door".
//
// The door stamp a receipt carries (the door's manifest version and the sha256 of
// gate_receipt.ts) catches a door edited or reinstalled between the gate and the
// commit. It is NOT protection against forgery: the script that ran writes it.
//
// The reader's own root, plus each `installPath` Claude Code's plugin registry
// records for this plugin. The registry is found from the own root's cache
// layout: `<plugins>/cache/<marketplace>/dev-process-toolkit/<version>` gives
// `<plugins>/installed_plugins.json` and its key `dev-process-toolkit@<marketplace>`.
// The receipt's door stamp (version and digest of gate_receipt.ts) catches a door
// edited or reinstalled between the gate and the commit. It is NOT protection
// against forgery: the script that ran writes it.
//
// Anything else (missing, unreadable, not JSON, another format version, an own
// root outside the cache layout) leaves the own root only.

import { readFileSync, realpathSync } from "node:fs";
import { basename, dirname } from "node:path";

const PLUGIN_NAME = "dev-process-toolkit";
const REGISTRY_FORMAT_VERSION = 2;

/** The plugin roots trusted by a reader whose own root is `ownRoot`: own root first, then the registry's. */
export function trustedPluginRoots(ownRoot: string): string[] {
  const roots = [ownRoot];
  // <plugins>/cache/<marketplace>/<plugin>/<version>
  const pluginDir = dirname(ownRoot);
  const marketDir = dirname(pluginDir);
  const cacheDir = dirname(marketDir);
  if (basename(pluginDir) !== PLUGIN_NAME || basename(cacheDir) !== "cache") return roots;
  const key = `${PLUGIN_NAME}@${basename(marketDir)}`;
  try {
    const registry: unknown = JSON.parse(readFileSync(`${dirname(cacheDir)}/installed_plugins.json`, "utf-8"));
    if (typeof registry !== "object" || registry === null) return roots;
    const { version, plugins } = registry as { version?: unknown; plugins?: unknown };
    if (version !== REGISTRY_FORMAT_VERSION || typeof plugins !== "object" || plugins === null) return roots;
    const entries = (plugins as Record<string, unknown>)[key];
    if (!Array.isArray(entries)) return roots;
    for (const e of entries) {
      const p = (e as { installPath?: unknown } | null)?.installPath;
      if (typeof p === "string" && p.startsWith("/") && !roots.includes(p)) roots.push(p);
    }
  } catch {
    return [ownRoot];
  }
  return roots;
}

const realOr = (p: string): string => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};

/**
 * STE-971 — the spellings a trusted root is accepted in: its realpath, the registry's `installPath`
 * string (and the own root as the reader was handed it), and `CLAUDE_PLUGIN_ROOT` when it is set and
 * names one of the roots. Never a symlink outside those: a link into a trusted root is not followed.
 */
export function trustedRootSpellings(ownRoot: string, env: Record<string, string | undefined> = process.env): Set<string> {
  const roots = trustedPluginRoots(ownRoot);
  const spellings = new Set<string>();
  for (const r of roots) {
    spellings.add(r);
    spellings.add(realOr(r));
  }
  const fromEnv = env.CLAUDE_PLUGIN_ROOT;
  if (typeof fromEnv === "string" && fromEnv.startsWith("/") && roots.some((r) => realOr(r) === realOr(fromEnv))) spellings.add(fromEnv);
  return spellings;
}
