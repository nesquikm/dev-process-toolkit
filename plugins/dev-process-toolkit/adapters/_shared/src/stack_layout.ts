// stack_layout — the ONE marker table the toolkit reads a project's shape out of.
//
// STE-547. Before this module, two surfaces each carried half the knowledge and
// neither could see the other's half:
//
//   * `capture_skip_baseline.ts` knew which marker file means which TEST RUNNER
//     (`pubspec.yaml` → `flutter test`), but nothing about where source and test
//     files live.
//   * `pre-commit-tdd-orchestrator.ts` knew a set of PATH REGEXES (`^src/`,
//     `__tests__/`, `.(test|spec).(ts|tsx|js)`) and nothing about stacks — so a
//     Dart, Python, Kotlin or Go commit staging a source file AND its test
//     classified as `no-fr`, the same verdict as a commit with nothing to guard.
//
// One entry per marker, ordered most specific first, carrying BOTH halves:
// `gate` (the runner, or `null` for a stack this repo parses no count out of)
// and `layout` (where sources and tests live). A gate-less entry is still a
// recognised LAYOUT — the gate scan skips past it, the path classifier does not.
//
// The layout is deliberately data, not code: `buildLayoutPredicates` is the only
// place a path is matched, so emptying an entry's `layout` is a falsifiable
// mutation that flips exactly that stack's recognition off (AC-STE-547.6).

import { accessSync, constants, existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { STACKS, type Stack } from "./test_count_parser";

/** The gate to run for a stack, and how to read its output. */
export interface GateInvocation {
  /** Which runner's output shape `parseTestOutput` should be told to read. */
  readonly stack: Stack;
  /** argv of the gate command, run with the project root as its cwd. */
  readonly command: readonly string[];
}

/**
 * Where one stack keeps its source and test files.
 *
 * `sourceDirs` / `testDirs` are directory prefixes matched as whole path
 * segments anywhere in the path (`src/main/` matches `src/main/kotlin/X.kt`).
 * An EMPTY `sourceDirs` means "any directory" — Go keeps sources at the repo
 * root — and is not the same as an empty `sourceExtensions`, which recognises
 * nothing at all.
 *
 * Everything under a `testDirs` entry is a test whatever its extension — a
 * fixture, a README or a note in the test tree is test material. `testGlobs`
 * are `**`/`*` globs matched against the whole path, and are what recognises a
 * test file living OUTSIDE a test directory.
 */
export interface StackPathLayout {
  readonly sourceDirs: readonly string[];
  readonly sourceExtensions: readonly string[];
  readonly testDirs: readonly string[];
  readonly testGlobs: readonly string[];
}

/** One recognised project shape: its marker, its runner, and its layout. */
export interface StackLayoutEntry {
  /** The file whose presence at the project root identifies this stack. */
  readonly marker: string;
  /** Stable id — equal to `gate.stack` whenever a gate is defined. */
  readonly id: string;
  /** The gate to run, or `null` when this repo can parse no count out of it. */
  readonly gate: GateInvocation | null;
  readonly layout: StackPathLayout;
}

// A stack that answers to MORE THAN ONE marker gets ONE rule, named here and
// referenced by each of its markers. Two markers of the same stack disagreeing
// about where that stack keeps its tests is not a state worth being able to
// represent: `pytest.ini` and `pyproject.toml` are two spellings of one project
// shape, as are `build.gradle.kts` and `build.gradle`. Single-marker stacks stay
// inline — hoisting a constant used once buys nothing and costs a hop.

const PYTEST_GATE: GateInvocation = {
  stack: "pytest",
  command: ["python3", "-m", "pytest"],
};

function isExecutableFile(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * The pytest command for `projectRoot` (STE-895): `uv run pytest` when a
 * `uv.lock` sits at the root itself, else `poetry run pytest` when a
 * `poetry.lock` does, else the project's own `.venv` or `venv` interpreter
 * (absolute) with `-m pytest`, else the table's `python3 -m pytest`. The system
 * `python3` cannot import a virtual environment's packages.
 */
export function pytestCommandFor(projectRoot: string): readonly string[] {
  if (existsSync(join(projectRoot, "uv.lock"))) return ["uv", "run", "pytest"];
  if (existsSync(join(projectRoot, "poetry.lock"))) return ["poetry", "run", "pytest"];
  for (const dir of [".venv", "venv"]) {
    const py = join(projectRoot, dir, "bin", "python");
    if (isExecutableFile(py)) return [py, "-m", "pytest"];
  }
  return PYTEST_GATE.command;
}

const PYTEST_LAYOUT: StackPathLayout = {
  sourceDirs: ["src/"],
  sourceExtensions: [".py"],
  testDirs: ["tests/", "test/"],
  testGlobs: ["**/test_*.py", "**/*_test.py"],
};

const KOTLIN_LAYOUT: StackPathLayout = {
  sourceDirs: ["src/main/"],
  sourceExtensions: [".kt", ".kts", ".java"],
  testDirs: ["src/test/"],
  testGlobs: ["**/*Test.kt", "**/*Tests.kt", "**/*Test.java"],
};

/**
 * Marker file → stack. Ordered MOST SPECIFIC FIRST: a Flutter package carries a
 * `pubspec.yaml` and nothing else here, a Python project can carry either of two
 * markers, and `package.json` is the broadest of the gated three — so it stays
 * ahead of the gate-less JVM/Go entries, and a project carrying both a
 * `package.json` and a `build.gradle.kts` keeps its bun gate.
 */
export const STACK_LAYOUTS: ReadonlyArray<StackLayoutEntry> = [
  {
    marker: "pubspec.yaml",
    id: "flutter",
    gate: { stack: "flutter", command: ["flutter", "test"] },
    layout: {
      sourceDirs: ["lib/"],
      sourceExtensions: [".dart"],
      testDirs: ["test/", "integration_test/"],
      testGlobs: ["**/*_test.dart"],
    },
  },
  {
    marker: "pyproject.toml",
    id: "pytest",
    gate: PYTEST_GATE,
    layout: PYTEST_LAYOUT,
  },
  {
    marker: "pytest.ini",
    id: "pytest",
    gate: PYTEST_GATE,
    layout: PYTEST_LAYOUT,
  },
  {
    marker: "package.json",
    id: "bun",
    gate: { stack: "bun", command: ["bun", "test"] },
    layout: {
      sourceDirs: ["src/"],
      sourceExtensions: [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"],
      testDirs: ["__tests__/", "tests/"],
      testGlobs: ["**/*.test.*", "**/*.spec.*"],
    },
  },
  {
    // STE-732: AFTER `package.json`, so a repository carrying both keeps its bun
    // gate, and a Vitest package.json beside a Cargo.toml still refuses rather
    // than running cargo. Unit tests live beside the code in `src/`;
    // integration tests in `tests/`.
    marker: "Cargo.toml",
    id: "cargo",
    gate: { stack: "cargo", command: ["cargo", "test"] },
    layout: {
      sourceDirs: ["src/"],
      sourceExtensions: [".rs"],
      testDirs: ["tests/"],
      testGlobs: [],
    },
  },
  {
    marker: "build.gradle.kts",
    id: "kotlin",
    gate: null,
    layout: KOTLIN_LAYOUT,
  },
  {
    marker: "build.gradle",
    id: "kotlin",
    gate: null,
    layout: KOTLIN_LAYOUT,
  },
  {
    marker: "go.mod",
    id: "go",
    gate: null,
    layout: {
      sourceDirs: [],
      sourceExtensions: [".go"],
      testDirs: [],
      testGlobs: ["**/*_test.go"],
    },
  },
];

// STE-548 retired the "layout assumed when NO marker resolves" constant that
// stood here. There is no such layout any more: a project no marker resolves for
// is not silently read as a TypeScript one, it is reported as unidentified. What
// stood here was also a SECOND divergent TypeScript layout beside the
// `package.json` entry above — three extensions and one test directory against
// six and two — which is the private copy M142 exists to end.

/** Path predicates derived from one layout. */
export interface LayoutPredicates {
  readonly isSource: (path: string) => boolean;
  readonly isTest: (path: string) => boolean;
}

const escapeRegExp = (s: string): string =>
  s.replace(/[\\^$.|?*+()[\]{}]/g, "\\$&");

/** `lib/`, `./lib` and `lib` all name the same directory. */
const normalizeDir = (dir: string): string =>
  dir.replace(/^\.\//, "").replace(/\/+$/, "");

/** Glob → anchored RegExp: a double star crosses directories, a single one does not. */
function globToRegExp(glob: string): RegExp {
  let out = "";
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i];
    if (ch === "*") {
      if (glob[i + 1] === "*") {
        if (glob[i + 2] === "/") {
          out += "(?:.*/)?"; // `**/` — zero or more leading segments
          i += 2;
        } else {
          out += ".*";
          i += 1;
        }
      } else {
        out += "[^/]*";
      }
    } else {
      out += escapeRegExp(ch);
    }
  }
  return new RegExp(`^${out}$`);
}

/** Matches `dir` as a whole path segment prefix anywhere in the path. */
const dirToRegExp = (dir: string): RegExp =>
  new RegExp(`(^|/)${escapeRegExp(normalizeDir(dir))}/`);

/**
 * Build the `{ isSource, isTest }` pair for one layout.
 *
 * The ONLY place a staged path is matched against a stack's conventions. An
 * empty layout recognises nothing — which is exactly what makes "empty this
 * stack's rule and watch its fixture fall back to `no-fr`" a real mutation
 * rather than a re-implementation of the predicate under test.
 */
export function buildLayoutPredicates(
  layout: StackPathLayout,
): LayoutPredicates {
  const sourceDirRes = layout.sourceDirs.map(dirToRegExp);
  const testDirRes = layout.testDirs.map(dirToRegExp);
  const testGlobRes = layout.testGlobs.map(globToRegExp);
  const extensions = layout.sourceExtensions;

  const hasKnownExtension = (path: string): boolean =>
    extensions.some((ext) => path.endsWith(ext));

  const isSource = (path: string): boolean => {
    if (!hasKnownExtension(path)) return false;
    // No source dirs declared means "anywhere" (Go keeps sources at the root),
    // which is why the extension list — never this list — is the kill switch.
    if (sourceDirRes.length === 0) return true;
    return sourceDirRes.some((re) => re.test(path));
  };

  const isTest = (path: string): boolean => {
    // Outside a test directory, the naming convention is the only signal, so the
    // globs are what recognise a test there.
    if (testGlobRes.some((re) => re.test(path))) return true;
    // INSIDE the stack's test tree, everything is test material: a fixture, a
    // README or a note living there is as much a part of the suite as the
    // `.ts` beside it. Demanding a source extension here would drop exactly
    // those files out of the guard.
    return testDirRes.some((re) => re.test(path));
  };

  return { isSource, isTest };
}

/** The non-bun JavaScript test runners whose presence in package.json voids the table's `bun test` (STE-882). */
export const NON_BUN_RUNNERS: readonly string[] = ["jest", "vitest", "mocha", "ava", "jasmine", "tap", "uvu"];

/**
 * The non-bun runner `projectRoot`'s own `package.json` points at, else null:
 * null when `scripts.test` invokes `bun test`; otherwise a runner of
 * NON_BUN_RUNNERS that `scripts.test` names as a word, or `node --test`; only
 * then the first runner of NON_BUN_RUNNERS listed in `dependencies` or
 * `devDependencies` (STE-889: the script is what runs).
 */
export function packageJsonTestRunner(projectRoot: string): string | null {
  return packageJsonTestRunnerSource(projectRoot)?.runner ?? null;
}

/** A runner name standing as a whole word in a script (not part of `tapestry` or `mochaccino`). */
const scriptWordRe = (w: string): RegExp => new RegExp(`(^|[^A-Za-z0-9_-])${w}($|[^A-Za-z0-9_-])`);

/**
 * The non-bun runner `projectRoot`'s own `package.json` names, and where:
 * `scripts.test` naming one of NON_BUN_RUNNERS as a word, or `node --test`
 * (STE-882), first — the script is what runs, so it beats a dependency that
 * merely lists another runner (STE-889) — else a `dependencies`/`devDependencies`
 * key, else null. A `bun test` script short-circuits to null before either.
 */
function packageJsonTestRunnerSource(projectRoot: string): { runner: string; where: string } | null {
  const path = join(projectRoot, "package.json");
  if (!existsSync(path)) return null;
  try {
    const pkg = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    const scripts = pkg.scripts;
    const script =
      typeof scripts === "object" && scripts !== null ? (scripts as Record<string, unknown>).test : undefined;
    if (typeof script === "string" && scriptWordRe("bun\\s+test").test(script)) return null;
    if (typeof script === "string") {
      const found = NON_BUN_RUNNERS.find((r) => scriptWordRe(r).test(script));
      if (found !== undefined) return { runner: found, where: "scripts.test" };
      if (scriptWordRe("node\\s+--test").test(script)) return { runner: "node --test", where: "scripts.test" };
    }
    for (const key of ["dependencies", "devDependencies"]) {
      const deps = pkg[key];
      if (typeof deps !== "object" || deps === null) continue;
      const found = NON_BUN_RUNNERS.find((r) => Object.hasOwn(deps, r));
      if (found !== undefined) return { runner: found, where: "dependencies or devDependencies" };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * True when `projectRoot`'s own `package.json` points at a non-bun runner (vitest
 * since STE-732, any runner `packageJsonTestRunner` finds since STE-882). Such a
 * project gets NO table gate: the table's `bun test` would run the wrong runner,
 * so the front doors refuse instead.
 */
export function packageJsonNamesNonBunRunner(projectRoot: string): boolean {
  return packageJsonTestRunner(projectRoot) !== null;
}

/** The `verification.test_commands` entry suggested for each runner that has a count parser. */
const REMEDY_EXAMPLES: Readonly<Record<string, string>> = {
  jest: "{ stack: jest, command: [npx, jest, --ci] }",
  vitest: "{ stack: vitest, command: [npx, vitest, run] }",
  mocha: "{ stack: mocha, command: [npx, mocha] }",
  ava: "{ stack: ava, command: [npx, ava, --verbose] }",
  jasmine: "{ stack: jasmine, command: [npx, jasmine] }",
  tap: "{ stack: tap, command: [npx, tap] }",
  uvu: "{ stack: uvu, command: [npx, uvu] }",
  "node --test": "{ stack: node-test, command: [node, --test] }",
};

/**
 * The `verification.test_commands` entry a refusal suggests for `runner`. Every
 * runner `packageJsonTestRunner` returns has an example (STE-889); a runner
 * outside REMEDY_EXAMPLES falls back to naming the stacks the loader accepts.
 */
function remedyExample(runner: string): string {
  const example = REMEDY_EXAMPLES[runner];
  if (example !== undefined) return example;
  const declarable = STACKS.filter((s) => s !== "unknown").join(" | ");
  return `an entry whose stack is one of ${declarable}`;
}

/**
 * The NFR-10 refusal both capture front doors print when the table has no gate
 * for `projectRoot` because its `package.json` lists a non-bun runner, else null.
 */
export function tableGateRefusal(projectRoot: string): string | null {
  const source = packageJsonTestRunnerSource(projectRoot);
  if (source === null) return null;
  const { runner, where } = source;
  return (
    `${projectRoot} lists ${runner} in package.json, and the marker table has no ${runner} gate; refusing to run \`bun test\` in its place.\n` +
    `Remedy: declare the command under verification.test_commands in specs/settings.yaml, e.g. ${remedyExample(runner)}.\n` +
    `Context: ${join(projectRoot, "package.json")} lists ${runner} in ${where}`
  );
}

/** The first entry whose marker file exists directly in `projectRoot`, else null. */
export function detectStackLayout(projectRoot: string): StackLayoutEntry | null {
  for (const entry of STACK_LAYOUTS) {
    if (existsSync(join(projectRoot, entry.marker))) {
      return entry;
    }
  }
  return null;
}

/**
 * Walk up from `startDir` to the first directory carrying a recognised marker.
 *
 * Stops at a `.git` checkout root — a repository with no marker of its own is an
 * unrecognised project, not an invitation to inherit its parent's stack.
 */
export function resolveStackLayout(startDir: string): StackLayoutEntry | null {
  let dir = resolve(startDir);
  for (;;) {
    const entry = detectStackLayout(dir);
    if (entry !== null) return entry;
    if (existsSync(join(dir, ".git"))) return null;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}
