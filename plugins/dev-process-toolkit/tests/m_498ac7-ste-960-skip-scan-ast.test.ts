// STE-960 (M_498ac7) — the AC-STE-616.16 skip scan reads call expressions from a
// TypeScript parse, not lines from a regex. Every fixture source below is a
// string held by this file, so no direct skip call is written in its code.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { skipCallSites } from "./_skip_call_sites";

const ROOT = join(import.meta.dir, "..");
const P = "tests/fixture.test.ts";

describe("AC-STE-960.2 text that is not a call is not a site", () => {
  const cases: Array<[string, string]> = [
    ["single-quoted string", `const s = 'test.skip("x", () => {})';\n`],
    ["double-quoted string", `const s = "test.skip(\\"x\\", () => {})";\n`],
    ["template string", "const s = `test.skip(\"x\", () => {})`;\n"],
    ["line comment", `// test.skip("x", () => {})\n`],
    ["block comment", `/* describe.skipIf(c)("x", () => {}) */\n`],
  ];
  for (const [name, src] of cases) {
    test(`${name} -> 0 sites`, () => {
      expect(skipCallSites(P, src)).toEqual([]);
    });
  }
});

describe("AC-STE-960.3 real calls are one site each", () => {
  test("a direct call", () => {
    expect(skipCallSites(P, `test.skip("x", () => {});\n`)).toHaveLength(1);
  });
  test("a call inside a template literal's substitution", () => {
    const src = "const s = `a ${test.skip(\"x\", () => {})} b`;\n";
    expect(skipCallSites(P, src)).toHaveLength(1);
  });
  test("describe.skipIf(c)(...)", () => {
    expect(skipCallSites(P, `describe.skipIf(c)("x", () => {});\n`)).toHaveLength(1);
  });
});

describe("AC-STE-960.4 only direct calls count", () => {
  test("a conditional callee expression -> 0 sites", () => {
    expect(skipCallSites(P, `(c ? describe.skip : describe)("x", () => {});\n`)).toEqual([]);
  });
});

describe("AC-STE-960.5 site text", () => {
  test("path, then the trimmed line the callee starts on", () => {
    const src = `import x from "y";\n    test.skipIf(!ok)(\n  "named",\n  () => {},\n);\n`;
    expect(skipCallSites(P, src)).toEqual([`${P}: test.skipIf(!ok)(`]);
  });
});

describe("AC-STE-960.6 the pin drops the 8 non-code entries", () => {
  const pin = JSON.parse(readFileSync(join(ROOT, "tests", "fixtures", "ste-616-kickoff-skips.json"), "utf-8"));
  const dropped = [
    "adapters/_shared/src/signature_extractor_dart.test.ts: // under `describe.skipIf(!hasDart)` so machines without the SDK pass cleanly",
    "adapters/_shared/src/signature_extractor_python.test.ts: // `describe.skipIf(!hasGriffe)` so machines without the tool pass cleanly",
    "tests/m117-ste-425-falsifiable-coverage.test.ts: // `test.skipIf(!existsSync(...))`. Ignoring changes nothing about whether",
    "tests/m136-ste-528-firing-caller.test.ts: `test.skip(\"deliberately skipped case ${index + 1}\", () => {`,",
    "tests/m136-ste-529-named-skips.test.ts: (name) => `test.skip(${JSON.stringify(name)}, () => { expect(1).toBe(2); });`,",
    "tests/m136-ste-529-named-skips.test.ts: ...skipped.map((name) => `test.skip(${JSON.stringify(name)}, () => { expect(1).toBe(2); });`),",
    "tests/m136-ste-529-named-skips.test.ts: `test.skip(${JSON.stringify(name)}, () => { expect(1).toBe(2); });`,",
    "tests/m136-ste-531-order-fires.test.ts: `test.skip(\"deliberately skipped fixture case ${index + 1}\", () => {`,",
  ];
  test("none of the 8 remain and the other 32 stay", () => {
    const sites = pin.sites as string[];
    expect(sites.filter((s) => dropped.includes(s))).toEqual([]);
    expect(sites).toHaveLength(32);
  });
  test("amended_by names STE-960", () => {
    expect(pin.amended_by).toContain("STE-960");
  });
});

describe("AC-STE-960.7 the STE-931 fixture line is plain", () => {
  const src = readFileSync(join(ROOT, "tests", "m_f406bd-ste-931-sibling-capture.test.ts"), "utf-8");
  test("spelled as one literal", () => {
    expect(src).toContain(`      'test.skip("parked", () => {});',\n`);
  });
  test("the two-pieces comment is gone", () => {
    expect(src).not.toContain("spelled in two pieces");
  });
});

describe("AC-STE-960.8 regression: a skip call held in a string is not a site", () => {
  test("a string holding a skip call as fixture text -> 0 sites", () => {
    const src = `const fixture = 'test.skip("parked", () => {});';\n`;
    expect(skipCallSites(P, src)).toEqual([]);
  });
});
