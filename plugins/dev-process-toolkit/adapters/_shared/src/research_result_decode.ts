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

export function decodePersistedResearchBlock(content: string, fenceOpen: string): string {
  if (hasFenceLine(content, fenceOpen)) return content;
  const trimmed = content.trim();
  const decoded =
    trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')
      ? tryJsonString(trimmed)
      : tryJsonString(`"${trimmed}"`);
  if (decoded === null || !hasFenceLine(decoded, fenceOpen)) return content;
  return decoded;
}
