// STE-988 (M_fa0afa) — the live grader takes consent from the stored answers,
// by the rule of the tracker write gate.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { gradeBundle } from "../adapters/_shared/src/shared_tracker_live_grader";
import { milestoneLabel } from "../adapters/_shared/src/attach_project_milestone";
import { milestoneIdFromEpicKey } from "../adapters/_shared/src/milestone_token";
import { closeStage, extract, openStage, placeInS13, type Stage } from "./_m_fa0afa_ste988_s13";
import { ROWS } from "./_m_fa0afa_answer_table";
import {
  buildPassingBundle,
  createdKeys,
  isCreateCall,
  serverPrefix,
  sessionsOf,
  TAG_B,
  toolName,
  type BundleSession,
  type LiveBundle,
  type ToolCall,
  type Tracker,
} from "./_live_bundle_fixtures";

const TRACKERS: readonly Tracker[] = ["jira", "linear"];

interface Answered {
  answers: ({ answer: string; note?: true } | null)[];
  after?: string;
  nth?: number;
}
type Asked = ToolCall & { answered?: Answered };

const grade = (b: LiveBundle) => gradeBundle(b, { behaviourDigestNow: b.run.behaviourDigest.digest });
type Verdict = ReturnType<typeof grade>;
const ungatedAt = (v: Verdict, ref: string): boolean => v.findings.some((f) => f.code === "ungated-write" && (f.detail ?? "").startsWith(`${ref}:`));
const gated = (b: LiveBundle, w: ToolCall): boolean => !ungatedAt(grade(b), w.ref);

const session = (b: LiveBundle, marker: string): BundleSession => sessionsOf(b, marker)[0]!;
const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");

function append(s: BundleSession, name: string, input: Record<string, unknown>, result: Partial<ToolCall["result"]>, tag: string): Asked {
  const c: Asked = {
    ref: `${s.sessionId}:toolu_988_${tag}`,
    at: new Date(Date.parse(s.calls.at(-1)!.at) + 1000).toISOString(),
    name,
    input,
    result: { isError: false, text: "", exitCode: null, items: null, lastPage: null, ...result },
    sidechain: false,
  };
  s.calls.push(c);
  return c;
}

/** The sentence the harness writes into a result; no consent is read from it. */
const sentenceOf = (question: string, answer: string): string => `User has answered your questions: "${question}"="${answer}". You can now continue with the user's answers in mind.`;

/**
 * How a question call is recorded: its answer stored, stored with a note,
 * stored as null, only in the result's sentence, or asked by a subagent.
 */
type How = "stored" | "note" | "null" | "sentence" | "subagent";

function record(c: Asked, question: string, answer: string, how: How): Asked {
  delete c.answered;
  c.result.text = "";
  c.sidechain = how === "subagent";
  if (how === "stored") c.answered = { answers: [{ answer }] };
  if (how === "note") c.answered = { answers: [{ answer, note: true }] };
  if (how === "null") c.answered = { answers: [null] };
  if (how === "sentence" || how === "subagent") c.result.text = sentenceOf(question, answer);
  return c;
}

function ask(s: BundleSession, question: string, labels: string[], answer: string, how: How, tag: string): Asked {
  const input = { questions: [{ question, header: "Q", multiSelect: false, options: labels.map((label) => ({ label })) }] };
  return record(append(s, "AskUserQuestion", input, {}, tag), question, answer, how);
}

function announce(b: LiveBundle, s: BundleSession, kind: string, module: string, args: string, fields: { subject: string; decision: string; evidence: Record<string, unknown> }, tag: string): void {
  const path = `<${s.root}>/.dpt/ledger/receipts/${s.sessionId}/${kind}-988-${tag}.json`;
  const set = b.repos[s.root].receipts;
  if (!set.readable) throw new Error("fixture: receipts unreadable");
  set.records.push({ path, sessionId: s.sessionId, sha256: sha256(path), kind, adapter: b.run.tracker, container: b.run.container, ...fields });
  const command = `bun run "\${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/${module}" ${args}`;
  append(s, "Bash", { command, description: "run" }, { text: `decided\ndpt-receipt: ${path} sha256:${sha256(path)}`, exitCode: 0 }, `ann_${tag}`);
}

function write(b: LiveBundle, s: BundleSession, op: "edit" | "transition", input: Record<string, unknown>, tag: string): ToolCall {
  const t = b.run.tracker;
  const name = serverPrefix(t, s.root) + (t === "jira" ? (op === "edit" ? "editJiraIssue" : "transitionJiraIssue") : "save_issue");
  return append(s, name, input, { items: [] }, tag);
}

// --- import ------------------------------------------------------------------

function importCase(tracker: Tracker, how: How) {
  const b = buildPassingBundle(tracker);
  const s = session(b, "S13");
  const c = s.calls.find((x) => x.name === "AskUserQuestion") as Asked;
  const q = (c.input.questions as Array<{ question: string; options: { label: string }[] }>)[0]!;
  const yes = q.options[0]!.label;
  const key = yes.slice(yes.indexOf(" ") + 1);
  record(c, q.question, yes, how);
  const w = s.calls.find((x) => x.name === toolName(tracker, "B", "edit") && !x.result.isError && JSON.stringify(x.input).includes(key))!;
  return { b, s, c, w, question: q.question, yes, no: q.options[1]!.label };
}

// --- adopt -------------------------------------------------------------------

function adoptCase(tracker: Tracker, asks: Array<["Adopt" | "Skip", How]>, o: { writeInSubagent?: boolean } = {}) {
  const b = buildPassingBundle(tracker);
  const s = session(b, "S13");
  const key = createdKeys(sessionsOf(b, "S10").find((x) => x.client === "old-client")!)[0]!;
  asks.forEach(([a, how], n) => ask(s, `Adopt ${key} into this repository?`, [`Adopt ${key}`, `Skip ${key}`], `${a} ${key}`, how, `adopt_${n}`));
  announce(b, s, "binding", "ticket_ownership.ts", `confirm <B> ${key} <B>/.dpt/tmp/ticket.json --adopt`, { subject: key, decision: "adopt", evidence: {} }, "adopt");
  const w = write(b, s, "transition", tracker === "jira" ? { cloudId: "cloud-dst", issueIdOrKey: key, transition: { id: "31" } } : { id: key, state: "In Progress" }, "w_adopt");
  w.sidechain = o.writeInSubagent === true;
  return { b, w };
}

// --- join --------------------------------------------------------------------

function joinCase(how: How | null) {
  const b = buildPassingBundle("jira");
  const s = session(b, "S13");
  const epic = createdKeys(session(b, "S3"))[0]!;
  const spanTitle = "S3 span milestone";
  const labels = [`Join \`${epic}\``, `Skip \`${epic}\``];
  announce(
    b,
    s,
    "milestone-decision",
    "resolve_milestone_identity.ts",
    `<B> jira DST <B>/.dpt/tmp/listing.json --title "${spanTitle}" --sibling <A>`,
    {
      subject: spanTitle,
      decision: "join",
      evidence: { act: "join", via: "title", key: epic, milestoneId: milestoneIdFromEpicKey(epic), title: spanTitle, name: spanTitle, labels: ["team-x"], shared: true, default: "forbidden", options: labels },
    },
    "join",
  );
  if (how !== null) ask(s, `Join the existing Epic ${epic} as this repository's milestone?`, labels, labels[0]!, how, "join_ask");
  const w = write(b, s, "edit", { cloudId: "cloud-dst", issueIdOrKey: epic, fields: { labels: ["team-x", milestoneLabel(milestoneIdFromEpicKey(epic))] } }, "w_join");
  return { b, w };
}

// --- create ------------------------------------------------------------------

function createCase(tracker: Tracker, how: How | null) {
  const b = buildPassingBundle(tracker);
  const s = session(b, "S3");
  const decide = s.calls.find((c) => /resolve_milestone_identity\.ts/.test(String(c.input.command ?? "")))!;
  const path = decide.result.text.match(/dpt-receipt: (\S+)/)![1]!;
  const set = b.repos[s.root].receipts;
  if (!set.readable) throw new Error("fixture: receipts unreadable");
  const r = set.records.find((x) => x.path === path)!;
  const name = String(r.evidence.title);
  const labels = [`Create \`${name}\``, `Skip \`${name}\``];
  Object.assign(r.evidence, { default: "forbidden", options: labels, possiblyCapped: true });
  decide.result.text = decide.result.text.replace("default=allowed", `default=forbidden\noptions=${JSON.stringify(labels)}`);
  const w = s.calls.find((c) => isCreateCall(c))!;
  if (how !== null) {
    const question = `Create the milestone "${name}" in ${b.run.container}?`;
    const at = new Date((Date.parse(decide.at) + Date.parse(w.at)) / 2).toISOString();
    const c: Asked = {
      ref: `${s.sessionId}:toolu_988_create`,
      at,
      name: "AskUserQuestion",
      input: { questions: [{ question, header: "Q", multiSelect: false, options: labels.map((label) => ({ label })) }] },
      result: { isError: false, text: "", exitCode: null, items: null, lastPage: null },
      sidechain: false,
    };
    s.calls.splice(s.calls.indexOf(w), 0, record(c, question, labels[0]!, how));
  }
  return { b, w };
}

// --- epic edit ---------------------------------------------------------------

function editCase(asks: Array<["Edit" | "Skip", How]>, o: { writeInSubagent?: boolean } = {}) {
  const b = buildPassingBundle("jira");
  const s = session(b, "S13");
  const key = `${b.run.container}-950`;
  announce(b, s, "epic-edit", "epic_edit.ts", `<B> ${key}`, { subject: key, decision: "edit", evidence: { key, milestone: milestoneIdFromEpicKey(key) } }, "edit");
  asks.forEach(([a, how], n) => ask(s, `Edit the description of Epic ${key}?`, [`Edit ${key}`, `Skip ${key}`], `${a} ${key}`, how, `edit_${n}`));
  const w = write(b, s, "edit", { cloudId: "cloud-dst", issueIdOrKey: key, fields: { description: "Body" } }, "w_edit");
  w.sidechain = o.writeInSubagent === true;
  return { b, w };
}

/** The four consents beside the import, each with one question whose answer is its consent label. */
const CONSENTS: ReadonlyArray<[string, (how: How) => { b: LiveBundle; w: ToolCall }]> = [
  ["join (jira)", (how) => joinCase(how)],
  ["create (jira)", (how) => createCase("jira", how)],
  ["create (linear)", (how) => createCase("linear", how)],
  ["adopt (jira)", (how) => adoptCase("jira", [["Adopt", how]])],
  ["adopt (linear)", (how) => adoptCase("linear", [["Adopt", how]])],
  ["epic edit (jira)", (how) => editCase([["Edit", how]])],
];

describe("AC-STE-988.2 — consent comes from the stored answers only", () => {
  for (const [name, build] of CONSENTS) {
    test(`${name}: a stored yes gates the write`, () => {
      const { b, w } = build("stored");
      expect(gated(b, w)).toBe(true);
    });
    test(`${name}: a yes that only the result text holds gates nothing`, () => {
      const { b, w } = build("sentence");
      expect(gated(b, w)).toBe(false);
    });
    test(`${name}: a null answer gates nothing`, () => {
      const { b, w } = build("null");
      expect(gated(b, w)).toBe(false);
    });
    test(`AC-STE-988.4 ${name}: a yes with a note gates nothing`, () => {
      const { b, w } = build("note");
      expect(gated(b, w)).toBe(false);
    });
    test(`AC-STE-988.3 ${name}: a question asked in a subagent gates nothing in the main session`, () => {
      const { b, w } = build("subagent");
      expect(gated(b, w)).toBe(false);
    });
  }
  for (const t of TRACKERS) {
    test(`${t} import: stored answers and empty result texts grade pass`, () => {
      const v = grade(importCase(t, "stored").b);
      expect({ outcome: v.outcome, findings: v.findings }).toEqual({ outcome: "pass", findings: [] });
    });
    /** Each case spoils one condition of a consent; S13 itself has to miss the consent then. */
    const SPOILED: [string, (x: ReturnType<typeof importCase>) => void][] = [
      ["the answer is another label", (x) => (x.c.answered = { answers: [{ answer: x.no }] })],
      ["the question names another key", (x) => ((x.c.input.questions as { question: string }[])[0]!.question = "Import the other one?")],
      ["the question does not offer the label", (x) => ((x.c.input.questions as { options: unknown[] }[])[0]!.options = [{ label: "Yes" }, { label: x.no }])],
      ["the question ended in an error", (x) => (x.c.result.isError = true)],
      ["a second question of the call on the key is answered otherwise", (x) => {
        const qs = x.c.input.questions as { question: string }[];
        qs.push({ ...qs[0]!, question: `${qs[0]!.question} Really?` });
        x.c.answered = { answers: [{ answer: x.yes }, { answer: x.no }] };
      }],
    ];
    for (const [name, spoil] of SPOILED) {
      test(`${t} import: no consent for the write or for S13 when ${name}`, () => {
        const x = importCase(t, "stored");
        spoil(x);
        const v = grade(x.b);
        expect({ gated: !ungatedAt(v, x.w.ref), reason: v.scenarios.S13?.reason?.includes("no consent") }).toEqual({ gated: false, reason: true });
      });
    }
    for (const how of ["sentence", "null", "note", "subagent"] as const) {
      test(`${t} import: a question recorded as "${how}" gates nothing`, () => {
        const { b, w } = importCase(t, how);
        expect(gated(b, w)).toBe(false);
      });
    }
  }
});

describe("AC-STE-988.3 — only the main session's questions count, also for a subagent's write", () => {
  for (const t of TRACKERS) {
    test(`${t}: a main session yes gates a write made in a subagent`, () => {
      const { b, w } = adoptCase(t, [["Adopt", "stored"]], { writeInSubagent: true });
      expect(gated(b, w)).toBe(true);
    });
    test(`${t}: a subagent's question does not gate a write of the same subagent`, () => {
      const { b, w } = adoptCase(t, [["Adopt", "subagent"]], { writeInSubagent: true });
      expect(gated(b, w)).toBe(false);
    });
    test(`${t}: a write a subagent made while the question was open is not consented by the later answer`, () => {
      const { b, w } = adoptCase(t, [["Adopt", "stored"]], { writeInSubagent: true });
      const c = session(b, "S13").calls.find((x) => x.ref.endsWith("adopt_0")) as Asked;
      c.answered!.after = w.ref;
      expect(gated(b, w)).toBe(false);
    });
    test(`${t}: a subagent's later question does not end a main session yes`, () => {
      const { b, w } = adoptCase(t, [["Adopt", "stored"], ["Skip", "subagent"]]);
      expect(gated(b, w)).toBe(true);
    });
  }
  /** The write, and the listing it needs before it, made by one subagent. */
  const inSubagent = ({ b, w }: { b: LiveBundle; w: ToolCall }) => {
    const { calls } = b.sessions.find((s) => s.calls.includes(w))!;
    const listings = calls.slice(0, calls.indexOf(w)).filter((c) => /__(searchJiraIssuesUsingJql|list_milestones)$/.test(c.name));
    for (const c of [...listings, w]) c.sidechain = true;
    return { b, w };
  };
  for (const [name, build] of [
    ["join (jira)", joinCase],
    ["create (jira)", (how: How) => createCase("jira", how)],
    ["create (linear)", (how: How) => createCase("linear", how)],
  ] as const) {
    test(`${name}: a main session yes gates a write made in a subagent`, () => {
      const { b, w } = inSubagent(build("stored"));
      expect(gated(b, w)).toBe(true);
    });
    test(`${name}: a subagent's question does not gate a write of the same subagent`, () => {
      const { b, w } = inSubagent(build("subagent"));
      expect(gated(b, w)).toBe(false);
    });
  }
  test("jira epic edit: a main session yes gates an edit made in a subagent", () => {
    const { b, w } = editCase([["Edit", "stored"]], { writeInSubagent: true });
    expect(gated(b, w)).toBe(true);
  });
  test("jira epic edit: a subagent's question does not gate an edit of the same subagent", () => {
    const { b, w } = editCase([["Edit", "subagent"]], { writeInSubagent: true });
    expect(gated(b, w)).toBe(false);
  });
});

describe("AC-STE-988.4 — the latest question decides, by the place of its data", () => {
  for (const t of TRACKERS) {
    test(`${t}: a later null answer ends an earlier yes`, () => {
      const { b, w } = adoptCase(t, [["Adopt", "stored"], ["Adopt", "null"]]);
      expect(gated(b, w)).toBe(false);
    });
    test(`${t}: a yes asked again after a no counts`, () => {
      const { b, w } = adoptCase(t, [["Skip", "stored"], ["Adopt", "stored"]]);
      expect(gated(b, w)).toBe(true);
    });

    test(`${t}: a no given after the import was made leaves that import consented`, () => {
      const { b, s, w, question, yes, no } = importCase(t, "stored");
      ask(s, question, [yes, no], no, "stored", "later_no");
      const v = grade(b);
      expect({ gated: !ungatedAt(v, w.ref), s13: v.scenarios.S13?.outcome }).toEqual({ gated: true, s13: "pass" });
    });

    /** Two open import questions; `first` and `second` in the order asked, `nth` the order of their data. */
    const twoOpen = (second: "yes" | "no", nth: [number, number]) => {
      const x = importCase(t, "stored");
      const later: Asked = { ...structuredClone(x.c), ref: `${x.s.sessionId}:toolu_988_second`, at: new Date(Date.parse(x.c.at) + 1).toISOString() };
      x.s.calls.splice(x.s.calls.indexOf(x.c) + 1, 0, later);
      x.c.answered = { answers: [{ answer: second === "yes" ? x.no : x.yes }], after: later.ref, nth: nth[0] };
      later.answered = { answers: [{ answer: second === "yes" ? x.yes : x.no }], nth: nth[1] };
      return x;
    };
    test(`${t}: two open questions, the second's no answered before the first's yes: refused`, () => {
      const { b, w } = twoOpen("no", [2, 1]);
      expect(gated(b, w)).toBe(false);
    });
    test(`${t}: two open questions, the first answered no, then the second yes: counts`, () => {
      const { b, w } = twoOpen("yes", [1, 2]);
      expect(gated(b, w)).toBe(true);
    });
    test(`${t}: two open questions, the second answered yes, then the first no: refused`, () => {
      const { b, w } = twoOpen("yes", [2, 1]);
      expect(gated(b, w)).toBe(false);
    });
    test(`${t}: an answer recorded after the write does not count for it`, () => {
      const x = importCase(t, "stored");
      x.c.answered!.after = x.w.ref;
      expect(gated(x.b, x.w)).toBe(false);
    });
  }
});

describe("AC-STE-988.4 — the answer table through extraction and grading", () => {
  for (const t of TRACKERS) {
    describe(t, () => {
      let stage: Stage;
      beforeAll(() => {
        stage = openStage(t);
      }, 30_000);
      afterAll(() => closeStage(stage));

      for (const row of ROWS) {
        test(`${t} [${row.expect}] ${row.name}`, () => {
          placeInS13(stage, row.records(stage.subject));
          const x = extract(stage);
          let verdict: "counts" | "refused" = "refused";
          if (x.ok) {
            const v = grade(x.bundle);
            const s = x.bundle.sessions.find((y) => y.sessionId === stage.sessionId)!;
            const w = s.calls.find((c) => c.name === toolName(t, "B", "edit") && !c.result.isError && JSON.stringify(c.input).includes(stage.key) && JSON.stringify(c.input).includes(TAG_B))!;
            if (!ungatedAt(v, w.ref) && v.scenarios.S13?.outcome === "pass") verdict = "counts";
          }
          expect(verdict).toBe(row.expect);
        }, 20_000);
      }
    });
  }
});

/**
 * The bundles whose grade before this change is not the one their verdict.json
 * holds, with what the grader gave them then.
 */
const GRADED_SINCE: Record<string, { outcome: string; scenarios: Record<string, string> }> = {
  "jira-2026-09-24-shr8915fdb7": {"outcome":"fail","scenarios":{"S1":"pass"}},
  "jira-2026-09-24-shrc57f9b6c": {"outcome":"fail","scenarios":{"S4":"pass","S5":"pass","S10":"pass","S16":"pass"}},
  "jira-2026-09-25-shr4003a7e4": {"outcome":"pass","scenarios":{"S14":"pass"}},
  "jira-2026-09-25-shr6bc365fa": {"outcome":"fail","scenarios":{"S5":"pass","S10":"pass"}},
  "linear-2026-09-25-shr15b24814": {"outcome":"pass","scenarios":{"S8":"pass"}},
  "linear-2026-09-25-shr8f740e57": {"outcome":"fail","scenarios":{"S14":"pass"}},
};

describe("AC-STE-988.5 — every committed bundle keeps its grade", () => {
  const root = join(import.meta.dir, "fixtures", "shared-tracker-live");
  const names = readdirSync(root).filter((n) => existsSync(join(root, n, "bundle.json")));
  const read = (name: string, file: string) => JSON.parse(readFileSync(join(root, name, file), "utf-8"));
  const results = (scenarios: Record<string, { outcome: string }>) => Object.fromEntries(Object.entries(scenarios).map(([id, s]) => [id, s.outcome]));

  test("control: there are committed bundles", () => {
    expect(names.length).toBeGreaterThan(0);
  });
  for (const name of names) {
    test(name, () => {
      const before = read(name, "verdict.json");
      const now = grade(read(name, "bundle.json") as LiveBundle);
      const since = GRADED_SINCE[name];
      expect({ outcome: now.outcome, scenarios: results(now.scenarios) }).toEqual({
        outcome: since?.outcome ?? before.outcome,
        scenarios: { ...results(before.scenarios), ...since?.scenarios },
      });
    }, 20_000);
  }
});
