/**
 * git's global options that take a separate value word (git 2.55). Shared by the
 * commit reader and the fork guard so the two never drift.
 * `--exec-path` takes its value only as `--exec-path=<p>`; `--super-prefix` and
 * `--list-cmds` are refused by git 2.55 as unknown options, so none is listed.
 */
export const GIT_VALUE_GLOBAL_OPTIONS: ReadonlySet<string> = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--config-env",
  "--attr-source",
  "--shallow-file",
]);
