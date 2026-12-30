// STE-982 (M_fa0afa) — what a blocking hook is given, and what it runs with.
// AC-STE-982.15 to AC-STE-982.17, and the letter case of AC-STE-982.2.
//
// Every leg runs the SHIPPED `.sh` file under /bin/bash. Legs about an outside
// program use a copy of the launcher that finds none in its standard folders,
// so that the PATH of the leg decides which one it gets.

import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const PROCESS_DIR = join(PLUGIN_ROOT, "templates", "hooks", "process");
const SESSION_TS = join(PLUGIN_ROOT, "templates", "hooks", "_lib", "session.ts");
const SID = "s-982";

const GATE = "pre-commit-gate-check";
const TDD = "pre-commit-tdd-orchestrator";
const PR = "pre-pr-spec-review";
const FORK = "pre-fork-git-guard";
const TRACKER = "pre-tracker-write-gate";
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

/** A directory holding the named stand-ins, each a /bin/sh script. */
function standIns(scripts: Record<string, string>): string {
  const bin = tempDir("bin");
  for (const [name, text] of Object.entries(scripts)) {
    writeFileSync(join(bin, name), `#!/bin/sh\n${text}\n`);
    chmodSync(join(bin, name), 0o755);
  }
  return bin;
}
const KILLED = "kill -KILL $$";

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

function expectRefused(r: Run, hook: string): void {
  expect({ exit: r.exitCode, namesHook: r.stderr.includes(hook) }, show(r)).toEqual({ exit: 2, namesHook: true });
}

function expectSilentPass(r: Run): void {
  expect({ exit: r.exitCode, stdout: r.stdout, stderr: r.stderr }, show(r)).toEqual({ exit: 0, stdout: "", stderr: "" });
}

/** The real program behind `name`. */
const REAL = (name: string): string => (name === "cat" ? "/bin/cat" : `/usr/bin/${name}`);

/** The shipped launchers, with no outside program in the standard folders. */
function rootWithoutTools(): string {
  const root = tempDir("root");
  cpSync(PROCESS_DIR, join(root, "templates", "hooks", "process"), { recursive: true });
  const launcher = join(root, "templates", "hooks", "process", "_launch-blocking.sh");
  const text = readFileSync(launcher, "utf-8");
  writeFileSync(launcher, text.replace(/(?:\/usr)?\/bin\/(?=cat|grep|sed|\$1)/g, "/no-such-folder/"));
  return root;
}

/** A PATH folder with the stand-in `bun`, links to the `real` tools, and other stand-ins. */
function tools(bun: string, real: string[], fake: Record<string, string> = {}): string {
  const bin = standIns({ bun, ...fake });
  for (const name of real) symlinkSync(REAL(name), join(bin, name));
  return bin;
}

/** Refuses when it is given a payload, and passes on purpose when it is given none. */
const READS = [
  "IFS= read -r line || [ -n \"$line\" ]",
  "[ -n \"$line\" ] && { echo 'got the payload' >&2; exit 2; }",
  "printf 'dpt-hook-end %s 0\\n' \"$DPT_HOOK_PROOF\"",
].join("\n");
const PASSES = "printf 'dpt-hook-end %s 0\\n' \"$DPT_HOOK_PROOF\"";

// ------------------------------------------------------------ AC-STE-982.15

describe("AC-STE-982.15 — the programs the launcher needs", () => {
  test.each([...ALL_HOOKS])("AC-STE-982.15: %s gets the payload with cat found on the PATH", async (hook) => {
    const bin = tools(READS, ["cat", "grep", "sed"]);
    const r = await run(hook, { root: rootWithoutTools(), path: bin, stdin: legPayload(hook, MATCHING) });
    expect({ exit: r.exitCode, stderr: r.stderr }, show(r)).toEqual({ exit: 2, stderr: "got the payload\n" });
  });

  const FAILED_READS: [string, () => string][] = [
    ["cat fails", () => tools(PASSES, ["grep", "sed"], { cat: "printf '{'; exit 1" })],
    ["there is no cat", () => tools(PASSES, ["grep", "sed"])],
  ];
  for (const [name, bin] of FAILED_READS) {
    test.each([...ALL_HOOKS])(`AC-STE-982.15: %s is refused when ${name}`, async (hook) => {
      const r = await run(hook, { root: rootWithoutTools(), path: bin(), stdin: legPayload(hook, MATCHING) });
      expectRefused(r, hook);
      expect(r.stderr).toContain("could not be read");
      // Every call is refused then, so the text names no command that goes through.
      expect(r.stderr).not.toContain("lets those through");
    });
  }

  const SEARCHES: [string, () => string][] = [
    ["grep is missing", () => tools(KILLED, ["cat", "sed"])],
    ["grep fails", () => tools(KILLED, ["cat", "sed"], { grep: "exit 2" })],
    ["sed is missing", () => tools(KILLED, ["cat", "grep"])],
    ["sed fails", () => tools(KILLED, ["cat", "grep"], { sed: "exit 1" })],
  ];
  for (const [name, bin] of SEARCHES) {
    test.each([...ALL_HOOKS])(`AC-STE-982.15: a crashed %s refuses its matching call when ${name}`, async (hook) => {
      const r = await run(hook, { root: rootWithoutTools(), path: bin(), stdin: legPayload(hook, MATCHING) });
      expectRefused(r, hook);
    });
  }

  test("AC-STE-982.15: with grep on the PATH only, a crashed fork guard still tells a fork from the main session", async () => {
    const o = { root: rootWithoutTools(), path: tools(KILLED, ["cat", "grep", "sed"]) };
    expectRefused(await run(FORK, { ...o, stdin: payload({ command: MATCHING, fork: true }) }), FORK);
    const main = await run(FORK, { ...o, stdin: payload({ command: MATCHING }) });
    expect(main.exitCode, show(main)).toBe(0);
  });
});

// ------------------------------------------------------------ AC-STE-982.16

/** A project folder with the given files. */
function project(files: Record<string, string>): string {
  const dir = tempDir("project");
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}

describe("AC-STE-982.16 — a project's Bun setup and the hooks", () => {
  test.each([...BASH_HOOKS])("AC-STE-982.16: %s works where the project's preload can't be loaded", async (hook) => {
    const cwd = project({ "bunfig.toml": 'preload = ["./not-installed.ts"]\n' });
    expectSilentPass(await run(hook, { cwd, stdin: payload({ command: "git status", cwd, fork: hook === FORK }) }));
  });

  test("AC-STE-982.16: a hook loads neither the project's bunfig.toml nor its .env files", async () => {
    const vars = [".env", ".env.local", ".env.development", ".env.production", ".env.test"];
    const files: Record<string, string> = {
      "bunfig.toml": 'preload = ["./pre.ts"]\n[define]\nFROM_DEFINE = "true"\n',
      "pre.ts": "globalThis.FROM_PRELOAD = true;\n",
    };
    vars.forEach((name, i) => (files[name] = `DPT_982_VAR_${i}=set\n`));
    const root = pluginRoot(
      GATE,
      `const seen = Object.keys(process.env).filter((k) => k.startsWith("DPT_982_VAR_"));
if ("FROM_PRELOAD" in globalThis) seen.push("preload");
if (typeof FROM_DEFINE !== "undefined") seen.push("define");
console.log(JSON.stringify(seen));
console.log("dpt-hook-end " + process.env.DPT_HOOK_PROOF + " 0");
`,
    );
    const r = await run(GATE, { root, cwd: project(files), stdin: payload({ command: MATCHING }) });
    expect({ exit: r.exitCode, stdout: r.stdout, stderr: r.stderr }, show(r)).toEqual({ exit: 0, stdout: "[]\n", stderr: "" });
  });

  test("AC-STE-982.16: a hook keeps the variables of the session", async () => {
    const root = pluginRoot(
      GATE,
      `console.log(process.env.DPT_982_SESSION);
console.log("dpt-hook-end " + process.env.DPT_HOOK_PROOF + " 0");
`,
    );
    const r = await run(GATE, { root, stdin: payload({ command: MATCHING }), env: { DPT_982_SESSION: "kept" } });
    expect({ exit: r.exitCode, stdout: r.stdout }, show(r)).toEqual({ exit: 0, stdout: "kept\n" });
  });
});

// ------------------------------------------------------------ AC-STE-982.17

describe("AC-STE-982.17 — an error outside the hook's main path", () => {
  const LOOSE: [string, string][] = [
    ["a timer", 'setTimeout(() => { throw new Error("loose error"); }, 5);'],
    ["a promise nobody waits for", 'void Promise.reject(new Error("loose error"));'],
  ];
  const hookBody = (loose: string, end: string): string =>
    `import { endHook } from ${JSON.stringify(SESSION_TS)};\n${loose}\nawait Bun.sleep(60);\n${end}\n`;

  for (const code of [0, 1]) {
    test.each(LOOSE)(`AC-STE-982.17: an error in %s makes an end with ${code} a crash, and is shown`, async (_name, loose) => {
      const root = pluginRoot(GATE, hookBody(loose, `endHook(${code});`));
      const r = await run(GATE, { root, stdin: payload({ command: MATCHING }) });
      expectRefused(r, GATE);
      expect(r.stderr).toContain("crashed");
      expect(r.stderr).toContain("loose error");
    });
  }

  test.each(LOOSE)("AC-STE-982.17: after an error in %s, a refusal of the hook itself stays", async (_name, loose) => {
    const root = pluginRoot(GATE, hookBody(loose, 'process.stderr.write("own refusal\\n");\nprocess.exit(2);'));
    const r = await run(GATE, { root, stdin: payload({ command: HARMLESS }) });
    expect({ exit: r.exitCode, own: r.stderr.includes("own refusal"), crashed: r.stderr.includes("crashed") }, show(r)).toEqual({
      exit: 2,
      own: true,
      crashed: false,
    });
  });
});

// ------------------------------------------------------------- AC-STE-982.2

describe("AC-STE-982.2 — upper and lower case", () => {
  const CASES = ["GIT commit -m x", "Git push", "GH pr create", "/usr/bin/Gh pr create"];
  for (const command of CASES) {
    test.each([...BASH_HOOKS])(`AC-STE-982.2: a crashed %s refuses \`${command}\``, async (hook) => {
      const r = await run(hook, { bin: standIns({ bun: KILLED }), stdin: legPayload(hook, command) });
      expectRefused(r, hook);
    });
  }
});
