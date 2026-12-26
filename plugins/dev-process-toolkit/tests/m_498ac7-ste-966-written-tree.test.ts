// STE-966 — /ship-milestone grades the tree it commits.
// Scratch-project legs drive the front door only through its CLI.

import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { renderClosingLine } from "../adapters/_shared/src/test_count_parser";
import { dirname, join, resolve } from "node:path";

const PLUGIN = resolve(import.meta.dir, "..");
const DOOR = join(PLUGIN, "adapters/_shared/src/release_written_tree.ts");
const RECEIPT = join(PLUGIN, "adapters/_shared/src/gate_receipt.ts");
const SESSION = "ste966-test-session";
const TMP_BASE = realpathSync(tmpdir());

const made: string[] = [];
afterAll(() => {
  for (const d of made) spawnSync("rm", ["-rf", d]);
});

function spawnSync(cmd: string, args: string[], opts: { cwd?: string; env?: Record<string, string | undefined> } = {}) {
  const r = Bun.spawnSync([cmd, ...args], { cwd: opts.cwd, env: opts.env as Record<string, string>, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
}

function cleanEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env, CLAUDE_CODE_SESSION_ID: SESSION };
  for (const k of Object.keys(env)) if (k.startsWith("GIT_")) delete env[k];
  return env;
}

function git(d: string, ...args: string[]) {
  return spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd: d, env: cleanEnv() });
}

function door(args: string[]) {
  return spawnSync(process.execPath, ["run", DOOR, ...args], { env: cleanEnv() });
}

function waitNextSecond(what: string) {
  const start = Date.now();
  const target = Math.floor(start / 1000) * 1000 + 1100;
  while (Date.now() < target) {
    if (Date.now() - start > 5000) throw new Error(`timed out waiting for ${what}`);
  }
}

const SETTINGS = (ciOwned: boolean, outcomes: boolean) =>
  `schema_version: 1
min_dpt_version: 3.0.0
release:
  files:
    - path: CHANGELOG.md
      kind: changelog
    - path: README.md
      kind: regex
      pattern: "Latest: \\\\*\\\\*v(?<version>\\\\d+\\\\.\\\\d+\\\\.\\\\d+) — \\"(?<codename>[^\\"]+)\\""
      replace: "Latest: **v{version} — \\"{codename}\\""
${ciOwned ? "docs:\n  changelog_ci_owned: true\n" : ""}${outcomes ? "tracking:\n  gate_outcomes:\n    enabled: true\n" : ""}`;

// The one renderer of the closing line (AC-STE-545.5): never a second interpolation of the sentence.
const CLOSING = (n: number) => renderClosingLine({ total: n, failures: 0, errors: 0 });

interface Opts {
  ciOwned?: boolean;
  outcomes?: boolean;
  bad?: boolean;
  stackless?: boolean;
  noIgnore?: boolean;
  unreleased?: boolean;
  closing?: "ok" | "missing" | "double";
  total?: number; // total written in the 1.1.0 closing line
}

function project(o: Opts = {}): string {
  mkdirSync(TMP_BASE, { recursive: true });
  const d = mkdtempSync(join(TMP_BASE, "ste966-"));
  made.push(d);
  git(d, "init", "-q");
  mkdirSync(join(d, ".dpt"), { recursive: true });
  if (!o.noIgnore) writeFileSync(join(d, ".dpt/.gitignore"), "ledger/\n");
  mkdirSync(join(d, "specs"), { recursive: true });
  writeFileSync(join(d, "specs/settings.yaml"), SETTINGS(!!o.ciOwned, !!o.outcomes));
  writeFileSync(join(d, "CLAUDE.md"), "# Scratch\n\n## Task Tracking\n\nmode: none\n");
  if (!o.stackless) {
    writeFileSync(join(d, "package.json"), '{"name":"scratch","version":"1.0.0"}\n');
    mkdirSync(join(d, "tests"));
    writeFileSync(
      join(d, "tests/banner.test.ts"),
      `import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
test("banner names the version", () => {
  const want = readFileSync("EXPECTED_VERSION", "utf8").trim();
  expect(readFileSync("README.md", "utf8")).toContain("Latest: **v" + want + " ");
});
`,
    );
    writeFileSync(join(d, "EXPECTED_VERSION"), "1.0.0\n");
  }
  writeFileSync(join(d, "README.md"), `# Scratch\n\nLatest: **v1.0.0 — "Old"**\n`);
  writeFileSync(join(d, "CHANGELOG.md"), `# Changelog\n\n## [1.0.0] — 2026-01-01 — "Old"\n\n### Added\n\n- thing\n\n${CLOSING(1)}\n`);
  git(d, "add", "-A");
  git(d, "commit", "-q", "-m", "init");
  // simulate the release write
  const closing = o.closing ?? "ok";
  const closeLines = closing === "missing" ? "" : closing === "double" ? `${CLOSING(o.total ?? 1)}\n\n${CLOSING(o.total ?? 1)}\n` : `${CLOSING(o.total ?? 1)}\n`;
  const section = `## [1.1.0] — 2026-12-26 — "New"\n\n### Fixed\n\n- other\n\n${closeLines}\n`;
  const head = o.unreleased ? "## [Unreleased]\n\n" : "";
  writeFileSync(join(d, "CHANGELOG.md"), `# Changelog\n\n${head}${section}## [1.0.0] — 2026-01-01 — "Old"\n\n### Added\n\n- thing\n\n${CLOSING(1)}\n`);
  if (!o.bad) writeFileSync(join(d, "README.md"), `# Scratch\n\nLatest: **v1.1.0 — "New"**\n`);
  if (!o.stackless) writeFileSync(join(d, "EXPECTED_VERSION"), "1.1.0\n");
  return d;
}

function start(d: string) {
  return door(["start", d, "1.1.0"]);
}

function gateInto(d: string, out: string) {
  const env = cleanEnv();
  env.OUT = out;
  // The skill's shape: output by redirect, the exit code beside it in <output>.exit.
  const cmd = existsSync(join(d, "package.json"))
    ? 'bun test > "$OUT" 2>&1; echo $? > "$OUT.exit"'
    : 'echo "ran the gate: ok" > "$OUT" 2>&1; echo $? > "$OUT.exit"';
  return spawnSync("sh", ["-c", cmd], { cwd: d, env });
}

function receipt(d: string) {
  return spawnSync(process.execPath, ["run", RECEIPT, "gate-check", d], { env: cleanEnv() });
}

/** start, a real gate run into the issued path, a receipt newer than start. */
function prepare(d: string) {
  const s = start(d);
  expect(s.code).toBe(0);
  const out = s.out.trim();
  waitNextSecond("the clock to pass the record's second");
  gateInto(d, out);
  const r = receipt(d);
  expect(r.code).toBe(0);
  return out;
}

const changelog = (d: string) => readFileSync(join(d, "CHANGELOG.md"), "utf8");

describe("AC-STE-966.1 start", () => {
  test("AC-STE-966.1 writes a record under .dpt/ledger/ and prints a path under it", () => {
    const d = project();
    const s = start(d);
    expect(s.code).toBe(0);
    const p = s.out.trim();
    expect(p.startsWith(join(d, ".dpt/ledger") + "/") || p.startsWith(".dpt/ledger/")).toBe(true);
    const ledger = spawnSync("ls", [join(d, ".dpt/ledger")]);
    expect(ledger.out.length).toBeGreaterThan(0);
  });

  test("AC-STE-966.1 / .3 an unreadable release-file list refuses at start when a count line applies", () => {
    const d = project();
    const p = join(d, "specs/settings.yaml");
    writeFileSync(p, readFileSync(p, "utf8").replace(/\n\s+replace: .*\n/, "\n"));
    const s = start(d);
    expect(s.code).toBe(1);
    expect(s.err).toMatch(/release/i);
  });

  test("AC-STE-966.1 a new start issues a new path", () => {
    const d = project();
    const a = start(d).out.trim();
    const b = start(d).out.trim();
    expect(a.length).toBeGreaterThan(0);
    expect(b).not.toBe(a);
  });

  test("AC-STE-966.1 / .11 refuses when .dpt/ledger/ is not ignored", () => {
    const d = project({ noIgnore: true });
    const s = start(d);
    expect(s.code).toBe(1);
    expect(s.err).toMatch(/Refusing:|Remedy:/);
    expect(s.out.trim()).toBe("");
  });

  test("AC-STE-966.1 / .11 refuses naming the path of an untracked nested repo", () => {
    const d = project();
    mkdirSync(join(d, "vendored-nested"));
    git(join(d, "vendored-nested"), "init", "-q");
    writeFileSync(join(d, "vendored-nested/f.txt"), "x\n");
    const s = start(d);
    expect(s.code).toBe(1);
    expect(s.err).toContain("vendored-nested");
  });
});

describe("AC-STE-966.2 check refusals", () => {
  test("AC-STE-966.2(a) no start", () => {
    const d = project();
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toMatch(/Refusing:|Remedy:/);
  });

  test("AC-STE-966.2(b) / .11 a file written after start", () => {
    const d = project();
    const out = prepare(d);
    expect(out.length).toBeGreaterThan(0);
    writeFileSync(join(d, "late.txt"), "late\n");
    const c = door(["check", d]);
    expect(c.code).toBe(1);
  });

  test("AC-STE-966.2(c) output path empty", () => {
    const d = project();
    const out = start(d).out.trim();
    waitNextSecond("a receipt second after start");
    expect(receipt(d).code).toBe(0);
    writeFileSync(out, "");
    const c = door(["check", d]);
    expect(c.code).toBe(1);
  });

  test("AC-STE-966.2(c) output path never created", () => {
    const d = project();
    start(d);
    waitNextSecond("a receipt second after start");
    expect(receipt(d).code).toBe(0);
    const c = door(["check", d]);
    expect(c.code).toBe(1);
  });

  test("AC-STE-966.2(d) / .11 output copied to an old path, receipt made before start", () => {
    const d = project();
    expect(receipt(d).code).toBe(0);
    waitNextSecond("start to be newer than the receipt");
    const out = start(d).out.trim();
    gateInto(d, out);
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toMatch(/receipt/i);
  });

  test("AC-STE-966.2(e) a recorded gate outcome fail", () => {
    const d = project({ outcomes: true });
    const out = start(d).out.trim();
    waitNextSecond("a receipt second after start");
    gateInto(d, out);
    expect(receipt(d).code).toBe(0);
    const o = spawnSync(process.execPath, ["run", RECEIPT, "outcome", "gate-check", d, "fail"], { env: cleanEnv() });
    expect(o.code).toBe(0);
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toMatch(/fail/i);
  });

  test("AC-STE-966.2(f) red output names the failing test title", () => {
    const d = project({ bad: true });
    prepare(d);
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toContain("banner names the version");
  });

  test("AC-STE-966.2(g) / .11 truncated bun output on a detected stack", () => {
    const d = project();
    const out = prepare(d);
    const first = readFileSync(out, "utf8").split("\n")[0]!;
    writeFileSync(out, first + "\n");
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toMatch(/Refusing:|Remedy:/);
  });
});

describe("AC-STE-966.3 count line", () => {
  test("AC-STE-966.3 / .11 a differing total is rewritten, only that line", () => {
    const d = project({ total: 0 });
    prepare(d);
    const before = changelog(d);
    const c = door(["check", d]);
    expect(c.code).toBe(0);
    const expected = before.replace(
      `### Fixed\n\n- other\n\n${CLOSING(0)}\n`,
      `### Fixed\n\n- other\n\n${CLOSING(1)}\n`,
    );
    expect(expected).not.toBe(before);
    expect(changelog(d)).toBe(expected);
    expect(changelog(d)).toContain(`## [1.0.0] — 2026-01-01 — "Old"\n\n### Added\n\n- thing\n\n${CLOSING(1)}\n`);
  });

  test("AC-STE-966.3 / .11 a missing closing line is refused", () => {
    const d = project({ closing: "missing" });
    prepare(d);
    expect(door(["check", d]).code).toBe(1);
  });

  test("AC-STE-966.3 a doubled closing line is refused", () => {
    const d = project({ closing: "double" });
    prepare(d);
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toContain("more than one closing line");
  });

  test("AC-STE-966.3 / .11 [Unreleased] above the new section: the new section's line is rewritten", () => {
    const d = project({ total: 0, unreleased: true });
    prepare(d);
    const before = changelog(d);
    expect(door(["check", d]).code).toBe(0);
    const after = changelog(d);
    expect(after).toBe(before.replace(`- other\n\n${CLOSING(0)}\n`, `- other\n\n${CLOSING(1)}\n`));
    expect(after.startsWith("# Changelog\n\n## [Unreleased]\n\n## [1.1.0]")).toBe(true);
  });

  test("AC-STE-966.3 / .11 ci-owned changelog stays byte-unchanged", () => {
    const d = project({ ciOwned: true, total: 0 });
    prepare(d);
    const before = changelog(d);
    expect(door(["check", d]).code).toBe(0);
    expect(changelog(d)).toBe(before);
  });
});

describe("AC-STE-966.4 repeat check", () => {
  test("AC-STE-966.4 / .11 a repeated check after a pass answers from the record", () => {
    const d = project({ total: 0 });
    const out = prepare(d);
    expect(door(["check", d]).code).toBe(0);
    // the output is gone: only the record can answer now
    spawnSync("rm", ["-f", out]);
    const again = door(["check", d]);
    expect(again.code).toBe(0);
    expect(changelog(d)).toContain(CLOSING(1));
  });
});

describe("AC-STE-966.5 --no-count", () => {
  test("AC-STE-966.5 / .11 refused on a detected stack", () => {
    const d = project();
    prepare(d);
    const c = door(["check", d, "--no-count"]);
    expect(c.code).toBe(1);
    expect(c.err).toMatch(/Refusing:|Remedy:/);
  });

  test("AC-STE-966.5 accepted on a stackless project without --driven", () => {
    const d = project({ stackless: true });
    prepare(d);
    const c = door(["check", d, "--no-count"]);
    expect(c.code).toBe(0);
    expect(c.out).toMatch(/not graded by code/);
  });

  test("AC-STE-966.5 a stackless project with neither flag is refused, naming both flags", () => {
    const d = project({ stackless: true });
    prepare(d);
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toContain("--stack");
    expect(c.err).toContain("--no-count");
    // A command to paste: the front door's own path, the verb and this checkout.
    expect(c.err).toContain(`release_written_tree.ts check ${d} --no-count`);
    expect(c.err).toContain(`release_written_tree.ts check ${d} --stack <name>`);
  });

  test("AC-STE-966.5 refused with --driven", () => {
    const d = project({ stackless: true });
    prepare(d);
    const c = door(["check", d, "--no-count", "--driven"]);
    expect(c.code).toBe(1);
    expect(c.err).toContain("driven");
  });

  test("AC-STE-966.5 refused on empty output", () => {
    const d = project({ stackless: true });
    const out = start(d).out.trim();
    waitNextSecond("a receipt second after start");
    writeFileSync(out, "");
    expect(receipt(d).code).toBe(0);
    expect(door(["check", d, "--no-count"]).code).toBe(1);
  });
});

describe("skill, freeze test and docs text", () => {
  const skill = readFileSync(join(PLUGIN, "skills/ship-milestone/SKILL.md"), "utf8");

  test("AC-STE-966.6 the written-tree region sits between the Token Stats rollup and git add", () => {
    const tokenIdx = skill.indexOf("**Render the `## Token Stats` rollup.**");
    const addIdx = skill.indexOf("`git add` the expected-modified set");
    expect(tokenIdx).toBeGreaterThan(0);
    expect(addIdx).toBeGreaterThan(tokenIdx);
    const markerIdx = skill.toLowerCase().indexOf("written tree", tokenIdx);
    expect(markerIdx).toBeGreaterThan(tokenIdx);
    expect(markerIdx).toBeLessThan(addIdx);
    const region = skill.slice(markerIdx, addIdx);
    expect(region).toContain("release_written_tree.ts start");
    expect(region).toContain("release_written_tree.ts check");
    expect(region).toMatch(/> \S+ 2>&1/);
    expect(region).toContain("GATE FAILED");
    expect(region).toContain("both runs");
  });

  test("AC-STE-966.7 refusal #3 no longer forbids a second gate run", () => {
    expect(skill).not.toContain("Never run the gate a second time");
    expect(skill).toContain("written-tree run grades the committed tree");
  });

  test("AC-STE-966.8 the freeze test carries the ruling", () => {
    const t = readFileSync(join(PLUGIN, "tests/m_2306b6-ste-618-live-proof-gate.test.ts"), "utf8");
    expect(t).toContain("the release orchestrator under the owner's delegation, 2026-12-26, dpt#200");
  });

  test("AC-STE-966.9 the reference documents the step and its limit", () => {
    const doc = readFileSync(join(PLUGIN, "docs/ship-milestone-reference.md"), "utf8");
    expect(doc).toContain("release_written_tree.ts");
    expect(doc).toContain("stops mistakes, not");
  });
});

describe("AC-STE-966.10 regression", () => {
  test("AC-STE-966.10 a bad bump turns the banner test red and check refuses naming it", () => {
    const d = project({ bad: true });
    const out = prepare(d);
    expect(readFileSync(out, "utf8")).toMatch(/banner names the version/);
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toContain("banner names the version");
  });

  test("AC-STE-966.10 / .11 a consistent bump passes", () => {
    const d = project();
    prepare(d);
    expect(door(["check", d]).code).toBe(0);
  });
});

// Code-review round fixes (Phase 3 Stage B, Pass 2): every failure refuses in
// the NFR-10 shape, and nothing the record names leaves the checkout.
describe("AC-STE-966.1/.2/.3 hardening", () => {
  const recordFile = (d: string) => join(d, ".dpt/ledger/release-written-tree.json");
  const tamper = (d: string, patch: Record<string, unknown>) => {
    const rec = JSON.parse(readFileSync(recordFile(d), "utf8"));
    writeFileSync(recordFile(d), JSON.stringify({ ...rec, ...patch }));
  };

  test("AC-STE-966.2 check with no root prints the usage line and exits 2", () => {
    const c = door(["check"]);
    expect(c.code).toBe(2);
    expect(c.err).toContain("usage");
  });

  test("AC-STE-966.1 start in a folder that is no git repository says so", () => {
    const d = mkdtempSync(join(TMP_BASE, "ste966-nogit-"));
    made.push(d);
    const s = start(d);
    expect(s.code).toBe(1);
    expect(s.err).toMatch(/not a git repository/i);
  });

  test("AC-STE-966.1 a refusal for an unignored ledger leaves no new .dpt/ledger folder", () => {
    const d = project({ noIgnore: true });
    expect(start(d).code).toBe(1);
    expect(existsSync(join(d, ".dpt/ledger"))).toBe(false);
  });

  test("AC-STE-966.3 a CHANGELOG the record names but the tree lacks is a refusal, not a crash", () => {
    const d = project({ total: 0 });
    prepare(d);
    tamper(d, { changelogPath: "NOPE.md" });
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toContain("Refusing:");
  });

  test("AC-STE-966.3 a CHANGELOG path outside the checkout is refused", () => {
    const d = project({ total: 0 });
    prepare(d);
    tamper(d, { changelogPath: "../escape.md" });
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toMatch(/outside/i);
    expect(existsSync(join(d, "..", "escape.md"))).toBe(false);
  });

  test("AC-STE-966.2 an output path outside the ledger is refused", () => {
    const d = project();
    prepare(d);
    tamper(d, { output: join(d, "README.md") });
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toMatch(/outside/i);
  });
});

describe("AC-STE-966.2/.3 containment reads real paths", () => {
  test("AC-STE-966.3 inside(): a ..name child is inside, ../ and a link out are not", async () => {
    const { inside } = await import("../adapters/_shared/src/release_written_tree.ts");
    const base = mkdtempSync(join(TMP_BASE, "ste966-inside-"));
    made.push(base);
    const out = mkdtempSync(join(TMP_BASE, "ste966-outside-"));
    made.push(out);
    writeFileSync(join(base, "..foo.md"), "x");
    spawnSync("ln", ["-s", out, join(base, "link")]);
    expect(inside(base, join(base, "..foo.md"))).toBe(true);
    expect(inside(base, join(base, "sub", "new.out"))).toBe(true);
    expect(inside(base, join(base, "..", "x.md"))).toBe(false);
    expect(inside(base, join(base, "link", "x.md"))).toBe(false);
    expect(inside(base, base)).toBe(false);
  });

  test("AC-STE-966.2 check run through a symlinked alias of the root is not refused as outside", () => {
    const d = project();
    prepare(d);
    const alias = join(mkdtempSync(join(TMP_BASE, "ste966-alias-")), "root");
    made.push(dirname(alias));
    spawnSync("ln", ["-s", d, alias]);
    const c = door(["check", alias]);
    expect(c.err).not.toMatch(/outside/i);
    expect(c.code).toBe(0);
  });
});

describe("AC-STE-966.2 a red run never passes: bun errors and the exit code", () => {
  const BUN_ERROR_OUT = "tests/a.test.ts:\n(pass) a\n(pass) b\n(pass) c\n\n# Unhandled error between tests\n\n 3 pass\n 0 fail\n 1 error\nRan 3 tests across 1 file. [5.00ms]\n";

  test("AC-STE-966.2 the shared bun parser reads the N error line", async () => {
    const { parseTestOutput } = await import("../adapters/_shared/src/test_count_parser");
    const r = parseTestOutput(BUN_ERROR_OUT, "bun");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.count).toEqual({ total: 3, failures: 0, errors: 1, skipped: 0 });
  });

  test("AC-STE-966.2 the shared bun parser reads the plural `N errors` line as the one errors key", async () => {
    const { parseTestOutput } = await import("../adapters/_shared/src/test_count_parser");
    const r = parseTestOutput(BUN_ERROR_OUT.replace(" 1 error\n", " 2 errors\n"), "bun");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.count).toEqual({ total: 3, failures: 0, errors: 2, skipped: 0 });
  });

  test("AC-STE-966.2 deliver evidence: a bun error counts as a fail without costing a pass", async () => {
    const { deriveRunCounts } = await import("../adapters/_shared/src/deliver_stage_evidence");
    expect(deriveRunCounts({ output: BUN_ERROR_OUT, stack: "bun" })).toEqual({ ok: true, pass: 3, fail: 1, skip: 0 });
  });

  test("AC-STE-966.2 an error outside the tests is refused", () => {
    const d = project();
    const out = prepare(d);
    writeFileSync(out, BUN_ERROR_OUT);
    writeFileSync(out + ".exit", "1\n");
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toMatch(/1 errors?/);
  });

  test("AC-STE-966.2 an all-green output with a non-zero exit code is refused", () => {
    const d = project();
    const out = prepare(d);
    writeFileSync(out + ".exit", "3\n");
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toContain("exit");
  });

  test("AC-STE-966.2 a missing exit code is refused", () => {
    const d = project();
    const out = prepare(d);
    rmSync(out + ".exit", { force: true });
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toContain(".exit");
  });
});

describe("AC-STE-966.5 declared commands first; a guessed stack that cannot read the output allows the flags", () => {
  const PYTEST_OUT = "============================= test session starts ==============================\ncollected 1 item\n\ntests/test_a.py .                                                        [100%]\n\n============================== 1 passed in 0.01s ===============================\n";
  const GO_OUT = "ok  \texample.com/app\t0.012s\n";
  const declarePytest = (d: string) => {
    const p = join(d, "specs/settings.yaml");
    writeFileSync(p, readFileSync(p, "utf8") + "verification:\n  test_commands:\n    - stack: pytest\n      command: [\"pytest\"]\n");
    git(d, "add", "-A");
    git(d, "commit", "-q", "-m", "declare pytest");
  };
  const feed = (out: string, text: string) => {
    writeFileSync(out, text);
    writeFileSync(out + ".exit", "0\n");
  };

  test("AC-STE-966.5 a declared pytest stack is used before the package.json guess", () => {
    const d = project();
    declarePytest(d);
    feed(prepare(d), PYTEST_OUT);
    const c = door(["check", d]);
    expect(c.err).toBe("");
    expect(c.code).toBe(0);
    expect(c.out).toContain("graded 1 tests");
  });

  test("AC-STE-966.5 a declared stack still refuses --no-count", () => {
    const d = project();
    declarePytest(d);
    feed(prepare(d), PYTEST_OUT);
    expect(door(["check", d, "--no-count"]).code).toBe(1);
  });

  test("AC-STE-966.5 a guessed bun stack that cannot read the output: --no-count is accepted", () => {
    const d = project();
    feed(prepare(d), GO_OUT);
    const c = door(["check", d, "--no-count"]);
    expect(c.code).toBe(0);
    expect(c.out).toMatch(/not graded by code/);
  });

  test("AC-STE-966.5 a guessed bun stack that cannot read the output: without a flag the refusal names both ways on", () => {
    const d = project();
    feed(prepare(d), GO_OUT);
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toContain("--stack");
    expect(c.err).toContain("--no-count");
  });

  test("AC-STE-966.5 a cut-off bun run (bun's own marks, no summary) is an incomplete run: --no-count is refused", () => {
    const d = project();
    const out = prepare(d);
    feed(out, "bun test v1.3.14 (d1632b29)\n\ntests/banner.test.ts:\n(pass) banner names the version [1.00ms]\n");
    const c = door(["check", d, "--no-count"]);
    expect(c.code).toBe(1);
    expect(c.err).toMatch(/incomplete run/);
    expect(c.err).toMatch(/again/);
    expect(c.err).not.toContain("verification.test_commands");
    expect(door(["check", d]).err).toMatch(/incomplete run/);
  });

  test("AC-STE-966.5 a guess whose runner marks are unknown says so and names declaring the command", () => {
    const d = project({ stackless: true });
    writeFileSync(join(d, "Cargo.toml"), "[package]\nname = \"x\"\nversion = \"0.1.0\"\n");
    git(d, "add", "-A");
    git(d, "commit", "-q", "-m", "cargo");
    feed(prepare(d), "============================== 1 passed in 0.01s ===============================\n");
    const c = door(["check", d, "--stack", "pytest"]);
    expect(c.code).toBe(1);
    expect(c.err).not.toContain("reads the output");
    expect(c.err).toContain("verification.test_commands");
  });

  test("AC-STE-966.5 a guessed bun stack that reads the output still refuses --no-count", () => {
    const d = project();
    prepare(d);
    expect(door(["check", d, "--no-count"]).code).toBe(1);
  });
});

describe("AC-STE-966.3 a partial run never passes or shrinks the count", () => {
  const feed = (out: string, text: string) => {
    writeFileSync(out, text);
    writeFileSync(out + ".exit", "0\n");
  };

  test("AC-STE-966.3 a run of 0 tests is refused", () => {
    const d = project({ total: 0 });
    feed(prepare(d), " 0 pass\n 0 fail\nRan 0 tests across 1 file. [1.00ms]\n");
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toMatch(/0 tests/);
  });

  test("AC-STE-966.3 a filtered run (bun's `N filtered out`) is refused", () => {
    const d = project({ total: 0 });
    feed(prepare(d), "(pass) banner names the version\n\n 1 pass\n 5 filtered out\n 0 fail\nRan 1 test across 1 file. [1.00ms]\n");
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toContain("filtered out");
  });

  test("AC-STE-966.3 a total below the closing line's is refused, naming both counts", () => {
    const d = project({ total: 500 });
    prepare(d);
    const before = changelog(d);
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toContain("500");
    expect(c.err).toContain("--lower-total 1");
    expect(changelog(d)).toBe(before);
  });

  test("AC-STE-966.3 --lower-total naming the run's count accepts the lower count and rewrites the line", () => {
    const d = project({ total: 2 });
    prepare(d);
    const c = door(["check", d, "--lower-total", "1"]);
    expect(c.code).toBe(0);
    expect(changelog(d)).toContain(`- other\n\n${CLOSING(1)}\n`);
  });

  test("AC-STE-966.3 --lower-total is refused in a driven run", () => {
    const d = project({ total: 2 });
    prepare(d);
    const c = door(["check", d, "--lower-total", "1", "--driven"]);
    expect(c.code).toBe(1);
    expect(c.err).toContain("driven");
  });

  test("AC-STE-966.3 --lower-total naming another count is refused", () => {
    const d = project({ total: 2 });
    prepare(d);
    expect(door(["check", d, "--lower-total", "3"]).code).toBe(1);
  });
});

describe("AC-STE-966.2 gate_commands: reuse — the step line's own log is graded", () => {
  const stepLine = (log: string, exit = 0) =>
    `dpt-gate-step: test exit ${exit} — ok, log ${log}, read the log on failure, receipt /x/r.json sha256:${"a".repeat(64)}\n`;
  // The door's own log name: the run's start time (ISO, ':' and '.' as '-'), a random part, the label.
  const logName = (at: Date) => `${at.toISOString().replace(/[:.]/g, "-")}-abcd1234-test.log`;
  const feed = (out: string, text: string) => {
    writeFileSync(out, text);
    writeFileSync(out + ".exit", "0\n");
  };

  test("AC-STE-966.2 a step line naming this run's log in the project's step folder is graded from that log", () => {
    const d = project({ total: 0 });
    const out = prepare(d);
    const real = readFileSync(out, "utf8");
    const dir = join(d, ".dpt/ledger/gate-steps", SESSION);
    mkdirSync(dir, { recursive: true });
    const log = join(dir, logName(new Date()));
    writeFileSync(log, real);
    feed(out, stepLine(log));
    const c = door(["check", d]);
    expect(c.err).toBe("");
    expect(c.code).toBe(0);
    expect(c.out).toContain("graded 1 tests");
  });

  test("AC-STE-966.2 a step line naming a log outside the step folder is the project's own text: its log is never read", () => {
    const d = project({ total: 0 });
    const out = prepare(d);
    const elsewhere = join(mkdtempSync(join(TMP_BASE, "ste966-log-")), "run.log");
    made.push(dirname(elsewhere));
    writeFileSync(elsewhere, readFileSync(out, "utf8"));
    feed(out, stepLine(elsewhere));
    const c = door(["check", d]);
    // Nothing in the saved output itself is a test run, so it is refused, and never graded from that log.
    expect(c.code).toBe(1);
    expect(c.out).not.toContain("graded");
  });

  test("AC-STE-966.2 a step line with a non-zero exit is refused", () => {
    const d = project({ total: 0 });
    const out = prepare(d);
    const dir = join(d, ".dpt/ledger/gate-steps", SESSION);
    mkdirSync(dir, { recursive: true });
    const log = join(dir, logName(new Date()));
    writeFileSync(log, readFileSync(out, "utf8"));
    feed(out, stepLine(log, 1));
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toContain("exit 1");
  });

  test("AC-STE-966.2 a log whose name says it started before `start` is refused though it was written after", () => {
    const d = project({ total: 0 });
    const out = prepare(d);
    const dir = join(d, ".dpt/ledger/gate-steps", SESSION);
    mkdirSync(dir, { recursive: true });
    const log = join(dir, logName(new Date(Date.now() - 3_600_000)));
    writeFileSync(log, readFileSync(out, "utf8"));
    feed(out, stepLine(log));
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toContain("not this run's");
  });

  const stepInFolder = (d: string, out: string, label: string, exit: number) => {
    const dir = join(d, ".dpt/ledger/gate-steps", SESSION);
    mkdirSync(dir, { recursive: true });
    const log = join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}-abcd1234-${label}.log`);
    writeFileSync(log, exit === 0 ? "ok\n" : "1 problem\n");
    return `dpt-gate-step: ${label} exit ${exit} — x, log ${log}, read the log on failure, receipt /x/r.json sha256:${"b".repeat(64)}\n`;
  };

  test("AC-STE-966.2 a red lint step before a green bun run is refused: the door's exit always counts", () => {
    const d = project({ total: 0 });
    const out = prepare(d);
    const green = readFileSync(out, "utf8");
    feed(out, stepInFolder(d, out, "lint", 1) + green);
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toContain("exit 1");
  });

  test("AC-STE-966.2 a red tests step before a green bun run is refused", () => {
    const d = project({ total: 0 });
    const out = prepare(d);
    const green = readFileSync(out, "utf8");
    feed(out, stepInFolder(d, out, "tests", 1) + green);
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toContain("step tests");
  });

  test("AC-STE-966.2 a full-form reuse line before a green run is refused", () => {
    const d = project({ total: 0 });
    const out = prepare(d);
    const green = readFileSync(out, "utf8");
    feed(out, "dpt-reuse: tests — 1 pass (stored run 2026-12-26T10:00:00Z, exit 0, /x/r.json)\n" + green);
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toContain("reuse");
  });

  test("AC-STE-966.2 a reused stored run (dpt-reuse:) graded nothing on this tree and is refused", () => {
    const d = project({ total: 0 });
    feed(prepare(d), "dpt-reuse: test — 1 pass (stored run 2026-12-26T10:00:00Z, exit 0, /x/r.json)\n");
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toContain("reuse");
  });
});

describe("AC-STE-966.5 several declared commands: each its own output and exit file", () => {
  const PY = (failed: number, passed: number) =>
    `============================= test session starts ==============================\ncollected ${failed + passed} items\n\n========================= ${failed ? `${failed} failed, ` : ""}${passed} passed in 0.02s ==========================\n`;
  const declareTwoPytest = (d: string) => {
    const p = join(d, "specs/settings.yaml");
    writeFileSync(p, readFileSync(p, "utf8") + "verification:\n  test_commands:\n    - stack: pytest\n      command: [\"pytest\", \"unit\"]\n    - stack: pytest\n      command: [\"pytest\", \"integration\"]\n");
    git(d, "add", "-A");
    git(d, "commit", "-q", "-m", "declare two pytest commands");
  };
  /** start + receipt, then the two entry files written as given (null = not written). */
  const run = (d: string, one: [string, string] | null, two: [string, string] | null) => {
    const out = prepare(d);
    for (const [i, e] of [[1, one], [2, two]] as const) {
      if (e === null) continue;
      writeFileSync(`${out}.${i}`, e[0]);
      writeFileSync(`${out}.${i}.exit`, e[1]);
    }
    return out;
  };

  test("AC-STE-966.5 start prints the exact command for every declared entry", () => {
    const d = project({ total: 0 });
    declareTwoPytest(d);
    const s = start(d);
    const out = s.out.trim();
    expect(s.err).toContain(`pytest unit > ${out}.1 2>&1; echo $? > ${out}.1.exit`);
    expect(s.err).toContain(`pytest integration > ${out}.2 2>&1; echo $? > ${out}.2.exit`);
  });

  test("AC-STE-966.5 a red first entry fails the run though the second is green", () => {
    const d = project({ total: 0 });
    declareTwoPytest(d);
    run(d, [PY(1, 4), "1\n"], [PY(0, 3), "0\n"]);
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toContain("declared entry 1");
  });

  test("AC-STE-966.5 a missing entry output is refused by name, with the command to paste", () => {
    const d = project({ total: 0 });
    declareTwoPytest(d);
    const out = run(d, [PY(0, 4), "0\n"], null);
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toContain("declared entry 2");
    expect(c.err).toContain(`pytest integration > ${out}.2 2>&1`);
  });

  test("AC-STE-966.5 a green entry output with a non-zero exit is refused by name", () => {
    const d = project({ total: 0 });
    declareTwoPytest(d);
    run(d, [PY(0, 4), "0\n"], [PY(0, 3), "2\n"]);
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toContain("declared entry 2");
    expect(c.err).toContain("exit 2");
  });

  test("AC-STE-966.5 every entry green: each parsed with its own stack, counts added", () => {
    const d = project({ total: 0 });
    declareTwoPytest(d);
    run(d, [PY(0, 4), "0\n"], [PY(0, 3), "0\n"]);
    const c = door(["check", d]);
    expect(c.err).toBe("");
    expect(c.code).toBe(0);
    expect(c.out).toContain("graded 7 tests");
  });
});

describe("AC-STE-966.2/.3 a project's own printed lines never block its release", () => {
  test("AC-STE-966.2 a green run whose tests print door-like and filtered-like lines passes", () => {
    const d = project({ total: 0 });
    const out = prepare(d);
    const real = readFileSync(out, "utf8");
    const printed = "dpt-reuse: printed by a test\ndpt-gate-step: printed by a test\n3 filtered out\n";
    writeFileSync(out, printed + real);
    expect(readFileSync(out, "utf8").startsWith("dpt-reuse: printed by a test\n")).toBe(true);
    const c = door(["check", d]);
    expect(c.err).toBe("");
    expect(c.code).toBe(0);
    expect(c.out).toContain("graded 1 tests");
  });
});

describe("AC-STE-966.3 colour codes never hide a counter", () => {
  test("AC-STE-966.3 a coloured `1 filtered out` line (FORCE_COLOR) is still read and refused", () => {
    const d = project({ total: 0 });
    const out = prepare(d);
    writeFileSync(out, "\x1b[32m(pass)\x1b[0m banner names the version\n\n\x1b[32m 1 pass\x1b[0m\n\x1b[2m 1 filtered out\x1b[0m\n 0 fail\nRan 1 test across 1 file. \x1b[2m[1.00ms]\x1b[0m\n");
    writeFileSync(out + ".exit", "0\n");
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toContain("filtered out");
  });
});

describe("AC-STE-966.2/.5 door lines in entry files, the last `, log `, a quoted output path", () => {
  const PY = "============================= test session starts ==============================\ncollected 4 items\n\n============================== 4 passed in 0.02s ===============================\n";
  const declareTwo = (d: string) => {
    const p = join(d, "specs/settings.yaml");
    writeFileSync(p, readFileSync(p, "utf8") + "verification:\n  test_commands:\n    - stack: pytest\n      command: [\"pytest\", \"unit\"]\n    - stack: pytest\n      command: [\"pytest\", \"integration\"]\n");
    git(d, "add", "-A");
    git(d, "commit", "-q", "-m", "declare two");
  };
  const stepLog = (d: string, label: string) => {
    const dir = join(d, ".dpt/ledger/gate-steps", SESSION);
    mkdirSync(dir, { recursive: true });
    const log = join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}-abcd1234-${label}.log`);
    writeFileSync(log, "1 problem\n");
    return log;
  };

  test("AC-STE-966.5 a red door step line inside an entry's file is refused, naming the entry", () => {
    const d = project({ total: 0 });
    declareTwo(d);
    const out = prepare(d);
    const log = stepLog(d, "lint");
    writeFileSync(`${out}.1`, `dpt-gate-step: lint exit 1 — 1 problem, log ${log}, read the log on failure, receipt /x/r.json sha256:${"c".repeat(64)}\n` + PY);
    writeFileSync(`${out}.1.exit`, "0\n");
    writeFileSync(`${out}.2`, PY);
    writeFileSync(`${out}.2.exit`, "0\n");
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toContain("declared entry 1");
    expect(c.err).toContain("run the printed command itself");
  });

  test("AC-STE-966.5 an entry file holding only a full-form reuse line is refused, naming the entry", () => {
    const d = project({ total: 0 });
    declareTwo(d);
    const out = prepare(d);
    writeFileSync(`${out}.1`, PY);
    writeFileSync(`${out}.1.exit`, "0\n");
    writeFileSync(`${out}.2`, "dpt-reuse: tests — 4 passed (stored run 2026-12-26T10:00:00Z, exit 0, /x/r.json)\n");
    writeFileSync(`${out}.2.exit`, "0\n");
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toContain("declared entry 2");
  });

  test("AC-STE-966.2 a red step whose own summary holds `, log ` is still the door's: the last `, log ` names the log", () => {
    const d = project({ total: 0 });
    const out = prepare(d);
    const green = readFileSync(out, "utf8");
    const log = stepLog(d, "lint");
    writeFileSync(out, `dpt-gate-step: lint exit 1 — lint: found 1, log /nowhere/x.log, read the log on failure, receipt /x/r.json sha256:${"d".repeat(64)}`.replace(", read the log on failure", `, log ${log}, read the log on failure`) + "\n" + green);
    writeFileSync(out + ".exit", "0\n");
    const c = door(["check", d]);
    expect(c.code).toBe(1);
    expect(c.err).toContain("exit 1");
  });

  test("AC-STE-966.5 the printed command quotes the output path when it holds a space", async () => {
    const { entryCommand } = await import("../adapters/_shared/src/release_written_tree.ts");
    expect(entryCommand("/a b/out", 1, ["pytest", "unit"])).toBe("pytest unit > '/a b/out.1' 2>&1; echo $? > '/a b/out.1.exit'");
  });
});

describe("AC-STE-966.2 door step lines through a symlinked project root", () => {
  /** A link to the project root, as macOS gives every path under /tmp; the door writes real paths. */
  const aliasOf = (d: string) => {
    const alias = join(mkdtempSync(join(TMP_BASE, "ste966-alias-")), "root");
    made.push(dirname(alias));
    spawnSync("ln", ["-s", d, alias]);
    return alias;
  };
  const realStep = (d: string, exit: number, body: string) => {
    const dir = join(d, ".dpt/ledger/gate-steps", SESSION);
    mkdirSync(dir, { recursive: true });
    const log = join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}-abcd1234-tests.log`);
    writeFileSync(log, body);
    return `dpt-gate-step: tests exit ${exit} — x, log ${log}, read the log on failure, receipt /x/r.json sha256:${"e".repeat(64)}\n`;
  };

  test("AC-STE-966.2 a red step (real log path) before a green run is refused when check is given the link", () => {
    const d = project({ total: 0 });
    const out = prepare(d);
    const green = readFileSync(out, "utf8");
    writeFileSync(out, realStep(d, 1, "1 problem\n") + green);
    writeFileSync(out + ".exit", "0\n");
    const c = door(["check", aliasOf(d)]);
    expect(c.code).toBe(1);
    expect(c.err).toContain("exit 1");
  });

  test("AC-STE-966.2 a good run through the door (real log path) passes when check is given the link", () => {
    const d = project({ total: 0 });
    const out = prepare(d);
    const green = readFileSync(out, "utf8");
    writeFileSync(out, realStep(d, 0, green));
    writeFileSync(out + ".exit", "0\n");
    const c = door(["check", aliasOf(d)]);
    expect(c.err).toBe("");
    expect(c.code).toBe(0);
    expect(c.out).toContain("graded 1 tests");
  });
});
