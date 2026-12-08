// STE-887 (M_569e22) — /ship-milestone runs the external release end to end.
//
//   AC-STE-887.1 — `adapters/_shared/src/release_commit_message.ts` is a front door
//                  over `releaseCommitMessage`: it reads the FRs bound to the plan's
//                  milestone (active and archived) and prints the release message;
//                  bad input refuses in the NFR-10 shape, exit 1, empty stdout.
//   AC-STE-887.2 — the `BREAKING CHANGE:` footer follows a bound `breaking: true` FR;
//                  a `--spans-file` yields one `Spans:` footer per line, in order.
//   AC-STE-887.3 — the skill's "External run" paragraph, directly after the
//                  Unversioned-run paragraph.
//   AC-STE-887.4 — step 7's two new bullets, directly after the `- **Footers** —` one.
//   AC-STE-887.6 — the reference documents the front door; in files mode its output
//                  is the old step-7 template plus the FRs: list STE-922 added, and it
//                  reproduces this repository's own v3.13.0 release message with that list.
//
// AC-STE-887.5 (the freeze admission) lives in m_2306b6-ste-618-live-proof-gate.test.ts.
// Every fixture is an invented project under the OS temp directory.

import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const PLUGIN = realpathSync(join(import.meta.dir, ".."));
const REPO = realpathSync(join(PLUGIN, "..", ".."));
const FRONT_DOOR = join(PLUGIN, "adapters", "_shared", "src", "release_commit_message.ts");
const SKILL = join(PLUGIN, "skills", "ship-milestone", "SKILL.md");
const REFERENCE = join(PLUGIN, "docs", "ship-milestone-reference.md");
const T = 30_000;

const SCRATCH = mkdtempSync(join(realpathSync(tmpdir()), "ste887-msg-"));
afterAll(() => {
  rmSync(SCRATCH, { recursive: true, force: true });
});

let seq = 0;

type Fr = { rel: string; milestone: string; title: string; breaking?: boolean; status?: string };

/** An invented project: one plan for `milestone`, plus the given FR files. */
function project(milestone: string, frs: Fr[]): string {
  const root = join(SCRATCH, `proj-${++seq}`);
  const put = (rel: string, text: string) => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text, "utf-8");
  };
  put(
    `specs/plan/${milestone}.md`,
    ["---", `milestone: ${milestone}`, "status: active", "codename: null", "---", "", "# Implementation Plan", "", `## ${milestone} — a fixture milestone`, ""].join("\n"),
  );
  for (const fr of frs) {
    const fm = ["---", `title: ${fr.title}`, `milestone: ${fr.milestone}`, `status: ${fr.status ?? "active"}`];
    if (fr.breaking !== undefined) fm.push(`breaking: ${fr.breaking}`);
    fm.push("---");
    put(fr.rel, `${fm.join("\n")}\n\n# ${fr.title}\n\n## Requirement\n\nA fixture requirement.\n`);
  }
  return root;
}

function run(cwd: string, args: string[]): { status: number | null; stdout: string; stderr: string } {
  const r = spawnSync("bun", ["run", FRONT_DOOR, ...args], { cwd, encoding: "utf-8" });
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

const M = "M_fx1a2b";
const PLAN = `specs/plan/${M}.md`;

/** A plain milestone: one active and one archived FR, neither breaking, plus an FR of another milestone. */
function plainProject(): string {
  return project(M, [
    { rel: "specs/frs/FX-101.md", milestone: M, title: "Widgets learn to count" },
    { rel: "specs/frs/archive/FX-102.md", milestone: M, title: "Gadgets stop double counting", breaking: false, status: "archived" },
    { rel: "specs/frs/FX-900.md", milestone: "M_zz9z9z", title: "Somebody else's break", breaking: true },
  ]);
}

/** The plain fixture's bound FRs, as the release body lists them (STE-922). */
const PLAIN_TITLES = ["Widgets learn to count", "Gadgets stop double counting"];

/**
 * The step-7 template from skills/ship-milestone/SKILL.md, rendered by hand,
 * with the `FRs:` list STE-922 (dpt#161 item 5) puts between the summary and
 * the footers. Amended by name from the old template, which had no list.
 */
function template(version: string, codename: string, summary: string, milestone: string, titles: string[], spans: string[] = []): string {
  const list = titles.length > 0 ? ["FRs:", ...titles.map((t) => `- ${t}`), ""] : [];
  return [`chore(release): v${version}`, "", summary, "", ...list, `Release: v${version} "${codename}"`, ...spans.map((s) => `Spans: ${s}`), `Refs: ${milestone}`].join("\n") + "\n";
}

// ===========================================================================
// AC-STE-887.1 — the front door
// ===========================================================================

describe("AC-STE-887.1 — release_commit_message.ts prints the release message", () => {
  test("a plain milestone prints subject, summary, Release and Refs, exit 0, nothing on stderr", () => {
    const root = plainProject();
    const r = run(root, [root, PLAN, "1.4.0", "--codename", "Plain Name", "--summary", "Widgets count once."]);
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    // Amended by name for STE-922: the body lists the bound FRs.
    expect(r.stdout).toBe('chore(release): v1.4.0\n\nWidgets count once.\n\nFRs:\n- Widgets learn to count\n- Gadgets stop double counting\n\nRelease: v1.4.0 "Plain Name"\nRefs: M_fx1a2b\n');
  }, T);

  test("Refs names the plan's frontmatter milestone", () => {
    const other = "M_qq7r8s";
    const root = project(other, [{ rel: "specs/frs/FX-201.md", milestone: other, title: "Sprockets align" }]);
    const r = run(root, [root, `specs/plan/${other}.md`, "2.0.1", "--codename", "Aligned", "--summary", "Sprockets align."]);
    expect(r.status).toBe(0);
    expect(r.stdout.trimEnd().split("\n").pop()).toBe("Refs: M_qq7r8s");
  }, T);

  test("an FR bound only from the archive still counts as bound", () => {
    const root = project(M, [{ rel: "specs/frs/archive/FX-301.md", milestone: M, title: "Archived only, breaks the API", breaking: true, status: "archived" }]);
    const r = run(root, [root, PLAN, "3.0.0", "--codename", "Archive Only", "--summary", "One archived FR."]);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("BREAKING CHANGE: Archived only, breaks the API\n");
  }, T);

  const refusalCases: Array<[string, (root: string, spans: string) => string[]]> = [
    ["a missing plan", (root) => [root, "specs/plan/M_nn0n0n.md", "1.4.0", "--codename", "Plain Name", "--summary", "s"]],
    ["a bad version (3.x)", (root) => [root, PLAN, "3.x", "--codename", "Plain Name", "--summary", "s"]],
    ["a missing --codename", (root) => [root, PLAN, "1.4.0", "--summary", "s"]],
    ["a missing --summary", (root) => [root, PLAN, "1.4.0", "--codename", "Plain Name"]],
    ["a --spans-file that does not exist", (root) => [root, PLAN, "1.4.0", "--codename", "Plain Name", "--summary", "s", "--spans-file", join(root, "no-such-spans.txt")]],
  ];
  for (const [what, args] of refusalCases) {
    test(`${what} refuses: exit 1, empty stdout, verdict / Remedy: / Context: on stderr`, () => {
      const root = plainProject();
      const r = run(root, args(root, ""));
      expect(r.status).toBe(1);
      expect(r.stdout).toBe("");
      const err = r.stderr.trim().split("\n");
      expect(err, `stderr was ${JSON.stringify(r.stderr)}`).toHaveLength(3);
      expect(err[0]!.trim().length).toBeGreaterThan(0);
      expect(err[0]).not.toMatch(/^(Remedy|Context):/);
      expect(err[1]).toMatch(/^Remedy: \S/);
      expect(err[2]).toMatch(/^Context: \S/);
    }, T);
  }

  test("a plan with no bound FR refuses: exit 1, empty stdout, NFR-10 shape naming the milestone", () => {
    const root = project(M, [{ rel: "specs/frs/FX-900.md", milestone: "M_zz9z9z", title: "Bound elsewhere" }]);
    const r = run(root, [root, PLAN, "1.4.0", "--codename", "Plain Name", "--summary", "s"]);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    const err = r.stderr.trim().split("\n");
    expect(err, `stderr was ${JSON.stringify(r.stderr)}`).toHaveLength(3);
    expect(err[0]).toContain(M);
    expect(err[1]).toMatch(/^Remedy: \S/);
    expect(err[2]).toMatch(/^Context: \S/);
  }, T);
});

// ===========================================================================
// AC-STE-887.2 — BREAKING CHANGE and Spans footers
// ===========================================================================

describe("AC-STE-887.2 — breaking and spans footers", () => {
  test("an active bound breaking: true FR adds BREAKING CHANGE: <title> as the last footer", () => {
    const root = project(M, [
      { rel: "specs/frs/FX-401.md", milestone: M, title: "Drop the legacy endpoint", breaking: true },
      { rel: "specs/frs/archive/FX-402.md", milestone: M, title: "A quiet fix", status: "archived" },
    ]);
    const r = run(root, [root, PLAN, "4.0.0", "--codename", "Clean Break", "--summary", "The old endpoint goes."]);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(
      'chore(release): v4.0.0\n\nThe old endpoint goes.\n\nFRs:\n- Drop the legacy endpoint\n- A quiet fix\n\nRelease: v4.0.0 "Clean Break"\nRefs: M_fx1a2b\nBREAKING CHANGE: Drop the legacy endpoint\n',
    );
  }, T);

  test("no bound breaking FR — not even one of another milestone — means no BREAKING CHANGE footer", () => {
    const root = plainProject();
    const r = run(root, [root, PLAN, "1.4.0", "--codename", "Plain Name", "--summary", "s"]);
    expect(r.status).toBe(0);
    expect(r.stdout).not.toContain("BREAKING CHANGE");
  }, T);

  test("a --spans-file with one <repo>@<version> per line yields one Spans: footer per line, in order, between Release and Refs", () => {
    const root = plainProject();
    const spans = join(root, "spans.txt");
    writeFileSync(spans, "zeta-api@2.3.0\nalpha-web@pending\n", "utf-8");
    const r = run(root, [root, PLAN, "1.4.0", "--codename", "Plain Name", "--summary", "s", "--spans-file", spans]);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('chore(release): v1.4.0\n\ns\n\nFRs:\n- Widgets learn to count\n- Gadgets stop double counting\n\nRelease: v1.4.0 "Plain Name"\nSpans: zeta-api@2.3.0\nSpans: alpha-web@pending\nRefs: M_fx1a2b\n');
  }, T);

  // Review finding (STE-887 audit): refusal #4's front door prints its footer lines as
  // `Spans: <repo>@<version>`, and the skill copies them from that stdout. A file
  // saved straight from it must not come out as `Spans: Spans: ...`.
  // Review finding (STE-887 Pass 2): a relative --spans-file resolves against projectRoot,
  // exactly as planPath does, never against the caller's working directory.
  test("a relative --spans-file resolves against projectRoot, as planPath does, from any working directory", () => {
    const root = plainProject();
    writeFileSync(join(root, "spans.txt"), "zeta-api@2.3.0\n", "utf-8");
    const elsewhere = mkdtempSync(join(tmpdir(), "ste887-cwd-"));
    const r = run(elsewhere, [root, PLAN, "1.4.0", "--codename", "Plain Name", "--summary", "s", "--spans-file", "spans.txt"]);
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("\nSpans: zeta-api@2.3.0\n");
  }, T);

  test("a --spans-file saved from refusal #4's stdout (lines already prefixed `Spans: `) is not prefixed twice", () => {
    const root = plainProject();
    const spans = join(root, "spans.txt");
    writeFileSync(spans, "Spans: zeta-api@v2.3.0\nalpha-web@pending\n", "utf-8");
    const r = run(root, [root, PLAN, "1.4.0", "--codename", "Plain Name", "--summary", "s", "--spans-file", spans]);
    expect(r.status).toBe(0);
    expect(r.stdout).not.toContain("Spans: Spans:");
    expect(r.stdout).toBe('chore(release): v1.4.0\n\ns\n\nFRs:\n- Widgets learn to count\n- Gadgets stop double counting\n\nRelease: v1.4.0 "Plain Name"\nSpans: zeta-api@v2.3.0\nSpans: alpha-web@pending\nRefs: M_fx1a2b\n');
  }, T);
});

// ===========================================================================
// AC-STE-887.3 — the External run paragraph
// ===========================================================================

const UNVERSIONED_MARKER = "**Unversioned run (`changelog_unversioned: true` in `## Docs`).**";
const EXTERNAL_MARKER = "**External run (`release.mode: external` in `specs/settings.yaml`).**";
const STEP1 = "### 1. Resolve milestone + FR list";

describe("AC-STE-887.3 — the skill's External run paragraph", () => {
  const lines = () => readFileSync(SKILL, "utf-8").split("\n");

  test("exactly one line opens with the External-run marker", () => {
    expect(lines().filter((l) => l.startsWith(EXTERNAL_MARKER))).toHaveLength(1);
  });

  test("it sits directly after the Unversioned-run paragraph and its blank line, then a blank line, then step 1", () => {
    const ls = lines();
    const u = ls.findIndex((l) => l.startsWith(UNVERSIONED_MARKER));
    expect(u, "control: the Unversioned-run paragraph is present").toBeGreaterThan(0);
    expect(ls[u + 1]).toBe("");
    expect(ls[u + 2]!.startsWith(EXTERNAL_MARKER), `line after the Unversioned region: ${JSON.stringify(ls[u + 2])}`).toBe(true);
    expect(ls[u + 3]).toBe("");
    expect(ls[u + 4]).toBe(STEP1);
  });

  test("it names version inference, codename resolution, refusal #3, release_config.ts at steps 4 and 7 writing no release file, the shipped_in: stamp as the only write besides docs, and the front door", () => {
    const p = lines().find((l) => l.startsWith(EXTERNAL_MARKER)) ?? "";
    expect(p).toMatch(/version inference \(step 2\)/);
    expect(p).toMatch(/codename resolution \(step 3\)/);
    expect(p).toContain("refusal #3");
    expect(p).toContain("release_config.ts");
    expect(p).toMatch(/[Ss]teps 4 and 7/);
    expect(p).toMatch(/no release file/);
    expect(p).toContain("shipped_in:");
    expect(p).toMatch(/only file write/);
    expect(p).toMatch(/docs/);
    expect(p).toContain("release_commit_message.ts");
  });
});

// ===========================================================================
// AC-STE-887.4 — step 7's two new bullets
// ===========================================================================

describe("AC-STE-887.4 — step 7 names the breaking footer and the front door", () => {
  const lines = () => readFileSync(SKILL, "utf-8").split("\n");

  test("the Breaking-change footer bullet directly follows the Footers bullet and names the footer and its trigger", () => {
    const ls = lines();
    const f = ls.findIndex((l) => l.startsWith("- **Footers** —"));
    expect(f, "control: the Footers bullet is present").toBeGreaterThan(0);
    expect(ls.filter((l) => l.startsWith("- **Breaking-change footer** —"))).toHaveLength(1);
    const b = ls[f + 1]!;
    expect(b.startsWith("- **Breaking-change footer** —"), `line after Footers: ${JSON.stringify(b)}`).toBe(true);
    expect(b).toContain("BREAKING CHANGE: <title>");
    expect(b).toContain("breaking: true");
  });

  test("the Message front door bullet follows it, names release_commit_message.ts for files and external mode, then the blank line and the git push paragraph", () => {
    const ls = lines();
    const f = ls.findIndex((l) => l.startsWith("- **Footers** —"));
    expect(ls.filter((l) => l.startsWith("- **Message front door** —"))).toHaveLength(1);
    const d = ls[f + 2]!;
    expect(d.startsWith("- **Message front door** —"), `second line after Footers: ${JSON.stringify(d)}`).toBe(true);
    expect(d).toContain("release_commit_message.ts");
    expect(d).toMatch(/files mode/);
    expect(d).toMatch(/external mode/);
    expect(ls[f + 3]).toBe("");
    expect(ls[f + 4]!.startsWith("**Does not run `git push`**")).toBe(true);
  });
});

// ===========================================================================
// AC-STE-887.6 — the reference, and byte-identity with the old template
// ===========================================================================

describe("AC-STE-887.6 — reference and byte-identity", () => {
  test("docs/ship-milestone-reference.md documents release_commit_message.ts and its refusals", () => {
    const doc = readFileSync(REFERENCE, "utf-8");
    const at = doc.indexOf("release_commit_message.ts");
    expect(at, "the reference names the front door").toBeGreaterThan(-1);
    const next = doc.indexOf("\n## ", at);
    const section = doc.slice(doc.lastIndexOf("\n## ", at), next === -1 ? doc.length : next);
    expect(section).toMatch(/refus/i);
    expect(section).toContain("--spans-file");
    expect(section).toMatch(/exit(s)? (code )?`?1`?/);
    expect(section, "the plan-with-no-bound-FR refusal").toMatch(/\bbound\b/i);
    expect(section, "the bad-version refusal").toMatch(/version/i);
  });

  test("a non-breaking fixture's message equals the step-7 template plus its FR list byte for byte", () => {
    const root = plainProject();
    const summary = "Widgets count once and gadgets stop doubling.";
    const r = run(root, [root, PLAN, "1.4.0", "--codename", "Plain Name", "--summary", summary]);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(template("1.4.0", "Plain Name", summary, M, PLAIN_TITLES));
  }, T);

  test("with spans, the message equals the template's Spans form plus its FR list byte for byte", () => {
    const root = plainProject();
    const spans = join(root, "spans.txt");
    writeFileSync(spans, "beta-svc@1.0.0\n", "utf-8");
    const r = run(root, [root, PLAN, "1.4.1", "--codename", "Plain Name", "--summary", "s", "--spans-file", spans]);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(template("1.4.1", "Plain Name", "s", M, PLAIN_TITLES, ["beta-svc@1.0.0"]));
  }, T);

  // Amended by name for STE-922: the stored commit predates the FR list, so the
  // expected message is that commit with its milestone's five FR titles added.
  test("on this repository it reproduces the v3.13.0 release commit 3f359171, plus its FR list", () => {
    const raw = spawnSync("git", ["-C", REPO, "cat-file", "commit", "3f359171"], { encoding: "utf-8" });
    expect(raw.status, raw.stderr).toBe(0);
    const message = raw.stdout.slice(raw.stdout.indexOf("\n\n") + 2);
    // git stores the message with its final newline, so the comparison below is byte for byte.
    expect(message.endsWith("\n"), "control: the stored message ends in one newline").toBe(true);
    const ls = message.slice(0, -1).split("\n");
    expect(ls[0], "control: the commit is the v3.13.0 release").toBe("chore(release): v3.13.0");
    expect(ls[1]).toBe("");
    const footerBlank = ls.lastIndexOf("");
    expect(footerBlank, "control: a footer block follows the body").toBeGreaterThan(2);
    const summary = ls.slice(2, footerBlank).join("\n");
    const r = run(REPO, [REPO, "specs/plan/archive/M_6802bc.md", "3.13.0", "--codename", "House Tools", "--summary", summary]);
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    const titles = [
      "Gate capture refuses bun test when package.json names another runner",
      "/ship-milestone releases a project whose releaser owns the version files",
      "The traceability row finds its matrix by heading and says when it cannot",
      "A worker name resolves a relative repository root",
      "acPrefix takes only the fields it reads",
    ];
    const footers = ls.slice(footerBlank + 1).join("\n");
    expect(r.stdout).toBe(`${ls.slice(0, footerBlank).join("\n")}\n\nFRs:\n${titles.map((t) => `- ${t}`).join("\n")}\n\n${footers}\n`);
  }, T);
});
