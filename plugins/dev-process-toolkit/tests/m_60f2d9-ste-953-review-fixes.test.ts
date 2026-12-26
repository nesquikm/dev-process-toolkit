// STE-953 (M_60f2d9) — review round 1 of the guard lane: AC-STE-953.13 to AC-STE-953.21, added after an
// independent read of the uncommitted tree (decided by the release orchestrator, 2026-12-26). Each refuse row
// has an allow twin that differs only in the property under test. `PERL` is the program the tdd-implement skill
// prescribes, read from the skill file, never a shortened copy.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { refuseCommand, unboundedTestRun } from "../templates/hooks/_lib/hooks/pre-fork-git-guard";
import { shellInvocations } from "../adapters/_shared/src/shell_invocations";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const MODULE = join(PLUGIN_ROOT, "templates", "hooks", "_lib", "hooks", "pre-fork-git-guard.ts");
const read = (rel: string): string => readFileSync(join(PLUGIN_ROOT, rel), "utf-8");
const PERL = /perl -e '([^']+)' <s>/.exec(read("skills/tdd-implement/SKILL.md"))![1]!;
const PF = `perl -e '${PERL}' 60`;
const CWD = PLUGIN_ROOT;

/** The guard's whole verdict for a tdd fork: a git/background refusal, else an unbounded test run, else null. */
function verdict(command: string): string | null {
  return refuseCommand(command, CWD) ?? unboundedTestRun(command, CWD);
}
function refused(command: string, reason?: RegExp): void {
  const why = verdict(command);
  expect({ command, refused: why !== null }).toEqual({ command, refused: true });
  if (reason !== undefined) expect(why as string).toMatch(reason);
}
function allowed(command: string): void {
  expect({ command, why: verdict(command) }).toEqual({ command, why: null });
}

function hook(command: string): { code: number; stderr: string } {
  const p = {
    session_id: "s",
    transcript_path: "/nonexistent/transcript.jsonl",
    cwd: PLUGIN_ROOT,
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command },
    tool_use_id: "toolu_x",
    agent_id: "a1",
    agent_type: "dev-process-toolkit:tdd-implementer",
  };
  const r = Bun.spawnSync(["bun", "run", MODULE], {
    stdin: new TextEncoder().encode(JSON.stringify(p)),
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT },
  });
  return { code: r.exitCode ?? -1, stderr: r.stderr.toString() };
}

const GIT = /rewrites the shared working tree/;
const BG = /background/i;

describe("AC-STE-953.13 the prescribed perl form is read after its seconds word", () => {
  const pairs: Array<[string, string, RegExp]> = [
    [`${PF} git stash`, `${PF} git status`, GIT],
    [`${PF} bash -c 'git stash; bun test x'`, `${PF} bash -c 'git status; bun test x'`, GIT],
    [`perl -w -e 'exec @ARGV' -- git stash`, `perl -w -e 'exec @ARGV' -- git status`, GIT],
    [`perl -e '${PERL}' -- 60 git stash`, `perl -e '${PERL}' -- 60 git log`, GIT],
  ];
  for (const [bad, good, why] of pairs) {
    test(`refused: ${bad.slice(0, 70)}`, () => refused(bad, why));
    test(`twin allowed: ${good.slice(0, 70)}`, () => allowed(good));
  }
  test("the perl form still bounds its run", () => allowed(`${PF} bash -c 'bun test x'`));
});

describe("AC-STE-953.14 a & after a compound command marks the whole compound", () => {
  const bad = [
    "{ job; } &",
    "{ job; } & true",
    "if true; then job; fi &",
    "for i in 1; do job; done &",
    "while true; do job; break; done &",
    "until job; do :; done &",
    "select i in 1; do job; break; done &",
    "case a in a) job;; esac &",
    "{ job; } >o &",
    "{ job; } 2>&1 &",
    "time { job; } &",
    "! { job; } &",
    "true && { job; } &",
    "{ job; } | cat &",
    "{ { job; }; } &",
    "( { job; } ) &",
    "f() { job; }; f &",
    "bash -c '{ job; } &'",
    "job &!",
    "job &|",
    "{ bounded-run 60 job; } &",
  ];
  for (const c of bad) test(`refused: ${c}`, () => refused(c, BG));
  const good = [
    "{ job; }",
    "if true; then job; fi",
    "for i in 1; do job; done",
    "case a in a) job;; esac",
    "true && { job; }",
    "{ job; } | cat",
    "f() { job; }; f",
    "echo if &&  echo fi",
    "echo { ; echo }",
    "bash -c '{ job; }'",
  ];
  for (const c of good) test(`allowed: ${c}`, () => allowed(c));
  test("an unbalanced compound neither throws nor marks a foreground job", () => {
    expect(() => shellInvocations("{ job; ", "/w")).not.toThrow();
    expect(() => shellInvocations("fi; done }", "/w")).not.toThrow();
    allowed("{ job;");
  });
});

describe("AC-STE-953.15 only bounded-run reaps a background job", () => {
  test("allowed: bounded-run 60 bash -c 'job & true'", () => allowed("bounded-run 60 bash -c 'job & true'"));
  for (const c of ["gtimeout -k 5 60 bash -c 'job & true'", "timeout -k 5 60 bash -c 'job & true'", `${PF} bash -c 'job & true'`]) {
    test(`refused: ${c.slice(0, 60)}`, () => refused(c, BG));
  }
  test("the docs name bounded-run alone as the bound that reaps", () => {
    const docs = read("docs/tdd-fork-test-runs.md");
    expect(docs).toContain("Only `bounded-run` reaps a job");
    expect(docs).not.toContain("A job started inside a bound is reaped");
  });
  test("twin: the same bounds without a job are allowed", () => {
    allowed("gtimeout -k 5 60 bash -c 'job; true'");
    allowed(`${PF} bash -c 'job; true'`);
  });
});

describe("AC-STE-953.16 literal text fed to a shell on stdin is read like bash -c", () => {
  const pairs: Array<[string, string]> = [
    ["cat <<E | bash\nbun test x\nE", "cat <<E | bash\nbounded-run 60 bun test x\nE"],
    ["bash 0<<E\ngit stash\nE", "bash 0<<E\ngit status\nE"],
    ["source /dev/stdin <<E\nbun test x\nE", "source /dev/stdin <<E\nbounded-run 60 bun test x\nE"],
    ["bounded-run 60 bash <<E\ngit stash\nE", "bounded-run 60 bash <<E\ngit status\nE"],
    ["{ bash; } <<E\nbun test x\nE", "{ bash; } <<E\nbounded-run 60 bun test x\nE"],
    ["bash <<<'git stash'", "bash <<<'git status'"],
    ["cat <<<'git stash' | sh", "cat <<<'git status' | sh"],
    ["bash <<< 'git stash'", "bash <<< 'git status'"],
    ["gtimeout -k 5 60 bash <<E\ngit stash\nE", "gtimeout -k 5 60 bash <<E\ngit status\nE"],
  ];
  for (const [bad, good] of pairs) {
    test(`refused: ${bad.replace(/\n/g, "\\n")}`, () => refused(bad));
    test(`twin allowed: ${good.replace(/\n/g, "\\n")}`, () => allowed(good));
  }
  const data = ["cat > s.sh <<'X'\ngit stash\nbun test\nX", "cat <<'E'\ngit stash\nE", "cat <<<'git stash'", "grep x <<E\nbun test\nE"];
  for (const c of data) test(`data stays allowed: ${c.replace(/\n/g, "\\n")}`, () => allowed(c));
  test("a job in a script fed through bounded-run is reaped; through gtimeout it is not", () => {
    allowed("bounded-run 60 bash <<E\njob & true\nE");
    refused("gtimeout -k 5 60 bash <<E\njob & true\nE", BG);
  });
  test("zsh's &! and &| still mark a background job, and what follows runs in the foreground", () => {
    refused("job &! true", BG);
    allowed("true; job");
  });
  test("a body with a variable is read as far as it is literal", () => {
    refused("bash <<E\n$X\ngit stash\nE");
    allowed("bash <<E\n$X\ngit status\nE");
  });
});

describe("AC-STE-953.17 a zero kill-after is no bound", () => {
  for (const c of ["timeout -k 0 60 bun test x", "gtimeout -k 0 60 bun test x", "timeout --kill-after=0 60 bun test x"]) {
    test(`refused: ${c}`, () => refused(c, /^bun test$/));
  }
  for (const c of ["timeout -k 1 60 bun test x", "gtimeout -k 5 60 bun test x"]) test(`twin allowed: ${c}`, () => allowed(c));
});

describe("AC-STE-953.18 cheap spellings of a refused git call", () => {
  const pairs: Array<[string, string]> = [
    ["$'git' stash", "$'git' status"],
    ["A+=1 git stash", "A+=1 git status"],
    ["builtin command git stash", "builtin command git status"],
    ["time { git stash; }", "time { git status; }"],
    ["eval -- 'git stash'", "eval -- 'git status'"],
    ["bash bounded-run 60 git stash", "bash bounded-run 60 git status"],
    ["caffeinate git stash", "caffeinate git status"],
    ["caffeinate -i -t 60 git stash", "caffeinate -i -t 60 git status"],
    ["genv git stash", "genv git status"],
    ["gnice -n 5 git stash", "gnice -n 5 git status"],
  ];
  for (const [bad, good] of pairs) {
    test(`refused: ${bad}`, () => refused(bad, GIT));
    test(`twin allowed: ${good}`, () => allowed(good));
  }
});

describe("AC-STE-953.19 a & inside arithmetic, a subscript or ${…} marks nothing", () => {
  for (const c of ["(( 5 & 1 ))", "echo $(( 5 & 1 ))", "echo $[5 & 1]", "a[5&1]=2", "echo ${x:-a&b}", "x=$((1<<2 & 4))"]) {
    test(`allowed: ${c}`, () => allowed(c));
  }
  test("a real job inside arithmetic is still refused", () => refused("echo $(( $(job &) ))", BG));
  test("a real job beside arithmetic is still refused", () => refused("(( 5 & 1 )) && job &", BG));
});

describe("AC-STE-953.20 a runner word with a slash is a file, not a subcommand", () => {
  for (const c of ["bun ${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/defect_check.ts sweep", "bun $D/x.ts"]) {
    test(`allowed: ${c}`, () => allowed(c));
  }
  for (const c of ['bun "$f"', "go $X", "cargo $CMD"]) {
    test(`refused: ${c}`, () => refused(c));
  }
  test("the refusal says to write bun run", () => {
    const r = hook('bun "$f"');
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('bun run "$f"');
  });
});

describe("AC-STE-953.21 the background refusal names its own remedy", () => {
  for (const c of ["job &", "job & wait", "nohup job"]) {
    test(`${c}: run in the foreground or under bounded-run`, () => {
      const r = hook(c);
      expect(r.code).toBe(2);
      expect(r.stderr).toMatch(/foreground/);
      expect(r.stderr).toMatch(/bounded-run/);
      expect(r.stderr).not.toMatch(/git show <rev>:<path>/);
    });
  }
  test("twin: a git refusal keeps the git remedy", () => {
    const r = hook("git stash");
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/git show <rev>:<path>/);
  });
});

// ---------------------------------------------------------------------------
// Review round 2 (decided by the release orchestrator, 2026-12-26).
// ---------------------------------------------------------------------------
import { resolveCommitTarget } from "../adapters/_shared/src/commit_target_repo";

describe("review round 2 — a subcommand variable is never read as a value its assignment may not set", () => {
  const commit = (c: string) => resolveCommitTarget(c, "/s/a", () => "/s/a", () => null).isCommit;
  const forms = [
    "s=commit; false && s=status; git $s -m x",
    "s=commit; if [ -f nope ]; then s=status; fi; git $s -m x",
    "s=commit; true || s=status; git $s -m x",
    "s=commit; case a in b) s=status;; esac; git $s -m x",
    "s=commit; for i in; do s=status; done; git $s -m x",
    "s=commit; f() { s=status; }; git $s -m x",
  ];
  for (const c of forms) test(`commit reader fails closed: ${c}`, () => expect(commit(c)).toBe(true));
  test("twin: a literal status is no commit", () => expect(commit("git status")).toBe(false));
  test("guard: `s=stash; false && s=status; git $s` is refused", () => refused("s=stash; false && s=status; git $s"));
  test("guard: `w=log; git $w` is refused too (the word stays unreadable)", () => refused("w=log; git $w"));
  test("twin: `git log` is allowed", () => allowed("git log"));
});

describe("review round 2 — a `!` alias body gets the full check", () => {
  test("refused: a background job", () => refused("git -c 'alias.x=!job &' x", BG));
  test("refused: nohup", () => refused("git -c 'alias.x=!nohup job' x", BG));
  test("refused: an unbounded test run", () => refused("git -c 'alias.x=!bun test' x"));
  test("refused: a git stash behind bounded-run", () => refused("git -c 'alias.x=!bounded-run 60 git stash' x", GIT));
  test("twin allowed: a foreground job", () => allowed("git -c 'alias.x=!job' x"));
  test("twin allowed: a bounded test run", () => allowed("git -c 'alias.x=!bounded-run 60 bun test' x"));
  test("twin allowed: a git status behind bounded-run", () => allowed("git -c 'alias.x=!bounded-run 60 git status' x"));
});

describe("review round 2 — a group counts only when it holds a shell that reads stdin", () => {
  test("allowed: `{ cat > f.sh; } <<E` with git stash in the text", () => allowed("{ cat > f.sh; } <<E\ngit stash\nE"));
  test("allowed: `{ grep x; } <<<'git stash'`", () => allowed("{ grep x; } <<<'git stash'"));
  test("refused: `{ cat | bash; } <<E`", () => refused("{ cat | bash; } <<E\ngit stash\nE", GIT));
  test("refused: `{ bash; } <<E`", () => refused("{ bash; } <<E\ngit stash\nE", GIT));
});

describe("review round 2 — git config writes of alias and include sections, and their reads", () => {
  for (const c of [
    "git config set --value old alias.x new",
    "git config --rename-section foo alias",
    "git config rename-section foo alias",
    "git config remove-section alias",
    "git config --remove-section alias",
    "git config --remove-section include",
  ]) {
    test(`refused: ${c}`, () => refused(c, /git config/));
  }
  for (const c of ["git config alias.x", "git config --show-origin alias.x", "git config rename-section foo bar", "git config set --value old user.name new"]) {
    test(`allowed: ${c}`, () => allowed(c));
  }
});

describe("review round 2 — gtime, gstdbuf and gnohup read as the wrappers they are", () => {
  const pairs: Array<[string, string, RegExp]> = [
    ["gtime git stash", "gtime git status", GIT],
    ["gstdbuf -oL git stash", "gstdbuf -oL git status", GIT],
    ["gstdbuf -o L git stash", "gstdbuf -o L git status", GIT],
  ];
  for (const [bad, good, why] of pairs) {
    test(`refused: ${bad}`, () => refused(bad, why));
    test(`twin allowed: ${good}`, () => allowed(good));
  }
  test("refused: gnohup job", () => refused("gnohup job", BG));
  test("twin allowed: gtime job", () => allowed("gtime job"));
});

// ---------------------------------------------------------------------------
// Review round 3 (decided by the release orchestrator, 2026-12-26).
// ---------------------------------------------------------------------------

describe("review round 3 — a `!` alias with another `-c alias.*` on the call", () => {
  const cfg = (map: Record<string, string>) => (_d: string, n: string) => (Object.hasOwn(map, n) ? (map[n] as string) : null);
  test("refused: the body's alias is redefined by an outer -c (git hands -c down to the body)", () => {
    const why = refuseCommand("git -c alias.st=stash -c 'alias.x=!git st' x", CWD, undefined, cfg({ st: "status" }));
    expect(why).not.toBeNull();
    expect(why as string).toMatch(/alias/);
  });
  test("twin allowed: an unrelated -c beside the `!` alias", () => {
    expect(refuseCommand("git -c core.pager=cat -c 'alias.x=!git status' x", CWD, undefined, cfg({}))).toBeNull();
  });
  test("commit reader: an outer -c alias the body may use fails closed", () => {
    expect(resolveCommitTarget("git -c alias.zz=commit -c 'alias.x=!git zz -m m' x", "/s/a", () => "/s/a", () => null).isCommit).toBe(true);
  });
  test("commit reader twin: a `!` alias with no other -c alias stays no commit", () => {
    expect(resolveCommitTarget("git -c core.pager=cat -c 'alias.x=!git status' x", "/s/a", () => "/s/a", () => null).isCommit).toBe(false);
  });
  test("an alias that calls itself is refused by a depth bound, with a message that says so", () => {
    const why = refuseCommand("git x", CWD, undefined, cfg({ x: "!git x" }));
    expect(why).not.toBeNull();
    expect(why as string).toMatch(/deeper|depth|calls itself/i);
  });
});

describe("review round 3 — git config options by any prefix, and only the key of a plain write", () => {
  // Rewritten after the r6 battery: `--re alias.st x` was also refused by the plain key rule; `--re alias` holds
  // only through the prefix and unknown-option rules (an ambiguous prefix counts as a write).
  for (const c of ["git config --edi", "git config --remove-sec alias", "git config --uns alias.st", "git config --re alias"]) {
    test(`refused: ${c}`, () => refused(c, /git config/));
  }
  // Amended by review round 5: a shortened option is never taken for a read, so `--get-reg` is refused now (below).
  for (const c of ["git config commit.template include", "git config set commit.template include", "git config --add user.name alias"]) {
    test(`allowed: ${c}`, () => allowed(c));
  }
  test("refused: a set whose key is an alias", () => refused("git config set alias.x status", /git config/));
  test("refused: rename-section into the alias section, either name", () => {
    refused("git config rename-section alias foo", /git config/);
    refused("git config rename-section foo alias", /git config/);
  });
});

describe("review round 3 — gtime and gstdbuf with their options", () => {
  const pairs: Array<[string, string]> = [
    ["gtime -f %E git stash", "gtime -f %E git status"],
    ["gtime -o f git stash", "gtime -o f git status"],
    ["gtime -v git stash", "gtime -v git status"],
    ["gtime --format=%E git stash", "gtime --format=%E git status"],
    ["gstdbuf --output L git stash", "gstdbuf --output L git status"],
    ["gstdbuf --output=L git stash", "gstdbuf --output=L git status"],
  ];
  for (const [bad, good] of pairs) {
    test(`refused: ${bad}`, () => refused(bad, GIT));
    test(`twin allowed: ${good}`, () => allowed(good));
  }
});

// ---------------------------------------------------------------------------
// Review round 4 (decided by the release orchestrator, 2026-12-26).
// ---------------------------------------------------------------------------

describe("review round 4 — a git config key is judged alone only when every option before it is known in full", () => {
  for (const c of [
    "git config --fil f alias.x v",
    "git config --typ path alias.x v",
    "git config --comm c alias.x v",
    "git config -zf f alias.x v",
    "git config set --val old alias.x new",
    "git config set --fil f alias.x new",
    "git config set --comm c alias.x v",
    "git config unset --val v alias.x",
    "git config --foo f alias.x v",
  ]) {
    test(`refused: ${c}`, () => refused(c, /git config/));
  }
  for (const c of ["git config commit.template include", "git config --file f commit.template include", "git config set --value old user.name alias"]) {
    test(`allowed: ${c}`, () => allowed(c));
  }
});

describe("review round 4 — an alias planted by --config-env or GIT_CONFIG_* beside a `!` alias", () => {
  const forms = [
    "git --config-env=alias.zz=V -c 'alias.k=!git zz -m m' k",
    "GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=alias.zz GIT_CONFIG_VALUE_0=commit git -c 'alias.k=!git zz -m m' k",
  ];
  for (const c of forms) {
    test(`commit reader fails closed: ${c}`, () => {
      expect(resolveCommitTarget(c, "/s/a", () => "/s/a", () => null).isCommit).toBe(true);
    });
    test(`guard refuses by its config-source rule: ${c}`, () => refused(c, /config source/));
  }
  test("twin: a `!` alias with no planted alias stays no commit", () => {
    expect(resolveCommitTarget("git -c 'alias.k=!git status' k", "/s/a", () => "/s/a", () => null).isCommit).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Review round 5 (decided by the release orchestrator, 2026-12-26).
// ---------------------------------------------------------------------------

describe("review round 5 — with an option not known in full, a git config call is never a read", () => {
  for (const c of [
    "git config --comm get alias.x v",
    "git config --comm list alias.x v",
    "git config --comm --get alias.x v",
    "git config --typ get alias.x v",
    "git config -zf get alias.x v",
    "git config --get-reg alias",
  ]) {
    test(`refused: ${c}`, () => refused(c, /git config/));
  }
  for (const c of ["git config get alias.x", "git config list", "git config --get alias.x", "git config --get-regexp alias", "git config --list --show-origin"]) {
    test(`twin allowed (a full read): ${c}`, () => allowed(c));
  }
  // Added after the r6 battery: a subcommand counts only as the first word. Measured on git 2.55, `git config
  // --local set alias.x v` reads `set` as a key, fails ("key does not contain a section") and writes nothing.
  test("allowed: a subcommand after an option is no subcommand (git 2.55 rejects the call)", () => allowed("git config --local set alias.x v"));
});

// Review round 6 (decided by the release orchestrator, 2026-12-26): full option names of `git config get`.
describe("review round 6 — `git config get` reads with their full options pass", () => {
  for (const c of ["git config get --regexp alias", "git config get --url http://x alias.x", "git config get --show-names alias.x"]) {
    test(`allowed: ${c}`, () => allowed(c));
  }
});
