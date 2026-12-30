// STE-984 AC-STE-984.1, .2, .3, .5 — the best-practices lens names what failed: git at the commit hook,
// the record's lock under `files --base`, damaged stored findings, and local paths in `what`.

import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { closeSync, constants, existsSync, openSync, readdirSync, readFileSync, renameSync, writeFileSync, writeSync } from "node:fs";
import { join, relative } from "node:path";

import {
  APP, FILE_REL, LENS_BASE, SRC, V,
  cleanup, finding, git, implementReport, lens, lensRepo, loadDeparture, ok, put, record, recorded, repo, row, tempDir, withSession, yamlOf,
} from "./_m_be0bd0_fixture";
import { GATE, gitWhen, hook, transcript } from "./_m_be0bd0_hook_fixture";

cleanup();
const T = 180_000;
const LENS = join(SRC, "best_practices_lens.ts");

/** The one record file of a project. */
function recordFile(root: string): string {
  const dir = join(root, ".dpt/ledger/best-practices-lens");
  const names = readdirSync(dir).filter((name) => name.endsWith(".json"));
  expect(names).toHaveLength(1);
  return join(dir, names[0]!);
}
const readRecord = (root: string): any => JSON.parse(readFileSync(recordFile(root), "utf8"));
const editRecord = (root: string, change: (file: any) => void): void => {
  const file = readRecord(root);
  change(file);
  writeFileSync(recordFile(root), JSON.stringify(file, null, 2));
};
/** The id a finding has for this content, worked out here so that a hand-written record fits. */
const idOf = (f: { document: string; quote: string; file: string; what: string }): string =>
  `f-${createHash("sha256").update(JSON.stringify([f.document, f.quote.replace(/\s+/g, " ").trim(), f.file, f.what])).digest("hex").slice(0, 12)}`;

describe("AC-STE-984.1 git fails while the commit hook reads the departure rows", () => {
  test("the refusal names the git command and how it failed, in one line, and the open finding still refuses", async () => {
    const root = lensRepo();
    const departure = await row({ files: ["src/**"] });
    put(root, FILE_REL, yamlOf([departure]));
    const m = await loadDeparture();
    await withSession("session-cli", () => m.writeDepartureReceipt(root, departure));
    const [departed, open] = recorded(root, [finding(), finding({ what: "has no type" })]) as [string, string];
    ok(root, ["verdict", departed, "departure", departure.id]);
    ok(root, ["finish"]);
    git(root, "add", "-A");
    const evidence = transcript(root);
    const commit = (env: Record<string, string>) => hook(GATE, root, "git commit -m x", evidence, undefined, env);

    // The rows are read last, so the hook's last `merge-base` is the one that reading them asks for.
    const log = join(tempDir(), "calls");
    expect(commit(gitWhen("*", `echo "$*" >> '${log}'`)).code).toBe(2);
    const calls = readFileSync(log, "utf8").trim().split("\n");
    const at = calls.findLastIndex((call) => call.includes("merge-base HEAD")) + 1;
    expect(at).toBeGreaterThan(0);

    const count = join(tempDir(), "count");
    const hit = join(tempDir(), "hit");
    const r = commit(gitWhen("*", `echo x >> '${count}'; if [ $(wc -l < '${count}') -eq ${at} ]; then echo "$*" > '${hit}'; kill -9 $$; fi`));
    expect(readFileSync(hit, "utf8")).toContain("merge-base HEAD");
    expect([r.code, r.err.includes(open)]).toEqual([2, true]);
    expect(r.err.split("\n").filter((line) => line.includes("merge-base") && /killed|signal/i.test(line))).toHaveLength(1);
  }, T);
});

/** A repository in which no base is found, with a record that `files --base odd` and `record` made. */
function givenBaseRepo(): { root: string; first: string } {
  const root = repo({ trunk: "odd", origin: false, files: { ...LENS_BASE } });
  git(root, "checkout", "-q", "-b", "work");
  put(root, APP, V(2));
  ok(root, ["files", "--base", "odd"]);
  const [first] = recorded(root);
  return { root, first: first! };
}

/** Polls until `done` returns a value; throws, naming what was awaited, after `ms`. */
async function until<R>(what: string, ms: number, done: () => R | undefined): Promise<R> {
  const end = Date.now() + ms;
  for (;;) {
    const value = done();
    if (value !== undefined) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await Bun.sleep(10);
  }
}

describe("AC-STE-984.2 `files --base` holds the record's lock", () => {
  test("a `record` that runs while `files --base` works loses nothing, and neither does the given base", async () => {
    const { root, first } = givenBaseRepo();
    const path = recordFile(root);
    const before = readFileSync(path, "utf8");
    const review = join(tempDir(), "review.json");
    writeFileSync(review, JSON.stringify({ documents: { "api-rules": "read" }, findings: [finding({ what: "a second one" })] }));
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))), CLAUDE_CODE_SESSION_ID: "session-cli" } as Record<string, string>;
    const start = (args: string[]) => Bun.spawn([process.execPath, LENS, ...args, "--root", root], { cwd: root, env, stdout: "pipe", stderr: "pipe", timeout: 60_000 });

    // The record is a pipe for one read, so `files --base` stays between its read and its write until it is fed.
    renameSync(path, `${path}.kept`);
    expect(Bun.spawnSync(["mkfifo", path]).exitCode).toBe(0);
    const running: ReturnType<typeof start>[] = [];
    let pipe: number | undefined;
    try {
      running.push(start(["files", "--base", "odd"]));
      pipe = await until("`files --base` to read the record", 30_000, () => {
        try {
          return openSync(path, constants.O_WRONLY | constants.O_NONBLOCK);
        } catch {
          return undefined;
        }
      });
      renameSync(`${path}.kept`, path);
      const other = start(["record", review]);
      running.push(other);
      // With the lock held `record` cannot end here; give it less than the lock's 5 seconds.
      await Promise.race([other.exited, Bun.sleep(3_000)]);
      writeSync(pipe, before);
      closeSync(pipe);
      pipe = undefined;
      const results = await Promise.all(running.map(async (p) => [await p.exited, await new Response(p.stderr).text()]));
      expect(results).toEqual([[0, ""], [0, ""]]);
    } finally {
      if (pipe !== undefined) closeSync(pipe);
      for (const p of running) p.kill();
    }
    const after = readRecord(root);
    expect(after.running.findings.map((f: any) => f.id).sort()).toEqual(
      [first, idOf({ ...finding(), what: "a second one" })].sort(),
    );
    expect(after.givenBase?.ref).toBe("odd");
  }, T);

  test("another live process holds the lock: `files --base` waits and refuses as `record` does", () => {
    const { root } = givenBaseRepo();
    const path = recordFile(root);
    const before = readFileSync(path, "utf8");
    writeFileSync(`${path}.lock`, `${process.pid} held\n`);
    const began = Date.now();
    const r = lens(root, ["files", "--base", "odd"]);
    expect(r.code).toBe(1);
    expect(r.err.split("\n")[0]).toMatch(
      new RegExp(`^Refusing: the lock \`[^\`]+\\.lock\` was held for 5 seconds by process ${process.pid}, so [^.]+\\.$`),
    );
    expect(Date.now() - began).toBeGreaterThan(4_900);
    expect(readFileSync(path, "utf8")).toBe(before);
  }, T);

  test("`files` without `--base` takes no lock and writes nothing", () => {
    const root = lensRepo();
    recorded(root);
    const path = recordFile(root);
    const before = readFileSync(path, "utf8");
    writeFileSync(`${path}.lock`, `${process.pid} held\n`);
    expect(lens(root, ["files"]).code).toBe(0);
    expect(readFileSync(path, "utf8")).toBe(before);
    expect(readFileSync(`${path}.lock`, "utf8")).toBe(`${process.pid} held\n`);
    const fresh = lensRepo();
    expect(lens(fresh, ["files"]).code).toBe(0);
    expect(existsSync(join(fresh, ".dpt/ledger/best-practices-lens"))).toBe(false);
  }, T);
});

describe("AC-STE-984.3 a stored finding that `record` could not have written", () => {
  /** Each damage keeps the id fitting the content, except the last, so that one thing is wrong. */
  const DAMAGE: [string, (f: any) => void][] = [
    ["a line of 0", (f) => (f.line = 0)],
    ["a line below 0", (f) => (f.line = -3)],
    ["a blank `what`", (f) => { f.what = "  "; f.id = idOf(f); }],
    ["a missing key", (f) => delete f.digest],
    ["an extra key", (f) => (f.more = "x")],
    ["a digest that is cut", (f) => (f.digest = f.digest.slice(0, 20))],
    ["an empty digest", (f) => (f.digest = "")],
    ["a digest with a letter no digest has", (f) => (f.digest = `g${f.digest.slice(1)}`)],
    ["an id that does not fit its content", (f) => (f.id = "f-000000000000")],
  ];

  test.each(DAMAGE)("%s: `files`, `record`, `verdict`, `finish` and the report say the record is damaged and name it", (_name, damage) => {
    const root = lensRepo();
    recorded(root);
    ok(root, ["finish"]);
    let id = "";
    editRecord(root, (file) => {
      for (const part of [file.running, file.finished]) damage(part.findings[0]);
      id = file.running.findings[0].id;
    });
    const path = recordFile(root);
    const bytes = readFileSync(path, "utf8");
    const named = relative(root, path);
    const says = (text: string) => ({ damaged: text.includes("damaged"), file: text.includes(named), finding: text.includes(id) });
    const answer = (r: { code: number; err: string }) => ({ code: r.code, ...says(r.err) });
    const got = {
      files: answer(lens(root, ["files"])),
      record: answer(record(root, { documents: { "api-rules": "read" }, findings: [finding({ what: "a second one" })] })),
      verdict: answer(lens(root, ["verdict", id, "claim-false", "No."])),
      finish: answer(lens(root, ["finish"])),
      report: says(JSON.stringify(implementReport(root, {}))),
    };
    const all = { damaged: true, file: true, finding: true };
    expect(got).toEqual({ files: { code: 1, ...all }, record: { code: 1, ...all }, verdict: { code: 1, ...all }, finish: { code: 1, ...all }, report: all });
    expect(readFileSync(path, "utf8")).toBe(bytes);
  }, T);

  test("an id that does not fit is refused with the id that would fit", () => {
    const root = lensRepo();
    const [id] = recorded(root);
    editRecord(root, (file) => (file.running.findings[0].id = "f-000000000000"));
    expect(lens(root, ["finish"]).err).toContain(`its id does not fit its content; the id that fits is \`${id}\``);
  }, T);

  test("a record that an earlier shipped version wrote stays valid", () => {
    const root = lensRepo();
    const [id] = recorded(root);
    ok(root, ["finish"]);
    // Earlier versions stored neither the branch nor what `finish` reopened.
    editRecord(root, (file) => {
      delete file.branch;
      delete file.finished.reopened;
    });
    const report = JSON.stringify(implementReport(root, {}));
    expect([report.includes(`open finding ${id}`), report.includes("damaged")]).toEqual([true, false]);
    expect(lens(root, ["verdict", id!, "claim-false", "No."]).code).toBe(0);
    expect(lens(root, ["finish"]).code).toBe(0);
    expect(record(root, { documents: { "api-rules": "read" }, findings: [finding()] }).code).toBe(0);
  }, T);
});

describe("AC-STE-984.5 `what` holds no local path", () => {
  test.each([
    ["a path under a users folder", "copies /Users/someone/app/key.txt"],
    ["a path under a home folder", "copies /home/someone/app/key.txt"],
    ["a path from the home sign", "reads ~/notes.txt"],
    ["a drive path", "reads C:\\work\\notes.txt"],
    ["a system path", "writes to /var/log/app.log"],
  ])("`record` refuses %s and stores nothing", (_name, what) => {
    const root = lensRepo();
    const r = record(root, { documents: { "api-rules": "read" }, findings: [finding({ what })] });
    expect([r.code, r.out]).toEqual([1, ""]);
    expect(r.err).toContain("finding 1");
    expect(r.err).toContain("`what`");
    expect(existsSync(join(root, ".dpt/ledger/best-practices-lens"))).toBe(false);
  }, T);

  test.each([
    ["a relative path", "copies the logic of src/a.ts and ./lib/b.ts"],
    ["a route", "the handler of /api/items returns a bare string"],
  ])("control: `record` takes %s", (_name, what) => {
    const root = lensRepo();
    expect(recorded(root, [finding({ what })])).toEqual([idOf({ ...finding(), what })]);
  }, T);

  test("control: a finding stored before with a home path stays valid", () => {
    const root = lensRepo();
    recorded(root);
    const what = "reads ~/notes.txt";
    const id = idOf({ ...finding(), what });
    editRecord(root, (file) => Object.assign(file.running.findings[0], { what, id }));
    expect(lens(root, ["verdict", id, "claim-false", "No."]).code).toBe(0);
    const r = lens(root, ["finish"]);
    expect([r.code, r.out.includes(`${id} claim-false`)]).toEqual([0, true]);
  }, T);
});
