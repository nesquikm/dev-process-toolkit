// STE-954 (dpt#209) — the commit reader's side: names a git build may lack are
// not builtins (AC.4), and an alias planted by `--config-env` or by
// GIT_CONFIG_COUNT/KEY/VALUE on a non-builtin name reads as unreadable (AC.9).
// What stays open there (include.path, HOME, GIT_CONFIG_GLOBAL,
// GIT_CONFIG_PARAMETERS) is the FR's to name; the rows below only pin that
// those do not newly refuse an ordinary command.

import { describe, expect, test } from "bun:test";

import { resolveCommitTarget, type CommitTarget } from "../adapters/_shared/src/commit_target_repo";

const MAP: Record<string, string> = { "/s/a": "/s/a", "/s/b": "/s/b" };
const ROOTS = (dir: string): string | null => MAP[dir] ?? null;

function reader(map: Record<string, string> = {}): {
  read: (command: string) => CommitTarget;
  calls: Array<[string, string]>;
} {
  const calls: Array<[string, string]> = [];
  const lookup = (dir: string, name: string): string | null => {
    calls.push([dir, name]);
    return Object.hasOwn(map, name) ? (map[name] as string) : null;
  };
  return { calls, read: (command) => resolveCommitTarget(command, "/s/a", ROOTS, lookup) };
}

describe("AC-STE-954.4 — names a git build may lack are looked up", () => {
  const names = ["whatchanged", "pack-redundant", "gui", "citool", "p4", "send-email", "subtree", "history", "repo"];
  for (const name of names) {
    test(`\`git -C /s/b ${name} -m x\` is a commit when the alias says commit`, () => {
      const r = reader({ [name]: "commit" });
      const t = r.read(`git -C /s/b ${name} -m x`);
      expect({ isCommit: t.isCommit, repoRoot: t.repoRoot }).toEqual({ isCommit: true, repoRoot: "/s/b" });
      expect(r.calls).toEqual([["/s/b", name]]);
    });
    test(`allow twin: \`git -C /s/b ${name}\` aliasing status is not a commit`, () => {
      expect(reader({ [name]: "status" }).read(`git -C /s/b ${name}`).isCommit).toBe(false);
    });
  }
  test("`git -c alias.whatchanged=commit whatchanged -m x` is a commit", () => {
    expect(reader().read("git -C /s/b -c alias.whatchanged=commit whatchanged -m x").isCommit).toBe(true);
  });
  test("a literal builtin triggers no lookup", () => {
    const r = reader();
    r.read("git -C /s/b log");
    r.read("git -C /s/b commit -m x");
    expect(r.calls.length).toBe(0);
  });
});

describe("AC-STE-954.9 — config-planted aliases read as unreadable", () => {
  const planted = [
    "git --config-env=alias.ci=CIVAR -C /s/b ci -m x",
    "git --config-env alias.ci=CIVAR -C /s/b ci -m x",
    "GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=alias.ci GIT_CONFIG_VALUE_0=commit git -C /s/b ci -m x",
    "env GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=alias.ci GIT_CONFIG_VALUE_0=commit git -C /s/b ci -m x",
  ];
  for (const cmd of planted) {
    test(`fails closed: ${cmd}`, () => {
      const t = reader().read(cmd);
      expect({ cmd, isCommit: t.isCommit, repoRoot: t.repoRoot }).toEqual({ cmd, isCommit: true, repoRoot: null });
      expect(String(t.unresolved)).toContain("alias");
    });
  }

  const keeps: Array<[string, boolean, string | null]> = [
    ["git --config-env=alias.ci=CIVAR -C /s/b commit -m x", true, "/s/b"],
    ["git --config-env=user.name=V -C /s/b ci -m x", false, null],
    ["git --config-env=user.name=V -C /s/b commit -m x", true, "/s/b"],
    ["GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=user.name GIT_CONFIG_VALUE_0=x git -C /s/b commit -m x", true, "/s/b"],
    ["GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=user.name GIT_CONFIG_VALUE_0=x git -C /s/b ci -m x", false, null],
    ["GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=alias.ci GIT_CONFIG_VALUE_0=commit git -C /s/b status", false, null],
    ["GIT_CONFIG_GLOBAL=/x/y git lfs pull", false, null],
    ["GIT_CONFIG_GLOBAL=/x/y git -C /s/b commit -m x", true, "/s/b"],
    ["git -C /s/b lfs pull", false, null],
  ];
  for (const [cmd, isCommit, repoRoot] of keeps) {
    test(`keeps its verdict: ${cmd}`, () => {
      const t = reader().read(cmd);
      expect({ cmd, isCommit: t.isCommit, repoRoot: t.repoRoot }).toEqual({ cmd, isCommit, repoRoot });
    });
  }
});
