// Gate-root dependency check (STE-965): the root package.json's devDependencies
// must be installed before any test runs. Reads files only; imports nothing.
import { chmodSync, existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

export interface DependencyReport {
  missing: string[];
  warnings: string[];
  skipped: boolean;
}

export function missingDependencies(preloadDir: string): DependencyReport {
  const root = resolve(preloadDir, "..", "..", "..");
  const skipped = { missing: [], warnings: [], skipped: true } as DependencyReport;
  let pkg: { name?: unknown; devDependencies?: Record<string, string> };
  try {
    pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  } catch {
    return skipped;
  }
  if (!pkg || pkg.name !== "dev-process-toolkit") return skipped;
  const missing: string[] = [];
  const warnings: string[] = [];
  for (const [name, range] of Object.entries(pkg.devDependencies ?? {})) {
    let found = false;
    for (let dir = resolve(preloadDir); ; dir = dirname(dir)) {
      const manifest = join(dir, "node_modules", name, "package.json");
      if (existsSync(manifest)) {
        found = true;
        try {
          const version = JSON.parse(readFileSync(manifest, "utf8")).version;
          if (typeof version === "string" && !Bun.semver.satisfies(version, range)) {
            warnings.push(`Warning: ${name} at ${manifest} is version ${version}, outside the range ${range} in package.json`);
          }
        } catch {}
        break;
      }
      if (dirname(dir) === dir) break;
    }
    if (!found) missing.push(name);
  }
  return { missing, warnings, skipped: false };
}

// Per-run scratch root (STE-965): a top-level run creates one dpt-run-<pid>-<random>
// folder under its os.tmpdir() and points TMPDIR and DPT_SUITE_TMP_ROOT at it; a
// nested run whose tmpdir is already that root reuses it. When the root cannot be
// made (a missing or read-only TMPDIR), it returns null with one line in `warn`
// and the run goes on under the TMPDIR it was given.
export function ensureSuiteTmpRoot(warn: (line: string) => void = () => {}): string | null {
  const existing = process.env.DPT_SUITE_TMP_ROOT;
  if (existing) {
    try {
      if (realpathSync(tmpdir()) === realpathSync(existing)) return existing;
    } catch {}
  }
  let root: string;
  try {
    root = mkdtempSync(join(tmpdir(), `dpt-run-${process.pid}-`));
  } catch (e) {
    const why = (e instanceof Error ? e.message : String(e)).replace(/[\r\n]+/g, " ");
    warn(`No run root for this test run (STE-965) under ${tmpdir()}: ${why}; tests use that TMPDIR as given.`);
    return null;
  }
  try {
    writeFileSync(join(root, RUN_ROOT_MARKER), `run root of pid ${process.pid}\n`);
  } catch {}
  process.env.TMPDIR = root;
  process.env.DPT_SUITE_TMP_ROOT = root;
  return root;
}

// Remove a run root (STE-965). Returns null on success, else a one-line message.
function restoreWrite(dir: string): void {
  try {
    const st = lstatSync(dir);
    if (!st.isDirectory()) return;
    chmodSync(dir, st.mode | 0o700);
    for (const name of readdirSync(dir)) restoreWrite(join(dir, name));
  } catch {}
}

export function removeRoot(dir: string): string | null {
  try {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {}
    if (existsSync(dir)) {
      restoreWrite(dir);
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {}
    }
    if (existsSync(dir)) return `Could not remove run root ${dir}`.replace(/[\r\n]+/g, " ");
    return null;
  } catch {
    return `Could not remove run root ${dir}`.replace(/[\r\n]+/g, " ");
  }
}

/** Written into every run root at creation; the sweep removes no folder without it (STE-965). */
export const RUN_ROOT_MARKER = ".dpt-run-root";
/** mkdtemp's exact shape for a run root: the prefix, a pid, a dash and six random letters or digits. */
const RUN_ROOT_NAME = /^dpt-run-(\d+)-[A-Za-z0-9]{6}$/;

// Sweep stale run roots (STE-965): remove run-root folders (exact name shape AND the marker file)
// under `tmp` whose pid is gone
// and that this user owns: on a temp dir shared across users or pid namespaces, another
// user's live root can look dead from here, so it is never touched.
export function defaultProbe(pid: number): boolean | "eperm" {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code;
    return code === "EPERM" ? "eperm" : code === "ESRCH" ? false : true;
  }
}

export function sweepStaleRoots(
  tmp: string,
  alive: (pid: number) => boolean | "eperm" = defaultProbe,
  uid: number | undefined = process.getuid?.(),
): string[] {
  const lines: string[] = [];
  try {
    for (const name of readdirSync(tmp)) {
      try {
        const m = RUN_ROOT_NAME.exec(name);
        if (!m) continue;
        const pid = Number(m[1]);
        if (pid === process.pid) continue;
        const dir = join(tmp, name);
        const st = lstatSync(dir);
        if (!st.isDirectory()) continue;
        if (uid !== undefined && st.uid !== uid) continue;
        // No marker, no delete: a person's folder can carry a run root's name, never its marker.
        try {
          if (!lstatSync(join(dir, RUN_ROOT_MARKER)).isFile()) continue;
        } catch {
          continue;
        }
        if (alive(pid) !== false) continue;
        const line = removeRoot(dir);
        if (line) lines.push(line);
      } catch {}
    }
  } catch {}
  return lines;
}
