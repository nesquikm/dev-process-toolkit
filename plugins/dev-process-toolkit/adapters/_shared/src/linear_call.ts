// linear_call.ts — STE-967 / STE-968: calls to Linear's renamed MCP tools, in
// the vocabulary the toolkit's rules already use (`save_issue`,
// `save_milestone`, `save_comment`, …), as atlassian_call.ts does for the v2
// Atlassian tools.
//
// The renamed tools take uuids where receipts and bindings hold ticket keys and
// names, so an id counts only when an answer the harness recorded in this
// session's transcript, on the same server, shows whose it is
// (`KnownLinearIds`). The answers' shapes are read by tracker_answer.ts
// (`linearEntityRows`); this module only walks the calls.
//
// Pure: nothing here reads a file, and nothing throws, whatever the input. An
// exception in the write gate refuses before the gate knows whether the
// repository shares its tracker at all.

import { isLinearUuid, type LinearEntityRow, type LinearEntityType, linearEntityRows } from "./tracker_answer";

/** One finished call of the transcript, in the order the results were recorded. */
export interface RecordedCall {
  /** The full tool name, `mcp__<server>__<tool>`. */
  name: unknown;
  input: unknown;
  /** The result parsed whole as JSON; undefined when it is no JSON. */
  answer: unknown;
  isError: boolean;
}

/** `mcp__<server>__<tool>` split at its last `__`, or null for any other name. */
export function mcpName(full: unknown): { server: string; tool: string } | null {
  if (typeof full !== "string" || !full.startsWith("mcp__")) return null;
  const at = full.lastIndexOf("__");
  return at <= "mcp__".length ? null : { server: full.slice("mcp__".length, at), tool: full.slice(at + 2) };
}

/** The ids one server's recorded answers make known, per entity type; the newest row that carries a key or name wins. */
export class KnownLinearIds {
  private readonly rows = new Map<string, LinearEntityRow>();

  constructor(calls: readonly RecordedCall[], server: string) {
    for (const call of calls) {
      const at = mcpName(call.name);
      if (call.isError || at === null || at.server !== server) continue;
      for (const row of linearEntityRows(at.tool, call.answer)) {
        const id = `${row.type}:${row.id.toLowerCase()}`;
        const older = this.rows.get(id);
        // A newer row without a key or name changes nothing.
        this.rows.set(id, { ...older, ...row });
      }
    }
  }

  get(type: LinearEntityType, id: string): LinearEntityRow | undefined {
    return this.rows.get(`${type}:${id.toLowerCase()}`);
  }

  /** Every known id of `type` that carries `name`, spelled exactly so. */
  named(type: LinearEntityType, name: string): string[] {
    return [...this.rows.values()].filter((r) => r.type === type && r.name === name).map((r) => r.id);
  }
}

// ---------------------------------------------------------------------------
// The renamed writes
// ---------------------------------------------------------------------------

type Input = Record<string, unknown>;
const isObj = (v: unknown): v is Input => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Why a call is refused in every shared repository, and what to do instead. */
export interface LinearProblem {
  why: string;
  remedy: string;
}

export interface CanonicalLinearCall {
  /** The older tool whose rules grade the call. */
  tool: string;
  input: Input;
  /** The tickets an issue write changes, by key. */
  subjects?: string[];
  problem?: LinearProblem;
}

/** Every input key of `CreateIssue`, `UpdateIssue` and `BulkUpdateIssue`, in exactly one class (AC-STE-967.6). */
export const LINEAR_ISSUE_KEYS = {
  graded: ["issue", "issues", "title", "project", "team", "labels", "milestone", "relationships", "issueRelations"],
  /** A template can set fields the gate does not see. */
  refused: ["template", "formFieldValues"],
  harmless: [
    "description", "assignee", "delegate", "state", "priority", "estimate", "cycle", "dueDate", "links", "parent", "releases",
    "subscribers", "sharedWith", "slaBreachDate", "slaType", "snoozedUntil", "customerRequest", "synced", "shouldSyncSlackThread", "shouldUnsyncSlackThread",
  ],
} as const;
const PASSED_KEYS: readonly string[] = [...LINEAR_ISSUE_KEYS.graded, ...LINEAR_ISSUE_KEYS.harmless];

const TICKET = /^[A-Za-z][A-Za-z0-9]*-\d+$/;
const PERSON = "leave it to a person in Linear";

/** The remedy that names the read which makes an id known to the gate. */
function readFirst(type: "Issue" | "Project" | "Team", id: string): string {
  const which = type === "Issue" ? "<ticket key>" : id;
  return `read it first with RetrieveEntities ({"entities":[{"type":"${type}","id":"${which}"}]}) on the same server, then retry.`;
}

/** Collects the first problem of a call; every later one is dropped. */
class Problems {
  first: LinearProblem | undefined;
  add(why: string, remedy: string): void {
    this.first ??= { why, remedy };
  }
}

/** The key of the ticket `ref` names, or its raw id with a problem recorded. */
function ticketKey(ref: unknown, known: KnownLinearIds, problems: Problems): string {
  const id = isObj(ref) ? text(ref.id) : "";
  if (TICKET.test(id)) return id;
  const key = id === "" ? undefined : known.get("issue", id)?.key;
  if (key !== undefined) return key;
  problems.add(
    id === "" ? "the call names no issue id" : `no answer recorded in this session on this server shows which ticket the issue id ${id} is`,
    readFirst("Issue", id),
  );
  return id;
}

/** The project `ref` names, by name; an unknown id stays as it is, with a problem recorded. */
function projectName(ref: unknown, known: KnownLinearIds, problems: Problems): string {
  if (ref === undefined || ref === null) return "";
  const id = isObj(ref) ? text(ref.id) : "";
  const name = id === "" ? undefined : known.get("project", id)?.name;
  if (name !== undefined) return name;
  problems.add(
    id === "" ? "the call's `project` is not `{id}`" : `no answer recorded in this session on this server shows which project ${id} is`,
    readFirst("Project", id === "" ? "<project id>" : id),
  );
  return id;
}

/** The names a label list holds; an id no answer shows has a problem recorded. */
function labelNames(refs: unknown, known: KnownLinearIds, problems: Problems): string[] {
  return list(refs).flatMap((ref) => {
    const given = isObj(ref) ? ref : {};
    if (typeof given.name === "string" && given.id === undefined) return [given.name];
    const name = typeof given.id === "string" ? known.get("label", given.id)?.name : undefined;
    if (name !== undefined) return [name];
    problems.add(
      typeof given.id === "string" ? `no answer recorded in this session on this server shows which label ${given.id} is` : "a label of the call has neither `id` nor `name`",
      'send the label by its name ({"name":"<label>"}), then retry.',
    );
    return [];
  });
}

/** The milestone id; one named by position is a problem, because it can move between the check and the write. */
function milestoneOf(ref: unknown, problems: Problems): string {
  if (ref === undefined || ref === null) return "";
  if (isObj(ref) && isLinearUuid(ref.id) && ref.type === undefined) return ref.id;
  problems.add(
    isObj(ref) && ref.type !== undefined ? `the milestone is given as ${JSON.stringify(ref.type)}, not by id, so which milestone the write binds is not known` : "the call's `milestone` is not `{id}`",
    'name the milestone by its id ({"id":"<milestone id>"}), then retry.',
  );
  return "";
}

const RELATION_KEYS = ["isRelatedTo", "isBlocking", "isBlockedBy", "isDuplicateOf", "isDuplicatedBy", "unrelatedTo"];

/** Every relation target, by key when it is known and as it was sent when not: the gate refuses one it cannot place in the team. */
function relationKeys(input: Input, known: KnownLinearIds): unknown[] {
  return [input.relationships, input.issueRelations].flatMap((given) => {
    if (given === undefined || given === null) return [];
    if (!Array.isArray(given)) return [given];
    return given.flatMap((r) => {
      const targets = isObj(r) ? Object.entries(r).filter(([k]) => RELATION_KEYS.includes(k)) : [];
      if (!isObj(r) || targets.length === 0 || targets.length !== Object.keys(r).length) return [r];
      return targets.map(([, id]) => (typeof id === "string" ? (known.get("issue", id)?.key ?? id) : id));
    });
  });
}

/** The names an update's label operations remove. Adding a label is never graded. */
function removedLabels(ops: unknown, known: KnownLinearIds, problems: Problems): string[] {
  if (ops === undefined || ops === null) return [];
  const malformed = (): string[] => {
    problems.add("a `labels` operation of the call cannot be read", 'send `labels` as a list of {"type":"add"|"remove","labels":[{"name":"<label>"}]}, then retry.');
    return [];
  };
  if (!Array.isArray(ops)) return malformed();
  return ops.flatMap((op) => {
    if (!isObj(op) || (op.type !== "add" && op.type !== "remove")) return malformed();
    if (op.type === "add") return [];
    const given = [op.ids, op.labels].filter((v) => v !== undefined);
    if (given.length === 0 || !given.every(Array.isArray)) return malformed();
    return labelNames([...list(op.ids).map((id) => ({ id })), ...list(op.labels)], known, problems);
  });
}

function unknownKeys(tool: string, input: Input, problems: Problems): void {
  const bad = Object.keys(input).filter((k) => !PASSED_KEYS.includes(k));
  if (bad.length > 0) problems.add(`${tool} carries ${bad.map((k) => `\`${k}\``).join(", ")}, which the gate cannot check`, `send the call without ${bad.map((k) => `\`${k}\``).join(", ")}, then retry.`);
}

function createIssue(input: Input, known: KnownLinearIds): CanonicalLinearCall {
  const problems = new Problems();
  unknownKeys("CreateIssue", input, problems);
  const project = projectName(input.project, known, problems);
  const team = isObj(input.team) ? input.team : {};
  const teamId = text(team.id);
  const teamKey = teamId === "" ? text(team.key) : known.get("team", teamId)?.key;
  if (teamKey === undefined) problems.add(`no answer recorded in this session on this server shows which team ${teamId} is`, 'name the team by its key ({"key":"<TEAM>"}), then retry.');
  const milestone = milestoneOf(input.milestone, problems);
  const milestoneName = milestone === "" ? undefined : known.get("milestone", milestone)?.name;
  const relatedTo = relationKeys(input, known);
  return {
    tool: "save_issue",
    input: {
      title: text(input.title),
      project,
      team: teamKey ?? teamId,
      labels: labelNames(input.labels, known, problems),
      ...(milestone === "" ? {} : { milestone }),
      ...(milestoneName === undefined ? {} : { milestoneName }),
      ...(relatedTo.length > 0 ? { relatedTo } : {}),
    },
    ...(problems.first ? { problem: problems.first } : {}),
  };
}

function updateIssues(tool: string, input: Input, refs: unknown[], known: KnownLinearIds): CanonicalLinearCall {
  const problems = new Problems();
  if (refs.length === 0) problems.add("the call names no issue", readFirst("Issue", ""));
  const subjects = refs.map((r) => ticketKey(r, known, problems));
  unknownKeys(tool, input, problems);
  projectName(input.project, known, problems);
  milestoneOf(input.milestone, problems);
  const removeLabels = removedLabels(input.labels, known, problems);
  const relatedTo = relationKeys(input, known);
  return {
    tool: "save_issue",
    // An `id` is always there: an update is never graded as a create.
    input: { id: subjects[0] || "?", ...(removeLabels.length > 0 ? { removeLabels } : {}), ...(relatedTo.length > 0 ? { relatedTo } : {}) },
    subjects,
    ...(problems.first ? { problem: problems.first } : {}),
  };
}

/** The writes no toolkit flow performs: why, and what to do instead. */
const NEVER: Readonly<Record<string, LinearProblem>> = Object.fromEntries(
  (
    [
      [["DeleteIssue", "RestoreIssue"], "no toolkit step deletes or restores a ticket, and a restore can bring back other tickets", PERSON],
      [["UpdateProjectMilestone", "DeleteProjectMilestone"], "no toolkit flow edits or deletes a milestone", `to use an existing milestone, join it with resolve_milestone_identity.ts --join-key, which writes nothing to it; for any other change, ${PERSON}`],
      [["UpdateIssueLabel", "RetireIssueLabel", "RestoreIssueLabel", "MergeIssueLabels", "DeleteIssueLabel"], "a label edit, retire, restore, merge or delete can strip a sibling repository's tag from every ticket", PERSON],
      [["CreateProjectLabel", "UpdateProjectLabel", "RetireProjectLabel", "RestoreProjectLabel", "MergeProjectLabels", "DeleteProjectLabel"], "no toolkit flow writes a project label", PERSON],
      [["CreateProject", "UpdateProject", "DeleteProject", "RestoreProject", "CreateProjectSlackChannel"], "no toolkit flow writes a project", PERSON],
      [["CreateDocument", "UpdateDocument", "DeleteDocument", "RestoreDocument", "ShareDocument"], "no toolkit flow writes a document", PERSON],
      [["CreateProjectUpdate", "UpdateProjectUpdate", "DeleteProjectUpdate"], "no toolkit flow writes a project update", PERSON],
      [["EditComment", "DeleteComment"], "the call names a comment and no ticket, so whose ticket it is on is not known", `post a new comment on the ticket with PostComment, or ${PERSON}`],
      [["UpdateAttachment", "DeleteAttachment"], "the call names an attachment and no ticket, so whose ticket it is on is not known", PERSON],
      [["UpdateTeam"], "no toolkit flow writes a team, and every repository of the team shares it", PERSON],
      [["CreateAutomation", "EditAutomation", "UpdateAutomation", "RunAutomation"], "an automation can write any ticket of the workspace unchecked", PERSON],
    ] as const
  ).flatMap(([names, why, remedy]) => names.map((n) => [n, { why, remedy: `${remedy}.` }])),
);

/** The renamed writes the gate checks on ANY server, as it does the older issue, milestone and issue-label names. */
export const LINEAR_CORE_WRITES: readonly string[] = [
  "CreateIssue", "UpdateIssue", "BulkUpdateIssue", "DeleteIssue", "RestoreIssue",
  "CreateProjectMilestone", "UpdateProjectMilestone", "DeleteProjectMilestone",
  "CreateIssueLabel", "UpdateIssueLabel", "RetireIssueLabel", "RestoreIssueLabel", "MergeIssueLabels", "DeleteIssueLabel",
];
/** The renamed writes the gate checks only on a server whose name contains "linear": other vendors use these names too. */
export const LINEAR_SERVER_WRITES: readonly string[] = [
  "PostComment", "ResolveComment", "CreateAttachmentFromUpload",
  ...Object.keys(NEVER).filter((n) => !LINEAR_CORE_WRITES.includes(n)),
];

/**
 * One gated renamed call in the older vocabulary, or null when it writes no
 * ticket and no container: a comment on a pull request. `tool` must be one of
 * `LINEAR_CORE_WRITES` or `LINEAR_SERVER_WRITES`.
 */
export function canonicalLinearCall(tool: string, input: Input, known: KnownLinearIds): CanonicalLinearCall | null {
  if (Object.hasOwn(NEVER, tool)) return { tool, input, problem: NEVER[tool]! };
  switch (tool) {
    case "CreateIssue":
      return createIssue(input, known);
    case "UpdateIssue":
      return updateIssues(tool, input, input.issue === undefined ? [] : [input.issue], known);
    case "BulkUpdateIssue":
      return updateIssues(tool, input, list(input.issues), known);
    case "CreateProjectMilestone": {
      const problems = new Problems();
      if (input.project === undefined || input.project === null) problems.add("the call names no project", readFirst("Project", "<project id>"));
      const project = projectName(input.project, known, problems);
      return { tool: "save_milestone", input: { name: text(input.name), project }, ...(problems.first ? { problem: problems.first } : {}) };
    }
    case "CreateIssueLabel":
      // Its team is left out: only the repository's own tag may be created, whatever team it is for.
      return { tool: "create_issue_label", input: { name: input.name, isGroup: input.isGroup, parent: input.parent } };
    case "PostComment":
    case "ResolveComment": {
      const target = tool === "PostComment" ? input.target : input.comment;
      const type = isObj(target) && typeof target.type === "string" ? target.type : undefined;
      if (type === "PullRequestComment" || (tool === "PostComment" && type === "PullRequest")) return null;
      if (tool === "PostComment" && type === "Issue") {
        const problems = new Problems();
        const subjects = [ticketKey(target, known, problems)];
        return { tool: "save_comment", input: {}, subjects, ...(problems.first ? { problem: problems.first } : {}) };
      }
      const why = `the call's target is ${type === undefined ? "not readable" : `a ${type}`}, which names no ticket, so whose it is is not known`;
      return { tool: "save_comment", input: {}, problem: { why, remedy: `comment on the ticket itself with PostComment and a target of type Issue, or ${PERSON}.` } };
    }
    default: {
      // CreateAttachmentFromUpload
      const problems = new Problems();
      const subjects = [ticketKey(input.issue, known, problems)];
      return { tool: "create_attachment_from_upload", input: {}, subjects, ...(problems.first ? { problem: problems.first } : {}) };
    }
  }
}

const READ_VERB = /^(?:[Gg]et|[Ll]ist|[Ss]earch|[Rr]etrieve|[Dd]escribe|[Qq]uery|[Rr]ead|[Vv]iew)(?=[A-Z_]|$)/;
const WRITE_WORDS: ReadonlySet<string> = new Set(
  (
    "add archive assign attach cancel clear close convert create delete duplicate edit import insert link mark merge move patch pin post publish remove rename " +
    "reopen replace resolve restore retire run save send set share submit sync transfer unarchive unlink update upload upsert write"
  ).split(" "),
);

/** Whether an unlisted tool of a Linear server reads by its name: a read verb first, and no write word after it (AC-STE-967.16). */
export function readsByName(tool: string): boolean {
  const verb = READ_VERB.exec(tool);
  if (verb === null) return false;
  const words = tool.slice(verb[0].length).split(/_|(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])|(?<=\d)(?=\D)|(?<=\D)(?=\d)/);
  return !words.some((w) => WRITE_WORDS.has(w.toLowerCase()));
}

/** Whether a server's name says it is Linear's. */
export const isLinearServer = (server: string): boolean => /linear/i.test(server);
