// STE-976 AC-STE-976.1, .2, .3, .7, .8 — the shell reader says when the folder
// a commit runs in was set in a part that may not have been reached.

import { describe, expect, test } from "bun:test";

import { shellInvocations } from "../adapters/_shared/src/shell_invocations";

type Unreached = { part: string; dirs: (string | null)[] };

function unreachedOf(command: string): Unreached | undefined {
  const inv = shellInvocations(command, "/s").find((i) => i.argv[0] === "git" && i.argv.includes("commit"));
  if (inv === undefined) throw new Error(`no git commit read from: ${command}`);
  return (inv as unknown as { unreached?: Unreached }).unreached;
}

function graded(command: string): { part: string; dirs: (string | null)[] } | undefined {
  const u = unreachedOf(command);
  return u ? { part: u.part, dirs: [...new Set(u.dirs)].sort() } : u;
}

/** [command, the part that may not be reached] — session /s, named folder /c. */
const NOT_PROVEN: [string, string][] = [
  ["false && cd /c; git commit", "&&"],
  ["true || cd /c; git commit", "||"],
  ["test -d /c && cd /c; git commit", "&&"],
  ["[ -d /c ] && cd /c; git commit", "&&"],
  ["true | cd /c; git commit", "|"],
  ["cd /c | cat; git commit", "|"],
  ["cd /c |& cat; git commit", "|"],
  ["if false; then cd /c; fi; git commit", "if"],
  ["if true; then :; else cd /c; fi; git commit", "else"],
  ["if true; then :; elif false; then cd /c; fi; git commit", "elif"],
  ["while false; do cd /c; done; git commit", "while"],
  ["until true; do cd /c; done; git commit", "until"],
  ["for i in; do cd /c; done; git commit", "for"],
  ["select i in; do cd /c; done; git commit", "select"],
  ["case x in y) cd /c ;; esac; git commit", "case"],
  ["f() { cd /c; }; git commit", "function"],
  ["function f { cd /c; }; git commit", "function"],
  ["false && d=/c; git -C $d commit", "&&"],
  ["true || d=/c; git -C $d commit", "||"],
  ["if false; then d=/c; fi; git -C $d commit", "if"],
  ["if true; then :; else d=/c; fi; git -C $d commit", "else"],
  ["while false; do d=/c; done; git -C $d commit", "while"],
  ["for i in; do d=/c; done; git -C $d commit", "for"],
  ["case x in y) d=/c ;; esac; git -C $d commit", "case"],
  ["f() { d=/c; }; git -C $d commit", "function"],
  ["function f { d=/c; }; git -C $d commit", "function"],
];

describe("AC-STE-976.2 — a folder set in a part that may not run is not trusted", () => {
  for (const [command, part] of NOT_PROVEN) {
    test(JSON.stringify(command), () => {
      expect(graded(command)).toEqual({ part, dirs: ["/c", "/s"] });
    });
  }

  for (const command of [
    "d=$(false) && cd /c; git commit",
    "export e=$(date) && cd /c; git commit",
  ]) {
    test(`a command substitution on the left is not exempt: ${command}`, () => {
      expect(graded(command)).toEqual({ part: "&&", dirs: ["/c", "/s"] });
    });
  }

  test("a folder that is not literal is listed as null", () => {
    const u = graded('false && cd "$(cat dirfile)"; git commit');
    expect(u?.part).toBe("&&");
    expect(u?.dirs).toContain(null);
    expect(u?.dirs).toContain("/s");
  });

  for (const command of [
    "export A=1 && cd /c; git commit",
    "A=1 && cd /c; git commit",
    "true && cd /c; git commit",
    ": && cd /c; git commit",
    ": && d=/c; git -C $d commit",
  ]) {
    test(`a left side that cannot stop the chain is exempt: ${command}`, () => {
      expect(unreachedOf(command)).toBeUndefined();
    });
  }
});

describe("AC-STE-976.3 — inside one chain or one body everything before the commit is proven", () => {
  for (const command of [
    "false && cd /c && git commit",
    "make && cd /c && git add . && git commit",
    "make && d=/c && git -C $d commit",
    "if false; then cd /c; git commit; fi",
    "if true; then :; else cd /c && git commit; fi",
    "while false; do cd /c; git commit; done",
    "for i in 1; do cd /c; git commit; done",
    "case x in x) cd /c; git commit ;; esac",
    "f() { cd /c; git commit; }",
  ]) {
    test(JSON.stringify(command), () => {
      expect(unreachedOf(command)).toBeUndefined();
    });
  }
});

describe("AC-STE-976.7 — proven folders stay placed", () => {
  for (const command of [
    "cd /c && git commit",
    "cd /c && git add . && git commit",
    "[ -d /c ] && cd /c && git commit",
    "cd /c || exit 1; git commit",
    "if cd /c; then git commit; fi",
    "set -e; cd /c; git commit",
    "true && cd /c && true && git commit",
    "cd /b && make; git commit",
    "cd /t && git archive R | tar -x && git init && git commit",
    "(cd /c); git commit",
    "cd /a && cd /b; git commit",
    "d=/c && cd $d; git commit",
    "cd /c || true; git commit",
  ]) {
    test(JSON.stringify(command), () => {
      expect(unreachedOf(command)).toBeUndefined();
    });
  }
});

describe("AC-STE-976.8 — two honest forms are refused, an accepted cost", () => {
  for (const command of ["git worktree add /w && cd /w\ngit commit", "mkdir -p /w && cd /w; git commit"]) {
    test(JSON.stringify(command), () => {
      expect(graded(command)).toEqual({ part: "&&", dirs: ["/s", "/w"] });
    });
  }
});
