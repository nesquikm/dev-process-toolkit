// The one JSON object a hook prints when a pass carries a note (AC-STE-989.9).

import { expect } from "bun:test";

/** stdout is one object: the operator and the agent both get exactly the stderr text, and nothing decides the call. */
export function expectOnlyNote(r: { stdout: string; stderr: string }): void {
  const note = r.stderr.replace(/\n$/, "");
  expect(note).not.toBe("");
  const lines = r.stdout.split("\n");
  expect(lines.length, r.stdout).toBe(2); // the object and its line end
  expect(lines[1]).toBe("");
  expect(JSON.parse(lines[0]!)).toEqual({
    systemMessage: note,
    hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: note },
  });
}
