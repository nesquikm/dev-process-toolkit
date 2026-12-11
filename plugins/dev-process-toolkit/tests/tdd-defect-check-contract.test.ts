// STE-918 and STE-939 (also STE-738): the defect check's orchestration prose. Covers AC-STE-738.4,
// AC-STE-738.11, AC-STE-918.1 and AC-STE-939.9.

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

// Amended by AC-STE-939.9 (M_f406bd): the stranded-plant rule moved into `defect_check.ts sweep`; the
// skill now states the helper call and its exit codes, and the behavior is pinned in
// tests/m_f406bd-ste-939-defect-check-helper.test.ts. Negative control: the retired three-bullet wording
// (copy the backup back by hand) must be absent, so the rule cannot live in both places.
describe("/tdd — the stranded-plant check restores only a recorded plant", () => {
  test("a file byte-equal to a recorded plant is restored (exit 3)", () => {
    expect(read(TDD)).toContain("- **On exit 3** — the helper restored a plant left in place.");
  });

  test("a file equal to neither the backup nor a plant is kept, shown and asked about (exit 4)", () => {
    expect(read(TDD)).toContain(
      "- **On exit 4** — a file equal to neither the backup nor a recorded plant: it changed after the plant, by the implementer or, after a crash, by the operator. A difference alone cannot tell a plant from later work, so the helper restored nothing there and kept the directory.",
    );
  });

  test("the directory is removed when the restore held", () => {
    expect(read(TDD)).toContain("removes the directory of every AC it left clean");
  });

  test("the start-of-run sweep covers every leftover directory, whichever FR it came from", () => {
    expect(read(TDD)).toContain("every AC directory already under `<git-dir>/dpt-defect-check/`, whichever FR it came from");
    expect(read(TDD)).toContain("defect_check.ts\" sweep`");
  });

  // Amended by AC-STE-939.9 (M_f406bd). Kills: the old by-hand rule left beside the helper call.
  test("NEGATIVE CONTROL: the retired by-hand bullets are gone", () => {
    expect(read(TDD)).not.toContain("**Byte-equal to a recorded plant** — a plant left in place. Copy the backup back");
    expect(read(TDD)).not.toContain("**Equal to the backup** — the restore held. Remove the AC's directory.");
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

  // Amended by AC-STE-940.7 (M_f406bd): the backup sentence now takes the paths from `defect_check.ts path`
  // (`backup=`, `plant1=`, `plant2=`) instead of spelling the layout by hand. Negative control: the old
  // by-hand wording left in place fails the `not.toContain` below.
  test("the agent records each plant before applying it", () => {
    const a = read(IMPLEMENTER_AGENT);
    expect(a).toContain("before applying each plant write the planted version to its `plant1=` / `plant2=` path");
    expect(a).not.toContain("write the planted version beside it as `<path>.plant1` / `<path>.plant2`");
  });

  // A bare `perl -e 'alarm …; exec …'` signals only the shell and leaves a
  // hung runner spinning; the fallback must end the whole process group.
  // Amended by STE-917 (round 2): the fallback now runs the runner in a group of its own,
  // TERMs that group and KILLs it after a 5 s grace (docs/tdd-fork-test-runs.md).
  test("the skill's perl fallback ends the whole process group", () => {
    expect(read(IMPLEMENTER_SKILL)).toContain(`$p=fork; if(!$p){setpgrp; exec @ARGV or exit 127} $SIG{ALRM}=sub{kill "TERM",-$p;`);
  });

  test("the agent's perl fallback ends the whole process group", () => {
    expect(read(IMPLEMENTER_AGENT)).toContain(`$p=fork; if(!$p){setpgrp; exec @ARGV or exit 127} $SIG{ALRM}=sub{kill "TERM",-$p;`);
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

// STE-918 (supersedes the STE-897 removal rows): Python reuses cached bytecode
// when a source file's size and the second of its last change match, so a
// same-size plant copied in within the second after a run can execute the old
// body. The defect check points Python's cache at an empty prefix outside the
// source tree, with writing off, so no stale copy is read and nothing is
// deleted: the per-copy `rm` of `__pycache__/<stem>.*.pyc` is gone everywhere.
describe("the implementer's defect check — compiled-output caches (A18, STE-918)", () => {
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
  const EXPORT_LINE =
    'export PYTHONDONTWRITEBYTECODE=1 PYTHONPYCACHEPREFIX="<git-dir>/dpt-defect-check/<AC-id>/pycache"';
  // An `rm` whose operands (up to the end of its command) name a `.pyc`.
  const RM_OF_PYC = /\brm\b[^;&|'`\n]*\.pyc/;
  const REMOVAL_PATTERN = "__pycache__/<stem>.*.pyc";

  test("AC-STE-918.1: the skill's step 5 contains the export line verbatim", () => {
    expect(skillStep5()).toContain(EXPORT_LINE);
  });

  test("AC-STE-918.1: the skill's step 5 contains no rm of a .pyc", () => {
    expect(skillStep5()).not.toMatch(RM_OF_PYC);
  });

  test("AC-STE-918.1: the skill's step 5 drops the __pycache__/<stem>.*.pyc pattern", () => {
    expect(skillStep5()).not.toContain(REMOVAL_PATTERN);
  });

  test("AC-STE-918.1: the agent's step 6 contains the export line verbatim", () => {
    expect(agentStep6()).toContain(EXPORT_LINE);
  });

  test("AC-STE-918.1: the agent's step 6 contains no rm of a .pyc", () => {
    expect(agentStep6()).not.toMatch(RM_OF_PYC);
  });

  test("AC-STE-918.1: the agent's step 6 drops the __pycache__/<stem>.*.pyc pattern", () => {
    expect(agentStep6()).not.toContain(REMOVAL_PATTERN);
  });
});
