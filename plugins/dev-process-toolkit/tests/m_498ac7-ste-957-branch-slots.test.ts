// STE-957 (M_498ac7) — a branch proposal never renders an empty milestone or
// ticket segment.
//
// Before: `buildBranchProposal` substituted `{N}` with "" when no milestone was
// passed, so `{type}/m{N}-{slug}` rendered `fix/m-merge-door` (dpt#192), and a
// full numeric token rendered twice prefixed (`mM19`). An empty `{ticket-id}`
// rendered `fix/-slug` the same way. The template selector itself was never
// at fault: it renders the six-hex Linear token correctly.
//
// AC coverage: AC-STE-957.1 – .7 (.8 is the build's mutation battery).

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import * as proposal from "../adapters/_shared/src/branch_proposal";
import { STE_957_INDEX, STE_957_NEW, STE_957_OLD, undoSte957 } from "./_m_5f3c43_ste738_implement_admissions";

const { buildBranchProposal, isCurrentBranchAcceptable, MILESTONE_BRANCH_TEMPLATE, TICKET_BRANCH_TEMPLATE } = proposal;
const PLUGIN = join(import.meta.dir, "..");

function render(milestone: string | undefined, template = MILESTONE_BRANCH_TEMPLATE, extra: Record<string, string> = {}): string {
  return buildBranchProposal({ template, type: "fix", slug: "merge-door", milestone, trackerId: "STE-9", ...extra });
}

/** The error the build adds, read off the module so a missing export fails by name. */
function errorClass(): new (...args: never[]) => Error {
  const cls = (proposal as Record<string, unknown>).UnresolvedBranchTokenError;
  expect(typeof cls).toBe("function");
  return cls as new (...args: never[]) => Error;
}

function thrown(fn: () => unknown): Error {
  try {
    fn();
  } catch (e) {
    return e as Error;
  }
  throw new Error("expected a throw, got a return");
}

describe("AC-STE-957.1 key-shaped milestone tokens render", () => {
  test("M_ef060c renders m_ef060c", () => {
    expect(render("M_ef060c")).toBe("fix/m_ef060c-merge-door");
  });
  test("a six-hex token made only of digits renders as a key, not a number", () => {
    expect(render("M_958969")).toBe("fix/m_958969-merge-door");
  });
});

describe("AC-STE-957.2 the full numeric token renders once", () => {
  test("M19 renders m19, never mM19", () => {
    expect(render("M19")).toBe("fix/m19-merge-door");
  });
  test("bare 19 still renders m19", () => {
    expect(render("19")).toBe("fix/m19-merge-door");
  });
});

describe("AC-STE-957.3 an unresolved {N} refuses", () => {
  for (const bad of [undefined, "", "ef060c", "M_", "M5-extra"]) {
    test(`milestone ${JSON.stringify(bad)} throws UnresolvedBranchTokenError naming {N}`, () => {
      const cls = errorClass();
      const e = thrown(() => render(bad));
      expect(e).toBeInstanceOf(cls);
      expect(e.message).toContain("{N}");
      const lines = e.message.split("\n");
      expect(lines.length).toBe(3);
      expect(lines[1]!.startsWith("Remedy: ")).toBe(true);
      expect(lines[2]!.startsWith("Context: ")).toBe(true);
    });
  }
  test("no rendered name ever holds /m-", () => {
    for (const m of ["19", "M19", "M_ef060c", "M_GK_78", "M_958969"]) expect(render(m)).not.toContain("/m-");
  });
});

describe("AC-STE-957.4 an unresolved {ticket-id} refuses", () => {
  test("neither trackerId nor shortUlid throws naming {ticket-id}", () => {
    const cls = errorClass();
    const e = thrown(() =>
      buildBranchProposal({ template: TICKET_BRANCH_TEMPLATE, type: "fix", slug: "xy" }),
    );
    expect(e).toBeInstanceOf(cls);
    expect(e.message).toContain("{ticket-id}");
    const lines = e.message.split("\n");
    expect(lines.length).toBe(3);
    expect(lines[1]!.startsWith("Remedy: ")).toBe(true);
    expect(lines[2]!.startsWith("Context: ")).toBe(true);
  });
  // Review round: each refusal's remedy names only values that fit its slot.
  test("the {ticket-id} remedy names a tracker id or short ULID, never a milestone token", () => {
    const e = thrown(() => buildBranchProposal({ template: TICKET_BRANCH_TEMPLATE, type: "fix", slug: "xy" }));
    const remedy = e.message.split("\n")[1]!;
    expect(remedy).toMatch(/tracker id/);
    expect(remedy).toMatch(/short ULID/);
    expect(remedy).not.toMatch(/milestone|M19|M_ef060c/);
  });
  test("the {N} remedy names milestone tokens, never a tracker id", () => {
    const e = thrown(() => render(undefined));
    const remedy = e.message.split("\n")[1]!;
    expect(remedy).toMatch(/milestone/);
    expect(remedy).not.toMatch(/tracker id|short ULID/);
  });
  test("empty strings count as absent", () => {
    const cls = errorClass();
    const e = thrown(() =>
      buildBranchProposal({ template: TICKET_BRANCH_TEMPLATE, type: "fix", slug: "xy", trackerId: "", shortUlid: "" }),
    );
    expect(e).toBeInstanceOf(cls);
  });
  test("a shortUlid alone resolves it", () => {
    expect(buildBranchProposal({ template: TICKET_BRANCH_TEMPLATE, type: "fix", slug: "xy", shortUlid: "VDTAF4" })).toBe("fix/vdtaf4-xy");
  });
});

describe("AC-STE-957.5 templates without the slot render as before", () => {
  test("the ticket template ignores every milestone value, none included", () => {
    for (const m of [undefined, "", "M19", "ef060c", "M_ef060c"]) {
      expect(render(m, TICKET_BRANCH_TEMPLATE)).toBe("fix/ste-9-merge-door");
    }
  });
  test("a milestone template needs no ticket id", () => {
    expect(buildBranchProposal({ template: MILESTONE_BRANCH_TEMPLATE, type: "fix", slug: "xy", milestone: "M19" })).toBe("fix/m19-xy");
  });
});

describe("AC-STE-957.6 the five prose sites name every key-shaped token form", () => {
  const sites: Array<[string, string]> = [
    ["skills/implement/SKILL.md", "0.b″"],
    ["skills/spec-write/SKILL.md", "Universal pre-commit branch gate"],
    ["docs/implement-reference.md", "Resolve the effective template"],
    // Widened to five sites (AC-STE-957.6 amended): the two docs that taught the same {N} input.
    ["docs/patterns.md", "**Branch automation.**"],
    ["docs/setup-tracker-mode.md", "`{N}` — the BRANCH token"],
  ];
  for (const [file, anchor] of sites) {
    test(`${file} (${anchor})`, () => {
      const text = readFileSync(join(PLUGIN, file), "utf8");
      const at = text.indexOf(anchor);
      expect(at).toBeGreaterThanOrEqual(0);
      const para = text.slice(at, at + 4000);
      expect(para).toContain("full `M_<key>` token for any key-shaped milestone (Epic key, minted ULID tail, Linear 6-hex)");
    });
  }
});

describe("AC-STE-957.7 branch acceptance is unchanged", () => {
  test("m_ef060c is accepted for M_ef060c, m- is refused", () => {
    expect(isCurrentBranchAcceptable("fix/m_ef060c-x", { kind: "fr-tracker", trackerId: "STE-9", milestoneNumber: "M_ef060c" })).toBe(true);
    expect(isCurrentBranchAcceptable("fix/m-merge-door", { kind: "fr-tracker", trackerId: "STE-9", milestoneNumber: "M_ef060c" })).toBe(false);
  });
});

// Amended by AC-STE-957.6 (M_498ac7): skills/implement/SKILL.md is byte-frozen, so line 49's edit is
// admitted by exact bytes (tests/_m_5f3c43_ste738_implement_admissions.ts). Kills: the admission
// widened to any wording, or a second edit riding on the admitted line.
describe("AC-STE-957.6 control: the line-49 admission takes only its exact bytes", () => {
  const lines = readFileSync(join(PLUGIN, "skills/implement/SKILL.md"), "utf8").split("\n");
  const withLine = (line: string) => {
    const out = [...lines];
    out[STE_957_INDEX] = line;
    return out;
  };
  const line = lines[STE_957_INDEX]!;

  test("the shipped line undoes to the old phrase, twice, and nothing else", () => {
    const r = undoSte957(lines);
    expect("error" in r).toBe(false);
    const back = (r as { lines: string[] }).lines[STE_957_INDEX]!;
    expect(back.split(STE_957_OLD).length).toBe(3);
    expect(back.includes(STE_957_NEW)).toBe(false);
  });

  test("one changed byte inside either copy is rejected", () => {
    const first = line.indexOf(STE_957_NEW);
    const second = line.indexOf(STE_957_NEW, first + 1);
    for (const at of [first + 10, second + 10]) {
      const edited = line.slice(0, at) + "X" + line.slice(at + 1);
      expect("error" in undoSte957(withLine(edited))).toBe(true);
    }
  });

  test("a third copy, a dropped copy, or the old phrase left beside the new is rejected", () => {
    expect("error" in undoSte957(withLine(line + " " + STE_957_NEW))).toBe(true);
    expect("error" in undoSte957(withLine(line.replace(STE_957_NEW, "")))).toBe(true);
    expect("error" in undoSte957(withLine(line + " " + STE_957_OLD))).toBe(true);
  });

  test("a second edit elsewhere on the line survives the undo, so the freeze still sees it", () => {
    const r = undoSte957(withLine("x" + line));
    expect("error" in r).toBe(false);
    expect((r as { lines: string[] }).lines[STE_957_INDEX]!.startsWith("x")).toBe(true);
  });
});
