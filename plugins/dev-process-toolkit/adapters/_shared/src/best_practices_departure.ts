// STE-977 — Departure rows: the recorded places where a project departs from a
// best-practices rule. Kept in `specs/best-practices-departures.yaml`:
//
//     departures:
//       - id: dep-0123456789ab
//         document: api-rules
//         quote: "Every handler returns a typed result."
//         reason: "The old client needs a plain body."
//         files: ["src/legacy/**"]
//         fr: ABC-12
//         approved: question
//         date: 2026-01-31
//
// Hand-rolled like `best_practices_manifest.ts`. The schema is closed: `quote`
// and `reason` are JSON strings, `files` is a JSON array of strings, the rest
// are bare scalars. `fr: ""` is a departure approved before its FR has an id.

import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { type BestPracticesBase, formatBaseLine, GitFailure, projectFiles, projectRootOf, readFileAtBase, resolveBestPracticesBase } from "./best_practices_base";
import {
  BestPracticesManifestShapeError,
  formatSelectedDocument,
  globToRegExp,
  isRegularDocument,
  parseManifestText,
  readManifest,
  selectDocuments,
  selectEntriesForChangedFiles,
  sha256Hex,
  type BestPracticesManifest,
  type SelectedDocument,
} from "./best_practices_manifest";
import { departuresLockPath, designRecordPath } from "./dpt_paths";
import { findFrName } from "./best_practices_fr";
import { operatorApproval, receiptsOfKind, storeReceipt } from "./best_practices_consent";
import { LockRefusal, withLock } from "./process_lock";
import type { AskedQuestion } from "./operator_answer";
import { ensureDptGitignore } from "./setup/dpt_gitignore";
import { type Receipt, type ReceiptInput, writeReceipt } from "./tracker_receipts";

export const DEPARTURES_REL = "specs/best-practices-departures.yaml";

const MANIFEST_REL = "specs/best-practices.yaml";
const RECEIPT_KIND = "best-practices-departure";
const RECEIPT_DECISION = "approved";
const ASSIGN_DECISION = "assigned";
const NO_MANIFEST = `no-manifest: ${MANIFEST_REL} has no entries`;

export interface DepartureRow {
  id: string;
  document: string;
  quote: string;
  reason: string;
  files: string[];
  /** Empty until the FR has an id. */
  fr: string;
  approved: "question" | "answers";
  date: string;
}

export const FR_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** How an empty `fr` is written. */
const EMPTY = '""';

/** The row's keys, in the order they are written. */
const KEYS = ["id", "document", "quote", "reason", "files", "fr", "approved", "date"] as const;

export class BestPracticesDeparturesShapeError extends Error {
  readonly reason: string;
  readonly line: number;
  constructor(reason: string, line = 1) {
    super(
      [
        `Refusing: ${reason}`,
        `Remedy: fix ${DEPARTURES_REL} to conform to the departures schema and re-run.`,
        `Context: mode=best-practices-departures, file=${DEPARTURES_REL}`,
      ].join("\n"),
    );
    this.name = "BestPracticesDeparturesShapeError";
    this.reason = reason;
    this.line = line;
  }
}

const jsonSha256 = (value: unknown): string => sha256Hex(new TextEncoder().encode(JSON.stringify(value)));

export function departureId(v: { document: string; quote: string; reason: string; files: string[] }): string {
  return `dep-${jsonSha256([v.document, v.quote, v.reason, v.files]).slice(0, 12)}`;
}

function refuse(line: number, what: string): never {
  throw new BestPracticesDeparturesShapeError(`${DEPARTURES_REL} line ${line}: ${what}`, line);
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

/**
 * A path on one machine's disk inside a text. A plain `/x/y` stays allowed: it
 * can be a route.
 */
export const LOCAL_PATH =
  /(?:^|[\s"'`(\[<=,;:])(?:~[\\/]|\/(?:Users|home|root|private|tmp|var|opt|etc|usr|mnt|srv|Volumes)\/|[A-Za-z]:[\\/](?!\/)|\\\\\w|file:\/\/)/;

function toRow(fields: Map<string, string>, line: number): DepartureRow {
  for (const key of KEYS) {
    if (!fields.get(key)) refuse(line, `the row is missing \`${key}\``);
    if (key !== "fr" && fields.get(key) === EMPTY) refuse(line, `\`${key}\` must not be empty`);
  }
  const text = (key: "quote" | "reason"): string => {
    const value = parseJson(fields.get(key)!);
    if (typeof value !== "string") refuse(line, `\`${key}\` must be a JSON string`);
    return value;
  };
  const files = parseJson(fields.get("files")!);
  if (!Array.isArray(files) || !files.every((f) => typeof f === "string")) {
    refuse(line, "`files` must be a JSON array of strings");
  }
  // A rooted path, a home path or a drive path names one machine's disk.
  if (files.some((f) => /^([/\\~]|[A-Za-z]:)/.test(f as string))) {
    refuse(line, "`files` must hold no absolute path");
  }
  const reason = text("reason");
  if (LOCAL_PATH.test(reason)) refuse(line, "`reason` must hold no absolute path");
  const approved = fields.get("approved")!;
  if (approved !== "question" && approved !== "answers") {
    refuse(line, "`approved` must be `question` or `answers`");
  }
  const fr = fields.get("fr")! === EMPTY ? "" : fields.get("fr")!;
  if (fr !== "" && !FR_ID.test(fr)) refuse(line, '`fr` must be an FR id (letters, digits, `_` and `-`), or `""` while there is none');
  const date = fields.get("date")!;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) refuse(line, "`date` must be YYYY-MM-DD");
  const row: DepartureRow = {
    id: fields.get("id")!,
    document: fields.get("document")!,
    quote: text("quote"),
    reason,
    files: files as string[],
    fr,
    approved,
    date,
  };
  const computed = departureId(row);
  if (row.id !== computed) refuse(line, `id \`${row.id}\` is not the one computed from the row (\`${computed}\`)`);
  return row;
}

export function parseDeparturesText(text: string): DepartureRow[] {
  const lines = text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((raw, i) => ({ raw, no: i + 1 }))
    .filter(({ raw }) => raw.trim() !== "" && !raw.trim().startsWith("#"));
  const header = lines.shift();
  if (header?.raw.trim() === "departures: []" && lines.length === 0) return [];
  if (header?.raw.trimEnd() !== "departures:") refuse(header?.no ?? 1, "expected top-level `departures:` key");

  const entries: { fields: Map<string, string>; line: number }[] = [];
  for (const { raw, no } of lines) {
    const match = /^( +-| ) +([a-z]+):(.*)$/.exec(raw);
    if (!match) refuse(no, `unrecognized line ${JSON.stringify(raw)}`);
    const [, marker, key, value] = match;
    if (marker!.endsWith("-")) entries.push({ fields: new Map(), line: no });
    const entry = entries.at(-1);
    if (!entry) refuse(no, "a field appears before the first row");
    if (!(KEYS as readonly string[]).includes(key!)) refuse(no, `unknown key \`${key}\``);
    if (entry.fields.has(key!)) refuse(no, `doubled key \`${key}\``);
    entry.fields.set(key!, value!.trim());
  }

  const seen = new Set<string>();
  return entries.map(({ fields, line }) => {
    const row = toRow(fields, line);
    if (seen.has(row.id)) refuse(line, `doubled id \`${row.id}\``);
    seen.add(row.id);
    return row;
  });
}

export function renderDeparturesText(rows: readonly DepartureRow[]): string {
  if (rows.length === 0) return "departures: []\n";
  const blocks = rows.map((row) =>
    KEYS.map((key, i) => {
      const value = key === "quote" || key === "reason" || key === "files" ? JSON.stringify(row[key]) : row[key];
      return `${i === 0 ? "  - " : "    "}${key}: ${value === "" ? EMPTY : value}\n`;
    }).join(""),
  );
  return `departures:\n${blocks.join("")}`;
}

export function readDepartures(root: string): DepartureRow[] {
  const path = join(root, DEPARTURES_REL);
  return existsSync(path) ? parseDeparturesText(readFileSync(path, "utf8")) : [];
}

/** sha256 over the whole row, so that no field can change under one approval. */
export function departureDigest(row: DepartureRow): string {
  return jsonSha256(KEYS.map((key) => row[key]));
}

function approvalOf(row: DepartureRow): ReceiptInput {
  return {
    kind: RECEIPT_KIND,
    adapter: null,
    container: null,
    subject: row.id,
    decision: RECEIPT_DECISION,
    evidence: { digest: departureDigest(row) },
  };
}

export function writeDepartureReceipt(root: string, row: DepartureRow): string {
  return writeReceipt(root, approvalOf(row));
}

/** The approval receipts in this checkout. */
function approvalReceipts(root: string): Receipt[] {
  return receiptsOfKind(root, RECEIPT_KIND).filter((receipt) => receipt.decision === RECEIPT_DECISION);
}

const digestOf = (receipt: Receipt): unknown => (receipt.evidence as { digest?: unknown } | null)?.digest;

/** What an assign receipt calls the approval it belongs to. */
const approvalName = (receipt: Receipt): string => `${receipt.sessionId} ${receipt.createdAt}`;

interface Assignment {
  digest: unknown;
  approval: unknown;
  fr: unknown;
}

/** The FRs given to rows that were approved without one, in this checkout. */
function assignments(root: string): Assignment[] {
  return receiptsOfKind(root, RECEIPT_KIND)
    .filter((receipt) => receipt.decision === ASSIGN_DECISION)
    .map((receipt) => (receipt.evidence ?? {}) as unknown as Assignment);
}

/** True when `assign` gave this row its FR and nothing else changed since the approval. */
function isAssigned(row: DepartureRow, approvals: Receipt[], assigned: Assignment[]): boolean {
  const digest = departureDigest(row);
  const emptied = departureDigest({ ...row, fr: "" });
  const own = assigned.filter((a) => a.digest === digest); // mutation: assign-receipt
  const same = own.some((a) => approvals.some((r) => approvalName(r) === a.approval && digestOf(r) === emptied)); // mutation: assign-compare
  return same;
}

/** An error whose message is a refusal already: a file that does not follow its schema, a git that failed, a lock. */
function isShapeError(e: unknown): e is BestPracticesDeparturesShapeError | BestPracticesManifestShapeError | GitFailure | LockRefusal {
  return e instanceof BestPracticesDeparturesShapeError || e instanceof BestPracticesManifestShapeError || e instanceof GitFailure || e instanceof LockRefusal;
}

/** A file at the base, parsed. Absent is null; broken is null with a note. */
function parsedAtBase<T>(
  root: string,
  base: BestPracticesBase | null,
  relPath: string,
  parse: (text: string) => T,
  notes: string[],
  holds: string,
): T | null {
  const text = readFileAtBase(root, base, relPath);
  if (text === null) return null;
  try {
    return parse(text);
  } catch (e) {
    if (!isShapeError(e)) throw e;
    notes.push(`${relPath} is broken at the base, so it has no ${holds} there.`);
    return null;
  }
}

/** A registered document's text in the working tree; missing or unreadable is empty, so it holds no quote. */
function readDocument(root: string, relPath: string | undefined): string {
  if (relPath === undefined || !isRegularDocument(join(root, relPath))) return "";
  try {
    return readFileSync(join(root, relPath), "utf8");
  } catch {
    return "";
  }
}

/**
 * Today's rows, each with whether it counts: its document is registered and
 * holds its quote, and the same row is in the file at the base or a receipt in
 * this checkout holds its digest, or an FR was assigned to it after its
 * approval. A row is `stopped` when its document is no longer registered or no
 * longer holds its quote: no approval helps it. A row without an FR never
 * counts; it is `waiting` when it is approved and lacks only that.
 */
export function listDepartures(root: string): {
  base: BestPracticesBase | null;
  notes: string[];
  rows: { row: DepartureRow; counts: boolean; stopped: boolean; waiting: boolean; reason: string | null }[];
} {
  const today = readDepartures(root);
  const base = resolveBestPracticesBase(root); // mutation: base-source
  const notes: string[] = [];
  // Read for its note only: rows are graded against today's manifest.
  parsedAtBase(root, base, MANIFEST_REL, parseManifestText, notes, "entries");
  const old = parsedAtBase(root, base, DEPARTURES_REL, parseDeparturesText, notes, "rows") ?? [];
  const atBase = new Set(old.map(departureDigest));
  const approvals = approvalReceipts(root);
  const receipts = new Set(approvals.map(digestOf));
  const assigned = assignments(root);
  const documents = new Map(readManifest(join(root, "specs")).best_practices.map((e) => [e.name, e.path]));
  const rows = today.map((row) => {
    const digest = departureDigest(row);
    const receipted = receipts.has(digest); // mutation: receipt-check
    const path = documents.get(row.document);
    const quote = quoteProblem(readDocument(root, path), row.quote); // mutation: quote-check
    // No approval helps a stopped row.
    const stop = path === undefined ? `The document \`${row.document}\` is not registered in ${MANIFEST_REL}.` : quote;
    const missing = base === null ? "No base was found" : "The row is not in the departures file at the base";
    const approved = atBase.has(digest) || receipted || isAssigned(row, approvals, assigned);
    const noFr = row.fr === ""; // mutation: empty-fr
    const waiting = noFr && receipted && stop === null;
    const unapproved = approved ? null : `${missing}, and no receipt in this checkout holds its digest.`;
    const without = receipted ? "approved, but no FR assigned; run assign" : "No FR is assigned, and no receipt in this checkout holds its approval.";
    const reason = stop ?? (noFr ? without : unapproved);
    return { row, counts: reason === null, stopped: stop !== null, waiting, reason };
  });
  return { base, notes, rows };
}

const collapse = (text: string): string => text.replace(/\s+/g, " ").trim();

/**
 * For each line, whether it is inside a code fence, its closing line included.
 * A fence can stand behind list and quote markers, and it ends with its item or
 * quote. In an indented code block a fence is only text.
 */
function fencedLines(lines: string[]): boolean[] {
  /** Where the text of each open list item starts. */
  const items: number[] = [];
  let fence: { mark: string; item: number; quoted: boolean } | null = null;
  return lines.map((raw) => {
    const line = raw.replaceAll("\t", "    ");
    const unquoted = line.replace(/^(?: {0,3}> ?)+/, "");
    // Inside a fence that is not quoted, `>` is only text.
    let rest = fence !== null && !fence.quoted ? line : unquoted;
    const quoted = unquoted !== line;
    if (rest.trim() === "") {
      // An empty line without its `>` ends the quote.
      if (fence?.quoted && !quoted) fence = null;
      return fence !== null;
    }
    let indent = rest.search(/[^ ]/);
    if (fence !== null) {
      if ((!fence.quoted || quoted) && indent >= fence.item) {
        const text = rest.trim();
        if (text.startsWith(fence.mark) && text === text[0]!.repeat(text.length) && indent - fence.item < 4) fence = null;
        return true;
      }
      fence = null;
      rest = unquoted;
      if (rest.trim() === "") return false;
      indent = rest.search(/[^ ]/);
    }
    while (items.length > 0 && indent < items.at(-1)!) items.pop();
    for (;;) {
      if (indent - (items.at(-1) ?? 0) >= 4) return false;
      const marker = /^ *(?:[-*+]|\d{1,9}[.)]) +(?=[^ ])/.exec(rest)?.[0];
      if (marker === undefined) {
        // An item whose text starts on the next line.
        if (/^ *(?:[-*+]|\d{1,9}[.)]) *$/.test(rest)) items.push(rest.trimEnd().length + 1);
        break;
      }
      const start = rest.search(/[^ ]/) + marker.trim().length + 1;
      // Five spaces or more after a marker start an indented code block.
      items.push(marker.length - start >= 4 ? start : marker.length);
      rest = " ".repeat(marker.length) + rest.slice(marker.length);
      indent = marker.length;
    }
    const mark = /^ *(?:(`{3,})[^`]*|(~{3,}).*)$/.exec(rest)?.slice(1).find(Boolean);
    if (mark !== undefined) fence = { mark, item: items.at(-1) ?? 0, quoted };
    return false;
  });
}

/** A stop after one of these ends no sentence. */
const ABBREVIATION = /(?:^|[^\p{L}\p{N}])(?:e\.g|i\.e|etc|cf|vs|approx|incl|resp|ca|fig|sec)\.$/iu;

/**
 * The document as one line of single-spaced text, with the offsets where a line
 * and a sentence starts or ends. Headings are left out, and a NUL stands in
 * their place so no quote runs across one.
 */
function quotable(documentText: string) {
  const starts = { line: new Set<number>(), sentence: new Set<number>() };
  const ends = { line: new Set<number>(), sentence: new Set<number>() };
  const headings: string[] = [];
  let text = "";
  let inParagraph = false;
  let inItem = false;
  const endParagraph = () => {
    if (inParagraph) ends.sentence.add(text.length);
    inParagraph = false;
    inItem = false;
  };
  const raw = documentText.replace(/\r\n/g, "\n").split("\n");
  const fenced = fencedLines(raw);
  const lines = raw.map(collapse);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const inFence = fenced[i]!;
    const marker = /^([-*+]|\d+[.)]|>) /.exec(line)?.[0].length ?? 0;
    const divider = !inFence && /^([-*_])( ?\1){2,}$/.test(line);
    const body = line.replace(/^(?:(?:[-*+]|\d+[.)]) |> ?)+/, "");
    const atx = !inFence && /^#{1,6}( |$)/.test(body);
    // `---` under a list item or a quote is a divider, not the underline of a heading.
    const item = marker > 0 || (inItem && inParagraph);
    const setext = !inFence && !item && line !== "" && /^(=+|-+)$/.test(lines[i + 1] ?? "");
    if (line === "" || divider || atx || setext) {
      endParagraph();
      if (divider) text += " \0";
      if (atx || setext) {
        headings.push(line);
        if (atx) headings.push(body, body.replace(/^#+ ?/, ""));
        else i++;
        text += " \0";
      }
      continue;
    }
    if (marker > 0) endParagraph();
    if (text !== "") text += " ";
    const at = text.length;
    text += line;
    for (const offset of [at, at + marker]) {
      starts.line.add(offset);
      if (!inParagraph) starts.sentence.add(offset);
    }
    ends.line.add(text.length);
    for (const stop of line.matchAll(/[.!?]["'”’)\]*_`]*(?= |$)/g)) {
      const next = line.slice(stop.index + stop[0].length + 1);
      if (/^\p{Ll}/u.test(next) || ABBREVIATION.test(line.slice(0, stop.index + 1))) continue;
      const end = at + stop.index + stop[0].length;
      ends.sentence.add(end);
      starts.sentence.add(end + 1);
    }
    // These end a sentence without a space after them.
    for (const stop of line.matchAll(/[。！？][」』）”’]*/g)) {
      const end = at + stop.index + stop[0].length;
      ends.sentence.add(end);
      starts.sentence.add(text[end] === " " ? end + 1 : end);
    }
    inItem ||= marker > 0;
    inParagraph = true;
  }
  endParagraph();
  return { text, starts, ends, headings };
}

const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}ー]/u;

/** Four words; 12 letters or digits when most of them are of a script without spaces between words. */
function lengthProblem(wanted: string): string | null {
  const signs = wanted.match(/[\p{L}\p{N}]/gu) ?? [];
  if (signs.filter((sign) => UNSPACED.test(sign)).length * 2 > signs.length) {
    return signs.length < 12 ? "The quote is shorter than 12 characters, not counting punctuation." : null;
  }
  const words = wanted.split(" ").filter((word) => /[\p{L}\p{N}]/u.test(word));
  return words.length < 4 ? "The quote is shorter than four words." : null;
}

/**
 * The quote rule: at least one whole sentence or line of the document, at least
 * four words long (12 characters in text without spaces between words), not a
 * heading, and in the document word for word. Runs of white space count as one
 * space.
 */
export function quoteProblem(documentText: string, quote: string): string | null {
  const wanted = collapse(quote);
  const tooShort = lengthProblem(wanted);
  if (tooShort !== null) return tooShort;
  const { text, starts, ends, headings } = quotable(documentText);
  let found = false;
  for (let at = text.indexOf(wanted); at !== -1; at = text.indexOf(wanted, at + 1)) {
    found = true;
    const end = at + wanted.length;
    if (starts.sentence.has(at) && ends.sentence.has(end)) return null;
    if (starts.line.has(at) && ends.line.has(end)) return null;
  }
  if (found) return "The quote is only a part of a sentence or line of the document.";
  if (headings.includes(wanted)) return "The quote is a heading of the document.";
  return "The quote is not in the document word for word.";
}

// STE-979 — the design check: one result per document selected for the files a
// design names, stored per FR.

const PLAIN_RESULTS = ["follows", "not relevant"];

interface DesignResult {
  document: string;
  sha256: string;
  result: "follows" | "not relevant" | "departs";
  departure?: string;
}

class Refusal extends Error {
  constructor(reason: string, remedy: string, mode = "best-practices-design") {
    super(`Refusing: ${reason}\nRemedy: ${remedy}\nContext: mode=${mode}`);
    this.name = "Refusal";
  }
}

function refuseResult(reason: string): never {
  throw new Refusal(reason, "pass one `--result \"<document>=<result>\"` per selected document and re-run.");
}

function refuseDeparture(reason: string): never {
  throw new Refusal(reason, "name a departure row that counts for this document, or let the design follow it.");
}

/** The named files relative to the root, as scopes are matched. Any other form would select no document. */
function designFiles(root: string, names: string[]): string[] {
  const refuse = (name: string, what: string): never => {
    throw new Refusal(`\`${name}\` ${what}.`, "pass each file the design names as `--file <path>`, relative to the project root.");
  };
  return names.map((name) => {
    if (name.trim() === "") refuse(name, "names no file");
    const path = relative(resolve(root), resolve(root, name));
    if (path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path)) refuse(name, "is outside the project");
    const kind = path === "" || name.endsWith("/") ? "folder" : kindOf(join(root, path));
    if (kind === "folder") refuse(name, "is a folder, there already or still to be made: name the files in it");
    if (kind === "below a file") refuse(name, "is below a file");
    if (kind === "absent" && /[`,*]/.test(path)) refuse(name, "is no file, and holds a backtick, a comma or a `*`");
    return path.split(sep).join("/");
  });
}

function kindOf(path: string): "file" | "folder" | "absent" | "below a file" {
  try {
    const found = statSync(path, { throwIfNoEntry: false });
    return found === undefined ? "absent" : found.isDirectory() ? "folder" : "file";
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOTDIR") return "below a file";
    throw e;
  }
}

function readDesign(root: string, frId: string): { files: string[]; results: DesignResult[] } | null {
  if (!FR_ID.test(frId)) return null;
  try {
    const record = JSON.parse(readFileSync(designRecordPath(root, frId), "utf8"));
    const strings = (values: unknown[]) => values.every((v) => typeof v === "string");
    const whole =
      record.fr === frId &&
      Array.isArray(record.files) &&
      strings(record.files) &&
      Array.isArray(record.results) &&
      record.results.every(
        (r: DesignResult) => strings([r.document, r.sha256]) && [...PLAIN_RESULTS, "departs"].includes(r.result),
      );
    return whole ? record : null;
  } catch {
    return null;
  }
}

/**
 * What is recorded for that FR's design, and what of it no longer holds;
 * `applying` are the documents that apply to the change. Never throws.
 */
export function designNote(root: string, frId: string, applying: readonly SelectedDocument[]): string {
  const record = readDesign(root, frId);
  if (record === null) return "not recorded in this checkout";
  const { results } = record;
  let counting: Set<string>;
  try {
    const rows = results.some((r) => r.result === "departs") ? listDepartures(root).rows : [];
    counting = new Set(rows.filter((r) => r.counts).map((r) => r.row.id));
  } catch {
    counting = new Set();
  }
  const now = new Map(applying.map((doc) => [doc.entry.name, "refused" in doc ? null : doc.sha256]));
  const without = [...now.keys()].filter((name) => !results.some((r) => r.document === name));
  const parts = [
    ...(results.length === 0 ? ["no document applied to the named files"] : []),
    ...(without.length === 0 ? [] : [`without ${without.join(", ")}`]),
    ...results.filter((r) => now.has(r.document) && now.get(r.document) !== r.sha256).map((r) => `${r.document} changed since`),
    ...results.filter((r) => r.result === "departs" && !counting.has(r.departure ?? "")).map((r) => `${r.departure} no longer counts`),
  ];
  return parts.length === 0 ? "recorded" : `recorded, ${parts.join("; ")}`;
}

/** True when the row's globs cover the file. The lens asks the same. */
export function departureCovers(row: DepartureRow, file: string): boolean {
  return row.files.some((glob) => globToRegExp(glob).test(file));
}

function noneSelected(root: string, files: string[]): string {
  const absent = files.filter((file) => !existsSync(join(root, file)));
  const line = "no-match: entries exist but none scoped to the files the design names";
  return absent.length === 0 ? line : `${line}; not there yet: ${absent.join(", ")}`;
}

/** The FR that `--fr` names, as its file is named. Refused when there is none. */
async function frOf(root: string, typed: string, mode?: string): Promise<string> {
  if (!FR_ID.test(typed)) throw new Refusal(`${JSON.stringify(typed)} is not an FR id.`, "pass the FR's id to `--fr`.", mode);
  let name: string | null;
  try {
    name = await findFrName(root, typed);
  } catch (e) {
    throw new Refusal(`the FR \`${typed}\` cannot be looked up: ${e instanceof Error ? e.message : String(e)}`, "fix that and re-run.", mode);
  }
  if (name === null) {
    throw new Refusal(
      `no FR \`${typed}\` in specs/frs. It is looked up by the tracker id, or by the \`id:\` line in a project without a tracker.`,
      "pass the id of an FR that is not archived, or leave `--fr` out while the FR has no file.",
      mode,
    );
  }
  if (!FR_ID.test(name)) {
    throw new Refusal(`the FR file \`specs/frs/${name}.md\` is not named by an FR id: a letter or digit first, then letters, digits, \`_\` or \`-\`.`, "rename the file and re-run.", mode);
  }
  return name;
}

function departureRows(root: string) {
  try {
    return listDepartures(root).rows;
  } catch (e) {
    if (isShapeError(e)) throw e;
    const why = e instanceof Error ? e.message : String(e);
    throw new Refusal(`cannot list the departures in ${DEPARTURES_REL}: ${why}`, "fix the file and re-run.");
  }
}

/** Checks every result, then stores them for the FR, if one is named; a refusal stores nothing. */
function checkDesign(root: string, manifest: BestPracticesManifest, frId: string | undefined, files: string[], given: string[]): string[] {
  const documents = selectDocuments(manifest, files, root).map((doc) => {
    if ("refused" in doc) {
      throw new Refusal(
        `the selected document \`${doc.entry.name}\` cannot be read: ${doc.refused}.`,
        "fix the document or its manifest entry and re-run.",
      );
    }
    return doc;
  });
  const wanted = `selected documents: ${documents.map((doc) => doc.entry.name).join(", ") || "none"}`;

  const answers = new Map<string, string>();
  for (const value of given) {
    const at = value.lastIndexOf("=");
    if (at === -1) refuseResult(`\`--result\` needs \`<document>=<result>\`, not \`${value}\`; ${wanted}.`);
    const name = value.slice(0, at);
    if (!documents.some((doc) => doc.entry.name === name)) refuseResult(`\`${name}\` is not a selected document; ${wanted}.`);
    if (answers.has(name)) refuseResult(`two results for \`${name}\`.`);
    answers.set(name, value.slice(at + 1));
  }
  const missing = documents.filter((doc) => !answers.has(doc.entry.name)); // mutation: design-missing
  if (missing.length > 0) {
    refuseResult(`no result for ${missing.map((doc) => `\`${doc.entry.name}\``).join(", ")}.`);
  }

  let rows: ReturnType<typeof departureRows> | undefined;
  const results: DesignResult[] = [];
  const table = ["| Document | Path | Result |", "| --- | --- | --- |"];
  const uncovered: string[] = [];
  for (const { entry, sha256 } of documents) {
    const answer = answers.get(entry.name);
    if (answer === undefined) continue;
    let cell = answer;
    if (PLAIN_RESULTS.includes(answer)) {
      results.push({ document: entry.name, sha256, result: answer as DesignResult["result"] });
    } else {
      const id = /^departs (\S+)$/.exec(answer)?.[1];
      if (id === undefined) {
        refuseResult(`the result for \`${entry.name}\` must be \`follows\`, \`not relevant\` or \`departs <id>\`.`);
      }
      rows ??= departureRows(root);
      const found = rows.find(({ row }) => row.id === id);
      const counts = found?.counts === true; // mutation: design-counts
      // A draft without an id has only rows that wait for one.
      if (!counts && !(frId === undefined && found?.waiting)) {
        const why = found?.reason ?? `It is not in ${DEPARTURES_REL}.`;
        refuseDeparture(`\`${id}\` for \`${entry.name}\` is no departure row that counts. ${why}`);
      }
      const row = found!.row;
      if (row.document !== entry.name) refuseDeparture(`\`${id}\` is a row for \`${row.document}\`, not \`${entry.name}\`.`);
      const own = files.filter((file) => selectEntriesForChangedFiles({ best_practices: [entry] }, [file]).length > 0);
      const open = own.filter((file) => !departureCovers(row, file)); // mutation: design-globs
      if (open.length === own.length) {
        refuseDeparture(`\`${id}\` covers ${row.files.join(", ")}, and the design names ${own.join(", ")}.`);
      }
      if (open.length > 0) uncovered.push(`\`${id}\` does not cover: ${open.join(", ")}`);
      cell = `departs ${id} (${row.fr || "no FR yet"}): "${collapse(row.quote).replaceAll("|", "\\|")}"`;
      results.push({ document: entry.name, sha256, result: "departs", departure: id });
    }
    table.push(`| ${entry.name} | ${entry.path} | ${cell} |`);
  }

  const lines = [...(documents.length === 0 ? [noneSelected(root, files)] : table), ...(uncovered.length === 0 ? [] : ["", ...uncovered])];
  if (frId === undefined) return [...lines, "not stored: run this again with `--fr` once the FR has an id"];
  ensureDptGitignore(root);
  const path = designRecordPath(root, frId);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify({ fr: frId, files, results }, null, 2)}\n`);
  return lines;
}

const DESIGN_USAGE =
  'usage: bun best_practices_departure.ts design --file <path>... [--result "<document>=<result>"...] [--fr <FR id>] [--root <dir>]';

/** Null on a usage error. */
function parseDesignArgs(args: string[]) {
  const single = new Map<string, string>();
  const names: string[] = [];
  const results: string[] = [];
  for (let i = 0; i < args.length; i += 2) {
    const option = args[i]!;
    const value = args[i + 1];
    if (value === undefined || value.startsWith("--")) return null;
    if (option === "--result") results.push(value);
    else if (option === "--file") names.push(value);
    else if (["--fr", "--root"].includes(option) && !single.has(option)) single.set(option, value);
    else return null;
  }
  if (names.length === 0) return null;
  return { names, fr: single.get("--fr"), results, root: single.get("--root") };
}

async function design(args: string[]): Promise<void> {
  const parsed = parseDesignArgs(args);
  if (parsed === null) {
    console.error(DESIGN_USAGE);
    process.exit(2);
  }
  const { fr, results } = parsed;
  await printed(async () => {
    const root = parsed.root ?? projectRootOf(process.cwd());
    // With no manifest, nothing else is read or checked.
    const manifest = readManifest(join(root, "specs"));
    if (manifest.best_practices.length === 0) return [NO_MANIFEST];
    const files = designFiles(root, parsed.names);
    if (fr === undefined && results.length === 0) {
      const selected = selectDocuments(manifest, files, root).map(formatSelectedDocument);
      return selected.length === 0 ? [noneSelected(root, files)] : selected;
    }
    return checkDesign(root, manifest, fr === undefined ? undefined : await frOf(root, fr), files, results);
  });
}

// The consent: `ask` prints the question about one departure, and `approve`
// writes its row when the operator said yes.

type Departure = Omit<DepartureRow, "id" | "approved" | "date">;

const CONSENT = "best-practices-departure";
const ASK_AGAIN = "run `ask` with the same values, ask its question as printed, and run `approve` after the answer.";

function refuseValue(reason: string): never {
  throw new Refusal(reason, "fix the value and run `ask` again.", CONSENT);
}

function refuseConsent(reason: string): never {
  throw new Refusal(reason, ASK_AGAIN, CONSENT);
}

function refuseReceipt(reason: string): never {
  throw new Refusal(reason, "make `.dpt/ledger` a folder that can be written, and run the same command again.", CONSENT);
}

/** Line breaks, control characters, characters that change the direction of text, and invisible ones. */
const UNREADABLE = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}\p{Default_Ignorable_Code_Point}\u2800]/u;
/** Invisible, but some scripts and emoji are not written without them. */
const JOINERS = /[\u200c\u200d\p{Variation_Selector}]/gu;

function checkReadable(name: string, given: string, most: number): void {
  const text = ["quote", "reason"].includes(name) ? given.replace(JOINERS, "") : given;
  if (text.trim() === "") refuseValue(`the ${name} is empty.`);
  const unreadable = UNREADABLE.test(text); // mutation: readable
  if (unreadable) refuseValue(`the ${name} must be one line without control, text-direction or invisible characters.`);
  const tooLong = given.length > most; // mutation: length
  if (tooLong) refuseValue(`the ${name} is longer than ${most} characters.`);
}

/** Paths no project has, as deep as the glob. A glob that matches one of them says nothing about which files it means. */
function madeUpPaths(glob: string): string[] {
  const deep = `${"zq7/".repeat(Math.max(2, glob.split("/").length - 1))}pj4`;
  return ["zq7kx", "zq7/kx2", deep].flatMap((path) => [path, `${path}.w9vjq`]);
}

function checkDeparture(root: string, manifest: BestPracticesManifest, v: Departure): void {
  checkReadable("reason", v.reason, 300);
  checkReadable("quote", v.quote, 600);
  let files: Set<string> | undefined;
  if (v.files.length === 0) refuseValue("no file is named: pass at least one `--glob`.");
  for (const glob of v.files) {
    checkReadable("glob", glob, 600);
    const absolute = /^([/\\~]|[A-Za-z]:)/.test(glob); // mutation: absolute-glob
    if (absolute) refuseValue(`the glob \`${glob}\` is an absolute path.`);
    const outside = glob.split(/[\\/]/).includes(".."); // mutation: outside-glob
    if (outside) refuseValue(`the glob \`${glob}\` leads outside the project.`);
    const plain = glob.replace(/^(\.\/)+/, "");
    const pattern = globToRegExp(plain);
    // Such characters stand for themselves, so they are fine only in the path of a real file.
    const syntax = /[{[]|^!/.test(plain) && ![...(files ??= projectFiles(root, resolveBestPracticesBase(root)))].some((path) => pattern.test(path)); // mutation: glob-syntax
    if (syntax) refuseValue(`the glob \`${glob}\` matches no file: \`{\`, \`[\` and a leading \`!\` have no special meaning here. Pass several \`--glob\`.`);
    const coversAll = madeUpPaths(plain).some((path) => pattern.test(path)); // mutation: covers-all
    if (coversAll) refuseValue(`the glob \`${glob}\` covers every file, or every file of a folder level.`);
  }
  checkReadable("list of globs", v.files.join(" "), 600);
  if (LOCAL_PATH.test(v.reason)) refuseValue("the reason holds an absolute path.");
  const entry = manifest.best_practices.find((e) => e.name === v.document);
  if (entry === undefined) refuseValue(`the document \`${v.document}\` is not registered in ${MANIFEST_REL}.`);
  const problem = quoteProblem(readDocument(root, entry.path), v.quote);
  if (problem !== null) refuseValue(problem);
}

function departureQuestion(id: string, v: Departure): AskedQuestion {
  const files = v.files.map((glob) => JSON.stringify(glob)).join(", ");
  return {
    question:
      `May the project depart from a rule of its best-practices document ${JSON.stringify(v.document)}? ` +
      `Rule: ${JSON.stringify(v.quote)}. Reason: ${JSON.stringify(v.reason)}. Files: ${files}. ${v.fr === "" ? "This is for the FR being drafted" : `FR: ${v.fr}`}. Departure: ${id}.`,
    header: "Departure",
    multiSelect: false,
    options: [
      { label: `Approve ${id}`, description: "The named files may depart from this rule, for this FR and later ones." },
      { label: "Follow the document", description: "No departure: the work follows the rule." },
    ],
  };
}

/** The departures text with this row in it; every other line stays as it is. */
function withRow(text: string | null, row: DepartureRow): string {
  if (text === null || text.trim() === "") return renderDeparturesText([row]);
  const [header, ...added] = renderDeparturesText([row]).split("\n");
  if (!parseDeparturesText(text).some((r) => r.id === row.id)) {
    const opened = text.replace(/^departures: \[\][ \t]*$/m, header!);
    let end = opened.length;
    while (opened[end - 1] === "\n") end--;
    return `${opened.slice(0, end)}\n${added.join("\n")}`;
  }
  const lines = text.split("\n");
  const starts = lines.flatMap((line, i) => (/^ +- /.test(line) ? [i] : []));
  const at = lines.findIndex((line) => new RegExp(`^( +-| ) +id: *${row.id}\\s*$`).test(line));
  const from = starts.filter((i) => i <= at).at(-1)!;
  const to = starts.find((i) => i > at) ?? lines.length;
  return lines
    .map((line, i) =>
      i < from || i >= to ? line : line.replace(/^((?: +-| ) +(fr|approved|date):).*?(\r?)$/, (_, start, key, end) => `${start} ${row[key as "fr" | "approved" | "date"] || EMPTY}${end}`),
    )
    .join("\n");
}

function writeRow(root: string, rows: DepartureRow[], row: DepartureRow): void {
  const path = join(root, DEPARTURES_REL);
  const next = withRow(existsSync(path) ? readFileSync(path, "utf8") : null, row);
  const wanted = rows.some((r) => r.id === row.id) ? rows.map((r) => (r.id === row.id ? row : r)) : [...rows, row];
  if (!isDeepStrictEqual(parseDeparturesText(next), wanted)) {
    throw new Refusal(`the row cannot be written into ${DEPARTURES_REL} without changing another line.`, "tidy the file and run this again.", CONSENT);
  }
  // Written elsewhere and renamed, so nobody reads half of it. A link stays a link.
  const target = existsSync(path) ? realpathSync(path) : path;
  try {
    replaceFile(target, next, `${departuresLockPath(root)}.${process.pid}.tmp`);
  } catch (e) {
    throw new Refusal(`the row cannot be written into ${DEPARTURES_REL}: ${e instanceof Error ? e.message : String(e)}.`, "make the file and its folder writable, and run the same command again.", CONSENT);
  }
}

/**
 * The draft lies in `.dpt/`, where git ignores what a killed run leaves. A rename
 * cannot cross disks, so only then the draft lies beside the file.
 */
function replaceFile(target: string, text: string, draft: string): void {
  try {
    writeFileSync(draft, text);
    renameSync(draft, target);
  } catch (e) {
    const beside = `${target}.${process.pid}.tmp`;
    if ((e as NodeJS.ErrnoException).code !== "EXDEV" || draft === beside) throw e;
    replaceFile(target, text, beside);
  } finally {
    rmSync(draft, { force: true });
  }
}

/** Holds the departures file from reading its rows to the last write. */
function holdingRows(root: string, means: string, work: () => string[]): Promise<string[]> {
  return withLock(root, departuresLockPath(root), means, work);
}

async function consent(verb: "ask" | "approve", root: string, values: Omit<Departure, "fr">, typed: string | undefined): Promise<string[]> {
  const manifest = readManifest(join(root, "specs"));
  if (manifest.best_practices.length === 0) return [NO_MANIFEST];
  const given: Departure = { ...values, fr: typed === undefined ? "" : await frOf(root, typed, CONSENT) };
  checkDeparture(root, manifest, given);
  const decide = () => decideDeparture(verb, root, given);
  return verb === "ask" ? decide() : holdingRows(root, "nothing is approved", decide);
}

function decideDeparture(verb: "ask" | "approve", root: string, given: Departure): string[] {
  const id = departureId(given);
  const { rows } = listDepartures(root);
  const known = rows.find(({ row }) => row.id === id);
  if (known?.counts) return [`already approved as \`${id}\` for \`${known.row.fr}\``];
  if (known?.waiting) {
    const next = given.fr === "" ? "" : `; run \`assign --id ${id} --fr ${given.fr}\``;
    return [`already approved as \`${id}\`, no FR assigned yet${next}`];
  }
  // One row covers every FR, so it keeps the FR it was first approved for.
  const departure = { ...given, fr: known?.row.fr || given.fr };
  const question = departureQuestion(id, departure);
  if (verb === "ask") return [JSON.stringify({ questions: [question] }, null, 2)];

  // A deleted row stays withdrawn until the operator says yes again.
  const before = approvalReceipts(root).filter((r) => r.subject === id).map((r) => Date.parse(r.createdAt));
  const last = before.length === 0 ? null : Math.max(...before); // mutation: answer-time
  const { approved, notes } = operatorApproval(root, { id, question, answersKey: `best_practices_departure.${given.document}`, last }, refuseConsent);
  const row: DepartureRow = { id, ...departure, approved, date: new Date().toISOString().slice(0, 10) };
  writeRow(root, rows.map((r) => r.row), row);
  storeReceipt(root, approvalOf(row), "nothing is approved, and the row in the file does not count", refuseReceipt);
  return [`approved: ${id} (${approved})`, ...notes];
}

function refuseAssign(reason: string, remedy = "delete the row, then ask and approve again."): never {
  throw new Refusal(reason, remedy, CONSENT);
}

/** Gives an approved row without an FR its FR, once per approval. */
async function assign(root: string, id: string, typed: string): Promise<string[]> {
  if (readManifest(join(root, "specs")).best_practices.length === 0) return [NO_MANIFEST];
  const fr = await frOf(root, typed, CONSENT);
  return holdingRows(root, "no FR is assigned", () => assignRow(root, id, fr));
}

function assignRow(root: string, id: string, fr: string): string[] {
  const { rows } = listDepartures(root);
  const known = rows.find(({ row }) => row.id === id);
  if (known === undefined) refuseAssign(`\`${id}\` is not in ${DEPARTURES_REL}.`, "run `ask` and `approve` for the departure.");
  if (known.counts) {
    const theirs = known.row.fr;
    return [theirs === fr ? `already assigned: ${id} to ${fr}` : `nothing to assign: \`${id}\` counts for \`${theirs}\`, and it covers other FRs too`];
  }
  if (!known.waiting) refuseAssign(`\`${id}\` has no valid approval in this checkout that waits for an FR. ${known.reason}`);

  const digest = departureDigest(known.row);
  const approval = approvalName(approvalReceipts(root).filter((r) => digestOf(r) === digest).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1)!);
  const taken = assignments(root).find((a) => a.approval === approval && a.fr !== fr); // mutation: assign-once
  if (taken !== undefined) {
    refuseAssign(`the approval of \`${id}\` was already used for \`${taken.fr}\`.`, `run \`assign\` with \`${taken.fr}\`. If that FR is wrong, delete the row, then ask and approve again.`);
  }
  const row: DepartureRow = { ...known.row, fr };
  // The receipt first: a run that stops here is finished by the same command.
  const evidence = { digest: departureDigest(row), approval, fr };
  storeReceipt(root, { ...approvalOf(row), decision: ASSIGN_DECISION, evidence }, "no FR is assigned", refuseReceipt);
  writeRow(root, rows.map((r) => r.row), row);
  return [`assigned: ${id} to ${fr}`];
}

const CONSENT_USAGE =
  "usage: bun best_practices_departure.ts ask|approve --document <name> --quote <sentence> --reason <text> --glob <glob>... [--fr <FR id>] [--root <dir>]";
const ASSIGN_USAGE = "usage: bun best_practices_departure.ts assign --id <departure id> --fr <FR id> [--root <dir>]";

function runAssign(args: string[]): Promise<void> {
  const given = new Map<string, string>();
  let usable = args.length % 2 === 0;
  for (let i = 0; i + 1 < args.length; i += 2) {
    if (["--id", "--fr", "--root"].includes(args[i]!) && !given.has(args[i]!)) given.set(args[i]!, args[i + 1]!);
    else usable = false;
  }
  const [id, fr] = [given.get("--id"), given.get("--fr")];
  if (!usable || id === undefined || fr === undefined) {
    console.error(ASSIGN_USAGE);
    process.exit(2);
  }
  return printed(() => assign(given.get("--root") ?? projectRootOf(process.cwd()), id, fr));
}

/** Prints the lines of a command, or its refusal with exit 1. */
async function printed(command: () => Promise<string[]>): Promise<void> {
  try {
    console.log((await command()).join("\n"));
  } catch (e) {
    if (!isShapeError(e) && !(e instanceof Refusal)) throw e;
    console.error(e.message);
    process.exit(1);
  }
}

function runConsent(verb: "ask" | "approve", args: string[]): Promise<void> {
  const single = new Map<string, string>();
  const files: string[] = [];
  let usable = args.length % 2 === 0;
  for (let i = 0; i + 1 < args.length; i += 2) {
    const [option, value] = [args[i]!, args[i + 1]!];
    if (option === "--glob") files.push(value);
    else if (["--document", "--quote", "--reason", "--fr", "--root"].includes(option) && !single.has(option)) single.set(option, value);
    else usable = false;
  }
  const [document, quote, reason, fr] = ["--document", "--quote", "--reason", "--fr"].map((option) => single.get(option));
  if (!usable || document === undefined || quote === undefined || reason === undefined) {
    console.error(CONSENT_USAGE);
    process.exit(2);
  }
  return printed(() => consent(verb, single.get("--root") ?? projectRootOf(process.cwd()), { document, quote, reason, files }, fr));
}

// CLI: `list [<root>]`, `design`, `ask`, `approve` and `assign`. Only `approve`
// writes an approval, and only for a yes of the operator that the transcript
// holds. `assign` adds the FR to such an approval.
const verb = import.meta.main ? process.argv[2] : undefined;
if (verb === "design") {
  void design(process.argv.slice(3));
} else if (verb === "ask" || verb === "approve") {
  void runConsent(verb, process.argv.slice(3));
} else if (verb === "assign") {
  void runAssign(process.argv.slice(3));
} else if (import.meta.main) {
  const [, given, ...extra] = process.argv.slice(2);
  if (verb !== "list" || extra.length > 0) {
    console.error("usage: bun best_practices_departure.ts list [<root>]");
    process.exit(2);
  }
  try {
    const root = given ?? projectRootOf(process.cwd());
    if (readManifest(join(root, "specs")).best_practices.length === 0) {
      console.log(NO_MANIFEST);
    } else {
      const { base, notes, rows } = listDepartures(root);
      console.log([formatBaseLine(base), ...notes].join("\n"));
      for (const { row, counts, reason } of rows) {
        console.log(`${row.id} ${row.document}: ${counts ? "counts" : `does not count: ${reason}`}`);
      }
    }
  } catch (e) {
    if (!isShapeError(e)) throw e;
    console.error(e.message);
    process.exit(1);
  }
}
