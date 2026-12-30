// AC-STE-978.12 — the commit hook refuses while a finished lens record holds an open finding that still applies.
// Every commit here has valid gate evidence, so only the lens can refuse it.

import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  APP, BASE_FILES, DOC_REL, DOCUMENT, LENS_BASE, MANIFEST_REL, QUOTE, SRC, V,
  assign, cleanup, commit, finding, git, lensRepo, mutatedSrc, ok, put, record, recorded, repo,
} from "./_m_be0bd0_fixture";
import { GATE, hook, transcript } from "./_m_be0bd0_hook_fixture";

cleanup();
const T = 120_000;

/** Stage everything and commit through the hook, with evidence for the tree as it is now. */
function tryCommit(root: string, opts: { cwd?: string; command?: string; plugin?: string; also?: string[] } = {}) {
  git(root, "add", "-A");
  return hook(GATE, opts.cwd ?? root, opts.command ?? "git commit -m x", transcript(root, ...(opts.also ?? [])), opts.plugin);
}
const passes = (r: { code: number | null; err: string }) => expect({ code: r.code, err: r.err }).toEqual({ code: 0, err: "" });

/** One finished record with one open finding in `src/a.ts`. */
function openRepo(): { root: string; id: string } {
  const root = lensRepo();
  const [id] = recorded(root);
  ok(root, ["finish"]);
  return { root, id: id! };
}

describe("AC-STE-978.12 an open finding stops the commit", () => {
  test("the refusal names the finding and the ways to close it; a closed one passes", () => {
    const { root, id } = openRepo();
    const r = tryCommit(root);
    expect(r.code).toBe(2);
    expect(r.err).toStartWith("Refusing: ");
    for (const part of [id, "api-rules", `${APP}:1`, "returns a bare string", "`verdict", "`finish`", "Remedy: ", "Context: "]) expect(r.err).toContain(part);
    ok(root, ["verdict", id, "claim-false", "It returns a Result."]);
    ok(root, ["finish"]);
    passes(tryCommit(root));
  }, T);

  test("a verdict that is newer than the last finished copy: the message says to run `finish`", () => {
    const { root, id } = openRepo();
    expect(tryCommit(root).err).not.toContain("not finished");
    ok(root, ["verdict", id, "claim-false", "It returns a Result."]);
    const r = tryCommit(root);
    expect(r.code).toBe(2);
    expect(r.err).toContain("the last record is not finished, run `finish` again");
  }, T);

  test("a finding in a new file: the file is dropped and the next commit passes", () => {
    const root = lensRepo();
    put(root, "src/b.ts", V(3));
    const [id] = recorded(root, [finding({ file: "src/b.ts" })]);
    ok(root, ["finish"]);
    const r = tryCommit(root);
    expect([r.code, r.err.includes(id!)]).toEqual([2, true]);
    git(root, "rm", "-q", "-f", "src/b.ts");
    passes(tryCommit(root));
  }, T);

  test("a document finding stops applying once the document is back", () => {
    const root = lensRepo();
    put(root, DOC_REL, `${DOCUMENT}One more line of the rules.\n`);
    recorded(root, []);
    ok(root, ["finish"]);
    const r = tryCommit(root);
    expect([r.code, r.err.includes("changed:api-rules")]).toEqual([2, true]);
    put(root, DOC_REL, DOCUMENT);
    passes(tryCommit(root));
  }, T);

  test("`fixed` counts while the file differs from the recorded one (AC-STE-978.4)", () => {
    const { root, id } = openRepo();
    put(root, APP, V(4));
    ok(root, ["verdict", id, "fixed"]);
    ok(root, ["finish"]);
    passes(tryCommit(root));
    put(root, APP, V(2));
    const r = tryCommit(root);
    expect([r.code, r.err.includes(id)]).toEqual([2, true]);
  }, T);

  test("a document edited after `finish` stops nothing (AC-STE-978.3)", () => {
    // The document is new since the base, so its edit raises no `changed` finding.
    const root = repo({ files: { ".gitignore": ".dpt/\n", [APP]: V(1) } });
    for (const [rel, text] of Object.entries({ ...BASE_FILES, [APP]: V(2) })) put(root, rel, text);
    recorded(root, []);
    ok(root, ["finish"]);
    put(root, DOC_REL, `${DOCUMENT}One more line of the rules.\n`);
    passes(tryCommit(root));
  }, T);
});

describe("AC-STE-978.12 when the hook does nothing", () => {
  test("no record, and a record that was never finished", () => {
    const root = lensRepo();
    passes(tryCommit(root));
    recorded(root);
    passes(tryCommit(root));
  }, T);

  test("an unreadable record", async () => {
    const { root } = openRepo();
    const { lensRecordPath } = await import(join(SRC, "dpt_paths.ts"));
    const path = lensRecordPath(root, "main");
    writeFileSync(path, "{ not json");
    // The commit goes on, with one reminder that names the file and the way out.
    const r = tryCommit(root);
    expect(r.code).toBe(1);
    expect(r.err.split("\n")).toEqual([
      expect.stringMatching(/^Reminder: the best-practices record `.+` could not be fully read: .+\. Delete the file \(its recorded findings are lost\), then run `record` again\.$/),
      "",
    ]);
    expect(r.err).toContain(path.slice(path.lastIndexOf("/") + 1));
    expect(`${JSON.parse(r.out).systemMessage}\n`).toBe(r.err);
  }, T);

  test("another branch", () => {
    const { root } = openRepo();
    expect(tryCommit(root).code).toBe(2);
    git(root, "switch", "-q", "-c", "feat/other");
    passes(tryCommit(root));
  }, T);

  test("a commit of spec files only, also with no evidence", () => {
    const { root } = openRepo();
    expect(tryCommit(root).code).toBe(2);
    git(root, "reset", "-q");
    commit(root, { [APP]: V(2) });
    put(root, "specs/frs/ABC-12.md", "---\nid: ABC-12\ntitle: Invented\n---\n\n# Invented\n\nMore.\n");
    git(root, "add", "-A");
    passes(hook(GATE, root, "git commit -m x", transcript()));
  }, T);

  for (const [name, manifest] of [["absent", null], ["empty", "best_practices: []\n"]] as const) {
    test(`no manifest (${name}), at the base too: no output (AC-STE-978.14)`, () => {
      const root = repo({ files: { ".gitignore": ".dpt/\n", [APP]: V(1), ...(manifest === null ? {} : { [MANIFEST_REL]: manifest }) } });
      put(root, APP, V(2));
      const r = tryCommit(root);
      expect(r).toEqual({ code: 0, out: "", err: "" });
    }, T);
  }
});

describe("AC-STE-978.12 which project and which base", () => {
  const SUB = Object.fromEntries(Object.entries(LENS_BASE).map(([rel, text]) => [rel === ".gitignore" ? rel : `web/${rel}`, text]));

  test("a project in a subfolder, committed from the checkout root and from inside", () => {
    const root = repo({ files: SUB });
    const web = join(root, "web");
    put(web, APP, V(2));
    const [id] = recorded(web);
    ok(web, ["finish"]);
    for (const cwd of [root, web]) {
      const r = tryCommit(root, { cwd });
      expect([r.code, r.err.includes(id!)]).toEqual([2, true]);
    }
  }, T);

  test("a command that commits in two checkouts is refused for the one with the finding", () => {
    const { root, id } = openRepo();
    const other = lensRepo();
    git(other, "add", "-A");
    const command = `git -C ${other} commit -m x && git -C ${root} commit -m x`;
    const r = tryCommit(root, { cwd: dirname(root), command, also: [other] });
    expect([r.code, r.err.includes(id)]).toEqual([2, true]);
  }, T);

  test("a base given by `files --base` is used by the hook too (AC-STE-978.16)", () => {
    const root = lensRepo({ trunk: "develop", origin: false });
    ok(root, ["files", "--base", "develop"]);
    put(root, "src/b.ts", V(3));
    const [id] = recorded(root, [finding({ file: "src/b.ts" })]);
    ok(root, ["finish"]);
    const r = tryCommit(root);
    expect([r.code, r.err.includes(id!)]).toEqual([2, true]);
    git(root, "rm", "-q", "-f", "src/b.ts");
    passes(tryCommit(root));
  }, T);
});

/** The plugin copy that holds a mutated source folder. */
const pluginOf = (src: string) => dirname(dirname(dirname(src)));
const marked = (mark: string) => (line: string) => line.endsWith(`// mutation: ${mark}`);

test("an error of our own in the lens step: one visible line, then the gate evidence decides", () => {
  const { root } = openRepo();
  const plugin = pluginOf(mutatedSrc("best_practices_lens_gate.ts", marked("hook-open"), assign("(() => { throw new Error(\"boom\"); })()")));
  const r = tryCommit(root, { plugin });
  expect(r.code).not.toBe(2);
  // STE-982: one line for the operator on stderr, and the same line once in the JSON's `systemMessage`.
  const boom = (text: string) => text.split("\n").filter((l) => l.includes("boom"));
  expect(boom(r.err)).toHaveLength(1);
  expect(boom(JSON.parse(r.out).systemMessage)).toEqual(boom(r.err));
  expect(hook(GATE, root, "git commit -m x", transcript(), plugin).code).toBe(2);
}, T);

describe("AC-STE-978.15 the hook's mutations", () => {

  test("let an open finding pass", () => {
    const { root } = openRepo();
    const code = (change: ((line: string) => string) | null) =>
      tryCommit(root, { plugin: pluginOf(mutatedSrc("best_practices_lens_gate.ts", marked("hook-open"), change)) }).code;
    expect([code(null), code(assign("[]"))]).toEqual([2, 0]);
  }, T);

  test("refuse for a dropped file", () => {
    const root = lensRepo();
    put(root, "src/b.ts", V(3));
    recorded(root, [finding({ file: "src/b.ts" })]);
    ok(root, ["finish"]);
    git(root, "rm", "-q", "-f", "--ignore-unmatch", "src/b.ts");
    git(root, "clean", "-q", "-f", "src");
    const code = (change: ((line: string) => string) | null) =>
      tryCommit(root, { plugin: pluginOf(mutatedSrc("best_practices_lens.ts", marked("hook-dropped"), change)) }).code;
    expect([code(null), code(assign("true"))]).toEqual([0, 2]);
  }, T);

  test("refuse for a digest that changed after `finish`", () => {
    const root = repo({ files: { ".gitignore": ".dpt/\n", [APP]: V(1) } });
    for (const [rel, text] of Object.entries({ ...BASE_FILES, [APP]: V(2) })) put(root, rel, text);
    const r = record(root, { documents: { "api-rules": "read" }, findings: [{ document: "api-rules", quote: QUOTE, file: APP, line: 1, what: "x" }] });
    ok(root, ["verdict", r.out.match(/f-[0-9a-f]{12}/)![0], "claim-false", "It is fine."]);
    ok(root, ["finish"]);
    put(root, DOC_REL, `${DOCUMENT}One more line of the rules.\n`);
    const code = (change: ((line: string) => string) | null) =>
      tryCommit(root, { plugin: pluginOf(mutatedSrc("best_practices_lens.ts", marked("hook-digest"), change)) }).code;
    expect([code(null), code(assign("true"))]).toEqual([0, 2]);
  }, T);
});
