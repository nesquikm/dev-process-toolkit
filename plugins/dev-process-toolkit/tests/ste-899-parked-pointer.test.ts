// STE-899 AC-STE-899.1 / .2 / .3 (prose half) — a milestone that new work
// supersedes is retired with `/spec-archive M<N> --parked`.
//
// /spec-write and /brainstorm name the pointer; /spec-archive says `--parked`
// covers a superseded milestone, and its parked exit hint stays verbatim.
// The probe's message half (AC-STE-899.4) lives in
// tests/ste-899-parked-debt-message.test.ts.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const SKILL = (name: string): string =>
  readFileSync(join(PLUGIN_ROOT, "skills", name, "SKILL.md"), "utf-8");

const PARKED_COMMAND = "/spec-archive M<N> --parked";
const SUPERSEDE = /supersed/i;

/** Every sentence of `text`: split at a sentence end followed by whitespace, and at blank lines. */
function sentences(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .flatMap((para) => para.split(/(?<=[.!?])\s+/))
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** The sentences that carry both `needle` and a supersede word. */
function supersedeSentences(text: string, needle: string): string[] {
  return sentences(text).filter((s) => s.includes(needle) && SUPERSEDE.test(s));
}

describe("AC-STE-899.1 — /spec-write names the supersede pointer", () => {
  test("a sentence in skills/spec-write/SKILL.md names supersession and /spec-archive M<N> --parked", () => {
    const hits = supersedeSentences(SKILL("spec-write"), PARKED_COMMAND);
    expect(hits.length, "no sentence names both a superseded milestone and the --parked command").toBeGreaterThan(0);
  });
});

describe("AC-STE-899.2 — /brainstorm names the same pointer", () => {
  test("a sentence in skills/brainstorm/SKILL.md names supersession and /spec-archive M<N> --parked", () => {
    const hits = supersedeSentences(SKILL("brainstorm"), PARKED_COMMAND);
    expect(hits.length, "no sentence names both a superseded milestone and the --parked command").toBeGreaterThan(0);
  });
});

describe("AC-STE-899.3 — /spec-archive says --parked covers a superseded milestone", () => {
  test("a sentence in skills/spec-archive/SKILL.md ties --parked to a superseded milestone", () => {
    const hits = supersedeSentences(SKILL("spec-archive"), "--parked");
    expect(hits.length, "no sentence ties --parked to a superseded milestone").toBeGreaterThan(0);
  });

  test("the parked exit hint is unchanged", () => {
    expect(SKILL("spec-archive")).toContain(
      "Archived (parked). Unpark by shipping: /ship-milestone M<N>",
    );
  });
});

describe("STE-899 — /spec-write does not claim an active plan is reported as debt", () => {
  test("the supersede sentence says the debt report starts once the plan is archived unshipped", () => {
    const text = SKILL("spec-write");
    expect(text).not.toMatch(/leaving it active to be reported as unshipped debt/);
    expect(text).toMatch(/archived unshipped/);
  });
  test("/spec-archive names the hand write that parks an already-archived plan", () => {
    expect(SKILL("spec-archive")).toMatch(/already archived[^.]*ship_state: parked/);
  });
});

// Fix round 2: the one sanctioned later write is stated everywhere the archive rule is.
describe("STE-899 — the archive-write exception is stated wherever the rule is", () => {
  test("/spec-archive's Rules bullet carries the exception", () => {
    const rules = SKILL("spec-archive").split("\n").find((l) => l.startsWith("- Never write under `specs/frs/archive/**`")) ?? "";
    expect(rules).toMatch(/already[- ]archived[^.]*ship_state: parked|ship_state: parked[^.]*already[- ]archived/);
  });
  test("docs/layout-reference.md names the later `ship_state: parked` write", () => {
    const doc = readFileSync(join(PLUGIN_ROOT, "docs", "layout-reference.md"), "utf-8");
    expect(doc).toMatch(/already[- ]archived[^.]*ship_state: parked|ship_state: parked[^.]*already[- ]archived/);
  });
  test("/brainstorm does not say the gate counts an active milestone as debt", () => {
    const text = SKILL("brainstorm");
    expect(text).not.toMatch(/stops counting it as unshipped debt/);
    expect(text).toMatch(/archived unshipped/);
  });
});
