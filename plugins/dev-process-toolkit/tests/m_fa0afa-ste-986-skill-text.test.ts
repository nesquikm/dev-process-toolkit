import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as state from "../adapters/_shared/src/tdd_retry_state";
import {
  newRetryBudget,
  recordAuditRoundFailure,
  recordTddFailure,
} from "../adapters/_shared/src/tdd_retry_state";

// STE-986 — the /tdd skill text for continuing a fork that stops at its turn
// limit, and the most turns a role can use.

const ROOT = join(import.meta.dir, "..");
const SKILL = readFileSync(join(ROOT, "skills/tdd/SKILL.md"), "utf8");

/** A `##` / `###` section: its heading line up to the next heading of its level or above. */
function section(heading: RegExp): string {
  const lines = SKILL.split("\n");
  const start = lines.findIndex((l) => /^##+ /.test(l) && heading.test(l));
  if (start < 0) throw new Error(`no heading ${heading} in skills/tdd/SKILL.md`);
  const level = lines[start]!.indexOf(" ");
  const end = lines.findIndex(
    (l, i) => i > start && /^##+ /.test(l) && l.indexOf(" ") <= level,
  );
  return lines.slice(start, end < 0 ? undefined : end).join("\n");
}

function line(needle: RegExp): string {
  const found = SKILL.split("\n").find((l) => needle.test(l));
  if (!found) throw new Error(`no line ${needle} in skills/tdd/SKILL.md`);
  return found;
}

const modeE = () => line(/^- \*\*\(E\)/);

describe("AC-STE-986.1 — the skill continues a stopped fork", () => {
  test("regression: the mode E rule continues the fork through SendMessage before counting a failure", () => {
    expect(modeE()).toMatch(/continu[^\n]*SendMessage|SendMessage[^\n]*continu/i);
  });

  test("at most 2 times per role, per criterion for the implementer, over the whole run", () => {
    expect(SKILL).toMatch(/at most (2|two) (times|continuations)/i);
    expect(SKILL).toMatch(/per criterion for the implementer/i);
    expect(SKILL).toMatch(/new fork (doesn't|does not) reset/i);
  });

  test("a continuation uses no semantic and no format attempt", () => {
    expect(SKILL).toMatch(/A continuation uses no semantic and no format attempt\./);
  });

  test("says how the stop looks, so mode E is told from mode D", () => {
    expect(modeE()).toContain("NOTE: this agent stopped at its 12-turn limit before finishing");
  });

  test("the send returns at once: wait for the fork's next stop message, start nothing else", () => {
    const budget = section(/^## Retry budget/);
    expect(budget).toContain("The send returns at once. Wait for the fork's next stop message; that is the answer. Start nothing else for this FR until then.");
  });

  test("a SendMessage tool that isn't loaded is loaded first, and is no refused send", () => {
    expect(section(/^## Retry budget/)).toMatch(/load[^.]*first[^.]*\. A tool that isn't loaded is not a refused send\./i);
  });

  test("the implementer's own page counts a reported failure as mode B only", () => {
    const agent = readFileSync(join(ROOT, "agents/tdd-implementer.md"), "utf8");
    expect(agent).not.toMatch(/mode-E/);
    expect(agent).toMatch(/turn limit[^.;]*continue/i);
  });

  test("decides with recordTurnLimit", () => {
    expect(SKILL).toContain("recordTurnLimit(");
  });
});

describe("AC-STE-986.2 — the fixed message", () => {
  test("the skill carries the pinned text", () => {
    const message = (state as any).CONTINUATION_MESSAGE as string | undefined;
    expect(typeof message).toBe("string");
    expect(SKILL).toContain(message!);
  });
});

describe("AC-STE-986.3 — the id comes from the context only", () => {
  test("by the id its start or stop message shows", () => {
    expect(SKILL).toMatch(/id that its (own )?start or stop message shows/i);
  });

  test("never searched for on disk or in a list of agents", () => {
    expect(SKILL).toMatch(/never search(es)? the disk or (a|the) list of agents/i);
  });
});

describe("AC-STE-986.4 — when it can't be continued", () => {
  test("a missing id or a refused send is recorded as mode E", () => {
    expect(SKILL).toMatch(/send is refused/i);
    expect(SKILL).toContain("reachable");
  });

  test("a count lost from the context counts as used up", () => {
    expect(SKILL).toMatch(/count[^.\n]*no longer in (the )?context[^.\n]*both count as used/i);
  });
});

describe("AC-STE-986.6 — files an earlier test writer left", () => {
  test("a new test writer may start over them, with no earlier halt", () => {
    const red = section(/Stage RED/);
    expect(red).toMatch(/new test[- ]writer may (start|write) over/i);
    expect(red).toMatch(/no halt comes earlier/i);
  });
});

describe("AC-STE-986.7 — the stranded-plant check around a continuation", () => {
  for (const [name, text] of [
    ["the Stage GREEN rule", () => line(/^\*\*Check for a stranded plant/)],
    ["the Rules bullet", () => line(/^- Do NOT start the next AC/)],
  ] as const) {
    test(`${name} skips it only before a continuation and runs it after the last stop`, () => {
      const rule = text();
      expect(rule).toMatch(/only (right |just )?before a continuation/i);
      expect(rule).toMatch(/last stop/i);
      expect(rule).toMatch(/refused/i);
      expect(rule).toMatch(/new fork/i);
      expect(rule).toMatch(/next (criterion|AC)/i);
      expect(rule).toMatch(/(every|any) halt/i);
    });
  }
});

describe("AC-STE-986.8 — the audit fork", () => {
  test("follows the same rules under the key spec-reviewer, outside the audit-round budget", () => {
    const audit = section(/Stage AUDIT/);
    expect(audit).toMatch(/continu/i);
    expect(audit).toContain("`spec-reviewer`");
    expect(audit).toMatch(/"What counts"/);
    expect(audit).toMatch(/(neither|no continuation)[^.\n]*audit-round/i);
  });
});

describe("AC-STE-986.9 — what counts after a continuation", () => {
  test("only the answer to the continuation is parsed, never the partial text", () => {
    expect(SKILL).toMatch(/only the answer to the continuation is parsed/i);
    expect(SKILL).toMatch(/never the partial text/i);
  });

  test("the orchestrator still re-runs the test command after status ok", () => {
    expect(SKILL).toMatch(/After `status: ok`, still re-run the test command yourself\. It must fail for the test-writer, and pass for the implementer and the refactorer\./);
  });

  test("the audit fork's block is the only evidence", () => {
    expect(section(/Stage AUDIT/)).toMatch(/block is the only evidence/i);
  });
});

describe("AC-STE-986.10 — the record before the first test writer", () => {
  const STATED = 'git -C "<that checkout root>" -c core.quotePath=false status --porcelain --untracked-files=all';

  test("Stage RED and the halt path state the same command, on the checkout root", () => {
    expect(section(/Stage RED/)).toContain(`\`${STATED}\``);
    expect(section(/Halt path/)).toContain(`\`${STATED}\``);
  });

  test("the halt path drops the quotes git puts around a name with a space", () => {
    expect(section(/Halt path/)).toMatch(/drop the quotes[^.]*space/i);
  });

  test("the stated command, run in a subfolder, sees new files in an already untracked folder by their path from the root", () => {
    const stated = section(/Stage RED/).match(/`(git -C "<that checkout root>"[^`\n]*)`/);
    expect(stated?.[1]).toBe(STATED);
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
    );
    const dir = mkdtempSync(join(tmpdir(), "ste-986-"));
    const run = (cmd: string, cwd = dir) => {
      const r = Bun.spawnSync(["sh", "-c", cmd], { cwd, env, timeout: 10_000 });
      if (r.exitCode !== 0) throw new Error(`${cmd}: exit ${r.exitCode} ${r.stderr}`);
      return r.stdout.toString().split("\n").filter(Boolean);
    };
    try {
      run("git init -q");
      const sub = join(dir, "untracked");
      mkdirSync(sub);
      writeFileSync(join(sub, "old.test.ts"), "old\n");
      const command = STATED.replace("<that checkout root>", dir);
      const before = run(command, sub);
      for (const name of ["new.test.ts", "prüfung.test.ts", "with space.test.ts"]) writeFileSync(join(sub, name), "new\n");
      const added = run(command, sub).filter((l) => !before.includes(l)).map((l) => l.slice(3).normalize("NFC"));
      expect(added.sort()).toEqual(['"untracked/with space.test.ts"', "untracked/new.test.ts", "untracked/prüfung.test.ts"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the halt path passes leftFiles to the report", () => {
    expect(section(/Halt path/)).toContain("leftFiles");
  });
});

// The caps, measured from tdd_retry_state.ts.
function cap(step: () => string, while_: string): number {
  let n = 0;
  while (step() === while_) {
    n++;
    if (n > 20) throw new Error("no cap reached in 20 steps");
  }
  return n;
}

function turns(role: string): number {
  const agent = readFileSync(join(ROOT, `agents/tdd-${role}.md`), "utf8");
  const found = agent.match(/^maxTurns: (\d+)$/m);
  if (!found) throw new Error(`no maxTurns for ${role}`);
  return Number(found[1]);
}

/** Runs and turns of one key: first pass, and with the audit's retry round. */
function maxima(role: "test-writer" | "implementer" | "refactorer" | "spec-reviewer") {
  const b = newRetryBudget();
  const key = { role, ac: "AC.1" };
  const semanticRetries = cap(() => recordTddFailure(b, key, "B").decision, "retry");
  const formatRetries = cap(() => recordTddFailure(b, key, "D").decision, "retry");
  const continuations = cap(
    () => (state as any).recordTurnLimit(b, { role: "test-writer" }, { reachable: true }).decision,
    "continue",
  );
  const auditRounds = cap(() => recordAuditRoundFailure(b).decision, "retry");
  const runs = 1 + semanticRetries + formatRetries + continuations;
  const auditRuns = runs + (role === "refactorer" ? 0 : auditRounds);
  return { perRun: turns(role), runs, total: runs * turns(role), auditRuns, auditTotal: auditRuns * turns(role) };
}

describe("AC-STE-986.13 — the most turns a role can use", () => {
  const FR_TABLE = {
    "test-writer": { perRun: 12, runs: 5, total: 60, auditRuns: 6, auditTotal: 72 },
    implementer: { perRun: 12, runs: 5, total: 60, auditRuns: 6, auditTotal: 72 },
    refactorer: { perRun: 8, runs: 5, total: 40, auditRuns: 5, auditTotal: 40 },
    "spec-reviewer": { perRun: 8, runs: 5, total: 40, auditRuns: 6, auditTotal: 48 },
  } as const;

  for (const role of ["test-writer", "implementer", "refactorer", "spec-reviewer"] as const) {
    test(`the caps and maxTurns give the FR's figures for ${role}`, () => {
      expect(maxima(role)).toEqual(FR_TABLE[role]);
    });

    test(`the skill's table states them for ${role}`, () => {
      const m = maxima(role);
      const row = line(new RegExp(`^\\|[^|]*\\b${role}\\b[^|]*\\|\\s*${m.perRun}\\s*\\|`));
      expect(row).toContain(`${m.runs} runs, ${m.total}`);
      expect(row).toContain(
        m.auditRuns === m.runs ? "the same" : `${m.auditRuns} runs, ${m.auditTotal}`,
      );
    });
  }
});
