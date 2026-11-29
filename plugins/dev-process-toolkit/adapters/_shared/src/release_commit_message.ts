// release_commit_message — STE-887 AC-STE-887.1: the front door over
// `releaseCommitMessage`.
//
//   bun run release_commit_message.ts <projectRoot> <planPath> <version>
//     --codename <name> --summary <text> [--spans-file <file>]
//
// Reads the plan's `milestone:`, then the title and `breaking:` flag of every
// FR bound to it under `specs/frs/` and `specs/frs/archive/`, and prints the
// release commit message on stdout. Bad input refuses in the NFR-10 shape
// (verdict / Remedy: / Context:) on stderr, exit 1, nothing on stdout.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { parseFrontmatter } from "./frontmatter";
import { releaseCommitMessage } from "./release_config";

const SEMVER = /^\d+\.\d+\.\d+$/;
const USAGE =
  "release_commit_message.ts <projectRoot> <planPath> <version> --codename <name> --summary <text> [--spans-file <file>]";

class Refusal extends Error {
  constructor(verdict: string, remedy: string, context: string) {
    super(`release_commit_message: ${verdict}\nRemedy: ${remedy}\nContext: ${context}`);
  }
}

type BoundFr = { title: string; breaking?: boolean };

function boundFrs(projectRoot: string, milestone: string): BoundFr[] {
  const out: BoundFr[] = [];
  const frsDir = join(projectRoot, "specs", "frs");
  for (const dir of [frsDir, join(frsDir, "archive")]) {
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir).filter((n) => n.endsWith(".md")).sort()) {
      const fm = parseFrontmatter(readFileSync(join(dir, name), "utf-8"), { lenient: true });
      if (String(fm.milestone ?? "") !== milestone) continue;
      out.push({ title: String(fm.title ?? ""), breaking: fm.breaking === true || fm.breaking === "true" });
    }
  }
  return out;
}

function requiredFlag(flags: Record<string, string>, flag: string, placeholder: string): string {
  const v = flags[flag];
  if (v === undefined || v.trim() === "") {
    throw new Refusal(`${flag} is required`, `pass ${flag} ${placeholder}: ${USAGE}`, `flag=${flag}`);
  }
  return v;
}

export function buildFromArgs(argv: string[]): string {
  const positional: string[] = [];
  const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--codename" || a === "--summary" || a === "--spans-file") {
      const v = argv[i + 1];
      if (v === undefined) throw new Refusal(`${a} needs a value`, `pass ${a} <value>: ${USAGE}`, `flag=${a}`);
      flags[a] = v;
      i++;
    } else positional.push(a);
  }
  const [projectRoot, planPath, version] = positional;
  if (!projectRoot || !planPath || !version || positional.length !== 3) {
    throw new Refusal("expected three positional arguments", `run ${USAGE}`, `positional=${positional.length}`);
  }
  if (!SEMVER.test(version)) {
    throw new Refusal(`version "${version}" is not X.Y.Z`, "pass the release version as three dot-separated numbers", `version=${version}`);
  }
  const codename = requiredFlag(flags, "--codename", "<name>");
  const summary = requiredFlag(flags, "--summary", "<text>");
  const planFile = isAbsolute(planPath) ? planPath : join(projectRoot, planPath);
  if (!existsSync(planFile)) {
    throw new Refusal(`plan ${planPath} does not exist`, "pass the path of the milestone's plan file", `plan=${planPath}`);
  }
  const milestone = String(parseFrontmatter(readFileSync(planFile, "utf-8"), { lenient: true }).milestone ?? "");
  if (milestone === "" || milestone === "null") {
    throw new Refusal(`plan ${planPath} names no milestone`, "set `milestone:` in the plan's frontmatter", `plan=${planPath}`);
  }
  let spans: string[] = [];
  const spansArg = flags["--spans-file"];
  if (spansArg !== undefined) {
    // Resolved the way planPath is: a relative path names a file under projectRoot.
    const spansFile = isAbsolute(spansArg) ? spansArg : join(projectRoot, spansArg);
    if (!existsSync(spansFile)) {
      throw new Refusal(`spans file ${spansArg} does not exist`, "pass a file with one <repo>@<version> per line", `spans_file=${spansArg}`);
    }
    // Refusal #4's front door (sibling_release.ts) prints its lines as `Spans: <repo>@<version>`,
    // and the skill copies them from that stdout, so one such prefix is dropped rather than doubled.
    spans = readFileSync(spansFile, "utf-8")
      .split(/\r?\n/)
      .map((l) => l.trim().replace(/^Spans:\s*/, ""))
      .filter((l) => l !== "");
  }
  const frs = boundFrs(projectRoot, milestone);
  if (frs.length === 0) {
    throw new Refusal(
      `no FR is bound to ${milestone}`,
      `bind the milestone's FRs with \`milestone: ${milestone}\` under specs/frs/ or specs/frs/archive/`,
      `milestone=${milestone}, plan=${planPath}`,
    );
  }
  return releaseCommitMessage({ version, codename, milestone, summary, frs, spans });
}

/** The Context of an unexpected failure: the three positionals it was building from, so the run can be repeated. */
function unexpectedContext(argv: readonly string[]): string {
  const positional = argv.filter((a, i) => !a.startsWith("--") && !(i > 0 && argv[i - 1]!.startsWith("--")));
  const [root = "<none>", plan = "<none>", version = "<none>"] = positional;
  return `root=${root}, plan=${plan}, version=${version}`;
}

if (import.meta.main) {
  try {
    process.stdout.write(buildFromArgs(process.argv.slice(2)));
    process.exit(0);
  } catch (e) {
    const refusal =
      e instanceof Refusal
        ? e
        : new Refusal((e as Error).message, "check the project's spec files and rerun", unexpectedContext(process.argv.slice(2)));
    console.error(refusal.message);
    process.exit(1);
  }
}
