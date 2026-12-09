// STE-932 (M_f406bd) — the pytest gate runs through the project's .venv when it
// has no lockfile (D2 of dpt#156, the part STE-895 left).
//
// AC-STE-932.1: .venv/bin/python with no lockfile → that interpreter, absolute.
// AC-STE-932.2: venv/bin/python alone → that one; both → .venv wins.
// AC-STE-932.3: a lockfile still wins over a venv; none of them → python3.
// AC-STE-932.4 (the full-suite run) is the orchestrator's gate run.
//
// detectGate is graded in-process on temp trees. All names are synthetic.

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { detectGate } from "../adapters/_shared/src/capture_skip_baseline";

const temps: string[] = [];

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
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
