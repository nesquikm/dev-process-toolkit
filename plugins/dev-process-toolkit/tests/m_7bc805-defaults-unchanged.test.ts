// M_7bc805 — defaults unchanged (owned by STE-717, the milestone's last FR).
//
// AC-STE-717.13. Operator rule, 2026-11-04: this milestone changes no toolkit
// behaviour by default. The baseline is v3.0.0, the M_94e6f7 merge commit
// (6c62b32c); every literal below is pinned from that commit's bytes, and each
// is ALSO re-derived by running that commit's own modules (`git archive`) on a
// twin of the same fixture, so a literal cannot drift from the code it pins.
//
// Three fixtures:
//   none      — no settings file
//   m94e6f7   — a settings file holding only M_94e6f7 keys
//               (`tracking: { token_stats: { enabled: false } }`)
//   teammate  — the AC-STE-716.21 tree: a committed `tracking.tool_calls`
//               switch and no registration
//
// On each: the receipt calls of /gate-check, /tdd and /spec-review and the
// shipped session-token-ledger.sh. Each output and each written file equals
// its v3.0.0 literal. The outcome CLI is new (STE-715) and has no v3.0.0
// literal; AC-STE-715.13 grades its silence instead, so it is not in the set.
//
// NAMED ALLOWED DIFFERENCES (and nothing else):
//   1. The teammate fixture's probe #69 warn-only `capture-registration` row,
//      and the GATE PASSED WITH NOTES verdict line it causes (AC-STE-716.21).
//   2. The documented `project_settings.ts get tracking` CLI, which no skill
//      calls by default (so it costs no tool call): the `token_stats` closing
//      `  }` becomes `  },` and exactly six lines follow it, the
//      `gate_outcomes` and `tool_calls` blocks. Pinned line for line on a tree
//      with no settings file, a legacy tree, and the m94e6f7 fixture. A
//      `tracking: {}` section is not used for this pin: the merge passes
//      `token_stats` through as written (AC-STE-715.21), so it would print no
//      `token_stats` block (review 8, m8-4).

import { afterAll, afterEach, describe, expect, test } from "bun:test";

// Amended by AC-STE-971.7 (decided by the release orchestrator, 2026-12-27): the door writes its stamp into every
// receipt, on purpose. The pin keeps everything else: exactly one `door`, holding exactly {sha256, version}, and the
// receipt with that `door` taken out equals the v3.0.0 literal byte for byte.
const DOOR_STAMP = /,"door":\{"version":(?:null|"[^"\\]*"),"sha256":"[0-9a-f]{64}"\}/g;
function withoutDoor(json: string): string {
  expect(json.match(DOOR_STAMP)?.length ?? 0).toBe(1);
  expect(Object.keys(JSON.parse(json).evidence.door).sort()).toEqual(["sha256", "version"]);
  return json.replace(DOOR_STAMP, "");
}
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import { runUpgradeStalenessProbe } from "../adapters/_shared/src/upgrade_staleness";
import { captureSettingsFor, makeCheckout, recordFor } from "./_m_7bc805_capture_fixture"; // Amended by AC-STE-775.3 (M_4daa6e): captureSettingsFor
import {
  GIT_ENV,
  PLUGIN_REL,
  PLUGIN_ROOT,
  SETTINGS_HEAD,
  atV300,
  cleanupTemps,
  makeTree,
  sentences,
  tempDir,
} from "./_m_7bc805_gate_outcome_fixture";
import { T0, bashUse, runLedgerHook, ledgerPayload, snapshot, toolResult, usageRecord, v300Plugin, writeSessionTranscript } from "./_m_7bc805_timeline_fixture";

const T = 120_000;
const SID = "00000000-0000-4000-8000-000000000713";
const SKILLS = ["gate-check", "tdd", "spec-review"] as const;

afterAll(cleanupTemps);

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

type Fixture = "none" | "m94e6f7" | "teammate";
const FIXTURES: readonly Fixture[] = ["none", "m94e6f7", "teammate"];

const M94E6F7_SETTINGS = `${SETTINGS_HEAD}tracking:\n  token_stats:\n    enabled: false\n`;
const TEAMMATE_SETTINGS = `${SETTINGS_HEAD}tracking:\n  tool_calls:\n    enabled: true\n`;

function fixtureTree(label: string, f: Fixture): string {
  const root = makeTree(label, f === "none" ? "none" : "absent");
  if (f !== "none") {
    mkdirSync(join(root, "specs"), { recursive: true });
    writeFileSync(join(root, "specs", "settings.yaml"), f === "m94e6f7" ? M94E6F7_SETTINGS : TEAMMATE_SETTINGS);
    spawnSync("git", ["commit", "-qam", "settings"], { cwd: root, env: { ...process.env, ...GIT_ENV } });
  }
  return root;
}

// ---------------------------------------------------------------------------
// Pinned v3.0.0 literals (normalised: <root>, <sid>, <receipt>, <digest>, <head>, <at>)
// ---------------------------------------------------------------------------

const RECEIPT_STDOUT_V300 = "dpt-receipt: <root>/.dpt/ledger/receipts/<sid>/<receipt> sha256:<digest>\n";
const RECEIPT_JSON_V300 = (skill: string): string =>
  `{"v":1,"kind":"gate","sessionId":"<sid>","root":"<root>","adapter":null,"container":null,"subject":"dev-process-toolkit:${skill}","decision":"ran","evidence":{"head":"<head>"},"createdAt":"<at>"}\n`;
const RECEIPT_FILES_V300 = [".dpt/.gitignore", ".dpt/ledger/receipts/<sid>/<receipt>"];

const GET_TRACKING_V300 = ["{", '  "token_stats": {', '    "enabled": false', "  }", "}", ""].join("\n");
const GET_TRACKING_NOW = [
  "{",
  '  "token_stats": {',
  '    "enabled": false',
  "  },",
  '  "gate_outcomes": {',
  '    "enabled": false',
  "  },",
  '  "tool_calls": {',
  '    "enabled": false',
  // Amended by AC-STE-774.1 (M_4daa6e): the review_findings block, off, follows tool_calls.
  "  },",
  '  "review_findings": {',
  '    "enabled": false',
  "  }",
  "}",
  "",
].join("\n");

/** The named difference 2, as a transformation of the v3.0.0 literal. */
function namedGetTrackingDifference(v300: string): string {
  const lines = v300.split("\n");
  // lines[3] is the closing `  }` of token_stats.
  if (lines[3] !== "  }") throw new Error("v3.0.0 literal changed shape");
  // Amended by AC-STE-774.1 (M_4daa6e): the review_findings block, off, is added after tool_calls.
  const added = ['  "gate_outcomes": {', '    "enabled": false', "  },", '  "tool_calls": {', '    "enabled": false', "  },", '  "review_findings": {', '    "enabled": false', "  }"];
  return [...lines.slice(0, 3), "  },", ...added, ...lines.slice(4)].join("\n");
}

function normalise(text: string, root: string, sid: string): string {
  return text
    .split(root)
    .join("<root>")
    .split(sid)
    .join("<sid>")
    .replace(/\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[0-9a-f]{8}\.json/g, "<receipt>")
    .replace(/sha256:[0-9a-f]{64}/g, "sha256:<digest>")
    .replace(/"head":"[0-9a-f]{40}"/g, '"head":"<head>"')
    .replace(/"createdAt":"[^"]+"/g, '"createdAt":"<at>"');
}

interface ReceiptRun {
  exitCode: number;
  stdout: string;
  stderr: string;
  files: Record<string, string>;
}

/** Run one receipt call from `pluginRoot` and return its normalised output and the files under `.dpt/`. */
function receiptRun(pluginRoot: string, root: string, skill: string): ReceiptRun {
  const p = spawnSync("bun", ["run", join(pluginRoot, "adapters", "_shared", "src", "gate_receipt.ts"), skill, root], {
    cwd: root,
    encoding: "utf-8",
    env: { ...(process.env as Record<string, string>), ...GIT_ENV, CLAUDE_CODE_SESSION_ID: SID },
  });
  const snap = snapshot(root);
  const files: Record<string, string> = {};
  for (const [k, v] of Object.entries(snap)) {
    if (k.startsWith(".dpt/") || k.startsWith(".claude/")) files[normalise(k, root, SID)] = normalise(v, root, SID);
  }
  return { exitCode: p.status ?? -1, stdout: normalise(p.stdout ?? "", root, SID), stderr: normalise(p.stderr ?? "", root, SID), files };
}

// ---------------------------------------------------------------------------
// Receipt calls
// ---------------------------------------------------------------------------

describe("AC-STE-717.13 receipt calls equal v3.0.0 on every fixture", () => {
  for (const f of FIXTURES) {
    for (const skill of SKILLS) {
      test(`${f}: the /${skill} receipt call's exit code, stdout, stderr and written files equal the v3.0.0 literal and the v3.0.0 run`, () => {
        const now = fixtureTree(`d-${f}-${skill}-now`, f);
        const then = fixtureTree(`d-${f}-${skill}-then`, f);
        const a = receiptRun(PLUGIN_ROOT, now, skill);
        const b = receiptRun(v300Plugin(), then, skill);
        // Pinned literal.
        expect({ code: a.exitCode, out: a.stdout, err: a.stderr }).toEqual({ code: 0, out: RECEIPT_STDOUT_V300, err: "" });
        expect(Object.keys(a.files).sort()).toEqual(RECEIPT_FILES_V300);
        expect(withoutDoor(a.files[".dpt/ledger/receipts/<sid>/<receipt>"] ?? "")).toBe(RECEIPT_JSON_V300(skill));
        // The v3.0.0 run on the twin.
        // Amended by AC-STE-971.7: the run equals the v3.0.0 run once its receipt's `door` is taken out.
        expect({ ...a, files: { ...a.files, [".dpt/ledger/receipts/<sid>/<receipt>"]: withoutDoor(a.files[".dpt/ledger/receipts/<sid>/<receipt>"] ?? "") } }).toEqual(b);
        expect(existsSync(join(now, ".claude", "settings.local.json"))).toBe(false);
      }, T);
    }
  }

  test("the pinned receipt literals are the v3.0.0 merge commit's own output (CONTROL against the extracted tree)", () => {
    const then = fixtureTree("d-control", "none");
    const b = receiptRun(v300Plugin(), then, "gate-check");
    expect(b.stdout).toBe(RECEIPT_STDOUT_V300);
    expect(b.files[".dpt/ledger/receipts/<sid>/<receipt>"]).toBe(RECEIPT_JSON_V300("gate-check"));
  }, T);
});

// ---------------------------------------------------------------------------
// session-token-ledger.sh
// ---------------------------------------------------------------------------

describe("AC-STE-717.13 session-token-ledger.sh equals v3.0.0 on every fixture", () => {
  for (const f of FIXTURES) {
    // v3.0.0 refuses `tracking.tool_calls` as an unknown key, so the teammate's
    // baseline is AC-STE-716.21's: the same tree with the setting off, run today
    // (that off tree's own v3.0.0 equality is the m94e6f7 row).
    const baseline = f === "teammate" ? "the same tree with the setting off" : "the v3.0.0 run";
    test(`${f}: exit code, stdout, stderr and every written file equal ${baseline}; no timeline file`, () => {
      const now = fixtureTree(`l-${f}-now`, f);
      const then = fixtureTree(`l-${f}-then`, f === "teammate" ? "m94e6f7" : f);
      if (f === "teammate") writeFileSync(join(then, "specs", "settings.yaml"), SETTINGS_HEAD);
      const records = (root: string): string[] => [
        bashUse("toolu_L1", "ls", T0, { cwd: root }),
        toolResult("toolu_L1", T0 + 10, { isError: false }),
        usageRecord(T0 + 20, "dev-process-toolkit:tdd"),
      ];
      const cfg = recordFor(`l-${f}-rec`, now).cfg;
      const a = runLedgerHook(ledgerPayload(SID, writeSessionTranscript(tempDir("l-tr"), SID, records(now)), now), { cfg });
      const b = runLedgerHook(ledgerPayload(SID, writeSessionTranscript(tempDir("l-tr"), SID, records(then)), then), {
        cfg,
        pluginRoot: f === "teammate" ? PLUGIN_ROOT : v300Plugin(),
      });
      expect({ code: a.exitCode, out: a.stdout, err: normalise(a.stderr, now, SID) }).toEqual({
        code: b.exitCode,
        out: b.stdout,
        err: normalise(b.stderr, then, SID),
      });
      expect({ code: a.exitCode, out: a.stdout, err: a.stderr }).toEqual({ code: 0, out: "", err: "" });
      const sa = snapshot(now);
      const sb = snapshot(then);
      expect(Object.keys(sa).sort()).toEqual(Object.keys(sb).sort());
      for (const k of Object.keys(sa)) if (!(f === "teammate" && k === "specs/settings.yaml")) expect({ k, same: normalise(sa[k]!, now, SID) === normalise(sb[k]!, then, SID) }).toEqual({ k, same: true });
      expect(existsSync(join(now, ".dpt", "ledger", "tool-calls"))).toBe(false);
      expect(Object.keys(sa).some((k) => k.endsWith(".timeline.json"))).toBe(false);
      expect(existsSync(join(now, ".claude", "settings.local.json"))).toBe(false);
    }, T);
  }
});

// ---------------------------------------------------------------------------
// Named difference 2 — `project_settings.ts get tracking`
// ---------------------------------------------------------------------------

function getTracking(pluginRoot: string, root: string): { exitCode: number; stdout: string; stderr: string } {
  const p = spawnSync("bun", ["run", join(pluginRoot, "adapters", "_shared", "src", "project_settings.ts"), "get", "tracking", root], {
    cwd: root,
    encoding: "utf-8",
  });
  return { exitCode: p.status ?? -1, stdout: p.stdout ?? "", stderr: p.stderr ?? "" };
}

describe("AC-STE-717.13 named difference: project_settings.ts get tracking", () => {
  const trees: Record<string, () => string> = {
    "no settings file": () => makeTree("g-none", "none"),
    legacy: () => makeTree("g-legacy", "legacy"),
    "token_stats: { enabled: false }, no new key": () => fixtureTree("g-m94", "m94e6f7"),
  };
  for (const [name, make] of Object.entries(trees)) {
    test(`${name}: v3.0.0 prints its literal; today prints the literal with the named difference, line for line`, () => {
      const root = make();
      const then = getTracking(v300Plugin(), root);
      const now = getTracking(PLUGIN_ROOT, root);
      expect({ code: then.exitCode, out: then.stdout, err: then.stderr }).toEqual({ code: 0, out: GET_TRACKING_V300, err: "" });
      expect({ code: now.exitCode, out: now.stdout, err: now.stderr }).toEqual({ code: 0, out: GET_TRACKING_NOW, err: "" });
      expect(namedGetTrackingDifference(then.stdout)).toBe(now.stdout);
      // Exactly: one changed line, six added lines.
      // Amended by AC-STE-774.1 (M_4daa6e): nine added lines (the review_findings block adds three).
      const a = then.stdout.split("\n");
      const b = now.stdout.split("\n");
      expect(b.length - a.length).toBe(9);
      expect([a[3], b[3]]).toEqual(["  }", "  },"]);
    }, T);
  }

  test("no skill calls `project_settings.ts get` by default (the difference costs no tool call)", () => {
    for (const skill of SKILLS) {
      const text = readFileSync(join(PLUGIN_ROOT, "skills", skill, "SKILL.md"), "utf-8");
      expect({ skill, calls: /project_settings\.ts"?\s+get\b/.test(text) }).toEqual({ skill, calls: false });
    }
  });
});

// ---------------------------------------------------------------------------
// Named difference 1 — the teammate probe #69 row
// ---------------------------------------------------------------------------

function verdict(r: { notes: string[]; violations: unknown[] }): string {
  if (r.violations.length > 0) return "GATE FAILED";
  return r.notes.length > 0 ? "GATE PASSED WITH NOTES" : "GATE PASSED";
}

describe("AC-STE-717.13 named difference: the teammate's capture-registration row", () => {
  const saved = process.env.CLAUDE_CONFIG_DIR;
  afterEach(() => {
    if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = saved;
  });

  test("teammate: probe #69 adds exactly one warn-only `capture-registration` row and the GATE PASSED WITH NOTES verdict line; every other row equals the off fixture", async () => {
    // Amended by AC-STE-775.3 (M_4daa6e): both checkouts declare retro.priority (a current 3.6.0 tree), so the
    // off fixture stays clean and the capture-registration row is the only difference.
    const current = (state: "on" | "absent") => ({ files: { "specs/settings.yaml": captureSettingsFor(state)! + "retro:\n  priority: [waste, tokens, time]\n" } });
    const teammate = makeCheckout("dn-mate", "on", current("on"));
    const off = makeCheckout("dn-off", "absent", current("absent"));
    process.env.CLAUDE_CONFIG_DIR = recordFor("dn-mate-rec", teammate).cfg;
    const on = await runUpgradeStalenessProbe(teammate);
    const base = await runUpgradeStalenessProbe(off);
    expect(on.rows.filter((r) => r.startsWith("capture-registration (")).length).toBe(1);
    expect(on.rows.filter((r) => !r.startsWith("capture-registration ("))).toEqual(base.rows);
    expect(on.violations).toEqual([]);
    expect(verdict(on)).toBe("GATE PASSED WITH NOTES");
    expect(verdict(base)).toBe("GATE PASSED");
    expect(existsSync(join(teammate, ".claude", "settings.local.json"))).toBe(false);
  }, T);
});

// ---------------------------------------------------------------------------
// hooks.json, and the modelled tool-call rows of AC-STE-715.15
// ---------------------------------------------------------------------------

/** The hook entry without `onFailure: "block"`, for the pre-tracker-write-gate entry only. */
function withoutTrackerOnFailure<T extends { command?: string }>(h: T): T {
  const { onFailure, ...rest } = h as T & { onFailure?: unknown };
  return onFailure === "block" && (h.command ?? "").endsWith("/pre-tracker-write-gate.sh") ? (rest as unknown as T) : h;
}

/**
 * Amended by AC-STE-810.4 (M_c46877): hooks.json with the `run-start-snapshot`
 * entries (PreToolUse `Skill`, UserPromptSubmit) removed, and any group that
 * removal leaves empty dropped — parsed, so the comparison is on structure.
 */
function withoutRunStart(raw: string): unknown {
  // Amended by AC-STE-865.7 and AC-STE-866.1 (M_b054b1): the tracker-write matcher's exact v2 and execute names are taken out.
  // Amended by AC-STE-967.18 (M_498ac7): Linear's renamed write names and the branch for any linear server are taken out, exactly as spelled.
  const text = raw
    .replace(
      "|save_document|CreateIssue|UpdateIssue|BulkUpdateIssue|DeleteIssue|RestoreIssue|CreateProjectMilestone|UpdateProjectMilestone|DeleteProjectMilestone|CreateIssueLabel|UpdateIssueLabel|RetireIssueLabel|RestoreIssueLabel|MergeIssueLabels|DeleteIssueLabel|PostComment|ResolveComment|CreateAttachmentFromUpload|CreateProjectLabel|UpdateProjectLabel|RetireProjectLabel|RestoreProjectLabel|MergeProjectLabels|DeleteProjectLabel|CreateProject|UpdateProject|DeleteProject|RestoreProject|CreateProjectSlackChannel|CreateDocument|UpdateDocument|DeleteDocument|RestoreDocument|ShareDocument|CreateProjectUpdate|UpdateProjectUpdate|DeleteProjectUpdate|EditComment|DeleteComment|UpdateAttachment|DeleteAttachment|UpdateTeam|CreateAutomation|EditAutomation|UpdateAutomation|RunAutomation|executeRead|executeWrite|executeDestructive)$|^mcp__.*[Ll][Ii][Nn][Ee][Aa][Rr].*__.+$",
      "|save_document|executeRead|executeWrite|executeDestructive)$",
    )
    .replace("|addCommentToJiraIssue|addOrEditJiraIssueComment|", "|addCommentToJiraIssue|")
    .replace("|addWorklogToJiraIssue|addOrEditJiraIssueWorklog|createIssueLink|createJiraIssueLink|", "|addWorklogToJiraIssue|createIssueLink|")
    .replace("|addTeamworkGraphContext|addGraphContext|", "|addTeamworkGraphContext|")
    .replace("|save_document|executeRead|executeWrite|executeDestructive)$", "|save_document)$");
  const json = JSON.parse(text) as { hooks: Record<string, Array<{ matcher?: string; hooks: Array<{ command?: string }> }>> };
  for (const [ev, groups] of Object.entries(json.hooks)) {
    json.hooks[ev] = groups
      // Amended by AC-STE-916.2 (M_c11bba): the pre-fork-git-guard entry is taken out too.
      .map((g) => ({ ...g, hooks: g.hooks.filter((h) => !(h.command ?? "").endsWith("/run-start-snapshot.sh") && !(h.command ?? "").endsWith("/pre-fork-git-guard.sh")) }))
      // Amended by AC-STE-982.4 (M_fa0afa): `onFailure: "block"` is taken out of the pre-tracker-write-gate entry, and of no other.
      .map((g) => ({ ...g, hooks: g.hooks.map(withoutTrackerOnFailure) }))
      .filter((g) => g.hooks.length > 0);
  }
  return json;
}

describe("AC-STE-717.13 hooks.json and modelled tool calls", () => {
  // Amended by AC-STE-810.4 (M_c46877): STE-810 adds the run-start hook; every other entry still equals v3.0.0.
  test("hooks/hooks.json equals v3.0.0 apart from the STE-810 run-start entries", () => {
    expect(withoutRunStart(readFileSync(join(PLUGIN_ROOT, "hooks", "hooks.json"), "utf-8"))).toEqual(
      withoutRunStart(atV300(`${PLUGIN_REL}/hooks/hooks.json`)),
    );
  });

  // The AC-STE-715.15 modeller, re-run on the finished milestone.
  const GUARDED = [
    { module: "gate_receipt.ts", verb: "outcome", condition: "outcome: on" },
    // Amended by AC-STE-724.22 (M_fd9a03): the reuse front door is guarded by reuse: on.
    { module: "gate_reuse.ts", verb: "run", condition: "reuse: on" },
    // Amended by AC-STE-774.4 (M_4daa6e): the review-findings record call is guarded by review_findings: on.
    { module: "review_findings_receipt.ts", verb: "record", condition: "review_findings: on" },
    // Amended by STE-980 (M_be0bd0): the two calls about the best-practices documents are guarded by best_practices: on.
    { module: "tdd_documents.ts", verb: "prompt", condition: "best_practices: on" },
    { module: "tdd_documents.ts", verb: "report", condition: "best_practices: on" },
  ];
  const SWITCH_LINE_RE = /`([a-z_]+: on)`/g;
  const BUN_RUN_RE = /bun run\s+"?([^\s"`]+?\.ts)"?(?:[ \t]+([a-z][a-z0-9-]*)(?=[\s"`]|$))?/gm;
  const V300_CALLS: Record<string, readonly string[]> = {
    "gate-check": [
      "gate_receipt.ts gate-check",
      "capture_skip_baseline.ts",
      "task_tracking_workspace_binding_present.ts",
      "tracker_local_reconciliation_drift.ts",
      "check_marker_runtime.ts",
      "video_commit_nudge.ts",
    ],
    tdd: ["gate_receipt.ts tdd"],
    "spec-review": ["gate_receipt.ts spec-review"],
  };
  // Amended by AC-STE-786.2 (M_870603): /gate-check probe #49 now names the Jira listing-query
  // call before the drift call; today's lists are v3.0.0's plus exactly that one call.
  const NOW_CALLS: Record<string, readonly string[]> = {
    ...V300_CALLS,
    "gate-check": V300_CALLS["gate-check"]!.flatMap((k) =>
      k === "tracker_local_reconciliation_drift.ts" ? ["tracker_listing_query.ts jira", k] : [k],
    ),
    // Amended by AC-STE-939.9 (M_f406bd): /tdd runs its stranded-plant check through the
    // defect_check.ts helper — the start-of-run sweep, the after-every-implementer sweep, and the
    // `clean` an operator may choose on exit 4 — so today's /tdd list is v3.0.0's plus exactly those three.
    tdd: [...V300_CALLS.tdd!, "defect_check.ts sweep", "defect_check.ts sweep", "defect_check.ts clean"],
  };
  function modelRun(text: string, receiptStdout: string): string[] {
    const printed = new Set(receiptStdout.split("\n"));
    const issued: string[] = [];
    for (const s of sentences(text)) {
      for (const m of s.matchAll(BUN_RUN_RE)) {
        const module = basename(m[1]!);
        const verb = m[2];
        const row = GUARDED.find((r) => r.module === module && r.verb === verb);
        const named = [...s.matchAll(SWITCH_LINE_RE)].map((x) => x[1]!);
        if (row !== undefined && named.includes(row.condition) && !printed.has(row.condition)) continue;
        issued.push(verb ? `${module} ${verb}` : module);
      }
    }
    return issued;
  }

  // Amended by AC-STE-939.9 (M_f406bd). Negative control: one more helper call in /tdd's text is
  // a call the pin does not admit, so the admitted list cannot quietly grow.
  test("NEGATIVE CONTROL: an extra defect_check.ts call in /tdd's text breaks the admitted list", () => {
    const text = readFileSync(join(PLUGIN_ROOT, "skills", "tdd", "SKILL.md"), "utf-8");
    const extra = `${text}\nThen run \`bun run "\${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/defect_check.ts" sweep\` once more.\n`;
    expect(modelRun(extra, "")).not.toEqual([...NOW_CALLS.tdd!]);
    expect(modelRun(text, "")).toEqual([...NOW_CALLS.tdd!]);
  });

  test("CONTROL: the modeller reproduces each v3.0.0 list from the v3.0.0 SKILL.md bytes", () => {
    for (const skill of SKILLS) {
      expect({ skill, calls: modelRun(atV300(`${PLUGIN_REL}/skills/${skill}/SKILL.md`), "") }).toEqual({ skill, calls: [...V300_CALLS[skill]!] });
    }
  });

  for (const f of FIXTURES) {
    test(`${f}: every switch off, /gate-check, /tdd and /spec-review issue exactly their v3.0.0 tool calls`, () => {
      for (const skill of SKILLS) {
        const root = fixtureTree(`m-${f}-${skill}`, f);
        const stdout = spawnSync("bun", ["run", join(PLUGIN_ROOT, "adapters", "_shared", "src", "gate_receipt.ts"), skill, root], {
          cwd: root,
          encoding: "utf-8",
          env: { ...(process.env as Record<string, string>), ...GIT_ENV, CLAUDE_CODE_SESSION_ID: SID },
        }).stdout;
        const text = readFileSync(join(PLUGIN_ROOT, "skills", skill, "SKILL.md"), "utf-8");
        // Amended by AC-STE-786.2 (M_870603): today's list, the v3.0.0 one plus the admitted call.
        expect({ skill, calls: modelRun(text, stdout ?? "") }).toEqual({ skill, calls: [...NOW_CALLS[skill]!] });
      }
    }, T);
  }
});

// ---------------------------------------------------------------------------
// One byte of a pinned literal
// ---------------------------------------------------------------------------

describe("AC-STE-717.13 every pinned literal is load-bearing", () => {
  test("editing one pinned literal by one byte turns the comparison red", () => {
    const root = fixtureTree("byte", "none");
    const a = receiptRun(PLUGIN_ROOT, root, "gate-check");
    const getNow = getTracking(PLUGIN_ROOT, makeTree("byte-get", "none")).stdout;
    const pins: Array<[string, string]> = [
      [RECEIPT_STDOUT_V300, a.stdout],
      [RECEIPT_JSON_V300("gate-check"), withoutDoor(a.files[".dpt/ledger/receipts/<sid>/<receipt>"] ?? "")],
      [GET_TRACKING_NOW, getNow],
      [GET_TRACKING_V300, getTracking(v300Plugin(), makeTree("byte-get-v300", "none")).stdout],
    ];
    for (const [literal, actual] of pins) {
      expect(actual).toBe(literal);
      const i = Math.floor(literal.length / 2);
      const flipped = literal.slice(0, i) + (literal[i] === "x" ? "y" : "x") + literal.slice(i + 1);
      expect(flipped.length).toBe(literal.length);
      expect(actual === flipped).toBe(false);
    }
  }, T);
});

// AC-STE-982.4 — the amendment is as narrow as the field: any other `onFailure` still shows.
describe("AC-STE-982.4 the onFailure amendment of withoutRunStart", () => {
  const entry = (name: string, onFailure?: string) =>
    JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ type: "command", command: `x/${name}.sh`, ...(onFailure ? { onFailure } : {}) }] }] } });
  const same = (name: string, onFailure: string): boolean =>
    JSON.stringify(withoutRunStart(entry(name, onFailure))) === JSON.stringify(withoutRunStart(entry(name)));

  test("block on the tracker gate is taken out; another value or another entry is not", () => {
    expect({
      tracker: same("pre-tracker-write-gate", "block"),
      otherValue: same("pre-tracker-write-gate", "allow"),
      otherEntry: same("pre-commit-gate-check", "block"),
    }).toEqual({ tracker: true, otherValue: false, otherEntry: false });
  });
});
