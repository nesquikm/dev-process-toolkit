# Toolkit Workflow Map

> **Companion to the README diagram.** The `## Workflow` flowchart in `README.md` is a deliberately minimal lifecycle map (four phases, skills as nodes, no inter-skill edges — per FR STE-130/M34). This doc is the mechanics view it intentionally leaves out: the **loops**, **evals/gates**, **researcher forks**, and **artifact-write points**. It is layered — a slim lifecycle diagram first, then one detail diagram per loop-bearing phase, then two reference tables.

## 1. Lifecycle at a glance

The four phases run left-to-right; cross-cutting evals and the tracker thread through Build and Ship.

```mermaid
flowchart LR
    classDef spine fill:#e1f5e1,stroke:#2e7d32,stroke-width:3px,color:#000
    classDef xcut fill:#fce4ec,stroke:#c2185b,stroke-width:2px,color:#000
    classDef trk fill:#ede7f6,stroke:#6a1b9a,stroke-width:2px,color:#000

    S["SETUP<br/>/setup"]:::spine
    P["PLAN<br/>/brainstorm · /spec-write · /deps · /best-practices<br/>+ spec-research / deps-research forks"]:::spine
    B["BUILD<br/>/implement → /tdd<br/>RED→GREEN→REFACTOR→AUDIT + self-review"]:::spine
    SH["SHIP<br/>/docs · /ship-milestone · /spec-archive · /pr"]:::spine

    GC["evals: /gate-check · /spec-review · /debug · /simplify"]:::xcut
    TR["tracker: Linear / Jira / LocalProvider"]:::trk

    S --> P --> B --> SH
    GC -.->|"guards"| B
    GC -.->|"guards"| SH
    TR -.->|"create / upsert"| P
    TR -.->|"claim / release"| B
    TR -.->|"release / archive"| SH
```

## 2. Plan + Research (detail)

`/brainstorm` and `/spec-write` each fork a read-only researcher (`spec-research`, and `deps-research` when `specs/deps.yaml` is non-empty) for topic-aware retrieval before any artifact is written. The milestone-identity guard and the auto-approve marker gate guard the write — key-derived ids on every mode: the minted milestone identifier on Linear, the Epic key on Jira, a locally minted ULID tail in `mode: none`.

```mermaid
flowchart TD
    classDef skill fill:#e1f5e1,stroke:#2e7d32,stroke-width:2px,color:#000
    classDef fork fill:#e3f2fd,stroke:#1565c0,stroke-width:2px,color:#000
    classDef gate fill:#fff8e1,stroke:#f9a825,stroke-width:2px,color:#000
    classDef artifact fill:#f0f0f0,stroke:#888,stroke-width:1px,color:#333
    classDef tracker fill:#ede7f6,stroke:#6a1b9a,stroke-width:2px,color:#000

    brainstorm["/brainstorm — Socratic design"]:::skill
    gDesign{"design-approval gate"}:::gate
    specwrite["/spec-write — FRs + plan"]:::skill
    deps["/deps — manifest surface"]:::skill
    bestp["/best-practices — manifest surface"]:::skill
    fSpecR["spec-research FORK → spec-researcher (haiku)"]:::fork
    fDepsR["deps-research FORK → deps-researcher (haiku)"]:::fork
    gMs{"milestone identity: key-derived (linear, jira, none) (NFR-10)"}:::gate
    gMarker{"FR-draft + auto-approve marker gate"}:::gate

    aFrs[("specs/frs/(id).md")]:::artifact
    aPlan[("specs/plan/M(N).md")]:::artifact
    aDeps[("specs/deps.yaml")]:::artifact
    aBestP[("specs/best-practices.yaml")]:::artifact
    aCross[("requirements / technical / testing")]:::artifact
    trk[("Tracker — create / upsert, no claim")]:::tracker

    brainstorm --> gDesign -->|"approved"| specwrite
    brainstorm -.->|"fork on problem"| fSpecR
    specwrite -.->|"fork on FR title"| fSpecR
    specwrite -.->|"if deps.yaml non-empty"| fDepsR
    fSpecR -.->|"reads active + archive FRs"| aFrs
    fDepsR -.->|"reads manifest + sibling docs"| aDeps
    specwrite --> gMs --> gMarker
    gMarker -->|"create"| aFrs
    gMarker -->|"merge row"| aPlan
    gMarker -->|"merge cross-cutting"| aCross
    specwrite -->|"create / upsert"| trk
    deps -->|"merge"| aDeps
    bestp -->|"merge"| aBestP
```

## 3. Build — the TDD loop (detail)

`/implement` invokes the `/tdd` orchestrator inline, once per FR. `/tdd` stays in the main context and drives four forked subagents through RED → GREEN → REFACTOR → AUDIT. Every stage re-runs the gate command as a deterministic eval; failures route to a bounded semantic retry (≤2 per role per AC), and exhausting the budget halts deterministically.

```mermaid
flowchart TD
    classDef skill fill:#e1f5e1,stroke:#2e7d32,stroke-width:2px,color:#000
    classDef fork fill:#e3f2fd,stroke:#1565c0,stroke-width:2px,color:#000
    classDef eval fill:#fce4ec,stroke:#c2185b,stroke-width:2px,color:#000
    classDef halt fill:#ffebee,stroke:#c62828,stroke-width:2px,color:#000

    tdd["/tdd orchestrator (main context, per FR)"]:::skill
    fWrite["tdd-write-test FORK — RED (1x/FR)"]:::fork
    fImpl["tdd-implement FORK — GREEN (1x/AC)"]:::fork
    fRefac["tdd-refactor FORK — REFACTOR (1x)"]:::fork
    fAudit["tdd-spec-review FORK — AUDIT (1x)"]:::fork
    gRed{"RED gate<br/>fails for the right reason?"}:::eval
    gGreen{"GREEN gate<br/>all ACs pass?"}:::eval
    gRefac{"still GREEN after refactor?"}:::eval
    gAudit{"missing ACs = 0?"}:::eval
    halt["deterministic HALT<br/>exit non-zero, pause for operator"]:::halt
    done["FR done → back to /implement"]:::skill

    tdd --> fWrite --> gRed
    gRed -->|"true RED"| fImpl --> gGreen
    gGreen -->|"all GREEN"| fRefac --> gRefac
    gRefac -->|"still GREEN"| fAudit --> gAudit
    gAudit -->|"yes"| done
    gRed -.->|"false RED · mode A · ≤2"| fWrite
    gGreen -.->|"red on re-run · mode B/E · ≤2"| fImpl
    gRefac -.->|"broke tests · mode C · ≤2"| fRefac
    gAudit -.->|"missing AC · re-enter RED/GREEN · cap 1"| fWrite
    gRed -.->|"budget out"| halt
    gGreen -.->|"budget out"| halt
    gRefac -.->|"budget out"| halt
    gAudit -.->|"2nd miss"| halt
```

## 4. Build — gate + self-review loop (detail)

After the FR is GREEN, `/implement` runs the Phase 2 gate-check (deterministic kill switch) then a three-stage self-review bounded to **max 2 rounds**. A failing gate with an unclear cause routes into `/debug` (3-Fix Rule). Round-2 issues — or an exhausted debug budget — escalate to the human (Core Principle 3).

The loop is not advisory at its exit. Bundled hooks refuse the `git commit` itself, at the harness, before the Bash call runs:

- `pre-commit-gate-check` blocks a `git commit` Bash call unless `/dev-process-toolkit:gate-check` ran as a Skill tool_use in this session and left its receipt in the checkout being committed to.
- `pre-commit-tdd-orchestrator` blocks a `git commit` whose staged set carries an FR file under `specs/frs/` — or any file the stack calls a test — unless `/dev-process-toolkit:tdd` ran as a Skill tool_use in this session and left its receipt in the checkout being committed to, or a red-before proof reading `dpt-red-before-proof: repo=<checkout root> <paths>` names that repository and covers every staged path that raised the requirement. An all-spec staged set is carved out and passes; a source file on its own never fires it.

Three more recorded lines cover the cases a `/tdd` run or a red-before line cannot: `dpt-wiring-change:` for a test edit that changes no test, `dpt-test-retired:` for a test retired with no replacement of its own, and `dpt-mutation-proof:` for a strengthened test that guards unchanged code. A red-before line never covers a deleted test, since that claim was never true; a deletion needs the retired line. Each line is graded against the checkout being committed to, and the full rules are in [`docs/honored-contracts.md`](honored-contracts.md).

Both exit 2, so the tool call never happens, and both read the CURRENT session's transcript: running the equivalent commands by hand does not satisfy them. The evidence is two things, not one — the Skill call plus the gate's receipt in the repository being committed to or PR'd — and it is demanded in every toolkit-managed checkout, shared tracker container or not. The transcript says the gate ran somewhere in this session; the receipt says which checkout, and one gate run vouches for one of them, so gating repository A clears no commit into repository B. A commit whose staged changes only archive specs passes `pre-commit-gate-check` with no fresh gate run — the archive-only pass. Full manual, including what counts as archive-only: [`docs/hooks-reference.md`](hooks-reference.md).

```mermaid
flowchart TD
    classDef eval fill:#fce4ec,stroke:#c2185b,stroke-width:2px,color:#000
    classDef fork fill:#e3f2fd,stroke:#1565c0,stroke-width:2px,color:#000
    classDef gate fill:#fff8e1,stroke:#f9a825,stroke-width:2px,color:#000
    classDef skill fill:#e1f5e1,stroke:#2e7d32,stroke-width:2px,color:#000
    classDef esc fill:#ffebee,stroke:#c62828,stroke-width:2px,color:#000

    gate{"Phase 2 gate-check (kill switch)<br/>typecheck + lint + tests + 91 probes"}:::eval
    debug["/debug — root-cause loop"]:::skill
    stageA{"Stage A — spec compliance (in-process)"}:::eval
    stageB["Stage B — code-reviewer subagent (Agent call, not a context fork)<br/>Pass 1 spec → Pass 2 quality (fail-fast)"]:::fork
    stageC{"Stage C — hardening (round 1 only)"}:::eval
    decide{"decision matrix"}:::gate
    pass["PASSED / WITH NOTES → commit-approval (step 15)"]:::skill
    esc["escalate to HUMAN"]:::esc

    gate -->|"pass"| stageA --> stageB --> stageC --> decide
    gate -.->|"fail · cause unclear"| debug
    debug -.->|"≤3 fixes · re-run gate"| gate
    debug -.->|"3-Fix Rule exhausted"| esc
    decide -->|"clean"| pass
    decide -.->|"round-1 issues · fix · re-gate fresh"| stageA
    decide -.->|"round-2 issues"| esc
```

## 5. Ship + artifact lifecycle (detail)

`/docs --quick` stages one fragment per FR during Build. `/ship-milestone` runs preflight, invokes `/docs --commit` and then `/docs --full` to fold the staged fragments into the canonical tree and regenerate it, bumps every file the host's `## Release Files` block lists, and lands one human-approved commit (no push). `/spec-archive` is the manual archive escape hatch; `/pr` opens the pull request.

The PR has a hook of its own: `pre-pr-spec-review` refuses a pull-request creation unless `/dev-process-toolkit:spec-review` ran as a Skill tool_use in this session. It reads the command through the same shell recogniser the commit gates use rather than matching a prefix, so `gh pr create` and gh's `pr new` alias are **recognised** behind a `cd`, a subshell, a `&&` chain, `env`, `command`, a nested `bash -c` or a `$(…)` substitution, while `gh pr list`, `gh api …/pulls`, `hub pull-request` and a `--help` run create nothing and are out of scope. It exits 2 like the commit-side pair, and it grades this session's transcript plus the review's receipt for the checkout the request **is opened from** — a review done by hand, in an earlier session, or in a sibling checkout does not clear it. A request that names a repository no remote of that checkout matches is refused even with the evidence in hand; one whose target cannot be placed at all is opened with a `Reminder:`. A request whose branch changes only archive specs passes with no fresh spec review — the archive-only pass. See [`docs/hooks-reference.md`](hooks-reference.md) for what counts as archive-only.

Tracker writes have one too: `pre-tracker-write-gate` blocks shared-container tracker writes that skipped the deciding commands — a create with no matching receipt for this session, or a write on a ticket this repository does not own — and writes from a toolkit older than the declared `min_dpt_version` floor. It fires only where the repository's CLAUDE.md declares its tracker container as shared; where nothing is declared it is silent. It demands receipts, not a Skill tool_use, and exits 2 like the rest. See [`docs/hooks-reference.md`](hooks-reference.md).

```mermaid
flowchart TD
    classDef skill fill:#e1f5e1,stroke:#2e7d32,stroke-width:2px,color:#000
    classDef gate fill:#fff8e1,stroke:#f9a825,stroke-width:2px,color:#000
    classDef artifact fill:#f0f0f0,stroke:#888,stroke-width:1px,color:#333
    classDef tracker fill:#ede7f6,stroke:#6a1b9a,stroke-width:2px,color:#000

    docsq["/docs --quick<br/>(per FR during BUILD)"]:::skill
    aPending[("docs/.pending/(fr-id).md")]:::artifact
    ship["/ship-milestone"]:::skill
    gShip{"preflight<br/>no unshipped FR · clean tree · tests green"}:::gate
    docscf["/docs --commit then --full<br/>(invoked by ship)"]:::skill
    aTree[("docs/ canonical tree")]:::artifact
    aRel[("Release Files entries<br/>e.g. plugin.json · CHANGELOG · README 'Latest:'")]:::artifact
    gDiff{"unified-diff approval (y/N)"}:::gate
    commit["release commit on release/vX.Y.Z<br/>(no push — user action)"]:::skill

    archive["/spec-archive — manual"]:::skill
    aArch[("specs/frs/archive · specs/plan/archive")]:::artifact
    pr["/pr"]:::skill
    trk[("Tracker — release → Done / in_review")]:::tracker

    docsq -->|"stage fragment"| aPending
    ship --> gShip -->|"pass"| docscf
    aPending -.->|"merged"| docscf
    docscf -->|"merge + regenerate (atomic)"| aTree
    ship -->|"bump Release Files"| aRel
    aTree --> gDiff
    aRel --> gDiff
    gDiff -->|"approved"| commit
    archive -->|"git mv + status flip"| aArch
    archive -->|"release"| trk
    pr -->|"transition in_review (skipped if done / no review lane) + PR url"| trk
```

## 6. Deliver — pipeline orchestration (detail)

`/deliver` chains the four phases above end-to-end: Phases 1–2 run **inline** in the invoking session, then one spawned worker per milestone carries Build and Ship serially. Its argument is classified first (`classifyDeliverArgument(...)`), because the kind decides the unit of work — a feature request starts at `/brainstorm`, a **milestone identity** delivers that milestone, and an **FR identity** delivers **that one FR**. An identity that already names a plan on disk is *resumed*: `classifyResume(...)` reads the state off disk and picks the entry point, never the eye.

**An FR identity is FR-scoped.** Its milestone is resolved from the FR's `milestone:` frontmatter and carried through the run, so every milestone-scoped step still knows which milestone it is acting on — but the milestone is **not the unit of work**, and an FR argument is never widened into a sweep of its siblings. `resumeChain(...)` builds the chain and `lastActiveFr` picks the branch:

- **Other active FRs are still bound to the milestone** ⇒ the chain is `/implement <FR-id>` then `/pr`. It stops at the PR: the milestone is not finished, so the ship ceremony belongs to the run that closes it.
- **This FR is the last active FR bound to its milestone** ⇒ the chain auto-extends to `/implement <FR-id>` → `/spec-archive M<N>` → `/ship-milestone M<N>` → `/pr`. `/spec-archive` is an explicit step and runs strictly before `/ship-milestone`, because a single-FR `/implement` run leaves the FR at `status: active` and archives nothing.

Either chain is rendered in full at the confirm gate — before any worker is spawned and before any tracker claim — so aborting there changes nothing on disk or on the tracker.

```mermaid
flowchart TD
    classDef skill fill:#e1f5e1,stroke:#2e7d32,stroke-width:2px,color:#000
    classDef gate fill:#fff8e1,stroke:#f9a825,stroke-width:2px,color:#000
    classDef fork fill:#e3f2fd,stroke:#1565c0,stroke-width:2px,color:#000
    classDef halt fill:#ffebee,stroke:#c62828,stroke-width:2px,color:#000

    deliver["/deliver — pipeline orchestrator"]:::skill
    gArg{"classifyDeliverArgument — request | milestone id | FR id"}:::gate
    inline["Phases 1-2 inline: /brainstorm → /spec-write"]:::skill
    gResume{"classifyResume — state on disk"}:::gate
    gLast{"lastActiveFr — is this the last active FR?"}:::gate
    chainStop["/implement (FR-id) → /pr<br/>stops at the PR"]:::skill
    chainExt["/implement (FR-id) → /spec-archive M(N)<br/>→ /ship-milestone M(N) → /pr"]:::skill
    gConfirm{"confirm / edit / abort<br/>chain rendered before any spawn or claim"}:::gate
    worker["spawned worker — one milestone, whole chain"]:::fork
    refuse["NFR-10 refusal — shipped / parked / no plan on disk"]:::halt

    deliver --> gArg
    gArg -->|"feature request"| inline --> gConfirm
    gArg -->|"milestone identity"| gResume
    gArg -->|"FR identity"| gResume
    gResume -->|"milestone-scoped state"| gConfirm
    gResume -->|"FR-scoped resume"| gLast
    gResume -.->|"shipped · parked · unknown"| refuse
    gLast -->|"other active FRs remain"| chainStop --> gConfirm
    gLast -->|"last active FR"| chainExt --> gConfirm
    gConfirm -->|"confirm / edit"| worker
    gConfirm -.->|"abort — zero side effects"| deliver
```

## Loops & evals reference

| Loop / Eval | Where | Bound | On-fail |
|---|---|---|---|
| Socratic clarification (loop) | /brainstorm Step 1 | one Q/turn until clear (~2-4 Qs) | no retry budget; halts at design-approval gate |
| Design-approval gate (det.) | /brainstorm Step 3 | one explicit human approval | no spec writing until approved |
| Socratic spec interview (loop) | /spec-write sections 1-6 | one AskUserQuestion per section | converges to draft + commit gates |
| FR-draft approval gate (det.) | /spec-write step 4 | human approves Summary + Requirement + Acceptance Criteria; Technical Design + Testing are gate- and audit-verified | no save until approved |
| Consistency cross-check (loop) | /spec-write Step 5 | one row per cross-spec inconsistency | fix-now per-change approval, else "still pending" |
| Per-AC bidirectional diff/resolve | /spec-write 0.5 + /implement 0.3 | one prompt per non-identical AC | per-AC cancel aborts save, zero mutation |
| Tracker-create idempotency backoff | /spec-write upsert on 504/reset | 3 JQL probes, 1s+2s+4s | all miss → fresh create + uncertain row |
| Researcher line-cap truncation | spec/deps-researcher emit | <=25 lines | over-cap refused by probe #41 |
| spec_research_result_shape #41 | gate-check + parent | banner + 3 sections + <=25 lines + single fence | drop seed, emit shape_violation |
| spec_write_first_turn_drift_scan | gate-check vs SKILL.md | first non-tty call = AskUserQuestion or refusal | drift → GATE FAILED |
| Auto-approve marker byte-grep | /spec-write, /deps | PRESENT→default y; ABSENT+non-tty→refuse | sole decider, no inference |
| resolveMilestoneIdentity dispatch | /spec-write plan alloc, **all three modes** | one call routes by mode; `mode: none` cannot return `M<N>` | unknown mode → throw, never a sequential fallback |
| └ Key-derived milestone id | dispatcher's **all three** branches | milestone identifier → `M_<6-hex>`; Epic key → `M_<epic-key>`; minted ULID tail → `M_<short-ULID>` | collision-free by construction; allocator bypassed on every branch |
| nextFreeMilestoneNumber explicit-`M<N>` check | its own CLI front door, off the dispatcher | max(active∪archived∪changelog∪tracker∪branches)+1 | hand-typed token collides → NFR-10 refusal; under `mode: jira` / `mode: linear` any typed token is a tracker-mode refusal (NFR-10) whose Remedy names the decision front door `resolve_milestone_identity.ts` |
| Post-write FR self-checks | /spec-write | frontmatter / guessed-id / short-ULID scans | shape error / placeholder → halt |
| Risk scan (llm-review) | /spec-write Step 6 | per high-severity risk | resolve or accept before hand-off |
| Deps Socratic mgmt flows | /deps add/edit/delete/sync | one prompt per step | DepsManifestShapeError (NFR-10) |
| Pre-flight branch isolation | /implement pre-flight | worktree vs current branch | partial-failure → cherry-pick/continue/discard |
| Tracker-availability pre-flight | /implement 0.a | zero tracker MCP tools | NFR-10 refuse OR `--code-only` degraded |
| needs_technical_review refusal | /implement 0.b' | per FR / whole milestone | hard NFR-10 refuse, zero side effects |
| Claim verification 0.d | /implement (both modes) | tracker: re-fetch in_progress AND assignee==me; mode:none: lock file AND claim commit | mismatch/missing → refuse Phase 2, go back and run 0.c |
| Baseline health gate | /implement Phase 1 step 4 | run gate before any code | broken → fix first |
| Phase 2 gate / kill switch | /implement step 11 | typecheck+lint+tests | fail → /debug; overrides all judgment |
| Spec-deviation classify (audit) | /implement step 9 | per deviation; always backfill spec+test | accumulates toward Spec Breakout |
| Spec Breakout threshold | /implement step 9 | >=3 contradicts/infeasible | STOP, emit report, recommend rewrite |
| TDD per-AC GREEN dispatch | /tdd GREEN | N forks for N ACs | each AC its own retry budget |
| TDD semantic retry | /tdd modes A/B/C/E | max 2 per role per AC | 2nd fail → halt report, exit non-zero |
| TDD format-violation retry | /tdd result parse | single targeted re-emit (mode D) | 2nd → halt |
| TDD audit-fix loop | /tdd AUDIT → RED/GREEN | 1 audit round (cap=1) | 2nd miss → halt w/ list |
| RED/GREEN/REFACTOR gates | /tdd re-runs command | RED→GREEN→still-GREEN | false-RED→A; RED-rerun→B/E; broken→C; GREEN under two planted bugs→not-load-bearing |
| AUDIT spec-trace (audit) | tdd-spec-reviewer (sonnet) | gate = missing_acs==0 | one bounded retry then halt |
| Phase 3 self-review loop | /implement Stage A→B→C | max 2 rounds (Stage C round 1 only) | round-2 → escalate to human |
| Stage B per-pass re-invoke | /implement Stage B Pass1/2 | round 1 re-invoke failing pass | Pass1 critical → fail-fast skip Pass2 |
| Phase 3 decision matrix | /implement | PASSED/WITH NOTES → exit; else loop | re-run full gate fresh, cite numbers |
| Commit-approval gate | /implement step 15 | one explicit human OK | reject → abort, lock stays |
| commit-msg CC hook | git hook | CC v1.0.0 subject <=72 | non-conforming → hard block |
| Post-release verification 4d | /implement Release | assert status==done (+updatedAt advanced) | mismatch → NFR-10 |
| Per-FR milestone iteration | /implement M(N) | N = active FR count | any FR fail → partial success |
| Gate commands | /gate-check | any fail ⇒ GATE FAILED | kill switch; no LLM downgrade |
| 91 conformance probes (NFR-15) | /gate-check | error⇒FAIL, warn⇒NOTES | file:line — reason |
| Inline code review (5-criterion) | /gate-check | critical CONCERN⇒FAIL | cannot downgrade failing command |
| Drift check (audit) | /gate-check | implemented/not-found/no-AC | never FAILED; WITH NOTES |
| spec-review missing-AC halt | spec-reviewer → orchestrator | one bounded retry | >=1 Missing ⇒ halt |
| debug 3-Fix Rule | /debug Phase 3/4 | max 3 fixes | after 3 → question architecture, escalate |
| debug hypothesis testing | /debug Phase 3 | one change at a time, re-gate | revert failed fix (no stacking) |
| visual-check UI verification | /visual-check | pass/fail checklist | advisory only |
| DocsConfig gate | /docs (all flags) | >=1 of user_facing/packages true | both-false → refuse |
| Flag mutex | /docs | exactly one of quick/commit/full | 2+ → refuse NFR-10 |
| Nav-contract probe | /docs --commit | runNavContractProbe ok | false → refuse, fragments preserved |
| Quick verbatim validator (NFR-22) | /docs --quick | 1 retry strict re-quote | 2nd → write w/ HTML warning |
| Signature validator | /docs --full/--commit packages | 1 retry strictened | 2nd → fail NFR-10, no writes |
| Docs human approval | /docs --commit/--full | y/yes | else no writes |
| Ship preflight | /ship-milestone | unshipped FR / dirty / tests red | refuse; remedy /spec-archive or /implement |
| Ship unified-diff approval | /ship-milestone | one y/yes | else exit0 no commit |
| requireCommittableBranch (STE-228) | ship/archive/setup/spec-write/deps/best-practices/upgrade | created/edited→checkout -b | declined → git reset rollback |
| Archive diff-preview approval | /spec-archive | explicit y | reject → restart step 0a |
| Archive drift Pass A/B | /spec-archive (post-commit) | high/medium rows | advisory only, never blocks |
| /setup Socratic prompt loop | /setup 7b-7e, 7g | one Q/turn, 5 fixed sites | requires-input → RequiresInputRefusedError |
| bun prereq / MCP live test / 8a audit | /setup | bun>=1.2 · live call · audit | NFR-10 hard-stop / stay mode:none |
| Provider no-op guard | claimLock/releaseLock | one post-write re-fetch | updatedAt not advanced → TrackerWriteNoOpError |
| /deliver argument + resume classify | /deliver pre-Phase-1 | one classifier call each; six resume states | no plan on disk / shipped / parked → NFR-10 refuse |
| /deliver chain confirm gate | /deliver before any spawn or claim | one confirm / edit / abort | abort → zero side effects |
| Blocking hooks (gate-check / spec-review / tdd) | harness PreToolUse (exit 2) | required Skill tool_use in transcript | absent → exit2 block |

## Artifact write-points reference

| Artifact | Written by | Mode | Phase |
|---|---|---|---|
| CLAUDE.md · settings.json · .mcp.json · commit-msg hook · tracker-config.yaml | /setup | create / merge / copy | Setup |
| specs/requirements.md · technical-spec.md · testing-spec.md | /setup | create (scaffold) | Setup |
| specs/plan/M1.md (tracker mode) or specs/plan/M_<tail>.md (mode: none) + stubs | /setup step 8 | create | Setup |
| specs/frs/(id).md | /spec-write | create | Plan |
| specs/plan/M(N).md | /spec-write | merge (row) | Plan |
| requirements / technical / testing spec (cross-cutting only) | /spec-write | merge | Plan |
| specs/deps.yaml | /deps | merge (add/edit/delete/sync; may git clone) | Plan |
| tracker ticket | /spec-write (Provider.sync → upsert) | create / upsert — no claim | Plan |
| project milestone / milestone-(M) label | /spec-write | merge (bind) | Plan |
| tests/*.test.* | tdd-test-writer (RED fork) | create | Build (TDD) |
| src/* | tdd-implementer / tdd-refactorer | create / merge | Build (TDD) |
| specs/frs/(id).md (## Acceptance Criteria) | /implement (AC sync 0.3) | merge | Build (Phase 1) |
| requirements.md (backfill + traceability + link rewrite) | /implement | merge | Build (Phase 2/4) |
| technical-spec.md / testing-spec.md (backfill + tree-leaf deletes) | /implement | merge | Build (Phase 2/4) |
| specs/plan/M(N).md (AC checkbox flips) | /implement Phase 4c | stage | Build (Phase 4) |
| docs/.pending/(fr-id).md (+ .signatures.json) | /docs --quick | stage | Build (Phase 4b) |
| .dpt/locks/(id) | /implement LocalProvider | create on claim / delete on release | Build |
| tracker ticket | /implement (claim → In Progress; release → Done) | claim / release | Build (Phase 1/4d) |
| tracker AC checkbox | /gate-check (push_ac_toggle on PASSED) | toggle | Build (eval) |
| changed source files | /gate-check --fix · /simplify · /debug | edit | Build (eval) |
| specs/frs/archive/* | /implement Phase 4 / /spec-archive | archive (git mv + flip + archived_at) | Build / Ship |
| specs/plan/archive/M(N).md | /implement Phase 4 / /spec-archive | archive (git mv + flip) | Build / Ship |
| CHANGELOG.md (traceability links) | /implement (rewriteArchiveLinks) | merge (link rewrite) | Build (Phase 4) |
| docs/ canonical tree | /docs --commit / --full | merge / regenerate (atomic) | Ship |
| docs/.pending/*.md | /docs --commit/--full | delete-on-apply | Ship |
| plugin.json (version) | /ship-milestone | bump | Ship |
| marketplace.json (plugins[0].version) | /ship-milestone | bump | Ship |
| CHANGELOG.md (## [X.Y.Z] section) | /ship-milestone | bump | Ship |
| README.md ("Latest:" line) | /ship-milestone | bump (regex, optional) | Ship |
| any other `## Release Files` entry (this repo: specs/requirements.md) | /ship-milestone | bump (per its `kind`) | Ship |
| release commit (no push) | /ship-milestone | commit | Ship |
| tracker ticket (in_review when the move goes forward, else a reported skip; + PR URL) | /pr | tracker (best-effort) | Ship |

---

**Provenance.** Synthesized from the `skills/`, `agents/`, and `docs/` sources on 2026-06-29. The only pre-existing mermaid diagram is the lifecycle map in `README.md` (`## Workflow`); this doc is the detail view it omits. Keep both in sync when the skill surface changes.
