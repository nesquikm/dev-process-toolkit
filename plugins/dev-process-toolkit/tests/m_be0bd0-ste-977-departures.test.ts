// STE-977: departure rows, reader, quote rule, which rows count, `list`.

import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  BASE_FILES, DOCUMENT, DOC_REL, FILE_REL, MANIFEST_REL, OTHER_QUOTE, QUOTE, SRC,
  assign, cleanup, commit, git, listThroughCopy, loadBase, loadDeparture, put, repo, row, run, tempDir, withSession, yamlOf,
} from "./_m_be0bd0_fixture";

cleanup();

const CLI = join(SRC, "best_practices_departure.ts");

function branch(root: string): string {
  git(root, "checkout", "-q", "-b", "feature");
  return root;
}
async function list(root: string) {
  return (await loadDeparture()).listDepartures(root);
}
const counts = (result: any) => result.rows.map((r: any) => r.counts);
async function receipt(root: string, r: any, session = "session-a"): Promise<string> {
  const m = await loadDeparture();
  return withSession(session, () => m.writeDepartureReceipt(root, r));
}

describe("AC-STE-977.9 a git that fails", () => {
  test("is named in its own words, and never read as an answer", async () => {
    const root = branch(repo({ files: { ...BASE_FILES, [FILE_REL]: yamlOf([await row()]) } }));
    const shim = tempDir();
    const real = Bun.which("git")!;
    const LENS = join(SRC, "best_practices_lens.ts");
    for (const [does, says] of [['echo "fatal: invented trouble" >&2; exit 128', "fatal: invented trouble"], ["kill -9 $$", "it was killed by signal SIGKILL"]] as const) {
      for (const [command, script, args] of [
        ["cat-file", CLI, ["list", root]],
        ["merge-base", CLI, ["list", root]],
        ["merge-base", LENS, ["files", "--root", root]],
        ["ls-files", LENS, ["files", "--root", root]],
      ] as const) {
        put(shim, "git", `#!/bin/sh\nfor a in "$@"; do [ "$a" = ${command} ] && { ${does}; }; done\nexec "${real}" "$@"\n`);
        chmodSync(join(shim, "git"), 0o755);
        const r = run(script, [...args], root, { PATH: `${shim}:${process.env.PATH}` });
        expect([command, r.code, r.out, r.err.split("\n")[0]]).toEqual([command, 1, "", expect.stringMatching(/^Refusing: git [a-z-]+ failed: /)]);
        expect(r.err).toContain(says);
        expect(r.err).not.toMatch(/^ +at /m);
      }
    }
    expect(run(CLI, ["list", root], root).out).toContain(": counts");
  }, 60_000);

  test("also while the project is looked for, and when git is not on the PATH", async () => {
    const root = branch(repo({ files: { ...BASE_FILES, [FILE_REL]: yamlOf([await row()]) } }));
    // Below the project, so that git is asked where the checkout starts.
    mkdirSync(join(root, "src/deep"), { recursive: true });
    const cwd = join(root, "src/deep");
    const shim = tempDir();
    const real = Bun.which("git")!;
    const consent = ["--document", "api-rules", "--quote", QUOTE, "--reason", "Old client.", "--glob", "src/**", "--fr", "ABC-12"];
    const COMMANDS: [string, string[]][] = [
      [CLI, ["list"]], [CLI, ["design", "--file", "src/a.ts"]], [CLI, ["ask", ...consent]], [CLI, ["approve", ...consent]], [CLI, ["assign", "--id", "dep-000000000000", "--fr", "ABC-12"]],
      [join(SRC, "best_practices_lens.ts"), ["files"]], [join(SRC, "best_practices_lens.ts"), ["finish"]], [join(SRC, "tdd_documents.ts"), ["prompt"]],
    ];
    for (const [does, says] of [['echo "fatal: invented trouble" >&2; exit 128', "fatal: invented trouble"], [null, "it could not be started ("]] as const) {
      put(shim, "git", `#!/bin/sh\nfor a in "$@"; do [ "$a" = rev-parse ] && { ${does}; }; done\nexec "${real}" "$@"\n`);
      chmodSync(join(shim, "git"), 0o755);
      const PATH = does === null ? tempDir() : `${shim}:${process.env.PATH}`;
      for (const [script, args] of COMMANDS) {
        const r = run(script, args, cwd, { PATH });
        expect([args[0], r.code, r.out, r.err.split("\n")[0]]).toEqual([args[0], 1, "", expect.stringMatching(/^Refusing: git rev-parse failed: /)]);
        expect(r.err).toContain(says);
        expect(r.err).not.toMatch(/^ +at /m);
      }
    }
    // With `--root` no project is looked for, and git is missing all the same.
    for (const [script, args] of [[CLI, ["list", root]], [join(SRC, "best_practices_lens.ts"), ["files", "--root", root]]] as const) {
      const r = run(script, [...args], cwd, { PATH: tempDir() });
      expect([r.code, r.out, r.err.split("\n")[0]]).toEqual([1, "", expect.stringMatching(/^Refusing: git [a-z-]+ failed: it could not be started \(/)]);
      expect(r.err).not.toMatch(/^ +at /m);
    }
  }, 120_000);
});

describe("AC-STE-977.1 row, id, reader", () => {
  test("a parsed row holds exactly the eight keys", async () => {
    const m = await loadDeparture();
    const r = await row();
    const parsed = m.parseDeparturesText(yamlOf([r]));
    expect(parsed).toEqual([{ ...r, files: ["src/legacy/**"] }]);
    expect(Object.keys(parsed[0]).sort()).toEqual(["approved", "date", "document", "files", "fr", "id", "quote", "reason"]);
    expect(parsed[0].id).toMatch(/^dep-[0-9a-f]{12}$/);
  });

  for (const [name, over] of Object.entries({
    document: { document: "other-rules" },
    quote: { quote: OTHER_QUOTE },
    reason: { reason: "Another reason." },
    globs: { files: ["src/other/**"] },
  })) {
    test(`changing the ${name} gives another id`, async () => {
      expect((await row(over)).id).not.toBe((await row()).id);
    });
  }

  test("the FR, the way of approval and the date do not change the id", async () => {
    expect((await row({ fr: "XYZ-1", approved: "answers", date: "2026-02-01" })).id).toBe((await row()).id);
  });

  test("render and parse round trip exactly", async () => {
    const m = await loadDeparture();
    const rows = [
      await row({ reason: 'A "quoted" word: and a # sign\\ here', files: ["src/a/**", "src/b, c/*.ts"] }),
      await row({ quote: OTHER_QUOTE, approved: "answers" }),
    ];
    const text = yamlOf(rows);
    expect(m.renderDeparturesText(m.parseDeparturesText(text))).toBe(text);
    expect(m.parseDeparturesText(m.renderDeparturesText(rows))).toEqual(structuredClone(rows));
    expect(m.renderDeparturesText([])).toBe("departures: []\n");
    expect(m.parseDeparturesText("departures: []\n")).toEqual([]);
  });

  const broken: Record<string, (t: string) => string> = {
    "a missing key": (t) => t.replace(/^    fr: .*\n/m, ""),
    "an unknown key": (t) => t.replace("    fr:", "    owner: someone\n    fr:"),
    "an fr that is no id": (t) => t.replace("fr: ABC-12", "fr: ABC-12, all approved"),
    "a doubled key": (t) => t.replace("    fr: ABC-12\n", "    fr: ABC-12\n    fr: ABC-13\n"),
    "a doubled id": (t) => t + t.slice("departures:\n".length),
    "an unknown approval word": (t) => t.replace("approved: question", "approved: verbal"),
    "a date that is not YYYY-MM-DD": (t) => t.replace("2026-01-31", "31.01.2026"),
    "an id not computed from the row": (t) => t.replace("plain body", "plain text body"),
  };
  for (const [name, damage] of Object.entries(broken)) {
    test(`the reader refuses ${name}`, async () => {
      const m = await loadDeparture();
      const good = yamlOf([await row()]);
      expect(damage(good)).not.toBe(good);
      let thrown: any = null;
      expect(() => {
        try {
          m.parseDeparturesText(damage(good));
        } catch (e) {
          thrown = e;
          throw e;
        }
      }).toThrow(m.BestPracticesDeparturesShapeError);
      expect(thrown.message).toMatch(/Refusing:[\s\S]*Remedy:[\s\S]*Context:/);
      expect(thrown.message).toContain("best-practices-departures.yaml");
    });
  }

  test("readDepartures is empty when the file is absent and reads it when present", async () => {
    const m = await loadDeparture();
    const root = tempDir();
    const absent = m.readDepartures(root);
    const r = await row();
    put(root, FILE_REL, yamlOf([r]));
    expect([absent, m.readDepartures(root)]).toEqual([[], [structuredClone(r)]]);
  });
});

describe("AC-STE-977.6 quote rule", () => {
  const accepted: Record<string, string> = {
    "a whole sentence": QUOTE,
    "a whole line": OTHER_QUOTE,
    "a sentence across a line break": "A handler does not throw across the module boundary.",
    "runs of white space": "Every   handler returns\n\ta typed result.",
  };
  for (const [name, quote] of Object.entries(accepted)) {
    test(`accepts ${name}`, async () => {
      expect((await loadDeparture()).quoteProblem(DOCUMENT, quote)).toBeNull();
    });
  }

  const refused: Record<string, string> = {
    "a heading": "Always return typed results",
    "a heading with its marks": "## Always return typed results",
    "a three-word quote": "Never log secrets.",
    "a part of a sentence": "handler returns a typed",
    "words the document does not hold": "Every handler returns a plain body.",
  };
  for (const [name, quote] of Object.entries(refused)) {
    test(`refuses ${name}`, async () => {
      const problem = (await loadDeparture()).quoteProblem(DOCUMENT, quote);
      expect(problem).toMatch(/\S+ \S+/);
    });
  }
});

describe("AC-STE-977.7 which rows count", () => {
  test("a hand-written row on a branch does not count", async () => {
    const root = branch(repo());
    commit(root, { [FILE_REL]: yamlOf([await row()]) });
    const result = await list(root);
    expect(counts(result)).toEqual([false]);
    expect(result.rows[0].reason).toMatch(/\S+/);
    expect(result.base.ref).toBe("origin/main");
  });

  test("a hand-written row committed on an unpushed trunk does not count", async () => {
    const root = repo();
    const pushed = git(root, "rev-parse", "HEAD");
    commit(root, { [FILE_REL]: yamlOf([await row()]) });
    const result = await list(root);
    expect([result.base, counts(result)]).toEqual([{ sha: pushed, ref: "origin/main" }, [false]]);
  });

  test("a row on origin/main counts, with a stale local main too", async () => {
    const root = branch(repo());
    commit(root, { [FILE_REL]: yamlOf([await row()]) });
    git(root, "push", "-q", "origin", "feature:main");
    expect(git(root, "rev-parse", "main")).not.toBe(git(root, "rev-parse", "origin/main"));
    expect(counts(await list(root))).toEqual([true]);
  });

  test("a row changed since the base does not count", async () => {
    const root = repo({ files: { ...BASE_FILES, [FILE_REL]: yamlOf([await row()]) } });
    branch(root);
    commit(root, { [FILE_REL]: yamlOf([await row({ date: "2026-02-01" })]) });
    expect(counts(await list(root))).toEqual([false]);
  });

  test("a receipt from any session in this checkout makes a new row count", async () => {
    const root = branch(repo());
    const r = await row();
    put(root, FILE_REL, yamlOf([r]));
    await receipt(root, r, "session-a");
    const result = await withSession("session-b", () => list(root));
    expect([counts(result), result.rows[0].reason]).toEqual([[true], null]);
  });

  test("a receipt holds only for the whole row it was written for", async () => {
    const root = branch(repo());
    await receipt(root, await row());
    put(root, FILE_REL, yamlOf([await row({ fr: "ABC-13" })]));
    expect(counts(await list(root))).toEqual([false]);
  });

  test("the receipt names the kind, the id, the decision and the digest", async () => {
    const m = await loadDeparture();
    const root = branch(repo());
    const r = await row();
    const path = await receipt(root, r);
    const stored = JSON.parse(readFileSync(path, "utf8"));
    const digest = m.departureDigest(r);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(m.departureDigest(await row({ date: "2026-02-01" }))).not.toBe(digest);
    expect([stored.kind, stored.subject, stored.decision]).toEqual(["best-practices-departure", r.id, "approved"]);
    expect(JSON.stringify(stored.evidence)).toContain(digest);
  });

  test("a departures file broken at the base and repaired: list works and each row needs a receipt", async () => {
    const root = repo({ files: { ...BASE_FILES, [FILE_REL]: "departures:\n  - nonsense\n" } });
    branch(root);
    const withOne = await row();
    const without = await row({ quote: OTHER_QUOTE });
    commit(root, { [FILE_REL]: yamlOf([withOne, without]) });
    await receipt(root, withOne);
    const result = await list(root);
    expect(counts(result)).toEqual([true, false]);
    expect(result.notes.join("\n")).toContain("best-practices-departures.yaml");
  });

  test("a manifest broken at the base gives a note", async () => {
    const root = repo({ files: { ...BASE_FILES, [MANIFEST_REL]: "not a manifest\n" } });
    branch(root);
    const r = await row();
    commit(root, { ...BASE_FILES, [FILE_REL]: yamlOf([r]) });
    await receipt(root, r);
    const result = await list(root);
    expect(counts(result)).toEqual([true]);
    expect(result.notes.join("\n")).toContain(MANIFEST_REL);
  });
});

describe("AC-STE-977.8 a row stops counting", () => {
  async function merged(): Promise<string> {
    return branch(repo({ files: { ...BASE_FILES, [FILE_REL]: yamlOf([await row()]) } }));
  }

  test("it counts while the document is registered and holds the quote", async () => {
    expect(counts(await list(await merged()))).toEqual([true]);
  });

  test("when the document is no longer registered", async () => {
    const root = await merged();
    put(root, MANIFEST_REL, BASE_FILES[MANIFEST_REL]!.replace("name: api-rules", "name: web-rules"));
    const result = await list(root);
    expect(counts(result)).toEqual([false]);
    expect(result.rows[0].reason).toMatch(/regist/i);
  });

  test("when the document no longer contains the quote", async () => {
    const root = await merged();
    put(root, DOC_REL, DOCUMENT.replace(QUOTE, "Every handler returns a value."));
    const result = await list(root);
    expect(counts(result)).toEqual([false]);
    expect(result.rows[0].reason).toMatch(/quote/i);
  });
});

describe("AC-STE-977.9 list", () => {
  test("prints the base line and every row with its verdict", async () => {
    const old = await row();
    const root = branch(repo({ files: { ...BASE_FILES, [FILE_REL]: yamlOf([old]) } }));
    const sha = git(root, "rev-parse", "HEAD");
    const fresh = await row({ quote: OTHER_QUOTE });
    commit(root, { [FILE_REL]: yamlOf([old, fresh]) });
    const r = run(CLI, ["list", root], root);
    const lines = r.out.trimEnd().split("\n");
    expect([r.code, lines[0], lines[1]]).toEqual([0, `base: ${sha} (origin/main)`, `${old.id} api-rules: counts`]);
    expect(lines[2]).toStartWith(`${fresh.id} api-rules: does not count: `);
    expect(lines).toHaveLength(3);
  });

  test("a broken departures file of today is refused on stderr", async () => {
    const root = branch(repo());
    put(root, FILE_REL, "departures:\n  - nonsense\n");
    const r = run(CLI, ["list", root], root);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/Refusing:[\s\S]*best-practices-departures\.yaml/);
  });

  test("a broken manifest of today is refused on stderr", async () => {
    const root = branch(repo());
    put(root, MANIFEST_REL, "not a manifest\n");
    const r = run(CLI, ["list", root], root);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/Refusing:[\s\S]*best-practices\.yaml/);
  });

  test("any other verb is a usage error", () => {
    const root = repo();
    expect(run(CLI, ["approve", root], root).code).toBe(2);
  });
});

describe("AC-STE-977.11 no manifest: list creates nothing", () => {
  for (const [name, manifest] of [["absent", null], ["best_practices: []", "best_practices: []\n"]] as const) {
    test(`manifest ${name}`, () => {
      const root = repo({ files: manifest === null ? { "README.md": "x\n" } : { [MANIFEST_REL]: manifest } });
      const before = readdirSync(root, { recursive: true }).map(String).filter((p) => !p.startsWith(".git")).sort();
      const r = run(CLI, ["list", root], root);
      const after = readdirSync(root, { recursive: true }).map(String).filter((p) => !p.startsWith(".git")).sort();
      expect([r.code, r.out, after]).toEqual([0, "no-manifest: specs/best-practices.yaml has no entries\n", before]);
      expect(existsSync(join(root, FILE_REL))).toBe(false);
    });
  }
});

describe("AC-STE-977.12 mutations", () => {
  async function newRow(): Promise<string> {
    const root = branch(repo());
    commit(root, { [FILE_REL]: yamlOf([await row()]) });
    return root;
  }
  async function quoteGone(): Promise<string> {
    const root = branch(repo({ files: { ...BASE_FILES, [FILE_REL]: yamlOf([await row()]) } }));
    put(root, DOC_REL, DOCUMENT.replace(QUOTE, "Every handler returns a value."));
    return root;
  }
  async function unpushed(): Promise<string> {
    const root = repo();
    commit(root, { [FILE_REL]: yamlOf([await row()]) });
    return root;
  }
  const localTrunk = (line: string) =>
    line.replace(
      /resolveBestPracticesBase\((\w+)\)/,
      `((s) => (s === null ? null : { sha: s, ref: "main" }))(require("./skip_baseline").resolveTrunkSha($1))`,
    );

  for (const [mark, name, fixture, change] of [
    ["receipt-check", "skip the receipt check", newRow, assign("true")],
    ["quote-check", "skip the quote check", quoteGone, assign("null")],
    ["base-source", "take the base from the local trunk only", unpushed, localTrunk],
  ] as const) {
    test(`${name}: the unchanged copy does not count the row`, async () => {
      expect(counts(listThroughCopy(await fixture(), mark, null))).toEqual([false]);
    });
    test(`${name}: the mutated copy counts it`, async () => {
      expect(counts(listThroughCopy(await fixture(), mark, change))).toEqual([true]);
    });
  }
});

describe("AC-STE-977.13 withdrawal", () => {
  test("deleting the row withdraws the approval, with no receipt and no question", async () => {
    const root = branch(repo());
    const r = await row();
    put(root, FILE_REL, yamlOf([r]));
    await receipt(root, r);
    const before = counts(await list(root));
    put(root, FILE_REL, "departures: []\n");
    const after = await list(root);
    rmSync(join(root, FILE_REL));
    expect([before, after.rows, (await list(root)).rows]).toEqual([[true], [], []]);
  });
});

describe("AC-STE-977.1 a row holds no absolute path", () => {
  for (const [name, glob] of [
    ["an absolute path", "/srv/app/**"],
    ["a home path", "~/app/**"],
    ["a Windows drive path", "C:/app/**"],
  ] as const) {
    test(`the reader refuses ${name} in files`, async () => {
      const m = await loadDeparture();
      // The id is the one computed for this glob, so only the path is wrong.
      const text = yamlOf([await row({ files: [glob] })]);
      expect(() => m.parseDeparturesText(text)).toThrow(m.BestPracticesDeparturesShapeError);
    });
  }
});

describe("AC-STE-977.1 a reason holds no absolute path", () => {
  for (const where of ["/Users/someone/app", "/home/someone/app", "~/app", "C:\\app", "C:/app", "file:///srv/app", "(/private/tmp/x)", "\\\\host\\share"]) {
    test(`the reader refuses ${where}`, async () => {
      const m = await loadDeparture();
      const text = yamlOf([await row({ reason: `The old client reads it from ${where} today.` })]);
      expect(() => m.parseDeparturesText(text)).toThrow("`reason` must hold no absolute path");
    });
  }

  test("a route, a relative path and a web address stay allowed", async () => {
    const m = await loadDeparture();
    const r = await row({ reason: "GET /api/v1/users and src/old/a.ts and/or https://example.invalid/home/x need a plain body." });
    expect(m.parseDeparturesText(yamlOf([r]))).toEqual([r]);
  });
});

describe("AC-STE-977.6 the quote rule on other shapes of text", () => {
  const problem = async (doc: string, quote: string): Promise<string | null> => (await loadDeparture()).quoteProblem(doc, quote);

  test.each(["---", "***", "- - -"])("the last bullet above %s is a rule, not a heading", async (rule) => {
    const doc = `# Rules\n\n- Never log a secret value\n- Keep every handler small\n  and easy to test\n${rule}\nMore text follows here now.\n`;
    expect(await problem(doc, "- Keep every handler small and easy to test")).toBeNull();
    expect(await problem(doc, "Keep every handler small and easy to test")).toBeNull();
    // No quote runs across the rule.
    expect(await problem(doc, "and easy to test More text follows here now.")).not.toBeNull();
  });

  test("a line of plain text above --- is still a heading", async () => {
    expect(await problem("Always return typed results\n---\n\nText.\n", "Always return typed results")).toContain("heading");
  });

  test.each(["```", "~~~~"])("a # comment inside a %s fence is quotable, a heading after it is not", async (fence) => {
    const doc = `${fence}bash\n# Never run this against production\nrun it\n${fence}\n\n# Always return typed results\n`;
    expect(await problem(doc, "# Never run this against production")).toBeNull();
    expect(await problem(doc, "# Always return typed results")).toContain("heading");
  });

  const HEADING = "Keep every handler very small";
  test.each([
    ["behind a bullet", "- ```sh\n  lint all\n  # Never skip this linter run\n  ```\n", true],
    ["behind a number", "1. ```sh\n   lint all\n   # Never skip this linter run\n   ```\n", true],
    ["in a nested item", "- one\n  - ```sh\n    # Never skip this linter run\n    ```\n", true],
    ["under an item's text", "- Run it like this:\n\n      # not code here\n\n  ```sh\n  # Never skip this linter run\n  ```\n", true],
    ["in a quote", "> ```sh\n> # Never skip this linter run\n> ```\n", true],
    ["in a quote, with an empty line", "> ```sh\n> lint all\n>\n> # Never skip this linter run\n> ```\n", true],
    ["that shows quoted fences", "```md\n> ```sh\n> # Never skip this linter run\n> ```\n```\n", true],
    ["left open in an item, with a quoted one after it", "- ```sh\n  lint all\n\n> ```sh\n> # Never skip this linter run\n\nThe quote ends with this line.\n", true],
    ["left open under an empty bullet", "-\n  ```sh\n  lint all\n\nThe list ends with this line.\n", false],
    ["shown in an indented code block", "Write it so:\n\n    ```\n", false],
    ["shown in an indented code block of an item", "- Write it so:\n\n      ```\n", false],
    ["left open when its item ends", "- ```sh\n  lint all\n\nThe list ends with this line.\n", false],
    ["left open when its quote ends", "> ```sh\n> lint all\n\nThe quote ends with this line.\n", false],
  ] as const)("a fence %s hides no heading after it", async (_name, block, holdsComment) => {
    const { quoteProblem } = await loadDeparture();
    const doc = `${block}\n# ${HEADING}\n\nEvery handler returns a typed result.\n`;
    expect(quoteProblem(doc, `# ${HEADING}`)).not.toBeNull();
    expect(quoteProblem(doc, HEADING)).not.toBeNull();
    expect(quoteProblem(doc, "Every handler returns a typed result.")).toBeNull();
    if (holdsComment) expect(quoteProblem(doc, "# Never skip this linter run")).toBeNull();
  });

  test.each(["- # ", "> ## ", ">### ", "1. # ", "> - # "])("a heading behind %p is no quote", async (marker) => {
    const doc = `${marker}Keep every handler very small\n\nMore text follows here now.\n`;
    for (const quote of [`${marker}Keep every handler very small`, "# Keep every handler very small", "Keep every handler very small"]) {
      expect(await problem(doc, quote)).not.toBeNull();
    }
    expect(await problem(doc, "Keep every handler very small")).toContain("heading");
  });

  test("an abbreviation or a small letter after the stop ends no sentence", async () => {
    const doc = "Never log a secret, e.g. Tokens or keys of a user. Use the typed client, i.e. the generated one. `null` is never a result here. Name files like a.b. or c.\n";
    for (const part of ["Never log a secret, e.g.", "Tokens or keys of a user.", "Use the typed client, i.e.", "Name files like a.b."]) {
      expect([part, await problem(doc, part)]).toEqual([part, "The quote is only a part of a sentence or line of the document."]);
    }
    for (const whole of ["Never log a secret, e.g. Tokens or keys of a user.", "Use the typed client, i.e. the generated one.", "`null` is never a result here."]) {
      expect([whole, await problem(doc, whole)]).toEqual([whole, null]);
    }
  });

  test("the check ends for every document", () => {
    // In its own process: a loop that never ends cannot be stopped from inside.
    const body = `
      const { quoteProblem } = await import(${JSON.stringify(join(SRC, "best_practices_departure.ts"))});
      const quote = "Every handler returns a typed result.";
      const docs = ["1. \`\`\`sh\\n>\\n\\n" + quote, "- \`\`\`sh\\n  lint all\\n\\n>\\n> text", "- \`\`\`sh\\n>\\n> - " + quote];
      const parts = ["- ", "1. ", "* ", "> ", ">", "    ", "  ", "\\t", "\`\`\`", "\`\`\`sh", "~~~", "---", "# ", "text", quote, "", "", "\\n", "\\n", "\\n"];
      let seed = 7;
      const next = (n) => (seed = (seed * 48271) % 2147483647) % n;
      for (let i = 0; i < 20000; i++) docs.push(Array.from({ length: 3 + next(16) }, () => parts[next(parts.length)]).join(""));
      for (const doc of docs) quoteProblem(doc, quote);
      console.log(docs.length, quoteProblem(docs[0], quote));
    `;
    const r = Bun.spawnSync([process.execPath, "-e", body], { stdout: "pipe", stderr: "pipe", timeout: 20_000, killSignal: "SIGKILL" });
    expect([r.stdout.toString().trim(), r.exitCode]).toEqual(["20003 null", 0]);
  }, 30_000);

  test("a line that only holds inline code opens no fence", async () => {
    expect(await problem("```x```\n\n# Always return typed results\n", "Always return typed results")).toContain("heading");
  });

  test("a line above --- in a quoted fence is code, also after an empty quote line", async () => {
    const code = (gap: string) => `> \`\`\`\n> lint all\n${gap}\n> # Never skip this linter run\n> \`\`\`\n`;
    expect(await problem(code(">"), "# Never skip this linter run")).toBeNull();
    // Without its `>` the quote and the fence end there, and the last line opens a new fence.
    expect(await problem(`${code("")}> Never skip this linter run\n`, "Never skip this linter run")).toBeNull();
  });

  const JA = "# 規約\n\nハンドラーは必ず型付きの結果を返すこと。環境変数を直接読んではならない。秘密を記録しない。\n";
  test("text without spaces between words needs 12 characters instead of four words", async () => {
    expect(await problem(JA, "ハンドラーは必ず型付きの結果を返すこと。")).toBeNull();
    expect(await problem(JA, "環境変数を直接読んではならない。")).toBeNull();
    expect(await problem(JA, "秘密を記録しない。")).toBe("The quote is shorter than 12 characters, not counting punctuation.");
    expect(await problem(JA, "環境変数を直接読んではなら")).toContain("only a part");
    // Punctuation does not make up the length, and one long word of another script is no sentence.
    expect(await problem("秘密、を、記、録、し、な、い。\n", "秘密、を、記、録、し、な、い。")).toContain("12 characters");
    expect(await problem("Internationalization.\n", "Internationalization.")).toContain("four words");
  });
});

describe("AC-STE-977.9 list finds the project it is run in", () => {
  test("from a folder inside the project, and from a project in a subfolder", async () => {
    const counting = await row();
    const files = { ...BASE_FILES, [FILE_REL]: yamlOf([counting]), "src/deep/x.ts": "x\n" };
    const root = repo({ files });
    expect(run(CLI, ["list"], join(root, "src/deep")).out).toBe(run(CLI, ["list"], root).out);
    expect(run(CLI, ["list"], root).out).toContain(`${counting.id} api-rules: counts`);

    const nested = repo({ files: Object.fromEntries(Object.entries(files).map(([rel, text]) => [`app/${rel}`, text])) });
    expect(run(CLI, ["list"], join(nested, "app/src/deep")).out).toContain(`${counting.id} api-rules: counts`);
  }, 60_000);

  test("a manifest that only the base has still marks the project", async () => {
    const m = await loadBase();
    const root = repo({ files: { ...BASE_FILES, [`app/${MANIFEST_REL}`]: "best_practices: []\n", "app/src/x.ts": "x\n" } });
    expect(m.projectRootOf(join(root, "app/src"))).toBe(join(root, "app"));
    rmSync(join(root, "app", MANIFEST_REL));
    expect(m.projectRootOf(join(root, "app/src"))).toBe(join(root, "app"));
    expect(m.projectRootOf(join(root, "docs"))).toBe(root);
    const outside = tempDir();
    expect(m.projectRootOf(outside)).toBe(outside);
  }, 60_000);
});
