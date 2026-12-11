// STE-897 and STE-918: Python bytecode and the defect check. Covers AC-STE-897.5 (superseded by AC-STE-918.2).

import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// AC-STE-918.2 (supersedes AC-STE-897.5): the defect check's recipe, followed
// on a scratch Python module in a scratch git repository. Python reuses cached
// bytecode when the source's size and the second of its last change match. The
// plants below are the same size as the original and carry its exact mtime
// (`touch -r` + `cp -p`), so the same-second case is forced rather than raced.
//
// The export line is taken from the skill's step 5, not restated here: the
// first backticked `export PYTHONDONTWRITEBYTECODE=1 …` span, with `<git-dir>`
// and `<AC-id>` filled in. The check's body removes nothing — no `rm` of any
// `.pyc` — so a skill whose export line does not keep Python off the source
// tree's stale cache leaves the second plant GREEN.

const PLUGIN = join(import.meta.dir, "..");
const SKILL = readFileSync(join(PLUGIN, "skills/tdd-implement/SKILL.md"), "utf8");
const STEP5 = (() => {
  const start = SKILL.indexOf("5. **Defect check**");
  const end = SKILL.indexOf("6. **Emit**", start);
  return start >= 0 && end > start ? SKILL.slice(start, end) : "";
})();
const SKILL_EXPORT_LINE = (STEP5.match(/`(export PYTHONDONTWRITEBYTECODE=1[^`]*)`/) ?? [])[1] ?? "";

const PYTHON = Bun.which("python3");
const SKIP_LABEL = PYTHON ? "" : " [skipped: python3 not found on PATH]";

const AC_ID = "AC-STE-918.2";
const ORIGINAL = "def add(a, b):\n    return a + b\n";
const PLANT1 = "def add(a, b):\n    return b + a\n"; // equivalent mutant: GREEN
const PLANT2 = "def add(a, b):\n    return a - b\n"; // real bug: must be RED
const RUN = `python3 -c 'import mod, sys; sys.exit(0 if mod.add(2, 3) == 5 else 1)'`;

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** A clean env: no inherited bytecode switches from the runner's shell. */
function cleanEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue;
    if (k === "PYTHONDONTWRITEBYTECODE" || k === "PYTHONPYCACHEPREFIX") continue;
    env[k] = v;
  }
  return env;
}

function sh(cwd: string, script: string): { code: number; out: string } {
  const r = Bun.spawnSync(["bash", "-c", script], { cwd, env: cleanEnv(), stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode ?? -1, out: r.stdout.toString() + r.stderr.toString() };
}

/**
 * Scratch git repo with a module, one GREEN run outside the check (writes
 * bytecode into the source tree's __pycache__), plants pinned to its mtime.
 */
function scratch(): { dir: string; gitDir: string } {
  const dir = mkdtempSync(join(tmpdir(), "ste-918-"));
  dirs.push(dir);
  const init = sh(dir, "git init -q && git rev-parse --absolute-git-dir");
  expect(init.code).toBe(0);
  const gitDir = init.out.trim();
  writeFileSync(join(dir, "mod.py"), ORIGINAL);
  const first = sh(dir, RUN);
  expect(first.code).toBe(0);
  mkdirSync(join(dir, ".bak"));
  writeFileSync(join(dir, ".bak/mod.py"), ORIGINAL);
  writeFileSync(join(dir, ".bak/mod.py.plant1"), PLANT1);
  writeFileSync(join(dir, ".bak/mod.py.plant2"), PLANT2);
  const pin = sh(dir, "touch -r mod.py .bak/mod.py .bak/mod.py.plant1 .bak/mod.py.plant2");
  expect(pin.code).toBe(0);
  return { dir, gitDir };
}

/** The check's bash -c body: the first line is `firstLine`; no cache removal anywhere. */
function checkScript(firstLine: string): string {
  return [
    firstLine,
    `trap 'cp -p .bak/mod.py mod.py' EXIT`,
    `cp -p .bak/mod.py.plant1 mod.py`,
    `${RUN}; echo "plant1=$?"`,
    `cp -p .bak/mod.py.plant2 mod.py`,
    `${RUN}; echo "plant2=$?"`,
    `cp -p .bak/mod.py mod.py`,
    `${RUN}; echo "restore=$?"`,
  ].join("\n");
}

function runCheck(dir: string, firstLine: string) {
  // Single-quoted, so the outer shell neither joins the body's lines nor expands its `$?`.
  const r = sh(dir, `bash -c '${checkScript(firstLine).replace(/'/g, `'\\''`)}'`);
  const status = (k: string) => Number((r.out.match(new RegExp(`${k}=(\\d+)`)) ?? [])[1] ?? NaN);
  return { plant2: status("plant2"), restore: status("restore"), out: r.out };
}

/** The skill's export line with its placeholders filled for this scratch repo. */
function filledExportLine(gitDir: string): string {
  const line = SKILL_EXPORT_LINE.replaceAll("<git-dir>", gitDir).replaceAll("<AC-id>", AC_ID);
  expect(line).not.toContain("<");
  return line;
}

describe("AC-STE-918.2: the defect check's recipe on a same-second, same-size Python plant", () => {
  test("the skill's step 5 carries an export line that sets PYTHONPYCACHEPREFIX", () => {
    expect(SKILL_EXPORT_LINE).toContain("PYTHONPYCACHEPREFIX=");
  });

  test.skipIf(!PYTHON)(
    "control: with no environment set, stale bytecode hides the second plant" + SKIP_LABEL,
    () => {
      const { dir } = scratch();
      const r = runCheck(dir, ":");
      expect(r.plant2).toBe(0);
    },
  );

  test.skipIf(!PYTHON)(
    "following the skill's export line verbatim, the second plant goes RED with no removal" + SKIP_LABEL,
    () => {
      const { dir, gitDir } = scratch();
      const r = runCheck(dir, filledExportLine(gitDir));
      expect(r.plant2).toBe(1);
    },
  );

  test.skipIf(!PYTHON)(
    "following the skill's export line verbatim, the restore runs GREEN" + SKIP_LABEL,
    () => {
      const { dir, gitDir } = scratch();
      const r = runCheck(dir, filledExportLine(gitDir));
      expect(r.restore).toBe(0);
    },
  );

  test.skipIf(!PYTHON)(
    "following the skill's export line verbatim, the prefix directory stays absent and the source cache stays" +
      SKIP_LABEL,
    () => {
      const { dir, gitDir } = scratch();
      const before = readdirSync(join(dir, "__pycache__")).filter((f) => f.startsWith("mod.") && f.endsWith(".pyc"));
      expect(before.length).toBe(1);
      runCheck(dir, filledExportLine(gitDir));
      expect(existsSync(join(gitDir, "dpt-defect-check", AC_ID, "pycache"))).toBe(false);
      const after = readdirSync(join(dir, "__pycache__")).filter((f) => f.startsWith("mod.") && f.endsWith(".pyc"));
      expect(after).toEqual(before);
    },
  );
});
