// STE-974 (M_24ce48) — the tracker gate finds the checkout when git cannot.
// AC-STE-974.1 to AC-STE-974.5.

import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { realpathSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

import { checkoutRootOf } from "../adapters/_shared/src/commit_target_repo";
import { announceReceipt, writeReceipt } from "../adapters/_shared/src/tracker_receipts";
import {
  ALL_FAILURES,
  broken,
  cleanup,
  fakeGit,
  git,
  gitSays,
  GIT_WORD,
  HUNG_BOUND_MS,
  mkdirs,
  runBun,
  SID,
  show,
  SHORT_LIMIT_MS,
  sleepersGone,
  SRC,
  tempDir,
  TRACKER_HOOK,
  userSays,
  writeAt,
  writeTranscript,
  type Failure,
  type Run,
} from "./_m_24ce48_ste974_fixture";
import { BE_TAG, boundFr, declareJira, declareLinear } from "./_orphan_pages";
import { pluginManifest } from "./_span_fixture";

setDefaultTimeout(90_000);
afterEach(cleanup);

const KEY = "GK-122";

function commit(repo: string): void {
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.name", "Fixture");
  git(repo, "config", "user.email", "fixture@example.invalid");
  git(repo, "config", "commit.gpgsign", "false");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "fixture");
}

function jiraRepo(tag: string | null = BE_TAG, root = mkdirs(join(tempDir("jira"), "repo"))): string {
  declareJira(root, tag);
  boundFr(root, "GK-111");
  commit(root);
  return root;
}

function manifest(): Record<string, string> {
  const dir = tempDir("manifest");
  pluginManifest(dir, "2.87.0");
  return { CLAUDE_PLUGIN_ROOT: dir };
}

/** The Adopt consent the gate accepts: the operator's answer and an announced receipt. */
function receiptRecords(repo: string): unknown[] {
  const previous = process.env.CLAUDE_CODE_SESSION_ID;
  process.env.CLAUDE_CODE_SESSION_ID = SID;
  let path: string;
  try {
    path = resolve(
      writeReceipt(repo, {
        kind: "binding",
        adapter: "jira",
        container: "GK",
        subject: KEY,
        decision: "adopt",
        evidence: { verdict: "unowned", tracked: 0 },
      } as Parameters<typeof writeReceipt>[1]),
    );
  } finally {
    if (previous === undefined) delete process.env.CLAUDE_CODE_SESSION_ID;
    else process.env.CLAUDE_CODE_SESSION_ID = previous;
  }
  const call = `bun run "${join(SRC, "ticket_ownership.ts")}" confirm "${repo}" ${KEY} /tmp/ticket.json --adopt`;
  return [
    userSays(`<dpt:auto-approve>v1</dpt:auto-approve>\n<dpt:answers>v1\ntracker_orphan_import: Adopt ${KEY}\n</dpt:answers>`),
    { type: "assistant", sessionId: SID, message: { id: "m1", role: "assistant", content: [{ type: "tool_use", id: "t-ann", name: "Bash", input: { command: call } }] } },
    { type: "user", sessionId: SID, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t-ann", content: `{"decision":"binding"}\n${announceReceipt(path)}` }] } },
  ];
}

interface Write {
  tool: string;
  input: Record<string, unknown>;
}
const JIRA_WRITE: Write = {
  tool: "mcp__atlassian__transitionJiraIssue",
  input: { cloudId: "dpt-smoke.atlassian.net", issueIdOrKey: KEY, transition: { id: "31" } },
};
const LINEAR_WRITE: Write = { tool: "mcp__linear__save_issue", input: { id: "STE-122", state: "Done" } };

function gate(cwd: string, env: Record<string, string>, before: unknown[] = [], write = JIRA_WRITE): Promise<Run> {
  const transcript = writeTranscript([
    userSays("go on"),
    ...before,
    { type: "assistant", sessionId: SID, message: { id: "m2", role: "assistant", content: [{ type: "tool_use", id: "t-gated", name: write.tool, input: write.input }] } },
  ]);
  return runBun([TRACKER_HOOK], {
    cwd: tempDir("neutral"),
    env: { ...manifest(), ...env },
    stdin: JSON.stringify({
      session_id: SID,
      transcript_path: transcript,
      cwd,
      hook_event_name: "PreToolUse",
      tool_name: write.tool,
      tool_input: write.input,
      tool_use_id: "t-gated",
    }),
  });
}

function expectRefused(r: Run, key = KEY): void {
  expect({ exit: r.exitCode, refuses: r.stderr.includes("Refusing:"), namesKey: r.stderr.includes(key) }, show(r)).toEqual({
    exit: 2,
    refuses: true,
    namesKey: true,
  });
}

function expectSilentPermit(r: Run): void {
  expect({ exit: r.exitCode, stderr: r.stderr }).toEqual({ exit: 0, stderr: "" });
}

describe("AC-STE-974.2 — a broken git does not open the tracker gate", () => {
  test("CONTROL healthy git: no receipt is refused without a word about a failed git, a receipt permits", async () => {
    const repo = jiraRepo();
    const fake = fakeGit();
    const none = await gate(join(repo, "specs"), fake.env);
    expectRefused(none);
    expect(gitSays(none.stderr, /fail|killed|127|128|could not|timed out|longer than/i), show(none)).toBe(false);
    expect(fake.calls().length).toBeGreaterThan(0);
    const ok = await gate(repo, fakeGit().env, receiptRecords(repo));
    expect(ok.exitCode, show(ok)).toBe(0);
  });

  test.each(ALL_FAILURES.map((f) => [f] as const))("Regression: %s, no receipt: refused, and the refusal says git failed and how", async (failure: Failure) => {
    const repo = jiraRepo();
    const b = broken(failure);
    const r = await gate(join(repo, "specs"), b.env);
    expectRefused(r);
    expect(gitSays(r.stderr, b.how), show(r)).toBe(true);
    if (b.fake) {
      expect(b.fake.calls().length).toBeGreaterThan(0);
      expect(await sleepersGone(b.fake)).toBe(true);
    }
  });

  test.each(ALL_FAILURES.map((f) => [f] as const))("%s with a valid receipt: permitted", async (failure: Failure) => {
    const repo = jiraRepo();
    const records = receiptRecords(repo);
    const b = broken(failure);
    const r = await gate(repo, b.env, records);
    expect(r.exitCode, show(r)).toBe(0);
    if (b.fake) expect(b.fake.calls().length).toBeGreaterThan(0);
  });

  test("Linear: killed git, no receipt: refused and names git", async () => {
    const repo = mkdirs(join(tempDir("linear"), "repo"));
    declareLinear(repo, BE_TAG);
    boundFr(repo, "STE-111", "linear");
    commit(repo);
    expectRefused(await gate(repo, fakeGit().env, [], LINEAR_WRITE), "STE-122");
    const b = broken("killed");
    const r = await gate(repo, b.env, [], LINEAR_WRITE);
    expectRefused(r, "STE-122");
    expect(gitSays(r.stderr, b.how), show(r)).toBe(true);
  });

  test("a hanging git that ignores SIGTERM is stopped at the limit and leaves no process", async () => {
    const repo = jiraRepo();
    const fake = fakeGit({ mode: "stubborn" });
    const r = await gate(repo, { ...fake.env, DPT_LOCAL_GIT_LIMIT_MS: String(SHORT_LIMIT_MS) });
    expectRefused(r);
    expect(r.ms).toBeLessThan(HUNG_BOUND_MS);
    expect(fake.sleepers().length).toBeGreaterThan(0);
    expect(await sleepersGone(fake)).toBe(true);
  });
});

describe("AC-STE-974.3 — no checkout, or no declaration: permitted silently", () => {
  test.each(ALL_FAILURES.map((f) => [f] as const))("%s: a folder with no .git above it", async (failure: Failure) => {
    const plain = tempDir("plain");
    declareJira(plain, BE_TAG);
    expect(checkoutRootOf(plain)).toBeNull();
    const b = broken(failure);
    expectSilentPermit(await gate(plain, b.env));
  });

  test.each(ALL_FAILURES.map((f) => [f] as const))("%s: a checkout without a shared declaration", async (failure: Failure) => {
    const repo = jiraRepo(null);
    const b = broken(failure);
    expectSilentPermit(await gate(repo, b.env));
    if (b.fake) expect(b.fake.calls().length).toBeGreaterThan(0);
  });
});

function gitTop(dir: string, env: Record<string, string> = {}): string | null {
  const p = spawnSync("git", ["-C", dir, "rev-parse", "--show-toplevel"], { encoding: "utf-8", env: { ...process.env, ...env } });
  return p.status === 0 ? realpathSync(p.stdout.trim()) : null;
}

describe("AC-STE-974.4 — the walk and a working git agree", () => {
  test("root, subfolder, worktree, submodule and symlinked path give the same checkout", () => {
    const repo = jiraRepo();
    const worktree = join(tempDir("wt"), "wt");
    git(repo, "worktree", "add", "-q", "-b", "side", worktree);
    const inner = jiraRepo();
    git(repo, "-c", "protocol.file.allow=always", "submodule", "add", "-q", inner, "sub");
    const link = join(tempDir("link"), "link");
    symlinkSync(repo, link);
    for (const dir of [repo, join(repo, "specs", "frs"), worktree, join(worktree, "specs"), join(repo, "sub"), join(repo, "sub", "specs"), link, join(link, "specs")]) {
      const healthy = gitTop(dir);
      expect(healthy).not.toBeNull();
      expect(realpathSync(checkoutRootOf(dir)!), dir).toBe(healthy!);
    }
  });

  test("a worktree, git killed: the gate refuses there", async () => {
    const repo = jiraRepo();
    const worktree = join(tempDir("wt"), "wt");
    git(repo, "worktree", "add", "-q", "-b", "side", worktree);
    expectRefused(await gate(join(worktree, "specs"), broken("killed").env));
  });

  test("a deleted working directory: the walk reaches the checkout above, and the gate refuses", async () => {
    const repo = jiraRepo();
    const gone = join(repo, "specs", "gone");
    expect(realpathSync(checkoutRootOf(gone)!)).toBe(repo);
    expect(gitTop(gone)).toBeNull();
    expectRefused(await gate(gone, fakeGit().env));
  });

  test("a working directory inside .git: git answers no, the walk answers the checkout", async () => {
    const repo = jiraRepo();
    const inside = join(repo, ".git", "refs");
    expect(gitTop(inside)).toBeNull();
    expect(realpathSync(checkoutRootOf(inside)!)).toBe(repo);
    expectRefused(await gate(inside, fakeGit().env));
  });

  test("dubious ownership: git refuses the repository, the gate still finds it", async () => {
    const repo = jiraRepo();
    const env = { GIT_TEST_ASSUME_DIFFERENT_OWNER: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
    expect(gitTop(repo, env)).toBeNull();
    expect(realpathSync(checkoutRootOf(repo)!)).toBe(repo);
    const r = await gate(repo, { ...fakeGit().env, ...env });
    expectRefused(r);
    expect(GIT_WORD.test(r.stderr), show(r)).toBe(true);
  });
});

const OFF = "CLAUDE_PLUGIN_OPTION_TRACKER_WRITE_GATE";
const nameTheGate = (repo: string) => writeAt(repo, ".claude/settings.json", `${JSON.stringify({ env: { [OFF]: "off" } })}\n`);

describe("AC-STE-974.5 — a broken git cannot hide a settings file that names the gate", () => {
  test("CONTROL healthy git, no settings file: the per-user off permits", async () => {
    const repo = jiraRepo();
    const r = await gate(repo, { ...fakeGit().env, [OFF]: "off" });
    expect(r.exitCode, show(r)).toBe(0);
  });

  test.each(ALL_FAILURES.map((f) => [f] as const))("%s, session in a subfolder: the file at the root is found", async (failure: Failure) => {
    const repo = jiraRepo();
    nameTheGate(repo);
    const r = await gate(join(repo, "specs"), { ...broken(failure).env, [OFF]: "off" });
    expectRefused(r);
    expect(r.stderr, show(r)).toContain(join(".claude", "settings.json"));
  });

  test.each(ALL_FAILURES.map((f) => [f] as const))("%s, launch directory in a subfolder of another checkout: its root file is found", async (failure: Failure) => {
    const repo = jiraRepo();
    const launched = jiraRepo();
    nameTheGate(launched);
    const r = await gate(repo, { ...broken(failure).env, [OFF]: "off", CLAUDE_PROJECT_DIR: join(launched, "specs") });
    expectRefused(r);
    expect(r.stderr, show(r)).toContain(join(launched, ".claude", "settings.json"));
  });

  test.each(ALL_FAILURES.map((f) => [f] as const))("%s: the /gate-check row finds it with its own top-level lookup", async (failure: Failure) => {
    const repo = jiraRepo();
    nameTheGate(repo);
    const b = broken(failure);
    // The graded root is another folder, so only the launch directory's walk can reach the file.
    const r = await runBun([join(SRC, "tracker_write_gate_setting.ts"), tempDir("graded")], {
      cwd: tempDir("neutral"),
      env: { ...b.env, [OFF]: "off", CLAUDE_PROJECT_DIR: join(repo, "specs") },
    });
    expect(r.exitCode, show(r)).toBe(0);
    expect(r.stdout, r.stdout + r.stderr).toContain("enforce — warning");
  });
});
