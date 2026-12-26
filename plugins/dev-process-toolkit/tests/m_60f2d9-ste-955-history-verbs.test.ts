// STE-955 (M_60f2d9): a DPT fork never runs cherry-pick, revert, am or bisect (each rewrites the
// shared tree, whatever the verb), the read-tree family stays allowed, and the prose names them.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const MODULE = join(PLUGIN_ROOT, "templates", "hooks", "_lib", "hooks", "pre-fork-git-guard.ts");
const read = (rel: string): string => readFileSync(join(PLUGIN_ROOT, rel), "utf-8");

function payload(command: string, agentId?: string, agentType?: string): string {
  const p: Record<string, unknown> = {
    session_id: "s",
    transcript_path: "/nonexistent/transcript.jsonl",
    cwd: PLUGIN_ROOT,
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command },
    tool_use_id: "toolu_x",
  };
  if (agentId !== undefined) p.agent_id = agentId;
  if (agentType !== undefined) p.agent_type = agentType;
  return JSON.stringify(p);
}

function run(stdin: string): { exitCode: number; stderr: string } {
  const r = Bun.spawnSync(["bun", "run", MODULE], {
    stdin: new TextEncoder().encode(stdin),
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT },
  });
  return { exitCode: r.exitCode ?? -1, stderr: r.stderr.toString() };
}

const fork = (c: string) => run(payload(c, "a1", "dev-process-toolkit:tdd-implementer"));

describe("AC-STE-955.1 — cherry-pick, revert, am and bisect are refused from a fork", () => {
  const refused = [
    "git cherry-pick abc",
    "git cherry-pick -n abc",
    "git cherry-pick --no-commit abc",
    "git cherry-pick --abort",
    "git cherry-pick --continue",
    "git cherry-pick --skip",
    "git revert HEAD",
    "git revert -n HEAD",
    "git revert --no-commit HEAD",
    "git revert --abort",
    "git revert --continue",
    "git revert --skip",
    "git am patch.mbox",
    "git am --abort",
    "git am --continue",
    "git am --skip",
    "git bisect start",
    "git bisect reset",
    "git bisect good",
    "git bisect bad",
    "git bisect log",
    "git -C /x cherry-pick abc",
    "git -C /x revert HEAD",
    "cd /x && git am patch.mbox",
    "cd /x && git bisect start",
    "env FOO=1 git cherry-pick abc",
    "env git revert HEAD",
    "bash -c 'git revert HEAD'",
    "bash -c 'git bisect reset'",
    "git -c alias.cp=cherry-pick cp abc",
    "bounded-run 60 git revert HEAD",
  ];
  for (const command of refused) {
    test(`refuses ${JSON.stringify(command)}`, () => {
      const r = fork(command);
      expect(r.exitCode).toBe(2);
      expect(r.stderr).toMatch(/git (cherry-pick|revert|am|bisect)/);
    });
  }

  // Allow twins: the same shapes with a read-only subcommand pass.
  const allowed = [
    "git log -1",
    "git -C /x log -1",
    "cd /x && git status",
    "env FOO=1 git log -1",
    "bash -c 'git log -1'",
    "bounded-run 60 git log -1",
    "git show HEAD",
    "git rev-parse HEAD",
    // Added by the orchestrator: the alias row's twin, the same alias set to a read-only command.
    "git -c alias.cp=log cp -1",
  ];
  for (const command of allowed) {
    test(`allows ${JSON.stringify(command)}`, () => {
      expect(fork(command).exitCode).toBe(0);
    });
  }

  test("the main session (no agent_id) is not touched", () => {
    expect(run(payload("git cherry-pick abc")).exitCode).toBe(0);
    expect(run(payload("git bisect start")).exitCode).toBe(0);
  });

  test("an operator's own subagent (bare agent_type) is not touched", () => {
    expect(run(payload("git revert HEAD", "a1", "code-reviewer")).exitCode).toBe(0);
    expect(run(payload("git am p.mbox", "a1", "code-reviewer")).exitCode).toBe(0);
  });
});

describe("AC-STE-955.2 — the read-tree family stays allowed, options unparsed", () => {
  const allowed = [
    "git read-tree HEAD",
    "git read-tree -u --reset HEAD",
    "git checkout-index -f -a",
    "git update-index --refresh",
    "git apply patch.diff",
    "git apply -R patch.diff",
    "git rm -f a.txt",
    "git mv a b",
    "git merge-base main topic",
    "git merge-base --is-ancestor a b",
  ];
  for (const command of allowed) {
    test(`allows ${JSON.stringify(command)}`, () => {
      expect(fork(command).exitCode).toBe(0);
    });
  }
  test("CONTROL — the refused neighbours are still refused", () => {
    expect(fork("git am --abort").exitCode).toBe(2);
    expect(fork("git revert -n HEAD").exitCode).toBe(2);
  });
});

const FORK_FILES = [
  "agents/tdd-test-writer.md",
  "agents/tdd-implementer.md",
  "agents/tdd-refactorer.md",
  "agents/tdd-spec-reviewer.md",
  "skills/tdd-write-test/SKILL.md",
  "skills/tdd-implement/SKILL.md",
  "skills/tdd-refactor/SKILL.md",
  "skills/tdd-spec-review/SKILL.md",
];
const names = (text: string, sub: string): boolean => new RegExp(`\\bgit ${sub}(?![\\w-])`).test(text);
const NEW_FOUR = ["cherry-pick", "revert", "am", "bisect"];
const OLD_NINE = ["stash", "reset", "checkout", "switch", "restore", "clean", "pull", "rebase", "merge"];

function ruleParagraph(body: string): string | null {
  return body.split(/\n\s*\n/).find((p) => /git stash/.test(p) && /git show/.test(p)) ?? null;
}
function guardSection(): string {
  const doc = read("docs/hooks-reference.md");
  const start = doc.indexOf("### pre-fork-git-guard");
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = doc.slice(start + 1);
  const next = rest.search(/\n### /);
  return next < 0 ? rest : rest.slice(0, next);
}

describe("AC-STE-955.3 — the prose names the four and the nine", () => {
  for (const rel of FORK_FILES) {
    test(`${rel} rule paragraph names all thirteen`, () => {
      const para = ruleParagraph(read(rel));
      expect(para).not.toBeNull();
      for (const sub of [...OLD_NINE, ...NEW_FOUR]) expect(names(para!, sub)).toBe(true);
    });
  }
  test("the paragraph is identical in all eight files", () => {
    const paras = FORK_FILES.map((rel) => ruleParagraph(read(rel)));
    expect(new Set(paras).size).toBe(1);
  });
  test("the guard's remedy names the four", () => {
    const r = fork("git stash");
    expect(r.exitCode).toBe(2);
    for (const sub of NEW_FOUR) expect(r.stderr).toMatch(new RegExp(`\\b${sub}\\b`));
  });
  test("the hooks-reference section names the four and the nine", () => {
    const section = guardSection();
    for (const sub of [...OLD_NINE, ...NEW_FOUR]) expect(names(section, sub)).toBe(true);
  });
  test("the section lists what a fork can still do to the tree", () => {
    const section = guardSection();
    for (const item of [
      "read-tree -u --reset",
      "checkout-index -f -a",
      "apply -R",
      "rm -f",
      "mv",
      "commit",
      "update-ref",
      "symbolic-ref",
      "submodule update --force",
      "submodule foreach 'git stash'",
      "sparse-checkout set",
    ]) {
      expect(section).toContain(item);
    }
  });
  test("the section claims nothing beyond the refused list", () => {
    const section = guardSection();
    expect(section).not.toMatch(/(every|all) (other )?git (command|subcommand)s? that (change|rewrite|mutate)/i);
    expect(section).not.toMatch(/no other git command/i);
  });
});
