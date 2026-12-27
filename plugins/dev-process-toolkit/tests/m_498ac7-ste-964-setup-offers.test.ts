// STE-964 (M_498ac7) — /setup records a test command where detection cannot be
// right, and offers the trunk-OK commit types.
//
// AC-STE-964.1..6. AC-STE-964.7 is the full-suite gate: the orchestrator runs
// it once, no test here does. All names are synthetic.
//
// Helper surface under test (adapters/_shared/src/setup/test_command_offer.ts):
//   detectionCannotBeRight(projectRoot): boolean
//   recordTestCommands(projectRoot, entries): void   (throws on a refused entry)
//   recordTrunkOkTypes(projectRoot, types): { ok: true } | { ok: false, reason: string }

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { loadProjectSettings } from "../adapters/_shared/src/project_settings";
import { writeProjectSettings } from "../adapters/_shared/src/project_settings_writer";
import { readTrunkOkTypes } from "../adapters/_shared/src/trunk_ok";

const PLUGIN_ROOT = resolve(import.meta.dir, "..");
const REPO_ROOT = resolve(PLUGIN_ROOT, "..", "..");
const HELPER = "../adapters/_shared/src/setup/test_command_offer";

const TEMPS: string[] = [];
afterAll(() => {
  for (const t of TEMPS) rmSync(t, { recursive: true, force: true });
});

function tree(label: string, files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), `ste964-${label}-`));
  TEMPS.push(root);
  for (const [rel, body] of Object.entries(files)) {
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, body);
  }
  return root;
}

const PROJ = '[project]\nname = "svc"\nversion = "0.0.0"\n';
const WS = '[tool.uv.workspace]\nmembers = ["a", "b"]\n';
// The floor a fresh /setup writes (skills/setup/SKILL.md § Settings-file create): every row starts there.
const SETTINGS_SEED = { schema_version: 1, min_dpt_version: "3.0.0" };

function withSettings(label: string): string {
  const root = tree(label, {});
  writeProjectSettings(root, SETTINGS_SEED, { create: true });
  return root;
}
const settingsBytes = (root: string) => readFileSync(join(root, "specs/settings.yaml"));

const skillText = () => readFileSync(join(PLUGIN_ROOT, "skills/setup/SKILL.md"), "utf8");
const refText = () => readFileSync(join(PLUGIN_ROOT, "docs/setup-reference.md"), "utf8");
const step8c = () => {
  const s = skillText();
  return s.slice(s.indexOf("### 8c."), s.indexOf("### 8d."));
};

// ===========================================================================
// AC-STE-964.1 — the helper decides "detection can't be right"
// ===========================================================================

describe("AC-STE-964.1 — detectionCannotBeRight", () => {
  const table: Array<[string, Record<string, string>, boolean]> = [
    ["monorepo: pytest root, two subfolder projects", { "pyproject.toml": PROJ, "svc/a/pyproject.toml": PROJ, "svc/b/pyproject.toml": PROJ }, true],
    ["monorepo with a third project at depth 3", { "pyproject.toml": PROJ, "x/a/pyproject.toml": PROJ, "y/b/c/pyproject.toml": PROJ }, true],
    ["single project", { "pyproject.toml": PROJ }, false],
    ["one subfolder project only", { "pyproject.toml": PROJ, "svc/a/pyproject.toml": PROJ }, false],
    ["uv workspace root", { "pyproject.toml": PROJ + WS, "a/pyproject.toml": PROJ, "b/pyproject.toml": PROJ }, false],
    // One skipped folder per row, each holding TWO projects, so dropping any single skip turns the row true.
    ["two projects only under node_modules", { "pyproject.toml": PROJ, "node_modules/p/pyproject.toml": PROJ, "node_modules/q/pyproject.toml": PROJ }, false],
    ["two projects only under venv", { "pyproject.toml": PROJ, "venv/a/pyproject.toml": PROJ, "venv/b/pyproject.toml": PROJ }, false],
    ["two projects only under .venv", { "pyproject.toml": PROJ, ".venv/a/pyproject.toml": PROJ, ".venv/b/pyproject.toml": PROJ }, false],
    ["two projects only under a hidden folder", { "pyproject.toml": PROJ, ".cache/a/pyproject.toml": PROJ, ".cache/b/pyproject.toml": PROJ }, false],
    ["two projects only deeper than depth 3", { "pyproject.toml": PROJ, "a/b/c/d/pyproject.toml": PROJ, "e/f/g/h/pyproject.toml": PROJ }, false],
    ["non-Python (package.json) with two pyproject subfolders", { "package.json": "{}\n", "a/pyproject.toml": PROJ, "b/pyproject.toml": PROJ }, false],
    ["non-Python (no markers at all)", {}, false],
  ];
  for (const [name, files, expected] of table) {
    test(name, async () => {
      const { detectionCannotBeRight } = await import(HELPER);
      expect(detectionCannotBeRight(tree("detect", files))).toBe(expected);
    });
  }
});

// ===========================================================================
// AC-STE-964.2 — /setup offers only when the helper says so (prose)
// ===========================================================================

describe("AC-STE-964.2 — the offer is gated, declinable, and silent under auto", () => {
  test("SKILL.md §8c names the helper as the gate of the test-command offer", () => {
    expect(step8c()).toContain("detectionCannotBeRight");
    expect(step8c()).toContain("recordTestCommands");
  });

  test("setup-reference states a recorded command wins over every later detection", () => {
    expect(refText()).toMatch(/recorded (test )?command wins over (every|all) (later )?detection/i);
  });

  test("setup-reference states decline is the default of the test-command offer", () => {
    // Scoped to a line about the test command: setup-reference already pairs "decline" with
    // "default" for the docs prompts, which must not satisfy this row.
    const lines = refText().split("\n").filter((l) => /test[ _]command/i.test(l));
    expect(lines.some((l) => /decline[^\n]*default|default[^\n]*decline/i.test(l))).toBe(true);
  });

  test("setup-reference states auto mode writes nothing for the offer", () => {
    expect(refText()).toMatch(/auto mode[^\n]*writes nothing|writes nothing[^\n]*auto mode/i);
  });
});

// ===========================================================================
// AC-STE-964.3 — absolute argv is refused, bytes untouched
// ===========================================================================

describe("AC-STE-964.3 — recordTestCommands refuses a non-relative argv", () => {
  const refused: Array<[string, string[]]> = [
    ["a leading slash", ["/opt/venv/bin/python", "-m", "pytest"]],
    ["a tilde", ["~/venv/bin/python", "-m", "pytest"]],
    ["a drive letter", ["C:\\venv\\python.exe", "-m", "pytest"]],
    ["a later element starting with a slash", ["python3", "-m", "pytest", "/abs/tests"]],
  ];
  for (const [name, command] of refused) {
    test(`refuses ${name} and leaves settings.yaml byte-identical`, async () => {
      const { recordTestCommands } = await import(HELPER);
      const root = withSettings("abs");
      const before = settingsBytes(root);
      expect(() => recordTestCommands(root, [{ stack: "pytest", command }])).toThrow();
      expect(settingsBytes(root).equals(before)).toBe(true);
    });
  }

  test("a relative entry is written and loads back as given", async () => {
    const { recordTestCommands } = await import(HELPER);
    const root = withSettings("rel");
    const command = ["uv", "run", "--directory", "svc/a", "pytest"];
    recordTestCommands(root, [{ stack: "pytest", command }]);
    const loaded = loadProjectSettings(root).settings as unknown as { verification: { test_commands: unknown } };
    expect(loaded.verification.test_commands).toEqual([{ stack: "pytest", command }]);
  });

  test("the offer text says it never pre-fills the absolute venv path", () => {
    expect(step8c() + refText()).toMatch(/never pre-fills? (the |an )?absolute/i);
  });
});

// ===========================================================================
// AC-STE-964.4 — the trunk-OK offer
// ===========================================================================

describe("AC-STE-964.4 — recordTrunkOkTypes", () => {
  test("a valid list keeping ci is written and the reader returns it from settings", async () => {
    const { recordTrunkOkTypes } = await import(HELPER);
    const root = withSettings("trunk-ok");
    expect(recordTrunkOkTypes(root, ["ci", "chore", "docs"])).toEqual({ ok: true });
    const r = readTrunkOkTypes(root);
    expect(r.types).toEqual(["ci", "chore", "docs"]);
    expect(r.source).toBe("settings");
    expect(r.note).toBeUndefined();
  });

  test("the default [ci] writes no branching section (file byte-identical)", async () => {
    const { recordTrunkOkTypes } = await import(HELPER);
    const root = withSettings("trunk-default");
    const before = settingsBytes(root);
    expect(recordTrunkOkTypes(root, ["ci"])).toEqual({ ok: true });
    expect(settingsBytes(root).equals(before)).toBe(true);
    expect(settingsBytes(root).toString()).not.toContain("branching");
  });

  const invalid: Array<[string, string[]]> = [
    ["a list without ci", ["chore"]],
    ["an unknown type", ["ci", "wip"]],
    ["a duplicate", ["ci", "chore", "chore"]],
    ["an empty list", []],
  ];
  for (const [name, types] of invalid) {
    test(`${name} is refused with a reason and nothing is written`, async () => {
      const { recordTrunkOkTypes } = await import(HELPER);
      const root = withSettings("trunk-bad");
      const before = settingsBytes(root);
      const res = recordTrunkOkTypes(root, types);
      expect(res.ok).toBe(false);
      expect(typeof res.reason).toBe("string");
      expect(res.reason.length).toBeGreaterThan(0);
      expect(settingsBytes(root).equals(before)).toBe(true);
    });
  }

  test("SKILL.md §8c offers branching.trunk_ok_types with the [ci] default", () => {
    expect(step8c()).toContain("branching.trunk_ok_types");
    expect(step8c()).toContain("[ci]");
  });

  test("setup-reference lists the 11 accepted types and says an invalid answer is asked again", () => {
    const ref = refText();
    const at = ref.indexOf("trunk_ok_types");
    expect(at).toBeGreaterThanOrEqual(0);
    const around = ref.slice(at);
    for (const t of ["feat", "fix", "docs", "style", "refactor", "perf", "test", "build", "ci", "chore", "revert"]) {
      expect(around).toContain(t);
    }
    expect(around).toMatch(/asked again|ask again|re-ask/i);
  });
});

// ===========================================================================
// AC-STE-964.5 — bootstrap commit unchanged, line cap, settings-reference
// ===========================================================================

describe("AC-STE-964.5 — bootstrap statement, line cap, settings-reference", () => {
  test("SKILL.md §8c says the bootstrap commit's gate is unchanged", () => {
    expect(step8c()).toMatch(/bootstrap commit[^\n]*(unchanged|keeps its branch)|(unchanged|keeps its branch)[^\n]*bootstrap commit/i);
  });

  test("skills/setup/SKILL.md stays at or under 362 lines", () => {
    expect(skillText().split("\n").length).toBeLessThanOrEqual(362);
  });

  test("settings-reference.md no longer says /setup writes no branching section", () => {
    const doc = readFileSync(join(PLUGIN_ROOT, "docs/settings-reference.md"), "utf8");
    expect(doc).not.toMatch(/`\/setup` writes no `branching` section/);
  });
});

// ===========================================================================
// AC-STE-964.6 — the CHANGELOG sentence
// ===========================================================================

describe("AC-STE-964.6 — CHANGELOG 3.15.0 STE-900 entry", () => {
  const OLD = "every commit-producing skill passes the reader's list";
  const NEW = "every commit-producing skill but /setup passes the reader's list";

  test("the corrected sentence is present exactly once and the old one is gone", () => {
    const now = readFileSync(join(REPO_ROOT, "CHANGELOG.md"), "utf8");
    expect(now.split(NEW).length - 1).toBe(1);
    expect(now).not.toContain(OLD);
  });

  // The bullet alone is pinned, never the whole file: a release writes CHANGELOG.md while the
  // suite runs, and a live-file comparison would go red on every ship. With the old wording put
  // back, the bullet must hash to the v3.21.0 bullet (sha256 of that line, newline excluded).
  test("the STE-900 bullet differs from its v3.21.0 bytes by that substitution only", () => {
    const now = readFileSync(join(REPO_ROOT, "CHANGELOG.md"), "utf8");
    const bullets = now.split("\n").filter((l) => l.startsWith("- Projects can let chosen commit types land on trunk (STE-900)."));
    expect(bullets.length).toBe(1);
    expect(bullets[0]).toContain(NEW);
    const restored = bullets[0]!.replace(NEW, OLD);
    const digest = new Bun.CryptoHasher("sha256").update(restored).digest("hex");
    expect(digest).toBe("e5236f65a28f9e7f4cafa4b75acbe8b137ccad4e75cc3f9de0d01f4d47a60218");
  });
});

// ===========================================================================
// AC-STE-964.8 — a write of a newer key raises the version floor with it
// ===========================================================================

describe("AC-STE-964.8 — min_dpt_version follows the keys the offers write", () => {
  const floorOf = (root: string): string | undefined => (readFileSync(join(root, "specs/settings.yaml"), "utf8").match(/^min_dpt_version: (\S+)$/m) ?? [])[1];
  const seeded = (label: string, floor: string): string => {
    const root = tree(label, {});
    writeProjectSettings(root, { schema_version: 1, min_dpt_version: floor }, { create: true });
    return root;
  };

  test("recordTestCommands on a 3.0.0 file raises the floor to 3.4.0 with the key", async () => {
    const { recordTestCommands } = await import(HELPER);
    const root = seeded("floor-tc", "3.0.0");
    recordTestCommands(root, [{ stack: "pytest", command: ["uv", "run", "--directory", "svc/a", "pytest"] }]);
    expect(floorOf(root)).toBe("3.4.0");
    expect(readFileSync(join(root, "specs/settings.yaml"), "utf8")).toContain("test_commands:");
  });

  test("recordTrunkOkTypes on a 3.0.0 file raises the floor to 3.15.0 with the key", async () => {
    const { recordTrunkOkTypes } = await import(HELPER);
    const root = seeded("floor-trunk", "3.0.0");
    expect(recordTrunkOkTypes(root, ["ci", "chore"])).toEqual({ ok: true });
    expect(floorOf(root)).toBe("3.15.0");
  });

  test("the floor is never lowered: test_commands after the trunk list keeps 3.15.0, and a 3.20.0 floor stays", async () => {
    const { recordTestCommands, recordTrunkOkTypes } = await import(HELPER);
    const a = seeded("floor-order", "3.0.0");
    recordTrunkOkTypes(a, ["ci", "chore"]);
    recordTestCommands(a, [{ stack: "pytest", command: ["pytest"] }]);
    expect(floorOf(a)).toBe("3.15.0");
    const b = seeded("floor-high", "3.20.0");
    recordTrunkOkTypes(b, ["ci", "docs"]);
    recordTestCommands(b, [{ stack: "pytest", command: ["pytest"] }]);
    expect(floorOf(b)).toBe("3.20.0");
  });

  test("nothing written leaves the floor and the file untouched: default, refused list, refused argv", async () => {
    const { recordTestCommands, recordTrunkOkTypes } = await import(HELPER);
    const root = seeded("floor-none", "3.0.0");
    const before = settingsBytes(root);
    expect(recordTrunkOkTypes(root, ["ci"])).toEqual({ ok: true });
    expect(recordTrunkOkTypes(root, ["chore"]).ok).toBe(false);
    expect(() => recordTestCommands(root, [{ stack: "pytest", command: ["/abs/python", "-m", "pytest"] }])).toThrow();
    expect(settingsBytes(root).equals(before)).toBe(true);
  });

  // The loader's existing rule (project_settings.ts isForeignSettingsFile): a file with no column-0
  // `min_dpt_version:` line is not a toolkit settings file. It reads as no settings at all, and the
  // writer never overwrites it, so both helpers refuse through the writer and write nothing.
  test("a settings file with no min_dpt_version is foreign to the loader; both helpers refuse it and write nothing", async () => {
    const { recordTestCommands, recordTrunkOkTypes } = await import(HELPER);
    const root = tree("floor-missing", { "specs/settings.yaml": "schema_version: 1\n" });
    const before = settingsBytes(root);
    expect(loadProjectSettings(root).source).toBe("none");
    expect(() => recordTestCommands(root, [{ stack: "pytest", command: ["pytest"] }])).toThrow(/not a toolkit settings file/);
    const r = recordTrunkOkTypes(root, ["ci", "chore"]);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.reason).toMatch(/not a toolkit settings file/);
    expect(settingsBytes(root).equals(before)).toBe(true);
  });

  test("the offer prose says the settings then need DPT 3.4.0 or 3.15.0 or newer for everybody in the repository", () => {
    const lines = (step8c() + "\n" + refText()).split("\n");
    expect(lines.some((l) => /3\.4\.0/.test(l) && /3\.15\.0/.test(l) && /every(body|one)[^\n]*repositor/i.test(l))).toBe(true);
  });

  // The real v3.3.0 loader, extracted from history (the v3.3.0 commit the STE-732 parser rows use).
  const V330_SHA = "e9d6c6557688309802ed3a1aa668b647b9ac5537";
  let V330_ROOT = "";
  beforeAll(() => {
    const exists = Bun.spawnSync(["git", "-C", PLUGIN_ROOT, "cat-file", "-e", `${V330_SHA}^{commit}`], { stdout: "pipe", stderr: "pipe" });
    if (exists.exitCode !== 0) throw new Error(`v3.3.0 commit ${V330_SHA} is unreachable in this clone; fetch it, this row never skips`);
    const top = Bun.spawnSync(["git", "-C", PLUGIN_ROOT, "rev-parse", "--show-toplevel"], { stdout: "pipe" }).stdout.toString().trim();
    const prefix = PLUGIN_ROOT.slice(top.length + 1);
    const dest = tree("v330", {});
    const x = Bun.spawnSync(["/bin/sh", "-c", `git -C '${top}' archive '${V330_SHA}' '${prefix}/adapters' '${prefix}/.claude-plugin' | tar -x -C '${dest}'`], { stdout: "pipe", stderr: "pipe" });
    if (x.exitCode !== 0) throw new Error(`git archive failed: ${x.stderr.toString()}`);
    V330_ROOT = join(dest, prefix);
  });
  /** The message a v3.3.0 client's loader gives for `root`, or "loaded". */
  const loadAsV330 = (root: string): string => {
    const script = `import { loadProjectSettings } from ${JSON.stringify(join(V330_ROOT, "adapters/_shared/src/project_settings.ts"))};
try { loadProjectSettings(${JSON.stringify(root)}); console.log("loaded"); } catch (e) { console.log(String(e?.message ?? e)); }`;
    const p = Bun.spawnSync(["bun", "-e", script], { env: { ...process.env, CLAUDE_PLUGIN_ROOT: V330_ROOT }, stdout: "pipe", stderr: "pipe" });
    return p.stdout.toString() + p.stderr.toString();
  };

  test("after the offers, the v3.3.0 loader refuses a /setup 3.0.0 file with its version message, not unknown-key", async () => {
    const { recordTestCommands, recordTrunkOkTypes } = await import(HELPER);
    const root = seeded("v330-after", "3.0.0");
    recordTestCommands(root, [{ stack: "pytest", command: ["pytest"] }]);
    recordTrunkOkTypes(root, ["ci", "chore"]);
    const msg = loadAsV330(root);
    expect(msg).toMatch(/running toolkit version 3\.3\.0 is below/);
    expect(msg).toContain("3.15.0");
    expect(msg).not.toMatch(/is not a recognised key/);
  });

  test("control: the same keys under the untouched 3.0.0 floor read as unknown-key to the v3.3.0 loader", () => {
    const root = seeded("v330-control", "3.0.0");
    writeProjectSettings(root, { branching: { trunk_ok_types: ["ci", "chore"] } });
    expect(floorOf(root)).toBe("3.0.0");
    expect(loadAsV330(root)).toMatch(/is not a recognised key/);
  });
});

// ===========================================================================
// AC-STE-964.8 (review) — one write; two entries
// ===========================================================================

describe("AC-STE-964.8 — floor and key land in ONE write; every entry is written", () => {
  // A quoted top-level key the writer cannot merge into: the write is refused. Were the floor
  // written first and the key second, the floor would already have changed the file.
  const QUOTED = 'schema_version: 1\nmin_dpt_version: 3.0.0\n"verification":\n  verify_skill: x-drive\n"branching":\n  trunk_ok_types: [ci]\n';

  test("a refused key write leaves the floor unchanged too (test command)", async () => {
    const { recordTestCommands } = await import(HELPER);
    const root = tree("one-write-tc", { "specs/settings.yaml": QUOTED.replace('"branching":\n  trunk_ok_types: [ci]\n', "") });
    const before = settingsBytes(root);
    expect(() => recordTestCommands(root, [{ stack: "pytest", command: ["pytest"] }])).toThrow();
    expect(settingsBytes(root).equals(before)).toBe(true);
  });

  test("a refused key write leaves the floor unchanged too (trunk list)", async () => {
    const { recordTrunkOkTypes } = await import(HELPER);
    // A quoted, empty `"branching"` map: a floor-only write would go through, the trunk key cannot.
    const root = tree("one-write-trunk", { "specs/settings.yaml": 'schema_version: 1\nmin_dpt_version: 3.0.0\n"branching": {}\n' });
    const before = settingsBytes(root);
    expect(recordTrunkOkTypes(root, ["ci", "chore"]).ok).toBe(false);
    expect(settingsBytes(root).equals(before)).toBe(true);
  });

  test("two test-command entries are both written and load back in order", async () => {
    const { recordTestCommands } = await import(HELPER);
    const root = withSettings("two-entries");
    const entries = [
      { stack: "pytest", command: ["uv", "run", "--directory", "svc/a", "pytest"] },
      { stack: "pytest", command: ["uv", "run", "--directory", "svc/b", "pytest"] },
    ];
    recordTestCommands(root, entries);
    const loaded = loadProjectSettings(root).settings as unknown as { verification: { test_commands: unknown } };
    expect(loaded.verification.test_commands).toEqual(entries);
  });
});

// ===========================================================================
// AC-STE-964.9 — a recorded value is never replaced or ignored
// ===========================================================================

describe("AC-STE-964.9 — a second /setup run keeps what is recorded", () => {
  const recorded = (label: string, extra: string): string =>
    tree(label, { "specs/settings.yaml": `schema_version: 1\nmin_dpt_version: 3.15.0\n${extra}` });

  test("recordTestCommands refuses over a recorded list, naming it and where to change it; bytes unchanged", async () => {
    const { recordTestCommands } = await import(HELPER);
    const root = recorded("rec-tc", "verification:\n  # the web suite\n  test_commands:\n    - stack: jest\n      command: [npx, jest]\n");
    const before = settingsBytes(root);
    let msg = "";
    try {
      recordTestCommands(root, [{ stack: "pytest", command: ["pytest"] }]);
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).toContain("verification.test_commands");
    expect(msg).toContain("npx jest");
    expect(msg).toMatch(/specs\/settings\.yaml/);
    expect(settingsBytes(root).equals(before)).toBe(true);
  });

  test("an empty recorded test list is named as [] in the refusal", async () => {
    const { recordTestCommands } = await import(HELPER);
    const root = recorded("rec-empty", "verification:\n  test_commands: []\n");
    const before = settingsBytes(root);
    expect(() => recordTestCommands(root, [{ stack: "pytest", command: ["pytest"] }])).toThrow(/already recorded as \[\] at specs\/settings\.yaml/);
    expect(settingsBytes(root).equals(before)).toBe(true);
  });

  test("recordTrunkOkTypes([ci]) over a recorded [ci, docs] returns ok: false naming it; bytes unchanged", async () => {
    const { recordTrunkOkTypes } = await import(HELPER);
    const root = recorded("rec-trunk", "branching:\n  trunk_ok_types: [ci, docs]\n");
    const before = settingsBytes(root);
    const r = recordTrunkOkTypes(root, ["ci"]);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.reason).toContain("ci, docs");
    expect(r.ok === false && r.reason).toMatch(/specs\/settings\.yaml/);
    const r2 = recordTrunkOkTypes(root, ["ci", "chore"]);
    expect(r2.ok).toBe(false);
    expect(settingsBytes(root).equals(before)).toBe(true);
  });

  test("SKILL.md §8c and setup-reference say an offer whose key is already recorded is skipped, in one line", () => {
    expect(step8c()).toMatch(/already (recorded|set)[^\n]*skip|skip[^\n]*already (recorded|set)/i);
    expect(refText()).toMatch(/already (recorded|set)[^\n]*skip|skip[^\n]*already (recorded|set)/i);
  });
});
