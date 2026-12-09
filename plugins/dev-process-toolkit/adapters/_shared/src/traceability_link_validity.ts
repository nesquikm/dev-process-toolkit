// traceability_link_validity — /gate-check probe (STE-111 AC-STE-111.4).
//
// Every `frs/<id>.md` reference in `specs/requirements.md` and any
// `specs/plan/<M>.md` (active milestone plan) MUST resolve to an existing
// file under `specs/frs/<id>.md` OR `specs/frs/archive/<id>.md`.
// Catches broken-link drift that /spec-archive's rewrite step is meant
// to prevent.
//
// STE-924: HTML comments are blanked before matching. A comment does not
// render, so it holds no link — and the requirements template's own guidance
// comment names an example FR path that failed every fresh project's first
// gate. Blanking keeps newlines, so a reported line number stays the real one.
// Amended by AC-STE-924.1 (M_29ab3f)

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

// Match `frs/<id>.md` anywhere — covers `[text](frs/X.md)`, `[text](./frs/X.md)`,
// bare `frs/X.md` mentions, and `frs/archive/X.md` (allow form, then verified).
const FRS_REF_RE = /\b(?:\.\/)?frs(?:\/archive)?\/([A-Za-z0-9_-]+)\.md\b/g;

export interface TraceabilityLinkViolation {
  file: string;
  line: number;
  reason: string;
  note: string;
  message: string;
}

export interface TraceabilityLinkReport {
  violations: TraceabilityLinkViolation[];
}

function listActivePlans(root: string): string[] {
  const dir = join(root, "specs", "plan");
  if (!existsSync(dir)) return [];
  try {
    return readdirSync(dir)
      .filter((n) => n.endsWith(".md"))
      .map((n) => join(dir, n));
  } catch {
    return [];
  }
}

/** Inline code spans and fenced code lines as [start, end) offsets: a `<!--` shown as code opens no comment. Amended by AC-STE-924.1 (M_29ab3f) */
function codeRanges(content: string): Array<[number, number]> { // Amended by AC-STE-924.1 (M_29ab3f)
  const ranges: Array<[number, number]> = [];
  let off = 0;
  let fence: string | null = null;
  for (const line of content.split("\n")) {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence !== null || f) {
      ranges.push([off, off + line.length]);
      if (fence === null) fence = f![1]!;
      else if (f && f[1]![0] === fence[0] && f[1]!.length >= fence.length) fence = null;
    } else {
      const span = /(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)/g;
      for (let m = span.exec(line); m !== null; m = span.exec(line)) ranges.push([off + m.index, off + m.index + m[0].length]);
    }
    off += line.length + 1;
  }
  return ranges;
}

/**
 * Replace every `<!-- … -->` span's non-newline characters with spaces. A comment opens only at a
 * `<!--` outside code and closes at the first `-->` after it. Amended by AC-STE-924.1 (M_29ab3f)
 */
export function blankHtmlComments(content: string): string { // Amended by AC-STE-924.1 (M_29ab3f)
  const code = codeRanges(content);
  const inCode = (i: number): boolean => code.some(([a, b]) => i >= a && i < b);
  let out = "";
  let at = 0;
  for (;;) {
    let open = content.indexOf("<!--", at);
    while (open !== -1 && inCode(open)) open = content.indexOf("<!--", open + 4);
    if (open === -1) break;
    const close = content.indexOf("-->", open + 4);
    if (close === -1) break; // an unclosed comment blanks nothing (fail closed)
    out += content.slice(at, open) + content.slice(open, close + 3).replace(/[^\n]/g, " ");
    at = close + 3;
  }
  return out + content.slice(at);
}

function buildMessage(reason: string, file: string, frId: string): string {
  return [
    `traceability_link_validity: ${reason}`,
    `Remedy: rewrite the link in ${file} to point at the FR file's actual location ` +
      `(specs/frs/${frId}.md OR specs/frs/archive/${frId}.md). ` +
      `If the FR was archived after this link was written, run /spec-archive's rewrite step manually ` +
      `(plugins/dev-process-toolkit/adapters/_shared/src/spec_archive/rewrite_links.ts:rewriteArchiveLinks).`,
    `Context: file=${file}, fr=${frId}, probe=traceability_link_validity`,
  ].join("\n");
}

function scanFile(absPath: string, projectRoot: string): TraceabilityLinkViolation[] {
  if (!existsSync(absPath)) return [];
  let content: string;
  try {
    content = readFileSync(absPath, "utf-8");
  } catch {
    return [];
  }
  const violations: TraceabilityLinkViolation[] = [];
  const lines = blankHtmlComments(content).split("\n"); // Amended by AC-STE-924.1 (M_29ab3f)
  const rel = relative(projectRoot, absPath);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    FRS_REF_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = FRS_REF_RE.exec(line)) !== null) {
      const fullMatch = match[0]!;
      const frId = match[1]!;
      // Determine which path was claimed: live or archive.
      const claimedArchive = /\bfrs\/archive\//.test(fullMatch);
      const livePath = join(projectRoot, "specs", "frs", `${frId}.md`);
      const archivePath = join(projectRoot, "specs", "frs", "archive", `${frId}.md`);
      const liveExists = existsSync(livePath);
      const archiveExists = existsSync(archivePath);
      const targetPath = claimedArchive ? archivePath : livePath;
      if (!existsSync(targetPath)) {
        // Broken: claimed path doesn't exist. Suggest the alternative if it does.
        const reason = claimedArchive
          ? `${fullMatch} → ${archivePath} does not exist (live exists: ${liveExists ? "yes" : "no"})`
          : `${fullMatch} → ${livePath} does not exist (archive exists: ${archiveExists ? "yes" : "no"})`;
        violations.push({
          file: absPath,
          line: i + 1,
          reason,
          note: `${rel}:${i + 1} — ${reason}`,
          message: buildMessage(reason, rel, frId),
        });
      }
    }
  }
  return violations;
}

export async function runTraceabilityLinkValidityProbe(
  projectRoot: string,
): Promise<TraceabilityLinkReport> {
  const specsDir = join(projectRoot, "specs");
  if (!existsSync(specsDir)) return { violations: [] };

  const violations: TraceabilityLinkViolation[] = [];
  const requirements = join(specsDir, "requirements.md");
  violations.push(...scanFile(requirements, projectRoot));
  for (const planPath of listActivePlans(projectRoot)) {
    violations.push(...scanFile(planPath, projectRoot));
  }
  return { violations };
}
