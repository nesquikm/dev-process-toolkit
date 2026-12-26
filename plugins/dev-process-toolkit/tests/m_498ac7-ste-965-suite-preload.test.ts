// STE-965: the gate-root preload checks devDependencies, gives each run one
// temp root and removes it. Nested `bun test` runs in scratch layouts drive
// the behavior; the helper module _suite_preload.ts is unit-tested directly.
import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { runNestedBunTest } from "./_nested_bun_test";

const PLUGIN = resolve(import.meta.dir, "..");
const REPO = resolve(PLUGIN, "..", "..");
const PRELOAD_MODULE = join(PLUGIN, "tests", "_suite_preload.ts");

const made: string[] = [];
afterEach(() => {
  while (made.length) {
    const d = made.pop() as string;
    spawnSync("chmod", ["-R", "u+w", d]);
    spawnSync("rm", ["-rf", d]);
  }
});

function scratch(prefix: string): string {
  const d = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), `ste965-${prefix}-`)));
  made.push(d);
  return d;
}

type Layout = { R: string; P: string; tests: string };

function layout(opts: { rootPkg?: object | null } = {}): Layout {
  const R = scratch("layout");
  const P = join(R, "plugins", "dev-process-toolkit");
  const tests = join(P, "tests");
  mkdirSync(tests, { recursive: true });
  copyFileSync(join(PLUGIN, "bunfig.toml"), join(P, "bunfig.toml"));
  copyFileSync(join(PLUGIN, "tests", "_default_timeout.ts"), join(tests, "_default_timeout.ts"));
  if (existsSync(PRELOAD_MODULE)) copyFileSync(PRELOAD_MODULE, join(tests, "_suite_preload.ts"));
  if (opts.rootPkg !== null) {
    const pkg = opts.rootPkg ?? { name: "dev-process-toolkit", devDependencies: { "ts-morph": "^25.0.0" } };
    writeFileSync(join(R, "package.json"), JSON.stringify(pkg));
  }
  return { R, P, tests };
}

function installPkg(nodeModules: string, name: string, pkg: object): string {
  const d = join(nodeModules, name);
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, "package.json"), JSON.stringify({ name, ...pkg }));
  return d;
}

function writeFixture(l: Layout, name: string, body: string): string {
  writeFileSync(join(l.tests, name), body);
  return join("tests", name);
}

function nested(
  l: Layout,
  fixture: string,
  env: Record<string, string | undefined>,
  timeoutMs = 60_000,
) {
  const e: Record<string, string | undefined> = {
    ...process.env,
    BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
    DPT_SUITE_TMP_ROOT: undefined,
    ...env,
  };
  for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
  const t0 = Date.now();
  // Through the shared runner (STE-685): a real nested `bun test` in the scratch layout, so it loads that layout's preload.
  const r = runNestedBunTest([fixture], { cwd: l.P, env: e as NodeJS.ProcessEnv, timeoutMs });
  const status = r.timedOut || r.signal !== null ? null : r.exitCode;
  const error = r.timedOut ? new Error(r.note) : undefined;
  return { status, signal: r.signal, error, stdout: r.stdout, stderr: r.stderr, ms: Date.now() - t0, all: `${r.stdout}\n${r.stderr}` };
}

const PASSING = `import {test,expect} from "bun:test";\ntest("ok",()=>{expect(1+1).toBe(2)});\n`;

async function preloadModule(): Promise<any> {
  return await import(PRELOAD_MODULE);
}

describe("dependency check", () => {
  test("AC-STE-965.1/.3 Regression: missing ts-morph stops the run at once and names the remedy", () => {
    const l = layout();
    // the scratch layout must have no node_modules reachable above it
    for (let d = l.R; ; d = dirname(d)) {
      if (existsSync(join(d, "node_modules"))) {
        throw new Error(`precondition: node_modules exists at ${d}; the missing-dependency case cannot be staged`);
      }
      if (dirname(d) === d) break;
    }
    const fx = writeFixture(
      l,
      "uses-dep.test.ts",
      `import "ts-morph";\nimport {test,expect} from "bun:test";\ntest("ok",()=>{expect(1).toBe(1)});\n`,
    );
    const r = nested(l, fx, { TMPDIR: scratch("tmp") }, 10_000);
    expect(r.error).toBeUndefined();
    expect(r.ms).toBeLessThan(10_000);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("ts-morph");
    expect(r.stderr).toContain("bun install --frozen-lockfile");
    expect(r.all).not.toMatch(/^\s*\d+ (pass|fail)\b/m);
  });

  test("AC-STE-965.2 no root package.json: check skipped, green run, nothing printed", () => {
    const l = layout({ rootPkg: null });
    const fx = writeFixture(l, "ok.test.ts", PASSING);
    const r = nested(l, fx, { TMPDIR: scratch("tmp") });
    expect(r.status).toBe(0);
    expect(r.stderr).not.toContain("frozen-lockfile");
    expect(r.stderr).not.toContain("ts-morph");
  });

  test("AC-STE-965.2 a root package.json with another name is skipped too", () => {
    const l = layout({ rootPkg: { name: "something-else", devDependencies: { "ts-morph": "^25.0.0" } } });
    const fx = writeFixture(l, "ok.test.ts", PASSING);
    const r = nested(l, fx, { TMPDIR: scratch("tmp") });
    expect(r.status).toBe(0);
    expect(r.stderr).not.toContain("frozen-lockfile");
  });

  test("AC-STE-965.1 unit: missing package is listed, not skipped", async () => {
    const l = layout();
    const m = await preloadModule();
    expect(m.missingDependencies(l.tests)).toEqual({ missing: ["ts-morph"], warnings: [], skipped: false });
  });

  test("AC-STE-965.2 unit: no package.json means skipped with empty lists", async () => {
    const l = layout({ rootPkg: null });
    const m = await preloadModule();
    expect(m.missingDependencies(l.tests)).toEqual({ missing: [], warnings: [], skipped: true });
  });

  test("AC-STE-965.4 types-only package counts as installed", async () => {
    const l = layout();
    installPkg(join(l.R, "node_modules"), "ts-morph", { version: "25.0.0", types: "index.d.ts" });
    const m = await preloadModule();
    expect(m.missingDependencies(l.tests)).toEqual({ missing: [], warnings: [], skipped: false });
  });

  test("AC-STE-965.4 bin-only package counts as installed", async () => {
    const l = layout();
    installPkg(join(l.R, "node_modules"), "ts-morph", { version: "25.1.0", bin: { tsm: "cli.js" } });
    const m = await preloadModule();
    expect(m.missingDependencies(l.tests)).toEqual({ missing: [], warnings: [], skipped: false });
  });

  test("AC-STE-965.4 package only in a node_modules above the repo root counts as installed", async () => {
    const outer = scratch("outer");
    const R = join(outer, "repo");
    const P = join(R, "plugins", "dev-process-toolkit", "tests");
    mkdirSync(P, { recursive: true });
    writeFileSync(
      join(R, "package.json"),
      JSON.stringify({ name: "dev-process-toolkit", devDependencies: { "ts-morph": "^25.0.0" } }),
    );
    installPkg(join(outer, "node_modules"), "ts-morph", { version: "25.0.3" });
    const m = await preloadModule();
    expect(m.missingDependencies(P)).toEqual({ missing: [], warnings: [], skipped: false });
  });

  test("AC-STE-965.4 package only in plugins/dev-process-toolkit/node_modules counts as installed", async () => {
    const l = layout();
    installPkg(join(l.P, "node_modules"), "ts-morph", { version: "25.0.0" });
    const m = await preloadModule();
    expect(m.missingDependencies(l.tests)).toEqual({ missing: [], warnings: [], skipped: false });
  });

  test("AC-STE-965.5 first copy outside the range: one warning with path and both versions", async () => {
    const l = layout();
    const near = installPkg(join(l.P, "node_modules"), "ts-morph", { version: "1.0.0" });
    installPkg(join(l.R, "node_modules"), "ts-morph", { version: "25.0.0" });
    const m = await preloadModule();
    const r = m.missingDependencies(l.tests);
    expect(r.missing).toEqual([]);
    expect(r.skipped).toBe(false);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toContain(near);
    expect(r.warnings[0]).toContain("1.0.0");
    expect(r.warnings[0]).toContain("^25.0.0");
    expect(r.warnings[0]).not.toContain("\n");
  });

  test("AC-STE-965.6 CLAUDE.md names the install step for a new worktree", () => {
    const text = readFileSync(join(REPO, "CLAUDE.md"), "utf8");
    expect(text).toContain("bun install --frozen-lockfile");
    expect(text).toContain("worktree");
  });
});

describe("temp root", () => {
  test("AC-STE-965.7 a TMPDIR the run root cannot be made in prints one line and the run still passes", () => {
    const l = layout();
    installPkg(join(l.R, "node_modules"), "ts-morph", { version: "25.0.0" });
    const fx = writeFixture(l, "pass.test.ts", PASSING);
    const missing = join(scratch("gone"), "no", "such", "dir");
    const r = nested(l, fx, { TMPDIR: missing });
    expect(r.status).toBe(0);
    expect(r.stderr).toMatch(/run root/i);
  });

  test("AC-STE-965.7 top-level run: tmpdir, TMPDIR, DPT_SUITE_TMP_ROOT, shells and children share one dpt-run folder", () => {
    const l = layout();
    installPkg(join(l.R, "node_modules"), "ts-morph", { version: "25.0.0" });
    const out = join(scratch("out"), "rec.json");
    const fx = writeFixture(
      l,
      "record.test.ts",
      `import {test,expect} from "bun:test";
import {tmpdir} from "node:os";
import {writeFileSync,realpathSync,readdirSync,existsSync} from "node:fs";
import {dirname,basename,join} from "node:path";
import {spawnSync} from "node:child_process";
test("record", async () => {
  const rp = (p:string|undefined)=> p ? realpathSync(p) : null;
  const child = spawnSync("sh",["-c",'printf %s "$TMPDIR"'],{env:process.env,encoding:"utf8"}).stdout;
  const shell = await Bun.$\`printf %s $TMPDIR\`.text();
  const root = rp(process.env.DPT_SUITE_TMP_ROOT);
  const siblings = root ? readdirSync(dirname(root)).filter(n=>n.startsWith("dpt-run-")) : [];
  writeFileSync(process.env.FIXTURE_OUT!, JSON.stringify({
    tmpdir: rp(tmpdir()), env: rp(process.env.TMPDIR), root, child: rp(child), shell: rp(shell), siblings,
    marked: root ? existsSync(join(root, ".dpt-run-root")) : false,
  }));
  expect(1).toBe(1);
});
`,
    );
    const S = scratch("tmp");
    const r = nested(l, fx, { TMPDIR: S, FIXTURE_OUT: out });
    expect(r.status).toBe(0);
    const rec = JSON.parse(readFileSync(out, "utf8"));
    expect(rec.root).not.toBeNull();
    expect(rec.tmpdir).toBe(rec.root);
    expect(rec.env).toBe(rec.root);
    expect(rec.child).toBe(rec.root);
    expect(rec.shell).toBe(rec.root);
    expect(dirname(rec.root)).toBe(S);
    expect(basename(rec.root)).toMatch(/^dpt-run-\d+-[A-Za-z0-9_-]+$/);
    expect(rec.siblings).toEqual([basename(rec.root)]);
    expect(rec.marked).toBe(true);
  });

  test("AC-STE-965.8 Regression: three leaked mkdtemp folders leave the scratch TMPDIR empty", () => {
    const l = layout();
    installPkg(join(l.R, "node_modules"), "ts-morph", { version: "25.0.0" });
    const fx = writeFixture(
      l,
      "leak.test.ts",
      `import {test,expect} from "bun:test";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {mkdtempSync,existsSync} from "node:fs";
test("leaks", () => {
  const ds = [1,2,3].map(()=>mkdtempSync(join(tmpdir(),"leak-")));
  for (const d of ds) expect(existsSync(d)).toBe(true);
});
`,
    );
    const S = scratch("tmp");
    const r = nested(l, fx, { TMPDIR: S });
    expect(r.status).toBe(0);
    expect(readdirSync(S)).toEqual([]);
  });

  test("AC-STE-965.8 a failing test still leaves the scratch TMPDIR empty and exits non-zero", () => {
    const l = layout();
    installPkg(join(l.R, "node_modules"), "ts-morph", { version: "25.0.0" });
    const fx = writeFixture(
      l,
      "leak-fail.test.ts",
      `import {test,expect} from "bun:test";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {mkdtempSync} from "node:fs";
test("passes", () => { mkdtempSync(join(tmpdir(),"leak-")); expect(1).toBe(1); });
test("fails", () => { mkdtempSync(join(tmpdir(),"leak-")); expect(1).toBe(2); });
`,
    );
    const S = scratch("tmp");
    const r = nested(l, fx, { TMPDIR: S });
    expect(r.status).not.toBe(0);
    expect(r.all).toMatch(/\b1 pass\b/);
    expect(r.all).toMatch(/\b1 fail\b/);
    expect(readdirSync(S)).toEqual([]);
  });

  test("AC-STE-965.9 unit: removeRoot removes a root holding a read-only folder", async () => {
    const root = scratch("ro");
    const sub = join(root, "locked");
    mkdirSync(sub);
    writeFileSync(join(sub, "f.txt"), "x");
    chmodSync(sub, 0o555);
    const m = await preloadModule();
    expect(m.removeRoot(root)).toBeNull();
    expect(existsSync(root)).toBe(false);
  });

  test("AC-STE-965.9 unit: removeRoot removes a root holding a git repository", async () => {
    const root = scratch("git");
    const repo = join(root, "repo");
    mkdirSync(repo);
    writeFileSync(join(repo, "a.txt"), "a");
    const g = (...a: string[]) =>
      spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { cwd: repo, encoding: "utf8" });
    expect(g("init", "-q").status).toBe(0);
    expect(g("add", "a.txt").status).toBe(0);
    expect(g("commit", "-q", "-m", "x").status).toBe(0);
    const m = await preloadModule();
    expect(m.removeRoot(root)).toBeNull();
    expect(existsSync(root)).toBe(false);
  });

  test("AC-STE-965.9 unit: an undeletable root gives one warning line and never throws", async () => {
    const parent = scratch("parent");
    const root = join(parent, "dpt-run-1-stuck");
    mkdirSync(root);
    writeFileSync(join(root, "f"), "x");
    chmodSync(parent, 0o555);
    try {
      const m = await preloadModule();
      const line = m.removeRoot(root);
      expect(typeof line).toBe("string");
      expect(line).toContain("dpt-run-1-stuck");
      expect(line).not.toContain("\n");
      expect(existsSync(root)).toBe(true);
    } finally {
      chmodSync(parent, 0o755);
    }
  });

  test("AC-STE-965.9 nested run: a read-only folder inside the root leaves TMPDIR empty", () => {
    const l = layout();
    installPkg(join(l.R, "node_modules"), "ts-morph", { version: "25.0.0" });
    const fx = writeFixture(
      l,
      "ro.test.ts",
      `import {test,expect} from "bun:test";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {mkdtempSync,mkdirSync,writeFileSync,chmodSync,existsSync} from "node:fs";
test("locks", () => {
  const d = mkdtempSync(join(tmpdir(),"ro-"));
  const sub = join(d,"locked");
  mkdirSync(sub); writeFileSync(join(sub,"f"),"x"); chmodSync(sub,0o555);
  expect(existsSync(join(sub,"f"))).toBe(true);
});
`,
    );
    const S = scratch("tmp");
    const r = nested(l, fx, { TMPDIR: S });
    expect(r.status).toBe(0);
    expect(readdirSync(S)).toEqual([]);
  });

  test("AC-STE-965.9 nested run: a git repository inside the root leaves TMPDIR empty", () => {
    const l = layout();
    installPkg(join(l.R, "node_modules"), "ts-morph", { version: "25.0.0" });
    const fx = writeFixture(
      l,
      "git.test.ts",
      `import {test,expect} from "bun:test";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {mkdtempSync,writeFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
test("repo", () => {
  const d = mkdtempSync(join(tmpdir(),"git-"));
  writeFileSync(join(d,"a"),"a");
  const g = (...a:string[]) => spawnSync("git",["-c","user.name=t","-c","user.email=t@example.com",...a],{cwd:d,encoding:"utf8"}).status;
  expect(g("init","-q")).toBe(0);
  expect(g("add","a")).toBe(0);
  expect(g("commit","-q","-m","x")).toBe(0);
});
`,
    );
    const S = scratch("tmp");
    const r = nested(l, fx, { TMPDIR: S });
    expect(r.status).toBe(0);
    expect(readdirSync(S)).toEqual([]);
  });

  test("AC-STE-965.9 nested run: a cleanup that fails prints a line and does not fail a green run", () => {
    const l = layout();
    installPkg(join(l.R, "node_modules"), "ts-morph", { version: "25.0.0" });
    const fx = writeFixture(
      l,
      "stuck.test.ts",
      `import {test,expect} from "bun:test";
import {tmpdir} from "node:os";
import {dirname} from "node:path";
import {realpathSync,chmodSync} from "node:fs";
test("locks the parent of the run root", () => {
  const parent = dirname(realpathSync(tmpdir()));
  // Safety: lock ONLY the scratch folder the outer test made and restores.
  // Without a run root, tmpdir() is that scratch folder and its parent is the
  // system temp dir, which must never be touched: fail before any chmod.
  if (parent !== process.env.STE965_LOCK_PARENT) throw new Error("refusing to lock " + parent);
  chmodSync(parent, 0o555);
  expect(parent.length).toBeGreaterThan(0);
});
`,
    );
    const S = scratch("tmp");
    try {
      const r = nested(l, fx, { TMPDIR: S, STE965_LOCK_PARENT: S });
      expect(r.status).toBe(0);
      expect(r.stderr).toMatch(/dpt-run-\d+-/);
    } finally {
      chmodSync(S, 0o755);
    }
  });

  test("AC-STE-965.10 nested run reuses the parent's root: no new root, marker survives", () => {
    const l = layout();
    installPkg(join(l.R, "node_modules"), "ts-morph", { version: "25.0.0" });
    const fx = writeFixture(l, "ok.test.ts", PASSING);
    const F = scratch("parentroot");
    writeFileSync(join(F, "marker.txt"), "keep");
    const r = nested(l, fx, { TMPDIR: F, DPT_SUITE_TMP_ROOT: F });
    expect(r.status).toBe(0);
    expect(existsSync(F)).toBe(true);
    expect(readdirSync(F)).toEqual(["marker.txt"]);
    expect(readFileSync(join(F, "marker.txt"), "utf8")).toBe("keep");
  });

  test("AC-STE-965.10 DPT_SUITE_TMP_ROOT set but TMPDIR elsewhere: top-level under its own TMPDIR", () => {
    const l = layout();
    installPkg(join(l.R, "node_modules"), "ts-morph", { version: "25.0.0" });
    const fx = writeFixture(
      l,
      "leak.test.ts",
      `import {test,expect} from "bun:test";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {mkdtempSync,existsSync} from "node:fs";
test("leaks", () => { expect(existsSync(mkdtempSync(join(tmpdir(),"leak-")))).toBe(true); });
`,
    );
    const F = scratch("parentroot");
    writeFileSync(join(F, "marker.txt"), "keep");
    const G = scratch("other");
    const r = nested(l, fx, { TMPDIR: G, DPT_SUITE_TMP_ROOT: F });
    expect(r.status).toBe(0);
    expect(readdirSync(G)).toEqual([]);
    expect(readdirSync(F)).toEqual(["marker.txt"]);
  });
});

describe("start-up sweep", () => {
  const probe = (pid: number): boolean | "eperm" => (pid === 222 ? true : pid === 333 ? "eperm" : false);
  const MARK = ".dpt-run-root";
  /** A folder in mkdtemp's exact shape (dpt-run-<pid>-<6 chars>), with the run's marker unless `marked` is false. */
  const root = (T: string, name: string, marked = true): void => {
    mkdirSync(join(T, name));
    writeFileSync(join(T, name, "f"), "x");
    if (marked) writeFileSync(join(T, name, MARK), "run root\n");
  };

  test("AC-STE-965.11 dead-pid root removed; live, EPERM and unrelated folders kept", async () => {
    const T = scratch("sweep");
    for (const n of ["dpt-run-111-aaaaaa", "dpt-run-222-bbbbbb", "dpt-run-333-cccccc"]) root(T, n);
    mkdirSync(join(T, "ste-364-x"));
    const m = await preloadModule();
    expect(m.sweepStaleRoots(T, probe)).toEqual([]);
    expect(readdirSync(T).sort()).toEqual(["dpt-run-222-bbbbbb", "dpt-run-333-cccccc", "ste-364-x"]);
  });

  test("AC-STE-965.11 a person's folder that only looks like a run root is never removed", async () => {
    const T = scratch("sweep");
    for (const n of ["dpt-run-2026-12-26-results", "dpt-run-111-a", "x-dpt-run-111-aaaaaa", "dpt-run-111"]) {
      mkdirSync(join(T, n));
      writeFileSync(join(T, n, "results.csv"), "precious\n");
    }
    const m = await preloadModule();
    expect(m.sweepStaleRoots(T, probe)).toEqual([]);
    expect(readdirSync(T).sort()).toEqual(["dpt-run-111", "dpt-run-111-a", "dpt-run-2026-12-26-results", "x-dpt-run-111-aaaaaa"]);
    expect(readFileSync(join(T, "dpt-run-2026-12-26-results", "results.csv"), "utf8")).toBe("precious\n");
  });

  test("AC-STE-965.11 an exact-shape dead-pid folder without the run's marker is kept", async () => {
    const T = scratch("sweep");
    root(T, "dpt-run-111-aaaaaa", false);
    const m = await preloadModule();
    expect(m.sweepStaleRoots(T, probe)).toEqual([]);
    expect(readdirSync(T)).toEqual(["dpt-run-111-aaaaaa"]);
  });

  test("AC-STE-965.11 a dead-pid root owned by another user is kept", async () => {
    const T = scratch("sweep");
    root(T, "dpt-run-111-aaaaaa");
    const m = await preloadModule();
    const other = (process.getuid?.() ?? 0) + 1;
    expect(m.sweepStaleRoots(T, probe, other)).toEqual([]);
    expect(readdirSync(T)).toEqual(["dpt-run-111-aaaaaa"]);
  });

  test("AC-STE-965.11 default probe: a gone pid is removed, this process's root kept", async () => {
    const T = scratch("sweep");
    const gone = spawnSync("true").pid as number;
    root(T, `dpt-run-${gone}-aaaaaa`);
    root(T, `dpt-run-${process.pid}-bbbbbb`);
    const m = await preloadModule();
    expect(m.sweepStaleRoots(T)).toEqual([]);
    expect(readdirSync(T)).toEqual([`dpt-run-${process.pid}-bbbbbb`]);
  });

  test("AC-STE-965.11 an unremovable dead-pid root is returned as a line, no throw", async () => {
    const T = scratch("sweep");
    root(T, "dpt-run-444-dddddd");
    chmodSync(T, 0o555);
    try {
      const m = await preloadModule();
      const lines = m.sweepStaleRoots(T, probe);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain("dpt-run-444-dddddd");
      expect(existsSync(join(T, "dpt-run-444-dddddd"))).toBe(true);
    } finally {
      chmodSync(T, 0o755);
    }
  });
});
