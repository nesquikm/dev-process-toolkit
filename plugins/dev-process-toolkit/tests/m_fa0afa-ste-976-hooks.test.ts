// STE-976 AC-STE-976.4, .5, .6, .7, .10 — the commit and PR hooks refuse a
// command whose folder was set in a part that may not run. Resolver rows are
// in-process; hook rows drive the SHIPPED wrappers, one spawn at a time, with
// cwd = the session's own checkout S. C is the checkout the command names.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { resolveCommitTarget } from "../adapters/_shared/src/commit_target_repo";
import { resolvePrTarget } from "../adapters/_shared/src/pr_target_repo";
import { unreachedRefusal } from "../adapters/_shared/src/unreached_folder";
import {
  announcementRecords,
  forgetAnnouncements,
  mintedAnnouncements,
  writeGateReceipt,
} from "./_gate_receipt_fixture";
import { git, makeSpanFixture, type SpanFixture } from "./_span_fixture";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const wrapper = (name: string) => join(PLUGIN_ROOT, "templates", "hooks", "process", `${name}.sh`);
const WRAPPER = {
  gate: wrapper("pre-commit-gate-check"),
  tdd: wrapper("pre-commit-tdd-orchestrator"),
  pr: wrapper("pre-pr-spec-review"),
} as const;
type Hook = keyof typeof WRAPPER;
const SKILL = { gate: "gate-check", tdd: "tdd", pr: "spec-review" } as const;

const T = 300_000;
const EARLY = new Date(Date.now() - 3_600_000).toISOString();

let fx: SpanFixture; // S = fx.a (session), C = fx.b (named)
let specOnly: SpanFixture; // both checkouts stage a spec file only
let S = "";
let C = "";
let scratch = "";
const TR = { none: "", sOnly: "", cOnly: "", both: "" };

function stage(root: string, files: Record<string, string>): void {
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body);
    git(root, "add", rel);
  }
}

function transcript(name: string, windows: { stamp: string; announced: string[] }[]): string {
  const file = join(scratch, `${name}.jsonl`);
  const lines = [JSON.stringify({ type: "tool_use", name: "Bash", input: { command: "ls" } })];
  windows.forEach(({ stamp, announced }, i) => {
    for (const skill of Object.values(SKILL)) {
      lines.push(JSON.stringify({ type: "tool_use", timestamp: stamp, name: "Skill", input: { skill: `dev-process-toolkit:${skill}` } }));
    }
    lines.push(...announcementRecords(announced, `mint-${name}-${i}`));
  });
  writeFileSync(file, lines.join("\n") + "\n");
  return file;
}

function mint(root: string): string[] {
  const before = mintedAnnouncements().length;
  for (const skill of Object.values(SKILL)) writeGateReceipt(root, skill, "s1");
  return mintedAnnouncements().slice(before);
}

async function run(hook: Hook, command: string, tr: string, cwd = S): Promise<{ exitCode: number; stderr: string }> {
  const payload = JSON.stringify({
    session_id: "s1",
    transcript_path: tr,
    cwd,
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command },
  });
  const proc = Bun.spawn(["/bin/bash", WRAPPER[hook]], {
    cwd,
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT },
    stdin: new Response(payload).body,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  return { exitCode: await proc.exited, stderr };
}

beforeAll(() => {
  fx = makeSpanFixture("M_ste976");
  specOnly = makeSpanFixture("M_ste976_spec");
  S = fx.a;
  C = fx.b;
  scratch = mkdtempSync(join(tmpdir(), "ste976-hooks-"));
  for (const root of [S, C]) {
    stage(root, { "package.json": '{"name":"fixture","version":"0.0.0","private":true}\n' });
    git(root, "commit", "-q", "-m", "fixture: stack marker");
    stage(root, { "src/x.ts": "export const x = 1;\n", "src/x.test.ts": "// test\n" });
    mkdirSync(join(root, "sub"));
  }
  for (const root of [specOnly.a, specOnly.b]) stage(root, { "specs/plan/M1.md": "# plan\n" });

  forgetAnnouncements();
  const forS = mint(S);
  const MID = new Date().toISOString();
  const forC = mint(C);
  TR.none = transcript("none", []);
  TR.sOnly = transcript("s-only", [{ stamp: EARLY, announced: forS }]);
  TR.cOnly = transcript("c-only", [{ stamp: EARLY, announced: forC }]);
  TR.both = transcript("both", [
    { stamp: EARLY, announced: forS },
    { stamp: MID, announced: forC },
  ]);
}, T);

afterAll(() => {
  fx?.cleanup();
  specOnly?.cleanup();
  rmSync(scratch, { recursive: true, force: true });
});

/** [name, the part, the prelude for a `cd`, the prelude for an assignment] */
const PARTS: [string, string, (s: string) => string][] = [
  ["false &&", "&&", (s) => `false && ${s};`],
  ["true ||", "||", (s) => `true || ${s};`],
  ["if false", "if", (s) => `if false; then ${s}; fi;`],
  ["else", "else", (s) => `if true; then :; else ${s}; fi;`],
  ["unmatched case arm", "case", (s) => `case x in y) ${s} ;; esac;`],
  ["empty for", "for", (s) => `for i in; do ${s}; done;`],
  ["while false", "while", (s) => `while false; do ${s}; done;`],
  ["f() {…}", "function", (s) => `f() { ${s}; };`],
  ["function f {…}", "function", (s) => `function f { ${s}; };`],
];

const commitForms = (): [string, string, string][] => [
  ...PARTS.flatMap(([name, part, wrap]): [string, string, string][] => [
    [`${name}, cd`, part, `${wrap(`cd ${C}`)} git commit -m x`],
    [`${name}, assignment`, part, `${wrap(`d=${C}`)} git -C $d commit -m x`],
  ]),
  ["[ -d X ] &&", "&&", `[ -d ${C} ] && cd ${C}; git commit -m x`],
];
const byName = (names: string[]) => names.map((n) => {
  const row = commitForms().find(([name]) => name === n);
  if (row === undefined) throw new Error(`no form named ${n}`);
  return row;
});

const REACHED = /may not (?:be|have been) reached/i;
const plain = (stderr: string, tool: "git" | "gh"): boolean =>
  tool === "git"
    ? new RegExp(`cd ['"]?\\S*${C}['"]? && git commit|git -C ['"]?\\S*${C}['"]? commit`).test(stderr)
    : new RegExp(`cd ['"]?\\S*${C}['"]? && gh pr create`).test(stderr);

/** Rows that were not refused properly, named; empty means every one was. */
async function notRefused(hook: Hook, rows: [string, string, string][]): Promise<string[]> {
  const got: string[] = [];
  for (const [name, part, command] of rows) {
    for (const who of ["cOnly", "sOnly"] as const) {
      const r = await run(hook, command, TR[who]);
      const missing = [
        r.exitCode !== 2 && `exit ${r.exitCode}`,
        !r.stderr.includes("Refusing:") && "no Refusing:",
        !REACHED.test(r.stderr) && "no unreached sentence",
        !r.stderr.includes(part) && `part ${part} not named`,
        !plain(r.stderr, hook === "pr" ? "gh" : "git") && "no plain form",
      ].filter(Boolean);
      if (missing.length > 0) got.push(`${name} [${who}]: ${missing.join(", ")}`);
    }
  }
  return got;
}

type Carried = { unreached?: { part: string } };

describe("AC-STE-976.6 — the commit resolver carries the field for every form", () => {
  test("each cd and assignment form names its part", () => {
    const got = commitForms().map(([name, , command]) => [name, (resolveCommitTarget(command, S) as Carried).unreached?.part]);
    expect(got).toEqual(commitForms().map(([name, part]) => [name, part]));
  });

  test("the PR resolver carries it too", () => {
    const got = PARTS.map(([name, , wrap]) => [name, (resolvePrTarget(`${wrap(`cd ${C}`)} gh pr create`, S) as Carried).unreached?.part]);
    expect(got).toEqual(PARTS.map(([name, part]) => [name, part]));
  });

  test("a proven folder carries nothing in both resolvers", () => {
    expect((resolveCommitTarget(`cd ${C} && git commit`, S) as Carried).unreached).toBeUndefined();
    expect((resolvePrTarget(`cd ${C} && gh pr create`, S) as Carried).unreached).toBeUndefined();
  });
});

describe("AC-STE-976.5 — one checkout whichever way the part goes", () => {
  test("both resolvers answer as before", () => {
    const commit = resolveCommitTarget(`false && cd ${S}/sub; git commit`, S) as Carried & { unresolved: string | null };
    const pr = resolvePrTarget(`false && cd ${S}/sub; gh pr create`, S) as Carried & { unresolved: string | null };
    expect([commit.unreached, commit.unresolved, pr.unreached, pr.unresolved]).toEqual([undefined, null, undefined, null]);
  });

  test("the hooks let it pass with that checkout's receipts", async () => {
    for (const [hook, tail] of [["gate", "git commit -m x"], ["tdd", "git commit -m x"], ["pr", "gh pr create"]] as const) {
      const r = await run(hook, `false && cd ${S}/sub; ${tail}`, TR.sOnly);
      expect({ hook, refused: r.exitCode === 2 }).toEqual({ hook, refused: false });
    }
  }, T);

  test("more folders than are kept apart are never taken for one checkout", () => {
    const lookup = (dir: string) => (/^\/c(?:\/|$)/.test(dir) ? "/c" : "/b");
    const some = (n: number, step: (i: number) => string) => Array.from({ length: n }, (_, i) => `false && ${step(i)}`).join("; ");
    const placed: string[] = [];
    for (const n of [3, 14, 15, 16, 17, 40]) {
      for (const command of [
        `d=/b/x; ${some(n, (i) => `d=/c/${i}`)}; false && d=/c; git -C $d commit -m x`,
        `cd /b/x; ${some(n, (i) => `cd /c/${i}`)}; false && cd /c; git commit -m x`,
        `cd /b/x; ${some(n, (i) => `cd /c/${i}`)}; false && cd /c; git -C "$PWD" commit -m x`,
        `d=/b; e=x; ${some(n, (i) => `d=/c/${i}`)}; ${some(n, (i) => `e=y${i}`)}; git -C $d/$e commit -m x`,
      ]) {
        if (resolveCommitTarget(command, "/c", lookup, () => null).unreached === undefined) placed.push(`${n}: ${command.slice(0, 24)}`);
      }
    }
    expect(placed).toEqual([]);
  });
});

describe("AC-STE-976.4 / .6 — the shipped hooks refuse, whichever checkout holds the receipts", () => {
  test("gate-check", async () => {
    const rows = byName([
      "false &&, cd", "true ||, assignment", "if false, cd", "else, assignment",
      "unmatched case arm, cd", "empty for, assignment", "while false, cd", "function f {…}, cd",
    ]);
    expect(await notRefused("gate", rows)).toEqual([]);
  }, T);

  test("/tdd", async () => {
    const rows = byName(["false &&, assignment", "true ||, cd", "f() {…}, cd", "[ -d X ] &&"]);
    expect(await notRefused("tdd", rows)).toEqual([]);
  }, T);

  test("PR", async () => {
    const rows: [string, string, string][] = [
      ["false &&", "&&", `false && cd ${C}; gh pr create`],
      ["true ||", "||", `true || cd ${C}; gh pr create`],
      ["if false", "if", `if false; then cd ${C}; fi; gh pr create`],
      ["f() {…}", "function", `f() { cd ${C}; }; gh pr create`],
    ];
    expect(await notRefused("pr", rows)).toEqual([]);
  }, T);

  test("`true | cd X; git commit` is refused", async () => {
    expect(await notRefused("gate", [["pipe into cd", "|", `true | cd ${C}; git commit -m x`]])).toEqual([]);
  }, T);

  test("`cd X |& cat; git commit` is refused", async () => {
    expect(await notRefused("gate", [["cd into pipe", "|", `cd ${C} |& cat; git commit -m x`]])).toEqual([]);
  }, T);
});

describe("AC-STE-976.2 — a compound ended by `&` or `|&`, or followed by a subshell", () => {
  const lookup = (dir: string) => `/${dir.split("/")[1]}`;
  const read976 = (command: string) => {
    const t = resolveCommitTarget(command, "/s", lookup, () => null);
    return t.unreached === undefined && t.repoRoot !== null ? t.repoRoot : "not placed";
  };
  const part = (command: string) => resolveCommitTarget(command, "/s", lookup, () => null).unreached?.part;

  test("a `case` arm ends before the subshell or background list after it", () => {
    const rows = [
      "case x in y) cd /c ;; esac; (git commit -m x)",
      "case x in y) cd /c ;; esac; git commit -m x |& tee log",
      "case x in y) cd /c ;; esac; git commit -m x &",
      "case x in y) d=/c ;; esac; (git -C $d commit -m x)",
      "case x in y) cd /c ;; esac; { git commit -m x; } &",
    ];
    expect(rows.map((c) => [c, part(c)])).toEqual(rows.map((c) => [c, "case"]));
  });

  test("the body of a compound that `&` or `|&` ends is not proven", () => {
    const rows = [
      "if false; then cd /c; fi & git commit -m x",
      "if false; then cd /c; fi |& cat; git commit -m x",
      "while false; do cd /c; done |& cat; git commit -m x",
      "for i in 1; do d=/c; done & git -C $d commit -m x",
      "f() { cd /c; } |& cat; git commit -m x",
      "{ cd /c; } & git commit -m x",
      "{ cd /c; } > log |& cat; git commit -m x",
      "{ if true; then cd /c; fi; } & git commit -m x",
      "if false; then : & cd /c; fi; git commit -m x",
      "until true & [ -d nope ]; true; do cd /c; done; git commit -m x",
      "f() { : & cd /c; }; git commit -m x",
      "false && { : & cd /c; }; git commit -m x",
      "while false; do : & d=/c; done; git -C $d commit -m x",
      "true | d=/s; cd $d; git commit -m x",
    ];
    expect(rows.filter((c) => part(c) === undefined)).toEqual([]);
  });

  test("a chain that `&` ends is not proven: zsh runs all but its last command in the shell itself", () => {
    const rows = [
      "cd /c && make & git commit -m x",
      "cd /c || make & git commit -m x",
      "cd /c && for i in 1; do make; done & git commit -m x",
      "cd /c && { make; } & git commit -m x",
    ];
    expect(rows.filter((c) => part(c) === undefined)).toEqual([]);
    // A name bound only there is an unread word, as an unbound one is: no checkout is named.
    expect(resolveCommitTarget("d=/c && make & git -C $d commit -m x", "/s", lookup, () => null).repoRoot).toBeNull();
    const alone = ["cd /c & git commit -m x", "(cd /c && make) & git commit -m x", "make && make & git commit -m x"];
    expect(alone.map((c) => [c, resolveCommitTarget(c, "/s", lookup, () => null).repoRoot, part(c)])).toEqual(alone.map((c) => [c, "/s", undefined]));
  });

  test("a chain that ended before a background list is still marked after it", () => {
    const rows = ["true || cd /c\nmake & git commit -m x", "make && cd /c; make & git commit -m x", "make && cd /c; make |& cat; git commit -m x"];
    expect(rows.filter((c) => part(c) === undefined)).toEqual([]);
  });

  test("a value handed on, and a folder stack, carry the mark", () => {
    const rows = [
      "false && d=/c; e=$d; git -C $e commit -m x",
      "false && d=/c; export e=$d/sub; cd $e; git commit -m x",
      "pushd /c; pushd /d; false && popd -n; popd; git commit -m x",
      "pushd /c; pushd /d; false && popd; popd; git commit -m x",
    ];
    expect(rows.map((c) => [c, read976(c)])).toEqual(rows.map((c) => [c, "not placed"]));
    // Back where it began, whether the `pushd` ran or not.
    expect(read976("false && pushd /c; popd; git commit -m x")).toBe("/s");
  });

  test("a shell alias: a commit the exception covers does not hide the doubt about where the alias runs", () => {
    const alias = "!false && cd sub; git commit -m a";
    const target = (command: string) => resolveCommitTarget(command, "/s", lookup, (_, name) => (name === "both" ? alias : null));
    expect(target("cd /c; git both").unreached).toBeUndefined();
    expect(target("false && cd /c; git both").unreached?.dirs).toContain("/c");
  });

  test("a commit inside its own compound, or after a redirected one, stays placed", () => {
    const rows = [
      "{ cd /c; git commit -m x; } &",
      "if true; then cd /c; git commit -m x; fi |& cat",
      "cd /c && { make; } > log && git commit -m x",
      "make && { cd /c; } > log && git commit -m x",
    ];
    expect(rows.map((c) => [c, resolveCommitTarget(c, "/s", lookup, () => null).repoRoot, part(c)])).toEqual(rows.map((c) => [c, "/c", undefined]));
  });
});

describe("AC-STE-976.2 — behind a `||` whose left side moved, that move may be what failed", () => {
  const lookup = (dir: string) => `/${dir.split("/")[1]}`;
  const read = (c: string) => resolveCommitTarget(c, "/s", lookup, () => null);

  test("a commit there is not trusted", () => {
    const rows = [
      "cd /c || git commit -m x",
      "cd /c && cd /d || git commit -m x",
      "cd /c && make || (git commit -m x)",
      "cd /c && make || { git add a; git commit -m x; }",
      "cd /c && make || true && make || git commit -m x",
      "pushd /c && make || git commit -m x",
    ];
    expect(rows.map((c) => [c, read(c).unreached?.part])).toEqual(rows.map((c) => [c, "||"]));
    expect(read("cd /c && cd /d || git commit -m x").unreached?.dirs).toEqual(["/s", "/c", "/d"]);
    expect(resolvePrTarget("cd /c && make || gh pr create", "/s", lookup, () => null).unreached?.part).toBe("||");
  });

  test("after that `||` part the folder is trusted as before", () => {
    const rows = [
      "cd /c || exit 1; git commit -m x",
      "cd /c || { echo no; exit 1; }; git commit -m x",
      "cd /c || exit 1\ngit add a && git commit -m x",
      "cd /c || true; git commit -m x",
      "cd /c || exit 1 && git commit -m x",
      "cd /c || echo no | cat; git commit -m x",
      "cd /c || (exit 1); git commit -m x",
      "cd /c; make || git commit -m x",
      "cd /c && make; make || git commit -m x",
    ];
    expect(rows.map((c) => [c, read(c).repoRoot, read(c).unreached?.part])).toEqual(rows.map((c) => [c, "/c", undefined]));
  });
});

describe("AC-STE-976.2 — bodies written without `do`, `then` or a function's braces", () => {
  const lookup = (dir: string) => `/${dir.split("/")[1]}`;
  const read = (c: string) => resolveCommitTarget(c, "/s", lookup, () => null);
  const placed = (c: string) => (read(c).unreached === undefined ? read(c).repoRoot : "refused");

  test("a loop body in braces, and a function body that is one command", () => {
    const rows: [string, string][] = [
      ["for i in; { cd /c; }; git commit -m x", "for"],
      ["for i in a b\n{ cd /c; }\ngit commit -m x", "for"],
      ["for ((i=0;i<0;i++)) { cd /c; }; git commit -m x", "for"],
      ["for ((i=0;i<0;i++)); { cd /c; }; git commit -m x", "for"],
      ["select i in; { cd /c; }; git commit -m x", "select"],
      ["for i in; { d=/c; }; git -C $d commit -m x", "for"],
      ["f() cd /c; git commit -m x", "function"],
      ["for i\nin\ndo cd /c; done; git commit -m x", "for"],
    ];
    expect(rows.map(([c]) => [c, read(c).unreached?.part])).toEqual(rows);
  });

  test("a body the reading never sees end: nothing from its start on is trusted", () => {
    const rows = [
      "if (( 0 )) { cd /c }; git commit -m x",
      "if [[ -n $x ]] { cd /c }; git commit -m x",
      "if (( 0 )) cd /c; git commit -m x",
      "while (( 0 )) { cd /c }; git commit -m x",
      "false && { cd /c }; git commit -m x",
      "( false && { cd /c }; git commit -m x )",
    ];
    expect(rows.map((c) => [c, placed(c), read(c).unreached?.form?.folder])).toEqual(rows.map((c) => [c, "refused", null]));
  });

  test("the same inside an `eval`: what it leaves is not trusted by the commands after it", () => {
    const open = ["if (( 0 )) cd /c", "if (( 0 )) { cd /c }", "if [[ -n $x ]] { cd /c; }", "while (( 0 )) cd /c", "cd /c; if (( 0 )) cd /d"];
    const rows = [
      ...open.map((t) => `eval '${t}'; git commit -m x`),
      ...open.map((t) => `eval "eval '${t}'"; git commit -m x`),
      "eval 'if (( 0 )) cd /c'; cd sub && git commit -m x",
      "d=/s; eval 'if [[ -n $x ]] { d=/c; }'; git -C $d commit -m x",
      "d=/s; eval 'if [[ -n $x ]] { d=/c; }'; cd $d && git commit -m x",
      "pushd /c; eval 'if (( 0 )) pushd /d'; popd; git commit -m x",
    ];
    expect(rows.map((c) => [c, placed(c)])).toEqual(rows.map((c) => [c, "refused"]));
    expect(read(rows[0]!).unreached?.form?.folder).toBeNull();
    expect(resolvePrTarget("eval 'if (( 0 )) cd /c'; gh pr create", "/s", lookup, () => null).unreached?.part).toBe("if");
  });

  test("an `eval` that ends its bodies, runs apart, or is followed by a literal folder stays placed", () => {
    const rows: [string, string][] = [
      ["eval 'cd /c'; git commit -m x", "/c"],
      ["eval 'true && cd /c'; git commit -m x", "/c"],
      ["eval 'if true; then make; fi'; git commit -m x", "/s"],
      ["eval 'for i in 1 2; { make; }'; git commit -m x", "/s"],
      ["(eval 'if (( 0 )) cd /c'); git commit -m x", "/s"],
      ["eval 'if (( 0 )) cd /c'; cd /d && git commit -m x", "/d"],
      ["eval 'if (( 0 )) cd /c'; git -C /d commit -m x", "/d"],
      ["zsh -c 'if (( 0 )) cd /c'; git commit -m x", "/s"],
    ];
    expect(rows.map(([c]) => [c, placed(c)])).toEqual(rows);
  });

  test("AC-STE-976.4: its refusal says who runs the command and that it reads from a pipe", () => {
    const remedy = (c: string) => unreachedRefusal(read(c).unreached!).remedy;
    const behind = remedy("if (( 0 )) cd /c; echo m | xargs git commit -m");
    expect(behind).toContain("not behind `xargs`");
    expect(behind).not.toContain("Its plain form");
    expect(remedy("if (( 0 )) cd /c; echo m | git commit -F -")).toContain("It reads from a pipe: give it that input again.");
    expect(remedy("if (( 0 )) cd /c; git commit -m x")).not.toContain("pipe");
  });

  test("the usual spellings stay placed", () => {
    const rows: [string, string][] = [
      ["for i in 1 2; do cd /c; git commit -m x; done", "/c"],
      ["for i in 1 2; { cd /c; git commit -m x; }", "/c"],
      ["for ((i=0;i<2;i++)); do make; done; git commit -m x", "/s"],
      ["for i\nin 1 2\ndo make; done; cd /c; git commit -m x", "/c"],
      ["for i in 1 2; do make; done; cd /c; git commit -m x", "/c"],
      ["f() { make; }; cd /c; git commit -m x", "/c"],
      ["f() ( cd /d; make ); cd /c; git commit -m x", "/c"],
      ["f() ( cd /c; git commit -m x )", "/c"],
      ["f()\n{\n make\n}\ncd /c && git commit -m x", "/c"],
      ["{ cd /c; make; } > log; git commit -m x", "/c"],
      ["a=(); cd /c; git commit -m x", "/c"],
      ["if ! cd /c; then exit 1; fi; git commit -m x", "/c"],
      ["if [ -d /c ] && cd /c; then git commit -m x; fi", "/c"],
      ["if [ -d /c ] && cd /c && make; then git add a && git commit -m x; else echo no; fi", "/c"],
    ];
    expect(rows.map(([c]) => [c, placed(c)])).toEqual(rows);
  });

  test("a condition's folder is trusted in the body it lets run, and nowhere else", () => {
    const rows = [
      "if [ -d /c ] && cd /c; then make; fi; git commit -m x",
      "if [ -d /c ] && cd /c; then make; else git commit -m x; fi",
      "if [ -d /c ] && ! cd /c; then git commit -m x; fi",
      "if make && cd /c || true; then git commit -m x; fi",
      "if make && cd /c; true; then git commit -m x; fi",
      "if make && cd /c || make && true; then git commit -m x; fi",
      "if make && cd /c & then git commit -m x; fi",
    ];
    expect(rows.map((c) => [c, placed(c)])).toEqual(rows.map((c) => [c, "refused"]));
  });
});

describe("AC-STE-976.4 — what the refusal says and where it stands", () => {
  test("nothing has run, the earlier parts and the receipt call go first", async () => {
    const r = await run("gate", `false && cd ${C}; git commit -m x`, TR.both);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toMatch(/nothing (?:of|in) this command has run/i);
    expect(r.stderr).toMatch(/receipt/i);
  }, T);

  test("a variable the command set and the form cannot fill is named as missing", async () => {
    const r = await run("gate", `MSG=$(date); false && cd ${C}; git commit -m "$MSG"`, TR.both);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toMatch(/(?:missing|not set|set)[^\n]*\bMSG\b|\bMSG\b[^\n]*(?:missing|not set)/i);
  }, T);

  test("a variable used only inside a substitution is named as missing", () => {
    const form = (c: string) => resolveCommitTarget(c, "/s", (d) => `/${d.split("/")[1]}`, () => null).unreached?.form;
    expect(form('T=x; false && cd /c; git commit -m "$(echo $T)"')?.missing).toEqual(["T"]);
    expect(form("T=x; false && cd /c; git commit -m `echo ${T}`")?.missing).toEqual(["T"]);
    expect(form('T=x; false && cd /c; git commit -m "$(echo $U)"')?.missing).toEqual([]);
  });

  test("the plain form names the folder the command moves to last", () => {
    const rows: [string, string][] = [
      ["make && cd /c; git commit -m x", "/c"],
      ["cd /c && make && cd /s; git commit -m x", "/s"],
      ["cd /c && make && cd /s && make\ngit commit -m x", "/s"],
      ["make && cd /c && cd /d; git commit -m x", "/d"],
      ["true | cd /c; git commit -m x", "/c"],
      ["cd /c | cat; git commit -m x", "/c"],
      ["cd /c |& cat; git commit -m x", "/c"],
      ["cd /c |& cat; cd sub; git commit -m x", "/c/sub"],
      ["false && { cd /c |& cat; }; git commit -m x", "/c"],
      ["if false; then cd /c; else cd /d; fi; git commit -m x", "/d"],
      ["if false; then cd /c; else git commit -m x; fi", "/s"],
      ["if false; then cd /c; else cd sub; git commit -m x; fi", "/s/sub"],
      ["if true; then cd /c; else echo no; fi; git commit -m x", "/c"],
      ["case x in y) cd /c ;; *) git commit -m x ;; esac", "/s"],
      ["case x in y) cd /c ;; z) cd /d ;; *) cd sub; git commit -m x ;; esac", "/s/sub"],
      ["case x in y) cd /c ;; *) echo no ;; esac; git commit -m x", "/c"],
      ["cd /d; case x in y) cd /c ;; esac; case x in *) git commit -m x ;; esac", "/c"],
    ];
    const lookup = (dir: string) => `/${dir.split("/")[1]}`;
    const got = rows.map(([c]) => [c, resolveCommitTarget(c, "/s", lookup, () => null).unreached?.form?.folder]);
    expect(got).toEqual(rows);
  });

  test("a folder that is not literal is asked to be written out", async () => {
    const r = await run("gate", 'false && cd "$(cat dirfile)"; git commit -m x', TR.both);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toMatch(/write[^\n]*\bout\b/i);
  }, T);

  test("a spec-only commit is refused too", async () => {
    const { a, b } = specOnly;
    const control = await run("gate", `git -C ${b} commit -m x`, TR.none, a);
    expect(control.exitCode).not.toBe(2);
    for (const hook of ["gate", "tdd"] as const) {
      const r = await run(hook, `false && cd ${b}; git commit -m x`, TR.none, a);
      expect({ hook, code: r.exitCode, reached: REACHED.test(r.stderr) }).toEqual({ hook, code: 2, reached: true });
    }
  }, T);

  test("a command that commits nothing is not refused", async () => {
    for (const hook of ["gate", "tdd", "pr"] as const) {
      expect({ hook, code: (await run(hook, `false && cd ${C}; git status`, TR.none)).exitCode }).toEqual({ hook, code: 0 });
    }
  }, T);
});

describe("AC-STE-976.7 — proven forms pass with receipts for the folder they name", () => {
  test("commit hooks", async () => {
    const rows: [string, string][] = [
      [`cd ${C} && git commit -m x`, TR.cOnly],
      [`[ -d ${C} ] && cd ${C} && git commit -m x`, TR.cOnly],
      [`cd ${C} || exit 1; git commit -m x`, TR.cOnly],
      [`d=${C} && cd $d; git commit -m x`, TR.cOnly],
      [`(cd ${C}); git commit -m x`, TR.sOnly],
    ];
    const got: string[] = [];
    for (const hook of ["gate", "tdd"] as const) {
      for (const [command, tr] of rows) {
        const r = await run(hook, command, tr);
        if (r.exitCode !== 0 && r.exitCode !== 1) got.push(`${hook} exit ${r.exitCode}: ${command}\n${r.stderr}`);
      }
    }
    expect(got).toEqual([]);
  }, T);

  test("PR hook", async () => {
    const r = await run("pr", `cd ${C} && gh pr create`, TR.cOnly);
    expect([0, 1]).toContain(r.exitCode);
  }, T);
});

describe("AC-STE-976.13 — a folder below home, in a command that mentions HOME, is refused", () => {
  const forms = (tail: string) => [`cd ~/b && ${tail}`, `cd ~/b && grep -rn HOME . ; ${tail}`, `cd $HOME/b && env -i HOME="$HOME" ${tail}`];

  test("all three hooks ask for the folder written out", async () => {
    const rows: [Hook, string][] = (["gate", "tdd"] as const).flatMap((hook): [Hook, string][] =>
      [...forms('git commit -m "read HOME first"'), 'git -C ~/b commit -m "the HOME rule"', 'D=~/b; git -C $D commit -m "the HOME rule"'].map((c) => [hook, c]),
    );
    rows.push(...forms('gh pr create --title x --body "read HOME first"').map((c): [Hook, string] => ["pr", c]));
    const got: string[] = [];
    for (const [hook, command] of rows) {
      const r = await run(hook, command, TR.both);
      const told = r.stderr.includes("HOME") && /written out in full/.test(r.stderr) && !/may not be reached/.test(r.stderr);
      if (r.exitCode !== 2 || !told) got.push(`${hook} exit ${r.exitCode}: ${command}\n${r.stderr}`);
    }
    expect(got).toEqual([]);
  }, T);

  test("with the folder written out it passes, and so does a commit that uses no home folder", async () => {
    for (const hook of ["gate", "tdd"] as const) {
      for (const command of [
        `cd ${C} && git commit -m "read HOME first"`,
        `git -C ${C} commit -m "the HOME rule"`,
        `cd ${C} && env -i HOME="$HOME" git commit -m x`,
        `cd ~/b; cd ${C} && git commit -m "read HOME first"`,
      ]) {
        const r = await run(hook, command, TR.cOnly);
        expect({ hook, command, passed: r.exitCode === 0 || r.exitCode === 1, home: r.stderr.includes("HOME") }).toEqual({ hook, command, passed: true, home: false });
      }
    }
    expect(resolveCommitTarget('git commit -m "read HOME first"', S).unreached).toBeUndefined();
    expect(resolveCommitTarget("cd '~/b'; git commit -m HOME", S).unreached).toBeUndefined();
    expect(resolveCommitTarget("D='~/b'; git -C \"$D\" commit -m HOME", S).unreached).toBeUndefined();
  }, T);
});

describe("AC-STE-976.4 — a command fed by a pipe, or run by another program", () => {
  const refusal = (c: string) => run("gate", c, TR.both).then((r) => ({ code: r.exitCode, text: r.stderr }));

  test("what the pipe brought in is asked for", async () => {
    for (const pipe of ["|", "|&"]) {
      const r = await refusal(`false && cd ${C}; printf m ${pipe} git commit -F -`);
      expect(r.code).toBe(2);
      expect(r.text).toMatch(/pipe[^\n]*input|input[^\n]*pipe/);
    }
    expect((await refusal(`false && cd ${C}; git commit -m x`)).text).not.toContain("pipe");
    const followed = await run("gate", `cd ${C} && printf m | git commit -F -`, TR.cOnly);
    expect([0, 1]).toContain(followed.exitCode);
  }, T);

  test("so it is in a subshell or a nested shell behind the pipe, and not outside them", async () => {
    const said = async (tail: string) => /reads from a pipe/.test((await refusal(`false && cd ${C}; ${tail}`)).text);
    const rows: [string, boolean][] = [
      ["echo m | (git commit -F -)", true],
      ["echo m | (true; git commit -F -)", true],
      ["echo m | sh -c 'git commit -F -'", true],
      ["echo m | (cat); git commit -m x", false],
      ["echo m | sh -c cat; git commit -m x", false],
      ["(echo m | cat; git commit -m x)", false],
    ];
    for (const [tail, piped] of rows) expect({ tail, piped: await said(tail) }).toEqual({ tail, piped });
  }, T);

  test("behind `xargs` no ready form is shown, and the advice followed passes", async () => {
    const r = await refusal(`false && cd ${C}; echo m | xargs git commit -m`);
    expect(r.code).toBe(2);
    expect(r.text).toMatch(/command of its own, not behind `xargs`, with the folder and the message written out/);
    expect(r.text).not.toContain("plain form");
    const followed = await run("gate", `cd ${C} && git commit -m m`, TR.cOnly);
    expect([0, 1]).toContain(followed.exitCode);
    expect(followed.stderr).not.toContain("Refusing");
  }, T);
});

describe("AC-STE-976.9 — a long command is still read in time", () => {
  test("many folders stacked in parts that may not run", () => {
    const n = 300;
    const rows = ["x && pushd a; ", "for i in 1; do pushd a; done; ", "pushd a | cat; "].map((step) => step.repeat(n));
    rows.push("pushd a; ".repeat(n) + "x && popd; ".repeat(n), "x && { pushd a; ".repeat(n) + "}; ".repeat(n));
    rows.push("case x in y) cd a; ".repeat(3000) + ";; esac; ".repeat(3000));
    const began = performance.now();
    for (const row of rows) expect(resolveCommitTarget(`${row}git commit -m x`, "/s", (d) => d, () => null).unreached).toBeDefined();
    // Far above what it takes; with a stack joined entry by entry it was minutes.
    expect(performance.now() - began).toBeLessThan(8000);
  }, T);

  test("folders on a stack that was joined keep every folder they could be", () => {
    const u = resolveCommitTarget("pushd /c; false && pushd /d; popd; git commit -m x", "/s", (d) => d, () => null).unreached;
    expect([...(u?.dirs ?? [])].sort()).toEqual(["/c", "/s"]);
  });
});

describe("AC-STE-976.10 — a folder that cannot be read at all keeps its reminder", () => {
  test("`cd $(…)` is reminded about, not refused as unreached", async () => {
    const r = await run("gate", "cd $(cat dirfile); git commit -m x", TR.both);
    expect([0, 1]).toContain(r.exitCode);
    expect(r.stderr).not.toBe("");
    expect(r.stderr).not.toMatch(REACHED);
  }, T);
});
