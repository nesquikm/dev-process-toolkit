// STE-971 (M_498ac7), fix round 2 — what the r1 review found.
//
//   A1  the stamp is checked for EVERY call form that counts (compound calls too);
//   A2  an outcome through an untrusted door is never skipped, `pass` or `fail`;
//   B   refusal texts: the untrusted-door text for compound calls, the door named for
//       an outcome through another door, "not a trusted spelling" for linked / `..` /
//       other-case spellings, own-door commands for every linked root;
//   D   pins whose mutants must turn red (version half of the stamp, CLAUDE_PLUGIN_ROOT
//       naming an untrusted root, the realpath spelling, the strict X.Y.Z of an unlisted door).
//
// Every hook row goes through a SHIPPED `.sh` wrapper of a plugin copy laid out as the cache lays
// it out, with gate outcomes on, over receipts written by SPAWNING a copy's front door. Every
// refused row then runs its own printed commands word for word and must end in a permitted action.
// Copies: A is the own (current) copy; B a listed sibling that stamps; O a listed sibling holding
// the v3.21.0 door (no stamp); U an unlisted cache folder. Invented versions, temporary paths only.

import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import {
  DOOR_REL,
  GATE_WORK,
  MARKET,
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
  probe,
  readJson,
  refused,
  runCli,
  runSteps,
  sha256Of,
  show,
  tempDir,
  useOldDoor,
  type Hook,
  type Ran,
  type Step,
} from "./_m_498ac7_ste971_fixture";
import { pluginManifest } from "./_span_fixture";

setDefaultTimeout(240_000);
afterAll(() => cleanupTemps());

const HOOKS = ["gate", "tdd", "pr"] as const;
const cache = makeCache("r2", ["3.30.0", "3.31.0", "3.29.0", "3.32.0"], ["3.30.0", "3.31.0", "3.29.0"]);
const A = cache.roots["3.30.0"]!;
const B = cache.roots["3.31.0"]!;
const O = cache.roots["3.29.0"]!;
const U = cache.roots["3.32.0"]!;
useOldDoor(O);

const run = (runner: string, named?: string): Step => ({ kind: "run", runner, named });
const pass = (runner: string, named?: string): Step => ({ kind: "pass", runner, named });
const fail = (runner: string, named?: string): Step => ({ kind: "fail", runner, named });

// ------------------------------------------------------------------ helpers

interface Form {
  name: string;
  wrap: (command: string) => string;
}
const FORMS: Form[] = [
  { name: "`true && …`", wrap: (c) => `true && ${c}` },
  { name: "`git fetch && …`", wrap: (c) => `git fetch && ${c}` },
  { name: "`… | tail -5`", wrap: (c) => `${c} | tail -5` },
  { name: "`… 2>&1`", wrap: (c) => `${c} 2>&1` },
];
const TRUE_AND = FORMS[0]!;
const TAIL = FORMS[2]!;

/** The calls with `wrap` applied to the command of call `i`. */
const wrapAt = (calls: Ran[], i: number, wrap: (c: string) => string): Ran[] => calls.map((r, k) => (k === i ? { ...r, command: wrap(r.command) } : r));

/**
 * Steps whose calls the transcript does not carry. An outcome call consumes the run receipt before it
 * (the door refuses with no-run otherwise), so a second outcome needs a run of its own: the run is
 * made but left out of the transcript, as the outcome is the call under test.
 */
const without = (calls: Ran[], ...idx: number[]): Ran[] => calls.filter((_, k) => !idx.includes(k));

/** Receipt edit for `runSteps`: change the evidence, rewrite the file, and announce its new digest. */
const editEvidence =
  (edit: (evidence: Record<string, unknown>) => void) =>
  (path: string, stdout: string): string => {
    const rec = readJson(path);
    edit(rec.evidence as Record<string, unknown>);
    writeFileSync(path, JSON.stringify(rec, null, 2) + "\n");
    return stdout.replace(/sha256:[0-9a-f]{64}/, `sha256:${sha256Of(path)}`);
  };
const removeStamp = editEvidence((ev) => {
  delete ev.door;
});

const ownSequence = (stderr: string, hook: Hook, tree: string, own = A) => {
  const word = SHORT_OF[hook];
  return {
    run: stderr.includes(`bun run "${door(own)}" ${word} "${tree}"`),
    outcome: stderr.includes(`bun run "${door(own)}" outcome ${word} "${tree}"`),
    work: GATE_WORK[hook].test(stderr),
    steps: hook === "gate" ? /--step/.test(stderr) : true,
  };
};
const SEQUENCE = { run: true, outcome: true, work: true, steps: true };

/** Run the hook, expect a refusal, run the printed commands word for word, and expect the action to pass. */
async function refusedThenFollow(hook: Hook, tree: string, calls: readonly Ran[], env: Record<string, string> = {}, own = A) {
  const first = await hookOver(hook, own, tree, calls, env);
  expect(refused(first), show(first)).toBe(true);
  const printed = printedCommands(first.stderr, own);
  expect(printed.length, `no printed commands in:\n${first.stderr}`).toBeGreaterThanOrEqual(2);
  const second = await hookOver(hook, own, tree, [...calls, ...followPrinted(printed, tree)], env);
  expect(permitted(second), `${show(second)}\nprinted: ${printed.join(" | ")}`).toBe(true);
  return first;
}

// ------------------------------------------------- A1 — the stamp of every call form

describe("AC-STE-971.8 / .13 — an unstamped receipt through a compound call never counts", () => {
  for (const form of FORMS) {
    test(`[mutation: null for a compound call] [gate] Old door, ${form.name}: refused with the older-door text, then the printed commands commit`, async () => {
      const tree = checkoutFor("gate", "r2-old");
      const calls = wrapAt(runSteps("gate", tree, [run(O), pass(A)]), 0, form.wrap);
      const first = await refusedThenFollow("gate", tree, calls);
      expect({ oldRoot: first.stderr.includes(O), sequence: ownSequence(first.stderr, "gate", tree) }, first.stderr).toEqual({ oldRoot: true, sequence: SEQUENCE });
    });

    test(`[mutation: null for a compound call] [gate] Own door with its stamp removed, ${form.name}: refused, then the printed commands commit`, async () => {
      const tree = checkoutFor("gate", "r2-own-unstamped");
      const calls = wrapAt(runSteps("gate", tree, [run(A), pass(A)], removeStamp), 0, form.wrap);
      const first = await refusedThenFollow("gate", tree, calls);
      expect(ownSequence(first.stderr, "gate", tree), first.stderr).toEqual(SEQUENCE);
    });
  }

  for (const hook of ["tdd", "pr"] as const) {
    test(`[mutation: null for a compound call] [${hook}] Old door, \`true && …\`: refused, then the printed commands pass`, async () => {
      const tree = checkoutFor(hook, "r2-old-hook");
      const calls = wrapAt(runSteps(hook, tree, [run(O), pass(A)]), 0, TRUE_AND.wrap);
      const first = await refusedThenFollow(hook, tree, calls);
      expect(ownSequence(first.stderr, hook, tree), first.stderr).toEqual(SEQUENCE);
    });

    test(`[mutation: null for a compound call] [${hook}] Own door with its stamp removed, \`… | tail -5\`: refused, then the printed commands pass`, async () => {
      const tree = checkoutFor(hook, "r2-own-unstamped-hook");
      const calls = wrapAt(runSteps(hook, tree, [run(A), pass(A)], removeStamp), 0, TAIL.wrap);
      const first = await refusedThenFollow(hook, tree, calls);
      expect(ownSequence(first.stderr, hook, tree), first.stderr).toEqual(SEQUENCE);
    });
  }

  test("[mutation: null for a compound call] the variable form with `| tail -5`, run through Old: refused with the older-door text, then the printed commands commit", async () => {
    const tree = checkoutFor("gate", "r2-var-old");
    const calls = wrapAt(runSteps("gate", tree, [run(O, VAR_DOOR), pass(A)]), 0, TAIL.wrap);
    const first = await refusedThenFollow("gate", tree, calls, { CLAUDE_PLUGIN_ROOT: A });
    expect({ oldVersion: first.stderr.includes("3.29.0"), sequence: ownSequence(first.stderr, "gate", tree) }, first.stderr).toEqual({ oldVersion: true, sequence: SEQUENCE });
  });

  test("[mutation: null for a compound call] the variable form with `| tail -5`, run through an unlisted copy: refused with the untrusted-door text, then the printed commands commit", async () => {
    const tree = checkoutFor("gate", "r2-var-unlisted");
    const calls = wrapAt(runSteps("gate", tree, [run(U, VAR_DOOR), pass(A)]), 0, TAIL.wrap);
    const first = await refusedThenFollow("gate", tree, calls, { CLAUDE_PLUGIN_ROOT: A });
    expect({ restart: /restart the session/i.test(first.stderr), sequence: ownSequence(first.stderr, "gate", tree) }, first.stderr).toEqual({ restart: true, sequence: SEQUENCE });
  });
});

describe("AC-STE-971.8 / .10 — permit twins: the same compound forms with a good stamp commit", () => {
  for (const form of FORMS) {
    test(`[gate] through the own door, stamped, ${form.name}: commits`, async () => {
      const tree = checkoutFor("gate", "r2-twin-own");
      const r = await hookOver("gate", A, tree, wrapAt(runSteps("gate", tree, [run(A), pass(A)]), 0, form.wrap));
      expect(permitted(r), show(r)).toBe(true);
    });
  }

  test("[gate] the variable form with `| tail -5` through the own door, stamped: commits", async () => {
    const tree = checkoutFor("gate", "r2-twin-own-var");
    const r = await hookOver("gate", A, tree, wrapAt(runSteps("gate", tree, [run(A, VAR_DOOR), pass(A)]), 0, TAIL.wrap), { CLAUDE_PLUGIN_ROOT: A });
    expect(permitted(r), show(r)).toBe(true);
  });

  for (const hook of HOOKS) {
    test(`[mutation: comparing a compound call's stamp with Own only] [${hook}] listed, stamped sibling B's literal path behind \`true && …\`: commits`, async () => {
      const tree = checkoutFor(hook, "r2-twin-b-and");
      const r = await hookOver(hook, A, tree, wrapAt(runSteps(hook, tree, [run(B), pass(B)]), 0, TRUE_AND.wrap));
      expect(permitted(r), show(r)).toBe(true);
    });
  }

  test("[mutation: comparing a compound call's stamp with Own only] [gate] listed, stamped sibling B's literal path with `| tail -5`: commits", async () => {
    const tree = checkoutFor("gate", "r2-twin-b-tail");
    const r = await hookOver("gate", A, tree, wrapAt(runSteps("gate", tree, [run(B), pass(B)]), 0, TAIL.wrap));
    expect(permitted(r), show(r)).toBe(true);
  });

  test("[mutation: comparing a compound call's stamp with Own only] [gate] the variable form with `| tail -5`, stamped by sibling B (shell value B, hook A): commits", async () => {
    const tree = checkoutFor("gate", "r2-twin-b-var");
    const r = await hookOver("gate", A, tree, wrapAt(runSteps("gate", tree, [run(B, VAR_DOOR), pass(B)]), 0, TAIL.wrap), { CLAUDE_PLUGIN_ROOT: A });
    expect(permitted(r), show(r)).toBe(true);
  });
});

// ----------------------------------------- A2 — an outcome through an untrusted door

function untrustedCause(stderr: string) {
  return {
    untrusted: stderr.includes("which no trusted install matches"),
    restart: /restart the session/i.test(stderr),
    noStamp: stderr.includes("writes no stamp"),
  };
}

describe("AC-STE-971.15 — an outcome through an untrusted door is never skipped", () => {
  interface Row {
    name: string;
    hooks: readonly Hook[];
    build: (hook: Hook, tree: string) => Ran[];
  }
  const rows: Row[] = [
    { name: "Own run + Unlisted pass", hooks: ["gate"], build: (h, t) => runSteps(h, t, [run(A), pass(U)]) },
    { name: "Own run + Own pass + Unlisted pass (plain)", hooks: HOOKS, build: (h, t) => without(runSteps(h, t, [run(A), pass(A), run(U), pass(U)]), 2) },
    { name: "Own run + Own pass + Unlisted pass `| tail -5`", hooks: ["gate", "pr"], build: (h, t) => wrapAt(without(runSteps(h, t, [run(A), pass(A), run(U), pass(U)]), 2), 2, TAIL.wrap) },
    { name: "Own run + Own pass + Unlisted pass behind `true && …`", hooks: ["tdd"], build: (h, t) => wrapAt(without(runSteps(h, t, [run(A), pass(A), run(U), pass(U)]), 2), 2, TRUE_AND.wrap) },
    {
      name: "Own run + Own pass + Unlisted `pass --step lint=fail`",
      hooks: ["gate"],
      build: (h, t) => wrapAt(without(runSteps(h, t, [run(A), pass(A), run(U), pass(U)]), 2), 2, (c) => `${c} --step lint=fail`),
    },
    { name: "Own run + Own pass + Unlisted run + Unlisted pass", hooks: ["gate", "pr"], build: (h, t) => runSteps(h, t, [run(A), pass(A), run(U), pass(U)]) },
  ];
  for (const row of rows) {
    for (const hook of row.hooks) {
      test(`[${hook}] ${row.name}: refused naming the door and the own outcome command, then the printed commands pass`, async () => {
        const tree = checkoutFor(hook, "r2-a2");
        const first = await refusedThenFollow(hook, tree, row.build(hook, tree));
        const seq = ownSequence(first.stderr, hook, tree);
        expect({ door: first.stderr.includes(U), outcome: seq.outcome }, first.stderr).toEqual({ door: true, outcome: true });
        expect(untrustedCause(first.stderr), first.stderr).toEqual({ untrusted: true, restart: true, noStamp: false });
      });
    }
  }
});

// -------------------------------------------------------------------- B — texts

describe("AC-STE-971.17 — an unlisted run through a compound call gets the untrusted-door text", () => {
  const cases: Array<[Form, readonly Hook[]]> = [
    [TRUE_AND, ["gate", "tdd"]],
    [TAIL, ["gate", "pr"]],
  ];
  for (const [form, hooks] of cases) {
    for (const hook of hooks) {
      test(`[${hook}] Unlisted run, ${form.name}: hooks' and door's versions and roots, "restart the session", the own sequence; the printed commands pass`, async () => {
        const tree = checkoutFor(hook, "r2-b1");
        const calls = wrapAt(runSteps(hook, tree, [run(U), pass(A)]), 0, form.wrap);
        const first = await refusedThenFollow(hook, tree, calls);
        expect(
          {
            hooks: first.stderr.includes(A) && first.stderr.includes("3.30.0"),
            door: first.stderr.includes(U) && first.stderr.includes("3.32.0"),
            restart: /restart the session/i.test(first.stderr),
            sequence: ownSequence(first.stderr, hook, tree),
          },
          first.stderr,
        ).toEqual({ hooks: true, door: true, restart: true, sequence: SEQUENCE });
      });
    }
  }
});

describe("AC-STE-971.15 — an outcome through another door names that door", () => {
  test("Own run, Own pass, Unlisted `fail`: names the door and prints the own outcome command; the printed commands commit", async () => {
    const tree = checkoutFor("gate", "r2-b2-fail");
    const first = await refusedThenFollow("gate", tree, without(runSteps("gate", tree, [run(A), pass(A), run(U), fail(U)]), 2));
    expect({ door: first.stderr.includes(U), outcome: ownSequence(first.stderr, "gate", tree).outcome }, first.stderr).toEqual({ door: true, outcome: true });
    expect(untrustedCause(first.stderr), first.stderr).toEqual({ untrusted: true, restart: true, noStamp: false });
  });

  test("Own run, Own pass, Old `pass | tail -5`: names the old door and its version, prints the own outcome command; the printed commands commit", async () => {
    const tree = checkoutFor("gate", "r2-b2-old");
    const first = await refusedThenFollow("gate", tree, wrapAt(without(runSteps("gate", tree, [run(A), pass(A), run(O), pass(O)]), 2), 2, TAIL.wrap));
    expect({ door: first.stderr.includes(O), version: first.stderr.includes("3.29.0"), outcome: ownSequence(first.stderr, "gate", tree).outcome }, first.stderr).toEqual({
      door: true,
      version: true,
      outcome: true,
    });
    expect({ untrusted: untrustedCause(first.stderr).untrusted, noStamp: untrustedCause(first.stderr).noStamp }, first.stderr).toEqual({ untrusted: false, noStamp: true });
  });
});

describe("a door named in a spelling that is not trusted, though its version and digest are the installed ones", () => {
  const SYMLINK = "a front-door path that reaches the door through a symlink outside the plugin install";
  const base = realpathSync(tempDir("971-r2-spellings"));
  const linkedNamed = join(base, "dev-process-toolkit"); // a path segment of the plugin's name
  const linkedPlain = join(base, "plugin-link"); // no such segment
  symlinkSync(A, linkedNamed);
  symlinkSync(A, linkedPlain);
  const cased = door(A).replace(`/${MARKET}/`, `/${MARKET.toUpperCase()}/`);
  const caseWorks = cased !== door(A) && existsSync(cased);
  const variants: Record<string, string> = {
    "a linked root named dev-process-toolkit": door(linkedNamed),
    "a `..` climb out of the root and back": `${A}/../${basename(A)}/${DOOR_REL}`,
    "another letter case": cased,
    "a linked root without dev-process-toolkit in its path": door(linkedPlain),
  };

  interface Seen {
    tree: string;
    calls: Ran[];
    first: Awaited<ReturnType<typeof hookOver>>;
  }
  const memo = new Map<string, Promise<Seen>>();
  const seen = (key: string): Promise<Seen> => {
    let p = memo.get(key);
    if (p === undefined) {
      p = (async () => {
        const tree = checkoutFor("gate", "r2-spelling");
        const calls = runSteps("gate", tree, [run(A, variants[key]), pass(A)]);
        return { tree, calls, first: await hookOver("gate", A, tree, calls) };
      })();
      memo.set(key, p);
    }
    return p;
  };

  const notTrustedKeys = ["a linked root named dev-process-toolkit", "a `..` climb out of the root and back", "another letter case"];
  for (const key of notTrustedKeys) {
    const t = key === "another letter case" && !caseWorks ? test.skip : test;
    t(`${key}: refused, and the text says the path is not a trusted spelling, not that no trusted install matches a version${key === "another letter case" && !caseWorks ? " (skipped: this filesystem tells letter cases apart)" : ""}`, async () => {
      const { first } = await seen(key);
      expect(refused(first), show(first)).toBe(true);
      expect(
        { staleText: first.stderr.includes("which no trusted install matches"), spelling: /(isn't|is not|not) a trusted spelling/i.test(first.stderr) },
        first.stderr,
      ).toEqual({ staleText: false, spelling: true });
    });
  }

  const climbOrCase: Array<[string, RegExp]> = [
    ["a `..` climb out of the root and back", /`\.\.`|\bclimb/i],
    ["another letter case", /letter case|other case|another case|different case/i],
  ];
  for (const [key, names] of climbOrCase) {
    const t = key === "another letter case" && !caseWorks ? test.skip : test;
    t(`near miss: ${key} is named for what it is, not as a symlink outside the plugin install`, async () => {
      const { first } = await seen(key);
      expect(refused(first), show(first)).toBe(true);
      expect({ calledSymlink: first.stderr.includes(SYMLINK), named: names.test(first.stderr) }, first.stderr).toEqual({ calledSymlink: false, named: true });
    });
  }

  for (const key of Object.keys(variants)) {
    const t = key === "another letter case" && !caseWorks ? test.skip : test;
    t(`${key}: prints the own door's commands, and following them commits`, async () => {
      const { tree, calls, first } = await seen(key);
      expect(refused(first), show(first)).toBe(true);
      const printed = printedCommands(first.stderr, A);
      expect(printed.length, `no printed commands in:\n${first.stderr}`).toBeGreaterThanOrEqual(2);
      const second = await hookOver("gate", A, tree, [...calls, ...followPrinted(printed, tree)]);
      expect(permitted(second), `${show(second)}\nprinted: ${printed.join(" | ")}`).toBe(true);
    });
  }
});

// ------------------------------------------------------------------ D — pins

describe("AC-STE-971.8 — the version half of the stamp, for run receipts", () => {
  test("[mutation: D1 version half of the stamp for run receipts] a receipt stamped with another version and the installed digest is refused, naming both versions; the printed commands commit", async () => {
    const tree = checkoutFor("gate", "r2-d1");
    const calls = runSteps(
      "gate",
      tree,
      [run(A), pass(A)],
      editEvidence((ev) => {
        ev.door = { ...(ev.door as Record<string, unknown>), version: "0.0.1" };
      }),
    );
    const first = await refusedThenFollow("gate", tree, calls);
    expect({ stamped: first.stderr.includes("0.0.1"), installed: first.stderr.includes("3.30.0") }, first.stderr).toEqual({ stamped: true, installed: true });
  });
});

describe("AC-STE-971.2 — CLAUDE_PLUGIN_ROOT naming a root that is not trusted is not a spelling", () => {
  const announces = (cmds: string[], env: Record<string, string>) => probe(A, cmds.map((c) => ["gate_receipt", "announcesGateReceipt", [c]]), env);
  const call = (path: string) => `bun run "${path}" gate-check "${A}"`;

  test("[mutation: D2 CLAUDE_PLUGIN_ROOT naming an untrusted root accepted] an unlisted copy named by the variable's value is not counted", () => {
    expect(announces([call(door(U))], { CLAUDE_PLUGIN_ROOT: U })).toEqual([false]);
  });

  test("[mutation: D2 CLAUDE_PLUGIN_ROOT naming an untrusted root accepted] a link to an unlisted copy, named by the variable's value, is not counted", () => {
    const link = join(realpathSync(tempDir("971-r2-d2")), "u-link");
    symlinkSync(U, link);
    expect(announces([call(door(link))], { CLAUDE_PLUGIN_ROOT: link })).toEqual([false]);
  });
});

describe("AC-STE-971.2 — the realpath of a trusted root is a spelling", () => {
  test("[mutation: D3 realpath spelling not trusted] a root the registry lists through a link counts when the door is named by its real path", async () => {
    const c = makeCache("r2-d3", ["3.30.0", "3.31.0"], "none");
    const [own, sib] = [c.roots["3.30.0"]!, c.roots["3.31.0"]!];
    const link = join(realpathSync(tempDir("971-r2-d3-link")), "b-link");
    symlinkSync(sib, link);
    writeFileSync(
      c.registryPath,
      JSON.stringify({ version: 2, plugins: { [`dev-process-toolkit@${MARKET}`]: [{ scope: "user", installPath: own, version: "3.30.0" }, { scope: "user", installPath: link, version: "3.31.0" }] } }),
    );
    const tree = checkoutFor("gate", "r2-d3");
    const r = await hookOver("gate", own, tree, runSteps("gate", tree, [run(sib), pass(sib)]));
    expect(permitted(r), show(r)).toBe(true);
  });
});

describe("AC-STE-971.17 — an unlisted copy's version is printed only when it is a strict X.Y.Z", () => {
  test("[mutation: D4 the strict X.Y.Z check on the unlisted copy's version dropped] a manifest version that is not X.Y.Z prints as unknown, never as written", async () => {
    const c = makeCache("r2-d4", ["3.30.0", "3.32.0"], ["3.30.0"]);
    const [own, unlisted] = [c.roots["3.30.0"]!, c.roots["3.32.0"]!];
    const tree = checkoutFor("gate", "r2-d4");
    const calls = runSteps("gate", tree, [run(unlisted), pass(unlisted)]);
    pluginManifest(unlisted, "9.9.9-evil"); // after the run, so the receipt's own stamp holds a clean version
    const r = await hookOver("gate", own, tree, calls);
    expect(refused(r), show(r)).toBe(true);
    expect({ printedAsWritten: r.stderr.includes("9.9.9-evil"), unknown: /door's version unknown/.test(r.stderr) }, r.stderr).toEqual({ printedAsWritten: false, unknown: true });
  });
});

// ------------------------------------------------------------ r3 — two mutants of the cause logic

describe("AC-STE-971.10 / .13 / .15 / .17 — r3 causes", () => {
  test("[mutation: older-door cause without the stamp check] a listed, stamped sibling B's outcome behind `| tail -5`: never called an older door", async () => {
    const tree = checkoutFor("gate", "r3-b-tail");
    const calls = wrapAt(runSteps("gate", tree, [run(A), pass(B)]), 1, TAIL.wrap);
    const first = await hookOver("gate", A, tree, calls);
    expect({ noStamp: first.stderr.includes("writes no stamp"), newSession: /new session|start a new|restart the session/i.test(first.stderr) }, show(first)).toEqual({ noStamp: false, newSession: false });
    let last = first;
    if (refused(first)) {
      const printed = printedCommands(first.stderr, A);
      expect(printed.length, `no printed commands in:\n${first.stderr}`).toBeGreaterThanOrEqual(2);
      last = await hookOver("gate", A, tree, [...calls, ...followPrinted(printed, tree)]);
    }
    expect(permitted(last), show(last)).toBe(true);
  });

  test("[mutation: null for a call no door can be named in] a compound with an unlisted run and an own run is refused and its remedy commits", async () => {
    const tree = checkoutFor("gate", "r3-two-doors");
    const ran = runSteps("gate", tree, [run(U), run(A), pass(A)]);
    const compound: Ran = {
      command: `bun run "${door(U)}" gate-check "${tree}" >/dev/null && bun run "${door(A)}" gate-check "${tree}"`,
      stdout: ran[1]!.stdout,
    };
    const calls = [compound, ran[2]!];
    const first = await hookOver("gate", A, tree, calls);
    expect(refused(first), show(first)).toBe(true);
    const printed = printedCommands(first.stderr, A);
    expect(printed.length, `no printed commands in:\n${first.stderr}`).toBeGreaterThanOrEqual(2);
    const second = await hookOver("gate", A, tree, [...calls, ...followPrinted(printed, tree)]);
    expect(permitted(second), `${show(second)}\nprinted: ${printed.join(" | ")}`).toBe(true);
  });
});

// ------------------------------- r4 — a backslash-newline continuation is joined only for an outcome call
//
// AC-STE-825.4 RE3: an honest `pass` written over a backslash-newline continuation is admitted.
// bash joins a continuation outside single quotes, and inside double quotes too (checked with
// `bash -c 'echo "ab\<newline>cd"'`, which prints `abcd`). Decided rule: the hook joins
// continuations only where a command is read as an OUTCOME call. A gate RUN call written with a
// continuation is not counted: it is refused, the refusal names the near miss "backslash", and
// the commands it prints end in a permitted commit.

describe("AC-STE-971.8 / .10 / .13 — continuations are joined only for outcome calls; a continued run call is refused with the backslash cause", () => {
  const CONT = " \\\n  ";
  /** Break the run call after the hook word. */
  const contRun = (word: string, tree: string) => (c: string) => c.replace(` ${word} "${tree}"`, ` ${word}${CONT}"${tree}"`);
  /** Break the outcome call before its verdict. */
  const contOutcome = (c: string) => c.replace(/ (pass|fail)$/, `${CONT}$1`);

  /**
   * Main's own refusal (AC-STE-893.5, AC-STE-902.6), pinned. Only the temp paths are normalised: the
   * checkout root becomes <CHECKOUT>, the receipts dir <RECEIPTS>. The remedy names the plain form.
   */
  const SKILL = { gate: "dev-process-toolkit:gate-check", tdd: "dev-process-toolkit:tdd", pr: "dev-process-toolkit:spec-review" } as const;
  const REMEDY = {
    gate: "run /dev-process-toolkit:gate-check <CHECKOUT>, then retry this action.",
    tdd: "run /dev-process-toolkit:tdd on the FR in <CHECKOUT>, then retry this action.",
    pr: "run /dev-process-toolkit:spec-review in <CHECKOUT>, then retry this action.",
  } as const;
  const CONTEXT = {
    gate: "Context: mode=hook, ticket=unbound, skill=dev-process-toolkit:gate-check, hook=pre-commit-gate-check",
    tdd: "Context: mode=hook, ticket=unbound, skill=dev-process-toolkit:tdd, hook=pre-commit-tdd-orchestrator",
    pr: "Context: mode=hook, ticket=unbound, skill=dev-process-toolkit:spec-review, hook=pre-pr-spec-review",
  } as const;
  const pinned = (hook: Hook, nonPlain: string): string =>
    `Refusing: this action writes to <CHECKOUT>, a toolkit-managed checkout, and the ${SKILL[hook]} gate receipt under <RECEIPTS> is vouched for by nothing: ` +
    `no command in this session was read as a run of the ${SKILL[hook]} receipt front door, so no run of this gate announced a receipt for any checkout, so nothing shows the gate ran against that checkout. ` +
    `A Bash call in this session ran the ${SKILL[hook]} front door in a non-plain form, so its output was not read. What made it non-plain: ${nonPlain}. ` +
    `Only a plain call is counted: the front door in a Bash call of its own, with a literal checkout path.${hook === "tdd" ? TDD_WHY : ""}\n` +
    `Remedy: ${REMEDY[hook]}${hook === "tdd" ? TDD_WAYS_ON : ""}\n${CONTEXT[hook]}\n`;
  /** What STE-981 adds to the /tdd refusal after a run that did not count: why, and both ways on. */
  const TDD_WHY = " A /tdd run may have been for this checkout: its receipt does not vouch for this commit.";
  const TDD_WAYS_ON =
    " In its receipt call, write the checkout root out: <CHECKOUT>. Or, for an audit-driven fix with no FR, run the staged tests against the pre-change bytes " +
    "and record the red result in this session as a line reading `dpt-red-before-proof: repo=<CHECKOUT> <paths>` naming every staged test path it covers.";
  const BACKSLASH = "a backslash";
  const AMPS = "`&&`";
  const normalise = (stderr: string, tree: string): string =>
    stderr.split(tree).join("<CHECKOUT>").replace(/<CHECKOUT>\/\.dpt\/ledger\/receipts\/\S+/g, "<RECEIPTS>");

  /** The run call is refused with main's own text, plus STE-981's two additions for /tdd; doing what the remedy names commits. */
  async function refusedThenCommits(hook: Hook, root: string, tree: string, calls: Ran[], nonPlain = BACKSLASH): Promise<void> {
    const first = await hookOver(hook, root, tree, calls);
    expect(refused(first), show(first)).toBe(true);
    expect(normalise(first.stderr, tree)).toBe(pinned(hook, nonPlain));
    expect(first.stderr.includes("gate_receipt.ts"), `names the front door file:\n${first.stderr}`).toBe(false);
    expect(first.stderr.includes(DOOR_REL), `names a front-door path:\n${first.stderr}`).toBe(false);
    expect(first.stderr.includes(door(root)), `names the own front door:\n${first.stderr}`).toBe(false);
    // The remedy: a plain run and a plain outcome `pass` through the own door, each as its own call.
    const last = await hookOver(hook, root, tree, [...calls, ...runSteps(hook, tree, [run(A), pass(A)])]);
    expect(permitted(last), show(last)).toBe(true);
  }

  for (const hook of HOOKS) {
    test(`[mutation: reading a run call by joining continuations] [${hook}] a continuation in the run call, through the own door: refused as backslash, remedy commits`, async () => {
      const tree = checkoutFor(hook, "r4-cont-run");
      const calls = wrapAt(runSteps(hook, tree, [run(A), pass(A)]), 0, contRun(SHORT_OF[hook], tree));
      expect(calls[0]!.command.includes("\\\n"), calls[0]!.command).toBe(true);
      await refusedThenCommits(hook, A, tree, calls);
    });
  }

  test("[gate] [mutation: counting a continued run call] a continued RUN plus a plain outcome: refused with the backslash cause, remedy commits", async () => {
    const tree = checkoutFor("gate", "r4-cont-run-plain-outcome");
    const calls = wrapAt(runSteps("gate", tree, [run(A), pass(A)]), 0, contRun(SHORT_OF.gate, tree));
    expect(calls[0]!.command.includes("\\\n"), calls[0]!.command).toBe(true);
    expect(calls[1]!.command.includes("\\\n"), calls[1]!.command).toBe(false);
    await refusedThenCommits("gate", A, tree, calls);
  });

  test("[gate] [mutation: reading an outcome call without joining continuations] a plain run plus a continued OUTCOME: commits", async () => {
    const tree = checkoutFor("gate", "r4-cont-plain-run-outcome");
    const calls = wrapAt(runSteps("gate", tree, [run(A), pass(A)]), 1, contOutcome);
    expect(calls[0]!.command.includes("\\\n"), calls[0]!.command).toBe(false);
    expect(calls[1]!.command.includes("\\\n"), calls[1]!.command).toBe(true);
    const r = await hookOver("gate", A, tree, calls);
    expect(permitted(r), show(r)).toBe(true);
  });

  test("[gate] a continuation in the outcome call, before its verdict, through the own door: commits", async () => {
    const tree = checkoutFor("gate", "r4-cont-outcome");
    const calls = wrapAt(runSteps("gate", tree, [run(A), pass(A)]), 1, contOutcome);
    expect(calls[1]!.command.includes("\\\n"), calls[1]!.command).toBe(true);
    const r = await hookOver("gate", A, tree, calls);
    expect(permitted(r), show(r)).toBe(true);
  });

  test("[gate] the RE3 shape: a continuation before --step flags on the outcome call, through the own door: commits", async () => {
    const tree = checkoutFor("gate", "r4-cont-steps");
    const [ran] = runSteps("gate", tree, [run(A)]);
    const o = runCli(["outcome", SHORT_OF.gate, tree, "pass", "--step", "lint=pass", "--step", "test=pass"], { frontDoor: door(A) });
    expect(o.exitCode, o.stderr).toBe(0);
    const command = `bun run "${door(A)}" outcome ${SHORT_OF.gate} "${tree}" pass \\\n  --step lint=pass --step test=pass`;
    const r = await hookOver("gate", A, tree, [ran!, { command, stdout: o.stdout }]);
    expect(permitted(r), show(r)).toBe(true);
  });

  test("[gate] a continuation inside the door path's double quotes, in the outcome call (bash joins it there): commits as the joined path", async () => {
    const tree = checkoutFor("gate", "r4-cont-in-quotes");
    const calls = wrapAt(runSteps("gate", tree, [run(A), pass(A)]), 1, (c) => c.replace("/src/gate_receipt.ts", "/src/gate_\\\nreceipt.ts"));
    expect(calls[1]!.command.includes("gate_\\\nreceipt.ts"), calls[1]!.command).toBe(true);
    const quoted = calls[1]!.command.slice("bun run ".length).split(` outcome `)[0]!;
    const joined = Bun.spawnSync(["bash", "-c", `printf '%s' ${quoted}`], { stdout: "pipe" }).stdout.toString();
    expect(joined, "bash joins the continuation inside double quotes").toBe(door(A));
    const r = await hookOver("gate", A, tree, calls);
    expect(permitted(r), show(r)).toBe(true);
  });

  for (const hook of HOOKS) {
    test(`[${hook}] a continued run call through listed, stamped sibling B: refused as backslash, remedy commits (the outcome call is continued too)`, async () => {
      const tree = checkoutFor(hook, "r4-cont-b");
      const calls = wrapAt(wrapAt(runSteps(hook, tree, [run(B), pass(B)]), 0, contRun(SHORT_OF[hook], tree)), 1, contOutcome);
      await refusedThenCommits(hook, A, tree, calls);
    });
  }

  test("[gate] a compound `true && …` with a continuation after the `&&` and one in the run call: refused as backslash, remedy commits", async () => {
    const tree = checkoutFor("gate", "r4-cont-compound");
    const calls = wrapAt(runSteps("gate", tree, [run(A), pass(A)]), 0, (c) => `true &&${CONT}${contRun(SHORT_OF.gate, tree)(c)}`);
    expect(calls[0]!.command.split("\\\n").length, calls[0]!.command).toBe(3);
    await refusedThenCommits("gate", A, tree, calls, AMPS);
  });
});
