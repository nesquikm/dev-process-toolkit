/**
 * AC-STE-825.3 (M_d1e7b1) — the admission the gate-check freeze guards apply is exact.
 *
 * Every freeze over skills/gate-check/SKILL.md grades the file with undoSte825() applied. These
 * legs prove that undo takes out exactly the probe #14 edit and nothing else: the file it yields
 * is the pre-edit file byte for byte, and any further change — beside the edit, or to the edit
 * itself — survives the undo, so the guard that applies it still fails.
 */
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { STE_977_JOIN_BEFORE, STE_977_JOIN_LINE, STE_977_NEXT_AFTER, STE_977_NEXT_BEFORE, STE_977_NEXT_LINE, STE_977_ROW, STE_977_ROW_LINE, undoSte977 } from "./_m_d1e7b1_ste825_gate_check"; // Amended by AC-STE-977.10 (M_be0bd0)
import { STE_756_BLOCK, STE_756_BLOCK_LINE, STE_825_EDITS, STE_825_ROW, STE_825_ROW_LINE, currentGateCheckLine, currentGateCheckLineM_d1e7b1, undoGateCheckM_d1e7b1, undoSte756, undoSte825, undoSte869, STE_869_AFTER, STE_869_BEFORE, STE_869_LINE, undoSte879, STE_879_ROW, STE_879_ROW_LINE, STE_879_JOIN_BEFORE, STE_879_JOIN_LINE, STE_879_NEXT_AFTER, STE_879_NEXT_BEFORE, STE_879_NEXT_LINE, undoSte894, STE_894_AFTER, STE_894_BEFORE, STE_894_LINE, undoSte898, STE_898_EDITS, undoSte923, STE_923_EDITS, undoSte924, STE_924_EDITS, undoSte925, STE_925_EDITS, undoSte969, STE_969_EDITS } from "./_m_d1e7b1_ste825_gate_check"; // Amended by AC-STE-879.4 (M_43bc84); Amended by AC-STE-894.5 (M_8a3c35); Amended by AC-STE-898.6 (M_8a3c35)
import { undoSte929 } from "./_m_29ab3f_ste929_clause"; // Amended by AC-STE-929.3 (M_29ab3f)

const PLUGIN_ROOT = join(import.meta.dir, "..");
const REL = "plugins/dev-process-toolkit/skills/gate-check/SKILL.md";
/** The last commit before the STE-825 edit (the STE-745 follow-up). */
const PRE_EDIT = "8a5a273f";

// Amended by AC-STE-756.6 (M_d1e7b1): the STE-825 legs read the file with the later STE-756 block taken out.
// Amended by AC-STE-869.3 (M_b054b1): read with the later STE-869 insertion taken out.
// Amended by AC-STE-879.4 (M_43bc84): every leg reads the file with the later STE-879 registration taken out.
// Amended by AC-STE-894.5 (M_8a3c35): every leg reads the file with the later STE-894 rewrite taken out.
// Amended by AC-STE-898.6 (M_8a3c35): and with the later STE-898 insertions taken out first.
// Amended by AC-STE-923.4 (M_c11bba): and with the later STE-923 rewrites taken out before anything else.
// Amended by AC-STE-924.4 (M_29ab3f): and with the later STE-924 insertion taken out before that.
// Amended by AC-STE-925.6 (M_29ab3f): and with the later STE-925 insertion taken out first of all.
// Amended by AC-STE-929.3 (M_29ab3f): every layer reads the file with the later STE-929 clause sentence taken out first of all.
// Amended by AC-STE-969.11 (M_498ac7): and with the later STE-969 rewrites taken out before that.
// Amended by AC-STE-977.10 (M_be0bd0): and with the later STE-977 registration taken out before everything else.
const diskWith977 = (): string => readFileSync(join(PLUGIN_ROOT, "skills", "gate-check", "SKILL.md"), "utf-8");
const diskWith969 = (): string => undoSte977(diskWith977());
const diskWith929 = (): string => undoSte969(diskWith969());
const diskWith925 = (): string => undoSte929(diskWith929());
const diskWith924 = (): string => undoSte925(diskWith925());
const rawDiskBytes = (): string => undoSte924(diskWith924());
const diskBytes = (): string => undoSte923(rawDiskBytes());
const fileBytes = (): string => undoSte898(diskBytes());
const onDisk = (): string => undoSte894(fileBytes());
const shipped = (): string => undoSte879(onDisk());
const raw = (): string => undoSte869(shipped());
const now = (): string => undoSte756(raw());
const preEdit = (): string => {
  const r = spawnSync("git", ["show", `${PRE_EDIT}:${REL}`], { cwd: PLUGIN_ROOT, encoding: "utf-8" });
  expect(r.status, r.stderr).toBe(0);
  return r.stdout;
};

describe("AC-STE-825.3 — undoSte825 admits exactly probe #14's edit", () => {
  test("undoing the edit yields the pre-edit file byte for byte", () => {
    expect(undoSte825(now()) === preEdit()).toBe(true);
    expect(now().split("\n")[STE_825_ROW_LINE - 1]).toBe(STE_825_ROW);
    expect(STE_825_EDITS.map((e) => e.line)).toEqual([52, 66, 68]);
  });

  test("the pre-edit file is a fixed point (nothing to undo)", () => {
    expect(undoSte825(preEdit()) === preEdit()).toBe(true);
  });

  test("CONTROL: a change beside the edit survives the undo", () => {
    const lines = now().split("\n");
    lines[52] = `${lines[52]} (edited)`; // line 53, inside probe #14 but not part of the edit
    const undone = undoSte825(lines.join("\n")).split("\n");
    const before = preEdit().split("\n");
    expect(undone.length).toBe(before.length);
    expect(undone.map((l, i) => (l === before[i] ? -1 : i + 1)).filter((n) => n > 0)).toEqual([53]);
  });

  test("CONTROL: a drifted row or a drifted rewrite is not undone at all", () => {
    const row = now().split("\n");
    row[STE_825_ROW_LINE - 1] = `${STE_825_ROW} `;
    expect(undoSte825(row.join("\n"))).toBe(row.join("\n"));
    for (const e of STE_825_EDITS) {
      const l = now().split("\n");
      l[e.line - 1] = `${e.after}.`;
      expect(undoSte825(l.join("\n"))).toBe(l.join("\n"));
    }
  });

  test("currentGateCheckLine moves exactly the lines at and after the row", () => {
    expect([currentGateCheckLine(61), currentGateCheckLine(62), currentGateCheckLine(81)]).toEqual([61, 63, 82]);
  });
});

/** The last commit before the STE-756 block (the STE-791 commit). Amended by AC-STE-756.6 (M_d1e7b1) */
const PRE_756 = "f160c61b";
const pre756 = (): string => {
  const r = spawnSync("git", ["show", `${PRE_756}:${REL}`], { cwd: PLUGIN_ROOT, encoding: "utf-8" });
  expect(r.status, r.stderr).toBe(0);
  return r.stdout;
};

/**
 * The pre-block file with the probe #14 lines as fix round 1 rewrote them (the started leg, the
 * residual): every other byte is still f160c61b's. Amended by AC-STE-825.1 (M_d1e7b1)
 */
const pre756FixRound = (): string => {
  const l = pre756().split("\n");
  for (const e of STE_825_EDITS) l[e.line - 1] = e.after;
  l[STE_825_ROW_LINE - 1] = STE_825_ROW;
  return l.join("\n");
};

describe("AC-STE-756.6 — undoSte756 admits exactly the probe-runner block", () => {
  test("undoing the block yields the pre-block file byte for byte; both undone yields the pre-M_d1e7b1 file", () => {
    expect(undoSte756(raw()) === pre756FixRound()).toBe(true); // Amended by AC-STE-825.1 (M_d1e7b1)
    expect(undoGateCheckM_d1e7b1(raw()) === preEdit()).toBe(true);
    expect(raw().split("\n").slice(STE_756_BLOCK_LINE - 1, STE_756_BLOCK_LINE - 1 + STE_756_BLOCK.length)).toEqual([...STE_756_BLOCK]);
  });

  test("CONTROL: a drifted block line is not undone, and a change beside the block survives", () => {
    for (let i = 0; i < STE_756_BLOCK.length; i++) {
      const l = raw().split("\n");
      l[STE_756_BLOCK_LINE - 1 + i] = `${l[STE_756_BLOCK_LINE - 1 + i]}.`;
      expect(undoSte756(l.join("\n"))).toBe(l.join("\n"));
    }
    const beside = raw().split("\n");
    beside[STE_756_BLOCK_LINE - 2] = `${beside[STE_756_BLOCK_LINE - 2]}x`; // the blank line above the block
    const undone = undoSte756(beside.join("\n")).split("\n");
    const before = pre756FixRound().split("\n"); // Amended by AC-STE-825.1 (M_d1e7b1)
    expect(undone.map((l, i) => (l === before[i] ? -1 : i + 1)).filter((n) => n > 0)).toEqual([STE_756_BLOCK_LINE - 1]);
  });

  test("currentGateCheckLineM_d1e7b1 moves lines past each insertion", () => {
    expect([currentGateCheckLineM_d1e7b1(61), currentGateCheckLineM_d1e7b1(62), currentGateCheckLineM_d1e7b1(180), currentGateCheckLineM_d1e7b1(181), currentGateCheckLineM_d1e7b1(247)]).toEqual([61, 63, 181, 186, 252]);
  });
});

describe("AC-STE-869.3 — undoSte869 admits exactly probe #26's insertion", () => {
  test("undoing every admission yields the pre-edit file byte for byte", () => {
    expect(undoGateCheckM_d1e7b1(shipped()) === preEdit()).toBe(true);
    expect(shipped().split("\n")[STE_869_LINE - 1]).toContain(STE_869_AFTER);
    expect(raw().split("\n")[STE_869_LINE - 1]).toContain(STE_869_BEFORE);
  });

  test("CONTROL: a drifted insertion is not undone, and a change beside it survives", () => {
    const drifted = shipped().replace(STE_869_AFTER, `${STE_869_AFTER}.`.replace("(v2:", "(v3:"));
    expect(undoSte869(drifted)).toBe(drifted);
    const lines = shipped().split("\n");
    lines[STE_869_LINE - 1] += " (edited)";
    const undone = undoGateCheckM_d1e7b1(lines.join("\n")).split("\n");
    const before = preEdit().split("\n"); // one git spawn, not one per line
    expect(undone.map((l, i) => (l === before[i] ? -1 : i + 1)).filter((n) => n > 0)).toEqual([STE_869_LINE - 1]);
  });
});

/** The last commit before the STE-879 registration (trunk, the M_4e7874 merge). Amended by AC-STE-879.4 (M_43bc84) */
const PRE_879 = "8ebf1ea8";
const pre879 = (): string => {
  const r = spawnSync("git", ["show", `${PRE_879}:${REL}`], { cwd: PLUGIN_ROOT, encoding: "utf-8" });
  expect(r.status, r.stderr).toBe(0);
  return r.stdout;
};

// Amended by AC-STE-879.4 (M_43bc84)
describe("AC-STE-879.4 — undoSte879 admits exactly probe #91's net-zero registration", () => {
  test("the registration is in place: row 91 on line 179 after row 90, the join on 207, #92 on 253, line count unchanged", () => {
    const l = onDisk().split("\n");
    expect(l[STE_879_ROW_LINE - 1]).toBe(STE_879_ROW);
    expect(l[STE_879_ROW_LINE - 2]!.startsWith("90. **`optimizations_reuse_only`**")).toBe(true);
    expect(l[STE_879_ROW_LINE]).toBe("");
    expect(l[STE_879_ROW_LINE + 1]!.startsWith("Full details:")).toBe(true);
    expect(l[STE_879_JOIN_LINE - 1]).toBe(`${STE_879_JOIN_BEFORE[0]} ${STE_879_JOIN_BEFORE[1]}`);
    expect(l[STE_879_NEXT_LINE - 1]).toContain(STE_879_NEXT_AFTER);
    expect(l[STE_879_NEXT_LINE - 1]).not.toContain(STE_879_NEXT_BEFORE);
    expect(l.length).toBe(pre879().split("\n").length);
  });

  test("undoing the registration yields the pre-registration file byte for byte", () => {
    expect(undoSte879(onDisk()) === pre879()).toBe(true);
  });

  test("the pre-registration file is a fixed point (nothing to undo)", () => {
    expect(undoSte879(pre879()) === pre879()).toBe(true);
  });

  test("CONTROL: a drifted row, join or #92 sentence is not undone at all", () => {
    const at = (n: number, f: (s: string) => string): string => {
      const l = onDisk().split("\n");
      l[n - 1] = f(l[n - 1]!);
      return l.join("\n");
    };
    for (const drifted of [
      at(STE_879_ROW_LINE, (s) => `${s} `),
      at(STE_879_JOIN_LINE, (s) => s.replace("corresponding `tests", "corresponding  `tests")),
      at(STE_879_NEXT_LINE, (s) => s.replace(STE_879_NEXT_AFTER, STE_879_NEXT_AFTER.replace("#92", "#93"))),
      at(STE_879_NEXT_LINE, (s) => `${s} ${STE_879_NEXT_BEFORE}`),
    ]) expect(undoSte879(drifted)).toBe(drifted);
  });

  test("CONTROL: a change beside the registration survives the undo", () => {
    const before = pre879().split("\n");
    for (const [edit, expected] of [
      [STE_879_ROW_LINE + 1, STE_879_ROW_LINE], // the blank line after row 91
      [STE_879_JOIN_LINE + 1, STE_879_JOIN_LINE + 1], // the line after the join
      [STE_879_NEXT_LINE - 1, STE_879_NEXT_LINE - 1], // the line above the #92 sentence
    ] as const) {
      const l = onDisk().split("\n");
      l[edit - 1] = `${l[edit - 1]}x`;
      const undone = undoSte879(l.join("\n")).split("\n");
      expect(undone.length).toBe(before.length);
      expect(undone.map((u, i) => (u === before[i] ? -1 : i + 1)).filter((n) => n > 0)).toEqual([expected]);
    }
  });
});

const PRE_894 = "85b3e082";
const pre894 = (): string => {
  const r = spawnSync("git", ["show", `${PRE_894}:${REL}`], { cwd: PLUGIN_ROOT, encoding: "utf-8" });
  expect(r.status, r.stderr).toBe(0);
  return r.stdout;
};

// Amended by AC-STE-894.5 (M_8a3c35)
describe("AC-STE-894.5 — undoSte894 admits exactly entry 22's staged-and-clean rewrite", () => {
  test("the rewrite is in place on entry 22's own line, once, with the line count unchanged", () => {
    const l = fileBytes().split("\n");
    expect(l[STE_894_LINE - 1]!.startsWith("22. ")).toBe(true);
    expect(l[STE_894_LINE - 1]!.split(STE_894_AFTER).length).toBe(2);
    expect(l[STE_894_LINE - 1]).not.toContain(STE_894_BEFORE);
    expect(l.length).toBe(pre894().split("\n").length);
  });

  test("undoing the rewrite yields the pre-edit file byte for byte", () => {
    expect(undoSte894(fileBytes()) === pre894()).toBe(true);
  });

  test("the pre-edit file is a fixed point (nothing to undo)", () => {
    expect(undoSte894(pre894()) === pre894()).toBe(true);
  });

  test("CONTROL: a drifted rewrite is not undone, and a change beside it survives the undo", () => {
    const drifted = fileBytes().replace(STE_894_AFTER, STE_894_AFTER.replace("stage →", "stage  →"));
    expect(undoSte894(drifted)).toBe(drifted);
    const l = fileBytes().split("\n");
    l[STE_894_LINE] = `${l[STE_894_LINE]}x`;
    const undone = undoSte894(l.join("\n")).split("\n");
    const before = pre894().split("\n");
    expect(undone.map((u, i) => (u === before[i] ? -1 : i + 1)).filter((n) => n > 0)).toEqual([STE_894_LINE + 1]);
  });
});

// Amended by AC-STE-898.6 (M_8a3c35)
describe("AC-STE-898.6 — undoSte898 admits exactly the #41 and #64 decode sentences", () => {
  test("both insertions are in place on their entries' own lines, once each, with the line count unchanged", () => {
    const l = diskBytes().split("\n");
    for (const e of STE_898_EDITS) {
      expect(l[e.line - 1]!.startsWith(e.prefix)).toBe(true);
      expect(l[e.line - 1]!.split(e.after).length).toBe(2);
    }
    expect(l.length).toBe(pre894().split("\n").length);
  });

  test("undoing both insertions, then STE-894, yields the pre-milestone file byte for byte", () => {
    expect(undoSte894(undoSte898(diskBytes())) === pre894()).toBe(true);
  });

  test("the file without the insertions is a fixed point (nothing to undo)", () => {
    expect(undoSte898(fileBytes()) === fileBytes()).toBe(true);
  });

  test("CONTROL: one drifted insertion leaves both in place, and a change beside them survives the undo", () => {
    for (const e of STE_898_EDITS) {
      const drifted = diskBytes().replace(e.after, e.after.replace("quoted or bare", "quoted  or bare"));
      expect(undoSte898(drifted)).toBe(drifted);
    }
    const l = diskBytes().split("\n");
    const beside = STE_898_EDITS[0]!.line + 1;
    l[beside - 1] = `${l[beside - 1]}x`;
    const undone = undoSte898(l.join("\n")).split("\n");
    const before = fileBytes().split("\n");
    expect(undone.map((u, i) => (u === before[i] ? -1 : i + 1)).filter((n) => n > 0)).toEqual([beside]);
  });
});

// Amended by AC-STE-923.4 (M_c11bba)
describe("AC-STE-923.4 — undoSte923 admits exactly the #50 and #51 prefixed agent names", () => {
  test("both rewrites are in place on their entries' own lines, once each, with the line count unchanged", () => {
    const l = rawDiskBytes().split("\n");
    for (const e of STE_923_EDITS) {
      expect(l[e.line - 1]!.startsWith(e.prefix)).toBe(true);
      expect(l[e.line - 1]!.split(e.after).length).toBe(2);
    }
    expect(l.length).toBe(diskBytes().split("\n").length);
  });

  test("the file without the rewrites is a fixed point (nothing to undo)", () => {
    expect(undoSte923(diskBytes()) === diskBytes()).toBe(true);
  });

  test("CONTROL: one drifted rewrite leaves both in place, and a change beside them survives the undo", () => {
    for (const e of STE_923_EDITS) {
      const drifted = rawDiskBytes().replace(e.after, e.after.replace("dev-process-toolkit:", "dev-process-toolkit::"));
      expect(undoSte923(drifted)).toBe(drifted);
    }
    const l = rawDiskBytes().split("\n");
    const beside = STE_923_EDITS[1]!.line + 1;
    l[beside - 1] = `${l[beside - 1]}x`;
    const undone = undoSte923(l.join("\n")).split("\n");
    const before = diskBytes().split("\n");
    expect(undone.map((u, i) => (u === before[i] ? -1 : i + 1)).filter((n) => n > 0)).toEqual([beside]);
  });
});

// Amended by AC-STE-924.4 (M_29ab3f)
describe("AC-STE-924.4 — undoSte924 admits exactly probe #23's comment clause", () => {
  test("the insertion is in place on its entry's own line, once, with the line count unchanged", () => {
    const l = diskWith924().split("\n");
    for (const e of STE_924_EDITS) {
      expect(l[e.line - 1]!.startsWith(e.prefix)).toBe(true);
      expect(l[e.line - 1]!.split(e.after).length).toBe(2);
    }
    expect(l.length).toBe(rawDiskBytes().split("\n").length);
  });

  test("the file without the insertion is a fixed point (nothing to undo)", () => {
    expect(undoSte924(rawDiskBytes()) === rawDiskBytes()).toBe(true);
  });

  test("CONTROL: a drifted insertion is not undone, and a change beside it survives the undo", () => {
    const e = STE_924_EDITS[0]!;
    const drifted = diskWith924().replace(e.after, e.after.replace("are not read", "are never read"));
    expect(undoSte924(drifted)).toBe(drifted);
    const l = diskWith924().split("\n");
    const beside = e.line + 1;
    l[beside - 1] = `${l[beside - 1]}x`;
    const undone = undoSte924(l.join("\n")).split("\n");
    const before = rawDiskBytes().split("\n");
    expect(undone.map((u, i) => (u === before[i] ? -1 : i + 1)).filter((n) => n > 0)).toEqual([beside]);
  });
});

// Amended by AC-STE-925.6 (M_29ab3f)
describe("AC-STE-925.6 — undoSte925 admits exactly probe #63's gate-entry name and window sentence", () => {
  test("both rewrites are in place on their entry's own line, once each, with the line count unchanged", () => {
    const l = diskWith925().split("\n");
    for (const e of STE_925_EDITS) {
      expect(l[e.line - 1]!.startsWith(e.prefix)).toBe(true);
      expect(l[e.line - 1]!.split(e.after).length).toBe(2);
    }
    expect(l.length).toBe(diskWith924().split("\n").length);
  });

  test("the file without the insertion is a fixed point (nothing to undo)", () => {
    expect(undoSte925(diskWith924()) === diskWith924()).toBe(true);
  });

  test("CONTROL: a drifted insertion is not undone, and a change beside it survives the undo", () => {
    const e = STE_925_EDITS[1]!;
    const drifted = diskWith925().replace(e.after, e.after.replace("any git doubt", "every git doubt"));
    expect(undoSte925(drifted)).toBe(drifted);
    const l = diskWith925().split("\n");
    const beside = e.line + 1;
    l[beside - 1] = `${l[beside - 1]}x`;
    const undone = undoSte925(l.join("\n")).split("\n");
    const before = diskWith924().split("\n");
    expect(undone.map((u, i) => (u === before[i] ? -1 : i + 1)).filter((n) => n > 0)).toEqual([beside]);
  });
});

// Amended by AC-STE-969.11 (M_498ac7; decided by the release orchestrator, 2026-12-26, dpt#217)
describe("AC-STE-969.11 — undoSte969 admits exactly the renamed Linear names on lines 82, 129 and 160", () => {
  const changed = (a: string, b: string): number[] => a.split("\n").map((u, i) => (u === b.split("\n")[i] ? -1 : i + 1)).filter((n) => n > 0);

  test("the rewrites are in place on their entries' own lines, once each, and nothing else differs", () => {
    const l = diskWith969().split("\n");
    for (const e of STE_969_EDITS) {
      expect(l[e.line - 1]!.startsWith(e.prefix)).toBe(true);
      expect(l[e.line - 1]!.split(e.after).length).toBe(2);
    }
    expect(l.length).toBe(diskWith929().split("\n").length);
    expect(changed(diskWith969(), diskWith929())).toEqual([82, 129, 160]);
  });

  test("the file without the rewrites is a fixed point (nothing to undo)", () => {
    expect(undoSte969(diskWith929()) === diskWith929()).toBe(true);
  });

  test("CONTROL: one changed byte in any rewrite, or a second copy of it, leaves every rewrite in place", () => {
    for (const e of STE_969_EDITS) {
      const at = diskWith969().indexOf(e.after) + Math.floor(e.after.length / 2);
      const drifted = `${diskWith969().slice(0, at)}\u0000${diskWith969().slice(at + 1)}`;
      expect(undoSte969(drifted) === drifted).toBe(true);
      const doubled = diskWith969().replace(e.after, () => `${e.after}${e.after}`);
      expect(undoSte969(doubled) === doubled).toBe(true);
    }
  });

  test("CONTROL: a change on a neighbouring line, or elsewhere on an admitted line, survives the undo", () => {
    for (const n of [81, 82, 83, 128, 129, 130, 159, 160, 161]) {
      const l = diskWith969().split("\n");
      l[n - 1] = `${l[n - 1]}x`;
      expect(changed(undoSte969(l.join("\n")), diskWith929())).toEqual([n]);
    }
  });
});

/** The last commit before the STE-977 registration (trunk, v3.22.0). Amended by AC-STE-977.10 (M_be0bd0) */
const PRE_977 = "dd5b756f";
const pre977 = (): string => {
  const r = spawnSync("git", ["show", `${PRE_977}:${REL}`], { cwd: PLUGIN_ROOT, encoding: "utf-8" });
  expect(r.status, r.stderr).toBe(0);
  return r.stdout;
};

// Amended by AC-STE-977.10 (M_be0bd0)
describe("AC-STE-977.10 — undoSte977 admits exactly probe #92's net-zero registration", () => {
  test("the registration is in place: row 92 on line 180 after row 91, the join on 210, #93 on 253, line count unchanged", () => {
    const l = diskWith977().split("\n");
    expect([STE_977_ROW_LINE, STE_977_JOIN_LINE, STE_977_NEXT_LINE]).toEqual([180, 210, 253]);
    expect(l[STE_977_ROW_LINE - 1]).toBe(STE_977_ROW);
    expect(l[STE_977_ROW_LINE - 2]!.startsWith("91. **`best_practices_digest_match`**")).toBe(true);
    expect(l[STE_977_ROW_LINE]).toBe("");
    expect(l[STE_977_JOIN_LINE - 1]).toBe(`${STE_977_JOIN_BEFORE[0]} ${STE_977_JOIN_BEFORE[1]}`);
    expect(l[STE_977_NEXT_LINE - 1]).toContain(STE_977_NEXT_AFTER);
    expect(l[STE_977_NEXT_LINE - 1]).not.toContain(STE_977_NEXT_BEFORE);
    expect(l.length).toBe(pre977().split("\n").length);
  });

  test("undoing the registration yields the pre-registration file byte for byte, which is a fixed point", () => {
    expect(undoSte977(diskWith977()) === pre977()).toBe(true);
    expect(undoSte977(pre977()) === pre977()).toBe(true);
  });

  test("CONTROL: a drifted row, join or #93 sentence is not undone at all", () => {
    const at = (n: number, f: (s: string) => string): string => {
      const l = diskWith977().split("\n");
      l[n - 1] = f(l[n - 1]!);
      return l.join("\n");
    };
    for (const drifted of [
      at(STE_977_ROW_LINE, (s) => `${s} `),
      at(STE_977_JOIN_LINE, (s) => s.replace("The test must", "The  test must")),
      at(STE_977_NEXT_LINE, (s) => s.replace(STE_977_NEXT_AFTER, STE_977_NEXT_AFTER.replace("#93", "#94"))),
      at(STE_977_NEXT_LINE, (s) => `${s} ${STE_977_NEXT_BEFORE}`),
    ]) {
      expect(drifted).not.toBe(diskWith977());
      expect(undoSte977(drifted)).toBe(drifted);
    }
  });

  test("CONTROL: a change beside the registration survives the undo", () => {
    const before = pre977().split("\n");
    for (const [edit, expected] of [
      [STE_977_ROW_LINE + 1, STE_977_ROW_LINE], // the blank line after row 92
      [STE_977_JOIN_LINE + 1, STE_977_JOIN_LINE + 1], // the line after the join
      [STE_977_NEXT_LINE - 1, STE_977_NEXT_LINE - 1], // the line above the #93 sentence
    ] as const) {
      const l = diskWith977().split("\n");
      l[edit - 1] = `${l[edit - 1]}x`;
      const undone = undoSte977(l.join("\n")).split("\n");
      expect(undone.length).toBe(before.length);
      expect(undone.map((u, i) => (u === before[i] ? -1 : i + 1)).filter((n) => n > 0)).toEqual([expected]);
    }
  });
});
