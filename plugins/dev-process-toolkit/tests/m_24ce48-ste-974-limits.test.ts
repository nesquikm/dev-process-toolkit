// STE-974 (M_24ce48) — one limit for the local git calls, and healthy-git
// controls. AC-STE-974.10, AC-STE-974.12.

import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  cleanup,
  codeRepo,
  fakeGit,
  git,
  HOOKS,
  runBun,
  SHORT_LIMIT_MS,
  show,
  sleepersGone,
  SRC,
  stageNewTest,
  stageCode,
  tempDir,
  writeAt,
  bareTranscript,
  evidence,
  runHook,
  GATE_HOOK,
  TDD_HOOK,
  type FakeOpts,
  type Run,
} from "./_m_24ce48_ste974_fixture";

setDefaultTimeout(90_000);
afterEach(cleanup);

const src = (name: string) => JSON.stringify(join(SRC, name));

/** Call one exported function in a child bun and print its answer. */
async function call(module: string, fn: string, args: (repo: string) => string, env: Record<string, string>, repo = codeRepo()): Promise<Run> {
  const probe = join(tempDir("probe"), "probe.ts");
  writeFileSync(
    probe,
    `import { ${fn} } from ${src(module)};\nconst a = await ${fn}(${args(repo)});\nconsole.log("ANSWER " + JSON.stringify(a instanceof Map ? [...a] : a));\n`,
  );
  return runBun([probe], { cwd: repo, env });
}

const answer = (r: Run): string | undefined => r.stdout.split("\n").find((l) => l.startsWith("ANSWER "))?.slice(7);
const root = (r: string) => JSON.stringify(r);

interface Read {
  module: string;
  fn: string;
  args: (repo: string) => string;
  match?: string;
  /** The answer when git did not answer in time. */
  onTimeout: string;
}

const READS: Read[] = [
  { module: "gate_receipt.ts", fn: "checkoutRootOf", args: root, onTimeout: "null" },
  { module: "gate_receipt.ts", fn: "headOf", args: root, onTimeout: "null" },
  { module: "archive_only_change.ts", fn: "isWorkingTreeClean", args: root, onTimeout: "false" },
  { module: "merge_provenance.ts", fn: "uncoveredOperation", args: root, onTimeout: "null" },
  { module: "test_change_doors.ts", fn: "gatherStagedStatus", args: (r) => `${root(r)}, () => true`, onTimeout: "null" },
  { module: "test_change_doors.ts", fn: "testsRenamedAway", args: (r) => `${root(r)}, () => true`, onTimeout: "null" },
  { module: "test_change_doors.ts", fn: "gatherRemovalsOnly", args: root, onTimeout: "null" },
  { module: "test_change_doors.ts", fn: "gatherMutatedFacts", args: (r) => `${root(r)}, ["src/app.ts"]`, onTimeout: "null" },
  { module: "pr_relay.ts", fn: "relayPermits", args: (r) => `${root(r)}, "s", "/no/such/transcript"`, match: "diff --cached --quiet", onTimeout: "false" },
];

const hang = (o: Partial<FakeOpts> = {}, limit = String(SHORT_LIMIT_MS)) => {
  const fake = fakeGit({ mode: "sleep", ...o });
  return { fake, env: { ...fake.env, DPT_LOCAL_GIT_LIMIT_MS: limit } };
};

describe("AC-STE-974.10 — one named limit", () => {
  test("LOCAL_GIT_LIMIT_MS is 10 s", async () => {
    const mod = (await import(join(SRC, "local_git_limit.ts"))) as { LOCAL_GIT_LIMIT_MS?: unknown };
    expect(mod.LOCAL_GIT_LIMIT_MS).toBe(10_000);
  });

  test.each(READS.map((r) => [`${r.module} ${r.fn}`, r] as const))("%s: a hanging git ends at the shortened limit", async (_n, read) => {
    const { fake, env } = hang({ match: read.match, mode: "stubborn" });
    const r = await call(read.module, read.fn, read.args, env);
    expect(answer(r), show(r)).toBe(read.onTimeout);
    expect(r.ms).toBeLessThan(18_000);
    expect(fake.sleepers().length).toBeGreaterThan(0);
    expect(await sleepersGone(fake)).toBe(true);
  });

  test("gate_receipt.ts: the merge receipt's direct diff and ls-files are limited too", async () => {
    for (const match of ["diff --quiet", "ls-files --others"]) {
      const repo = codeRepo();
      writeFileSync(join(repo, ".git", "MERGE_HEAD"), git(repo, "rev-parse", "HEAD"));
      const { fake, env } = hang({ match });
      const r = await runBun([join(SRC, "gate_receipt.ts"), "gate-check", repo], { cwd: repo, env });
      expect(fake.sleepers().length, `${match}\n${show(r)}`).toBeGreaterThan(0);
      expect(r.ms, match).toBeLessThan(18_000);
      expect(await sleepersGone(fake)).toBe(true);
    }
  });

  test("tracker_write_gate_setting.ts: the row ends at the shortened limit", async () => {
    const repo = codeRepo();
    const { fake, env } = hang();
    const r = await runBun([join(SRC, "tracker_write_gate_setting.ts"), repo], { cwd: repo, env: { ...env, CLAUDE_PROJECT_DIR: repo } });
    expect(r.exitCode, show(r)).toBe(0);
    expect(r.ms).toBeLessThan(18_000);
    expect(fake.sleepers().length).toBeGreaterThan(0);
  });

  test.each([["600000"], ["0"], ["-5"], ["abc"]])("DPT_LOCAL_GIT_LIMIT_MS=%s leaves 10 s", async (value) => {
    const { env } = hang({ sleepSeconds: 25 }, value);
    const r = await call("gate_receipt.ts", "headOf", root, env);
    expect(answer(r), show(r)).toBe("null");
    expect(r.ms).toBeGreaterThanOrEqual(9_000);
    expect(r.ms).toBeLessThan(22_000);
  });

  test("the limits that existed keep their values", () => {
    const read = (p: string) => readFileSync(p, "utf-8");
    expect(read(join(SRC, "commit_target_repo.ts"))).toContain("timeout: 5000");
    expect(read(join(SRC, "pr_target_repo.ts"))).toContain("timeout: 5000");
    expect(read(join(HOOKS, "pre-tracker-write-gate.ts"))).toContain('"--git-common-dir"], { stdout: "pipe", stderr: "pipe", timeout: 2000 }');
    expect(read(join(SRC, "archive_only_change.ts"))).toContain("LS_REMOTE_TIMEOUT_MS = 4000");
  });
});

/** The `git` spawns in `source` whose call names no timeout or limit. */
function unlimited(source: string): string[] {
  const found: string[] = [];
  const re = /Bun\.spawn(Sync)?\(/g;
  for (let m = re.exec(source); m; m = re.exec(source)) {
    let depth = 1;
    let i = m.index + m[0].length;
    for (; i < source.length && depth > 0; i++) {
      if (source[i] === "(") depth++;
      else if (source[i] === ")") depth--;
    }
    const callText = source.slice(m.index, i);
    if (/\[\s*["']git["']/.test(callText) && !/timeout|limit/i.test(callText)) found.push(callText);
  }
  return found;
}

describe("AC-STE-974.10 — no local git call is left without a limit", () => {
  test("the scan finds a planted call, and passes a limited one", () => {
    expect(unlimited('const p = Bun.spawnSync(["git", "-C", d, "status"], { stdout: "pipe" });')).toHaveLength(1);
    expect(unlimited('const p = Bun.spawn(["git", ...args], { cwd, timeout: LOCAL_GIT_LIMIT_MS });')).toEqual([]);
  });

  test.each([
    join(HOOKS, "pre-tracker-write-gate.ts"),
    join(HOOKS, "pre-commit-tdd-orchestrator.ts"),
    ...["tracker_write_gate_setting", "archive_only_change", "gate_receipt", "pr_relay", "merge_provenance", "test_change_doors"].map((n) => join(SRC, `${n}.ts`)),
  ])("%s", (path) => {
    expect(unlimited(readFileSync(path, "utf-8"))).toEqual([]);
  });
});

describe("AC-STE-974.12 — with a working git nothing changes", () => {
  test("a commit without evidence is refused and one with evidence passes, silently", async () => {
    const repo = codeRepo();
    stageCode(repo);
    const none = await runHook(GATE_HOOK, repo, bareTranscript(), "git commit -m x");
    expect(none.exitCode, show(none)).toBe(2);
    const ok = await runHook(GATE_HOOK, repo, evidence(repo, "gate-check"), "git commit -m x");
    expect({ exit: ok.exitCode, stderr: ok.stderr }).toEqual({ exit: 0, stderr: "" });
  });

  test("the /tdd hook refuses a new test without evidence, passes it with a receipt, and ignores docs", async () => {
    const repo = codeRepo();
    stageNewTest(repo);
    const none = await runHook(TDD_HOOK, repo, bareTranscript(), "git commit -m x");
    expect(none.exitCode, show(none)).toBe(2);
    const ok = await runHook(TDD_HOOK, repo, evidence(repo, "tdd"), "git commit -m x");
    expect(ok.exitCode, show(ok)).toBe(0);
    const docs = codeRepo();
    writeAt(docs, "README.md", "x\n");
    git(docs, "add", "-A");
    const quiet = await runHook(TDD_HOOK, docs, bareTranscript(), "git commit -m x");
    expect({ exit: quiet.exitCode, stderr: quiet.stderr }).toEqual({ exit: 0, stderr: "" });
  });
});
