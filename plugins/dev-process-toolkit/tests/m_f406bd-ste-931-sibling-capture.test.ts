// STE-931 (M_f406bd) — a dirty checkout gets its skip baseline from a clean
// sibling worktree.
//
// Every fixture is a real git repository under the OS temp dir, with real
// `git worktree` siblings. The gate in each is a trivial `bun test` file with
// one pass and one parked test, so a correct capture counts exactly 1 skip.
// The fixture's test file writes `$GATE_MARKER` when the runner loads it, so
// "refused before the gate ran" is observable from outside the tree.

import { afterAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { renderStageEvidence } from "../adapters/_shared/src/deliver_stage_evidence";
import { parseCaptureArgs, runCapture } from "../adapters/_shared/src/capture_skip_baseline";
import { captureSkipBaseline } from "../adapters/_shared/src/skip_baseline";
import { skipBaselinePath } from "../adapters/_shared/src/dpt_paths";
import {
  readCheckoutId,
  readSkipBaseline,
  renderSkipVerdict,
  resolveTrunkSha,
} from "../adapters/_shared/src/skip_baseline";

const PLUGIN_ROOT = resolve(import.meta.dir, "..");
const REPO_ROOT = resolve(PLUGIN_ROOT, "..", "..");
const CLI = join(PLUGIN_ROOT, "adapters/_shared/src/capture_skip_baseline.ts");
const T = 180_000;

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const TEMP_DIRS: string[] = [];

function tempDir(label: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `ste931-${label}-`)));
  TEMP_DIRS.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of TEMP_DIRS.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function git(cwd: string, args: string[]): string {
  const proc = Bun.spawnSync(
    [
      "git",
      "-c", "user.email=t@t.test",
      "-c", "user.name=t",
      "-c", "commit.gpgsign=false",
      "-c", "core.hooksPath=/dev/null",
      ...args,
    ],
    { cwd, stdout: "pipe", stderr: "pipe" },
  );
  if (proc.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${proc.stderr.toString()}`);
  }
  return proc.stdout.toString().trim();
}

interface Repo {
  readonly root: string;
  readonly sha: string;
}

let repoSeq = 0;

/** A repository on `main`, one commit, whose gate counts exactly 1 skip. */
function makeRepo(): Repo {
  const root = tempDir(`repo${repoSeq++}`);
  writeFileSync(join(root, "package.json"), `${JSON.stringify({ name: "ste931", private: true })}\n`);
  writeFileSync(join(root, ".gitignore"), ".dpt/\n");
  mkdirSync(join(root, "tests"), { recursive: true });
  writeFileSync(
    join(root, "tests", "one.test.ts"),
    [
      'import { expect, test } from "bun:test";',
      'import { writeFileSync } from "node:fs";',
      'if (process.env.GATE_MARKER) writeFileSync(process.env.GATE_MARKER, "ran\\n");',
      'test("passes", () => { expect(1 + 1).toBe(2); });',
      // spelled in two pieces: the suite-wide static skip scan (AC-STE-616.16) reads source lines
      "test" + '.skip("parked", () => {});',
      "",
    ].join("\n"),
  );
  git(root, ["init", "-q", "-b", "main"]);
  git(root, ["add", "-A"]);
  git(root, ["commit", "-q", "-m", "chore: fixture"]);
  return { root, sha: git(root, ["rev-parse", "HEAD"]) };
}

let wtSeq = 0;

/** A clean detached worktree at the trunk sha — the sibling, or a plain checkout. */
function detached(repo: Repo): string {
  const dir = join(tempDir(`wt${wtSeq++}`), "tree");
  git(repo.root, ["worktree", "add", "-q", "--detach", dir, repo.sha]);
  return dir;
}

/** Like `detached`, but the tree lives under a directory whose name contains a space. */
function detachedSpaced(repo: Repo): string {
  const dir = join(tempDir(`wt${wtSeq++} with space`), "tree");
  git(repo.root, ["worktree", "add", "-q", "--detach", dir, repo.sha]);
  return dir;
}

/** A feature worktree on its own branch, dirtied by one untracked file. */
function dirtyFeature(repo: Repo): string {
  const dir = join(tempDir(`feat${wtSeq++}`), "tree");
  git(repo.root, ["worktree", "add", "-q", "-b", `feat/x${wtSeq}`, dir, repo.sha]);
  writeFileSync(join(dir, "stray.txt"), "untracked work\n");
  return dir;
}

function runFor(args: string[], marker?: string): { code: number | null; out: string; err: string } {
  const proc = Bun.spawnSync(["bun", "run", CLI, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    timeout: 120_000,
    env: { ...process.env, ...(marker === undefined ? {} : { GATE_MARKER: marker }) },
  });
  return { code: proc.exitCode, out: proc.stdout.toString(), err: proc.stderr.toString() };
}

function markerPath(): string {
  return join(tempDir("marker"), "gate-ran");
}

function thrown(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("expected the call to refuse, but it returned");
}

function storeText(root: string): string {
  return readFileSync(skipBaselinePath(root), "utf-8");
}

function writeStore(root: string, envelopeId: string, recordId: string, sha: string, skipped: number, capturedAt: string, extra: Record<string, unknown> = {}): void {
  const file = skipBaselinePath(root);
  mkdirSync(dirname(file), { recursive: true });
  const record = { sha, skipped, capturedAt, checkoutId: recordId, ...extra };
  writeFileSync(
    file,
    `${JSON.stringify({ version: 2, checkoutId: envelopeId, baselines: { [sha]: record } }, null, 2)}\n`,
  );
}

function storedRecord(root: string, sha: string): Record<string, unknown> {
  return (JSON.parse(storeText(root)) as { baselines: Record<string, Record<string, unknown>> }).baselines[sha]!;
}

// ---------------------------------------------------------------------------
// AC-STE-931.1
// ---------------------------------------------------------------------------

describe("AC-STE-931.1 — a plain capture from a dirty tree refuses with the sibling route", () => {
  test("refusal names the worktree route and never stash; nothing is written", () => {
    const repo = makeRepo();
    const tree = detached(repo);
    writeFileSync(join(tree, "stray.txt"), "dirty\n");

    const message = thrown(() => runCapture(tree));

    expect(message).toContain("git worktree add --detach");
    expect(message).toMatch(/prepar\w* .*(like|as) this (checkout|tree)/i);
    expect(message).toContain("--for");
    expect(message).toContain("git worktree remove");
    expect(message.toLowerCase()).not.toContain("stash");
    expect(existsSync(skipBaselinePath(tree))).toBe(false);
  }, T);

  test("the remedy's capture command quotes the --for path", () => {
    const repo = makeRepo();
    const tree = detachedSpaced(repo);
    writeFileSync(join(tree, "stray.txt"), "dirty\n");

    const message = thrown(() => runCapture(tree));

    expect(tree).toContain(" ");
    expect(message).toContain(`--for "${tree}"`);
    expect(message).not.toMatch(/--for [^"\s]/);
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-931.2
// ---------------------------------------------------------------------------

describe("AC-STE-931.2 — a plain capture from a clean off-sha tree refuses", () => {
  test("remedy keeps git checkout <sha>, names --for, never stash", () => {
    const repo = makeRepo();
    const tree = detached(repo);
    git(tree, ["commit", "-q", "--allow-empty", "-m", "feat: ahead"]);

    const message = thrown(() => runCapture(tree));

    expect(message).toMatch(new RegExp(`git (-C \\S+ )?checkout ${repo.sha}`));
    expect(message).toContain("--for");
    expect(message.toLowerCase()).not.toContain("stash");
    expect(existsSync(skipBaselinePath(tree))).toBe(false);
  }, T);

  test("the remedy's capture command quotes the --for path", () => {
    const repo = makeRepo();
    const tree = detachedSpaced(repo);
    git(tree, ["commit", "-q", "--allow-empty", "-m", "feat: ahead"]);

    const message = thrown(() => runCapture(tree));

    expect(tree).toContain(" ");
    expect(message).toContain(`--for "${tree}"`);
    expect(message).not.toMatch(/--for [^"\s]/);
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-931.3
// ---------------------------------------------------------------------------

describe("AC-STE-931.3 — --for measures in the sibling and records for the feature checkout", () => {
  let memo: { repo: Repo; sibling: string; feature: string; run: ReturnType<typeof runFor> } | null = null;
  function arranged() {
    if (memo !== null) return memo;
    const repo = makeRepo();
    const sibling = detached(repo);
    const feature = dirtyFeature(repo);
    memo = { repo, sibling, feature, run: runFor([sibling, "--for", feature]) };
    return memo;
  }

  test("exits 0 and writes one record, keyed by the trunk sha, with the feature checkout's ids", () => {
    const { repo, feature, run } = arranged();
    expect(run.code, run.err).toBe(0);
    const store = JSON.parse(storeText(feature)) as { checkoutId: string; baselines: Record<string, Record<string, unknown>> };
    const id = readFileSync(join(feature, ".dpt", "ledger", "checkout-id"), "utf-8").trim();
    expect(Object.keys(store.baselines)).toEqual([repo.sha]);
    expect(store.checkoutId).toBe(id);
    expect(store.baselines[repo.sha]!.checkoutId).toBe(id);
    expect(store.baselines[repo.sha]!.skipped).toBe(1);
  }, T);

  test("the record carries measuredIn.path = the sibling's real path, and the feature reads it ok", () => {
    const { repo, sibling, feature } = arranged();
    const rec = storedRecord(feature, repo.sha);
    expect(rec.measuredIn).toEqual({ path: realpathSync(sibling) });
    const back = readSkipBaseline(feature);
    expect(back.status).toBe("ok");
  }, T);

  test("nothing is written under the sibling", () => {
    const { sibling, run } = arranged();
    expect(run.code, run.err).toBe(0);
    expect(existsSync(join(sibling, ".dpt"))).toBe(false);
    expect(existsSync(skipBaselinePath(sibling))).toBe(false);
  }, T);

  test("the command prints the sha, the count and both paths", () => {
    const { repo, sibling, feature, run } = arranged();
    expect(run.code, run.err).toBe(0);
    expect(run.out).toContain(repo.sha);
    expect(run.out).toMatch(/\b1 skip/);
    expect(run.out).toContain(realpathSync(sibling));
    expect(run.out).toContain(realpathSync(feature));
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-931.4
// ---------------------------------------------------------------------------

describe("AC-STE-931.4 — --for refuses before the gate runs, each with its own text", () => {
  interface Case {
    readonly name: string;
    readonly expectText: RegExp;
    readonly build: () => { sibling: string; target: string };
  }

  const cases: Case[] = [
    {
      name: "the target is not a git work tree",
      expectText: /not a git/i,
      build: () => {
        const repo = makeRepo();
        return { sibling: detached(repo), target: tempDir("plain-dir") };
      },
    },
    {
      name: "the target is the measuring tree",
      expectText: /same (tree|checkout|worktree|directory)|itself|measuring tree/i,
      build: () => {
        const repo = makeRepo();
        const sibling = detached(repo);
        return { sibling, target: sibling };
      },
    },
    {
      name: "the two trees belong to different repositories",
      expectText: /repositor/i,
      build: () => {
        const a = makeRepo();
        const b = makeRepo();
        return { sibling: detached(a), target: dirtyFeature(b) };
      },
    },
    {
      name: "the target has no trunk to measure against",
      expectText: /trunk/i,
      build: () => {
        const repo = makeRepo();
        const sibling = detached(repo);
        const target = detached(repo);
        writeFileSync(join(target, "stray.txt"), "dirty\n");
        // No protected trunk left in the repository: rename `main` away.
        git(repo.root, ["branch", "-m", "main", "dev"]);
        return { sibling, target };
      },
    },
    {
      name: "the sibling's HEAD is not the sha",
      expectText: /HEAD/,
      build: () => {
        const repo = makeRepo();
        const sibling = detached(repo);
        git(sibling, ["commit", "-q", "--allow-empty", "-m", "feat: ahead"]);
        return { sibling, target: dirtyFeature(repo) };
      },
    },
    {
      name: "the sibling's tree is dirty",
      expectText: /clean/i,
      build: () => {
        const repo = makeRepo();
        const sibling = detached(repo);
        writeFileSync(join(sibling, "stray.txt"), "dirty\n");
        return { sibling, target: dirtyFeature(repo) };
      },
    },
  ];

  const texts: string[] = [];

  for (const c of cases) {
    test(c.name, () => {
      const { sibling, target } = c.build();
      const marker = markerPath();
      const before = readdirSync(target).sort();
      const run = runFor([sibling, "--for", target], marker);

      expect(run.code, `expected a refusal; stdout: ${run.out}`).not.toBe(0);
      expect(run.err).toMatch(c.expectText);
      expect(run.err.toLowerCase()).not.toContain("stash");
      expect(existsSync(marker), "the gate ran before the refusal").toBe(false);
      expect(existsSync(skipBaselinePath(target)), "a store was written into the target").toBe(false);
      expect(readdirSync(target).sort()).toEqual(before);
      texts.push(run.err.replaceAll(sibling, "<S>").replaceAll(target, "<T>").trim());
    }, T);
  }

  for (const [label, tail] of [["no value at all", []], ["a following flag instead of a value", ["--something"]]] as const) {
    test(`--for with ${label} refuses and writes nothing`, () => {
      const repo = makeRepo();
      const sibling = detached(repo);
      const feature = dirtyFeature(repo);
      const marker = markerPath();
      const proc = Bun.spawnSync(["bun", "run", CLI, sibling, "--for", ...tail], {
        cwd: feature,
        stdout: "pipe",
        stderr: "pipe",
        timeout: 120_000,
        env: { ...process.env, GATE_MARKER: marker },
      });
      const out = `${proc.stdout.toString()}${proc.stderr.toString()}`;

      expect(proc.exitCode, `expected a refusal; output: ${out}`).not.toBe(0);
      expect(out).toMatch(/--for[^\n]*(needs|requires|expects)[^\n]*(path|checkout)/i);
      expect(existsSync(marker), "the gate ran before the refusal").toBe(false);
      expect(existsSync(skipBaselinePath(sibling)), "a store was written under the sibling").toBe(false);
      expect(existsSync(skipBaselinePath(feature)), "a store was written under the feature worktree").toBe(false);
    }, T);
  }

  describe("amended: a repeated --for, a stray option, a misordered --for", () => {
    function refuses(build: (sibling: string, feature: string) => string[], expectText: RegExp): void {
      const repo = makeRepo();
      const sibling = detached(repo);
      const feature = dirtyFeature(repo);
      const marker = markerPath();
      const run = runFor(build(sibling, feature), marker);
      const out = `${run.out}${run.err}`;

      expect(run.code, `expected a refusal; output: ${out}`).not.toBe(0);
      expect(out).toMatch(expectText);
      expect(existsSync(marker), "the gate ran before the refusal").toBe(false);
      expect(existsSync(join(sibling, ".dpt")), "a store was written under the sibling").toBe(false);
      expect(existsSync(join(feature, ".dpt")), "a store was written under the feature worktree").toBe(false);
    }

    test("--for given twice (--for a --for b) refuses and writes nothing", () => {
      refuses((s, f) => [s, "--for", f, "--for", f], /--for[^\n]*(twice|more than once|once|repeated|duplicate)/i);
    }, T);

    test("--for=a --for b refuses and writes nothing", () => {
      refuses((s, f) => [s, `--for=${f}`, "--for", f], /--for[^\n]*(twice|more than once|once|repeated|duplicate)/i);
    }, T);

    test("an unknown option --force refuses, names the token, and writes nothing", () => {
      refuses((s, f) => [s, "--for", f, "--force"], /--force/);
    }, T);

    test("an unknown option --dry-run refuses, names the token, and writes nothing", () => {
      refuses((s) => [s, "--dry-run"], /--dry-run/);
    }, T);

    test("--for before the sibling path refuses with the order, not 'no such project root'", () => {
      const repo = makeRepo();
      const sibling = detached(repo);
      const feature = dirtyFeature(repo);
      const marker = markerPath();
      const run = runFor(["--for", feature, sibling], marker);
      const out = `${run.out}${run.err}`;

      expect(run.code, `expected a refusal; output: ${out}`).not.toBe(0);
      expect(out).toContain("<sibling> --for <checkout>");
      expect(out).not.toMatch(/no such project root/i);
      expect(existsSync(marker), "the gate ran before the refusal").toBe(false);
      expect(existsSync(join(sibling, ".dpt"))).toBe(false);
      expect(existsSync(join(feature, ".dpt"))).toBe(false);
    }, T);
  });

  describe("amended: a single-dash token, a forgotten --for, a stray positional", () => {
    for (const [label, tail] of [
      ["-for <feature>", (f: string) => ["-for", f]],
      ["-f", () => ["-f"]],
    ] as const) {
      test(`${label} after the sibling path refuses, names the token, and writes nothing`, () => {
        const repo = makeRepo();
        const sibling = detached(repo);
        const feature = dirtyFeature(repo);
        const marker = markerPath();
        const featureBefore = readdirSync(feature).sort();
        const args = tail(feature);
        const run = runFor([sibling, ...args], marker);
        const out = `${run.out}${run.err}`;

        expect(run.code, `expected a refusal; output: ${out}`).not.toBe(0);
        expect(out).toMatch(new RegExp(`(^|[\\s'"\`])${args[0]!.replace("-", "\\-")}([\\s'"\`.,:]|$)`));
        expect(existsSync(marker), "the gate ran before the refusal").toBe(false);
        expect(existsSync(join(sibling, ".dpt")), "a store was written under the sibling").toBe(false);
        expect(existsSync(skipBaselinePath(feature)), "a store was written for the feature").toBe(false);
        expect(readdirSync(feature).sort()).toEqual(featureBefore);
      }, T);
    }

    test("a directory as second positional refuses with 'did you mean --for' and names it", () => {
      const repo = makeRepo();
      const sibling = detached(repo);
      const feature = dirtyFeature(repo);
      const marker = markerPath();
      const run = runFor([sibling, feature], marker);
      const out = `${run.out}${run.err}`;

      expect(run.code, `expected a refusal; output: ${out}`).not.toBe(0);
      expect(out).toContain("did you mean --for");
      expect(out).toContain(feature);
      expect(existsSync(marker), "the gate ran before the refusal").toBe(false);
      expect(existsSync(join(sibling, ".dpt")), "a store was written under the sibling").toBe(false);
      expect(existsSync(skipBaselinePath(feature)), "a store was written for the feature").toBe(false);
    }, T);

    test("any other second positional is ignored with a note and the plain capture goes on", () => {
      const repo = makeRepo();
      const sibling = detached(repo);
      const run = runFor([sibling, "999"]);

      expect(run.code, `stderr: ${run.err}; stdout: ${run.out}`).toBe(0);
      expect(run.err).toContain("999");
      expect(run.err).toMatch(/ignored/i);
      const rec = storedRecord(sibling, repo.sha);
      expect(rec.skipped).toBe(1);
      expect(rec.measuredIn).toBeUndefined();
    }, T);
  });

  test("a sibling dirtied during the gate refuses without the --for remedy and writes nothing", () => {
    const repo = makeRepo();
    const sibling = detached(repo);
    const feature = dirtyFeature(repo);
    writeFileSync(join(sibling, "late.txt"), "dirtied during the gate\n");

    const message = thrown(() =>
      captureSkipBaseline(feature, repo.sha, 1, undefined, { measuredIn: sibling }),
    );

    expect(message).toContain(sibling);
    expect(message).toMatch(/clean/i);
    expect(message).not.toContain(`--for "${sibling}"`);
    expect(message.toLowerCase()).not.toContain("stash");
    expect(existsSync(skipBaselinePath(feature)), "a store was written for the feature").toBe(false);
  }, T);

  test("the six refusals read differently from one another", () => {
    expect(texts.length).toBe(cases.length);
    expect(new Set(texts).size).toBe(cases.length);
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-931.15
// ---------------------------------------------------------------------------

describe("AC-STE-931.15 — --for=<path> reads exactly as --for <path>", () => {
  test("the same record and the same printed output; nothing under the sibling", () => {
    const repoA = makeRepo();
    const sibA = detached(repoA);
    const featA = dirtyFeature(repoA);
    const spaced = runFor([sibA, "--for", featA]);

    const repoB = makeRepo();
    const sibB = detached(repoB);
    const featB = dirtyFeature(repoB);
    const equals = runFor([sibB, `--for=${featB}`]);

    expect(spaced.code, spaced.err).toBe(0);
    expect(equals.code, equals.err).toBe(0);
    expect(existsSync(join(sibB, ".dpt"))).toBe(false);
    expect(existsSync(skipBaselinePath(featB))).toBe(true);
    const recA = storedRecord(featA, repoA.sha);
    const recB = storedRecord(featB, repoB.sha);
    expect(recB.skipped).toBe(recA.skipped);
    expect(recB.checkoutId).toBe(readCheckoutId(featB));
    expect(recB.measuredIn).toEqual({ path: realpathSync(sibB) });
    expect(readSkipBaseline(featB).status).toBe("ok");
    const norm = (out: string, repo: Repo, s: string, f: string) =>
      out.replaceAll(realpathSync(s), "<S>").replaceAll(realpathSync(f), "<F>").replaceAll(repo.sha, "<SHA>");
    expect(norm(equals.out, repoB, sibB, featB)).toBe(norm(spaced.out, repoA, sibA, featA));
    expect(equals.out).toContain(`measured in ${realpathSync(sibB)}, recorded for ${realpathSync(featB)}`);
  }, T);

  test("--for= with nothing after the = refuses as a missing path and writes nothing", () => {
    const repo = makeRepo();
    const sibling = detached(repo);
    const feature = dirtyFeature(repo);
    const marker = markerPath();
    const run = runFor([sibling, "--for="], marker);
    const out = `${run.out}${run.err}`;

    expect(run.code, `expected a refusal; output: ${out}`).not.toBe(0);
    expect(out).toMatch(/--for[^\n]*(needs|requires|expects)[^\n]*(path|checkout)/i);
    expect(existsSync(marker), "the gate ran before the refusal").toBe(false);
    expect(existsSync(join(sibling, ".dpt"))).toBe(false);
    expect(existsSync(join(feature, ".dpt"))).toBe(false);
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-931.16
// ---------------------------------------------------------------------------

describe("AC-STE-931.16 — a --for subfolder resolves to the checkout's top level", () => {
  test("record and checkout id sit under the top level; the output names both paths", () => {
    const repo = makeRepo();
    const sibling = detached(repo);
    const feature = dirtyFeature(repo);
    const top = realpathSync(feature);
    const typed = join(feature, "tests");

    const run = runFor([sibling, "--for", typed]);

    expect(run.code, run.err).toBe(0);
    expect(existsSync(join(top, ".dpt", "skip-baseline.json"))).toBe(true);
    expect(existsSync(join(top, ".dpt", "ledger", "checkout-id"))).toBe(true);
    expect(existsSync(join(typed, ".dpt")), "a .dpt was created under the subfolder").toBe(false);
    expect(readSkipBaseline(top).status).toBe("ok");
    expect(run.out).toContain(`recorded for ${top}`);
    expect(run.out).toContain(typed);
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-931.17
// ---------------------------------------------------------------------------

/** POSIX word splitting: single quotes, double quotes (with backslash escapes of `"\$` and backtick), bare backslash. */
function shellWords(text: string): string[] {
  const words: string[] = [];
  let cur = "";
  let inWord = false;
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (c === "'") {
      const end = text.indexOf("'", i + 1);
      if (end === -1) throw new Error(`unterminated single quote in: ${text}`);
      cur += text.slice(i + 1, end);
      inWord = true;
      i = end + 1;
    } else if (c === '"') {
      i++;
      inWord = true;
      for (;;) {
        if (i >= text.length) throw new Error(`unterminated double quote in: ${text}`);
        const d = text[i]!;
        if (d === '"') {
          i++;
          break;
        }
        if (d === "\\" && '"\\$`'.includes(text[i + 1] ?? "")) {
          cur += text[i + 1]!;
          i += 2;
        } else {
          cur += d;
          i++;
        }
      }
    } else if (c === "\\") {
      cur += text[i + 1] ?? "";
      inWord = true;
      i += 2;
    } else if (/\s/.test(c)) {
      if (inWord) words.push(cur);
      cur = "";
      inWord = false;
      i++;
    } else {
      cur += c;
      inWord = true;
      i++;
    }
  }
  if (inWord) words.push(cur);
  return words;
}

describe("AC-STE-931.17 — every path in every printed command is one shell word", () => {
  const TAG = "ste931";

  /** Commands in the refusal: each backtick-delimited span, plus a `(from <root>)` clause. */
  function commandsIn(message: string): string[][] {
    const spans = [...message.matchAll(/`([^`]*)`/g)].map((m) => m[1]!.replaceAll("<path>", "PLACEHOLDER"));
    const froms = [...message.matchAll(/\(from ([^\n]*?)\)(?=[\s,;.]|$)/g)].map((m) => m[1]!);
    return [...spans, ...froms].map((s) => shellWords(s));
  }

  function everyPathIsOneWord(message: string, paths: readonly string[], minExact: Record<string, number>): void {
    const commands = commandsIn(message);
    const words = commands.flat();
    // no word may carry a fragment of a path without being the whole path
    for (const w of words) {
      if (w.includes(TAG)) expect(paths, `word ${JSON.stringify(w)} is a path fragment`).toContain(w);
    }
    for (const p of paths) {
      const exact = words.filter((w) => w === p).length;
      expect(exact, `${p} as a whole word`).toBeGreaterThanOrEqual(minExact[p] ?? 1);
    }
  }

  function odd(repo: Repo, label: string): string {
    const dir = join(tempDir(label), "tree");
    git(repo.root, ["worktree", "add", "-q", "--detach", dir, repo.sha]);
    return dir;
  }

  for (const [label, dirLabel] of [
    ["a space", "wt with space"],
    ["a single quote", "wt'quoted"],
  ] as const) {
    test(`plain dirty-tree refusal, root with ${label}`, () => {
      const repo = makeRepo();
      const tree = odd(repo, dirLabel);
      writeFileSync(join(tree, "stray.txt"), "dirty\n");
      const message = thrown(() => runCapture(tree));
      everyPathIsOneWord(message, [tree], { [tree]: 3 });
    }, T);

    test(`plain off-sha refusal, root with ${label}`, () => {
      const repo = makeRepo();
      const tree = odd(repo, dirLabel);
      git(tree, ["commit", "-q", "--allow-empty", "-m", "feat: ahead"]);
      const message = thrown(() => runCapture(tree));
      everyPathIsOneWord(message, [tree], { [tree]: 4 });
    }, T);

    test(`--for sibling off-sha refusal, sibling and target with ${label}`, () => {
      const repo = makeRepo();
      const sibling = odd(repo, dirLabel);
      git(sibling, ["commit", "-q", "--allow-empty", "-m", "feat: ahead"]);
      const feature = join(tempDir(`feat ${dirLabel}`), "tree");
      git(repo.root, ["worktree", "add", "-q", "-b", `feat/q${wtSeq++}`, feature, repo.sha]);
      writeFileSync(join(feature, "stray.txt"), "untracked work\n");
      const message = thrown(() => (runCapture as unknown as (a: string, b: string) => unknown)(sibling, feature));
      everyPathIsOneWord(message, [sibling, feature], { [sibling]: 2, [feature]: 1 });
    }, T);
  }
});

// ---------------------------------------------------------------------------
// AC-STE-931.5
// ---------------------------------------------------------------------------

describe("AC-STE-931.5 — --for never replaces a record the target can read", () => {
  test("refuses naming the record's date and count; target store byte-identical; no store under the sibling", () => {
    const repo = makeRepo();
    const sibling = detached(repo);
    const feature = dirtyFeature(repo);
    const id = readCheckoutId(feature);
    writeStore(feature, id, id, repo.sha, 7, "2026-01-02T03:04:05.000Z");
    const before = storeText(feature);

    const run = runFor([sibling, "--for", feature], markerPath());

    expect(run.code, run.out).not.toBe(0);
    expect(run.err).toContain("2026-01-02T03:04:05.000Z");
    expect(run.err).toMatch(/\b7\b/);
    expect(storeText(feature)).toBe(before);
    expect(existsSync(skipBaselinePath(sibling))).toBe(false);
    expect(existsSync(join(sibling, ".dpt"))).toBe(false);
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-931.6
// ---------------------------------------------------------------------------

describe("AC-STE-931.6 — a capture replaces a record this checkout cannot read", () => {
  const WHEN = "2026-02-03T04:05:06.000Z";

  function displacedLines(out: string, foreignId: string): string[] {
    return out
      .split("\n")
      .filter((l) => l.includes(foreignId) && l.includes(WHEN) && /\b9\b/.test(l));
  }

  test("foreign envelope id: CLI replaces it, prints one line naming id, date and count, and the store reads ok", () => {
    const repo = makeRepo();
    const tree = detached(repo);
    writeStore(tree, "foreign-env-id", "foreign-env-id", repo.sha, 9, WHEN);

    const run = runFor([tree], markerPath());

    expect(run.code, run.err).toBe(0);
    expect(displacedLines(run.out, "foreign-env-id").length).toBe(1);
    const back = readSkipBaseline(tree);
    expect(back.status).toBe("ok");
    expect(storedRecord(tree, repo.sha).skipped).toBe(1);
  }, T);

  test("foreign envelope id: CaptureResult.displaced holds the displaced record's three fields", () => {
    const repo = makeRepo();
    const tree = detached(repo);
    writeStore(tree, "foreign-env-id", "foreign-env-id", repo.sha, 9, WHEN);

    const run = runCapture(tree);

    expect(run.result.written).toBe(true);
    expect((run.result as { displaced?: unknown }).displaced).toEqual({
      checkoutId: "foreign-env-id",
      capturedAt: WHEN,
      skipped: 9,
    });
  }, T);

  test("own envelope id, foreign record id (half-copied store): CLI replaces it and prints the line", () => {
    const repo = makeRepo();
    const tree = detached(repo);
    const id = readCheckoutId(tree);
    writeStore(tree, id, "foreign-rec-id", repo.sha, 9, WHEN);

    const run = runFor([tree], markerPath());

    expect(run.code, run.err).toBe(0);
    expect(displacedLines(run.out, "foreign-rec-id").length).toBe(1);
    expect(readSkipBaseline(tree).status).toBe("ok");
  }, T);

  test("own envelope id, foreign record id: CaptureResult.displaced holds the three fields", () => {
    const repo = makeRepo();
    const tree = detached(repo);
    const id = readCheckoutId(tree);
    writeStore(tree, id, "foreign-rec-id", repo.sha, 9, WHEN);

    const run = runCapture(tree);

    expect(run.result.written).toBe(true);
    expect((run.result as { displaced?: unknown }).displaced).toEqual({
      checkoutId: "foreign-rec-id",
      capturedAt: WHEN,
      skipped: 9,
    });
  }, T);

  test("the target of --for: a foreign record is replaced, the line is printed, the feature reads ok", () => {
    const repo = makeRepo();
    const sibling = detached(repo);
    const feature = dirtyFeature(repo);
    writeStore(feature, "foreign-env-id", "foreign-env-id", repo.sha, 9, WHEN);

    const run = runFor([sibling, "--for", feature], markerPath());

    expect(run.code, run.err).toBe(0);
    expect(displacedLines(run.out, "foreign-env-id").length).toBe(1);
    expect(readSkipBaseline(feature).status).toBe("ok");
    expect(existsSync(skipBaselinePath(sibling))).toBe(false);
  }, T);

  test("the target of --for: CaptureResult.displaced holds the three fields", () => {
    const repo = makeRepo();
    const sibling = detached(repo);
    const feature = dirtyFeature(repo);
    const id = readCheckoutId(feature);
    writeStore(feature, id, "foreign-rec-id", repo.sha, 9, WHEN);

    const run = (runCapture as unknown as (a: string, b: string) => ReturnType<typeof runCapture>)(sibling, feature);

    expect((run.result as { displaced?: unknown }).displaced).toEqual({
      checkoutId: "foreign-rec-id",
      capturedAt: WHEN,
      skipped: 9,
    });
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-931.7
// ---------------------------------------------------------------------------

describe("AC-STE-931.7 — a record this checkout can read is not replaced", () => {
  test("second capture returns written:false, bytes unchanged, no displaced line", () => {
    const repo = makeRepo();
    const tree = detached(repo);
    const first = runCapture(tree);
    expect(first.result.written).toBe(true);
    const before = storeText(tree);

    const run = runFor([tree], markerPath());

    expect(run.code, run.err).toBe(0);
    expect(run.out).not.toMatch(/displaced|replaced/i);
    expect(storeText(tree)).toBe(before);
    const again = runCapture(tree);
    expect(again.result.written).toBe(false);
    expect((again.result as { displaced?: unknown }).displaced).toBeUndefined();
    expect(storeText(tree)).toBe(before);
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-931.8
// ---------------------------------------------------------------------------

describe("AC-STE-931.8 — a copied store is foreign", () => {
  test("a store copied by hand into another worktree reads incomparable / foreign-checkout", () => {
    const repo = makeRepo();
    const a = detached(repo);
    const b = detached(repo);
    expect(runCapture(a).result.written).toBe(true);
    mkdirSync(dirname(skipBaselinePath(b)), { recursive: true });
    writeFileSync(skipBaselinePath(b), storeText(a));
    readCheckoutId(b);

    expect(readSkipBaseline(b)).toEqual({ status: "incomparable", cause: "foreign-checkout" });
  }, T);

  test("a record carrying measuredIn and another checkout's id reads incomparable / foreign-checkout", () => {
    const repo = makeRepo();
    const b = detached(repo);
    const id = readCheckoutId(b);
    writeStore(b, id, "someone-else", repo.sha, 1, "2026-03-04T05:06:07.000Z", { measuredIn: { path: "/elsewhere" } });

    expect(readSkipBaseline(b)).toEqual({ status: "incomparable", cause: "foreign-checkout" });
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-931.9
// ---------------------------------------------------------------------------

describe("AC-STE-931.9 — the gate row says when the baseline was measured in a sibling", () => {
  const PHRASE = "baseline measured in a sibling worktree";
  const outputWithSkips = (n: number) =>
    ["bun test v1.3.14", "", ` 12 pass`, `  ${n} skip`, "  0 fail", `Ran ${12 + n} tests across 2 files. [412.00ms]`].join("\n");

  function arrange(extra: Record<string, unknown>): string {
    const repo = makeRepo();
    const tree = detached(repo);
    const id = readCheckoutId(tree);
    expect(resolveTrunkSha(tree)).toBe(repo.sha);
    writeStore(tree, id, id, repo.sha, 2, "2026-04-05T06:07:08.000Z", extra);
    return tree;
  }

  test("a record that carries measuredIn is read back with it", () => {
    const tree = arrange({ measuredIn: { path: "/some/sibling" } });
    const back = readSkipBaseline(tree);
    expect(back.status).toBe("ok");
    expect((back as { record: { measuredIn?: unknown } }).record.measuredIn).toEqual({ path: "/some/sibling" });
  }, T);

  test("a passing row carries the phrase", () => {
    const tree = arrange({ measuredIn: { path: "/some/sibling" } });
    const r = renderStageEvidence({
      gate: { command: "bun test", output: outputWithSkips(2), stack: "bun" },
      required: ["gate"],
      projectRoot: tree,
    });
    const row = r.lines.join("\n");
    expect(row).toContain("baseline 2, delta 0");
    expect(row).toContain(PHRASE);
  }, T);

  test("a failing row carries the phrase", () => {
    const tree = arrange({ measuredIn: { path: "/some/sibling" } });
    const r = renderStageEvidence({
      gate: { command: "bun test", output: outputWithSkips(3), stack: "bun" },
      required: ["gate"],
      projectRoot: tree,
    });
    expect(r.ok).toBe(false);
    const row = r.lines.join("\n");
    expect(row).toContain("baseline 2, delta 1");
    expect(row).toContain(PHRASE);
  }, T);

  test("a count-only row carries the phrase and the count-only note", () => {
    const tree = arrange({ measuredIn: { path: "/some/sibling" } });
    const r = renderStageEvidence({
      gate: { command: "bun test", output: outputWithSkips(2), stack: "bun", skipNames: null },
      required: ["gate"],
      projectRoot: tree,
    });
    const row = r.lines.join("\n");
    expect(row).toContain("compared by count only");
    expect(row).toContain(PHRASE);
  }, T);

  test("a record without measuredIn renders the trunk row, with no phrase", () => {
    const tree = arrange({});
    const r = renderStageEvidence({
      gate: { command: "bun test", output: outputWithSkips(2), stack: "bun" },
      required: ["gate"],
      projectRoot: tree,
    });
    const row = r.lines.join("\n");
    expect(row).toContain("baseline 2, delta 0");
    expect(row).not.toContain("sibling");
  }, T);
});

// ---------------------------------------------------------------------------
// AC-STE-931.10
// ---------------------------------------------------------------------------

describe("AC-STE-931.10 — the foreign-checkout line explains a copied store", () => {
  const line = renderSkipVerdict({
    outcome: "incomparable",
    baseline: null,
    current: 3,
    delta: null,
    cause: "foreign-checkout",
  });

  test("says a store copied from another worktree never counts here", () => {
    expect(line).toMatch(/copied from another worktree/i);
    expect(line).toMatch(/never counts here/i);
  });

  test("says measuring again here replaces it", () => {
    expect(line).toMatch(/replaces it/i);
  });
});

// ---------------------------------------------------------------------------
// AC-STE-931.11
// ---------------------------------------------------------------------------

describe("AC-STE-931.11 — docs/implement-reference.md § Skip baseline capture", () => {
  const doc = readFileSync(join(PLUGIN_ROOT, "docs", "implement-reference.md"), "utf-8");
  const start = doc.indexOf("## Skip baseline capture");
  const rest = doc.slice(start + 1);
  const next = rest.search(/\n## /);
  const section = start === -1 ? "" : next === -1 ? doc.slice(start) : doc.slice(start, start + 1 + next);

  test("the section exists", () => {
    expect(start).toBeGreaterThanOrEqual(0);
  });

  test("names the --for route", () => {
    expect(section).toContain("--for");
  });

  test("names its cost: the sibling must be prepared like the feature tree", () => {
    expect(section).toMatch(/prepar\w* like (the|this) feature/i);
  });

  test("says why a copied store is foreign", () => {
    expect(section).toMatch(/copied/i);
    expect(section).toMatch(/foreign/i);
  });

  test("does not tell the reader to stash", () => {
    expect(section.length).toBeGreaterThan(0);
    expect(section.toLowerCase()).not.toContain("stash");
  });
});

// ---------------------------------------------------------------------------
// AC-STE-931.12
// ---------------------------------------------------------------------------

describe("AC-STE-931.12 — the two skills stop offering stash; the pins are amended", () => {
  const read = (rel: string) => readFileSync(join(PLUGIN_ROOT, rel), "utf-8");

  test("skills/upgrade/SKILL.md no longer offers 'or stash'", () => {
    expect(read("skills/upgrade/SKILL.md")).not.toContain("or stash");
  });

  test("skills/ship-milestone/SKILL.md no longer offers 'or stash'", () => {
    expect(read("skills/ship-milestone/SKILL.md")).not.toContain("or stash");
  });

  test("the AC-STE-395.5 literal pin is moved and marked", () => {
    const text = read("tests/m109-ste-395-delist-upgrade.test.ts");
    expect(text).toContain("Amended by AC-STE-931.12");
    expect(text).not.toContain("Remedy: commit or stash the offenders below");
  });

  test("the AC-STE-618.8 freeze admits the rewritten line, marked, with a negative control", () => {
    const text = read("tests/m_2306b6-ste-618-live-proof-gate.test.ts");
    const at = text.indexOf("Amended by AC-STE-931.12");
    expect(at).toBeGreaterThanOrEqual(0);
    expect(text.slice(at)).toMatch(/negative control/i);
  });
});

// ---------------------------------------------------------------------------
// AC-STE-931.13
// ---------------------------------------------------------------------------

describe("AC-STE-931.13 — the plan names this test file, and it exists", () => {
  const NAME = "m_f406bd-ste-931-sibling-capture.test.ts";

  test("the STE-931 task in the plan names the file", () => {
    const live = join(REPO_ROOT, "specs", "plan", "M_f406bd.md");
    const plan = readFileSync(existsSync(live) ? live : join(REPO_ROOT, "specs", "plan", "archive", "M_f406bd.md"), "utf-8"); // Amended by AC-STE-931.13 (release v3.19.0): the plan archives at ship
    const task = plan.split("\n").find((l) => l.includes("(STE-931)") && l.startsWith("- ["));
    expect(task).toBeDefined();
    const at = plan.indexOf(task!);
    expect(plan.slice(at, at + 600)).toContain(NAME);
  });

  test("the named file exists", () => {
    expect(existsSync(join(PLUGIN_ROOT, "tests", NAME))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// STE-938 — the front door names three more argument mistakes
// ---------------------------------------------------------------------------

/** Run the CLI from inside `cwd`, so a capture that wrongly goes ahead would land there. */
function runIn(cwd: string, args: string[], marker: string): { code: number | null; out: string; err: string } {
  const proc = Bun.spawnSync(["bun", "run", CLI, ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    timeout: 120_000,
    env: { ...process.env, GATE_MARKER: marker },
  });
  return { code: proc.exitCode, out: proc.stdout.toString(), err: proc.stderr.toString() };
}

describe("AC-STE-938.1 — a single-dash first token is named for what it is", () => {
  test("parseCaptureArgs('-f', []) refuses with the single-dash text", () => {
    expect(parseCaptureArgs("-f", [])).toEqual({ refusal: "the only option is --for <checkout>, not -f" });
  });

  test("parseCaptureArgs('-x', ['--for', dir]) refuses with the single-dash text", () => {
    const dir = tempDir("938-1");
    expect(parseCaptureArgs("-x", ["--for", dir])).toEqual({ refusal: "the only option is --for <checkout>, not -x" });
  });

  test("the CLI exits 1 with that text and writes nothing", () => {
    const repo = makeRepo();
    const cwd = detached(repo);
    const marker = markerPath();
    const run = runIn(cwd, ["-f"], marker);

    expect(run.code, `stdout: ${run.out}; stderr: ${run.err}`).toBe(1);
    expect(run.err).toContain("the only option is --for <checkout>, not -f");
    expect(existsSync(marker), "the gate ran before the refusal").toBe(false);
    expect(existsSync(join(cwd, ".dpt")), "a store was written under the working tree").toBe(false);
  }, T);
});

describe("AC-STE-938.2 — an empty argument is refused by name", () => {
  test("parseCaptureArgs('', []) names an empty argument", () => {
    const r = parseCaptureArgs("", []);
    expect(r).toHaveProperty("refusal");
    expect((r as { refusal: string }).refusal).toMatch(/empty argument/i);
  });

  test("parseCaptureArgs(sib, ['']) names an empty argument", () => {
    const r = parseCaptureArgs(tempDir("938-2a"), [""]);
    expect(r).toHaveProperty("refusal");
    expect((r as { refusal: string }).refusal).toMatch(/empty argument/i);
  });

  test("parseCaptureArgs(sib, ['--for', dir, '']) names an empty argument", () => {
    const r = parseCaptureArgs(tempDir("938-2b"), ["--for", tempDir("938-2c"), ""]);
    expect(r).toHaveProperty("refusal");
    expect((r as { refusal: string }).refusal).toMatch(/empty argument/i);
  });

  for (const [label, build] of [
    ["an empty first argument", () => [""]],
    ["an empty argument after the sibling", (sibling: string) => [sibling, ""]],
  ] as const) {
    test(`the CLI exits 1 on ${label} and writes nothing`, () => {
      const repo = makeRepo();
      const cwd = detached(repo);
      const marker = markerPath();
      const run = runIn(cwd, [...build(cwd)], marker);

      expect(run.code, `stdout: ${run.out}; stderr: ${run.err}`).toBe(1);
      expect(run.err).toMatch(/empty argument/i);
      expect(existsSync(marker), "the gate ran before the refusal").toBe(false);
      expect(existsSync(join(cwd, ".dpt")), "a store was written under the working tree").toBe(false);
    }, T);
  }
});

describe("AC-STE-938.3 — with --for on the line, an extra existing directory is ignored out loud", () => {
  test("sib --for dir <existing dir> returns the parse with the extra in ignored", () => {
    const sib = tempDir("938-3a");
    const feat = tempDir("938-3b");
    const extra = tempDir("938-3c");
    expect(parseCaptureArgs(sib, ["--for", feat, extra])).toEqual({ projectRoot: sib, forValue: feat, ignored: [extra] });
  });

  test("sib <existing dir> --for dir returns the parse with the extra in ignored", () => {
    const sib = tempDir("938-3d");
    const feat = tempDir("938-3e");
    const extra = tempDir("938-3f");
    expect(parseCaptureArgs(sib, [extra, "--for", feat])).toEqual({ projectRoot: sib, forValue: feat, ignored: [extra] });
  });
});

describe("AC-STE-938.4 — without --for the did-you-mean refusal and the ignored note stay", () => {
  test("a second positional that is an existing directory still gets did-you-mean", () => {
    const sib = tempDir("938-4a");
    const extra = tempDir("938-4b");
    expect(parseCaptureArgs(sib, [extra])).toEqual({
      refusal: `unexpected second path ${extra}; did you mean --for ${extra}?`,
    });
  });

  test("a non-directory extra is still ignored out loud", () => {
    const sib = tempDir("938-4c");
    expect(parseCaptureArgs(sib, ["999"])).toEqual({ projectRoot: sib, forValue: undefined, ignored: ["999"] });
  });
});
