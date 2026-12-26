// STE-960 — the AC-STE-616.16 skip scan reads call expressions from a TypeScript
// parse (the parser ts-morph bundles), never lines from a regex.

import { ts } from "ts-morph";

const OWNERS = new Set(["test", "it", "describe"]);
const MODIFIERS = new Set(["skip", "skipIf", "todo", "todoIf", "if"]);

/** One `<path>: <trimmed line the callee starts on>` per direct skip/todo/if call. */
export function skipCallSites(path: string, source: string): string[] {
  const sf = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const lines = source.split("\n");
  const sites: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (
        ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        OWNERS.has(callee.expression.text) &&
        MODIFIERS.has(callee.name.text)
      ) {
        const { line } = sf.getLineAndCharacterOfPosition(callee.getStart(sf));
        sites.push(`${path}: ${lines[line]!.trim()}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return sites;
}
