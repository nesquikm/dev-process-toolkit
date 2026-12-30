// STE-982 (M_fa0afa) — the time limit of the blocking hooks. AC-STE-982.14.
//
// Every leg runs the SHIPPED `.sh` file under /bin/bash, from a temporary copy of
// the plugin whose `hooks.json` holds a chosen timeout, with a stand-in `bun`
// first on the PATH. A timeout of 7 gives a limit of 2 seconds.

import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const SID = "s-982-limit";

const GATE = "pre-commit-gate-check";
const TDD = "pre-commit-tdd-orchestrator";
const PR = "pre-pr-spec-review";
const FORK = "pre-fork-git-guard";
const TRACKER = "pre-tracker-write-gate";
const ALL_HOOKS = [GATE, TDD, PR, FORK, TRACKER] as const;
type Hook = (typeof ALL_HOOKS)[number];

/** The limit needs this program; without it a hook runs without a limit. */
const PERL = "/usr/bin/perl";

const MATCHING = "git commit -m x";
const HARMLESS = "ls -la";

// ------------------------------------------------------------------ fixtures

const temps: string[] = [];
function tempDir(label: string): string {
  const d = realpathSync(mkdtempSync(join(tmpdir(), `dpt-982-limit-${label}-`)));
  temps.push(d);
  return d;
}

/** Files into which the stand-ins of the running test write their PIDs. */
const pidFiles: string[] = [];

function recordedPids(file: string): number[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf-8")
    .split("\n")
    .map((l) => Number(l.trim()))
    .filter((n) => Number.isInteger(n) && n > 1);
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// No stand-in process outlives its test, whether the test passed or not.
afterEach(() => {
  for (const file of pidFiles.splice(0)) {
    for (const pid of recordedPids(file)) {
      if (isAlive(pid)) spawnSync("/bin/kill", ["-KILL", String(pid)]);
    }
  }
});
afterAll(() => {
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});

const WORK = tempDir("work");
const TRANSCRIPT = join(WORK, "transcript.jsonl");
writeFileSync(
  TRANSCRIPT,
  JSON.stringify({ type: "user", message: { role: "user", content: "no evidence here" } }) + "\n",
);

function payload(hook: Hook, command: string): string {
  const tracker = hook === TRACKER;
  return JSON.stringify({
    session_id: SID,
    transcript_path: TRANSCRIPT,
    cwd: WORK,
    hook_event_name: "PreToolUse",
    tool_name: tracker ? "mcp__linear__save_issue" : "Bash",
    ...(hook === FORK ? { agent_id: "a-982", agent_type: "dev-process-toolkit:tdd-implementer" } : {}),
    tool_input: tracker ? { title: "x", team: "STE" } : { command },
  });
}

interface HookEntry {
  command: string;
  timeout?: number;
}
interface HooksFile {
  hooks: Record<string, { hooks: HookEntry[] }[]>;
}

const readHooksFile = (root: string): HooksFile =>
  JSON.parse(readFileSync(join(root, "hooks", "hooks.json"), "utf-8")) as HooksFile;

const entriesOf = (file: HooksFile, hook: string): HookEntry[] =>
  Object.values(file.hooks)
    .flatMap((groups) => groups.flatMap((g) => g.hooks))
    .filter((h) => h.command.endsWith(`/${hook}.sh`));

/** A copy of the plugin's registration and launchers, with `edit` applied to hooks.json. */
function pluginCopy(edit: (file: HooksFile) => void): string {
  const root = tempDir("root");
  cpSync(join(PLUGIN_ROOT, "hooks"), join(root, "hooks"), { recursive: true });
  cpSync(join(PLUGIN_ROOT, "templates", "hooks", "process"), join(root, "templates", "hooks", "process"), {
    recursive: true,
  });
  const file = readHooksFile(root);
  edit(file);
  writeFileSync(join(root, "hooks", "hooks.json"), JSON.stringify(file, null, 2));
  return root;
}

/** A copy that gives each named hook a timeout of 7, so a limit of 2 seconds. */
const limited = (...hooks: Hook[]): string =>
  pluginCopy((file) => {
    for (const hook of hooks) {
      const entries = entriesOf(file, hook);
      if (entries.length === 0) throw new Error(`hooks.json has no entry for ${hook}`);
      for (const e of entries) e.timeout = 7;
    }
  });

/** A directory holding one stand-in `bun`. */
function standIn(body: string): string {
  const bin = tempDir("bin");
  writeFileSync(join(bin, "bun"), `#!/bin/sh\n${body}\n`);
  chmodSync(join(bin, "bun"), 0o755);
  return bin;
}

/**
 * A stand-in that hangs. It ends by itself after 20 seconds, and writes its own
 * PID and those of its children into a file. With `ignoresTerm`, one child
 * ignores TERM and holds stdout.
 */
function hanging(ignoresTerm = false): { bin: string; pids: string } {
  const pids = join(tempDir("pids"), "pids");
  pidFiles.push(pids);
  const bin = standIn(
    [
      `echo $$ >> '${pids}'`,
      "cat >/dev/null",
      ...(ignoresTerm ? ["( trap '' TERM; exec sleep 20 ) &", `echo $! >> '${pids}'`] : []),
      "sleep 20 &",
      `echo $! >> '${pids}'`,
      "wait",
    ].join("\n"),
  );
  return { bin, pids };
}

/** A stand-in that ends on purpose: its body, then the proof of `code`. */
function finishing(code: 0 | 1, body = "", seconds = 0): string {
  return standIn(
    [
      "cat >/dev/null",
      ...(seconds > 0 ? [`sleep ${seconds}`] : []),
      ...(body === "" ? [] : [`printf '%s\\n' '${body}'`]),
      `printf 'dpt-hook-end %s ${code}\\n' "$DPT_HOOK_PROOF"`,
      `exit ${code}`,
    ].join("\n"),
  );
}

const WITH_BUN = `${dirname(process.execPath)}:${process.env.PATH ?? ""}`;
const NO_BUN = "/usr/bin:/bin";

interface Run {
  exitCode: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  seconds: number;
}

interface RunOpts {
  root: string;
  stdin: string;
  bin?: string;
  path?: string;
  env?: Record<string, string>;
}

/** Runs one launcher. The run is killed after 12 seconds. */
async function run(hook: Hook, o: RunOpts): Promise<Run> {
  const base = o.path ?? WITH_BUN;
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    PATH: o.bin ? `${o.bin}:${base}` : base,
    CLAUDE_PLUGIN_ROOT: o.root,
    CLAUDE_CODE_SESSION_ID: SID,
    ...o.env,
  };
  delete env.CLAUDE_PROJECT_DIR;
  // Files, not pipes: a process left behind cannot keep the test waiting.
  const out = tempDir("out");
  const started = performance.now();
  const proc = Bun.spawn(["/bin/bash", join(o.root, "templates", "hooks", "process", `${hook}.sh`)], {
    cwd: WORK,
    env,
    stdin: new Response(o.stdin).body,
    stdout: Bun.file(join(out, "stdout")),
    stderr: Bun.file(join(out, "stderr")),
    timeout: 12_000,
    killSignal: "SIGKILL",
  });
  await proc.exited;
  return {
    exitCode: proc.exitCode,
    signal: proc.signalCode,
    stdout: readFileSync(join(out, "stdout"), "utf-8"),
    stderr: readFileSync(join(out, "stderr"), "utf-8"),
    seconds: (performance.now() - started) / 1000,
  };
}

const show = (r: Run): string =>
  `exit=${r.exitCode} signal=${r.signal} after ${r.seconds.toFixed(1)}s\n--- stdout ---\n${r.stdout}\n--- stderr ---\n${r.stderr}`;

function jsonObject(stdout: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(stdout);
    return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function expectOutOfTime(r: Run, hook: Hook): void {
  const lines = r.stderr.split("\n").filter((l) => l.trim() !== "");
  expect(
    {
      exit: r.exitCode,
      inTime: r.seconds < 10,
      lines: lines.map((l) => l.split(":")[0]),
      namesHook: r.stderr.includes(hook),
      ranOut: r.stderr.includes("ran out of time"),
      after: /\b2 seconds\b/.test(r.stderr),
      saysCrashed: /crashed/i.test(r.stderr),
    },
    show(r),
  ).toEqual({
    exit: 2,
    inTime: true,
    lines: ["Refusing", "Remedy", "Context"],
    namesHook: true,
    ranOut: true,
    after: true,
    saysCrashed: false,
  });
}

function expectAnswer(r: Run, exitCode: number, stdout: string, stderr: string): void {
  expect({ exit: r.exitCode, stdout: r.stdout, stderr: r.stderr }, show(r)).toEqual({ exit: exitCode, stdout, stderr });
}

// ------------------------------------------------------------ AC-STE-982.14

describe("AC-STE-982.14 — a hook that runs out of time", () => {
  test.each([...ALL_HOOKS])(
    "AC-STE-982.14: %s is refused after its limit, and the refusal says so",
    async (hook) => {
      const r = await run(hook, { root: limited(hook), stdin: payload(hook, MATCHING), bin: hanging().bin });
      expectOutOfTime(r, hook);
    },
    30_000,
  );

  test.each([GATE, TDD, PR, FORK])(
    "AC-STE-982.14: %s lets a harmless command go on, with a message that it ran out of time",
    async (hook) => {
      const r = await run(hook, { root: limited(hook), stdin: payload(hook, HARMLESS), bin: hanging().bin });
      const message = jsonObject(r.stdout)?.systemMessage;
      expect(
        { exit: r.exitCode, ranOut: typeof message === "string" && message.includes("ran out of time") },
        show(r),
      ).toEqual({ exit: 0, ranOut: true });
    },
    30_000,
  );

  test(
    "AC-STE-982.14: the hook's children end with it, one that ignores TERM included",
    async () => {
      const stand = hanging(true);
      const r = await run(GATE, { root: limited(GATE), stdin: payload(GATE, MATCHING), bin: stand.bin });
      expect({ exit: r.exitCode, signal: r.signal }, show(r)).toEqual({ exit: 2, signal: null });
      const pids = recordedPids(stand.pids);
      expect(pids.length, "the stand-in records itself and two children").toBe(3);
      // A killed process can take a moment to be reaped: wait for that, 2 s at most.
      const deadline = Date.now() + 2_000;
      while (pids.some(isAlive) && Date.now() < deadline) await Bun.sleep(20);
      expect(pids.filter(isAlive), "processes of the stand-in still running after the launcher returned").toEqual([]);
    },
    30_000,
  );
});

describe("AC-STE-982.14 — each hook has the limit of its own entry", () => {
  // The whole file on one line, and no line break at its end.
  const onOneLine = (root: string, timeoutFirst: boolean): string => {
    const file = readHooksFile(root);
    if (timeoutFirst) {
      for (const hook of ALL_HOOKS) for (const e of entriesOf(file, hook)) {
        const { timeout, ...rest } = e;
        for (const key of Object.keys(e)) delete (e as unknown as Record<string, unknown>)[key];
        Object.assign(e, { timeout }, rest);
      }
    }
    writeFileSync(join(root, "hooks", "hooks.json"), JSON.stringify(file));
    return root;
  };

  for (const timeoutFirst of [false, true]) {
    test.each([PR, TRACKER])(
      `AC-STE-982.14: with hooks.json on one line and the timeout ${timeoutFirst ? "before" : "after"} the command, %s has its own limit`,
      async (hook) => {
        const r = await run(hook, { root: onOneLine(limited(hook), timeoutFirst), stdin: payload(hook, MATCHING), bin: finishing(0, "", 4) });
        expectOutOfTime(r, hook);
      },
      30_000,
    );
  }

  test("AC-STE-982.14: with hooks.json on one line, another entry's timeout is not used", async () => {
    const r = await run(PR, { root: onOneLine(limited(GATE), false), stdin: payload(PR, MATCHING), bin: finishing(0, "", 4) });
    expectAnswer(r, 0, "", "");
  }, 30_000);

  const PAIRS: [Hook, Hook][] = [
    [GATE, PR],
    [FORK, GATE],
  ];

  test.each(PAIRS)(
    "AC-STE-982.14: a timeout of 7 on %s leaves %s, which takes 4 seconds, its own answer",
    async (timed, other) => {
      const r = await run(other, {
        root: limited(timed),
        stdin: payload(other, MATCHING),
        bin: finishing(0, "", 4),
      });
      expectAnswer(r, 0, "", "");
    },
    30_000,
  );

  test(
    "AC-STE-982.14: the hook whose entry holds the 7 is ended after 2 of its 4 seconds",
    async () => {
      const r = await run(PR, { root: limited(PR), stdin: payload(PR, MATCHING), bin: finishing(0, "", 4) });
      expectOutOfTime(r, PR);
    },
    30_000,
  );
});

describe("AC-STE-982.14 — a hook that finishes in time keeps its answer", () => {
  const BODY = '{"systemMessage": "own message"}';

  test.each([...ALL_HOOKS])("AC-STE-982.14: %s passes on exit 0 with its body", async (hook) => {
    const r = await run(hook, { root: limited(hook), stdin: payload(hook, MATCHING), bin: finishing(0, BODY) });
    expectAnswer(r, 0, `${BODY}\n`, "");
  }, 30_000);

  test.each([...ALL_HOOKS])("AC-STE-982.14: %s passes on exit 1 with its body", async (hook) => {
    const r = await run(hook, { root: limited(hook), stdin: payload(hook, MATCHING), bin: finishing(1, BODY) });
    expectAnswer(r, 1, `${BODY}\n`, "");
  }, 30_000);

  test.each([...ALL_HOOKS])("AC-STE-982.14: %s passes on exit 2 with its stderr", async (hook) => {
    const bin = standIn("cat >/dev/null; printf 'own refusal text\\n' >&2; exit 2");
    const r = await run(hook, { root: limited(hook), stdin: payload(hook, MATCHING), bin });
    expectAnswer(r, 2, "", "own refusal text\n");
  }, 30_000);

  test.each([...ALL_HOOKS])("AC-STE-982.14: %s still names a signal as a crash", async (hook) => {
    const r = await run(hook, { root: limited(hook), stdin: payload(hook, MATCHING), bin: standIn("kill -KILL $$") });
    expect(
      {
        exit: r.exitCode,
        crashed: r.stderr.includes("crashed"),
        named: r.stderr.includes("killed by signal 9"),
        ranOut: r.stderr.includes("ran out of time"),
      },
      show(r),
    ).toEqual({ exit: 2, crashed: true, named: true, ranOut: false });
  }, 30_000);

  test.each([...ALL_HOOKS])("AC-STE-982.14: %s still says that bun could not be run", async (hook) => {
    const r = await run(hook, { root: limited(hook), stdin: payload(hook, MATCHING), path: NO_BUN });
    expect({ exit: r.exitCode, message: jsonObject(r.stdout)?.systemMessage }, show(r)).toEqual({
      exit: 0,
      message: `bun could not be run, so the ${hook} hook did not check this call.`,
    });
  }, 30_000);
});

describe("AC-STE-982.14 — without perl, a hook runs without a limit", () => {
  test("AC-STE-982.14: a hook that takes longer than its limit gives its own answer", async () => {
    const root = limited(GATE);
    const launcher = join(root, "templates", "hooks", "process", "_launch-blocking.sh");
    const text = readFileSync(launcher, "utf-8");
    expect(text, "the launcher names perl by its full path").toContain(PERL);
    writeFileSync(launcher, text.replaceAll(PERL, "/usr/bin/no-such-perl"));
    const r = await run(GATE, { root, stdin: payload(GATE, MATCHING), bin: finishing(0, "", 4) });
    expectAnswer(r, 0, "", "");
  }, 30_000);

  test.each([1, 2, 127])("AC-STE-982.14: a perl that can't run the hook and ends with %d is left out", async (code) => {
    const root = limited(GATE);
    const launcher = join(root, "templates", "hooks", "process", "_launch-blocking.sh");
    const broken = join(tempDir("perl"), "perl");
    writeFileSync(broken, `#!/bin/sh\nexit ${code}\n`);
    chmodSync(broken, 0o755);
    const text = readFileSync(launcher, "utf-8");
    expect(text, "the launcher names perl by its full path").toContain(PERL);
    writeFileSync(launcher, text.replaceAll(PERL, broken));
    const r = await run(GATE, { root, stdin: payload(GATE, MATCHING), bin: finishing(1, "own body") });
    expectAnswer(r, 1, "own body\n", "");
  }, 30_000);
});

describe("AC-STE-982.14 — without a readable timeout, a hook runs without a limit", () => {
  const ROOTS: [string, () => string][] = [
    [
      "hooks.json is missing",
      () => {
        const root = pluginCopy(() => {});
        rmSync(join(root, "hooks", "hooks.json"));
        return root;
      },
    ],
    [
      "the entry has no timeout",
      () =>
        pluginCopy((file) => {
          for (const hook of ALL_HOOKS) for (const e of entriesOf(file, hook)) delete e.timeout;
        }),
    ],
  ];

  test.each(ROOTS)("AC-STE-982.14: where %s, a hook that ends gives its own answer", async (_name, root) => {
    const r = await run(GATE, { root: root(), stdin: payload(GATE, MATCHING), bin: finishing(1, "own body", 1) });
    expectAnswer(r, 1, "own body\n", "");
  }, 30_000);
});

describe("AC-STE-982.14 — the caller's environment changes nothing", () => {
  const ENVS: [string, Record<string, string>][] = [
    ["PERL5OPT and PERL5LIB", { PERL5OPT: "-MNoSuchModule", PERL5LIB: join(WORK, "no-such-lib") }],
    ["an unknown LC_ALL", { LC_ALL: "xx_XX.UTF-8" }],
    ["PERL_UNICODE=SDA", { PERL_UNICODE: "SDA" }],
    ["an empty PERL_UNICODE", { PERL_UNICODE: "" }],
    ["PERLIO=:utf8", { PERLIO: ":utf8" }],
  ];

  test.each(ENVS)("AC-STE-982.14: with %s set, a passing hook passes in silence", async (_name, env) => {
    const r = await run(GATE, { root: limited(GATE), stdin: payload(GATE, MATCHING), bin: finishing(0), env });
    expectAnswer(r, 0, "", "");
  }, 30_000);
});

describe("AC-STE-982.16 — the session's perl settings reach a hook that has a limit", () => {
  const NAMES = ["PERL5OPT", "PERL5LIB", "PERL_BADLANG", "PERL_UNICODE", "PERLIO"] as const;
  const shown = NAMES.map((n) => `${n}=\${${n}-unset}`).join(" ");
  const bin = (): string =>
    standIn(`cat >/dev/null; echo "${shown}"; printf 'dpt-hook-end %s 0\\n' "$DPT_HOOK_PROOF"`);
  const LEGS: [string, Record<string, string>, string][] = [
    ["set", { PERL5OPT: "-w", PERL5LIB: "/a b", PERL_BADLANG: "1", PERL_UNICODE: "SDA", PERLIO: ":utf8" }, "PERL5OPT=-w PERL5LIB=/a b PERL_BADLANG=1 PERL_UNICODE=SDA PERLIO=:utf8\n"],
    ["empty", { PERL5OPT: "", PERL5LIB: "", PERL_BADLANG: "", PERL_UNICODE: "", PERLIO: "" }, "PERL5OPT= PERL5LIB= PERL_BADLANG= PERL_UNICODE= PERLIO=\n"],
    ["not set", {}, "PERL5OPT=unset PERL5LIB=unset PERL_BADLANG=unset PERL_UNICODE=unset PERLIO=unset\n"],
  ];

  test.each(LEGS)("AC-STE-982.16: %s in the session, the same in the hook", async (_name, env, stdout) => {
    const saved = NAMES.map((n) => [n, process.env[n]] as const);
    for (const n of NAMES) delete process.env[n];
    try {
      const r = await run(GATE, { root: limited(GATE), stdin: payload(GATE, MATCHING), bin: bin(), env });
      expectAnswer(r, 0, stdout, "");
    } finally {
      for (const [n, v] of saved) if (v !== undefined) process.env[n] = v;
    }
  }, 30_000);
});

describe("AC-STE-982.14 — the registration gives every blocking hook a limit", () => {
  test.each([...ALL_HOOKS])("AC-STE-982.14: the hooks.json entry of %s has a timeout above 5", (hook) => {
    const timeouts = entriesOf(readHooksFile(PLUGIN_ROOT), hook).map((e) => e.timeout);
    expect({ entries: timeouts.length, above5: timeouts.every((t) => typeof t === "number" && t > 5) }).toEqual({
      entries: 1,
      above5: true,
    });
  });
});

describe("AC-STE-982.14 — the hooks reference names the limit", () => {
  /** The block "When a hook crashes", up to the next heading. */
  const section = (): string => {
    const doc = readFileSync(join(PLUGIN_ROOT, "docs", "hooks-reference.md"), "utf-8");
    const start = doc.indexOf("**When a hook crashes.**");
    if (start < 0) throw new Error('hooks-reference.md has no block "When a hook crashes"');
    const end = doc.indexOf("\n## ", start);
    return doc.slice(start, end < 0 ? undefined : end).replace(/[*`]/g, "");
  };
  const block = (): string => section().replace(/\s+/g, " ");

  test("AC-STE-982.14: the limit is the timeout less 5 seconds", () => {
    expect(block()).toMatch(/timeout[^.]{0,60}\b(less|minus) (5|five) seconds/i);
  });

  test("AC-STE-982.14: the limit needs /usr/bin/perl", () => {
    expect(block()).toContain("/usr/bin/perl");
  });

  test("AC-STE-982.14: where that is missing, the hook runs without a limit", () => {
    // Within the paragraph or list item that names the program.
    const naming = section()
      .split(/\n\s*\n|\n(?=- )/)
      .filter((p) => p.includes("/usr/bin/perl"))
      .map((p) => p.replace(/\s+/g, " "));
    expect(naming.join("\n")).toMatch(/without (a|the|any|its) (time )?limit/i);
  });
});
