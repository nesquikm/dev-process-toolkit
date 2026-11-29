// STE-890 (M_569e22) — tidy-ups left after v3.13.0.
//
// AC-STE-890.1: every relative markdown link in specs/plan/archive/*.md that
//   points into frs/archive/ resolves to an existing file.
// AC-STE-890.2: the archival path no longer writes the broken
//   `../frs/archive/` form (STE-736 fixed it), so this pins the current
//   correct form: an active plan linking two FRs, archived the documented way
//   (every move first, then `rewriteArchiveLinks` per FR), ends with links of
//   the form `../../frs/archive/<id>.md` that resolve.
// AC-STE-890.3 (amended 2026-11-29): `AcPrefixInput` keeps its FRSpec-derived
//   base on purpose, with a comment saying why. (The STE-886 type fixture in
//   adapters/_shared/src/ac_prefix_input.test.ts is the compile check.)
// AC-STE-890.4: `packageJsonListsVitest` is renamed
//   `packageJsonNamesNonBunRunner`, no alias left.
// AC-STE-890.5: `TEST_COMMAND_STACKS` is gone.
// AC-STE-890.6 is the full-suite gate, run by the orchestrator.
//
// All ids are fake (STE-90xx, M_feed0x): this is a public repo.

import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const PLUGIN_ROOT = resolve(import.meta.dir, "..");
const REPO_ROOT = resolve(PLUGIN_ROOT, "..", "..");
const SRC = join(PLUGIN_ROOT, "adapters", "_shared", "src");
const SELF = resolve(import.meta.path);

const temps: string[] = [];
afterAll(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});
function tempDir(label: string): string {
  const d = mkdtempSync(join(tmpdir(), `ste890-${label}-`));
  temps.push(d);
  return d;
}

const LINK_TARGET_RE = /\]\(([^)\s]+)\)/g;

/** Relative link targets (query / fragment stripped) in `text` that point into frs/archive/. */
function archiveFrTargets(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(LINK_TARGET_RE)) {
    const t = m[1]!;
    if (/^[a-z]+:/i.test(t) || t.startsWith("/")) continue;
    const path = t.split(/[?#]/)[0]!;
    if (path.includes("frs/archive/")) out.push(path);
  }
  return out;
}

// ===========================================================================
// AC-STE-890.1 — archived plans' FR links resolve
// ===========================================================================

describe("AC-STE-890.1 — every frs/archive/ link in specs/plan/archive/*.md resolves", () => {
  const dir = join(REPO_ROOT, "specs", "plan", "archive");
  const plans = readdirSync(dir).filter((n) => n.endsWith(".md")).sort();

  test("the walk sees archived plans carrying frs/archive/ links (the scan is not vacuous)", () => {
    const linked = plans.filter((n) => archiveFrTargets(readFileSync(join(dir, n), "utf-8")).length > 0);
    expect(linked.length).toBeGreaterThan(0);
  });

  test("no archived plan links an frs/archive/ file that does not exist", () => {
    const broken: string[] = [];
    for (const name of plans) {
      for (const target of archiveFrTargets(readFileSync(join(dir, name), "utf-8"))) {
        if (!existsSync(resolve(dir, target))) broken.push(`specs/plan/archive/${name} → ${target}`);
      }
    }
    expect(broken).toEqual([]);
  });
});

// ===========================================================================
// AC-STE-890.2 — the archival path writes the resolving form
// ===========================================================================

describe("AC-STE-890.2 — archiving a plan with FR links leaves links that resolve", () => {
  const FR_BODY = "---\nstatus: active\n---\n\n# Fake FR\n";
  const PLAN = "specs/plan/M_feed0a.md";
  const ARCHIVED_PLAN = "specs/plan/archive/M_feed0a.md";
  const FRS = ["STE-9081", "STE-9082"];

  function mv(root: string, from: string, to: string): void {
    mkdirSync(dirname(join(root, to)), { recursive: true });
    renameSync(join(root, from), join(root, to));
  }

  async function archivedPlanText(): Promise<{ root: string; text: string }> {
    const root = tempDir("archive");
    const files: Record<string, string> = {
      "specs/frs/STE-9081.md": FR_BODY,
      "specs/frs/STE-9082.md": FR_BODY,
      [PLAN]: "# Plan\n\n- [STE-9081](../frs/STE-9081.md) first\n- [STE-9082](../frs/STE-9082.md#notes) second\n",
    };
    for (const [rel, content] of Object.entries(files)) {
      mkdirSync(dirname(join(root, rel)), { recursive: true });
      writeFileSync(join(root, rel), content);
    }
    const { rewriteArchiveLinks } = await import(join(SRC, "spec_archive", "rewrite_links.ts"));
    // docs/implement-reference.md § Milestone Archival Procedure step e: every move first, then the rewrite per FR.
    mv(root, PLAN, ARCHIVED_PLAN);
    for (const id of FRS) mv(root, `specs/frs/${id}.md`, `specs/frs/archive/${id}.md`);
    for (const id of FRS) rewriteArchiveLinks(root, id);
    return { root, text: readFileSync(join(root, ARCHIVED_PLAN), "utf-8") };
  }

  test("the archived plan's FR links take the ../../frs/archive/<id>.md form", async () => {
    const { text } = await archivedPlanText();
    expect(text).toContain("[STE-9081](../../frs/archive/STE-9081.md)");
    expect(text).toContain("[STE-9082](../../frs/archive/STE-9082.md#notes)");
  });

  test("the archived plan carries no ../frs/archive/ link (the broken one-folder-short form)", async () => {
    const { text } = await archivedPlanText();
    expect(text).not.toMatch(/\]\(\.\.\/frs\/archive\//);
  });

  test("every frs/archive/ link in the archived plan resolves", async () => {
    const { root, text } = await archivedPlanText();
    const planDir = dirname(join(root, ARCHIVED_PLAN));
    const targets = archiveFrTargets(text);
    expect(targets.length).toBe(2);
    expect(targets.filter((t) => !existsSync(resolve(planDir, t)))).toEqual([]);
  });
});

// ===========================================================================
// AC-STE-890.3 (amended by supervisor ruling, 2026-11-29) — AcPrefixInput keeps its base, on purpose
// ===========================================================================

describe("AC-STE-890.3 — AcPrefixInput keeps its Partial<Omit<FRSpec, \"frontmatter\">> base, and says why", () => {
  const SOURCE = readFileSync(join(SRC, "ac_prefix.ts"), "utf-8");
  const DECL = 'export interface AcPrefixInput extends Partial<Omit<FRSpec, "frontmatter">> {';

  test("the declaration keeps the FRSpec-derived base and its single named member", () => {
    expect(SOURCE.split(DECL).length - 1, "exactly one AcPrefixInput declaration, with its base").toBe(1);
    const body = SOURCE.slice(SOURCE.indexOf(DECL) + DECL.length, SOURCE.indexOf("\n}", SOURCE.indexOf(DECL)));
    expect(body.trim()).toBe("frontmatter: { tracker?: unknown; id?: unknown; [key: string]: unknown };");
  });

  test("the doc comment directly above the interface records why the base is load-bearing", () => {
    const before = SOURCE.slice(0, SOURCE.indexOf(DECL));
    const comment = before.slice(before.lastIndexOf("/**"));
    expect(comment.trimEnd().endsWith("*/"), "a doc comment sits directly above the interface").toBe(true);
    expect(comment, "names the FRSpec-argument failure").toMatch(/FRSpec[\s\S]*index signature/);
    expect(comment, "names the body-literal failure").toMatch(/body[\s\S]*excess-property/);
  });

  test("acPrefix's parameter stays spec: AcPrefixInput", () => {
    expect(SOURCE).toMatch(/export\s+function\s+acPrefix\s*\(\s*spec\s*:\s*AcPrefixInput\s*\)/);
  });
});

// ===========================================================================
// AC-STE-890.4 — packageJsonListsVitest → packageJsonNamesNonBunRunner
// ===========================================================================

/** Plugin files (node_modules excluded, this file excluded) whose text contains `needle`. */
function pluginFilesContaining(needle: string, under: string = PLUGIN_ROOT): string[] {
  const hits: string[] = [];
  const walk = (d: string): void => {
    for (const name of readdirSync(d)) {
      if (name === "node_modules" || name === ".git") continue;
      const p = join(d, name);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else if (st.isFile() && resolve(p) !== SELF && /\.(ts|js|mjs|md|json|ya?ml|sh)$/.test(name)) {
        if (readFileSync(p, "utf-8").includes(needle)) hits.push(p.slice(PLUGIN_ROOT.length + 1));
      }
    }
  };
  walk(under);
  return hits.sort();
}

describe("AC-STE-890.4 — the runner predicate is named for what it detects", () => {
  test("stack_layout.ts exports packageJsonNamesNonBunRunner as a function", async () => {
    const mod = await import(join(SRC, "stack_layout.ts"));
    expect(typeof mod.packageJsonNamesNonBunRunner).toBe("function");
  });

  test("packageJsonNamesNonBunRunner is true for a package.json listing vitest, false for one with none", async () => {
    const mod = await import(join(SRC, "stack_layout.ts"));
    const withVitest = tempDir("vitest");
    writeFileSync(join(withVitest, "package.json"), JSON.stringify({ devDependencies: { vitest: "^1.0.0" } }));
    const plain = tempDir("plain");
    writeFileSync(join(plain, "package.json"), JSON.stringify({ scripts: { test: "bun test" } }));
    expect({ vitest: mod.packageJsonNamesNonBunRunner?.(withVitest), plain: mod.packageJsonNamesNonBunRunner?.(plain) }).toEqual({
      vitest: true,
      plain: false,
    });
  });

  test("stack_layout.ts no longer exports packageJsonListsVitest (no alias)", async () => {
    const mod = await import(join(SRC, "stack_layout.ts"));
    expect("packageJsonListsVitest" in mod).toBe(false);
  });

  test("packageJsonListsVitest appears nowhere in the plugin (source, tests, docs)", () => {
    expect(pluginFilesContaining("packageJsonListsVitest")).toEqual([]);
  });

  test("capture_skip_baseline.ts calls packageJsonNamesNonBunRunner", () => {
    const src = readFileSync(join(SRC, "capture_skip_baseline.ts"), "utf-8");
    expect(src).toContain("packageJsonNamesNonBunRunner(projectRoot)");
  });
});

// ===========================================================================
// AC-STE-890.5 — TEST_COMMAND_STACKS is gone
// ===========================================================================

describe("AC-STE-890.5 — the unread TEST_COMMAND_STACKS export is removed", () => {
  test("project_settings.ts no longer exports TEST_COMMAND_STACKS", async () => {
    const mod = await import(join(SRC, "project_settings.ts"));
    expect("TEST_COMMAND_STACKS" in mod).toBe(false);
  });

  test("TEST_COMMAND_STACKS appears nowhere in the plugin", () => {
    expect(pluginFilesContaining("TEST_COMMAND_STACKS")).toEqual([]);
  });

  test("the STE-732 suite pins the loader's accepted stack list, not the removed export", () => {
    const suite = readFileSync(join(PLUGIN_ROOT, "tests", "m_b2fdc0-ste-732-parsers.test.ts"), "utf-8");
    expect(suite).toContain("the loader's accepted stacks are exactly STACKS minus unknown");
  });
});
