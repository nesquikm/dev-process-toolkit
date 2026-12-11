// STE-917: bounded fork test runs. Covers AC-STE-917.1 and AC-STE-917.2.

import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// STE-917: every test run a /tdd fork makes is bounded by a process-group
// timeout and never runs in the background, and a test releases what it holds
// in its own teardown. The rule lives once, in docs/tdd-fork-test-runs.md; the
// eight fork files cite it. The contract rows read the files; the behavioural
// rows run the doc's own bounded forms around a hung process tree.

const PLUGIN = join(import.meta.dir, "..");
const read = (rel: string) => readFileSync(join(PLUGIN, rel), "utf8");

const DOC = "docs/tdd-fork-test-runs.md";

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

const TEST_WRITER_FILES = ["agents/tdd-test-writer.md", "skills/tdd-write-test/SKILL.md"];

const PERL_FORM = `perl -e '$t=shift; $p=fork; if(!$p){setpgrp; exec @ARGV or exit 127} $SIG{ALRM}=sub{kill "TERM",-$p; for(1..50){select undef,undef,undef,.1; waitpid $p,1; kill(0,-$p) or exit 124} kill "KILL",-$p; exit 137}; alarm $t; waitpid $p,0; exit($?&127 ? 128+($?&127) : $?>>8)' <s>`;

// The TERM-only perl bound this PR retired: a host that ignores TERM outlived it.
const RETIRED_TERM_ONLY_PERL = `$SIG{ALRM}=sub{kill "TERM",-$$}; setpgrp; alarm shift`;

const IMPLEMENTER_FILES = ["agents/tdd-implementer.md", "skills/tdd-implement/SKILL.md"];

// ---------------------------------------------------------------------------
// AC-STE-917.1 — the doc and the eight fork files state the rule.
// ---------------------------------------------------------------------------

describe("AC-STE-917.1 — docs/tdd-fork-test-runs.md states the rule", () => {
  test("names `timeout -k 5 <s>` verbatim", () => {
    expect(read(DOC)).toContain("`timeout -k 5 <s>`");
  });

  test("names `gtimeout -k 5 <s>` verbatim", () => {
    expect(read(DOC)).toContain("`gtimeout -k 5 <s>`");
  });

  test("its Limits line says a process in its own session escapes every form and falls to the teardown rule", () => {
    const limits = read(DOC).split("\n").find((l) => l.startsWith("**Limits.**")) ?? "";
    expect({ ownSession: /own session/.test(limits), setsid: limits.includes("setsid"), teardown: /teardown/.test(limits) }).toEqual({
      ownSession: true,
      setsid: true,
      teardown: true,
    });
  });

  test("names the perl process-group form verbatim", () => {
    expect(read(DOC)).toContain(PERL_FORM);
  });

  test("covers the RED run", () => {
    expect(read(DOC)).toContain("RED");
  });

  test("covers the GREEN run", () => {
    expect(read(DOC)).toContain("GREEN");
  });

  test("covers the refactor runs", () => {
    expect(read(DOC)).toMatch(/refactor/i);
  });

  test("covers the spec-reviewer's gate run", () => {
    expect(read(DOC)).toMatch(/gate run/i);
  });

  test("forbids a shell-level background run: a trailing & and nohup", () => {
    const sentence = read(DOC).split(/(?<=\.)\s+/).find((x) => /^Never start a test run in the background/.test(x)) ?? "";
    expect(sentence).toContain("a trailing `&`");
    expect(sentence).toContain("`nohup … &`");
  });

  test("forbids run_in_background", () => {
    expect(read(DOC)).toMatch(/never[^.\n]*run_in_background/i);
  });

  test("states the teardown rule: held replies, gates, completers and fake timers are released in the test's own teardown", () => {
    const doc = read(DOC);
    expect({
      teardown: /teardown/i.test(doc),
      reply: /repl(y|ies)/i.test(doc),
      completer: /completer/i.test(doc),
      fakeTimer: /fake timer/i.test(doc),
    }).toEqual({ teardown: true, reply: true, completer: true, fakeTimer: true });
  });
});

describe("AC-STE-917.1 — each fork file cites the doc, the process-group timeout and the background ban", () => {
  test.each(FORK_FILES)("%s cites docs/tdd-fork-test-runs.md", (rel) => {
    expect(read(rel)).toContain("docs/tdd-fork-test-runs.md");
  });

  test.each(FORK_FILES)("%s names the process-group timeout", (rel) => {
    expect(read(rel)).toContain("process-group timeout");
  });

  test.each(FORK_FILES)("%s bans a shell-level background run too (a trailing & and nohup)", (rel) => {
    expect(read(rel)).toContain("a trailing `&` or `nohup`");
  });

  test.each(FORK_FILES)("%s names run_in_background", (rel) => {
    expect(read(rel)).toContain("run_in_background");
  });
});

describe("AC-STE-917.1 — the defect check uses the same three bounded forms", () => {
  // Round 3: the defect check runs under the perl form alone. Its runner is a
  // `bash -c` that ends on the TERM, so `timeout -k` never sends its KILL.
  test.each(IMPLEMENTER_FILES)("%s carries the doc's perl line verbatim and offers no -k form as the bound", (rel) => {
    const text = read(rel);
    expect({ perl: text.includes(PERL_FORM), timeout: text.includes("`timeout -k 5 <s>`"), gtimeout: text.includes("`gtimeout -k 5 <s>`") }).toEqual({
      perl: true,
      timeout: false,
      gtimeout: false,
    });
  });

  test.each(IMPLEMENTER_FILES)("%s says why the -k forms do not bound the defect check", (rel) => {
    expect(read(rel)).toMatch(/`bash -c` ends on the TERM/);
  });

  test("the doc says the defect check uses the perl form alone, and why", () => {
    expect(read(DOC)).toContain("The implementer's defect check uses the perl form alone");
    expect(read(DOC)).toContain("`timeout -k` then sees its runner gone and never sends the KILL");
  });

  test.each(IMPLEMENTER_FILES)("%s no longer carries the TERM-only perl bound", (rel) => {
    expect(read(rel)).not.toContain(RETIRED_TERM_ONLY_PERL);
  });
});

describe("AC-STE-917.1 — the test-writer files carry the teardown rule", () => {
  test.each(TEST_WRITER_FILES)("%s states the teardown rule", (rel) => {
    const text = read(rel);
    expect({
      teardown: /teardown/i.test(text),
      reply: /repl(y|ies)/i.test(text),
      completer: /completer/i.test(text),
      fakeTimer: /fake timer/i.test(text),
    }).toEqual({ teardown: true, reply: true, completer: true, fakeTimer: true });
  });
});

// ---------------------------------------------------------------------------
// AC-STE-917.2 — the doc's bounded forms end the whole hung tree.
// ---------------------------------------------------------------------------

// A shell whose child forks a grandchild and hangs. Each of the three writes
// its pid to the pid file, so the test can probe every one afterwards.
const HANG_SCRIPT = `#!/bin/bash
pf="$1"
bash -c 'sleep 60 & echo $! >> "$0"; echo $$ >> "$0"; wait' "$pf" &
echo $$ >> "$pf"
wait
`;

// The defect check's shape: a shell whose EXIT trap restores the source, and a
// descendant that ignores TERM. The trap must run on the TERM, before the KILL.
const HANG_WITH_RESTORE_TRAP = `#!/bin/bash
pf="$1"
trap 'echo restored > "$pf.restored"' EXIT
bash -c 'trap "" TERM; sleep 60 & echo $! >> "$0"; echo $$ >> "$0"; wait' "$pf" &
echo $$ >> "$pf"
wait
`;

// The same tree, every process ignoring TERM (an ignored signal is inherited).
const HANG_IGNORING_TERM = HANG_SCRIPT.replace('pf="$1"', 'pf="$1"\ntrap "" TERM');

// The runner shell takes TERM, but its child and grandchild ignore it: the
// runner ends at once and leaves the two behind unless the bound sends KILL.
const HANG_DESCENDANTS_IGNORE_TERM = HANG_SCRIPT.replace("bash -c 'sleep 60", `bash -c 'trap "" TERM; sleep 60`);

interface Spawned {
  boundPid: number;
  pidFile: string;
  dir: string;
}

const spawned: Spawned[] = [];

function readPids(pidFile: string): number[] {
  if (!existsSync(pidFile)) return [];
  return readFileSync(pidFile, "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "")
    .map(Number);
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// Teardown: whatever the assertions saw, nothing this file spawned survives it.
afterEach(() => {
  while (spawned.length > 0) {
    const s = spawned.pop()!;
    for (const target of [-s.boundPid, s.boundPid, ...readPids(s.pidFile)]) {
      try {
        process.kill(target, "SIGKILL");
      } catch {
        // already gone
      }
    }
    rmSync(s.dir, { recursive: true, force: true });
  }
});

async function runBoundedHang(boundArgv: (script: string, pidFile: string) => string[], hang: string = HANG_SCRIPT) {
  const dir = mkdtempSync(join(tmpdir(), "ste-917-"));
  const script = join(dir, "hang.sh");
  const pidFile = join(dir, "pids");
  writeFileSync(script, hang);
  chmodSync(script, 0o755);

  const started = Date.now();
  const proc = Bun.spawn(boundArgv(script, pidFile), { stdout: "ignore", stderr: "ignore" });
  spawned.push({ boundPid: proc.pid, pidFile, dir });

  const limitMs = 15_000;
  const finished = await Promise.race([
    proc.exited.then(() => true),
    new Promise<false>((r) => setTimeout(() => r(false), limitMs)),
  ]);
  if (!finished) throw new Error(`the bounded run did not exit within ${limitMs} ms of a 1 s bound and a 5 s grace`);
  const elapsedMs = Date.now() - started;

  const pids = readPids(pidFile);
  // Poll (bounded) for the reaper to clear any just-killed descendant.
  const deadline = Date.now() + 3_000;
  let survivors = pids.filter(alive);
  while (survivors.length > 0 && Date.now() < deadline) {
    await Bun.sleep(50);
    survivors = pids.filter(alive);
  }
  return { pidCount: pids.length, survivors, elapsedMs, exitCode: proc.exitCode, restored: existsSync(`${pidFile}.restored`) };
}

function perlScriptFromDoc(): string {
  const doc = read(DOC);
  const m = doc.match(/perl -e '([^`\n]*)' <s>/);
  if (!m) throw new Error(`no perl -e '…' <s> form found in ${DOC}`);
  return m[1];
}

const timeoutBin = Bun.which("timeout") ?? Bun.which("gtimeout");

describe("AC-STE-917.2 — the bounded forms leave no descendant of a hung tree", () => {
  test("the doc's perl form, 1 s bound: shell, child and grandchild are all gone", async () => {
    const perlScript = perlScriptFromDoc();
    const r = await runBoundedHang((script, pf) => ["perl", "-e", perlScript, "1", "bash", script, pf]);
    expect({ pidCount: r.pidCount, survivors: r.survivors, boundFired: r.elapsedMs < 10_000 }).toEqual({
      pidCount: 3,
      survivors: [],
      boundFired: true,
    });
  }, 30_000);

  test("the doc's perl form: a tree that ignores TERM is gone after the grace", async () => {
    const perlScript = perlScriptFromDoc();
    const r = await runBoundedHang((script, pf) => ["perl", "-e", perlScript, "1", "bash", script, pf], HANG_IGNORING_TERM);
    expect({ pidCount: r.pidCount, survivors: r.survivors }).toEqual({ pidCount: 3, survivors: [] });
  }, 30_000);

  test("the doc's perl form: descendants that alone ignore TERM are gone after the grace, though the runner ended at once", async () => {
    const perlScript = perlScriptFromDoc();
    const r = await runBoundedHang((script, pf) => ["perl", "-e", perlScript, "1", "bash", script, pf], HANG_DESCENDANTS_IGNORE_TERM);
    expect({ pidCount: r.pidCount, survivors: r.survivors }).toEqual({ pidCount: 3, survivors: [] });
  }, 30_000);

  test("the doc's perl form exits 124 as soon as a tree that takes TERM is gone, without waiting out the grace", async () => {
    const perlScript = perlScriptFromDoc();
    const r = await runBoundedHang((script, pf) => ["perl", "-e", perlScript, "1", "bash", script, pf]);
    expect({ survivors: r.survivors, exitCode: r.exitCode, beforeGrace: r.elapsedMs < 4_000 }).toEqual({ survivors: [], exitCode: 124, beforeGrace: true });
  }, 30_000);

  test("the doc's perl form: the runner's EXIT trap runs on the TERM, then the TERM-ignoring descendant is KILLed (exit 137)", async () => {
    const perlScript = perlScriptFromDoc();
    const r = await runBoundedHang((script, pf) => ["perl", "-e", perlScript, "1", "bash", script, pf], HANG_WITH_RESTORE_TRAP);
    expect({ pidCount: r.pidCount, survivors: r.survivors, restored: r.restored, exitCode: r.exitCode }).toEqual({
      pidCount: 3,
      survivors: [],
      restored: true,
      exitCode: 137,
    });
  }, 30_000);

  test("the doc's perl form passes a runner's own exit code through", async () => {
    const perlScript = perlScriptFromDoc();
    const r = Bun.spawnSync(["perl", "-e", perlScript, "5", "bash", "-c", "exit 3"]);
    expect(r.exitCode).toBe(3);
  });

  test("the doc's perl form reports a runner killed by a signal as 128 + the signal, never 0", () => {
    const perlScript = perlScriptFromDoc();
    const r = Bun.spawnSync(["perl", "-e", perlScript, "5", "bash", "-c", "kill -SEGV $$"]);
    expect(r.exitCode).toBe(139);
  });

  // Why the defect check does not use `timeout -k`: its runner is the `bash -c`
  // wrapper, which ends on the TERM (running its trap), so timeout sees its child
  // gone and never sends the KILL. The TERM-ignoring descendant survives.
  test.skipIf(timeoutBin === null)(
    "a timeout-shaped defect check leaves the TERM-ignoring descendant alive; the perl form leaves none — skipped when neither binary exists",
    async () => {
      const t = await runBoundedHang((script, pf) => [timeoutBin!, "-k", "5", "1", "bash", script, pf], HANG_WITH_RESTORE_TRAP);
      const perlScript = perlScriptFromDoc();
      const p = await runBoundedHang((script, pf) => ["perl", "-e", perlScript, "1", "bash", script, pf], HANG_WITH_RESTORE_TRAP);
      expect({
        timeoutRestored: t.restored,
        timeoutLeftSurvivors: t.survivors.length > 0,
        perlRestored: p.restored,
        perlSurvivors: p.survivors,
      }).toEqual({ timeoutRestored: true, timeoutLeftSurvivors: true, perlRestored: true, perlSurvivors: [] });
    },
    40_000,
  );

  test.skipIf(timeoutBin === null)(
    "timeout (or gtimeout), 1 s bound: shell, child and grandchild are all gone — skipped when neither binary exists",
    async () => {
      // The doc must name the form the row exercises.
      expect(read(DOC)).toContain("`timeout -k 5 <s>`");
      const r = await runBoundedHang((script, pf) => [timeoutBin!, "-k", "5", "1", "bash", script, pf]);
      // And a tree that ignores TERM ends by the KILL after the grace.
      const t = await runBoundedHang((script, pf) => [timeoutBin!, "-k", "5", "1", "bash", script, pf], HANG_IGNORING_TERM);
      expect({
        pidCount: r.pidCount,
        survivors: r.survivors,
        boundFired: r.elapsedMs < 10_000,
        termIgnoredPidCount: t.pidCount,
        termIgnoredSurvivors: t.survivors,
      }).toEqual({ pidCount: 3, survivors: [], boundFired: true, termIgnoredPidCount: 3, termIgnoredSurvivors: [] });
    },
    30_000,
  );
});
