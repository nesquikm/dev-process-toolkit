// STE-979: the instructions for the design check, in /spec-write and in the
// reference page it points to.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PLUGIN } from "./_m_be0bd0_fixture";

const read = (...rel: string[]) => readFileSync(join(PLUGIN, ...rel), "utf8");
const SKILL = read("skills", "spec-write", "SKILL.md");
const REFERENCE = read("docs", "best-practices-reference.md");

/** The text of one `## ` section; empty when it is not there. */
function section(doc: string, title: string): string {
  const from = doc.indexOf(`\n## ${title}\n`);
  const to = doc.indexOf("\n## ", from + 1);
  return from === -1 ? "" : doc.slice(from, to === -1 ? doc.length : to);
}

const GATE = "Present the FR draft to the user";
const sentences = (text: string) => text.split(/(?<=\.) (?=[A-Z])/).map((s) => s.trim());
/**
 * The skill's instruction, when it stands in the opening of § 0a: after that
 * heading and before its first step. An existing FR skips § 0b, and an edit of
 * the other spec files happens in § 3, but every run reads this opening.
 */
function sentence(skill: string): string | undefined {
  const from = skill.indexOf("\n### 0a. ");
  const to = skill.indexOf("\n1. ", from);
  return from === -1 || to === -1 ? undefined : sentences(skill.slice(from, to).split("\n").slice(2).join("\n")).find((s) => s.includes("§ Design check"));
}
/** The one about the table, when it stands in the gate's line before the draft is shown. */
function tableSentence(skill: string): string | undefined {
  const gate = skill.split("\n").find((line) => line.startsWith("4. **Draft acceptance gate")) ?? "";
  return sentences(gate.slice(0, gate.indexOf(GATE))).find((s) => s.includes("design check"));
}
const PARTS = [
  "When `specs/best-practices.yaml` has entries", "`docs/best-practices-reference.md`", "before the draft gate of a new FR", "before saving any edit",
  "Technical Design", "`technical-spec.md`", "`requirements.md`",
];
const lacks = (skill: string) => PARTS.filter((part) => !(sentence(skill) ?? "").includes(part));
const TABLE = "When the design check of § 0a ran, show its table in the draft.";

const STEPS: [string, string][] = [
  ["AC-STE-979.1", "before the draft gate of a new FR, and before it saves an edit to an FR's Technical Design, `technical-spec.md` or `requirements.md`"],
  ["AC-STE-979.2", 'best_practices_departure.ts" design --file <path> --result "<document>=<result>"'],
  ["AC-STE-979.3", "Put the table it prints into the draft"],
  ["AC-STE-979.4", "run `ask`, put its question to the operator, then run `approve` with the same values"],
  ["AC-STE-979.4", "Each departure is one question of its own."],
  ["AC-STE-979.4", 'When the operator chooses "Follow the document", change the design so that it follows the rule.'],
  ["AC-STE-979.4", 'delete the rows that were approved in this run and still hold `fr: ""`. Delete no other row.'],
  ["AC-STE-979.5", "When the prompt holds an answers line for that document, run `approve` before you ask, because asking ends the line."],
  ["AC-STE-979.5", "and there is no answers line, the design follows the document."],
  ["AC-STE-979.5", 'A general answer, such as "follow the repository\'s conventions", approves nothing.'],
  ["AC-STE-979.5", "Only when following the document makes a requested criterion impossible, stop with `RequiresInputRefusedError`, and name the document and the criterion."],
  ["AC-STE-979.11", "A new FR: leave `--fr` out until step 7."],
  ["AC-STE-979.4", "An edit of an existing FR: pass `--fr <FR id>` to `ask`, `approve` and `design` from the start."],
  ["AC-STE-979.4", "no FR belongs to these files, so pass the FR that will build the change, as `--fr <FR id>`. Without such an FR, the text follows the document, or the departure waits until the FR is written."],
  ["AC-STE-979.12", "run `assign` for each row"],
];
const missing = (reference: string) => STEPS.filter(([, text]) => !section(reference, "Design check").includes(text));

describe("AC-STE-979.8 two sentences in the skill, the steps in the reference", () => {
  test("AC-STE-979.1 and .3: the first stands in the opening of § 0a and names every occasion, the second shows the table at the gate", () => {
    expect(lacks(SKILL)).toEqual([]);
    expect(tableSentence(SKILL)).toBe(TABLE);
    expect(SKILL.match(/§ Design check/g)).toHaveLength(1);
  });

  test("the control: a sentence that is gone, late or without one part is noticed", () => {
    const own = sentence(SKILL)!;
    const without = SKILL.replace(`${own} `, "");
    expect(lacks(without)).toEqual(PARTS);
    // In § 0b, where an edit never reads it.
    expect(lacks(without.replace(TABLE, () => `${own} ${TABLE}`))).toEqual(PARTS);
    expect(lacks(without.replace("\n### 0b. ", () => `\n${own}\n### 0b. `))).toEqual(PARTS);
    expect(tableSentence(SKILL.replace(`${TABLE} `, ""))).toBeUndefined();
    expect(tableSentence(SKILL.replace(`${TABLE} `, "").replace(GATE, () => `${GATE}. ${TABLE}`))).toBeUndefined();
    for (const part of PARTS) expect(lacks(SKILL.replace(own, () => own.replace(part, "x")))).toContain(part);
  });

  test("the reference holds every step", () => {
    expect(missing(REFERENCE)).toEqual([]);
  });

  test.each(STEPS)("the control: %s, without %p", (ac, text) => {
    expect(missing(REFERENCE.replaceAll(text, "x"))).toEqual([[ac, text]]);
  });

  test("each verb the steps name is one the module has", () => {
    const module = read("adapters", "_shared", "src", "best_practices_departure.ts");
    for (const verb of ["design", "ask", "approve", "assign"]) expect(module).toContain(`verb === "${verb}"`);
  });
});
