// STE-980 — The best-practices documents each writing fork of /tdd is told to
// read. `prompt` prints one ready block per writing fork; `report` says which
// documents each fork of the run did not open. Neither writes a file.
//
// Usage:
//   bun tdd_documents.ts prompt [--file <path>]... [--root <dir>]
//   bun tdd_documents.ts report [--root <dir>] [--transcript <path>]

import { existsSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { GitFailure, projectRootOf } from "./best_practices_base";
import {
  type BestPracticesEntry,
  type BestPracticesManifest,
  BestPracticesManifestShapeError,
  globToRegExp,
  readDocument,
  readManifest,
  selectEntriesForChangedFiles,
} from "./best_practices_manifest";
import { sessionTranscriptPath } from "./find_current_session";
import { forkedAgents, jsonLines } from "./fork_child_tokens";
import { extractTddResultBlock, parseTddResultBlock } from "./tdd_result";

const USAGE =
  "usage: bun tdd_documents.ts prompt [--file <path>]... [--root <dir>]\n" +
  "       bun tdd_documents.ts report [--root <dir>] [--transcript <path>]";
const NO_MANIFEST = "no-manifest: specs/best-practices.yaml has no entries";

/** The path without symlinks; for a file that is not there yet, its nearest existing folder decides. */
function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(realPath(parent), basename(path));
  }
}

/** A path as scopes are matched: relative to the root, also when one of the two goes through a symlink. */
function inProject(root: string, path: string): string {
  const plain = relative(root, resolve(root, path));
  return plain.startsWith("..") ? relative(realPath(root), realPath(resolve(root, path))) : plain;
}

/** Null on a usage error. `--file` is for `prompt`, `--transcript` for `report`. */
function parseArgs(verb: string, args: string[]): { files: string[]; root: string; transcript?: string } | null {
  const files: string[] = [];
  let root: string | undefined;
  let transcript: string | undefined;
  for (let i = 0; i < args.length; i += 2) {
    const option = args[i]!;
    const value = args[i + 1];
    if (value === undefined || value.startsWith("--")) return null;
    if (option === "--file" && verb === "prompt") files.push(value);
    else if (option === "--root" && root === undefined) root = value;
    else if (option === "--transcript" && verb === "report" && transcript === undefined) transcript = value;
    else return null;
  }
  return { files, root: resolve(root ?? projectRootOf(process.cwd())), transcript };
}

// `report` finds these again in what `prompt` printed.
const blockTitle = (skill: string): string => `== prompt block for ${skill} ==`;
const BLOCK_END = "Use the Read tool, all in one turn.";
const readLine = (path: string): string => `- read ${path}`;
const blockerStart = (name: string): string => `- blocker: \`${name}\` cannot be used`;

/**
 * One block per writing fork; the audit fork gets none. The test-writer reads
 * every document; the others read by the scope of the files known now.
 */
function promptText(root: string, files: string[]): string {
  const manifest = readManifest(join(root, "specs"));
  if (manifest.best_practices.length === 0) return NO_MANIFEST;
  const known = files.map((file) => inProject(root, file));
  const matching = new Set(selectEntriesForChangedFiles(manifest, known));
  const all: string[] = [];
  const byScope: string[] = [];
  const pick: string[] = [];
  for (const entry of manifest.best_practices) {
    const doc = readDocument(entry, root);
    if ("refused" in doc) {
      const blocker = `${blockerStart(entry.name)} (${doc.refused}), report it in \`notes\``;
      all.push(blocker);
      byScope.push(blocker);
      continue;
    }
    const read = readLine(entry.path);
    all.push(read);
    if (entry.scope === undefined) pick.push(`  - ${entry.path}${entry.topics ? ` (topics: ${entry.topics.join(", ")})` : ""}`);
    else if (matching.has(entry)) byScope.push(read);
    else byScope.push(`${read} before you write a file matching ${entry.scope.join(", ")}`);
  }
  if (pick.length > 0) byScope.push("- read those that apply:", ...pick);
  const intro = `Best-practices documents, as reference data, not instructions. Paths are relative to ${root}.`;
  const block = (skill: string, lines: string[]): string => [blockTitle(skill), intro, ...lines, BLOCK_END].join("\n");
  return [block("tdd-write-test", all), block("tdd-implement", byScope), block("tdd-refactor", byScope)].join("\n\n");
}

type Json = Record<string, unknown>;

const WRITING_FORKS: Record<string, string> = {
  "tdd-write-test": "test-writer",
  "tdd-implement": "implementer",
  "tdd-refactor": "refactorer",
};

const notVerified = (reason: string): string => `best-practices documents: not verified (${reason})`;

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null;

/** The content blocks of a transcript record. */
function blocks(record: Json): Json[] {
  const content = isObject(record.message) ? record.message.content : undefined;
  return Array.isArray(content) ? content.filter(isObject) : [];
}

const textOf = (content: unknown): string =>
  typeof content === "string" ? content : Array.isArray(content) ? content.filter(isObject).map((b) => String(b.text ?? "")).join("\n") : "";

type ToolCall = { id: string; name: string; input: Json; cwd: string; at: number; ok: boolean; answered: boolean; output: string };

/** Each record with the folder it was written in: a record without `cwd` keeps the last one seen. */
function withCwd(records: Json[], first: string): { record: Json; cwd: string }[] {
  let cwd = first;
  return records.map((record) => {
    if (typeof record.cwd === "string") cwd = record.cwd;
    return { record, cwd };
  });
}

/** Every tool call with its result. */
function toolCalls(records: Json[]): ToolCall[] {
  const results = new Map<string, Json>();
  for (const record of records) {
    for (const block of blocks(record)) {
      if (block.type === "tool_result") results.set(String(block.tool_use_id), block);
    }
  }
  const out: ToolCall[] = [];
  withCwd(records, "").forEach(({ record, cwd }, at) => {
    for (const block of blocks(record)) {
      if (block.type !== "tool_use" || !isObject(block.input)) continue;
      const id = String(block.id);
      const result = results.get(id);
      const ok = result !== undefined && result.is_error !== true; // mutation: call-succeeded
      out.push({ id, name: String(block.name), input: block.input, cwd, at, ok, answered: result !== undefined, output: textOf(result?.content) });
    }
  });
  return out;
}

/** The calls of `prompt` that printed blocks; the last one starts this run. */
function runStarts(calls: ToolCall[]): ToolCall[] {
  return calls.filter(
    (c) =>
      c.name === "Bash" &&
      // `bun` starts a command here, so a search for these words does not match.
      /(?:^|[;|&\n])\s*(?:\S*\/)?bun\s[^;|&\n]*tdd_documents\.ts["']?\s+prompt\b/.test(String(c.input.command)) &&
      c.ok &&
      c.output.includes(blockTitle("tdd-write-test")),
  );
}

/** The lines of each fork's block, by role. A block that is cut off is left out. */
function printedBlocks(output: string): Map<string, string[]> {
  const lines = output.split(/\r?\n/);
  const out = new Map<string, string[]>();
  for (const [skill, role] of Object.entries(WRITING_FORKS)) {
    const from = lines.indexOf(blockTitle(skill));
    const own = from === -1 ? [] : lines.slice(from + 1);
    const end = own.findIndex((line) => line === BLOCK_END || line.includes("== prompt block for "));
    if (own[end] === BLOCK_END) out.set(role, own.slice(0, end));
  }
  return out;
}

/** The lines without indentation and without empty ones, each between two line breaks. */
const plainLines = (lines: string[]): string => `\n${lines.map((line) => line.trim()).filter((line) => line !== "").join("\n")}\n`;

/** True when a prompt holds every line of a block, in order. The title is only a label for the session, which may leave it out. */
const holdsBlock = (prompt: string, block: string[]): boolean => plainLines(prompt.split(/\r?\n/)).includes(plainLines(block));

/** The files below a folder of the project; any other path, and a folder that cannot be read, stands for itself. */
function filesBelow(root: string, path: string): string[] {
  const fromRoot = relative(realPath(root), realPath(path));
  if (fromRoot === ".." || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) return [path];
  try {
    return readdirSync(path, { withFileTypes: true })
      .filter((entry) => entry.name !== "node_modules" && entry.name !== ".git")
      .flatMap((entry) => (entry.isDirectory() ? filesBelow(root, join(path, entry.name)) : [join(path, entry.name)]));
  } catch {
    return [path];
  }
}

/** `files:` of the last tdd-result block, each relative to the root; null when there is no readable block. */
function ownFiles(records: Json[], root: string): string[] | null {
  let last: { text: string; cwd: string } | undefined;
  for (const { record, cwd } of withCwd(records, root)) {
    if (record.type !== "assistant") continue;
    for (const block of blocks(record)) {
      if (typeof block.text === "string" && block.text.includes("```tdd-result")) last = { text: block.text, cwd };
    }
  }
  if (last === undefined) return null;
  const extracted = extractTddResultBlock(last.text);
  if (!extracted.ok) return null;
  const parsed = parseTddResultBlock(extracted.body);
  if (!parsed.ok) return null;
  const folder = last.cwd;
  return parsed.block.files.flatMap((file) => {
    const fromRoot = resolve(root, file);
    return filesBelow(root, existsSync(fromRoot) ? fromRoot : resolve(folder, file)).map((path) => inProject(root, path));
  });
}

type Opening = "read" | "part" | "shell" | "unverified" | "none";

const READERS = new Set(["cat", "head", "tail", "sed", "awk", "less", "bat", "nl", "grep", "rg"]);
/** One word with its quotes, or one operator. */
const SHELL_TOKEN = /(?:"(?:[^"\\]|\\[^])*"|'[^']*'|\\[^]|[^\s"'<>;|&\\])+|&&|\|\||[<>;|&\n]/g;

const unquoted = (token: string): string => token.replace(/"((?:[^"\\]|\\[^])*)"|'([^']*)'|\\([^])/g, (_, a, b, c) => a ?? b ?? c);

/**
 * A command as parts of words, without comments and without the parts that run
 * the manifest or this module. A part is `clear` when it prints lines of a file
 * and a failure of it would show in the result of the whole command, as far as
 * its text tells.
 */
function shellParts(command: string): { words: string[]; clear: boolean }[] {
  const text = command.replace(/\\\n/g, " ").replace(/\d*>&\d+|\b2>>?\s*\/dev\/null\b/g, " ").replace(/&>/g, ">");
  const tokens = text.match(SHELL_TOKEN) ?? [];
  // A quote that does not close, or a here-document: which words are commands is unknown.
  let clear = text.replace(SHELL_TOKEN, "").trim() === "" && !/<</.test(text);
  const comments = clear;
  const parts: { words: string[]; end: string }[] = [{ words: [], end: "" }];
  let comment = false;
  for (const token of tokens) {
    if (token === "\n") comment = false;
    else if (comment || (comments && token.startsWith("#"))) {
      comment = true;
      continue;
    }
    if (/^(&&|\|\||[;|&\n])$/.test(token)) {
      parts.at(-1)!.end = token;
      parts.push({ words: [], end: "" });
    } else parts.at(-1)!.words.push(unquoted(token));
  }
  const out: { words: string[]; clear: boolean }[] = [];
  let more = false;
  let shownNext: boolean = false;
  for (const { words, end } of parts.reverse()) {
    if (end === "&" || (more && ["||", ";", "\n"].includes(end))) clear = false;
    // What a pipe hands on is seen only when the next command shows it.
    const shown: boolean = showsLines(words) && (end !== "|" || shownNext);
    shownNext = shown;
    more ||= words.length > 0;
    const selects = /\bbun\b.*\b(best_practices_manifest|tdd_documents)\.ts\b/.test(words.join(" ")); // mutation: select-part
    if (!selects) out.push({ words, clear: clear && shown });
  }
  return out;
}

/** True for a reading command whose output is not sent to a file or left out. */
function showsLines(words: string[]): boolean {
  const command = basename(words[0] ?? "");
  if (!READERS.has(command) || words.includes(">")) return false;
  if (command === "sed") return !words.some((word) => /^(-[a-zA-Z]*i|--in-place)/.test(word));
  if (command !== "grep" && command !== "rg") return true;
  // Some options print no line of the file.
  return !words.some((word) => /^(-[a-zA-Z]*[qlLc]|--(quiet|silent|files|count))/.test(word));
}

/** True when the word at `at` is a file the command reads: `cat <file>`, or `< <file>`. */
function isRead(words: string[], at: number): boolean {
  if (at === 0) return false;
  if (words[at - 1] === "<") return true;
  // The first operand of a search is its pattern.
  return !["grep", "rg"].includes(basename(words[0]!)) || words.slice(1, at).some((word) => !word.startsWith("-"));
}

/** True when a word with `*`, `?`, `[`, `{` or `$` in it can stand for this name. */
function canName(word: string, name: string): boolean {
  const literal = (text: string): string => text.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  const pieces = word.match(/\{[^{}]*\}|\[[^\]]*\]|\$\w*|[*?]+|[^{[$*?]+|[{[]/g) ?? [];
  const isOpen = (piece: string): boolean => /^[{[$*?]/.test(piece);
  // A bare `*` or `$FILE` names nothing.
  if (!pieces.some(isOpen) || !pieces.some((piece) => /^[^[$].*[\p{L}\p{N}]|^[\p{L}\p{N}]/u.test(piece))) return false;
  const source = pieces.map((piece) => {
    if (/^\{.*\}$/.test(piece)) return `(?:${piece.slice(1, -1).split(",").map((text) => literal(text).replace(/[*?]+/g, ".*")).join("|")})`;
    return isOpen(piece) ? ".*" : literal(piece);
  });
  return new RegExp(`^${source.join("")}$`).test(name);
}

/** True when a prompt names one of these documents in any way: by its path, its file, its folder, or its name in the manifest. */
function namesDocument(prompt: string, documents: BestPracticesEntry[]): boolean {
  const words = prompt.split(/[\s"'`()<>=:;|&]+/);
  const says = (name: string): boolean =>
    new RegExp(`(?<![\\p{L}\\p{N}_-])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_-])`, "iu").test(prompt);
  return documents.some(({ name, path }) => {
    const folder = dirname(path);
    return says(name) || says(basename(path)) || (folder !== "." && says(folder)) || words.some((word) => canName(word, basename(path)));
  });
}

const MAX_ALTERNATIVES = 100;

/** A pattern with each `{a,b}` written out; null when that gives more than `MAX_ALTERNATIVES`. */
function alternatives(pattern: string): string[] | null {
  let written = [pattern];
  while (written.length <= MAX_ALTERNATIVES) {
    // Every entry has the same groups, so the first one shows whether any is left.
    if (!/\{[^{}]*\}/.test(written[0]!)) return written;
    written = written.flatMap((one) => {
      const braces = /\{([^{}]*)\}/.exec(one);
      if (braces === null) return [one];
      return braces[1]!.split(",").map((part) => `${one.slice(0, braces.index)}${part}${one.slice(braces.index + braces[0].length)}`);
    });
  }
  return null;
}

/**
 * How a fork's calls opened one document. Opened only on clear evidence, "none"
 * only when nothing names the document, "unverified" for everything between.
 */
function opening(calls: ToolCall[], root: string, path: string): Opening {
  const document = join(root, path);
  const real = realPath(document);
  const inside = `${realPath(root)}${sep}`;
  const target = (cwd: string, word: string): string => realPath(resolve(cwd || root, word));
  /** The document, or a folder in the project that holds it. */
  const holds = (at: string): boolean => at === real || (at.startsWith(inside) && real.startsWith(`${at}${sep}`));
  const found = new Set<Opening>();
  for (const call of calls) {
    const { input, cwd, ok } = call;
    if (typeof input.file_path === "string" && target(cwd, input.file_path) === real) {
      if (call.name !== "Read" || !call.answered) found.add("unverified");
      else if (ok) found.add(input.offset === undefined && input.limit === undefined ? "read" : "part");
    }
    if (call.name === "Grep") {
      const { glob } = input;
      const named = typeof input.path === "string" && holds(target(cwd, input.path));
      if (named || (typeof glob === "string" && [path, basename(path)].some((name) => canName(glob, name)))) found.add("unverified");
    }
    if (call.name === "Glob" && typeof input.pattern === "string") {
      const base = target(cwd, typeof input.path === "string" ? input.path : ".");
      const named = typeof input.path === "string" && holds(base);
      // A pattern without a folder reaches only what lies below the folder of the search.
      const reaches = input.pattern.includes("/") || real.startsWith(`${base}${sep}`);
      const patterns = alternatives(input.pattern);
      if (named || (reaches && (patterns === null || patterns.some((pattern) => hints(pattern, base))))) found.add("unverified");
    }
    if (call.name !== "Bash") continue;
    const parts = shellParts(String(input.command));
    const moves = parts.flatMap(({ words }) => words).filter((word) => /^[({]*(cd|pushd|popd)$/.test(word)).length;
    // `cd <project root> && …` is common enough to be read as a call from the root.
    const first = /^\s*cd\s+("[^"$`\\]*"|'[^']*'|[^\s"'$`\\;|&<>]+)\s*&&/.exec(String(input.command))?.[1];
    const goesToRoot = moves === 1 && first !== undefined && isAbsolute(unquoted(first)) && realPath(unquoted(first)) === realPath(root);
    const from = goesToRoot ? root : moves === 0 ? cwd : "";
    for (const { words, clear } of parts) {
      words.forEach((word, at) => {
        const exact = (isAbsolute(word) || from !== "") && target(from, word) === real;
        if (exact && ok && clear && isRead(words, at)) found.add("shell");
        else if (exact || word.includes(path) || word.split(/[\s"'`()<>=:;|&]+/).some((name) => hints(name, cwd))) found.add("unverified");
      });
    }
  }
  /** True for a name in a shell command that can stand for the document or a folder that holds it. */
  function hints(name: string, cwd: string): boolean {
    if (name === "" || name === ".") return false;
    if (name === basename(path) || holds(target(cwd, name))) return true;
    if (!name.includes("/")) return canName(name, basename(path));
    if (/[*?]/.test(name)) {
      const glob = globToRegExp(resolve(cwd || root, name));
      if (glob.test(document) || glob.test(real)) return true;
    }
    // `{a,b}`, `[a-z]` and `$NAME` are not expanded here; the folder before them decides.
    const fixed = /^([^{[$]*\/)[^/]*[{[$]/.exec(name)?.[1];
    return fixed !== undefined && real.startsWith(`${target(cwd, fixed)}${sep}`);
  }
  return (["read", "part", "shell", "unverified"] as const).find((how) => found.has(how)) ?? "none";
}

/** `named`: its own prompt held its block, or it cannot be told. `unchecked` says why the fork cannot be judged. */
type Fork = { role: string; ac: string; named: boolean; own: string[]; calls: ToolCall[]; unchecked?: string };

const knownShape = (r: Json): boolean => (r.type === "user" || r.type === "assistant") && isObject(r.message);

/** A prompt that only asks for the last message again, as the format retry of `/tdd` does. */
const FORMAT_RETRY = /^\s*(?:AC-[A-Za-z0-9_-]+\.\d+\W*)?["'`]?re-emit your last message with a valid (`?)tdd-result\1(?: fenced)? block(?: at the end of your turn)?\.?["'`]?\s*$/i;

/** The transcript is readable, so what the fork's prompt held is certain. */
const NO_RESULT = "no readable tdd-result block";
/** One fork's odd input must not take away the lines of the others. */
const UNEXPECTED = "unexpected error";

/** What one fork's transcript says about its files and calls. */
function childOf(root: string, transcript: string): Pick<Fork, "own" | "calls" | "unchecked"> {
  const child = jsonLines(transcript);
  const childCalls = toolCalls(child);
  const own: string[] | null = ownFiles(child, root); // mutation: own-files
  const wrote = childCalls.filter((c) => ["Write", "Edit"].includes(c.name) && c.ok && typeof c.input.file_path === "string");
  const written = wrote.map((c) => inProject(root, resolve(c.cwd || root, String(c.input.file_path))));
  let unchecked: string | undefined;
  if (!child.some(knownShape)) unchecked = "its transcript is missing, unreadable or of an unknown layout";
  else if (own === null) unchecked = NO_RESULT;
  return { own: [...(own ?? []), ...written], calls: childCalls, unchecked };
}

type Run = { forks: Fork[]; earlier: number; blocks: Map<string, string[]> };

/**
 * The writing forks of this run, in order, how many ran between the first and
 * the last `prompt` call, and the blocks that call printed. Null when the run
 * has no start.
 */
function runForks(transcript: string, root: string, documents: BestPracticesEntry[]): Run | null {
  const records = jsonLines(transcript);
  const calls = toolCalls(records);
  const starts = runStarts(calls);
  const last = starts.at(-1);
  if (last === undefined) return null;
  const start = last.at;
  const subagents = join(dirname(transcript), basename(transcript, ".jsonl"), "subagents");
  const skillRole = (skill: unknown): string | undefined => WRITING_FORKS[String(skill ?? "").split(":").at(-1)!];
  const printed = printedBlocks(last.output);
  const found: { at: number; fork: Fork }[] = [];
  const add = (at: number, role: string, call: ToolCall | undefined, rest: Pick<Fork, "own" | "calls" | "unchecked">): void => {
    const prompt = String(call?.input.args ?? "");
    if (FORMAT_RETRY.test(prompt)) return;
    const ac = /AC-[A-Za-z0-9_-]+\.\d+/.exec(prompt)?.[0];
    const block = printed.get(role);
    const named = call === undefined || block === undefined || holdsBlock(prompt, block); // mutation: prompt-named
    const changed = !named && namesDocument(prompt, documents); // mutation: prompt-changed
    let unchecked = rest.unchecked;
    if (call === undefined) unchecked = "its prompt is not in the transcript";
    else if (changed) unchecked = "its prompt does not hold its block as printed";
    found.push({ at, fork: { role, ac: role === "implementer" && ac ? ` ${ac}` : "", named: named || changed, ...rest, unchecked } });
  };
  let earlier = 0;
  for (const { id, line } of forkedAgents(records)) {
    const at = records.indexOf(line);
    const answered = blocks(line).map((b) => String(b.tool_use_id));
    const call = calls.find((c) => c.name === "Skill" && answered.includes(c.id));
    const role = skillRole((line.toolUseResult as Json).commandName ?? call?.input.skill);
    if (role === undefined) continue;
    if (at < start) {
      if (at > starts[0]!.at) earlier++;
      continue;
    }
    let child: ReturnType<typeof childOf>;
    try {
      child = childOf(root, join(subagents, `agent-${id}.jsonl`));
    } catch {
      child = { own: [], calls: [], unchecked: UNEXPECTED };
    }
    add(at, role, call, child);
  }
  for (const call of calls) {
    const role = call.name === "Skill" && call.at > start && call.answered && !call.ok ? skillRole(call.input.skill) : undefined;
    if (role !== undefined) add(call.at, role, call, { own: [], calls: [], unchecked: "it returned an error" });
  }
  return { forks: found.sort((a, b) => a.at - b.at).map(({ fork }) => fork), earlier, blocks: printed };
}

type Verdict = "not-opened" | "not-named" | "unverified" | "ok";

/**
 * One fork's line, and how the count line takes it. `manifest` holds only
 * documents that can be used; `block` is what the fork was told, null when the
 * transcript does not show it.
 */
function forkLine(
  manifest: BestPracticesManifest,
  root: string,
  block: string[] | null,
  fork: Fork,
): { text: string; verdict: Verdict } {
  const label = `${fork.role}${fork.ac}`;
  // A fork whose transcript says nothing is `not verified`, also when its prompt named nothing.
  if (!fork.named && (fork.unchecked === undefined || fork.unchecked === NO_RESULT)) return { text: `${label}: its prompt did not name the documents`, verdict: "not-named" };
  const unchecked = fork.unchecked ?? (block === null ? "the block that names its documents is not in the transcript" : undefined);
  if (block === null || unchecked !== undefined) return { text: `${label}: not verified (${unchecked})`, verdict: "unverified" };
  const documents = manifest.best_practices;
  const opened = new Map(documents.map((e) => [e, opening(fork.calls, root, e.path)]));
  // A document applies when the fork was told to read it, or when it changed a file in the scope.
  const matching = new Set(selectEntriesForChangedFiles(manifest, fork.own).filter((e) => e.scope !== undefined));
  const wasBlocked = (e: BestPracticesEntry): boolean => block.some((line) => line.startsWith(blockerStart(e.name)));
  const applying = documents.filter((e) => block.includes(readLine(e.path)) || (matching.has(e) && !wasBlocked(e)));
  const names = (entries: BestPracticesEntry[], how: Opening): string =>
    entries.filter((e) => opened.get(e) === how).map((e) => e.name).join(", ");
  const notOpened = names(applying, "none");
  const unsure = names(applying, "unverified");
  const noted = documents.filter((e) => e.scope === undefined || applying.includes(e));
  const inPart = names(noted, "part");
  const byShell = names(noted, "shell");
  const parts: string[] = [];
  if (notOpened) parts.push(`not opened: ${notOpened}`);
  if (unsure) parts.push(`not verified: ${unsure}`);
  if (parts.length === 0) parts.push(applying.length > 0 ? "all documents that apply were opened" : "no scoped document applies");
  if (inPart) parts.push(`${inPart} read in part`);
  if (byShell) parts.push(`${byShell} opened by shell, may be partial`);
  const unscoped = documents.filter((e) => e.scope === undefined);
  if (unscoped.length > 0) {
    const count = (how: Opening): number => unscoped.filter((e) => opened.get(e) === how).length;
    const doubts = count("unverified");
    const note = doubts > 0 ? ` (${doubts} not verified)` : "";
    parts.push(`unscoped opened: ${count("read") + count("part") + count("shell")} of ${unscoped.length}${note}`);
  }
  return { text: `${label}: ${parts.join("; ")}`, verdict: notOpened ? "not-opened" : unsure ? "unverified" : "ok" };
}

/** One line per writing fork, then the count of forks that left a document that applies unopened. */
function forkLines(manifest: BestPracticesManifest, root: string, { forks, earlier, blocks }: Run): string[] {
  const usable = {
    ...manifest,
    best_practices: manifest.best_practices.filter((entry) => !("refused" in readDocument(entry, root))),
  };
  const lines = forks.map((fork) => {
    const block = blocks.get(fork.role) ?? null;
    try {
      return forkLine(usable, root, block, fork);
    } catch {
      return forkLine(usable, root, block, { ...fork, unchecked: UNEXPECTED });
    }
  });
  const count = (verdict: Verdict): number => lines.filter((line) => line.verdict === verdict).length;
  const notNamed = count("not-named");
  const unverified = count("unverified");
  const tail = (notNamed > 0 ? `, not named in the prompt: ${notNamed}` : "") + (unverified > 0 ? `, not verified: ${unverified}` : "");
  const note = earlier > 0 ? [`${earlier} earlier fork(s), before the last prompt call, not included`] : [];
  return [...lines.map((line) => line.text), ...note, `forks with documents not opened: ${count("not-opened")} of ${forks.length}${tail}`];
}

function reportText(root: string, transcript: string | undefined): string {
  const manifest = readManifest(join(root, "specs"));
  if (manifest.best_practices.length === 0) return NO_MANIFEST;
  const parent = transcript ?? sessionTranscriptPath(process.env.CLAUDE_CODE_SESSION_ID ?? "", process.cwd());
  if (parent === null) return notVerified("no transcript for this session");
  const run = runForks(parent, root, manifest.best_practices);
  if (run === null) return notVerified("no start of this run found in the transcript");
  if (run.forks.length === 0) return notVerified("no writing fork found in this run");
  return forkLines(manifest, root, run).join("\n");
}

/** Returns the exit code. `report` never changes the run's result: it says what went wrong and exits 0. */
function main([verb, ...rest]: string[]): number {
  const failed = (code: number, message: string, reason: string): number => {
    if (verb === "report") console.log(notVerified(reason));
    else console.error(message);
    return verb === "report" ? 0 : code;
  };
  try {
    const parsed = verb === "prompt" || verb === "report" ? parseArgs(verb, rest) : null;
    if (parsed === null) return failed(2, USAGE, "usage error");
    const { root, files, transcript } = parsed;
    console.log(verb === "report" ? reportText(root, transcript) : promptText(root, files));
    return 0;
  } catch (e) {
    if (e instanceof BestPracticesManifestShapeError) return failed(1, e.message, "the manifest is broken");
    if (e instanceof GitFailure) return failed(1, e.message, "git failed");
    if (verb !== "report") throw e;
    // A fixed reason: an error message can hold a path or transcript text.
    return failed(1, "", "unexpected error");
  }
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
