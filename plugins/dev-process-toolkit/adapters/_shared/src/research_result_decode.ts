// STE-898 — decode a persisted research-result block that was written out
// JSON-escaped (literal `\n` / `\"`), either as a quoted JSON string or with
// its outer quotes dropped. The decode is narrow: it fires only when no
// physical line already equals the opening fence AND the decoded text has
// such a line. Every other input comes back unchanged.

function hasFenceLine(text: string, fenceOpen: string): boolean {
  return text.split("\n").some((line) => line.replace(/\r$/, "") === fenceOpen);
}

function tryJsonString(text: string): string | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "string" ? value : null;
  } catch {
    return null;
  }
}

// 1-based number of the first line of `content.split("\n")` whose trim() is
// non-empty — where an escaped block starts in the file. 1 when none.
function firstNonBlankLine(content: string): number {
  const idx = content.split("\n").findIndex((line) => line.trim() !== "");
  return idx === -1 ? 1 : idx + 1;
}

export function decodePersistedResearchBlockWithOrigin(
  content: string,
  fenceOpen: string,
): { text: string; escapedLine: number | null } {
  if (hasFenceLine(content, fenceOpen)) return { text: content, escapedLine: null };
  const trimmed = content.trim();
  const decoded =
    trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')
      ? tryJsonString(trimmed)
      : tryJsonString(`"${trimmed}"`);
  if (decoded === null || !hasFenceLine(decoded, fenceOpen)) return { text: content, escapedLine: null };
  return { text: decoded, escapedLine: firstNonBlankLine(content) };
}

export function decodePersistedResearchBlock(content: string, fenceOpen: string): string {
  return decodePersistedResearchBlockWithOrigin(content, fenceOpen).text;
}
