// The /doc-review front door and the /spec-write offer: the page builder's own
// suite, from the outside contribution that STE-935 adopted. Its describes
// carried placeholder ids until STE-959 gave them plain names.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildDocReviewPage, main } from "../adapters/_shared/src/doc_review_page";
import { docReviewPagesDir } from "../adapters/_shared/src/dpt_paths";

const PLUGIN_ROOT = join(import.meta.dir, "..");
const SKILL_DIR = join(PLUGIN_ROOT, "skills", "doc-review");
const SRC = join(PLUGIN_ROOT, "adapters", "_shared", "src");

const SOURCE = [
  "# Offline notes",
  "",
  "## Goals",
  "",
  "Sync within 30 seconds.",
  "Retry up to 5 times.",
  "",
  "## Risks",
  "",
  "Clock skew <breaks> ordering & more.",
].join("\n") + "\n";

/** A fragment that covers every non-blank line and passes every check. */
const GOOD = `
<section id="tldr"><h2>In short</h2><p>Notes sync within 30 seconds.</p></section>
<section id="ledger"><h2>Ledger</h2><table class="rv-ledger"><tbody>
<tr class="rv-item" data-id="L1" data-lines="5"><td>L1</td><td>Sync within 30 seconds.</td><td>requirement</td><td>no</td></tr>
</tbody></table></section>
<section id="doc"><h2>Document</h2>
<section class="rv-item rv-doc" data-id="S1" data-lines="3-6"><h3>Goals</h3><p class="rv-summary">Sync and retry, see L12 and v2.1.</p></section>
<section class="rv-item rv-doc" data-id="S2" data-lines="8-10"><h3>Risks</h3><p class="rv-summary">Clock skew.</p></section>
</section>
<section id="aids"><h2>Aids</h2><ul class="rv-aids">
<li class="rv-item rv-aid" data-id="A1" data-sev="should-fix" data-kind="vague" data-lines="5"><a href="#rv-S1">S1</a> has no unit.</li>
</ul></section>
<section id="omitted"><h2>Omitted</h2><ul><li class="rv-omit" data-lines="1">title</li></ul></section>
`;

let dir: string;
let source: string;
const fragmentFile = (html: string): string => {
  const p = join(dir, `frag-${Math.random().toString(36).slice(2)}.html`);
  writeFileSync(p, html);
  return p;
};
const build = (html: string) =>
  buildDocReviewPage({ projectRoot: dir, source, fragment: fragmentFile(html) });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "doc-review-"));
  source = join(dir, "notes.md");
  writeFileSync(source, SOURCE);
  mkdirSync(join(dir, "specs"), { recursive: true });
  writeFileSync(join(dir, "specs", "settings.yaml"), "schema_version: 1\nmin_dpt_version: 3.0.0\ndoc_review:\n  enabled: true\n"); // AC-STE-935.25
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("doc-review page: errors write no page", () => {
  test("the good fragment writes the page with no errors and no warnings", () => {
    const r = build(GOOD);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.outPath).not.toBeNull();
  });

  const cases: Array<[string, string, RegExp]> = [
    ["a script tag", GOOD + "\n<script>alert(1)</script>", /<script> is not allowed/],
    ["an iframe", GOOD + '\n<iframe src="#x"></iframe>', /<iframe> is not allowed/],
    ["a stylesheet link", GOOD + '\n<link rel="stylesheet" href="#x">', /<link> is not allowed/],
    ["a meta tag", GOOD + "\n<meta charset=utf-8>", /<meta> is not allowed/],
    ["a form", GOOD + "\n<form></form>", /<form> is not allowed/],
    ["an event handler", GOOD + '\n<p onclick="x()">p</p>', /event handler onclick=/],
    ["a remote image", GOOD + '\n<img src="https://example.com/a.png">', /loads a resource/],
    ["a javascript: link", GOOD + '\n<a href="javascript:x()">x</a>', /javascript: link/],
    ["an external CSS url", GOOD + '\n<p style="background: url(https://e.com/a.png)">p</p>', /external resource/],
    ["an @import in <style>", GOOD + "\n<style>@import 'x.css';</style>", /<style> references an external resource/],
    ["malformed data-lines", GOOD.replace('data-lines="8-10"', 'data-lines="eight"'), /must look like/],
    ["out-of-range data-lines", GOOD.replace('data-lines="8-10"', 'data-lines="8-99"'), /outside the source/],
    ["a duplicate data-id", GOOD.replace('data-id="S2"', 'data-id="S1"'), /duplicate data-id="S1"/],
    ["a duplicate id", GOOD + '\n<p id="tldr">x</p>', /duplicate id="tldr"/],
    ["an aid without data-sev", GOOD.replace(' data-sev="should-fix"', ""), /data-sev must be one of/],
    ["a missing required section", GOOD.replace('id="aids"', 'id="notes"'), /missing required <section id="aids">/],
    ["no rv-doc section", GOOD.replace(/rv-item rv-doc/g, "rv-item"), /no document sections/],
  ];
  for (const [name, html, pattern] of cases) {
    test(`${name} is an error and no page is written`, () => {
      const r = build(html);
      expect(r.outPath).toBeNull();
      expect(r.errors.some((e) => pattern.test(e))).toBe(true);
      expect(existsSync(docReviewPagesDir(dir))).toBe(false);
    });
  }

  test("an error names the fragment line of the offending tag", () => {
    const r = build(GOOD + "\n\n<script>x</script>");
    const lines = (GOOD + "\n\n").split("\n").length;
    expect(r.errors).toContain(`fragment line ${lines}: <script> is not allowed: scripts are added by the template; the fragment must not contain any`);
  });

  test("the CLI exits 1 on errors, 0 on success, 2 on usage", () => {
    const out: string[] = [];
    expect(main([dir, source, fragmentFile(GOOD + "<script></script>")], (s) => out.push(s))).toBe(1);
    expect(out.join("")).toContain("page NOT written");
    expect(main([dir, source, fragmentFile(GOOD)], () => {})).toBe(0);
    expect(main([dir, source], () => {})).toBe(2);
  });
});

describe("doc-review page: coverage", () => {
  test("a line neither shown nor omitted warns with the section and range; omitting it clears the warning", () => {
    const narrowed = GOOD.replace('data-lines="8-10"', 'data-lines="8"');
    const r = build(narrowed);
    expect(r.outPath).not.toBeNull();
    expect(r.warnings).toContain('section "Risks" (L8) has lines not shown: L10');
    const omitted = narrowed.replace('<li class="rv-omit" data-lines="1">title</li>', '<li class="rv-omit" data-lines="1">title</li><li class="rv-omit" data-lines="10">risk text</li>');
    expect(build(omitted).warnings).toEqual([]);
  });
});

describe("doc-review page: foreign numbers", () => {
  test("a number not in the source warns with context; identifiers do not", () => {
    const r = build(GOOD.replace("within 30 seconds.</p></section>", "within 45 seconds.</p></section>"));
    expect(r.warnings.some((w) => w.startsWith('"45" is not in the source: …') && w.includes("within 45 seconds"))).toBe(true);
    expect(r.warnings.some((w) => /"12"|"2\.1"/.test(w))).toBe(false);
  });
});

describe("doc-review page: the page", () => {
  test("embeds the source verbatim with < escaped, the sha prefix, and no unreplaced token", () => {
    const r = build(GOOD);
    const page = readFileSync(r.outPath!, "utf-8");
    const sha = createHash("sha256").update(SOURCE).digest("hex").slice(0, 12);
    expect(page).toContain(`sha ${sha}`);
    const json = /<script id="rv-data" type="application\/json">(.*?)<\/script>/s.exec(page)![1]!;
    expect(json).not.toContain("<breaks>");
    const data = JSON.parse(json);
    expect(data.lines).toEqual(SOURCE.replace(/\n$/, "").split("\n"));
    expect(data.hash).toBe(sha);
    expect(page).not.toMatch(/__RV_[A-Z]+__/);
  });
});

describe("doc-review page: default output path", () => {
  test("AC-STE-935.5/.18 the page lands under docReviewPagesDir, named from the project-relative path", () => {
    const r = buildDocReviewPage({ projectRoot: dir, source, fragment: fragmentFile(GOOD) });
    expect(r.outPath).not.toBeNull();
    expect(r.outPath!.startsWith(docReviewPagesDir(dir) + "/")).toBe(true);
    expect(r.outPath).not.toBe(join(docReviewPagesDir(dir), "notes.html"));
    expect(existsSync(r.outPath!)).toBe(true);
  });

  test("no other module composes the doc-review page directory", () => {
    const composers = readdirSync(SRC)
      .filter((f) => f.endsWith(".ts") && f !== "dpt_paths.ts")
      .filter((f) => /["']ledger["']\s*,\s*["']doc-review["']|ledger\/doc-review/.test(readFileSync(join(SRC, f), "utf-8")));
    expect(/["']ledger["']\s*,\s*["']doc-review["']/.test(readFileSync(join(SRC, "dpt_paths.ts"), "utf-8"))).toBe(true);
    expect(composers).toEqual([]);
  });
});

describe("doc-review page: the shipped example", () => {
  test("builds with zero errors and zero warnings", () => {
    // Amended by AC-STE-935.17 (M_0351b8): the example is copied into the project, since sources outside it are refused.
    const source = join(dir, "sample.md");
    const fragment = join(dir, "sample.content.html");
    writeFileSync(source, readFileSync(join(SKILL_DIR, "examples", "sample.md"), "utf-8"));
    writeFileSync(fragment, readFileSync(join(SKILL_DIR, "examples", "sample.content.html"), "utf-8"));
    const r = buildDocReviewPage({ projectRoot: dir, source, fragment });
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  test("the skill names the front door through ${CLAUDE_PLUGIN_ROOT}", () => {
    const skill = readFileSync(join(SKILL_DIR, "SKILL.md"), "utf-8");
    expect(skill).toContain("bun run ${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/doc_review_page.ts");
  });
});

describe("doc-review page: /spec-write offers the page", () => {
  test("§ 7 names /doc-review as a follow_ups row", () => {
    const body = readFileSync(join(PLUGIN_ROOT, "skills", "spec-write", "SKILL.md"), "utf-8");
    expect(body).toContain("`follow_ups:` carries one row per such FR that offers a browser review page before `/implement`: `review <id> as a page: /dev-process-toolkit:doc-review specs/frs/<id>.md`.");
  });
});
