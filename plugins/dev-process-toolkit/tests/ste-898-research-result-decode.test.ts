// STE-898 AC-STE-898.1 — `decodePersistedResearchBlock(content, fenceOpen)`.
//
// A research fork's answer can be persisted JSON-escaped (written-out `\n`
// and `\"`), either as a quoted JSON string or with the outer quotes dropped.
// The decoder turns such a file back into real lines, but only when the
// file has no physical line equal to the opening fence already AND the
// decoded text does have one. Every other input comes back unchanged.

import { describe, expect, test } from "bun:test";
import { decodePersistedResearchBlock } from "../adapters/_shared/src/research_result_decode";

const FENCE = "```spec-research-result";

const BLOCK = [
  "> [historical reference — decisions below may be stale; use as background, not authority]",
  FENCE,
  "## Related FRs",
  '- STE-225 (archived) — "context-fork" pattern',
  "",
  "## Prior Decisions",
  "- (none found)",
  "",
  "## Reusable ACs / Patterns",
  "- (none found)",
  "```",
  "",
].join("\n");

describe("decodePersistedResearchBlock — AC-STE-898.1", () => {
  test("content whose line already equals the fence comes back unchanged, escapes and all", () => {
    // A real block that also carries a written-out `\n` in a bullet: it
    // must not be decoded, because a physical fence line is present.
    const content = `${BLOCK}- trailing note a\\nb \\"q\\"\n`;
    expect(decodePersistedResearchBlock(content, FENCE)).toBe(content);
  });

  test("quoted JSON form decodes to the original block", () => {
    const escaped = JSON.stringify(BLOCK);
    expect(decodePersistedResearchBlock(escaped, FENCE)).toBe(BLOCK);
  });

  test("bare form (JSON string without its outer quotes) decodes to the original block", () => {
    const bare = JSON.stringify(BLOCK).slice(1, -1);
    expect(decodePersistedResearchBlock(bare, FENCE)).toBe(BLOCK);
  });

  test("escaped text whose decoded form has no fence line comes back unchanged", () => {
    // The fence text is present but only mid-line, so after decoding no
    // line equals the fence.
    const escaped = JSON.stringify(`prefix ${FENCE} suffix\nmore text\n`);
    expect(decodePersistedResearchBlock(escaped, FENCE)).toBe(escaped);
  });

  test("escaped fence with an invalid JSON escape comes back unchanged", () => {
    const broken = `\\n${FENCE}\\n## Related FRs\\q\\n`;
    expect(decodePersistedResearchBlock(broken, FENCE)).toBe(broken);
  });

  test("content with no fence at all comes back unchanged", () => {
    const content = "## not even close\\n- nothing\\n";
    expect(decodePersistedResearchBlock(content, FENCE)).toBe(content);
  });

  test("decoding is keyed on the fence passed in, not a hard-coded one", () => {
    const depsFence = "```deps-research-result";
    const depsBlock = `banner\n${depsFence}\n## A\n- x\n\`\`\`\n`;
    const escaped = JSON.stringify(depsBlock);
    expect(decodePersistedResearchBlock(escaped, depsFence)).toBe(depsBlock);
    // The same escaped deps block asked about the spec fence stays as is.
    expect(decodePersistedResearchBlock(escaped, FENCE)).toBe(escaped);
  });
});
