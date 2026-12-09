// STE-930 (M_f406bd) — a local lock file records no email address (dpt#155).
//
// AC-STE-930.1: a real claimLock in a temp repo with a synthetic user.email
//   commits a lock whose content carries neither the address nor a claimer line.
// AC-STE-930.2: a lock written by an older version, with its claimer line,
//   still reads as held on its branch.
// AC-STE-930.3: the option, the email read and the Schema S row are gone.
// AC-STE-930.4 (the full-suite run) is the orchestrator's gate run.
//
// All names are synthetic.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { $ } from "bun";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { LocalProvider } from "../adapters/_shared/src/local_provider";

const ADDRESS = "lock-probe@example.invalid";
const ID = "fr_01HZ7XJFKP0000000000930A01";
const PLUGIN = join(import.meta.dir, "..");
const REPO = join(PLUGIN, "..", "..");

let work: string;

beforeEach(async () => {
  work = mkdtempSync(join(tmpdir(), "dpt-ste930-"));
  await $`git init --initial-branch=main -q`.cwd(work);
  await $`git config user.email ${ADDRESS}`.cwd(work);
  await $`git config user.name Probe`.cwd(work);
  await $`git config commit.gpgsign false`.cwd(work);
  writeFileSync(join(work, ".gitkeep"), "");
  await $`git add .`.cwd(work);
  await $`git commit -q -m init`.cwd(work);
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

describe("AC-STE-930.1 — the committed lock carries no email address", () => {
  test("claimLock commits ulid, branch and claimed_at, and nothing naming the claimer", async () => {
    const p = new LocalProvider({ repoRoot: work, skipFetch: true });
    const result = await p.claimLock(ID, "feat/probe");
    expect(result.kind).toBe("claimed");
    const committed = await $`git show HEAD:.dpt/locks/${ID}`.cwd(work).quiet().text();
    expect(committed).not.toContain(ADDRESS);
    expect(committed).not.toMatch(/^claimer:/m);
    expect(committed).toMatch(/^ulid: /m);
    expect(committed).toMatch(/^branch: feat\/probe$/m);
    expect(committed).toMatch(/^claimed_at: /m);
  });
});

describe("AC-STE-930.2 — an old lock with a claimer line still reads", () => {
  test("a second claim on another branch returns taken-elsewhere with the old lock's branch", async () => {
    mkdirSync(join(work, ".dpt", "locks"), { recursive: true });
    writeFileSync(
      join(work, ".dpt", "locks", ID),
      `ulid: ${ID}\nbranch: feat/older\nclaimed_at: 2026-01-01T00:00:00Z\nclaimer: someone@example.invalid\n`,
    );
    const p = new LocalProvider({ repoRoot: work, skipFetch: true });
    const result = await p.claimLock(ID, "feat/probe");
    expect(result.kind).toBe("taken-elsewhere");
    expect(result.branch).toBe("feat/older");
  });
});

describe("AC-STE-930.3 — the option, the email read and the schema row are gone", () => {
  const src = readFileSync(join(PLUGIN, "adapters", "_shared", "src", "local_provider.ts"), "utf-8");

  test("LocalProviderOptions has no gitUserEmail key", () => {
    expect(src.includes("gitUserEmail")).toBe(false);
  });

  test("local_provider.ts reads no git user.email", () => {
    expect(src.includes("user.email")).toBe(false);
  });

  test("Schema S lists no claimer key", () => {
    const spec = readFileSync(join(REPO, "specs", "technical-spec.md"), "utf-8");
    const start = spec.indexOf("### Schema S:");
    expect(start).toBeGreaterThan(-1);
    const end = spec.indexOf("### Schema T:", start);
    expect(spec.slice(start, end)).not.toMatch(/^claimer:/m);
  });
});
