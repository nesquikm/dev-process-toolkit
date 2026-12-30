// STE-978 — The commit hook's question to the lens: does a finished record hold
// an open finding that still applies? The lens module itself is loaded only
// when a project has a record.

import { type Dirent, readdirSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import type { OpenRecord } from "./best_practices_lens";
import { lensRecordPath } from "./dpt_paths";
import { runLocalGit } from "./local_git_limit";

const MANIFESTS = ":(glob)**/specs/best-practices.yaml";

/** Words for a shell, so that a printed command works when pasted. */
const quoted = (word: string): string => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`);

export const oneLine = (text: string): string => text.replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029]+/g, " ").trim();

function realOr(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** The limits of the search on disk. */
const MAX_FOLDERS = 5_000;
const MAX_LEVELS = 8;
/** Folders that hold no project of this checkout. */
const NO_PROJECTS = new Set([".git", ".dpt", ".venv", "node_modules"]);

/** The folders with a `.dpt` below `top`, level by level; `whole` is false when a limit or an unreadable folder left some out. */
function foldersWithState(top: string): { folders: string[]; whole: boolean } {
  const folders: string[] = [];
  let whole = true;
  let seen = 0;
  let level = [top];
  for (let depth = 0; level.length > 0; depth++) {
    const next: string[] = [];
    for (const folder of level) {
      if (depth > MAX_LEVELS || seen === MAX_FOLDERS) return { folders, whole: false };
      seen += 1;
      let entries: Dirent[];
      try {
        entries = readdirSync(folder, { withFileTypes: true });
      } catch {
        whole = false;
        continue;
      }
      // A checkout inside this one has its own projects.
      if (folder !== top && entries.some(({ name }) => name === ".git")) continue;
      if (entries.some(({ name }) => name === ".dpt")) folders.push(folder);
      next.push(...entries.filter((entry) => entry.isDirectory() && !NO_PROJECTS.has(entry.name)).map(({ name }) => join(folder, name)));
    }
    level = next;
  }
  return { folders, whole };
}

/** The projects with a manifest today or in HEAD; without git's list, what the disk shows, and in `missed` why that may not be all. */
function listedProjects(root: string, top: string): { projects: string[]; missed: string | null } {
  const list = (...tree: string[]) => runLocalGit(["-C", root, "ls-files", "-z", ...tree, "--", MANIFESTS], undefined, undefined, { LC_ALL: "C" });
  let listed = list("--with-tree=HEAD");
  // Before the first commit there is only the index.
  if (listed.exitCode !== null && listed.stderr.includes("tree-ish HEAD not found")) listed = list();
  if (listed.ok) {
    const manifests = listed.stdout.toString().split("\0").filter(Boolean);
    return { projects: manifests.map((path) => join(top, dirname(dirname(path)))), missed: null };
  }
  const { folders, whole } = foldersWithState(top);
  const projects = folders; // mutation: search-disk
  const missed = whole ? null : listed.failure.replace(/^(git could not be started) \(.*\)$/, "$1"); // mutation: search-missed
  return { projects, missed };
}

/** The folders of a checkout that can hold a record: its root, its listed projects, and those above each folder the commit may run in. */
function projectsOf(root: string, folders: readonly string[]): { projects: string[]; missed: string | null } {
  const top = realOr(root);
  const { projects, missed } = listedProjects(root, top);
  const all = new Set([top, ...projects]);
  for (const folder of folders) {
    const inside = relative(top, realOr(folder));
    if (inside === "" || inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)) continue;
    for (let at = join(top, inside); at !== top; at = dirname(at)) all.add(at);
  }
  return { projects: [...all], missed };
}

/** Whether a project has a record; the error code when its folder cannot be read. */
function hasRecord(project: string): boolean | string {
  try {
    return readdirSync(dirname(lensRecordPath(project, ""))).some((name) => name.endsWith(".json"));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? "unknown error";
    return ["ENOENT", "ENOTDIR"].includes(code) ? false : code;
  }
}

function recordName({ branch }: OpenRecord): string {
  if (branch === undefined) return "a branch that the record does not name";
  return branch === null ? "a detached HEAD" : `branch \`${oneLine(branch)}\``;
}

const GIT_HINT = "the same commit may pass with a working git, so try that before you give a verdict";

function recordLines(project: string, record: OpenRecord, branchUnknown: string | null): string[] {
  return [
    `Best-practices record of ${recordName(record)}, written ${record.written}, project ${project}:`,
    ...record.open.map((f) => `- ${oneLine(`${f.id} ${f.document} ${f.where} — ${f.what}`)}`),
    ...(record.stale ? ["- the last record is not finished, run `finish` again"] : []),
    ...(record.reopened ? ["- the last `finish` reopened a finding: when what its verdict relied on is back, run `finish` again"] : []),
    ...record.waiting.map((id) => `- ${id} is approved, but no FR is assigned to it: run \`assign --id ${id} --fr <FR>\``),
    ...(record.departuresBroken === null ? [] : [`- no departure counts: ${oneLine(record.departuresBroken)}`]),
    ...(record.departuresUnread === null || record.departuresUnread === record.unchecked ? [] : [`- the departure rows could not be read, so each departure has the state it had at the last \`finish\`: ${oneLine(record.departuresUnread)}`]),
    ...(record.unchecked === null ? [] : [`- could not be checked again, so each finding has the state it had at the last \`finish\`${record.unchecked === branchUnknown ? "" : `: ${oneLine(record.unchecked)}`}`]),
  ];
}

/** So many records are written out; more than one count only when the branch is unknown. */
const SHOWN = 10;

const damagedReminder = ({ path, why }: { path: string; why: string }): string => {
  const what = `the best-practices record \`${path}\` could not be fully read: ${why}`;
  const wayOut = "Delete the file (its recorded findings are lost), then run `record` again.";
  return `Reminder: ${oneLine(`${what}. ${wayOut}`)}\n`;
};

const unreadableRecords = (count: number): string => (count === 1 ? "1 record could not be read" : `${count} records could not be read`);

/**
 * What the hook has to say about a commit in these checkouts, run in one of
 * these folders: a refusal, or reminders about what could not be checked; null
 * when there is nothing.
 */
export async function openFindingsAnswer(roots: readonly string[], folders: readonly string[]): Promise<{ refuse: boolean; text: string } | null> {
  const searched = roots.map((root) => projectsOf(root, folders));
  const missed = [...new Set(searched.flatMap((search) => search.missed ?? []))].map(
    (why) => `Reminder: best-practices projects in subfolders could not all be checked: ${oneLine(why)}, and the search on disk did not reach every folder.\n`,
  );
  const found = [...new Set(searched.flatMap((search) => search.projects))].map((project) => ({ project, has: hasRecord(project) }));
  missed.push(...found.flatMap(({ project, has }) => (typeof has === "string" ? [`Reminder: the best-practices records cannot be read (${has}), project ${project}.\n`] : [])));
  const projects = found.filter(({ has }) => has === true).map(({ project }) => project);
  const { recordsAtCommit } = projects.length === 0 ? { recordsAtCommit: null } : await import("./best_practices_lens");
  const answers = recordsAtCommit === null ? [] : projects.map((project) => ({ project, ...recordsAtCommit(project) }));
  missed.push(...answers.flatMap(({ damaged }) => damaged.map(damagedReminder)));
  const refusal = refusalOf(answers);
  if (refusal !== null) return { refuse: true, text: [...missed, refusal].join("") };
  const skipped = answers
    .filter(({ unreadable }) => unreadable > 0)
    .map(({ project, unreadable, branchUnknown }) => `Reminder: ${unreadableRecords(unreadable)}, project ${project}; the branch is unknown: ${oneLine(branchUnknown ?? "")}.\n`);
  const text = [...missed, ...skipped].join("");
  return text === "" ? null : { refuse: false, text };
}

type Answer = { project: string } & ReturnType<typeof import("./best_practices_lens").recordsAtCommit>;

function refusalOf(answers: readonly Answer[]): string | null {
  const open = answers.filter(({ records }) => records.length > 0); // mutation: hook-open
  if (open.length === 0) return null;

  const records = open.flatMap((answer) => answer.records);
  const findings = records.flatMap((record) => record.open);
  const unknown = open.find((answer) => answer.branchUnknown !== null)?.branchUnknown ?? null;
  const gitFailed = unknown !== null || records.some((record) => record.unchecked?.startsWith("git failed") || record.departuresUnread !== null);
  const tool = (name: string) => `bun run ${quoted(join(import.meta.dir, name))}`;
  const remedies = [
    ...(gitFailed ? ["Repair git and commit again."] : []),
    ...(findings.some((f) => f.filed) ? ["For a finding `f-…`: repair the code or answer it, give a verdict (`verdict <finding> fixed`, `departure <id>`, `rule-exception \"<quote>\"` or `claim-false \"<reason>\"`), then run `finish`."] : []),
    ...(findings.some((f) => !f.filed) ? ["For a document: read it and `record` again (`not-read:`), make it readable (`refused:`), or restore it or let the operator confirm the change with `ask` and `confirm` (`changed:`); then run `finish`."] : []),
    ...open.map(({ project }) => `The commands are verbs of \`${tool("best_practices_lens.ts")}\`, with \`--root ${quoted(project)}\` at the end.`),
    ...(records.some((record) => record.waiting.length > 0) ? [`\`assign\` is a verb of \`${tool("best_practices_departure.ts")}\`.`] : []),
  ];
  return [
    `Refusing: ${findings.length === 1 ? "a best-practices finding is" : `${findings.length} best-practices findings are`} still open.`,
    ...open.flatMap(({ project, branchUnknown, records: own, unreadable }) => [
      ...own.slice(0, SHOWN).flatMap((record) => recordLines(project, record, branchUnknown)),
      ...(own.length > SHOWN ? [`and ${own.length - SHOWN} older records with open findings, project ${project}`] : []),
      ...(unreadable > 0 ? [`${unreadableRecords(unreadable)}, project ${project}`] : []),
    ]),
    ...(unknown === null ? [] : [`The branch is unknown, so every finished record counts: ${oneLine(unknown)}.`]),
    ...(gitFailed ? [`Because git failed, ${GIT_HINT}.`] : []),
    `Remedy: ${remedies.join(" ")}`,
    "Context: mode=hook, ticket=unbound, skill=dev-process-toolkit:implement, hook=pre-commit-gate-check",
    "",
  ].join("\n");
}
