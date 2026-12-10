// /doc-review front door: assemble a review page from a source document and the
// HTML fragment the agent wrote for it.
//
// The agent writes only the thinking parts (TL;DR, ledger, diagram, section
// summaries, reviewer aids). This module:
//
// * validates the fragment: no scripts, no network resources, valid line refs;
// * embeds the source text, so every verbatim excerpt on the page comes from
//   the file and never from the model;
// * computes line and heading coverage and flags numbers in the fragment that
//   do not occur in the source;
// * writes one self-contained HTML file.
//
// Usage:
//   bun run doc_review_page.ts <projectRoot> <source> <fragment> [--out PATH] [--title TEXT] [--lang CODE]
//
// The default output is `docReviewPagesDir(projectRoot)/<slug>.html`.
// Exit status: 0 = page written (read the warnings), 1 = errors, nothing
// written, 2 = usage error.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, parse, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { docReviewPagesDir } from "./dpt_paths";

/** The page template, shipped beside the skill that uses it. */
export const DOC_REVIEW_TEMPLATE_PATH = join(import.meta.dir, "..", "..", "..", "skills", "doc-review", "assets", "template.html");

export const REQUIRED_SECTION_IDS = ["tldr", "ledger", "aids"] as const;
export const SEVERITIES = ["blocking", "should-fix", "nit"] as const;

const FORBIDDEN_TAGS: Readonly<Record<string, string>> = {
  script: "scripts are added by the template; the fragment must not contain any",
  iframe: "no embedded pages",
  frame: "no embedded pages",
  object: "no embedded objects",
  embed: "no embedded objects",
  link: "no external stylesheets or resources",
  meta: "the template owns <head>",
  base: "the template owns <head>",
  form: "the template provides all controls",
  html: "write a fragment, not a full page",
  head: "write a fragment, not a full page",
  body: "write a fragment, not a full page",
  title: "pass --title instead",
};
const RESOURCE_ATTRS = new Set(["src", "srcset", "poster", "data", "action", "formaction", "background"]);
const CSS_EXTERNAL = /url\(\s*['"]?(?!data:|#)|@import/i;
const LINES_SPEC = /^\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*$/;
const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const FENCE = /^\s*(```|~~~)/;
// A number as a reader sees it. A letter, digit or dot right before it marks an
// identifier (L12, A3, v2.1), which is skipped in the fragment.
const CONTENT_NUMBER = /(?<![\p{L}\p{N}_.])\d+(?:[.,:]\d+)*/gu;
const SOURCE_NUMBER = /\d+(?:[.,:]\d+)*/g;
const TEMPLATE_TOKEN = /__RV_(LANG|TITLE|META|CONTENT|COVERAGE|DATA)__/g;
const WORDS_PER_MINUTE = 230;
const MAX_LISTED = 15;
const RAW_TEXT_TAGS = new Set(["style", "script"]);

export type Range = [number, number];

export interface Heading {
  line: number;
  level: number;
  text: string;
}

export interface Item {
  dataId: string;
  anchor: string;
  classes: Set<string>;
  tag: string;
  ranges: Range[];
}

export interface Fragment {
  errors: string[];
  items: Item[];
  omitted: Range[];
  ids: Set<string>;
  links: Array<[string, number]>;
  text: string[];
}

export interface BuildResult {
  errors: string[];
  warnings: string[];
  summary: string[];
  outPath: string | null;
}

export interface BuildOptions {
  projectRoot: string;
  source: string;
  fragment: string;
  out?: string;
  title?: string;
  lang?: string;
  /** Injected clock for tests. */
  now?: Date;
}

/** `html.escape(s, quote=True)`. */
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–",
  hellip: "…", rarr: "→", larr: "←", middot: "·", times: "×", laquo: "«", raquo: "»",
};

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

/** Parse "12-14,40" into [[12, 14], [40, 40]] and check it against the source. */
export function parseRanges(spec: string, nLines: number): { ranges: Range[]; problem: string | null } {
  const clean = spec.replace(/\s+/g, "").replace(/[–—]/g, "-");
  if (!LINES_SPEC.test(clean)) return { ranges: [], problem: `data-lines="${clean}" must look like "12-14" or "12-14,40"` };
  const ranges: Range[] = [];
  for (const part of clean.split(",")) {
    const [start, end] = part.split("-");
    const a = Number(start);
    const b = Number(end ?? start);
    if (a < 1 || b > nLines || a > b) {
      return { ranges: [], problem: `data-lines="${clean}" is outside the source (1-${nLines}) or reversed` };
    }
    ranges.push([a, b]);
  }
  return { ranges, problem: null };
}

/** Scan the fragment's tags, attributes and text, collecting items and errors. */
export function parseFragment(html: string, nLines: number): Fragment {
  const result: Fragment = { errors: [], items: [], omitted: [], ids: new Set(), links: [], text: [] };
  const lineStarts = [0];
  for (let i = 0; i < html.length; i++) if (html[i] === "\n") lineStarts.push(i + 1);
  const lineAt = (offset: number): number => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid]! <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  let line = 1;
  const error = (message: string): void => {
    result.errors.push(`fragment line ${line}: ${message}`);
  };

  const checkAttr = (tag: string, name: string, value: string): void => {
    const lowered = value.trim().toLowerCase();
    if (name.startsWith("on")) error(`event handler ${name}= on <${tag}> is not allowed`);
    else if (RESOURCE_ATTRS.has(name) && !lowered.startsWith("data:")) {
      error(`<${tag} ${name}="${value.slice(0, 60)}"> loads a resource; inline it as a data: URI or SVG`);
    } else if (name === "href" || name === "xlink:href") {
      if (lowered.startsWith("javascript:")) error(`javascript: link on <${tag}>`);
      else if (tag !== "a" && !lowered.startsWith("#")) error(`<${tag} ${name}> must point inside the page (#id)`);
      else if (lowered.startsWith("#")) result.links.push([value.trim().slice(1), line]);
    } else if (name === "style" && CSS_EXTERNAL.test(value)) error(`style on <${tag}> references an external resource`);
  };

  const registerItem = (tag: string, classes: Set<string>, values: Map<string, string>): void => {
    const dataId = (values.get("data-id") ?? "").trim();
    if (!dataId) {
      error(`<${tag} class=rv-item> needs data-id`);
      return;
    }
    if (result.items.some((item) => item.dataId === dataId)) error(`duplicate data-id="${dataId}"`);
    const spec = (values.get("data-lines") ?? "").trim();
    let ranges: Range[] = [];
    if (spec) {
      const parsed = parseRanges(spec, nLines);
      ranges = parsed.ranges;
      if (parsed.problem) error(`${dataId}: ${parsed.problem}`);
    } else if (classes.has("rv-doc") || tag === "tr") {
      error(`${dataId}: document sections and ledger rows need data-lines`);
    }
    if (classes.has("rv-aid") && !(SEVERITIES as readonly string[]).includes(values.get("data-sev") ?? "")) {
      error(`${dataId}: data-sev must be one of ${SEVERITIES.join(", ")}`);
    }
    const anchor = values.get("id") || `rv-${dataId}`;
    result.items.push({ dataId, anchor, classes, tag, ranges });
  };

  const startTag = (tag: string, attrs: Array<[string, string]>): void => {
    if (tag in FORBIDDEN_TAGS) error(`<${tag}> is not allowed: ${FORBIDDEN_TAGS[tag]}`);
    const values = new Map<string, string>();
    for (const [name, value] of attrs) {
      values.set(name, value);
      checkAttr(tag, name, value);
    }
    const id = values.get("id");
    if (id !== undefined) {
      if (result.ids.has(id)) error(`duplicate id="${id}"`);
      result.ids.add(id);
    }
    const classes = new Set((values.get("class") ?? "").split(/\s+/).filter(Boolean));
    if ((classes.has("rv-doc") || classes.has("rv-aid")) && !classes.has("rv-item")) {
      error(`<${tag}> with rv-doc/rv-aid must also have class rv-item`);
    }
    if (classes.has("rv-item")) registerItem(tag, classes, values);
    if (classes.has("rv-omit")) {
      const spec = values.get("data-lines");
      if (!spec) error("rv-omit needs data-lines");
      else {
        const parsed = parseRanges(spec, nLines);
        if (parsed.problem) error(parsed.problem);
        result.omitted.push(...parsed.ranges);
      }
    }
  };

  const ATTR = /([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/y;
  let i = 0;
  let textStart = 0;
  const flushText = (end: number): void => {
    if (end > textStart) result.text.push(decodeEntities(html.slice(textStart, end)));
  };
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt < 0) break;
    line = lineAt(lt);
    if (html.startsWith("<!--", lt)) {
      flushText(lt);
      const close = html.indexOf("-->", lt + 4);
      i = textStart = close < 0 ? html.length : close + 3;
      continue;
    }
    if (html[lt + 1] === "!" || html[lt + 1] === "?") {
      flushText(lt);
      const close = html.indexOf(">", lt);
      i = textStart = close < 0 ? html.length : close + 1;
      continue;
    }
    const end = /^<\/([a-zA-Z][^\s\/>]*)[^>]*>/.exec(html.slice(lt));
    if (end) {
      flushText(lt);
      i = textStart = lt + end[0].length;
      continue;
    }
    const open = /^<([a-zA-Z][^\s\/>]*)/.exec(html.slice(lt));
    if (!open) {
      i = lt + 1; // a bare "<" is text
      continue;
    }
    flushText(lt);
    const tag = open[1]!.toLowerCase();
    let j = lt + open[0].length;
    const attrs: Array<[string, string]> = [];
    while (j < html.length) {
      while (j < html.length && /\s/.test(html[j]!)) j++;
      if (html[j] === ">") {
        j++;
        break;
      }
      if (html.startsWith("/>", j)) {
        j += 2;
        break;
      }
      if (html[j] === "/") {
        j++;
        continue;
      }
      ATTR.lastIndex = j;
      const m = ATTR.exec(html);
      if (!m) {
        j++;
        continue;
      }
      attrs.push([m[1]!.toLowerCase(), decodeEntities(m[2] ?? m[3] ?? m[4] ?? "")]);
      j = ATTR.lastIndex;
    }
    startTag(tag, attrs);
    i = textStart = j;
    if (RAW_TEXT_TAGS.has(tag)) {
      const close = html.toLowerCase().indexOf(`</${tag}`, j);
      const body = html.slice(j, close < 0 ? html.length : close);
      if (tag === "style" && CSS_EXTERNAL.test(body)) {
        line = lineAt(j);
        error("<style> references an external resource");
      }
      i = textStart = close < 0 ? html.length : close;
    }
  }
  flushText(html.length);
  return result;
}

/** ATX headings outside fenced code blocks. */
export function findHeadings(lines: readonly string[]): Heading[] {
  const headings: Heading[] = [];
  let fence: string | null = null;
  lines.forEach((text, index) => {
    const fenceMatch = FENCE.exec(text);
    if (fenceMatch) {
      const marker = fenceMatch[1]!;
      if (fence === null) fence = marker;
      else if (fence === marker) fence = null;
      return;
    }
    if (fence) return;
    const heading = HEADING.exec(text);
    if (heading) headings.push({ line: index + 1, level: heading[1]!.length, text: heading[2]! });
  });
  return headings;
}

function expand(ranges: readonly Range[]): Set<number> {
  const out = new Set<number>();
  for (const [a, b] of ranges) for (let n = a; n <= b; n++) out.add(n);
  return out;
}

function compress(numbers: Iterable<number>): Range[] {
  const ranges: Range[] = [];
  for (const n of [...numbers].sort((x, y) => x - y)) {
    const last = ranges[ranges.length - 1];
    if (last && n === last[1] + 1) last[1] = n;
    else ranges.push([n, n]);
  }
  return ranges;
}

function fmtRanges(ranges: readonly Range[]): string {
  return ranges.map(([a, b]) => (a === b ? `L${a}` : `L${a}–${b}`)).join(", ");
}

const intersect = (a: Set<number>, b: Set<number>): Set<number> => new Set([...a].filter((n) => b.has(n)));
const minus = (a: Set<number>, b: Set<number>): Set<number> => new Set([...a].filter((n) => !b.has(n)));
const span = (start: number, end: number): Set<number> => expand([[start, end]]);

/** Coverage table, per-section warnings and the one-line summary. */
export function coverage(lines: readonly string[], headings: readonly Heading[], fragment: Fragment): {
  html: string;
  warnings: string[];
  summary: string;
} {
  const nonblank = new Set<number>();
  lines.forEach((text, index) => {
    if (text.trim()) nonblank.add(index + 1);
  });
  const docItems = fragment.items.filter((item) => item.classes.has("rv-doc"));
  const shown = expand(docItems.flatMap((item) => item.ranges));
  const omitted = minus(expand(fragment.omitted), shown);
  const missing = minus(minus(nonblank, shown), omitted);

  const sections: Array<[string, number, number]> = [];
  const first = headings[0];
  if (first && first.line > 1 && intersect(nonblank, span(1, first.line - 1)).size > 0) {
    sections.push(["(before the first heading)", 1, first.line - 1]);
  }
  headings.forEach((heading, index) => {
    const next = headings[index + 1];
    sections.push([heading.text, heading.line, next ? next.line - 1 : lines.length]);
  });
  if (sections.length === 0) sections.push(["(whole document)", 1, lines.length]);

  const warnings: string[] = [];
  const rows: string[] = [];
  for (const [title, start, end] of sections) {
    const own = intersect(nonblank, span(start, end));
    const gap = intersect(own, missing);
    let status: string;
    let css: string;
    if (gap.size === 0) {
      [status, css] = intersect(own, shown).size > 0 || own.size === 0 ? ["shown", "ok"] : ["omitted (see Omitted)", "omit"];
    } else if (minus(own, gap).size > 0) {
      [status, css] = [`partial: ${gap.size} lines not shown`, "partial"];
    } else {
      [status, css] = ["not shown", "missing"];
    }
    if (gap.size > 0) warnings.push(`section "${title}" (L${start}) has lines not shown: ${fmtRanges(compress(gap))}`);
    const where = docItems
      .filter((item) => item.ranges.some(([a, b]) => a <= end && b >= start))
      .map((item) => `<a href="#${escapeHtml(item.anchor)}">${escapeHtml(item.dataId)}</a>`);
    rows.push(
      `<tr class="rv-cov-${css}"><td>${escapeHtml(title)}</td>` +
        `<td>${fmtRanges([[start, end]])}</td><td>${status}</td>` +
        `<td>${where.join(", ") || "&mdash;"}</td></tr>`,
    );
  }

  const total = nonblank.size || 1;
  const shownCount = intersect(nonblank, shown).size;
  const summary =
    `${shownCount} of ${nonblank.size} non-blank lines shown ` +
    `(${((100 * shownCount) / total).toFixed(1)}%), ${intersect(nonblank, omitted).size} omitted with a reason, ` +
    `${missing.size} not shown`;
  const parts = [`<p class="rv-cov-sum">${escapeHtml(summary)}.</p>`];
  if (missing.size > 0) parts.push(`<p class="rv-cov-gap">Not shown: ${fmtRanges(compress(missing))}</p>`);
  parts.push(
    '<table class="rv-cov"><thead><tr><th>Source section</th><th>Lines</th>' +
      "<th>Status</th><th>On this page</th></tr></thead><tbody>" + rows.join("") + "</tbody></table>",
  );
  return { html: parts.join("\n"), warnings, summary };
}

/** Numbers the fragment uses that never occur in the source. */
export function foreignNumbers(fragment: Fragment, sourceText: string): string[] {
  const known = new Set(sourceText.match(SOURCE_NUMBER) ?? []);
  const seen = new Map<string, string>();
  for (const chunk of fragment.text) {
    for (const match of chunk.matchAll(CONTENT_NUMBER)) {
      const number = match[0];
      if (known.has(number) || seen.has(number)) continue;
      const start = Math.max(0, match.index! - 35);
      const end = Math.min(chunk.length, match.index! + number.length + 35);
      seen.set(number, chunk.slice(start, end).split(/\s+/).filter(Boolean).join(" "));
    }
  }
  return [...seen].map(([number, context]) => `"${number}" is not in the source: …${context}…`);
}

export function slugify(name: string): string {
  const slug = name.toLowerCase().replace(/[^\p{L}\p{N}_]+/gu, "-").replace(/^[-_]+|[-_]+$/g, "");
  return slug || "doc";
}

function stamp(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function displayPath(path: string): string {
  const rel = relative(process.cwd(), path);
  return rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : path;
}

/** Split like Python's `str.splitlines()` for the line breaks a Markdown file holds. */
function splitLines(text: string): string[] {
  const lines = text.split(/\r\n|\r|\n/);
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** Validate the fragment and, when it has no errors, write the page. */
export function buildDocReviewPage(opts: BuildOptions): BuildResult {
  const source = resolve(opts.source);
  let raw: Buffer;
  let fragmentHtml: string;
  try {
    raw = readFileSync(source);
  } catch (e) {
    return { errors: [`cannot read source ${opts.source}: ${(e as Error).message}`], warnings: [], summary: [], outPath: null };
  }
  try {
    fragmentHtml = readFileSync(opts.fragment, "utf-8");
  } catch (e) {
    return { errors: [`cannot read fragment ${opts.fragment}: ${(e as Error).message}`], warnings: [], summary: [], outPath: null };
  }
  const decoded = raw.toString("utf-8");
  const text = decoded.startsWith("\u{feff}") ? decoded.substring(1) : decoded;
  if (!text.trim()) return { errors: [`source ${opts.source} is empty`], warnings: [], summary: [], outPath: null };

  const lines = splitLines(text);
  const fragment = parseFragment(fragmentHtml, lines.length);
  const errors = [...fragment.errors];
  for (const id of REQUIRED_SECTION_IDS) {
    if (!fragment.ids.has(id)) errors.push(`missing required <section id="${id}">`);
  }
  if (!fragment.items.some((item) => item.classes.has("rv-doc"))) {
    errors.push('no document sections: add <section class="rv-item rv-doc" data-id=... data-lines=...>');
  }

  const targets = new Set([...fragment.ids, ...fragment.items.map((item) => item.anchor), "coverage", "rv-finish"]);
  const warnings = fragment.links
    .filter(([target]) => !targets.has(target))
    .map(([target, line]) => `fragment line ${line}: link to "#${target}" has no target`);

  const headings = findHeadings(lines);
  const cov = coverage(lines, headings, fragment);
  warnings.push(...cov.warnings);
  const numbers = foreignNumbers(fragment, text);
  warnings.push(...numbers.slice(0, MAX_LISTED));
  if (numbers.length > MAX_LISTED) warnings.push(`... and ${numbers.length - MAX_LISTED} more numbers not found in the source`);

  if (errors.length > 0) return { errors, warnings, summary: [], outPath: null };

  const firstH1 = headings.find((h) => h.level === 1)?.text;
  const pageTitle = opts.title || firstH1 || parse(source).name;
  const digest = createHash("sha256").update(raw).digest("hex").slice(0, 12);
  const slug = slugify(parse(source).name);
  const shownPath = displayPath(source);
  const minutes = Math.max(1, Math.round((text.match(/[\p{L}\p{N}_]+/gu)?.length ?? 0) / WORDS_PER_MINUTE));
  const modified = stamp(statSync(source).mtime);
  const generated = stamp(opts.now ?? new Date());

  const meta = [shownPath, `sha ${digest}`, `modified ${modified}`, `generated ${generated}`, `~${minutes} min read`]
    .map((part) => `<span>${escapeHtml(part)}</span>`)
    .join("");
  const data = { path: shownPath, hash: digest, slug, lines, headings };
  const values: Record<string, string> = {
    LANG: escapeHtml(opts.lang ?? "en"),
    TITLE: escapeHtml(pageTitle),
    META: meta,
    CONTENT: fragmentHtml,
    COVERAGE: cov.html,
    DATA: JSON.stringify(data).replace(/</g, "\\u003c"),
  };
  const template = readFileSync(DOC_REVIEW_TEMPLATE_PATH, "utf-8");
  const present = new Set([...template.matchAll(TEMPLATE_TOKEN)].map((m) => m[1]!));
  const missingTokens = Object.keys(values).filter((k) => !present.has(k)).sort();
  if (missingTokens.length > 0) {
    return { errors: missingTokens.map((t) => `template is missing __RV_${t}__`), warnings, summary: [], outPath: null };
  }
  const page = template.replace(TEMPLATE_TOKEN, (_whole, key: string) => values[key]!);

  const out = resolve(opts.out ?? join(docReviewPagesDir(resolve(opts.projectRoot)), `${slug}.html`));
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, page, "utf-8");

  let docs = 0;
  let ledger = 0;
  let aids = 0;
  for (const item of fragment.items) {
    if (item.classes.has("rv-doc")) docs++;
    else if (item.classes.has("rv-aid")) aids++;
    else if (item.tag === "tr") ledger++;
  }
  const summary = [
    `coverage: ${cov.summary}`,
    `reviewable items: ${fragment.items.length} (sections ${docs}, ledger ${ledger}, reviewer aids ${aids})`,
    `size: ${Math.floor(Buffer.byteLength(page, "utf-8") / 1024)} KB`,
  ];
  return { errors: [], warnings, summary, outPath: out };
}

/** CLI: returns the exit code and writes the report to `write`. */
export function main(argv: readonly string[], write: (s: string) => void = (s) => process.stdout.write(s)): number {
  const positional: string[] = [];
  const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--out" || arg === "--title" || arg === "--lang") {
      const value = argv[++i];
      if (value === undefined) {
        write(`usage: ${arg} needs a value\n`);
        return 2;
      }
      flags[arg.slice(2)] = value;
    } else positional.push(arg);
  }
  if (positional.length !== 3) {
    write("usage: bun run doc_review_page.ts <projectRoot> <source> <fragment> [--out PATH] [--title TEXT] [--lang CODE]\n");
    return 2;
  }
  const [projectRoot, source, fragment] = positional as [string, string, string];
  if (!existsSync(projectRoot)) {
    write(`usage: project root ${projectRoot} does not exist\n`);
    return 2;
  }
  const result = buildDocReviewPage({ projectRoot, source, fragment, out: flags.out, title: flags.title, lang: flags.lang });
  const lines = [`errors: ${result.errors.length}`, ...result.errors.map((m) => `  ERROR ${m}`)];
  lines.push(`warnings: ${result.warnings.length}`, ...result.warnings.map((m) => `  WARN  ${m}`), ...result.summary);
  if (result.outPath === null) lines.push("page NOT written: fix the errors and run again");
  else lines.push(`page: ${pathToFileURL(result.outPath).href}`);
  write(lines.join("\n") + "\n");
  return result.outPath === null ? 1 : 0;
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)));
}
