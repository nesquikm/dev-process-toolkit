/**
 * STE-966 — grade the tree a release commit writes.
 *
 * CLI: `bun run release_written_tree.ts start <root> <version>` records HEAD,
 * the worktree digest and the release settings under `.dpt/ledger/`, and prints
 * the path the gate run must write its output to. `check <root>` grades that
 * output against the tree it was taken from (see docs/ship-milestone-reference.md).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { headOrNull, worktreeDigest } from "./worktree_digest";
import { readDeclaredReleaseFiles, readReleaseMode } from "./release_config";
import { readDocsConfig } from "./docs_config";
import { GATE_OUTCOME_KIND, gateSubject, sessionReceiptFiles } from "./gate_receipt";
import { receiptDigest } from "./tracker_receipts";
import { detectGate } from "./capture_skip_baseline";
import { declaredTestCommands } from "./declared_test_commands";
import { gateStepLogsDir } from "./dpt_paths";
import { STACKS, parseTestOutput, renderClosingLine, type Stack } from "./test_count_parser";

export class Refusal extends Error {
  constructor(
    readonly what: string,
    readonly remedy: string,
    readonly context: string,
  ) {
    super(what);
  }
}

const LEDGER = ".dpt/ledger";

/** Lines only a given runner prints; a stack missing here is never treated as foreign output. */
const RUNNER_MARKS: Partial<Record<Stack, RegExp>> = {
  bun: /^bun test v\d|^\((?:pass|fail|skip|todo)\) |^\S+\.(?:test|spec)\.[cm]?[jt]sx?:$/m,
  pytest: /test session starts|^collected \d+ items?|^=+ .*\b(?:passed|failed|error|skipped)\b.* =+$/m,
};
export const RECORD_NAME = "release-written-tree.json";

function git(root: string, args: string[]) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith("GIT_")) delete env[k];
  return spawnSync("git", ["-C", root, ...args], { encoding: "utf-8", env });
}

/** The untracked directories under `root` that hold their own `.git`. */
function nestedRepos(root: string): string[] {
  const r = git(root, ["ls-files", "-o", "--exclude-standard", "--directory"]);
  return String(r.stdout ?? "")
    .split("\n")
    .filter((p) => p.endsWith("/") && existsSync(join(root, p, ".git")));
}

/**
 * The `N filtered out` count of bun's own summary block (the counter lines right above each
 * `Ran N tests` line), or null. A test that prints `3 filtered out` elsewhere is not a filter.
 */
function bunSummaryFiltered(text: string): RegExpExecArray | null {
  const lines = text.split("\n");
  const COUNTER = /^\s*\d+\s+(?:pass|fail|skip|todo|errors?|filtered out|snapshots?|expect\(\) calls?)\b/;
  for (let i = 0; i < lines.length; i++) {
    if (!/^Ran \d+ tests?/.test(lines[i]!)) continue;
    for (let j = i - 1; j >= 0 && COUNTER.test(lines[j]!); j--) {
      const m = /^\s*(\d+)\s+filtered out\b/.exec(lines[j]!);
      if (m) return m;
    }
  }
  return null;
}

/** The real path of `p`, or of its nearest existing parent with the rest appended (links resolved). */
function realish(p: string): string {
  const abs = resolve(p);
  try {
    return realpathSync(abs);
  } catch {
    const parent = dirname(abs);
    return parent === abs ? abs : join(realish(parent), basename(abs));
  }
}

/** Colour codes are stripped once, so `FORCE_COLOR` cannot hide a counter line. */
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
const plain = (t: string): string => t.replace(ANSI, "");

/** The paste-ready line for declared entry `i` (1-based): its command into its own output and exit files. */
export function entryCommand(output: string, i: number, command: readonly string[]): string {
  const q = (a: string): string => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`);
  return `${command.map(q).join(" ")} > ${q(`${output}.${i}`)} 2>&1; echo $? > ${q(`${output}.${i}.exit`)}`;
}

/**
 * True when `target` lies inside `base`, both read as real paths: a link out of
 * `base` is outside, another spelling of the same folder is the same folder, and
 * a child named `..name` is inside. `base` itself is not inside.
 */
export function inside(base: string, target: string): boolean {
  const rel = relative(realish(base), realish(target));
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

export function start(root: string, version: string): string {
  // `check-ignore` reads patterns, so it answers before the folder exists: a refusal
  // leaves nothing new in the checkout. Exit 0 = ignored, 1 = not ignored, else an error.
  const ignored = git(root, ["check-ignore", "-q", `${LEDGER}/${RECORD_NAME}`]);
  if (ignored.status !== 0 && ignored.status !== 1) {
    const why = String(ignored.stderr ?? "").split("\n")[0] || `git exited ${ignored.status}`;
    throw new Refusal(
      `${root} cannot be read as a git checkout: ${why}`,
      "run start from inside the git checkout being released.",
      `root=${root}, verb=start`,
    );
  }
  if (ignored.status !== 0) {
    throw new Refusal(
      `${LEDGER}/ is not git-ignored in ${root}, so a record there would be graded as part of the tree.`,
      `add \`ledger/\` to ${join(root, ".dpt/.gitignore")} (or \`${LEDGER}/\` to .gitignore) and re-run.`,
      `root=${root}, verb=start`,
    );
  }
  mkdirSync(join(root, LEDGER), { recursive: true });
  let digest: string;
  try {
    digest = worktreeDigest(root);
  } catch (err) {
    const nested = nestedRepos(root);
    const named = nested.length > 0 ? nested.join(", ") : err instanceof Error ? err.message.split("\n")[0]! : String(err);
    throw new Refusal(
      `the worktree digest cannot be taken: ${named}`,
      "remove, ignore or commit the nested repository named above, then re-run.",
      `root=${root}, path=${named}`,
    );
  }
  const docs = readDocsConfig(join(root, "CLAUDE.md"));
  const mode = readReleaseMode(root);
  const countLineApplies = mode === "files" && !docs.changelogCiOwned && !docs.changelogUnversioned;
  let changelogPath: string | null = null;
  try {
    changelogPath = readDeclaredReleaseFiles(root).find((f) => f.kind === "changelog")?.path ?? null;
  } catch (err) {
    // A count line is written in this mode, so a list that cannot be read must not
    // silently skip it: refuse here, before the long gate run.
    if (countLineApplies) {
      const why = err instanceof Error ? err.message.split("\n")[0]! : String(err);
      throw new Refusal(
        `the release-file list cannot be read, so the CHANGELOG closing line cannot be graded: ${why}`,
        "fix the release files in specs/settings.yaml (or the legacy block), then re-run start.",
        `root=${root}, mode=${mode}`,
      );
    }
    changelogPath = null;
  }
  const output = join(root, LEDGER, `release-written-tree-${randomBytes(8).toString("hex")}.out`);
  const record = {
    head: headOrNull(root),
    digest,
    time: new Date().toISOString(),
    version,
    mode,
    changelogPath,
    changelogCiOwned: docs.changelogCiOwned,
    unversioned: docs.changelogUnversioned,
    output,
  };
  writeFileSync(join(root, LEDGER, RECORD_NAME), JSON.stringify(record, null, 2) + "\n");
  // More than one declared command: each gets its own output and exit file; print the lines to paste.
  let declared: readonly { stack: unknown; command?: readonly string[] }[] = [];
  try {
    declared = declaredTestCommands(root) ?? [];
  } catch {}
  if (declared.length > 1) {
    console.error("Run each declared test command into its own files (check grades each one):");
    declared.forEach((d, k) => console.error(`  ${entryCommand(output, k + 1, d.command ?? [])}`));
  }
  return output;
}

interface CheckOpts {
  stack?: string;
  noCount?: boolean;
  driven?: boolean;
  /** The run's total, named on purpose when tests were removed and the count goes down. */
  lowerTotal?: number;
}

function readRecord(root: string): any {
  try {
    return JSON.parse(readFileSync(join(root, LEDGER, RECORD_NAME), "utf-8"));
  } catch {
    return null;
  }
}

function currentDigest(root: string): string | null {
  try {
    return worktreeDigest(root);
  } catch {
    return null;
  }
}

function checkOnce(root: string, opts: CheckOpts = {}): string {
  const ctx = `root=${root}, verb=check`;
  const rec = readRecord(root);
  if (rec === null || typeof rec !== "object" || typeof rec.output !== "string") {
    throw new Refusal(
      "no release written-tree record exists for this checkout.",
      "run `release_written_tree.ts start <root> <version>` before the gate run.",
      ctx,
    );
  }
  if (headOrNull(root) !== rec.head || currentDigest(root) !== rec.digest) {
    throw new Refusal(
      "HEAD or the worktree digest differs from the record: the tree changed after start.",
      "re-run `start`, then the gate, on the tree to be released.",
      ctx,
    );
  }
  const output = rec.output as string;
  if (!inside(join(root, LEDGER), output)) {
    throw new Refusal(
      `the record's output path is outside ${LEDGER}/: ${output}`,
      "re-run `start`; never edit the record by hand.",
      `${ctx}, output=${output}`,
    );
  }
  // More than one declared test command: each writes its own output and exit file (<output>.N,
  // <output>.N.exit, in the declared order), graded below; the single output is not used.
  let entries: { stack: string; command: readonly string[] }[] = [];
  try {
    entries = (declaredTestCommands(root) ?? []).map((d) => ({ stack: String(d.stack), command: (d as { command?: readonly string[] }).command ?? [] }));
  } catch {
    entries = []; // refused with its reason where the stack is read below
  }
  const multi = entries.length > 1;
  let text = "";
  try {
    text = multi ? "" : plain(readFileSync(output, "utf-8"));
  } catch {
    text = "";
  }
  if (!multi && text.trim().length === 0) {
    throw new Refusal(
      `the gate output file is missing or empty: ${output}`,
      "run the gate with its output written to that path, then re-run check.",
      `${ctx}, output=${output}`,
    );
  }
  // The exit code sits beside the output (`<gate> > <output> 2>&1; echo $? > <output>.exit`):
  // an output can read green while the command failed, so a missing or non-zero code refuses.
  const exitFile = `${output}.exit`;
  let exitText: string | null = multi ? "0" : null;
  try {
    if (!multi) exitText = readFileSync(exitFile, "utf-8").trim();
  } catch {
    exitText = null;
  }
  if (exitText === null || !/^\d+$/.test(exitText)) {
    throw new Refusal(
      `the gate's exit code is missing beside its output: ${exitFile}`,
      `run the gate as \`<gate command> > ${output} 2>&1; echo $? > ${exitFile}\`, then re-run check.`,
      `${ctx}, exit=${exitFile}`,
    );
  }
  // optimizations.gate_commands: reuse — the gated command's output is in its step log and the saved
  // output is the door's one `dpt-gate-step:` line per step. Follow each such log only when it lies in
  // this project's step folder for this session and was written after `start`.
  // Door lines are decided line by line (optimizations.gate_commands: reuse). A `dpt-gate-step:` line
  // that parses and whose log lies in this session's step folder is the door's: its exit always counts,
  // and its log must be this run's. A `dpt-reuse:` line in the door's full form means nothing ran on
  // this tree. Any other such text is the project's own output and blocks nothing.
  const DOOR_REUSE = /^dpt-reuse: [a-z][a-z0-9_-]{0,39} — .* \(stored run \S+, exit 0, .+\)$/;
  const lines0 = multi ? [] : text.split("\n");
  if (lines0.some((l) => DOOR_REUSE.test(l.trimEnd()))) {
    throw new Refusal(
      "the gate reused a stored run (`dpt-reuse:`), so nothing ran on the written tree.",
      "run the test command itself into the record's path (`<test command> > <output> 2>&1; echo $? > <output>.exit`), then re-run check.",
      `${ctx}, output=${output}`,
    );
  }
  let stepsDir = "";
  try {
    stepsDir = gateStepLogsDir(root, process.env.CLAUDE_CODE_SESSION_ID ?? "");
  } catch {}
  const since0 = Date.parse(String(rec.time));
  // A step line is the door's when it starts with the door's own prefix and names this session's step
  // folder; its log comes from the LAST `, log ` (a step's summary may itself hold `, log `).
  const doorStepOf = (raw: string): { label: string; exit: number; log: string } | null => {
    const line = raw.trimEnd();
    const m = /^dpt-gate-step: ([a-z][a-z0-9_-]{0,39}) exit (\d+) — /.exec(line);
    if (m === null || stepsDir === "" || !(line.includes(stepsDir) || line.includes(realish(stepsDir)))) return null;
    const at = line.lastIndexOf(", log ");
    if (at < 0) return null;
    return { label: m[1]!, exit: Number(m[2]), log: line.slice(at + 6).split(", read the log on failure")[0]!.trim() };
  };
  const isDoorLine = (line: string): boolean => DOOR_REUSE.test(line.trimEnd()) || doorStepOf(line) !== null;
  const doorSteps: { line: string; log: string }[] = [];
  for (const line of lines0) {
    const step = doorStepOf(line);
    if (step === null) continue; // the project's own text
    if (step.exit !== 0) {
      throw new Refusal(
        `a \`dpt-gate-step:\` line reports exit ${step.exit} for step ${step.label}, so the run is red.`,
        `read the log it names (${step.log}), fix what failed, and re-run the gate from \`start\`.`,
        `${ctx}, step=${step.label}, exit=${step.exit}`,
      );
    }
    // Fresh = the run STARTED after `start`, read from the door's log name (<ISO, ':' '.' as '-'>-<hex>-<label>.log),
    // never from the last write, which a later touch can move.
    const named = /^(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z-/.exec(basename(step.log));
    const startedAt = named ? Date.parse(`${named[1]}T${named[2]}:${named[3]}:${named[4]}.${named[5]}Z`) : NaN;
    let fresh = false;
    try {
      fresh = statSync(step.log).isFile() && Number.isFinite(startedAt) && startedAt >= since0;
    } catch {}
    if (!fresh || !inside(stepsDir, step.log)) {
      throw new Refusal(
        `a \`dpt-gate-step:\` line names a log that is not this run's: ${step.log}`,
        `the log must lie under ${stepsDir} and its run must start after \`start\`; re-run the gate, or run the test command itself into the record's path.`,
        `${ctx}, log=${step.log}`,
      );
    }
    doorSteps.push({ line, log: step.log });
  }
  if (doorSteps.length > 0) {
    // Grade the door's logs when the rest of the output holds no run of its own; else grade that run.
    const rest = lines0.filter((l) => !doorSteps.some((d) => d.line === l)).join("\n");
    const restIsARun = STACKS.filter((n) => n !== "unknown").some((n) => parseTestOutput(rest, n as Stack).ok);
    if (!restIsARun) text = doorSteps.map((d) => plain(readFileSync(d.log, "utf-8"))).join("\n");
  }
  const refuseNonZeroExit = (): void => {
    if (exitText !== "0") {
      throw new Refusal(
        `the gate command ended with exit ${exitText}, so the run is red whatever its output says.`,
        "fix what failed and re-run the gate from `start`.",
        `${ctx}, exit=${exitText}`,
      );
    }
  };
  const session = process.env.CLAUDE_CODE_SESSION_ID;
  if (session === undefined || session === "") {
    throw new Refusal(
      "CLAUDE_CODE_SESSION_ID is unset, so no gate-check receipt can be looked up.",
      "run check from the Claude Code session that ran the gate.",
      ctx,
    );
  }
  const since = Date.parse(String(rec.time));
  const receipts = sessionReceiptFiles(root, session).filter(
    (s) =>
      s.record.subject === gateSubject("gate-check") &&
      s.record.kind !== GATE_OUTCOME_KIND &&
      Date.parse(String(s.record.createdAt)) > since,
  );
  if (receipts.length === 0) {
    throw new Refusal(
      "this session holds no gate-check receipt for the checkout newer than the record.",
      "run the gate-check receipt step after `start`, then re-run check.",
      `${ctx}, session=${session}`,
    );
  }
  const runs = new Set(receipts.map((r) => receiptDigest(r.bytes)));
  const failed = sessionReceiptFiles(root, session).some(
    (s) => s.record.kind === GATE_OUTCOME_KIND && s.record.decision === "fail" && runs.has(s.record.evidence?.run),
  );
  if (failed) {
    throw new Refusal(
      "a gate outcome recorded for the gate-check receipt is `fail`.",
      "fix the failure and re-run the gate from `start`.",
      `${ctx}, session=${session}`,
    );
  }
  // The stack: a declared `verification.test_commands` entry first, then the marker guess. A guess
  // whose parser cannot read the output (a Go project with a package.json for its tooling) may be
  // overridden by --stack or --no-count; a declared stack, or a guess that reads the output, may not.
  let declaredStack: Stack | null = null;
  // Every declared stack, in order, each once: a run is graded against all of them.
  let declaredStacks: Stack[] = [];
  try {
    const declared = declaredTestCommands(root) ?? [];
    declaredStacks = [...new Set(declared.map((d) => d.stack as Stack))];
    declaredStack = declaredStacks[0] ?? null;
  } catch (err) {
    const why = err instanceof Error ? err.message.split("\n")[0]! : String(err);
    throw new Refusal(`verification.test_commands cannot be read: ${why}`, "fix specs/settings.yaml, then re-run check.", ctx);
  }
  const guessed = declaredStack === null ? (detectGate(root)?.stack ?? null) : null;
  const detected = declaredStack ?? guessed;
  // A guess "cannot read" the output only when the output is not that runner's at all: a cut-off run
  // still carries its runner's own marks, and stays an incomplete run with no way round it.
  const guessCannotRead =
    guessed !== null && !parseTestOutput(text, guessed).ok && !(RUNNER_MARKS[guessed]?.test(text) ?? true);
  const flagged = opts.stack !== undefined || !!opts.noCount;
  if (detected !== null && flagged && !guessCannotRead) {
    if (declaredStack !== null) {
      throw new Refusal(
        `the stack (${detected}) is declared in verification.test_commands, so --stack and --no-count are not allowed.`,
        "re-run check without --stack or --no-count.",
        `${ctx}, stack=${detected}`,
      );
    }
    if (parseTestOutput(text, detected).ok) {
      throw new Refusal(
        `the stack (${detected}) is detected from the project's files and its parser reads the output, so --stack and --no-count are not allowed.`,
        "re-run check without --stack or --no-count.",
        `${ctx}, stack=${detected}`,
      );
    }
    if (RUNNER_MARKS[detected]?.test(text)) {
      throw new Refusal(
        `the output is a cut-off ${detected} run (its own lines, no summary): an incomplete run, so --stack and --no-count are not allowed.`,
        "run the gate again to completion, writing its full output to the record's path, then re-run check.",
        `${ctx}, stack=${detected}`,
      );
    }
    // The guess cannot read the output, but this check knows no marks for that runner, so it
    // cannot tell a cut-off run of it from another runner's output: say so, and name the way out.
    throw new Refusal(
      `the stack (${detected}) is guessed from the project's files; its parser cannot read the output, and this check cannot tell whether the output is a cut-off ${detected} run or another runner's, so --stack and --no-count are not allowed.`,
      "declare the project's test command (with its stack) in verification.test_commands in specs/settings.yaml, then re-run the gate and check.",
      `${ctx}, stack=${detected}`,
    );
  }
  if (opts.lowerTotal !== undefined && opts.driven) {
    throw new Refusal(
      "--lower-total is refused in a driven run.",
      "a lower test count is a decision for the operator: run check without --driven after confirming the tests were removed on purpose.",
      `${ctx}, driven=true`,
    );
  }
  if (opts.noCount && opts.driven) {
    throw new Refusal(
      "--no-count is refused in a driven run.",
      "run check without --no-count; a driven run must be graded by code.",
      `${ctx}, driven=true`,
    );
  }
  if (opts.noCount) {
    const reading = STACKS.filter((n) => n !== "unknown").find((n) => parseTestOutput(text, n as Stack).ok);
    if (reading !== undefined) {
      throw new Refusal(
        `a parser reads the output (${reading}), so --no-count is refused.`,
        `re-run check with --stack ${reading}.`,
        `${ctx}, stack=${reading}`,
      );
    }
    refuseNonZeroExit();
    return "written-tree: tests were not graded by code (--no-count)";
  }
  if (opts.stack !== undefined && !(STACKS as readonly string[]).includes(opts.stack)) {
    throw new Refusal(
      `--stack ${opts.stack} names no known stack.`,
      `use one of: ${STACKS.filter((n) => n !== "unknown").join(", ")}.`,
      ctx,
    );
  }
  const stack = ((flagged ? opts.stack : undefined) ?? detected ?? opts.stack ?? null) as Stack | null;
  if (stack === null) {
    // Never pass an ungraded tree silently: name the two ways out, as refusal #3 does.
    throw new Refusal(
      "no test stack is detected, so the written-tree run cannot be graded by code.",
      `name the parser for this output: \`bun run ${import.meta.path} check ${root} --stack <name>\`; or, when no parser reads it: \`bun run ${import.meta.path} check ${root} --no-count\`.`,
      ctx,
    );
  }
  let parsed: ReturnType<typeof parseTestOutput>;
  if (multi) {
    // Each declared entry: its own output and exit file, parsed with its own stack; counts are added.
    const sum = { total: 0, failures: 0, errors: 0, skipped: 0 };
    const texts: string[] = [];
    entries.forEach((e, k) => {
      const i = k + 1;
      const file = `${output}.${i}`;
      const name = `declared entry ${i} (${e.stack}: ${e.command.join(" ")})`;
      const paste = `run \`${entryCommand(output, i, e.command)}\`, then re-run check.`;
      let t = "";
      try {
        t = plain(readFileSync(file, "utf-8"));
      } catch {}
      if (t.trim() === "") throw new Refusal(`the output of ${name} is missing or empty: ${file}`, paste, `${ctx}, entry=${i}`);
      if (t.split("\n").some(isDoorLine)) {
        throw new Refusal(
          `the output of ${name} holds a gate door line (\`dpt-gate-step:\` or \`dpt-reuse:\`), so it is not that command's own run.`,
          `run the printed command itself: \`${entryCommand(output, i, e.command)}\`, then re-run check.`,
          `${ctx}, entry=${i}`,
        );
      }
      let code: string | null = null;
      try {
        code = readFileSync(`${file}.exit`, "utf-8").trim();
      } catch {}
      if (code === null || !/^\d+$/.test(code)) {
        throw new Refusal(`the exit code of ${name} is missing beside its output: ${file}.exit`, paste, `${ctx}, entry=${i}`);
      }
      const r = parseTestOutput(t, e.stack as Stack);
      if (!r.ok) {
        throw new Refusal(`the output of ${name} does not parse, so it is an incomplete run: ${r.reason}`, paste, `${ctx}, entry=${i}`);
      }
      if (r.count.failures + r.count.errors > 0) {
        throw new Refusal(
          `${name} has ${r.count.failures} failures and ${r.count.errors} errors.`,
          "fix the failing tests and re-run the gate from `start`.",
          `${ctx}, entry=${i}`,
        );
      }
      if (code !== "0") {
        throw new Refusal(`${name} ended with exit ${code}, so the run is red whatever its output says.`, "fix what failed and re-run the gate from `start`.", `${ctx}, entry=${i}, exit=${code}`);
      }
      sum.total += r.count.total;
      sum.skipped += r.count.skipped;
      texts.push(t);
    });
    text = texts.join("\n");
    parsed = { ok: true, count: sum };
  } else {
    parsed = parseTestOutput(text, stack);
  }
  if (!parsed.ok && guessCannotRead && !flagged) {
    throw new Refusal(
      `the guessed stack (${guessed}, from the project's files) cannot read the gate output, so the run cannot be graded by code.`,
      `name the parser for this output: \`bun run ${import.meta.path} check ${root} --stack <name>\`; or, when no parser reads it: \`bun run ${import.meta.path} check ${root} --no-count\`; or declare the command in verification.test_commands.`,
      `${ctx}, stack=${guessed}`,
    );
  }
  if (!parsed.ok) {
    throw new Refusal(
      `the gate output does not parse, so this is an incomplete run: ${parsed.reason}`,
      "re-run the gate to completion, writing its full output to the record's path.",
      `${ctx}, stack=${stack}`,
    );
  }
  const { total, failures, errors } = parsed.count;
  if (failures + errors > 0) {
    const titles = text
      .split("\n")
      .filter((l) => l.startsWith("(fail) "))
      .slice(0, 5)
      .map((l) => l.slice(7).trim());
    throw new Refusal(
      `the gate run has ${failures} failures and ${errors} errors; first failing: ${titles.join("; ") || "(none named)"}`,
      "fix the failing tests and re-run the gate from `start`.",
      `${ctx}, failures=${failures}, errors=${errors}`,
    );
  }
  refuseNonZeroExit();
  // A partial run is never a grade: no tests, or a filtered run, says nothing about the tree.
  if (total === 0) {
    throw new Refusal(
      "the gate run ran 0 tests, so it grades nothing.",
      "run the project's full test command into the record's path, then re-run check.",
      `${ctx}, total=0`,
    );
  }
  const filtered = bunSummaryFiltered(text);
  if (filtered !== null) {
    throw new Refusal(
      `the gate run left ${filtered[1]} tests filtered out, so it is a partial run.`,
      "run the full test command with no name or path filter, then re-run check.",
      `${ctx}, filtered=${filtered[1]}`,
    );
  }
  if (opts.lowerTotal !== undefined && opts.lowerTotal !== total) {
    throw new Refusal(
      `--lower-total ${opts.lowerTotal} does not match the run's total of ${total}.`,
      `re-run check with --lower-total ${total} only if that lower count is intended.`,
      `${ctx}, total=${total}`,
    );
  }
  const graded = `written-tree: graded ${total} tests, 0 failures, 0 errors`;
  if (rec.mode !== "files" || rec.changelogCiOwned || rec.unversioned || !rec.changelogPath) return graded;
  const file = join(root, String(rec.changelogPath));
  if (!inside(root, file)) {
    throw new Refusal(
      `the record's CHANGELOG path is outside the checkout: ${rec.changelogPath}`,
      "re-run `start`; never edit the record by hand.",
      `${ctx}, file=${file}`,
    );
  }
  let old: string;
  try {
    old = readFileSync(file, "utf-8");
  } catch (err) {
    const why = err instanceof Error ? err.message.split("\n")[0]! : String(err);
    throw new Refusal(
      `the CHANGELOG cannot be read: ${why}`,
      "restore the CHANGELOG the release files name, then re-run `start` and the gate.",
      `${ctx}, file=${file}`,
    );
  }
  const lines = old.split("\n");
  const start0 = lines.findIndex((l) => l.startsWith(`## [${rec.version}]`));
  const bad = (problem: string): Refusal =>
    new Refusal(
      `the CHANGELOG section for ${rec.version} ${problem}.`,
      "make the section end with exactly one `Total test count at release:` line, then re-run check.",
      `${ctx}, file=${file}`,
    );
  if (start0 < 0) throw bad("is missing");
  let end = lines.length;
  for (let i = start0 + 1; i < lines.length; i++) {
    if (lines[i]!.startsWith("## [")) {
      end = i;
      break;
    }
  }
  const CLOSING = /^Total test count at release: /;
  const hits: number[] = [];
  for (let i = start0 + 1; i < end; i++) if (CLOSING.test(lines[i]!)) hits.push(i);
  if (hits.length === 0) throw bad("has no closing line");
  if (hits.length > 1) throw bad("has more than one closing line");
  let lastNonBlank = -1;
  for (let i = start0 + 1; i < end; i++) if (lines[i]!.trim() !== "") lastNonBlank = i;
  if (hits[0] !== lastNonBlank) throw bad("has a closing line that is not the section's last line");
  const oldLine = lines[hits[0]!]!;
  const oldTotal = Number(/Total test count at release: (\d+) tests/.exec(oldLine)?.[1] ?? NaN);
  if (Number.isFinite(oldTotal) && total < oldTotal && opts.lowerTotal !== total) {
    throw new Refusal(
      `the written-tree run counted ${total} tests, fewer than the ${oldTotal} the closing line states: a partial run, or removed tests.`,
      `when tests were removed on purpose, re-run check with --lower-total ${total}; otherwise run the full suite again.`,
      `${ctx}, total=${total}, closing=${oldTotal}`,
    );
  }
  const newLine = renderClosingLine({ total, failures, errors });
  if (oldLine === newLine) return `${graded}; closing line kept`;
  if (headOrNull(root) !== rec.head || currentDigest(root) !== rec.digest) {
    throw new Refusal(
      "HEAD or the worktree digest changed before the closing line was rewritten.",
      "re-run `start`, then the gate, on the tree to be released.",
      ctx,
    );
  }
  const next = [...lines];
  next[hits[0]!] = newLine;
  const expected = next.join("\n");
  writeFileSync(file, expected);
  if (readFileSync(file, "utf-8") !== expected) {
    throw new Refusal(
      "the CHANGELOG read back differs from the bytes written.",
      "inspect the file and re-run check.",
      `${ctx}, file=${file}`,
    );
  }
  return `${graded}; closing line rewritten: ${oldLine} -> ${newLine}`;
}

export function check(root: string, opts: CheckOpts = {}): string {
  if (opts.noCount) return checkOnce(root, opts);
  const before = readRecord(root);
  if (before !== null && typeof before === "object" && before.verdict === "pass") {
    if (headOrNull(root) === before.passedHead && currentDigest(root) === before.passedDigest) {
      return `written-tree: answered from the record (no new run): ${before.summary}`;
    }
  }
  const summary = checkOnce(root, opts);
  const rec = readRecord(root);
  if (rec !== null && typeof rec === "object") {
    rec.passedHead = headOrNull(root);
    rec.passedDigest = currentDigest(root);
    rec.verdict = "pass";
    rec.summary = summary;
    writeFileSync(join(root, LEDGER, RECORD_NAME), JSON.stringify(rec, null, 2) + "\n");
  }
  return summary;
}

function refuse(r: Refusal): never {
  console.error([`Refusing: ${r.what}`, `Remedy: ${r.remedy}`, `Context: ${r.context}`].join("\n"));
  process.exit(1);
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const opts: CheckOpts = {};
  const pos: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--no-count") opts.noCount = true;
    else if (a === "--driven") opts.driven = true;
    else if (a === "--stack") opts.stack = argv[++i] ?? "";
    else if (a === "--lower-total") opts.lowerTotal = Number(argv[++i]);
    else pos.push(a);
  }
  const [verb, root, version] = pos;
  try {
    if (verb === "start" && root && version) {
      process.stdout.write(start(root, version) + "\n");
    } else if (verb === "check" && root) {
      process.stdout.write(check(root, opts) + "\n");
    } else {
      console.error("usage: release_written_tree.ts start <root> <version> | check <root>");
      process.exit(2);
    }
  } catch (err) {
    if (err instanceof Refusal) refuse(err);
    throw err;
  }
}
