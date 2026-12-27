// STE-967 / STE-968 (M_498ac7) — Linear's renamed MCP server, and one session on it.
//
// Leading underscore: a helper module, never collected as a suite.
//
// `RenamedLinear` answers in the shapes recorded from the live server on
// 2026-12-26 (read calls, and the answers of three creates and one update);
// every id, key and name here is invented. A session's calls go through
// `RenamedSession`: a write passes the registered PreToolUse matcher and the
// SHIPPED gate script first, and reaches the double only when the hook allows
// it; a deciding command is the real module, spawned, and its output lands in
// the same growing transcript.

import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { childResult, withNote } from "./_child_result";
import { doorEnv, LINEAR_PROJECT, LINEAR_TEAM, REAL_PLUGIN_ROOT, TAG_A, TAG_B, type SharedTrackerFixture } from "./_shared_tracker_fixture";
import { Session } from "./_shared_tracker_runner";

type Obj = Record<string, any>;

export const uuid = (kind: string, n: number): string => `${kind.padStart(8, "0")}-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const PROJECT_ID = uuid("b0", 1);
export const OTHER_PROJECT_ID = uuid("b0", 2);
export const OTHER_PROJECT = "Someone Else";
export const TEAM_ID = uuid("c0", 1);
export const TEAM = { id: TEAM_ID, name: "Example Team Display Name", key: LINEAR_TEAM };
const WHEN = "2026-12-01T10:00:00.000Z";

export interface RenamedIssue {
  id: string;
  key: string;
  title: string;
  description: string;
  labels: string[];
  projectId: string;
  milestoneId: string | null;
  statusType: string;
  trashed: boolean;
  creator: string;
  team: { id: string; name: string; key: string };
}

export class RenamedLinear {
  readonly projects = [
    { id: PROJECT_ID, name: LINEAR_PROJECT },
    { id: OTHER_PROJECT_ID, name: OTHER_PROJECT },
  ];
  readonly milestones: { id: string; name: string; projectId: string }[] = [];
  readonly labels: { id: string; name: string; isGroup: boolean; retiredAt: string | null; archivedAt: string | null }[] = [];
  readonly issues: RenamedIssue[] = [];
  private seq = 100;

  constructor() {
    for (const name of [TAG_A, TAG_B, "Bug"]) this.addLabel(name);
  }
  addLabel(name: string, over: Obj = {}): void {
    this.labels.push({ id: uuid("d0", this.labels.length + 1), name, isGroup: false, retiredAt: null, archivedAt: null, ...over });
  }
  addMilestone(name: string, projectId = PROJECT_ID, id?: string): string {
    const made = id ?? uuid(`e0${(this.milestones.length + 1).toString(16).padStart(2, "0")}00`, 1);
    this.milestones.push({ id: made, name, projectId });
    return made;
  }
  addIssue(title: string, over: Partial<RenamedIssue> = {}): RenamedIssue {
    const n = ++this.seq;
    const issue: RenamedIssue = {
      id: uuid("a0", n), key: `${LINEAR_TEAM}-${n}`, title, description: "Filed for the fixture.", labels: [TAG_A],
      projectId: PROJECT_ID, milestoneId: null, statusType: "backlog", trashed: false, creator: "Fixture Author", team: TEAM, ...over,
    };
    this.issues.push(issue);
    return issue;
  }
  labelId(name: string): string {
    return this.labels.find((l) => l.name === name)!.id;
  }

  private entity(i: RenamedIssue, select: Obj | null): Obj {
    const project = this.projects.find((p) => p.id === i.projectId)!;
    const ms = this.milestones.find((m) => m.id === i.milestoneId);
    const all: Obj = {
      updatedAt: WHEN, title: i.title, identifier: i.key, status: i.statusType === "backlog" ? "Backlog" : i.statusType, statusType: i.statusType,
      priority: "No priority", team: i.team, project: { ...project, identifier: "P-1" }, projectMilestone: ms ? { id: ms.id, name: ms.name } : null,
      creator: { id: uuid("f0", 1), name: i.creator }, trashed: i.trashed, labels: i.labels.map((name) => ({ id: this.labelId(name), name })), description: i.description,
    };
    const summary = ["updatedAt", "title", "identifier", "status", "priority", "team", "project", "projectMilestone", "creator", "trashed", "labels"];
    const out: Obj = { id: i.id };
    for (const k of select ? Object.keys(select).filter((f) => select[f]) : summary) if (k in all) out[k] = all[k];
    if (i.trashed) out.trashed = true; // always included, whatever was selected
    return out;
  }

  answer(tool: string, input: Obj): Obj {
    switch (tool) {
      case "RetrieveEntities":
        return { entities: (input.entities as Obj[]).map((e) => this.retrieve(e, input.selectByType?.[e.type] ?? null)) };
      case "ListIssues": {
        const names = input.filter?.labels?.$any as string[] | undefined;
        const hits = this.issues.filter((i) => i.projectId === input.view.projectId && (!names || i.labels.some((l) => names.includes(l))));
        const { page, rows } = window(hits, input);
        return { ...(names ? { generatedFilter: { labels: { some: { name: { in: names } } } } } : {}), page, issues: rows.map((i) => this.entity(i, input.select ?? null)) };
      }
      case "ListIssueLabels": {
        const hits = this.labels.filter((l) => (input.includeGroups || !l.isGroup) && (input.name === undefined || l.name.toLowerCase() === input.name.toLowerCase()));
        const { page, rows } = window(hits, { limit: 25, ...input });
        const row = (l: Obj): Obj => (input.select ? { id: l.id, ...Object.fromEntries(Object.keys(input.select).map((k) => [k, l[k]])) } : { id: l.id, name: l.name, lastAppliedAt: WHEN, color: "#EB5757", isGroup: l.isGroup });
        return { totalCount: hits.length, page, labels: rows.map(row) };
      }
      case "CreateProjectMilestone": {
        const id = this.addMilestone(input.name, input.project.id);
        return { projectMilestone: { id, name: input.name } };
      }
      case "CreateIssue": {
        const labels = (input.labels ?? []).map((l: Obj) => l.name ?? this.labels.find((x) => x.id === l.id)!.name);
        const i = this.addIssue(input.title, { labels, projectId: input.project.id, milestoneId: input.milestone?.id ?? null });
        return { issue: { id: i.id, title: i.title, identifier: i.key } };
      }
      case "UpdateIssue": {
        const i = this.issues.find((x) => x.id === input.issue.id);
        if (!i) return { ok: true };
        return { issue: { id: i.id, title: i.title, identifier: i.key } };
      }
      default:
        return { ok: true };
    }
  }

  private retrieve(e: Obj, select: Obj | null): Obj {
    if (e.type === "Issue") {
      const i = this.issues.find((x) => x.key === e.id || x.id === e.id)!;
      return { type: "Issue", ...this.entity(i, select), entityName: "Issue" };
    }
    const p = this.projects.find((x) => x.id === e.id)!;
    const out: Obj = { id: p.id, type: "Project", name: p.name };
    const m = select?.milestones;
    if (m) {
      const rows = this.milestones.filter((x) => x.projectId === p.id).map(({ id, name }) => ({ id, name }));
      if (m.limit === undefined) out.milestones = rows;
      else {
        const w = window(rows, { skip: m.offset, limit: m.limit });
        out.milestones = { page: { offset: w.page.offset, count: w.page.count, totalCount: rows.length, hasMore: w.page.hasMore }, items: w.rows };
      }
    }
    return { ...out, entityName: "Project" };
  }
}

function window<T>(all: T[], input: Obj): { page: { offset: number; count: number; hasMore: boolean }; rows: T[] } {
  const offset = input.skip ?? 0;
  const rows = all.slice(offset, offset + (input.limit ?? 25));
  return { page: { offset, count: rows.length, hasMore: offset + rows.length < all.length }, rows };
}

export interface Ran {
  code: number;
  stdout: string;
  stderr: string;
}

const child = (cmd: string[], env: Record<string, string>, stdin = "", cwd?: string): Ran => {
  const p = spawnSync(cmd[0]!, cmd.slice(1), { env, input: stdin, encoding: "utf-8", ...(cwd ? { cwd } : {}) });
  const { code, note } = childResult(p, cmd);
  return { code, stdout: p.stdout ?? "", stderr: withNote(p.stderr ?? "", note) };
};

/** Whether hooks.json starts the tracker-write gate for this tool name. */
export function gateMatches(toolName: string, pluginRoot = REAL_PLUGIN_ROOT): boolean {
  const hooks = JSON.parse(readFileSync(join(pluginRoot, "hooks", "hooks.json"), "utf-8")).hooks.PreToolUse as Obj[];
  return hooks.filter((h) => h.hooks.some((x: Obj) => String(x.command).includes("pre-tracker-write-gate"))).some((h) => new RegExp(h.matcher).test(toolName));
}

/** The shipped gate script on one PreToolUse payload. */
export function runGate(o: { sessionId: string; transcript: string; cwd: string; toolName: string; input: unknown; id?: string; env?: Record<string, string> }): Ran {
  const payload = {
    session_id: o.sessionId, transcript_path: o.transcript, cwd: o.cwd, permission_mode: "default", hook_event_name: "PreToolUse",
    tool_name: o.toolName, tool_input: o.input, ...(o.id ? { tool_use_id: o.id } : {}),
  };
  return child(["bash", join(REAL_PLUGIN_ROOT, "templates", "hooks", "process", "pre-tracker-write-gate.sh")], { ...doorEnv(REAL_PLUGIN_ROOT, o.sessionId), ...o.env }, JSON.stringify(payload));
}

export interface Written {
  allowed: boolean;
  matched: boolean;
  gate: Ran | null;
  answer: Obj | null;
}

let SEQ = 0;

/** One session of repository `root` on the renamed server. */
export class RenamedSession {
  readonly log: Session;
  private files = 0;

  constructor(readonly fx: SharedTrackerFixture, readonly tracker: RenamedLinear, readonly root: string, readonly server = "linear") {
    this.log = new Session(`s967-${process.pid}-${++SEQ}`, fx.scratch);
  }

  file(content: unknown): string {
    const p = join(this.fx.scratch, `${this.log.id}-${++this.files}.json`);
    writeFileSync(p, typeof content === "string" ? content : JSON.stringify(content));
    return p;
  }

  /** A read: recorded with the answer the double gives, or `answer`. */
  read(tool: string, input: Obj, o: { answer?: unknown; server?: string; isError?: boolean; at?: string } = {}): { id: string; answer: Obj } {
    const id = this.log.toolUse(`mcp__${o.server ?? this.server}__${tool}`, input, o.at);
    const answer = (o.answer ?? this.tracker.answer(tool, input)) as Obj;
    this.log.toolResult(id, [{ type: "text", text: typeof answer === "string" ? answer : JSON.stringify(answer) }], o.isError ?? false, {}, o.at);
    return { id, answer };
  }

  /** A write through the matcher and the shipped gate. */
  write(tool: string, input: Obj, server = this.server): Written {
    const toolName = `mcp__${server}__${tool}`;
    const id = this.log.toolUse(toolName, input);
    const matched = gateMatches(toolName);
    const gate = matched ? runGate({ sessionId: this.log.id, transcript: this.log.file, cwd: this.root, toolName, input, id }) : null;
    if (gate !== null && gate.code === 2) {
      this.log.toolResult(id, `PreToolUse:${toolName} hook error: ${gate.stderr.trim()}`, true);
      return { allowed: false, matched, gate, answer: null };
    }
    const answer = this.tracker.answer(tool, input);
    this.log.toolResult(id, [{ type: "text", text: JSON.stringify(answer) }]);
    return { allowed: true, matched, gate, answer };
  }

  /** A deciding command, spawned and recorded as the one plain command the gate accepts. */
  run(module: string, args: string[]): Ran {
    const r = child(["bun", "run", join(REAL_PLUGIN_ROOT, "adapters", "_shared", "src", module), ...args], doorEnv(REAL_PLUGIN_ROOT, this.log.id), "", this.fx.scratch);
    const quoted = args.map((a) => (/^[A-Za-z0-9_./:=@%+,-]+$/.test(a) ? a : `"${a}"`)).join(" ");
    this.log.bash(`bun run "\${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/${module}" ${quoted}`, r.code === 0 ? r.stdout.trimEnd() : `Exit code ${r.code}\n${r.stderr.trimEnd()}`, r.code !== 0);
    return r;
  }

  // ------------------------------------------------------- the documented reads

  milestones(o: { projectId?: string; offset?: number; limit?: number; windowed?: boolean; at?: string } = {}): { id: string; answer: Obj } {
    const { projectId = PROJECT_ID, offset = 0, limit = 100, windowed = true } = o;
    return this.read(
      "RetrieveEntities",
      { entities: [{ type: "Project", id: projectId }], selectByType: { Project: { name: true, milestones: { ...(windowed ? { offset, limit } : {}), select: { name: true } } } } },
      o.at ? { at: o.at } : {},
    );
  }

  ticket(key: string, select: Obj = { identifier: true, title: true, labels: true, description: true, creator: true, project: true, team: true, statusType: true }): { id: string; answer: Obj } {
    return this.read("RetrieveEntities", { entities: [{ type: "Issue", id: key }], selectByType: { Issue: select } });
  }

  tagLabel(over: Obj = {}, o: { answer?: unknown; server?: string; isError?: boolean } = {}): { id: string; answer: Obj } {
    return this.read("ListIssueLabels", { name: TAG_A, view: { type: "Team", team: { key: LINEAR_TEAM } }, archiveMode: "all", ...over }, o);
  }

  /** `query --linear-project-id`: the one search to run, as printed. */
  printed(title: string, projectId = PROJECT_ID, extra: string[] = []): Obj {
    const r = this.run("create_idempotency_probe.ts", ["query", this.root, "--title", title, ...extra, "--linear-project-id", projectId]);
    if (r.code !== 0) throw new Error(`query exited ${r.code}: ${r.stderr}`);
    return JSON.parse(r.stdout.trim());
  }

  /** Every page of the printed search; returns the calls' ids. */
  search(title: string, o: { projectId?: string; extra?: string[]; over?: Obj; server?: string } = {}): string[] {
    const input = { ...this.printed(title, o.projectId, o.extra), ...o.over };
    const ids: string[] = [];
    for (let skip = 0; ; ) {
      const { id, answer } = this.read("ListIssues", skip === 0 ? input : { ...input, skip }, o.server ? { server: o.server } : {});
      ids.push(id);
      if (!answer.page.hasMore) return ids;
      skip = answer.page.offset + answer.page.count;
    }
  }

  decide(title: string, ids: string[], extra: string[] = []): { out: Obj; run: Ran } {
    const run = this.run("create_idempotency_probe.ts", ["decide", this.root, "--from-transcript", this.log.file, ...ids, "--title", title, ...extra, "--attempt", "fast"]);
    const line = run.stdout.split("\n").find((l) => l.startsWith("{"));
    if (!line) throw new Error(`decide printed no decision (exit ${run.code}): ${run.stderr}`);
    return { out: JSON.parse(line), run };
  }
}

/** What a session sends to `CreateIssue` for a decided payload. */
export function createIssueInput(payload: Obj, projectId = PROJECT_ID): Obj {
  return {
    title: payload.title,
    description: "Filed for the fixture.",
    team: { key: payload.team },
    project: { id: projectId },
    labels: (payload.labels as string[]).map((name) => ({ name })),
    ...(payload.milestone ? { milestone: { id: payload.milestone } } : {}),
  };
}
