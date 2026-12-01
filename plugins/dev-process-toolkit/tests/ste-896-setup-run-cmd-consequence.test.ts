// STE-896 — /setup says what a real run_cmd commits you to.
//
// A real `run_cmd` makes /implement's drive mandatory and, with no
// `verify_mode`, blocking. Every surface that asks for one says so and offers
// the ways out: `verify_mode: manual` / `advisory`, or `run_cmd: none`.
//
// Prose ACs are asserted at STATEMENT level, in the STE-507 suite idiom
// (tests/m131-ste-507-runnability-seed.test.ts): a claim assembled from two
// unrelated sentences is not a claim. Probe #80's remedy (AC .4) lives in
// tests/gate-check-runnability-declared.test.ts beside the probe's other
// remedy cases. The blocking semantics do not change, so `resolveVerifyMode`
// is pinned below on literal fixtures.

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

import { resolveVerifyMode } from "../adapters/_shared/src/verification_config";

const pluginRoot = join(import.meta.dir, "..");
const readPlugin = (...parts: string[]): string => readFileSync(join(pluginRoot, ...parts), "utf8");

// ---------------------------------------------------------------------------
// Statement splitting — same idiom as the STE-507 suite, deliberately.
// ---------------------------------------------------------------------------

function statements(region: string): string[] {
  const out: string[] = [];
  let prose: string[] = [];
  let bullet: string[] | null = null;

  const flushBullet = () => {
    if (!bullet) return;
    const text = bullet.join(" ").replace(/\s+/g, " ").trim();
    if (text) out.push(text);
    bullet = null;
  };
  const flushProse = () => {
    const text = prose.join(" ").replace(/\s+/g, " ").trim();
    prose = [];
    if (!text) return;
    for (const sentence of text.split(/(?<=[.!?])\s+/)) {
      const trimmed = sentence.trim();
      if (trimmed) out.push(trimmed);
    }
  };

  for (const raw of region.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("|")) {
      flushBullet();
      flushProse();
      out.push(line);
      continue;
    }
    if (/^([-*]|\d+\.)\s/.test(line)) {
      flushProse();
      flushBullet();
      bullet = [line];
      continue;
    }
    if (bullet) {
      if (line === "") flushBullet();
      else bullet.push(line);
      continue;
    }
    if (line === "") flushProse();
    else prose.push(line);
  }
  flushBullet();
  flushProse();
  return out;
}

/** Bullets are one unit in `statements`; split them into sentences too, for sentence-level claims inside a long list item. */
function sentences(region: string): string[] {
  return statements(region).flatMap((s) => s.split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter(Boolean));
}

function section(body: string, headingRe: RegExp, level: RegExp): string {
  const lines = body.split("\n");
  const start = lines.findIndex((l) => headingRe.test(l));
  if (start === -1) return "";
  const end = lines.findIndex((l, i) => i > start && level.test(l));
  return (end === -1 ? lines.slice(start) : lines.slice(start, end)).join("\n");
}

const setupSkill = readPlugin("skills", "setup", "SKILL.md");
const setupReference = readPlugin("docs", "setup-reference.md");
const setup8c = section(setupSkill, /^### 8c\./, /^#{1,3} /);
const reference8c = section(setupReference, /^## Step 8c\b/, /^## /);

const RUN_CMD = /\brun_cmd\b/;
const RUN_CMD_NONE = /\brun_cmd:\s*none\b/;
const CONSEQUENCE = /mandatory|blocking/i;
/** Either the token, or a plain statement that a failing drive gates/blocks the commit. */
const DRIVE_GATES_COMMIT = /verify_drive_unavailable|(?:gates?|gated|blocks?|blocked|refuses?)\b[^.]*\bcommit/i;
const MODE_WAY_OUT = /verify_mode:\s*`?\s*(?:manual|advisory)\b/;

// ===========================================================================
// AC-STE-896.1 — §8c states the consequence
// ===========================================================================

describe("AC-STE-896.1 — skills/setup/SKILL.md §8c says a real run_cmd makes the drive mandatory/blocking", () => {
  test("the §8c section exists", () => {
    expect(setup8c.length).toBeGreaterThan(0);
  });

  test("ONE statement names `run_cmd` together with `mandatory` or `blocking`", () => {
    const hits = sentences(setup8c).filter((s) => RUN_CMD.test(s) && CONSEQUENCE.test(s));
    expect(hits.length).toBeGreaterThan(0);
  });

  test("§8c names `verify_drive_unavailable` or says a failing drive gates the commit", () => {
    const hits = sentences(setup8c).filter((s) => DRIVE_GATES_COMMIT.test(s) && /drive/i.test(s));
    expect(hits.length).toBeGreaterThan(0);
  });
});

// ===========================================================================
// AC-STE-896.2 — §8c offers the ways out, and how a chosen mode is written
// ===========================================================================

describe("AC-STE-896.2 — §8c offers verify_mode manual/advisory beside run_cmd: none", () => {
  test("ONE statement offers `verify_mode: manual` (or `advisory`) beside `run_cmd: none`", () => {
    const hits = statements(setup8c).filter((s) => MODE_WAY_OUT.test(s) && RUN_CMD_NONE.test(s));
    expect(hits.length).toBeGreaterThan(0);
  });

  test("the verify_mode offer is framed against the blocking default of a real run_cmd", () => {
    const hits = statements(setup8c).filter((s) => MODE_WAY_OUT.test(s) && CONSEQUENCE.test(s));
    expect(hits.length).toBeGreaterThan(0);
  });

  test("ONE statement says a chosen verify_mode is written through writeProjectSettings or the legacy `## Verification` block", () => {
    const hits = sentences(setup8c).filter(
      (s) => /\bverify_mode\b/.test(s) && (/writeProjectSettings/.test(s) || /## Verification/.test(s)),
    );
    expect(hits.length).toBeGreaterThan(0);
  });
});

// ===========================================================================
// AC-STE-896.3 — the setup reference Step 8c
// ===========================================================================

describe("AC-STE-896.3 — docs/setup-reference.md Step 8c states the consequence as operator-facing prompt text", () => {
  test("the Step 8c section exists", () => {
    expect(reference8c.length).toBeGreaterThan(0);
  });

  test("ONE operator-facing statement (addresses the operator) pairs a real `run_cmd` with mandatory/blocking", () => {
    const hits = sentences(reference8c).filter(
      (s) => RUN_CMD.test(s) && CONSEQUENCE.test(s) && /\byou(?:r)?\b/i.test(s),
    );
    expect(hits.length).toBeGreaterThan(0);
  });

  test("Step 8c names `verify_drive_unavailable` or says a failing drive gates the commit", () => {
    const hits = sentences(reference8c).filter((s) => DRIVE_GATES_COMMIT.test(s) && /drive/i.test(s));
    expect(hits.length).toBeGreaterThan(0);
  });

  test("ONE statement offers `verify_mode: manual` (or `advisory`) beside `run_cmd: none`", () => {
    const hits = statements(reference8c).filter((s) => MODE_WAY_OUT.test(s) && RUN_CMD_NONE.test(s));
    expect(hits.length).toBeGreaterThan(0);
  });

  test("ONE statement gives both write paths for verify_mode (writeProjectSettings AND the legacy `## Verification` block)", () => {
    const hits = statements(reference8c).filter(
      (s) => /\bverify_mode\b/.test(s) && /writeProjectSettings/.test(s) && /## Verification/.test(s),
    );
    expect(hits.length).toBeGreaterThan(0);
  });

  test("verify_mode is allowed as a third key the step writes", () => {
    const hits = sentences(reference8c).filter(
      (s) =>
        /\bverify_mode\b/.test(s) &&
        /\bwrit/i.test(s) &&
        (/\bthird\b|\bthree\b/i.test(s) || (/\bverify_skill\b/.test(s) && RUN_CMD.test(s))),
    );
    expect(hits.length).toBeGreaterThan(0);
  });

  test("the old two-key ceiling (`those two are the whole of what it writes`) is gone", () => {
    expect(reference8c).not.toMatch(/those two are the whole of what it writes/i);
  });
});

// ===========================================================================
// AC-STE-896.5 — a commit before /setup still needs a gate-check run
// ===========================================================================

describe("AC-STE-896.5 — docs/setup-reference.md explains the pre-/setup commit refusal", () => {
  test("ONE statement: a `git commit` before /setup, with the plugin enabled, is refused until gate-check ran in the session", () => {
    const hits = sentences(setupReference).filter(
      (s) =>
        /git commit/.test(s) &&
        /before\s+`?\/(?:dev-process-toolkit:)?setup|pre-`?\/setup/i.test(s) &&
        /refus|block/i.test(s) &&
        /\bplugin\b/i.test(s) &&
        /\/dev-process-toolkit:gate-check/.test(s) &&
        /session/i.test(s),
    );
    expect(hits.length).toBeGreaterThan(0);
  });

  test("ONE statement says gate-check works with no CLAUDE.md", () => {
    const hits = sentences(setupReference).filter(
      (s) =>
        /gate-check/.test(s) &&
        /\b(?:no|without(?: a)?|absent|missing)\b[^.]*CLAUDE\.md|CLAUDE\.md[^.]*\b(?:absent|missing|does not exist|yet)\b/i.test(s),
    );
    expect(hits.length).toBeGreaterThan(0);
  });
});

// ===========================================================================
// AC-STE-896.6 — the `set` refusal explains the hand-edit path
// ===========================================================================

const PS_PATH = join(pluginRoot, "adapters", "_shared", "src", "project_settings.ts");
const ROOTS: string[] = [];
afterEach(() => {
  for (const r of ROOTS.splice(0)) rmSync(r, { recursive: true, force: true });
});

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "ste896-"));
  ROOTS.push(root);
  for (const [rel, body] of Object.entries(files)) {
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, body);
  }
  return root;
}

function snapshot(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else out[relative(root, p)] = readFileSync(p, "latin1");
    }
  };
  walk(root);
  return out;
}

function setRunCmd(root: string): { code: number; stdout: string; stderr: string } {
  const r = Bun.spawnSync([process.execPath, "run", PS_PATH, "set", "verification.run_cmd", "bun run dev", root], {
    cwd: pluginRoot,
  });
  return { code: r.exitCode ?? -1, stdout: r.stdout.toString(), stderr: r.stderr.toString() };
}

const SETTINGS_FIXTURE = {
  "CLAUDE.md": "# Synthetic Project\n\n## Project Settings\n\nsee specs/settings.yaml\n",
  "specs/settings.yaml": "schema_version: 1\nverification:\n  verify_skill: synthetic-drive\n",
};

describe("AC-STE-896.6 — `set verification.run_cmd` still refuses, and says hand-editing is supported", () => {
  test("refuses: non-zero exit, nothing on stdout, nothing written", () => {
    const root = tree(SETTINGS_FIXTURE);
    const before = snapshot(root);
    const r = setRunCmd(root);
    expect(r.code).not.toBe(0);
    expect(r.code).not.toBe(-1);
    expect(r.stdout).toBe("");
    expect(snapshot(root)).toEqual(before);
  });

  test("the pinned Refusing and Context lines are unchanged", () => {
    const lines = setRunCmd(tree(SETTINGS_FIXTURE)).stderr.trimEnd().split("\n");
    expect(lines[0]).toBe("Refusing: `verification.run_cmd` is not a key the set verb writes");
    expect(lines[lines.length - 1]).toBe("Context: key=verification.run_cmd");
  });

  test("the Remedy keeps its pinned text as a prefix", () => {
    const remedy = setRunCmd(tree(SETTINGS_FIXTURE)).stderr.split("\n").find((l) => l.startsWith("Remedy: "));
    expect(remedy).toStartWith(
      "Remedy: set one of: verification.verify_skill; edit specs/settings.yaml by hand for any other key.",
    );
  });

  test("the Remedy adds that editing the key in specs/settings.yaml by hand is supported", () => {
    const remedy = setRunCmd(tree(SETTINGS_FIXTURE)).stderr.split("\n").find((l) => l.startsWith("Remedy: ")) ?? "";
    const added = remedy.slice(
      "Remedy: set one of: verification.verify_skill; edit specs/settings.yaml by hand for any other key.".length,
    );
    expect(added).toMatch(/\bsupported\b/i);
    expect(added).toContain("specs/settings.yaml");
    expect(added).toMatch(/by hand|hand-edit/i);
  });
});

// ===========================================================================
// AC-STE-896.7 — the setup SKILL cap, §8c token hygiene, unchanged semantics
// ===========================================================================

describe("AC-STE-896.7 — skills/setup/SKILL.md cap and §8c hygiene", () => {
  test("skills/setup/SKILL.md stays at 362 lines or fewer", () => {
    expect(setupSkill.split("\n").length).toBeLessThanOrEqual(362);
  });

  test("§8c carries no STE- or AC-STE- token", () => {
    expect(setup8c.length).toBeGreaterThan(0);
    expect(setup8c).not.toMatch(/\b(?:AC-)?STE-\d/);
  });
});

describe("AC-STE-896.7 — resolveVerifyMode's outputs are unchanged", () => {
  const cases: Array<[string, string, string]> = [
    ["real run_cmd, no verify_mode", "run_cmd: bun run dev", "blocking"],
    ["run_cmd: none, no verify_mode", "run_cmd: none", "advisory"],
    ["no run_cmd, no verify_mode", "verify_skill: synthetic-drive", "advisory"],
    ["real run_cmd + verify_mode: manual", "run_cmd: bun run dev\nverify_mode: manual", "manual"],
    ["real run_cmd + verify_mode: advisory", "run_cmd: bun run dev\nverify_mode: advisory", "advisory"],
    ["run_cmd: none + verify_mode: blocking", "run_cmd: none\nverify_mode: blocking", "blocking"],
  ];
  for (const [name, block, expected] of cases) {
    test(`${name} → ${expected}`, () => {
      const root = tree({ "CLAUDE.md": `# Synthetic Project\n\n## Verification\n\n${block}\n` });
      expect(resolveVerifyMode(join(root, "CLAUDE.md"))).toBe(expected);
    });
  }
});

// Fix round 1: advisory never exempts a drive that cannot run — only manual does
// (AC-STE-896.2 reads "manual (or advisory)", and manual alone satisfies it).
describe("STE-896 — no surface claims verify_mode: advisory never blocks", () => {
  const ADVISORY_NEVER_BLOCKS = /advisory[^.]*\b(?:never|not|no longer)\b[^.]*\bblock/i;
  test("setup §8c, the reference Step 8c and probe #80's remedy carry no such claim", async () => {
    const { runRunnabilityDeclaredProbe } = await import("../adapters/_shared/src/runnability_declared");
    const root = tree({
      "package.json": JSON.stringify({ name: "x", scripts: { dev: "vite" } }),
      "CLAUDE.md": "<!-- generated by /dev-process-toolkit:setup -->\n# P\n\n## Verification\n\nverify_skill: x\n",
    });
    const remedy = (await runRunnabilityDeclaredProbe(root)).violations[0]?.message ?? "";
    for (const [name, text] of [["setup §8c", setup8c], ["reference 8c", reference8c], ["probe #80 remedy", remedy]] as const) {
      expect(statements(text).filter((st) => ADVISORY_NEVER_BLOCKS.test(st)), name).toEqual([]);
    }
  });

  test("the drive-exempt escape offered is verify_mode: manual", () => {
    expect(statements(setup8c).some((st) => /verify_mode:\s*`?manual/.test(st) && /mandatory/i.test(st))).toBe(true);
    expect(statements(reference8c).some((st) => /verify_mode:\s*`?manual/.test(st) && /mandatory/i.test(st))).toBe(true);
  });

  test("on a settings-file tree, probe #80's remedy names `verification.verify_mode`", async () => {
    const { runRunnabilityDeclaredProbe } = await import("../adapters/_shared/src/runnability_declared");
    const root = tree({
      "package.json": JSON.stringify({ name: "x", scripts: { dev: "vite" } }),
      "CLAUDE.md": "<!-- generated by /dev-process-toolkit:setup -->\n# P\n\n## Project Settings\n\nsee specs/settings.yaml\n",
      "specs/settings.yaml": 'schema_version: 1\nmin_dpt_version: "3.0.0"\ntask_tracking: {"mode":"none"}\nverification:\n  verify_skill: x\n',
    });
    const v = (await runRunnabilityDeclaredProbe(root)).violations[0];
    expect(v?.message ?? "", "a violation fires on the settings tree").toContain("verification.verify_mode");
  });
});

describe("STE-896 — the set refusal scopes its hand-edit sentence to real settings keys", () => {
  const run = (root: string, key: string) => {
    const r = Bun.spawnSync([process.execPath, "run", PS_PATH, "set", key, "v", root], { cwd: pluginRoot });
    return r.stderr.toString().split("\n").find((l) => l.startsWith("Remedy: ")) ?? "";
  };
  test("a real key gets the sentence once, without a doubled 'by hand'", () => {
    const remedy = run(tree(SETTINGS_FIXTURE), "verification.run_cmd");
    expect(remedy).toMatch(/\bsupported\b/);
    expect(remedy.match(/by hand/g)?.length ?? 0).toBe(1);
  });
  test("a typo key gets no 'supported' sentence", () => {
    const remedy = run(tree(SETTINGS_FIXTURE), "verification.run_cmdd");
    expect(remedy).not.toMatch(/\bsupported\b/);
  });
});

// Fix round 2: recognised means the full dotted path is a real settings key.
describe("STE-896 — typos under a real section get no 'supported' sentence", () => {
  const run = (root: string, key: string) => {
    const r = Bun.spawnSync([process.execPath, "run", PS_PATH, "set", key, "v", root], { cwd: pluginRoot });
    return r.stderr.toString().split("\n").find((l) => l.startsWith("Remedy: ")) ?? "";
  };
  for (const key of ["task_tracking.modee", "release.filez"]) {
    test(`set ${key} → no 'supported' sentence`, () => {
      expect(run(tree(SETTINGS_FIXTURE), key)).not.toMatch(/\bsupported\b/);
    });
  }
  test("set task_tracking.mode (a real key) still gets the sentence", () => {
    expect(run(tree(SETTINGS_FIXTURE), "task_tracking.mode")).toMatch(/\bsupported\b/);
  });
  test("on a settings-file tree, probe #80's remedy never names the bare `verify_mode` key", async () => {
    const { runRunnabilityDeclaredProbe } = await import("../adapters/_shared/src/runnability_declared");
    const root = tree({
      "package.json": JSON.stringify({ name: "x", scripts: { dev: "vite" } }),
      "CLAUDE.md": "<!-- generated by /dev-process-toolkit:setup -->\n# P\n\n## Project Settings\n\nsee specs/settings.yaml\n",
      "specs/settings.yaml": 'schema_version: 1\nmin_dpt_version: "3.0.0"\ntask_tracking: {"mode":"none"}\nverification:\n  verify_skill: x\n',
    });
    const message = (await runRunnabilityDeclaredProbe(root)).violations[0]?.message ?? "";
    expect(message).not.toMatch(/(?<!verification\.)`verify_mode`/);
  });
});
