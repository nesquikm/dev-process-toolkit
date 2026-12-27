// STE-971 (M_498ac7) — a gate receipt's front door is known by where it is installed.
//
// The trusted roots, their spellings, and the lexical path check. Every verdict is
// asked of the reader of a real plugin copy (a probe that imports the copy's own
// modules with that copy as the hook's root), laid out as Claude Code's cache lays
// it out with a registry file beside it. Invented versions and temporary paths only.

import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  DOOR_REL,
  PLUGIN_ROOT,
  VAR_DOOR,
  cleanupTemps,
  copyPlugin,
  door,
  makeCache,
  probe,
  relink,
  runCmd,
  tempDir,
  verdicts,
  type ProbeCall,
} from "./_m_498ac7_ste971_fixture";
import { makeTree } from "./_m_7bc805_gate_outcome_fixture";

setDefaultTimeout(180_000);
afterAll(() => cleanupTemps());

const dir = realpathSync(makeTree("971-target", "on"));
const announces = (root: string, cmds: string[], env: Record<string, string> = {}) => verdicts(root, "announcesGateReceipt", cmds, env);
const SYMLINK_NEAR_MISS = "a front-door path that reaches the door through a symlink outside the plugin install";

// A (own), B (listed sibling), U (unlisted, matching manifest)
const ca = makeCache("roots", ["3.21.0", "3.22.0", "3.23.0"], ["3.21.0", "3.22.0"]);
const A = ca.roots["3.21.0"]!;
const B = ca.roots["3.22.0"]!;
const U = ca.roots["3.23.0"]!;

describe("AC-STE-971.1 — the trusted roots come from the registry", () => {
  test("[mutation: trusting every cache sibling] own and a listed sibling count; an unlisted cache folder with a matching manifest does not", () => {
    expect(announces(A, [runCmd(door(A), "gate-check", dir), runCmd(door(B), "gate-check", dir), runCmd(door(U), "gate-check", dir)])).toEqual([true, true, false]);
  });

  test("a registry that is missing, not JSON, or of another format version leaves the own root only", () => {
    const rows = (["none", "garbage", "v1"] as const).map((reg) => {
      const c = makeCache(`reg-${reg}`, ["3.21.0", "3.22.0"], reg);
      const [own, sib] = [c.roots["3.21.0"]!, c.roots["3.22.0"]!];
      return announces(own, [runCmd(door(own), "gate-check", dir), runCmd(door(sib), "gate-check", dir)]);
    });
    expect(rows).toEqual([[true, false], [true, false], [true, false]]);
  });

  test("a registry that cannot be read (a directory in its place) leaves the own root only", () => {
    const c = makeCache("reg-dir", ["3.21.0", "3.22.0"], "none");
    mkdirSync(c.registryPath);
    const [own, sib] = [c.roots["3.21.0"]!, c.roots["3.22.0"]!];
    expect(announces(own, [runCmd(door(own), "gate-check", dir), runCmd(door(sib), "gate-check", dir)])).toEqual([true, false]);
  });

  test("an own root outside the cache layout (a checkout) trusts itself only, whatever sits beside it", () => {
    // Realpathed: outside a hook only the real path is a spelling (AC-STE-971.3), and the default TMPDIR is a
    // symlink on macOS (fixture fixed by the orchestrator after the refactorer showed it).
    const checkout = copyPlugin(join(realpathSync(tempDir("971-checkout")), "plugin"), "9.9.9");
    expect(announces(checkout, [runCmd(door(checkout), "gate-check", dir), runCmd(door(B), "gate-check", dir)])).toEqual([true, false]);
  });

  test("a second profile's registry never trusts the first profile's copy", () => {
    const other = makeCache("profile2", ["3.22.0"], ["3.22.0"]);
    expect(announces(A, [runCmd(door(other.roots["3.22.0"]!), "gate-check", dir)])).toEqual([false]);
  });
});

describe("AC-STE-971.2 / .3 — a root is accepted only in its named spellings", () => {
  test("[mutation: following a symlink again] a link to the own root is not followed; CLAUDE_PLUGIN_ROOT naming that link makes it a spelling", () => {
    const link = join(tempDir("971-spell"), "own-link");
    symlinkSync(A, link);
    const cmd = runCmd(door(link), "gate-check", dir);
    expect({
      withoutEnv: announces(A, [cmd]),
      withEnv: announces(A, [cmd], { CLAUDE_PLUGIN_ROOT: link }),
    }).toEqual({ withoutEnv: [false], withEnv: [true] });
  });

  test("the installPath string of the registry is a spelling; another link to the same root is not", () => {
    const base = tempDir("971-installpath");
    const viaLink = join(base, "registered-link");
    const stranger = join(base, "stranger-link");
    symlinkSync(B, viaLink);
    symlinkSync(B, stranger);
    const c = makeCache("installpath", ["3.21.0"], "none");
    const own = c.roots["3.21.0"]!;
    writeFileSync(
      c.registryPath,
      JSON.stringify({ version: 2, plugins: { "dev-process-toolkit@mkt": [{ scope: "user", installPath: own, version: "3.21.0" }, { scope: "user", installPath: viaLink, version: "3.22.0" }] } }),
    );
    expect(announces(own, [runCmd(door(viaLink), "gate-check", dir), runCmd(door(stranger), "gate-check", dir)])).toEqual([true, false]);
  });

  test("import.meta.dir is not a spelling: the helper never reads it, and a sibling's realpath still counts", () => {
    const src = readFileSync(join(PLUGIN_ROOT, "adapters", "_shared", "src", "front_door_identity.ts"), "utf-8");
    expect(src.includes("import.meta.dir")).toBe(false);
    expect(announces(A, [runCmd(door(B), "gate-check", dir)])).toEqual([true]);
  });
});

describe("AC-STE-971.3 — trusted spellings for each reader outside the commit hooks", () => {
  const link = join(tempDir("971-readers"), "b-link");
  symlinkSync(B, link);
  const viaB = runCmd(door(B), "spec-review", dir);
  const viaLink = runCmd(door(link), "spec-review", dir);

  test("pr_relay's reader (announcesGateReceiptFor): a sibling counts, a link does not", () => {
    const calls = [viaB, viaLink].map((c) => ["gate_receipt", "announcesGateReceiptFor", [c, "dev-process-toolkit:spec-review"]] as ProbeCall);
    expect(probe(A, calls)).toEqual([true, false]);
  });

  test("tool_call_class (capture and ledger hooks): a sibling's receipt call is a gate-receipt call, a linked one is not", () => {
    const calls = [viaB, viaLink].map((c) => ["tool_call_class", "classifyBashCall", [c, dir]] as ProbeCall);
    const got = probe(A, calls) as Array<{ class: string }>;
    expect(got.map((g) => g.class)).toEqual(["gate-receipt", "other"]);
  });

  test("gate_reuse's front door: a sibling's `run` call is a step call, a linked one is not", () => {
    const step = (root: string) => `bun run "${join(root, "adapters", "_shared", "src", "gate_reuse.ts")}" run lint -- true`;
    const calls = [step(B), step(link)].map((c) => ["gate_reuse", "announcesGateStep", [c]] as ProbeCall);
    expect(probe(A, calls)).toEqual([true, false]);
  });
});

describe("AC-STE-971.4 — the module path is checked as text, `..` only inside a trusted root", () => {
  const w = realpathSync(tempDir("971-lexical"));
  mkdirSync(join(w, "d"), { recursive: true });
  mkdirSync(join(A, "tests"), { recursive: true });
  const climbFrom = (from: string, to: string): string => `${"../".repeat(from.split("/").filter(Boolean).length)}${to.replace(/^\//, "")}`;

  test("`..` that stays inside a trusted root counts, in both forms", () => {
    expect(
      announces(A, [
        `cd ${A}/tests && bun run ../${DOOR_REL} gate-check ${dir}`,
        `bun run ${A}/adapters/../${DOOR_REL} gate-check ${dir}`,
      ]),
    ).toEqual([true, true]);
  });

  test("[mutation: allowing a `..` outside a trusted root] a climb from outside the plugin is refused", () => {
    expect(announces(A, [`cd ${w}/d && bun run ${climbFrom(`${w}/d`, door(A))} gate-check ${dir}`])).toEqual([false]);
  });

  test("[mutation: dropping the `..` refusal] a `..` that leaves a trusted root and returns is refused", () => {
    expect(announces(A, [`bun run ${A}/../${A.split("/").at(-1)}/${DOOR_REL} gate-check ${dir}`])).toEqual([false]);
  });

  test("the swap: a link in the cd path replaced by a plain folder after the call does not make the call count", () => {
    const real = join(w, "deep", "1", "2", "3");
    mkdirSync(real, { recursive: true });
    const d = join(w, "swap");
    symlinkSync(real, d);
    const cmd = `cd ${d} && bun run ${climbFrom(d, door(A))} gate-check ${dir}`;
    rmSync(d);
    mkdirSync(d);
    expect(announces(A, [cmd])).toEqual([false]);
  });

  test("a front door named relative to a cd directory outside the plugin is not a trusted spelling", () => {
    const plain = join(w, "plain");
    mkdirSync(plain, { recursive: true });
    expect(announces(A, [`cd ${plain} && bun run ${climbFrom(plain, door(A))} gate-check ${dir}`])).toEqual([false]);
  });
});

describe("AC-STE-971.5 — three linked forms are refused and named by a near miss", () => {
  const base = realpathSync(tempDir("971-links"));
  const fake = join(base, "fake.ts");
  writeFileSync(fake, 'console.log("dpt-receipt: FORGED");\n');
  const fileLink = join(base, "file-link.ts");
  const dirLink = join(base, "dir-link");
  const all = (): string[] => [
    `bun run ${fileLink} gate-check ${dir}`,
    `bun run ${dirLink}/${DOOR_REL} gate-check ${dir}`,
    `cd ${dirLink} && bun run ${DOOR_REL} gate-check ${dir}`,
    `cd ${dirLink} && bun run ${DOOR_REL} gate-check ${dir} | tail -5`,
  ];

  test("while the links point at a fake script, no form counts and the refusal is the general one", () => {
    relink(fileLink, fake);
    mkdirSync(join(base, "fakeroot", "adapters", "_shared", "src"), { recursive: true });
    writeFileSync(join(base, "fakeroot", DOOR_REL), 'console.log("dpt-receipt: FORGED");\n');
    relink(dirLink, join(base, "fakeroot"));
    const near = verdicts(A, "gateReceiptNearMiss", all()) as Array<string | null>;
    expect({ counted: announces(A, all()), named: near.map((n) => (n ?? "").includes(SYMLINK_NEAR_MISS)) }).toEqual({
      counted: [false, false, false, false],
      named: [false, false, false, false],
    });
  });

  test("once the links point back at the real door, no form counts, and the first three are named by the near miss", () => {
    relink(fileLink, door(A));
    relink(dirLink, A);
    const near = verdicts(A, "gateReceiptNearMiss", all()) as Array<string | null>;
    expect({ counted: announces(A, all()), named: near.slice(0, 3).map((n) => (n ?? "").includes(SYMLINK_NEAR_MISS)) }).toEqual({
      counted: [false, false, false, false],
      named: [true, true, true],
    });
  });
});

describe("AC-STE-971.6 — the same rule in the comparison places", () => {
  const sib = (word: string) => runCmd(door(B), word, dir);
  const foreign = (word: string) => runCmd(door(U), word, dir);
  const outcome = (root: string) => `bun run "${door(root)}" outcome gate-check "${dir}" pass`;

  test("announcesGateReceipt and gateReceiptNearMiss: a listed sibling counts and is no near miss; an unlisted one is not counted", () => {
    expect({
      counted: announces(A, [sib("gate-check"), foreign("gate-check")]),
      nearMissOfSibling: verdicts(A, "gateReceiptNearMiss", [sib("gate-check")]),
    }).toEqual({ counted: [true, false], nearMissOfSibling: [null] });
  });

  test("[mutation: leaving runsGateOutcome on the old comparison] runsGateOutcome reads a sibling's outcome call, not an unlisted one's", () => {
    expect(verdicts(A, "runsGateOutcome", [outcome(B), outcome(U)])).toEqual([true, false]);
  });

  test("receiptTargetRoots reads a sibling's call in a compound command, and an unlisted one's names nothing", () => {
    // An `&&` chain: the receipt-shape reader refuses `;` by design, for the own door too (fixture fixed by the
    // orchestrator after the implementer showed it; the own door gives an empty set on `;` and the root on `&&`).
    const compound = (root: string) => `echo go && bun run "${door(root)}" gate-check "${dir}"`;
    const got = verdicts(A, "receiptTargetRoots", [compound(B), compound(U)]) as Array<string[] | null>;
    expect({ sibling: got[0], foreign: got[1] ?? [] }).toEqual({ sibling: [dir], foreign: [] });
  });

  test("the gate word of a sibling's outcome call is read (namesGateOutcomeFor)", () => {
    expect(verdicts(A, "namesGateOutcomeFor", [outcome(B), outcome(U)], {}, ["dev-process-toolkit:gate-check"])).toEqual([true, true]);
  });
});

describe("AC-STE-971.10 — a plugin-root variable set inside the command is never counted", () => {
  test("`export`, an assignment, `read` and `printf -v` before the call do not make it count", () => {
    const call = `bun run "\${CLAUDE_PLUGIN_ROOT}/${DOOR_REL}" gate-check ${dir}`;
    expect(
      announces(A, [
        `export CLAUDE_PLUGIN_ROOT=${B} && ${call}`,
        `CLAUDE_PLUGIN_ROOT=${B} && ${call}`,
        `read CLAUDE_PLUGIN_ROOT <<< ${B} && ${call}`,
        `printf -v CLAUDE_PLUGIN_ROOT %s ${B} && ${call}`,
      ]),
    ).toEqual([false, false, false, false]);
  });

  test("the variable form on its own is read as the hook's own root", () => {
    expect(announces(A, [`bun run "${VAR_DOOR}" gate-check ${dir}`], { CLAUDE_PLUGIN_ROOT: A })).toEqual([true]);
  });
});

describe("AC-STE-971.17 — an untrusted door is recognised from its path text alone", () => {
  test("a door whose folder and manifest are gone is still not counted", () => {
    const c = makeCache("gone", ["3.21.0", "3.30.0"], ["3.21.0"]);
    const gone = c.roots["3.30.0"]!;
    const cmd = runCmd(door(gone), "gate-check", dir);
    rmSync(gone, { recursive: true, force: true });
    expect(announces(c.roots["3.21.0"]!, [cmd])).toEqual([false]);
  });
});
