// M124 / STE-466 — "/best-practices management skill + /setup manifest
// seeding".
//
// RED-first pins for the new user-invocable `skills/best-practices/SKILL.md`
// (mirror of the /deps idiom, minus `sync`), the probe-#57 count surfaces
// (user-invocable 17→18, total 25→26), the /setup seeding step (STE-303
// re-entrant diff-approval pattern), and the STE-465 module's exported
// closed-enum consts (`KNOWN_KEYS` / `LIST_KEYS`) the SKILL's validation
// flows consume.
//
// PIN DISCIPLINE (docs/patterns.md Pattern 31, house M123 precedent
// `m123-ste-464-deliver-skill.test.ts`):
//   * count pins are LINE-SCOPED to the exact lines probe #57 reads (README
//     line 3, CLAUDE.md line 15) and mirror the probe's own regexes.
//   * the on-disk ground truth (26 dirs / 18 user-invocable) is OBSERVED via
//     `readdirSync` + the fenced-frontmatter predicate copied verbatim from
//     `m108-ste-391-docs-pins.test.ts`.
//   * the NFR-1 line cap is PARSED from `skill-nfr-1-length.test.ts` rather
//     than restated — a legitimate cap bump must not strand this suite on a
//     stale integer while the canonical loop stays authoritative.
//   * the skills/ STE-token ceiling sits at ZERO headroom (246/246, see
//     `shipped-prose-no-internal-namespace.test.ts`), so the new SKILL body
//     and the new /setup section are pinned to carry NO tracker-ID tokens —
//     an absence paired with presence floors on the same extractions.

import { describe, expect, test } from "bun:test";
import {
  readDiagramIntroCount,
  readDiagramNodes,
} from "../adapters/_shared/src/readme_surface_reachability";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const REPO_ROOT = join(PLUGIN_ROOT, "..", "..");

const SKILLS_DIR = join(PLUGIN_ROOT, "skills");
const BP_SKILL = join(SKILLS_DIR, "best-practices", "SKILL.md");
const SETUP_SKILL = join(SKILLS_DIR, "setup", "SKILL.md");
const SKILL_ANATOMY = join(PLUGIN_ROOT, "docs", "skill-anatomy.md");

const README = join(REPO_ROOT, "README.md");
const CLAUDE_MD = join(REPO_ROOT, "CLAUDE.md");
const TECH_SPEC = join(REPO_ROOT, "specs", "technical-spec.md");
const TESTING_SPEC = join(REPO_ROOT, "specs", "testing-spec.md");

const MODULE_PATH_LITERAL = "adapters/_shared/src/best_practices_manifest.ts";

function mustRead(path: string): string {
  expect({ path, exists: existsSync(path) }).toEqual({ path, exists: true });
  return readFileSync(path, "utf8");
}

const bp = (): string => mustRead(BP_SKILL);
const setup = (): string => mustRead(SETUP_SKILL);

// Fenced-frontmatter read + predicate, verbatim from
// m108-ste-391-docs-pins.test.ts — only the frontmatter block decides menu
// visibility; SKILL bodies may quote `user-invocable: false` in prose.
const declaresNonUserInvocable = (body: string): boolean => {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(body)?.[1] ?? "";
  return /^user-invocable:[ \t]*false[ \t]*$/m.test(frontmatter);
};

const skillDirs = (): string[] =>
  readdirSync(SKILLS_DIR).filter((name) => statSync(join(SKILLS_DIR, name)).isDirectory());

const stripHtmlComments = (content: string): string =>
  content.replace(/<!--[\s\S]*?-->/g, "");

/** The `## <name>` H2 section body, up to the next H2 (or EOF). */
function h2Section(body: string, name: string): string {
  const re = new RegExp(`(?:^|\\n)## ${name}[ \\t]*\\n([\\s\\S]*?)(?=\\n## |$)`);
  const m = re.exec(body);
  expect({ heading: `## ${name}`, found: m !== null }).toEqual({
    heading: `## ${name}`,
    found: true,
  });
  return m![1]!;
}

/** The /setup best-practices seeding step section (### Nx heading → next ###/##). */
function setupSeedingSection(): string {
  const m = setup().match(
    // Line-anchored: the `### N.`-style heading line itself must name best
    // practices; the section runs to the next ###/## heading (or EOF).
    /^###[ \t]+\d+[a-z]?\.[ \t]+[^\n]*[Bb]est[- ]practices[^\n]*\n[\s\S]*?(?=\n###?#?[ \t]|$(?![\s\S]))/m,
  );
  expect({ seedingStepHeading: m !== null }).toEqual({ seedingStepHeading: true });
  return m![0]!;
}

// The single line of `body` matching `anchor` (uniqueness asserted) —
// content-anchored per the gate-check-public-surface-count-drift idiom.
function onlyLine(body: string, anchor: RegExp): string {
  const hits = body.split("\n").filter((line) => anchor.test(line));
  expect({ anchor: String(anchor), hits: hits.length }).toEqual({
    anchor: String(anchor),
    hits: 1,
  });
  return hits[0]!;
}

// ---------------------------------------------------------------------------
// AC-STE-466.1 — skills/best-practices/SKILL.md exists, mirrors /deps
// ---------------------------------------------------------------------------

describe("AC-STE-466.1 — skills/best-practices/SKILL.md exists and is user-invocable", () => {
  test("the skill file exists", () => {
    expect({ path: BP_SKILL, exists: existsSync(BP_SKILL) }).toEqual({
      path: BP_SKILL,
      exists: true,
    });
  });

  test("frontmatter names the skill and carries a description", () => {
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(bp())?.[1] ?? "";
    expect(frontmatter).toMatch(/^name: best-practices$/m);
    expect(frontmatter).toMatch(/^description: .+/m);
  });

  test("no `user-invocable: false` in the frontmatter — /best-practices is on the slash menu", () => {
    expect(declaresNonUserInvocable(bp())).toBe(false);
  });
});

describe("AC-STE-466.1 — /deps idiom mirror: router + four subcommand sections", () => {
  test("the four H2 sections exist: add / edit / delete / list", () => {
    const body = bp();
    for (const name of ["add", "edit", "delete", "list"]) {
      expect(body).toMatch(new RegExp(`(?:^|\\n)## ${name}[ \\t]*(?:\\n|$)`));
    }
  });

  test("no `## sync` section — sync is a /deps-only concern (no checkouts here)", () => {
    // Absence paired with a presence floor: the router's Supported list is
    // pinned to exactly the four subcommands below.
    expect(bp()).not.toMatch(/(?:^|\n)## sync\b/);
  });

  test("the subcommand router refuses unknown subcommands with the four-item Supported list", () => {
    const body = bp();
    expect(body).toContain("unknown subcommand");
    expect(body).toMatch(/Supported: add \| edit \| delete \| list\b/);
  });

  test("the manifest path and STE-465 module path are named; YAML is never hand-authored", () => {
    const body = bp();
    expect(body).toContain("specs/best-practices.yaml");
    expect(body).toContain(MODULE_PATH_LITERAL);
    expect(body).toMatch(/[Nn]ever author `specs\/best-practices\.yaml` YAML by hand/);
  });

  test("all mutations route through the module helpers (readManifest/writeManifest/addEntry/removeEntry/findEntry)", () => {
    const body = bp();
    for (const helper of [
      "readManifest",
      "writeManifest",
      "addEntry",
      "removeEntry",
      "findEntry",
    ]) {
      expect(body).toContain(helper);
    }
  });

  test("write flows are commit-producing: branch gate + chore(specs) commit subject", () => {
    const body = bp();
    expect(body).toContain("requireCommittableBranch");
    expect(body).toMatch(/branch_gate_/);
    expect(body).toMatch(/chore\(specs\):[^\n]*best[- ]practices/);
  });
});

describe("AC-STE-466.1 — on-disk ground truth: 30 skill dirs, 21 user-invocable", () => { // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
  test("30 skill directories, best-practices among them", () => { // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
    const dirs = skillDirs();
    expect(dirs.length).toBe(30); // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
    expect(dirs).toContain("best-practices");
  });

  test("exactly 21 skills are user-invocable, best-practices among them; the fork/dispatch set is 9 (M125)", () => { // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
    const dirs = skillDirs();
    const userInvocable = dirs.filter(
      (dir) => !declaresNonUserInvocable(readFileSync(join(SKILLS_DIR, dir, "SKILL.md"), "utf-8")),
    );
    expect(userInvocable.length).toBe(21); // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
    expect(userInvocable).toContain("best-practices");
    expect(dirs.length - userInvocable.length).toBe(9);
  });
});

describe("AC-STE-466.1 — README count surfaces (probe #57's exact lines)", () => {
  const readmeLines = (): string[] => mustRead(README).split("\n");

  test("line 3 pitch reads `21 commands, 8 agents` (probe #57 parses line index 2)", () => { // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
    const line3 = readmeLines()[2] ?? "";
    expect(line3).toMatch(/21\s+commands?,\s+8\s+agents?/); // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
  });

  test("the lifecycle prose states the DIAGRAM's node count, derived", () => {
    // STE-567: the sentence promised 18 skills over a fifteen-node diagram.
    // It now states the diagram's own count, and the 21 user-invocable total
    // lives on README L3 where probe #57 grades it against CLAUDE.md's split.
    const body = mustRead(README);
    expect(readDiagramIntroCount(body)).toBe(readDiagramNodes(body).length);
    expect(onlyLine(body, /^A Claude Code plugin that adds/)).toMatch(
      /\b21 commands\b/, // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
    );
  });

  test("the repo-tree skills row reads `30 (21 + 9)` with `(21 user-invocable + 9 internal forks)`", () => { // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
    const rows = readmeLines().filter((l) => l.includes("── skills/"));
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row).toMatch(/30\s+\(21\s*\+\s*9\)/); // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
    expect(row).toMatch(/\(21 user-invocable \+ 9 internal forks\)/); // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
  });

  test("`Nine additional skills` — the dispatch count moved with setup-template (M125)", () => {
    expect(mustRead(README)).toMatch(/Nine additional skills/);
  });
});

describe("AC-STE-466.1 — CLAUDE.md count surfaces (probe #57 reads them by content)", () => {
  test("the skills row: 30 slash commands (21 user-invocable + 9 dispatch …)", () => { // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
    // Content-anchored, not `split("\\n")[14]`. Probe #57 read this row off a
    // fixed index until STE-567 de-anchored it; a pin on the index outlived
    // the coupling it recorded.
    const rows = mustRead(CLAUDE_MD)
      .split("\n")
      .filter((l) => /^├── skills\//.test(l));
    expect(rows).toHaveLength(1);
    const line15 = rows[0]!;
    expect(line15).toMatch(/^├── skills\//);
    expect(line15).toMatch(/30\s+slash commands?/); // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
    expect(line15).toMatch(/\(21\s+user-invocable\s*\+\s*9\s+dispatch/); // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
  });

  test("the agents row is untouched: 8 subagent templates", () => {
    expect(mustRead(CLAUDE_MD)).toMatch(/8 subagent templates/);
  });
});

describe("AC-STE-466.1 — remaining count surfaces", () => {
  test("specs/technical-spec.md skills row: 21 user-invocable SKILL.md files", () => { // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
    expect(mustRead(TECH_SPEC)).toMatch(/21 user-invocable SKILL\.md files/); // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
  });

  test("specs/testing-spec.md v2-minimal row: all 30 skills", () => { // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
    expect(mustRead(TESTING_SPEC)).toMatch(/all 30 skills/); // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
  });

  test("docs/skill-anatomy.md canonical-example line: the other 29 skills", () => { // Amended by AC-STE-719.14 (M_d1b4b7): 27 -> 28, /retro carries no allowed-tools — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
    const lines = mustRead(SKILL_ANATOMY)
      .split("\n")
      .filter((l) => l.includes("canonical read-only example"));
    expect(lines).toHaveLength(1);
    expect(lines[0]!).toMatch(/the other 29 skills/); // Amended by AC-STE-719.14 (M_d1b4b7): 27 -> 28, /retro carries no allowed-tools — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
  });
});

// Meta-meta pins — house M108→M109→M123 pattern: the shipped count-pin
// suites must be RE-KEYED to the new 18 / 26 forms, not deleted and not left
// green on stale numbers. Substring pins sidestep regex double-escaping.
describe("AC-STE-466.1 — shipped count-pin suites re-key to the 21 / 30 forms (M_1e0717)", () => { // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
  const testSrc = (name: string): string => mustRead(join(import.meta.dir, name));

  for (const suite of [
    "gate-check-public-surface-count-drift.test.ts",
    "m109-ste-395-delist-upgrade.test.ts",
    "m123-ste-464-deliver-skill.test.ts",
  ]) {
    test(`${suite} carries the new live-tree literals`, () => {
      const src = testSrc(suite);
      expect(src).toContain("21 commands"); // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
      expect(src).toContain("all 30 skills"); // Amended by AC-STE-719.14 (M_d1b4b7) — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
      expect(src).toContain("the other 29 skills"); // Amended by AC-STE-719.14 (M_d1b4b7): 27 -> 28, /retro carries no allowed-tools — Amended for /doc-review (outside contribution, AC id pending): one more user-invocable skill
    });
  }
});

// ---------------------------------------------------------------------------
// AC-STE-466.2 — Socratic add/edit flows + STE-465-module validation
// ---------------------------------------------------------------------------

describe("AC-STE-466.2 — add and edit flows are Socratic (AskUserQuestion, one per step)", () => {
  test("the add section declares the Socratic flow with AskUserQuestion prompts", () => {
    const add = h2Section(bp(), "add");
    expect(add).toMatch(/Socratic flow/);
    expect(add).toContain("AskUserQuestion");
    expect(add).toMatch(/Bare-prose questions are forbidden/);
  });

  test("the edit section declares the Socratic flow with AskUserQuestion prompts", () => {
    const edit = h2Section(bp(), "edit");
    expect(edit).toMatch(/Socratic flow/);
    expect(edit).toContain("AskUserQuestion");
  });

  test("probe #43 auto-scope: the SKILL carries a Socratic scope trigger", () => {
    // socratic_loop_uses_ask_user_question scopes on `socratic: true`
    // frontmatter OR a `Pattern 26` body citation — the FR requires the
    // probe to pick this SKILL up automatically.
    const raw = bp();
    const inScope =
      /^\s*socratic:\s*true\s*$/m.test(raw) ||
      /\bPattern 26\b/.test(stripHtmlComments(raw));
    expect({ socraticScopeTrigger: inScope }).toEqual({ socraticScopeTrigger: true });
  });

  test("probe #43 requirements: body cites the canonical protocol doc", () => {
    expect(stripHtmlComments(bp())).toContain("docs/auto-mode-protocol.md");
  });
});

describe("AC-STE-466.2 — shape errors refuse; invalid entries are never written", () => {
  test("the SKILL surfaces BestPracticesManifestShapeError verbatim (NFR-10 canonical refusal)", () => {
    const body = bp();
    expect(body).toContain("BestPracticesManifestShapeError");
    expect(body).toMatch(/verbatim/);
    expect(body).toMatch(/NFR-10/);
  });

  test("the write path fails closed — validation refusals abort before writeManifest", () => {
    expect(bp()).toMatch(/fails? closed/);
  });

  test("the STE-465 module exports the closed-enum consts the flows validate against", async () => {
    // Currently module-private — this drives the RED state for the export
    // surface the SKILL's add/edit field prompts consume.
    const mod: Record<string, unknown> = await import(
      "../adapters/_shared/src/best_practices_manifest"
    );
    // Amended by AC-STE-878.2 (M_43bc84): the closed schema gains `max_bytes`.
    // Amended by AC-STE-879.3 (M_43bc84): the closed schema gains `sha256`.
    expect([...(mod.KNOWN_KEYS as string[])].sort()).toEqual(
      ["max_bytes", "name", "notes", "path", "scope", "sha256", "topics"],
    );
    expect(mod.LIST_KEYS).toEqual(["scope", "topics"]);
  });
});

// ---------------------------------------------------------------------------
// AC-STE-466.3 — /setup optional seeding step (STE-303 re-entrant pattern)
// ---------------------------------------------------------------------------

describe("AC-STE-466.3 — /setup gains an optional best-practices seeding step", () => {
  test("a numbered step heading names best practices", () => {
    expect(setup()).toMatch(/^###\s+\d+[a-z]?\.\s+[^\n]*[Bb]est[- ]practices/m);
  });

  test("the step names the manifest path and routes writes through the STE-465 module", () => {
    const section = setupSeedingSection();
    expect(section).toContain("specs/best-practices.yaml");
    expect(section).toMatch(/best_practices_manifest/);
  });

  test("re-entrant pattern: existing manifest is the baseline, proposal shown as a unified diff", () => {
    const section = setupSeedingSection();
    expect(section).toMatch(/baseline/i);
    expect(section).toMatch(/unified[- ]diff/i);
  });

  test("the approval gate prompts via AskUserQuestion with approve and cancel branches", () => {
    const section = setupSeedingSection();
    expect(section).toContain("AskUserQuestion");
    expect(section).toMatch(/approve/i);
    expect(section).toMatch(/cancel/i);
  });

  test("cancel keeps the file untouched", () => {
    expect(setupSeedingSection()).toMatch(/untouched/);
  });

  test("the step is optional (opt-in / skippable)", () => {
    expect(setupSeedingSection()).toMatch(/opt-in|optional|skip/i);
  });
});

// ---------------------------------------------------------------------------
// AC-STE-466.4 — NFR-1 line caps + zero-headroom STE-token ceiling
// ---------------------------------------------------------------------------

describe("AC-STE-466.4 — NFR-1 line cap green on every touched SKILL", () => {
  // Parse the canonical cap from skill-nfr-1-length.test.ts so a legitimate
  // cap bump cannot strand this suite on a stale integer.
  const cap = (): number => {
    const src = mustRead(join(import.meta.dir, "skill-nfr-1-length.test.ts"));
    const m = /const SKILL_LINE_CAP = (\d+);/.exec(src);
    expect({ capParsed: m !== null }).toEqual({ capParsed: true });
    return Number(m![1]);
  };

  test("skills/best-practices/SKILL.md is within the canonical cap", () => {
    expect(bp().split("\n").length).toBeLessThanOrEqual(cap());
  });

  test("skills/setup/SKILL.md stays within the canonical cap after the seeding step", () => {
    expect(setup().split("\n").length).toBeLessThanOrEqual(cap());
  });
});

describe("AC-STE-466.4 — skills/ STE-token ceiling at zero headroom (246/246)", () => {
  test("the new SKILL body carries NO tracker-ID tokens", () => {
    const tokens = bp().match(/\bSTE-\d+\b/g) ?? [];
    expect(tokens).toEqual([]);
  });

  test("the new /setup seeding section carries NO tracker-ID tokens", () => {
    const tokens = setupSeedingSection().match(/\bSTE-\d+\b/g) ?? [];
    expect(tokens).toEqual([]);
  });
});
