// Shared fixture for the STE-977 suites: temporary git repositories with a bare
// origin, and dynamic loaders for the modules under test.

import { afterAll } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { childResult, withNote } from "./_child_result";

export const PLUGIN = resolve(import.meta.dir, "..");
export const SRC = join(PLUGIN, "adapters", "_shared", "src");

export const loadBase = (): Promise<any> => import(join(SRC, "best_practices_base.ts"));
export const loadDeparture = (): Promise<any> => import(join(SRC, "best_practices_departure.ts"));
export const loadProbe = (): Promise<any> => import(join(SRC, "best_practices_departures_probe.ts"));

const made: string[] = [];
export function tempDir(): string {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "dpt-ste977-")));
  made.push(d);
  return d;
}
export function cleanup(): void {
  afterAll(() => {
    for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
  });
}

function cleanEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("GIT_")) env[k] = v;
  return { ...env, ...extra };
}

export function git(cwd: string, ...args: string[]): string {
  const r = Bun.spawnSync(
    ["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "-c", "gc.auto=0", ...args],
    { cwd, env: cleanEnv(), timeout: 30_000 },
  );
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr.toString()}`);
  return r.stdout.toString().trim();
}

export function put(root: string, rel: string, text: string): void {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
}

export function commit(root: string, files: Record<string, string> = {}): string {
  for (const [rel, text] of Object.entries(files)) put(root, rel, text);
  git(root, "add", "-A");
  git(root, "commit", "-q", "--allow-empty", "-m", "fixture");
  return git(root, "rev-parse", "HEAD");
}

export const DOC_REL = "docs/api-rules.md";
export const MANIFEST_REL = "specs/best-practices.yaml";
export const FILE_REL = "specs/best-practices-departures.yaml";

export const QUOTE = "Every handler returns a typed result.";
export const OTHER_QUOTE = "Handlers never read the environment directly";

export const DOCUMENT = [
  "# API rules",
  "",
  "## Always return typed results",
  "",
  `${QUOTE} A handler does not`,
  "throw across the module boundary.",
  "",
  OTHER_QUOTE,
  "",
  "Never log secrets.",
  "",
].join("\n");

export const MANIFEST = [
  "best_practices:",
  "  - name: api-rules",
  `    path: ${DOC_REL}`,
  '    scope: ["src/**"]',
  "    topics: [api]",
  "",
].join("\n");

export const BASE_FILES = { [MANIFEST_REL]: MANIFEST, [DOC_REL]: DOCUMENT };

/** An FR file of a project without a tracker. */
export const frFile = (id: string): string => `---\nid: ${id}\ntitle: Invented\n---\n\n# Invented\n`;
const FR_FILES = Object.fromEntries(["ABC-12", "ABC-13", "ABC-99"].map((id) => [`specs/frs/${id}.md`, frFile(id)]));

/** A clone on `trunk`, pushed to a bare origin, with origin/HEAD naming the trunk. */
export function repo(opts: { trunk?: string; origin?: boolean; files?: Record<string, string> } = {}): string {
  const trunk = opts.trunk ?? "main";
  const top = tempDir();
  const work = join(top, "work");
  mkdirSync(work);
  git(work, "init", "-q", "-b", trunk);
  commit(work, { ...FR_FILES, ...(opts.files ?? BASE_FILES) });
  if (opts.origin !== false) {
    const bare = join(top, "origin.git");
    git(top, "init", "-q", "--bare", "-b", trunk, bare);
    git(work, "remote", "add", "origin", bare);
    git(work, "push", "-q", "origin", trunk);
    git(work, "remote", "set-head", "origin", trunk);
  }
  return work;
}

export type Fields = {
  document?: string;
  quote?: string;
  reason?: string;
  files?: string[];
  fr?: string;
  approved?: string;
  date?: string;
};

export async function row(over: Fields = {}): Promise<any> {
  const m = await loadDeparture();
  const v = {
    document: "api-rules",
    quote: QUOTE,
    reason: "The old client needs a plain body.",
    files: ["src/legacy/**"],
    fr: "ABC-12",
    approved: "question",
    date: "2026-01-31",
    ...over,
  };
  return { id: m.departureId(v), ...v };
}

/** The documented file format, written by hand (not through the renderer). */
export function yamlOf(rows: any[]): string {
  if (rows.length === 0) return "departures: []\n";
  return (
    "departures:\n" +
    rows
      .map((r) =>
        [
          `  - id: ${r.id}`,
          `    document: ${r.document}`,
          `    quote: ${JSON.stringify(r.quote)}`,
          `    reason: ${JSON.stringify(r.reason)}`,
          `    files: ${JSON.stringify(r.files)}`,
          `    fr: ${r.fr}`,
          `    approved: ${r.approved}`,
          `    date: ${r.date}`,
          "",
        ].join("\n"),
      )
      .join("")
  );
}

export async function withSession<T>(id: string, fn: () => T | Promise<T>): Promise<T> {
  const before = process.env.CLAUDE_CODE_SESSION_ID;
  process.env.CLAUDE_CODE_SESSION_ID = id;
  try {
    return await fn();
  } finally {
    if (before === undefined) delete process.env.CLAUDE_CODE_SESSION_ID;
    else process.env.CLAUDE_CODE_SESSION_ID = before;
  }
}

export function run(script: string, args: string[], cwd: string, env: Record<string, string> = {}, stdin?: string): { code: number; out: string; err: string } {
  const command = [process.execPath, script, ...args];
  const r = Bun.spawnSync(command, {
    cwd,
    env: cleanEnv({ CLAUDE_CODE_SESSION_ID: "session-cli", ...env }),
    timeout: 60_000,
    ...(stdin === undefined ? {} : { stdin: new TextEncoder().encode(stdin) }),
  });
  const { code, note } = childResult(r, command, { timeoutMs: 60_000 });
  return { code, out: r.stdout.toString(), err: withNote(r.stderr.toString(), note) };
}

/**
 * Copy the shared sources, rewrite the single line carrying `// mutation: <mark>`
 * with `change` (null for the unchanged control), and return `list`'s result.
 */
export function listThroughCopy(root: string, mark: string, change: ((line: string) => string) | null): any {
  const dir = tempDir();
  const src = join(dir, "src");
  cpSync(SRC, src, { recursive: true });
  const marker = `// mutation: ${mark}`;
  const hits: string[] = [];
  for (const name of ["best_practices_departure.ts", "best_practices_base.ts"]) {
    const file = join(src, name);
    if (!existsSync(file)) throw new Error(`${name} does not exist`);
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (!line.trimEnd().endsWith(marker)) return;
      hits.push(line);
      if (change) {
        lines[i] = change(line);
        if (lines[i] === line) throw new Error(`mutation ${mark} did not change the line: ${line}`);
      }
    });
    writeFileSync(file, lines.join("\n"));
  }
  if (hits.length !== 1) throw new Error(`expected exactly one line marked "${marker}", found ${hits.length}`);
  const script = join(dir, "run.ts");
  writeFileSync(
    script,
    `import { listDepartures } from "./src/best_practices_departure.ts";\nprocess.stdout.write(JSON.stringify(listDepartures(process.argv[2]!)));\n`,
  );
  const r = run(script, [root], dir);
  if (r.code !== 0) throw new Error(`mutated copy failed: ${r.err}`);
  return JSON.parse(r.out);
}

/** For a marked line of the form `const x = <expression>; // mutation: y`. */
export const assign = (value: string) => (line: string) =>
  line.replace(/^(\s*const \w+(?:\s*:[^=]+)? = ).*;(\s*\/\/ mutation: [a-z-]+\s*)$/, `$1${value};$2`);

// ---- STE-978: the lens module -------------------------------------------

export const loadLens = (): Promise<any> => import(join(SRC, "best_practices_lens.ts"));

export const APP = "src/a.ts";
export const V = (n: number) => `export const a = ${n};\n`;
export const NO_ROOT_NOTE = "lens: not checked, no project root";
export const NO_RECORD = "lens: no finished record for this branch";

/** The record file lives in .dpt/, which the fixture ignores as a project does. */
export const LENS_BASE: Record<string, string> = { ".gitignore": ".dpt/\n", ...BASE_FILES, [APP]: V(1) };

/** A repository with the manifest at the base and `src/a.ts` changed since. */
export function lensRepo(opts: Parameters<typeof repo>[0] = {}): string {
  const root = repo({ ...opts, files: { ...LENS_BASE, ...(opts.files ?? {}) } });
  put(root, APP, V(2));
  return root;
}

/** A repository whose manifest and document are new since the base. */
export function newDocRepo(): string {
  const root = repo({ files: { ".gitignore": ".dpt/\n", [APP]: V(1) } });
  put(root, MANIFEST_REL, MANIFEST);
  put(root, DOC_REL, DOCUMENT);
  put(root, APP, V(2));
  return root;
}

/** Run one lens verb; a crash (not an exit 0 or a worded refusal) throws. `records` is the session's transcript. */
export function lens(root: string, args: string[], src: string = SRC, records?: unknown[]): { code: number; out: string; err: string } {
  const r = run(join(src, "best_practices_lens.ts"), [...args, "--root", root], root, records && { CLAUDE_CONFIG_DIR: transcriptOf(records) });
  if (r.code === 0 || (r.code === 1 && r.err.includes("Refusing:")) || r.code === 2) {
    if (r.err.includes("Module not found")) throw new Error(r.err);
    return { code: r.code, out: r.out, err: r.err };
  }
  throw new Error(`lens ${args.join(" ")} crashed (${r.code}): ${r.err}`);
}

export function ok(root: string, args: string[], src: string = SRC): string {
  const r = lens(root, args, src);
  if (r.code !== 0) throw new Error(`lens ${args.join(" ")} exited ${r.code}: ${r.err}`);
  return r.out;
}

export const finding = (over: Record<string, unknown> = {}) => ({
  document: "api-rules",
  quote: QUOTE,
  file: APP,
  line: 1,
  what: "returns a bare string",
  ...over,
});

export function record(root: string, input: unknown, src: string = SRC): { code: number; out: string; err: string } {
  const file = join(tempDir(), "review.json");
  writeFileSync(file, JSON.stringify(input));
  return lens(root, ["record", file], src);
}

/** Record with api-rules read; returns the printed finding ids. */
export function recorded(root: string, findings: unknown[] = [finding()], state = "read", src: string = SRC): string[] {
  const r = record(root, { documents: { "api-rules": state }, findings }, src);
  if (r.code !== 0) throw new Error(`record refused: ${r.err}`);
  return r.out.match(/^f-[0-9a-f]{12}(?= open )/gm) ?? [];
}

/** A throwaway copy of the sources with one marked (or named) line rewritten. */
export function mutatedSrc(file: string, find: (line: string) => boolean, change: ((line: string) => string) | null): string {
  const top = tempDir();
  for (const part of ["adapters", "templates", join("skills", "spec-write")]) {
    cpSync(join(PLUGIN, part), join(top, part), { recursive: true });
  }
  const src = join(top, "adapters", "_shared", "src");
  const path = join(src, file);
  const lines = readFileSync(path, "utf8").split("\n");
  const hits = lines.map((l, i) => (find(l) ? i : -1)).filter((i) => i >= 0);
  if (hits.length !== 1) throw new Error(`expected one line to mutate in ${file}, found ${hits.length}`);
  if (change) {
    const next = change(lines[hits[0]!]!);
    if (next === lines[hits[0]!]) throw new Error(`the mutation did not change: ${next}`);
    lines[hits[0]!] = next;
    writeFileSync(path, lines.join("\n"));
  }
  return src;
}

function evalIn(cwd: string, body: string): any {
  const script = join(tempDir(), "eval.ts");
  writeFileSync(script, body);
  const r = run(script, [], cwd);
  if (r.code !== 0) throw new Error(r.err);
  return JSON.parse(r.out);
}

/** /implement's path, run with `cwd` as the current directory. */
export function implementReport(cwd: string, input: Record<string, unknown>, src: string = SRC): any {
  return evalIn(
    cwd,
    `import { renderImplementReportEvidence } from ${JSON.stringify(join(src, "implement_report_evidence.ts"))};\n` +
      `process.stdout.write(JSON.stringify(renderImplementReportEvidence(${JSON.stringify(input)})));\n`,
  );
}

/** /deliver's path: a full fence with the given `stage:` line. */
export function deliverVerdict(cwd: string, stage: string, evidence: Record<string, unknown> | null, src: string = SRC): any {
  const capture = join(tempDir(), "report.txt");
  writeFileSync(
    capture,
    [
      "The stage ran to the end and this prose precedes its fence, as a real report does.",
      "",
      "```deliver-stage-result",
      `stage: ${stage}`,
      "milestone: M1",
      "status: ok",
      "summary:",
      "  - done",
      ...["gate", "drive", "e2e", "follow_ups"].flatMap((s) => [`${s}:`, "  - (none found)"]),
      "```",
      "",
    ].join("\n"),
  );
  return evalIn(
    cwd,
    `import { verifyDeliverStageCapture } from ${JSON.stringify(join(src, "deliver_stage_capture.ts"))};\n` +
      `process.stdout.write(JSON.stringify(verifyDeliverStageCapture(${JSON.stringify(capture)}${evidence === null ? "" : `, ${JSON.stringify(evidence)}`})));\n`,
  );
}

export const lensOnly = (list: readonly string[] | undefined) => (list ?? []).filter((r) => r.startsWith("lens:"));

// ---- STE-979: the design check ------------------------------------------

export const WEB_REL = "docs/web-rules.md";
export const WEB_DOCUMENT = "# Web rules\n\nPages render without client state.\n";
export const DB_REL = "docs/db-rules.md";
export const DB_DOCUMENT = "# DB rules\n\nEvery query names its columns.\n";

const entry = (name: string, path: string, scope: string) =>
  [`  - name: ${name}`, `    path: ${path}`, `    scope: ["${scope}"]`, "    topics: [api]", ""].join("\n");

/** Manifest order is not alphabetical; db-rules is scoped away from `src/`. */
export const DESIGN_MANIFEST = [
  "best_practices:\n",
  entry("web-rules", WEB_REL, "src/**"),
  entry("api-rules", DOC_REL, "src/**"),
  entry("db-rules", DB_REL, "db/**"),
].join("");

export const DESIGN_BASE: Record<string, string> = {
  [MANIFEST_REL]: DESIGN_MANIFEST,
  [DOC_REL]: DOCUMENT,
  [WEB_REL]: WEB_DOCUMENT,
  [DB_REL]: DB_DOCUMENT,
};

export const DEPARTURE_CLI = join(SRC, "best_practices_departure.ts");
export const designRecordFile = (root: string, fr: string) =>
  join(root, ".dpt", "ledger", "best-practices-design", `${fr}.json`);

/** `design` for `fr` (none when null), one `--file` per name and one `--result` per given value. */
export function design(root: string, fr: string | null, results: string[], src: string = SRC, files: string | string[] = "src/a.ts") {
  const named = [files].flat().flatMap((file) => ["--file", file]);
  const args = ["design", ...(fr === null ? [] : ["--fr", fr]), ...named, ...results.flatMap((r) => ["--result", r]), "--root", root];
  return run(join(src, "best_practices_departure.ts"), args, root);
}

// ---- STE-980: the documents a fork is told to read ----------------------

export const DOCS_CLI = join(SRC, "tdd_documents.ts");

export const API_DOC = "docs/rules/api-rules.md";
export const WEB_DOC = "docs/rules/web-rules.md";
export const STYLE_DOC = "docs/guides/style.md";
export const NAMING_DOC = "docs/guides/naming.md";

export type Doc = { name: string; path: string; scope?: string[]; topics?: string[]; maxBytes?: number; text?: string | null };

export const API: Doc = { name: "api-rules", path: API_DOC, scope: ["src/**"], topics: ["api"] };
export const WEB: Doc = { name: "web-rules", path: WEB_DOC, scope: ["web/**", "*.css"], topics: ["web"] };
export const STYLE: Doc = { name: "style", path: STYLE_DOC, topics: ["style", "naming"] };
export const NAMING: Doc = { name: "naming", path: NAMING_DOC, topics: ["names"] };
/** Unscoped entries sit between the scoped ones on purpose. */
export const DOCS: Doc[] = [API, STYLE, WEB, NAMING];

export function manifestOf(docs: Doc[]): string {
  if (docs.length === 0) return "best_practices: []\n";
  const list = (v: string[]) => `[${v.map((x) => JSON.stringify(x)).join(", ")}]`;
  return (
    "best_practices:\n" +
    docs
      .map((d) =>
        [
          `  - name: ${d.name}`,
          `    path: ${d.path}`,
          ...(d.scope ? [`    scope: ${list(d.scope)}`] : []),
          ...(d.topics ? [`    topics: ${list(d.topics)}`] : []),
          ...(d.maxBytes === undefined ? [] : [`    max_bytes: ${d.maxBytes}`]),
          "",
        ].join("\n"),
      )
      .join("")
  );
}

/** A plain folder (no git) with the manifest, its documents and a few sources. `text: null` leaves a document out. */
export function docsProject(docs: Doc[] | null = DOCS): string {
  const root = tempDir();
  if (docs !== null) {
    put(root, MANIFEST_REL, manifestOf(docs));
    for (const d of docs) if (d.text !== null) put(root, d.path, d.text ?? `# ${d.name}\n\nInvented rule.\n`);
  }
  for (const rel of ["src/a.ts", "web/page.ts", "tests/a.test.ts", "lib/b.ts"]) put(root, rel, "export const a = 1;\n");
  return root;
}

export function docsCli(cwd: string, args: string[], src: string = SRC): { code: number | null; out: string; err: string } {
  return run(join(src, "tdd_documents.ts"), args, cwd);
}

export type Call = { name: "Read" | "Bash" | "Grep" | "Write" | "Edit"; input: Record<string, unknown>; error?: boolean; noResult?: boolean; cwd?: string | null };

export const readDoc = (root: string, rel: string, over: Partial<Call> = {}): Call => ({ name: "Read", input: { file_path: join(root, rel) }, ...over });
export const bash = (command: string, over: Partial<Call> = {}): Call => ({ name: "Bash", input: { command }, ...over });

export type Fork = {
  skill: string;
  args?: string;
  /** The prompt is `args` alone, without the title of the fork's block. */
  bare?: boolean;
  /** `files:` of the fork's tdd-result block; null for a fork that ends without one. */
  files?: string[] | null;
  /** An earlier tdd-result block, before the last one. */
  earlierFiles?: string[];
  calls?: Call[];
  /** The `cwd` of the child's records. */
  cwd?: string;
  id?: string;
  noCommandName?: boolean;
  child?: "missing" | "directory" | "unknown-layout";
};

const ROLE: Record<string, string> = { "tdd-write-test": "test-writer", "tdd-implement": "implementer", "tdd-refactor": "refactorer" };

const toolUse = (id: string, name: string, input: unknown, cwd: string | null) => ({
  type: "assistant",
  ...(cwd === null ? {} : { cwd }),
  message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] },
});
const toolResult = (id: string, content: unknown, cwd: string | null, error = false, extra: Record<string, unknown> = {}) => ({
  type: "user",
  ...(cwd === null ? {} : { cwd }),
  message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content, ...(error ? { is_error: true } : {}) }] },
  ...extra,
});
const jsonl = (records: unknown[]) => records.map((r) => JSON.stringify(r)).join("\n") + "\n";

let serial = 0;

function childRecords(root: string, fork: Fork): unknown[] {
  const home = fork.cwd ?? root;
  const out: unknown[] = [{ type: "user", cwd: home, message: { role: "user", content: "Invented task." } }];
  for (const call of fork.calls ?? []) {
    const id = `toolu_invented_${++serial}`;
    const cwd = call.cwd === undefined ? home : call.cwd;
    out.push(toolUse(id, call.name, call.input, cwd));
    if (!call.noResult) out.push(toolResult(id, call.error ? "Invented failure." : "Invented output.", cwd, call.error));
  }
  const role = ROLE[fork.skill.split(":").at(-1)!] ?? "implementer";
  const block = (files: string[]) =>
    ["```tdd-result", `role: ${role}`, "status: ok", "files:", ...files.map((f) => `  - ${f}`), "command: bun test", "output_excerpt: |", "  invented", "```"].join("\n");
  const say = (text: string) => ({ type: "assistant", cwd: home, message: { role: "assistant", content: [{ type: "text", text }] } });
  if (fork.earlierFiles) out.push(say(block(fork.earlierFiles)));
  const files = fork.files === undefined ? ["src/a.ts"] : fork.files;
  out.push(say(files === null ? "Done." : block(files)));
  return out;
}

export type ParentEntry = Fork | { raw: unknown[] };

/** How a live run worded each fork's prompt above the block, with invented names. */
const PROMPT_START: Record<string, string> = {
  "tdd-write-test": "FR file: specs/frs/STE-1.md\n\nAcceptance criteria (batched, in order):\n- AC-STE-1.1: the thing.\n- AC-STE-1.2: the other thing.\n\nProject test command: bun test (failing-test command target: `bun test tests/a.test.ts`)",
  "tdd-implement": 'AC (the only one for this fork):\n- AC-STE-1.1: the thing.\n\nFailing-test command: bun test tests/a.test.ts -t "AC-STE-1.1"',
  "tdd-refactor": "Source files modified across the implementer runs:\n- src/a.ts\n\nTest command: bun test tests/a.test.ts\n\nFR file: specs/frs/STE-1.md\nAcceptance criteria:\n- AC-STE-1.1: the thing.\n\nRead-only files (may be read, never edited): none",
};

/** What a session puts into a fork's prompt: the lines below the title of its block, as a live run did. */
export function blockIn(printed: string, skill: string): string {
  const [, own = ""] = printed.split(`== prompt block for ${skill} ==\n`);
  return own.split("\n\n== prompt block for ")[0]!.trimEnd();
}

/** The parent records of one call of `prompt`, succeeded unless told otherwise. */
/** A call of `prompt` with what it really prints for these test files; a made-up block when it prints none. */
export function promptCall(root: string, over: { command?: string; output?: string; error?: boolean; files?: string[] } = {}): { raw: unknown[] } {
  const id = `toolu_invented_${++serial}`;
  const command = over.command ?? `bun run "/invented/plugin/adapters/_shared/src/tdd_documents.ts" prompt --file tests/a.test.ts`;
  const printed = (): string => {
    const r = docsCli(root, ["prompt", "--root", root, ...(over.files ?? ["tests/a.test.ts"]).flatMap((f) => ["--file", f])]);
    return r.out.includes("== prompt block") ? r.out : "== prompt block for tdd-write-test ==\nUse the Read tool, all in one turn.\n";
  };
  const output = over.output ?? printed();
  return { raw: [toolUse(id, "Bash", { command }, root), toolResult(id, output, root, over.error)] };
}

/**
 * Write a parent transcript and its `<session>/subagents/` in the STE-812 layout.
 * Returns the parent's path. A `prompt` call is put first unless `start` is false.
 */
export function session(root: string, entries: ParentEntry[], opts: { start?: boolean; dir?: string; id?: string; files?: string[] } = {}): string {
  const dir = opts.dir ?? tempDir();
  const sessionId = opts.id ?? "00000000-0000-4000-8000-000000000980";
  const parent: unknown[] = [];
  const subagents = join(dir, sessionId, "subagents");
  mkdirSync(subagents, { recursive: true });
  let printed = "";
  for (const entry of opts.start === false ? entries : [promptCall(root, { files: opts.files }), ...entries]) {
    if ("raw" in entry) {
      parent.push(...entry.raw);
      const said = entry.raw.map((r) => (r as any)?.message?.content?.[0]?.content).filter((c) => typeof c === "string" && c.includes("== prompt block for "));
      printed = said.at(-1) ?? printed;
      continue;
    }
    const use = `toolu_invented_${++serial}`;
    const agent = entry.id ?? `a${String(++serial).padStart(16, "0")}`;
    const skill = `dev-process-toolkit:${entry.skill}`;
    parent.push(toolUse(use, "Skill", { skill, args: `${entry.args ?? PROMPT_START[entry.skill] ?? "Invented FR, AC-STE-1.1: the thing."}${entry.bare ? "" : `\n\n${blockIn(printed, entry.skill)}`}` }, root));
    parent.push(
      toolResult(use, `Launching skill: ${skill}`, root, false, {
        toolUseResult: { success: true, ...(entry.noCommandName ? {} : { commandName: skill }), status: "forked", agentId: agent },
      }),
    );
    const child = join(subagents, `agent-${agent}.jsonl`);
    writeFileSync(join(subagents, `agent-${agent}.forked-skill.json`), JSON.stringify({ skillName: skill }));
    if (entry.child === "missing") continue;
    if (entry.child === "directory") mkdirSync(child, { recursive: true });
    else if (entry.child === "unknown-layout") writeFileSync(child, jsonl([{ kind: "invented", body: "other shape" }]) + "not json\n");
    else writeFileSync(child, jsonl(childRecords(root, entry)));
  }
  const path = join(dir, `${sessionId}.jsonl`);
  writeFileSync(path, jsonl(parent));
  return path;
}

/** `report` on a written transcript; returns the trimmed stdout lines. */
export function reportLines(root: string, transcript: string, src: string = SRC): string[] {
  const r = docsCli(root, ["report", "--root", root, "--transcript", transcript], src);
  if (r.code !== 0) throw new Error(`report exited ${r.code}: ${r.err}`);
  return r.out.trimEnd().split("\n");
}

// ---- STE-977: the operator's answer --------------------------------------

export type Values = { document?: string; quote?: string; reason?: string; files?: string[]; fr?: string | null };
export const REASON = "The old client needs a plain body.";

/** A config folder whose session `session-cli` has this transcript. */
export function transcriptOf(records: unknown[] | string): string {
  const config = tempDir();
  const text = typeof records === "string" ? records : records.map((r) => JSON.stringify(r)).join("\n") + "\n";
  put(config, "projects/invented/session-cli.jsonl", text);
  return config;
}

/** `ask` or `approve` with the values of `row()`; `records` is the session's transcript, null for none. */
export function consent(verb: "ask" | "approve", root: string, over: Values = {}, records: unknown[] | string | null = [], src: string = SRC, env: Record<string, string> = {}) {
  const v = { document: "api-rules", quote: QUOTE, reason: REASON, files: ["src/legacy/**"], fr: "ABC-12", ...over };
  const config = records === null ? tempDir() : transcriptOf(records);
  const args = [verb, "--document", v.document, "--quote", v.quote, "--reason", v.reason, ...v.files.flatMap((f) => ["--glob", f]), ...(v.fr === null ? [] : ["--fr", v.fr]), "--root", root];
  return run(join(src, "best_practices_departure.ts"), args, root, { CLAUDE_CONFIG_DIR: config, ...env });
}

/** The question `ask` prints, as the tool takes it. */
export function questionOf(root: string, over: Values = {}, src: string = SRC): any {
  const r = consent("ask", root, over, null, src);
  if (r.code !== 0) throw new Error(`ask refused: ${r.err}`);
  return JSON.parse(r.out).questions[0];
}

let clock = Date.parse("2099-01-01T00:00:00.000Z");
/** Later than every receipt a test writes, and later with each call. */
export const later = (): string => new Date((clock += 1000)).toISOString();

export type Answered = {
  /** The answer to the last question of the call; null for none. */
  answer?: string | null;
  questions?: unknown[];
  input?: Record<string, unknown>;
  result?: Record<string, unknown> | null;
  permission?: unknown;
  use?: Record<string, unknown>;
  record?: Record<string, unknown>;
  block?: Record<string, unknown>;
  tool?: string;
  id?: string;
};

/** The two records of one AskUserQuestion call, in the shape the harness writes. */
export function answered(root: string, question: any, over: Answered = {}): any[] {
  const id = over.id ?? `toolu_invented_${++serial}`;
  const questions = over.questions ?? [question];
  const answer = over.answer === undefined ? question.options[0].label : over.answer;
  const answers = answer === null ? {} : { [question.question]: answer };
  const permission = over.permission === undefined ? { decision: "accept", source: "user_temporary", grantScope: "once" } : over.permission;
  const at = later();
  return [
    { type: "assistant", isSidechain: false, cwd: root, timestamp: at, message: { role: "assistant", content: [{ type: "tool_use", id, name: over.tool ?? "AskUserQuestion", input: over.input ?? { questions } }] }, ...over.use },
    {
      type: "user", isSidechain: false, cwd: root, timestamp: at,
      message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: `Your questions have been answered: "${question.question}"="${answer}". You can now continue with these answers in mind.`, ...over.block }] },
      ...(permission === null ? {} : { permissionDecision: permission }),
      ...(over.result === null ? {} : { toolUseResult: over.result ?? { questions, answers, annotations: {} } }),
      ...over.record,
    },
  ];
}

export const MARKER = "<dpt:auto-approve>v1</dpt:auto-approve>";
export const answersBlock = (...lines: string[]): string => `${MARKER}\n<dpt:answers>v1\n${lines.join("\n")}\n</dpt:answers>`;
export const LINE = "best_practices_departure.api-rules: approve";
export const said = (root: string, text: string, over: Record<string, unknown> = {}): any => ({
  type: "user", isSidechain: false, cwd: root, timestamp: later(), origin: { kind: "human" }, message: { role: "user", content: text }, ...over,
});
