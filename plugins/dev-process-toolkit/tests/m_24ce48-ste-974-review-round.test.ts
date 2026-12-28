// STE-974 (M_24ce48) — cases found while reading the finished change: the
// provided files do not cover them. AC-STE-974.1, .4, .6, .9, .10, .13.

import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { applyArchiveMove, FR_ACTIVE_PATH, frText, makeArchiveRepo } from "./_archive_only_fixture";
import { runFrontDoor } from "./_gate_receipt_fixture";
import {
  bareTranscript,
  broken,
  cleanup,
  codeRepo,
  CRASH,
  fakeGit,
  GATE_HOOK,
  git,
  gitSays,
  HOOKS,
  mkdirs,
  PR_HOOK,
  runBun,
  runHook,
  SHORT_LIMIT_MS,
  show,
  SID,
  skillRecords,
  SRC,
  stageCode,
  stageNewTest,
  TDD_HOOK,
  tempDir,
  writeAt,
  writeTranscript,
  type Failure,
} from "./_m_24ce48_ste974_fixture";
import { cleanupTemps, makeRelayWorld, permitProblem, PLUGIN_ROOT, refusalProblem, runRelay, SPEC_REVIEW } from "./_m_b2fdc0_ste733_fixture";

setDefaultTimeout(90_000);
afterEach(() => {
  cleanup();
  cleanupTemps();
});

const COMMIT = "git commit -m x";
const FOUR: Failure[] = ["killed", "exit127", "cannot-start", "missing"];

/** A session whose receipt call for `target` is chained to another command. */
function chainedEvidence(target: string, skill: "gate-check" | "tdd", extra: unknown[] = []): string {
  const r = runFrontDoor(skill, target, SID);
  if (r.exitCode !== 0) throw new Error(`front door ${skill}: ${r.stderr}`);
  const command = `echo start && bun run "\${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/gate_receipt.ts" ${skill} "${target}"`;
  return writeTranscript([
    ...skillRecords(skill),
    { type: "assistant", timestamp: new Date().toISOString(), message: { content: [{ type: "tool_use", id: "bash-974r", name: "Bash", input: { command } }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "bash-974r", is_error: false, content: `start\n${r.stdout}` }] } },
    ...extra,
  ]);
}

describe("AC-STE-974.6 — a receipt from a chained command stays valid when git fails", () => {
  function staged(): string {
    const repo = codeRepo();
    stageCode(repo);
    return repo;
  }

  test("CONTROL healthy git: permitted for its own checkout, refused for another", async () => {
    const repo = staged();
    const own = await runHook(GATE_HOOK, repo, chainedEvidence(repo, "gate-check"), COMMIT, fakeGit().env);
    expect(own.exitCode, show(own)).toBe(0);
    const other = await runHook(GATE_HOOK, staged(), chainedEvidence(repo, "gate-check"), COMMIT, fakeGit().env);
    expect(other.exitCode, show(other)).toBe(2);
  });

  test.each(FOUR.map((f) => [f] as const))("%s: permitted", async (failure: Failure) => {
    const repo = staged();
    const transcript = chainedEvidence(repo, "gate-check");
    const r = await runHook(GATE_HOOK, repo, transcript, COMMIT, broken(failure).env);
    expect(r.exitCode, show(r)).toBe(0);
  });

  test.each(FOUR.map((f) => [f] as const))("%s: a receipt for another checkout is still refused", async (failure: Failure) => {
    const transcript = chainedEvidence(codeRepo(), "gate-check");
    const r = await runHook(GATE_HOOK, staged(), transcript, COMMIT, broken(failure).env);
    expect(r.exitCode, show(r)).toBe(2);
  });
});

describe("AC-STE-974.9 — a git call that times out inside the evidence check", () => {
  /**
   * A red-before line covers the staged test. This checkout holds a /tdd receipt
   * that no call announced; the announced one is another checkout's.
   */
  function world(): { repo: string; other: string; transcript: string } {
    const repo = codeRepo();
    stageNewTest(repo);
    const own = runFrontDoor("tdd", repo, SID);
    if (own.exitCode !== 0) throw new Error(own.stderr);
    const other = codeRepo();
    const proof = { type: "assistant", message: { content: [{ type: "text", text: `dpt-red-before-proof: repo=${repo} tests/b.test.ts` }] } };
    return { repo, other, transcript: chainedEvidence(other, "tdd", [proof]) };
  }

  test("CONTROL healthy git: the line passes, and the evidence check asks git about the other checkout", async () => {
    const w = world();
    const fake = fakeGit();
    const r = await runHook(TDD_HOOK, w.repo, w.transcript, COMMIT, fake.env);
    expect(r.exitCode, show(r)).toBe(0);
    expect(fake.calls().some((c) => c.includes(w.other)), fake.calls().join("\n")).toBe(true);
  });

  test("that call times out: refused, with the limit", async () => {
    const w = world();
    const b = broken("timeout", w.other);
    const r = await runHook(TDD_HOOK, w.repo, w.transcript, COMMIT, b.env);
    expect(b.fake!.sleepers().length, b.fake!.calls().join("\n")).toBeGreaterThan(0);
    expect(r.exitCode, show(r)).toBe(2);
    expect(gitSays(r.stderr, /longer than/i), show(r)).toBe(true);
  });
});

describe("AC-STE-974.1 / .4 — the walk names a symlinked checkout as git does", () => {
  async function topOf(dir: string, env: Record<string, string>): Promise<string> {
    const probe = join(tempDir("probe"), "probe.ts");
    writeFileSync(probe, `import { gitTopLevel } from ${JSON.stringify(join(HOOKS, "pre-tracker-write-gate.ts"))};\nconsole.log("TOP " + gitTopLevel(${JSON.stringify(dir)}));\n`);
    const r = await runBun([probe], { cwd: dir, env });
    return r.stdout.split("\n").find((l) => l.startsWith("TOP "))?.slice(4) ?? show(r);
  }

  test.each([["healthy"], ["killed"], ["missing"]] as const)("%s git: one spelling, the real one", async (state) => {
    const repo = codeRepo();
    const link = join(tempDir("link"), "repo");
    symlinkSync(repo, link);
    expect(await topOf(link, state === "healthy" ? fakeGit().env : broken(state).env)).toBe(repo);
  });
});

describe("AC-STE-974.13 — the relay gives a branch whose remote is `.` nothing either", () => {
  test("CONTROL: the relay permits a pushed branch", async () => {
    expect(permitProblem(await runRelay(PLUGIN_ROOT, makeRelayWorld()))).toBeNull();
  });

  test("remote `.`: refused", async () => {
    const w = makeRelayWorld({ head: "remote-behind" });
    git(w.repo, "config", "branch.feature/x.remote", ".");
    expect(refusalProblem(await runRelay(PLUGIN_ROOT, w), SPEC_REVIEW)).toBeNull();
  });
});

describe("AC-STE-974.6 — git disappears right before the hook asks the remote", () => {
  test("an archive-only request is refused, not crashed through", async () => {
    const root = tempDir("vanish");
    const bare = mkdirs(join(root, "remote.git"));
    git(bare, "init", "-q", "--bare", "-b", "main");
    const repo = makeArchiveRepo(join(root, "repo"));
    git(repo, "remote", "add", "origin", `file://${bare}`);
    git(repo, "push", "-q", "origin", "main");
    git(repo, "fetch", "-q", "origin");
    git(repo, "remote", "set-head", "origin", "main");
    git(repo, "checkout", "-q", "-b", "chore/vanish");
    applyArchiveMove(repo);
    git(repo, "commit", "-q", "-m", "chore: archive");
    git(repo, "push", "-q", "-u", "origin", "chore/vanish");
    // The last local call before `ls-remote` reads core.sshCommand: this git answers it and removes itself.
    const bin = tempDir("bin");
    const fake = join(bin, "git");
    writeFileSync(fake, `#!/bin/sh\ncase "$*" in *core.sshCommand*) /bin/rm -f "$0" ;; esac\nexec '${Bun.which("git")}' "$@"\n`);
    chmodSync(fake, 0o755);
    const r = await runHook(PR_HOOK, repo, bareTranscript(), "gh pr create --title t --body b", { PATH: bin, GIT_SSH: "", GIT_SSH_COMMAND: "" });
    expect(existsSync(fake), "the fake git was asked for core.sshCommand").toBe(false);
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr, show(r)).not.toMatch(CRASH);
    expect(gitSays(r.stderr, /start/i), show(r)).toBe(true);
  });
});

describe("AC-STE-974.10 — runLocalGit's optional environment", () => {
  /** What a child git sees of two variables, and what the process keeps. */
  async function childEnv(call: string): Promise<Record<string, string>> {
    const bin = tempDir("envbin");
    writeFileSync(join(bin, "git"), '#!/bin/sh\necho "A=${DPT_974_A-unset} B=${DPT_974_B-unset}"\n', { mode: 0o755 });
    const probe = join(tempDir("probe"), "probe.ts");
    writeFileSync(probe, `import { runLocalGit } from ${JSON.stringify(join(SRC, "local_git_limit.ts"))};\nprocess.stdout.write(${call}.stdout.toString());\nprocess.stdout.write("OWN=" + process.env.DPT_974_A + "\\n");\n`);
    const r = await runBun([probe], { cwd: bin, env: { PATH: `${bin}:${process.env.PATH ?? ""}`, DPT_974_A: "parent" } });
    const m = /^A=(.*) B=(.*)\nOWN=(.*)\n$/.exec(r.stdout);
    return m ? { a: m[1]!, b: m[2]!, own: m[3]! } : { failed: `${r.stdout}\n${show(r)}` };
  }

  test("left out: the child gets the environment of the process", async () => {
    expect(await childEnv(`runLocalGit(["x"])`)).toEqual({ a: "parent", b: "unset", own: "parent" });
  });

  test("a value sets a variable, undefined removes one, and the process keeps its own", async () => {
    expect(await childEnv(`runLocalGit(["x"], undefined, undefined, { DPT_974_A: undefined, DPT_974_B: "set" })`)).toEqual({ a: "unset", b: "set", own: "parent" });
  });
});

// ------------------------------------------------------------- a cut-off list

type Ending = "complete" | "killed" | "timeout" | "error exit" | "no last separator";

/** A git that answers calls matching `match` with `bytes`, then ends as told. */
function halfGit(match: string, bytes: Buffer, ending: Ending): Record<string, string> {
  const bin = tempDir("half");
  const out = ending === "no last separator" ? bytes.subarray(0, bytes.length - 1) : bytes;
  writeFileSync(join(bin, "out"), out);
  const after = { complete: "exit 0", "no last separator": "exit 0", killed: "kill -KILL $$", "error exit": "exit 1", timeout: "exec /bin/sleep 20" }[ending];
  writeFileSync(
    join(bin, "git"),
    `#!/bin/sh\nif printf '%s\\n' "$*" | /usr/bin/grep -Eq -e '${match}'; then /bin/cat '${join(bin, "out")}'; ${after}; fi\nexec '${Bun.which("git")}' "$@"\n`,
    { mode: 0o755 },
  );
  return { PATH: `${bin}:${process.env.PATH ?? ""}`, ...(ending === "timeout" ? { DPT_LOCAL_GIT_LIMIT_MS: String(SHORT_LIMIT_MS) } : {}) };
}

/** What the real git prints, without the entry of the code file at its end. */
function withoutCode(repo: string, args: string[]): Buffer {
  const full = spawnSync("git", ["-C", repo, ...args]).stdout;
  const tail = args.includes("--name-status") ? "M\0src/app.ts\0" : "src/app.ts\0";
  if (!full.toString().endsWith(tail) || full.length === tail.length) throw new Error(`fixture: ${JSON.stringify(full.toString())}`);
  return full.subarray(0, full.length - tail.length);
}

interface HalfWorld {
  name: string;
  hook: string;
  command: string;
  match: string;
  make: () => { repo: string; bytes: Buffer };
}

const HALF: HalfWorld[] = [
  {
    name: "archive-only commit",
    hook: GATE_HOOK,
    command: COMMIT,
    match: "--cached --name-status -z$",
    make: () => {
      const repo = makeArchiveRepo(join(tempDir("half-a"), "repo"));
      applyArchiveMove(repo);
      stageCode(repo);
      return { repo, bytes: withoutCode(repo, ["diff", "-M", "--cached", "--name-status", "-z"]) };
    },
  },
  {
    name: "spec-only commit",
    hook: GATE_HOOK,
    command: COMMIT,
    match: "--no-renames --name-only -z$",
    make: () => {
      const repo = makeArchiveRepo(join(tempDir("half-s"), "repo"));
      writeAt(repo, FR_ACTIVE_PATH, frText({ summary: ["Reworded."] }));
      stageCode(repo);
      return { repo, bytes: withoutCode(repo, ["diff", "--cached", "--no-renames", "--name-only", "-z"]) };
    },
  },
  {
    name: "archive-only PR",
    hook: PR_HOOK,
    command: "gh pr create --fill --base main",
    match: "HEAD --name-status -z$",
    make: () => {
      const root = tempDir("half-p");
      const bare = mkdirs(join(root, "remote.git"));
      git(bare, "init", "-q", "--bare", "-b", "main");
      const repo = makeArchiveRepo(join(root, "repo"));
      git(repo, "remote", "add", "origin", `file://${bare}`);
      git(repo, "push", "-q", "origin", "main");
      git(repo, "fetch", "-q", "origin");
      git(repo, "checkout", "-q", "-b", "fix/x");
      applyArchiveMove(repo);
      stageCode(repo);
      git(repo, "commit", "-q", "-m", "feat: code beside an archive move");
      git(repo, "push", "-q", "-u", "origin", "fix/x");
      return { repo, bytes: withoutCode(repo, ["diff", "-M", "main", "HEAD", "--name-status", "-z"]) };
    },
  },
];

describe("AC-STE-974.7 — a list git did not finish is a failed read, never the whole list", () => {
  for (const w of HALF) {
    test(`${w.name}, CONTROL: the real list is refused, and the short one passes when git ends it properly`, async () => {
      const { repo, bytes } = w.make();
      const real = await runHook(w.hook, repo, bareTranscript(), w.command);
      expect(real.exitCode, show(real)).toBe(2);
      const short = await runHook(w.hook, repo, bareTranscript(), w.command, halfGit(w.match, bytes, "complete"));
      expect(short.exitCode, show(short)).toBe(0);
    });

    test.each([["killed"], ["timeout"], ["error exit"], ["no last separator"]] as const)(`${w.name}, half a list, then %s: refused`, async (ending) => {
      const { repo, bytes } = w.make();
      const r = await runHook(w.hook, repo, bareTranscript(), w.command, halfGit(w.match, bytes, ending));
      expect(r.exitCode, show(r)).toBe(2);
    });
  }

  test("an empty list with exit 0 is a complete, empty list", async () => {
    const repo = codeRepo();
    const probe = join(tempDir("probe"), "probe.ts");
    writeFileSync(probe, `import { runLocalGit } from ${JSON.stringify(join(SRC, "local_git_limit.ts"))};\nconst r = runLocalGit(["diff", "--cached", "--name-only", "-z"]);\nconsole.log(JSON.stringify({ ok: r.ok, length: r.stdout.length, exitCode: r.exitCode, failure: r.failure }));\n`);
    const r = await runBun([probe], { cwd: repo });
    expect(r.stdout.trim(), show(r)).toBe('{"ok":true,"length":0,"exitCode":0,"failure":""}');
    const hook = await runHook(TDD_HOOK, repo, bareTranscript(), COMMIT);
    expect({ exit: hook.exitCode, stderr: hook.stderr }).toEqual({ exit: 0, stderr: "" });
  });

  test("/tdd hook: a staged names list without its last separator gives the reminder", async () => {
    const repo = codeRepo();
    stageNewTest(repo);
    const r = await runHook(TDD_HOOK, repo, bareTranscript(), COMMIT, halfGit("--name-only -z$", Buffer.from("README.md\0"), "no last separator"));
    expect(r.exitCode, show(r)).toBe(1);
    expect(r.stderr).toContain("Reminder:");
  });

  test("/tdd hook: a placeholder's status read that ends in an error exempts nothing", async () => {
    const repo = codeRepo();
    writeAt(repo, "tests/.placeholder.test.ts", "// a real test under this name\n");
    git(repo, "add", "-A");
    const r = await runHook(TDD_HOOK, repo, bareTranscript(), COMMIT, halfGit("--name-status -- ", Buffer.from("D\ttests/.placeholder.test.ts\n"), "error exit"));
    expect(r.exitCode, show(r)).toBe(2);
  });
});

// ------------------------------------------------------------- after the review

/** Run `expression` over the named exports of `module` in a child of its own; its JSON. */
async function evaluate(module: string, names: string, expression: string, cwd: string, env: Record<string, string>): Promise<unknown> {
  const probe = join(tempDir("probe"), "probe.ts");
  writeFileSync(probe, `import { ${names} } from ${JSON.stringify(join(SRC, module))};\nconsole.log("GOT " + JSON.stringify(${expression}));\n`);
  const r = await runBun([probe], { cwd, env });
  const line = r.stdout.split("\n").find((l) => l.startsWith("GOT "));
  if (r.exitCode !== 0 || line === undefined) throw new Error(show(r));
  return JSON.parse(line.slice(4));
}

describe("AC-STE-974.7 — the merge door never reads a cut-off conflict list", () => {
  /** A conflict in tests/k.test.tsx, resolved by hand, and a hand edit of tests/k.test.ts beside it. */
  function conflicted(): { repo: string; list: Buffer } {
    const repo = codeRepo();
    writeAt(repo, "tests/k.test.ts", "// k\n");
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", "base");
    git(repo, "checkout", "-q", "-b", "feature");
    writeAt(repo, "tests/k.test.tsx", "// feature\n");
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", "feature");
    git(repo, "checkout", "-q", "main");
    writeAt(repo, "tests/k.test.tsx", "// main\n");
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", "main");
    git(repo, "checkout", "-q", "feature");
    spawnSync("git", ["-C", repo, "merge", "--no-ff", "--no-commit", "main"]);
    writeAt(repo, "tests/k.test.tsx", "// resolved\n");
    writeAt(repo, "tests/k.test.ts", "// edited by hand\n");
    git(repo, "add", "-A");
    const r = spawnSync("git", ["-C", repo, "merge-tree", "--write-tree", "--name-only", "-z", "HEAD", "MERGE_HEAD"]);
    if (r.status !== 1) throw new Error(`fixture: merge-tree exited ${r.status}`);
    return { repo, list: r.stdout };
  }
  const classes = (repo: string, env: Record<string, string>) =>
    evaluate("merge_provenance.ts", "mergeDoorClasses", `[...((await mergeDoorClasses(${JSON.stringify(repo)}, ["tests/k.test.ts", "tests/k.test.tsx"])) ?? [["unread", ""]])]`, repo, env);

  test("CONTROL: the whole list tells the conflict from the hand edit", async () => {
    const { repo } = conflicted();
    expect(await classes(repo, {})).toEqual([["tests/k.test.ts", "merge-adaptation"], ["tests/k.test.tsx", "conflict-resolved"]]);
  });

  test("a name cut to another staged test's name does not make that test a resolved conflict", async () => {
    const { repo, list } = conflicted();
    const cut = list.subarray(0, list.indexOf("tests/k.test.tsx") + "tests/k.test.ts".length);
    expect(cut.toString().endsWith("\0tests/k.test.ts")).toBe(true);
    expect(await classes(repo, halfGit("merge-tree", cut, "error exit"))).toEqual([["unread", ""]]);
  });
});

describe("AC-STE-974.7 — \"no such alias\" is git's own answer only", () => {
  const alias = (env: Record<string, string>) => {
    const repo = codeRepo();
    git(repo, "config", "alias.ci", "commit");
    return evaluate("commit_target_repo.ts", "gitAliasOf", `["ci", "nope"].map((n) => gitAliasOf(${JSON.stringify(repo)}, n) ?? String(gitAliasOf(${JSON.stringify(repo)}, n)))`, repo, env);
  };
  const LIST = "get-regexp";

  test("CONTROL: a whole list names the alias and the missing one", async () => {
    expect(await alias({})).toEqual(["commit", "null"]);
  });
  test("CONTROL: exit 1 with no output means none defined", async () => {
    expect(await alias(halfGit(LIST, Buffer.from(""), "error exit"))).toEqual(["null", "null"]);
  });
  test("exit 1 with output is unreadable", async () => {
    expect(await alias(halfGit(LIST, Buffer.from("alias.a\nstatus\0"), "error exit"))).toEqual(["undefined", "undefined"]);
  });
  test("a list without its last separator is unreadable", async () => {
    expect(await alias(halfGit(LIST, Buffer.from("alias.a\nstatus\0alias.ci\ncom"), "no last separator"))).toEqual(["undefined", "undefined"]);
  });
});

describe("AC-STE-974.7 — an unset git setting is unset, whatever git writes to stderr", () => {
  function pushed(upstream: boolean): string {
    const root = tempDir("trace");
    const bare = mkdirs(join(root, "remote.git"));
    git(bare, "init", "-q", "--bare", "-b", "main");
    const repo = makeArchiveRepo(join(root, "repo"));
    git(repo, "remote", "add", "origin", `file://${bare}`);
    git(repo, "push", "-q", "origin", "main");
    git(repo, "fetch", "-q", "origin");
    git(repo, "remote", "set-head", "origin", "main");
    git(repo, "checkout", "-q", "-b", "chore/trace");
    applyArchiveMove(repo);
    git(repo, "commit", "-q", "-m", "chore: archive");
    git(repo, "push", "-q", ...(upstream ? ["-u"] : []), "origin", "chore/trace");
    return repo;
  }
  test.each([["with an upstream", true], ["without an upstream", false]] as const)("GIT_TRACE=1, a pushed archive-only PR %s: passes", async (_n, upstream) => {
    const r = await runHook(PR_HOOK, pushed(upstream), bareTranscript(), "gh pr create --title t --body b", { GIT_TRACE: "1", GIT_SSH: "", GIT_SSH_COMMAND: "" });
    expect({ exit: r.exitCode, stderr: r.stderr }).toEqual({ exit: 0, stderr: "" });
  });
});
