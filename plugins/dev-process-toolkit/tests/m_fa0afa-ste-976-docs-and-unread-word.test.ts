// STE-976 AC-STE-976.4 — a folder that may not be reached and a git command
// that can't be read can meet in one command: one refusal, with both reasons
// and no form to copy. And the manual's table of such folders, graded by
// running every row, as the table of recognised shapes above it is.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { resolveCommitTarget } from "../adapters/_shared/src/commit_target_repo";
import { unreachedRefusal } from "../adapters/_shared/src/unreached_folder";

const DOC = readFileSync(join(import.meta.dir, "..", "docs", "hooks-reference.md"), "utf-8");
const ROOTS = (d: string): string | null => (/^\/s\/[ab](?:\/|$)/.test(d) ? d.slice(0, 4) : null);

const read = (command: string) => {
  const saved = { HOME: process.env.HOME, CDPATH: process.env.CDPATH };
  process.env.HOME = "/s";
  delete process.env.CDPATH;
  try {
    return resolveCommitTarget(command, "/s/a", ROOTS, () => null);
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
};
const texts = (command: string): string => {
  const { unreached } = read(command);
  if (unreached === undefined) throw new Error(`not refused: ${command}`);
  const { what, remedy } = unreachedRefusal(unreached);
  return `${what}\n${remedy}`;
};

describe("AC-STE-976.4 — an untrusted folder and an unread git command in one command", () => {
  test("one refusal names the folder's reason and the word, and shows no form", () => {
    for (const word of ["$sub", '"$@"', "${sub}"]) {
      const said = texts(`make && cd /s/b; git ${word} -m x`);
      expect(said).toContain("may not be reached");
      expect(said).toContain(`\`${word.replaceAll('"', "")}\` stands where a git command should be`);
      expect(said).toMatch(/with the folder and the git command written out/);
      expect(said).not.toContain("plain form");
    }
  });

  test("the word is named for the commit that is refused, whatever stands beside it", () => {
    expect(texts("git commit -m a; make && cd /s/b; git $sub -m x")).toContain("`$sub` stands where");
    expect(texts("make && cd /s/b; git commit -m x; cd /s/a; git $sub")).not.toContain("stands where");
  });

  test("a folder below home beside a mention of HOME names the word too", () => {
    const said = texts('cd ~/b && git $sub -m "read HOME first"');
    expect(said).toContain("mentions `HOME`");
    expect(said).toContain("`$sub` stands where a git command should be");
  });

  test("the advice followed is read, and a readable command keeps its form", () => {
    expect(read("cd /s/b && git commit -m x")).toMatchObject({ repoRoot: "/s/b", unreadWord: null });
    expect(texts("make && cd /s/b; git commit -m x")).toContain("plain form: `cd /s/b && git commit -m x`");
  });
});

describe("the manual's table of folders a command may not reach", () => {
  const start = DOC.search(/^### Folders a command may not reach$/m);
  const section = start < 0 ? "" : DOC.slice(start).split(/\n(?:#{1,3} |---\n)/)[0]!;
  const rows = section
    .split("\n")
    .filter((l) => l.startsWith("| ") && !l.startsWith("| Shape"))
    .map((l) => l.replaceAll("\\|", "\0").split("|").slice(1, -1).map((c) => c.trim().replaceAll("\0", "|")));

  test("every row reads as it says", () => {
    expect(rows.length).toBeGreaterThanOrEqual(14);
    const wrong: string[] = [];
    for (const [, example, verdict] of rows) {
      const t = read(example!.replace(/^`|`$/g, ""));
      const named = /targets `(\/s\/[a-z]+)`/.exec(verdict!)?.[1];
      const ok = verdict!.startsWith("refused")
        ? t.unreached !== undefined
        : verdict!.startsWith("recognised")
          ? t.unreached === undefined && named !== undefined && t.repoRoot === named
          : verdict!.startsWith("unplaced") && t.unreached === undefined && t.repoRoot === null;
      if (!ok) wrong.push(`${example} → ${verdict} (repoRoot=${t.repoRoot}, unreached=${t.unreached?.part})`);
    }
    expect(wrong).toEqual([]);
  });

  test("each of the three hooks' sections points to it", () => {
    for (const hook of ["pre-commit-gate-check", "pre-pr-spec-review", "pre-commit-tdd-orchestrator"]) {
      const at = DOC.indexOf(`\n### ${hook}\n`);
      expect(DOC.slice(at, DOC.indexOf("\n### ", at + 5))).toContain("#folders-a-command-may-not-reach");
    }
  });
});
