// The git runner of STE-609, in a module of its own (STE-970): it imports no
// toolkit module, so any module can use it without closing an import cycle.

import { type SpawnSyncReturns, spawnSync } from "node:child_process";

/** Env keys that would point git at a repository other than the one at `cwd`. */
const GIT_LOCATION_ENV = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_COMMON_DIR",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_PREFIX",
  "GIT_NAMESPACE",
];

/**
 * THE non-interactive git runner (STE-609): git in `cwd` with stdin from
 * `input` or ignored, no terminal prompt, no pager, a timeout, and every
 * location variable (`GIT_DIR`, `GIT_WORK_TREE`, …) scrubbed so the answer is
 * about the repository at `cwd` — not whichever one an enclosing hook points
 * at. Returns the raw spawn result; callers decide what a failure means.
 */
export function runGit(
  cwd: string,
  args: readonly string[],
  opts: { input?: string; timeoutMs: number },
): SpawnSyncReturns<Buffer> {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_PAGER: "cat" };
  for (const key of GIT_LOCATION_ENV) delete env[key];
  return spawnSync("git", [...args], {
    cwd,
    env,
    input: opts.input,
    stdio: [opts.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    timeout: opts.timeoutMs,
    maxBuffer: 256 * 1024 * 1024,
  });
}
