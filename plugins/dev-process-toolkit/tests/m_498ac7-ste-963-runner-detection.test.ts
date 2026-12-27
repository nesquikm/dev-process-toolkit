// STE-963 (M_498ac7) — runner detection: a uv workspace member, a pinned
// Flutter SDK (fvm), and a missing runner program named by both front doors.
//
// AC-STE-963.1..7. AC-STE-963.8 is the full-suite gate: the orchestrator runs
// it once, no test here does. All names are synthetic.

import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { detectGate } from "../adapters/_shared/src/capture_skip_baseline";
import { flutterCommandFor, pytestCommandFor } from "../adapters/_shared/src/stack_layout";
import { parseTestOutput } from "../adapters/_shared/src/test_count_parser";
import { LOCK, MEMBER, UV_LAYOUTS, ws, type UvLayout } from "./fixtures/m_498ac7-ste-963/uv_layouts";
import {
  FLUTTER_SUMMARY,
  SHIPPED_SRC,
  baselineRecord,
  cleanupTemps,
  makeBin,
  makeProject,
  runBaselineCapture,
  runGateCapture,
  show,
  tempDir,
  totalsLines,
} from "./_m_b2fdc0_ste730_fixture";

setDefaultTimeout(120_000);
afterAll(() => cleanupTemps());

function git(cwd: string): void {
  const p = Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd, stdout: "pipe", stderr: "pipe" });
  if (p.exitCode !== 0) throw new Error(`git init failed: ${p.stderr.toString()}`);
}

/** A temp tree of `files`, with `git init` at `gitAt` (relative; "" = the tree root; null = no checkout at all). */
function tree(label: string, files: Record<string, string>, gitAt: string | null = ""): string {
  const root = realpathSync(tempDir(`ste963-${label}`));
  for (const [rel, body] of Object.entries(files)) {
    const path = join(root, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body);
  }
  if (gitAt !== null) {
    mkdirSync(join(root, gitAt), { recursive: true });
    git(join(root, gitAt));
  }
  return root;
}

const UV_LOCKED = ["uv", "run", "--locked", "pytest"];
const PY3 = ["python3", "-m", "pytest"];

/** A layout row's tree: a real `git init` where it says, or a worktree-style `.git` FILE at the root. */
function layoutTree(L: UvLayout, i: number): string {
  if (L.git !== "file") return tree(`uv-${i}`, L.files, L.git);
  const root = tree(`uv-${i}`, L.files, null);
  writeFileSync(join(root, ".git"), "gitdir: /nonexistent/worktrees/synthetic\n");
  return root;
}
const commandFor = (L: UvLayout, root: string): readonly string[] =>
  L.expected === "uv-locked" ? UV_LOCKED : L.expected === "venv" ? [join(root, L.member, ".venv/bin/python"), "-m", "pytest"] : PY3;

// ===========================================================================
// AC-STE-963.1 / .2 / .3 — the member check, graded on layouts real uv answered
// ===========================================================================

describe("AC-STE-963.1/.2/.3 — each layout resolves as real uv resolves it (fixtures/m_498ac7-ste-963/uv_layouts.ts)", () => {
  UV_LAYOUTS.forEach((L, i) => {
    test(`${L.name} (uv: ${L.uv})`, () => {
      const root = layoutTree(L, i);
      if (L.expected === "venv") chmodSync(join(root, L.member, ".venv/bin/python"), 0o755);
      expect(pytestCommandFor(join(root, L.member))).toEqual(commandFor(L, root));
    });
  });

  test("every row agrees with uv's own answer unless it names why it departs", () => {
    const disagree = UV_LAYOUTS.filter((L) => L.why === undefined && (L.uv === "member") !== (L.expected === "uv-locked")).map((L) => L.name);
    expect(disagree).toEqual([]);
    // the four layouts the review ran against uv are present, each graded python3
    for (const n of ["a tool-only pyproject.toml sits in between", "exclude's * crosses a /", "a braces pattern in members matches nothing", "a leading ! in members matches nothing"]) {
      expect(UV_LAYOUTS.find((L) => L.name === n)?.expected).toBe("python3");
    }
  });

  test("nothing in the member check throws: an unreadable folder under the workspace keeps today's command", () => {
    const r = layoutTree({ ...UV_LAYOUTS[0]!, files: { ...UV_LAYOUTS[0]!.files, "packages/locked/inner/README.md": "x\n" } }, 901);
    chmodSync(join(r, "packages/locked"), 0o000);
    try {
      // The members scan reaches the unreadable folder and the read throws (EACCES); the check
      // answers "not a member" instead, so the gate keeps `python3 -m pytest`.
      const ws = join(r, "pyproject.toml");
      writeFileSync(ws, readFileSync(ws, "utf8").replace('["packages/*"]', '["packages/*/*", "packages/*"]'));
      expect(() => pytestCommandFor(join(r, "packages/svc"))).not.toThrow();
      expect(pytestCommandFor(join(r, "packages/svc"))).toEqual(PY3);
    } finally {
      chmodSync(join(r, "packages/locked"), 0o755);
    }
  });

  test("detectGate on a member returns the pytest stack with the locked command", () => {
    const r = layoutTree(UV_LAYOUTS[0]!, 900);
    expect(detectGate(join(r, UV_LAYOUTS[0]!.member))).toEqual({ stack: "pytest", command: UV_LOCKED });
  });

  test("trees that resolve today resolve the same: poetry.lock, .venv-less plain project", () => {
    const p = tree("same-poetry", { "pyproject.toml": MEMBER, "poetry.lock": LOCK });
    expect(pytestCommandFor(p)).toEqual(["poetry", "run", "pytest"]);
    const q = tree("same-plain", { "pyproject.toml": MEMBER });
    expect(pytestCommandFor(q)).toEqual(PY3);
  });
});

// ===========================================================================
// AC-STE-963.4 — a root uv project keeps `uv run pytest`
// ===========================================================================

describe("AC-STE-963.4 — a root uv project is unchanged", () => {
  test("pyproject.toml + uv.lock at the root gives [uv, run, pytest]", () => {
    const r = tree("root-uv", { "pyproject.toml": MEMBER, "uv.lock": LOCK });
    expect(pytestCommandFor(r)).toEqual(["uv", "run", "pytest"]);
  });

  test("a root uv.lock beats an enclosing workspace listing the folder", () => {
    const r = tree("root-over-ws", { "pyproject.toml": ws('["packages/*"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER, "packages/svc/uv.lock": LOCK });
    expect(pytestCommandFor(join(r, "packages/svc"))).toEqual(["uv", "run", "pytest"]);
  });
});

// ===========================================================================
// AC-STE-963.5 — fvm pin
// ===========================================================================

describe("AC-STE-963.5 — a .fvmrc selects fvm flutter test", () => {
  const FVM = ["fvm", "flutter", "test"];
  const BARE = ["flutter", "test"];

  test(".fvmrc at the package root", () => {
    const r = tree("fvm-root", { "pubspec.yaml": "name: synthetic\n", ".fvmrc": '{"flutter":"3.99.0"}\n' });
    expect(flutterCommandFor(r)).toEqual(FVM);
    expect(detectGate(r)).toEqual({ stack: "flutter", command: FVM });
  });

  test(".fvmrc in a parent of the package root, under the git top level", () => {
    const r = tree("fvm-parent", { "app/pubspec.yaml": "name: synthetic\n", ".fvmrc": "{}\n" });
    expect(flutterCommandFor(join(r, "app"))).toEqual(FVM);
    expect(detectGate(join(r, "app"))).toEqual({ stack: "flutter", command: FVM });
  });

  test("no .fvmrc gives the bare command", () => {
    const r = tree("fvm-none", { "pubspec.yaml": "name: synthetic\n" });
    expect(flutterCommandFor(r)).toEqual(BARE);
  });

  test("a .fvmrc above the git top level is ignored", () => {
    const r = tree("fvm-above", { "pkg/pubspec.yaml": "name: synthetic\n", ".fvmrc": "{}\n" }, "pkg");
    expect(flutterCommandFor(join(r, "pkg"))).toEqual(BARE);
  });

  test("outside any git checkout only the package root's own .fvmrc counts", () => {
    const up = tree("fvm-nogit-up", { "app/pubspec.yaml": "name: synthetic\n", ".fvmrc": "{}\n" }, null);
    const own = tree("fvm-nogit-own", { "pubspec.yaml": "name: synthetic\n", ".fvmrc": "{}\n" }, null);
    expect([flutterCommandFor(join(up, "app")), flutterCommandFor(own)]).toEqual([BARE, FVM]);
  });

  test("the .fvmrc contents are never read: an empty file and binary junk both select fvm", () => {
    const a = tree("fvm-empty", { "pubspec.yaml": "name: synthetic\n", ".fvmrc": "" });
    const b = tree("fvm-junk", { "pubspec.yaml": "name: synthetic\n", ".fvmrc": "\u0000\u0001 not json {{{" });
    expect([flutterCommandFor(a), flutterCommandFor(b)]).toEqual([FVM, FVM]);
  });

  test("captureSkipBaseline runs fvm flutter test for a pinned project", () => {
    const bin = makeBin("fvm-base", [
      { name: "fvm", out: FLUTTER_SUMMARY },
      { name: "flutter", out: ["00:01 +99: All tests passed!"] },
    ]);
    const root = makeProject("fvm-base", { marker: "pubspec.yaml", settings: null, files: { ".fvmrc": "{}\n" }, git: true });
    const r = runBaselineCapture(SHIPPED_SRC, root, bin);
    expect(bin.calls().map((c) => ({ name: c.name, args: c.args })), show(r)).toEqual([{ name: "fvm", args: ["flutter", "test"] }]);
    expect(baselineRecord(root)?.skipped, show(r)).toBe(1);
  });

  test("gate_capture runs fvm flutter test for a pinned project", () => {
    const bin = makeBin("fvm-gate", [{ name: "fvm", out: FLUTTER_SUMMARY }]);
    const root = makeProject("fvm-gate", { marker: "pubspec.yaml", settings: null, files: { ".fvmrc": "{}\n" } });
    const r = runGateCapture(SHIPPED_SRC, root, bin);
    expect(bin.calls().map((c) => c.name), show(r)).toEqual(["fvm"]);
    expect(totalsLines(r), show(r)).toEqual(["gate_capture: pass 5, fail 0, skip 1"]);
  });
});

// ===========================================================================
// AC-STE-963.6 — recorded fvm output parses like its bare twin
// ===========================================================================

describe("AC-STE-963.6 — fvm flutter test output parses to the bare count", () => {
  const dir = join(import.meta.dir, "fixtures", "m_498ac7-ste-963");
  const bare = readFileSync(join(dir, "flutter-test.txt"), "utf-8");
  const fvm = readFileSync(join(dir, "fvm-flutter-test.txt"), "utf-8");

  test("the bare twin reads total 8, 1 failure, 1 skip (literal)", () => {
    expect(parseTestOutput(bare, "flutter")).toEqual({ ok: true, count: { total: 8, failures: 1, errors: 0, skipped: 1 } });
  });

  test("the fvm recording reads the same count", () => {
    expect(parseTestOutput(fvm, "flutter")).toEqual({ ok: true, count: { total: 8, failures: 1, errors: 0, skipped: 1 } });
  });
});

// ===========================================================================
// AC-STE-963.7 — a missing runner program is named first
// ===========================================================================

describe("AC-STE-963.7 — a missing runner program is named before the totals line", () => {
  const UV_SUMMARY = ["============ 1 failed, 3 passed, 2 skipped in 0.01s ============"];
  /** A PATH holding the fake bin and the system dirs only, so a host `uv`/`fvm` cannot leak in. */
  const pathWithout = (binDir: string) => ({ PATH: `${binDir}:/usr/bin:/bin` });

  function noteIndex(lines: string[], program: string, command: string): number {
    return lines.findIndex((l) => l.includes(program) && l.includes(command) && /install/i.test(l) && l.includes("verification.test_commands"));
  }

  test("gate_capture names missing uv and its command before 'totals unreadable'", () => {
    const bin = makeBin("miss-uv", [{ name: "python3", out: ["============ 50 passed in 0.01s ============"] }]);
    const root = makeProject("miss-uv", { marker: "pyproject.toml", settings: null, files: { "uv.lock": LOCK } });
    const r = runGateCapture(SHIPPED_SRC, root, bin, pathWithout(bin.dir));
    const lines = r.stdout.split("\n");
    const note = noteIndex(lines, "uv", "uv run pytest");
    const totals = lines.findIndex((l) => l.startsWith("gate_capture: totals unreadable"));
    expect(note, show(r)).toBeGreaterThanOrEqual(0);
    expect(totals, show(r)).toBeGreaterThan(note);
  });

  test("gate_capture names missing fvm for a pinned Flutter project", () => {
    const bin = makeBin("miss-fvm", [{ name: "flutter", out: FLUTTER_SUMMARY }]);
    const root = makeProject("miss-fvm", { marker: "pubspec.yaml", settings: null, files: { ".fvmrc": "{}\n" } });
    const r = runGateCapture(SHIPPED_SRC, root, bin, pathWithout(bin.dir));
    const lines = r.stdout.split("\n");
    const note = noteIndex(lines, "fvm", "fvm flutter test");
    const totals = lines.findIndex((l) => l.startsWith("gate_capture: totals unreadable"));
    expect(note, show(r)).toBeGreaterThanOrEqual(0);
    expect(totals, show(r)).toBeGreaterThan(note);
  });

  test("gate_capture names missing poetry", () => {
    const bin = makeBin("miss-poetry", []);
    const root = makeProject("miss-poetry", { marker: "pyproject.toml", settings: null, files: { "poetry.lock": LOCK } });
    const r = runGateCapture(SHIPPED_SRC, root, bin, pathWithout(bin.dir));
    expect(noteIndex(r.stdout.split("\n"), "poetry", "poetry run pytest"), show(r)).toBeGreaterThanOrEqual(0);
  });

  test("captureSkipBaseline's error carries the same sentence before 'produced no readable count'", () => {
    const bin = makeBin("miss-uv-base", []);
    const root = makeProject("miss-uv-base", { marker: "pyproject.toml", settings: null, files: { "uv.lock": LOCK }, git: true });
    const r = runBaselineCapture(SHIPPED_SRC, root, bin, pathWithout(bin.dir));
    const text = r.stderr + r.stdout;
    const note = text.search(/uv[^\n]*uv run pytest[^\n]*install[^\n]*verification\.test_commands/i);
    const readable = text.indexOf("produced no readable count");
    expect(readable, show(r)).toBeGreaterThanOrEqual(0);
    expect(note, show(r)).toBeGreaterThanOrEqual(0);
    expect(note, show(r)).toBeLessThan(readable);
  });

  test("control: with uv on PATH no install line appears and the totals are unchanged", () => {
    const bin = makeBin("have-uv", [{ name: "uv", out: UV_SUMMARY }]);
    const root = makeProject("have-uv", { marker: "pyproject.toml", settings: null, files: { "uv.lock": LOCK } });
    const r = runGateCapture(SHIPPED_SRC, root, bin, pathWithout(bin.dir));
    expect(r.stdout.split("\n").filter((l) => /install/i.test(l)), show(r)).toEqual([]);
    expect(totalsLines(r), show(r)).toEqual(["gate_capture: pass 3, fail 1, skip 2"]);
    expect(r.exitCode, show(r)).toBe(0);
  });
});
