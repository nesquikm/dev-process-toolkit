// tracker_answer — the ONE reader of tracker answers, one per tracker.
//
// Every toolkit module that reads a tracker's answer — a listing page, a
// create's result, a fetched item — reads it here, so the shapes the toolkit
// believes a server sends have exactly one definition. Each shape accepted
// below was OBSERVED: the answers pinned under tests/fixtures/live-shapes/,
// each with its provenance (a read-only call or a recorded transcript, and
// the date). Anything else fails closed. That is the property this module
// exists for: before it, four readers each modelled Linear paging their own
// way, none matched the server, and the whole offline suite agreed with
// itself while disagreeing with the tracker.
//
// Measured shapes (2026-09-21):
//   Linear pages   `{ <items>: [...], hasNextPage: boolean, cursor? }` —
//                  top level, `cursor` present exactly when more follow;
//                  there is no `pageInfo`.
//   Linear, renamed tools (2026-12-26)  a listing says where it starts:
//                  `{ page: { offset, count, hasMore }, issues }`, and
//                  ListIssueLabels adds a top-level `totalCount`. A project's
//                  milestones are a field of the entity: `{ entities: [{ …,
//                  milestones: { page: { offset, count, totalCount, hasMore },
//                  items } }] }` when read in a window, a bare array (which
//                  proves nothing about its length) when not. A row's `id` is
//                  a uuid and its key is `identifier`; `canonicalLinearRow`
//                  gives it the older names, so no reader elsewhere sees two.
//   Linear list_milestones  `{ milestones: [...] }` — no paging field at
//                  all, and at most LINEAR_MILESTONE_WINDOW rows.
//   Jira pages     TWO shapes, flipping on the same server within days
//                  (what drives the flip was not determined):
//                  plain   `{ issues: [...], isLast: boolean, nextPageToken? }`
//                  wrapped `{ context, issues: { nodes: [...],
//                            pageInfo: { hasNextPage, endCursor } } }`
//   Jira v2        (2026-11-24) the plain page, list or item under one `data`
//                  key with nothing beside it. `requestCursor` beside `data`
//                  is the toolkit's own key on a saved page. Pages,
//                  items and both lists of `readCompleteList` (v2 names
//                  listJiraProjects, listJiraProjectIssueTypesMetadata) were
//                  recorded.
//   Lists          `readCompleteList`: Linear list_issue_statuses (a bare
//                  array), Jira getVisibleJiraProjects, Jira
//                  getJiraProjectIssueTypesMetadata.
//   Items          Linear: the object itself, keyed by top-level `id`
//                  (`STE-618`; no `identifier`, no `key`); renamed tools:
//                  `{ entities: [...] }` for a fetch and `{ issue }` for a
//                  create or an update. Jira: plain
//                  `{ id, key, self, … }`, or wrapped with exactly one node.
//
// CLI: `bun tracker_answer.ts page <jira|linear> <answer.json> [itemsKey]`
// prints the canonical page, exit 1 naming why an answer is unreadable.

import { readFileSync } from "node:fs";

export type TrackerKind = "jira" | "linear";

/** The canonical page every reader returns: its items, whether it is proven last, and the cursor for the next. */
export interface TrackerPage {
  items: Record<string, unknown>[];
  /** True only when the answer PROVES nothing follows. */
  last: boolean;
  /** The token that fetches the next page, or null (last, or a window that cannot be paged). */
  next: string | null;
  /** STE-968 — the offset a renamed Linear answer says it starts at; absent on every other shape. */
  at?: number;
  /** STE-968 — the row count the answer gives for the whole listing, when its type gives one. */
  total?: number;
  /** STE-968 — the project a milestones answer belongs to. */
  project?: LinearProjectRef;
  /** STE-968 — a milestones list read without a window: nothing in it says whether it is whole. */
  unwindowed?: true;
}

export interface LinearProjectRef {
  id: string;
  name: string;
}

/** STE-968 — the answers a saved Linear file holds, in the order they were read: one raw answer, or a JSON array of raw answers. */
export const savedAnswers = (parsed: unknown): unknown[] => (Array.isArray(parsed) ? parsed : [parsed]);

/** `renamed`: the refused answer is one of the renamed Linear tools', so its reason may be shown to the session. */
export type PageRead = { ok: true; page: TrackerPage } | { ok: false; reason: string; renamed?: true };
export type ItemRead = { ok: true; item: Record<string, unknown> } | { ok: false; reason: string };

/**
 * The most rows one Linear `list_milestones` answer returns (measured: a
 * project holding about 140 milestones answered exactly 50, with no paging
 * field). A full window proves nothing about the rest; fewer rows is the
 * whole list.
 */
export const LINEAR_MILESTONE_WINDOW = 50;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const nonEmpty = (v: unknown): v is string => typeof v === "string" && v !== "";
const rows = (v: unknown[]): Record<string, unknown>[] | null => (v.every(isObj) ? (v as Record<string, unknown>[]) : null);

type AnswerRead = { ok: true; answer: Record<string, unknown> } | { ok: false; reason: string };

/**
 * STE-867 — the object a Jira answer carries: the answer itself, or the one
 * object under a v2 answer's `data`. `saved` names the keys the toolkit itself
 * writes beside `data`; any other key there fails closed, as does a nested `data`.
 * An `error` key under `data`, whatever its value or the keys beside it, is an
 * error: the server answers a failed call that way inside a success.
 */
function unwrapJira(a: Record<string, unknown>, saved: readonly string[] = []): AnswerRead {
  if (!("data" in a)) return { ok: true, answer: a };
  const beside = Object.keys(a).filter((k) => k !== "data" && !saved.includes(k));
  if (beside.length > 0) return { ok: false, reason: `a Jira answer carrying \`${beside[0]}\` beside \`data\` is not a shape the server was observed to send` };
  if (!isObj(a.data)) return { ok: false, reason: "a Jira answer whose `data` is not an object" };
  if ("error" in a.data) return { ok: false, reason: `the Jira answer is an error: ${JSON.stringify(a.data.error)}` };
  if ("context" in a.data) return { ok: false, reason: "a Jira answer wrapping `context` under `data` is not a shape the server was observed to send" };
  if ("data" in a.data) return { ok: false, reason: "a Jira answer with a nested `data` is not a shape the server was observed to send" };
  return { ok: true, answer: a.data };
}

/** Spans `objectsIn` rescans from inside after they fail to parse; past it a failed span is skipped whole, so the scan stays linear. */
const RESCANS = 32;

/** The JSON objects written in `text`, whole or beside other text, outermost first. */
function objectsIn(text: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  let rescans = 0;
  for (let i = text.indexOf("{"); i >= 0; i = text.indexOf("{", i)) {
    let depth = 0;
    let quoted = false;
    let end = -1;
    for (let k = i; k < text.length; k++) {
      const c = text[k];
      if (quoted) {
        if (c === "\\") k++;
        else if (c === '"') quoted = false;
      } else if (c === '"') quoted = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) {
        end = k + 1;
        break;
      }
    }
    if (end < 0) {
      if (rescans++ >= RESCANS) break;
      i += 1;
      continue;
    }
    try {
      const v: unknown = JSON.parse(text.slice(i, end));
      if (isObj(v)) out.push(v);
      i = end;
    } catch {
      i = rescans++ < RESCANS ? i + 1 : end;
    }
  }
  return out;
}

/** Error text beside itself with its JSON escapes (of any depth) read as spaces, so a word after a line break starts a word. */
const saying = (text: string): string => `${text}\n${text.replace(/\\+(?:[nrtbf]|u[0-9a-fA-F]{4})/g, " ")}`;

/**
 * STE-867 — the error a Jira result carries inside its answer
 * (`{data: {error, status, …}}`, whatever the call's own error flag says), or
 * null when it carries none. `content` is the result's text, or its content
 * blocks: an error object anywhere in a text block counts, so a notice beside
 * it hides nothing. `status` is null when it is not an integer, when a key sits
 * beside `data` or a created key or id beside the error, or when two errors disagree; `said` is the errors serialised,
 * their key names and numbers included, and once more with the escapes read (`saying`).
 */
export function inBandError(tracker: TrackerKind, content: unknown): { status: number | null; said: string } | null {
  if (tracker !== "jira") return null;
  const blocks = Array.isArray(content) ? content.map((b) => (isObj(b) && typeof b.text === "string" ? b.text : "")) : [content];
  const statuses = new Set<number | null>();
  const said: string[] = [];
  for (const text of blocks) {
    if (typeof text !== "string" || !text.includes('"error"')) continue;
    for (const a of objectsIn(text)) {
      if (!isObj(a.data) || !("error" in a.data)) continue;
      // A created key or id beside the error leaves the status proving nothing (AC-STE-867.3).
      const d = a.data;
      const made = [d.key, d.id].some((v) => v !== undefined && v !== null && v !== "");
      const alone = Object.keys(a).length === 1 && !made;
      statuses.add(alone && Number.isInteger(a.data.status) ? (a.data.status as number) : null);
      said.push(JSON.stringify(a.data));
    }
  }
  if (statuses.size === 0) return null;
  return { status: statuses.size === 1 ? [...statuses][0]! : null, said: saying(said.join("\n")) };
}

/**
 * STE-867 — an error result the server FLAGGED, in the recorded v2 form
 * `{error: boolean, message, statusCode}`; null for any other text, and for any
 * tracker but Jira. `status` is null when any other key sits in it (it may name
 * a created ticket) or it is no integer; `said` is the text, escapes read too.
 */
export function flaggedError(tracker: TrackerKind, text: string): { status: number | null; said: string } | null {
  if (tracker !== "jira") return null;
  let a: unknown;
  try {
    a = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(a) || typeof a.error !== "boolean" || !("statusCode" in a)) return null;
  const recorded = Object.keys(a).every((k) => k === "error" || k === "message" || k === "statusCode");
  return { status: recorded && Number.isInteger(a.statusCode) ? (a.statusCode as number) : null, said: saying(text) };
}

/** STE-867 — the object a Jira answer carries (`unwrapJira`), for a reader whose rows this module does not read. */
export function readJiraAnswer(answer: Record<string, unknown>): { ok: true; answer: Record<string, unknown> } | { ok: false; reason: string } {
  return unwrapJira(answer);
}

/** STE-867 — a Jira item answer that carries `fields` and no key: the item, for naming what it lacks; null for any other answer. */
export function unkeyedJiraItem(answer: unknown): Record<string, unknown> | null {
  if (!isObj(answer)) return null;
  const un = unwrapJira(answer);
  return un.ok && isObj(un.answer.fields) && !nonEmpty(un.answer.key) ? un.answer : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A Linear uuid, the only id the renamed tools take. */
export const isLinearUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const renamedNo = (reason: string): { ok: false; reason: string; renamed: true } => ({ ok: false, reason, renamed: true });

/** STE-968 — the fields a ticket's ownership is read from, as a renamed fetch selects them. */
export const OWNERSHIP_SELECT = ["identifier", "title", "labels", "description", "creator", "project", "team"] as const;

/**
 * STE-968 — an issue row of a renamed tool under the names the older tool used:
 * its key as `id`, its creator as `createdBy`, and its own uuid as `uuid`, the
 * mark of such a row. `labels` that are windowed, or that hold a label without
 * a name, are dropped: read as a list they would show fewer labels than the
 * ticket has. A row that already carries a key as its `id` is returned as it is.
 */
export function canonicalLinearRow(row: Record<string, unknown>): Record<string, unknown> {
  if (!isLinearUuid(row.id)) return row;
  const { id, identifier, creator, labels, ...rest } = row;
  const named = Array.isArray(labels) && labels.every((l) => isObj(l) && nonEmpty(l.name));
  return {
    ...rest,
    uuid: id,
    ...(nonEmpty(identifier) ? { id: identifier } : {}),
    ...(creator !== undefined ? { createdBy: creator } : {}),
    ...(named ? { labels } : {}),
  };
}

/** The name the server that sent `row` gives a field: a renamed tool's row says `identifier` and `creator`. */
export function linearFieldName(row: Record<string, unknown>, field: string): string {
  if (!("uuid" in row)) return field;
  return field === "id" ? "identifier" : field === "createdBy" ? "creator" : field;
}

// STE-653 — the Linear closed vocabulary. Provenance: the `list_issues` answers in
// the live bundles tests/fixtures/shared-tracker-live/linear-2026-09-25-shr15b24814,
// linear-2026-09-25-shr8f740e57 and linear-2026-09-26-shrced1db1d carry top-level
// `statusType` ("backlog" only), `completedAt: null` and `canceledAt: null`. The
// closed values — statusType "completed" / "canceled" and a string completedAt /
// canceledAt — are unmeasured live (not yet measured): no bundle read back a
// completed or canceled issue. STE-968 — `duplicate` is a status type of its own
// in the renamed tools' schemas; a trashed issue is deleted, whatever its status.
const LINEAR_CLOSED_STATUS_TYPES: ReadonlySet<string> = new Set(["completed", "canceled", "duplicate"]);

/** STE-653 — a Linear issue is closed by its statusType, by a completedAt / canceledAt timestamp, or by the trash; none of the fields is no signal. Shared with the create decision. */
export function linearClosed(row: Record<string, unknown>): boolean | null {
  if (row["trashed"] === true) return true;
  const type = nonEmpty(row["statusType"]) ? row["statusType"] : undefined;
  const stamped = typeof row["completedAt"] === "string" || typeof row["canceledAt"] === "string";
  if (stamped || (type !== undefined && LINEAR_CLOSED_STATUS_TYPES.has(type))) return true;
  if (type === undefined && row["completedAt"] === undefined && row["canceledAt"] === undefined) return null;
  return false;
}

/** STE-968 — one page of a renamed tool: `page` says where it starts and whether more follow; the rows must match it. */
function renamedPage(info: Record<string, unknown>, list: unknown, total: unknown, itemsKey: string): PageRead {
  if (!Array.isArray(list)) return renamedNo(`not a Linear answer: no \`${itemsKey}\` array`);
  const items = rows(list);
  if (!items) return renamedNo(`a Linear \`${itemsKey}\` row is not an object`);
  if (!isCount(info.offset) || !isCount(info.count)) return renamedNo("a Linear page with no whole-number `page.offset` and `page.count` does not say which rows it holds");
  if (typeof info.hasMore !== "boolean") return renamedNo("a Linear page with no boolean `page.hasMore` does not say whether it is the last");
  if (info.count !== items.length) return renamedNo(`a Linear page saying \`page.count: ${info.count}\` holds ${items.length} rows`);
  if (info.hasMore && items.length === 0) return renamedNo("a Linear page with `page.hasMore: true` and no row cannot be followed");
  // `issues` pages carry no total; labels and milestones always do, so there its absence is a missing proof.
  if (total === undefined ? itemsKey !== "issues" : !isCount(total)) return renamedNo(`a Linear \`${itemsKey}\` page with no whole-number \`totalCount\` does not show how many there are`);
  const end = info.offset + items.length;
  if (isCount(total) && info.hasMore !== end < total) return renamedNo(`a Linear page ending at row ${end} of ${total} says \`page.hasMore: ${info.hasMore}\`, which contradicts its total`);
  return {
    ok: true,
    page: {
      items: itemsKey === "issues" ? items.map(canonicalLinearRow) : items,
      last: !info.hasMore,
      next: info.hasMore ? String(end) : null,
      at: info.offset,
      ...(total !== undefined ? { total: total as number } : {}),
    },
  };
}

/** The entities of a `RetrieveEntities` answer that are of one kind. */
const entitiesOf = (list: unknown[], kind: string): Record<string, unknown>[] => list.filter((e): e is Record<string, unknown> => isObj(e) && (e.entityName ?? e.type) === kind);

export type LinearEntityType = "issue" | "project" | "milestone" | "label" | "team";
/** STE-967 — an entity a recorded answer shows at an entity position: its uuid, with its key or name when the row carries one. */
export interface LinearEntityRow {
  type: LinearEntityType;
  id: string;
  key?: string;
  name?: string;
}

/** The renamed tools whose answers make an id known (AC-STE-967.4), each with the answer fields that hold entities. */
const LINEAR_KNOWING_TOOLS: Readonly<Record<string, Readonly<Record<string, LinearEntityType | "typed">>>> = {
  RetrieveEntities: { entities: "typed" },
  SearchEntities: { results: "typed" },
  ListIssues: { issues: "issue" },
  ListIssueLabels: { labels: "label" },
  CreateIssue: { issue: "issue" },
  UpdateIssue: { issue: "issue" },
  CreateProjectMilestone: { projectMilestone: "milestone" },
  UpdateProjectMilestone: { projectMilestone: "milestone" },
};
/** Whether `tool` is one whose answers make an id known. */
export const isLinearKnowingTool = (tool: string): boolean => Object.hasOwn(LINEAR_KNOWING_TOOLS, tool);
const LINEAR_ENTITY_NAMES: Readonly<Record<string, LinearEntityType>> = { Issue: "issue", Project: "project", ProjectMilestone: "milestone", IssueLabel: "label", Team: "team" };
/** The references a row of one type carries to other entities. */
const LINEAR_REFERENCES: Readonly<Partial<Record<LinearEntityType, Readonly<Record<string, LinearEntityType>>>>> = {
  issue: { team: "team", project: "project", projectMilestone: "milestone", labels: "label" },
  project: { milestones: "milestone", leadTeam: "team" },
  milestone: { project: "project" },
};

/**
 * STE-967 — the entities `tool`'s answer shows, read from its entity positions
 * only: never from a description or a comment, which hold whatever a person
 * wrote. Any other tool, and any other shape, shows none.
 */
export function linearEntityRows(tool: string, answer: unknown): LinearEntityRow[] {
  const fields = Object.hasOwn(LINEAR_KNOWING_TOOLS, tool) ? LINEAR_KNOWING_TOOLS[tool]! : null;
  if (fields === null || !isObj(answer)) return [];
  const out: LinearEntityRow[] = [];
  const read = (value: unknown, type: LinearEntityType | "typed"): void => {
    if (Array.isArray(value)) return value.forEach((v) => read(v, type));
    if (!isObj(value)) return;
    // A windowed list: `{ page, items }`.
    if (isObj(value.page) && Array.isArray(value.items)) return read(value.items, type);
    const word = value.entityName ?? value.type;
    const kind = type !== "typed" ? type : typeof word === "string" && Object.hasOwn(LINEAR_ENTITY_NAMES, word) ? LINEAR_ENTITY_NAMES[word] : undefined;
    if (kind === undefined || !isLinearUuid(value.id)) return;
    const key = kind === "issue" ? value.identifier : kind === "team" ? value.key : undefined;
    out.push({ type: kind, id: value.id, ...(nonEmpty(key) ? { key } : {}), ...(kind !== "issue" && nonEmpty(value.name) ? { name: value.name } : {}) });
    for (const [field, of] of Object.entries(LINEAR_REFERENCES[kind] ?? {})) read(value[field], of);
  };
  for (const [field, type] of Object.entries(fields)) read(answer[field], type);
  return out;
}

const NAMELESS = "a Linear `milestones` row carries no `name`, or an empty one, so the listing does not show what it is called — select `name: true`";
const named = (row: Record<string, unknown>): boolean => typeof row.name === "string" && row.name.trim() !== "";

/** STE-968 — a project entity with its `milestones`, read in a window or whole. */
function renamedMilestones(entities: unknown[]): PageRead {
  const [entity, ...more] = entitiesOf(entities, "Project");
  if (!entity || more.length > 0) return renamedNo(`a milestones answer must hold one Project entity; this one holds ${more.length + (entity ? 1 : 0)}`);
  if (!isLinearUuid(entity.id) || !nonEmpty(entity.name)) return renamedNo("the Project entity carries no `id` and `name`, so nothing shows whose milestones these are — select `name` too");
  const project = { id: entity.id, name: entity.name };
  const list = entity.milestones;
  if (Array.isArray(list)) {
    const items = rows(list);
    if (items && !items.every(named)) return renamedNo(NAMELESS);
    return items ? { ok: true, page: { items, last: false, next: null, at: 0, project, unwindowed: true } } : renamedNo("a Linear `milestones` row is not an object");
  }
  if (!isObj(list) || !isObj(list.page)) return renamedNo("the Project entity carries no `milestones` — select them with an `offset` and a `limit`");
  const read = renamedPage(list.page, list.items, list.page.totalCount, "milestones");
  if (read.ok && !read.page.items.every(named)) return renamedNo(NAMELESS);
  return read.ok ? { ok: true, page: { ...read.page, project } } : read;
}

function linearPage(a: Record<string, unknown>, itemsKey: string): PageRead {
  if (itemsKey === "milestones" && Array.isArray(a.entities)) return renamedMilestones(a.entities);
  if (isObj(a.page)) return renamedPage(a.page, a[itemsKey], a.totalCount, itemsKey);
  if (Array.isArray(a.results)) return renamedNo("a `SearchEntities` answer never says whether it is complete — read the listing with `ListIssues`");
  const list = a[itemsKey];
  if (!Array.isArray(list)) return { ok: false, reason: `not a Linear answer: no \`${itemsKey}\` array` };
  const items = rows(list);
  if (!items) return { ok: false, reason: `a Linear \`${itemsKey}\` row is not an object` };
  if ("pageInfo" in a) return { ok: false, reason: "a Linear answer carrying `pageInfo` is not a shape the server was observed to send" };
  if (itemsKey === "milestones") {
    if ("hasNextPage" in a || "cursor" in a) return { ok: false, reason: "a Linear milestones answer carrying a paging field is not a shape the server was observed to send" };
    return { ok: true, page: { items, last: items.length < LINEAR_MILESTONE_WINDOW, next: null } };
  }
  if (typeof a.hasNextPage !== "boolean") return { ok: false, reason: "a Linear page with no boolean top-level `hasNextPage` does not say whether it is the last" };
  if (!a.hasNextPage) return { ok: true, page: { items, last: true, next: null } };
  if (!nonEmpty(a.cursor)) return { ok: false, reason: "a Linear page with `hasNextPage: true` and no `cursor` cannot be followed" };
  return { ok: true, page: { items, last: false, next: a.cursor } };
}

function jiraPage(a: Record<string, unknown>): PageRead {
  if (Array.isArray(a.issues)) {
    const items = rows(a.issues);
    if (!items) return { ok: false, reason: "a Jira `issues` row is not an object" };
    if (typeof a.isLast !== "boolean") return { ok: false, reason: "a plain Jira page with no boolean `isLast` does not say whether it is the last" };
    const token = a.nextPageToken;
    if (a.isLast) {
      if (token !== undefined && token !== null && token !== "") return { ok: false, reason: "a plain Jira page saying `isLast: true` while handing a `nextPageToken` contradicts itself" };
      return { ok: true, page: { items, last: true, next: null } };
    }
    if (!nonEmpty(token)) return { ok: false, reason: "a plain Jira page with `isLast: false` and no `nextPageToken` cannot be followed" };
    return { ok: true, page: { items, last: false, next: token } };
  }
  if (isObj(a.context) && isObj(a.issues) && Array.isArray(a.issues.nodes)) {
    const items = rows(a.issues.nodes);
    if (!items) return { ok: false, reason: "a wrapped Jira node is not an object" };
    const info = a.issues.pageInfo;
    if (!isObj(info) || typeof info.hasNextPage !== "boolean") return { ok: false, reason: "a wrapped Jira page with no `issues.pageInfo.hasNextPage` does not say whether it is the last" };
    if (!info.hasNextPage) return { ok: true, page: { items, last: true, next: null } };
    if (!nonEmpty(info.endCursor)) return { ok: false, reason: "a wrapped Jira page with `hasNextPage: true` and no `endCursor` cannot be followed" };
    return { ok: true, page: { items, last: false, next: info.endCursor } };
  }
  return { ok: false, reason: "not a Jira search answer in either observed shape (plain `issues` + `isLast`, or wrapped `context` + `issues.nodes`)" };
}

/** Read one listing answer into the canonical page, or say why it cannot be read. `itemsKey` is Linear's list key. */
export function readTrackerPage(tracker: TrackerKind, answer: unknown, itemsKey = "issues"): PageRead {
  if (!isObj(answer)) return { ok: false, reason: "the answer is not a JSON object" };
  if (tracker === "linear") return linearPage(answer, itemsKey);
  const un = unwrapJira(answer, ["requestCursor"]);
  return un.ok ? jiraPage(un.answer) : un;
}

export type ListingRead =
  | { ok: true; items: Record<string, unknown>[]; last: boolean; renamed?: true; project?: LinearProjectRef; unwindowed?: true }
  | { ok: false; reason: string; renamed?: true };

/**
 * Read a listing of one or more pages as ONE chain. Every page is read by
 * `readTrackerPage`; each page but the final must hand a `next`, never one an
 * earlier page handed; page n>1 must carry `requestCursor` — the cursor the
 * session fetched it with, which the answer itself does not carry — equal to
 * page n-1's `next`; and no key may appear on two pages. A dropped page then
 * shows as a broken link and a reordered or duplicated one as a repeat. The
 * result's `last` is whether the FINAL page proves nothing follows. One page
 * needs no `requestCursor`. (The chain rule is sibling_release's M_685ff6 r2
 * rule, given one home when the create decision turned out to lack it.)
 *
 * STE-968 — a renamed Linear page carries its own offset, so the chain is read
 * from the answers: the first starts at 0, each next one where the one before
 * it ended, all give the same total, project and filter, and no id appears twice — so
 * a chain that reaches its last page holds as many different ids as its total.
 */
export function readTrackerListing(tracker: TrackerKind, pages: readonly unknown[], itemsKey = "issues"): ListingRead {
  if (pages.length === 0) return { ok: false, reason: "the listing holds no page" };
  const of = pages.length > 1 ? ` of ${pages.length}` : "";
  const oneLine = (v: string) => JSON.stringify(v.length > 80 ? `${v.slice(0, 80)}…` : v);
  const items: Record<string, unknown>[] = [];
  const cursors = new Set<string>();
  const keys = new Set<string>();
  let previousNext: string | null = null;
  let last = false;
  let first: TrackerPage | undefined;
  // The filter as the server read it, repeated on every page of one search and absent without one.
  const filterOf = (answer: unknown): string | undefined => (isObj(answer) ? JSON.stringify(answer.generatedFilter) : undefined);
  const ids = new Set<string>();
  for (let i = 0; i < pages.length; i++) {
    const n = i + 1;
    const read = readTrackerPage(tracker, pages[i], itemsKey);
    if (!read.ok) return { ok: false, reason: `page ${n}${of} cannot be read: ${read.reason}`, ...(read.renamed ? { renamed: true } : {}) };
    first ??= read.page;
    if ((read.page.at === undefined) !== (first.at === undefined)) return renamedNo(`page ${n}${of} comes from another generation of the Linear tools than page 1 — read every page with one tool`);
    if (read.page.at !== undefined) {
      const { at, total, project } = read.page;
      const due = previousNext ?? "0";
      if (String(at) !== due) return renamedNo(`page ${n}${of} starts at offset ${at}, not at ${due} — pages are read in order from offset 0, none skipped or repeated`);
      if (total !== first.total) return renamedNo(`page ${n} gives a total of ${total}, page 1 gave ${first.total} — the listing changed while it was read; read it again`);
      if (filterOf(pages[i]) !== filterOf(pages[0])) return renamedNo(`page ${n} answers another search than page 1: its filter is not the same — read every page with one search`);
      if (project?.id !== first.project?.id) return renamedNo(`page ${n} belongs to another project than page 1`);
      for (const row of read.page.items) {
        const id = row.uuid ?? row.id;
        if (!nonEmpty(id)) return renamedNo(`a row on page ${n} carries no \`id\``);
        if (ids.has(id)) return renamedNo(`the id ${id} appears twice in the listing — it changed while it was read; read it again`);
        ids.add(id);
      }
    } else if (i > 0) {
      const requested = isObj(pages[i]) ? (pages[i] as Record<string, unknown>).requestCursor : undefined;
      if (!nonEmpty(requested)) return { ok: false, reason: `page ${n}${of} records no requestCursor — the cursor it was requested with` };
      if (requested !== previousNext) {
        return { ok: false, reason: `page ${n} was requested with ${oneLine(requested)}, but page ${i} ended at ${oneLine(previousNext ?? "")} — a page between them is missing` };
      }
    }
    for (const row of read.page.items) {
      const key = trackerItemKey(tracker, row);
      if (key === null) continue;
      if (keys.has(key)) return { ok: false, reason: `the key ${oneLine(key)} appears on more than one page — a page is duplicated` };
      keys.add(key);
    }
    items.push(...read.page.items);
    last = read.page.last;
    if (i === pages.length - 1) break;
    const next = read.page.next;
    if (next === null) return { ok: false, reason: `page ${n}${of} does not say more pages follow (it hands no cursor for the page after it)`, ...(first.at !== undefined ? { renamed: true } : {}) };
    if (cursors.has(next)) return { ok: false, reason: `page ${n} repeats the cursor ${oneLine(next)} of an earlier page` };
    cursors.add(next);
    previousNext = next;
  }
  if (first?.at === undefined) return { ok: true, items, last };
  return { ok: true, items, last, renamed: true, ...(first.project ? { project: first.project } : {}), ...(first.unwindowed ? { unwindowed: true } : {}) };
}

const NOT_RENAMED = "several answers in one file are read from the renamed Linear server only";

/** Said only where a page is missing or out of place, or the rows were copied out by hand. */
export const ONE_FILE = "One file holds every page: one raw answer, or a JSON array of the raw answers in the order they were read.";

/** STE-987 — read the pages as one chain, whole or refused: as many different ids as the total (`renamedPage` holds `hasMore` to that total). */
function readWholeChain(chain: Record<string, unknown>[], itemsKey: string): ListingRead {
  let due = 0;
  let outOfPlace = false;
  for (const { page } of chain) {
    if (!isObj(page) || !isCount(page.offset) || !isCount(page.count)) break;
    outOfPlace ||= page.offset !== due;
    due = page.offset + page.count;
  }
  const read = readTrackerListing("linear", chain, itemsKey);
  if (!read.ok) return outOfPlace ? renamedNo(`${read.reason}. ${ONE_FILE}`) : read;
  if (!read.items.every((row) => nonEmpty(row.id))) return renamedNo(`a row of \`${itemsKey}\` carries no string \`id\``);
  // By `id` alone: the chain compares a row that has a `uuid` by that.
  const ids = new Set(read.items.map((row) => row.id)).size;
  if (ids < read.items.length) return renamedNo(`an id appears twice in \`${itemsKey}\``);
  const total = chain[0]?.totalCount;
  if (ids !== total) return renamedNo(`the pages hold ${ids} rows of \`${itemsKey}\`, not the \`totalCount\` of ${total}${isCount(total) && ids < total ? `. ${ONE_FILE}` : ""}`);
  return read;
}

/**
 * STE-987 — the renamed server's project pages, as one chain
 * (`readTrackerListing`). A page is `{ totalCount, page: { offset, count },
 * projects }` with no `hasMore`: the total says whether more follow. A page
 * that does carry one is read by its own word.
 */
export function readRenamedProjectPages(pages: readonly unknown[]): ListingRead {
  const chain: Record<string, unknown>[] = [];
  const isRow = (a: unknown): boolean => isObj(a) && !("page" in a) && !("projects" in a) && (nonEmpty(a.name) || nonEmpty(a.id));
  if (pages.length > 0 && pages.every(isRow)) {
    return renamedNo(`the file holds project rows, not the answers they came from. Save the raw answers verbatim instead. ${ONE_FILE}`);
  }
  for (const a of pages) {
    if (!isObj(a) || !isObj(a.page)) return renamedNo(NOT_RENAMED);
    if (a.generatedFilter !== undefined) return renamedNo("a project page carries `generatedFilter`: a filtered list is not the whole list. List the projects with no filter");
    const { offset, count } = a.page;
    const hasMore = isCount(offset) && isCount(count) && isCount(a.totalCount) && offset + count < a.totalCount;
    chain.push({ ...a, page: { hasMore, ...a.page } });
  }
  return readWholeChain(chain, "projects");
}

/**
 * STE-987 — a team's statuses read through `RetrieveEntities`, as one chain:
 * `{ entities: [{ type: "Team", key, issueStates: { page, items } }] }`.
 * Every page must be of the team whose key is `teamKey`.
 */
export function readRenamedTeamStatuses(answers: readonly unknown[], teamKey: string): ListingRead {
  const chain: Record<string, unknown>[] = [];
  for (const a of answers) {
    if (!isObj(a) || !Array.isArray(a.entities)) return renamedNo(NOT_RENAMED);
    const [team, ...more] = entitiesOf(a.entities, "Team");
    if (!team || more.length > 0) return renamedNo("a statuses answer must hold one Team entity");
    if (team.key !== teamKey) return renamedNo(`a statuses answer is of the team with key ${JSON.stringify(team.key ?? null)}, not of the declared team ${teamKey}. Read the statuses of team ${teamKey}`);
    const states = team.issueStates;
    if (!isObj(states) || !isObj(states.page)) return renamedNo("the Team entity carries no `issueStates` page. Select them with an `offset` and a `limit`");
    chain.push({ ...a, page: states.page, statuses: states.items, totalCount: states.page.totalCount });
  }
  return readWholeChain(chain, "statuses");
}

/**
 * STE-644 — the paging position a listing REQUEST was sent with, or null for
 * an unpaged (first-page) request. The request side of the chain
 * `readTrackerListing` checks as `requestCursor`: Jira's page token (or a
 * non-zero `startAt`), Linear's `cursor` / `after`. Read here so no reader
 * elsewhere spells the paging fields.
 */
export function listingRequestCursor(tracker: TrackerKind, input: unknown): string | null {
  if (!isObj(input)) return null;
  if (tracker === "linear") return nonEmpty(input.cursor) ? input.cursor : nonEmpty(input.after) ? input.after : null;
  if (nonEmpty(input.nextPageToken)) return input.nextPageToken;
  const at = input.startAt;
  return (typeof at === "number" && at !== 0) || (nonEmpty(at) && at !== "0") ? `startAt=${String(at)}` : null;
}

/**
 * STE-704 — a listing request's input with its paging fields removed (the
 * fields `listingRequestCursor` reads, plus a zero `startAt`), so a caller can
 * compare what remains against the search it was meant to run.
 */
export function withoutListingRequestPaging(tracker: TrackerKind, input: Record<string, unknown>): Record<string, unknown> {
  const out = { ...input };
  for (const k of tracker === "linear" ? ["cursor", "after"] : ["nextPageToken", "startAt"]) delete out[k];
  return out;
}

/** STE-968 — one issue of a renamed tool, under the older names; without its `identifier` it names no ticket. */
function renamedIssue(row: Record<string, unknown>): ItemRead {
  if (!isLinearUuid(row.id) || !nonEmpty(row.identifier)) return { ok: false, reason: "a Linear issue without `id` and `identifier` names no ticket — select `identifier`" };
  return { ok: true, item: canonicalLinearRow(row) };
}

/** STE-968 — the wanted issue of a `RetrieveEntities` answer, or its only one when no key was given. */
function renamedEntity(entities: unknown[], wanted: string | undefined): ItemRead {
  const issues = entitiesOf(entities, "Issue");
  if (wanted === undefined) {
    if (issues.length !== 1) return { ok: false, reason: `the answer holds ${issues.length} issues, not one — fetch one ticket per call` };
    return renamedIssue(issues[0]!);
  }
  const want = wanted.toUpperCase();
  const hit = issues.find((e) => [e.identifier, e.id].some((v) => typeof v === "string" && v.toUpperCase() === want));
  return hit ? renamedIssue(hit) : { ok: false, reason: `the answer does not hold ${wanted}` };
}

/** Read one item answer (a create's, an update's, a fetch's) into the item itself. `wanted` picks one of several fetched entities. */
export function readTrackerItem(tracker: TrackerKind, answer: unknown, wanted?: string): ItemRead {
  if (!isObj(answer)) return { ok: false, reason: "the answer is not a JSON object" };
  if (tracker === "linear") {
    if (Array.isArray(answer.entities)) return renamedEntity(answer.entities, wanted);
    if (isObj(answer.issue)) return renamedIssue(answer.issue);
    if (!nonEmpty(answer.id)) return { ok: false, reason: "a Linear item answer with no top-level `id`" };
    return { ok: true, item: answer };
  }
  const un = unwrapJira(answer);
  if (!un.ok) return un;
  const a = un.answer;
  if (nonEmpty(a.key) && !("context" in a)) return { ok: true, item: a };
  if (isObj(a.context) && isObj(a.issues) && Array.isArray(a.issues.nodes)) {
    const nodes = a.issues.nodes;
    if (nodes.length !== 1 || !isObj(nodes[0])) return { ok: false, reason: `a wrapped Jira item answer holds ${nodes.length} nodes, not one item` };
    return { ok: true, item: nodes[0] };
  }
  return { ok: false, reason: "not a Jira item answer in either observed shape (plain `key`, or wrapped with one node)" };
}

/**
 * The list tools whose whole answer is one list (no cursor to follow), each
 * with its measured shape (2026-09-21). No other tool has a list reader: a
 * list the toolkit consumes from an unnamed tool has nothing to be measured
 * against, and a caller must treat it as asserted, not proven.
 */
export type CompleteListTool = "linear:list_issue_statuses" | "jira:getVisibleJiraProjects" | "jira:getJiraProjectIssueTypesMetadata";

export type ListRead = { ok: true; items: Record<string, unknown>[]; complete: boolean } | { ok: false; reason: string };

/**
 * Read one measured list answer and whether it PROVES it holds the whole list.
 *   linear:list_issue_statuses — a BARE array; the tool takes only `team` and
 *     has no paging parameter, so the answer is the whole list.
 *   jira:getVisibleJiraProjects — `{ values, isLast, … }`; complete iff `isLast`.
 *   jira:getJiraProjectIssueTypesMetadata — `{ startAt, maxResults, total,
 *     issueTypes }`, no `isLast`. NAMED ASSUMPTION: complete iff `startAt` is 0
 *     and the list holds `total` rows — an inference about an undocumented
 *     shape; when either field is absent the answer is unreadable, never
 *     complete.
 */
export function readCompleteList(tool: CompleteListTool, answer: unknown): ListRead {
  if (tool === "linear:list_issue_statuses") {
    if (!Array.isArray(answer)) return { ok: false, reason: "not a Linear list_issue_statuses answer: the server answers a bare array" };
    const items = rows(answer);
    return items ? { ok: true, items, complete: true } : { ok: false, reason: "a Linear status row is not an object" };
  }
  if (!isObj(answer)) return { ok: false, reason: "the answer is not a JSON object" };
  const un = unwrapJira(answer);
  if (!un.ok) return un;
  const a = un.answer;
  if (tool === "jira:getVisibleJiraProjects") {
    if (!Array.isArray(a.values)) return { ok: false, reason: "not a getVisibleJiraProjects answer: no `values` array" };
    const items = rows(a.values);
    if (!items) return { ok: false, reason: "a Jira project row is not an object" };
    if (typeof a.isLast !== "boolean") return { ok: false, reason: "a getVisibleJiraProjects answer with no boolean `isLast` does not say whether it is the whole list" };
    return { ok: true, items, complete: a.isLast };
  }
  if (tool === "jira:getJiraProjectIssueTypesMetadata") {
    if (!Array.isArray(a.issueTypes)) return { ok: false, reason: "not a getJiraProjectIssueTypesMetadata answer: no `issueTypes` array" };
    const items = rows(a.issueTypes);
    if (!items) return { ok: false, reason: "a Jira issue-type row is not an object" };
    if (typeof a.total !== "number" || typeof a.startAt !== "number") return { ok: false, reason: "a getJiraProjectIssueTypesMetadata answer with no numeric `total` and `startAt` cannot show it is the whole list" };
    return { ok: true, items, complete: a.startAt === 0 && items.length === a.total };
  }
  return { ok: false, reason: `no measured list shape for ${String(tool)}` };
}

const TICKET_KEY = /^[A-Z][A-Z0-9]*-[1-9]\d*$/;

/** An item's ticket key: Jira `key`, Linear `id` — upper-cased, or null when it is not key-shaped (a uuid). */
export function trackerItemKey(tracker: TrackerKind, item: Record<string, unknown>): string | null {
  const v = tracker === "jira" ? item.key : item.id;
  if (typeof v !== "string") return null;
  const k = v.toUpperCase();
  return TICKET_KEY.test(k) ? k : null;
}

/**
 * A Linear team KEY (`STE`), as opposed to a team display name. Shared by the
 * binding writer, the repoint's declare route and the team-key migration —
 * this module imports nothing of theirs, so none of them closes a cycle.
 */
export const LINEAR_TEAM_KEY = /^[A-Z][A-Z0-9]*$/;

/**
 * NAMED ASSUMPTION — a Linear identifier is `<TEAMKEY>-<n>`, so its prefix is
 * the team key. Observed 2026-09-21: `list_issues(team: "STE")` rows carry
 * `id: "STE-618"` and `team: "<display name>"`, and `list_teams` exposes no
 * key field, so the prefix is the only place a row carries its team key. It is
 * an inference about the tracker, not a documented guarantee: an identifier
 * that does not parse yields null, and callers refuse on null.
 */
export function linearTeamKeyOf(id: unknown): string | null {
  if (typeof id !== "string") return null;
  const m = /^([A-Z][A-Z0-9]*)-[1-9]\d*$/.exec(id);
  return m ? m[1]! : null;
}

if (import.meta.main) {
  const [cmd, tracker, file, itemsKey] = process.argv.slice(2);
  if (cmd !== "page" || (tracker !== "jira" && tracker !== "linear") || !file) {
    console.error("usage: tracker_answer.ts page <jira|linear> <answer.json> [itemsKey]");
    process.exit(64);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf-8"));
  } catch (e) {
    console.error(`${file}: cannot be read as JSON (${e instanceof Error ? e.message : String(e)})`);
    process.exit(1);
  }
  const r = readTrackerPage(tracker, parsed, itemsKey);
  if (!r.ok) {
    console.error(`${file}: ${r.reason}`);
    process.exit(1);
  }
  console.log(JSON.stringify({ items: r.page.items.length, last: r.page.last, next: r.page.next }));
}
