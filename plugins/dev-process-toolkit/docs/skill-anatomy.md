# Anatomy of Claude Code Skills

## What Skills Are

Skills are markdown files with YAML frontmatter that extend Claude Code's capabilities. They live in `.claude/skills/<name>/SKILL.md` and can be invoked with `/name` or triggered automatically by Claude when relevant.

Skills follow the [Agent Skills](https://agentskills.io) open standard, which works across multiple AI tools. Claude Code extends the standard with additional features like invocation control, subagent execution, and dynamic context injection.

## File Structure

```
.claude/skills/<skill-name>/
├── SKILL.md           # Main instructions (required)
├── references/        # Supporting docs (optional)
│   └── patterns.md    # Loaded on demand
├── templates/         # Templates for Claude to fill
└── scripts/           # Scripts Claude can execute
```

## Frontmatter Fields

```yaml
---
name: my-skill                    # Display name, becomes /my-skill. Lowercase, hyphens, max 64 chars.
description: What it does         # Claude uses this to decide relevance. Under 250 chars; front-load the key use case.
argument-hint: '<arg> [optional]' # Shown in autocomplete
disable-model-invocation: true    # Only user can trigger (not Claude/subagents). Reserve for bootstrap-style skills that rewrite project scaffolding (e.g., /setup). Avoid on composable skills — it blocks legitimate agent-team composition.
user-invocable: false             # Only Claude can trigger (hidden from / menu). Three uses: background knowledge, fork children, and menu de-listing (see below).
allowed-tools: Read, Grep, Glob   # Tool restrictions when skill is active
model: sonnet                     # Model override
effort: low                       # Effort level: low, medium, high, max (Opus 4.6 only). Overrides session default.
context: fork                     # Run in a subagent
agent: Explore                    # Which subagent type (with context: fork)
hooks: ...                        # Hooks scoped to this skill's lifecycle
paths: "src/**/*.ts"              # Glob patterns: skill auto-activates only when working with matching files
shell: bash                       # Shell for !`command` blocks: bash (default) or powershell
---
```

**Invocation matrix:**

| Frontmatter                      | You can invoke | Claude can invoke | When loaded into context                                     |
| :------------------------------- | :------------- | :---------------- | :----------------------------------------------------------- |
| (default)                        | Yes            | Yes               | Description always in context, full skill loads when invoked |
| `disable-model-invocation: true` | Yes            | No                | Description not in context, full skill loads when you invoke |
| `user-invocable: false`          | No             | Yes               | Description always in context, full skill loads when invoked |

### `user-invocable: false` — three distinct cases

The flag hides a skill from the `/` menu without touching model invocation, and the toolkit reaches for it for three different reasons:

1. **Background knowledge** — the skill exists so its description sits in context and Claude can pull the body in when a task turns out to need it.
2. **Fork children** — dispatch-only skills paired with `context: fork` + `agent:` (`spec-research`, `deps-research`, `spec-review-audit`, and the four `tdd-*` children). A human never invokes them, and Claude only reaches them through their orchestrator.
3. **Menu de-listing** — a real user-facing workflow deliberately taken off the `/` menu because a deterministic probe is a better discovery path than a menu slot the user has to already know about.

`/upgrade` is the worked example of case 3, and it is the case the two rows above do not cover: it carries `user-invocable: false` while being neither a fork child nor background knowledge. There is no `context: fork` and no paired `agent:` — it runs in the main context, writes files, and produces a commit like any other workflow skill. Model invocation is deliberately preserved (it does **not** carry `disable-model-invocation: true`), so Claude can still run it when a project's bootstrap has drifted. Discovery has three routes instead of a menu entry. `/gate-check` probe #69 (`upgrade_staleness`) detects the stale bootstrap and names the remedy, so it fires without the user suspecting anything is wrong. `/setup` emits an `upgrade_available` audit row when a registry detector fires on the tree. And two opt-in close-out offers, one in `/implement` and one in `/deliver`, ask to apply the pending upgrades; both stay silent unless `close_out.upgrade_offer` is enabled in `specs/settings.yaml`.

### `allowed-tools` convention (read-only-by-design skills)

Declare `allowed-tools:` in SKILL.md frontmatter when the skill is **read-only by design** — i.e., it audits, analyzes, or summarizes without ever editing files or running shell commands. The field is a comma-separated allowlist of Claude Code tools (e.g., `Read, Glob, Grep` for an audit-only skill).

If the skill needs write or shell access (most skills do — `setup`, `implement`, `gate-check`, etc.), **omit the field** and inherit the session's full allowlist. Adding `allowed-tools:` to a write-capable skill silently strips its capabilities at runtime.

The toolkit's canonical read-only example is `skills/spec-review/SKILL.md`, which carries `allowed-tools: Read, Glob, Grep, Skill, Bash(bun run:*)` because it audits specs against the codebase without ever editing — the one shell grant is scoped to `bun run`, for the toolkit's own deterministic helpers; the other 29 skills omit the field by design.

## Skill Types in the SDD Toolkit

### 0. Setup (project onboarding)
- **Purpose**: Detect stack, generate CLAUDE.md, configure settings, create spec files
- **Invocation**: User-invoked once when setting up a project
- **Key pattern**: Reads templates from plugin directory, adapts to detected toolchain

### 0b. Brainstorm (pre-spec design session)
- **Purpose**: Socratic exploration of approaches before writing specs; gets design approval
- **Invocation**: User-invoked before spec-write, for features with open solution spaces
- **Key pattern**: One clarifying question at a time → 2–3 approaches with tradeoffs → approved design

### 0c. Spec Write (guided spec authoring)
- **Purpose**: Walk the user through filling in spec files in precedence order
- **Invocation**: User-invoked after setup (or after brainstorm), before implementation
- **Key pattern**: Interactive Q&A to extract requirements, then generates structured specs

### 1. Gate Check (deterministic quality gate)
- **Purpose**: Run typecheck + lint + test, review changed code, and report a verdict with actual output
- **Invocation**: User-invoked after completing work
- **Key pattern**: Commands are deterministic (always override LLM judgment); code review is an advisory layer that can elevate concerns but can't downgrade a failing command

### 2. Implement (end-to-end orchestrator)
- **Purpose**: Full feature lifecycle from understanding → TDD → three-stage review → handoff
- **Invocation**: User-invoked with task reference
- **Key pattern**: 4-phase pipeline (plus a Phase 5 milestone-close prompt on `/implement M<N>`) with three-stage bounded self-review loop (spec compliance → code quality → hardening)

### 3. TDD (multi-agent orchestrator)
- **Purpose**: RED → GREEN → REFACTOR → AUDIT for one FR via four forked subagents with strict context isolation per STE-225 + STE-296
- **Invocation**: User-invoked (`/dev-process-toolkit:tdd <FR-id>`) or called inline from /implement Phase 2
- **Key pattern**: One orchestrator (main context) drives four child skills with `context: fork` + `agent:` pairing — `tdd-write-test` (once per FR, batched ACs), `tdd-implement` (once per AC), `tdd-refactor` (once at end after all GREEN), `tdd-spec-review` (once at end after REFACTOR is GREEN — the AUDIT stage, agent `tdd-spec-reviewer`, read-only `Read, Grep, Glob`, emitting a `tdd-spec-review-result` fence and halting on missing ACs). Each child ends with a single fenced `tdd-result` YAML block parsed deterministically by `parseTddResultBlock` from `adapters/_shared/src/tdd_result.ts`. Bounded retries (max 2 per role per AC for semantic failures via `recordTddFailure` from `tdd_retry_state.ts`; single targeted retry for format violations). Halt path emits failure mode + retry count + last block via `formatHaltReport` from `tdd_halt_report.ts`. The retry prompt injects only raw failing-test output — no orchestrator-side analysis — to preserve the test-writer-cannot-see-implementation guarantee. Plugin-bundled subagents drop `hooks` / `mcpServers` / `permissionMode` (Claude Code strips these on the plugin path); behavior comes from the SKILL.md prompt + `tools` allowlist (`Read, Grep, Glob, Write, Edit, Bash` — no `Agent`, no Web tools). `/gate-check` probe #39 `tdd_orchestrator_integrity` covers the orchestrator plus the first three children — it asserts the four skill paths exist, children carry `context: fork`, `agent:` resolves, `user-invocable: false` on children, subagent `tools` excludes `Agent`. The fourth child, `tdd-spec-review`, has its own probe, #50.

### 4. Debug (structured debugging protocol)
- **Purpose**: Systematic investigation of failing tests or gate check failures
- **Invocation**: User-invoked or referenced from /tdd and /gate-check when failure cause is unclear
- **Key pattern**: 4-phase protocol — Root Cause → Pattern Analysis → Hypothesis Testing → Implementation; 3-fix escalation rule

### 5. Spec Review (compliance audit)
- **Purpose**: Check implementation against spec requirements
- **Invocation**: User-invoked (`/implement`'s Stage A is its own inline AC walk; it does not invoke `/spec-review`)
- **Key pattern**: Read-only analysis with traceability matrix

### 5b. Spec Archive (manual archival escape hatch)
- **Purpose**: Archive user-selected FRs (by ULID or tracker ref) or a milestone group (`M<N>`) by `git mv`-ing FR files into `specs/frs/archive/` and plan files into `specs/plan/archive/`, with a diff approval gate
- **Invocation**: User-invoked for reopens, cross-cutting FRs, aborted work, or explicit compaction; never auto-scans
- **Key pattern**: Resolve arg → present diff (git mv + frontmatter flip + releaseLock) → wait for approval → atomic commit → post-archive drift check. Reopens are a plain reverse move + status flip; no revision-suffix mechanism is needed because ULIDs are stable.

### 6. Visual Check (UI verification)
- **Purpose**: Verify web UI renders correctly in a real browser
- **Invocation**: User-invoked or within /implement (for web milestones)
- **Key pattern**: Delegates to a rubber duck MCP with Chrome tools

### 7. PR (pull request creation)
- **Purpose**: Create a well-formatted PR from current changes
- **Invocation**: User-invoked
- **Key pattern**: Analyze changes, format description, push

### 8. Simplify (code quality cleanup)
- **Purpose**: Review recently changed files for reuse, quality, and efficiency issues
- **Invocation**: User-invoked after completing a feature
- **Key pattern**: Minimal, focused fixes on changed files only — then re-gate

## String Substitutions

| Variable | Description |
|----------|-------------|
| `$ARGUMENTS` | All arguments passed after `/skill-name` |
| `$ARGUMENTS[N]` or `$N` | Specific argument by index |
| `${CLAUDE_SESSION_ID}` | Current session ID |
| `${CLAUDE_SKILL_DIR}` | Directory containing the SKILL.md |
| `${CLAUDE_PLUGIN_ROOT}` | Installed plugin root (use for bundled-helper invocation paths) |

### Invocation paths — bundled helpers

When a skill invokes a helper that ships inside the plugin (e.g. `adapters/_shared/src/…`), the invocation path MUST be prefixed with `${CLAUDE_PLUGIN_ROOT}/`, because the model's working directory is always the consumer project's root, not the plugin root. Claude Code substitutes `${CLAUDE_PLUGIN_ROOT}` at shell-exec time; it resolves to the plugin's installed location in consumer installs and to the source tree when dogfooded in-repo. Narrative references that merely name a helper (e.g. "`resolveFRArgument` from `adapters/_shared/src/resolve.ts`") may keep the bare path for readability — only `bun run <path>`, shell commands in setup docs, and hook-target paths need the variable. The `skill-path-portability.test.ts` grep-gate catches regressions.

## Dynamic Context Injection

Use `` !`command` `` to run shell commands before the skill content is sent to Claude:

```yaml
## Current git status
!`git status --short`

## Recent changes
!`git log --oneline -5`
```

## Subagent Execution

There are two ways to run work in a separate context (isolated from the parent skill's conversation history), and **this plugin ships both**:

- **Whole-skill `context: fork` + `agent:` frontmatter** — the delegation primitive of the seven fork children (`spec-research`, `deps-research`, `spec-review-audit`, and the four TDD children `tdd-write-test` / `tdd-implement` / `tdd-refactor` / `tdd-spec-review`). Reach for it when the delegated unit is a whole skill with its own paired subagent and its own hand-off contract. `/gate-check` probes #39, #50, #51 and #54 hard-fail if any of them loses the pairing.
- **Explicit `Agent`-tool invocation from inside a skill body** — mid-skill delegation, where the parent keeps control of the prompt and the return shape and continues afterwards. `/implement` Phase 3 Stage B uses it to reach `code-reviewer`.

Which to pick: if the delegated work is *the whole skill*, fork it; if it is *one step inside a skill that then keeps going*, invoke the `Agent` tool.

### Explicit `Agent`-tool invocation (reference implementation)

This is how `/implement` Phase 3 Stage B delegates to `code-reviewer`. The skill body tells Claude to invoke the `Agent` tool with a named subagent, a prompt built from runtime context, and an expected return shape that the caller parses to make a decision.

Minimal example, adapted from `skills/implement/SKILL.md` Stage B. The real Stage B template also passes the Phase 1 AC checklist as context and tells the subagent "Do NOT check spec compliance — /spec-review owns that"; those lines are stripped here for clarity but should be included verbatim when copying the pattern for a new delegation point.

```markdown
d. **Invoke `code-reviewer` via the `Agent` tool** with a prompt built from this template:

   \```
   Review the changes in this branch against the code-reviewer rubric (quality, security, patterns, stack-specific).

   Changed files (name + status):
   <paste output of: git diff --name-status <base-ref>>

   Return findings in the shape documented at the bottom of agents/code-reviewer.md.
   \```

e. **Expected return shape** — one line per criterion, `<criterion> — OK` or `<criterion> — CONCERN: file:line — <reason>`, ending with `OVERALL: OK` or `OVERALL: CONCERNS (N)`. Integrate:
   - `OVERALL: OK` → continue
   - `OVERALL: CONCERNS` → fix each concern and re-invoke
   - Subagent errors or unparseable shape → fall back to running the rubric inline
```

Why this pattern: the skill author has explicit control over the prompt and the return shape, the caller parses a deterministic format instead of free-form text, and the fallback path (run inline if delegation fails) is explicit. The delegated agent lives in `.claude/agents/<name>.md` (or `plugins/<plugin>/agents/<name>.md`) and documents its own return shape.

**Sequential multi-pass variant.** `/implement` Phase 3 Stage B uses this primitive twice in a row (Pass 1 — Spec Compliance, Pass 2 — Code Quality) with two different prompts against the same subagent, a fail-fast rule between them, and a literal skipped-pass reporting line when Pass 1 finds critical findings. See `skills/implement/SKILL.md` § Stage B for the full template and `agents/code-reviewer.md` § Pass-Specific Return Contracts for the two prompt shapes. When you need different scrutiny levels on the same diff, the multi-pass variant lets you order them deterministically (cheapest gate first) instead of conflating them into one prompt.

### Whole-skill `context: fork` (the fork-child primitive)

Add `context: fork` to the skill frontmatter to run the whole skill in a forked context:

```yaml
---
context: fork
agent: Explore    # Built-in: Explore, Plan, general-purpose, or a custom name from .claude/agents/
---
```

A plugin skill must prefix its plugin's agent name: `agent: <plugin>:<agent>`, where `<agent>` is the file stem under the plugin's `agents/`. The harness does not match a short name to a plugin agent, so a fork naming its agent by the short name alone (`spec-reviewer`) silently runs as `general-purpose` with every tool, read-only auditors included. This plugin's audit fork therefore declares:

```yaml
---
context: fork
agent: dev-process-toolkit:spec-reviewer
---
```

Seven shipped skills carry this frontmatter, so the failure modes and prompt-passing ergonomics are road-tested here rather than hypothetical. Each pairs `context: fork` with an `agent:` naming its own subagent, carries `user-invocable: false` so it stays off the slash menu, and returns a single fenced result block its orchestrator parses — `tdd-result` (the three action forks), `tdd-spec-review-result`, `spec-review-result`, `spec-research-result` and `deps-research-result`. The pairing is enforced: `/gate-check` probe #39 (`tdd_orchestrator_integrity`) hard-fails if a TDD child loses it, and probes #50, #51 and #54 cover the audit fork and the two research forks.

Two skills carry `user-invocable: false` WITHOUT being fork children — `/upgrade` and `setup-template`. They are dispatched by name (by `/gate-check` probe #69's remedy and by `/setup --template`), not forked, so do not read the frontmatter flag as a fork marker on its own.

## Agents vs Skills

| Aspect | Skills | Agents |
|--------|--------|--------|
| Location | `.claude/skills/` | `.claude/agents/` |
| Invocation | `/name` or auto | Spawned by Claude via Agent tool |
| Context | Inline or forked | Always separate |
| Purpose | Task instructions | Specialist personas |
| User-facing | Yes (slash command) | No (Claude decides) |
| Tool restriction field | `allowed-tools` | `tools` (also `disallowedTools`) |
| Optional fields | `model`, `context`, `agent`, `hooks` | `model`, `color`, `maxTurns`, `permissionMode`, `skills`, `mcpServers`, `hooks`, `memory`, `background`, `isolation` |

See the official docs for the full list of agent fields: https://code.claude.com/docs/en/sub-agents

## Bare-vs-qualified skill references

Across this plugin's docs and SKILL.md prose, the convention is:

- **Prose / cross-references** use the bare skill name: `/implement`, `/gate-check`, `/spec-archive`. This keeps sentences readable and matches how the skills are spoken about internally.
- **Literal user-invocation examples** use the plugin-qualified form: `/dev-process-toolkit:implement`, `/dev-process-toolkit:gate-check`. This is what the end user actually types in a consumer install where the plugin is namespaced.

The README's "Commands" table and the `/setup` output use the qualified form (that's the literal command the reader will type); everything else — SKILL.md prose cross-references, docs narrative, CHANGELOG entries — uses the bare form. A bare reference inside a `code fence` that documents what the user types is the one place to spot-check before shipping; bare-in-prose and qualified-in-fence is the target pattern.

## Auto-approve marker for `claude -p` parent → child handoff

When a parent skill spawns a child skill via `claude -p` (e.g., `/smoke-test` Phase 2 spawning `/setup`/`/spec-write`/`/implement`, or `/conformance-loop` Phase A/B spawning `/smoke-test` and the fixers), and the child carries an operator-approval gate, the parent injects the canonical marker line `<dpt:auto-approve>v1</dpt:auto-approve>` into the heredoc body it pipes to the child's stdin. The child detects the marker by literal string match on its own line — no `<system-reminder>` introspection, no `claude -p` non-interactive inference. Marker present ⇒ default-apply `y` at every gate; marker absent ⇒ gate fires interactively (the child halts at the prompt under `-p` because there is no human present).

The marker is the single deterministic mechanism for parent → child auto-approval handoff under `claude -p`. STE-213 (M55) and STE-220 (M56) shipped the same carve-out as instructional SKILL.md prose telling the LLM to detect `Auto Mode Active` in `<system-reminder>` blocks; both attempts falsified end-to-end across four smoke runs because the LLM reading detection prose is the same LLM deciding whether to apply it. STE-226 (M59) replaces the prose-only contract with this byte-checkable marker.

Read-side enforcement: `/gate-check` probe #38 `auto-approve-marker-in-canonical-spawns` globs every SKILL.md and hard-fails on any prompt-bearing `claude -p` heredoc spawn fence missing the marker. Full pattern documentation: `docs/patterns.md` § Pattern 27 — Auto-approve marker for parent → child handoff under `claude -p`.

## Best Practices

1. **Keep SKILL.md under 362 lines** (NFR-1, enforced per skill by `tests/skill-nfr-1-length.test.ts`) — move reference material to `docs/<skill-name>-reference.md`, the overflow home nine of these docs already are
2. **Reserve `disable-model-invocation: true` for bootstrap skills** — use it on skills that rewrite project scaffolding (e.g., `/setup`) where a subagent re-running the skill mid-flight would clobber the working tree. Do **not** use it on composable skills like `/implement` or `/pr`; the flag blocks agent-team subagents from invoking them via the `Skill` tool, forcing the leaky workaround of reading `SKILL.md` body manually.
3. **Use `allowed-tools`** to restrict what Claude can do (e.g., read-only for review skills)
4. **Reference supporting files** so Claude knows when to load them
5. **Include clear phase structure** — skills with phases are easier for Claude to follow
6. **Make decisions deterministic** — binary ACs, gate checks, bounded loops
7. **Inject the auto-approve marker when spawning prompt-bearing children under `claude -p`** — see § Auto-approve marker above; without it, every `/spec-write` / `/implement` child halts at its first gate.

## References

- **Skills**: https://code.claude.com/docs/en/skills
- **Sub-agents**: https://code.claude.com/docs/en/sub-agents
- **Hooks**: https://code.claude.com/docs/en/hooks
- **Settings**: https://code.claude.com/docs/en/settings
