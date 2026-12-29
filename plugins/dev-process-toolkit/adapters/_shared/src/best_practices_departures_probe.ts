// best_practices_departures — /gate-check probe #92 (STE-977).
//
// Invariant (AC-STE-977.10): `specs/best-practices-departures.yaml` is well
// formed, and every row's document is still registered and still holds the
// row's quote. Each breach is one ERROR-severity violation. A row that only
// lacks an approval here (not at the base, no receipt) is a note: another
// checkout or CI never has the receipt. Such a note names the base, and a file
// broken at the base is said in a note beside it.
//
// Silent, and writes nothing, when the manifest is absent or empty. A malformed
// manifest is probe #76's (`best_practices_manifest_hygiene`) to report.
//
// The rows are graded by `listDepartures`, the reader behind the `list` verb, so
// the probe and `list` cannot disagree.

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { formatBaseLine } from "./best_practices_base";
import { BestPracticesDeparturesShapeError, DEPARTURES_REL, listDepartures } from "./best_practices_departure";
import { BestPracticesManifestShapeError, readManifest } from "./best_practices_manifest";

const PROBE = "best_practices_departures";

export interface BestPracticesDeparturesViolation {
  file: string;
  line: number;
  reason: string;
  note: string; // `file:line — reason` per STE-82
  message: string; // NFR-10 canonical multi-line shape
}

export interface BestPracticesDeparturesReport {
  violations: BestPracticesDeparturesViolation[];
  notes: string[];
}

function violation(
  file: string,
  line: number,
  reason: string,
  remedy: string,
  context: string,
): BestPracticesDeparturesViolation {
  return {
    file,
    line,
    reason,
    note: `${DEPARTURES_REL}:${line} — ${reason}`,
    message: [`${PROBE}: ${reason}`, `Remedy: ${remedy}`, `Context: ${context}, probe=${PROBE}`].join("\n"),
  };
}

/** 1-based line of the row's `id:` field; 1 when it cannot be found. */
function findIdLine(rawText: string, id: string): number {
  return rawText.split("\n").findIndex((line) => line.trim().replace(/^- +/, "") === `id: ${id}`) + 1 || 1;
}

/**
 * Call site: `/gate-check` conformance probe #92 + the STE-977 suite at
 * `tests/m_be0bd0-ste-977-probe.test.ts`.
 */
export async function runBestPracticesDeparturesProbe(
  projectRoot: string,
): Promise<BestPracticesDeparturesReport> {
  const violations: BestPracticesDeparturesViolation[] = [];
  const notes: string[] = [];
  const file = join(projectRoot, DEPARTURES_REL);
  let listed;
  try {
    if (readManifest(join(projectRoot, "specs")).best_practices.length === 0) return { violations, notes };
    if (!existsSync(file)) return { violations, notes };
    listed = listDepartures(projectRoot);
  } catch (err) {
    if (err instanceof BestPracticesManifestShapeError) return { violations, notes };
    if (!(err instanceof BestPracticesDeparturesShapeError)) throw err;
    violations.push(
      violation(
        file,
        err.line,
        err.reason,
        `fix ${DEPARTURES_REL} to conform to the departures schema and re-run.`,
        `file=${DEPARTURES_REL}`,
      ),
    );
    return { violations, notes };
  }

  const rawText = readFileSync(file, "utf8");
  const { base, rows } = listed;
  for (const { row, counts, stopped, reason } of rows) {
    if (counts) continue;
    const line = findIdLine(rawText, row.id);
    const what = `departure ${row.id} (${row.document}) does not count: ${reason}`;
    if (!stopped) {
      notes.push(`${DEPARTURES_REL}:${line} — ${what} ${formatBaseLine(base)}`);
      continue;
    }
    violations.push(
      violation(
        file,
        line,
        what,
        `delete the row from ${DEPARTURES_REL} to withdraw the departure, or restore the registered document and the quoted text.`,
        `file=${DEPARTURES_REL}, id=${row.id}`,
      ),
    );
  }
  // Said only beside a row's note: rows that all count depend on nothing at the base.
  if (notes.length > 0) notes.push(...listed.notes);
  return { violations, notes };
}

if (import.meta.main) {
  const report = await runBestPracticesDeparturesProbe(resolve(process.argv[2] || process.cwd()));
  for (const v of report.violations) console.log(v.message);
  for (const n of report.notes) console.log(n);
  process.exit(report.violations.length > 0 ? 1 : 0);
}
