// STE-971 (M_498ac7) — the commit and PR hooks over real front-door runs through sibling,
// older, edited and untrusted doors, with gate outcomes on; every refusal ends in a commit
// when its printed commands are run word for word.
//
// Each leg spawns a SHIPPED `.sh` wrapper of a plugin copy laid out as the cache lays it
// out, on a transcript whose receipts were written by SPAWNING a copy's front door.
// Hooks: A is the own (current) copy; B a listed sibling that stamps; O a listed sibling
// holding the v3.21.0 door (no stamp); U an unlisted cache folder; E is edited after use.
// Invented versions and temporary paths only.

import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync, symlinkSync, writeFileSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

import {
  DOOR_REL,
  GATE_WORK,
  SHORT_OF,
  VAR_DOOR,
  checkoutFor,
  cleanupTemps,
  door,
  followPrinted,
  hookOver,
  makeCache,
  permitted,
  printedCommands,
  readJson,
  refused,
  relink,
  runSteps,
  sha256Of,
  show,
  tempDir,
  useOldDoor,
  type Hook,
  type Ran,
  type Step,
} from "./_m_498ac7_ste971_fixture";

setDefaultTimeout(240_000);
afterAll(() => cleanupTemps());

const HOOKS = ["gate", "tdd", "pr"] as const;
const cache = makeCache("hooks", ["3.30.0", "3.31.0", "3.29.0", "3.32.0"], ["3.30.0", "3.31.0", "3.29.0"]);
const A = cache.roots["3.30.0"]!;
const B = cache.roots["3.31.0"]!;
const O = cache.roots["3.29.0"]!;
const U = cache.roots["3.32.0"]!;
useOldDoor(O);

const run = (runner: string, named?: string): Step => ({ kind: "run", runner, named });
const pass = (runner: string, named?: string): Step => ({ kind: "pass", runner, named });
const fail = (runner: string, named?: string): Step => ({ kind: "fail", runner, named });

/** Own-door sequence the refusal must print (AC-STE-971.11). */
function expectSequence(stderr: string, hook: Hook, tree: string, own = A): void {
  const word = SHORT_OF[hook];
  expect(
    {
      run: stderr.includes(`bun run "${door(own)}" ${word} "${tree}"`),
      outcome: stderr.includes(`bun run "${door(own)}" outcome ${word} "${tree}"`),
      work: GATE_WORK[hook].test(stderr),
      steps: hook === "gate" ? /--step/.test(stderr) : true,
    },
    stderr,
  ).toEqual({ run: true, outcome: true, work: true, steps: true });
}

describe("AC-STE-971.12 / .6 — a run and its pass through a sibling's door pass the hook", () => {
  for (const hook of HOOKS) {
    test(`[${hook}] run and pass through sibling B (hook A) pass; mixed versions pass`, async () => {
      const tree = checkoutFor(hook, "sib");
      const both = await hookOver(hook, A, tree, runSteps(hook, tree, [run(B), pass(B)]));
      const tree2 = checkoutFor(hook, "mix2");
      const mix = await hookOver(hook, A, tree2, runSteps(hook, tree2, [run(B), pass(A)]));
      expect({ both: permitted(both), mixed: permitted(mix) }, `${show(both)}\n${show(mix)}`).toEqual({ both: true, mixed: true });
    });
  }

  test("a `fail` through a sibling still refuses", async () => {
    const tree = checkoutFor("gate", "failsib");
    const r = await hookOver("gate", A, tree, runSteps("gate", tree, [run(B), fail(B)]));
    expect(refused(r), show(r)).toBe(true);
  });

  test("a `fail` recorded through a linked path still refuses after a pass", async () => {
    const tree = checkoutFor("gate", "faillink");
    const link = join(tempDir("971-failink"), "a-link");
    symlinkSync(A, link);
    const r = await hookOver("gate", A, tree, runSteps("gate", tree, [run(A), fail(A, door(link))]));
    expect(refused(r), show(r)).toBe(true);
  });
});

describe("AC-STE-971.9 / .8 — a stamp that disagrees drops the receipt", () => {
  test("[mutation: skipping the stamp check] a door edited between the gate and the commit is refused, the stamps named, the own door printed", async () => {
    const c = makeCache("edited", ["3.30.0", "3.31.0"], ["3.30.0", "3.31.0"]);
    const [own, sib] = [c.roots["3.30.0"]!, c.roots["3.31.0"]!];
    const tree = checkoutFor("gate", "edited");
    const calls = runSteps("gate", tree, [run(sib), pass(sib)]);
    const stamped = (readJson(/^dpt-receipt: (\S.*?) sha256:/m.exec(calls[0]!.stdout)![1]!).evidence as { door: { version: string; sha256: string } }).door;
    writeFileSync(door(sib), readFileSync(door(sib), "utf-8") + "\n// edited after the run\n");
    const r = await hookOver("gate", own, tree, calls);
    expect({ refused: refused(r), version: r.stderr.includes(stamped.version), stampedDigest: r.stderr.includes(stamped.sha256), installedDigest: r.stderr.includes(sha256Of(door(sib))) }, show(r)).toEqual({
      refused: true,
      version: true,
      stampedDigest: true,
      installedDigest: true,
    });
    expectSequence(r.stderr, "gate", tree, own);
  });

  test("[mutation: accepting an unstamped receipt through the hook's own door] a receipt with its stamp removed is refused with the own door's sequence", async () => {
    const tree = checkoutFor("gate", "unstamped");
    const calls = runSteps("gate", tree, [run(A), pass(A)], (path, stdout) => {
      const rec = readJson(path);
      delete (rec.evidence as Record<string, unknown>).door;
      writeFileSync(path, JSON.stringify(rec, null, 2) + "\n");
      return stdout.replace(/sha256:[0-9a-f]{64}/, `sha256:${createHash("sha256").update(readFileSync(path)).digest("hex")}`);
    });
    const r = await hookOver("gate", A, tree, calls);
    expect(refused(r), show(r)).toBe(true);
    expectSequence(r.stderr, "gate", tree);
  });
});

describe("AC-STE-971.13 — a receipt with no stamp never counts", () => {
  test("[mutation: accepting an unstamped sibling] through an older installed door: refused, versions and roots named, own door in full, never only 'run the gate again'", async () => {
    const tree = checkoutFor("gate", "older");
    const r = await hookOver("gate", A, tree, runSteps("gate", tree, [run(O), pass(O)]));
    expect({ refused: refused(r), ownVersion: r.stderr.includes("3.30.0"), oldVersion: r.stderr.includes("3.29.0"), oldRoot: r.stderr.includes(O), newSession: /new session/i.test(r.stderr) }, show(r)).toEqual({
      refused: true,
      ownVersion: true,
      oldVersion: true,
      oldRoot: true,
      newSession: true,
    });
    expectSequence(r.stderr, "gate", tree);
  });
});

describe("AC-STE-971.17 — an untrusted door is refused with a way forward", () => {
  test("an unlisted cache folder: hooks' and door's versions and roots, 'restart the session', the own sequence", async () => {
    const tree = checkoutFor("gate", "untrusted");
    const r = await hookOver("gate", A, tree, runSteps("gate", tree, [run(U), pass(U)]));
    expect({ refused: refused(r), a: r.stderr.includes(A) && r.stderr.includes("3.30.0"), u: r.stderr.includes(U) && r.stderr.includes("3.32.0"), restart: /restart the session/i.test(r.stderr) }, show(r)).toEqual({
      refused: true,
      a: true,
      u: true,
      restart: true,
    });
    expectSequence(r.stderr, "gate", tree);
  });

  test("a door whose manifest is gone prints its version as 'unknown'", async () => {
    const c = makeCache("nomanifest", ["3.30.0", "3.32.0"], ["3.30.0"]);
    const [own, gone] = [c.roots["3.30.0"]!, c.roots["3.32.0"]!];
    const tree = checkoutFor("gate", "unknown");
    const calls = runSteps("gate", tree, [run(gone), pass(gone)]);
    rmSync(join(gone, ".claude-plugin"), { recursive: true, force: true });
    const r = await hookOver("gate", own, tree, calls);
    expect({ refused: refused(r), unknown: /unknown/i.test(r.stderr), restart: /restart the session/i.test(r.stderr) }, show(r)).toEqual({ refused: true, unknown: true, restart: true });
    expectSequence(r.stderr, "gate", tree, own);
  });
});

describe("AC-STE-971.10 — the plugin-root variable form is compared with every trusted root", () => {
  const VAR = "${CLAUDE_PLUGIN_ROOT}/" + DOOR_REL;

  test("[mutation: comparing a plugin-root-variable call's stamp with the hook's root only] hook A, a receipt stamped by B through the variable form: counted", async () => {
    const tree = checkoutFor("gate", "var-b");
    const r = await hookOver("gate", A, tree, runSteps("gate", tree, [run(B, VAR), pass(B, VAR)]), { CLAUDE_PLUGIN_ROOT: A });
    expect(permitted(r), show(r)).toBe(true);
  });

  test("stamped by an unlisted copy: the untrusted-door text", async () => {
    const tree = checkoutFor("gate", "var-u");
    const r = await hookOver("gate", A, tree, runSteps("gate", tree, [run(U, VAR), pass(U, VAR)]), { CLAUDE_PLUGIN_ROOT: A });
    expect({ refused: refused(r), restart: /restart the session/i.test(r.stderr) }, show(r)).toEqual({ refused: true, restart: true });
    expectSequence(r.stderr, "gate", tree);
  });

  test("no stamp (the shell's value was an older version): the older-door text with its full-path remedy", async () => {
    const tree = checkoutFor("gate", "var-o");
    const r = await hookOver("gate", A, tree, runSteps("gate", tree, [run(O, VAR), pass(O, VAR)]), { CLAUDE_PLUGIN_ROOT: A });
    expect({ refused: refused(r), oldVersion: r.stderr.includes("3.29.0") }, show(r)).toEqual({ refused: true, oldVersion: true });
    expectSequence(r.stderr, "gate", tree);
  });
});

describe("AC-STE-971.15 — an outcome call through an older door is named, with the own outcome command", () => {
  test("run through A, pass through the older door O: refusal names O's version and root and prints the own outcome command", async () => {
    const tree = checkoutFor("gate", "oldoutcome");
    const r = await hookOver("gate", A, tree, runSteps("gate", tree, [run(A), pass(O)]));
    expect({ refused: refused(r), version: r.stderr.includes("3.29.0"), root: r.stderr.includes(O) }, show(r)).toEqual({ refused: true, version: true, root: true });
    expectSequence(r.stderr, "gate", tree);
  });
});

describe("AC-STE-971.16 — following the printed text ends in a commit", () => {
  const states: Record<string, (hook: Hook) => Step[]> = {
    "B run + B pass (older door)": () => [run(O), pass(O)],
    "A run + B pass (old skill text for the outcome call)": () => [run(A), pass(O)],
    "A run + A pass, then B run + B pass": () => [run(A), pass(A), run(O), pass(O)],
  };
  for (const hook of HOOKS) {
    for (const [name, steps] of Object.entries(states)) {
      test(`[${hook}] ${name}: refused, then the printed commands end in a pass`, async () => {
        const tree = checkoutFor(hook, "follow");
        const calls = runSteps(hook, tree, steps(hook));
        const first = await hookOver(hook, A, tree, calls);
        expect(refused(first), show(first)).toBe(true);
        const printed = printedCommands(first.stderr, A);
        expect(printed.length, `no printed commands in:\n${first.stderr}`).toBeGreaterThanOrEqual(2);
        const second = await hookOver(hook, A, tree, [...calls, ...followPrinted(printed, tree)]);
        expect(permitted(second), `${show(second)}\nprinted: ${printed.join(" | ")}`).toBe(true);
      });
    }

    test(`[${hook}] the variable form expanding to an older version: refused, then the printed commands end in a pass`, async () => {
      const tree = checkoutFor(hook, "followvar");
      const VAR = "${CLAUDE_PLUGIN_ROOT}/" + DOOR_REL;
      const calls = runSteps(hook, tree, [run(O, VAR), pass(O, VAR)]);
      const first = await hookOver(hook, A, tree, calls, { CLAUDE_PLUGIN_ROOT: A });
      expect(refused(first), show(first)).toBe(true);
      const printed = printedCommands(first.stderr, A);
      expect(printed.length, `no printed commands in:\n${first.stderr}`).toBeGreaterThanOrEqual(2);
      const second = await hookOver(hook, A, tree, [...calls, ...followPrinted(printed, tree)], { CLAUDE_PLUGIN_ROOT: A });
      expect(permitted(second), show(second)).toBe(true);
    });
  }
});

describe("AC-STE-971.3 — a door named through a link counts in a hook where CLAUDE_PLUGIN_ROOT carries that spelling", () => {
  test("the hook's root is spelled through a link: a door named through the same spelling counts; named through another link it does not", async () => {
    const base = tempDir("971-hooklink");
    const own = join(base, "own");
    const other = join(base, "other");
    symlinkSync(A, own);
    symlinkSync(A, other);
    const tree = checkoutFor("gate", "hooklink");
    const calls = runSteps("gate", tree, [run(A, door(own)), pass(A, door(own))]);
    const counted = await hookOver("gate", own, tree, calls);
    const tree2 = checkoutFor("gate", "hooklink2");
    const calls2: Ran[] = runSteps("gate", tree2, [run(A, door(other)), pass(A, door(other))]);
    const notCounted = await hookOver("gate", own, tree2, calls2);
    expect({ counted: permitted(counted), notCounted: refused(notCounted) }, `${show(counted)}\n${show(notCounted)}`).toEqual({ counted: true, notCounted: true });
  });
});

describe("AC-STE-971.5 — a linked door in a real session is refused, also once it points back at the real door", () => {
  test("a linked directory standing for the plugin root is not counted", async () => {
    const link = join(tempDir("971-sess-link"), "plugin-link");
    const tree = checkoutFor("gate", "sesslink");
    relink(link, A);
    const calls = runSteps("gate", tree, [run(A, door(link)), pass(A, door(link))]);
    const r = await hookOver("gate", A, tree, calls);
    expect(refused(r), show(r)).toBe(true);
  });
});

describe("AC-STE-971.11 — printed text never says only 'run the gate again'", () => {
  test("[mutation: printing 'run the gate again' without the own door's path] each refusal prints the own door in full", async () => {
    const tree = checkoutFor("gate", "again");
    const r = await hookOver("gate", A, tree, runSteps("gate", tree, [run(U), pass(U)]));
    expect({ own: r.stderr.includes(door(A)), noGateCheckSkillAlone: !/\/dev-process-toolkit:gate-check`?\s*\.?\s*$/m.test(r.stderr) }, show(r)).toEqual({ own: true, noGateCheckSkillAlone: true });
  });
});
