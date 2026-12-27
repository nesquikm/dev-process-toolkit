// STE-971 (M_498ac7) shared fixture — plugin copies laid out as Claude Code's
// cache lays them out, a plugin registry beside them, a probe that asks a copy's
// own reader, and a session builder that runs the hooks over real front-door runs.
//
// Leading underscore: a helper module, never collected as a suite.

import { childResult, withNote } from "./_child_result";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import {
  PLUGIN_ROOT,
  SHORT_OF,
  SID,
  bashCall,
  cleanupTemps,
  makeTree,
  mintRun,
  readJson,
  runCli,
  runHook,
  skillCall,
  stageCodeAndTest,
  tempDir,
  writeTranscript,
  type CliRun,
  type Hook,
} from "./_m_7bc805_gate_outcome_fixture";
import { pluginManifest } from "./_span_fixture";

export { PLUGIN_ROOT, SHORT_OF, SID, cleanupTemps, readJson, runHook, tempDir, type Hook };

export const PLUGIN = "dev-process-toolkit";
export const MARKET = "mkt";
/** The v3.21.0 line: a front door from before the stamp. */
export const OLD_REV = "2747cd70";
export const DOOR_REL = "adapters/_shared/src/gate_receipt.ts";
export const door = (root: string): string => join(root, DOOR_REL);
export const sha256Of = (path: string): string => createHash("sha256").update(readFileSync(path)).digest("hex");

/** A runnable plugin copy at `root` with its own manifest (`null`: none). */
export function copyPlugin(root: string, version: string | null): string {
  mkdirSync(root, { recursive: true });
  cpSync(join(PLUGIN_ROOT, "templates"), join(root, "templates"), { recursive: true });
  cpSync(join(PLUGIN_ROOT, "adapters"), join(root, "adapters"), { recursive: true, filter: (s: string) => basename(s) !== "node_modules" });
  symlinkSync(join(PLUGIN_ROOT, "adapters", "_shared", "node_modules"), join(root, "adapters", "_shared", "node_modules"));
  if (version !== null) pluginManifest(root, version);
  return root;
}

/** Replace a copy's front door by the v3.21.0 bytes (no stamp). */
export function useOldDoor(root: string): void {
  const p = Bun.spawnSync(["git", "show", `${OLD_REV}:plugins/dev-process-toolkit/${DOOR_REL}`], { cwd: PLUGIN_ROOT, stdout: "pipe", stderr: "pipe" });
  if (p.exitCode !== 0) throw new Error(`git show ${OLD_REV} failed: ${p.stderr.toString()}`);
  writeFileSync(door(root), p.stdout);
}

export type Registry = "none" | "garbage" | "v1" | string[];

export interface Cache {
  plugins: string;
  roots: Record<string, string>;
  registryPath: string;
}

/**
 * `<plugins>/cache/mkt/dev-process-toolkit/<version>` for each version, and
 * `<plugins>/installed_plugins.json` listing `registry` (version numbers).
 */
export function makeCache(label: string, versions: readonly string[], registry: Registry): Cache {
  const plugins = realpathSync(tempDir(`971-${label}`));
  const roots: Record<string, string> = {};
  for (const v of versions) roots[v] = copyPlugin(join(plugins, "cache", MARKET, PLUGIN, v), v);
  const registryPath = join(plugins, "installed_plugins.json");
  if (registry === "garbage") writeFileSync(registryPath, "{ not json");
  else if (registry === "v1" || Array.isArray(registry)) {
    const listed = registry === "v1" ? Object.keys(roots) : registry;
    writeFileSync(
      registryPath,
      JSON.stringify({
        version: registry === "v1" ? 1 : 2,
        plugins: { [`${PLUGIN}@${MARKET}`]: listed.map((v) => ({ scope: "user", installPath: roots[v], version: v })) },
      }),
    );
  }
  return { plugins, roots, registryPath };
}

/** The tree-level link helper: `link` -> `target`, replacing what is there. */
export function relink(link: string, target: string): void {
  rmSync(link, { recursive: true, force: true });
  symlinkSync(target, link);
}

// ------------------------------------------------------------------- probe

const PROBE_SRC = `
const root = process.env.PROBE_ROOT;
const calls = JSON.parse(process.env.PROBE_CALLS);
const out = [];
for (const [mod, fn, args] of calls) {
  try {
    const m = await import(root + "/adapters/_shared/src/" + mod + ".ts");
    out.push(m[fn](...args));
  } catch (e) {
    out.push("THROWS: " + (e && e.message ? e.message : String(e)));
  }
}
console.log(JSON.stringify(out, (_k, v) => (v instanceof Set ? [...v] : v)));
`;
let probeFile = "";

export type ProbeCall = [mod: string, fn: string, args: unknown[]];

/** Ask the reader of the copy at `root` (its own root, as a hook would hold it), in a neutral cwd. */
export function probe(root: string, calls: ProbeCall[], env: Record<string, string> = {}): unknown[] {
  // Written anew whenever it is gone: in one bun process the fixture module is shared by every test file, and
  // another file's afterAll(cleanupTemps) deletes the folder this cached path points into.
  if (probeFile === "" || !existsSync(probeFile)) {
    probeFile = join(tempDir("971-probe"), "probe.ts");
    writeFileSync(probeFile, PROBE_SRC);
  }
  const clean: Record<string, string> = { ...(process.env as Record<string, string>) };
  delete clean.CLAUDE_PLUGIN_ROOT;
  const p = Bun.spawnSync(["bun", "run", probeFile], {
    cwd: tempDir("971-cwd"),
    env: { ...clean, ...env, PROBE_ROOT: root, PROBE_CALLS: JSON.stringify(calls) },
    stdout: "pipe",
    stderr: "pipe",
  });
  // The child is read through the shared helper (AC-STE-872.2): a killed probe is named, never a bare exit code.
  const child = childResult(p, ["bun", "run", probeFile]);
  const text = p.stdout.toString().trim();
  try {
    return JSON.parse(text.split("\n").at(-1) ?? "[]") as unknown[];
  } catch {
    throw new Error(`probe failed (exit ${child.code}): ${text}\n${withNote(p.stderr.toString(), child.note)}`);
  }
}

/** The verdict of one gate_receipt function for each command, read by the copy at `root`. */
export function verdicts(root: string, fn: string, commands: readonly string[], env: Record<string, string> = {}, extra: unknown[] = []): unknown[] {
  return probe(root, commands.map((c) => ["gate_receipt", fn, [c, ...extra]] as ProbeCall), env);
}

/** `bun run "<door>" <word> "<dir>"` */
export const runCmd = (doorPath: string, word: string, dir: string): string => `bun run "${doorPath}" ${word} "${dir}"`;
export const outcomeCmd = (doorPath: string, word: string, dir: string, verdict = "pass"): string => `bun run "${doorPath}" outcome ${word} "${dir}" ${verdict}`;
export const VAR_DOOR = "${CLAUDE_PLUGIN_ROOT}/" + DOOR_REL;

// ----------------------------------------------------------------- sessions

/** A toolkit-managed checkout with gate outcomes on, staged for the hook's commit or PR. */
export function checkoutFor(hook: Hook, label: string): string {
  const tree = makeTree(`971-${label}-${hook}`, "on");
  if (hook === "tdd") stageCodeAndTest(tree);
  else {
    writeFileSync(join(tree, "staged.txt"), "x\n");
    Bun.spawnSync(["git", "-C", tree, "add", "staged.txt"]);
  }
  return tree;
}

export interface Step {
  /** `run`, or `pass` / `fail` for the outcome call. */
  kind: "run" | "pass" | "fail";
  /** The door path the command text names (default: the runner's door). */
  named?: string;
  /** The root whose door actually runs. */
  runner: string;
}

export interface Ran {
  command: string;
  stdout: string;
}

/** Run each step through its runner's door, returning the calls a transcript would carry. */
export function runSteps(hook: Hook, tree: string, steps: readonly Step[], afterRun?: (receiptPath: string, line: string) => string): Ran[] {
  const word = SHORT_OF[hook];
  const out: Ran[] = [];
  for (const s of steps) {
    const named = s.named ?? door(s.runner);
    if (s.kind === "run") {
      const r = runCli([word, tree], { frontDoor: door(s.runner) });
      if (r.exitCode !== 0) throw new Error(`run failed through ${s.runner}: ${r.stderr}`);
      let stdout = r.stdout;
      if (afterRun !== undefined) {
        const m = /^dpt-receipt: (\S.*?) sha256:/m.exec(stdout);
        if (m) stdout = afterRun(m[1]!, stdout);
      }
      out.push({ command: runCmd(named, word, tree), stdout });
    } else {
      const r: CliRun = runCli(["outcome", word, tree, s.kind], { frontDoor: door(s.runner) });
      if (r.exitCode !== 0) throw new Error(`outcome failed through ${s.runner}: ${r.stderr}`);
      out.push({ command: outcomeCmd(named, word, tree, s.kind), stdout: r.stdout });
    }
  }
  return out;
}

/** The transcript for `calls`, after the gate's Skill call. */
export function transcriptOf(hook: Hook, calls: readonly Ran[]): string {
  const dir = tempDir("971-t");
  const recs = [...skillCall(hook), ...calls.flatMap((c, i) => bashCall(`b${i}`, c.command, c.stdout))];
  return writeTranscript(dir, recs);
}

/** Run `hook` at the copy `own` over `calls`. */
export async function hookOver(hook: Hook, own: string, tree: string, calls: readonly Ran[], env: Record<string, string> = {}): Promise<CliRun> {
  return runHook(hook, tree, transcriptOf(hook, calls), { pluginRoot: own, env });
}

export const permitted = (r: CliRun): boolean => r.exitCode === 0;
export const refused = (r: CliRun): boolean => r.exitCode === 2;
export const show = (r: CliRun): string => `exit=${r.exitCode}\n--- stderr ---\n${r.stderr}`;

/** The gate's own work, named per gate (AC-STE-971.11). */
export const GATE_WORK: Record<Hook, RegExp> = {
  gate: /run the gate's checks/i,
  tdd: /run the TDD cycle and its audit/i,
  pr: /run the review/i,
};

/** The commands a refusal prints for the own door: `bun run "<own door>" …` up to a backtick or the line's end. */
export function printedCommands(stderr: string, own: string): string[] {
  const needle = `bun run "${door(own)}"`;
  const found: string[] = [];
  let at = stderr.indexOf(needle);
  while (at !== -1) {
    let end = at;
    while (end < stderr.length && stderr[end] !== "`" && stderr[end] !== "\n") end++;
    let cmd = stderr.slice(at, end).trim().replace(/[.;,]+$/, "");
    cmd = cmd.replace(/<pass\|fail>/g, "pass");
    if (cmd.includes(" --step <")) cmd = cmd.slice(0, cmd.indexOf(" --step <")).trim();
    if (!found.includes(cmd)) found.push(cmd);
    at = stderr.indexOf(needle, end);
  }
  return found;
}

/** Run the printed commands word for word and return the calls a transcript would carry. */
export function followPrinted(cmds: readonly string[], tree: string): Ran[] {
  return cmds.map((command) => {
    const p = Bun.spawnSync(["bash", "-c", command], { cwd: tree, env: { ...(process.env as Record<string, string>), CLAUDE_CODE_SESSION_ID: SID }, stdout: "pipe", stderr: "pipe" });
    if (p.exitCode !== 0) throw new Error(`printed command failed (${command}): ${p.stderr.toString()}`);
    return { command, stdout: p.stdout.toString() };
  });
}

export { mintRun, runCli };
