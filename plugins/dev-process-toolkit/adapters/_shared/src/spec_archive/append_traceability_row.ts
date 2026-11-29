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
const HEADING_RE = /^##[ \t]+(?:§[ \t]*)?(?:\d+\.?[ \t]+)?Traceability Matrix[ \t]*$/im;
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

function locateMatrixSection(content: string): { sectionStart: number; sectionEnd: number } | null {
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
