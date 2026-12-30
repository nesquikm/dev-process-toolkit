// STE-988 (M_fa0afa) — terminal control codes do not change who wrote a message.

import { describe, expect, test } from "bun:test";

import { isOperatorRecord } from "../adapters/_shared/src/operator_record";

const record = (content: string) => ({ type: "user", message: { role: "user", content } });

const SEQUENCES: ReadonlyArray<[string, string]> = [
  ["CSI colour", "\x1b[1;31m"],
  ["CSI with a private parameter", "\x1b[?25l"],
  ["CSI erase", "\x1b[2J"],
  ["OSC ended by BEL", "\x1b]0;window title\x07"],
  ["OSC ended by ESC backslash", "\x1b]8;;file:///x\x1b\\"],
  ["DCS", "\x1bPq#0;2;0;0;0\x1b\\"],
  ["8-bit CSI", "\x9b31m"],
  ["single-character escape", "\x1bc"],
  ["single-character escape with a digit", "\x1b7"],
];

interface Text {
  name: string;
  head: string;
  tail: string;
  operator: boolean;
}

/** Each text is `head + tail`; a sequence goes between the two. */
const TEXTS: readonly Text[] = [
  { name: "before a harness tag", head: "", tail: "<task-notification>done</task-notification>", operator: false },
  { name: "inside a harness tag's name", head: "<task-noti", tail: "fication>done</task-notification>", operator: false },
  { name: "inside a harness sentence", head: "This session is being ", tail: "continued from a previous conversation.", operator: false },
  { name: "before an allowed tag", head: "", tail: "<command-name>/x</command-name>", operator: true },
  { name: "inside an allowed tag's name", head: "<command-", tail: "name>/x</command-name>", operator: true },
  { name: "inside the operator's own words", head: "please ", tail: "go on", operator: true },
];

describe("AC-STE-988.6 — the verdict is the same with and without terminal control sequences", () => {
  for (const text of TEXTS) {
    test(`control: ${text.name}, without a sequence`, () => {
      expect(isOperatorRecord(record(text.head + text.tail))).toBe(text.operator);
    });
    for (const [name, sequence] of SEQUENCES) {
      test(`${name} ${text.name}`, () => {
        expect(isOperatorRecord(record(text.head + sequence + text.tail))).toBe(text.operator);
      });
    }
  }
});

describe("AC-STE-988.6 — an unterminated OSC removes only its introducer", () => {
  test("a harness sentence after it still counts as the harness's", () => {
    expect(isOperatorRecord(record("\x1b]This session is being continued from a previous conversation."))).toBe(false);
  });
  test("a harness tag after it still counts as the harness's", () => {
    expect(isOperatorRecord(record("\x1b]<task-notification>done</task-notification>"))).toBe(false);
  });
  test("the operator's words after it still count as the operator's", () => {
    expect(isOperatorRecord(record("\x1b]please go on"))).toBe(true);
  });
});

describe("AC-STE-988.6 — a sequence that something else cuts short ends there, and the text after it counts", () => {
  const CUT: ReadonlyArray<[string, string]> = [
    ["OSC cut by CAN", "\x1b]0;title\x18"],
    ["OSC cut by SUB", "\x1b]0;title\x1a"],
    ["OSC cut by another escape", "\x1b]0;title\x1b[0m"],
    ["DCS cut by CAN", "\x1bPq#0\x18"],
    ["CSI cut by CAN", "\x1b[1;31\x18"],
    ["CSI cut by another escape", "\x1b[1;31\x1b[0m"],
  ];
  for (const [name, sequence] of CUT) {
    test(`${name}: a harness tag after it counts as the harness's, the operator's words as the operator's`, () => {
      const verdict = (tail: string) => isOperatorRecord(record(sequence + tail));
      expect([verdict("<task-notification>done</task-notification>"), verdict("please go on")]).toEqual([false, true]);
    });
  }
});

describe("AC-STE-988.6 — the time grows no faster than the length of the text", () => {
  const MEGABYTE = 1 << 20;
  const timed = (text: string): { operator: boolean; fast: boolean } => {
    const start = performance.now();
    const operator = isOperatorRecord(record(text));
    return { operator, fast: performance.now() - start < 2000 };
  };

  for (const [name, introducer] of [
    ["OSC", "\x1b]"],
    ["DCS", "\x1bP"],
  ] as const) {
    test(`one megabyte of unterminated ${name} introducers, then a harness tag`, () => {
      const text = introducer.repeat(MEGABYTE / 2) + "<task-notification>done</task-notification>";
      expect(timed(text)).toEqual({ operator: false, fast: true });
    }, 20_000);
  }

  test("one megabyte of CSI parameters without a final byte", () => {
    expect(timed("\x1b[" + "1;".repeat(MEGABYTE / 2))).toEqual({ operator: true, fast: true });
  }, 20_000);
});
