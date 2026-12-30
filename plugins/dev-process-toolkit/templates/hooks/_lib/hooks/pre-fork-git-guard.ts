// STE-916 (dpt#157) — PreToolUse(Bash) guard: a DPT fork never mutates the
// shared working tree through git, and never starts a background run.
//
// Exits 0 unless the payload comes from a fork (`agent_id` set) whose
// `agent_type` is `dev-process-toolkit:<stem>`, `<stem>` one of the file stems
// under this plugin's `agents/`. A bare stem is not a DPT fork: since STE-923
// every DPT fork carries the prefix, and an operator's own agent may share a
// stem (`code-reviewer`). The main session and the operator's own subagents
// are never touched. Fail-open on empty or unparseable stdin.
//
// STE-927 (dpt#179): a tdd fork's test run must be bounded. A call that runs a
// known test runner outside `bounded-run`, `timeout -k`, `gtimeout -k` or the
// STE-917 perl form is refused, with the command wrapped in `bounded-run` as
// the remedy. A runner under `bounded-run`, `gtimeout` or perl is an argument
// of that program, so the reader never sees it as an invocation: it passes.
// `timeout` is a wrapper the reader strips, so its `-k` is checked on the raw
// command. The runner list is static; an unlisted runner falls to the prose
// rule in docs/tdd-fork-test-runs.md.

import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { resolveGitSubcommand, gitAliasOf, type GitAliasLookup } from "../../../../adapters/_shared/src/commit_target_repo.ts";
import { emitNFR10, endHook, parseHookPayload } from "../session.ts";
import { argv0Is, FULL_READING, isUnexpanded, MAX_NESTING, NESTED_SHELLS, readInvocations, type ShellInvocation } from "../../../../adapters/_shared/src/shell_invocations.ts";

export const HOOK_NAME = "pre-fork-git-guard";

const PLUGIN_ROOT = resolve(import.meta.dir, "..", "..", "..", "..");
const AGENT_PREFIX = "dev-process-toolkit:";

/** The file stems under `agents/`: the names a DPT fork runs as. */
export function dptAgentNames(root: string = PLUGIN_ROOT): Set<string> {
  try {
    return new Set(readdirSync(join(root, "agents")).filter((f) => f.endsWith(".md")).map((f) => f.slice(0, -3)));
  } catch {
    return new Set();
  }
}

// Git's global options (adapters/_shared/src/git_global_options.ts) are skipped inside resolveGitSubcommand, which also follows aliases.
/** Subcommands that rewrite the working tree or index (pull, rebase and merge may also autostash it). */
const MUTATING = new Set(["stash", "reset", "checkout", "switch", "restore", "clean", "pull", "rebase", "merge", "cherry-pick", "revert", "am", "bisect"]);

/**
 * Review r8 of dpt#207 (STE-940): a fork never runs `git worktree` itself. Rounds 5 to 7 read the
 * paths and options of `add|remove|move` and each round found a spelling git parses differently
 * (a bare name matched by suffix, DWIM branches, abbreviated options, a later `--no-detach`). So
 * every verb but `list` is refused, however the call is reached (`-C`, `cd`, an `env` prefix,
 * `bash -c`) and whatever verb follows, a variable or substituted one included. A subcommand named
 * through a variable or a command substitution is refused unexpanded, and an alias is resolved through
 * git config. Still unread: `Git stash` on a case-insensitive filesystem, `git-stash` by exec path,
 * `xcrun git stash`, an alias planted by a direct file write in the same call, and `$GIT stash`.
 * The fork makes and removes its scratch tree through `defect_check.ts scratch
 * add|clear`, which calls git through `Bun.spawnSync`, out of this Bash-tool guard's sight.
 */
const WORKTREE_READ_ONLY = new Set(["list"]);

function worktreeRefusal(rest: string[]): string | null {
  const verb = rest[0];
  if (verb === undefined || WORKTREE_READ_ONLY.has(verb)) return null;
  return `\`git worktree ${verb}\` changes a worktree or its registration; a fork never runs \`git worktree\` itself, the \`defect_check.ts scratch add|clear\` helper does it`;
}

/** Programs that run their arguments as a command without the reader reading through them. */
const ARGUMENT_RUNNERS: ReadonlySet<string> = new Set(["perl", "gtimeout", "timeout", "bounded-run"]);

/**
 * STE-953 (AC-STE-953.16): the guard reads with the full grammar plus the stdin scripts the base grammar
 * does not follow (`cat <<E | bash`, `bash <<<'…'`, a shell behind `bounded-run`). Only the guard reads
 * this way; every other reader of the shared module keeps `FULL_READING`.
 */
const GUARD_READING = { ...FULL_READING, stdinScripts: true };
export function guardInvocations(command: string, cwd: string): ShellInvocation[] {
  return readInvocations(command, cwd, undefined, GUARD_READING).invocations;
}

const GNU_WRAPPERS: ReadonlyMap<string, string> = new Map([
  ["genv", "env"],
  ["gnice", "nice"],
  ["gnohup", "nohup"],
]);

/** `NAME+=value` and `NAME[i]=value`: assignments the reader's plain `NAME=value` rule leaves as the program word. */
const ASSIGNMENT_WORD = /^[A-Za-z_][A-Za-z0-9_]*(\[[^\]]*\])?\+?=/;

/**
 * The words a wrapper or a spelling hands on as its command, or null (STE-953). Read through: the bound
 * wrappers (`bounded-run <s>`, `gtimeout`/`timeout`, the perl form after its `-e` program, an optional
 * `--` and the seconds word its `shift` takes), `caffeinate`, `genv` and `gnice` (as `env` and `nice`),
 * `builtin`, a leading `{`, `!` or `--`, a `NAME+=value` word, and a shell running a file named `bounded-run`.
 */
function wrappedWords(argv: readonly string[]): string[] | null {
  const prog = programOf(argv[0]);
  const a0 = argv[0] ?? "";
  if (a0 === "{" || a0 === "!" || a0 === "--" || prog === "builtin" || ASSIGNMENT_WORD.test(a0)) return argv.length > 1 ? argv.slice(1) : null;
  // GNU coreutils under their Homebrew `g` names read as the wrappers they are (review round 2).
  if (prog === "gtime") {
    // GNU time: `-f FMT`, `-o FILE`, `--format=…`, `--output=…`, and flags such as `-v`, `-p`, `-a`, `-q`.
    let i = 1;
    while (i < argv.length) {
      const w = argv[i] as string;
      if (w === "--") { i += 1; break; }
      if (w === "-f" || w === "-o" || w === "--format" || w === "--output") i += 2;
      else if (w.startsWith("-") && w !== "-") i += 1;
      else break;
    }
    return i < argv.length ? argv.slice(i) : null;
  }
  const gnu = GNU_WRAPPERS.get(prog);
  if (gnu !== undefined) return argv.length > 1 ? [gnu, ...argv.slice(1)] : null;
  if (prog === "gstdbuf" || prog === "stdbuf") {
    let i = 1;
    while (i < argv.length) {
      const w = argv[i] as string;
      if (/^-[ioe]$/.test(w) || /^--(input|output|error)$/.test(w)) i += 2;
      else if (/^-[ioe]./.test(w) || /^--(input|output|error)=/.test(w)) i += 1;
      else break;
    }
    return i < argv.length ? argv.slice(i) : null;
  }
  if (NESTED_SHELLS.has(prog) && programOf(argv[1]) === "bounded-run") return argv.slice(1);
  let start = -1;
  if (prog === "bounded-run") start = 2;
  else if (prog === "caffeinate") {
    let i = 1;
    while (i < argv.length) {
      const w = argv[i] as string;
      if (w === "-t" || w === "-w") i += 2;
      else if (/^-[dimsu]+$/.test(w)) i += 1;
      else break;
    }
    start = i;
  } else if (prog === "perl") {
    const e = argv.findIndex((w, i) => i > 0 && /^-[A-Za-z]*[eE]$/.test(w));
    if (e > 0) {
      start = e + 2;
      if (argv[start] === "--") start += 1;
      // The STE-917 form's program takes its bound with `shift`: that word is the seconds, not the command.
      if (/\bshift\b/.test(argv[e + 1] ?? "") && /^\d+(\.\d+)?$/.test(argv[start] ?? "")) start += 1;
    }
  } else if (prog === "gtimeout" || prog === "timeout") {
    let i = 1;
    for (; i < argv.length; i++) {
      const w = argv[i] as string;
      if (w === "--") { i++; break; }
      if (w === "-k" || w === "--kill-after" || w === "-s" || w === "--signal") { i++; continue; }
      if (w.startsWith("-") && w !== "-") continue;
      break;
    }
    start = i + 1;
  }
  if (start < 0 || start >= argv.length) return null;
  return argv.slice(start);
}

const shQuote = (w: string): string => `'${w.replace(/'/g, "'\\''")}'`;

/**
 * An invocation and every invocation an argument-running wrapper hands its words to, read again
 * (a nested shell's body included). `bound` is true once a wrapper on the way bounds the run; `reaped`
 * only once `bounded-run` does, the one bound that ends a job its command leaves behind (AC-STE-953.15).
 */
function expandInvocation(
  inv: ShellInvocation,
  bound: boolean,
  reaped: boolean,
  read: (command: string, cwd: string) => ShellInvocation[],
  cwd: string,
  aliases: GitAliasLookup,
  depth = 0,
): Array<{ inv: ShellInvocation; bound: boolean; reaped: boolean }> {
  const here = bound || boundedInvocation(inv);
  const hereReaped = reaped || boundedRunInvocation(inv);
  const out = [{ inv, bound, reaped: reaped || chainedBoundedRun(inv) }];
  if (depth >= MAX_NESTING) return out;
  // Review round 2: a `!` alias body is a command line of its own, so every check reads it as one
  // (a background job, an unbounded test run, a bound wrapper in front of a git call).
  const body = shellAliasBody(inv, aliases);
  if (body !== null) {
    for (const inner of read(body.command, body.dir)) out.push(...expandInvocation(inner, here, hereReaped, read, body.dir, aliases, depth + 1));
  }
  const words = wrappedWords(inv.argv);
  if (words === null) return out;
  for (const inner of read(words.map(shQuote).join(" "), cwd)) out.push(...expandInvocation(inner, here, hereReaped, read, cwd, aliases, depth + 1));
  return out;
}

/** One lookup per directory and name within a single check: the alias-body pass and the refusal share it. */
function memoLookup(aliases: GitAliasLookup): GitAliasLookup {
  const seen = new Map<string, string | null | undefined>();
  return (dir, name) => {
    const key = `${dir}\u0000${name}`;
    if (!seen.has(key)) seen.set(key, aliases(dir, name));
    return seen.get(key);
  };
}

/** The command a git call runs through a `!` alias, read through the shared expansion, or null. */
function shellAliasBody(inv: ShellInvocation, aliases: GitAliasLookup): { command: string; dir: string } | null {
  const argv = DOLLAR_GIT.test(inv.argv[0] ?? "") ? ["git", ...inv.argv.slice(1)] : inv.argv;
  if (!argv0Is(argv[0], "git")) return null;
  const reading = resolveGitSubcommand(argv, inv.dir, aliases, inv.unexpanded);
  return reading.kind === "shell" ? { command: reading.command, dir: reading.dir } : null;
}

/** The first way a call can change the git config an alias is read from, or null. */
function configSource(globals: readonly string[], assignments: readonly string[]): string | null {
  for (let i = 0; i < globals.length; i++) {
    const g = globals[i] as string;
    if (g === "--config-env" || g.startsWith("--config-env=")) return "--config-env";
    if (g === "-c") {
      const key = (globals[i + 1] ?? "").split("=")[0]!.toLowerCase();
      if (key === "include.path" || key.startsWith("includeif.")) return `-c ${key}`;
    }
  }
  for (const a of assignments) {
    const name = a.split("=")[0] as string;
    if (name.startsWith("GIT_CONFIG") || name === "HOME" || name === "XDG_CONFIG_HOME") return name;
  }
  return null;
}

const CONFIG_VALUED = new Set(["--file", "-f", "--blob", "--type", "-t", "--default", "--comment", "--value", "--url"]);
/** Long options of `git config` that write. Git takes any unambiguous prefix of a long option (`--uns`). */
const CONFIG_WRITE_OPTIONS = ["--add", "--replace-all", "--unset", "--unset-all", "--rename-section", "--remove-section"];
/**
 * Options of `git config` known by their full names (review round 4): with only these before the key, the
 * key is judged alone. Any other option word (a prefix such as `--fil`, a bundle such as `-zf`, a future
 * option) may take the next word as its value, so then every word is checked, which fails closed.
 */
const CONFIG_KNOWN_OPTIONS: ReadonlySet<string> = new Set([
  ...CONFIG_VALUED,
  ...CONFIG_WRITE_OPTIONS,
  "--edit", "-e", "--global", "--system", "--local", "--worktree", "--show-origin", "--show-scope", "--null", "-z",
  "--name-only", "--bool", "--int", "--bool-or-int", "--path", "--expiry-date", "--includes", "--no-includes",
  "--fixed-value", "--all", "--get", "--get-all", "--get-regexp", "--get-urlmatch", "--get-color", "--get-colorbool",
  "--list", "-l", "--no-type",
  // `git config get` options (review round 6).
  "--regexp", "--show-names",
]);

/** True when this word names a write option of `git config` by a prefix git would accept; an ambiguous prefix counts. */
function configWriteOption(word: string): string | null {
  if (!word.startsWith("--") || word.length < 3 || word.includes("=")) return null;
  return CONFIG_WRITE_OPTIONS.find((o) => o.startsWith(word)) ?? null;
}
/** True when this word is `--edit` or a prefix git would take for it, or `-e`. */
function configEditOption(word: string): boolean {
  return word === "-e" || (word.startsWith("--") && word.length >= 3 && "--edit".startsWith(word));
}
const CONFIG_WRITE_VERBS = new Set(["set", "unset", "rename-section", "remove-section"]);
/** A key or section name in the alias, include or includeIf section (any case). */
const ALIAS_OR_INCLUDE = /^(alias|include|includeif)(\.|$)/;

/**
 * Why a `git config` call is refused, or null (AC-STE-954.7, amended by review round 2): an edit, or a
 * write whose key or section names the alias, include or includeIf section. A call with one positional
 * and no write option is a read (`git config alias.x`, `--show-origin alias.x`).
 */
function configRefusal(rest: readonly string[]): string | null {
  const positional: string[] = [];
  let writeFlag = false;
  let readFlag = false;
  let sections = false;
  let unknownOption = false;
  for (let i = 0; i < rest.length; i++) {
    const t = rest[i] as string;
    if (t.startsWith("-") && t !== "-" && !CONFIG_KNOWN_OPTIONS.has(t.split("=")[0] as string)) unknownOption = true;
    if (configEditOption(t)) return "`git config --edit` can write an alias or include";
    const write = configWriteOption(t);
    if (write !== null) {
      writeFlag = true;
      if (write === "--rename-section" || write === "--remove-section") sections = true;
    } else if (t.startsWith("--get") || t === "--list" || t === "-l") readFlag = true;
    if (CONFIG_VALUED.has(t)) {
      i++;
      continue;
    }
    if (t.startsWith("-")) continue;
    positional.push(t);
  }
  // A subcommand (`get`, `set`, `edit`, …) is only ever the first word after `config` (review round 5).
  const first = rest[0] ?? "";
  const verb = first.startsWith("-") ? "" : first.toLowerCase();
  if (verb === "edit") return "`git config edit` can write an alias or include";
  let write: boolean;
  let names: string[];
  // Review round 5: with an option not known by its full name, git may take the next word as its value or
  // parse the call another way, so the call is never taken for a read and every word is checked.
  // Review round 3: otherwise a key write is judged by its key alone, never its value (`git config
  // commit.template include`); a section rename or removal by every section name it takes.
  if (unknownOption) {
    write = true;
    names = positional;
  } else if (CONFIG_WRITE_VERBS.has(verb)) {
    write = true;
    names = verb === "rename-section" || verb === "remove-section" ? positional.slice(1, 3) : positional.slice(1, 2);
  } else if (verb === "get" || verb === "list") {
    write = false;
    names = [];
  } else {
    write = writeFlag || (!readFlag && positional.length >= 2);
    names = sections ? positional.slice(0, 2) : positional.slice(0, 1);
  }
  if (!write) return null;
  const hit = names.map((n) => n.toLowerCase()).find((n) => ALIAS_OR_INCLUDE.test(n));
  if (hit === undefined) return null;
  return `\`git config\` is refused from a fork when it writes \`${hit}\` (an alias or include changes what git runs)`;
}

const DOLLAR_GIT = /^\$["']?git["']?$/;

/** Why one invocation is refused, or null. */
function refusal(
  inv: ShellInvocation,
  cwd: string,
  read: (command: string, cwd: string) => ShellInvocation[],
  aliases: GitAliasLookup,
  depth = 0,
): string | null {
  if (inv.nestingExceeded) return `a nested shell deeper than ${MAX_NESTING} levels could not be read`;
  // Review round 3: a `!` alias whose body calls git again (itself, or a chain) is read to a bound.
  if (depth > MAX_NESTING) return `a \`!\` alias calls git deeper than ${MAX_NESTING} levels (an alias that calls itself), so it could not be read`;
  // `$'git'` and `$"git"` are git spelled with quotes the reader keeps as a `$` (AC-STE-953.18).
  const argv = DOLLAR_GIT.test(inv.argv[0] ?? "") ? ["git", ...inv.argv.slice(1)] : inv.argv;
  if (!argv0Is(argv[0], "git")) return null;
  const reading = resolveGitSubcommand(argv, inv.dir, aliases, inv.unexpanded);
  // STE-990: a variable or another expansion is no alias: name the word.
  if (reading.kind === "unreadable" && isUnexpanded(reading.name)) {
    return `the word \`${reading.name}\` stands where a git command should be, so the guard can't read what git runs; write the git command out`;
  }
  if (reading.kind === "git" && !reading.builtin) {
    return `\`git ${reading.sub}\` is no git builtin and no alias the guard could resolve (\`git lfs\` and other external commands are refused from a fork)`;
  }
  if ((reading.kind === "git" && reading.aliased) || reading.kind === "shell" || reading.kind === "unreadable") {
    const source = configSource(reading.kind === "unreadable" ? argv.slice(1) : reading.globals, inv.assignments);
    if (source !== null) return `an alias is resolved through git config, but the call carries a config source (${source}) that can change what it runs`;
  }
  if (reading.kind === "unreadable") return `the git alias \`${reading.name}\` could not be read`;
  if (reading.kind === "deep") return "a git alias chain deeper than the bound could not be read";
  if (reading.kind === "shell") {
    for (const inner of read(reading.command, reading.dir)) {
      const why = refusal(inner, reading.dir, read, aliases, depth + 1);
      if (why !== null) return why;
    }
    return null;
  }
  const { sub, rest } = reading;
  if (sub === undefined) return null;
  if (sub === "worktree") return worktreeRefusal(rest);
  if (sub === "config") return configRefusal(rest);
  if (!MUTATING.has(sub)) return null;
  if (sub === "stash" && (rest[0] === "list" || rest[0] === "show")) return null;
  return `\`git ${sub}\` rewrites the shared working tree`;
}

/** Programs that leave a job running past the call, whether a wrapper or the program word. */
const DETACHERS = new Set(["nohup", "setsid", "coproc"]);

/** The phrase every background refusal carries: the hook picks the background remedy by it (AC-STE-953.21). */
export const BACKGROUND_REASON = "leaves a background job running past the call";

/** Why an invocation leaves a job running past the call, or null. `bounded-run` reaps an `&` job; nothing reaps a detached one. */
function backgroundRefusal(inv: ShellInvocation, reaped: boolean): string | null {
  const detacher = [...inv.wrappers, programOf(inv.argv[0])].find((w) => DETACHERS.has(w));
  if (detacher !== undefined) return `\`${detacher}\` ${BACKGROUND_REASON}`;
  if (inv.background && !reaped) return `a \`&\` job ${BACKGROUND_REASON}`;
  return null;
}

/**
 * The refusal reason for a command, or null when it may run. A command the
 * reader cannot read is refused, like a nested shell past its depth bound:
 * the guard fails closed on the command, and open only on the payload.
 */
export function refuseCommand(
  command: string,
  cwd: string,
  read: (command: string, cwd: string) => ShellInvocation[] = guardInvocations,
  lookup: GitAliasLookup = gitAliasOf,
): string | null {
  const aliases = memoLookup(lookup);
  let invocations: ShellInvocation[];
  try {
    invocations = read(command, cwd);
  } catch {
    return "the command could not be read";
  }
  try {
    for (const top of invocations) {
      for (const { inv, reaped } of expandInvocation(top, false, false, read, cwd, aliases)) {
        const why = backgroundRefusal(inv, reaped) ?? refusal(inv, cwd, read, aliases);
        if (why !== null) return why;
      }
    }
  } catch {
    return "the command could not be read";
  }
  return null;
}

/** The program word's final path segment. */
function programOf(word: string | undefined): string {
  return word === undefined ? "" : word.slice(word.lastIndexOf("/") + 1);
}

const PYTHONS = /^python(?:3(?:\.\d+)?)?$/;

/**
 * The test runner an argv starts, or null. Package-manager runners (`uv run`,
 * `poetry run`, `npx`, `pnpm exec`) are read through to the program they run.
 */
export function testRunnerOf(argv: readonly string[]): string | null {
  const prog = programOf(argv[0]);
  const a1 = argv[1];
  const a2 = argv[2];
  if ((prog === "uv" || prog === "poetry" || prog === "pipenv" || prog === "hatch") && a1 === "run") return testRunnerOf(argv.slice(2));
  if ((prog === "npx" || prog === "bunx") && a1 !== undefined) return testRunnerOf(argv.slice(1));
  if (prog === "pnpm" && a1 === "exec") return testRunnerOf(argv.slice(2));
  if (prog === "flutter" && a1 === "test") return "flutter test";
  if (prog === "fvm" && a1 === "flutter" && a2 === "test") return "fvm flutter test";
  if (prog === "dart" && a1 === "test") return "dart test";
  if (prog === "bun" && a1 === "test") return "bun test";
  if (prog === "bun" && a1 === "run" && a2 === "test") return "bun run test";
  if (prog === "npm" || prog === "pnpm" || prog === "yarn") {
    if (a1 === "test" || a1 === "t" || (a1 === "run" && a2 === "test")) return `${prog} test`;
    if ((prog === "pnpm" || prog === "yarn") && (a1 === "vitest" || a1 === "jest" || a1 === "mocha")) return `${prog} ${a1}`;
    return null;
  }
  if (prog === "jest" || prog === "vitest" || prog === "pytest" || prog === "mocha") return prog;
  if (PYTHONS.test(prog) && a1 === "-m" && a2 === "pytest") return "python -m pytest";
  if ((prog === "go" || prog === "cargo" || prog === "mvn") && a1 === "test") return `${prog} test`;
  if ((prog === "gradle" || prog === "gradlew") && argv.slice(1).includes("test")) return `${prog} test`;
  if (prog === "make" && argv.slice(1).includes("test")) return "make test";
  return null;
}

/**
 * The command's top-level commands, split at unquoted `&&`, `||`, `;`, `|`, `&`, a newline and
 * a parenthesis. Quotes and backslashes are honoured, so a `bash -c '…'` body stays one command.
 */
export function topLevelCommands(command: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (quote !== null) {
      cur += c;
      if (c === "\\" && quote === '"' && i + 1 < command.length) cur += command[++i];
      else if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      cur += c;
      continue;
    }
    if (c === "\\" && i + 1 < command.length) {
      cur += c + command[++i];
      continue;
    }
    // `2>&1`, `>&2` and `&>` are redirections, not a separator.
    const redirect = c === "&" && (cur.endsWith(">") || command[i + 1] === ">");
    if (!redirect && (c === "&" || c === "|" || c === ";" || c === "\n" || c === "(" || c === ")")) {
      if (cur.trim() !== "") out.push(cur.trim());
      cur = "";
      if ((c === "&" || c === "|") && command[i + 1] === c) i++;
      continue;
    }
    cur += c;
  }
  if (cur.trim() !== "") out.push(cur.trim());
  return out;
}

/** A whole number of at least 1. */
const WHOLE_BOUND = /^0*[1-9]\d*$/;

/** `timeout` / `gtimeout` words with a `-k` / `--kill-after` and a duration above 0. */
function timeoutWordsBound(words: readonly string[]): boolean {
  if (!/^g?timeout$/.test(programOf(words[0]))) return false;
  let kill = false;
  let i = 1;
  for (; i < words.length; i++) {
    const w = words[i] as string;
    if (w === "--") { i++; break; }
    // AC-STE-953.17: a kill-after of 0 never sends KILL, so it bounds nothing.
    if (w === "-k" || w === "--kill-after") { kill = positiveDuration(words[i + 1]); i++; continue; }
    if (w.startsWith("--kill-after=")) { kill = positiveDuration(w.slice("--kill-after=".length)); continue; }
    if (/^-k./.test(w) && !w.startsWith("--")) { kill = positiveDuration(w.slice(2)); continue; }
    if (w === "-s" || w === "--signal") { i++; continue; }
    if (w.startsWith("-") && w !== "-") continue;
    break;
  }
  const duration = words[i];
  return kill && positiveDuration(duration);
}

/** A timeout duration above 0 (`5`, `1.5`, `2m`). */
function positiveDuration(word: string | undefined): boolean {
  return word !== undefined && /^\d+(\.\d+)?[smhd]?$/.test(word) && parseFloat(word) > 0;
}

/** The STE-917 perl form: a process group, an alarm and a KILL after the grace, read from the `-e` program. */
function perlFormBound(argv: readonly string[]): boolean {
  if (programOf(argv[0]) !== "perl") return false;
  const e = argv.findIndex((w, i) => i > 0 && /^-[A-Za-z]*[eE]$/.test(w));
  const program = e > 0 ? (argv[e + 1] ?? "").replace(/#[^\n]*/g, "") : "";
  return /\bsetpgrp\b/.test(program) && /\balarm\b/.test(program) && /"KILL"|'KILL'/.test(program);
}

/** `bounded-run <s>` words with a whole number of at least 1. */
function boundedRunWords(words: readonly string[]): boolean {
  return programOf(words[0]) === "bounded-run" && WHOLE_BOUND.test(words[1] ?? "");
}

/** True when this one invocation runs under a process-group bound, its own or one in its wrapper chain. */
function boundedInvocation(inv: ShellInvocation): boolean {
  const argv = inv.argv;
  if (boundedRunWords(argv) || timeoutWordsBound(argv) || perlFormBound(argv)) return true;
  return (inv.wrapperWords ?? []).some((w) => timeoutWordsBound(w) || boundedRunWords(w) || perlFormBound(w));
}

/** True when this invocation IS `bounded-run`: what it runs is reaped with its group. */
function boundedRunInvocation(inv: ShellInvocation): boolean {
  return boundedRunWords(inv.argv);
}

/** True when `bounded-run` sits in this invocation's wrapper chain (a script it feeds a shell on stdin). */
function chainedBoundedRun(inv: ShellInvocation): boolean {
  return (inv.wrapperWords ?? []).some(boundedRunWords);
}

const RUNNER_PROGRAMS = new Set(["bun", "npm", "pnpm", "yarn", "cargo", "go", "dart", "flutter", "mvn"]);

/**
 * True when a known runner program's subcommand word is still an unexpanded shell word. A word holding
 * a `/` names a file, never a subcommand such as `test` (AC-STE-953.20).
 */
function unreadableRunnerWord(argv: readonly string[]): boolean {
  return RUNNER_PROGRAMS.has(programOf(argv[0])) && argv[1] !== undefined && isUnexpanded(argv[1]) && !argv[1].includes("/");
}

/** The test runner an invocation starts, read through an argument-running program too. */
function runnerOfInvocation(argv: readonly string[]): string | null {
  const direct = testRunnerOf(argv);
  if (direct !== null || !ARGUMENT_RUNNERS.has(programOf(argv[0]))) return direct;
  for (let i = 1; i < argv.length; i++) {
    const runner = testRunnerOf(argv.slice(i));
    if (runner !== null) return runner;
  }
  return null;
}

/**
 * Why a tdd fork may not run this command as is, or null. Only an unbounded
 * known test runner is refused; each top-level command needs its own bound.
 */
export function unboundedTestRun(
  command: string,
  cwd: string,
  read: (command: string, cwd: string) => ShellInvocation[] = guardInvocations,
  lookup: GitAliasLookup = gitAliasOf,
): string | null {
  const aliases = memoLookup(lookup);
  let invocations: ShellInvocation[];
  try {
    invocations = read(command, cwd);
  } catch {
    return null; // refuseCommand already refuses a command it cannot read
  }
  try {
    for (const top of invocations) {
      for (const { inv, bound } of expandInvocation(top, false, false, read, cwd, aliases)) {
        const runner = runnerOfInvocation(inv.argv);
        if (runner !== null && !bound && !boundedInvocation(inv)) return runner;
        if (runner === null && !bound && !boundedInvocation(inv) && unreadableRunnerWord(inv.argv)) return `${inv.argv[0]} ${inv.argv[1]}`;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/** The remedy's wrapped command: a single command as is, anything compound as one `bash -c` body. */
export function boundedRemedyCommand(command: string): string {
  const trimmed = command.trim();
  if (topLevelCommands(trimmed).length <= 1) return trimmed;
  return `bash -c '${trimmed.replace(/'/g, "'\\''")}'`;
}

const BOUNDED_RUN = join(PLUGIN_ROOT, "adapters", "_shared", "bin", "bounded-run");

const GIT_REMEDY =
  "read an old version with `git show <rev>:<path>`, or check it out into a temporary worktree at `<git-dir>/dpt-scratch/<role>-<id>` (<id> the AC id for the implementer or the FR id for the other roles) " +
  "with `bun run \"${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/defect_check.ts\" scratch add <role>-<id> [<rev>]`, and remove it with `… scratch clear <role>-<id>` before the fork returns; " +
  "never stash, reset, checkout, switch, restore, clean, pull, rebase, merge, cherry-pick, revert, am or bisect in a fork, and never run `git worktree` yourself: the helper does.";

if (import.meta.main) {
  const payload = parseHookPayload(await Bun.stdin.text());
  if (payload === null) endHook(0);
  // The fields are typed but the stdin JSON is untrusted: keep the runtime checks.
  const { agent_id: agentId, agent_type: agentType } = payload;
  if (typeof agentId !== "string" || agentId === "" || typeof agentType !== "string") endHook(0);
  if (!agentType.startsWith(AGENT_PREFIX)) endHook(0);
  const stem = agentType.slice(AGENT_PREFIX.length);
  if (!dptAgentNames().has(stem)) endHook(0);

  const skill = `${AGENT_PREFIX}${stem}`;
  const input = payload.tool_input ?? {};
  if (input.run_in_background === true) {
    emitNFR10(
      "Refusing",
      "a DPT fork may not start a background Bash call: it outlives the fork and runs against the shared working tree.",
      "run the command in the foreground; to test an old version, use `git show <rev>:<path>` or a temporary worktree at `<git-dir>/dpt-scratch/<role>-<id>`.",
      skill,
      HOOK_NAME,
    );
    process.exit(2);
  }
  const command = typeof input.command === "string" ? input.command : "";
  const cwd = typeof payload.cwd === "string" ? payload.cwd : process.cwd();
  const why = refuseCommand(command, cwd);
  if (why !== null) {
    if (why.includes(BACKGROUND_REASON)) {
      // AC-STE-953.21: a background job has its own remedy; the git remedy says nothing about it.
      emitNFR10(
        "Refusing",
        `${why}: it outlives the fork and runs against the shared working tree.`,
        `run the command in the foreground, or under the shipped wrapper, which ends every process the command leaves in its group: "${BOUNDED_RUN}" 600 bash -c '…' (nohup, setsid and coproc leave the group, so no bound reaps them).`,
        skill,
        HOOK_NAME,
      );
      process.exit(2);
    }
    emitNFR10("Refusing", `${why}; a DPT fork shares the working tree with the session and other forks.`, GIT_REMEDY, skill, HOOK_NAME);
    process.exit(2);
  }
  if (stem.startsWith("tdd-")) {
    const runner = unboundedTestRun(command, cwd);
    if (runner !== null) {
      emitNFR10(
        "Refusing",
        isUnexpanded(runner)
          ? `the runner word \`${runner}\` is unreadable (unexpanded shell word), so a process-group bound cannot be verified; to run a script file, write \`${runner.split(" ")[0]} run "${runner.split(" ").slice(1).join(" ")}"\`.`
          : `\`${runner}\` runs without a process-group bound; a hung test host would outlive the fork as an orphan.`,
        `run it under the shipped wrapper, with the Bash call's own timeout set above the bound: "${BOUNDED_RUN}" 600 ${boundedRemedyCommand(command)} ` +
          "(or `timeout -k 5 <s>`, `gtimeout -k 5 <s>`, or the perl form in docs/tdd-fork-test-runs.md).",
        skill,
        HOOK_NAME,
      );
      process.exit(2);
    }
  }
  endHook(0);
}
