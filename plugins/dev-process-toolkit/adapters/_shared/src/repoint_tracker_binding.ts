// repoint_tracker_binding — STE-612.
//
// /setup's repoint flag (§ 0c) re-points a repository's tracker binding
// at another project of the same tracker. `docs/setup-reference.md` § 0c lists
// the preconditions for that flip; this module decides rows 1 to 7 in code
// from the tracker listings the session saves to files and passes in, then
// reports row 8 after the write.
//
// Front doors:
//   bun run adapters/_shared/src/repoint_tracker_binding.ts <projectRoot> <mode> <newProject>
//     --projects <file> --containers <file> [--issue-types <file>] [--statuses <file>]
//     [--labels <file>] [--peer <path>]… [--team <team>] [--shared <tag>] [--issue-type <type>]
//   bun run adapters/_shared/src/repoint_tracker_binding.ts <projectRoot> --verify
//
// A repoint first checks CLAUDE_CODE_SESSION_ID, the session its receipt is
// written under: unset or path-unsafe refuses before any row, writing nothing
// (STE-646). It then prints one `<n> PASS|REFUSE|NOT-APPLICABLE <reason>` line
// per row, rows 1 to 7 in order, and exits 1 when any row refuses — having
// written nothing. When none refuses it re-points CLAUDE.md through
// `writeTrackerSubsection` (STE-603) alone, writes one `repoint` receipt
// (STE-602) as that writer's commit step — a receipt that cannot be written
// restores CLAUDE.md byte for byte and refuses — prints row 8's `8 …` report
// lines (branches and worktrees still binding the old project, and the legacy
// bindings that keep it alive), and prints the receipt's `dpt-receipt:` line
// last. A row whose input is absent, unreadable or malformed REFUSES; it
// never passes on an input it could not read.
//
// `--verify` re-reads the status vocabulary (`specs/tracker-config.yaml` on a
// legacy tree, the serialized `task_tracking.status_vocabulary` on a
// settings-file tree — STE-710) against the status snapshot
// and config sha256 of this session's latest `repoint` receipt and prints
// `verify UNCHANGED` (byte-identical to the recorded config), `verify PASS`
// (rewritten, every status kept) or `verify FAIL` (a status dropped, exit 1).
// It writes nothing.
//
// Not every run is a repoint. A sub-section whose `project:` is the
// `<deferred>` placeholder is a RESUME; one already bound to `<newProject>` is
// a DECLARE (STE-603). Neither runs the rows: the command prints `resume` or
// `declare`, hands straight to the sub-section writer with any `--shared` /
// `--issue-type` declaration, and prints the writer's diff and whether it
// wrote anything. The writer refuses to move a bound project on its own —
// only the rows route waives that check (`repoint: true`, STE-645) — and the
// declare route itself refuses a `--team` that moves a key-shaped Linear team
// (on a resume the writer refuses it). The rows route never declares:
// `--shared` / `--issue-type` there refuse before any row, naming the
// declare-first command (`--issue-type` on Linear refuses outright). A
// sub-section with no `project:` value at all is
// neither: it refuses before any row, naming a restore from git when a
// shared-container declaration survives, and the writer's `--project` when
// none does. A Linear resume onto `team: <deferred>` needs `--team`.

import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  listingProvider,
  milestoneLabel,
  planFileHeadingToMilestoneName,
  resolveAttachTarget,
} from "./attach_project_milestone";
import { readActiveSpecsFromGit, type ActiveSpecsRead } from "./active_plan_ship_ready";
import { nfr10Message, runningDptManifestPath } from "./dpt_version";
import { parseFrontmatter } from "./frontmatter";
import { parseMilestoneToken } from "./milestone_token";
import { parsePlanHeading } from "./plan_heading";
import { readListingFile, type ReadListing } from "./resolve_milestone_identity";
import { readTaskTrackingSection } from "./resolver_config";
import {
  declarationContext,
  floorLine,
  projectLinesOf,
  RESTORE_PROJECT_REMEDY,
  sharedDeclarationParts,
  shellArg,
  TrackerBindingRestoreError,
  writeTrackerSubsection,
} from "./setup/tracker_binding_write";
import { parseWorktreePorcelain, runGit } from "./target_repo";
import {
  epicTokenOutside,
  epicTokenPrefix,
  activeJiraKeyOf,
  foreignJiraKeyProject,
  jiraKeyOf,
  mdFiles,
  runTaskTrackingWorkspaceBindingPresentProbe,
} from "./task_tracking_workspace_binding_present";
import { detectSettingsSource, SETTINGS_FILE } from "./project_settings";
import { TRACKER_CONFIG } from "./project_settings_legacy";
import { readTrackerConfig } from "./tracker_config";
import { announceReceipt, assertReceiptSession, oneLine, printable, readSessionReceipts, receiptDigest, writeReceipt } from "./tracker_receipts";
import {
  locateSubsection,
  readWorkspaceBinding,
  type WorkspaceAdapterKey,
  type WorkspaceBinding,
} from "./workspace_binding";
import { LINEAR_TEAM_KEY, ONE_FILE, readCompleteList, readJiraAnswer, readRenamedProjectPages, readRenamedTeamStatuses, readTrackerPage, savedAnswers, type CompleteListTool, type ListingRead } from "./tracker_answer";

export type RowVerdict = "PASS" | "REFUSE" | "NOT-APPLICABLE";

export interface RowResult {
  row: number;
  verdict: RowVerdict;
  reason: string;
  /** Row 4 only: the tracker config's statuses, the snapshot the `repoint` receipt records. */
  statusSnapshot?: string[];
  /**
   * The inputs whose completeness this row relied on as ASSERTED by the
   * session (an `isLast: true` the session wrote), not proven by the tracker —
   * the receipt's `assertedCompleteness`. Absent when every input was proven.
   */
  asserted?: AssertedInput[];
}

/**
 * An input whose COMPLETENESS the session asserts rather than the tracker proves.
 *
 * The older wording here said "an input no tracker tool lists", which was true
 * when it was written and is not true now: Jira statuses ARE listable, through
 * the adapter's declared `list_project_statuses` capability. That correction
 * landed in `docs/setup-reference.md` and in `readStatuses` below, and this
 * comment one file away kept describing the world before it.
 *
 * Three states, deliberately distinguished, because collapsing them is how a
 * weaker claim gets laundered into a stronger one's wording:
 *   - `labels`              — genuinely unlistable; no Atlassian tool lists them.
 *   - `statuses`            — a full listing; plausibly complete, unprovably so.
 *   - `statuses:transitions`— derived from ONE issue's available transitions, so
 *     it is the set reachable from that issue's current state: PARTIAL BY
 *     CONSTRUCTION, not merely unproven. Row 4 refuses when the config lacks a
 *     status the listing names, so a shorter list is strictly EASIER to pass —
 *     which makes recording this distinctly a correctness matter and not
 *     bookkeeping.
 */
export type AssertedInput = "statuses" | "labels" | "statuses:transitions";

/**
 * Appended to every printed row line that relied on an asserted-complete
 * input. Fixed and greppable: a reader can tell asserted from proven without
 * the FR. A row reading only measured inputs never carries it.
 */
export const COMPLETENESS_ASSERTED_MARKER = "[completeness asserted by the session, not proven by the tracker]";

export interface RepointArgs {
  projectRoot: string;
  mode: WorkspaceAdapterKey;
  newProject: string;
  projects?: string;
  containers?: string;
  issueTypes?: string;
  statuses?: string;
  labels?: string;
  peers: string[];
  team?: string;
  /** `--shared <tag>`: declare this repository shared under that repo_tag (declare/resume only). */
  shared?: string;
  /** `--issue-type <type>`: the jira_issue_type to declare (declare/resume only). */
  declaredIssueType?: string;
}

/** A refusal raised before any row runs (arguments, mode, section). NFR-10 shape, every part flattened. */
export class RepointRefusal extends Error {
  constructor(verdict: string, remedy: string, context: string) {
    super(nfr10Message(oneLine(verdict), oneLine(remedy), oneLine(context)));
    this.name = "RepointRefusal";
  }
}

const COMMAND = 'bun run "${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/repoint_tracker_binding.ts"';

const USAGE =
  `${COMMAND} <projectRoot> <jira|linear> <newProject> --projects <file> --containers <file> [--issue-types <file>] [--statuses <file>] [--labels <file>] [--peer <path>]… [--team <team>] [--shared <tag>] [--issue-type <type>]`;

const DEFERRED = "<deferred>";

// ------------------------------------------------------------------ inputs

/** One parsed input, or the reason it could not be read. */
type Input<T> = { ok: true; value: T } | { ok: false; reason: string };

function failed(reason: string): { ok: false; reason: string } {
  return { ok: false, reason };
}

function isObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/** The first line of a thrown value's message. */
function firstLine(e: unknown): string {
  return (e instanceof Error ? e.message : String(e)).split("\n")[0]!;
}

/** A filesystem error's code (`ENOENT`, …), else its message. */
function errCode(e: unknown): string {
  return (e as NodeJS.ErrnoException).code ?? (e as Error).message;
}

/** Read and JSON-parse the file at `path`; `label` opens every failure reason. */
function readJsonAt(label: string, path: string): Input<unknown> {
  let text: string;
  try {
    text = readFileSync(path, "utf-8");
  } catch (e) {
    return failed(`${label} cannot be read (${errCode(e)})`);
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (e) {
    return failed(`${label} is not JSON (${(e as Error).message})`);
  }
}

/** Read and JSON-parse one listing file named by `flag`. */
function readJson(flag: string, path: string | undefined): Input<unknown> {
  if (path === undefined) return failed(`${flag} was not passed`);
  return readJsonAt(`${flag} ${path}`, path);
}

/** A parsed `{ <arrayKey>: [{ <field>: string }] }` listing, reduced to that field's values. */
function namedRows(label: string, v: unknown, arrayKey: string, field: string): Input<string[]> {
  if (!isObject(v) || !Array.isArray(v[arrayKey])) return failed(`${label} has no \`${arrayKey}\` array`);
  const out: string[] = [];
  for (const row of v[arrayKey] as unknown[]) {
    if (!isObject(row) || typeof row[field] !== "string") {
      return failed(`${label} carries a \`${arrayKey}\` row with no string \`${field}\``);
    }
    out.push(row[field] as string);
  }
  return { ok: true, value: out };
}

/**
 * A hand-assembled Jira listing (no Atlassian MCP tool lists a project's
 * statuses or labels) must itself CLAIM `isLast: true`; a missing claim
 * cannot prove absence. The claim is the session's assertion, never the
 * tracker's proof — the row that relies on it carries the marker.
 */
function notLastPage(label: string, v: Record<string, unknown>): Input<never> | undefined {
  return v.isLast === true ? undefined : failed(`${label} is not the last page (isLast is not true)`);
}

/**
 * One measured list answer (`readCompleteList`, tracker_answer.ts), proven
 * whole by the tracker or refused, reduced to each row's `field`.
 */
function readMeasuredList(flag: string, path: string | undefined, tool: CompleteListTool, field: string): Input<string[]> {
  const json = readJson(flag, path);
  if (!json.ok) return json;
  const label = `${flag} ${path}`;
  const read = readCompleteList(tool, json.value);
  if (!read.ok) return failed(`${label} is not a ${tool.split(":")[1]} answer: ${read.reason}`);
  if (!read.complete) return failed(`${label} does not prove it holds the whole list`);
  return namedRows(label, { rows: read.items }, "rows", field);
}

/** STE-987 — the renamed server's chain, proven whole or refused, reduced to each row's `name`. */
function renamedNames(label: string, read: ListingRead): Input<string[]> {
  if (!read.ok) return failed(`${label} cannot be read as the whole list: ${read.reason}`);
  return namedRows(label, { rows: read.items }, "rows", "name");
}

/**
 * `--projects`, both measured and read by the shared reader
 * (`tracker_answer.ts`): Jira the getVisibleJiraProjects answer `{ …, isLast,
 * values: [{ key }] }`, proven whole by `isLast`; Linear the list_projects
 * answer `{ projects: [{ name }], hasNextPage, cursor? }`, proven its last page,
 * or the renamed server's ListProjects pages, proven the whole list.
 */
function readProjects(args: RepointArgs): Input<string[]> {
  if (args.mode === "linear") {
    const json = readJson("--projects", args.projects);
    if (!json.ok) return json;
    const label = `--projects ${args.projects}`;
    const v = json.value;
    if (Array.isArray(v) || (isObject(v) && isObject(v.page))) return renamedNames(label, readRenamedProjectPages(savedAnswers(v)));
    const read = readTrackerPage("linear", v, "projects");
    if (!read.ok) return failed(`${label} is not a list_projects answer: ${read.reason}`);
    if (!read.page.last) return failed(`${label} is not the last page (hasNextPage is true)`);
    return namedRows(label, { projects: read.page.items }, "projects", "name");
  }
  return readMeasuredList("--projects", args.projects, "jira:getVisibleJiraProjects", "key");
}

/**
 * `--labels` (Jira): `{ values: ["label", …], isLast: true }`, hand-assembled —
 * no Atlassian MCP tool lists a project's labels, so its completeness is the
 * session's assertion (row 6 carries COMPLETENESS_ASSERTED_MARKER).
 */
function readLabels(path: string | undefined): Input<string[]> {
  const json = readJson("--labels", path);
  if (!json.ok) return json;
  const label = `--labels ${path}`;
  const v = json.value;
  if (!isObject(v) || !Array.isArray(v.values)) return failed(`${label} has no \`values\` array`);
  const partial = notLastPage(label, v);
  if (partial !== undefined) return partial;
  if (!(v.values as unknown[]).every((l) => typeof l === "string")) {
    return failed(`${label} carries a non-string label`);
  }
  return { ok: true, value: v.values as string[] };
}

/** `--containers`: parsed by the one listing reader STE-608 ships. */
function readContainers(args: RepointArgs): Input<ReadListing> {
  if (args.containers === undefined) return failed("--containers was not passed");
  try {
    return {
      ok: true,
      value: readListingFile({ mode: args.mode, project: args.newProject, listingFile: args.containers }),
    };
  } catch (e) {
    return failed(firstLine(e));
  }
}

/** `.mcp.json` at `root`: its `mcpServers` map. */
function readMcpServers(root: string): Input<Record<string, unknown>> {
  const path = join(root, ".mcp.json");
  const json = readJsonAt(path, path);
  if (!json.ok) return json;
  const v = json.value;
  if (!isObject(v) || !isObject(v.mcpServers)) return failed(`${path} has no \`mcpServers\` map`);
  return { ok: true, value: v.mcpServers };
}

/** True when the tree keeps its status vocabulary in the settings file (STE-710). */
function onSettingsFile(root: string): boolean {
  return detectSettingsSource(root) === "settings";
}

/** Where the status vocabulary lives: the settings key on a settings-file tree, the legacy file otherwise. */
function vocabularyLabel(root: string): string {
  return onSettingsFile(root) ? `${SETTINGS_FILE} task_tracking.status_vocabulary` : TRACKER_CONFIG;
}

/**
 * The bytes a `repoint` receipt hashes for the status vocabulary: the
 * serialized `task_tracking.status_vocabulary` on a settings-file tree, the
 * `specs/tracker-config.yaml` file on a legacy tree; undefined when absent.
 */
function vocabularyBytes(root: string): Buffer | undefined {
  if (onSettingsFile(root)) {
    const vocab = readTrackerConfig(join(root, "specs"));
    return vocab === null ? undefined : Buffer.from(JSON.stringify(vocab));
  }
  const path = join(root, TRACKER_CONFIG);
  return existsSync(path) ? readFileSync(path) : undefined;
}

/** The tracker status vocabulary, through the one config reader. Absent refuses. */
function readConfigStatuses(root: string): Input<string[]> {
  const specs = join(root, "specs");
  const settings = onSettingsFile(root);
  if (!settings && !existsSync(join(root, TRACKER_CONFIG))) return failed(`${TRACKER_CONFIG} is absent`);
  try {
    const config = readTrackerConfig(specs);
    if (config === null) return failed(`${vocabularyLabel(root)} is absent`);
    return { ok: true, value: config.statuses };
  } catch (e) {
    return failed(firstLine(e));
  }
}

/**
 * A refusal about what a PEER repository declares.
 *
 * MEASURED LIVE (2026-09-23): row 3 refused with `--peer <A> declares
 * jira_issue_type (none), not Task`. It named a disagreement and a file, and
 * named no action the running session could legally take — so the session took
 * the illegal one and edited the peer's CLAUDE.md. A guard's refusal INDUCED
 * the cross-repository write it exists to make visible.
 *
 * Every such reason is built here, so the six sites cannot drift apart: each
 * names what the peer declares, an action available to this repository's
 * operator alone, and the one action that is always available — dropping the
 * flag. `--peer` is an assertion about a repository this run does not own.
 */
function peerRefusal(path: string, observed: string, remedy: string): string {
  return `--peer ${path} ${observed}. ${remedy}; do not edit ${path} from here — a peer's CLAUDE.md belongs to that repository's operator — or re-run without --peer ${path}, which checks this repository alone.`;
}

/**
 * A refusal about the `--peer` FLAG rather than about what the peer declares.
 * It carries the always-available action and deliberately not the do-not-edit
 * clause: there is no declaration in dispute, and on a path that does not
 * exist the clause would be noise.
 */
const peerFlagRefusal = (path: string, observed: string): string =>
  `--peer ${path} ${observed}; name an existing peer root, or re-run without --peer ${path}.`;

/** A peer root: an existing directory holding a CLAUDE.md. */
function readPeer(path: string): Input<string> {
  let isDir = false;
  try {
    isDir = statSync(path).isDirectory();
  } catch {
    return failed(peerFlagRefusal(path, "does not exist"));
  }
  if (!isDir) return failed(peerFlagRefusal(path, "is not a directory"));
  if (!existsSync(join(path, "CLAUDE.md"))) return failed(peerFlagRefusal(path, "has no CLAUDE.md, so its binding cannot be checked"));
  return { ok: true, value: path };
}

/** The lines of `text`'s tracker sub-section, through `locateSubsection` ([] when there is none). */
function subsectionLinesIn(text: string, adapter: WorkspaceAdapterKey): string[] {
  return locateSubsection(text.replace(/\r\n?/g, "\n").split("\n"), adapter) ?? [];
}

/** The trimmed value of `key:` in `text`'s tracker sub-section. */
function subsectionValueIn(text: string, adapter: WorkspaceAdapterKey, key: string): string | undefined {
  for (const line of subsectionLinesIn(text, adapter)) {
    const m = /^([a-z_][a-z0-9_]*)\s*:\s*(.*)$/.exec(line);
    if (m && m[1] === key && m[2]!.trim().length > 0) return m[2]!.trim();
  }
  return undefined;
}

/** The trimmed value of `key:` in the tracker sub-section of the CLAUDE.md at `claudeMdPath`. */
function subsectionValue(claudeMdPath: string, adapter: WorkspaceAdapterKey, key: string): string | undefined {
  return subsectionValueIn(readFileSync(claudeMdPath, "utf-8"), adapter, key);
}

/** The `url` of the `.mcp.json` entry `name` under `root`. */
function mcpEntryUrl(root: string, name: string | undefined): Input<string> {
  const servers = readMcpServers(root);
  if (!servers.ok) return servers;
  if (name === undefined || name === "") return failed(`${join(root, "CLAUDE.md")} declares no mcp_server`);
  const entry = servers.value[name];
  if (entry === undefined) {
    return failed(`mcp_server ${name} names no entry in ${join(root, ".mcp.json")} (entries: ${Object.keys(servers.value).join(", ") || "none"})`);
  }
  if (!isObject(entry) || typeof entry.url !== "string") return failed(`${join(root, ".mcp.json")} entry ${name} has no string url`);
  return { ok: true, value: entry.url };
}

interface PlanFile {
  token: string;
  path: string;
}

/**
 * Plan files carrying a milestone token name, under `specs/plan/` (active,
 * never `archive/`) or `specs/plan/archive/` (archived), sorted by name.
 */
function planFiles(root: string, archived: boolean): PlanFile[] {
  const dir = archived ? join(root, "specs", "plan", "archive") : join(root, "specs", "plan");
  return mdFiles(dir)
    .map((name) => ({ token: name.slice(0, -3), path: join(dir, name) }))
    .filter((p) => parseMilestoneToken(p.token) !== null);
}

/** Numeric `M<N>` plan files, active or archived. */
function numericPlans(root: string, archived: boolean): PlanFile[] {
  return planFiles(root, archived).filter((p) => parseMilestoneToken(p.token)?.kind === "numeric");
}

// ------------------------------------------------------------------ routing

export type Route =
  | { kind: "resume" }
  | { kind: "declare" }
  | { kind: "rows"; oldProject: string; binding: Input<WorkspaceBinding> };

/**
 * STE-646: the declare-route command on the CURRENT project `currentProject`
 * with the declaration `flags` — what the rows route's flag refusal and rows
 * 2 and 3's own-side refusals tell the operator to run first.
 */
function declareFirstCommand(args: RepointArgs, currentProject: string, flags: string[]): string {
  return [COMMAND, shellArg(args.projectRoot), args.mode, shellArg(currentProject), ...flags].join(" ");
}

/**
 * Refuse a run that has no binding to move (`mode: none`, no section, or a
 * mode that differs from the one passed), else route it: resume, declare, or
 * the rows.
 */
export function routeRepoint(args: RepointArgs): Route {
  const claudeMd = join(args.projectRoot, "CLAUDE.md");
  const context = `projectRoot=${args.projectRoot}, mode=${args.mode}, newProject=${args.newProject}`;
  const section = readTaskTrackingSection(claudeMd);
  if (Object.keys(section).length === 0) {
    throw new RepointRefusal(
      "Refusing: CLAUDE.md has no `## Task Tracking` section — there is no tracker binding to re-point.",
      "creating a binding is fresh setup, not a repoint: run /dev-process-toolkit:setup instead.",
      `${context}, section=missing`,
    );
  }
  const mode = section["mode"] ?? "";
  if (mode === "" || mode === "none") {
    throw new RepointRefusal(
      "Refusing: `## Task Tracking` is in `mode: none` — there is no tracker binding to re-point.",
      "binding a tracker is fresh setup, not a repoint: run /dev-process-toolkit:setup to choose a tracker mode.",
      `${context}, declared_mode=${mode === "" ? "absent" : mode}`,
    );
  }
  if (mode !== args.mode) {
    throw new RepointRefusal(
      `Refusing: CLAUDE.md declares \`mode: ${mode}\`, not the \`${args.mode}\` this run names — a repoint never changes the tracker mode.`,
      `pass the declared mode, or switch trackers through /dev-process-toolkit:setup --migrate.`,
      `${context}, declared_mode=${mode}`,
    );
  }

  let binding: Input<WorkspaceBinding>;
  try {
    binding = { ok: true, value: readWorkspaceBinding(claudeMd, args.mode) };
  } catch (e) {
    binding = failed(firstLine(e));
  }
  // One read of CLAUDE.md for every guard below, so none can see other bytes.
  const text = readFileSync(claudeMd, "utf-8");
  const subLines = subsectionLinesIn(text, args.mode);
  // A refused declaration still names its project: read the line the reader read.
  const project = binding.ok ? binding.value.project : subsectionValueIn(text, args.mode, "project");
  // STE-645: two `project:` lines bind nothing one reader agrees on (the
  // writer rewrites the first, the reader keeps the last) — refuse before any
  // row, with the writer's own cause and remedy.
  const projectLines = projectLinesOf(subLines);
  if (projectLines.length > 1) {
    const title = args.mode === "jira" ? "Jira" : "Linear";
    throw new RepointRefusal(
      `Refusing: the \`### ${title}\` sub-section carries ${projectLines.length} \`project:\` lines (${projectLines.join(", ")}), so there is no one binding to re-point.`,
      `keep exactly one \`project:\` line in the \`### ${title}\` sub-section by hand, then re-run.`,
      `${context}, key=project, current="${projectLines.join("|")}"`,
    );
  }
  // STE-645: only `<deferred>` resumes. An absent `project:` names no project
  // to resume from, so it refuses before any row is decided or printed.
  if (project === undefined) {
    const declared = sharedDeclarationParts(subLines);
    throw new RepointRefusal(
      `Refusing: the \`### ${args.mode === "jira" ? "Jira" : "Linear"}\` sub-section has no \`project:\` value, so there is no binding to re-point and nothing to resume.`,
      declared.length > 0
        ? RESTORE_PROJECT_REMEDY
        : `bind a project first with bun run "\${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/setup/tracker_binding_write.ts" ${shellArg(args.projectRoot)} ${args.mode} --project <p>, then re-run.`,
      `${context}, key=project, current=absent${declared.length > 0 ? `, ${declarationContext(declared)}` : ""}`,
    );
  }
  if (project === DEFERRED) {
    // STE-645: a Linear resume onto a still-deferred team would bind a project
    // no team owns — refuse before writing unless --team names one.
    if (args.mode === "linear" && args.team === undefined) {
      const team = binding.ok ? binding.value.team : subsectionValueIn(text, args.mode, "team");
      if (team === DEFERRED) {
        throw new RepointRefusal(
          "Refusing: the `### Linear` sub-section has `team: <deferred>`, so resuming would bind a project with no team.",
          "re-run with --team <team> to bind the team alongside the project.",
          `${context}, key=team, current=${DEFERRED}`,
        );
      }
    }
    return { kind: "resume" };
  }
  if (project === args.newProject) {
    // STE-646: the declare route never moves a key-shaped team — refuse before
    // the writer; a display-name team is still replaced by a key-shaped --team.
    if (args.mode === "linear" && args.team !== undefined) {
      const team = binding.ok ? binding.value.team : subsectionValueIn(text, args.mode, "team");
      if (team !== undefined && LINEAR_TEAM_KEY.test(team) && team !== args.team) {
        throw new RepointRefusal(
          `Refusing: CLAUDE.md binds Linear \`team: ${team}\`, and a declare on ${project} never moves the team to ${args.team}.`,
          `re-run without --team to keep team ${team}.`,
          `${context}, key=team, current="${team}", requested="${args.team}"`,
        );
      }
    }
    return { kind: "declare" };
  }
  // STE-646: rows 2 and 3 read the pre-flip declaration, so the rows route
  // never declares — refuse the declaration flags before any row, naming the
  // command that declares them on the CURRENT project first.
  const declFlags = [
    ...(args.shared !== undefined ? ["--shared"] : []),
    ...(args.declaredIssueType !== undefined ? ["--issue-type"] : []),
  ];
  if (args.mode === "linear" && args.declaredIssueType !== undefined) {
    throw new RepointRefusal(
      `Refusing: --issue-type on a Linear repoint — Linear has no issue type, so there is nothing to declare.`,
      `re-run without --issue-type.`,
      `${context}, current=${project}, flags=${declFlags.join("|")}`,
    );
  }
  if (declFlags.length > 0) {
    const declareFirst = declareFirstCommand(args, project, [
      `--shared ${args.shared !== undefined ? shellArg(args.shared) : "<tag>"}`,
      ...(args.mode === "jira" ? [`--issue-type ${args.declaredIssueType !== undefined ? shellArg(args.declaredIssueType) : "<type>"}`] : []),
    ]);
    throw new RepointRefusal(
      `Refusing: ${declFlags.join(" and ")} on a repoint from ${project} to ${args.newProject} — rows 2 and 3 read the declaration as it stands before the flip, so a repoint never declares.`,
      `declare on the current project first with ${declareFirst}, then re-run this repoint without ${declFlags.join(" or ")}.`,
      `${context}, current=${project}, flags=${declFlags.join("|")}`,
    );
  }
  return { kind: "rows", oldProject: project, binding };
}

// ------------------------------------------------------------------ rows

function row(n: number, verdict: RowVerdict, reason: string): RowResult {
  return { row: n, verdict, reason: oneLine(reason) };
}

/** Probe #25's violation reasons for the tree at `root`, joined; `undefined` when it reports none. */
async function probe25Violations(root: string): Promise<string | undefined> {
  const report = await runTaskTrackingWorkspaceBindingPresentProbe(root);
  if (report.violations.length === 0) return undefined;
  return report.violations.map((v) => v.reason).join("; ");
}

/** STE-646: row 2's and row 3's own-side remedy — declare `flag` on the CURRENT project `oldProject`, then re-run. */
function declareFirstRemedy(args: RepointArgs, oldProject: string, flag: string): string {
  return `Declare it on the current project first with ${declareFirstCommand(args, oldProject, [flag])}, then re-run this repoint`;
}

/** Row 2: probe #25 in process here and at each peer, then each peer's project and tag. */
async function decideRow2(args: RepointArgs, binding: Input<WorkspaceBinding>, peers: Input<string>[], oldProject: string): Promise<RowResult> {
  const own = await probe25Violations(args.projectRoot);
  if (own !== undefined) return row(2, "REFUSE", `probe #25 reports: ${own}`);
  if (!binding.ok) return row(2, "REFUSE", binding.reason);
  const tag = binding.value.repoTag;
  if (tag === undefined) return row(2, "REFUSE", `the target is shared and this repository declares no repo_tag. ${declareFirstRemedy(args, oldProject, args.mode === "jira" ? "--shared <tag> --issue-type <type>" : "--shared <tag>")}`);
  for (const peer of peers) {
    if (!peer.ok) return row(2, "REFUSE", peer.reason);
    const path = peer.value;
    const theirs = await probe25Violations(path);
    if (theirs !== undefined) return row(2, "REFUSE", peerRefusal(path, `reports probe #25 violations: ${theirs}`, "That peer's own operator repairs its binding"));
    let pb: WorkspaceBinding;
    try {
      pb = readWorkspaceBinding(join(path, "CLAUDE.md"), args.mode);
    } catch (e) {
      return row(2, "REFUSE", peerRefusal(path, `has an unreadable binding: ${firstLine(e)}`, "That peer's own operator repairs it"));
    }
    if (pb.project !== args.newProject) {
      return row(2, "REFUSE", peerRefusal(path, `binds project ${pb.project ?? "(none)"}, not ${args.newProject}`, `Repoint this repository to the project that peer binds, or have that peer's operator repoint it to ${args.newProject}`));
    }
    if (pb.repoTag === undefined) return row(2, "REFUSE", peerRefusal(path, "declares no repo_tag", "That peer is not bootstrapped for a shared container: its own operator declares a repo_tag there"));
    if (pb.repoTag === tag) return row(2, "REFUSE", peerRefusal(path, `declares the same repo_tag ${tag}, which no two repositories in one container may share`, "Change THIS repository's repo_tag to one nothing else uses"));
  }
  return row(2, "PASS", peers.length === 0 ? "peers=0 (not checked)" : `peers=${peers.length}, each bound to ${args.newProject} under a distinct tag`);
}

/**
 * Row 3 (Jira): `jira_issue_type` declared, offered by `--issue-types` (the
 * measured getJiraProjectIssueTypesMetadata answer, proven whole), and the
 * same at every peer.
 */
function decideRow3(args: RepointArgs, peers: Input<string>[], oldProject: string): RowResult {
  const types = readMeasuredList("--issue-types", args.issueTypes, "jira:getJiraProjectIssueTypesMetadata", "name");
  if (!types.ok) return row(3, "REFUSE", types.reason);
  const own = subsectionValue(join(args.projectRoot, "CLAUDE.md"), "jira", "jira_issue_type");
  if (own === undefined) return row(3, "REFUSE", `this repository declares no jira_issue_type. ${declareFirstRemedy(args, oldProject, "--issue-type <type>")}`);
  if (!types.value.includes(own)) {
    return row(3, "REFUSE", `jira_issue_type ${own} is not offered by ${args.newProject} (--issue-types lists ${types.value.join(", ")})`);
  }
  for (const peer of peers) {
    if (!peer.ok) return row(3, "REFUSE", peer.reason);
    const theirs = subsectionValue(join(peer.value, "CLAUDE.md"), "jira", "jira_issue_type");
    if (theirs !== own) {
      return row(
        3,
        "REFUSE",
        theirs === undefined
          ? peerRefusal(peer.value, `declares no jira_issue_type, and this repository declares ${own}`, "That peer is not bootstrapped for this shared space: its own operator declares it")
          : peerRefusal(peer.value, `declares jira_issue_type ${theirs}, and this repository declares ${own}`, `Set THIS repository's jira_issue_type to ${theirs} if the peer is right, or have that peer's operator change theirs`),
      );
    }
  }
  return row(3, "PASS", `jira_issue_type ${own} is offered by ${args.newProject}${peers.length > 0 ? " and declared by every peer" : ""}`);
}

/** Row 5: `mcp_server` names an entry in `.mcp.json`; each peer's entry points at the same URL. */
function decideRow5(args: RepointArgs, peers: Input<string>[]): RowResult {
  const ownName = readTaskTrackingSection(join(args.projectRoot, "CLAUDE.md"))["mcp_server"];
  const own = mcpEntryUrl(args.projectRoot, ownName);
  if (!own.ok) return row(5, "REFUSE", own.reason);
  const spellings = new Set([ownName!]);
  for (const peer of peers) {
    if (!peer.ok) return row(5, "REFUSE", peer.reason);
    const theirName = readTaskTrackingSection(join(peer.value, "CLAUDE.md"))["mcp_server"];
    const theirs = mcpEntryUrl(peer.value, theirName);
    if (!theirs.ok) return row(5, "REFUSE", peerRefusal(peer.value, `has an unreadable mcp entry: ${theirs.reason}`, "That peer's own operator repairs it"));
    if (theirs.value !== own.value) {
      return row(5, "REFUSE", peerRefusal(peer.value, `has its ${theirName} entry pointing at ${theirs.value}, not ${own.value}`, "Point THIS repository's entry at that URL if the peer is right, or have that peer's operator change theirs"));
    }
    spellings.add(theirName!);
  }
  const names = [...spellings];
  return row(
    5,
    "PASS",
    `one server ${own.value}${names.length > 1 ? ` under ${names.length} spellings: ${names.join(", ")}` : ` as ${names[0]}`}`,
  );
}

/** Where a spec is live, for a row 7 line: nothing when this checkout's own tree holds it, else every source. */
function whereLive(root: string, sources: readonly string[]): string {
  const own = new Set([`worktree ${resolve(root)}`, `worktree ${realpathOr(root)}`]);
  if (sources.some((src) => own.has(src))) return "";
  return ` (on ${sources.join(", ")})`;
}

function realpathOr(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/**
 * Row 7: no active plan or FR is left in the old container. Each active plan's
 * container is resolved through `resolveAttachTarget` over the `--containers`
 * listing (the attach front door's read-only provider); an Epic-keyed token
 * outside the new project's Epic-token prefix is an old-project container.
 * Active FRs bound to an unresolved plan are named with it. Jira: an active FR
 * whose tracker key belongs to another project refuses. The two Jira checks
 * are probe #25's key-prefix leg's own (`epicTokenOutside`,
 * `foreignJiraKeyProject`), so the probe and this row cannot disagree.
 */
async function decideRow7(args: RepointArgs, listing: ReadListing): Promise<RowResult> {
  // Every source the repository holds work in (M_685ff6 review): a plan or FR
  // active on an unmerged branch, a second worktree or a remote-tracking ref
  // keeps creating in the old project after the flip, so it refuses too. A
  // read failure refuses — never read as "no active work".
  let specs: ActiveSpecsRead;
  try {
    specs = await readActiveSpecsFromGit(args.projectRoot);
  } catch (e) {
    return row(7, "REFUSE", `the repository's git state cannot be read (${firstLine(e)}), so active work on other branches or worktrees is unknown`);
  }
  const frs = specs.frs.map((f) => {
    const fm = parseFrontmatter(f.body, { lenient: true });
    const milestone = typeof fm["milestone"] === "string" ? (fm["milestone"] as string).trim() : "";
    return { id: f.name, milestone, jiraKey: activeJiraKeyOf(f.body), where: whereLive(args.projectRoot, f.sources) };
  });
  const provider = listingProvider(args.mode, listing);
  const newPrefix = args.mode === "jira" ? epicTokenPrefix(args.newProject) : undefined;
  const stranded: string[] = [];
  for (const spec of specs.plans) {
    const plan = { token: spec.name, where: whereLive(args.projectRoot, spec.sources) };
    let why: string | undefined;
    if (newPrefix !== undefined && epicTokenOutside(plan.token, newPrefix)) {
      why = `its container is outside ${args.newProject}`;
    } else {
      let name: string | undefined;
      const heading = parsePlanHeading(spec.body);
      if (heading === null) {
        why = `has no milestone heading to resolve (expected \`## ${plan.token} — <title>\`)`;
      } else {
        name = heading;
      }
      if (name !== undefined) {
        try {
          await resolveAttachTarget(provider, args.newProject, name, { sleep: async () => {} });
        } catch (e) {
          why = `resolves to no container in --containers (${firstLine(e)})`;
        }
      }
    }
    if (why === undefined) continue;
    const bound = frs.filter((f) => f.milestone === plan.token).map((f) => `${f.id}${f.where}`);
    stranded.push(`plan ${plan.token}${plan.where} ${why}${bound.length > 0 ? `; active FRs ${bound.join(", ")}` : ""}`);
  }
  if (args.mode === "jira") {
    for (const fr of frs) {
      if (fr.jiraKey !== undefined && foreignJiraKeyProject(fr.jiraKey, args.newProject) !== undefined) {
        stranded.push(`active FR ${fr.id}${fr.where} is keyed ${fr.jiraKey}, not ${args.newProject}`);
      }
    }
  }
  if (stranded.length > 0) {
    return row(7, "REFUSE", `active work left in the old container: ${stranded.map(oneLine).join("; ")}`);
  }
  return row(7, "PASS", `every active plan resolves in --containers (${listing.rowKeys.length} rows); no active FR is keyed outside ${args.newProject}`);
}

/** Row 1: the new project is visible in `--projects`. */
function decideRow1(args: RepointArgs): RowResult {
  const projects = readProjects(args);
  if (!projects.ok) return row(1, "REFUSE", projects.reason);
  if (!projects.value.includes(args.newProject)) {
    return row(1, "REFUSE", `project ${args.newProject} is absent from the --projects listing`);
  }
  return row(1, "PASS", `project ${args.newProject} is listed`);
}

/**
 * `--statuses`: Linear the measured list_issue_statuses answer — a BARE array,
 * the whole list — or the renamed server's Team reads with `issueStates`, proven
 * whole (both read by `tracker_answer.ts`); Jira a
 * `{ statuses: [{ name }], isLast: true }` wrapper around an answer that IS
 * fetchable and should be FETCHED rather than typed.
 *
 * This comment used to say no Atlassian MCP tool lists a project's statuses.
 * That was wrong, and wrong in a way that cost a live leg: `adapters/jira.md`
 * declares `list_project_statuses: true`, `tracker_config_proposal.ts` consumes
 * that declaration, and two paths are specified there — `allowedValues`
 * introspection for company-managed projects and `getTransitionsForJiraIssue`
 * → `to.name` for team-managed ones. A child reading the old sentence built the
 * listing by hand, and a hand-built gate input reads as fabricated evidence.
 *
 * Its COMPLETENESS is a different claim and is still asserted, never proven:
 * no tracker proves a listing is the whole listing, so `isLast` stays the
 * session's word here exactly as it was (see COMPLETENESS_ASSERTED_MARKER).
 * Fetching the contents did not close that, and nothing below changed.
 */
function readStatuses(args: RepointArgs): Input<{ names: string[]; from: AssertedInput }> {
  if (args.mode === "linear") {
    const file = readJson("--statuses", args.statuses);
    if (!file.ok) return file;
    const v = file.value;
    const label = `--statuses ${args.statuses}`;
    // The older server's answer is itself an array, of status rows; an array of answers holds arrays or `entities`.
    const isAnswer = (a: unknown): boolean => isObject(a) && Array.isArray(a.entities);
    if (isAnswer(v) || (Array.isArray(v) && v.some((a) => Array.isArray(a) || isAnswer(a)))) {
      const team = args.team ?? subsectionValue(join(args.projectRoot, "CLAUDE.md"), "linear", "team");
      if (team === undefined || !LINEAR_TEAM_KEY.test(team)) {
        return failed(`${label} cannot be checked against the declared team: ${team === undefined ? "no team is declared" : `\`${team}\` is not a team key`}. Re-run with --team <KEY>`);
      }
      const renamed = renamedNames(label, readRenamedTeamStatuses(savedAnswers(v), team));
      return renamed.ok ? { ok: true, value: { names: renamed.value, from: "statuses" } } : renamed;
    }
    // A bare array is only the older server's answer; rows of any other shape are a renamed answer's, copied out.
    const otherShape = (r: unknown): boolean => isObject(r) && ("stateType" in r || "position" in r || !("type" in r));
    if (Array.isArray(v) && v.some(otherShape)) {
      return failed(`${label} is not the older server's status answer (its rows are id, type, name). Save the raw answers verbatim instead. ${ONE_FILE}`);
    }
    const m = readMeasuredList("--statuses", args.statuses, "linear:list_issue_statuses", "name");
    return m.ok ? { ok: true, value: { names: m.value, from: "statuses" } } : m;
  }
  const json = readJson("--statuses", args.statuses);
  if (!json.ok) return json;
  const label = `--statuses ${args.statuses}`;
  // A v2 answer holds the same list under one `data` level (tracker_answer.ts).
  const un = isObject(json.value) ? readJiraAnswer(json.value) : { ok: true as const, answer: json.value as Record<string, unknown> };
  if (!un.ok) return failed(`${label} cannot be read: ${un.reason}`);
  const o = un.answer;
  // BOTH documented Jira shapes are accepted, because both are what the tracker
  // actually returns and the session must not have to bridge them by hand.
  // `adapters/jira.md` names two paths: `getJiraIssueTypeMetaWithFields`
  // `allowedValues` for a company-managed project, and
  // `getTransitionsForJiraIssue` -> `to.name` for a team-managed one. The second
  // answers `{ transitions: [{ to: { name } }] }`, which carries no `statuses`
  // array and no `isLast`.
  //
  // Live leg 5 (2026-09-24) aborted at step 2 on exactly that: the child fetched
  // the documented answer, this function rejected its shape, and the only way
  // past was to reshape a fetched file — which the skill's own rule 2 forbids.
  // A guard with no legal path causes the failure it exists to prevent, and this
  // was the second instance of that class in one milestone. The projection now
  // lives HERE, in one tested place, instead of in twenty-six prompts.
  if (Array.isArray(o.transitions)) {
    const names: string[] = [];
    for (const row of o.transitions) {
      const to = isObject(row) ? row.to : undefined;
      const name = isObject(to) ? to.name : undefined;
      if (typeof name !== "string" || name.trim() === "") {
        return failed(`${label} is a transitions answer whose rows do not all carry a \`to.name\`; save the raw getTransitionsForJiraIssue answer verbatim.`);
      }
      if (!names.includes(name)) names.push(name);
    }
    if (names.length === 0) return failed(`${label} is a transitions answer with no transitions; a status list cannot be derived from it.`);
    // No `notLastPage` check: a transitions answer carries no paging and is
    // partial by construction, which the caller records rather than pretends away.
    return { ok: true, value: { names, from: "statuses:transitions" } };
  }
  const rows = namedRows(label, o, "statuses", "name");
  if (!rows.ok) return rows;
  const last = notLastPage(label, o);
  return last ?? { ok: true, value: { names: rows.value, from: "statuses" } };
}

/** Mark a row that relied on an asserted-complete input: the marker on its line, the input on the row. */
function assertedRow(r: RowResult, input: AssertedInput): RowResult {
  return { ...r, reason: `${r.reason} ${COMPLETENESS_ASSERTED_MARKER}`, asserted: [input] };
}

/** Row 4: the tracker config covers the new project's statuses; the row carries the config's status snapshot. */
function decideRow4(args: RepointArgs): RowResult {
  const statuses = readStatuses(args);
  const config = readConfigStatuses(args.projectRoot);
  if (!statuses.ok) return row(4, "REFUSE", statuses.reason);
  const names = statuses.value.names;
  // From here the row relies on the status list: asserted in Jira, proven in
  // Linear. The ASSERTED INPUT carries WHICH Jira shape it came from, because a
  // full listing and a one-issue transitions subset are different epistemic
  // states and one marker for both launders the weaker into the stronger. Row 4
  // refuses on a status the config LACKS, so a shorter list is easier to pass.
  const mark = (r: RowResult): RowResult => (args.mode === "jira" ? assertedRow(r, statuses.value.from) : r);
  if (!config.ok) return mark(row(4, "REFUSE", `${config.reason}; statuses missing: ${names.join(", ")}`));
  const missing = names.filter((s) => !config.value.includes(s));
  const r4 =
    missing.length > 0
      ? row(4, "REFUSE", `specs/tracker-config.yaml lacks ${args.newProject} statuses: ${missing.join(", ")}`)
      : row(4, "PASS", `config statuses ${config.value.join(", ")} cover ${args.newProject}'s ${names.join(", ")}`);
  return { ...mark(r4), statusSnapshot: [...config.value] };
}

/**
 * Row 6: no active numeric plan collides with a milestone the new project
 * already holds (Jira: a `--labels` label; Linear: a `--containers` name).
 */
function decideRow6(args: RepointArgs, labels: Input<string[]> | undefined, containers: Input<ReadListing>): RowResult {
  let taken: Set<string>;
  let key: (p: PlanFile) => string;
  if (labels !== undefined) {
    if (!labels.ok) return row(6, "REFUSE", labels.reason);
    taken = new Set(labels.value);
    key = (p) => milestoneLabel(p.token);
  } else {
    if (!containers.ok) return row(6, "REFUSE", containers.reason);
    // A full list_milestones window proves nothing about the milestones past
    // it (the shared reader's completeness, via readListingFile): a collision
    // there would be unseen, so the row cannot pass on it.
    if (!containers.value.complete) {
      return row(6, "REFUSE", `--containers holds ${containers.value.rowKeys.length} milestones — a full list_milestones window, which proves nothing past it — so no collision can be ruled out`);
    }
    taken = new Set((containers.value.linearRows ?? []).map((r) => r.name));
    key = (p) => {
      try {
        return planFileHeadingToMilestoneName(p.path);
      } catch {
        return p.token;
      }
    };
  }
  const collide = numericPlans(args.projectRoot, false).filter((p) => taken.has(key(p)));
  const overlap = numericPlans(args.projectRoot, true).filter((p) => taken.has(key(p))).length;
  // The Jira label list is hand-assembled: the row relies on its asserted completeness.
  const mark = (r: RowResult): RowResult => (labels !== undefined ? assertedRow(r, "labels") : r);
  if (collide.length > 0) {
    return mark(row(6, "REFUSE", `active numeric plan(s) collide with ${args.newProject}: ${collide.map((p) => `${p.token} (${key(p)})`).join(", ")}`));
  }
  return mark(row(6, "PASS", `no active numeric plan collides; overlap=${overlap} archived tokens (legacy history)`));
}

/**
 * Decide rows 1 to 7 from the parsed inputs and the repository tree. Each row
 * reads its own inputs first and refuses on any it cannot read.
 */
export async function decideRows(args: RepointArgs, route: Extract<Route, { kind: "rows" }>): Promise<RowResult[]> {
  const results: RowResult[] = [];
  const peers = args.peers.map(readPeer);
  const containers = readContainers(args);
  const labels = args.mode === "jira" ? readLabels(args.labels) : undefined;

  // Shared-ness: a declared tag, a listed container, a listed label (Jira), or a named peer.
  // A listing that cannot be read cannot prove the target empty, so it counts as shared.
  const binding = route.binding;
  const empties: string[] = [];
  let shared = args.peers.length > 0 || !binding.ok || binding.value.repoTag !== undefined;
  if (!containers.ok || containers.value.rowKeys.length > 0) shared = true;
  else empties.push("--containers lists 0 rows");
  if (labels !== undefined) {
    if (!labels.ok || labels.value.length > 0) shared = true;
    else empties.push("--labels lists 0 rows");
  }
  const unshared = `target not shared: ${[...empties, "no --peer", "no repo_tag"].join(", ")}`;

  // Row 1 — the new project is visible.
  results.push(decideRow1(args));

  // Row 2 — probe #25 green here and at every peer; a shared target carries a tag;
  // every peer binds the new project under a distinct tag.
  if (!shared) results.push(row(2, "NOT-APPLICABLE", unshared));
  else results.push(await decideRow2(args, binding, peers, route.oldProject));

  // Row 3 — the issue type (Jira only, shared targets only).
  if (args.mode === "linear") results.push(row(3, "NOT-APPLICABLE", "Linear has no issue-type override"));
  else if (!shared) results.push(row(3, "NOT-APPLICABLE", unshared));
  else results.push(decideRow3(args, peers, route.oldProject));

  // Row 4 — the tracker config and the new project's statuses.
  results.push(decideRow4(args));

  // Row 5 — one server: mcp_server names an entry here, and every peer's entry has the same URL.
  results.push(decideRow5(args, peers));

  // Row 6 — milestone collisions (Jira: --labels; Linear: --containers).
  results.push(decideRow6(args, labels, containers));

  // Row 7 — the old container.
  if (!containers.ok) results.push(row(7, "REFUSE", containers.reason));
  else results.push(await decideRow7(args, containers.value));

  return results;
}

// ------------------------------------------------------------------ the write

/** The sub-section fields every write of this command sets: the new project, and the team when passed. */
function bindingFields(args: RepointArgs): { project: string; team?: string } {
  return { project: args.newProject, ...(args.team !== undefined ? { team: args.team } : {}) };
}

/**
 * Every row passed: flip the binding through the one sub-section writer
 * (STE-603) — it re-renders the stop paragraph for the new project and keeps
 * every other line — then record one `repoint` receipt (STE-602). Returns the
 * receipt's path. The receipt is written as the writer's `commit` step: a
 * receipt that cannot be written restores CLAUDE.md byte for byte and refuses
 * (AC-STE-646.8); a restore that fails too refuses naming the file to revert.
 */
export function writeRepoint(args: RepointArgs, oldProject: string, rows: RowResult[]): string {
  const claudeMd = join(args.projectRoot, "CLAUDE.md");
  const statusSnapshot = rows.find((r) => r.row === 4)?.statusSnapshot ?? [];
  const context = `projectRoot=${args.projectRoot}, mode=${args.mode}, oldProject=${oldProject}, newProject=${args.newProject}`;
  let receipt: string | undefined;
  let receiptFailed = false;
  const commit = (): void => {
    try {
      // The config's bytes at write time, so `--verify` can tell UNCHANGED from rewritten (AC-STE-646.11).
      const vocab = vocabularyBytes(args.projectRoot);
      const trackerConfigSha256 = vocab !== undefined ? receiptDigest(vocab) : undefined;
      receipt = writeReceipt(args.projectRoot, {
        kind: "repoint",
        adapter: args.mode,
        container: args.newProject,
        subject: claudeMd,
        decision: "repoint",
        evidence: {
          oldProject,
          newProject: args.newProject,
          ...(args.team !== undefined ? { team: args.team } : {}),
          statusSnapshot,
          trackerConfig: TRACKER_CONFIG,
          ...(trackerConfigSha256 !== undefined ? { trackerConfigSha256 } : {}),
          rows: rows.map((r) => ({ row: r.row, verdict: r.verdict })),
          // Each input whose completeness the session asserted rather than the
          // tracker proved (COMPLETENESS_ASSERTED_MARKER on its row line).
          assertedCompleteness: rows.flatMap((r) => r.asserted ?? []),
        },
      });
    } catch (e) {
      receiptFailed = true;
      throw e;
    }
  };
  try {
    writeTrackerSubsection(claudeMd, args.mode, { ...bindingFields(args), repoint: true, commit });
  } catch (e) {
    if (e instanceof TrackerBindingRestoreError) {
      // The restore follows either a failed receipt (commit) or a failed
      // read-back of the written file; name the one that happened.
      const what = receiptFailed ? "the `repoint` receipt could not be written" : "the written CLAUDE.md did not read back";
      throw new RepointRefusal(
        `Refusing: ${what} (${firstLine(e.cause)}), and CLAUDE.md could not be restored (${firstLine(e.restoreError)}) — CLAUDE.md is left re-pointed from ${printable(oldProject)} to ${printable(args.newProject)}.`,
        `review ${claudeMd} (git diff -- CLAUDE.md) and revert the re-point by hand or with git checkout -- CLAUDE.md, which also discards any uncommitted edits to that file; then ${receiptFailed ? "fix the receipt store" : "fix the file so the binding reads back"} and re-run.`,
        context,
      );
    }
    if (receiptFailed) {
      throw new RepointRefusal(
        `Refusing: the \`repoint\` receipt could not be written (${firstLine(e)}); CLAUDE.md was restored byte for byte and still binds ${printable(oldProject)}.`,
        "fix the receipt store, then re-run.",
        context,
      );
    }
    throw e;
  }
  if (receipt === undefined) {
    // The writer saw no change to make, so commit never ran: record the receipt now.
    try {
      commit();
    } catch (e) {
      throw new RepointRefusal(
        `Refusing: the \`repoint\` receipt could not be written (${firstLine(e)}); CLAUDE.md was not changed.`,
        "fix the receipt store, then re-run.",
        context,
      );
    }
  }
  return receipt as string;
}

// ------------------------------------------------------------------ row 8

const GIT_TIMEOUT_MS = 10_000;

/** Run git through the shared runner; stdout, or the reason it failed. */
function gitRead(cwd: string, args: string[], input?: string): Input<Buffer> {
  let proc;
  try {
    proc = runGit(cwd, args, { timeoutMs: GIT_TIMEOUT_MS, ...(input !== undefined ? { input } : {}) });
  } catch (e) {
    return failed(`git ${args[0]} failed (${e instanceof Error ? e.message : String(e)})`);
  }
  if (proc.error) return failed(`git ${args[0]} failed (${proc.error.message})`);
  if (proc.status !== 0) return failed(`git ${args[0]} exited ${proc.status ?? "on a signal"} (${proc.stderr.toString("utf-8").trim()})`);
  return { ok: true, value: proc.stdout };
}

/** Local branches other than the current one whose committed CLAUDE.md still binds `oldProject`. */
function staleBranches(root: string, adapter: WorkspaceAdapterKey, oldProject: string): Input<string[]> {
  const refs = gitRead(root, ["for-each-ref", "--format=%(HEAD) %(refname)", "refs/heads"]);
  if (!refs.ok) return refs;
  const names: string[] = [];
  for (const line of refs.value.toString("utf-8").split("\n")) {
    if (line.length < 3 || line.startsWith("*")) continue; // the branch being repointed is not stale
    names.push(line.slice(2).replace(/^refs\/heads\//, ""));
  }
  if (names.length === 0) return { ok: true, value: [] };
  const batch = gitRead(root, ["cat-file", "--batch"], names.map((n) => `refs/heads/${n}:CLAUDE.md\n`).join(""));
  if (!batch.ok) return batch;
  const out = batch.value;
  const stale: string[] = [];
  let pos = 0;
  for (const name of names) {
    const nl = out.indexOf(0x0a, pos);
    if (nl < 0) return failed(`git cat-file --batch ended before refs/heads/${name}:CLAUDE.md`);
    const header = out.subarray(pos, nl).toString("utf-8").split(" ");
    pos = nl + 1;
    if (header.length !== 3) continue; // `<object> missing`: the branch has no CLAUDE.md
    const size = Number(header[2]);
    if (header[1] !== "blob" || !Number.isInteger(size)) {
      return failed(`git cat-file --batch answered ${header.join(" ")} for refs/heads/${name}:CLAUDE.md`);
    }
    const text = out.subarray(pos, pos + size).toString("utf-8");
    pos += size + 1;
    if (subsectionValueIn(text, adapter, "project") === oldProject) stale.push(name);
  }
  return { ok: true, value: stale };
}

function realOrSelf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/** Worktrees other than `root` whose working-tree CLAUDE.md still binds `oldProject`. */
function staleWorktrees(root: string, adapter: WorkspaceAdapterKey, oldProject: string): Input<string[]> {
  const list = gitRead(root, ["worktree", "list", "--porcelain"]);
  if (!list.ok) return list;
  const self = realOrSelf(root);
  const stale: string[] = [];
  for (const wt of parseWorktreePorcelain(list.value.toString("utf-8"))) {
    if (wt.bare || realOrSelf(wt.path) === self) continue;
    let text: string;
    try {
      text = readFileSync(join(wt.path, "CLAUDE.md"), "utf-8");
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === "ENOENT") continue; // no CLAUDE.md there binds nothing
      return failed(`${join(wt.path, "CLAUDE.md")} cannot be read (${errCode(e)})`);
    }
    if (subsectionValueIn(text, adapter, "project") === oldProject) stale.push(wt.path);
  }
  return { ok: true, value: stale };
}

/** Archived FR files under `specs/frs/archive/` whose Jira key (`jiraKeyOf`) carries `oldProject`'s prefix. */
function archivedFrsKeyedTo(root: string, oldProject: string): number {
  const dir = join(root, "specs", "frs", "archive");
  return mdFiles(dir).filter((name) =>
    jiraKeyOf(readFileSync(join(dir, name), "utf-8"))?.startsWith(`${oldProject}-`) === true,
  ).length;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * Row 8, the report (printed after a successful write): every local branch and
 * every other worktree whose CLAUDE.md still binds the old project — zero is
 * printed, never omitted; a git read failure is printed as such — then the
 * count of legacy bindings (Jira: archived FRs keyed to the old project;
 * Linear: archived plans) and why the old project must stay.
 */
export function reportRow8(args: RepointArgs, oldProject: string): string[] {
  const old = printable(oldProject);
  const lines: string[] = [];
  const branches = staleBranches(args.projectRoot, args.mode, oldProject);
  lines.push(
    branches.ok
      ? `8 ${plural(branches.value.length, "branch still binds", "branches still bind")} ${old}${branches.value.length > 0 ? `: ${branches.value.map(oneLine).join(", ")}` : ""}`
      : `8 branches could not be read (${oneLine(branches.reason)}) — stale branches still binding ${old} are unknown`,
  );
  const worktrees = staleWorktrees(args.projectRoot, args.mode, oldProject);
  lines.push(
    worktrees.ok
      ? `8 ${plural(worktrees.value.length, "worktree still binds", "worktrees still bind")} ${old}${worktrees.value.length > 0 ? `: ${worktrees.value.map(oneLine).join(", ")}` : ""}`
      : `8 worktrees could not be read (${oneLine(worktrees.reason)}) — stale worktrees still binding ${old} are unknown`,
  );
  const keep = `the old project ${old} must not be archived or deleted: those bindings are read by key`;
  lines.push(
    args.mode === "jira"
      ? `8 ${plural(archivedFrsKeyedTo(args.projectRoot, oldProject), "archived FR is", "archived FRs are")} keyed ${old}-*; ${keep}`
      : `8 ${plural(planFiles(args.projectRoot, true).length, "archived plan was", "archived plans were")} recorded under ${old}; ${keep}`,
  );
  return lines.map(oneLine);
}

// ------------------------------------------------------------------ verify

/**
 * `--verify`: re-read `specs/tracker-config.yaml` against the status snapshot
 * of this session's latest `repoint` receipt (step 7f may have rewritten the
 * config). Returns the statuses the config dropped — empty when intact. No
 * receipt refuses: what was not recorded cannot be verified. Writes nothing.
 * `unchanged` is true when the same receipt recorded a `trackerConfigSha256`
 * and the config's bytes still hash to it; a receipt without it is never unchanged.
 */
export function verifyRepoint(projectRoot: string): { dropped: string[]; unchanged: boolean } {
  const root = resolve(projectRoot);
  const context = `projectRoot=${root}`;
  const sessionId = process.env.CLAUDE_CODE_SESSION_ID ?? "";
  let latest: string[] | undefined;
  let latestSha: string | undefined;
  if (sessionId !== "") {
    for (const r of readSessionReceipts(root, sessionId).receipts) {
      if (r.kind !== "repoint" || !isObject(r.evidence)) continue;
      const snap = r.evidence.statusSnapshot;
      if (Array.isArray(snap) && snap.every((x) => typeof x === "string")) {
        latest = snap as string[];
        const sha = r.evidence.trackerConfigSha256;
        latestSha = typeof sha === "string" ? sha : undefined;
      }
    }
  }
  if (latest === undefined) {
    throw new RepointRefusal(
      "Refusing: no `repoint` receipt for this session — `--verify` cannot verify what was not recorded.",
      `run ${USAGE} first, then re-run --verify.`,
      `${context}, sessionId=${sessionId === "" ? "<unset>" : sessionId}`,
    );
  }
  const config = readConfigStatuses(root);
  if (!config.ok) {
    throw new RepointRefusal(`Refusing: cannot read the tracker config — ${config.reason}.`, `restore ${vocabularyLabel(root)}, then re-run --verify.`, context);
  }
  const present = new Set(config.value);
  const dropped = latest.filter((s) => !present.has(s));
  const bytes = vocabularyBytes(root);
  const unchanged = latestSha !== undefined && bytes !== undefined && receiptDigest(bytes) === latestSha;
  return { dropped, unchanged };
}

// ------------------------------------------------------------------ front door

/** Flatten each line of a refusal onto itself, keeping the NFR-10 line breaks. */
function oneLineParts(message: string): string {
  return message.split("\n").map(oneLine).join("\n");
}

export function parseRepointArgs(argv: string[]): RepointArgs {
  const [projectRoot, mode, newProject, ...rest] = argv;
  const context = `argv=${argv.join(" ")}`;
  if (!projectRoot || (mode !== "jira" && mode !== "linear") || !newProject) {
    throw new RepointRefusal(
      "Refusing: invalid arguments — expected <projectRoot> <jira|linear> <newProject>.",
      `run ${USAGE}`,
      context,
    );
  }
  const args: RepointArgs = { projectRoot: resolve(projectRoot), mode, newProject, peers: [] };
  const single: Record<string, "projects" | "containers" | "issueTypes" | "statuses" | "labels" | "team" | "shared" | "declaredIssueType"> = {
    "--projects": "projects",
    "--containers": "containers",
    "--issue-types": "issueTypes",
    "--statuses": "statuses",
    "--labels": "labels",
    "--team": "team",
    "--shared": "shared",
    "--issue-type": "declaredIssueType",
  };
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i]!;
    const value = rest[i + 1];
    if (value === undefined || (flag !== "--peer" && !(flag in single))) {
      throw new RepointRefusal(
        `Refusing: invalid arguments — ${value === undefined ? `${flag} has no value` : `unknown flag ${flag}`}.`,
        `run ${USAGE}`,
        context,
      );
    }
    if (flag === "--peer") args.peers.push(value);
    else args[single[flag]!] = value;
    i++;
  }
  return args;
}

if (import.meta.main) {
  try {
    const argv = process.argv.slice(2);
    if (argv.length === 2 && argv[1] === "--verify") {
      const { dropped, unchanged } = verifyRepoint(argv[0]!);
      const label = vocabularyLabel(resolve(argv[0]!));
      if (unchanged) {
        process.stdout.write(`verify UNCHANGED ${label} is byte-identical to the one the repoint recorded\n`);
        process.exit(0);
      }
      if (dropped.length === 0) {
        process.stdout.write(`verify PASS ${label} carries every status in the repoint snapshot\n`);
        process.exit(0);
      }
      process.stdout.write(`verify FAIL ${label} dropped: ${dropped.map(printable).join(", ")}\n`);
      process.exit(1);
    }
    const args = parseRepointArgs(argv);
    const route = routeRepoint(args);
    if (route.kind !== "rows") {
      // Resume and declare hand straight to the one sub-section writer (STE-603).
      const result = writeTrackerSubsection(join(args.projectRoot, "CLAUDE.md"), args.mode, {
        ...bindingFields(args),
        ...(args.shared !== undefined ? { shared: { repoTag: args.shared } } : {}),
        ...(args.declaredIssueType !== undefined ? { issueType: args.declaredIssueType } : {}),
      });
      process.stdout.write(`${route.kind}\n`);
      for (const line of result.diff.split("\n").filter((l) => l.length > 0)) process.stdout.write(`${oneLine(line)}\n`);
      process.stdout.write(`${oneLine(result.changed ? `${route.kind}: CLAUDE.md written` : `${route.kind}: nothing written`)}\n`);
      // The writer's own floor line (STE-647 AC.5): a --shared run through the
      // repoint says what happened to the floor exactly as the writer does. The
      // repoint takes no --floor; only the writer's --floor moves it.
      if (result.floorChange !== undefined) process.stdout.write(floorLine(result.floorChange, runningDptManifestPath()));
      process.exit(0);
    }
    // A receipt this run could not write refuses before any row is decided (AC-STE-646.7).
    try {
      assertReceiptSession(args.projectRoot);
    } catch (e) {
      throw new RepointRefusal(
        `Refusing: this run could not write its \`repoint\` receipt (${firstLine(e)}), so no row is decided.`,
        "run the repoint from a Claude Code session, which sets a path-safe CLAUDE_CODE_SESSION_ID, then re-run.",
        `projectRoot=${args.projectRoot}, mode=${args.mode}, newProject=${args.newProject}, env=CLAUDE_CODE_SESSION_ID`,
      );
    }
    const rows = await decideRows(args, route);
    for (const r of rows) process.stdout.write(`${r.row} ${r.verdict} ${r.reason}\n`);
    if (rows.some((r) => r.verdict === "REFUSE")) process.exit(1);
    const receipt = writeRepoint(args, route.oldProject, rows);
    for (const line of reportRow8(args, route.oldProject)) process.stdout.write(`${line}\n`);
    process.stdout.write(`${announceReceipt(receipt)}\n`);
    process.exit(0);
  } catch (e) {
    process.stderr.write(`${oneLineParts(e instanceof Error ? e.message : String(e))}\n`);
    process.exit(1);
  }
}
