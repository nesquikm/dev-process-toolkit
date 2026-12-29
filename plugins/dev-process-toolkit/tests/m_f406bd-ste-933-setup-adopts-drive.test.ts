import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectRunnability } from "../adapters/_shared/src/detect_runnability";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const HELPER = "../adapters/_shared/src/propose_verification";

type Proposal = { driveSkills: string[]; runCmd: string | null };

async function propose(root: string): Promise<Proposal> {
  const mod = await import(HELPER);
  return mod.proposeVerification(root) as Proposal;
}

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ste933-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function put(rel: string, body: string): void {
  const p = join(root, rel);
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, body);
}

function digest(dir: string): string {
  const h = createHash("sha256");
  const walk = (d: string, prefix: string): void => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      const rel = `${prefix}/${name}`;
      if (statSync(p).isDirectory()) {
        h.update(`D:${rel}\n`);
        walk(p, rel);
      } else {
        h.update(`F:${rel}\n`);
        h.update(readFileSync(p));
      }
    }
  };
  walk(dir, "");
  return h.digest("hex");
}

describe("AC-STE-933.1 adopts an existing drive skill without writing", () => {
  test("lists app-drive when its SKILL.md is present", async () => {
    put(".claude/skills/app-drive/SKILL.md", "# drive\n");
    expect((await propose(root)).driveSkills).toEqual(["app-drive"]);
  });

  test("leaves every file under the project root byte-identical", async () => {
    put(".claude/skills/app-drive/SKILL.md", "# drive\n");
    put("Makefile", "dev-up:\n\techo up\n");
    put("README.md", "hello\n");
    const before = digest(root);
    const result = await propose(root);
    expect(result.driveSkills).toEqual(["app-drive"]);
    expect(digest(root)).toBe(before);
  });
});

describe("AC-STE-933.2 which folders count as drive skills", () => {
  test("no .claude/skills folder gives []", async () => {
    expect((await propose(root)).driveSkills).toEqual([]);
  });

  test("skills folder with no -drive folder gives []", async () => {
    put(".claude/skills/other/SKILL.md", "x\n");
    expect((await propose(root)).driveSkills).toEqual([]);
  });

  test("two drive skills are both listed, sorted", async () => {
    put(".claude/skills/web-drive/SKILL.md", "x\n");
    put(".claude/skills/app-drive/SKILL.md", "x\n");
    expect((await propose(root)).driveSkills).toEqual(["app-drive", "web-drive"]);
  });

  test("a -drive folder without SKILL.md is not listed", async () => {
    put(".claude/skills/app-drive/SKILL.md", "x\n");
    put(".claude/skills/web-drive/notes.md", "x\n");
    expect((await propose(root)).driveSkills).toEqual(["app-drive"]);
  });
});

describe("AC-STE-933.3 runCmd from the makefile dev-up target", () => {
  test("`dev-up:` gives make dev-up", async () => {
    put("Makefile", "dev-up:\n\techo up\n");
    expect((await propose(root)).runCmd).toBe("make dev-up");
  });

  test("`dev-up: deps` gives make dev-up", async () => {
    put("Makefile", "dev-up: build lint\n\techo up\n");
    expect((await propose(root)).runCmd).toBe("make dev-up");
  });

  test("`dev-up::` gives make dev-up", async () => {
    put("Makefile", "dev-up::\n\techo up\n");
    expect((await propose(root)).runCmd).toBe("make dev-up");
  });

  test("`dev-up :=` assignment gives null", async () => {
    put("Makefile", "dev-up := 1\n");
    expect((await propose(root)).runCmd).toBeNull();
  });

  test("`dev-up =` assignment gives null", async () => {
    put("Makefile", "dev-up = 1\n");
    expect((await propose(root)).runCmd).toBeNull();
  });

  test("a makefile with no dev-up target gives null", async () => {
    put("Makefile", "build:\n\techo build\n");
    expect((await propose(root)).runCmd).toBeNull();
  });

  test("an earlier makefile without the target wins over a later one with it", async () => {
    put("GNUmakefile", "build:\n\techo build\n");
    put("Makefile", "dev-up:\n\techo up\n");
    expect((await propose(root)).runCmd).toBeNull();
  });

  test("the first makefile in the list is read when it has the target", async () => {
    put("GNUmakefile", "dev-up:\n\techo up\n");
    put("Makefile", "build:\n\techo build\n");
    expect((await propose(root)).runCmd).toBe("make dev-up");
  });
});

describe("AC-STE-933.4 detectRunnability does not widen on dev-up", () => {
  test("a dev-up-only makefile reports what a project with no run target reports", () => {
    put("Makefile", "dev-up:\n\techo up\n");
    const withDevUp = detectRunnability(root);
    rmSync(join(root, "Makefile"));
    put("Makefile", "build:\n\techo build\n");
    const without = detectRunnability(root);
    expect(withDevUp).toEqual(without);
    expect(withDevUp).toEqual({ runnable: false, sources: [] });
  });
});

function section(text: string, start: RegExp, end: RegExp): string {
  const s = text.search(start);
  expect(s).toBeGreaterThanOrEqual(0);
  const rest = text.slice(s + 1);
  const e = rest.search(end);
  return e < 0 ? text.slice(s) : text.slice(s, s + 1 + e);
}

describe("AC-STE-933.5 setup SKILL.md step 8c prose", () => {
  const skill = readFileSync(join(PLUGIN_ROOT, "skills/setup/SKILL.md"), "utf8");
  const step = section(skill, /^### 8c\./m, /^### 8d\./m);

  test("names proposeVerification and the four branches", () => {
    expect(step).toContain("proposeVerification");
    expect(step).toMatch(/already declared/i);
    expect(step).toMatch(/one drive skill/i);
    expect(step).toMatch(/several|more than one/i);
    expect(step).toMatch(/none[^.\n]*scaffold/i);
  });

  test("adoption never writes, moves or edits a skill file", () => {
    expect(step).toMatch(/never writes, moves or edits a skill file/i);
  });

  test("adoption never produces a -2 stub", () => {
    expect(step).toMatch(/never[^.\n]*`?-2`? stub|no `?-2`? stub/i);
  });

  test("the step default stays skip", () => {
    expect(step).toMatch(/default[^.\n]*stays[^.\n]*`skip`/i);
  });

  test("a proposed make dev-up carries the mandatory-drive disclosure", () => {
    expect(step).toContain("make dev-up");
    expect(step).toMatch(/make dev-up[^]{0,400}(same|as any)[^]{0,200}(disclosure|mandatory)/i);
  });
});

describe("AC-STE-933.6 setup-reference § Step 8c", () => {
  const doc = readFileSync(join(PLUGIN_ROOT, "docs/setup-reference.md"), "utf8");
  const step = section(doc, /^## Step 8c/m, /^## Step (?!8c)/m);

  test("describes the adoption branch", () => {
    expect(step).toContain("proposeVerification");
    expect(step).toMatch(/adopt/i);
    expect(step).toMatch(/-drive/);
  });

  test("describes the dev-up proposal", () => {
    expect(step).toContain("make dev-up");
    expect(step).toContain("dev-up");
  });
});

describe("AC-STE-933.8 propose_verification command line", () => {
  const MODULE_ABS = join(PLUGIN_ROOT, "adapters/_shared/src/propose_verification.ts");
  const MODULE_REL = "adapters/_shared/src/propose_verification.ts";

  function run(dir: string): { code: number | null; out: string } {
    const r = Bun.spawnSync([process.execPath, "run", MODULE_ABS, dir], {
      stdout: "pipe",
      stderr: "pipe",
      timeout: 30000,
    });
    return { code: r.exitCode, out: r.stdout.toString() };
  }

  test("prints drive_skills and run_cmd lines for two drive skills and a dev-up makefile, writing nothing", () => {
    put(".claude/skills/web-drive/SKILL.md", "# web\n");
    put(".claude/skills/app-drive/SKILL.md", "# app\n");
    put("Makefile", "dev-up:\n\techo up\n");
    const before = digest(root);
    const { code, out } = run(root);
    expect(code).toBe(0);
    const lines = out.split("\n");
    expect(lines).toContain("drive_skills: app-drive, web-drive");
    expect(lines).toContain("run_cmd: make dev-up");
    expect(digest(root)).toBe(before);
  });

  test("prints (none) and none for an empty project, writing nothing", () => {
    const before = digest(root);
    const { code, out } = run(root);
    expect(code).toBe(0);
    const lines = out.split("\n");
    expect(lines).toContain("drive_skills: (none)");
    expect(lines).toContain("run_cmd: none");
    expect(digest(root)).toBe(before);
  });

  test("setup SKILL.md step 8c orders the command with bun run on one line", () => {
    const skill = readFileSync(join(PLUGIN_ROOT, "skills/setup/SKILL.md"), "utf8");
    const step = section(skill, /^### 8c\./m, /^### (?!8c)/m);
    const re = new RegExp(`bun run[^\\n]*${MODULE_REL.replace(/[./]/g, "\\$&")}`);
    expect(step).toMatch(re);
  });

  test("module_reachability finds the module reachable and the ordered-unreachable count is 48", async () => {
    const { runModuleReachabilityProbe } = await import(
      "../adapters/_shared/src/module_reachability"
    );
    const report = await runModuleReachabilityProbe(join(PLUGIN_ROOT, "..", ".."));
    const offenders = report.records.filter(
      (r) => r.refClass === "ordered" && r.reachable === false && r.module.includes(MODULE_REL),
    );
    expect(offenders).toEqual([]);
    expect(report.orderedUnreachable).toBe(48); // Amended by STE-979 (M_be0bd0): pin 52 -> 48.
  });
});

describe("AC-STE-933.9 call-list pin admits propose_verification.ts conditionally", () => {
  const pin = readFileSync(join(PLUGIN_ROOT, "tests/m_94e6f7-ste-708-mode-front-door.test.ts"), "utf8");
  const skillText = readFileSync(join(PLUGIN_ROOT, "skills/setup/SKILL.md"), "utf8");
  const sentenceList = (text: string): string[] =>
    text.split(/\n\s*\n/).flatMap((para) => para.replace(/\n/g, " ").split(/(?<=[.!?])\s+/));
  const step8c = (): string => {
    const start = skillText.search(/^### 8c\./m);
    expect(start).toBeGreaterThanOrEqual(0);
    const body = skillText.slice(start);
    const eol = body.indexOf("\n") + 1;
    const next = body.slice(eol).search(/^#{2,3} /m);
    return next === -1 ? body : body.slice(0, eol + next);
  };

  test("the 708 pin lists propose_verification.ts with its condition, marked as amended", () => {
    expect(pin).toContain("Amended by AC-STE-933.9");
    expect(pin).toContain(
      '{ module: "propose_verification.ts", condition: "no `verify_skill` is declared" }',
    );
  });

  test("the step 8c sentence with the bun run command carries the condition", () => {
    const hits = sentenceList(step8c()).filter(
      (s) => s.includes("bun run") && s.includes("propose_verification.ts"),
    );
    expect(hits.length).toBe(1);
    expect(hits[0]).toContain("no `verify_skill` is declared");
  });

  test("step 8c says a declared verify_skill is left alone and nothing is run", () => {
    expect(step8c()).toMatch(/already declared[^.\n]*(nothing is run|runs? nothing)/i);
  });

  test("setup SKILL.md stays at 358 split-lines", () => {
    expect(skillText.split("\n").length).toBe(358);
  });
});

/** True only when a sentence says the make dev-up proposal comes first and none says it comes last. */
function saysDevUpFirst(text: string): boolean {
  const sentences = text.split(/(?<=\.)\s+|\n+/);
  const first = sentences.some((x) => /make dev-up[^.\n]*\bproposed\b[^.\n]*\bfirst\b/i.test(x));
  const last = sentences.some((x) => /make dev-up[^.\n]*\b(proposed|proposal)\b[^.\n]*\blast\b|\blast\b[^.\n]*make dev-up/i.test(x));
  return first && !last;
}

describe("AC-STE-933.10 run_cmd order in step 8c", () => {
  const skill = readFileSync(join(PLUGIN_ROOT, "skills/setup/SKILL.md"), "utf8");
  const doc = readFileSync(join(PLUGIN_ROOT, "docs/setup-reference.md"), "utf8");
  const skillStep = section(skill, /^### 8c\./m, /^### 8d\./m);
  const docStep = section(doc, /^## Step 8c/m, /^## Step (?!8c)/m);

  for (const [name, get] of [
    ["skill", () => skillStep],
    ["reference", () => docStep],
  ] as const) {
    test(`${name}: a printed make dev-up is proposed first, in every branch that runs the helper`, () => {
      expect(saysDevUpFirst(get())).toBe(true);
      expect(get()).toMatch(/every branch/i);
    });

    test(`${name}: the run_cmd: none rule applies only when the helper printed none or the operator declines`, () => {
      expect(get()).toMatch(
        /`run_cmd: none`[^.\n]*only when the helper printed `run_cmd: none`[^.\n]*operator declines|only when the helper printed `run_cmd: none`[^.\n]*operator declines/i,
      );
    });
  }

  test("the skill step no longer carries the order-less 'When it returns a `runCmd`' sentence", () => {
    expect(skillStep).not.toContain("When it returns a `runCmd`");
  });

  test("the skill step says adoption settles run_cmd the way the scaffold path does", () => {
    expect(skillStep).toMatch(/adoption[^.\n]*run_cmd[^.\n]*(same way|as)[^.\n]*scaffold/i);
  });
});

describe("AC-STE-933.11 only well-formed drive folder names are listed", () => {
  const MODULE_ABS = join(PLUGIN_ROOT, "adapters/_shared/src/propose_verification.ts");

  function seed(): void {
    for (const n of ["bad\nname-drive", "a, b-drive", "a b-drive", "-drive", "app-drive"]) {
      put(`.claude/skills/${n}/SKILL.md`, "x\n");
    }
    put("Makefile", "dev-up:\n\techo up\n");
  }

  test("proposeVerification lists app-drive only", async () => {
    seed();
    expect((await propose(root)).driveSkills).toEqual(["app-drive"]);
  });

  test("the front door prints exactly one run_cmd: line and drive_skills: app-drive", () => {
    seed();
    const r = Bun.spawnSync([process.execPath, "run", MODULE_ABS, root], {
      stdout: "pipe",
      stderr: "pipe",
      timeout: 30000,
    });
    expect(r.exitCode).toBe(0);
    const lines = r.stdout.toString().split("\n");
    expect(lines.filter((l) => l.startsWith("run_cmd:"))).toEqual(["run_cmd: make dev-up"]);
    expect(lines).toContain("drive_skills: app-drive");
  });
});

describe("AC-STE-933.12 declining an adoption", () => {
  const skill = readFileSync(join(PLUGIN_ROOT, "skills/setup/SKILL.md"), "utf8");
  const doc = readFileSync(join(PLUGIN_ROOT, "docs/setup-reference.md"), "utf8");
  const skillStep = section(skill, /^### 8c\./m, /^### 8d\./m);
  const docStep = section(doc, /^## Step 8c/m, /^## Step (?!8c)/m);

  for (const [name, get] of [
    ["skill", () => skillStep],
    ["reference", () => docStep],
  ] as const) {
    test(`${name}: a declined adoption (or picking none) leaves verify_skill undeclared`, () => {
      expect(get()).toMatch(/(declin|picks? none|picking none)[^.\n]*undeclared/i);
    });

    test(`${name}: a declined adoption offers no scaffold in that run`, () => {
      expect(get()).toMatch(/(declin|picks? none|picking none)[^.\n]*(no|not|never)[^.\n]*scaffold/i);
    });
  }
});

describe("AC-STE-933.13 the run_cmd order pin fails on a reversed doc", () => {
  const skill = readFileSync(join(PLUGIN_ROOT, "skills/setup/SKILL.md"), "utf8");
  const doc = readFileSync(join(PLUGIN_ROOT, "docs/setup-reference.md"), "utf8");
  const skillStep = section(skill, /^### 8c\./m, /^### 8d\./m);
  const docStep = section(doc, /^## Step 8c/m, /^## Step (?!8c)/m);
  const reverse = (t: string) => t.replace(/is proposed first/g, "is proposed last");

  for (const [name, step] of [
    ["skill", skillStep],
    ["reference", docStep],
  ] as const) {
    test(`AC-STE-933.13 ${name}: the live text says the make dev-up proposal comes first`, () => {
      expect(saysDevUpFirst(step)).toBe(true);
    });
    test(`AC-STE-933.13 ${name}: a copy saying the proposal comes last is rejected`, () => {
      const flipped = reverse(step);
      expect(flipped).not.toBe(step);
      expect(flipped).toMatch(/make dev-up[^.\n]*is proposed last/);
      expect(saysDevUpFirst(flipped)).toBe(false);
    });
  }
});

describe("AC-STE-933.14 adoption wording in step 8c", () => {
  const skill = readFileSync(join(PLUGIN_ROOT, "skills/setup/SKILL.md"), "utf8");
  const doc = readFileSync(join(PLUGIN_ROOT, "docs/setup-reference.md"), "utf8");
  const steps = [
    ["skill", section(skill, /^### 8c\./m, /^### 8d\./m)],
    ["reference", section(doc, /^## Step 8c/m, /^## Step (?!8c)/m)],
  ] as const;

  for (const [name, step] of steps) {
    test(`AC-STE-933.14 ${name}: adopting is not said to write verify_skill "only"`, () => {
      expect(step).not.toMatch(/writes?\s+`?(verification\.)?verify_skill`?\s+only/i);
    });
    test(`AC-STE-933.14 ${name}: says it writes verification.verify_skill, never a skill file`, () => {
      expect(step).toMatch(/writes `verification\.verify_skill`[^.\n]*never (writes? |a )?(a )?skill file/i);
    });
    test(`AC-STE-933.14 ${name}: says run_cmd is settled separately`, () => {
      expect(step).toMatch(/`?run_cmd`?[^.\n]*settled separately/i);
    });
  }

  test("AC-STE-933.14 skills/setup/SKILL.md stays at 358 split-lines", () => {
    expect(skill.split("\n").length).toBe(358);
  });
});
