// STE-982 (M_fa0afa) — the shared launcher of the five blocking hooks.
// AC-STE-982.1 to AC-STE-982.9.
//
// Every hook leg runs the SHIPPED `.sh` file under /bin/bash (3.2 on macOS).
// A hook ends in a chosen way through a stand-in `bun` first on the PATH, or
// through a chosen hook file under a temporary plugin root.

import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { git, makeArchiveRepo, writeAt } from "./_archive_only_fixture";
import { runFrontDoor } from "./_gate_receipt_fixture";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const PROCESS_DIR = join(PLUGIN_ROOT, "templates", "hooks", "process");
const HOOK_SRC = join(PLUGIN_ROOT, "templates", "hooks", "_lib", "hooks");
const SESSION_TS = join(PLUGIN_ROOT, "templates", "hooks", "_lib", "session.ts");
const LAUNCHER = join(PROCESS_DIR, "_launch-blocking.sh");
const SID = "s-982";

const GATE = "pre-commit-gate-check";
const TDD = "pre-commit-tdd-orchestrator";
const PR = "pre-pr-spec-review";
const FORK = "pre-fork-git-guard";
const TRACKER = "pre-tracker-write-gate";
const COMMIT_HOOKS = [GATE, TDD, PR] as const;
const BASH_HOOKS = [GATE, TDD, PR, FORK] as const;
const ALL_HOOKS = [...BASH_HOOKS, TRACKER] as const;
type Hook = (typeof ALL_HOOKS)[number];

// ------------------------------------------------------------------ fixtures

const temps: string[] = [];
function tempDir(label: string): string {
  const d = realpathSync(mkdtempSync(join(tmpdir(), `dpt-982-${label}-`)));
  temps.push(d);
  return d;
}
afterAll(() => {
  for (const d of temps.splice(0)) spawnSync("rm", ["-rf", d]);
});

const WORK = tempDir("work");
const TRANSCRIPT = join(WORK, "transcript.jsonl");
writeFileSync(
  TRANSCRIPT,
  JSON.stringify({ type: "user", message: { role: "user", content: "no evidence here" } }) + "\n",
);

interface PayloadOpts {
  command?: string;
  input?: Record<string, unknown>;
  fork?: boolean;
  cwd?: string;
  transcript?: string;
  tool?: string;
}

function payload(o: PayloadOpts = {}): string {
  return JSON.stringify({
    session_id: SID,
    transcript_path: o.transcript ?? TRANSCRIPT,
    cwd: o.cwd ?? WORK,
    hook_event_name: "PreToolUse",
    tool_name: o.tool ?? "Bash",
    ...(o.fork ? { agent_id: "a-982", agent_type: "dev-process-toolkit:tdd-implementer" } : {}),
    tool_input: o.input ?? (o.command === undefined ? {} : { command: o.command }),
  });
}

const trackerPayload = (): string =>
  payload({ tool: "mcp__linear__save_issue", input: { title: "x", team: "STE" } });

/** The payload each hook's matching / harmless leg gets. */
function legPayload(hook: Hook, command: string): string {
  if (hook === TRACKER) return trackerPayload();
  return payload({ command, fork: hook === FORK });
}
const MATCHING = "git commit -m x";
const HARMLESS = "ls -la";

/** A directory holding one stand-in `bun`. */
function standIn(body: string): string {
  const bin = tempDir("bin");
  writeFileSync(join(bin, "bun"), `#!/bin/sh\n${body}\n`);
  chmodSync(join(bin, "bun"), 0o755);
  return bin;
}
const KILLED = standIn("kill -KILL $$");

/** A plugin root with the shipped launchers and one chosen hook file. */
function pluginRoot(hook: Hook, body: string): string {
  const root = tempDir("root");
  cpSync(PROCESS_DIR, join(root, "templates", "hooks", "process"), { recursive: true });
  const file = join(root, "templates", "hooks", "_lib", "hooks", `${hook}.ts`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body);
  return root;
}

const WITH_BUN = `${dirname(process.execPath)}:${process.env.PATH ?? ""}`;
const NO_BUN = "/usr/bin:/bin";

interface Run {
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

interface RunOpts {
  stdin: string;
  /** A stand-in directory put first on the PATH. */
  bin?: string;
  path?: string;
  root?: string;
  cwd?: string;
  env?: Record<string, string>;
}

async function run(hook: string, o: RunOpts): Promise<Run> {
  const root = o.root ?? PLUGIN_ROOT;
  const base = o.path ?? WITH_BUN;
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    PATH: o.bin ? `${o.bin}:${base}` : base,
    CLAUDE_PLUGIN_ROOT: root,
    CLAUDE_CODE_SESSION_ID: SID,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    ...o.env,
  };
  for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "CLAUDE_PROJECT_DIR"]) delete env[k];
  const proc = Bun.spawn(["/bin/bash", join(root, "templates", "hooks", "process", `${hook}.sh`)], {
    cwd: o.cwd ?? WORK,
    env,
    stdin: new Response(o.stdin).body,
    stdout: "pipe",
    stderr: "pipe",
    timeout: 25_000,
    killSignal: "SIGKILL",
  });
  const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  await proc.exited;
  return { exitCode: proc.exitCode, stdout, stderr };
}

const show = (r: Run): string => `exit=${r.exitCode}\n--- stdout ---\n${r.stdout}\n--- stderr ---\n${r.stderr}`;

/** stdout as ONE JSON object, or null when it is anything else. */
function jsonObject(stdout: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(stdout);
    return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** What the operator is shown when the call goes on. */
function operatorText(r: Run): string {
  const msg = jsonObject(r.stdout)?.systemMessage;
  const fromJson = typeof msg === "string" ? msg : "";
  // A PreToolUse exit 0 shows no stderr.
  return r.exitCode === 0 ? fromJson : `${fromJson}\n${r.stderr}`.trim();
}

function expectRefused(r: Run, hook: string): void {
  expect({ exit: r.exitCode, namesHook: r.stderr.includes(hook) }, show(r)).toEqual({ exit: 2, namesHook: true });
}

function expectGoesOnWithMessage(r: Run, names: string): void {
  expect(
    {
      refused: r.exitCode === 2,
      told: operatorText(r).includes(names),
      stdoutIsOneObjectOrEmpty: r.stdout.trim() === "" || jsonObject(r.stdout) !== null,
    },
    show(r),
  ).toEqual({ refused: false, told: true, stdoutIsOneObjectOrEmpty: true });
}

function expectSilentPass(r: Run): void {
  expect({ exit: r.exitCode, stdout: r.stdout, stderr: r.stderr }, show(r)).toEqual({ exit: 0, stdout: "", stderr: "" });
}

// ------------------------------------------------------------ AC-STE-982.1

describe("AC-STE-982.1 — one shared launcher", () => {
  test.each([...ALL_HOOKS])("%s.sh is one line that calls the launcher", (hook) => {
    const code = readFileSync(join(PROCESS_DIR, `${hook}.sh`), "utf-8")
      .split("\n")
      .filter((l) => l.trim() !== "" && !l.trim().startsWith("#"));
    expect({ lines: code.length, callsLauncher: code.join("\n").includes("_launch-blocking.sh") }).toEqual({
      lines: 1,
      callsLauncher: true,
    });
  });

  test.each([...ALL_HOOKS])("%s: a deliberate pass of the shipped hook is passed on in silence", async (hook) => {
    expectSilentPass(await run(hook, { stdin: "" }));
  });

  test("a deliberate reminder of the shipped hook keeps exit 1 and its text", async () => {
    const r = await run(GATE, { stdin: payload({ command: "git pull" }) });
    expect(
      {
        exit: r.exitCode,
        reminder: r.stderr.startsWith("Reminder:"),
        stdoutIsOneObjectOrEmpty: r.stdout.trim() === "" || jsonObject(r.stdout) !== null,
      },
      show(r),
    ).toEqual({ exit: 1, reminder: true, stdoutIsOneObjectOrEmpty: true });
  });

  test.each([0, 1])("an exit %i without the proof is a crash", async (code) => {
    const r = await run(GATE, { stdin: payload({ command: MATCHING }), bin: standIn(`cat >/dev/null; exit ${code}`) });
    expectRefused(r, GATE);
  });

  test.each([...ALL_HOOKS])("%s: exit 2 is passed on in any case, with its text", async (hook) => {
    const r = await run(hook, {
      stdin: legPayload(hook, HARMLESS),
      bin: standIn("cat >/dev/null; printf 'own refusal text\\n' >&2; exit 2"),
    });
    expect({ exit: r.exitCode, stderr: r.stderr }, show(r)).toEqual({ exit: 2, stderr: "own refusal text\n" });
  });

  test.each([126, 127])("an exit %i means that Bun is missing, and the call goes on", async (code) => {
    const r = await run(GATE, { stdin: payload({ command: MATCHING }), bin: standIn(`cat >/dev/null; exit ${code}`) });
    expectGoesOnWithMessage(r, "bun");
  });

  test("all reminders of one run are printed as one JSON object", async () => {
    const root = tempDir("two");
    const announced: string[] = [];
    const tampered: string[] = [];
    const repos = ["a", "b"].map((name) => {
      const repo = makeArchiveRepo(join(root, name));
      writeAt(repo, "src/app.ts", "export const app = 2;\n");
      git(repo, "add", "-A");
      // Two gate runs per checkout: the first receipt is rewritten afterwards,
      // the second still vouches, so the commit passes with one reminder each.
      for (const rewrite of [true, false]) {
        const r = runFrontDoor("gate-check", repo, SID);
        if (r.exitCode !== 0) throw new Error(`front door: ${r.stderr}`);
        announced.push(r.stdout);
        const path = /dpt-receipt: (.+) sha256:/.exec(r.stdout)?.[1];
        if (path === undefined) throw new Error(`no announcement in ${r.stdout}`);
        if (rewrite) tampered.push(path);
      }
      return repo;
    });
    for (const path of tampered) writeFileSync(path, readFileSync(path, "utf-8") + " ");
    // Each gate run follows a Skill call of its own.
    const records = announced.flatMap((stdout, i): unknown[] => [
      {
        type: "assistant",
        timestamp: new Date().toISOString(),
        message: {
          content: [{ type: "tool_use", id: `sk${i}`, name: "Skill", input: { skill: "dev-process-toolkit:gate-check" } }],
        },
      },
      { type: "user", message: { content: [{ type: "tool_result", tool_use_id: `sk${i}`, is_error: false }] } },
      {
        type: "assistant",
        timestamp: new Date().toISOString(),
        message: {
          content: [
            {
              type: "tool_use",
              id: `b${i}`,
              name: "Bash",
              input: { command: 'bun run "${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/gate_receipt.ts" gate-check .' },
            },
          ],
        },
      },
      { type: "user", message: { content: [{ type: "tool_result", tool_use_id: `b${i}`, is_error: false, content: stdout }] } },
    ]);
    const transcript = join(root, "t.jsonl");
    writeFileSync(transcript, records.map((r) => JSON.stringify(r)).join("\n") + "\n");
    const [a, b] = repos as [string, string];
    const r = await run(GATE, {
      cwd: a,
      stdin: payload({ cwd: a, transcript, command: `git commit -m x && git -C ${b} commit -m y` }),
    });
    const printed = JSON.stringify(jsonObject(r.stdout) ?? {});
    expect(
      {
        exit: r.exitCode,
        oneObject: jsonObject(r.stdout) !== null,
        first: printed.includes(tampered[0]!),
        second: printed.includes(tampered[1]!),
      },
      show(r),
    ).toEqual({ exit: 0, oneObject: true, first: true, second: true });
  }, 60_000);
});

// ------------------------------------------------------------ AC-STE-982.2

describe("AC-STE-982.2 — a crashed gate-check, /tdd or PR hook", () => {
  const crash = (hook: string, stdin: string): Promise<Run> => run(hook, { stdin, bin: KILLED });

  const refusedCommands = [
    "git status",
    "ls .gitignore",
    "curl https://example.invalid/x.git",
    'printf "a \\"b\\"" && git push',
    "echo one\ngit commit -m x",
    "gh pr create --fill",
    "cd /x; gh api repos",
  ];
  test.each(COMMIT_HOOKS.flatMap((h) => refusedCommands.map((c) => [h, c] as const)))(
    "%s refuses the command %j",
    async (hook, command) => {
      expectRefused(await crash(hook, payload({ command })), hook);
    },
  );

  const passing: [string, string][] = [
    ["a harmless command", payload({ command: HARMLESS })],
    ["gh only inside other words", payload({ command: "echo high ghost" })],
    ["git only outside the command field", payload({ input: { command: "ls", description: "run git and gh" } })],
  ];
  test.each(COMMIT_HOOKS.flatMap((h) => passing.map(([name, p]) => [h, name, p] as const)))(
    "%s lets through %s, with a message",
    async (hook, _name, stdin) => {
      expectGoesOnWithMessage(await crash(hook, stdin), hook);
    },
  );

  const unreadable: [string, string][] = [
    ["no command field", payload()],
    ["a payload that is not JSON", "not json"],
    ["an empty payload", ""],
  ];
  test.each(COMMIT_HOOKS.flatMap((h) => unreadable.map(([name, p]) => [h, name, p] as const)))(
    "%s refuses when the command field can't be read: %s",
    async (hook, _name, stdin) => {
      expectRefused(await crash(hook, stdin), hook);
    },
  );

  test.each([...COMMIT_HOOKS])("%s: the refusal states the rule and the way out", async (hook) => {
    const r = await crash(hook, payload({ command: MATCHING }));
    const s = r.stderr;
    expect(
      {
        exit: r.exitCode,
        hook: s.includes(hook),
        ended: /signal|killed|137/i.test(s),
        git: /\bgit\b/.test(s),
        gh: /\bgh\b/.test(s),
        path: /\bpath\b/i.test(s),
        address: /\b(address|URL)\b/i.test(s),
        again: /again|retry/i.test(s),
        update: /update|upgrade/i.test(s),
        bun: /\bbun\b/i.test(s),
        plugin: /plugin/i.test(s),
        terminal: /terminal/i.test(s),
        namesASwitchOff: /disabl|switch(ing)? [^.\n]{0,30}off|turn(ing)? [^.\n]{0,30}off|uninstall|--no-verify/i.test(s),
      },
      show(r),
    ).toEqual({
      exit: 2,
      hook: true,
      ended: true,
      git: true,
      gh: true,
      path: true,
      address: true,
      again: true,
      update: true,
      bun: true,
      plugin: true,
      terminal: true,
      namesASwitchOff: false,
    });
  });

  test("the refusal names an exit code of the hook's own", async () => {
    const r = await run(GATE, { stdin: payload({ command: MATCHING }), bin: standIn("cat >/dev/null; exit 43") });
    expect({ exit: r.exitCode, says43: /\b43\b/.test(r.stderr) }, show(r)).toEqual({ exit: 2, says43: true });
  });
});

// ------------------------------------------------------------ AC-STE-982.3

describe("AC-STE-982.3 — a crashed fork guard", () => {
  const crash = (stdin: string): Promise<Run> => run(FORK, { stdin, bin: KILLED });

  test.each(["git status", "gh pr view 1", "cat .gitignore"])("refuses a DPT fork's command %j", async (command) => {
    expectRefused(await crash(payload({ command, fork: true })), FORK);
  });

  test("refuses a DPT fork's background run", async () => {
    const r = await crash(payload({ input: { command: "sleep 5", run_in_background: true }, fork: true }));
    expectRefused(r, FORK);
  });

  test("refuses a DPT fork's call whose command field can't be read", async () => {
    expectRefused(await crash(payload({ fork: true })), FORK);
  });

  const outside: [string, string][] = [
    ["a DPT fork's harmless command", payload({ command: HARMLESS, fork: true })],
    ["a git command of the main session", payload({ command: "git commit -m x" })],
    ["a background run of the main session", payload({ input: { command: "sleep 5", run_in_background: true } })],
    [
      "a git command of another agent",
      JSON.stringify({ ...JSON.parse(payload({ command: "git push" })), agent_id: "a1", agent_type: "general-purpose" }),
    ],
  ];
  test.each(outside)("lets through %s, with a message", async (_name, stdin) => {
    expectGoesOnWithMessage(await crash(stdin), FORK);
  });
});

// ------------------------------------------------------------ AC-STE-982.4

interface HookEntry {
  type: string;
  command: string;
  timeout: number;
  onFailure?: string;
}
const hookEntries = (): HookEntry[] =>
  Object.values(
    JSON.parse(readFileSync(join(PLUGIN_ROOT, "hooks", "hooks.json"), "utf-8")).hooks as Record<
      string,
      { hooks: HookEntry[] }[]
    >,
  ).flatMap((groups) => groups.flatMap((g) => g.hooks));

describe("AC-STE-982.4 — a crashed tracker gate", () => {
  test.each([
    ["a tracker write", trackerPayload()],
    ["a payload with no command field", payload()],
    ["a harmless Bash payload", payload({ command: HARMLESS })],
  ])("refuses %s", async (_name, stdin) => {
    expectRefused(await run(TRACKER, { stdin, bin: KILLED }), TRACKER);
  });

  test('hooks.json gives the tracker gate onFailure: "block"', () => {
    const entry = hookEntries().find((h) => h.command.endsWith(`/${TRACKER}.sh`));
    expect(entry?.onFailure).toBe("block");
  });
});

// ------------------------------------------------------------ AC-STE-982.5

describe("AC-STE-982.5 — without Bun, no hook blocks", () => {
  test("the stripped PATH holds no bun", () => {
    expect(["/usr/bin/bun", "/bin/bun"].filter((p) => existsSync(p))).toEqual([]);
  });

  test.each(ALL_HOOKS.flatMap((h) => [MATCHING, HARMLESS].map((c) => [h, c] as const)))(
    "%s with %j: the call goes on and the operator sees that bun is missing",
    async (hook, command) => {
      expectGoesOnWithMessage(await run(hook, { stdin: legPayload(hook, command), path: NO_BUN }), "bun");
    },
  );

  test("the tracker gate's launcher ends with 0", async () => {
    const r = await run(TRACKER, { stdin: trackerPayload(), path: NO_BUN });
    expect({ exit: r.exitCode, namesBun: /\bbun\b/i.test(operatorText(r)) }, show(r)).toEqual({ exit: 0, namesBun: true });
  });
});

// ------------------------------------------------------------ AC-STE-982.6

describe("AC-STE-982.6 — only Bun's own status counts", () => {
  const BIG = "x".repeat(3 * 1024 * 1024);
  const bigPayload = (hook: Hook, command: string): string =>
    hook === TRACKER
      ? payload({ tool: "mcp__linear__save_issue", input: { description: BIG } })
      : payload({ command, fork: hook === FORK });
  // Runs the real hook on an empty stdin: it ends without reading the payload.
  const UNREAD = standIn(`exec '${process.execPath}' "$@" </dev/null`);

  test.each([...ALL_HOOKS])("%s: a 3 MB payload left unread gives the hook's own pass", async (hook) => {
    expectSilentPass(await run(hook, { stdin: bigPayload(hook, `git commit -m '${BIG}'`), bin: UNREAD }));
  });

  test.each([...ALL_HOOKS])("%s: a 3 MB payload left unread gives the hook's own refusal", async (hook) => {
    const r = await run(hook, {
      stdin: bigPayload(hook, `git commit -m '${BIG}'`),
      bin: standIn("printf 'own refusal text\\n' >&2; exit 2"),
    });
    expect({ exit: r.exitCode, stderr: r.stderr }, show(r)).toEqual({ exit: 2, stderr: "own refusal text\n" });
  });

  test("a crash on a 3 MB command that ends in a git call is refused", async () => {
    const r = await run(GATE, { stdin: payload({ command: `echo ${BIG} && git push` }), bin: KILLED });
    expectRefused(r, GATE);
  });

  test("a crash on a 3 MB harmless command lets the call go on", async () => {
    const r = await run(GATE, { stdin: payload({ command: `echo ${BIG}` }), bin: KILLED });
    expectGoesOnWithMessage(r, GATE);
  });
});

// ------------------------------------------------------------ AC-STE-982.7

describe("AC-STE-982.7 — what stays as it is, and how the launcher runs", () => {
  const ADVISORY = [
    "pre-spec-write-brainstorm-reminder",
    "run-start-snapshot",
    "session-token-ledger",
    "tool-call-capture",
  ];

  test.each(ADVISORY)("%s does not use the launcher and does not block on a crash", async (hook) => {
    const usesLauncher = readFileSync(join(PROCESS_DIR, `${hook}.sh`), "utf-8").includes("_launch-blocking");
    const r = await run(hook, { stdin: payload({ command: MATCHING }), bin: KILLED });
    expect({ usesLauncher, blocks: r.exitCode === 2 }, show(r)).toEqual({ usesLauncher: false, blocks: false });
  });

  test("hooks.json: only the tracker gate has a field beyond type, command and timeout", () => {
    const extra = hookEntries()
      .filter((h) => Object.keys(h).sort().join() !== "command,timeout,type")
      .map((h) => ({ file: h.command.split("/").pop(), keys: Object.keys(h).sort(), timeout: h.timeout }));
    expect(extra).toEqual([
      { file: `${TRACKER}.sh`, keys: ["command", "onFailure", "timeout", "type"], timeout: 5000 },
    ]);
  });

  test("the launcher parses in bash 3.2 and makes no temporary file", () => {
    expect(existsSync(LAUNCHER)).toBe(true);
    const code = readFileSync(LAUNCHER, "utf-8")
      .split("\n")
      .filter((l) => !l.trim().startsWith("#"))
      .join("\n");
    expect({
      syntax: spawnSync("/bin/bash", ["-n", LAUNCHER]).status,
      // A here-document or here-string is a temporary file in bash 3.2.
      tempFile: /<<|mktemp/.test(code),
      bash4: /\bmapfile\b|\breadarray\b|declare -A|\bcoproc\b|\$\{\w+(,,|\^\^)/.test(code),
    }).toEqual({ syntax: 0, tempFile: false, bash4: false });
  });

  test("the launcher leaves no file behind, on a pass, a crash or a missing Bun", async () => {
    const dirs = [tempDir("home"), tempDir("tmpd"), tempDir("cwd")];
    const [home, tmp, cwd] = dirs as [string, string, string];
    const root = pluginRoot(GATE, "");
    const files = (): string[] =>
      [...dirs, join(root, "templates")].flatMap((d) =>
        (readdirSync(d, { recursive: true }) as string[])
          // Bun keeps caches of its own under the home folder.
          .filter((f) => !/(^|\/)(\.bun|Library)(\/|$)/.test(f))
          .filter((f) => statSync(join(d, f)).isFile())
          .map((f) => join(d, f)),
      ).sort();
    const before = files();
    const o = { root, cwd, env: { HOME: home, TMPDIR: tmp }, stdin: payload({ command: MATCHING }) };
    const crash = await run(GATE, { ...o, bin: KILLED });
    await run(GATE, { ...o, path: NO_BUN });
    await run(GATE, { ...o, bin: standIn("exit 2") });
    expect({ crash: crash.exitCode, files: files() }, show(crash)).toEqual({ crash: 2, files: before });
  });
});

// ------------------------------------------------------------ AC-STE-982.8

/** How a hook can end. Each entry builds the run options for one hook. */
const ENDINGS: [string, (hook: Hook) => Partial<RunOpts>][] = [
  ["a signal", () => ({ bin: KILLED })],
  ["a segmentation fault", () => ({ bin: standIn("kill -SEGV $$") })],
  ["an exit code of its own", () => ({ bin: standIn("cat >/dev/null; exit 3") })],
  ["a file that can't load", (h) => ({ root: pluginRoot(h, 'import "./no-such-module.ts";\n') })],
  ["an empty file", (h) => ({ root: pluginRoot(h, "") })],
  [
    "a cut-off file",
    (h) => {
      const src = readFileSync(join(HOOK_SRC, `${h}.ts`), "utf-8");
      // Cut just after an opening brace of the code, so the file ends inside a block.
      const head = src.slice(0, Math.floor(src.length * 0.6)).split("\n");
      const open = head.findLastIndex((l) => l.endsWith("{") && !/^\s*(\/\/|\/?\*)/.test(l));
      return { root: pluginRoot(h, head.slice(0, open + 1).join("\n")) };
    },
  ],
  ["a throw after the reminder", (h) => ({ root: pluginRoot(h, afterReminder('throw new Error("boom");')) })],
  [
    "a rejection after the reminder",
    (h) => ({ root: pluginRoot(h, afterReminder('void Promise.reject(new Error("boom"));')) })],
];

function afterReminder(end: string): string {
  return [
    `import { emitNFR10 } from ${JSON.stringify(SESSION_TS)};`,
    "await Bun.stdin.text();",
    'emitNFR10("Reminder", "a reminder", "a remedy", "none", "fixture", "stdout");',
    end,
    "",
  ].join("\n");
}

describe("AC-STE-982.8 — every way a hook can end", () => {
  const rows = ENDINGS.flatMap(([ending, opts]) => ALL_HOOKS.map((h) => [h, ending, opts] as const));

  test.each(rows)("%s, %s, matching call: refused", async (hook, _ending, opts) => {
    expectRefused(await run(hook, { stdin: legPayload(hook, MATCHING), ...opts(hook) }), hook);
  });

  test.each(rows)("%s, %s, harmless command", async (hook, _ending, opts) => {
    const r = await run(hook, { stdin: legPayload(hook, HARMLESS), ...opts(hook) });
    // The tracker gate refuses every call after a crash.
    if (hook === TRACKER) expectRefused(r, hook);
    else expectGoesOnWithMessage(r, hook);
  });

  test("the repair commands named in the refusals pass all four Bash launchers", async () => {
    const named = new Set<string>();
    for (const hook of COMMIT_HOOKS) {
      const r = await run(hook, { stdin: legPayload(hook, MATCHING), bin: KILLED });
      const found = r.stderr.match(
        /\b(bun upgrade|brew upgrade [\w@/-]+|npm (i|install|update) -g [\w@/-]+|claude plugins? (marketplace )?update( [\w@/-]+)?)/g,
      );
      for (const c of found ?? []) named.add(c);
    }
    const commands = [...named];
    expect({
      bun: commands.some((c) => /\bbun\b/.test(c)),
      plugin: commands.some((c) => /plugin/.test(c)),
    }).toEqual({ bun: true, plugin: true });
    const blocked: string[] = [];
    for (const command of commands) {
      for (const hook of BASH_HOOKS) {
        const r = await run(hook, { stdin: legPayload(hook, command), bin: KILLED });
        if (r.exitCode === 2) blocked.push(`${hook}: ${command}`);
      }
    }
    expect(blocked).toEqual([]);
  });
});

// ------------------------------------------------------------ AC-STE-982.9

describe("AC-STE-982.9 — the hooks reference states the limits", () => {
  const blocks = (): string[] =>
    readFileSync(join(PLUGIN_ROOT, "docs", "hooks-reference.md"), "utf-8").split(/\n\s*\n|\n(?=- |#)/);

  const LIMITS: [string, RegExp[]][] = [
    ["an alias or a script hides the word", [/\balias/i, /\bscript/i, /\bgh\b/, /crash/i, /\bword\b/i]],
    ["a fork's unbounded test run goes on", [/fork/i, /test run/i, /time limit|without a bound|unbounded/i, /crash/i]],
    ["onFailure needs 2.1.295", [/onFailure/, /2\.1\.295/]],
    [
      "where onFailure does not apply",
      [/four Bash hooks/i, /older/i, /killed/i, /missing/i, /time(s|d)?[ -]?out/i, /goes? on|proceed|go(es)? through/i],
    ],
    ["a crashed hook is still refused there", [/onFailure|older|four Bash hooks/i, /crash(ed)? hook[^.]*still[^.]*refus/i]],
    ["the timeout counts in seconds", [/timeout/i, /\bseconds\b/i]],
  ];

  test.each(LIMITS)("%s", (_name, terms) => {
    const hit = blocks().some((b) => terms.every((t) => t.test(b.replace(/[*`]/g, "").replace(/\n/g, " "))));
    expect(hit, `no paragraph holds all of ${terms.join(" ")}`).toBe(true);
  });
});
