// traceability_coverage — STE-906.
//
// Grades one shipped milestone's Traceability Matrix rows against the fix
// commits made after its archive commit. A fix commit is a non-merge commit
// with a `Refs:` line (exact case, at the start of the line) naming an FR of
// the milestone. Each file it added or
// modified must appear in the row of at least one FR it names; otherwise
// that file is a gap, owned by the first named FR that has a row.
//
// The archive commit is the NEWEST commit adding `specs/plan/archive/<M>.md`,
// so a milestone archived, restored and archived again is graded from its
// last archive. Files under `specs/`, `CHANGELOG.md`, deleted files and
// files absent from the graded tree are never required. An FR with no row
// is reported in `unrowed`, not graded.
//
// With no revision, the matrix and the FR files are read from the working
// tree and history ends at HEAD, so a `--write` is seen before it is
// committed. With a revision, everything is read at that revision.
//
// The CLI prints the result and exits 1 on gaps. `--write` merges the gap
// files into their owners' rows; `--rev <sha>` (or `--rev=<sha>`) grades a
// past revision. The CLI takes exactly two positionals, and every argument
// starting with `-` must be one of those three flags: an unknown flag (`-x`
// or `--x`), a missing or a third positional (`<root> <M> <sha>`, a forgotten
// `--rev`), a `--rev` with no value, a root that does not exist or is not a
// directory (checked before the revision, so it is never reported as an
// unresolvable revision), or a revision git cannot resolve to a commit exits
// 2 before grading.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { acPrefix } from "../ac_prefix";
import { parseFrontmatter } from "../frontmatter";
import { findFrRows, HEADING_RE, locateMatrixSection, mergeTraceabilityFiles } from "./append_traceability_row";

export interface TraceabilityGap {
  frId: string;
  file: string;
  /** Full 40-character SHAs, oldest first. */
  commits: string[];
}

export type TraceabilityCoverage =
  | { graded: true; gaps: TraceabilityGap[]; unrowed: string[]; archive: string }
  | { graded: false; reason: string };

function git(root: string, args: string[]): { ok: boolean; out: string } {
  const r = spawnSync("git", ["-c", "core.quotepath=false", ...args], { cwd: root, encoding: "utf-8", env: process.env, maxBuffer: 256 * 1024 * 1024 });
  return { ok: r.status === 0, out: r.stdout ?? "" };
}

/** The archived FR files as `[name, text]`, from the working tree or at `rev`. */
function archivedFrFiles(root: string, rev: string | undefined): Array<[string, string]> {
  if (rev === undefined) {
    const dir = join(root, "specs/frs/archive");
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((n) => n.endsWith(".md"))
      .sort()
      .map((n): [string, string] => [n, readFileSync(join(dir, n), "utf-8")]);
  }
  const ls = git(root, ["ls-tree", "--name-only", `${rev}:specs/frs/archive`]);
  if (!ls.ok) return [];
  const out: Array<[string, string]> = [];
  for (const name of ls.out.split("\n")) {
    if (!name.endsWith(".md")) continue;
    const shown = git(root, ["show", `${rev}:specs/frs/archive/${name}`]);
    if (shown.ok) out.push([name, shown.out]);
  }
  return out;
}

/** The milestone's FR ids: `acPrefix()` of every archived FR whose `milestone:` is M. */
function milestoneFrIds(root: string, rev: string | undefined, milestone: string): string[] {
  const ids: string[] = [];
  for (const [, text] of archivedFrFiles(root, rev)) {
    let fm: Record<string, unknown>;
    try {
      fm = parseFrontmatter(text, { lenient: true });
    } catch {
      continue;
    }
    if (String(fm["milestone"] ?? "").trim() !== milestone) continue;
    try {
      ids.push(acPrefix({ frontmatter: fm }));
    } catch {
      // An FR with neither a tracker id nor a ULID names no prefix.
    }
  }
  return ids;
}

/** The files each FR's rows name, keyed by FR id; an FR with no row is absent. */
function rowFiles(requirements: string, frIds: string[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const id of frIds) {
    const found = findFrRows(requirements, id);
    if (found && found.rows.length > 0) out.set(id, found.files);
  }
  return out;
}

export async function traceabilityGaps(
  root: string,
  milestone: string,
  rev?: string,
): Promise<TraceabilityCoverage> {
  const end = rev ?? "HEAD";
  if (git(root, ["rev-parse", "--is-shallow-repository"]).out.trim() === "true") {
    return { graded: false, reason: "shallow-history" };
  }
  const top = git(root, ["rev-parse", "--show-toplevel"]);
  if (!top.ok || realpathSync(top.out.trim()) !== realpathSync(root)) {
    return { graded: false, reason: "not-repo-root" };
  }

  const planPath = `specs/plan/archive/${milestone}.md`;
  const adds = git(root, ["log", "--no-renames", "--diff-filter=A", "--format=%H", end, "--", planPath]);
  if (!adds.ok) return { graded: false, reason: `git log failed for ${planPath}` };
  const archiveCommit = adds.out.split("\n").find((l) => l.trim().length > 0)?.trim();
  if (!archiveCommit) return { graded: false, reason: "no-archive-commit" };

  const frIds = milestoneFrIds(root, rev, milestone);
  if (frIds.length === 0) return { graded: false, reason: "no-milestone-frs" };
  const reqPath = join(root, "specs/requirements.md");
  let reqText: string;
  if (rev === undefined) {
    if (!existsSync(reqPath)) return { graded: false, reason: "no-requirements-file" };
    reqText = readFileSync(reqPath, "utf-8");
  } else {
    const req = git(root, ["show", `${rev}:specs/requirements.md`]);
    if (!req.ok) return { graded: false, reason: "no-requirements-file" };
    reqText = req.out;
  }
  if (!HEADING_RE.test(reqText) || locateMatrixSection(reqText) === null) {
    return { graded: false, reason: "no-matrix-heading" };
  }
  const rows = rowFiles(reqText, frIds);

  const log = git(root, [
    "log",
    "--reverse",
    "--no-merges",
    "--no-renames",
    "--name-status",
    "--format=%x1e%H%x1f%B%x1d",
    `${archiveCommit}..${end}`,
    "--",
  ]);
  if (!log.ok) return { graded: false, reason: `git log failed for ${archiveCommit}..${end}` };

  const tree = git(root, ["ls-tree", "-r", "--name-only", end]);
  if (!tree.ok) return { graded: false, reason: "git ls-tree failed" };
  const inTree = new Set(tree.out.split("\n").filter((l) => l.length > 0));

  const gapMap = new Map<string, TraceabilityGap>();
  for (const record of log.out.split("\x1e")) {
    if (record.trim().length === 0) continue;
    const sep = record.indexOf("\x1f");
    const end = record.indexOf("\x1d");
    if (sep < 0 || end < 0) continue;
    const sha = record.slice(0, sep).trim();
    const body = record.slice(sep + 1, end);
    const files = record
      .slice(end + 1)
      .split("\n")
      .map((l) => l.split("\t"))
      .filter((p) => p.length >= 2)
      // Never required: a deleted file, specs/, CHANGELOG.md, a file not in the graded tree.
      .filter((p) => !p[0]!.startsWith("D"))
      .map((p) => p[p.length - 1]!)
      .filter((f) => !f.startsWith("specs/") && f !== "CHANGELOG.md" && inTree.has(f));

    const named: string[] = [];
    for (const line of body.split("\n")) {
      const m = /^Refs:[ \t]*(.*)$/.exec(line.replace(/\r$/, ""));
      if (!m) continue;
      for (const tok of m[1]!.split(/[\s,]+/)) {
        if (frIds.includes(tok) && !named.includes(tok)) named.push(tok);
      }
    }
    if (named.length === 0) continue;
    const owner = named.find((id) => rows.has(id));
    if (owner === undefined) continue;
    // A file is covered when ANY named FR's row lists it.
    const listed = (file: string): boolean => named.some((id) => rows.get(id)?.has(file) ?? false);
    for (const file of files) {
      if (listed(file)) continue;
      const key = `${owner}\0${file}`;
      const gap = gapMap.get(key) ?? { frId: owner, file, commits: [] };
      if (!gap.commits.includes(sha)) gap.commits.push(sha);
      gapMap.set(key, gap);
    }
  }
  // Every milestone FR with no row, whether or not a commit names it.
  const unrowed = frIds.filter((id) => !rows.has(id)).sort();
  return { graded: true, gaps: [...gapMap.values()], unrowed, archive: archiveCommit };
}

if (import.meta.main) {
  function usageError(message: string): never {
    process.stderr.write(`${message}\n`);
    process.exit(2);
  }
  const args = process.argv.slice(2);
  let write = false;
  let revGiven = false;
  let rev: string | undefined;
  let unknownFlag = false;
  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--write") write = true;
    else if (a === "--rev") {
      revGiven = true;
      rev = args[++i];
    } else if (a.startsWith("--rev=")) {
      revGiven = true;
      rev = a.slice("--rev=".length);
    } else if (a.startsWith("-")) unknownFlag = true;
    else positional.push(a);
  }
  const [root, milestone] = positional;
  if (positional.length !== 2 || !root || !milestone || unknownFlag || (revGiven && (!rev || rev.startsWith("-")))) {
    usageError("usage: traceability_coverage.ts <root> <milestone> [--rev <sha>] [--write]");
  }
  if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
    usageError(`traceability_coverage.ts: root ${root} is not a directory`);
  }
  if (rev !== undefined && !git(root, ["rev-parse", "--verify", "--quiet", `${rev}^{commit}`]).ok) {
    usageError(`traceability_coverage.ts: --rev ${rev} does not name a commit git can resolve`);
  }
  if (rev !== undefined && write) {
    process.stderr.write(
      "/ship-milestone: --write edits the working tree's specs/requirements.md, so it cannot grade a past revision\n" +
        "Remedy: run without --rev to write the missing files, or without --write to grade the revision\n" +
        `Context: milestone=${milestone}, rev=${rev}, skill=ship-milestone\n`,
    );
    process.exit(1);
  }
  let r = await traceabilityGaps(root, milestone, rev);
  if (r.graded && write && r.gaps.length > 0) {
    for (const gap of r.gaps) mergeTraceabilityFiles(root, gap.frId, [gap.file]);
    r = await traceabilityGaps(root, milestone);
  }
  if (!r.graded) {
    process.stdout.write(`traceability: not graded (${r.reason})\n`);
    process.exit(0);
  }
  if (r.unrowed.length > 0) {
    process.stdout.write(`traceability: no row for ${[...r.unrowed].sort().join(", ")} (not graded)\n`);
  }
  if (r.gaps.length > 0) {
    const named = r.gaps.map((g) => `${g.frId} ${g.file} (${g.commits.map((c) => c.slice(0, 8)).join(", ")})`).join("; ");
    process.stderr.write(
      `/ship-milestone: traceability rows miss fix-round files: ${named}\n` +
        `Remedy: run traceability_coverage.ts <root> ${milestone} --write, then commit specs/requirements.md alone and re-run /ship-milestone\n` +
        `Context: milestone=${milestone}, archive=${r.archive.slice(0, 8)}, gaps=${r.gaps.length}, skill=ship-milestone\n`,
    );
    process.exit(1);
  }
  process.stdout.write("traceability: complete\n");
  process.exit(0);
}
