// STE-974 — a time limit for local git calls, and words for how one failed.

export const LOCAL_GIT_LIMIT_MS = 10_000;

/** The limit in force; `DPT_LOCAL_GIT_LIMIT_MS` may only shorten it. */
function limitMs(): number {
  const n = Number(process.env.DPT_LOCAL_GIT_LIMIT_MS);
  return n > 0 && n < LOCAL_GIT_LIMIT_MS ? Math.ceil(n) : LOCAL_GIT_LIMIT_MS;
}

export interface LocalGit {
  ok: boolean;
  stdout: Buffer;
  stderr: string;
  /** How git failed, as a clause that starts with "git"; empty when `ok`. */
  failure: string;
  /** git's exit code; null when git did not exit by itself. */
  exitCode: number | null;
}

/** Set once a call reaches the limit: later calls in this process fail at once. */
let hung = "";

const failed = (failure: string, stderr = "", exitCode: number | null = null): LocalGit =>
  ({ ok: false, stdout: Buffer.alloc(0), stderr, failure, exitCode });

/** The words for a call that reached the limit in this process; empty when none did. */
export const gitTimedOut = (): string => hung;

/** True when a `-z` list does not end with its separator, so git did not finish it. */
function cutOff(args: string[], stdout: Buffer): boolean {
  const end = args.indexOf("--");
  const zero = (end < 0 ? args : args.slice(0, end)).includes("-z");
  return zero && stdout.length > 0 && stdout[stdout.length - 1] !== 0;
}

/**
 * Run git under the limit; `stdout` is kept when git exits non-zero by itself,
 * so a reader must ask `ok` or the exit code before it trusts a list.
 * `env` changes single variables for the child: a value sets one, `undefined`
 * removes one. Left out, the child gets the environment of this process.
 */
export function runLocalGit(
  args: string[],
  stdin?: Uint8Array,
  cwd?: string,
  env?: Record<string, string | undefined>,
): LocalGit {
  if (hung !== "") return failed(hung);
  const limit = limitMs();
  const childEnv = { ...process.env, ...env };
  for (const name in childEnv) if (childEnv[name] === undefined) delete childEnv[name];
  try {
    const p = Bun.spawnSync(["git", ...args], {
      cwd,
      stdin: stdin ?? "ignore",
      stdout: "pipe",
      stderr: "pipe",
      timeout: limit,
      killSignal: "SIGKILL",
      env: childEnv,
    });
    const stderr = p.stderr.toString();
    if (p.exitedDueToTimeout) {
      hung = `git ran longer than ${limit} ms and was killed`;
      return failed(hung, stderr);
    }
    if (p.signalCode) return failed(`git was killed by signal ${p.signalCode}`, stderr);
    if (p.exitCode !== 0) return { ...failed(`git exited ${p.exitCode}`, stderr, p.exitCode), stdout: p.stdout };
    if (cutOff(args, p.stdout)) return failed("git ended a list without its last separator", stderr);
    return { ok: true, stdout: p.stdout, stderr, failure: "", exitCode: 0 };
  } catch (e) {
    return failed(`git could not be started (${e instanceof Error ? e.message.split("\n")[0] : String(e)})`);
  }
}

/** A line for a refusal when git itself does not run; empty when it does. */
export function brokenGitNote(): string {
  const probe = runLocalGit(["--version"]);
  return probe.ok ? "" : `Note: ${probe.failure.replace(/ \(.*\)$/, "")}, so only recorded evidence could be checked.\n`;
}
