# Patterns from Real Projects

Proven patterns extracted from three production projects using SDD with Claude Code.

## Pattern 1: The Deterministic Kill Switch

**Problem**: LLMs can convince themselves that broken code is fine.

**Solution**: Gate checks are deterministic commands (compiler, linter, test runner) that always override LLM judgment.

```
Gate check result: FAIL (3 type errors)
LLM judgment: "The code looks correct to me"
Winner: Gate check. Always.
```

This is the single most important pattern. Without it, the self-review loop becomes an echo chamber.

## Pattern 2: Bounded Self-Review (Max 2 Rounds)

**Problem**: Unbounded review loops can run forever, burning tokens on diminishing returns.

**Solution**: Cap self-review at 2 rounds with convergence detection:

```
Round 1: Found issues → Fix → Re-gate → Round 2
Round 2:
  Same issues as round 1 → DEADLOCK → Escalate to human
  New issues → Fix → Re-gate → Escalate to human
  No issues → Done
```

Why 2 and not 3? Because if round 2 finds the same issue classes as round 1, the agent is going in circles. More rounds won't help.

## Pattern 3: Binary Acceptance Criteria

**Problem**: Vague criteria like "looks good" or "well-tested" allow scope creep and subjective judgment.

**Solution**: Every AC is binary — pass or fail:
- ✓ Pass — implemented and tested
- ✗ Fail — missing or wrong
- ⚠ Partial — implemented but incomplete

No open-ended "is this good enough?" The AC checklist IS the definition of done.

## Pattern 4: Phase-Based Implementation

**Problem**: Agents jump between tasks, lose context, and skip steps.

**Solution**: Implementation follows strict phases:

```
Phase 1: Understand  → Read specs/issue, build AC checklist, present plan
Phase 2: Build (TDD) → RED → GREEN → REFACTOR → AUDIT for each task
Phase 3: Self-Review → Bounded loop with deterministic decisions
Phase 4: Report      → Present findings, wait for human approval
```

Each phase has clear entry/exit conditions. The agent can't skip ahead.

## Pattern 5: Spec Precedence Hierarchy

**Problem**: Multiple docs can contradict each other.

**Solution**: Establish a clear precedence:

```
requirements.md > testing-spec.md > technical-spec.md > plan.md
```

If the plan says "use approach X" but requirements say "must support Y" and X doesn't support Y, requirements win.

## Pattern 6: SPEC_DEVIATION Markers

**Problem**: Sometimes you must deviate from specs. But deviations get lost.

**Solution**: When implementation must differ from spec, add a code comment:

```typescript
// SPEC_DEVIATION: Using client-side filtering instead of server-side
// Reason: All data is already in memory from the mock generator
```

The self-review phase catches these and includes them in the report to the human.

## Pattern 7: Human-Gated Commits

**Problem**: Agents commit code that hasn't been reviewed.

**Solution**: The agent never commits without explicit human approval. The report phase presents:
- AC checklist status
- Files changed
- Self-review findings
- Gate check results
- SPEC_DEVIATIONs

Only after the human says "go ahead" does the agent commit.

## Pattern 8: Stack-Specific Review Checklists

**Problem**: Generic code review misses framework-specific issues.

**Solution**: Add domain-specific checks to the self-review phase:

**Flutter**: `const` constructors, `tryEmit()` usage, codegen files not edited, l10n strings
**TypeScript/MCP**: Response format compliance, ESM import extensions, tool registration
**React/Web**: URL state management, component prop types, accessibility
**API Server**: Input validation at boundaries, error response format, auth checks

## Pattern 9: Gate Check Matches CI

**Problem**: Code passes locally but fails in CI.

**Solution**: Gate check commands should be identical to CI pipeline:

```yaml
# CI pipeline
- npm run typecheck
- npm run lint
- npm run test

# /gate-check skill
1. npm run typecheck
2. npm run lint
3. npm run test
```

Same commands, same order, same flags.

## Pattern 10: Visual Verification via MCP

**Problem**: Web UIs can render incorrectly even when tests pass.

**Solution**: Use a rubber duck MCP with Chrome browser tools to visually inspect the page:

1. Start dev server if not running
2. Ask duck to open page in Chrome
3. Duck reports what it sees (layout, content, errors)
4. Test filter switching with different URL params
5. Report as pass/fail checklist

This catches styling issues, layout problems, and rendering bugs that unit tests can't detect.

## Pattern 11: Three-Stage Self-Review

**Problem**: A single combined review pass conflates spec compliance with code quality. The reviewer finds a style issue and considers the review thorough; the spec gap goes unnoticed. "The code is clean, therefore it meets the spec" is a rationalization the combined review enables. Additionally, happy-path code that passes all checks can still be fragile — negative and boundary cases are systematically missed unless explicitly checked.

**Solution**: Split the self-review into three sequential stages:

```
Stage A — Spec Compliance: Does the code match what was specified?
  → Walk the AC checklist, check cross-module coverage
  → Fix any spec gaps before moving on

Stage B — Code Quality: Is the code well-written?
  → Audit for logic bugs, pattern violations, security issues
  → Fix any quality issues

Stage C — Hardening (first round only): Is the code robust?
  → Negative & edge-case tests (null, empty, boundary, failure modes)
  → Error path audit (no swallowed errors, no leaked secrets)
  → Focus on cases most likely to cause real bugs
```

Complete stages in order: A → B → C. If any stage finds issues, fix them and re-run the gate before proceeding to the next. Stage C runs only on round 1 to avoid diminishing returns.

## Pattern 12: Verification-Before-Completion

**Problem**: An agent can "know" tests pass from memory of the last run. Over time, "I verified" without actual verification becomes the norm.

**Solution**: Forbid completion claims without fresh command output. Before reporting a phase done:

1. Run the gate command right now, in this session
2. Read the full output
3. Report the actual numbers: "47 tests, 0 failures, 0 errors"

Forbidden phrases (because they don't cite evidence): "tests pass", "should be fine", "I've verified", "it should work now". Any claim of completeness must be backed by a gate command run in the current session, with the actual output cited.

## Pattern 13: Structured Debugging (4 Phases + 3-Fix Rule)

**Problem**: When a gate check fails, agents thrash — trying multiple fixes without diagnosing the root cause. Each failed fix obscures the next hypothesis.

**Solution**: Structure debugging into 4 phases:

```
Phase 1: Root Cause Investigation  → Read the full error, reproduce it, check recent changes
Phase 2: Pattern Analysis          → Isolated or symptom? Test pollution? Timing dependency?
Phase 3: Hypothesis Testing        → One change at a time, revert if wrong, gate after each
Phase 4: Implementation            → Fix root cause, not symptom, run gate and cite output
```

The 3-Fix Rule: if 3 different fixes all fail, stop and question the architecture. Don't try fix #4 — escalate to the user with findings.

Common sources of flaky tests: `sleep()` calls (replace with condition-based waiting), shared state between tests (find the polluter by bisecting the test suite), and global mocks that persist across test cases.

## Pattern 14: Anti-Rationalization Red Flags

**Problem**: Rules are easy to follow when things are going well. They break under pressure. An agent under pressure invents reasons the rule doesn't apply "just this once."

**Solution**: Embed the specific internal monologue that precedes rule-breaking, so the rationalization is caught at the moment it forms:

```
"I'll run gate-check after the next task"       → run it now
"This is too simple to need a failing test"     → write the test
"I know the tests pass"                         → run them and read the output
"Just this once"                                → there is no just this once
"It should work now"                            → "should" is not a gate result
```

These Red Flags sections appear in /implement, /tdd, and /gate-check at the point of decision, not as a reference doc to consult separately.

## Pattern 15: Spec Deviation Classification

**Problem**: During implementation, the agent discovers the spec is wrong or incomplete. It silently works around the issue, and the spec and code drift apart. The next person (human or agent) to read the spec gets a false picture.

**Solution**: Classify every spec deviation into one of four categories, each with a different action:

```
Underspecified → Add edge case to specs + test, continue
Ambiguous      → Propose conservative default, log as provisional, continue
Contradicts    → STOP, present options to user, wait for decision
Infeasible     → STOP, explain why, propose alternatives, wait for decision
```

Always backfill specs with what you learned. Edge cases discovered during implementation must be logged in specs and covered by tests — code is not documentation.

## Pattern 16: Pre-Implementation Risk Scan

**Problem**: Surprises during implementation (missing APIs, migration issues, concurrency bugs) are expensive to fix. Many could have been identified before coding started.

**Solution**: After specs are complete and before implementation begins, scan for risks in known categories:

```
External dependencies → Could they be unavailable or change?
Data migrations       → Schema changes, backwards compatibility?
Concurrency           → Shared state, race conditions?
Auth & security       → New endpoints, permission changes?
Performance           → Large data sets, unbounded loops?
Unclear ACs           → Subjective, hard to test?
```

Flag each risk in the relevant spec. Don't invent risks — only flag things that would genuinely surprise someone during implementation.

## Pattern 17: Baseline Health Check

**Problem**: An agent starts building a new feature on a codebase that's already broken. All of Phase 2 (TDD) is wasted because the failures are pre-existing, not caused by the new code.

**Solution**: Run the full gate check before writing any code. If it fails, fix it first (or inform the user). Never build on a broken foundation.

## Pattern 18: Test Integrity Lock

**Problem**: When new code breaks existing tests, the agent modifies the tests instead of fixing the code. This silently weakens the test suite — tests that used to catch bugs now don't.

**Solution**: Treat existing tests as immutable unless the spec has changed. If an existing test fails after new code is added, either the new code is wrong or the spec changed. Spec changes require user approval. The agent must never delete or weaken tests to make its implementation pass.

**Parking, the one sanctioned way out of the run.** A test that cannot pass for a reason outside the code under test — a parked product decision, unusable shared test data, a dependency nobody owns — is skipped *at its declaration*, never left red and never deleted, and the comment above it carries three things: the **dated reason**, **what it waits on**, and the **literal line that restores it**. The runner still prints the row, so a park stays visible on every run. Two things look similar and are not parks: a test that skips itself when its environment is absent (no credentials, no device), and a precondition discovered inside the test, which is announced as a skip with its reason rather than a quiet `return` — a quiet return reads as a pass that asserted nothing. A *flaky* test is none of these: it is a bug in the test or the code, and parking it to get the suite green is the Test Weakener with a comment on top. A park changes an existing test, so the rule above holds: the agent proposes it, the user approves it.

**Flake fixes are proven by count.** One green run proves nothing about a flake. Run the test N times before the fix (some red: the flake is real and now measured) and N times after (N of N), and put both tallies in the change description. Repeat whole runs, never an action inside the test.

## Pattern 19: Git Checkpoints for Recovery

**Problem**: The self-review loop (Phase 3) discovers the implementation went in the wrong direction. But all changes are uncommitted — there's no way to partially revert to a known-good state.

**Solution**: After each meaningful TDD cycle, create an intermediate git commit. These are recovery points, not PR-ready commits. If a later change breaks things, the agent can revert to the last checkpoint instead of starting over.

## Anti-Patterns to Avoid

### The Infinite Refinement Loop
Two models critiquing each other forever. Fix: bounded loops + convergence detection.

### The Vibes-Based Exit
"It looks good to me" as a quality gate. Fix: deterministic gate checks.

### The Skip-the-Test Shortcut
"Tests will slow me down." Fix: TDD is mandatory, not optional.

### The Mega-Commit
Implementing everything before running any gates. Fix: gate check after each task.

### The Scope Creep Review
Self-review that starts "improving" code beyond the AC scope. Fix: binary AC checklist as the only review criteria.

### The Silent Spec Divergence
Agent finds the spec is wrong, works around it in code, never updates the spec. The spec becomes fiction. Fix: spec deviation classification + mandatory backfill.

### The Test Weakener
New code breaks existing tests, so the agent "fixes" the tests instead of the code. Fix: treat existing tests as immutable unless the spec changed (with user approval).

### The Shallow Test
Test exists and passes, but asserts nothing meaningful (`expect(fn).not.toThrow()`, `assert result is not None`), or asserts something that cannot fail. Fix: assertion quality checks that flag tests without value/behavior assertions, plus a defect check that turns a test RED at its assertion with the behavior broken — `/tdd` runs it for one test per AC; a test written outside `/tdd` carries its own (Pattern 22).

## Pattern 20: Spec-Code Drift Detection

**Problem**: Specs and code drift apart over time. An AC says "must validate input" but no validation code exists. Nobody notices because the gate check only runs deterministic commands — it doesn't compare spec to code.

**Solution**: After gate commands pass, run a drift check that traces each AC to implementing code:

```
AC-<tracker-id>.1 → src/feature.ts:42    (implemented)
AC-<tracker-id>.2 → (not found)           (drift!)
AC-<other-tracker-id>.1 → src/service.ts:15    (implemented)
```

Drift findings are **advisory** (GATE PASSED WITH NOTES, never GATE FAILED) because the traceability is heuristic — false positives would erode trust in the deterministic gate. But they surface gaps early.

## Pattern 21: Spec Breakout Protocol

**Problem**: The agent discovers 4+ spec contradictions in a single milestone but keeps pushing forward, writing increasingly contorted workarounds. The resulting code is a mess of provisional decisions.

**Solution**: Set a threshold (default 3) for `contradicts` or `infeasible` spec deviations within a milestone. When the threshold is reached, stop implementation and issue a Spec Breakout report — listing all accumulated deviations and recommending a spec rewrite before continuing. A spec breakout is a valid output, not a failure.

## Pattern 22: Shallow Test Detection

**Problem**: Tests exist and pass, but they don't actually verify behavior. Common anti-patterns: `expect(fn).not.toThrow()` as the sole assertion, `assert result is not None` without checking the value, type-only checks without verifying content. These tests create false confidence.

**Solution**: Add assertion quality checks in TDD (RED phase), the implementer's defect check after GREEN, and self-review (Stage A). Flag tests that only use these patterns and require assertions on actual return values, state changes, or side effects.

Shallow is not only what an assertion says, but whether it can fail — or whether it fails when nothing is wrong. Flag these too:

- **Adaptive expectations** — the expected outcome is chosen from what the code under test produced (`if (result.isEmpty) expect(…) else expect(…)`), so both branches pass. Choose it from what the test controls: its fixture, its input, its declared configuration.
- **Unreachable assertions** — the test can finish without reaching its assertion: an early `return`, an exception handler around the assertion (`try`/`catch`, `try`/`except`), a loop over a possibly empty collection as the only place it runs.
- **Tautological expected values** — the expectation is computed through the code path under test (the same helper, lookup table or localization bundle), so the test asserts the code equals itself. Anchor on a literal, a fixture or a stable key.
- **Repeated actions** — the action under test (a call, a request, a user action) repeated until the assertion passes, so the test cannot fail on the flake it hides. Re-issuing a read to observe an eventually consistent store is polling, and is fine when bounded and named.
- **Wall-clock waits** — the opposite failure: a fixed sleep instead of a bounded wait on a condition fails tests that are right on a slow machine and teaches people to ignore red.

**Defect check — RED is not proof until it is RED for the right reason.** In TDD the first RED often comes from a missing symbol, which proves the code was absent, not that the assertion guards the behavior. After GREEN, plant the smallest bug in the end state the test reads — return the wrong value, skip the state change, drop the call — in the source, never in the test, and not where breaking it fails the test before its assertion (a compile error, setup, a lookup on the way). The test must go RED **at that assertion**; RED earlier is not a catch: move the plant. Prove the plant changed the file (`cmp` against the backup) — a plant that matched nothing proves nothing. GREEN with the bug in may still be an equivalent mutant or a branch the test never takes, so plant a second, different bug before concluding; GREEN under both means the assertion is not load-bearing and the test needs fixing — inside `/tdd` the implementer may not edit it, so the cycle halts (mode `not-load-bearing`) and the operator fixes the test by hand so it fails at its assertion when the behavior breaks, then resumes with `/dev-process-toolkit:tdd <FR-id> --resume-at <AC-id>`. Restore the source and record one line: `defect check: <what was planted> → red at <test>`. A plant in an uncommitted file is indistinguishable from the implementation once it is stranded, so the backup is the restore's proof: a shell `trap` restores on exit but not when the shell is killed outright, and `/tdd`'s orchestrator compares each implementer's backup with the file after the fork returns and at the start of every run. It restores only a file byte-equal to a plant the implementer recorded before applying it: a file that differs from both may hold work done since, so it asks. `/tdd`'s implementer stage runs the check for one test per AC; for end-to-end tests, plant in a scratch checkout and run that one test alone. **A bug's test proves itself on the code before the fix.** On a bug FR the first RED runs on the code with the bug in it, so it counts only at the assertion that encodes the bug and through API that exists before the fix: a test that needs the fix's new code to compile cannot run before the fix and proves nothing about the bug. GREEN on the fix completes the proof; on the `Regression:` AC the defect check's first plant undoes the fix from the Stage RED snapshot. Only a bug case, an AC the bug breaks, owes that RED: a test for new behavior the fix adds follows the ordinary rule.

### Stable Anchor IDs

**Problem (HG95VB)**: Archival pointers, traceability matrices, and cross-links between spec files all depend on identifiers that survive heading renames and reordering. A pointer like `M3 → specs/plan/archive/M3.md` is only stable if "M3" itself is a stable identifier on the heading — not a positional guess. The first time someone renames a milestone, every positional reference rots silently.

**Solution**: Embed explicit Markdown anchor IDs on every archivable unit at creation time. Templates ship with the anchor syntax pre-filled; `/spec-write` enforces the rule on generated or edited headings; `/setup` doctor validation warns if any heading lacks its anchor. Anchors are CommonMark-friendly, render as empty spans, and survive all mainstream Markdown viewers.

| Unit type | Heading form | Anchor format | Source of truth |
|-----------|-------------|---------------|-----------------|
| Milestone | `## M{N} — {title}` | `{#M{N}}` — appended to the heading line | `templates/spec-templates/plan.md.template` |
| FR | *(no heading anchor)* — the FR unit is a per-file spec at `specs/frs/<id>.md`; identity is carried by frontmatter + filename | n/a | `specs/frs/` |
| AC | `- AC-{N}.{M}: {text}` | The AC ID itself acts as the anchor — existing convention, no change | list-item line in requirements.md |

Example of a properly anchored milestone heading:

```markdown
## M3 — User authentication {#M3}
```

Grep pattern to find missing anchors: `^##\s+M[0-9]+\s*(—|:)` in `specs/plan/<M#>.md` — any match whose line does NOT also contain `{#M` is a doctor warning. There is no FR half any more: `### FR-N:` heading blocks in `requirements.md` are drift, and probe #29 (`requirements-md-no-placeholder`) flags them. Archival (HG95V9) and `/spec-archive` (HG95VA) resolve pointer targets through these anchors.

### Pattern: Archival Lifecycle

**Problem**: Spec files grow unboundedly as a project matures. Every `/implement`, `/gate-check`, and `/spec-review` invocation reads the full spec tree, inflating hot-path context cost on work that's already shipped. Simply splitting files by hand breaks prompt caching (the cache-hot prefix moves on every rewrite), duplicates still-current content, and loses grep-friendliness.

**Solution**: Per-unit archival. Each FR lives in its own file `specs/frs/<name>.md` where `<name>` is `Provider.filenameFor(spec)` (tracker ID in tracker mode, short-ULID tail in `mode: none`); each milestone has its own plan file `specs/plan/<M#>.md`. When `/implement` finishes a milestone and the human approves the Phase 4 report, every FR belonging to that milestone is `git mv`d into `specs/frs/archive/<name>.md` with frontmatter `status: active` → `status: archived` + `archived_at: <ISO now>` (stem preserved across the move); the milestone plan file is `git mv`d into `specs/plan/archive/<M#>.md`. `Provider.releaseLock(<ulid>)` finalizes each FR's lifecycle (tracker mode transitions the ticket to `done`; tracker-less removes the lock file). For content the auto-path can't reach (reopens, cross-cutting FRs, aborted work), `/spec-archive <ULID | M<N> | tracker-ref>` is the manual escape hatch with a diff approval gate.

**What moves:**
- Every FR file whose frontmatter `milestone == <current>` — `git mv` to `specs/frs/archive/`, frontmatter flip.
- The milestone's plan file — `git mv specs/plan/<M#>.md specs/plan/archive/<M#>.md`.

**What does NOT move:**
- `specs/technical-spec.md` — architectural decisions use `Superseded-by:` in place (ADR convention: adr.github.io, Nygard). Auto-archiving ADRs would destroy load-bearing context for future implementation.
- `specs/testing-spec.md` and `specs/requirements.md` — cross-cutting narrative stays live.
- In-flight milestones and active FRs outside the completed milestone.

**Rationale:**
- **Prompt caching stability** — archival is a surgical git rename, so the cache-hot prefix of the live files stays stable between milestones and only invalidates at the moment of archival (once per milestone, not once per run).
- **Bounded hot-path context cost** — live `specs/frs/` and `specs/plan/` never accumulate shipped content; hot-path token cost is roughly constant regardless of project age (NFR-5).
- **Merge-conflict-free** — archival touches disjoint paths per ULID, so parallel-branch merges don't fight over archival state.
- **Auditability** — archived FR files preserve full content + tracker refs + ACs; `git log --follow specs/frs/archive/<name>.md` replays the FR's history trivially.
- **Escape hatch** — `/spec-archive` covers everything auto-archival can't reach (reopens, cross-cutting FRs, explicit user-directed compaction), with a diff approval gate so users see exactly what's moving.

### Pattern: Post-Archive Drift Check

**Problem (HG95VE)**: Archival (HG95V9, HG95VA) surgically moves the milestone block and every traceability-matched AC, but it cannot detect **narrative residue** — scope-limiting framing like "documentation-only deliverable" or "layered X set" that assumed the archived milestones were the whole project. The canary was an early Flutter dogfood run: archiving the documentation milestones left `requirements.md` Overview calling the project a "layered documentation set" and Out-of-Scope saying "Code changes — documentation only", while a code milestone was still in flight. Manual consistency passes across four files every time a milestone ships are the problem this pattern solves.

**Solution**: Immediately after any archival operation, run a two-pass drift check whose output is a **unified advisory report** — never an auto-rewrite, never a blocker on the archival itself.

- **Pass A — Token grep (deterministic):** scan live spec files for the exact identifiers just archived (`M{N}`, `FR-{N}`, `AC-{N}.`), excluding Schema H pointer lines (`^> archived:`). Every hit is an orphan token reference. Severity: `high`. Pass A is zero-noise on explicit references — if the traceability matrix was clean at archival time, Pass A will usually emit zero rows.
- **Pass B — Semantic scan (judgment):** read each live spec with a bounded brief containing the just-archived ID list, a one-paragraph title+goal excerpt of each new archive file (not the full body — bounding Pass B context is load-bearing), and the scope-framing instruction. Flag sections whose wording frames the project by the archived scope. Severity: `medium`.

**Why Pass B is load-bearing despite false positives**: the Flutter canary uses no literal `M{N}` tokens anywhere in the "layered documentation set" phrasing — pure Pass A grep would see a clean file. Only judgment can recognize that the Overview is describing a project that no longer exists. Semantic scans have false-positive risk, but the tradeoff is accuracy-first: a medium-severity flag the user dismisses in one keystroke is far cheaper than a narrative inconsistency that survives into the next release. The 3-choice UX (inline / save-for-later / acknowledge) means flags never block archival, so false positives are annoying but never disruptive.

**Pass B prompt construction tips:**
- Title + goal only, never the full archive body. Archive files grow; the Pass B prompt must stay bounded regardless of archive size.
- Always name the canary pattern with the Flutter example verbatim. Without the concrete example, Pass B's instruction is too abstract and miscalibrates on edge cases.
- Keep Pass A results in the same call context so Pass B can cross-reference deterministic hits while judging framing.
- `technical-spec.md` is Pass B advisory-only — flags surface, but `Suggested action` never recommends deletion. Architectural decisions use `Superseded-by:` markers in place per the ADR convention.

**Rationale (accuracy-first tradeoff):** the hybrid Pass A + Pass B approach was chosen over grep-only, semantic-only, or convention-based scope tags because (1) grep alone misses the canary, (2) a pure semantic pass is non-deterministic on explicit tokens grep would never miss, (3) scope tags require retrofitting existing specs and ongoing discipline and would have failed the exact Flutter case that motivated the pattern. Running both is essentially free since the skill already runs inside Claude Code — no separate API call. The false-positive cost on Pass B is paid for by the accuracy of catching scope-limiting narrative the grep pass can never see.

### Pattern: Frontmatter Reads Go Through the Shared Normalizer

**Problem**: Roughly a dozen modules read YAML frontmatter, and each one that hand-rolls its own opener check anchors on a literal `---\n`. A Windows-authored (CRLF), classic-Mac (lone `\r`) or BOM-prefixed file then reads as having **no frontmatter at all** — and that failure is silent in the dangerous direction. A strict caller throws, but a `lenient: true` caller receives `{}` instead, so the probe above it reports **PASS on a file it never actually parsed**. The same blindness pointed both ways in practice: one probe simultaneously hid a forbidden `id:` and reported a populated `tracker:` block as missing; another called a well-formed file malformed; a third skipped its check entirely; and an archival writer took its legacy-synthesis branch and prepended a *second* frontmatter block above the real one.

This is a convention problem, not a clever-code problem. Every one of those readers was individually reasonable; the defect only exists because there was nowhere that said "read frontmatter this way." Left unrecorded it recurs — one probe had already reinvented a byte-identical private normalizer, and two more readers were missed on the first sweep and only caught by a later audit.

**Solution**: `adapters/_shared/src/frontmatter.ts` owns the contract. Reading and writing are deliberately different calls, because they have different obligations:

- **Reading** — `normalizeFrontmatterSource(raw)` before any opener check or `split("\n")`. It strips a BOM and folds CRLF and lone-CR to LF. `\r\n` is folded before lone `\r` so a CRLF never becomes a blank line, and neither substitution changes the line **count**, so reported line numbers stay accurate. Idempotent, and a no-op on LF content — adopting it can never change a verdict that was already correct.
- **Writing** — `splitFrontmatter(raw)` / `joinFrontmatter(split, lines)`. Never normalize a document you intend to save: folding the body is irreversible, and re-applying one line ending on save rewrites lines the edit never touched. The split carries the body through byte-for-byte, so a two-field frontmatter edit changes two fields and nothing else. `hasFrontmatterOpener(raw)` distinguishes "no frontmatter" from "opened but never closed" when those carry different refusals.

**Enforcement**: a structural sweep in `tests/frontmatter-line-ending-normalization.test.ts` walks `adapters/_shared/src/**` and fails when a module anchors on a `---` opener without referencing one of the shared helpers. A new probe that hand-rolls the check turns it red in the same commit — the convention is enforced rather than merely documented.

### Pattern: Tracker Mode Probe (Schema L)

**Problem** (cross-cuts Pattern 9): Two modes coexist — `mode: none` (default, ACs in `specs/requirements.md`) and `mode: <tracker>` (Linear, Jira, custom — ACs in a task tracker). Every affected skill — `/setup`, `/spec-write`, `/implement`, `/gate-check`, `/pr`, `/spec-review`, `/spec-archive` — must run the right branch. If any skill guesses mode inconsistently or reads tracker state when the section is absent, the `mode: none` branch contract (Pattern 9) breaks silently.

**Solution**: Every mode-aware skill begins with the same probe. The probe reads `CLAUDE.md` for the `## Task Tracking` section (on a settings-file tree, the binding stub rendered from `specs/settings.yaml`); section absence ≡ `mode: none` (the canonical no-tracker form); section presence means parse the `key: value` block per Schema L (technical-spec §3 Cross-Skill Schema Definitions). Only after the probe resolves does the skill branch.

**Canonical probe (run at skill entry, before any side effect):**

```
1. Read CLAUDE.md if it exists. If it doesn't, mode = none. Stop probing.
2. grep -c '^## Task Tracking$' CLAUDE.md   # legacy home, or the stub rendered from specs/settings.yaml
   - 0 → mode = none (default, mode-none code path runs unchanged)
   - 1 → section exists; continue to step 3
   - >1 → malformed file; fail with NFR-10 canonical error shape
3. Extract `mode: <value>` between `## Task Tracking` and the next `##` / `###` heading (or EOF).
4. If the extracted mode is `none`, treat as Step-2-zero — the explicit form is accepted but `/setup` never emits it.
5. For any tracker mode, resolve ticket-ID via Pattern 6 (branch regex → interactive prompt) before any MCP call.
```

**Mode-none branch contract (Pattern 9):** in `mode: none`, **every** mode-aware skill runs the `mode: none` body unchanged. The probe step is the single insertion; if `## Task Tracking` is absent, the skill runs its `mode: none` branch. Tracker-mode branches are gated behind the probe — they are never entered in `none` mode.

**Why the section heading is the single probe anchor:** a literal heading check is cheaper than YAML frontmatter parsing, deterministic across markdown renderers, and survives CLAUDE.md edits that preserve structure. Keys inside the section are parsed only after the heading is confirmed present, so malformed key lines never break the `none` path. Through 3.x the heading stays the skills' anchor; on a settings-file tree it is carried by the generated binding stub. In 4.0 the stub goes away and the STE-708 front door, `project_settings.ts mode`, becomes the anchor.

**Settings-file trees.** On a tree whose settings live in `specs/settings.yaml`, the `## Task Tracking` heading the probe reads is the generated binding stub, rendered from `task_tracking` in `specs/settings.yaml`. It carries the heading, the `mode:` line and the adapter's binding keys, and is never edited by hand. A tracker-mode settings tree always carries the stub, and gate-check probe #25 grades it byte-equal to its render. A settings tree in `mode: none` has no stub, so the absent heading still means `mode: none`. The prose read above therefore gives the same answer on every tree, with no extra call.

**Code-side read.** Code reads the mode through the settings loader: `bun run "${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/project_settings.ts" mode "<projectRoot>"` prints `mode: <value>` and `source: <settings|legacy|none>`. `project_settings.ts mode` is the code-side read and the skills' path in 4.0, when the stub goes away. It is not a skill entry step: through 3.x no skill runs it.

**Rules:**
- The probe must be the first action any mode-aware skill takes after reading its arguments — before branch inspection, before MCP calls, before file writes.
- Skills that are not applicable in the current mode exit cleanly with a one-line message.
- In `mode: none`, no skill makes MCP calls or reads tracker state. The tracker-mode branches are literally unreachable.
- Duplicate keys in the section fail with NFR-10 canonical shape (Schema L).

**Branch automation.** `branch_template:` is an additive Schema L key consumed **only** by `/implement` Phase 1 (via `buildBranchProposal` in `adapters/_shared/src/branch_proposal.ts`). Default seeded by `/setup` step 7c: `{type}/m{N}-{slug}` — the single canonical default in every mode; milestone-less FRs fall back to the ticket-keyed form at derivation time. Absent key ⇒ branch automation disabled — legacy projects continue to run on whatever branch they're invoked from. Placeholders: `{type}` (deterministic `feat`/`fix`/`chore` — derived via `branchTypeFor` from the FR's `changelog_category`; unknown values clamp to `feat`), `{N}` (the BRANCH token derived from the `milestone:` frontmatter: bare digits for a numeric milestone, or the full `M_<key>` token for any key-shaped milestone (Epic key, minted ULID tail, Linear 6-hex) — `M_<epic-key>` when it is an Epic key, `M_GK_78` ⇒ `m_gk_78`, never `m78`), `{ticket-id}` (tracker ID or lowercased short-ULID tail), `{slug}` (LLM-inferred 2–4 word kebab). Sanitization clamps LLM output to `[a-z0-9-]` before `git checkout -b` (defense in depth). No other mode-aware skill reads `branch_template:`.

**Canonical keys.** The closed set of top-level keys under `## Task Tracking` is exactly:

| Key | Value | Read by |
|-----|-------|---------|
| `mode` | `none` / `linear` / `jira` / `<custom>` | every mode-aware skill (Schema L probe) |
| `mcp_server` | adapter MCP server name (e.g., `linear`, `atlassian`) | resolver, tracker calls |
| `jira_ac_field` | `customfield_XXXXX` (Jira only; blank otherwise) | Jira adapter only |
| `branch_template` | branch-naming template (e.g., `{type}/m{N}-{slug}`) | `/implement` Phase 1 only |

These four keys are the closed set; emitting **additional top-level keys** under `## Task Tracking` (the legacy home of these keys; a settings-file tree carries the generated stub there instead) is a `/gate-check` failure (probe `task-tracking-canonical-keys` — gate-check #21). The adapter's binding keys are the only sub-section content (`### Linear`, `### Jira`, closed shape below). Any other tracker metadata goes in a prose section outside `## Task Tracking` (e.g., `## Tracker Notes`) — **not** as Schema L keys at the top level and not as extra sub-section lines, since the settings schema is closed and the settings move refuses them. Sub-section contents are scoped out of the canonical-key check. Adding a new canonical key requires a deliberate `docs/patterns.md` edit + probe code change in the same PR.

A one-time migration helper for projects that picked up the drift before the constraint landed lives at `scripts/migrate-task-tracking-canonical.ts` (moves each stray key line, verbatim and prefixed `- `, into a `## Tracker Notes` prose section directly after the `## Task Tracking` span; dry-run only; outputs a unified diff to stdout — operator pipes to `patch -p1` if they want to apply). Greenfield projects don't need it.

**Workspace binding sub-sections.** The binding keys, and only those, live in mode-aware sub-sections under `## Task Tracking` (on a settings-file tree, the generated stub); any other tracker metadata goes to a prose section such as `## Tracker Notes`. The shape is closed and parser-validated:

| Sub-section | Required keys | Optional keys |
|-------------|---------------|---------------|
| `### Linear` | `team:` (the team's KEY — the prefix of its issue identifiers, e.g., `STE` — never its display name), `project:` (string, e.g., `DPT — Dev Process Toolkit`) | `default_labels:` (inline YAML array, e.g., `[feature, m31]`), `repo_tag:`, `min_dpt_version:` |
| `### Jira` | `project:` (string, the Jira project key) | `default_labels:`, `repo_tag:`, `min_dpt_version:` |

Parser rules:
- A sub-section starts at its `### Linear` / `### Jira` heading and ends at the next `##` or `###` heading or EOF (greedy).
- Keys mirror Schema L top-level shape (`key: value`); whitespace-only / empty values are treated as missing (the gate-check probe `task-tracking-workspace-binding-present` (#25) is the single decision point on absence).
- Sub-section contents are scoped out of the canonical-keys probe (#21) so additive workspace metadata never collides with the closed top-level set.
- Sub-sections present without an active adapter (e.g., `### Jira` while `mode: linear`) are tolerated — vacuous.
- The sub-section is mode-aware: `mode: none` MUST NOT carry any sub-section; the gate-check probe is vacuous in mode-none.
- Em-dash and other UTF-8 chars are preserved byte-for-byte (`DPT — Dev Process Toolkit` round-trips correctly through Linear MCP — verified by adapter tests).

**Shared tracker container declaration.** A repository that shares one Jira project or one Linear project with other repositories declares it with two optional keys of the ACTIVE sub-section. They are never top-level keys: probe #21 closes the top level.
- `repo_tag: <lowercase-kebab>` is this repository's ownership label. Its presence IS the declaration that the container is shared. The same value must also appear in `default_labels`, so every create forwards it.
- `min_dpt_version: <X.Y.Z>` is the lowest toolkit version allowed to write into the shared container.

The reader returns `{ team?, project?, defaultLabels?, repoTag?, minDptVersion?, shared }`. `shared` is always present, and is `true` exactly when a non-empty `repo_tag` is declared. An absent key and an empty `repo_tag:` value (with no floor) are one declaration: undeclared, with the pre-declaration return plus `shared: false`. A malformed declaration is a typed NFR-10 refusal, never a silent drop. The refusal cases:
1. a tag that is not lowercase-kebab;
2. a tag missing from `default_labels` — raised as `RepoTagBindingError`;
3. a floor that is not strict `X.Y.Z` (no `v`, no pre-release suffix);
4. one key without the other;
5. either key written twice (never last-wins);
6. a floor below `FIRST_GATED_DPT_VERSION`;
7. a CLAUDE.md that exists but cannot be read.

The front door `bun run ${CLAUDE_PLUGIN_ROOT}/adapters/_shared/src/workspace_binding.ts <projectRoot>` prints the binding as one JSON line, then `running=<version> floor=<ok|refused>`. Nothing declared prints `shared:false`, and a malformed declaration exits 1 with the refusal on stderr.

The shared parser is `readWorkspaceBinding(claudeMdPath, "linear" | "jira")` from `adapters/_shared/src/workspace_binding.ts`. Adapter `upsert_ticket_metadata` implementations consume the binding on create (Linear: project required-on-create per silent-landing trap; Jira: project required-on-create per Jira API).

A one-time migration helper for projects that ran `/setup` before the workspace-binding rule lives at `plugins/dev-process-toolkit/scripts/migrate-task-tracking-add-workspace.ts` (dry-run only; prompts for team + project on stdin; emits a unified diff to stdout). Same shape as `migrate-task-tracking-canonical.ts`.

**Tracker ID assignment order — ticket first, FR second.** When `/spec-write` or `/brainstorm` drafts a tracker-bound FR, use the `<tracker-id>` placeholder throughout the draft (AC prefixes, filename, plan-file row, prose). **Never guess** the next sequential tracker number — the allocator decides, not the implementer, and trackers routinely skip cancelled numbers. Create the tracker ticket first, read the returned ID, substitute globally, then write the FR file. See `/spec-write` § 0b and `docs/spec-write-tracker-mode.md` § Tracker ID Assignment Order. Mode: none is exempt (short-ULID tail is local-mint, collision-proof).

**Full ULIDs are internal-only.** In tracker mode there are no ULIDs at all — FRs have no `id:` line; the tracker ID is the canonical identity in frontmatter, filename, AC prefix, and user-facing prose. In `mode: none`, the short-ULID tail (6 chars, lowercased for branches) is the human-facing form; the full 26-char ULID lives only in frontmatter `id:` and in code-internal references (`Provider.getMetadata`, `findFRByTrackerRef`, `getFrPath`, resolver) — never in user-facing prose. **Lookup helpers:** `findFRByTrackerRef` is mode-none-only (it returns the `id:` ULID and structurally cannot match in tracker mode); tracker-mode call sites use `findFRPathByTrackerRef`, which returns the file path and works against the no-`id:` shape. Archived content keeps whatever form it had at archival time — the `/gate-check` probes scope to active content only. Rationale: an earlier milestone moved the ULID out of filenames; a follow-up pushed the user-facing prose off full ULIDs; the most recent change removed the `id:` ceremony entirely from tracker mode.

### Pattern: `/implement` Runs In-Process

**Problem**: `/implement` handles long milestone runs and noticeably bloats the main session with exploration, gate output, and TDD iteration noise. A natural optimization is to add `context: fork` to `skills/implement/SKILL.md` so `/implement` runs as a subagent with a fresh context and only its final report returns to the main session. This doesn't work, and the reason is load-bearing enough to document.

**Why `context: fork` breaks Stage B**: Phase 3 Stage B (Pattern 11) invokes the `code-reviewer` subagent via the `Agent` tool twice per round — Pass 1 Spec Compliance, Pass 2 Code Quality. Claude Code's sub-agent docs state: *"Subagents cannot spawn other subagents. If your workflow requires nested delegation, use Skills or chain subagents from the main conversation."* Agent teams impose the same restriction (*"teammates cannot spawn their own teams or teammates"*). So the moment `/implement` runs as a subagent — via `context: fork`, an explicit `Agent`-tool wrapper, or an agent-teams teammate — both Stage B spawns fail at invocation.

**Why "chain the reviewer after `/implement` returns" also fails**: The obvious workaround is to strip Stage B out of `/implement`, let it return to the main session, and have the main session spawn the reviewer itself. But Phase 3 is a **bounded review-fix loop** (Pattern 2 + Pattern 11): reviewer findings flow back into the implementer, which fixes them and may trigger another round. The implementer and reviewer must share the same in-session actor — otherwise the fix step happens in a fresh subagent that has none of the original implementation context, and the bounded-loop contract collapses.

**What we do instead**: Keep `/implement` running in-process (the default — no `context: fork`). The cost is main-session context pollution during long runs; the benefit is that Stage B's nested spawns work and the review-fix loop stays coherent. Users who want a clean context for a specific `/implement` run should start a fresh Claude Code session.

**When this could change**: If Claude Code lifts the no-nested-spawn restriction, or if Stage B is restructured so the `agents/code-reviewer.md` rubric runs as inline skill content inside a forked `/implement` (accepting the trade of a less independent reviewer), `context: fork` becomes viable. Until then, treat `/implement` as main-session-only.

### Pattern: Multi-Agent TDD Orchestrator (STE-225)

**Problem**: A single-context `/tdd` lets the test-writer subconsciously design around the implementation it's about to write, so test-first becomes test-last-pretending-to-be-first. The fix has to be structural, not stylistic — relying on the model to "stay disciplined" loses the deterministic-gate property.

**The shape (five skills + four subagents)**:

```
plugins/dev-process-toolkit/
├── skills/
│   ├── tdd/SKILL.md               # orchestrator (main context, no `context: fork`)
│   ├── tdd-write-test/SKILL.md    # `context: fork` + `agent: dev-process-toolkit:tdd-test-writer` + `user-invocable: false`
│   ├── tdd-implement/SKILL.md     # `context: fork` + `agent: dev-process-toolkit:tdd-implementer` + `user-invocable: false`
│   ├── tdd-refactor/SKILL.md      # `context: fork` + `agent: dev-process-toolkit:tdd-refactorer` + `user-invocable: false`
│   └── tdd-spec-review/SKILL.md   # `context: fork` + `agent: dev-process-toolkit:tdd-spec-reviewer` + `user-invocable: false`
└── agents/
    ├── tdd-test-writer.md         # tools: Read, Grep, Glob, Write, Edit, Bash; maxTurns: 12
    ├── tdd-implementer.md         # same allowlist; maxTurns: 12
    ├── tdd-refactorer.md          # same allowlist; maxTurns: 8
    └── tdd-spec-reviewer.md       # READ-ONLY: tools: Read, Grep, Glob — no Write, no Edit, no Bash
```

**Why the skill+subagent pairing**: The skill is the unit of *task instruction*; the subagent is the unit of *execution sandbox*. `context: fork` pairs them — task-as-prompt + locked-down tools + isolated context — per the Claude Code docs at `https://code.claude.com/docs/en/skills#run-skills-in-a-subagent`. Plugin-bundled subagents drop `hooks` / `mcpServers` / `permissionMode`; behavior comes from the SKILL.md prompt + `tools` allowlist exclusively. The `Agent` tool is excluded from the allowlist so the subagents cannot nest-spawn (same constraint that gates the `/implement` Runs In-Process pattern, applied here as a budget-by-construction).

**Cycle granularity (load-bearing)**:

- `tdd-write-test` ⇒ **once per FR** with the full AC list batched into the prompt.
- `tdd-implement` ⇒ **once per AC** (one fork per AC, passing only that AC's text + the failing-test command).
- `tdd-refactor` ⇒ **exactly once at end** of FR after every AC is GREEN.
- `tdd-spec-review` ⇒ **exactly once at end**, after REFACTOR returns GREEN. The AUDIT stage: it traces every AC of the FR to `file:line` + `test-file:line`, classifies each Done / Missing / Partial, and ends with a single fenced ` ```tdd-spec-review-result ` block. It is read-only by design — the orchestrator has already verified GREEN, and the fork cannot run anything. Missing ACs halt the pipeline after one bounded auto-retry; Partial classifications are reported, not blocking. Guarded by its own probe, #50.

The per-AC implementer dispatch is the load-bearing isolation: the implementer sees one AC, never the full list, never the test-writer's reasoning, never other ACs' implementations. Its one exception is the defect check, which reads the AC's test file to place its plant. The refactor stage runs once-at-end because the correctness gate is "tests still pass" and a single global pass sees cross-AC duplication that per-AC refactor wouldn't.

**Hand-off contract (deterministic)**: Every child ends with exactly one fenced ` ```tdd-result ` YAML block. The orchestrator parses it via `parseTddResultBlock` from `adapters/_shared/src/tdd_result.ts`. Required fields: `role` (test-writer | implementer | refactorer | spec-reviewer — the union in `TddRole`), `status` (ok | failed), `files` (list, may be empty for refactorer), `command`, `output_excerpt`. Strict YAML keeps the parse deterministic — matches DPT's "deterministic gates override LLM judgment" principle.

**Bounded retries** via `recordTddFailure` from `tdd_retry_state.ts`:

- Modes A (false-RED) / B (implementer can't reach GREEN) / C (refactorer breaks GREEN) / E (maxTurns exhaustion classified by role): max 2 attempts per role per AC, then halt. A fork that stops at its turn limit is first continued, at most twice per role and per criterion for the implementer; only after that does the stop count as mode E. When the fork runs in the foreground, as in a headless run (`claude -p`), the stop message shows no id, so the fork can't be continued there and the stop costs one attempt.
- Mode D (format violation — no/multiple/wrong-role/missing-field tdd-result): single targeted retry, then halt.
- Mode not-load-bearing (two different plants of the implementer's defect check left the AC's test GREEN with the behavior broken): no retry, halt at once — the implementer may not edit tests, so a retry cannot change the outcome. The operator fixes the test and resumes with `--resume-at <AC-id>`, which skips Stage RED.

The retry prompt **injects only raw failing-test output**, and the AC id for the implementer — no orchestrator-side analysis. Anything more leaks information that defeats the test-writer-cannot-see-implementation guarantee.

**Halt path** via `formatHaltReport` from `tdd_halt_report.ts`: emits failure mode, retry count, last `tdd-result` block (or raw output), and exits non-zero. Halt is a real failure surfacing — it pauses for the operator. Routine cycles (no retries) run end-to-end without operator interaction; this composes cleanly with `/implement`'s "don't pause between phases" pacing memory because the halt is the bounded-cap signal (or a failed defect check), not a routine gate.

**Structural probe**: `/gate-check` carries `tdd_orchestrator_integrity` (probe #39, error-severity) asserting (a) the four skill paths exist, (b) children carry `context: fork`, (c) `agent:` resolves, (d) `user-invocable: false` on children, (e) subagent `tools` excludes `Agent`. The probe does not assert prompt phrasing — content drift is verified by the headless live smoke (env-var-gated; nightly).


## Pattern 23: File-per-FR Layout

**When to use**: Team collaborates on the same spec tree from multiple parallel branches, and merge conflicts on the monolithic shared spec files this pattern retired (`plan.md`, `requirements.md`, `archive/*.md`) are a recurring friction point.

**The pattern**:

- **One FR, one file, one repo-stable identity**. Each functional requirement lives at `specs/frs/<Provider.filenameFor(spec)>`. In `mode: none`, a Crockford base32 ULID (26 chars) minted locally at creation time lives in frontmatter `id:` and the filename uses its 6-char short-ULID tail. In tracker mode, the tracker ID is the canonical identity — frontmatter carries `tracker.<key>: <tracker-id>` with no `id:` line, and the filename is `<tracker-id>.md`.
- **Stems preserved across archival**. `/implement` Phase 4 and `/spec-archive` run `git mv specs/frs/<name> specs/frs/archive/<name>` — the same base name. `/setup --migrate` mode transitions are the only rename path, since the target mode may use a different filename shape.
- **Tracker IDs as attributes AND as filename stems (tracker mode)**. `tracker.linear`, `tracker.jira`, `tracker.github` are frontmatter fields — zero-to-many. In tracker mode, the active adapter's ticket ID doubles as the filename stem via `Provider.filenameFor(spec)`. Multi-tracker FRs: the driver's primary tracker wins the filename; other tracker refs are frontmatter-only. Cross-tracker reconciliation is out of scope (the frontmatter is a fact store, not a reconciler).
- **Provider interface**. `LocalProvider` + `TrackerProvider` implement the base `Provider` contract (`mode`, `listMilestones`, `listActiveFRs`, `getMetadata`, `sync`, `getUrl`, `claimLock`, `releaseLock`, `getTicketStatus`, `filenameFor`); `mintId` is on a separate `IdentityMinter` sub-interface that only `LocalProvider` implements. Skills inject the Provider — they never branch on "tracker configured vs. not," and accidental `mintId()` calls on tracker-mode code paths become TypeScript errors.
- **Per-milestone plan files**. `specs/plan/<M#>.md` replaces the monolithic `plan.md`. Once `status: active`, the plan file is frozen — edits require a `plan/<M#>-replan-<N>` branch.
- **Move-based archival**. `git mv` for the path change + frontmatter `status` flip in a single atomic commit. Disjoint paths per ULID ⇒ no merge conflicts.

**Why this matters**:
1. **Disjoint filenames eliminate the content-collision class.** Two branches creating new FRs mint different ULIDs → different filenames → `git merge` just concatenates. No fabricated conflicts.
2. **Local minting is offline-safe.** `mintId()` never touches the network. Teams can author FRs offline; tracker binding happens later via `sync()`.
3. **Tracker lifecycle is decoupled from the canonical ID.** Tracker rename / delete / multi-tracker adoption never forces a filesystem rename cascade through git history, INDEX, cross-refs.

**Invariants enforced by `/gate-check`** (conformance probes):
- Filename matches `Provider.filenameFor(spec)` (strict — every base name equals `Provider.filenameFor(spec)`)
- Required frontmatter fields — mode-invariant: `title`, `milestone`, `status`, `archived_at`, `created_at`. `id` and `tracker` are **mode-conditional mirrors**: `id` is required in `mode: none` and absent in tracker mode, `tracker` the other way round. Probe #13 `identity_mode_conditional` enforces the conditionality.

**Cross-refs**: `technical-spec.md` §8 (design), `docs/layout-reference.md` (behavioral reference for every spec-touching skill).

## Pattern 24: Tracker-ID Auto-Resolution

**When to use**: You have a tracker mode configured (Linear, Jira, GitHub) and want skills to accept *tracker-native* arguments (`LIN-1234`, `PROJ-42`, `#982`, or a full ticket URL) without forcing users to look up the local ULID.

**The pattern**:

A shared `resolveFRArgument(arg, config)` utility classifies a skill argument as one of four kinds before any side effect:

- **`ulid`** — matches `^fr_[0-9A-HJKMNP-TV-Z]{26}$`; route to the by-ULID code path unchanged.
- **`tracker-id`** — matches one or more adapter-registered `id_pattern` regexes (Schema W). If multiple trackers match, disambiguation by project prefix (e.g., `LIN` for Linear, `PROJ` for Jira) resolves the winner. Still ambiguous → throw `AmbiguousArgumentError` with both candidates.
- **`url`** — host must match an adapter-registered `url_host` (NFR-19 allowlist — unknown hosts fall through; no "best guess"). Path regex extracts the tracker ID.
- **`fallthrough`** — everything else (free-form titles, milestone codes like `M12`, keywords like `all` / `requirements`). Each skill handles these per its free-form-argument contract.

The resolver is **pure**: no network I/O, no filesystem reads (both are downstream of the dispatcher). Resolution is deterministic — identical inputs always return identical outputs, and ambiguity is an error (not an interactive prompt), so non-interactive callers behave the same way as interactive ones (NFR-20).

**The `<tracker>:<id>` disambiguation escape hatch**:

When two trackers share a project prefix (e.g., Linear workspace `FOO` and Jira project `FOO`), users disambiguate with the explicit `<tracker>:<id>` form: `linear:FOO-42` or `jira:FOO-42`. Case-insensitive on the tracker key (`LINEAR:FOO-42` works). The explicit form **always wins** over inference — this is the documented remedy the ambiguity error surfaces.

**Skill-specific continuations:**

| Kind + lookup result | `/spec-write` | `/implement` | `/spec-archive` |
|----------------------|---------------|--------------|-----------------|
| `ulid` | Edit existing | Claim lock + implement | Archive (git mv + status flip) |
| Tracker-id/url, find-by-tracker-ref **hit** | Edit existing (no import) | Claim lock on resolved ULID | Archive resolved ULID |
| Tracker-id/url, find-by-tracker-ref **miss** | Import via `importFromTracker` (no bidirectional sync dance) | Import then claim lock | **Refuse** (never auto-imports) |
| `fallthrough` | Free-form handling (legacy) | Free-form (milestone code, issue number, task text) | Free-form (anchor, heading text, milestone id) |

**Why this matters**:

1. **Eliminates ULID lookup friction.** Users pass the tracker-native ID they already know.
2. **No drift between three skill dispatchers.** One resolver + one `importFromTracker` helper means `/spec-write` and `/implement` cannot implement the same behavior two different ways.
3. **Non-interactive safe.** The resolver never prompts — CI, scripts, and agent harnesses get the same deterministic errors humans see interactively.

**Cross-refs**: `technical-spec.md` §3 Cross-Skill Schema Definitions (Schema W canonical), `docs/resolver-entry.md` (per-skill decision table), `docs/tracker-adapters.md` § Registering tracker ID patterns for the resolver.

## Pattern 25: Dogfooding Discovery

**When to use**: You've shipped a cross-cutting feature (a new skill, a new layout, a tracker integration) and the test suite is green — but you suspect the doc-code surface hasn't been exercised end-to-end against a *real* project. The green suite only proves the happy paths the tests remembered to cover.

**The pattern**:

1. **Pick the plugin's own repo as the project.** The toolkit is the most realistic test subject available — it has the full spec tree, real git history, real tracker configuration potential, and every skill used against it will hit the same surfaces a user's project would. Running `/setup --migrate none → linear` on the plugin's own repo is not "eating your own dog food" in the marketing sense — it's the cheapest possible way to find gaps that unit tests could not.
2. **Log every judgment-call as a deviation.** When a skill asks you to do something and you find yourself *thinking* ("the doc says X but I'll do Y because X doesn't match what the code actually does") — that is a deviation. Do not quietly fix it and move on. Write the deviation down in NFR-10 canonical shape, with the file:line of the doc-code mismatch and the workaround you applied to keep the session moving.
3. **File each deviation as a dedicated FR.** Not a batched "cleanup" FR; not a bullet on a "backlog" list. One FR per deviation, carrying a `Finding #N of M` note in its frontmatter or requirement prose so the release narrative makes the source of the fix legible. This discipline is what keeps the hardening milestone auditable — someone reading the CHANGELOG a year later can trace every fix back to the exact dogfooded workaround that surfaced it.
4. **Bundle into a single "Hardening" milestone.** Not a string of patch releases across weeks. The milestone's existence telegraphs to the next user: "these gaps were all found in one pass; there is likely a Finding #N+1 we didn't surface." It also lets the release carry one coherent narrative ("M13 + M14 surfaces hardened") instead of 14 tiny version bumps nobody can remember the theme of.
5. **Run the milestone again after it ships.** The dogfood that discovered the gaps should be re-run on the *hardened* plugin — if the session is now frictionless, the hardening worked. If it isn't, you have the next hardening milestone's Finding #1.

**Why this matters**:

1. **Unit tests test what you remembered to test.** Dogfooding tests what the user will actually hit. The plugin's M12 + M13 + M14 tests were all green; M15 surfaced 14 real gaps anyway.
2. **Doc-code drift is invisible from inside the implementation.** The code works, the doc reads fine in isolation, the test fixture is minimal — but the three together don't line up on the paths no test walked. Only a full end-to-end invocation catches it.
3. **The "Finding #N of M" discipline prevents scope creep.** Without it, the temptation is to bundle "while I'm in here" fixes into one FR. The rule: if it isn't traceable to a specific Finding #N, it doesn't belong in the hardening milestone — file it separately or defer it.
4. **The methodology is itself a release artifact.** Future maintainers know that M15 wasn't a random bug-fix pass — it was the result of a specific, repeatable procedure. They can re-run it themselves after their own cross-cutting ships.

**What this costs**:

- The dogfooding session is not free — expect a half-day to a day of hands-on invocation work per cross-cutting milestone.
- The resulting FR pile looks overwhelming on first scan (M15 had 15 FRs). The "Finding #N of M" frontmatter + one bundled milestone keep it auditable.
- Not every deviation is a hardening candidate. Some are genuine feature requests or rare-edge-case nits that belong in later milestones — classify per Pattern 15 (Spec Deviation Classification) before filing.

**Cross-refs**: an early dogfood milestone in this plugin's own spec tree captured ~15 FRs (14 findings + 1 release; `specs/` is tracked in the plugin source repo but sits outside the shipped plugin bundle, so the milestone archive is in the repository, not in what users install), Pattern 15 (Spec Deviation Classification — the filter that separates hardening findings from feature work), Pattern 21 (Spec Breakout Protocol — the escalation path when dogfood findings exceed 3 `contradicts` / `infeasible` deviations).

## Pattern 26: Socratic Prompting {#pattern-socratic-prompting}

When a skill needs more than one piece of input from the user, ask one question per turn and wait for the answer before asking the next — even when the questions look independent, even at phase transitions, even when the user is being responsive. Batching prompts trades operator clarity for token-efficiency the LLM does not actually need.

**Where this rule fires.** Any skill that prompts at multiple sites within a single invocation: `/brainstorm` (clarifying questions), `/spec-write` (per-section author flow), `/setup` (steps 7b–7e and 7g: tracker mode → branch template → docs modes → release files → token stats). Single-prompt skills (`/implement` worktree question, `/ship-milestone` approval, `/gate-check` no-CLAUDE.md fallback, `/docs` no operator prompts) are out of scope by construction — there is no second question to batch with.

**Rationalization-prevention table.** The one-at-a-time rule fails most often when the user is responsive and the LLM rationalizes batching as efficient. Watch for these excuses:

| Excuse | Reality |
|--------|---------|
| These two questions are independent | Ask the first, wait, then the second |
| Efficiency wins — batch them | Efficiency ≠ batching; the socratic form is the gate |
| The user is responsive, I'll batch | Responsiveness is not license to batch |
| We're at the handoff, last chance | Phase transitions are where batching happens most — same rule applies |

Skills that adopt this pattern reference it by anchor (`docs/patterns.md § Pattern 26: Socratic Prompting {#pattern-socratic-prompting}`) rather than restating the rule inline; the canonical statement lives here, the rationalization-prevention table is the operational nudge. `/brainstorm` keeps an inline copy of the table because Pattern 26 is extracted **from** that table — both copies remain, and edits to either must update the other.

### Structural enforcement (STE-237)

Pattern 26 is enforced **structurally** via the `AskUserQuestion` tool primitive (B-side) and **behaviorally** via `/smoke-test` Phase 8 (C-side); prose discipline alone is insufficient (STE-220 lesson). Every clarifying Q in a Pattern-26-tagged skill body MUST be emitted as an `AskUserQuestion` tool call — closed-form OR open-ended (the always-on `"Other"` free-form fallback covers open-ended). The contract holds regardless of the autonomous-mode reminder, the auto-approve marker, or pre-baked `<command-args>` prose. Bare-prose questions are forbidden in Pattern-26-tagged skill bodies.

The first-turn contract additionally forbids `Write` / `Edit` / `NotebookEdit` tool calls **before** the first `AskUserQuestion` `tool_use` OR `RequiresInputRefusedError` raise; read-only orientation tools (`Read`, `Grep`, `Glob`, `Bash`-read-only) and `text` entries are allowed. Arbiter: `assertFirstTurnShape(transcript)` at `adapters/_shared/src/socratic_first_turn.ts`.

See `docs/auto-mode-protocol.md § Socratic Loop Contract` for the full contract (the rule, the first-turn contract, the in-scope skill list, cross-references). The originating signal was the magpie incident (gist `https://gist.github.com/<redacted>`, 2026-05-07, plugin v2.16.0): `/setup` invoked under the autonomous-mode reminder + verbose pre-baked-args prose without the auto-approve marker emitted `Write` calls (plugin.json, .mcp.json, 7 SKILL.md files, README, CLAUDE.md) before any clarifying Q. Step 7b never fired; STE-232's `imputed:` audit row was never written. STE-237's universal `AskUserQuestion` mandate makes that recurrence class structurally impossible.

**Cross-refs**: `adapters/_shared/src/socratic_first_turn.ts` (arbiter helper), `adapters/_shared/src/socratic_loop_uses_ask_user_question.ts` (`/gate-check` source-level probe), `adapters/_shared/src/setup/audit_log.ts` (`loop_entered:` column), `docs/auto-mode-protocol.md § Socratic Loop Contract` (single source of truth for the contract).

## Root Spec Hygiene

**Where**: `specs/requirements.md`, `specs/technical-spec.md`, `specs/testing-spec.md` (the three root spec files) + `/gate-check` § Conformance Probes.

**Invariant**: Root spec files stay **shape-only, current-only**. Historical milestone IDs belong in archived plan files (`specs/plan/archive/M<N>.md`) and in `CHANGELOG.md`; they do not belong in live framing positions on the root specs. Exception: inside an allowlisted `## Shipped milestones` / `## Archived context` / `## Release notes` heading, archived milestone IDs are legitimate (the purpose of those headings is to index archived work).

**Enforced by**: `/gate-check` runs `runRootHygiene(specsDir, pluginJsonPath)` from `adapters/_shared/src/root_hygiene.ts` as one of its conformance probes. Two sub-checks:

- **(a) Milestone-ID leakage** — grep `\bM\d+\b` in each root spec, walk up to the containing `##`/`###` heading, skip allowlist, then check `specs/plan/archive/M<N>.md` existence. Any remaining match → **GATE FAILED** with `<file>:<line>: archived milestone M<N> in live-framing`.
- **(b) Version/status freshness** — compare `requirements.md` §1 `Latest shipped release: vX.Y.Z` against `plugin.json` `version`, and its quoted codename (when present) against the CHANGELOG entry for that version; verify `In-flight milestone: M<N>` (if named) resolves to a live `specs/plan/M<N>.md`. Both milestone tokens read the shared `M<N>` | `M_<key>` union grammar. Drift → **GATE FAILED** naming the line + observed vs. expected value.

**Why grep-based, not AST**: markdown AST parsing is overkill for the pattern space, and grep produces stable line numbers a human can jump to. Captured in the M17 brainstorm deferred decision #4.

**When this rots**: every milestone archival. The drift report generated by M12–M16 archival surfaced that root specs had quietly accumulated milestone-framed language across three years of milestones. Making the invariant enforceable via the gate closes the loop: future archival passes that leave leakage fail the next `/gate-check` run, forcing the cleanup as part of the archival's own PR rather than as a follow-up.

**Cross-refs**: `adapters/_shared/src/root_hygiene.ts` (implementation), `tests/gate-check-root-hygiene.test.ts` (positive + negative fixtures + repo self-check), Pattern 20 (Spec-Code Drift Detection — adjacent invariant, different surface).

## Audit trail

**Where**: `task_tracking` in `specs/settings.yaml` (legacy home: CLAUDE.md `## Task Tracking`, Schema L) and all tracker-write code paths (`/setup --migrate`, `/spec-write` tracker push, `/implement` claimLock/releaseLock, bidirectional AC resolution).

**ADR**: the authoritative audit trail for sync, migration, and resolution events is `git log` on the repo and `git blame` on the specific FR file. An earlier append-only bulleted subsection under the legacy `## Task Tracking` recorded each event; that subsection is retired.

**What is lost**: the legacy subsection offered per-AC conflict-resolution granularity (`- <ISO> — 2 AC conflicts resolved on LIN-123`). `git log` captures the commit but not the per-AC resolution count; `git blame` on the FR file recovers per-AC detail (which commit introduced which AC) at the cost of one extra lookup.

**Why retained `git log`**: (a) authoritative — the commit is the event; the sync log was a derivative of it. (b) Rich — diff + author + timestamp + message, all for free. (c) Zero storage cost — we pay for commits anyway. (d) Consumers don't inherit the write-only audit trail that duplicates `git log` with worse UX.

**When this bites**: debugging sessions that ask "which resolution loop produced this AC mutation?" now require a `git blame` pass. The legacy sync log answered that in one grep; `git blame` takes the same operator ~10 seconds longer. The tradeoff is judged acceptable because (a) resolution debugging is rare, (b) `git blame` is the tool operators reach for anyway, and (c) the storage + ceremony cost of the sync log on every user's CLAUDE.md didn't justify the occasional convenience.

**Cross-refs**: bidirectional AC sync (mechanism preserved; only audit emission removed), `docs/ac-sync.md` § Audit trail.

## Test Layout Policy

**Where**: `templates/CLAUDE.md.template` § Testing Conventions, `templates/spec-templates/testing-spec.md.template` § 2, `skills/setup/SKILL.md` step 2c, and `/gate-check` probe #20 (`bun-zero-match-placeholder`).

**Decision**: the toolkit defaults to **`src/`-co-located** test layout — every `src/foo.ts` has a sibling `src/foo.test.ts`. The chosen layout is recorded as a `Layout:` line under each downstream project's CLAUDE.md `## Testing Conventions` block (e.g., `- **Layout:** src/-co-located`). Projects may override to `tests/-mirror` by editing the line; probe #20 reads the declared layout and enforces it.

**Why co-location wins**:

1. **Gate is already permissive there.** The pre-M33 probe accepted any `*.test.ts` outside `node_modules`. Co-location is the path of least resistance — adopting it doesn't break any existing scaffolds.
2. **No placeholder workaround.** With co-located tests, the very first source file (`src/index.ts`) can carry a `src/index.test.ts` sibling immediately. The `tests/.placeholder.test.ts` zero-match shield is no longer needed for the canonical layout — the placeholder lives at `src/.placeholder.test.ts` instead, co-located with the source it shields.
3. **Mainstream Bun/TS convention.** Vitest, Jest, and Bun's own docs all default to co-located examples; users coming from those ecosystems hit zero surprise.

**Why this isn't tracker-mode-style fragmentation**: the layout is local-file-system policy, not a workflow choice. Each project either co-locates or mirrors — there's no third option to debate. Recording the choice once in CLAUDE.md and enforcing it in the gate is enough.

**Enforced by**: `/gate-check` probe #20 (`bun-zero-match-placeholder`) reads `## Testing Conventions` from CLAUDE.md, parses the `Layout:` line, and rejects test files in the wrong directory. **Backwards compat**: when CLAUDE.md is absent or carries no `Layout:` line, the probe stays permissive (existing pre-M33 behavior). The toolkit's own repo intentionally has no `Layout:` line — its internal `tests/` mirror is grandfathered.

**When this rots**: any future template change that mentions `tests/.placeholder.test.ts` without updating both the template AND probe #20. The smoke-test driver re-run is the regression backstop.

**Cross-refs**: `adapters/_shared/src/bun_zero_match_placeholder.ts` (probe + layout enforcement), `tests/test_layout_policy.test.ts` (positive + negative fixtures), the paired `requirements.md` scope-reconciliation / template-cleanup work.

## Pattern 27: Auto-approve marker for parent → child handoff under `claude -p` {#pattern-auto-approve-marker}

**Where**: `plugins/dev-process-toolkit/skills/spec-write/SKILL.md` § 0b step 4 + § 4 + § 7a (gate sites), `.claude/skills/{smoke-test,conformance-loop}/SKILL.md` (parent skills that spawn `claude -p` children), `/gate-check` probe #38 `auto-approve-marker-in-canonical-spawns` (read-side enforcement).

**Decision**: When a parent skill spawns a child skill under `claude -p` and wants the child's operator-approval gates to auto-apply (rather than halt at the prompt), the parent injects the literal line `<dpt:auto-approve>v1</dpt:auto-approve>` into the heredoc body it pipes to the child's stdin. The child detects the marker by **literal string match on its own line** — no regex, no whitespace tolerance, no `<system-reminder>` introspection, no `claude -p` non-interactive inference. Marker present ⇒ default-apply `y` at every gate; marker absent ⇒ gate fires interactively (the child halts at the prompt under `-p` because there is no human present).

**Marker shape**: `<dpt:auto-approve>v1</dpt:auto-approve>` on its own line. XML-style for visual distinctness (won't collide with markdown, code, or natural prose); the `v1` suffix permits a future revision (`v2`, `v3`) without breaking byte-grep tests for the historical shape.

**Why byte-checkable, not LLM-judgment**:

1. **STE-213 (M55) and STE-220 (M56) both falsified end-to-end.** The two prior attempts at the same carve-out shipped instructional SKILL.md prose telling the LLM to detect `Auto Mode Active` in `<system-reminder>` blocks or infer `claude -p` non-interactive mode. Both fixes were verified by green `/implement` Phase 4 self-review and both halted at runtime when smoke-tested under real `claude -p` invocations (2026-05-04 v2.8.0 Linear F2-1 + Jira C-F1; 2026-05-05 v2.10.0 `/conformance-loop` iter-1 F1 + M1).
2. **The LLM reading detection prose is the same LLM deciding whether to apply it.** When the gate prompt fires mid-flow, the LLM has hundreds of pages of context above the gate site and may not re-derive the contract from prose alone. A byte-checkable marker is a literal-string handoff: the gate prose says "if `<dpt:auto-approve>v1</dpt:auto-approve>` is on a line in the prompt body, default-apply `y`", and the LLM does a string match — no inference.
3. **The smoke-driver workaround already proved the mechanism works.** The empirical proof: during the 2026-05-05 `/conformance-loop` iter-1 run, `/conformance-loop`'s Phase A injected an explicit pre-approval line into the `/smoke-test` heredoc body, and both `/smoke-test` children proceeded through their Phase 0 gates. STE-226 formalizes that workaround as the canonical mechanism.

**Read-side safety net**: `/gate-check` probe #38 `auto-approve-marker-in-canonical-spawns` globs `plugins/dev-process-toolkit/skills/*/SKILL.md` + `.claude/skills/*/SKILL.md` and asserts every documented prompt-bearing `claude -p` heredoc spawn fence carries the marker on its own line. Hard fail when missing — this catches the regression where a parent skill silently drops the marker from a documented snippet (e.g., during a copy-paste edit).

**Negative-test coverage**: `/smoke-test` Phase 2.X group 1 carries two sub-fixtures — 1a (marker present ⇒ audit rows present) + 1b (marker absent ⇒ stdout halts at gate without rows). Both directions are exercised so a regression in either direction surfaces during the next smoke run.

**Scope**: prompt-bearing children only (`/setup`, `/spec-write`, `/implement`). Non-prompt-bearing children (`/gate-check`, `/spec-review`, `/simplify`) carry no operator-approval gate, so the marker would be redundant — those snippets stay on `< /dev/null` per STE-188 and are out of probe scope.

**Cross-refs**: `adapters/_shared/src/auto_approve_marker.ts` (probe), `tests/gate-check-auto-approve-marker.test.ts` (positive + negative fixtures), `skills/spec-write/SKILL.md` § 0b step 4 + § 4 + § 7a (gate-site detection contract), `.claude/skills/{smoke-test,conformance-loop}/SKILL.md` (parent injection sites), `specs/frs/archive/STE-213.md` + `specs/frs/archive/STE-220.md` (the two prose-only attempts that falsified — historical context for why the marker exists).

## Pattern 28: Universal pre-commit branch gate {#pattern-universal-branch-gate}

**Problem**: Toolkit users on protected-trunk repos cannot push commits made directly on `main` / `master`. Before STE-228, four of the five commit-producing skills (`/setup`, `/spec-write`, `/spec-archive`, `/ship-milestone`) had no branch logic at all and `/implement`'s existing branch logic was gated on the optional `branch_template:` Schema L key — when absent, `/implement` happily landed `feat(...)` commits on trunk too. Result: every spec-write, archive, and release commit cleared the local hook but failed the remote push.

**Where**: `plugins/dev-process-toolkit/adapters/_shared/src/require_committable_branch.ts` (the shared gate), `skills/{setup,spec-write,spec-archive,ship-milestone}/branch_name_for.ts` (per-skill builders — `/implement` reuses the existing `buildBranchProposal` flow), `adapters/_shared/src/branch_proposal.ts` (canonical home for `PROTECTED_TRUNKS` after the M61 refactor), `adapters/_shared/src/commit_producing_skill_branch_gate.ts` (`COMMIT_PRODUCING_SKILLS` constant + a SKILL.md scanner that no numbered /gate-check entry registers), `tests/branch-gate-doc-conformance.test.ts` + `tests/branch-gate-probe.test.ts` (read-side enforcement).

**Decision**: Lift the branch-proposal flow into a shared pre-commit gate `requireCommittableBranch({ commitType, proposedBranchName, currentBranch, isAutoMode, trunkOkTypes? })` that every commit-producing skill calls before staging. The gate has no tracker awareness — per-skill `branchNameFor(...)` builders pass tracker-derived (or literal) names through opaquely. The trunk-OK allowlist defaults to the constant `TRUNK_OK_TYPES = ["ci"]`, so by default `chore` and `docs` no longer ship directly to trunk (supersedes STE-202 AC-STE-202.5). A project can widen it through the opt-in setting `branching.trunk_ok_types`, which must include `ci` and is read by `adapters/_shared/src/trunk_ok.ts`; skills pass that effective list as `trunkOkTypes`, while /setup's commits always use the default. Protected branches are hardcoded as `PROTECTED_TRUNKS = ["main", "master"]`. When the current branch is in `PROTECTED_TRUNKS` AND `commitType` is not in the effective trunk-OK list, the gate prompts `[Y] create / [e] edit / [n] abort`; `Y` runs `git checkout -b <branchName>` (after collision-suffix probe per AC-STE-228.11), `n` rolls back staging via `git reset HEAD <paths>` (explicit list, never `--hard`) and exits non-zero. Off-trunk current branch ⇒ silent no-op (composes with `feedback_branch_isolation`).

**Per-skill builder shapes** (full table in `specs/frs/archive/STE-228.md` § Branch-name canonical table):

| Skill | Run shape | Clean branch name |
|---|---|---|
| `/setup` | bootstrap | `chore/setup-bootstrap` |
| `/spec-write` | new-FR | `<branch_template>` rendering via `buildBranchProposal` |
| `/spec-write` | cross-cutting-only | `docs/specs-cross-cutting` |
| `/spec-archive` | FR archive | `chore/archive-<tracker-id>` |
| `/spec-archive` | milestone archive | `chore/archive-m<N>` |
| `/ship-milestone` | release | `release/v<X.Y.Z>` |
| `/implement` | unchanged (existing `branch_template:` flow) | template rendering |

**Auto-mode handoff**: the gate honors the same `<dpt:auto-approve>v1</dpt:auto-approve>` marker as the draft + commit gates (Pattern 27); marker present ⇒ default-apply (`branch_gate_default_applied` capability row); marker absent ⇒ interactive prompt. Five capability rows surface the gate outcome in the closing summary: `branch_gate_{created,edited,declined,default_applied,remote_probe_skipped}`.

**Read-side safety net**: the `commit_producing_skill_branch_gate` module can parse each commit-producing skill's SKILL.md and refuse a commit site with no documented `requireCommittableBranch` call before it. A commit site is either a `git commit` reference or an `Apply commit` approval prompt. No numbered entry registers the module, so /gate-check does not run it. Today's safety net is the doc-conformance test `tests/branch-gate-doc-conformance.test.ts`. It asserts that each commit-producing skill's SKILL.md names `requireCommittableBranch`. The `STE-228` anchor applies only to skills with a row in the canonical table, and the test asserts it for those skills alone. The test catches the silent-drop regression where a future SKILL.md edit forgets the gate call.

**Why hardcoded `["main", "master"]` not Schema L**: branch-protection is a near-universal trunk convention (GitHub, GitLab, Bitbucket all default to one of those names). Making the list configurable adds Schema L surface for a setting the user effectively never overrides. If a downstream project uses `develop` or `trunk` as protected, the gate is silent (those names don't match) — same end-state as configuration would produce, with zero Schema L cost. Per `project_no_users_yet`, no migration shim ships.

## Pattern 29: Audit-fix loop {#pattern-audit-fix-loop}

**Where**: `plugins/dev-process-toolkit/skills/tdd/SKILL.md` (canonical), `plugins/dev-process-toolkit/skills/spec-review/SKILL.md` (canonical), `plugins/dev-process-toolkit/skills/implement/SKILL.md` Phase 3 Stage B (legacy, in-process fix), `plugins/dev-process-toolkit/skills/simplify/SKILL.md` (legacy, no fork at all).

**Canonical shape** (end-to-end):

1. A **main-context orchestrator** (`/tdd`, `/spec-review`, …) reaches an audit point and needs a read-only verdict from a fresh context.
2. The orchestrator invokes the **Skill tool** with a child skill name (e.g., `/dev-process-toolkit:tdd-spec-review`).
3. The child skill runs in a **forked child** context (`context: fork`) paired with a read-only subagent (e.g., `tdd-spec-reviewer`). The fork sees only the audit inputs — no orchestrator state — so its verdict is independent.
4. The read-only subagent performs its audit and emits exactly one fenced ` ```<role>-result ` block (e.g., ` ```tdd-spec-review-result `) as its last turn output. The block is the contractual hand-off.
5. The orchestrator parses the `<role>-result` fence and either **dispatches the fix into another fork** (another `Skill tool` invocation pairing with a writer subagent in a second forked context) or **halts** for human review when the verdict cannot be auto-remediated.

The canonical precedents are STE-225 (the original `/tdd` decomposition that introduced the orchestrator → forked subagent → fenced-result contract), STE-296 (M77 / v2.24.0 — added the `/tdd` AUDIT stage as a forked spec-review pass), and STE-308 (M80 / v2.27.0 — the `/spec-review` forked-auditor migration that generalized the same shape to standalone spec audits). The pattern supersedes the in-context-audit ancestor HG95VF, which performed the audit and the fix inside a single context and accumulated unbounded state.

**Four current loops** (classification):

| Loop | Class | Fork shape |
|---|---|---|
| `/tdd` | canonical | orchestrator + four forked child skills (test-writer / implementer / refactorer / spec-reviewer), each paired with a read-only or writer subagent |
| `/spec-review` | canonical (audit half only) | orchestrator + forked auditor subagent emitting `spec-review-result`; it reports and does not remediate — no fix fork is dispatched (its tools exclude Write/Edit) |
| `/implement` Phase 3 Stage B | legacy (in-process fix) | orchestrator audits and applies the fix in the same context — no second fork |
| `/simplify` | legacy (no fork at all) | audit + fix run in the same main-context turn; no Skill tool, no `<role>-result` fence |

**In-process-fix exception (`/implement` Stage B)**: `/implement` Phase 3 Stage B audits the implementation in a forked review subagent but applies the fix inside the orchestrator's own context rather than dispatching into a second fork. The exception is intentional, not an oversight:

- **Nested subagent spawns are forbidden by Claude Code.** A forked review subagent cannot itself spawn a writer subagent — the platform rejects the nested spawn. The orchestrator must own the fix call site.
- **The fixer needs the orchestrator's full implementation context.** Phase 3 fixes routinely touch files the orchestrator has already edited earlier in the same phase, plus the spec text it carries in working memory. A clean-fork fixer would have to re-read every file and re-derive the plan, which is wasteful and error-prone.
- **Future migration path (deferred to M82+).** Once a parent-mediated fork-with-parent-state mechanism exists (or the Phase 3 implementation surface decomposes into independently-fork-able units mirroring `/tdd`'s shape), `/implement` Stage B migrates from legacy (in-process fix) to canonical. Tracked as future work, not a current FR — see also Pattern 25's discovery-vs-deferral framing.

**Cross-refs**: `specs/frs/archive/STE-225.md` (canonical precedent, original `/tdd` fork decomposition), `specs/frs/archive/STE-296.md` (canonical precedent, `/tdd` AUDIT stage), `specs/frs/archive/STE-308.md` (canonical precedent, `/spec-review` forked-auditor migration), `specs/frs/archive/HG95VF.md` (superseded ancestor; in-context audit + fix), `plugins/dev-process-toolkit/skills/{tdd,spec-review,implement,simplify}/SKILL.md` (per-loop implementations).

## Pattern 30: Project-Authored Verification Skills {#pattern-verification-skills}

**Problem**: A green gate is not a working app. The compiler is satisfied, the linter is quiet, every unit test passes — and the feature is still broken end-to-end, because nothing exercised the real runtime surface (the app boots, the HTTP endpoint answers, the screen actually renders). Gate checks assert *the code is well-formed*; they do not assert *the built thing works*.

**Solution**: Each consuming project authors its own **check skill** — a project-local Claude Code skill under `.claude/skills/<name>/SKILL.md` that drives the built artifact and reports pass/fail — and wires it to `/implement` through the `verification.verify_skill` key in `specs/settings.yaml` (legacy home: a `## Verification` block in CLAUDE.md). `/implement`'s **Phase 4b″ — Project Verification** resolves that skill (declared → discover → scaffold-offer), runs it after the gate is GREEN but before the commit-approval gate, and reports the outcome. Because the check is *project-authored*, it can speak the project's own runtime language — boot a Flutter app over the dart MCP, curl an HTTP progress endpoint, smoke a CLI — rather than a one-size-fits-all harness. The check skill carries `disable-model-invocation: true` so it never fires opportunistically; it runs only when the verification flow invokes it. Author your own via `docs/verification-skills.md` (the authoring guide) or the `/setup` scaffold generator.

**Relation to the other verification patterns**:

- **Pattern 12 (Verification-Before-Completion)** is the *principle* — forbid "done" claims without fresh command output. Pattern 30 is the *mechanism* that lets a project satisfy Pattern 12 for the runtime layer the gate can't reach: the check skill produces the fresh, cited evidence that the built app actually works, not just that its tests pass.
- **Pattern 10 (Visual Verification via MCP)** is the *web-UI special case* of this idea — an MCP-driven visual inspection. Pattern 30 generalizes it: a visual check is one *kind* of project-authored verification skill, and for a small web project `/implement`'s Phase 4b″ can adopt the generic `/dev-process-toolkit:visual-check` (Pattern 10's shipped form) as the check outright, while a Flutter or API project authors a runtime-appropriate check instead.

**Cross-refs**: `docs/verification-skills.md` (authoring guide), `plugins/dev-process-toolkit/skills/implement/SKILL.md` § Phase 4b″ (the resolve-and-run flow), Pattern 10 (Visual Verification via MCP), Pattern 12 (Verification-Before-Completion).

## Pattern 31: Self-Documenting-Codebase Pin Collision {#pattern-pin-collision}

**Problem**: A meta-test pins a hazard by banning an identifier across a whole file — `expect(doc).not.toContain("X")`, `grep -c X == 0`. The codebase then documents its own mechanisms in the very files those meta-tests scan, so the paragraph *explaining* why `X` must not appear contains `X` and turns the pin RED. The failure looks like a regression and is not: the prose is correct, the pin is correct, and only their scope is wrong. The tempting repair — weaken or delete the pin — trades a real guard for a documentation convenience, and the pin is usually protecting something that was measured.

**Observed ten times in M121 alone**, in both directions, across four FRs: a header comment *satisfying* a source pin (M120); `SMOKE_LEGS.join` banned and then quoted by the module documenting why it never builds the pattern that way; a blanket `not.toContain("SMOKE_LEGS")` firing on two comments saying the module never imports it; a `× 2 trackers` multiplier ban firing on the paragraph correcting that multiplier; a comment naming the identifier a predecessor's AC greps to zero; a verification script asserting `'set -f' not in stripped` and firing on the comment explaining `set -f`; a note explaining why a per-leg literal may not appear writing that literal; a ban on a superseded `rm -rf` expansion firing on the paragraph documenting it as superseded; a ban on the bare word `JQL` firing on the sentence saying no JQL runs. It is no longer a recurrence worth noting per instance — it is a property of the codebase.

**Solution**: **Pin the operative shape, never the identifier.** Ask what a real regression would look like as *code* — an import statement, a call expression, a shell directive on a line of its own, an instruction line — and match that, not every mention of a name. Where the hazard genuinely is textual, scope it: to a section, to the assertion's own region, or to lines that do **not** carry a superseded/historical label. When a pin blocks a correct prose fix, the house remedy has held every single time: **reword the prose or narrow the assertion; never weaken the pin** — least of all a shipped predecessor's acceptance criterion, because relaxing one of those to flatter a successor's phrasing is how spec history stops being trustworthy.

Two riders, both learned the hard way. Prefer replacing a narrowed ban with something **strictly stronger** rather than merely narrower — a ban says the bad form is gone, which "does nothing at all" also satisfies; assert the good form is present and count it. And check the narrowed pin still bites: narrowing is the same edit as blinding it, and only running the mutation tells the two apart.

Two more, added by STE-450 after both were hit in one FR. **Run the mutation against the form you are REPLACING, not only the one you are shipping.** A RED under the new pin proves nothing until you know the old pin stayed green — otherwise the mutation cannot distinguish them and the "proof" is that both forms work. Measured instance: a document-wide `toContain` was narrowed to one line and the obvious mutation (delete that line) reddened both, because the token occurred exactly once; only deleting the line *while leaving the token elsewhere* separated them. And **the collision has a positive twin that is harder to see.** Everything above is about bans firing where they should not. The same wrong-scope root cause also makes *positive* pins succeed where they should not — `toContain("GATE FAILED")` satisfied by the `<…>` placeholder in a failure-diagnostic template while the operative assertion it guards is deleted. A spurious RED announces itself; a spurious GREEN never does.

**Cross-refs**: Pattern 12 (Verification-Before-Completion), `specs/notes/follow-ups.md` § 0b (mutation-probe hazards), `specs/plan/archive/M121.md` § Recorded conflict — AC-STE-423.4 vs AC-STE-446.4 (what happens when a pin and a shipped AC cannot both be satisfied).

## Pattern 32: Reuse of a Proven Result {#pattern-proven-reuse}

**Problem**: A gate run costs minutes, and the tempting shortcut is to skip it when "nothing changed". Said from memory, that is a stale claim. The question is not whether a past run passed, but whether it still proves anything about the tree in front of you.

**Solution**: **Reuse a result only when its key is recomputed on the spot and matches.** The key names everything the result depends on, and a mismatch, a missing record or any doubt means run the thing again. The house shape has three instances:

- **STE-196 carve-out** — `/simplify` skips its gate re-run only when its edits were a no-op and the prior gate stamp is clean.
- **Skip baseline** — `assertCapturable` captures a baseline only at HEAD with an empty `git status --porcelain`, untracked files included, so the stored result names exactly the bytes it was taken on.
- **STE-724** — the gate-command reuse key recomputes a command's key from the live tree and reuses its stored pass only on a deep-equal match; anything else reruns. It is off by default. The command's output goes to a step log, and the front door prints one line naming the log, so a command cannot print evidence for itself; on a failure, read the log.

Reuse protects against stale evidence in ordinary use. It is not a defence against an agent or user that deliberately hides edits or disguises failures. The honest residual stays named: git-ignored paths and inputs outside the repository, git state set through the environment, line-ending-only edits that `eol` normalises away, an edit made and reverted within one run, a fail from a hand run outside the door, which does not block reuse, and a child appending to the door's stdout by path, such as Claude Code's task output file on darwin, which vouches nothing and so fails safe (`docs/settings-reference.md`, `optimizations`).

A reused result is a recomputed fact, not a remembered one, so it satisfies Pattern 12. It never stands in for evidence a guard asks for: the commit and pull request hooks still read the same legs.

**Cross-refs**: Pattern 12 (Verification-Before-Completion), `adapters/_shared/src/skip_baseline.ts` (`assertCapturable`), `adapters/_shared/src/gate_reuse.ts` (the STE-724 front door), `docs/hooks-reference.md` (the "What counts as evidence" paragraph).
