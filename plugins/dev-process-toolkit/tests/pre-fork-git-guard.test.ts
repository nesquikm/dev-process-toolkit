// dpt#157: a DPT fork never mutates the shared working tree through git, and
// never starts a background run. The guard is a PreToolUse(Bash) hook that
// refuses (exit 2) only when the payload comes from a fork (`agent_id`) whose
// `agent_type` names one of this plugin's agents; the main session and the
// operator's own subagents are never touched.

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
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
    // An autostash stashes the tree under another subcommand's name, and git
    // turns it on from config the guard cannot see, so pull, rebase and merge
    // are refused outright (STE-936); these rows stay refused either way.
    "git pull --autostash",
    "git rebase --autostash main",
    "git merge --autostash topic",
    "git -c rebase.autoStash=true rebase main",
    "git -c rebase.autostash pull --rebase",
    "git -c merge.autoStash=yes merge topic",
    // A plain call: the operator's own git config may set rebase.autoStash.
    "git pull --rebase",
    "git rebase main",
    "git merge topic",
    "git config rebase.autostash true && git rebase main",
    // Abbreviated options git accepts as --autostash.
    "git rebase --autost main",
    "git merge --autosta topic",
    "git pull --rebase --autost",
    // Any boolean spelling git reads as true.
    "git -c rebase.autostash=2 rebase main",
    "git -c rebase.autostash=-1 rebase main",
    "git -c rebase.autostash=0x1 rebase main",
    "git -c rebase.autostash=1k rebase main",
    // Config from the environment or --config-env.
    "GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=rebase.autostash GIT_CONFIG_VALUE_0=true git rebase main",
    "GIT_CONFIG_PARAMETERS=\"'rebase.autostash'='true'\" git rebase main",
    "git --config-env=rebase.autostash=V rebase main",
    // The last autostash word wins in git, so a later --autostash undoes --no-autostash.
    "git rebase --no-autostash --autostash main",
    "git rebase --no-autostash --autost main",
    // A --no-autostash after `--` is a pathspec, not an option.
    "git merge topic -- --no-autostash",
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

// Amended by AC-STE-936.7 (M_f406bd): the `--no-autostash` rows below were allow pins (a fork's
// `git pull --no-autostash` passed); they are inverted to refusals. Negative control: the refusal keys
// on the subcommand, so the option's text in a read-only call still passes.
describe("AC-STE-936.1 — pull, rebase and merge are refused outright, --no-autostash or not", () => {
  const cases: Array<[string, string]> = [
    ["git pull", "pull"],
    ["git pull --no-autostash", "pull"],
    ["git pull --rebase --no-autostash", "pull"],
    ["git rebase --no-autostash main", "rebase"],
    ["git merge --no-autostash topic", "merge"],
    ["git -c rebase.autoStash=false rebase --no-autostash main", "rebase"],
  ];
  for (const [command, sub] of cases) {
    test(`refuses ${JSON.stringify(command)} naming the subcommand and the shared tree`, () => {
      const r = run(payload(command, DPT_FORK));
      expect(r.exitCode).toBe(2);
      expect(r.stderr).toContain(`\`git ${sub}\` rewrites the shared working tree`);
    });
  }

  // Amended by AC-STE-936.7 (M_f406bd), AC-STE-940.9: negative control for the inverted rows above.
  test("NEGATIVE CONTROL — --no-autostash as text in a read-only call still passes", () => {
    expect(run(payload("git log --grep=--no-autostash", DPT_FORK)).exitCode).toBe(0);
    expect(run(payload("git log -1 -- --no-autostash", DPT_FORK)).exitCode).toBe(0);
  });

  test("CONTROL — git merge-base is not git merge", () => {
    expect(run(payload("git merge-base main topic", DPT_FORK)).exitCode).toBe(0);
  });
});

describe("AC-STE-936.4 — one set lists every refused subcommand", () => {
  const src = readFileSync(MODULE, "utf-8");
  test("no autostash set and no --no-autostash branch in the guard module", () => {
    expect(src).not.toMatch(/AUTOSTASHING/);
    expect(src).not.toMatch(/--no-autostash/);
  });
  test("the MUTATING set lists pull, rebase and merge", () => {
    const m = /const MUTATING = new Set\(\[([^\]]*)\]\)/.exec(src);
    expect(m).not.toBeNull();
    for (const sub of ["stash", "reset", "checkout", "switch", "restore", "clean", "pull", "rebase", "merge"]) {
      expect(m![1]).toContain(`"${sub}"`);
    }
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
    // Amended by review r5 of dpt#207 (AC-STE-940.4): `git worktree add /tmp/x HEAD` is refused now, since a
    // fork may add a worktree only under <git-dir>/dpt-scratch; the permit and refuse lists live in
    // tests/m_f406bd-ste-940-fork-prompt-followups.test.ts.
    "git worktree list",
    "echo git stash",
    "git log --grep='git stash'",
    "timeout -k 5 600 bun test tests/a.test.ts", // Amended by AC-STE-927.4 (M_29ab3f): a tdd fork's bare test run is refused now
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

  test("--autostash outside pull, rebase and merge is not an option (no false positives)", () => {
    for (const command of [
      "git log -1 -- --autostash",
      "git commit -m --autostash",
      "git merge-base main topic",
      "git log --grep=--autostash",
      "git status",
      "git diff",
    ]) {
      expect(run(payload(command, DPT_FORK)).exitCode).toBe(0);
    }
  });

  test("an operator's own (non-fork) git pull passes", () => {
    expect(run(payload("git pull")).exitCode).toBe(0);
    expect(run(payload("git pull", { agentId: "a1", agentType: "general-purpose" })).exitCode).toBe(0);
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
