// AC-STE-980.8 — the receipt call of /tdd prints `best_practices: on` when the manifest has entries.

import { describe, expect, test } from "bun:test";
import { chmodSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { MANIFEST, MANIFEST_REL, SRC, assign, cleanup, mutatedSrc, put, repo, run } from "./_m_be0bd0_fixture";

cleanup();
const T = 60_000;
const ON = "best_practices: on";
const BROKEN = "best_practices: specs/best-practices.yaml is broken, no documents were given to the forks";
const EMPTY = "best_practices: []\n";

function receipt(root: string, skill = "tdd", src = SRC): string[] {
  const r = run(join(src, "gate_receipt.ts"), [skill, root], root, { CLAUDE_PLUGIN_ROOT: dirname(dirname(dirname(src))) });
  expect({ code: r.code, err: r.err }).toEqual({ code: 0, err: "" });
  const lines = r.out.split("\n").filter(Boolean);
  expect(lines[0]).toStartWith("dpt-receipt: ");
  return lines.slice(1);
}
const project = (manifest: string | null) => {
  const root = repo({ files: { ".gitignore": ".dpt/\n", "src/a.ts": "export {};\n" } });
  if (manifest !== null) put(root, MANIFEST_REL, manifest);
  return root;
};

describe("AC-STE-980.8 the switch line", () => {
  test("a manifest with entries: the line, for `tdd` only", () => {
    const root = project(MANIFEST);
    expect(receipt(root)).toEqual([ON]);
    expect(receipt(root, "gate-check")).toEqual([]);
  }, T);

  for (const [name, manifest] of [["absent", null], ["empty", EMPTY]] as const) {
    test(`${name}: nothing but the receipt`, () => {
      expect(receipt(project(manifest))).toEqual([]);
    }, T);
  }

  test("a manifest that does not parse: one fixed line, without the parser's message", () => {
    const root = project("best_practices:\n  - name: [unclosed\n");
    expect(receipt(root)).toEqual([BROKEN]);
    expect(receipt(root, "gate-check")).toEqual([]);
  }, T);

  test("a manifest that cannot be read: the same line", () => {
    const root = project(MANIFEST);
    chmodSync(join(root, MANIFEST_REL), 0o000);
    expect(receipt(root)).toEqual([BROKEN]);
    rmSync(join(root, MANIFEST_REL));
    put(root, `${MANIFEST_REL}/file`, "a folder in its place\n");
    expect(receipt(root)).toEqual([BROKEN]);
  }, T);
});

describe("AC-STE-980.10 the switch line's mutations", () => {
  const lines = (mark: string, change: ((line: string) => string) | null, manifest: string) =>
    receipt(project(manifest), "tdd", mutatedSrc("gate_receipt.ts", (l) => l.endsWith(`// mutation: ${mark}`), change));

  test("print nothing for a broken manifest", () => {
    const broken = "best_practices:\n  - name: [unclosed\n";
    expect([lines("switch-broken", null, broken), lines("switch-broken", assign("null"), broken)]).toEqual([[BROKEN], []]);
  }, T);

  test("print the line for an empty list", () => {
    expect([lines("switch-empty", null, EMPTY), lines("switch-empty", assign("true"), EMPTY)]).toEqual([[], [ON]]);
  }, T);
});
