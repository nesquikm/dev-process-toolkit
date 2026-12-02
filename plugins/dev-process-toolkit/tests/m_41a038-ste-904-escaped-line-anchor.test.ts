// STE-904 (M_41a038) — probes #41 (spec_research_result_shape) and #64
// (deps_research_result_shape) point at real lines of a JSON-escaped file.
//
// An escaped research block sits on one physical line of the file. When the
// probe decoded it before grading, each violation reports that physical line
// and names the decoded line in its reason. A plain LF file that is not decoded reports
// byte-identically to a96eb3da. Both probes grade a CRLF file like its LF
// twin, and ignore one leading BOM on the decoded text's first line.

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as decodeModule from "../adapters/_shared/src/research_result_decode";
import { decodePersistedResearchBlock } from "../adapters/_shared/src/research_result_decode";
import {
  SPEC_RESEARCH_BANNER,
  SPEC_RESEARCH_SECTIONS,
  runSpecResearchResultShapeProbe,
} from "../adapters/_shared/src/spec_research_result_shape";
import { DEPS_RESEARCH_BANNER, DEPS_RESEARCH_SECTIONS } from "../adapters/_shared/src/deps_research_result";
import { runDepsResearchResultShapeProbe } from "../adapters/_shared/src/deps_research_result_shape";
import { scratchDir } from "../adapters/_shared/src/dpt_paths";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const REPO_ROOT = join(PLUGIN_ROOT, "..", "..");

const SF = "```spec-research-result";
const DF = "```deps-research-result";
const ULID = "01JZZZZZZZZZZZZZZZZZZZZZZZ";
const SPEC_REL = `.dpt/scratch/${ULID}/spec-research-result.txt`;
const DEPS_REL = `.dpt/scratch/${ULID}/deps-research-result.txt`;
const SPEC_ID = "spec_research_result_shape";
const DEPS_ID = "deps_research_result_shape";

// ---------------------------------------------------------------------------
// Fixtures.
// ---------------------------------------------------------------------------

interface SpecOpts {
  banner?: boolean;
  h2?: string;
  close?: boolean;
  headings?: number;
  extraBullets?: number;
}

/** A spec-research block; defaults to the canonical shape. */
function specBlock(o: SpecOpts = {}): string {
  const l: string[] = [];
  l.push(o.banner === false ? "pre-block prose" : SPEC_RESEARCH_BANNER);
  l.push(SF);
  const n = o.headings ?? SPEC_RESEARCH_SECTIONS.length;
  for (let i = 0; i < n; i++) {
    l.push(i === 1 && o.h2 ? o.h2 : SPEC_RESEARCH_SECTIONS[i]!);
    l.push("- (none found)");
  }
  for (let i = 0; i < (o.extraBullets ?? 0); i++) l.push(`- extra bullet ${i}`);
  if (o.close !== false) l.push("```");
  l.push("");
  return l.join("\n");
}

function depsBlock(o: { banner?: boolean; h2?: string } = {}): string {
  const l: string[] = [];
  if (o.banner !== false) l.push(DEPS_RESEARCH_BANNER);
  l.push(DF);
  for (const [i, h] of DEPS_RESEARCH_SECTIONS.entries()) {
    l.push(i === 1 && o.h2 ? o.h2 : h);
    l.push("- (none found)");
  }
  l.push("```", "");
  return l.join("\n");
}

const quoted = (block: string): string => JSON.stringify(block);
const bare = (block: string): string => JSON.stringify(block).slice(1, -1);

interface V {
  line: number;
  reason: string;
  note: string;
  message: string;
}

function runProbe(kind: "spec" | "deps", content: string): V[] {
  const root = mkdtempSync(join(tmpdir(), "ste-904-anchor-"));
  try {
    const dir = scratchDir(root, ULID);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${kind}-research-result.txt`), content);
    const report =
      kind === "spec" ? runSpecResearchResultShapeProbe(root) : runDepsResearchResultShapeProbe(root);
    return report.violations.map((v) => ({ line: v.line, reason: v.reason, note: v.note, message: v.message }));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const spec = (content: string): V[] => runProbe("spec", content);
const deps = (content: string): V[] => runProbe("deps", content);

// Literal reasons (anchored independently of the probes).
const R_HEADING =
  "heading at this position is `## Prior Decisionz`; expected `## Prior Decisions` (canonical position 2)";
const R64_BANNER =
  "missing canonical banner line on the line immediately above ````deps-research-result` (expected: `> [dependency reference — sibling-package docs surfaced for context; verify against source before treating as authority]`)";

const WRONG = specBlock({ h2: "## Prior Decisionz" });

// ---------------------------------------------------------------------------
// AC-STE-904.1 — the shared helper exposes the escaped anchor.
// ---------------------------------------------------------------------------

type WithOrigin = (content: string, fenceOpen: string) => { text: string; escapedLine: number | null };

function withOrigin(content: string, fenceOpen: string): { text: string; escapedLine: number | null } {
  const fn = (decodeModule as Record<string, unknown>).decodePersistedResearchBlockWithOrigin;
  expect(typeof fn).toBe("function");
  return (fn as WithOrigin)(content, fenceOpen);
}

describe("AC-STE-904.1 — decodePersistedResearchBlockWithOrigin", () => {
  const BLOCK = specBlock();

  test("plain block → escapedLine null, text unchanged", () => {
    expect(withOrigin(BLOCK, SF)).toEqual({ text: BLOCK, escapedLine: null });
  });

  test("quoted → escapedLine 1, text decoded", () => {
    expect(withOrigin(quoted(BLOCK), SF)).toEqual({ text: BLOCK, escapedLine: 1 });
  });

  test("bare → escapedLine 1, text decoded", () => {
    expect(withOrigin(bare(BLOCK), SF)).toEqual({ text: BLOCK, escapedLine: 1 });
  });

  test("two leading blank lines + quoted + newline → escapedLine 3", () => {
    expect(withOrigin(`\n\n${quoted(BLOCK)}\n`, SF)).toEqual({ text: BLOCK, escapedLine: 3 });
  });

  test("BOM + quoted → escapedLine 1", () => {
    expect(withOrigin(`﻿${quoted(BLOCK)}`, SF)).toEqual({ text: BLOCK, escapedLine: 1 });
  });

  test("CRLF-wrapped quoted → escapedLine 2", () => {
    expect(withOrigin(`\r\n${quoted(BLOCK)}\r\n`, SF)).toEqual({ text: BLOCK, escapedLine: 2 });
  });

  test("broken escaping → escapedLine null, text unchanged", () => {
    const broken = `\\n${SF}\\n## Related FRs\\q\\n`;
    expect(withOrigin(broken, SF)).toEqual({ text: broken, escapedLine: null });
  });

  test("both probe modules import the helper from research_result_decode", () => {
    for (const mod of ["spec_research_result_shape.ts", "deps_research_result_shape.ts"]) {
      const src = readFileSync(join(PLUGIN_ROOT, "adapters", "_shared", "src", mod), "utf-8");
      expect(src).toMatch(
        /import\s*\{[^}]*\bdecodePersistedResearchBlockWithOrigin\b[^}]*\}\s*from\s*"\.\/research_result_decode"/,
      );
    }
  });
});

// ---------------------------------------------------------------------------
// AC-STE-904.2 — decodePersistedResearchBlock keeps its contract.
// ---------------------------------------------------------------------------

describe("AC-STE-904.2 — decodePersistedResearchBlock unchanged", () => {
  const BLOCK = specBlock();

  test("returns a string and decodes the new anchor inputs to the block", () => {
    expect(decodePersistedResearchBlock(quoted(BLOCK), SF)).toBe(BLOCK);
    expect(decodePersistedResearchBlock(bare(BLOCK), SF)).toBe(BLOCK);
    expect(decodePersistedResearchBlock(`\n\n${quoted(BLOCK)}\n`, SF)).toBe(BLOCK);
    expect(decodePersistedResearchBlock(`﻿${quoted(BLOCK)}`, SF)).toBe(BLOCK);
    expect(decodePersistedResearchBlock(`\r\n${quoted(BLOCK)}\r\n`, SF)).toBe(BLOCK);
    expect(decodePersistedResearchBlock(BLOCK, SF)).toBe(BLOCK);
  });

  test("tests/ste-898-research-result-decode.test.ts is unmodified vs a96eb3da", () => {
    const rel = "plugins/dev-process-toolkit/tests/ste-898-research-result-decode.test.ts";
    const base = Bun.spawnSync(["git", "show", `a96eb3da:${rel}`], { cwd: REPO_ROOT });
    expect(base.exitCode).toBe(0);
    expect(readFileSync(join(REPO_ROOT, rel), "utf-8")).toBe(base.stdout.toString());
  });
});

// ---------------------------------------------------------------------------
// AC-STE-904.3 / .4 — probe #41 anchors escaped violations on the physical line.
// ---------------------------------------------------------------------------

describe("AC-STE-904.3 — plain, quoted and bare forms of a wrong second heading", () => {
  test("plain: line 5, reason without the escaped label", () => {
    const v = spec(WRONG);
    expect(v.length).toBe(1);
    expect(v[0]!.line).toBe(5);
    expect(v[0]!.reason).toBe(R_HEADING);
    expect(v[0]!.reason).not.toContain("JSON-escaped");
  });

  test("quoted: exactly one violation at line 1 naming decoded line 5", () => {
    const v = spec(quoted(WRONG));
    expect(v.map((x) => [x.line, x.reason])).toEqual([[1, `${R_HEADING} (JSON-escaped file; decoded line 5)`]]);
  });

  test("bare: exactly one violation at line 1 naming decoded line 5", () => {
    const v = spec(bare(WRONG));
    expect(v.map((x) => [x.line, x.reason])).toEqual([[1, `${R_HEADING} (JSON-escaped file; decoded line 5)`]]);
  });
});

describe("AC-STE-904.4 — leading blank lines before the escaped payload", () => {
  test("'\\n\\n' + quoted + '\\n' → line 3, same reason as quoted", () => {
    const v = spec(`\n\n${quoted(WRONG)}\n`);
    expect(v.map((x) => [x.line, x.reason])).toEqual([[3, `${R_HEADING} (JSON-escaped file; decoded line 5)`]]);
  });
});

// ---------------------------------------------------------------------------
// AC-STE-904.5 — every #41 violation kind maps to the escaped line.
// ---------------------------------------------------------------------------

const AC5_TWINS: { name: string; block: string; expectedTwinLines: number[] }[] = [
  { name: "missing banner", block: specBlock({ banner: false }), expectedTwinLines: [2] },
  { name: "missing closing fence", block: specBlock({ close: false }), expectedTwinLines: [2] },
  { name: "wrong heading count", block: specBlock({ headings: 2 }), expectedTwinLines: [2] },
  { name: "over-cap", block: specBlock({ extraBullets: 25 }), expectedTwinLines: [1] },
];

describe("AC-STE-904.5 — escaped #41 variants report the escaped line", () => {
  for (const t of AC5_TWINS) {
    test(`${t.name}: quoted variant at line 1, reason = twin reason + decoded line`, () => {
      const twin = spec(t.block);
      expect(twin.map((x) => x.line)).toEqual(t.expectedTwinLines);
      const esc = spec(quoted(t.block));
      expect(esc.map((x) => [x.line, x.reason])).toEqual(
        twin.map((x) => [1, `${x.reason} (JSON-escaped file; decoded line ${x.line})`]),
      );
    });

    test(`${t.name}: leading-blank variant at line 3`, () => {
      const twin = spec(t.block);
      const esc = spec(`\n\n${quoted(t.block)}\n`);
      expect(esc.map((x) => [x.line, x.reason])).toEqual(
        twin.map((x) => [3, `${x.reason} (JSON-escaped file; decoded line ${x.line})`]),
      );
    });
  }
});

// ---------------------------------------------------------------------------
// AC-STE-904.8 — probe #64 anchors escaped violations on the physical line.
// ---------------------------------------------------------------------------

describe("AC-STE-904.8 — probe #64 escaped anchor", () => {
  test("'\\n\\n' + quoted block without banner → line 3, reason + ' (JSON-escaped file)'", () => {
    const v = deps(`\n\n${quoted(depsBlock({ banner: false }))}`);
    expect(v.map((x) => [x.line, x.reason])).toEqual([[3, `${R64_BANNER} (JSON-escaped file)`]]);
  });

  test("bare block without banner, no trailing newline → line 1, labelled reason", () => {
    const v = deps(bare(depsBlock({ banner: false })));
    expect(v.map((x) => [x.line, x.reason])).toEqual([[1, `${R64_BANNER} (JSON-escaped file)`]]);
  });

  test("plain violating file still reports line 1 and the bare parser reason", () => {
    const v = deps(depsBlock({ banner: false }));
    expect(v.map((x) => [x.line, x.reason])).toEqual([[1, R64_BANNER]]);
  });
});

// ---------------------------------------------------------------------------
// AC-STE-904.6 — line in range; note and message agree with line + reason.
// ---------------------------------------------------------------------------

const AC6_CASES: { name: string; kind: "spec" | "deps"; content: string }[] = [
  { name: "#41 plain wrong heading", kind: "spec", content: WRONG },
  { name: "#41 quoted wrong heading", kind: "spec", content: quoted(WRONG) },
  { name: "#41 bare wrong heading (no trailing newline)", kind: "spec", content: bare(WRONG) },
  { name: "#41 leading-blank quoted", kind: "spec", content: `\n\n${quoted(WRONG)}\n` },
  ...AC5_TWINS.map((t) => ({ name: `#41 quoted ${t.name}`, kind: "spec" as const, content: quoted(t.block) })),
  ...AC5_TWINS.map((t) => ({ name: `#41 bare ${t.name}`, kind: "spec" as const, content: bare(t.block) })),
  { name: "#41 CRLF wrong heading", kind: "spec", content: WRONG.replace(/\n/g, "\r\n") },
  { name: "#64 leading-blank quoted no banner", kind: "deps", content: `\n\n${quoted(depsBlock({ banner: false }))}` },
  { name: "#64 bare no banner (no trailing newline)", kind: "deps", content: bare(depsBlock({ banner: false })) },
  { name: "#64 plain no banner", kind: "deps", content: depsBlock({ banner: false }) },
];

describe("AC-STE-904.6 — violation line, note and message are self-consistent", () => {
  for (const c of AC6_CASES) {
    test(c.name, () => {
      const v = runProbe(c.kind, c.content);
      expect(v.length).toBeGreaterThan(0);
      const rel = c.kind === "spec" ? SPEC_REL : DEPS_REL;
      const id = c.kind === "spec" ? SPEC_ID : DEPS_ID;
      const physical = c.content.split("\n").length;
      for (const x of v) {
        expect(x.line).toBeGreaterThanOrEqual(1);
        expect(x.line).toBeLessThanOrEqual(physical);
        expect(x.note).toBe(`${rel}:${x.line} — ${x.reason}`);
        expect(x.message.split("\n")[0]).toBe(`${id}: ${x.note}`);
      }
    });
  }
});

// ---------------------------------------------------------------------------
// AC-STE-904.7 — non-decoded inputs report byte-identically to a96eb3da.
// Literals captured by running the a96eb3da modules on the same contents.
// ---------------------------------------------------------------------------

const SPEC_TAIL =
  "\nRemedy: re-run the parent skill (/brainstorm or /spec-write); if the violation persists, the spec-researcher subagent or its forked skill (skills/spec-research/SKILL.md) has drifted from the STE-230 output contract. Check the canonical banner line, the three section headings (## Related FRs / ## Prior Decisions / ## Reusable ACs / Patterns), and the ≤ 25-line cap." +
  `\nContext: file=${SPEC_REL}, probe=spec_research_result_shape, severity=error`;
const DEPS_TAIL =
  "\nRemedy: re-run the parent skill (/brainstorm or /spec-write); if the violation persists, the deps-researcher subagent or its forked skill (skills/deps-research/SKILL.md) has drifted from the STE-301 output contract. Check the canonical banner line, the three section headings (## Relevant Packages / ## API Surface Highlights / ## Reusable Patterns), the optional ## Missing deps subsection, and the ≤ 25-line cap." +
  `\nContext: file=${DEPS_REL}, probe=deps_research_result_shape, severity=error`;

function a96(rel: string, id: string, tail: string, line: number, reason: string): V {
  const note = `${rel}:${line} — ${reason}`;
  return { line, reason, note, message: `${id}: ${note}${tail}` };
}

const AC7_ROWS: { name: string; kind: "spec" | "deps"; content: string; expected: V[] }[] = [
  {
    name: "#41 plain wrong heading",
    kind: "spec",
    content: WRONG,
    expected: [a96(SPEC_REL, SPEC_ID, SPEC_TAIL, 5, R_HEADING)],
  },
  {
    name: "#41 plain missing banner",
    kind: "spec",
    content: specBlock({ banner: false }),
    expected: [
      a96(
        SPEC_REL,
        SPEC_ID,
        SPEC_TAIL,
        2,
        "missing canonical banner line on the line immediately above ````spec-research-result` (expected: `> [historical reference — decisions below may be stale; use as background, not authority]`)",
      ),
    ],
  },
  {
    name: "#41 escaped-looking file that fails to decode",
    kind: "spec",
    content: `\\n${SF}\\n## Related FRs\\q\\n`,
    expected: [a96(SPEC_REL, SPEC_ID, SPEC_TAIL, 1, "missing opening fence ````spec-research-result`")],
  },
  {
    name: "#64 plain missing banner",
    kind: "deps",
    content: depsBlock({ banner: false }),
    expected: [a96(DEPS_REL, DEPS_ID, DEPS_TAIL, 1, R64_BANNER)],
  },
  {
    name: "#64 escaped-looking file that fails to decode",
    kind: "deps",
    content: `\\n${DF}\\n## Relevant Packages\\q\\n`,
    expected: [a96(DEPS_REL, DEPS_ID, DEPS_TAIL, 1, "missing opening fence ````deps-research-result`")],
  },
];

describe("AC-STE-904.7 — non-decoded inputs are byte-identical to a96eb3da", () => {
  for (const r of AC7_ROWS) {
    test(r.name, () => {
      const v = runProbe(r.kind, r.content);
      expect(v).toEqual(r.expected);
      for (const x of v) {
        expect(`${x.reason}${x.note}${x.message}`).not.toContain("JSON-escaped");
      }
    });
  }
});

// ---------------------------------------------------------------------------
// AC-STE-904.9 — probe #41 grades CRLF like LF.
// ---------------------------------------------------------------------------

const crlf = (s: string): string => s.replace(/\n/g, "\r\n");

describe("AC-STE-904.9 — CRLF line endings", () => {
  test("canonical block written with CRLF → 0 violations", () => {
    expect(spec(crlf(specBlock()))).toEqual([]);
  });

  test("canonical CRLF block as an escaped payload encoding \\r\\n → 0 violations", () => {
    const payload = quoted(crlf(specBlock()));
    expect(payload).toContain("\\r\\n");
    expect(spec(payload)).toEqual([]);
  });

  test("CRLF block with a wrong heading → same reason as its LF twin", () => {
    const v = spec(crlf(WRONG));
    expect(v.map((x) => [x.line, x.reason])).toEqual([[5, R_HEADING]]);
  });
});

// ---------------------------------------------------------------------------
// Fix round 1 — probe #64 grades CRLF like LF too.
// ---------------------------------------------------------------------------

const WRONG64 = depsBlock({ h2: "## API Surface Highlightz" });

describe("Fix round 1 — probe #64 CRLF line endings", () => {
  test("canonical deps block written with CRLF → 0 violations", () => {
    expect(deps(crlf(depsBlock()))).toEqual([]);
  });

  test("canonical CRLF deps block as an escaped payload encoding \\r\\n → 0 violations", () => {
    const payload = quoted(crlf(depsBlock()));
    expect(payload).toContain("\\r\\n");
    expect(deps(payload)).toEqual([]);
  });

  test("CRLF deps block with a wrong section → same line and reason as its LF twin", () => {
    const twin = deps(WRONG64);
    expect(twin.length).toBe(1);
    expect(twin[0]!.reason).not.toContain("missing opening fence");
    expect(deps(crlf(WRONG64)).map((x) => [x.line, x.reason])).toEqual(twin.map((x) => [x.line, x.reason]));
  });
});

// ---------------------------------------------------------------------------
// Fix round 1 — both probes ignore one leading BOM on the decoded text.
// ---------------------------------------------------------------------------

const BOM = "\uFEFF";

describe("Fix round 1 — leading BOM", () => {
  test("#41 BOM + canonical LF → 0 violations", () => {
    expect(spec(`${BOM}${specBlock()}`)).toEqual([]);
  });

  test("#41 BOM + canonical CRLF → 0 violations", () => {
    expect(spec(`${BOM}${crlf(specBlock())}`)).toEqual([]);
  });

  test("#41 BOM + wrong heading → LF twin's line and reason", () => {
    expect(spec(`${BOM}${WRONG}`).map((x) => [x.line, x.reason])).toEqual([[5, R_HEADING]]);
  });

  test("#64 BOM + canonical LF → 0 violations", () => {
    expect(deps(`${BOM}${depsBlock()}`)).toEqual([]);
  });

  test("#64 BOM + canonical CRLF → 0 violations", () => {
    expect(deps(`${BOM}${crlf(depsBlock())}`)).toEqual([]);
  });

  test("#64 BOM + wrong section → LF twin's line and reason", () => {
    const twin = deps(WRONG64);
    expect(twin.length).toBe(1);
    expect(deps(`${BOM}${WRONG64}`).map((x) => [x.line, x.reason])).toEqual(twin.map((x) => [x.line, x.reason]));
  });

  test("BOM + quoted escaped block keeps escapedLine computed on the raw content", () => {
    expect(spec(`${BOM}${quoted(WRONG)}`).map((x) => [x.line, x.reason])).toEqual([
      [1, `${R_HEADING} (JSON-escaped file; decoded line 5)`],
    ]);
  });
});

// ---------------------------------------------------------------------------
// AC-STE-904.10 — gate-check SKILL.md and its admissions file untouched.
// ---------------------------------------------------------------------------

describe("AC-STE-904.10 — no gate-check SKILL.md edit, no new admission", () => {
  test("skills/gate-check/SKILL.md is byte-identical to a96eb3da", () => {
    const rel = "plugins/dev-process-toolkit/skills/gate-check/SKILL.md";
    const base = Bun.spawnSync(["git", "show", `a96eb3da:${rel}`], { cwd: REPO_ROOT });
    expect(base.exitCode).toBe(0);
    expect(readFileSync(join(REPO_ROOT, rel), "utf-8")).toBe(base.stdout.toString());
  });

  test("tests/_m_d1e7b1_ste825_gate_check.ts is unchanged vs a96eb3da", () => {
    const rel = "plugins/dev-process-toolkit/tests/_m_d1e7b1_ste825_gate_check.ts";
    const base = Bun.spawnSync(["git", "show", `a96eb3da:${rel}`], { cwd: REPO_ROOT });
    expect(base.exitCode).toBe(0);
    expect(readFileSync(join(REPO_ROOT, rel), "utf-8")).toBe(base.stdout.toString());
  });
});
