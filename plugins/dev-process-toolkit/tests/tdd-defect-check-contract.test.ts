import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The defect check's orchestration lives in prose the model follows: the
// stranded-plant rule, the success report, the resume points and the
// implementer's plant procedure. Each sentence below is one a regression would
// quietly drop, so each is pinned on the surface that owns it. Literal
// substrings, not paraphrase: the point is that the rule is still stated.

const PLUGIN = join(import.meta.dir, "..");
const read = (rel: string) => readFileSync(join(PLUGIN, rel), "utf8");

const TDD = "skills/tdd/SKILL.md";
const IMPLEMENTER_SKILL = "skills/tdd-implement/SKILL.md";
const IMPLEMENTER_AGENT = "agents/tdd-implementer.md";
// AC-STE-738.4: skills/implement/SKILL.md stays at main's bytes, so the
// /implement half of this contract is pinned on the reference doc it moved to.
const IMPLEMENT = "docs/implement-reference.md";

describe("/tdd — the stranded-plant check restores only a recorded plant", () => {
  test("a file byte-equal to a recorded plant is restored", () => {
    expect(read(TDD)).toContain("**Byte-equal to a recorded plant** — a plant left in place. Copy the backup back");
  });

  test("a file equal to neither the backup nor a plant is kept, shown and asked about", () => {
    expect(read(TDD)).toContain(
      "**Equal to neither** — the file changed after the plant, by the implementer or, after a crash, by the operator. A difference alone cannot tell a plant from later work, so restore nothing",
    );
  });

  test("the directory is removed when the restore held", () => {
    expect(read(TDD)).toContain("**Equal to the backup** — the restore held. Remove the AC's directory.");
  });

  test("the start-of-run sweep covers every leftover directory, whichever FR it came from", () => {
    expect(read(TDD)).toContain("over every AC directory already under `<git-dir>/dpt-defect-check/`, whichever FR it came from");
  });
});

describe("/tdd — the success report", () => {
  test("its unverified list says only one test per AC is checked", () => {
    expect(read(TDD)).toContain("**Unverified tests (the defect check covers one test per AC)**");
  });

  test("any `ok` line other than `red at` is unverified", () => {
    expect(read(TDD)).toContain("every AC whose `ok` block carries any line other than `defect check: … → red at …`");
  });

  test("every restore and kept backup is reported, whichever AC it belongs to", () => {
    expect(read(TDD)).toContain(
      "A last list, **Backups**, names every restore and every kept backup the stranded-plant check produced in this run, the start-of-run sweep included",
    );
  });
});

describe("/tdd — resume points after a halt", () => {
  test("a refactorer halt resumes at refactor", () => {
    expect(read(TDD)).toContain("- **`refactor`** (a refactorer halt");
  });

  // AC-STE-738.11 widens the `audit` point to every spec-reviewer halt; the
  // wording is pinned in tests/tdd-orchestrator-halt.test.ts.
  test("a spec-gap halt resumes at audit", () => {
    const audit = read(TDD).split("\n").find((l) => l.startsWith("- **`audit`** ("));
    expect(audit ?? "").toMatch(/spec-gap|spec-reviewer halt/);
  });

  test("the per-AC isolation names the defect check as its one exception", () => {
    expect(read(TDD)).toContain("The defect check's read of the AC's test file, above, is its one exception.");
  });
});

describe("the implementer's plant procedure", () => {
  test("the skill records each plant before applying it", () => {
    expect(read(IMPLEMENTER_SKILL)).toContain("**Record each plant before applying it**");
  });

  test("the agent records each plant before applying it", () => {
    expect(read(IMPLEMENTER_AGENT)).toContain(
      "before applying each plant write the planted version beside it as `<path>.plant1` / `<path>.plant2`",
    );
  });

  // A bare `perl -e 'alarm …; exec …'` signals only the shell and leaves a
  // hung runner spinning; the fallback must end the whole process group.
  test("the skill's perl fallback ends the whole process group", () => {
    expect(read(IMPLEMENTER_SKILL)).toContain(`$SIG{ALRM}=sub{kill "TERM",-$$}; setpgrp; alarm shift; system @ARGV`);
  });

  test("the agent's perl fallback ends the whole process group", () => {
    expect(read(IMPLEMENTER_AGENT)).toContain(`$SIG{ALRM}=sub{kill "TERM",-$$}; setpgrp; alarm shift; system @ARGV`);
  });

  test("two GREEN plants are the only verdict row", () => {
    expect(read(IMPLEMENTER_SKILL)).toContain("| GREEN | GREEN | `failed` | `defect check: <plant 1>; <plant 2> → still GREEN` |");
  });
});

describe("/implement — what it carries from /tdd and the e2e hook", () => {
  test("a none-needed empty run reaches follow_ups through advisories", () => {
    expect(read(IMPLEMENT)).toMatch(/it lands in the outcome's `advisories`, [^\n]*`follow_ups`/);
  });

  test("--resume-at is refused outside a single FR", () => {
    expect(read(IMPLEMENT)).toContain("with `M<N>`, `next` or `all` it refuses");
  });
});

// STE-897: Python reuses cached bytecode when a source file's size and the
// second of its last change match, so a same-size plant copied in within the
// second after a run can execute the old body. The defect check stops Python
// writing bytecode and drops the planted file's cached copy after every copy
// into place, the trap's restore included.
describe("the implementer's defect check — compiled-output caches (STE-897)", () => {
  // Step 5 of the skill: from its heading to step 6.
  const skillStep5 = () => {
    const text = read(IMPLEMENTER_SKILL);
    const start = text.indexOf("5. **Defect check**");
    const end = text.indexOf("6. **Emit**", start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    return text.slice(start, end);
  };
  // Step 6 of the agent: one numbered item, up to step 7.
  const agentStep6 = () => {
    const text = read(IMPLEMENTER_AGENT);
    const start = text.indexOf("6. **Defect check.**");
    const end = text.indexOf("\n7. ", start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    return text.slice(start, end);
  };
  const TRAP_WITH_REMOVAL = /trap '[^'\n]*__pycache__\/<stem>\.\*\.pyc[^'\n]*' EXIT/;

  test("AC-STE-897.1: the skill exports PYTHONDONTWRITEBYTECODE=1 inside the check's bash -c", () => {
    expect(skillStep5()).toContain("export PYTHONDONTWRITEBYTECODE=1");
  });

  test("AC-STE-897.2: the skill removes the planted file's __pycache__/<stem>.*.pyc after every copy into place", () => {
    const step = skillStep5();
    expect(step).toContain("__pycache__/<stem>.*.pyc");
    expect(step).toContain("after every copy into place");
  });

  test("AC-STE-897.2: the skill's trap … EXIT text includes the removal", () => {
    expect(skillStep5()).toMatch(TRAP_WITH_REMOVAL);
  });

  test("AC-STE-897.3: the agent exports PYTHONDONTWRITEBYTECODE=1", () => {
    expect(agentStep6()).toContain("export PYTHONDONTWRITEBYTECODE=1");
  });

  test("AC-STE-897.3: the agent removes __pycache__/<stem>.*.pyc after the Regression git show undo plant", () => {
    const step = agentStep6();
    const start = step.indexOf("When the AC's body begins `Regression:`");
    const end = step.indexOf("The line always names the undo first", start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const regression = step.slice(start, end);
    expect(regression).toContain("git show");
    expect(regression).toContain("__pycache__/<stem>.*.pyc");
  });

  test("AC-STE-897.3: the agent's trap clause includes the removal", () => {
    expect(agentStep6()).toMatch(TRAP_WITH_REMOVAL);
  });

  // Fix round 1: AC-STE-897.4 — the agent's general rule is pinned as the skill's is.
  test("AC-STE-897.3: the agent removes __pycache__/<stem>.*.pyc after every copy into place", () => {
    expect(agentStep6()).toMatch(/after every copy into place[^.]*__pycache__\/<stem>\.\*\.pyc/);
  });
});
