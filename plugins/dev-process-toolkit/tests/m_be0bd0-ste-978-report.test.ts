// STE-978 — the report: /implement's path and /deliver's path.

import { describe, expect, test } from "bun:test";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  APP, DOC_REL, DOCUMENT, MANIFEST, MANIFEST_REL, NO_RECORD, NO_ROOT_NOTE, PLUGIN, V,
  cleanup, deliverVerdict, implementReport, lens, lensOnly, lensRepo, ok, put, recorded, repo,
} from "./_m_be0bd0_fixture";

cleanup();
const T = 60_000;

/** Both paths on one project state; returns each path's lens reasons. */
function both(root: string): [string[], string[]] {
  const mine = implementReport(root, { required: [], projectRoot: root });
  const theirs = deliverVerdict(root, "implement", { required: [], projectRoot: root });
  if (lensOnly(mine.reasons).length > 0) expect([mine.ok, theirs.ok]).toEqual([false, false]);
  return [lensOnly(mine.reasons), lensOnly(theirs.reasons)];
}

describe("AC-STE-978.11 the report shows the lens", () => {
  test("a document applies and no record", () => {
    expect(both(lensRepo())).toEqual([[NO_RECORD], [NO_RECORD]]);
  }, T);

  test("a record that was never finished is no record", () => {
    const root = lensRepo();
    recorded(root, []);
    expect(both(root)).toEqual([[NO_RECORD], [NO_RECORD]]);
  }, T);

  test("an open finding is a reason, never a note; a finished clean record gives none", () => {
    const root = lensRepo();
    const [id] = recorded(root);
    ok(root, ["finish"]);
    const open = `lens: open finding ${id} api-rules ${APP}:1 — returns a bare string`;
    expect(both(root)).toEqual([[open], [open]]);
    const report = implementReport(root, { required: [], projectRoot: root });
    expect(JSON.stringify([report.lines, report.notes ?? []])).not.toContain(id!);
    ok(root, ["verdict", id!, "claim-false", "It returns a Result."]);
    ok(root, ["finish"]);
    expect(both(root)).toEqual([[], []]);
    expect(implementReport(root, { required: [], projectRoot: root }).ok).toBe(true);
  }, T);

  test("a finished document finding stops counting once its rule no longer raises it", () => {
    const root = lensRepo();
    put(root, DOC_REL, `${DOCUMENT}One more line of the rules.\n`);
    recorded(root, []);
    ok(root, ["finish"]);
    for (const reasons of both(root)) {
      expect(reasons).toHaveLength(1);
      expect(reasons[0]).toStartWith("lens: open finding changed:api-rules ");
    }
    put(root, DOC_REL, DOCUMENT);
    expect(both(root)).toEqual([[], []]);
  }, T);

  const GONE: [string, string, (root: string) => void][] = [
    ["deleted", "refused:", (root) => rmSync(join(root, DOC_REL))],
    ["given a wrong digest", "refused:", (root) => put(root, MANIFEST_REL, `${MANIFEST}    sha256: ${"0".repeat(64)}\n`)],
    ["taken out of scope", "changed:", (root) => put(root, MANIFEST_REL, MANIFEST.replace("src/**", "lib/**"))],
  ];
  test.each(GONE)("an unread document that is then %s stays a reason", (_name, now, change) => {
    const root = lensRepo();
    recorded(root, [], "not read");
    ok(root, ["finish"]);
    for (const reasons of both(root)) expect(reasons[0]).toStartWith("lens: open finding not-read:api-rules ");
    change(root);
    for (const reasons of both(root)) expect(reasons.join("\n")).toContain(`lens: open finding ${now}api-rules `);
  }, T);

  test("a record or a verdict after finish needs another finish", () => {
    const root = lensRepo();
    recorded(root, []);
    ok(root, ["finish"]);
    recorded(root, []);
    expect(both(root)).toEqual([[], []]);
    const NOT_FINISHED = "lens: the last record is not finished, run `finish` again";
    const [id] = recorded(root);
    expect(both(root)).toEqual([[NOT_FINISHED], [NOT_FINISHED]]);
    ok(root, ["finish"]);
    ok(root, ["verdict", id!, "claim-false", "It returns a Result."]);
    for (const reasons of both(root)) {
      expect(reasons).toHaveLength(2);
      expect(reasons).toContain(NOT_FINISHED);
    }
    ok(root, ["finish"]);
    expect(both(root)).toEqual([[], []]);
    // The same verdict again, or one that is refused, changes nothing.
    ok(root, ["verdict", id!, "claim-false", "It returns a Result."]);
    expect(lens(root, ["verdict", id!, "not-a-violation", "The spec chose it."]).code).toBe(1);
    expect(both(root)).toEqual([[], []]);
  }, T);

  test("a value handed in by the caller decides nothing", () => {
    const root = lensRepo();
    const given = (lensRequired: boolean) => ({ required: [], projectRoot: root, lensRequired });
    expect(lensOnly(implementReport(root, given(false)).reasons)).toEqual([NO_RECORD]);
    expect(lensOnly(deliverVerdict(root, "implement", given(false)).reasons)).toEqual([NO_RECORD]);
    expect(lensOnly(deliverVerdict(root, "pr", given(true)).reasons)).toEqual([]);
  }, T);

  test("a manifest where no document applies is ok", () => {
    const root = lensRepo({ files: { [MANIFEST_REL]: MANIFEST.replace("src/**", "lib/**") } });
    expect(both(root)).toEqual([[], []]);
  }, T);

  test("an unreadable manifest of today names the file", () => {
    const root = lensRepo();
    put(root, MANIFEST_REL, "best_practices: [\n");
    for (const reasons of both(root)) {
      expect(reasons).toHaveLength(1);
      expect(reasons[0]).toStartWith("lens: specs/best-practices.yaml cannot be read: ");
    }
  }, T);

  test.each(["ship-milestone", "pr", "work", "spec-write"])("a %s report gets none", (stage) => {
    const root = lensRepo();
    const v = deliverVerdict(root, stage, { required: [], projectRoot: root });
    expect(lensOnly(v.reasons)).toEqual([]);
    expect(v.notes ?? []).toEqual([]);
    expect(lensOnly(deliverVerdict(root, "implement", { required: [], projectRoot: root }).reasons)).toEqual([NO_RECORD]);
  }, T);

  test("/implement without a root asks the checkout of the current directory", () => {
    const root = lensRepo();
    put(root, "src/deep/x.ts", V(1));
    const report = implementReport(join(root, "src/deep"), { required: [] });
    expect(report.reasons).toEqual([NO_RECORD]);
    expect(report.ok).toBe(false);
  }, T);

  test("an implement report graded without a root gets the note, not a reason", () => {
    const root = lensRepo();
    const v = deliverVerdict(root, "implement", { required: [] });
    expect(v.notes).toEqual([NO_ROOT_NOTE]);
    expect(lensOnly(v.reasons)).toEqual([]);
    expect(deliverVerdict(root, "implement", { required: [], projectRoot: root }).notes ?? []).toEqual([]);
  }, T);

  test("a shape-only verdict gets no note: it says so itself", () => {
    const v = deliverVerdict(lensRepo(), "implement", null);
    expect(v.graded).toBe("shape-only");
    expect("notes" in v).toBe(false);
  }, T);

  test("the /deliver skill says which project root to pass", () => {
    const text = readFileSync(join(PLUGIN, "skills", "deliver", "SKILL.md"), "utf8");
    expect(text).toMatch(/project root of the checkout the worker used/);
  });

  test("the notes follow the rows, one line each, and the rows never change", () => {
    const root = lensRepo();
    recorded(root, []);
    ok(root, ["finish"]);
    const before = implementReport(root, { required: [], projectRoot: root });
    put(root, APP, V(9));
    const after = implementReport(root, { required: [], projectRoot: root });
    expect(after.ok).toBe(true);
    expect(after.notes).toEqual(["1 files changed after the lens"]);
    expect(after.lines).toEqual([...before.lines, "- 1 files changed after the lens"]);
  }, T);
});

describe("AC-STE-978.14 no manifest leaves the evidence section as it was", () => {
  test.each([{}, { [MANIFEST_REL]: "best_practices: []\n" }] as Record<string, string>[])("%p", (manifest) => {
    const root = repo({ files: { [APP]: V(1), ...manifest } });
    put(root, APP, V(2));
    const report = implementReport(root, { required: [], projectRoot: root });
    expect(report.lines).toEqual(["## Verification evidence", ...report.rows]);
    expect("notes" in report).toBe(false);
    expect(lensOnly(report.reasons)).toEqual([]);
    // The control: the same call with a manifest that applies is refused.
    expect(implementReport(root, { required: [], projectRoot: lensRepo() }).reasons).toEqual([NO_RECORD]);
  }, T);
});
