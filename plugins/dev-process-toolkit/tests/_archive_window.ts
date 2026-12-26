// STE-847 / STE-962 — the archived, unshipped copy of a checkout (shared by the 847 and 962 suites).
import { spawnSync } from "node:child_process";
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { archiveFRWithFlip } from "../adapters/_shared/src/archive_fr";
import { repairArchivedPlanLinks, rewriteArchiveLinks } from "../adapters/_shared/src/spec_archive/rewrite_links";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const REPO_ROOT = join(PLUGIN_ROOT, "..", "..");
const PLUGIN_REL = join("plugins", "dev-process-toolkit");

/** A long-shipped milestone, so removing its stamp leaves the release surfaces agreeing. */
export const WINDOW_PLAN = "M_870603";
export const ARCHIVED_AT = "2026-11-14T09:33:27Z";

export function gitEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
}

function git(cwd: string, ...args: string[]): string {
  const p = spawnSync("git", args, { cwd, env: gitEnv(), encoding: "utf8", timeout: 60_000, maxBuffer: 64 << 20 });
  if (p.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${p.stderr}`);
  return p.stdout;
}

/**
 * Copy the uncommitted state of `source` into `dest`: every modified or untracked file, every staged addition
 * and edit, every deletion, with no pathspec. Amended by AC-STE-879.4 (M_43bc84) and AC-STE-962.1: the old
 * OVERLAY list (specs, plugins, README.md, CLAUDE.md) is gone, since a release edits CHANGELOG.md and
 * .claude-plugin/marketplace.json too. A nested repository (listed as a folder) is skipped, a symlink is
 * recreated as the same symlink, and any other non-regular entry (FIFO, socket) is never copied.
 */
export function overlayUncommitted(source: string, dest: string): void {
  const names = (out: string) => out.split("\0").filter(Boolean);
  const copied = new Set<string>(); // paths the copy really wrote into the clone
  // Every folder above `rel` inside `dest` becomes a real folder before a write: a symlink
  // (or file) HEAD left there is removed, so neither mkdir nor the copy can leave the clone.
  const realParents = (rel: string): void => {
    let cur = dest;
    for (const part of rel.split("/").slice(0, -1)) {
      cur = join(cur, part);
      let st;
      try {
        st = lstatSync(cur);
      } catch {
        mkdirSync(cur);
        continue;
      }
      if (st.isDirectory()) continue;
      rmSync(cur, { force: true }); // a symlink is removed itself, never followed
      mkdirSync(cur);
    }
  };
  // True when a folder above `rel` inside `base` is a symlink: a read there in the source, or a
  // delete there in the clone, would reach outside the checkout.
  const throughLink = (rel: string, base: string = dest): boolean => {
    let cur = base;
    for (const part of rel.split("/").slice(0, -1)) {
      cur = join(cur, part);
      try {
        if (lstatSync(cur).isSymbolicLink()) return true;
      } catch {
        return false;
      }
    }
    return false;
  };
  const copy = (rel: string): void => {
    const from = join(source, rel);
    if (rel.split("/").includes("node_modules")) return; // linked below, never copied
    // git lists files under a symlinked folder of the source; the link itself is recreated, its target never copied.
    if (throughLink(rel, source)) return;
    let st;
    try {
      st = lstatSync(from); // never follows a link
    } catch {
      return; // gone since git listed it
    }
    const to = join(dest, rel);
    if (st.isSymbolicLink()) {
      // A link stays a link: copying its target could pull in a file from outside the checkout.
      realParents(rel);
      rmSync(to, { recursive: true, force: true }); // a tracked folder or file the link replaces
      symlinkSync(readlinkSync(from), to);
      copied.add(rel);
      return;
    }
    if (!st.isFile()) return; // folders (nested repositories), FIFOs, sockets: never copied
    realParents(rel);
    // Whatever HEAD left at `to` goes first: a tracked symlink there would carry the copy out of the clone.
    rmSync(to, { recursive: true, force: true });
    copyFileSync(from, to);
    copied.add(rel);
  };
  for (const rel of new Set(names(git(source, "ls-files", "-z", "-m", "-o", "--exclude-standard")))) copy(rel);
  // Every tracked file deleted here, staged or not.
  for (const rel of names(git(source, "diff", "--no-renames", "--name-only", "--diff-filter=D", "-z", "HEAD"))) {
    if (throughLink(rel)) continue;
    // Out of the index but still on disk (`git rm --cached`) and listed as untracked: the copy above wrote
    // it, so it stays. One that is also ignored was never copied, and HEAD's version is deleted like any other.
    if (copied.has(rel)) continue;
    const at = join(dest, rel);
    try {
      // A tracked file or link replaced by a real folder: the folder holds copied content, keep it.
      if (lstatSync(at).isDirectory()) continue;
    } catch {
      continue; // already absent
    }
    rmSync(at, { force: true });
  }
  // Staged additions, edits and type changes (a file staged as a link) are neither -m nor -o.
  for (const rel of names(git(source, "diff", "--no-renames", "--name-only", "--diff-filter=AMT", "-z", "HEAD"))) copy(rel);
  for (const rel of ["node_modules", join(PLUGIN_REL, "node_modules")]) {
    if (existsSync(join(source, rel)) && !existsSync(join(dest, rel))) symlinkSync(join(source, rel), join(dest, rel));
  }
}

/** Clone `source`, uncommitted files included, and put it in the window. */
export async function buildWindow(dir: string, source: string = REPO_ROOT): Promise<string> {
  const root = join(dir, "checkout");
  git(source, "clone", "-q", "-s", source, root);
  overlayUncommitted(source, root);
  // The steps below write and rename under specs/: a linked spec folder would carry them out of the window.
  for (const rel of ["specs", "specs/plan", "specs/frs", "specs/plan/archive", "specs/frs/archive"]) {
    let link = false;
    try {
      link = lstatSync(join(root, rel)).isSymbolicLink();
    } catch {}
    if (link) throw new Error(`${rel} in the window is a symlink; the archive window refuses to write through it`);
  }

  // Reopen a shipped plan and its FRs, then archive them through the shipped code.
  const reopen = (archiveRel: string): string => {
    const text = readFileSync(join(root, archiveRel), "utf8");
    const live = archiveRel.replace("/archive/", "/");
    writeFileSync(
      join(root, archiveRel),
      text.replace(/^status: archived$/m, "status: active").replace(/^archived_at: .*$/m, "archived_at: null").replace(/^shipped_in: .*\n/m, ""),
    );
    renameSync(join(root, archiveRel), join(root, live));
    return live;
  };
  const frs = readdirSync(join(root, "specs/frs/archive"))
    .filter((n) => n.endsWith(".md") && readFileSync(join(root, "specs/frs/archive", n), "utf8").includes(`\nmilestone: ${WINDOW_PLAN}\n`))
    .map((n) => reopen(`specs/frs/archive/${n}`));
  if (frs.length === 0) throw new Error(`no FR of ${WINDOW_PLAN} found`);
  const plan = reopen(`specs/plan/archive/${WINDOW_PLAN}.md`);
  for (const live of [...frs, plan]) {
    renameSync(join(root, live), join(root, dirname(live), "archive", basename(live)));
    await archiveFRWithFlip(root, live, ARCHIVED_AT);
  }
  for (const fr of frs) rewriteArchiveLinks(root, basename(fr, ".md"));
  repairArchivedPlanLinks(root, `specs/plan/archive/${WINDOW_PLAN}.md`);
  git(root, "add", "-A");
  git(
    root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", "-c", "gc.auto=0", "-c", "core.hooksPath=/dev/null",
    "-c", "commit.gpgsign=false", "commit", "-q", "-m", "chore(specs): archive",
  );
  return root;
}
