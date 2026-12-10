// propose_verification — read-only proposal of verification settings (STE-933).
//
// Lists `<projectRoot>/.claude/skills/*-drive` folders that hold a SKILL.md,
// and proposes `make dev-up` as the run command when the first Makefile found
// declares a `dev-up` target. Writes nothing and never opens a skill file.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { MAKEFILE_NAMES } from "./detect_runnability";

const DRIVE_NAME_RE = /^[A-Za-z0-9_-]+-drive$/;
const DEV_UP_TARGET_RE = /^dev-up[ \t]*:(?!:?=)/;

function devUpRunCmd(projectRoot: string): string | null {
  for (const name of MAKEFILE_NAMES) {
    let body: string;
    try {
      body = readFileSync(join(projectRoot, name), "utf8");
    } catch {
      continue;
    }
    return body.split("\n").some((l) => DEV_UP_TARGET_RE.test(l)) ? "make dev-up" : null;
  }
  return null;
}

export type VerificationProposal = { driveSkills: string[]; runCmd: string | null };

export function proposeVerification(projectRoot: string): VerificationProposal {
  const skillsDir = join(projectRoot, ".claude", "skills");
  let names: string[];
  try {
    names = readdirSync(skillsDir);
  } catch {
    names = [];
  }
  const driveSkills = names
    .filter((n) => DRIVE_NAME_RE.test(n) && existsSync(join(skillsDir, n, "SKILL.md")))
    .sort();
  return { driveSkills, runCmd: devUpRunCmd(projectRoot) };
}

if (import.meta.main) {
  const p = proposeVerification(process.argv[2] ?? process.cwd());
  process.stdout.write(`drive_skills: ${p.driveSkills.length > 0 ? p.driveSkills.join(", ") : "(none)"}\n`);
  process.stdout.write(`run_cmd: ${p.runCmd ?? "none"}\n`);
}
