// STE-989 (M_fa0afa) — a reminder reaches the operator and the agent.
//
// The shipped hooks run as child processes over temporary repositories. The
// JSON on stdout is parsed and compared with the text on stderr.

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";

import { FRONT_DOOR, runFrontDoor } from "./_gate_receipt_fixture";
import {
  bareTranscript,
  cleanup,
  codeRepo,
  evidence,
  GATE_HOOK,
  git,
  PLUGIN_ROOT,
  PR_HOOK,
  runBun,
  runHook,
  SID,
  show,
  stageNewTest,
  tempDir,
  TDD_HOOK,
  TRACKER_HOOK,
  userSays,
  writeAt,
  writeTranscript,
  type Run,
} from "./_m_24ce48_ste974_fixture";
import { BE_TAG, FE_TAG, boundFr, declareJira } from "./_orphan_pages";
import { makeSpanFixture, pluginManifest } from "./_span_fixture";
import { readSpecFile } from "./_spec_tree";

import { lensRecordPath } from "../adapters/_shared/src/dpt_paths";
import { commitRefs } from "../adapters/_shared/src/commit_message_refs";

setDefaultTimeout(90_000);
afterEach(cleanup);

/** No proof line: stdout then holds only what the hook says. */
const PLAIN = { DPT_HOOK_PROOF: "" };
const hook = (module: string, cwd: string, transcript: string, command: string): Promise<Run> =>
  runHook(module, cwd, transcript, command, PLAIN);

const all = (r: Run): string => `${show(r)}\n--- stdout ---\n${r.stdout}`;

/** The text of the one JSON object on stdout, checked for both channels and no decision. */
function said(r: Run): string {
  expect(r.stdout.trim().split("\n").length, all(r)).toBe(1);
  expect(r.stdout.trim(), all(r)).toStartWith("{");
  const json = JSON.parse(r.stdout);
  const text: string = json.systemMessage;
  expect(json, all(r)).toEqual({
    systemMessage: text,
    hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: text },
  });
  expect(typeof text === "string" && text.length > 0, all(r)).toBe(true);
  return text;
}

const reminderCount = (text: string): number => text.split("Reminder:").length - 1;

function expectQuiet(r: Run): void {
  expect({ exit: r.exitCode, stdout: r.stdout, stderr: r.stderr }, all(r)).toEqual({ exit: 0, stdout: "", stderr: "" });
}

// ------------------------------------------------------------ one reminder each

/** An unplaced commit or request: the folder is a variable the hook can't read. */
const UNREAD = 'cd "$SOMEWHERE" && ';

function gateReminder(): Promise<Run> {
  return hook(GATE_HOOK, codeRepo(), bareTranscript(), "git pull");
}

function tddReminder(): Promise<Run> {
  const repo = codeRepo();
  stageNewTest(repo);
  return hook(TDD_HOOK, repo, bareTranscript(), `${UNREAD}git commit -m "test: more"`);
}

function prReminder(): Promise<Run> {
  const repo = codeRepo();
  return hook(PR_HOOK, repo, evidence(repo, "spec-review"), `${UNREAD}gh pr create --fill`);
}

const REMINDERS: Array<[string, () => Promise<Run>, string]> = [
  ["gate-check", gateReminder, "hook=pre-commit-gate-check"],
  ["/tdd", tddReminder, "hook=pre-commit-tdd-orchestrator"],
  ["PR", prReminder, "hook=pre-pr-spec-review"],
];

test("the agent gets the text of a reminder", async () => {
  const r = await tddReminder();
  const text = said(r);
  expect(text, all(r)).toStartWith("Reminder:");
  expect(text, all(r)).toContain("hook=pre-commit-tdd-orchestrator");
});

describe("AC-STE-989.1, .2 — a reminder of each hook", () => {
  for (const [name, run, mark] of REMINDERS) {
    test(`the ${name} hook prints the stderr text for both readers and still exits 1`, async () => {
      const r = await run();
      expect(r.exitCode, all(r)).toBe(1);
      const text = said(r);
      expect(text, all(r)).toContain("Reminder:");
      expect(text, all(r)).toContain(mark);
      expect(r.stderr.trim(), all(r)).toBe(text);
    });
  }

  test("two reminders of one gate-check run are in the same object", async () => {
    const repo = codeRepo();
    const transcript = evidence(repo, "gate-check");
    // A record folder that loops on itself can't be read.
    const records = dirname(lensRecordPath(repo, "x"));
    mkdirSync(dirname(records), { recursive: true });
    symlinkSync(records, records);
    const r = await hook(GATE_HOOK, repo, transcript, `${UNREAD}git commit -m "test: more"`);
    expect(r.exitCode, all(r)).toBe(1);
    const text = said(r);
    expect(reminderCount(text), all(r)).toBe(2);
    expect(text, all(r)).toContain("records cannot be read");
    expect(text, all(r)).toContain("hook=pre-commit-gate-check");
  });
});

// ------------------------------------------------------------ refusal and silence

describe("AC-STE-989.3 — no JSON for a refusal or a silent pass", () => {
  const CASES: Array<[string, string, "gate-check" | "tdd" | "spec-review", string]> = [
    ["gate-check", GATE_HOOK, "gate-check", 'git commit -m "test: more"'],
    ["/tdd", TDD_HOOK, "tdd", 'git commit -m "test: more"'],
    ["PR", PR_HOOK, "spec-review", "gh pr create --fill"],
  ];
  for (const [name, module, skill, command] of CASES) {
    test(`a refusal of the ${name} hook has an empty stdout`, async () => {
      const repo = codeRepo();
      stageNewTest(repo);
      const r = await hook(module, repo, bareTranscript(), command);
      expect({ exit: r.exitCode, stdout: r.stdout }, all(r)).toEqual({ exit: 2, stdout: "" });
      expect(r.stderr, all(r)).toContain("Refusing:");
    });

    test(`a silent pass of the ${name} hook prints nothing`, async () => {
      const repo = codeRepo();
      stageNewTest(repo);
      expectQuiet(await hook(module, repo, evidence(repo, skill), command));
    });
  }
});

// ------------------------------------------------------------ odd text

describe("AC-STE-989.4 — odd text from the command still gives valid JSON", () => {
  test("a folder name with quotes, a line break and a control character", async () => {
    const repo = codeRepo();
    stageNewTest(repo);
    const r = await hook(TDD_HOOK, repo, bareTranscript(), `cd "$D \\"such\\" \n\u0001 folder" && git commit -m x`);
    expect(r.exitCode, all(r)).toBe(1);
    expect(said(r), all(r)).toContain('"such"');
    expect(r.stdout.trimEnd(), all(r)).not.toMatch(/[\u0000-\u001f]/);
  });

  test("a commit message with quotes, a line break and a control character", async () => {
    const { repo, transcript } = run989(["ABC-1"]);
    const r = await hook(TDD_HOOK, repo, transcript, `git commit -m 'fix: "x" \\ \u0001\n\nRefs: ABC-2'`);
    expect(r.exitCode, all(r)).toBe(1);
    expect(said(r), all(r)).toContain("ABC-2");
    expect(r.stdout.trimEnd(), all(r)).not.toMatch(/[\u0000-\u001f]/);
  });
});

// ------------------------------------------------------------ the ticket reminder

let seq = 0;

/** A /tdd Skill call with these args (none: no args at all), answered. */
function tddCall(args?: string): unknown[] {
  const id = `sk-989-${seq++}`;
  const input = { skill: "dev-process-toolkit:tdd", ...(args === undefined ? {} : { args }) };
  return [
    { type: "assistant", timestamp: new Date(Date.now() - 3_600_000).toISOString(), message: { content: [{ type: "tool_use", id, name: "Skill", input }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: false, content: "ok" }] } },
  ];
}

/** The receipt run that makes the /tdd evidence count for `repo`. */
function receipt(repo: string): unknown[] {
  const run = runFrontDoor("tdd", repo, SID);
  if (run.exitCode !== 0) throw new Error(`front door tdd: ${run.stderr}`);
  const id = `bash-989-${seq++}`;
  const command = `bun run "\${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/gate_receipt.ts" tdd "${repo}"`;
  return [
    { type: "assistant", timestamp: new Date().toISOString(), message: { content: [{ type: "tool_use", id, name: "Bash", input: { command } }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: false, content: run.stdout }] } },
  ];
}

/** A checkout with a staged test and a counting /tdd run; one Skill call per entry of `args`. */
function run989(args: Array<string | undefined>): { repo: string; transcript: string } {
  const repo = codeRepo();
  stageNewTest(repo);
  const transcript = writeTranscript([userSays("hello"), ...args.flatMap((a) => tddCall(a)), ...receipt(repo)]);
  return { repo, transcript };
}

async function commit(args: Array<string | undefined>, command: string): Promise<Run> {
  const { repo, transcript } = run989(args);
  return hook(TDD_HOOK, repo, transcript, command);
}

/** Exit 1 with one reminder naming the commit's ticket and the /tdd ticket. */
function expectTicketReminder(r: Run): void {
  expect(r.exitCode, all(r)).toBe(1);
  const text = said(r);
  expect(reminderCount(text), all(r)).toBe(1);
  expect(text, all(r)).toContain("ABC-2");
  expect(text, all(r)).toContain("ABC-1");
  expect(text, all(r)).toContain("hook=pre-commit-tdd-orchestrator");
  expect(r.stderr.trim(), all(r)).toBe(text);
}

const refs = (footer: string): string => `git commit -m "fix: x" -m "${footer}"`;

describe("AC-STE-989.5 — the commit's Refs footer against the /tdd calls", () => {
  for (const args of ["ABC-1", "specs/frs/ABC-1.md", "ABC-1 --resume-at refactor"]) {
    test(`another ticket than the /tdd run for "${args}" is reminded, naming both`, async () => {
      expectTicketReminder(await commit([args], refs("Refs: ABC-2")));
    });
  }

  test("a longer id that starts with the ticket of the /tdd run is another ticket", async () => {
    const r = await commit(["ABC-1"], 'git commit -m "fix: ABC-12 again" -m "Refs: ABC-12"');
    expect(r.exitCode, all(r)).toBe(1);
    expect(said(r), all(r)).toContain("names ABC-12, but the /tdd calls of this session named ABC-1.");
  });

  const QUIET: Array<[string, Array<string | undefined>, string]> = [
    ["the ticket of the /tdd run", ["ABC-1"], refs("Refs: ABC-1")],
    ["a list that holds the ticket of the /tdd run", ["ABC-1"], refs("Refs: ABC-2, ABC-1")],
    ["the ticket of the first of two /tdd runs", ["ABC-1", "ABC-2"], refs("Refs: ABC-1")],
    ["the ticket of the second of two /tdd runs", ["ABC-1", "ABC-2"], refs("Refs: ABC-2")],
    ["a milestone id M36", ["ABC-1"], refs("Refs: M36")],
    ["a milestone id M_fa0afa", ["ABC-1"], refs("Refs: M_fa0afa")],
    ["an id in the subject only", ["ABC-1"], 'git commit -m "fix: ABC-2 again"'],
    ["a /tdd call without args", [undefined], refs("Refs: ABC-2")],
    ["a /tdd call whose args name only a standard", ["read UTF-8 and SHA-256 names"], refs("Refs: ABC-2")],
    // The ticket of the /tdd run stands somewhere else in the message.
    ["the ticket of the /tdd run in a Fixes line", ["ABC-1"], refs("Fixes: ABC-1\nRefs: ABC-2")],
    ["the ticket of the /tdd run in a Closes line", ["ABC-1"], refs("Refs: ABC-9 has the story\nCloses: ABC-1")],
    ["a list that goes on in the next line", ["ABC-1"], refs("Refs: ABC-2,\n  ABC-1")],
    ["the ticket of the /tdd run in the subject", ["ABC-1"], 'git commit -m "fix: ABC-1 again" -m "Refs: ADR-12"'],
    ["a /tdd call whose args name no ticket", ["the parser"], refs("Refs: ABC-2")],
  ];
  for (const [name, args, command] of QUIET) {
    test(`${name} passes silently`, async () => {
      expectQuiet(await commit(args, command));
    });
  }

  test("a commit that passes on a line door and names another ticket gets both reminders in one object", async () => {
    const repo = codeRepo();
    const test_ = "tests/a.test.ts";
    writeAt(repo, test_, readFileSync(join(repo, test_), "utf-8") + "// stronger assertion\n");
    git(repo, "add", test_);
    const transcript = writeTranscript([
      userSays("hello"),
      // No receipt: this call counts as no run here, so the line decides.
      ...tddCall("ABC-1"),
      userSays(`dpt-wiring-change: repo=${repo} ${test_} before=3/3 after=3/3`),
    ]);
    const r = await hook(TDD_HOOK, repo, transcript, refs("Refs: ABC-2"));
    expect(r.exitCode, all(r)).toBe(1);
    const text = said(r);
    expect(reminderCount(text), all(r)).toBe(2);
    expect(text, all(r)).toContain(`wiring: ${test_}`);
    expect(text, all(r)).toContain("ABC-2");
    expect(text, all(r)).toContain("ABC-1");
  });

  test("a commit that passes on the merge door and names another ticket gets both reminders in one object", async () => {
    const repo = codeRepo();
    const test_ = "tests/a.test.ts";
    const body = readFileSync(join(repo, test_), "utf-8");
    git(repo, "checkout", "-q", "-b", "incoming-989");
    writeAt(repo, test_, body + "// theirs\n");
    git(repo, "commit", "-q", "-am", "test: theirs");
    git(repo, "checkout", "-q", "-");
    writeAt(repo, test_, body + "// ours\n");
    git(repo, "commit", "-q", "-am", "test: ours");
    // The merge stops on its conflict (exit 1); the test is resolved by hand.
    spawnSync("git", ["merge", "--no-commit", "--no-ff", "incoming-989"], { cwd: repo });
    writeAt(repo, test_, body + "// ours\n// theirs\n");
    git(repo, "add", test_);
    const gate = runFrontDoor("gate-check", repo, SID);
    const at = new Date().toISOString();
    const block = (type: string, content: unknown) => ({ type, timestamp: at, message: { content: [content] } });
    const transcript = writeTranscript([
      userSays("hello"),
      ...tddCall("ABC-1"),
      block("assistant", { type: "tool_use", id: "sk-gate", name: "Skill", input: { skill: "dev-process-toolkit:gate-check" } }),
      block("user", { type: "tool_result", tool_use_id: "sk-gate", content: "ok" }),
      block("assistant", { type: "tool_use", id: "b-gate", name: "Bash", input: { command: `bun run ${FRONT_DOOR} gate-check "${repo}"` } }),
      block("user", { type: "tool_result", tool_use_id: "b-gate", content: gate.stdout }),
    ]);
    const r = await hook(TDD_HOOK, repo, transcript, refs("Refs: ABC-2"));
    expect(r.exitCode, all(r)).toBe(1);
    const text = said(r);
    expect(reminderCount(text), all(r)).toBe(2);
    expect(text, all(r)).toContain("let this merge commit through");
    // The list of paths that this reminder speaks of.
    expect(text, all(r)).toContain(`  ${test_}: `);
    expect(r.stderr.trim(), all(r)).toBe(text.trim());
    expect(text, all(r)).toContain("names ABC-2");
  });

  test("a refused commit gets the refusal only", async () => {
    const repo = codeRepo();
    stageNewTest(repo);
    const transcript = writeTranscript([userSays("hello"), ...tddCall("ABC-1")]);
    const r = await hook(TDD_HOOK, repo, transcript, refs("Refs: ABC-2"));
    expect({ exit: r.exitCode, stdout: r.stdout }, all(r)).toEqual({ exit: 2, stdout: "" });
    expect(r.stderr, all(r)).not.toContain("ABC-2");
    expect(r.stderr, all(r)).not.toContain("Reminder:");
  });

  test("a spec-only commit that names another ticket passes silently", async () => {
    const repo = codeRepo();
    writeAt(repo, "specs/frs/ABC-2.md", "# a requirement\n");
    git(repo, "add", "specs/frs/ABC-2.md");
    const transcript = writeTranscript([userSays("hello"), ...tddCall("ABC-1")]);
    expectQuiet(await hook(TDD_HOOK, repo, transcript, refs("Refs: ABC-2")));
  });
});

// ------------------------------------------------------------ message forms

const MESSAGE = "fix: x\n\nRefs: ABC-2\n";

/** `cwd` of the hook and the command; msg.txt in the repo names ABC-2. */
type Form = (repo: string, other: string) => { cwd: string; command: string };

async function form(build: Form): Promise<Run> {
  const { repo, transcript } = run989(["ABC-1"]);
  const other = codeRepo();
  writeAt(repo, "msg.txt", MESSAGE);
  const { cwd, command } = build(repo, other);
  // The folder the hook runs in holds a decoy message when it is another one.
  if (cwd === other) writeAt(other, "msg.txt", "fix: x\n\nRefs: ABC-1\n");
  return hook(TDD_HOOK, cwd, transcript, command);
}

const here = (command: string): Form => (repo) => ({ cwd: repo, command });

describe("AC-STE-989.6 — the forms of the commit message", () => {
  const READ: Array<[string, Form]> = [
    ["two -m words", here("git commit -m 'x' -m 'Refs: ABC-2'")],
    ["--message=", here("git commit --message=x --message='Refs: ABC-2'")],
    ["-am", here("git commit -am 'x\n\nRefs: ABC-2'")],
    ["one -m word with line breaks", here("git commit -m 'fix: x\n\nRefs: ABC-2'")],
    ["-F with a file", here("git commit -F msg.txt")],
    ["--file=", here("git commit --file=msg.txt")],
    ["-F behind git -C", (repo, other) => ({ cwd: other, command: `git -C "${repo}" commit -F msg.txt` })],
    ["-F behind cd", (repo, other) => ({ cwd: other, command: `cd "${repo}" && git commit -F msg.txt` })],
  ];
  for (const [name, build] of READ) {
    test(`${name} is read`, async () => {
      expectTicketReminder(await form(build));
    });
  }

  const UNREADABLE: Array<[string, Form]> = [
    ["a variable as the message", here('git commit -m "$MSG"')],
    ["a backtick in single quotes", here("git commit -m 'fix: `x`' -m 'Refs: ABC-2'")],
    ["a heredoc substitution", here("git commit -m \"$(cat <<'EOF'\nfix: x\n\nRefs: ABC-2\nEOF\n)\"")],
    ["no message at all", here("git commit")],
    ["-F from stdin", here("git commit -F -")],
    ["-F with a variable", here('git commit -F "$F"')],
    ["-F with a missing file", here("git commit -F no-such-file.txt")],
    ["-F with a file the command writes first", here("printf 'fix: x\\n\\nRefs: ABC-2\\n' > msg.txt && git commit -F msg.txt")],
  ];
  for (const [name, build] of UNREADABLE) {
    test(`${name} passes silently`, async () => {
      expectQuiet(await form(build));
    });
  }
});

describe("AC-STE-989.5, .6 — commitRefs", () => {
  const dir = mkdtempSync(join(tmpdir(), "dpt-989-refs-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "msg.txt"), "fix: x\n\nRefs: ABC-2\n");
  mkdirSync(join(dir, "folder"));
  spawnSync("mkfifo", [join(dir, "pipe")]);

  const READ: Array<[string, string, string[]]> = [
    ["-m with its text in the same word", "git commit -m'Refs: ABC-2'", ["ABC-2"]],
    ["-sm", "git commit -sm 'Refs: ABC-2'", ["ABC-2"]],
    ["several ids, each once", "git commit -m 'Refs: ABC-2, X9-10, ABC-2'", ["ABC-2", "X9-10"]],
    ["two Refs lines", "git commit -m 'Refs: ABC-2\nRefs: ABC-3'", ["ABC-2", "ABC-3"]],
    ["a ~ in the text", "git commit -m 'about ~5 ms' -m 'Refs: ABC-2'", ["ABC-2"]],
    ["-F after git add", "git add src && git commit -F msg.txt", ["ABC-2"]],
    ["another command before -m", "bun test && git commit -m 'Refs: ABC-2'", ["ABC-2"]],
    ["a path after --", "git commit -m 'Refs: ABC-2' -- -mRefs:ABC-9", ["ABC-2"]],
  ];
  for (const [name, command, ids] of READ) {
    test(`${name} is read`, () => expect(commitRefs(command, dir)).toEqual(ids));
  }

  const NOT_READ: Array<[string, string]> = [
    ["two commits", "git commit -m 'Refs: ABC-2' && git commit -m 'Refs: ABC-3'"],
    ["no commit", "git log -m 'Refs: ABC-2'"],
    ["another git command that writes a commit", "git merge -m 'Refs: ABC-2' side"],
    ["--trailer beside -m", "git commit -m 'Refs: ABC-2' --trailer 'Refs: ABC-3'"],
    ["-C, the message of another commit", "git commit -C HEAD"],
    ["-m and -F together", "git commit -m 'Refs: ABC-3' -F msg.txt"],
    ["a file after another program", "make && git commit -F msg.txt"],
    ["a file after a git command that may write it", "git checkout main && git commit -F msg.txt"],
    ["a file that only a redirect writes", "> msg.txt; git commit -F msg.txt"],
    ["a folder as the file", "git commit -F folder"],
    // Reading a named pipe would wait for a writer.
    ["a named pipe as the file", "git commit -F pipe"],
    ["-m without a value", "git commit -m"],
    ["lower-case letters", "git commit -m 'Refs: abc-2'"],
    ["an id inside a longer word", "git commit -m 'Refs: x_ABC-2 ABC-2b'"],
  ];
  for (const [name, command] of NOT_READ) {
    test(`${name} gives no id`, () => expect(commitRefs(command, dir)).toEqual([]));
  }
});

// ------------------------------------------------------------ a long text

describe("AC-STE-989.1 — a long text is cut in the JSON", () => {
  const LAUNCHER = join(PLUGIN_ROOT, "templates", "hooks", "process", "_launch-blocking.sh");
  const SESSION = join(PLUGIN_ROOT, "templates", "hooks", "_lib", "session.ts");

  /**
   * A hook that gives these reminders on stderr and in the JSON, run by the
   * shipped launcher. It has the name of a shipped one, so its time limit is found.
   */
  async function remindAll(texts: string[]): Promise<Run & { ms: number }> {
    const dir = tempDir("989-long");
    writeAt(dir, "texts.json", JSON.stringify(texts));
    writeAt(
      dir,
      "pre-commit-gate-check.ts",
      `import { readFileSync, writeSync } from "node:fs";
import { collectReminder, endHook } from ${JSON.stringify(SESSION)};
for (const text of JSON.parse(readFileSync(${JSON.stringify(join(dir, "texts.json"))}, "utf-8"))) {
  for (let i = 0; i < text.length; i += 8192) writeSync(2, text.slice(i, i + 8192));
  collectReminder(text);
}
endHook(1);
`,
    );
    const start = performance.now();
    const p = Bun.spawn(["bash", LAUNCHER, "commit", "bun", "run", join(dir, "pre-commit-gate-check.ts")], {
      cwd: dir,
      stdin: Buffer.from("{}"),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    return { exitCode, stdout, stderr, ms: performance.now() - start };
  }

  test("a list of 6,000 paths ends quickly, stderr stays whole, and the reminder after it is kept", async () => {
    const list = Array.from({ length: 6000 }, (_, i) => `  tests/some/folder/file-${i}.test.ts: conflict-resolved\n`).join("");
    const last = "Reminder: the second one.\nRemedy: none.\n";
    const r = await remindAll([list, last]);
    expect(r.exitCode).toBe(1);
    expect(r.ms).toBeLessThan(15_000);
    expect(r.stderr === list + last).toBe(true);
    const text = said(r);
    // The short reminder leaves what it does not need to the list.
    expect(text.length).toBeGreaterThan(3900);
    expect(text.length).toBeLessThan(4100);
    expect(text).toStartWith("  tests/some/folder/file-0.test.ts: conflict-resolved\n");
    const cut = /… and (\d+) more characters, see stderr\nReminder: the second one\.\nRemedy: none\.$/.exec(text);
    expect(cut, text.slice(-200)).not.toBeNull();
    // What is shown and what is missing make up the whole list.
    expect(text.slice(0, cut!.index).length + Number(cut![1])).toBe(list.trimEnd().length);
  });

  test("two long reminders both keep a part", async () => {
    const text = said(await remindAll(["a".repeat(9000), "b".repeat(9000)]));
    expect(text).toMatch(/^a{1000,}… and \d+ more characters, see stderr\nb{1000,}… and \d+ more characters, see stderr$/);
  });

  test("a text of exactly the limit is not cut, and one more character is", async () => {
    expect(said(await remindAll(["a".repeat(4000)]))).toBe("a".repeat(4000));
    expect(said(await remindAll(["a".repeat(4001)]))).toBe(`${"a".repeat(4000)}… and 1 more characters, see stderr`);
  });

  for (const [name, char] of [["a quote", '"'], ["a line break", "\n"], ["a backslash", "\\"], ["an emoji", "😀"]] as const) {
    test(`a cut at ${name} gives valid JSON and no half character`, async () => {
      for (const before of [3999, 3998]) {
        const text = said(await remindAll([`${"a".repeat(before)}${char.repeat(3)}${"b".repeat(100)}`]));
        expect(text).toContain("more characters, see stderr");
        expect(text.isWellFormed()).toBe(true);
      }
    });
  }
});

// ------------------------------------------------------------ the tracker gate

const OPTION = "CLAUDE_PLUGIN_OPTION_TRACKER_WRITE_GATE";
const TRACKER_SESSION = "s-989-tracker";

describe("AC-STE-989.9 — the notes of the tracker write gate", () => {
  const spans: Array<() => void> = [];
  afterAll(() => {
    for (const done of spans.splice(0)) done();
  });

  /** The second repository of a shared Jira project; GK-111 is its own ticket. */
  function world(): string {
    const span = makeSpanFixture("M_GK_85", { repositories: false });
    spans.push(() => span.cleanup());
    declareJira(span.a, FE_TAG);
    declareJira(span.b, BE_TAG);
    boundFr(span.a, "GK-101");
    boundFr(span.b, "GK-111");
    for (const root of [span.a, span.b]) {
      git(root, "init", "-q");
      git(root, "add", "-A");
      git(root, "commit", "-q", "--allow-empty", "-m", "fixture");
    }
    return span.b;
  }

  /** A status change of `key`, the transcript ending in the call's own line. */
  function transition(key: string, option: string, settings: boolean): Promise<Run> {
    const repo = world();
    // Made per call: the teardown after each test removes it.
    const manifest = tempDir("manifest");
    pluginManifest(manifest, "2.87.0");
    if (settings) writeAt(repo, ".claude/settings.json", JSON.stringify({ env: { [OPTION]: "off" } }));
    const tool = "mcp__atlassian__transitionJiraIssue";
    const input = { cloudId: "dpt-smoke.atlassian.net", issueIdOrKey: key, transition: { id: "31" } };
    const id = "toolu_989_gated";
    const transcript = writeTranscript([
      { type: "assistant", sessionId: TRACKER_SESSION, timestamp: new Date().toISOString(), message: { role: "assistant", content: [{ type: "tool_use", id, name: tool, input }] } },
    ]);
    const stdin = JSON.stringify({ session_id: TRACKER_SESSION, transcript_path: transcript, cwd: repo, hook_event_name: "PreToolUse", tool_name: tool, tool_input: input, tool_use_id: id });
    return runBun([TRACKER_HOOK], {
      cwd: repo,
      stdin,
      env: { ...PLAIN, [OPTION]: option, CLAUDE_PLUGIN_ROOT: manifest, CLAUDE_CODE_SESSION_ID: TRACKER_SESSION },
    });
  }

  const NOTES: Array<[string, string, boolean, string]> = [
    ["an unknown value", "maybe", false, "unrecognised tracker_write_gate value"],
    ["an ignored off", "off", true, "tracker_write_gate off ignored"],
    ["a call permitted unchecked", "off", false, "permitted unchecked"],
  ];
  for (const [name, option, settings, words] of NOTES) {
    test(`${name} reaches both readers and the call still exits 0`, async () => {
      const r = await transition("GK-111", option, settings);
      expect(r.exitCode, all(r)).toBe(0);
      expect(r.stderr, all(r)).toContain(words);
      expect(said(r), all(r)).toBe(r.stderr.trim());
    });
  }

  for (const [name, option, settings, words] of NOTES.slice(0, 2)) {
    test(`a refused call with ${name} prints no JSON`, async () => {
      const r = await transition("GK-101", option, settings);
      expect({ exit: r.exitCode, stdout: r.stdout }, all(r)).toEqual({ exit: 2, stdout: "" });
      expect(r.stderr, all(r)).toContain(words);
    });
  }

  test("a permitted call with nothing to note prints nothing", async () => {
    expectQuiet(await transition("GK-111", "enforce", false));
  });
});

// ------------------------------------------------------------ records and docs

const paragraphs = (text: string): string[] => text.split(/\n\s*\n/);

describe("AC-STE-989.7, .8 — the record and the reference", () => {
  const reference = (): string[] => paragraphs(readFileSync(join(PLUGIN_ROOT, "docs", "hooks-reference.md"), "utf-8"));

  test("the FR file records the live check", () => {
    const fr = readSpecFile(join(PLUGIN_ROOT, "..", ".."), "specs/frs", "STE-989.md").body;
    const check = paragraphs(fr).find((p) => p.startsWith("Live check:")) ?? "";
    expect(check).toMatch(/operator saw/);
    expect(check).toMatch(/agent quoted/);
  });

  test("the hooks reference says that the operator and the agent both see a reminder", () => {
    const found = reference().filter((p) => /reminder/i.test(p) && /\boperator\b/i.test(p) && /\bagent\b/i.test(p) && /\bsees?\b/i.test(p));
    expect(found.length, "no paragraph says who sees a reminder").toBeGreaterThan(0);
  });

  test("the hooks reference says that an unread folder gets a reminder and not a refusal", () => {
    const found = reference().filter(
      (p) =>
        /\b(folder|directory)\b/i.test(p) &&
        /(can(?:not|'t| not)|could not) (be )?read/i.test(p) &&
        /reminder/i.test(p) &&
        /\b(not|never) (a )?(refus)/i.test(p),
    );
    expect(found.length, "no paragraph says that such a command is reminded, not refused").toBeGreaterThan(0);
  });
});
