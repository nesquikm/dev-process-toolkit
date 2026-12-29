// STE-980: `tdd_documents.ts report` says which documents each fork did not open.
// Transcripts are invented, in the layout of fixtures/ste-812-fork-layout/.

import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  API, API_DOC, bash, blockIn, cleanup, docsCli, docsProject, MANIFEST_REL, NAMING, promptCall, put, readDoc, reportLines, session,
  STYLE, STYLE_DOC, tempDir, WEB, WEB_DOC, type Call, type Doc, type Fork,
} from "./_m_be0bd0_fixture.ts";

cleanup();

const writer = (calls: Call[] = [], over: Partial<Fork> = {}): Fork => ({ skill: "tdd-write-test", files: ["tests/a.test.ts"], calls, ...over });
const impl = (calls: Call[] = [], over: Partial<Fork> = {}): Fork => ({ skill: "tdd-implement", files: ["src/a.ts"], calls, ...over });
const refactor = (calls: Call[] = [], over: Partial<Fork> = {}): Fork => ({ skill: "tdd-refactor", files: ["src/a.ts"], calls, ...over });

const AC = "implementer AC-STE-1.1";
const tail = (n: number, of: number, unverified = 0) =>
  `forks with documents not opened: ${n} of ${of}${unverified > 0 ? `, not verified: ${unverified}` : ""}`;

/** One implementer that wrote src/a.ts, against `docs`; returns the printed lines. */
function one(make: (root: string) => Call[], docs: Doc[] = [API], over: Partial<Fork> = {}): string[] {
  const root = docsProject(docs);
  return reportLines(root, session(root, [impl(make(root), over)]));
}

const OPENED = [`${AC}: all documents that apply were opened`, tail(0, 1)];
const SHELL = [`${AC}: all documents that apply were opened; api-rules opened by shell, may be partial`, tail(0, 1)];
const NOT_OPENED = [`${AC}: not opened: api-rules`, tail(1, 1)];
const NOT_VERIFIED = [`${AC}: not verified: api-rules`, tail(0, 1, 1)];

describe("AC-STE-980.4 one line per fork", () => {
  test("a document scoped src/** counts for an implementer that wrote src/a.ts (AC-STE-980.4)", () => {
    expect(one(() => [])).toEqual(NOT_OPENED);
  });

  test("AC-STE-980.4 the same document does not apply to an implementer that wrote elsewhere", () => {
    expect(one(() => [], [API], { files: ["lib/b.ts"] })).toEqual([`${AC}: no scoped document applies`, tail(0, 1)]);
  });

  test("AC-STE-980.4 role and AC id per fork, in run order, with the unscoped count", () => {
    const root = docsProject([API, STYLE, WEB, NAMING]);
    const transcript = session(root, [
      writer([readDoc(root, API_DOC)], { args: "AC-STE-1.2: a. AC-STE-1.3: b.", files: ["tests/a.test.ts", "src/a.ts"] }),
      impl([readDoc(root, STYLE_DOC)], { args: "Do AC-STE-1.2: a, see AC-STE-1.9.", files: ["src/a.ts", "web/page.ts"] }),
      impl([readDoc(root, API_DOC), readDoc(root, STYLE_DOC)], { args: "AC-STE-1.3: b." }),
      refactor([], { files: ["lib/b.ts"] }),
    ]);
    expect(reportLines(root, transcript)).toEqual([
      "test-writer: not opened: style, web-rules, naming; unscoped opened: 0 of 2",
      "implementer AC-STE-1.2: not opened: api-rules, web-rules; unscoped opened: 1 of 2",
      "implementer AC-STE-1.3: all documents that apply were opened; unscoped opened: 1 of 2",
      "refactorer: no scoped document applies; unscoped opened: 0 of 2",
      tail(2, 4),
    ]);
  });

  describe("a fork is judged by what its block said", () => {
    const TESTS: Doc = { ...API, scope: ["tests/**"] };

    test("told to read it before it writes a test file, and it wrote none: the document does not apply", () => {
      const root = docsProject([TESTS]);
      const later = session(root, [impl(), refactor()], { files: [] });
      expect(reportLines(root, later)).toEqual([`${AC}: no scoped document applies`, "refactorer: no scoped document applies", tail(0, 2)]);
      // What the test-writer wrote is not what the other forks were told.
      expect(reportLines(root, session(root, [writer([readDoc(root, API_DOC)]), impl()], { files: [] }))).toEqual([
        "test-writer: all documents that apply were opened", `${AC}: no scoped document applies`, tail(0, 2),
      ]);
    });

    test("told so and it did write one: it applies", () => {
      const root = docsProject([TESTS]);
      expect(reportLines(root, session(root, [impl([], { files: ["tests/b.test.ts"] })], { files: [] }))).toEqual(NOT_OPENED);
    });

    test("told plainly to read it: it applies, whatever the fork wrote", () => {
      const root = docsProject([TESTS]);
      expect(reportLines(root, session(root, [impl(), refactor([readDoc(root, API_DOC)])]))).toEqual([
        NOT_OPENED[0]!, "refactorer: all documents that apply were opened", tail(1, 2),
      ]);
    });

    test("its own prompt does not hold its block: said and counted apart, never as not opened", () => {
      const root = docsProject([API]);
      const unnamed = "its prompt did not name the documents";
      const other = "AC-STE-1.2: x.\n== prompt block for tdd-refactor ==";
      expect(reportLines(root, session(root, [impl([], { bare: true }), impl([], { bare: true, args: other }), impl(), refactor([], { child: "missing" })]))).toEqual([
        `${AC}: ${unnamed}`, `implementer AC-STE-1.2: ${unnamed}`, NOT_OPENED[0]!,
        "refactorer: not verified (its transcript is missing, unreadable or of an unknown layout)",
        "forks with documents not opened: 1 of 4, not named in the prompt: 2, not verified: 1",
      ]);
    });

    test("the title line may be left out or kept, and the lines may be indented (AC-STE-980.9, seen live)", () => {
      const root = docsProject([API]);
      const own = blockIn(docsCli(root, ["prompt", "--root", root, "--file", "tests/a.test.ts"]).out, "tdd-implement");
      expect(own).not.toContain("==");
      for (const text of [own, `== prompt block for tdd-implement ==\n${own}`, own.replace(/^/gm, "  "), own.replaceAll("\n", "\r\n\r\n")]) {
        expect([text, reportLines(root, session(root, [impl([], { bare: true, args: `AC-STE-1.1: x.\n\n${text}\n\nMore.` })]))]).toEqual([text, NOT_OPENED]);
      }
    });

    describe("its block was changed: not verified, never not named and never opened", () => {
      const cases: Record<string, (own: string[], printed: string) => string> = {
        "one line missing": (own) => own.filter((line) => !line.includes(WEB_DOC)).join("\n"),
        "the lines in another order": ([intro, first, second, ...rest]) => [intro, second, first, ...rest].join("\n"),
        "a document named only in running text": () => `Please look at ${API_DOC} first.`,
        "only the block of another fork": (_, printed) => blockIn(printed, "tdd-write-test"),
      };
      for (const [name, change] of Object.entries(cases)) {
        test(name, () => {
          const root = docsProject([API, WEB]);
          const printed = docsCli(root, ["prompt", "--root", root, "--file", "tests/a.test.ts"]).out;
          const own = blockIn(printed, "tdd-implement");
          const text = change(own.split("\n"), printed);
          expect(text).not.toBe(own);
          for (const calls of [[], [readDoc(root, API_DOC)]]) {
            expect(reportLines(root, session(root, [impl(calls, { bare: true, args: `AC-STE-1.1: x.\n\n${text}` })]))).toEqual([
              `${AC}: not verified (its prompt does not hold its block as printed)`, tail(0, 1, 1),
            ]);
          }
        });
      }
    });

    describe("a document named in another way: not verified, never \"did not name\"", () => {
      const rules = (name: string, text: string | null = "# Rules\n"): Doc => ({ ...API, name, path: `guide/rules/${name}.md`, text });
      const usable = [rules("api-rules"), rules("web-rules")];
      const cases: Record<string, [Doc[], string]> = {
        "the file name alone": [usable, "Read api-rules.md first."],
        "the manifest name alone": [[{ ...API, name: "house-style" }], "Follow house-style here."],
        "a brace pattern with its folder": [usable, "Read guide/rules/{api,web}-rules.md first."],
        "a brace pattern without a folder": [usable, "Read {api,web}-rules.md first."],
        "the folder": [usable, "Read what is in guide/rules/ first."],
        "a reworded blocker, the only document": [[rules("api-rules", null)], "The document api-rules is blocked."],
      };
      for (const [name, [docs, text]] of Object.entries(cases)) {
        test(name, () => {
          const root = docsProject(docs);
          expect(reportLines(root, session(root, [impl([], { bare: true, args: `AC-STE-1.1: x.\n\n${text}` })]))).toEqual([
            `${AC}: not verified (its prompt does not hold its block as printed)`, tail(0, 1, 1),
          ]);
        });
      }

      test("a longer word that only contains the name is no name", () => {
        const root = docsProject([{ ...API, name: "api", path: "guide/a.md" }]);
        expect(reportLines(root, session(root, [impl([], { bare: true, args: "AC-STE-1.1: the apiary, misguided." })]))[0]).toBe(`${AC}: its prompt did not name the documents`);
      });
    });

    test("two blocks in one prompt: its own one counts, and only a successful read is opened", () => {
      const root = docsProject([API, WEB]);
      const printed = docsCli(root, ["prompt", "--root", root, "--file", "tests/a.test.ts"]).out;
      for (const order of [["tdd-write-test", "tdd-implement"], ["tdd-implement", "tdd-write-test"]]) {
        const args = `AC-STE-1.1: x.\n\n${order.map((skill) => blockIn(printed, skill)).join("\n\n")}`;
        const lines = (calls: Call[]) => reportLines(root, session(root, [impl(calls, { bare: true, args })]));
        expect(lines([])).toEqual(NOT_OPENED);
        expect(lines([readDoc(root, API_DOC, { error: true })])).toEqual(NOT_OPENED);
        expect(lines([readDoc(root, API_DOC)])).toEqual(OPENED);
      }
    });

    test("its Skill call is not in the transcript: not verified, never not opened", () => {
      const root = docsProject([API]);
      const transcript = session(root, [impl()]);
      const kept = readFileSync(transcript, "utf8").split("\n").filter((l) => !l.includes('"name":"Skill"'));
      writeFileSync(transcript, kept.join("\n"));
      expect(reportLines(root, transcript)).toEqual(["implementer: not verified (its prompt is not in the transcript)", tail(0, 1, 1)]);
    });

    test("a pure format retry is left out; one that asks for more is not", () => {
      const MORE = [", then finish the code", ", but first implement the missing branch and write the code", " after you fix the failing test!", "; also rename the helper"];
      const root = docsProject([API]);
      const ask = "re-emit your last message with a valid `tdd-result` fenced block at the end of your turn.";
      for (const args of [ask, `"${ask}"`, `AC-STE-1.1: ${ask}`, "Re-emit your last message with a valid `tdd-result` block", "re-emit your last message with a valid tdd-result block."]) {
        expect([args, reportLines(root, session(root, [impl(), impl([], { bare: true, args })]))]).toEqual([args, NOT_OPENED]);
      }
      for (const args of [`${ask} Then finish the code.`, `${ask}\nAC-STE-1.1: the thing.`, "Re-emit your work as a single `tdd-result` fenced block at the end of your turn.", ...["", " with a valid `tdd-result` block", " with a valid `tdd-result` fenced block at the end of your turn"].flatMap((rest) => MORE.map((more) => `re-emit your last message${rest}${more}`))]) {
        expect([args, reportLines(root, session(root, [impl(), impl([], { bare: true, args })])).at(-1)]).toEqual([args, "forks with documents not opened: 1 of 2, not named in the prompt: 1"]);
      }
    });

    test("told that it is a blocker: it does not apply, also when it can be used now", () => {
      const root = docsProject([{ ...API, text: null }]);
      const transcript = session(root, [writer(), impl()]);
      put(root, API_DOC, "# Rules\n");
      expect(reportLines(root, transcript)).toEqual(["test-writer: no scoped document applies", `${AC}: no scoped document applies`, tail(0, 2)]);
    });

    test("the block is not in the transcript, or cut off: not verified, never not opened", () => {
      const root = docsProject([API, STYLE]);
      const printed = docsCli(root, ["prompt", "--root", root, "--file", "src/a.ts"]).out;
      const unknown = "not verified (the block that names its documents is not in the transcript)";
      const starts = printed.indexOf("== prompt block for tdd-implement ==");
      const next = printed.indexOf("== prompt block for tdd-refactor ==");
      for (const output of [printed.slice(0, starts), printed.slice(0, starts + 60), printed.slice(0, starts + 60) + printed.slice(next)]) {
        const lines = reportLines(root, session(root, [promptCall(root, { output }), writer(), impl()], { start: false }));
        expect(lines).toEqual(["test-writer: not opened: api-rules, style; unscoped opened: 0 of 1", `${AC}: ${unknown}`, tail(1, 2, 1)]);
      }
      expect(reportLines(root, session(root, [promptCall(root, { output: printed }), impl()], { start: false }))[0]).toStartWith(`${AC}: not opened: api-rules`);
    });
  });

  test("AC-STE-980.4 the fork's own files come from its last tdd-result block", () => {
    expect(one(() => [], [API], { earlierFiles: ["lib/b.ts"], files: ["src/a.ts"] })).toEqual(NOT_OPENED);
  });

  test("AC-STE-980.4 a files: path may be absolute", () => {
    const root = docsProject([API]);
    const transcript = session(root, [impl([], { files: [join(root, "src/a.ts")] })]);
    expect(reportLines(root, transcript)).toEqual(NOT_OPENED);
  });

  test("AC-STE-980.4 a files: path may be relative to the folder the fork worked in", () => {
    const root = docsProject([{ ...API, scope: ["pkg/src/**"] }]);
    put(root, "pkg/src/c.ts", "export const c = 1;\n");
    const transcript = session(root, [impl([], { files: ["src/c.ts"], cwd: join(root, "pkg") })]);
    expect(reportLines(root, transcript)).toEqual(NOT_OPENED);
  });

  test("AC-STE-980.4 a files: path through a symlinked project folder is the same file", () => {
    const root = docsProject([API]);
    const link = join(tempDir(), "link");
    symlinkSync(root, link);
    expect(reportLines(root, session(root, [impl([], { files: [join(link, "src/a.ts")] })]))).toEqual(NOT_OPENED);
    expect(reportLines(link, session(root, [impl([], { files: [join(root, "src/a.ts")] })]))).toEqual(NOT_OPENED);
  });

  test("AC-STE-980.4 the audit fork and other forks are left out", () => {
    const root = docsProject([API]);
    const transcript = session(root, [{ skill: "tdd-spec-review" }, impl(), { skill: "spec-research" }]);
    expect(reportLines(root, transcript)).toEqual(NOT_OPENED);
  });

  test("AC-STE-980.4 the skill is taken from the Skill call when the result names none", () => {
    expect(one(() => [], [API], { noCommandName: true })).toEqual(NOT_OPENED);
  });

  test("AC-STE-980.4 one agent id is one fork, even when recorded twice", () => {
    const root = docsProject([API]);
    const fork = impl([], { id: "a0000000000000980" });
    expect(reportLines(root, session(root, [fork, fork]))).toEqual(NOT_OPENED);
  });

  test("AC-STE-980.4 only the forks after the last successful prompt call are this run's", () => {
    const root = docsProject([API]);
    const transcript = session(root, [
      { raw: [{ type: "user", message: { role: "user", content: "Invented talk." } }] },
      impl([readDoc(root, API_DOC)]),
      promptCall(root, { command: "grep -n 'tdd_documents.ts prompt' notes.md", output: "3: tdd_documents.ts prompt" }),
      promptCall(root, { command: "grep -A 3 'bun run tdd_documents.ts prompt' notes.md", output: "x\n== prompt block for tdd-write-test ==\n" }),
      promptCall(root, { error: true }),
    ]);
    expect(reportLines(root, transcript)).toEqual(OPENED);
  });

  test("AC-STE-980.4 forks between two prompt calls are counted in a note, not judged", () => {
    const root = docsProject([API]);
    const transcript = session(root, [impl(), refactor(), { skill: "tdd-spec-review" }, promptCall(root), impl([readDoc(root, API_DOC)])]);
    expect(reportLines(root, transcript)).toEqual([OPENED[0]!, "2 earlier fork(s), before the last prompt call, not included", OPENED[1]!]);
  });

  test("AC-STE-980.4 the test-writer is judged against every document, the others by scope", () => {
    const root = docsProject([API, STYLE, WEB]);
    const all = [API_DOC, STYLE_DOC, WEB_DOC].map((rel) => readDoc(root, rel));
    expect(reportLines(root, session(root, [writer(all), writer(all.slice(1)), impl([all[0]!])]))).toEqual([
      "test-writer: all documents that apply were opened; unscoped opened: 1 of 1",
      "test-writer: not opened: api-rules; unscoped opened: 1 of 1",
      `${AC}: all documents that apply were opened; unscoped opened: 0 of 1`,
      tail(1, 3),
    ]);
  });

  test("AC-STE-980.4 files the fork wrote count beside its files: list; a failed write does not", () => {
    const write = (name: "Write" | "Edit", over: Partial<Call> = {}) => (root: string): Call[] => [
      { name, input: { file_path: join(root, "src/new.ts") }, ...over },
    ];
    for (const name of ["Write", "Edit"] as const) expect(one(write(name), [API], { files: ["lib/b.ts"] })).toEqual(NOT_OPENED);
    expect(one(write("Write", { error: true }), [API], { files: ["lib/b.ts"] })).toEqual([`${AC}: no scoped document applies`, tail(0, 1)]);
  });

  test("AC-STE-980.4 a folder in files: covers the files below it", () => {
    for (const folder of ["src", "src/", "./src"]) expect([folder, one(() => [], [API], { files: [folder] })]).toEqual([folder, NOT_OPENED]);
    expect(one(() => [], [API], { files: ["lib"] })).toEqual([`${AC}: no scoped document applies`, tail(0, 1)]);
  });

  test("AC-STE-980.4 without a prompt call the run is not verified", () => {
    const root = docsProject([API]);
    const lines = reportLines(root, session(root, [impl()], { start: false }));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^best-practices documents: not verified \(.+\)$/);
  });

  test("AC-STE-980.4 a run without a writing fork says so", () => {
    const root = docsProject([API]);
    expect(reportLines(root, session(root, [{ skill: "tdd-spec-review" }]))).toEqual([
      "best-practices documents: not verified (no writing fork found in this run)",
    ]);
  });

  test("AC-STE-980.4 without --transcript the session's own transcript is read", () => {
    const root = docsProject([API]);
    const config = tempDir();
    const folder = join(config, "projects", "invented-project");
    mkdirSync(folder, { recursive: true });
    session(root, [impl()], { dir: folder, id: "session-cli" });
    const before = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = config;
    let r: ReturnType<typeof docsCli>;
    try {
      r = docsCli(root, ["report", "--root", root]);
    } finally {
      if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = before;
    }
    expect(r.out.trimEnd().split("\n")).toEqual(NOT_OPENED);
    expect(r.code).toBe(0);
  });

  test("AC-STE-980.4 a document that select refuses now is left out of every count", () => {
    expect(one(() => [], [API, { ...WEB, scope: ["src/**"], text: null }, { ...STYLE, text: null }])).toEqual(NOT_OPENED);
  });

  test("AC-STE-980.4 the command writes no file", () => {
    const root = docsProject([API]);
    const transcript = session(root, [impl()]);
    const list = () => (readdirSync(root, { recursive: true }) as string[]).sort();
    const before = list();
    expect(reportLines(root, transcript)).toEqual(NOT_OPENED);
    expect(list()).toEqual(before);
  });
});

describe("AC-STE-980.5 what counts as opened", () => {
  test("AC-STE-980.5 a successful Read opens the document", () => {
    expect(one((root) => [readDoc(root, API_DOC)])).toEqual(OPENED);
  });

  test("AC-STE-980.5 a failed Read does not", () => {
    expect(one((root) => [readDoc(root, API_DOC, { error: true })])).toEqual(NOT_OPENED);
  });

  test("AC-STE-980.5 a Read without a result is not verified", () => {
    expect(one((root) => [readDoc(root, API_DOC, { noResult: true })])).toEqual(NOT_VERIFIED);
  });

  test("AC-STE-980.5 a Read of a relative path counts from the record's folder", () => {
    expect(one(() => [{ name: "Read", input: { file_path: API_DOC } }])).toEqual(OPENED);
  });

  test("AC-STE-980.5 a Read through a symlinked folder is the same document", () => {
    const root = docsProject([API]);
    symlinkSync(join(root, "docs"), join(root, "linked"));
    const transcript = session(root, [impl([readDoc(root, "linked/rules/api-rules.md")])]);
    expect(reportLines(root, transcript)).toEqual(OPENED);
  });

  for (const command of [`cat ${API_DOC}`, `cat ./${API_DOC}`, `head -n 5 "${API_DOC}"`, `cat<${API_DOC}`]) {
    test(`AC-STE-980.5 opened by shell only: ${command}`, () => {
      expect(one(() => [bash(command)])).toEqual(SHELL);
    });
  }

  test("AC-STE-980.5 an absolute path in a shell command counts", () => {
    expect(one((root) => [bash(`cat ${join(root, API_DOC)}`)])).toEqual(SHELL);
  });

  test("AC-STE-980.5 a record without a folder uses the last one seen before it", () => {
    const root = docsProject([API]);
    mkdirSync(join(root, "pkg"));
    const transcript = session(root, [impl([bash(`cat ../${API_DOC}`, { cwd: null })], { cwd: join(root, "pkg") })]);
    expect(reportLines(root, transcript)).toEqual(SHELL);
  });

  test("AC-STE-980.5 a Read beside a shell read takes the shell note away", () => {
    expect(one((root) => [bash(`cat ${API_DOC}`), readDoc(root, API_DOC)])).toEqual(OPENED);
  });

  test("AC-STE-980.5 an unscoped document opened by shell is counted and noted", () => {
    expect(one(() => [bash(`cat ${STYLE_DOC}`)], [API, STYLE])).toEqual([
      `${AC}: not opened: api-rules; style opened by shell, may be partial; unscoped opened: 1 of 1`,
      tail(1, 1),
    ]);
  });

  for (const command of ["cat docs/rules/*.md", "cd docs/rules && cat api-rules.md", "ls docs/rules", "cat docs/*/api-rules.md"]) {
    test(`AC-STE-980.5 not verified, not "not opened": ${command}`, () => {
      expect(one(() => [bash(command)])).toEqual(NOT_VERIFIED);
    });
  }

  for (const command of [`cd .. && cat ${API_DOC}`, `cat "$ROOT/${API_DOC}"`]) {
    test(`AC-STE-980.5 the manifest's own path from another or an unknown folder is not verified: ${command}`, () => {
      const root = docsProject([API]);
      mkdirSync(join(root, "pkg"));
      expect(reportLines(root, session(root, [impl([bash(command)], { cwd: join(root, "pkg") })]))).toEqual(NOT_VERIFIED);
    });
  }

  for (const command of ["cat docs/rules/{api,web}-rules.md", "cat docs/rules/[a-z]*.md", "cat docs/$KIND/api-rules.md"]) {
    test(`AC-STE-980.5 a pattern this command cannot expand is not verified: ${command}`, () => {
      expect(one(() => [bash(command)])).toEqual(NOT_VERIFIED);
    });
  }

  for (const command of ['cat "docs/My rules (v2).md"', "cat docs/My\\ rules\\ \\(v2\\).md"]) {
    test(`AC-STE-980.5 a path with spaces and brackets counts: ${command}`, () => {
      expect(one(() => [bash(command)], [{ ...API, path: "docs/My rules (v2).md" }])).toEqual(SHELL);
    });
  }

  for (const command of ["cd docs && cat rules/api-rules.md", "grep -r typed docs/"]) {
    test(`AC-STE-980.5 a folder above the document's own is a doubt too: ${command}`, () => {
      expect(one(() => [bash(command)])).toEqual(NOT_VERIFIED);
    });
  }

  test("AC-STE-980.5 the project folder itself is no doubt, also for a document in it", () => {
    const docs = [{ ...API, path: "RULES.md" }];
    expect(one((root) => [bash(`cd ${root} && ls . && git -C ${root} status`)], docs)).toEqual(NOT_OPENED);
    expect(one((root) => [bash(`cd ${root} && cat *.md`)], docs)).toEqual(NOT_VERIFIED);
  });

  test("AC-STE-980.5 a pattern over another folder says nothing about the document", () => {
    expect(one(() => [bash("cat src/{a,b}.ts lib/*.ts *.ts {x,y}.md $FILE")])).toEqual(NOT_OPENED);
  });

  const DOUBT = [
    `ls -l ${API_DOC}`, `echo ${API_DOC}`, `test -f ${API_DOC} && echo there`, `git add ${API_DOC}`, `git log -- ${API_DOC}`,
    `git commit -m "docs: cat ${API_DOC}"`, `git commit -m "one; cat ${API_DOC}"`, `DOC=${API_DOC}`, `printf x > ${API_DOC}`, `cat notes.md > ${API_DOC}`,
    `sed -i '' s/a/b/ ${API_DOC}`, `grep ${API_DOC} src/a.ts`, `grep "see ${API_DOC}" src/a.ts`, `grep -q typed ${API_DOC}`, `rg --files ${API_DOC}`,
    `cat ${API_DOC} || true`, `cat ${API_DOC}; echo done`, `cat ${API_DOC}\necho done`, `cat ${API_DOC} && cat x.md || true`, `cat ${API_DOC} &`,
    `cat ${API_DOC} > copy.md`, `cat ${API_DOC} >> all.md`, `cat ${API_DOC} > /dev/null`, `cat ${API_DOC} | wc -l`, `cat ${API_DOC} | grep -q typed`,
    `cat ${API_DOC} | head -5 > copy.md`, `wc -l < ${API_DOC}`, `wc -l ${API_DOC}`,
    `cat <<'EOF'\ncat ${API_DOC}\nEOF`, `echo "$(cat ${API_DOC})"`, `cd . && cat ${API_DOC}`, `pushd x; cat ${API_DOC}`,
    `git show HEAD:${API_DOC}`, "cat api-rules.md", "find . -name 'api-*.md'", "find . -name '*.{md,txt}'", `cat "${API_DOC}`,
  ];
  for (const command of DOUBT) {
    test(`AC-STE-980.5 named, but not clearly read: ${JSON.stringify(command)}`, () => {
      const lines = one(() => [bash(command)]);
      expect(lines).toEqual(NOT_VERIFIED);
      expect(lines[0]).not.toContain("opened");
    });
  }

  for (const command of [
    `sed -n 1,20p ${API_DOC}`, `awk '{ print }' ${API_DOC}`, `/bin/cat ${API_DOC}`, `cat ${API_DOC} | head -5`, `cat ${API_DOC} 2>&1`, `cat ${API_DOC} 2>/dev/null`, `cat ${API_DOC} | grep typed | head -3`,
    `ls; cat ${API_DOC}`, `cat ${API_DOC};`, `grep -n "typed result" ${API_DOC}`, `rg typed src/a.ts '${API_DOC}'`, `cat ${API_DOC} && ls # done; ok`,
  ]) {
    test(`AC-STE-980.5 clearly read by shell: ${command}`, () => {
      expect(one(() => [bash(command)])).toEqual(SHELL);
    });
  }

  test("AC-STE-980.5 a comment names nothing", () => {
    expect(one(() => [bash(`ls src # then cat ${API_DOC}\n# ${API_DOC}\nls lib`)])).toEqual(NOT_OPENED);
  });

  test("AC-STE-980.5 a command that begins with cd to the project root and && counts from the root", () => {
    const root = docsProject([API]);
    mkdirSync(join(root, "pkg"));
    const line = (command: string) => reportLines(root, session(root, [impl([bash(command)], { cwd: join(root, "pkg") })]));
    for (const command of [`cd ${root} && cat ${API_DOC}`, `cd "${root}" && cat ${API_DOC} | head -5`]) {
      expect([command, line(command)]).toEqual([command, SHELL]);
    }
    for (const command of [
      `cd ${join(root, "pkg")} && cat ${API_DOC}`, `cd ${root}; cat ${API_DOC}`, `cd ${root} || cat ${API_DOC}`, `ls && cd ${root} && cat ${API_DOC}`,
      `cd ${root} && cd pkg && cat ${API_DOC}`, `cd ${root} && pushd pkg && cat ${API_DOC}`, `cd "$ROOT" && cat ${API_DOC}`, `cd .. && cat ${API_DOC}`,
    ]) {
      expect([command, line(command)]).toEqual([command, NOT_VERIFIED]);
    }
  });

  test("AC-STE-980.5 with cd an absolute path still counts", () => {
    expect(one((root) => [bash(`cd src && cat ${join(root, API_DOC)}`)])).toEqual(SHELL);
  });

  test("AC-STE-980.5 a Read of some lines is noted, however many there are; a whole Read takes the note away", () => {
    const part = (root: string, offset: number): Call => ({ name: "Read", input: { file_path: join(root, API_DOC), offset, limit: 10 } });
    const PART = [`${AC}: all documents that apply were opened; api-rules read in part`, tail(0, 1)];
    expect(one((root) => [part(root, 1)])).toEqual(PART);
    expect(one((root) => [part(root, 1), part(root, 11), bash(`cat ${API_DOC}`)])).toEqual(PART);
    expect(one((root) => [part(root, 1), readDoc(root, API_DOC)])).toEqual(OPENED);
  });

  test("AC-STE-980.5 the Grep tool on the document, a folder that holds it or a pattern for it is not verified", () => {
    const grep = (input: Record<string, unknown>): Call => ({ name: "Grep", input: { pattern: "typed", ...input } });
    for (const input of [{ path: API_DOC }, { path: "docs" }, { path: "docs/rules" }, { glob: "*.md" }, { glob: "docs/**" }]) {
      expect([input, one(() => [grep(input)])]).toEqual([input, NOT_VERIFIED]);
    }
    expect(one((root) => [grep({}), grep({ path: root }), grep({ path: "src" }), grep({ glob: "*.ts" })])).toEqual(NOT_OPENED);
  });

  test("AC-STE-980.5 a failed shell call that names the document is not verified", () => {
    expect(one(() => [bash(`cat ${API_DOC}`, { error: true })])).toEqual(NOT_VERIFIED);
  });

  test("AC-STE-980.5 a successful Read outweighs a folder command", () => {
    expect(one((root) => [bash("ls docs/rules"), readDoc(root, API_DOC)])).toEqual(OPENED);
  });

  test("AC-STE-980.5 an unscoped document named only by a glob is counted as not verified", () => {
    expect(one(() => [bash("cat docs/guides/*.md")], [STYLE, NAMING])).toEqual([
      `${AC}: no scoped document applies; unscoped opened: 0 of 2 (2 not verified)`,
      tail(0, 1),
    ]);
  });

  test("AC-STE-980.5 a select call does not count", () => {
    const select = `bun run /invented/best_practices_manifest.ts select --specs specs --files "${API_DOC}"`;
    expect(one(() => [bash(select)])).toEqual(NOT_OPENED);
  });

  test("AC-STE-980.5 a call of this module does not count", () => {
    expect(one(() => [bash(`bun run /invented/tdd_documents.ts prompt --file ${API_DOC}`)])).toEqual(NOT_OPENED);
  });

  test("AC-STE-980.5 only the part that runs select is dropped from a command", () => {
    const command = `bun run /invented/best_practices_manifest.ts select --specs specs --files x; cat ${API_DOC}`;
    expect(one(() => [bash(command)])).toEqual(SHELL);
  });
});

describe("AC-STE-980.6 what cannot be checked is not verified", () => {
  const broken: [string, Partial<Fork>][] = [
    ["a missing transcript", { child: "missing" }],
    ["an unreadable transcript", { child: "directory" }],
    ["an unknown layout", { child: "unknown-layout" }],
    ["no tdd-result block", { files: null }],
  ];

  for (const [name, over] of broken) {
    test(`AC-STE-980.6 ${name} is not verified for that fork only`, () => {
      const root = docsProject([API]);
      const transcript = session(root, [impl([], { ...over, args: "AC-STE-1.4: x." }), impl([readDoc(root, API_DOC)])]);
      const lines = reportLines(root, transcript);
      expect(lines).toHaveLength(3);
      expect(lines[0]).toMatch(/^implementer AC-STE-1\.4: not verified \([^/\n]+\)$/);
      expect(lines.slice(1)).toEqual([`${AC}: all documents that apply were opened`, tail(0, 2, 1)]);
    });
  }

  test("AC-STE-980.6 a fork that ended with an error is not verified", () => {
    const root = docsProject([API]);
    const failed = {
      raw: [
        { type: "assistant", cwd: root, message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_invented_failed", name: "Skill", input: { skill: "dev-process-toolkit:tdd-implement", args: `AC-STE-1.7: x.\n${blockIn(docsCli(root, ["prompt", "--root", root, "--file", "tests/a.test.ts"]).out, "tdd-implement")}` } }] } },
        { type: "user", cwd: root, toolUseResult: "Error: invented", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_invented_failed", is_error: true, content: "Invented failure." }] } },
      ],
    };
    expect(reportLines(root, session(root, [impl([readDoc(root, API_DOC)]), failed, refactor()]))).toEqual([
      OPENED[0]!,
      "implementer AC-STE-1.7: not verified (it returned an error)",
      "refactorer: not opened: api-rules",
      tail(1, 3, 1),
    ]);
  });

  test("AC-STE-980.6 one fork's odd files: list leaves the other lines alone", () => {
    const root = docsProject([API]);
    const locked = join(root, "src/locked");
    mkdirSync(locked);
    chmodSync(locked, 0o000);
    try {
      for (const files of [["../.."], ["/"], [join(root, "..")], ["src/locked"], ["src/a.ts/below"], ["src/\0.ts"]]) {
        const transcript = session(root, [impl([], { files, args: "AC-STE-1.8: x." }), impl([readDoc(root, API_DOC)])]);
        const lines = reportLines(root, transcript);
        expect([files, lines.length, lines[1]]).toEqual([files, 3, OPENED[0]!]);
        expect(lines[0]).toStartWith("implementer AC-STE-1.8: ");
      }
      expect(one(() => [], [API], { files: ["../.."] })).toEqual([`${AC}: no scoped document applies`, tail(0, 1)]);
    } finally {
      chmodSync(locked, 0o700);
    }
  });

  const whole = (args: (root: string) => string[], setup: (root: string) => void = () => {}) => {
    const root = docsProject([API]);
    setup(root);
    const r = docsCli(root, args(root));
    expect(r.out.trimEnd()).toMatch(/^best-practices documents: not verified \([^\n]+\)$/);
    expect(r.out).not.toContain(root);
    expect(r.code).toBe(0);
  };

  test("AC-STE-980.6 a missing parent transcript exits 0 and names no path", () => {
    whole((root) => ["report", "--root", root, "--transcript", join(root, "absent.jsonl")]);
  });

  test("AC-STE-980.6 no transcript for the session exits 0", () => {
    whole((root) => ["report", "--root", root]);
  });

  test("AC-STE-980.6 a usage error exits 0", () => {
    whole((root) => ["report", "--bogus", "--root", root]);
  });

  test("AC-STE-980.6 a broken manifest exits 0", () => {
    whole(
      (root) => ["report", "--root", root, "--transcript", session(root, [impl()])],
      (root) => put(root, MANIFEST_REL, "best_practices:\n  - name: api-rules\n    colour: blue\n"),
    );
  });

  for (const [name, docs] of [["an absent manifest", null], ["an empty list", []]] as const) {
    test(`AC-STE-980.6 ${name} prints the no-manifest line and exits 0`, () => {
      const root = docsProject(docs === null ? null : [...docs]);
      const r = docsCli(root, ["report", "--root", root, "--transcript", session(root, [impl()])]);
      expect(r.out.trimEnd()).toBe("no-manifest: specs/best-practices.yaml has no entries");
      expect(r.code).toBe(0);
    });
  }
});
