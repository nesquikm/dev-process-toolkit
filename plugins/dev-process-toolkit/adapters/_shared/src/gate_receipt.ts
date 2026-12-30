// STE-614 AC-STE-614.3 + AC-STE-614.4 — the gate-receipt front door.
//
// ONE place mints a gate receipt. A gate skill does not compose an envelope,
// does not know where receipts live and does not print its own announcement:
// it runs
//
//   bun run "${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/gate_receipt.ts" <skill> <path>
//
// and the announcement this module prints is the whole of what it says.
//
// NO STORE OF ITS OWN. The envelope, the directory and the announcement line
// all come from the M_947c79 receipt store (`tracker_receipts.ts`, which
// composes its directory through `dpt_paths.ts` alone). This module adds no
// second composer, writer, reader or ignore rule — it supplies the two facts
// the store cannot know, the SUBJECT (which gate ran) and the EVIDENCE (the
// commit the gate ran against), and hands them over.
//
// FAIL-CLOSED ON BOTH CHANNELS. Every refusal below exits 1, prints the house
// NFR-10 envelope on STDERR, prints NOTHING on stdout, and leaves nothing on
// disk. The two halves are one guard, not two: a front door that announced a
// receipt and then failed to write it would leave its caller quoting a path
// that does not exist, which is worse than the missing receipt it was told
// about. So stdout carries a whole announcement or nothing at all.

import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

import { receiptsDir, receiptsRoot } from "./dpt_paths";
import { nfr10Message } from "./dpt_version";
import { trustedRootSpellings } from "./front_door_identity";
import { argv0Is, bunInvocation, NON_PLAIN_CONSTRUCTS, nonPlainConstruct, OWN_PLUGIN_ROOT /* the plugin this front door ships in — the reuse key's `plugin` names its version, not CLAUDE_PLUGIN_ROOT's */, pluginRootVarAt, readInvocations, realpathOr, shellInvocations, simpleCommandWords, trimShellBlanks } from "./shell_invocations";
import { checkoutRootOnDisk } from "./commit_target_repo";
import { runLocalGit } from "./local_git_limit";
import { isToolkitManaged } from "./toolkit_managed";
import { dptGitignorePath, writeDptGitignore } from "./setup/dpt_gitignore";
import { announceReceipt, oneLine, parseReceiptAnnouncement, readSessionReceipts, receiptDigest, writeReceipt } from "./tracker_receipts";

/**
 * The gates that mint a receipt, by bare skill name.
 *
 * A CLOSED list, and that is the point: an unknown name is refused rather than
 * recorded, so a typo in a skill's own order cannot mint evidence under a
 * subject no reader grades.
 */
export const GATE_SKILL_NAMES = ["gate-check", "tdd", "spec-review"] as const;

export type GateSkillName = (typeof GATE_SKILL_NAMES)[number];

/** The plugin namespace every gate subject is spelled under. */
export const GATE_SKILL_NAMESPACE = "dev-process-toolkit";

/** The receipt `kind` a gate run is filed under. */
export const GATE_RECEIPT_KIND = "gate";

/** The receipt `decision` a gate run records: it RAN. Not that it passed. */
export const GATE_RECEIPT_DECISION = "ran";

export function isGateSkillName(name: string): name is GateSkillName {
  return (GATE_SKILL_NAMES as readonly string[]).includes(name);
}

/** `dev-process-toolkit:<name>` — the full skill name, never the bare one. */
export function gateSubject(name: GateSkillName): string {
  return `${GATE_SKILL_NAMESPACE}:${name}`;
}

/** This module's own file, as the filesystem sees it: the front door itself. */
const OWN_FRONT_DOOR = realpathOr(resolve(import.meta.dir, "gate_receipt.ts"));

/** STE-971 — the front doors a reader trusts: its own and those of the registry's installs of this plugin. */
const TRUSTED_FRONT_DOORS: ReadonlySet<string> = new Set(
  [...trustedRootSpellings(OWN_PLUGIN_ROOT)].map((r) => resolve(r, "adapters", "_shared", "src", "gate_receipt.ts")),
);
/**
 * STE-971 — the stamp every receipt carries: this door's manifest version (null when it has none) and the
 * sha256 of its own file's bytes. A consistency check for an edited or reinstalled door, not protection against forgery.
 */
export function doorStamp(): { door: { version: string | null; sha256: string } } {
  let version: string | null = null;
  try {
    const v = JSON.parse(readFileSync(join(OWN_PLUGIN_ROOT, ".claude-plugin", "plugin.json"), "utf-8"))?.version;
    if (typeof v === "string") version = v;
  } catch {
    version = null;
  }
  return { door: { version, sha256: receiptDigest(readFileSync(resolve(import.meta.dir, "gate_receipt.ts"))) } };
}
/** The path as written with `./` and doubled `/` dropped; `..` kept for the lexical check. */
function joinLexical(base: string | null, target: string): string {
  const full = target.startsWith("/") || base === null ? target : `${base}/${target}`;
  return `/${full.split("/").filter((seg) => seg !== "" && seg !== ".").join("/")}`;
}
const TRUSTED_ROOT_SPELLINGS: readonly string[] = [...trustedRootSpellings(OWN_PLUGIN_ROOT)];
const insideTrustedRoot = (p: string): boolean => TRUSTED_ROOT_SPELLINGS.some((r) => p === r || p.startsWith(`${r}/`));
/**
 * A door is trusted by its spelling, read as text: a symlink outside the named spellings is not followed,
 * and a `..` counts only where the path it leaves stays inside a trusted root.
 */
const isFrontDoor = (module: string): boolean => {
  const stack: string[] = [];
  for (const seg of module.split("/")) {
    if (seg === "") continue;
    if (seg === "..") {
      if (stack.length === 0) return false;
      stack.pop();
      if (!insideTrustedRoot(`/${stack.join("/")}`)) return false;
    } else stack.push(seg);
  }
  return TRUSTED_FRONT_DOORS.has(`/${stack.join("/")}`);
};

/** `bunInvocation` without the realpath: the module as the command spells it. */
export function spelledBunInvocation(command: string): { module: string; args: string[] } | null {
  const run = bunInvocation(command);
  if (run === null) return null;
  const trimmed = trimShellBlanks(command.replace(/(?:\r\n|\r|\n)$/, ""));
  const words = trimmed === null ? null : simpleCommandWords(trimmed);
  if (words === null) return null;
  const target = words[words[1] === "run" ? 2 : 1];
  return target === undefined ? null : { module: joinLexical(null, target), args: run.args };
}

/**
 * Whether a Bash command RAN this front door — the question every `dpt-receipt:`
 * line's provenance turns on, since the line is evidence only when the call that
 * printed it is the call that wrote the receipt.
 *
 * Read, not pattern-matched, and read by the SAME grammar the sibling
 * tracker-write gate reads its own deciding modules with (`bunInvocation`, on
 * the shared `simpleCommandWords`): ONE plain `bun [run] <absolute path>
 * <gate skill>` whose path realpaths to THIS file. So `echo bun run <front
 * door> …`, a trailing `# …` comment naming it, a `cd … &&` chain that could
 * print anything, and a same-named `gate_receipt.ts` somewhere this plugin does
 * not own all run nothing here, and announce nothing. One `cd` form is admitted
 * (STE-791, `cdBunInvocation`): exactly `cd <absolute dir> && bun [run] <path>
 * <gate skill> …`, the receipt call last, with no `$` or backtick and no
 * whitespace but space and tab anywhere.
 *
 * Scope, not reading, is what separates this from `invokedDecidingModule`: the
 * gate receipt is deliberately NOT one of the tracker gate's
 * `RECEIPT_ANNOUNCING_MODULES` (AC-STE-614.4), so it asks the same question
 * about a different module.
 */
export function announcesGateReceipt(command: string): boolean {
  return gateReceiptSubcommand(command) !== null;
}

/**
 * STE-893 — the first non-plain construct of a command that is NOT read as a
 * receipt run (`announcesGateReceipt` is false) but that a quote-aware read of
 * its words finds running this front door with a gate skill word: `bun [run]
 * <this file> <gate skill>`. Null for every other command. A valid leading
 * `cd <absolute dir> &&` is read past. A `cd` into the plugin-root variable
 * (STE-909) is not read past: the call is named as the `$` variable, and a
 * relative door behind it is read against the plugin root. Explanation
 * only: a near miss never counts as an announcement. With `subject` (the
 * refusing gate's full skill name), only a call naming THAT gate is a near
 * miss: another gate's call is that gate's business, as with
 * `namesGateOutcomeFor`.
 *
 * It reads through the same `shellInvocations` reader as the verdict, and a
 * command that reader throws on fails open here (null, no near miss), unlike
 * the verdict rule (`outcomeSkillWords`), which fails closed. The near miss
 * only explains a refusal that already happened; it decides nothing, so a
 * guess in either direction would only put a wrong reason in front of the
 * operator.
 */
export function gateReceiptNearMiss(command: string, subject?: string): string | null {
  if (announcesGateReceipt(command)) return null;
  // STE-951 — the `cd` that decides where a relative door is, is the LAST one
  // before the door's segment, wherever it sits in an `&&` chain; the text from
  // that `cd` on is what the `cd` readers below see.
  const tail = command.slice(lastCdSegmentStart(command));
  const cd = cdPrefix(tail);
  const rest = cd !== null ? tail.slice(cd.end) : command;
  let rootCd: string | null | undefined; // STE-909, read once a candidate call is found
  let invocations: ReturnType<typeof shellInvocations>;
  try {
    invocations = shellInvocations(command, process.cwd());
  } catch {
    return null; // explanation only: a command the reader cannot read is no near miss
  }
  for (const { argv } of invocations) {
    // `bun` in command position, spelled literally: an expansion-built program word is not bun.
    if (argv[0] !== "bun") continue;
    const at = argv[1] === "run" ? 2 : 1;
    const word = argv[at];
    const sub = argv[at + 1];
    if (word === undefined || sub === undefined || !isGateSkillName(sub)) continue;
    if (subject !== undefined && gateSubject(sub) !== subject) continue;
    let module = expandPluginRoot(word);
    // AC-STE-926.4: `bun $X <gate> …` names the door only through a variable: named as one.
    if (/[$`]/.test(module)) return "variable";
    if (rootCd === undefined) rootCd = cd === null ? pluginRootCdPrefix(tail) : null;
    // A relative door behind a `cd` is read against the directory the shell
    // would enter, when it exists, even out of normal form (AC-STE-903.13); a
    // missing directory leaves the door unidentified, so no near miss. A
    // plugin-root variable `cd` (STE-909) is read the same way, expanded.
    const cdDir = cd !== null ? cd.dir : rootCd;
    if (!module.startsWith("/") && cdDir !== null) {
      const physical = existingDirRealpath(cdDir);
      if (physical !== null) module = joinLexical(cdDir, module);
    }
    // STE-937: a relative door behind a `cd` into some other variable cannot be resolved, but it is named for the variable.
    if (!module.startsWith("/") && cdDir === null && /^\s*cd\s+(?!')\S*\$/.test(tail.slice(0, Math.max(0, tail.indexOf("&&"))))
      && module.split("/").pop() === "gate_receipt.ts") return "variable";
    if (!module.startsWith("/")) continue;
    if (!isFrontDoor(module)) {
      // STE-971: a path that is no trusted spelling but resolves to a trusted door, when the hook reads it, is named for its link.
      const spelling = untrustedSpelling(module);
      if (spelling === null) continue;
      return SYMLINK_REASONS[spelling.kind]; // the reason text itself, named as it is
    }
    // STE-951 review: the first construct BY POSITION is named. A segment before the last `cd` that keeps a
    // plain door call behind it from counting (a substitution, `|`, `;`, `||`, `&`, a subshell) comes before
    // anything about that `cd`; a harmless segment (`true`, `git fetch`) is read past. Two things are named
    // ahead of it, above: a `$` variable in the door word, and a relative door behind a `cd` into a variable.
    const before = blockingConstructBefore(command, command.length - tail.length);
    if (before !== null) return before;
    // STE-909: `cd ${CLAUDE_PLUGIN_ROOT} && …` is named for its variable, not its `&&`.
    if (rootCd !== null) return "variable";
    if (cd !== null) {
      const problem = cdDirProblem(cd.dir);
      if (problem !== null) return problem;
      // STE-937: a `$PWD` target behind a literal `cd` is the accepted form; read past it.
      const construct = nonPlainConstruct(withoutPwdTarget(rest));
      if (construct !== null && construct !== "modulePath") return construct; // a relative door is accepted behind a `cd`
      // Only what the bare grammar tolerates is left here (nonPlainConstruct(rest) is null), and
      // the cd form refuses it: a line break, then the plugin-root variable.
      if (/[\r\n]/.test(command)) return "newline";
      return construct ?? (withoutPwdTarget(rest).includes("$") ? "variable" : "other");
    }
    // STE-951: in the bare form too, a whole `$PWD` target is accepted, so what blocks the call is named.
    return nonPlainConstruct(withoutPwdTarget(rest)) ?? "other";
  }
  return null;
}

/** How a combination's reason starts: the note prints such a reason as it stands. */
const COMBINATION = "the combination of ";
/** Ends a printed reason when the output of the receipt call itself goes through a pipe. */
const PIPED = "+piped";

/** One shell word, quoted whole, in part or not at all. */
const WORD = `(?:"[^"]*"|'[^']*'|\\\\.|[^\\s"'\\\\;&|<>()])+`;
const RECEIPT_CALL = new RegExp(`(bun\\s+(?:run\\s+)?(${WORD})\\s+(${WORD}))(?:([ \\t]+)(${WORD}))?`, "y");

/**
 * The first receipt call in a command, cut into its parts: what stands before
 * `bun`, the call up to its target, the gate word, the target (null with none),
 * and the rest. `afterGate` is all that follows the gate word. Text only, so the quotes of a word make no difference.
 */
function receiptCallParts(
  command: string,
): { prefix: string; head: string; gate: string; target: string | null; end: string; afterGate: string } | null {
  for (const at of command.matchAll(/(?<![^\s;&|(])bun\s/g)) {
    RECEIPT_CALL.lastIndex = at.index;
    const call = RECEIPT_CALL.exec(command);
    if (call === null || !call[2]!.replace(/["']/g, "").includes("gate_receipt")) continue;
    return {
      prefix: command.slice(0, at.index),
      head: `${call[1]}${call[4] ?? ""}`,
      gate: call[3]!,
      target: call[5] ?? null,
      end: command.slice(at.index + call[0].length),
      afterGate: command.slice(at.index + call[1]!.length),
    };
  }
  return null;
}

/**
 * STE-990 — the reason a refusal prints. A receipt call has three parts: what
 * comes before it, its target, and what comes after it. When one of them alone
 * is refused, that part is the reason; when each alone is accepted, their
 * combination is; else the reason is what `gateReceiptNearMiss` names. Text
 * only: every question goes to the reader that decides, `announcesGateReceipt`.
 */
function printedNearMiss(command: string, subject: string): string | null {
  const reason = gateReceiptNearMiss(command, subject);
  if (reason === null) return null;
  const call = receiptCallParts(command);
  if (call === null) return reason;
  const { prefix, head, gate, target, end } = call;
  const piped = /^[^;&|\r\n]*(?:2>&1\s*)?\|(?!\|)/.test(call.afterGate) ? PIPED : "";
  if (target === null) return reason + piped;
  const own = `bun run "${OWN_FRONT_DOOR}" ${gate} `;
  const before = `${prefix}${head}`;
  const refused = [`${before}/`, `${own}${target}`, `${own}/${end}`].filter((c) => !announcesGateReceipt(c));
  if (refused.length > 0) return (gateReceiptNearMiss(refused[0]!, subject) ?? reason) + piped;
  const parts = {
    before: prefix.trim() !== "" ? "the command before the call" : null,
    target: target.includes("$") ? "a `$` variable as the target" : null,
    end: /[\r\n]/.test(end) ? "a line break after the call" : end.includes("|") ? "a pipe after the call" : end !== "" ? "a redirection after the call" : null,
  };
  // A part without which the call is still refused has no share in it.
  if (!announcesGateReceipt(`${before}/${end}`)) parts.target = null;
  else if (!announcesGateReceipt(`${own}${target}${end}`)) parts.before = null;
  else if (!announcesGateReceipt(`${before}${target}`)) parts.end = null;
  const named = Object.values(parts).filter((part) => part !== null);
  if (named.length < 2) return reason + piped;
  return `${COMBINATION}${named.slice(0, -1).join(", ")} and ${named[named.length - 1]}${piped}`;
}

/** STE-937 / STE-951 — the text with each whole `$PWD` / `${PWD}` word, quoted or not, read past as a literal word. */
function withoutPwdTarget(text: string): string {
  return text.replace(/(^|\s)(?:"\$(?:\{PWD\}|PWD)"|\$(?:\{PWD\}|PWD))(?=$|[\s;&|)])/g, "$1x");
}

/**
 * STE-951 — where the last `cd` segment before the door's segment starts: the
 * offset of the last top-level `&&`-joined segment that begins with `cd`, among
 * the segments before the first one that begins with `bun`. 0 when there is
 * none, so a command with no such `cd` is read exactly as before. The
 * segments come from `andSegmentStarts`; explanation only, so a guess here can
 * only change which reason is named, never a verdict.
 */
function lastCdSegmentStart(command: string): number {
  const starts = andSegmentStarts(command);
  let found = 0;
  for (let k = 0; k < starts.length; k++) {
    const segment = command.slice(starts[k]);
    if (/^\s*bun(\s|$)/.test(segment)) break;
    if (/^\s*cd\s/.test(segment)) found = starts[k]!;
  }
  return found;
}

/**
 * STE-951 review — the construct of the FIRST top-level `&&` segment before `end` (the last `cd`) that keeps a
 * plain door call behind it from counting: each segment is asked whether `<segment> && bun run "<door>" gate-check /`
 * would be read as a run. Null when none blocks. A segment that blocks for no construct of its own is named as the
 * `&&` chain itself. Explanation only, like every near-miss reason.
 */
function blockingConstructBefore(command: string, end: number): string | null {
  const starts = andSegmentStarts(command).filter((at) => at < end);
  for (const [k, at] of starts.entries()) {
    const segment = command.slice(at, k + 1 < starts.length ? starts[k + 1]! - 2 : end - 2);
    if (announcesGateReceipt(`${segment} && bun run "${OWN_FRONT_DOOR}" gate-check /`)) continue;
    const c = nonPlainConstruct(withoutPwdTarget(segment));
    return c === null || c === "leadingWord" || c === "modulePath" ? "andAnd" : c;
  }
  return null;
}

/** STE-951 — the offsets at which the top-level `&&` segments of a command start, quote-aware for `'`, `"` and `\`. */
function andSegmentStarts(command: string): number[] {
  const starts = [0];
  let single = false;
  let double = false;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (c === "\\" && !single) i++;
    else if (c === "'" && !double) single = !single;
    else if (c === '"' && !single) double = !double;
    else if (!single && !double && c === "&" && command[i + 1] === "&") {
      starts.push(i + 2);
      i++;
    }
  }
  return starts;
}

/**
 * STE-903 — the `cd <dir> &&` prefix of a command, read by both
 * `cdBunInvocation` (the receipt reader) and `gateReceiptNearMiss` (the
 * explanation): the text before the first `&&`, trimmed by `trimShellBlanks`
 * and split by `simpleCommandWords`, giving exactly `["cd", dir]`. `end` is
 * the offset just past that `&&`. Null otherwise, including for any `$` in
 * the head. The explanation also reads a `cd` into the plugin-root variable,
 * through `pluginRootCdPrefix` beside it (STE-909).
 */
function cdPrefix(command: string): { dir: string; end: number } | null {
  const joint = command.indexOf("&&");
  if (joint < 0) return null;
  const head = command.slice(0, joint);
  if (/[$`]/.test(head)) return null;
  const trimmed = trimShellBlanks(head);
  const words = trimmed === null ? null : simpleCommandWords(trimmed);
  if (words === null || words.length !== 2 || words[0] !== "cd") return null;
  return { dir: words[1]!, end: joint + 2 };
}

/**
 * STE-909 — the `cd` directory of a `cd <dir> &&` prefix whose dir uses the
 * plugin-root variable (`cd ${CLAUDE_PLUGIN_ROOT} && …`), with the variable
 * expanded to this plugin's root. `cdPrefix` refuses such a head for its `$`.
 * The head is split twice, once under this plugin's root and once under a
 * probe root; the dir came from the variable only when the two differ. Null
 * otherwise, and for a backtick in the head. Read by `gateReceiptNearMiss`
 * only; the receipt reader never admits this form.
 */
function pluginRootCdPrefix(command: string): string | null {
  const joint = command.indexOf("&&");
  if (joint < 0) return null;
  const head = command.slice(0, joint);
  if (head.includes("`")) return null;
  const trimmed = trimShellBlanks(head);
  if (trimmed === null) return null;
  const own = simpleCommandWords(trimmed);
  const probe = simpleCommandWords(trimmed, "/nonexistent-plugin-root-probe");
  const isCd = (w: string[] | null): w is string[] => w !== null && w.length === 2 && w[0] === "cd";
  if (!isCd(own) || !isCd(probe)) return null;
  return own[1] !== probe[1] ? own[1]! : null;
}

/** STE-971 — the near-miss reason of a front-door path that is refused for its symlink. */
export const SYMLINK_REASONS = Object.freeze({
  symlinkDoor: "a front-door path that reaches the door through a symlink outside the plugin install",
  climbDoor: "a front-door path with a `..` that leaves a trusted plugin root before it reaches the door",
  caseDoor: "a front-door path that differs from the trusted spelling only in letter case",
} as const);

/** The same texts as a set that takes any string, for asking whether a construct name is one of them. */
const SYMLINK_REASON_TEXTS: ReadonlySet<string> = new Set(Object.values(SYMLINK_REASONS));

/**
 * STE-971 — a door named in a spelling that is not trusted though it is the installed door: the kind of spelling
 * and the real door path, or null when the module is a trusted spelling or reaches no trusted door.
 */
function untrustedSpelling(module: string): { kind: "symlinkDoor" | "climbDoor" | "caseDoor"; real: string } | null {
  if (isFrontDoor(module)) return null;
  const native = (p: string): string | null => {
    try {
      return realpathSync.native(p);
    } catch {
      return null;
    }
  };
  const mine = native(module);
  if (mine === null) return null;
  const trusted = [...TRUSTED_FRONT_DOORS].find((d) => native(d) === mine);
  if (trusted === undefined) return null;
  const real = native(trusted) ?? trusted;
  if (module.split("/").includes("..")) return { kind: "climbDoor", real };
  const lower = module.toLowerCase();
  if ([...TRUSTED_FRONT_DOORS].some((d) => d.toLowerCase() === lower)) return { kind: "caseDoor", real };
  return { kind: "symlinkDoor", real };
}

/** STE-903 — the reasons a `cd` prefix is refused, beside `NON_PLAIN_CONSTRUCTS` and kept apart from it. */
export const CD_PREFIX_REASONS = Object.freeze({
  cdDirNotNormal: "a `cd` directory that is not an absolute path in normal form",
  cdDirMissing: "a `cd` directory that did not exist, or was not a directory, when the hook read it",
} as const);

/**
 * STE-903 — what is wrong with a `cd` directory, or null when the receipt
 * reader admits it: not an absolute path in normal form (the shell collapses
 * `..` lexically before it enters the directory, while realpath follows
 * symlinks first, so a `..`, `.`, `//` or trailing slash could make the two
 * disagree), or not an existing directory.
 */
function cdDirProblem(dir: string): keyof typeof CD_PREFIX_REASONS | null {
  if (!dir.startsWith("/") || resolve(dir) !== dir) return "cdDirNotNormal";
  try {
    return statSync(dir).isDirectory() ? null : "cdDirMissing";
  } catch {
    return "cdDirMissing";
  }
}

/** The real path of `dir` when it is an existing directory, or null. */
function existingDirRealpath(dir: string): string | null {
  try {
    return statSync(dir).isDirectory() ? realpathSync(dir) : null;
  } catch {
    return null;
  }
}

/** A word with the plugin-root variable expanded to this plugin's own root, as `simpleCommandWords` does. */
function expandPluginRoot(word: string): string {
  let out = "";
  for (let j = 0; j < word.length; j++) {
    const v = word[j] === "$" ? pluginRootVarAt(word, j) : null;
    if (v !== null) {
      out += OWN_PLUGIN_ROOT;
      j += v.length - 1;
    } else out += word[j];
  }
  return out;
}

/** STE-893 — the unvouched reasons the non-plain sentence rides on. */
const UNVOUCHED_REASONS: ReadonlySet<string> = new Set([
  "nothing-announced",
  "not-vouched",
  "outside-window",
  "between-windows",
  "no-window",
]);

/** The sentence an unvouched refusal adds for the front-door calls it saw but could not read. */
function nonPlainNote(subject: string, root: string, constructs: readonly string[] | undefined): string {
  if (constructs === undefined || constructs.length === 0) return "";
  const reasons = [...new Set(constructs.map((c) => (c.endsWith(PIPED) ? c.slice(0, -PIPED.length) : c)))];
  const combinations = reasons.filter((c) => c.startsWith(COMBINATION));
  const names = reasons.filter((c) => !c.startsWith(COMBINATION)).map(
    (c) =>
      (NON_PLAIN_CONSTRUCTS as Record<string, string>)[c] ??
      (CD_PREFIX_REASONS as Record<string, string>)[c] ??
      (SYMLINK_REASON_TEXTS.has(c) ? c : undefined) ??
      NON_PLAIN_CONSTRUCTS.other,
  );
  return (
    ` A Bash call in this session ran the ${subject} front door in a non-plain form, so its output was not read. ` +
    (names.length > 0 ? `What made it non-plain: ${names.join(", ")}. ` : "") +
    combinations.map((c) => `In one call, ${c} is not accepted, although each part alone is. `).join("") +
    `Only a plain call is counted: the front door in a Bash call of its own, ` +
    `with a literal checkout path.` +
    (combinations.length > 0 ? ` Write the call with \`${subject.split(":").pop()} ${/\s/.test(root) ? `"${root}"` : root}\` and nothing before or after it.` : "") +
    (constructs.some((c) => c.endsWith(PIPED))
      ? ` Without the pipe, print the output whole: a cut can drop the receipt line.`
      : "")
  );
}

/** STE-971 — whether a plain call names an untrusted install's door with a gate word (read only to refuse its stamp). */
function announcesUntrustedDoor(command: string): boolean {
  const run = spelledBunInvocation(command) ?? cdBunInvocation(command);
  if (run === null) return frontDoorCalls(command, UNKNOWN_SESSION_CWD, true).some((c) => untrustedDoorRoot(c.module) !== null);
  if (untrustedDoorRoot(run.module) === null) return false;
  const sub = run.args[0];
  return sub !== undefined && isGateSkillName(sub);
}

/** The gate skill a receipt-announcing command names, or null when it announces nothing. */
function gateReceiptSubcommand(command: string): GateSkillName | null {
  const run = spelledBunInvocation(command) ?? cdBunInvocation(command);
  if (run !== null && isFrontDoor(run.module)) {
    const subcommand = run.args[0];
    return subcommand !== undefined && isGateSkillName(subcommand) ? subcommand : null;
  }
  return receiptCallAnywhere(command);
}

/**
 * STE-926 (dpt#165) — the receipt call read wherever it sits in a command: after
 * `&&`, `;` or `||`, in a pipeline, behind a `cd` of any kind. The evidence is
 * the EFFECT, not the form: the announced receipt must still sit in the graded
 * checkout's own session store, hash to the announced digest and name that
 * checkout (`announcedRoots` and the store read below), so the target word may
 * be anything (`.`, `"$PWD"`): the receipt says which checkout it covers.
 *
 * What stays unread: a `bun` or module word built by an expansion other than
 * the plugin-root variable (`$X`, a backtick), a call inside a command
 * substitution (substitutions are not read here, so its output is captured
 * rather than printed), a segment past the nesting bound, and a command the
 * reader throws on (fail closed), and any command carrying whitespace other
 * than space, tab and newline, or a control or format character (STE-791: the
 * shell and the reader would split it differently). A call whose module is
 * relative is resolved against the literal directory it runs in, or not at all.
 */
function receiptCallAnywhere(command: string): GateSkillName | null {
  return frontDoorCalls(command)[0]?.skill ?? null;
}

/** One front-door call the any-position reader found: its gate word, target word and running directory. */
interface FrontDoorCall {
  skill: GateSkillName;
  target: string | undefined;
  dir: string | null;
  /** The door module as the call spells it (the plugin-root variable expanded to the hooks' own root). */
  module: string;
  /** Whether the call's module word spells the plugin-root variable. */
  viaVar: boolean;
}

/**
 * STE-926 — the checkouts the front-door calls of a NON-plain command target,
 * or null for a plain or `cd` form (STE-791), whose result only the call
 * itself prints into. A target word is resolved against the directory the call
 * runs in (`cwd`, the transcript's record of it, then any literal `cd`): a
 * literal path, `.` and other relative paths, `$PWD` and `${PWD}`.
 * Any other expansion targets nothing that can be named, so it binds nothing.
 */
export function receiptTargetRoots(command: string, cwd?: string): Set<string> | null {
  const plain = spelledBunInvocation(command) ?? cdBunInvocation(command);
  if (plain !== null && isFrontDoor(plain.module)) return null;
  const roots = new Set<string>();
  for (const call of frontDoorCalls(command, cwd)) {
    const root = callTargetRoot(call);
    if (root !== null) roots.add(root);
  }
  return roots;
}

/** The checkout one front-door call names, or null when its target word cannot be read or is in no checkout. */
function callTargetRoot(call: FrontDoorCall): string | null {
  const word = call.target;
  if (word === undefined) return null;
  let dir: string | null;
  if (word === "$PWD" || word === "${PWD}") dir = call.dir;
  else if (/[$`]/.test(word)) dir = null;
  else if (word.startsWith("/")) dir = word;
  else dir = call.dir === null ? null : resolve(realOrSelf(call.dir), word);
  return dir === null ? null : checkoutRootOrOnDisk(dir);
}

/**
 * STE-937 — true when every front-door call in the command targets a word whose value is not read:
 * a `$` variable other than a whole `$PWD`, or a command substitution (backtick or `$(…)`, AC-STE-940.10).
 * Words are read with substitutions off, so a single-quoted literal holding `$` or a backtick reads the
 * same and lands here too; a live substitution never does, because it is refused earlier as non-plain.
 */
function targetsOnlyVariable(command: string, cwd?: string): boolean {
  const calls = frontDoorCalls(command, cwd);
  return (
    calls.length > 0 &&
    calls.every(
      (c) => c.target !== undefined && (c.target.includes("$") || c.target.includes("`")) && c.target !== "$PWD" && c.target !== "${PWD}",
    )
  );
}

/**
 * Where a call ran when the transcript did not record it: the hook's own cwd need not be the
 * session shell's, so calls are read under a directory that cannot exist, and a relative door or
 * target resolves only against a literal `cd` in the command itself.
 */
const UNKNOWN_SESSION_CWD = "/dev/null/dpt-unknown-session-cwd";

/**
 * Review of #181 — the shapes in which a non-plain front-door call is known to have RUN and to
 * have printed into the result. The receipt store has no authenticity of its own (plain JSON, its
 * digest its own bytes), so a hand-written file plus an `echo` of its announcement satisfies the
 * evidence check; what refuses it is the one-line rule, and only when the door's OWN line is in the
 * same result. So the door call must be:
 *
 * - the last top-level command, reached only through `&&` (a non-error result then means every
 *   predecessor succeeded and the door ran, and the door prints its line on every success);
 * - spelled with a literal `bun` first word, no assignment prefix and no wrapper;
 * - unredirected, but for `2>&1` and `2>/dev/null`;
 * - piped, if at all, only into `head` or `tail`, and then only behind `cd` predecessors (a pipe
 *   could drop the door's line while a predecessor prints a forged one).
 *
 * Each predecessor is a simple command whose first word is literal and is not a shell builtin
 * or keyword that can end the shell, move its output or change what `bun` means (`exit`, `exec`,
 * `source`, `eval`, `trap`, `alias`, `export`, `read`, …): an external command cannot make the
 * shell skip the door and still exit 0. `cd`, `true`, `false`, `echo`, `test`, `pwd` and `:`
 * are the builtins allowed. A command word is plain characters (no glob, brace, quote or escape),
 * and `head`/`tail` take a line count only (re-review of #181). No `;`, `||`, `&`, newline, subshell, brace, function, substitution,
 * here-document or comment anywhere: any of them leaves the call unread (fail closed).
 */
interface ReceiptShapeWord {
  value: string;
  raw: string;
  redirect: boolean;
}

const SAFE_PREDECESSOR_BUILTINS: ReadonlySet<string> = new Set(["cd", "true", "false", "echo", "test", "pwd", ":"]); // `[` is a glob character, never read

/** Every bash and zsh builtin and reserved word (the safe ones aside): none may precede the door. */
const SHELL_BUILTINS_AND_KEYWORDS: ReadonlySet<string> = new Set([
  "!", ".", "[[", "]]", "{", "}", "alias", "autoload", "bg", "bind", "bindkey", "break", "builtin", "bye", "caller",
  "case", "chdir", "command", "compgen", "complete", "compopt", "continue", "coproc", "declare", "dirs", "disable",
  "disown", "do", "done", "elif", "else", "emulate", "enable", "end", "esac", "eval", "exec", "exit", "export", "fc",
  "fg", "fi", "float", "for", "foreach", "function", "functions", "getopts", "hash", "help", "history", "if", "in",
  "integer", "jobs", "kill", "let", "limit", "local", "logout", "mapfile", "noglob", "nocorrect", "popd", "print",
  "printf", "private", "pushd", "pushln", "r", "read", "readarray", "readonly", "rehash", "repeat", "return", "sched",
  "select", "set", "setopt", "shift", "shopt", "source", "suspend", "then", "time", "times", "trap", "type", "typeset",
  "ulimit", "umask", "unalias", "unfunction", "unhash", "unlimit", "unset", "unsetopt", "until", "vared", "wait",
  "whence", "where", "which", "while", "zcompile", "zle", "zmodload", "zparseopts", "zstyle",
]);

/** The command's `&&`/`|`-joined simple commands, or null for any other construct (fail closed). */
function receiptShapeSegments(command: string): Array<{ op: "" | "&&" | "|"; words: ReceiptShapeWord[] }> | null {
  const segments: Array<{ op: "" | "&&" | "|"; words: ReceiptShapeWord[] }> = [{ op: "", words: [] }];
  let value = "";
  let raw = "";
  let redirect = false;
  let inWord = false;
  const endWord = (): boolean => {
    if (!inWord) return true;
    const words = segments.at(-1)!.words;
    if (!redirect && raw === value && (value === "{" || value === "}")) return false;
    words.push({ value, raw, redirect });
    value = "";
    raw = "";
    redirect = false;
    inWord = false;
    return true;
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    const next = command[i + 1];
    if (c === " " || c === "\t") {
      if (!endWord()) return null;
      continue;
    }
    if (c === "\n" || c === ";" || c === "(" || c === ")" || c === "`") return null;
    if (c === "#" && !inWord) return null;
    if (c === "&") {
      if (next === "&") {
        if (!endWord() || segments.at(-1)!.words.length === 0) return null;
        segments.push({ op: "&&", words: [] });
        i++;
        continue;
      }
      if (raw.endsWith(">") || next === ">") {
        raw += c;
        redirect = true;
        inWord = true;
        continue;
      }
      return null; // background
    }
    if (c === "|") {
      if (next === "|" || next === "&") return null;
      if (!endWord() || segments.at(-1)!.words.length === 0) return null;
      segments.push({ op: "|", words: [] });
      continue;
    }
    if (c === "<" || c === ">") {
      if (next === "(" || (c === "<" && next === "<")) return null;
      raw += c;
      redirect = true;
      inWord = true;
      continue;
    }
    inWord = true;
    if (c === "\\") {
      if (next === undefined || next === "\n") return null;
      raw += c + next;
      value += next;
      i++;
      continue;
    }
    if (c === "'") {
      const close = command.indexOf("'", i + 1);
      if (close < 0) return null;
      if (/[\r\n]/.test(command.slice(i, close))) return null; // re-review of #181: no line break made inside a word
      raw += command.slice(i, close + 1);
      value += command.slice(i + 1, close);
      i = close;
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      for (; j < command.length && command[j] !== '"'; j++) {
        const d = command[j]!;
        if (d === "`" || d === "\n" || d === "\r" || (d === "$" && command[j + 1] === "(")) return null;
        if (d === "\\") j++;
      }
      if (j >= command.length) return null;
      raw += command.slice(i, j + 1);
      value += command.slice(i + 1, j);
      i = j;
      continue;
    }
    // Re-review of #181: an unquoted glob or brace expands to words the reader never saw (`{exit,0}`
    // and `[e]xit` run the `exit` builtin), so none is read.
    if (c === "*" || c === "?" || c === "[" || c === "{") return null;
    if (c === "$") {
      if (next === "(" || next === "'" || next === '"') return null; // a substitution, ANSI-C or locale quoting
      if (next === "{") {
        const close = command.indexOf("}", i);
        if (close < 0) return null;
        if (!/^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(command.slice(i, close + 1))) return null; // `${NAME}` only: no default word, which may run a command
        raw += command.slice(i, close + 1);
        value += command.slice(i, close + 1);
        i = close;
        continue;
      }
    }
    raw += c;
    value += c;
  }
  if (!endWord()) return null;
  if (segments.some((seg) => seg.words.length === 0)) return null;
  return segments;
}

/** True when a head/tail argument list is a line count and nothing else: `-n N`, `-nN` or `-N`. */
function countOnly(args: readonly ReceiptShapeWord[]): boolean {
  const plain = args.every((w) => !w.redirect && w.raw === w.value);
  if (!plain) return false;
  const v = args.map((w) => w.value);
  if (v.length === 0) return true;
  if (v.length === 1) return /^-n?\d+$/.test(v[0]!);
  return v.length === 2 && v[0] === "-n" && /^\d+$/.test(v[1]!);
}

/** The index of the door segment when the command has a shape in which the door's own output reaches the result; null otherwise. */
function receiptShapeDoorIndex(command: string): { door: number; count: number } | null {
  const segments = receiptShapeSegments(command);
  if (segments === null) return null;
  const firstPipe = segments.findIndex((seg) => seg.op === "|");
  const door = firstPipe < 0 ? segments.length - 1 : firstPipe - 1;
  if (door < 0) return null;
  const literal = (w: ReceiptShapeWord | undefined): w is ReceiptShapeWord =>
    w !== undefined && !w.redirect && !/[$`=*?]/.test(w.raw) && w.raw === w.value;
  // Re-review of #181: a command word is plain characters only, and starts with a letter, a digit, `_`,
  // `.` or `/` (zsh's `-` precommand modifier, `:` aside, which is the null builtin).
  const commandWord = (w: ReceiptShapeWord | undefined): w is ReceiptShapeWord =>
    literal(w) && (w.value === ":" || /^[A-Za-z0-9_./][A-Za-z0-9_./+-]*$/.test(w.value));
  for (let k = 0; k < door; k++) {
    const head = segments[k]!.words[0];
    if (!commandWord(head) || segments[k + 1]!.op !== "&&") return null;
    if (SHELL_BUILTINS_AND_KEYWORDS.has(head.value) && !SAFE_PREDECESSOR_BUILTINS.has(head.value)) return null;
  }
  const doorWords = segments[door]!.words;
  const program = doorWords[0];
  // Re-review of #181: the literal word `bun` only, as the plain form reads it — a path to "bun" may be any script.
  if (!literal(program) || program.value !== "bun") return null;
  if (doorWords.some((w) => w.redirect && w.raw !== "2>&1" && w.raw !== "2>/dev/null")) return null;
  for (let k = door + 1; k < segments.length; k++) {
    const [head, ...args] = segments[k]!.words;
    if (segments[k]!.op !== "|" || !literal(head) || (head.value !== "head" && head.value !== "tail")) return null;
    if (!countOnly(args)) return null; // re-review of #181: a file operand or any other option prints something else
  }
  // A pipe may drop the door's line, so only a `cd` that prints nothing may precede it: one plain
  // directory word, not `-` (which prints OLDPWD) and not zsh's two-word form (which prints the new one).
  if (door + 1 < segments.length && segments.slice(0, door).some((seg) => seg.words[0]!.value !== "cd" || seg.words.length !== 2 || seg.words[1]!.redirect || /[$`]/.test(seg.words[1]!.raw) || seg.words[1]!.value === "" || seg.words[1]!.value.startsWith("-"))) return null;
  return { door, count: segments.length };
}

function frontDoorCalls(command: string, sessionCwd: string = UNKNOWN_SESSION_CWD, withUntrusted = false): FrontDoorCall[] {
  // STE-791's rule, newline aside: a character the shell does not split on but the reader may
  // (U+00A0, `\v`, `\r`, a format character) lets the shell run a word the reader never graded.
  if (/(?![ \t\n])[\p{White_Space}\p{Cc}\p{Cf}]/u.test(command)) return [];
  const shape = receiptShapeDoorIndex(command); // review of #181: only a shape whose door ran and printed into the result
  if (shape === null) return [];
  let invocations: ReturnType<typeof readInvocations>["invocations"];
  try {
    invocations = readInvocations(command, sessionCwd, undefined, {
      wrappers: true,
      reservedWords: true,
      nestedShells: true,
      substitutions: false,
    }).invocations;
  } catch {
    return [];
  }
  // One invocation per shape segment, none wrapped: the door call is the one at the door's index.
  if (invocations.length !== shape.count || invocations.some((inv) => inv.nestingExceeded || inv.wrappers.length > 0)) return [];
  const calls: FrontDoorCall[] = [];
  for (const [index, inv] of invocations.entries()) {
    const { argv } = inv;
    if (argv[0] !== "bun") continue; // re-review of #181: the literal word only, as the plain form reads it
    const at = argv[1] === "run" ? 2 : 1;
    const word = argv[at];
    const sub = argv[at + 1];
    if (word === undefined || sub === undefined) continue;
    let module = expandPluginRoot(word);
    if (/[$`]/.test(module)) continue;
    if (!module.startsWith("/")) {
      if (inv.dir === null) continue;
      module = joinLexical(inv.dir, module);
    }
    if (!isFrontDoor(module) && !(withUntrusted && untrustedDoorRoot(module) !== null)) continue;
    // A command that also runs the outcome verb stays the outcome reader's: read as a receipt run,
    // its outcome segment would go unread, and a recorded fail with it (STE-825).
    if (sub === "outcome") return [];
    if (!isGateSkillName(sub)) continue;
    if (index !== shape.door) return []; // a door call anywhere but last: its output is not known to reach the result
    calls.push({ skill: sub, target: argv[at + 2], dir: inv.dir, module, viaVar: expandPluginRoot(word) !== word });
  }
  return calls;
}

/**
 * STE-791 — the ONE `cd` form a receipt call may take: `cd <dir> && bun [run]
 * <path> <args…>`, the receipt call the last segment, `<dir>` a literal
 * absolute directory with no option, `<path>` a literal path (a relative one
 * resolved against `<dir>`). No expansion of any kind, the plugin-root variable
 * included. No whitespace but space and tab, and no control or format
 * character, anywhere: `trimShellBlanks` refuses a newline, `\v`, U+00A0 or a
 * zero-width character, and trims only the blanks the shell splits on around
 * each segment. `<dir>` must be an existing directory, and a relative `<path>`
 * is resolved against its REAL path: `bun` applies `..` to the physical
 * directory the shell entered, so a lexical resolve through a symlinked `<dir>`
 * would name one file while bun ran another. Deliberately local:
 * `bunInvocation` and its other readers keep refusing the `cd` form.
 */
function cdBunInvocation(command: string): { module: string; args: string[] } | null {
  if (/[$`]/.test(command) || trimShellBlanks(command) === null) return null;
  const cd = cdPrefix(command);
  if (cd === null || cdDirProblem(cd.dir) !== null) return null;
  const physical = existingDirRealpath(cd.dir);
  if (physical === null) return null; // a directory the `cd` cannot enter runs nothing
  const rest = trimShellBlanks(command.slice(cd.end));
  if (rest === null) return null; // never throw on hook input: a refused remainder runs nothing
  const bun = simpleCommandWords(rest);
  if (bun === null || bun[0] !== "bun") return null;
  const at = bun[1] === "run" ? 2 : 1;
  const target = bun[at];
  if (target === undefined || target.startsWith("-")) return null;
  return { module: joinLexical(cd.dir, target), args: bun.slice(at + 1) };
}

/**
 * STE-825 — drop every backslash-newline outside single quotes, as the shell
 * does before reading words, so a continued outcome call stays one plain call.
 * Only the outcome verb's strict reader uses it; `bunInvocation` is unchanged.
 */
function joinContinuations(command: string): string {
  let out = "";
  let single = false;
  let double = false;
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (single) {
      if (c === "'") single = false;
      out += c;
    } else if (c === "'" && !double) {
      single = true;
      out += c;
    } else if (c === '"') {
      double = !double;
      out += c;
    } else if (c === "\\" && command[i + 1] === "\n") {
      i++;
    } else if (c === "\\" && i + 1 < command.length) {
      out += c + command[++i];
    } else {
      out += c;
    }
  }
  return out;
}

/**
 * STE-715 — whether a Bash command RAN this front door's `outcome` verb: one
 * plain `bun [run] <absolute path> outcome …` whose path realpaths to THIS file,
 * read by the plain `bunInvocation` grammar alone — never the `cd` form that
 * `announcesGateReceipt` also admits (STE-791). An
 * outcome run is never a gate receipt announcement, so no evidence reader
 * counts it.
 */
export function runsGateOutcome(command: string): boolean {
  const run = spelledBunInvocation(joinContinuations(command));
  return run !== null && isFrontDoor(run.module) && run.args[0] === "outcome";
}

/** Whether a word holds an expansion (`$…`, a backtick), so its value cannot be read. */
const mayExpand = (word: string): boolean => /[$`]/.test(word);

/**
 * Whether a word's last path segment names the front door: with or without
 * `.ts`, in any letter case, or as a glob that matches it. A glob needs four
 * literal characters, so `*` alone names nothing.
 */
function wordNamesDoor(word: string): boolean {
  const door = basename(OWN_FRONT_DOOR);
  const last = word.slice(word.lastIndexOf("/") + 1).toLowerCase();
  const names = [door, door.replace(/\.ts$/, "")];
  if (names.includes(last)) return true;
  if (!/[*?[]/.test(last) || last.replace(/\[[^\]]*\]|[*?]/g, "").length < 4) return false;
  try {
    return names.some((n) => new Bun.Glob(last).match(n));
  } catch {
    return false;
  }
}

/** Programs that only print or search the words they are given, so a call among those words is not run. */
const TEXT_PROGRAMS = new Set(["echo", "printf", "grep", "egrep", "fgrep", "rg", "git", "cat", "ls", "sed", "awk"]);

/**
 * One entry per /tdd receipt call (`<door> tdd <dir>`) and outcome call
 * (`<door> outcome tdd <dir> <verdict>`) the command runs, in order. `target`
 * is the directory argument when it is written as a literal absolute path, else
 * null. An outcome call also carries `verdict`: its verdict word when it is
 * written literally (letters, digits, hyphens), else null. A command that
 * cannot be read, and may hold such a call, gives one null entry.
 */
export function tddCallTargets(command: string): { target: string | null; verdict?: string | null }[] {
  const stem = basename(OWN_FRONT_DOOR).replace(/\.ts$/, "");
  const unread = (): { target: string | null }[] =>
    command.toLowerCase().includes(stem) && /\btdd\b/.test(command) ? [{ target: null }] : [];
  let invocations: ReturnType<typeof shellInvocations>;
  try {
    invocations = shellInvocations(command, process.cwd());
  } catch {
    return unread();
  }
  if (invocations.some((i) => i.nestingExceeded)) return unread();
  const found: { target: string | null; verdict?: string | null }[] = [];
  for (const { argv, wrappers } of invocations) {
    if (TEXT_PROGRAMS.has(basename(argv[0] ?? ""))) continue;
    // The door may sit behind any options and their values, so every word is tried.
    for (const [at, w] of argv.entries()) {
      const namesDoor = wordNamesDoor(w);
      // A word built by an expansion may name the front door.
      if (!namesDoor && !mayExpand(w)) continue;
      const first = argv[at + 1] === "outcome" ? at + 2 : at + 1;
      const gate = argv[first];
      // A gate word built by an expansion may be `tdd`.
      // `xargs` adds words that are not in the command.
      if (gate !== "tdd") {
        if (namesDoor && (gate === undefined ? wrappers.some((x) => basename(x) === "xargs") : mayExpand(gate))) found.push({ target: null });
        continue;
      }
      const dir = argv[first + 1];
      const word = argv[first + 2];
      found.push({
        target: dir !== undefined && dir.startsWith("/") && !mayExpand(dir) ? dir : null,
        ...(first === at + 2 ? { verdict: word !== undefined && /^[A-Za-z0-9-]+$/.test(word) ? word : null } : {}),
      });
    }
  }
  return found;
}

/**
 * The skill word of EVERY segment that RUNS this front door's outcome verb —
 * `bun [flags] [run [flags]] <…/gate_receipt.ts> outcome <skill>`, `bun` by any
 * path, anywhere in the command, a compound included: empty when no such segment
 * exists, a `null` entry where nothing follows `outcome`. Segments come from the
 * shared quote- and heredoc-aware reader (`shellInvocations`), so `bun` counts
 * only in command position: a quoted string, a commit message, a comment or a
 * heredoc body that only quotes the call is never one (fix round 5, RD2), while a
 * call run from a heredoc fed to a shell, or from a substitution in an unquoted
 * heredoc body, is one, as bash runs it (STE-910). A program word built by
 * an expansion (`$BUN`, `$(which bun)`, a backtick) cannot be read, so it is taken
 * as possibly `bun` and fails closed (fix round 7). A command that only reads
 * or greps the file names no outcome call either (fix round 3 audit: `sed …
 * gate_receipt.ts | grep outcome` held every commit). A command the reader throws
 * on fails closed, as a call for every gate, and so does a segment whose nested
 * string or heredoc script lies past the reader's nesting limit (AC-STE-910.40).
 */
function outcomeSkillWords(command: string): Array<string | null> {
  const door = basename(OWN_FRONT_DOOR);
  let invocations: ReturnType<typeof shellInvocations>;
  try {
    invocations = shellInvocations(command, process.cwd());
  } catch {
    return [null]; // a command the shell reader cannot read fails closed: it may hold a call
  }
  const found: Array<string | null> = [];
  const isFlag = (w: string | undefined): boolean => w !== undefined && w.startsWith("-");
  // A program word built by an expansion (`$…`, a backtick) cannot be read, so it may be `bun`.
  const mayBeBun = (w: string | undefined): boolean =>
    argv0Is(w, "bun") || (w !== undefined && /[$`]/.test(w));
  for (const { argv, nestingExceeded } of invocations) {
    // A nested string or heredoc script past MAX_NESTING went unread: it may hold
    // a call, so it fails closed as one that names no gate (AC-STE-910.40).
    if (nestingExceeded) {
      found.push(null);
      continue;
    }
    // `bun` in command position by any path, optional flags, an optional `run`, optional flags, the door.
    if (!mayBeBun(argv[0])) continue;
    let at = 1;
    while (isFlag(argv[at])) at++;
    if (argv[at] === "run") {
      at++;
      while (isFlag(argv[at])) at++;
    }
    const w = argv[at];
    if (w === undefined || (w !== door && !w.endsWith(`/${door}`))) continue;
    if (argv[at + 1] !== "outcome") continue;
    const skill = argv[at + 2];
    found.push(skill === undefined || skill === "" ? null : skill);
  }
  return found;
}

/**
 * STE-825 — the looser reading of the outcome verb, scoped to ONE gate
 * (`subject`, the full skill name): whether any segment of `command` RUNS this
 * front door's outcome verb (`bun [run] <door> outcome …`), a compound command
 * or a `cd` chain included; a command that only reads the file does not. Such a
 * call that `runsGateOutcome` does not count is an
 * unreadable outcome, never nothing. A command whose skill word names ANOTHER
 * gate is that gate's business, so its pending or unreadable outcome does not
 * hold this one; a skill word that is not a gate name (a variable, nothing at
 * all) cannot be placed, so it fails closed and counts for every gate.
 */
export function namesGateOutcomeFor(command: string, subject: string): boolean {
  return outcomeSkillWords(command).some(
    (word) => word === null || !isGateSkillName(word) || gateSubject(word) === subject,
  );
}

/**
 * STE-650 — whether `command` ran the front door for THIS gate (`subject`, the
 * full skill name). Another gate's run cannot vouch for this one, so only its
 * own run may make this gate wait on a pending result.
 */
export function announcesGateReceiptFor(command: string, subject: string): boolean {
  const name = gateReceiptSubcommand(command);
  return name !== null && gateSubject(name) === subject;
}

/** Whether every front-door run in a command, an untrusted door's too, is one of another gate; false when none is read. */
function runsOnlyAnotherGate(command: string, subject: string): boolean {
  const name = gateReceiptSubcommand(command);
  const names = name !== null ? [name] : frontDoorCalls(command, UNKNOWN_SESSION_CWD, true).map((c) => c.skill);
  return names.length > 0 && names.every((n) => gateSubject(n) !== subject);
}

/**
 * Every refusal this front door can raise, named. A caller branches on the
 * reason rather than grepping the prose.
 */
export const GATE_RECEIPT_REASONS = [
  "incomplete-argv",
  "unknown-skill",
  "no-checkout",
  "session-id-unavailable",
  "receipt-not-written",
  "no-run",
  "unknown-outcome",
] as const;

export type GateReceiptReason = (typeof GATE_RECEIPT_REASONS)[number];

/** A refusal carrying the NFR-10 three-line shape plus its machine reason. */
export class GateReceiptError extends Error {
  readonly reason: GateReceiptReason;

  constructor(reason: GateReceiptReason, verdict: string, remedy: string, context: string) {
    super(nfr10Message(`Refusing: ${oneLine(verdict)}`, oneLine(remedy), oneLine(context)));
    this.name = "GateReceiptError";
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------
// The two facts the store cannot know.
// ---------------------------------------------------------------------------

/** The realpath of `path`, or `path` itself when it cannot be resolved. */
function realOrSelf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** The directory a target path sits in — the target itself when it is one. */
function containingDirectory(target: string): string {
  const abs = resolve(target);
  try {
    if (statSync(abs).isDirectory()) return abs;
  } catch {
    // A path that does not exist still names a directory to ask git about.
  }
  return dirname(abs);
}

function git(directory: string, args: readonly string[]): string | null {
  const run = runLocalGit(["-C", directory, ...args]);
  if (!run.ok) return null;
  const out = run.stdout.toString().trim();
  return out.length === 0 ? null : out;
}

/** `checkoutRootOf`, else the disk walk, so a checkout git cannot name is still graded. */
export function checkoutRootOrOnDisk(target: string): string | null {
  return checkoutRootOf(target) ?? checkoutRootOnDisk(target);
}

/**
 * The REALPATH of the checkout containing `target`, or `null` when no checkout
 * does.
 *
 * Asked of git (`rev-parse --show-toplevel`), whose answer is the authority.
 * `checkoutRootOnDisk` finds the same root from the `.git` entry, a FILE in a
 * worktree or a submodule, and is only for a git that fails. Realpath'd because
 * the same checkout reached through a symlink must key ONE store, not two — a
 * receipt filed under the link is a receipt the reader looking under the real
 * root never sees.
 */
export function checkoutRootOf(target: string): string | null {
  const top = git(containingDirectory(target), ["rev-parse", "--show-toplevel"]);
  return top === null ? null : realOrSelf(top);
}

/**
 * The commit the gate ran against, or `null` on an unborn branch.
 *
 * Null is a fact, not a failure: a checkout with no commit yet is a legitimate
 * place to run a gate, and refusing there would make the very first commit of a
 * project the one commit no gate could cover.
 */
export function headOf(root: string): string | null {
  return git(root, ["rev-parse", "HEAD"]);
}

// ---------------------------------------------------------------------------
// The one act.
// ---------------------------------------------------------------------------

/**
 * Record that `skill` ran against the checkout containing `target`, and return
 * the receipt file's path.
 *
 * The session id is read by the STORE, from `CLAUDE_CODE_SESSION_ID`; the check
 * below is not a second rule but a better message for the one case an operator
 * actually hits — a gate run by hand, outside a Claude Code session, where the
 * store's own throw would name a variable without saying why a gate needs it.
 *
 * STE-715: async because both of its new modules load by dynamic `import()` —
 * the settings module on every run (reading the switch needs it), the
 * reuse-key module only once the switch reads on — so a hook importing this
 * file statically loads neither. Any error loading either or computing the key
 * degrades to `{ head, key: null, key_digest: null }`: a key error never
 * blocks the receipt.
 */
export async function recordGateRun(skill: string, target: string): Promise<string> {
  if (!isGateSkillName(skill)) {
    throw new GateReceiptError(
      "unknown-skill",
      `"${skill}" is not a gate that mints a receipt, so nothing was recorded`,
      `name one of ${GATE_SKILL_NAMES.join(", ")} when running the gate-receipt front door`,
      `reason=unknown-skill, skill=${skill}`,
    );
  }

  const sessionId = process.env.CLAUDE_CODE_SESSION_ID;
  if (sessionId === undefined || sessionId === "") {
    throw new GateReceiptError(
      "session-id-unavailable",
      "CLAUDE_CODE_SESSION_ID is unset or empty, and gate evidence is keyed by the session that produced it, so this run cannot be recorded",
      "run the skill from a Claude Code session, which exports CLAUDE_CODE_SESSION_ID, rather than invoking the front door by hand",
      `reason=session-id-unavailable, skill=${skill}`,
    );
  }

  const root = checkoutRootOf(target);
  if (root === null) {
    throw new GateReceiptError(
      "no-checkout",
      `"${target}" is not inside a git checkout, so there is no project to record a gate run against`,
      "run the gate against a path inside a git checkout, or initialise one there first",
      `reason=no-checkout, path=${target}`,
    );
  }

  const head = headOf(root);
  let evidence: Record<string, unknown> = { head };
  const switchOn = await outcomesSwitchOn(root, (error) =>
    console.error(`gate-outcome: the settings module could not be loaded: ${errorText(error)}`),
  );
  if (switchOn) {
    try {
      // The same `.dpt/.gitignore` writeReceipt would create, created first so
      // the key sees the tree the receipt leaves behind.
      if (!existsSync(dptGitignorePath(root))) writeDptGitignore(root);
      evidence = { head, ...(await computeReuseKey(root)) };
    } catch (error) {
      evidence = { head, key: null, key_digest: null };
      console.error(`gate-outcome: the reuse key could not be computed, so this run is never reused (its outcome is still recorded): ${errorText(error)}`);
    }
  }

  try {
    return writeReceipt(root, {
      kind: GATE_RECEIPT_KIND,
      adapter: null,
      container: null,
      subject: gateSubject(skill),
      decision: GATE_RECEIPT_DECISION,
      evidence: { ...evidence, ...stagedTreeEvidence(root), ...doorStamp() },
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new GateReceiptError(
      "receipt-not-written",
      `the gate receipt for ${gateSubject(skill)} could not be stored under ${root}: ${detail}`,
      `make the toolkit's ${root}/.dpt tree writable, and run the skill from a session whose id is a single path-safe segment, then re-run the gate`,
      `reason=receipt-not-written, skill=${skill}, root=${root}`,
    );
  }
}

/**
 * STE-934 — while a merge is in progress, the tree the receipt vouches for and
 * whether the index matched the working tree. With no merge in progress it adds
 * nothing, so every other receipt keeps the exact bytes it had before.
 */
function stagedTreeEvidence(root: string): { tree: string | null; index_matches_worktree: boolean } | Record<string, never> {
  if (git(root, ["rev-parse", "-q", "--verify", "MERGE_HEAD"]) === null) return {};
  const tree = git(root, ["write-tree"]);
  const diff = runLocalGit(["-C", root, "diff", "--quiet"]);
  const untracked = runLocalGit(["-C", root, "ls-files", "--others", "--exclude-standard"]);
  const clean = diff.exitCode === 0 && untracked.exitCode === 0 && untracked.stdout.toString().trim() === "";
  return { tree, index_matches_worktree: tree !== null && clean };
}

function errorText(error: unknown): string {
  return oneLine(error instanceof Error ? error.message : String(error));
}

/**
 * Read the gate-outcome switch through a dynamic `import()` of the settings
 * module, so a hook importing this file statically never loads it. A load
 * failure reads as off; `onLoadError` sees the error first when given.
 */
export async function outcomesSwitchOn(root: string, onLoadError?: (error: unknown) => void): Promise<boolean> {
  try {
    const settings = await import("./project_settings");
    return settings.gateOutcomesSwitchOn(root);
  } catch (error) {
    onLoadError?.(error);
    return false;
  }
}

/**
 * The reuse key for `root` and its digest, through a dynamic `import()` of the
 * reuse-key module (loaded only once the switch reads on). Throws whatever
 * loading or computing throws; each caller decides how a key error degrades.
 */
async function computeReuseKey(root: string): Promise<{ key: unknown; key_digest: string }> {
  const reuse = await import("./gate_reuse_key");
  const key = reuse.gateReuseKey(root, { pluginRoot: OWN_PLUGIN_ROOT });
  return { key, key_digest: reuse.reuseKeyDigest(key) };
}

// ---------------------------------------------------------------------------
// The outcome front door (STE-715).
// ---------------------------------------------------------------------------

/** The receipt kind an outcome is recorded under. */
export const GATE_OUTCOME_KIND = "gate-outcome";

/** The line prefix an outcome write is announced with — never `dpt-receipt: `. */
export const GATE_OUTCOME_ANNOUNCEMENT_PREFIX = "dpt-gate-outcome: ";

/** STE-825 — the line the outcome verb prints when it recorded nothing; that line is no outcome. */
export const GATE_OUTCOME_OFF_PREFIX = "no gate outcome was recorded: ";

/** The step-name rule `--step` names follow; the gate_reuse front door's labels follow it too. */
export const STEP_NAME = /^[a-z][a-z0-9_-]{0,39}$/;

export interface GateOutcomeStep {
  name: string;
  result: "pass" | "fail";
}

function unknownOutcome(verdict: string, context: string): GateReceiptError {
  return new GateReceiptError(
    "unknown-outcome",
    `${verdict}, so no outcome was recorded`,
    "run `bun run gate_receipt.ts outcome <skill> <path> <pass|fail> [--step <name>=<pass|fail>]...`, with each step name matching ^[a-z][a-z0-9_-]{0,39}$",
    `reason=unknown-outcome, ${context}`,
  );
}

/** Parse `<pass|fail> [--step <name>=<pass|fail>]...`, or throw `unknown-outcome`. */
function parseOutcomeArgs(rest: readonly string[]): { verdict: "pass" | "fail"; steps: GateOutcomeStep[] } {
  const [verdict, ...flags] = rest;
  if (verdict !== "pass" && verdict !== "fail") {
    throw unknownOutcome(`the verdict "${verdict ?? ""}" is neither pass nor fail`, `verdict=${verdict ?? ""}`);
  }
  const steps: GateOutcomeStep[] = [];
  for (let i = 0; i < flags.length; i += 2) {
    const flag = flags[i];
    const value = flags[i + 1];
    if (flag !== "--step" || value === undefined) {
      throw unknownOutcome(`the argument "${flag ?? ""}" is not a --step <name>=<pass|fail> pair`, `arg=${flag ?? ""}`);
    }
    const eq = value.indexOf("=");
    const name = eq < 0 ? value : value.slice(0, eq);
    const result = eq < 0 ? "" : value.slice(eq + 1);
    if (!STEP_NAME.test(name) || (result !== "pass" && result !== "fail")) {
      throw unknownOutcome(`the step "${value}" is not <name>=<pass|fail> with a lowercase name`, `step=${value}`);
    }
    steps.push({ name, result });
  }
  return { verdict, steps };
}

export interface StoredReceipt {
  path: string;
  bytes: Buffer;
  record: Record<string, any>;
}

/** This session's parseable receipt files under `root`, in file-name order. Throws on an unsafe session id. */
export function sessionReceiptFiles(root: string, sessionId: string): StoredReceipt[] {
  const dir = receiptsDir(root, sessionId);
  if (!existsSync(dir)) return [];
  const out: StoredReceipt[] = [];
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith(".json")) continue;
    try {
      const path = join(dir, name);
      const bytes = readFileSync(path);
      const record = JSON.parse(bytes.toString("utf-8"));
      if (record !== null && typeof record === "object" && record.sessionId === sessionId) out.push({ path, bytes, record });
    } catch {
      // A file that does not parse pairs with nothing.
    }
  }
  return out;
}

/**
 * Record the outcome of the latest unpaired run of `skill` against the
 * checkout containing `target`, and return the outcome receipt's path — or
 * `null` when the switch reads off, in which case nothing is written. A
 * target in no checkout throws (STE-825).
 */
export async function recordGateOutcome(
  skill: string | undefined,
  target: string | undefined,
  rest: readonly string[],
): Promise<string | null> {
  const switchRoot = checkoutRootOf(target ?? process.cwd());
  if (switchRoot === null) {
    // STE-825 — a path in no checkout fails: the call is unreadable, never "off".
    throw new GateReceiptError(
      "no-checkout",
      `"${target ?? process.cwd()}" is in no git checkout, so no gate outcome was recorded`,
      "name a path inside the checkout the gate ran against, then re-run the outcome call",
      `reason=no-checkout, skill=${skill}`,
    );
  }
  if (!(await outcomesSwitchOn(switchRoot))) return null;

  if (skill === undefined || target === undefined) {
    throw new GateReceiptError(
      "incomplete-argv",
      "the outcome front door was given fewer than the values it needs",
      "run `bun run gate_receipt.ts outcome <skill> <path> <pass|fail> [--step <name>=<pass|fail>]...`",
      "reason=incomplete-argv",
    );
  }
  if (!isGateSkillName(skill)) {
    throw new GateReceiptError(
      "unknown-skill",
      `"${skill}" is not a gate that records an outcome, so nothing was recorded`,
      `name one of ${GATE_SKILL_NAMES.join(", ")} when running the outcome front door`,
      `reason=unknown-skill, skill=${skill}`,
    );
  }
  const { verdict, steps } = parseOutcomeArgs(rest);

  const sessionId = process.env.CLAUDE_CODE_SESSION_ID;
  if (sessionId === undefined || sessionId === "") {
    throw new GateReceiptError(
      "session-id-unavailable",
      "CLAUDE_CODE_SESSION_ID is unset or empty, and an outcome pairs with a run of the same session, so it cannot be recorded",
      "run the outcome call from the Claude Code session that ran the gate",
      `reason=session-id-unavailable, skill=${skill}`,
    );
  }

  const root = switchRoot;
  const subject = gateSubject(skill);
  const stored = sessionReceiptFiles(root, sessionId);
  const referenced = new Set(
    stored.filter((s) => s.record.kind === GATE_OUTCOME_KIND).map((s) => s.record.evidence?.run),
  );
  const candidates = stored.filter(
    (s) =>
      s.record.kind === GATE_RECEIPT_KIND &&
      s.record.subject === subject &&
      s.record.root === root &&
      !referenced.has(receiptDigest(s.bytes)),
  );
  // Files are named by creation time, so the last candidate is the latest run.
  const paired = candidates[candidates.length - 1];
  if (paired === undefined) {
    throw new GateReceiptError(
      "no-run",
      `this session holds no run receipt for ${subject} under ${root} that an outcome does not already reference`,
      `run the gate first (\`bun run gate_receipt.ts ${skill} <path>\`), then record its outcome once`,
      `reason=no-run, skill=${skill}, root=${root}`,
    );
  }

  let key: unknown = null;
  let keyDigest: string | null = null;
  try {
    ({ key, key_digest: keyDigest } = await computeReuseKey(root));
  } catch (error) {
    console.error(`gate-outcome: the reuse key could not be computed, so key_stable is false: ${errorText(error)}`);
  }
  const pairedDigest = paired.record.evidence?.key_digest;
  const evidence = {
    run: receiptDigest(paired.bytes),
    key,
    key_digest: keyDigest,
    key_stable: keyDigest !== null && keyDigest === pairedDigest,
    steps,
    ...doorStamp(),
  };

  try {
    return writeReceipt(root, {
      kind: GATE_OUTCOME_KIND,
      adapter: null,
      container: null,
      subject,
      decision: verdict,
      evidence,
    });
  } catch (error) {
    throw new GateReceiptError(
      "receipt-not-written",
      `the gate outcome for ${subject} could not be stored under ${root}: ${errorText(error)}`,
      `make the toolkit's ${root}/.dpt tree writable, then re-run the outcome call`,
      `reason=receipt-not-written, skill=${skill}, root=${root}`,
    );
  }
}

/** `dpt-gate-outcome: <absolute path> sha256:<digest>` for an outcome receipt. */
export function announceGateOutcome(path: string): string {
  const abs = resolve(path);
  return `${GATE_OUTCOME_ANNOUNCEMENT_PREFIX}${abs} sha256:${receiptDigest(readFileSync(abs))}`;
}

/** The receipt's `evidence` object, or null when it cannot be read. */
function receiptEvidence(path: string): Record<string, unknown> | null {
  try {
    const r = JSON.parse(readFileSync(path, "utf-8")) as { evidence?: unknown };
    return r.evidence !== null && typeof r.evidence === "object" ? (r.evidence as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * STE-825 — true when the receipt at `path` carries the key FIELD: the outcome
 * switch read on. A key that could not be computed is still the field (its
 * digest null), so the switch reads on for that run too.
 */
function receiptCarriesKey(path: string): boolean {
  const evidence = receiptEvidence(path);
  return evidence !== null && "key_digest" in evidence;
}

/** True when the receipt at `path` carries a real (string) reuse key (STE-715). */
function receiptKeyComputed(path: string): boolean {
  return typeof receiptEvidence(path)?.key_digest === "string";
}

// ---------------------------------------------------------------------------
// The other direction: reading the receipt back (STE-614 AC.5).
//
// The transcript says a gate RAN IN THIS SESSION. It does not say WHICH
// checkout it ran against, and that gap is HS-1: a session rooted in one
// managed repository ran its gate there, then committed to a second managed
// repository the gate had never seen, and the transcript leg waved it through.
//
// So a toolkit-managed target demands a receipt of its own, IN ADDITION to the
// transcript leg. The verdict lives HERE, beside the writer, because a reader
// that re-derived the envelope's rules would be a second definition of "valid"
// — and the one thing worse than no receipt is two disagreeing opinions about
// what one means.
// ---------------------------------------------------------------------------

/**
 * Why the repository-scoped leg answered the way it did — ONE name per state.
 *
 * Named rather than collapsed, because the FR's rule is that each state
 * "refuses by name": a `v: 2` envelope, a receipt for another skill and a
 * receipt naming another checkout are three different things to fix, and a
 * single "no receipt" would send the operator looking for a file that is
 * sitting right there. The prose for each lives in ONE table (`MISS_PROSE`),
 * so a reason and the sentence it refuses with cannot drift apart.
 *
 * The same rule split the last leg (M_85e846 review), and then split it again
 * (review round 2) when the first split turned out to read its cause off a
 * post-filter COUNT — `announced.length === 0` — which cannot say why the
 * filter emptied any more than a sentence can. A receipt no run vouches for
 * now gets there by TWELVE named states, each read from the value that decided
 * it — count them against the list below rather than trusting this number,
 * which was accurate over three items, went stale at eight, and is exactly the
 * kind of claim this module exists to stop making:
 *
 *   `not-vouched`                   another checkout's announcement took the
 *                                   window this receipt falls in
 *   `outside-window`                windows exist, and every announcement sits
 *                                   before the first of them
 *   `between-windows`               windows exist and an announcement sits
 *                                   AFTER one of them and before the next, in
 *                                   a hole no standing call covers — so the
 *                                   order claim `outside-window` makes is FALSE
 *                                   of it (M_85e846 review round 3)
 *   `run-errored`                   a command WAS read as a front-door run and
 *                                   the call came back errored, so it left no
 *                                   result to read an announcement out of
 *   `run-unresolved`                a command WAS read as a front-door run and
 *                                   the transcript carries no result for it
 *   `no-window`                     an announcement survived, and no standing
 *                                   Skill call carries a timestamp, so there
 *                                   is no window to place it in — NOT the same
 *                                   fact as "the receipt came first"
 *   `announcement-tampered`         a run announced a receipt and the file no
 *                                   longer hashes to the announced digest.
 *                                   Ranked FIRST of the drops: this is the one
 *                                   state the digest binding exists to detect,
 *                                   and reporting a detected forgery as
 *                                   "nothing ran" sends the operator to re-run
 *                                   the gate instead of to the rewritten file
 *   `announcement-unreadable`       the announced file could not be read back
 *   `announcement-foreign-store`    the announced path is a receipt of another
 *                                   session's store
 *   `run-announced-many`            a command WAS read as a front-door run and
 *                                   its result carried more than one
 *                                   announcement, so it announced none
 *   `run-announced-none`            a command WAS read as a front-door run and
 *                                   its result carried no announcement at all
 *   `nothing-announced`             no command in this session was read as a
 *                                   run of the front door — the ONE state that
 *                                   sentence is true of
 *
 * The last five used to share `nothing-announced`'s sentence, a positive claim
 * about COMMANDS that was true of exactly one of them; `no-window` used to
 * share `outside-window`'s, telling the operator their announcement predated a
 * Skill call it had in fact followed.
 */
export type GateEvidenceReason =
  | "not-managed"
  | "declaration-unreadable"
  | "receipt-found"
  | "session-id-missing"
  | "store-unreadable"
  | "no-receipt"
  | "wrong-subject"
  | "foreign-root"
  | "not-vouched"
  | "outside-window"
  | "between-windows"
  | "no-window"
  | "run-errored"
  | "run-unresolved"
  | "announcement-tampered"
  | "announcement-door-stamp"
  | "announcement-unreadable"
  | "announcement-foreign-store"
  | "announcement-unbound"
  | "announcement-variable-target"
  | "run-announced-many"
  | "run-announced-none"
  | "nothing-announced"
  | "gate-failed"
  | "outcome-pending"
  | "outcome-unreadable";

export interface GateEvidence {
  /** False ONLY when the leg applies and is not satisfied. */
  ok: boolean;
  /** True when the target is toolkit-managed, so the leg applies at all. */
  applies: boolean;
  reason: GateEvidenceReason;
  /** This session's receipt directory under the target, or null when unnamable. */
  store: string | null;
  /** Files in that directory the store's reader skipped as unreadable or malformed. */
  skipped: number;
  /**
   * On `not-vouched`: the checkout that took the window this receipt fell in.
   * Named in the refusal so the operator is told WHICH run their gate is being
   * credited to. Null on every other reason — each runless state carries its
   * own name (see `GateEvidenceReason`) rather than a null here.
   */
  claimant: string | null;
  /**
   * On `wrong-subject`: the skill the receipt that IS there names.
   * On `foreign-root`: the checkout that receipt was written for.
   *
   * Kept apart from `claimant` on purpose: both name "the other thing", but a
   * window's claimant and a misfiled receipt's own subject are different facts,
   * and one field holding either would make every reader ask which it holds.
   */
  named: string | null;
  /**
   * Every announced receipt FILE this session's transcript named that no longer
   * hashes to the digest its own announcement carried.
   *
   * Carried on EVERY verdict, `ok: true` included, and that is the point
   * (M_85e846 review round 3). A tamper detected alongside a genuine in-window
   * announcement for the same checkout does not refuse — the gate really did
   * run — but the signal was being thrown away with the permit, so a receipt
   * rewritten under its own announcement was detected and never mentioned.
   * Empty on every verdict reached before the announcements are read.
   */
  tampered: string[];
  /**
   * On `wrong-subject`: EVERY distinct other-skill subject this store holds a
   * gate receipt for, and how many receipts that is. `named` is the first of
   * them, kept because it is what the one-receipt sentence says.
   *
   * Carried out of the verdict rather than re-derived by the renderer: the
   * sentence and the verdict must be counting the same read of the same
   * directory, or the refusal is quoting a number nothing decided anything on.
   */
  namedAll: string[];
  namedCount: number;
  /**
   * How many announcements were dropped for the CAUSE the reason names — the
   * quantity `announcement-foreign-store` and its siblings were asserting
   * without measuring. 0 for every reason that is not a drop.
   */
  droppedCount: number;
  /** On `announcement-door-stamp`: the words naming the stamped and the installed door, one per dropped receipt. */
  stampDetail?: string;
}

// ---------------------------------------------------------------------------
// Vouching (STE-614, Requirement item 2).
//
// A receipt is a FILE, and any Bash call can write one. So the store on its own
// proves nothing about which checkout a gate ran for — it proves only that
// something wrote a file there. What places the run is the transcript: a
// non-error Skill `tool_use` for the same skill VOUCHES for the receipts
// written after it.
//
// One run, one checkout. Each such call opens a window running from its own
// transcript timestamp to the next Skill call for that skill (or to the end of
// the transcript), and within a window only the FIRST checkout to be written
// is vouched for. A second root minted in the same window is a receipt with no
// gate behind it, and a receipt older than every call is a receipt nothing ran
// for. A call the transcript gives no parseable timestamp to opens no window,
// so it vouches for nothing: a window with no start is not a bound at all.
// ---------------------------------------------------------------------------

/**
 * One vouching window, in epoch milliseconds AND in transcript lines.
 *
 * Both halves ship because both are read: the wall-clock bounds place a receipt
 * FILE, and the line bounds place an ANNOUNCEMENT, which is what actually
 * decides the claim (a timestamp inside a file is written by whoever wrote the
 * file; a transcript line number is not).
 */
export interface VouchWindow {
  start: number;
  /** `Infinity` for the window the end of the transcript closes. */
  end: number;
  /** Transcript line the vouching Skill call sits on. */
  startLine: number;
  /** Transcript line the next Skill call sits on, or `Infinity`. */
  endLine: number;
}

/** What the transcript leg hands the receipt leg so it can place a receipt. */
export interface VouchContext {
  /** Every window this session's non-error Skill calls for the subject opened. */
  windows: readonly VouchWindow[];
  /**
   * Every `dpt-receipt:` announcement the transcript carries, in transcript
   * order. A receipt counts only when its own announcement is here and the file
   * still hashes to the announced digest, and the order that decides which root
   * a window vouched for is THIS order — not `createdAt`, which is a field
   * inside the file whoever wrote it chose. Measured before the fix: a
   * hand-written receipt for an ungated checkout, stamped one millisecond
   * earlier than the genuine one, took the window and its commit was permitted.
   */
  announcements?: readonly ReceiptAnnouncement[];
  /**
   * Every result the transcript leg READ as a front-door run and kept nothing
   * from, because it did not carry exactly one `dpt-receipt:` line.
   *
   * Without this the leg sees only an empty `announcements` and cannot tell
   * "no command in this session was read as a run of the front door" — a claim
   * about COMMANDS — from "a command was read, and its OUTPUT failed the
   * rule". Those are different things to fix, and a count cannot separate them.
   */
  misreadRuns?: readonly AnnouncementMisread[];
  /**
   * Every front-door run the transcript leg read that left NO readable result
   * at all — errored, or with no result written yet (see `IncompleteRun`).
   *
   * The third thing an empty `announcements` can mean, and the one that has no
   * output to count: a misread run failed the one-line rule, an incomplete run
   * never produced a line to fail it. Without this the leg fell through to
   * "no command in this session was read as a run of the front door", which is
   * false of a session where the operator watched the mint run and interrupted
   * it — the COMMON path here, since the front door has five named exit-1
   * refusals of its own.
   */
  incompleteRuns?: readonly IncompleteRun[];
  /** STE-893 — the first non-plain construct of each front-door call the transcript leg saw but could not read. */
  nonPlain?: readonly string[];
  /**
   * STE-825 — every `dpt-gate-outcome:` announcement the transcript carries, in
   * transcript order. NEVER mixed into `announcements`, which decide vouching:
   * these only decide which outcome files count. Absent ⇒ no outcome counts.
   */
  outcomes?: readonly ReceiptAnnouncement[];
  /**
   * Every OTHER checkout this session could have minted a receipt in — the
   * session's own root and the command's other targets. A window is claimed by
   * the earliest receipt written in it across all of them, so without the peers
   * a second checkout minted by hand would look like the first.
   */
  peerRoots: readonly string[];
}

/** A receipt's own announcement, as the front door printed it (STE-614 review). */
export interface ReceiptAnnouncement {
  path: string;
  digest: string;
  /** Transcript line — the ordering key no file content can forge. */
  line: number;
  /** STE-825 — set on an outcome-verb call that counts for nothing: no result yet, or one that was not read. */
  unread?: "pending" | "unreadable";
  /** STE-926 — the Bash command whose result carried this line, when the session library recorded it. */
  command?: string;
  /** STE-926 — the directory the transcript recorded that command running in. */
  cwd?: string;
}

/**
 * A result read as a front-door run that announced nothing — structurally the
 * same shape `templates/hooks/_lib/session.ts` declares, for the same reason
 * every other shape here is declared twice: that file carries no relative
 * import and the two meet as values.
 */
export interface AnnouncementMisread {
  /** How many `dpt-receipt:` lines the result carried — anything but 1. */
  count: number;
  /** Transcript line the result sits on. */
  line: number;
  /** The run's command, so another gate's run never explains this gate's miss. */
  command?: string;
}

/**
 * A front-door run that left no readable result at all — structurally the same
 * shape `templates/hooks/_lib/session.ts` declares, for the reason every other
 * shape here is declared twice: that file carries no relative import and the
 * two meet as values.
 */
export interface IncompleteRun {
  /** `errored` — the call came back `is_error`. `unresolved` — no result yet. */
  outcome: "errored" | "unresolved";
  /** Transcript line: the result's for `errored`, the call's for `unresolved`. */
  line: number;
  /** The run's command, when the session library recorded it (STE-650). */
  command?: string;
}

/**
 * The checkout an announced receipt path belongs to, or null when the path is
 * not a receipt of THIS session's store.
 *
 * The candidate root is walked up from the announced file and then CHECKED by
 * asking `receiptsDir` what that root's store would be: the store's own
 * composer decides, so this module still spells no path of its own and the
 * check follows the store if it ever moves.
 */
function announcedRoot(path: string, sessionId: string): string | null {
  const dir = dirname(resolve(path));
  const root = dirname(dirname(dirname(dirname(dir))));
  return receiptsDir(root, sessionId) === dir ? realOrSelf(root) : null;
}

/** Whether the command spells the plugin-root variable anywhere. */
function usesPluginRootVar(command: string): boolean {
  for (let j = command.indexOf("$"); j >= 0; j = command.indexOf("$", j + 1)) if (pluginRootVarAt(command, j) !== null) return true;
  return false;
}

/** The manifest version of the plugin install at `root`, or null. */
function manifestVersion(root: string): string | null {
  try {
    const v = JSON.parse(readFileSync(join(root, ".claude-plugin", "plugin.json"), "utf-8"))?.version;
    return typeof v === "string" ? v : null;
  } catch {
    return null;
  }
}

/**
 * STE-971 — the root of a door named for an untrusted `dev-process-toolkit` install, read from the path text
 * alone (the folder or its manifest may be gone), or null when the module is trusted or names no such door.
 */
function untrustedDoorRoot(module: string): string | null {
  const suffix = "/adapters/_shared/src/gate_receipt.ts";
  if (!module.startsWith("/") || !module.endsWith(suffix) || isFrontDoor(module)) return null;
  const root = module.slice(0, -suffix.length);
  return root.split("/").includes("dev-process-toolkit") || untrustedSpelling(module) !== null ? root : null;
}

/** STE-971 — the words for a door named in a spelling that is not trusted, with the real door path; null for any other door. */
function spellingWords(module: string): string | null {
  const sp = untrustedSpelling(module);
  if (sp === null) return null;
  const what = sp.kind === "climbDoor" ? "a `..` that leaves a trusted root" : sp.kind === "caseDoor" ? "a spelling that differs from the trusted one only in letter case" : "a link to the door";
  return `the door was named as ${module}, ${what}: this path is not a trusted spelling, though it reaches the installed door; the real door path is ${sp.real}`;
}

/** The manifest version at `root` when it is a strict `X.Y.Z`, else "unknown". */
function strictManifestVersion(root: string): string {
  const v = manifestVersion(root);
  return v !== null && /^\d+\.\d+\.\d+$/.test(v) ? v : "unknown";
}

/** Marks a stamp detail that names an untrusted door, so the remedy can say to restart the session. */
const UNTRUSTED_DOOR_MARK = "which no trusted install matches";

/** Marks a stamp detail for an unstamped receipt written by a trusted door of another version, so the remedy can say to start a new session. */
const OLDER_DOOR_MARK = "which writes no stamp";

/**
 * STE-971 — a call written with the plugin-root variable is expanded to the hook's root by the reader, though the
 * shell may have run another root: the stamp counts when it matches ANY trusted root.
 */
function variableFormDisagrees(stamp: { version?: unknown; sha256?: unknown } | undefined, stampedWords: string): string | null {
  const roots = [...new Set(TRUSTED_ROOT_SPELLINGS.map((r) => realpathOr(r)))];
  const doorOf = (r: string) => join(r, "adapters", "_shared", "src", "gate_receipt.ts");
  const own = `the hooks' version ${manifestVersion(OWN_PLUGIN_ROOT) ?? "unknown"} at ${OWN_PLUGIN_ROOT}`;
  if (typeof stamp !== "object" || stamp === null) {
    const older = roots.filter((r) => {
      try {
        return !readFileSync(doorOf(r), "utf-8").includes("doorStamp()");
      } catch {
        return false;
      }
    });
    const names = older.map((r) => `version ${manifestVersion(r) ?? "unknown"} at ${r}`).join(", ");
    return `the receipt carries no stamp, the plugin-root variable named the door of an older install than ${own}${names === "" ? "" : ` (older installs: ${names})`}, and an older door cannot stamp`;
  }
  for (const r of roots) {
    try {
      if ((stamp.version ?? null) === manifestVersion(r) && stamp.sha256 === receiptDigest(readFileSync(doorOf(r)))) return null;
    } catch {
      continue;
    }
  }
  return `the receipt carries ${stampedWords}, ${UNTRUSTED_DOOR_MARK} (${own}), so the door that wrote it is untrusted`;
}

/**
 * STE-971 — an outcome call that was not counted, read for the door it named: the words naming an untrusted
 * door (its version and root) or an older trusted one, or null when it names neither (or no door at all).
 */
function outcomeDoorDetail(command: string): string | null {
  // No join here: shellInvocations already reads a backslash-newline as bash does.
  let invocations: ReturnType<typeof shellInvocations>;
  try {
    invocations = shellInvocations(command, process.cwd());
  } catch {
    return null;
  }
  const suffix = "/adapters/_shared/src/gate_receipt.ts";
  for (const { argv } of invocations) {
    if (!argv0Is(argv[0], "bun")) continue;
    let at = 1;
    while (argv[at]?.startsWith("-")) at++;
    if (argv[at] === "run") {
      at++;
      while (argv[at]?.startsWith("-")) at++;
    }
    const module = argv[at];
    if (module === undefined || !module.startsWith("/") || !module.endsWith(suffix) || argv[at + 1] !== "outcome") continue;
    const spelled = spellingWords(module);
    if (spelled !== null) return `the outcome call named a door in a spelling that is not trusted (${spelled}), so the door that ran it is untrusted`;
    const untrusted = untrustedDoorRoot(module);
    if (untrusted !== null) {
      return `the outcome call named a door ${UNTRUSTED_DOOR_MARK} (the hooks' version ${strictManifestVersion(OWN_PLUGIN_ROOT)} at ${OWN_PLUGIN_ROOT}; the door's version ${strictManifestVersion(untrusted)} at ${untrusted}), so the door that ran it is untrusted`;
    }
    const root = module.slice(0, -suffix.length);
    if (realpathOr(root) !== realpathOr(OWN_PLUGIN_ROOT)) {
      let cannotStamp = false;
      try {
        cannotStamp = !readFileSync(module, "utf-8").includes("doorStamp()");
      } catch {
        cannotStamp = false;
      }
      if (!cannotStamp) continue;
      return `the outcome call named the door of version ${strictManifestVersion(root)} at ${root}, ${OLDER_DOOR_MARK} (the hooks are version ${manifestVersion(OWN_PLUGIN_ROOT) ?? "unknown"} at ${OWN_PLUGIN_ROOT})`;
    }
  }
  return null;
}

/**
 * STE-971 — whether a receipt's stamp disagrees with the installed door its call named, read now:
 * `door.version` against that root's manifest version, `door.sha256` against that door file's digest
 * (`gate_receipt.ts` only, not the modules it imports). A receipt with no stamp disagrees; a call that names
 * no readable door is not judged here. Returns the words naming both stamps, or null when they agree.
 */
function doorStampDisagrees(bytes: Buffer, rawCommand: string | undefined, cwd?: string): string | null {
  if (rawCommand === undefined) return null;
  const command = joinContinuations(rawCommand);
  let named: { module: string; args: string[] } | null = spelledBunInvocation(command) ?? cdBunInvocation(command);
  let viaVar = usesPluginRootVar(command);
  if (named === null) {
    // A compound call: the door is the one the counted call segment names. No nameable door never agrees.
    const call = frontDoorCalls(command, cwd, true)[0];
    if (call === undefined) return "the receipt's call names no door that can be read, so its stamp cannot be compared with an installed door";
    named = { module: call.module, args: [] };
    viaVar = call.viaVar;
  }
  const suffix = "/adapters/_shared/src/gate_receipt.ts";
  if (!named.module.endsWith(suffix)) return null;
  let stamp: { version?: unknown; sha256?: unknown } | undefined;
  try {
    stamp = JSON.parse(bytes.toString("utf-8"))?.evidence?.door;
  } catch {
    return null;
  }
  const stampedWords = typeof stamp === "object" && stamp !== null
    ? `version ${String(stamp.version ?? "unknown")}, sha256 ${String(stamp.sha256)}`
    : "no stamp";
  if (viaVar) return variableFormDisagrees(stamp, stampedWords);
  const spelled = spellingWords(named.module);
  if (spelled !== null) return `the receipt carries ${stampedWords}, and ${spelled}, so the door that wrote it is untrusted`;
  const untrusted = untrustedDoorRoot(named.module);
  if (untrusted !== null) {
    return `the receipt carries ${stampedWords}, ${UNTRUSTED_DOOR_MARK} (the hooks' version ${strictManifestVersion(OWN_PLUGIN_ROOT)} at ${OWN_PLUGIN_ROOT}; the door's version ${strictManifestVersion(untrusted)} at ${untrusted}), so the door that wrote it is untrusted`;
  }
  const root = named.module.slice(0, -suffix.length);
  let version: string | null = null;
  try {
    const v = JSON.parse(readFileSync(join(root, ".claude-plugin", "plugin.json"), "utf-8"))?.version;
    if (typeof v === "string") version = v;
  } catch {
    version = null;
  }
  let sha: string;
  try {
    sha = receiptDigest(readFileSync(named.module));
  } catch {
    return `the receipt carries ${stampedWords}, and the door ${named.module} could not be read`;
  }
  const agrees = typeof stamp === "object" && stamp !== null && (stamp.version ?? null) === version && stamp.sha256 === sha;
  if (!agrees && !(typeof stamp === "object" && stamp !== null) && realpathOr(root) !== realpathOr(OWN_PLUGIN_ROOT)) {
    return `the receipt carries no stamp: the hooks are version ${manifestVersion(OWN_PLUGIN_ROOT) ?? "unknown"} at ${OWN_PLUGIN_ROOT}, but the door that ran was version ${version ?? "unknown"} at ${root}, ${OLDER_DOOR_MARK} (installed door sha256 ${sha})`;
  }
  return agrees
    ? null
    : `the receipt carries ${stampedWords}, but the installed door ${named.module} is version ${version ?? "unknown"}, sha256 ${sha}`;
}

/**
 * Why one announcement did not survive the filter — a VALUE, recorded where the
 * drop happens.
 *
 * Each name is one of `announcedRoots`'s three rejections. They used to be
 * bare `continue`s, so the only trace a drop left was the output being shorter
 * than the input, and the caller had nothing to read but `announced.length`.
 */
type AnnouncementDrop = "tampered" | "door-stamp" | "unreadable" | "foreign-store" | "unbound" | "unbound-variable";

/** One announcement that survived; `subject` is the gate its receipt records. */
interface AnnouncedReceipt {
  root: string;
  line: number;
  digest: string;
  path: string;
  subject: unknown;
}

/** The gate a receipt's bytes record; null when they can't be parsed. */
function recordedSubject(bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString("utf-8"))?.subject ?? null;
  } catch {
    return null;
  }
}

/** One announcement that was rejected; `command` is the call that printed it, when recorded. */
interface DroppedAnnouncement {
  drop: AnnouncementDrop;
  line: number;
  path: string;
  command?: string;
  detail?: string;
}

/** What `announcedRoots` measured: what survived, and why the rest did not. */
interface AnnouncedReading {
  /** The roots this session announced a still-intact receipt for, in order. */
  kept: AnnouncedReceipt[];
  /**
   * One entry per announcement the filter rejected, with its cause AND the
   * file it named. The path is carried because a report that says a receipt
   * was rewritten and does not say WHICH sends the operator to a directory of
   * receipts with no way to tell them apart.
   */
  dropped: DroppedAnnouncement[];
}

/**
 * The roots this session ANNOUNCED a still-intact receipt for, in transcript
 * order — AND, for every announcement that did not make it, the reason it did
 * not. A file rewritten after its announcement no longer hashes to the
 * announced digest and stops counting, exactly as the sibling tracker-write
 * gate reads its own receipts; what is new is that it stops counting OUT LOUD.
 */
function announcedRoots(
  announcements: readonly ReceiptAnnouncement[],
  sessionId: string,
): AnnouncedReading {
  const kept: AnnouncedReceipt[] = [];
  const dropped: DroppedAnnouncement[] = [];
  for (const a of announcements) {
    const root = announcedRoot(a.path, sessionId);
    if (root === null) {
      dropped.push({ drop: "foreign-store", line: a.line, path: a.path, command: a.command });
      continue;
    }
    let bytes: Buffer;
    try {
      bytes = readFileSync(resolve(a.path));
    } catch {
      dropped.push({ drop: "unreadable", line: a.line, path: a.path, command: a.command });
      continue;
    }
    if (receiptDigest(bytes) !== a.digest) {
      dropped.push({ drop: "tampered", line: a.line, path: a.path, command: a.command });
      continue;
    }
    const stampDetail = doorStampDisagrees(bytes, a.command, a.cwd);
    if (stampDetail !== null) {
      dropped.push({ drop: "door-stamp", line: a.line, path: a.path, command: a.command, detail: stampDetail });
      continue;
    }
    // STE-926: a line in the result of a non-plain command may have been printed beside the call.
    const bound = a.command === undefined ? null : receiptTargetRoots(a.command, a.cwd);
    if (bound !== null && !bound.has(root)) {
      const drop = a.command !== undefined && targetsOnlyVariable(a.command, a.cwd) ? "unbound-variable" : "unbound";
      dropped.push({ drop, line: a.line, path: a.path, command: a.command });
      continue;
    }
    kept.push({ root, line: a.line, digest: a.digest, path: resolve(a.path), subject: recordedSubject(bytes) });
  }
  return {
    kept: kept.sort((x, y) => x.line - y.line),
    dropped: dropped.sort((x, y) => x.line - y.line),
  };
}

/** One valid gate receipt, reduced to the two facts vouching asks about. */
interface GateReceiptRecord {
  /** The realpath of the checkout it names, which is its own store's root. */
  root: string;
  /** `createdAt` in epoch ms; `NaN` when the envelope's stamp is unreadable. */
  at: number;
}

/**
 * What ONE checkout's store holds for this session, read once and split into
 * the states the refusal has to tell apart.
 *
 * The near misses are carried out rather than dropped. A store holding a gate
 * receipt for another skill, or one whose `root` names a different checkout,
 * is not the same fact as a store holding nothing — and an operator told "no
 * receipt" about a directory with a receipt in it looks for the wrong thing.
 */
interface StoreReading {
  /** Gate receipts for `subject` naming THIS checkout: the ones that count. */
  records: GateReceiptRecord[];
  /** The subject of a gate receipt for this checkout under ANOTHER skill. */
  otherSubject: string | null;
  /**
   * EVERY other-skill subject this store holds a gate receipt for, distinct and
   * in the order first seen, and how many receipts that is.
   *
   * `otherSubject` alone is `??=` — the FIRST of however many — and the refusal
   * built on it said "the only gate receipt this session holds", a singularity
   * claim about a set nothing had counted (M_85e846 review round 3). The count
   * is of RECEIPTS and the list is of SUBJECTS, because two receipts can name
   * one skill and "the only receipt" would still be false.
   */
  otherSubjects: string[];
  otherCount: number;
  /** The checkout a gate receipt for `subject` in this store was written FOR. */
  foreignRoot: string | null;
  /** Files in the directory the store's reader skipped as unreadable or malformed. */
  skipped: number;
  /** False for an unreadable or unnamable store — never an exception. */
  readable: boolean;
}

const UNREADABLE_STORE: StoreReading = {
  records: [],
  otherSubject: null,
  otherSubjects: [],
  otherCount: 0,
  foreignRoot: null,
  skipped: 0,
  readable: false,
};

/**
 * Read `root`'s store for `subject` and classify what it holds.
 *
 * NEVER THROWS: this runs inside a PreToolUse guard, and a guard that throws
 * decides nothing. An unreadable or unnamable store comes back
 * `readable: false`.
 */
function readGateStore(root: string, subject: string, sessionId: string): StoreReading {
  let read: ReturnType<typeof readSessionReceipts>;
  try {
    read = readSessionReceipts(root, sessionId);
  } catch {
    return UNREADABLE_STORE;
  }
  const real = realOrSelf(root);
  const out: StoreReading = {
    records: [],
    otherSubject: null,
    otherSubjects: [],
    otherCount: 0,
    foreignRoot: null,
    skipped: read.skipped,
    readable: true,
  };
  for (const r of read.receipts) {
    // The session is asked again here although the store's reader keys on it
    // twice over (the directory it opened, and the envelope's own field):
    // "whose session" is half of what makes a receipt valid, and this module
    // owns that verdict.
    if (r.kind !== GATE_RECEIPT_KIND || r.sessionId !== sessionId) continue;
    if (typeof r.root !== "string") continue;
    // By REALPATH on both sides, for the reason `checkoutRootOf` realpaths when
    // writing: the same checkout reached through a symlink is ONE checkout. It
    // is compared at all because a receipt file can be copied or a tree
    // relocated, and a receipt whose `root` names somewhere else is evidence
    // about somewhere else.
    const here = realOrSelf(r.root) === real;
    if (r.subject !== subject) {
      if (here && typeof r.subject === "string") {
        out.otherSubject ??= r.subject;
        out.otherCount += 1;
        if (!out.otherSubjects.includes(r.subject)) out.otherSubjects.push(r.subject);
      }
      continue;
    }
    if (here) out.records.push({ root: real, at: Date.parse(String(r.createdAt)) });
    else out.foreignRoot ??= realOrSelf(r.root);
  }
  return out;
}

/**
 * True when `<root>/CLAUDE.md` EXISTS but cannot be read — the one state
 * `isToolkitManaged` cannot tell apart from an unmanaged tree. Only a path with
 * no directory entry at all (`ENOENT` from `lstat`) is ordinary unmanaged; any
 * other `lstat` failure, a symlink loop, and a dangling link are all a
 * declaration that exists and cannot be read. Never throws.
 */
function declarationUnreadable(root: string): boolean {
  const path = join(root, "CLAUDE.md");
  try {
    lstatSync(path);
  } catch (e) {
    return (e as { code?: unknown }).code !== "ENOENT";
  }
  try {
    readFileSync(path, "utf-8");
    return false;
  } catch {
    return true;
  }
}

/**
 * Is there, in `root`'s store, a receipt of THIS session recording that
 * `subject` ran against THIS checkout?
 *
 * `subject` is the full skill name (`dev-process-toolkit:gate-check`), compared
 * against the receipt's own `subject` field — the value `gateSubject` wrote.
 *
 * ONE rule, read as named legs in order: does it apply at all (`not-managed`),
 * can the store be found (`session-id-missing`, `store-unreadable`), does it
 * hold the right receipt (`no-receipt`, `wrong-subject`, `foreign-root`), and
 * does a gate run in this session account for it (`not-vouched` when another
 * checkout took the window, and one of the seven runless names when nothing
 * places it — see `GateEvidenceReason` for the full set and why each is its
 * own value).
 *
 * NEVER THROWS. An unreadable store, a path-unsafe session id, a `root` that has
 * since vanished: each is a `false` with a reason, not an exception. A
 * PreToolUse guard that throws decides nothing, which is an unexplained
 * interruption rather than a verdict.
 */
export function gateReceiptEvidence(
  subject: string,
  root: string,
  sessionId: string | undefined,
  vouch?: VouchContext,
): GateEvidence {
  const blank = {
    store: null,
    skipped: 0,
    claimant: null,
    named: null,
    tampered: [] as string[],
    namedAll: [] as string[],
    namedCount: 0,
    droppedCount: 0,
  };
  // A CLAUDE.md that EXISTS and cannot be read is not evidence of an unmanaged
  // checkout: `isToolkitManaged` folds every read error into "not managed", and
  // read that way an unreadable declaration waved the write through on no
  // evidence at all (STE-616 AC-STE-616.13). Refused by name instead; an absent
  // CLAUDE.md, or a readable one with no toolkit signal, stays unmanaged.
  if (declarationUnreadable(root)) {
    return { ok: false, applies: true, reason: "declaration-unreadable", ...blank };
  }
  if (!isToolkitManaged(root)) {
    return { ok: true, applies: false, reason: "not-managed", ...blank };
  }
  if (sessionId === undefined || sessionId === "") {
    return { ok: false, applies: true, reason: "session-id-missing", ...blank };
  }
  let storeDir: string;
  try {
    storeDir = receiptsDir(root, sessionId);
  } catch {
    // A session id the store refuses to spell as a directory segment.
    return { ok: false, applies: true, reason: "store-unreadable", ...blank };
  }
  const held = readGateStore(root, subject, sessionId);
  const here = {
    applies: true as const,
    store: storeDir,
    skipped: held.skipped,
    tampered: [] as string[],
    namedAll: held.otherSubjects,
    namedCount: held.otherCount,
    droppedCount: 0,
  };
  if (!held.readable) {
    return { ok: false, reason: "store-unreadable", claimant: null, named: null, ...here };
  }
  if (held.records.length === 0) {
    // The three ways the store holds no receipt FOR THIS CHECKOUT, told apart:
    // a receipt written for somewhere else, a receipt for another gate, or
    // nothing (which includes every file the reader skipped and counted).
    if (held.foreignRoot !== null) {
      return { ok: false, reason: "foreign-root", claimant: null, named: held.foreignRoot, ...here };
    }
    if (held.otherSubject !== null) {
      return { ok: false, reason: "wrong-subject", claimant: null, named: held.otherSubject, ...here };
    }
    return { ok: false, reason: "no-receipt", claimant: null, named: null, ...here };
  }
  /**
   * The PERMIT, carrying whatever was detected on the way to it.
   *
   * A function rather than a constant because the permit is not the end of what
   * there is to say: a forgery detected alongside a genuine vouch rides out on
   * `tampered` instead of dying with the `return` (M_85e846 review round 3).
   */
  const vouched = (tampered: string[] = []): GateEvidence => ({
    ok: true,
    reason: "receipt-found",
    claimant: null,
    named: null,
    ...here,
    tampered,
  });
  if (vouch === undefined) {
    // No transcript to place the receipt against — the pre-vouching reading,
    // kept for callers that hold no session (and for the fail-open leg).
    return vouched();
  }

  // Every receipt this session could have written anywhere the guard can see,
  // so "the FIRST root written in this window" is answered against all of them
  // rather than against the one store that happens to be under grading.
  const real = realOrSelf(root);
  const all = [...held.records];
  const seen = new Set<string>([real]);
  for (const peer of vouch.peerRoots) {
    const p = realOrSelf(peer);
    if (seen.has(p)) continue;
    seen.add(p);
    all.push(...readGateStore(peer, subject, sessionId).records);
  }

  // `all` is read for its side conditions only; the CLAIM is decided by the
  // announcements, because a store's contents are writable by any Bash call.
  void all;
  const reading = announcedRoots(vouch.announcements ?? [], sessionId);
  // A gate's run vouches for that gate only, so another gate's announcement
  // neither opens a window here nor claims one.
  const announced = reading.kept.filter((a) => a.subject === subject);
  // EVERY detected rewrite, kept for the verdict to carry out whichever branch
  // it leaves by. Read from the drop that recorded it, so it says which FILE.
  const tampered = reading.dropped.filter((d) => d.drop === "tampered").map((d) => d.path);
  let claimant: string | null = null;
  // STE-825 — the PERMIT and the GRADE read different sets. A window vouches
  // when its FIRST announcement is this checkout; that alone decides whether
  // the gate ran here at all. The runs whose outcomes are graded are every run
  // announced for this checkout anywhere in the transcript, whatever window it
  // sits in — a window another checkout opened still holds this checkout's
  // later runs, and their `pass` or `fail` is the newest word on it.
  const ours = reading.kept.filter((a) => a.root === real);
  let vouching = false;
  for (const window of vouch.windows) {
    const inside = announced.filter(
      (a) => a.line >= window.startLine && a.line < window.endLine,
    );
    if (inside.length === 0) continue;
    const first = inside[0]!;
    if (first.root === real) {
      vouching = true;
      continue;
    }
    if (claimant === null) claimant = first.root;
  }
  if (vouching) {
    // STE-825 — the NEWEST counted `gate-outcome` decides: `fail` refuses,
    // `pass` admits. An outcome counts only when ANNOUNCED and intact, and
    // counted outcomes are ordered by their announcements in the transcript,
    // never by the store. A run with no counted outcome never changes the
    // verdict, and when none counts the vouch permits as before.
    // STE-825 — outcomes OFF (or absent) for this checkout: a run receipt carries
    // the reuse-key field (its digest null when uncomputable) exactly when the
    // switch read on. The switch is read from the NEWEST run of this checkout, so
    // one run with the field earlier in the session does not keep outcomes graded
    // after they are switched off; when the newest run's receipt has no key
    // field, no outcome, pending or unreadable call is graded.
    const newestRun = ours.reduce<(typeof ours)[number] | undefined>(
      (newest, a) => (newest === undefined || a.line > newest.line ? a : newest),
      undefined,
    );
    const outcomesOn = newestRun !== undefined && receiptCarriesKey(newestRun.path);
    const verdict = outcomesOn ? announcedVerdict(vouch.outcomes ?? [], sessionId, subject, real, ours) : null;
    if (verdict !== null && verdict.decision === "fail") {
      return { ok: false, reason: "gate-failed", claimant: null, named: verdict.run, ...here, tampered };
    }
    // STE-825 — an older verdict never decides past an outcome call that has
    // no result yet, or one that was not counted.
    if (verdict !== null && (verdict.decision === "pending" || verdict.decision === "unreadable")) {
      const reason = verdict.decision === "pending" ? "outcome-pending" : "outcome-unreadable";
      return { ok: false, reason, claimant: null, named: null, ...here, tampered, ...(verdict.detail === undefined ? {} : { stampDetail: verdict.detail }) };
    }
    // PERMITTED — and the tamper goes with it rather than being discarded
    // here, which is the whole of HIGH-3. Refusing would be a false positive:
    // a genuine announcement vouches for this checkout, so the gate
    // demonstrably ran against it.
    return vouched(tampered);
  }
  // Eight states, eight names, each decided HERE by the VALUE that produced it
  // — never by `announced.length`, which is a post-filter count and so cannot
  // say why the filter emptied. Reading a cause off a count is the same mistake
  // as reconstructing one from a string.
  if (claimant !== null) {
    return { ok: false, reason: "not-vouched", claimant, named: null, ...here, tampered };
  }
  const miss = (reason: GateEvidenceReason, droppedCount = 0): GateEvidence => ({
    ok: false,
    reason,
    claimant: null,
    named: null,
    ...here,
    tampered,
    droppedCount,
  });
  // Another gate's run that went wrong says nothing about this gate: its reason
  // would end the wait for this gate's own result.
  const ownOrUnknown = (r: { command?: string }): boolean => r.command === undefined || !runsOnlyAnotherGate(r.command, subject);
  const dropped = reading.dropped.filter(ownOrUnknown);
  /** How many announcements this exact drop accounts for — measured, not assumed. */
  const countOf = (drop: AnnouncementDrop): number =>
    dropped.filter((d) => d.drop === drop).length;
  if (announced.length > 0) {
    // An announcement SURVIVED and no window holds it. THREE different facts,
    // and the third used to be told as the first:
    //
    //   no windows at all      no standing Skill call could be placed in time,
    //                          so there is no order to compare against;
    //   before every window    it really does predate the first call — the one
    //                          state the order claim is TRUE of;
    //   in a HOLE              windows exist, the announcement came AFTER one
    //                          of them opened, and it still sits in none.
    //
    // The hole is ordinary: `lineBounds` in the transcript leg takes a line
    // from EVERY call while `windows` keeps only the standing, timed ones, so a
    // second /gate-check that gets interrupted CLOSES the first window without
    // opening a replacement. Told as `outside-window`, that state accused an
    // announcement of predating a call it had in fact followed.
    if (vouch.windows.length === 0) return miss("no-window");
    const firstStart = Math.min(...vouch.windows.map((w) => w.startLine));
    return miss(announced.some((a) => a.line >= firstStart) ? "between-windows" : "outside-window");
  }
  // Nothing survived. WHY is read from `dropped`, in the order the operator
  // needs to hear it: a DETECTED forgery first. A receipt rewritten after it
  // was announced is the one thing the digest binding exists to catch, and
  // folding it into "nothing ran" sends the operator to re-run the gate rather
  // than to the file that changed underneath them.
  const drops = new Set(dropped.map((d) => d.drop));
  if (drops.has("tampered")) return miss("announcement-tampered", countOf("tampered"));
  if (drops.has("door-stamp")) {
    return {
      ...miss("announcement-door-stamp", countOf("door-stamp")),
      stampDetail: dropped.filter((d) => d.drop === "door-stamp").map((d) => d.detail ?? "").join("; "),
    };
  }
  if (drops.has("unreadable")) return miss("announcement-unreadable", countOf("unreadable"));
  if (drops.has("foreign-store")) return miss("announcement-foreign-store", countOf("foreign-store"));
  if (drops.has("unbound")) return miss("announcement-unbound", countOf("unbound"));
  if (drops.has("unbound-variable")) return miss("announcement-variable-target", countOf("unbound-variable"));
  // No announcement reached the filter at all. Upstream, a result read as a
  // front-door run that did not carry exactly one line announced nothing — and
  // that is not the same session as one where no command was read as a run.
  const misreads = (vouch.misreadRuns ?? []).filter(ownOrUnknown);
  if (misreads.some((m) => m.count > 1)) return miss("run-announced-many");
  if (misreads.some((m) => m.count === 0)) return miss("run-announced-none");
  // And the two states with no output at all to have failed a rule: the run
  // errored, or the transcript has not answered it yet. Both are sessions in
  // which a command WAS read as a run of the front door, so neither may be
  // told with the one sentence that is true only when none was.
  const incomplete = (vouch.incompleteRuns ?? []).filter(ownOrUnknown);
  if (incomplete.some((r) => r.outcome === "errored")) return miss("run-errored");
  if (incomplete.some((r) => r.outcome === "unresolved")) return miss("run-unresolved");
  return miss("nothing-announced");
}

/**
 * STE-825 — the decision of the NEWEST counted outcome for this checkout's runs,
 * with the run it is for, or null when none counts. Never throws.
 *
 * An outcome counts only when its own `dpt-gate-outcome` announcement is in the
 * transcript AFTER its run's announcement, the file sits in this checkout's
 * store and still hashes to the announced digest, and it is a `gate-outcome`
 * record for `subject`. A `pass` must name one of `runs`; a `fail` counts
 * whichever run it names (its own outcome path stands in when that run is not
 * among `runs`), unless it was announced before that run's announcement. An
 * announced file of this checkout that is gone, rewritten or unparseable is an
 * `unreadable` outcome. A file in the store that no announcement names —
 * written by hand — counts for nothing.
 */
function announcedVerdict(
  outcomes: readonly ReceiptAnnouncement[],
  sessionId: string,
  subject: string,
  real: string,
  runs: ReadonlyArray<{ line: number; digest: string; path: string }>,
): { decision: string; run: string; detail?: string } | null {
  type Counted = { decision: string; run: string; line: number; detail?: string };
  let newest: Counted | null = null;
  const newer = (at: Counted | null, next: Counted): Counted => (at === null || next.line > at.line ? next : at);
  for (const o of outcomes) {
    if (o.unread !== undefined) {
      const named = o.unread === "unreadable" && o.command !== undefined ? outcomeDoorDetail(o.command) : null;
      newest = newer(newest, { decision: o.unread, run: "", line: o.line, ...(named === null ? {} : { detail: named }) });
      continue;
    }
    try {
      if (announcedRoot(o.path, sessionId) !== real) continue;
      let rec: { kind?: unknown; subject?: unknown; decision?: unknown; evidence?: { run?: unknown } };
      try {
        // An announced outcome file of this checkout that is gone, rewritten or
        // unparseable is an UNREADABLE outcome, never nothing.
        const bytes = readFileSync(resolve(o.path));
        if (receiptDigest(bytes) !== o.digest) throw new Error("rewritten");
        rec = JSON.parse(bytes.toString("utf-8"));
        // STE-971 — an outcome call through an older or untrusted door is not counted, and says which door.
        const detail = doorStampDisagrees(bytes, o.command, o.cwd);
        if (detail !== null) {
          newest = newer(newest, { decision: "unreadable", run: "", line: o.line, detail });
          continue;
        }
      } catch {
        newest = newer(newest, { decision: "unreadable", run: "", line: o.line });
        continue;
      }
      if (rec?.kind !== GATE_OUTCOME_KIND || rec.subject !== subject || typeof rec.decision !== "string") continue;
      const run = runs.find((r) => r.digest === rec.evidence?.run && r.line < o.line);
      // A `fail` counts whichever run it names; a `pass` only after a counted run.
      // A fail announced before its own run's announcement still never counts.
      if (run === undefined && (rec.decision !== "fail" || runs.some((r) => r.digest === rec.evidence?.run))) continue;
      newest = newer(newest, { decision: rec.decision, run: run?.path ?? o.path, line: o.line });
    } catch {
      continue;
    }
  }
  return newest === null ? null : { decision: newest.decision, run: newest.run, ...(newest.detail === undefined ? {} : { detail: newest.detail }) };
}

/** The two sentences a failed repository-scoped leg refuses with, and where. */
export interface GateEvidenceMiss {
  why: string;
  how: string;
  /** The checkout this miss is about, so a multi-root refusal can name them all. */
  root: string;
  /** STE-650 — the machine reason behind `why`, so a caller can tell lag from a finding. */
  reason?: string;
  /** STE-650 — a rewritten receipt was detected alongside this miss. */
  tampered?: boolean;
}

/** What each miss sentence is composed from: the verdict, plus the words for it. */
interface MissWords {
  /** The full skill name the leg demanded. */
  subject: string;
  /** The checkout being written to. */
  root: string;
  /** This session's receipt directory under it, or the root when unnamable. */
  where: string;
  /** `` ` N file(s) there were skipped…' ``, or empty. */
  skipped: string;
  /** `GateEvidence.claimant` / `GateEvidence.named`, for the legs that use them. */
  claimant: string | null;
  named: string | null;
  /**
   * The QUANTITIES the two plural-aware sentences were making up (M_85e846
   * review round 3). Both are OPTIONAL and both fall back to the one-item
   * reading, so a caller that composes words by hand — every pre-existing
   * suite does — renders exactly the sentence it rendered before.
   *
   * `namedAll` / `namedCount`: the distinct other-skill subjects this store
   * holds a gate receipt for, and how many receipts that is (`wrong-subject`).
   * `dropCount`: how many announcements were dropped for the reason being
   * refused with (`announcement-foreign-store`).
   */
  namedAll?: readonly string[];
  namedCount?: number;
  dropCount?: number;
  /** `announcement-door-stamp`: the stamped and installed versions and digests. */
  stampDetail?: string;
}

/** `a`, `a and b`, `a, b and c` — a list a person reads, not an array dump. */
function inWords(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]!}`;
}

/** The closing every "the gate did not run here" leg shares. */
const NOTHING_SHOWS = "so nothing shows the gate ran against that checkout.";

/**
 * The opening every "the receipt is there, no run accounts for it" leg shares.
 *
 * One spelling, so the seven runless sentences differ ONLY in the clause that
 * says what was measured — which is the half a reader has to tell apart.
 */
const UNVOUCHED = (w: MissWords): string =>
  `the ${w.subject} gate receipt under ${w.where} is not vouched for by any ` +
  `${w.subject} Skill call in this session: `;

/**
 * ONE sentence per named leg — the whole vocabulary of this refusal, in one
 * place. Each entry composes the clause that follows "this action writes to
 * <root>, a toolkit-managed checkout, and ".
 *
 * A table rather than a branch chain because the FR's rule is that each state
 * refuses BY NAME: with the reasons and the prose side by side, a state added
 * to `GateEvidenceReason` that nobody worded is a compile error rather than a
 * silent fall-through onto its neighbour's sentence.
 */
/**
 * Exported ONLY so a test can grade that each state refuses with its own
 * sentence; nothing reads it across a module boundary at runtime.
 */
export const MISS_PROSE_FOR_TEST = (): typeof MISS_PROSE => MISS_PROSE;

const MISS_PROSE: Readonly<
  Record<Exclude<GateEvidenceReason, "not-managed" | "receipt-found">, (w: MissWords) => string>
> = {
  // The declaration EXISTS and could not be read, so whether the checkout is
  // toolkit-managed is unknown — and unknown is refused, never read as
  // unmanaged. Mirrors the tracker-write guard's unreadable-declaration refusal.
  "declaration-unreadable": (w) =>
    `its declaration ${w.root}/CLAUDE.md exists but could not be read (unreadable), ` +
    `so whether that checkout is toolkit-managed is unknown and it is not read ` +
    `as unmanaged — fix the file's permissions so CLAUDE.md can be read.`,

  "session-id-missing": (w) =>
    `the hook payload carries no session_id — repository-scoped gate evidence ` +
    `is keyed by the session that produced it, so the ${w.subject} receipt for ` +
    `that checkout could not be looked up.`,

  "store-unreadable": (w) =>
    `its ${w.subject} gate receipt store under ${w.where} could not be read, ` +
    `${NOTHING_SHOWS}`,

  "no-receipt": (w) =>
    `this session holds no ${w.subject} gate receipt for it under ${w.where}, ` +
    `${NOTHING_SHOWS}${w.skipped}`,

  // The receipt(s) that ARE there name another gate. Saying "no receipt" would
  // send the operator to a directory that has one in it.
  //
  // "The only" is said ONLY where it was counted (M_85e846 review round 3):
  // `readGateStore` used to keep the FIRST other subject and nothing else, so
  // this sentence claimed singularity about a set the code never sized, and an
  // operator who had run /tdd AND /spec-review was told about one of them.
  "wrong-subject": (w) => {
    const others = w.namedAll ?? (w.named === null ? [] : [w.named]);
    const count = w.namedCount ?? others.length;
    return count > 1
      ? `the ${count} gate receipts this session holds for it under ${w.where} ` +
          `record ${inWords([...others])} — none of them ${w.subject} — ` +
          `${NOTHING_SHOWS}${w.skipped}`
      : `the only gate receipt this session holds for it under ${w.where} records ` +
          `${w.named}, not ${w.subject}, ${NOTHING_SHOWS}${w.skipped}`;
  },

  // A copied or relocated receipt: the file is in this store, but it was
  // written for somewhere else, and evidence about somewhere else is not
  // evidence about here.
  "foreign-root": (w) =>
    `the ${w.subject} gate receipt under ${w.where} was written for ` +
    `${w.named}, not for ${w.root}, ${NOTHING_SHOWS}${w.skipped}`,

  // The receipt EXISTS and names this checkout; what is missing is a gate run
  // in this session that accounts for it. CLAIMED: the run it would have to
  // belong to is already spoken for by another checkout. Reached only with a
  // claimant, because every runless state below carries its own name now.
  "not-vouched": (w) =>
    UNVOUCHED(w) +
    `the ${w.subject} run it would ` +
    `have to belong to already recorded ${w.claimant ?? "another checkout"}, ` +
    `and one gate run vouches for one checkout, ${NOTHING_SHOWS}`,

  // An announcement SURVIVED, windows exist, and it sits before the first of
  // them. The order claim below is only made HERE, where it was measured: a
  // window it could have fallen in exists, and it does not.
  "outside-window": (w) =>
    UNVOUCHED(w) +
    `it was written before the first ` +
    `${w.subject} Skill call in this session, ${NOTHING_SHOWS}`,

  // An announcement survived, windows exist, and it sits in a HOLE between two
  // of them: after one opened, before the next did, inside none. Its own
  // sentence because `outside-window`'s order claim is FALSE here — the
  // announcement came AFTER a Skill call, not before the first one — and the
  // hole is an ordinary shape: a second /gate-check that gets interrupted
  // contributes a line boundary that closes the previous window and, being
  // retired, opens no replacement.
  "between-windows": (w) =>
    UNVOUCHED(w) +
    `it was announced AFTER a ${w.subject} Skill call and BEFORE the next one, ` +
    `in a stretch of the transcript that no vouching window covers: the call ` +
    `that closed the previous window opened none of its own — it was retired ` +
    `by an error or a denial, or the transcript could not place it in time — ` +
    `${NOTHING_SHOWS}`,

  // An announcement survived and there is no window at all, because no standing
  // Skill call carries a stamp the transcript can place. Says THAT, and makes
  // no claim about order: an empty window list is the absence of anything to
  // compare against, not evidence that the receipt came first. Told as
  // `outside-window`, this state accused an announcement made AFTER the call of
  // predating it.
  "no-window": (w) =>
    UNVOUCHED(w) +
    `a receipt was announced, and no ${w.subject} Skill call in this session ` +
    `carries a timestamp the transcript can place it against, so no call ` +
    `opened a window for it to fall in, ${NOTHING_SHOWS}`,

  // THE TAMPER. A run announced a receipt and the file changed afterwards, so
  // the announcement no longer stands for what is on disk. Ranked ahead of the
  // other drops and never folded into "nothing ran": this is the one state the
  // digest binding exists to detect, and the remedy is to look at the file, not
  // to run the gate again.
  "announcement-tampered": (w) =>
    UNVOUCHED(w) +
    `a run in this session DID announce a receipt, and the announced file no ` +
    `longer hashes to the digest that run printed for it — it was rewritten ` +
    `after it was announced, so the announcement no longer stands for the ` +
    `bytes on disk, ${NOTHING_SHOWS}`,

  // STE-971: the stamp on the receipt disagrees with the installed door its call named.
  "announcement-door-stamp": (w) =>
    UNVOUCHED(w) +
    `a run in this session DID announce a receipt, and its door stamp disagrees with the installed door: ` +
    `${w.stampDetail ?? ""}, so that receipt was dropped, ${NOTHING_SHOWS}`,

  // The announced file is gone or unreadable, so there are no bytes to check
  // the announcement against. Not "nothing was announced": something was.
  "announcement-unreadable": (w) =>
    UNVOUCHED(w) +
    `a run in this session DID announce a receipt, and the file it named could ` +
    `not be read back, so its announcement could not be checked against any ` +
    `bytes, ${NOTHING_SHOWS}`,

  // The announced path is a receipt of a DIFFERENT session's store — reachable
  // whenever the minting session id and the hook payload's disagree. Evidence
  // filed for another session is not evidence about this one.
  //
  // Plural-aware for the same reason `wrong-subject` is: `announcedRoots`
  // pushes one `dropped` entry PER announcement, so "the only receipt a run in
  // this session announced" was a count the code had, declined to read, and
  // then asserted (M_85e846 review round 3).
  "announcement-foreign-store": (w) =>
    UNVOUCHED(w) +
    ((w.dropCount ?? 1) > 1
      ? `all ${w.dropCount} of the receipts runs in this session announced are ` +
        `filed under another session's receipt store, and a receipt kept for ` +
        `another session is not evidence about this one, ${NOTHING_SHOWS}`
      : `the only receipt a run in this session announced is filed under another ` +
        `session's receipt store, and a receipt kept for another session is not ` +
        `evidence about this one, ${NOTHING_SHOWS}`),

  // STE-926 — the announced receipt names a checkout no front-door call in that
  // command targets: the line was printed beside the call, not by it.
  "announcement-unbound": (w) =>
    UNVOUCHED(w) +
    ((w.dropCount ?? 1) > 1
      ? `${w.dropCount} receipts runs in this session announced name a checkout ` +
        `that no front-door call in their command targets, so those lines were ` +
        `printed beside the call rather than by it, ${NOTHING_SHOWS}`
      : `the only receipt a run in this session announced names a checkout that ` +
        `no front-door call in its command targets, so that line was printed ` +
        `beside the call rather than by it, ${NOTHING_SHOWS}`) +
    ` A front-door call in a Bash call of its own, with a literal checkout path, is always read.`,

  // STE-937 — every front-door call targets a `$` variable or a command
  // substitution: its value cannot be read, so the announced line is not bound to the call.
  // A live substitution is refused earlier as non-plain, so the word that reaches this cause with a
  // backtick is a single-quoted literal (AC-STE-940.10, review r2 of dpt#207): the text names it.
  "announcement-variable-target": (w) =>
    UNVOUCHED(w) +
    ((w.dropCount ?? 1) > 1
      ? `${w.dropCount} receipts runs in this session announced name a checkout, and every front-door call in each command targets a \`$\` variable or command substitution, whose value is not read, or a single-quoted word holding \`$\` or a backtick, which is not read as a path either, ${NOTHING_SHOWS}`
      : `the only receipt a run in this session announced names a checkout, and every front-door call in its command targets a \`$\` variable or command substitution, whose value is not read, or a single-quoted word holding \`$\` or a backtick, which is not read as a path either, ${NOTHING_SHOWS}`) +
    ` A front-door call in a Bash call of its own, with a literal checkout path, is always read.`,

  // A command WAS read as a front-door run; its result carried several
  // announcements, so it announced none of them. Saying "no command was read
  // as a run" here is false of the session the operator just watched.
  "run-announced-many": (w) =>
    UNVOUCHED(w) +
    `a command in this session was read as a run of the ${w.subject} receipt ` +
    `front door, and its output carried more than one receipt announcement — ` +
    `one run writes one receipt, so a result carrying several announces none ` +
    `of them, ${NOTHING_SHOWS}`,

  // A command WAS read as a front-door run, and its result carried no
  // announcement at all — the run's output, not the session, is what failed.
  "run-announced-none": (w) =>
    UNVOUCHED(w) +
    `a command in this session was read as a run of the ${w.subject} receipt ` +
    `front door, and its output carried no announcement at all, so nothing in ` +
    `the transcript binds a receipt to it, ${NOTHING_SHOWS}` +
    ` If that output went through a pipe, print the output whole: a cut can drop the receipt line.`,

  // A command WAS read as a front-door run and the CALL came back errored —
  // ESC during the mint, or one of the front door's five named exit-1
  // refusals. That makes this the COMMON way an ordinary session reaches a
  // runless verdict, and it was being told with the one sentence reserved for
  // a session in which no command was read as a run at all.
  "run-errored": (w) =>
    UNVOUCHED(w) +
    `a command in this session was read as a run of the ${w.subject} receipt ` +
    `front door and that call came back errored, so the run left no result to ` +
    `read an announcement out of — it did not finish, ${NOTHING_SHOWS}`,

  // A command WAS read as a front-door run and the transcript carries no result
  // for it at all. A PreToolUse hook fires while the session is still being
  // written, so this is an ordinary state and not a damaged transcript.
  "run-unresolved": (w) =>
    UNVOUCHED(w) +
    `a command in this session was read as a run of the ${w.subject} receipt ` +
    `front door and the transcript carries no result for that call yet, so ` +
    `nothing it printed can be read back, ${NOTHING_SHOWS}`,

  // The receipt exists and names this checkout, and NO run was seen at all.
  // Says only what was measured — that no command in this session read as a
  // run of the front door — and nothing about WHEN the receipt was written,
  // which is the claim the shared sentence used to make and get wrong. The
  // remedy stays "run the skill": the front-door command line is never printed.
  "nothing-announced": (w) =>
    `the ${w.subject} gate receipt under ${w.where} is vouched for by nothing: ` +
    `no command in this session was read as a run of the ${w.subject} receipt ` +
    `front door, so no run of this gate announced a receipt for any checkout, ${NOTHING_SHOWS}`,

  // STE-825 — the run that vouches for this checkout recorded a `fail` outcome:
  // the gate ran, and it failed.
  "gate-failed": (w) =>
    `the ${w.subject} run that vouches for it, ${w.named}, recorded a failed ` +
    `outcome, so the gate ran against that checkout and did not pass.`,

  // STE-825 — an outcome call is in the transcript with no result after the wait.
  "outcome-pending": (w) =>
    `a call in this session that runs the ${w.subject} front door's outcome verb ` +
    `still has no result in the transcript after waiting, so this is a pending ` +
    `gate outcome: whether that run passed cannot be read yet, and no older verdict decides past it.`,

  // STE-825 — an outcome call ran, and nothing it printed can be counted.
  "outcome-unreadable": (w) =>
    `a call in this session that runs the ${w.subject} front door's outcome verb ` +
    `was not counted (a compound command, an error result, or a result without ` +
    `exactly one announcement line), so it is an unreadable outcome, and no older verdict decides past it.` +
    (w.stampDetail === undefined ? "" : ` The outcome call was not counted either: ${w.stampDetail}.`),
};

/**
 * The command a refusal names, per gate. The FR's `Decision: the remedy` gives
 * each gate its own spelling because each takes a different argument: only
 * /gate-check accepts a checkout path. `/dev-process-toolkit:tdd <path>` is a
 * command that skill cannot consume — its argument is an FR id — so a uniform
 * `run /<subject> <root>` handed the operator something that does not run.
 * The front-door command line is never printed here: a remedy that hands over
 * the minting command invites a receipt with no gate behind it.
 *
 * At module scope so the PERMIT-path report (`gateReceiptNotes`) spells the
 * remedy the same way the refusal does; nested inside `gateReceiptMiss` it was
 * reachable from exactly one sentence.
 */
function remedyCommand(subject: string, root: string): string {
  if (subject.endsWith(":tdd")) return `run /${subject} on the FR in ${root}`;
  if (subject.endsWith(":spec-review")) return `run /${subject} in ${root}`;
  return `run /${subject} ${root}`;
}

/** STE-971 — the remedy of a dropped stamp: the run, the gate's own work, and the outcome, through this door, in full. */
function ownDoorSequence(subject: string, root: string): string {
  const door = resolve(import.meta.dir, "gate_receipt.ts");
  const word = subject.slice(subject.indexOf(":") + 1);
  const work = word === "tdd" ? "run the TDD cycle and its audit" : word === "spec-review" ? "run the review" : "run the gate's checks";
  const steps = word === "gate-check" ? " --step <name>=<pass|fail>" : "";
  return (
    `run the gate again through the own door: \`bun run "${door}" ${word} "${root}"\`; then ${work}; ` +
    `then, with gate outcomes on, \`bun run "${door}" outcome ${word} "${root}" <pass|fail>${steps}\`, then retry this action.`
  );
}

/**
 * Grade `root` for `subject`, and on a miss compose the refusal's own two
 * sentences. `null` means the leg is satisfied or does not apply.
 *
 * The remedy NEVER names the minting front door. A remedy that handed the agent
 * the command that writes a receipt would invite a receipt with no gate behind
 * it, which is the one failure this whole leg exists to make impossible: the
 * only sanctioned way to get a receipt is to run the gate.
 */
export function gateReceiptMiss(
  subject: string,
  root: string,
  sessionId: string | undefined,
  vouch?: VouchContext,
): GateEvidenceMiss | null {
  const evidence = gateReceiptEvidence(subject, root, sessionId, vouch);
  if (evidence.ok) {
    return null;
  }
  const words: MissWords = {
    subject,
    root,
    where: evidence.store ?? root,
    skipped:
      evidence.skipped > 0
        ? ` ${evidence.skipped} file(s) there were skipped as unreadable or malformed.`
        : "",
    claimant: evidence.claimant,
    named: evidence.named,
    namedAll: evidence.namedAll,
    namedCount: evidence.namedCount,
    dropCount: evidence.droppedCount,
    stampDetail: evidence.stampDetail,
  };
  return {
    why:
      (evidence.reason === "declaration-unreadable"
        ? `this action writes to ${root}, and `
        : `this action writes to ${root}, a toolkit-managed checkout, and `) +
      MISS_PROSE[evidence.reason as keyof typeof MISS_PROSE](words) +
      (UNVOUCHED_REASONS.has(evidence.reason) ? nonPlainNote(subject, root, vouch?.nonPlain) : ""),
    how:
      evidence.reason === "announcement-door-stamp"
        ? (evidence.stampDetail?.includes(UNTRUSTED_DOOR_MARK)
            ? "restart the session so the hooks and the door agree, or "
            : evidence.stampDetail?.includes(OLDER_DOOR_MARK)
            ? "start a new session so the skill names the current door, or "
            : "") + ownDoorSequence(subject, root)
        : evidence.reason === "gate-failed"
        ? `fix what failed the gate, or re-run it: ${remedyCommand(subject, root)}, then retry this action.`
        : evidence.reason === "outcome-unreadable" && evidence.stampDetail !== undefined
        ? (evidence.stampDetail.includes(UNTRUSTED_DOOR_MARK)
            ? "restart the session so the hooks and the door agree, or "
            : evidence.stampDetail.includes(OLDER_DOOR_MARK)
            ? "start a new session so the skill names the current door, or "
            : "") + ownDoorSequence(subject, root)
        : evidence.reason === "outcome-pending" || evidence.reason === "outcome-unreadable"
        ? `record the outcome with its own plain call once the gate has finished, or re-run it: ${remedyCommand(subject, root)}, or ${ownDoorSequence(subject, root)}`
        : `${remedyCommand(subject, root)}, then retry this action.`,
    root,
    reason: evidence.reason,
    tampered: evidence.tampered.length > 0,
  };
}

/**
 * What a PERMITTED action at `root` is still owed a word about — the other half
 * of `gateReceiptMiss`, and empty for almost every permit.
 *
 * ONE finding today: a receipt of this session that was REWRITTEN after its own
 * announcement, in a session where a second, genuine announcement still vouches
 * for the checkout. `gateReceiptEvidence` returns the permit from inside the
 * window loop and used to discard `reading.dropped` with it, so the one state
 * the digest binding exists to detect was measured and then dropped on the
 * floor whenever the commit happened to be legitimate.
 *
 * PERMITTING STAYS CORRECT. The gate ran against this checkout and a surviving
 * announcement proves it; turning a detected tamper into a refusal there would
 * refuse a commit the gate really did cover. So the verdict is untouched and
 * only the silence is fixed — and it stays silent when there is nothing to say,
 * which is what keeps this from becoming noise on every permit.
 */
export function gateReceiptNotes(
  subject: string,
  root: string,
  sessionId: string | undefined,
  vouch?: VouchContext,
): GateEvidenceMiss[] {
  const evidence = gateReceiptEvidence(subject, root, sessionId, vouch);
  // A REFUSED root already says this in its refusal (`announcement-tampered`),
  // and saying it twice would read as two findings.
  if (!evidence.ok || evidence.tampered.length === 0) {
    return [];
  }
  const many = evidence.tampered.length > 1;
  return [
    {
      why:
        `this action writes to ${root}, a toolkit-managed checkout, and ` +
        `${many ? `${evidence.tampered.length} ${subject} gate receipts` : `a ${subject} gate receipt`} ` +
        `this session announced there ${many ? "were" : "was"} rewritten after ` +
        `being announced: ${evidence.tampered.join(", ")} no longer ` +
        `${many ? "hash" : "hashes"} to the digest the run that announced ` +
        `${many ? "them" : "it"} printed. The action was NOT refused — another ` +
        `announcement in this session still vouches for that checkout, so the ` +
        `gate did run against it — but a receipt that changed underneath its own ` +
        `announcement is a detected forgery, not a detail to find later.`,
      how:
        `read ${evidence.tampered[0]!} and account for the change; ` +
        `${remedyCommand(subject, root)} if you cannot.`,
      root,
    },
  ];
}

/**
 * The repository-scoped leg as the guards consume it: one closure, asked per
 * resolved root.
 *
 * Shaped as an injected function on purpose. `templates/hooks/_lib/session.ts`
 * is loaded from a temp copy by its own suite, so it carries no relative import
 * and cannot reach this module by name — it takes the leg as a value instead,
 * which also keeps the transcript's one `readFileSync` the only file read in it.
 */
export function gateReceiptLeg(
  subject: string,
  sessionId: string | undefined,
  peerRoots: readonly string[] = [],
): (
  root: string,
  windows: readonly VouchWindow[],
  announcements?: readonly ReceiptAnnouncement[],
  misreadRuns?: readonly AnnouncementMisread[],
  incompleteRuns?: readonly IncompleteRun[],
  outcomes?: readonly ReceiptAnnouncement[],
  nonPlain?: readonly string[],
) => GateEvidenceMiss | null {
  return (root, windows, announcements, misreadRuns, incompleteRuns, outcomes, nonPlain) =>
    gateReceiptMiss(subject, root, sessionId, {
      windows,
      peerRoots,
      announcements,
      misreadRuns,
      incompleteRuns,
      outcomes,
      nonPlain,
    });
}

/**
 * The PERMIT-path report as the guards consume it — the same shape as
 * `gateReceiptLeg`, asked on the other branch.
 */
export function gateReceiptNoteLeg(
  subject: string,
  sessionId: string | undefined,
  peerRoots: readonly string[] = [],
): (
  root: string,
  windows: readonly VouchWindow[],
  announcements?: readonly ReceiptAnnouncement[],
  misreadRuns?: readonly AnnouncementMisread[],
  incompleteRuns?: readonly IncompleteRun[],
  outcomes?: readonly ReceiptAnnouncement[],
) => GateEvidenceMiss[] {
  return (root, windows, announcements, misreadRuns, incompleteRuns, outcomes) =>
    gateReceiptNotes(subject, root, sessionId, {
      windows,
      peerRoots,
      announcements,
      misreadRuns,
      incompleteRuns,
      outcomes,
    });
}

// ---------------------------------------------------------------------------
// Where an action writes — the guards' shared plumbing (STE-614 AC.9).
//
// Each blocking hook resolves its own target its own way: the commit gates
// through `resolveCommitTargetFromPayload`, and the PR gate through whatever
// STE-615 resolves a `gh pr create` to. What they do with the answer is the
// SAME arithmetic every time — which roots to grade, and which roots to count
// as peers when placing a receipt in its vouching window — and three copies of
// that arithmetic is three chances for the gates to disagree about what the one
// rule means. So the resolvers describe the action, and this composes the leg.
// ---------------------------------------------------------------------------

/** Where an action writes, as a target resolver describes it. */
export interface GateEvidenceWhere {
  /** Every checkout the action was RESOLVED to write to. */
  roots: readonly string[];
  /**
   * True when the target could not be PLACED — an unexpanded word, a wrapper
   * the reader cannot see through, `--git-dir`. The action could land anywhere,
   * so the rule is asked of everywhere it could land instead.
   */
  unplaced?: boolean;
  /** Checkouts an unplaced action could write to (STE-601's candidate roots). */
  candidateRoots?: readonly string[];
  /** The session's own checkout root, or null when it sits in none. */
  sessionRoot?: string | null;
}

/** The repository-scoped leg, bound to the roots it is asked of. */
export interface GateEvidenceTarget {
  /** The checkouts to grade, in the order the refusal will name them. */
  roots: string[];
  receiptLeg(
    root: string,
    windows: readonly VouchWindow[],
    announcements?: readonly ReceiptAnnouncement[],
    misreadRuns?: readonly AnnouncementMisread[],
    incompleteRuns?: readonly IncompleteRun[],
    outcomes?: readonly ReceiptAnnouncement[],
    nonPlain?: readonly string[],
  ): GateEvidenceMiss | null;
  /** What a PERMITTED root is still owed a word about (`gateReceiptNotes`). */
  receiptNotes(
    root: string,
    windows: readonly VouchWindow[],
    announcements?: readonly ReceiptAnnouncement[],
    misreadRuns?: readonly AnnouncementMisread[],
    incompleteRuns?: readonly IncompleteRun[],
    outcomes?: readonly ReceiptAnnouncement[],
  ): GateEvidenceMiss[];
  /**
   * Whether a Bash command RAN the receipt front door (`announcesGateReceipt`).
   *
   * Injected for the same reason `receiptLeg` is: `session.ts` is loaded from a
   * temp copy by its own suite, so it carries no relative import and cannot
   * reach this module by name. It therefore holds no reading of its own — which
   * is what let a pattern there drift away from the sibling gate's tokeniser
   * and re-open HS-1.
   */
  announcesReceipts(command: string): boolean;
  /** STE-893 — the non-plain construct of a front-door call that is not read as a run (`gateReceiptNearMiss`). */
  nearMiss?(command: string): string | null;
  /** STE-825 — whether a Bash command ran the outcome verb (`runsGateOutcome`). */
  announcesOutcomes(command: string): boolean;
  /** STE-825 — the outcome announcement prefix (`GATE_OUTCOME_ANNOUNCEMENT_PREFIX`). */
  outcomePrefix: string;
  /** STE-825 — the line prefix of the outcome verb's nothing-recorded line (`GATE_OUTCOME_OFF_PREFIX`). */
  outcomeOffPrefix: string;
  /** STE-825 — whether a command names the outcome verb for THIS gate, or for no gate it can place (`namesGateOutcomeFor`). */
  mentionsOutcomes(command: string): boolean;
  /** STE-650 — whether a command ran the front door for THIS target's gate. */
  announcesOwnRun(command: string): boolean;
  /**
   * STE-975 — where one announcement points, whatever became of its file since.
   * `here`: a receipt path of this gate in a graded checkout's own store.
   * `counts`: the receipt rule keeps it (`announcedRoots`).
   */
  placeAnnouncement?(announcement: ReceiptAnnouncement): { here: boolean; counts: boolean };
  /**
   * STE-975 — where a receipt run without a readable announcement was aimed, by
   * its command and the directory it ran in. `elsewhere`: every call names
   * another checkout or another gate. `unknown`: a target that cannot be read.
   */
  placeRun?(command: string, cwd?: string): RunPlace;
  /**
   * /tdd only. Where the command's receipt and outcome calls point: `none`: it
   * has no such call. `elsewhere`: every call names an existing path in a
   * checkout that is not graded. `here`: every other case.
   */
  placeCalls?(command: string): "none" | "elsewhere" | "here";
  /**
   * /tdd only. Why a command with `placeCalls` "here" is not placed: a target is
   * `unread`, or every such target is `gone` (its path no longer exists). Null
   * when a target does lie in a graded checkout.
   */
  whyNotPlaced?(command: string): "unread" | "gone" | null;
  /** /tdd only. Whether `text` prints a receipt stored in a graded checkout, for any session; another gate's receipt is none. */
  printedHere?(text: string): boolean;
  /** /tdd only. The literal verdict of the last outcome call in the command that is not placed elsewhere, else null. */
  outcomeVerdict?(command: string): string | null;
}

/** See `GateEvidenceTarget.placeRun`. */
export type RunPlace = "here" | "elsewhere" | "unknown";

/**
 * The repository-scoped leg for one action, ready to hand to the session
 * library's `requireSkillToolUse` / `requireTddEvidence`.
 *
 * Two decisions live here, once:
 *
 *   - WHICH ROOTS ARE GRADED. A placed action is graded on the checkouts it
 *     writes to — one, or every one of several. An UNPLACED one is graded on
 *     the session's own checkout plus every root the command named, so a
 *     wrapper around a literal foreign target (`sudo git -C <B> commit`) gets
 *     no easier treatment than the bare command it runs.
 *   - WHICH ROOTS ARE PEERS. A gate run vouches for ONE checkout, so placing a
 *     receipt means knowing which checkout got there first in the same window.
 *     The session's own root is always a peer, because that is where a gate
 *     normally runs, and a receipt minted by hand for a second checkout inside
 *     that same window is exactly what the vouching rule refuses.
 *
 * Roots are deduplicated by REALPATH and kept in the spelling first seen: one
 * checkout must not be graded twice because two resolvers spelled it
 * differently.
 */
export function gateEvidenceTarget(
  subject: string,
  sessionId: string | undefined,
  where: GateEvidenceWhere,
): GateEvidenceTarget {
  const own = where.sessionRoot ?? null;
  const roots = uniqueRoots(
    where.unplaced === true
      ? [...(own === null ? [] : [own]), ...(where.candidateRoots ?? [])]
      : where.roots,
  );
  const peerRoots = uniqueRoots([...roots, ...(own === null ? [] : [own])]);
  const gradedRoots = (): Set<string> => new Set(roots.map(realOrSelf));
  /** Whether a call's target is an existing path in a checkout that is not graded. */
  const liesElsewhere = (target: string | null): boolean => {
    if (target === null || !existsSync(target)) return false;
    const root = checkoutRootOrOnDisk(realOrSelf(target));
    return root !== null && !gradedRoots().has(realOrSelf(root));
  };
  /** Whether a receipt file can be read and records another gate; a missing or broken file may be anything. */
  const namesOtherGate = (path: string): boolean => {
    try {
      const recorded = JSON.parse(readFileSync(path, "utf-8"))?.subject;
      return typeof recorded === "string" && recorded !== subject;
    } catch {
      return false;
    }
  };
  const tddPlacing: Pick<GateEvidenceTarget, "placeCalls" | "whyNotPlaced" | "printedHere" | "outcomeVerdict"> = {
    whyNotPlaced: (command) => {
      const targets = tddCallTargets(command).map((c) => c.target).filter((t) => !liesElsewhere(t));
      if (targets.length === 0 || targets.some((t) => t !== null && existsSync(t))) return null;
      return targets.includes(null) ? "unread" : "gone";
    },
    outcomeVerdict: (command) =>
      tddCallTargets(command).filter((c) => typeof c.verdict === "string" && !liesElsewhere(c.target)).at(-1)?.verdict ?? null,
    placeCalls: (command) => {
      const calls = tddCallTargets(command);
      if (calls.length === 0) return "none";
      return calls.every((c) => liesElsewhere(c.target)) ? "elsewhere" : "here";
    },
    printedHere: (text) => {
      const stores = new Set([...gradedRoots()].map((r) => realOrSelf(receiptsRoot(r))));
      return text.split("\n").some((line) => {
        const printed = parseReceiptAnnouncement(line.trimStart());
        // <store>/<session>/<file>
        return printed !== null && stores.has(realOrSelf(dirname(dirname(resolve(printed.path))))) && !namesOtherGate(printed.path);
      });
    },
  };
  return {
    ...(subject === gateSubject("tdd") ? tddPlacing : {}),
    roots,
    receiptLeg: gateReceiptLeg(subject, sessionId, peerRoots),
    receiptNotes: gateReceiptNoteLeg(subject, sessionId, peerRoots),
    // STE-971: an untrusted door's run is read too, so its stamp can be refused by name.
    announcesReceipts: (command) => announcesGateReceipt(command) || announcesUntrustedDoor(command),
    // Scoped like `announcesOutcomes`: another gate's non-plain call never explains this gate's refusal.
    nearMiss: (command) => printedNearMiss(command, subject),
    // Scoped like `mentionsOutcomes`: another gate's outcome call is never this gate's pending or unreadable one.
    announcesOutcomes: (command) => runsGateOutcome(command) && namesGateOutcomeFor(command, subject),
    outcomePrefix: GATE_OUTCOME_ANNOUNCEMENT_PREFIX,
    outcomeOffPrefix: GATE_OUTCOME_OFF_PREFIX,
    mentionsOutcomes: (command) => namesGateOutcomeFor(command, subject),
    announcesOwnRun: (command) => announcesGateReceiptFor(command, subject),
    placeAnnouncement: (a) => {
      const root = sessionId === undefined || sessionId === "" ? null : announcedRoot(a.path, sessionId);
      const { command } = a;
      const otherGate = command !== undefined && GATE_SKILL_NAMES.some((g) => gateSubject(g) !== subject && announcesGateReceiptFor(command, gateSubject(g)));
      return {
        here: root !== null && !otherGate && roots.some((r) => realOrSelf(r) === root),
        counts: root !== null && announcedRoots([a], sessionId!).kept.some((k) => k.subject === subject),
      };
    },
    placeRun: (command, cwd) => {
      const calls = frontDoorCalls(command.replace(/(?:\r\n|\r|\n)$/, ""), cwd, true);
      const targets = calls.filter((c) => gateSubject(c.skill) === subject).map(callTargetRoot);
      if (targets.some((t) => t !== null && roots.some((r) => realOrSelf(r) === realOrSelf(t)))) return "here";
      return calls.length === 0 || targets.includes(null) ? "unknown" : "elsewhere";
    },
  };
}

/** Distinct checkouts, keyed by realpath, each kept in the spelling first seen. */
function uniqueRoots(roots: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const root of roots) {
    const key = realOrSelf(root);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(root);
  }
  return out;
}

// ---------------------------------------------------------------------------
// The command line.
//
//   bun run gate_receipt.ts <skill> <path>
//
// Exit 0 prints the store's own announcement line — `dpt-receipt: <absolute
// path> sha256:<digest>` — and nothing else. Every refusal prints the NFR-10
// envelope on stderr, exits 1, and prints nothing on stdout.
//
// Under `import` this block does not run, so the exported functions above stay
// callable with no side effect of their own.
// ---------------------------------------------------------------------------

if (import.meta.main) {
  if (process.argv[2] === "outcome") {
    await runOutcomeFrontDoor(process.argv.slice(3));
  } else {
    await runReceiptFrontDoor(process.argv.slice(2));
  }
}

/** The STE-715 outcome verb: one record when the switch is on; off, one line saying nothing was recorded (STE-825). */
async function runOutcomeFrontDoor(argv: readonly string[]): Promise<void> {
  const [outcomeSkill, outcomeTarget, ...rest] = argv;
  try {
    const path = await recordGateOutcome(outcomeSkill, outcomeTarget, rest);
    if (path !== null) console.log(announceGateOutcome(path));
    else console.log(`${GATE_OUTCOME_OFF_PREFIX}outcomes are off for this checkout`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

/** `outcome: on` when the receipt carries the key field, then `reuse: on` for gate-check when its knob reads reuse and the key was computed. */
async function printOutcomeLines(skill: string, target: string, path: string): Promise<void> {
  // STE-715 / STE-825: a receipt carrying the key field means the switch read
  // on (even when the key could not be computed), so the outcome call may follow.
  if (!receiptCarriesKey(path)) return;
  console.log("outcome: on");
  // STE-724 (AC-STE-724.20): only the gate-check receipt call reports the
  // gate_commands knob. A dynamic import keeps optimizations_config.ts off
  // the hooks' static import graph and unloaded with the outcome switch off;
  // any load or read error prints nothing extra and changes nothing else.
  if (skill !== "gate-check") return;
  try {
    const root = checkoutRootOf(target);
    if (root === null) return;
    const { readOptimizations } = await import("./optimizations_config");
    // STE-825: `outcome: on` stands even for a key that could not be computed; `reuse: on` only for a real key.
    if (readOptimizations(root).gate_commands === "reuse" && receiptKeyComputed(path)) console.log("reuse: on");
  } catch {
    // best effort: the receipt and its two lines stand as written
  }
}

/** The STE-774 switch through the same dynamic settings import; any error reads as off. */
async function reviewFindingsSwitchOn(root: string): Promise<boolean> {
  try {
    const settings = await import("./project_settings");
    return settings.reviewFindingsSwitchOn(root);
  } catch {
    return false;
  }
}

/** For /tdd: whether the manifest has documents for the forks (STE-980). A dynamic import, like the switches above; nothing without a manifest. */
async function printBestPracticesLine(root: string): Promise<void> {
  try {
    const { readManifest } = await import("./best_practices_manifest");
    const on = readManifest(join(root, "specs")).best_practices.length > 0; // mutation: switch-empty
    if (on) console.log("best_practices: on");
  } catch {
    const line = "best_practices: specs/best-practices.yaml is broken, no documents were given to the forks"; // mutation: switch-broken
    if (line) console.log(line);
  }
}

/** The receipt order every gate skill names: one announcement, then `outcome: on` when keyed, then `review_findings: on`; for /tdd last the best-practices line. */
async function runReceiptFrontDoor(argv: readonly string[]): Promise<void> {
  const [skill, target] = argv;
  try {
    if (skill === undefined || target === undefined) {
      throw new GateReceiptError(
        "incomplete-argv",
        "the gate-receipt front door was given fewer than the two values it needs",
        "run `bun run gate_receipt.ts <skill> <path>`, naming the gate that ran and a path inside the checkout it ran against",
        "reason=incomplete-argv",
      );
    }
    const path = await recordGateRun(skill, target);
    console.log(announceReceipt(path));
    await printOutcomeLines(skill, target, path);
    // STE-774: the review_findings switch line, last, so a skill's record call
    // runs only behind it; a load or read error reads as off.
    const root = checkoutRootOf(target);
    if (root !== null && (await reviewFindingsSwitchOn(root))) console.log("review_findings: on");
    if (skill === "tdd" && root !== null) await printBestPracticesLine(root);
  } catch (error) {
    // stderr, never stdout — the fail-closed invariant in this file's header.
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
