/**
 * STE-962 — the archive-window test copies every uncommitted file.
 *
 * `buildWindow` / `overlayUncommitted` live in `_archive_window.ts`; the OVERLAY pathspec is gone.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildWindow, overlayUncommitted } from "./_archive_window";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
const TEST_847 = join(import.meta.dir, "m_e8850b-ste-847-archive-window.test.ts");

function gitEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
}
function git(cwd: string, ...args: string[]): string {
  const p = spawnSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", "-c", "gc.auto=0", ...args],
    { cwd, env: gitEnv(), encoding: "utf8", timeout: 60_000, maxBuffer: 64 << 20 },
  );
  if (p.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${p.stderr}`);
  return p.stdout;
}
function put(root: string, rel: string, text: string): void {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
}

const temps: string[] = [];
function tmp(label: string): string {
  const d = realpathSync(mkdtempSync(join(tmpdir(), `ste-962-${label}-`)));
  temps.push(d);
  return d;
}
afterAll(() => {
  for (const d of temps) spawnSync("rm", ["-rf", d], { timeout: 60_000 });
});

/** A scratch source with committed files, then uncommitted changes outside the old OVERLAY list. */
function scratchSource(label: string, opts: { nodeModules?: boolean; nested?: boolean } = {}): { source: string; clone: string } {
  const source = join(tmp(label), "src");
  mkdirSync(source);
  git(source, "init", "-q");
  put(source, "CHANGELOG.md", "# Changelog\nold\n");
  put(source, ".claude-plugin/marketplace.json", '{"version":"1.0.0"}\n');
  put(source, "staged-gone.txt", "to be staged-deleted\n");
  put(source, "tree-gone.txt", "to be deleted in the tree\n");
  put(source, "keep.txt", "keep\n");
  git(source, "add", "-A");
  git(source, "commit", "-q", "-m", "init");
  // Uncommitted state.
  put(source, "CHANGELOG.md", "# Changelog\nnew entry\n");
  put(source, ".claude-plugin/marketplace.json", '{"version":"2.0.0"}\n');
  put(source, "notes/x.txt", "untracked note\n");
  put(source, "staged-new.txt", "staged addition\n");
  git(source, "add", "staged-new.txt");
  git(source, "rm", "-q", "staged-gone.txt");
  rmSync(join(source, "tree-gone.txt"));
  if (opts.nodeModules) put(source, "node_modules/pkg/index.js", "x\n");
  if (opts.nested) {
    const nested = join(source, "nested");
    mkdirSync(nested);
    git(nested, "init", "-q");
    put(nested, "a.txt", "a\n");
    git(nested, "add", "-A");
    git(nested, "commit", "-q", "-m", "nested");
  }
  const clone = join(tmp(`${label}-clone`), "clone");
  git(source, "clone", "-q", "-s", source, clone);
  return { source, clone };
}

describe("AC-STE-962.1 every uncommitted file reaches the clone", () => {
  test("edits, untracked, staged and deleted files outside the old OVERLAY list", () => {
    const { source, clone } = scratchSource("one");
    overlayUncommitted(source, clone);
    expect(readFileSync(join(clone, "CHANGELOG.md"), "utf8")).toBe("# Changelog\nnew entry\n");
    expect(readFileSync(join(clone, ".claude-plugin/marketplace.json"), "utf8")).toBe('{"version":"2.0.0"}\n');
    expect(readFileSync(join(clone, "notes/x.txt"), "utf8")).toBe("untracked note\n");
    expect(readFileSync(join(clone, "staged-new.txt"), "utf8")).toBe("staged addition\n");
    expect(existsSync(join(clone, "staged-gone.txt"))).toBe(false);
    expect(existsSync(join(clone, "tree-gone.txt"))).toBe(false);
    expect(readFileSync(join(clone, "keep.txt"), "utf8")).toBe("keep\n");
  });
});

describe("AC-STE-962.2 a nested repository is skipped", () => {
  test("overlay does not throw and the clone holds no nested folder", () => {
    const { source, clone } = scratchSource("two", { nested: true });
    expect(git(source, "ls-files", "-o", "--exclude-standard")).toContain("nested/");
    overlayUncommitted(source, clone);
    expect(existsSync(join(clone, "nested"))).toBe(false);
    expect(readFileSync(join(clone, "notes/x.txt"), "utf8")).toBe("untracked note\n");
  });
});

describe("AC-STE-962.1 special entries: links stay links, nothing outside is copied", () => {
  test("an untracked symlink to a file outside the source arrives as the same symlink; a FIFO is not copied", () => {
    const { source, clone } = scratchSource("links");
    const outside = join(tmp("outside"), "secret.txt");
    writeFileSync(outside, "outside the checkout\n");
    symlinkSync(outside, join(source, "link-out"));
    const fifo = spawnSync("mkfifo", [join(source, "pipe")]);
    overlayUncommitted(source, clone);
    expect(lstatSync(join(clone, "link-out")).isSymbolicLink()).toBe(true);
    expect(readlinkSync(join(clone, "link-out"))).toBe(outside);
    if (fifo.status === 0) expect(existsSync(join(clone, "pipe"))).toBe(false);
  });
});

describe("AC-STE-962.1 replacements in the source land safely in the clone", () => {
  test("a tracked folder replaced by a symlink becomes that symlink in the clone", () => {
    const source = join(tmp("dir2link"), "src");
    mkdirSync(source);
    git(source, "init", "-q");
    put(source, "d/a.txt", "a\n");
    git(source, "add", "-A");
    git(source, "commit", "-q", "-m", "init");
    const clone = join(tmp("dir2link-clone"), "clone");
    git(source, "clone", "-q", "-s", source, clone);
    rmSync(join(source, "d"), { recursive: true, force: true });
    symlinkSync("elsewhere", join(source, "d"));
    overlayUncommitted(source, clone);
    expect(lstatSync(join(clone, "d")).isSymbolicLink()).toBe(true);
    expect(readlinkSync(join(clone, "d"))).toBe("elsewhere");
  });

  test("a tracked symlink replaced by a regular file is written as a file, never through the old link", () => {
    const outside = join(tmp("file-over-link-outside"), "target.txt");
    writeFileSync(outside, "untouched\n");
    const source = join(tmp("link2file"), "src");
    mkdirSync(source);
    git(source, "init", "-q");
    symlinkSync(outside, join(source, "l"));
    git(source, "add", "-A");
    git(source, "commit", "-q", "-m", "init");
    const clone = join(tmp("link2file-clone"), "clone");
    git(source, "clone", "-q", "-s", source, clone);
    rmSync(join(source, "l"));
    writeFileSync(join(source, "l"), "now a file\n");
    overlayUncommitted(source, clone);
    expect(lstatSync(join(clone, "l")).isFile()).toBe(true);
    expect(readFileSync(join(clone, "l"), "utf8")).toBe("now a file\n");
    expect(readFileSync(outside, "utf8")).toBe("untouched\n");
  });
});

describe("AC-STE-962.1 a symlinked folder in the clone never carries a write or a delete outside it", () => {
  test("copy: a tracked link to an outside folder, replaced by a real folder, is copied as a real folder", () => {
    const outside = tmp("anc-copy-outside");
    writeFileSync(join(outside, "a.txt"), "outside original\n");
    const source = join(tmp("anc-copy"), "src");
    mkdirSync(source);
    git(source, "init", "-q");
    symlinkSync(outside, join(source, "d"));
    git(source, "add", "-A");
    git(source, "commit", "-q", "-m", "init");
    const clone = join(tmp("anc-copy-clone"), "clone");
    git(source, "clone", "-q", "-s", source, clone);
    rmSync(join(source, "d"));
    put(source, "d/a.txt", "new in the source\n");
    overlayUncommitted(source, clone);
    expect(lstatSync(join(clone, "d")).isDirectory()).toBe(true);
    expect(readFileSync(join(clone, "d/a.txt"), "utf8")).toBe("new in the source\n");
    expect(readFileSync(join(outside, "a.txt"), "utf8")).toBe("outside original\n");
  });

  test("a tracked file replaced by a folder of the same name arrives as that folder, its content kept", () => {
    const source = join(tmp("file2dir"), "src");
    mkdirSync(source);
    git(source, "init", "-q");
    put(source, "f", "a file\n");
    git(source, "add", "-A");
    git(source, "commit", "-q", "-m", "init");
    const clone = join(tmp("file2dir-clone"), "clone");
    git(source, "clone", "-q", "-s", source, clone);
    rmSync(join(source, "f"));
    put(source, "f/g.txt", "inside the new folder\n");
    overlayUncommitted(source, clone);
    expect(lstatSync(join(clone, "f")).isDirectory()).toBe(true);
    expect(readFileSync(join(clone, "f/g.txt"), "utf8")).toBe("inside the new folder\n");
  });

  test("delete: a tracked folder replaced by a link to an outside folder never deletes through that link", () => {
    const outside = tmp("anc-del-outside");
    writeFileSync(join(outside, "y.txt"), "outside keep\n");
    const source = join(tmp("anc-del"), "src");
    mkdirSync(source);
    git(source, "init", "-q");
    put(source, "d/y.txt", "tracked\n");
    git(source, "add", "-A");
    git(source, "commit", "-q", "-m", "init");
    const clone = join(tmp("anc-del-clone"), "clone");
    git(source, "clone", "-q", "-s", source, clone);
    rmSync(join(source, "d"), { recursive: true, force: true });
    symlinkSync(outside, join(source, "d"));
    overlayUncommitted(source, clone);
    expect(lstatSync(join(clone, "d")).isSymbolicLink()).toBe(true);
    expect(readlinkSync(join(clone, "d"))).toBe(outside);
    expect(readFileSync(join(outside, "y.txt"), "utf8")).toBe("outside keep\n");
  });
});

describe("AC-STE-962.1 index-only changes reach the clone", () => {
  const base = (label: string) => {
    const source = join(tmp(label), "src");
    mkdirSync(source);
    git(source, "init", "-q");
    put(source, "f", "tracked file\n");
    git(source, "add", "-A");
    git(source, "commit", "-q", "-m", "init");
    const clone = join(tmp(`${label}-clone`), "clone");
    git(source, "clone", "-q", "-s", source, clone);
    return { source, clone };
  };

  test("a file taken out of the index with git rm --cached but still on disk stays in the clone", () => {
    const { source, clone } = base("rmcached");
    git(source, "rm", "-q", "--cached", "f");
    overlayUncommitted(source, clone);
    expect(readFileSync(join(clone, "f"), "utf8")).toBe("tracked file\n");
  });

  test("a file taken out of the index and ignored is gone from the clone, never left at HEAD's version", () => {
    const { source, clone } = base("rmcached-ignored");
    git(source, "rm", "-q", "--cached", "f");
    writeFileSync(join(source, ".gitignore"), "f\n");
    overlayUncommitted(source, clone);
    expect(existsSync(join(clone, "f"))).toBe(false);
  });

  test("a staged change from file to link arrives as the link", () => {
    const { source, clone } = base("typechange");
    rmSync(join(source, "f"));
    symlinkSync("target-name", join(source, "f"));
    git(source, "add", "f");
    overlayUncommitted(source, clone);
    expect(lstatSync(join(clone, "f")).isSymbolicLink()).toBe(true);
    expect(readlinkSync(join(clone, "f"))).toBe("target-name");
  });
});

describe("AC-STE-962.1 a window whose spec folders are links is refused before any write", () => {
  test("buildWindow refuses a linked specs/plan and leaves the folder it points to untouched", async () => {
    const outside = tmp("plan-outside");
    writeFileSync(join(outside, "M_870603.md"), "outside plan\n");
    const source = join(tmp("linkedspecs"), "src");
    mkdirSync(join(source, "specs"), { recursive: true });
    git(source, "init", "-q");
    symlinkSync(outside, join(source, "specs", "plan"));
    put(source, "README.md", "x\n");
    git(source, "add", "-A");
    git(source, "commit", "-q", "-m", "init");
    await expect(buildWindow(tmp("linkedspecs-window"), source)).rejects.toThrow(/is a symlink/);
    expect(readFileSync(join(outside, "M_870603.md"), "utf8")).toBe("outside plan\n");
  });
});

describe("AC-STE-962.3 the source is a parameter, OVERLAY is gone", () => {
  test("the 847 file defines no OVERLAY and imports buildWindow from ./_archive_window", () => {
    const text = readFileSync(TEST_847, "utf8");
    expect(text).not.toMatch(/const OVERLAY\b/);
    expect(text).toMatch(/import\s*\{[^}]*\bbuildWindow\b[^}]*\}\s*from\s*"\.\/_archive_window"/);
    expect(text).not.toMatch(/function buildWindow\b/);
  });
});

describe("AC-STE-962.4 Regression: a staged release reaches the window", () => {
  let scratch = "";
  let windowRoot = "";
  const today = new Date().toISOString().slice(0, 10);
  beforeAll(async () => {
    const parent = tmp("reg");
    scratch = join(parent, "repo");
    git(REPO_ROOT, "clone", "-q", "-s", REPO_ROOT, scratch);
    const cl = readFileSync(join(scratch, "CHANGELOG.md"), "utf8");
    const first = cl.indexOf("\n## [");
    expect(first).toBeGreaterThan(0);
    put(scratch, "CHANGELOG.md", `${cl.slice(0, first)}\n## [99.0.0] — ${today} — "Window"\n\n### Fixed\n\n- window fixture\n${cl.slice(first)}`);
    const rd = readFileSync(join(scratch, "README.md"), "utf8");
    const banner = rd.replace(/Latest: \*\*v[^*]*\*\*/, 'Latest: **v99.0.0 — "Window"**');
    expect(banner).not.toBe(rd);
    put(scratch, "README.md", banner);
    const mp = readFileSync(join(scratch, ".claude-plugin/marketplace.json"), "utf8");
    const mp2 = mp.replace(/"version": "[^"]*"/, '"version": "99.0.0"');
    expect(mp2).not.toBe(mp);
    put(scratch, ".claude-plugin/marketplace.json", mp2);
    git(scratch, "add", "CHANGELOG.md", "README.md", ".claude-plugin/marketplace.json");
    windowRoot = await buildWindow(tmp("regwin"), scratch);
  }, 120_000);

  test("the window's CHANGELOG has the new heading", () => {
    const text = readFileSync(join(windowRoot, "CHANGELOG.md"), "utf8");
    expect(text).toContain(`## [99.0.0] — ${new Date().toISOString().slice(0, 10)} — "Window"`);
  });
  test("the window's README carries the banner", () => {
    expect(readFileSync(join(windowRoot, "README.md"), "utf8")).toContain('Latest: **v99.0.0 — "Window"**');
  });
  test("the window's marketplace.json version is 99.0.0", () => {
    const j = JSON.parse(readFileSync(join(windowRoot, ".claude-plugin/marketplace.json"), "utf8"));
    expect(j.plugins[0].version).toBe("99.0.0");
  });
});

describe("AC-STE-962.6 node_modules stays linked", () => {
  test("the clone's node_modules is a symlink to the source's", () => {
    const { source, clone } = scratchSource("six", { nodeModules: true });
    overlayUncommitted(source, clone);
    expect(lstatSync(join(clone, "node_modules")).isSymbolicLink()).toBe(true);
    expect(realpathSync(join(clone, "node_modules"))).toBe(realpathSync(join(source, "node_modules")));
  });
});
