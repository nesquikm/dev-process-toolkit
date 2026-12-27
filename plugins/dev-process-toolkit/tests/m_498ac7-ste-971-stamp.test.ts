// STE-971 (M_498ac7) — each receipt carries the door's stamp; unchanged files stay unchanged; the docs say the limits.
//
// Receipts are minted by SPAWNING a copy's front door. Invented versions and temporary paths only.

import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import {
  PLUGIN_ROOT,
  SHORT_OF,
  cleanupTemps,
  copyPlugin,
  door,
  mintRun,
  readJson,
  runCli,
  sha256Of,
  tempDir,
  useOldDoor,
} from "./_m_498ac7_ste971_fixture";
import { makeTree } from "./_m_7bc805_gate_outcome_fixture";

setDefaultTimeout(180_000);
afterAll(() => cleanupTemps());

const SRC = join(PLUGIN_ROOT, "adapters", "_shared", "src");
const copy = copyPlugin(join(tempDir("971-stamp"), "plugin"), "7.7.7");
const noManifest = copyPlugin(join(tempDir("971-stamp-nm"), "plugin"), null);
const oldCopy = copyPlugin(join(tempDir("971-stamp-old"), "plugin"), "3.21.0");
useOldDoor(oldCopy);

const evidenceOf = (path: string): Record<string, unknown> => (readJson(path).evidence ?? {}) as Record<string, unknown>;

describe("AC-STE-971.7 — the door writes its version and the digest of its own bytes into every receipt", () => {
  for (const hook of ["gate", "tdd", "pr"] as const) {
    test(`a ${SHORT_OF[hook]} run carries evidence.door = { version, sha256 }`, () => {
      const tree = makeTree(`971-stamp-${hook}`, "on");
      const { path } = mintRun(tree, SHORT_OF[hook], { frontDoor: door(copy) });
      expect(evidenceOf(path).door).toEqual({ version: "7.7.7", sha256: sha256Of(door(copy)) });
    });
  }

  test("an outcome receipt (pass and fail alike) carries the stamp", () => {
    const tree = makeTree("971-stamp-outcome", "on");
    // A fresh run before each outcome: the door records one outcome per run (fixture fixed by the orchestrator
    // after the implementer showed the second outcome refused with reason=no-run).
    const stamps = (["pass", "fail"] as const).map((v) => {
      mintRun(tree, "gate-check", { frontDoor: door(copy) });
      const r = runCli(["outcome", "gate-check", tree, v], { frontDoor: door(copy) });
      const path = /^dpt-gate-outcome: (\S.*?) sha256:/m.exec(r.stdout)?.[1] ?? "";
      return path === "" ? r.stderr : evidenceOf(path).door;
    });
    expect(stamps).toEqual([{ version: "7.7.7", sha256: sha256Of(door(copy)) }, { version: "7.7.7", sha256: sha256Of(door(copy)) }]);
  });

  test("a copy with no manifest stamps version null with its digest", () => {
    const tree = makeTree("971-stamp-nomanifest", "on");
    const { path } = mintRun(tree, "gate-check", { frontDoor: door(noManifest) });
    expect(evidenceOf(path).door).toEqual({ version: null, sha256: sha256Of(door(noManifest)) });
  });

  test("every other field keeps its bytes: the record and evidence keys equal the v3.21.0 door's, plus door", () => {
    const keys = (c: string): { top: string[]; evidence: string[] } => {
      const tree = makeTree("971-stamp-keys", "on");
      const { path } = mintRun(tree, "gate-check", { frontDoor: door(c) });
      return { top: Object.keys(readJson(path)).sort(), evidence: Object.keys(evidenceOf(path)).sort() };
    };
    const now = keys(copy);
    const before = keys(oldCopy);
    expect({ top: now.top, evidence: now.evidence.filter((k) => k !== "door") }).toEqual(before);
    expect(now.evidence).toContain("door");
  });
});

describe("AC-STE-971.8 — the stamp is described as a consistency check, not a forgery check", () => {
  test("the helper's source says it catches an edited or reinstalled door and does not protect against forgery", () => {
    const text = readFileSync(join(SRC, "front_door_identity.ts"), "utf-8");
    expect({ consistency: /edited or reinstalled/i.test(text), notForgery: /not (?:a )?(?:protection against|check for) forgery|NOT (?:as )?protection against forgery/i.test(text) }).toEqual({ consistency: true, notForgery: true });
  });
});

describe("AC-STE-971.19 — the unchanged files compare against their own module only", () => {
  // The byte pin of shell_invocations.ts was dropped in fix round 4: AC-STE-971.19 does not name that file, and
  // another change may edit it (decided by the release orchestrator, 2026-12-27).
  test("pre-tracker-write-gate, retro_proposal and capability_row_assert do not use the shared door-identity helper", () => {
    const files = [
      join(PLUGIN_ROOT, "templates", "hooks", "_lib", "hooks", "pre-tracker-write-gate.ts"),
      join(SRC, "retro_proposal.ts"),
      join(SRC, "capability_row_assert.ts"),
    ];
    expect(files.map((f) => readFileSync(f, "utf-8").includes("front_door_identity"))).toEqual([false, false, false]);
  });
});

describe("AC-STE-971.20 — docs/hooks-reference.md states the roots, the stamp's purpose and the limits", () => {
  const docs = readFileSync(join(PLUGIN_ROOT, "docs", "hooks-reference.md"), "utf-8");

  test("the paragraph names the trusted roots, the stamp as a consistency check, and each out-of-scope item", () => {
    const has = (re: RegExp): boolean => re.test(docs);
    expect({
      roots: has(/installed_plugins\.json/),
      stamp: has(/consistency check/i) && has(/not a forgery check/i),
      restored: has(/rewritten and restored/i),
      bunfig: has(/bunfig\.toml/),
      path: has(/another `?bun`? earlier on `?PATH`?/i),
      registry: has(/edited plugin registry/i),
      config: has(/symlinked config folder/i),
      trackerGate: has(/tracker write gate refuses other copies on purpose/i),
      midSession: has(/mid-session plugin update/i),
    }).toEqual({ roots: true, stamp: true, restored: true, bunfig: true, path: true, registry: true, config: true, trackerGate: true, midSession: true });
  });

  test("the docs add no tracker-id token: the ceiling of 250 holds", () => {
    const dir = join(PLUGIN_ROOT, "docs");
    let count = 0;
    for (const f of readdirSync(dir).filter((n: string) => n.endsWith(".md"))) count += (readFileSync(join(dir, f), "utf-8").match(/STE-\d+/g) ?? []).length;
    expect(count).toBeLessThanOrEqual(250);
  });
});
