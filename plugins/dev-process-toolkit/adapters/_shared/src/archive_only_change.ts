// STE-700 — archive-only change classifier.
//
// A change set is archive-only when it is non-empty and every change is one of:
//   - a rename specs/frs/<f>.md   → specs/frs/archive/<f>.md
//   - a rename specs/plan/<p>.md  → specs/plan/archive/<p>.md
//   - a modification of specs/requirements.md

import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";

import { normalizeFrontmatterSource } from "./frontmatter";
import { runLocalGit, type LocalGit } from "./local_git_limit";

export interface ArchiveChange {
  /** git --name-status letter; a rename may carry a score ("R087"). */
  status: string;
  /** Destination path (the new path for a rename). */
  path: string;
  /** Source path, for a rename. */
  oldPath?: string;
  /** That file's unified diff, git's layout. */
  diff: string;
  /** Set by the git readers when this file's diff could not be read; never archive-only. */
  unreadable?: true;
}

// ---------------------------------------------------------------- AC-STE-700.8
//
// The spec-path rule, shared with pre-commit-tdd-orchestrator.ts (STE-295),
// whose spec-only carve-out needs every staged path to match one of these AND
// none to match that hook's own src/test patterns.
export const SPEC_PATTERNS: readonly RegExp[] = [
  /^specs\/frs\/[^/]+\.md$/, // specs/frs/*.md (excludes subdirs except archive below)
  /^specs\/frs\/archive\/[^/]+\.md$/, // specs/frs/archive/*.md
  /^specs\/plan\/M[^/]*\.md$/, // specs/plan/M*.md
  /^specs\/plan\/archive\/[^/]+\.md$/, // specs/plan/archive/*.md
  /^specs\/requirements\.md$/,
  /^specs\/technical-spec\.md$/,
  /^specs\/testing-spec\.md$/,
  /^specs\/best-practices-departures\.yaml$/, // approved departures, written while the FR is drafted
];

export const isSpecPath = (p: string): boolean =>
  SPEC_PATTERNS.some((re) => re.test(p));

const REQUIREMENTS = "specs/requirements.md";

const ARCHIVE_DIRS: readonly string[] = ["specs/frs", "specs/plan"];

function isArchiveRename(from: string, to: string): boolean {
  for (const dir of ARCHIVE_DIRS) {
    const src = new RegExp(`^${dir}/([^/]+\\.md)$`).exec(from);
    if (src && to === `${dir}/archive/${src[1]}`) return true;
  }
  return false;
}

// ---------------------------------------------------------------- AC-STE-700.2
//
// Inside a renamed file only these edits are allowed:
//   - the frontmatter `status` / `archived_at` values;
//   - a plan checkbox ticked `- [ ]` → `- [x]` (task text unchanged);
//   - an appended `## Implementation notes` section (a pure addition, last in
//     the file bar blank lines and the token-stats block, no `#` subheadings);
//   - any line inside the token-stats marker block, or a complete new block
//     (begin … end) appended at the end of the file, alone or after the notes.
// Positions are read from the hunk itself: a frontmatter edit counts only when
// its hunk starts at line 1 (so the opening `---` is seen); a token-stats line
// counts when the nearest marker before it in the hunk is `begin`, or, with no
// marker before it, the nearest marker after it is `end`.

type Op = { kind: " " | "-" | "+"; text: string; inFrontmatter: boolean };

const TOKEN_BEGIN = "<!-- token-stats:begin -->";
const TOKEN_END = "<!-- token-stats:end -->";
const FRONTMATTER_KEYS = new Set(["status", "archived_at"]);
const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

// Frontmatter state per diff side: "pre" (hunk starts at line 1, opening `---`
// not yet seen), "in", "out". Returns the next state and whether `text` itself
// sits inside the frontmatter.
type FmState = "pre" | "in" | "out";

function stepFrontmatter(st: FmState, text: string): [FmState, boolean] {
  if (st === "pre") return [text === "---" ? "in" : "out", false];
  if (st === "in") return text === "---" ? ["out", false] : ["in", true];
  return ["out", false];
}

function parseHunks(diff: string): Op[][] {
  const hunks: Op[][] = [];
  let cur: Op[] | null = null;
  let oldFm: FmState = "out";
  let newFm: FmState = "out";
  // A CRLF file's diff lines carry a trailing \r; normalize so the `---`
  // opener and closer still match.
  for (const line of normalizeFrontmatterSource(diff).split("\n")) {
    const h = HUNK_HEADER.exec(line);
    if (h) {
      cur = [];
      hunks.push(cur);
      oldFm = h[1] === "1" ? "pre" : "out";
      newFm = h[2] === "1" ? "pre" : "out";
      continue;
    }
    if (cur === null || line === "" || line.startsWith("\\")) continue;
    const kind = line[0];
    if (kind !== " " && kind !== "-" && kind !== "+") continue;
    const text = line.slice(1);
    let inFrontmatter = false;
    if (kind !== "+") [oldFm, inFrontmatter] = stepFrontmatter(oldFm, text);
    if (kind !== "-") {
      const [next, inNew] = stepFrontmatter(newFm, text);
      newFm = next;
      if (kind === "+") inFrontmatter = inNew;
    }
    cur.push({ kind, text, inFrontmatter });
  }
  return hunks;
}

function tokenBlockFlags(ops: Op[]): boolean[] {
  return ops.map((_, i) => {
    for (let j = i - 1; j >= 0; j--) {
      if (ops[j]!.text === TOKEN_BEGIN) return true;
      if (ops[j]!.text === TOKEN_END) return false;
    }
    for (let j = i + 1; j < ops.length; j++) {
      if (ops[j]!.text === TOKEN_END) return true;
      if (ops[j]!.text === TOKEN_BEGIN) return false;
    }
    return false;
  });
}

function frontmatterKey(op: Op): string | null {
  if (!op.inFrontmatter) return null;
  const m = /^([A-Za-z_][\w-]*):/.exec(op.text);
  return m && FRONTMATTER_KEYS.has(m[1]!) ? m[1]! : null;
}

function isAllowedPair(removed: Op, add: Op, isPlan: boolean): boolean {
  const key = frontmatterKey(removed);
  if (key !== null) return frontmatterKey(add) === key;
  // Checkbox ticks are a PLAN task rule only (AC-STE-700.2).
  if (!isPlan) return false;
  const open = /^(\s*)- \[ \] (.*)$/.exec(removed.text);
  return open !== null && add.text === `${open[1]}- [x] ${open[2]}`;
}

// Appended means last: only blank lines, the token-stats block, or the end of
// the (full-context) hunk may follow, and the section has no `#` heading of
// its own below the opener.
function isImplementationNotesBlock(block: Op[], rest: Op[], restInToken: boolean[]): boolean {
  if (block.some((o) => o.kind !== "+")) return false;
  const nonBlank = block.filter((o) => o.text.trim() !== "");
  if (nonBlank.length === 0 || nonBlank[0]!.text.trim() !== "## Implementation notes") return false;
  if (nonBlank.slice(1).some((o) => o.text.startsWith("#"))) return false;
  return rest.every(
    (o, k) =>
      o.text.trim() === "" || restInToken[k] || o.text === TOKEN_BEGIN || o.text === TOKEN_END,
  );
}

// A pure addition that ends in a COMPLETE new token-stats block (begin … end,
// then only blank lines) — what the archive flow appends to an FR that had no
// block. What precedes the block must be blank or an appended notes section.
function isAppendedTokenBlock(block: Op[], rest: Op[], restInToken: boolean[]): boolean {
  if (block.some((o) => o.kind !== "+")) return false;
  const end = block.map((o) => o.text).lastIndexOf(TOKEN_END);
  if (end < 0 || block.slice(end + 1).some((o) => o.text.trim() !== "")) return false;
  const begin = block.map((o) => o.text).lastIndexOf(TOKEN_BEGIN, end);
  if (begin < 0 || block.slice(begin + 1, end).some((o) => o.text === TOKEN_BEGIN)) return false;
  const restOk = rest.every(
    (o, k) =>
      o.text.trim() === "" || restInToken[k] || o.text === TOKEN_BEGIN || o.text === TOKEN_END,
  );
  if (!restOk) return false;
  const prefix = block.slice(0, begin);
  if (prefix.every((o) => o.text.trim() === "")) return true;
  return isImplementationNotesBlock(prefix, [], []);
}

function isAllowedBlock(block: Op[], inToken: boolean[], rest: Op[], restInToken: boolean[], isPlan: boolean): boolean {
  if (inToken.every(Boolean)) return true;
  if (isImplementationNotesBlock(block, rest, restInToken)) return true;
  if (isAppendedTokenBlock(block, rest, restInToken)) return true;
  const removed = block.filter((o) => o.kind === "-");
  const adds = block.filter((o) => o.kind === "+");
  if (removed.length !== adds.length) return false;
  return removed.every((r, i) => isAllowedPair(r, adds[i]!, isPlan));
}

function isAllowedRenameBody(diff: string, isPlan: boolean): boolean {
  for (const ops of parseHunks(diff)) {
    const inToken = tokenBlockFlags(ops);
    let i = 0;
    while (i < ops.length) {
      if (ops[i]!.kind === " ") {
        i++;
        continue;
      }
      let j = i;
      while (j < ops.length && ops[j]!.kind !== " ") j++;
      if (!isAllowedBlock(ops.slice(i, j), inToken.slice(i, j), ops.slice(j), inToken.slice(j), isPlan)) {
        return false;
      }
      i = j;
    }
  }
  return true;
}

// ---------------------------------------------------------------- AC-STE-700.3
//
// Inside specs/requirements.md only added traceability rows (`| AC-…`) are
// allowed; any removed line or other added line disqualifies the change.

function isAllowedRequirementsDiff(diff: string): boolean {
  return parseHunks(diff).every((ops) =>
    ops.every((o) => o.kind === " " || (o.kind === "+" && o.text.startsWith("| AC-"))),
  );
}

// ------------------------------------------------- AC-STE-700.2/.3 [security]
//
// Fail closed on content the hunk grader cannot see:
//   S1 — a `Binary files … differ` / `GIT binary patch` body has no hunks; a
//        rename whose score is not 100 must carry a hunk; a requirements.md
//        modification must carry a hunk.
//   S2 — only `\r\n` line endings are normalised; a lone `\r` would let the
//        normaliser split one raw line into two graded ones, so it disqualifies.

const BINARY_MARKER = /^(?:Binary files .* differ|GIT binary patch)$/m;
const HAS_HUNK = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/m;

function hasUngradableContent(diff: string): boolean {
  return BINARY_MARKER.test(diff) || /\r(?!\n)/.test(diff);
}

/** One line of git's name-status list: a change before its diff is read. */
type ChangeEntry = Pick<ArchiveChange, "status" | "path" | "oldPath">;

/** Whether status and paths alone allow the change; its diff is graded only then. */
function isAllowedEntry(c: ChangeEntry): boolean {
  if (c.status.startsWith("R")) return c.oldPath !== undefined && isArchiveRename(c.oldPath, c.path);
  return c.status === "M" && c.path === REQUIREMENTS;
}

function isAllowedChange(c: ArchiveChange): boolean {
  if (c.unreadable || hasUngradableContent(c.diff) || !isAllowedEntry(c)) return false;
  if (c.status.startsWith("R")) {
    if (c.status !== "R100" && !HAS_HUNK.test(c.diff)) return false;
    return isAllowedRenameBody(c.diff, c.path.startsWith("specs/plan/archive/"));
  }
  return HAS_HUNK.test(c.diff) && isAllowedRequirementsDiff(c.diff);
}

export function isArchiveOnly(changes: readonly ArchiveChange[]): boolean {
  return changes.length > 0 && changes.every(isAllowedChange);
}

// ---------------------------------------------------------------- AC-STE-700.4
//
// Git reader: the STAGED change set of one checkout. Rename detection is asked
// for explicitly (`-M`), so a checkout with `diff.renames` off still reports an
// archive move as a rename (AC-STE-700.7). Any git failure reads as "no
// changes", which the classifier treats as not archive-only.

// `--literal-pathspecs` (S5): a path argument names exactly that file, so a
// glob-named file (`specs/frs/[x]*.md`) never pulls a sibling's diff in.
function gitRead(root: string, args: string[]): LocalGit {
  return runLocalGit(["--literal-pathspecs", "-C", root, ...args]);
}

function gitOut(root: string, args: string[]): string | null {
  const r = gitRead(root, args);
  return r.ok ? r.stdout.toString() : null;
}

/** git's own "not there": exit 1 with nothing to say. Any other failure is not an answer. */
const saysAbsent = (r: LocalGit): boolean => r.exitCode === 1 && r.stderr === "" && r.stdout.length === 0;

/** `git config --get` for a setting that is not set. Its exit code says so; a warning or a trace on stderr changes nothing. */
const saysUnset = (r: LocalGit): boolean => r.exitCode === 1 && r.stdout.length === 0;

// Whole-file context, so every hunk starts at line 1 and a frontmatter edit is
// seen inside its frontmatter however far down the block the line sits (git's
// default -U3, or a user's diff.context, would start the hunk below the `---`).
// No textconv / external driver may rewrite what is graded (S1). `--text` is
// deliberately NOT passed: a binary body then surfaces as git's
// `Binary files … differ` line, which the classifier rejects outright.
const DIFF_FLAGS = ["diff", "-M", "--unified=1000000", "--no-color", "--no-textconv", "--no-ext-diff"];

/** The files `git diff <range>` names, rename detection forced on. */
function readEntries(root: string, range: string[]): ChangeEntry[] {
  const flags = [...DIFF_FLAGS, ...range];
  const raw = gitOut(root, [...flags, "--name-status", "-z"]);
  if (raw === null) return [];
  const parts = raw.split("\0").filter((p) => p !== "");
  const entries: ChangeEntry[] = [];
  for (let i = 0; i < parts.length; ) {
    const status = parts[i++]!;
    const isPair = status.startsWith("R") || status.startsWith("C");
    const oldPath = isPair ? parts[i++] : undefined;
    const path = parts[i++]!;
    entries.push(oldPath === undefined ? { status, path } : { status, path, oldPath });
  }
  return entries;
}

/** The entry with its diff, or marked unreadable. */
function withDiff(root: string, range: string[], entry: ChangeEntry): ArchiveChange {
  const paths = entry.oldPath === undefined ? [entry.path] : [entry.oldPath, entry.path];
  const read = gitOut(root, [...DIFF_FLAGS, ...range, "--", ...paths]);
  const change: ArchiveChange = { ...entry, diff: read ?? "" };
  if (read === null) change.unreadable = true;
  return change;
}

/** The change set `git diff <range>` reports, one diff per file. */
function readChanges(root: string, range: string[]): ArchiveChange[] {
  return readEntries(root, range).map((e) => withDiff(root, range, e));
}

/** `isArchiveOnly` of a range; no diff is read unless every entry could be an archive move. */
function isRangeArchiveOnly(root: string, range: string[]): boolean {
  const entries = readEntries(root, range);
  if (!entries.every(isAllowedEntry)) return false;
  return isArchiveOnly(entries.map((e) => withDiff(root, range, e)));
}

export function readStagedChanges(root: string): ArchiveChange[] {
  return readChanges(root, ["--cached"]);
}

// ---------------------------------------------------------------- AC-STE-700.5
//
// Git reader: the BRANCH change set — merge-base(base, HEAD)..HEAD — so commits
// the base gained after the branch point are not counted against the branch.

/** The range from the branch point to HEAD; null when there is no merge base. */
function branchRange(root: string, base: string): string[] | null {
  const mergeBase = gitOut(root, ["merge-base", base, "HEAD"])?.trim();
  return mergeBase ? [mergeBase, "HEAD"] : null;
}

export function readBranchChanges(root: string, base: string): ArchiveChange[] {
  const range = branchRange(root, base);
  return range === null ? [] : readChanges(root, range);
}

/**
 * The revision a pull request's base names in this checkout: the `--base`
 * branch (its remote-tracking `origin/<b>` when present, else the local
 * branch), or, with no `--base`, the remote's default branch (`origin/HEAD`).
 * Null when none resolves, or when git cannot say the tracking ref is absent.
 */
export function resolvePrBaseRef(root: string, base: string | null): string | null {
  const lookUp = (ref: string) =>
    gitRead(root, ["rev-parse", "--verify", "-q", "--end-of-options", `${ref}^{commit}`]);
  const exists = (ref: string) => lookUp(ref).ok;
  if (base !== null && base !== "") {
    // An option-shaped base is never a ref name; refuse it outright.
    if (base.startsWith("-")) return null;
    const tracking = `refs/remotes/origin/${base}`;
    const read = lookUp(tracking);
    if (read.ok) return tracking;
    // rev-parse also exits 1 for a broken ref, so show-ref has to agree.
    if (!saysAbsent(read) || !saysAbsent(gitRead(root, ["show-ref", "--verify", "--quiet", tracking]))) return null;
    return exists(base) ? base : null;
  }
  const head = gitOut(root, ["symbolic-ref", "-q", "refs/remotes/origin/HEAD"])?.trim();
  return head && exists(head) ? head : null;
}

/** True when the branch's change set against the PR base is non-empty and archive-only. */
export function isBranchArchiveOnly(root: string, base: string | null): boolean {
  const ref = resolvePrBaseRef(root, base);
  const range = ref === null ? null : branchRange(root, ref);
  return range !== null && isRangeArchiveOnly(root, range);
}

/** Bound on the one network call this module makes; well under any hook budget. */
const LS_REMOTE_TIMEOUT_MS = 4000;

/**
 * `git ls-remote` is the only call here that may leave the machine, so it runs
 * bounded and non-interactive: a slow or dead remote, a credential prompt or an
 * ssh host-key/password prompt reads as a failure (no pass) instead of hanging
 * the hook. A timeout or kill yields a null exit code, which reads as failure.
 * It is not run when git cannot say whether `core.sshCommand` is set.
 */
function lsRemoteOut(root: string, remote: string, ref: string): string | null {
  const env: Record<string, string | undefined> = {
    ...process.env,
    GIT_TERMINAL_PROMPT: "0",
    GIT_ASKPASS: "echo",
    SSH_ASKPASS: "echo",
    GCM_INTERACTIVE: "never",
  };
  // BatchMode only when the user configured no ssh command of their own: the env
  // var outranks core.sshCommand and GIT_SSH, and overriding a custom key or
  // jump host would silently withhold the pass. The timeout still bounds those.
  if (!env.GIT_SSH_COMMAND && !env.GIT_SSH) {
    const own = gitRead(root, ["config", "--get", "core.sshCommand"]);
    if (saysUnset(own)) env.GIT_SSH_COMMAND = "ssh -o BatchMode=yes";
    else if (!own.ok) return null;
  }
  try {
    const r = Bun.spawnSync(["git", "-C", root, "ls-remote", "--end-of-options", remote, ref], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      env,
      timeout: LS_REMOTE_TIMEOUT_MS,
      killSignal: "SIGKILL",
    });
    return r.exitCode === 0 ? r.stdout.toString() : null;
  } catch {
    // git could not be started; a throw here would end the hook and let the request through.
    return null;
  }
}

// ---------------------------------------------------------------- AC-STE-982.10
//
// Is a remote this very repository? git resolves the address; two repositories
// are the same when their git common directories have one real path.

/** Variables that would point git somewhere other than the directory it is asked about. */
const NO_REDIRECT: Record<string, undefined> = {
  GIT_DIR: undefined,
  GIT_COMMON_DIR: undefined,
  GIT_WORK_TREE: undefined,
  GIT_OBJECT_DIRECTORY: undefined,
  GIT_INDEX_FILE: undefined,
};

/** git's one-line answer without its closing newline; other white space belongs to the path. */
const chomp = (out: string): string => out.replace(/\n$/, "");

/** The real path of the git common directory of the repository `where` selects; null when unreadable. */
function commonDir(where: string[]): string | null {
  const r = runLocalGit([...where, "rev-parse", "--path-format=absolute", "--git-common-dir"], undefined, undefined, NO_REDIRECT);
  if (!r.ok) return null;
  try {
    return realpathSync.native(chomp(r.stdout.toString()));
  } catch {
    return null;
  }
}

/** Percent-decoding as git applies it to a URL: `%XX` bytes, except `%00`. */
function urlDecode(text: string): string {
  return text.replace(/(?:%(?!00)[0-9A-Fa-f]{2})+/g, (run) => Buffer.from(run.replaceAll("%", ""), "hex").toString());
}

/**
 * The local path a resolved address names, or null for another transport. git
 * opens the path of a `file://` address whatever host it names.
 */
function localPath(url: string): string | null {
  const scheme = /^([A-Za-z0-9][A-Za-z0-9+.-]*):\/\//.exec(url);
  if (scheme) {
    if (scheme[1] !== "file") return null;
    const rest = urlDecode(url.slice(scheme[0].length));
    const slash = rest.indexOf("/");
    return slash < 0 ? null : rest.slice(slash);
  }
  // A colon before the first slash means another transport.
  return /^[^/]*:/.test(url) ? null : url;
}

/** `~` and `~<this user>` name the home directory, as git expands them. */
function expandHome(path: string): string {
  const m = /^~([^/]*)/.exec(path);
  if (!m || (m[1] !== "" && m[1] !== userInfo().username)) return path;
  return (process.env.HOME || homedir()) + path.slice(m[0].length);
}

/** The common directory of the repository git opens for `path`; null when there is none to read. */
function commonDirAt(path: string): string | null {
  const base = path.replace(/(?<=.)\/+$/, "");
  // git's own order. The names are concatenated, so `..` after a symlink is left to the file system.
  for (const suffix of ["/.git", "", ".git/.git", ".git"]) {
    const candidate = base + suffix;
    try {
      if (statSync(candidate).isFile()) {
        const link = /^gitdir: (.+?)\r?\n?$/.exec(readFileSync(candidate, "utf8"));
        if (!link) return null;
        const target = isAbsolute(link[1]!) ? link[1]! : `${dirname(candidate)}/${link[1]}`;
        return commonDir([`--git-dir=${target}`]);
      }
    } catch {
      continue;
    }
    const found = commonDir([`--git-dir=${candidate}`]);
    if (found !== null) return found;
  }
  return null;
}

/** Whether `remote` is the checkout's own repository; null when git cannot say. */
function isThisRepository(root: string, remote: string): boolean | null {
  if (remote === ".") return true;
  const own = commonDir(["-C", root]);
  if (own === null) return null;
  const url = gitRead(root, ["ls-remote", "--get-url", "--end-of-options", remote]);
  if (!url.ok) return null;
  const path = localPath(chomp(url.stdout.toString()));
  if (path === null) return false;
  const local = expandHome(path);
  // git reads a relative address from the top of the checkout.
  const top = chomp(gitOut(root, ["rev-parse", "--show-toplevel"]) ?? "") || root;
  return commonDirAt(isAbsolute(local) ? local : `${top}/${local}`) === own;
}

/** The checked-out branch and its remote (`origin` when unset); null when detached or unreadable. */
function branchAndRemote(root: string): { branch: string; remote: string } | null {
  const branch = gitOut(root, ["symbolic-ref", "-q", "--short", "HEAD"])?.trim();
  if (!branch) return null;
  const configured = gitRead(root, ["config", "--get", `branch.${branch}.remote`]);
  if (!configured.ok && !saysUnset(configured)) return null;
  return { branch, remote: configured.stdout.toString().trim() || "origin" };
}

/**
 * STE-974 AC.13 — the checked-out branch's name when its remote is `.` or
 * another address of this repository (AC-STE-982.10): nothing then says what is
 * pushed. Null otherwise.
 */
export function branchTrackingLocal(root: string): string | null {
  const on = branchAndRemote(root);
  return on !== null && isThisRepository(root, on.remote) === true ? on.branch : null;
}

/**
 * AC-STE-702.1/.3 — true when the branch the pull request opens holds exactly
 * the graded commit: HEAD is on a branch `<b>`, and `git ls-remote <remote>
 * refs/heads/<b>` (the remote from `branch.<b>.remote`, else `origin`) names
 * HEAD's sha. A detached HEAD, a missing remote branch, a different sha or a
 * failed ls-remote all read as false. So does a remote that is this repository
 * (`.`, or an address whose git common directory is this one, AC-STE-982.10),
 * and one that git cannot compare with it.
 */
export function isRemoteHeadEqualToHead(root: string): boolean {
  const on = branchAndRemote(root);
  if (on === null) return false;
  const { branch, remote } = on;
  const head = gitOut(root, ["rev-parse", "--verify", "-q", "HEAD^{commit}"])?.trim();
  if (!head) return false;
  // STE-974 AC.13 — against this repository, ls-remote would compare the branch with itself.
  if (remote.startsWith("-") || isThisRepository(root, remote) !== false) return false;
  const out = lsRemoteOut(root, remote, `refs/heads/${branch}`);
  if (out === null) return false;
  const lines = out.split("\n").filter((l) => l.trim() !== "");
  if (lines.length !== 1) return false;
  const [sha, ref] = lines[0]!.split("\t");
  return sha === head && ref === `refs/heads/${branch}`;
}

/** True when the checkout's staged set is non-empty and archive-only. */
export function isStagedArchiveOnly(root: string): boolean {
  return isRangeArchiveOnly(root, ["--cached"]);
}

/**
 * AC-STE-700.4 [hardening] — true when the checkout's tracked working tree
 * matches its index (`git diff --quiet` exits 0). The staged-set pass grades
 * the index only; with this clean, no commit form (`-a`, a pathspec) can pull
 * ungraded working-tree content into the commit. A git failure reads as dirty.
 */
export function isWorkingTreeClean(root: string): boolean {
  return gitOut(root, ["diff", "--quiet", "--no-ext-diff"]) !== null;
}

/**
 * AC-STE-733.1 — true when the checkout's staged set is non-empty and every
 * staged path satisfies `isSpecPath`. Rename detection is turned OFF, so a move
 * reports both its sides and a file moved out of `src/` cannot hide behind its
 * spec-shaped destination. A git failure reads as "not spec-only".
 */
export function isStagedSpecOnly(root: string): boolean {
  const paths = changedPaths(root, "staged");
  return paths !== null && paths.length > 0 && paths.every(isSpecPath);
}

/**
 * The tracked paths whose staged (`--cached`) or unstaged content differs, with
 * rename detection OFF so a move reports both its sides. Null on a git failure.
 */
function changedPaths(root: string, side: "staged" | "unstaged"): string[] | null {
  const cached = side === "staged" ? ["--cached"] : [];
  const raw = gitOut(root, ["diff", ...cached, "--no-renames", "--name-only", "-z"]);
  return raw === null ? null : raw.split("\0").filter((p) => p !== "");
}

/** AC-STE-791.5 — true when `rel` is in the checkout's index. A git failure reads as untracked. */
function isTracked(root: string, rel: string): boolean {
  const out = gitOut(root, ["ls-files", "-z", "--error-unmatch", "--", rel]);
  return out !== null && out.split("\0").includes(rel);
}

/**
 * AC-STE-741.1 — true when `git add <paths>` then a plain commit would commit a
 * spec-only set: every path is a regular file inside the checkout, or (AC-STE-791.5)
 * a tracked path whose file was deleted, that satisfies `isSpecPath`; under
 * `git rm` (`verb: "rm"`) every path must also be tracked, the staged set plus those paths is spec-only,
 * and every unstaged tracked change lies inside those paths. Untracked files
 * the add does not name are not committed and do not block. Rename detection
 * is off; a git failure reads as "not spec-only".
 */
export function isSpecOnlyAfterAdding(
  root: string,
  dir: string,
  paths: readonly string[],
  verb: "add" | "rm" = "add",
): boolean {
  let realRoot: string;
  const named = new Set<string>();
  try {
    realRoot = realpathSync(root);
    for (const p of paths) {
      const abs = resolve(dir, p);
      const onDisk = existsSync(abs);
      if (onDisk && !lstatSync(abs).isFile()) return false;
      // AC-STE-791.5 — a path whose file is gone is placed by its parent
      // directory and counts only when git tracks it (a deletion to stage).
      const real = onDisk ? realpathSync(abs) : join(realpathSync(dirname(abs)), basename(abs));
      const rel = relative(realRoot, real);
      if (rel === "" || rel.startsWith("..") || isAbsolute(rel) || !isSpecPath(rel)) return false;
      if ((!onDisk || verb === "rm") && !isTracked(realRoot, rel)) return false;
      named.add(rel);
    }
  } catch {
    return false;
  }
  const staged = changedPaths(realRoot, "staged");
  const unstaged = changedPaths(realRoot, "unstaged");
  if (staged === null || unstaged === null) return false;
  return named.size > 0 && staged.every(isSpecPath) && unstaged.every((p) => named.has(p));
}
