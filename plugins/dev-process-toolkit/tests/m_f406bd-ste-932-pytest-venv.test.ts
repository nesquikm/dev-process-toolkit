// STE-932 (M_f406bd) — the pytest gate runs through the project's .venv when it
// has no lockfile (D2 of dpt#156, the part STE-895 left).
//
// AC-STE-932.1: .venv/bin/python with no lockfile → that interpreter, absolute.
// AC-STE-932.2: venv/bin/python alone → that one; both → .venv wins.
// AC-STE-932.3: a lockfile still wins over a venv; none of them → python3.
// AC-STE-932.4 (the full-suite run) is the orchestrator's gate run.
// AC-STE-932.5: a directory or a non-executable file at bin/python is passed over.
// AC-STE-932.6: the unreadable-totals hint shows the interpreter relative to the root.
// AC-STE-932.7: the gate_capture status lines naming the gate command do the same.
//
// detectGate is graded in-process on temp trees; the hint is read from a real
// gate_capture run. All names are synthetic.

import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { detectGate } from "../adapters/_shared/src/capture_skip_baseline";
import { SHIPPED_SRC, cleanupTemps, makeBin, makeProject, runGateCapture, show } from "./_m_b2fdc0_ste730_fixture";

const temps: string[] = [];

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
  cleanupTemps();
});

function project(files: readonly string[]): string {
  const root = mkdtempSync(join(tmpdir(), "dpt-ste932-"));
  temps.push(root);
  writeFileSync(join(root, "pyproject.toml"), "[project]\nname = \"probe\"\n");
  for (const rel of files) {
    mkdirSync(join(root, rel, ".."), { recursive: true });
    writeFileSync(join(root, rel), "", { mode: 0o755 });
  }
  return root;
}

describe("AC-STE-932.1 — a .venv interpreter runs the gate when there is no lockfile", () => {
  test("the command is the absolute .venv interpreter with -m pytest", () => {
    const root = project([".venv/bin/python"]);
    expect(detectGate(root)).toEqual({ stack: "pytest", command: [join(root, ".venv", "bin", "python"), "-m", "pytest"] });
  });
});

describe("AC-STE-932.2 — venv alone, and .venv over venv", () => {
  test("only venv/bin/python → that interpreter", () => {
    const root = project(["venv/bin/python"]);
    expect(detectGate(root)?.command).toEqual([join(root, "venv", "bin", "python"), "-m", "pytest"]);
  });

  test("both → .venv wins", () => {
    const root = project([".venv/bin/python", "venv/bin/python"]);
    expect(detectGate(root)?.command).toEqual([join(root, ".venv", "bin", "python"), "-m", "pytest"]);
  });
});

describe("AC-STE-932.3 — lockfiles still win; nothing at all keeps python3", () => {
  test("uv.lock beats a .venv", () => {
    expect(detectGate(project(["uv.lock", ".venv/bin/python"]))?.command).toEqual(["uv", "run", "pytest"]);
  });

  test("poetry.lock beats a .venv", () => {
    expect(detectGate(project(["poetry.lock", ".venv/bin/python"]))?.command).toEqual(["poetry", "run", "pytest"]);
  });

  test("no lockfile and no venv → python3 -m pytest", () => {
    expect(detectGate(project([]))?.command).toEqual(["python3", "-m", "pytest"]);
  });
});

describe("AC-STE-932.5 — only an executable file counts as an interpreter", () => {
  test("a directory at .venv/bin/python falls through to venv", () => {
    const root = project(["venv/bin/python"]);
    mkdirSync(join(root, ".venv", "bin", "python"), { recursive: true });
    expect(detectGate(root)?.command).toEqual([join(root, "venv", "bin", "python"), "-m", "pytest"]);
  });

  test("a non-executable file at .venv/bin/python falls through to venv", () => {
    const root = project([".venv/bin/python", "venv/bin/python"]);
    chmodSync(join(root, ".venv", "bin", "python"), 0o644);
    expect(detectGate(root)?.command).toEqual([join(root, "venv", "bin", "python"), "-m", "pytest"]);
  });

  test("nothing usable in either place ends at python3", () => {
    const root = project(["venv/bin/python"]);
    mkdirSync(join(root, ".venv", "bin", "python"), { recursive: true });
    chmodSync(join(root, "venv", "bin", "python"), 0o644);
    expect(detectGate(root)?.command).toEqual(["python3", "-m", "pytest"]);
  });
});

describe("AC-STE-932.6 — the unreadable-totals hint names the interpreter relative to the root", () => {
  test("the test_commands example shows .venv/bin/python and no absolute project path", () => {
    const bin = makeBin("ste932-hint", []);
    const root = makeProject("ste932-hint", { marker: "pytest.ini", settings: null });
    mkdirSync(join(root, ".venv", "bin"), { recursive: true });
    writeFileSync(join(root, ".venv", "bin", "python"), "#!/bin/sh\necho 'ModuleNotFoundError: No module named pytest'\nexit 1\n", { mode: 0o755 });
    const r = runGateCapture(SHIPPED_SRC, root, bin);
    const hint = r.stdout.split("\n").filter((l) => l.includes("verification.test_commands"));
    expect(hint.length, show(r)).toBe(1);
    expect(hint[0], show(r)).toContain('"command":[".venv/bin/python","-m","pytest"]');
    expect(hint[0], show(r)).not.toContain(root);
  });
});

describe("AC-STE-932.7 — the status lines naming the gate command print the interpreter relative to the root", () => {
  // pytest writes no machine-readable report, so only the "names no skips" line is
  // reachable here; "could not name its skips" and "N skip(s) named by" need a stack
  // whose runner writes a report (bun), which has no .venv interpreter to relativise.
  function venvProject(label: string): string {
    const root = makeProject(label, { marker: "pytest.ini", settings: null });
    mkdirSync(join(root, ".venv", "bin"), { recursive: true });
    writeFileSync(join(root, ".venv", "bin", "python"), "#!/bin/sh\necho '============ 3 passed in 0.10s ============'\nexit 0\n", { mode: 0o755 });
    return root;
  }

  test("the names-no-skips line shows .venv/bin/python -m pytest", () => {
    const bin = makeBin("ste932-status", []);
    const root = venvProject("ste932-status");
    const r = runGateCapture(SHIPPED_SRC, root, bin);
    const line = r.stdout.split("\n").filter((l) => l.startsWith("gate_capture:") && l.includes("names no skips"));
    expect(line.length, show(r)).toBe(1);
    expect(line[0], show(r)).toContain("`.venv/bin/python -m pytest` (pytest) names no skips");
  });

  test("no gate_capture line contains the project's absolute path, as given or real", () => {
    const bin = makeBin("ste932-abs", []);
    const root = venvProject("ste932-abs");
    const alias = join(mkdtempSync(join(tmpdir(), "dpt-ste932-alias-")), "proj");
    temps.push(join(alias, ".."));
    symlinkSync(root, alias);
    for (const given of [root, alias, realpathSync(root)]) {
      const r = runGateCapture(SHIPPED_SRC, given, bin);
      const lines = r.stdout.split("\n").filter((l) => l.startsWith("gate_capture:"));
      expect(lines.length, show(r)).toBeGreaterThan(0);
      for (const l of lines) {
        expect(l, show(r)).not.toContain(root);
        expect(l, show(r)).not.toContain(alias);
        expect(l, show(r)).not.toContain(realpathSync(root));
      }
      expect(r.stdout, show(r)).toContain("`.venv/bin/python -m pytest` (pytest)");
    }
  });
});
