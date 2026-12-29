// STE-977: gate probe #92 `best_practices_departures`.

import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  BASE_FILES, DOCUMENT, DOC_REL, FILE_REL, MANIFEST_REL, OTHER_QUOTE, PLUGIN, QUOTE, SRC,
  cleanup, commit, git, loadDeparture, loadProbe, put, repo, row, run, withSession, yamlOf,
} from "./_m_be0bd0_fixture";

cleanup();

const CLI = join(SRC, "best_practices_departures_probe.ts");

async function probe(root: string) {
  return (await loadProbe()).runBestPracticesDeparturesProbe(root);
}
async function merged(): Promise<string> {
  const root = repo({ files: { ...BASE_FILES, [FILE_REL]: yamlOf([await row()]) } });
  git(root, "checkout", "-q", "-b", "feature");
  return root;
}

describe("AC-STE-977.10 the probe", () => {
  test("a counting row gives no violation and no note", async () => {
    expect(await probe(await merged())).toEqual({ violations: [], notes: [] });
  });

  test("a malformed file is a violation in the probe shape", async () => {
    const root = await merged();
    put(root, FILE_REL, "departures:\n  - nonsense\n");
    const { violations } = await probe(root);
    expect(violations).toHaveLength(1);
    const v = violations[0];
    expect(v.file).toBe(join(root, FILE_REL));
    expect(v.note).toBe(`${FILE_REL}:${v.line} — ${v.reason}`);
    expect(v.message).toMatch(/best_practices_departures[\s\S]*Remedy:[\s\S]*Context:/);
  });

  for (const [name, rel, text] of [
    ["whose document is no longer registered", MANIFEST_REL, BASE_FILES[MANIFEST_REL]!.replace("name: api-rules", "name: web-rules")],
    ["whose document no longer contains the quote", DOC_REL, DOCUMENT.replace(QUOTE, "Every handler returns a value.")],
  ] as const) {
    test(`a row ${name} is a violation naming its id`, async () => {
      const root = await merged();
      put(root, rel, text);
      const { violations } = await probe(root);
      expect(violations).toHaveLength(1);
      expect(violations[0].message).toContain((await row()).id);
    });
  }

  test("a new row without a receipt is a note, not a failure", async () => {
    const root = await merged();
    const fresh = await row({ quote: OTHER_QUOTE });
    commit(root, { [FILE_REL]: yamlOf([await row(), fresh]) });
    const report = await probe(root);
    expect([report.violations, report.notes.length]).toEqual([[], 1]);
    expect(report.notes[0]).toContain(fresh.id);
  });

  test("a new row with a receipt gives no note", async () => {
    const root = await merged();
    const fresh = await row({ quote: OTHER_QUOTE });
    put(root, FILE_REL, yamlOf([await row(), fresh]));
    const m = await loadDeparture();
    await withSession("session-a", () => m.writeDepartureReceipt(root, fresh));
    expect(await probe(root)).toEqual({ violations: [], notes: [] });
  });

  test("a deleted row is not a failure", async () => {
    const root = await merged();
    put(root, FILE_REL, "departures: []\n");
    expect(await probe(root)).toEqual({ violations: [], notes: [] });
  });

  test("a broken manifest is left to probe #76", async () => {
    const root = await merged();
    put(root, MANIFEST_REL, "not a manifest\n");
    expect(await probe(root)).toEqual({ violations: [], notes: [] });
  });

  test("the front door exits 1 on a violation and 0 without one", async () => {
    const root = await merged();
    const clean = run(CLI, [root], root);
    put(root, FILE_REL, "departures:\n  - nonsense\n");
    const red = run(CLI, [root], root);
    expect([clean.code, clean.out, red.code]).toEqual([0, "", 1]);
    expect(red.out).toContain("best_practices_departures");
  });

  test("registered as number 92, severity error, in GATE_PROBES", async () => {
    const { GATE_PROBES } = await import(join(SRC, "gate_probe_runner.ts"));
    const entry = GATE_PROBES.find((p: any) => p.n === 92);
    const mod = await loadProbe();
    expect([entry?.id, entry?.severity]).toEqual(["best_practices_departures", "error"]);
    expect(entry!.run).toBe(mod.runBestPracticesDeparturesProbe);
  });

  test("described as number 92 in the gate-check skill", () => {
    const skill = readFileSync(join(PLUGIN, "skills", "gate-check", "SKILL.md"), "utf8");
    const line = skill.split("\n").find((l) => l.startsWith("92. ")) ?? "";
    expect(line).toStartWith("92. **`best_practices_departures`**");
    expect(line).toContain("runBestPracticesDeparturesProbe");
    expect(line).toContain("**Severity: error");
  });
});

describe("AC-STE-977.11 no manifest: the probe is silent and creates nothing", () => {
  for (const [name, manifest] of [["absent", null], ["best_practices: []", "best_practices: []\n"]] as const) {
    test(`manifest ${name}`, async () => {
      const files: Record<string, string> = manifest === null ? { "README.md": "x\n" } : { [MANIFEST_REL]: manifest };
      const root = repo({ files });
      const report = await probe(root);
      const r = run(CLI, [root], root);
      expect([report, r.code, r.out, r.err]).toEqual([{ violations: [], notes: [] }, 0, "", ""]);
      expect([existsSync(join(root, FILE_REL)), existsSync(join(root, ".dpt"))]).toEqual([false, false]);
    });
  }
});

describe("AC-STE-977.10 the probe's notes name the base", () => {
  const BROKEN = "departures:\n  - nonsense\n";

  /** The one note about `id`; fails when there is none or more than one. */
  function noteAbout(notes: string[], id: string): string {
    const hits = notes.filter((n) => n.includes(id));
    expect(hits).toHaveLength(1);
    return hits[0]!;
  }

  test("the note about a new row without a receipt holds the base line", async () => {
    const root = await merged();
    const sha = git(root, "rev-parse", "origin/main");
    const fresh = await row({ quote: OTHER_QUOTE });
    commit(root, { [FILE_REL]: yamlOf([await row(), fresh]) });
    expect(noteAbout((await probe(root)).notes, fresh.id)).toContain(`base: ${sha} (origin/main)`);
  });

  test("with no base found the note says so", async () => {
    const root = repo({ trunk: "work", origin: false });
    const fresh = await row();
    put(root, FILE_REL, yamlOf([fresh]));
    expect(noteAbout((await probe(root)).notes, fresh.id)).toContain("base: none found");
  });

  for (const [name, rel, text] of [
    ["departures file", FILE_REL, BROKEN],
    ["manifest", MANIFEST_REL, "not a manifest\n"],
  ] as const) {
    test(`a ${name} broken at the base is named beside the new row's note`, async () => {
      const root = repo({ files: { ...BASE_FILES, [rel]: text } });
      git(root, "checkout", "-q", "-b", "feature");
      const fresh = await row();
      commit(root, { ...BASE_FILES, [FILE_REL]: yamlOf([fresh]) });
      const { violations, notes } = await probe(root);
      expect(violations).toEqual([]);
      noteAbout(notes, fresh.id);
      expect(notes.join("\n")).toMatch(new RegExp(`${rel.replaceAll(".", "\\.")}[^\\n]*broken at the base`));
    });
  }

  test("rows that all count give no note, with the departures file broken at the base", async () => {
    const root = repo({ files: { ...BASE_FILES, [FILE_REL]: BROKEN } });
    git(root, "checkout", "-q", "-b", "feature");
    const fresh = await row();
    commit(root, { [FILE_REL]: yamlOf([fresh]) });
    const m = await loadDeparture();
    await withSession("session-a", () => m.writeDepartureReceipt(root, fresh));
    expect(await probe(root)).toEqual({ violations: [], notes: [] });
  });
});
