// STE-978 — The best-practices lens: which files a change touched, compared
// with its base, and which documents apply to them.
//
// Usage:
//   bun best_practices_lens.ts files [--base <ref>] [--root <dir>]
//   bun best_practices_lens.ts record <file.json> [--root <dir>]
//   bun best_practices_lens.ts verdict <finding id> <word> [<text>] [--root <dir>]
//   bun best_practices_lens.ts ask <document> [--root <dir>]
//   bun best_practices_lens.ts confirm <document> [--root <dir>]
//   bun best_practices_lens.ts finish [--fr <FR id>] [--root <dir>]
//
// Exit 0 done, 1 refusal, 2 usage.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { fileAtBase, formatBaseLine, GitFailure, headBranch, projectRootOf, readFileAtBase, resolveBestPracticesBase, trunkRef, type BestPracticesBase } from "./best_practices_base";
import { operatorApproval, receiptsOfKind, storeReceipt } from "./best_practices_consent";
import { runLocalGit } from "./local_git_limit";
import { withLock } from "./process_lock";
import { findFrName } from "./best_practices_fr";
import { oneLine } from "./best_practices_lens_gate";
import { BestPracticesDeparturesShapeError, departureCovers, designNote, FR_ID, listDepartures, LOCAL_PATH, quoteProblem, type DepartureRow } from "./best_practices_departure";
import {
  BestPracticesManifestShapeError,
  formatSelectedDocument,
  parseManifestText,
  readManifest,
  selectDocuments,
  selectEntriesForChangedFiles,
  sha256Hex,
  type BestPracticesEntry,
  type BestPracticesManifest,
  type SelectedDocument,
} from "./best_practices_manifest";
import { dptRoot, lensRecordPath } from "./dpt_paths";
import type { AskedQuestion } from "./operator_answer";
import { ensureDptGitignore } from "./setup/dpt_gitignore";

const USAGE = [
  "usage: bun best_practices_lens.ts files [--base <ref>] [--root <dir>]",
  "       bun best_practices_lens.ts record <file.json> [--root <dir>]",
  "       bun best_practices_lens.ts verdict <finding id> <word> [<text>] [--root <dir>]",
  "       bun best_practices_lens.ts ask <document> [--root <dir>]",
  "       bun best_practices_lens.ts confirm <document> [--root <dir>]",
  "       bun best_practices_lens.ts finish [--fr <FR id>] [--root <dir>]",
].join("\n");

const NO_MANIFEST = "no-manifest: specs/best-practices.yaml has no entries";
const CHANGE_KIND = "best-practices-change";

type DocumentState = "read" | "not read";

interface Finding {
  document: string;
  quote: string;
  file: string;
  line: number;
  what: string;
}

interface StoredFinding extends Finding {
  id: string;
  /** The digest of `file` at `record`; null when there were no bytes to read. */
  digest: string | null;
  /** Absent means open. */
  verdict?: { word: string; text?: string };
}

interface LensRecord {
  documents: Record<string, { state: DocumentState; digest: string }>;
  findings: StoredFinding[];
}

/** A finding nobody files: worked out from the documents as they are now. */
interface DocumentFinding {
  id: string;
  document: string;
  path: string;
  what: string;
}

/** A document of the base that no longer holds. Only the operator's yes closes it. */
interface WeakenedDocument extends DocumentFinding {
  /** Computed from the document at the base and now, so another change has another id. */
  change: string;
  digest: string;
  /** What happened to it, for the question. */
  how: string;
  /** How the operator confirmed exactly this change; null when nobody did. */
  confirmed: string | null;
}

interface FinishedRecord extends LensRecord {
  documentFindings: DocumentFinding[];
  /** The digests of the changed files and of the documents at `finish`, by path. */
  digests: Record<string, string | null>;
  /** The ids of the findings whose verdict no longer held at `finish`. Absent in a record of an older version. */
  reopened?: string[];
}

interface LensFile {
  running: LensRecord;
  /** The last finished copy of the running record. */
  finished: FinishedRecord | null;
  /** Only a hash of it is in the file's name. Absent in a record of an older version. */
  branch?: string;
  /** What `files --base <ref>` accepted; it counts only while no base is found. */
  givenBase?: BestPracticesBase;
}

/** The base in use, and whether the operator had to give it. */
type LensBase = BestPracticesBase & { given?: boolean };

class LensRefusal extends Error {
  constructor(
    readonly reason: string,
    readonly remedy: string,
    context: string,
  ) {
    super(`Refusing: ${reason}\nRemedy: ${remedy}\nContext: ${context}`);
    this.name = "LensRefusal";
  }
}

const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** An error as one line for the report, without the project's path. */
function reasonLine(root: string, err: unknown): string {
  const text = err instanceof LensRefusal ? `${err.reason} Remedy: ${err.remedy}` : errorMessage(err);
  return collapse(text).replaceAll(`${resolve(root)}/`, "");
}

/** One git call in `root`. A git that gave no exit code of its own throws. */
function runGit(root: string, args: string[]) {
  const r = runLocalGit(["-C", root, ...args]);
  if (!r.ok && r.exitCode === null) throw new GitFailure(args[0]!, r);
  return r;
}

/** The NUL-separated paths a git command prints, so no path is ever quoted. */
function gitPaths(root: string, args: string[]): string[] {
  const r = runGit(root, [...args, "-z"]);
  if (!r.ok) throw new GitFailure(args[0]!, r);
  return r.stdout.toString().split("\0").filter(Boolean);
}

/**
 * Everything that differs from the base (committed, staged, unstaged; a rename
 * under both names) plus untracked files that are not ignored.
 */
function changedFiles(root: string, base: BestPracticesBase): string[] {
  const diff = ["diff", "--name-only", "--no-renames", "--relative"];
  const untracked = gitPaths(root, ["ls-files", "--others", "--exclude-standard"]); // mutation: untracked
  const tracked = [...gitPaths(root, [...diff, base.sha]), ...gitPaths(root, [...diff, "--cached", base.sha])];
  return [...new Set([...tracked, ...untracked])].sort();
}

/** The manifest at the base; a broken one counts as no entries, and a note says so. */
function manifestAtBase(root: string, base: BestPracticesBase): { manifest: BestPracticesManifest; notes: string[] } {
  const text = readFileAtBase(root, base, "specs/best-practices.yaml");
  const none = { best_practices: [] };
  if (text === null) return { manifest: none, notes: [] };
  try {
    return { manifest: parseManifestText(text), notes: [] };
  } catch {
    const note = "note: specs/best-practices.yaml is broken at the base, so it counts as having no entries there";
    return { manifest: none, notes: [note] };
  }
}

/** A given base as it is used: its line says how it was chosen. */
function asGiven({ sha, ref }: BestPracticesBase): LensBase {
  return { sha, ref: `given by --base ${ref}`, given: true };
}

/**
 * The base every verb and function of this module works with: the one found,
 * else the one `--base` gave (now, or earlier on this branch); null when neither.
 */
function lensBase(root: string, given?: BestPracticesBase): LensBase | null {
  const found = resolveBestPracticesBase(root);
  if (found !== null) return found;
  // Only the given base is read here, also for the commit hook: the loose check is enough.
  const fallback = given ?? readLensFile(root, recordPath(root), true)?.givenBase;
  return fallback ? asGiven(fallback) : null;
}

/** The base `--base <ref>` gives: the merge base of HEAD and that ref. */
function acceptBase(root: string, ref: string): BestPracticesBase {
  const refuse = (reason: string, remedy: string): never => {
    throw new LensRefusal(reason, remedy, "mode=best-practices-lens, verb=files");
  };
  const refused = resolveBestPracticesBase(root) !== null; // mutation: given-base
  if (refused) refuse("`--base` is accepted only when no base is found, and one is.", "run `files` without `--base`.");
  const named = "name the branch your work started from.";
  if (ref.startsWith("-")) refuse(`\`${ref}\` is shaped like an option, not a ref.`, named);
  const git = (...args: string[]) => {
    const r = runGit(root, args);
    return r.exitCode === 0 ? r.stdout.toString().trim() : "";
  };
  const commit = git("rev-parse", "--verify", "-q", `${ref}^{commit}`);
  if (commit === "") refuse(`\`${ref}\` is not a known ref.`, named);
  const sha = git("merge-base", "HEAD", commit);
  if (sha === "") refuse(`\`${ref}\` has no commit in common with HEAD.`, named);
  return { sha, ref };
}

/**
 * The base, if any, and its notes when the manifest has no entry today nor at
 * the base; null when either has one. No changed file is listed.
 */
function withoutManifest(root: string, given?: BestPracticesBase): { base: LensBase | null; notes: string[] } | null {
  if (readManifest(join(root, "specs")).best_practices.length > 0) return null;
  const base = lensBase(root, given);
  if (base === null) return { base, notes: [] };
  const { manifest, notes } = manifestAtBase(root, base);
  return manifest.best_practices.length > 0 ? null : { base, notes };
}

/** Line endings only: a checkout with CRLF holds the same document. */
const toLf = (text: string): string => text.replaceAll("\r\n", "\n");

/**
 * The documents the base selects for these files whose content, as it was at
 * the base, no document selected now has.
 */
function weakenedDocuments(
  root: string,
  base: BestPracticesBase,
  atBase: readonly BestPracticesEntry[],
  selected: readonly SelectedDocument[],
): WeakenedDocument[] {
  const now = new Set(
    selected.flatMap((doc) => ("refused" in doc ? [] : [toLf(readFileSync(join(root, doc.entry.path), "utf8"))])),
  );
  const gone = atBase.flatMap(({ name, path, scope }) => {
    const text = readFileAtBase(root, base, path);
    return text === null || now.has(toLf(text)) ? [] : [{ name, path, scope, text: toLf(text) }];
  });
  if (gone.length === 0) return [];
  const entries = readManifest(join(root, "specs")).best_practices;
  const confirmations = new Map(receiptsOfKind(root, CHANGE_KIND).map((r) => [r.subject, r.evidence]));
  return gone.map(({ name, path, scope, text }) => {
    const entry = entries.find((e) => e.name === name);
    const today = entry === undefined ? null : textOrNull(join(root, entry.path));
    // Without its scope the entry is selected whatever files changed.
    const [doc] = entry === undefined ? [] : selectDocuments({ best_practices: [{ ...entry, scope: undefined }] }, [], root);
    const refused = doc !== undefined && "refused" in doc ? doc.refused : null;
    // The question and its id say the same thing, so both come from this state.
    const state = { name, before: { path, scope: scope ?? null, text }, now: entry ? { path: entry.path, scope: entry.scope ?? null, text: today, refused } : null };
    const identity = JSON.stringify(state); // mutation: one-text
    const digest = sha256Hex(new TextEncoder().encode(identity));
    const change = `chg-${digest.slice(0, 12)}`;
    const evidence = confirmations.get(change) as { digest?: unknown; approved?: unknown } | null | undefined;
    const same = evidence?.digest === digest; // mutation: confirmed-content
    const what = "the base selects it, and no document selected now has its content of the base";
    const how = howChanged(state);
    return { id: `changed:${name}`, document: name, path, what, change, digest, how, confirmed: same ? String(evidence?.approved) : null };
  });
}

/** A file's text with even line endings; null when it cannot be read. */
function textOrNull(path: string): string | null {
  try {
    return toLf(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

interface ChangeState {
  before: { path: string; scope: string[] | null; text: string };
  /** Null when the document is no longer registered. */
  now: { path: string; scope: string[] | null; text: string | null; refused: string | null } | null;
}

const scopeText = (scope: string[] | null): string => (scope === null ? "every file" : scope.map((glob) => JSON.stringify(glob)).join(", "));

function howChanged({ before, now }: ChangeState): string {
  if (now === null) return "it is no longer registered";
  const parts: string[] = [];
  if (now.path !== before.path) parts.push(`its entry names another file, ${JSON.stringify(now.path)}`);
  if (now.text === null) parts.push(`its file ${JSON.stringify(now.path)} is missing or cannot be read`);
  else if (now.text !== before.text) {
    const [old, text] = [before.text.split("\n"), now.text.split("\n")];
    const without = (from: string[], other: string[]): number => from.filter((line) => !other.includes(line)).length;
    const [gone, added] = [without(old, text), without(text, old)];
    parts.push(gone + added === 0 ? "its lines were reordered or repeated lines removed" : `its text was edited (${gone} lines gone or changed, ${added} lines new)`);
  }
  const rescoped = !isDeepStrictEqual(now.scope, before.scope); // mutation: both-scopes
  if (rescoped) parts.push(`its scope was ${scopeText(before.scope)} and is now ${scopeText(now.scope)}`);
  if (now.text !== null && now.refused !== null) parts.push(`it is refused: ${now.refused}`);
  return parts.join("; ");
}

function changeQuestion({ document, path, change, how }: WeakenedDocument): AskedQuestion {
  return {
    question:
      `The best-practices document ${JSON.stringify(document)} (${JSON.stringify(path)}) applied to this work when it started, ` +
      `and this work changed that: ${how}. Is that change to the rules wanted? Change: ${change}.`,
    header: "Rules change",
    multiSelect: false,
    options: [
      { label: `Confirm ${change}`, description: "The document stays as it is now." },
      { label: "Restore the document", description: "The document and its entry go back to what they were." },
    ],
  };
}

/** `ask` prints the question about one changed document; `confirm` stores the operator's yes to it. */
function confirmChange(verb: "ask" | "confirm", root: string, name: string): string[] {
  const refuse = (reason: string): never => {
    throw new LensRefusal(reason, `run \`ask ${name}\`, ask its question as printed, and run \`confirm ${name}\` after the answer.`, `mode=best-practices-lens, verb=${verb}`);
  };
  if (withoutManifest(root) !== null) return [NO_MANIFEST];
  const found = survey(root).weakened.find((d) => d.document === name);
  if (found === undefined) {
    throw new LensRefusal(`\`${name}\` has no \`changed:\` finding to confirm.`, "run `files` to see the findings.", `mode=best-practices-lens, verb=${verb}`);
  }
  const { change, confirmed } = found;
  if (confirmed !== null) return [`already confirmed as \`${change}\``];
  const question = changeQuestion(found);
  if (verb === "ask") return [JSON.stringify({ questions: [question] }, null, 2)];
  const given = { id: change, question, answersKey: `best_practices_change.${name}`, last: null };
  const { approved, notes } = operatorApproval(root, given, refuse);
  const evidence = { digest: found.digest, document: name, approved };
  storeReceipt(root, { kind: CHANGE_KIND, adapter: null, container: null, subject: change, decision: "confirmed", evidence }, "nothing is confirmed", (reason) => {
    throw new LensRefusal(reason, "make `.dpt/ledger` a folder that can be written, and run the same command again.", "mode=best-practices-lens, verb=confirm");
  });
  return [`confirmed: ${change} (${approved})`, ...notes];
}

/** The refused documents and those `record` stored; any other has nothing recorded about it yet. */
function judgedDocuments(stored: LensRecord["documents"], selected: readonly SelectedDocument[]): SelectedDocument[] {
  return selected.filter((doc) => "refused" in doc || Object.hasOwn(stored, doc.entry.name));
}

type Survey = ReturnType<typeof survey>;

/** The base, the changed files and the documents that apply to them. */
function survey(root: string, given?: BestPracticesBase) {
  const base = lensBase(root, given);
  if (base === null) {
    throw new LensRefusal(
      noBaseSentence(root),
      "do what the sentence above says.",
      `mode=best-practices-lens, root=${root}`,
    );
  }
  const changed = changedFiles(root, base);
  const selected = selectDocuments(readManifest(join(root, "specs")), changed, root);
  const { manifest, notes } = manifestAtBase(root, base);
  const atBase = selectEntriesForChangedFiles(manifest, changed); // mutation: base-documents
  const weakened = weakenedDocuments(root, base, atBase, selected);
  for (const { name, path } of atBase) {
    const found = fileAtBase(root, base, path);
    if (found === null || !("refused" in found)) continue;
    notes.push(`note: ${name} (${path}) cannot be read at the base: ${found.refused}; a change to it is not checked`);
  }
  return { base, changed, selected, atBase, notes, weakened };
}

async function files(root: string, ref?: string): Promise<string[]> {
  const given = ref === undefined ? undefined : acceptBase(root, ref);
  const none = withoutManifest(root, given);
  if (none !== null) {
    return [...none.notes, none.base === null ? NO_MANIFEST : `${NO_MANIFEST}, at the base too`];
  }
  const { base, changed, selected, notes, weakened } = survey(root, given);
  const place = recordPlace(root);
  const keep = () => {
    const before = readLensFile(root, place.path);
    if (given !== undefined) {
      const empty: LensFile = { running: { documents: {}, findings: [] }, finished: null };
      writeLensFile(root, place, { ...(before ?? empty), givenBase: given });
    }
    return before;
  };
  // Only `--base` writes, so only it holds the record.
  const before = given === undefined ? keep() : await holdingRecord(root, place.path, "nothing is recorded", keep);
  const stored = before?.running.documents ?? {};
  // Before `record`, a document without an entry is not yet a finding.
  const judged = judgedDocuments(stored, selected);
  return [
    formatBaseLine(base),
    ...notes,
    ...changed.map((file) => `changed: ${file}`),
    ...selected.map(formatSelectedDocument),
    ...[...documentFindings(stored, judged), ...weakened].map(formatDocumentFinding),
  ];
}

function formatDocumentFinding(d: DocumentFinding & { confirmed?: string | null }): string {
  const confirmed = d.confirmed ? ` — ${howApproved(d.confirmed)}` : "";
  return `${d.id} ${d.confirmed ? "confirmed" : "open"} ${d.document} ${d.path} — ${d.what}${confirmed}`;
}

function howApproved(approved: string): string {
  return approved === "question"
    ? "approved by the operator's answer to a question"
    : "approved by the answers line, not shown to the operator";
}

function formatFinding(f: StoredFinding, word: string): string {
  return `${f.id} ${word} ${f.document} ${f.file}:${f.line}`;
}

function refuseReview(reason: string): never {
  throw new LensRefusal(reason, "correct the review file, then run `record` again.", "mode=best-practices-lens, verb=record");
}

/** True when `value` is an object holding exactly these keys. */
function hasShape(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return Object.keys(value).sort().join() === [...keys].sort().join();
}

function readReview(path: string): { documents: Record<string, unknown>; findings: unknown[] } {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    refuseReview(`the review file cannot be read as JSON: ${errorMessage(err)}`);
  }
  if (
    !hasShape(value, ["documents", "findings"]) ||
    typeof value.documents !== "object" ||
    value.documents === null ||
    Array.isArray(value.documents) ||
    !Array.isArray(value.findings)
  ) {
    refuseReview('the review must be {"documents": {...}, "findings": [...]} and nothing else.');
  }
  return { documents: value.documents as Record<string, unknown>, findings: value.findings };
}

function toFinding(value: unknown, at: number): Finding {
  const name = `finding ${at + 1}`;
  if (!hasShape(value, ["document", "quote", "file", "line", "what"])) {
    refuseReview(`${name} must hold exactly document, quote, file, line and what.`);
  }
  const { document, quote, file, line, what } = value;
  if (typeof document !== "string" || typeof quote !== "string" || typeof file !== "string") {
    refuseReview(`${name}: document, quote and file must be strings.`);
  }
  if (typeof what !== "string" || what.trim() === "") refuseReview(`${name}: \`what\` is blank.`);
  if (LOCAL_PATH.test(what)) refuseReview(`${name}: \`what\` holds an absolute path.`);
  if (typeof line !== "number" || !Number.isSafeInteger(line) || line < 1) {
    refuseReview(`${name}: \`line\` must be a whole number above 0.`);
  }
  return { document, quote, file, line, what };
}

function fileDigest(path: string): string | null {
  try {
    return sha256Hex(readFileSync(path));
  } catch {
    return null;
  }
}

const collapse = (text: string): string => text.replace(/\s+/g, " ").trim();

function findingId({ document, quote, file, what }: Finding): string {
  return `f-${sha256Hex(new TextEncoder().encode(JSON.stringify([document, collapse(quote), file, what]))).slice(0, 12)}`;
}

/** What the record of a detached HEAD has as its branch: all detached states share one record. */
const DETACHED = "(detached)";

/** Throws when git cannot say: an unknown branch is not a detached HEAD. */
const branchOf = (root: string): string => headBranch(root) ?? DETACHED;

/** The record file and the branch it is for, from one look at HEAD, so that the two always agree. */
interface RecordPlace {
  path: string;
  branch: string;
}

function recordPlace(root: string): RecordPlace {
  const branch = branchOf(root);
  return { path: lensRecordPath(root, branch), branch };
}

const recordPath = (root: string): string => recordPlace(root).path;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const hasStrings = (value: Record<string, unknown>, keys: readonly string[]): boolean =>
  keys.every((key) => typeof value[key] === "string");

function isStoredVerdict(value: unknown): boolean {
  if (value === undefined) return true;
  if (!isObject(value) || !VERDICT_WORDS.includes(value.word as string)) return false;
  if (value.word === "open" || value.word === "fixed") return value.text === undefined;
  return typeof value.text === "string" && value.text.trim() !== "";
}

function isStoredFinding(value: unknown): boolean {
  if (!isObject(value) || !hasStrings(value, ["id", "document", "quote", "file", "what"])) return false;
  const digest = value.digest === null || typeof value.digest === "string";
  return digest && Number.isSafeInteger(value.line) && isStoredVerdict(value.verdict);
}

function isStoredDocument(value: unknown): boolean {
  return isObject(value) && (value.state === "read" || value.state === "not read") && typeof value.digest === "string";
}

const isDocumentFinding = (value: unknown): value is DocumentFinding => isObject(value) && hasStrings(value, ["id", "document", "path", "what"]);

/** The stored `not-read:` findings. `finish` writes one only for a document that has an entry. */
function notReadFindings({ documentFindings }: Record<string, unknown>): DocumentFinding[] {
  return Array.isArray(documentFindings) ? documentFindings.filter(isDocumentFinding).filter((d) => d.id.startsWith("not-read:")) : [];
}

/** True for the documents and findings of a running or finished record. */
function isLensRecord(value: unknown): value is Record<string, unknown> {
  if (!isObject(value) || !isObject(value.documents) || !Array.isArray(value.findings)) return false;
  return Object.values(value.documents).every(isStoredDocument) && value.findings.every(isStoredFinding);
}

const isGivenBase = (value: unknown): value is BestPracticesBase => isObject(value) && hasStrings(value, ["sha", "ref"]);

function isLensFile(value: unknown): value is LensFile {
  if (!isObject(value) || !isLensRecord(value.running)) return false;
  const { finished, givenBase, branch } = value;
  if (branch !== undefined && typeof branch !== "string") return false;
  if (givenBase !== undefined && !isGivenBase(givenBase)) return false;
  if (finished === null) return true;
  if (!isLensRecord(finished) || !Array.isArray(finished.documentFindings) || !isObject(finished.digests)) return false;
  const { reopened } = finished;
  if (reopened !== undefined && !(Array.isArray(reopened) && reopened.every((id) => typeof id === "string"))) return false;
  return finished.documentFindings.every(isDocumentFinding);
}

/**
 * What of a damaged record still passes the looser check; null when neither of
 * its two records is there. An open finding must not go with the damage beside
 * it: a document whose entry is damaged, or is gone while a `not-read:` finding
 * names it, stays as not read, and without the digests each finding's file
 * counts as changed.
 */
function readablePart(value: unknown): LensFile | null {
  if (!isObject(value)) return null;
  const list = (items: unknown): unknown[] => (Array.isArray(items) ? items : []);
  const object = (items: unknown): Record<string, unknown> => (isObject(items) ? items : {});
  const part = (record: unknown): FinishedRecord | null => {
    if (!isObject(record)) return null;
    const findings = list(record.findings).filter(isStoredFinding) as StoredFinding[];
    const notRead = { state: "not read", digest: "" };
    const documents = [
      ...notReadFindings(record).map((d) => [d.document, notRead]),
      ...Object.entries(object(record.documents)).map(([name, doc]) => [name, isStoredDocument(doc) ? doc : notRead]),
    ];
    return {
      ...record,
      documents: Object.fromEntries(documents),
      findings,
      documentFindings: list(record.documentFindings).filter(isDocumentFinding),
      digests: isObject(record.digests) ? record.digests : Object.fromEntries(findings.map((f) => [f.file, f.digest])),
      reopened: list(record.reopened).filter((id) => typeof id === "string"),
    } as unknown as FinishedRecord;
  };
  const finished = part(value.finished);
  const running = part(value.running) ?? finished;
  if (running === null) return null;
  const { givenBase, branch } = value;
  return {
    running,
    finished,
    givenBase: isGivenBase(givenBase) ? givenBase : undefined,
    branch: typeof branch === "string" ? branch : undefined,
  };
}

const FINDING_KEYS = ["id", "document", "quote", "file", "line", "what", "digest"];

/** Why `record` and `verdict` could not have written this stored finding; null when they could. */
function findingDamage(value: unknown): string | null {
  if (!isObject(value)) return "it is not an object";
  const { verdict } = value;
  if (!hasShape(value, verdict === undefined ? FINDING_KEYS : [...FINDING_KEYS, "verdict"])) return "a key is missing or extra";
  if (!hasStrings(value, ["id", "document", "quote", "file", "what"]) || !(value.digest === null || typeof value.digest === "string")) {
    return "a value is not a string";
  }
  const { line, what, id } = value as unknown as StoredFinding;
  if (!Number.isSafeInteger(line) || line < 1) return "its `line` is not a whole number above 0";
  if (what.trim() === "") return "its `what` is blank";
  if (value.digest !== null && !/^[0-9a-f]{64}$/.test(value.digest as string)) return "its digest is not a sha256";
  if (verdict !== undefined && !(isStoredVerdict(verdict) && hasShape(verdict, "text" in (verdict as object) ? ["word", "text"] : ["word"]))) {
    return "its verdict is not one `verdict` writes";
  }
  const fits = findingId(value as unknown as StoredFinding);
  return id === fits ? null : `its id does not fit its content; the id that fits is \`${fits}\``;
}

/** The first damaged finding of a record file, by name; null when there is none. */
function damagedFinding(file: unknown): string | null {
  if (!isObject(file)) return null;
  for (const part of ["running", "finished"]) {
    const record = file[part];
    if (!isObject(record)) continue;
    for (const [at, value] of (Array.isArray(record.findings) ? record.findings : []).entries()) {
      const why = findingDamage(value);
      if (why === null) continue;
      const id = isObject(value) && typeof value.id === "string" ? `\`${value.id}\`` : `number ${at + 1}`;
      return `finding ${id} of the ${part} record: ${why}`;
    }
  }
  return null;
}

/** The first `not-read:` finding whose document has no entry, by name. The finding itself is whole, so there is nothing to repair in it. */
function findingWithoutEntry(file: unknown): string | null {
  if (!isObject(file) || !isObject(file.finished)) return null;
  const { documents } = file.finished;
  const without = notReadFindings(file.finished).find((d) => !isObject(documents) || !Object.hasOwn(documents, d.document));
  return without === undefined ? null : `finding \`${without.id}\` of the finished record: its document has no entry`;
}

/** A record file, parsed. `failure` says why that was not possible, and is null when there is no file. */
function parseRecordFile(path: string): { value: unknown } | { failure: string | null } {
  try {
    return { value: JSON.parse(readFileSync(path, "utf8")) };
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException;
    return { failure: code === "ENOENT" ? null : code ?? errorMessage(err) };
  }
}

/**
 * Null when nothing was recorded on this branch yet. A damaged finding is
 * refused, except with `loose`, which checks only the shape of the record.
 */
function readLensFile(root: string, path: string, loose = false): LensFile | null {
  const named = `the record file \`${relative(root, path)}\``;
  const refuse = (reason: string, remedy = "delete the file (its recorded findings are lost), then run `record` again."): never => {
    throw new LensRefusal(
      reason,
      remedy,
      `mode=best-practices-lens, file=${path}`,
    );
  };
  const read = parseRecordFile(path);
  if ("failure" in read) return read.failure === null ? null : refuse(`${named} cannot be read: ${read.failure}.`);
  const { value } = read;
  const damage = loose ? null : damagedFinding(value);
  if (damage !== null) refuse(`${named} does not have the shape of a record: it is damaged at ${damage}.`, "repair that finding in the file, then run the same command again.");
  const without = loose ? null : findingWithoutEntry(value);
  if (without !== null) refuse(`${named} does not have the shape of a record: it is damaged at ${without}.`);
  return isLensFile(value) ? value : refuse(`${named} does not have the shape of a record.`);
}

/**
 * A record file as the commit hook reads it, which never refuses: `file` is what
 * can be used of it, `damage` why it is not whole. Both are null when there is
 * no file.
 */
function readAtCommit(path: string): { file: LensFile | null; damage: string | null } {
  const read = parseRecordFile(path);
  if ("failure" in read) return { file: null, damage: read.failure === null ? null : read.failure };
  const { value } = read;
  const finding = damagedFinding(value) ?? findingWithoutEntry(value);
  const damage = finding !== null ? `it is damaged at ${finding}` : isLensFile(value) ? null : "it does not have the shape of a record";
  return { file: readablePart(value), damage };
}

/** Written beside the file and renamed, so a killed run leaves no half record. */
function writeLensFile(root: string, { path, branch }: RecordPlace, value: LensFile): void {
  ensureDptGitignore(root);
  mkdirSync(dirname(path), { recursive: true });
  const draft = `${path}.${process.pid}.tmp`;
  writeFileSync(draft, `${JSON.stringify({ ...value, branch }, null, 2)}\n`);
  renameSync(draft, path);
}

/** Holds the record from reading it to writing it: two commands at once lose nothing. */
function holdingRecord<T>(root: string, path: string, means: string, work: () => T): Promise<T> {
  return withLock(root, `${path}.lock`, means, work);
}

/** Every check runs before the one write, so a refusal stores nothing. */
async function record(root: string, reviewPath: string): Promise<string[]> {
  const review = readReview(reviewPath);
  if (existsSync(dptRoot(root))) ensureDptGitignore(root); // the review itself may be in there
  const { changed, selected } = survey(root);
  const names = new Set(selected.map((doc) => doc.entry.name));
  for (const name of Object.keys(review.documents)) {
    if (!names.has(name)) refuseReview(`\`${name}\` is not a selected document.`);
  }

  const documents: LensRecord["documents"] = {};
  const texts = new Map<string, string>();
  for (const doc of selected) {
    if ("refused" in doc) continue;
    const { name, path } = doc.entry;
    const state = Object.hasOwn(review.documents, name) ? review.documents[name] : undefined;
    if (state !== "read" && state !== "not read") {
      refuseReview(`the selected document \`${name}\` needs an entry, \`read\` or \`not read\`.`);
    }
    documents[name] = { state, digest: doc.sha256 };
    texts.set(name, readFileSync(join(root, path), "utf8"));
  }

  const filed = new Map<string, StoredFinding>();
  const entries = new Map<string, number>();
  review.findings.forEach((value, at) => {
    const finding = toFinding(value, at);
    const text = texts.get(finding.document);
    if (text === undefined) refuseReview(`finding ${at + 1}: \`${finding.document}\` is not a selected, readable document.`);
    const problem = quoteProblem(text, finding.quote);
    if (problem !== null) refuseReview(`finding ${at + 1}: ${problem}`);
    if (!changed.includes(finding.file)) {
      refuseReview(`finding ${at + 1}: \`${finding.file}\` is not one of the changed files.`);
    }
    const id = findingId(finding);
    const first = entries.get(id);
    if (first !== undefined) {
      refuseReview(
        `finding ${first} and finding ${at + 1} are the same finding: drop the copy, or tell them apart in \`what\`.`,
      );
    }
    entries.set(id, at + 1);
    filed.set(id, { id, ...finding, digest: fileDigest(join(root, finding.file)) });
  });

  const place = recordPlace(root);
  await holdingRecord(root, place.path, "nothing is recorded", () => {
    const before = readLensFile(root, place.path);
    const earlier = before?.running.findings ?? [];
    const kept = earlier.filter((finding) => !filed.has(finding.id)); // mutation: keep-findings
    writeLensFile(root, place, {
      ...before,
      running: { documents, findings: [...kept, ...filed.values()] },
      finished: before?.finished ?? null,
    });
  });
  return [...filed.values()].map((f) => formatFinding(f, "open"));
}

/** What is wrong with the selected documents, given what `record` stored about them. */
function documentFindings(stored: LensRecord["documents"], selected: readonly SelectedDocument[]): DocumentFinding[] {
  return selected.flatMap((doc) => {
    const { name, path } = doc.entry;
    if ("refused" in doc) {
      return [{ id: `refused:${name}`, document: name, path, what: `select refuses it: ${doc.refused}` }];
    }
    const entry = Object.hasOwn(stored, name) ? stored[name] : undefined;
    if (entry === undefined) {
      throw new LensRefusal(
        `the selected document \`${name}\` has no entry in the record.`,
        "run `record` again, then `finish`.",
        "mode=best-practices-lens, verb=finish",
      );
    }
    const sameText = entry.digest === doc.sha256; // mutation: digest-at-finish
    if (entry.state === "read" && sameText) return [];
    const what = entry.state === "read" ? "changed since it was read" : "not read";
    return [{ id: `not-read:${name}`, document: name, path, what }];
  });
}

const VERDICT_WORDS = ["open", "fixed", "departure", "rule-exception", "claim-false"];

function refuseVerdict(reason: string): never {
  throw new LensRefusal(reason, "give one of the verdicts of the closed set, then run this again.", "mode=best-practices-lens, verb=verdict");
}

/** Today's departure rows that count. */
function countingRows(root: string): DepartureRow[] {
  return listDepartures(root).rows.filter((r) => r.counts).map((r) => r.row);
}

/** True when one of the two quotes contains the other. */
function quotesFit(row: DepartureRow, finding: StoredFinding): boolean {
  const [theirs, ours] = [collapse(row.quote), collapse(finding.quote)];
  return theirs.includes(ours) || ours.includes(theirs);
}

/** Refuses a departure row that does not count or does not fit the finding. */
function checkDeparture(root: string, finding: StoredFinding, id: string): void {
  const found = listDepartures(root).rows.find((r) => r.row.id === id);
  if (!found?.counts) refuseVerdict(`\`${id}\` is not a departure row that counts.${found ? ` ${found.reason}` : ""}`);
  const { row } = found;
  if (row.document !== finding.document) refuseVerdict(`\`${id}\` is a departure from another document.`);
  if (!departureCovers(row, finding.file)) {
    refuseVerdict(`the globs of \`${id}\` do not match \`${finding.file}\`.`);
  }
  if (!quotesFit(row, finding)) {
    refuseVerdict(`neither the quote of \`${id}\` nor the quote of the finding contains the other.`);
  }
}

/** Why the quote is not another rule of the finding's own document; null when it is. */
function exceptionProblem(root: string, finding: StoredFinding, quote: string): string | null {
  const entry = readManifest(join(root, "specs")).best_practices.find((e) => e.name === finding.document);
  if (entry === undefined) return `the document \`${finding.document}\` is not registered.`;
  let text = "";
  try {
    text = readFileSync(join(root, entry.path), "utf8");
  } catch {
    return `the document \`${finding.document}\` cannot be read.`;
  }
  const problem = quoteProblem(text, quote); // mutation: exception-quote
  if (problem !== null) return problem;
  return collapse(quote) === collapse(finding.quote) ? "the quote is the rule's own quote." : null;
}

/** Stores one verdict in the running record; a refusal stores nothing. */
async function verdict(root: string, id: string, word: string, text: string | undefined): Promise<string[]> {
  readManifest(join(root, "specs")); // a broken manifest of today refuses every verb
  const place = recordPlace(root);
  const give = () => giveVerdict(root, place, id, word, text);
  // Without a record there is nothing to hold, and the verdict is refused.
  return existsSync(place.path) ? holdingRecord(root, place.path, "no verdict is stored", give) : give();
}

function giveVerdict(root: string, place: RecordPlace, id: string, word: string, text: string | undefined): string[] {
  const stored = readLensFile(root, place.path);
  const finding = stored?.running.findings.find((f) => f.id === id);
  if (stored === null || finding === undefined) {
    refuseVerdict(`\`${id}\` is not a recorded finding; a document finding takes no verdict.`);
  }
  const known = VERDICT_WORDS.includes(word); // mutation: verdict-word
  if (!known) refuseVerdict(`\`${word}\` is not a verdict.`);
  if (word === "open" || word === "fixed") {
    if (text !== undefined) refuseVerdict(`\`${word}\` takes no text.`);
    if (word === "fixed" && fileDigest(join(root, finding.file)) === finding.digest) {
      refuseVerdict(`\`${finding.file}\` holds the same bytes as at \`record\`.`);
    }
  } else {
    if (text === undefined || text.trim() === "") refuseVerdict(`\`${word}\` needs a text.`);
    if (word === "departure") checkDeparture(root, finding, text);
    const problem = word === "rule-exception" ? exceptionProblem(root, finding, text) : null;
    if (problem !== null) refuseVerdict(problem);
  }
  finding.verdict = { word, text };
  writeLensFile(root, place, stored);
  return [formatFinding(finding, word)];
}

/** True while the file of a `fixed` finding still differs from what was recorded. */
function stillFixed(root: string, finding: StoredFinding): boolean {
  const differs = fileDigest(join(root, finding.file)) !== finding.digest; // mutation: fixed-at-finish
  return differs;
}

function givenVerdict(finding: StoredFinding): string {
  const word = finding.verdict?.word ?? "open"; // mutation: missing-verdict
  return word;
}

/**
 * The verdict of each finding as it holds now, with what `finish` shows after
 * it: a `fixed`, `departure` or `rule-exception` verdict whose ground is gone is `open`.
 * At a commit a `rule-exception` is not checked again, because no edit of a document
 * after `finish` may refuse one, and git may keep the rows from being read (null):
 * both verdicts are then as `finish` left them.
 */
function standing(root: string, findings: readonly StoredFinding[], commit?: { rows: () => DepartureRow[] | null; reopened: readonly string[] }) {
  let rows: DepartureRow[] | null | undefined;
  return findings.map((finding) => {
    const word = givenVerdict(finding);
    const open = { finding, word: "open", shown: undefined as string | undefined };
    if (word === "open") return open;
    if (word === "fixed") return stillFixed(root, finding) ? { ...open, word } : open;
    if (word === "rule-exception" && commit === undefined) {
      const gone = exceptionProblem(root, finding, finding.verdict?.text ?? ""); // mutation: exception-at-finish
      if (gone !== null) return open;
    }
    if (word === "rule-exception" && commit !== undefined) {
      const reopened = commit.reopened.includes(finding.id); // mutation: exception-at-commit
      if (reopened) return open;
    }
    if (word !== "departure") return { ...open, word, shown: finding.verdict?.text };
    if (rows === undefined) rows = commit === undefined ? countingRows(root) : commit.rows();
    if (rows === null) {
      const reopened = commit?.reopened.includes(finding.id) === true; // mutation: departure-at-commit
      return reopened ? open : { ...open, word };
    }
    const row = rows.find((r) => r.id === finding.verdict?.text);
    if (row === undefined) return open;
    return { ...open, word, shown: howApproved(row.approved) };
  });
}

function countsLine(verdicts: readonly string[]): string {
  return [...VERDICT_WORDS, "confirmed"].map((word) => `${word}: ${verdicts.filter((v) => v === word).length}`).join(", ");
}

/** A note only: it changes no count, record or reason. */
async function designLine(root: string, typed: string | undefined, selected: readonly SelectedDocument[]): Promise<string> {
  if (typed === undefined) return "design check: no FR named";
  const name = await findFrName(root, typed, { includeArchive: true }).catch(() => null);
  return `design check: ${name === null ? "not recorded in this checkout" : designNote(root, name, selected)}`;
}

async function finish(root: string, frId?: string): Promise<string[]> {
  if (frId !== undefined && !FR_ID.test(frId)) {
    throw new LensRefusal(
      `${JSON.stringify(frId)} is not an FR id.`,
      "pass the FR's id to `--fr`.",
      "mode=best-practices-lens, verb=finish",
    );
  }
  const none = withoutManifest(root);
  if (none !== null) {
    return ["best_practices_lens_skipped_no_manifest", formatBaseLine(none.base), countsLine([])];
  }
  const { base, changed, selected, atBase, weakened } = survey(root);
  const place = recordPlace(root);
  const applies = selected.length > 0 || atBase.length > 0 || weakened.length > 0;
  const store = () => storeFinished(root, place, { changed, selected, weakened, applies });
  const { documents, applying, counts } = await (applies || existsSync(place.path) ? holdingRecord(root, place.path, "nothing is finished", store) : store());
  return [
    "best_practices_lens_applied",
    formatBaseLine(base),
    counts,
    await designLine(root, frId, selected),
    ...documents.map(formatDocumentFinding),
    ...applying.flatMap(({ finding: f, word, shown }) => {
      if (word === "fixed") return [];
      const text = shown === undefined ? "" : ` — ${shown}`;
      return [`${formatFinding(f, word)} — ${f.what}${text}`];
    }),
  ].map(oneLine);
}

/** Grades the running record and stores the finished copy of it. */
function storeFinished(
  root: string,
  place: RecordPlace,
  { changed, selected, weakened, applies }: Pick<Survey, "changed" | "selected" | "weakened"> & { applies: boolean },
) {
  const stored = readLensFile(root, place.path);
  const running = stored?.running ?? { documents: {}, findings: [] };
  const documents: (DocumentFinding & { confirmed?: string | null })[] = [...documentFindings(running.documents, selected), ...weakened];
  const open = documents.filter((d) => !d.confirmed);
  const inChange = (finding: StoredFinding) => changed.includes(finding.file);
  // A `rule-exception` is judged for every file: the hook does not check it again when the file changes later.
  const judged = standing(root, running.findings.filter((finding) => inChange(finding) || givenVerdict(finding) === "rule-exception"));
  const applying = judged.filter(({ finding }) => inChange(finding));
  const verdicts = [...documents.map((d) => (d.confirmed ? "confirmed" : "open")), ...applying.map((a) => a.word)];
  const counts = countsLine(verdicts);

  if (stored !== null || applies) {
    const digests: FinishedRecord["digests"] = {};
    for (const file of changed) digests[file] = fileDigest(join(root, file));
    for (const doc of selected) if (!("refused" in doc)) digests[doc.entry.path] = doc.sha256;
    const reopened = judged.filter(({ finding, word }) => word === "open" && givenVerdict(finding) !== "open").map(({ finding }) => finding.id);
    writeLensFile(root, place, { ...stored, running, finished: { ...running, documentFindings: open.map(({ id, document, path, what }) => ({ id, document, path, what })), digests, reopened } });
  }
  return { documents, applying, counts };
}

/**
 * True when a document applies to the changed files (today's manifest or the
 * one at the base selects it), when today's manifest cannot be read, and when
 * it has entries but no base is found.
 */
export function lensRequired(root: string): boolean {
  return look(root).required;
}

/** The survey, made once, and whether the lens is required; `failure` says why there is none. */
function look(root: string, given?: BestPracticesBase): { required: boolean; found: Survey | null; failure?: unknown } {
  try {
    if (withoutManifest(root, given) !== null) return { required: false, found: null };
    const found = survey(root, given);
    return { required: found.selected.length > 0 || found.atBase.length > 0, found };
  } catch (failure) {
    return { required: true, found: null, failure };
  }
}

/** Why no base was found, and the command that helps in this clone. */
function noBaseSentence(root: string): string {
  const lines = (...args: string[]) =>
    runGit(root, args).stdout.toString().split("\n").filter(Boolean);
  const again = "then run this again.";
  const give = "Run `files --base <ref>` with the branch your work started from.";
  const origin = lines("remote").includes("origin");
  const shallow = origin && lines("rev-parse", "--is-shallow-repository")[0] === "true";
  const trunk = trunkRef(root);
  if (trunk !== null) {
    if (shallow) return `No base was found: the clone is shallow. Run \`git fetch --unshallow origin\`, ${again}`;
    const name = trunk.replace(/^refs\/(remotes|heads)\//, "");
    return `No base was found: HEAD and ${name} have no commit in common. ${give}`;
  }
  if (!origin) return `No base was found. ${give}`;
  const all = lines("config", "--get-all", "remote.origin.fetch").some((spec) => /^\+?refs\/heads\/\*:/.test(spec));
  const commands = [
    ...(all ? [] : ["git remote set-branches origin '*'"]),
    // `set-head` works only when the trunk is fetched, so it never stands alone.
    `git fetch ${shallow ? "--unshallow " : ""}origin`,
    "git remote set-head origin --auto",
  ];
  return `No base was found: this clone does not know the trunk. Run \`${commands.join(" && ")}\`, ${again}`;
}

/** What a record says, in an order of its own, so filing the same again changes nothing. */
function recordedContent({ documents, findings }: LensRecord): string {
  return JSON.stringify([
    Object.entries(documents).sort(),
    findings.map((f) => JSON.stringify([f.id, f.quote, f.line, f.digest, givenVerdict(f), f.verdict?.text])).sort(),
  ]);
}

/** An open finding of a finished record. */
export interface OpenFinding {
  id: string;
  document: string;
  /** The file and line, or the document's path. */
  where: string;
  what: string;
  /** A finding `verdict` can close; the others are worked out from the documents. */
  filed: boolean;
}

const openFiled = (f: StoredFinding): OpenFinding => ({ id: f.id, document: f.document, where: `${f.file}:${f.line}`, what: f.what, filed: true });
const openDocument = (d: DocumentFinding): OpenFinding => ({ id: d.id, document: d.document, where: d.path, what: d.what, filed: false });

/** The open findings of a finished record that still apply to the checkout as it is now. */
function openFindings(root: string, finished: FinishedRecord, { changed, selected, ...found }: Survey, commit?: Parameters<typeof standing>[2]): OpenFinding[] {
  const weakened = found.weakened.filter((d) => d.confirmed === null);
  const raised = [...documentFindings(finished.documents, judgedDocuments(finished.documents, selected)), ...weakened];
  // By document, not by id: what is wrong with an open one may have changed its kind.
  const open = new Set(finished.documentFindings.map((d) => d.document));
  const ids = new Set(finished.documentFindings.map((d) => d.id));
  const documents = raised.filter((d) => {
    // An edit after `finish` is a note (`lensNotes`), so it raises no new `not-read`.
    const stands = open.has(d.document) && (!d.id.startsWith("not-read:") || ids.has(d.id)); // mutation: hook-digest
    return stands;
  });
  const filed = finished.findings.filter((f) => {
    const applies = changed.includes(f.file); // mutation: hook-dropped
    return applies;
  });
  return [...documents.map(openDocument), ...standing(root, filed, commit).filter(({ word }) => word === "open").map(({ finding }) => openFiled(finding))];
}

/** The documents that apply now and were not known at the last `finish`. */
function lateDocuments(finished: FinishedRecord, { selected, weakened }: Survey): string[] {
  const names = [...selected.map((doc) => doc.entry.name), ...weakened.filter((d) => d.confirmed === null).map((d) => d.document)];
  const known = new Set([...finished.documentFindings.map((d) => d.document), ...Object.keys(finished.documents)]);
  return [...new Set(names)].filter((name) => !known.has(name));
}

/** A finished record with open findings, as the commit hook shows it. */
export interface OpenRecord {
  /** The branch it is for: null for a detached HEAD, undefined when it does not say. */
  branch: string | null | undefined;
  /** The day its file was last written. */
  written: string;
  /** True when the running record says something the finished one does not. */
  stale: boolean;
  open: OpenFinding[];
  /** True when the last `finish` itself reopened one of them. */
  reopened: boolean;
  /** Departure rows that would close one of them, but have no FR yet. */
  waiting: string[];
  /** Why the departures file cannot be read; null when it can, or was not needed. */
  departuresBroken: string | null;
  /** How git failed to read the departure rows, so that each departure has the state of `finish`; null when it did not. */
  departuresUnread: string | null;
  /** Why the findings could not be checked again, so that each has the state of `finish`; null when they were. */
  unchecked: string | null;
}

/** A failure that is git's or a file's, not a bug of this module. */
function isKnownFailure(err: unknown): boolean {
  const known = [GitFailure, LensRefusal, BestPracticesManifestShapeError, BestPracticesDeparturesShapeError];
  return known.some((kind) => err instanceof kind) || typeof (err as NodeJS.ErrnoException)?.code === "string";
}

/** The result, or a known failure; any other error is thrown. */
function attempt<T>(work: () => T): { value: T } | { error: unknown } {
  try {
    return { value: work() };
  } catch (error) {
    if (!isKnownFailure(error)) throw error;
    return { error };
  }
}

/** One line; what the system said about a git that did not start tells the reader nothing more. */
const failureText = (root: string, err: unknown): string =>
  err instanceof GitFailure ? `git failed (${err.command}: ${err.how.replace(/^(it could not be started) \(.*\)$/, "$1")})` : reasonLine(root, err);

/** The local day, `YYYY-MM-DD`. */
function dayOf({ mtime }: { mtime: Date }): string {
  return [mtime.getFullYear(), mtime.getMonth() + 1, mtime.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
}

interface CommitRecords {
  /** How git failed to name the branch; null when it did not. */
  branchUnknown: string | null;
  records: OpenRecord[];
  unreadable: number;
  damaged: { path: string; why: string }[];
}

/**
 * The finished records with open findings for a commit in this project: of the
 * branch, or every one, newest first, when git cannot name the branch. What can be
 * read of a damaged record counts, and `damaged` names its file; a record that was
 * never finished counts for nothing. When the branch is unknown, `unreadable` says
 * how many could not be read at all. An error that is neither git's nor a file's is thrown.
 */
export function recordsAtCommit(root: string): CommitRecords {
  const here = attempt(() => recordPlace(root));
  const folder = dirname(lensRecordPath(root, ""));
  const all = () =>
    readdirSync(folder)
      .filter((name) => name.endsWith(".json"))
      .map((name) => {
        const path = join(folder, name);
        const file = attempt(() => statSync(path).mtimeMs);
        return { path, branch: undefined, at: "value" in file ? file.value : 0 };
      })
      .sort((a, b) => b.at - a.at || a.path.localeCompare(b.path));
  const places: { path: string; branch: string | undefined }[] = "value" in here ? [here.value] : all();

  const looks = new Map<string, ReturnType<typeof look>>();
  const lookFrom = (given?: BestPracticesBase) => {
    const key = given?.sha ?? "";
    const before = looks.get(key) ?? look(root, given);
    looks.set(key, before);
    return before;
  };
  let broken: string | null = null;
  let unread: string | null = null;
  let listed: ReturnType<typeof listDepartures>["rows"] | null | undefined;
  const departures = () => {
    if (listed !== undefined) return listed;
    const read = attempt(() => listDepartures(root).rows);
    if ("value" in read) return (listed = read.value);
    if (read.error instanceof GitFailure) {
      unread = failureText(root, read.error);
      return (listed = null);
    }
    // A departures file that cannot be read closes nothing.
    broken = reasonLine(root, read.error);
    return (listed = []);
  };
  const rows = () => departures()?.filter((r) => r.counts).map((r) => r.row) ?? null;

  let unreadable = 0;
  const damaged: { path: string; why: string }[] = [];
  const records = places.flatMap(({ path, branch }): OpenRecord[] => {
    // The hook uses every finding the looser check accepts: with the strict one, a refused commit would pass.
    const { file: stored, damage } = readAtCommit(path);
    // A file found by listing, of which nothing can be read, is only counted.
    if (stored === null && branch === undefined) unreadable += 1;
    else if (damage !== null) damaged.push({ path, why: damage });
    const finished = stored?.finished;
    if (!stored || !finished) return [];
    const commit = { rows, reopened: finished.reopened ?? [] };
    const { found, failure: error } = lookFrom(stored.givenBase);
    // Neither today nor at the base has the manifest an entry.
    if (found === null && error === undefined) return [];
    if (error !== undefined && !isKnownFailure(error)) throw error;
    const open = found !== null ? openFindings(root, finished, found, commit) : openAtFinish(root, finished, commit);
    const named = branch ?? stored.branch;
    if (open.length === 0) return [];
    const unanswered = finished.findings.filter((f) => open.some((o) => o.id === f.id));
    const waiting = (departures() ?? []).filter((r) => r.waiting && unanswered.some((f) => r.row.document === f.document && departureCovers(r.row, f.file) && quotesFit(r.row, f)));
    return [{
      branch: named === DETACHED ? null : named,
      written: dayOf(statSync(path)),
      stale: recordedContent(stored.running) !== recordedContent(finished),
      open,
      reopened: open.some((o) => commit.reopened.includes(o.id)),
      waiting: waiting.map(({ row }) => row.id),
      departuresBroken: broken,
      departuresUnread: unread,
      unchecked: error === undefined ? null : failureText(root, error),
    }];
  });
  return { branchUnknown: "value" in here ? null : failureText(root, here.error), records, unreadable: "value" in here ? 0 : unreadable, damaged };
}

/** What was open at `finish`, for a commit where the changed files are unknown. `fixed` is still compared, which needs no git, and so is a departure while git can read its row. */
function openAtFinish(root: string, finished: FinishedRecord, commit: Parameters<typeof standing>[2]): OpenFinding[] {
  const applied = finished.findings.filter((f) => Object.hasOwn(finished.digests, f.file));
  return [...finished.documentFindings.map(openDocument), ...standing(root, applied, commit).filter(({ word }) => word === "open").map(({ finding }) => openFiled(finding))];
}

/** Why the lens of this branch is not done; empty when it is not required. */
export function lensReasons(root: string): string[] {
  const { required, found, failure } = look(root);
  if (!required) return [];
  try {
    readManifest(join(root, "specs"));
  } catch (err) {
    return [`lens: specs/best-practices.yaml cannot be read: ${reasonLine(root, err)}`];
  }
  try {
    const noBase = found === null && lensBase(root) === null;
    const reasons = noBase ? [`lens: ${noBaseSentence(root)}`] : [];
    const stored = readLensFile(root, recordPath(root));
    const finished = stored?.finished;
    if (!finished) return [...reasons, "lens: no finished record for this branch"];
    if (recordedContent(stored.running) !== recordedContent(finished)) {
      reasons.push("lens: the last record is not finished, run `finish` again");
    }
    // Without a base the changed files are unknown, so no finding can be judged.
    if (noBase) return reasons;
    if (found === null) throw failure;
    return [
      ...reasons,
      ...lateDocuments(finished, found).map((name) => `lens: ${name} applies now and was not reviewed, run \`record\` and \`finish\``),
      ...openFindings(root, finished, found).map((f) => `lens: open finding ${f.id} ${f.document} ${f.where} — ${f.what}`),
    ].map(oneLine);
  } catch (err) {
    return [`lens: ${reasonLine(root, err)}`];
  }
}

/** What is worth saying about a finished record without failing anything. */
export function lensNotes(root: string): string[] {
  try {
    const finished = readLensFile(root, recordPath(root))?.finished;
    if (!finished || withoutManifest(root) !== null) return [];
    const { base, changed } = survey(root);
    const paths = new Set([...Object.keys(finished.digests), ...changed]);
    const moved = [...paths].filter((path) => finished.digests[path] !== fileDigest(join(root, path)));
    const notes = moved.length === 0 ? [] : [`${moved.length} files changed after the lens`];
    return base.given ? [...notes, formatBaseLine(base)] : notes;
  } catch {
    return [];
  }
}

/** The verb's output lines, or null when the arguments are not a known use. */
function run(argv: string[]): (() => string[] | Promise<string[]>) | null {
  const args = [...argv];
  let root = projectRootOf(process.cwd());
  const flag = args.indexOf("--root");
  if (flag !== -1) {
    const [, value] = args.splice(flag, 2);
    if (!value) return null;
    root = value;
  }
  const [verb, ...rest] = args;
  if (verb === "files" && rest.length === 0) return () => files(resolve(root));
  if (verb === "files" && rest.length === 2 && rest[0] === "--base") return () => files(resolve(root), rest[1]!);
  if (verb === "record" && rest.length === 1) return () => record(resolve(root), resolve(rest[0]!));
  if (verb === "verdict" && (rest.length === 2 || rest.length === 3)) {
    return () => verdict(resolve(root), rest[0]!, rest[1]!, rest[2]);
  }
  if ((verb === "ask" || verb === "confirm") && rest.length === 1) return () => confirmChange(verb, resolve(root), rest[0]!);
  if (verb === "finish" && rest.length === 0) return () => finish(resolve(root));
  if (verb === "finish" && rest.length === 2 && rest[0] === "--fr") return () => finish(resolve(root), rest[1]!);
  return null;
}

async function main(): Promise<void> {
  try {
    const command = run(process.argv.slice(2));
    if (command === null) {
      console.error(USAGE);
      process.exit(2);
    }
    for (const line of await command()) console.log(line);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}

if (import.meta.main) void main();
