// STE-895 (M_8a3c35) — the pytest gate runs through uv or poetry when the
// project locks with them.
//
// AC-STE-895.1..6. `detectGate` is graded in-process on temp project trees;
// both front doors (`gate_capture.ts`, `capture_skip_baseline.ts`) are run as
// subprocesses with FAKE runners (`uv`, `poetry`, `python3`, `make`) on a
// private PATH, through the STE-730 fixture's harness
// (tests/_m_b2fdc0_ste730_fixture.ts): every fake appends its name, argv and
// cwd to a call log outside the project, so the test sees exactly which
// runner ran.
//
// AC-STE-895.7 (the full-suite run) is the orchestrator's gate run — no test
// here runs the suite.
//
// All names are synthetic.

import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { detectGate } from "../adapters/_shared/src/capture_skip_baseline";
import {
  SHIPPED_SRC,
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
} from "./_m_b2fdc0_ste730_fixture";

setDefaultTimeout(120_000);

afterAll(() => cleanupTemps());

/** A bare tree holding exactly `files` (relative path → body). No settings file. */
function tree(label: string, files: Record<string, string>): string {
  const root = realpathSync(tempDir(`ste895-${label}`));
  for (const [rel, body] of Object.entries(files)) {
    const path = join(root, rel);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, body);
  }
  return root;
}

const PYPROJECT = '[project]\nname = "synthetic"\nversion = "0.0.0"\n';
const LOCK = "# synthetic lock\n";

/** pytest: 3 passed, 1 failed, 2 skipped — distinct numbers per fake so a wrong runner shows. */
const UV_SUMMARY = ["============ 1 failed, 3 passed, 2 skipped in 0.01s ============"];
const POETRY_SUMMARY = ["============ 6 passed, 1 skipped in 0.01s ============"];
const PY3_SUMMARY = ["============ 50 passed in 0.01s ============"];
const MAKE_SUMMARY = ["============ 7 passed, 4 skipped in 0.10s ============"];

function allRunners(uvOut: readonly string[] = UV_SUMMARY) {
  return [
    { name: "uv", out: uvOut, exitCode: 0 },
    { name: "poetry", out: POETRY_SUMMARY },
    { name: "python3", out: PY3_SUMMARY },
    { name: "make", out: MAKE_SUMMARY },
  ];
}

// ===========================================================================
// AC-STE-895.1 — uv.lock → `uv run pytest`
// ===========================================================================

describe("AC-STE-895.1 — a uv.lock at the root runs pytest through uv", () => {
  test("detectGate on pyproject.toml + uv.lock (no settings) returns exactly {stack: pytest, command: [uv, run, pytest]}", () => {
    const root = tree("uv-detect", { "pyproject.toml": PYPROJECT, "uv.lock": LOCK });
    expect(detectGate(root)).toEqual({ stack: "pytest", command: ["uv", "run", "pytest"] });
  });

  test("gate_capture records one `uv run pytest` call and no python3 call", () => {
    const bin = makeBin("uv-gate", allRunners());
    const root = makeProject("uv-gate", { marker: "pyproject.toml", settings: null, files: { "uv.lock": LOCK } });
    const r = runGateCapture(SHIPPED_SRC, root, bin);
    expect(bin.calls().map((c) => ({ name: c.name, args: c.args })), show(r)).toEqual([{ name: "uv", args: ["run", "pytest"] }]);
  });

  test("gate_capture runs `uv run pytest` from the project root and prints uv's totals", () => {
    const bin = makeBin("uv-gate-totals", allRunners());
    const root = makeProject("uv-gate-totals", { marker: "pyproject.toml", settings: null, files: { "uv.lock": LOCK } });
    const r = runGateCapture(SHIPPED_SRC, root, bin);
    expect(bin.calls().map((c) => c.cwd), show(r)).toEqual([root]);
    expect(totalsLines(r), show(r)).toEqual(["gate_capture: pass 3, fail 1, skip 2"]);
  });
});

// ===========================================================================
// AC-STE-895.2 — poetry.lock → `poetry run pytest`; both → uv
// ===========================================================================

describe("AC-STE-895.2 — a poetry.lock runs pytest through poetry; uv.lock wins over it", () => {
  test("detectGate on pyproject.toml + poetry.lock returns [poetry, run, pytest]", () => {
    const root = tree("poetry-detect", { "pyproject.toml": PYPROJECT, "poetry.lock": LOCK });
    expect(detectGate(root)).toEqual({ stack: "pytest", command: ["poetry", "run", "pytest"] });
  });

  test("detectGate on pyproject.toml + uv.lock + poetry.lock returns [uv, run, pytest]", () => {
    const root = tree("both-detect", { "pyproject.toml": PYPROJECT, "uv.lock": LOCK, "poetry.lock": LOCK });
    expect(detectGate(root)).toEqual({ stack: "pytest", command: ["uv", "run", "pytest"] });
  });

  test("gate_capture on a poetry.lock tree records one `poetry run pytest` call and nothing else", () => {
    const bin = makeBin("poetry-gate", allRunners());
    const root = makeProject("poetry-gate", { marker: "pyproject.toml", settings: null, files: { "poetry.lock": LOCK } });
    const r = runGateCapture(SHIPPED_SRC, root, bin);
    expect(bin.calls().map((c) => ({ name: c.name, args: c.args })), show(r)).toEqual([{ name: "poetry", args: ["run", "pytest"] }]);
    expect(totalsLines(r), show(r)).toEqual(["gate_capture: pass 6, fail 0, skip 1"]);
  });
});

// ===========================================================================
// AC-STE-895.3 — no lock file → `python3 -m pytest` as before
// ===========================================================================

describe("AC-STE-895.3 — with no lock file at the root the gate stays python3 -m pytest", () => {
  test("detectGate on pytest.ini alone returns exactly [python3, -m, pytest]", () => {
    const root = tree("ini-detect", { "pytest.ini": "[pytest]\n" });
    expect(detectGate(root)).toEqual({ stack: "pytest", command: ["python3", "-m", "pytest"] });
  });

  test("detectGate on pyproject.toml alone returns exactly [python3, -m, pytest]", () => {
    const root = tree("pyproject-detect", { "pyproject.toml": PYPROJECT });
    expect(detectGate(root)).toEqual({ stack: "pytest", command: ["python3", "-m", "pytest"] });
  });

  test("lock files are looked for at the root only: a uv.lock in a subdirectory leaves python3 -m pytest", () => {
    const root = tree("nested-lock", { "pyproject.toml": PYPROJECT, "sub/uv.lock": LOCK, "sub/poetry.lock": LOCK });
    expect(detectGate(root)).toEqual({ stack: "pytest", command: ["python3", "-m", "pytest"] });
  });

  test("gate_capture on pytest.ini with no lock records one `python3 -m pytest` call", () => {
    const bin = makeBin("ini-gate", allRunners());
    const root = makeProject("ini-gate", { marker: "pytest.ini", settings: null });
    const r = runGateCapture(SHIPPED_SRC, root, bin);
    expect(bin.calls().map((c) => ({ name: c.name, args: c.args })), show(r)).toEqual([{ name: "python3", args: ["-m", "pytest"] }]);
    expect(totalsLines(r), show(r)).toEqual(["gate_capture: pass 50, fail 0, skip 0"]);
  });
});

// ===========================================================================
// AC-STE-895.4 — a declared test_commands list still wins over detection
// ===========================================================================

describe("AC-STE-895.4 — a declared verification.test_commands wins over lock detection", () => {
  test("gate_capture on a uv.lock tree with a declared list runs only the declared command — no uv, no python3", () => {
    const bin = makeBin("declared-gate", allRunners());
    const root = makeProject("declared-gate", {
      marker: "pyproject.toml",
      settings: settingsYaml([{ stack: "pytest", command: ["make", "test-api"] }]),
      files: { "uv.lock": LOCK },
    });
    const r = runGateCapture(SHIPPED_SRC, root, bin);
    expect(bin.calls().map((c) => ({ name: c.name, args: c.args })), show(r)).toEqual([{ name: "make", args: ["test-api"] }]);
    expect(totalsLines(r), show(r)).toEqual(["gate_capture: pass 7, fail 0, skip 4"]);
  });
});

// ===========================================================================
// AC-STE-895.5 — the skip baseline reads counts through uv
// ===========================================================================

describe("AC-STE-895.5 — capture_skip_baseline on a uv.lock tree runs uv run pytest and reads its count", () => {
  test("the capture names `uv run pytest` as its gate, records uv's skip count, and never says 'no readable count'", () => {
    const bin = makeBin("uv-base", allRunners());
    const root = makeProject("uv-base", { marker: "pyproject.toml", settings: null, files: { "uv.lock": LOCK }, git: true });
    const r = runBaselineCapture(SHIPPED_SRC, root, bin);
    expect(r.stderr, show(r)).not.toContain("no readable count");
    expect(r.exitCode, show(r)).toBe(0);
    expect(r.stdout, show(r)).toContain("via `uv run pytest` (pytest)");
    expect(baselineRecord(root)?.skipped, show(r)).toBe(2);
  });

  test("the baseline run calls uv exactly once with [run, pytest] and never python3", () => {
    const bin = makeBin("uv-base-calls", allRunners());
    const root = makeProject("uv-base-calls", { marker: "pyproject.toml", settings: null, files: { "uv.lock": LOCK }, git: true });
    const r = runBaselineCapture(SHIPPED_SRC, root, bin);
    expect(bin.calls().map((c) => ({ name: c.name, args: c.args })), show(r)).toEqual([{ name: "uv", args: ["run", "pytest"] }]);
  });
});

// ===========================================================================
// AC-STE-895.6 — unreadable table totals print a remedy naming test_commands
// ===========================================================================

describe("AC-STE-895.6 — unreadable table-gate totals print one remedy line naming verification.test_commands", () => {
  const NO_COUNT = ["ModuleNotFoundError: No module named pytest"];

  function unreadableRun(label: string): DoorRun {
    const bin = makeBin(label, [{ name: "python3", out: NO_COUNT, exitCode: 1 }]);
    const root = makeProject(label, { marker: "pytest.ini", settings: null });
    return runGateCapture(SHIPPED_SRC, root, bin);
  }

  function remedyLines(r: DoorRun): string[] {
    return r.stdout.split("\n").filter((l) => l.includes("verification.test_commands"));
  }

  test("exactly one stdout line names verification.test_commands", () => {
    const r = unreadableRun("remedy-one");
    expect(totalsLines(r)[0] ?? "", show(r)).toStartWith("gate_capture: totals unreadable — ");
    expect(remedyLines(r).length, show(r)).toBe(1);
  });

  test("the remedy line carries a pytest example and comes after the totals line", () => {
    const r = unreadableRun("remedy-order");
    const lines = r.stdout.split("\n");
    const totalsAt = lines.findIndex((l) => l.startsWith("gate_capture: totals unreadable — "));
    const remedyAt = lines.findIndex((l) => l.includes("verification.test_commands"));
    expect(totalsAt, show(r)).toBeGreaterThanOrEqual(0);
    expect(remedyAt, show(r)).toBeGreaterThan(totalsAt);
    expect(lines[remedyAt] ?? "", show(r)).toMatch(/pytest/);
  });

  test("the exit code is unchanged: an unreadable pytest table gate still exits 0 (AC-STE-662.7)", () => {
    const r = unreadableRun("remedy-exit");
    expect(r.exitCode, show(r)).toBe(0);
  });

  test("control: readable table totals print no remedy line", () => {
    const bin = makeBin("remedy-control", [{ name: "python3", out: PY3_SUMMARY }]);
    const root = makeProject("remedy-control", { marker: "pytest.ini", settings: null });
    const r = runGateCapture(SHIPPED_SRC, root, bin);
    expect(totalsLines(r), show(r)).toEqual(["gate_capture: pass 50, fail 0, skip 0"]);
    expect(remedyLines(r), show(r)).toEqual([]);
  });
});

// Fix round 1: the remedy's example must be a value the settings loader accepts.
describe("STE-895 — the unreadable-totals remedy example validates through the real loader", () => {
  test("the printed test_commands example loads as the detected { stack, command } entry", async () => {
    const { declaredTestCommands } = await import("../adapters/_shared/src/declared_test_commands");
    const bin = makeBin("remedy-valid", [{ name: "python3", out: ["ModuleNotFoundError: No module named pytest"], exitCode: 1 }]);
    const root = makeProject("remedy-valid", { marker: "pytest.ini", settings: null });
    const r = runGateCapture(SHIPPED_SRC, root, bin);
    const line = r.stdout.split("\n").find((l) => l.includes("verification.test_commands")) ?? "";
    const at = line.indexOf("test_commands: ", line.indexOf("e.g."));
    expect(at, show(r)).toBeGreaterThan(-1);
    const example = line.slice(at + "test_commands: ".length).trim();
    const declared = makeProject("remedy-valid-declared", {
      marker: "pytest.ini",
      settings: ["schema_version: 1", 'min_dpt_version: "3.0.0"', 'task_tracking: {"mode":"none"}', "verification:", `  test_commands: ${example}`, ""].join("\n"),
    });
    expect(declaredTestCommands(declared), example).toEqual([{ stack: "pytest", command: ["python3", "-m", "pytest"] }]);
  });
});

// Fix round 2: the example is the entry's shape; the command must print the runner's summary.
describe("STE-895 — the remedy says the declared command must print the summary line", () => {
  test("the remedy names the summary-line requirement and calls the example a shape", () => {
    const bin = makeBin("remedy-shape", [{ name: "python3", out: ["ModuleNotFoundError: No module named pytest"], exitCode: 1 }]);
    const root = makeProject("remedy-shape", { marker: "pytest.ini", settings: null });
    const r = runGateCapture(SHIPPED_SRC, root, bin);
    const line = r.stdout.split("\n").find((l) => l.includes("verification.test_commands")) ?? "";
    expect(line, show(r)).toMatch(/summary line/);
    expect(line, show(r)).toMatch(/\bshape\b/);
  });
});

// STE-901 (M_41a038): the example sits on the same line, so the remedy says "follows", not "below".
describe("AC-STE-901.5 — the remedy calls the example the one that follows", () => {
  test("the single test_commands line says 'the example that follows is the entry's shape' and never 'below'", () => {
    const bin = makeBin("remedy-follows", [{ name: "python3", out: ["ModuleNotFoundError: No module named pytest"], exitCode: 1 }]);
    const root = makeProject("remedy-follows", { marker: "pytest.ini", settings: null });
    const r = runGateCapture(SHIPPED_SRC, root, bin);
    const lines = r.stdout.split("\n").filter((l) => l.includes("verification.test_commands"));
    expect(lines.length, show(r)).toBe(1);
    expect(lines[0] ?? "", show(r)).toContain("the example that follows is the entry's shape, not a drop-in — e.g. test_commands: ");
    expect(lines[0] ?? "", show(r)).not.toMatch(/\bbelow\b/);
  });
});
