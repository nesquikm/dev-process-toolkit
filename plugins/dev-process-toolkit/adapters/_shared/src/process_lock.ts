// STE-977 — one lock for a read-then-write of a file that two commands can run
// at the same time. Every such lock lives in `.dpt/`, where git ignores it.

import { randomBytes } from "node:crypto";
import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, relative } from "node:path";
import { ensureDptGitignore } from "./setup/dpt_gitignore";

const WAIT_MS = 5_000;

/** The message is a refusal: the work did not start. */
export class LockRefusal extends Error {
  constructor(reason: string, remedy: string) {
    super(`Refusing: ${reason}\nRemedy: ${remedy}\nContext: mode=process-lock`);
    this.name = "LockRefusal";
  }
}

function holderOf(lock: string): string | null {
  try {
    return readFileSync(lock, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

const pidOf = (holder: string): number | null => Number(/^([1-9]\d*) /.exec(holder)?.[1]) || null;

/**
 * True when the process that wrote this is gone. A holder without a pid is never
 * judged. One process never takes the same lock twice at once, so our own pid
 * with another token was a process that ended: containers often start with the
 * same pid.
 */
export function isGone(holder: string, token: string): boolean {
  const pid = pidOf(holder);
  if (pid === null) return false;
  if (pid === process.pid) return holder !== token; // mutation: own-pid
  try {
    process.kill(pid, 0);
    return false;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ESRCH";
  }
}

/**
 * One attempt. The lock appears with its text in one step, so nobody reads half
 * of it. A lock whose process is gone is replaced only while holding the lock on
 * its takeover: of two processes that both saw it, the second finds another text.
 * Returns null when the lock is ours, else the file that is in the way.
 */
function take(lock: string, token: string): string | null {
  const draft = `${lock}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(draft, token, { flag: "wx" });
  try {
    try {
      linkSync(draft, lock);
      return null;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    const holder = holderOf(lock);
    if (holder === null || !isGone(holder, token)) return lock;
    const takeover = `${lock}.takeover`;
    const inTheWay = take(takeover, token);
    if (inTheWay !== null) return inTheWay;
    try {
      const same = holderOf(lock) === holder; // mutation: takeover-check
      if (same) renameSync(draft, lock);
      return same ? null : lock;
    } finally {
      release(takeover, token);
    }
  } finally {
    rmSync(draft, { force: true });
  }
}

function release(lock: string, token: string): void {
  if (holderOf(lock) === token) rmSync(lock, { force: true });
}

/**
 * Runs `work` while holding `lock`, and lets go of it however the work ends. A
 * lock of a killed process is taken over. Waits at most five seconds for a live
 * one, then refuses; `means` says what did not happen.
 */
export async function withLock<T>(root: string, lock: string, means: string, work: () => T | Promise<T>): Promise<T> {
  const name = relative(root, lock);
  const token = `${process.pid} ${randomBytes(8).toString("hex")}\n`;
  const end = Date.now() + WAIT_MS;
  try {
    ensureDptGitignore(root);
    mkdirSync(dirname(lock), { recursive: true });
    for (let inTheWay = take(lock, token); inTheWay !== null; inTheWay = take(lock, token)) {
      if (Date.now() >= end) {
        const pid = pidOf(holderOf(inTheWay) ?? "");
        throw new LockRefusal(
          `the lock \`${relative(root, inTheWay)}\` was held for ${WAIT_MS / 1000} seconds${pid === null ? "" : ` by process ${pid}`}, so ${means}.`,
          "run the same command again; delete the lock only when no such command is running.",
        );
      }
      await Bun.sleep(20 + Math.random() * 30);
    }
  } catch (e) {
    if (e instanceof LockRefusal) throw e;
    throw new LockRefusal(
      `the lock \`${name}\` cannot be written, so ${means}: ${e instanceof Error ? e.message : String(e)}.`,
      "make its folder one that can be written, and run the same command again.",
    );
  }
  try {
    return await work();
  } finally {
    release(lock, token);
  }
}
