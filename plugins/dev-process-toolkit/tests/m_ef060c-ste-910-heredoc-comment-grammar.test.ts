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
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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
// Fix round 1 — the shapes of AC-STE-910.18 to AC-STE-910.24, with `{C}`
// standing for the hidden call. Every one was measured against /bin/bash 3.2
// with an `echo` marker in place of the call: bash runs it.
// ===========================================================================

/** AC-STE-910.18 — a redirection word before the command name. */
const REDIRECTION_PREFIX_SHAPES: readonly string[] = ["2>&1 {C}", ">/dev/null {C}", "> o {C}", "2>/dev/null > o {C}"];

/** AC-STE-910.19 — a shell given an option argument, or named by an absolute path. */
const OPTION_ARGUMENT_SHAPES: readonly string[] = [
  "/bin/bash -c '{C}'",
  "/usr/bin/env bash -c '{C}'",
  "bash -euo pipefail -c '{C}'",
  "bash -eo pipefail -c '{C}'",
  "bash -O extglob -c '{C}'",
  "bash +O extglob -c '{C}'",
  "bash --rcfile /dev/null -c '{C}'",
  "bash --init-file /dev/null -c '{C}'",
  "bash -O extglob <<'X'\n{C}\nX",
  "bash --rcfile x <<'X'\n{C}\nX",
  "/bin/bash <<'X'\n{C}\nX",
  "bash -euo pipefail <<'X'\n{C}\nX",
];

/** AC-STE-910.21 — `$((` in an unquoted heredoc body that closes as a subshell. */
const ARITH_SUBSHELL_SHAPES: readonly string[] = [
  "cat <<EOF\n$((true); {C})\nEOF",
  "cat <<EOF\n$(({C}) )\nEOF",
  // Ends in `))` but the `)` closing the inner `(` is followed by `;`: bash re-parses it as a substitution.
  "cat <<EOF\n$(({C}); (true))\nEOF",
];

/** AC-STE-910.22 — a quoted word whose text equals an unquoted redirection word. */
const QUOTED_TWIN_SHAPES: readonly string[] = ["bash -c 2>&1 '{C}' '2>&1'"];

/** AC-STE-910.23 — `<&0` and `0<&0` leave a nested shell's heredoc stdin in place. */
const FD0_DUP_SHAPES: readonly string[] = ["bash <<'X' <&0\n{C}\nX", "bash <<'X' 0<&0\n{C}\nX"];

/** AC-STE-910.24 — delimiter edge cases that terminate a body where bash does. */
const EDGE_DELIMITER_SHAPES: readonly string[] = [
  "cat <<$'E\\x4fF'\nx\nEOF\n{C}",
  "cat <<\\\nEOF\nx\nEOF\n{C}",
  "cat <<E\\\nOF\nx\nEOF\n{C}",
  "cat <<EOF\nx\nE\\\nOF\n{C}",
];

/**
 * AC-STE-910.27 — Stage B review shapes. Each gives `isCommit: false` at 777c9c0c,
 * and /bin/bash 3.2 with a PATH-shim git runs the git call in each.
 */
const STAGE_B_SHAPES: readonly string[] = [
  // A redirection after a reserved word, `!`, an assignment or a wrapper.
  "if true; then 2>/dev/null {C}; fi",
  "{ 2>/dev/null {C}; }",
  "! 2>/dev/null {C}",
  "FOO=1 2>/dev/null {C}",
  "env 2>/dev/null {C}",
  "nohup 2>/dev/null {C}",
  "time 2>/dev/null {C}",
  // A bare here-string operator before the command name.
  "<<< x {C}",
  // A quoted parenthesis inside a `$((` body span, double- and single-quoted.
  'cat <<EOF\n$((echo "(" ; {C}) ))\nEOF',
  "cat <<EOF\n$((echo '(' ; {C}) ))\nEOF",
  // An ANSI-C heredoc delimiter cut at a decoded NUL.
  "cat <<$'EOF\\x00x'\nx\nEOF\n{C}",
  // A bare `<& 0` after a nested shell's heredoc.
  "bash <<'X' <& 0\n{C}\nX",
  // An `o` anywhere in an option cluster, each `o` taking the next word in order.
  "bash -oc pipefail '{C}'",
  "bash -co pipefail '{C}'",
];

/** AC-STE-910.20 — `call` wrapped in `depth` nested `bash <<'Dk'` (or `bash <<Dk`) levels. */
const nestHeredoc = (depth: number, quoted: boolean, call: string): string => {
  let s = call;
  for (let k = depth; k >= 1; k--) s = `bash <<${quoted ? `'D${k}'` : `D${k}`}\n${s}\nD${k}`;
  return s;
};

/** AC-STE-910.40 — `call` wrapped in `depth` nested `bash -c '…'` levels. */
const nestDashC = (depth: number, call: string): string => {
  let s = call;
  for (let k = 0; k < depth; k++) s = `bash -c '${s.replaceAll("'", "'\\''")}'`;
  return s;
};

// ===========================================================================
// Fix round 2 — AC-STE-910.28 to AC-STE-910.37: the shapes, with `{C}` standing
// for the hidden call. Every one was run under /bin/bash 3.2 with a PATH-shim
// git, gh and bun; `bashRuns` below is what bash did.
// ===========================================================================

/** AC-STE-910.28 — a case pattern's `)` after a quoted operator-like word. bash runs the call. */
const CASE_PATTERN_SHAPES: readonly string[] = [
  "case y in x|'>y'|y) bash 2>&1 -c '{C}';; esac",
  "case y in '>y'|y) 2>/dev/null {C};; esac",
  "case y in a|'<y'|y) bash <<'X' <&0\n{C}\nX\n;; esac",
];

/** AC-STE-910.29 — `>|` (noclobber override) is one redirection operator. bash runs the call. */
const NOCLOBBER_SHAPES: readonly string[] = [">|o {C}", "2>|o {C}", ">| o {C}", "bash -c '>|o {C}'", ">|o bash <<'X'\n{C}\nX"];

/** AC-STE-910.31 — every `o` and every `O` in an option cluster takes the next word. bash runs the call. */
const OPTION_CLUSTER_SHAPES: readonly string[] = [
  "bash -eO extglob -c '{C}'",
  "bash -Oe extglob -c '{C}'",
  "bash -euO extglob -c '{C}'",
  "bash +eO extglob -c '{C}'",
  "bash -Oc extglob '{C}'",
  "bash -cO extglob '{C}'",
  "bash -oO pipefail extglob -c '{C}'",
  "bash -Oo extglob pipefail -c '{C}'",
  "bash -eO extglob <<'X'\n{C}\nX",
  "bash -euO extglob <<'X'\n{C}\nX",
];

/** AC-STE-910.32 — a long option after a short one: bash refuses both, so neither runs the call. */
const REFUSED_LONG_OPTION_SHAPES: readonly string[] = ["bash -c --rcfile x '{C}'", "bash -e --rcfile x -c '{C}'"];

/** AC-STE-910.32 — bash 3.2 leaves `\u` and `\U` undecoded in a `$'…'` delimiter: the body swallows the call. */
const BASH32_UNDECODED_KEEPS_BODY: readonly string[] = [
  "cat <<$'\\u0045OF'\nx\nEOF\n{C}",
  "cat <<$'\\U00000045OF'\nx\nEOF\n{C}",
];

/** AC-STE-910.32 — the literal `\u0045OF` line terminates that delimiter, and bash runs the call. */
const BASH32_UNDECODED_TERMINATES: readonly string[] = ["cat <<$'\\u0045OF'\nx\n\\u0045OF\n{C}"];

/** AC-STE-910.34 — a backtick span inside a `$((` body span. bash runs the call. */
const ARITH_BACKTICK_SHAPES: readonly string[] = ["cat <<EOF\n$((echo `echo ))`; {C}) )\nEOF"];

/** AC-STE-910.35 — fd-0 self-duplications that leave a nested shell's heredoc stdin in place. bash runs the call. */
const FD0_SELF_DUP_SHAPES: readonly string[] = [
  "bash <<'X' <&0-\n{C}\nX",
  "bash <<'X' 0<&0-\n{C}\nX",
  "bash <<'X' <&00\n{C}\nX",
  "bash <<'X' <&000\n{C}\nX",
  "bash <<'X' 00<&0\n{C}\nX",
  "bash <<'X' <& 00\n{C}\nX",
];

/** AC-STE-910.24 (amended) — a continued body line before the terminator keeps the call in the body. */
const CONTINUED_BODY_SHAPE = "cat <<EOF\nline \\\nEOF\n{C}";

/** AC-STE-910.37 — round-1 option-walk changes the round-1 table missed. */
const ROUND1_REFUSED_ATTACHED_SHAPES: readonly string[] = ["bash -opipefail -c '{C}'", "bash -Oextglob -c '{C}'"];
const ROUND1_C_THEN_O_SHAPES: readonly string[] = ["bash -c -O extglob '{C}'"];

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
  // Amended by AC-STE-926.1 (M_29ab3f): the `bash <<'X'` receipt-call row left this table: that call is read as a run now, so it is no near miss.
  { command: `cat <<EOF\n$(bun run ${DOOR} gate-check /s/b)\nEOF`, reader: "nearMiss", main: null, now: "redirection", bashRuns: true },
  // An option-walk change found at review: an unquoted redirection before -c is skipped, and bash runs the commit.
  { command: "bash 2>&1 -c 'git -C /s/b commit -m x'", reader: "commit", main: false, now: true, bashRuns: true },
  { command: "bash 2>/dev/null -c 'git -C /s/b commit -m x'", reader: "commit", main: false, now: true, bashRuns: true },
  // Review round 1: an ANSI-C quoted delimiter terminates after quote removal, and an
  // escaped `\$(` inside a substitution is literal text (bash runs only the echo).
  { command: `cat <<$'EOF'\nx\nEOF\n${COMMIT_CALL}`, reader: "commit", main: false, now: true, bashRuns: true },
  { command: `echo $(echo \\$(${COMMIT_CALL}))`, reader: "commit", main: true, now: false, bashRuns: false },
  // AC-STE-910.26 — fix round 1 (AC-STE-910.18 to AC-STE-910.24). Main is 777c9c0c;
  // every shape was run under /bin/bash 3.2 with an `echo` marker: bash runs the call.
  ...READERS.flatMap((reader) =>
    [
      ...REDIRECTION_PREFIX_SHAPES,
      ...OPTION_ARGUMENT_SHAPES,
      ...ARITH_SUBSHELL_SHAPES,
      ...QUOTED_TWIN_SHAPES,
      ...FD0_DUP_SHAPES,
      ...EDGE_DELIMITER_SHAPES,
    ].map((shape) => ({ command: fill(shape, callFor(reader)), reader, main: false, now: true, bashRuns: true })),
  ),
  // The literal `git commit -m x` rows of AC-STE-910.21 and AC-STE-910.22 change the commit verdict too.
  { command: "cat <<EOF\n$((true); git commit -m x)\nEOF", reader: "commit", main: false, now: true, bashRuns: true },
  { command: "cat <<EOF\n$((git commit -m x) )\nEOF", reader: "commit", main: false, now: true, bashRuns: true },
  // AC-STE-910.21 amended: a `$((` whose inner `(` closes without a `)` at once is a substitution.
  { command: "cat <<EOF\n$((git commit -m x); (true))\nEOF", reader: "commit", main: false, now: true, bashRuns: true },
  { command: "bash -c 2>&1 'git commit -m x' '2>&1'", reader: "commit", main: false, now: true, bashRuns: true },
  // AC-STE-910.27 (differential run 3): a here-string word made the old lexer open a heredoc that swallowed every later line.
  { command: "read a <<<\"x\"; cat > f <<EOF\nbody\nEOF\ngit -C /s/b commit -m x", reader: "commit", main: false, now: true, bashRuns: true },
  // AC-STE-910.27 guard: main read the -c string as the commit; with each `o` taking the next word it is `-o`'s argument, and bash refuses the call.
  { command: "bash -co 'git -C /s/b commit -m x' pipefail", reader: "commit", main: true, now: false, bashRuns: false },
  // AC-STE-910.20 — nine heredoc levels: main read nothing; now a commit, unplaced.
  { command: nestHeredoc(9, true, COMMIT_CALL), reader: "commit", main: false, now: true, bashRuns: true },
  { command: nestHeredoc(9, false, COMMIT_CALL), reader: "commit", main: false, now: true, bashRuns: true },
  // AC-STE-910.27 — Stage B review shapes, commit reader. Main is 777c9c0c; each was
  // run under /bin/bash 3.2 with a PATH-shim git: bash runs the git call.
  ...STAGE_B_SHAPES.map((shape) => ({
    command: fill(shape, COMMIT_CALL),
    reader: "commit" as const,
    main: false,
    now: true,
    bashRuns: true,
  })),

  // =========================================================================
  // Fix round 2 — AC-STE-910.28 to AC-STE-910.37. Main is ede386e4 unless a row
  // says otherwise; `bashRuns` is /bin/bash 3.2 with a PATH-shim git, gh and bun.
  // =========================================================================
  // AC-STE-910.28, .29, .31, .34, .35 — stricter: bash runs the call, ede386e4 read nothing.
  ...READERS.flatMap((reader) =>
    [
      ...CASE_PATTERN_SHAPES,
      ...NOCLOBBER_SHAPES,
      ...OPTION_CLUSTER_SHAPES,
      ...ARITH_BACKTICK_SHAPES,
      // `00<&0` already holds at ede386e4, so it is no changed verdict.
      ...FD0_SELF_DUP_SHAPES.filter((s) => !s.includes(" 00<&0")),
    ].map((shape) => ({ command: fill(shape, callFor(reader)), reader, main: false, now: true, bashRuns: true })),
  ),
  // AC-STE-910.29 — `>|` between a program's own words.
  { command: "git -C /s/b >|o commit -m x", reader: "commit", main: false, now: true, bashRuns: true },
  // AC-STE-910.29 guards — bash writes a file named `git`, so nothing is committed. ede386e4 read a commit.
  { command: "echo >| git commit -m x", reader: "commit", main: true, now: false, bashRuns: false },
  { command: "echo hi >|git commit -m x", reader: "commit", main: true, now: false, bashRuns: false },
  // AC-STE-910.30 — a redirection word between a program's own words is not argv.
  { command: "git -C /s/b 2>&1 commit -m x", reader: "commit", main: false, now: true, bashRuns: true },
  { command: "git 2>&1 -C /s/b commit -m x", reader: "commit", main: false, now: true, bashRuns: true },
  { command: "git -C /s/b >o commit -m x", reader: "commit", main: false, now: true, bashRuns: true },
  { command: "gh 2>&1 pr create --fill", reader: "pr", main: false, now: true, bashRuns: true },
  { command: "gh pr 2>&1 create --fill", reader: "pr", main: false, now: true, bashRuns: true },
  { command: `bun 2>&1 run ${DOOR} outcome gate-check`, reader: "outcome:gate-check", main: false, now: true, bashRuns: true },
  { command: `bun run 2>&1 ${DOOR} outcome gate-check`, reader: "outcome:gate-check", main: false, now: true, bashRuns: true },
  { command: `bun run ${DOOR} 2>&1 outcome gate-check`, reader: "outcome:gate-check", main: false, now: true, bashRuns: true },
  // AC-STE-910.32 — looser: bash refuses a long option after a short one; ede386e4 read the call.
  ...READERS.flatMap((reader) =>
    REFUSED_LONG_OPTION_SHAPES.map((shape) => ({ command: fill(shape, callFor(reader)), reader, main: true, now: false, bashRuns: false })),
  ),
  // AC-STE-910.32 / AC-STE-910.37 — the bash 3.2 `$'\u…'` rows. Round 1 decoded `\u` and `\U`
  // (ede386e4); 777c9c0c already agreed with bash, so the change these rows record is from ede386e4.
  ...READERS.flatMap((reader) => [
    ...BASH32_UNDECODED_KEEPS_BODY.map((shape) => ({ command: fill(shape, callFor(reader)), reader, main: true, now: false, bashRuns: false })),
    ...BASH32_UNDECODED_TERMINATES.map((shape) => ({ command: fill(shape, callFor(reader)), reader, main: false, now: true, bashRuns: true })),
  ]),
  // AC-STE-910.37 — the round-1 changes the round-1 table missed. Main is 777c9c0c for these.
  // The nine-level `bash <<'Dk'` rows, PR reader: 777c9c0c read nothing; bash runs the request.
  { command: nestHeredoc(9, true, PR_CALL), reader: "pr", main: false, now: true, bashRuns: true },
  { command: nestHeredoc(9, false, PR_CALL), reader: "pr", main: false, now: true, bashRuns: true },
  ...READERS.flatMap((reader) => [
    // The continued body line of AC-STE-910.24: 777c9c0c read the call; bash keeps it in the body.
    { command: fill(CONTINUED_BODY_SHAPE, callFor(reader)), reader, main: true, now: false, bashRuns: false },
    // An attached option argument: bash 3.2 refuses `-opipefail` and `-Oextglob`; 777c9c0c read the call.
    ...ROUND1_REFUSED_ATTACHED_SHAPES.map((shape) => ({ command: fill(shape, callFor(reader)), reader, main: true, now: false, bashRuns: false })),
    // `-O` after `-c`: 777c9c0c read nothing; bash runs the call.
    ...ROUND1_C_THEN_O_SHAPES.map((shape) => ({ command: fill(shape, callFor(reader)), reader, main: false, now: true, bashRuns: true })),
  ]),
  // AC-STE-910.38 changes no verdict from main bce8fc80: `>>|`, `<>|` and `&>|` read nothing
  // there and at ede386e4 alike, so restoring that verdict adds no row.
  // AC-STE-910.40 — an outcome call nested past MAX_NESTING fails closed. Main bce8fc80 read
  // nothing at nine levels; /bin/bash 3.2 runs the call through all nine (PATH-shim bun).
  ...SKILL_WORDS.flatMap((s) => [
    { command: nestHeredoc(9, true, outcomeCall(s)), reader: `outcome:${s}` as Reader, main: false, now: true, bashRuns: true },
    { command: nestHeredoc(9, false, outcomeCall(s)), reader: `outcome:${s}` as Reader, main: false, now: true, bashRuns: true },
    { command: nestDashC(9, outcomeCall(s)), reader: `outcome:${s}` as Reader, main: false, now: true, bashRuns: true },
  ]),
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

// ===========================================================================
// Fix round 1 — AC-STE-910.18 to AC-STE-910.25.
// ===========================================================================

/** The `Recognised command shapes` table rows, read the way the shapes grader reads them. */
const shapeRows = (): Array<{ example: string; verdict: string }> => {
  const lines = readFileSync(DOC, "utf8").split("\n");
  const h = lines.findIndex((l) => /^#+\s+Recognised command shapes\s*$/.test(l));
  if (h < 0) return [];
  let i = h + 1;
  while (i < lines.length && !lines[i]!.trim().startsWith("|")) i++;
  const cells = (line: string): string[] => {
    const out: string[] = [];
    let cur = "";
    for (let j = 0; j < line.length; j++) {
      if (line[j] === "\\" && line[j + 1] === "|") {
        cur += "|";
        j++;
      } else if (line[j] === "|") {
        out.push(cur);
        cur = "";
      } else cur += line[j];
    }
    out.push(cur);
    return out.slice(1, -1).map((s) => s.trim());
  };
  const rows: Array<{ example: string; verdict: string }> = [];
  for (i += 2; i < lines.length && lines[i]!.trim().startsWith("|"); i++) {
    const [, example, verdict] = cells(lines[i]!);
    const m = (example ?? "").match(/^(`+)\s?([\s\S]*?)\s?\1$/);
    rows.push({ example: (m ? m[2]! : (example ?? "")).replaceAll("\\n", "\n"), verdict: (verdict ?? "").toLowerCase() });
  }
  return rows;
};

/** A commit-gate `recognised` row (not a `(PR)` row) whose example satisfies `has`. */
const hasRecognisedRow = (has: (ex: string) => boolean): boolean =>
  shapeRows().some((r) => r.verdict.startsWith("recognised") && !r.verdict.includes("(pr)") && has(r.example));

describe("AC-STE-910.18 — a redirection word before the command name is not argv[0]", () => {
  for (const cmd of ["2>&1 git status", ">/dev/null git status", "> o git status", "2>/dev/null > o git status"]) {
    test(`${JSON.stringify(cmd)} → contains [git status]`, () => {
      expect(hasArgv(cmd, ["git", "status"])).toBe(true);
    });
  }

  for (const shape of ["2>&1 {C}", ">/dev/null {C}", "> o {C}"]) {
    const cmd = fill(shape, COMMIT_CALL);
    test(`resolveCommitTarget: ${JSON.stringify(cmd)} → isCommit, repoRoot /s/b`, () => {
      const t = commitOf(cmd);
      expect({ isCommit: t.isCommit, repoRoot: t.repoRoot }).toEqual({ isCommit: true, repoRoot: "/s/b" });
    });
  }

  for (const shape of ["2>&1 {C}", "> o {C}"]) {
    const cmd = fill(shape, PR_CALL);
    test(`resolvePrTarget: ${JSON.stringify(cmd)} → isPr`, () => {
      expect(prOf(cmd).isPr).toBe(true);
    });
  }

  for (const s of SKILL_WORDS) {
    test(`namesGateOutcomeFor(${s}): \`2>&1 <outcome call>\` → true`, () => {
      expect(namesGateOutcomeFor(`2>&1 ${outcomeCall(s)}`, gateSubject(s))).toBe(true);
    });
  }

  describe("guards — a quoted redirection word, or one after the command name, changes nothing", () => {
    for (const cmd of [`'2>&1' ${COMMIT_CALL}`, `echo 2>&1 ${COMMIT_CALL}`]) {
      test(`${JSON.stringify(cmd)} → no commit`, () => {
        expect(commitOf(cmd).isCommit).toBe(false);
      });
    }
  });

  test("the shapes table has a `recognised` row for a redirection before the command name", () => {
    const LEADING_REDIRECTION = /^(?:\d+|&)?(?:>>|>&|>\||<>|<&|>|<)/;
    expect(hasRecognisedRow((ex) => LEADING_REDIRECTION.test(ex.trimStart()) && ex.trimEnd().endsWith(COMMIT_CALL))).toBe(
      true,
    );
  });
});

describe("AC-STE-910.19 — the option walk knows option arguments and absolute shell paths", () => {
  for (const shape of OPTION_ARGUMENT_SHAPES) {
    const cmd = fill(shape, COMMIT_CALL);
    test(`resolveCommitTarget: ${JSON.stringify(cmd)} → isCommit, repoRoot /s/b`, () => {
      const t = commitOf(cmd);
      expect({ isCommit: t.isCommit, repoRoot: t.repoRoot }).toEqual({ isCommit: true, repoRoot: "/s/b" });
    });
    test(`resolvePrTarget: ${JSON.stringify(fill(shape, PR_CALL))} → isPr`, () => {
      expect(prOf(fill(shape, PR_CALL)).isPr).toBe(true);
    });
    for (const s of SKILL_WORDS) {
      test(`namesGateOutcomeFor(${s}): ${JSON.stringify(fill(shape, "<outcome call>"))} → true`, () => {
        expect(namesGateOutcomeFor(fill(shape, outcomeCall(s)), gateSubject(s))).toBe(true);
      });
    }
  }

  describe("guards — a script operand after the option argument keeps the heredoc data", () => {
    for (const shape of ["bash -O extglob x.sh <<'X'\n{C}\nX", "bash --rcfile x x.sh <<'X'\n{C}\nX"]) {
      test(`${JSON.stringify(shape)} → no commit`, () => {
        expect(commitOf(fill(shape, COMMIT_CALL)).isCommit).toBe(false);
      });
    }
  });

  test("the shapes table has a `recognised` row for a shell given an option argument or an absolute path", () => {
    const SHELL = /^(?:sh|bash|zsh|dash|ksh)$/;
    const has = (ex: string): boolean => {
      const words = ex.trimStart().split(/\s+/);
      const w0 = words[0] ?? "";
      const absShell = w0.startsWith("/") && SHELL.test(w0.slice(w0.lastIndexOf("/") + 1));
      const optArg =
        SHELL.test(w0) && words.slice(1).some((w) => /^[-+][A-Za-z]*o$/.test(w) || /^[-+]O$/.test(w) || /^--(?:rcfile|init-file)$/.test(w));
      return (absShell || optArg) && ex.includes(COMMIT_CALL);
    };
    expect(hasRecognisedRow(has)).toBe(true);
  });
});

describe("AC-STE-910.20 — a heredoc script nested past MAX_NESTING fails closed", () => {
  for (const quoted of [true, false]) {
    test(`9 nested \`bash <<${quoted ? "'Dk'" : "Dk"}\` levels → isCommit, repoRoot null`, () => {
      const t = commitOf(nestHeredoc(9, quoted, COMMIT_CALL));
      expect({ isCommit: t.isCommit, repoRoot: t.repoRoot }).toEqual({ isCommit: true, repoRoot: null });
    });
    test(`guard: 8 nested \`bash <<${quoted ? "'Dk'" : "Dk"}\` levels → repoRoot /s/b`, () => {
      const t = commitOf(nestHeredoc(8, quoted, COMMIT_CALL));
      expect({ isCommit: t.isCommit, repoRoot: t.repoRoot }).toEqual({ isCommit: true, repoRoot: "/s/b" });
    });
  }

  test("CONTROL — 9 nested `bash -c` levels → isCommit, repoRoot null", () => {
    let s = COMMIT_CALL;
    for (let k = 0; k < 9; k++) s = `bash -c '${s.replaceAll("'", "'\\''")}'`;
    const t = commitOf(s);
    expect({ isCommit: t.isCommit, repoRoot: t.repoRoot }).toEqual({ isCommit: true, repoRoot: null });
  });
});

describe("AC-STE-910.21 — `$((` in an unquoted heredoc body follows bash's arithmetic-or-substitution rule", () => {
  for (const cmd of [
    "cat <<EOF\n$((true); git commit -m x)\nEOF",
    "cat <<EOF\n$((git commit -m x) )\nEOF",
    "cat <<EOF\n$((git commit -m x); (true))\nEOF",
  ]) {
    test(`${JSON.stringify(cmd)} → contains [git commit -m x]`, () => {
      expect(hasArgv(cmd, ["git", "commit", "-m", "x"])).toBe(true);
    });
  }

  test("guard: `cat <<EOF\\n$((1+2))\\nEOF` names no git", () => {
    expect(argvsOf("cat <<EOF\n$((1+2))\nEOF").filter((a) => a[0] === "git")).toEqual([]);
  });

  // bash evaluates these as arithmetic: the `)` closing the inner `(` is followed at once by `)`.
  for (const cmd of ["cat <<EOF\n$(( (git commit -m x) ))\nEOF", "cat <<EOF\n$(( git commit -m x ))\nEOF"]) {
    test(`guard: ${JSON.stringify(cmd)} names no git`, () => {
      expect(argvsOf(cmd).filter((a) => a[0] === "git")).toEqual([]);
    });
  }
});

describe("AC-STE-910.22 — quoted-operator status is kept per word, not per word text", () => {
  test("`bash -c 2>&1 'git commit -m x' '2>&1'` → contains [git commit -m x]", () => {
    expect(hasArgv("bash -c 2>&1 'git commit -m x' '2>&1'", ["git", "commit", "-m", "x"])).toBe(true);
  });
});

describe("AC-STE-910.23 — `<&0` and `0<&0` leave a nested shell's heredoc stdin in place", () => {
  for (const cmd of ["bash <<'X' <&0\ngit status\nX", "bash <<'X' 0<&0\ngit status\nX"]) {
    test(`${JSON.stringify(cmd)} → contains [git status]`, () => {
      expect(hasArgv(cmd, ["git", "status"])).toBe(true);
    });
  }

  test("guard: `bash <<'X' <in.txt` stays data", () => {
    expect(hasArgv("bash <<'X' <in.txt\ngit status\nX", ["git", "status"])).toBe(false);
  });
});

describe("AC-STE-910.24 — delimiter edge cases terminate a body where bash does", () => {
  for (const cmd of [
    "cat <<$'E\\x4fF'\nx\nEOF\ngit status",
    "cat <<\\\nEOF\nx\nEOF\ngit status",
    "cat <<E\\\nOF\nx\nEOF\ngit status",
    "cat <<EOF\nx\nE\\\nOF\ngit status",
  ]) {
    test(`${JSON.stringify(cmd)} → git status runs, the body does not`, () => {
      const got = argvsOf(cmd);
      expect({
        status: got.some((a) => a.join(" ") === "git status"),
        x: got.some((a) => a.join(" ") === "x"),
      }).toEqual({ status: true, x: false });
    });
  }

  test("the limits line after the shapes table names a delimiter built by a substitution (`<<$(…)`)", () => {
    const lines = readFileSync(DOC, "utf8").split("\n");
    const limits = lines.filter((l) => /^Stated limits\b/.test(l) && /<<</.test(l));
    expect({ found: limits.length, names: limits.some((l) => /<<\$\(/.test(l)) }).toEqual({ found: 1, names: true });
  });
});

describe("AC-STE-910.27 — Stage B review shapes give the commit verdict bash gives", () => {
  for (const shape of STAGE_B_SHAPES) {
    const cmd = fill(shape, COMMIT_CALL);
    test(`resolveCommitTarget: ${JSON.stringify(cmd)} → isCommit`, () => {
      expect(commitOf(cmd).isCommit).toBe(true);
    });
  }

  test("guard: `bash -co 'git -C /s/b commit -m x' pipefail` (bash refuses it) → no commit", () => {
    expect(commitOf(fill("bash -co '{C}' pipefail", COMMIT_CALL)).isCommit).toBe(false);
  });

  // A thrown RangeError fails this test before its assertion; the input holds no commit.
  test("`cat <<$'\\UFFFFFFFF'\\nx\\n` (an escape past U+10FFFF) does not throw and names no commit", () => {
    expect(commitOf("cat <<$'\\UFFFFFFFF'\nx\n").isCommit).toBe(false);
  });
});

describe("AC-STE-910.25 — the STE-825 paragraph says which heredoc bodies are calls", () => {
  const para = readFileSync(DOC, "utf8")
    .split("\n")
    .find((l) => l.includes("**A failed run refuses too (STE-825).**")) ?? "";

  test("CONTROL — the paragraph is found and still names the quoting bodies", () => {
    expect({
      found: para.length > 0,
      notes: para.includes("cat > notes.md <<'EOF'"),
      commitF: para.includes("git commit -F - <<'EOF'"),
    }).toEqual({ found: true, notes: true, commitF: true });
  });

  test("it no longer says, unqualified, that a heredoc body is never a call", () => {
    expect(para.includes("a heredoc body (`cat > notes.md <<'EOF'`, `git commit -F - <<'EOF'`) is never a call")).toBe(false);
  });

  test("it names a body fed to a shell (`bash <<'EOF'`) as read", () => {
    expect(para.includes("bash <<'EOF'")).toBe(true);
  });

  test("it names a substitution in an unquoted body as read", () => {
    expect(/substitution[^.]*unquoted|unquoted[^.]*substitution/i.test(para)).toBe(true);
  });

  test("it names STE-910", () => {
    expect(para.includes("STE-910")).toBe(true);
  });
});

// ===========================================================================
// Fix round 2 — AC-STE-910.28 to AC-STE-910.37.
//
// Every expected verdict is a literal: what /bin/bash 3.2 did with a PATH-shim
// git, gh and bun in place of the call.
// ===========================================================================

describe("AC-STE-910.24 (amended) — a continued body line before the terminator keeps the call in the body", () => {
  reviewRows([{ shape: CONTINUED_BODY_SHAPE, runs: false }]);
});

describe("AC-STE-910.28 — a case pattern's `)` resets the quoted-operator indexes with the words", () => {
  for (const shape of CASE_PATTERN_SHAPES) {
    const cmd = fill(shape, COMMIT_CALL);
    test(`resolveCommitTarget: ${JSON.stringify(cmd)} → isCommit`, () => {
      expect(commitOf(cmd).isCommit).toBe(true);
    });
  }
});

describe("AC-STE-910.29 — `>|` is one redirection operator, never a pipe", () => {
  reviewRows(NOCLOBBER_SHAPES.map((shape) => ({ shape, runs: true })));

  test("resolveCommitTarget: `git -C /s/b >|o commit -m x` → isCommit, repoRoot /s/b", () => {
    const t = commitOf("git -C /s/b >|o commit -m x");
    expect({ isCommit: t.isCommit, repoRoot: t.repoRoot }).toEqual({ isCommit: true, repoRoot: "/s/b" });
  });

  test("guard: `echo >| git commit -m x` (bash writes a file named git) → no commit", () => {
    expect(commitOf("echo >| git commit -m x").isCommit).toBe(false);
  });
});

/**
 * AC-STE-910.30 — the 40-command benign corpus of the round-2 review. bash
 * commits nothing and opens no request in any of them.
 */
const BENIGN_CORPUS: readonly string[] = [
  "echo 2>&1",
  "cat >file <<EOF\ngit commit -m x\nEOF",
  "echo git commit -m x 2>&1",
  "echo > git commit -m x",
  "> git commit -m x",
  "2> git commit -m x",
  "cat <<< 'git commit -m x'",
  "2>&1 echo git commit -m x",
  "exec > log 2>&1",
  "echo >| git commit -m x",
  "echo hi >|git commit -m x",
  "bash -c 'echo hi' > git",
  "bash -O extglob -c 'echo git commit -m x'",
  "bash -o pipefail -c 'ls | grep x'",
  "bash --rcfile commit -c 'echo hi'",
  "bash -O extglob script.sh",
  "bash -euo pipefail script.sh",
  "> 'git' commit -m x",
  "x=1 > o echo hi",
  "{ echo; } > o 2>&1",
  "( cd /tmp ) 2>&1",
  "if [ -f x ] 2>/dev/null; then echo; fi",
  "while read l; do echo $l; done < file",
  "for f in a; do echo 2>&1 git commit -m x; done",
  "echo '2>&1' git commit -m x",
  "printf '%s\\n' x >o 2>&1 && echo ok",
  "gh pr view 2>&1",
  "gh 2>&1 pr view",
  "bun run x.ts 2>&1",
  "2>&1 bun --version",
  "> o < i cat",
  "tee >(cat) </dev/null",
  "bash -O extglob -c 'echo hi' commit",
  "bash -euo pipefail -c 'echo hi' git commit",
  "echo x | bash -o pipefail",
  "bash -x <<'X'\necho git commit -m x\nX",
  "/bin/bash --rcfile x <<'X'\necho hi\nX",
  "cat <<'X' | bash -O extglob\ngit commit -m x\nX",
  "echo hi >| out",
  "ls 2>&1 | grep x",
];

describe("AC-STE-910.30 — a redirection word between a program's own words is not argv", () => {
  for (const cmd of ["git -C /s/b 2>&1 commit -m x", "git 2>&1 -C /s/b commit -m x", "git -C /s/b >o commit -m x"]) {
    test(`resolveCommitTarget: ${JSON.stringify(cmd)} → isCommit, repoRoot /s/b`, () => {
      const t = commitOf(cmd);
      expect({ isCommit: t.isCommit, repoRoot: t.repoRoot }).toEqual({ isCommit: true, repoRoot: "/s/b" });
    });
  }

  for (const cmd of ["gh 2>&1 pr create --fill", "gh pr 2>&1 create --fill"]) {
    test(`resolvePrTarget: ${JSON.stringify(cmd)} → isPr`, () => {
      expect(prOf(cmd).isPr).toBe(true);
    });
  }

  for (const shape of ["bun 2>&1 run {D} outcome gate-check", "bun run 2>&1 {D} outcome gate-check", "bun run {D} 2>&1 outcome gate-check"]) {
    test(`namesGateOutcomeFor(gate-check): ${JSON.stringify(shape.replace("{D}", "<door>"))} → true`, () => {
      expect(namesGateOutcomeFor(shape.replace("{D}", DOOR), gateSubject("gate-check"))).toBe(true);
    });
  }

  describe("guards — a quoted redirection word, and a non-create request, stay non-calls", () => {
    // Amended by AC-STE-954.3, decided by the release orchestrator, 2026-12-26: git 2.55 runs any word as an
    // alias through `alias.<word>.command` (`2>&1` included), so the lookup now runs for this word. The row's
    // point stands: the quoted `2>&1` is argv, not a redirection, and with a readable config that defines no
    // such alias it is no commit. Its twin: with a config the lookup cannot read, the reader fails closed.
    test("`git '2>&1' commit -m x` → no commit", () => {
      expect(resolveCommitTarget("git '2>&1' commit -m x", "/s/a", ROOTS, () => null).isCommit).toBe(false);
    });
    test("twin (AC-STE-954.3): `git '2>&1' commit -m x` with an unreadable config fails closed", () => {
      expect(resolveCommitTarget("git '2>&1' commit -m x", "/s/a", ROOTS, () => undefined).isCommit).toBe(true);
    });
    test("(AC-STE-954.3) in a readable repository, `git '2>&1' commit` and `git frobnicate` are no commit through the default lookup", () => {
      const root = mkdtempSync(join(tmpdir(), "ste954-910-"));
      try {
        const env: Record<string, string> = {};
        for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("GIT_")) env[k] = v;
        writeFileSync(join(root, "empty"), "");
        Object.assign(env, { GIT_CONFIG_GLOBAL: join(root, "empty"), GIT_CONFIG_NOSYSTEM: "1" });
        const repo = join(root, "r");
        expect(Bun.spawnSync(["git", "init", "-q", repo], { env }).exitCode).toBe(0);
        const saved = { g: process.env.GIT_CONFIG_GLOBAL, s: process.env.GIT_CONFIG_NOSYSTEM };
        process.env.GIT_CONFIG_GLOBAL = env.GIT_CONFIG_GLOBAL;
        process.env.GIT_CONFIG_NOSYSTEM = "1";
        try {
          expect(resolveCommitTarget(`git -C ${repo} '2>&1' commit -m x`, repo).isCommit).toBe(false);
          expect(resolveCommitTarget(`git -C ${repo} frobnicate`, repo).isCommit).toBe(false);
        } finally {
          if (saved.g === undefined) delete process.env.GIT_CONFIG_GLOBAL;
          else process.env.GIT_CONFIG_GLOBAL = saved.g;
          if (saved.s === undefined) delete process.env.GIT_CONFIG_NOSYSTEM;
          else process.env.GIT_CONFIG_NOSYSTEM = saved.s;
        }
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
    test("`gh 2>&1 pr view` → no request", () => {
      expect(prOf("gh 2>&1 pr view").isPr).toBe(false);
    });
  });

  describe("guards — the benign corpus names no commit and no request", () => {
    for (const cmd of BENIGN_CORPUS) {
      test(`${JSON.stringify(cmd)} → isCommit false, isPr false, no gate-check outcome`, () => {
        expect({
          isCommit: commitOf(cmd).isCommit,
          isPr: prOf(cmd).isPr,
          outcome: namesGateOutcomeFor(cmd, gateSubject("gate-check")),
        }).toEqual({ isCommit: false, isPr: false, outcome: false });
      });
    }
  });
});

describe("AC-STE-910.31 — every `o` and every `O` in an option cluster takes the next word, in order", () => {
  reviewRows(OPTION_CLUSTER_SHAPES.map((shape) => ({ shape, runs: true })));
});

describe("AC-STE-910.32 — the option walk and `$'…'` delimiters follow bash 3.2", () => {
  describe("a long option after a short one: bash refuses the call", () => {
    reviewRows(REFUSED_LONG_OPTION_SHAPES.map((shape) => ({ shape, runs: false })));
  });
  describe("guard — a long option first still runs", () => {
    reviewRows([{ shape: "bash --rcfile x -e -c '{C}'", runs: true }]);
  });
  describe("`\\u` and `\\U` stay undecoded in a `$'…'` delimiter", () => {
    reviewRows([
      ...BASH32_UNDECODED_KEEPS_BODY.map((shape) => ({ shape, runs: false })),
      ...BASH32_UNDECODED_TERMINATES.map((shape) => ({ shape, runs: true })),
    ]);
  });
});

describe("AC-STE-910.33 — the continuation join and the `$((` scan are linear", () => {
  const timed = (cmd: string): number => {
    const t0 = performance.now();
    shellInvocations(cmd, "/s/a", ROOTS);
    return performance.now() - t0;
  };

  // Sizes where the quadratic code measured 1.3 s, 2.4 s and 4.8 s (ede386e4).
  test("a 10 000-line heredoc whose lines each end in 21 backslashes reads in under 500 ms", () => {
    const cmd = `cat <<EOF\n${`x${"\\".repeat(21)}\n`.repeat(10_000)}EOF\n${COMMIT_CALL}`;
    expect(timed(cmd)).toBeLessThan(500);
  });

  test("a 40 000-line continued heredoc reads in under 500 ms", () => {
    const cmd = `cat <<EOF\n${"a\\\n".repeat(40_000)}EOF\n${COMMIT_CALL}`;
    expect(timed(cmd)).toBeLessThan(500);
  });

  test("a body holding 40 000 nested `$((` reads in under 500 ms", () => {
    const cmd = `cat <<EOF\n${"$((".repeat(40_000)}1${"))".repeat(40_000)}\nEOF`;
    expect(timed(cmd)).toBeLessThan(500);
  });
});

describe("AC-STE-910.34 — the `$((` scan skips backtick and `$(…)` spans", () => {
  reviewRows(ARITH_BACKTICK_SHAPES.map((shape) => ({ shape, runs: true, readers: ["commit"] as const })));
  describe("guard — bash evaluates a `$(…)` span inside `$((` as arithmetic", () => {
    reviewRows([{ shape: "cat <<EOF\n$((echo $(echo ))); {C}) )\nEOF", runs: false, readers: ["commit"] }]);
  });
  // A stray paren in a backtick body is that substitution's own error; bash still runs the
  // command after it (checked on /bin/bash 3.2), so the reading stays balanced and placed.
  describe("a stray paren inside a backtick body leaves the enclosing command balanced", () => {
    reviewRows([
      { shape: "echo `echo ))`; {C}", runs: true, readers: ["commit"] },
      { shape: "echo `echo ((`; {C}", runs: true, readers: ["commit"] },
    ]);
  });
});

describe("AC-STE-910.35 — every fd-0 self-duplication leaves a nested shell's heredoc stdin in place", () => {
  reviewRows(FD0_SELF_DUP_SHAPES.map((shape) => ({ shape, runs: true, readers: ["commit"] as const })));
  describe("guard — a file on stdin replaces the heredoc", () => {
    reviewRows([{ shape: "bash <<'X' <in.txt\n{C}\nX", runs: false, readers: ["commit"] }]);
  });
});

describe("AC-STE-910.36 — the STE-825 paragraph's command-position definition names a leading redirection word", () => {
  const para =
    readFileSync(DOC, "utf8")
      .split("\n")
      .find((l) => l.includes("**A failed run refuses too (STE-825).**")) ?? "";
  const from = para.indexOf("in command position");
  const to = from < 0 ? -1 : para.indexOf("by any path", from);
  const definition = to < 0 ? "" : para.slice(from, to);

  test("CONTROL — the command-position definition is found and names the `VAR=value` prefixes", () => {
    expect({ found: definition.length > 0, assignments: definition.includes("`VAR=value`") }).toEqual({
      found: true,
      assignments: true,
    });
  });

  test("it names the leading redirection word `2>&1`", () => {
    expect(definition.includes("`2>&1`")).toBe(true);
  });
});

// ===========================================================================
// Fix round 3 — AC-STE-910.38 to AC-STE-910.40.
// ===========================================================================

describe("AC-STE-910.38 — only an exact `>` or `N>` joins a following `|` into `>|`", () => {
  // `>>|`, `<>|` and `&>|` are bash syntax errors (checked on /bin/bash 3.2), so bash runs
  // nothing. ede386e4 read no call in any of these, for every reader below.
  describe("the operator between a program's own words: no call", () => {
    for (const op of [">>", "<>", "&>"]) {
      test(`resolveCommitTarget: ${JSON.stringify(`git -C /s/b ${op}|o commit -m x`)} → isCommit false`, () => {
        expect(commitOf(`git -C /s/b ${op}|o commit -m x`).isCommit).toBe(false);
      });
      test(`resolvePrTarget: ${JSON.stringify(`gh pr ${op}|o create --fill`)} → isPr false`, () => {
        expect(prOf(`gh pr ${op}|o create --fill`).isPr).toBe(false);
      });
      test(`namesGateOutcomeFor(gate-check): ${JSON.stringify(`bun run <door> ${op}|o outcome gate-check`)} → false`, () => {
        expect(namesGateOutcomeFor(`bun run ${DOOR} ${op}|o outcome gate-check`, gateSubject("gate-check"))).toBe(false);
      });
    }
  });

  describe("the operator before the command name: no call", () => {
    reviewRows([">>|o {C}", "<>|o {C}", "&>|o {C}"].map((shape) => ({ shape, runs: false })));
  });

  describe("guard — `2>|o C` and `>|o C` stay calls", () => {
    reviewRows(["2>|o {C}", ">|o {C}"].map((shape) => ({ shape, runs: true })));
  });
});

describe("AC-STE-910.39 — re-indexing quoted-operator indexes onto an argv is linear", () => {
  const cmd = `find . -exec ${"a ".repeat(40_000)}{} + ${"a ".repeat(40_000)}`;

  // 96f7614e measured about 850 ms here; main bce8fc80 about 11 ms with the same verdict.
  test("`find . -exec a…{} + a…` (40 000 words each side) reads in under 500 ms", () => {
    const t0 = performance.now();
    commitOf(cmd);
    expect(performance.now() - t0).toBeLessThan(500);
  });

  test("its verdict is unchanged: no commit, no target", () => {
    const t = commitOf(cmd);
    expect({ isCommit: t.isCommit, repoRoot: t.repoRoot }).toEqual({ isCommit: false, repoRoot: null });
  });
});

describe("AC-STE-910.40 — the outcome reader fails closed past MAX_NESTING", () => {
  const OTHER: Record<(typeof SKILL_WORDS)[number], (typeof SKILL_WORDS)[number]> = {
    "gate-check": "tdd",
    tdd: "spec-review",
    "spec-review": "gate-check",
  };
  const wraps: Array<[string, (depth: number, call: string) => string]> = [
    ["bash <<'Dk'", (d, c) => nestHeredoc(d, true, c)],
    ["bash <<Dk", (d, c) => nestHeredoc(d, false, c)],
    ["bash -c", nestDashC],
  ];

  for (const s of SKILL_WORDS) {
    for (const [name, wrap] of wraps) {
      test(`${s}: 9 nested \`${name}\` levels → namesGateOutcomeFor(${s}) true`, () => {
        expect(namesGateOutcomeFor(wrap(9, outcomeCall(s)), gateSubject(s))).toBe(true);
      });
      test(`${s}: 8 nested \`${name}\` levels → names ${s}, not ${OTHER[s]}`, () => {
        const cmd = wrap(8, outcomeCall(s));
        expect({
          own: namesGateOutcomeFor(cmd, gateSubject(s)),
          other: namesGateOutcomeFor(cmd, gateSubject(OTHER[s])),
        }).toEqual({ own: true, other: false });
      });
    }
  }
});
