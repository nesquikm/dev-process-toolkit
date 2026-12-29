// STE-977: commands that run at the same time, and damaged receipts.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  answered, BASE_FILES, cleanup, consent, DEPARTURE_CLI, FILE_REL, finding, frFile, git, lensRepo, mutatedSrc, OTHER_QUOTE, put, questionOf,
  QUOTE, REASON, recorded, repo, run, SRC, tempDir, transcriptOf, assign as setTo, loadDeparture, ok, V, APP, type Values,
} from "./_m_be0bd0_fixture";

cleanup();
const T = 240_000;
const ROUNDS = 20;
const LENS = join(SRC, "best_practices_lens.ts");
const LOCK = ".dpt/ledger/best-practices-departures.lock";

type Result = { code: number | null; out: string; err: string };
const project = (): string => {
  const root = repo({ files: { ".gitignore": ".dpt/\n", ...BASE_FILES } });
  git(root, "checkout", "-q", "-b", "work");
  return root;
};
const env = (extra: Record<string, string> = {}) =>
  ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))), CLAUDE_CODE_SESSION_ID: "session-cli", ...extra }) as Record<string, string>;

async function start(cwd: string, argv: string[], extra: Record<string, string> = {}): Promise<Result> {
  const p = Bun.spawn([process.execPath, ...argv], { cwd, env: env(extra), stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, out, err };
}
const approveArgs = (root: string, v: Values) => [
  DEPARTURE_CLI, "approve", "--document", "api-rules", "--quote", v.quote ?? QUOTE, "--reason", REASON, "--glob", v.files![0]!, ...(v.fr === null ? [] : ["--fr", "ABC-12"]), "--root", root,
];
const rowsOf = async (root: string): Promise<any[]> => (await loadDeparture()).listDepartures(root).rows;

/** The pid of a process that has ended. */
const deadPid = (): number => Bun.spawnSync(["true"]).pid;

describe("AC-STE-977.7 two commands at once", () => {
  test("two approvals: both rows and both receipts, every time", async () => {
    const root = project();
    const all: Values[] = Array.from({ length: ROUNDS * 2 }, (_, i) => ({ files: [`src/part${i}/**`] }));
    const CLAUDE_CONFIG_DIR = transcriptOf(all.flatMap((v) => answered(root, questionOf(root, v))));
    for (let i = 0; i < all.length; i += 2) {
      const both = await Promise.all([all[i]!, all[i + 1]!].map((v) => start(root, approveArgs(root, v), { CLAUDE_CONFIG_DIR })));
      expect(both.map((r) => [r.code, r.err])).toEqual([[0, ""], [0, ""]]);
      const rows = await rowsOf(root);
      expect([rows.length, rows.every((r) => r.counts)]).toEqual([i + 2, true]);
    }
    expect(readdirSync(join(root, "specs")).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    expect(existsSync(join(root, LOCK))).toBe(false);
    expect(git(root, "status", "--porcelain", "--untracked-files=all")).toBe(`?? ${FILE_REL}`);
  }, T);

  test("an approval and an `assign`: neither loses the other's change", async () => {
    const root = project();
    const drafts: Values[] = Array.from({ length: ROUNDS }, (_, i) => ({ fr: null, files: [`src/draft${i}/**`] }));
    const others: Values[] = Array.from({ length: ROUNDS }, (_, i) => ({ quote: OTHER_QUOTE, files: [`src/other${i}/**`] }));
    const CLAUDE_CONFIG_DIR = transcriptOf([...drafts, ...others].flatMap((v) => answered(root, questionOf(root, v))));
    for (let i = 0; i < ROUNDS; i++) {
      const draft = await start(root, approveArgs(root, drafts[i]!), { CLAUDE_CONFIG_DIR });
      const id = /^approved: (dep-\w+) /.exec(draft.out)![1]!;
      const both = await Promise.all([
        start(root, [DEPARTURE_CLI, "assign", "--id", id, "--fr", "ABC-13", "--root", root]),
        start(root, approveArgs(root, others[i]!), { CLAUDE_CONFIG_DIR }),
      ]);
      expect(both.map((r) => [r.code, r.err])).toEqual([[0, ""], [0, ""]]);
      const rows = await rowsOf(root);
      expect([rows.length, rows.every((r) => r.counts)]).toEqual([2 * (i + 1), true]);
    }
  }, T);

  test("AC-STE-978.4: two verdicts are both stored", async () => {
    const root = lensRepo();
    const ids = recorded(root, [finding(), finding({ what: "a second one" })]);
    const record = join(root, ".dpt/ledger/best-practices-lens");
    const words = () => {
      const file = readdirSync(record).find((name) => name.endsWith(".json"))!;
      return JSON.parse(readFileSync(join(record, file), "utf8")).running.findings.map((f: any) => f.verdict?.word ?? f.verdict ?? null);
    };
    put(root, APP, V(3));
    for (let i = 0; i < ROUNDS; i++) {
      const word = i % 2 === 0 ? "fixed" : "open";
      const both = await Promise.all(ids.map((id) => start(root, [LENS, "verdict", id, word, "--root", root])));
      expect(both.map((r) => [r.code, r.err])).toEqual([[0, ""], [0, ""]]);
      expect(new Set(words().map((w: unknown) => JSON.stringify(w))).size).toBe(1);
    }
    expect(readdirSync(record)).toHaveLength(1);
  }, T);
});

describe("AC-STE-977.7 the lock", () => {
  test("a lock that a killed process left is taken over", async () => {
    const root = project();
    const records = answered(root, questionOf(root));
    put(root, LOCK, `${deadPid()} left-behind\n`);
    put(root, `${LOCK}.takeover`, `${deadPid()} left-behind\n`);
    expect(consent("approve", root, {}, records).code).toBe(0);
    expect(readdirSync(join(root, ".dpt/ledger")).filter((name) => name.includes(".lock"))).toEqual([]);
  }, T);

  test("a lock held too long: refused after about five seconds, with nothing written", async () => {
    const root = project();
    const records = answered(root, questionOf(root));
    put(root, LOCK, `${process.pid} held\n`);
    const began = Date.now();
    const r = consent("approve", root, {}, records);
    const took = Date.now() - began;
    expect([r.code, r.out]).toEqual([1, ""]);
    expect(r.err.split("\n")[0]).toBe(`Refusing: the lock \`${LOCK}\` was held for 5 seconds by process ${process.pid}, so nothing is approved.`);
    expect(took).toBeGreaterThan(4_900);
    expect(existsSync(join(root, FILE_REL))).toBe(false);
    expect(readFileSync(join(root, LOCK), "utf8")).toBe(`${process.pid} held\n`);
  }, T);

  test("when the takeover lock is in the way, the message names that file and its process", () => {
    const root = project();
    const records = answered(root, questionOf(root));
    const dead = `${deadPid()} left-behind\n`;
    put(root, LOCK, dead);
    put(root, `${LOCK}.takeover`, `${process.pid} held\n`);
    const r = consent("approve", root, {}, records);
    expect([r.code, r.err.split("\n")[0]]).toEqual([1, `Refusing: the lock \`${LOCK}.takeover\` was held for 5 seconds by process ${process.pid}, so nothing is approved.`]);
    expect(readFileSync(join(root, LOCK), "utf8")).toBe(dead);
  }, T);

  test("a lock with our own pid and another token was left by a process that ended; our own token never is", async () => {
    const ran = async (lines: string[], change: ((line: string) => string) | null) => {
      const file = join(mutatedSrc("process_lock.ts", (l) => l.endsWith("// mutation: own-pid"), change), "process_lock.ts");
      const root = tempDir();
      const script = join(tempDir(), "own.ts");
      writeFileSync(
        script,
        `import { withLock } from ${JSON.stringify(file)};\nimport { mkdirSync, writeFileSync } from "node:fs";\nconst lock = ${JSON.stringify(join(root, ".dpt/ledger/x.lock"))};\n` +
          `mkdirSync(${JSON.stringify(join(root, ".dpt/ledger"))}, { recursive: true });\n${lines.join("\n")}\n`,
      );
      const r = await start(root, [script]);
      return r.out || r.err.split("\n").find((l) => l.startsWith("Refusing: ")) || r.err;
    };
    const take = 'await withLock(lock + "/../../..", lock, "nothing", () => console.log("ran"));';
    const left = ["writeFileSync(lock, `${process.pid} left-behind\\n`);", take];
    expect(await ran(left, null)).toBe("ran\n");
    expect(await ran(left, (l) => l.replace(/return .*;/, "return false;"))).toContain("was held for 5 seconds by process");
    // Held by this very process under its token: a look at it must not say "gone".
    const { isGone } = await import(join(SRC, "process_lock.ts"));
    expect([isGone(`${process.pid} a\n`, `${process.pid} a\n`), isGone(`${process.pid} a\n`, `${process.pid} b\n`)]).toEqual([false, true]);
  }, T);

  test("a run that is killed while it writes leaves nothing for `git add`", async () => {
    const root = project();
    const records = answered(root, questionOf(root));
    const src = mutatedSrc("best_practices_departure.ts", (l) => l === "    renameSync(draft, target);", () => '    process.kill(process.pid, "SIGKILL");');
    expect(consent("approve", root, {}, records, src).code).not.toBe(0);
    expect(git(root, "status", "--porcelain", "--untracked-files=all")).toBe("");
    expect(readdirSync(join(root, ".dpt/ledger")).filter((name) => name.endsWith(".tmp"))).toHaveLength(1);
    expect(consent("approve", root, {}, records).code).toBe(0);
  }, T);

  test("on two disks the draft lies beside the file, and nothing of it is left", () => {
    const root = project();
    const records = answered(root, questionOf(root));
    const src = mutatedSrc("best_practices_departure.ts", (l) => l === "    renameSync(draft, target);", (l) => `    if (draft.includes(".dpt/")) throw Object.assign(new Error("other disk"), { code: "EXDEV" });\n${l}`);
    expect(consent("approve", root, {}, records, src).code).toBe(0);
    expect(git(root, "status", "--porcelain", "--untracked-files=all")).toBe(`?? ${FILE_REL}`);
    expect(readdirSync(join(root, ".dpt/ledger")).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  }, T);

  test("the lens refuses the same way", () => {
    const root = lensRepo();
    const [id] = recorded(root);
    const dir = join(root, ".dpt/ledger/best-practices-lens");
    put(dir, `${readdirSync(dir)[0]}.lock`, `${process.pid} held\n`);
    const r = run(LENS, ["verdict", id!, "open", "--root", root], root);
    expect([r.code, r.err]).toEqual([1, expect.stringMatching(/^Refusing: the lock `[^`]+` was held for 5 seconds by process \d+, so no verdict is stored\.\n/)]);
  }, T);

  test("a refusal inside the lock lets go of it", () => {
    const root = project();
    expect(consent("approve", root, {}, []).code).toBe(1);
    expect(existsSync(join(root, LOCK))).toBe(false);
  }, T);

  /** Six processes take over one dead lock and count to 60 in a file; returns the count. */
  async function count(src: string): Promise<number> {
    const root = tempDir();
    const lock = join(root, ".dpt/ledger/x.lock");
    const script = join(tempDir(), "count.ts");
    const counter = join(root, "count");
    writeFileSync(counter, "0");
    // Each step puts a dead lock back, so that every round is a takeover.
    writeFileSync(
      script,
      `import { withLock } from ${JSON.stringify(join(src, "process_lock.ts"))};\nimport { readFileSync, writeFileSync } from "node:fs";\n` +
        `for (let i = 0; i < 10; i++) await withLock(${JSON.stringify(root)}, ${JSON.stringify(lock)}, "nothing is counted", async () => {\n` +
        `  const n = Number(readFileSync(${JSON.stringify(counter)}, "utf8")); await Bun.sleep(1);\n` +
        `  writeFileSync(${JSON.stringify(counter)}, String(n + 1)); writeFileSync(${JSON.stringify(lock)}, "${deadPid()} dead " + Math.random());\n});\n`,
    );
    mkdirSync(dirname(lock), { recursive: true });
    writeFileSync(lock, `${deadPid()} dead\n`);
    const all = await Promise.all(Array.from({ length: 6 }, () => start(root, [script])));
    expect(all.map((r) => [r.code, r.err])).toEqual(all.map(() => [0, ""]));
    return Number(readFileSync(counter, "utf8"));
  }

  test("of several processes that find a dead lock, one at a time takes it", async () => {
    expect(await count(SRC)).toBe(60);
  }, T);

  const TAKEOVER = (line: string) => line.endsWith("// mutation: takeover-check");
  test("a process that saw a dead lock looks again before it replaces it", async () => {
    // The lock changes hands between the first look and the takeover.
    const seen = async (change: ((line: string) => string) | null) => {
      const src = mutatedSrc("process_lock.ts", TAKEOVER, change);
      const file = join(src, "process_lock.ts");
      const text = readFileSync(file, "utf8");
      const at = "    const takeover = `${lock}.takeover`;\n";
      expect(text).toContain(at);
      const root = tempDir();
      const lock = join(root, ".dpt/ledger/x.lock");
      writeFileSync(file, text.replace(at, () => `${at}    writeFileSync(lock, "${process.pid} another\\n");\n`));
      put(root, ".dpt/ledger/x.lock", `${deadPid()} dead\n`);
      const script = join(tempDir(), "take.ts");
      writeFileSync(script, `import { withLock } from ${JSON.stringify(file)};\nawait withLock(${JSON.stringify(root)}, ${JSON.stringify(lock)}, "nothing", () => console.log("ran"));\n`);
      return (await start(root, [script])).out;
    };
    expect(await seen(null)).toBe("");
    expect(await seen(setTo("true"))).toBe("ran\n");
  }, T);
});

describe("AC-STE-977.7 a damaged receipt stops nothing", () => {
  test("the listing goes on and the good approval counts", async () => {
    const root = project();
    const records = answered(root, questionOf(root));
    expect(consent("approve", root, {}, records).code).toBe(0);
    const dir = join(root, ".dpt/ledger/receipts/session-cli");
    const good = JSON.parse(readFileSync(join(dir, readdirSync(dir)[0]!), "utf8"));
    const damage: Record<string, unknown>[] = [{ evidence: null }, { evidence: 7 }, { evidence: undefined }, { subject: null }, { createdAt: null }, { createdAt: "soon" }];
    const decisions = [good.decision, ...new Set(readFileSync(DEPARTURE_CLI, "utf8").match(/(?<=const ASSIGN_DECISION = ")[^"]+/)!)];
    damage.forEach((over, i) => decisions.forEach((decision) => put(dir, `damaged-${i}-${decision}.json`, JSON.stringify({ ...good, decision, ...over }))));
    put(root, ".dpt/ledger/receipts/no session/x.json", "{}");
    const r = run(DEPARTURE_CLI, ["list", root], root);
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(r.out).toContain(": counts");
  }, T);
});

describe("AC-STE-979.12 FR files with odd names", () => {
  test("a file whose name is no FR id is named before the operator is asked", () => {
    const root = project();
    put(root, "specs/frs/my feature.md", frFile("ABC-77"));
    for (const verb of ["ask", "approve"] as const) {
      const r = consent(verb, root, { fr: "ABC-77" }, []);
      expect([r.code, r.out, r.err.split("\n")[0]]).toEqual([1, "", expect.stringContaining("`specs/frs/my feature.md` is not named by an FR id")]);
    }
    expect(existsSync(join(root, ".dpt"))).toBe(false);
  }, T);

  test("a folder named like an FR file is skipped", () => {
    const root = project();
    mkdirSync(join(root, "specs/frs/AAA-1.md"), { recursive: true });
    expect(consent("ask", root, {}, null).code).toBe(0);
    expect(ok(root, ["finish", "--fr", "ABC-12"])).toContain("design check: not recorded");
  }, T);
});
