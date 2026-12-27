// STE-963 (M_498ac7) — the uv workspace layouts the member check is graded on.
//
// Each row is one tree. `member` is the folder the gate runs in. `uv` is what real uv
// answered for that tree, run once by hand (uv 0.11.x, `uv lock --offline` in every folder
// that holds a uv.lock, then `uv run --locked --offline python -c pass` in `member`):
//   "member"     — uv resolved `member` into the enclosing workspace and its lock;
//   "standalone" — uv treated `member` as a project of its own (no lockfile found);
//   "unmanaged"  — uv ran the command without syncing any environment (managed = false);
//   "error"      — uv refused the tree (its lock or its run failed).
// `expected` is what pytestCommandFor must return. It equals uv's answer ("member" →
// `uv run --locked pytest`, anything else → `python3 -m pytest`) unless `why` says why the
// toolkit deliberately answers otherwise. The suite never runs uv; it reads these answers.

export const LOCK = "# synthetic lock\n";
export const MEMBER = '[project]\nname = "svc"\nversion = "0.0.0"\n';
export const ws = (members: string, extra = ""): string => `[tool.uv.workspace]\nmembers = ${members}\n${extra}`;

export type UvAnswer = "member" | "standalone" | "unmanaged" | "error";
export type Expected = "uv-locked" | "python3" | "venv";

export interface UvLayout {
  name: string;
  files: Record<string, string>;
  member: string;
  /** Where `git init` runs, relative ("" = the tree root); null = no checkout; "file" = a worktree-style `.git` FILE at the root. */
  git: string | null | "file";
  uv: UvAnswer;
  expected: Expected;
  /** Set only when `expected` departs from uv's answer on purpose. */
  why?: string;
}

export const UV_LAYOUTS: UvLayout[] = [
  // ---- members uv accepts
  { name: "members = [packages/*] with uv.lock at the workspace root", files: { "pyproject.toml": ws('["packages/*"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER }, member: "packages/svc", git: "", uv: "member", expected: "uv-locked" },
  { name: "the glob form ./packages/*/ is normalised", files: { "pyproject.toml": ws('["./packages/*/"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER }, member: "packages/svc", git: "", uv: "member", expected: "uv-locked" },
  { name: "a workspace root that is also a [project] still counts", files: { "pyproject.toml": MEMBER.replace('"svc"', '"root"') + ws('["packages/*"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER }, member: "packages/svc", git: "", uv: "member", expected: "uv-locked" },
  { name: "a worktree's .git file marks the top level like a .git folder", files: { "pyproject.toml": ws('["packages/*"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER }, member: "packages/svc", git: "file", uv: "member", expected: "uv-locked" },
  { name: "a stray folder that exclude drops needs no pyproject.toml", files: { "pyproject.toml": ws('["packages/*"]', 'exclude = ["packages/docs"]\n'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER, "packages/docs/README.md": "x\\n" }, member: "packages/svc", git: "", uv: "member", expected: "uv-locked" },
  // Like uv: a match under a hidden folder (here `packages/.tools/bin`, as `packages/.git/hooks` would be) counts.
  { name: "a folder under a hidden folder that a members glob reaches breaks the workspace, as uv does", files: { "pyproject.toml": ws('["packages/*/*"]'), "uv.lock": LOCK, "packages/a/svc/pyproject.toml": MEMBER, "packages/.tools/bin/README": "x\n" }, member: "packages/a/svc", git: "", uv: "error", expected: "python3" },
  { name: "a hidden folder a members glob would match needs no pyproject.toml", files: { "pyproject.toml": ws('["packages/*"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER, "packages/.cache/README.md": "x\n" }, member: "packages/svc", git: "", uv: "member", expected: "uv-locked" },
  { name: "braces in exclude match nothing, so the member stays", files: { "pyproject.toml": ws('["packages/*"]', 'exclude = ["packages/{svc,x}"]\n'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER }, member: "packages/svc", git: "", uv: "member", expected: "uv-locked" },
  { name: "a listed member with its own .venv keeps today's venv interpreter", files: { "pyproject.toml": ws('["packages/*"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER, "packages/svc/.venv/bin/python": "#!/bin/sh\n" }, member: "packages/svc", git: "", uv: "member", expected: "venv", why: "the .venv/venv step comes first, as it does today" },

  // ---- shapes uv does not treat as members
  { name: "members = [packages/**] also matches packages/a, which has no pyproject.toml", files: { "pyproject.toml": ws('["packages/**"]'), "uv.lock": LOCK, "packages/a/svc/pyproject.toml": MEMBER }, member: "packages/a/svc", git: "", uv: "error", expected: "python3" },
  { name: "the member has no [project]", files: { "pyproject.toml": ws('["packages/*"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": "[tool.other]\nx = 1\n" }, member: "packages/svc", git: "", uv: "error", expected: "python3" },
  { name: "the member declares its own workspace", files: { "pyproject.toml": ws('["packages/*"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER + ws("[]") }, member: "packages/svc", git: "", uv: "error", expected: "python3" },
  // The outer workspace DOES list packages/svc: only the stop at the folder in between keeps it out.
  { name: "a project folder sits in between", files: { "pyproject.toml": ws('["packages/svc"]'), "uv.lock": LOCK, "packages/pyproject.toml": MEMBER.replace('"svc"', '"mid"'), "packages/svc/pyproject.toml": MEMBER }, member: "packages/svc", git: "", uv: "standalone", expected: "python3" },
  { name: "a tool-only pyproject.toml sits in between", files: { "pyproject.toml": ws('["packages/*/*"]'), "uv.lock": LOCK, "packages/pyproject.toml": "[tool.ruff]\nline-length = 100\n", "packages/a/svc/pyproject.toml": MEMBER }, member: "packages/a/svc", git: "", uv: "standalone", expected: "python3" },
  { name: "an unreadable pyproject.toml sits in between", files: { "pyproject.toml": ws('["packages/*/*"]'), "uv.lock": LOCK, "packages/pyproject.toml": "[project\nname = ???\n", "packages/a/svc/pyproject.toml": MEMBER }, member: "packages/a/svc", git: "", uv: "error", expected: "python3" },
  { name: "the nearest workspace excludes the member while an outer one lists it", files: { "pyproject.toml": ws('["mid/*"]'), "uv.lock": LOCK, "mid/pyproject.toml": ws('["*"]', 'exclude = ["svc"]\n'), "mid/uv.lock": LOCK, "mid/svc/pyproject.toml": MEMBER }, member: "mid/svc", git: "", uv: "standalone", expected: "python3" },
  { name: "exclude's * crosses a /", files: { "pyproject.toml": ws('["packages/**"]', 'exclude = ["packages/*"]\n'), "uv.lock": LOCK, "packages/a/b/pyproject.toml": MEMBER }, member: "packages/a/b", git: "", uv: "standalone", expected: "python3" },
  { name: "a character class in exclude drops the member", files: { "pyproject.toml": ws('["packages/*"]', 'exclude = ["packages/[s]vc"]\n'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER }, member: "packages/svc", git: "", uv: "standalone", expected: "python3" },
  { name: "a negated character class in exclude drops what it does not name", files: { "pyproject.toml": ws('["packages/*"]', 'exclude = ["packages/[!x]vc"]\n'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER }, member: "packages/svc", git: "", uv: "standalone", expected: "python3" },
  { name: "a braces pattern in members matches nothing", files: { "pyproject.toml": ws('["packages/{svc,x}"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER }, member: "packages/svc", git: "", uv: "standalone", expected: "python3" },
  { name: "a leading ! in members matches nothing", files: { "pyproject.toml": ws('["!packages/x"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER }, member: "packages/svc", git: "", uv: "standalone", expected: "python3" },
  { name: "managed = false", files: { "pyproject.toml": ws('["packages/*"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER + "[tool.uv]\nmanaged = false\n" }, member: "packages/svc", git: "", uv: "unmanaged", expected: "python3" },
  { name: "a folder another members glob matches has no pyproject.toml", files: { "pyproject.toml": ws('["packages/*"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER, "packages/docs/README.md": "x\\n" }, member: "packages/svc", git: "", uv: "error", expected: "python3" },
  { name: "a matched folder whose pyproject.toml has no [project] breaks the workspace", files: { "pyproject.toml": ws('["packages/*"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER, "packages/docs/pyproject.toml": "[tool.ruff]\nline-length = 100\n" }, member: "packages/svc", git: "", uv: "error", expected: "python3" },
  { name: "a matched folder whose pyproject.toml cannot be parsed breaks the workspace", files: { "pyproject.toml": ws('["packages/*"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER, "packages/docs/pyproject.toml": "[project\nname = ???\n" }, member: "packages/svc", git: "", uv: "error", expected: "python3" },
  { name: "exclude packages/**/* drops the member (**/ also matches no folder)", files: { "pyproject.toml": ws('["packages/*"]', 'exclude = ["packages/**/*"]\n'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER }, member: "packages/svc", git: "", uv: "standalone", expected: "python3" },
  { name: "exclude packages/**/svc drops the member", files: { "pyproject.toml": ws('["packages/*"]', 'exclude = ["packages/**/svc"]\n'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER }, member: "packages/svc", git: "", uv: "standalone", expected: "python3" },
  { name: "exclude with // is not read: today's command stays", files: { "pyproject.toml": ws('["packages/*"]', 'exclude = ["packages//svc"]\n'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER }, member: "packages/svc", git: "", uv: "standalone", expected: "python3" },
  { name: "exclude with a ./ part is not read: today's command stays", files: { "pyproject.toml": ws('["packages/*"]', 'exclude = ["packages/./svc"]\n'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER }, member: "packages/svc", git: "", uv: "standalone", expected: "python3" },
  { name: "exclude with a .. part is not read: today's command stays", files: { "pyproject.toml": ws('["packages/*"]', 'exclude = ["packages/a/../svc"]\n'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER }, member: "packages/svc", git: "", uv: "standalone", expected: "python3" },
  { name: "exclude with a class opening on ] is not read: today's command stays", files: { "pyproject.toml": ws('["packages/*"]', 'exclude = ["packages/[]s]vc"]\n'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER }, member: "packages/svc", git: "", uv: "standalone", expected: "python3" },
  { name: "exclude with a negated class opening on ] is not read: today's command stays", files: { "pyproject.toml": ws('["packages/*"]', 'exclude = ["packages/[!]a]vc"]\n'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER }, member: "packages/svc", git: "", uv: "standalone", expected: "python3" },
  { name: "exclude with an inverted range is not read, and nothing throws", files: { "pyproject.toml": ws('["packages/*"]', 'exclude = ["packages/[z-a]*"]\n'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER }, member: "packages/svc", git: "", uv: "member", expected: "python3", why: "an exclude pattern this check cannot read with certainty keeps today's command (fail-safe)" },
  { name: "exclude with an unclosed [ is not read, and nothing throws", files: { "pyproject.toml": ws('["packages/*"]', 'exclude = ["packages/["]\n'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER }, member: "packages/svc", git: "", uv: "error", expected: "python3" },
  { name: "exclude packages/s{1}vc is not a repeat count: the member stays", files: { "pyproject.toml": ws('["packages/*"]', 'exclude = ["packages/s{1}vc"]\n'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER }, member: "packages/svc", git: "", uv: "member", expected: "uv-locked" },
  { name: "a matched folder with its own workspace table breaks the workspace", files: { "pyproject.toml": ws('["packages/*"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER, "packages/x/pyproject.toml": '[project]\nname = "x"\nversion = "0.0.0"\n' + ws("[]") }, member: "packages/svc", git: "", uv: "error", expected: "python3" },
  { name: "a matched project without a version breaks the workspace", files: { "pyproject.toml": ws('["packages/*"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER, "packages/x/pyproject.toml": '[project]\nname = "x"\n' }, member: "packages/svc", git: "", uv: "error", expected: "python3" },
  { name: "a matched project with a dynamic version is fine", files: { "pyproject.toml": ws('["packages/*"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER, "packages/x/pyproject.toml": '[project]\nname = "x"\ndynamic = ["version"]\n' }, member: "packages/svc", git: "", uv: "member", expected: "uv-locked" },
  { name: "a matched project without a name breaks the workspace", files: { "pyproject.toml": ws('["packages/*"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER, "packages/x/pyproject.toml": '[project]\nversion = "1.0"\n' }, member: "packages/svc", git: "", uv: "error", expected: "python3" },
  { name: "a matched project with an empty name breaks the workspace", files: { "pyproject.toml": ws('["packages/*"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER, "packages/x/pyproject.toml": '[project]\nname = ""\nversion = "0.0.0"\n' }, member: "packages/svc", git: "", uv: "error", expected: "python3" },
  { name: "the member itself without a version is refused", files: { "pyproject.toml": ws('["packages/*"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": '[project]\nname = "svc"\n' }, member: "packages/svc", git: "", uv: "error", expected: "python3" },
  { name: "two matched projects with the same name break the workspace", files: { "pyproject.toml": ws('["packages/*"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER, "packages/x/pyproject.toml": MEMBER }, member: "packages/svc", git: "", uv: "error", expected: "python3" },
  { name: "names that differ only by case and separators collide, as uv normalises them", files: { "pyproject.toml": ws('["packages/*"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": '[project]\nname = "my_pkg"\nversion = "0.0.0"\n', "packages/x/pyproject.toml": '[project]\nname = "My.Pkg"\nversion = "0.0.0"\n' }, member: "packages/svc", git: "", uv: "error", expected: "python3" },
  { name: "a members pattern with a hidden part (packages/.*) is not read: today's command stays", files: { "pyproject.toml": ws('["packages/*", "packages/.*"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER }, member: "packages/svc", git: "", uv: "error", expected: "python3" },
  { name: "a hidden matched folder that holds a tool-only pyproject.toml breaks the workspace", files: { "pyproject.toml": ws('["packages/*"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER, "packages/.cache/pyproject.toml": "[tool.ruff]\nline-length = 100\n" }, member: "packages/svc", git: "", uv: "error", expected: "python3" },
  { name: "a listed folder has no pyproject.toml", files: { "pyproject.toml": ws('["packages/*"]'), "uv.lock": LOCK, "packages/svc/README.md": "x\n" }, member: "packages/svc", git: "", uv: "error", expected: "python3" },
  { name: "there is no uv.lock", files: { "pyproject.toml": ws('["packages/*"]'), "packages/svc/pyproject.toml": MEMBER }, member: "packages/svc", git: "", uv: "standalone", expected: "python3" },
  { name: "the workspace pyproject.toml cannot be parsed", files: { "pyproject.toml": "[tool.uv.workspace\nmembers = ???\n", "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER }, member: "packages/svc", git: "", uv: "error", expected: "python3" },
  { name: "the member pyproject.toml cannot be parsed", files: { "pyproject.toml": ws('["packages/*"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": "[project\nname = ???\n" }, member: "packages/svc", git: "", uv: "error", expected: "python3" },
  { name: "the workspace does not list the member", files: { "pyproject.toml": ws('["other/*"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER }, member: "packages/svc", git: "", uv: "standalone", expected: "python3" },

  // ---- members uv accepts that the git bound keeps out on purpose
  { name: "the git top level between the member and the workspace bounds the walk", files: { "pyproject.toml": ws('["packages/a/*"]'), "uv.lock": LOCK, "packages/a/svc/pyproject.toml": MEMBER }, member: "packages/a/svc", git: "packages", uv: "member", expected: "python3", why: "the walk never passes the git top level" },
  { name: "outside any git checkout there is no upward search", files: { "pyproject.toml": ws('["packages/*"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER }, member: "packages/svc", git: null, uv: "member", expected: "python3", why: "no checkout, no upward search" },
  { name: "the workspace is above the git top level", files: { "pyproject.toml": ws('["packages/*"]'), "uv.lock": LOCK, "packages/svc/pyproject.toml": MEMBER }, member: "packages/svc", git: "packages/svc", uv: "member", expected: "python3", why: "the walk never passes the git top level" },
];
