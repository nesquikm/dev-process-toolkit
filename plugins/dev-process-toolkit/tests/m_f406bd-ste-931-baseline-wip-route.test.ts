// STE-931 (M_f406bd) — the skip-baseline refusals name the WIP-commit route,
// never a stash (dpt#162).
//
// AC-STE-931.1: the dirty-tree capture refusal names a temporary WIP commit and
//   its undo, and never tells the reader to stash.
// AC-STE-931.2: the foreign-checkout line names another worktree and a copied
//   store, and still ends on the re-measure remedy.
// AC-STE-931.3: docs/implement-reference.md § Skip baseline capture carries the
//   route and both reasons.
// AC-STE-931.4: a foreign checkout id still reads incomparable / foreign-checkout.
// AC-STE-931.5 (the full-suite run) is the orchestrator's gate run.
//
// All names are synthetic.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { $ } from "bun";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { skipBaselinePath } from "../adapters/_shared/src/dpt_paths";
import {
  SKIP_BASELINE_STORE_VERSION,
  assertCapturable,
  readSkipBaseline,
  renderSkipVerdict,
} from "../adapters/_shared/src/skip_baseline";

const PLUGIN = join(import.meta.dir, "..");

let work: string;
let sha: string;

beforeEach(async () => {
  work = mkdtempSync(join(tmpdir(), "dpt-ste931-"));
  await $`git init --initial-branch=main -q`.cwd(work);
  await $`git config user.email probe@example.invalid`.cwd(work);
  await $`git config user.name Probe`.cwd(work);
  await $`git config commit.gpgsign false`.cwd(work);
  writeFileSync(join(work, ".gitignore"), ".dpt/\n");
  await $`git add .`.cwd(work);
  await $`git commit -q -m init`.cwd(work);
  sha = (await $`git rev-parse HEAD`.cwd(work).quiet().text()).trim();
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

function refusalOf(fn: () => void): string {
  try {
    fn();
  } catch (err) {
    return (err as Error).message;
  }
  throw new Error("expected a refusal, got none");
}

describe("AC-STE-931.1 — the dirty-tree refusal names a WIP commit, never a stash", () => {
  test("an untracked file on the trunk commit gets the WIP-commit route and its undo", () => {
    writeFileSync(join(work, "wip.txt"), "unfinished\n");
    const message = refusalOf(() => assertCapturable(work, sha));
    expect(message).toContain("working tree is not clean"); // sanity: the dirty-tree refusal
    expect(message).toContain("WIP commit");
    expect(message).toContain("git reset --soft HEAD~1");
    expect(message).toContain("git restore --staged .");
    // It names the stash only to say why not: no `git stash` command, no "or stash" choice.
    expect(message.includes("git stash")).toBe(false);
    expect(/or stash/i.test(message)).toBe(false);
    expect(message).toContain("never on the stash");
    // The route must be one that works: after the WIP commit HEAD is no longer the
    // trunk commit, so the remedy has to name the checkout there and the way back.
    expect(message).toContain(`git checkout ${sha}`);
    expect(message).toContain("check your branch out again");
    expect(message.indexOf("git commit -m wip")).toBeLessThan(message.indexOf(`git checkout ${sha}`));
    expect(message.indexOf(`git checkout ${sha}`)).toBeLessThan(message.indexOf("git reset --soft HEAD~1"));
    // And it says why the stash is avoided.
    expect(message).toContain("stash stack is shared by every worktree");
  });
});

function writeForeignStore(): void {
  const path = skipBaselinePath(work);
  mkdirSync(join(path, ".."), { recursive: true });
  const foreign = "11111111-2222-3333-4444-555555555555";
  writeFileSync(
    path,
    JSON.stringify({
      version: SKIP_BASELINE_STORE_VERSION,
      checkoutId: foreign,
      baselines: { [sha]: { sha, skipped: 0, capturedAt: "2026-01-01T00:00:00Z", checkoutId: foreign } },
    }),
  );
}

describe("AC-STE-931.4 — a foreign checkout id still refuses", () => {
  test("a store written by another checkout reads incomparable / foreign-checkout", () => {
    writeForeignStore();
    const read = readSkipBaseline(work);
    expect(read).toEqual({ status: "incomparable", cause: "foreign-checkout" });
  });
});

describe("AC-STE-931.2 — the foreign-checkout line names a sibling worktree and a copied store", () => {
  test("the render explains why and still ends on the re-measure remedy", () => {
    const line = renderSkipVerdict({
      outcome: "incomparable",
      baseline: null,
      current: 3,
      delta: null,
      cause: "foreign-checkout",
    } as Parameters<typeof renderSkipVerdict>[0]);
    expect(line).toContain("another worktree");
    expect(line).toContain("copied");
    expect(line).toContain("each checkout is measured on its own");
    expect(line).toMatch(/re-measure here: `[^`]+`$/);
  });
});

describe("AC-STE-931.3 — the implement reference carries the route and both reasons", () => {
  test("§ Skip baseline capture names the WIP commit, the shared stash and the foreign sibling", () => {
    const doc = readFileSync(join(PLUGIN, "docs", "implement-reference.md"), "utf-8");
    const start = doc.indexOf("## Skip baseline capture");
    expect(start).toBeGreaterThan(-1);
    const end = doc.indexOf("\n## ", start + 3);
    const section = doc.slice(start, end);
    expect(section).toContain("WIP commit");
    expect(section).toContain("git reset --soft HEAD~1");
    expect(section).toMatch(/stash stack is shared by every worktree/);
    expect(section).toMatch(/another worktree/);
    expect(section).toContain("foreign-checkout");
  });
});
