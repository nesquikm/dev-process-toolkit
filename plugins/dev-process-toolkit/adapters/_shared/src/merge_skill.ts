// STE-941 — deterministic parts of /dev-process-toolkit:merge.
// Front door: `bun run merge_skill.ts preflight` (cwd = the checkout).
// Preflight reads git state only; it never writes HEAD, the index or a ref.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { isProtectedTrunk } from "./branch_proposal";

function git(args: string[]): { code: number; out: string } {
  const r = Bun.spawnSync(["git", ...args], {
    env: { ...(process.env as Record<string, string>), GIT_OPTIONAL_LOCKS: "0" },
    stdout: "pipe",
    stderr: "pipe",
  });
  return { code: r.exitCode ?? -1, out: r.stdout.toString().trim() };
}

function listRemotes(): string[] {
  const r = git(["remote"]);
  return r.code === 0 ? r.out.split("\n").filter(Boolean) : [];
}

// ls-remote runs under the shipped bounded-run, in a process group of its own,
// so a timeout ends git and every transport child it started (a remote helper,
// ssh), not git alone.
const BOUNDED_RUN = join(import.meta.dir, "..", "bin", "bounded-run");
const DEFAULT_TIMEOUT_S = 10;
const MAX_TIMEOUT_S = 60;

/** The ls-remote bound in whole seconds: DPT_MERGE_LSREMOTE_TIMEOUT_S when it is a positive whole number (clamped to 60), else 10. */
export function lsRemoteTimeoutSeconds(env: Record<string, string | undefined>): number {
  const raw = env.DPT_MERGE_LSREMOTE_TIMEOUT_S;
  if (raw === undefined || !/^[0-9]+(e[0-9]+)?$/i.test(raw.trim())) return DEFAULT_TIMEOUT_S;
  const n = Number(raw.trim());
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1) return DEFAULT_TIMEOUT_S;
  return Math.min(n, MAX_TIMEOUT_S);
}

/** A remote's default branch: refs/remotes/<remote>/HEAD by full refname, else ls-remote; null when neither answers. Not cached: each verb call looks a remote up at most once. */
function remoteDefault(remote: string): string | null {
  const ref = git(["symbolic-ref", "-q", `refs/remotes/${remote}/HEAD`]);
  const prefix = `refs/remotes/${remote}/`;
  if (ref.code === 0 && ref.out.startsWith(prefix)) return ref.out.slice(prefix.length);
  const env: Record<string, string> = { ...(process.env as Record<string, string>), GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" };
  // GIT_TERMINAL_PROMPT does not stop ssh from asking; BatchMode does. Keep a caller's own ssh setting.
  if (!env.GIT_SSH_COMMAND && !env.GIT_SSH) env.GIT_SSH_COMMAND = "ssh -o BatchMode=yes";
  const seconds = lsRemoteTimeoutSeconds(process.env);
  try {
    const r = Bun.spawnSync([BOUNDED_RUN, String(seconds), "git", "ls-remote", "--symref", remote, "HEAD"], {
      env,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      timeout: (seconds + 10) * 1000,
      killSignal: "SIGKILL",
    });
    if (r.exitCode !== 0) return null;
    const m = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(r.stdout.toString());
    return m ? m[1]! : null;
  } catch {
    return null;
  }
}

/** Returns the refusal cause, or the branch name (plus notes) on a pass. */
export function preflight(): { refusal: string } | { branch: string; notes: string[] } {
  const gitDir = git(["rev-parse", "--absolute-git-dir"]);
  if (gitDir.code !== 0) return { refusal: "not inside a git repository" };

  // Full refname, so a tag sharing the branch's name cannot change what --short prints.
  const branch = git(["symbolic-ref", "-q", "HEAD"]);
  if (branch.code !== 0 || !branch.out.startsWith("refs/heads/")) {
    return { refusal: "HEAD is detached; check out a feature branch first" };
  }
  const name = branch.out.slice("refs/heads/".length);

  if (isProtectedTrunk(name)) return { refusal: `${name} is a protected branch; check out a feature branch first` };
  if (git(["rev-parse", "-q", "--verify", "HEAD"]).code !== 0) {
    return { refusal: `${name} is an unborn branch (no commits yet); commit on a feature branch first` };
  }
  // Every remote's default branch, whatever the remote is called.
  const notes: string[] = [];
  for (const remote of listRemotes()) {
    const def = remoteDefault(remote);
    if (def === null) notes.push(`the default branch of remote ${remote} is unknown; only main and master were checked for it`);
    else if (def === name) return { refusal: `${name} is the default branch of remote ${remote}; check out a feature branch first` };
  }

  const markers: Array<[string, string]> = [
    ["MERGE_HEAD", "a merge"],
    ["rebase-merge", "a rebase"],
    ["rebase-apply", "a rebase"],
    ["CHERRY_PICK_HEAD", "a cherry-pick"],
    ["REVERT_HEAD", "a revert"],
    ["sequencer", "a pending sequencer (multi-commit cherry-pick or revert)"],
    ["BISECT_LOG", "a bisect"],
  ];
  for (const [file, label] of markers) {
    if (existsSync(join(gitDir.out, file))) return { refusal: `${label} is in progress; finish or abort it first` };
  }

  // HEAD is known to exist here (unborn branches were refused above).
  if (git(["diff", "--cached", "--quiet"]).code !== 0) return { refusal: "the index has a staged tracked change" };
  if (git(["diff", "--quiet"]).code !== 0) return { refusal: "the tree has an unstaged tracked change" };

  return { branch: name, notes };
}

export type PushDecision =
  | { action: "push"; argv: string[] }
  | { action: "ask" }
  | { action: "skip"; reason: string }
  | { refusal: string };

/** Pushes only on --push; the argv is exactly `git push -- <remote> refs/heads/<b>:refs/heads/<b>`, never forced. */
export function pushDecision(args: string[]): PushDecision {
  let remote: string | undefined;
  let branch: string | undefined;
  let push = false;
  let mode: "interactive" | "headless" | undefined;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--remote") remote = args[++i];
    else if (a === "--branch") branch = args[++i];
    else if (a === "--push") push = true;
    else if (a === "--interactive") mode = "interactive";
    else if (a === "--headless") mode = "headless";
    else return { refusal: `unknown argument ${a} (no force flag of any kind is accepted)` };
  }
  if (!remote) return { refusal: "--remote is required" };
  const pf = preflight();
  if ("refusal" in pf) return pf;
  const current = pf.branch;
  if (git(["check-ref-format", "--branch", current]).code !== 0) return { refusal: `${current} is not a valid branch name` };
  if (branch !== undefined && branch !== current) {
    return { refusal: `--branch ${branch} differs from the current branch ${current}` };
  }
  if (!listRemotes().includes(remote)) return { refusal: `${remote} is not a configured remote name` };
  if (push) return { action: "push", argv: ["git", "push", "--", remote, `refs/heads/${current}:refs/heads/${current}`] };
  if (mode === "interactive") return { action: "ask" };
  return { action: "skip", reason: "not pushing: --push was not given; pass --push to push" };
}

const METHODS = ["ours", "theirs", "combined"];

export type MergeMessageInput = {
  source: string;
  branch: string;
  conflicts: Array<{ path: string; method: string; reason: string }>;
  adaptations: Array<{ path: string; reason: string }>;
};

const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

function badField(label: string, v: unknown): string | null {
  if (typeof v !== "string") return `${label} is missing or not a string`;
  if (CONTROL.test(v)) return `${label} holds a control character (line break, carriage return or other)`;
  return null;
}

/** Shortens with an ellipsis so the subject stays within 72 bytes (hence within 72 characters in any locale). */
function shorten(subject: string): string {
  const max = 72;
  if (Buffer.byteLength(subject) <= max) return subject;
  const out: string[] = [];
  let bytes = Buffer.byteLength("…");
  for (const ch of subject) {
    bytes += Buffer.byteLength(ch);
    if (bytes > max) break;
    out.push(ch);
  }
  return out.join("").trimEnd() + "…";
}

/** Returns the commit message, or the refusal cause. */
export function composeMessage(input: MergeMessageInput): { refusal: string } | { message: string } {
  const inp = input as unknown;
  if (typeof inp !== "object" || inp === null) return { refusal: "the input is not an object" };
  const o = inp as Record<string, unknown>;
  for (const k of ["source", "branch"]) {
    const bad = badField(k, o[k]);
    if (bad) return { refusal: bad };
  }
  for (const k of ["conflicts", "adaptations"]) {
    if (!Array.isArray(o[k])) return { refusal: `${k} is missing or not a list` };
  }
  const conflicts = o.conflicts as unknown[];
  const adaptations = o.adaptations as unknown[];
  for (const [i, raw] of conflicts.entries()) {
    if (typeof raw !== "object" || raw === null) return { refusal: `conflicts[${i}] is not an object` };
    const c = raw as Record<string, unknown>;
    for (const k of ["path", "method", "reason"]) {
      const bad = badField(`conflicts[${i}].${k}`, c[k]);
      if (bad) return { refusal: bad };
    }
    if (!METHODS.includes(c.method as string)) {
      return { refusal: `unknown method ${c.method} for ${c.path} (expected ours, theirs or combined)` };
    }
  }
  for (const [i, raw] of adaptations.entries()) {
    if (typeof raw !== "object" || raw === null) return { refusal: `adaptations[${i}] is not an object` };
    const a = raw as Record<string, unknown>;
    for (const k of ["path", "reason"]) {
      const bad = badField(`adaptations[${i}].${k}`, a[k]);
      if (bad) return { refusal: bad };
    }
  }
  const full = `chore(merge): merge ${o.source} into ${o.branch}`;
  const subject = shorten(full);
  const lines = [subject];
  if (subject !== full) lines.push("", `Merge ${o.source} into ${o.branch}`);
  if (conflicts.length > 0) {
    lines.push("", "Conflicts:");
    for (const c of conflicts as MergeMessageInput["conflicts"]) lines.push(`- ${c.path} [${c.method}]: ${c.reason}`);
  }
  if (adaptations.length > 0) {
    lines.push("", "Adaptations:");
    for (const a of adaptations as MergeMessageInput["adaptations"]) lines.push(`- ${a.path}: ${a.reason}`);
  }
  return { message: lines.join("\n") };
}

function refuseOrPass<T extends object>(r: T | { refusal: string }): T {
  if ("refusal" in r) {
    console.error(`Refusing: ${r.refusal}`);
    process.exit(1);
  }
  return r;
}

if (import.meta.main) {
  const verb = process.argv[2];
  if (verb === "preflight") {
    const ok = refuseOrPass(preflight());
    console.log(`preflight ok: on branch ${ok.branch}`);
    for (const n of ok.notes) console.log(`note: ${n}`);
  } else if (verb === "push-decision") {
    console.log(JSON.stringify(refuseOrPass(pushDecision(process.argv.slice(3)))));
  } else if (verb === "message") {
    let input: MergeMessageInput;
    try {
      input = JSON.parse(await Bun.stdin.text());
    } catch {
      console.error("Refusing: stdin is not valid JSON");
      process.exit(1);
    }
    console.log(refuseOrPass(composeMessage(input)).message);
  } else {
    console.error(`Refusing: unknown verb ${verb ?? "(none)"}`);
    process.exit(1);
  }
}
