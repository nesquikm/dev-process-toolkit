// STE-925 (M_29ab3f) — the archive commit passes probe #63 while its plan
// awaits release on the same branch.
//
// /implement M<N> close archives the plan in the same commit as the work, and
// only /ship-milestone stamps shipped_in. The gate entry of probe #63 now
// reports a plan archived on this branch as a note; a plan whose archive move
// is already on the trunk is still unshipped debt.

import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GATE_PROBES } from "../adapters/_shared/src/gate_probe_runner";
import * as coherence from "../adapters/_shared/src/plan_ship_coherence";
import { runPlanShipCoherenceProbe } from "../adapters/_shared/src/plan_ship_coherence";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const PLAN = "specs/plan/archive/M1.md";

type Report = { violations: Array<{ kind: string; file: string }>; notes: string[] };

/** The entry the gate runs for #63, whatever it is called. */
async function gate63(root: string): Promise<Report> {
  const entry = GATE_PROBES.find((e) => e.n === 63);
  expect(entry).toBeDefined();
  return (await entry!.run(root)) as Report;
}

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function env(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
}

function git(cwd: string, ...args: string[]): void {
  const p = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    env: env(),
    encoding: "utf8",
  });
  if (p.status !== 0) throw new Error(`git ${args.join(" ")}: ${p.stderr}`);
}

function planBody(stamp?: string): string {
  return ["---", "milestone: M1", "status: archived", ...(stamp ? [`shipped_in: ${stamp}`] : []), "---", "", "# Plan", ""].join("\n");
}

function write(root: string, rel: string, body: string): void {
  mkdirSync(join(root, rel, ".."), { recursive: true });
  writeFileSync(join(root, rel), body);
}

/** A repo whose `trunk` branch holds a seed commit; the caller decides where the plan lands. */
function repo(trunk = "main"): string {
  const root = mkdtempSync(join(tmpdir(), "ste-925-"));
  dirs.push(root);
  git(root, "init", "-q", "-b", trunk);
  write(root, "specs/plan/M1.md", planBody().replace("archived", "active"));
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "seed");
  return root;
}

/** Archive the plan in the working tree (and commit it when asked). */
function archive(root: string, stamp?: string, commit = true): void {
  rmSync(join(root, "specs/plan/M1.md"));
  write(root, PLAN, planBody(stamp));
  if (commit) {
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "archive M1");
  }
}

describe("STE-925 probe #63 notes a plan archived on this branch", () => {
  test("a plan archived on this branch passes probe #63 with a note", async () => {
    const root = repo();
    git(root, "checkout", "-q", "-b", "feat");
    archive(root);
    const r = await gate63(root);
    expect(r.violations).toEqual([]);
    expect(r.notes.some((n) => n.includes("awaiting release") && n.includes("M1"))).toBe(true);
  });

  test("the same holds before the archive is committed (staged or not)", async () => {
    const root = repo();
    git(root, "checkout", "-q", "-b", "feat");
    archive(root, undefined, false);
    expect((await gate63(root)).violations).toEqual([]);
  });

  test("a plan archived on main before the branch was cut is still unshipped debt", async () => {
    const root = repo();
    archive(root);
    git(root, "checkout", "-q", "-b", "feat");
    const r = await gate63(root);
    expect(r.violations.map((v) => v.kind)).toEqual(["unshipped_debt"]);
  });

  test("a master trunk is found the same way", async () => {
    const root = repo("master");
    archive(root);
    git(root, "checkout", "-q", "-b", "feat");
    expect((await gate63(root)).violations.map((v) => v.kind)).toEqual(["unshipped_debt"]);
  });

  test("fail closed: no git repository keeps the debt", async () => {
    const root = mkdtempSync(join(tmpdir(), "ste-925-nogit-"));
    dirs.push(root);
    write(root, PLAN, planBody());
    expect((await gate63(root)).violations.map((v) => v.kind)).toEqual(["unshipped_debt"]);
  });

  test("fail closed: no local trunk keeps the debt", async () => {
    const root = repo("develop");
    git(root, "checkout", "-q", "-b", "feat");
    archive(root);
    expect((await gate63(root)).violations.map((v) => v.kind)).toEqual(["unshipped_debt"]);
  });

  test("a stale local trunk: a branch cut from origin/main, where the plan was archived, is still unshipped debt", async () => {
    const upstream = repo();
    const clone = mkdtempSync(join(tmpdir(), "ste-925-clone-"));
    dirs.push(clone);
    git(tmpdir(), "clone", "-q", upstream, clone);
    archive(upstream); // archived and merged upstream after the clone: local main is now behind
    git(clone, "fetch", "-q", "origin");
    git(clone, "checkout", "-q", "-b", "next", "origin/main");
    const r = await gate63(clone);
    expect(r.violations.map((v) => v.kind)).toEqual(["unshipped_debt"]);
    expect(r.notes.some((n) => n.includes("awaiting release"))).toBe(false);
  });

  test("with a remote trunk present, a plan archived on this branch still passes with a note", async () => {
    const upstream = repo();
    const clone = mkdtempSync(join(tmpdir(), "ste-925-clone-"));
    dirs.push(clone);
    git(tmpdir(), "clone", "-q", upstream, clone);
    git(clone, "checkout", "-q", "-b", "feat", "origin/main");
    archive(clone);
    const r = await gate63(clone);
    expect(r.violations).toEqual([]);
    expect(r.notes.some((n) => n.includes("awaiting release") && n.includes("M1"))).toBe(true);
  });

  test("fail closed: a remote trunk that shares no history with HEAD keeps the debt", async () => {
    const root = repo();
    git(root, "checkout", "-q", "-b", "feat");
    archive(root);
    const orphan = spawnSync("git", ["commit-tree", "-m", "orphan", "4b825dc642cb6eb9a060e54bf8d69288fbee4904"], {
      cwd: root,
      env: { ...env(), GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" },
      encoding: "utf8",
    }).stdout.trim();
    git(root, "update-ref", "refs/remotes/origin/main", orphan);
    expect((await gate63(root)).violations.map((v) => v.kind)).toEqual(["unshipped_debt"]);
  });

  test("in the window, a malformed stamp is still a corrupt stamp", async () => {
    const root = repo();
    git(root, "checkout", "-q", "-b", "feat");
    archive(root, "3.0");
    expect((await gate63(root)).violations.map((v) => v.kind)).toEqual(["corrupt_stamp"]);
  });

  test("the raw probe still reports the debt, so its direct consumers are unchanged", async () => {
    const root = repo();
    git(root, "checkout", "-q", "-b", "feat");
    archive(root);
    const raw = await runPlanShipCoherenceProbe(root);
    expect(raw.violations.map((v) => v.kind)).toEqual(["unshipped_debt"]);
  });

  test("MUTATION: an entry that demotes every unshipped_debt row would pass the on-trunk tree", async () => {
    const root = repo();
    archive(root);
    git(root, "checkout", "-q", "-b", "feat");
    const degenerate = async (r: string): Promise<Report> => {
      const raw = await runPlanShipCoherenceProbe(r);
      return { violations: raw.violations.filter((v) => v.kind !== "unshipped_debt"), notes: raw.notes };
    };
    expect((await degenerate(root)).violations).toEqual([]);
    expect((await gate63(root)).violations).not.toEqual([]);
  });

  test("the gate entry is a wrapper named in the module, and the probe keeps its id and severity", () => {
    const entry = GATE_PROBES.find((e) => e.n === 63)!;
    expect(entry.id).toBe("plan_ship_coherence");
    expect(entry.severity).toBe("error");
    expect(entry.run).toBe((coherence as Record<string, unknown>).runPlanShipCoherenceGate);
  });

  test("gate-check row #63 and the /implement close text describe the window note", () => {
    const row = readFileSync(join(PLUGIN_ROOT, "skills", "gate-check", "SKILL.md"), "utf-8")
      .split("\n")
      .find((l) => l.startsWith("63. "));
    expect(row).toBeDefined();
    expect(row!).toContain("awaiting release");
    const implement = readFileSync(join(PLUGIN_ROOT, "docs", "implement-reference.md"), "utf-8");
    expect(implement).toContain("awaiting release");
  });
});
