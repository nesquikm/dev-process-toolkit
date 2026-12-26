// STE-954 (dpt#209) — the fork guard reads git aliases.
//
// A builtin subcommand is judged as itself; a non-builtin passes only when the
// alias lookup resolves it to an allowed command and the call carries no config
// source. Unit rows drive `refuseCommand` with an injected alias lookup (its
// fourth parameter); end-to-end rows drive the hook with real payloads from a
// throwaway repository whose config the operator's own aliases cannot touch.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { refuseCommand } from "../templates/hooks/_lib/hooks/pre-fork-git-guard";
import { shellInvocations } from "../adapters/_shared/src/shell_invocations";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const GUARD = join(PLUGIN_ROOT, "templates", "hooks", "_lib", "hooks", "pre-fork-git-guard.ts");
const COMMIT_READER = join(PLUGIN_ROOT, "adapters", "_shared", "src", "commit_target_repo.ts");
const HOOKS_DOC = join(PLUGIN_ROOT, "docs", "hooks-reference.md");

type Lookup = (dir: string, name: string) => string | null | undefined;

let root: string;
let repo: string;
let emptyGlobal: string;

/** The caller's environment with every GIT_* variable removed. */
function cleanEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("GIT_")) env[k] = v;
  return env;
}

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "ste954-aliases-")));
  repo = join(root, "repo");
  emptyGlobal = join(root, "empty-gitconfig");
  writeFileSync(emptyGlobal, "");
  const init = Bun.spawnSync(["git", "init", "-q", repo], {
    env: { ...cleanEnv(), GIT_CONFIG_GLOBAL: emptyGlobal, GIT_CONFIG_NOSYSTEM: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  if (init.exitCode !== 0) throw new Error(`git init failed: ${init.stderr.toString()}`);
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

/** A lookup over a fixed table; counts its calls. */
function table(map: Record<string, string>): { fn: Lookup; calls: Array<[string, string]> } {
  const calls: Array<[string, string]> = [];
  return {
    calls,
    fn: (dir, name) => {
      calls.push([dir, name]);
      return Object.hasOwn(map, name) ? (map[name] as string) : null;
    },
  };
}

function refuse(command: string, lookup: Lookup = table({}).fn, cwd: string = repo): string | null {
  const fn = refuseCommand as unknown as (c: string, d: string, r: typeof shellInvocations, a: Lookup) => string | null;
  return fn(command, cwd, shellInvocations, lookup);
}

function expectRefused(command: string, reason: RegExp, lookup?: Lookup): void {
  const why = refuse(command, lookup);
  expect({ command, refused: why !== null }).toEqual({ command, refused: true });
  expect(why as string).toMatch(reason);
}

function expectAllowed(command: string, lookup?: Lookup): void {
  expect({ command, why: refuse(command, lookup) }).toEqual({ command, why: null });
}

// ---------------------------------------------------------------------------
describe("AC-STE-954.1 — an alias for a refused command is refused", () => {
  const refused: Array<[string, RegExp]> = [
    ["git -c alias.w=worktree w remove -f -f /x/other", /worktree/],
    ["git -c alias.s=stash s", /stash/],
    ["git -c ALIAS.s=stash s", /stash/],
    ["git -c 'alias.x=!git stash' x", /stash/],
    ["git -c alias.s.command=stash s", /stash/],
    ["git -c alias.a=b -c alias.b=c -c alias.c=stash a", /stash/],
  ];
  for (const [cmd, why] of refused) {
    test(`refuses ${cmd}`, () => expectRefused(cmd, why));
  }

  const allowed = [
    "git -c alias.w=status w",
    "git -c alias.w='worktree list' w",
    "git -c alias.s='stash list' s",
    "git -c ALIAS.s=status s",
    "git -c 'alias.x=!git status' x",
    "git -c alias.s.command=status s",
    "git -c alias.a=b -c alias.b=c -c alias.c=status a",
  ];
  for (const cmd of allowed) {
    test(`allows ${cmd}`, () => expectAllowed(cmd));
  }
});

// ---------------------------------------------------------------------------
describe("AC-STE-954.2 — a non-builtin passes only when resolved and free of config sources", () => {
  test("an alias resolving to a refused command is refused, naming it", () => {
    expectRefused("git co main", /checkout/, table({ co: "checkout" }).fn);
  });
  test("an alias resolving to an allowed command passes", () => {
    expectAllowed("git st", table({ st: "status" }).fn);
  });
  test("no such alias is refused", () => {
    expectRefused("git frobnicate", /frobnicate|alias|config/i);
  });
  test("`git lfs` from a fork is refused", () => {
    expectRefused("git lfs ls-files", /lfs|alias|config/i);
  });
  test("a builtin is judged as itself: `-c alias.log=stash log` passes", () => {
    expectAllowed("git -c alias.log=stash log");
  });

  const sources = [
    "git -c include.path=/x/y st",
    "git -c includeIf.gitdir:/a/.path=/x/y st",
    "git --config-env=alias.st=V st",
    "git --config-env alias.st=V st",
    "GIT_CONFIG_GLOBAL=/x/y git st",
    "GIT_CONFIG_COUNT=0 git st",
    "GIT_CONFIG_PARAMETERS=x git st",
    "GIT_CONFIG_NOSYSTEM=1 git st",
    "HOME=/x git st",
    "XDG_CONFIG_HOME=/x git st",
    "env HOME=/x git st",
    "env GIT_CONFIG_GLOBAL=/x/y git st",
    "export HOME=/x; git st",
    "HOME=/x git -c alias.st=status st",
  ];
  for (const cmd of sources) {
    test(`a config source refuses an allowed alias: ${cmd}`, () => {
      expectRefused(cmd, /config|alias|HOME/i, table({ st: "status" }).fn);
    });
  }

  const harmless = [
    "git st",
    "FOO=1 git st",
    "git -c user.name=x st",
    "env FOO=1 git st",
  ];
  for (const cmd of harmless) {
    test(`allow twin without a config source: ${cmd}`, () => {
      expectAllowed(cmd, table({ st: "status" }).fn);
    });
  }

  test("a config source does not touch a builtin", () => {
    expectAllowed("GIT_CONFIG_GLOBAL=/x/y git log");
    expectAllowed("HOME=/x git status");
    expectAllowed("git --config-env=user.name=V diff");
  });
});

// ---------------------------------------------------------------------------
describe("AC-STE-954.3 — the lookup reads any name git accepts", () => {
  test("`z_z` is looked up and resolved to a refused command", () => {
    expectRefused("git z_z", /stash/, table({ z_z: "stash" }).fn);
  });
  test("`z_z` resolved to an allowed command passes", () => {
    expectAllowed("git z_z", table({ z_z: "status" }).fn);
  });
  test("the lookup is asked for the name in the directory a `-C` chain selects", () => {
    const t = table({ co: "status" });
    refuse("git -C /s/b co", t.fn);
    expect(t.calls).toEqual([["/s/b", "co"]]);
  });

  describe("the default lookup, against a throwaway repository", () => {
    function hook(command: string, extraEnv: Record<string, string> = {}): { exitCode: number; stderr: string } {
      const payload = JSON.stringify({
        session_id: "s",
        transcript_path: "/nonexistent/transcript.jsonl",
        cwd: repo,
        hook_event_name: "PreToolUse",
        tool_name: "Bash",
        tool_input: { command },
        tool_use_id: "toolu_x",
        agent_id: "a1",
        agent_type: "dev-process-toolkit:tdd-implementer",
      });
      const r = Bun.spawnSync(["bun", "run", GUARD], {
        stdin: new TextEncoder().encode(payload),
        stdout: "pipe",
        stderr: "pipe",
        env: { ...cleanEnv(), GIT_CONFIG_GLOBAL: emptyGlobal, GIT_CONFIG_NOSYSTEM: "1", CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT, ...extraEnv },
      });
      return { exitCode: r.exitCode ?? -1, stderr: r.stderr.toString() };
    }

    beforeAll(() => {
      appendFileSync(
        join(repo, ".git", "config"),
        '[alias]\n\tco = checkout\n\tst = status\n[alias "cmdstash"]\n\tcommand = stash\n[alias "cmdstatus"]\n\tcommand = status\n',
      );
    });

    test("`alias.co=checkout` makes `git co main` refused", () => {
      const r = hook("git co main");
      expect(r.exitCode).toBe(2);
      expect(r.stderr).toContain("checkout");
    });
    test("`alias.st=status` makes `git st` allowed", () => {
      expect(hook("git st").exitCode).toBe(0);
    });
    test("`alias.<name>.command=stash` makes `git cmdstash` refused", () => {
      const r = hook("git cmdstash");
      expect(r.exitCode).toBe(2);
      expect(r.stderr).toContain("stash");
    });
    test("`alias.<name>.command=status` makes `git cmdstatus` allowed", () => {
      expect(hook("git cmdstatus").exitCode).toBe(0);
    });
    test("a name with no alias is refused", () => {
      expect(hook("git nosuchalias").exitCode).toBe(2);
    });
  });
});

// ---------------------------------------------------------------------------
describe("AC-STE-954.4 — names a git build may lack are not builtins", () => {
  const names = ["whatchanged", "pack-redundant", "gui", "citool", "p4", "send-email", "subtree", "history", "repo"];
  for (const name of names) {
    test(`\`git ${name}\` is looked up and refused when it aliases stash`, () => {
      const t = table({ [name]: "stash" });
      expectRefused(`git ${name}`, /stash/, t.fn);
      expect(t.calls.length).toBe(1);
    });
    test(`allow twin: \`git ${name}\` aliasing status passes`, () => {
      expectAllowed(`git ${name}`, table({ [name]: "status" }).fn);
    });
  }
  test("`git -c alias.whatchanged=stash whatchanged` is refused", () => {
    expectRefused("git -c alias.whatchanged=stash whatchanged", /stash/);
  });
  test("allow twin: `git -c alias.whatchanged=status whatchanged` passes", () => {
    expectAllowed("git -c alias.whatchanged=status whatchanged");
  });
});

// ---------------------------------------------------------------------------
describe("AC-STE-954.5 — a lookup that cannot answer refuses", () => {
  test("an unreadable configuration (undefined) is refused", () => {
    expectRefused("git st", /alias|config/i, () => undefined);
  });
  test("a lookup that throws is refused", () => {
    expectRefused(
      "git st",
      /alias|config|read/i,
      () => {
        throw new Error("spawn timed out");
      },
    );
  });
  test("a lookup in an unexpanded directory is refused, without asking", () => {
    const t = table({ st: "status" });
    expectRefused('cd "$D" && git st', /alias|config|director/i, t.fn);
    expect(t.calls).toEqual([]);
  });
  test("an unexpanded `-C` is refused", () => {
    expectRefused('git -C "$D" st', /alias|config|director/i, table({ st: "status" }).fn);
  });
  test("an alias chain past the depth bound is refused", () => {
    const map: Record<string, string> = {};
    for (let i = 1; i < 14; i++) map[`a${i}`] = `a${i + 1}`;
    map.a14 = "status";
    expectRefused("git a1", /alias|deep|depth/i, table(map).fn);
  });
  test("allow twin: a short chain resolving to status passes", () => {
    expectAllowed("git a1", table({ a1: "a2", a2: "a3", a3: "status" }).fn);
  });
  test("`--git-dir` is refused", () => {
    expectRefused("git --git-dir=/x/.git st", /alias|config|git-dir/i, table({ st: "status" }).fn);
  });
  test("`--work-tree` is refused", () => {
    expectRefused("git --work-tree /x st", /alias|config|work-tree/i, table({ st: "status" }).fn);
  });
  test("allow twin: `-C <literal>` is read", () => {
    expectAllowed("git -C /s/b st", table({ st: "status" }).fn);
  });
});

// ---------------------------------------------------------------------------
describe("AC-STE-954.6 — an unexpanded subcommand word is refused", () => {
  const rows = [
    "w=worktree; git $w prune",
    "git $(echo worktree) prune",
    "git `echo stash`",
    "s=stash; git $s",
    'git "$SUB" x',
  ];
  for (const cmd of rows) {
    test(`refuses ${cmd}`, () => {
      expectRefused(cmd, /stash|worktree|alias|config|read/i);
    });
  }
  test("a literal builtin never triggers a lookup", () => {
    const t = table({});
    expectAllowed("git log", t.fn);
    expectAllowed("git stash list", t.fn);
    expectAllowed("git worktree list", t.fn);
    expectAllowed("git diff HEAD~1", t.fn);
    expect(t.calls.length).toBe(0);
  });
  test("allow twin: a variable that expands to a harmless builtin passes", () => {
    // Amended by review round 2 (decided by the release orchestrator, 2026-12-26): a subcommand variable stays
    // unreadable, since its assignment may not run, so this twin is refused now.
    expectRefused("w=log; git $w", /\$w|alias|read/i);
  });
});

// ---------------------------------------------------------------------------
describe("AC-STE-954.7 — `git config` is refused only for alias/include writes and --edit", () => {
  const refused = [
    "git config alias.x v",
    "git config --add alias.x v",
    "git config --replace-all alias.x v",
    "git config set alias.x v",
    "git config --unset alias.x",
    "git config unset alias.x",
    "git config --rename-section alias other",
    "git config --global alias.x v",
    "git config --local --add alias.x 'stash'",
    "git config ALIAS.x v",
    "git config include.path /x/y",
    "git config includeIf.gitdir:/a/.path /x/y",
    "git config --edit",
    "git config edit",
    "git -C /x/y config alias.x v",
  ];
  for (const cmd of refused) {
    test(`refuses ${cmd}`, () => {
      expectRefused(cmd, /config|alias|include/i);
    });
  }
  const allowed = [
    "git config user.name",
    "git config --get user.name",
    "git config --type=bool --get x",
    "git config --list",
    "git config user.name someone",
    "git config --add core.editor vi",
    "git config --get alias.x",
    "git -C /x/scratch config user.email x",
  ];
  for (const cmd of allowed) {
    test(`allows ${cmd}`, () => expectAllowed(cmd));
  }
});

// ---------------------------------------------------------------------------
describe("AC-STE-954.8 — the guard shares the commit reader's alias expansion", () => {
  test("the commit reader exports resolveGitSubcommand", async () => {
    const mod = (await import(COMMIT_READER)) as Record<string, unknown>;
    expect(typeof mod.resolveGitSubcommand).toBe("function");
  });
  test("the guard imports it from the commit reader", () => {
    const src = readFileSync(GUARD, "utf8");
    expect(src).toMatch(/import\s*\{[^}]*\bresolveGitSubcommand\b[^}]*\}\s*from\s*"[^"]*commit_target_repo(\.ts)?"/);
  });
  test("the guard carries no builtin list and no alias parser of its own", () => {
    const src = readFileSync(GUARD, "utf8");
    // Narrowed by the orchestrator (AC-STE-955.1): `cherry-pick` left the needles, since the guard's refused list now
    // names it; `whatchanged`, `for-each-ref` and `rev-parse` still catch a copy of the builtin list.
    for (const needle of ["GIT_COMMANDS", "splitAliasValue", "commandLineAlias", "function expandAlias", "whatchanged", "for-each-ref", "rev-parse"]) {
      expect({ needle, found: src.includes(needle) }).toEqual({ needle, found: false });
    }
    // Narrowed by the orchestrator: a `startsWith("alias.")` ban also caught the guard's `git config` write rule
    // (AC-STE-954.7 checks the key a config call writes, which is no alias parsing), and the implementer had
    // reworded that check to slip past the scan. The needles above already catch a private alias parser.
  });
});

// ---------------------------------------------------------------------------
describe("AC-STE-954.10 — calls the fork prompts prescribe stay allowed", () => {
  const prescribed = [
    "git show abc123:src/a.ts",
    "git log --oneline -5",
    "git diff HEAD~1",
    "git worktree list",
    "git stash list",
    "git stash show",
    "git merge-base --is-ancestor a b",
    "GIT_INDEX_FILE=/x/idx git read-tree HEAD",
    "GIT_INDEX_FILE=/x/idx git add -A",
    "GIT_INDEX_FILE=/x/idx git write-tree",
    "git add -A",
    "git rev-parse --absolute-git-dir",
    "git config --get user.name",
  ];
  for (const cmd of prescribed) {
    test(`allows ${cmd}`, () => expectAllowed(cmd));
  }
});

// ---------------------------------------------------------------------------
describe("AC-STE-954.11 — the comment and the docs say what is read now", () => {
  const section = (): string => {
    const doc = readFileSync(HOOKS_DOC, "utf8");
    const start = doc.indexOf("### pre-fork-git-guard");
    expect(start).toBeGreaterThanOrEqual(0);
    const next = doc.indexOf("\n### ", start + 1);
    return doc.slice(start, next === -1 ? undefined : next);
  };
  test("the guard no longer says aliases are out of scope", () => {
    const src = readFileSync(GUARD, "utf8");
    expect(src).not.toContain("Out of scope, by design");
  });
  test("the docs no longer call a named-through-alias subcommand an open gap", () => {
    const s = section();
    expect(s).not.toMatch(/same open gap/);
    expect(s).not.toMatch(/alias is not read/);
  });
  test("the docs name what still passes", () => {
    const s = section();
    for (const needle of ["Git stash", "git-stash", "xcrun git stash", "$GIT stash", "direct file write"]) {
      expect({ needle, found: s.includes(needle) }).toEqual({ needle, found: true });
    }
  });
  test("the docs say `git lfs` is refused from a fork", () => {
    expect(section()).toMatch(/git lfs/);
  });
});
