// FR STE-939 (M_f406bd): /tdd checks stranded plants with a helper and keeps refactors honest.
// AC-STE-939.1 path, .2 sweep, .3 legacy layout, .4 clean (adapters/_shared/src/defect_check.ts)
// AC-STE-939.5 skills/tdd/SKILL.md uses the helper, .6 cross-FR duplication list, .7 refactor removals,
// AC-STE-939.8 removed: lines audited by the spec-reviewer, .9 amended digest pin note.

import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const PLUGIN = resolve(import.meta.dir, "..");
const HELPER = join(PLUGIN, "adapters/_shared/src/defect_check.ts");

const temps: string[] = [];
afterEach(() => {
  while (temps.length) rmSync(temps.pop() as string, { recursive: true, force: true });
});

function sh(cwd: string, args: string[]): string {
  const r = Bun.spawnSync(args, { cwd, stdout: "pipe", stderr: "pipe" });
  return new TextDecoder().decode(r.stdout).trim();
}

function mkRepo(): { repo: string; gitDir: string } {
  const repo = mkdtempSync(join(tmpdir(), "ste939-"));
  temps.push(repo);
  sh(repo, ["git", "init", "-q"]);
  mkdirSync(join(repo, "src"), { recursive: true });
  writeFileSync(join(repo, "src/a.txt"), "original\n");
  writeFileSync(join(repo, "src/b.txt"), "b-original\n");
  return { repo, gitDir: sh(repo, ["git", "rev-parse", "--absolute-git-dir"]) };
}

function run(cwd: string, args: string[]): { code: number | null; out: string; err: string } {
  const r = Bun.spawnSync(["bun", "run", HELPER, ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  return {
    code: r.exitCode,
    out: new TextDecoder().decode(r.stdout),
    err: new TextDecoder().decode(r.stderr),
  };
}

function put(p: string, content: string) {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, content);
}

const acDir = (gitDir: string, ac: string) => join(gitDir, "dpt-defect-check", ac);

describe("AC-STE-939.1 path", () => {
  test("prints backup=, plant1=, plant2= absolute paths under the git dir", () => {
    const { repo, gitDir } = mkRepo();
    const r = run(repo, ["path", "AC-X.1", "src/a.txt"]);
    expect(r.code).toBe(0);
    const base = acDir(gitDir, "AC-X.1");
    expect(r.out.trim().split("\n")).toEqual([
      `backup=${base}/src/a.txt.bak`,
      `plant1=${base}/src/a.txt.plant1`,
      `plant2=${base}/src/a.txt.plant2`,
    ]);
  });

  test("refuses an empty AC id with exit 2 and writes nothing", () => {
    const { repo, gitDir } = mkRepo();
    const r = run(repo, ["path", "", "src/a.txt"]);
    expect(r.code).toBe(2);
    expect(existsSync(join(gitDir, "dpt-defect-check"))).toBe(false);
  });

  test("refuses an AC id holding a slash", () => {
    const { repo, gitDir } = mkRepo();
    const r = run(repo, ["path", "AC/1", "src/a.txt"]);
    expect(r.code).toBe(2);
    expect(existsSync(join(gitDir, "dpt-defect-check"))).toBe(false);
  });

  test("refuses an AC id holding ..", () => {
    const { repo, gitDir } = mkRepo();
    const r = run(repo, ["path", "..", "src/a.txt"]);
    expect(r.code).toBe(2);
    expect(existsSync(join(gitDir, "dpt-defect-check"))).toBe(false);
  });

  test("refuses a file outside the checkout", () => {
    const { repo, gitDir } = mkRepo();
    const outside = mkdtempSync(join(tmpdir(), "ste939-out-"));
    temps.push(outside);
    writeFileSync(join(outside, "x.txt"), "x");
    const r = run(repo, ["path", "AC-X.1", join(outside, "x.txt")]);
    expect(r.code).toBe(2);
    expect(existsSync(join(gitDir, "dpt-defect-check"))).toBe(false);
  });
});

describe("AC-STE-939.2 sweep", () => {
  test("a file equal to its backup prints clean, exits 0 and removes the directory", () => {
    const { repo, gitDir } = mkRepo();
    const d = acDir(gitDir, "AC-1.1");
    put(join(d, "src/a.txt.bak"), "original\n");
    const r = run(repo, ["sweep"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("clean AC-1.1 src/a.txt");
    expect(existsSync(d)).toBe(false);
  });

  test("a file equal to a recorded plant is restored, exit 3, directory removed", () => {
    const { repo, gitDir } = mkRepo();
    const d = acDir(gitDir, "AC-1.1");
    put(join(d, "src/a.txt.bak"), "original\n");
    put(join(d, "src/a.txt.plant2"), "PLANTED\n");
    writeFileSync(join(repo, "src/a.txt"), "PLANTED\n");
    const r = run(repo, ["sweep"]);
    expect(r.code).toBe(3);
    expect(r.out).toContain("restored AC-1.1 src/a.txt");
    expect(readFileSync(join(repo, "src/a.txt"), "utf8")).toBe("original\n");
    expect(existsSync(d)).toBe(false);
  });

  test("a file equal to neither is kept with a diff, untouched, exit 4, directory stays", () => {
    const { repo, gitDir } = mkRepo();
    const d = acDir(gitDir, "AC-1.1");
    put(join(d, "src/a.txt.bak"), "original\n");
    put(join(d, "src/a.txt.plant1"), "PLANTED\n");
    writeFileSync(join(repo, "src/a.txt"), "operator edit\n");
    const r = run(repo, ["sweep"]);
    expect(r.code).toBe(4);
    expect(r.out).toContain("kept AC-1.1 src/a.txt");
    expect(r.out).toContain("-original");
    expect(r.out).toContain("+operator edit");
    expect(readFileSync(join(repo, "src/a.txt"), "utf8")).toBe("operator edit\n");
    expect(existsSync(d)).toBe(true);
  });

  test("a missing file is kept and restores nothing", () => {
    const { repo, gitDir } = mkRepo();
    const d = acDir(gitDir, "AC-1.1");
    put(join(d, "src/gone.txt.bak"), "was here\n");
    const r = run(repo, ["sweep"]);
    expect(r.code).toBe(4);
    expect(r.out).toContain("kept AC-1.1 src/gone.txt");
    expect(existsSync(join(repo, "src/gone.txt"))).toBe(false);
    expect(existsSync(d)).toBe(true);
  });

  test("restored plus kept exits 4 and keeps the directory, yet still restores the plant", () => {
    const { repo, gitDir } = mkRepo();
    const d = acDir(gitDir, "AC-1.1");
    put(join(d, "src/a.txt.bak"), "original\n");
    put(join(d, "src/a.txt.plant1"), "PLANTED\n");
    put(join(d, "src/b.txt.bak"), "b-original\n");
    writeFileSync(join(repo, "src/a.txt"), "PLANTED\n");
    writeFileSync(join(repo, "src/b.txt"), "b-edited\n");
    const r = run(repo, ["sweep"]);
    expect(r.code).toBe(4);
    expect(r.out).toContain("restored AC-1.1 src/a.txt");
    expect(r.out).toContain("kept AC-1.1 src/b.txt");
    expect(readFileSync(join(repo, "src/a.txt"), "utf8")).toBe("original\n");
    expect(existsSync(d)).toBe(true);
  });

  test("nothing to check exits 0", () => {
    const { repo } = mkRepo();
    const r = run(repo, ["sweep"]);
    expect(r.code).toBe(0);
  });

  test("sweep <AC-id> checks only the named directory", () => {
    const { repo, gitDir } = mkRepo();
    const d1 = acDir(gitDir, "AC-1.1");
    const d2 = acDir(gitDir, "AC-2.1");
    put(join(d1, "src/a.txt.bak"), "original\n");
    put(join(d2, "src/b.txt.bak"), "b-original\n");
    const r = run(repo, ["sweep", "AC-1.1"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("clean AC-1.1 src/a.txt");
    expect(r.out).not.toContain("AC-2.1");
    expect(existsSync(d1)).toBe(false);
    expect(existsSync(d2)).toBe(true);
  });
});

describe("AC-STE-939.3 legacy layout", () => {
  test("a backup stored at the file's own path (no .bak) is read: clean", () => {
    const { repo, gitDir } = mkRepo();
    const d = acDir(gitDir, "AC-1.1");
    put(join(d, "src/a.txt"), "original\n");
    const r = run(repo, ["sweep"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("clean AC-1.1 src/a.txt");
    expect(existsSync(d)).toBe(false);
  });

  test("a legacy backup with a recorded plant restores the file", () => {
    const { repo, gitDir } = mkRepo();
    const d = acDir(gitDir, "AC-1.1");
    put(join(d, "src/a.txt"), "original\n");
    put(join(d, "src/a.txt.plant1"), "PLANTED\n");
    writeFileSync(join(repo, "src/a.txt"), "PLANTED\n");
    const r = run(repo, ["sweep"]);
    expect(r.code).toBe(3);
    expect(r.out).toContain("restored AC-1.1 src/a.txt");
    expect(r.out).not.toContain("src/a.txt.plant1");
    expect(readFileSync(join(repo, "src/a.txt"), "utf8")).toBe("original\n");
  });
  // The defect check's Python bytecode prefix lives at <AC dir>/pycache (skills/tdd-implement); its
  // files are not backups, so a leftover prefix never reads as a kept legacy backup.
  test("the bytecode prefix directory pycache/ is not read as a backup", () => {
    const { repo, gitDir } = mkRepo();
    const d = acDir(gitDir, "AC-1.1");
    writeFileSync(join(repo, "src/a.txt"), "original\n");
    put(join(d, "src/a.txt.bak"), "original\n");
    put(join(d, "pycache/src/mod.cpython-312.pyc"), "bytecode");
    const r = run(repo, ["sweep"]);
    expect(r.out).not.toContain("pycache");
    expect(r.out).not.toContain("kept");
  });

  // A directory holding any `.bak` file is the new layout: only its `.bak` files are backups, so a
  // fork's own check script left beside them is debris, never a kept legacy backup (seen live on
  // AC-STE-940.2, where a stray run.sh turned a clean sweep into exit 4).
  test("beside a .bak backup, a stray non-backup file is debris, not a legacy backup", () => {
    const { repo, gitDir } = mkRepo();
    const d = acDir(gitDir, "AC-1.1");
    put(join(d, "src/a.txt.bak"), "original\n");
    put(join(d, "run.sh"), "trap 'cp x y' EXIT\n");
    const r = run(repo, ["sweep"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("clean AC-1.1 src/a.txt");
    expect(r.out).not.toContain("run.sh");
    expect(existsSync(d)).toBe(false);
  });
});

describe("AC-STE-939.4 clean", () => {
  test("removes that AC's directory and nothing else", () => {
    const { repo, gitDir } = mkRepo();
    const d1 = acDir(gitDir, "AC-1.1");
    const d2 = acDir(gitDir, "AC-2.1");
    put(join(d1, "src/a.txt.bak"), "original\n");
    put(join(d2, "src/b.txt.bak"), "b-original\n");
    const r = run(repo, ["clean", "AC-1.1"]);
    expect(r.code).toBe(0);
    expect(existsSync(d1)).toBe(false);
    expect(readdirSync(join(gitDir, "dpt-defect-check"))).toEqual(["AC-2.1"]);
    expect(readFileSync(join(repo, "src/a.txt"), "utf8")).toBe("original\n");
  });

  for (const bad of ["", "a/b", ".."]) {
    test(`refuses AC id ${JSON.stringify(bad)} with exit 2 and removes nothing`, () => {
      const { repo, gitDir } = mkRepo();
      const d = acDir(gitDir, "AC-1.1");
      put(join(d, "src/a.txt.bak"), "original\n");
      const r = run(repo, ["clean", bad]);
      expect(r.code).toBe(2);
      expect(existsSync(join(d, "src/a.txt.bak"))).toBe(true);
    });
  }
});

const read = (rel: string) => readFileSync(join(PLUGIN, rel), "utf8");

describe("AC-STE-939.5 tdd SKILL.md uses the helper", () => {
  const skill = () => read("skills/tdd/SKILL.md");

  test("runs the sweep through defect_check.ts sweep", () => {
    expect(skill()).toContain("defect_check.ts sweep");
  });

  test("names exit 3 (re-run the failing-test command, record the restore) and exit 4 (ask the operator)", () => {
    const s = skill();
    expect(s).toMatch(/(exit(s| code)?|on)\s+`?3`?[^\n]*re-?run/i);
    expect(s).toMatch(/(exit(s| code)?|on)\s+`?4`?[^\n]*ask/i);
  });

  test("holds no rm and no cmp of the backup directory", () => {
    const offending = skill()
      .split("\n")
      .filter((l) => /(^|[\s`(])(rm|cmp)\s/.test(l) && /defect-check|backup|\.plant/.test(l));
    expect(offending).toEqual([]);
  });
});

describe("AC-STE-939.6 cross-FR duplication list", () => {
  test("tdd SKILL.md lists branch changes since the merge base, minus the FR's files, at most 30, read-only", () => {
    const s = read("skills/tdd/SKILL.md");
    expect(s).toMatch(/merge[- ]base/i);
    expect(s).toMatch(/\b30\b/);
    expect(s).toMatch(/read-only/i);
    expect(s).toContain("cross-FR duplication");
  });

  for (const f of ["agents/tdd-refactorer.md", "skills/tdd-refactor/SKILL.md"]) {
    test(`${f} says read, never edit, and names the notes line`, () => {
      const s = read(f);
      expect(s).toContain("cross-FR duplication: <file>:<symbol> ~ <file>:<symbol>");
      expect(s).toMatch(/read-only/i);
      expect(s).toMatch(/never edit/i);
    });
  }
});

describe("AC-STE-939.7 refactor removals", () => {
  for (const f of ["agents/tdd-refactorer.md", "skills/tdd-refactor/SKILL.md"]) {
    test(`${f} forbids removing AC-named behaviour and lists removed: lines`, () => {
      const s = read(f);
      expect(s).toContain("removed: <file>:<symbol>");
      expect(s).toMatch(/(output|branch|call)[^\n]*(names|named)[^\n]*AC|AC[^\n]*(names|named)[^\n]*(output|branch|call)/i);
      expect(s).toMatch(/status: failed/);
    });
  }
});

describe("AC-STE-939.8 removed: lines audited", () => {
  test("tdd SKILL.md passes the removed: lines to tdd-spec-review", () => {
    const s = read("skills/tdd/SKILL.md");
    expect(s).toMatch(/removed:[^\n]*(spec-review|spec-reviewer)|(spec-review|spec-reviewer)[^\n]*removed:/);
  });

  for (const f of ["agents/tdd-spec-reviewer.md", "skills/tdd-spec-review/SKILL.md"]) {
    test(`${f} classifies a removed AC behaviour as Missing with an advisory finding`, () => {
      const s = read(f);
      expect(s).toContain("removed:");
      expect(s).toMatch(/removed:[\s\S]{0,400}Missing|Missing[\s\S]{0,400}removed:/);
      expect(s).toMatch(/removed:[\s\S]{0,600}advisory_findings|advisory_findings[\s\S]{0,600}removed:/);
    });
  }
});

describe("AC-STE-939.9 amended pins", () => {
  test("the tdd digest pin carries an Amended by AC-STE-939.9 note with a negative control", () => {
    const s = read("tests/m_7bc805-ste-715-skill-freeze.test.ts");
    expect(s).toContain("Amended by AC-STE-939.9");
    const i = s.indexOf("Amended by AC-STE-939.9");
    expect(s.slice(i, i + 1500)).toMatch(/negative control/i);
  });
});

// Review r2 of dpt#207, finding 3: the pycache case above sat beside a `.bak`, whose filter already
// ignores a `.pyc`, so deleting the pycache skip left every test green. These two cases reach it.
describe("AC-STE-939.3 the pycache prefix is skipped where the skip is the only guard (review r2)", () => {
  test("in a legacy-layout directory (no .bak), a pycache file is not read as a backup", () => {
    const { repo, gitDir } = mkRepo();
    const d = acDir(gitDir, "AC-1.1");
    put(join(d, "src/a.txt"), "original\n");
    put(join(d, "pycache/src/mod.cpython-312.pyc"), "bytecode");
    const r = run(repo, ["sweep"]);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("clean AC-1.1 src/a.txt");
    expect(r.out).not.toContain("pycache");
  });

  test("a .bak inside pycache/ is not read as a backup", () => {
    const { repo, gitDir } = mkRepo();
    const d = acDir(gitDir, "AC-1.1");
    put(join(d, "src/a.txt.bak"), "original\n");
    put(join(d, "pycache/src/mod.py.bak"), "not a backup");
    const r = run(repo, ["sweep"]);
    expect(r.code, r.out).toBe(0);
    expect(r.out).not.toContain("pycache");
  });
});

// Review r2 of dpt#207, finding 4: "." passed the AC-id check, so `clean .` removed every AC's
// backups and `sweep .` reported all clean. Only an AC-id shape is accepted now.
describe("AC-STE-939.1 / .4 only an AC-id shape is accepted (review r2)", () => {
  for (const bad of [".", "..", "-x", ".hidden", "a b", "a..b"]) {
    test(`clean ${JSON.stringify(bad)} refuses and leaves every AC's backups`, () => {
      const { repo, gitDir } = mkRepo();
      put(join(acDir(gitDir, "AC-1.1"), "src/a.txt.bak"), "original\n");
      put(join(acDir(gitDir, "AC-2.1"), "src/b.txt.bak"), "b-original\n");
      const r = run(repo, ["clean", bad]);
      expect(r.code).toBe(2);
      expect(r.err).toContain("Refusing:");
      expect(r.err).toContain("Remedy:");
      expect(readdirSync(join(gitDir, "dpt-defect-check")).sort()).toEqual(["AC-1.1", "AC-2.1"]);
    });

    test(`sweep ${JSON.stringify(bad)} and path ${JSON.stringify(bad)} refuse with exit 2`, () => {
      const { repo, gitDir } = mkRepo();
      put(join(acDir(gitDir, "AC-1.1"), "src/a.txt.bak"), "original\n");
      writeFileSync(join(repo, "src/a.txt"), "changed\n");
      const s = run(repo, ["sweep", bad]);
      expect(s.code).toBe(2);
      expect(s.err).toContain("Refusing:");
      expect(s.err).toContain("Remedy:");
      expect(s.err).toContain("Context:");
      expect(run(repo, ["path", bad, "src/a.txt"]).code).toBe(2);
    });
  }

  test("an ordinary AC id still works", () => {
    const { repo } = mkRepo();
    expect(run(repo, ["path", "AC-STE-939.1", "src/a.txt"]).code).toBe(0);
  });
});

// Review r2 of dpt#207, finding 5: one unreadable entry (a dangling symlink in the base) aborted
// the whole sweep with exit 2, so later AC directories went unchecked; the orchestrator had no
// instruction for exit 2 at all.
describe("AC-STE-939.2 / .5 an unreadable entry is named, and the sweep goes on (review r2)", () => {
  test("a dangling symlink in the base is kept by name; a later AC is still restored", () => {
    const { repo, gitDir } = mkRepo();
    mkdirSync(join(gitDir, "dpt-defect-check"), { recursive: true });
    symlinkSync(join(gitDir, "no-such-dir"), join(gitDir, "dpt-defect-check", "AC-0.1"));
    const d = acDir(gitDir, "AC-1.1");
    put(join(d, "src/a.txt.bak"), "original\n");
    put(join(d, "src/a.txt.plant1"), "PLANTED\n");
    writeFileSync(join(repo, "src/a.txt"), "PLANTED\n");
    const r = run(repo, ["sweep"]);
    expect(r.code, r.err).toBe(4);
    expect(r.out).toMatch(/kept AC-0\.1 .*not readable/);
    expect(r.out).toContain("restored AC-1.1 src/a.txt");
    expect(readFileSync(join(repo, "src/a.txt"), "utf8")).toBe("original\n");
  });

  test("tdd SKILL.md says what exit 2 means and what to do", () => {
    const s = read("skills/tdd/SKILL.md");
    expect(s).toMatch(/\*\*On exit 2\*\*/);
    const line = s.split("\n").find((l) => l.includes("**On exit 2**")) ?? "";
    expect(line).toMatch(/refused|Refusing/);
    expect(line).toMatch(/stop/i);
  });
});

// Review r3 of dpt#207 (nit 7): `path` gave a backup path to files inside the git dir. A plant
// there would edit git's own state, so any path inside the git dir is refused: `.git/...` in a
// primary checkout, the `.git` gitfile of a linked worktree, and anything under the dir it names.
describe("AC-STE-939.1 path refuses anything inside the git dir (review r3)", () => {
  test("a file under .git/ in a primary checkout is refused, nothing written", () => {
    const { repo, gitDir } = mkRepo();
    const r = run(repo, ["path", "AC-1.1", ".git/config"]);
    expect(r.code).toBe(2);
    expect(r.err).toContain("Refusing:");
    expect(r.out).toBe("");
    expect(existsSync(join(gitDir, "dpt-defect-check"))).toBe(false);
  });

  test("in a linked worktree, the .git gitfile and a file under its git dir are refused", () => {
    const { repo } = mkRepo();
    sh(repo, ["git", "-c", "user.email=t@t", "-c", "user.name=t", "add", "-A"]);
    sh(repo, ["git", "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "init"]);
    const wt = join(repo, "linked");
    sh(repo, ["git", "worktree", "add", "-q", wt, "HEAD"]);
    const wtGitDir = sh(wt, ["git", "rev-parse", "--absolute-git-dir"]);
    expect(run(wt, ["path", "AC-1.1", ".git"]).code).toBe(2);
    expect(run(wt, ["path", "AC-1.1", join(wtGitDir, "HEAD")]).code).toBe(2);
    expect(run(wt, ["path", "AC-1.1", "src/a.txt"]).code).toBe(0);
  });

  test("from a subdirectory, a path into .git is still refused", () => {
    const { repo } = mkRepo();
    expect(run(join(repo, "src"), ["path", "AC-1.1", "../.git/config"]).code).toBe(2);
    expect(run(join(repo, "src"), ["path", "AC-1.1", "a.txt"]).code).toBe(0);
  });

  test("an ordinary file whose name starts with .git is still accepted", () => {
    const { repo } = mkRepo();
    writeFileSync(join(repo, ".gitignore"), "x\n");
    expect(run(repo, ["path", "AC-1.1", ".gitignore"]).code).toBe(0);
  });
});

// Review r4 of dpt#207 (follow-up B): the git-dir refusal covered only the top-level `.git`, so a
// nested repository's `n/.git/config` and a submodule's `m/.git` gitfile still got backup paths.
describe("AC-STE-939.1 path refuses any path with a .git segment (review r4)", () => {
  for (const bad of ["n/.git/config", "m/.git", "N/.GIT/config", "deep/a/.Git/HEAD"]) {
    test(`${bad} is refused`, () => {
      const { repo } = mkRepo();
      put(join(repo, bad), "x\n");
      const r = run(repo, ["path", "AC-1.1", bad]);
      expect(r.code, r.out).toBe(2);
      expect(r.err).toContain("Refusing:");
    });
  }
  for (const ok of ["src/.gitkeep", "src/a.git", "docs/.github/x.yml"]) {
    test(`${ok} is still accepted`, () => {
      const { repo } = mkRepo();
      put(join(repo, ok), "x\n");
      expect(run(repo, ["path", "AC-1.1", ok]).code).toBe(0);
    });
  }
});

// Review r4 of dpt#207 (follow-up C): an entry in the base whose name is not AC-shaped (a dangling
// "-junk" link, say) was kept on every run, so every sweep exited 4, and `clean` refused its name.
// Such an entry is not one of ours: the sweep names it as skipped and it does not move the exit code.
describe("AC-STE-939.2 an entry that is not AC-shaped is skipped, not kept (review r4)", () => {
  test("a dangling '-junk' link is reported as skipped and the sweep exits 0", () => {
    const { repo, gitDir } = mkRepo();
    mkdirSync(join(gitDir, "dpt-defect-check"), { recursive: true });
    symlinkSync(join(gitDir, "no-such-dir"), join(gitDir, "dpt-defect-check", "-junk"));
    const r = run(repo, ["sweep"]);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("skipped -junk (not an AC directory)");
    expect(r.out).not.toContain("kept");
  });

  test("a dangling AC-shaped link is still kept, and `clean` removes it", () => {
    const { repo, gitDir } = mkRepo();
    mkdirSync(join(gitDir, "dpt-defect-check"), { recursive: true });
    symlinkSync(join(gitDir, "no-such-dir"), join(gitDir, "dpt-defect-check", "AC-0.1"));
    expect(run(repo, ["sweep"]).code).toBe(4);
    expect(run(repo, ["clean", "AC-0.1"]).code).toBe(0);
    expect(run(repo, ["sweep"]).code).toBe(0);
  });
});
