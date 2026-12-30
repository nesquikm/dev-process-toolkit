// STE-990 (M_fa0afa) — a refusal names the real reason.
//
// Only texts change: every exit code and every verdict stays as it is. The
// shipped hooks run as child processes over temporary repositories.

import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";

import { FRONT_DOOR, runFrontDoor } from "./_gate_receipt_fixture";
import {
  bareTranscript,
  broken,
  cleanup,
  codeRepo,
  evidence,
  GATE_HOOK,
  HOOKS,
  PLUGIN_ROOT,
  runBun,
  runHook,
  show,
  SID,
  skillRecords,
  stageNewTest,
  tempDir,
  TDD_HOOK,
  userSays,
  writeTranscript,
  type Run,
} from "./_m_24ce48_ste974_fixture";

import { resolveCommitTarget, type GitAliasLookup } from "../adapters/_shared/src/commit_target_repo";
import { announcesGateReceipt } from "../adapters/_shared/src/gate_receipt";
import { refuseCommand } from "../templates/hooks/_lib/hooks/pre-fork-git-guard";

setDefaultTimeout(90_000);

const GUARD = join(HOOKS, "pre-fork-git-guard.ts");
const PLAIN = { DPT_HOOK_PROOF: "" };
const COMMIT = 'git commit -m "test: more"';

const hook = (module: string, cwd: string, transcript: string, command: string): Promise<Run> =>
  runHook(module, cwd, transcript, command, PLAIN);

/** The shipped fork guard, called as a toolkit fork calls it. */
function guard(cwd: string, command: string): Promise<Run> {
  const stdin = JSON.stringify({
    session_id: SID,
    transcript_path: "/nonexistent/transcript.jsonl",
    cwd,
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command },
    agent_id: "a1",
    agent_type: "dev-process-toolkit:tdd-implementer",
  });
  return runBun([GUARD], { cwd, env: PLAIN, stdin });
}

const lineStarting = (text: string, head: string): string => text.split("\n").find((l) => l.startsWith(head)) ?? "";

/** The text names the word, says what to write, and does not call it an alias. */
function expectWordNamed(r: Run, word: string): void {
  expect(r.stderr, show(r)).toContain(`\`${word}\``);
  expect(r.stderr, show(r)).toContain("write the git command out");
  expect(r.stderr, show(r)).not.toMatch(/\balias\b/i);
}

/** No gate run is asked for as the cause or as the first step. */
function expectNoGateRunFirst(r: Run): void {
  expect(lineStarting(r.stderr, "Refusing:"), show(r)).not.toContain("gate-check gate receipt");
  const remedy = lineStarting(r.stderr, "Remedy:");
  const out = remedy.indexOf("write the git command out");
  expect(out, show(r)).toBeGreaterThan(-1);
  const gate = remedy.indexOf("/dev-process-toolkit:gate-check");
  if (gate > -1) expect(out, show(r)).toBeLessThan(gate);
}

const FUNCTION_COMMAND = 'G(){ git -C "$H" "$@"; }; G diff';

describe("AC-STE-990.1 — a git word the hook can't read", () => {
  afterEach(cleanup);

  // The regression test is at the top level; see below the describe.
  const WORDS: Array<[string, string]> = [
    ["git $CMD", "$CMD"],
    ['git "${CMD}" -m x', "${CMD}"],
    ["git $(cat cmd)", "$(cat cmd)"],
  ];
  for (const [command, word] of WORDS) {
    test(`gate-check hook names ${word} and keeps exit 2`, async () => {
      const r = await hook(GATE_HOOK, codeRepo(), bareTranscript(), command);
      expect(r.exitCode, show(r)).toBe(2);
      expectWordNamed(r, word);
      expectNoGateRunFirst(r);
    });
  }

  const ALL: Array<[string, string]> = [[FUNCTION_COMMAND, "$@"], ...WORDS];
  for (const [command, word] of ALL) {
    test(`/tdd hook names ${word} and keeps exit 1`, async () => {
      const r = await hook(TDD_HOOK, codeRepo(), bareTranscript(), command);
      expect(r.exitCode, show(r)).toBe(1);
      expectWordNamed(r, word);
    });

    test(`fork guard names ${word} and keeps exit 2`, async () => {
      const r = await guard(codeRepo(), command);
      expect(r.exitCode, show(r)).toBe(2);
      expectWordNamed(r, word);
    });

    test(`the reader reports ${word} as the unread word`, () => {
      expect(resolveCommitTarget(command, "/r/a", roots, aliases).unreadWord).toBe(word);
    });
  }

  test("gate-check hook after a gate call without a receipt names the word first", async () => {
    const r = await hook(GATE_HOOK, codeRepo(), writeTranscript([userSays("hello"), ...skillRecords("gate-check")]), FUNCTION_COMMAND);
    expect(r.exitCode, show(r)).toBe(2);
    expectWordNamed(r, "$@");
    expectNoGateRunFirst(r);
  });

  test("gate-check hook with a counting run names the word in its reminder", async () => {
    const repo = codeRepo();
    const r = await hook(GATE_HOOK, repo, evidence(repo, "gate-check"), FUNCTION_COMMAND);
    expect(r.exitCode, show(r)).toBe(1);
    expectWordNamed(r, "$@");
  });

  for (const command of ["git commit -m x; git $CMD", "git $CMD; git commit -m x"]) {
    test(`the hooks name the word beside a commit that can be read: ${command}`, async () => {
      expect(resolveCommitTarget(command, "/r/a", roots, aliases).unreadWord).toBe("$CMD");
      const tdd = await hook(TDD_HOOK, codeRepo(), bareTranscript(), command);
      expect(tdd.exitCode, show(tdd)).toBe(1);
      expectWordNamed(tdd, "$CMD");
      expect(tdd.stderr, show(tdd)).not.toContain("literal directory");
      const gate = await hook(GATE_HOOK, codeRepo(), bareTranscript(), command);
      expect(gate.exitCode, show(gate)).toBe(2);
      expectWordNamed(gate, "$CMD");
      expectNoGateRunFirst(gate);
      // One commit in it can be read, so the text must not doubt that.
      expect(gate.stderr, show(gate)).not.toContain("whether this command writes a commit");
    });
  }

  for (const command of ["git commit -m x", 'git -C "$H" commit', "ls", "git bad"]) {
    test(`the reader reports no unread word for ${command}`, () => {
      expect(resolveCommitTarget(command, "/r/a", roots, aliases).unreadWord).toBeNull();
    });
  }
});

test("an unreadable git word is named", async () => {
  try {
    const r = await hook(GATE_HOOK, codeRepo(), bareTranscript(), FUNCTION_COMMAND);
    expect(r.exitCode, show(r)).toBe(2);
    expectWordNamed(r, "$@");
    expectNoGateRunFirst(r);
  } finally {
    cleanup();
  }
});

// ------------------------------------------------------------ real aliases

const roots = (d: string): string | null => (d.startsWith("/r/a") ? "/r/a" : d.startsWith("/r/b") ? "/r/b" : null);

/** `ci`, `sh`: readable. `bad`: unreadable. `d0`, `d1`, …: a chain with no end. */
const aliases: GitAliasLookup = (_dir, name) =>
  name === "ci" ? "commit" : name === "sh" ? "!git commit" : name === "bad" ? undefined : /^d\d+$/.test(name) ? `d${Number(name.slice(1)) + 1}` : null;

describe("AC-STE-990.2 — a real alias that can't be read is still an alias", () => {
  const unreadable: GitAliasLookup = () => undefined;

  test("the commit reader calls it an alias", () => {
    expect(resolveCommitTarget("git ci", "/r/a", roots, unreadable).unresolved).toContain(
      "the git alias `ci`, whose configuration cannot be read",
    );
  });

  test("the fork guard calls it an alias", () => {
    expect(refuseCommand("git ci", "/r/a", undefined, unreadable)).toContain("the git alias `ci` could not be read");
  });
});

// ------------------------------------------------------------ verdicts

/** Command, then everything the reader answers but its two texts. */
const VERDICTS: Array<[string, object]> = [
  ["git commit -m x", {"isCommit":true,"shape":"bare","repoRoot":"/r/a","repoRoots":["/r/a"],"unplaced":false,"candidateRoots":[],"subcommand":"commit","fromIndex":true,"plainCommit":true,"addThenCommit":null,"advisory":null}],
  ["git -C /r/b commit -m x", {"isCommit":true,"shape":"dash-c","repoRoot":"/r/b","repoRoots":["/r/b"],"unplaced":false,"candidateRoots":[],"subcommand":"commit","fromIndex":true,"plainCommit":true,"addThenCommit":null,"advisory":null}],
  ["cd /r/b && git commit -m x", {"isCommit":true,"shape":"cd-prefixed","repoRoot":"/r/b","repoRoots":["/r/b"],"unplaced":false,"candidateRoots":[],"subcommand":"commit","fromIndex":true,"plainCommit":false,"addThenCommit":null,"advisory":null}],
  ["git commit -m a && git -C /r/b commit -m b", {"isCommit":true,"shape":"bare","repoRoot":null,"repoRoots":["/r/a","/r/b"],"unplaced":false,"candidateRoots":[],"subcommand":"commit","fromIndex":true,"plainCommit":false,"addThenCommit":null,"advisory":null}],
  ["git -c alias.zz=commit zz -m x", {"isCommit":true,"shape":"bare","repoRoot":"/r/a","repoRoots":["/r/a"],"unplaced":false,"candidateRoots":[],"subcommand":"commit","fromIndex":true,"plainCommit":false,"addThenCommit":null,"advisory":null}],
  ["git -c \"alias.zz=!git commit\" zz", {"isCommit":true,"shape":"bare","repoRoot":"/r/a","repoRoots":["/r/a"],"unplaced":false,"candidateRoots":[],"subcommand":"commit","fromIndex":true,"plainCommit":false,"addThenCommit":null,"advisory":null}],
  ["git bad", {"isCommit":true,"shape":"bare","repoRoot":null,"repoRoots":[],"unplaced":true,"candidateRoots":[],"subcommand":null,"fromIndex":false,"plainCommit":false,"addThenCommit":null,"advisory":null}],
  ["git d0", {"isCommit":true,"shape":"bare","repoRoot":null,"repoRoots":[],"unplaced":true,"candidateRoots":[],"subcommand":null,"fromIndex":false,"plainCommit":false,"addThenCommit":null,"advisory":null}],
  ["git $CMD", {"isCommit":true,"shape":"bare","repoRoot":null,"repoRoots":[],"unplaced":true,"candidateRoots":[],"subcommand":null,"fromIndex":false,"plainCommit":false,"addThenCommit":null,"advisory":null}],
  ["git \"$@\"", {"isCommit":true,"shape":"bare","repoRoot":null,"repoRoots":[],"unplaced":true,"candidateRoots":[],"subcommand":null,"fromIndex":false,"plainCommit":false,"addThenCommit":null,"advisory":null}],
  ["git $(cat cmd)", {"isCommit":true,"shape":"bare","repoRoot":null,"repoRoots":[],"unplaced":true,"candidateRoots":[],"subcommand":null,"fromIndex":false,"plainCommit":false,"addThenCommit":null,"advisory":null}],
  ["G(){ git -C \"$H\" \"$@\"; }; G diff", {"isCommit":true,"shape":"dash-c","repoRoot":null,"repoRoots":[],"unplaced":true,"candidateRoots":[],"subcommand":null,"fromIndex":false,"plainCommit":false,"addThenCommit":null,"advisory":null}],
  ["echo x | xargs git commit -m", {"isCommit":true,"shape":"bare","repoRoot":null,"repoRoots":[],"unplaced":true,"candidateRoots":["/r/a"],"subcommand":"commit","fromIndex":true,"plainCommit":false,"addThenCommit":null,"advisory":null}],
  ["case $x in a) git commit -m x;; esac", {"isCommit":true,"shape":"bare","repoRoot":null,"repoRoots":[],"unplaced":true,"candidateRoots":[],"subcommand":"commit","fromIndex":true,"plainCommit":true,"addThenCommit":null,"advisory":null}],
  ["GIT_DIR=/r/b/.git git commit -m x", {"isCommit":true,"shape":"bare","repoRoot":null,"repoRoots":[],"unplaced":true,"candidateRoots":["/r/b"],"subcommand":"commit","fromIndex":true,"plainCommit":false,"addThenCommit":null,"advisory":null}],
  ["git --git-dir=/r/b/.git commit -m x", {"isCommit":true,"shape":"bare","repoRoot":null,"repoRoots":[],"unplaced":true,"candidateRoots":[],"subcommand":"commit","fromIndex":true,"plainCommit":true,"addThenCommit":null,"advisory":null}],
  ["(git commit -m x", {"isCommit":true,"shape":"bare","repoRoot":null,"repoRoots":[],"unplaced":true,"candidateRoots":[],"subcommand":"commit","fromIndex":true,"plainCommit":true,"addThenCommit":null,"advisory":null}],
  ["bash -c \"git commit -m x\"", {"isCommit":true,"shape":"bare","repoRoot":"/r/a","repoRoots":["/r/a"],"unplaced":false,"candidateRoots":[],"subcommand":"commit","fromIndex":true,"plainCommit":true,"addThenCommit":null,"advisory":null}],
  ["git pull", {"isCommit":false,"shape":"none","repoRoot":null,"repoRoots":[],"unplaced":false,"candidateRoots":[],"subcommand":null,"fromIndex":false,"plainCommit":false,"addThenCommit":null,"advisory":"`git pull` changes history outside the gated commit path, so the pre-commit gates do not check it"}],
  ["git status", {"isCommit":false,"shape":"none","repoRoot":null,"repoRoots":[],"unplaced":false,"candidateRoots":[],"subcommand":null,"fromIndex":false,"plainCommit":false,"addThenCommit":null,"advisory":null}],
  ["git ci -m x", {"isCommit":true,"shape":"bare","repoRoot":"/r/a","repoRoots":["/r/a"],"unplaced":false,"candidateRoots":[],"subcommand":"commit","fromIndex":true,"plainCommit":true,"addThenCommit":null,"advisory":null}],
  ["git sh", {"isCommit":true,"shape":"bare","repoRoot":"/r/a","repoRoots":["/r/a"],"unplaced":false,"candidateRoots":[],"subcommand":"commit","fromIndex":true,"plainCommit":false,"addThenCommit":null,"advisory":null}],
  ["git -C \"$H\" commit", {"isCommit":true,"shape":"dash-c","repoRoot":null,"repoRoots":[],"unplaced":true,"candidateRoots":[],"subcommand":"commit","fromIndex":true,"plainCommit":true,"addThenCommit":null,"advisory":null}],
  ["git add f && git commit -m x", {"isCommit":true,"shape":"bare","repoRoot":"/r/a","repoRoots":["/r/a"],"unplaced":false,"candidateRoots":[],"subcommand":"commit","fromIndex":true,"plainCommit":false,"addThenCommit":{"dir":"/r/a","paths":["f"],"verb":"add"},"advisory":null}],
  ["ls -la", {"isCommit":false,"shape":"none","repoRoot":null,"repoRoots":[],"unplaced":false,"candidateRoots":[],"subcommand":null,"fromIndex":false,"plainCommit":false,"addThenCommit":null,"advisory":null}],
];

describe("AC-STE-990.6 — no verdict changes in the commit reader", () => {
  for (const [command, expected] of VERDICTS) {
    test(JSON.stringify(command), () => {
      const { unresolved, unreadWord, ...verdict } = resolveCommitTarget(command, "/r/a", roots, aliases) as ReturnType<
        typeof resolveCommitTarget
      > & { unreadWord?: unknown };
      expect(verdict as object).toEqual(expected);
    });
  }
});

// ------------------------------------------------------------ receipt calls

const call = (target: string): string => `bun run ${FRONT_DOOR} gate-check ${target}`;

/** The gate-check hook's refusal of a commit after one receipt call. */
async function afterCall(build: (root: string) => string, output?: string): Promise<{ r: Run; root: string }> {
  const root = codeRepo();
  stageNewTest(root);
  const door = runFrontDoor("gate-check", root, SID);
  if (door.exitCode !== 0) throw new Error(`front door: ${door.stderr}`);
  const at = new Date().toISOString();
  const transcript = writeTranscript([
    userSays("hello"),
    ...skillRecords("gate-check"),
    { type: "assistant", timestamp: at, message: { content: [{ type: "tool_use", id: "b-990", name: "Bash", input: { command: build(root) } }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "b-990", is_error: false, content: output ?? door.stdout }] } },
  ]);
  return { r: await hook(GATE_HOOK, root, transcript, COMMIT), root };
}

const BEFORE = "the command before the call";
const VARIABLE = "a `$` variable as the target";
const BREAK = "a line break after the call";
const PIPE = "a pipe after the call";

describe("AC-STE-990.3 — parts accepted alone, refused together", () => {
  afterEach(cleanup);

  const COMBINATIONS: Array<[string, (root: string) => string, string[]]> = [
    ["a cd and a line break", (root) => `cd ${root} && ${call(root)}\n`, [BEFORE, BREAK]],
    ["a fetch and a pipe", (root) => `git fetch && ${call(root)} | tail -5`, [BEFORE, PIPE]],
    ["a variable target and a line break", () => `${call('"$X"')}\n`, [VARIABLE, BREAK]],
    ["a fetch, a variable target and a pipe: the target has no share in it", () => `git fetch && ${call('"$X"')} | tail -5`, [BEFORE, PIPE]],
    ["a cd to the plugin root and a pipe", (root) => `cd \${CLAUDE_PLUGIN_ROOT} && ${call(root)} | tail -5`, [BEFORE, PIPE]],
  ];
  for (const [name, build, parts] of COMBINATIONS) {
    test(`${name}: the combination and its parts are named`, async () => {
      const { r, root } = await afterCall(build);
      expect(r.exitCode, show(r)).toBe(2);
      expect(r.stderr, show(r)).toContain("the combination of");
      expect(r.stderr, show(r)).toContain("is not accepted, although each part alone is");
      for (const part of [BEFORE, VARIABLE, BREAK, PIPE]) {
        if (parts.includes(part)) expect(r.stderr, show(r)).toContain(part);
        else expect(r.stderr, show(r)).not.toContain(part);
      }
      expect(r.stderr, show(r)).toContain(`Write the call with \`gate-check ${root}\``);
      // AC-STE-990.5: only a pipe can cut the output.
      expect(r.stderr.includes("print the output whole"), show(r)).toBe(parts.includes(PIPE));
      expect(r.stderr, show(r)).not.toContain("gate_receipt.ts");
    });
  }
});

/** The same receipt call, with its door or its gate word quoted another way. */
const QUOTED: Array<[string, (target: string) => string]> = [
  ["a door in single quotes", (t) => `bun run '${FRONT_DOOR}' gate-check ${t}`],
  ["a gate word in double quotes", (t) => `bun run ${FRONT_DOOR} "gate-check" ${t}`],
  ["a gate word in single quotes", (t) => `bun run "${FRONT_DOOR}" 'gate-check' ${t}`],
  ["a door quoted in part", (t) => `bun run "\${CLAUDE_PLUGIN_ROOT}"/adapters/_shared/src/gate_receipt.ts gate-check ${t}`],
  ["a door whose file name is quoted", (t) => `bun run ${FRONT_DOOR.replace("gate_receipt.ts", '"gate_receipt.ts"')} gate-check ${t}`],
];

describe("AC-STE-990.3, .5 — the quotes of a call change no text", () => {
  afterEach(cleanup);

  for (const [name, quoted] of QUOTED) {
    test(`${name}: the call alone is accepted`, () => expect(announcesGateReceipt(quoted("/r/a"))).toBe(true));

    test(`${name}: the combination is named, and the output is asked for whole`, async () => {
      const { r, root } = await afterCall((at) => `git fetch && ${quoted(at)} | tail -5`);
      expect(r.exitCode, show(r)).toBe(2);
      expect(r.stderr, show(r)).toContain(`the combination of ${BEFORE} and ${PIPE} is not accepted, although each part alone is`);
      expect(r.stderr, show(r)).toContain(`Write the call with \`gate-check ${root}\``);
      expect(r.stderr, show(r)).toContain("print the output whole");
    });

    test(`${name}: a refused pipe alone brings the advice`, async () => {
      const { r } = await afterCall((at) => `${quoted(at)} | grep dpt`);
      expect(r.exitCode, show(r)).toBe(2);
      expect(r.stderr, show(r)).toContain("What made it non-plain: `|`.");
      expect(r.stderr, show(r)).toContain("print the output whole");
    });
  }
});

describe("AC-STE-990.4 — one part alone is named as before", () => {
  afterEach(cleanup);

  const ALONE: Array<[string, (root: string) => string, string]> = [
    ["a second command after `;`", (root) => `${call(root)}; echo $?`, "`;`"],
    ["a substituted target", () => call('"$(pwd)"'), "a command substitution"],
    ["a second command, not the accepted one before the call,", (root) => `git fetch && ${call(root)}; echo $?`, "`;`"],
    ["an assignment before bun", (root) => `A=1 ${call(root)}`, "a first word other than `bun`"],
    // Two parts are refused: the first of them is named, never the accepted one.
    ["a substituted target, not the accepted command before it,", () => `git fetch && ${call('"$(pwd)"')}; echo $?`, "a command substitution"],
    ["an assignment before bun, not the accepted variable target,", () => `A=1 ${call('"$X"')}; echo $?`, "a first word other than `bun`."],
    // The pipe alone would be accepted.
    ["an assignment before bun, not the accepted pipe,", (root) => `A=1 ${call(root)} | tail -5`, "a first word other than `bun`."],
    ["time before bun, not the accepted pipe,", (root) => `time ${call(root)} | tail -5`, "a first word other than `bun`."],
    ["env before bun, not the accepted pipe,", (root) => `env A=1 ${call(root)} | tail -5`, "a first word other than `bun`."],
  ];
  for (const [name, build, words] of ALONE) {
    test(`${name} is named, not a combination`, async () => {
      const { r } = await afterCall(build);
      expect(r.exitCode, show(r)).toBe(2);
      expect(r.stderr, show(r)).toContain(`What made it non-plain: ${words}`);
      expect(r.stderr, show(r)).not.toContain("the combination of");
    });
  }
});

describe("AC-STE-990.5 — a call through a pipe", () => {
  afterEach(cleanup);

  test("a refused pipe is told to print the output whole", async () => {
    const { r } = await afterCall((root) => `${call(root)} | grep dpt`);
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr, show(r)).toContain("print the output whole");
  });

  test("an accepted pipe that lost the receipt line is told the same", async () => {
    const { r } = await afterCall((root) => `${call(root)} | tail -1`, "done\n");
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr, show(r)).toContain("print the output whole");
  });

  for (const [name, build] of [
    ["behind an accepted command", (root) => `git fetch && ${call(root)} | grep dpt`],
    ["with a variable target", () => `${call('"$X"')} | grep dpt`],
  ] as Array<[string, (root: string) => string]>) {
    test(`a refused pipe ${name} is named, with the advice`, async () => {
      const { r } = await afterCall(build);
      expect(r.exitCode, show(r)).toBe(2);
      expect(r.stderr, show(r)).toContain("What made it non-plain: `|`.");
      expect(r.stderr, show(r)).toContain("print the output whole");
    });
  }

  test("a refused pipe of a call without a target brings the advice", async () => {
    const { r } = await afterCall(() => `bun run ${FRONT_DOOR} gate-check 2>&1 | grep dpt`);
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr, show(r)).toContain("print the output whole");
  });

  test("an accepted pipe after a refused beginning still brings the advice", async () => {
    const { r } = await afterCall((root) => `A=1 ${call(root)} | tail -5`);
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr, show(r)).toContain("print the output whole");
  });

  test("a pipe that does not carry the call's output brings no such advice", async () => {
    const { r } = await afterCall((root) => `ls | head && ${call(root)}`);
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr, show(r)).not.toContain("print the output whole");
  });

  test("a refused call without a pipe is not told that", async () => {
    const { r } = await afterCall((root) => `${call(root)}; echo $?`);
    expect(r.exitCode, show(r)).toBe(2);
    expect(r.stderr, show(r)).not.toContain("print the output whole");
  });
});

// ------------------------------------------------------------ after a slow git

describe("AC-STE-989.6 — a git call that took too long", () => {
  afterEach(cleanup);

  test("gives no ticket reminder, and the /tdd run still passes the commit", async () => {
    const repo = codeRepo();
    stageNewTest(repo);
    const named = {
      type: "assistant",
      timestamp: new Date().toISOString(),
      message: { content: [{ type: "tool_use", id: "sk-989-6", name: "Skill", input: { skill: "dev-process-toolkit:tdd", args: "ABC-1" } }] },
    };
    const transcript = evidence(repo, "tdd", [named]);
    const command = 'git commit -m "fix: x" -m "Refs: ABC-2"';
    const quick = await hook(TDD_HOOK, repo, transcript, command);
    expect(quick.exitCode, show(quick)).toBe(1);
    expect(quick.stderr, show(quick)).toContain("the Refs: footer of this commit names ABC-2");
    // The last question to git before the evidence is read: is another operation under way?
    const { env, fake } = broken("timeout", "CHERRY_PICK_HEAD");
    const slow = await runHook(TDD_HOOK, repo, transcript, command, { ...PLAIN, ...env });
    expect(fake!.sleepers().length, show(slow)).toBeGreaterThan(0);
    expect({ exit: slow.exitCode, stdout: slow.stdout, stderr: slow.stderr }, show(slow)).toEqual({ exit: 0, stdout: "", stderr: "" });
  }, 30_000);
});

// ------------------------------------------------------------ the grid

describe("AC-STE-990.6 — the same receipt calls are accepted", () => {
  let root = "";
  let cache = "";
  beforeAll(() => {
    root = tempDir("grid");
    cache = join(tempDir("cache"), "plugins", "cache", "dev-process-toolkit", "dev-process-toolkit", "3.22.0");
    mkdirSync(cache, { recursive: true });
  });
  afterAll(cleanup);

  test("prefixes, targets and endings", () => {
    const prefixes: Record<string, string> = {
      none: "",
      cd: `cd ${root} && `,
      quotedCd: `cd "${root}" && `,
      pluginRootCd: "cd ${CLAUDE_PLUGIN_ROOT} && ",
      cacheCd: `cd ${cache} && `,
      fetch: "git fetch && ",
      twoCds: `cd ${root} && cd ${root} && `,
      assignment: "A=1 ",
      semicolon: `cd ${root}; `,
      newline: `cd ${root}\n`,
    };
    const targets: Record<string, string> = { root, quoted: `"${root}"`, dot: ".", pwd: '"$PWD"', variable: '"$X"', substitution: '"$(pwd)"' };
    const endings: Record<string, string> = { none: "", newline: "\n", stderr: " 2>&1", tail: " | tail -5", echo: "; echo $?", and: " && echo ok" };

    const accepted: string[] = [];
    for (const [p, prefix] of Object.entries(prefixes))
      for (const [t, target] of Object.entries(targets))
        for (const [e, ending] of Object.entries(endings))
          if (announcesGateReceipt(prefix + call(target) + ending)) accepted.push(`${p} ${t} ${e}`);

    // Every target but the substitution, with these endings per prefix.
    const usual = ["none", "stderr", "tail"];
    const noPipe = ["none", "stderr"];
    const byPrefix: Record<string, string[]> = {
      none: usual,
      cd: usual,
      quotedCd: usual,
      pluginRootCd: noPipe,
      cacheCd: usual,
      fetch: noPipe,
      twoCds: usual,
    };
    const expected: string[] = [];
    for (const [p, ends] of Object.entries(byPrefix))
      for (const t of ["root", "quoted", "dot", "pwd", "variable"]) {
        for (const e of ends) expected.push(`${p} ${t} ${e}`);
        // A line break after the call: the bare form with a literal target only.
        if (p === "none" && ["root", "quoted", "dot"].includes(t)) expected.push(`${p} ${t} newline`);
      }
    expect(accepted.sort()).toEqual(expected.sort());
  });
});

// ------------------------------------------------------------ docs

describe("AC-STE-990.7 — the merge door paragraph", () => {
  test("says that a failed or uncounted /tdd run for this checkout keeps the door shut", () => {
    const paragraph =
      readFileSync(join(PLUGIN_ROOT, "docs", "hooks-reference.md"), "utf-8")
        .split("\n")
        .find((l) => l.startsWith("- **Merge door:**")) ?? "";
    const said = paragraph
      .split(/(?<=\.)\s+/)
      .filter((s) => /\btdd\b/.test(s) && /this checkout/.test(s) && /\bfail(ed|s)\b/.test(s) && /(did|does) not count/.test(s) && /\bshut\b/.test(s));
    expect(said.length, paragraph).toBeGreaterThan(0);
  });
});
