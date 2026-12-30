// shell_invocations — the shared shell-command recogniser (STE-601).
//
// Given a command line, a session directory and a checkout-root lookup, return
// every SIMPLE COMMAND the shell would run, in the order it would run them,
// each with its argv (quotes removed, wrappers stripped), the directory it runs
// in, and the wrapper chain that carried it.
//
// This module owns the GRAMMAR — quotes, heredocs, substitutions, subshell
// scopes, wrappers, reserved words, nested shells — so that every hook that asks
// "what does this command run?" reads it through one parser instead of growing
// its own. `commit_target_repo.ts` keeps only the commit question, asked over
// the invocation stream this module produces.
//
// Extension points are data plus small functions: `WRAPPERS` (prefix words and
// their options), `RESERVED_WORDS`, `NESTED_SHELLS`, `SHELL_BUILTINS` (the
// builtins that change the shell's own `ShellFrame` — its directory and its
// exports), and the `ReadingRules` switches a caller reads the stream under.

import { realpathSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { homedir } from "node:os";
import { GIT_VALUE_GLOBAL_OPTIONS } from "./git_global_options.ts";

// ---------------------------------------------------------------------------
// Public vocabulary.
// ---------------------------------------------------------------------------

/** One simple command the shell would run. */
export interface ShellInvocation {
  /** The words, after quote removal and wrapper stripping. */
  argv: string[];
  /** The literal directory the command runs in, or null when it is not literal. */
  dir: string | null;
  /** The unexpanded word that made `dir` null (STE-597 rules); null otherwise. */
  unexpanded: string | null;
  /** The wrapper chain, outermost first (e.g. `["env", "time", "command"]`). */
  wrappers: string[];
  /** Each wrapper's own words (name, flags, duration…), parallel to `wrappers`. */
  wrapperWords: string[][];
  /** True once a `cd` (or `env -C`) has moved off the session directory. */
  moved: boolean;
  /** Leading `NAME=value` bindings (and `env` operands) the command runs under. */
  assignments: string[];
  /** True when a nested string was NOT read because nesting exceeded the bound. */
  nestingExceeded: boolean;
  /**
   * True when the command sits inside a `case` arm. Whether an arm runs depends
   * on a pattern match the shell performs at run time, so a caller may not
   * treat such a command as placed.
   */
  caseArm: boolean;
  /**
   * Set when the command runs through a wrapper whose count or directory the
   * recogniser cannot model (`xargs`, `find -exec`, `parallel`, `watch`,
   * `sudo`, `env -S`): the outermost such wrapper, and the words it substitutes
   * at run time (`{}`), which are never a directory anyone can name.
   */
  unplaced: UnplacedWrapper | null;
  /**
   * True when the command runs in an asynchronous list (`cmd &`, `( cmd ) &`),
   * nested shells included. The `&` of `|&` and one inside `$((…))` mark nothing.
   */
  background: boolean;
  /**
   * Set when the running folder, or a variable the folder words use, was set in
   * a part that may not have been reached; absent when the folder is proven.
   */
  unreached?: Unreached;
  /**
   * The argv words with a `$` or a backtick that stay ONE word when the shell
   * reads them: each is plain text, or a double-quoted `$NAME`, `${NAME}`,
   * `$(…)` or backtick span. Absent when there is none.
   */
  oneWord?: string[];
}

/** Stands for a part when the folder is below home, in a command that mentions `HOME` itself (AC-STE-976.13). */
export const HOME_NOT_READ = "HOME";

/** The part that may not be reached, and every folder the command could be in. */
export interface Unreached {
  /** `&&`, `||`, `|`, `if`, `elif`, `else`, `while`, `until`, `for`, `select`, `case`, `function`, `&`, or `HOME_NOT_READ`. */
  part: string;
  /** The session's own folder included; null stands for one that is not literal. */
  dirs: (string | null)[];
  /** What a message needs to show the command in its plain form. */
  form?: PlainForm;
  /** The word that stands where this command's git command should be, when the caller could not read it. */
  unreadWord?: string;
}

/** A command as its author wrote it, with what it takes to run it on its own. */
export interface PlainForm {
  /** The command's own source text, with known variables filled in. */
  text: string;
  /**
   * The folder to move to first. Absent when the text already names it; null
   * when it is not literal.
   */
  folder: string | null | undefined;
  /** Variables the command set that cannot be filled in. */
  missing: string[];
  /** True when the command reads from a pipe, which its text doesn't show. */
  piped?: boolean;
  /** The program that runs the command (`xargs`), when its text alone is not the whole command. */
  by?: string;
}

/** An unplaced wrapper and the placeholder words it substitutes at run time. */
export interface UnplacedWrapper {
  by: string;
  placeholders: string[];
}

/** Directory → checkout root lookup. Returns null for "inside no checkout". */
export type CheckoutRootLookup = (dir: string) => string | null;

/**
 * Which parts of the grammar a reading applies.
 *
 * The switches exist so a caller can adopt the grammar one row at a time while
 * its own pins stay exact: each switch is a decision a later change flips, not
 * a second parser.
 */
export interface ReadingRules {
  /** Strip prefix wrappers (`env`, `command`, `time`, …) and leading assignments. */
  wrappers: boolean;
  /** Strip leading reserved words (`{`, `if`, `do`, …), `function NAME` and `for` headers. */
  reservedWords: boolean;
  /** Read `sh -c STRING` / `eval STRING` recursively. */
  nestedShells: boolean;
  /** Emit the commands inside `$(...)` substitutions. */
  substitutions: boolean;
  /**
   * STE-953 (AC-STE-953.16): also read as a script the literal text a heredoc or here-string feeds to a
   * shell that the base grammar does not follow (`bash 0<<E`, `bash <<<'…'`, `source /dev/stdin <<E`,
   * a shell behind `bounded-run` or the perl bound, a `{ …; } <<E` group, `cat <<E | bash`). Off in
   * FULL_READING: only the fork guard turns it on, so no other reader's verdict moves.
   */
  stdinScripts?: boolean;
}

/**
 * Every rule on: the recogniser as `shellInvocations` exposes it.
 *
 * Beyond the four switches, the grammar always applies its lexing rules, which
 * no switch turns off:
 *
 * - **Comments** — a `#` that begins a word outside quotes starts a comment
 *   that runs to (not past) the newline; nothing in it runs.
 * - **Heredoc delimiters** — the delimiter word is compared after quote
 *   removal of the whole word (`<<\EOF`, `<<E"O"F`, `<<'EOF'` all end at a
 *   line `EOF`; `$'…'` escapes are decoded first and a backslash-newline is
 *   dropped), and the body is quoted when the raw word held `'`, `"` or `\`.
 *   An unquoted body joins a backslash-newline before a line is tested as the
 *   terminator.
 * - **Heredoc bodies** — a body is data, but an unquoted one still runs its
 *   `$(…)` and backtick spans in the directory of the segment that opened it,
 *   and a body fed to a nested shell's stdin is walked as a script, like `-c`.
 *
 * Four readers share this grammar, so each gets every rule: the commit reader
 * `resolveCommitTarget`, the PR reader `resolvePrTarget`, the outcome reader
 * `namesGateOutcomeFor` and the near miss `gateReceiptNearMiss`.
 */
export const FULL_READING: ReadingRules = {
  wrappers: true,
  reservedWords: true,
  nestedShells: true,
  substitutions: true,
};

/** Nested shells, `eval` and substitutions are read at most this deep. */
export const MAX_NESTING = 8;

// ---------------------------------------------------------------------------
// The running directory.
// ---------------------------------------------------------------------------

/** A directory that is known literally, or known only as an unexpanded word. */
export interface RunningDirectory {
  /** The literal directory, or null when it is an unexpanded shell word. */
  dir: string | null;
  /** The word that could not be expanded, when `dir` is null. */
  word: string | null;
  /** True once a `cd` has moved off the session directory. */
  moved: boolean;
  /**
   * Set when a part that may not have been reached chose this folder. `meant`
   * is the folder that part moves to, where `dir` keeps the one from before it.
   */
  unsure?: Unreached & { meant?: string | null };
}

/** True when a word still carries an unexpanded shell expansion. */
export function isUnexpanded(word: string): boolean {
  return word.includes("$") || word.includes("`") || word.includes("~");
}

/**
 * True when an argv0 names the program `name`: its final path segment is
 * exactly that word, so `/usr/bin/git`, `./git` and a bare `git` all qualify
 * while `gitk` and `mygit` do not.
 *
 * One rule, asked in one place, because every resolver over this reader asks it
 * of its own program — the commit question of `git`, the request question of
 * `gh` — and this module's own `-C` expansion asks it too. Three copies of the
 * test is three chances for the siblings to disagree about what counts as an
 * invocation, which is the drift the shared recogniser exists to prevent.
 *
 * Quote removal has already run by the time an argv0 reaches here, so `\git`
 * and `"git"` are both the word `git`.
 */
export function argv0Is(word: string | undefined, name: string): boolean {
  if (word === undefined) return false;
  return programName(word) === name;
}

/** A program word's final path segment: `/usr/bin/env` → `env`, a bare `bash` → `bash`. */
function programName(word: string): string {
  return word.slice(word.lastIndexOf("/") + 1);
}

/**
 * A literal path read against a base directory: an absolute path stands alone,
 * a relative one needs a literal base and is null without one.
 */
export function resolvePath(base: string | null, path: string): string | null {
  return isAbsolute(path) ? path : base === null ? null : resolve(base, path);
}

/**
 * Expand a leading `~` / `~/…` to the hook process's home, which runs as the
 * same OS user as the session's shell. Read at call time so a test that sets
 * HOME is honoured. `~user` is left as is (unexpanded).
 */
export function expandHome(word: string): string {
  if (word !== "~" && !word.startsWith("~/")) return word;
  const home = process.env.HOME || homedir();
  return home + word.slice(1);
}

/** An unresolvable running directory naming the word that made it so. */
function unresolvable(word: string): RunningDirectory {
  return { dir: null, word, moved: true };
}

/**
 * Apply a `cd` (or one `-C` step) to the running directory. Home expansion
 * lives HERE, not in `expandDirectory`, because this is the one step every
 * directory word ends in — including the raw `-C` chain `commit_target_repo`
 * replays from an invocation's argv.
 */
export function changeDirectory(cwd: RunningDirectory, raw: string | undefined): RunningDirectory {
  if (raw === undefined || raw === "-") return unresolvable(raw ?? "cd");
  const argument = expandHome(raw);
  const unread = isUnexpanded(argument);
  const dir = unread ? null : resolvePath(cwd.dir, argument);
  const next: RunningDirectory = unread
    ? unresolvable(argument)
    : { dir, word: dir === null ? (cwd.word ?? argument) : null, moved: true };
  // A step from an unproven folder stays unproven unless it names an absolute one.
  if (cwd.unsure === undefined || (!unread && isAbsolute(argument))) return next;
  const from = (base: string | null): string | null => (unread ? null : resolvePath(base, argument));
  const { part, dirs, meant } = cwd.unsure;
  return {
    ...next,
    unsure: { part, dirs: unique([...dirs.map(from), dir]), ...(meant === undefined ? {} : { meant: from(meant) }) },
  };
}

/** `cd`'s own options (`-L`, `-P`, `-e`, `-@`), alone or combined (`-Pe`). */
const CD_OPTION = /^-[LPe@]+$/;

/**
 * The operand of a `cd` / `pushd` argv: its options are skipped and `--` ends
 * them. Undefined when there is none (a bare `cd`).
 */
function directoryOperand(argv: readonly string[]): string | undefined {
  let i = 1;
  while (i < argv.length && CD_OPTION.test(argv[i] as string)) i++;
  if (argv[i] === "--") i++;
  return argv[i];
}

/**
 * Apply a `cd` / `pushd` argv. With `CDPATH` set and non-empty in the
 * resolver's environment, a relative operand not beginning with `.` or `..` is
 * searched along it first, so its directory cannot be named.
 */
function changeDirectoryBuiltin(cwd: RunningDirectory, argv: readonly string[]): RunningDirectory {
  const operand = directoryOperand(argv);
  const cdpath = process.env.CDPATH;
  if (
    operand !== undefined &&
    operand !== "-" &&
    cdpath !== undefined &&
    cdpath !== "" &&
    !isUnexpanded(operand) &&
    !isAbsolute(operand) &&
    !/^\.\.?(\/|$)/.test(operand)
  ) {
    return unresolvable("the `CDPATH` search path");
  }
  return changeDirectory(cwd, operand);
}

/** A `NAME=value` binding (a command prefix, an `env` operand, an `export` operand). */
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

/**
 * The state a simple command can change in the shell that runs it. A subshell
 * scope saves the whole frame on `(` and restores it on `)`; a brace group
 * saves nothing. New shell state (a `pushd` stack, in-command variables) is a
 * new field here plus a row in `SHELL_BUILTINS`.
 */
export interface ShellFrame {
  /** The directory the next command runs in. */
  cwd: RunningDirectory;
  /**
   * `NAME=value` bindings an in-command `export` put in the environment: every
   * later command in this shell runs under them (`export GIT_DIR=x; git commit`).
   */
  exported: readonly string[];
  /**
   * The modelled `pushd` directory stack BELOW the running directory, top last.
   * `popd` returns to its top; a subshell restores it with the rest of the frame.
   */
  stack: readonly RunningDirectory[];
  /**
   * In-command shell variables (STE-613 item 5): NAME → its literal value, or
   * null when it is bound to something the resolver cannot expand (a
   * substitution, a loop variable, an unbound name). A name absent from the
   * map is unbound. `exported` marks the names a child shell inherits.
   */
  vars: ReadonlyMap<string, ShellVariable>;
  /**
   * The home folder `~` and `$HOME` stand for; absent when the command mentions
   * `HOME` in any other way, and then neither is read.
   */
  home?: string;
}

/** One in-command variable binding. */
export interface ShellVariable {
  value: string | null;
  exported: boolean;
  /** Set when a part that may not have been reached chose this value. */
  unsure?: { part: string; values: (string | null)[] };
}

/** No word of the reading carries a quoted `$`: every reference may expand. */
const NO_LITERALS: ReadonlySet<string> = new Set();

/**
 * Bind NAME to a value the resolver cannot expand, keeping whether a child
 * shell inherits it.
 */
function forgetValue(vars: Map<string, ShellVariable>, name: string): void {
  vars.set(name, { value: null, exported: vars.get(name)?.exported ?? false });
}

/** A `$NAME` / `${NAME}` reference inside a word. */
const VARIABLE_REFERENCE = /\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))/g;

/**
 * Expand the variable references of a DIRECTORY word against the frame's
 * bindings. The word comes back unchanged — and so stays unexpanded, under the
 * STE-597 rule — when any reference is unbound or bound to an unexpandable
 * value, or when the word carried a quoted `$` (`'$B'`, `\$B`) the shell never
 * expands (`literal`).
 */
export function expandVariables(
  word: string,
  vars: ShellFrame["vars"],
  literal: ReadonlySet<string>,
  home?: string,
): string {
  if (!word.includes("$") || literal.has(word)) return word;
  let complete = true;
  const out = word.replace(VARIABLE_REFERENCE, (ref, braced: string | undefined, bare: string | undefined) => {
    const name = (braced ?? bare) as string;
    const value = name === "HOME" ? (home ?? null) : (vars.get(name)?.value ?? null);
    if (value === null) complete = false;
    return value ?? ref;
  });
  return complete && !isUnexpanded(out) ? out : word;
}

/** `$(pwd)`, `$(pwd -P)`, `$(pwd -L)`, `` `pwd` `` — the running directory. */
const PWD_SPAN = /^(?:\$\(\s*pwd(?:\s+-[LP])?\s*\)|`\s*pwd(?:\s+-[LP])?\s*`)$/;
/** `$(git rev-parse --show-toplevel)` / `$(git -C DIR rev-parse --show-toplevel)` — a checkout root. */
const TOPLEVEL_SPAN = /^\$\(\s*git\s+(?:-C\s+([^\s$`~'"()]+)\s+)?rev-parse\s+--show-toplevel\s*\)$/;
/** `$PWD` / `${PWD}` at the start of the rest of a word. */
const PWD_VARIABLE = /^\$(?:\{PWD\}|PWD(?![A-Za-z0-9_]))/;

/**
 * Expand the FIXED computed directories of a directory word (STE-613 item 6):
 * the running directory's own spellings, and the checkout root of the running
 * directory (or of a literal DIR) through the injected root lookup. Only a
 * substitution standing at the word's own level is read — one nested inside
 * another (`$(dirname $(pwd))`) is part of that other, which stays as written
 * and so unexpanded, like every other substitution. A `$PWD` the command itself
 * bound is left to the variable expansion.
 */
export function expandFixedDirectories(
  word: string,
  frame: ShellFrame,
  literal: ReadonlySet<string>,
  roots: CheckoutRootLookup | undefined,
): string {
  const here = frame.cwd.dir;
  if (here === null || literal.has(word) || !(word.includes("$") || word.includes("`"))) return word;
  const fixed = (span: string): string | null => {
    if (PWD_SPAN.test(span)) return here;
    const top = roots === undefined ? null : TOPLEVEL_SPAN.exec(span);
    if (top === null || roots === undefined) return null;
    const target = top[1] === undefined ? here : resolvePath(here, top[1]);
    return target === null ? null : roots(target);
  };
  let out = "";
  let i = 0;
  while (i < word.length) {
    const ch = word[i] as string;
    let end = -1;
    if (ch === "$" && word[i + 1] === "(") end = readSubstitution(word, i);
    else if (ch === "`") end = word.indexOf("`", i + 1) + 1 || word.length;
    if (end > i) {
      const span = word.slice(i, end);
      out += fixed(span) ?? span;
      i = end;
      continue;
    }
    const variable = ch === "$" && !frame.vars.has("PWD") ? PWD_VARIABLE.exec(word.slice(i)) : null;
    if (variable !== null) {
      out += here;
      i += variable[0].length;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * THE directory-word expander: its fixed computed directories, then its
 * variables. Every directory word the walk reads (`cd` / `pushd` operands,
 * `env -C` / `sudo -D` values, git `-C` values, assignment values) goes
 * through it; a leading `~` is left to `changeDirectory`, or rewritten to
 * `$HOME` when the home folder is not to be read, so that it stays unread.
 */
function expandDirectory(
  word: string,
  frame: ShellFrame,
  literal: ReadonlySet<string>,
  roots: CheckoutRootLookup | undefined,
): string {
  // A quoted leading `~` is a directory literally named `~`: pin it as relative
  // so `changeDirectory` never reads it as home (it stays unplaced, never wrong).
  if (word.startsWith("~") && literal.has(word)) return `./${word}`;
  if (frame.home === undefined && (word === "~" || word.startsWith("~/"))) return `$HOME${word.slice(1)}`;
  return expandVariables(expandFixedDirectories(word, frame, literal, roots), frame.vars, literal, frame.home);
}

// ---------------------------------------------------------------------------
// Parts that may not have been reached.
// ---------------------------------------------------------------------------

/** The most alternatives kept for one folder or value; past it, "not literal" stands for the rest. */
const MAX_ALTERNATIVES = 16;

function unique(values: readonly (string | null)[]): (string | null)[] {
  const all = [...new Set(values)];
  return all.length <= MAX_ALTERNATIVES ? all : [...new Set([...all.slice(0, MAX_ALTERNATIVES), null])];
}

/** Every folder this running directory could be. */
function possibleDirs(cwd: RunningDirectory): (string | null)[] {
  return cwd.unsure?.dirs ?? [cwd.dir];
}

/** Every value a binding could hold; an unbound name expands to nothing. */
function possibleValues(v: ShellVariable | undefined): (string | null)[] {
  return v === undefined ? [""] : (v.unsure?.values ?? [v.value]);
}

/** A word that reads the running directory: `$PWD`, `$(pwd)` or the checkout root. */
const READS_RUNNING_DIRECTORY = /\$\{?PWD\b|(?:\$\(|`)\s*pwd\b|rev-parse\s+--show-toplevel/;

/** A word that names the home folder: a leading `~`, or `$HOME` anywhere. */
const HOME_WORD = /^~(?:\/|$)|\$(?:HOME(?![A-Za-z0-9_])|\{HOME\})/;

/**
 * Every value a directory word could expand to, when it uses a variable or a
 * running directory that a part that may not have been reached chose; else null.
 */
function wordUnsure(
  word: string,
  frame: ShellFrame,
  literal: ReadonlySet<string>,
  roots: CheckoutRootLookup | undefined,
): { part: string; values: (string | null)[] } | null {
  if (literal.has(word)) return null;
  if (frame.home === undefined && HOME_WORD.test(word)) return { part: HOME_NOT_READ, values: [null] };
  if (!(word.includes("$") || word.includes("`"))) return null;
  let part: string | null = null;
  let frames: ShellFrame[] = [frame];
  /** True once alternatives were left out: "not literal" then stands for them. */
  let cut = false;
  const keepSome = (all: ShellFrame[]): ShellFrame[] => {
    cut ||= all.length > MAX_ALTERNATIVES;
    return all.slice(0, MAX_ALTERNATIVES);
  };
  const names = new Set([...word.matchAll(VARIABLE_REFERENCE)].map((m) => (m[1] ?? m[2]) as string));
  for (const name of names) {
    const bound = frame.vars.get(name);
    if (bound?.unsure === undefined) continue;
    part ??= bound.unsure.part;
    frames = keepSome(
      frames.flatMap((f) =>
        bound.unsure!.values.map((value) => ({
          ...f,
          vars: new Map(f.vars).set(name, { value, exported: bound.exported }),
        })),
      ),
    );
  }
  const running = frame.cwd.unsure;
  if (running !== undefined && !frame.vars.has("PWD") && READS_RUNNING_DIRECTORY.test(word)) {
    part ??= running.part;
    frames = keepSome(frames.flatMap((f) => running.dirs.map((dir) => ({ ...f, cwd: { dir, word: null, moved: true } }))));
  }
  if (part === null) return null;
  const values: (string | null)[] = frames.map((f) => {
    const out = expandHome(expandDirectory(word, f, literal, roots));
    return isUnexpanded(out) || out.length > MAX_BOUND_VALUE ? null : out;
  });
  return { part, values: unique(cut ? [null, ...values] : values) };
}

/**
 * `next`, reached from `from` by the directory word `word`: unproven when what
 * the word uses is. An empty word stays in `from`, except that a `cd` without a
 * word goes home (`bareIsHome`).
 */
function stepUnsure(
  next: RunningDirectory,
  from: RunningDirectory,
  word: string,
  frame: ShellFrame,
  literal: ReadonlySet<string>,
  roots: CheckoutRootLookup | undefined,
  bareIsHome = false,
): RunningDirectory {
  const used = wordUnsure(word, frame, literal, roots);
  if (used === null) return next;
  const dirs = possibleDirs(from).flatMap((base) => used.values.map((v) => (v === null || (v === "" && bareIsHome) ? null : resolvePath(base, v))));
  return { ...next, unsure: { part: used.part, dirs: unique(dirs) } };
}

/** `from`, moved by the directory word `word` as written. */
function enterDirectory(
  from: RunningDirectory,
  word: string,
  frame: ShellFrame,
  literal: ReadonlySet<string>,
  roots: CheckoutRootLookup | undefined,
): RunningDirectory {
  const next = changeDirectory(from, expandDirectory(word, frame, literal, roots));
  return stepUnsure(next, from, word, frame, literal, roots);
}

/** The folder a command works in: `here`, moved by each `-C` of a git argv. */
function commandDirectory(
  argv: readonly string[],
  here: RunningDirectory,
  frame: ShellFrame,
  literal: ReadonlySet<string>,
  roots: CheckoutRootLookup | undefined,
): RunningDirectory {
  let cwd = here;
  if (!argv0Is(argv[0], "git")) return cwd;
  let i = 1;
  while (i < argv.length && (argv[i] as string).startsWith("-")) {
    const token = argv[i] as string;
    const attached = token.startsWith("-C") && token.length > 2;
    const value = token === "-C" ? argv[i + 1] : attached ? token.slice(2) : undefined;
    if (value !== undefined) {
      const quoted = attached && literal.has(token) ? new Set([value]) : literal;
      cwd = enterDirectory(cwd, value, frame, quoted, roots);
    }
    i += token === "-C" || GIT_VALUE_GLOBAL_OPTIONS.has(token) ? 2 : 1;
  }
  return cwd;
}

/** A `cd` / `pushd` whose operand uses an unproven value leaves an unproven folder behind. */
function builtinUnsure(
  after: ShellFrame,
  before: ShellFrame,
  argv: readonly string[],
  literal: ReadonlySet<string>,
  roots: CheckoutRootLookup | undefined,
): ShellFrame {
  const words = argv[0] === "builtin" ? argv.slice(1) : argv;
  if (words[0] !== "cd" && words[0] !== "pushd") return after;
  const operand = directoryOperand(words.filter((w) => w !== "-n"));
  if (operand === undefined) return after;
  if (after.cwd !== before.cwd) {
    return { ...after, cwd: stepUnsure(after.cwd, before.cwd, operand, before, literal, roots, true) };
  }
  if (after.stack.length <= before.stack.length) return after;
  const top = after.stack[after.stack.length - 1] as RunningDirectory;
  return { ...after, stack: [...after.stack.slice(0, -1), stepUnsure(top, before.cwd, operand, before, literal, roots, true)] };
}

/**
 * `keep`, with every folder and value that differs in `other` marked as not
 * proven: either of the two may be the one the shell holds. `moves` says which
 * of them the part that may not run leads to.
 */
function eitherFrame(keep: ShellFrame, other: ShellFrame, part: string, moves: "keep" | "other" = "keep"): ShellFrame {
  const either = (a: RunningDirectory, b: RunningDirectory): RunningDirectory => {
    if (a === b) return a;
    const mover = moves === "keep" ? a : b;
    const meant = mover.unsure?.meant !== undefined ? mover.unsure.meant : mover.dir;
    const dirs = unique([...possibleDirs(a), ...possibleDirs(b)]);
    return { ...a, unsure: { part, dirs, ...(meant === a.dir ? {} : { meant }) } };
  };
  const vars = new Map(keep.vars);
  for (const [name, v] of keep.vars) {
    const o = other.vars.get(name);
    if (o !== v) vars.set(name, { ...v, unsure: { part, values: unique([...possibleValues(v), ...possibleValues(o)]) } });
  }
  let { stack } = keep;
  if (stack !== other.stack && stack.length === other.stack.length) {
    stack = stack.map((d, i) => either(d, other.stack[i] as RunningDirectory));
  } else if (stack !== other.stack) {
    // Entries can't be paired: each may be any of them.
    const dirs = unique([...new Set([...stack, ...other.stack, other.cwd])].flatMap(possibleDirs));
    stack = stack.map((d) => ({ ...d, unsure: { ...d.unsure, part, dirs } }));
  }
  return { ...keep, cwd: either(keep.cwd, other.cwd), vars, stack };
}

/**
 * `end`, with its folder, values and stack marked as not known: the reading that
 * began in `start` held a compound whose end was never seen, named by `part`.
 */
function unsettledFrame(end: ShellFrame, start: ShellFrame, part: string): ShellFrame {
  const anyDir = (...from: RunningDirectory[]) => ({ part, dirs: unique([...from.flatMap(possibleDirs), null]), meant: null });
  const vars = new Map(end.vars);
  for (const [name, v] of end.vars) {
    vars.set(name, { ...v, unsure: { part, values: unique([...possibleValues(start.vars.get(name)), ...possibleValues(v), null]) } });
  }
  const stack = end.stack.map((d) => ({ ...d, unsure: anyDir(d) }));
  return { ...end, cwd: { ...end.cwd, unsure: anyDir(start.cwd, end.cwd) }, vars, stack };
}

/** One compound body (or the whole reading): its and-or list and the parts still open. */
interface Level {
  kind: "top" | "if" | "loop" | "brace" | "sub" | "arm";
  /** The `case` arm this level is, for `kind: "arm"`. */
  arm?: number;
  /** The frame before the body that may not run, and the name of that part. */
  start?: ShellFrame;
  part?: string;
  /** The frame before a body that is this one compound (a function's, or a loop's without `do`), and whose body it is. */
  bodyStart?: ShellFrame;
  bodyOf?: string;
  /** How many commands had been read when this compound began. */
  opened?: number;
  /** The `case` whose arms were last read here, with the frame before its first arm. */
  lastCase?: { id: number; frame: ShellFrame };
  /** The frame before a `for` / `select` header bound its variable. */
  headerStart?: ShellFrame;
  /** The frame before the current command, and the `|` or `&` that may run it apart from the shell. */
  commandStart?: ShellFrame;
  apart?: string;
  /** Whether a command of the current and-or list was negated. */
  negated?: boolean;
  /** The folder a later branch of an `if` starts in, as the branch itself reads it. */
  entered?: RunningDirectory;
  /** True while the list so far is made of commands that do not stop a `&&` chain. */
  exempt: boolean;
  commandExempt?: boolean;
  andStart?: ShellFrame;
  orStart?: ShellFrame;
  /** The frame before the current and-or list. */
  listStart?: ShellFrame;
  /** The folders the commands of that list began in. */
  trail?: RunningDirectory[];
  /** The folder behind a `||`, as that part reads it and as the commands after it do. */
  behindOr?: { read: RunningDirectory; after: RunningDirectory };
}

/**
 * True when a `&&` after this command is still reached: a `cd`, an `export` of
 * assignments, plain assignments, `true` or `:`. An assignment with a command
 * substitution takes the substitution's status, so it is not one of them.
 */
function keepsChain(words: readonly string[], substitutes: boolean): boolean {
  const [first] = words;
  if (first === "cd" || first === "true" || first === ":") return true;
  if (substitutes) return false;
  const operands = first === "export" ? words.slice(1) : words;
  return operands.every((w) => ASSIGNMENT.test(w));
}

/** What may follow a loop header before its body: its `do`, or the `in` that a newline put off. */
const HEADER_NEXT: ReadonlySet<string> = new Set(["do", "in"]);

/** The word that ends a compound body, with the kind of body it ends. */
const CLOSERS: ReadonlyMap<string, Level["kind"]> = new Map([["}", "brace"], ["fi", "if"], ["done", "loop"]]);

/**
 * Follows the connectors and compound bodies of one reading, marking what a part
 * that may not have been reached changed once that part ends.
 */
class Reach {
  private readonly levels: Level[] = [{ kind: "top", exempt: true }];
  /** The open lists that `&` or `|&` ends, with the frame and the bodies they began in. */
  private readonly lists: { part: "|" | "&"; frame: ShellFrame; levels: Level[]; joined?: boolean }[] = [];

  /** Compounds that were left without their closer: which commands were read since each began. */
  readonly unended: { from: number; to: number; part: string }[] = [];

  /** `read` counts the commands read so far. */
  constructor(public frame: ShellFrame, private readonly read: () => number) {}

  private get top(): Level {
    return this.levels[this.levels.length - 1] as Level;
  }

  private mark(start: ShellFrame | undefined, part: string): void {
    if (start !== undefined) this.frame = eitherFrame(this.frame, start, part);
  }

  /** A branch that didn't move leaves the folder the branch before it moves to as the one meant. */
  private leaveBranch(level: Level): void {
    const { cwd } = this.frame;
    if (level.entered === undefined || cwd !== level.entered || cwd.unsure === undefined) return;
    const { part, dirs } = cwd.unsure;
    this.frame = { ...this.frame, cwd: { ...cwd, unsure: { part, dirs } } };
  }

  private finishCommand(level: Level): void {
    if (level.commandStart === undefined) return;
    if (level.apart !== undefined) this.mark(level.commandStart, level.apart);
    level.exempt &&= level.commandExempt === true;
    level.commandStart = undefined;
    level.apart = undefined;
  }

  /**
   * Behind `cd X && b ||` the `cd` may be what failed, so that part's folder is
   * any the list was in. After the part the `cd` counts again (`cd X || exit`).
   */
  private enterOr(level: Level): void {
    const { cwd } = this.frame;
    const trail = level.trail ?? [];
    if (trail.every((d) => d === cwd)) return;
    const dirs = unique([...trail, cwd].flatMap(possibleDirs));
    const read = { ...cwd, unsure: { ...cwd.unsure, part: "||", dirs } };
    level.behindOr = { read, after: cwd };
    this.frame = { ...this.frame, cwd: read };
  }

  private leaveOr(level: Level): void {
    if (level.behindOr !== undefined && this.frame.cwd === level.behindOr.read) {
      this.frame = { ...this.frame, cwd: level.behindOr.after };
    }
    level.behindOr = undefined;
  }

  private endChain(level: Level = this.top): void {
    this.finishCommand(level);
    this.leaveOr(level);
    this.mark(level.orStart, "||");
    this.mark(level.andStart, "&&");
    level.orStart = level.andStart = undefined;
    level.exempt = true;
  }

  /** A command begins, joined to the one before it by `before`. */
  command(before: Connector | undefined, exempt: boolean, piped: boolean): void {
    const level = this.top;
    if (before === "|") {
      level.apart = "|";
      this.finishCommand(level);
    } else if (before === "&&") {
      this.finishCommand(level);
      this.leaveOr(level);
      this.mark(level.orStart, "||");
      level.orStart = undefined;
      if (!level.exempt) level.andStart ??= this.frame;
    } else if (before === "||") {
      this.finishCommand(level);
      this.leaveOr(level);
      this.mark(level.orStart, "||");
      this.mark(level.andStart, "&&");
      level.andStart = undefined;
      level.orStart = this.frame;
      this.enterOr(level);
    } else {
      this.endChain(level);
      level.negated = false;
      level.listStart = this.frame;
      level.trail = [];
    }
    // Within the `||` part, the folder it was entered in stands for itself.
    const began = level.behindOr?.read === this.frame.cwd ? level.behindOr.after : this.frame.cwd;
    if (level.trail?.includes(began) === false) level.trail.push(began);
    if (before === "&&" || before === "||") {
      const list = this.lists[this.lists.length - 1];
      if (list?.levels.at(-1) === level) list.joined = true;
    }
    level.commandStart = this.frame;
    level.commandExempt = exempt;
    level.apart = piped || before === "|" ? "|" : undefined;
  }

  open(level: Omit<Level, "exempt">): void {
    this.levels.push({ ...level, exempt: true });
  }

  /** The next branch of the open `if` or loop: it may not run. */
  branch(kind: "if" | "loop", part: string): void {
    const level = this.top;
    if (level.kind !== kind) return;
    if (part === "if" && level.andStart !== undefined && level.negated !== true) {
      // `if a && cd X; then` runs its body only when the whole chain ran.
      this.finishCommand(level);
      const ran = this.frame;
      this.endChain(level);
      level.start = this.frame;
      level.part = part;
      this.frame = ran;
      return;
    }
    this.endChain(level);
    this.leaveBranch(level);
    const other = kind === "if" && level.start !== undefined ? level.start.cwd : undefined;
    this.mark(level.start, level.part as string);
    if (other !== undefined) this.startOver(level, other);
    level.start = level.headerStart ?? this.frame;
    level.part = part;
  }

  /** This branch or arm runs instead of the ones before it, so it starts where they did: in `other`. */
  private startOver(level: Level, other: RunningDirectory): void {
    const { cwd } = this.frame;
    if (cwd.unsure === undefined || cwd === other) return;
    const meant = other.unsure?.meant !== undefined ? other.unsure.meant : other.dir;
    this.frame = { ...this.frame, cwd: { ...cwd, unsure: { ...cwd.unsure, meant } } };
    level.entered = this.frame.cwd;
  }

  /** The word the open `if` / loop was opened with, or `elif` / `else` for its later branches. */
  get part(): string | undefined {
    return this.top.part;
  }

  private pop(ended = false): void {
    const level = this.top;
    if (!ended && level.opened !== undefined) {
      this.unended.push({ from: level.opened, to: this.read(), part: level.part ?? (level.kind === "brace" ? "{" : level.kind) });
    }
    this.endChain(level);
    this.leaveBranch(level);
    if (level.part !== undefined) this.mark(level.start, level.part);
    this.mark(level.bodyStart, level.bodyOf ?? "function");
    this.levels.pop();
  }

  /** The closer of a `kind` body; `piped` when the whole compound feeds a pipe. */
  close(kind: Level["kind"], piped: boolean): void {
    const level = this.top;
    if (level.kind !== kind || this.levels.length === 1) return;
    this.pop(true);
    // `fi &` runs the whole list of that `if` apart from the shell, though the list was opened at its `fi`.
    const list = this.lists[this.lists.length - 1];
    if (piped) this.top.apart = "|";
    else if (list?.levels.includes(level)) {
      if (list.part === "&") this.mark(this.top.listStart, "&");
      else this.top.apart = list.part;
    }
  }

  /**
   * A list that `&` or `|&` ends begins. It is no body of its own: a compound
   * may open or end inside it (`if a & then`, `fi & b`).
   */
  openList(part: "|" | "&"): void {
    this.endChain();
    this.lists.push({ part, frame: this.frame, levels: [...this.levels] });
  }

  /**
   * That list ends: the shell keeps the folder from before it, unless a compound
   * straddles its edge or it is a chain: of `a && b &`, zsh runs `a` in the shell.
   */
  closeList(): void {
    const list = this.lists.pop();
    if (list === undefined) return;
    this.endChain();
    const whole = list.levels.length === this.levels.length && list.levels.every((l, i) => l === this.levels[i]);
    this.frame = whole && list.part === "&" && list.joined !== true ? list.frame : eitherFrame(list.frame, this.frame, list.part, "other");
  }

  /** Leave the `case` arms that are not in `arms`. */
  leaveArms(arms: readonly number[]): void {
    const still = new Set(arms);
    const gone = this.levels.findIndex((l) => l.kind === "arm" && !still.has(l.arm as number));
    const floor = this.levels.map((l) => l.kind).lastIndexOf("sub");
    if (gone > floor) while (this.levels.length > gone) this.pop();
  }

  /** Leave the `case` arms the next segment is not in, and enter the ones it is. */
  arms(arms: readonly number[], cases: readonly number[], before: Connector | undefined): Connector | undefined {
    this.leaveArms(arms);
    const open = new Set(this.levels.map((l) => l.arm));
    for (const [depth, arm] of arms.entries()) {
      if (open.has(arm)) continue;
      this.command(before, false, false);
      const outer = this.top;
      const id = cases[depth] as number;
      if (outer.lastCase?.id !== id) outer.lastCase = { id, frame: this.frame };
      this.open({ kind: "arm", arm, start: this.frame, part: "case" });
      this.startOver(this.top, outer.lastCase.frame.cwd);
      before = undefined;
    }
    return before;
  }

  /** Close every body down to and including the innermost subshell. */
  closeSubshell(): void {
    while (this.levels.length > 1 && this.top.kind !== "sub") this.pop();
    if (this.levels.length > 1) this.pop();
  }

  /** The frame once every open part has ended. */
  finish(): ShellFrame {
    while (this.levels.length > 1) this.pop();
    this.endChain();
    return this.frame;
  }

  /**
   * Read the reserved words that lead a segment and begin its command.
   * `functionBody` says a function header is waiting for its body; the result
   * says whether it still is. A loop header may wait as well: a body without
   * `do` is one compound, or in zsh one command.
   */
  segment(item: Extract<LexItem, { kind: "segment" }>, before: Connector | undefined, functionBody: boolean): boolean {
    const words = item.words.slice(leadingRedirections(item.words, item.quotedOperator));
    let k = 0;
    let negated = false;
    let closed = false;
    let bodyOf = functionBody ? "function" : undefined;
    const header = this.top;
    if (header.headerStart !== undefined && header.start === undefined && words[0] !== undefined && !HEADER_NEXT.has(words[0])) {
      bodyOf = header.part;
      this.endChain(header);
      this.levels.pop();
    }
    const compound = (kind: "if" | "loop" | "brace", rest: Omit<Level, "exempt" | "kind"> = {}): void => {
      this.command(before, false, false);
      this.open({ kind, opened: this.read(), ...rest, ...(bodyOf === undefined ? {} : { bodyStart: this.frame, bodyOf }) });
      before = undefined;
      bodyOf = undefined;
      functionBody = false;
    };
    for (; k < words.length; k++) {
      const w = words[k] as string;
      if (w === "!" || w === "time" || w === "-p") negated = true;
      else if (w === "function" && k + 1 < words.length) {
        functionBody = true;
        bodyOf = "function";
        k += 1;
      } else if (w === "{") compound("brace");
      else if (w === "if") compound("if");
      else if (w === "while" || w === "until") compound("loop", { part: w });
      else if (w === "then") {
        if (this.part === undefined) this.branch("if", "if");
      } else if (w === "elif" || w === "else") this.branch("if", w);
      else if (w === "do") this.branch("loop", this.part ?? "for");
      else if (CLOSERS.has(w)) {
        this.close(CLOSERS.get(w) as Level["kind"], item.pipe === true);
        closed = true;
      } else break;
    }
    const rest = words.slice(k);
    const first = rest[0];
    // Only redirections can follow a closer (`} > log`): no command begins.
    if (first === undefined || closed) return functionBody;
    if (HEADER_WORDS.has(first)) {
      compound("loop", { part: first, headerStart: this.frame });
      return false;
    }
    const substitutes = item.subs.some((s) => s.arithmetic !== true);
    this.command(before, !negated && keepsChain(rest, substitutes), item.pipe === true);
    if (negated) this.top.negated = true;
    if (bodyOf !== undefined) this.top.apart = bodyOf;
    return false;
  }
}

/**
 * Bind `NAME=value` words in order; a value that does not expand binds null. A
 * fixed computed directory (`R=$(pwd)`) binds the directory at binding time.
 */
/**
 * The longest bound value the model keeps. A binding may reference itself
 * (`A=$A$A`), so a chain of them doubles the value at every step: 28 links
 * exhausted the heap and threw inside the guard, measured on the shipped bytes.
 * A gate that crashes is worse than one that says "I cannot tell", so a value
 * past this length binds null — unresolvable, never a guess (STE-613 review).
 */
export const MAX_BOUND_VALUE = 4096;

function bindAssignments(
  frame: ShellFrame,
  words: readonly string[],
  literal: ReadonlySet<string>,
  exported: boolean,
  roots?: CheckoutRootLookup,
): ShellFrame {
  const vars = new Map(frame.vars);
  for (const w of words) {
    const eq = w.indexOf("=");
    const name = w.slice(0, eq);
    const raw = w.slice(eq + 1);
    const value =
      raw.includes("$") && literal.has(w)
        ? null
        : expandDirectory(literal.has(w) ? raw : homeTilde(raw, frame), { ...frame, vars }, NO_LITERALS, roots);
    const keep = value !== null && !isUnexpanded(value) && value.length <= MAX_BOUND_VALUE;
    const quotedTilde = literal.has(w) && raw.startsWith("~");
    const unsure = quotedTilde ? null : wordUnsure(raw, { ...frame, vars }, literal.has(w) ? literal : NO_LITERALS, roots);
    vars.set(name, {
      value: keep ? value : null,
      exported: exported || (vars.get(name)?.exported ?? false),
      ...(unsure === null ? {} : { unsure }),
    });
  }
  return { ...frame, vars };
}

/** An assigned value with its unquoted leading `~` read as the home folder, when that is known. */
function homeTilde(raw: string, frame: ShellFrame): string {
  return frame.home === undefined ? raw : expandHome(raw);
}

/** A shell variable name. */
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Builtins that set or remove a variable in ways the resolver does not model
 * value-wise (`read B`, `declare B=…`, `local`, `printf -v B`): every name they
 * mention becomes unexpandable. `unset` removes the binding outright.
 */
const VARIABLE_WRITERS: ReadonlySet<string> = new Set([
  "read", "mapfile", "readarray", "getopts", "printf", "declare", "typeset", "local", "readonly", "let",
]);

/** Apply a segment's effect on the variable map, if it has one. */
function applyVariableEffects(
  frame: ShellFrame,
  argv: readonly string[],
  literal: ReadonlySet<string>,
  roots?: CheckoutRootLookup,
): ShellFrame {
  const argv0 = argv[0] as string;
  const operands = argv.slice(1);
  if (argv0 === "export") {
    const vars = new Map(frame.vars);
    for (const a of operands) {
      const known = vars.get(a);
      if (NAME.test(a) && known !== undefined) vars.set(a, { ...known, exported: true });
    }
    return bindAssignments({ ...frame, vars }, operands.filter((a) => ASSIGNMENT.test(a)), literal, true, roots);
  }
  if (argv0 === "unset") {
    const vars = new Map(frame.vars);
    for (const a of operands) vars.delete(a);
    return { ...frame, vars };
  }
  if (argv0 === "source" || argv0 === ".") {
    // A sourced file may set anything: every binding stops being known.
    const vars = new Map([...frame.vars].map(([k, v]) => [k, { ...v, value: null }] as const));
    return { ...frame, vars };
  }
  if (VARIABLE_WRITERS.has(argv0)) {
    const vars = new Map(frame.vars);
    for (const a of operands) {
      const name = a.replace(/[+]?=.*$/, "");
      if (NAME.test(name)) forgetValue(vars, name);
    }
    return { ...frame, vars };
  }
  return frame;
}

/**
 * Expand the `-C` values of a git argv's global options — directory words —
 * and nothing else: a `-c` / `--git-dir` value stays as written (STE-597).
 */
function expandGitDirectories(
  argv: string[],
  frame: ShellFrame,
  literal: ReadonlySet<string>,
  roots: CheckoutRootLookup | undefined,
): string[] {
  if (!argv0Is(argv[0], "git")) return argv;
  const out = argv.slice();
  let i = 1;
  while (i < out.length && (out[i] as string).startsWith("-")) {
    const token = out[i] as string;
    if (token === "-C" && i + 1 < out.length) {
      out[i + 1] = expandDirectory(out[i + 1] as string, frame, literal, roots);
      i += 2;
    } else if (token.startsWith("-C") && token.length > 2) {
      if (!literal.has(token)) out[i] = `-C${expandDirectory(token.slice(2), frame, NO_LITERALS, roots)}`;
      i += 1;
    } else if (GIT_VALUE_GLOBAL_OPTIONS.has(token)) i += 2;
    else i += 1;
  }
  // The subcommand word is never replaced by a variable's value: the assignment
  // that set it may not run (`s=commit; false && s=status; git $s`), so it stays
  // unexpanded and its readers treat it as unreadable (review round 2).
  return out;
}

/** A `+N` / `-N` stack index: rotates a stack the resolver does not model. */
const STACK_INDEX = /^[+-]\d+$/;

/**
 * `pushd DIR` moves and pushes; `pushd -n DIR` pushes without moving. A bare
 * `pushd` (swap) and `pushd +N` / `-N` (rotate) are unresolvable.
 */
function pushDirectory(frame: ShellFrame, argv: readonly string[]): ShellFrame {
  const noMove = argv.slice(1).includes("-n");
  const rest = [argv[0] as string, ...argv.slice(1).filter((a) => a !== "-n")];
  const operand = directoryOperand(rest);
  if (operand === undefined || STACK_INDEX.test(operand)) {
    return { ...frame, cwd: unresolvable(operand ?? "pushd") };
  }
  const target = changeDirectoryBuiltin(frame.cwd, rest);
  if (noMove) return { ...frame, stack: [...frame.stack, target] };
  return { ...frame, cwd: target, stack: [...frame.stack, frame.cwd] };
}

/**
 * `popd` returns to the top of the modelled stack; `popd -n` drops it without
 * moving. An empty modelled stack and `popd +N` / `-N` are unresolvable.
 */
function popDirectory(frame: ShellFrame, argv: readonly string[]): ShellFrame {
  const operands = argv.slice(1).filter((a) => a !== "-n" && a !== "--");
  const index = operands.find((a) => STACK_INDEX.test(a));
  if (index !== undefined) return { ...frame, cwd: unresolvable(index) };
  const top = frame.stack[frame.stack.length - 1];
  if (top === undefined) return { ...frame, cwd: unresolvable("popd (an empty modelled directory stack)") };
  const stack = frame.stack.slice(0, -1);
  return argv.slice(1).includes("-n") ? { ...frame, stack } : { ...frame, cwd: top, stack };
}

/** A builtin that changes the running shell's own frame, keyed by argv0. */
export type ShellBuiltin = (frame: ShellFrame, argv: readonly string[]) => ShellFrame;

/**
 * Builtins that change THIS shell's frame rather than run a program. They apply
 * only in the shell itself: the same word run by an unplaced wrapper (`xargs
 * cd`, `sudo cd`) runs in a child process and changes nothing here. Adding a
 * directory builtin (`pushd`, `popd`) is adding a row.
 */
export const SHELL_BUILTINS: Readonly<Record<string, ShellBuiltin>> = {
  cd: (frame, argv) => restampPwd({ ...frame, cwd: changeDirectoryBuiltin(frame.cwd, argv) }),
  pushd: (frame, argv) => restampPwd(pushDirectory(frame, argv)),
  popd: (frame, argv) => restampPwd(popDirectory(frame, argv)),
  // `builtin cd` is `cd` (`command cd` is already stripped as a wrapper).
  builtin: (frame, argv) => {
    const row = argv[1] === "builtin" ? undefined : rowOf(SHELL_BUILTINS, argv[1]);
    return row === undefined ? frame : row(frame, argv.slice(1));
  },
  export: (frame, argv) => ({
    ...frame,
    exported: [...frame.exported, ...argv.slice(1).filter((a) => ASSIGNMENT.test(a))],
  }),
};

/**
 * `PWD` is maintained by the shell, not by the command: a `cd`, `pushd` or
 * `popd` re-stamps it, overriding an earlier `PWD=` a command wrote by hand.
 * Dropping the manual binding hands `$PWD` back to the fixed-form reader, which
 * answers with the directory the walk is actually in — measured against bash,
 * which prints the `cd` target after `PWD=/elsewhere; cd /real` (STE-613 review).
 */
function restampPwd(frame: ShellFrame): ShellFrame {
  if (!frame.vars.has("PWD")) return frame;
  const vars = new Map(frame.vars);
  vars.delete("PWD");
  return { ...frame, vars };
}

/** A table row by key, never an inherited `Object.prototype` member (`constructor`). */
function rowOf<T>(table: Readonly<Record<string, T>>, key: string | undefined): T | undefined {
  return key !== undefined && Object.hasOwn(table, key) ? table[key] : undefined;
}

// ---------------------------------------------------------------------------
// Lexing: command text → segments of words, scopes and substitutions.
// ---------------------------------------------------------------------------

/**
 * One step the shell takes: run a segment, or open/close a subshell scope.
 *
 * A parenthesised subshell is the ordinary idiom for SCOPING a `cd`, and the
 * scope runs in both directions: `(cd /x && git commit)` commits in `/x`, while
 * `(cd /x) && git commit` commits wherever the session already was, because the
 * subshell exited before the commit ran. A splitter with no notion of `(` and
 * `)` cannot tell those apart — it drops the `cd` in the first (a confident
 * answer about the wrong repository) or carries it past the `)` in the second.
 * Modelling the boundary explicitly is what lets both be answered correctly.
 */
type Connector = "&&" | "||" | "|";

type LexItem =
  | {
      kind: "segment";
      words: string[];
      /** The segment's source text, as written. */
      text: string;
      subs: Lexed[];
      caseArm: boolean;
      /** Words that carry a QUOTED `$` (`'$B'`, `\$B`): never variable-expanded. */
      literal: Set<string>;
      /** Words whose expansions all stay one word; a text also written loose is left out. */
      oneWord: Set<string>;
      /**
       * Indexes into `words` of the words whose redirection operator is QUOTED
       * (`'>/dev/null; git x'`, `2'>'x`): bash passes them on as arguments, so
       * they are never skipped as a redirection. Kept per word, not per text:
       * `2>&1 … '2>&1'` holds one redirection and one argument.
       */
      quotedOperator: Set<number>;
      /** The heredocs this segment opened, their `body` filled once the lexer reaches it. */
      heredocs: PendingHeredoc[];
      /** True when an unquoted `|` (or `|&`) ends this segment: its output is the next segment's input. */
      pipe?: boolean;
      /** The connector that joins this segment to the command before it. */
      before?: Connector;
      /** The `case` arms this segment sits in, outermost first. */
      arms: number[];
      /** The `case` each of those arms belongs to. */
      cases: number[];
    }
  /** `pipe` marks the list a `|&` wraps. */
  | { kind: "open"; background?: boolean; pipe?: boolean; before?: Connector }
  | { kind: "close" }
  /**
   * STE-953 (AC-STE-953.14): the extent of an and-or list sent to the background with `&` when it holds a
   * compound command (`{ job; } &`, `if …; fi &`). It marks background only; directory scoping stays with
   * the open/close pair, so no other reader's placement moves.
   */
  | { kind: "bgopen" }
  | { kind: "bgclose" };

interface Lexed {
  items: LexItem[];
  /** False when the unquoted parentheses do not pair up. */
  balanced: boolean;
  /** True when this substitution sat deeper than `MAX_NESTING` and was not read. */
  exceeded: boolean;
  /** True for the body of an arithmetic `$((…))`: a `&` in it is an operator, not a background mark. */
  arithmetic?: boolean;
}

/** The body of a substitution nested too deep to read: nothing in it is run. */
const UNREAD: Lexed = { items: [], balanced: true, exceeded: true };

/** A heredoc redirection awaiting its body, which starts on the next line. */
interface PendingHeredoc {
  /** The terminator word, with any quotes around it already removed. */
  delimiter: string;
  /** True for `<<-`, where leading tabs are stripped before the line is compared. */
  stripTabs: boolean;
  /**
   * True when the raw delimiter word held any `'`, `"` or `\` — anywhere in the
   * word, not only around it. Such a body is literal text: nothing in it expands.
   */
  quoted: boolean;
  /**
   * The body text, null until the lexer reaches it. The heredoc object is shared
   * with the segment that opened it, so a body read after that segment ended —
   * `bash <<X | tail`, where the pipe ends it first — still reaches the segment.
   */
  body: string | null;
  /**
   * The `$(…)` and backtick substitutions in an UNQUOTED body, lexed once the
   * body is read; always empty for a quoted one. They run in the running
   * directory of the segment that opened the heredoc.
   */
  subs: Lexed[];
  /** How many of its segment's words precede the operator: a later stdin redirection replaces it. */
  word: number;
}

/** True when `src[at]` opens a command substitution: a `$(` or a backtick. */
function opensSubstitution(src: string, at: number): boolean {
  return src[at] === "`" || (src[at] === "$" && src[at + 1] === "(");
}

/** What follows the `$` of a variable that is one word inside double quotes: `NAME` or `{NAME}`. */
const QUOTED_VARIABLE = /^(?:[A-Za-z_]|\{[A-Za-z_]\w*\})/;

/** Unquoted characters that start an expansion. */
const UNQUOTED_EXPANDS = /[$`~*?[{]/;

/** A whole word assigning a value that begins with `~`. */
const ASSIGNED_TILDE = /^[A-Za-z_][A-Za-z0-9_]*=~\S*$/;

/** Characters that end an unquoted heredoc delimiter word. */
const DELIMITER_END = /[\s;&|()<>]/;

/** Characters a backslash escapes inside double quotes. */
const DQ_ESCAPABLE = new Set(['"', "\\", "$", "`", "\n"]);

/** Single-character escapes of `$'…'` quoting. */
const ANSI_C_ESCAPES: Readonly<Record<string, string>> = {
  a: "\x07", b: "\b", e: "\x1b", E: "\x1b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v",
  "\\": "\\", "'": "'", '"': '"', "?": "?",
};

/**
 * Decode a `$'…'` span whose contents start at `command[from]`, the way bash
 * 3.2 (`/bin/bash`) does: `\xHH`, `\nnn` (octal), `\cX` and the
 * single-character escapes; `\u` and `\U` stay undecoded. The text ends at a
 * decoded NUL, where bash cuts it, and an escape past U+10FFFF decodes to
 * nothing. Returns the decoded
 * text and the index just past the closing `'`, or null when the quote is
 * never closed.
 */
function readAnsiC(command: string, from: number): { text: string; end: number } | null {
  let text = "";
  let i = from;
  while (i < command.length && command[i] !== "'") {
    const ch = command[i] as string;
    if (ch !== "\\" || i + 1 >= command.length) {
      text += ch;
      i += 1;
      continue;
    }
    const next = command[i + 1] as string;
    const numeric = (re: RegExp, start: number, radix: number): void => {
      const digits = re.exec(command.slice(start))?.[0] ?? "";
      if (digits === "") {
        text += "\\" + next;
        i += 2;
        return;
      }
      const code = parseInt(digits, radix);
      // Past U+10FFFF there is no character: bash drops it, and so does this.
      if (code <= 0x10ffff) text += String.fromCodePoint(code);
      i = start + digits.length;
    };
    if (next === "x") numeric(/^[0-9a-fA-F]{1,2}/, i + 2, 16);
    // bash 3.2 (`/bin/bash`) has no `\u` / `\U`: both stay as written, backslash included.
    else if (/[0-7]/.test(next)) numeric(/^[0-7]{1,3}/, i + 1, 8);
    else if (next === "c" && i + 2 < command.length) {
      text += String.fromCharCode((command.charCodeAt(i + 2) & 0x1f));
      i += 3;
    } else if (next in ANSI_C_ESCAPES) {
      text += ANSI_C_ESCAPES[next] as string;
      i += 2;
    } else {
      text += "\\" + next;
      i += 2;
    }
  }
  // bash keeps a decoded string only up to its first NUL.
  const nul = text.indexOf("\0");
  return i < command.length ? { text: nul === -1 ? text : text.slice(0, nul), end: i + 1 } : null;
}

/**
 * Read the heredoc redirection starting at `command[at]` (`at` points at `<<`).
 *
 * The delimiter is one shell word, read up to the first unquoted metacharacter
 * or blank, and compared after quote removal of the WHOLE word, the way bash
 * does it: `<<\EOF`, `<<E"O"F`, `<<E'OF'` and `<<'EOF'` all end at a line
 * `EOF`, and `<<"EOF"x` ends at a line `EOFx`. Quoting may sit anywhere in the
 * word — single quotes keep their contents literally, a backslash outside
 * quotes keeps the next character, and inside double quotes a backslash is
 * removed only before `"`, `\`, `$`, `` ` `` or a newline. A `$'…'` span is
 * decoded (`readAnsiC`) before its quotes are removed, `$"…"` loses its `$`,
 * and a backslash-newline, inside double quotes or out, is a line
 * continuation and drops out of the word. The body is quoted
 * (`quoted: true`) when the raw word held any `'`, `"` or `\`.
 *
 * Returns the parsed delimiter and the index just past it, or null when what
 * follows is not a heredoc at all — a here-STRING (`<<<`), a `<<` with no
 * delimiter word behind it, or a word whose quote is never closed. All are
 * left to the caller as ordinary text.
 */
function readHeredocOperator(
  command: string,
  at: number,
): { heredoc: PendingHeredoc; end: number } | null {
  let i = at + 2;
  if (command[i] === "<") return null; // `<<<` is a here-string, not a heredoc.

  let stripTabs = false;
  if (command[i] === "-") {
    stripTabs = true;
    i += 1;
  }
  while (command[i] === " " || command[i] === "\t") i += 1;

  const wordStart = i;
  let delimiter = "";
  let quoted = false;
  while (i < command.length && !DELIMITER_END.test(command[i] as string)) {
    const ch = command[i] as string;
    // `$'…'` (ANSI-C) quoting: the escapes are decoded, then the quotes removed.
    if (ch === "$" && command[i + 1] === "'") {
      const ansi = readAnsiC(command, i + 2);
      if (ansi === null) return null; // Unterminated quote: not a delimiter.
      quoted = true;
      delimiter += ansi.text;
      i = ansi.end;
      continue;
    }
    // `$"…"` (locale) quoting: quote removal drops the `$`.
    if (ch === "$" && command[i + 1] === '"') {
      i += 1;
      continue;
    }
    // A backslash-newline is a line continuation, removed before the word is read.
    if (ch === "\\" && command[i + 1] === "\n") {
      i += 2;
      continue;
    }
    if (ch === "'") {
      quoted = true;
      const close = command.indexOf("'", i + 1);
      if (close === -1) return null; // Unterminated quote: not a delimiter.
      delimiter += command.slice(i + 1, close);
      i = close + 1;
    } else if (ch === '"') {
      quoted = true;
      i += 1;
      while (i < command.length && command[i] !== '"') {
        if (command[i] === "\\" && command[i + 1] === "\n") {
          i += 2;
          continue;
        }
        if (command[i] === "\\" && DQ_ESCAPABLE.has(command[i + 1] as string)) i += 1;
        delimiter += command[i] as string;
        i += 1;
      }
      if (command[i] !== '"') return null; // Unterminated quote: not a delimiter.
      i += 1;
    } else if (ch === "\\") {
      quoted = true;
      if (i + 1 < command.length) delimiter += command[i + 1] as string;
      i += 2;
    } else {
      delimiter += ch;
      i += 1;
    }
  }
  if (i === wordStart || delimiter.length === 0) return null;

  return { heredoc: { delimiter, stripTabs, quoted, body: null, subs: [], word: 0 }, end: i };
}

/**
 * Skip the bodies of every heredoc opened on the line just ended.
 *
 * `from` is the index of the first character of the body. Each body runs to a
 * line that IS the delimiter — never one that merely contains it — and the
 * return value is the index where live command text resumes. In an UNQUOTED
 * body a line ending in an unescaped `\` is joined with the next before that
 * test, as bash joins it, so `EO\` + `F` ends the body and a `\`-continued
 * delimiter-looking line does not.
 *
 * Skipping to END OF INPUT instead would be a blanket amnesty: a real commit
 * written after the terminator would go unseen, which is the very bypass this
 * module exists to close. The delimiter line is therefore the stopping point,
 * and end-of-input is only the fallback for a heredoc nobody terminated.
 *
 * Each heredoc's `body` is filled with the lines skipped for it (tabs already
 * stripped for `<<-`), so the segment that opened it can read it as a script.
 * The body stays data, with one exception the lexer applies after this skip:
 * in an UNQUOTED body (no `'`, `"` or `\` in the delimiter word) the shell
 * still runs `$(…)` and backtick substitutions, so those spans — and only
 * those, never one behind a `\` — are lexed into the heredoc's `subs`.
 */
function skipHeredocBodies(
  command: string,
  from: number,
  heredocs: readonly PendingHeredoc[],
): number {
  let pos = from;
  for (const heredoc of heredocs) {
    const { delimiter, stripTabs, quoted } = heredoc;
    const lines: string[] = [];
    while (pos < command.length) {
      let newline = command.indexOf("\n", pos);
      let physical = newline === -1 ? command.slice(pos) : command.slice(pos, newline);
      // An unquoted body joins a backslash-newline before the terminator test.
      // The physical lines are collected and joined once; a line continues when
      // ITS OWN trailing backslash run is odd (the part before it always ends in
      // an even run, so this is the joined line's parity too).
      const parts: string[] = [];
      while (!quoted && newline !== -1 && endsInOddBackslashes(physical)) {
        parts.push(physical.slice(0, -1));
        const following = command.indexOf("\n", newline + 1);
        physical = following === -1 ? command.slice(newline + 1) : command.slice(newline + 1, following);
        newline = following;
      }
      parts.push(physical);
      const raw = parts.join("");
      const line = stripTabs ? raw.replace(/^\t+/, "") : raw;
      pos = newline === -1 ? command.length : newline + 1;
      if (line === delimiter) break;
      lines.push(line);
    }
    heredoc.body = lines.join("\n");
  }
  return pos;
}

/** True when `line` ends in an odd run of backslashes: its last one escapes the newline. */
function endsInOddBackslashes(line: string): boolean {
  let k = line.length - 1;
  while (k >= 0 && line[k] === "\\") k -= 1;
  return (line.length - 1 - k) % 2 === 1;
}

/**
 * Find the end of a `$(...)` span WITHOUT reading its contents — the fallback
 * for a substitution nested deeper than `MAX_NESTING`, which is skipped as one
 * opaque word rather than lexed. Returns the index just past the closing `)`,
 * or the end of input for an unterminated span.
 */
function readSubstitution(command: string, at: number): number {
  let depth = 0;
  let quote: '"' | "'" | null = null;
  for (let i = at + 1; i < command.length; i += 1) {
    const ch = command[i] as string;
    if (quote !== null) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "(") {
      depth += 1;
      continue;
    }
    if (ch === ")") {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return command.length;
}

/**
 * Lex command text into the steps a shell would take in sequence.
 *
 * QUOTE-AWARE, and that is the whole point: an operator — or a parenthesis —
 * inside a quoted word is data, not syntax. A regex split ignores quotes, so
 * `echo "x && git commit"` hands back `git commit"` as its own segment and the
 * guard refuses a command that commits nothing. Over-refusal is the mirror image
 * of the bypass this module exists to close, so the lexer tracks quoting the
 * way a shell does and only breaks on syntax that is actually unquoted.
 *
 * Words come out with their quotes removed, but an unquoted `$(...)` span is
 * kept together, quotes and all: the shell does not split a word at a
 * substitution's internal whitespace, so
 * `git -C $(git rev-parse --show-toplevel) commit` is four-plus words with the
 * whole span as ONE `-C` value — not a `-C $(git` whose next word reads as the
 * subcommand.
 *
 * `inSubstitution` is true when lexing the body of a `$(`: the first unmatched
 * `)` then ends the body, and the returned `end` is the index just past it.
 */
function lex(
  text: string,
  start: number,
  inSubstitution: boolean,
  level: number,
): { lexed: Lexed; end: number; closed: boolean } {
  const items: LexItem[] = [];
  let words: string[] = [];
  let subs: Lexed[] = [];
  /** Heredocs the current segment opened. */
  let opened: PendingHeredoc[] = [];
  let word = "";
  let started = false;
  /** True once the current word holds a `$` the shell will not expand. */
  let quotedDollar = false;
  /**
   * True when the word's FIRST character is a quoted or escaped `~`: tilde
   * expansion needs an unquoted leading `~`, so `"~/x"` names `./~/x`, never home.
   */
  let quotedTilde = false;
  let literal = new Set<string>();
  /** True once the current word holds a quoted `$` or expansion that stays one word. */
  let held = false;
  /** True once the current word holds anything that may expand to other than one word. */
  let loose = false;
  let heldWords = new Set<string>();
  let looseWords = new Set<string>();
  const oneWordSet = (): Set<string> => new Set([...heldWords].filter((w) => !looseWords.has(w)));
  /** Where the current word's first quoted or escaped character sits, or -1. */
  let quotedAt = -1;
  let quotedOperator = new Set<number>();
  /** Drop the words read so far, and the quoted-operator indexes that point into them. */
  const clearWords = (): void => {
    words = [];
    quotedOperator = new Set();
  };
  let quote: '"' | "'" | null = null;
  let depth = 0;
  let balanced = true;
  /** Heredocs opened on the line being lexed; their bodies start after it. */
  let pending: PendingHeredoc[] = [];
  /** Unclosed `${` expansions: a `#` inside one is part of the word, never a comment. */
  let braces = 0;
  /**
   * The paren depth an arithmetic `((`/`$((`, a `[[ … =~ ]]` regex group or an
   * extglob group opened at, or null: bash reads those parens as part of ONE
   * word, so a `#` inside them begins no comment.
   */
  let wordParens: number | null = null;
  /**
   * The open `case` statements, innermost last: each is reading either its
   * arm PATTERNS (words up to the `)`, which run nothing) or an arm BODY.
   * A pattern's `)` closes no subshell, so without this a `case` read as an
   * unbalanced scope and every commit in it became unplaceable for the wrong
   * reason.
   */
  const cases: Array<"pattern" | "body"> = [];
  const inPattern = (): boolean => cases[cases.length - 1] === "pattern";
  /** The arm each open `case` is in, by depth. */
  const armIds: number[] = [];
  let armCount = 0;
  /** The number of each open `case`, by depth. */
  const caseIds: number[] = [];
  let caseCount = 0;
  /** The connector read since the last segment or `(`. */
  let connector: Connector | undefined;
  /** Where the next segment sits: its connector (taken once) and its arms. */
  const place = (): { before?: Connector; arms: number[]; cases: number[] } => {
    const before = connector;
    connector = undefined;
    return { before, arms: armIds.slice(0, cases.length), cases: caseIds.slice(0, cases.length) };
  };
  /**
   * Where the current and-or list began in `items`, one entry per open scope.
   * A trailing single `&` runs that WHOLE list in a background subshell, so
   * `cd /b & git commit` commits where the session already was: the list is
   * wrapped in an open/close pair and its `cd` cannot leak past the `&`.
   */
  const listStarts: number[] = [items.length];
  /**
   * STE-953 (AC-STE-953.14): per open scope, where the current and-or list began counting a compound
   * command (`{ … }`, `if … fi`, a loop, `case … esac`) as ONE command, and how many compounds are open.
   * A `;` inside a compound resets `listStarts` (scoping is unchanged) but not this start, so a `&` after
   * the closer can mark the whole compound.
   */
  const bgStarts: number[] = [items.length];
  const compound: number[] = [0];
  const compoundOpen = (): boolean => (compound[compound.length - 1] as number) > 0 || cases.length > 0;
  /** Unclosed `[` inside a word (`a[5&1]`, `$[5 & 1]`): a `&` there is an operator, not a background mark. */
  let brackets = 0;
  /** Unclosed `$[` arithmetic spans, which run across spaces: a `&` inside one is an operator. */
  let dollarBrackets = 0;
  const newList = (): void => {
    listStarts[listStarts.length - 1] = items.length;
    if (!compoundOpen()) bgStarts[bgStarts.length - 1] = items.length;
  };
  /** Count the compound openers and closers a just-pushed segment leads with (`!` and `time` skipped). */
  const trackCompound = (ws: readonly string[]): void => {
    const top = compound.length - 1;
    let k = 0;
    while (k < ws.length && (ws[k] === "!" || ws[k] === "time" || ws[k] === "-p")) k += 1;
    for (; k < ws.length; k++) {
      const w = ws[k] as string;
      if (COMPOUND_OPENERS.has(w)) compound[top] = (compound[top] as number) + 1;
      else if (COMPOUND_CLOSERS.has(w)) compound[top] = Math.max(0, (compound[top] as number) - 1);
      else if (!RESERVED_WORDS.has(w)) break;
    }
  };

  /** Where the current segment's first word starts, and the character being read. */
  let segmentFrom = start;
  let position = start;
  const segmentText = (): string => text.slice(segmentFrom, position).trim();

  const pushSegment = (): void => {
    if (words.length > 0 || subs.length > 0) {
      items.push({ kind: "segment", words, text: segmentText(), subs, caseArm: cases.length > 0, literal, oneWord: oneWordSet(), quotedOperator, heredocs: opened, ...place() });
    }
    clearWords();
    subs = [];
    opened = [];
    literal = new Set();
    heldWords = new Set();
    looseWords = new Set();
  };
  const endWord = (): void => {
    // A quote or escape before the first `/` of an assigned `~…` leaves it a plain `~`.
    if (quotedAt !== -1 && ASSIGNED_TILDE.test(word)) {
      const slash = word.indexOf("/");
      if (quotedAt <= (slash === -1 ? word.length : slash)) quotedTilde = true;
    }
    if (started && (quotedDollar || quotedTilde)) literal.add(word);
    // A `$` that is plain text expands to nothing else, so the word stays one word.
    if (quotedDollar) held = true;
    // A redirection needs its operator unquoted: only the head before the first quote counts.
    const operatorQuoted = started && quotedAt !== -1 && !REDIRECTION.test(word.slice(0, quotedAt));
    quotedAt = -1;
    quotedDollar = false;
    quotedTilde = false;
    if (loose) looseWords.add(word);
    else if (held) heldWords.add(word);
    held = false;
    loose = false;
    if (started) {
      if (cases.length > 0 && word === "esac" && (words.length === 0 || inPattern())) {
        // `esac` closes the innermost case, whether it follows `;;` or ends the last arm.
        cases.pop();
        clearWords();
      } else {
        if (operatorQuoted) quotedOperator.add(words.length);
        words.push(word);
        // `case WORD in` — the header runs nothing; what follows is a pattern.
        const k = leadingReservedWords(words);
        if (!inPattern() && words.length === k + 3 && words[k] === "case" && words[k + 2] === "in") {
          words = words.slice(0, k);
          pushSegment();
          cases.push("pattern");
          caseCount += 1;
          caseIds[cases.length - 1] = caseCount;
        }
      }
    }
    word = "";
    started = false;
    brackets = 0;
  };
  const flush = (): void => {
    endWord();
    if (words.length > 0) {
      items.push({ kind: "segment", words, text: segmentText(), subs, caseArm: cases.length > 0, literal, oneWord: oneWordSet(), quotedOperator, heredocs: opened, ...place() });
      trackCompound(words);
    }
    clearWords();
    subs = [];
    opened = [];
    literal = new Set();
    heldWords = new Set();
    looseWords = new Set();
  };

  /**
   * A substitution is part of the WORD it sits in, not a scope boundary: the
   * shell runs it and splices the output back into the surrounding token.
   * Reading its `(` as a subshell opener tears the word apart, and the tear cuts
   * both ways — `git -C $(pwd) commit` loses the link between `git` and `commit`,
   * while `echo $(git commit)` gains a segment reading `git commit)` that nobody
   * wrote. The body is lexed as a command of its own (so its quotes, operators
   * and heredocs follow its own syntax) and its raw text is kept in the word.
   *
   * An unterminated span consumes to end of input rather than reporting an
   * imbalance, because the thing that is unterminated is a word, not a scope.
   *
   * A backtick substitution is the older spelling of `$(...)`, and it scopes the
   * same way: an operator inside it splits INSIDE the substitution, and a `cd`
   * inside it moves only the substitution. Inside backticks a backslash quotes
   * only `` ` ``, `\` and `$`; the body is un-escaped before it is lexed as a
   * command of its own.
   *
   * Keeps the span `text[at, end)` in the word, notes its body, and returns the
   * index to resume the scan from.
   */
  const readSub = (at: number): number => {
    const { end, body } = substitutionAt(text, at);
    subs.push(text.startsWith("$((", at) && isArithmetic(text, at, new Map()) ? { ...body, arithmetic: true } : body);
    word += text.slice(at, end);
    started = true;
    return end - 1;
  };
  /**
   * Read the substitution opening at `src[at]` — a `$(` or a backtick — and
   * return the index just past it with its lexed body (`UNREAD` past
   * `MAX_NESTING`). The one span reader for command text and heredoc bodies.
   * `closed` is false when the span runs to the end of `src` unterminated.
   */
  function substitutionAt(src: string, at: number): { end: number; body: Lexed; closed: boolean } {
    if (src[at] !== "`") {
      if (level + 1 > MAX_NESTING) return { end: readSubstitution(src, at), body: UNREAD, closed: true };
      const inner = lex(src, at + 2, true, level + 1);
      return { end: inner.end, body: inner.lexed, closed: inner.closed };
    }
    let body = "";
    let i = at + 1;
    while (i < src.length && src[i] !== "`") {
      if (src[i] === "\\" && ["`", "\\", "$"].includes(src[i + 1] as string)) {
        body += src[i + 1] as string;
        i += 2;
        continue;
      }
      body += src[i] as string;
      i += 1;
    }
    const end = Math.min(i + 1, src.length);
    const closed = i < src.length;
    if (level + 1 > MAX_NESTING) return { end, body: UNREAD, closed };
    // A backtick body is parsed apart from the command around it: a stray `)`
    // or `(` in it is that substitution's syntax error and leaves the
    // enclosing scopes as they were, so it does not unbalance the command.
    return { end, body: { ...lex(body, 0, false, level + 1).lexed, balanced: true }, closed };
  }
  /**
   * The substitutions an unquoted heredoc body runs: every `$(…)` and backtick
   * span not escaped by a `\`. The rest of the body is data and is not lexed.
   * Only REAL substitutions count, as bash reads them: `$$` is the PID
   * parameter (so `$$(x)` is text); a `$((` span follows bash's rule — it is
   * arithmetic only when the parenthesis closing its inner `(` is followed at
   * once by `)` (`$((1+2))`, `$(( (git commit) ))`) — parentheses counted
   * with backslash escapes and '…' / "…" spans skipped — and otherwise bash
   * re-parses it as a command substitution, read through `substitutionAt`
   * (`$((true); git commit)`, `$((git commit) )`); an arithmetic span's
   * `$((` is skipped, so a `$(…)` inside it is still read; and a span that
   * never closes fails the whole expansion, so nothing from it on runs.
   */
  const bodySubstitutions = (body: string): Lexed[] => {
    const found: Lexed[] = [];
    /** Close index of each `(` already scanned (-1: never closed), shared across `$((` openers. */
    const closes = new Map<number, number>();
    for (let j = 0; j < body.length; j += 1) {
      const c = body[j];
      if (c === "\\" || (c === "$" && body[j + 1] === "$")) {
        j += 1;
        continue;
      }
      if (c === "$" && isArithmetic(body, j, closes)) {
        j += 2;
        continue;
      }
      if (opensSubstitution(body, j)) {
        const span = substitutionAt(body, j);
        if (!span.closed) break;
        found.push(span.body);
        j = span.end - 1;
      }
    }
    return found;
  };
  /**
   * True when the `$((` at `body[at]` is arithmetic: the parenthesis closing
   * its inner `(` (found by `closeOf`) is followed at once by `)`.
   */
  function isArithmetic(body: string, at: number, closes: Map<number, number>): boolean {
    if (body[at + 2] !== "(") return false;
    const close = closeOf(body, at + 2, closes);
    return close !== -1 && body[close + 1] === ")";
  }
  /**
   * The index of the `)` closing the `(` at `body[from]`, or -1 when none does.
   * Backslash escapes and '…' / "…" / `…` spans are skipped, so a quoted `(`
   * is text, and a `$(…)` span's parentheses balance on the same stack.
   * One stack pass records the close of every `(` it meets in `closes`, and a
   * `(` already recorded is jumped over, so nested `$((` openers scan the body
   * once between them, not once each.
   */
  function closeOf(body: string, from: number, closes: Map<number, number>): number {
    const known = closes.get(from);
    if (known !== undefined) return known;
    const stack: number[] = [];
    for (let k = from; k < body.length; k += 1) {
      const c = body[k];
      if (c === "\\") k += 1;
      else if (c === "'" || c === '"') {
        // A quoted parenthesis is text: skip the span (a `\` escapes inside "…").
        let q = k + 1;
        while (q < body.length && body[q] !== c) q += c === '"' && body[q] === "\\" ? 2 : 1;
        k = q;
      } else if (c === "`") {
        // A backtick span is a command substitution: its parentheses are its own.
        let q = k + 1;
        while (q < body.length && body[q] !== "`") q += body[q] === "\\" ? 2 : 1;
        k = q;
      } else if (c === "(") {
        const seen = closes.get(k);
        if (seen === undefined) stack.push(k);
        else if (seen === -1) break;
        else k = seen;
      } else if (c === ")") {
        const open = stack.pop() as number;
        closes.set(open, k);
        if (stack.length === 0) return k;
      }
    }
    for (const open of stack) closes.set(open, -1);
    return -1;
  }

  for (let i = start; i < text.length; i += 1) {
    position = i;
    if (!started && words.length === 0 && subs.length === 0) segmentFrom = i;
    const ch = text[i] as string;

    if (quote === "'") {
      if (ch === "'") quote = null;
      else {
        if (ch === "~" && word === "") quotedTilde = true;
        word += ch;
      }
      if (ch === "$") quotedDollar = true;
      continue;
    }
    if (quote === '"') {
      if (ch === '"') {
        quote = null;
        continue;
      }
      if (ch === "\\" && DQ_ESCAPABLE.has(text[i + 1] as string)) {
        if (text[i + 1] === "$") quotedDollar = true;
        if (text[i + 1] !== "\n") word += text[i + 1] as string;
        i += 1;
        continue;
      }
      if (opensSubstitution(text, i)) {
        held = true;
        i = readSub(i);
        continue;
      }
      if (ch === "$") {
        if (QUOTED_VARIABLE.test(text.slice(i + 1))) held = true;
        else loose = true;
      }
      if (ch === "~" && word === "") quotedTilde = true;
      word += ch;
      continue;
    }

    // Quote removal runs before any word is read, so `\git` is `git`.
    if (ch === "\\") {
      // Inside a substitution an escaped `\$(` opens nothing: the `$(…)` after
      // the backslash is literal text, parens and all, and runs no command.
      if (inSubstitution && text[i + 1] === "$" && text[i + 2] === "(") {
        const close = readSubstitution(text, i + 1);
        if (quotedAt === -1) quotedAt = word.length;
        quotedDollar = true;
        word += text.slice(i + 1, close);
        started = true;
        i = close - 1;
        continue;
      }
      if (i + 1 < text.length) {
        if (text[i + 1] !== "\n") {
          if (quotedAt === -1) quotedAt = word.length;
          if (text[i + 1] === "$") quotedDollar = true;
          if (text[i + 1] === "~" && word === "") quotedTilde = true;
          word += text[i + 1] as string;
          started = true;
        }
        i += 1;
      } else {
        word += ch;
        started = true;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      if (quotedAt === -1) quotedAt = word.length;
      quote = ch;
      started = true;
      continue;
    }

    // A comment, as bash's read_token reads one: a `#` that BEGINS a word
    // outside quotes, running to (not past) the newline. Nothing in it runs —
    // no `$(…)`, no `<<` — and no case pattern is exempt. Stopping before the
    // newline keeps a heredoc opened earlier on the line starting its body there.
    // Inside `${…}`, `((…))`, a `=~` regex group or an extglob group the `#` is
    // still part of one word, as bash reads it, so no comment starts there.
    if (ch === "#" && !started && braces === 0 && !(wordParens !== null && depth > wordParens)) {
      const newline = text.indexOf("\n", i);
      i = (newline === -1 ? text.length : newline) - 1;
      continue;
    }
    // Unquoted: an expansion, brace list or pattern may make any number of words.
    if (UNQUOTED_EXPANDS.test(ch)) loose = true;
    if (ch === "$" && text[i + 1] === "{") braces += 1;
    else if (ch === "}" && braces > 0) braces -= 1;
    else if (ch === "$" && text[i + 1] === "[") {
      dollarBrackets += 1;
      word += "$[";
      started = true;
      i += 1;
      continue;
    } else if (ch === "]" && dollarBrackets > 0) dollarBrackets -= 1;

    // Before any paren handling: a `$(` opens a WORD, not a scope. Swallowing
    // the whole span here is what keeps `git -C $(pwd) commit` in one segment.
    if (opensSubstitution(text, i)) {
      i = readSub(i);
      continue;
    }

    // Inside a `case` pattern list: `(`, `|` and whitespace separate patterns,
    // and the `)` that ends the list opens the arm body — no scope is involved.
    if (inPattern()) {
      if (ch === ")") {
        endWord();
        clearWords();
        cases[cases.length - 1] = "body";
        armCount += 1;
        armIds[cases.length - 1] = armCount;
      } else if (ch === "(" || ch === "|" || ch === ";" || /\s/.test(ch)) {
        endWord();
      } else {
        word += ch;
        started = true;
      }
      continue;
    }
    // `;;`, `;&` and `;;&` end a case arm; the next words are patterns again.
    if (cases.length > 0 && ch === ";" && (text[i + 1] === ";" || text[i + 1] === "&")) {
      flush();
      i += 1;
      if (text[i] === ";" && text[i + 1] === "&") i += 1;
      cases[cases.length - 1] = "pattern";
      newList();
      continue;
    }

    // A paren also TERMINATES the segment beside it, so `git commit)` is read as
    // a commit followed by a scope close rather than as a subcommand nobody
    // recognises.
    if (ch === "(") {
      const arithmetic = (!started && text[i + 1] === "(") || (inSubstitution && i === start);
      const extglob = started && /[@!*+?]$/.test(word);
      const regex = words[words.length - 1] === "=~" && words.lastIndexOf("[[") > words.lastIndexOf("]]");
      if (wordParens === null && (arithmetic || extglob || regex)) wordParens = depth;
      flush();
      items.push({ kind: "open", before: connector });
      connector = undefined;
      listStarts.push(items.length);
      bgStarts.push(items.length);
      compound.push(0);
      depth += 1;
      continue;
    }
    if (ch === ")") {
      flush();
      if (inSubstitution && depth === 0) {
        return { lexed: { items, balanced, exceeded: false }, end: i + 1, closed: true };
      }
      items.push({ kind: "close" });
      if (listStarts.length > 1) {
        listStarts.pop();
        bgStarts.pop();
        compound.pop();
      }
      if (depth === 0) balanced = false;
      else depth -= 1;
      if (wordParens !== null && depth <= wordParens) wordParens = null;
      continue;
    }

    const next = text[i + 1];

    // A heredoc BODY is data being written to a file, not command text. The
    // operator is noted here and the body skipped at the newline, because the
    // rest of THIS line still runs (`cat <<EOF > out.md` redirects after it).
    // An UNQUOTED body still runs its `$(…)` and backtick spans: those are
    // lexed into the heredoc's `subs` and run in the opening segment's
    // directory. A quoted body (`<<'EOF'`, `<<\EOF`, `<<E"O"F`) runs nothing.
    // A body on a nested shell's stdin (`bash <<EOF`) is walked as a script.
    if (ch === "<" && next === "<") {
      const operator = readHeredocOperator(text, i);
      if (operator !== null) {
        endWord();
        operator.heredoc.word = words.length;
        pending.push(operator.heredoc);
        opened.push(operator.heredoc);
        i = operator.end - 1;
        continue;
      }
      if (text[i + 2] === "<") {
        // A here-string `<<<` is one operator word, never `<` and then a heredoc `<<`.
        word += "<<<";
        started = true;
        i += 2;
        continue;
      }
    }

    if ((ch === "&" && next === "&") || (ch === "|" && next === "|")) {
      flush();
      i += 1;
      connector = ch === "&" ? "&&" : "||";
      continue;
    }
    // A single `&` (background) separates segments too, and so does the `&` of
    // `|&`. It is a redirection instead in `&>`, `>&` and `<&` (`2>&1`).
    if (ch === "&") {
      const redirect = next === ">" || (started && (word.endsWith(">") || word.endsWith("<")));
      if (!redirect) {
        // STE-953 (AC-STE-953.19): inside `((…))`, `${…}` or a word's `[…]` the `&` is an operator. The text
        // splits as it always did (no reader's result moves); only the background mark is withheld.
        const operator = wordParens !== null || braces > 0 || brackets > 0 || dollarBrackets > 0;
        // The `&` of `|&` is a pipe, not a background mark: `word` is empty here only after an unquoted `|`.
        const piped = text[i - 1] === "|" && !started;
        flush();
        const top = listStarts.length - 1;
        const from = listStarts[top] as number;
        const bgFrom = compoundOpen() ? from : Math.min(bgStarts[top] as number, from);
        const background = !piped && !operator;
        items.splice(from, 0, { kind: "open", background, pipe: piped });
        if (background && bgFrom < from) {
          items.splice(bgFrom, 0, { kind: "bgopen" });
          items.push({ kind: "close" }, { kind: "bgclose" });
        } else {
          items.push({ kind: "close" });
        }
        newList();
        continue;
      }
    }
    // `>|` (noclobber override) is one redirection operator, never a pipe: an
    // unquoted `|` right after an unquoted `>` of this word joins the word, unless
    // that `>` follows a `<`, `>` or `&`: `>>|`, `<>|` and `&>|` are bash syntax errors.
    if (ch === "|" && started && word.endsWith(">") && !/[<>&]$/.test(word.slice(0, -1)) && text[i - 1] === ">" && !endsInOddBackslashes(text.slice(0, i - 1))) {
      word += ch;
      continue;
    }
    if (ch === ";" || ch === "|" || ch === "\n") {
      const before = items.length;
      flush();
      const last = items[items.length - 1];
      if (ch === "|" && items.length > before && last !== undefined && last.kind === "segment") last.pipe = true;
      if (ch !== "|") newList();
      else connector = "|";
      if (ch === "\n" && pending.length > 0) {
        i = skipHeredocBodies(text, i + 1, pending) - 1;
        for (const heredoc of pending) {
          if (!heredoc.quoted && heredoc.body !== null) heredoc.subs = bodySubstitutions(heredoc.body);
        }
        pending = [];
      }
      continue;
    }
    if (/\s/.test(ch)) {
      endWord();
      continue;
    }

    if (ch === "[" && started) brackets += 1;
    else if (ch === "]" && brackets > 0) brackets -= 1;
    word += ch;
    started = true;
  }
  position = text.length;
  flush();
  if (depth !== 0) balanced = false;

  return { lexed: { items, balanced, exceeded: false }, end: text.length, closed: false };
}

// ---------------------------------------------------------------------------
// Wrappers, reserved words and nested shells — the tables.
// ---------------------------------------------------------------------------

/** What one wrapper consumed: where the wrapped argv starts, and its side data. */
interface WrapperStep {
  next: number;
  chdirs?: string[];
  assignments?: string[];
  /**
   * Set by an UNPLACED wrapper: the argv(s) it runs, or the string it splits
   * into one, in place of `argv.slice(next)`.
   */
  unplaced?: UnplacedWrapper & { commands: string[][]; text?: string };
}

/**
 * Reads the options of the wrapper at `argv[at]`. Returns null when this use of
 * the word does NOT run the following words as a command (`command -v git` is a
 * lookup), in which case the word is left as argv0.
 */
type WrapperReader = (argv: readonly string[], at: number) => WrapperStep | null;

/**
 * A placed wrapper's options, as data. Options are read strictly: a word in
 * none of these lists ends the options, and is the command the wrapper runs.
 */
interface WrapperOptions {
  /** Options that take no value. */
  flags?: readonly string[];
  /** Options that take the next word as their value (a `--long` one also `--long=value`). */
  valued?: readonly string[];
  /** One-word options with their value attached (`nice -5`, `nice -n5`). */
  attached?: RegExp;
  /** Operands read after the options and before the command (`timeout DURATION`). */
  operands?: number;
}

/** The reader for a wrapper whose options are all data. */
function optionReader({ flags = [], valued = [], attached, operands = 0 }: WrapperOptions): WrapperReader {
  return (argv, at) => {
    let i = at + 1;
    while (i < argv.length) {
      const a = argv[i] as string;
      if (a === "--") {
        i += 1;
        break;
      }
      if (flags.includes(a)) i += 1;
      else if (valued.includes(a)) i += 2;
      else if (valued.some((v) => v.startsWith("--") && a.startsWith(`${v}=`))) i += 1;
      else if (attached?.test(a)) i += 1;
      else break;
    }
    return { next: i + operands };
  };
}

/** `env`'s options that take no value. */
const ENV_FLAGS = ["-i", "-", "-0", "-v", "--ignore-environment", "--null", "--debug"];

const readEnv: WrapperReader = (argv, at) => {
  const chdirs: string[] = [];
  const assignments: string[] = [];
  let i = at + 1;
  while (i < argv.length) {
    const a = argv[i] as string;
    if (a === "--") {
      i += 1;
      break;
    }
    if (ENV_FLAGS.includes(a)) i += 1;
    else if (a === "-u" || a === "--unset") i += 2;
    else if (a.startsWith("--unset=") || (a.startsWith("-u") && a.length > 2)) i += 1;
    else if (a === "-C" || a === "--chdir") {
      chdirs.push(argv[i + 1] as string);
      i += 2;
    } else if (a.startsWith("--chdir=")) {
      chdirs.push(a.slice("--chdir=".length));
      i += 1;
    } else if (a.startsWith("-C") && a.length > 2) {
      chdirs.push(a.slice(2));
      i += 1;
    } else if (a === "-S" || a === "--split-string" || a.startsWith("--split-string=") || a.startsWith("-S")) {
      // `env -S STRING` splits STRING into the command it runs: unplaced.
      const inline = a.startsWith("--split-string=") ? a.slice("--split-string=".length) : a.startsWith("-S") && a.length > 2 ? a.slice(2) : null;
      const value = inline ?? argv[i + 1];
      if (value === undefined) return null;
      const rest = argv.slice(inline === null ? i + 2 : i + 1);
      return {
        next: argv.length,
        chdirs,
        assignments,
        unplaced: { by: "env", placeholders: [], commands: [], text: [value, ...rest].join(" ") },
      };
    } else if (ASSIGNMENT.test(a)) {
      assignments.push(a);
      i += 1;
    } else break;
  }
  return { next: i, chdirs, assignments };
};

const readCommand: WrapperReader = (argv, at) => {
  let i = at + 1;
  if (argv[i] === "-p") i += 1;
  if (argv[i] === "-v" || argv[i] === "-V") return null; // A lookup, not an execution.
  if (argv[i] === "--") i += 1;
  return { next: i };
};

// --- Unplaced wrappers: they run a command, but not once, or not here. -----

/**
 * Skip a run of options, read leniently: `valued` options take the next word,
 * or an attached value (`-n1`, `--max-args=1`), and any other `-word` is a
 * flag. Returns the index of the first operand. `onOption` sees every option:
 * a valued one with its value, a flag as the whole word with no value.
 */
function skipOptions(
  argv: readonly string[],
  from: number,
  valued: readonly string[],
  onOption: (option: string, value: string | undefined) => void = () => {},
): number {
  let i = from;
  while (i < argv.length) {
    const a = argv[i] as string;
    if (a === "--") return i + 1;
    if (!a.startsWith("-") || a === "-") break;
    const eq = a.indexOf("=");
    if (a.startsWith("--") && eq > 0 && valued.includes(a.slice(0, eq))) {
      onOption(a.slice(0, eq), a.slice(eq + 1));
      i += 1;
    } else if (valued.includes(a)) {
      onOption(a, argv[i + 1]);
      i += 2;
    } else if (!a.startsWith("--") && a.length > 2 && valued.includes(a.slice(0, 2))) {
      onOption(a.slice(0, 2), a.slice(2));
      i += 1;
    } else {
      onOption(a, undefined);
      i += 1;
    }
  }
  return i;
}

/** Value-taking options of each unplaced wrapper. */
const XARGS_VALUED = [
  "-I", "-L", "-n", "-P", "-s", "-d", "-a", "-E",
  "--max-lines", "--max-args", "--max-procs", "--max-chars", "--delimiter", "--arg-file", "--eof", "--process-slot-var",
];
const PARALLEL_VALUED = [
  "-j", "-P", "-S", "-I", "-N", "-n", "-L", "-d", "-a", "-E", "-C",
  "--jobs", "--sshlogin", "--colsep", "--results", "--joblog", "--tmpdir",
  "--delay", "--timeout", "--halt", "--arg-file", "--basefile", "--workdir", "--wd",
];
const WATCH_VALUED = ["-n", "--interval", "-q", "--equexit"];
const SUDO_VALUED = [
  "-u", "-g", "-C", "-D", "-h", "-p", "-r", "-t", "-T", "-U",
  "--user", "--group", "--close-from", "--chdir", "--host", "--prompt", "--role", "--type", "--command-timeout", "--other-user",
];

const readXargs: WrapperReader = (argv, at) => {
  const placeholders: string[] = [];
  const i = skipOptions(argv, at + 1, XARGS_VALUED, (option, value) => {
    // `-I` takes a required value; `-i` / `--replace` an OPTIONAL attached one.
    if (option === "-I") {
      if (value !== undefined) placeholders.push(value);
    } else if (option === "-i" || option === "--replace") placeholders.push("{}");
    else if (option.startsWith("--replace=")) placeholders.push(option.slice("--replace=".length));
    else if (option.startsWith("-i")) placeholders.push(option.slice(2));
  });
  if (i >= argv.length) return null;
  return { next: argv.length, unplaced: { by: "xargs", placeholders, commands: [argv.slice(i)] } };
};

const readFind: WrapperReader = (argv, at) => {
  const commands: string[][] = [];
  for (let i = at + 1; i < argv.length; i += 1) {
    if (["-exec", "-execdir", "-ok", "-okdir"].includes(argv[i] as string)) {
      let j = i + 1;
      while (j < argv.length && argv[j] !== ";" && argv[j] !== "+") j += 1;
      if (j > i + 1) commands.push(argv.slice(i + 1, j));
      i = j;
    }
  }
  if (commands.length === 0) return null;
  return { next: argv.length, unplaced: { by: "find", placeholders: ["{}"], commands } };
};

const readParallel: WrapperReader = (argv, at) => {
  const i = skipOptions(argv, at + 1, PARALLEL_VALUED);
  let end = i;
  while (end < argv.length && !/^::::?\+?$/.test(argv[end] as string)) end += 1;
  if (end === i) return null;
  return { next: argv.length, unplaced: { by: "parallel", placeholders: ["{"], commands: [argv.slice(i, end)] } };
};

const readWatch: WrapperReader = (argv, at) => {
  const exec = argv.slice(at + 1).some((a) => a === "-x" || a === "--exec");
  const i = skipOptions(argv, at + 1, WATCH_VALUED);
  if (i >= argv.length) return null;
  const words = argv.slice(i);
  // Without `-x`, watch hands its words to `sh -c` as one string.
  return exec
    ? { next: argv.length, unplaced: { by: "watch", placeholders: [], commands: [words] } }
    : { next: argv.length, unplaced: { by: "watch", placeholders: [], commands: [], text: words.join(" ") } };
};

const readSudo: WrapperReader = (argv, at) => {
  const chdirs: string[] = [];
  const i = skipOptions(argv, at + 1, SUDO_VALUED, (option, value) => {
    if ((option === "-D" || option === "--chdir") && value !== undefined) chdirs.push(value);
  });
  if (i >= argv.length) return null;
  return { next: argv.length, chdirs, unplaced: { by: "sudo", placeholders: [], commands: [argv.slice(i)] } };
};

/**
 * Prefix words that run the words after them as a command. Each row is a word
 * and the reader for its options; adding a wrapper is adding a row. The placed
 * rows are pure data; `env` and `command` read options that change what runs
 * (a directory, an environment, a lookup), and the unplaced rows name the
 * command(s) they run somewhere else or more than once.
 */
export const WRAPPERS: Readonly<Record<string, WrapperReader>> = {
  env: readEnv,
  command: readCommand,
  exec: optionReader({ flags: ["-c", "-l", "-cl", "-lc"], valued: ["-a"] }),
  nohup: optionReader({}),
  time: optionReader({ flags: ["-p"] }),
  nice: optionReader({ valued: ["-n", "--adjustment"], attached: /^-(?:n-?)?\d+$/ }),
  timeout: optionReader({
    flags: ["--preserve-status", "--foreground", "-v", "--verbose"],
    valued: ["-s", "--signal", "-k", "--kill-after"],
    operands: 1,
  }),
  "!": optionReader({}),
  xargs: readXargs,
  find: readFind,
  parallel: readParallel,
  watch: readWatch,
  sudo: readSudo,
};

/**
 * Reserved words stripped from the front of a segment. None of them runs a
 * command; each only frames the command after it, so `if git commit; then …`
 * and `while …; do git commit; done` still run `git commit`. A brace group is
 * NOT a subshell, so a `cd` inside `{ … }` outlives the `}`.
 */
export const RESERVED_WORDS: ReadonlySet<string> = new Set([
  ...["{", "}"], // A brace group: NOT a subshell.
  ...["if", "then", "elif", "else", "fi"], // A conditional.
  ...["while", "until", "do", "done"], // A loop.
]);

/** Segment-leading words that introduce a header running no command (`for f in a b`). */
const HEADER_WORDS: ReadonlySet<string> = new Set(["for", "select"]);

/**
 * How many leading words frame, rather than form, the command: reserved words
 * and a `function NAME` definition header (its body is read as if run).
 */
function leadingReservedWords(words: readonly string[]): number {
  let k = 0;
  while (k < words.length) {
    const w = words[k] as string;
    if (RESERVED_WORDS.has(w)) k += 1;
    else if (w === "function" && k + 1 < words.length) k += 2;
    else break;
  }
  return k;
}

/** STE-953 (AC-STE-953.14): reserved words that open and close a compound command. */
const COMPOUND_OPENERS: ReadonlySet<string> = new Set(["{", "if", "while", "until", "for", "select"]);
const COMPOUND_CLOSERS: ReadonlySet<string> = new Set(["}", "fi", "done"]);

/** Shells whose `-c STRING` is read recursively. */
export const NESTED_SHELLS: ReadonlySet<string> = new Set(["sh", "bash", "zsh", "dash", "ksh"]);

interface Stripped {
  argv: string[];
  wrappers: string[];
  wrapperWords: string[][];
  chdirs: string[];
  assignments: string[];
  /** The outermost unplaced wrapper that carried the command, if any. */
  unplaced: UnplacedWrapper | null;
  /** A command STRING the unplaced wrapper runs (`watch`, `env -S`), read like a nested shell. */
  text?: string;
}

/**
 * Strip wrappers off a segment. Usually one command comes back; an unplaced
 * wrapper may run several (`find -exec a \; -exec b \;`). Redirections before
 * the command name — at the start, or after an assignment or a wrapper — are
 * skipped with their targets, as bash does.
 */
function stripWrappers(words: readonly string[], quotedOperator: ReadonlySet<number> = new Set()): Stripped[] {
  const wrappers: string[] = [];
  const wrapperWords: string[][] = [];
  const chdirs: string[] = [];
  const assignments: string[] = [];
  let i = 0;
  while (i < words.length) {
    const w = words[i] as string;
    // A redirection before the command name (`env 2>/dev/null git …`) is not argv.
    const width = redirectionWidth(words, i, quotedOperator);
    if (width > 0) {
      i += width;
      continue;
    }
    if (ASSIGNMENT.test(w)) {
      assignments.push(w);
      i += 1;
      continue;
    }
    // A wrapper named by its path (`/usr/bin/env`) is the same wrapper.
    const name = programName(w);
    const reader = rowOf(WRAPPERS, name);
    if (reader === undefined) break;
    const step = reader(words, i);
    if (step === null) break;
    wrappers.push(name);
    wrapperWords.push(words.slice(i, step.next));
    chdirs.push(...(step.chdirs ?? []));
    assignments.push(...(step.assignments ?? []));
    if (step.unplaced !== undefined) {
      const { by, placeholders, commands, text } = step.unplaced;
      const unplaced: UnplacedWrapper = { by, placeholders };
      if (text !== undefined) {
        return [{ argv: [], wrappers, wrapperWords, chdirs, assignments, unplaced, text }];
      }
      return commands.flatMap((command) =>
        stripWrappers(command).map((inner) => ({
          argv: inner.argv,
          wrappers: [...wrappers, ...inner.wrappers],
          wrapperWords: [...wrapperWords, ...inner.wrapperWords],
          chdirs: [...chdirs, ...inner.chdirs],
          assignments: [...assignments, ...inner.assignments],
          unplaced: {
            by,
            placeholders: [...placeholders, ...(inner.unplaced?.placeholders ?? [])],
          },
          ...(inner.text !== undefined ? { text: inner.text } : {}),
        })),
      );
    }
    i = step.next;
  }
  return [{ argv: words.slice(i), wrappers, wrapperWords, chdirs, assignments, unplaced: null }];
}

/** A nested command string this argv runs, and whether it runs in THIS shell. */
interface NestedString {
  text: string;
  /** True for `eval`: it runs in the current shell, so a `cd` inside it persists. */
  inPlace: boolean;
}

/** A redirection word: an optional fd, the operator, and the target if attached (`2>&1`, `>`, `2>/dev/null`). */
const REDIRECTION = /^(?:\d+|&)?(?:>>|>&|>\||<>|<&|>|<)(.*)$/;

/** A here-string word (`<<< x`, `0<<<x`): a bare operator needs its target word. */
const HERE_STRING = /^\d*<<<(.*)$/;

/** The words of `words` from `start` on, with the quoted-operator indexes moved to match. */
function shiftOperators(quotedOperator: ReadonlySet<number>, start: number): Set<number> {
  return new Set([...quotedOperator].filter((i) => i >= start).map((i) => i - start));
}

/**
 * How many words the redirection at `words[k]` spans: 1 for one with its target
 * attached (`2>&1`, `>/dev/null`), 2 for a bare operator and its target
 * (`> out.txt`), 0 when `words[k]` is no redirection — including one whose
 * operator is quoted (`quotedOperator`), which is an argument. A here-string
 * counts the same way: `<<<x` spans 1, a bare `<<<` and its word span 2.
 */
function redirectionWidth(words: readonly string[], k: number, quotedOperator: ReadonlySet<number>): number {
  const word = words[k] as string;
  const redirection = quotedOperator.has(k) ? null : (HERE_STRING.exec(word) ?? REDIRECTION.exec(word));
  return redirection === null ? 0 : redirection[1] === "" ? 2 : 1;
}

/**
 * How many leading words are redirections (`2>&1`, `>/dev/null`, `> o`): an
 * unquoted redirection word, plus the target of a bare operator, is not argv[0].
 */
function leadingRedirections(words: readonly string[], quotedOperator: ReadonlySet<number>): number {
  let k = 0;
  while (k < words.length) {
    const width = redirectionWidth(words, k, quotedOperator);
    if (width === 0) break;
    k += width;
  }
  return Math.min(k, words.length);
}

/** A redirection word on stdin (`<`, `0<file`, `<&3`, `<>f`, `<<<word`). */
const STDIN_REDIRECTION = /^0?(?:<&|<>|<)/;

/** `<&0`, `0<&0`, `<&00`, `00<&0`, `<&0-` duplicate (or move) fd 0 onto itself: stdin stays the heredoc. */
const STDIN_SELF_DUP = /^0*<&0+-?$/;

/** A bare `<&` / `0<&`: followed by a word `0`, `00` or `0-` (`<& 00`), it too duplicates fd 0 onto itself. */
const STDIN_BARE_DUP = /^0*<&$/;

/** The target word after a bare `<&` that names fd 0 itself. */
const STDIN_BARE_DUP_TARGET = /^0+-?$/;

/**
 * How a nested shell's options read: `-c` and `-s` seen, whether it only
 * parses or reports (`-n`, `-o noexec`, `--version`, `--help`) and runs no
 * script at all, and the index of its first operand (or -1).
 */
interface ShellOptions {
  sawC: boolean;
  sawS: boolean;
  noRun: boolean;
  /** bash refuses a `--long` option after a short one (`bash -c --rcfile x`) and runs nothing. */
  refused: boolean;
  operand: number;
}

/**
 * Walk a nested shell's argv (`argv[0]` is the shell) the way it reads its
 * options: single-letter clusters (`-ec`, `+x`), each `o` and `O` of a
 * cluster taking the next word in order (`-o opt`, `+O opt`, `-euo pipefail`,
 * `-oc opt STRING`), `--rcfile FILE` / `--init-file FILE` with their file,
 * other `--long` options, up to `--` or the first operand. A `--long` option
 * after a short one is refused (`refused`, no operand), as bash refuses it. Redirection words are not
 * arguments at all — the outer shell consumes them — so an UNQUOTED fd-prefixed
 * or bare operator is skipped with its target (`2>&1`, `2>/dev/null`, `> out.txt`)
 * wherever it sits, and never read as an operand. Only an unquoted redirection
 * word is skipped: one whose operator is quoted (`quotedOperator`, as in
 * `bash -c '>/dev/null; git x'`) is an argument the child shell receives.
 */
function readShellOptions(argv: readonly string[], quotedOperator: ReadonlySet<number>): ShellOptions {
  let sawC = false;
  let sawS = false;
  let noRun = false;
  let sawShort = false;
  let optionsDone = false;
  let i = 1;
  while (i < argv.length) {
    const a = argv[i] as string;
    const width = redirectionWidth(argv, i, quotedOperator);
    if (width > 0) {
      i += width;
      continue;
    }
    if (optionsDone) return { sawC, sawS, noRun, refused: false, operand: i };
    if (a === "--") {
      optionsDone = true;
      i += 1;
      continue;
    }
    if (/^[-+][A-Za-z]+$/.test(a)) {
      sawShort = true;
      if (a.startsWith("-") && a.includes("c")) sawC = true;
      if (a.startsWith("-") && a.includes("s")) sawS = true;
      if (a.startsWith("-") && a.includes("n")) noRun = true;
      // Each `o` and each `O` in a cluster (`-o`, `+o`, `-euo`, `-eO`, `-oO`) takes the next word as its
      // option name, in order; only a lowercase `o` can name `noexec`.
      const takers = a.slice(1).replace(/[^oO]/g, "");
      if (takers.length > 0) {
        for (let j = 0; j < takers.length; j += 1) if (a.startsWith("-") && takers[j] === "o" && argv[i + 1 + j] === "noexec") noRun = true;
        i += 1 + takers.length;
        continue;
      }
      i += 1;
      continue;
    }
    if (a.startsWith("--")) {
      if (sawShort) return { sawC, sawS, noRun, refused: true, operand: -1 };
      if (a === "--version" || a === "--help") noRun = true;
      i += a === "--rcfile" || a === "--init-file" ? 2 : 1;
      continue;
    }
    return { sawC, sawS, noRun, refused: false, operand: i };
  }
  return { sawC, sawS, noRun, refused: false, operand: -1 };
}

/** A nested shell by name or by path (`bash`, `/bin/bash`): matched on its basename. */
function isNestedShell(word: string): boolean {
  return NESTED_SHELLS.has(programName(word));
}

/**
 * The segment's quoted-operator word indexes, re-indexed onto `argv`. An argv
 * is a run of the segment's words — its tail, once leading redirections and
 * wrappers are stripped — so the run's start maps one onto the other; one an
 * unplaced wrapper rebuilt falls back to matching word text.
 */
function argvOperators(words: readonly string[], quotedOperator: ReadonlySet<number>, argv: readonly string[]): Set<number> {
  const start = lastRunStart(words, argv);
  if (start >= 0) {
    return new Set([...quotedOperator].filter((i) => i >= start && i < start + argv.length).map((i) => i - start));
  }
  const texts = new Set([...quotedOperator].map((i) => words[i]));
  return new Set(argv.flatMap((w, k) => (texts.has(w) ? [k] : [])));
}

/**
 * Where the last run of `words` equal to `run` starts, or -1: Knuth–Morris–Pratt,
 * linear in both lengths, where trying every start is quadratic on repeated words.
 */
function lastRunStart(words: readonly string[], run: readonly string[]): number {
  if (run.length === 0) return words.length;
  const fail = new Array<number>(run.length).fill(0);
  for (let k = 1, m = 0; k < run.length; k++) {
    while (m > 0 && run[k] !== run[m]) m = fail[m - 1]!;
    if (run[k] === run[m]) m++;
    fail[k] = m;
  }
  let last = -1;
  for (let i = 0, m = 0; i < words.length; i++) {
    while (m > 0 && words[i] !== run[m]) m = fail[m - 1]!;
    if (words[i] === run[m]) m++;
    if (m === run.length) {
      last = i - run.length + 1;
      m = fail[m - 1]!;
    }
  }
  return last;
}

/** `argv` with each unquoted redirection word, and a bare operator's target, dropped. */
function withoutRedirections(argv: readonly string[], quotedOperator: ReadonlySet<number>): string[] {
  const kept: string[] = [];
  let k = 0;
  while (k < argv.length) {
    const width = redirectionWidth(argv, k, quotedOperator);
    if (width > 0) {
      k += width;
      continue;
    }
    kept.push(argv[k] as string);
    k += 1;
  }
  return kept;
}

function nestedString(argv: readonly string[], quotedOperator: ReadonlySet<number>): NestedString | null {
  const argv0 = argv[0] as string;
  if (argv0 === "eval") {
    return argv.length > 1 ? { text: argv.slice(1).join(" "), inPlace: true } : null;
  }
  if (!isNestedShell(argv0)) return null;
  // A refused option list reports no operand, so it falls to the `operand === -1` test.
  const { sawC, operand } = readShellOptions(argv, quotedOperator);
  if (!sawC || operand === -1) return null;
  return { text: argv[operand] as string, inPlace: false };
}

/**
 * The script a nested shell reads from a heredoc on its stdin, or null. With
 * no `-c`, a shell runs its stdin when it has no operand (`bash <<X`) or `-s`
 * is set (`bash -s a <<X`); an operand without `-s` is a script FILE, and the
 * heredoc is that script's data (`bash x.sh <<X`). The last stdin heredoc wins,
 * and only while no later unquoted stdin redirection in the segment's `words`
 * replaces it (`bash <<X </dev/null`: redirections apply left to right); `<&0`,
 * `0<&0` and `<& 0` duplicate fd 0 onto itself and leave it in place. A
 * shell that only parses or reports (`-n`, `--version`) runs none of it, and
 * neither does one run by `xargs`, which consumes the stdin itself.
 */
function heredocScript(
  argv: readonly string[],
  words: readonly string[],
  heredocs: readonly PendingHeredoc[],
  quotedOperator: ReadonlySet<number>,
  unplaced: UnplacedWrapper | null,
): PendingHeredoc | null {
  if (!isNestedShell(argv[0] as string) || unplaced?.by === "xargs") return null;
  const last = heredocs[heredocs.length - 1];
  if (last === undefined || last.body === null) return null;
  if (words.some((w, k) => k >= last.word && !quotedOperator.has(k) && STDIN_REDIRECTION.test(w) && !STDIN_SELF_DUP.test(w) && !(STDIN_BARE_DUP.test(w) && STDIN_BARE_DUP_TARGET.test(words[k + 1] ?? "")))) return null;
  const { sawC, sawS, noRun, refused, operand } = readShellOptions(argv, argvOperators(words, quotedOperator, argv));
  if (sawC || noRun || refused || (operand !== -1 && !sawS)) return null;
  return last;
}

// ---------------------------------------------------------------------------
// STE-953 (AC-STE-953.16): stdin scripts the base grammar does not follow. Read
// only under `ReadingRules.stdinScripts`, which only the fork guard turns on.
// ---------------------------------------------------------------------------

/** The literal text an unquoted here-string (`<<<WORD`) in these words feeds on stdin, or null. */
function hereStringText(words: readonly string[], quotedOperator: ReadonlySet<number>): string | null {
  for (let k = 0; k < words.length; k++) {
    if (quotedOperator.has(k)) continue;
    const w = words[k] as string;
    if (w === "<<<" && k + 1 < words.length) return words[k + 1] as string;
    if (w.startsWith("<<<") && w.length > 3) return w.slice(3);
  }
  return null;
}

/** True when this argv runs its stdin as a script: a shell with no `-c` and no script operand, or `source /dev/stdin`. */
function readsStdinScript(argv: readonly string[]): boolean {
  const prog = programName(argv[0] ?? "");
  if (prog === "source" || prog === ".") return ["/dev/stdin", "/dev/fd/0", "-"].includes(argv[1] ?? "");
  if (!isNestedShell(argv[0] ?? "")) return false;
  const { sawC, sawS, noRun, refused, operand } = readShellOptions(argv, new Set());
  if (sawC || noRun || refused) return false;
  // `bash 0<<E`: the reader keeps the fd number `0` as a word; it names stdin, not a script file.
  return operand === -1 || sawS || (operand === argv.length - 1 && argv[operand] === "0");
}

const WHOLE_SECONDS = /^0*[1-9]\d*$/;

/**
 * The command a bound wrapper runs, read through `bounded-run <s>` and the perl bound (its `-e`
 * program, an optional `--`, and the seconds word its `shift` takes), with the standard wrappers
 * after each stripped too. `chain` holds the words of every wrapper passed, outermost first.
 */
function throughBounds(argv: readonly string[]): { argv: string[]; chain: string[][] } {
  let rest = [...argv];
  const chain: string[][] = [];
  for (let guard = 0; guard < MAX_NESTING; guard++) {
    const prog = programName(rest[0] ?? "");
    let start = -1;
    if (prog === "bounded-run" && WHOLE_SECONDS.test(rest[1] ?? "")) start = 2;
    else if (prog === "gtimeout") {
      let k = 1;
      while (k < rest.length) {
        const w = rest[k] as string;
        if (w === "--") { k += 1; break; }
        if (w === "-k" || w === "--kill-after" || w === "-s" || w === "--signal") k += 2;
        else if (w.startsWith("-") && w !== "-") k += 1;
        else break;
      }
      start = k + 1;
    } else if (prog === "perl") {
      const e = rest.findIndex((w, i) => i > 0 && /^-[A-Za-z]*[eE]$/.test(w));
      if (e > 0) {
        start = e + 2;
        if (rest[start] === "--") start += 1;
        if (/\bshift\b/.test(rest[e + 1] ?? "") && /^\d+(\.\d+)?$/.test(rest[start] ?? "")) start += 1;
      }
    }
    if (start < 0 || start >= rest.length) break;
    chain.push(rest.slice(0, start));
    const inner = stripWrappers(rest.slice(start))[0];
    if (inner === undefined) break;
    chain.push(...inner.wrapperWords);
    rest = inner.argv;
  }
  return { argv: rest, chain };
}

/** What a segment feeds a shell on stdin, under `stdinScripts`, and the wrapper words in front of that shell. */
function stdinFed(
  argv: readonly string[],
  item: Extract<LexItem, { kind: "segment" }>,
  next: LexItem | undefined,
): { body: string; quoted: boolean; chain: string[][] } | null {
  const here = hereStringText(item.words, item.quotedOperator);
  const doc = item.heredocs[item.heredocs.length - 1];
  const input = here !== null ? { body: here, quoted: true } : doc !== undefined && doc.body !== null ? { body: doc.body, quoted: doc.quoted } : null;
  if (input === null) return null;
  const inner = throughBounds(argv);
  if (readsStdinScript(inner.argv)) return { ...input, chain: [...inner.chain, [inner.argv[0] as string]] };
  if (item.pipe === true && next !== undefined && next.kind === "segment") {
    const words = next.words.slice(leadingRedirections(next.words, next.quotedOperator));
    const stripped = stripWrappers(words.slice(leadingReservedWords(words)))[0];
    const fed = stripped === undefined ? null : throughBounds(withoutRedirections(stripped.argv, new Set()));
    if (fed !== null && readsStdinScript(fed.argv)) return { ...input, chain: [...(stripped?.wrapperWords ?? []), ...fed.chain, [fed.argv[0] as string]] };
  }
  return null;
}

/** True when these command words run a shell that reads its script from stdin (bound wrappers read through). */
function stdinShellWords(words: readonly string[]): boolean {
  const stripped = stripWrappers(words)[0];
  if (stripped === undefined) return false;
  return readsStdinScript(throughBounds(withoutRedirections(stripped.argv, new Set())).argv);
}

/**
 * The text a `{ …; } <<E` group's closer feeds the group on stdin, under `stdinScripts`, or null. The
 * group counts only when it holds a shell that reads its script from stdin, directly or at the end of a
 * pipe inside the group (review round 2): `{ cat > f.sh; } <<E` stays data.
 */
function groupFed(items: readonly LexItem[], index: number): { body: string; quoted: boolean } | null {
  const item = items[index];
  if (item === undefined || item.kind !== "segment") return null;
  const k = leadingRedirections(item.words, item.quotedOperator);
  if (item.words[k] !== "}") return null;
  const here = hereStringText(item.words, item.quotedOperator);
  const doc = item.heredocs[item.heredocs.length - 1];
  const input = here !== null ? { body: here, quoted: true } : doc !== undefined && doc.body !== null ? { body: doc.body, quoted: doc.quoted } : null;
  if (input === null) return null;
  let depth = 0;
  let holds = false;
  for (let j = index - 1; j >= 0; j--) {
    const it = items[j];
    if (it === undefined || it.kind !== "segment") continue;
    const ws = it.words.slice(leadingRedirections(it.words, it.quotedOperator));
    if (ws[0] === "}") {
      depth += 1;
      continue;
    }
    let opener = false;
    let r = 0;
    while (r < ws.length && RESERVED_WORDS.has(ws[r] as string)) {
      if (ws[r] === "{") {
        if (depth === 0) opener = true;
        else depth -= 1;
      }
      r += 1;
    }
    if (stdinShellWords(ws.slice(r))) holds = true;
    if (opener) break;
  }
  return holds ? input : null;
}

// ---------------------------------------------------------------------------
// Walking: lexed items → invocations, with the directory model applied.
// ---------------------------------------------------------------------------

interface WalkState {
  rules: ReadingRules;
  out: ShellInvocation[];
  /** Per entry of `out`: what a refusal of it would say, its folder left open. */
  forms: (() => PlainForm)[];
  /** False once any read scope's parentheses fail to pair. */
  balanced: boolean;
  /** The injected checkout-root lookup, for `$(git rev-parse --show-toplevel)`. */
  roots: CheckoutRootLookup | undefined;
  /** The session's own folder. */
  session: string;
}

/** What a nested reading inherits from the command that carries it. */
interface Carrier {
  /** How deep in nested strings and substitutions this reading sits. */
  level: number;
  /** The wrapper chain so far, outermost first. */
  chain: readonly string[];
  /** The words of each link in `chain`. */
  chainWords: readonly (readonly string[])[];
  /** True inside a `case` arm. */
  caseArm: boolean;
  /** The outermost unplaced wrapper, once one has carried the command. */
  unplaced: UnplacedWrapper | null;
  /** True when the carrying command runs in an asynchronous list. */
  background?: boolean;
  /** True when the carrying command reads from a pipe. */
  piped?: boolean;
  /** True while walking an arithmetic `$((…))` body, whose `&` marks nothing. */
  arith?: boolean;
}

const TOP_LEVEL: Carrier = { level: 0, chain: [], chainWords: [], caseArm: false, unplaced: null };

/**
 * Lex and walk a nested command STRING (`sh -c`, `eval`, `watch`, `env -S`) one
 * level down, starting from `frame`. Returns the frame it ends in, or null when
 * the string sits deeper than `MAX_NESTING` and was not read.
 */
function walkString(text: string, frame: ShellFrame, carrier: Carrier, state: WalkState): ShellFrame | null {
  if (carrier.level > MAX_NESTING) return null;
  const inner = lex(text, 0, false, carrier.level).lexed;
  if (!inner.balanced) state.balanced = false;
  return walk(inner, frame, carrier, state);
}

/** A value that reads the same unquoted as it did through its variable. */
const PLAIN_VALUE = /^[A-Za-z0-9_./@:+,=-]+$/;

/** Reserved words and a function header in front of a command: not part of it. */
const LEADING_FRAME = /^(?:(?:\{|\}|if|then|elif|else|fi|while|until|do|done|!)\s+|function\s+\S+\s+)+/;

/**
 * A command's source text with the variables the command set filled in. Only a
 * simple `$NAME` / `${NAME}` the shell would expand in place is touched; the
 * author's quoting stays as it is.
 */
function filledText(source: string, vars: ShellFrame["vars"]): { text: string; missing: string[] } {
  const written = source.replace(LEADING_FRAME, "");
  const missing = new Set<string>();
  const reference = /^\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))/;
  let text = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < written.length; ) {
    const ch = written[i] as string;
    let end = i + 1;
    let piece: string | null = null;
    if (quote === "'") {
      if (ch === "'") quote = null;
    } else if (ch === "\\") {
      end = i + 2;
    } else if (ch === "`" || written.startsWith("$(", i)) {
      end = ch === "`" ? closingBacktick(written, i) : readSubstitution(written, i);
      for (const m of written.slice(i, end).matchAll(VARIABLE_REFERENCE)) {
        const name = (m[1] ?? m[2]) as string;
        if (vars.has(name)) missing.add(name);
      }
    } else if (ch === '"') {
      quote = quote === null ? '"' : null;
    } else if (ch === "'" && quote === null) {
      quote = "'";
    } else if (ch === "$") {
      const found = reference.exec(written.slice(i));
      const name = found?.[1] ?? found?.[2];
      if (found !== null && name !== undefined) {
        end = i + found[0].length;
        const bound = vars.get(name);
        if (bound !== undefined) {
          if (bound.value !== null && PLAIN_VALUE.test(bound.value)) piece = bound.value;
          else missing.add(name);
        }
      }
    }
    text += piece ?? written.slice(i, end);
    i = end;
  }
  return { text, missing: [...missing] };
}

/** The index just past the backtick that closes the one at `at`. */
function closingBacktick(text: string, at: number): number {
  for (let i = at + 1; i < text.length; i++) {
    if (text[i] === "\\") i += 1;
    else if (text[i] === "`") return i + 1;
  }
  return text.length;
}

/** The plain form of a command whose folder, or a word naming it, is not proven. */
function plainForm(source: string, frame: ShellFrame, here: RunningDirectory, used: RunningDirectory): PlainForm {
  let folder: string | null | undefined;
  if (here.unsure !== undefined) folder = here.unsure.meant !== undefined ? here.unsure.meant : here.dir;
  else if (used.dir === null) folder = null;
  return { ...filledText(source, frame.vars), folder };
}

function walk(lexed: Lexed, start: ShellFrame, carrier: Carrier, state: WalkState): ShellFrame {
  const { rules, out, roots } = state;
  const reach = new Reach(start, () => out.length);
  /** True between a function header and its body. */
  let functionBody = false;
  /** The frames the enclosing subshells will restore on their `)`. */
  const scopes: ShellFrame[] = [];
  /** Per open scope: whether it is a list that `&` or `|&` ends, not a subshell. */
  const scopeList: ("|" | "&" | null)[] = [];
  /** Per open scope: whether it is an asynchronous list. */
  const scopeBackground: boolean[] = [];
  /** Per open scope: whether it reads from a pipe. */
  const scopePiped: boolean[] = [];
  let backgroundDepth = 0;

  for (let index = 0; index < lexed.items.length; index++) {
    const item = lexed.items[index] as LexItem;
    if (item.kind === "bgopen") {
      if (carrier.arith !== true) backgroundDepth += 1;
      continue;
    }
    if (item.kind === "bgclose") {
      if (carrier.arith !== true) backgroundDepth = Math.max(0, backgroundDepth - 1);
      continue;
    }
    if (item.kind === "open") {
      // An empty `()` after a name is a function header, not a scope.
      const previous = lexed.items[index - 1];
      if (
        item.background === undefined &&
        lexed.items[index + 1]?.kind === "close" &&
        previous?.kind === "segment" &&
        !previous.words.at(-1)?.endsWith("=")
      ) {
        functionBody = true;
        index += 1;
        continue;
      }
      const next = lexed.items.slice(index + 1).find((i) => i.kind === "segment");
      if (next?.kind === "segment") reach.leaveArms(next.arms);
      const list = item.background === undefined ? null : item.pipe === true ? "|" : "&";
      if (list !== null) reach.openList(list);
      else {
        reach.command(item.before, false, false);
        functionBody = false;
        // A subshell INHERITS the current frame and hands it back on close.
        scopes.push(reach.frame);
        reach.open({ kind: "sub" });
      }
      scopeList.push(list);
      scopePiped.push(item.before === "|");
      const bg = item.background === true && carrier.arith !== true;
      scopeBackground.push(bg);
      if (bg) backgroundDepth += 1;
      continue;
    }
    if (item.kind === "close") {
      if ((scopeList.pop() ?? null) !== null) reach.closeList();
      else {
        reach.closeSubshell();
        reach.frame = scopes.pop() ?? reach.frame;
      }
      if (scopeBackground.pop() === true) backgroundDepth -= 1;
      scopePiped.pop();
      continue;
    }
    const background = carrier.background === true || backgroundDepth > 0;
    const piped = carrier.piped === true || item.before === "|" || scopePiped.includes(true);

    const caseArm = carrier.caseArm || item.caseArm;
    const down = carrier.level + 1;

    const before = reach.arms(item.arms, item.cases, item.before);
    if (rules.reservedWords) functionBody = reach.segment(item, before, functionBody);
    else reach.command(before, false, item.pipe === true);
    let frame = reach.frame;

    // A substitution runs first, in a subshell of the running directory, and
    // never under the unplaced wrapper of the command it is spliced into.
    if (rules.substitutions) {
      // An unquoted heredoc body's substitutions run in this same directory.
      for (const sub of [...item.subs, ...item.heredocs.flatMap((h) => h.subs)]) {
        if (sub.exceeded) continue;
        if (!sub.balanced) state.balanced = false;
        walk(sub, frame, { ...carrier, level: down, caseArm, unplaced: null, background, arith: sub.arithmetic === true }, state);
      }
    }

    let skip = leadingRedirections(item.words, item.quotedOperator);
    // A redirection after a reserved word (`then 2>/dev/null git …`) is left
    // for `stripWrappers`, which skips redirections before the command name.
    if (rules.reservedWords) skip += leadingReservedWords(item.words.slice(skip));
    let words = item.words.slice(skip);
    if (rules.stdinScripts === true) {
      const group = groupFed(lexed.items, index);
      if (group !== null) {
        const inherited = group.quoted ? { ...frame, vars: new Map([...frame.vars].filter(([, v]) => v.exported)) } : frame;
        walkString(group.body, inherited, { ...carrier, level: down, chain: [...carrier.chain, "{"], chainWords: [...carrier.chainWords, ["{"]], caseArm, background }, state);
      }
    }
    if (rules.reservedWords) {
      if (HEADER_WORDS.has(words[0] as string)) {
        // `for NAME in …`: the loop variable takes a value per iteration.
        const name = words[1];
        if (name !== undefined && NAME.test(name)) {
          const vars = new Map(frame.vars);
          forgetValue(vars, name);
          reach.frame = { ...frame, vars };
        }
        continue;
      }
    }
    const strippedList: Stripped[] = rules.wrappers
      ? stripWrappers(words, shiftOperators(item.quotedOperator, skip))
      : [{ argv: words.slice(), wrappers: [], wrapperWords: [], chdirs: [], assignments: [], unplaced: null }];
    for (const stripped of strippedList) {
      const { argv: raw } = stripped;
      const operators = argvOperators(item.words, item.quotedOperator, raw);
      // Redirection words between a program's own words (`git 2>&1 commit`)
      // are not argv: every reader below sees them dropped. The nested-shell
      // option walk reads `raw`, as it skips redirections itself.
      const argv = withoutRedirections(raw, operators);
      const unplaced = carrier.unplaced ?? stripped.unplaced;
      const wrappers = [...carrier.chain, ...stripped.wrappers];
      const wrapperWords = [...carrier.chainWords, ...stripped.wrapperWords];

      // `env -C DIR` and `sudo -D DIR` move this command only, not the shell.
      let here = frame.cwd;
      for (const d of stripped.chdirs) here = enterDirectory(here, d, { ...frame, cwd: here }, item.literal, roots);
      const at: ShellFrame = { ...frame, cwd: here };

      // `watch CMD`, `env -S STRING`: a command string, read like a nested shell.
      if (stripped.text !== undefined) {
        walkString(stripped.text, at, { level: down, chain: wrappers, chainWords: wrapperWords, caseArm, unplaced, background }, state);
        continue;
      }
      if (argv.length === 0) {
        // A segment of bare `NAME=value` words binds them for later segments.
        if (stripped.wrappers.length === 0 && unplaced === null && stripped.assignments.length > 0) {
          frame = reach.frame = bindAssignments(frame, stripped.assignments, item.literal, false, roots);
        }
        continue;
      }

      const nested = rules.nestedShells ? nestedString(raw, operators) : null;
      if (nested !== null) {
        const carried: Carrier = { level: down, chain: [...wrappers, argv[0] as string], chainWords: [...wrapperWords, [argv[0] as string]], caseArm, unplaced, background, piped };
        // A child shell (`sh -c`) sees only exported variables; a string the
        // outer shell expanded (no quoted `$`) already carries the values.
        const inherited =
          nested.inPlace || !item.literal.has(nested.text)
            ? at
            : { ...at, vars: new Map([...at.vars].filter(([, v]) => v.exported)) };
        const after = walkString(nested.text, inherited, carried, state);
        if (after !== null) {
          // Only `eval` runs in THIS shell, so only its frame — its `cd` AND its
          // `export`s — outlives it: `eval 'export GIT_DIR=x'; git commit`.
          if (nested.inPlace && stripped.chdirs.length === 0 && unplaced === null) {
            frame = reach.frame = after;
          }
          continue;
        }
      }

      // `bash <<X`: a heredoc on a nested shell's stdin is its script, read
      // like `-c` in this segment's running directory. A quoted body reaches
      // the child unexpanded, so it sees only exported variables.
      const script =
        rules.nestedShells && nested === null
          ? heredocScript(raw, item.words, item.heredocs, item.quotedOperator, stripped.unplaced)
          : null;
      if (script !== null) {
        const carried: Carrier = { level: down, chain: [...wrappers, argv[0] as string], chainWords: [...wrapperWords, [argv[0] as string]], caseArm, unplaced, background };
        const inherited = script.quoted ? { ...at, vars: new Map([...at.vars].filter(([, v]) => v.exported)) } : at;
        if (walkString(script.body as string, inherited, carried, state) !== null) continue;
      }
      // STE-953 (AC-STE-953.16), guard reading only: stdin text the base grammar does not follow is read
      // like `bash -c` too. The command itself is still emitted below, so nothing it says is lost.
      if (script === null && nested === null && rules.stdinScripts === true) {
        const fed = stdinFed(argv, item, lexed.items[index + 1]);
        if (fed !== null) {
          const inherited = fed.quoted ? { ...at, vars: new Map([...at.vars].filter(([, v]) => v.exported)) } : at;
          walkString(fed.body, inherited, { level: down, chain: [...wrappers, ...fed.chain.map((w) => w[0] as string)], chainWords: [...wrapperWords, ...fed.chain], caseArm, unplaced, background }, state);
        }
      }

      // An unread heredoc script is carried as the shell's last word, as an
      // unread `-c` string is, so a reader can still see what it spells.
      const shown = script !== null ? [...argv, script.body as string] : argv;
      const used = commandDirectory(argv, here, at, item.literal, roots);
      const unsure = used.unsure;
      const oneWord = argv.filter((w) => item.oneWord.has(w));
      const source = { piped, ...(unplaced === null ? {} : { by: unplaced.by }) };
      state.forms.push(() => ({ ...filledText(item.text, frame.vars), folder: null, ...source }));
      out.push({
        argv: unplaced === null ? expandGitDirectories(shown, at, item.literal, roots) : shown,
        dir: here.dir,
        unexpanded: here.dir === null ? here.word : null,
        wrappers,
        wrapperWords,
        moved: here.moved,
        assignments: [...frame.exported, ...stripped.assignments],
        // A nested string or heredoc script deeper than MAX_NESTING went unread.
        nestingExceeded: nested !== null || script !== null,
        caseArm,
        unplaced,
        background,
        ...(oneWord.length === 0 ? {} : { oneWord }),
        ...(unsure === undefined ? {} : {
              unreached: {
                part: unsure.part,
                dirs: unique([state.session, ...unsure.dirs]),
                form: { ...plainForm(item.text, frame, here, used), ...source },
              },
            }),
      });

      // A builtin run by an unplaced wrapper runs in a child process, not this shell.
      const builtin = rowOf(SHELL_BUILTINS, argv[0]);
      if (unplaced === null) {
        if (builtin !== undefined) {
          const expanded =
            argv[0] === "export" ? argv : argv.map((w, k) => (k === 0 ? w : expandDirectory(w, frame, item.literal, roots)));
          frame = builtinUnsure(builtin(frame, expanded), frame, argv, item.literal, roots);
        }
        frame = reach.frame = applyVariableEffects(frame, argv, item.literal, roots);
      }
    }
  }
  const end = reach.finish();
  // A compound this grammar never saw end is one of zsh's short forms: what followed it, and whether its body ran, is not known.
  for (const { from, to, part } of reach.unended) {
    for (let i = from; i < to; i++) {
      const found = out[i] as ShellInvocation;
      found.unreached ??= { part, dirs: unique([state.session, found.dir, null]), form: (state.forms[i] as () => PlainForm)() };
    }
  }
  // An `eval` hands this frame on to the commands after it.
  const [open] = reach.unended;
  return open === undefined ? end : unsettledFrame(end, start, open.part);
}

// ---------------------------------------------------------------------------
// Front doors.
// ---------------------------------------------------------------------------

/** The invocation stream plus whether every read scope's parentheses paired. */
export interface InvocationReading {
  invocations: ShellInvocation[];
  /** False when unquoted parentheses do not pair up (the scope extent is unknown). */
  balanced: boolean;
}

/** True when the command names `HOME` other than as `$HOME` or `${HOME}`, quoted text included. */
function mentionsHome(command: string): boolean {
  const rest = command.replace(/\$HOME(?![A-Za-z0-9_])|\$\{HOME\}/g, " ");
  return /(?<![A-Za-z0-9_])HOME(?![A-Za-z0-9_])/.test(rest);
}

/**
 * Read a command under explicit `rules`. `roots` is the injected checkout-root
 * lookup: the grammar consults it for `$(git rev-parse --show-toplevel)`, and
 * it is threaded here so readers that need a checkout (alias expansion,
 * candidate roots) take the same injected lookup the resolver does.
 */
export function readInvocations(
  command: string,
  sessionCwd: string,
  roots: CheckoutRootLookup | undefined,
  rules: ReadingRules = FULL_READING,
): InvocationReading {
  const { lexed } = lex(command, 0, false, 0);
  const state: WalkState = { rules, out: [], forms: [], balanced: lexed.balanced, roots, session: sessionCwd };
  const start: ShellFrame = { cwd: { dir: sessionCwd, word: null, moved: false }, exported: [], stack: [], vars: new Map() };
  if (!mentionsHome(command)) start.home = expandHome("~");
  walk(lexed, start, TOP_LEVEL, state);
  return { invocations: state.out, balanced: state.balanced };
}

/** Every simple command the shell would run, in order, under the full grammar. */
export function shellInvocations(
  command: string,
  sessionCwd: string,
  roots?: CheckoutRootLookup,
): ShellInvocation[] {
  return readInvocations(command, sessionCwd, roots, FULL_READING).invocations;
}

// ---------------------------------------------------------------------------
// The SMALL grammar — "did this command RUN that module?" (M_947c79, shared by
// the M_85e846 review).
//
// The recogniser above answers "what would the shell run, and where", which is
// the right question for placing a commit. A gate asking whether a Bash call
// MINTED a receipt needs a stricter answer: not "a `bun` ran somewhere in
// there" but "this command is one plain invocation of that exact file, and
// nothing else could have printed into its result". So this reading refuses
// everything the shell could branch on rather than modelling it, and both the
// tracker-write gate and the gate-receipt front door read through it. Two
// copies of it is how the two gates came to disagree about the one rule — the
// second copy was a substring regex, and `echo bun run <module> …` announced a
// receipt it never wrote.
// ---------------------------------------------------------------------------

/**
 * This plugin's own root: a gate trusts ITS plugin's modules, never a
 * same-named file elsewhere. `adapters/_shared/src` → `adapters/_shared` →
 * `adapters` → the plugin root.
 */
export const OWN_PLUGIN_ROOT = resolve(import.meta.dir, "..", "..", "..");

/** The documented spellings of the plugin root in a command, expanded to the caller's own root. */
const PLUGIN_ROOT_VARS = ["${CLAUDE_PLUGIN_ROOT}", "$CLAUDE_PLUGIN_ROOT"];

/** The plugin-root variable spelled at `command[i]`, or null. `$CLAUDE_PLUGIN_ROOTX` is another variable. */
export function pluginRootVarAt(command: string, i: number): string | null {
  for (const v of PLUGIN_ROOT_VARS) {
    if (!command.startsWith(v, i)) continue;
    if (v.startsWith("${") || !/[A-Za-z0-9_]/.test(command[i + v.length] ?? "")) return v;
  }
  return null;
}

/**
 * Split a Bash command into words under a deliberately small shell grammar,
 * or null when the command uses anything beyond it: unquoted metacharacters
 * (`;` `&` `|` `<` `>` `(` `)` `#` `*` `?` `~` `!` `{` `}` `[` `]` `\`),
 * command or variable substitution, or a newline. A command that could run a
 * second program — an `echo` chained after the real one, a comment carrying a
 * module name — is thereby not a deciding command at all. The one variable
 * allowed is the plugin root (`${CLAUDE_PLUGIN_ROOT}` / `$CLAUDE_PLUGIN_ROOT`,
 * bare or inside double quotes), expanded to `pluginRoot`: the spelling every
 * skill, adapter doc and hooks.json uses.
 */
export function simpleCommandWords(command: string, pluginRoot: string = OWN_PLUGIN_ROOT): string[] | null {
  const words: string[] = [];
  let cur: string | null = null;
  let i = 0;
  while (i < command.length) {
    const ch = command[i]!;
    const rootVar = ch === "$" ? pluginRootVarAt(command, i) : null;
    if (rootVar !== null) {
      cur = (cur ?? "") + pluginRoot;
      i += rootVar.length;
    } else if (ch === " " || ch === "\t") {
      if (cur !== null) words.push(cur);
      cur = null;
      i++;
    } else if (ch === "'") {
      const end = command.indexOf("'", i + 1);
      if (end < 0) return null;
      const body = command.slice(i + 1, end);
      if (body.includes("\n")) return null;
      cur = (cur ?? "") + body;
      i = end + 1;
    } else if (ch === '"') {
      let body = "";
      let j = i + 1;
      for (; j < command.length && command[j] !== '"'; j++) {
        const v = command[j] === "$" ? pluginRootVarAt(command, j) : null;
        if (v !== null) {
          body += pluginRoot;
          j += v.length - 1;
        } else if (/[$`\\\n]/.test(command[j]!)) {
          return null;
        } else {
          body += command[j];
        }
      }
      if (j >= command.length) return null;
      cur = (cur ?? "") + body;
      i = j + 1;
    } else if (/[A-Za-z0-9_./:=@%+,-]/.test(ch)) {
      cur = (cur ?? "") + ch;
      i++;
    } else {
      return null;
    }
  }
  if (cur !== null) words.push(cur);
  return words;
}

/**
 * `path` through the filesystem's own eyes, or its absolute spelling when it
 * cannot be resolved. Two spellings of one file must compare equal, or a
 * checkout reached through a symlink would look like a same-named file
 * somewhere this plugin does not own.
 */
export function realpathOr(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/**
 * STE-791 — `command` with only the blanks the shell itself splits on (space
 * and tab) trimmed from its ends, or null when any other whitespace or control
 * character appears anywhere in it. `String.prototype.trim()` also strips
 * U+00A0, `\v`, `\f`, U+2028/9 and U+FEFF, none of which the shell treats as
 * blanks, so a reader trimming with it would grade a different word than the
 * shell runs.
 */
export function trimShellBlanks(command: string): string | null {
  if (/(?![ \t])[\p{White_Space}\p{Cc}\p{Cf}]/u.test(command)) return null;
  return command.replace(/^[ \t]+|[ \t]+$/g, "");
}

/** One plain `bun [run] <absolute module path> <args…>`, as a realpath plus its arguments. */
export interface BunInvocation {
  /** The module the command runs, realpath-resolved. */
  module: string;
  /** The words after the module path. */
  args: string[];
}

/**
 * The module an `bun [run] <absolute path> …` command RUNS, or null when the
 * command is not one plain such invocation under `simpleCommandWords` — or
 * carries whitespace other than space and tab, or a control or format
 * character, anywhere (`trimShellBlanks`). One final line ending (`\n`,
 * `\r\n` or `\r`) is stripped first, so an honest command that ends in a
 * newline still counts; any other such character, a second ending included,
 * still refuses it.
 *
 * `bun <path>` with no `run` is accepted: Bun runs a file either way, so a gate
 * that understood only the `run` spelling would refuse an honest caller.
 */
export function bunInvocation(command: string, pluginRoot?: string): BunInvocation | null {
  const trimmed = trimShellBlanks(command.replace(/(?:\r\n|\r|\n)$/, ""));
  const words = trimmed === null ? null : simpleCommandWords(trimmed, pluginRoot);
  if (words === null || words[0] !== "bun") return null;
  const at = words[1] === "run" ? 2 : 1;
  const target = words[at];
  if (target === undefined || !target.startsWith("/")) return null;
  return { module: realpathOr(target), args: words.slice(at + 1) };
}

/**
 * STE-875 (moved here by STE-893) — the closed set of constructs that take a command outside the
 * plain-invocation grammar (`bunInvocation` / `simpleCommandWords`): a stable
 * key → the name the refusal note prints. No name contains another, so a note
 * carrying one names no second.
 */
export const NON_PLAIN_CONSTRUCTS = Object.freeze({
  semicolon: "`;`",
  andAnd: "`&&`",
  orOr: "`||`",
  pipe: "`|`",
  background: "`&`",
  redirection: "a redirection",
  subshell: "a subshell",
  shellBody: "a `-c` shell body",
  variable: "a `$` variable",
  commandSubstitution: "a command substitution",
  backslash: "a backslash",
  newline: "a newline",
  tilde: "`~`",
  glob: "a glob character",
  comment: "`#`",
  brace: "a brace",
  history: "`!`",
  leadingWord: "a first word other than `bun`",
  modulePath: "a module path that is not absolute",
  other: "an unsupported character or quote",
} as const);

export type NonPlainConstruct = keyof typeof NON_PLAIN_CONSTRUCTS;

/** Whitespace other than space and tab, or a control or format character: what `trimShellBlanks` refuses anywhere. */
const NOT_A_SHELL_BLANK = /(?![ \t])[\p{White_Space}\p{Cc}\p{Cf}]/u;
/** The unquoted characters the grammar refuses that name a construct on their own. */
const UNQUOTED_CONSTRUCTS: Readonly<Record<string, NonPlainConstruct>> = {
  ";": "semicolon",
  "<": "redirection",
  ">": "redirection",
  "(": "subshell",
  ")": "subshell",
  "`": "commandSubstitution",
  "\\": "backslash",
  "~": "tilde",
  "*": "glob",
  "?": "glob",
  "[": "glob",
  "]": "glob",
  "#": "comment",
  "{": "brace",
  "}": "brace",
  "!": "history",
};

/**
 * STE-875 — the first construct, by position in `command`, that takes it
 * outside the plain-invocation grammar; null when `bunInvocation` reads it as
 * one plain `bun [run] <absolute module> <args>` command. A command with no
 * refused character is named by what the grammar finds once every character
 * passed: a nested-shell `-c` body, a first word that is not `bun`, a module
 * path that is not absolute. Pure: it reads the command and nothing else.
 */
export function nonPlainConstruct(command: string): NonPlainConstruct | null {
  if (bunInvocation(command, OWN_PLUGIN_ROOT) !== null) return null;
  // The grammar strips one final line ending before it reads the command.
  const text = command.replace(/(?:\r\n|\r|\n)$/, "");
  /** A character no quoting makes legal: a line break, or another blank or control character. */
  const blank = (ch: string): NonPlainConstruct | null =>
    ch === "\n" || ch === "\r" ? "newline" : NOT_A_SHELL_BLANK.test(ch) ? "other" : null;
  /**
   * What the `$` at `at` is: the length of the plugin-root variable, the one
   * expansion the grammar allows (read by the grammar's own recogniser), or
   * the construct it starts.
   */
  const dollar = (at: number): NonPlainConstruct | number => {
    const root = pluginRootVarAt(text, at);
    if (root !== null) return root.length;
    return text[at + 1] === "(" ? "commandSubstitution" : "variable";
  };
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    const refused = blank(ch);
    if (refused !== null) return refused;
    if (ch === "$") {
      const d = dollar(i);
      if (typeof d !== "number") return d;
      i += d;
    } else if (ch === "'") {
      const end = text.indexOf("'", i + 1);
      if (end < 0) return "other";
      for (let j = i + 1; j < end; j++) {
        const inQuote = blank(text[j]!);
        if (inQuote !== null) return inQuote;
      }
      i = end + 1;
    } else if (ch === '"') {
      let j = i + 1;
      for (; j < text.length && text[j] !== '"'; j++) {
        const c = text[j]!;
        const inQuote = blank(c);
        if (inQuote !== null) return inQuote;
        if (c === "$") {
          const d = dollar(j);
          if (typeof d !== "number") return d;
          j += d - 1;
        } else if (c === "`") {
          return "commandSubstitution";
        } else if (c === "\\") {
          return "backslash";
        }
      }
      if (j >= text.length) return "other";
      i = j + 1;
    } else if (ch === "&") {
      return text[i + 1] === "&" ? "andAnd" : text[i + 1] === ">" ? "redirection" : "background";
    } else if (ch === "|") {
      return text[i + 1] === "|" ? "orOr" : "pipe";
    } else if (ch === " " || ch === "\t" || /[A-Za-z0-9_./:=@%+,-]/.test(ch)) {
      i++;
    } else {
      return UNQUOTED_CONSTRUCTS[ch] ?? "other";
    }
  }
  // Every character passed: the words are what the grammar refuses.
  const words = simpleCommandWords(text.replace(/^[ \t]+|[ \t]+$/g, ""), OWN_PLUGIN_ROOT);
  if (words === null) return "other";
  if (words[0] !== "bun") {
    const shell = isNestedShell(words[0] ?? "") && words.includes("-c");
    return shell ? "shellBody" : "leadingWord";
  }
  return "modulePath";
}
