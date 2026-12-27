// STE-900 (M_41a038) — projects can let chosen commit types land on trunk.
//
// The opt-in setting `branching.trunk_ok_types` (default `[ci]`, must hold
// `ci`, closed to the 11 Conventional Commits types the commit-msg hook
// accepts), the reader `adapters/_shared/src/trunk_ok.ts`, the optional
// `trunkOkTypes` list on `requireCommittableBranch`, and the prose that names
// them.
//
// AC map (AC-STE-900.N):
//   .1  default-gate parity — literal fixtures captured from main at a96eb3da
//   .2  the gate with an explicit list
//   .3  key order, NEW_KEYS, the `get nosuch` refusal list
//   .4  the default on every tree shape; `get branching`
//   .5  the closed-set validator, section isolation, mutation control
//   .6  CONVENTIONAL_COMMIT_TYPES equals the hook's `cc_re` alternation
//   .7  the reader CLI
//   .8  skill prose; /setup untouched; AC-STE-710.16 unamended
//   .9  the `branch_gate_skipped_trunk_ok` capability key
//   .10 docs/settings-reference.md `branching` section
//   .11 STE-228 archive frozen; FR Notes; README
//   .12 CLAUDE.md template; legacy_paths.ts frozen
//   .13 full suite — no test of its own

import { readSpecFile } from "./_spec_tree";
import { afterAll, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import * as GATE from "../adapters/_shared/src/require_committable_branch";
import * as PS from "../adapters/_shared/src/project_settings";
import * as CAP from "../adapters/_shared/src/closing_summary_capability_keys";
import * as TRUNK from "../adapters/_shared/src/spec_write_trunk_invocation_path";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const REPO_ROOT = join(PLUGIN_ROOT, "..", "..");
const SRC = join(PLUGIN_ROOT, "adapters", "_shared", "src");
const GATE_FILE = join(SRC, "require_committable_branch.ts");
const SETTINGS_MODULE = join(SRC, "project_settings.ts");
const READER = join(SRC, "trunk_ok.ts");
/** The trunk commit the parity fixtures were captured from. */
const BASE = "a96eb3da";

const read = (p: string): string => readFileSync(p, "utf-8");
/** A file's bytes at BASE, by repo-relative path. */
function atBase(repoRel: string): string {
  const p = Bun.spawnSync(["git", "-C", REPO_ROOT, "show", `${BASE}:${repoRel}`], { stdout: "pipe", stderr: "pipe" });
  if (p.exitCode !== 0) throw new Error(`git show ${BASE}:${repoRel} failed: ${p.stderr.toString()}`);
  return p.stdout.toString();
}

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
function tempDir(label: string): string {
  const d = mkdtempSync(join(tmpdir(), `dpt-900-${label}-`));
  dirs.push(d);
  return d;
}

// ---------------------------------------------------------------- tree fixtures

/** A settings-file tree; `body` is appended under the header. */
function settingsTree(body: string, floor = "3.0.0"): string {
  const root = tempDir("settings");
  writeFileSync(join(root, "CLAUDE.md"), "# Fixture\n");
  mkdirSync(join(root, "specs"), { recursive: true });
  writeFileSync(join(root, "specs", "settings.yaml"), `schema_version: 1\nmin_dpt_version: ${floor}\n${body}`);
  return root;
}
/** A legacy tree: a CLAUDE.md `## Docs` home, no settings file. */
function legacyTree(): string {
  const root = tempDir("legacy");
  writeFileSync(join(root, "CLAUDE.md"), "# P\n\n## Docs\n\nuser_facing_mode: true\npackages_mode: false\n");
  return root;
}
/** A tree with no home at all. */
function noneTree(): string {
  return tempDir("none");
}
/** A project's own (foreign) specs/settings.yaml: no column-0 `min_dpt_version`. */
function foreignTree(): string {
  const root = tempDir("foreign");
  mkdirSync(join(root, "specs"), { recursive: true });
  writeFileSync(join(root, "specs", "settings.yaml"), "openapi: 3.0.0\ninfo:\n  title: Synthetic API\n  version: 1.0.0\npaths: {}\n");
  return root;
}

function run(args: string[]): { code: number; stdout: string; stderr: string } {
  const p = Bun.spawnSync(["bun", "run", ...args], { cwd: PLUGIN_ROOT, stdout: "pipe", stderr: "pipe" });
  return { code: p.exitCode ?? -1, stdout: p.stdout.toString(), stderr: p.stderr.toString() };
}

// ---------------------------------------------------------------- gate harness

const CC_TYPES_LITERAL = ["feat", "fix", "docs", "style", "refactor", "perf", "test", "build", "ci", "chore", "revert"];
const PROPOSED = "feat/ste-1-x";

interface Recorded {
  result: unknown;
  prompts: string[];
  calls: string[];
}
function drive(branch: string, type: string, auto: boolean, trunkOkTypes?: string[]): Recorded {
  const prompts: string[] = [];
  const calls: string[] = [];
  const deps = {
    branchExistsLocally: () => false,
    branchExistsRemotely: () => false,
    checkoutNewBranch: (n: string) => {
      calls.push(`checkout:${n}`);
    },
    prompt: (m: string) => {
      prompts.push(m);
      return "Y";
    },
    rollbackStaging: () => {
      calls.push("rollback");
    },
  };
  const opts: Record<string, unknown> = { commitType: type, proposedBranchName: PROPOSED, currentBranch: branch, isAutoMode: auto, stagedPaths: ["a.ts"] };
  if (trunkOkTypes !== undefined) opts.trunkOkTypes = trunkOkTypes;
  const result = GATE.requireCommittableBranch(opts as unknown as Parameters<typeof GATE.requireCommittableBranch>[0], deps);
  return { result, prompts, calls };
}

// ===========================================================================
// AC-STE-900.1 — byte-identical default behaviour
// ===========================================================================

/**
 * Captured once by running require_committable_branch.ts as it stood at main
 * a96eb3da, with the deps above (no collisions, prompt answers `Y`), for
 * every (branch, type, mode). Literal data — never recomputed here.
 */
const PARITY: Record<string, Recorded> = {
  "main|feat|interactive": {"result": {"outcome": "created", "branchName": "feat/ste-1-x"}, "prompts": ["Current branch \"main\" is protected and commit type \"feat\" is not in TRUNK_OK_TYPES (ci). Proposed branch: feat/ste-1-x\n[Y] create / [e] edit / [n] abort: "], "calls": ["checkout:feat/ste-1-x"]},
  "main|feat|auto": {"result": {"outcome": "created", "branchName": "feat/ste-1-x", "defaultApplied": true}, "prompts": [], "calls": ["checkout:feat/ste-1-x"]},
  "main|fix|interactive": {"result": {"outcome": "created", "branchName": "feat/ste-1-x"}, "prompts": ["Current branch \"main\" is protected and commit type \"fix\" is not in TRUNK_OK_TYPES (ci). Proposed branch: feat/ste-1-x\n[Y] create / [e] edit / [n] abort: "], "calls": ["checkout:feat/ste-1-x"]},
  "main|fix|auto": {"result": {"outcome": "created", "branchName": "feat/ste-1-x", "defaultApplied": true}, "prompts": [], "calls": ["checkout:feat/ste-1-x"]},
  "main|docs|interactive": {"result": {"outcome": "created", "branchName": "feat/ste-1-x"}, "prompts": ["Current branch \"main\" is protected and commit type \"docs\" is not in TRUNK_OK_TYPES (ci). Proposed branch: feat/ste-1-x\n[Y] create / [e] edit / [n] abort: "], "calls": ["checkout:feat/ste-1-x"]},
  "main|docs|auto": {"result": {"outcome": "created", "branchName": "feat/ste-1-x", "defaultApplied": true}, "prompts": [], "calls": ["checkout:feat/ste-1-x"]},
  "main|style|interactive": {"result": {"outcome": "created", "branchName": "feat/ste-1-x"}, "prompts": ["Current branch \"main\" is protected and commit type \"style\" is not in TRUNK_OK_TYPES (ci). Proposed branch: feat/ste-1-x\n[Y] create / [e] edit / [n] abort: "], "calls": ["checkout:feat/ste-1-x"]},
  "main|style|auto": {"result": {"outcome": "created", "branchName": "feat/ste-1-x", "defaultApplied": true}, "prompts": [], "calls": ["checkout:feat/ste-1-x"]},
  "main|refactor|interactive": {"result": {"outcome": "created", "branchName": "feat/ste-1-x"}, "prompts": ["Current branch \"main\" is protected and commit type \"refactor\" is not in TRUNK_OK_TYPES (ci). Proposed branch: feat/ste-1-x\n[Y] create / [e] edit / [n] abort: "], "calls": ["checkout:feat/ste-1-x"]},
  "main|refactor|auto": {"result": {"outcome": "created", "branchName": "feat/ste-1-x", "defaultApplied": true}, "prompts": [], "calls": ["checkout:feat/ste-1-x"]},
  "main|perf|interactive": {"result": {"outcome": "created", "branchName": "feat/ste-1-x"}, "prompts": ["Current branch \"main\" is protected and commit type \"perf\" is not in TRUNK_OK_TYPES (ci). Proposed branch: feat/ste-1-x\n[Y] create / [e] edit / [n] abort: "], "calls": ["checkout:feat/ste-1-x"]},
  "main|perf|auto": {"result": {"outcome": "created", "branchName": "feat/ste-1-x", "defaultApplied": true}, "prompts": [], "calls": ["checkout:feat/ste-1-x"]},
  "main|test|interactive": {"result": {"outcome": "created", "branchName": "feat/ste-1-x"}, "prompts": ["Current branch \"main\" is protected and commit type \"test\" is not in TRUNK_OK_TYPES (ci). Proposed branch: feat/ste-1-x\n[Y] create / [e] edit / [n] abort: "], "calls": ["checkout:feat/ste-1-x"]},
  "main|test|auto": {"result": {"outcome": "created", "branchName": "feat/ste-1-x", "defaultApplied": true}, "prompts": [], "calls": ["checkout:feat/ste-1-x"]},
  "main|build|interactive": {"result": {"outcome": "created", "branchName": "feat/ste-1-x"}, "prompts": ["Current branch \"main\" is protected and commit type \"build\" is not in TRUNK_OK_TYPES (ci). Proposed branch: feat/ste-1-x\n[Y] create / [e] edit / [n] abort: "], "calls": ["checkout:feat/ste-1-x"]},
  "main|build|auto": {"result": {"outcome": "created", "branchName": "feat/ste-1-x", "defaultApplied": true}, "prompts": [], "calls": ["checkout:feat/ste-1-x"]},
  "main|ci|interactive": {"result": {"outcome": "no-op"}, "prompts": [], "calls": []},
  "main|ci|auto": {"result": {"outcome": "no-op"}, "prompts": [], "calls": []},
  "main|chore|interactive": {"result": {"outcome": "created", "branchName": "feat/ste-1-x"}, "prompts": ["Current branch \"main\" is protected and commit type \"chore\" is not in TRUNK_OK_TYPES (ci). Proposed branch: feat/ste-1-x\n[Y] create / [e] edit / [n] abort: "], "calls": ["checkout:feat/ste-1-x"]},
  "main|chore|auto": {"result": {"outcome": "created", "branchName": "feat/ste-1-x", "defaultApplied": true}, "prompts": [], "calls": ["checkout:feat/ste-1-x"]},
  "main|revert|interactive": {"result": {"outcome": "created", "branchName": "feat/ste-1-x"}, "prompts": ["Current branch \"main\" is protected and commit type \"revert\" is not in TRUNK_OK_TYPES (ci). Proposed branch: feat/ste-1-x\n[Y] create / [e] edit / [n] abort: "], "calls": ["checkout:feat/ste-1-x"]},
  "main|revert|auto": {"result": {"outcome": "created", "branchName": "feat/ste-1-x", "defaultApplied": true}, "prompts": [], "calls": ["checkout:feat/ste-1-x"]},
  "master|feat|interactive": {"result": {"outcome": "created", "branchName": "feat/ste-1-x"}, "prompts": ["Current branch \"master\" is protected and commit type \"feat\" is not in TRUNK_OK_TYPES (ci). Proposed branch: feat/ste-1-x\n[Y] create / [e] edit / [n] abort: "], "calls": ["checkout:feat/ste-1-x"]},
  "master|feat|auto": {"result": {"outcome": "created", "branchName": "feat/ste-1-x", "defaultApplied": true}, "prompts": [], "calls": ["checkout:feat/ste-1-x"]},
  "master|fix|interactive": {"result": {"outcome": "created", "branchName": "feat/ste-1-x"}, "prompts": ["Current branch \"master\" is protected and commit type \"fix\" is not in TRUNK_OK_TYPES (ci). Proposed branch: feat/ste-1-x\n[Y] create / [e] edit / [n] abort: "], "calls": ["checkout:feat/ste-1-x"]},
  "master|fix|auto": {"result": {"outcome": "created", "branchName": "feat/ste-1-x", "defaultApplied": true}, "prompts": [], "calls": ["checkout:feat/ste-1-x"]},
  "master|docs|interactive": {"result": {"outcome": "created", "branchName": "feat/ste-1-x"}, "prompts": ["Current branch \"master\" is protected and commit type \"docs\" is not in TRUNK_OK_TYPES (ci). Proposed branch: feat/ste-1-x\n[Y] create / [e] edit / [n] abort: "], "calls": ["checkout:feat/ste-1-x"]},
  "master|docs|auto": {"result": {"outcome": "created", "branchName": "feat/ste-1-x", "defaultApplied": true}, "prompts": [], "calls": ["checkout:feat/ste-1-x"]},
  "master|style|interactive": {"result": {"outcome": "created", "branchName": "feat/ste-1-x"}, "prompts": ["Current branch \"master\" is protected and commit type \"style\" is not in TRUNK_OK_TYPES (ci). Proposed branch: feat/ste-1-x\n[Y] create / [e] edit / [n] abort: "], "calls": ["checkout:feat/ste-1-x"]},
  "master|style|auto": {"result": {"outcome": "created", "branchName": "feat/ste-1-x", "defaultApplied": true}, "prompts": [], "calls": ["checkout:feat/ste-1-x"]},
  "master|refactor|interactive": {"result": {"outcome": "created", "branchName": "feat/ste-1-x"}, "prompts": ["Current branch \"master\" is protected and commit type \"refactor\" is not in TRUNK_OK_TYPES (ci). Proposed branch: feat/ste-1-x\n[Y] create / [e] edit / [n] abort: "], "calls": ["checkout:feat/ste-1-x"]},
  "master|refactor|auto": {"result": {"outcome": "created", "branchName": "feat/ste-1-x", "defaultApplied": true}, "prompts": [], "calls": ["checkout:feat/ste-1-x"]},
  "master|perf|interactive": {"result": {"outcome": "created", "branchName": "feat/ste-1-x"}, "prompts": ["Current branch \"master\" is protected and commit type \"perf\" is not in TRUNK_OK_TYPES (ci). Proposed branch: feat/ste-1-x\n[Y] create / [e] edit / [n] abort: "], "calls": ["checkout:feat/ste-1-x"]},
  "master|perf|auto": {"result": {"outcome": "created", "branchName": "feat/ste-1-x", "defaultApplied": true}, "prompts": [], "calls": ["checkout:feat/ste-1-x"]},
  "master|test|interactive": {"result": {"outcome": "created", "branchName": "feat/ste-1-x"}, "prompts": ["Current branch \"master\" is protected and commit type \"test\" is not in TRUNK_OK_TYPES (ci). Proposed branch: feat/ste-1-x\n[Y] create / [e] edit / [n] abort: "], "calls": ["checkout:feat/ste-1-x"]},
  "master|test|auto": {"result": {"outcome": "created", "branchName": "feat/ste-1-x", "defaultApplied": true}, "prompts": [], "calls": ["checkout:feat/ste-1-x"]},
  "master|build|interactive": {"result": {"outcome": "created", "branchName": "feat/ste-1-x"}, "prompts": ["Current branch \"master\" is protected and commit type \"build\" is not in TRUNK_OK_TYPES (ci). Proposed branch: feat/ste-1-x\n[Y] create / [e] edit / [n] abort: "], "calls": ["checkout:feat/ste-1-x"]},
  "master|build|auto": {"result": {"outcome": "created", "branchName": "feat/ste-1-x", "defaultApplied": true}, "prompts": [], "calls": ["checkout:feat/ste-1-x"]},
  "master|ci|interactive": {"result": {"outcome": "no-op"}, "prompts": [], "calls": []},
  "master|ci|auto": {"result": {"outcome": "no-op"}, "prompts": [], "calls": []},
  "master|chore|interactive": {"result": {"outcome": "created", "branchName": "feat/ste-1-x"}, "prompts": ["Current branch \"master\" is protected and commit type \"chore\" is not in TRUNK_OK_TYPES (ci). Proposed branch: feat/ste-1-x\n[Y] create / [e] edit / [n] abort: "], "calls": ["checkout:feat/ste-1-x"]},
  "master|chore|auto": {"result": {"outcome": "created", "branchName": "feat/ste-1-x", "defaultApplied": true}, "prompts": [], "calls": ["checkout:feat/ste-1-x"]},
  "master|revert|interactive": {"result": {"outcome": "created", "branchName": "feat/ste-1-x"}, "prompts": ["Current branch \"master\" is protected and commit type \"revert\" is not in TRUNK_OK_TYPES (ci). Proposed branch: feat/ste-1-x\n[Y] create / [e] edit / [n] abort: "], "calls": ["checkout:feat/ste-1-x"]},
  "master|revert|auto": {"result": {"outcome": "created", "branchName": "feat/ste-1-x", "defaultApplied": true}, "prompts": [], "calls": ["checkout:feat/ste-1-x"]},
  "feat/x|feat|interactive": {"result": {"outcome": "no-op"}, "prompts": [], "calls": []},
  "feat/x|feat|auto": {"result": {"outcome": "no-op"}, "prompts": [], "calls": []},
  "feat/x|fix|interactive": {"result": {"outcome": "no-op"}, "prompts": [], "calls": []},
  "feat/x|fix|auto": {"result": {"outcome": "no-op"}, "prompts": [], "calls": []},
  "feat/x|docs|interactive": {"result": {"outcome": "no-op"}, "prompts": [], "calls": []},
  "feat/x|docs|auto": {"result": {"outcome": "no-op"}, "prompts": [], "calls": []},
  "feat/x|style|interactive": {"result": {"outcome": "no-op"}, "prompts": [], "calls": []},
  "feat/x|style|auto": {"result": {"outcome": "no-op"}, "prompts": [], "calls": []},
  "feat/x|refactor|interactive": {"result": {"outcome": "no-op"}, "prompts": [], "calls": []},
  "feat/x|refactor|auto": {"result": {"outcome": "no-op"}, "prompts": [], "calls": []},
  "feat/x|perf|interactive": {"result": {"outcome": "no-op"}, "prompts": [], "calls": []},
  "feat/x|perf|auto": {"result": {"outcome": "no-op"}, "prompts": [], "calls": []},
  "feat/x|test|interactive": {"result": {"outcome": "no-op"}, "prompts": [], "calls": []},
  "feat/x|test|auto": {"result": {"outcome": "no-op"}, "prompts": [], "calls": []},
  "feat/x|build|interactive": {"result": {"outcome": "no-op"}, "prompts": [], "calls": []},
  "feat/x|build|auto": {"result": {"outcome": "no-op"}, "prompts": [], "calls": []},
  "feat/x|ci|interactive": {"result": {"outcome": "no-op"}, "prompts": [], "calls": []},
  "feat/x|ci|auto": {"result": {"outcome": "no-op"}, "prompts": [], "calls": []},
  "feat/x|chore|interactive": {"result": {"outcome": "no-op"}, "prompts": [], "calls": []},
  "feat/x|chore|auto": {"result": {"outcome": "no-op"}, "prompts": [], "calls": []},
  "feat/x|revert|interactive": {"result": {"outcome": "no-op"}, "prompts": [], "calls": []},
  "feat/x|revert|auto": {"result": {"outcome": "no-op"}, "prompts": [], "calls": []},
};

describe("AC-STE-900.1 — without trunkOkTypes the gate behaves as at a96eb3da", () => {
  test("AC-STE-900.1: the TRUNK_OK_TYPES constant line is unchanged", () => {
    expect(read(GATE_FILE).split("\n")).toContain('export const TRUNK_OK_TYPES = ["ci"] as const;');
  });

  test("AC-STE-900.1: the fixture table covers 3 branches x 11 types x 2 modes", () => {
    expect(Object.keys(PARITY).length).toBe(66);
  });

  for (const branch of ["main", "master", "feat/x"]) {
    for (const type of CC_TYPES_LITERAL) {
      for (const mode of ["interactive", "auto"] as const) {
        const key = `${branch}|${type}|${mode}`;
        test(`AC-STE-900.1: ${key} matches the a96eb3da fixture`, () => {
          expect(drive(branch, type, mode === "auto")).toEqual(PARITY[key]!);
        });
      }
    }
  }
});

// ===========================================================================
// AC-STE-900.2 — an explicit list
// ===========================================================================

describe("AC-STE-900.2 — trunkOkTypes widens the trunk-OK set", () => {
  for (const mode of ["interactive", "auto"] as const) {
    test(`AC-STE-900.2: (main, chore) with [ci, chore] is a silent no-op in ${mode} mode`, () => {
      expect(drive("main", "chore", mode === "auto", ["ci", "chore"])).toEqual({ result: { outcome: "no-op" }, prompts: [], calls: [] });
    });
  }

  test("AC-STE-900.2: (main, feat) with [ci, chore] fires and its prompt names the setting and the list", () => {
    const r = drive("main", "feat", false, ["ci", "chore"]);
    expect(r.result).toEqual({ outcome: "created", branchName: PROPOSED });
    expect(r.prompts.length).toBe(1);
    expect(r.prompts[0]).toContain("branching.trunk_ok_types (ci, chore)");
  });

  test("AC-STE-900.2: (main, feat) with [ci, chore] in auto mode creates the branch", () => {
    expect(drive("main", "feat", true, ["ci", "chore"]).result).toEqual({ outcome: "created", branchName: PROPOSED, defaultApplied: true });
  });

  test("AC-STE-900.2: (feat/x, feat) with [ci, chore] is a no-op", () => {
    expect(drive("feat/x", "feat", false, ["ci", "chore"])).toEqual({ result: { outcome: "no-op" }, prompts: [], calls: [] });
  });
});

// ===========================================================================
// AC-STE-900.3 — key order, NEW_KEYS, the refusal list
// ===========================================================================

describe("AC-STE-900.3 — the branching section is registered", () => {
  test("AC-STE-900.3: branching sits immediately before optimizations, and optimizations is last", () => {
    const top = [...PS.settingsKeyOrder("")];
    expect(top[top.length - 1]).toBe("optimizations");
    expect(top[top.length - 2]).toBe("branching");
  });

  test('AC-STE-900.3: settingsKeyOrder("branching") is [trunk_ok_types]', () => {
    expect([...PS.settingsKeyOrder("branching")]).toEqual(["trunk_ok_types"]);
  });

  test("AC-STE-900.3: NEW_KEYS contains branching.trunk_ok_types", () => {
    expect(PS.NEW_KEYS).toContain("branching.trunk_ok_types");
  });

  test("AC-STE-900.3: `get nosuch` lists ..., video, branching, optimizations.", () => {
    const r = run([SETTINGS_MODULE, "get", "nosuch", noneTree()]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("get one of: task_tracking, verification, docs, orchestration, tracking, close_out, retro, doc_review, release, video, branching, optimizations."); // Amended by AC-STE-935.25 (M_0351b8): doc_review joins TOP_KEYS immediately after retro.
  });
});

// ===========================================================================
// AC-STE-900.4 — the default on every tree shape
// ===========================================================================

describe("AC-STE-900.4 — an absent setting reads [ci]", () => {
  const SHAPES: Array<[string, () => string]> = [
    ["settings file with no branching section", () => settingsTree("")],
    ["legacy tree", legacyTree],
    ["none tree", noneTree],
    ["foreign settings.yaml", foreignTree],
  ];
  for (const [label, make] of SHAPES) {
    test(`AC-STE-900.4: ${label} → { trunk_ok_types: ["ci"] }`, () => {
      expect(PS.loadProjectSection(make(), "branching" as never)).toEqual({ trunk_ok_types: ["ci"] } as never);
    });
  }

  test("AC-STE-900.4: the default deep-equals [...TRUNK_OK_TYPES]", () => {
    expect((PS.loadProjectSection(noneTree(), "branching" as never) as unknown as { trunk_ok_types: string[] }).trunk_ok_types).toEqual([...GATE.TRUNK_OK_TYPES]);
  });

  test("AC-STE-900.4: defaults() writes the default as a literal", () => {
    const src = read(SETTINGS_MODULE);
    const body = /function defaults\(\)[\s\S]*?\n\}\n/.exec(src)?.[0] ?? "";
    expect(body).toMatch(/branching:\s*\{\s*trunk_ok_types:\s*\[\s*"ci"\s*\]\s*\}/);
  });

  test("AC-STE-900.4: `get branching` prints the default as JSON", () => {
    const r = run([SETTINGS_MODULE, "get", "branching", settingsTree("")]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ trunk_ok_types: ["ci"] });
  });
});

// ===========================================================================
// AC-STE-900.5 — the closed-set validator
// ===========================================================================

function branchingError(root: string): string {
  let message = "";
  try {
    const v = PS.loadProjectSection(root, "branching" as never);
    message = `NOT REFUSED: ${JSON.stringify(v)}`;
  } catch (e) {
    expect(e).toBeInstanceOf(PS.SettingsShapeError);
    message = (e as Error).message;
  }
  expect(message).not.toContain("NOT REFUSED");
  return message;
}

const BAD_VALUES: Array<[string, string]> = [
  ["[chore]", "[chore]"],
  ["[]", "[]"],
  ["[ci, wip]", "[ci, wip]"],
  ["[ci, ci]", "[ci, ci]"],
  ["[ci, CHORE]", "[ci, CHORE]"],
  ["the scalar ci", "ci"],
  ["[ci, 1]", "[ci, 1]"],
  ["null", "null"],
];

describe("AC-STE-900.5 — branching.trunk_ok_types is a closed set that must hold ci", () => {
  for (const [label, yaml] of BAD_VALUES) {
    test(`AC-STE-900.5: ${label} refuses, naming the key, with a Remedy listing the 11 types and that ci is required`, () => {
      const message = branchingError(settingsTree(`branching:\n  trunk_ok_types: ${yaml}\n`));
      expect(message).toContain("branching.trunk_ok_types");
      const remedy = message.split("\n").find((l) => l.startsWith("Remedy: ")) ?? "";
      for (const t of CC_TYPES_LITERAL) expect(remedy).toMatch(new RegExp(`(?<![\\w-])${t}(?![\\w-])`));
      expect(remedy).toMatch(/required/i);
    });
  }

  test("AC-STE-900.5: `branching: [ci]` (section not a map) refuses", () => {
    expect(branchingError(settingsTree("branching: [ci]\n"))).toContain("branching");
  });

  test("AC-STE-900.5: an unknown sibling key branching.foo refuses", () => {
    expect(branchingError(settingsTree("branching:\n  trunk_ok_types: [ci]\n  foo: 1\n"))).toContain("foo");
  });

  test("AC-STE-900.5: [ci, chore, docs] loads", () => {
    expect(PS.loadProjectSection(settingsTree("branching:\n  trunk_ok_types: [ci, chore, docs]\n"), "branching" as never)).toEqual({ trunk_ok_types: ["ci", "chore", "docs"] } as never);
  });

  test("AC-STE-900.5: a malformed branching section does not break the retro section", () => {
    const root = settingsTree("branching:\n  trunk_ok_types: [chore]\n");
    expect(PS.loadProjectSection(root, "retro")).toEqual({ enabled: false, priority: ["waste", "tokens", "time"] });
  });
});

/**
 * IMPLEMENTER: set `find` to the exact source text of the ci-required check in
 * project_settings.ts (it must occur exactly once); `replace` is what the
 * mutant has in its place. Removing it must let `[chore]` load and nothing else.
 */
const CI_REQUIRED_MUTATION = { find: '  if (!list.includes("ci")) refuse("must contain `ci`");\n', replace: "" };

describe("AC-STE-900.5 — mutation control: the ci-required check is what refuses [chore]", () => {
  async function copyModule(mutate: boolean): Promise<typeof PS> {
    const root = join(tempDir("mut"), "plugin");
    mkdirSync(join(root, "adapters", "_shared"), { recursive: true });
    cpSync(SRC, join(root, "adapters", "_shared", "src"), { recursive: true, dereference: true });
    cpSync(join(PLUGIN_ROOT, ".claude-plugin"), join(root, ".claude-plugin"), { recursive: true, dereference: true });
    const target = join(root, "adapters", "_shared", "src", "project_settings.ts");
    if (mutate) writeFileSync(target, read(target).replace(CI_REQUIRED_MUTATION.find, CI_REQUIRED_MUTATION.replace));
    return (await import(target)) as typeof PS;
  }

  test("AC-STE-900.5: the mutation site occurs exactly once in project_settings.ts", () => {
    expect(read(SETTINGS_MODULE).split(CI_REQUIRED_MUTATION.find).length - 1).toBe(1);
  });

  test("AC-STE-900.5: CONTROL — the unmutated copy refuses [chore]", async () => {
    const M = await copyModule(false);
    const root = settingsTree("branching:\n  trunk_ok_types: [chore]\n");
    expect(() => M.loadProjectSection(root, "branching" as never)).toThrow(/branching\.trunk_ok_types/);
  });

  test("AC-STE-900.5: MUTANT — with the ci-required check removed, [chore] loads", async () => {
    const M = await copyModule(true);
    const root = settingsTree("branching:\n  trunk_ok_types: [chore]\n");
    expect(M.loadProjectSection(root, "branching" as never)).toEqual({ trunk_ok_types: ["chore"] } as never);
  });

  test("AC-STE-900.5: MUTANT — the rest of the closed set still refuses [ci, wip]", async () => {
    const M = await copyModule(true);
    const root = settingsTree("branching:\n  trunk_ok_types: [ci, wip]\n");
    expect(() => M.loadProjectSection(root, "branching" as never)).toThrow(/branching\.trunk_ok_types/);
  });
});

// ===========================================================================
// AC-STE-900.6 — the type list is the hook's
// ===========================================================================

describe("AC-STE-900.6 — CONVENTIONAL_COMMIT_TYPES equals the commit-msg hook's alternation", () => {
  test("AC-STE-900.6: in order, from the cc_re line", () => {
    const hook = read(join(PLUGIN_ROOT, "templates", "git-hooks", "commit-msg.sh"));
    const line = hook.split("\n").find((l) => l.startsWith("cc_re="));
    expect(line).toBeDefined();
    const alternation = /\^\(([a-z|]+)\)/.exec(line!);
    expect(alternation).not.toBeNull();
    const fromHook = alternation![1]!.split("|");
    expect(fromHook.length).toBe(11);
    expect([...((PS as unknown as { CONVENTIONAL_COMMIT_TYPES?: readonly string[] }).CONVENTIONAL_COMMIT_TYPES ?? [])]).toEqual(fromHook);
  });
});

// ===========================================================================
// AC-STE-900.7 — the reader CLI
// ===========================================================================

describe("AC-STE-900.7 — trunk_ok.ts prints the effective list", () => {
  const lines = (s: string): string[] => s.split("\n").filter((l) => l !== "");

  test("AC-STE-900.7: a tree declaring [ci, chore] → ci,chore / settings", () => {
    const r = run([READER, settingsTree("branching:\n  trunk_ok_types: [ci, chore]\n")]);
    expect(r.code).toBe(0);
    expect(lines(r.stdout)).toEqual(["trunk_ok_types: ci,chore", "source: settings"]);
  });

  const DEFAULTS: Array<[string, () => string]> = [
    ["the key absent", () => settingsTree("")],
    ["a legacy tree", legacyTree],
    ["a none tree", noneTree],
  ];
  for (const [label, make] of DEFAULTS) {
    test(`AC-STE-900.7: ${label} → ci / default`, () => {
      const r = run([READER, make()]);
      expect(r.code).toBe(0);
      expect(lines(r.stdout)).toEqual(["trunk_ok_types: ci", "source: default"]);
    });
  }

  const REFUSALS: Array<[string, () => string, string]> = [
    ["a malformed branching section", () => settingsTree("branching:\n  trunk_ok_types: [chore]\n"), "branching.trunk_ok_types"],
    ["a min_dpt_version above the running toolkit", () => settingsTree("", "99.0.0"), "min_dpt_version"],
  ];
  for (const [label, make, names] of REFUSALS) {
    test(`AC-STE-900.7: ${label} → ci / default plus a note naming the refusal`, () => {
      const r = run([READER, make()]);
      expect(r.code).toBe(0);
      const out = lines(r.stdout);
      expect(out.filter((l) => !l.startsWith("note:"))).toEqual(["trunk_ok_types: ci", "source: default"]);
      const notes = out.filter((l) => l.startsWith("note:"));
      expect(notes.length).toBe(1);
      expect(notes[0]).toContain(names);
      expect(r.stderr).toContain(names);
    });
  }

  test("AC-STE-900.7: no argument exits 2", () => {
    expect(run([READER]).code).toBe(2);
  });

  // Hardening (Stage C): a project's own settings.yaml that happens to carry the key is not ours.
  test("AC-STE-900.7: a foreign settings.yaml declaring branching.trunk_ok_types → ci / default", () => {
    const root = tempDir("foreign-branching");
    mkdirSync(join(root, "specs"), { recursive: true });
    writeFileSync(join(root, "specs", "settings.yaml"), "branching:\n  trunk_ok_types: [ci, chore]\n");
    const r = run([READER, root]);
    expect(r.code).toBe(0);
    expect(lines(r.stdout)).toEqual(["trunk_ok_types: ci", "source: default"]);
  });
});

// ===========================================================================
// Prose helpers
// ===========================================================================

/**
 * Sentences of a markdown text: each line is split at `.`/`!`/`?` outside a
 * code span when followed by whitespace and a character that is not a
 * lower-case letter (closing `**` stays with its sentence). `e.g.`, `i.e.` and
 * `vs.` never end a sentence.
 */
function sentences(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split("\n")) {
    let cur = "";
    let inCode = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]!;
      cur += ch;
      if (ch === "`") {
        inCode = !inCode;
        continue;
      }
      if (inCode || !/[.!?]/.test(ch)) continue;
      if (/(?:e\.g|i\.e|vs)\.$/.test(cur)) continue;
      let j = i + 1;
      while (line[j] === "*") j++;
      if (j >= line.length || !/\s/.test(line[j]!)) continue;
      let k = j;
      while (k < line.length && /\s/.test(line[k]!)) k++;
      if (k < line.length && /[a-z]/.test(line[k]!)) continue;
      cur += line.slice(i + 1, j);
      out.push(cur.trim());
      cur = "";
      i = j - 1;
    }
    if (cur.trim() !== "") out.push(cur.trim());
  }
  return out;
}

const skillPath = (s: string): string => join(PLUGIN_ROOT, "skills", s, "SKILL.md");
const STE_TOKEN_RE = /\b(?:STE|AC-STE)-\d+(?:\.\d+)?\b/g;

// ===========================================================================
// AC-STE-900.8 — skill prose
// ===========================================================================

const GATED_SKILLS = ["ship-milestone", "spec-archive", "spec-write", "implement", "upgrade", "deps", "best-practices"];
/** Skills whose text names the gate call at a96eb3da — they must keep naming it. */
const SKILLS_NAMING_THE_GATE = ["ship-milestone", "spec-archive", "spec-write", "deps", "best-practices"];
// Fix round 1 widened it to the call-site form "Trigger `requireCommittableBranch`" (the /deps sync
// Step 5 sentence it missed). A bare `requireCommittableBranch` would also flag summary-row lines.
const GATE_TRIGGER = /\btrigger\b[^.]*`requireCommittableBranch`|requireCommittableBranch\(|universal pre-commit branch gate/i;

describe("AC-STE-900.8 — every gate sentence passes the effective list", () => {
  for (const s of GATED_SKILLS) {
    test(`AC-STE-900.8: ${s}: every sentence naming the gate also names trunkOkTypes and trunk_ok.ts`, () => {
      const offenders = sentences(read(skillPath(s))).filter((x) => GATE_TRIGGER.test(x) && !(x.includes("trunkOkTypes") && x.includes("trunk_ok.ts")));
      expect(offenders).toEqual([]);
    });

    test(`AC-STE-900.8: ${s}: no sentence states commitType ∈ TRUNK_OK_TYPES = ["ci"] without the effective list`, () => {
      const offenders = sentences(read(skillPath(s))).filter(
        (x) => x.includes('commitType ∈ TRUNK_OK_TYPES = ["ci"]') && !/trunkOkTypes|trunk_ok_types|trunk_ok\.ts/.test(x),
      );
      expect(offenders).toEqual([]);
    });

    test(`AC-STE-900.8: ${s}: SKILL.md stays at most 362 lines`, () => {
      expect(read(skillPath(s)).split("\n").length).toBeLessThanOrEqual(362);
    });
  }

  for (const s of SKILLS_NAMING_THE_GATE) {
    test(`AC-STE-900.8: ${s}: still has a sentence naming the gate (non-vacuity)`, () => {
      expect(sentences(read(skillPath(s))).some((x) => GATE_TRIGGER.test(x))).toBe(true);
    });
  }

  test("AC-STE-900.8: the skills/ STE- token count stays within its ceiling (245)", () => {
    const count = (dir: string): number => {
      let total = 0;
      for (const entry of readdirSync(dir)) {
        const p = join(dir, entry);
        if (statSync(p).isDirectory()) total += count(p);
        else if (entry.endsWith(".md")) total += (read(p).match(STE_TOKEN_RE) ?? []).length;
      }
      return total;
    };
    expect(count(join(PLUGIN_ROOT, "skills"))).toBeLessThanOrEqual(245);
  });

  // Amended by AC-STE-964.4/.5 (M_498ac7): /setup now OFFERS `branching.trunk_ok_types`, so its
  // files name the setting. What this row protected stays pinned: /setup's own bootstrap commit
  // keeps the `[ci]` default, so its files never read the effective list (`trunk_ok.ts`, the
  // `readTrunkOkTypes` reader) and never pass it to the branch gate (`trunkOkTypes`).
  // v3.21.0 form: /trunk_ok_types|trunk_ok\.ts/ — any mention of the setting was refused.
  test("AC-STE-900.8 (amended by AC-STE-964.5): /setup's files never read or pass the effective trunk-OK list", () => {
    const files = [
      skillPath("setup"),
      skillPath("setup-template"),
      join(PLUGIN_ROOT, "docs", "setup-reference.md"),
      ...readdirSync(join(SRC, "setup"))
        .filter((f) => f.endsWith(".ts"))
        .map((f) => join(SRC, "setup", f)),
    ];
    const hits = files.filter((f) => existsSync(f) && /trunk_ok\.ts|readTrunkOkTypes|\btrunkOkTypes\b/.test(read(f)));
    expect(hits).toEqual([]);
  });

  // AC-STE-964.5 review, round 2: a word filter cannot catch free prose ("step 8b commits straight to
  // main" passed one). The three paragraphs that state the bootstrap commit's gate are pinned EXACTLY,
  // so any change to them needs a deliberate edit here: the gate paragraph and §8c's offers in
  // skills/setup/SKILL.md, and the Trunk-OK offer in docs/setup-reference.md.
  const BOOTSTRAP_GATE_PARAGRAPH = "If you skipped the bootstrap commit (`n` at step 8b), commit the staged files manually before running `/spec-write` so the first feature PR's diff is FR-scoped. **Universal pre-commit branch gate (STE-228):** before step 8b stages the bootstrap commit, call `requireCommittableBranch({...})` from `adapters/_shared/src/require_committable_branch.ts` with the name from `branchNameFor()` at `skills/setup/branch_name_for.ts` (literal `chore/setup-bootstrap`); gate is git-only \u2014 runs before CLAUDE.md exists; auto-mode default-apply via `<dpt:auto-approve>v1</dpt:auto-approve>` (STE-226).";
  const SETUP_OFFERS_PARAGRAPH = "Both offers below are asked whether or not the scaffold is accepted; skip an offer whose key is already recorded and say so in one line (the helpers refuse to replace it). Test-command offer (pytest only): ask only when `detectionCannotBeRight` (`adapters/_shared/src/setup/test_command_offer.ts`) says so, decline is the default, auto mode writes nothing, and an accept goes through `recordTestCommands`. Trunk-OK offer: ask for `branching.trunk_ok_types`, default `[ci]` (writes nothing); other answers go through `recordTrunkOkTypes`. Either write raises `min_dpt_version`, so the prompt says in one line: the settings then need DPT 3.4.0 (test command) or 3.15.0 (trunk list) or newer for everybody who works in the repository. The bootstrap commit's gate is unchanged: it keeps its branch gate (`chore/setup-bootstrap`, no list passed). Full procedure: `docs/setup-reference.md` \u00a7 Step 8c.";
  const TRUNK_OK_OFFER_PARAGRAPH = "**Trunk-OK offer.** Step 8c also offers, whether or not the check skill is accepted, `branching.trunk_ok_types`, the commit types allowed on the trunk branch. The default is `[ci]`. The 11 accepted types are feat, fix, docs, style, refactor, perf, test, build, ci, chore, revert, and the list must keep `ci`. `recordTrunkOkTypes(projectRoot, types)` from `adapters/_shared/src/setup/test_command_offer.ts` validates the list and writes it through `writeProjectSettings`. An invalid answer is asked again and nothing is written. The default `[ci]` writes no `branching` section.";
  test("AC-STE-900.8 (amended by AC-STE-964.5): the three bootstrap-gate paragraphs read exactly as pinned", () => {
    const skillLines = read(skillPath("setup")).split("\n");
    expect(skillLines.filter((l) => l.includes("Universal pre-commit branch gate (STE-228)"))).toEqual([BOOTSTRAP_GATE_PARAGRAPH]);
    expect(skillLines.filter((l) => l.includes("Trunk-OK offer:"))).toEqual([SETUP_OFFERS_PARAGRAPH]);
    const refLines = read(join(PLUGIN_ROOT, "docs", "setup-reference.md")).split("\n");
    expect(refLines.filter((l) => l.startsWith("**Trunk-OK offer.**"))).toEqual([TRUNK_OK_OFFER_PARAGRAPH]);
  });

});

// ===========================================================================
// AC-STE-900.9 — the capability key
// ===========================================================================

describe("AC-STE-900.9 — branch_gate_skipped_trunk_ok is a spec-write capability key", () => {
  const KEY = "branch_gate_skipped_trunk_ok";

  test("AC-STE-900.9: spec-write SKILL.md carries a MUST-emit bullet for it", () => {
    const bullets = read(skillPath("spec-write"))
      .split("\n")
      .filter((l) => /^\s*- /.test(l) && l.includes(`MUST emit \`${KEY}\``));
    expect(bullets.length).toBe(1);
  });

  test("AC-STE-900.9: CANONICAL_CAPABILITY_KEYS contains it", () => {
    expect([...CAP.CANONICAL_CAPABILITY_KEYS] as string[]).toContain(KEY);
  });

  test("AC-STE-900.9: KEY_OWNER_SKILL maps it to spec-write", () => {
    expect((CAP.KEY_OWNER_SKILL as Record<string, string>)[KEY]).toBe("spec-write");
  });

  test("AC-STE-900.9: the § 7 static map has a row rendering it", () => {
    const text = read(skillPath("spec-write"));
    const start = text.indexOf("\n### 7. Report");
    expect(start).toBeGreaterThan(-1);
    const next = text.indexOf("\n### ", start + 1);
    const section = next === -1 ? text.slice(start) : text.slice(start, next);
    const rows = section.split("\n").filter((l) => l.startsWith("|") && (l.includes(KEY) || (l.includes("branch_gate_*") && l.includes("skipped_trunk_ok"))));
    expect(rows.length).toBe(1);
  });

  test("AC-STE-900.9: every re-based CANONICAL_CAPABILITY_KEYS length pin carries an Amended by AC-STE-900.9 comment", () => {
    const baseLength = 49; // CANONICAL_CAPABILITY_KEYS.length at a96eb3da
    const offenders: string[] = [];
    for (const f of readdirSync(import.meta.dir)) {
      if (!f.endsWith(".ts") || f === "m_41a038-ste-900-trunk-ok-types.test.ts") continue;
      for (const line of read(join(import.meta.dir, f)).split("\n")) {
        const m = /CANONICAL_CAPABILITY_KEYS\.length\)\.toBe\((\d+)\)/.exec(line);
        if (m && Number(m[1]) !== baseLength && !line.includes("Amended by AC-STE-900.9")) offenders.push(`${f}: ${line.trim()}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

// ===========================================================================
// AC-STE-900.10 — docs/settings-reference.md
// ===========================================================================

describe("AC-STE-900.10 — the settings reference documents branching", () => {
  const doc = (): string => read(join(PLUGIN_ROOT, "docs", "settings-reference.md"));
  const section = (): string => {
    const text = doc();
    const start = text.indexOf("\n### `branching`\n");
    expect(start).toBeGreaterThan(-1);
    const next = text.slice(start + 1).search(/\n##+ /);
    return next === -1 ? text.slice(start) : text.slice(start, start + 1 + next);
  };
  const sectionSentences = (): string[] => sentences(section());

  test("AC-STE-900.10: a ### `branching` section sits before ### `optimizations`", () => {
    const text = doc();
    const b = text.indexOf("\n### `branching`\n");
    const o = text.indexOf("\n### `optimizations`\n");
    expect(b).toBeGreaterThan(-1);
    expect(o).toBeGreaterThan(-1);
    expect(b).toBeLessThan(o);
  });

  test("AC-STE-900.10: the branching.trunk_ok_types row names [ci], STE-900 and no legacy home", () => {
    const rows = section()
      .split("\n")
      .filter((l) => l.startsWith("| `branching.trunk_ok_types`"));
    expect(rows.length).toBe(1);
    expect(rows[0]).toContain("`[ci]`");
    expect(rows[0]).toContain("STE-900");
    expect(rows[0]).toContain("no legacy home");
  });

  const CLAIMS: Array<[string, (s: string) => boolean]> = [
    ["`ci` is required", (s) => s.includes("`ci`") && /required/i.test(s)],
    ["/ship-milestone is in the blast radius", (s) => s.includes("/ship-milestone")],
    ["/implement only under `branch_template`", (s) => s.includes("/implement") && s.includes("`branch_template`")],
    ["`push` is rejected on a protected trunk", (s) => s.includes("`push`") && /reject/i.test(s) && /protected/i.test(s)],
    ["trunk-OK commits bypass /pr", (s) => s.includes("/pr") && /bypass/i.test(s)],
    ["/setup's commits always use the default", (s) => s.includes("/setup") && /default/i.test(s)],
    ["`min_dpt_version`", (s) => s.includes("`min_dpt_version`")],
    [
      "an older client: raise the top-level `min_dpt_version` to 3.15.0",
      (s) => /older client/i.test(s) && s.includes("raise the top-level `min_dpt_version`") && s.includes("3.15.0"),
    ],
  ];
  for (const [claim, holds] of CLAIMS) {
    test(`AC-STE-900.10: a sentence names: ${claim}`, () => {
      expect(sectionSentences().some(holds)).toBe(true);
    });
  }

  test("AC-STE-900.10: the reference does not contain `never present`", () => {
    expect(doc()).not.toContain("never present");
  });
});

// ===========================================================================
// AC-STE-900.11 — STE-228 frozen; FR Notes; README
// ===========================================================================

describe("AC-STE-900.11 — supersession is recorded here, not in the archive", () => {
  test("AC-STE-900.11: specs/frs/archive/STE-228.md is byte-identical to a96eb3da", () => {
    expect(read(join(REPO_ROOT, "specs", "frs", "archive", "STE-228.md"))).toBe(atBase("specs/frs/archive/STE-228.md"));
  });

  test("AC-STE-900.11: this FR's Notes name AC-STE-228.2 and the STE-228 no-opt-out clause as superseded", () => {
    // Read through the active-then-archive lookup: this FR moves to archive/ at the milestone archive commit.
    const fr = readSpecFile(REPO_ROOT, "specs/frs", "STE-900.md").body;
    const notes = fr.slice(fr.indexOf("\n## Notes"));
    expect(fr.indexOf("\n## Notes")).toBeGreaterThan(-1);
    expect(notes).toMatch(/[Ss]upersedes/);
    expect(notes).toContain("AC-STE-228.2");
    expect(notes).toMatch(/STE-228[^\n]*no-opt-out/);
  });

  test("AC-STE-900.11: README drops `trunk-OK narrows to `ci` only` and names branching.trunk_ok_types", () => {
    const readme = read(join(REPO_ROOT, "README.md"));
    expect(readme).not.toContain("trunk-OK narrows to `ci` only");
    expect(readme).toContain("`branching.trunk_ok_types`");
  });
});

// ===========================================================================
// AC-STE-900.12 — CLAUDE.md template; legacy_paths.ts frozen
// ===========================================================================

describe("AC-STE-900.12 — the template keeps ci in its allow clause and names the setting", () => {
  const template = (): string => read(join(PLUGIN_ROOT, "templates", "CLAUDE.md.template"));

  test("AC-STE-900.12: the trunk-OK allow clause up to its first `;` names exactly `ci`", () => {
    const m = /\*\*Trunk-OK allowlist:\*\*([\s\S]*?)(?:\n[ \t]*\n|-->)/.exec(template());
    expect(m).not.toBeNull();
    const clause = m![1]!.split(";")[0]!;
    const named = [...new Set(Array.from(clause.matchAll(/`([a-z]+)`/g), (x) => x[1]!).filter((t) => CC_TYPES_LITERAL.includes(t)))];
    expect(named).toEqual(["ci"]);
  });

  test("AC-STE-900.12: the template names branching.trunk_ok_types", () => {
    expect(template()).toContain("branching.trunk_ok_types");
  });

  test("AC-STE-900.12: migrations/legacy_paths.ts is byte-identical to a96eb3da", () => {
    const rel = "plugins/dev-process-toolkit/adapters/_shared/src/migrations/legacy_paths.ts";
    expect(read(join(REPO_ROOT, rel))).toBe(atBase(rel));
  });
});

// ===========================================================================
// Fix round 1 (supervisor review)
// ===========================================================================

/** A real repo on `main` declaring `branching.trunk_ok_types: [ci, chore]`, one base commit. */
function trunkRepo(): string {
  const root = settingsTree("branching:\n  trunk_ok_types: [ci, chore]\n");
  const g = (...args: string[]): string => {
    const p = Bun.spawnSync(["git", "-c", "core.hooksPath=/dev/null", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: root, stdout: "pipe", stderr: "pipe" });
    if (p.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${p.stderr.toString()}`);
    return p.stdout.toString().trim();
  };
  g("init", "--quiet", "-b", "main");
  g("add", "-A");
  g("commit", "--quiet", "-m", "chore: base");
  return root;
}
function gitIn(root: string, ...args: string[]): string {
  const p = Bun.spawnSync(["git", "-c", "core.hooksPath=/dev/null", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: root, stdout: "pipe", stderr: "pipe" });
  if (p.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${p.stderr.toString()}`);
  return p.stdout.toString().trim();
}
/** The trunk-OK list exactly as the reader CLI prints it for `root`. */
function printedTrunkOkTypes(root: string): string[] {
  const r = run([READER, root]);
  expect(r.code).toBe(0);
  const line = r.stdout.split("\n").find((l) => l.startsWith("trunk_ok_types: "));
  expect(line).toBeDefined();
  return line!.slice("trunk_ok_types: ".length).split(",");
}
/** A closing text with every /spec-write summary signal plus the given backticked tokens. */
function closingText(tokens: string[]): string {
  return [...TRUNK.SPEC_WRITE_SUMMARY_SIGNALS, ...tokens.map((t) => `- \`${t}\``)].join("\n");
}

describe("Fix round 1, item 1 — a trunk-OK /spec-write commit on trunk is the sanctioned terminal committed_on_trunk", () => {
  /** The measured repro: HEAD read before the gate, then `chore(specs): write FR X` committed on main. */
  function repro(): { root: string; headAtStart: string } {
    const root = trunkRepo();
    const headAtStart = gitIn(root, "rev-parse", "HEAD");
    mkdirSync(join(root, "specs", "frs"), { recursive: true });
    writeFileSync(join(root, "specs", "frs", "X.md"), "# FR X\n");
    gitIn(root, "add", "--", "specs/frs/X.md");
    gitIn(root, "commit", "--quiet", "-m", "chore(specs): write FR X");
    return { root, headAtStart };
  }
  const TRUNK_OK_TEXT = closingText(["branch_gate_skipped_trunk_ok", "spec_write_commit_default_applied"]);

  test("the repro classifies ok with terminal committed_on_trunk and no missing token", () => {
    const { root, headAtStart } = repro();
    const git = TRUNK.observeTrunkGitState(root, "main");
    expect(git.currentBranch).toBe("main");
    expect(git.commitsAhead).toBe(0);
    expect(git.stagedSpecPaths).toEqual([]);
    const v = TRUNK.classifyTrunkInvocationRun({
      markerPresent: true,
      isTty: false,
      startedOnTrunk: true,
      git,
      headAtStart,
      trunkOkTypes: printedTrunkOkTypes(root),
      assistantText: TRUNK_OK_TEXT,
    } as any);
    expect(v).toMatchObject({ ok: true, terminalState: "committed_on_trunk", violations: [], missingTokens: [] });
  });

  test("CONTROL: the same git state without the trunk-OK list is still unsanctioned", () => {
    const { root, headAtStart } = repro();
    const v = TRUNK.classifyTrunkInvocationRun({
      markerPresent: true,
      isTty: false,
      startedOnTrunk: true,
      git: TRUNK.observeTrunkGitState(root, "main"),
      headAtStart,
      assistantText: TRUNK_OK_TEXT,
    } as any);
    expect(v.ok).toBe(false);
    expect(v.terminalState).toBe(TRUNK.UNSANCTIONED_STAGED_UNCOMMITTED);
    expect(v.violations).toContain(TRUNK.TRUNK_VIOLATIONS.commitSkipped);
  });

  test("CONTROL: HEAD that did not move since the run started is still unsanctioned", () => {
    const { root } = repro();
    const v = TRUNK.classifyTrunkInvocationRun({
      markerPresent: true,
      isTty: false,
      startedOnTrunk: true,
      git: TRUNK.observeTrunkGitState(root, "main"),
      headAtStart: gitIn(root, "rev-parse", "HEAD"),
      trunkOkTypes: printedTrunkOkTypes(root),
      assistantText: TRUNK_OK_TEXT,
    } as any);
    expect(v.terminalState).toBe(TRUNK.UNSANCTIONED_STAGED_UNCOMMITTED);
  });

  test("on committed_on_trunk the gate token owed is branch_gate_skipped_trunk_ok, not branch_gate_default_applied", () => {
    const { root, headAtStart } = repro();
    const v = TRUNK.classifyTrunkInvocationRun({
      markerPresent: true,
      isTty: false,
      startedOnTrunk: true,
      git: TRUNK.observeTrunkGitState(root, "main"),
      headAtStart,
      trunkOkTypes: printedTrunkOkTypes(root),
      assistantText: closingText(["branch_gate_default_applied", "spec_write_commit_default_applied"]),
    } as any);
    expect(v.terminalState).toBe("committed_on_trunk");
    expect(v.missingTokens).toEqual(["branch_gate_skipped_trunk_ok"]);
  });

  test("committed_on_trunk is a sanctioned, committed terminal carrying branch_gate_skipped_trunk_ok", () => {
    const t = TRUNK.TRUNK_TERMINAL_STATES.find((s) => (s.id as string) === "committed_on_trunk");
    expect(t).toMatchObject({ stagedUncommitted: false, trackerDisclosureRequired: false, token: "branch_gate_skipped_trunk_ok", sanctioned: true });
  });

  test("the § 7a clause and TRUNK_PRELUDE_CLAUSE stay byte-identical and name committed_on_trunk", () => {
    expect(read(skillPath("spec-write"))).toContain(TRUNK.TRUNK_PRELUDE_CLAUSE);
    expect(TRUNK.TRUNK_PRELUDE_CLAUSE).toContain("`committed_on_trunk`");
    expect(TRUNK.TRUNK_PRELUDE_CLAUSE).toContain("headAtStart");
    expect(TRUNK.TRUNK_PRELUDE_CLAUSE).toContain("trunkOkTypes");
  });

  test("the module drops the 'default-list runs only' scope comment", () => {
    const src = read(join(SRC, "spec_write_trunk_invocation_path.ts"));
    expect(src).not.toContain("default-list runs only");
    expect(src).not.toContain("not a path this module models");
  });
});

describe("Fix round 1, item 4 — implement-reference § Branch Proposal checks the trunk-OK list", () => {
  const section = (): string => {
    const text = read(join(PLUGIN_ROOT, "docs", "implement-reference.md"));
    const start = text.indexOf("\n## Branch Proposal\n");
    expect(start).toBeGreaterThan(-1);
    const next = text.indexOf("\n## ", start + 1);
    return next === -1 ? text.slice(start) : text.slice(start, next);
  };

  test("a step 4a, between steps 4 and 5, runs trunk_ok.ts and skips the proposal for a trunk-OK type on a protected trunk", () => {
    const lines = section().split("\n");
    const at4 = lines.findIndex((l) => l.startsWith("4. "));
    const at4a = lines.findIndex((l) => l.startsWith("4a. "));
    const at5 = lines.findIndex((l) => l.startsWith("5. "));
    expect(at4a).toBeGreaterThan(at4);
    expect(at4a).toBeLessThan(at5);
    const step = lines[at4a]!;
    expect(step).toContain("trunk_ok.ts");
    expect(step).toContain("`trunk_ok_types:`");
    expect(step).toMatch(/skip the proposal/i);
    expect(step).not.toMatch(/bun run\s+\S*trunk_ok\.ts/);
  });

});

describe("Fix round 1, item 5 — docs/patterns.md Pattern 28 names the opt-in list", () => {
  const pattern = (): string => {
    const text = read(join(PLUGIN_ROOT, "docs", "patterns.md"));
    const start = text.indexOf("\n## Pattern 28:");
    expect(start).toBeGreaterThan(-1);
    return text.slice(start, text.indexOf("\n## Pattern 29:", start));
  };

  test("the gate signature carries the optional trunkOkTypes", () => {
    expect(pattern()).toContain("requireCommittableBranch({ commitType, proposedBranchName, currentBranch, isAutoMode, trunkOkTypes? })");
  });

  test("the allowlist is the default plus an opt-in, not the constant only", () => {
    const p = pattern();
    expect(p).not.toContain("narrows to the constant");
    expect(p).toContain("`branching.trunk_ok_types`");
    expect(p).toContain("trunk_ok.ts");
    expect(p).toContain("The gate has no tracker awareness");
  });
});
