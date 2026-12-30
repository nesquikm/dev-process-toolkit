// STE-989 — which tickets a `git commit` command names in its `Refs:` footer,
// read from the command itself. Silent about anything it cannot read, and it
// starts no program.

import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { resolveGitSubcommand } from "./commit_target_repo";
import { argv0Is, isUnexpanded, resolvePath, shellInvocations } from "./shell_invocations";

/** A tracker id such as `ABC-12`. A milestone id (`M36`, `M_fa0afa`) has no hyphen and a number. */
const TRACKER_ID = /(?<![A-Za-z0-9_-])[A-Z][A-Z0-9]*-[1-9]\d*(?![A-Za-z0-9_])/g;

/** Longer message files are not read. */
const MAX_MESSAGE_BYTES = 1024 * 1024;

/** Options that take the message, or a part of it, from somewhere else. */
const OTHER_SOURCES = /^(?:-[aqsvenS]*[Cc]|--(?:reuse-message|reedit-message|fixup|squash|trailer)(?:=|$))/;

/** Names of standards that have the shape of a tracker id (`UTF-8`, `SHA-256`). */
const STANDARD = /^(?:AES|ISO|MD|RFC|RSA|SHA|UTF)-/;

/** Every tracker id in `text`, each once, in order. */
export function trackerIdsIn(text: string): string[] {
  return [...new Set(text.match(TRACKER_ID) ?? [])].filter((id) => !STANDARD.test(id));
}

/** The words of `-m` and the file of `-F`, or null when the message comes from elsewhere. */
function messageOptions(args: readonly string[]): { words: string[]; files: string[] } | null {
  const words: string[] = [];
  const files: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--") break;
    if (OTHER_SOURCES.test(a)) return null;
    // A value stands in the same word (`-mtext`, `--message=text`) or in the next one.
    const long = /^--(message|file)(?:=([\s\S]*))?$/.exec(a);
    const short = /^-[aqsven]*([mF])([\s\S]*)$/.exec(a);
    if (long === null && short === null) continue;
    const inWord = long !== null ? long[2] : short![2] === "" ? undefined : short![2];
    const value = inWord ?? args[++i];
    if (value === undefined) return null;
    (long?.[1] === "message" || short?.[1] === "m" ? words : files).push(value);
  }
  return { words, files };
}

/**
 * The message of the one `git commit` the command runs, or null when it cannot
 * be read: several commits, an alias, a `$` or a backtick in the text (the shell
 * reader does not say whether it stood in single quotes), no `-m` or `-F`,
 * or a file that this command may write itself.
 */
export function commitMessageOf(command: string, cwd: string): string | null {
  const calls = shellInvocations(command, cwd);
  if (calls.some((c) => c.nestingExceeded)) return null;
  const git = calls.map((c) =>
    argv0Is(c.argv[0], "git") ? resolveGitSubcommand(c.argv, c.dir, () => undefined, c.unexpanded) : null,
  );
  const at = git.flatMap((g, i) => (g?.kind === "git" && g.sub === "commit" ? [i] : []));
  if (at.length !== 1) return null;
  const commit = git[at[0]!]!;
  if (commit.kind !== "git") return null;
  const options = messageOptions(commit.rest);
  if (options === null) return null;
  const { words, files } = options;
  if (words.some((w) => /[$`]/.test(w))) return null;
  if (files.length === 0) return words.length > 0 ? words.join("\n\n") : null;
  const file = files[0]!;
  if (files.length > 1 || words.length > 0 || file === "-" || isUnexpanded(file)) return null;

  // The file is read before the command runs, so nothing in the command may
  // write it: only `cd`, `git add` and the commit run, and its name stands there once.
  const others = calls.every((c, i) => {
    const g = git[i];
    return c.argv[0] === "cd" || (g?.kind === "git" && (g.sub === "add" || g.sub === "commit"));
  });
  if (!others || command.split(basename(file)).length !== 2) return null;
  let dir = calls[at[0]!]!.dir;
  for (let i = 0; i < commit.globals.length; i++) {
    if (commit.globals[i] !== "-C") continue;
    const step = commit.globals[++i];
    dir = step === undefined || isUnexpanded(step) ? null : resolvePath(dir, step);
  }
  const path = resolvePath(dir, file);
  if (path === null) return null;
  try {
    const stat = statSync(path);
    return stat.isFile() && stat.size <= MAX_MESSAGE_BYTES ? readFileSync(path, "utf-8") : null;
  } catch {
    return null;
  }
}

/** Whether `id` stands in the text; `ABC-1` does not stand in `ABC-12`. */
function mentions(text: string, id: string): boolean {
  return new RegExp(`(?<![A-Za-z0-9])${id}(?![0-9])`, "i").test(text);
}

/**
 * The tracker ids in the `Refs:` lines of the commit's message. Empty when there
 * is none to read, and when one of the `known` ids stands anywhere in the message.
 */
export function commitRefs(command: string, cwd: string, known: readonly string[] = []): string[] {
  let message: string | null = null;
  try {
    message = commitMessageOf(command, cwd);
  } catch {
    // Not readable: no ids.
  }
  if (message === null || known.some((id) => mentions(message, id))) return [];
  const lines = message.split(/\r?\n/).filter((l) => /^refs:/i.test(l));
  return trackerIdsIn(lines.join("\n"));
}
