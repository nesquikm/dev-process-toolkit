// STE-956 (M_498ac7) — one makefile target matcher that reads make's own grammar.
//
// Before: `detect_runnability.ts` and `propose_verification.ts` each carried a
// copy of /^X[ \t]*:(?!:?=)/, which took assignments, target-specific
// variables and template text for rules, and missed multi-target rules and
// leading spaces (dpt#188). Every line below is checked through the shared
// matcher AND through both front doors, so a front door that keeps a private
// pattern cannot pass.
//
// AC coverage: AC-STE-956.1 – .6 (.7 is the build's mutation battery).

import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import * as runnability from "../adapters/_shared/src/detect_runnability";
import { proposeVerification } from "../adapters/_shared/src/propose_verification";

const SRC = join(import.meta.dir, "..", "adapters", "_shared", "src");
const made: string[] = [];
afterAll(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function tree(makefile: string): string {
  const root = mkdtempSync(join(tmpdir(), "ste956-make-"));
  made.push(root);
  writeFileSync(join(root, "Makefile"), makefile);
  return root;
}

// `matcher` is read off the module so a missing export fails each test by name
// instead of the whole file at import time.
function matcher(): (body: string, target: string) => boolean {
  const fn = (runnability as Record<string, unknown>).makefileDeclaresTarget;
  expect(typeof fn).toBe("function");
  return fn as (body: string, target: string) => boolean;
}

const TRUE_LINES: readonly string[] = [
  "run:",
  "run :",
  "run: deps",
  "run::",
  "run: ; echo hi",
  "run: ; FOO=1 cmd",
  "run: dep; FOO=1 cmd",
  "run: $(SRC:.c=.o)",
  "run: dep # a = b",
  "run other:",
  "other run:",
  "  run:",
  "run &: other",
  // Review round: a backslash-continued target list is one logical line,
  // and a reference's `=` or `:` is not syntax (make: both declare `run`).
  "run \\\n  other:\n\techo hi",
  "$(A=B) run: x",
  "${A:.c=.o} run: x",
  // Review round 2: CRLF line ends, and an even run of backslashes that ends no line (make: both declare `run`).
  "run \\\r\n  other:\r\n\techo hi",
  "X = a \\\\\nrun:\n\techo hi",
];

const FALSE_LINES: readonly string[] = [
  "run := x",
  "run ::= x",
  "run :::= x",
  "run ?= x",
  "run += x",
  "run != x",
  "run = x",
  "run: a=b",
  "run: FOO = bar",
  "run: FOO := bar",
  "run: FOO += bar",
  "run: FOO ?= bar",
  "run: export FOO=1",
  "run: override FOO=1",
  "run: private FOO=1",
  "foo: run := x",
  "MSG := other run: now",
  "\trun: x",
  "define TPL\nrun:\n\techo hi\nendef",
  ".PHONY: run",
  "# run:",
  "runner:",
  "prerun:",
  // Review round: continued variables and recipes are one logical line, a
  // nested define ends only at its own endef, and a tab-led endef ends nothing (make: none).
  "HELP = commands: \\\n  run: start the app \\\n  test: run the tests\nall:\n\techo a",
  "all:\n\techo a \\\n  run: x",
  "define OUTER\ndefine INNER\nendef\nrun:\nendef",
  "define X\n\tendef\nrun:\nendef",
  "# note \\\nrun:\n\techo hi",
  "define A\nfoo \\\nendef\nrun:\n\techo hi",
  // Review round 2: CRLF comments and a CRLF-continued variable declare nothing (make: none).
  "# run: start the app\r\nall:\r\n\techo a",
  "# To run: make dev\r\nall:\r\n\techo a",
  "HELP = a \\\r\n  run: b\r\nall:\r\n\techo a",
];

/** A body for one case: the line, plus a recipe so a rule line is a whole rule. */
function body(line: string): string {
  return line.includes("\n") ? `${line}\n` : `${line}\n\techo hi\n`;
}

function reportsMakefileRun(root: string): boolean {
  return runnability.detectRunnability(root).sources.some((s) => s.source === "makefile_run_target");
}

describe("AC-STE-956.1 one shared matcher, no private patterns", () => {
  test("makefileDeclaresTarget is exported from detect_runnability.ts", () => {
    matcher();
  });
  test("neither front door keeps a target regex of its own", () => {
    for (const file of ["detect_runnability.ts", "propose_verification.ts"]) {
      const text = readFileSync(join(SRC, file), "utf8");
      expect(text).not.toContain("RUN_TARGET_RE");
      expect(text).not.toContain("DEV_UP_TARGET_RE");
    }
  });
  test("propose_verification.ts reaches the shared matcher", () => {
    expect(readFileSync(join(SRC, "propose_verification.ts"), "utf8")).toContain("makefileDeclaresTarget");
  });
});

describe("AC-STE-956.2 rule lines that declare `run`", () => {
  for (const line of TRUE_LINES) {
    test(`true: ${JSON.stringify(line)}`, () => {
      expect(matcher()(body(line), "run")).toBe(true);
    });
  }
});

describe("AC-STE-956.3 lines that do not declare `run`", () => {
  for (const line of FALSE_LINES) {
    test(`false: ${JSON.stringify(line)}`, () => {
      expect(matcher()(body(line), "run")).toBe(false);
    });
  }
});

describe("AC-STE-956.4 both front doors give the matcher's answer", () => {
  const cases: Array<[string, boolean]> = [
    ...TRUE_LINES.map((l): [string, boolean] => [l, true]),
    ...FALSE_LINES.map((l): [string, boolean] => [l, false]),
  ];
  for (const [line, expected] of cases) {
    test(`probe #80 and the dev-up proposal: ${JSON.stringify(line)} → ${expected}`, () => {
      expect(reportsMakefileRun(tree(body(line)))).toBe(expected);
      const devUp = body(line).replace(/\brun\b/g, "dev-up");
      expect(proposeVerification(tree(devUp)).runCmd).toBe(expected ? "make dev-up" : null);
    });
  }
});

describe("AC-STE-956.5 makefile order is unchanged", () => {
  test("GNUmakefile wins over Makefile, target or not", () => {
    const root = mkdtempSync(join(tmpdir(), "ste956-order-"));
    made.push(root);
    writeFileSync(join(root, "GNUmakefile"), "build:\n\techo b\n");
    writeFileSync(join(root, "Makefile"), "run:\n\techo r\n");
    expect(reportsMakefileRun(root)).toBe(false);
    writeFileSync(join(root, "GNUmakefile"), "dev-up:\n\techo d\n");
    expect(proposeVerification(root).runCmd).toBe("make dev-up");
  });
});

// Stage C hardening (review of the STE-956 build): an assignment whose
// operator comes BEFORE the first colon is a variable, whatever follows; the
// `:=` case above passed only because its colon is the operator's own.
describe("AC-STE-956.3 hardening — assignments with a colon in the value, prefixed defines", () => {
  const more: readonly string[] = [
    "MSG = other run: now",
    "MSG ?= run: x",
    "MSG += run: x",
    "MSG != echo run: x",
    "override MSG = run: x",
    "override define TPL\nrun:\n\techo hi\nendef",
    "export define TPL\nrun:\n\techo hi\nendef",
  ];
  for (const line of more) {
    test(`false: ${JSON.stringify(line)}`, () => {
      expect(matcher()(body(line), "run")).toBe(false);
      expect(reportsMakefileRun(tree(body(line)))).toBe(false);
    });
  }
  test("a rule after a closed define block still counts", () => {
    expect(matcher()("define TPL\nx:\nendef\nrun:\n\techo hi\n", "run")).toBe(true);
  });
  // Review round 1: a recipe line is never a directive, so `\tdefine x` in a
  // recipe must not open a define block that hides every later rule.
  test("a tab-led `define` in a recipe opens no block", () => {
    expect(matcher()("build:\n\tdefine x\nrun:\n\techo hi\n", "run")).toBe(true);
  });
  test("`unexport` is a target-specific prefix like export", () => {
    expect(matcher()("run: unexport FOO = 1\n", "run")).toBe(false);
  });
});

describe("AC-STE-956.5 hardening — the dev-up proposal stops at the first makefile present", () => {
  test("a GNUmakefile without dev-up hides a Makefile that has it", () => {
    const root = mkdtempSync(join(tmpdir(), "ste956-order-devup-"));
    made.push(root);
    writeFileSync(join(root, "GNUmakefile"), "build:\n\techo b\n");
    writeFileSync(join(root, "Makefile"), "dev-up:\n\techo d\n");
    expect(proposeVerification(root).runCmd).toBe(null);
  });
});

describe("AC-STE-956.6 the two named limits keep their current answers", () => {
  // Amended by the review round: continued lines are now joined before scanning, so the
  // continuation limit is gone (its case moved to the true rows); two limits remain.
  test("the doc comment names both remaining limits", () => {
    const text = readFileSync(join(SRC, "detect_runnability.ts"), "utf8");
    expect(text).toMatch(/ifdef/);
    expect(text).toContain("$(T):");
  });
  test("limit: a rule inside ifdef is counted whatever the condition", () => {
    expect(matcher()("ifdef NEVER_SET\nrun:\n\techo hi\nendif\n", "run")).toBe(true);
  });
  test("limit: a variable target is not expanded", () => {
    expect(matcher()("T := run\n$(T):\n\techo hi\n", "run")).toBe(false);
  });
});
