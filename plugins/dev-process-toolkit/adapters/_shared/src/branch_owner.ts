// STE-970 — which FRs a git branch belongs to.

import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { acPrefix } from "./ac_prefix";
import { parseFrontmatter } from "./frontmatter";
import { loadProjectSection } from "./project_settings";
import { runGit } from "./run_git";
import { LINEAR_TEAM_KEY } from "./tracker_answer";

const JIRA_PROJECT_KEY = /^[A-Za-z][A-Za-z0-9_]*$/;
const FR_DIRS = ["specs/frs", "specs/frs/archive"];

/** The id stands between non-letters and non-digits, or at an end of the name. */
const wholePart = (id: string): string => `(?<![\\p{L}\\p{N}])${id}(?![\\p{L}\\p{N}])`;
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A markdown file under `specs/frs`; `read` is called only when its name could own a branch. */
interface Candidate {
  stem: string;
  read: () => string;
}

const candidates = (paths: string[], read: (path: string) => string): Candidate[] =>
  paths.filter((p) => p.endsWith(".md")).map((p) => ({ stem: basename(p, ".md"), read: () => read(p) }));

/**
 * An FR file states its identity in the frontmatter; `README.md` and friends state
 * none and own nothing. The name alone can't tell: `README` has the shape of a local id.
 */
function isFR(file: Candidate): boolean {
  try {
    return acPrefix({ frontmatter: parseFrontmatter(file.read()) }) !== "";
  } catch {
    return false;
  }
}

/** The tracker mode and the project's own id prefix. Never throws. */
function tracker(projectRoot: string): { mode?: string; prefix?: string } {
  let mode: string | undefined;
  try {
    const settings = loadProjectSection(projectRoot, "task_tracking");
    mode = settings.mode;
    const prefixOf = (key: "team" | "project", shape: RegExp): string | undefined => {
      const value = (settings[mode!] as Record<string, unknown> | undefined)?.[key];
      return typeof value === "string" && shape.test(value.trim()) ? value.trim() : undefined;
    };
    if (mode === "linear") return { mode, prefix: prefixOf("team", LINEAR_TEAM_KEY) };
    if (mode === "jira") return { mode, prefix: prefixOf("project", JIRA_PROJECT_KEY) };
  } catch {
    // unreadable: no own prefix
  }
  return { mode };
}

function checkoutFiles(root: string): Candidate[] {
  return FR_DIRS.flatMap((dir) => {
    try {
      return candidates(readdirSync(join(root, dir)), (name) => readFileSync(join(root, dir, name), "utf-8"));
    } catch {
      return [];
    }
  });
}

/** Files committed on the branch; none on any git failure. */
function branchFiles(root: string, branch: string): Candidate[] {
  try {
    const args = ["ls-tree", "-z", "--name-only", `refs/heads/${branch}`, ...FR_DIRS.map((d) => `${d}/`)];
    const run = runGit(root, args, { timeoutMs: 10_000 });
    if (run.error || run.status !== 0) return [];
    return candidates(run.stdout.toString("utf-8").split("\0"), (path) => {
      const blob = runGit(root, ["cat-file", "blob", `refs/heads/${branch}:${path}`], { timeoutMs: 10_000 });
      return blob.error || blob.status !== 0 ? "" : blob.stdout.toString("utf-8");
    });
  } catch {
    return [];
  }
}

/**
 * The id as its FR file writes it, in whatever case it was given: the file's name, else
 * upper case for an id with the project's own prefix, else unchanged.
 */
export function frIdAsWritten(projectRoot: string, id: string): string {
  const wanted = id.toUpperCase();
  const file = checkoutFiles(projectRoot).find(({ stem }) => stem.toUpperCase() === wanted);
  if (file) return file.stem;
  const { prefix } = tracker(projectRoot);
  return prefix && new RegExp(`^${escape(prefix)}-[0-9]+$`, "iu").test(id) ? wanted : id;
}

export function branchOwners(projectRoot: string): (branch: string) => string[] {
  const { mode, prefix } = tracker(projectRoot);
  const files = checkoutFiles(projectRoot);
  const seen = new Map<string, string[]>();

  const find = (branch: string): string[] => {
    if (branch === "") return [];
    // keyed in upper case, so one id is given once; an FR file's own spelling wins
    const found = new Map<string, string>();
    if (prefix) {
      for (const [id] of branch.matchAll(new RegExp(wholePart(`${escape(prefix)}-[0-9]+`), "giu"))) {
        found.set(id.toUpperCase(), id.toUpperCase());
      }
    }
    const named = mode === "none" ? [...files, ...branchFiles(projectRoot, branch)] : files;
    for (const file of named) {
      const { stem } = file;
      if (found.get(stem.toUpperCase()) === stem) continue;
      if (new RegExp(wholePart(escape(stem)), "iu").test(branch) && isFR(file)) found.set(stem.toUpperCase(), stem);
    }
    return [...found.values()];
  };

  return (branch) => {
    let owners = seen.get(branch);
    if (!owners) seen.set(branch, (owners = find(branch)));
    return [...owners];
  };
}
