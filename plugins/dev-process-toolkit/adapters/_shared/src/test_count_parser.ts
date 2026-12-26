// STE-73 AC-STE-73.12 — parse test-gate output into a `{ total, failures,
// errors }` triple for the CHANGELOG closing line:
//
//     Total test count at release: <N> tests, <F> failures, <E> errors.
//
// Stack dispatch table — bun / pytest / flutter are the three stacks
// /ship-milestone targets explicitly (AC-STE-73.12 enumerates these);
// `unknown` is the NFR-10 fallback that surfaces a "could not determine
// test count" refusal asking the user to specify or skip the line. New
// stacks should land via a new FR updating AC-STE-73.12 — adding them
// here without AC coverage is undocumented scope creep.

// STE-508: `skipped` is the fourth counter. It is reported ALONGSIDE the
// legacy three, never folded into `total` — the /ship-milestone CHANGELOG
// closing line reads exactly `total`/`failures`/`errors` and must render
// byte-identically for a skip-bearing run.
export interface TestCount {
  total: number;
  failures: number;
  errors: number;
  skipped: number;
}

/**
 * The three counters the CHANGELOG closing line states — `skipped` deliberately
 * excluded, per {@link renderClosingLine}'s note.
 *
 * Named once here because it is a CROSS-MODULE shape: the renderer takes it,
 * and `release_config`'s `BumpOptions.testCount` / `bumpChangelog` forward it
 * unchanged. Three separate spellings of the same `Pick<>` is how a fourth
 * counter gets folded into one of them and not the others.
 */
export type ClosingLineCount = Pick<TestCount, "total" | "failures" | "errors">;

export type TestCountParseResult =
  | { ok: true; count: TestCount }
  | { ok: false; reason: string };

/** Every stack a count parser dispatches on; `unknown` is the refusal fallback. `Stack` reads this list. */
export const STACKS = [
  "bun", "pytest", "flutter", "vitest", "cargo", "playwright", "jest",
  "mocha", "ava", "jasmine", "tap", "uvu", "node-test",
  "unknown",
] as const;
export type Stack = (typeof STACKS)[number];

// STE-323: Bun emits per-file `N pass` / `N fail` counters BEFORE the summary
// block in multi-file runs, so a `.exec()` first-match captures the first
// per-file count rather than the total. Use last-match (`matchAll` + take
// final group) for both counters. Hoisted so the pass-fallback and the
// fail-extractor share one implementation.
function lastCountedMatch(output: string, regex: RegExp): number | undefined {
  const matches = Array.from(output.matchAll(regex));
  if (matches.length === 0) return undefined;
  return Number(matches[matches.length - 1][1]);
}

// STE-508: skip counters must be last-match anchored on every stack — per-file
// `N skip` blocks precede bun's summary, a gate command running pytest twice
// lands two summary lines, and flutter prints a cumulative `~N` progress line
// per test — so an earlier counter would otherwise shadow the run total. Each
// stack's pattern lives here as a module-level `/g` constant handed to the
// hoisted `lastCountedMatch` helper: grouping the three side by side is what
// makes the per-runner spellings (`N skip` / `N skipped` / `~N`) comparable,
// and it is also required for pytest and flutter, whose function bodies
// STE-323 AC-323.5 audits for the absence of `matchAll` and inline `/g`
// literals. `matchAll` never mutates the shared `lastIndex`, so these
// constants are safe to reuse across calls.
const BUN_SKIPPED_RE = /(\d+)\s+skip\b/g;
const BUN_FAILED_RE = /(\d+)\s+fail\b/g;
// Bun's run summary is a block: after a blank line, counter lines (`N pass`,
// `N skip`, `N todo`, `N fail`) with other summary lines among them
// (`snapshots: +2 added`, `N expect() calls`), closed by `Ran N tests across M
// files.` — `test` and `file` in the singular when N or M is 1. `skip` and
// `todo` print only when non-zero, so a counter read anywhere but its own block
// can come from a test name (`renders 3 todo items`), a log line or another
// suite. A command that runs two suites (`a; b`, an npm script chaining with
// `;`) prints two blocks, and the first may be the red one: every block is read
// on its own and the blocks are summed.
const BUN_RAN_RE = /Ran (\d+) tests? across \d+ files?\b/;
const BUN_SUMMARY_COUNTER_RE = /^\s*(\d+)\s+(pass|fail|skip|todo|errors?)\b/;
// STE-966: bun prints `N error` (or `N errors`) when something failed outside a test; it is not a test.
const BUN_ERROR_RE = /^\s*(\d+)\s+errors?\b/gm;
const PYTEST_SKIPPED_RE = /(\d+)\s+skipped/g;
// The pytest counters read the LAST summary, like `skipped` above: a gate
// command running pytest twice, or a smoke step that prints its own
// `0 passed` before the real summary, otherwise hands the first run's count to
// the second run's verdict.
const PYTEST_PASSED_RE = /(\d+)\s+passed/g;
const PYTEST_FAILED_RE = /(\d+)\s+failed/g;
const PYTEST_ERRORS_RE = /(\d+)\s+errors?\b/g;
// STE-738 AC-STE-738.7: last-match per counter is not enough — a last summary
// that omits a counter (`5 passed` after `2 failed, 1 passed`) would borrow
// the earlier run's value. Every counter is therefore read from ONE line: the
// last line carrying any pytest counter.
const PYTEST_COUNTER_LINE_RE = /\d+\s+(?:passed|failed|skipped|errors?\b)/;

// A real summary ends with its timing (`… in 0.50s`, optionally `(0:00:00)`
// and the closing `=` rule), which a log line echoing a counter does not: the
// last timed counter line wins, and only a capture with no timed counter line
// falls back to the last counter line of any shape.
const PYTEST_TIMED_SUMMARY_RE = /\bin \d+(?:\.\d+)?s\b(?:\s*\(\d+:\d{2}:\d{2}\))?\s*=*\s*$/;

function lastPytestSummaryLine(output: string): string {
  const lines = output.split("\n").map((line) => line.trimEnd());
  let loose = "";
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!PYTEST_COUNTER_LINE_RE.test(lines[i])) continue;
    if (PYTEST_TIMED_SUMMARY_RE.test(lines[i])) return lines[i];
    if (loose === "") loose = lines[i];
  }
  return loose;
}
// M132: last-match alone is only half the guard for flutter. Gate commands run
// `flutter test 2>&1`, so a buffered stderr failure block flushes AFTER the
// final stdout progress line — and flutter's expanded reporter prints tildes
// inside expected/actual values and colon-laden stack frames. A bare `~(\d+)`
// sweep therefore lets a LATER non-counter shadow the real total, the mirror of
// the earlier-counter shadowing AC-STE-508.3 closed. Anchor on the counter's
// own shape instead: `~N` is a counter only inside a `+P ~S[ -F]:` progress
// line, i.e. immediately preceded by the pass counter and followed by the
// optional fail counter and the line's colon. Both flutter progress shapes
// (with and without `-N`) still match; prose tildes no longer can.
//
// The shape alone is still not enough: a test NAME can carry it. `flutter
// test` repeats every failing test's name in a `Failing tests:` block after
// the last progress line, so a test named `total +5 -0: rounding` put a later
// `+5 -0:` after the real totals and a red run read green. Every counter is
// therefore anchored to the start of a progress line too — its elapsed-time
// stamp is what no name or path repeats at the start of a line. test_core
// prints it as minutes and two-digit seconds with the minutes unbounded
// (`00:03`, and `100:03` past 100 minutes — never an hour field); an
// `H:MM:SS` stamp is accepted as well. One prefix may precede the stamp: a
// colon-free label and its colon (`app: 00:01 +3:`), as `melos run test`
// writes every line of a package's output. The label cannot contain a colon,
// so a `Failing tests:` line (`  test/a_test.dart: <name>`) only matches when
// the name itself opens with a stamp.
const FLUTTER_SKIPPED_RE = /^(?:[^\n:]*:\s+)?\s*\d+(?::\d{2}){1,2}\s+\+\d+\s+~(\d+)(?=\s*(?:-\d+)?\s*:)/gm;
// The pass and fail counters take the same anchoring. A real `flutter test`
// capture prints one cumulative progress line per test and opens with
// `00:00 +0: loading …`, so a first-match `+N` read 0 on every run and a
// first-match `-N` read the first failure (or any hyphen-digit in a path)
// rather than the run's total. Only the LAST progress line carries the totals:
// `+P` is on every progress line, and `~S` / `-F` print once non-zero and only
// grow, so each counter's last match inside the `+P[ ~S][ -F]:` shape is that
// line's value.
const FLUTTER_PASSED_RE = /^(?:[^\n:]*:\s+)?\s*\d+(?::\d{2}){1,2}\s+\+(\d+)(?=(?:\s+~\d+)?(?:\s+-\d+)?\s*:)/gm;
const FLUTTER_FAILED_RE = /^(?:[^\n:]*:\s+)?\s*\d+(?::\d{2}){1,2}\s+\+\d+(?:\s+~\d+)?\s+-(\d+)(?=\s*:)/gm;

/** One bun summary block: its `Ran N` and the counters printed above it. */
interface BunSummaryBlock {
  ran: number;
  counters: Map<string, number>;
}

/**
 * Every bun summary block in the capture, in order. A block is the `Ran` line
 * and the counter lines above it, up to the blank line bun prints before its
 * summary or the previous block's `Ran` line. Other summary lines
 * (`snapshots: …`, `N expect() calls`) are passed over, never treated as the
 * block's end. A counter seen a second time ends the block too: it belongs to
 * per-file counters printed right above the summary with no line between.
 */
function bunSummaryBlocks(output: string): BunSummaryBlock[] {
  const lines = output.split(/\r?\n/);
  const blocks: BunSummaryBlock[] = [];
  lines.forEach((line, i) => {
    const ran = BUN_RAN_RE.exec(line);
    if (!ran) return;
    const counters = new Map<string, number>();
    for (let j = i - 1; j >= 0; j--) {
      if (lines[j].trim() === "" || BUN_RAN_RE.test(lines[j])) break;
      const counter = BUN_SUMMARY_COUNTER_RE.exec(lines[j]);
      if (!counter) continue;
      const key = counter[2].startsWith("error") ? "error" : counter[2]; // `1 error`, `2 errors`: one key
      if (counters.has(key)) break;
      counters.set(key, Number(counter[1]));
    }
    blocks.push({ ran: Number(ran[1]), counters });
  });
  return blocks;
}

function parseBun(output: string): TestCountParseResult {
  const blocks = bunSummaryBlocks(output);
  // Every suite is read on its own and the suites are summed, so a red first
  // suite stays red. A suite's counters come from its own summary block; a
  // block that prints none (a trimmed or reformatted capture) falls back to
  // last-match over its own stretch of output — the lines after the previous
  // `Ran` line up to its own — never to a neighbouring suite's block. A
  // counter a block does not print is zero: bun omits `skip` and `todo` at
  // zero. `total` stays the `Ran N` sum (STE-683: pass + fail + skip,
  // AC-STE-683.2), and a todo test, which `Ran N` counts but never executes,
  // counts as not executed beside the skips — left out of both, it would read
  // downstream as a pass. Bun 1.3 prints a distinct `N error` line for an
  // error thrown outside any test (an unhandled error between tests, a file
  // that fails to load); it is read into `errors`, never into `fail` or the
  // total, since it is not a test (STE-966).
  if (blocks.length > 0) {
    const lines = output.split(/\r?\n/);
    let total = 0;
    let failures = 0;
    let errors = 0;
    let skipped = 0;
    let start = 0;
    let suite = 0;
    lines.forEach((line, i) => {
      if (!BUN_RAN_RE.test(line)) return;
      const { ran, counters } = blocks[suite++];
      total += ran;
      if (counters.size > 0) {
        failures += counters.get("fail") ?? 0;
        errors += counters.get("error") ?? 0;
        skipped += (counters.get("skip") ?? 0) + (counters.get("todo") ?? 0);
      } else {
        const segment = lines.slice(start, i).join("\n");
        failures += lastCountedMatch(segment, BUN_FAILED_RE) ?? 0;
        errors += lastCountedMatch(segment, BUN_ERROR_RE) ?? 0;
        skipped += lastCountedMatch(segment, BUN_SKIPPED_RE) ?? 0;
      }
      start = i + 1;
    });
    return { ok: true, count: { total, failures, errors, skipped } };
  }
  // Fallback: last `N pass` line (older Bun versions or truncated output).
  // STE-323: last-match, not first — Bun emits per-file `N pass` / `N fail`
  // counters before the summary in multi-file runs. STE-683: `total` carries
  // the `Ran N tests` meaning (pass + fail + skip), so downstream
  // `total - fail - skip` recovers the pass counter.
  const lastPass = lastCountedMatch(output, /(\d+)\s+pass\b/g);
  if (lastPass !== undefined) {
    const failures = lastCountedMatch(output, BUN_FAILED_RE) ?? 0;
    // STE-508: same last-match anchoring as `fail`.
    const skipped = lastCountedMatch(output, BUN_SKIPPED_RE) ?? 0;
    const errors = lastCountedMatch(output, BUN_ERROR_RE) ?? 0;
    return { ok: true, count: { total: lastPass + failures + skipped, failures, errors, skipped } };
  }
  return {
    ok: false,
    reason: "could not determine test count — Bun output lacks both `Ran N tests` summary and `N pass` summary line",
  };
}

function parsePytest(output: string): TestCountParseResult {
  const summary = lastPytestSummaryLine(output);
  const passedCount = lastCountedMatch(summary, PYTEST_PASSED_RE);
  const failedCount = lastCountedMatch(summary, PYTEST_FAILED_RE);
  const skippedCount = lastCountedMatch(summary, PYTEST_SKIPPED_RE);
  // A run where every test skipped prints only `N skipped`: that is zero
  // executed, the same reading bun and flutter give it, not an unparseable run.
  if (passedCount === undefined && failedCount === undefined && skippedCount === undefined) {
    return { ok: false, reason: "could not determine test count — no test counters in pytest output" };
  }
  const passed = passedCount ?? 0;
  const failed = failedCount ?? 0;
  const errors = lastCountedMatch(summary, PYTEST_ERRORS_RE) ?? 0;
  const skipped = skippedCount ?? 0;
  return { ok: true, count: { total: passed + failed + errors, failures: failed, errors, skipped } };
}

function parseFlutter(output: string): TestCountParseResult {
  const pass = lastCountedMatch(output, FLUTTER_PASSED_RE);
  if (pass === undefined) {
    return { ok: false, reason: "could not determine test count — no +N/-N counters in flutter output" };
  }
  const fail = lastCountedMatch(output, FLUTTER_FAILED_RE) ?? 0;
  const skipped = lastCountedMatch(output, FLUTTER_SKIPPED_RE) ?? 0;
  return { ok: true, count: { total: pass + fail, failures: fail, errors: 0, skipped } };
}

// STE-732: the three non-bun stacks below share pytest's `total` meaning —
// pass + fail, skips reported alongside and never folded in — so
// `deriveRunCounts`'s `total - fail` recovers the pass counter.

// Vitest prints `Test Files` (file counts) and `Tests` (test counts); only the
// latter is the run's count. Anchored on the line's own label at line start.
// STE-732: the three new parsers read FORCE_COLOR output too — Vitest dims the
// padded label so its line starts with ESC, Cargo colours the `ok` / `FAILED`
// word, Playwright wraps the whole footer line. SGR sequences are stripped
// before matching — and before bun / pytest / flutter parse too: a coloured
// capture puts SGR codes between a counter and its colon (`+3\x1b[0m:`), which
// no counter pattern spans, and they carry no count.
const SGR_RE = /\x1b\[[0-9;]*m/g;
const stripSgr = (output: string): string => output.replace(SGR_RE, "");

function parseVitest(raw: string): TestCountParseResult {
  const output = stripSgr(raw);
  const lines = Array.from(output.matchAll(/^\s*Tests\s+(.+)$/gm));
  if (lines.length === 0) {
    return { ok: false, reason: "could not determine test count — Vitest output lacks the `Tests` summary line" };
  }
  const line = lines[lines.length - 1][1];
  const n = (word: string): number => Number(new RegExp(`(\\d+)\\s+${word}\\b`).exec(line)?.[1] ?? 0);
  const passed = n("passed");
  // A test file that throws on import fails under `Test Files` yet adds nothing
  // to `Tests`, so a `Tests` line alone reads green. Every file failing on its
  // own tests already counts at least one failed test, so the larger of the two
  // counters is folded in — a mixed run is not counted twice.
  const fileLines = Array.from(output.matchAll(/^\s*Test Files\s+(.+)$/gm));
  const failedFiles = fileLines.length === 0 ? 0 : Number(/(\d+)\s+failed\b/.exec(fileLines[fileLines.length - 1][1])?.[1] ?? 0);
  const failed = Math.max(n("failed"), failedFiles);
  const skipped = n("skipped") + n("todo");
  // Unhandled errors (`Errors  N errors` under `Tests`) fail the run even when
  // every test passed; `total` folds them in as pytest's does.
  const errors = lastCountedMatch(output, /^\s*Errors\s+(\d+)\s+errors?\b/gm) ?? 0;
  return { ok: true, count: { total: passed + failed + errors, failures: failed, errors, skipped } };
}

// Cargo prints one `test result:` line per test binary (and one for doc-tests);
// the run's count is their sum.
const CARGO_TEST_FAILED_RE = /^error: test failed\b/m;
const CARGO_PROCESS_FAILED_RE = /process didn't exit successfully/;
function parseCargo(raw: string): TestCountParseResult {
  const output = stripSgr(raw);
  const results = Array.from(
    output.matchAll(/^test result: \w+\. (\d+) passed; (\d+) failed; (\d+) ignored;/gm),
  );
  if (results.length === 0) {
    return { ok: false, reason: "could not determine test count — Cargo output has no `test result:` line" };
  }
  let passed = 0;
  let failed = 0;
  let ignored = 0;
  for (const r of results) {
    passed += Number(r[1]);
    failed += Number(r[2]);
    ignored += Number(r[3]);
  }
  // A binary that crashes (stack overflow, SIGABRT) prints no `test result:`
  // line, so the other binaries' lines sum to fail 0. Cargo still reports the
  // run as failed; either signature line makes the run carry one error.
  const testFailed = CARGO_TEST_FAILED_RE.test(output);
  const processFailed = CARGO_PROCESS_FAILED_RE.test(output);
  const errors = failed === 0 && (testFailed || processFailed) ? 1 : 0;
  return { ok: true, count: { total: passed + failed + errors, failures: failed, errors, skipped: ignored } };
}

// The non-bun runners' shared result shapes (Playwright, Jest and the STE-889
// six): a refusal naming the runner and the summary its output lacks, and a
// count whose `total` is pass + fail with skips reported alongside.
const noSummary = (runner: string, what: string): TestCountParseResult => ({
  ok: false,
  reason: `could not determine test count — ${runner} output lacks ${what}`,
});

const passFailCount = (pass: number, fail: number, skipped: number): TestCountParseResult => ({
  ok: true,
  count: { total: pass + fail, failures: fail, errors: 0, skipped },
});

/** The last match of a global `re` in `output`, for runners whose summary is one line. */
function lastMatch(output: string, re: RegExp): RegExpMatchArray | undefined {
  const matches = Array.from(output.matchAll(re));
  return matches[matches.length - 1];
}

// Playwright's footer is one `N <outcome>` line per outcome; a flaky test
// passed on retry and counts as passed. Anchored on the whole footer line so a
// test title containing `9 passed` cannot be read as a counter.
function parsePlaywright(raw: string): TestCountParseResult {
  const output = stripSgr(raw);
  const footer = (word: string): number | undefined =>
    lastCountedMatch(output, new RegExp(`^\\s*(\\d+) ${word}(?: \\([^)]*\\))?\\s*$`, "gm"));
  const passed = footer("passed");
  const failed = footer("failed");
  const flaky = footer("flaky");
  const skipped = footer("skipped");
  // A global timeout stops the run: the test it stopped is `interrupted`, the
  // ones it never started `did not run`. Both are failures.
  const interrupted = footer("interrupted");
  const didNotRun = footer("did not run");
  const counters = [passed, failed, flaky, skipped, interrupted, didNotRun];
  // Spelled out, not `noSummary`: the STE-732 mutation suite anchors on this line.
  if (counters.every((c) => c === undefined)) {
    return { ok: false, reason: "could not determine test count — Playwright output lacks the summary footer" };
  }
  const pass = (passed ?? 0) + (flaky ?? 0);
  const fail = (failed ?? 0) + (interrupted ?? 0) + (didNotRun ?? 0);
  return passFailCount(pass, fail, skipped ?? 0);
}

// STE-882 AC-STE-882.5: Jest's run count is its `Tests:` summary line
// (`Tests:       2 failed, 1 skipped, 1 todo, 5 passed, 8 total`). The last
// such line wins, as the bun parser's last-match does, so a command running
// Jest twice reads its final run. `total` is pass + fail, skips and todos
// reported alongside, the same meaning the other non-bun stacks carry.
function parseJest(raw: string): TestCountParseResult {
  const last = lastMatch(stripSgr(raw), /^\s*Tests:\s+(.+)$/gm);
  if (last === undefined) return noSummary("Jest", "the `Tests:` summary line");
  const line = last[1];
  const n = (word: string): number => Number(new RegExp(`(\\d+)\\s+${word}\\b`).exec(line)?.[1] ?? 0);
  return passFailCount(n("passed"), n("failed"), n("skipped") + n("todo"));
}

// STE-889 AC-STE-889.2: the other non-bun runners. Each parser strips SGR and
// reads the LAST summary the output carries, as parseJest does, so a command
// running a suite twice reads its final run. `total` is pass + fail; pending,
// skipped and todo tests are reported alongside as skips (`passFailCount`).

/**
 * The last block of consecutive counter lines, as a word → count map. `read`
 * turns one line into its `[word, count]`, or `undefined` for a non-counter. A
 * block is a run of counter lines with nothing but blank lines between them, and
 * a repeated word starts a new block; `required`, when given, is a word the
 * block must carry to count as a summary.
 */
function lastCounterBlock(output: string, read: (line: string) => [string, number] | undefined, required?: string): Map<string, number> | undefined {
  const blocks: Array<Map<string, number>> = [];
  let current: Map<string, number> | undefined;
  for (const line of output.split(/\r?\n/)) {
    const counter = read(line);
    if (counter) {
      if (current === undefined || current.has(counter[0])) {
        current = new Map();
        blocks.push(current);
      }
      current.set(counter[0], counter[1]);
    } else if (line.trim() !== "") {
      current = undefined;
    }
  }
  const summaries = required === undefined ? blocks : blocks.filter((b) => b.has(required));
  return summaries.length === 0 ? undefined : summaries[summaries.length - 1];
}

/** A reader for counter lines whose pattern captures the word and the count, in that group order. */
const counterLine = (re: RegExp, word: number, count: number) => (line: string): [string, number] | undefined => {
  const m = re.exec(line);
  return m ? [m[word], Number(m[count])] : undefined;
};

// Mocha's spec reporter: `N passing (Tms)`, then `N failing` / `N pending`.
const MOCHA_COUNTER_RE = /^\s*(\d+) (passing|failing|pending)\b/;
function parseMocha(raw: string): TestCountParseResult {
  const block = lastCounterBlock(stripSgr(raw), counterLine(MOCHA_COUNTER_RE, 2, 1), "passing");
  if (block === undefined) return noSummary("mocha", "the `N passing` summary line");
  return passFailCount(block.get("passing") ?? 0, block.get("failing") ?? 0, block.get("pending") ?? 0);
}

// Ava's closing block: `N tests passed`, `N tests failed`, `N tests skipped`,
// `N tests todo` — each printed only when non-zero (`test` for 1).
const AVA_COUNTER_RE = /^\s*(\d+) tests? (passed|failed|skipped|todo)\b/;
function parseAva(raw: string): TestCountParseResult {
  const output = stripSgr(raw);
  const block = lastCounterBlock(output, counterLine(AVA_COUNTER_RE, 2, 1));
  if (block === undefined) return noSummary("ava", "the `N tests passed` / `N tests failed` summary");
  const passed = block.get("passed") ?? avaRunPassMarks(output);
  return passFailCount(passed, block.get("failed") ?? 0, (block.get("skipped") ?? 0) + (block.get("todo") ?? 0));
}

// Ava prints `N tests passed` only when nothing failed, so a failing run's
// summary has no pass counter. Its passes are then the per-test `✔` lines of
// the LAST run: those after the summary block that precedes the final one.
function avaRunPassMarks(output: string): number {
  const lines = output.split(/\r?\n/);
  const isCounter = (l: string): boolean => AVA_COUNTER_RE.test(l);
  let end = lines.length;
  while (end > 0 && !isCounter(lines[end - 1]!)) end--;
  while (end > 0 && (isCounter(lines[end - 1]!) || lines[end - 1]!.trim() === "")) end--;
  let start = end;
  while (start > 0 && !isCounter(lines[start - 1]!)) start--;
  return lines.slice(start, end).filter((l) => /^\s*✔ /.test(l)).length;
}

// Jasmine: `N specs, N failures[, N pending specs]`; every spec is one of the three.
const JASMINE_SUMMARY_RE = /^\s*(\d+) specs?, (\d+) failures?(?:, (\d+) pending specs?)?/gm;
function parseJasmine(raw: string): TestCountParseResult {
  const last = lastMatch(stripSgr(raw), JASMINE_SUMMARY_RE);
  if (last === undefined) return noSummary("jasmine", "the `N specs, N failures` summary line");
  const specs = Number(last[1]);
  const failures = Number(last[2]);
  const pending = Number(last[3] ?? 0);
  return passFailCount(specs - failures - pending, failures, pending);
}

// TAP summary comments (`# pass N`), shared by tap and node --test's TAP
// reporter; node's spec reporter prints the same counters after `ℹ`. A
// cancelled test is a failure.
const TAP_COUNTER_RE = /^\s*(?:#|ℹ) (pass|fail|cancelled|skip|skipped|todo|tests|suites|duration_ms) ([\d.]+)\s*$/;
function parseTapSummary(raw: string, runner: string): TestCountParseResult {
  const block = lastCounterBlock(stripSgr(raw), counterLine(TAP_COUNTER_RE, 1, 2), "pass");
  if (block === undefined) return noSummary(runner, "the `# pass N` summary comments");
  const fail = (block.get("fail") ?? 0) + (block.get("cancelled") ?? 0);
  const skipped = (block.get("skip") ?? 0) + (block.get("skipped") ?? 0) + (block.get("todo") ?? 0);
  return passFailCount(block.get("pass") ?? 0, fail, skipped);
}

// uvu: `Total:` (tests run, skips excluded), `Passed:`, `Skipped:`.
const UVU_COUNTER_RE = /^\s*(Total|Passed|Skipped|Duration):\s+([\d.]+)/;
function parseUvu(raw: string): TestCountParseResult {
  const block = lastCounterBlock(stripSgr(raw), counterLine(UVU_COUNTER_RE, 1, 2), "Total");
  if (block === undefined) return noSummary("uvu", "the `Total:` / `Passed:` summary");
  const total = block.get("Total") ?? 0;
  const passed = block.get("Passed") ?? 0;
  return passFailCount(passed, Math.max(total - passed, 0), block.get("Skipped") ?? 0);
}

// STE-732 AC-STE-732.4: the bun and pytest counters are loose enough to read a
// Vitest `Test Files  2 passed` or a Cargo `2 passed;` as a run, so a mislabelled
// stack refuses instead, naming the runner whose summary the output carries.
// Only the runner's whole summary shape counts — a Vitest `Test Files` line
// followed by its `Tests` line, a Cargo `test result:` line with its
// `N failed; N ignored;` tail — so a bun / pytest test that merely prints one
// such line keeps its v3.3.0 count. Detection reads through colour.
function detectForeignRunner(raw: string): "vitest" | "cargo" | undefined {
  const output = stripSgr(raw);
  if (/^\s*Test Files\s+\d+\s+\w+.*$[\s\S]*?^\s*Tests\s+\d+\s+\w+/m.test(output)) return "vitest";
  if (/^test result: \w+\. \d+ passed; \d+ failed; \d+ ignored;/m.test(output)) return "cargo";
  return undefined;
}

function refuseForeign(output: string, stack: "bun" | "pytest"): TestCountParseResult | undefined {
  const runner = detectForeignRunner(output);
  if (runner === undefined) return undefined;
  return {
    ok: false,
    reason: `could not determine test count — the output declared as ${stack} carries a ${runner} summary; declare stack \`${runner}\` for this command`,
  };
}

export function parseTestOutput(output: string, stack: Stack): TestCountParseResult {
  const plain = stripSgr(output);
  switch (stack) {
    case "bun":
      return refuseForeign(output, "bun") ?? parseBun(plain);
    case "pytest":
      return refuseForeign(output, "pytest") ?? parsePytest(plain);
    case "flutter":
      return parseFlutter(plain);
    case "vitest":
      return parseVitest(output);
    case "cargo":
      return parseCargo(output);
    case "playwright":
      return parsePlaywright(output);
    case "jest":
      return parseJest(output);
    case "mocha":
      return parseMocha(output);
    case "ava":
      return parseAva(output);
    case "jasmine":
      return parseJasmine(output);
    case "tap":
      return parseTapSummary(output, "tap");
    case "node-test":
      return parseTapSummary(output, "node --test");
    case "uvu":
      return parseUvu(output);
    case "unknown":
    default:
      return { ok: false, reason: "unknown stack — cannot parse test output" };
  }
}

// STE-545 AC-STE-545.5: the CHANGELOG closing line has exactly ONE renderer,
// and it lives here — beside the parser that produces the numbers it states.
// A second copy (M132 kept one inside its own suite) is how the rendered
// sentence and the asserted sentence drift apart without a single test going
// red. It reads exactly three fields: `skipped` is reported alongside the
// legacy three by `TestCount`, never folded in and never rendered here —
// AC-STE-508.6 pins the byte-identical three-field output for a skip-bearing
// run, so the parameter type deliberately excludes `skipped` rather than
// merely ignoring it.
export function renderClosingLine(count: ClosingLineCount): string {
  return `Total test count at release: ${count.total} tests, ${count.failures} failures, ${count.errors} errors.`;
}

// ---------------------------------------------------------------------------
// Command-line front door
// ---------------------------------------------------------------------------

// M137 (PR #76 review finding C6). This module is the PRODUCER of the number
// the CHANGELOG's closing line states, and `/ship-milestone`'s write-boundary
// check makes it load-bearing for a release-blocking refusal — while it sat in
// exactly the ordered-and-unreachable shape that made C5 a finding: zero
// `import.meta.main` occurrences, against three in each altitude scanner.
//
// Usage — `<stack>` is one of bun | pytest | flutter | vitest | cargo | playwright | jest |
// mocha | ava | jasmine | tap | uvu | node-test | unknown:
//
//     bun run test_count_parser.ts <stack> [path-to-captured-output]
//
// With a path it reads that file; with no path it reads stdin, so a gate run
// can be piped straight in. It EXECUTES AND MEASURES: the four counters it
// prints are `parseTestOutput`'s own, on whatever output it was handed, so two
// different runs print two different totals. Unparseable input exits non-zero
// carrying the parser's OWN reason — a second wording here could drift from
// the one every other consumer surfaces, and a front door that reports success
// on garbage is worse than no front door at all.
//
// Imported by /ship-milestone's callers and by the suite, where
// `import.meta.main` is false and this block never runs: the module stays
// side-effect-free at import.
if (import.meta.main) {
  const stack = (process.argv[2] ?? "unknown") as Stack;
  const path = process.argv[3];
  const output =
    path === undefined ? await Bun.stdin.text() : await Bun.file(path).text();
  const result = parseTestOutput(output, stack);
  if (!result.ok) {
    process.stderr.write(`test_count_parser: ${result.reason}\n`);
    process.exit(1);
  }
  const { total, failures, errors, skipped } = result.count;
  console.log(`total=${total}`);
  console.log(`failures=${failures}`);
  console.log(`errors=${errors}`);
  console.log(`skipped=${skipped}`);
}
