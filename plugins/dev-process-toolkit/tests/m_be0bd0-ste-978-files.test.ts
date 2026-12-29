// STE-978 — `files`: the changed files, the base and the documents of the base.

import { describe, expect, test } from "bun:test";
import { existsSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import {
  APP, DOC_REL, DOCUMENT, LENS_BASE, MANIFEST, MANIFEST_REL, QUOTE, V,
  cleanup, commit, git, implementReport, lens, lensRepo, loadLens, ok, put, record, recorded, repo,
} from "./_m_be0bd0_fixture";

cleanup();
const T = 60_000;
const changedOf = (out: string) => out.split("\n").filter((l) => l.startsWith("changed: ")).map((l) => l.slice(9));

describe("AC-STE-978.1 the changed files", () => {
  test("an untracked src/a/new.ts selects a document scoped src/**", () => {
    const root = repo({ files: LENS_BASE });
    put(root, "src/a/new.ts", V(1));
    const out = ok(root, ["files"]);
    expect(out).toMatch(/^base: [0-9a-f]{40} \(origin\/main\)$/m);
    expect(changedOf(out)).toEqual(["src/a/new.ts"]);
    expect(out).toMatch(new RegExp(`^api-rules\\t${DOC_REL}\\t\\d+\\t[0-9a-f]{64}$`, "m"));
  }, T);

  test("committed, staged, unstaged, deleted, renamed and untracked, never ignored", () => {
    const root = repo({
      files: { ...LENS_BASE, ".gitignore": ".dpt/\n*.log\n", "src/b.ts": V(1), "src/gone.ts": V(3), "src/old.ts": V(4) },
    });
    git(root, "checkout", "-q", "-b", "work");
    commit(root, { "src/committed.ts": V(1) });
    put(root, "src/staged.ts", V(1));
    git(root, "add", "src/staged.ts");
    put(root, APP, V(2));
    rmSync(join(root, "src/gone.ts"));
    git(root, "mv", "src/old.ts", "src/renamed.ts");
    put(root, "src/a space ü.ts", V(1));
    put(root, "src/noise.log", "x\n");
    expect(changedOf(ok(root, ["files"]))).toEqual(
      ["src/a space ü.ts", APP, "src/committed.ts", "src/gone.ts", "src/old.ts", "src/renamed.ts", "src/staged.ts"].sort(),
    );
  }, T);
});

const EDITED = DOCUMENT.replace(QUOTE, "Every handler may return anything.");

describe("AC-STE-978.7 a document of the base that no longer holds", () => {
  const WAYS: [string, Record<string, string | null>][] = [
    ["an edited document", { [DOC_REL]: EDITED }],
    ["a deleted document", { [DOC_REL]: null }],
    ["a removed entry", { [MANIFEST_REL]: MANIFEST.replace("name: api-rules", "name: other").replace(DOC_REL, "docs/other.md"), "docs/other.md": "# Other\n" }],
    ["a changed path", { [MANIFEST_REL]: MANIFEST.replace(DOC_REL, "docs/other.md"), "docs/other.md": "# Other\n" }],
    ["a narrowed scope", { [MANIFEST_REL]: MANIFEST.replace("src/**", "lib/**") }],
    ["an emptied manifest", { [MANIFEST_REL]: "best_practices: []\n" }],
  ];
  test.each(WAYS)("%s is an open finding", (_name, edits) => {
    const root = lensRepo();
    for (const [rel, text] of Object.entries(edits)) text === null ? rmSync(join(root, rel)) : put(root, rel, text);
    expect(ok(root, ["files"])).toContain("changed:api-rules");
  }, T);

  test.each([
    ["a new document and entry", { [MANIFEST_REL]: `${MANIFEST}  - name: extra\n    path: docs/extra.md\n`, "docs/extra.md": "# Extra\n" }],
  ] as [string, Record<string, string>][])("%s raises nothing", (_name, edits) => {
    const root = lensRepo();
    for (const [rel, text] of Object.entries(edits)) put(root, rel, text);
    const out = ok(root, ["files"]);
    expect(out).toContain(`changed: ${APP}`);
    expect(out).not.toContain("changed:api-rules");
  }, T);

  test("a document checked out with CRLF raises nothing; an edited one still does", () => {
    const root = lensRepo();
    put(root, DOC_REL, DOCUMENT.replaceAll("\n", "\r\n"));
    expect(ok(root, ["files"])).not.toContain("changed:api-rules");
    // Only line endings are evened out: a trailing blank or a new empty line is a change.
    for (const text of [DOCUMENT.replace(QUOTE, `${QUOTE} `), DOCUMENT.replace(QUOTE, `\n${QUOTE}`)]) {
      expect(text).not.toBe(DOCUMENT);
      put(root, DOC_REL, text);
      expect(ok(root, ["files"])).toContain("changed:api-rules");
    }
    put(root, DOC_REL, EDITED.replaceAll("\n", "\r\n"));
    expect(ok(root, ["files"])).toContain("changed:api-rules");
  }, T);

  test("a document that is a symlink is compared by its text; one that cannot be read at the base gets a note", () => {
    const linked = lensRepo({ files: { "docs/real.md": DOCUMENT, [DOC_REL]: "placeholder\n" } });
    rmSync(join(linked, DOC_REL));
    symlinkSync("real.md", join(linked, DOC_REL));
    commit(linked);
    git(linked, "push", "-q", "origin", "main");
    put(linked, APP, V(3));
    expect(ok(linked, ["files"])).not.toContain("api-rules is");
    expect(ok(linked, ["files"])).not.toContain("changed:api-rules");
    put(linked, "docs/real.md", EDITED);
    expect(ok(linked, ["files"])).toContain("changed:api-rules");

    rmSync(join(linked, DOC_REL));
    symlinkSync("../../outside.md", join(linked, DOC_REL));
    commit(linked);
    git(linked, "push", "-q", "origin", "main");
    rmSync(join(linked, DOC_REL));
    put(linked, DOC_REL, DOCUMENT);
    put(linked, APP, V(4));
    expect(ok(linked, ["files"])).toContain(`note: api-rules (${DOC_REL}) cannot be read at the base: it is a link that leaves the repository; a change to it is not checked`);
  }, T);

  test("an edited document that does not apply to this change raises nothing", () => {
    const extra = `${MANIFEST}  - name: extra\n    path: docs/extra.md\n    scope: ["lib/**"]\n`;
    const root = lensRepo({ files: { [MANIFEST_REL]: extra, "docs/extra.md": "# Extra\n\nKeep every library small.\n" } });
    put(root, "docs/extra.md", "# Extra\n\nLibraries may grow.\n");
    expect(ok(root, ["files"])).not.toContain("changed:extra");
    // The control: the same edit raises the finding once a lib/ file changes.
    put(root, "lib/x.ts", V(1));
    expect(ok(root, ["files"])).toContain("changed:extra");
  }, T);

  test("a document weakened and committed on an unpushed trunk is an open finding", () => {
    const root = lensRepo();
    commit(root, { [DOC_REL]: EDITED });
    expect(ok(root, ["files"])).toContain("changed:api-rules");
  }, T);

  test("with a stale local main, the trunk's own edits raise nothing", () => {
    const root = repo({ files: LENS_BASE });
    const first = git(root, "rev-parse", "HEAD");
    commit(root, { [DOC_REL]: EDITED });
    git(root, "push", "-q", "origin", "main");
    git(root, "checkout", "-q", "-b", "work");
    git(root, "branch", "-f", "main", first);
    put(root, APP, V(2));
    const out = ok(root, ["files"]);
    expect(changedOf(out)).toEqual([APP]);
    expect(out).not.toContain("changed:api-rules");
  }, T);

  test("a manifest broken at the base and repaired: a note, the lens finishes, the report is ok", () => {
    const root = repo({ files: { ...LENS_BASE, [MANIFEST_REL]: "best_practices: [\n" } });
    put(root, MANIFEST_REL, MANIFEST);
    put(root, APP, V(2));
    expect(ok(root, ["files"])).toMatch(/specs\/best-practices\.yaml.*broken at the base|broken at the base.*specs\/best-practices\.yaml/);
    recorded(root, []);
    expect(ok(root, ["finish"])).toContain("best_practices_lens_applied");
    expect(implementReport(root, { required: [], projectRoot: root }).ok).toBe(true);
  }, T);

  test("a broken manifest of today is refused by every verb, naming the file", () => {
    const root = lensRepo();
    put(root, MANIFEST_REL, "best_practices: [\n");
    for (const args of [["files"], ["finish"], ["verdict", "f-000000000000", "open"]]) {
      const r = lens(root, args);
      expect(r.code).toBe(1);
      expect(r.err).toContain("best-practices.yaml");
    }
    expect(record(root, { documents: {}, findings: [] }).code).toBe(1);
  }, T);
});

describe("AC-STE-978.9 the manifest emptied or deleted by the change", () => {
  test.each(["best_practices: []\n", null])("manifest %p still runs the lens", async (text) => {
    const root = lensRepo();
    text === null ? rmSync(join(root, MANIFEST_REL)) : put(root, MANIFEST_REL, text);
    expect(ok(root, ["files"])).not.toContain("no-manifest");
    const out = ok(root, ["finish"]);
    expect(out).toContain("best_practices_lens_applied");
    expect(out).not.toContain("best_practices_lens_skipped_no_manifest");
    expect((await loadLens()).lensRequired(root)).toBe(true);
  }, T);
});

describe("AC-STE-978.9 a document only the base selects", () => {
  test("a narrowed scope still requires the lens and names the finding", async () => {
    const root = lensRepo();
    put(root, MANIFEST_REL, MANIFEST.replace("src/**", "lib/**"));
    const m = await loadLens();
    expect(m.lensRequired(root)).toBe(true);
    ok(root, ["finish"]);
    expect(m.lensReasons(root)).toHaveLength(1);
    expect(m.lensReasons(root)[0]).toStartWith("lens: open finding changed:api-rules ");
    // The control: with no document of either side applying, nothing is required.
    put(root, APP, V(1));
    put(root, "readme.txt", "hello\n");
    expect(m.lensRequired(root)).toBe(false);
  }, T);
});

describe("AC-STE-978.14 no manifest, at the base too", () => {
  test.each([{}, { [MANIFEST_REL]: "best_practices: []\n" }] as Record<string, string>[])("%p", async (manifest) => {
    const root = repo({ files: { ".gitignore": ".dpt/\n", [APP]: V(1), ...manifest } });
    put(root, APP, V(2));
    expect(ok(root, ["files"]).trim()).toBe("no-manifest: specs/best-practices.yaml has no entries, at the base too");
    expect(ok(root, ["finish"])).toContain("best_practices_lens_skipped_no_manifest");
    expect(existsSync(join(root, ".dpt"))).toBe(false);
    const m = await loadLens();
    expect([m.lensRequired(root), m.lensReasons(root), m.lensNotes(root)]).toEqual([false, [], []]);
  }, T);
});

describe("AC-STE-978.16 no base", () => {
  const GIVE = "No base was found. Run `files --base <ref>` with the branch your work started from.";

  test("no remote and a trunk named develop is refused, and works with --base develop", async () => {
    const root = lensRepo({ trunk: "develop", origin: false });
    const refused = lens(root, ["files"]);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain(GIVE);
    expect(refused.out).not.toContain("changed:");
    const m = await loadLens();
    expect(m.lensRequired(root)).toBe(true);
    expect(m.lensReasons(root)).toContain(`lens: ${GIVE}`);
    for (const bad of ["no-such-ref", "--all"]) expect(lens(root, ["files", "--base", bad]).code).not.toBe(0);

    const sha = git(root, "rev-parse", "develop");
    const line = `base: ${sha} (given by --base develop)`;
    expect(ok(root, ["files", "--base", "develop"])).toContain(line);
    recorded(root, []);
    expect(ok(root, ["finish"])).toContain(line);
    expect(m.lensReasons(root)).toEqual([]);
    expect(m.lensNotes(root)).toContain(line);
  }, T);

  test("with an origin the remedy fetches first, then set-head", () => {
    const root = lensRepo({ trunk: "develop" });
    git(root, "remote", "set-head", "origin", "-d");
    const r = lens(root, ["files"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("Run `git fetch origin && git remote set-head origin --auto`");
  }, T);

  test("--base in a normal clone is refused", () => {
    const root = lensRepo();
    expect(lens(root, ["files", "--base", "main"]).code).toBe(1);
    expect(lens(root, ["files"]).code).toBe(0);
  }, T);
});
