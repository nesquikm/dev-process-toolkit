// STE-974 (M_24ce48) — shared fixture: a fake `git` first on the PATH, and the
// shipped hooks spawned as the harness spawns them.
//
// Leading underscore: a helper module, never collected as a suite.
//
// The fake logs every call to a file and can fail every call, every call from
// number N on, or only the calls whose arguments match an extended regular
// expression. A call that does not fail is handed to the real git.

import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { git, makeArchiveRepo, writeAt } from "./_archive_only_fixture";
import { childResult, withNote } from "./_child_result";
import { runFrontDoor } from "./_gate_receipt_fixture";

export const PLUGIN_ROOT = join(import.meta.dir, "..");
export const SRC = join(PLUGIN_ROOT, "adapters", "_shared", "src");
export const HOOKS = join(PLUGIN_ROOT, "templates", "hooks", "_lib", "hooks");
export const TDD_HOOK = join(HOOKS, "pre-commit-tdd-orchestrator.ts");
export const GATE_HOOK = join(HOOKS, "pre-commit-gate-check.ts");
export const PR_HOOK = join(HOOKS, "pre-pr-spec-review.ts");
export const TRACKER_HOOK = join(HOOKS, "pre-tracker-write-gate.ts");
export const SID = "s-974";

/** The shortened limit the hanging cases run under. */
export const SHORT_LIMIT_MS = 3000;
/** Loose upper bound for a hook whose git hangs: the machine may be busy. */
export const HUNG_BOUND_MS = 18_000;

const REAL_GIT = Bun.which("git") ?? "/usr/bin/git";

export type Failure = "killed" | "exit127" | "cannot-start" | "missing" | "timeout" | "stale-git-dir";
export const ALL_FAILURES: readonly Failure[] = ["killed", "exit127", "cannot-start", "missing", "timeout", "stale-git-dir"];

export interface FakeOpts {
  /** `killed` | `exit127` | `sleep` | `stubborn` (sleeps and ignores SIGTERM); absent: pass through. */
  mode?: "killed" | "exit127" | "sleep" | "stubborn";
  /** Fail from this call number (1-based) on. */
  from?: number;
  /** Fail only calls whose arguments, joined by spaces, match this extended regex. */
  match?: string;
  sleepSeconds?: number;
}

export interface Fake {
  env: Record<string, string>;
  /** Every call so far, arguments joined by spaces. */
  calls(): string[];
  /** Process ids of the calls that went to sleep. */
  sleepers(): number[];
}

const temps: string[] = [];
const fakes: Fake[] = [];

export function tempDir(label = "x"): string {
  const d = realpathSync(mkdtempSync(join(tmpdir(), `dpt-974-${label}-`)));
  temps.push(d);
  return d;
}

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** True once every sleeping call is gone; waits at most 5 s. */
export async function sleepersGone(fake: Fake): Promise<boolean> {
  const deadline = Date.now() + 5000;
  while (fake.sleepers().some(alive)) {
    if (Date.now() > deadline) return false;
    await Bun.sleep(50);
  }
  return true;
}

/** Teardown: kill any sleeper a hook left behind, then remove every temp dir. */
export function cleanup(): void {
  for (const f of fakes.splice(0)) {
    for (const pid of f.sleepers()) {
      if (alive(pid)) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          /* gone */
        }
      }
    }
  }
  for (const d of temps.splice(0)) spawnSync("rm", ["-rf", d]);
}

const lines = (p: string): string[] => (existsSync(p) ? readFileSync(p, "utf-8").split("\n").filter((l) => l !== "") : []);

function script(body: string): string {
  const bin = tempDir("bin");
  writeFileSync(join(bin, "git"), body);
  chmodSync(join(bin, "git"), 0o755);
  return bin;
}

export function fakeGit(o: FakeOpts = {}): Fake {
  const dir = tempDir("fake");
  const log = join(dir, "calls.log");
  const pids = join(dir, "pids.log");
  writeFileSync(log, "");
  const bin = script(
    [
      "#!/bin/sh",
      `printf '%s\\n' "$*" >> '${log}'`,
      "n=0",
      `while IFS= read -r _; do n=$((n+1)); done < '${log}'`,
      "hit=0",
      `if [ -n "$FG_MODE" ] && [ "$n" -ge "\${FG_FROM:-1}" ]; then`,
      `  if [ -z "$FG_MATCH" ] || printf '%s\\n' "$*" | /usr/bin/grep -Eq -e "$FG_MATCH"; then hit=1; fi`,
      "fi",
      'if [ "$hit" = 1 ]; then',
      '  case "$FG_MODE" in',
      "    killed) kill -KILL $$ ;;",
      "    exit127) exit 127 ;;",
      `    sleep) echo $$ >> '${pids}'; exec /bin/sleep "$FG_SLEEP" ;;`,
      `    stubborn) trap '' TERM; echo $$ >> '${pids}'; exec /bin/sleep "$FG_SLEEP" ;;`,
      "  esac",
      "fi",
      `exec '${REAL_GIT}' "$@"`,
      "",
    ].join("\n"),
  );
  const fake: Fake = {
    env: {
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      FG_MODE: o.mode ?? "",
      FG_FROM: String(o.from ?? 1),
      FG_MATCH: o.match ?? "",
      FG_SLEEP: String(o.sleepSeconds ?? 20),
    },
    calls: () => lines(log),
    sleepers: () => lines(pids).map(Number),
  };
  fakes.push(fake);
  return fake;
}

export interface Broken {
  env: Record<string, string>;
  /** Null when no wrapper can be called (`missing`, `cannot-start`). */
  fake: Fake | null;
  /** What a message must match to say how git failed. */
  how: RegExp;
}

export function broken(failure: Failure, match?: string): Broken {
  const startHow = /start|spawn|ENOENT|not (be )?(found|run|start)|could not be run|cannot (be )?run|missing|on the PATH/i;
  switch (failure) {
    case "killed": {
      const fake = fakeGit({ mode: "killed", match });
      return { env: fake.env, fake, how: /kill|signal/i };
    }
    case "exit127": {
      const fake = fakeGit({ mode: "exit127", match });
      return { env: fake.env, fake, how: /127/ };
    }
    case "timeout": {
      const fake = fakeGit({ mode: "sleep", match });
      return {
        env: { ...fake.env, DPT_LOCAL_GIT_LIMIT_MS: String(SHORT_LIMIT_MS) },
        fake,
        how: /longer than|timed? ?out|time ?limit|limit/i,
      };
    }
    case "stale-git-dir": {
      const fake = fakeGit();
      return { env: { ...fake.env, GIT_DIR: join(tempDir("stale"), "no-such-git-dir") }, fake, how: /128/ };
    }
    case "cannot-start":
      // The only `git` on the PATH names an interpreter that does not exist.
      return { env: { PATH: script("#!/no/such/interpreter\n") }, fake: null, how: startHow };
    case "missing":
      return { env: { PATH: tempDir("nogit") }, fake: null, how: startHow };
  }
}

export function baseEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env = { ...process.env } as Record<string, string>;
  for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "CLAUDE_PROJECT_DIR", "DPT_LOCAL_GIT_LIMIT_MS", "CLAUDE_PLUGIN_OPTION_TRACKER_WRITE_GATE"]) {
    delete env[k];
  }
  env.CLAUDE_PLUGIN_ROOT = PLUGIN_ROOT;
  env.CLAUDE_CODE_SESSION_ID = SID;
  env.GIT_CONFIG_NOSYSTEM = "1";
  env.GIT_CONFIG_GLOBAL = "/dev/null";
  return { ...env, ...extra };
}

export interface Run {
  exitCode: number;
  stdout: string;
  stderr: string;
  ms: number;
}

/** Run a bun module. Bun is started by its absolute path, so the PATH may lack everything. */
export async function runBun(args: string[], o: { cwd: string; env?: Record<string, string>; stdin?: string }): Promise<Run> {
  const started = Date.now();
  const proc = Bun.spawn([process.execPath, "run", ...args], {
    cwd: o.cwd,
    env: baseEnv(o.env),
    stdin: new Response(o.stdin ?? "").body,
    stdout: "pipe",
    stderr: "pipe",
    timeout: 30_000,
    killSignal: "SIGKILL",
  });
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  const child = childResult(proc, [process.execPath, "run", ...args]);
  return { exitCode: child.code, stdout, stderr: withNote(stderr, child.note), ms: Date.now() - started };
}

export function runHook(
  hook: string,
  cwd: string,
  transcript: string,
  command: string,
  env: Record<string, string> = {},
): Promise<Run> {
  const stdin = JSON.stringify({
    session_id: SID,
    transcript_path: transcript,
    cwd,
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command },
  });
  return runBun([hook], { cwd, env, stdin });
}

export const show = (r: Run): string => `exit=${r.exitCode} ms=${r.ms}\n--- stderr ---\n${r.stderr}`;

/** `git` as a word: not `.git`, not `gate`. */
export const GIT_WORD = /(?<![\w./-])git(?![\w-])/i;

/** True when one line of `stderr` names git and also matches `how`. */
export function gitSays(stderr: string, how: RegExp): boolean {
  return stderr.split("\n").some((l) => GIT_WORD.test(l) && how.test(l));
}

/** A stack trace of an uncaught throw. */
export const CRASH = /^\s+at .+:\d+:\d+\)?$|error: Executable not found|ENOENT: no such file or directory, posix_spawn/m;

// ------------------------------------------------------------- transcripts

export function writeTranscript(records: unknown[]): string {
  const file = join(tempDir("tr"), "transcript.jsonl");
  writeFileSync(file, records.map((r) => JSON.stringify(r)).join("\n") + "\n");
  return file;
}

export const userSays = (text: string): unknown => ({
  type: "user",
  timestamp: new Date().toISOString(),
  message: { role: "user", content: text },
});

export const bareTranscript = (): string => writeTranscript([userSays("no evidence here")]);

export function skillRecords(skill: string): unknown[] {
  return [
    {
      type: "assistant",
      timestamp: new Date(Date.now() - 3_600_000).toISOString(),
      message: { content: [{ type: "tool_use", id: "sk-974", name: "Skill", input: { skill: `dev-process-toolkit:${skill}` } }] },
    },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "sk-974", is_error: false }] } },
  ];
}

/** A session that ran the Skill and minted its receipt for `repo` through the shipped front door. */
export function evidence(repo: string, skill: "gate-check" | "tdd" | "spec-review", extra: unknown[] = []): string {
  const r = runFrontDoor(skill, repo, SID);
  if (r.exitCode !== 0) throw new Error(`front door ${skill}: ${r.stderr}`);
  return writeTranscript([
    ...skillRecords(skill),
    {
      type: "assistant",
      timestamp: new Date().toISOString(),
      message: {
        content: [
          {
            type: "tool_use",
            id: "bash-974",
            name: "Bash",
            input: { command: `bun run "\${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/gate_receipt.ts" ${skill} .` },
          },
        ],
      },
    },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "bash-974", is_error: false, content: r.stdout }] } },
    ...extra,
  ]);
}

// ------------------------------------------------------------ repositories

export { git, writeAt };

/** A managed checkout with a stack marker, one source file and two tests, committed. */
export function codeRepo(): string {
  const dir = makeArchiveRepo(join(tempDir("code"), "repo"));
  writeAt(dir, "package.json", '{"name":"fixture","version":"0.0.0","private":true}\n');
  writeAt(dir, ".gitignore", ".dpt/\n");
  writeAt(dir, "tests/a.test.ts", Array.from({ length: 10 }, (_, i) => `// a line ${i}`).join("\n") + "\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "chore: stack");
  return dir;
}

export function stageNewTest(dir: string): void {
  writeAt(dir, "tests/b.test.ts", "// new test\n");
  git(dir, "add", "tests/b.test.ts");
}

export function stageCode(dir: string): void {
  writeAt(dir, "src/app.ts", "export const app = 2;\n");
  git(dir, "add", "-A");
}

export function mkdirs(path: string): string {
  mkdirSync(path, { recursive: true });
  return path;
}
