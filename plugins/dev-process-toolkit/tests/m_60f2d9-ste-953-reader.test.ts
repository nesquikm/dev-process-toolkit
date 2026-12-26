// STE-953 (M_60f2d9, dpt#208) — reader rows: each wrapper's own words, and the
// asynchronous-list mark.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";

const READER = join(import.meta.dir, "..", "adapters", "_shared", "src", "shell_invocations.ts");
const { shellInvocations } = (await import(READER)) as {
  shellInvocations: (command: string, cwd: string) => Array<Record<string, any>>;
};

const CWD = "/w";

/** The fields that existed before STE-953. */
function old(inv: Record<string, any>): Record<string, unknown> {
  const { wrapperWords: _w, background: _b, ...rest } = inv;
  return rest;
}

function byArgv0(command: string, argv0: string): Record<string, any> {
  const found = shellInvocations(command, CWD).filter((i) => i.argv[0] === argv0);
  expect(found.length).toBe(1);
  return found[0]!;
}

describe("AC-STE-953.1 the reader reports each wrapper's own words", () => {
  test("timeout -k: the kill-after flag and the duration are visible", () => {
    const inv = byArgv0("timeout -k 5 60 bun test x", "bun");
    expect(inv.wrappers).toEqual(["timeout"]);
    expect(inv.wrapperWords.length).toBe(1);
    expect(inv.wrapperWords[0]).toContain("-k");
    expect(inv.wrapperWords[0]).toContain("5");
    expect(inv.wrapperWords[0]).toContain("60");
  });

  test("--kill-after=5 is visible as given", () => {
    const inv = byArgv0("timeout --kill-after=5 60 bun test x", "bun");
    expect(inv.wrapperWords[0]).toContain("--kill-after=5");
    expect(inv.wrapperWords[0]).toContain("60");
  });

  test("a chain keeps the words parallel to wrappers: env first, timeout second", () => {
    const inv = byArgv0("env X=1 timeout -k 5 60 bun test x", "bun");
    expect(inv.wrappers).toEqual(["env", "timeout"]);
    expect(inv.wrapperWords.length).toBe(2);
    expect(inv.wrapperWords[1]).toContain("-k");
    expect(inv.wrapperWords[1]).toContain("60");
    expect(inv.wrapperWords[0]).not.toContain("-k");
    expect(inv.wrapperWords[0]).not.toContain("60");
  });

  test("a duration of 0 shows as 0", () => {
    const inv = byArgv0("timeout -k 5 0 bun test x", "bun");
    expect(inv.wrapperWords[0]).toContain("0");
    expect(inv.wrapperWords[0]).not.toContain("60");
  });

  test("a nested shell's wrapper has words too, parallel to wrappers", () => {
    const inv = byArgv0("bash -c 'timeout -k 5 60 bun test x'", "bun");
    expect(inv.wrappers).toEqual(["bash", "timeout"]);
    expect(inv.wrapperWords.length).toBe(2);
    expect(inv.wrapperWords[1]).toContain("-k");
  });

  test("no wrapper, no words", () => {
    expect(byArgv0("bun test x", "bun").wrapperWords).toEqual([]);
  });

  test("existing fields are unchanged on a few shapes", () => {
    expect(shellInvocations("timeout -k 5 60 bun test x", CWD).map(old)).toEqual([
      { argv: ["bun", "test", "x"], dir: "/w", unexpanded: null, wrappers: ["timeout"], moved: false, assignments: [], nestingExceeded: false, caseArm: false, unplaced: null },
    ]);
    expect(shellInvocations("env X=1 timeout -k 5 60 bun test x", CWD).map(old)).toEqual([
      { argv: ["bun", "test", "x"], dir: "/w", unexpanded: null, wrappers: ["env", "timeout"], moved: false, assignments: ["X=1"], nestingExceeded: false, caseArm: false, unplaced: null },
    ]);
    expect(shellInvocations("cd /a && FOO=1 bun test", CWD).map(old)).toEqual([
      { argv: ["cd", "/a"], dir: "/w", unexpanded: null, wrappers: [], moved: false, assignments: [], nestingExceeded: false, caseArm: false, unplaced: null },
      { argv: ["bun", "test"], dir: "/a", unexpanded: null, wrappers: [], moved: true, assignments: ["FOO=1"], nestingExceeded: false, caseArm: false, unplaced: null },
    ]);
  });
});

describe("AC-STE-953.5 the reader marks an invocation in an asynchronous list", () => {
  test("a trailing & marks its command, and only it", () => {
    const invs = shellInvocations("server & other", CWD);
    expect(invs.find((i) => i.argv[0] === "server")!.background).toBe(true);
    expect(invs.find((i) => i.argv[0] === "other")!.background).toBe(false);
  });

  test("a foreground command is not marked", () => {
    expect(byArgv0("server", "server").background).toBe(false);
    expect(byArgv0("server && other", "server").background).toBe(false);
  });

  test("a subshell sent to the background marks what is inside", () => {
    expect(byArgv0("( server ) &", "server").background).toBe(true);
  });

  test("a nested shell's background command is marked", () => {
    expect(byArgv0("bash -c 'server &'", "server").background).toBe(true);
    expect(byArgv0("sh -c 'a; server & b'", "server").background).toBe(true);
    expect(byArgv0("sh -c 'a; server & b'", "b").background).toBe(false);
  });

  test("the & of |& is no background mark", () => {
    const invs = shellInvocations("ls |& cat", CWD);
    expect(invs.map((i) => i.argv[0])).toEqual(["ls", "cat"]);
    expect(invs.map((i) => i.background)).toEqual([false, false]);
  });

  test("a & inside $(( )) marks nothing", () => {
    // AC-STE-953.1 keeps the reader's existing results: it reads `$((…))` like a substitution and
    // emits its words, so only the mark is asserted, on every invocation it emits.
    const invs = shellInvocations("echo $((5 & 1))", CWD);
    expect(invs.some((i) => i.argv[0] === "echo")).toBe(true);
    expect(invs.map((i) => i.background)).toEqual(invs.map(() => false));
    // Amended by AC-STE-953.19 (review round 1): `(( … ))` reads the same way.
    const bare = shellInvocations("(( 5 & 1 ))", CWD);
    expect(bare.map((i) => i.background)).toEqual(bare.map(() => false));
  });

  test("redirections with & mark nothing", () => {
    for (const c of ["ls 2>&1", "echo x >&2", "ls &> out", "cat <&3", "cat <&-"]) {
      const invs = shellInvocations(c, CWD);
      expect(invs.length).toBe(1);
      expect(invs[0]!.background).toBe(false);
    }
  });
});
