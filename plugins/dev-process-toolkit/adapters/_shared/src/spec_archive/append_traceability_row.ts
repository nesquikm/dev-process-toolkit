// append_traceability_row — STE-171 AC-STE-171.1 helper.
//
// Phase 4 § Milestone Archival calls this once per archived FR to append a
// shipped-AC row to the Traceability Matrix section of
// `specs/requirements.md`, found by its heading text, not a section number.
// The row shape is `| AC-<frId>.<lo>..<hi> | <impl-files> | <test-files> |`
// when the AC numbers form a contiguous range, otherwise comma-separated
// per-AC entries. Idempotent on re-run: an existing row mentioning any
// `AC-<frId>.` token is detected and not duplicated. A missing matrix
// heading or a missing requirements.md appends nothing (no throw, no
// synthetic section) and names why in `reason`.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface AppendResult {
  added: boolean;
  rowText: string | null;
  // Why no row was added; absent when one was — STE-884 AC-STE-884.3.
  reason?: "no-requirements-file" | "no-matrix-heading" | "already-present";
}

// Any `##` heading reading `Traceability Matrix`, ignoring case and an
// optional leading section number (`5.`, `§ 5`) — STE-884 AC-STE-884.1.
export const HEADING_RE = /^##[ \t]+(?:§[ \t]*)?(?:\d+\.?[ \t]+)?Traceability Matrix[ \t]*$/im;
const NEXT_HEADING_RE = /^##\s+\S/m;

function formatAcRange(frId: string, acNumbers: number[]): string {
  if (acNumbers.length === 0) return `AC-${frId}`;
  const sorted = [...acNumbers].sort((a, b) => a - b);
  const lo = sorted[0]!;
  const hi = sorted[sorted.length - 1]!;
  const isContiguous = sorted.every((n, i) => i === 0 || n === sorted[i - 1]! + 1);
  if (isContiguous) {
    return lo === hi ? `AC-${frId}.${lo}` : `AC-${frId}.${lo}..${hi}`;
  }
  return sorted.map((n) => `AC-${frId}.${n}`).join(", ");
}

export function locateMatrixSection(content: string): { sectionStart: number; sectionEnd: number } | null {
  const headingMatch = HEADING_RE.exec(content);
  if (!headingMatch) return null;
  const sectionStart = headingMatch.index + headingMatch[0].length;
  // Find the next `##` heading after the matrix heading (or EOF).
  const remainder = content.slice(sectionStart);
  const nextHeadingMatch = NEXT_HEADING_RE.exec(remainder);
  const sectionEnd = nextHeadingMatch ? sectionStart + nextHeadingMatch.index : content.length;
  return { sectionStart, sectionEnd };
}

export function appendTraceabilityRow(
  repoRoot: string,
  frId: string,
  acNumbers: number[],
  implFiles: string[],
  testFiles: string[],
): AppendResult {
  const reqPath = join(repoRoot, "specs", "requirements.md");
  if (!existsSync(reqPath)) return { added: false, rowText: null, reason: "no-requirements-file" };

  let content: string;
  try {
    content = readFileSync(reqPath, "utf-8");
  } catch {
    return { added: false, rowText: null, reason: "no-requirements-file" };
  }

  const section = locateMatrixSection(content);
  if (!section) return { added: false, rowText: null, reason: "no-matrix-heading" };

  const sectionBody = content.slice(section.sectionStart, section.sectionEnd);
  // Idempotency: any prior row carrying `AC-<frId>.` (with trailing dot or
  // end-of-token) means the FR has already been logged. Escape every regex
  // metacharacter in `frId` so unusual tracker-ID shapes (e.g., `+`, `(`)
  // don't fall through to a malformed regex.
  const escapedFrId = frId.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");
  const existingRowRe = new RegExp(`AC-${escapedFrId}\\.[0-9]`);
  if (existingRowRe.test(sectionBody)) {
    return { added: false, rowText: null, reason: "already-present" };
  }

  const acColumn = formatAcRange(frId, acNumbers);
  const implColumn = implFiles.length > 0 ? implFiles.join(", ") : "—";
  const testColumn = testFiles.length > 0 ? testFiles.join(", ") : "—";
  const row = `| ${acColumn} | ${implColumn} | ${testColumn} |`;

  // Append the row at the end of the section, before the next heading. Trim
  // trailing whitespace inside the section so the row sits flush with the
  // existing table; preserve a single trailing newline before the next
  // heading.
  const trimmedSection = sectionBody.replace(/\s+$/, "");
  const newSection = `${trimmedSection}\n${row}\n\n`;
  const next = content.slice(0, section.sectionStart) + newSection + content.slice(section.sectionEnd);

  writeFileSync(reqPath, next);
  return { added: true, rowText: row };
}

export type MergeResult = { merged: string[] } | { merged: []; reason: "no-row" };

/** The files one matrix cell names: comma-split, backticks stripped, `—` dropped. */
function cellFiles(cell: string): string[] {
  return cell
    .split(",")
    .map((f) => f.trim().replace(/^`|`$/g, ""))
    .filter((f) => f.length > 0 && f !== "—");
}

export interface FrRows {
  /** The whole file, split on newlines. */
  lines: string[];
  /** Indexes into `lines` of every matrix row for the FR, in file order. */
  rows: number[];
  /** Every file those rows name. */
  files: Set<string>;
}

/**
 * The Traceability Matrix rows for `frId`, or null when there is no matrix.
 * A row belongs to the FR when its first cell holds `AC-<frId>` followed by
 * no letter or digit: `| AC-X |` and `| AC-X.1..3 |` are X's, `| AC-X1.2 |`
 * is not.
 */
export function findFrRows(content: string, frId: string): FrRows | null {
  const section = locateMatrixSection(content);
  if (!section) return null;
  const escapedFrId = frId.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");
  const token = new RegExp(`\\bAC-${escapedFrId}(?![A-Za-z0-9])`);
  const lines = content.split("\n");
  const rows: number[] = [];
  const files = new Set<string>();
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const inSection = offset >= section.sectionStart && offset < section.sectionEnd;
    if (inSection && line.trim().startsWith("|")) {
      const cells = line.split("|");
      if (token.test(cells[1] ?? "")) {
        rows.push(i);
        for (const cell of cells.slice(2)) for (const f of cellFiles(cell)) files.add(f);
      }
    }
    offset += line.length + 1;
  }
  return { lines, rows, files };
}

/**
 * Merges each of `files` that no row of `frId` names into the FR's first
 * row. A `.test.` file goes to the Tests cell, any other file to the
 * Implementation cell. A cell holding only `—` is replaced; any other cell
 * keeps its bytes and gains `, <new files>`. The row's outer bytes stay as
 * they were: the text before its first pipe (indentation) and, when it ends
 * with a closing pipe, the text after it (trailing whitespace, a CRLF `\r`).
 * A row with no Tests cell gains one only when a test file is merged; merging
 * only implementation files never adds a Tests cell. Every other line stays
 * byte-identical. An FR with no row, or no matrix, changes nothing.
 */
export function mergeTraceabilityFiles(repoRoot: string, frId: string, files: string[]): MergeResult {
  const reqPath = join(repoRoot, "specs", "requirements.md");
  if (!existsSync(reqPath)) return { merged: [], reason: "no-row" };
  const found = findFrRows(readFileSync(reqPath, "utf-8"), frId);
  if (!found || found.rows.length === 0) return { merged: [], reason: "no-row" };
  const { lines, rows, files: named } = found;

  const merged = files.filter((f, k) => !named.has(f) && files.indexOf(f) === k);
  if (merged.length === 0) return { merged: [] };

  const first = rows[0]!;
  const line = lines[first]!;
  // A row ending with a closing pipe keeps the last split element (trailing
  // whitespace and a CRLF `\r`) as its tail; an unclosed row keeps only `\r`.
  const closed = line.trimEnd().endsWith("|");
  const split = (closed ? line : line.replace(/\r$/, "")).split("|");
  const cells = closed ? split.slice(0, -1) : split;
  const tail = closed ? split[split.length - 1]! : line.endsWith("\r") ? "\r" : "";
  const impl: string[] = [];
  const tests: string[] = [];
  for (const f of merged) (f.includes(".test.") ? tests : impl).push(f);
  const col = (raw: string, xs: string[]): string => {
    if (xs.length === 0) return raw;
    const kept = raw.trim();
    if (kept === "" || kept === "—") return ` ${xs.join(", ")} `;
    // The cell's trailing whitespace stays, byte for byte, after the new files.
    const body = raw.trimEnd();
    return `${body}, ${xs.join(", ")}${raw.slice(body.length)}`;
  };
  const lead = cells[0] ?? "";
  // Columns past Tests are kept as they were.
  const extra = cells.slice(4).map((c) => `${c}|`).join("");
  // A row that had no Tests cell gains one only when a test file is merged.
  const hasTests = cells.length >= 4;
  const testsCell = hasTests || tests.length > 0 ? `${col(hasTests ? cells[3]! : " — ", tests)}|` : "";
  lines[first] = `${lead}|${cells[1] ?? ""}|${col(cells[2] ?? " — ", impl)}|${testsCell}${extra}${tail}`;
  writeFileSync(reqPath, lines.join("\n"));
  return { merged };
}
