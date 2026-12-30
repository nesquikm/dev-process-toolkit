# Retro Reference

Overflow for `skills/retro/SKILL.md`. The front door is `adapters/_shared/src/retro.ts`; the rules are `adapters/_shared/src/retro_rules.ts`; the report schema is `adapters/_shared/src/retro_report.ts`.

## Switch

`retro.enabled` in `specs/settings.yaml` (boolean, default false) decides only whether the close-out offer runs. Invoking `/retro` by hand always runs and writes its one report either way.

## Dispositions

Every rule maps to exactly one of `tripped`, `clear`, or `skipped: input not observable` with a reason naming the missing input. A rule never reports `clear` from absent data. A scope that resolves to no session skips every rule with reason `scope resolves to no session`.

## v1 rules

| id | source | trips when |
|---|---|---|
| `slow_gate_run` | timeline | one gate run's `wall_ms` exceeds its subject's bound (gate-check 900000 ms, spec-review 1200000 ms, tdd 3600000 ms) |
| `gate_rerun_unchanged_key` | timeline | at least 1 passing rerun on an unchanged, stable key |
| `zero_yield_round` | timeline | at least 2 implement or refactor rounds that changed no file |
| `cost_per_changed_line` | token_ledger, capture_ledger | parent-visible output tokens per changed line exceed 500 |

Thresholds are constants in code, never settings knobs.

**Rounds are claims.** For `zero_yield_round`, the round record is the round's claim, not a measured diff: a `tdd-write-test`, `tdd-implement` or `tdd-refactor` round whose result parses as a `tdd-result` block records `tree_changed` from whether its `files:` list is empty, with `tree_disposition: "claimed"`, and every other round reads `tree_changed: null` with `tree_disposition: "not-observable"`. The reason is that forked rounds run in the background on the shared working tree, never commit, and are folded from the transcript at session end, so a measured per-round diff would need a tree snapshot at both edges of each fork, which nothing takes.

## Report

One file, `.dpt/ledger/retro/<scope-slug>-<UTC yyyymmddThhmmssZ>.json`, schema `dpt-retro/1`. Sessions appear only as `s<N>` aliases with a 16-hex digest; the report holds no absolute path, raw command, cwd or branch name. `suggested_severity` is `low` for one tripped rule and `medium` for two or more, never `high`.

## Settings proposal

`adapters/_shared/src/retro_proposal.ts` reads a saved report and proposes turning on a recording key a skipped rule named. `propose` prints `set`, `because` and optional `add .gitignore:` lines, then one `digest=` line. It writes nothing.

`apply` writes only on a verified approval in the session transcript: a real `propose` result carrying the digest, then an `AskUserQuestion` holding every printed line, answered `Apply the shown change`. It first writes one `retro-apply` receipt, which consumes the approval and is never rolled back, and prints `retro-apply: consumed digest=<digest>`. One approval admits one `apply`: it is consumed by that receipt, by any recorded `apply` call naming the digest, or by that printed line in any later tool result. It then checks preconditions, writes the keys, appends any printed `.gitignore` line, and registers the capture hook. A refused `register` restores the prior bytes. `retro.ts` never imports this module; the report schema is unchanged.

**Change receipt.** Only after every step succeeded does `apply` write one `retro-change` receipt (subject `dev-process-toolkit:retro`, decision `apply`), whose evidence holds the `digest`, an `applied_at` timestamp and a `changes` list: one `{ key, from, to }` entry per written key, where `from` is the key's value before the write as `specs/settings.yaml` holds it, or `"absent"` when the file does not set the key (never the default the settings loader fills in, so an unset key is recorded unset), and `to` is the written value. A refused step writes no `retro-change` receipt. When the receipt itself cannot be written, `apply` refuses and says the settings change is already applied.

**Lock and hash refusals.** `writeProjectSettings` holds `specs/settings.yaml.lock`, created exclusively, for the whole write and removes only a lock it created: the lock carries a random token, and a lock another writer holds by then is left in place. A lock dated within 30 s of now, either side, belongs to another live writer and is refused in the NFR-10 shape; an older one, or one dated further in the future by a skewed clock, was left by a dead writer and is replaced. The stale lock is moved aside first, so of two writers that both see it stale only one replaces it. `apply` passes `expectSha256`, the hash of the settings bytes it read before recomputing the proposal; when the file's bytes no longer match, the writer refuses without writing, and `apply` refuses. A rollback restores only the files a step actually wrote, so a refused write never puts back bytes over another writer's change.

**Reverting an applied change.** `bun run retro_proposal.ts propose-revert <projectRoot> <key>` reads the newest `retro-change` receipt (by `applied_at`, across every session directory) that records a change for `<key>` and prints `revert <key>: <to> -> <from>` with a `digest=` line last, each value as JSON (`absent` bare), so a boolean and its string spelling never read alike; the digest also binds the reverted receipt's `applied_at`, so a newer change for the key landing after the approval makes the apply refuse. A receipt whose `applied_at` is not a date is skipped, and a key outside the proposable table, or a tree whose settings live outside `specs/settings.yaml`, is refused. It reads only and writes nothing. It refuses in the NFR-10 shape in two cases: when no `retro-change` receipt in the tree records a change for the key there is nothing to revert (change the setting by hand instead), and when the key, as the file holds it, no longer holds that receipt's `to` it was edited by hand since, and the hand edit is left alone. `apply-revert <projectRoot> <key> <digest>` recomputes `propose-revert`, refuses a digest that no longer matches, and needs the same one approval for one apply as `apply`: a real `propose-revert` call followed by an AskUserQuestion repeating every printed line, answered `Apply the shown change`. It then sets the key back to the recorded `from` under the same lock and hash check. As with `apply`, the approval is spent before the write, so a write the writer refuses (another writer's lock, changed bytes) still uses it up, and the revert is proposed and approved again. The absent rule: when the recorded `from` is `absent`, the revert removes the key, and each parent mapping the removal leaves empty, so an absent key comes back absent; it never writes a default in its place. A landed revert writes its own `retro-change` receipt whose `changes` run from the reverted `to` back to `from` and whose `revert_of` names the reverted receipt's `applied_at`. Reverting `tracking.tool_calls.enabled` changes only the setting: the capture registration in `.claude/settings.local.json` and `.gitignore` is left as is.

## Trend

`retro.ts <root> --trend [--last N]` routes to `retro_trend.ts` and writes one `.dpt/ledger/retro/trend-<stamp>.json` (schema `dpt-retro-trend/2`). A run is one (archived FR, skill): an archived FR with token-ledger rows claimed by its id makes one run for each skill on those rows; runs group by (skill, `changelog_category`, size bucket) and each group keeps its newest N runs. N defaults to `TREND_DEFAULT_LAST` (20) and must be a positive integer; anything else, `--last` with no value or given twice, any other argument, or a `retro.priority` the loader refuses, is refused in the NFR-10 shape and writes nothing.

Size is the added plus deleted lines of the commits whose footer carries `Refs: <FR id>`: S under 100, M 100 to 500, L over 500. A run's tokens and sessions come from its own skill's claimed rows only, and an FR with no `changelog_category` groups under `unknown`. When git cannot be read, no run can be sized and every group's size reads `unknown`.

**Settings.** Each run carries the `settings_hash` it started under, read from the run-start ledger (see Run-start ledger): the earliest row whose FR and skill match the run's, else the earliest row whose session is one of the run's sessions, whose skill matches and which names no FR (a row naming another FR is that run's settings, never this one's), else `settings unknown`; a matching row with no `settings_hash` also reads `settings unknown`. Each group carries two keys for it: `runs_detail`, one entry per run in the window (FR id, skill, settings, session aliases), and `settings`, the window's runs counted per settings value, most runs first, ties by hash ascending.

**Per-run values.** Each `runs_detail` entry also carries that run's own `metrics` (`waste`, `tokens`, `time`) and `signals` (`gate_failure_rate`, `spec_review_gaps_per_fr`, `code_review_concerns_per_100_lines`, `post_merge_fixes`), computed from the run's own sessions and from the receipts and commits naming its FR, and `notes`, a list of strings. A per-run value whose input tracking switch is off is `null`, and `notes` holds `<id>: tracking.<key> is off` for each such switch; the project's real switches are read, none is assumed on. A value with no observable input (no receipt of its kind, no gate run, git unreadable, a non-Conventional history) is `null` with a note naming why, never `0`, and `tokens` is `null` for a run holding an incomplete fork row. Each entry also carries `tokens_scope`: `"incomplete"` when any of its claimed rows is an incomplete fork row, `"parent-only"` when none of its sessions holds a fork row, else `"parent+fork"`. The label says whether fork capture ran in the run's sessions, not what its total adds up: a run's `tokens` sum only its own skill's rows, so a parent run's total never includes its forked children, which are runs of their own skill. An incomplete run's `tokens` note reads `tokens: fork tokens incomplete`. A group's `tokens` cell whose window holds a parent-only or incomplete run says so in its `note`: `includes <p> parent-only and <i> incomplete runs`, appended after any other note with `; `.

**Metrics** (one cell each, columns in `retro.priority` order). Each shows the window median of the per-run values and `delta`, the newer half's median minus the older half's:

| id | per run | input |
|---|---|---|
| `waste` | reruns on an unchanged key plus rounds that changed no file (the `gate_rerun_unchanged_key` and `zero_yield_round` rules; not observable unless both are). A round counts as changing no file when its `tdd-result` claims an empty `files:` list (see the claim note under v1 rules) | `tracking.gate_outcomes` and `tracking.tool_calls` |
| `tokens` | claimed output tokens per changed line | `tracking.token_stats` |
| `time` | the run's median gate wall time | `tracking.gate_outcomes` and `tracking.tool_calls` |

**Signals** (pooled over the window, one value each): `gate_failure_rate` (failed over failed plus passed gate runs; `tracking.gate_outcomes` and `tracking.tool_calls`), `spec_review_gaps_per_fr` (`/spec-review` partial plus missing ACs per run; `tdd-audit` receipts are not counted; skipped when the window holds no spec-review receipt; `tracking.review_findings`), `code_review_concerns_per_100_lines` (`tracking.review_findings`; a receipt naming no FR, or any FR in the window, counts; skipped when the window holds no code-review receipt) and `post_merge_fixes` (commits whose subject is a Conventional Commits `fix` subject, whose subject or `Refs:` trailer names the run's id as a whole id or cites one of its ACs (`AC-<id>.<n>`), and that are dated after the run's `archived_at` and no more than 14 days after it; which files a commit changes does not matter; read from git. When fewer than half of the commit subjects in the group's fix windows are Conventional Commits subjects, the value is null with the note `skipped: not observable (history is not Conventional Commits)`).

**Notes, never zero.** A cell whose tracking key is off reads `skipped: not observable (tracking.<key> is off)`, or `(tracking.<a> and tracking.<b> are off)` when it needs several keys that are off; a cell whose input is simply absent reads `skipped: not observable`. A group with fewer than `TREND_MIN_RUNS` (5) runs in its window reads `insufficient: <n> runs` in every cell.

**Order.** Groups sort worst first by the `delta` of the first-ranked metric; a group with no number there sorts after one with a number, and when that `delta` is null for both groups compared, the next ranked metric decides, and so on.

**Sharing.** A session claimed by several FRs belongs to each of their runs, but the pooled signals count its gate runs and receipts once per window, so a shared session is never counted twice. The per-run metrics still read the session for each run that claims it. A shared session feeds each run's own values too, its gate runs and code-review receipts counted in every run that claims it, so per-run values are not additive: summing them over a group's runs can exceed the pooled value.

The trend report writes no receipt, settings or proposal, and `retro_proposal.ts` refuses it (its schema is not `dpt-retro/1`).

## Run-start ledger

`adapters/_shared/src/run_start.ts` appends one row per skill start to `.dpt/ledger/run-starts.jsonl`, schema `dpt-run-start/1`, in one append write. The `run-start-snapshot` hook calls it when a skill starts. A row holds exactly these keys: `schema`, `session_id`, `skill` (the full `dev-process-toolkit:<name>` string the token ledger keys on), `fr` (or null), `started_at` (ISO-8601), `settings_hash`, `settings`, `plugin_version` and `registration`. `settings_hash` is the sha256 of the canonical JSON of `settings`, `plugin_version` and `registration`.

**Gate.** A row is written only when at least one `tracking.<name>.enabled` in `specs/settings.yaml` is `true`. With every tracking switch off, nothing is written and the helper prints `skipped: no tracking switch is on`. A legacy tree whose settings still live in CLAUDE.md records nothing until `/dev-process-toolkit:upgrade` moves them, and a hook payload with no session id writes nothing.

**Privacy.** `settings` holds every `PROPOSABLE_SETTINGS` key, each mapped to its raw value in the settings file or to `"absent"` when unset, and no other settings key. The row never copies the rest of the settings file.

## Run claims

**Attribution.** The `session-token-ledger` hook attributes each usage-bearing transcript line to the latest run-start row of the same session and the same skill whose `started_at` is at or before the line's `timestamp`, and the line's FR is that row's `fr`. When that `fr` is `null`, the line inherits the `fr` of the latest run-start row of the session, of any skill, with a non-null `fr` and a `started_at` between that row's start and the line. `(main-loop)` lines, and lines with no such row, are unattributed. Attributed lines are written as one row per (skill, model, FR, git branch) with `claimed_by: <FR>` and `claim_source: "run"`; unattributed lines keep one row per (skill, model, git branch). The token sums per (skill, model) are unchanged by the split.

**Known limits of the branch rule.** An FR leaves out a row only when the row's branch belongs to another FR. These cases stay as follows:

- Two FRs are worked on in one session on a branch that belongs to none. A row that holds the work of both goes whole to the FR that claims first. It moves to the design bucket only when the second FR renders on that same branch. When the second FR renders on its own branch, the row stays with the first.
- A session starts while the last FR's branch is still checked out. The new FR's work counts as the last FR's until the branch changes.
- FRs that share a milestone branch: the first to claim takes the rows, and they move to the design bucket when the second claims.
- An old ledger row holds all branches of its session under the first branch's name. Its totals don't change until the session is captured again.
- A branch whose name holds another ticket's id, such as the parent Epic's, counts as that ticket's, also when that ticket is no FR. This applies to ids with the project's own prefix. When an old row's session is captured again, a claim an FR held on it can move to that id as well, and the FR's totals then leave it out.
- A Linear project that is bound by its team's display name, not by its key, has no own prefix, so an id in a branch name counts only when its FR file is there. Without that file, another FR can still claim the branch's rows.

**Fork child rows.** A forked child skill writes its own transcript beside the parent's, under `<dir>/<session>/subagents/`: `agent-<id>.jsonl`, `agent-<id>.forked-skill.json` (the marker naming the child's `skillName`) and `agent-<id>.meta.json`. The `session-token-ledger` hook reads a child only when its `forked-skill.json` names a string `skillName`, its `agent-<id>.jsonl` exists, and `<id>` is the `toolUseResult.agentId` of a parent line whose `toolUseResult.status` is `"forked"`. Every line of that child counts under the marker's `skillName`, one row per (skill, model, FR, git branch) tagged `scope: "fork"`, its FR attributed at the parent result line's `timestamp` (never the child lines' time) with `claim_source: "run"`. A child whose `meta.json` is missing, unreadable, malformed or does not record `finished: true` is written with `complete: false`, the incomplete marker: its run's token total is not observable and the trend reports it so. A meta file that cannot be read never drops the child, because a dropped child would make an incomplete total look complete. The read is fail-open: any error on one child skips that child, an error on the whole fork pass writes the parent rows alone, and session teardown is never blocked. This `subagents/` layout is undocumented upstream: it was observed in Claude Code transcripts, not taken from a published contract, so a change to it can silently drop fork rows.

**Settled claims.** A row whose `claim_source` is `"run"` is settled: `filterRowsForFR` selects it for its own FR, never demotes it to the design bucket (`design/exploration`), and never selects or re-claims it for any other FR, even when its session is in that FR's lineage. The STE-698 carry rule applies to unattributed rows only.
