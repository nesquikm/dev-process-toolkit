// STE-977 — The base a change is compared with: the merge base of HEAD and the
// trunk ref. The trunk ref is the first of these that exists: `origin/HEAD`,
// `origin/main` or `origin/master`, and only then the local `main` or `master`.

import { existsSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { runLocalGit, type LocalGit } from "./local_git_limit";
import { PROTECTED_TRUNKS } from "./branch_proposal";

export interface BestPracticesBase {
  sha: string;
  ref: string;
}

/** Git gave no answer. That is not the answer "there is none". */
export class GitFailure extends Error {
  /** How it failed, as a clause without line breaks. */
  readonly how: string;
  constructor(readonly command: string, r: LocalGit) {
    const said = r.stderr.trim().replace(/\s*\n\s*/g, " ");
    const how = `${r.failure.replace(/^git /, "it ")}${said === "" ? "" : `: ${said}`}`;
    super(`Refusing: git ${command} failed: ${how}\nRemedy: repair what git names and re-run.\nContext: mode=best-practices-base`);
    this.name = "GitFailure";
    this.how = how;
  }
}

/** What git says, in words that only mean "there is none". */
const NONE = /not a git repository|cannot change to|Not a valid object name/;

type GitEnv = Record<string, string | undefined>;

/** `0` also overrides a `trace2.*Target` in a git configuration, which an absent variable does not. */
const NO_TRACE2 = { GIT_TRACE2: "0", GIT_TRACE2_EVENT: "0", GIT_TRACE2_PERF: "0" };

/** Git in `root`, in English and without trace output, so that words on stderr mean something. */
function ask(root: string, args: string[], env: GitEnv = {}): LocalGit {
  const traces = Object.keys(process.env).filter((name) => name.startsWith("GIT_TRACE")).map((name) => [name, undefined]);
  return runLocalGit(["-C", root, ...args], undefined, undefined, { ...Object.fromEntries(traces), ...env, ...NO_TRACE2, LC_ALL: "C" });
}

/** A line that git, or the system below it, can write beside any answer. */
const WARNING = /^(?:(?:\S*\/)?git: )?warning:/;

/** Exit 1 without a word is git's "there is none"; a warning is not a word about the question. */
const saysNone = (r: LocalGit): boolean => r.exitCode === 1 && r.stdout.length === 0 && r.stderr.split("\n").every((line) => line.trim() === "" || WARNING.test(line)); // mutation: says-none

function gitOut(root: string, args: string[], env: GitEnv = {}): string | null {
  const r = ask(root, args, env);
  if (r.ok) return r.stdout.toString();
  if (saysNone(r) || (r.exitCode !== null && r.exitCode !== 1 && NONE.test(r.stderr))) return null;
  throw new GitFailure(args[0]!, r);
}

/** The one line of an answer that has to look like `shape`; an empty or cut one is a failure. */
function wholeLine(command: string, text: string, shape: RegExp): string {
  const line = text.endsWith("\n") ? text.slice(0, -1) : "";
  if (shape.test(line)) return line;
  throw new GitFailure(command, { ok: false, stdout: Buffer.alloc(0), stderr: "", failure: "git gave an empty or incomplete answer", exitCode: 0 });
}

/** Every file of the project, now and at the base, relative to `root`; none outside a repository. */
export function projectFiles(root: string, base: BestPracticesBase | null): Set<string> {
  const now = gitOut(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
  const before = base === null ? null : gitOut(root, ["ls-tree", "-r", "-z", "--name-only", base.sha]);
  return new Set(`${now ?? ""}\0${before ?? ""}`.split("\0").filter((path) => path !== ""));
}

/** What all worktrees of one repository share; null outside a repository, and for a folder that is gone. */
export function repositoryOf(dir: string): string | null {
  // An exported GIT_DIR would give the same answer for every folder.
  const env = Object.fromEntries(Object.keys(process.env).filter((name) => name.startsWith("GIT_")).map((name) => [name, undefined]));
  return gitOut(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"], env)?.trim() || null;
}

/** The branch HEAD is on; null for a detached HEAD, which git tells by exit 1 and no words but warnings. Any other answer throws. */
export function headBranch(root: string): string | null {
  const r = ask(root, ["symbolic-ref", "-q", "HEAD"]);
  if (r.ok) return wholeLine("symbolic-ref", r.stdout.toString(), /^refs\/heads\/[^\n]+$/).slice("refs/heads/".length);
  if (saysNone(r)) return null;
  throw new GitFailure("symbolic-ref", r);
}

/** The ref that a symbolic ref names; null when it is none, and outside a repository. */
function namedBy(root: string, ref: string): string | null {
  const named = gitOut(root, ["symbolic-ref", "-q", ref]);
  return named === null ? null : wholeLine("symbolic-ref", named, /^refs\/[^\n]+$/);
}

function exists(root: string, ref: string): boolean {
  return gitOut(root, ["rev-parse", "--verify", "-q", `${ref}^{commit}`]) !== null;
}

/** The trunk ref, also when HEAD has no commit in common with it. */
export function trunkRef(root: string): string | null {
  // First, because this call says in words why git gave no answer.
  const current = namedBy(root, "HEAD")?.replace(/^refs\/heads\//, "") ?? null;
  // Asked here and not through `resolvePrBaseRef`, which gives a git that failed as "none".
  const named = namedBy(root, "refs/remotes/origin/HEAD");
  const head = named !== null && exists(root, named) ? named : null;
  const remote = PROTECTED_TRUNKS.map((t) => `refs/remotes/origin/${t}`).find((ref) => exists(root, ref)) ?? null;
  // Pushing a feature branch must not turn it into its own base.
  const skipHead = remote !== null && head === `refs/remotes/origin/${current}`; // mutation: origin-head
  if (head !== null && !skipHead) return head;
  return remote ?? PROTECTED_TRUNKS.map((t) => `refs/heads/${t}`).find((ref) => exists(root, ref)) ?? null;
}

export function resolveBestPracticesBase(root: string): BestPracticesBase | null {
  const ref = trunkRef(root);
  if (ref === null) return null;
  const common = gitOut(root, ["merge-base", "HEAD", ref]);
  if (common === null) return null;
  return { sha: wholeLine("merge-base", common, /^([0-9a-f]{40}|[0-9a-f]{64})$/), ref: ref.replace(/^refs\/(remotes|heads)\//, "") };
}

export function formatBaseLine(base: BestPracticesBase | null): string {
  return base === null ? "base: none found" : `base: ${base.sha} (${base.ref})`;
}

/**
 * The project a command run in `dir` is about: the nearest folder, from `dir` up
 * to the checkout root, that has the manifest today or at the base. Without one
 * it is the checkout root, and outside a checkout `dir` itself.
 */
export function projectRootOf(dir: string): string {
  const inside = gitOut(dir, ["rev-parse", "--show-prefix"])?.replace(/\/?\n$/, "");
  if (!inside) return dir;
  const folders = [dir];
  for (const _ of inside.split("/")) folders.push(dirname(folders.at(-1)!));
  const manifest = "specs/best-practices.yaml";
  let base: BestPracticesBase | null | undefined;
  const marked = folders.find((folder) => {
    if (existsSync(join(folder, manifest))) return true;
    if (base === undefined) base = resolveBestPracticesBase(dir);
    return readFileAtBase(folder, base, manifest) !== null;
  });
  return marked ?? folders.at(-1)!;
}

/** Why git followed no link to a file; the first word of its answer names the case. */
const LINK_PROBLEMS: Record<string, string> = {
  symlink: "it is a link that leaves the repository",
  dangling: "it is a link to a file that is not there",
  loop: "it is a link that leads back to itself",
  notdir: "its path goes through a file",
};

/**
 * A file at the base; `relPath` is relative to `root`. Links are followed inside
 * the tree of the base. Null when there is no such file.
 */
export function fileAtBase(
  root: string,
  base: BestPracticesBase | null,
  relPath: string,
): { text: string } | { refused: string } | null {
  const folder = base === null ? undefined : gitOut(root, ["rev-parse", "--show-prefix"])?.replace(/\n$/, "");
  if (base === null || folder === undefined) return null;
  const asked = new TextEncoder().encode(`${base.sha}:${posix.normalize(folder + relPath)}\n`);
  const r = runLocalGit(["-C", root, "cat-file", "--batch", "--follow-symlinks"], asked);
  if (!r.ok) throw new GitFailure("cat-file", r);
  const at = r.stdout.indexOf(10);
  const header = r.stdout.subarray(0, at).toString();
  const size = /^[0-9a-f]+ blob (\d+)$/.exec(header)?.[1];
  if (size !== undefined) return { text: r.stdout.subarray(at + 1, at + 1 + Number(size)).toString() };
  const problem = LINK_PROBLEMS[/^([a-z]+) \d+$/.exec(header)?.[1] ?? ""];
  return problem === undefined ? null : { refused: problem };
}

/** The file's text at the base; null when it is not there or cannot be read. */
export function readFileAtBase(root: string, base: BestPracticesBase | null, relPath: string): string | null {
  const found = fileAtBase(root, base, relPath);
  return found !== null && "text" in found ? found.text : null;
}
