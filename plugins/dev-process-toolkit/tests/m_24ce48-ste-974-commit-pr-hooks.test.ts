// STE-974 (M_24ce48) — the gate-check and PR hooks ask for evidence when git
// fails. AC-STE-974.6, AC-STE-974.7, AC-STE-974.13.

import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { applyArchiveMove, FR_ACTIVE_PATH, frText, makeArchiveRepo } from "./_archive_only_fixture";
import {
  bareTranscript,
  broken,
  cleanup,
  codeRepo,
  CRASH,
  evidence,
  fakeGit,
  GATE_HOOK,
  git,
  gitSays,
  HUNG_BOUND_MS,
  mkdirs,
  PR_HOOK,
  runBun,
  runHook,
  show,
  sleepersGone,
  SRC,
  stageCode,
  tempDir,
  writeAt,
  type Failure,
  type Run,
} from "./_m_24ce48_ste974_fixture";

setDefaultTimeout(90_000);
afterEach(cleanup);

const COMMIT = "git commit -m x";
const PR = "gh pr create --fill --base main";
const BRANCH = "fix/x";
const FAILED = /fail|could not|cannot|kill|127|not (be )?(found|run|start)|missing|unavailable|did not|broken|on the PATH/i;

function expectPermit(r: Run): void {
  expect({ exit: r.exitCode, refuses: r.stderr.includes("Refusing:") }, show(r)).toEqual({ exit: 0, refuses: false });
}
function expectRefused(r: Run): void {
  expect({ exit: r.exitCode, refuses: r.stderr.includes("Refusing:"), crashed: CRASH.test(r.stderr) }, show(r)).toEqual({
    exit: 2,
    refuses: true,
    crashed: false,
  });
}

/** A repo with an `origin`, on `fix/x`, holding one archive-only commit, pushed and tracked. */
function prRepo(o: { push?: boolean; beforeBranch?: (repo: string) => void } = {}): string {
  const root = tempDir("pr");
  const bare = mkdirs(join(root, "remote.git"));
  git(bare, "init", "-q", "--bare", "-b", "main");
  const repo = makeArchiveRepo(join(root, "repo"));
  git(repo, "remote", "add", "origin", `file://${bare}`);
  git(repo, "push", "-q", "origin", "main");
  git(repo, "fetch", "-q", "origin");
  git(repo, "remote", "set-head", "origin", "main");
  o.beforeBranch?.(repo);
  git(repo, "checkout", "-q", "-b", BRANCH);
  applyArchiveMove(repo);
  git(repo, "commit", "-q", "-m", "chore(specs): archive FX-1");
  if (o.push !== false) git(repo, "push", "-q", "-u", "origin", BRANCH);
  return repo;
}

function codeBranch(): string {
  const repo = prRepo();
  writeAt(repo, "src/app.ts", "export const app = 3;\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "feat: code");
  git(repo, "push", "-q", "origin", BRANCH);
  return repo;
}

interface Gate {
  name: string;
  hook: string;
  skill: "gate-check" | "spec-review";
  command: string;
  repo: () => string;
}
const GATES: Gate[] = [
  {
    name: "gate-check hook",
    hook: GATE_HOOK,
    skill: "gate-check",
    command: COMMIT,
    repo: () => {
      const r = codeRepo();
      stageCode(r);
      return r;
    },
  },
  { name: "PR hook", hook: PR_HOOK, skill: "spec-review", command: PR, repo: codeBranch },
];

const FOUR: Failure[] = ["killed", "exit127", "cannot-start", "missing"];

for (const g of GATES) {
  describe(`AC-STE-974.6 — ${g.name}: every way git fails behaves the same`, () => {
    test("CONTROL healthy git: evidence passes, none is refused and no failed git is named", async () => {
      const repo = g.repo();
      const fake = fakeGit();
      const none = await runHook(g.hook, repo, bareTranscript(), g.command, fake.env);
      expectRefused(none);
      expect(gitSays(none.stderr, FAILED), show(none)).toBe(false);
      expectPermit(await runHook(g.hook, repo, evidence(repo, g.skill), g.command, fakeGit().env));
    });

    test.each(FOUR.map((f) => [f] as const))("%s, no evidence: refused (exit 2), no crash, names git", async (failure: Failure) => {
      const repo = g.repo();
      const b = broken(failure);
      const r = await runHook(g.hook, repo, bareTranscript(), g.command, b.env);
      expectRefused(r);
      expect(gitSays(r.stderr, FAILED), show(r)).toBe(true);
      if (b.fake) expect(b.fake.calls().length).toBeGreaterThan(0);
    });

    test.each(FOUR.map((f) => [f] as const))("%s, valid evidence: permitted", async (failure: Failure) => {
      const repo = g.repo();
      const transcript = evidence(repo, g.skill);
      const b = broken(failure);
      const r = await runHook(g.hook, repo, transcript, g.command, b.env);
      expectPermit(r);
    });
  });
}

describe("AC-STE-974.6 — the guarded helpers answer null when git cannot start", () => {
  async function ask(env: Record<string, string>): Promise<Run> {
    const repo = codeRepo();
    const probe = join(tempDir("probe"), "probe.ts");
    writeFileSync(
      probe,
      [
        `import { checkoutRootOf, headOf } from ${JSON.stringify(join(SRC, "gate_receipt.ts"))};`,
        `import { isWorkingTreeClean, isStagedSpecOnly, readStagedChanges } from ${JSON.stringify(join(SRC, "archive_only_change.ts"))};`,
        `const r = ${JSON.stringify(repo)};`,
        "console.log(JSON.stringify([checkoutRootOf(r) === null, headOf(r) === null, isWorkingTreeClean(r), isStagedSpecOnly(r), readStagedChanges(r).length]));",
      ].join("\n"),
    );
    return runBun([probe], { cwd: repo, env });
  }

  test("CONTROL healthy git answers", async () => {
    const r = await ask(fakeGit().env);
    expect(r.stdout.trim(), show(r)).toBe("[false,false,true,false,0]");
  });

  test.each([["cannot-start"], ["missing"]] as const)("%s: no throw", async (failure) => {
    const r = await ask(broken(failure).env);
    expect({ out: r.stdout.trim(), exit: r.exitCode }, show(r)).toEqual({ out: "[true,true,false,false,0]", exit: 0 });
  });
});

interface Shortcut {
  name: string;
  hook: string;
  skill: "gate-check" | "spec-review";
  command: string;
  /** The calls that belong to the shortcut. */
  match: string;
  repo: () => string;
}

const SHORTCUTS: Shortcut[] = [
  {
    name: "archive-only commit",
    hook: GATE_HOOK,
    skill: "gate-check",
    command: COMMIT,
    match: "(^| )diff( |$)",
    repo: () => {
      const r = makeArchiveRepo(join(tempDir("arch"), "repo"));
      writeAt(r, ".gitignore", ".dpt/\n");
      git(r, "add", "-A");
      git(r, "commit", "-q", "-m", "chore: ignore");
      applyArchiveMove(r);
      return r;
    },
  },
  {
    name: "spec-only commit",
    hook: GATE_HOOK,
    skill: "gate-check",
    command: COMMIT,
    match: "(^| )diff( |$)",
    repo: () => {
      const r = codeRepo();
      writeAt(r, FR_ACTIVE_PATH, frText({ summary: ["Reworded."] }));
      git(r, "add", "-A");
      return r;
    },
  },
  {
    name: "add-then-commit",
    hook: GATE_HOOK,
    skill: "gate-check",
    command: `git add ${FR_ACTIVE_PATH} && git commit -m x`,
    match: "(^| )diff( |$)",
    repo: () => {
      const r = codeRepo();
      writeAt(r, FR_ACTIVE_PATH, frText({ summary: ["Reworded."] }));
      return r;
    },
  },
  {
    name: "PR archive-only",
    hook: PR_HOOK,
    skill: "spec-review",
    command: PR,
    match: "(^| )(diff|merge-base)( |$)",
    repo: () => prRepo(),
  },
];

for (const s of SHORTCUTS) {
  describe(`AC-STE-974.7 — ${s.name}: a failure inside the shortcut means no shortcut`, () => {
    test("CONTROL healthy git: the shortcut permits without evidence", async () => {
      const fake = fakeGit();
      expectPermit(await runHook(s.hook, s.repo(), bareTranscript(), s.command, fake.env));
      expect(fake.calls().some((c) => new RegExp(s.match).test(c))).toBe(true);
    });

    test.each([["killed"], ["exit127"]] as const)("%s: evidence is asked for, and passes", async (failure) => {
      const repo = s.repo();
      const b = broken(failure, s.match);
      expectRefused(await runHook(s.hook, repo, bareTranscript(), s.command, b.env));
      expect(b.fake!.calls().some((c) => new RegExp(s.match).test(c))).toBe(true);
      expectPermit(await runHook(s.hook, repo, evidence(repo, s.skill), s.command, broken(failure, s.match).env));
    });

    test("timeout: evidence is asked for, and no other shortcut is tried", async () => {
      const repo = s.repo();
      const b = broken("timeout", s.match);
      const r = await runHook(s.hook, repo, bareTranscript(), s.command, b.env);
      expectRefused(r);
      expect(r.ms).toBeLessThan(HUNG_BOUND_MS);
      expect(b.fake!.sleepers().length, b.fake!.calls().join("\n")).toBe(1);
      expect(await sleepersGone(b.fake!)).toBe(true);
    });

    test("timeout with valid evidence: passes", async () => {
      const repo = s.repo();
      const transcript = evidence(repo, s.skill);
      const b = broken("timeout", s.match);
      const r = await runHook(s.hook, repo, transcript, s.command, b.env);
      expectPermit(r);
      expect(r.ms).toBeLessThan(HUNG_BOUND_MS);
    });
  });
}

/** origin/main lacks a code commit that the local main has: graded against origin/main the branch holds code. */
function baseRepo(): string {
  return prRepo({
    beforeBranch: (r) => {
      writeAt(r, "src/unpushed.ts", "export const u = 1;\n");
      git(r, "add", "-A");
      git(r, "commit", "-q", "-m", "feat: only local");
    },
  });
}

const BASE_READ = "refs/remotes/origin/main";

describe("AC-STE-974.7 — the base read falls back only on git's own 'not there'", () => {
  test("CONTROL healthy git: graded against origin/main, refused", async () => {
    expectRefused(await runHook(PR_HOOK, baseRepo(), bareTranscript(), PR, fakeGit().env));
  });

  test.each([["killed"], ["exit127"], ["timeout"]] as const)("%s on the origin/<base> read alone: no shortcut", async (failure) => {
    const b = broken(failure, BASE_READ);
    const r = await runHook(PR_HOOK, baseRepo(), bareTranscript(), PR, b.env);
    expectRefused(r);
    expect(r.ms).toBeLessThan(HUNG_BOUND_MS);
    expect(b.fake!.calls().some((c) => c.includes(BASE_READ))).toBe(true);
  });

  // git 2.55.0: `rev-parse --verify -q` exits 1 for both, but the ref is there:
  // a garbage ref file warns, and `show-ref` exits 128 on a missing object.
  test.each([
    ["holds garbage", "garbage\n"],
    ["names a missing object", "1111111111111111111111111111111111111111\n"],
  ])("an origin/<base> ref that %s is not 'not there': no shortcut", async (_n, content) => {
    const repo = baseRepo();
    writeFileSync(join(repo, ".git", "refs", "remotes", "origin", "main"), content);
    expectRefused(await runHook(PR_HOOK, repo, bareTranscript(), PR, fakeGit().env));
  });

  test("a base that is really missing on origin still falls back to the local branch", async () => {
    const repo = prRepo({ beforeBranch: (r) => git(r, "branch", "integration") });
    expectPermit(await runHook(PR_HOOK, repo, bareTranscript(), "gh pr create --fill --base integration", fakeGit().env));
  });
});

/** The branch's remote is `upstream`, whose branch holds other code; origin holds HEAD. */
function upstreamRepo(): string {
  const repo = prRepo();
  const other = mkdirs(join(tempDir("up"), "up.git"));
  git(other, "init", "-q", "--bare", "-b", "main");
  git(repo, "remote", "add", "upstream", `file://${other}`);
  git(repo, "push", "-q", "upstream", `main:refs/heads/${BRANCH}`);
  git(repo, "config", `branch.${BRANCH}.remote`, "upstream");
  return repo;
}

const REMOTE_READ = `config --get branch\\.${BRANCH}\\.remote`;

describe("AC-STE-974.7 — the remote read falls back only when no remote is configured", () => {
  test("CONTROL healthy git: graded against upstream, refused", async () => {
    expectRefused(await runHook(PR_HOOK, upstreamRepo(), bareTranscript(), PR, fakeGit().env));
  });

  test.each([["killed"], ["exit127"], ["timeout"]] as const)("%s on the remote read alone: no shortcut", async (failure) => {
    const b = broken(failure, REMOTE_READ);
    expectRefused(await runHook(PR_HOOK, upstreamRepo(), bareTranscript(), PR, b.env));
    expect(b.fake!.calls().some((c) => c.includes("config --get branch."))).toBe(true);
  });

  test("no configured remote still means origin", async () => {
    const repo = prRepo({ push: false });
    git(repo, "push", "-q", "origin", BRANCH);
    expectPermit(await runHook(PR_HOOK, repo, bareTranscript(), PR, fakeGit().env));
  });
});

/** An archive-only branch that tracks the local `main`; origin's branch holds HEAD or other code. */
function dotRemoteRepo(origin: "equal" | "differs"): string {
  const repo = prRepo();
  if (origin === "differs") git(repo, "push", "-q", "-f", "origin", `main:refs/heads/${BRANCH}`);
  git(repo, "config", `branch.${BRANCH}.remote`, ".");
  git(repo, "config", `branch.${BRANCH}.merge`, "refs/heads/main");
  return repo;
}

describe("AC-STE-974.13 — a branch whose remote is `.` gets no archive-only shortcut", () => {
  test.each([["differs"], ["equal"]] as const)("origin %s: refused, with the cause and the remedy", async (origin) => {
    const r = await runHook(PR_HOOK, dotRemoteRepo(origin), bareTranscript(), PR, fakeGit().env);
    expectRefused(r);
    expect(r.stderr, show(r)).toMatch(/tracks a local branch/i);
    expect(r.stderr, show(r)).toContain("git push -u");
  });

  test("pushed with an upstream on the real remote, the shortcut is back", async () => {
    const repo = dotRemoteRepo("equal");
    git(repo, "push", "-q", "-u", "origin", BRANCH);
    expectPermit(await runHook(PR_HOOK, repo, bareTranscript(), PR, fakeGit().env));
  });

  test("with spec-review evidence the request passes", async () => {
    const repo = dotRemoteRepo("equal");
    expectPermit(await runHook(PR_HOOK, repo, evidence(repo, "spec-review"), PR, fakeGit().env));
  });

  test("a branch that holds code gets the ordinary refusal, without the local-branch message", async () => {
    const repo = codeBranch();
    git(repo, "config", `branch.${BRANCH}.remote`, ".");
    git(repo, "config", `branch.${BRANCH}.merge`, "refs/heads/main");
    const r = await runHook(PR_HOOK, repo, bareTranscript(), PR, fakeGit().env);
    expectRefused(r);
    expect(r.stderr).not.toMatch(/tracks a local branch/i);
  });
});
