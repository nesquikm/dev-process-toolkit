// STE-916 (dpt#157) — PreToolUse(Bash) guard: a DPT fork never mutates the
// shared working tree through git, and never starts a background run.
//
// Exits 0 unless the payload comes from a fork (`agent_id` set) whose
// `agent_type` is `dev-process-toolkit:<stem>`, `<stem>` one of the file stems
// under this plugin's `agents/`. A bare stem is not a DPT fork: since STE-923
// every DPT fork carries the prefix, and an operator's own agent may share a
// stem (`code-reviewer`). The main session and the operator's own subagents
// are never touched. Fail-open on empty or unparseable stdin.

import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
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

/** Subcommands that rewrite the working tree or index. */
const MUTATING = new Set(["stash", "reset", "checkout", "switch", "restore", "clean"]);

/** A `-c <key>[=<value>]` setting that turns on an autostash (`rebase.autoStash`, `merge.autoStash`). */
function autostashConfig(setting: string): boolean {
  const eq = setting.indexOf("=");
  const key = (eq < 0 ? setting : setting.slice(0, eq)).toLowerCase();
  if (!key.endsWith(".autostash")) return false;
  if (eq < 0) return true;
  return ["true", "yes", "on", "1"].includes(setting.slice(eq + 1).toLowerCase());
}

/**
 * The git subcommand after git's global options, its remaining words, and
 * whether a `-c` global option turns on an autostash.
 * Out of scope, by design: a git alias (`git -c alias.x='reset --hard' x`) and
 * an unexpanded program word (`$GIT reset`) are not followed. The guard stops a
 * fork's ordinary tree-rewriting call; it is not a sandbox against a fork that
 * sets out to evade it.
 */
function gitSubcommand(argv: readonly string[]): { sub: string | undefined; rest: string[]; autostash: boolean } {
  let i = 1;
  let autostash = false;
  while (i < argv.length) {
    const w = argv[i]!;
    if (w === "-c" && argv[i + 1] !== undefined && autostashConfig(argv[i + 1]!)) autostash = true;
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
  return { sub: argv[i], rest: argv.slice(i + 1), autostash };
}

/** Why one invocation is refused, or null. */
function refusal(inv: ShellInvocation): string | null {
  if (inv.nestingExceeded) return `a nested shell deeper than ${MAX_NESTING} levels could not be read`;
  const argv0 = inv.argv[0];
  if (!argv0Is(argv0, "git")) return null;
  const { sub, rest, autostash } = gitSubcommand(inv.argv);
  if (sub === undefined) return null;
  // `pull`, `rebase` and `merge` stash the tree first under an autostash: the dpt#157 failure under another name.
  if (autostash || rest.includes("--autostash")) return `\`git ${sub}\` with an autostash stashes the shared working tree`;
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
    const why = refusal(inv);
    if (why !== null) return why;
  }
  return null;
}

const GIT_REMEDY =
  "read an old version with `git show <rev>:<path>`, or check it out into a temporary worktree outside the checkout " +
  "(`git worktree add <dir outside the checkout> <rev>`); never stash, reset, checkout, switch, restore or clean in a fork, " +
  "and never pull, rebase or merge with an autostash.";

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
      "run the command in the foreground; to test an old version, use `git show <rev>:<path>` or a temporary worktree outside the checkout.",
      skill,
      HOOK_NAME,
    );
    process.exit(2);
  }
  const command = typeof input.command === "string" ? input.command : "";
  const why = refuseCommand(command, typeof payload.cwd === "string" ? payload.cwd : process.cwd());
  if (why !== null) {
    emitNFR10("Refusing", `${why}; a DPT fork shares the working tree with the session and other forks.`, GIT_REMEDY, skill, HOOK_NAME);
    process.exit(2);
  }
  process.exit(0);
}
