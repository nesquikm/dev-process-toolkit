// STE-984 — the texts it adds to skills/tdd/SKILL.md, for the freeze test (AC-STE-738.3).
// Each pair is [the text now, the text it replaced].
export const TDD_STE984_TEXTS: [string, string][] = [
  ["(it is no analysis), and for the implementer the AC id — no", "(it is no analysis) — no"],
  [
    "\nAn implementer's retry has the AC id on a line of its own, written as in its first prompt (`AC-<prefix>.<N>`): below the best-practices block, above the text of the template. A retry of any other role has no such line.\n",
    "",
  ],
  ["below the § 1 block, and the AC id for the implementer.", "below the § 1 block."],
];

/** The file before STE-984; each text must be there exactly once. */
export function beforeSte984(text: string): string {
  return TDD_STE984_TEXTS.reduce((rest, [now, before]) => {
    const parts = rest.split(now);
    if (parts.length !== 2) throw new Error(`an STE-984 text is there ${parts.length - 1} times, not once`);
    return parts.join(before);
  }, text);
}
