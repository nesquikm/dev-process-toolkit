// STE-971 (M_498ac7) audit retry — AC-STE-971.18 and the untrusted half of AC-STE-971.12.
//
// AC-STE-971.18: a gate_reuse.ts step receipt carries the same `evidence.door` stamp as a
// gate_receipt.ts receipt, a step whose stamp disagrees with the installed door its call
// named is not reused, and a sibling version's step is not reused under another version's key.
// AC-STE-971.12 (untrusted half): a `fail` recorded through an unlisted copy's door still
// refuses the commit, whatever the earlier run and pass did.
//
// Plugin copies are laid out as Claude Code's cache lays them out, with a registry beside them.

import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { cwdToSlug } from "../adapters/_shared/src/find_current_session";
import { writeDptGitignore } from "../adapters/_shared/src/setup/dpt_gitignore";
import { receiptDigest } from "../adapters/_shared/src/tracker_receipts";
import {
  DOOR_REL,
  checkoutFor,
  cleanupTemps,
  door,
  hookOver,
  makeCache,
  outcomeCmd,
  refused,
  permitted,
  runCmd,
  runSteps,
  sha256Of,
  show,
  tempDir,
} from "./_m_498ac7_ste971_fixture";
import {
  GATE_OUTCOMES_ON,
  GIT_ENV,
  SETTINGS_HEAD,
  SID,
  bashCall as contentOnlyBashCall,
  git,
  makeTree,
  mintRun,
  receiptDirOf,
  runCli,
  skillCall,
  writeTranscript,
} from "./_m_7bc805_gate_outcome_fixture";

setDefaultTimeout(180_000);
afterAll(() => cleanupTemps());

const LABEL = "test";
const REUSE_REL = "adapters/_shared/src/gate_reuse.ts";
const reuseDoor = (root: string): string => join(root, REUSE_REL);
const STEP_LINE_RE = /^dpt-gate-step: .* receipt (\/.*\S) sha256:([0-9a-f]{64})$/m;

// A (3.21.0) and B (3.22.0) are listed; U (3.23.0) is an unlisted cache folder.
const cache = makeCache("steps", ["3.21.0", "3.22.0", "3.23.0"], ["3.21.0", "3.22.0"]);
const A = cache.roots["3.21.0"]!;
const B = cache.roots["3.22.0"]!;
const U = cache.roots["3.23.0"]!;

function reuseTree(label: string): string {
  const root = makeTree(label, "on");
  writeDptGitignore(root);
  writeFileSync(join(root, "specs", "settings.yaml"), SETTINGS_HEAD + GATE_OUTCOMES_ON + "optimizations:\n  gate_commands: reuse\n");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "knob reuse");
  return root;
}

/** `bun run <root>/gate_reuse.ts run <tree> test -- <cmd>` under a config dir whose transcripts are `cfg`. */
function runStep(via: string, tree: string, cfg: string, cmd: string): { exitCode: number; stdout: string; stderr: string } {
  const p = spawnSync(process.execPath, ["run", reuseDoor(via), "run", tree, LABEL, "--", cmd], {
    cwd: tree,
    env: { ...(process.env as Record<string, string>), ...GIT_ENV, CLAUDE_CONFIG_DIR: cfg, CLAUDE_CODE_SESSION_ID: SID },
    encoding: "utf-8",
  });
  return { exitCode: p.status ?? -1, stdout: p.stdout ?? "", stderr: p.stderr ?? "" };
}

/** One Bash call as Claude Code records it: the result's stdout also sits in `toolUseResult.stdout`, which a step line is vouched by. */
function bashCall(id: string, command: string, stdout: string): string[] {
  const [use, result] = contentOnlyBashCall(id, command, stdout);
  const record = JSON.parse(result as string);
  record.toolUseResult = { stdout, stderr: "", interrupted: false, isImage: false };
  return [use as string, JSON.stringify(record)];
}

const stepCommand = (via: string, tree: string, cmd: string): string => `bun run "${reuseDoor(via)}" run "${tree}" ${LABEL} -- '${cmd}'`;

interface Session {
  tree: string;
  cfg: string;
  cmd: string;
  sentinel: string;
  stepPath: string;
}

/**
 * A genuine stored pass: a run, one front-door step and an outcome pass naming it, every one announced in the
 * transcript by the call that printed it. The run and outcome go through `via.run`, the step through `via.step`.
 * `tamper` edits the step receipt's JSON, and the transcript's step line is rewritten to name the new digest,
 * so the receipt is still vouched and only its stamp can condemn it.
 */
function build(label: string, via: { run: string; step: string }, tamper?: (record: Record<string, any>) => void): Session {
  const tree = reuseTree(label);
  const cfg = join(tempDir(`971-${label}-cfg`), "config");
  mkdirSync(join(cfg, "projects"), { recursive: true });
  const sentinel = join(tempDir(`971-${label}-s`), "sentinel");
  const cmd = `touch ${sentinel} && echo ok`;

  const run = mintRun(tree, "gate-check", { frontDoor: door(via.run) });
  const step = runStep(via.step, tree, cfg, cmd);
  if (step.exitCode !== 0) throw new Error(`step failed: ${step.stderr}`);
  const m = STEP_LINE_RE.exec(step.stdout);
  if (m === null) throw new Error(`no step announcement: ${step.stdout}`);
  const stepPath = m[1]!;
  let stepOut = step.stdout;
  if (tamper !== undefined) {
    const record = JSON.parse(readFileSync(stepPath, "utf-8")) as Record<string, any>;
    tamper(record);
    writeFileSync(stepPath, JSON.stringify(record, null, 2) + "\n");
    stepOut = step.stdout.replace(`sha256:${m[2]}`, `sha256:${receiptDigest(readFileSync(stepPath))}`);
  }
  const out = runCli(["outcome", "gate-check", tree, "pass", "--step", `${LABEL}=pass`], { frontDoor: door(via.run) });
  if (out.exitCode !== 0) throw new Error(`outcome failed: ${out.stderr}`);

  const dir = join(cfg, "projects", cwdToSlug(tree));
  mkdirSync(dir, { recursive: true });
  const records = [
    ...skillCall("gate"),
    ...bashCall("b0", runCmd(door(via.run), "gate-check", tree), run.run.stdout),
    ...bashCall("b1", stepCommand(via.step, tree, cmd), stepOut),
    ...bashCall("b2", `${outcomeCmd(door(via.run), "gate-check", tree)} --step ${LABEL}=pass`, out.stdout),
  ];
  writeFileSync(join(dir, `${SID}.jsonl`), `${records.join("\n")}\n`);
  rmSync(sentinel, { force: true });
  return { tree, cfg, cmd, sentinel, stepPath };
}

/** Ask the copy at `via` to run the step again: did it reuse the stored pass, or run the command? */
function again(s: Session, via: string): { reused: boolean; ran: boolean; out: string } {
  rmSync(s.sentinel, { force: true });
  const r = runStep(via, s.tree, s.cfg, s.cmd);
  return { reused: /^dpt-reuse: /m.test(r.stdout), ran: existsSync(s.sentinel), out: `exit=${r.exitCode}\n${r.stdout}\n${r.stderr}` };
}

describe("AC-STE-971.18 — a step receipt carries the door stamp", () => {
  test("a step run through the own door is stamped with that door's version and gate_receipt.ts digest", () => {
    const s = build("stamp-own", { run: A, step: A });
    const stamp = JSON.parse(readFileSync(s.stepPath, "utf-8")).evidence.door;
    expect(stamp).toEqual({ version: "3.21.0", sha256: sha256Of(door(A)) });
  });

  test("a step run through a sibling installed version's door carries that sibling's stamp", () => {
    const s = build("stamp-sibling", { run: B, step: B });
    const stamp = JSON.parse(readFileSync(s.stepPath, "utf-8")).evidence.door;
    expect(stamp).toEqual({ version: "3.22.0", sha256: sha256Of(door(B)) });
  });
});

describe("AC-STE-971.18 — a step whose stamp disagrees with its installed door is not reused", () => {
  test("control: an untouched stamped step is reused through its own door", () => {
    const s = build("ctl", { run: A, step: A });
    const r = again(s, A);
    expect({ reused: r.reused, ran: r.ran }).toEqual({ reused: true, ran: false });
  });

  test("[mutation: skipping the stamp check] a stamp with another digest is not reused", () => {
    const s = build("bad-sha", { run: A, step: A }, (rec) => {
      rec.evidence.door = { version: "3.21.0", sha256: "0".repeat(64) };
    });
    const r = again(s, A);
    expect({ reused: r.reused, ran: r.ran }).toEqual({ reused: false, ran: true });
  });

  test("a stamp with another version is not reused", () => {
    const s = build("bad-version", { run: A, step: A }, (rec) => {
      rec.evidence.door = { version: "9.9.9", sha256: sha256Of(door(A)) };
    });
    const r = again(s, A);
    expect({ reused: r.reused, ran: r.ran }).toEqual({ reused: false, ran: true });
  });

  test("a step with no stamp is not reused", () => {
    const s = build("no-stamp", { run: A, step: A }, (rec) => {
      delete rec.evidence.door;
    });
    const r = again(s, A);
    expect({ reused: r.reused, ran: r.ran }).toEqual({ reused: false, ran: true });
  });
});

describe("AC-STE-971.18 — a sibling version's step is read, and is not reused under another version's key", () => {
  test("a stored pass from sibling B is reused by B, and is not reused through A, whose key holds another plugin version", () => {
    const s = build("sibling-key", { run: B, step: B });
    const throughB = again(s, B);
    const throughA = again(s, A);
    expect({ throughB: { reused: throughB.reused, ran: throughB.ran }, throughA: { reused: throughA.reused, ran: throughA.ran } }).toEqual({
      throughB: { reused: true, ran: false },
      throughA: { reused: false, ran: true },
    });
  });
});

describe("AC-STE-971.12 — a fail through an untrusted door still refuses the commit", () => {
  test("control: a run and a pass through the hook's own door permit the commit", async () => {
    const tree = checkoutFor("gate", "s12-ctl");
    const calls = runSteps("gate", tree, [
      { kind: "run", runner: A },
      { kind: "pass", runner: A },
    ]);
    const r = await hookOver("gate", A, tree, calls);
    expect(permitted(r), show(r)).toBe(true);
  });

  test("a run and pass through the own door, then a fail through an unlisted copy's door, refuse the commit", async () => {
    expect(existsSync(door(U))).toBe(true);
    expect(DOOR_REL.endsWith("gate_receipt.ts")).toBe(true);
    const tree = checkoutFor("gate", "s12-untrusted-fail");
    const calls = runSteps("gate", tree, [
      { kind: "run", runner: A },
      { kind: "pass", runner: A },
      { kind: "run", runner: A },
      { kind: "fail", runner: U },
    ]);
    expect(calls.at(-1)!.command).toContain(door(U));
    const r = await hookOver("gate", A, tree, calls);
    expect(refused(r), show(r)).toBe(true);
  });
});

// Keep the receipt-dir reader linked to the fixture so a layout change shows here.
test("the session's receipts live under the tree's store", () => {
  const tree = reuseTree("store");
  mintRun(tree, "gate-check", { frontDoor: door(A) });
  expect(readdirSync(receiptDirOf(tree)).filter((n: string) => n.endsWith(".json")).length).toBe(1);
});
