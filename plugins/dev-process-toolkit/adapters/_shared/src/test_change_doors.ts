// STE-942 — the wiring door: a wiring-only test edit commits on a recorded
// wiring claim. Pure grader plus one async gatherer of git's name-status.

import { buildLayoutPredicates, type StackPathLayout } from "./stack_layout";

export const WIRING_MARKER = "dpt-wiring-change:";
export const RETIRED_MARKER = "dpt-test-retired:";
export const MUTATION_MARKER = "dpt-mutation-proof:";

export interface DoorFacts {
  /** git's name-status letter for the staged path: M | R | A | D. */
  status: string;
  /** In the stack's test tree, but not named like a test. */
  helper: boolean;
}

export interface DoorGrade {
  named: boolean;
  ok: boolean;
  reason: string | null;
}

/** The door status of a staged path: git's letter, or "?" when the map lacks it (never a default "M"). */
export function doorStatus(status: ReadonlyMap<string, string>, path: string): string {
  return status.get(path) ?? "?";
}

const COUNT_RE = /^(\d+)\/(\d+)$/;

export function claimTokens(claimText: string): string[] {
  return claimText.split(/[\s`]+/).filter((t) => t.length > 0);
}

function tokenValue(tokens: string[], key: string): string | null {
  const hit = tokens.find((t) => t.startsWith(`${key}=`));
  return hit === undefined ? null : hit.slice(key.length + 1);
}

/**
 * Grade one staged path against one wiring claim's text (the bounded text after
 * the marker, `repo=` already stripped). The path counts only as a whole token.
 */
export function gradeWiringClaim(claimText: string, path: string, facts: DoorFacts): DoorGrade {
  const tokens = claimTokens(claimText);
  if (!tokens.includes(path)) return { named: false, ok: false, reason: null };
  const fail = (reason: string): DoorGrade => ({ named: true, ok: false, reason });
  if (facts.status === "D") return fail("a deleted test path is never wiring");
  if (facts.status === "A" && !facts.helper) return fail("an added path named like a test is a new test file, not wiring");
  if (facts.status !== "M" && facts.status !== "R" && facts.status !== "A") {
    return fail(`git reports status ${facts.status}, which is not wiring`);
  }
  const before = tokenValue(tokens, "before");
  const after = tokenValue(tokens, "after");
  if (before === null || after === null) {
    return fail(`the ${before === null ? "before" : "after"}=<passed>/<collected> token is missing`);
  }
  const b = COUNT_RE.exec(before);
  const a = COUNT_RE.exec(after);
  if (b === null || a === null) return fail("before and after must each read <passed>/<collected>");
  if (before !== after) return fail(`before=${before} and after=${after} differ`);
  const passed = Number(b[1]);
  const collected = Number(b[2]);
  if (collected === 0) return fail("zero tests collected");
  if (passed !== collected) return fail(`passed ${passed} is below collected ${collected}`);
  return { named: true, ok: true, reason: null };
}

/**
 * STE-943 — grade one staged path against one retirement claim's text. A deleted
 * path passes when EVERY `for=` path is staged and none is a path the claim
 * itself covers: one unstaged entry in the list is a replacement that is not in
 * this commit, so the claim does not stand.
 */
export function gradeRetiredClaim(claimText: string, path: string, facts: { status: string; removalsOnly?: boolean }, staged: ReadonlySet<string>, ctx: { retiredAll?: ReadonlySet<string>; isCode?: (p: string) => boolean } = {}): DoorGrade {
  const tokens = claimTokens(claimText);
  if (!tokens.includes(path)) return { named: false, ok: false, reason: null };
  const fail = (reason: string): DoorGrade => ({ named: true, ok: false, reason });
  if (facts.status === "A") return fail("it is an added test file, not a deletion or a trimmed file");
  if (facts.status !== "D" && facts.status !== "M") return fail(`git reports status ${facts.status}, not a deletion or a trimmed file`);
  if (facts.status === "M" && facts.removalsOnly !== true) return fail("the diff is not removals-only (it adds a line or is binary)");
  const forValue = tokenValue(tokens, "for");
  if (forValue === null || forValue === "") return fail("the for=<path> token is missing");
  const covered = new Set(tokens.filter((t) => !t.startsWith("for=") && !t.startsWith("repo=")));
  const targets = forValue.split(",").filter((t) => t.length > 0);
  if (targets.length === 0) return fail("the for=<path> token is missing");
  if (targets.some((t) => covered.has(t))) {
    return fail("for= names a path the claim itself covers; every for= path must be a staged path outside the claim");
  }
  const notStaged = targets.filter((t) => !covered.has(t) && !staged.has(t));
  if (notStaged.length > 0) {
    return fail(`a for= path is not staged (unstaged or absent): ${notStaged.join(", ")}`);
  }
  const retiredElsewhere = targets.filter((t) => ctx.retiredAll?.has(t));
  if (retiredElsewhere.length > 0) {
    return fail(`a for= path is itself retired by a retired-test line in this commit: ${retiredElsewhere.join(", ")}`);
  }
  const notCode = ctx.isCode ? targets.filter((t) => !ctx.isCode!(t)) : [];
  if (notCode.length > 0) {
    return fail(`a for= path is neither a source file nor a test of the stack: ${notCode.join(", ")}`);
  }
  return { named: true, ok: true, reason: null };
}

/**
 * STE-948 — whether a path is named like a test of the stack: its test name
 * patterns, or, on a stack with none (Cargo), any path in its test tree, since
 * such a stack has no helpers.
 */
export function testNamePredicate(layout: StackPathLayout): (p: string) => boolean {
  if (layout.testGlobs.length === 0) return buildLayoutPredicates(layout).isTest;
  return buildLayoutPredicates({ ...layout, testDirs: [] }).isTest;
}

type NameStatusEntry = { letter: string; path: string; old?: string };

/** `git diff --cached --name-status -M -z` parsed; `null` when git could not answer. */
async function readStagedNameStatus(repoRoot: string): Promise<NameStatusEntry[] | null> {
  try {
    const proc = Bun.spawn(["git", "diff", "--cached", "--name-status", "-M", "-z"], {
      cwd: repoRoot,
      stdout: "pipe",
      stderr: "ignore",
    });
    const out = await new Response(proc.stdout).text();
    if ((await proc.exited) !== 0) return null;
    const parts = out.split("\0");
    const entries: NameStatusEntry[] = [];
    for (let i = 0; i < parts.length; i++) {
      const code = parts[i]!;
      if (code === "") continue;
      const letter = code[0]!;
      if (letter === "R" || letter === "C") {
        const old = parts[i + 1];
        const next = parts[i + 2];
        if (next === undefined || old === undefined) break;
        entries.push({ letter, path: next, old });
        i += 2;
      } else {
        const p = parts[i + 1];
        if (p === undefined) break;
        entries.push({ letter, path: p });
        i += 1;
      }
    }
    return entries;
  } catch {
    return null;
  }
}

/**
 * The staged set's name-status in `repoRoot`, renames keyed by the NEW path with
 * letter "R" only when both paths are test names (STE-948): any other rename is
 * the new path added and the old path deleted. `null` when git could not answer
 * (not a repository, no git).
 */
export async function gatherStagedStatus(repoRoot: string, isTestName: (p: string) => boolean = () => true): Promise<Map<string, string> | null> {
  const entries = await readStagedNameStatus(repoRoot);
  if (entries === null) return null;
  const map = new Map<string, string>();
  for (const e of entries) {
    if (e.letter === "C") {
      // A copy leaves its source in place: the new path is an addition.
      map.set(e.path, "A");
    } else if (e.letter === "R") {
      map.set(e.path, isTestName(e.old!) && isTestName(e.path) ? "R" : "A");
      if (!map.has(e.old!)) map.set(e.old!, "D");
    } else {
      map.set(e.path, e.letter);
    }
  }
  return map;
}

/**
 * STE-948 — the old path of every staged rename from a test name to a path
 * that is not one. `git diff --cached --name-only` lists only the new path, so
 * the hook adds these to the staged list: the old test is a deletion to grade.
 * `null` when git could not answer.
 */
export async function testsRenamedAway(repoRoot: string, isTestName: (p: string) => boolean): Promise<string[] | null> {
  const entries = await readStagedNameStatus(repoRoot);
  if (entries === null) return null;
  return entries.filter((e) => e.letter === "R" && isTestName(e.old!) && !isTestName(e.path)).map((e) => e.old!);
}

/**
 * STE-943 — per staged path, whether the staged diff is removals-only: no added
 * line and not binary. `null` when git could not answer.
 */
export async function gatherRemovalsOnly(repoRoot: string): Promise<Map<string, boolean> | null> {
  try {
    const proc = Bun.spawn(["git", "diff", "--cached", "--numstat", "--no-renames", "-z"], {
      cwd: repoRoot,
      stdout: "pipe",
      stderr: "ignore",
    });
    const out = await new Response(proc.stdout).text();
    if ((await proc.exited) !== 0) return null;
    const map = new Map<string, boolean>();
    for (const rec of out.split("\0")) {
      if (rec === "") continue;
      const m = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(rec);
      if (m === null) continue;
      map.set(m[3]!, m[1] === "0");
    }
    return map;
  } catch {
    return null;
  }
}

export interface MutatedFacts {
  /** Tracked at HEAD. */
  tracked: boolean;
  /** Any change to it in the index (git diff --cached). */
  staged: boolean;
  /** Any unstaged change in the working tree. */
  dirty: boolean;
  /** Marked assume-unchanged or skip-worktree, so git diff cannot see its working-tree state. */
  hidden: boolean;
  isTest: boolean;
  isSource: boolean;
}

export type MutatedPathFacts = Pick<MutatedFacts, "tracked" | "staged" | "dirty" | "hidden">;

/**
 * STE-944 — grade one staged path against one mutation claim's text. The path
 * passes when it is added or modified and every `mutated=` file is a clean,
 * tracked, unstaged source file.
 */
export function gradeMutationClaim(claimText: string, path: string, status: string, mutated: ReadonlyMap<string, MutatedFacts>): DoorGrade {
  const tokens = claimTokens(claimText);
  if (!tokens.includes(path)) return { named: false, ok: false, reason: null };
  const fail = (reason: string): DoorGrade => ({ named: true, ok: false, reason });
  if (status === "D") return fail("a deleted test path is never a mutation-proved strengthening");
  if (status !== "A" && status !== "M" && status !== "R") return fail(`git reports status ${status}, not an added or modified test`);
  const value = tokenValue(tokens, "mutated");
  if (value === null || value === "") return fail("the mutated=<source path> token is missing");
  for (const m of value.split(",").filter((t) => t.length > 0)) {
    const f = mutated.get(m);
    if (f === undefined || !f.tracked) return fail(`mutated=${m} is not tracked at HEAD`);
    if (f.isTest) return fail(`mutated=${m} is a test file, not a source file`);
    if (!f.isSource) return fail(`mutated=${m} is not a source file of the stack`);
    if (f.staged) return fail(`mutated=${m} is staged in this commit (index differs from HEAD)`);
    if (f.hidden) return fail(`mutated=${m} is marked assume-unchanged or skip-worktree, so git cannot see its working-tree state`);
    if (f.dirty) return fail(`mutated=${m} has an unstaged change in the working tree`);
  }
  return { named: true, ok: true, reason: null };
}

/** The `mutated=` paths of a claim's text. */
export function mutatedPaths(claimText: string): string[] {
  const v = tokenValue(claimTokens(claimText), "mutated");
  return v === null ? [] : v.split(",").filter((t) => t.length > 0);
}

async function gitLines(repoRoot: string, args: string[]): Promise<string[] | null> {
  try {
    const proc = Bun.spawn(["git", ...args], { cwd: repoRoot, stdout: "pipe", stderr: "ignore" });
    const out = await new Response(proc.stdout).text();
    if ((await proc.exited) !== 0) return null;
    return out.split("\0").filter((x) => x !== "");
  } catch {
    return null;
  }
}

/**
 * STE-944 — for each path: tracked at HEAD, changed in the index, changed in the
 * working tree. Path-level facts only; `isTest` / `isSource` are the caller's.
 */
export async function gatherMutatedFacts(
  repoRoot: string,
  paths: readonly string[],
): Promise<Map<string, MutatedPathFacts> | null> {
  const out = new Map<string, MutatedPathFacts>();
  if (paths.length === 0) return out;
  const tracked = await gitLines(repoRoot, ["ls-tree", "-r", "--name-only", "-z", "HEAD", "--", ...paths]);
  const staged = await gitLines(repoRoot, ["diff", "--cached", "--name-only", "--no-renames", "-z", "--", ...paths]);
  const dirty = await gitLines(repoRoot, ["diff", "--name-only", "--no-renames", "-z", "--", ...paths]);
  const flagged = await gitLines(repoRoot, ["ls-files", "-v", "-z", "--", ...paths]);
  if (tracked === null || staged === null || dirty === null || flagged === null) return null;
  const hidden = new Set(flagged.filter((l) => l[0] !== "H").map((l) => l.slice(2)));
  for (const p of paths) out.set(p, { tracked: tracked.includes(p), staged: staged.includes(p), dirty: dirty.includes(p), hidden: hidden.has(p) });
  return out;
}
