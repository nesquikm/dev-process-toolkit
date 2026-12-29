// AC-STE-978.15 — each mutation turns its observation false; the unchanged copy
// (the control) keeps it true.

import { describe, expect, test } from "bun:test";
import {
  APP, DOC_REL, DOCUMENT, LENS_BASE, NO_RECORD, NO_ROOT_NOTE, QUOTE, V,
  assign, cleanup, commit, deliverVerdict, finding, git, implementReport, lens, lensRepo, mutatedSrc,
  newDocRepo, ok, put, recorded, repo,
} from "./_m_be0bd0_fixture";

cleanup();
const T = 120_000;
const WEAK = DOCUMENT.replace(QUOTE, "Every handler may return anything.");
const SPEC_SENTENCE = "The design chooses a plain string here.";

type Holds = (src: string) => boolean;
type Leg = [name: string, file: string, mark: string, value: string, holds: Holds];

const one = (root: string, src: string) => recorded(root, [finding()], "read", src)[0]!;
const LENS = "best_practices_lens.ts";

const LEGS: Leg[] = [
  ["drop untracked files", LENS, "untracked", "[]", (src) => {
    const root = repo({ files: LENS_BASE });
    put(root, "src/a/new.ts", V(1));
    return ok(root, ["files"], src).includes("changed: src/a/new.ts");
  }],
  ["a second record drops a finding", LENS, "keep-findings", "[]", (src) => {
    const root = lensRepo();
    const id = one(root, src);
    recorded(root, [], "read", src);
    return ok(root, ["finish"], src).includes(`${id} open`);
  }],
  ["ignore the digest at finish", LENS, "digest-at-finish", "true", (src) => {
    const root = newDocRepo();
    recorded(root, [], "read", src);
    put(root, DOC_REL, `${DOCUMENT}One more line of the rules.\n`);
    return ok(root, ["finish"], src).includes("not-read:api-rules open");
  }],
  ["accept an unknown verdict", LENS, "verdict-word", "true", (src) => {
    const root = lensRepo();
    return lens(root, ["verdict", one(root, src), "not-a-violation", "The spec chose it."], src).code === 1;
  }],
  ["accept a quote from another file", LENS, "exception-quote", "null", (src) => {
    const root = lensRepo({ files: { "specs/technical-spec.md": `${SPEC_SENTENCE}\n` } });
    return lens(root, ["verdict", one(root, src), "rule-exception", SPEC_SENTENCE], src).code === 1;
  }],
  ["treat a missing verdict as closed", LENS, "missing-verdict", '"fixed"', (src) => {
    const root = lensRepo();
    one(root, src);
    put(root, APP, V(3));
    return ok(root, ["finish"], src).includes("open: 1,");
  }],
  ["check fixed only at verdict", LENS, "fixed-at-finish", "true", (src) => {
    const root = lensRepo();
    const id = one(root, src);
    put(root, APP, V(3));
    ok(root, ["verdict", id, "fixed"], src);
    put(root, APP, V(2));
    return ok(root, ["finish"], src).includes("open: 1,");
  }],
  ["check rule-exception only at verdict", LENS, "exception-at-finish", "null", (src) => {
    const root = lensRepo();
    const id = one(root, src);
    put(root, DOC_REL, `${DOCUMENT}\nOld handlers may return a plain string.\n`);
    ok(root, ["verdict", id, "rule-exception", "Old handlers may return a plain string."], src);
    put(root, DOC_REL, DOCUMENT);
    return ok(root, ["finish"], src).includes("open: 1,");
  }],
  ["skip the comparison with the base", LENS, "base-documents", "[]", (src) => {
    const root = lensRepo();
    put(root, DOC_REL, WEAK);
    return ok(root, ["files"], src).includes("changed:api-rules");
  }],
  ["take origin/HEAD when it names the checked-out branch", "best_practices_base.ts", "origin-head", "false", (src) => {
    const root = repo({ files: LENS_BASE });
    git(root, "checkout", "-q", "-b", "work");
    commit(root, { [DOC_REL]: WEAK, [APP]: V(2) });
    git(root, "push", "-q", "origin", "work");
    git(root, "remote", "set-head", "origin", "work");
    return ok(root, ["files"], src).includes("changed:api-rules");
  }],
  ["accept --base when a base was found", LENS, "given-base", "false", (src) =>
    lens(lensRepo(), ["files", "--base", "main"], src).code === 1],
  ["lensRequired false for /implement", "implement_report_evidence.ts", "lens-implement", "false", (src) => {
    const root = lensRepo();
    return implementReport(root, { required: [], projectRoot: root }, src).reasons.includes(NO_RECORD);
  }],
  ["lensRequired false for /deliver", "deliver_stage_capture.ts", "lens-deliver", "false", (src) => {
    const root = lensRepo();
    return deliverVerdict(root, "implement", { required: [], projectRoot: root }, src).reasons.includes(NO_RECORD);
  }],
  ["drop the fallback to the current directory", "implement_report_evidence.ts", "lens-cwd", "null", (src) =>
    implementReport(lensRepo(), { required: [] }, src).reasons.includes(NO_RECORD)],
  ["drop the note for a missing root", "deliver_stage_capture.ts", "lens-no-root", "false", (src) =>
    (deliverVerdict(lensRepo(), "implement", { required: [] }, src).notes ?? []).includes(NO_ROOT_NOTE)],
];

describe("AC-STE-978.15 mutations", () => {
  test.each(LEGS)("%s", (_name, file, mark, value, holds) => {
    const marked = (l: string) => l.trimEnd().endsWith(`// mutation: ${mark}`);
    expect(holds(mutatedSrc(file, marked, null))).toBe(true);
    expect(holds(mutatedSrc(file, marked, assign(value)))).toBe(false);
  }, T);

  // AC-STE-978.7: a base that is HEAD on the unpushed trunk, as resolveTrunkSha gives.
  test("take the base from the local trunk", () => {
    const find = (l: string) => l.includes('["merge-base", "HEAD", ref]');
    const holds: Holds = (src) => {
      const root = lensRepo();
      commit(root, { [DOC_REL]: WEAK });
      return ok(root, ["files"], src).includes("changed:api-rules");
    };
    expect(holds(mutatedSrc("best_practices_base.ts", find, null))).toBe(true);
    expect(holds(mutatedSrc("best_practices_base.ts", find, (l) => l.replace('"HEAD", ref]', '"HEAD", "main"]')))).toBe(false);
  }, T);
});
