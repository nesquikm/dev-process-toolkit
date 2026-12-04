// M108 STE-391 AC-STE-391.8 + AC-STE-391.9 — docs, count pins, the
// upgrade-reference doc, and the scoped STE-384 drift-allow-list carve-out.
//
// AC.9's "full gate green" is validated by the gate itself at the end of the
// FR; the deterministic proxies live here — the live-tree count pins that the
// calibration snapshots must agree with once `skills/upgrade/` ships.
//
// The retired literals composed in the fixture bodies below are deliberate —
// this is a `.test.ts` decoy under the STE-384 carve-out.

import { describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { findRetiredLiterals } from "./_dpt-path-drift";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const REPO_ROOT = join(PLUGIN_ROOT, "..", "..");
const SKILLS_DIR = join(PLUGIN_ROOT, "skills");
const UPGRADE_REFERENCE = join(PLUGIN_ROOT, "docs", "upgrade-reference.md");
const DRIFT_HELPER = join(PLUGIN_ROOT, "tests", "_dpt-path-drift.ts");

const tmpRoots: string[] = [];

function makeFixtureTree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "ste-391-pins-"));
  tmpRoots.push(root);
  for (const [rel, body] of Object.entries(files)) {
    const full = join(root, ...rel.split("/"));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
  return root;
}

function cleanup(): void {
  while (tmpRoots.length > 0) {
    const dir = tmpRoots.pop()!;
    if (dir && existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// AC-STE-391.8 — docs/upgrade-reference.md
// ---------------------------------------------------------------------------

describe("AC-STE-391.8 — docs/upgrade-reference.md documents the registry contract", () => {
  const doc = (): string => readFileSync(UPGRADE_REFERENCE, "utf-8");

  test("the reference exists", () => {
    expect(existsSync(UPGRADE_REFERENCE)).toBe(true);
  });

  test("it documents the entry contract fields", () => {
    const body = doc();
    expect(body).toContain("introduced_in");
    expect(body).toMatch(/MigrationEntry|migration entry/i);
    expect(body).toMatch(/\bdetect\b/);
    expect(body).toMatch(/\bapply\b/);
  });

  test("it documents detector purity", () => {
    const body = doc();
    expect(body).toMatch(/pure|purity|never mutates|no side effects/i);
    expect(body).toMatch(/deterministic/i);
    expect(body).toMatch(/network-free|no network/i);
  });

  test("it documents kind semantics — script vs assisted", () => {
    const body = doc();
    expect(body).toMatch(/script/i);
    expect(body).toMatch(/assisted/i);
  });

  test("it documents the approval rails", () => {
    const body = doc();
    expect(body).toMatch(/approval/i);
    expect(body).toMatch(/diff preview/i);
    expect(body).toMatch(/never auto-appl|requires_explicit_approval/i);
  });

  test("it is an entry-authoring guide, not just a spec dump", () => {
    expect(doc()).toMatch(/authoring|adding a new entry|add a new entry|new migration entry/i);
  });
});

// ---------------------------------------------------------------------------
// AC-STE-391.8 — count pins at every pinned surface.
//
// M109 AC-STE-395.2 re-keyed these back to 16 user-invocable / 8
// non-user-invocable (total unchanged at 24): `/upgrade` shipped under M108 as
// the 17th user-invocable skill, then left the slash menu. M123 AC-STE-464.1
// (`/deliver`) then moved the split forward again — 17 user-invocable / 8
// non-user-invocable, total 25 — and M124 (`/best-practices`) moved it once
// more to 18 user-invocable / 8 non-user-invocable, total 26. M125
// (`setup-template`, the second forkless dispatch child) moved the dispatch
// side — 18 user-invocable / 9 non-user-invocable, total 27 — so the pins
// below advance in lockstep: the previous required token becomes the
// forbidden stale one, and the new count becomes the required one.
// ---------------------------------------------------------------------------

describe("AC-STE-391.8 — README count pins (M_d1b4b7: forward to 21 + 9)", () => { // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
  const readme = (): string => readFileSync(join(REPO_ROOT, "README.md"), "utf-8");

  test("no stale 17-user-invocable token survives", () => {
    expect(readme()).not.toMatch(/17 user-invo/);
  });

  test("the lifecycle prose counts 21 user-invoked skills", () => { // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
    expect(readme()).toMatch(/21 user-invo/); // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
  });

  test("the structure block counts 30 (21 + 9)", () => { // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
    expect(readme()).toMatch(/30\s*\(21\s*\+\s*9\)/); // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
  });

  test("the skills table no longer carries a /upgrade row", () => {
    expect(readme()).not.toMatch(/^\|\s*`\/upgrade`/m);
  });
});

describe("AC-STE-391.8 — CLAUDE.md structure block (M_d1b4b7: forward to 21 + 9)", () => { // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
  const claudeMd = (): string => readFileSync(join(REPO_ROOT, "CLAUDE.md"), "utf-8");

  test("the skills line counts 30 slash commands (21 user-invocable + 9 dispatch)", () => { // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
    expect(claudeMd()).toMatch(/30\s+slash commands\s+\(21\s+user-invocable\s+\+\s+9\s+dispatch/); // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
  });

  test("no stale 17-user-invocable token survives", () => {
    expect(claudeMd()).not.toMatch(/17\s+user-invocable/);
  });
});

// ---------------------------------------------------------------------------
// AC-STE-391.9 — live-tree ground truth the pins must agree with
// ---------------------------------------------------------------------------

// `user-invocable: false` is a frontmatter field, and a SKILL.md body may also
// quote it while documenting the fork contract — gate-check, spec-review, and
// tdd all do. Only the frontmatter declaration decides menu visibility, so the
// read is fenced to the leading `---` block.
//
// M109 AC-STE-395.1 renamed this predicate from `declaresDispatchOnly`: the
// predicate itself is unchanged, but the name became a lie the moment
// `/upgrade` joined the set — it is non-user-invocable WITHOUT being a
// `context: fork` dispatch child.
const declaresNonUserInvocable = (body: string): boolean => {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(body)?.[1] ?? "";
  return /^user-invocable:[ \t]*false[ \t]*$/m.test(frontmatter);
};

describe("AC-STE-391.9 — skills/ ground truth: 30 dirs, 21 user-invocable", () => { // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
  const skillDirs = (): string[] =>
    readdirSync(SKILLS_DIR).filter((name) => statSync(join(SKILLS_DIR, name)).isDirectory());

  test("30 skill directories, upgrade among them", () => { // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
    const dirs = skillDirs();
    expect(dirs.length).toBe(30); // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
    expect(dirs).toContain("upgrade");
  });

  test("exactly 21 skills are user-invocable (no `user-invocable: false`), upgrade NOT among them", () => { // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
    const userInvocable = skillDirs().filter(
      (dir) => !declaresNonUserInvocable(readFileSync(join(SKILLS_DIR, dir, "SKILL.md"), "utf-8")),
    );
    expect(userInvocable.length).toBe(21); // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
    expect(userInvocable).not.toContain("upgrade");
  });
});

// ---------------------------------------------------------------------------
// AC-STE-391.8 — the STE-384 drift allow-list carve-out, scoped + non-vacuous
// ---------------------------------------------------------------------------

describe("AC-STE-391.8 — legacy_paths.ts and skills/upgrade/SKILL.md are exempt", () => {
  test("a retired literal inside migrations/legacy_paths.ts does not trip the gate", () => {
    const root = makeFixtureTree({
      "adapters/_shared/src/migrations/legacy_paths.ts":
        'export const LEGACY_LOCKS_DIR = ".dpt-locks";\nexport const LEGACY_LEDGER_DIR = ".dev-process";\n',
    });
    expect(findRetiredLiterals([root])).toEqual([]);
    cleanup();
  });

  test("a retired literal inside skills/upgrade/SKILL.md does not trip the gate", () => {
    const root = makeFixtureTree({
      "skills/upgrade/SKILL.md":
        "Removes the retired `.dpt-locks/` folder and the `.dev-process/` ledger dir.\n",
    });
    expect(findRetiredLiterals([root])).toEqual([]);
    cleanup();
  });
});

describe("AC-STE-391.8 — the carve-out is SCOPED: the tripwire still fires elsewhere", () => {
  test("a sibling entry module in the SAME migrations dir still fires", () => {
    const root = makeFixtureTree({
      "adapters/_shared/src/migrations/entries/m104_legacy_state.ts":
        'const dir = ".dpt-locks";\n',
    });
    const survivors = findRetiredLiterals([root]);
    expect(survivors.length).toBe(1);
    expect(survivors[0]!.file).toBe(
      join(root, "adapters", "_shared", "src", "migrations", "entries", "m104_legacy_state.ts"),
    );
    cleanup();
  });

  test("another skill's SKILL.md still fires", () => {
    const root = makeFixtureTree({
      "skills/setup/SKILL.md": "Append `.dev-process/` to the project's `.gitignore`.\n",
    });
    expect(findRetiredLiterals([root]).map((s) => s.line)).toEqual([1]);
    cleanup();
  });

  test("the two exemptions differ from their firing twins ONLY by path — the carve-out is the variable", () => {
    const body = 'const legacy = ".dpt-locks";\n';
    const holds = makeFixtureTree({ "adapters/_shared/src/migrations/legacy_paths.ts": body });
    const fires = makeFixtureTree({ "adapters/_shared/src/migrations/index.ts": body });
    expect(findRetiredLiterals([holds])).toEqual([]);
    expect(findRetiredLiterals([fires]).map((s) => s.line)).toEqual([1]);
    cleanup();
  });
});

describe("AC-STE-391.8 — every new exemption states WHY, naming this FR", () => {
  test("the drift helper's comments name STE-391 and both carved-out paths", () => {
    const comments = readFileSync(DRIFT_HELPER, "utf-8")
      .split("\n")
      .filter((l) => /^\s*(\/\/|\*|\/\*)/.test(l))
      .join("\n");
    expect(comments).toMatch(/STE-391/);
    expect(comments).toMatch(/legacy_paths\.ts/);
    expect(comments).toMatch(/skills\/upgrade\/SKILL\.md/);
  });
});
