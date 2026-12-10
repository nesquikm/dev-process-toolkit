// dpt#160 item 6: a review fix made in round 1 can itself regress, most often
// on a concurrency or ordering path no test covers, and a fix made after
// round 2 had no defined review at all. /implement Phase 3 now (a) snapshots
// the tree before each round's fixes, (b) hands round 2 the round-1 fix diff
// with a required list of the concurrency and ordering paths it touches, and
// (c) after round-2 fixes runs one narrow pass over that fix diff only, which
// passes or escalates and never opens a third fix round.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { STE_920_INSERTIONS, undoSte920 } from "./_m_5f3c43_ste738_implement_admissions";

const PLUGIN = join(import.meta.dir, "..");
const SKILL = readFileSync(join(PLUGIN, "skills/implement/SKILL.md"), "utf8");
const REF = readFileSync(join(PLUGIN, "docs/implement-reference.md"), "utf8");

const PHASE3 = (() => {
  const start = SKILL.indexOf("### Stage B — Two-Pass Review");
  const end = SKILL.indexOf("**Spec conflict.**", start);
  return start >= 0 && end > start ? SKILL.slice(start, end) : "";
})();

const SECTION = "Concurrency and ordering paths this fix touches";

const RECIPE = `i="$(git rev-parse --absolute-git-dir)/dpt-fix-index"; rm -f "$i"; { ! git rev-parse -q --verify HEAD >/dev/null || GIT_INDEX_FILE="$i" git read-tree HEAD; } && GIT_INDEX_FILE="$i" git add -A && GIT_INDEX_FILE="$i" git write-tree; rm -f "$i"`;

// AC-STE-920.1: the skill sits at its NFR-1 line cap, so the pass is an inline
// bold item inside the Decision line, not a `###` section. The pass is the
// text from that anchor to the end of its line.
const PASS_ANCHOR = "**Fix-diff pass (after round-2 fixes).**";
const PASS = (() => {
  const start = PHASE3.indexOf(PASS_ANCHOR);
  if (start < 0) return "";
  const end = PHASE3.indexOf("\n", start);
  return PHASE3.slice(start, end < 0 ? undefined : end);
})();

describe("dpt#160 item 6 — the fix base", () => {
  test("Phase 3 snapshots the tree before a round's fixes without touching the index", () => {
    expect(PHASE3).toContain("<fix-base>");
    expect(PHASE3).toMatch(/GIT_INDEX_FILE=[^\n]*git add -A[^\n]*git write-tree/);
    // The one recipe, verbatim, in the skill and the reference alike: an index file in the git dir.
    expect({ skill: PHASE3.includes(RECIPE), reference: REF.includes(RECIPE) }).toEqual({ skill: true, reference: true });
  });

  test("the fix diff compares the snapshot with a tree built the same way, so files the fix adds count", () => {
    expect(PHASE3).toContain("git diff <fix-base> <fix-now>");
  });
});

describe("dpt#160 item 6 — round 2 reviews the round-1 fix on its own", () => {
  test("the reference says what a round's fix diff holds: gate fixes before the next review count", () => {
    expect(REF).toContain("What a round's fix diff holds.");
    expect(REF).toMatch(/any gate fix made before that review runs/);
  });

  test("the round-2 re-invocation carries the round-1 fix diff", () => {
    expect(PHASE3).toMatch(/round 2[^\n]*round-1 fix diff/i);
  });

  test(`the reviewer must return a "${SECTION}" section`, () => {
    expect(PHASE3).toContain(SECTION);
  });

  test("a touched path no test covers is a concern", () => {
    expect(PHASE3).toContain("CONCERN: uncovered");
  });
});

describe("dpt#160 item 6 — the fix-diff pass after round 2", () => {
  test("round-2 fixes get one narrow pass over their own diff", () => {
    expect(PASS).toContain(PASS_ANCHOR);
    expect(PASS).toMatch(/round-2 fix diff only/);
  });

  test("it passes or escalates and never opens a fix round", () => {
    const pass = PASS;
    expect(pass).toContain(SECTION);
    expect(pass).toMatch(/OVERALL: OK[^\n]*Phase 4/);
    expect(pass).toMatch(/OVERALL: CONCERNS[^\n]*escalate/);
    expect(pass).toMatch(/no third fix round/i);
  });

  test("the Decision step routes round-2 fixes through it", () => {
    const decision = PHASE3.slice(PHASE3.indexOf("### Decision"));
    expect(decision).toContain(PASS_ANCHOR);
  });

  test("the rounds rule says two fix rounds, then a pass-or-escalate check", () => {
    expect(SKILL).toMatch(/Do NOT self-review more than 2 rounds[^\n]*fix-diff pass[^\n]*(passes or escalates|pass or escalate)/);
  });
});

describe("dpt#160 item 6 — the reference", () => {
  test("implement-reference documents the fix-diff review", () => {
    expect(REF).toContain("## Fix-diff review");
    expect(REF).toContain(SECTION);
  });

  test("the decision matrix has the round-2-fix row", () => {
    expect(REF).toMatch(/\|[^\n]*round-2 fix[^\n]*fix-diff pass[^\n]*\|/i);
  });
});

describe("STE-920 — the freeze admission is exact", () => {
  const lines = SKILL.split("\n");

  test("the current file carries all three insertions and undoes cleanly", () => {
    const r = undoSte920(lines);
    expect("error" in r ? r.error : "ok").toBe("ok");
  });

  test.each(STE_920_INSERTIONS.map((x) => [x.index + 1, x] as [number, (typeof STE_920_INSERTIONS)[number]]))("CONTROL: line %i reworded or doubled is refused", (_n, x) => {
    const reworded = [...lines];
    reworded[x.index] = reworded[x.index]!.replace(x.text, x.text.replace(/\w+/, "Changed"));
    expect("error" in undoSte920(reworded)).toBe(true);
    const doubled = [...lines];
    doubled[x.index] = doubled[x.index]!.replace(x.text, x.text + x.text);
    expect("error" in undoSte920(doubled)).toBe(true);
  });

  test.each(STE_920_INSERTIONS.map((x) => [x.index + 1, x] as [number, (typeof STE_920_INSERTIONS)[number]]))("CONTROL: an edit beside line %i's insertion survives the undo, so the freeze still sees it", (_n, x) => {
    const planted = [...lines];
    planted[x.index] = planted[x.index]! + " PLANTED";
    const r = undoSte920(planted);
    expect("error" in r ? "" : r.lines[x.index]).toEndWith(" PLANTED");
  });
});

describe("STE-920 — the snapshot recipe, run for real", () => {
  // Runs the reference's own recipe text in a scratch repo, twice around a "fix".
  const dir = mkdtempSync(join(tmpdir(), "ste-920-"));
  const sh = (cmd: string): string => {
    // No inherited GIT_* variable (a git hook sets GIT_DIR or GIT_INDEX_FILE) may point these commands at the real repository.
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
    const r = Bun.spawnSync(["bash", "-c", cmd], { cwd: dir, env, stdout: "pipe", stderr: "pipe" });
    if (r.exitCode !== 0) throw new Error(`${cmd}: ${r.stderr.toString()}`);
    return r.stdout.toString().trim();
  };
  const recipe = (() => {
    const m = REF.match(/```bash\n(i="\$\(git rev-parse[^\n]*)\n```/);
    return m ? m[1]! : "";
  })();

  test("the reference's fenced recipe is the pinned one", () => {
    expect(recipe).toBe(RECIPE);
  });

  test("the reference runs the pass after every round-2 fix, after the gate re-run, and says what a fix after its CONCERNS means", () => {
    expect({
      everyFix: REF.includes("This runs after every round-2 fix: the fix the run makes on the different-types row before it escalates, and a fix the operator chooses at either escalation."),
      order: REF.includes("apply them, re-run the gate, then invoke `code-reviewer` once"),
      reentry: REF.includes("that fix is a new round-2 fix: record a new `<fix-base>`, re-run the gate, and run the pass once more over that fix diff."),
    }).toEqual({ everyFix: true, order: true, reentry: true });
  });

  test("the reference says to take one snapshot at a time, since snapshots share the index file", () => {
    expect(REF).toContain("Take one snapshot at a time in a checkout: two at once would share the index file.");
  });

  test("two snapshots diff to exactly the fix, untracked, deleted, newly ignored and tracked-but-ignored files included; the real index is untouched and no index file is left", () => {
    try {
      sh("git init -q && git -c user.name=t -c user.email=t@t commit -q --allow-empty -m init");
      writeFileSync(join(dir, "a.ts"), "a\n");
      writeFileSync(join(dir, "untracked-at-base.ts"), "u\n");
      writeFileSync(join(dir, "later-ignored.log"), "l\n");
      // A tracked file the ignore rules match: the house fixtures are this shape.
      writeFileSync(join(dir, ".git", "info", "exclude"), "*.json\n");
      writeFileSync(join(dir, "cfg.json"), "{}\n");
      sh("git add a.ts && git add -f cfg.json && git -c user.name=t -c user.email=t@t commit -q -m base");
      const staged = sh("git diff --cached --name-only");
      const base = sh(recipe);
      // The "fix": edit a tracked file, add one, delete one, ignore one.
      writeFileSync(join(dir, "a.ts"), "a fixed\n");
      writeFileSync(join(dir, "cfg.json"), "{\"fixed\":true}\n");
      writeFileSync(join(dir, "added-by-fix.ts"), "n\n");
      sh("rm untracked-at-base.ts");
      writeFileSync(join(dir, ".gitignore"), "*.log\n");
      const now = sh(recipe);
      const diff = sh(`git diff --name-status ${base} ${now}`).split("\n").sort();
      const leftover = existsSync(join(sh("git rev-parse --absolute-git-dir"), "dpt-fix-index"));
      expect({ diff, staged: sh("git diff --cached --name-only"), leftover }).toEqual({
        diff: ["A\t.gitignore", "A\tadded-by-fix.ts", "D\tlater-ignored.log", "D\tuntracked-at-base.ts", "M\ta.ts", "M\tcfg.json"],
        staged,
        leftover: false,
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
