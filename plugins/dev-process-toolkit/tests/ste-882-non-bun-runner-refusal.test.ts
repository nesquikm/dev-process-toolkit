// STE-882 (M_6802bc) — the package.json row of the marker table yields `bun
// test` only when nothing in package.json points at another runner; otherwise
// both capture front doors refuse before spawning anything. Jest output can be
// counted once the command is declared.
//
// AC-STE-882.1 (one exported runner list; a dependency listing refuses),
// .2 (a `scripts.test` word, or `node --test`, refuses), .3 (`bun test` in
// scripts wins; no signal keeps the bun gate byte-identically, this repo's root
// included), .4 (both front doors refuse with a recording `bun` shim never
// called), .5 (Jest `Tests:` parser), .6 (declared jest entry accepted, run,
// counted; `skipNames` omitted). AC-STE-882.7 / .8 are gate-level: the STE-732
// suites run unedited and the full suite runs from the plugin root.
//
// Every spawned runner is a shim in a private temp bin directory, so nothing
// here can recurse into this repository's own suite. All package names are
// invented.

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import {
  BUN_SUMMARY,
  PLUGIN_ROOT,
  SHIPPED_SRC,
  STORE_REL,
  baselineRecord,
  cleanupTemps,
  makeBin,
  makeProject,
  runBaselineCapture,
  runGateCapture,
  settingsYaml,
  show,
  tempDir,
  totalsLines,
  type DoorRun,
  type FakeBin,
} from "./_m_b2fdc0_ste732_fixture";

setDefaultTimeout(180_000);

afterAll(() => cleanupTemps());

// Loaded dynamically so a missing export reads as a failed assertion, not a
// compile error that takes the whole file down.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const L: any = await import(join(SHIPPED_SRC, "stack_layout.ts"));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const B: any = await import(join(SHIPPED_SRC, "capture_skip_baseline.ts"));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const P: any = await import(join(SHIPPED_SRC, "test_count_parser.ts"));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const E: any = await import(join(SHIPPED_SRC, "deliver_stage_evidence.ts"));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const S: any = await import(join(SHIPPED_SRC, "project_settings.ts"));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const G: any = await import(join(SHIPPED_SRC, "gate_capture.ts"));

const RUNNERS = ["jest", "vitest", "mocha", "ava", "jasmine", "tap", "uvu"] as const;
const BUN_GATE = { stack: "bun", command: ["bun", "test"] };
const REPO_ROOT = resolve(PLUGIN_ROOT, "..", "..");

const pkg = (body: Record<string, unknown>): string => `${JSON.stringify({ name: "acme-widgets", private: true, ...body }, null, 2)}\n`;

const pkgProject = (label: string, body: Record<string, unknown>): string =>
  makeProject(label, { marker: "package.json", settings: null, files: { "package.json": pkg(body) } });

const wordRe = (w: string): RegExp => new RegExp(`(^|[^A-Za-z0-9_-])${w.replace(/[-]/g, "\\-")}($|[^A-Za-z0-9_-])`);

/** NFR-10 problems in a refusal string: verdict, `Remedy:` and `Context:` lines. */
function refusalProblems(refusal: unknown, runner: string): string[] {
  if (typeof refusal !== "string") return [`tableGateRefusal returned ${JSON.stringify(refusal)}, not a refusal string`];
  const lines = refusal.split("\n");
  const verdict = lines[0] ?? "";
  const remedy = lines.find((l) => /^Remedy:/.test(l)) ?? "";
  const others = RUNNERS.filter((r) => r !== runner && !runner.includes(r));
  return [
    wordRe(runner.split(" ")[0]!).test(verdict) ? null : `the verdict does not name \`${runner}\`: ${verdict}`,
    ...others.map((o) => (wordRe(o).test(verdict) ? `the verdict names \`${o}\`, which this fixture never mentions: ${verdict}` : null)),
    remedy === "" ? "no `Remedy:` line" : null,
    remedy.includes("verification.test_commands") ? null : `the Remedy line does not name verification.test_commands: ${remedy}`,
    lines.some((l) => /^Context:/.test(l)) ? null : "no `Context:` line",
  ].filter((p): p is string => p !== null);
}

// ===========================================================================
// AC-STE-882.1 — one exported runner list; a dependency listing refuses
// ===========================================================================

describe("AC-STE-882.1 — one exported constant lists the non-bun runners", () => {
  test("exactly one export of stack_layout is the list jest, vitest, mocha, ava, jasmine, tap, uvu", () => {
    const want = [...RUNNERS].sort();
    const matches = Object.entries(L).filter(
      ([, v]) => Array.isArray(v) && v.every((x) => typeof x === "string") && [...(v as string[])].sort().join(",") === want.join(","),
    );
    expect(matches.map(([k]) => k), `exports: ${Object.keys(L).join(", ")}`).toHaveLength(1);
  });
});

describe("AC-STE-882.1 — a runner in dependencies or devDependencies refuses, naming it and verification.test_commands", () => {
  for (const runner of RUNNERS) {
    for (const key of ["dependencies", "devDependencies"] as const) {
      test(`${runner} in ${key}`, () => {
        const root = pkgProject(`dep-${runner}-${key}`, { [key]: { "left-pad-ish": "^1.0.0", [runner]: "^1.0.0" } });
        expect(refusalProblems(L.tableGateRefusal(root), runner)).toEqual([]);
      });
    }
  }
});

// ===========================================================================
// AC-STE-882.2 — scripts.test names a runner as a word, or node --test
// ===========================================================================

describe("AC-STE-882.2 — scripts.test naming a runner refuses with no dependency listing", () => {
  const cases: Array<[string, string]> = [
    ["jest", "jest --ci"],
    ["jest", "npx jest --runInBand"],
    ["vitest", "vitest run"],
    ["mocha", "mocha 'test/**/*.spec.js'"],
    ["ava", "ava --verbose"],
    ["jasmine", "jasmine"],
    ["tap", "tap test/*.js"],
    ["uvu", "uvu tests"],
    ["node --test", "node --test test/"],
  ];
  for (const [runner, script] of cases) {
    test(`scripts.test = ${JSON.stringify(script)} → refusal naming ${runner}`, () => {
      const root = pkgProject(`script-${script.replace(/[^a-z]/gi, "")}`, {
        scripts: { test: script },
        devDependencies: { typescript: "^5.6.0" },
      });
      expect(refusalProblems(L.tableGateRefusal(root), runner)).toEqual([]);
      expect(B.detectGate(root)).toBeNull();
    });
  }

  test("a runner name only as part of a longer word is not a runner: `node ./scripts/tapestry.js && mochaccino` keeps bun", () => {
    const root = pkgProject("script-not-a-word", { scripts: { test: "node ./scripts/tapestry.js && mochaccino" } });
    expect(L.tableGateRefusal(root)).toBeNull();
    expect(B.detectGate(root)).toEqual(BUN_GATE);
  });
});

// ===========================================================================
// AC-STE-882.3 — bun test in scripts wins; no signal keeps bun byte-identically
// ===========================================================================

describe("AC-STE-882.3 — scripts.test invoking `bun test` keeps the bun gate whatever the dependencies list", () => {
  test("`bun test` + jest in devDependencies → no refusal, detectGate is bun", () => {
    const root = pkgProject("bun-wins-jest", { scripts: { test: "bun test" }, devDependencies: { jest: "^29.7.0" } });
    expect(L.tableGateRefusal(root)).toBeNull();
    expect(B.detectGate(root)).toEqual(BUN_GATE);
  });

  test("`bun test --coverage` + mocha in dependencies → no refusal, detectGate is bun", () => {
    const root = pkgProject("bun-wins-mocha", { scripts: { test: "bun test --coverage" }, dependencies: { mocha: "^10.0.0" } });
    expect(L.tableGateRefusal(root)).toBeNull();
    expect(B.detectGate(root)).toEqual(BUN_GATE);
  });

  test("this repository's own root carries no runner signal: no refusal, detectGate is bun", () => {
    expect(existsSync(join(REPO_ROOT, "package.json"))).toBe(true);
    expect(L.tableGateRefusal(REPO_ROOT)).toBeNull();
    expect(B.detectGate(REPO_ROOT)).toEqual(BUN_GATE);
  });
});

describe("AC-STE-882.3 — a no-signal package.json is byte-identical to the pre-fix code at the front door", () => {
  let BASE_SRC = "";

  beforeAll(() => {
    const top = Bun.spawnSync(["git", "-C", PLUGIN_ROOT, "rev-parse", "--show-toplevel"], { stdout: "pipe" }).stdout.toString().trim();
    const base = Bun.spawnSync(["git", "-C", top, "merge-base", "HEAD", "main"], { stdout: "pipe", stderr: "pipe" });
    if (base.exitCode !== 0) throw new Error(`no merge-base with main: ${base.stderr.toString()} — this guard never skips`);
    const sha = base.stdout.toString().trim();
    const prefix = PLUGIN_ROOT.slice(top.length + 1);
    const dest = tempDir("ste882-base-doors");
    const archive = Bun.spawnSync(
      ["/bin/sh", "-c", `git -C '${top}' archive '${sha}' '${prefix}/adapters' '${prefix}/templates' '${prefix}/.claude-plugin' | tar -x -C '${dest}'`],
      { stdout: "pipe", stderr: "pipe" },
    );
    if (archive.exitCode !== 0) throw new Error(`git archive failed: ${archive.stderr.toString()}`);
    BASE_SRC = join(dest, prefix, "adapters", "_shared", "src");
    if (!existsSync(join(BASE_SRC, "gate_capture.ts"))) throw new Error(`base extraction has no gate_capture.ts under ${BASE_SRC}`);
  });

  const argvOf = (bin: FakeBin): string[][] =>
    bin.calls().map((c) => [c.name, ...c.args.map((a) => a.replace(/--reporter-outfile=.*/, "--reporter-outfile=<tmp>")), c.cwd]);

  test("gate_capture on a copy of this repo's root package.json: same argv, stdout, stderr and exit as the merge-base", () => {
    const bin = makeBin("ste882-bi", [{ name: "bun", out: BUN_SUMMARY }]);
    const root = makeProject("ste882-bi", {
      marker: "package.json",
      settings: settingsYaml(),
      files: { "package.json": readFileSync(join(REPO_ROOT, "package.json"), "utf8") },
    });
    bin.reset();
    const now = runGateCapture(SHIPPED_SRC, root, bin);
    const nowArgv = argvOf(bin);
    bin.reset();
    const then = runGateCapture(BASE_SRC, root, bin);
    const thenArgv = argvOf(bin);
    expect(nowArgv, `NOW ${show(now)}\nBASE ${show(then)}`).toEqual(thenArgv);
    expect(nowArgv.map((a) => a[0])).toEqual(["bun"]);
    expect(now.stdout).toBe(then.stdout);
    expect(now.stderr).toBe(then.stderr);
    expect(now.exitCode).toBe(then.exitCode);
  });
});

// ===========================================================================
// AC-STE-882.4 — both front doors refuse a jest project without spawning
// ===========================================================================

const recordingBin = (label: string): FakeBin =>
  makeBin(label, [
    { name: "bun", out: BUN_SUMMARY },
    { name: "jest", out: ["Tests:       1 passed, 1 total"] },
    { name: "npx", out: ["Tests:       1 passed, 1 total"] },
  ]);

function doorRefusalProblems(r: DoorRun): string[] {
  const both = `${r.stdout}\n${r.stderr}`;
  const remedy = both.split("\n").find((l) => /Remedy:/.test(l)) ?? "";
  return [
    r.exitCode === 0 ? "the front door exited 0 — a refusal must exit non-zero" : null,
    /\bjest\b/.test(r.stderr) ? null : "stderr does not name jest",
    remedy.includes("verification.test_commands") ? null : "no Remedy line naming verification.test_commands",
    /Context:/.test(both) ? null : "no `Context:` line",
    totalsLines(r).length === 0 ? null : `a totals line was printed: ${totalsLines(r).join(" | ")}`,
  ].filter((p): p is string => p !== null);
}

const JEST_PKG = pkg({ scripts: { test: "jest" }, devDependencies: { jest: "^29.7.0", "acme-lint": "^0.1.0" } });

describe("AC-STE-882.4 — a jest project with no declared list: both front doors refuse, bun is never called", () => {
  test("gate_capture refuses; the recording bun shim (and every other shim) is never called", () => {
    const bin = recordingBin("jest-gate");
    const root = makeProject("jest-gate", { marker: "package.json", settings: settingsYaml(), files: { "package.json": JEST_PKG } });
    const r = runGateCapture(SHIPPED_SRC, root, bin);
    expect(bin.calls().map((c) => c.name), show(r)).toEqual([]);
    expect(doorRefusalProblems(r), show(r)).toEqual([]);
  });

  test("capture_skip_baseline refuses; no shim is called and no baseline is written", () => {
    const bin = recordingBin("jest-base");
    const root = makeProject("jest-base", { marker: "package.json", settings: settingsYaml(), files: { "package.json": JEST_PKG }, git: true });
    const r = runBaselineCapture(SHIPPED_SRC, root, bin);
    expect(bin.calls().map((c) => c.name), show(r)).toEqual([]);
    expect(doorRefusalProblems(r), show(r)).toEqual([]);
    expect(existsSync(join(root, STORE_REL)), show(r)).toBe(false);
    expect(baselineRecord(root)).toBeNull();
  });

  test("gate_capture refuses a scripts-only jest project (no dependency listing, no settings file); bun is never called", () => {
    const bin = recordingBin("jest-script-gate");
    const root = makeProject("jest-script-gate", {
      marker: "package.json",
      settings: null,
      files: { "package.json": pkg({ scripts: { test: "jest --ci" } }) },
    });
    const r = runGateCapture(SHIPPED_SRC, root, bin);
    expect(bin.calls().map((c) => c.name), show(r)).toEqual([]);
    expect(doorRefusalProblems(r), show(r)).toEqual([]);
  });
});

// ===========================================================================
// AC-STE-882.5 — jest joins Stack; the Tests: summary line is read
// ===========================================================================

const ESC = "\x1b";
const JEST = {
  allPass: [
    "PASS src/widget.test.js",
    "PASS src/gadget.test.js",
    "",
    "Test Suites: 2 passed, 2 total",
    "Tests:       7 passed, 7 total",
    "Snapshots:   0 total",
    "Time:        0.812 s, estimated 1 s",
    "Ran all test suites.",
  ],
  failed: [
    "FAIL src/widget.test.js",
    "  ● widget › renders the label",
    "",
    "    expect(received).toBe(expected)",
    "",
    "Test Suites: 1 failed, 1 passed, 2 total",
    "Tests:       2 failed, 5 passed, 7 total",
    "Snapshots:   0 total",
    "Time:        1.204 s",
  ],
  skipped: [
    "Test Suites: 1 skipped, 2 passed, 2 of 3 total",
    "Tests:       3 skipped, 6 passed, 9 total",
    "Snapshots:   0 total",
    "Time:        0.640 s",
  ],
  todo: [
    "Test Suites: 2 passed, 2 total",
    "Tests:       1 skipped, 2 todo, 4 passed, 7 total",
    "Snapshots:   0 total",
    "Time:        0.533 s",
  ],
  ansiFailed: [
    `${ESC}[1mTest Suites: ${ESC}[22m${ESC}[1m${ESC}[31m1 failed${ESC}[39m${ESC}[22m, ${ESC}[1m${ESC}[32m1 passed${ESC}[39m${ESC}[22m, 2 total`,
    `${ESC}[1mTests:       ${ESC}[22m${ESC}[1m${ESC}[31m1 failed${ESC}[39m${ESC}[22m, ${ESC}[1m${ESC}[33m1 skipped${ESC}[39m${ESC}[22m, ${ESC}[1m${ESC}[32m4 passed${ESC}[39m${ESC}[22m, 6 total`,
    `${ESC}[1mSnapshots:   ${ESC}[22m0 total`,
  ],
  twoSummaries: [
    "Tests:       9 failed, 1 passed, 10 total",
    "",
    "Tests:       3 passed, 3 total",
  ],
  noTestsLine: ["No tests found, exiting with code 1", "Run with `--passWithNoTests` to exit with code 0", "In /tmp/acme-widgets", "  12 files checked."],
} as const;

const text = (lines: readonly string[]): string => lines.map((l) => `${l}\n`).join("");

describe("AC-STE-882.5 — parseTestOutput(out, \"jest\") reads Jest's Tests: line", () => {
  const shapes: Array<[keyof typeof JEST, { pass: number; fail: number; skip: number }]> = [
    ["allPass", { pass: 7, fail: 0, skip: 0 }],
    ["failed", { pass: 5, fail: 2, skip: 0 }],
    ["skipped", { pass: 6, fail: 0, skip: 3 }],
    ["todo", { pass: 4, fail: 0, skip: 3 }],
    ["ansiFailed", { pass: 4, fail: 1, skip: 1 }],
    ["twoSummaries", { pass: 3, fail: 0, skip: 0 }],
  ];
  for (const [shape, want] of shapes) {
    test(`${shape}: failed→fail ${want.fail}, skipped+todo→skip ${want.skip}, passed→pass ${want.pass}`, () => {
      const parsed = P.parseTestOutput(text(JEST[shape]), "jest");
      expect(parsed.ok, JSON.stringify(parsed)).toBe(true);
      expect(parsed.count.failures + parsed.count.errors).toBe(want.fail);
      expect(parsed.count.skipped).toBe(want.skip);
      const counts = E.deriveRunCounts({ output: text(JEST[shape]), stack: "jest" });
      expect(counts).toEqual({ ok: true, ...want });
    });
  }

  test("output with no Tests: line gives no readable count", () => {
    const parsed = P.parseTestOutput(text(JEST.noTestsLine), "jest");
    expect(parsed.ok).toBe(false);
    expect(typeof parsed.reason).toBe("string");
    expect(parsed.reason).not.toMatch(/unknown stack/);
  });
});

// ===========================================================================
// AC-STE-882.6 — a declared jest entry: accepted, run, counted, skipNames omitted
// ===========================================================================

/** A shim that records its argv and prints Jest's summary on stderr, as Jest does. */
function jestShim(label: string, name: string, exitCode: number): { dir: string; path: string; calls: () => string[] } {
  const dir = tempDir(`ste882-shim-${label}`);
  const log = join(dir, "calls.log");
  const summary = join(dir, "summary.txt");
  writeFileSync(summary, text(["FAIL src/widget.test.js", "", "Test Suites: 1 failed, 2 passed, 3 total", "Tests:       1 failed, 1 skipped, 1 todo, 5 passed, 8 total", "Snapshots:   0 total"]));
  const path = join(dir, name);
  writeFileSync(path, `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\ncat '${summary}' >&2\nexit ${exitCode}\n`);
  chmodSync(path, 0o755);
  return { dir, path, calls: () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter((l) => l.length > 0) : []) };
}

const JEST_ENTRY = [{ stack: "jest", command: ["npx", "jest", "--ci"] }];

describe("AC-STE-882.6 — verification.test_commands accepts { stack: jest } and gate_capture runs it", () => {
  test("the settings loader returns the jest entry verbatim", () => {
    const root = makeProject("jest-settings", { marker: "package.json", settings: settingsYaml(JEST_ENTRY), files: { "package.json": JEST_PKG } });
    expect(S.loadProjectSection(root, "verification").test_commands).toEqual(JEST_ENTRY);
  });

  test("gate_capture runs the declared jest command and prints its counts; bun is never called", () => {
    const shim = jestShim("door", "npx", 1);
    const bun = makeBin("jest-door-bun", [{ name: "bun", out: BUN_SUMMARY }]);
    // The bun recorder's directory comes first on PATH; the jest shim's `npx` sits in its own.
    writeFileSync(join(bun.dir, "npx"), readFileSync(shim.path, "utf8"));
    chmodSync(join(bun.dir, "npx"), 0o755);
    const root = makeProject("jest-door", { marker: "package.json", settings: settingsYaml(JEST_ENTRY), files: { "package.json": JEST_PKG } });
    const r = runGateCapture(SHIPPED_SRC, root, bun);
    expect(shim.calls(), show(r)).toEqual(["jest --ci"]);
    expect(bun.calls().map((c) => c.name), show(r)).toEqual([]);
    expect(totalsLines(r), show(r)).toEqual(["gate_capture: pass 5, fail 1, skip 2"]);
    expect(r.exitCode, show(r)).toBe(0);
  });

  test("captureGateRun on stack jest omits the skipNames key (never null) and its totals read", () => {
    const shim = jestShim("inproc", "fake-jest", 1);
    const root = makeProject("jest-inproc", { marker: "package.json", settings: null, files: { "package.json": JEST_PKG } });
    const captured = G.captureGateRun(root, "jest", [shim.path, "--ci"]);
    expect(shim.calls()).toEqual(["--ci"]);
    expect(captured.stack).toBe("jest");
    expect(Object.hasOwn(captured, "skipNames"), JSON.stringify(captured)).toBe(false);
    expect(G.renderTotalsLine(captured)).toBe("gate_capture: pass 5, fail 1, skip 2");
  });
});
