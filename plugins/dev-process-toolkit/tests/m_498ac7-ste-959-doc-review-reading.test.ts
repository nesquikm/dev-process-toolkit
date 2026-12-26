// STE-959 (M_498ac7) — the review page copies one-line references, keeps every
// heading, refuses unbalanced tags, and opens where a person can see it.
//
// Before (dpt#197): `flat()` stripped only \r and \n, and `anchorText` appended
// the heading without flattening it, so NEL, \v, \f, U+2028 and U+2029 reached
// the copied prompt mid-reference; a heading holding U+2028/U+2029 was dropped
// from the page; an unclosed allowed tag folded or wrapped the Finish section;
// and the opener refused whenever stdin was not a terminal, which in an agent's
// shell is always.
//
// The template's own functions are read out of template.html and run here, so
// the test exercises the shipped code rather than a copy of it.
//
// AC coverage: AC-STE-959.1 – .11 (.12 is the amendment in
// tests/m_0351b8-ste-935-doc-review-hardening.test.ts).

import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import * as DR from "../adapters/_shared/src/doc_review_page";
import { DRIVEN_MARKER } from "../adapters/_shared/src/driven_run_signal";

const dr = DR as any;
const PLUGIN = join(import.meta.dir, "..");
const SKILL_DIR = join(PLUGIN, "skills", "doc-review");
const TEMPLATE = readFileSync(join(SKILL_DIR, "assets", "template.html"), "utf-8");
const SKILL = readFileSync(join(SKILL_DIR, "SKILL.md"), "utf-8");
const SAMPLE_MD = readFileSync(join(SKILL_DIR, "examples", "sample.md"), "utf-8");
const SAMPLE_FRAG = readFileSync(join(SKILL_DIR, "examples", "sample.content.html"), "utf-8");
const SETTINGS_ON = "schema_version: 1\nmin_dpt_version: 3.0.0\ndoc_review:\n  enabled: true\n";

const made: string[] = [];
afterAll(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

/** A temp project with the doc_review switch on. */
function project(): string {
  const root = mkdtempSync(join(tmpdir(), "ste959-"));
  made.push(root);
  mkdirSync(join(root, "specs"), { recursive: true });
  writeFileSync(join(root, "specs", "settings.yaml"), SETTINGS_ON);
  return root;
}

/** The source of `function <name>(` in template.html: a one-liner, or a block ending at its closing brace. */
function templateFunction(name: string): string {
  const one = new RegExp(`^  function ${name}\\(.*\\}\\s*$`, "m").exec(TEMPLATE);
  if (one) return one[0];
  const block = new RegExp(`^  function ${name}\\([\\s\\S]*?\\n  \\}$`, "m").exec(TEMPLATE);
  if (!block) throw new Error(`template.html has no function ${name}`);
  return block[0];
}

/** Evaluate the named template functions against a page data object `D`. */
function templateFns(names: string[], D: unknown = { headings: [], lines: [] }): Record<string, (...a: any[]) => any> {
  const code = names.map(templateFunction).join("\n");
  return new Function("D", `${code}\nreturn { ${names.join(", ")} };`)(D);
}

const BREAKS: Array<[string, string]> = [
  ["\\r", "\r"],
  ["\\n", "\n"],
  ["\\v", "\v"],
  ["\\f", "\f"],
  ["U+0085", "\u0085"],
  ["U+2028", "\u2028"],
  ["U+2029", "\u2029"],
  // Review round: Python's splitlines also breaks at the three separators.
  ["U+001C", "\x1c"],
  ["U+001D", "\x1d"],
  ["U+001E", "\x1e"],
];
const IN_HEADING = BREAKS.filter(([n]) => n !== "\\r" && n !== "\\n");

/** True when `s` is one line under JS line terminators and under Python splitlines. */
function oneLine(s: string): boolean {
  return !/[\n\r\u2028\u2029]/.test(s) && !/[\n\r\v\f\x1c\x1d\x1e\u0085\u2028\u2029]/.test(s);
}

/** Build the sample page with its "## Goals" heading carrying `ch`; return the page's data object. */
function pageWithHeading(ch: string): { D: any; heading: any } {
  const root = project();
  const source = join(root, "doc.md");
  writeFileSync(source, SAMPLE_MD.replace("## Goals", `## Go${ch}als`));
  const fragment = join(root, "frag.html");
  writeFileSync(fragment, SAMPLE_FRAG);
  const r = dr.buildDocReviewPage({ projectRoot: root, source, fragment });
  expect(r.errors).toEqual([]);
  const html = readFileSync(r.outPath, "utf-8");
  const D = JSON.parse(/<script id="rv-data" type="application\/json">([\s\S]*?)<\/script>/.exec(html)![1]!);
  const heading = D.headings.find((h: any) => h.text.startsWith("Go"));
  return { D, heading };
}

describe("AC-STE-959.1 flat() and squash() turn every line break into one space", () => {
  const { flat, squash } = templateFns(["flat", "squash"]);
  for (const [name, ch] of BREAKS) {
    test(`flat: ${name}`, () => {
      expect(flat(`a${ch}${ch}b`)).toBe("a b");
    });
    test(`squash: ${name}`, () => {
      expect(squash(`a${ch}b`)).toBe("a b");
    });
  }
});

describe("AC-STE-959.2 a copied reference is one line whatever its heading holds", () => {
  for (const [name, ch] of IN_HEADING) {
    test(`heading with ${name}`, () => {
      const { D, heading } = pageWithHeading(ch);
      expect(heading).toBeDefined();
      const { ref } = templateFns(["headingFor", "rangeText", "anchorText", "flat", "ref"], D);
      const out = ref({ id: "goals", isAid: false, ranges: [[heading.line + 1, heading.line + 1]] });
      expect(out).toContain("Go");
      expect(oneLine(out)).toBe(true);
    });
  }
});

describe("AC-STE-959.3 a heading holding U+2028 or U+2029 is kept", () => {
  for (const [name, ch] of [["U+2028", "\u2028"], ["U+2029", "\u2029"]] as const) {
    test(`findHeadings keeps a heading with ${name}`, () => {
      const found = dr.findHeadings(["# Title", `## Go${ch}als`, "text"]);
      expect(found.map((h: any) => h.line)).toEqual([1, 2]);
    });
    test(`the built page carries the heading with ${name}`, () => {
      const { heading } = pageWithHeading(ch);
      expect(heading).toBeDefined();
    });
  }
});

describe("AC-STE-959.4 aid text and labels reach the export flattened", () => {
  test("an aid holding U+0085 exports one line", () => {
    const { flat, squash } = templateFns(["flat", "squash"]);
    const aid = squash("watch\u0085this");
    expect(oneLine(flat(aid.slice(0, 300)))).toBe(true);
  });
  test("line() passes aid text and labels through flat()", () => {
    const line = templateFunction("line");
    expect(line).toContain("flat(item.text");
    expect(line).toContain("flat(item.label)");
  });
});

describe("AC-STE-959.5 unbalanced tags are refused with their fragment line", () => {
  const errs = (html: string): string[] => dr.parseFragment(html, 10).errors;
  const refused: Array<[string, string, string]> = [
    ["details left open", `<section id="tldr"><h2>x</h2>\n<details><summary>s</summary><p>t</p>\n</section>`, "details"],
    ["a left open", `<section id="tldr"><h2>x</h2><p><a href="#tldr">t</p></section>`, "a"],
    ["p left open", `<section id="tldr"><h2>x</h2><p>t\n</section>`, "p"],
    ["li left open", `<section id="tldr"><h2>x</h2><ul><li>t</ul></section>`, "li"],
    ["self-closed details", `<section id="tldr"><h2>x</h2><details/><p>t</p></section>`, "details"],
    ["mismatched close", `<section id="tldr"><h2>x</h2><p><em>t</p></em></section>`, "p"],
    ["stray close", `<section id="tldr"><h2>x</h2><p>t</p></section></div>`, "div"],
  ];
  for (const [name, html, tag] of refused) {
    test(name, () => {
      const e = errs(html);
      expect(e.length).toBeGreaterThan(0);
      expect(e.some((m) => /^fragment line \d+: /.test(m) && new RegExp(`</?${tag}\\b`).test(m))).toBe(true);
    });
  }
  // Review round 1 (Pass 2): one missing close gives one error, not a cascade; a
  // self-close is named as the cause; a closing tag on a void element is refused.
  test("one missing close tag gives one error", () => {
    expect(errs(`<section id="tldr"><h2>x</h2><ul><li>t</ul></section>`)).toHaveLength(1);
  });
  test("a self-closed non-void element is named as self-closed", () => {
    const e = errs(`<section id="tldr"><h2>x</h2><details/><p>t</p></section>`);
    expect(e.some((m) => m.includes("<details/>"))).toBe(true);
  });
  for (const v of ["br", "hr"]) {
    test(`</${v}> is refused: ${v} is void`, () => {
      const e = errs(`<section id="tldr"><h2>x</h2><p>a</${v}>b</p></section>`);
      expect(e.some((m) => m.includes(`</${v}>`))).toBe(true);
    });
  }
  // Review round 2 (Pass 2): the ordering paths of the round-1 fix, pinned.
  test("a close that skips two elements gives one error each, outer to inner, and the stack stays right", () => {
    const e = errs(`<section id="tldr"><h2>x</h2><div><ul><li>t</div><p>after</p></section>`);
    expect(e).toHaveLength(2);
    expect(e[0]).toContain("<ul> is never closed before </div>");
    expect(e[1]).toContain("<li> is never closed before </div>");
  });
  test("the self-close flag is per tag: a later plain unclosed tag is not called self-closing", () => {
    const e = errs(`<section id="tldr"><h2>x</h2><details/><p>t</section>`);
    expect(e.some((m) => m.includes("<details/>"))).toBe(true);
    const p = e.find((m) => /<p>/.test(m));
    expect(p).toBeDefined();
    expect(p).not.toContain("self-closing");
  });
  test("a self-closed element that a later close tag closes is not an error", () => {
    expect(errs(`<section id="tldr"><h2>x</h2><details/><summary>s</summary></details></section>`)).toEqual([]);
  });
  test("void br and hr need no closing tag", () => {
    expect(errs(`<section id="tldr"><h2>x</h2><p>a<br>b<br/>c</p><hr><hr/></section>`)).toEqual([]);
  });
  test("a fragment with an unclosed tag writes no page", () => {
    const root = project();
    const source = join(root, "doc.md");
    writeFileSync(source, SAMPLE_MD);
    const fragment = join(root, "frag.html");
    writeFileSync(fragment, SAMPLE_FRAG + '\n<details><summary>open</summary><p>never closed</p>\n');
    const r = dr.buildDocReviewPage({ projectRoot: root, source, fragment });
    expect(r.outPath).toBeNull();
    expect(r.errors.some((m: string) => m.includes("details"))).toBe(true);
  });
});

describe("AC-STE-959.6 the sample still builds and the contract says what closes", () => {
  test("the shipped sample builds with zero errors", () => {
    const root = project();
    const source = join(root, "doc.md");
    writeFileSync(source, SAMPLE_MD);
    const fragment = join(root, "frag.html");
    writeFileSync(fragment, SAMPLE_FRAG);
    expect(dr.buildDocReviewPage({ projectRoot: root, source, fragment }).errors).toEqual([]);
  });
  test("the Fragment contract names the closing rule", () => {
    const at = SKILL.indexOf("## Fragment contract");
    const section = SKILL.slice(at, SKILL.indexOf("\n## ", at + 5));
    expect(section).toContain("every allowed element except `br` and `hr`");
    expect(section).toContain("`p` and `li`");
    expect(section).toContain("self-closing slash");
  });
});

describe("AC-STE-959.7 no placeholder test titles remain", () => {
  const placeholder = "AC-" + "DOCREVIEW";
  test("no describe or test title in tests/ carries the placeholder id", () => {
    const dir = join(PLUGIN, "tests");
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".ts"))) {
      const text = readFileSync(join(dir, f), "utf-8");
      expect(new RegExp(`(?:describe|test)\\(\\s*["'\`]${placeholder}`).test(text)).toBe(false);
    }
  });
  test("the hardening suite no longer names the placeholder tests", () => {
    const text = readFileSync(join(PLUGIN, "tests", "m_0351b8-ste-935-doc-review-hardening.test.ts"), "utf-8");
    expect(text).not.toContain("the contribution's page tests");
  });
});

describe("AC-STE-959.8 the opener decision reads four facts, never stdin", () => {
  const base = { invocationText: "review it", env: {} as Record<string, string>, platform: "darwin" };
  const decide = (over: Partial<typeof base>, extra: Record<string, unknown> = {}) =>
    dr.shouldOpenPage({ ...base, ...over, ...extra });
  const cases: Array<[string, Partial<typeof base>, boolean, RegExp | null]> = [
    ["all four hold on darwin", {}, true, null],
    ["driven run", { invocationText: `go ${DRIVEN_MARKER}` }, false, /driven/i],
    ["CI set", { env: { CI: "true" } }, false, /\bCI\b/],
    ["CI empty counts as unset", { env: { CI: "" } }, true, null],
    ["SSH_CONNECTION", { env: { SSH_CONNECTION: "1 2 3 4" } }, false, /SSH/],
    ["SSH_CLIENT", { env: { SSH_CLIENT: "1 2 3" } }, false, /SSH/],
    ["SSH_TTY", { env: { SSH_TTY: "/dev/pts/1" } }, false, /SSH/],
    ["linux without a display", { platform: "linux" }, false, /display/i],
    ["linux with DISPLAY", { platform: "linux", env: { DISPLAY: ":0" } }, true, null],
    ["linux with WAYLAND_DISPLAY", { platform: "linux", env: { WAYLAND_DISPLAY: "wayland-0" } }, true, null],
    ["linux with an empty DISPLAY", { platform: "linux", env: { DISPLAY: "" } }, false, /display/i],
    ["another platform", { platform: "win32" }, false, /display/i],
    ["all fail: the first is named", { invocationText: `go ${DRIVEN_MARKER}`, env: { CI: "1", SSH_TTY: "x" }, platform: "linux" }, false, /driven/i],
  ];
  for (const [name, over, open, reason] of cases) {
    test(name, () => {
      const d = decide(over);
      expect(d.open).toBe(open);
      if (reason) expect(d.reason).toMatch(reason);
    });
  }
  test("the TTY state does not change the answer", () => {
    expect(decide({}, { isTTY: false }).open).toBe(true);
    expect(decide({ platform: "linux" }, { isTTY: true }).open).toBe(false);
  });
});

describe("AC-STE-959.9 the opener is awaited; a failure still prints the link", () => {
  const build = () => {
    const root = project();
    const source = join(root, "doc.md");
    writeFileSync(source, SAMPLE_MD);
    const fragment = join(root, "frag.html");
    writeFileSync(fragment, SAMPLE_FRAG);
    return { root, source, fragment };
  };
  const openEnv = { env: {}, platform: "darwin", invocationText: "review it" };
  const runOpen = async (argv: string[], env: Record<string, unknown>) => {
    // Review round: no call can reach the real opener by passing only
    // openerTimeoutMs, or an argument list from a variable.
    if (typeof env.opener !== "function") throw new Error("runOpen(): inject env.opener as a function");
    const out: string[] = [];
    const code = await dr.main(argv, (s: string) => out.push(s), env);
    return { code, out: out.join("") };
  };

  test("openWith rejects, naming the command, when the program does not exist", async () => {
    expect(typeof dr.openWith).toBe("function");
    const cmd = `dpt-no-such-opener-${process.pid}`;
    let message = "";
    try {
      await dr.openWith(cmd, ["/nonexistent.html"]);
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain(cmd);
  });
  test("the default opener runs `open` on darwin and `xdg-open` elsewhere, with the page path", async () => {
    expect(typeof dr.defaultOpener).toBe("function");
    const calls: Array<[string, readonly string[]]> = [];
    const fake = async (cmd: string, args: readonly string[]) => {
      calls.push([cmd, args]);
    };
    await dr.defaultOpener("/p/page.html", "darwin", fake);
    await dr.defaultOpener("/p/page.html", "linux", fake);
    expect(calls).toEqual([
      ["open", ["/p/page.html"]],
      ["xdg-open", ["/p/page.html"]],
    ]);
  });
  test("openWith resolves once a real program has spawned", async () => {
    await dr.openWith("true", []);
  });
  test("a rejected opener prints 'not opened: opener failed (…)' and the link, exit 0", async () => {
    const { root, source, fragment } = build();
    const r = await runOpen([root, source, fragment, "--open"], {
      ...openEnv,
      opener: async () => {
        throw new Error("spawn boom ENOENT");
      },
    });
    expect(r.code).toBe(0);
    expect(r.out).toContain("not opened: opener failed (");
    expect(r.out).toContain("boom");
    expect(r.out).toContain("file://");
  });
  // Review round 1 (Pass 2): an opener that never settles must not hang the helper.
  test("an opener that never settles times out into 'not opened', link printed, exit 0", async () => {
    const { root, source, fragment } = build();
    const r = await runOpen([root, source, fragment, "--open"], {
      ...openEnv,
      openerTimeoutMs: 50,
      opener: () => new Promise<void>(() => {}),
    });
    expect(r.code).toBe(0);
    expect(r.out).toContain("not opened: opener failed (");
    expect(r.out).toContain("timed out");
    expect(r.out).toContain("file://");
  });
  test("an opener that throws synchronously is caught: 'not opened', link printed, exit 0", async () => {
    const { root, source, fragment } = build();
    const r = await runOpen([root, source, fragment, "--open"], {
      ...openEnv,
      opener: () => {
        throw new Error("sync boom");
      },
    });
    expect(r.code).toBe(0);
    expect(r.out).toContain("not opened: opener failed (");
    expect(r.out).toContain("sync boom");
    expect(r.out).toContain("file://");
  });
  test("the opener timer is cleared once a fast opener settles", async () => {
    const { root, source, fragment } = build();
    const real = globalThis.clearTimeout;
    let cleared = 0;
    globalThis.clearTimeout = ((t: Parameters<typeof clearTimeout>[0]) => {
      cleared++;
      return real(t);
    }) as typeof clearTimeout;
    try {
      await runOpen([root, source, fragment, "--open"], { ...openEnv, openerTimeoutMs: 60_000, opener: async () => {} });
    } finally {
      globalThis.clearTimeout = real;
    }
    expect(cleared).toBeGreaterThanOrEqual(1);
  });
  test("an opener that rejects after the timeout raises no unhandled rejection", async () => {
    const { root, source, fragment } = build();
    let unhandled = 0;
    const onUnhandled = () => {
      unhandled++;
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      const r = await runOpen([root, source, fragment, "--open"], {
        ...openEnv,
        openerTimeoutMs: 20,
        opener: () => new Promise<void>((_, rej) => setTimeout(() => rej(new Error("late")), 80)),
      });
      expect(r.out).toContain("timed out");
      await new Promise((res) => setTimeout(res, 150));
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
    expect(unhandled).toBe(0);
  });
  test("an opener that succeeds is called once and the link is still printed", async () => {
    const { root, source, fragment } = build();
    const opened: string[] = [];
    const r = await runOpen([root, source, fragment, "--open"], { ...openEnv, opener: async (p: string) => { opened.push(p); } });
    expect(r.code).toBe(0);
    expect(opened.length).toBe(1);
    expect(r.out).not.toContain("not opened:");
    expect(r.out).toContain("file://");
  });
});

describe("AC-STE-959.10 every --open in the doc-review tests goes through an injected opener", () => {
  test("the hardening suite's run() refuses --open, and both runOpen() helpers demand an opener function", () => {
    const text = readFileSync(join(PLUGIN, "tests", "m_0351b8-ste-935-doc-review-hardening.test.ts"), "utf-8");
    expect(text).toMatch(/const run = [\s\S]{0,400}"--open"[\s\S]{0,200}throw/);
    expect(text).toMatch(/const runOpen = async \(argv: string\[\], env: \{ opener: /);
    for (const f of ["m_0351b8-ste-935-doc-review-hardening.test.ts", "m_498ac7-ste-959-doc-review-reading.test.ts"]) {
      const t = readFileSync(join(PLUGIN, "tests", f), "utf-8");
      expect(t).toMatch(/const runOpen = async[\s\S]{0,300}typeof env\.opener !== "function"[\s\S]{0,80}throw/);
    }
  });
  test("every --open argument in the doc-review test files sits in a runOpen call with an opener key", () => {
    const checks = /\.includes\("--open"\)|toContain\("--open"\)|matchAll|toMatch|"--open" in|const lit/;
    for (const f of ["m_0351b8-ste-935-doc-review-hardening.test.ts", "doc-review-page.test.ts", "m_498ac7-ste-959-doc-review-reading.test.ts"]) {
      const text = readFileSync(join(PLUGIN, "tests", f), "utf-8");
      const lit = '"--' + 'open"';
      for (let at = text.indexOf(lit); at >= 0; at = text.indexOf(lit, at + 1)) {
        const lineStart = text.lastIndexOf("\n", at) + 1;
        const line = text.slice(lineStart, text.indexOf("\n", at));
        if (checks.test(line)) continue;
        const call = text.lastIndexOf("runOpen(", at);
        expect(call).toBeGreaterThanOrEqual(0);
        const span = text.slice(call, text.indexOf(");", at));
        expect(span.includes("\n  });") || span.includes("\n    });")).toBe(false);
        expect(span).toMatch(/\bopener\s*:/);
      }
    }
  });
});

describe("AC-STE-959.11 the skill opens only on its final build", () => {
  test("step 6 names the final build and no longer says 'only on a terminal'", () => {
    const step6 = SKILL.slice(SKILL.indexOf("\n6."), SKILL.indexOf("\n7."));
    expect(step6).toContain("Pass `--open` only on your final build");
    expect(step6).toMatch(/earlier\s+builds run without it/);
    expect(step6).not.toMatch(/every build/i);
    expect(step6).not.toContain("only on a terminal");
  });
  test("there is no marker file", () => {
    expect(SKILL).not.toContain(".opened");
    expect(readFileSync(join(PLUGIN, "adapters", "_shared", "src", "doc_review_page.ts"), "utf-8")).not.toContain(".opened");
  });
});
