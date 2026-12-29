// AC-STE-979.9 — the departures file is a spec path, and only that one exact path.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { FILE_REL, SRC, cleanup, frFile, git, put, repo } from "./_m_be0bd0_fixture";
import { GATE, TDD, hook, transcript } from "./_m_be0bd0_hook_fixture";

cleanup();
const NEIGHBOURS = ["specs/best-practices-departure.yaml", "specs/best-practices-departures.yml", "specs/best-practices-departures.yaml.ts", "specs/best-practices.yaml", "web/specs/best-practices-departures.yaml", "specs/frs/best-practices-departures.yaml"];

test("isSpecPath takes the one path and none of its neighbours", async () => {
  const { isSpecPath } = await import(join(SRC, "archive_only_change.ts"));
  expect([FILE_REL, ...NEIGHBOURS].filter(isSpecPath)).toEqual([FILE_REL]);
});

describe("a spec commit without any evidence", () => {
  for (const name of [GATE, TDD]) {
    test(`${name}: passes with the departures file, is refused with a neighbouring one`, () => {
      const code = (rel: string) => {
        const root = repo({ files: { "CLAUDE.md": "# Invented\n\n## Task Tracking\n\nmode: none\n", "package.json": "{}\n" } });
        put(root, "specs/frs/ABC-12.md", `${frFile("ABC-12")}\nMore.\n`);
        put(root, rel, "departures: []\n");
        git(root, "add", "-A");
        return hook(name, root, "git commit -m x", transcript()).code;
      };
      // The /tdd hook asks only for code and tests, so its neighbour is a code file.
      const neighbour = name === TDD ? "specs/best-practices-departures.yaml.ts" : "specs/best-practices-departure.yaml";
      expect([code(FILE_REL), code(neighbour)]).toEqual([0, 2]);
    }, 60_000);
  }
});
