// STE-979 — the FR that a typed id names. Every `--fr` of the best-practices
// commands is looked up here.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { parseFrontmatter } from "./frontmatter";
import { loadProjectSection } from "./project_settings";
import { findFRPathByTrackerRef } from "./resolve";

/** The FR files of a folder; none when it is not there. */
function frFiles(dir: string): string[] {
  try {
    return readdirSync(dir)
      .filter((name) => name.endsWith(".md") && statSync(join(dir, name), { throwIfNoEntry: false })?.isFile())
      .sort();
  } catch {
    return [];
  }
}

/** True when the FR's `id:` line is the typed id, whole or in its short form. */
function namedBy(path: string, typed: string): boolean {
  const { id } = parseFrontmatter(readFileSync(path, "utf8"), { lenient: true });
  return typeof id === "string" && (id === typed || (/^fr_[0-9A-Z]{26}$/.test(id) && id.slice(23) === typed));
}

/**
 * The name of the FR's file, without `.md`; null when no FR has that id. A
 * tracker project is searched by tracker id, any other by the `id:` line.
 */
export async function findFrName(root: string, typed: string, { includeArchive = false } = {}): Promise<string | null> {
  const specs = join(root, "specs");
  const mode = loadProjectSection(root, "task_tracking").mode ?? "none";
  if (mode !== "none") {
    const path = await findFRPathByTrackerRef(specs, mode, typed, { includeArchive });
    return path === null ? null : basename(path, ".md");
  }
  for (const dir of [join(specs, "frs"), ...(includeArchive ? [join(specs, "frs", "archive")] : [])]) {
    const found = frFiles(dir).find((name) => namedBy(join(dir, name), typed));
    if (found !== undefined) return basename(found, ".md");
  }
  return null;
}
