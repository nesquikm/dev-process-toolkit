// AC-STE-984.4 — the commit hook on a damaged best-practices record: a reminder that names the file and the way out,
// and a refusal for every open finding that can still be read.

import { describe, expect, test } from "bun:test";
import { chmodSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { APP, DOCUMENT, DOC_REL, MANIFEST, MANIFEST_REL, V, cleanup, finding, git, lens, lensRepo, ok, put, recorded } from "./_m_be0bd0_fixture";
import { GATE, gitWhen, gitWithoutBranch, hook, transcript } from "./_m_be0bd0_hook_fixture";

cleanup();
const T = 180_000;
const FOLDER = ".dpt/ledger/best-practices-lens";
const SECOND = "has no type";
const PASSES = { code: 0, out: "", err: "" };

const nameOf = (root: string): string => {
  const names = readdirSync(join(root, FOLDER)).filter((name) => name.endsWith(".json"));
  expect(names).toHaveLength(1);
  return names[0]!;
};
function edit(root: string, change: (file: any) => void): void {
  const path = join(root, FOLDER, nameOf(root));
  const file = JSON.parse(readFileSync(path, "utf8"));
  change(file);
  writeFileSync(path, JSON.stringify(file, null, 2));
}
/** The same change to the first finding of the running and of the finished record. */
const first = (change: (f: any) => void) => (file: any) => {
  for (const part of [file.running, file.finished]) change(part.findings[0]);
};
function commit(root: string, env: Record<string, string> = {}, evidence = transcript(root)) {
  git(root, "add", "-A");
  return hook(GATE, root, "git commit -m x", evidence, undefined, env);
}
/** What the user and the model are shown, whichever way the hook ends. */
function answer(r: { code: number; out: string; err: string }, root: string) {
  const json = r.out === "" ? null : JSON.parse(r.out);
  const reminds = (text: string) =>
    text.split("\n").filter((line) => line.startsWith("Reminder: ") && line.includes(nameOf(root)) && /delete/i.test(line) && line.includes("`record`")).length;
  return {
    code: r.code,
    err: reminds(r.err),
    user: json === null ? 0 : reminds(json.systemMessage),
    model: json === null ? 0 : reminds(json.hookSpecificOutput.additionalContext),
  };
}
const REMINDED = { code: 1, err: 1, user: 1, model: 1 };
const REFUSED = { code: 2, err: 1, user: 0, model: 0 };

/** A finished record whose first finding is closed; with `open`, a second one is open. */
function finished(verdict: string[], open: boolean): { root: string; closed: string; open: string } {
  const root = lensRepo();
  const ids = recorded(root, open ? [finding(), finding({ what: SECOND })] : [finding()]);
  if (verdict[0] === "fixed") put(root, APP, V(9));
  ok(root, ["verdict", ids[0]!, ...verdict]);
  ok(root, ["finish"]);
  return { root, closed: ids[0]!, open: ids[1] ?? "" };
}
const CLAIM = ["claim-false", "No."];

/** Damage beside which every other finding can be read. */
const PARTLY: [string, string[], (file: any) => void][] = [
  ["an id that does not fit its finding", CLAIM, first((f) => (f.id = "f-000000000000"))],
  ["an empty digest on a finding marked `fixed`", ["fixed"], first((f) => (f.digest = ""))],
  ["a cut digest on a finding marked `fixed`", ["fixed"], first((f) => (f.digest = f.digest.slice(0, 20)))],
  ["a missing digest on a finding marked `fixed`", ["fixed"], first((f) => delete f.digest)],
  ["a verdict with a blank text", CLAIM, first((f) => (f.verdict.text = " "))],
  ["a finding that is no object", CLAIM, (file) => { file.running.findings[0] = file.finished.findings[0] = 7; }],
  ["a list of reopened findings that holds a number", CLAIM, (file) => (file.finished.reopened = [1])],
  ["a document finding without its path", CLAIM, (file) => file.finished.documentFindings.push({ id: "not-read:x", document: "x", what: "x" })],
  ["a document without its digest", CLAIM, (file) => delete file.finished.documents["api-rules"].digest],
  ["a running record that is gone", CLAIM, (file) => delete file.running],
];

describe("a record that is damaged in part", () => {
  test.each(PARTLY)("%s: with nothing open, the commit goes on with one reminder", (_name, verdict, damage) => {
    const { root } = finished(verdict, false);
    expect(commit(root)).toEqual(PASSES);
    edit(root, damage);
    expect(answer(commit(root), root)).toEqual(REMINDED);
  }, T);

  test.each(PARTLY)("%s: an open finding beside it refuses, and the reminder is shown with the refusal", (_name, verdict, damage) => {
    const { root, open } = finished(verdict, true);
    edit(root, damage);
    const r = commit(root);
    expect(answer(r, root)).toEqual(REFUSED);
    expect(r.err).toContain(`- ${open} `);
  }, T);

  test("an open finding about a document refuses, also when the document's own entry is damaged", () => {
    for (const damage of [(entry: any) => delete entry.digest, (entry: any) => (entry.state = 7)]) {
      const root = lensRepo();
      recorded(root, [], "not read");
      ok(root, ["finish"]);
      expect([commit(root).code, commit(root).err.includes("not-read:api-rules")]).toEqual([2, true]);
      edit(root, (file) => damage(file.finished.documents["api-rules"]));
      const r = commit(root);
      expect(answer(r, root)).toEqual(REFUSED);
      expect(r.err).toContain("- not-read:api-rules ");
    }
  }, T);

  test("a damaged entry of a document that was read opens nothing", () => {
    const { root } = finished(CLAIM, false);
    edit(root, (file) => (file.finished.documents["api-rules"] = 7));
    const r = commit(root);
    expect(answer(r, root)).toEqual(REMINDED);
    expect(r.err).not.toContain("not-read:");
  }, T);

  test("an open finding refuses when the digests are damaged and git cannot name the changed files", () => {
    const { root, open } = finished(CLAIM, true);
    edit(root, (file) => (file.finished.digests = null));
    const evidence = transcript(root);
    git(root, "add", "-A");
    const r = commit(root, gitWhen("*diff*--name-only*", "kill -9 $$"), evidence);
    expect(answer(r, root)).toEqual(REFUSED);
    expect(r.err).toContain(`- ${open} `);
  }, T);

  test("an open finding whose id does not fit still refuses", () => {
    const root = lensRepo();
    recorded(root);
    ok(root, ["finish"]);
    // Alone, and with another damage beside it.
    for (const damage of [first((f) => (f.id = "f-000000000000")), (file: any) => (file.finished.reopened = [1])]) {
      edit(root, damage);
      const r = commit(root);
      expect(answer(r, root)).toEqual(REFUSED);
      expect(r.err).toContain("- f-000000000000 ");
    }
  }, T);

  test("damage in a record that was never finished gets the reminder too", () => {
    const root = lensRepo();
    recorded(root);
    expect(commit(root)).toEqual(PASSES);
    edit(root, (file) => (file.running.findings[0].id = "f-000000000000"));
    expect(answer(commit(root), root)).toEqual(REMINDED);
  }, T);

  test("without gate evidence the commit is refused, and the reminder is shown", () => {
    const { root } = finished(CLAIM, false);
    edit(root, first((f) => (f.id = "f-000000000000")));
    expect(answer(commit(root, {}, transcript()), root)).toEqual(REFUSED);
  }, T);
});

describe("the entries of the documents are gone", () => {
  /** How the finished record loses the entry of `api-rules`. */
  const GONE: [string, (finished: any) => void][] = [
    ["no `documents`", (finished) => delete finished.documents],
    ["`documents` that is a list", (finished) => (finished.documents = [])],
    ["`documents` that is null", (finished) => (finished.documents = null)],
    ["empty `documents`", (finished) => (finished.documents = {})],
    ["only that entry gone", (finished) => (finished.documents = { other: finished.documents["api-rules"] ?? { state: "read", digest: "" } })],
  ];
  const withDocument = (prepare: (root: string) => void, state?: string): string => {
    const root = lensRepo();
    prepare(root);
    recorded(root, [], state);
    ok(root, ["finish"]);
    return root;
  };

  test.each(GONE)("%s: an open `not-read:` finding refuses, with the reminder", (_name, lose) => {
    const root = withDocument(() => {}, "not read");
    const whole = commit(root);
    // `finish` wrote the entry, so the whole record is not taken for a damaged one.
    expect([whole.code, whole.err.includes("- not-read:api-rules "), whole.err.includes("Reminder: ")]).toEqual([2, true, false]);
    edit(root, (file) => lose(file.finished));
    const r = commit(root);
    expect(answer(r, root)).toEqual(REFUSED);
    expect(r.err).toContain("- not-read:api-rules ");
    // The report and the commands do not take the record for a whole one either.
    const again = lens(root, ["finish"]);
    expect([again.code, again.err.includes("finding `not-read:api-rules` of the finished record: its document has no entry")]).toEqual([1, true]);
    // The finding is whole, so nobody is told to repair it.
    expect(again.err).toContain("Remedy: delete the file (its recorded findings are lost), then run `record` again.");
    expect(again.err).not.toContain("repair");
  }, T);

  test.each(GONE)("%s: an open `refused:` or `changed:` finding refuses", (_name, lose) => {
    const kinds: [string, (root: string) => void][] = [
      ["refused:", (root) => put(root, MANIFEST_REL, `${MANIFEST}    sha256: ${"0".repeat(64)}\n`)],
      ["changed:", (root) => put(root, DOC_REL, `${DOCUMENT}One more line of the rules.\n`)],
    ];
    for (const [kind, prepare] of kinds) {
      const root = withDocument(prepare);
      const whole = commit(root);
      expect([kind, whole.code, whole.err.includes(`- ${kind}api-rules `), whole.err.includes("Reminder: ")]).toEqual([kind, 2, true, false]);
      edit(root, (file) => lose(file.finished));
      const r = commit(root);
      expect([kind, r.code, r.err.includes(`- ${kind}api-rules `)]).toEqual([kind, 2, true]);
    }
  }, T);
});

describe("a record that cannot be read at all", () => {
  test.each([
    ["no JSON", "{ not json"],
    ["an empty file", ""],
    ["JSON that is no record", "[]"],
  ])("%s: the commit goes on with one reminder", (_name, text) => {
    const { root } = finished(CLAIM, false);
    writeFileSync(join(root, FOLDER, nameOf(root)), text);
    const r = commit(root);
    expect(answer(r, root)).toEqual(REMINDED);
    expect(r.err).not.toContain("it cannot be read");
  }, T);

  test("a file without the right to read it: the same", () => {
    const { root } = finished(CLAIM, false);
    const path = join(root, FOLDER, nameOf(root));
    const evidence = transcript(root);
    chmodSync(path, 0o000);
    try {
      expect(answer(commit(root, {}, evidence), root)).toEqual(REMINDED);
    } finally {
      chmodSync(path, 0o644);
    }
  }, T);

  test("the way out works: without the file the commit passes in silence, and `record` starts a new one", () => {
    const { root } = finished(CLAIM, false);
    const path = join(root, FOLDER, nameOf(root));
    writeFileSync(path, "{ not json");
    rmSync(path);
    expect(commit(root)).toEqual(PASSES);
    expect(recorded(root)).toHaveLength(1);
  }, T);
});

describe("which record is looked at", () => {
  test("the damaged record of another branch says nothing", () => {
    const { root } = finished(CLAIM, false);
    edit(root, first((f) => (f.id = "f-000000000000")));
    git(root, "switch", "-q", "-c", "feat/other");
    expect(commit(root)).toEqual(PASSES);
  }, T);

  test("when git cannot name the branch, an open finding beside a damaged one refuses as well", () => {
    const { root, open } = finished(CLAIM, true);
    edit(root, first((f) => (f.verdict.text = " ")));
    git(root, "add", "-A");
    const r = commit(root, gitWithoutBranch("kill -9 $$"));
    expect(answer(r, root)).toEqual(REFUSED);
    expect(r.err).toContain(`- ${open} `);
  }, T);
});
