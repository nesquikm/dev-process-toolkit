---
milestone: M_fa0afa
status: archived
archived_at: 2026-12-30T13:26:00Z
kickoff_branch: null
frozen_at: null
migration: none
codename: Proven Ground
shipped_in: v3.24.0
---

# Implementation Plan

## M_fa0afa — Hooks trust only a folder the command is sure to reach {#M_fa0afa}

**Goal:** The commit, PR, tracker and fork hooks give an answer they can prove: about the folder, about the run, about git and about their own end. Refusals and reminders name the real reason and reach the one who can act on it. An answer counts as the operator's only when the harness recorded it so, and the best-practices checks say what they could not verify.

**Prerequisites:** the release that ships M_24ce48 is on main.

**Release target:** the release after the one that ships M_24ce48. Verify against `CHANGELOG.md` before the release.

**Ruling (2026-12-29):** decided by the release orchestrator. STE-976 moved here from M_24ce48. A trial of the reader change came to about 200 lines in a parser that several hooks share. The trial was a measurement, not the build. The build came to about 870 lines there: subshells, loops, `case`, functions and variables each needed their own rule.

**Ruling (2026-12-29):** decided by the release orchestrator. STE-981, STE-982, STE-989 and STE-990 join the milestone. Build order: the exit codes and the launcher (STE-982), then STE-981, the rest of STE-982 with STE-989, STE-976, STE-990. A folder the hooks can't read keeps its reminder.

**Settled:** `cd X |& cat; git commit` is refused like `cd X | cat`. In zsh the last part of such a pipe moves the shell, in bash it doesn't.

**Migration:** none; no setting and no file changes. These behaviours change for consumers:

- A commit or PR command whose folder was set in a part that may not run is refused, with the plain form to use instead (STE-976). Two honest forms are refused too; AC-STE-976.8 pins them. So is a folder written with `~` or `$HOME` in a command that mentions `HOME` in another way. The docs name the limits.
- A /tdd receipt call whose target the hook can't read counts as one for this checkout (STE-981).
- A stage of `/tdd` can use more turns before it halts (STE-986), the repoint command reads the renamed Linear server (STE-987), and some Token Stats figures get lower, with a line that says why (STE-970).
- When a blocking hook crashes, commands with `git` or `gh` and tracker writes are refused, with a way out (STE-982).
- The agent sees the reminders of the commit and PR hooks, and gets a new one when a commit names another ticket than the /tdd calls did (STE-989).
- Some refusals have a new text (STE-990).
- An answer to a question counts only when the harness recorded it as given by the operator. A note beside a yes, or the same question asked again without a yes, means that the operator is asked once more (STE-983).
- A best-practices review record that was damaged by hand is refused by the review commands, and the commit hook prints a reminder. Both name the file (STE-984).

### FRs

| FR | Title | Tracker |
|----|-------|---------|
| STE-970 | An FR's token claim leaves out only the rows of other FRs' branches | linear:`STE-970` |
| STE-976 | A folder set in a part that may not run is not trusted | linear:`STE-976` |
| STE-981 | A /tdd run that did not count keeps the lines shut | linear:`STE-981` |
| STE-982 | Every blocking hook ends with a proven answer | linear:`STE-982` |
| STE-983 | One reader decides what counts as the operator's answer | linear:`STE-983` |
| STE-984 | The best-practices checks name what failed and what they could not verify | linear:`STE-984` |
| STE-986 | A fork that stops at its turn limit is continued before it counts as failed | linear:`STE-986` |
| STE-987 | Moving a repository works on Linear's renamed server | linear:`STE-987` |
| STE-988 | The live grader reads the operator's answers by the same rule as the tracker write gate | linear:`STE-988` |
| STE-989 | A reminder reaches the agent | linear:`STE-989` |
| STE-990 | A refusal names the real reason | linear:`STE-990` |

### Tasks

- [x] One function ends every blocking hook and prints its reminders as one JSON object, and the shared launcher accepts only a proven end (STE-982, STE-989)
  verify: the table of hook ends green for all five launchers; the existing exit-code assertions unchanged
- [x] The tracker gate carries `onFailure`, and the docs state the launcher's limits (STE-982)
  verify: the hooks.json shape test and the docs tests green
- [x] The session scan places every /tdd receipt and outcome call, and one answer opens the lines and the merge door (STE-981)
  verify: the table over the shipped /tdd hook green
- [x] The remote is compared by its git common directory, the staged tree is read from a copy of the index, and the change list is judged before contents (STE-982)
  verify: the git rows green; equal numbers of git calls for 1 and 500 staged files
- [x] The reminder for a commit that names another ticket than the /tdd calls (STE-989)
  verify: the footer cases green; the live check is recorded in the FR
- [x] The shell reader marks a folder or variable set in a part that may not be reached (STE-976)
  verify: the reader rows green; no old field changes over the existing reader corpus, apart from what AC-STE-976.12 and .13 add
- [x] The three hooks refuse a marked command and show the plain form, and `docs/hooks-reference.md` lists the refused and the placed forms (STE-976)
  verify: the two-checkout cases green, and red before the fix; the placed forms unchanged
- [x] Recount the refusals over recent real commit commands with the finished reader (STE-976)
  verify: the two numbers are reported before the merge
- [x] Keep ledger rows apart by branch and withhold rows of other FRs' branches (STE-970)
  verify: the reported case and the five one-FR cases are green; every existing token-stats suite is green
- [x] Continue a fork at its turn limit, and list the writer's files when the run halts (STE-986)
  verify: the budget, halt-report and skill-text tests are green, and red before the change
- [x] Read the renamed project and status answers; correct the docs, the known-ids sentence and the grader's message (STE-987)
  verify: the whole repoint command passes on renamed answers and refuses with a page missing
- [x] Refusals name an unreadable git word, or a combination of receipt-call forms (STE-990)
  verify: the message cases green; exit codes equal over the grid
- [x] The tracker write gate and `retro_proposal.ts apply` read answers through `operator_answer.ts`, and a refusal names its reason (STE-983)
  verify: the shared table of answers gives one verdict for all five questions and retro; both ends of the wait are tested
- [x] The best-practices checks report a git failure, lock the record, and refuse a damaged one; the TDD report says `not verified` where it could not tell (STE-984)
  verify: each point has a test that is red before the change; no assertion is loosened
- [x] The live grader stores and reads the answers that the shared reader accepts; it is built after STE-983 (STE-988)
  verify: the shared table passes through extraction and grading; the committed bundles keep their grades
