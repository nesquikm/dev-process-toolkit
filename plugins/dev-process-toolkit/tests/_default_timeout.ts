// Preloaded by bunfig.toml `[test] preload` (STE-685): bun does not apply the
// bunfig `[test] timeout` value itself, so set the per-test default here.
import { afterAll, setDefaultTimeout } from "bun:test";
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { ensureSuiteTmpRoot, missingDependencies, removeRoot, sweepStaleRoots } from "./_suite_preload";

const deps = missingDependencies(import.meta.dir);
if (deps.missing.length > 0) {
  console.error(
    `Missing devDependencies: ${deps.missing.join(", ")}. Run \`bun install --frozen-lockfile\` at the repository root.`,
  );
  process.exit(1);
}

for (const w of deps.warnings) console.error(w);

const rootBefore = process.env.DPT_SUITE_TMP_ROOT;
let sweepLines: string[] = [];
try {
  let nested = false;
  if (rootBefore) {
    try {
      nested = realpathSync(tmpdir()) === realpathSync(rootBefore);
    } catch {}
  }
  if (!nested) sweepLines = sweepStaleRoots(tmpdir());
} catch {}
for (const l of sweepLines) console.error(l);
const runRoot = ensureSuiteTmpRoot((line) => console.error(line));
if (runRoot !== null && runRoot !== rootBefore) {
  afterAll(() => {
    try {
      const line = removeRoot(runRoot);
      if (line) console.error(line);
    } catch (e) {
      console.error(String(e));
    }
  }, 600_000);
}

setDefaultTimeout(30_000);
