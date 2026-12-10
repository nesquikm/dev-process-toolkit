// Defect-check helper (STE-939): `path <AC-id> <file>` prints the backup and plant paths.
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, basename } from "node:path";
import { nfr10Message } from "./dpt_version";

// Review r8b of dpt#207 (STE-940): git runs with no GIT_* variable from the caller. A GIT_INDEX_FILE,
// GIT_DIR or GIT_WORK_TREE meant for the main checkout would otherwise point the helper's git at it,
// and `scratch add` overwrote the main index that way.
function gitEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("GIT_")) env[k] = v;
  return env;
}

function git(args: string[]): string {
  const r = Bun.spawnSync(["git", ...args], { stdout: "pipe", stderr: "pipe", env: gitEnv() });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed`);
  return new TextDecoder().decode(r.stdout).trim();
}

function real(p: string): string {
  const abs = resolve(p);
  if (existsSync(abs)) return realpathSync(abs);
  return join(real(dirname(abs)), basename(abs));
}

function checkoutRoot(): string {
  return realpathSync(git(["rev-parse", "--show-toplevel"]));
}

function defectBase(): string {
  return join(realpathSync(git(["rev-parse", "--absolute-git-dir"])), "dpt-defect-check");
}

// An AC id names one directory under the base: a letter or digit first, then letters, digits, `.`,
// `_` or `-`, and never `..`. So `.`, `..`, a path and an option-looking word are all refused.
function isAcId(acId: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(acId) && !acId.includes("..");
}

function checkAcId(acId: string): void {
  if (!isAcId(acId)) throw new Error(`invalid AC id: ${JSON.stringify(acId)}`);
}

export function cleanAc(acId: string): void {
  checkAcId(acId);
  rmSync(join(defectBase(), acId), { recursive: true, force: true });
}

export function defectCheckPaths(acId: string, file: string): { backup: string; plant1: string; plant2: string } {
  checkAcId(acId);
  const root = checkoutRoot();
  const abs = real(file);
  const rel = relative(root, abs);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) throw new Error(`file outside the checkout: ${file}`);
  // A plant inside git's own state would edit the repository, not the source: refuse `.git` (a
  // primary checkout's directory or a linked worktree's gitfile) and anything under the git dir or
  // the common git dir, wherever they live (review r3 of dpt#207).
  const within = (dir: string) => abs === dir || abs.startsWith(`${dir}/`);
  const gitDirs = [git(["rev-parse", "--absolute-git-dir"]), git(["rev-parse", "--path-format=absolute", "--git-common-dir"])].map(real);
  // Any `.git` segment, in any letter case, is git's own state: a nested repository's `n/.git/...`
  // or a submodule's `m/.git` gitfile as much as the top-level one (review r4 of dpt#207).
  const gitSegment = rel.split(/[\\/]/).some((seg) => seg.toLowerCase() === ".git");
  if (gitSegment || gitDirs.some(within)) throw new Error(`file inside a git dir: ${file}`);
  const base = join(defectBase(), acId, rel);
  return { backup: `${base}.bak`, plant1: `${base}.plant1`, plant2: `${base}.plant2` };
}

function backupsIn(dir: string, sub = ""): string[] {
  const out: string[] = [];
  for (const e of readdirSync(join(dir, sub), { withFileTypes: true })) {
    const rel = join(sub, e.name);
    if (e.isDirectory()) {
      if (sub === "" && e.name === "pycache") continue;
      out.push(...backupsIn(dir, rel));
    } else if (!/\.plant[12]$/.test(e.name)) out.push(rel);
  }
  return out;
}

function sameBytes(a: string, b: string): boolean {
  return existsSync(a) && existsSync(b) && readFileSync(a).equals(readFileSync(b));
}

// Exit code: 0 clean/nothing, 3 restored and none kept, 4 at least one kept.
export function sweep(acId?: string): number {
  if (acId !== undefined) checkAcId(acId);
  const root = checkoutRoot();
  const base = defectBase();
  if (!existsSync(base)) return 0;
  let restored = 0;
  let kept = 0;
  for (const ac of readdirSync(base).sort()) {
    if (acId !== undefined && ac !== acId) continue;
    // A name no AC id can have was not written by this helper: name it, leave it, and keep it out
    // of the exit code, so it cannot turn every later sweep into exit 4 (review r4 of dpt#207).
    if (!isAcId(ac)) {
      console.log(`skipped ${ac} (not an AC directory)`);
      continue;
    }
    const dir = join(base, ac);
    let found: string[];
    try {
      if (!statSync(dir).isDirectory()) continue;
      found = backupsIn(dir);
    } catch (e) {
      // An entry that cannot be read (a dangling symlink, no permission) is named and kept, and the
      // sweep goes on to the other AC directories instead of stopping at the first one.
      kept++;
      console.log(`kept ${ac} (not readable: ${(e as Error).message})`);
      continue;
    }
    let dirKept = false;
    // A directory holding any `.bak` file uses the current layout: only its `.bak` files are backups,
    // and anything else in it (a fork's own check script) is debris. Only a directory with no `.bak`
    // at all is read in the layout from before STE-939, where the backup sits at the file's own path.
    const current = found.filter((f) => f.endsWith(".bak"));
    for (const bakRel of current.length > 0 ? current : found) {
      const rel = bakRel.endsWith(".bak") ? bakRel.slice(0, -4) : bakRel;
      const bak = join(dir, bakRel);
      const file = join(root, rel);
      if (sameBytes(bak, file)) {
        console.log(`clean ${ac} ${rel}`);
      } else if ([".plant1", ".plant2"].some((x) => sameBytes(join(dir, rel + x), file))) {
        copyFileSync(bak, file);
        restored++;
        console.log(`restored ${ac} ${rel}`);
      } else {
        kept++;
        dirKept = true;
        console.log(`kept ${ac} ${rel}`);
        const d = Bun.spawnSync(["diff", "-u", bak, existsSync(file) ? file : "/dev/null"], { stdout: "pipe", stderr: "pipe" });
        console.log(new TextDecoder().decode(d.stdout));
      }
    }
    if (!dirKept) rmSync(dir, { recursive: true, force: true });
  }
  return kept > 0 ? 4 : restored > 0 ? 3 : 0;
}

// Review r5 of dpt#207 (STE-940): the scratch worktree a fork uses to read an old version belongs
// to this helper, so a fork never types `rm -rf` or a `git worktree` path. The name is id-shaped;
// the directory is `<git-dir>/dpt-scratch/<name>`, built here and checked to sit directly under a
// real (non-symlink) dpt-scratch; git runs from argv, never a shell.
const SCRATCH_ATTEMPTS = 20;
const SCRATCH_SETTLE_MS = 100;

function gitArgv(args: string[]): { code: number | null; err: string } {
  const r = Bun.spawnSync(["git", ...args], { stdout: "pipe", stderr: "pipe", env: gitEnv() });
  return { code: r.exitCode, err: new TextDecoder().decode(r.stderr).trim() };
}

function isSymlink(p: string): boolean {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

function scratchPath(name: string, create: boolean): string {
  checkAcId(name);
  const gitDir = realpathSync(git(["rev-parse", "--absolute-git-dir"]));
  const base = join(gitDir, "dpt-scratch");
  if (isSymlink(base)) throw new Error(`${base} is a symlink; the scratch tree must sit in the git dir itself`);
  if (create) mkdirSync(base, { recursive: true });
  if (existsSync(base) && realpathSync(base) !== base) throw new Error(`${base} does not resolve to itself`);
  const dir = join(base, name);
  if (isSymlink(dir)) throw new Error(`${dir} is a symlink; refusing to clear or add through it`);
  if (dirname(dir) !== base) throw new Error(`${dir} is not directly under ${base}`);
  return dir;
}

function present(dir: string): boolean {
  try {
    lstatSync(dir);
    return true;
  } catch {
    return false;
  }
}

/**
 * Remove the scratch tree and its registration, whatever a killed run left: a live worktree, a
 * locked one, a registration with no directory, or a plain directory. The checkout child of a killed
 * `add` can outlive it and keep writing, so after each pass the directory must stay gone for a
 * settle interval; the passes are bounded (review r5 nit).
 */
export function scratchClear(name: string): string {
  const dir = scratchPath(name, false);
  for (let attempt = 1; attempt <= SCRATCH_ATTEMPTS; attempt++) {
    gitArgv(["worktree", "remove", "-f", "-f", dir]);
    if (present(dir)) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // a writer raced the delete; the next pass retries
      }
    }
    // Prunes the repository's stale entries; locked and initializing ones are kept. A fork may not
    // run `git worktree prune` itself (the pre-fork-git-guard refuses it); this helper does it for the fork.
    gitArgv(["worktree", "prune"]);
    Bun.sleepSync(SCRATCH_SETTLE_MS);
    if (!present(dir)) return dir;
  }
  throw new Error(`${dir} kept coming back after ${SCRATCH_ATTEMPTS} passes; something is still writing into it`);
}

export function scratchAdd(name: string, rev = "HEAD"): string {
  // Review r6: a <rev> is never an option (`-Bother-wip` reset a branch, `--orphan` made one), and
  // the tree is added detached, after `--`, so no branch is made or moved.
  if (rev === "" || rev.startsWith("-")) throw new Error(`the <rev> ${JSON.stringify(rev)} is option-shaped; give a commit, a tag or a branch name`);
  scratchPath(name, true);
  const dir = scratchClear(name);
  const r = gitArgv(["worktree", "add", "-f", "-f", "--detach", "--", dir, rev]);
  if (r.code !== 0) throw new Error(`git worktree add failed: ${r.err}`);
  return dir;
}

if (import.meta.main) {
  const [cmd, ...rest] = process.argv.slice(2);
  try {
    if (cmd === "path" && rest.length === 2) {
      const p = defectCheckPaths(rest[0] as string, rest[1] as string);
      console.log(`backup=${p.backup}\nplant1=${p.plant1}\nplant2=${p.plant2}`);
    } else if (cmd === "sweep" && rest.length <= 1) {
      process.exit(sweep(rest[0]));
    } else if (cmd === "clean" && rest.length === 1) {
      cleanAc(rest[0] as string);
    } else if (cmd === "scratch" && rest[0] === "clear" && rest.length === 2) {
      console.log(`cleared ${scratchClear(rest[1] as string)}`);
    } else if (cmd === "scratch" && rest[0] === "add" && (rest.length === 2 || rest.length === 3)) {
      console.log(`scratch=${scratchAdd(rest[1] as string, rest[2] ?? "HEAD")}`);
    } else {
      throw new Error("usage: defect_check.ts path <AC-id> <file> | sweep [<AC-id>] | clean <AC-id> | scratch add <name> [<rev>] | scratch clear <name>");
    }
  } catch (e) {
    // NFR-10 shape: verdict, remedy, context. Exit 2 changed nothing the helper did not print.
    console.error(
      nfr10Message(
        `Refusing: ${(e as Error).message}`,
        "give an id (a letter or digit first, then letters, digits, `.`, `_` or `-`) and a file inside the checkout: " +
          "`path <AC-id> <file>`, `sweep [<AC-id>]`, `clean <AC-id>`, `scratch add <role>-<id> [<rev>]` or `scratch clear <role>-<id>`.",
        `helper=defect_check, command=${cmd ?? "(none)"}`,
      ),
    );
    process.exit(2);
  }
}
