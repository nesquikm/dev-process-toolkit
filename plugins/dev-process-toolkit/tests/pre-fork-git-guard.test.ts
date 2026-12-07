// dpt#157: a DPT fork never mutates the shared working tree through git, and
// never starts a background run. The guard is a PreToolUse(Bash) hook that
// refuses (exit 2) only when the payload comes from a fork (`agent_id`) whose
// `agent_type` names one of this plugin's agents; the main session and the
// operator's own subagents are never touched.

import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const MODULE = join(PLUGIN_ROOT, "templates", "hooks", "_lib", "hooks", "pre-fork-git-guard.ts");
const SHIM = join(PLUGIN_ROOT, "templates", "hooks", "process", "pre-fork-git-guard.sh");

interface Run {
  exitCode: number;
  stderr: string;
}

interface PayloadOpts {
  agentId?: string;
  agentType?: string;
  background?: boolean;
}

function payload(command: string, opts: PayloadOpts = {}): string {
  const p: Record<string, unknown> = {
    session_id: "s",
    transcript_path: "/nonexistent/transcript.jsonl",
    cwd: PLUGIN_ROOT,
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command, ...(opts.background ? { run_in_background: true } : {}) },
    tool_use_id: "toolu_x",
  };
  if (opts.agentId !== undefined) p.agent_id = opts.agentId;
  if (opts.agentType !== undefined) p.agent_type = opts.agentType;
  return JSON.stringify(p);
}

function run(stdin: string, entry: string[] = ["bun", "run", MODULE]): Run {
  const r = Bun.spawnSync(entry, {
    stdin: new TextEncoder().encode(stdin),
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT },
  });
  return { exitCode: r.exitCode ?? -1, stderr: r.stderr.toString() };
}

const DPT_FORK: PayloadOpts = { agentId: "a1", agentType: "dev-process-toolkit:tdd-implementer" };

describe("dpt#157 — refused from a DPT fork", () => {
  const refused = [
    "git stash",
    "git stash push -u -m wip",
    "git stash pop",
    "git -C /tmp/x reset --hard",
    "git reset HEAD~1",
    "git checkout -- .",
    "git checkout main",
    "git checkout HEAD~1 -- src/a.ts",
    "git switch -c other",
    "git restore src/a.ts",
    "git restore --staged .",
    "git clean -fd",
    "cd /tmp && git stash",
    "true; git stash",
    "bun test || git checkout -- .",
    "bash -c 'git stash'",
    "FOO=1 git stash",
    "git -c core.pager=cat stash",
    "/usr/bin/git stash",
    // An autostash stashes the tree under another subcommand's name.
    "git pull --autostash",
    "git rebase --autostash main",
    "git merge --autostash topic",
    "git -c rebase.autoStash=true rebase main",
    "git -c rebase.autostash pull --rebase",
    "git -c merge.autoStash=yes merge topic",
  ];
  for (const command of refused) {
    test(`refuses ${JSON.stringify(command)}`, () => {
      const r = run(payload(command, DPT_FORK));
      expect(r.exitCode).toBe(2);
      // The reason names the safe alternative, so the fork can carry on.
      expect(r.stderr).toMatch(/git show|worktree/);
    });
  }

  test("refuses for every DPT agent under its prefixed name", () => {
    const names = readdirSync(join(PLUGIN_ROOT, "agents"))
      .filter((f) => f.endsWith(".md"))
      .map((f) => f.slice(0, -3));
    expect(names.length).toBeGreaterThan(0);
    for (const n of names) {
      expect(run(payload("git stash", { agentId: "a1", agentType: `dev-process-toolkit:${n}` })).exitCode).toBe(2);
    }
  });

  test("refuses a background Bash call from a DPT fork", () => {
    const r = run(payload("flutter test", { ...DPT_FORK, background: true }));
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toMatch(/background/);
  });

  // Hardening (STE-916 audit): git's option grammar, and the reader's depth bound.
  test("bare `--exec-path` takes no value, so the word after it is the subcommand", () => {
    expect(run(payload("git --exec-path stash", DPT_FORK)).exitCode).toBe(2);
  });

  test("`--attr-source` takes a value word, so the subcommand after it is read", () => {
    expect(run(payload("git --attr-source HEAD stash", DPT_FORK)).exitCode).toBe(2);
  });

  test("a shell nested past the reader's depth bound is refused, never allowed (fail closed)", () => {
    const q = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;
    let deep = "git status";
    for (let i = 0; i < 9; i++) deep = `bash -c ${q(deep)}`;
    const r = run(payload(deep, DPT_FORK));
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toMatch(/nested shell/);
    // CONTROL: one level less is read, and a read-only git call passes.
    let shallow = "git status";
    for (let i = 0; i < 8; i++) shallow = `bash -c ${q(shallow)}`;
    expect(run(payload(shallow, DPT_FORK)).exitCode).toBe(0);
  });

  test("the shipped shim refuses as the module does", () => {
    expect(run(payload("git stash", DPT_FORK), [SHIM]).exitCode).toBe(2);
  });
});

describe("dpt#157 — allowed", () => {
  const readOnly = [
    "git stash list",
    "git stash show -p",
    "git show HEAD:src/a.ts",
    "git diff",
    "git status --short",
    "git log --oneline -3",
    "git rev-parse --absolute-git-dir",
    "git worktree add /tmp/x HEAD",
    "echo git stash",
    "git log --grep='git stash'",
    "bun test tests/a.test.ts",
  ];
  for (const command of readOnly) {
    test(`a DPT fork may run ${JSON.stringify(command)}`, () => {
      expect(run(payload(command, DPT_FORK)).exitCode).toBe(0);
    });
  }

  test("the main session may stash", () => {
    expect(run(payload("git stash")).exitCode).toBe(0);
  });

  test("an operator's own subagent may stash", () => {
    expect(run(payload("git stash", { agentId: "a1", agentType: "general-purpose" })).exitCode).toBe(0);
  });

  test("an operator's own agent sharing a DPT stem is not a DPT fork (bare names pass)", () => {
    for (const agentType of ["code-reviewer", "tdd-implementer", "spec-reviewer"]) {
      expect(run(payload("git stash", { agentId: "a1", agentType })).exitCode).toBe(0);
    }
    // CONTROL: the same stem under the plugin prefix is refused.
    expect(run(payload("git stash", { agentId: "a1", agentType: "dev-process-toolkit:code-reviewer" })).exitCode).toBe(2);
  });

  test("an autostash turned off, and pull/rebase/merge without one, pass", () => {
    for (const command of ["git pull --no-autostash", "git -c rebase.autoStash=false rebase main", "git merge topic", "git -c core.pager=cat pull"]) {
      expect(run(payload(command, DPT_FORK)).exitCode).toBe(0);
    }
  });

  test("a fork with no agent_type is not a DPT fork", () => {
    expect(run(payload("git stash", { agentId: "a1" })).exitCode).toBe(0);
  });

  test("the main session may run in the background", () => {
    expect(run(payload("flutter test", { background: true })).exitCode).toBe(0);
  });

  test("empty or unparseable stdin fails open", () => {
    expect(run("").exitCode).toBe(0);
    expect(run("{not json").exitCode).toBe(0);
  });
});

describe("STE-916 hardening — a command the reader cannot read", () => {
  test("refuseCommand fails closed when the shell reader throws (CONTROL: the same command reads and passes)", async () => {
    const { refuseCommand } = await import(MODULE);
    const throwing = (): never => {
      throw new Error("reader failed");
    };
    expect(refuseCommand("git status", PLUGIN_ROOT, throwing)).toMatch(/could not be read/);
    expect(refuseCommand("git status", PLUGIN_ROOT)).toBeNull();
  });
});
