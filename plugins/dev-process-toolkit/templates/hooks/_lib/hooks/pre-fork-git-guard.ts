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

import { lstatSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { emitNFR10, parseHookPayload } from "../session.ts";
import { argv0Is, MAX_NESTING, shellInvocations, type ShellInvocation } from "../../../../adapters/_shared/src/shell_invocations.ts";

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

/**
 * Global options that take a separate value word. `--exec-path` is not one:
 * bare it prints the path, and its value only ever comes as `--exec-path=<p>`.
 */
const VALUE_OPTIONS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env", "--attr-source"]);

/** Subcommands that rewrite the working tree or index (pull, rebase and merge may also autostash it). */
const MUTATING = new Set(["stash", "reset", "checkout", "switch", "restore", "clean", "pull", "rebase", "merge"]);

/**
 * The git subcommand after git's global options, and its remaining words.
 * Out of scope, by design: a git alias (`git -c alias.x='reset --hard' x`) and
 * an unexpanded program word (`$GIT reset`) are not followed. The guard stops a
 * fork's ordinary tree-rewriting call; it is not a sandbox against a fork that
 * sets out to evade it.
 */
function gitSubcommand(argv: readonly string[]): { sub: string | undefined; rest: string[] } {
  let i = 1;
  while (i < argv.length) {
    const w = argv[i]!;
    if (VALUE_OPTIONS.has(w)) {
      i += 2;
      continue;
    }
    if (w.startsWith("-")) {
      i += 1;
      continue;
    }
    break;
  }
  return { sub: argv[i], rest: argv.slice(i + 1) };
}

/**
 * Review r5 of dpt#207 (STE-940): a fork may change a worktree only inside its own scratch place.
 * `git worktree add|remove|move` pass only when every path they name resolves under
 * `<git-dir>/dpt-scratch` of the checkout the fork runs in (review r5b: not another worktree's or repository's); `prune` touches every worktree's
 * stale registrations and is refused outright (the `defect_check.ts scratch` verbs prune the repository's stale entries for the fork).
 * A path the reader cannot pin down — a `$` word, a `~`, an unread directory, `--git-dir` or
 * `--work-tree` — is refused, never guessed.
 */
const WORKTREE_MUTATING = new Set(["add", "remove", "move", "prune"]);
const WORKTREE_VALUE_OPTIONS = new Set(["-b", "-B", "--reason"]);
// Review r7: git accepts any unambiguous abbreviation of a long option (`--orp`, `--gues`, `--tra`),
// so a word is refused when its name, before any `=`, is a prefix of one of these.
const BRANCH_OPTIONS = ["--orphan", "--track", "--guess-remote"];
const abbreviates = (word: string, full: string): boolean => {
  const name = word.split("=", 1)[0]!;
  return name.length > 2 && full.startsWith(name);
};

function globalOptions(argv: readonly string[]): { dirs: string[]; unreadable: boolean } {
  const dirs: string[] = [];
  let unreadable = false;
  for (let i = 1; i < argv.length; i++) {
    const w = argv[i]!;
    if (w === "-C") dirs.push(argv[++i] ?? "");
    else if (w.startsWith("--git-dir") || w.startsWith("--work-tree")) unreadable = true;
    else if (VALUE_OPTIONS.has(w)) i++;
    else if (!w.startsWith("-")) break;
  }
  return { dirs, unreadable };
}

function realOrSelf(p: string): string {
  // The deepest existing ancestor is resolved through symlinks; the rest is kept as written.
  let head = p;
  const tail: string[] = [];
  while (true) {
    try {
      return join(realpathSync(head), ...tail.reverse());
    } catch {
      const parent = dirname(head);
      if (parent === head) return p;
      tail.push(basename(head));
      head = parent;
    }
  }
}

function scratchBaseOf(dir: string): string | null {
  const r = Bun.spawnSync(["git", "-C", dir, "rev-parse", "--absolute-git-dir"], { stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) return null;
  const gitDir = realOrSelf(r.stdout.toString().trim());
  const base = join(gitDir, "dpt-scratch");
  try {
    if (lstatSync(base).isSymbolicLink()) return null;
  } catch {
    // absent: the helper creates it; a path under it is still checked by prefix
  }
  return base;
}

function worktreeRefusal(inv: ShellInvocation, rest: string[], forkCwd: string): string | null {
  const verb = rest[0];
  if (verb === undefined || !WORKTREE_MUTATING.has(verb)) return null;
  const refuse = (why: string) =>
    `\`git worktree ${verb}\` ${why}; a fork changes a worktree only under \`<git-dir>/dpt-scratch\`, through \`defect_check.ts scratch add|clear\``;
  if (verb === "prune") return refuse("prunes the repository's worktree registrations, which only the helper does for a fork");
  const { dirs, unreadable } = globalOptions(inv.argv);
  if (unreadable || inv.dir === null) return refuse("runs where the guard cannot read the repository");
  let cwd = inv.dir;
  for (const d of dirs) cwd = resolve(cwd, d);
  // Review r5b: the only dpt-scratch a fork may touch is the one of the checkout it runs in. A `cd`
  // or `-C` into another checkout, another worktree's git dir or another repository is refused.
  const base = scratchBaseOf(forkCwd);
  if (base === null) return refuse("runs in a repository whose git dir could not be read, or whose dpt-scratch is a symlink");
  if (scratchBaseOf(cwd) !== base) return refuse(`runs in \`${cwd}\`, not in the checkout the fork runs in`);
  const paths: string[] = [];
  let detached = false;
  let endOfOptions = false;
  for (let i = 1; i < rest.length; i++) {
    const w = rest[i]!;
    if (!endOfOptions && w === "--") {
      endOfOptions = true;
      continue;
    }
    if (!endOfOptions && w.startsWith("-")) {
      // Review r6: `add` must not make or move a branch. `-b`, `-B`, `--orphan`, `--track` and
      // `--guess-remote` do, in any spelling (`-Bmain`, `-fB`, `--orphan=x`).
      if (verb === "add" && (BRANCH_OPTIONS.some((o) => abbreviates(w, o)) || (!w.startsWith("--") && /[bB]/.test(w)))) {
        return refuse(`passes \`${w}\`, which makes or moves a branch; a fork adds with \`--detach\``);
      }
      if (abbreviates(w, "--detach") || (!w.startsWith("--") && w.includes("d"))) detached = true;
      if (WORKTREE_VALUE_OPTIONS.has(w)) i++;
      continue;
    }
    paths.push(w);
  }
  // Without a commit-ish or `--detach`, git names a new branch after the path's last component.
  // Review r7: every fork `add` is detached. Without `--detach`, git makes a branch named after the
  // path, makes a tracking branch from a remote name (DWIM), or checks a branch out a second time.
  if (verb === "add" && !detached) return refuse("is not detached, so git may make, track or check out a branch; a fork adds with `--detach`");
  // `add <path> [<commit-ish>]`: only the first word is a path; `remove` and `move` name paths only.
  const named = verb === "add" ? paths.slice(0, 1) : paths;
  if (named.length === 0) return refuse("names no path");
  for (const p of named) {
    if (p.includes("$") || p.includes("`") || p.startsWith("~")) return refuse(`names \`${p}\`, which the guard cannot resolve`);
    // Review r6: git reads a non-absolute `remove`/`move` argument as a suffix of any registered
    // worktree before it reads it as a path, so only an absolute path names what the guard checks.
    if (verb !== "add" && !isAbsolute(p)) return refuse(`names \`${p}\`, which git may match against another registered worktree; give the absolute path`);
    const real = realOrSelf(isAbsolute(p) ? resolve(p) : resolve(cwd, p));
    if (!real.startsWith(`${base}/`)) return refuse(`names \`${p}\`, outside \`${base}\``);
  }
  return null;
}

/** Why one invocation is refused, or null. */
function refusal(inv: ShellInvocation, forkCwd: string): string | null {
  if (inv.nestingExceeded) return `a nested shell deeper than ${MAX_NESTING} levels could not be read`;
  const argv0 = inv.argv[0];
  if (!argv0Is(argv0, "git")) return null;
  const { sub, rest } = gitSubcommand(inv.argv);
  if (sub === undefined) return null;
  if (sub === "worktree") return worktreeRefusal(inv, rest, forkCwd);
  if (!MUTATING.has(sub)) return null;
  if (sub === "stash" && (rest[0] === "list" || rest[0] === "show")) return null;
  return `\`git ${sub}\` rewrites the shared working tree`;
}

/**
 * The refusal reason for a command, or null when it may run. A command the
 * reader cannot read is refused, like a nested shell past its depth bound:
 * the guard fails closed on the command, and open only on the payload.
 */
export function refuseCommand(
  command: string,
  cwd: string,
  read: (command: string, cwd: string) => ShellInvocation[] = shellInvocations,
): string | null {
  let invocations: ShellInvocation[];
  try {
    invocations = read(command, cwd);
  } catch {
    return "the command could not be read";
  }
  for (const inv of invocations) {
    const why = refusal(inv, cwd);
    if (why !== null) return why;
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

/** `timeout` / `gtimeout` with a `-k` / `--kill-after` before its duration, at the start of one command. */
const TIMEOUT_K = /^(?:\S*\/)?g?timeout\s+(?:-[^\s]+\s+)*?(?:-k\S*|--kill-after\S*)\s/;
/** The shipped wrapper, by any path, with a whole-number bound. */
const BOUNDED_RUN_FORM = /^(?:"[^"]*\/bounded-run"|'[^']*\/bounded-run'|\S*\/bounded-run|bounded-run)\s+\d+\s/;

/** True when one top-level command runs everything in it under a process-group bound. */
function boundedCommand(segment: string): boolean {
  const body = segment.replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/, "");
  if (BOUNDED_RUN_FORM.test(body) || TIMEOUT_K.test(body)) return true;
  // The STE-917 perl form: a process group, an alarm and a KILL after the grace, read from the
  // `-e` program itself with its comments taken out, never from the command's other words.
  if (!/^perl\s/.test(body)) return false;
  let argv: readonly string[];
  try {
    argv = shellInvocations(body, process.cwd())[0]?.argv ?? [];
  } catch {
    return false;
  }
  const e = argv.findIndex((w, i) => i > 0 && /^-[A-Za-z]*[eE]$/.test(w));
  const program = e > 0 ? (argv[e + 1] ?? "").replace(/#[^\n]*/g, "") : "";
  return /\bsetpgrp\b/.test(program) && /\balarm\b/.test(program) && /"KILL"|'KILL'/.test(program);
}

/** Programs that run their arguments as a command without the reader reading through them. */
const ARGUMENT_RUNNERS: ReadonlySet<string> = new Set(["perl", "gtimeout", "timeout", "bounded-run"]);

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
  read: (command: string, cwd: string) => ShellInvocation[] = shellInvocations,
): string | null {
  for (const segment of topLevelCommands(command)) {
    let invocations: ShellInvocation[];
    try {
      invocations = read(segment, cwd);
    } catch {
      continue; // refuseCommand already refuses a command it cannot read
    }
    if (boundedCommand(segment)) continue;
    for (const inv of invocations) {
      const runner = runnerOfInvocation(inv.argv);
      if (runner !== null) return runner;
    }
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
  "never stash, reset, checkout, switch, restore, clean, pull, rebase or merge in a fork, and never add, remove, move or prune a worktree outside `<git-dir>/dpt-scratch`.";

if (import.meta.main) {
  const payload = parseHookPayload(await Bun.stdin.text());
  if (payload === null) process.exit(0);
  // The fields are typed but the stdin JSON is untrusted: keep the runtime checks.
  const { agent_id: agentId, agent_type: agentType } = payload;
  if (typeof agentId !== "string" || agentId === "" || typeof agentType !== "string") process.exit(0);
  if (!agentType.startsWith(AGENT_PREFIX)) process.exit(0);
  const stem = agentType.slice(AGENT_PREFIX.length);
  if (!dptAgentNames().has(stem)) process.exit(0);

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
    emitNFR10("Refusing", `${why}; a DPT fork shares the working tree with the session and other forks.`, GIT_REMEDY, skill, HOOK_NAME);
    process.exit(2);
  }
  if (stem.startsWith("tdd-")) {
    const runner = unboundedTestRun(command, cwd);
    if (runner !== null) {
      emitNFR10(
        "Refusing",
        `\`${runner}\` runs without a process-group bound; a hung test host would outlive the fork as an orphan.`,
        `run it under the shipped wrapper, with the Bash call's own timeout set above the bound: "${BOUNDED_RUN}" 600 ${boundedRemedyCommand(command)} ` +
          "(or `timeout -k 5 <s>`, `gtimeout -k 5 <s>`, or the perl form in docs/tdd-fork-test-runs.md).",
        skill,
        HOOK_NAME,
      );
      process.exit(2);
    }
  }
  process.exit(0);
}
