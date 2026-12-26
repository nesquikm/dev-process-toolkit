// STE-953 (M_60f2d9, dpt#208) — the fork guard decides a time bound per
// invocation under the full reading, refuses a job left running past the call,
// reads git refusals through a bound wrapper, and the prompts and docs say so.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const MODULE = join(PLUGIN_ROOT, "templates", "hooks", "_lib", "hooks", "pre-fork-git-guard.ts");
const TDD = "dev-process-toolkit:tdd-implementer";
const OTHER = "dev-process-toolkit:code-reviewer";

function guard(command: string, agentType: string): { code: number; stderr: string } {
  const p = {
    session_id: "s",
    transcript_path: "/nonexistent/transcript.jsonl",
    cwd: PLUGIN_ROOT,
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command },
    tool_use_id: "toolu_x",
    agent_id: "a1",
    agent_type: agentType,
  };
  const r = Bun.spawnSync(["bun", "run", MODULE], {
    stdin: new TextEncoder().encode(JSON.stringify(p)),
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT },
  });
  return { code: r.exitCode ?? -1, stderr: r.stderr.toString() };
}

const read = (rel: string) => readFileSync(join(PLUGIN_ROOT, rel), "utf-8");
const BOUND_REASON = /process-group bound/;
const BACKGROUND_REASON = /background/i;
const GIT_REASON = /rewrites the shared working tree/;

function allowed(command: string, agentType = TDD): void {
  const r = guard(command, agentType);
  expect({ command, code: r.code, stderr: r.stderr }).toEqual({ command, code: 0, stderr: "" });
}
function refused(command: string, reason: RegExp, agentType = TDD): void {
  const r = guard(command, agentType);
  expect({ command, code: r.code }).toEqual({ command, code: 2 });
  expect(r.stderr).toMatch(reason);
}

const SETUP_RUNS = "cp a b; bounded-run 60 bun test x; cp b a; bounded-run 60 bun test x";

describe("AC-STE-953.2 the bound is decided per invocation", () => {
  const ok = [
    `bash -c '${SETUP_RUNS}'`,
    `sh -c '${SETUP_RUNS}'`,
    `eval '${SETUP_RUNS}'`,
    "bash -c 'timeout -k 5 60 bun test x'",
    "bash -c 'gtimeout -k 5 60 bun test x'",
    "if bounded-run 60 bun test x; then echo ok; fi",
    "! bounded-run 60 bun test x",
    "{ bounded-run 60 bun test x; }",
    "time bounded-run 60 bun test x",
    "env X=1 bounded-run 60 bun test x",
    "command bounded-run 60 bun test x",
    "for f in a; do bounded-run 60 bun test x; done",
    'out="$(bounded-run 60 bun test x)"',
    "if timeout -k 5 60 bun test x; then echo ok; fi",
    "cat > s.sh <<'X'\nbun test\nX",
  ];
  for (const c of ok) test(`allowed: ${c.replace(/\n/g, "\\n").slice(0, 70)}`, () => allowed(c));

  const no = [
    "bash -c 'bounded-run 60 bun test x; bun test y'",
    "bounded-run 0 bun test x",
    "gtimeout 60 bun test x",
    "timeout 60 bun test x",
    "if bun test x; then echo ok; fi",
    "for f in a; do bun test x; done",
    "{ bun test x; }",
    "time bun test x",
    "cat > s.sh <<'X'\nbun test\nX\nbun test x",
  ];
  for (const c of no) test(`refused: ${c.replace(/\n/g, "\\n").slice(0, 70)}`, () => refused(c, BOUND_REASON));
});

describe("AC-STE-953.3 the defect-check command as the skill composes it", () => {
  test("is allowed, with the perl program taken from the skill file", () => {
    const m = /perl -e '([^']+)' <s>/.exec(read("skills/tdd-implement/SKILL.md"));
    expect(m).not.toBeNull();
    const inner =
      `export PYTHONDONTWRITEBYTECODE=1 PYTHONPYCACHEPREFIX="/g/pycache"; ` +
      `trap 'cp /g/f.bak /s/f.ts' EXIT; cp /g/f.plant1 /s/f.ts; cmp -s /g/f.bak /s/f.ts; ` +
      `bun test tests/x.test.ts; cp /g/f.bak /s/f.ts; bun test tests/x.test.ts`;
    const command = `perl -e '${m![1]}' 600 bash -c '${inner.replace(/'/g, `'\\''`)}'`;
    allowed(command);
  });
  test("twin: the same inner script without the perl bound is refused", () => {
    refused(`bash -c 'cp a b; bun test x; cp b a; bun test x'`, BOUND_REASON);
  });
});

describe("AC-STE-953.4 refused, each with an allow twin", () => {
  const PERL_FORM =
    "perl -e '$t=shift; $p=fork; if(!$p){setpgrp; exec @ARGV or exit 127} $SIG{ALRM}=sub{kill \"TERM\",-$p; for(1..50){select undef,undef,undef,.1; waitpid $p,1; kill(0,-$p) or exit 124} kill \"KILL\",-$p; exit 137}; alarm $t; waitpid $p,0; exit($?&127 ? 128+($?&127) : $?>>8)' 600";
  const pairs: Array<[string, string]> = [
    ['out="$(bun test a)"', 'out="$(bounded-run 60 bun test a)"'],
    ["x=`bun test a`", "x=`bounded-run 60 bun test a`"],
    ["env X=1 bash -c 'bun test a'", "env X=1 bash -c 'bounded-run 60 bun test a'"],
    ["if bash -c 'bun test a'; then echo ok; fi", "if bash -c 'bounded-run 60 bun test a'; then echo ok; fi"],
    ["find . -exec sh -c 'bun test a' \\;", "find . -exec sh -c 'bounded-run 60 bun test a' \\;"],
    [`bash -c 'bounded-run 60 true "$(bun test a)"'`, `bash -c 'bounded-run 60 true "$(bounded-run 60 bun test a)"'`],
    ['bounded-run 60 echo "$(bun test a)"', 'bounded-run 60 echo "$(bounded-run 60 bun test a)"'],
    ["bash -c 'cp a b; bun test x'", "bash -c 'cp a b; bounded-run 60 bun test x'"],
    ["bash -c 'timeout 60 bun test x'", "bash -c 'timeout -k 5 60 bun test x'"],
    ["perl -e 'exec @ARGV' bun test x", `${PERL_FORM} bun test x`],
    ["timeout -k 5 0 bun test x", "timeout -k 5 60 bun test x"],
    // Added by the orchestrator (found by the AC-STE-953.3 defect check): an argument-running
    // wrapper with no bound must not hide a nested shell's run; AC-STE-953.2 decides per invocation.
    ["perl -e 'exec @ARGV' bash -c 'bun test x'", `${PERL_FORM} bash -c 'bun test x'`],
    ["gtimeout 60 bash -c 'bun test x'", "gtimeout -k 5 60 bash -c 'bun test x'"],
    ["bounded-run 0 bash -c 'bun test x'", "bounded-run 60 bash -c 'bun test x'"],
  ];
  for (const [bad, good] of pairs) {
    test(`refused: ${bad.slice(0, 60)}`, () => refused(bad, BOUND_REASON));
    test(`twin allowed: ${good.slice(0, 60)}`, () => allowed(good));
  }

  const git: Array<[string, string]> = [
    ["bounded-run 60 git stash", "bounded-run 60 git status"],
    ["gtimeout -k 5 60 git stash", "gtimeout -k 5 60 git stash list"],
    ["perl -e 'exec @ARGV' git stash", "perl -e 'exec @ARGV' git log"],
    ["bounded-run 60 bash -c 'git stash'", "bounded-run 60 bash -c 'git status'"],
  ];
  for (const [bad, good] of git) {
    test(`git refused through a bound: ${bad}`, () => refused(bad, GIT_REASON));
    test(`git twin allowed: ${good}`, () => allowed(good));
  }
  test("the git refusal also holds for a non-tdd DPT fork", () => {
    refused("bounded-run 60 git stash", GIT_REASON, OTHER);
  });
});

describe("AC-STE-953.6 a command that leaves a job running is refused in any DPT fork", () => {
  const bad = [
    "server &",
    "( server ) &",
    "server & disown",
    "nohup server",
    "setsid server",
    "coproc server",
    "bash -c 'server &'",
    "sh -c 'nohup server'",
    "bash -c 'setsid server'",
    "bash -c 'coproc server'",
  ];
  for (const agent of [TDD, OTHER]) {
    for (const c of bad) test(`${agent.split(":")[1]} refused: ${c}`, () => refused(c, BACKGROUND_REASON, agent));
  }

  const good = [
    "echo a && echo b",
    "ls 2>&1",
    "echo x >&2",
    "ls &> out.txt",
    "cat <&3",
    "cat <&-",
    "ls |& cat",
    "echo $((5 & 1))",
    "echo hi # server &",
    "cat <<'X'\nserver &\nnohup x\nX",
    "echo 'a & b'",
    'echo "a & b"',
  ];
  for (const agent of [TDD, OTHER]) {
    for (const c of good) test(`${agent.split(":")[1]} allowed: ${c.replace(/\n/g, "\\n")}`, () => allowed(c, agent));
  }
});

describe("AC-STE-953.7 under a bound the job is reaped, setsid escapes", () => {
  test("a background job inside a bounded shell is allowed", () => {
    allowed("bounded-run 60 bash -c 'server & bun test x'");
  });
  test("setsid inside a bounded shell is refused with the background reason", () => {
    refused("bounded-run 60 bash -c 'setsid server; bun test x'", BACKGROUND_REASON);
  });
  test("twin: the same job without the bound is refused", () => {
    expect(guard("bash -c 'server & bun test x'", TDD).code).toBe(2);
  });
});

describe("AC-STE-953.8 spelled-out runner words", () => {
  const bad = ['bun t""est', 'bun "t"est', "bun te\\st", `bash -c 'bun t""est'`, `bash -c 'bun "t"est'`, `bash -c 'bun te\\st'`];
  for (const c of bad) test(`refused: ${c}`, () => refused(c, BOUND_REASON));
  for (const c of ['bounded-run 60 bun t""est', 'bounded-run 60 bun "t"est']) test(`twin allowed: ${c}`, () => allowed(c));

  test("an unreadable runner word is refused as such", () => {
    refused("bun t$()est", /unreadable/i);
  });
  test("twin: bun --version is allowed", () => {
    allowed("bun --version");
  });
});

describe("AC-STE-953.9 the implementer prompts show the composed line and say how to report a refusal", () => {
  for (const f of ["skills/tdd-implement/SKILL.md", "agents/tdd-implementer.md"]) {
    test(`${f} shows the composed defect-check line once`, () => {
      expect(read(f).split("<s> bash -c '").length - 1).toBe(1);
    });
    test(`${f} reports a refused check as not run, ok, never retried in another spelling`, () => {
      const t = read(f);
      expect(t).toContain("defect check: not run — refused by <hook>");
      expect(t).toMatch(/never retr(y|ied)[^.]*another spelling|not retr(y|ied)[^.]*another spelling/i);
      expect(t).toMatch(/refused by <hook>[^]{0,300}status: ok|status: ok[^]{0,300}refused by <hook>/);
    });
    test(`${f} says the report names only backups and plants the fork created`, () => {
      expect(read(f)).toMatch(/names only (the )?backups and plants (the fork|you) created|only backups and plants the fork created/i);
    });
  }
});

describe("AC-STE-953.10 the orchestrator rule on a report with no backup", () => {
  test("the no-backup paragraph also covers a named backup or plant path that does not exist", () => {
    const t = read("skills/tdd/SKILL.md");
    const para = t.split(/\n\s*\n/).find((p) => p.includes("no backup to check the restore against"));
    expect(para).toBeDefined();
    expect(para!).toMatch(/(path|backup|plant)[^.]*(does not exist|doesn't exist|is missing|not exist)/i);
    expect(para!).toMatch(/plant/);
  });
});

describe("AC-STE-953.11 the docs say what the guard now does", () => {
  for (const [name, get] of [
    ["docs/tdd-fork-test-runs.md", () => read("docs/tdd-fork-test-runs.md")],
    [
      "the guard's section of docs/hooks-reference.md",
      () => {
        const d = read("docs/hooks-reference.md");
        const rest = d.slice(d.indexOf("### pre-fork-git-guard") + 1);
        const next = rest.search(/\n### /);
        return next < 0 ? rest : rest.slice(0, next);
      },
    ],
  ] as const) {
    test(`${name} says a bound counts per command wherever it stands`, () => {
      expect(get()).toMatch(/per command[^.]*(wherever|anywhere)|wherever[^.]*stands/i);
    });
    test(`${name} lists the background refusal`, () => {
      const t = get();
      expect(t).toMatch(/nohup/);
      expect(t).toMatch(/setsid/);
    });
    test(`${name} names what still passes`, () => {
      const t = get();
      expect(t).toContain("b=bun; $b test");
      // Amended by AC-STE-953.20 (review round 2): `bun $t` is refused now, and the docs say so.
      expect(t).toMatch(/`bun \$t`[^.]*refused/);
      expect(t).toMatch(/script file/i);
    });
  }
});
