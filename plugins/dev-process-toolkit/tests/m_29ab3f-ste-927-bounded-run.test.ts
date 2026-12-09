// STE-927 (M_29ab3f) — TDD fork test runs go through a shipped bounded
// wrapper, and the fork guard refuses a bare run.
//
// STE-917 stated the bound in prose with a perl line to paste. In a new app the
// forks ran the test command bare anyway, and a hung test left test hosts
// running for over half an hour. The toolkit now ships `bounded-run`, which
// also ends whatever a run left behind, and the fork guard refuses an
// unbounded test runner from a tdd fork.

import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const WRAPPER = join(PLUGIN_ROOT, "adapters", "_shared", "bin", "bounded-run");
const MODULE = join(PLUGIN_ROOT, "templates", "hooks", "_lib", "hooks", "pre-fork-git-guard.ts");
const PERL_FORM =
  "perl -e '$t=shift; $p=fork; if(!$p){setpgrp; exec @ARGV or exit 127} $SIG{ALRM}=sub{kill \"TERM\",-$p; for(1..50){select undef,undef,undef,.1; waitpid $p,1; kill(0,-$p) or exit 124} kill \"KILL\",-$p; exit 137}; alarm $t; waitpid $p,0; exit($?&127 ? 128+($?&127) : $?>>8)' 600";

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function scratch(): string {
  const d = mkdtempSync(join(tmpdir(), "ste-927-"));
  dirs.push(d);
  return d;
}

/** True while any process is alive whose command line names `marker`. */
function alive(marker: string): boolean {
  const r = Bun.spawnSync(["pgrep", "-f", marker], { stdout: "pipe", stderr: "pipe" });
  return r.exitCode === 0 && r.stdout.toString().trim() !== "";
}

function sweep(marker: string): void {
  Bun.spawnSync(["pkill", "-KILL", "-f", marker]);
}

function wrap(args: string[]): { code: number; stderr: string; ms: number } {
  const t0 = Date.now();
  const r = Bun.spawnSync([WRAPPER, ...args], { stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode ?? -1, stderr: r.stderr.toString(), ms: Date.now() - t0 };
}

function guard(command: string, agentType?: string, agentId = "a1"): { code: number; stderr: string } {
  const p: Record<string, unknown> = {
    session_id: "s",
    transcript_path: "/nonexistent/transcript.jsonl",
    cwd: PLUGIN_ROOT,
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command },
    tool_use_id: "toolu_x",
  };
  if (agentType !== undefined) {
    p.agent_id = agentId;
    p.agent_type = agentType;
  }
  const r = Bun.spawnSync(["bun", "run", MODULE], {
    stdin: new TextEncoder().encode(JSON.stringify(p)),
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT },
  });
  return { code: r.exitCode ?? -1, stderr: r.stderr.toString() };
}

const FORK = "dev-process-toolkit:tdd-implementer";

describe("STE-927 the fork guard refuses an unbounded test run", () => {
  test("a tdd fork's bare flutter test is refused", () => {
    const r = guard("flutter test test/widget_test.dart", FORK);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("bounded-run");
    expect(r.stderr).toContain("flutter test test/widget_test.dart");
  });

  const refused = [
    "fvm flutter test",
    "dart test",
    "bun test tests/x.test.ts",
    "npm test",
    "npm run test",
    "pnpm test",
    "yarn test",
    "npx jest",
    "npx vitest run",
    "pytest -q",
    "python -m pytest",
    "python3 -m pytest tests",
    "uv run pytest",
    "go test ./...",
    "cargo test",
    "./gradlew test",
    "gradle test",
    "mvn test",
    "make test",
    "cd app && flutter test",
    "timeout 600 flutter test",
    "env CI=1 flutter test",
  ];
  for (const command of refused) {
    test(`refused from every tdd fork: ${command}`, () => {
      for (const stem of ["tdd-test-writer", "tdd-implementer", "tdd-refactorer", "tdd-spec-reviewer"]) {
        expect(guard(command, `dev-process-toolkit:${stem}`).code).toBe(2);
      }
    });
  }

  const allowed = [
    `${WRAPPER} 600 flutter test`,
    `"${WRAPPER}" 600 make test`,
    "bounded-run 600 flutter test",
    "timeout -k 5 600 flutter test",
    "timeout --kill-after=5 600 flutter test",
    "gtimeout -k 5 600 flutter test",
    `${PERL_FORM} flutter test`,
    "make lint",
    "flutter analyze",
    "echo flutter test",
    "grep -r 'flutter test' docs",
  ];
  for (const command of allowed) {
    test(`allowed from a tdd fork: ${command.slice(0, 60)}`, () => {
      expect(guard(command, FORK).code).toBe(0);
    });
  }

  test("the main session, an operator's own subagent and a non-tdd DPT fork are not touched", () => {
    expect(guard("flutter test").code).toBe(0);
    expect(guard("flutter test", "general-purpose").code).toBe(0);
    expect(guard("flutter test", "dev-process-toolkit:code-reviewer").code).toBe(0);
  });
});

describe("STE-927 bounded-run", () => {
  test("the wrapper ships, executable", () => {
    expect(existsSync(WRAPPER)).toBe(true);
    expect(statSync(WRAPPER).mode & 0o111).not.toBe(0);
  });

  test("a runner that exits on its own keeps its code, and its leftovers are reaped and named", () => {
    const marker = `ste927-leftover-${process.pid}-${Date.now()}`;
    try {
      const r = wrap(["5", "bash", "-c", `(exec -a ${marker} sleep 30) & exit 3`]);
      expect(r.code).toBe(3);
      expect(r.stderr).toMatch(/bounded-run: reaped 1 leftover process\(es\)/);
      expect(alive(marker)).toBe(false);
    } finally {
      sweep(marker);
    }
  }, 20_000);

  test("a clean run prints nothing and keeps exit 0", () => {
    const r = wrap(["5", "bash", "-c", "exit 0"]);
    expect(r.code).toBe(0);
    expect(r.stderr).toBe("");
  });

  test("at the limit a tree that takes TERM ends with 124, no descendant left", () => {
    const marker = `ste927-term-${process.pid}-${Date.now()}`;
    try {
      const r = wrap(["1", "bash", "-c", `(exec -a ${marker} sleep 30) & wait`]);
      expect(r.code).toBe(124);
      expect(alive(marker)).toBe(false);
    } finally {
      sweep(marker);
    }
  }, 20_000);

  test("at the limit a tree that ignores TERM is KILLed after the grace: 137, no descendant left", () => {
    const marker = `ste927-kill-${process.pid}-${Date.now()}`;
    try {
      const r = wrap(["1", "bash", "-c", `trap '' TERM; (trap '' TERM; exec -a ${marker} sleep 30) & wait; wait`]);
      expect(r.code).toBe(137);
      expect(alive(marker)).toBe(false);
    } finally {
      sweep(marker);
    }
  }, 30_000);

  test("a runner killed by a signal exits 128 plus the signal", () => {
    expect(wrap(["5", "bash", "-c", "kill -SEGV $$"]).code).toBe(139);
  });

  test("bad arguments are refused with exit 2", () => {
    expect(wrap([]).code).toBe(2);
    expect(wrap(["abc", "true"]).code).toBe(2);
    expect(wrap(["5"]).code).toBe(2);
  });
});

describe("STE-927 the docs point at the wrapper", () => {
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

  test("docs/tdd-fork-test-runs.md names bounded-run as the first form", () => {
    const doc = readFileSync(join(PLUGIN_ROOT, "docs", "tdd-fork-test-runs.md"), "utf-8");
    const forms = doc.split("\n").filter((l) => /^- `/.test(l));
    expect(forms[0]).toContain("adapters/_shared/bin/bounded-run");
  });

  test("each of the eight fork files names the wrapper", () => {
    for (const f of FORK_FILES) expect(readFileSync(join(PLUGIN_ROOT, f), "utf-8")).toContain("bounded-run");
  });

  test("docs/hooks-reference.md lists the test-runner refusal", () => {
    const doc = readFileSync(join(PLUGIN_ROOT, "docs", "hooks-reference.md"), "utf-8");
    const section = doc.slice(doc.indexOf("### pre-fork-git-guard"));
    expect(section).toContain("bounded-run");
    expect(section).toContain("flutter test");
  });

  test("scratch helper sanity", () => {
    expect(existsSync(scratch())).toBe(true);
  });
});

// ===========================================================================
// Review of #181: the wrapper ends its group when it is itself signalled, the
// remedy wraps a compound command whole, and the bound is read per command.
// ===========================================================================

describe("STE-927 bounded-run ends its group when it is signalled itself (review of #181)", () => {
  for (const [sig, num] of [["TERM", 15], ["INT", 2], ["HUP", 1]] as const) {
    test(`${sig} to the wrapper: exit ${128 + num}, and no process of the test run survives`, async () => {
      const marker = `ste927-sig${sig}-${process.pid}-${Date.now()}`;
      try {
        const proc = Bun.spawn([WRAPPER, "60", "sh", "-c", `(exec -a ${marker}-a sleep 301) & (exec -a ${marker}-b sleep 302) & wait`], {
          stdout: "pipe",
          stderr: "pipe",
        });
        const t0 = Date.now();
        while (!alive(`${marker}-b`) && Date.now() - t0 < 5000) await Bun.sleep(50);
        expect(alive(`${marker}-a`)).toBe(true);
        proc.kill(sig === "TERM" ? "SIGTERM" : sig === "INT" ? "SIGINT" : "SIGHUP");
        expect(await proc.exited).toBe(128 + num);
        await Bun.sleep(200);
        expect({ a: alive(`${marker}-a`), b: alive(`${marker}-b`) }).toEqual({ a: false, b: false });
      } finally {
        sweep(marker);
      }
    }, 30_000);
  }
});

describe("STE-927 the guard's remedy and per-command bound (review of #181)", () => {
  test("a compound command's remedy wraps the whole command in bash -c", () => {
    const r = guard("cd app && flutter test", FORK);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain(`600 bash -c 'cd app && flutter test'`);
  });

  test("a single quote inside a compound command is escaped in the remedy", () => {
    const r = guard("cd app && flutter test --name 'a b' | tail -5", FORK);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain(`600 bash -c 'cd app && flutter test --name '\\''a b'\\'' | tail -5'`);
  });

  test("a simple command's remedy stays the command itself", () => {
    const r = guard("flutter test test/a_test.dart", FORK);
    expect(r.stderr).toContain("600 flutter test test/a_test.dart");
    expect(r.stderr).not.toContain("bash -c");
  });

  test("the remedy it prints is itself allowed", () => {
    expect(guard(`"${WRAPPER}" 600 bash -c 'cd app && flutter test'`, FORK).code).toBe(0);
  });

  const refused = [
    "timeout -k 5 1 true && timeout 600 bun test",
    "perl -e 'exec @ARGV' bun test",
    "gtimeout 60 bun test",
    "bun run test",
    "pnpm vitest run",
    "yarn vitest",
    "pnpm jest",
    "bash -c 'flutter test'",
  ];
  for (const command of refused) {
    test(`refused: ${command}`, () => {
      expect(guard(command, FORK).code).toBe(2);
    });
  }

  const allowed = [
    "timeout -k 5 600 bun test && echo done",
    "make lint && timeout -k 5 600 flutter test",
    "gtimeout -k 5 600 bun test",
    `${WRAPPER} 600 bash -c 'cd app && flutter test'`,
    "bun run lint",
    "pnpm run build",
  ];
  for (const command of allowed) {
    test(`allowed: ${command.slice(0, 60)}`, () => {
      expect(guard(command, FORK).code).toBe(0);
    });
  }
});


describe("STE-927 re-review of #181", () => {
  test("the perl form is read from the perl program, not from a comment in it", () => {
    const viaComment = `perl -e 'exec @ARGV # setpgrp alarm "KILL"' bun test`;
    expect(guard(viaComment, FORK).code).toBe(2);
    expect(guard(`perl -e 'exec @ARGV' bun test # setpgrp alarm "KILL"`, FORK).code).toBe(2);
    expect(guard(`perl -e 'exec @ARGV' -- 'setpgrp alarm "KILL"' bun test`, FORK).code).toBe(2);
  });

  test("bounded-run blocks TERM, INT and HUP from before the fork until its handlers are in place", () => {
    const script = readFileSync(join(import.meta.dir, "..", "adapters", "_shared", "bin", "bounded-run"), "utf-8");
    const block = script.indexOf("SIG_BLOCK");
    const fork = script.indexOf("my $p = fork");
    const handlers = script.indexOf("for my $s (keys %num)");
    const unblockParent = script.lastIndexOf("SIG_UNBLOCK");
    expect(block).toBeGreaterThan(-1);
    expect(block).toBeLessThan(fork);
    expect(handlers).toBeLessThan(unblockParent);
    // The child unblocks before exec, so the runner starts with the caller's signal mask.
    const childLine = script.split("\n").find((l) => l.includes("if (!$p)")) ?? "";
    expect(childLine).toMatch(/SIG_UNBLOCK[^]*exec/);
  });
});
