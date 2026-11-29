import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendTraceabilityRow } from "../adapters/_shared/src/spec_archive/append_traceability_row";

// STE-884 — the traceability row finds its matrix by heading text, whatever
// its section number, and says why when it adds no row.

const pluginRoot = join(import.meta.dir, "..");
const skillPath = join(pluginRoot, "skills", "implement", "SKILL.md");
const referencePath = join(pluginRoot, "docs", "implement-reference.md");

function makeProject(files: Record<string, string>): { root: string; cleanup: () => void } {
  const root = mkdtempSync(join(tmpdir(), "trace-heading-"));
  for (const [path, content] of Object.entries(files)) {
    const dir = join(root, path.split("/").slice(0, -1).join("/"));
    if (dir !== root) mkdirSync(dir, { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

function requirementsWith(heading: string, extraRows: string[] = []): string {
  return [
    "# Requirements",
    "",
    "## 1. Overview",
    "",
    "A small invented widget catalogue.",
    "",
    heading,
    "",
    "| Requirement | Implementation | Tests |",
    "|-------------|---------------|-------|",
    ...extraRows,
    "",
    "## 9. Glossary",
    "",
    "Widget: a thing.",
    "",
  ].join("\n");
}

function readReq(root: string): string {
  return readFileSync(join(root, "specs", "requirements.md"), "utf-8");
}

/** The matrix section's body: from its heading up to the next `##` heading. */
function matrixBody(content: string, heading: string): string {
  const start = content.indexOf(heading);
  expect(start).toBeGreaterThan(-1);
  const rest = content.slice(start + heading.length);
  const next = rest.search(/^##\s/m);
  return next === -1 ? rest : rest.slice(0, next);
}

describe("AC-STE-884.1 — the matrix is found by its heading text", () => {
  const cases: Array<[string, string]> = [
    ["under § 5 with a dotted number", "## 5. Traceability Matrix"],
    ["under a section-sign number", "## § 5 Traceability Matrix"],
    ["under an unnumbered heading", "## Traceability Matrix"],
    ["in lower case", "## 5. traceability matrix"],
    ["in upper case", "## TRACEABILITY MATRIX"],
  ];
  for (const [label, heading] of cases) {
    test(`matrix ${label} (${heading}) gets the row inside its section`, () => {
      const ctx = makeProject({ "specs/requirements.md": requirementsWith(heading) });
      try {
        const result = appendTraceabilityRow(ctx.root, "WID-12", [1, 2, 3], ["src/widget.ts"], ["tests/widget.test.ts"]);
        expect(result.added).toBe(true);
        expect(result.rowText).toBe("| AC-WID-12.1..3 | src/widget.ts | tests/widget.test.ts |");
        const body = matrixBody(readReq(ctx.root), heading);
        expect(body).toContain("| AC-WID-12.1..3 | src/widget.ts | tests/widget.test.ts |");
      } finally {
        ctx.cleanup();
      }
    });
  }

  test("a heading that only contains the words is not the matrix", () => {
    const before = requirementsWith("## 5. Traceability Matrix Notes");
    const ctx = makeProject({ "specs/requirements.md": before });
    try {
      const result = appendTraceabilityRow(ctx.root, "WID-12", [1], ["a.ts"], ["a.test.ts"]);
      expect(result.added).toBe(false);
      expect(readReq(ctx.root)).toBe(before);
    } finally {
      ctx.cleanup();
    }
  });

  test("a level-3 heading is not the matrix", () => {
    const before = requirementsWith("### 5. Traceability Matrix");
    const ctx = makeProject({ "specs/requirements.md": before });
    try {
      const result = appendTraceabilityRow(ctx.root, "WID-12", [1], ["a.ts"], ["a.test.ts"]);
      expect(result.added).toBe(false);
      expect(readReq(ctx.root)).toBe(before);
    } finally {
      ctx.cleanup();
    }
  });
});

describe("AC-STE-884.2 — the § 6 fixtures return what they return today", () => {
  test("a § 6 matrix still gets its row, byte-for-byte placed before the next heading", () => {
    const heading = "## 6. Traceability Matrix";
    const ctx = makeProject({ "specs/requirements.md": requirementsWith(heading) });
    try {
      const result = appendTraceabilityRow(ctx.root, "WID-7", [1, 3], ["src/a.ts"], []);
      expect(result.added).toBe(true);
      expect(result.rowText).toBe("| AC-WID-7.1, AC-WID-7.3 | src/a.ts | — |");
      const expected = requirementsWith(heading).replace(
        "|-------------|---------------|-------|\n\n## 9. Glossary",
        "|-------------|---------------|-------|\n| AC-WID-7.1, AC-WID-7.3 | src/a.ts | — |\n\n## 9. Glossary",
      );
      expect(readReq(ctx.root)).toBe(expected);
    } finally {
      ctx.cleanup();
    }
  });

  test("a § 6 matrix with the row already present still adds nothing", () => {
    const before = requirementsWith("## 6. Traceability Matrix", ["| AC-WID-7.1 | src/a.ts | — |"]);
    const ctx = makeProject({ "specs/requirements.md": before });
    try {
      const result = appendTraceabilityRow(ctx.root, "WID-7", [1], ["src/a.ts"], []);
      expect(result.added).toBe(false);
      expect(result.rowText).toBeNull();
      expect(readReq(ctx.root)).toBe(before);
    } finally {
      ctx.cleanup();
    }
  });
});

describe("AC-STE-884.3 — AppendResult carries a reason", () => {
  test("missing requirements file reads no-requirements-file", () => {
    const ctx = makeProject({});
    try {
      const result = appendTraceabilityRow(ctx.root, "WID-1", [1], ["a.ts"], ["a.test.ts"]);
      expect(result.added).toBe(false);
      expect((result as { reason?: string }).reason).toBe("no-requirements-file");
    } finally {
      ctx.cleanup();
    }
  });

  test("missing matrix heading reads no-matrix-heading", () => {
    const before = "# Requirements\n\n## 1. Overview\n\nNo matrix in this invented file.\n";
    const ctx = makeProject({ "specs/requirements.md": before });
    try {
      const result = appendTraceabilityRow(ctx.root, "WID-1", [1], ["a.ts"], ["a.test.ts"]);
      expect(result.added).toBe(false);
      expect((result as { reason?: string }).reason).toBe("no-matrix-heading");
    } finally {
      ctx.cleanup();
    }
  });

  test("a row already present reads already-present", () => {
    const before = requirementsWith("## 5. Traceability Matrix", ["| AC-WID-1.1 | a.ts | a.test.ts |"]);
    const ctx = makeProject({ "specs/requirements.md": before });
    try {
      const result = appendTraceabilityRow(ctx.root, "WID-1", [1], ["a.ts"], ["a.test.ts"]);
      expect(result.added).toBe(false);
      expect((result as { reason?: string }).reason).toBe("already-present");
    } finally {
      ctx.cleanup();
    }
  });

  test("an added row carries no reason key at all", () => {
    const ctx = makeProject({ "specs/requirements.md": requirementsWith("## 6. Traceability Matrix") });
    try {
      const result = appendTraceabilityRow(ctx.root, "WID-1", [1], ["a.ts"], ["a.test.ts"]);
      expect(result.added).toBe(true);
      expect(Object.prototype.hasOwnProperty.call(result, "reason")).toBe(false);
    } finally {
      ctx.cleanup();
    }
  });
});

function archivalHygieneParagraph(): string {
  const body = readFileSync(skillPath, "utf8");
  const start = body.indexOf("**Archival hygiene**");
  expect(start).toBeGreaterThan(-1);
  const end = body.indexOf("**Advisory notes section", start);
  expect(end).toBeGreaterThan(start);
  return body.slice(start, end);
}

describe("AC-STE-884.4 — the archival-hygiene report renders the missing-matrix reasons as a warning row", () => {
  test("the paragraph names both reasons", () => {
    const para = archivalHygieneParagraph();
    expect(para).toContain("no-requirements-file");
    expect(para).toContain("no-matrix-heading");
  });

  test("the paragraph calls it a warning row", () => {
    const para = archivalHygieneParagraph();
    expect(para).toMatch(/warning row/i);
  });

  test("the warning row names the FR, the file and the reason", () => {
    const para = archivalHygieneParagraph();
    const at = para.search(/warning row/i);
    expect(at).toBeGreaterThan(-1);
    const near = para.slice(Math.max(0, at - 400), at + 400);
    expect(near).toMatch(/\bFR\b/);
    expect(near).toMatch(/specs\/requirements\.md|\bfile\b/);
    expect(near).toMatch(/\breason\b/i);
  });
});

/** Every line mentioning a traceability matrix (any case). */
function matrixMentions(text: string): string[] {
  return text.split("\n").filter((l) => /traceability matrix/i.test(l));
}

describe("AC-STE-884.5 — the skill and its reference say 'the Traceability Matrix section', never § 6", () => {
  test("SKILL.md describes the matrix as the Traceability Matrix section", () => {
    expect(readFileSync(skillPath, "utf8")).toContain("the Traceability Matrix section");
  });

  test("implement-reference.md describes the matrix as the Traceability Matrix section", () => {
    expect(readFileSync(referencePath, "utf8")).toContain("the Traceability Matrix section");
  });

  test("no traceability-matrix mention in SKILL.md says § 6", () => {
    const body = readFileSync(skillPath, "utf8");
    const offenders = matrixMentions(body).filter((l) => /§\s*6/.test(l));
    expect(offenders).toEqual([]);
    // The archival-hygiene count row must not pin § 6 either.
    expect(body).not.toMatch(/specs\/requirements\.md § 6/);
  });

  test("no traceability-matrix mention in implement-reference.md says § 6", () => {
    const body = readFileSync(referencePath, "utf8");
    const offenders = matrixMentions(body).filter((l) => /§\s*6/.test(l));
    expect(offenders).toEqual([]);
    expect(body).not.toMatch(/specs\/requirements\.md § 6/);
  });
});

// Phase 3 hardening (review finding): the heading match before this FR ended in `\s*$`, which
// accepted a CRLF line end. The new match must keep accepting it, or a Windows-saved file
// silently loses its row.
describe("AC-STE-884.1 hardening — a CRLF requirements file still finds its matrix", () => {
  test("## 5. Traceability Matrix with CRLF line ends gets the row", () => {
    const crlf = requirementsWith("## 5. Traceability Matrix").split("\n").join("\r\n");
    const ctx = makeProject({ "specs/requirements.md": crlf });
    try {
      const result = appendTraceabilityRow(ctx.root, "WID-12", [1, 2], ["src/widget.ts"], ["tests/widget.test.ts"]);
      expect(result.added).toBe(true);
      expect(result.reason).toBeUndefined();
      expect(readReq(ctx.root)).toContain("| AC-WID-12.1..2 | src/widget.ts | tests/widget.test.ts |");
    } finally {
      ctx.cleanup();
    }
  });
});
