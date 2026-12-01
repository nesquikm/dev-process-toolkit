// STE-898 AC-STE-898.5 / AC-STE-898.6 (prose half) — the persist sentences
// in /spec-write and /brainstorm ask for the decoded block, and gate-check
// entries #41 and #64 say an escaped file is decoded before grading.
//
// The gate-check SKILL.md bytes are admitted through the byte-freeze test's
// own path; this file only reads the prose.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const SPEC_WRITE = join(PLUGIN_ROOT, "skills", "spec-write", "SKILL.md");
const BRAINSTORM = join(PLUGIN_ROOT, "skills", "brainstorm", "SKILL.md");
const GATE_CHECK = join(PLUGIN_ROOT, "skills", "gate-check", "SKILL.md");

const SPEC_PATH = ".dpt/scratch/<ulid>/spec-research-result.txt";
const DEPS_PATH = ".dpt/scratch/<ulid>/deps-research-result.txt";

/**
 * The sentence that persists a block to `path`: from the sentence start
 * before the nearest preceding `persist` to the first sentence end after the
 * path. Fails the test (not a quiet skip) when no such sentence exists.
 */
function persistSentence(text: string, path: string): { sentence: string; start: number } {
  const pathIdx = text.indexOf(path);
  expect(pathIdx).toBeGreaterThan(-1);
  const persistIdx = text.lastIndexOf("persist", pathIdx);
  expect(persistIdx).toBeGreaterThan(-1);
  const lineStart = text.lastIndexOf("\n", persistIdx) + 1;
  const periodBefore = text.lastIndexOf(". ", persistIdx);
  const start = Math.max(lineStart, periodBefore + 2);
  // The persist verb must sit in the same sentence as the path.
  expect(text.slice(persistIdx, pathIdx)).not.toMatch(/\.\s/);
  const tail = text.slice(pathIdx + path.length);
  const endRel = tail.search(/\.(\s|$)/);
  const end = pathIdx + path.length + (endRel === -1 ? tail.length : endRel + 1);
  return { sentence: text.slice(start, end), start };
}

function expectDecodedWording(sentence: string): void {
  expect(sentence).toMatch(/\bdecoded\b/i);
  expect(sentence).toMatch(/real newlines/i);
  expect(sentence).toMatch(/quotes/i);
  expect(sentence).toContain("`\\n`");
  expect(sentence).toContain('`\\"`');
}

describe("STE-898 AC-STE-898.5 — persist sentences ask for decoded text", () => {
  const specWrite = readFileSync(SPEC_WRITE, "utf-8");
  const brainstorm = readFileSync(BRAINSTORM, "utf-8");

  test("spec-write no longer says `persist the raw returned block`", () => {
    expect(specWrite).not.toContain("persist the raw returned block");
  });

  test("brainstorm no longer says `persist the raw returned block`", () => {
    expect(brainstorm).not.toContain("persist the raw returned block");
  });

  test("spec-write spec-research persist sentence says decoded", () => {
    expectDecodedWording(persistSentence(specWrite, SPEC_PATH).sentence);
  });

  test("spec-write deps-research persist sentence says decoded", () => {
    expectDecodedWording(persistSentence(specWrite, DEPS_PATH).sentence);
  });

  test("brainstorm spec-research persist sentence says decoded", () => {
    expectDecodedWording(persistSentence(brainstorm, SPEC_PATH).sentence);
  });

  test("brainstorm deps-research persist sentence says decoded", () => {
    expectDecodedWording(persistSentence(brainstorm, DEPS_PATH).sentence);
  });

  test("spec-write spec-research persist sentence stays ahead of its MUST emit text", () => {
    const { start } = persistSentence(specWrite, SPEC_PATH);
    const mustEmit = specWrite.indexOf("**MUST emit literal token, not paraphrase (STE-238 AC.3).**");
    expect(mustEmit).toBeGreaterThan(-1);
    expect(start).toBeLessThan(mustEmit);
  });

  test("spec-write deps-research persist sentence stays ahead of its MUST emit text", () => {
    const { start } = persistSentence(specWrite, DEPS_PATH);
    const mustEmit = specWrite.indexOf("**MUST emit `deps_research_invoked`**");
    expect(mustEmit).toBeGreaterThan(-1);
    expect(start).toBeLessThan(mustEmit);
  });
});

describe("STE-898 AC-STE-898.6 — gate-check #41 / #64 say escaped files are decoded", () => {
  const lines = readFileSync(GATE_CHECK, "utf-8").split("\n");

  function entry(prefix: string): string {
    const found = lines.find((l) => l.startsWith(prefix));
    expect(found).toBeString();
    return found!;
  }

  test("entry #41 spec_research_result_shape says an escaped file is decoded before grading", () => {
    const e = entry("41. **`spec_research_result_shape`**");
    expect(e).toMatch(/escaped/i);
    expect(e).toMatch(/decod[^\n]{0,80}\bbefore\b[^\n]{0,20}grad/i);
  });

  test("entry #64 deps_research_result_shape says an escaped file is decoded before grading", () => {
    const e = entry("64. **`deps_research_result_shape`**");
    expect(e).toMatch(/escaped/i);
    expect(e).toMatch(/decod[^\n]{0,80}\bbefore\b[^\n]{0,20}grad/i);
  });
});
