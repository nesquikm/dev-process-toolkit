// Tests for STE-886 — acPrefix takes only the fields it reads.
//
// AC-STE-886.1: the parameter is an exported `AcPrefixInput` naming
//   `frontmatter` (optional `tracker` and `id`, no `body`); a call with only
//   `{ frontmatter: { id } }` returns the six-character tail.
// AC-STE-886.2: a value with no `frontmatter` throws a TypeError naming the
//   expected `{ frontmatter: { id } }` shape, not a property-of-undefined error.
// AC-STE-886.3: every existing caller compiles unchanged (type-level check
//   via tsc on a fixture that reproduces each caller shape, plus the module's
//   own internal calls), and the existing acPrefix suite is left as is.
// AC-STE-886.4 is gate-level (full `bun test`), verified by the orchestrator.

import { describe, expect, test } from "bun:test";
import { Project, ts } from "ts-morph";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acPrefix } from "./ac_prefix";

const MODULE_PATH = join(import.meta.dir, "ac_prefix.ts");
const IMPORT_PATH = join(import.meta.dir, "import.ts");
const SOURCE = readFileSync(MODULE_PATH, "utf8");

// Invented ULID-shaped id; the last six chars are the expected tail.
const INVENTED_ID = "fr_01JZ9Q4M2T8VXK3N6P7RWYB5CD";
const INVENTED_TAIL = "WYB5CD";

/** The text of the `AcPrefixInput` declaration, or null when absent. */
function acPrefixInputDecl(): string | null {
  const iface = SOURCE.match(/export\s+interface\s+AcPrefixInput\b[^{]*\{([\s\S]*?)\n\}/);
  if (iface) return iface[1]!;
  const alias = SOURCE.match(/export\s+type\s+AcPrefixInput\s*=\s*([\s\S]*?);\s*\n/);
  return alias ? alias[1]! : null;
}

describe("AC-STE-886.1 — AcPrefixInput is the parameter type", () => {
  test("ac_prefix.ts exports an AcPrefixInput type", () => {
    expect(SOURCE).toMatch(/export\s+(interface|type)\s+AcPrefixInput\b/);
  });

  test("acPrefix's signature names AcPrefixInput, not FRSpec", () => {
    const sig = SOURCE.match(/export\s+function\s+acPrefix\s*\(\s*\w+\s*:\s*([A-Za-z_][\w]*)\s*\)/);
    expect(sig?.[1]).toBe("AcPrefixInput");
  });

  test("AcPrefixInput names frontmatter with optional tracker and id, and no body", () => {
    const decl = acPrefixInputDecl();
    expect(decl).not.toBeNull();
    expect(decl!).toMatch(/\bfrontmatter\??\s*:/);
    expect(decl!).toMatch(/\btracker\?\s*:/);
    expect(decl!).toMatch(/\bid\?\s*:/);
    expect(decl!).not.toMatch(/\bbody\??\s*:/);
  });

  test("a call with only { frontmatter: { id } } returns the six-character tail", () => {
    expect(acPrefix({ frontmatter: { id: INVENTED_ID } } as never)).toBe(INVENTED_TAIL);
  });

  test("a tracker-bound value with no id and no body returns the tracker id", () => {
    expect(acPrefix({ frontmatter: { tracker: { linear: "ZZQ-417" } } } as never)).toBe("ZZQ-417");
  });

  test("a mode-none value (tracker block all null) with no body returns the tail", () => {
    expect(
      acPrefix({ frontmatter: { id: INVENTED_ID, tracker: { linear: null, jira: null } } } as never),
    ).toBe(INVENTED_TAIL);
  });
});

describe("AC-STE-886.2 — a value with no frontmatter names the expected shape", () => {
  function callWithoutFrontmatter(): unknown {
    try {
      acPrefix({ id: INVENTED_ID } as never);
    } catch (err) {
      return err;
    }
    return undefined;
  }

  test("throws a TypeError", () => {
    expect(callWithoutFrontmatter()).toBeInstanceOf(TypeError);
  });

  test("the message names the { frontmatter: { id } } shape", () => {
    const err = callWithoutFrontmatter() as Error | undefined;
    expect(String(err?.message)).toContain("{ frontmatter: { id } }");
  });

  test("the message is not a property-of-undefined error", () => {
    const err = callWithoutFrontmatter() as Error | undefined;
    expect(String(err?.message)).not.toMatch(
      /undefined is not an object|Cannot read propert(y|ies) of undefined|null is not an object/,
    );
  });
});

// Bun strips types, so the type-level check runs the TypeScript compiler that
// ships inside ts-morph (a declared dependency), in process: nothing on PATH is
// needed, so the check always runs and never becomes a skip.
// No @types/node / @types/bun in this repo: module-resolution diagnostics for
// node built-ins are environment noise, not caller breakage.
const ENV_NOISE_CODES = new Set([2591, 2307, 2868, 2580]);

function tscDiagnostics(files: string[]): string[] {
  const project = new Project({
    compilerOptions: {
      noEmit: true,
      strict: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      skipLibCheck: true,
      allowImportingTsExtensions: true,
    },
  });
  for (const f of files) project.addSourceFileAtPath(f);
  return project
    .getPreEmitDiagnostics()
    .filter((d) => !ENV_NOISE_CODES.has(d.getCode()))
    .map((d) => `${d.getSourceFile()?.getFilePath() ?? "<global>"}: error TS${d.getCode()}: ${ts.flattenDiagnosticMessageText(d.getMessageText() as string | ts.DiagnosticMessageChain, " ")}`);
}

describe("AC-STE-886.3 — existing callers compile unchanged", () => {
  test("the existing callers in import.ts and ac_prefix.ts still pass body: \"\"", () => {
    const importSrc = readFileSync(IMPORT_PATH, "utf8");
    // renderFRFile's tracker-mode call and the scan's existing-record call.
    expect(importSrc).toMatch(/acPrefix\(\{\s*frontmatter:\s*\{\s*tracker:\s*\{\s*\[p\.trackerKey\]:\s*p\.trackerId\s*\},?\s*\},\s*body:\s*"",?\s*\}\)/);
    expect(SOURCE).toContain(`acPrefix({ frontmatter: existingFm, body: "" })`);
  });

  test("tsc accepts every caller shape plus the minimal one", () => {
    const dir = mkdtempSync(join(tmpdir(), "ste-886-tsc-"));
    try {
      const fixture = join(dir, "callers.ts");
      writeFileSync(
        fixture,
        [
          `import { acPrefix } from ${JSON.stringify(MODULE_PATH)};`,
          `import type { AcPrefixInput } from ${JSON.stringify(MODULE_PATH)};`,
          `import type { FRSpec } from ${JSON.stringify(join(import.meta.dir, "provider.ts"))};`,
          // A whole FRSpec (scanShortUlidCollision, /spec-write) stays assignable.
          `declare const spec: FRSpec;`,
          `export const a: string = acPrefix(spec);`,
          // scanShortUlidCollision's existing-record call.
          `declare const existingFm: Record<string, unknown>;`,
          `export const b: string = acPrefix({ frontmatter: existingFm, body: "" });`,
          // import.ts renderFRFile's tracker-mode call.
          `declare const p: { trackerKey: string; trackerId: string };`,
          `export const c: string = acPrefix({ frontmatter: { tracker: { [p.trackerKey]: p.trackerId } }, body: "" });`,
          // The minimal shape AC-STE-886.1 names.
          `export const d: string = acPrefix({ frontmatter: { id: "fr_01JZ9Q4M2T8VXK3N6P7RWYB5CD" } });`,
          `export const e: AcPrefixInput = { frontmatter: { id: "x" } };`,
          `export const f: AcPrefixInput = spec;`,
          "",
        ].join("\n"),
      );
      const diags = tscDiagnostics([fixture, MODULE_PATH])
        .filter((l) => l.includes("callers.ts") || l.includes("ac_prefix.ts"));
      expect(diags).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
