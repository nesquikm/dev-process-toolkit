// STE-905 — the `set` refusal recognises real keys under delegated settings and list entries.
//
// The `set` verb writes one key and refuses every other. For a REAL settings key its
// Remedy adds "Hand-editing `<K>` in specs/settings.yaml is supported."; a typo, a list
// element or a key below a scalar value gets no such sentence. Before this FR the
// recogniser walked `settingsKeyOrder` alone, so keys under `video.config`,
// `video.style`, `task_tracking.status_vocabulary.roles` and list entries
// (`release.files.0.path`) were wrongly treated as typos.
//
// AC.1–AC.4 are CLI rows on a synthetic settings-file tree; AC.5 and AC.7 pin frozen
// literals captured from the pre-change commit a96eb3da; AC.6 is a source scan plus
// table-parity rows; AC.8 is a doc row. AC.9 (full suite) needs no test of its own.

import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

import { settingsKeyOrder } from "../adapters/_shared/src/project_settings";
import * as videoConfig from "../adapters/_shared/src/video/config";
import * as videoStyle from "../adapters/_shared/src/video/style";

const pluginRoot = join(import.meta.dir, "..");
const PS_PATH = join(pluginRoot, "adapters", "_shared", "src", "project_settings.ts");

// ---------------------------------------------------------------------------
// CLI harness — one synthetic settings-file tree, one spawn per key (memoised).
// ---------------------------------------------------------------------------

const ROOTS: string[] = [];
afterAll(() => {
  for (const r of ROOTS.splice(0)) rmSync(r, { recursive: true, force: true });
});

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "ste905-"));
  ROOTS.push(root);
  for (const [rel, body] of Object.entries(files)) {
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, body);
  }
  return root;
}

function snapshot(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else out[relative(root, p)] = readFileSync(p, "latin1");
    }
  };
  walk(root);
  return out;
}

const SETTINGS_FIXTURE = {
  "CLAUDE.md": "# Synthetic Project\n\n## Project Settings\n\nsee specs/settings.yaml\n",
  "specs/settings.yaml":
    'schema_version: 1\nmin_dpt_version: "3.0.0"\ntask_tracking: {"mode":"none"}\nverification:\n  verify_skill: synthetic-drive\n',
};

interface SetRun {
  code: number;
  stdout: string;
  stderr: string;
  treeUnchanged: boolean;
}

const runs = new Map<string, SetRun>();
let sharedRoot: string | undefined;

function runSet(key: string): SetRun {
  const cached = runs.get(key);
  if (cached) return cached;
  sharedRoot ??= tree(SETTINGS_FIXTURE);
  const before = snapshot(sharedRoot);
  const r = Bun.spawnSync([process.execPath, "run", PS_PATH, "set", key, "v", sharedRoot], { cwd: pluginRoot });
  const after = snapshot(sharedRoot);
  const run: SetRun = {
    code: r.exitCode ?? -1,
    stdout: r.stdout.toString(),
    stderr: r.stderr.toString(),
    treeUnchanged: JSON.stringify(after) === JSON.stringify(before),
  };
  runs.set(key, run);
  return run;
}

function remedyOf(run: SetRun): string | undefined {
  return run.stderr.split("\n").find((l) => l.startsWith("Remedy: "));
}

const REMEDY_PREFIX =
  "Remedy: set one of: verification.verify_skill; edit specs/settings.yaml by hand for any other key.";
const handEditNote = (key: string): string => ` Hand-editing \`${key}\` in specs/settings.yaml is supported.`;

// ===========================================================================
// AC-STE-905.1 — real keys under delegated settings and list entries get the note
// ===========================================================================

const AC1_KEYS = [
  "video.config.tts",
  "video.config.tts.voice",
  "video.config.tts.model",
  "video.config.recorder",
  "video.config.recorder.kind",
  "video.config.recorder.device",
  "video.config.recorder.command",
  "video.config.music.source",
  "video.config.music.file",
  "video.style.humor",
  "video.style.banned_effects",
  "video.style.pacing.words_per_minute",
  "video.style.captions.position",
  "video.style.music.prompt",
  "video.style.narration.tone",
  "video.style.layout.viewport.width",
  "video.style.loudness.target_lufs",
  "task_tracking.status_vocabulary.roles.done",
  "task_tracking.status_vocabulary.roles.in_review",
  "release.files.0.path",
  "release.files.3.kind",
  "verification.test_commands.0.stack",
  "verification.test_commands.0.command",
  "release.files[0].path",
  "verification.test_commands[0].stack",
];

describe("AC-STE-905.1 — the Remedy ends in the hand-edit note for a real nested key", () => {
  for (const key of AC1_KEYS) {
    test(`set ${key} → Remedy ends in the hand-edit note`, () => {
      expect(remedyOf(runSet(key))).toBe(REMEDY_PREFIX + handEditNote(key));
    });
  }
});

// ===========================================================================
// AC-STE-905.2 — typos, list elements and keys below a value get no note
// ===========================================================================

const AC2_KEYS = [
  "task_tracking.modee",
  "release.filez",
  "video.configg",
  "video.config.ttss",
  "video.config.tts.voise",
  "video.config.tts.voice.x",
  "video.config.recorder.kindd",
  "video.config.recorder.command.0",
  "video.config.constructor",
  "video.style.humour",
  "video.style.toString",
  "video.style.layout.viewport.depth",
  "video.style.humor.extra",
  "video.style.banned_effects.0",
  "task_tracking.status_vocabulary.roles.finished",
  "task_tracking.status_vocabulary.statuses.0",
  "task_tracking.linear.default_labels.0",
  "retro.priority.0",
  "release.files.x.path",
  "release.files.-1.path",
  "release.files.0.paht",
  "release.files.0",
  "release.files[0]",
  "verification.test_commands.0",
  "verification.test_commands.0.cmd",
  "verification.run_cmd.x",
  "task_tracking.linear.0.team",
  "release.mode[0]",
  "release.files.00.path",
  "release.files[007].path",
];

describe("AC-STE-905.2 — the Remedy carries no hand-edit note for a key that is not real", () => {
  for (const key of AC2_KEYS) {
    test(`set ${key} → Remedy is the bare pinned text, no Hand-editing`, () => {
      expect(remedyOf(runSet(key))).toBe(REMEDY_PREFIX);
    });
  }
});

// ===========================================================================
// AC-STE-905.3 — keys the old walk already knew keep the note
// ===========================================================================

const AC3_KEYS = [
  "verification.run_cmd",
  "release.mode",
  "release.files",
  "verification.test_commands",
  "video.config",
  "video.style",
  "task_tracking.status_vocabulary.roles",
  "task_tracking.linear.default_labels",
  "tracking.token_stats.enabled",
];

describe("AC-STE-905.3 — keys the loader table already names still get the note", () => {
  for (const key of AC3_KEYS) {
    test(`set ${key} → Remedy ends in the hand-edit note`, () => {
      expect(remedyOf(runSet(key))).toBe(REMEDY_PREFIX + handEditNote(key));
    });
  }
});

// ===========================================================================
// AC-STE-905.4 — the refusal shape is unchanged on every row
// ===========================================================================

describe("AC-STE-905.4 — every row refuses in the pinned NFR-10 shape and writes nothing", () => {
  for (const key of [...AC1_KEYS, ...AC2_KEYS, ...AC3_KEYS]) {
    describe(`set ${key}`, () => {
      test("exit code is 1", () => {
        expect(runSet(key).code).toBe(1);
      });
      test("stdout is empty", () => {
        expect(runSet(key).stdout).toBe("");
      });
      test("the tree is byte-identical before and after", () => {
        expect(runSet(key).treeUnchanged).toBe(true);
      });
      test("stderr line 1 is the pinned Refusing line", () => {
        expect(runSet(key).stderr.split("\n")[0]).toBe(`Refusing: \`${key}\` is not a key the set verb writes`);
      });
      test("the last stderr line is the Context line", () => {
        const lines = runSet(key).stderr.trimEnd().split("\n");
        expect(lines[lines.length - 1]).toBe(`Context: key=${key}`);
      });
      test("the Remedy starts with the pinned text", () => {
        expect(remedyOf(runSet(key)) ?? "(no Remedy line)").toStartWith(REMEDY_PREFIX);
      });
      test("stderr carries no stack trace, TypeError or `at ` frame", () => {
        const stderr = runSet(key).stderr;
        expect(stderr).not.toMatch(/TypeError/);
        expect(stderr).not.toMatch(/^\s*at\s/m);
        expect(stderr).not.toMatch(/\.ts:\d+:\d+/);
      });
    });
  }
});

// ===========================================================================
// AC-STE-905.5 — settingsKeyOrder is unchanged: frozen literals from a96eb3da
// ===========================================================================

// Captured by running a96eb3da's project_settings.ts (from `git archive a96eb3da`).
// Exception: "" and "branching" carry the STE-900 `branching` section, which postdates
// a96eb3da and lands in the same milestone; every other path is a96eb3da's output verbatim.
const FROZEN_KEY_ORDER: Record<string, readonly string[]> = {
  "": [
    "schema_version",
    "min_dpt_version",
    "task_tracking",
    "verification",
    "docs",
    "orchestration",
    "tracking",
    "close_out",
    "retro",
    "doc_review", // Amended by AC-STE-935.25 (M_0351b8): the doc_review section joins TOP_KEYS after retro.
    "release",
    "video",
    "branching",
    "optimizations",
  ],
  task_tracking: [
    "mode",
    "mcp_server",
    "jira_ac_field",
    "branch_template",
    "milestone_scan_fetch",
    "secondary_tracker",
    "linear",
    "jira",
    "status_vocabulary",
  ],
  "task_tracking.linear": [
    "team",
    "project",
    "default_labels",
    "repo_tag",
    "min_dpt_version",
    "linear_bug_label",
    "jira_bug_issue_type",
    "jira_issue_type",
  ],
  "task_tracking.jira": [
    "team",
    "project",
    "default_labels",
    "repo_tag",
    "min_dpt_version",
    "linear_bug_label",
    "jira_bug_issue_type",
    "jira_issue_type",
    "site",
    "cloud_id",
    "jira_bug_type_standard",
  ],
  "task_tracking.status_vocabulary": ["tracker_key", "statuses", "roles"],
  verification: ["verify_skill", "verify_mode", "run_cmd", "e2e_cmd", "test_commands"],
  "verification.test_commands[]": ["stack", "command"],
  docs: ["user_facing_mode", "packages_mode", "changelog_ci_owned", "changelog_unversioned"],
  orchestration: ["default_effort", "merge_policy"],
  tracking: ["token_stats", "gate_outcomes", "tool_calls", "review_findings"],
  "tracking.token_stats": ["enabled"],
  "tracking.gate_outcomes": ["enabled"],
  "tracking.tool_calls": ["enabled"],
  "tracking.review_findings": ["enabled"],
  close_out: ["upgrade_offer"],
  "close_out.upgrade_offer": ["enabled"],
  retro: ["enabled", "priority"],
  doc_review: ["enabled"], // Amended by AC-STE-935.25 (M_0351b8): the doc_review section's closed set.
  release: ["mode", "files"],
  "release.files[]": ["path", "kind", "field", "pattern", "replace", "optional"],
  video: ["config", "style"],
  branching: ["trunk_ok_types"],
  optimizations: ["gate_commands"],
  // Delegated / list paths: settingsKeyOrder returns [] for them, and keeps doing so —
  // the recogniser's own child-key lookup supplies their keys, not the loader table.
  "video.config": [],
  "video.style": [],
  "task_tracking.status_vocabulary.roles": [],
  "release.files": [],
  "verification.test_commands": [],
};

describe("AC-STE-905.5 — settingsKeyOrder returns its frozen a96eb3da output", () => {
  for (const [path, expected] of Object.entries(FROZEN_KEY_ORDER)) {
    test(`settingsKeyOrder(${JSON.stringify(path)})`, () => {
      expect([...settingsKeyOrder(path)]).toEqual([...expected]);
    });
  }
});

// ===========================================================================
// AC-STE-905.6 — the video parsers read their closed sets from exported tables
// ===========================================================================

const configSrcPath = join(pluginRoot, "adapters", "_shared", "src", "video", "config.ts");
const styleSrcPath = join(pluginRoot, "adapters", "_shared", "src", "video", "style.ts");
const INLINE_ALLOWED_LIST = /rejectUnknownKeys\([^)]*\[\s*"/;

type KeyTable = Record<string, readonly string[]>;
const configTable = (videoConfig as Record<string, unknown>).VIDEO_CONFIG_ACCEPTED_KEYS as KeyTable | undefined;
const styleTable = (videoStyle as Record<string, unknown>).VIDEO_STYLE_ACCEPTED_KEYS as KeyTable | undefined;

/** Every map's key list in a nested object, by dotted path ("root" for the top). */
function keyTree(obj: Record<string, unknown>, prefix = ""): KeyTable {
  const out: KeyTable = { [prefix === "" ? "root" : prefix]: Object.keys(obj) };
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === "object" && v !== null && !Array.isArray(v)) {
      Object.assign(out, keyTree(v as Record<string, unknown>, prefix === "" ? k : `${prefix}.${k}`));
    }
  }
  return out;
}

describe("AC-STE-905.6 — VIDEO_CONFIG_ACCEPTED_KEYS", () => {
  test("is exported with rows root, tts, recorder, music", () => {
    expect(Object.keys(configTable ?? {}).sort()).toEqual(["music", "recorder", "root", "tts"]);
  });
  test("root row is tts, recorder, music", () => {
    expect([...(configTable?.root ?? [])]).toEqual(["tts", "recorder", "music"]);
  });
  test("tts row is provider, voice, model", () => {
    expect([...(configTable?.tts ?? [])]).toEqual(["provider", "voice", "model"]);
  });
  test("recorder row is kind plus the de-duplicated per-kind union, in declaration order", () => {
    // RECORDER_KIND_KEYS at a96eb3da: web [], ios-sim [device], android-emu [device], footage [], command [command].
    expect([...(configTable?.recorder ?? [])]).toEqual(["kind", "device", "command"]);
  });
  test("music row is the kind-blind union source, file", () => {
    expect([...(configTable?.music ?? [])]).toEqual(["source", "file"]);
  });
});

describe("AC-STE-905.6 — VIDEO_STYLE_ACCEPTED_KEYS", () => {
  test("is exported with rows root, pacing, captions, music, narration, layout, layout.viewport, loudness", () => {
    expect(Object.keys(styleTable ?? {}).sort()).toEqual(
      ["captions", "layout", "layout.viewport", "loudness", "music", "narration", "pacing", "root"],
    );
  });
  test("its key tree equals the key tree of VIDEO_STYLE_DEFAULTS", () => {
    const defaultsTree = keyTree(videoStyle.VIDEO_STYLE_DEFAULTS as unknown as Record<string, unknown>);
    const table = Object.fromEntries(Object.entries(styleTable ?? {}).map(([k, v]) => [k, [...v]]));
    expect(table).toEqual(defaultsTree as Record<string, string[]>);
  });
});

describe("AC-STE-905.6 — no inline allowed-key list is left in the video parsers", () => {
  test("video/config.ts has no rejectUnknownKeys(..., [\"...\"]) call", () => {
    expect(readFileSync(configSrcPath, "utf8")).not.toMatch(INLINE_ALLOWED_LIST);
  });
  test("video/style.ts has no rejectUnknownKeys(..., [\"...\"]) call", () => {
    expect(readFileSync(styleSrcPath, "utf8")).not.toMatch(INLINE_ALLOWED_LIST);
  });
  test("the set recogniser reads VIDEO_CONFIG_ACCEPTED_KEYS and VIDEO_STYLE_ACCEPTED_KEYS", () => {
    const src = readFileSync(PS_PATH, "utf8");
    expect(src).toMatch(/\bVIDEO_CONFIG_ACCEPTED_KEYS\b/);
    expect(src).toMatch(/\bVIDEO_STYLE_ACCEPTED_KEYS\b/);
  });
});

// ===========================================================================
// AC-STE-905.7 — the parsers' `allowed keys here:` lists are byte-identical to a96eb3da
// ===========================================================================

// Remedy lines captured by running a96eb3da's parsers on these exact fixtures.
const TTS = "tts: {provider: google, voice: v}\n";
const REC = "recorder: {kind: web}\n";
const MUS = "music: {source: none}\n";

const CONFIG_ROWS: Array<[string, string, string]> = [
  ["root", `zz_unknown: 1\n${TTS}${REC}${MUS}`, "Remedy: remove `zz_unknown`; allowed keys here: tts, recorder, music."],
  ["tts", `tts: {provider: google, voice: v, zz_unknown: 1}\n${REC}${MUS}`, "Remedy: remove `tts.zz_unknown`; allowed keys here: provider, voice, model."],
  ["recorder (web)", `${TTS}recorder: {kind: web, zz_unknown: 1}\n${MUS}`, "Remedy: remove `recorder.zz_unknown`; allowed keys here: kind."],
  ["recorder (footage)", `${TTS}recorder: {kind: footage, zz_unknown: 1}\n${MUS}`, "Remedy: remove `recorder.zz_unknown`; allowed keys here: kind."],
  ["recorder (ios-sim)", `${TTS}recorder: {kind: ios-sim, zz_unknown: 1}\n${MUS}`, "Remedy: remove `recorder.zz_unknown`; allowed keys here: kind, device."],
  ["recorder (android-emu)", `${TTS}recorder: {kind: android-emu, zz_unknown: 1}\n${MUS}`, "Remedy: remove `recorder.zz_unknown`; allowed keys here: kind, device."],
  ["recorder (command)", `${TTS}recorder: {kind: command, command: [bash, r.sh], zz_unknown: 1}\n${MUS}`, "Remedy: remove `recorder.zz_unknown`; allowed keys here: kind, command."],
  ["music (file)", `${TTS}${REC}music: {source: file, file: a.mp3, zz_unknown: 1}\n`, "Remedy: remove `music.zz_unknown`; allowed keys here: source, file."],
  ["music (none)", `${TTS}${REC}music: {source: none, zz_unknown: 1}\n`, "Remedy: remove `music.zz_unknown`; allowed keys here: source."],
  ["music (elevenlabs)", `${TTS}${REC}music: {source: elevenlabs, zz_unknown: 1}\n`, "Remedy: remove `music.zz_unknown`; allowed keys here: source."],
];

const STYLE_ROWS: Array<[string, string, string]> = [
  ["root", "zz_unknown: 1\n", "Remedy: remove `zz_unknown`; allowed keys here: pacing, captions, music, narration, banned_effects, humor, layout, loudness."],
  ["pacing", "pacing: {zz_unknown: 1}\n", "Remedy: remove `pacing.zz_unknown`; allowed keys here: words_per_minute."],
  ["captions", "captions: {zz_unknown: 1}\n", "Remedy: remove `captions.zz_unknown`; allowed keys here: enabled, position."],
  ["music", "music: {zz_unknown: 1}\n", "Remedy: remove `music.zz_unknown`; allowed keys here: level_db, prompt."],
  ["narration", "narration: {zz_unknown: 1}\n", "Remedy: remove `narration.zz_unknown`; allowed keys here: tone."],
  ["layout", "layout: {zz_unknown: 1}\n", "Remedy: remove `layout.zz_unknown`; allowed keys here: viewport."],
  ["layout.viewport", "layout: {viewport: {zz_unknown: 1}}\n", "Remedy: remove `layout.viewport.zz_unknown`; allowed keys here: width, height."],
  ["loudness", "loudness: {zz_unknown: 1}\n", "Remedy: remove `loudness.zz_unknown`; allowed keys here: target_lufs."],
];

function remedyOfThrow(fn: () => unknown): string {
  let message = "(did not throw)";
  try {
    fn();
  } catch (e) {
    message = (e as Error).message;
  }
  return message.split("\n").find((l) => l.startsWith("Remedy: ")) ?? message;
}

describe("AC-STE-905.7 — parseVideoConfig refuses a planted unknown key with the a96eb3da list", () => {
  for (const [row, yaml, expected] of CONFIG_ROWS) {
    test(`row ${row}`, () => {
      expect(remedyOfThrow(() => videoConfig.parseVideoConfig(yaml))).toBe(expected);
    });
  }
});

describe("AC-STE-905.7 — parseVideoStyle refuses a planted unknown key with the a96eb3da list", () => {
  for (const [row, yaml, expected] of STYLE_ROWS) {
    test(`row ${row}`, () => {
      expect(remedyOfThrow(() => videoStyle.parseVideoStyle(yaml))).toBe(expected);
    });
  }
});

// ===========================================================================
// AC-STE-905.8 — docs/settings-reference.md gains the release.mode row
// ===========================================================================

describe("AC-STE-905.8 — settings-reference § release has a release.mode row above release.files", () => {
  const reference = readFileSync(join(pluginRoot, "docs", "settings-reference.md"), "utf8");
  const lines = reference.split("\n");
  const start = lines.findIndex((l) => /^### `release`\s*$/.test(l));
  const end = lines.findIndex((l, i) => i > start && /^#{1,3} /.test(l));
  const release = start === -1 ? [] : lines.slice(start, end === -1 ? undefined : end);
  const modeIdx = release.findIndex((l) => l.startsWith("| `release.mode` |"));
  const filesIdx = release.findIndex((l) => l.startsWith("| `release.files` |"));
  const cells = (modeIdx === -1 ? "" : release[modeIdx]!).split(/(?<!\\)\|/).slice(1, -1).map((c) => c.trim());

  test("the § release section has a `release.mode` table row", () => {
    expect(modeIdx).toBeGreaterThan(-1);
  });
  test("the release.mode row sits above the release.files row", () => {
    expect(filesIdx).toBeGreaterThan(-1);
    expect(modeIdx).toBeGreaterThan(-1);
    expect(modeIdx).toBeLessThan(filesIdx);
  });
  test("its Type cell names files and external", () => {
    expect(cells[1] ?? "").toMatch(/\bfiles\b/);
    expect(cells[1] ?? "").toMatch(/\bexternal\b/);
  });
  test("its Default cell is files", () => {
    expect(cells[2] ?? "").toBe("`files`");
  });
  test("the row says no legacy home", () => {
    expect(cells.slice(1).join(" | ")).toMatch(/no legacy home/);
  });
  test("the row points to the ship-milestone reference's release.mode section", () => {
    const rest = cells.slice(1).join(" | ");
    expect(rest).toMatch(/ship-milestone-reference\.md/);
    expect(rest).toMatch(/release\.mode/);
  });
});
