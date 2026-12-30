// STE-983 (M_fa0afa) — one shared reader decides which answers to questions
// count, for the tracker write gate and for `retro_proposal.ts apply`.
//
// Every gate case runs the shipped `.sh` wrapper on a recorded transcript; every
// retro case runs the real `apply`. The answers come from the one table in
// `_m_fa0afa_answer_table.ts`.

import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { announceReceipt, writeReceipt } from "../adapters/_shared/src/tracker_receipts";
import {
  answered,
  callRecord,
  copyRecord,
  dataRecord,
  dismissedRecord,
  newCallId,
  plainResultRecord,
  questionOf,
  ROWS,
  SIDE_QUESTION,
  sideQuestion,
  sentence,
  STILL_OPEN,
  subjectQuestion,
  type Rec,
  type Row,
  type Subject,
  type Verdict,
  UNKNOWN_NOTE,
  UNKNOWN_NOTES,
} from "./_m_fa0afa_answer_table";
import {
  childEnv,
  cleanupTemps,
  editedTranscript,
  editInput,
  EPIC,
  JIRA,
  LINEAR,
  makeWorld,
  moduleRel,
  neutralCwd,
  PLUGIN_ROOT,
  refusalProblem,
  permitProblem,
  runModule,
  SESSION,
  shRootFor,
  show,
  tempDir,
  Transcript,
  type Run,
} from "./_m_b2fdc0_ste729_fixture";
import * as retro from "./_m_d1b4b7_ste728_fixture";

setDefaultTimeout(120_000);
afterAll(() => {
  cleanupTemps();
  retro.cleanupTemps();
});

// ---------------------------------------------------------------- the five questions

interface Scenario extends Subject {
  /** The recorded lines before the question, and those after it. */
  before: string[];
  after: string[];
  cwd: string;
  tool: string;
  input: Record<string, unknown>;
}

/** A permitted run of the decision front door, recorded. */
function decided(root: string, args: string[], listing: unknown): string[] {
  const page = join(tempDir("listing"), "listing.json");
  writeFileSync(page, JSON.stringify(listing));
  const run = runModule(PLUGIN_ROOT, "resolve_milestone_identity.ts", [root, args[0]!, args[1]!, page, ...args.slice(2)]);
  if (run.exitCode !== 0) throw new Error(`fixture: the decision front door refused:\n${show(run)}`);
  const t = new Transcript();
  t.run(run);
  return t.lines;
}

/** A receipt of `kind` for `key`, announced by its deciding command. */
function receipted(root: string, kind: "import" | "binding", key: string, command: string, evidence: Record<string, unknown>): string[] {
  const prev = process.env.CLAUDE_CODE_SESSION_ID;
  process.env.CLAUDE_CODE_SESSION_ID = SESSION;
  try {
    const path = writeReceipt(root, { kind, adapter: "jira", container: "PROJ", subject: key, decision: kind === "import" ? "import" : "adopt", evidence } as Parameters<typeof writeReceipt>[1]);
    const t = new Transcript();
    t.bash(command, `{"decision":"${kind}"}\n${announceReceipt(path)}`);
    return t.lines;
  } finally {
    if (prev === undefined) delete process.env.CLAUDE_CODE_SESSION_ID;
    else process.env.CLAUDE_CODE_SESSION_ID = prev;
  }
}

const moduleCall = (m: string, rest: string): string => `bun run "${join(PLUGIN_ROOT, moduleRel(m))}" ${rest}`;
const transition = (key: string) => ({ cloudId: "example.invalid", issueIdOrKey: key, transition: { id: "31" } });

const SCENARIOS = {
  import: (): Scenario => {
    const { root } = makeWorld();
    return {
      // The consent is read up to the receipt: the question comes first.
      before: [],
      after: receipted(root, "import", "PROJ-121", moduleCall("container_ownership.ts", `consent "${root}" PROJ-121 /tmp/page.json`), { class: "unowned", labels: [], hasBackLink: false }),
      cwd: root, tool: JIRA("transitionJiraIssue"), input: transition("PROJ-121"),
      question: "Import PROJ-121 into this repository?", yes: "Import PROJ-121", no: "Skip PROJ-121",
    };
  },
  adopt: (): Scenario => {
    const { root } = makeWorld();
    return {
      // The consent is read up to the receipt: the question comes first.
      before: [],
      after: receipted(root, "binding", "PROJ-122", moduleCall("ticket_ownership.ts", `confirm "${root}" PROJ-122 /tmp/ticket.json --adopt`), { verdict: "unowned", tracked: 0 }),
      cwd: root, tool: JIRA("transitionJiraIssue"), input: transition("PROJ-122"),
      question: "Adopt PROJ-122 as this repository's ticket?", yes: "Adopt PROJ-122", no: "Skip PROJ-122",
    };
  },
  join: (): Scenario => {
    const { root } = makeWorld({ noPlan: true });
    const sibling = makeWorld({ noPlan: true, tag: "demo-fe" }).root;
    mkdirSync(join(sibling, "specs", "plan"), { recursive: true });
    writeFileSync(join(sibling, "specs", "plan", "M_PROJ_600.md"), "---\nmilestone: M_PROJ_600\nstatus: active\narchived_at: null\n---\n\n# M_PROJ_600\n");
    const epic = {
      key: "PROJ-600",
      fields: { summary: "Payouts", status: { name: "In Progress", statusCategory: { key: "indeterminate" } }, labels: ["team-x"], issuetype: { name: "Epic" }, project: { key: "PROJ" } },
    };
    return {
      before: decided(root, ["jira", "PROJ", "--title", "Payouts", "--sibling", sibling], { issues: [epic], isLast: true }),
      after: [],
      cwd: root, tool: JIRA("editJiraIssue"), input: editInput("PROJ-600", { labels: ["team-x", "milestone-M_PROJ_600"] }),
      question: 'Join the existing Epic PROJ-600 "Payouts"?', yes: "Join `PROJ-600`", no: "Skip `PROJ-600`",
    };
  },
  create: (): Scenario => {
    const { root } = makeWorld({ linear: true, noPlan: true });
    const milestones = Array.from({ length: 50 }, (_, i) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, name: `Old ${i}` }));
    // A create also needs a listing after its decision.
    const relist = new Transcript();
    relist.tool(LINEAR("list_milestones"), { project: "DPT" }, { milestones });
    return {
      before: decided(root, ["linear", "DPT", "--title", "Payouts"], { milestones }),
      after: relist.lines.map((l) => l.replaceAll("toolu_729_", "toolu_relist_")),
      cwd: root, tool: LINEAR("save_milestone"), input: { project: "DPT", name: "Payouts" },
      question: 'Create the project milestone "Payouts" in DPT?', yes: "Create `Payouts`", no: "Skip `Payouts`",
    };
  },
  edit: (): Scenario => {
    const w = makeWorld();
    return {
      before: editedTranscript(PLUGIN_ROOT, w).t.lines,
      after: [],
      cwd: w.root, tool: JIRA("editJiraIssue"), input: editInput(EPIC),
      question: `Edit the description of Epic ${EPIC}?`, yes: `Edit ${EPIC}`, no: `Skip ${EPIC}`,
    };
  },
};
type Kind = keyof typeof SCENARIOS;
const KINDS = Object.keys(SCENARIOS) as Kind[];

// ---------------------------------------------------------------- running the gate

const GATED_ID = "toolu_729_gated";
const stamp = (r: Rec): string => JSON.stringify({ sessionId: SESSION, ...r });

interface Layout {
  /** Records between the scenario's two parts, before the write. */
  asks?: Rec[];
  /** Records after the scenario's second part, still before the write. */
  late?: Rec[];
  /** Records after the write's own line. */
  past?: Rec[];
  /** Leave the write's own line out of the transcript. */
  noWriteLine?: boolean;
  /** Appended by another process while the gate runs. */
  append?: { records: Rec[]; afterSeconds: number };
}

let files = 0;

async function runGate(s: Scenario, o: Layout = {}): Promise<Run & { ms: number }> {
  const path = join(neutralCwd(), `transcript-983-${process.pid}-${++files}.jsonl`);
  const write = new Transcript();
  write.use(s.tool, s.input, GATED_ID);
  const lines = [...s.before, ...(o.asks ?? []).map(stamp), ...s.after, ...(o.late ?? []).map(stamp), ...(o.noWriteLine ? [] : write.lines), ...(o.past ?? []).map(stamp)];
  writeFileSync(path, lines.join("\n") + "\n");
  const payload = JSON.stringify({
    session_id: SESSION,
    transcript_path: path,
    cwd: s.cwd,
    permission_mode: "default",
    hook_event_name: "PreToolUse",
    tool_name: s.tool,
    tool_input: s.input,
    tool_use_id: GATED_ID,
  });
  const sh = shRootFor(PLUGIN_ROOT);
  let appender: ReturnType<typeof Bun.spawn> | null = null;
  const started = performance.now();
  const proc = Bun.spawn(["bash", join(sh, "templates", "hooks", "process", "pre-tracker-write-gate.sh")], {
    cwd: neutralCwd(),
    env: childEnv(sh),
    stdin: new Response(payload).body,
    stdout: "pipe",
    stderr: "pipe",
  });
  try {
    if (o.append) {
      const extra = `${path}.late`;
      writeFileSync(extra, o.append.records.map(stamp).join("\n") + "\n");
      appender = Bun.spawn(["bash", "-c", 'sleep "$1"; cat "$2" >> "$3"', "_", String(o.append.afterSeconds), extra, path]);
    }
    const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
    const exitCode = await proc.exited;
    return { exitCode, stdout, stderr, ms: performance.now() - started };
  } finally {
    if (appender) await appender.exited;
  }
}

const verdictOf = (r: Run): Verdict | string => (permitProblem(r) === null ? "counts" : refusalProblem(r) === null ? "refused" : `exit ${r.exitCode}`);

async function inBatches<T, R>(items: readonly T[], size: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(run))));
  return out;
}

interface Table {
  scenario: Scenario;
  runs: Map<string, Run>;
}
const tables = new Map<Kind, Promise<Table>>();
/** Every row of the table through the gate, once per question. */
function gateTable(kind: Kind): Promise<Table> {
  let t = tables.get(kind);
  if (!t) {
    t = (async () => {
      const scenario = SCENARIOS[kind]();
      const runs = await inBatches(ROWS, 12, async (row) => [row.name, await runGate(scenario, { asks: row.records(scenario) })] as const);
      return { scenario, runs: new Map(runs) };
    })();
    tables.set(kind, t);
  }
  return t;
}

/** A refusal with everything that differs from run to run taken out. */
const reasonOf = (stderr: string): string =>
  stderr
    .replace(/toolu_\w+/g, "<call>")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<uuid>")
    .replace(/(?:sha256:)?[0-9a-f]{32,}/g, "<digest>")
    .replace(/\/[^\s,;:"'`()]+/g, "<path>");

const CAUSE_ROWS = ROWS.filter((r) => r.cause !== undefined);

/** The causes whose refusal reads the same as an earlier cause's. */
function sharedReasons(refusals: Array<[string, string]>): string[] {
  const seen = new Map<string, string>();
  const same: string[] = [];
  for (const [cause, stderr] of refusals) {
    const reason = reasonOf(stderr);
    const first = seen.get(reason);
    if (first === undefined) seen.set(reason, cause);
    else same.push(`${cause} reads like ${first}`);
  }
  return same;
}

for (const kind of KINDS) {
  describe(`AC-STE-983.10 the table of answers through the gate: ${kind}`, () => {
    for (const row of ROWS) {
      test(`AC-STE-983.2 ${kind}: ${row.name} → ${row.expect}`, async () => {
        const { runs } = await gateTable(kind);
        const run = runs.get(row.name)!;
        expect(verdictOf(run), show(run)).toBe(row.expect);
      });
    }

    test(`AC-STE-983.7 ${kind}: each way of giving no consent has a reason of its own`, async () => {
      const { runs } = await gateTable(kind);
      expect(CAUSE_ROWS.length).toBe(12);
      expect(sharedReasons(CAUSE_ROWS.map((r) => [r.cause!, runs.get(r.name)!.stderr]))).toEqual([]);
    });

    test(`AC-STE-983.7 ${kind}: each of those refusals names the label to ask for`, async () => {
      const { runs, scenario } = await gateTable(kind);
      const without = CAUSE_ROWS.filter((r) => !runs.get(r.name)!.stderr.includes(scenario.yes)).map((r) => r.cause);
      expect(without).toEqual([]);
    });
  });
}

const OPEN_REASON = /No answer to the question offering "[^"]+" counts: [^.]*\bnot\b[^.]*\./;
const KEYS_HELP = ["question", "header", "multiSelect", "options", "label", "description", "preview"];

for (const kind of KINDS) {
  test(`AC-STE-983.7 ${kind}: a second question still open: the refusal gives its reason`, async () => {
    const { runs, scenario } = await gateTable(kind);
    const { stderr } = runs.get(STILL_OPEN)!;
    expect(stderr).toMatch(OPEN_REASON);
    expect(stderr).toContain(scenario.yes);
  });

  test(`AC-STE-983.7 ${kind}: data that names other questions: the refusal says which keys to ask with`, async () => {
    const { runs } = await gateTable(kind);
    const { stderr } = runs.get("own rule 6")!;
    expect(KEYS_HELP.filter((k) => !stderr.includes(`\`${k}\``))).toEqual([]);
  });
}

// ---------------------------------------------------------------- the note

const LONG_NOTE = `wait, not yet\nsecond line\t\x1b[31m\x07\r${"x".repeat(400)}TAILMARK`;

function notePrinted(stderr: string): { line: string; controls: string[]; xs: number; tail: boolean } {
  const line = stderr.split("\n").find((l) => l.includes("wait, not yet")) ?? "";
  return {
    line,
    controls: stderr.match(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g) ?? [],
    xs: Math.max(0, ...(line.match(/x+/g) ?? []).map((m) => m.length)),
    tail: stderr.includes("TAILMARK"),
  };
}

function expectNoteRefusal(stderr: string, label: string): void {
  const p = notePrinted(stderr);
  expect(p.line, stderr).toContain("second line");
  expect(p.controls).toEqual([]);
  // Cut after 300 characters: the note's first part is about 40, so most of 300 is the run of x.
  expect(p.xs).toBeGreaterThan(200);
  expect(p.xs).toBeLessThan(300);
  expect(p.tail).toBe(false);
  expect(stderr).toMatch(/\bask\b[^.]*\bagain\b/i);
  expect(stderr).toContain(label);
}

describe("AC-STE-983.5 a note beside the yes", () => {
  for (const kind of KINDS) {
    test(`AC-STE-983.5 ${kind}: the refusal prints the note on one line, clean and cut, and says to ask again`, async () => {
      const s = SCENARIOS[kind]();
      const run = await runGate(s, { asks: answered(s, s.yes, { annotations: { [s.question]: { notes: LONG_NOTE } } }) });
      expect(verdictOf(run), show(run)).toBe("refused");
      expectNoteRefusal(run.stderr, s.yes);
    });
  }
});

describe("AC-STE-983.5 something beside the yes in a shape the reader does not know", () => {
  const NOT_KNOWN = "Something of a kind that is not known here stands beside the answer";
  for (const { name } of UNKNOWN_NOTES) {
    for (const kind of KINDS) {
      test(`AC-STE-983.5 ${kind}: ${name}: the refusal prints it`, async () => {
        const { runs, scenario } = await gateTable(kind);
        const { stderr } = runs.get(name)!;
        expect(stderr).toContain(UNKNOWN_NOTE);
        expect(stderr).toContain(NOT_KNOWN);
        expect(stderr).not.toContain("The operator wrote a note");
        expect(stderr).toContain(`Ask again with AskUserQuestion, offering "${scenario.yes}"`);
      });
    }
    test(`AC-STE-983.5 retro apply: ${name}: the refusal prints it`, async () => {
      const { stderr } = await retroRow(ROWS.find((r) => r.name === name)!);
      expect(stderr).toContain(UNKNOWN_NOTE);
      expect(stderr).toContain(NOT_KNOWN);
      expect(stderr).not.toContain("The operator wrote a note");
      expect(stderr).toMatch(/\bask\b[^.]*\bagain\b/i);
    });
  }
});

describe("AC-STE-983.7 a note beside an answer other than the label", () => {
  for (const kind of KINDS) {
    test(`AC-STE-983.7 ${kind}: the reason is the answer, as for the same answer without a note`, async () => {
      const s = SCENARIOS[kind]();
      const plain = await runGate(s, { asks: answered(s, s.no) });
      const noted = await runGate(s, { asks: answered(s, s.no, { annotations: { [s.question]: { notes: "maybe later" } } }) });
      expect(verdictOf(noted), show(noted)).toBe("refused");
      expect(reasonOf(noted.stderr)).toBe(reasonOf(plain.stderr));
    });
  }
});

describe("AC-STE-983.7 a yes that came after its receipt", () => {
  for (const kind of ["import", "adopt"] as const) {
    test(`AC-STE-983.7 ${kind}: refused with that reason, the label and what to run`, async () => {
      const s = SCENARIOS[kind]();
      const run = await runGate(s, { late: answered(s, s.yes) });
      expect(verdictOf(run), show(run)).toBe("refused");
      expect(run.stderr).toMatch(new RegExp(`"${s.yes}"[^.]*\\bafter the receipt\\b`));
      expect(run.stderr).toMatch(/\brun the command that wrote the receipt again\b/i);
    });
  }
});

describe("AC-STE-983.7 a question put before what it is about", () => {
  const NONE_YET = "No question naming the subject";
  for (const kind of ["join", "create", "edit"] as const) {
    const early = new RegExp("was asked before the receipt that needs the answer, so its answer does not count");
    const again = (s: Scenario) => `Ask again with AskUserQuestion, offering "${s.yes}"`;

    test(`AC-STE-983.7 ${kind}: a yes asked and answered too early: refused with that reason and the label`, async () => {
      const s = SCENARIOS[kind]();
      const run = await runGate({ ...s, before: [...answered(s, s.yes).map(stamp), ...s.before] });
      expect(verdictOf(run), show(run)).toBe("refused");
      expect(run.stderr).toMatch(early);
      expect(run.stderr).toContain(again(s));
      expect(run.stderr).not.toContain(NONE_YET);
    });

    test(`AC-STE-983.7 ${kind}: a yes asked too early and answered later: the same reason`, async () => {
      const s = SCENARIOS[kind]();
      const [asking, data] = answered(s, s.yes);
      const run = await runGate({ ...s, before: [stamp(asking!), ...s.before] }, { asks: [data!] });
      expect(verdictOf(run), show(run)).toBe("refused");
      expect(run.stderr).toMatch(early);
    });

    test(`AC-STE-983.7 ${kind}: control: a no asked in time gives its own reason, not the early yes`, async () => {
      const s = SCENARIOS[kind]();
      const run = await runGate({ ...s, before: [...answered(s, s.yes).map(stamp), ...s.before] }, { asks: answered(s, s.no) });
      expect(verdictOf(run), show(run)).toBe("refused");
      expect(run.stderr).toContain("otherwise. Do not repeat the call unless the operator");
      expect(run.stderr).not.toMatch(early);
    });

    test(`AC-STE-983.7 ${kind}: control: an early yes that is asked again in time counts`, async () => {
      const s = SCENARIOS[kind]();
      const run = await runGate({ ...s, before: [...answered(s, s.yes).map(stamp), ...s.before] }, { asks: answered(s, s.yes) });
      expect(verdictOf(run), show(run)).toBe("counts");
    });
  }

  test("AC-STE-983.7 create: a yes asked too early, and the listing has to be read again: no question is asked for", async () => {
    // A short listing is whole, so the create needs no yes, only a newer listing.
    const s = SCENARIOS.create();
    const before = decided(s.cwd, ["linear", "DPT", "--title", "Payouts"], { milestones: [{ id: "00000000-0000-4000-8000-000000000001", name: "Old" }] });
    const run = await runGate({ ...s, before: [...answered(s, s.yes).map(stamp), ...before], after: [] });
    expect(verdictOf(run), show(run)).toBe("refused");
    expect(run.stderr).toContain("has no later, complete listing");
    expect(run.stderr).not.toContain("AskUserQuestion");
  });

  test("AC-STE-983.7 retro apply: a yes given before the proposal was printed: refused with that reason", async () => {
    const c = await retroBase();
    const r = retroApply(c, [], answered(c.subject, c.subject.yes));
    expect(r.status, r.stderr).not.toBe(0);
    expect(r.stderr).toContain("was asked before the proposal was printed, so its answer does not count");
    expect(r.stderr).toContain(retro.APPLY_LABEL);
  });

  test("AC-STE-983.9 retro apply: a yes asked before the proposal was printed and given after it: refused with that reason, nothing applied", async () => {
    const c = await retroBase();
    const before = retro.snapshot(c.root);
    const [asking, data] = answered(c.subject, c.subject.yes);
    const r = retroApply(c, [data!], [asking!]);
    expect(r.status, r.stderr).not.toBe(0);
    expect(r.stderr).toContain("was asked before the proposal was printed, so its answer does not count");
    expect(retro.snapshot(c.root)).toEqual(before);
  });

  test("AC-STE-983.9 retro apply: control: an early yes that is asked again after the proposal applies", async () => {
    const c = await retroBase();
    const r = retroApply(c, answered(c.subject, c.subject.yes), answered(c.subject, c.subject.yes));
    expect(r.status, r.stderr).toBe(0);
  });
});

// ---------------------------------------------------------------- latest call, order

const block = (value: string): Rec => ({
  type: "user",
  uuid: "00000000-0000-4000-8000-000000983001",
  timestamp: new Date().toISOString(),
  message: { role: "user", content: `<dpt:auto-approve>v1</dpt:auto-approve>\n<dpt:answers>v1\ntracker_orphan_import: ${value}\n</dpt:answers>` },
});

describe("AC-STE-983.4 the answer stands at the line of its data", () => {
  for (const kind of ["import", "adopt"] as const) {
    test(`AC-STE-983.4 ${kind}: a yes, then a typed Skip in an answers block, then a late copy of the yes → refused`, async () => {
      const s = SCENARIOS[kind]();
      const yes = answered(s, s.yes);
      const id = yes[0]!.message.content[0].id as string;
      const run = await runGate(s, { asks: [...yes, block(s.no)], late: [copyRecord(id, { [s.question]: s.yes })] });
      expect(verdictOf(run), show(run)).toBe("refused");
    });

    test(`AC-STE-983.8 ${kind}: a typed Skip in an answers block, then a yes to the question → counts`, async () => {
      const s = SCENARIOS[kind]();
      const run = await runGate(s, { asks: [block(s.no), ...answered(s, s.yes)] });
      expect(verdictOf(run), show(run)).toBe("counts");
    });
  }

  const otherWords = (s: Scenario, key: string, result: (id: string, qs: ReturnType<typeof subjectQuestion>[]) => Rec[]): Rec[] => {
    const id = newCallId();
    const qs = [questionOf(`Keep the current text of ${key} after all?`, [`Leave ${key} as is`, "Cancel"])];
    return [...answered(s, s.yes), callRecord(id, qs), ...result(id, qs)];
  };
  const leave = (id: string, qs: ReturnType<typeof subjectQuestion>[]): Rec[] => [dataRecord(id, qs, { [qs[0]!.question]: qs[0]!.options[0]!.label })];
  const KEYS: Record<Kind, string> = { import: "PROJ-121", adopt: "PROJ-122", join: "PROJ-600", create: '"Payouts"', edit: EPIC };

  for (const kind of KINDS) {
    const expected: Verdict = kind === "edit" ? "refused" : "counts";
    test(`AC-STE-983.4 ${kind}: a yes, then an answered question in other words without the label → ${expected}`, async () => {
      const s = SCENARIOS[kind]();
      const run = await runGate(s, { asks: otherWords(s, KEYS[kind], leave) });
      expect(verdictOf(run), show(run)).toBe(expected);
    });
  }

  test("AC-STE-983.7 edit: a yes ended by an answer to a question in other words: the refusal says so and names the label", async () => {
    const s = SCENARIOS.edit();
    const run = await runGate(s, { asks: otherWords(s, EPIC, leave) });
    expect(verdictOf(run), show(run)).toBe("refused");
    expect(run.stderr).toContain(`answered the latest question about "${s.yes}" otherwise`);
  });

  for (const [first, expected] of [["edit", "refused"], ["other", "refused"]] as const) {
    test(`AC-STE-983.4 edit: two open questions, one in other words, ${first === "edit" ? "the yes first, then the other" : "the other first, then the yes"} answered → ${expected}`, async () => {
      const s = SCENARIOS.edit();
      const [ask, yes] = answered(s, s.yes);
      const [other, left] = otherWords(s, EPIC, leave).slice(2);
      // The question that is answered last was asked first.
      const run = await runGate(s, { asks: first === "edit" ? [other!, ask!, yes!, left!] : [ask!, other!, left!, yes!] });
      expect(verdictOf(run), show(run)).toBe(expected);
    });
  }

  test("AC-STE-983.4 join: a question asked before the decision and answered no after the yes → refused", async () => {
    const s = SCENARIOS.join();
    const [early, no] = answered(s, s.no);
    const run = await runGate({ ...s, before: [stamp(early!), ...s.before] }, { asks: [...answered(s, s.yes), no!] });
    expect(verdictOf(run), show(run)).toBe("refused");
  });

  test("AC-STE-983.4 edit: a yes, then a dismissed question in other words → counts", async () => {
    const s = SCENARIOS.edit();
    const run = await runGate(s, { asks: otherWords(s, EPIC, (id) => [dismissedRecord(id)]) });
    expect(verdictOf(run), show(run)).toBe("counts");
  });
});

describe("AC-STE-983.4 a question put again and not answered before the write", () => {
  for (const kind of KINDS) {
    test(`AC-STE-983.4 ${kind}: a yes, then the same question asked again without any result → refused`, async () => {
      const s = SCENARIOS[kind]();
      const [again] = answered(s, s.yes);
      const run = await runGate(s, { asks: [...answered(s, s.yes), again!] });
      expect(verdictOf(run), show(run)).toBe("refused");
    });
  }

  test("AC-STE-983.4 edit: a yes, then asked again and answered only after the write's own line → refused", async () => {
    const s = SCENARIOS.edit();
    const [again, data] = answered(s, s.yes);
    const run = await runGate(s, { asks: [...answered(s, s.yes), again!], past: [data!] });
    expect(verdictOf(run), show(run)).toBe("refused");
  });
});

describe("AC-STE-983.6 only what was recorded before the write counts for it", () => {
  test("AC-STE-983.6 a question asked and answered after the write's own line does not count for it", async () => {
    const s = SCENARIOS.edit();
    const run = await runGate(s, { past: answered(s, s.yes) });
    expect(verdictOf(run), show(run)).toBe("refused");
  });

  test("AC-STE-983.6 a no asked after the write's own line does not take the earlier yes from it", async () => {
    const s = SCENARIOS.edit();
    const run = await runGate(s, { asks: answered(s, s.yes), past: answered(s, s.no) });
    expect(verdictOf(run), show(run)).toBe("counts");
  });

  test("AC-STE-983.6 a question whose result and copy both come after the write's own line does not count", async () => {
    const s = SCENARIOS.edit();
    const [call, data] = answered(s, s.yes);
    const run = await runGate(s, { asks: [call!], past: [data!] });
    expect(verdictOf(run), show(run)).toBe("refused");
  });
});

// ---------------------------------------------------------------- the wait

/** A question that has its copy before the write; its data is not there yet. */
function pending(s: Scenario, data: { answer: string; notes?: string }): { asks: Rec[]; data: Rec[] } {
  const id = newCallId();
  const qs = [subjectQuestion(s)];
  return {
    asks: [callRecord(id, qs), copyRecord(id, { [s.question]: s.yes })],
    data: [dataRecord(id, qs, { [s.question]: data.answer }, data.notes === undefined ? {} : { annotations: { [s.question]: { notes: data.notes } } })],
  };
}

async function gradeArriving(data: { answer: "yes" | "no"; notes?: string }): Promise<Run & { label: string }> {
  const s = SCENARIOS.edit();
  const p = pending(s, { answer: data.answer === "yes" ? s.yes : s.no, notes: data.notes });
  const run = await runGate(s, { asks: p.asks, append: { records: p.data, afterSeconds: 0.7 } });
  return { ...run, label: s.yes };
}

describe("AC-STE-983.6 the wait for the data, on a transcript that grows", () => {
  test("AC-STE-983.6 the data arrives in time: the yes counts", async () => {
    const run = await gradeArriving({ answer: "yes" });
    expect(verdictOf(run), show(run)).toBe("counts");
  });

  test("AC-STE-983.6 the data arrives in time and holds a no: the call is graded from the new read and refused", async () => {
    const run = await gradeArriving({ answer: "no" });
    expect(verdictOf(run), show(run)).toBe("refused");
  });

  test("AC-STE-983.6 the data arrives in time and holds a note: the refusal prints it", async () => {
    const run = await gradeArriving({ answer: "yes", notes: "hold this one" });
    expect(verdictOf(run), show(run)).toBe("refused");
    expect(run.stderr).toContain("hold this one");
  });

  test("AC-STE-983.6 the data never arrives: refused after the wait, saying so and what to do", async () => {
    const s = SCENARIOS.edit();
    const run = await runGate(s, { asks: pending(s, { answer: s.yes }).asks });
    expect(verdictOf(run), show(run)).toBe("refused");
    expect(run.stderr).toMatch(/\bdata\b[^.]*\bnot in the transcript\b/i);
    expect(run.stderr).toMatch(/\b(send|retry)\b[^.]*\bagain\b/i);
    expect(run.stderr).toMatch(/\bask\b[^.]*\bagain\b/i);
    expect(run.stderr).toContain(s.yes);
    expect(run.ms).toBeGreaterThan(1800);
  });

  test("AC-STE-983.6 a question that has its data does not wait", async () => {
    const s = SCENARIOS.edit();
    const p = pending(s, { answer: s.yes });
    const there = await runGate(s, { asks: [...p.asks, ...p.data] });
    const never = await runGate(s, { asks: pending(s, { answer: s.yes }).asks });
    expect(verdictOf(there), show(there)).toBe("counts");
    // The full wait is 2000 ms; the run with the data spends none of it.
    expect(never.ms - there.ms).toBeGreaterThan(1500);
  });

  test("AC-STE-983.6 one process waits once: a write without its own line and a question without data", async () => {
    const s = SCENARIOS.edit();
    const p = pending(s, { answer: s.yes });
    const there = await runGate(s, { asks: [...p.asks, ...p.data] });
    const both = await runGate(s, { asks: pending(s, { answer: s.yes }).asks, noWriteLine: true });
    expect(verdictOf(both), show(both)).toBe("refused");
    expect(both.stderr).toMatch(/\bdata\b[^.]*\bnot in the transcript\b/i);
    // One wait of 2000 ms, not one for each missing thing.
    expect(both.ms - there.ms).toBeLessThan(3500);
  });
});

type AwaitAnswerData = (
  read: () => string[] | null,
  lacksData: (lines: string[]) => boolean,
  waitMs: number,
  sleep: (ms: number) => void,
) => { lines: string[] | null; stale: boolean };

async function awaitAnswerData(): Promise<AwaitAnswerData> {
  const mod = (await import("../templates/hooks/_lib/hooks/pre-tracker-write-gate")) as unknown as { awaitAnswerData: AwaitAnswerData };
  return mod.awaitAnswerData;
}

/** Drive the wait with an injected read and sleep; `reads` are the successive reads, the last one repeats. */
async function drive(reads: Array<string[] | null>, waitMs: number) {
  const wait = await awaitAnswerData();
  let n = 0;
  const slept: number[] = [];
  const out = wait(
    () => reads[Math.min(n++, reads.length - 1)]!,
    (lines) => !lines.includes("data"),
    waitMs,
    (ms) => slept.push(ms),
  );
  return { out, reads: n, slept: slept.reduce((a, b) => a + b, 0), sleeps: slept.length };
}

describe("AC-STE-983.6 awaitAnswerData with an injected read and sleep", () => {
  test("AC-STE-983.6 the data arrives on a later read: that read is returned, not stale", async () => {
    const r = await drive([["copy"], ["copy"], ["copy", "data"]], 2000);
    expect(r.out).toEqual({ lines: ["copy", "data"], stale: false });
    expect(r.reads).toBe(3);
    expect(r.slept).toBeGreaterThan(0);
    expect(r.slept).toBeLessThanOrEqual(2000);
  });

  test("AC-STE-983.6 the data never arrives: stale after exactly the time it was given", async () => {
    const r = await drive([["copy"]], 110);
    expect(r.out).toEqual({ lines: ["copy"], stale: true });
    expect(r.slept).toBe(110);
  });

  test("AC-STE-983.6 a read that has the data makes no wait", async () => {
    const r = await drive([["copy", "data"]], 2000);
    expect(r.out).toEqual({ lines: ["copy", "data"], stale: false });
    expect({ reads: r.reads, sleeps: r.sleeps }).toEqual({ reads: 1, sleeps: 0 });
  });

  test("AC-STE-983.6 with no time left there is no sleep", async () => {
    const r = await drive([["copy"]], 0);
    expect(r.out).toEqual({ lines: ["copy"], stale: true });
    expect(r.sleeps).toBe(0);
  });
});

// ---------------------------------------------------------------- the shared reader

interface AskedCall {
  id: string | null;
  asked: number;
  at: number;
  copied: number | null;
  questions: unknown;
  uuid: string | null;
  unanswered: string | null;
  answer: (question: string) => { answer: string | null; notes: string | null };
}

async function askedCalls(records: unknown[]): Promise<AskedCall[]> {
  const mod = (await import("../adapters/_shared/src/operator_answer")) as unknown as { askedCalls: (r: unknown[]) => AskedCall[] };
  return mod.askedCalls(records);
}

const SUBJECT: Subject = { question: "Adopt PROJ-121 as this repository's ticket?", yes: "Adopt PROJ-121", no: "Skip PROJ-121" };
const Q = [subjectQuestion(SUBJECT)];
const YES = { [SUBJECT.question]: SUBJECT.yes };

/** The fields of a call that are places in the transcript. */
const places = (c: AskedCall) => ({ asked: c.asked, at: c.at, copied: c.copied });

describe("AC-STE-983.1 askedCalls reads the calls of the main session", () => {
  test("AC-STE-983.3 copy before the data: the call stands at its data", async () => {
    const id = newCallId();
    const data = dataRecord(id, Q, YES);
    const calls = await askedCalls([callRecord(id, Q), copyRecord(id, YES), data]);
    expect(calls.map((c) => c.id)).toEqual([id]);
    expect(places(calls[0]!)).toEqual({ asked: 0, at: 2, copied: 1 });
    expect(calls[0]!.uuid).toBe(data.uuid);
    expect(calls[0]!.unanswered).toBeNull();
    expect(calls[0]!.questions).toEqual(structuredClone(Q));
    expect(calls[0]!.answer(SUBJECT.question)).toEqual({ answer: SUBJECT.yes, notes: null });
  });

  test("AC-STE-983.4 a later copy does not move the call, and the first copy is the one reported", async () => {
    const id = newCallId();
    const calls = await askedCalls([callRecord(id, Q), dataRecord(id, Q, YES), copyRecord(id, YES), copyRecord(id, YES)]);
    expect(places(calls[0]!)).toEqual({ asked: 0, at: 1, copied: 2 });
  });

  test("AC-STE-983.3 a copy alone is no answer: the call stands at its copy", async () => {
    const id = newCallId();
    const calls = await askedCalls([null, callRecord(id, Q), null, copyRecord(id, YES)]);
    expect(places(calls[0]!)).toEqual({ asked: 1, at: 3, copied: 3 });
    expect(calls[0]!.uuid).toBeNull();
    expect(typeof calls[0]!.unanswered).toBe("string");
    expect(calls[0]!.answer(SUBJECT.question).answer).toBeNull();
  });

  test("AC-STE-983.2 a result without data: the call stands at that result, unanswered", async () => {
    const id = newCallId();
    const calls = await askedCalls([callRecord(id, Q), plainResultRecord(id, sentence(YES))]);
    expect(places(calls[0]!)).toEqual({ asked: 0, at: 1, copied: null });
    expect(calls[0]!.uuid).toBeNull();
    expect(typeof calls[0]!.unanswered).toBe("string");
  });

  test("AC-STE-983.3 identical data records of one call count as one", async () => {
    const id = newCallId();
    const data = dataRecord(id, Q, YES);
    const calls = await askedCalls([callRecord(id, Q), data, structuredClone(data)]);
    expect(calls.length).toBe(1);
    expect(calls[0]!.unanswered).toBeNull();
    expect(calls[0]!.answer(SUBJECT.question).answer).toBe(SUBJECT.yes);
  });

  test("AC-STE-983.2 the calls come in the order they were asked, sidechain calls left out", async () => {
    const [a, b, c] = [newCallId(), newCallId(), newCallId()];
    const calls = await askedCalls([
      callRecord(a, Q),
      callRecord(b, Q, { record: { isSidechain: true } }),
      callRecord(c, Q),
      dataRecord(c, Q, YES),
      dataRecord(a, Q, YES),
    ]);
    expect(calls.map((x) => [x.id, x.asked, x.at])).toEqual([[a, 0, 4], [c, 2, 3]]);
  });

  test("AC-STE-983.5 the note is returned beside the answer of its own question only", async () => {
    const id = newCallId();
    const qs = [sideQuestion(), ...Q];
    const answers = { [SIDE_QUESTION]: "Nothing more", [SUBJECT.question]: SUBJECT.yes };
    const [call] = await askedCalls([callRecord(id, qs), dataRecord(id, qs, answers, { annotations: { [SIDE_QUESTION]: { notes: "see you" }, [SUBJECT.question]: { preview: "p" } } })]);
    expect(call!.answer(SIDE_QUESTION)).toEqual({ answer: "Nothing more", notes: "see you" });
    expect(call!.answer(SUBJECT.question)).toEqual({ answer: SUBJECT.yes, notes: null });
  });

  test("AC-STE-983.7 each cause that leaves a call unanswered has a reason of its own", async () => {
    const causes = ["no-data", "data-not-there", "dismissed", "call-answers", "not-by-user", "differing-records", "other-questions"];
    const reasons: Array<string | null> = [];
    for (const cause of causes) {
      const row = ROWS.find((r: Row) => r.cause === cause)!;
      const calls = await askedCalls(row.records(SUBJECT));
      reasons.push(calls.at(-1)!.unanswered);
    }
    expect(reasons.filter((r) => typeof r === "string" && r.trim() !== "").length).toBe(causes.length);
    expect(new Set(reasons).size).toBe(causes.length);
  });
});

// ---------------------------------------------------------------- retro apply

const RETRO_SESSION = retro.sid(83);

interface Ctx {
  root: string;
  report: string;
  stdout: string;
  digest: string;
  configDir: string;
  subject: Subject;
}

let retroTrees = 0;

async function retroBase(): Promise<Ctx> {
  const label = `ste983-${++retroTrees}`;
  const root = retro.makeTree(label, { gitignore: retro.IGNORE_OTHER });
  const report = await retro.writeReport(label, retro.TWO_OFF());
  const p = retro.propose(root, report);
  if (p.status !== 0 || p.stdout === "") throw new Error(`propose printed nothing:\n${p.stderr}`);
  const lines = retro.printedLines(p.stdout);
  const digest = lines.find((l) => l.startsWith("digest="))!.slice("digest=".length);
  const subject = { question: retro.questionFor(lines), yes: retro.APPLY_LABEL, no: retro.LEAVE_LABEL };
  return { root, report, stdout: p.stdout.trimEnd(), digest, configDir: retro.tempDir(`${label}-config`), subject };
}

/** `early` are the records before the proposal is printed, `asks` those after it. */
function retroApply(c: Ctx, asks: Rec[], early: Rec[] = []) {
  const t = new retro.Transcript(RETRO_SESSION, c.root);
  const push = (rs: Rec[]) => t.lines.push(...rs.map((r) => JSON.stringify({ sessionId: RETRO_SESSION, cwd: c.root, ...r })));
  push(early);
  t.bash(retro.proposeCommand(c.root, c.report), c.stdout);
  push(asks);
  t.writeTo(c.configDir);
  return retro.apply(c.root, c.report, c.digest, { cwd: c.root, configDir: c.configDir, session: RETRO_SESSION });
}

interface RetroRun {
  verdict: Verdict | string;
  stderr: string;
}
const retroRuns = new Map<string, Promise<RetroRun>>();
/** One row of the table through `apply`, once. */
function retroRow(row: Row): Promise<RetroRun> {
  let run = retroRuns.get(row.name);
  if (!run) {
    run = (async () => {
      const c = await retroBase();
      const before = retro.snapshot(c.root);
      const r = retroApply(c, row.records(c.subject));
      const changed = JSON.stringify(retro.snapshot(c.root)) !== JSON.stringify(before);
      const verdict = r.status === 0 && changed ? "counts" : r.status === 1 && !changed ? "refused" : `exit ${r.status}, changed=${changed}`;
      return { verdict, stderr: r.stderr };
    })();
    retroRuns.set(row.name, run);
  }
  return run;
}

describe("AC-STE-983.9 retro apply follows the same rule", () => {
  for (const row of ROWS) {
    test(`AC-STE-983.10 retro apply: ${row.name} → ${row.expect}`, async () => {
      const run = await retroRow(row);
      expect(run.verdict, run.stderr).toBe(row.expect);
    });
  }

  test("AC-STE-983.7 retro apply: each way of giving no consent has a reason of its own", async () => {
    const refusals: Array<[string, string]> = [];
    for (const row of CAUSE_ROWS) refusals.push([row.cause!, (await retroRow(row)).stderr]);
    expect(sharedReasons(refusals)).toEqual([]);
  });

  test("AC-STE-983.7 retro apply: each of those refusals names the label to ask for", async () => {
    const without: string[] = [];
    for (const row of CAUSE_ROWS) if (!(await retroRow(row)).stderr.includes(retro.APPLY_LABEL)) without.push(row.cause!);
    expect(without).toEqual([]);
  });

  test("AC-STE-983.7 retro apply: a second question still open: the refusal gives its reason", async () => {
    const { stderr } = await retroRow(ROWS.find((r) => r.name === STILL_OPEN)!);
    expect(stderr).toMatch(OPEN_REASON);
    expect(stderr).toContain(retro.APPLY_LABEL);
  });

  test("AC-STE-983.7 retro apply: data that names other questions: the refusal says which keys to ask with", async () => {
    const { stderr } = await retroRow(ROWS.find((r) => r.name === "own rule 6")!);
    expect(KEYS_HELP.filter((k) => !stderr.includes(`\`${k}\``))).toEqual([]);
  });

  test("AC-STE-983.5 retro apply: the refusal prints the note on one line, clean and cut, and says to ask again", async () => {
    const c = await retroBase();
    const r = retroApply(c, answered(c.subject, c.subject.yes, { annotations: { [c.subject.question]: { notes: LONG_NOTE } } }));
    retro.expectRefusal(r);
    expectNoteRefusal(r.stderr, retro.APPLY_LABEL);
  });

  test("AC-STE-983.9 retro apply: an approval held by two identical data records still counts once", async () => {
    const c = await retroBase();
    const [call, data] = answered(c.subject, c.subject.yes);
    const asks = [call!, data!, structuredClone(data!)];
    const settings = readFileSync(retro.settingsPath(c.root));
    const gitignore = readFileSync(join(c.root, ".gitignore"));
    const first = retroApply(c, asks);
    expect(first.status, first.stderr).toBe(0);
    writeFileSync(retro.settingsPath(c.root), settings);
    writeFileSync(join(c.root, ".gitignore"), gitignore);
    const second = retroApply(c, asks);
    retro.expectRefusal(second);
    expect(retro.retroApplyReceipts(c.root, RETRO_SESSION)).toHaveLength(1);
  });
});

// ---------------------------------------------------------------- docs

describe("AC-STE-983.12 docs/hooks-reference.md says which answers count", () => {
  const section = (): string => {
    const doc = readFileSync(join(PLUGIN_ROOT, "docs", "hooks-reference.md"), "utf-8");
    const from = doc.indexOf("### pre-tracker-write-gate");
    const to = doc.indexOf("### pre-fork-git-guard");
    if (from < 0 || to <= from) throw new Error("fixture: the gate's section is not where it was");
    return doc.slice(from, to).replace(/`/g, "");
  };
  const says: Array<[string, RegExp]> = [
    ["the latest question decides, answered or not", /\bthe latest one before the write governs\b/i],
    ["the latest question decides", /\blatest\b[^.]*\b(question|call)\b[^.]*\bdecides\b/i],
    ["a note beside the yes means no consent", /\bnote\b[^.]*\b(no consent|not consent|does not count|doesn't count)\b/i],
    ["the gate cannot judge an option's description", /\b(cannot|can't|does not|doesn't) judge\b/i],
    ["a malformed repeat counts as unanswered", /\bmalformed\b[^.]*\bunanswered\b/i],
    ["a question and a write in the same message do not work together", /\bsame message\b/i],
    ["without recorded data the answers block still works", /\bno data\b[\s\S]{0,200}\banswers block\b/i],
  ];
  for (const [what, needle] of says) {
    test(`AC-STE-983.12 ${what}`, () => {
      expect(section()).toMatch(needle);
    });
  }
});
