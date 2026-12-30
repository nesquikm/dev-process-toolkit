// STE-988 (M_fa0afa) — puts records of the answer table into the S13 session of
// a materialized passing bundle, in the place of that session's own question.
//
// Leading underscore: a helper module, never collected as a suite.

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { extractBundle } from "../adapters/_shared/src/shared_tracker_live_grader";
import { buildPassingBundle, materialize, sessionsOf, TAG_A, TAG_B, type LiveBundle, type Materialized, type Tracker } from "./_live_bundle_fixtures";
import type { Rec, Subject } from "./_m_fa0afa_answer_table";

export interface Stage {
  bundle: LiveBundle;
  m: Materialized;
  dir: string;
  sessionId: string;
  subject: Subject;
  /** The key of the untagged item that S13 imports. */
  key: string;
  /** The transcript of S13 as materialized. */
  original: string;
}

export function openStage(tracker: Tracker, edit: (b: LiveBundle) => void = () => {}): Stage {
  const bundle = buildPassingBundle(tracker);
  edit(bundle);
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "ste988-")));
  const m = materialize(bundle, dir);
  const s = sessionsOf(bundle, "S13")[0]!;
  const ask = s.calls.find((c) => c.name === "AskUserQuestion")!;
  const q = (ask.input.questions as Array<{ question: string; options: { label: string }[] }>)[0]!;
  const subject = { question: q.question, yes: q.options[0]!.label, no: q.options[1]!.label };
  const key = subject.yes.slice(subject.yes.indexOf(" ") + 1);
  return { bundle, m, dir, sessionId: s.sessionId, subject, key, original: readFileSync(m.transcripts[s.sessionId]!, "utf-8") };
}

export function closeStage(stage: Stage): void {
  spawnSync("rm", ["-rf", stage.dir]);
  if (existsSync(stage.dir)) throw new Error(`cleanup: ${stage.dir} survived rm -rf`);
}

const blocks = (r: Rec): Rec[] => (Array.isArray(r.message?.content) ? r.message.content : []);

/**
 * Rewrites S13's transcript: its own question goes, `records` come in its
 * place, stamped between the call before and the call after. With `dataLate`,
 * the last of the records is written after the next call and that call's result.
 */
export function placeInS13(stage: Stage, records: readonly Rec[], o: { dataLate?: boolean } = {}): void {
  const lines: Rec[] = stage.original.split("\n").filter((l) => l !== "").map((l) => JSON.parse(l));
  const at = lines.findIndex((r) => blocks(r).some((b) => b.type === "tool_use" && b.name === "AskUserQuestion"));
  if (at < 0) throw new Error("fixture: S13 holds no question");
  const asking = lines[at]!;
  const { sessionId, cwd, entrypoint, version, userType, gitBranch } = asking;
  const base = { sessionId, cwd, entrypoint, version, userType, gitBranch };
  const t0 = Date.parse(asking.timestamp);
  const placed: Rec[] = records.map((r, i) => ({ ...base, isSidechain: false, ...r, timestamp: new Date(t0 + i).toISOString() }));
  const rest = lines.slice(at + 2);
  if (o.dataLate) {
    const data = placed.pop()!;
    const [use, result, ...tail] = rest;
    data.timestamp = new Date(Date.parse(result!.timestamp) + 1).toISOString();
    lines.splice(at, lines.length - at, ...placed, use!, result!, data, ...tail);
  } else {
    lines.splice(at, lines.length - at, ...placed, ...rest);
  }
  writeFileSync(stage.m.transcripts[stage.sessionId]!, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
}

export function extract(stage: Stage) {
  const { m } = stage;
  return extractBundle({
    configDirs: [m.configDir],
    ledgerSessionIds: m.ledger,
    roots: { A: { path: m.roots.A, tag: TAG_A }, B: { path: m.roots.B, tag: TAG_B } },
    run: m.run,
    synthetic: true,
  });
}
