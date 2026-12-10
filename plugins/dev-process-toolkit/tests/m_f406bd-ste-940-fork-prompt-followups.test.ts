// STE-940 (M_f406bd, dpt#173) — the tdd forks name their backups, bound their re-runs and share
// one scratch place. Prose contracts for AC-STE-940.1 to AC-STE-940.4 and AC-STE-940.6, a header
// scan for AC-STE-940.5, and the amended-pin notes of AC-STE-940.7.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const read = (rel: string): string => readFileSync(join(PLUGIN_ROOT, rel), "utf-8");

const FORK_FILES = [
  "agents/tdd-test-writer.md",
  "agents/tdd-implementer.md",
  "agents/tdd-refactorer.md",
  "agents/tdd-spec-reviewer.md",
  "skills/tdd-write-test/SKILL.md",
  "skills/tdd-implement/SKILL.md",
  "skills/tdd-refactor/SKILL.md",
  "skills/tdd-spec-review/SKILL.md",
];

const IMPLEMENTER_FILES = ["skills/tdd-implement/SKILL.md", "agents/tdd-implementer.md"];

function sentences(s: string): string[] {
  return s.split(/(?<=[.!?])\s+/);
}

describe("AC-STE-940.1 backup and plant layout comes from defect_check.ts path", () => {
  for (const f of IMPLEMENTER_FILES) {
    test(`${f} takes the paths from \`defect_check.ts path\` and names the layout`, () => {
      const s = read(f);
      expect(s).toMatch(/defect_check\.ts"? path\b/);
      expect(s).toContain(".bak");
      expect(s).toContain(".plant1");
      expect(s).toContain(".plant2");
    });
  }

  test("skills/tdd/SKILL.md names the same layout", () => {
    const s = read("skills/tdd/SKILL.md");
    expect(s).toContain(".bak");
    expect(s).toContain(".plant1");
    expect(s).toContain(".plant2");
  });
});

describe("AC-STE-940.2 the restore trap uses absolute paths as `path` printed them", () => {
  for (const f of IMPLEMENTER_FILES) {
    test(`${f} copies the absolute backup path onto the absolute file path`, () => {
      const s = read(f);
      const i = s.indexOf("trap '");
      expect(i).toBeGreaterThan(-1);
      const near = s.slice(i, i + 700);
      expect(near).toMatch(/absolute/i);
      expect(near).toMatch(/\bpath\b[^.]{0,80}printed|printed[^.]{0,80}\bpath\b/);
    });
  }
});

describe("AC-STE-940.3 the orchestrator's re-runs are bounded", () => {
  test("one sentence in skills/tdd/SKILL.md bounds every re-run and points at the doc", () => {
    const s = read("skills/tdd/SKILL.md");
    const hit = sentences(s).filter((x) => x.includes("docs/tdd-fork-test-runs.md") && /re-?run/i.test(x));
    expect(hit.length).toBeGreaterThanOrEqual(1);
    const one = hit[0]!;
    expect(one).toMatch(/test-writer/);
    expect(one).toMatch(/implementer/);
    expect(one).toMatch(/restore/);
    expect(one).toMatch(/refactor/);
  });

  test("the doc's list of bounded runs names the orchestrator's re-runs", () => {
    const d = read("docs/tdd-fork-test-runs.md");
    const start = d.indexOf("## Bound every run");
    expect(start).toBeGreaterThan(-1);
    const rest = d.slice(start + 5);
    const end = rest.indexOf("\n## ");
    const section = end === -1 ? rest : rest.slice(0, end);
    expect(section).toMatch(/orchestrator/i);
    expect(section).toMatch(/re-?run/i);
  });
});

describe("AC-STE-940.4 one scratch place for a temporary worktree", () => {
  // Amended by review r4 of dpt#207: `<id>` is the AC id or the FR id by role (was `<AC-id>`).
  const LOC = "<git-dir>/dpt-scratch/<role>-<id>";
  const para = (body: string): string => {
    const p = body.split(/\n\s*\n/).find((x) => x.startsWith("**Git and the shared tree."));
    expect(p).toBeDefined();
    return p!;
  };

  for (const f of FORK_FILES) {
    test(`${f} names the scratch location and \`git rev-parse --absolute-git-dir\``, () => {
      const p = para(read(f));
      expect(p).toContain(LOC);
      expect(p).toContain("git rev-parse --absolute-git-dir");
    });
  }

  test("the paragraph is identical in all eight files", () => {
    const all = new Set(FORK_FILES.map((f) => para(read(f))));
    expect(all.size).toBe(1);
  });

  test("the guard's refusal text names the same location", () => {
    const g = read("templates/hooks/_lib/hooks/pre-fork-git-guard.ts");
    expect(g).toContain("dpt-scratch/<role>-<id>"); // Amended by review r4 of dpt#207
  });
});

describe("AC-STE-940.5 six test files open with a header naming the FR and ACs", () => {
  const FILES = [
    "tests/tdd-defect-check-contract.test.ts",
    "tests/tdd-plant-validity.test.ts",
    "tests/tdd-fork-test-runs.test.ts",
    "tests/ste-897-defect-check-python-bytecode.test.ts",
    "tests/fork-agent-prefix.test.ts",
    "tests/tdd-subagent-frontmatter.test.ts",
  ];
  for (const f of FILES) {
    test(`${f} starts with a comment naming an FR and its ACs`, () => {
      const lines = read(f).split("\n");
      const firstNonBlank = lines.find((l) => l.trim() !== "");
      expect(firstNonBlank?.startsWith("//")).toBe(true);
      const idx = lines.findIndex((l) => !l.startsWith("//") && l.trim() !== "");
      const header = lines.slice(0, idx === -1 ? lines.length : idx).join("\n");
      expect(header).toMatch(/\bSTE-\d+/);
      expect(header).toMatch(/AC-STE-\d+\.\d+/);
    });
  }
});

describe("AC-STE-940.6 implement re-checks a redirected commit subject", () => {
  const section = (): string => {
    const s = read("skills/implement/SKILL.md");
    const i = s.indexOf("### Commit message format");
    expect(i).toBeGreaterThan(-1);
    const rest = s.slice(i + 5);
    const j = rest.indexOf("\n### ");
    return j === -1 ? rest : rest.slice(0, j);
  };

  test("the commit-message paragraph re-checks a redirected subject with the same hook", () => {
    const hit = sentences(section()).filter(
      (x) => /redirect/i.test(x) && /subject/i.test(x) && /re-?check/i.test(x) && /(hook|commit-msg)/i.test(x),
    );
    expect(hit.length).toBeGreaterThanOrEqual(1);
  });

  test("the edit enters through an implement-freeze admission", () => {
    const files = readdirSync(join(PLUGIN_ROOT, "tests")).filter((f) => f.startsWith("_") && f.endsWith(".ts"));
    const carrying = files.filter((f) => read(`tests/${f}`).includes("AC-STE-940.6"));
    expect(carrying.length).toBeGreaterThanOrEqual(1);
  });
});

describe("AC-STE-940.7 moved pins are amended with a negative control", () => {
  const PIN_FILES = [
    "tests/m_7bc805-ste-715-skill-freeze.test.ts",
    "tests/_m_5f3c43_ste738_implement_admissions.ts",
  ];
  for (const f of PIN_FILES) {
    test(`${f} carries an Amended by AC-STE-940.7 note with a negative control`, () => {
      const s = read(f);
      expect(s).toContain("Amended by AC-STE-940.7");
      const i = s.indexOf("Amended by AC-STE-940.7");
      expect(s.slice(i, i + 1500)).toMatch(/negative control|Kills:/i);
    });
  }
});

// Review r2 of dpt#207, finding 1: the scratch worktree was never removed, so each use leaked a
// registered worktree and a retry of the same role and AC failed with "already exists"; the guard's
// remedy also sent it "outside the checkout", which `<git-dir>` is not for a primary checkout.
describe("AC-STE-940.4 the scratch worktree is cleared before use and removed after (review r2)", () => {
  const para = (body: string): string =>
    body.split(/\n\s*\n/).find((x) => x.startsWith("**Git and the shared tree.")) ?? "";

  for (const f of FORK_FILES) {
    test(`${f} clears a stale scratch worktree, removes it before returning and in a trap, only inside dpt-scratch`, () => {
      const p = para(read(f));
      expect(p).toContain("git worktree remove -f -f"); // Amended by review r4: -f -f clears a killed add's lock
      expect(p).toContain("git worktree prune");
      expect(p).toMatch(/stale/);
      expect(p).toMatch(/before returning/);
      expect(p).toMatch(/trap/);
      expect(p).toContain("outside `<git-dir>/dpt-scratch`");
    });
  }

  test("the guard's remedy names one place and says to remove it", () => {
    const g = read("templates/hooks/_lib/hooks/pre-fork-git-guard.ts");
    const remedy = g.slice(g.indexOf("const GIT_REMEDY"), g.indexOf(";", g.indexOf("const GIT_REMEDY")));
    expect(remedy).toContain("<git-dir>/dpt-scratch/<role>-<id>"); // Amended by review r4 of dpt#207
    expect(remedy).not.toContain("outside the checkout");
    expect(remedy).toContain("git worktree remove -f -f"); // Amended by review r4 of dpt#207
  });

  const GUARD = join(PLUGIN_ROOT, "templates/hooks/_lib/hooks/pre-fork-git-guard.ts");
  for (const command of [
    "git worktree add /r/.git/dpt-scratch/tdd-implementer-AC-1.1 HEAD",
    "git worktree remove --force /r/.git/dpt-scratch/tdd-implementer-AC-1.1",
    "git worktree prune",
  ]) {
    test(`a tdd fork may run ${JSON.stringify(command)}`, () => {
      const stdin = JSON.stringify({
        session_id: "s",
        transcript_path: "/nonexistent/transcript.jsonl",
        cwd: PLUGIN_ROOT,
        hook_event_name: "PreToolUse",
        tool_name: "Bash",
        tool_input: { command },
        tool_use_id: "toolu_x",
        agent_id: "a1",
        agent_type: "dev-process-toolkit:tdd-implementer",
      });
      const r = Bun.spawnSync(["bun", "run", GUARD], {
        stdin: new TextEncoder().encode(stdin),
        stdout: "pipe",
        stderr: "pipe",
        env: { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT },
      });
      expect(r.exitCode, r.stderr.toString()).toBe(0);
    });
  }

  // The paragraph's own sequence, run for real: a fresh add, a stale directory a killed run left,
  // and a registration whose directory is gone all end in a working scratch tree, and the removal
  // leaves only the main worktree registered.
  for (const leftover of ["none", "directory", "registration only"]) {
    test(`a retry replaces a stale scratch worktree (leftover: ${leftover})`, () => {
      const repo = mkdtempSync(join(tmpdir(), "ste940-scratch-"));
      try {
        const sh = (script: string) =>
          Bun.spawnSync(["bash", "-c", script], { cwd: repo, stdout: "pipe", stderr: "pipe" });
        const init = sh(
          "git init -q && git -c user.email=t@t -c user.name=t commit -q --allow-empty -m init && git rev-parse --absolute-git-dir",
        );
        expect(init.exitCode).toBe(0);
        const d = join(init.stdout.toString().trim(), "dpt-scratch", "tdd-implementer-AC-1.1");
        if (leftover !== "none") expect(sh(`git worktree add -q "${d}" HEAD`).exitCode).toBe(0);
        if (leftover === "registration only") rmSync(d, { recursive: true, force: true });
        // Amended by review r4 of dpt#207: the paragraph's sequence is now remove -f -f, delete a
        // leftover directory inside dpt-scratch, prune, then add -f -f.
        const gd = init.stdout.toString().trim();
        const clear = `git worktree remove -f -f "${d}" 2>/dev/null; case "${d}" in "${gd}"/dpt-scratch/*) rm -rf "${d}";; esac; git worktree prune`;
        const add = sh(`${clear}; git worktree add -f -f -q "${d}" HEAD`);
        expect(add.exitCode, add.stderr.toString()).toBe(0);
        expect(existsSync(join(d, ".git"))).toBe(true);
        expect(sh(clear).exitCode).toBe(0);
        expect(existsSync(d)).toBe(false);
        expect(sh("git worktree list --porcelain").stdout.toString().match(/^worktree /gm)?.length).toBe(1);
      } finally {
        rmSync(repo, { recursive: true, force: true });
      }
    });
  }
});

// Review r4 of dpt#207 (follow-ups A and D). A killed `git worktree add` leaves an "initializing"
// lock that `remove --force` refuses and `prune` keeps, and a plain unregistered directory is no
// worktree at all: both made the retry fail with "already exists". The id was also `<AC-id>` for
// roles that have no AC id, and "refuses those calls" read as covering the worktree commands.
describe("AC-STE-940.4 the scratch sequence survives every leftover, and names its id per role (review r4)", () => {
  const para = (body: string): string =>
    body.split(/\n\s*\n/).find((x) => x.startsWith("**Git and the shared tree.")) ?? "";

  for (const f of FORK_FILES) {
    test(`${f} uses remove -f -f, deletes a leftover inside dpt-scratch, prunes and adds with -f -f`, () => {
      const p = para(read(f));
      expect(p).toContain("git worktree remove -f -f");
      expect(p).toContain("git worktree add -f -f");
      expect(p).toContain("git worktree prune");
      expect(p).toMatch(/delete the directory/);
      expect(p).toContain("<git-dir>/dpt-scratch/<role>-<id>");
      expect(p).toMatch(/AC id for the implementer/);
      expect(p).toMatch(/FR id for the test-writer, the refactorer and the spec-reviewer/);
      expect(p).not.toContain("refuses those calls");
      expect(p).toMatch(/lets the worktree commands through/);
    });
  }

  test("the guard's remedies name `<role>-<id>`, and none still says `<role>-<AC-id>`", () => {
    const g = read("templates/hooks/_lib/hooks/pre-fork-git-guard.ts");
    expect(g).toContain("<git-dir>/dpt-scratch/<role>-<id>");
    expect(g).not.toContain("<role>-<AC-id>");
  });

  const GUARD = join(PLUGIN_ROOT, "templates/hooks/_lib/hooks/pre-fork-git-guard.ts");
  for (const command of [
    "git worktree remove -f -f /r/.git/dpt-scratch/tdd-test-writer-STE-1",
    "git worktree add -f -f /r/.git/dpt-scratch/tdd-test-writer-STE-1 HEAD",
    "rm -rf /r/.git/dpt-scratch/tdd-test-writer-STE-1",
  ]) {
    test(`a tdd fork may run ${JSON.stringify(command)}`, () => {
      const stdin = JSON.stringify({
        session_id: "s",
        transcript_path: "/nonexistent/transcript.jsonl",
        cwd: PLUGIN_ROOT,
        hook_event_name: "PreToolUse",
        tool_name: "Bash",
        tool_input: { command },
        tool_use_id: "toolu_x",
        agent_id: "a1",
        agent_type: "dev-process-toolkit:tdd-test-writer",
      });
      const r = Bun.spawnSync(["bun", "run", GUARD], {
        stdin: new TextEncoder().encode(stdin),
        stdout: "pipe",
        stderr: "pipe",
        env: { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT },
      });
      expect(r.exitCode, r.stderr.toString()).toBe(0);
    });
  }

  // The paragraph's sequence, run for real against six leftovers: none, a live worktree, a
  // registration whose directory is gone, a killed add (locked, no .git file), a locked intact
  // worktree, and a plain unregistered directory. Each ends in a working tree, and removal leaves
  // only the main worktree registered, nothing on disk and no stale admin entry.
  for (const leftover of ["none", "worktree", "registration only", "killed add", "locked", "plain directory"]) {
    test(`clear, add, clear works from leftover: ${leftover}`, () => {
      const repo = mkdtempSync(join(tmpdir(), "ste940-r4-"));
      try {
        const sh = (script: string) =>
          Bun.spawnSync(["bash", "-c", script], { cwd: repo, stdout: "pipe", stderr: "pipe" });
        const init = sh(
          "git init -q && git -c user.email=t@t -c user.name=t commit -q --allow-empty -m init && git rev-parse --absolute-git-dir",
        );
        expect(init.exitCode).toBe(0);
        const gd = init.stdout.toString().trim();
        const d = join(gd, "dpt-scratch", "tdd-test-writer-STE-1");
        const lock = join(gd, "worktrees", "tdd-test-writer-STE-1", "locked");
        if (leftover !== "none" && leftover !== "plain directory") expect(sh(`git worktree add -q "${d}" HEAD`).exitCode).toBe(0);
        if (leftover === "registration only") rmSync(d, { recursive: true, force: true });
        if (leftover === "killed add" || leftover === "locked") sh(`echo initializing > "${lock}"`);
        if (leftover === "killed add") rmSync(join(d, ".git"), { force: true });
        if (leftover === "plain directory") sh(`mkdir -p "${d}" && touch "${d}/x"`);
        const clear =
          `git worktree remove -f -f "${d}" 2>/dev/null; ` +
          `case "${d}" in "${gd}"/dpt-scratch/*) rm -rf "${d}";; esac; git worktree prune`;
        const add = sh(`${clear}; git worktree add -f -f -q "${d}" HEAD`);
        expect(add.exitCode, add.stderr.toString()).toBe(0);
        expect(existsSync(join(d, ".git"))).toBe(true);
        sh(clear);
        expect(existsSync(d)).toBe(false);
        expect(sh("git worktree list --porcelain").stdout.toString().match(/^worktree /gm)?.length).toBe(1);
        expect(existsSync(join(gd, "worktrees", "tdd-test-writer-STE-1"))).toBe(false);
      } finally {
        rmSync(repo, { recursive: true, force: true });
      }
    });
  }
});
