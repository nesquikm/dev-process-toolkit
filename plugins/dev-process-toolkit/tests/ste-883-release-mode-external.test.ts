// STE-883 (M_6802bc) — `release.mode: external`: /ship-milestone releases a
// project whose outside releaser owns the version files.
//
//   AC-STE-883.1  the settings loader accepts `release.mode: files | external`
//                 (absent ⇒ `files`), refuses any other value naming the key,
//                 and refuses `external` beside a non-empty `release.files` or
//                 beside `docs.changelog_unversioned: true`.
//   AC-STE-883.2  under `external` the version is still inferred (breaking ⇒
//                 major) and the plan's `shipped_in: vX.Y.Z` stamp is the only
//                 file the run rewrites; the skill says so.
//   AC-STE-883.3  `release_config.ts <root> <version> …` exits 0, writes
//                 nothing and prints one line naming the mode, with and
//                 without `--dry-run`.
//   AC-STE-883.4  `releaseCommitMessage(...)` builds the release commit
//                 message; a breaking FR adds a `BREAKING CHANGE:` footer.
//   AC-STE-883.5  key absent + no release files: the refusal still fires, and
//                 its remedy names `release.mode: external` when a releaser
//                 config sits at the root (one fixture per file).
//   AC-STE-883.6  the release-surface agreement door exits 0 (vacuous).
//   AC-STE-883.7  key absent ⇒ this repository's dry-run output is byte-identical
//                 to the writer at the merge-base with main (0f915919).
//   AC-STE-883.8  the reference section (the skill text stays frozen).
//   AC-STE-883.9  is the gate-level full-suite run, not a test here.
//
// The new exports are read off a namespace import so a missing symbol reds
// its own rows, not the module load of the whole file.
//
// Every project, milestone, codename and FR title below is invented.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";

import * as releaseConfig from "../adapters/_shared/src/release_config";
import { loadProjectSettings } from "../adapters/_shared/src/project_settings";
import { inferBump } from "../adapters/_shared/src/version_bump";
import { stampShippedIn } from "../adapters/_shared/src/plan_ship_stamp";

const PLUGIN = resolve(import.meta.dir, "..");
const REPO_ROOT = resolve(PLUGIN, "..", "..");
const SRC = join(PLUGIN, "adapters", "_shared", "src");
const RELEASE_DOOR = join(SRC, "release_config.ts");
const AGREEMENT_DOOR = join(SRC, "release_surface_agreement.ts");
const REFERENCE = join(PLUGIN, "docs", "ship-milestone-reference.md");
/** The merge-base of this branch with main: the writer before STE-883. */
const MERGE_BASE = "0f915919";

type Rc = Record<string, unknown>;
const rc = releaseConfig as unknown as Rc;

// ---------------------------------------------------------------------------
// Fixture helpers
// ---------------------------------------------------------------------------

const ROOTS: string[] = [];
afterAll(() => {
  for (const r of ROOTS.splice(0)) rmSync(r, { recursive: true, force: true });
});

function tree(files: Record<string, string>): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ste883-")));
  ROOTS.push(root);
  for (const [rel, body] of Object.entries(files)) {
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, body);
  }
  return root;
}

/** Block-style top level, JSON flow values (valid YAML), every top-level key at column 0. */
function toSettingsYaml(obj: Record<string, unknown>): string {
  return `${Object.entries(obj)
    .map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
    .join("\n")}\n`;
}

function settings(extra: Record<string, unknown>): string {
  return toSettingsYaml({ schema_version: 1, min_dpt_version: "3.0.0", ...extra });
}

/** Every file under `root`, by relative path, with its bytes. */
function snapshot(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const visit = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const abs = join(dir, name);
      if (statSync(abs).isDirectory()) visit(abs);
      else out[relative(root, abs)] = readFileSync(abs, "utf-8");
    }
  };
  visit(root);
  return out;
}

interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

function spawnBun(args: string[]): Run {
  const r = Bun.spawnSync([process.execPath, "run", ...args], {
    cwd: PLUGIN,
    env: { ...process.env, NO_COLOR: "1" },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: 60_000,
  });
  return { code: r.exitCode ?? -1, stdout: r.stdout.toString(), stderr: r.stderr.toString() };
}

function thrown(fn: () => unknown): Error {
  try {
    fn();
  } catch (e) {
    return e as Error;
  }
  throw new Error("expected a throw, got a return");
}

const PROSE_MD = "# Lamplighter\n\nA synthetic project. No moved heading lives here.\n";
const PACKAGE_JSON = `${JSON.stringify({ name: "lamplighter", version: "1.2.0" }, null, 2)}\n`;
const CHANGELOG = [
  "# Changelog",
  "",
  '## [1.2.0] — 2026-10-01 — "Wick"',
  "",
  "### Added",
  "",
  "- A wick (SYN-1)",
  "",
].join("\n");
const README = '# Lamplighter\n\nLatest: **v1.2.0 — "Wick"** (M_aa11bb, the first wick).\n';
const PLAN = [
  "---",
  "milestone: M_ab12cd",
  "status: active",
  "codename: Lantern",
  "---",
  "",
  "# M_ab12cd — Lantern",
  "",
  "Body text.",
  "",
].join("\n");

/** A milestone already shipped in 1.2.0, so the agreement check has a stamp to grade against. */
const SHIPPED_PLAN = "---\nmilestone: M_aa11bb\nstatus: archived\nshipped_in: v1.2.0\n---\n\n# M_aa11bb — Wick\n";

const RELEASE_ARGS = [
  "1.3.0",
  "--codename",
  "Lantern",
  "--date",
  "2026-11-29",
  "--body",
  "### Added\n\n- A lantern (SYN-2)\n",
  "--test-count",
  "12,0,0",
];

function externalTree(extra: Record<string, unknown> = {}): string {
  return tree({
    "CLAUDE.md": PROSE_MD,
    "specs/settings.yaml": settings({ release: { mode: "external" }, ...extra }),
    "package.json": PACKAGE_JSON,
    "CHANGELOG.md": CHANGELOG,
    "README.md": README,
    "specs/plan/M_ab12cd.md": PLAN,
    "specs/plan/archive/M_aa11bb.md": SHIPPED_PLAN,
  });
}

// ---------------------------------------------------------------------------
// AC-STE-883.1 — the settings loader
// ---------------------------------------------------------------------------

describe("AC-STE-883.1 — release.mode in the settings loader", () => {
  const readReleaseMode = (root: string): unknown => {
    const fn = rc.readReleaseMode;
    expect(typeof fn, "release_config.ts exports readReleaseMode").toBe("function");
    return (fn as (r: string) => unknown)(root);
  };

  test("`release.mode: files` is accepted by the loader", () => {
    const root = tree({
      "CLAUDE.md": PROSE_MD,
      "specs/settings.yaml": settings({ release: { mode: "files", files: [{ path: "package.json", kind: "json", field: "version" }] } }),
    });
    expect(() => loadProjectSettings(root)).not.toThrow();
    expect(readReleaseMode(root)).toBe("files");
  });

  test("`release.mode: external` is accepted by the loader", () => {
    const root = tree({ "CLAUDE.md": PROSE_MD, "specs/settings.yaml": settings({ release: { mode: "external" } }) });
    expect(() => loadProjectSettings(root)).not.toThrow();
    expect(readReleaseMode(root)).toBe("external");
  });

  test("an absent `release.mode` reads as `files`", () => {
    const root = tree({
      "CLAUDE.md": PROSE_MD,
      "specs/settings.yaml": settings({ release: { files: [{ path: "package.json", kind: "json", field: "version" }] } }),
    });
    expect(readReleaseMode(root)).toBe("files");
  });

  test("an absent `release` section reads as `files`", () => {
    const root = tree({ "CLAUDE.md": PROSE_MD, "specs/settings.yaml": settings({}) });
    expect(readReleaseMode(root)).toBe("files");
  });

  test("any other value refuses, naming `release.mode`", () => {
    const root = tree({ "CLAUDE.md": PROSE_MD, "specs/settings.yaml": settings({ release: { mode: "automatic" } }) });
    const err = thrown(() => loadProjectSettings(root));
    expect(err.message).toContain("release.mode");
  });

  test("any other value refuses through readReleaseMode too, naming `release.mode`", () => {
    const root = tree({ "CLAUDE.md": PROSE_MD, "specs/settings.yaml": settings({ release: { mode: "automatic" } }) });
    const fn = rc.readReleaseMode;
    expect(typeof fn, "release_config.ts exports readReleaseMode").toBe("function");
    const err = thrown(() => (fn as (r: string) => unknown)(root));
    expect(err.message).toContain("release.mode");
  });

  test("`external` beside a non-empty `release.files` refuses", () => {
    const root = tree({
      "CLAUDE.md": PROSE_MD,
      "specs/settings.yaml": settings({
        release: { mode: "external", files: [{ path: "package.json", kind: "json", field: "version" }] },
      }),
    });
    const err = thrown(() => loadProjectSettings(root));
    expect(err.message).toContain("release.mode");
    expect(err.message).toContain("release.files");
  });

  test("`external` beside an empty `release.files` is accepted", () => {
    const root = tree({ "CLAUDE.md": PROSE_MD, "specs/settings.yaml": settings({ release: { mode: "external", files: [] } }) });
    expect(() => loadProjectSettings(root)).not.toThrow();
  });

  test("`external` beside `docs.changelog_unversioned: true` refuses", () => {
    const root = tree({
      "CLAUDE.md": PROSE_MD,
      "specs/settings.yaml": settings({
        docs: { user_facing_mode: false, packages_mode: false, changelog_ci_owned: false, changelog_unversioned: true },
        release: { mode: "external" },
      }),
    });
    const err = thrown(() => loadProjectSettings(root));
    expect(err.message).toContain("release.mode");
    expect(err.message).toContain("changelog_unversioned");
  });
});

// ---------------------------------------------------------------------------
// AC-STE-883.2 — the external run: inference holds, the plan stamp is the one write
// ---------------------------------------------------------------------------

describe("AC-STE-883.2 — the external run rewrites only the plan stamp", () => {
  test("a breaking FR still infers a major bump", () => {
    const r = inferBump({
      currentVersion: "1.2.0",
      frs: [
        { title: "Drop the legacy wick flag", breaking: true, changelog_category: "Changed" },
        { title: "Add a lantern", changelog_category: "Added" },
      ],
    });
    expect(r.version).toBe("2.0.0");
  });

  test("preview, write and stamp under `external`: only the plan file changes, to `shipped_in: v2.0.0`", async () => {
    const root = externalTree();
    const before = snapshot(root);
    const args = ["2.0.0", ...RELEASE_ARGS.slice(1)];
    const preview = spawnBun([RELEASE_DOOR, root, ...args, "--dry-run"]);
    expect(preview.code, preview.stderr).toBe(0);
    const write = spawnBun([RELEASE_DOOR, root, ...args]);
    expect(write.code, write.stderr).toBe(0);
    await stampShippedIn(join(root, "specs/plan/M_ab12cd.md"), "2.0.0");
    const after = snapshot(root);
    const changed = Object.keys({ ...before, ...after }).filter((k) => before[k] !== after[k]);
    expect(changed).toEqual(["specs/plan/M_ab12cd.md"]);
    expect(after["specs/plan/M_ab12cd.md"]).toContain("\nshipped_in: v2.0.0\n");
  });

  test("the reference's external bullet names inference, codename, refusal #3 and the plan stamp", () => {
    const paras = readFileSync(REFERENCE, "utf-8").split("\n").filter((l) => l.startsWith("- `external` — "));
    expect(paras.length, "exactly one `external` bullet").toBe(1);
    const p = paras[0]!;
    expect(p).toContain("outside releaser");
    expect(p).toMatch(/refusal #3/);
    expect(p).toMatch(/breaking/);
    expect(p).toMatch(/codename/i);
    expect(p).toMatch(/shipped_in: v/);
  });
});

// ---------------------------------------------------------------------------
// AC-STE-883.3 — the writer door under `external`
// ---------------------------------------------------------------------------

describe("AC-STE-883.3 — release_config.ts under `external` writes nothing", () => {
  for (const mode of ["real", "dry-run"] as const) {
    test(`${mode}: exit 0, every file byte-identical, one stdout line naming the mode`, () => {
      const root = externalTree();
      const before = snapshot(root);
      const run = spawnBun([RELEASE_DOOR, root, ...RELEASE_ARGS, ...(mode === "dry-run" ? ["--dry-run"] : [])]);
      expect(run.code, run.stderr).toBe(0);
      expect(snapshot(root)).toEqual(before);
      const lines = run.stdout.split("\n").filter((l) => l.trim() !== "");
      expect(lines.length, run.stdout).toBe(1);
      expect(lines[0]).toContain("external");
      expect(run.stderr).toBe("");
    });
  }
});

// ---------------------------------------------------------------------------
// AC-STE-883.4 — releaseCommitMessage
// ---------------------------------------------------------------------------

describe("AC-STE-883.4 — releaseCommitMessage builds the release commit message", () => {
  type Build = (input: {
    version: string;
    codename: string;
    milestone: string;
    summary: string;
    frs: Array<{ title: string; breaking?: boolean }>;
  }) => string;
  const build = (frs: Array<{ title: string; breaking?: boolean }>): string => {
    const fn = rc.releaseCommitMessage;
    expect(typeof fn, "release_config.ts exports releaseCommitMessage").toBe("function");
    return (fn as Build)({ version: "1.4.0", codename: "Lantern", milestone: "M_ab12cd", summary: "Lanterns light the porch.", frs });
  };
  const footerBlock = (msg: string): string[] => {
    const paras = msg.trimEnd().split(/\n\s*\n/);
    return paras[paras.length - 1]!.split("\n");
  };

  test("subject is `chore(release): v1.4.0`", () => {
    const msg = build([{ title: "Add a lantern" }]);
    expect(msg.split("\n")[0]).toBe("chore(release): v1.4.0");
  });

  test("footers carry `Release:` and `Refs:`", () => {
    const footers = footerBlock(build([{ title: "Add a lantern" }]));
    expect(footers).toContain('Release: v1.4.0 "Lantern"');
    expect(footers).toContain("Refs: M_ab12cd");
  });

  test("without a breaking FR there is no BREAKING CHANGE footer", () => {
    const msg = build([{ title: "Add a lantern" }, { title: "Fix a flicker", breaking: false }]);
    expect(msg).not.toContain("BREAKING CHANGE");
  });

  test("a breaking FR adds `BREAKING CHANGE: <its title>` to the footer block", () => {
    const footers = footerBlock(build([{ title: "Add a lantern" }, { title: "Drop the legacy wick flag", breaking: true }]));
    expect(footers).toContain("BREAKING CHANGE: Drop the legacy wick flag");
    expect(footers).toContain('Release: v1.4.0 "Lantern"');
    expect(footers).toContain("Refs: M_ab12cd");
  });
});

// ---------------------------------------------------------------------------
// AC-STE-883.5 — the refusal's remedy names the key when a releaser is present
// ---------------------------------------------------------------------------

describe("AC-STE-883.5 — no release files: the refusal fires, its remedy names the releaser", () => {
  const base = (extra: Record<string, string> = {}): string =>
    tree({
      "CLAUDE.md": PROSE_MD,
      "specs/settings.yaml": settings({}),
      "CHANGELOG.md": CHANGELOG,
      ...extra,
    });
  const remedyOf = (stderr: string): string => stderr.split("\n").find((l) => l.startsWith("Remedy:")) ?? "";

  test("no releaser config: the refusal fires and its remedy does not name the key", () => {
    const root = base({ "package.json": PACKAGE_JSON });
    const run = spawnBun([RELEASE_DOOR, root, ...RELEASE_ARGS]);
    expect(run.code).toBe(1);
    expect(run.stderr).toContain("Refusing:");
    expect(remedyOf(run.stderr)).not.toContain("release.mode: external");
  });

  const RELEASER_FILES: Record<string, string> = {
    ".releaserc": '{ "branches": ["main"] }\n',
    ".releaserc.json": '{ "branches": ["main"] }\n',
    ".releaserc.yml": "branches:\n  - main\n",
    ".releaserc.yaml": "branches:\n  - main\n",
    ".releaserc.js": 'module.exports = { branches: ["main"] };\n',
    ".releaserc.cjs": 'module.exports = { branches: ["main"] };\n',
    ".releaserc.mjs": 'export default { branches: ["main"] };\n',
    "release.config.js": 'module.exports = { branches: ["main"] };\n',
    "release.config.cjs": 'module.exports = { branches: ["main"] };\n',
    "release.config.mjs": 'export default { branches: ["main"] };\n',
  };

  for (const [name, body] of Object.entries(RELEASER_FILES)) {
    test(`${name} at the root: the refusal fires and its remedy names \`release.mode: external\``, () => {
      const root = base({ "package.json": PACKAGE_JSON, [name]: body });
      const before = snapshot(root);
      const run = spawnBun([RELEASE_DOOR, root, ...RELEASE_ARGS]);
      expect(run.code).toBe(1);
      expect(run.stderr).toContain("Refusing:");
      expect(remedyOf(run.stderr)).toContain("release.mode: external");
      expect(snapshot(root)).toEqual(before);
    });
  }

  test("a package.json `release` key: the refusal fires and its remedy names `release.mode: external`", () => {
    const pkg = `${JSON.stringify({ name: "lamplighter", version: "1.2.0", release: { branches: ["main"] } }, null, 2)}\n`;
    const root = base({ "package.json": pkg });
    const run = spawnBun([RELEASE_DOOR, root, ...RELEASE_ARGS]);
    expect(run.code).toBe(1);
    expect(run.stderr).toContain("Refusing:");
    expect(remedyOf(run.stderr)).toContain("release.mode: external");
  });
});

// ---------------------------------------------------------------------------
// AC-STE-883.6 — release-surface agreement is vacuous under `external`
// ---------------------------------------------------------------------------

describe("AC-STE-883.6 — release_surface_agreement.ts is vacuous under `external`", () => {
  test("control: the same disagreeing surfaces without the key exit non-zero", () => {
    const root = tree({
      "CLAUDE.md": PROSE_MD,
      "specs/settings.yaml": settings({ release: { files: [{ path: "package.json", kind: "json", field: "version" }] } }),
      "package.json": PACKAGE_JSON,
      "CHANGELOG.md": CHANGELOG,
      "README.md": README,
      "specs/plan/M_ab12cd.md": PLAN,
      "specs/plan/archive/M_aa11bb.md": SHIPPED_PLAN,
    });
    const run = spawnBun([AGREEMENT_DOOR, root, "1.3.0"]);
    expect(run.code).toBe(1);
  });

  test("under `external` the same tree exits 0", () => {
    const root = externalTree();
    const run = spawnBun([AGREEMENT_DOOR, root, "1.3.0"]);
    expect(run.code, run.stderr).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// AC-STE-883.7 — key absent: this repository's dry-run equals the merge-base writer
// ---------------------------------------------------------------------------

describe("AC-STE-883.7 — key absent: this repo's dry-run is byte-identical to the merge-base writer", () => {
  let oldDoor = "";

  beforeAll(() => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "ste883-merge-base-")));
    ROOTS.push(dir);
    const r = Bun.spawnSync(
      [
        "bash",
        "-c",
        `git -C "$1" archive "$2" plugins/dev-process-toolkit/adapters plugins/dev-process-toolkit/.claude-plugin | tar -x -C "$3"`,
        "extract",
        REPO_ROOT,
        MERGE_BASE,
        dir,
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    if (r.exitCode !== 0) throw new Error(`extracting ${MERGE_BASE} failed: ${r.stderr.toString()}`);
    oldDoor = join(dir, "plugins", "dev-process-toolkit", "adapters", "_shared", "src", "release_config.ts");
  });

  test("this repo's settings carry no `release.mode` key", () => {
    expect(readFileSync(join(REPO_ROOT, "specs", "settings.yaml"), "utf-8")).not.toMatch(/^\s+mode:\s*(files|external)\s*$/m);
  });

  test("stdout, stderr and exit code of `--dry-run` match the merge-base writer", () => {
    const oldRun = spawnBun([oldDoor, REPO_ROOT, "9.99.0", ...RELEASE_ARGS.slice(1), "--dry-run"]);
    expect(oldRun.code, oldRun.stderr).toBe(0);
    expect(oldRun.stdout).toContain("would rewrite");
    const newRun = spawnBun([RELEASE_DOOR, REPO_ROOT, "9.99.0", ...RELEASE_ARGS.slice(1), "--dry-run"]);
    expect(newRun.stdout).toBe(oldRun.stdout);
    expect(newRun.stderr).toBe(oldRun.stderr);
    expect(newRun.code).toBe(oldRun.code);
  });
});

// ---------------------------------------------------------------------------
// AC-STE-883.8 — the reference section
// ---------------------------------------------------------------------------

describe("AC-STE-883.8 — documentation", () => {
  test("the reference has a `release.mode` section naming both values and the three refusals", () => {
    const text = readFileSync(REFERENCE, "utf-8");
    const lines = text.split("\n");
    const start = lines.findIndex((l) => /^#{2,4} .*`release\.mode`/.test(l));
    expect(start, "a heading naming `release.mode`").toBeGreaterThanOrEqual(0);
    const level = /^(#+)/.exec(lines[start]!)![1]!.length;
    let end = lines.length;
    for (let i = start + 1; i < lines.length; i++) {
      const m = /^(#+) /.exec(lines[i]!);
      if (m && m[1]!.length <= level) {
        end = i;
        break;
      }
    }
    const section = lines.slice(start, end).join("\n");
    expect(section).toContain("`files`");
    expect(section).toContain("`external`");
    expect(section).toContain("release.files");
    expect(section).toContain("changelog_unversioned");
    expect(section).toMatch(/any other value|unknown value|other value/i);
  });
});

// Phase 3 hardening (review finding): the skill's commit template carries one `Spans:` footer per
// declared sibling between `Release:` and `Refs:`. Now that the skill builds the message through
// releaseCommitMessage, the builder must carry them, or a spanning release loses its sibling record.
describe("AC-STE-883.4 hardening — releaseCommitMessage carries the skill's Spans footers", () => {
  const build = (releaseConfig as unknown as Record<string, (i: unknown) => string>).releaseCommitMessage!;
  test("spans render one `Spans:` line each, between `Release:` and `Refs:`", () => {
    const msg = build({ version: "1.4.0", codename: "Lantern", milestone: "M_abc123", summary: "Two widgets.", frs: [], spans: ["widget-api@1.2.0", "widget-web@pending"] });
    expect(msg.trimEnd().split("\n\n").pop()).toBe(
      ['Release: v1.4.0 "Lantern"', "Spans: widget-api@1.2.0", "Spans: widget-web@pending", "Refs: M_abc123"].join("\n"),
    );
  });
  test("no spans ⇒ no `Spans:` line", () => {
    const msg = build({ version: "1.4.0", codename: "Lantern", milestone: "M_abc123", summary: "Two widgets.", frs: [] });
    expect(msg).not.toContain("Spans:");
  });
});

// Phase 3 hardening (audit finding): under `external` the outside releaser writes CHANGELOG.md after
// the merge, maybe at another version, so the plan-ship coherence probe must not hold a shipped plan's
// `v<X.Y.Z>` stamp to a CHANGELOG heading. The same tree without the key keeps today's corrupt stamp.
describe("AC-STE-883.6 hardening — the plan-ship coherence probe does not grade an external release's stamp", () => {
  const { runPlanShipCoherenceProbe } = require("../adapters/_shared/src/plan_ship_coherence") as typeof import("../adapters/_shared/src/plan_ship_coherence");
  function project(external: boolean): string {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "ste883-coherence-")));
    const write = (rel: string, body: string) => {
      mkdirSync(dirname(join(root, rel)), { recursive: true });
      writeFileSync(join(root, rel), body);
    };
    write("CLAUDE.md", "# Fixture project\n\nNothing but prose here.\n");
    write("specs/settings.yaml", ["schema_version: 1", 'min_dpt_version: "3.0.0"', ...(external ? ["release:", "  mode: external"] : []), ""].join("\n"));
    write("specs/plan/archive/M52.md", ["---", "milestone: M52", "status: archived", "archived_at: 2026-10-21T00:00:00Z", "shipped_in: v8.2.0", "---", "", "# M52", ""].join("\n"));
    write("CHANGELOG.md", "# Changelog\n\n## [Unreleased]\n");
    return root;
  }
  test("under `external` an unmatched stamp is no violation", async () => {
    const root = project(true);
    try {
      expect((await runPlanShipCoherenceProbe(root)).violations).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  test("control: the same tree without the key still reports the stamp", async () => {
    const root = project(false);
    try {
      expect((await runPlanShipCoherenceProbe(root)).violations.length).toBeGreaterThan(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

// Phase 3 hardening (review finding): a settings-file project need not carry a CLAUDE.md, and under
// `external` the writer reads no release file, so a missing CLAUDE.md must not turn AC-STE-883.3's
// exit 0 into a refusal.
describe("AC-STE-883.3 hardening — an external project without a CLAUDE.md still exits 0", () => {
  for (const mode of ["real", "dry-run"] as const) {
    test(`${mode}: exit 0, nothing written, one line naming the mode`, () => {
      const root = externalTree();
      rmSync(join(root, "CLAUDE.md"));
      const before = snapshot(root);
      const run = spawnBun([RELEASE_DOOR, root, ...RELEASE_ARGS, ...(mode === "dry-run" ? ["--dry-run"] : [])]);
      expect(run.code, run.stderr).toBe(0);
      const lines = run.stdout.split("\n").filter((l) => l.trim() !== "");
      expect(lines.length).toBe(1);
      expect(lines[0]).toContain("external");
      expect(snapshot(root)).toEqual(before);
    });
  }
});
