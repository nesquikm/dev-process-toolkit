// STE-885 — a worker name resolves a relative repository root.
//
// Given `.` as the repository root, the basename was read as empty and the name
// refused. A relative root now resolves against the working directory before the
// basename is taken. Fixtures are temp directories only; every test restores the
// working directory it changed.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  WorkerNameRefusedError,
  workerRemoteControlName,
} from "./deliver_worker_name";

const MODULE = join(import.meta.dir, "deliver_worker_name.ts");

let originalCwd: string;
let parent: string;
let alpha: string;

beforeEach(() => {
  originalCwd = process.cwd();
  parent = mkdtempSync(join(tmpdir(), "ste-885-"));
  alpha = join(parent, "alpha");
  mkdirSync(join(alpha, "beta"), { recursive: true });
});

afterEach(() => {
  process.chdir(originalCwd);
  rmSync(parent, { recursive: true, force: true });
});

describe("AC-STE-885.1 — a relative root names the directory it resolves to", () => {
  test("`.` run from alpha names alpha", () => {
    process.chdir(alpha);
    expect(workerRemoteControlName({ repoRoot: ".", identity: "M_abc123" })).toBe(
      "alpha-m_abc123",
    );
  });

  test("`..` run from alpha/beta names alpha", () => {
    process.chdir(join(alpha, "beta"));
    expect(workerRemoteControlName({ repoRoot: "..", identity: "M_abc123" })).toBe(
      "alpha-m_abc123",
    );
  });

  test("`./beta` run from alpha names beta", () => {
    process.chdir(alpha);
    expect(
      workerRemoteControlName({ repoRoot: "./beta", identity: "M_abc123" }),
    ).toBe("beta-m_abc123");
  });

  test("`beta/` run from alpha names beta", () => {
    process.chdir(alpha);
    expect(
      workerRemoteControlName({ repoRoot: "beta/", identity: "M_abc123" }),
    ).toBe("beta-m_abc123");
  });

  test("`./beta/..` run from alpha names alpha (the `..` is collapsed)", () => {
    process.chdir(alpha);
    expect(
      workerRemoteControlName({ repoRoot: "./beta/..", identity: "M_abc123" }),
    ).toBe("alpha-m_abc123");
  });
});

describe("AC-STE-885.3 — the CLI accepts `.` as the repository root", () => {
  test("`bun run deliver_worker_name.ts . M_abc123` from alpha prints the name and exits 0", () => {
    const result = Bun.spawnSync(["bun", "run", MODULE, ".", "M_abc123"], {
      cwd: alpha,
      stdout: "pipe",
      stderr: "pipe",
    });
    expect({
      exitCode: result.exitCode,
      stdout: result.stdout.toString().trim(),
      stderr: result.stderr.toString().trim(),
    }).toEqual({ exitCode: 0, stdout: "alpha-m_abc123", stderr: "" });
  });
});

describe("AC-STE-885.4 — a root resolving to `/` still refuses", () => {
  function refusalFor(repoRoot: string): WorkerNameRefusedError {
    let caught: unknown = null;
    try {
      workerRemoteControlName({ repoRoot, identity: "M_abc123" });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(WorkerNameRefusedError);
    return caught as WorkerNameRefusedError;
  }

  test("`/` refuses with the empty-basename (nothing_left) refusal", () => {
    const refusal = refusalFor("/");
    expect(refusal.rule).toBe("nothing_left");
    expect(refusal.message.split("\n")[0]).toBe(
      'Refusing: to name a worker: the composed name "-m_abc123" is outside the agent-name grammar.',
    );
  });

  test("a relative root that climbs to `/` refuses the same way", () => {
    process.chdir(alpha);
    const depth = alpha.split("/").filter((s) => s.length > 0).length;
    const climb = Array.from({ length: depth + 2 }, () => "..").join("/");
    const refusal = refusalFor(climb);
    expect(refusal.rule).toBe("nothing_left");
    expect(refusal.message.split("\n")[0]).toBe(
      'Refusing: to name a worker: the composed name "-m_abc123" is outside the agent-name grammar.',
    );
  });
  // Phase 3 hardening (review finding): `resolve("")` is the working directory, so without a
  // guard an empty root would quietly name whatever directory the caller stands in. It keeps
  // today's empty-basename refusal instead.
  test("an empty root still refuses with the empty-basename refusal", () => {
    process.chdir(alpha);
    const refusal = refusalFor("");
    expect(refusal.rule).toBe("nothing_left");
  });
});
