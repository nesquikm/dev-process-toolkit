// STE-952 — the commit reader and the fork guard share one full list of git's
// value-taking global options (space forms of --config-env, --attr-source,
// --shallow-file used to read as "no commit" / as the subcommand).

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveCommitTarget } from "../adapters/_shared/src/commit_target_repo";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const GATE_MODULE = join(PLUGIN_ROOT, "templates", "hooks", "_lib", "hooks", "pre-commit-gate-check.ts");
const GUARD_MODULE = join(PLUGIN_ROOT, "templates", "hooks", "_lib", "hooks", "pre-fork-git-guard.ts");
const READER_SRC = join(PLUGIN_ROOT, "adapters", "_shared", "src", "commit_target_repo.ts");
const SHARED_SRC = join(PLUGIN_ROOT, "adapters", "_shared", "src", "git_global_options.ts");

let tmpRoot: string;
beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "ste-952-"));
});
afterEach(() => {
  if (tmpRoot && existsSync(tmpRoot)) rmSync(tmpRoot, { recursive: true, force: true });
});

// A fake roots resolver and alias lookup keep the reader off the filesystem and git config.
const roots = (d: string) => d;
const noAlias = () => null;
function isCommit(command: string): boolean {
  return resolveCommitTarget(command, "/work/repo", roots as never, noAlias as never).isCommit;
}

function gateRun(command: string): number {
  const transcript = join(tmpRoot, "transcript.jsonl");
  writeFileSync(transcript, JSON.stringify({ type: "tool_use", name: "Bash", input: { command: "ls" } }) + "\n");
  const stdin = JSON.stringify({
    session_id: "s1",
    transcript_path: transcript,
    cwd: tmpRoot,
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command },
  });
  const r = Bun.spawnSync(["bun", "run", GATE_MODULE], {
    stdin: new TextEncoder().encode(stdin),
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT },
  });
  return r.exitCode ?? -1;
}

function guardRun(command: string): number {
  const stdin = JSON.stringify({
    session_id: "s",
    transcript_path: "/nonexistent/transcript.jsonl",
    cwd: PLUGIN_ROOT,
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command },
    tool_use_id: "toolu_x",
    agent_id: "a1",
    agent_type: "dev-process-toolkit:tdd-implementer",
  });
  const r = Bun.spawnSync(["bun", "run", GUARD_MODULE], {
    stdin: new TextEncoder().encode(stdin),
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT },
  });
  return r.exitCode ?? -1;
}

describe("AC-STE-952.1 — space forms of --config-env and --attr-source are commits", () => {
  test("resolveCommitTarget: --config-env a.b=HOME commit", () => {
    expect(isCommit("git --config-env a.b=HOME commit -m x")).toBe(true);
  });
  test("resolveCommitTarget: --attr-source HEAD commit", () => {
    expect(isCommit("git --attr-source HEAD commit -m x")).toBe(true);
  });
  test("the = forms stay commits", () => {
    expect(isCommit("git --config-env=a.b=HOME commit -m x")).toBe(true);
    expect(isCommit("git --attr-source=HEAD commit -m x")).toBe(true);
  });
  test("allow twin: a non-commit subcommand after the same option is no commit", () => {
    expect(isCommit("git --attr-source HEAD status")).toBe(false);
  });
  test("gate hook refuses --config-env space form with no gate run", () => {
    expect(gateRun("git --config-env a.b=HOME commit -m x")).toBe(2);
  });
  test("gate hook refuses --attr-source space form with no gate run", () => {
    expect(gateRun("git --attr-source HEAD commit -m x")).toBe(2);
  });
  test("gate hook refuses a plain commit (control)", () => {
    expect(gateRun("git commit -m x")).toBe(2);
  });
  test("gate hook allows --attr-source HEAD status (twin)", () => {
    expect(gateRun("git --attr-source HEAD status")).toBe(0);
  });
});

describe("AC-STE-952.2 — one shared list", () => {
  test("the shared module exports all eight options", async () => {
    const mod = await import("../adapters/_shared/src/git_global_options");
    const list = [...(mod.GIT_VALUE_GLOBAL_OPTIONS as Iterable<string>)].sort();
    expect(list).toEqual(
      ["--attr-source", "--config-env", "--git-dir", "--namespace", "--shallow-file", "--work-tree", "-C", "-c"].sort(),
    );
  });
  test("the shared list excludes --exec-path, --super-prefix and --list-cmds", async () => {
    const mod = await import("../adapters/_shared/src/git_global_options");
    const set = new Set<string>(mod.GIT_VALUE_GLOBAL_OPTIONS as Iterable<string>);
    expect(set.has("--exec-path")).toBe(false);
    expect(set.has("--super-prefix")).toBe(false);
    expect(set.has("--list-cmds")).toBe(false);
  });
  test("the shared module file exists", () => {
    expect(existsSync(SHARED_SRC)).toBe(true);
  });
  for (const [name, file] of [
    ["commit reader", READER_SRC],
    ["fork guard", GUARD_MODULE],
  ] as const) {
    test(`${name} carries no own Set literal of the value-taking options`, () => {
      const src = readFileSync(file, "utf8");
      const own = src
        .split("\n")
        .filter((l) => /new Set\(\[/.test(l) && /"--namespace"|"--config-env"|"--attr-source"|"--shallow-file"/.test(l));
      expect(own).toEqual([]);
    });
    test(`${name} imports the shared module`, () => {
      expect(readFileSync(file, "utf8")).toContain("git_global_options");
    });
  }
});

describe("AC-STE-952.3 — --shallow-file, and --exec-path swallows no word", () => {
  test("resolveCommitTarget: --shallow-file x commit is a commit", () => {
    expect(isCommit("git --shallow-file x commit -m x")).toBe(true);
  });
  test("gate hook refuses --shallow-file x commit with no gate run", () => {
    expect(gateRun("git --shallow-file x commit -m x")).toBe(2);
  });
  test("fork guard refuses git --shallow-file x stash", () => {
    expect(guardRun("git --shallow-file x stash")).toBe(2);
  });
  test("fork guard allows git --shallow-file x status (twin)", () => {
    expect(guardRun("git --shallow-file x status")).toBe(0);
  });
  test("--exec-path version keeps version as the subcommand: no commit read", () => {
    expect(isCommit("git --exec-path version")).toBe(false);
  });
  test("--exec-path swallows no word: --exec-path commit is a commit", () => {
    expect(isCommit("git --exec-path commit -m x")).toBe(true);
  });
  test("fork guard: --exec-path stash is refused (swallows no word)", () => {
    expect(guardRun("git --exec-path stash")).toBe(2);
  });
  test("fork guard allows git --exec-path version", () => {
    expect(guardRun("git --exec-path version")).toBe(0);
  });
});
