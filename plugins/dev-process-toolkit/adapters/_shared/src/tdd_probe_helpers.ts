// tdd_probe_helpers — STE-296 refactor. Shared low-level helpers for
// the two TDD-stage /gate-check probes:
//   - `tdd_orchestrator_integrity.ts` (STE-225, the 3-stage TDD trio)
//   - `tdd_spec_reviewer_invariants.ts` (STE-296, the AUDIT stage)
//
// Each probe enforces its own load-bearing invariants (different files,
// different field sets, different remedy text). The helpers here are
// schema-agnostic primitives both probes need:
//   - parse frontmatter into a flat `Record<string, string>`
//   - locate the 1-based line number of a frontmatter key
//   - split a comma-separated tools list into trimmed non-empty tokens
//   - push a canonical `IntegrityViolation` (with formatted message)
//   - resolve a fork skill's prefixed `agent:` value to `agents/<stem>.md`
//
// Frontmatter regex is intentionally shared so behavior tracks 1:1
// across probes; per-probe `buildMessage` lives next to the call site
// to keep remedy text discoverable from the probe file.

import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import { normalizeFrontmatterSource } from "./frontmatter";

export type Severity = "error";

export interface IntegrityViolation {
  file: string;
  line: number;
  reason: string;
  note: string;
  message: string;
  severity: Severity;
}

export interface IntegrityReport {
  violations: IntegrityViolation[];
  vacuous: boolean;
}

export const FRONTMATTER_RE = /^---\n([\s\S]*?)\n---/;

// Every reader below normalizes first — five probes share these helpers to
// assert `context: fork` / `agent:` / `user-invocable:` frontmatter, and they
// also scan consumer-project `.claude/skills/`, where CRLF is ordinary.

export function parseFrontmatterFields(body: string): Record<string, string> {
  const m = FRONTMATTER_RE.exec(normalizeFrontmatterSource(body));
  if (!m) return {};
  const out: Record<string, string> = {};
  for (const line of m[1]!.split("\n")) {
    const c = line.indexOf(":");
    if (c < 0) continue;
    const k = line.slice(0, c).trim();
    const v = line.slice(c + 1).trim();
    if (k.length > 0) out[k] = v;
  }
  return out;
}

export function lineNumberOfKey(body: string, key: string): number {
  const m = FRONTMATTER_RE.exec(normalizeFrontmatterSource(body));
  if (!m) return 1;
  const lines = m[1]!.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.split(":")[0]!.trim() === key) return i + 2; // +1 for `---` line, +1 for 1-based
  }
  return 1;
}

/** The harness resolves a plugin skill's `agent:` only in its prefixed form. */
export const PLUGIN_NAME = "dev-process-toolkit";

/** `dev-process-toolkit:<stem>` — the `agent:` value a plugin fork skill must carry. */
export function pluginAgentName(stem: string): string {
  return `${PLUGIN_NAME}:${stem}`;
}

/** The agent-file stem of a prefixed `agent:` value; `null` for a bare or foreign value. */
export function agentStemOf(value: string): string | null {
  const prefix = `${PLUGIN_NAME}:`;
  if (!value.startsWith(prefix)) return null;
  const stem = value.slice(prefix.length);
  return stem.length > 0 ? stem : null;
}

/**
 * Why a fork skill's `agent:` value fails to name a plugin agent, or `null`
 * when it resolves to the expected agent: a bare value lacks the prefix, a
 * prefixed value whose stem has no `agents/<stem>.md` does not resolve, and a
 * prefixed value naming another existing agent is refused. The message names
 * `pluginAgentName(expectedStem)` as the value to write.
 */
export function pluginAgentProblem(
  agentName: string,
  expectedStem: string,
  agentsBase: string,
): string | null {
  const expected = pluginAgentName(expectedStem);
  const stem = agentStemOf(agentName);
  if (stem === null) {
    return `child skill \`agent: ${agentName}\` lacks the plugin prefix — expected \`${expected}\``;
  }
  if (!existsSync(join(agentsBase, `${stem}.md`))) {
    return (
      `child skill \`agent: ${agentName}\` does not resolve to ` +
      `agents/${stem}.md — expected \`${expected}\``
    );
  }
  if (stem !== expectedStem) {
    return `child skill \`agent: ${agentName}\` names another agent — expected \`${expected}\``;
  }
  return null;
}

export function splitToolsList(value: string): string[] {
  return value.split(",").map((s) => s.trim()).filter(Boolean);
}

/**
 * Append a canonical IntegrityViolation. The caller supplies a
 * `messageBuilder` that wraps the per-probe remedy/context prose
 * around the `note` body so each probe owns its diagnostic text.
 */
export function pushViolation(
  out: IntegrityViolation[],
  projectRoot: string,
  absFile: string,
  line: number,
  reason: string,
  messageBuilder: (note: string, relPath: string) => string,
): void {
  const rel = relative(projectRoot, absFile);
  const note = `${rel}:${line} — ${reason}`;
  out.push({
    file: absFile,
    line,
    reason,
    note,
    message: messageBuilder(note, rel),
    severity: "error",
  });
}
