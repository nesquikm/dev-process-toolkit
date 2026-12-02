// STE-906 (M_ef060c) — ship time checks that a milestone's traceability rows
// name every file its fixes touched.
//
// Behaviour rows (AC-STE-906.1..12) drive `traceabilityGaps` and its CLI in
// `adapters/_shared/src/spec_archive/traceability_coverage.ts`, and the new
// `mergeTraceabilityFiles` writer export in `append_traceability_row.ts`,
// against synthetic git repositories built in a tmpdir. Prose rows
// (AC-STE-906.13, AC-STE-906.15) read the ship SKILL and its reference doc.
//
// The module is loaded with a dynamic import, so a missing module or export
// fails each test on its own instead of failing the whole file at load time.

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const PLUGIN = join(import.meta.dir, "..");
const COVERAGE = join(PLUGIN, "adapters/_shared/src/spec_archive/traceability_coverage.ts");
const WRITER = join(PLUGIN, "adapters/_shared/src/spec_archive/append_traceability_row.ts");
const ARCHIVE_ONLY = join(PLUGIN, "adapters/_shared/src/archive_only_change.ts");
const SHIP_SKILL = join(PLUGIN, "skills/ship-milestone/SKILL.md");
const SHIP_REFERENCE = join(PLUGIN, "docs/ship-milestone-reference.md");
const T = 30_000;

// The AC-STE-906.13 paragraph, byte for byte.
const REFUSAL_5_PARAGRAPH =
  "5. **Traceability rows miss fix-round files**. Run `bun run ${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/spec_archive/traceability_coverage.ts <projectRoot> <milestone>`. It grades only this milestone: each file that a fix commit after the archive commit touched, under a `Refs:` line naming one of its FRs, must appear in one of those FRs' Traceability Matrix rows. Exit 1 ⇒ refuse with its stderr verbatim; the remedy is the same command with `--write`, then a commit of `specs/requirements.md` alone. Exit 0 ⇒ continue, including after its `not graded` and `no row` lines.";

// ---------------------------------------------------------------------------
// Module access
// ---------------------------------------------------------------------------

type Gap = { frId: string; file: string; commits: string[] };
type Graded = { graded: true; gaps: Gap[]; unrowed: string[] };
type NotGraded = { graded: false; reason: string };

async function gapsOf(root: string, milestone: string): Promise<Graded | NotGraded> {
  const mod = (await import(COVERAGE)) as { traceabilityGaps?: (r: string, m: string) => unknown };
  expect(typeof mod.traceabilityGaps, "traceability_coverage.ts exports traceabilityGaps").toBe("function");
  return (await mod.traceabilityGaps!(root, milestone)) as Graded | NotGraded;
}

async function gradedGapsOf(root: string, milestone: string): Promise<Graded> {
  const r = await gapsOf(root, milestone);
  expect(r.graded, `graded (got ${JSON.stringify(r)})`).toBe(true);
  return r as Graded;
}

async function writerExports(): Promise<{
  HEADING_RE: RegExp;
  locateMatrixSection: (c: string) => { sectionStart: number; sectionEnd: number } | null;
  mergeTraceabilityFiles: (root: string, frId: string, files: string[]) => unknown;
}> {
  return (await import(WRITER)) as never;
}

// ---------------------------------------------------------------------------
// Fixture git repositories
// ---------------------------------------------------------------------------

function cleanEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined || k.startsWith("GIT_")) continue;
    env[k] = v;
  }
  return env;
}

const GIT_ENV = {
  ...cleanEnv(),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "dev",
  GIT_AUTHOR_EMAIL: "dev@example.invalid",
  GIT_COMMITTER_NAME: "dev",
  GIT_COMMITTER_EMAIL: "dev@example.invalid",
};
const GIT_FLAGS = ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "-c", "gc.auto=0"];

interface Repo {
  root: string;
  git: (...args: string[]) => string;
  write: (rel: string, content: string) => void;
  remove: (rel: string) => void;
  read: (rel: string) => string;
  commit: (message: string) => string;
  cleanup: () => void;
}

function makeRepo(): Repo {
  const base = mkdtempSync(join(tmpdir(), "ste906-"));
  const root = join(base, "repo");
  mkdirSync(root);
  const git = (...args: string[]): string => {
    const r = spawnSync("git", [...GIT_FLAGS, ...args], { cwd: root, env: GIT_ENV, encoding: "utf-8" });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
    return r.stdout;
  };
  git("init", "-q", "-b", "main");
  const write = (rel: string, content: string): void => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), content);
  };
  const remove = (rel: string): void => rmSync(join(root, rel), { force: true });
  const read = (rel: string): string => readFileSync(join(root, rel), "utf-8");
  const commit = (message: string): string => {
    git("add", "-A");
    const msgFile = join(base, "msg.txt");
    writeFileSync(msgFile, message);
    git("commit", "-q", "--allow-empty", "--cleanup=verbatim", "-F", msgFile);
    return git("rev-parse", "HEAD").trim();
  };
  const cleanup = (): void => {
    spawnSync("rm", ["-rf", base]);
    if (existsSync(base)) throw new Error(`fixture dir not removed: ${base}`);
  };
  return { root, git, write, remove, read, commit, cleanup };
}

function frFile(id: string, milestone: string): string {
  return [
    "---",
    `title: Synthetic FR ${id}`,
    `milestone: ${milestone}`,
    "status: archived",
    "archived_at: 2026-01-01T00:00:00Z",
    "tracker:",
    `  linear: ${id}`,
    "created_at: 2026-01-01T00:00:00Z",
    "---",
    "",
    `# Synthetic FR ${id}`,
    "",
  ].join("\n");
}

function requirements(rows: string[]): string {
  return [
    "# Requirements",
    "",
    "## Traceability Matrix",
    "",
    "| Requirement | Implementation | Tests |",
    "|-------------|----------------|-------|",
    ...rows,
    "",
  ].join("\n");
}

function planFile(milestone: string): string {
  return `---\nmilestone: ${milestone}\n---\n\n# ${milestone}\n`;
}

/**
 * The base: initial commit (requirements with no rows, the plan active, the
 * FR files at specs/frs/, `src/a.ts`), then the archive commit, which moves
 * the plan and every FR into archive/ and writes `rows`.
 */
function seed(
  repo: Repo,
  opts: { milestone?: string; frs?: string[]; rows?: string[]; extraFiles?: Record<string, string> } = {},
): { archive: string } {
  const m = opts.milestone ?? "M_t";
  const frs = opts.frs ?? ["X"];
  repo.write("specs/requirements.md", requirements([]));
  repo.write(`specs/plan/${m}.md`, planFile(m));
  for (const id of frs) repo.write(`specs/frs/${id}.md`, frFile(id, m));
  repo.write("src/a.ts", "export const a = 1;\n");
  repo.write("CHANGELOG.md", "# Changelog\n");
  for (const [p, c] of Object.entries(opts.extraFiles ?? {})) repo.write(p, c);
  repo.commit("chore: initial\n");
  archive(repo, m, frs, opts.rows ?? []);
  return { archive: repo.git("rev-parse", "HEAD").trim() };
}

function archive(repo: Repo, m: string, frs: string[], rows: string[]): string {
  repo.remove(`specs/plan/${m}.md`);
  repo.write(`specs/plan/archive/${m}.md`, planFile(m));
  for (const id of frs) {
    if (existsSync(join(repo.root, `specs/frs/${id}.md`))) {
      repo.remove(`specs/frs/${id}.md`);
      repo.write(`specs/frs/archive/${id}.md`, frFile(id, m));
    }
  }
  if (rows.length > 0) {
    const cur = repo.read("specs/requirements.md").replace(/\n+$/, "\n");
    repo.write("specs/requirements.md", `${cur}${rows.join("\n")}\n`);
  }
  return repo.commit(`docs(specs): archive ${m}\n`);
}

function cli(root: string, args: string[]): { status: number | null; stdout: string; stderr: string } {
  const r = spawnSync("bun", ["run", COVERAGE, root, ...args], { cwd: root, env: cleanEnv(), encoding: "utf-8" });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

function lines(s: string): string[] {
  return s.replace(/\n$/, "").split("\n");
}

/** The AC-STE-906.1/10 gap fixture: X's row names src/a.ts; a later `Refs: X` commit changes src/b.ts. */
function gapFixture(repo: Repo, rowNamesB = false): { archive: string; fix: string } {
  const row = rowNamesB ? "| AC-X.1..3 | src/a.ts, src/b.ts | — |" : "| AC-X.1..3 | src/a.ts | — |";
  const { archive: a } = seed(repo, { rows: [row] });
  repo.write("src/b.ts", "export const b = 1;\n");
  const fix = repo.commit("fix(src): b\n\nRefs: X\n");
  return { archive: a, fix };
}

// ---------------------------------------------------------------------------
// AC-STE-906.1 — archive commit = newest add; gap shape
// ---------------------------------------------------------------------------

describe("AC-STE-906.1 — the archive commit and the gap shape", () => {
  test("a later Refs: X commit changing a file X's row does not name is one gap with the full sha", async () => {
    const repo = makeRepo();
    try {
      const { fix } = gapFixture(repo);
      expect(fix).toMatch(/^[0-9a-f]{40}$/);
      const r = await gradedGapsOf(repo.root, "M_t");
      expect(r.gaps).toEqual([{ frId: "X", file: "src/b.ts", commits: [fix] }]);
    } finally {
      repo.cleanup();
    }
  }, T);

  test("the same fixture with the row also naming src/b.ts gives no gaps", async () => {
    const repo = makeRepo();
    try {
      gapFixture(repo, true);
      const r = await gradedGapsOf(repo.root, "M_t");
      expect(r.gaps).toEqual([]);
    } finally {
      repo.cleanup();
    }
  }, T);

  test("commits holds every commit for one file, oldest first", async () => {
    const repo = makeRepo();
    try {
      const { fix } = gapFixture(repo);
      repo.write("src/b.ts", "export const b = 2;\n");
      const fix2 = repo.commit("fix(src): b again\n\nRefs: X\n");
      const r = await gradedGapsOf(repo.root, "M_t");
      expect(r.gaps).toEqual([{ frId: "X", file: "src/b.ts", commits: [fix, fix2] }]);
    } finally {
      repo.cleanup();
    }
  }, T);

  test("archived, restored, fixed, archived again: the NEWEST add is the archive commit, so no gaps", async () => {
    const repo = makeRepo();
    try {
      seed(repo, { rows: ["| AC-X.1..3 | src/a.ts | — |"] });
      repo.remove("specs/plan/archive/M_t.md");
      repo.write("specs/plan/M_t.md", planFile("M_t"));
      repo.commit("docs(specs): restore M_t\n");
      repo.write("src/b.ts", "export const b = 1;\n");
      repo.commit("fix(src): b\n\nRefs: X\n");
      repo.remove("specs/plan/M_t.md");
      repo.write("specs/plan/archive/M_t.md", planFile("M_t"));
      repo.commit("docs(specs): archive M_t again\n");
      const r = await gradedGapsOf(repo.root, "M_t");
      expect(r.gaps).toEqual([]);
    } finally {
      repo.cleanup();
    }
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-906.2 — several FRs in one commit
// ---------------------------------------------------------------------------

describe("AC-STE-906.2 — a commit naming several FRs", () => {
  const rowsXY = ["| AC-X.1..2 | src/a.ts | tests/t.test.ts |", "| AC-Y.1..2 | src/a.ts | — |"];

  for (const [label, refs] of [
    ["one `Refs: X, Y` line", "Refs: X, Y\n"],
    ["two lines `Refs: X` and `Refs: Y`", "Refs: X\nRefs: Y\n"],
  ] as const) {
    test(`(a) ${label}: a file in at least one named row passes; the rest is one gap on the first FR`, async () => {
      const repo = makeRepo();
      try {
        seed(repo, { frs: ["X", "Y"], rows: rowsXY, extraFiles: { "tests/t.test.ts": "// t\n" } });
        repo.write("tests/t.test.ts", "// t changed\n");
        repo.write("src/u.ts", "export const u = 1;\n");
        const sha = repo.commit(`fix(src): u\n\n${refs}`);
        const r = await gradedGapsOf(repo.root, "M_t");
        expect(r.gaps).toEqual([{ frId: "X", file: "src/u.ts", commits: [sha] }]);
      } finally {
        repo.cleanup();
      }
    }, T);
  }

  test("(b) the gap goes to the first named FR that HAS a row; the row-less FR is unrowed", async () => {
    const repo = makeRepo();
    try {
      seed(repo, { frs: ["X", "Y"], rows: ["| AC-Y.1..2 | src/a.ts | — |"] });
      repo.write("src/v.ts", "export const v = 1;\n");
      const sha = repo.commit("fix(src): v\n\nRefs: X, Y\n");
      const r = await gradedGapsOf(repo.root, "M_t");
      expect(r.gaps).toEqual([{ frId: "Y", file: "src/v.ts", commits: [sha] }]);
      expect(r.unrowed).toEqual(["X"]);
    } finally {
      repo.cleanup();
    }
  }, T);

  test("(b) --write merges into Y's row; a re-run prints the no-row note then complete, exit 0", () => {
    const repo = makeRepo();
    try {
      seed(repo, { frs: ["X", "Y"], rows: ["| AC-Y.1..2 | src/a.ts | — |"] });
      repo.write("src/v.ts", "export const v = 1;\n");
      repo.commit("fix(src): v\n\nRefs: X, Y\n");
      const w = cli(repo.root, ["M_t", "--write"]);
      expect(w.status, w.stderr).toBe(0);
      expect(repo.read("specs/requirements.md")).toContain("| AC-Y.1..2 | src/a.ts, src/v.ts | — |");
      const again = cli(repo.root, ["M_t"]);
      expect(again.status, again.stderr).toBe(0);
      expect(again.stdout).toBe("traceability: no row for X (not graded)\ntraceability: complete\n");
    } finally {
      repo.cleanup();
    }
  }, T);

  test("a commit whose named FRs all lack a row adds no gap", async () => {
    const repo = makeRepo();
    try {
      seed(repo, { frs: ["X", "Y"], rows: [] });
      repo.write("src/v.ts", "export const v = 1;\n");
      repo.commit("fix(src): v\n\nRefs: X, Y\n");
      const r = await gradedGapsOf(repo.root, "M_t");
      expect(r.gaps).toEqual([]);
    } finally {
      repo.cleanup();
    }
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-906.3 — Refs read from the whole body
// ---------------------------------------------------------------------------

describe("AC-STE-906.3 — Refs lines are read from the full body", () => {
  test("a Refs line above a later trailer paragraph still counts", async () => {
    const repo = makeRepo();
    try {
      gapFixture(repo, true);
      repo.write("src/c.ts", "export const c = 1;\n");
      const sha = repo.commit("fix(src): c\n\nRefs: X\n\nClaude-Session: https://example.invalid/s/a\n");
      const r = await gradedGapsOf(repo.root, "M_t");
      expect(r.gaps).toEqual([{ frId: "X", file: "src/c.ts", commits: [sha] }]);
    } finally {
      repo.cleanup();
    }
  }, T);

  test("(b) space-separated `Refs: X Y` names both FRs", async () => {
    const repo = makeRepo();
    try {
      seed(repo, { frs: ["X", "Y"], rows: ["| AC-X.1 | src/a.ts | — |", "| AC-Y.1 | src/y.ts | — |"] });
      repo.write("src/y.ts", "export const y = 1;\n");
      repo.commit("fix(src): y\n\nRefs: X Y\n");
      const r = await gradedGapsOf(repo.root, "M_t");
      expect(r.gaps).toEqual([]);
    } finally {
      repo.cleanup();
    }
  }, T);

  test("(c) a body line shaped like a name-status entry is not a file entry", async () => {
    const repo = makeRepo();
    try {
      // src/z.ts exists in the graded tree, so only the body-line misread could flag it.
      seed(repo, { rows: ["| AC-X.1 | src/w.ts | — |"], extraFiles: { "src/z.ts": "export const z = 1;\n", "src/w.ts": "// w\n" } });
      repo.write("src/w.ts", "// w changed\n");
      repo.commit("fix(src): w\n\nM\tsrc/z.ts\n\nRefs: X\n");
      const r = await gradedGapsOf(repo.root, "M_t");
      expect(r.gaps).toEqual([]);
    } finally {
      repo.cleanup();
    }
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-906.4 — commits that add no gap
// ---------------------------------------------------------------------------

describe("AC-STE-906.4 — commits that add no gap", () => {
  test("milestone-id Refs, another milestone's FR, no Refs, pre-archive and a Refs-carrying merge add nothing; the control adds one", async () => {
    const repo = makeRepo();
    try {
      repo.write("specs/requirements.md", requirements([]));
      repo.write("specs/plan/M_t.md", planFile("M_t"));
      repo.write("specs/frs/X.md", frFile("X", "M_t"));
      repo.write("specs/frs/archive/Z.md", frFile("Z", "M_other"));
      repo.write("src/a.ts", "export const a = 1;\n");
      repo.commit("chore: initial\n");
      // (d) at or before the archive commit.
      repo.write("src/pre.ts", "// pre\n");
      repo.commit("fix(src): pre\n\nRefs: X\n");
      repo.remove("specs/plan/M_t.md");
      repo.write("specs/plan/archive/M_t.md", planFile("M_t"));
      repo.remove("specs/frs/X.md");
      repo.write("specs/frs/archive/X.md", frFile("X", "M_t"));
      repo.write("specs/requirements.md", requirements(["| AC-X.1..3 | src/a.ts | — |"]));
      repo.write("src/arch.ts", "// archive-time\n");
      repo.commit("docs(specs): archive M_t\n\nRefs: X\n");
      // (a) a milestone id.
      repo.write("src/ma.ts", "// a\n");
      repo.commit("chore(release): v1\n\nRefs: M_t\n");
      // (b) another milestone's FR.
      repo.write("src/mb.ts", "// b\n");
      repo.commit("fix(src): mb\n\nRefs: Z\n");
      // (c) no Refs line.
      repo.write("src/mc.ts", "// c\n");
      repo.commit("fix(src): mc\n");
      // (e) a merge carrying Refs: X that brings in a no-Refs branch commit.
      repo.git("checkout", "-q", "-b", "side");
      repo.write("src/me.ts", "// e\n");
      repo.commit("fix(src): me\n");
      repo.git("checkout", "-q", "main");
      const msgFile = join(dirname(repo.root), "merge.txt");
      writeFileSync(msgFile, "Merge side\n\nRefs: X\n");
      repo.git("merge", "-q", "--no-ff", "-F", msgFile, "side");
      // The control.
      repo.write("src/ctl.ts", "// control\n");
      const ctl = repo.commit("fix(src): control\n\nRefs: X\n");
      const r = await gradedGapsOf(repo.root, "M_t");
      expect(r.gaps).toEqual([{ frId: "X", file: "src/ctl.ts", commits: [ctl] }]);
    } finally {
      repo.cleanup();
    }
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-906.5 — files never required
// ---------------------------------------------------------------------------

describe("AC-STE-906.5 — files never required", () => {
  function build(repo: Repo, keepD: boolean): string {
    seed(repo, { rows: ["| AC-X.1..3 | src/a.ts | — |"] });
    repo.write("specs/frs/archive/X.md", `${frFile("X", "M_t")}\nEdited.\n`);
    repo.write("specs/requirements.md", `${repo.read("specs/requirements.md")}\n`);
    repo.write("CHANGELOG.md", "# Changelog\n\n- entry\n");
    repo.write("src/d.ts", "export const d = 1;\n");
    const sha = repo.commit("fix(src): d\n\nRefs: X\n");
    if (!keepD) {
      repo.remove("src/d.ts");
      repo.commit("fix(src): drop d\n\nRefs: X\n");
    }
    return sha;
  }

  test("specs/ paths, CHANGELOG.md, a deleted file and a file absent from the tree are not required", async () => {
    const repo = makeRepo();
    try {
      build(repo, false);
      const r = await gradedGapsOf(repo.root, "M_t");
      expect(r.gaps).toEqual([]);
    } finally {
      repo.cleanup();
    }
  }, T);

  test("CONTROL — the same fixture with src/d.ts kept gives exactly one gap, for src/d.ts", async () => {
    const repo = makeRepo();
    try {
      const sha = build(repo, true);
      const r = await gradedGapsOf(repo.root, "M_t");
      expect(r.gaps).toEqual([{ frId: "X", file: "src/d.ts", commits: [sha] }]);
    } finally {
      repo.cleanup();
    }
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-906.6 — an FR with no row is a note
// ---------------------------------------------------------------------------

describe("AC-STE-906.6 — an FR with no row is a note, not a gap", () => {
  test("a pure-rename archive leaves X and Y unrowed; no gaps, graded", async () => {
    const repo = makeRepo();
    try {
      seed(repo, { frs: ["X", "Y"], rows: [] });
      repo.write("src/e.ts", "// e\n");
      repo.commit("fix(src): e\n\nRefs: X\n");
      const r = await gradedGapsOf(repo.root, "M_t");
      expect(r.gaps).toEqual([]);
      expect(r.unrowed).toEqual(["X", "Y"]);
    } finally {
      repo.cleanup();
    }
  }, T);

  test("the CLI prints the no-row note then complete, and exits 0", () => {
    const repo = makeRepo();
    try {
      seed(repo, { frs: ["Y", "X"], rows: [] });
      repo.write("src/e.ts", "// e\n");
      repo.commit("fix(src): e\n\nRefs: X\n");
      const r = cli(repo.root, ["M_t"]);
      expect(r.status, r.stderr).toBe(0);
      expect(r.stdout).toBe("traceability: no row for X, Y (not graded)\ntraceability: complete\n");
    } finally {
      repo.cleanup();
    }
  }, T);

  test("a zero-AC row `| AC-X | … |` counts as X's row", async () => {
    const repo = makeRepo();
    try {
      seed(repo, { rows: ["| AC-X | src/a.ts | — |"] });
      repo.write("src/f.ts", "// f\n");
      const sha = repo.commit("fix(src): f\n\nRefs: X\n");
      const r = await gradedGapsOf(repo.root, "M_t");
      expect(r.unrowed).toEqual([]);
      expect(r.gaps).toEqual([{ frId: "X", file: "src/f.ts", commits: [sha] }]);
    } finally {
      repo.cleanup();
    }
  }, T);

  test("a row `| AC-X1.2 | … |` is not X's row", async () => {
    const repo = makeRepo();
    try {
      seed(repo, { rows: ["| AC-X1.2 | src/a.ts | — |"] });
      repo.write("src/f.ts", "// f\n");
      repo.commit("fix(src): f\n\nRefs: X\n");
      const r = await gradedGapsOf(repo.root, "M_t");
      expect(r.unrowed).toEqual(["X"]);
      expect(r.gaps).toEqual([]);
    } finally {
      repo.cleanup();
    }
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-906.7 — not graded
// ---------------------------------------------------------------------------

describe("AC-STE-906.7 — cases that are not graded", () => {
  async function expectNotGraded(root: string, reason: string): Promise<void> {
    const r = await gapsOf(root, "M_t");
    expect(r).toEqual({ graded: false, reason });
    const c = cli(root, ["M_t"]);
    expect(c.status, c.stderr).toBe(0);
    expect(c.stdout).toBe(`traceability: not graded (${reason})\n`);
  }

  test("(a) the plan exists only at specs/plan/<M>.md: no-archive-commit", async () => {
    const repo = makeRepo();
    try {
      repo.write("specs/requirements.md", requirements(["| AC-X.1 | src/a.ts | — |"]));
      repo.write("specs/plan/M_t.md", planFile("M_t"));
      repo.write("specs/frs/X.md", frFile("X", "M_t"));
      repo.write("src/a.ts", "// a\n");
      repo.commit("chore: initial\n");
      await expectNotGraded(repo.root, "no-archive-commit");
    } finally {
      repo.cleanup();
    }
  }, T);

  test("(b) no specs/requirements.md: no-requirements-file", async () => {
    const repo = makeRepo();
    try {
      seed(repo, { rows: ["| AC-X.1 | src/a.ts | — |"] });
      repo.remove("specs/requirements.md");
      repo.commit("docs: drop requirements\n");
      await expectNotGraded(repo.root, "no-requirements-file");
    } finally {
      repo.cleanup();
    }
  }, T);

  test("(c) no Traceability Matrix heading: no-matrix-heading", async () => {
    const repo = makeRepo();
    try {
      seed(repo, { rows: [] });
      repo.write("specs/requirements.md", "# Requirements\n\n## Functional Requirements\n\n| AC-X.1 | src/a.ts | — |\n");
      repo.commit("docs: drop the matrix\n");
      await expectNotGraded(repo.root, "no-matrix-heading");
    } finally {
      repo.cleanup();
    }
  }, T);

  test("(c) HEADING_RE and locateMatrixSection are exported from append_traceability_row.ts", async () => {
    const w = await writerExports();
    expect(w.HEADING_RE).toBeInstanceOf(RegExp);
    expect(w.HEADING_RE.test("## 6. Traceability Matrix")).toBe(true);
    const content = "# R\n\n## Traceability Matrix\n\n| a |\n\n## Next\n";
    const section = w.locateMatrixSection(content);
    expect(section).not.toBeNull();
    expect(content.slice(section!.sectionStart, section!.sectionEnd)).toBe("\n\n| a |\n\n");
    expect(w.locateMatrixSection("# R\n\n## Other\n")).toBeNull();
  });

  test("(d) a shallow clone: shallow-history", async () => {
    const repo = makeRepo();
    const base = mkdtempSync(join(tmpdir(), "ste906-shallow-"));
    try {
      gapFixture(repo);
      const clone = join(base, "clone");
      const r = spawnSync("git", [...GIT_FLAGS, "clone", "-q", "--depth", "1", `file://${repo.root}`, clone], { env: GIT_ENV, encoding: "utf-8" });
      expect(r.status, r.stderr).toBe(0);
      const shallow = spawnSync("git", ["rev-parse", "--is-shallow-repository"], { cwd: clone, env: GIT_ENV, encoding: "utf-8" });
      expect(shallow.stdout.trim(), "control: the clone is shallow").toBe("true");
      await expectNotGraded(clone, "shallow-history");
    } finally {
      repo.cleanup();
      spawnSync("rm", ["-rf", base]);
    }
  }, T);

  test("(e) the project root is not the git top level: not-repo-root", async () => {
    const repo = makeRepo();
    try {
      const sub = "proj";
      repo.write(`${sub}/specs/requirements.md`, requirements(["| AC-X.1 | src/a.ts | — |"]));
      repo.write(`${sub}/specs/plan/archive/M_t.md`, planFile("M_t"));
      repo.write(`${sub}/specs/frs/archive/X.md`, frFile("X", "M_t"));
      repo.write(`${sub}/src/a.ts`, "// a\n");
      repo.commit("chore: nested project\n");
      await expectNotGraded(join(repo.root, sub), "not-repo-root");
    } finally {
      repo.cleanup();
    }
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-906.8 — only the named milestone
// ---------------------------------------------------------------------------

describe("AC-STE-906.8 — only the named milestone is graded", () => {
  test("M_old's unlisted fix does not touch M_new's grade", async () => {
    const repo = makeRepo();
    try {
      seed(repo, { milestone: "M_old", frs: ["O"], rows: ["| AC-O.1 | src/a.ts | — |"] });
      repo.write("src/old.ts", "// old\n");
      const oldFix = repo.commit("fix(src): old\n\nRefs: O\n");
      repo.write("specs/plan/M_new.md", planFile("M_new"));
      repo.write("specs/frs/N.md", frFile("N", "M_new"));
      repo.commit("docs(specs): plan M_new\n");
      archive(repo, "M_new", ["N"], ["| AC-N.1 | src/n.ts | — |"]);
      repo.write("src/n.ts", "// n\n");
      repo.commit("fix(src): n\n\nRefs: N\n");
      expect((await gradedGapsOf(repo.root, "M_new")).gaps).toEqual([]);
      expect((await gradedGapsOf(repo.root, "M_old")).gaps).toEqual([{ frId: "O", file: "src/old.ts", commits: [oldFix] }]);
    } finally {
      repo.cleanup();
    }
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-906.9 — revision source
// ---------------------------------------------------------------------------

describe("AC-STE-906.9 — --rev reads rows, FR files, tree and history at the revision", () => {
  function build(repo: Repo): { c: string } {
    const { fix: c } = gapFixture(repo);
    repo.write("specs/requirements.md", repo.read("specs/requirements.md").replace("| AC-X.1..3 | src/a.ts | — |", "| AC-X.1..3 | src/a.ts, src/b.ts | — |"));
    repo.commit("docs(specs): trace b\n");
    return { c };
  }

  test("--rev C reports the gap the row had at C", () => {
    const repo = makeRepo();
    try {
      const { c } = build(repo);
      const r = cli(repo.root, ["M_t", "--rev", c]);
      expect(r.status, r.stdout).toBe(1);
      expect(lines(r.stderr)[0]).toContain(`X src/b.ts (${c.slice(0, 8)})`);
    } finally {
      repo.cleanup();
    }
  }, T);

  test("a run at D with no --rev is complete", () => {
    const repo = makeRepo();
    try {
      build(repo);
      const r = cli(repo.root, ["M_t"]);
      expect(r.status, r.stderr).toBe(0);
      expect(r.stdout).toBe("traceability: complete\n");
    } finally {
      repo.cleanup();
    }
  }, T);

  test("--rev with --write is an NFR-10 refusal, exit 1, and requirements.md stays byte-identical", () => {
    const repo = makeRepo();
    try {
      const { fix } = gapFixture(repo);
      const before = repo.read("specs/requirements.md");
      const r = cli(repo.root, ["M_t", "--rev", fix, "--write"]);
      expect(r.status).toBe(1);
      const ls = lines(r.stderr);
      expect(ls).toHaveLength(3);
      expect(ls[0]!.startsWith("/ship-milestone: ")).toBe(true);
      expect(ls[1]!.startsWith("Remedy: ")).toBe(true);
      expect(ls[2]!.startsWith("Context: ")).toBe(true);
      expect(repo.read("specs/requirements.md")).toBe(before);
    } finally {
      repo.cleanup();
    }
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-906.10 — the CLI refusal shape
// ---------------------------------------------------------------------------

describe("AC-STE-906.10 — the CLI refuses on gaps in the NFR-10 shape", () => {
  test("exit 1 and exactly three stderr lines naming every gap", () => {
    const repo = makeRepo();
    try {
      const { archive: a, fix } = gapFixture(repo);
      repo.write("tests/b.test.ts", "// b\n");
      const fix2 = repo.commit("test(src): b\n\nRefs: X\n");
      const r = cli(repo.root, ["M_t"]);
      expect(r.status, r.stdout).toBe(1);
      const ls = lines(r.stderr);
      expect(ls, r.stderr).toHaveLength(3);
      expect(ls[0]!.startsWith("/ship-milestone: ")).toBe(true);
      expect(ls[0]).toContain(`X src/b.ts (${fix.slice(0, 8)})`);
      expect(ls[0]).toContain(`X tests/b.test.ts (${fix2.slice(0, 8)})`);
      expect(ls[1]!.startsWith("Remedy: ")).toBe(true);
      expect(ls[1]).toContain("--write");
      expect(ls[1]).toContain("specs/requirements.md");
      expect(ls[1]).toMatch(/\balone\b/);
      expect(ls[1]).toContain("/ship-milestone");
      expect(ls[2]!.startsWith("Context: ")).toBe(true);
      expect(ls[2]).toContain("milestone=M_t");
      expect(ls[2]).toContain(`archive=${a.slice(0, 8)}`);
      expect(ls[2]).toContain("gaps=2");
      expect(ls[2]).toContain("skill=ship-milestone");
    } finally {
      repo.cleanup();
    }
  }, T);

  test("no gaps: stdout `traceability: complete`, exit 0", () => {
    const repo = makeRepo();
    try {
      gapFixture(repo, true);
      const r = cli(repo.root, ["M_t"]);
      expect(r.status, r.stderr).toBe(0);
      expect(r.stdout).toBe("traceability: complete\n");
    } finally {
      repo.cleanup();
    }
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-906.11 — mergeTraceabilityFiles
// ---------------------------------------------------------------------------

describe("AC-STE-906.11 — mergeTraceabilityFiles merges missing files into the first row", () => {
  function project(content: string): { root: string; cleanup: () => void } {
    const root = mkdtempSync(join(tmpdir(), "ste906-merge-"));
    mkdirSync(join(root, "specs"));
    writeFileSync(join(root, "specs/requirements.md"), content);
    return { root, cleanup: () => void spawnSync("rm", ["-rf", root]) };
  }

  const MATRIX = requirements(["| AC-W.1 | src/w.ts | — |", "| AC-X.1..3 | src/a.ts | — |", "| AC-Z.1 | src/z.ts | — |"]);

  test("splits by `.test.`, appends to Implementation, replaces the Tests dash; other lines byte-identical", async () => {
    const p = project(MATRIX);
    try {
      const w = await writerExports();
      expect(typeof w.mergeTraceabilityFiles).toBe("function");
      const r = await w.mergeTraceabilityFiles(p.root, "X", ["src/b.ts", "tests/b.test.ts", "tests/_helper.ts", "src/a.ts"]);
      expect(r).toEqual({ merged: ["src/b.ts", "tests/b.test.ts", "tests/_helper.ts"] });
      const before = MATRIX.split("\n");
      const after = readFileSync(join(p.root, "specs/requirements.md"), "utf-8").split("\n");
      expect(after).toHaveLength(before.length);
      const idx = before.indexOf("| AC-X.1..3 | src/a.ts | — |");
      expect(after[idx]).toBe("| AC-X.1..3 | src/a.ts, src/b.ts, tests/_helper.ts | tests/b.test.ts |");
      for (let i = 0; i < before.length; i++) if (i !== idx) expect(after[i], `line ${i + 1}`).toBe(before[i]);
    } finally {
      p.cleanup();
    }
  });

  test("a file named in any row of X is not re-added, and only the first X row is edited", async () => {
    const content = requirements(["| AC-X.1..2 | src/a.ts | — |", "| AC-X.3 | src/q.ts | tests/q.test.ts |"]);
    const p = project(content);
    try {
      const w = await writerExports();
      const r = await w.mergeTraceabilityFiles(p.root, "X", ["src/q.ts", "tests/q.test.ts", "src/r.ts"]);
      expect(r).toEqual({ merged: ["src/r.ts"] });
      const after = readFileSync(join(p.root, "specs/requirements.md"), "utf-8");
      expect(after).toBe(content.replace("| AC-X.1..2 | src/a.ts | — |", "| AC-X.1..2 | src/a.ts, src/r.ts | — |"));
    } finally {
      p.cleanup();
    }
  });

  test("an FR with no row: { merged: [], reason: 'no-row' }, file byte-identical", async () => {
    const p = project(MATRIX);
    try {
      const w = await writerExports();
      const r = await w.mergeTraceabilityFiles(p.root, "Q", ["src/b.ts"]);
      expect(r).toEqual({ merged: [], reason: "no-row" });
      expect(readFileSync(join(p.root, "specs/requirements.md"), "utf-8")).toBe(MATRIX);
    } finally {
      p.cleanup();
    }
  });
});

// ---------------------------------------------------------------------------
// AC-STE-906.12 — --write
// ---------------------------------------------------------------------------

describe("AC-STE-906.12 — --write closes the gaps with a spec-only change", () => {
  test("--write exits 0, only specs/requirements.md is modified, a second --write is a no-op", async () => {
    const repo = makeRepo();
    try {
      gapFixture(repo);
      const w = cli(repo.root, ["M_t", "--write"]);
      expect(w.status, w.stderr).toBe(0);
      expect(w.stdout).toContain("traceability: complete");
      const porcelain = repo.git("status", "--porcelain");
      expect(porcelain).toBe(" M specs/requirements.md\n");
      const { isSpecPath } = (await import(ARCHIVE_ONLY)) as { isSpecPath: (p: string) => boolean };
      for (const l of lines(porcelain)) expect(isSpecPath(l.slice(3)), l).toBe(true);
      const once = repo.read("specs/requirements.md");
      const w2 = cli(repo.root, ["M_t", "--write"]);
      expect(w2.status, w2.stderr).toBe(0);
      expect(repo.read("specs/requirements.md")).toBe(once);
      const plain = cli(repo.root, ["M_t"]);
      expect(plain.status, plain.stderr).toBe(0);
    } finally {
      repo.cleanup();
    }
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-906.13 — the ship SKILL paragraph
// ---------------------------------------------------------------------------

describe("AC-STE-906.13 — ship-milestone pre-flight refusal #5", () => {
  const skill = (): string[] => readFileSync(SHIP_SKILL, "utf-8").split("\n");

  test("the paragraph occurs exactly once, byte for byte", () => {
    const ls = skill();
    expect(ls.filter((l) => l === REFUSAL_5_PARAGRAPH)).toHaveLength(1);
    expect(ls.filter((l) => l.startsWith("5. **Traceability rows miss fix-round files**"))).toHaveLength(1);
  });

  test("it sits after the whole #4 block, then a blank line, directly before ## Flow", () => {
    const ls = skill();
    const i = ls.indexOf(REFUSAL_5_PARAGRAPH);
    const four = ls.findIndex((l) => l.startsWith("4. **Sibling not provably idle**"));
    const preflight = ls.indexOf("## Pre-flight refusals");
    expect(i).toBeGreaterThan(four);
    expect(four).toBeGreaterThan(preflight);
    expect(ls[i + 1]).toBe("");
    expect(ls[i + 2]).toBe("## Flow");
    expect(ls[i - 1]).toBe("");
    // Nothing but the #4 block sits between #4 and #5: no other top-level item or heading.
    for (let k = four + 1; k < i; k++) expect(ls[k], `line ${k + 1}`).not.toMatch(/^(\d+\. |#)/);
  });

  test("it opens with `5. **`, carries no STE- token, and the file stays at most 358 lines", () => {
    expect(REFUSAL_5_PARAGRAPH.startsWith("5. **")).toBe(true);
    expect(REFUSAL_5_PARAGRAPH).not.toMatch(/STE-/);
    const ls = skill();
    expect(ls).toContain(REFUSAL_5_PARAGRAPH);
    expect(ls.length).toBeLessThanOrEqual(358);
  });
});

// ---------------------------------------------------------------------------
// AC-STE-906.15 — the reference doc section
// ---------------------------------------------------------------------------

describe("AC-STE-906.15 — docs/ship-milestone-reference.md § Refusal #5 traceability coverage", () => {
  function section(): string {
    const text = readFileSync(SHIP_REFERENCE, "utf-8");
    const ls = text.split("\n");
    const start = ls.indexOf("## Refusal #5 traceability coverage");
    expect(start, "the section heading is present").toBeGreaterThanOrEqual(0);
    let end = start + 1;
    while (end < ls.length && !/^## /.test(ls[end]!)) end++;
    return ls.slice(start + 1, end).join("\n");
  }

  test("(a) names the exclusion set", () => {
    const s = section();
    expect(s).toContain("specs/");
    expect(s).toContain("CHANGELOG.md");
    expect(s).toMatch(/deleted/i);
    expect(s).toMatch(/absent from the graded tree/i);
  });

  test("(b) names the at-least-one-row rule for a commit naming several FRs", () => {
    expect(section()).toMatch(/at least one/i);
  });

  test("(c) says only the milestone being shipped is graded", () => {
    expect(section()).toMatch(/\bonly\b[^.]*\bmilestone\b/i);
  });

  test("(d) names every not-graded reason and the no-row note line", () => {
    const s = section();
    for (const reason of ["no-archive-commit", "no-requirements-file", "no-matrix-heading", "shallow-history", "not-repo-root"])
      expect(s, reason).toContain(reason);
    expect(s).toContain("traceability: not graded (");
    expect(s).toContain("traceability: no row for");
  });

  test("(e) names the limits: fix commits after the release commit and squash-merged histories", () => {
    const s = section();
    expect(s).toMatch(/after the release commit/i);
    expect(s).toMatch(/squash/i);
  });

  test("(f) says the --write remedy commit stages specs/requirements.md alone", () => {
    const s = section();
    expect(s).toContain("--write");
    expect(s).toMatch(/specs\/requirements\.md`? alone/);
  });

  test("(g) names refusal #5's verdict line and that the Refusal summary does not include it", () => {
    const s = section();
    expect(s).toContain("/ship-milestone: ");
    expect(s).toContain("(<sha8>)");
    expect(s).toContain("Refusal summary");
    expect(s).toMatch(/Refusal summary[^.]*\bnot\b|\bnot\b[^.]*Refusal summary/);
  });
});

// ---------------------------------------------------------------------------
// AC-STE-906.18 — `--rev=<sha>` and unknown flags
// ---------------------------------------------------------------------------

describe("AC-STE-906.18 — the CLI reads `--rev=<sha>` and refuses unknown flags", () => {
  const USAGE = "usage: traceability_coverage.ts <root> <milestone> [--rev <sha>] [--write]";

  test("`--rev=<sha>` grades the revision: the gap the row had at C, exit 1", () => {
    const repo = makeRepo();
    try {
      const { fix: c } = gapFixture(repo);
      repo.write("specs/requirements.md", repo.read("specs/requirements.md").replace("| AC-X.1..3 | src/a.ts | — |", "| AC-X.1..3 | src/a.ts, src/b.ts | — |"));
      repo.commit("docs(specs): trace b\n");
      const r = cli(repo.root, ["M_t", `--rev=${c}`]);
      expect(r.status, r.stdout).toBe(1);
      expect(lines(r.stderr)[0]).toContain(`X src/b.ts (${c.slice(0, 8)})`);
    } finally {
      repo.cleanup();
    }
  }, T);

  test("`--rev=<sha> --write` is the NFR-10 refusal, exit 1, and requirements.md stays byte-identical", () => {
    const repo = makeRepo();
    try {
      const { fix } = gapFixture(repo);
      const before = repo.read("specs/requirements.md");
      const r = cli(repo.root, ["M_t", `--rev=${fix}`, "--write"]);
      expect(r.status, r.stdout + r.stderr).toBe(1);
      const ls = lines(r.stderr);
      expect(ls, r.stderr).toHaveLength(3);
      expect(ls[0]!.startsWith("/ship-milestone: ")).toBe(true);
      expect(ls[0]).toContain("--write");
      expect(ls[1]!.startsWith("Remedy: ")).toBe(true);
      expect(ls[2]!.startsWith("Context: ")).toBe(true);
      expect(ls[2]).toContain(`rev=${fix}`);
      expect(repo.read("specs/requirements.md")).toBe(before);
    } finally {
      repo.cleanup();
    }
  }, T);

  for (const flag of ["--wirte", "--dry-run", "--revision=HEAD"]) {
    test(`an unknown flag \`${flag}\` prints the usage line to stderr, exits 2, and writes nothing`, () => {
      const repo = makeRepo();
      try {
        gapFixture(repo);
        const before = repo.read("specs/requirements.md");
        const r = cli(repo.root, ["M_t", flag, "--write"]);
        expect(r.status, r.stdout + r.stderr).toBe(2);
        expect(r.stderr).toBe(`${USAGE}\n`);
        expect(r.stdout).toBe("");
        expect(repo.read("specs/requirements.md")).toBe(before);
      } finally {
        repo.cleanup();
      }
    }, T);
  }
});

// ---------------------------------------------------------------------------
// AC-STE-906.19 — --write appends to the raw file cell
// ---------------------------------------------------------------------------

describe("AC-STE-906.19 — --write appends to the row's raw file cell", () => {
  test("a backticked Implementation cell keeps its backticks and spacing and gains `, <new file>`", () => {
    const repo = makeRepo();
    try {
      seed(repo, { rows: ["| AC-X.1..3 | `src/a.ts`,  `src/c.ts` | — |"], extraFiles: { "src/c.ts": "export const c = 1;\n" } });
      repo.write("src/b.ts", "export const b = 1;\n");
      repo.commit("fix(src): b\n\nRefs: X\n");
      const w = cli(repo.root, ["M_t", "--write"]);
      expect(w.status, w.stderr).toBe(0);
      const after = repo.read("specs/requirements.md").split("\n");
      expect(after).toContain("| AC-X.1..3 | `src/a.ts`,  `src/c.ts`, src/b.ts | — |");
    } finally {
      repo.cleanup();
    }
  }, T);

  test("a Tests cell holding only `—` is replaced; the backticked Implementation cell is byte-identical", () => {
    const repo = makeRepo();
    try {
      seed(repo, { rows: ["| AC-X.1..3 | `src/a.ts` | — |"] });
      repo.write("tests/b.test.ts", "// b\n");
      repo.commit("test(src): b\n\nRefs: X\n");
      const w = cli(repo.root, ["M_t", "--write"]);
      expect(w.status, w.stderr).toBe(0);
      const after = repo.read("specs/requirements.md").split("\n");
      expect(after).toContain("| AC-X.1..3 | `src/a.ts` | tests/b.test.ts |");
    } finally {
      repo.cleanup();
    }
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-906.20 — the Refs footer is matched on the untrimmed line
// ---------------------------------------------------------------------------

describe("AC-STE-906.20 — an indented or lowercase Refs line names no FR", () => {
  test("a commit whose only footer is `  Refs: X` adds no gap", async () => {
    const repo = makeRepo();
    try {
      seed(repo, { rows: ["| AC-X.1..3 | src/a.ts | — |"] });
      repo.write("src/b.ts", "export const b = 1;\n");
      repo.commit("fix(src): b\n\n  Refs: X\n");
      const r = await gradedGapsOf(repo.root, "M_t");
      expect(r.gaps).toEqual([]);
    } finally {
      repo.cleanup();
    }
  }, T);

  test("a commit whose only footer is `refs: X` adds no gap", async () => {
    const repo = makeRepo();
    try {
      seed(repo, { rows: ["| AC-X.1..3 | src/a.ts | — |"] });
      repo.write("src/b.ts", "export const b = 1;\n");
      repo.commit("fix(src): b\n\nrefs: X\n");
      const r = await gradedGapsOf(repo.root, "M_t");
      expect(r.gaps).toEqual([]);
    } finally {
      repo.cleanup();
    }
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-906.21 — an unresolvable --rev; every not-graded reason documented
// ---------------------------------------------------------------------------

describe("AC-STE-906.21 — an unresolvable --rev is a usage error; every not-graded reason is documented", () => {
  test("`--rev <unknown>` prints a stderr line naming the revision and exits 2, before grading", () => {
    const repo = makeRepo();
    try {
      gapFixture(repo);
      const bogus = "nosuchrev906";
      const r = cli(repo.root, ["M_t", "--rev", bogus]);
      expect(r.status, r.stdout + r.stderr).toBe(2);
      expect(r.stderr).toContain(bogus);
      expect(r.stdout).toBe("");
    } finally {
      repo.cleanup();
    }
  }, T);

  test("the Refusal #5 section names all six not-graded reasons, a failed `git log` included", () => {
    const ls = readFileSync(SHIP_REFERENCE, "utf-8").split("\n");
    const start = ls.indexOf("## Refusal #5 traceability coverage");
    expect(start, "the section heading is present").toBeGreaterThanOrEqual(0);
    let end = start + 1;
    while (end < ls.length && !/^## /.test(ls[end]!)) end++;
    const s = ls.slice(start + 1, end).join("\n");
    const missing = ["shallow-history", "not-repo-root", "no-archive-commit", "no-requirements-file", "no-matrix-heading", "git log"].filter(
      (reason) => !s.includes(reason),
    );
    expect(missing).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// AC-STE-906.22 — Stage B review rows
// ---------------------------------------------------------------------------

describe("AC-STE-906.22 — Stage B review rows", () => {
  async function gapsAt(root: string, milestone: string, rev?: string): Promise<Graded | NotGraded> {
    const mod = (await import(COVERAGE)) as { traceabilityGaps?: (r: string, m: string, rev?: string) => unknown };
    expect(typeof mod.traceabilityGaps, "traceability_coverage.ts exports traceabilityGaps").toBe("function");
    return (await mod.traceabilityGaps!(root, milestone, rev)) as Graded | NotGraded;
  }

  test("a failed `git ls-tree` of the graded tree is not graded (`git ls-tree failed`), never complete", async () => {
    const repo = makeRepo();
    try {
      // lib/ is committed once and never changed, so only a recursive listing
      // of the whole tree reads its tree object; history and diffs never do.
      seed(repo, { rows: ["| AC-X.1..3 | src/a.ts | — |"], extraFiles: { "lib/keep.ts": "// keep\n" } });
      repo.write("src/b.ts", "export const b = 1;\n");
      repo.commit("fix(src): b\n\nRefs: X\n");
      const libTree = repo.git("rev-parse", "HEAD:lib").trim();
      const obj = join(repo.root, ".git/objects", libTree.slice(0, 2), libTree.slice(2));
      expect(existsSync(obj), "control: lib/'s tree is a loose object").toBe(true);
      rmSync(obj, { force: true });
      const ls = spawnSync("git", ["ls-tree", "-r", "--name-only", "HEAD"], { cwd: repo.root, env: GIT_ENV, encoding: "utf-8" });
      expect(ls.status, "control: git ls-tree -r HEAD fails").not.toBe(0);
      expect(await gapsAt(repo.root, "M_t")).toEqual({ graded: false, reason: "git ls-tree failed" });
    } finally {
      repo.cleanup();
    }
  }, T);

  test("a milestone with no archived FRs is not graded (`no-milestone-frs`)", async () => {
    const repo = makeRepo();
    try {
      seed(repo, { frs: [], rows: ["| AC-X.1..3 | src/a.ts | — |"] });
      repo.write("src/b.ts", "export const b = 1;\n");
      repo.commit("fix(src): b\n\nRefs: X\n");
      expect(await gapsAt(repo.root, "M_t")).toEqual({ graded: false, reason: "no-milestone-frs" });
    } finally {
      repo.cleanup();
    }
  }, T);

  test("a milestone whose FRs are not yet archived at the graded revision is not graded (`no-milestone-frs`)", async () => {
    const repo = makeRepo();
    try {
      // The plan is archived at A while X stays at specs/frs/X.md; X is archived later.
      seed(repo, { frs: [], rows: ["| AC-X.1..3 | src/a.ts | — |"], extraFiles: { "specs/frs/X.md": frFile("X", "M_t") } });
      repo.write("src/b.ts", "export const b = 1;\n");
      const atA = repo.commit("fix(src): b\n\nRefs: X\n");
      repo.remove("specs/frs/X.md");
      repo.write("specs/frs/archive/X.md", frFile("X", "M_t"));
      repo.commit("docs(specs): archive X\n");
      expect(await gapsAt(repo.root, "M_t", atA)).toEqual({ graded: false, reason: "no-milestone-frs" });
    } finally {
      repo.cleanup();
    }
  }, T);

  test("`--rev=<unresolvable> --write` exits 2 naming the revision, and requirements.md stays byte-identical", () => {
    const repo = makeRepo();
    try {
      gapFixture(repo);
      const before = repo.read("specs/requirements.md");
      const bogus = "nosuchrev906b";
      const r = cli(repo.root, ["M_t", `--rev=${bogus}`, "--write"]);
      expect(r.status, r.stdout + r.stderr).toBe(2);
      expect(r.stderr).toContain(bogus);
      expect(r.stdout).toBe("");
      expect(repo.read("specs/requirements.md")).toBe(before);
    } finally {
      repo.cleanup();
    }
  }, T);

  for (const [label, row, expected] of [
    ["an unpadded first cell `|AC-X.1..3|`", "|AC-X.1..3| src/a.ts | — |", "|AC-X.1..3| src/a.ts, src/b.ts | — |"],
    ["a padded first cell `| AC-X.1..3   |`", "| AC-X.1..3   | src/a.ts | — |", "| AC-X.1..3   | src/a.ts, src/b.ts | — |"],
    ["an Implementation cell's trailing padding", "| AC-X.1..3 | src/a.ts   | — |", "| AC-X.1..3 | src/a.ts, src/b.ts   | — |"],
  ] as const) {
    test(`--write keeps ${label} byte for byte`, () => {
      const repo = makeRepo();
      try {
        seed(repo, { rows: [row] });
        repo.write("src/b.ts", "export const b = 1;\n");
        repo.commit("fix(src): b\n\nRefs: X\n");
        const w = cli(repo.root, ["M_t", "--write"]);
        expect(w.status, w.stdout + w.stderr).toBe(0);
        expect(repo.read("specs/requirements.md").split("\n")).toContain(expected);
      } finally {
        repo.cleanup();
      }
    }, T);
  }

  test("--write keeps a Tests cell's trailing padding, appending before it", () => {
    const repo = makeRepo();
    try {
      seed(repo, { rows: ["| AC-X.1..3 | src/a.ts | tests/a.test.ts    |"], extraFiles: { "tests/a.test.ts": "// a\n" } });
      repo.write("tests/b.test.ts", "// b\n");
      repo.commit("test(src): b\n\nRefs: X\n");
      const w = cli(repo.root, ["M_t", "--write"]);
      expect(w.status, w.stdout + w.stderr).toBe(0);
      expect(repo.read("specs/requirements.md").split("\n")).toContain("| AC-X.1..3 | src/a.ts | tests/a.test.ts, tests/b.test.ts    |");
    } finally {
      repo.cleanup();
    }
  }, T);

  test("the Refusal #5 section names `git ls-tree failed` and `no-milestone-frs`", () => {
    const ls = readFileSync(SHIP_REFERENCE, "utf-8").split("\n");
    const start = ls.indexOf("## Refusal #5 traceability coverage");
    expect(start, "the section heading is present").toBeGreaterThanOrEqual(0);
    let end = start + 1;
    while (end < ls.length && !/^## /.test(ls[end]!)) end++;
    const s = ls.slice(start + 1, end).join("\n");
    expect(["git ls-tree failed", "no-milestone-frs"].filter((reason) => !s.includes(reason))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// AC-STE-906.23 — exactly two positionals; only known dash arguments
// ---------------------------------------------------------------------------

describe("AC-STE-906.23 — a third positional or a single-dash argument is a usage error", () => {
  const USAGE = "usage: traceability_coverage.ts <root> <milestone> [--rev <sha>] [--write]";

  test("a third positional (`<root> <M> <sha>`, a forgotten --rev) prints the usage line, exits 2, and grades nothing", () => {
    const repo = makeRepo();
    try {
      const { fix } = gapFixture(repo);
      const before = repo.read("specs/requirements.md");
      const r = cli(repo.root, ["M_t", fix, "--write"]);
      expect(r.status, r.stdout + r.stderr).toBe(2);
      expect(lines(r.stderr)).toContain(USAGE);
      expect(r.stdout).toBe("");
      expect(repo.read("specs/requirements.md")).toBe(before);
    } finally {
      repo.cleanup();
    }
  }, T);

  test("a single-dash argument `-x` prints the usage line, exits 2, and grades nothing", () => {
    const repo = makeRepo();
    try {
      gapFixture(repo);
      const before = repo.read("specs/requirements.md");
      const r = cli(repo.root, ["M_t", "-x", "--write"]);
      expect(r.status, r.stdout + r.stderr).toBe(2);
      expect(lines(r.stderr)).toContain(USAGE);
      expect(r.stdout).toBe("");
      expect(repo.read("specs/requirements.md")).toBe(before);
    } finally {
      repo.cleanup();
    }
  }, T);

  // Two arguments in all, so the positional count cannot be what refuses:
  // only the dash rule stops `-x` being graded as a milestone.
  test("`<root> -x` is refused by the dash rule, not graded as milestone `-x`", () => {
    const repo = makeRepo();
    try {
      gapFixture(repo);
      const r = cli(repo.root, ["-x"]);
      expect(r.status, r.stdout + r.stderr).toBe(2);
      expect(lines(r.stderr)).toContain(USAGE);
      expect(r.stdout).toBe("");
    } finally {
      repo.cleanup();
    }
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-906.24 / .25 — the writer keeps a row's outer bytes and its cell count
// ---------------------------------------------------------------------------

function mergeProject(content: string): { root: string; cleanup: () => void } {
  const root = mkdtempSync(join(tmpdir(), "ste906-merge2-"));
  mkdirSync(join(root, "specs"));
  writeFileSync(join(root, "specs/requirements.md"), content);
  return { root, cleanup: () => void spawnSync("rm", ["-rf", root]) };
}

describe("AC-STE-906.24 — the writer keeps leading indentation and trailing whitespace byte for byte", () => {
  test("`  | AC-X.1 | src/a.ts | — |  ` gains src/b.ts as `  | AC-X.1 | src/a.ts, src/b.ts | — |  `", async () => {
    const content = requirements(["  | AC-X.1 | src/a.ts | — |  "]);
    const p = mergeProject(content);
    try {
      const w = await writerExports();
      expect(typeof w.mergeTraceabilityFiles).toBe("function");
      await w.mergeTraceabilityFiles(p.root, "X", ["src/b.ts"]);
      const after = readFileSync(join(p.root, "specs/requirements.md"), "utf-8");
      expect(after).toBe(content.replace("  | AC-X.1 | src/a.ts | — |  ", "  | AC-X.1 | src/a.ts, src/b.ts | — |  "));
    } finally {
      p.cleanup();
    }
  });
});

describe("AC-STE-906.25 — the writer adds no Tests cell to a row that had none", () => {
  test("`| AC-X.1 | src/a.ts |` gains src/b.ts as `| AC-X.1 | src/a.ts, src/b.ts |`", async () => {
    const content = requirements(["| AC-X.1 | src/a.ts |"]);
    const p = mergeProject(content);
    try {
      const w = await writerExports();
      expect(typeof w.mergeTraceabilityFiles).toBe("function");
      await w.mergeTraceabilityFiles(p.root, "X", ["src/b.ts"]);
      const after = readFileSync(join(p.root, "specs/requirements.md"), "utf-8");
      expect(after).toBe(content.replace("| AC-X.1 | src/a.ts |", "| AC-X.1 | src/a.ts, src/b.ts |"));
    } finally {
      p.cleanup();
    }
  });
});

// ---------------------------------------------------------------------------
// AC-STE-906.26 — the root is checked before anything else
// ---------------------------------------------------------------------------

describe("AC-STE-906.26 — a missing or non-directory root is a usage error naming the root", () => {
  function cliFrom(cwd: string, root: string, args: string[]): { status: number | null; stdout: string; stderr: string } {
    const r = spawnSync("bun", ["run", COVERAGE, root, ...args], { cwd, env: cleanEnv(), encoding: "utf-8" });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
  }

  function expectRootRefusal(r: { status: number | null; stdout: string; stderr: string }, root: string): void {
    expect(r.status, r.stdout + r.stderr).toBe(2);
    expect(r.stderr).toContain(root);
    expect(r.stderr).not.toContain("does not name a commit");
    expect(r.stderr).not.toMatch(/resolv/i);
  }

  const cases: { name: string; args: string[]; asFile: boolean }[] = [
    { name: "a nonexistent root, with --rev", args: ["M_t", "--rev", "HEAD"], asFile: false },
    { name: "a nonexistent root, without --rev", args: ["M_t"], asFile: false },
    { name: "a root that is a regular file, with --rev", args: ["M_t", "--rev", "HEAD"], asFile: true },
    { name: "a root that is a regular file, without --rev", args: ["M_t"], asFile: true },
  ];

  for (const c of cases) {
    test(`${c.name}: exit 2, stderr names the root, no unresolvable-revision report`, () => {
      const base = mkdtempSync(join(tmpdir(), "ste906-root-"));
      try {
        const root = join(base, c.asFile ? "not-a-dir.txt" : "no-such-root");
        if (c.asFile) writeFileSync(root, "plain file\n");
        expectRootRefusal(cliFrom(base, root, c.args), root);
      } finally {
        spawnSync("rm", ["-rf", base]);
      }
    }, T);
  }
});
