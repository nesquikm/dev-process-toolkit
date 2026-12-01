import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// AC-STE-897.5: the defect check's recipe, followed on a scratch Python module.
// Python reuses cached bytecode when the source's size and the second of its
// last change match. The plants below are the same size as the original and
// carry its exact mtime (`touch -r` + `cp -p`), so the same-second case is
// forced rather than raced.
//
// The recipe is taken from the skill's step 5, not restated here: the export
// runs only when step 5 instructs it, and the cache removal runs after every
// copy into place (the trap's restore included) only when step 5 instructs it.
// A skill that drops the recipe leaves the second plant GREEN on stale bytecode.

const PLUGIN = join(import.meta.dir, "..");
const SKILL = readFileSync(join(PLUGIN, "skills/tdd-implement/SKILL.md"), "utf8");
const STEP5 = (() => {
  const start = SKILL.indexOf("5. **Defect check**");
  const end = SKILL.indexOf("6. **Emit**", start);
  return start >= 0 && end > start ? SKILL.slice(start, end) : "";
})();

const PYTHON = Bun.which("python3");
const SKIP_LABEL = PYTHON ? "" : " [skipped: python3 not found on PATH]";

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

/** Scratch module, one GREEN run outside the check (writes bytecode), plants pinned to its mtime. */
function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), "ste-897-"));
  dirs.push(dir);
  writeFileSync(join(dir, "mod.py"), ORIGINAL);
  const first = sh(dir, RUN);
  expect(first.code).toBe(0);
  mkdirSync(join(dir, ".bak"));
  writeFileSync(join(dir, ".bak/mod.py"), ORIGINAL);
  writeFileSync(join(dir, ".bak/mod.py.plant1"), PLANT1);
  writeFileSync(join(dir, ".bak/mod.py.plant2"), PLANT2);
  const pin = sh(dir, "touch -r mod.py .bak/mod.py .bak/mod.py.plant1 .bak/mod.py.plant2");
  expect(pin.code).toBe(0);
  return dir;
}

/** The check's bash -c body, built from what step 5 instructs. */
function checkScript(opts: { exportEnv: boolean; removeCache: boolean }): string {
  const rm = opts.removeCache ? "; rm -f __pycache__/mod.*.pyc" : "";
  return [
    opts.exportEnv ? "export PYTHONDONTWRITEBYTECODE=1" : ":",
    `trap 'cp -p .bak/mod.py mod.py${rm}' EXIT`,
    `cp -p .bak/mod.py.plant1 mod.py${rm}`,
    `${RUN}; echo "plant1=$?"`,
    `cp -p .bak/mod.py.plant2 mod.py${rm}`,
    `${RUN}; echo "plant2=$?"`,
    `cp -p .bak/mod.py mod.py${rm}`,
    `${RUN}; echo "restore=$?"`,
  ].join("\n");
}

function runCheck(dir: string, opts: { exportEnv: boolean; removeCache: boolean }) {
  // Single-quoted, so the outer shell neither joins the body's lines nor expands its `$?`.
  const r = sh(dir, `bash -c '${checkScript(opts).replace(/'/g, `'\\''`)}'`);
  const status = (k: string) => Number((r.out.match(new RegExp(`${k}=(\\d+)`)) ?? [])[1] ?? NaN);
  return { plant2: status("plant2"), restore: status("restore"), out: r.out };
}

describe("AC-STE-897.5: the defect check's recipe on a same-second, same-size Python plant", () => {
  test.skipIf(!PYTHON)(
    "control: without the recipe, stale bytecode hides the second plant" + SKIP_LABEL,
    () => {
      const dir = scratch();
      const r = runCheck(dir, { exportEnv: false, removeCache: false });
      expect(r.plant2).toBe(0);
    },
  );

  test.skipIf(!PYTHON)(
    "following step 5's recipe, the second plant goes RED and the restore GREEN" + SKIP_LABEL,
    () => {
      const dir = scratch();
      const r = runCheck(dir, {
        exportEnv: STEP5.includes("export PYTHONDONTWRITEBYTECODE=1"),
        removeCache: STEP5.includes("__pycache__/<stem>.*.pyc"),
      });
      expect(r.plant2).toBe(1);
      expect(r.restore).toBe(0);
    },
  );
});
