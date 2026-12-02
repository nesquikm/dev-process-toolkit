// STE-910 (M_ef060c) — the commit and PR gates see runs hidden in heredocs and
// after comments.
//
// The shared grammar in `shell_invocations.ts` follows bash's heredoc,
// delimiter-quoting and comment rules for every reader built on `lex`:
// `resolveCommitTarget`, `resolvePrTarget`, `namesGateOutcomeFor` and
// `gateReceiptNearMiss`. Four shapes that hid a run are read:
//   (a) a nested shell whose stdin is a heredoc,
//   (b) `$(…)` and backtick spans in an unquoted heredoc body,
//   (c) text after a `#` comment that holds a quote,
//   (d) a heredoc delimiter quoted or backslashed anywhere in the word.
// The one loosened verdict is a call inside a comment, which bash never runs.
//
// Every expected value below is a literal chosen from the command the row
// controls, never computed through the reader under test. Directories are fake
// (`/s/a` = the session's checkout, `/s/b` = the sibling) through an injected
// checkout lookup. Synthetic paths only.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { resolveCommitTarget } from "../adapters/_shared/src/commit_target_repo";
import { gateReceiptNearMiss, namesGateOutcomeFor, gateSubject } from "../adapters/_shared/src/gate_receipt";
import { resolvePrTarget } from "../adapters/_shared/src/pr_target_repo";
import { shellInvocations } from "../adapters/_shared/src/shell_invocations";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const SRC = join(PLUGIN_ROOT, "adapters", "_shared", "src");
const DOC = join(PLUGIN_ROOT, "docs", "hooks-reference.md");
/** The plugin's real front door, as an absolute path. */
const DOOR = join(SRC, "gate_receipt.ts");

const MAP: Record<string, string> = { "/s/a": "/s/a", "/s/a/sub": "/s/a", "/s/b": "/s/b", "/s/b/sub": "/s/b" };
const ROOTS = (d: string): string | null => MAP[d] ?? null;
const NO_REMOTES = (): string[] => [];

const argvsOf = (cmd: string, cwd = "/s/a"): string[][] => shellInvocations(cmd, cwd, ROOTS).map((i) => i.argv);
const hasArgv = (cmd: string, argv: string[]): boolean =>
  argvsOf(cmd).some((a) => JSON.stringify(a) === JSON.stringify(argv));
const dirOf = (cmd: string, argv0: string, cwd = "/s/a"): string | null | undefined =>
  shellInvocations(cmd, cwd, ROOTS).find((i) => i.argv[0] === argv0)?.dir;

// ===========================================================================
// AC-STE-910.1 — a comment starts at a `#` that begins a word, and ends before
// the newline.
// ===========================================================================

describe("AC-STE-910.1 — comments follow bash's read_token rule", () => {
  for (const cmd of ["true # it's here\ngit status", "true #it's\ngit status", "true;#it's\ngit status"]) {
    test(`${JSON.stringify(cmd)} → [true], [git status]`, () => {
      expect(argvsOf(cmd)).toEqual([["true"], ["git", "status"]]);
    });
  }

  test("`true # $(git log)` → only [true]: a substitution in a comment never runs", () => {
    expect(argvsOf("true # $(git log)")).toEqual([["true"]]);
  });

  test("`true # see <<EOF\\ngit log` → a `<<` inside a comment opens no heredoc", () => {
    expect(argvsOf("true # see <<EOF\ngit log")).toEqual([["true"], ["git", "log"]]);
  });

  test("a comment ends at, not past, the newline that starts a heredoc body", () => {
    expect(hasArgv("cat <<X # it's\nbody\nX\ngit status", ["git", "status"])).toBe(true);
  });

  test("no case-pattern exemption: `#a's)` in a case arm is a comment", () => {
    expect(hasArgv("case $x in\n#a's) true ;;\nesac\ngit status", ["git", "status"])).toBe(true);
  });

  describe("no-regression guards — a `#` that does not begin a word is no comment", () => {
    const guards: Array<[string, string[]]> = [
      ["echo a#b", ["echo", "a#b"]],
      ["echo ${#x}", ["echo", "${#x}"]],
      ["echo $# x", ["echo", "$#", "x"]],
      ['echo "x # y"', ["echo", "x # y"]],
      ["echo '#'", ["echo", "#"]],
      ["echo \\#x", ["echo", "#x"]],
    ];
    for (const [cmd, argv] of guards) {
      test(`${cmd} → ${JSON.stringify(argv)}`, () => {
        expect(argvsOf(cmd)).toEqual([argv]);
      });
    }
    test("`x=$(git log) # note` still emits [git log]", () => {
      expect(hasArgv("x=$(git log) # note", ["git", "log"])).toBe(true);
    });
  });
});

// ===========================================================================
// AC-STE-910.2 — a heredoc delimiter is compared after quote removal.
// ===========================================================================

describe("AC-STE-910.2 — quoted or backslashed delimiters terminate after quote removal", () => {
  for (const cmd of [
    "cat <<\\EOF\nx\nEOF\ngit status",
    'cat <<E"O"F\nx\nEOF\ngit status',
    "cat <<E'OF'\nx\nEOF\ngit status",
    'cat <<"EOF"x\ny\nEOFx\ngit status',
  ]) {
    test(`${JSON.stringify(cmd)} → git status runs, the body does not`, () => {
      const got = argvsOf(cmd);
      expect({
        status: got.some((a) => a.join(" ") === "git status"),
        x: got.some((a) => a.join(" ") === "x"),
        y: got.some((a) => a.join(" ") === "y"),
      }).toEqual({ status: true, x: false, y: false });
    });
  }
});

// ===========================================================================
// AC-STE-910.3 — a heredoc on a nested shell's stdin is a script.
// ===========================================================================

/** The shell-fed-heredoc shapes, with `{C}` standing for the hidden call. */
const SHELL_STDIN_SHAPES: readonly string[] = [
  "bash <<'X'\n{C}\nX",
  "bash <<X\n{C}\nX",
  "sh -s <<EOF\n{C}\nEOF",
  "bash -o pipefail <<'X'\n{C}\nX",
  "bash --norc <<'X'\n{C}\nX",
  "bash -s a <<'X'\n{C}\nX",
  "env bash <<'X'\n{C}\nX",
  "bash <<'X' 2>&1\n{C}\nX",
  "bash 2>/dev/null <<'X'\n{C}\nX",
  "bash > out.txt <<'X'\n{C}\nX",
  "bash <<'X' 2>&1 | tail -5\n{C}\nX",
];

describe("AC-STE-910.3 — a nested shell fed a heredoc reads it as a script", () => {
  const rows = [
    ...SHELL_STDIN_SHAPES,
    "bash -x <<'X'\n{C}\nX",
    "zsh <<'X'\n{C}\nX",
  ].map((s) => s.replace("{C}", "git status"));
  for (const cmd of rows) {
    test(`${JSON.stringify(cmd)} → contains [git status]`, () => {
      expect(hasArgv(cmd, ["git", "status"])).toBe(true);
    });
  }

  test("`cd /s/b && bash <<'X'` → the git invocation runs in /s/b", () => {
    expect(dirOf("cd /s/b && bash <<'X'\ngit status\nX", "git")).toBe("/s/b");
  });
});

// ===========================================================================
// AC-STE-910.4 — substitutions in an unquoted heredoc body run.
// ===========================================================================

describe("AC-STE-910.4 — `$(…)` and backticks in an unquoted heredoc body are substitutions", () => {
  for (const cmd of ["cat <<EOF\n$(git status)\nEOF", "cat <<EOF\n`git status`\nEOF"]) {
    test(`${JSON.stringify(cmd)} → [cat] and [git status]`, () => {
      expect({ cat: hasArgv(cmd, ["cat"]), git: hasArgv(cmd, ["git", "status"]) }).toEqual({ cat: true, git: true });
    });
  }

  test("the substitution runs in the directory of the segment that opened the heredoc", () => {
    expect(dirOf("cd /s/b && cat <<EOF\n$(git status)\nEOF", "git")).toBe("/s/b");
  });

  for (const cmd of [
    "cat <<'EOF'\n$(git status)\nEOF",
    'cat <<"EOF"\n$(git status)\nEOF',
    "cat <<\\EOF\n$(git status)\nEOF",
    'cat <<E"O"F\n$(git status)\nEOF',
    "cat <<EOF\n\\$(git status)\nEOF",
  ]) {
    test(`guard: ${JSON.stringify(cmd)} → no [git status]`, () => {
      expect(hasArgv(cmd, ["git", "status"])).toBe(false);
    });
  }
});

// ===========================================================================
// AC-STE-910.5 — data stays data.
// ===========================================================================

describe("AC-STE-910.5 — a heredoc fed to a non-shell, or a shell with a script, stays data", () => {
  for (const cmd of [
    "cat > n.md <<'X'\ngit status\nX",
    "cat <<EOF\ngit status\nEOF",
    "python3 <<'X'\ngit status\nX",
    "bash x.sh <<'X'\ngit status\nX",
    "bash -c true <<'X'\ngit status\nX",
    "bash -ec true <<'X'\ngit status\nX",
    "bash 3<<'X'\ngit status\nX",
  ]) {
    test(`${JSON.stringify(cmd)} → no [git status]`, () => {
      expect(hasArgv(cmd, ["git", "status"])).toBe(false);
    });
  }
});

// ===========================================================================
// The reader rows of AC-STE-910.6 to AC-STE-910.9.
// ===========================================================================

/** Every shape of AC-STE-910.6, with `{C}` standing for the hidden call. */
const HIDDEN_SHAPES: readonly string[] = [
  ...SHELL_STDIN_SHAPES,
  "cat <<EOF\n$({C})\nEOF",
  "cat <<EOF\n`{C}`\nEOF",
  "true # it's here\n{C}",
  "cat <<\\EOF\nx\nEOF\n{C}",
  'cat <<E"O"F\nx\nEOF\n{C}',
  'cat <<"EOF"x\ny\nEOFx\n{C}',
];

const fill = (shape: string, call: string): string => shape.replace("{C}", call);

const COMMIT_CALL = "git -C /s/b commit -m x";
const PR_CALL = "gh pr create --fill";
const SKILL_WORDS = ["gate-check", "tdd", "spec-review"] as const;
const outcomeCall = (s: string): string => `bun run ${DOOR} outcome ${s}`;

const commitOf = (cmd: string) => resolveCommitTarget(cmd, "/s/a", ROOTS);
const prOf = (cmd: string) => resolvePrTarget(cmd, "/s/a", ROOTS, NO_REMOTES);

describe("AC-STE-910.6 — resolveCommitTarget finds the hidden commit and its target", () => {
  for (const shape of HIDDEN_SHAPES) {
    const cmd = fill(shape, COMMIT_CALL);
    test(`${JSON.stringify(cmd)} → isCommit, repoRoot /s/b`, () => {
      const t = commitOf(cmd);
      expect({ isCommit: t.isCommit, repoRoot: t.repoRoot }).toEqual({ isCommit: true, repoRoot: "/s/b" });
    });
  }
  test("`cd /s/b && bash <<'X'\\ngit commit -m x\\nX` → repoRoot /s/b", () => {
    const t = commitOf("cd /s/b && bash <<'X'\ngit commit -m x\nX");
    expect({ isCommit: t.isCommit, repoRoot: t.repoRoot }).toEqual({ isCommit: true, repoRoot: "/s/b" });
  });
});

describe("AC-STE-910.7 — resolvePrTarget finds the hidden request", () => {
  for (const shape of [...HIDDEN_SHAPES, "cd /s/b && bash <<'X'\n{C}\nX"]) {
    const cmd = fill(shape, PR_CALL);
    test(`${JSON.stringify(cmd)} → isPr`, () => {
      expect(prOf(cmd).isPr).toBe(true);
    });
  }
});

describe("AC-STE-910.8 — namesGateOutcomeFor finds the hidden outcome call, for every gate", () => {
  for (const s of SKILL_WORDS) {
    for (const shape of [...HIDDEN_SHAPES, "cd /s/b && bash <<'X'\n{C}\nX"]) {
      const cmd = fill(shape, outcomeCall(s));
      test(`${s}: ${JSON.stringify(fill(shape, "<outcome call>"))} → true`, () => {
        expect(namesGateOutcomeFor(cmd, gateSubject(s))).toBe(true);
      });
    }
  }
});

describe("AC-STE-910.9 — a call inside a comment never runs", () => {
  test("resolveCommitTarget: `true # $(git -C /s/b commit -m x)` → isCommit false", () => {
    expect(commitOf("true # $(git -C /s/b commit -m x)").isCommit).toBe(false);
  });
  test("resolvePrTarget: `true # $(gh pr create --fill)` → isPr false", () => {
    expect(prOf("true # $(gh pr create --fill)").isPr).toBe(false);
  });
  for (const s of SKILL_WORDS) {
    test(`namesGateOutcomeFor(${s}): \`true # $(<outcome call>)\` → false`, () => {
      expect(namesGateOutcomeFor(`true # $(${outcomeCall(s)})`, gateSubject(s))).toBe(false);
    });
  }

  describe("no-regression guards — data stays data for all three readers", () => {
    const GUARD_SHAPES = [
      "cat > n.md <<'X'\n{C}\nX",
      "cat <<'EOF'\n$({C})\nEOF",
      "cat <<\\EOF\n$({C})\nEOF",
      "python3 <<'X'\n{C}\nX",
    ];
    for (const shape of GUARD_SHAPES) {
      test(`${JSON.stringify(shape)} names no commit, request or outcome call`, () => {
        expect({
          commit: commitOf(fill(shape, COMMIT_CALL)).isCommit,
          pr: prOf(fill(shape, PR_CALL)).isPr,
          outcome: SKILL_WORDS.map((s) => namesGateOutcomeFor(fill(shape, outcomeCall(s)), gateSubject(s))),
        }).toEqual({ commit: false, pr: false, outcome: [false, false, false] });
      });
    }
  });
});

// ===========================================================================
// AC-STE-910.13 — the CHANGED_VERDICTS table.
//
// Each row: the command, the reader, its value on main bce8fc80, its new value,
// and `bashRuns` (does real bash run the hidden call). The main column and
// `bashRuns` are checked at review against real bash with an `echo` marker; the
// permanent test asserts the new value is the live reader output and, for the
// commit/PR/outcome readers, that it equals `bashRuns`.
// ===========================================================================

type Reader = "commit" | "pr" | "outcome:gate-check" | "outcome:tdd" | "outcome:spec-review";

/** The near miss answers a construct key or null, not a run verdict, so `bashRuns` is not compared to it. */
type TableReader = Reader | "nearMiss";

interface ChangedVerdict {
  command: string;
  reader: TableReader;
  main: boolean | string | null;
  now: boolean | string | null;
  bashRuns: boolean;
}

const callFor = (reader: Reader): string =>
  reader === "commit" ? COMMIT_CALL : reader === "pr" ? PR_CALL : outcomeCall(reader.slice("outcome:".length));

const READERS: readonly Reader[] = ["commit", "pr", "outcome:gate-check", "outcome:tdd", "outcome:spec-review"];

export const CHANGED_VERDICTS: readonly ChangedVerdict[] = [
  // AC-STE-910.6 to AC-STE-910.8: every hidden shape, every reader — stricter.
  ...READERS.flatMap((reader) =>
    HIDDEN_SHAPES.map((shape) => ({ command: fill(shape, callFor(reader)), reader, main: false, now: true, bashRuns: true })),
  ),
  { command: "cd /s/b && bash <<'X'\ngit commit -m x\nX", reader: "commit", main: false, now: true, bashRuns: true },
  ...READERS.filter((r) => r !== "commit").map((reader) => ({
    command: `cd /s/b && bash <<'X'\n${callFor(reader)}\nX`,
    reader,
    main: false,
    now: true,
    bashRuns: true,
  })),
  // AC-STE-910.9: the permissive rows — bash discards a comment.
  ...READERS.map((reader) => ({ command: `true # $(${callFor(reader)})`, reader, main: true, now: false, bashRuns: false })),
  // AC-STE-910.12: the other verdicts the differential found changed, entered as
  // synthetic commands of the same shape. A comment inside a backtick span, and a
  // comment line holding a parenthesised call, run nothing in bash.
  { command: `x: \`true # $(${COMMIT_CALL})\` y`, reader: "commit", main: true, now: false, bashRuns: false },
  { command: `x: \`true # $(${PR_CALL})\` y`, reader: "pr", main: true, now: false, bashRuns: false },
  { command: `\n## x (${COMMIT_CALL})`, reader: "commit", main: true, now: false, bashRuns: false },
  // The hooks-reference shapes-table examples of AC-STE-910.14 (red on main).
  { command: `cat <<X\n$(${COMMIT_CALL})\nX`, reader: "commit", main: false, now: true, bashRuns: true },
  { command: `# don't\n${COMMIT_CALL}`, reader: "commit", main: false, now: true, bashRuns: true },
  { command: `cat <<\\X\nhi\nX\n${COMMIT_CALL}`, reader: "commit", main: false, now: true, bashRuns: true },
  // The two AC-STE-902.6 rows the near miss now explains as runs (AC-STE-910.11).
  { command: `bash <<'X'\nbun run ${DOOR} gate-check /s/b\nX`, reader: "nearMiss", main: null, now: "redirection", bashRuns: true },
  { command: `cat <<EOF\n$(bun run ${DOOR} gate-check /s/b)\nEOF`, reader: "nearMiss", main: null, now: "redirection", bashRuns: true },
  // An option-walk change found at review: an unquoted redirection before -c is skipped, and bash runs the commit.
  { command: "bash 2>&1 -c 'git -C /s/b commit -m x'", reader: "commit", main: false, now: true, bashRuns: true },
  { command: "bash 2>/dev/null -c 'git -C /s/b commit -m x'", reader: "commit", main: false, now: true, bashRuns: true },
  // Review round 1: an ANSI-C quoted delimiter terminates after quote removal, and an
  // escaped `\$(` inside a substitution is literal text (bash runs only the echo).
  { command: `cat <<$'EOF'\nx\nEOF\n${COMMIT_CALL}`, reader: "commit", main: false, now: true, bashRuns: true },
  { command: `echo $(echo \\$(${COMMIT_CALL}))`, reader: "commit", main: true, now: false, bashRuns: false },
];

function readNow(row: ChangedVerdict): boolean | string | null {
  if (row.reader === "nearMiss") return gateReceiptNearMiss(row.command);
  if (row.reader === "commit") return commitOf(row.command).isCommit;
  if (row.reader === "pr") return prOf(row.command).isPr;
  const s = row.reader.slice("outcome:".length) as (typeof SKILL_WORDS)[number];
  return namesGateOutcomeFor(row.command, gateSubject(s));
}

describe("AC-STE-910.13 — the CHANGED_VERDICTS table", () => {
  test("every row's new value differs from its main value", () => {
    expect(CHANGED_VERDICTS.filter((r) => r.main === r.now).map((r) => r.command)).toEqual([]);
  });

  test("every row's new value equals bashRuns (commit, PR and outcome readers)", () => {
    expect(CHANGED_VERDICTS.filter((r) => r.reader !== "nearMiss" && r.now !== r.bashRuns).map((r) => r.command)).toEqual([]);
  });

  for (const row of CHANGED_VERDICTS) {
    test(`${row.reader}: ${JSON.stringify(row.command.replace(DOOR, "<door>"))} → ${row.now}`, () => {
      expect(readNow(row)).toBe(row.now);
    });
  }
});

// ===========================================================================
// § Requirement — "It is looser only where bash runs nothing." A `-c` string
// whose first word is a redirection still runs the command after it.
// ===========================================================================

describe("Requirement — looser only where bash runs nothing: a -c string that starts with a redirection", () => {
  test("resolveCommitTarget: `bash -c '>/dev/null; git -C /s/b commit -m x'` → isCommit, repoRoot /s/b", () => {
    const t = commitOf("bash -c '>/dev/null; git -C /s/b commit -m x'");
    expect({ isCommit: t.isCommit, repoRoot: t.repoRoot }).toEqual({ isCommit: true, repoRoot: "/s/b" });
  });

  test("resolvePrTarget: `bash -c '>/dev/null; gh pr create --fill'` → isPr", () => {
    expect(prOf("bash -c '>/dev/null; gh pr create --fill'").isPr).toBe(true);
  });

  test("shellInvocations: `sh -c '>/dev/null; git status'` yields git status", () => {
    expect(shellInvocations("sh -c '>/dev/null; git status'", "/s/a").map((i) => i.argv)).toContainEqual(["git", "status"]);
  });

  test("guard: `bash 2>/dev/null -c '…commit…'` → isCommit (an unquoted redirection before -c is skipped)", () => {
    expect(commitOf("bash 2>/dev/null -c 'git -C /s/b commit -m x'").isCommit).toBe(true);
  });

  test("guard: `bash -c '…commit…' 2>&1` → isCommit (a trailing redirection is skipped)", () => {
    expect(commitOf("bash -c 'git -C /s/b commit -m x' 2>&1").isCommit).toBe(true);
  });
});

// ===========================================================================
// AC-STE-910.15 — the FULL_READING doc comment names the grammar and its readers.
// ===========================================================================

describe("AC-STE-910.15 — the doc comment above `export const FULL_READING`", () => {
  const src = readFileSync(join(SRC, "shell_invocations.ts"), "utf8");
  const at = src.indexOf("export const FULL_READING");
  const docStart = at < 0 ? -1 : src.lastIndexOf("/**", at);
  const doc = docStart < 0 ? "" : src.slice(docStart, at);

  test("CONTROL — the doc comment is found and still says `Every rule on`", () => {
    expect({ found: at >= 0 && docStart >= 0, everyRule: doc.includes("Every rule on") }).toEqual({
      found: true,
      everyRule: true,
    });
  });

  test("it no longer reads only the one-line `Every rule on` sentence", () => {
    expect(doc.trim()).not.toBe("/** Every rule on: the recogniser as `shellInvocations` exposes it. */");
  });

  for (const re of [/comment/i, /heredoc/i, /delimiter/i]) {
    test(`it matches ${re}`, () => {
      expect(re.test(doc)).toBe(true);
    });
  }

  for (const reader of ["resolveCommitTarget", "resolvePrTarget", "namesGateOutcomeFor", "gateReceiptNearMiss"]) {
    test(`it names the reader \`${reader}\``, () => {
      expect(doc.includes(reader)).toBe(true);
    });
  }
});

// ===========================================================================
// AC-STE-910.16 — the limits line after the shapes table.
// ===========================================================================

describe("AC-STE-910.16 — the shapes the reader does not read are stated", () => {
  const md = readFileSync(DOC, "utf8");
  const lines = md.split("\n");
  const heading = lines.findIndex((l) => /^#+\s+Recognised command shapes\s*$/.test(l));
  let i = heading + 1;
  while (i > 0 && i < lines.length && !lines[i]!.trim().startsWith("|")) i++;
  while (i > 0 && i < lines.length && lines[i]!.trim().startsWith("|")) i++;
  // The region after the table, up to the next horizontal rule or heading.
  const after: string[] = [];
  for (let j = i; heading >= 0 && j < lines.length; j++) {
    if (/^---\s*$/.test(lines[j]!) || /^#+\s/.test(lines[j]!)) break;
    after.push(lines[j]!);
  }

  const needles: Array<[string, RegExp]> = [
    ["here-strings `<<<`", /<<</],
    ["`cat <<X | bash`", /cat <<X \\?\| bash/],
    ["`echo … | bash`", /echo [^`]*\\?\| bash/],
    ["`source /dev/stdin <<X`", /source \/dev\/stdin <<X/],
    ["`0<<X`", /\b0<<X/],
    ["`3<<X`", /\b3<<X/],
    ["`bash - <<X`", /bash - <<X/],
  ];

  test("CONTROL — the shapes table is found", () => {
    expect({ heading: heading >= 0, tableEnds: i > heading + 1 }).toEqual({ heading: true, tableEnds: true });
  });

  test("one line after the table names every unread shape", () => {
    const hits = (l: string): number => needles.filter(([, re]) => re.test(l)).length;
    const best = after.reduce((b, l) => (hits(l) > hits(b) ? l : b), "");
    expect(needles.filter(([, re]) => !re.test(best)).map(([n]) => n)).toEqual([]);
  });
});

// ===========================================================================
// Review round 1 — rows measured against /bin/bash 3.2 with an echo marker.
//
// Each row is a template over `{C}`, filled with the commit call, the request
// call and the gate-check outcome call; the expected verdict is whether bash
// runs the call, a literal per row.
// ===========================================================================

type ReviewReader = "commit" | "pr" | "outcome:gate-check";
const REVIEW_READERS: readonly ReviewReader[] = ["commit", "pr", "outcome:gate-check"];

const reviewCall = (r: ReviewReader): string =>
  r === "commit" ? COMMIT_CALL : r === "pr" ? PR_CALL : outcomeCall("gate-check");

/** The reader's verdict, in a shape that also pins the commit target when read. */
const reviewVerdict = (r: ReviewReader, cmd: string): unknown => {
  if (r === "commit") {
    const t = commitOf(cmd);
    return t.isCommit ? { isCommit: true, repoRoot: t.repoRoot } : { isCommit: false };
  }
  if (r === "pr") return { isPr: prOf(cmd).isPr };
  return { names: namesGateOutcomeFor(cmd, gateSubject("gate-check")) };
};

const reviewExpected = (r: ReviewReader, runs: boolean): unknown =>
  r === "commit"
    ? runs
      ? { isCommit: true, repoRoot: "/s/b" }
      : { isCommit: false }
    : r === "pr"
      ? { isPr: runs }
      : { names: runs };

const reviewRows = (
  rows: ReadonlyArray<{ shape: string; runs: boolean; readers?: readonly ReviewReader[] }>,
): void => {
  for (const { shape, runs, readers } of rows) {
    for (const r of readers ?? REVIEW_READERS) {
      test(`${r}: ${JSON.stringify(shape)} → ${runs ? "read" : "not read"}`, () => {
        expect(reviewVerdict(r, shape.split("{C}").join(reviewCall(r)))).toEqual(reviewExpected(r, runs));
      });
    }
  }
};

describe("Review round 1 — a # inside an expansion, a test, arithmetic or an extglob is not a comment", () => {
  reviewRows([
    { shape: "echo ${x:- #a}; {C}", runs: true },
    { shape: "x=${y:- #}; {C}", runs: true },
    { shape: "echo ${x//#/ #}; {C}", runs: true },
    { shape: "[[ $x =~ ^(#|//) ]] || {C}", runs: true },
    { shape: "[[ a =~ (#) ]]; {C}", runs: true },
    { shape: "(( x = 1 #)); {C}", runs: true },
    { shape: "shopt -s extglob\necho @(#a|x); {C}", runs: true },
    { shape: "bash -c 'echo ${x:- #}; {C}'", runs: true },
    { shape: "eval 'echo ${x:- #}; {C}'", runs: true },
  ]);
  describe("guard — a real comment", () => {
    reviewRows([{ shape: "echo a #b; {C}", runs: false }]);
  });
});

describe("Review round 1 — a heredoc is a shell's script only when the shell reads and runs its stdin", () => {
  reviewRows([
    { shape: "bash -n <<'X'\n{C}\nX", runs: false },
    { shape: "bash --version <<'X'\n{C}\nX", runs: false },
    { shape: "bash <<'X' </dev/null\n{C}\nX", runs: false },
    { shape: "xargs bash <<'X'\n{C}\nX", runs: false },
  ]);
  describe("guard — an option that still runs stdin", () => {
    reviewRows([{ shape: "bash -x <<'X'\n{C}\nX", runs: true }]);
  });
});

describe("Review round 1 — an ANSI-C quoted delimiter is compared after quote removal", () => {
  reviewRows([
    { shape: "cat > n.md <<$'EOF'\ntext\n$EOF\n{C}\nEOF", runs: false },
    { shape: "cat <<$'EOF'\nx\nEOF\n{C}", runs: true },
  ]);
});

describe("Review round 1 — only a real substitution in an unquoted heredoc body runs", () => {
  reviewRows([
    { shape: "cat > n.md <<EOF\nthe ` key\n{C}\nEOF", runs: false },
    { shape: "cat <<EOF\n$(( {C} ))\nEOF", runs: false, readers: ["commit"] },
    { shape: "cat <<X\npid=$$({C})\nX", runs: false },
    { shape: "cat <<X\n$(echo \\$({C}))\nX", runs: false },
  ]);
  describe("guard — a real substitution", () => {
    reviewRows([{ shape: "cat <<EOF\n$({C})\nEOF", runs: true }]);
  });
});
