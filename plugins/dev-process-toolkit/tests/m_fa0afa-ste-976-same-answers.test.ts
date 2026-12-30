// STE-976 AC-STE-976.1 / .9 — adding the "may not have been reached" field moves
// no existing field. Every expected value below is a literal captured from the
// reader before the field existed. A field left out of a row holds its empty
// value (null, false or an empty list).

import { describe, expect, test } from "bun:test";

import { shellInvocations } from "../adapters/_shared/src/shell_invocations";

const OLD_FIELDS = [
  "unexpanded", "moved", "assignments", "caseArm", "background",
  "wrappers", "wrapperWords", "nestingExceeded", "unplaced",
] as const;

function oldFields(command: string): unknown[] {
  return shellInvocations(command, "/s").map((inv) => {
    const out: Record<string, unknown> = { argv: inv.argv, dir: inv.dir };
    for (const key of OLD_FIELDS) {
      const v = inv[key];
      if (v === null || v === undefined || v === false || (Array.isArray(v) && v.length === 0)) continue;
      out[key] = v;
    }
    return out;
  });
}

const ROWS: [string, unknown[]][] = [
  ["git commit -m x", [{"argv":["git","commit","-m","x"],"dir":"/s"}]],
  ["cd /c && git commit -m x", [{"argv":["cd","/c"],"dir":"/s"},{"argv":["git","commit","-m","x"],"dir":"/c","moved":true}]],
  ["cd /c; git commit -m x", [{"argv":["cd","/c"],"dir":"/s"},{"argv":["git","commit","-m","x"],"dir":"/c","moved":true}]],
  ["cd /c || exit 1; git commit", [{"argv":["cd","/c"],"dir":"/s"},{"argv":["exit","1"],"dir":"/c","moved":true},{"argv":["git","commit"],"dir":"/c","moved":true}]],
  ["false && cd /c; git commit", [{"argv":["false"],"dir":"/s"},{"argv":["cd","/c"],"dir":"/s"},{"argv":["git","commit"],"dir":"/c","moved":true}]],
  ["true || cd /c; git commit", [{"argv":["true"],"dir":"/s"},{"argv":["cd","/c"],"dir":"/s"},{"argv":["git","commit"],"dir":"/c","moved":true}]],
  ["(cd /c); git commit", [{"argv":["cd","/c"],"dir":"/s"},{"argv":["git","commit"],"dir":"/s"}]],
  ["(cd /c && git commit)", [{"argv":["cd","/c"],"dir":"/s"},{"argv":["git","commit"],"dir":"/c","moved":true}]],
  ["{ cd /c; }; git commit", [{"argv":["cd","/c"],"dir":"/s"},{"argv":["git","commit"],"dir":"/c","moved":true}]],
  ["true | cd /c; git commit", [{"argv":["true"],"dir":"/s"},{"argv":["cd","/c"],"dir":"/s"},{"argv":["git","commit"],"dir":"/c","moved":true}]],
  ["cd /c | cat; git commit", [{"argv":["cd","/c"],"dir":"/s"},{"argv":["cat"],"dir":"/c","moved":true},{"argv":["git","commit"],"dir":"/c","moved":true}]],
  ["cd /c |& cat; git commit", [{"argv":["cd","/c"],"dir":"/s"},{"argv":["cat"],"dir":"/s"},{"argv":["git","commit"],"dir":"/s"}]],
  ["if false; then cd /c; fi; git commit", [{"argv":["false"],"dir":"/s"},{"argv":["cd","/c"],"dir":"/s"},{"argv":["git","commit"],"dir":"/c","moved":true}]],
  ["if true; then :; else cd /c; fi; git commit", [{"argv":["true"],"dir":"/s"},{"argv":[":"],"dir":"/s"},{"argv":["cd","/c"],"dir":"/s"},{"argv":["git","commit"],"dir":"/c","moved":true}]],
  ["if cd /c; then git commit; fi", [{"argv":["cd","/c"],"dir":"/s"},{"argv":["git","commit"],"dir":"/c","moved":true}]],
  ["for i in; do cd /c; done; git commit", [{"argv":["cd","/c"],"dir":"/s"},{"argv":["git","commit"],"dir":"/c","moved":true}]],
  ["while false; do cd /c; done; git commit", [{"argv":["false"],"dir":"/s"},{"argv":["cd","/c"],"dir":"/s"},{"argv":["git","commit"],"dir":"/c","moved":true}]],
  ["until true; do cd /c; done; git commit", [{"argv":["true"],"dir":"/s"},{"argv":["cd","/c"],"dir":"/s"},{"argv":["git","commit"],"dir":"/c","moved":true}]],
  ["case x in y) cd /c ;; esac; git commit", [{"argv":["cd","/c"],"dir":"/s","caseArm":true},{"argv":["git","commit"],"dir":"/c","moved":true}]],
  ["case x in y) git commit ;; esac", [{"argv":["git","commit"],"dir":"/s","caseArm":true}]],
  ["f() { cd /c; }; git commit", [{"argv":["f"],"dir":"/s"},{"argv":["cd","/c"],"dir":"/s"},{"argv":["git","commit"],"dir":"/c","moved":true}]],
  ["function f { cd /c; }; git commit", [{"argv":["cd","/c"],"dir":"/s"},{"argv":["git","commit"],"dir":"/c","moved":true}]],
  ["eval 'cd /c'; git commit", [{"argv":["cd","/c"],"dir":"/s","wrappers":["eval"],"wrapperWords":[["eval"]]},{"argv":["git","commit"],"dir":"/c","moved":true}]],
  ["eval 'git -C /c commit'", [{"argv":["git","-C","/c","commit"],"dir":"/s","wrappers":["eval"],"wrapperWords":[["eval"]]}]],
  ["sh -c 'cd /c && git commit'", [{"argv":["cd","/c"],"dir":"/s","wrappers":["sh"],"wrapperWords":[["sh"]]},{"argv":["git","commit"],"dir":"/c","moved":true,"wrappers":["sh"],"wrapperWords":[["sh"]]}]],
  ["bash -c 'cd /c'; git commit", [{"argv":["cd","/c"],"dir":"/s","wrappers":["bash"],"wrapperWords":[["bash"]]},{"argv":["git","commit"],"dir":"/s"}]],
  ["cat <<EOF\ncd /c\nEOF\ngit commit", [{"argv":["cat"],"dir":"/s"},{"argv":["git","commit"],"dir":"/s"}]],
  ["bash <<EOF\ncd /c && git commit\nEOF", [{"argv":["cd","/c"],"dir":"/s","wrappers":["bash"],"wrapperWords":[["bash"]]},{"argv":["git","commit"],"dir":"/c","moved":true,"wrappers":["bash"],"wrapperWords":[["bash"]]}]],
  ["echo /c | xargs git commit", [{"argv":["echo","/c"],"dir":"/s"},{"argv":["git","commit"],"dir":"/s","wrappers":["xargs"],"wrapperWords":[["xargs","git","commit"]],"unplaced":{"by":"xargs","placeholders":[]}}]],
  ["xargs -I{} git -C {} commit", [{"argv":["git","-C","{}","commit"],"dir":"/s","wrappers":["xargs"],"wrapperWords":[["xargs","-I{}","git","-C","{}","commit"]],"unplaced":{"by":"xargs","placeholders":["{}"]}}]],
  ["pushd /c; git commit; popd; git commit", [{"argv":["pushd","/c"],"dir":"/s"},{"argv":["git","commit"],"dir":"/c","moved":true},{"argv":["popd"],"dir":"/c","moved":true},{"argv":["git","commit"],"dir":"/s"}]],
  ["export A=1; cd /c && git commit", [{"argv":["export","A=1"],"dir":"/s"},{"argv":["cd","/c"],"dir":"/s","assignments":["A=1"]},{"argv":["git","commit"],"dir":"/c","moved":true,"assignments":["A=1"]}]],
  ["d=/c; git -C $d commit", [{"argv":["git","-C","/c","commit"],"dir":"/s"}]],
  ["d=/c && cd $d; git commit", [{"argv":["cd","$d"],"dir":"/s"},{"argv":["git","commit"],"dir":"/c","moved":true}]],
  ["false && d=/c; git -C $d commit", [{"argv":["false"],"dir":"/s"},{"argv":["git","-C","/c","commit"],"dir":"/s"}]],
  ["env -C /c git commit", [{"argv":["git","commit"],"dir":"/c","moved":true,"wrappers":["env"],"wrapperWords":[["env","-C","/c"]]}]],
  ["env X=1 git -C /c commit", [{"argv":["git","-C","/c","commit"],"dir":"/s","assignments":["X=1"],"wrappers":["env"],"wrapperWords":[["env","X=1"]]}]],
  ["cd /c & git commit", [{"argv":["cd","/c"],"dir":"/s","background":true},{"argv":["git","commit"],"dir":"/s"}]],
  ["git -C /c commit &", [{"argv":["git","-C","/c","commit"],"dir":"/s","background":true}]],
  ["nohup git -C /c commit", [{"argv":["git","-C","/c","commit"],"dir":"/s","wrappers":["nohup"],"wrapperWords":[["nohup"]]}]],
  ["x=$(cd /c && git commit)", [{"argv":["cd","/c"],"dir":"/s"},{"argv":["git","commit"],"dir":"/c","moved":true}]],
  ["cd $(pwd); git commit", [{"argv":["pwd"],"dir":"/s"},{"argv":["cd","$(pwd)"],"dir":"/s"},{"argv":["git","commit"],"dir":"/s","moved":true}]],
  ["cd \"$X\" && git commit", [{"argv":["cd","$X"],"dir":"/s"},{"argv":["git","commit"],"dir":null,"unexpanded":"$X","moved":true}]],
  ["set -e; cd /c; git commit", [{"argv":["set","-e"],"dir":"/s"},{"argv":["cd","/c"],"dir":"/s"},{"argv":["git","commit"],"dir":"/c","moved":true}]],
  ["mkdir -p /c && cd /c; git commit", [{"argv":["mkdir","-p","/c"],"dir":"/s"},{"argv":["cd","/c"],"dir":"/s"},{"argv":["git","commit"],"dir":"/c","moved":true}]],
  ["git worktree add /c && cd /c\ngit commit", [{"argv":["git","worktree","add","/c"],"dir":"/s"},{"argv":["cd","/c"],"dir":"/s"},{"argv":["git","commit"],"dir":"/c","moved":true}]],
];

describe("AC-STE-976.1 / .9 — every existing field keeps its value", () => {
  for (const [command, expected] of ROWS) {
    test(JSON.stringify(command), () => {
      expect(oldFields(command)).toEqual(expected);
    });
  }
});

describe("AC-STE-976.1 — the field is added beside the existing ones", () => {
  const commitOf = (command: string) =>
    shellInvocations(command, "/s").find((i) => i.argv[0] === "git" && i.argv.includes("commit")) as unknown as {
      dir: string | null;
      unreached?: { part: string };
    };

  test("a folder set in a part that may not run carries the field and keeps its old folder", () => {
    const got = commitOf("false && cd /c; git commit");
    expect({ dir: got.dir, part: got.unreached?.part }).toEqual({ dir: "/c", part: "&&" });
  });

  test("a proven folder has no such field", () => {
    expect("unreached" in commitOf("cd /c && git commit")).toBe(false);
  });
});
