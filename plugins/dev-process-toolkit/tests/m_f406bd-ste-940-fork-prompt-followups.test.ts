// STE-940 (M_f406bd, dpt#173) — the tdd forks name their backups, bound their re-runs and share
// one scratch place. Prose contracts for AC-STE-940.1 to AC-STE-940.4 and AC-STE-940.6, a header
// scan for AC-STE-940.5, and the amended-pin notes of AC-STE-940.7.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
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
      // Amended by review r5 of dpt#207: the helper derives <git-dir> itself, so the paragraph no
      // longer tells the fork to run `git rev-parse --absolute-git-dir`.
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

// Review r2 and r4 of dpt#207 pinned the scratch sequence as prose the fork typed (remove --force,
// then remove -f -f, delete, prune, add -f -f). Amended by review r5: the sequence now lives in the
// `defect_check.ts scratch` verbs, so those prose pins and their raw-git runs are retired here; the
// r5 block below runs the same six leftovers through the helper and pins the guard that enforces it.
// Review r5 of dpt#207. Round 4's "allowance" was prose only: the guard never looked at `rm` and did
// not know `git worktree`, so a fork could remove another worker's worktree or `rm -rf` anything,
// and the prose had forks typing both. Now one helper verb owns the scratch tree, and the guard
// refuses every worktree mutation whose paths do not sit under `<git-dir>/dpt-scratch`.
describe("AC-STE-940.4 the scratch tree is the helper's, and the guard enforces where it lives (review r5)", () => {
  const HELPER = join(PLUGIN_ROOT, "adapters/_shared/src/defect_check.ts");
  const GUARD = join(PLUGIN_ROOT, "templates/hooks/_lib/hooks/pre-fork-git-guard.ts");
  const repos: string[] = [];
  const mkRepo = (): { repo: string; gd: string } => {
    const repo = mkdtempSync(join(tmpdir(), "ste940-r5-"));
    repos.push(repo);
    const r = Bun.spawnSync(
      ["bash", "-c", "git init -q && git -c user.email=t@t -c user.name=t commit -q --allow-empty -m init && git rev-parse --absolute-git-dir"],
      { cwd: repo, stdout: "pipe", stderr: "pipe" },
    );
    return { repo, gd: r.stdout.toString().trim() };
  };
  const cleanup = () => {
    while (repos.length) rmSync(repos.pop()!, { recursive: true, force: true });
  };
  const helper = (cwd: string, args: string[]) => {
    const r = Bun.spawnSync(["bun", "run", HELPER, ...args], { cwd, stdout: "pipe", stderr: "pipe" });
    return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
  };
  const sh = (cwd: string, script: string) => Bun.spawnSync(["bash", "-c", script], { cwd, stdout: "pipe", stderr: "pipe" });
  const registered = (repo: string) => (sh(repo, "git worktree list --porcelain").stdout.toString().match(/^worktree /gm) ?? []).length;

  test("`scratch add` makes the tree under dpt-scratch and prints its path; `scratch clear` leaves nothing", () => {
    try {
      const { repo, gd } = mkRepo();
      const d = join(gd, "dpt-scratch", "tdd-test-writer-STE-1");
      const a = helper(repo, ["scratch", "add", "tdd-test-writer-STE-1"]);
      expect(a.code, a.err).toBe(0);
      expect(a.out).toContain(`scratch=${d}`);
      expect(existsSync(join(d, ".git"))).toBe(true);
      const c = helper(repo, ["scratch", "clear", "tdd-test-writer-STE-1"]);
      expect(c.code, c.err).toBe(0);
      expect(existsSync(d)).toBe(false);
      expect(registered(repo)).toBe(1);
      expect(existsSync(join(gd, "worktrees", "tdd-test-writer-STE-1"))).toBe(false);
    } finally {
      cleanup();
    }
  });

  for (const leftover of ["worktree", "registration only", "killed add", "locked", "plain directory"]) {
    test(`\`scratch add\` replaces a leftover: ${leftover}`, () => {
      try {
        const { repo, gd } = mkRepo();
        const d = join(gd, "dpt-scratch", "tdd-implementer-AC-1.1");
        const lock = join(gd, "worktrees", "tdd-implementer-AC-1.1", "locked");
        if (leftover !== "plain directory") expect(sh(repo, `git worktree add -q "${d}" HEAD`).exitCode).toBe(0);
        if (leftover === "registration only") rmSync(d, { recursive: true, force: true });
        if (leftover === "killed add" || leftover === "locked") sh(repo, `echo initializing > "${lock}"`);
        if (leftover === "killed add") rmSync(join(d, ".git"), { force: true });
        if (leftover === "plain directory") sh(repo, `mkdir -p "${d}" && touch "${d}/x"`);
        const a = helper(repo, ["scratch", "add", "tdd-implementer-AC-1.1"]);
        expect(a.code, a.err).toBe(0);
        expect(existsSync(join(d, ".git"))).toBe(true);
        expect(helper(repo, ["scratch", "clear", "tdd-implementer-AC-1.1"]).code).toBe(0);
        expect(existsSync(d)).toBe(false);
        expect(registered(repo)).toBe(1);
      } finally {
        cleanup();
      }
    });
  }

  for (const bad of ["", ".", "..", "../x", "a/b", "-x", "/abs"]) {
    test(`\`scratch\` refuses the name ${JSON.stringify(bad)} with exit 2 and touches nothing`, () => {
      try {
        const { repo, gd } = mkRepo();
        for (const verb of ["add", "clear"]) {
          const r = helper(repo, ["scratch", verb, bad]);
          expect(r.code).toBe(2);
          expect(r.err).toContain("Refusing:");
        }
        expect(existsSync(join(gd, "dpt-scratch"))).toBe(false);
        expect(registered(repo)).toBe(1);
      } finally {
        cleanup();
      }
    });
  }

  test("a symlinked dpt-scratch, or a symlinked entry in it, is refused and its target untouched", () => {
    try {
      const { repo, gd } = mkRepo();
      const outside = mkdtempSync(join(tmpdir(), "ste940-r5-outside-"));
      repos.push(outside);
      sh(outside, "mkdir -p victim && touch victim/keep");
      symlinkSync(outside, join(gd, "dpt-scratch"));
      for (const verb of ["add", "clear"]) {
        const r = helper(repo, ["scratch", verb, "victim"]);
        expect(r.code, `${verb}: ${r.out}`).toBe(2);
      }
      expect(existsSync(join(outside, "victim", "keep"))).toBe(true);
      rmSync(join(gd, "dpt-scratch"));
      mkdirSync(join(gd, "dpt-scratch"));
      symlinkSync(join(outside, "victim"), join(gd, "dpt-scratch", "tdd-x-STE-1"));
      for (const verb of ["add", "clear"]) {
        const r = helper(repo, ["scratch", verb, "tdd-x-STE-1"]);
        expect(r.code, `${verb}: ${r.out}`).toBe(2);
      }
      expect(existsSync(join(outside, "victim", "keep"))).toBe(true);
    } finally {
      cleanup();
    }
  });

  // Reviewer's nit: the checkout child of a killed add can outlive it and keep writing into the
  // directory, so a single delete races it. The clear confirms the directory stays gone and
  // retries, within a bound, until it does.
  test("`scratch clear` outlasts an orphaned writer that recreates the directory for a short while", () => {
    try {
      const { repo, gd } = mkRepo();
      const d = join(gd, "dpt-scratch", "tdd-implementer-AC-1.1");
      sh(repo, `mkdir -p "${d}"`);
      const writer = Bun.spawn(
        ["bash", "-c", `end=$((SECONDS+1)); while [ $SECONDS -lt $end ]; do mkdir -p "${d}/sub" 2>/dev/null; touch "${d}/sub/f" 2>/dev/null; sleep 0.01; done`],
        { stdout: "ignore", stderr: "ignore" },
      );
      const c = helper(repo, ["scratch", "clear", "tdd-implementer-AC-1.1"]);
      writer.kill();
      expect(c.code, c.err).toBe(0);
      expect(existsSync(d)).toBe(false);
    } finally {
      cleanup();
    }
  });

  const guard = (cwd: string, command: string) => {
    const stdin = JSON.stringify({
      session_id: "s",
      transcript_path: "/nonexistent/transcript.jsonl",
      cwd,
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
    return { code: r.exitCode, err: r.stderr.toString() };
  };

  test("the guard refuses a worktree mutation outside dpt-scratch, the reviewer's list included", () => {
    try {
      const { repo, gd } = mkRepo();
      const s = join(gd, "dpt-scratch");
      for (const command of [
        "git worktree remove -f -f /tmp/another-worker",
        "git worktree remove -f -f ../another-worker",
        // Amended by review r7 of dpt#207: every fork `add` now needs `--detach`; it is added here so each line still tests its own rule.
        "git worktree add --detach /tmp/x HEAD",
        "git worktree add -b br /tmp/x HEAD",
        `git worktree move ${s}/a /tmp/y`,
        `git worktree add --detach ${s}/../../evil HEAD`,
        `git worktree add --detach ${s} HEAD`,
        "git worktree remove $HOME/x",
        "git worktree remove ~/x",
        "git worktree prune",
        "git -C /tmp worktree remove -f -f x",
        `git --git-dir=${gd} worktree add --detach ${s}/a HEAD`,
      ]) {
        const r = guard(repo, command);
        expect(r.code, `${command}\n${r.err}`).toBe(2);
        expect(r.err).toContain("dpt-scratch");
      }
    } finally {
      cleanup();
    }
  });

  test("the guard lets a worktree command through when every path sits under dpt-scratch", () => {
    try {
      const { repo, gd } = mkRepo();
      const s = join(gd, "dpt-scratch");
      for (const command of [
        // Amended by review r7 of dpt#207: every fork `add` now needs `--detach`; it is added here so each line still tests its own rule.
        `git worktree add --detach ${s}/tdd-implementer-AC-1.1 HEAD`,
        `git worktree add --detach -f -f ${s}/tdd-implementer-AC-1.1 HEAD`,
        // Amended by review r6 of dpt#207: `-b scratch-br` makes a branch and is now refused (see the
        // r6 refuse list); the permitted add is detached.
        `git worktree add --detach ${s}/tdd-implementer-AC-1.1 HEAD`,
        `git worktree remove -f -f ${s}/tdd-implementer-AC-1.1`,
        `git worktree move ${s}/a ${s}/b`,
        `git -C ${repo} worktree add --detach ${s}/tdd-implementer-AC-1.1 HEAD`,
        "git worktree list",
        `bun run "${HELPER}" scratch add tdd-implementer-AC-1.1`,
      ]) {
        const r = guard(repo, command);
        expect(r.code, `${command}\n${r.err}`).toBe(0);
      }
    } finally {
      cleanup();
    }
  });

  // Review r5b of dpt#207: the dpt-scratch a fork may touch is the one of the checkout it runs in,
  // never another worktree's or another repository's, whether reached by `cd`, `-C` or a path.
  const mkLinked = () => {
    const main = mkRepo();
    const wt = mkdtempSync(join(tmpdir(), "ste940-r5b-wt-"));
    repos.push(wt);
    rmSync(wt, { recursive: true, force: true });
    sh(main.repo, `git worktree add -q "${wt}" -b r5b-wt HEAD`);
    const wgd = sh(wt, "git rev-parse --absolute-git-dir").stdout.toString().trim();
    return { main, wt, ws: join(wgd, "dpt-scratch"), ms: join(main.gd, "dpt-scratch") };
  };

  test("the guard refuses a worktree mutation aimed at another checkout's dpt-scratch (review r5b)", () => {
    try {
      const { main, wt, ms } = mkLinked();
      const other = mkRepo();
      const os = join(other.gd, "dpt-scratch");
      for (const command of [
        `git -C ${main.repo} worktree remove -f -f ${ms}/tdd-implementer-AC-1.1`,
        `cd ${main.repo} && git worktree remove -f -f ${ms}/tdd-implementer-AC-1.1`,
        `git worktree remove -f -f ${ms}/tdd-implementer-AC-1.1`,
        // Amended by review r7 of dpt#207: every fork `add` now needs `--detach`; it is added here so each line still tests its own rule.
        `git -C ${other.repo} worktree add --detach ${os}/a HEAD`,
        `cd ${other.repo} && git worktree add --detach ${os}/a HEAD`,
        `git worktree add --detach ${os}/a HEAD`,
        `git -C ${main.gd} worktree remove -f -f ${ms}/a`,
      ]) {
        const r = guard(wt, command);
        expect(r.code, `${command}\n${r.err}`).toBe(2);
        expect(r.err).toContain("dpt-scratch");
      }
    } finally {
      cleanup();
    }
  });

  test("the guard lets a fork change its own checkout's dpt-scratch from a linked worktree (review r5b)", () => {
    try {
      const { wt, ws } = mkLinked();
      for (const command of [
        // Amended by review r7 of dpt#207: every fork `add` now needs `--detach`; it is added here so each line still tests its own rule.
        `git worktree add --detach ${ws}/tdd-implementer-AC-1.1 HEAD`,
        `git -C ${wt} worktree remove -f -f ${ws}/tdd-implementer-AC-1.1`,
        `cd ${wt} && git worktree add --detach -f -f ${ws}/tdd-implementer-AC-1.1 HEAD`,
      ]) {
        const r = guard(wt, command);
        expect(r.code, `${command}\n${r.err}`).toBe(0);
      }
    } finally {
      cleanup();
    }
  });

  // Review r6 of dpt#207: git matches a non-absolute `remove|move` argument against the trailing
  // components of every registered worktree, so a bare name is never read as a path; branch-making
  // `add` options and an option-shaped <rev> are refused; `~` is pinned where the base is the cwd.
  test("the guard refuses a fork's worktree command that git could read as another worktree or a branch (review r6)", () => {
    try {
      const { wt, ws } = mkLinked();
      sh(wt, `mkdir -p "${ws}"`);
      for (const command of [
        `cd ${ws} && git worktree remove -f -f victim-wt`,
        `git -C ${ws} worktree remove -f -f victim-wt`,
        `cd ${ws} && git worktree move victim-wt ${ws}/stolen`,
        `cd ${ws} && git worktree remove -f -f ./a`,
        // Amended by review r7 of dpt#207: every fork `add` now needs `--detach`; it is added here so each line still tests its own rule.
        `cd ${ws} && git worktree add --detach ~/x HEAD`,
        `cd ${ws} && git worktree remove -f -f ~/victim`,
        `git worktree add --detach -f -f ${ws}/x -Bmain`,
        `git worktree add --detach -b br ${ws}/x HEAD`,
        `git worktree add --detach -B br ${ws}/x HEAD`,
        `git worktree add --detach --orphan br ${ws}/x`,
        `git worktree add --detach -fB br ${ws}/x HEAD`,
        `git worktree add --detach --track -b br ${ws}/x origin/main`,
        `git worktree add ${ws}/x`,
      ]) {
        const r = guard(wt, command);
        expect(r.code, `${command}\n${r.err}`).toBe(2);
        expect(r.err).toContain("dpt-scratch");
      }
      for (const command of [
        `git worktree add -f -f --detach -- ${ws}/a HEAD`,
        `git worktree add --detach ${ws}/a`,
        `git worktree remove -f -f ${ws}/a`,
        `git worktree move ${ws}/a ${ws}/b`,
      ]) {
        const r = guard(wt, command);
        expect(r.code, `${command}\n${r.err}`).toBe(0);
      }
    } finally {
      cleanup();
    }
  });

  // Review r7 of dpt#207: every fork `add` passes `--detach` (git's DWIM made a tracking branch from
  // a remote name, and a branch name checked `main` out twice), and the branch-option layer catches
  // long-option abbreviations, which git accepts when they are unambiguous.
  test("the guard refuses a fork's `add` without `--detach`, and an abbreviated branch option even with it (review r7)", () => {
    try {
      const { wt, ws } = mkLinked();
      sh(wt, `mkdir -p "${ws}"`);
      for (const command of [
        `git worktree add ${ws}/x feat-remote`,
        `git worktree add -f -f ${ws}/x main`,
        `git worktree add ${ws}/x HEAD`,
        `git worktree add --detach --orp ${ws}/x`,
        `git worktree add --detach --orp=y ${ws}/x HEAD`,
        `git worktree add -d --gues ${ws}/x HEAD`,
        `git worktree add --detach --tra ${ws}/x HEAD`,
        `cd ${ws} && git worktree add --orp -d x`,
      ]) {
        const r = guard(wt, command);
        expect(r.code, `${command}\n${r.err}`).toBe(2);
        expect(r.err).toContain("dpt-scratch");
      }
      for (const command of [`git worktree add --det ${ws}/a HEAD`, `git worktree add -fd ${ws}/a main`, `git worktree add --detach --no-track ${ws}/a HEAD`]) {
        const r = guard(wt, command);
        expect(r.code, `${command}\n${r.err}`).toBe(0);
      }
    } finally {
      cleanup();
    }
  });

  test("`scratch add` refuses an option-shaped <rev>, adds detached, and leaves every branch where it was (review r6)", () => {
    try {
      const { repo } = mkRepo();
      sh(repo, "git branch other-wip && git -c user.email=t@t -c user.name=t commit -q --allow-empty -m two");
      const before = sh(repo, "git rev-parse other-wip").stdout.toString().trim();
      for (const rev of ["-Bother-wip", "--orphan", "-b", "--detach"]) {
        const r = helper(repo, ["scratch", "add", "tdd-implementer-AC-1.1", rev]);
        expect(r.code, `${rev}\n${r.err}`).toBe(2);
        expect(r.err).toContain("Refusing:");
        expect(r.err).toContain("option-shaped");
      }
      expect(sh(repo, "git rev-parse other-wip").stdout.toString().trim()).toBe(before);
      const ok = helper(repo, ["scratch", "add", "tdd-implementer-AC-1.1", "other-wip"]);
      expect(ok.code, ok.err).toBe(0);
      const dir = ok.out.trim().replace(/^scratch=/, "");
      expect(sh(dir, "git symbolic-ref -q HEAD").exitCode).not.toBe(0);
      expect(sh(repo, "git rev-parse other-wip").stdout.toString().trim()).toBe(before);
      expect(helper(repo, ["scratch", "clear", "tdd-implementer-AC-1.1"]).code).toBe(0);
    } finally {
      cleanup();
    }
  });

  test("`scratch clear` waits out a writer that recreates the directory after a pause (the settle interval, review r6)", () => {
    try {
      const { repo, gd } = mkRepo();
      const d = join(gd, "dpt-scratch", "tdd-implementer-AC-1.1");
      sh(repo, `mkdir -p "${d}"`);
      const writer = Bun.spawn(
        ["bash", "-c", `end=$((SECONDS+1)); while [ $SECONDS -lt $end ]; do if [ ! -d "${d}" ]; then sleep 0.04; mkdir -p "${d}" 2>/dev/null; fi; sleep 0.005; done`],
        { stdout: "ignore", stderr: "ignore" },
      );
      const c = helper(repo, ["scratch", "clear", "tdd-implementer-AC-1.1"]);
      // A clear that returned while the writer was still recreating the directory leaves it back
      // within the writer's 40 ms pause; the settle interval is what waits that out.
      Bun.sleepSync(150);
      writer.kill();
      expect(c.code, c.err).toBe(0);
      expect(existsSync(d)).toBe(false);
    } finally {
      cleanup();
    }
  });

  test("docs/hooks-reference.md names the worktree rules and the helper verbs, and no longer sends forks outside the checkout (review r6)", () => {
    const doc = read("docs/hooks-reference.md");
    const sec = doc.slice(doc.indexOf("### pre-fork-git-guard"), doc.indexOf("### run-start-snapshot"));
    expect(sec).toContain("`git worktree prune`, always");
    expect(sec).toContain("resolves under `<git-dir>/dpt-scratch` of the checkout the fork runs in");
    expect(sec).toContain("A `remove` or `move` argument must be absolute");
    expect(sec).toContain("must pass `--detach`");
    expect(sec).toContain("`defect_check.ts scratch add <role>-<id> [<rev>]`");
    expect(sec).toContain("`scratch clear <role>-<id>`");
    expect(sec).not.toContain("outside the checkout");
  });

  test("the guard's remedy names the helper verbs and the one place", () => {
    const g = read("templates/hooks/_lib/hooks/pre-fork-git-guard.ts");
    const remedy = g.slice(g.indexOf("const GIT_REMEDY"), g.indexOf(";\n", g.indexOf("const GIT_REMEDY")));
    expect(remedy).toContain("<git-dir>/dpt-scratch/<role>-<id>");
    expect(remedy).toContain("scratch add <role>-<id>");
    expect(remedy).toContain("scratch clear <role>-<id>");
    expect(remedy).not.toContain("outside the checkout");
  });

  for (const f of FORK_FILES) {
    test(`${f} names the helper and never has the fork type rm -rf or a worktree command`, () => {
      const p = read(f).split(/\n\s*\n/).find((x) => x.startsWith("**Git and the shared tree.")) ?? "";
      expect(p).toContain("defect_check.ts\" scratch add <role>-<id>");
      expect(p).toContain("scratch clear <role>-<id>");
      expect(p).not.toContain("rm -rf");
      expect(p).not.toMatch(/`git worktree (add|remove)[^`]*<that dir>/);
      expect(p).not.toContain("delete the directory");
      expect(p).toMatch(/refuses `git worktree prune`/);
      expect(p).toMatch(/unless every path they name sits under `<git-dir>\/dpt-scratch`/);
    });
  }
});
