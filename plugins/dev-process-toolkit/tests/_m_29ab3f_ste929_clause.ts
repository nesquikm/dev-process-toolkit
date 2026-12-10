/**
 * STE-929 (M_29ab3f) — the driven-suppression clause gained one trailing sentence, in every
 * adopting SKILL.md at once. Frozen skill files admit exactly that sentence: the freezes grade
 * the file with it taken out, and anything else that moved still fails them.
 * Amended by AC-STE-929.3 (M_29ab3f)
 */
export const STE_929_CLAUSE_HEAD = "the orchestrator drives the next step in the same turn.";
export const STE_929_SENTENCE = " Under that marker, end the report with `Continuing with <next step>.` and start that step in the same turn.";

/** The file with the STE-929 sentence taken out once, right after the clause head; the input unchanged if it is not there exactly once. */
export function undoSte929(text: string): string {
  const added = STE_929_CLAUSE_HEAD + STE_929_SENTENCE;
  if (text.split(added).length !== 2) return text;
  return text.replace(added, STE_929_CLAUSE_HEAD);
}
