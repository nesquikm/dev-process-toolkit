// create_idempotency_probe (STE-579, M_840a06) — the pre-create "was this
// ticket already made?" join, as a decision the CLIENT makes.
//
// The tracker query NARROWS THE PAGE; it never answers the identity question.
// Measured live against cloudId aaaaaaaa-aaaa-4aaa-8aaa-000000000001:
//
//   project = GK AND summary = "The reward banner, repainted light"
//       -> {"issues": [], "isLast": true}   accepted, and ALWAYS empty
//   project = GK AND summary ~ "\"The reward banner, repainted light\""
//       -> GK-83, exactly one
//
// So `buildIdempotencyJql` emits the phrase-escaped `~` form, and the join
// itself happens here, over the returned page, by normalized compare.
//
// THE REFUSAL THIS MODULE EXISTS FOR. On a tracker project SHARED between
// sibling repositories, a page can carry a candidate whose title matches and
// whose `repo_tag` belongs to a DIFFERENT repository. That candidate is not
// this repo's ticket:
//
//   - returning it mis-binds the FR onto someone else's issue, and every
//     later write — status, AC checkboxes, milestone attachment — lands there;
//   - creating beside it duplicates onto a board with no delete tool.
//
// The query carries the tag as a conjunct, so a tracker that honours it never
// returns such a row. A row that fails ANY conjunct means the search run was
// not the one `query` printed (STE-604): the run STOPS — no reuse, no create,
// `tracker_idempotency_uncertain` with reason `page-violates-query` — and the
// operator decides.
//
// The create call count is the assertion that matters, not the returned
// outcome: an implementation that mints a stray and then declines to return it
// satisfies an outcome-only check and still leaves a duplicate on the board.
// `deps.create` is therefore never invoked on the refusal branch — not invoked
// and discarded, not invoked.
//
// OPT-IN. With no `repo_tag` declared, every leg behaves exactly as it did
// before this FR apart from the query operator: a title match is reused
// whatever labels it carries. An absent tag and an empty one are the same
// thing, so a project that never sets the key never starts refusing runs that
// worked yesterday.

import { type SiteDeclaration, siteMatches } from "./atlassian_site";
import type { KnownLinearIds, RecordedCall } from "./linear_call";
import { isLinearUuid, linearClosed, linearTeamKeyOf, readTrackerListing, savedAnswers, trackerItemKey } from "./tracker_answer";

// ---------------------------------------------------------------- the compare

/**
 * The five drift triggers a title picks up between the spec file that authored
 * it and the tracker that stored it. Each is normalized AWAY before comparing;
 * none of them collapses a genuine retitle onto its neighbour.
 */
export const DRIFT_RULES = [
  "en-dash",
  "double-space",
  "trailing-space",
  "nbsp",
  "heading-anchor",
] as const;

export type DriftRule = (typeof DRIFT_RULES)[number];

/**
 * Normalize `title` for comparison. `rules` defaults to every rule; passing a
 * subset is how the suite proves each rule is INDEPENDENTLY responsible for
 * its own drift class (its own rule alone is sufficient, and no sibling's rule
 * absorbs it).
 *
 * Comparison-only: the returned string is never written to a tracker.
 */
export function normalizeTitleForCompare(
  title: string,
  rules: readonly DriftRule[] = DRIFT_RULES,
): string {
  const on = new Set(rules);
  let out = title;
  // Applied widest-first: an anchor suffix is structure, the rest are glyphs.
  if (on.has("heading-anchor")) out = out.replace(/\s*\{#[^}]*\}\s*$/u, "");
  if (on.has("en-dash")) out = out.replace(/[–—]/gu, "-");
  if (on.has("nbsp")) out = out.replace(/ /gu, " ");
  // ASCII space runs only — an NBSP is `\s` in JS, and folding it here would
  // let the double-space rule silently absorb the nbsp rule's drift class.
  if (on.has("double-space")) out = out.replace(/ {2,}/gu, " ");
  if (on.has("trailing-space")) out = out.replace(/^[ \t]+|[ \t]+$/gu, "");
  return out;
}

// -------------------------------------------------------------- the refusals

/** The capability key a stopped idempotency probe surfaces. */
export const TRACKER_IDEMPOTENCY_UNCERTAIN = "tracker_idempotency_uncertain" as const;

/**
 * "Does this label set carry the repo tag?" — the ONE definition of tag
 * membership. Both sides of the FR ask it: the pre-flight guard asks it of the
 * labels the CREATE call forwards, and the join asks it of a candidate the
 * page returned. They must never drift apart — a guard that accepts a tag the
 * join then rejects (or the reverse) reopens exactly the always-miss this
 * module exists to close — so they read the same predicate, not two copies of
 * it.
 */
function carriesTag(labels: readonly string[], tag: string): boolean {
  return labels.includes(tag);
}

/**
 * A declared `repo_tag` that is not forwarded onto created issues produces a
 * label conjunct that ALWAYS misses — so every later probe reads "no prior
 * run" and every run creates again. NFR-10 canonical shape: a first line that
 * states the mismatch, then `Remedy:`, then `Context:`, naming both halves.
 */
export class RepoTagBindingError extends Error {
  readonly repoTag: string;
  readonly defaultLabels: readonly string[];

  constructor(repoTag: string, defaultLabels: readonly string[]) {
    const rendered = defaultLabels.length
      ? defaultLabels.map((l) => `"${l}"`).join(", ")
      : "(none)";
    super(
      `RepoTagBindingError: repo_tag "${repoTag}" is declared but is not forwarded in the default labels [${rendered}] — the idempotency probe would narrow by a label no created issue carries, so every probe reads "no prior run" and every run creates a duplicate.\n` +
        `Remedy: add "${repoTag}" to the adapter sub-section's \`default_labels\` (the same list the create call forwards), or remove the \`repo_tag\` declaration. Do not narrow by a tag the writer does not write — the two must be the same string.\n` +
        `Context: repo_tag="${repoTag}", default_labels=[${rendered}], helper=assertRepoTagForwarded`,
    );
    this.name = "RepoTagBindingError";
    this.repoTag = repoTag;
    this.defaultLabels = [...defaultLabels];
  }
}

/**
 * Refuse a declared-but-unforwarded `repo_tag`. Vacuous when no tag is
 * declared: an absent tag and an empty one are the same thing, and neither
 * places any requirement on the label set.
 */
export function assertRepoTagForwarded(
  repoTag: string | undefined,
  defaultLabels: readonly string[] | undefined,
): void {
  if (!repoTag) return;
  const labels = defaultLabels ?? [];
  if (carriesTag(labels, repoTag)) return;
  throw new RepoTagBindingError(repoTag, labels);
}

// -------------------------------------------------------------- the JQL shape

export interface IdempotencyCandidate {
  id: string;
  title: string;
  labels: readonly string[];
  /** STE-604 — the fields a query-honouring page carries; graded when present. */
  project?: string;
  parent?: string | null;
  issuetype?: string;
}

export interface IdempotencySearchResult {
  candidates: readonly IdempotencyCandidate[];
  /** true when the last page does not prove nothing follows (Jira `isLast: false` or wrapped `hasNextPage: true`, Linear `hasNextPage: true`). */
  capped: boolean;
}

export interface IdempotencySearchParams {
  projectKey: string;
  title: string;
  parentKey?: string;
  milestoneLabel?: string;
  repoTag?: string;
}

/**
 * Escape a string for the inside of a JQL double-quoted literal: `\` first,
 * then `"`, so an escape the second pass adds is never re-escaped.
 */
function escapeJqlLiteral(s: string): string {
  return s.replace(/\\/gu, "\\\\").replace(/"/gu, '\\"');
}

/**
 * The narrowing query. `summary ~ "\"<title>\""` — the escaped inner quotes are
 * the phrase-match form; without them `~` widens to any word. `=` is never
 * emitted: Jira ACCEPTS it and answers zero rows for a summary the issue
 * provably carries.
 */
export function buildIdempotencyJql(
  params: IdempotencySearchParams,
  opts: { excludeEpics?: boolean } = {},
): string {
  // Unquoted operands must be bare Jira keys, and quoted ones are escaped: a
  // value that could close its literal would append clauses and WIDEN the one
  // query whose job is to narrow.
  if (!/^[A-Z][A-Z0-9_]*$/.test(params.projectKey)) {
    throw new Error(`buildIdempotencyJql: project key "${params.projectKey}" is not a Jira project key`);
  }
  if (params.parentKey && !/^[A-Z][A-Z0-9_]*-\d+$/.test(params.parentKey)) {
    throw new Error(`buildIdempotencyJql: parent "${params.parentKey}" is not a Jira issue key`);
  }
  const clauses = [`project = ${params.projectKey}`];
  // Conjunct order follows § Jira's stated order: project, then the CONTAINER
  // in either of its two forms — an Epic `parent`, or the grandfathered
  // numeric milestone label — then the repo tag, then the summary phrase.
  // Both container forms therefore sit together, ahead of the tag; the tag is
  // not a container and must not be interleaved between them.
  if (params.parentKey) clauses.push(`parent = ${params.parentKey}`);
  if (params.milestoneLabel) clauses.push(`labels = "${escapeJqlLiteral(params.milestoneLabel)}"`);
  // An Epic is a container, never the ticket being created (STE-604).
  if (opts.excludeEpics) clauses.push("issuetype != Epic");
  if (params.repoTag) clauses.push(`labels = "${escapeJqlLiteral(params.repoTag)}"`);
  // Two escaping levels: the phrase inside the literal, then the literal. For
  // a title with no `"` or `\` this is the measured `summary ~ "\"<t>\""`.
  clauses.push(`summary ~ "${escapeJqlLiteral(`"${escapeJqlLiteral(params.title)}"`)}"`);
  return clauses.join(" AND ");
}

// ------------------------------------------------------------------ the probe

export interface IdempotencyDeps {
  search(params: IdempotencySearchParams): Promise<IdempotencySearchResult>;
  create(params: { projectKey: string; title: string }): Promise<{ id: string }>;
}

/** Which probe round this is: the fast path, or one of the three retries. */
export type IdempotencyAttempt = "fast" | "retry-1" | "retry-2" | "retry-3";
export const IDEMPOTENCY_ATTEMPTS: readonly IdempotencyAttempt[] = [
  "fast",
  "retry-1",
  "retry-2",
  "retry-3",
];

export type IdempotencyRefusalReason =
  | "page-violates-query"
  | "page-unreadable"
  | "page-cap"
  | "retry-miss-shared";

export type IdempotencyOutcome =
  | { kind: "reused"; id: string; capability: null }
  | {
      kind: "created";
      id: string;
      /** Set on the undeclared retry-3 fall-through: created, but not proven absent. */
      capability: null | typeof TRACKER_IDEMPOTENCY_UNCERTAIN;
    }
  | { kind: "miss"; id: null; capability: null }
  | {
      kind: "refused";
      id: null;
      capability: typeof TRACKER_IDEMPOTENCY_UNCERTAIN;
      reason: IdempotencyRefusalReason;
    };

export interface RunCreateIdempotencyProbeParams extends IdempotencySearchParams {
  /** The labels the CREATE call forwards — the set `repo_tag` must live in. */
  defaultLabels?: readonly string[];
  /** STE-604 — the probe round; absent reads as the fast path. */
  attempt?: IdempotencyAttempt;
}

// --------------------------------------------------------------- the decision

/**
 * One row of a saved search page, normalized across trackers. A field left
 * `undefined` was not carried by the page and is not checked; the command
 * layer refuses a page missing a field a conjunct needs BEFORE it gets here.
 */
export interface DecisionCandidate {
  key: string;
  title: string;
  labels?: readonly string[];
  project?: string;
  /** Jira Epic parent key; `null` = the row has no parent. */
  parent?: string | null;
  issuetype?: string;
  /** Linear project-milestone id; `null` = the row sits in no milestone. */
  milestone?: string | null;
  /** STE-787 — the row's status is closed (Jira category `done`; Linear `completed` / `canceled`). Absent = open. */
  closed?: boolean;
}

/** The conjuncts the query carried, plus the title being created. */
export interface DecisionQuery {
  projectKey: string;
  title: string;
  parentKey?: string;
  milestoneLabel?: string;
  /** Linear: checked client-side — `list_issues` has no milestone input. */
  linearMilestone?: string;
  /** Linear: the binding's team KEY, graded against each row's identifier prefix. */
  team?: string;
  repoTag?: string;
}

/** `detail` (STE-968) — why, and what to do; only refusals of the renamed Linear tools' answers carry it. */
export type CreateDecision =
  | { outcome: "reused"; key: string }
  | { outcome: "create"; reason?: "proven-absent"; capability?: typeof TRACKER_IDEMPOTENCY_UNCERTAIN }
  | { outcome: "miss" }
  | {
      outcome: "refused";
      reason: IdempotencyRefusalReason;
      capability: typeof TRACKER_IDEMPOTENCY_UNCERTAIN;
      detail?: string;
    };

function refusal(reason: IdempotencyRefusalReason, detail?: string): CreateDecision {
  return { outcome: "refused", reason, capability: TRACKER_IDEMPOTENCY_UNCERTAIN, ...(detail === undefined ? {} : { detail }) };
}

/** Does `c` fail a conjunct the query carried? Only carried fields are graded. */
function violatesQuery(c: DecisionCandidate, q: DecisionQuery): boolean {
  if (c.project !== undefined && c.project !== q.projectKey) return true;
  // A Linear row's `team` is the team's display name, never its key: the key
  // is the identifier's prefix (a named assumption, `linearTeamKeyOf`), and a
  // key that yields no prefix cannot be proven this team's.
  if (q.team !== undefined && linearTeamKeyOf(c.key) !== q.team) return true;
  if (q.parentKey !== undefined && c.parent !== undefined && c.parent !== q.parentKey) return true;
  // An Epic is a container, never the ticket being created.
  if (c.issuetype !== undefined && c.issuetype === "Epic") return true;
  if (c.labels !== undefined) {
    if (q.milestoneLabel && !carriesTag(c.labels, q.milestoneLabel)) return true;
    if (q.repoTag && !carriesTag(c.labels, q.repoTag)) return true;
  }
  return false;
}

/**
 * STE-604 — the ONE create decision, shared by the `decide` command and
 * `runCreateIdempotencyProbe`. The page is graded against the query that
 * should have produced it before any title is compared: a row that fails a
 * conjunct means the search was not the one `query` printed, and nothing on
 * such a page can be trusted either as a match or as an absence.
 */
export function decideCreate(
  query: DecisionQuery,
  page: { candidates: readonly DecisionCandidate[]; capped: boolean },
  attempt: IdempotencyAttempt = "fast",
): CreateDecision {
  if (page.candidates.some((c) => violatesQuery(c, query))) {
    return refusal("page-violates-query");
  }

  const wanted = normalizeTitleForCompare(query.title);
  const match = page.candidates.find(
    (c) =>
      c.closed !== true &&
      normalizeTitleForCompare(c.title) === wanted &&
      (query.linearMilestone === undefined || c.milestone === query.linearMilestone),
  );
  if (match) return { outcome: "reused", key: match.key };

  // No match. A page that reached the cap has not PROVEN the ticket absent.
  if (page.capped) return refusal("page-cap");

  if (attempt === "fast") {
    return page.candidates.length === 0
      ? { outcome: "create", reason: "proven-absent" }
      : { outcome: "create" };
  }
  if (attempt !== "retry-3") return { outcome: "miss" };
  // The last retry missed a create that may have landed: refuse when shared,
  // create with the warning when undeclared.
  return query.repoTag
    ? refusal("retry-miss-shared")
    : { outcome: "create", capability: TRACKER_IDEMPOTENCY_UNCERTAIN };
}

// ------------------------------------------------------------------ the probe

/**
 * Narrow, join, then decide. Exactly one of: reuse an existing ticket, create
 * a fresh one, report a miss for the next retry, or stop.
 *
 * `deps.create` is reached from ONE place, on a `create` decision only, so the
 * call count on every other branch is zero by construction rather than by a
 * discarded result.
 */
export async function runCreateIdempotencyProbe(
  params: RunCreateIdempotencyProbeParams,
  deps: IdempotencyDeps,
): Promise<IdempotencyOutcome> {
  // Before any tracker traffic: a tag the create call will not write is a
  // narrowing conjunct that can only ever miss.
  assertRepoTagForwarded(params.repoTag, params.defaultLabels);

  // Absent and empty are the same declaration, so they must produce the same
  // search params byte for byte — hence the key is omitted, never sent empty.
  const searchParams: IdempotencySearchParams = {
    projectKey: params.projectKey,
    title: params.title,
    ...(params.parentKey === undefined ? {} : { parentKey: params.parentKey }),
    ...(params.milestoneLabel === undefined ? {} : { milestoneLabel: params.milestoneLabel }),
    ...(params.repoTag ? { repoTag: params.repoTag } : {}),
  };
  const page = await deps.search(searchParams);

  const decision = decideCreate(
    searchParams,
    {
      candidates: page.candidates.map((c) => ({ ...c, key: c.id })),
      capped: page.capped,
    },
    params.attempt ?? "fast",
  );

  switch (decision.outcome) {
    case "reused":
      return { kind: "reused", id: decision.key, capability: null };
    case "miss":
      return { kind: "miss", id: null, capability: null };
    case "refused":
      return {
        kind: "refused",
        id: null,
        capability: TRACKER_IDEMPOTENCY_UNCERTAIN,
        reason: decision.reason,
      };
    case "create": {
      const created = await deps.create({ projectKey: params.projectKey, title: params.title });
      return { kind: "created", id: created.id, capability: decision.capability ?? null };
    }
  }
}

// ------------------------------------------------------------- the front door

/** The fields a Jira search page must carry for `decide` to grade it. */
export const JIRA_QUERY_FIELDS = ["summary", "labels", "issuetype", "parent", "project", "status"] as const;
/** The fields a Linear `list_issues` page must carry for `decide` to grade it. */
export const LINEAR_QUERY_FIELDS = ["title", "labels", "projectMilestone", "project", "team", "statusType"] as const;
export const LINEAR_QUERY_LIMIT = 250;
/** STE-968 — the same fields as Linear's renamed `ListIssues` names them; its `id` is a uuid, so the key is selected too. */
const LIST_ISSUES_SELECT = { identifier: true, title: true, labels: true, project: true, team: true, projectMilestone: true, statusType: true } as const;
/** The most rows one `ListIssues` page returns. */
const LIST_ISSUES_LIMIT = 50;

interface QueryArgs {
  root: string;
  title: string;
  /** `--title-file <path>`: the title is the file's text, one trailing newline dropped. */
  titleFile?: string;
  parentKey?: string;
  milestoneLabel?: string;
  linearMilestone?: string;
  /** STE-968 — `--linear-project-id <uuid>`: the search is the renamed `ListIssues`, whose view takes the project's uuid. */
  linearProjectId?: string;
}

/**
 * Parse `<root> (--title <t> | --title-file <path>) [container]`. The tag is
 * never an argument. `--title-file` carries a title a plain command cannot
 * quote — one with a backtick, `$` or `\` — so the invocation stays the one
 * plain command the tracker-write gate accepts (STE-607 review 2).
 */
function parseQueryArgs(argv: readonly string[]): QueryArgs | null {
  const [root, ...flags] = argv;
  if (!root || root.startsWith("--")) return null;
  const out: Partial<QueryArgs> = { root };
  for (let i = 0; i < flags.length; i += 2) {
    const flag = flags[i]!;
    const value = flags[i + 1];
    if (value === undefined) return null;
    if (flag === "--title") out.title = value;
    else if (flag === "--title-file") out.titleFile = value;
    else if (flag === "--parent") out.parentKey = value;
    else if (flag === "--milestone-label") out.milestoneLabel = value;
    else if (flag === "--linear-milestone") out.linearMilestone = value;
    else if (flag === "--linear-project-id" && isLinearUuid(value)) out.linearProjectId = value;
    else return null; // --tag / --repo-tag included: the binding owns the tag.
  }
  if ((out.title === undefined) === (out.titleFile === undefined)) return null; // exactly one
  if (out.titleFile !== undefined) out.title = "";
  return out as QueryArgs;
}

/** Read `--title-file` into `title`; the file's one trailing newline is not part of the title. */
async function resolveTitleFile<T extends QueryArgs>(args: T): Promise<T> {
  if (args.titleFile === undefined) return args;
  const { readFileSync } = await import("node:fs");
  const title = readFileSync(args.titleFile, "utf-8").replace(/\r?\n$/, "");
  if (title.trim() === "" || /[\r\n]/.test(title)) {
    throw new Error(`--title-file ${args.titleFile}: the title must be one non-empty line.`);
  }
  return { ...args, title };
}

/**
 * Read `<root>/CLAUDE.md`'s binding (tag included) and refuse on a malformed
 * declaration, a failed floor or an unforwarded tag. Shared by `query` and
 * `decide`, so both read the one declaration the same way.
 */
async function loadCommandBinding(root: string, sub: "query" | "decide") {
  const { join } = await import("node:path");
  const { readWorkspaceBinding } = await import("./workspace_binding");
  const { readTaskTrackingSection } = await import("./resolver_config");
  const { checkVersionFloor, runningDptVersion } = await import("./dpt_version");
  const claudeMdPath = join(root, "CLAUDE.md");
  const mode = readTaskTrackingSection(claudeMdPath)["mode"];
  if (mode !== "jira" && mode !== "linear") {
    throw new Error(`${sub}: tracker mode "${String(mode)}" has no search to run (jira or linear only).`);
  }
  const binding = readWorkspaceBinding(claudeMdPath, mode);
  const floor = checkVersionFloor(binding, runningDptVersion());
  if (!floor.ok) throw new Error(floor.message);
  assertRepoTagForwarded(binding.repoTag, binding.defaultLabels);
  if (!binding.project) throw new Error(`${sub}: the ${mode} binding declares no \`project\`.`);
  return { mode, binding: { ...binding, project: binding.project } };
}

type CommandBinding = Awaited<ReturnType<typeof loadCommandBinding>>;

/**
 * The conjuncts one binding + one argv produce. `query` prints them and
 * `decide` grades against them, so the two can never carry different sets.
 */
function commandQuery({ mode, binding }: CommandBinding, args: QueryArgs): DecisionQuery {
  return {
    projectKey: binding.project,
    title: args.title,
    ...(args.parentKey ? { parentKey: args.parentKey } : {}),
    ...(args.milestoneLabel ? { milestoneLabel: args.milestoneLabel } : {}),
    ...(args.linearMilestone ? { linearMilestone: args.linearMilestone } : {}),
    ...(mode === "linear" && binding.team ? { team: binding.team } : {}),
    ...(binding.repoTag ? { repoTag: binding.repoTag } : {}),
  };
}

/**
 * STE-604 `query`: read the binding (tag included) from `<root>/CLAUDE.md`,
 * refuse on a malformed declaration, a failed floor or an unforwarded tag,
 * then print the one search the tracker must run — as one JSON line.
 */
async function runQueryCommand(args: QueryArgs): Promise<string> {
  const loaded = await loadCommandBinding(args.root, "query");
  if (args.linearProjectId !== undefined && loaded.mode !== "linear") throw new Error("query: --linear-project-id is for a linear binding only.");
  return JSON.stringify(printedSearch(loaded, args));
}

/**
 * The one search object `query` prints. `decide --from-transcript` compares
 * every named call's input against THIS object, so the two cannot drift.
 */
function printedSearch(loaded: CommandBinding, args: QueryArgs): Record<string, unknown> {
  const { mode, binding } = loaded;
  if (mode === "jira") {
    const jql = buildIdempotencyJql(commandQuery(loaded, args), { excludeEpics: true });
    return { jql, fields: [...JIRA_QUERY_FIELDS] };
  }
  // STE-968 — oldest first, so a ticket created while the session pages lands
  // at the end; closed and archived ones stay in, so nothing shifts the pages.
  if (args.linearProjectId !== undefined) {
    return {
      view: { type: "Project", projectId: args.linearProjectId },
      archiveMode: "all",
      orderBy: "createdAt",
      orderDirection: "ASC",
      limit: LIST_ISSUES_LIMIT,
      ...(binding.repoTag ? { filter: { labels: { $any: [binding.repoTag] } } } : {}),
      select: { ...LIST_ISSUES_SELECT },
    };
  }
  // Linear: never `query` (full-text widens), never `projectMilestone` (checked
  // client-side by `decide`).
  return {
    ...(binding.team ? { team: binding.team } : {}),
    project: binding.project,
    ...(binding.repoTag ? { label: binding.repoTag } : {}),
    fields: [...LINEAR_QUERY_FIELDS],
    limit: LINEAR_QUERY_LIMIT,
  };
}

// ------------------------------------------------------------ the decide door

interface DecideArgs extends QueryArgs {
  pages: string[];
  /** STE-704 — `--from-transcript <path> <tool_use_id>...`: the searches the session ran. */
  transcript?: { path: string; ids: string[] };
  attempt: IdempotencyAttempt;
  /** STE-679 — `--bug`: the create carries the resolved bug type / label. */
  bug?: boolean;
}

/** Page files and `--from-transcript` together: refused before anything is read. */
export class MixedDecideSources extends Error {}

/**
 * Parse `<root> <page.json>... --title <t> [container] --attempt <a> [--bug]`
 * or `<root> --from-transcript <path> <tool_use_id>... --title <t> ...`.
 */
function parseDecideArgs(argv: readonly string[]): DecideArgs | null {
  const [root, ...rest] = argv;
  if (!root || root.startsWith("--")) return null;
  const pages: string[] = [];
  let i = 0;
  while (i < rest.length && !rest[i]!.startsWith("--")) pages.push(rest[i++]!);
  let transcript: DecideArgs["transcript"];
  if (rest[i] === "--from-transcript") {
    const path = rest[i + 1];
    if (path === undefined || path.startsWith("--")) return null;
    i += 2;
    const ids: string[] = [];
    while (i < rest.length && !rest[i]!.startsWith("--")) ids.push(rest[i++]!);
    if (ids.length === 0) return null;
    if (pages.length > 0) {
      throw new MixedDecideSources(
        "decide: page files cannot be passed with --from-transcript — the decision reads the named search calls only.",
      );
    }
    transcript = { path, ids };
  }
  const allFlags = rest.slice(i);
  const flags = allFlags.filter((f) => f !== "--bug");
  const bug = flags.length !== allFlags.length;
  const at = flags.indexOf("--attempt");
  if (at < 0 || at % 2 !== 0) return null;
  const attempt = flags[at + 1] as IdempotencyAttempt | undefined;
  if (!attempt || !IDEMPOTENCY_ATTEMPTS.includes(attempt)) return null;
  const q = parseQueryArgs([root, ...flags.slice(0, at), ...flags.slice(at + 2)]);
  if (!q || (pages.length === 0 && transcript === undefined)) return null;
  return { ...q, pages, ...(transcript ? { transcript } : {}), attempt, ...(bug ? { bug: true } : {}) };
}

/** A page the decision cannot read. Never "no match". `detail` is shown to the session (STE-968). */
class UnreadablePage extends Error {
  constructor(message: string, readonly detail?: string) {
    super(message);
  }
}

const isObj = (v: unknown): v is Record<string, any> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** A Linear/Jira reference that may be a bare string or `{ key|name|id }`. */
function refName(v: unknown): string | undefined {
  if (typeof v === "string") return v;
  if (isObj(v)) {
    for (const k of ["key", "name", "id"]) if (typeof v[k] === "string") return v[k];
  }
  return undefined;
}

/** The container flag is the milestone's id — never its display name. */
function milestoneId(v: unknown): string | null {
  if (v == null) return null;
  if (isObj(v) && typeof v.id === "string") return v.id;
  return refName(v) ?? null;
}

function labelList(v: unknown, needed: boolean): string[] | undefined {
  if (v === undefined) {
    if (needed) throw new UnreadablePage("a candidate lacks `labels`");
    return undefined;
  }
  if (!Array.isArray(v)) throw new UnreadablePage("`labels` is not a list");
  return v.map((l) => {
    const n = refName(l);
    if (n === undefined) throw new UnreadablePage("an unreadable label");
    return n;
  });
}

/**
 * The saved pages, read as ONE chain by the shared reader (`readTrackerListing`):
 * a page in no observed shape, a page after the first without the
 * `requestCursor` it was fetched with (or one that does not match the previous
 * page's `next`), a repeated cursor or a key on two pages makes the set
 * unreadable — a dropped middle page can no longer read as a complete miss and
 * authorise a create. The listing is capped when its final page does not prove
 * nothing follows.
 */
function readPages(
  tracker: "jira" | "linear",
  raw: unknown[],
  savedInShared = false,
): { items: Record<string, unknown>[]; capped: boolean; renamed?: boolean } {
  const r = readTrackerListing(tracker, raw);
  if (!r.ok) throw new UnreadablePage(r.reason, r.renamed ? r.reason : undefined);
  // STE-968 — an empty `ListIssues` answer names no project and no filter, so a file of it could be any search's.
  if (savedInShared && r.renamed && r.items.length === 0) {
    const why = "a saved ListIssues answer without a row does not show which project or label it was read for";
    throw new UnreadablePage(why, `${why} — decide with --from-transcript, which reads the search itself.`);
  }
  if (r.renamed) return { items: r.items, capped: !r.last, renamed: true };
  return { items: r.items, capped: !r.last };
}

function readJiraPages(
  raw: unknown[],
  q: DecisionQuery,
): { candidates: DecisionCandidate[]; capped: boolean } {
  const { items, capped } = readPages("jira", raw);
  const candidates: DecisionCandidate[] = [];
  for (const issue of items) {
    const f = issue.fields;
    if (typeof issue.key !== "string" || !isObj(f) || typeof f.summary !== "string") {
      throw new UnreadablePage("a candidate lacks `key` or `summary`");
    }
    const project = refName(f.project);
    const issuetype = refName(f.issuetype);
    if (project === undefined) throw new UnreadablePage("a candidate lacks `project`");
    if (issuetype === undefined) throw new UnreadablePage("a candidate lacks `issuetype`");
    const labels = labelList(f.labels, Boolean(q.repoTag || q.milestoneLabel));
    candidates.push({
      key: issue.key,
      title: f.summary,
      project,
      issuetype,
      parent: f.parent == null ? null : (refName(f.parent) ?? null),
      ...(labels ? { labels } : {}),
      ...(isObj(f.status) && isObj(f.status.statusCategory) && f.status.statusCategory.key === "done"
        ? { closed: true }
        : {}),
    });
  }
  return { candidates, capped };
}

function readLinearPages(
  raw: unknown[],
  q: DecisionQuery,
  saved: boolean,
): { candidates: DecisionCandidate[]; capped: boolean } {
  const { items, capped, renamed } = readPages("linear", raw, saved && Boolean(q.repoTag));
  const candidates: DecisionCandidate[] = [];
  let sameTitle: string | null = null;
  for (const issue of items) {
    if (typeof issue.title !== "string") {
      throw new UnreadablePage("a candidate lacks `title`");
    }
    // A Linear row's key is its top-level `id` (`STE-618`).
    const key = trackerItemKey("linear", issue);
    const project = refName(issue.project);
    if (key === null) throw new UnreadablePage("a candidate's `id` is not a ticket key");
    if (project === undefined) throw new UnreadablePage("a candidate lacks `project`");
    if (q.linearMilestone !== undefined && !("projectMilestone" in issue)) {
      throw new UnreadablePage("a candidate lacks `projectMilestone`");
    }
    // A team conjunct the query carried must be checkable on every row: the
    // row's `team` is the team's DISPLAY name, so the conjunct reads the key
    // from the identifier's prefix, and an id that yields none fails closed.
    if (q.team !== undefined && linearTeamKeyOf(key) === null) {
      throw new UnreadablePage(`candidate ${key} carries no team key in its identifier`);
    }
    const labels = labelList(issue.labels, Boolean(q.repoTag));
    const candidate: DecisionCandidate = {
      key,
      title: issue.title,
      project,
      milestone: milestoneId(issue.projectMilestone),
      ...(labels ? { labels } : {}),
      ...(linearClosed({ statusType: issue.statusType, trashed: issue.trashed }) === true ? { closed: true } : {}),
    };
    // AC-STE-968.22 — the `ListIssues` search cannot ask for a team by its key, so another team's
    // ticket is an honest answer to it, and no candidate: `list_issues` with its `team` would not
    // have returned it. Only a row that says itself that it is another team's, and that meets the
    // rest of the search, is passed over; any other row is graded below as before. An open one with
    // the wanted title is refused, unless our own open ticket of that title stands beside it and shows
    // that the binding's team is right: were the team wrong, it would be this very ticket.
    if (renamed && q.team !== undefined) {
      const { team, ...rest } = q;
      const { key: said, name } = isObj(issue.team) ? issue.team : {};
      // A binding that spells the team in another case, or by its name, still means this team.
      const own = [said, name].some((v) => typeof v === "string" && v.toUpperCase() === team.toUpperCase());
      if (typeof said === "string" && !own && said === linearTeamKeyOf(key) && !violatesQuery(candidate, rest)) {
        if (candidate.closed !== true && normalizeTitleForCompare(candidate.title) === normalizeTitleForCompare(q.title)) {
          sameTitle ??= `the open ticket ${key} has the wanted title and belongs to team "${said}", while the binding names team "${team}"`;
        }
        continue;
      }
    }
    candidates.push(candidate);
  }
  if (sameTitle !== null && !candidates.some((c) => c.closed !== true && normalizeTitleForCompare(c.title) === normalizeTitleForCompare(q.title))) {
    throw new PageViolatesQuery(sameTitle, `${sameTitle}. Check \`team\` in the binding: if it is wrong, correct it and decide again; if the ticket really is another team's, choose another title.`);
  }
  return { candidates, capped };
}

/** A named search call whose input is not the printed search. `detail` is shown to the session (STE-968). */
class PageViolatesQuery extends Error {
  constructor(message: string, readonly detail?: string) {
    super(message);
  }
}

/** The search tool a mode's printed query is run with (any MCP server prefix). */
const SEARCH_TOOL: Record<"jira" | "linear", RegExp> = {
  jira: /^mcp__[^_].*__searchJiraIssuesUsingJql$/,
  linear: /^mcp__[^_].*__list_issues$/,
};
/** STE-968 — Linear's renamed search tool. */
const LIST_ISSUES = /^mcp__[^_].*__ListIssues$/;
const isListIssues = (name: unknown): name is string => typeof name === "string" && LIST_ISSUES.test(name);
/** STE-867 — the v2 read tool that runs the operation it names. */
const EXECUTE_READ = /^mcp__[^_].*__executeRead$/;

/** JSON with sorted object keys: two values are equal iff their canonical forms are. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (isObj(v)) {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v) ?? "undefined";
}

/** The text a tool_result `content` carries: a string, or an array of text blocks. */
function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((b) => (isObj(b) && b.type === "text" && typeof b.text === "string" ? b.text : ""))
      .join("");
  }
  throw new UnreadablePage("a tool result with no readable content");
}

type TranscriptCalls = Map<string, { name: unknown; input: unknown }>;
type TranscriptResults = Map<string, { content: unknown; isError: boolean }>;

/** Every tool call and tool result of the session transcript, through the ONE transcript reader. */
async function readTranscriptCalls(path: string): Promise<{ calls: TranscriptCalls; results: TranscriptResults }> {
  const { readTranscriptLines } = await import("../../../templates/hooks/_lib/session");
  const lines = readTranscriptLines({ transcript_path: path } as Parameters<typeof readTranscriptLines>[0]);
  if (lines === null) throw new UnreadablePage(`transcript ${path} is missing or unreadable`);

  const calls: TranscriptCalls = new Map();
  const results: TranscriptResults = new Map();
  for (const line of lines) {
    if (line.trim() === "") continue;
    let rec: unknown;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    const content = isObj(rec) && isObj(rec.message) ? rec.message.content : undefined;
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      if (!isObj(b)) continue;
      if (b.type === "tool_use" && typeof b.id === "string") calls.set(b.id, { name: b.name, input: b.input });
      if (b.type === "tool_result" && typeof b.tool_use_id === "string") {
        results.set(b.tool_use_id, { content: b.content, isError: b.is_error === true });
      }
    }
  }
  return { calls, results };
}

/** The result of call `id` as JSON, or the reason it cannot be read. */
function resultJson(results: TranscriptResults, id: string): unknown {
  const result = results.get(id);
  if (!result) throw new UnreadablePage(`tool call ${id} has no result in the transcript`);
  if (result.isError) throw new UnreadablePage(`tool call ${id} answered with an error`);
  try {
    return JSON.parse(resultText(result.content));
  } catch (e) {
    if (e instanceof UnreadablePage) throw e;
    throw new UnreadablePage(`tool call ${id}: the result is not JSON`);
  }
}

/** STE-968 — the transcript's finished calls, as `KnownLinearIds` reads them. */
function recordedCalls({ calls, results }: { calls: TranscriptCalls; results: TranscriptResults }): RecordedCall[] {
  return [...results].flatMap(([id, r]) => {
    const call = calls.get(id);
    if (!call) return [];
    let answer: unknown;
    try {
      answer = JSON.parse(resultText(r.content));
    } catch {
      answer = undefined;
    }
    return [{ ...call, answer, isError: r.isError }];
  });
}

/** The input keys of `ListIssueLabels` that do not narrow which labels of the name it returns. */
const LABEL_READ_KEYS: readonly string[] = ["name", "view", "archiveMode", "limit", "skip", "orderBy", "select", "includeGroups"];

/**
 * STE-968 AC.21 — the search's label filter compares case and finds nothing for
 * another spelling, without an error. So the tag's own label, as the bound team
 * sees it, must be on record. Returns a line naming a second spelling, if any.
 */
async function checkTagLabel(recorded: readonly RecordedCall[], known: KnownLinearIds, server: string, binding: CommandBinding["binding"]): Promise<string | null> {
  const { mcpName } = await import("./linear_call");
  const tag = binding.repoTag!;
  const team = binding.team ?? "";
  const wanted = { name: tag, view: { type: "Team", team: { key: team } }, archiveMode: "all" };
  const refuse = (why: string): never => {
    throw new PageViolatesQuery(why, `${why}. Call ListIssueLabels with ${JSON.stringify(wanted)} on the server of the search, read every page, then decide again.`);
  };
  const boundTeam = (v: unknown): boolean => {
    if (!isObj(v)) return false;
    const key = typeof v.id === "string" ? known.get("team", v.id)?.key : v.key;
    return typeof key === "string" && team !== "" && key.toUpperCase() === team.toUpperCase();
  };
  // Every answered read that may show this tag's label to the bound team; only another name or another team rules it out.
  const near = recorded.filter((c) => {
    const at = mcpName(c.name);
    if (c.isError || at?.tool !== "ListIssueLabels" || at.server !== server) return false;
    const { name, view } = isObj(c.input) ? c.input : {};
    if (typeof name === "string" && name.toLowerCase() !== tag.toLowerCase()) return false;
    if (!isObj(view) || view.type !== "Team" || !isObj(view.team) || boundTeam(view.team)) return true;
    return typeof (typeof view.team.id === "string" ? known.get("team", view.team.id)?.key : view.team.key) !== "string";
  });
  const reads = near.filter((c) => {
    if (!isObj(c.input)) return false;
    const { name, view, archiveMode } = c.input;
    return (
      name === tag &&
      archiveMode === "all" &&
      isObj(view) && view.type === "Team" && boundTeam(view.team) &&
      view.includeWorkspaceLabels !== false && view.includeInheritedLabels !== false &&
      Object.keys(c.input).every((k) => LABEL_READ_KEYS.includes(k))
    );
  });
  if (reads.length === 0) refuse(`the search filters on the label "${tag}", and no recorded ListIssueLabels answer shows how that label is spelled`);
  if (near[near.length - 1] !== reads[reads.length - 1]) refuse(`the newest recorded ListIssueLabels answer for "${tag}" shows only part of what the label is, so the older one is out of date`);
  // The newest reading: from its first page on.
  let start = reads.length - 1;
  while (start > 0 && isObj(reads[start]!.input) && (reads[start]!.input as Record<string, unknown>).skip) start--;
  const listing = readTrackerListing("linear", reads.slice(start).map((c) => c.answer), "labels");
  if (!listing.ok) return refuse(`the recorded ListIssueLabels answer for "${tag}" cannot be used: ${listing.reason}`);
  if (!listing.last) refuse(`the recorded ListIssueLabels answer for "${tag}" is not complete`);
  // The read asked for one name, so a row that shows none, or another one, does not say what the label is called.
  if (listing.items.some((l) => typeof l.name !== "string" || l.name.toLowerCase() !== tag.toLowerCase())) refuse(`the recorded ListIssueLabels answer for "${tag}" holds a label without that \`name\``);
  const same = listing.items;
  if (same.some((l) => typeof l.isGroup !== "boolean")) refuse(`the recorded ListIssueLabels answer for "${tag}" does not say whether the label is a group (\`isGroup\`)`);
  const labels = same.filter((l) => l.isGroup === false).map((l) => String(l.name));
  const others = [...new Set(labels.filter((n) => n !== tag))].map((n) => JSON.stringify(n)).join(", ");
  if (labels.includes(tag)) return others === "" ? null : `note: beside the label ${JSON.stringify(tag)} there is also ${others}; tickets that carry only that one are not found.`;
  if (others !== "") {
    const why = `the binding's repo_tag is ${JSON.stringify(tag)}, but the label in Linear is spelled ${others}, so the search finds none of its tickets`;
    throw new PageViolatesQuery(why, `${why}. Correct repo_tag in the binding to the label's spelling, or have a person rename the label in Linear; then search and decide again.`);
  }
  return null; // no such label: no ticket can carry it
}

/** STE-968 — the renamed search was run on the bound project: its id is shown by a recorded answer of the same server, and by one project only. */
function checkSearchedProject(known: KnownLinearIds, projectId: string, project: string): void {
  const read = `Read it with RetrieveEntities ({"entities":[{"type":"Project","id":"${projectId}"}]}) on the server of the search, then decide again.`;
  const name = known.get("project", projectId)?.name;
  if (name === undefined) {
    const why = `no recorded answer shows which project ${projectId} is`;
    throw new PageViolatesQuery(why, `${why}. ${read}`);
  }
  if (name !== project) {
    const why = `the search ran on project "${name}", not on the bound project "${project}"`;
    throw new PageViolatesQuery(why, `${why}. Search the bound project, then decide again.`);
  }
  if (known.named("project", project).length > 1) {
    const why = `more than one project is named "${project}", so its name does not show which one is bound`;
    throw new PageViolatesQuery(why, `${why}. Have a person rename one of them in Linear, then read and decide again in a new session.`);
  }
}

/** The searches `--from-transcript` names: their raw answers, and a line to print beside the decision. */
interface TranscriptSearch {
  pages: unknown[];
  note: string | null;
}

/**
 * STE-704 — read each named search call and its result out of the session
 * transcript, in the order given. A call
 * is accepted only when its input equals the printed search exactly — plus the
 * page cursor after the first page, plus `cloudId` and a `full` view on Jira. A
 * narrowed search (an extra `query`, a changed label) is never read as a complete
 * miss. A Jira search through `executeRead` (STE-867) is unwrapped first and held
 * to the same. A Jira page from another site than the binding declares is refused
 * (STE-871). Linear's renamed `ListIssues` (STE-968) is held to its own printed
 * search, `skip` apart: its answers carry their own offsets.
 */
async function readTranscriptPages(
  loaded: CommandBinding,
  args: DecideArgs,
  searched: { site?: string | null } = {},
): Promise<TranscriptSearch> {
  const { mode, binding: site } = loaded;
  const { listingRequestCursor, withoutListingRequestPaging } = await import("./tracker_answer");
  const { canonicalAtlassianCall } = await import("./atlassian_call");
  const t = args.transcript!;
  const transcript = await readTranscriptCalls(t.path);
  const { calls, results } = transcript;
  if (mode === "linear" && t.ids.some((id) => args.linearProjectId !== undefined || isListIssues(calls.get(id)?.name))) {
    return readListIssues(loaded, args, transcript);
  }

  const printed = printedSearch(loaded, args);
  const expected = canonical(printed);
  const pages = t.ids.map((id, n) => {
    const call = calls.get(id);
    if (!call) throw new UnreadablePage(`no tool call ${id} in the transcript`);
    let { name, input: request } = call;
    if (mode === "jira" && typeof name === "string" && EXECUTE_READ.test(name) && isObj(request)) {
      const wrapped = canonicalAtlassianCall("executeRead", request);
      // `responseFields` and any view but the full one narrow the answer: a row without its parent would read as a miss.
      const narrowed = "responseFields" in request || ("view" in request && request.view !== "full");
      if (narrowed || wrapped.unplaced.length > 0 || wrapped.wrapperKeys !== undefined) {
        throw new PageViolatesQuery(`tool call ${id} carries a key the search does not take`);
      }
      name = name.replace(/executeRead$/, wrapped.tool);
      request = wrapped.input;
    }
    if (typeof name !== "string" || !SEARCH_TOOL[mode].test(name)) {
      throw new UnreadablePage(`tool call ${id} is not the ${mode} search`);
    }
    if (!isObj(request)) throw new PageViolatesQuery(`tool call ${id} carries no input object`);
    const cursor = listingRequestCursor(mode, request);
    if (n === 0 && cursor !== null) throw new PageViolatesQuery(`tool call ${id} is a later page, named first`);
    const input = withoutListingRequestPaging(mode, request);
    if (mode === "jira" && !siteMatches(site, input.cloudId)) {
      throw new PageViolatesQuery(`tool call ${id} searched another site than the binding declares`);
    }
    // F1 — the site the search ran at goes into the receipt, so the hook can
    // hold the decision to the site this root is given (an undeclared root
    // takes a sibling's, `inheritSites`). One search runs at one site.
    if (mode === "jira") {
      const at = typeof input.cloudId === "string" ? input.cloudId : null;
      if (n === 0) searched.site = at;
      else if (!site.site && !site.cloudId && (at ?? "").toLowerCase() !== (searched.site ?? "").toLowerCase()) {
        throw new PageViolatesQuery(`tool call ${id} searched another site than the first page`);
      }
    }
    if (mode === "jira" && typeof input.cloudId === "string") delete input.cloudId;
    if (mode === "jira" && input.view === "full") delete input.view; // v2: the widest view narrows nothing
    if (canonical(input) !== expected) {
      throw new PageViolatesQuery(`tool call ${id} did not run the printed search`);
    }
    const page = resultJson(results, id);
    return n > 0 && isObj(page) && cursor !== null ? { ...page, requestCursor: cursor } : page;
  });
  return { pages, note: null };
}

/** STE-968 — the named `ListIssues` calls: the printed search each, on one server, the bound project and a known spelling of the tag. */
async function readListIssues(loaded: CommandBinding, args: DecideArgs, transcript: { calls: TranscriptCalls; results: TranscriptResults }): Promise<TranscriptSearch> {
  const { KnownLinearIds, mcpName } = await import("./linear_call");
  const { binding } = loaded;
  let server: string | null = null;
  let projectId = args.linearProjectId;
  const pages = args.transcript!.ids.map((id) => {
    const call = transcript.calls.get(id);
    if (!call) throw new UnreadablePage(`no tool call ${id} in the transcript`, `there is no tool call ${id} in the transcript.`);
    if (!isListIssues(call.name)) {
      throw new UnreadablePage(`tool call ${id} is not the ListIssues search`, `tool call ${id} is not a ListIssues call — name only the calls that ran the printed search.`);
    }
    const at = mcpName(call.name)!.server;
    server ??= at;
    if (server !== at) throw new PageViolatesQuery("two servers", `tool call ${id} ran on another server than the first page — read every page on one server.`);
    const { skip: _skip, ...input } = isObj(call.input) ? call.input : {};
    if (projectId === undefined && isObj(input.view) && isLinearUuid(input.view.projectId)) projectId = input.view.projectId;
    if (projectId === undefined || canonical(input) !== canonical(printedSearch(loaded, { ...args, linearProjectId: projectId }))) {
      const why = `tool call ${id} did not run the printed search`;
      throw new PageViolatesQuery(why, `${why}. Run \`query … --linear-project-id <uuid>\`, call ListIssues with exactly what it prints (only \`skip\` may be added, for a later page), then decide again.`);
    }
    return resultJson(transcript.results, id);
  });
  const recorded = recordedCalls(transcript);
  const known = new KnownLinearIds(recorded, server!);
  checkSearchedProject(known, projectId!, binding.project);
  return { pages, note: binding.repoTag ? await checkTagLabel(recorded, known, server!, binding) : null };
}

/** The saved-page form of `decide`: each file is one page, verbatim; a Linear file may hold an array of them (STE-968). */
async function readPageFiles(mode: "jira" | "linear", paths: readonly string[]): Promise<unknown[]> {
  const { readFileSync } = await import("node:fs");
  return paths.flatMap((p) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(p, "utf-8"));
    } catch (e) {
      throw new UnreadablePage(`page ${p}: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (mode === "jira") return [parsed];
    const answers = savedAnswers(parsed);
    // Left out in silence, it would hide that a page was never saved.
    if (answers.length === 0) throw new UnreadablePage(`page ${p}: an empty array holds no answer`);
    return answers;
  });
}

/** The create a `create` decision authorises, carrying its container. */
function buildCreatePayload(
  mode: "jira" | "linear",
  args: DecideArgs,
  binding: { project: string; team?: string; defaultLabels?: string[] },
  bugType: string | null = null,
): Record<string, unknown> {
  const labels = [...(binding.defaultLabels ?? [])];
  if (mode === "jira") {
    if (args.milestoneLabel && !labels.includes(args.milestoneLabel)) labels.push(args.milestoneLabel);
    return {
      project: binding.project,
      summary: args.title,
      labels,
      ...(args.parentKey ? { parent: args.parentKey } : {}),
      ...(bugType ? { issueType: bugType } : {}),
    };
  }
  if (bugType && !labels.some((l) => l.toLowerCase() === bugType.toLowerCase())) labels.push(bugType);
  return {
    ...(binding.team ? { team: binding.team } : {}),
    project: binding.project,
    title: args.title,
    labels,
    ...(args.linearMilestone ? { milestone: args.linearMilestone } : {}),
  };
}

/**
 * STE-604 `decide`: grade the saved page(s) against the query the binding
 * builds, then print the one decision as one JSON line.
 */
async function runDecideCommand(args: DecideArgs): Promise<string> {
  const loaded = await loadCommandBinding(args.root, "decide");
  const { mode, binding } = loaded;
  const query = commandQuery(loaded, args);

  let decision: CreateDecision;
  const searched: { site?: string | null } = {};
  let note: string | null = null;
  try {
    // Both sources yield the same raw pages; the chain / cap / match logic
    // below never knows which one it read.
    let raw: unknown[];
    if (args.transcript) ({ pages: raw, note } = await readTranscriptPages(loaded, args, searched));
    else raw = await readPageFiles(mode, args.pages);
    const page = mode === "jira" ? readJiraPages(raw, query) : readLinearPages(raw, query, !args.transcript);
    decision = decideCreate(query, page, args.attempt);
  } catch (e) {
    if (e instanceof PageViolatesQuery) decision = refusal("page-violates-query", e.detail);
    else if (e instanceof UnreadablePage) decision = refusal("page-unreadable", e.detail);
    else throw e;
  }

  let bugType: string | null = null;
  if (args.bug && decision.outcome === "create") {
    const { resolveBugTrackerType } = await import("./workspace_binding");
    bugType = resolveBugTrackerType(mode, binding);
  }
  const out =
    decision.outcome === "create"
      ? { ...decision, createPayload: buildCreatePayload(mode, args, binding, bugType) }
      : decision;
  const lines = [JSON.stringify(out)];
  if (note !== null) lines.push(note);
  // STE-604 §4 — a shared repository records what it decided; an undeclared
  // one writes nothing at all.
  if (binding.shared && (out.outcome === "create" || out.outcome === "reused")) {
    const { resolve } = await import("node:path");
    const { writeReceipt, announceReceipt } = await import("./tracker_receipts");
    const container = args.parentKey ?? args.milestoneLabel ?? args.linearMilestone ?? "";
    const path = writeReceipt(resolve(args.root), {
      kind: out.outcome === "create" ? "create" : "reuse",
      adapter: mode,
      container,
      subject: args.title,
      decision: out.outcome,
      evidence: {
        ...(out.outcome === "create" ? { createPayload: out.createPayload } : { key: out.key }),
        // F1 — the site the transcript search ran at (null: it named none); absent for saved pages.
        ...("site" in searched ? { searchSite: searched.site } : {}),
      },
    });
    lines.push(announceReceipt(path));
  }
  return lines.join("\n");
}

if (import.meta.main) {
  const [sub, ...rest] = process.argv.slice(2);
  if (sub === "normalize" && rest.length >= 1) {
    // Only a receipt write may start a line with `dpt-receipt:` — never an
    // echoed argument (STE-607 review 2).
    const { printable, RECEIPT_ANNOUNCEMENT_PREFIX } = await import("./tracker_receipts");
    const out = printable(normalizeTitleForCompare(rest[0]!));
    if (out.trimStart().startsWith(RECEIPT_ANNOUNCEMENT_PREFIX.trim())) {
      console.error(`normalize: a title cannot start with "${RECEIPT_ANNOUNCEMENT_PREFIX.trim()}"; refusing`);
      process.exit(2);
    }
    console.log(out);
    process.exit(0);
  }
  if (sub === "query") {
    const args = parseQueryArgs(rest);
    if (args) {
      try {
        console.log(await runQueryCommand(await resolveTitleFile(args)));
        process.exit(0);
      } catch (e) {
        console.error(e instanceof Error ? e.message : String(e));
        process.exit(1);
      }
    }
  }
  if (sub === "decide") {
    let args: DecideArgs | null;
    try {
      args = parseDecideArgs(rest);
    } catch (e) {
      if (!(e instanceof MixedDecideSources)) throw e;
      console.error(e.message);
      process.exit(2);
    }
    if (args) {
      try {
        console.log(await runDecideCommand(await resolveTitleFile(args)));
        process.exit(0);
      } catch (e) {
        console.error(e instanceof Error ? e.message : String(e));
        process.exit(1);
      }
    }
  }
  if (sub === "jql" && rest.length >= 2) {
    try {
      console.log(
        buildIdempotencyJql({
          projectKey: rest[0]!,
          title: rest[1]!,
          ...(rest[2] ? { parentKey: rest[2] } : {}),
          ...(rest[3] ? { repoTag: rest[3] } : {}),
        }),
      );
    } catch (e) {
      console.error(e instanceof Error ? e.message : String(e));
      process.exit(1);
    }
    process.exit(0);
  }
  console.error(
    "usage: bun create_idempotency_probe.ts normalize <title>\n" +
      "       bun create_idempotency_probe.ts query <projectRoot> (--title <t> | --title-file <path>) [--parent <EpicKey> | --milestone-label <label> | --linear-milestone <id>] [--linear-project-id <uuid>]\n" +
      "       bun create_idempotency_probe.ts decide <projectRoot> <page.json>... (--title <t> | --title-file <path>) [container] --attempt <fast|retry-1|retry-2|retry-3> [--bug]\n" +
      "       bun create_idempotency_probe.ts decide <projectRoot> --from-transcript <transcript.jsonl> <tool_use_id>... (--title <t> | --title-file <path>) [container] --attempt <a> [--bug]\n" +
      "       bun create_idempotency_probe.ts jql <projectKey> <title> [parentKey] [repoTag]",
  );
  process.exit(2);
}
