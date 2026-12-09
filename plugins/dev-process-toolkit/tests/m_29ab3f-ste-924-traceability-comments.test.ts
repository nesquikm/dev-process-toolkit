// STE-924 (M_29ab3f) — probe #23 does not read links inside HTML comments.
//
// The requirements template's guidance comment names an example FR path, so a
// fresh /setup tree failed its first gate on a link that does not render.

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTraceabilityLinkValidityProbe } from "../adapters/_shared/src/traceability_link_validity";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const TEMPLATE = join(PLUGIN_ROOT, "templates", "spec-templates", "requirements.md.template");
const GATE_CHECK = join(PLUGIN_ROOT, "skills", "gate-check", "SKILL.md");

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "ste-924-"));
  dirs.push(root);
  mkdirSync(join(root, "specs", "frs"), { recursive: true });
  mkdirSync(join(root, "specs", "plan"), { recursive: true });
  for (const [rel, body] of Object.entries(files)) writeFileSync(join(root, rel), body);
  return root;
}

describe("STE-924 probe #23 skips HTML comments", () => {
  test("the shipped requirements template passes probe #23", async () => {
    const root = tree({ "specs/requirements.md": readFileSync(TEMPLATE, "utf-8") });
    const { violations } = await runTraceabilityLinkValidityProbe(root);
    expect(violations.map((v) => v.note)).toEqual([]);
  });

  test("a broken link outside a comment is still reported, on its real line", async () => {
    const body = ["# R", "<!--", "a comment", "over lines", "-->", "see [x](frs/missing.md)", ""].join("\n");
    const root = tree({ "specs/requirements.md": body });
    const { violations } = await runTraceabilityLinkValidityProbe(root);
    expect(violations).toHaveLength(1);
    expect(violations[0]!.line).toBe(6);
  });

  test("links inside one-line and multi-line comments are ignored, in requirements and plans", async () => {
    const body = [
      "# R",
      "<!-- e.g. belongs in `specs/frs/search.md` -->",
      "<!--",
      "  see frs/other.md",
      "-->",
      "text <!-- frs/inline.md --> more",
      "",
    ].join("\n");
    const root = tree({ "specs/requirements.md": body, "specs/plan/M1.md": body });
    const { violations } = await runTraceabilityLinkValidityProbe(root);
    expect(violations.map((v) => v.note)).toEqual([]);
  });

  test("a link after a comment on the same line is still read", async () => {
    const root = tree({ "specs/requirements.md": "<!-- x --> [y](frs/gone.md)\n" });
    const { violations } = await runTraceabilityLinkValidityProbe(root);
    expect(violations).toHaveLength(1);
    expect(violations[0]!.line).toBe(1);
  });

  test("a `<!--` and `-->` shown as inline code open no comment, so a link between them is read", async () => {
    const body = ["# R", "use `<!--` to open a comment,", "see [x](frs/NOPE-1.md)", "and `-->` closes it.", ""].join("\n");
    const root = tree({ "specs/requirements.md": body });
    const { violations } = await runTraceabilityLinkValidityProbe(root);
    expect(violations.map((v) => v.line)).toEqual([3]);
  });

  test("a `<!--` inside a fenced code block opens no comment either", async () => {
    const body = ["# R", "```html", "<!--", "```", "see [x](frs/NOPE-2.md)", "-->", ""].join("\n");
    const root = tree({ "specs/requirements.md": body });
    const { violations } = await runTraceabilityLinkValidityProbe(root);
    expect(violations.map((v) => v.line)).toEqual([5]);
  });

  test("the template names no frs path, and gate-check row #23 states the comment rule", () => {
    expect(readFileSync(TEMPLATE, "utf-8")).not.toMatch(/frs\/[A-Za-z0-9_-]+\.md/);
    const row = readFileSync(GATE_CHECK, "utf-8").split("\n").find((l) => l.includes("traceability_link_validity"));
    expect(row).toBeDefined();
    expect(row!).toContain("inside HTML comments are not read");
  });
});
