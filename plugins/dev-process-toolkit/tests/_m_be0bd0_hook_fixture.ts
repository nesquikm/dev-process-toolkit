// M_be0bd0 — the shipped commit hooks run on real payloads. A helper module, never collected as a suite.

import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { announcementRecords, runFrontDoor } from "./_gate_receipt_fixture";
import { PLUGIN, run as runScript, tempDir } from "./_m_be0bd0_fixture";

export const SID = "session-hook";
const HOOKS = ["templates", "hooks", "_lib", "hooks"];
export const GATE = "pre-commit-gate-check.ts";
export const TDD = "pre-commit-tdd-orchestrator.ts";

const said = { type: "user", message: { role: "user", content: "commit it" } };

/** A transcript with a gate-check run whose receipt covers each checkout as it is now; without roots, no evidence. */
export function transcript(...roots: string[]): string {
  const minted = roots.map((root, i) => {
    const r = runFrontDoor("gate-check", root, SID);
    if (r.exitCode !== 0) throw new Error(`front door: ${r.stderr}`);
    return announcementRecords(r.stdout.split("\n").filter(Boolean), `bash-${i}`);
  });
  const skill = [
    { type: "assistant", timestamp: new Date(Date.now() - 3_600_000).toISOString(), message: { content: [{ type: "tool_use", id: "sk", name: "Skill", input: { skill: "dev-process-toolkit:gate-check" } }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "sk", is_error: false }] } },
  ].map((r) => JSON.stringify(r));
  const dir = join(tempDir(), "t");
  mkdirSync(dir);
  const file = join(dir, "transcript.jsonl");
  writeFileSync(file, [JSON.stringify(said), ...(roots.length > 0 ? skill : []), ...minted.flat()].join("\n") + "\n");
  return file;
}

/** Run one shipped hook on a Bash command, as the harness does. */
export function hook(name: string, cwd: string, command: string, file: string, plugin: string = PLUGIN, env: Record<string, string> = {}): { code: number; out: string; err: string } {
  const payload = { session_id: SID, transcript_path: file, cwd, hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command } };
  return runScript(join(plugin, ...HOOKS, name), [], cwd, { CLAUDE_PLUGIN_ROOT: plugin, CLAUDE_CODE_SESSION_ID: SID, ...env }, JSON.stringify(payload));
}

/** A `git` first on the PATH that runs `body` (shell) when its arguments fit the `case` pattern; the rest goes to the real git. */
export function gitWhen(pattern: string, body: string): Record<string, string> {
  const bin = tempDir();
  writeFileSync(join(bin, "git"), `#!/bin/sh\ncase "$*" in ${pattern}) ${body} ;; esac\nexec '${Bun.which("git")}' "$@"\n`);
  chmodSync(join(bin, "git"), 0o755);
  return { PATH: `${bin}:${process.env.PATH ?? ""}` };
}

/** The same for the question which branch HEAD is on. */
export const gitWithoutBranch = (body: string) => gitWhen('*symbolic-ref*" HEAD"', body);
