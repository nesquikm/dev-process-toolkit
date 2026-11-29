// STE-889 (M_569e22) — count parsers for the other non-bun test runners.
//
// AC-STE-889.1 (six new stacks; the settings loader accepts each), .2 (each
// parser reads its runner's final summary; pending/todo are skips; the
// settings reference lists the summary lines read; no summary → a reason that
// names the runner), .3 (TAP summary comments for tap and node-test, plus the
// spec reporter's `ℹ pass N`), .4 (fixture provenance), .5 (`scripts.test`
// wins over dependencies in the refusal), .6 (the Remedy names a declarable
// entry per runner). AC-STE-889.7 is the full-suite gate, run by the
// orchestrator.
//
// Fixtures live under tests/fixtures/ste-889-runners/<runner>/. The node-test
// ones are real `node --test` captures; the other five are reconstructed from
// each runner's published reporter format and say so on their first line.
// Every test name inside them is invented.

import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { PLUGIN_ROOT, SHIPPED_SRC, cleanupTemps, makeProject, settingsYaml } from "./_m_b2fdc0_ste732_fixture";

afterAll(() => cleanupTemps());

// Loaded dynamically so a missing export reads as a failed assertion, not a
// compile error that takes the whole file down.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const P: any = await import(join(SHIPPED_SRC, "test_count_parser.ts"));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const L: any = await import(join(SHIPPED_SRC, "stack_layout.ts"));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const E: any = await import(join(SHIPPED_SRC, "deliver_stage_evidence.ts"));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const S: any = await import(join(SHIPPED_SRC, "project_settings.ts"));

const FIXTURES = join(PLUGIN_ROOT, "tests", "fixtures", "ste-889-runners");
const NEW_STACKS = ["mocha", "ava", "jasmine", "tap", "uvu", "node-test"] as const;
type NewStack = (typeof NEW_STACKS)[number];

const fixture = (runner: string, name: string): string => readFileSync(join(FIXTURES, runner, name), "utf8");

// ===========================================================================
// AC-STE-889.1 — Stack gains the six; the settings loader accepts each
// ===========================================================================

describe("AC-STE-889.1 — STACKS lists mocha, ava, jasmine, tap, uvu and node-test", () => {
  for (const stack of NEW_STACKS) {
    test(`STACKS includes ${stack}`, () => {
      expect([...P.STACKS]).toContain(stack);
    });
  }

  test("the stacks STE-882 shipped are all still there", () => {
    for (const s of ["bun", "pytest", "flutter", "vitest", "cargo", "playwright", "jest", "unknown"]) expect([...P.STACKS]).toContain(s);
  });
});

describe("AC-STE-889.1 — verification.test_commands accepts each new stack", () => {
  const commands: Record<NewStack, string[]> = {
    mocha: ["npx", "mocha"],
    ava: ["npx", "ava"],
    jasmine: ["npx", "jasmine"],
    tap: ["npx", "tap"],
    uvu: ["npx", "uvu", "tests"],
    "node-test": ["node", "--test"],
  };
  for (const stack of NEW_STACKS) {
    test(`{ stack: ${stack} } loads verbatim`, () => {
      const entry = [{ stack, command: commands[stack] }];
      const root = makeProject(`ste889-settings-${stack}`, {
        marker: "package.json",
        settings: settingsYaml(entry),
        files: { "package.json": `${JSON.stringify({ name: "acme-widgets", private: true })}\n` },
      });
      expect(S.loadProjectSection(root, "verification").test_commands).toEqual(entry);
    });
  }
});

// ===========================================================================
// AC-STE-889.2 / .3 — each parser reads the final summary
// ===========================================================================

interface Want {
  pass?: number;
  fail: number;
  skip: number;
}

/** [runner dir, fixture file, stack, expected counts]. Expected values come from the fixtures' own test lists. */
const SHAPES: Array<[string, string, NewStack, Want]> = [
  ["mocha", "all-pass.txt", "mocha", { pass: 4, fail: 0, skip: 0 }],
  ["mocha", "failing.txt", "mocha", { pass: 2, fail: 2, skip: 0 }],
  ["mocha", "skipped.txt", "mocha", { pass: 3, fail: 0, skip: 2 }],
  ["ava", "all-pass.txt", "ava", { pass: 5, fail: 0, skip: 0 }],
  // Ava prints `N tests passed` only when nothing failed, so a failing run's
  // summary carries no pass counter. Its pass count comes from the reporter's
  // per-test `✔` lines in that run instead (audit finding, AC-STE-889.2).
  ["ava", "failing.txt", "ava", { pass: 3, fail: 1, skip: 0 }],
  ["ava", "skipped.txt", "ava", { pass: 3, fail: 0, skip: 3 }],
  ["jasmine", "all-pass.txt", "jasmine", { pass: 6, fail: 0, skip: 0 }],
  ["jasmine", "failing.txt", "jasmine", { pass: 4, fail: 2, skip: 0 }],
  ["jasmine", "skipped.txt", "jasmine", { pass: 4, fail: 0, skip: 3 }],
  ["tap", "all-pass.txt", "tap", { pass: 4, fail: 0, skip: 0 }],
  ["tap", "failing.txt", "tap", { pass: 3, fail: 2, skip: 0 }],
  ["tap", "skipped.txt", "tap", { pass: 3, fail: 0, skip: 2 }],
  ["uvu", "all-pass.txt", "uvu", { pass: 5, fail: 0, skip: 0 }],
  ["uvu", "failing.txt", "uvu", { pass: 3, fail: 2, skip: 0 }],
  ["uvu", "skipped.txt", "uvu", { pass: 5, fail: 0, skip: 2 }],
  ["node-test", "all-pass.spec.txt", "node-test", { pass: 3, fail: 0, skip: 0 }],
  ["node-test", "failing.spec.txt", "node-test", { pass: 2, fail: 1, skip: 0 }],
  ["node-test", "skipped.spec.txt", "node-test", { pass: 2, fail: 0, skip: 2 }],
  ["node-test", "all-pass.tap.txt", "node-test", { pass: 3, fail: 0, skip: 0 }],
  ["node-test", "failing.tap.txt", "node-test", { pass: 2, fail: 1, skip: 0 }],
  ["node-test", "skipped.tap.txt", "node-test", { pass: 2, fail: 0, skip: 2 }],
];

function countProblems(output: string, stack: NewStack, want: Want): string[] {
  const parsed = P.parseTestOutput(output, stack);
  if (!parsed.ok) return [`parseTestOutput refused: ${JSON.stringify(parsed)}`];
  const c = parsed.count;
  const problems: string[] = [];
  if (c.failures + c.errors !== want.fail) problems.push(`fail ${c.failures + c.errors}, want ${want.fail}`);
  if (c.skipped !== want.skip) problems.push(`skip ${c.skipped}, want ${want.skip}`);
  if (want.pass !== undefined) {
    // `total` keeps the jest meaning: pass + fail, skips alongside.
    if (c.total !== want.pass + want.fail) problems.push(`total ${c.total}, want pass + fail = ${want.pass + want.fail}`);
    const counts = E.deriveRunCounts({ output, stack });
    const expected = { ok: true, pass: want.pass, fail: want.fail, skip: want.skip };
    if (JSON.stringify(counts) !== JSON.stringify(expected)) problems.push(`deriveRunCounts ${JSON.stringify(counts)}, want ${JSON.stringify(expected)}`);
  }
  return problems;
}

describe("AC-STE-889.2 — every new stack's parser maps its fixture summaries to pass / fail / skip", () => {
  for (const [dir, file, stack, want] of SHAPES) {
    test(`${dir}/${file} as ${stack}: ${JSON.stringify(want)}`, () => {
      expect(countProblems(fixture(dir, file), stack, want)).toEqual([]);
    });
  }
});

describe("AC-STE-889.2 — the last summary wins: a skipped run followed by a failing run reads the failing one", () => {
  const pairs: Array<[string, string, string, NewStack, Want]> = [
    ["mocha", "skipped.txt", "failing.txt", "mocha", { pass: 2, fail: 2, skip: 0 }],
    ["ava", "skipped.txt", "failing.txt", "ava", { pass: 3, fail: 1, skip: 0 }],
    ["jasmine", "skipped.txt", "failing.txt", "jasmine", { pass: 4, fail: 2, skip: 0 }],
    ["tap", "skipped.txt", "failing.txt", "tap", { pass: 3, fail: 2, skip: 0 }],
    ["uvu", "skipped.txt", "failing.txt", "uvu", { pass: 3, fail: 2, skip: 0 }],
    ["node-test", "skipped.spec.txt", "failing.spec.txt", "node-test", { pass: 2, fail: 1, skip: 0 }],
    ["node-test", "skipped.tap.txt", "failing.tap.txt", "node-test", { pass: 2, fail: 1, skip: 0 }],
  ];
  for (const [dir, first, second, stack, want] of pairs) {
    test(`${dir}: ${first} then ${second}`, () => {
      expect(countProblems(fixture(dir, first) + fixture(dir, second), stack, want)).toEqual([]);
    });
  }

  test("ava: a failing run followed by an all-pass run reads 0 failures, not the earlier run's `1 test failed`", () => {
    expect(countProblems(fixture("ava", "failing.txt") + fixture("ava", "all-pass.txt"), "ava", { pass: 5, fail: 0, skip: 0 })).toEqual([]);
  });
});

/** Wrap every digit run in bold-green SGR, as a FORCE_COLOR run colours its counters. */
const colourDigits = (s: string): string => s.replace(/\d+/g, (d) => `\x1b[1m\x1b[32m${d}\x1b[39m\x1b[22m`);

describe("AC-STE-889.2 — SGR colour is stripped before the summary is read", () => {
  for (const [dir, file, stack, want] of SHAPES.filter(([, f]) => f.startsWith("failing"))) {
    test(`coloured ${dir}/${file} as ${stack}`, () => {
      expect(countProblems(colourDigits(fixture(dir, file)), stack, want)).toEqual([]);
    });
  }
});

describe("AC-STE-889.2 — output with no summary gives no readable count, with a reason naming the runner", () => {
  const cases: Array<[string, string, NewStack, RegExp]> = [
    ["mocha", "no-summary.txt", "mocha", /\bmocha\b/i],
    ["ava", "no-summary.txt", "ava", /\bava\b/i],
    ["jasmine", "no-summary.txt", "jasmine", /\bjasmine\b/i],
    ["tap", "no-summary.txt", "tap", /\btap\b/i],
    ["uvu", "no-summary.txt", "uvu", /\buvu\b/i],
    ["node-test", "no-summary.spec.txt", "node-test", /node(-| --)test/i],
  ];
  for (const [dir, file, stack, names] of cases) {
    test(`${dir}/${file} as ${stack} → ok: false, reason names ${stack}`, () => {
      const parsed = P.parseTestOutput(fixture(dir, file), stack);
      expect(parsed.ok, JSON.stringify(parsed)).toBe(false);
      expect(parsed.reason).not.toMatch(/unknown stack/);
      expect(parsed.reason).toMatch(names);
    });
  }
});

describe("AC-STE-889.2 — the settings reference lists, per runner, the summary lines read", () => {
  const doc = readFileSync(join(PLUGIN_ROOT, "docs", "settings-reference.md"), "utf8");
  const lines = doc.split("\n");
  const tokens: Record<NewStack, string[]> = {
    mocha: ["passing", "failing", "pending"],
    ava: ["passed", "failed", "skipped", "todo"],
    jasmine: ["specs", "failures", "pending"],
    tap: ["# pass", "# fail", "# skip", "# todo"],
    uvu: ["Total:", "Passed:", "Skipped:"],
    "node-test": ["# pass", "ℹ pass"],
  };
  for (const stack of NEW_STACKS) {
    test(`a line of docs/settings-reference.md names \`${stack}\` with ${tokens[stack].join(", ")}`, () => {
      const hit = lines.filter((l) => l.includes(`\`${stack}\``) && tokens[stack].every((t) => l.includes(t)));
      expect(hit.length, `no line names \`${stack}\` together with ${tokens[stack].join(" / ")}`).toBeGreaterThan(0);
    });
  }

  test("the verification.test_commands row lists every new stack as declarable", () => {
    const row = lines.find((l) => l.startsWith("| `verification.test_commands`")) ?? "";
    for (const stack of NEW_STACKS) expect(row, row).toContain(`\`${stack}\``);
  });
});

// ===========================================================================
// AC-STE-889.3 — TAP summary comments and the spec reporter's ℹ form
// ===========================================================================

const TAP_SKIP_SPELLING = ["TAP version 13", "ok 1 - a", "ok 2 - b # SKIP", "ok 3 - c # SKIP", "not ok 4 - d", "1..4", "# tests 4", "# pass 1", "# fail 1", "# skip 2", "# todo 0", ""].join("\n");
const TAP_TODO_ONLY = ["TAP version 13", "ok 1 - a", "ok 2 - b # TODO", "1..2", "# tests 2", "# pass 1", "# fail 0", "# skipped 0", "# todo 1", ""].join("\n");

describe("AC-STE-889.3 — tap and node-test read `# skip N` as well as `# skipped N`, and `# todo N` as a skip", () => {
  for (const stack of ["tap", "node-test"] as const) {
    test(`${stack}: \`# skip 2\` → skip 2`, () => {
      expect(countProblems(TAP_SKIP_SPELLING, stack, { pass: 1, fail: 1, skip: 2 })).toEqual([]);
    });
    test(`${stack}: \`# todo 1\` with \`# skipped 0\` → skip 1`, () => {
      expect(countProblems(TAP_TODO_ONLY, stack, { pass: 1, fail: 0, skip: 1 })).toEqual([]);
    });
  }

  test("node-test reads the spec reporter's `ℹ pass N` lines (real capture, no `#` comments in the summary)", () => {
    const out = fixture("node-test", "failing.spec.txt");
    expect(out.split("\n").some((l) => /^ℹ pass \d+$/.test(l))).toBe(true);
    expect(out.split("\n").some((l) => /^# pass \d+$/.test(l))).toBe(false);
    expect(countProblems(out, "node-test", { pass: 2, fail: 1, skip: 0 })).toEqual([]);
  });
});

// ===========================================================================
// AC-STE-889.4 — fixture provenance
// ===========================================================================

const REAL_HEADER = /^# provenance: real run, node v26\.10\.0, node --test\b.*$/;
const reconstructedHeader = (runner: string): string =>
  `# provenance: reconstructed from ${runner}'s published reporter format; not captured from a real run`;

describe("AC-STE-889.4 — every parser has all-pass, failing, skipped and summary-less fixtures", () => {
  for (const runner of NEW_STACKS) {
    test(`${runner}: the four shapes exist`, () => {
      const files = existsSync(join(FIXTURES, runner)) ? readdirSync(join(FIXTURES, runner)) : [];
      for (const shape of ["all-pass", "failing", "skipped", "no-summary"]) {
        expect(files.some((f) => f.startsWith(`${shape}.`)), `${runner} has no ${shape} fixture: ${files.join(", ")}`).toBe(true);
      }
    });
  }

  test("node-test has spec-reporter and TAP-reporter captures of all three counted shapes", () => {
    const files = readdirSync(join(FIXTURES, "node-test"));
    for (const shape of ["all-pass", "failing", "skipped"]) {
      expect(files).toContain(`${shape}.spec.txt`);
      expect(files).toContain(`${shape}.tap.txt`);
    }
  });
});

describe("AC-STE-889.4 — every fixture's first line states its provenance", () => {
  for (const runner of NEW_STACKS) {
    const dir = join(FIXTURES, runner);
    const files = existsSync(dir) ? readdirSync(dir) : [];
    for (const file of files) {
      test(`${runner}/${file}`, () => {
        const first = readFileSync(join(dir, file), "utf8").split("\n")[0];
        if (runner === "node-test") expect(first).toMatch(REAL_HEADER);
        else expect(first).toBe(reconstructedHeader(runner));
      });
    }
  }

  test("no fixture carries a home-directory path", () => {
    for (const runner of NEW_STACKS) {
      const dir = join(FIXTURES, runner);
      for (const file of readdirSync(dir)) expect(readFileSync(join(dir, file), "utf8"), `${runner}/${file}`).not.toMatch(/\/Users\/|\/home\//);
    }
  });
});

// ===========================================================================
// AC-STE-889.5 — the refusal names the runner scripts.test invokes
// ===========================================================================

const pkgProject = (label: string, body: Record<string, unknown>): string =>
  makeProject(label, {
    marker: "package.json",
    settings: null,
    files: { "package.json": `${JSON.stringify({ name: "acme-widgets", private: true, ...body }, null, 2)}\n` },
  });

const verdictOf = (refusal: unknown): string => (typeof refusal === "string" ? (refusal.split("\n")[0] ?? "") : `no refusal: ${JSON.stringify(refusal)}`);

describe("AC-STE-889.5 — scripts.test beats the dependency keys in the refusal", () => {
  test("scripts.test runs mocha, devDependencies list jest → the refusal names mocha, not jest", () => {
    const root = pkgProject("ste889-script-over-dep-1", { scripts: { test: "mocha 'test/**/*.spec.js'" }, devDependencies: { jest: "^29.7.0" } });
    const verdict = verdictOf(L.tableGateRefusal(root));
    expect(verdict).toMatch(/\bmocha\b/);
    expect(verdict).not.toMatch(/\bjest\b/);
  });

  test("scripts.test runs `node --test`, dependencies list ava → the refusal names node --test, not ava", () => {
    const root = pkgProject("ste889-script-over-dep-2", { scripts: { test: "node --test test/" }, dependencies: { ava: "^6.0.0" } });
    const verdict = verdictOf(L.tableGateRefusal(root));
    expect(verdict).toMatch(/node --test/);
    expect(verdict).not.toMatch(/\bava\b/);
  });

  test("packageJsonTestRunner agrees: mocha script + jest devDependency → mocha", () => {
    const root = pkgProject("ste889-runner-fn", { scripts: { test: "mocha" }, devDependencies: { jest: "^29.7.0" } });
    expect(L.packageJsonTestRunner(root)).toBe("mocha");
  });

  test("a deps-only signal still refuses, naming the dependency runner", () => {
    const root = pkgProject("ste889-deps-only", { scripts: { test: "node ./scripts/run-checks.js" }, devDependencies: { ava: "^6.0.0" } });
    expect(verdictOf(L.tableGateRefusal(root))).toMatch(/\bava\b/);
  });

  test("a `bun test` script still wins first: no refusal even with mocha and jest listed", () => {
    const root = pkgProject("ste889-bun-first", { scripts: { test: "bun test" }, devDependencies: { mocha: "^10.0.0", jest: "^29.7.0" } });
    expect(L.tableGateRefusal(root)).toBeNull();
  });
});

// ===========================================================================
// AC-STE-889.6 — the Remedy names the matching declarable entry
// ===========================================================================

const remedyOf = (refusal: unknown): string =>
  typeof refusal === "string" ? (refusal.split("\n").find((l) => /^Remedy:/.test(l)) ?? "no Remedy line") : `no refusal: ${JSON.stringify(refusal)}`;

describe("AC-STE-889.6 — the Remedy names { stack: <name>, command: [...] } for each runner with a parser", () => {
  const cases: Array<[string, string, string, string[]]> = [
    ["mocha", "mocha", "mocha", ["mocha"]],
    ["ava", "ava --verbose", "ava", ["ava"]],
    ["jasmine", "jasmine", "jasmine", ["jasmine"]],
    ["tap", "tap test/*.js", "tap", ["tap"]],
    ["uvu", "uvu tests", "uvu", ["uvu"]],
    ["node --test", "node --test test/", "node-test", ["node", "--test"]],
  ];
  for (const [runner, script, stack, argWords] of cases) {
    test(`scripts.test = ${JSON.stringify(script)} → Remedy names { stack: ${stack}, command: [...] }`, () => {
      const root = pkgProject(`ste889-remedy-${stack}`, { scripts: { test: script } });
      const remedy = remedyOf(L.tableGateRefusal(root));
      const m = new RegExp(`\\{ stack: ${stack.replace("-", "\\-")}, command: \\[([^\\]]+)\\] \\}`).exec(remedy);
      expect(m, `${runner}: ${remedy}`).not.toBeNull();
      const argv = m![1].split(",").map((a) => a.trim());
      for (const w of argWords) expect(argv, remedy).toContain(w);
    });
  }

  test("jest and vitest keep their STE-882 entries", () => {
    const jest = remedyOf(L.tableGateRefusal(pkgProject("ste889-remedy-jest", { devDependencies: { jest: "^29.7.0" } })));
    const vitest = remedyOf(L.tableGateRefusal(pkgProject("ste889-remedy-vitest", { devDependencies: { vitest: "^2.1.8" } })));
    expect(jest).toContain("{ stack: jest, command: [npx, jest, --ci] }");
    expect(vitest).toContain("{ stack: vitest, command: [npx, vitest, run] }");
  });
});
