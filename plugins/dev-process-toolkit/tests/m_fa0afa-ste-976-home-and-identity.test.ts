// STE-976 AC-STE-976.12, .13, .14 — an identity override names no folder, and a
// folder written below the home folder is read as one.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { resolveCommitTarget } from "../adapters/_shared/src/commit_target_repo";
import { changeDirectory, shellInvocations } from "../adapters/_shared/src/shell_invocations";
import { makeSpanFixture, type SpanFixture } from "./_span_fixture";

let fx: SpanFixture;
beforeAll(() => {
  fx = makeSpanFixture("M_ste976_identity");
});
afterAll(() => fx?.cleanup());

describe("AC-STE-976.12 / .14 — a literal or whole quoted identity value is read", () => {
  for (const command of [
    "git -c user.name=Someone commit -m x",
    'git -c user.name="$(id -un)" commit -m x',
    'git -c user.email="$(id -un)" commit -m x',
    'git -c user.name="$V" commit -m x',
    'git -c user.email="$V" commit -m x',
    "git -c user.name='a $b' commit -m x",
    'git -c "user.name=$V" commit -m x',
    'git -c User.Name="${V}" commit -m x',
  ]) {
    test(command, () => {
      const got = resolveCommitTarget(command, fx.a);
      expect({ unresolved: got.unresolved, root: got.repoRoot && realpathSync(got.repoRoot) }).toEqual({
        unresolved: null,
        root: realpathSync(fx.a),
      });
    });
  }

  for (const command of [
    "git -c user.name=$(id -un) commit -m x",
    "git -c user.name=$V commit -m x",
    "git -c user.email=$V commit -m x",
    'git -c user.name="$@" commit -m x',
    'git -c user.name="${a[@]}" commit -m x',
    'git -c user.name="${V:-x}" commit -m x',
    "git -c user.name='$V'$V commit -m x",
    'echo "user.name=$V"; git -c user.name=$V commit -m x',
    'git -c user.name="$V" -c user.name=$V commit -m x',
    'git -c "$K=$V" commit -m x',
    'git -c core.hooksPath="$V" commit -m x',
  ]) {
    test(`stays unreadable: ${command}`, () => {
      const got = resolveCommitTarget(command, fx.a);
      expect({ isCommit: got.isCommit, roots: got.repoRoots }).toEqual({ isCommit: true, roots: [] });
    });
  }
});

function commitFolder(command: string): { dir: string | null; unexpanded: string | null } {
  const inv = shellInvocations(command, "/s").find((i) => i.argv[0] === "git" && i.argv.includes("commit"));
  if (inv === undefined) throw new Error(`no git commit read from: ${command}`);
  // `dir` is the shell's folder: a `-C` word is applied to it, as the resolver does.
  const from = { dir: inv.dir, word: inv.unexpanded, moved: inv.moved };
  const at = inv.argv[1] === "-C" ? changeDirectory(from, inv.argv[2]) : from;
  return { dir: at.dir, unexpanded: at.word };
}

const BELOW_HOME = join(homedir(), "invented-x");

describe("AC-STE-976.13 — a folder below the home folder is read", () => {
  for (const command of [
    "cd ~/invented-x && git commit",
    "cd $HOME/invented-x && git commit",
    "cd ${HOME}/invented-x && git commit",
    "D=~/invented-x; git -C $D commit",
    "D=$HOME/invented-x; git -C $D commit",
    'D=$HOME/invented-x && git -C "$D" commit',
  ]) {
    test(command, () => {
      expect(commitFolder(command)).toEqual({ dir: BELOW_HOME, unexpanded: null });
    });
  }

  test("a quoted tilde is no home folder", () => {
    expect(commitFolder('D="~/invented-x"; git -C "$D" commit').dir).not.toBe(BELOW_HOME);
  });
});

describe("AC-STE-976.13 / .14 — a command that touches HOME has no home folder read", () => {
  for (const command of [
    "HOME=/elsewhere; cd ~/invented-x && git commit",
    "HOME=/elsewhere; D=~/invented-x; git -C $D commit",
    "export HOME=/elsewhere; cd $HOME/invented-x && git commit",
    "unset HOME; D=$HOME/invented-x; git -C $D commit",
    "read HOME; cd ~/invented-x && git commit",
    "echo ${HOME:-x}; cd ~/invented-x && git commit",
  ]) {
    test(command, () => {
      // The folder itself does not exist, so the reader is asked, not the resolver.
      const got = commitFolder(command);
      expect({ read: got.dir !== null && got.unexpanded === null }).toEqual({ read: false });
    });
  }
});
