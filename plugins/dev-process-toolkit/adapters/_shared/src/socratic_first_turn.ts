// socratic_first_turn (STE-237 AC-STE-237.5) —
// Pure-I/O arbiter for the Socratic first-turn contract. Walks a parsed
// transcript of a model response stream and asserts that no scaffolding
// tool call (Write / Edit / NotebookEdit) appears before the first
// AskUserQuestion tool_use OR the first RequiresInputRefusedError raise.
//
// Read-only orientation tools (Read, Grep, Glob, Bash) and free-form
// `text` entries are allowed before the first ask — that is the
// "pragmatic first-turn contract" described in
// docs/auto-mode-protocol.md § Socratic Loop Contract.
//
// Consumed by /smoke-test Phase 8's child-spawn fixture (AC-STE-237.4)
// and any future runtime detector. The helper's outcome is the single
// arbiter — drift between Phase 8 prose and the helper's contract is
// caught by socratic_first_turn.test.ts.

import { resolve, sep } from "node:path";

import { ATLASSIAN_EXECUTE_TOOLS } from "./atlassian_call";
import { isLinearServer, mcpName } from "./linear_call";

/** Tool names that count as scaffolding for the first-turn contract. */
export const SCAFFOLDING_TOOLS = ["Write", "Edit", "NotebookEdit"] as const;

export type ScaffoldingTool = (typeof SCAFFOLDING_TOOLS)[number];

// STE-404: tracker-create MCP tools are as consequential as scaffolding a
// file — creating a ticket before the first ask/refusal is the F4
// autonomous-reminder gate-bypass shape (2026-07-20 re-run: /spec-write went
// straight to createJiraIssue → DST-49 without asking). They are forbidden
// before the first ask/refusal just like SCAFFOLDING_TOOLS, but WITHOUT the
// STE-399 projectRoot path predicate — a tracker create has no path, so the
// violation is name-only and unconditional. `mcp__linear__save_issue` covers
// both create and update, but before the first ask/refusal in /spec-write it
// can only be a create (no prior FR exists to update), so flagging any
// first-turn save_issue is correct and conservative.
export const TRACKER_CREATE_TOOLS = [
  "mcp__atlassian__createJiraIssue",
  "mcp__linear__save_issue",
] as const;

/** STE-969 — the create of Linear's renamed server, under any Linear server spelling. */
export const LINEAR_RENAMED_CREATE_TOOLS: readonly string[] = ["CreateIssue"];

export type TrackerCreateTool = (typeof TRACKER_CREATE_TOOLS)[number];

/** An MCP tool under any server spelling. */
const MCP_TOOL = /^mcp__.+__([A-Za-z]+)$/;

/** Tool name whose first occurrence satisfies the Socratic loop entry. */
export const ASK_TOOL = "AskUserQuestion";

/** Synthetic entry name marking a `RequiresInputRefusedError` raise in the stream. */
export const REFUSAL_MARKER = "RequiresInputRefusedError";

/**
 * One entry from the parsed model response stream. The shape is
 * intentionally minimal — production callers parse the upstream
 * tool_use / text / refusal records into this normalized form.
 */
export interface TranscriptEntry {
  type: "text" | "tool_use" | "refusal";
  /** Tool name when `type === 'tool_use'`; ignored otherwise. */
  name?: string;
  /**
   * Target path of a scaffolding tool_use (Write/Edit/NotebookEdit), lifted
   * from the tool_input by the stream parser (STE-399 AC-STE-399.5). Absent
   * for non-scaffolding tools and for scaffold events whose input carried no
   * path. Consumed by the `projectRoot` scope check in assertFirstTurnShape.
   */
  path?: string;
  /** The operation a v2 Atlassian execute tool names, "" when it names none; absent for any other tool. */
  operation?: string;
}

// STE-399 AC-STE-399.1 as narrowed by STE-479 AC-STE-479.5: `vacuous` is the
// INCONCLUSIVE capture — nothing was recorded (empty transcript), or the only
// scaffold seen was scoped away by `projectRoot` so the capture cannot speak
// to what the skill did inside the project. It is NOT a pass; the consuming
// CLI exits non-zero on it.
//
// A non-empty transcript that carries no scaffold entry at all and still never
// asks and never refuses is NOT inconclusive — it is a measured breach of the
// first-turn contract (the model worked, then ended the turn without entering
// the Socratic loop; the 2026-08-16 linear + jira `/brainstorm` legs). That
// scores `violation`, so the breach names itself instead of hiding behind an
// inconclusive verdict.
export type FirstTurnOutcome =
  | "ok-asked"
  | "ok-refused"
  | "violation"
  | "vacuous";

export interface FirstTurnShape {
  outcome: FirstTurnOutcome;
  /** Index in the transcript where the violating scaffold tool fired. */
  firstScaffoldEntry?: { index: number; tool: string };
  /** Index in the transcript where AskUserQuestion or refusal landed. */
  askIndex?: number;
}

export class SocraticFirstTurnViolationError extends Error {
  readonly toolName: string;
  readonly index: number;

  constructor(toolName: string, index: number) {
    const message = [
      `Verdict: Socratic first-turn contract violation — ${toolName} tool_use ` +
        `at transcript index ${index} fired before any AskUserQuestion or ` +
        `RequiresInputRefusedError raise.`,
      `Remedy: rewrite the skill body so every clarifying question is wrapped ` +
        `as an AskUserQuestion tool call, or refuse via requireOrRefuse(...) when ` +
        `no answer is available. Read-only tools (Read / Grep / Glob / Bash-read) ` +
        `are allowed for orientation before the first ask, but Write / Edit / ` +
        `NotebookEdit are forbidden.`,
      `Context: tool=${toolName}, index=${index}, helper=assertFirstTurnShape, ` +
        `protocol=docs/auto-mode-protocol.md § Socratic Loop Contract`,
    ].join("\n");
    super(message);
    this.name = "SocraticFirstTurnViolationError";
    this.toolName = toolName;
    this.index = index;
  }
}

function isScaffoldingTool(name: string | undefined): name is ScaffoldingTool {
  if (!name) return false;
  return (SCAFFOLDING_TOOLS as readonly string[]).includes(name);
}

/**
 * A tracker create, direct or through a v2 execute tool. A write through one
 * that names no operation may be a create, so it counts as one.
 */
function isTrackerCreate({ name, operation }: TranscriptEntry): boolean {
  if (!name) return false;
  if ((TRACKER_CREATE_TOOLS as readonly string[]).includes(name)) return true;
  const at = mcpName(name);
  if (at !== null && isLinearServer(at.server) && LINEAR_RENAMED_CREATE_TOOLS.includes(at.tool)) return true;
  const tool = MCP_TOOL.exec(name)?.[1];
  if (tool === undefined || !ATLASSIAN_EXECUTE_TOOLS.includes(tool)) return tool === "createJiraIssue";
  const unnamed = operation === "" || (operation === undefined && /atlassian/i.test(name));
  return unnamed ? tool !== "executeRead" : operation === "createJiraIssue";
}

/**
 * True when `p` resolves to `root` itself or a path strictly inside it.
 * Boundary-safe: `/root-sibling/x` is NOT inside `/root` (the `+ sep` guards
 * against the prefix-collision `/root` vs `/root-sibling`).
 */
function isPathInside(root: string, p: string): boolean {
  const r = resolve(root);
  const rp = resolve(p);
  return rp === r || rp.startsWith(r + sep);
}

/** Options for {@link assertFirstTurnShape}. */
export interface FirstTurnOptions {
  /**
   * When set, a scaffolding tool_use counts as a first-turn violation only
   * if its `path` resolves inside this root (STE-399 AC-STE-399.3/.4). A
   * scaffold whose path is outside the root is an out-of-project write (an
   * operator's global side-effect log, a skill's own temp scratch) and is
   * skipped, not a violation. Omitted ⇒ unchanged by-name behavior: any
   * scaffolding tool_use is a violation (AC-STE-399.6). A scaffold with no
   * observable path stays a conservative violation even when `projectRoot`
   * is set — an unlocatable early write is treated as suspicious.
   */
  projectRoot?: string;
}

/**
 * Walk the transcript front-to-back and classify the first turn.
 *
 * Returns the shape on success. Throws {@link SocraticFirstTurnViolationError}
 * (NFR-10 canonical message) when a scaffolding tool fires before the first
 * AskUserQuestion / refusal.
 */
export function assertFirstTurnShape(
  transcript: ReadonlyArray<TranscriptEntry>,
  opts?: FirstTurnOptions,
): FirstTurnShape {
  const projectRoot = opts?.projectRoot;
  // STE-479 AC-STE-479.5: set when a scaffold write was observed but scoped
  // away by `projectRoot`. Such a capture stays INCONCLUSIVE (`vacuous`) —
  // the skill did write, just not somewhere this root can adjudicate.
  let sawScopedAwayScaffold = false;
  for (let i = 0; i < transcript.length; i++) {
    const entry = transcript[i]!;
    if (entry.type === "refusal") {
      return { outcome: "ok-refused", askIndex: i };
    }
    if (entry.type === "tool_use") {
      if (entry.name === ASK_TOOL) {
        return { outcome: "ok-asked", askIndex: i };
      }
      if (entry.name === REFUSAL_MARKER) {
        return { outcome: "ok-refused", askIndex: i };
      }
      if (isScaffoldingTool(entry.name)) {
        // STE-399 AC-STE-399.3/.4: with a projectRoot, an out-of-project
        // scaffold write is not a first-turn violation — skip it and keep
        // scanning. Without a projectRoot (AC-STE-399.6) or without an
        // observable path, the scaffold is a violation (conservative).
        if (
          projectRoot !== undefined &&
          entry.path !== undefined &&
          !isPathInside(projectRoot, entry.path)
        ) {
          sawScopedAwayScaffold = true;
          continue;
        }
        throw new SocraticFirstTurnViolationError(entry.name, i);
      }
      // STE-404: a tracker create before the first ask/refusal is the F4
      // gate-bypass shape. Name-only, path-agnostic (no projectRoot check) —
      // a create is scope-agnostic and always a first-turn violation.
      if (isTrackerCreate(entry)) {
        throw new SocraticFirstTurnViolationError(entry.name!, i);
      }
    }
  }
  // No ask, no refusal, no in-scope scaffold. Two different things can look
  // like this, and STE-479 AC-STE-479.5 separates them:
  //
  //   * NOTHING WAS CAPTURED (empty transcript), or the only scaffold seen was
  //     scoped away by `projectRoot` — genuinely inconclusive ⇒ `vacuous`
  //     (STE-399 AC-STE-399.1 / AC-STE-399.4, preserved verbatim).
  //   * SOMETHING WAS CAPTURED and it contained no scaffold at all — the skill
  //     ran, ended its turn, and never entered the Socratic loop. That is a
  //     measured contract breach ⇒ `violation`, with no `askIndex` (there is
  //     no offending tool to name, only the absence of the ask).
  if (transcript.length === 0 || sawScopedAwayScaffold) {
    return { outcome: "vacuous" };
  }
  return { outcome: "violation" };
}
