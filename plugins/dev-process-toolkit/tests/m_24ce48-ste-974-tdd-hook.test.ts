// STE-974 (M_24ce48) — the /tdd hook with a failing git, and the merge door.
// AC-STE-974.8, AC-STE-974.9, AC-STE-974.11.

import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { mkdirSync } from "node:fs";

import {
  bareTranscript,
  broken,
  cleanup,
  codeRepo,
  evidence,
  fakeGit,
  git,
  gitSays,
  GIT_WORD,
  HUNG_BOUND_MS,
  runHook,
  SID,
  show,
  skillRecords,
  sleepersGone,
  stageNewTest,
  TDD_HOOK,
  userSays,
  writeAt,
  writeTranscript,
  type Run,
} from "./_m_24ce48_ste974_fixture";
import { runFrontDoor } from "./_gate_receipt_fixture";

setDefaultTimeout(90_000);
afterEach(cleanup);

const COMMIT = "git commit -m x";
const NAMES = "^diff --cached --name-only -z$";
const STATUS = "diff --cached --name-status -M -z";
const BOTH = "^diff --cached --name-(only -z|status -M -z)$";

interface Subject {
  name: string;
  setup: () => { repo: string; transcript: string };
}
const SUBJECTS: Subject[] = [
  {
    name: "a test renamed to a non-test name",
    setup: () => {
      const repo = codeRepo();
      mkdirSync(join(repo, "lib"));
      git(repo, "mv", "tests/a.test.ts", "lib/a_old.ts");
      return { repo, transcript: bareTranscript() };
    },
  },
  {
    name: "a deleted test with a red-before line",
    setup: () => {
      const repo = codeRepo();
      git(repo, "rm", "-q", "tests/a.test.ts");
      return { repo, transcript: writeTranscript([userSays(`dpt-red-before-proof: repo=${repo} tests/a.test.ts`)]) };
    },
  },
];

function expectReminder(r: Run): void {
  expect({ exit: r.exitCode, reminder: r.stderr.includes("Reminder:"), namesGit: GIT_WORD.test(r.stderr) }, show(r)).toEqual({
    exit: 1,
    reminder: true,
    namesGit: true,
  });
}

describe("AC-STE-974.8 — a failed staged read gives the reminder", () => {
  for (const s of SUBJECTS) {
    test(`CONTROL healthy git: ${s.name} is refused`, async () => {
      const { repo, transcript } = s.setup();
      const r = await runHook(TDD_HOOK, repo, transcript, COMMIT, fakeGit().env);
      expect(r.exitCode, show(r)).toBe(2);
    });

    for (const [read, match] of [["the names read", NAMES], ["the status read", STATUS], ["both reads", BOTH]] as const) {
      test.each([["killed"], ["exit127"]] as const)(`${s.name}: ${read} %s`, async (failure) => {
        const { repo, transcript } = s.setup();
        const b = broken(failure, match);
        const r = await runHook(TDD_HOOK, repo, transcript, COMMIT, b.env);
        expect(b.fake!.calls().some((c) => new RegExp(match).test(c)), b.fake!.calls().join("\n")).toBe(true);
        expectReminder(r);
      });
    }

    test.each([["cannot-start"], ["missing"]] as const)(`${s.name}: git %s`, async (failure) => {
      const { repo, transcript } = s.setup();
      expectReminder(await runHook(TDD_HOOK, repo, transcript, COMMIT, broken(failure).env));
    });
  }

  test.each([
    ["nothing staged", (_: string) => {}],
    ["nothing renamed", (repo: string) => {
      writeAt(repo, "src/app.ts", "export const app = 9;\n");
      git(repo, "add", "-A");
    }],
  ])("CONTROL healthy git, %s: no reminder", async (_n, stage) => {
    const repo = codeRepo();
    stage(repo);
    const fake = fakeGit();
    const r = await runHook(TDD_HOOK, repo, bareTranscript(), COMMIT, fake.env);
    expect({ exit: r.exitCode, stderr: r.stderr }).toEqual({ exit: 0, stderr: "" });
    expect(fake.calls().length).toBeGreaterThan(0);
  });
});

const LATER = "git-path";

describe("AC-STE-974.9 — a timed-out git call asks for a /tdd receipt", () => {
  function staged(): string {
    const repo = codeRepo();
    stageNewTest(repo);
    return repo;
  }

  test("CONTROL healthy git: refused without evidence, and both calls exist", async () => {
    const fake = fakeGit();
    const r = await runHook(TDD_HOOK, staged(), bareTranscript(), COMMIT, fake.env);
    expect(r.exitCode, show(r)).toBe(2);
    for (const match of [NAMES, LATER]) expect(fake.calls().some((c) => new RegExp(match).test(c)), match).toBe(true);
  });

  test("CONTROL healthy git: a receipt passes, and in an unmanaged checkout the Skill call alone passes", async () => {
    const repo = staged();
    const ok = await runHook(TDD_HOOK, repo, evidence(repo, "tdd"), COMMIT, fakeGit().env);
    expect(ok.exitCode, show(ok)).toBe(0);
    const bare = staged();
    writeAt(bare, "CLAUDE.md", "# Unmanaged\n");
    git(bare, "add", "CLAUDE.md");
    const unmanaged = await runHook(TDD_HOOK, bare, writeTranscript(skillRecords("tdd")), COMMIT, fakeGit().env);
    expect(unmanaged.exitCode, show(unmanaged)).toBe(0);
  });

  for (const [when, match] of [["the staged read", NAMES], ["a later call", LATER]] as const) {
    function expectPassed(r: Run): void {
      expect({ passed: r.exitCode === 0 || r.exitCode === 1, refuses: r.stderr.includes("Refusing:") }, show(r)).toEqual({ passed: true, refuses: false });
      expect(r.ms).toBeLessThan(HUNG_BOUND_MS);
    }
    function expectTimeoutRefusal(r: Run): void {
      expect(r.exitCode, show(r)).toBe(2);
      expect(gitSays(r.stderr, /longer than/i), show(r)).toBe(true);
      expect(r.stderr, show(r)).toMatch(/\b(3 ?s\b|3 seconds|3000 ?ms)/i);
      expect(r.stderr, show(r)).toMatch(/retry|again/i);
      expect(r.ms).toBeLessThan(HUNG_BOUND_MS);
    }

    test(`${when} times out, a receipt vouches for this checkout: passes`, async () => {
      const repo = staged();
      const transcript = evidence(repo, "tdd");
      const b = broken("timeout", match);
      expectPassed(await runHook(TDD_HOOK, repo, transcript, COMMIT, b.env));
      expect(b.fake!.sleepers().length).toBeGreaterThan(0);
      expect(await sleepersGone(b.fake!)).toBe(true);
    });

    test(`${when} times out, no receipt: refused with the limit and a retry`, async () => {
      const b = broken("timeout", match);
      expectTimeoutRefusal(await runHook(TDD_HOOK, staged(), bareTranscript(), COMMIT, b.env));
      expect(await sleepersGone(b.fake!)).toBe(true);
    });

    test(`${when} times out, only a receipt for another checkout: refused`, async () => {
      const other = codeRepo();
      const transcript = evidence(other, "tdd");
      expectTimeoutRefusal(await runHook(TDD_HOOK, staged(), transcript, COMMIT, broken("timeout", match).env));
    });

    test(`${when} times out in an unmanaged checkout: the Skill call alone counts`, async () => {
      const repo = staged();
      writeAt(repo, "CLAUDE.md", "# Unmanaged\n");
      git(repo, "add", "CLAUDE.md");
      expectPassed(await runHook(TDD_HOOK, repo, writeTranscript(skillRecords("tdd")), COMMIT, broken("timeout", match).env));
    });
  }
});

/** A resolved merge with a gate receipt naming the staged tree: the door permits it. */
function mergeRepo(): { repo: string; transcript: string } {
  const repo = codeRepo();
  git(repo, "checkout", "-q", "-b", "feature");
  writeAt(repo, "tests/k.test.ts", "// k feature\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "feature");
  git(repo, "checkout", "-q", "main");
  writeAt(repo, "tests/k.test.ts", "// k main\n");
  writeAt(repo, "tests/in.test.ts", "// shipped by main\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "main");
  git(repo, "checkout", "-q", "feature");
  try {
    git(repo, "merge", "--no-ff", "--no-commit", "main");
  } catch {
    /* the conflict is the point */
  }
  writeAt(repo, "tests/k.test.ts", "// k resolved by hand\n");
  git(repo, "add", "tests/k.test.ts");
  const minted = runFrontDoor("gate-check", repo, SID);
  if (minted.exitCode !== 0) throw new Error(minted.stderr);
  const transcript = writeTranscript([
    ...skillRecords("gate-check"),
    { type: "assistant", timestamp: new Date().toISOString(), message: { content: [{ type: "tool_use", id: "b1", name: "Bash", input: { command: `bun run "\${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/gate_receipt.ts" gate-check .` } }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "b1", is_error: false, content: minted.stdout }] } },
  ]);
  return { repo, transcript };
}

const STAGED_READ = new RegExp(BOTH);

describe("AC-STE-974.11 — the merge door with git failing from any call on", () => {
  test.each([["exit127"], ["killed"]] as const)(
    "%s: every repeat of a permitted run exits 2, or 1 when the staged read fails first",
    async (mode) => {
      const { repo, transcript } = mergeRepo();
      const recorder = fakeGit();
      const permitted = await runHook(TDD_HOOK, repo, transcript, COMMIT, recorder.env);
      expect(permitted.exitCode, show(permitted)).toBe(1);
      expect(permitted.stderr, show(permitted)).toContain("on a gate receipt for tree");
      const recorded = recorder.calls();
      expect(recorded.length).toBeGreaterThan(3);

      const got: string[] = [];
      const want: string[] = [];
      for (let i = 0; i < recorded.length; i++) {
        const fake = fakeGit({ mode, from: i + 1 });
        const r = await runHook(TDD_HOOK, repo, transcript, COMMIT, fake.env);
        const label = `from call ${i + 1} (${recorded[i]!.slice(0, 60)})`;
        got.push(`${label}: exit ${r.exitCode}`);
        want.push(`${label}: exit ${STAGED_READ.test(recorded[i]!) ? 1 : 2}`);
      }
      expect(got).toEqual(want);
    },
    240_000,
  );
});
