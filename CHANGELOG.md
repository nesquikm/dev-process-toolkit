# Changelog

All notable changes to the Dev Process Toolkit plugin are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

> **Update discipline:** this file must be updated on every version bump. See the Release Checklist in `CLAUDE.md` for the required steps.

## [3.24.0] — 2026-12-30 — "Proven Ground"

### Changed

- **The commit and pull request hooks no longer trust a folder that was set in a part of the command that may not run** (STE-976, #220). They refuse the command before anything in it runs. This holds for commits that change only spec files too. The message says what to write instead: run the earlier steps first, then the gate, `/tdd` or review call it needs, then the commit or pull request as a command of its own, with its folder written out. Where it can, the message shows that command ready to copy.
- Some honest commands are refused too (STE-976). For example, one that makes a new folder or worktree, goes into it, and commits as a separate step. Make the folder first, then commit in a command of its own.
- A commit or pull request command that mentions `HOME` other than as `$HOME` or `${HOME}`, even only in a commit message, is refused when its folder is written with `~` or `$HOME` (STE-976). Write the folder out in full. The rest of the command can stay.
- **When a blocking hook crashes or runs out of time, the call it should have checked is refused** (STE-982). For the commit and pull request hooks, that is every command that holds `git` anywhere or the word `gh`. For the tracker write gate it is every tracker write, also in a repository that shares no tracker project. For the fork guard it is such a command, or a background run, of a toolkit fork. The message names the hook, says how it ended and gives the way out: try again, and if it repeats, update Bun or the plugin.
- The blocking hooks no longer load the project's `bunfig.toml` and `.env` files (STE-982). The variables of the session still reach them.
- If you use your own copy of a blocking hook script, copy it again and put the path of the installed plugin in place of `${CLAUDE_PLUGIN_ROOT}` (STE-982). Do this after every update if that path holds the version. An older copy does not use the new launcher.
- The blocking hooks were tried with Bun 1.0.36 to 1.4.4 (STE-982). With a much older Bun they can crash, and git commands and tracker writes are then refused. Update Bun first.
- A branch whose remote is this same repository under another address can't skip the review for a pull request that only archives specs, and can't use a review from another session, like a branch whose remote is `.` (STE-982). Push it with `git push -u <remote> <branch>`, then try again.
- A `/tdd` receipt call whose target the hook can't read counts as a call for this checkout (STE-981). Write the checkout root out as an absolute path. Until a `/tdd` run here counts, a commit that needs `/tdd` evidence needs a red-before line.
- A tracker write that needs the operator's yes follows stricter rules for the answer to a question (STE-983). `retro_proposal.ts apply` follows the same rules.
  - The latest question about the same ticket or milestone decides. If it was dismissed, or answered otherwise, an earlier yes no longer counts.
  - A note beside the yes means no consent. The refusal prints the note and says to ask again.
  - Send the write after the answer has arrived. A question and its write in the same message do not work together.
  - The answer has to be recorded by Claude Code as structured data. A version that does not record it cannot give consent by a question; for a tracker write the answers block still works there. `retro_proposal.ts apply` has no such way.
- When such a write is refused, the message says why the answer did not count and what to do next (STE-983). It asks for a question only when a question can help. If the answer is still being written to the transcript, the gate waits for it within its usual time.
- The agent now sees the reminders of the commit and pull request hooks, not only the operator (STE-989). The same goes for the notes of the tracker write gate about its own setting. The command still runs.
- The commit hook prints a new reminder when the `Refs:` line of a commit names another ticket than the `/tdd` calls of the session did (STE-989, #224). It names both. It appears only when the commit needs `/tdd` evidence and the hook can read the message.
- A `/tdd` stage can take more turns than before, because a stop at the turn limit is continued first (STE-986).
- Some Token Stats figures get lower, because work on another FR's branch no longer counts (STE-970). The block then says how many rows were left out.
- Work on a branch that names no FR, such as `main`, counts as before (STE-970). One exception: when two FRs share a session, their shared work on such a branch moves to the `design/exploration` line only if the second FR's block is written on that same branch. Otherwise it stays with the first FR.
- The commit hook prints a reminder when the best-practices record of the branch is damaged or cannot be read (STE-984). It names the file and the way out: delete it, which loses its findings, and run `record` again. The reminder alone does not stop the commit. An open finding that can still be read refuses it.
- The best-practices commands refuse a damaged record (STE-984). The message names the file, the finding and the way out: repair the finding, or, when the entry of its document is missing, delete the file and run `record` again.
- `record` refuses a finding whose text holds a local path, such as a path in a home folder (STE-984). Findings stored earlier stay valid.

### Security

- The five blocking hooks start through one shared launcher, and it takes an answer only from a hook that says it has finished (STE-982). Before, the call could go on when a hook had crashed. Each hook also has a time limit of its own now, about 83 minutes. A hook that hangs is then ended and treated like a crashed one. This needs `/usr/bin/perl`. With Claude Code 2.1.295 or newer, a tracker write is also refused when the launcher itself fails.
- A `/tdd` run for this checkout that failed or did not count keeps two things shut (STE-981): the wiring, retired and mutation lines (short statements in the session that stand in for a `/tdd` run) and the merge door (the pass for a resolved merge). The hook now also counts the `/tdd` calls and receipts that it sees but can't accept. The refusal says why the run did not count and gives two ways on: run `/tdd` here with the checkout root written out, or give a red-before line. A finished run here passes as before. A run changes nothing here when its call names another checkout by its absolute path.
- A gate's run now counts only for that gate's own receipt (STE-981).
- One shared reader now decides which answers of the operator count, for the tracker write gate and for `retro_proposal.ts apply` (STE-983). An answer to a question counts only when Claude Code recorded it as given by the operator to that question.

### Fixed

- The commit and pull request hooks could check the wrong repository when a part of the command that sets the folder did not run (STE-976, #220). Now they refuse such a command.
- The hooks now find the folder when it is kept in a variable that starts with `~` or `$HOME`, and when the command sets the author's name or email for one commit (STE-976). Before, they could not tell where such a commit goes.
- A `/tdd` stage that stops at its turn limit is no longer counted as failed at once (STE-986, #241). The same fork is asked to go on, at most twice per role, and per criterion for the implementer. Only then does the stop use up an attempt. A fork that reports a failure still uses one, and the second failed attempt still ends the run.
- When a `/tdd` run ends because the test writer ran out of turns, the report lists the files that are new or changed since the run began (STE-986, #241). It says what to check first and gives the command that uses the finished tests.
- An FR's Token Stats no longer count the work done on another FR's branch in the same session (STE-970, #206). A branch belongs to an FR when its name holds the FR's id.
- The command that moves a repository to another Linear project works with the answers of Linear's renamed MCP server (STE-987, #219). It refused them before. It accepts a list of projects or statuses only when the pages show that it is complete, and a refusal says what is missing. Put all pages, as they came, into one file.
- The docs name the Linear tools of both servers and list the answers that make a ticket id known (STE-987, #232). The two live tracker tests say that they need the older server, and they name this reason when they stop on a tool of the renamed one.
- A merge commit is no longer refused because another git process holds the index lock (STE-982, #235). When the staged files can't be read, the refusal says so instead of asking for a `/tdd` run.
- The gate-check commit hook no longer makes one git call per staged file (STE-982, #242). It looks at the list of files first, and compares contents only when the commit could be an archive move.
- When a hook can't read which git command runs, its message names the word it could not read and asks to write the git command out (STE-990). Before, it could ask for a gate run or blame an alias.
- When a receipt call is refused only because its parts don't go together, the message says so and shows what to write (STE-990, #223). Before, it blamed one part that was fine.
- When git fails while the commit hook reads the approved departures, the refusal names the git command and how it failed (STE-984).
- `files --base` no longer loses an entry when `record` or `verdict` runs at the same time (STE-984).
- The best-practices report of `/tdd` says `not verified` instead of `not opened` where it cannot tell (STE-984): after a file search that names the document, or when a fork's transcript is missing or unreadable, or the fork ended with an error.
- The prompt that `/tdd` sends when it repeats a failed step names the acceptance criterion, so the report can name it too (STE-984).
- Terminal control codes are now recognised in more forms when the hooks decide who wrote a message (STE-988). The toolkit's own live test reads the operator's answers by the same rule as the tracker write gate.

After the update, start a new session. Receipts written before it no longer count, so run the gate, `/tdd` or the review again before the next commit or pull request that needs them.

Known limits:

- The hooks read a command, they don't run it, so they can't know everything it will do. The hooks reference names the main limits.
- A commit whose folder the hooks can't read still gets a reminder and no refusal (#234). The agent now sees that reminder.
- A `/tdd` run for a checkout still covers a commit of any FR there. When the hook can read the commit's message and it names another ticket, there is a reminder.
- Without Bun the hooks check nothing: the call goes on, and the operator sees which program is missing.
- After a crash of a commit or pull request hook, a harmless command is refused too when `git` stands anywhere in it, also in a path or an address.
- After a `/tdd` call for another checkout whose target the hook can't read, the wiring, retired and mutation lines and the merge door stay shut here for the rest of the session. A `/tdd` run here or a red-before line helps.
- The tracker write gate compares the chosen option's label. It cannot judge whether the option's description fits the label.
- In a headless run (`claude -p`), a `/tdd` fork that stops at its turn limit can't be continued, because the stop message shows no id. The stop costs an attempt, as before.
- A list of archived Linear projects looks like a complete one, so the move command can't refuse it. The setup docs say how to ask for the list.
- When a session starts on the last FR's branch, new work there counts as that FR's until the branch changes.
- FRs that share a milestone branch are counted as before.
- For Token Stats, a branch whose name holds another ticket's id, such as the parent Epic's, counts as that ticket's. An older claim on such a branch can move there when its session is captured again.
- A Linear project bound by its team's display name has no id prefix of its own. For Token Stats, an id in a branch name then counts only when its FR file is there.
- Token rows recorded by an older version keep their totals until their session is captured again. Then they are split by branch.
- Old FR files, archived ones included, that hold only a short id such as `FR-15` or a number don't mark a branch as theirs. Work on such a branch counts as before.

Milestone M_fa0afa (firmer hooks: the folder of a commit, the `/tdd` run, git's answers, the operator's yes and crashes of the hooks themselves; refusals and reminders name the real reason and reach the agent too).

Total test count at release: 38098 tests, 0 failures, 0 errors.

## [3.23.0] — 2026-12-29 — "By the Book"

### Added

- A project can record an approved departure from a best-practices document (STE-977). Approved departures are kept in the tracked file `specs/best-practices-departures.yaml`, and a program writes a row there after the operator's answer to one question. On a branch, a row added by hand does not count, and the new `/gate-check` probe #92 notes it. A row that is in the trunk counts, so review the file like code. The probe fails on a malformed file, and on a row whose document or quote is gone.
- `/spec-write` checks a design against the best-practices documents before the draft is approved (STE-979). For each document that applies it says whether the design follows it, and it asks one question per departure. With nobody to ask, the design follows the document; if that makes a requested criterion impossible, the run stops. For a headless run, the prompt can carry the operator's approval in its answers block. A departure can be approved before the FR has a number.
- `/tdd` ends with a report on the best-practices documents (STE-980). For each writing fork it says which documents that apply were not opened, whether the fork's prompt named them, and where that could not be verified. The report stops nothing.

### Changed

- **A commit is refused while the last finished best-practices review of the branch has an open finding that still applies** (STE-978); a project without best-practices documents notices nothing of this. The message names the finding, the review's branch and date, and the ways to close it: give a verdict, then run `finish`. Commits of spec files only are not checked. A headless run with an open finding ends there.
- When git fails during that check, each finding keeps the state it had when the review was finished; only a `fixed` finding and an approved departure are still checked, the departure as long as git can read its row. An open finding refuses the commit, and the message says that git failed and that the same commit may pass with a working git (STE-978).
- An `/implement` report is not ok when a best-practices document applies and the review did not run, was not finished or has an open finding (STE-978). `/deliver` grades it the same way.
- When `/deliver` grades an `/implement` report that names no project root, the report can carry the note `lens: not checked, no project root`, also in a project without best-practices documents (STE-978).
- The writing forks of `/tdd` read the documents their prompt names and no longer search for them (STE-980).
- `specs/best-practices-departures.yaml` counts as a spec file, so a commit of spec files that includes it needs no gate or TDD evidence (STE-979).
- To make sure that only the operator's own words count, a headless prompt in a repository that shares its tracker project, one that opens with a tag of its own (`<task>…`) and records no origin, no longer gives consent to an import or adopt (STE-973). Open it with plain text or the auto-approve marker.
- An answer to a question that an agent asked in a sidechain no longer gives consent to a tracker write (STE-974). Ask in the main conversation. The rule includes agents you define yourself.
- When git is broken or does not answer, the hooks no longer pass in silence (STE-974, #221). A tracker write in a shared repository is graded, and refused without a receipt. A commit or PR without evidence is refused or gets a reminder.
- A branch that tracks a local branch (its remote is `.`) gets no archive-only pass and no relay (STE-974). Push it with `git push -u <remote> <branch>`, or run `/spec-review`.

### Security

- The tracker write gate counts only the operator's own messages as the operator's answer (STE-973). It used to accept records the harness writes, such as a compaction summary, a task notification, the output of a `!` command or a sidechain prompt, so an answers block quoted there could authorise an import or adopt. A message the operator queues while Claude is working now counts too, both to give consent and to withdraw it.

### Fixed

- In the best-practices review of `/implement`, a document now outranks the spec (STE-978). The review could drop a correct finding because the spec chose the other way, even when the same agent had written that spec. Findings are now stored before anyone judges them, and each closes only in one of a few named ways; "the spec chose this" is not one of them.
- That review now sees new files git does not track yet (STE-978). A program lists the changed files instead of the agent.
- A best-practices document that applies to a changed file, and that the branch itself edited, moved, narrowed or removed, is a finding, until it is restored or the operator confirms the change (STE-978).
- `/tdd` finds the best-practices documents once and names them in the prompt of each writing fork (STE-980). Forks could skip that step before, and an implementer never got the documents scoped to source files, because it searched by its test files.
- The commit, PR and tracker hooks no longer read a killed, missing or stuck git as "no repository" or "nothing staged", and no longer crash on it (STE-974, #221). The tracker gate finds the checkout without git and says how git failed; the commit and PR refusals say so when git does not run at all or hits the time limit. Each local git call of these hooks ends after at most 10 seconds, and a list git did not finish counts as a failed read.
- After a `/tdd` run in another checkout, or a `/tdd` call that left no receipt, the `/tdd` commit hook reads the wiring, retired and mutation lines again and accepts a merge as usual (STE-975, #226). Before, such a commit needed `/tdd` here, a red-before line or a new session. When no run was tried here, the refusal names the line forms and why each given line failed. After a failed or unfinished run here, run `/tdd` here again.
- The gate-check, PR and `/tdd` hooks also wait for a late receipt when an earlier run in the session belonged to another checkout (STE-975). Each hook waits about 2 seconds at most in all.

The best-practices entries change nothing for a project that has no `specs/best-practices.yaml`, or only an empty list, now and at the base, except for the `lens:` note in a `/deliver` run.

Known limits:

- The best-practices checks are built against accidents and shortcuts. They do not prove who wrote an answer, and they do not protect local files against deliberate change.
- "Opened" does not mean "followed", and a review can miss a violation. `finish` lists every finding that was closed as untrue or by another rule of the same document; the `/implement` report does not.
- A commit is not refused because the best-practices review never ran; only the report says so.
- A finished review stays valid for the whole branch, except when a new document starts to apply. The report only counts the files that changed after it.
- The commit hook looks at every change against the base, on disk or staged, not only at what this commit contains.
- A document edited after the review was finished makes the commit hook refuse in one case only: it no longer holds the rule that an approved departure refers to. That departure then no longer counts, so its finding is open again.
- When git cannot name the branch, the open findings of every branch's finished review refuse the commit.
- All detached states of a checkout share one review record. Its open findings stay until they get a verdict.
- An approval that is not in the trunk yet is known only in the checkout where it was given. In another checkout the operator is asked again.
- `/tdd` looks only at the `specs/best-practices.yaml` in the root of the checkout.
- The operator check reads what the transcript records about a message. It does not prove who wrote the text.
- The 10 seconds count per git call, so several slow calls add up.
- A `/tdd` run for a checkout still covers a commit of any FR there (#224).
- A receipt call in a form the hook does not read vouches for nothing, and the wiring, retired and mutation lines and the merge door can stay shut as well. Make the call in its plain form; the refusal usually names the form.

Milestones M_be0bd0 (best-practices documents outrank the spec: in the design, in the review and in the prompts of the /tdd forks) and M_24ce48 (hooks trust only the operator's own consent, no longer read a failed git as "nothing there", and count a /tdd run only for the right checkout).

Total test count at release: 35928 tests, 0 failures, 0 errors.

## [3.22.0] — 2026-12-27 — "Wrong Spelling"

### Changed

- The toolkit's forks can no longer run `git cherry-pick`, `revert`, `am` or `bisect`, with any verb, the read-only ones included (STE-955, #194). These commands rewrite the working tree the forks share. The docs list the git commands that can still change the tree.
- Because it now reads aliases, the fork guard refuses from a fork what it cannot resolve: external git commands such as `git lfs`, a subcommand given through a variable, and `git config` writes to alias or include keys (STE-954, #209).
- A fork can no longer start a background job, in any of the forms the guard reads: `&`, `( … ) &`, `disown`, `nohup`, `setsid`, `coproc` and zsh's `&!` (STE-953, #208).
- Receipts written before this version carry no stamp and no longer count after the update, for all three gates (STE-971). Each refusal names the versions involved and prints the commands:
  - gate-check: the commit hook refuses until `/gate-check` runs again through the installed door, with its outcome recorded when gate outcomes are on.
  - tdd: a commit that rests on `/tdd` is refused until `/tdd` runs again for the FR, through the installed door, including its audit.
  - spec-review: the PR hook refuses until `/spec-review` runs again through the installed door.
- A front-door call that reaches the door through `..` from outside a trusted install (for example a relative path from a `cd` directory outside the plugin that climbs back in), through a symlink outside the trusted spellings, or by a path that differs from the installed one only in letter case, no longer counts; such calls counted before. Name the door by its installed path instead (STE-971).
- Steps stored for reuse by `/gate-check` carry the same stamp. A step stored before this version is not reused: the first run after the update runs the command again and stores a stamped step (STE-971).
- The review page's fragment check refuses what it accepted before: an allowed element left open (`<p>` and `<li>` included), a self-closed non-void element such as `<details/>`, a closing tag that matches nothing open, and `</br>` or `</hr>` (STE-959, #197).
- /ship-milestone runs the full gate a second time, on the written release files. It refuses a run of 0 tests, a filtered run, a missing or non-zero exit code, and fewer tests than the CHANGELOG line states; `--lower-total <N>` confirms tests removed on purpose. A project whose test stack is not detected is refused until the check is told `--stack <name>` or `--no-count` (STE-966, #200).
- A Flutter project with a `.fvmrc` now needs `fvm` on PATH, and a uv workspace package needs `uv` and an up-to-date `uv.lock`: `--locked` refuses a stale one. A recorded `verification.test_commands` still wins (STE-963).
- Bun's `N error` line, an error outside any test, is now counted: /deliver counts it as a failure, and a CHANGELOG closing line shows it where it read 0 (STE-966).
- In a repository that declares a `repo_tag` on Linear, these are now refused: writes with the renamed tools that the old tools' rules would refuse, a write with them that names a ticket, project, label or other item by an id that no answer in this session has shown (the refusal names the read to run), an unknown Linear tool whose name does not read as a read, taking the repository's own tag off a ticket (with the old tools too), and an update through `save_issue` that names a label by an id no recorded answer shows. `CreateIssue` and the other new issue, milestone and issue-label writes are gated on every server, so another vendor's tool of that name is refused too (STE-967, #217).

### Fixed

- The commit gate reads three git global options that take a value: `--config-env`, `--attr-source` and `--shallow-file` (STE-952). A commit written with one of them, its value as a separate word (`git --attr-source HEAD commit`), read as no commit and passed with no gate run.
- A time-bounded test run counts where it stands: inside a nested shell, a condition, a loop or a substitution, where the fork guard refused it before (STE-953, #208).
- The fork guard reads git aliases (STE-954, #209). A builtin subcommand is judged as itself. Any other name passes only when it resolves to an allowed command and the call carries no config source.
- The commit and PR hooks count a gate run made through another installed copy of the plugin, when the plugin registry lists it and it is this version or newer, not only the hook's own copy. So, from this version on, a plugin update during a session no longer makes every later run invisible (STE-971, #183, #191). A run through a copy the registry does not list, or through a symlink outside the trusted spellings, still does not count, and a `..` in the door's path counts only while it stays inside a trusted install.
- Every gate receipt now carries a stamp of the door that wrote it, its version and digest, and a hook counts a receipt only when that stamp matches the installed door its call named. The stamp catches a door that was edited or replaced after the run; it is a consistency check, not protection against forgery (STE-971).
- When a hook refuses a gate receipt because of its door, it prints the whole way forward through its own door: the run command with the path in full, the gate's own work, and the outcome command (STE-971).
- The merge door reads conflicted file names whole (STE-950, #203). A valid UTF-8 name holding a non-ASCII character or a tab no longer reads as a hand edit. When a matching receipt has no recorded pass, the door says so before it names an older tree (#202).
- Two kinds of refused gate receipt call now name what blocked them (STE-951, #194): one with a `cd` into a variable after an earlier `&&`, and one that targets `$PWD` and is blocked by something else, such as a `;`. A `cd` folder that is fine can still be blamed in rare cases (#223).
- The tracker write gate knows Linear's renamed MCP tools and holds them to the same rules as the old ones (STE-967, #217).
- The commands that decide a milestone or a ticket create read Linear's new answers. They refuse one that does not show it is complete, and `decide` refuses listing pages whose recorded filters differ. A session that follows the documented steps can finish them with the new tools (STE-968, #217).
- A saved Linear answer file may hold one answer or an array of them, the old answers included: `decide` refused an array of old pages in v3.21.0 (STE-968, #217).
- `adapters/linear.md` gives the old and the new Linear call for every step; the shipped skills, the docs they send a session to for a call, the printed remedies and the first-turn check name both, or point to that file (STE-969, #217).
- A package that belongs to a uv workspace with a `uv.lock` runs `uv run --locked pytest` when it has no virtual environment of its own that already decides the command, and a Flutter project with a `.fvmrc` in its folder or above it, up to the git top level, runs `fvm flutter test` (STE-963). When `uv`, `poetry` or `fvm` is not on PATH, the gate names it before the "totals unreadable" line.
- /setup offers to record `verification.test_commands` for a pytest project with several `pyproject.toml` files and no root uv workspace, and offers `branching.trunk_ok_types` (STE-964). Decline is the default, and a recorded value is kept on a second run. Accepting an offer raises `min_dpt_version` when it is lower: to 3.4.0 for the test command, to 3.15.0 for the trunk types. Everybody who works in the repository then needs that version or newer.
- A /tdd halt on tests that already pass says that a re-run with the same files halts again, and names two routes, each with its condition (STE-972, part of #156, which stays open). The halt text changes; /tdd's behaviour does not.
- A makefile target is found by one matcher that reads make's assignment operators, target-specific variables, `define` blocks, recipes and comments (STE-956, #188). It serves the runnability probe and the `/setup` `make dev-up` proposal.
- A branch proposal renders every milestone token form (`M19` gives `m19`, not `mM19`) and refuses a template slot with no value instead of rendering `fix/m-…` (STE-957, #192).
- Both research agents show their banner directly above the result fence, so a saved result passes its shape check (STE-958, #205).
- The review page keeps copied references on one line and keeps headings that hold a Unicode line separator (STE-959, #197). `--open` opens the page when a display is present, outside a driven run, CI and SSH, instead of requiring a terminal.
- /ship-milestone grades the tree it commits (STE-966, #200). After its last write it runs the gate again on the written tree, and a failed, partial or filtered run stops the release before anything is staged. The check stops mistakes, not deliberate forgery.
- This repository's suite stops at once in a worktree without installed dependencies and names `bun install --frozen-lockfile` (STE-965, #186). Each run gets one temp folder and removes it at the end (#204).
- This repository's own tests: the skip scan counts skip calls in code, not in strings or comments (STE-960, #190); the archive guard sees current milestone ids and the root names `REPO` and `ROOT` (STE-961, #199); the archive-window test copies uncommitted files, so it no longer fails on a staged release (STE-962, #212).

**Updating in the middle of a session.**
- Hooks loaded before this version (v3.21.0 or earlier) are not reached by this change. A run through the new version's door is still refused there, as before, so restart the session after updating.
- Once the hooks are from this version, a run through another listed install counts when its stamp matches. A run through an older install, which writes no stamp, is refused with both versions and both paths named, and the hook prints its own door's commands. Run those, or start a new session.

Most projects need no change in settings or files; the entries on `fvm`, `uv` and /ship-milestone under Changed name the exceptions. After updating, start a new session and run each gate you need once more before committing or opening a PR.

Known limits:

- Moving a repository to another Linear project still fails with Linear's renamed tools (#219).
- The tracker write hook now also starts on reads from a server whose name contains "linear", which added about 38 ms per read on the machine we measured.
- `ListIssues` gives no total, so a ticket that leaves the listing between two pages can hide a later one.
- In a repository that declares a `repo_tag`, /ship-milestone refuses a `ListIssues` listing that lacks the `projectMilestone` field with "children=0" and does not name the missing field. `adapters/linear.md` has the full `select`, in the row for listing a project's tickets.
- On a server without "linear" in its name, only the issue, milestone and issue-label writes are gated.
- A gate-check receipt still does not say which tree it vouches for, except during a merge (#218).

Milestones M_60f2d9 (fork guards read what git and bash really run) and M_498ac7 (receipts, readers and releases say what really happened).

Total test count at release: 34307 tests, 0 failures, 0 errors.

## [3.21.0] — 2026-12-13 — "Own Door"

### Added

- A test change that cannot be red before the change commits on a recorded line of its own, never a false red proof or `--no-verify` (STE-942, STE-943, STE-944). A wiring-only edit (a renamed import or patch path, a re-anchored scan, an updated helper) records `dpt-wiring-change:` with its before and after counts; a test retired with the code it tested records `dpt-test-retired:` naming the staged replacements; a test that strengthens unchanged code records `dpt-mutation-proof:` naming the source it was proved red against. Git checks the kind of change for each line, and the rest is a recorded claim that rests on self-discipline. A commit that used one prints a Reminder naming the door each path went through.

### Changed

- A red-before proof no longer covers a deleted test file (STE-943): a deleted test cannot be red before the change, so that claim was never true. Claim it with `dpt-test-retired:`, or run /tdd.
- The /tdd commit hook's refusal names every door with its exact form, and a merge in progress counts a path the new doors cover as covered (STE-942).
- The three new lines cover only paths the stack calls tests, read renames as git staged them, refuse a `for=` path another line retires or that is not code, and refuse a `mutated=` file git is told to ignore (STE-946). With `diff.renames=false` a renamed test reads as a deletion plus an addition, so a wiring line cannot cover it.
- A test renamed to a name that is not a test is graded as the deletion of its old path, even when it leaves the test tree, so only a retired-test line or /tdd covers it; on a stack with no test name patterns, a rename inside its test tree stays a rename (STE-948).

Nothing to do on upgrade. No setting and no file layout changes; a commit that relied on a red-before line for a deleted test now needs a retired-test line instead.

Milestone M_1eeb85 (test changes that cannot be red-before commit through their own door).

Total test count at release: 32700 tests, 0 failures, 0 errors.

## [3.20.0] — 2026-12-11 — "Clean Hands"

### Added

- /merge takes another branch, usually main, into the current feature branch through one guarded command (STE-941). Before any git write it refuses on a protected branch, a detached HEAD, a dirty tree, or a merge, rebase, cherry-pick or revert already in progress. It resolves the conflicts, adapts the tests the merge broke with `dpt-merge-red:` claims, runs /gate-check on the final tree and commits with a message the shipped hooks accept. It pushes with `--push`, or after one yes in an interactive run, and never with force; a headless run without `--push` does not push. It stops and leaves the merge in place when a test was already red, a production file changed outside the conflicts, more than ten tests need adapting, or the gate is still red after two rounds.

### Changed

- /tdd checks for a stranded plant and cleans up its backups through one helper, so no run asks you to approve an `rm` (STE-939). The refactorer reports duplication with other FRs without editing their files, and lists every removal, which the spec-review audit checks.
- The tdd forks name their backups one way, bound their test re-runs and share one scratch place, `<git-dir>/dpt-scratch/<role>-<id>`, where `<id>` is the AC id for the implementer and the FR id for the other roles (STE-940). A fork never runs `git worktree` itself: the guard refuses every verb that changes a worktree and passes only `list`, and the `defect_check.ts scratch add|clear` helper is the one way in, adding detached with every `GIT_*` variable removed. /implement re-checks a redirected commit subject with the same hook.

### Fixed

- A merge of main into a long-lived branch can be committed from a session (STE-934). While a merge is in progress, the /tdd commit hook works out each file's class from git, and accepts the merge when a /gate-check receipt names the exact tree being committed (with a recorded pass when gate outcomes are on) and every adapted test is named by a `dpt-merge-red:` claim. A pass prints what it accepted; anything the hook cannot read is refused as before. A gate receipt written during a merge records its tree, and every other receipt is unchanged.

Nothing to do on upgrade. No setting and no file layout changes, and a backup directory left by an older /tdd run is read by the same cleanup.

Milestones M_958969 (a resolved merge commits on evidence from git, and /merge drives one end to end) and M_09d60c (the tdd forks tidy up without asking).

Total test count at release: 32559 tests, 0 failures, 0 errors.

## [3.19.0] — 2026-12-10 — "Page Turner"

### Added

- /doc-review turns an FR, or another long document, into one review page that you read and answer in the browser (STE-935). Each item gets OK, Question or Change, and "Copy feedback as prompt" hands your answers back to the agent, which answers the questions and edits only the document the page was built for. The command is off until a project turns it on with `doc_review: { enabled: true }` in `specs/settings.yaml`. With it on, /spec-write offers a page for each FR it writes, outside driven runs and at most three at a time. The page runs no script from the document: the fragment is checked against a short list of allowed tags and attributes, and a content-security policy admits only the page's own script. A driven or unattended run never opens a browser; it prints the link. Contributed by @ArkhipenkaPiotr (#154).

### Changed

- /setup offers a drive skill you already have instead of scaffolding a second, empty one (STE-933). It writes the setting only and never edits the skill, and it proposes a makefile's `dev-up` target as the run command.
- The fork guard refuses pull, rebase and merge from the toolkit's own forks, whatever options they carry (STE-936). The fork prompts and the hooks reference say the same.

### Fixed

- A local lock file no longer records an email address (STE-930).
- A checkout with uncommitted work can take its skip baseline from a clean sibling worktree, instead of being told to stash (STE-931).
- A pytest project with a plain virtual environment and no lockfile runs its gate through the project's own interpreter (STE-932).
- A refused gate-receipt call names the reason that applies in three cases that were blamed on the wrong thing or got no reason (STE-937). Which calls count does not change.
- The skip-baseline capture names three argument mistakes for what they are: a dash word in the sibling's place, an empty argument, and an extra path after a checkout option (STE-938).

Nothing to do on upgrade. One new optional setting, `doc_review.enabled`, defaults to off, and /setup never writes it.

Milestones M_0351b8 (documents reviewed as pages, opt-in and safe to open) and M_f406bd (the open issues close: quieter locks, safer guards, drive skills adopted).

Total test count at release: 32283 tests, 0 failures, 0 errors.

## [3.18.0] — 2026-12-09 — "Second Wind"

### Fixed

- A new project's first gate check no longer fails on the requirements template (STE-924). The link probe (#23) skips HTML comments, which never render, and the template's example no longer looks like a path to a feature file.
- Closing a milestone no longer needs a commit on a red gate (STE-925). A plan archived on the current branch, waiting for its release, is now a note from probe #63 instead of an error. A plan that reached the main branch without a release is still an error.
- A gate receipt now counts when its call is chained after other commands with `&&` or run after a `cd` (STE-926), as long as the shape shows the call ran and printed its own line. Before, the commit and pull-request gates refused those calls and named the wrong cause. A plain call in a Bash call of its own works as before. A hand-written or echoed receipt is still refused, and a receipt that names another checkout is refused with both checkouts named.
- Test runs in the /tdd forks can no longer leave test processes running (STE-927). The new `bounded-run <seconds> <command…>` wrapper runs a test command under a time limit and ends anything the run left behind, including when the wrapper itself is interrupted. Inside the toolkit's own /tdd forks, a bare test command (`flutter test`, `bun test`, `npm test`, `pytest` and the other common runners) is refused, and the refusal prints the wrapped command to run instead. The main session and your own subagents are not affected.
- /setup accepts "no user docs and no API docs" on the first answer (STE-928), instead of refusing and asking both questions again.
- A stage run by an orchestrator now ends by naming the step it continues with, then starts it (STE-929), so a driven worker no longer stops after each stage. This applies only under the driven-run marker; a stage you run yourself still ends with its status block and its offers. The marker is passed only to the stages the orchestrator's chain names and the toolkit calls those stages make. A toolkit skill outside the chain, such as /upgrade or /retro, runs as if you had started it yourself.

Nothing to do on upgrade: no setting or file layout changes. If an agent of yours runs tests inside a /tdd fork, have it use `bounded-run` (the refusal shows the exact command).

Milestone M_29ab3f, a new app's first gates pass and driven runs keep going.

Total test count at release: 31922 tests, 0 failures, 0 errors.

## [3.17.0] — 2026-12-08 — "Clean Hands"

### Changed

- Defect-check plants must change the behaviour (STE-919). The fork instructions name the plants that prove nothing: one that only renames a key, and one that goes red on a timeout rather than at the assertion. A plant hidden by a guard earlier in the code gets its own outcome, masked by guard, instead of reading as a test that does not guard its AC. The test writer checks a comparison by identity before relying on it.
- /implement reviews its own fixes (STE-920). Before a round's fixes, it snapshots the tree with a temporary index, so the fix diff includes files the fix added. Round two reviews the round-one fix diff and lists each concurrency or ordering path it touches, with the test that covers it or `CONCERN: uncovered`. Fixes made after round two get one narrow review of their own diff that can only pass or escalate; there is still no third fix round.

### Fixed

- Fork skills name their agent with the plugin prefix (STE-923), so each fork runs as the read-only or limited agent it names rather than a general-purpose one with every tool. Probes #39, #50, #51 and #54 and a sweep refuse the bare name.
- A /tdd fork never rewrites the shared working tree through git and never starts a background run (STE-916). The new `pre-fork-git-guard` hook refuses stash, reset, checkout, switch, restore and clean from the toolkit's own forks, and pull, rebase and merge without `--no-autostash`. The main session and the operator's own subagents are unaffected.
- Every /tdd fork test run is bounded by a process-group timeout and runs in the foreground (STE-917), and a test releases any reply it holds open before the next one starts, so hung test hosts are no longer left behind.
- The defect check keeps stale Python bytecode out by pointing Python's cache outside the source tree (STE-918), instead of deleting cached files, which the harness's safety check refused.
- The commit subject is checked against the installed commit-msg hook before the approval question (STE-921), so the subject the operator approves is the one that lands.
- The release writer puts a new release below a topmost `## [Unreleased]` section (STE-922), and the release commit body lists the titles of the FRs it ships.

Milestone M_c11bba, forks keep the tree and every fix gets reviewed.

Total test count at release: 31684 tests, 0 failures, 0 errors.

## [3.16.0] — 2026-12-02 — "Read Like Bash"

### Added

- A release checks the shipping milestone's traceability rows before it starts (STE-906). `/ship-milestone` refusal #5 runs `traceability_coverage.ts`, which compares the files each FR's commits touched with the files its matrix row names; a missing file refuses the release and names the one `--write` command that merges it into the row. An FR with no row, or a history the check cannot read, is reported and not graded, and the writer keeps a row's indentation, trailing bytes and cell layout.

### Fixed

- The deps and best-practices skills join the commit-producing list (STE-907). Their approval prompt counts as a commit site, both pages name the right gate module, and a new test fails when a skill folder is on no list.
- A receipt call run through a heredoc, a substitution in an unquoted heredoc, or after a comment is explained as a run (STE-908). A mere mention still gets no near-miss sentence, and no decision changes.
- A receipt call after a `cd` into the plugin-root variable names that variable (STE-909), and a relative front door behind it is read against the plugin root. Accept and refuse decisions are unchanged.
- The commit, PR and outcome gates see runs that bash runs and that the shared reader missed (STE-910): a shell fed a heredoc, a substitution in an unquoted heredoc body, a quote inside a comment, and a partly quoted heredoc delimiter. A call inside a comment no longer counts, `>|` is a redirection rather than a pipe, and a shell fed a heredoc or a `-c` string nested past the reader's limit fails closed for every gate (a substitution nested that deep is still a gap, STE-913).

Milestone M_ef060c, gates that read what bash runs.

Total test count at release: 31480 tests, 0 failures, 0 errors.

## [3.15.0] — 2026-12-02 — "Trunk by Choice"

### Added

- Projects can let chosen commit types land on trunk (STE-900). The opt-in `branching.trunk_ok_types` setting in `specs/settings.yaml` lists the Conventional Commits types a protected trunk accepts without a branch; it defaults to `[ci]`, must keep `ci`, and accepts only the 11 types the commit-msg hook accepts. The new `trunk_ok.ts` reader prints the effective list and falls back to `[ci]` with a note when the setting is malformed or the toolkit is older than `min_dpt_version`. `requireCommittableBranch` takes an optional `trunkOkTypes`, every commit-producing skill but /setup passes the reader's list, and `/spec-write`'s trunk classifier accepts a trunk-OK commit as the sanctioned `committed_on_trunk` terminal. With nothing set, behaviour is unchanged.

### Fixed

- Three spec drifts from v3.14.1 are corrected (STE-901). The gate-capture remedy calls its inline example "the example that follows", and the STE-899 and STE-894 traceability rows name the files their fix rounds touched.
- A command that only quotes or mentions the receipt call is no longer explained as a run of it (STE-902). An `echo` argument, a heredoc body or a `#` comment adds no near-miss sentence; a real run in a non-plain form is still named.
- A refused `cd` prefix is named for its directory problem (STE-903): a directory not in normal form, or one that did not exist or was not a directory when the hook read it, instead of a stray quote or the `&&`. The refusal never prints the directory, and accept and refuse verdicts are unchanged.
- Probes #41 and #64 point at real lines of a JSON-escaped file (STE-904), naming the escaped payload's physical line and saying it was decoded. Both probes grade a CRLF or byte-order-marked block like its plain LF twin.
- The settings `set` refusal recognises real keys under delegated settings and list entries (STE-905), such as `video.config.tts.voice` and `release.files.0.path`, while typos, list elements and keys below a value still get no hand-edit note. `docs/settings-reference.md` gains the missing `release.mode` row.

Milestone M_41a038, trunk by choice, and refusals that read true.

Total test count at release: 30227 tests, 0 failures, 0 errors.

## [3.14.1] — 2026-12-01 — "Fresh Start"

### Fixed

- Gate-receipt refusals name what made the receipt call non-plain (STE-893). A gate run recorded with a `$` variable, a pipe, a trailing command or a redirection was refused with only "no command in this session was read as a run"; the commit, PR and TDD gates now name the first non-plain construct of each front-door call they saw for that gate, including the `${CLAUDE_PLUGIN_ROOT}` spelling the skills use, and show the counted form, the front door in its own Bash call with a literal checkout path. What the gate accepts is unchanged, and the refusal never quotes the command.
- Probe #22 passes toolkit files that are staged and clean (STE-894). Each `git status --porcelain` line is judged on its own columns, so the gate run the commit hook asks for is no longer red just before the commit that fixes it; untracked files and unstaged edits still fail, and their message prints both raw columns. The setup reference and `/spec-write` §7a state the order: stage, then `/gate-check`, then commit.
- The pytest gate runs through uv or poetry when the project root locks with them (STE-895). `detectGate` picks `uv run pytest`, then `poetry run pytest`, then `python3 -m pytest`; a declared `verification.test_commands` still wins, and unreadable totals now print a remedy line naming it with a ready `{ stack, command }` entry the loader accepts, and the exit code is unchanged.
- `/setup` says what a real `run_cmd` commits you to (STE-896). Step 8c, its reference and probe #80's remedy say the drive becomes mandatory and, with no `verify_mode`, blocking, and offer `verify_mode: manual` or `run_cmd: none` as the way out, with `advisory` described truthfully; the setup reference explains the pre-setup commit refusal, and the `set` refusal says hand-editing `specs/settings.yaml` is supported.
- The TDD defect check cannot run stale Python bytecode (STE-897). The implementer's check exports `PYTHONDONTWRITEBYTECODE=1` and removes the planted file's own `__pycache__/<stem>.*.pyc` after every copy into place, trap included, so a same-size plant within one second is no longer graded against the old body.
- Persisted research blocks are decoded before probes #41 and #64 read them (STE-898). A JSON-escaped file, quoted or bare, is decoded only when no line already opens the fence, so a faithful copy of an escaped fork answer passes and a wrong block still fails; `/spec-write` and `/brainstorm` ask for the decoded text.
- A superseded milestone is pointed at `--parked` (STE-899). `/spec-write`, `/brainstorm` and `/spec-archive` name `/spec-archive M<N> --parked` for a milestone new work replaced and that will never ship, and the unshipped-debt remedy for an already-archived plan names the write that parks it, `ship_state: parked` in that plan's frontmatter.

Milestone M_8a3c35, a fresh Python project sets up and ships without workarounds.

Total test count at release: 29298 tests, 0 failures, 0 errors.

## [3.14.0] — 2026-11-30 — "Full Service"

### Added

- `/ship-milestone` runs the external release end to end, and every release commit message comes from one front door (STE-887). `release_commit_message.ts <projectRoot> <planPath> <version> --codename <name> --summary <text> [--spans-file <file>]` prints what `releaseCommitMessage` builds from the FRs bound to the plan's milestone, archived ones included, so a `breaking: true` FR now earns its `BREAKING CHANGE:` footer; bad input refuses in the NFR-10 shape with exit 1. The skill gains an External run paragraph and two step-7 bullets, admitted by name in the AC-STE-618.8 freeze under the operator's 2026-11-29 ruling. A non-breaking files-mode message stays byte-identical to the old template, and it reproduces the v3.13.0 release commit.
- Count parsers for mocha, ava, jasmine, tap, uvu and `node --test` (STE-889). Each is a declarable `verification.test_commands` stack that reads its runner's final summary, counting pending and todo as skips; `tap` and `node-test` share one TAP-comment reader, and `node-test` also reads the spec reporter's `ℹ pass N` lines. The refusal now names the runner `scripts.test` calls before one listed only in dependencies, and its remedy names a ready `{ stack, command }` entry for every runner.

### Changed

- Tidy-ups left after v3.13.0 (STE-890). Every archived plan's FR link resolves again, and a directory-walk test keeps it so; `packageJsonListsVitest` is renamed `packageJsonNamesNonBunRunner`, the unread `TEST_COMMAND_STACKS` export is gone, and `AcPrefixInput` keeps its base type on purpose, with a comment saying why.

Milestone M_569e22, the outside releaser and every runner are fully served.

Total test count at release: 29140 tests, 0 failures, 0 errors.

## [3.13.0] — 2026-11-29 — "House Tools"

### Added

- `release.mode: external` in `specs/settings.yaml` hands the version files to an outside releaser (STE-883). The release writer then rewrites no release file and prints one line naming the mode, and the release-surface agreement check and probe #63 read such a release as vacuous. The loader refuses any other value, `external` with a non-empty `release.files`, and `external` with `docs.changelog_unversioned: true`. A new `releaseCommitMessage` builder adds a `BREAKING CHANGE:` footer for a breaking FR, and the missing-release-files refusal names the key when the root holds a releaser config. The ship-milestone skill text does not use the external run yet; that wiring is a follow-up.

### Fixed

- The gate capture refuses `bun test` when `package.json` names another runner (STE-882). The refusal names the runner it found (jest, vitest, mocha, ava, jasmine, tap, uvu or `node --test`) and a `verification.test_commands` remedy; a `bun test` script keeps the bun gate. A declared `jest` stack now parses Jest's `Tests:` summary.
- The traceability row finds its matrix by heading text, under any section number or none and in any case (STE-884). When it adds no row it returns a reason, and `/implement`'s archival report shows a missing file or heading as a warning row.
- A worker name resolves a relative repository root, so `.` names the folder it points at (STE-885).
- `acPrefix` asks only for a `frontmatter` with an optional `tracker` and `id`, and a value with no frontmatter throws a `TypeError` naming that shape (STE-886).

Milestone M_6802bc, a consumer repo keeps its own runner and releaser.

Total test count at release: 28984 tests, 0 failures, 0 errors.

## [3.12.0] — 2026-11-27 — "Lending Library"

### Added

- Best-practices `select` prints each document's size and sha256, and an entry may declare `max_bytes` (STE-878). An oversized, missing or non-file document prints a `refused:` line in place of its row, and the other rows still print. The TDD test writer, the TDD implementer and the `/implement` lens read the printed documents as reference data, not instructions, and report a `refused:` line as a blocker.
- The best-practices manifest command gains `add` and `remove` legs, and an entry may declare its document's `sha256` (STE-879). Both legs refuse an entry that would not read back unchanged, and leave the manifest byte-identical on any refusal. Gate-check probe #91 `best_practices_digest_match` fails a document whose digest no longer matches, and `select` refuses it.
- `/tdd <FR-id> --tests-provided <path...>` runs from tests the project already has (STE-880). Stage RED dispatches no test writer: it runs the named files, needs one to fail, and halts with `provided-tests-pass` when none does. GREEN runs the named files, reports and resume commands name them, and `/implement` passes the flag through.
- `/spec-write --seed <file>` reads a file as reference data and skips the interview questions it answers (STE-881). Seeded answers are marked in the draft-gate preview, every gate still fires, and an unreadable seed refuses before the first question.

### Fixed

- A `specs/deps.yaml` sibling resolves from a linked worktree (STE-877). Inside a linked worktree, `../<name>` resolves against the main checkout, so `/deps list` and the deps researcher see a sibling cloned beside it. The main checkout, a non-git directory and a bare repository keep today's result byte for byte.

Milestone M_43bc84, specs a product can borrow.

Total test count at release: 28859 tests, 0 failures, 0 errors.

## [3.11.1] — 2026-11-26 — "Fine Print"

### Fixed

- Probe #30 grades the bootstrap commit itself, never a merge that quotes it (STE-873). It picks the newest non-merge commit whose own subject starts with the bootstrap prefix. A commit that only quotes the subject in its body is ignored, and a repository with no such subject passes.
- Probe #63 no longer fails a project that keeps no changelog (STE-874). When the declared release files are readable and hold no `kind: changelog` entry, a `shipped_in` stamp is not matched against CHANGELOG headings, and one notes row counts those stamps. A malformed stamp, unshipped debt and the sibling leg behave as before, and missing or unreadable release files keep the lookup.
- The tracker-write gate's "not a plain invocation" refusal names what made the command non-plain (STE-875). After the quoted command it names the first construct, such as `;`, a pipe or a redirection, from a closed list the hook exports. Which commands pass is unchanged.

Milestone M_4e7874, gate checks that read the whole project.

Total test count at release: 28672 tests, 0 failures, 0 errors.

## [3.11.0] — 2026-11-25 — "Return Address"

### Security

- The tracker-write gate refuses a Teamwork Graph link whose relationship type it cannot place (STE-870). One shared list in the translator holds the five known types; the hook and the live grader read it and keep no copy. Links to goals, projects and web pages still pass with an owned object, and a repository with no shared declaration sees no change.
- A Jira binding may declare its site with `site` and `cloud_id` (STE-871). With either declared, only reads, creates, searches and re-lists from that site count as evidence, writes must name that site, and a `/browse/<KEY>` URL resolves only on that host. A root that declares no site takes the site of a sibling binding the same project, and a create or reuse decision records the site it searched at. The hook, the live grader and `decide --from-transcript` apply one rule. Raise `min_dpt_version` to 3.11.0 when you add either key.

### Fixed

- The live-checkout probe pin stays green between a milestone's archive commit and its release commit (STE-847). It excuses only probe #63's unshipped debt, read through the shared `gradedViolations` predicate; the probe itself is unchanged.
- A test child killed by a signal, stopped by its own timeout, unable to start or cut off at `maxBuffer` is named as such, never as a product failure or a clean pass (STE-872). Every shared bun runner reads its child through one helper. The Jira create-metadata fixtures carry the recorded v2 request fields and a recorded v1 page, and a v2 bug type with no hierarchy level passes only as Bug, Task or Story or with `jira_bug_type_standard: true`.

Milestone M_e8850b, the gate checks every address it is given.

Total test count at release: 28440 tests, 0 failures, 0 errors.

## [3.10.0] — 2026-11-25 — "Both Dialects"

### Changed

- The Jira adapter guide, the skills, the docs and the recorded tool inventory name both Atlassian tool surfaces, v1 and v2, and say to use whichever the session lists (STE-869). Every read that feeds a deciding command states its fields and, on v2, `view: "full"`. `/setup` reads the v2 project style and the create-metadata field list, and the first-turn detector sees a create sent through an execute tool. A test fails when the guide names a tool neither surface has.

### Security

- Writes sent through the generic Atlassian tools `executeWrite`, `executeDestructive` and `executeRead` are gated (STE-866). Such a call gets the verdict of the operation it names, whatever the wrapper. In a repository that declares a shared Jira project, an operation the gate cannot place and any Jira operation under `executeDestructive` are refused, as is an edit that may move a ticket into the project. Listed Confluence and Compass operations pass, and a repository with no declaration sees no change.

### Fixed

- A shipped milestone Epic can be closed, and every other Jira write is graded, through the v2 Atlassian tools (STE-865). One translator turns each v1 or v2 call into one form, and the write gate and its live grader read only that. A call that names its type, parent or project twice, or its ticket by a URL naming a second key, is refused.
- Atlassian v2 answers are read, and an error inside a success is an error (STE-867). The one answer reader takes the `{data: …}` envelope. A definite 4xx proves a create never landed, unless the error names a created key or id, or says the request may have run.
- A tracker-write refusal names the plugin copy that ran a deciding command, with its version, beside the hook's own copy (STE-868). The other copy's receipt still authorises nothing.

Milestone M_b054b1, full support for both Atlassian tool surfaces in the tracker-write gate.

Total test count at release: 26726 tests, 0 failures, 0 errors.

## [3.9.0] — 2026-11-18 — "Read Back"

### Added

- One probe runner prints a fixed row per probe, and the smoke fixtures grade that row (STE-756). `gate_probe_runner.ts <projectRoot>` calls every `/gate-check` probe whose registration takes only the project root, and prints `probe #<N> <probe-id>: <verdict> (<count>)` per probe plus the summary line. The verdict is derived from the probe's own report, never chosen. A test pins the runner's probe set to the registry, so a new probe cannot be skipped silently. `capability_row_assert.ts` gains a `probe-row` expectation, and fixtures 2a, 2c, 3c, 9a and 9b grade the row instead of the model's wording.
- A `--no-tech` run names its legal spec-research skip (STE-752). `/spec-write` and `/brainstorm` emit `spec_research_skipped_no_tech`, registered in the capability keys, so a legal skip no longer looks like a silent one.

### Changed

- A run whose reuse key cannot be computed now prints `outcome: on` and records its outcome (with `key_stable: false`, never reused). An earlier failed outcome keeps refusing the commit until a counted pass, instead of being released as if outcomes were off. This supersedes AC-STE-715.17's "exactly the one announcement line" and "permit as on a switch-off run" (STE-825).
- Gate outcomes stay off by default. The failed-outcome refusal below only grades runs whose receipt carries the key field, so a project that never set `tracking.gate_outcomes.enabled: true` sees no change.

### Fixed

- Probe #14 passes a ticket that is provably not started, and the commit gate refuses a failed gate outcome (STE-825). The not-started carve-out needs the initial lane, no checked task, no lock, and no run-start row or commit showing the work began; an unreadable history counts as started. `pre-commit-gate-check` refuses a commit whose newest counted gate outcome is `fail`, and treats a pending or unreadable outcome call as a refusal until a later counted outcome decides.
- The `/implement` report fits its caps, and fixture 15a grades the whole final message (STE-745).
- `/implement`'s self-review escalates a conflict with the FR instead of editing it, and emits `implement_spec_conflict_escalated` (STE-835).
- The spec-review auditors cite the read behind every file-existence claim, and `/spec-review` re-checks those claims before it reports them (STE-826).
- The commit hooks accept the literal `cd <abs dir> && bun …gate_receipt.ts <gate-skill> <args>` form, with the receipt call last, and a commit that only deletes spec files gets the spec-only pass (STE-791). Every other compound shape, and any variable in the directory or path, is still refused.
- The smoke harness reaches what each fixture names: fixture stubs no earlier step wrote, a real fixture ticket for group 2, setup-template's own refusal for 13a, and an N/A row for group 14 on a headless leg. Smoke children no longer write into the operator's notes or memory (STE-824).

Milestone M_d1e7b1, the fixes from the 2026-11-17 conformance run: the gate is graded by what the probe said, not by how the model worded it.

Total test count at release: 24803 tests, 0 failures, 0 errors.

## [3.8.0] — 2026-11-17 — "Black Box"

### Added

- A toolkit run records the settings it started under (STE-810). Each skill start appends one `dpt-run-start/1` row to `.dpt/ledger/run-starts.jsonl`. The row holds the session, skill, FR, a snapshot of every proposable setting (an unset key reads `"absent"`), the plugin version, the capture registration, and the sha256 of all three. A new `run-start-snapshot` hook writes it on PreToolUse `Skill` and on a UserPromptSubmit that names a toolkit command. It writes nothing when no tracking switch is on, and it fails open.
- Token rows are claimed by the FR whose run produced them (STE-811). The ledger hook splits a session's rows at each recorded run start and claims each part for that run's FR (`claim_source: "run"`). A run claim is settled: it is never demoted to the design bucket, never re-claimed and never carried. Totals per (skill, model) are unchanged, and a session with no run starts writes the same rows as before. `claim_coverage.ts` reports how much of the ledger is claimed.
- Forked child skills' tokens reach the ledger (STE-812). The hook joins each `subagents/agent-<id>` transcript to the parent's `status: "forked"` Skill result. It writes the child's rows per (skill, model, FR) with `scope: "fork"`, and with `complete: false` while the child is still running. The layout is undocumented upstream, so any surprise writes nothing for that child and leaves the parent rows byte-identical. `cost_per_changed_line` reads only parent-visible rows. The trend never shows a partial total silently: each run carries `tokens_scope` (`incomplete`, `parent-only` or `parent+fork`), and a group's tokens cell names how many of its runs are parent-only or incomplete.
- The trend reports each run's own quality signals (STE-814). Every `runs_detail` entry carries its own metrics, signals and notes, computed from that run alone under the project's real tracking switches. A value whose switch is off reads `null` with `<id>: tracking.<key> is off`. A value with nothing to observe reads `null` with a reason, never 0. A shared session feeds every run that claims it, so per-run values do not add up to the pooled cells, which are unchanged.
- A settings change leaves a receipt, and one writer changes the file at a time (STE-815). A successful `/retro` apply writes a `retro-change` receipt listing each key with its old and new value; a failed apply writes none. `writeProjectSettings` takes `specs/settings.yaml.lock` (O_EXCL, a random owner token, stale after 30 s either side of now). It refuses a write over bytes its caller did not read (`expectSha256`), and removes only its own lock. A rollback restores only what a step wrote. A test pins which modules may import the writer.
- A settings change is reverted only against its receipt (STE-816). `propose-revert <root> <key>` proposes the way back from the newest `retro-change` receipt for the key, but only while the file still holds what that change wrote. A hand edit since then refuses. `apply-revert <root> <key> <digest>` goes through the same one-approval-one-apply gate as `apply`. It removes a key that was absent, and every parent it empties, instead of writing a default, and leaves its own receipt with `revert_of`. Reverting `tracking.tool_calls.enabled` changes the switch and nothing else.

### Changed

- The trend's run is one FR and one skill, with its settings (STE-813). `/retro --trend` used to label an FR with the skill of its first ledger row; every skill that claimed rows for an FR is now its own run. Each run names the settings hash it started under (FR match, then a session match on a start row naming no FR, else `settings unknown`). Each group gains `runs_detail` and a per-hash `settings` count. Settings never decide the grouping. The report schema is now `dpt-retro-trend/2`.

### Fixed

- TDD rounds say what they claim to have changed (STE-795). A TDD round's tree change came from the fork's own `tdd-result` block, but was labelled `observed`. It is now `tree_disposition: "claimed"`, and spec-review rounds read not observable.

Milestone M_c46877, self-tuning milestone B: instruments only. Nothing here changes a setting, a default or a gate.

Total test count at release: 24162 tests, 0 failures, 0 errors.

## [3.7.0] — 2026-11-17 — "Red Before Green"

### Added

- A bug's regression test is proved red before the fix (STE-817, external contribution in PR #137 by @vladislavgorbunov-afk). For a `kind: bug` FR, `/tdd`'s test-writer proves each bug case's test RED on the code before the fix and snapshots the tree only after a bug-case RED; the implementer proves the fix load-bearing by undoing it from Stage RED's tree. The `/tdd` and `/spec-review` audits mark a bug test that cannot fail before the fix as `partial`, `/implement` step 14 counts a bug case without that proof as unproved, and the `/tdd` halt report names `--resume-at audit` for a false-RED test-writer halt. `/debug` gains `## A reported bug`: a reported bug is fixed only when a test is RED at its assertion before the fix and GREEN on it.
- `/debug` proves a fix made before its test without committing it. The contributed path told the agent to commit an uncommitted fix to get a ref, a commit nobody approved and the plugin's own hooks refuse. An uncommitted fix is now proved in a fresh `mktemp -d` worktree of HEAD: the other uncommitted work goes in first (untracked files one by one, deletions and renames applied), then the test (RED), then the fix (GREEN), and the worktree is removed whatever the outcome. A file mixing the fix with other work goes back to the operator.

Milestone M_353741, one external contribution and the commit it no longer asks for.

Total test count at release: 23831 tests, 0 failures, 0 errors.

## [3.6.2] — 2026-11-16 — "Plain Reading"

### Fixed

- `/retro --trend` counts post-merge fixes that name the run, and skips what it cannot see (STE-796). `post_merge_fixes` used to count any `fix` commit that touched one of the run's files within 14 days, so shared hub files dominated it. It now counts `fix` commits whose subject or `Refs:` trailer names the run's id, or cites one of its ACs, dated in the 14 days after the FR's `archived_at`. A run whose `archived_at` is not a date makes the value unobservable. When fewer than half of the subjects in the fix windows are Conventional Commits, the value reads `skipped: not observable (history is not Conventional Commits)` instead of a false 0. `waste` now names both `tracking.gate_outcomes` and `tracking.tool_calls` when it skips.
- A shipped milestone's Jira Epic closes when the call carries `actionSource` (STE-797). The Atlassian tools add this attribution key to `transitionJiraIssue` and `editJiraIssue`. The tracker-write gate read it as an extra edit, so a status-only close was refused as "not owned" even with an intact `epic-close` receipt. `actionSource` is now call metadata for the Epic close, the Epic edit and the labels check. The hook and the live grader read one shared key set. The "not a plain invocation" note no longer cites a wrapped deciding command that a later plain run of the same module replaced.

Milestone M_f1e079, three trend defects and one field report about the Epic close.

Total test count at release: 23719 tests, 0 failures, 0 errors.

## [3.6.1] — 2026-11-14 — "Second Look"

### Fixed

- The trend and its upgrade step read their inputs honestly (STE-784). An independent review of 3.6.0 found seven misreadings, all fixed. The two review signals read `skipped: not observable` when the window holds no receipt of their kind, never 0. A session shared by several runs counts its gate runs and review receipts once per window. `time` and `gate_failure_rate` need both `tracking.gate_outcomes` and `tracking.tool_calls`, and a skipped note names every key that is off. A fix commit citing `AC-<FR id>.<n>` names that FR. A rename in a `Refs:` commit records both paths. Groups sort by the next ranked metric when the first is unobservable for both. Waste still reads skipped until TDD rounds record file changes (STE-795). The `retro-priority-default` step refuses a null or invalid `retro.priority`, and a settings-writer throw, instead of reading them as nothing to do.
- An auto-approved spec commit carries its audit token (STE-785). On the marker path `/spec-write` writes `spec_write_commit_default_applied` into the commit body as well as the summary, so probe #45 no longer fails every unattended spec commit.
- The Jira drift probe sees an FR whose ticket is done (STE-786). The new `tracker_listing_query.ts jira <root> <KEY>` prints the listing JQL, widened to every key an active FR binds, so a single-FR ship no longer reads as a `local-orphan` error. `adapters/jira.md` and probe #49 run it.
- A create never reuses a closed ticket (STE-787). The idempotency search now asks for status, and `decide` skips a Done, completed or canceled candidate; a row without status reads as open, as before, so a search recorded before this change no longer matches the printed query. A minted Jira milestone Epic carries every `default_labels` entry, so label-scoped cleanup finds it.
- `git add <spec paths> && git commit` takes the spec-only pass (STE-741). The commit hook grades what the add will stage when it names literal spec files and nothing tracked outside them has changed; broad add forms are graded as before. The receipt-recognition half is STE-791.
- A headless `/implement` keeps going after its gate (STE-788). Step 11 drives `/gate-check` with the driven-run marker and says its report never ends the turn.
- `/conformance-loop` refuses a dirty toolkit tree before it spawns any leg (STE-789), and `/smoke-test` pre-flight #4 writes a fresh `fail` verdict when it refuses, so no leg is graded from a stale verdict.

Milestone M_870603, a second look at v3.6.0: the review findings above plus the high-severity findings of the 2026-11-14 conformance run. The medium and low findings are filed as STE-790 to STE-795.

Total test count at release: 23660 tests, 0 failures, 0 errors.

## [3.6.0] — 2026-11-13 — "Trend Lines"

### Added

- A retro priority order in the settings file (STE-775). `retro.priority` lists `waste`, `tokens` and `time`, each once, in any order, and reads as waste, tokens, time when absent; any other value is refused naming `retro.priority`. The new `retro-priority-default` `/upgrade` step writes the default into a moved `specs/settings.yaml` that lacks it. `/setup` and the `settings-file` move seed the same default into the files they create, so a fresh or freshly moved tree starts current and one `/upgrade` of a legacy tree leaves nothing pending. The step surfaces a settings file that does not parse instead of reading it as nothing to do.
- Reviews record their finding counts (STE-774). With the opt-in `tracking.review_findings` switch on, `/spec-review`, the `/tdd` audit and `/implement`'s code review each record one `review-findings` receipt through `review_findings_receipt.ts record`: done, partial and missing per FR for `/spec-review`, partial and missing for the audit, and concerns per pass for the code review. A receipt holds counts only, never a finding's text, a path or a branch name. The record call is gated on a new `review_findings: on` line the gate receipt call prints; with the switch off every skill makes exactly its v3.5.0 tool calls. A result that does not parse is refused, never counted as zero, and no commit, PR or tracker gate reads the receipt.
- A retrospective shows the trend across runs (STE-776). `/retro --trend [--last N]` reads the last N (default 20) archived FR runs of each skill, changelog category and size bucket. It reports waste, tokens and time as a window median plus the newer-minus-older change, beside four quality signals: gate failure rate, spec-review gaps per FR, code-review concerns per 100 changed lines and post-merge fixes. Columns follow `retro.priority` and groups sort worst first. A value with no recorded input reads `skipped: not observable`, naming the tracking key when one is off; a group under five runs reads `insufficient: <n> runs`; neither ever reads 0. It writes one aliased `dpt-retro-trend/1` report and nothing else, and `retro_proposal.ts` refuses that report.

Milestone A of the self-tuning settings design. Run `/dev-process-toolkit:upgrade` once to write `retro.priority` into an existing moved settings file; it previews the change and applies it only after approval. Turn on `tracking.review_findings` (and the other `tracking` keys) for the trend to have data to read.

Total test count at release: 23538 tests, 0 failures, 0 errors.

## [3.5.0] — 2026-11-12 — "Load Bearing"

### Added

- New tests prove they can fail for their reason (STE-738). During GREEN, `/tdd` plants the smallest bug in the end state each AC's test reads and requires that test to go RED. A test that stays GREEN under two different plants halts in `not-load-bearing` at once, with no retry. This lands external PR #121 on current main. The bun, pytest and flutter parsers read output with SGR codes stripped. A red first bun suite stays red in every summary shape. pytest reads one summary line, preferring the timed one, and flutter counts `H:MM:SS` progress stamps. A halt's Remedy names its resume point alone, and spec-reviewer and audit-round halts resume at `audit`. AC-STE-732.8 and AC-STE-715.18 are amended by name. `skills/implement/SKILL.md` keeps main's bytes except three lines, admitted by name through the AC-STE-722.8 and AC-STE-738.4 freezes: `/implement` accepts `--resume-at` and passes it on to `/tdd`, so the command a halt report names is one that parses. The rest of its new guidance lives in `docs/implement-reference.md`. A pytest capture where every test skipped now reads as zero executed instead of refusing.

The 2026-11-12 three-leg conformance run (jira, then linear and none) found no regression from this change; its findings are tracked separately.

Total test count at release: 23360 tests, 0 failures, 0 errors.

## [3.4.0] — 2026-11-10 — "House Rules"

### Added

- The test capture runs the commands a project declares (STE-730). An optional `verification.test_commands` in `specs/settings.yaml` lists entries of `stack` and `command`. `gate_capture.ts` and `capture_skip_baseline.ts` run each one in order through the bounded supervisor and sum the counts. A command with no readable count, or one killed on its bound, refuses the whole capture; a partial sum never stands. Without the key, both behave as v3.3.0.

### Changed

- A spec-only commit needs no gate run, and a worker's own spec review vouches for the pull request its owner opens (STE-733). `pre-commit-gate-check` permits a plain `git commit` that is the command's only step, in one clean checkout, when every staged path is a spec file. A sibling `git add`, an environment prefix such as `GIT_INDEX_FILE`, a global `-c` or `--config-env` option, `-a`, `--amend` or a pathspec gets today's rule. `pre-pr-spec-review` accepts another session's spec-review receipt only when it records the HEAD being opened (which equals the remote head), the tree is clean with nothing staged, and that session's own transcript shows the spec-review Skill call and the front-door announcement of the receipt's current digest. `docs/hooks-reference.md` names both carve-outs and their residuals, including that a transcript planted inside the projects root, by the opening agent itself among others, is trusted: the same trust class as v3.3.0.

### Fixed

- The planning repository can edit its Jira Epic's description and summary after an exact `Edit <KEY>` answer, and a ticket fetched in the session proves its own ownership (STE-729). `epic_edit.ts` reads the plan from HEAD and requires the index and working tree to match it, so a plan that is only staged never passes; it checks that the plan binds the Epic and records `container_origin: minted`, which `/spec-write` now writes. `epic_close.ts` reads its plan the same way. Every other Epic write stays refused, and nobody hand-builds a `ticket.json` any more.
- Lock commits carry only the lock (STE-731). `claimLock`, `releaseLock` and `cleanupStaleLocks` commit with `--only`, so other staged files stay staged and out of a lock commit. A lock's branch is matched exactly, never by substring, locally and on remotes. A new `lock.ts` front door runs claim and release and refuses an unsafe lock id; `/spec-archive` and `/implement` release locks after their archive commit.
- The test capture reads Vitest, Cargo and Playwright counts, and refuses another runner's output (STE-732). Three new parsers, colour-tolerant, join `test_commands`; a root `Cargo.toml` runs `cargo test`; a Vitest `package.json` refuses with a remedy naming `test_commands` instead of running bun. A Vitest run with failed test files, a Cargo run whose test binary crashed (`error: test failed` or `process didn't exit successfully`), and a Playwright run with interrupted or not-run tests never read green. The bun and pytest parsers refuse output carrying another runner's full summary.
- A bug found after ship and before merge has a named route (STE-734): a new patch milestone on the same branch. Probe #27's collision remedy names it first.
- The spawn allow-list probe grades only repositories that carry the smoke-test spawn scaffold (STE-735); elsewhere it reports why it skipped.
- Archived plans keep working FR links, including `#fragment` and `?query` suffixes, and `/spec-archive` and `/implement` move the plan before they rewrite them (STE-736). `verify_mode: required` is still refused but now says to use `blocking`; probe #45 checks plural `write FRs` subjects; the visual check names a route around a loopback refusal.
- Signature extraction reads a TypeScript project one folder below the root, and a Rust project gets a warning naming the stack instead of a silent empty page (STE-737).

Total test count at release: 23163 tests, 0 failures, 0 errors.

## [3.3.0] — 2026-11-08 — "Proof of Work"

### Added

- One settings section can ask the gate to reuse a proven result, and a probe refuses anything else (STE-723). `optimizations.gate_commands` in `specs/settings.yaml` takes `reuse` or `run`, and is `run` when absent. It reads `reuse` only when `tracking.gate_outcomes` is on and the section is valid, and nothing turns that key on for you. The loader admits the section as a closed set, so an unknown or refused knob name, such as `code_review` or `code-review`, refuses that section's reads and reads as `run`. The new probe #90, `optimizations_reuse_only`, names the reason: `unknown-knob`, `unknown-value`, `never-reusable`, `not-a-mapping` or `requires-gate-outcomes`. On a tree with no section it is vacuous. `/retro` can propose the knob when `gate_rerun_unchanged_key` tripped, and applies it only on an explicit approval.
- The gate can skip a deterministic command whose pass it has vouched for on identical input, and it proves that itself (STE-724). With the knob on, `gate_reuse.ts run <root> <label> -- '<command>'` recomputes the full key on the spot: the commit, a clean tree with no index entry hidden by `--skip-worktree` or `--assume-unchanged`, the toolchain and toolkit versions, the gate commands, the settings and the command text. The newest step this session vouched for on that label and key decides. It must be a pass, no newer failed step for that label may be stored on that key or on a null key, and its run's latest gate outcome must be a key-stable pass that lists it. Otherwise the door runs the command and records one `gate-step` receipt. The command's stdout and stderr go to a step log under `.dpt/ledger/gate-steps/<session>/`, and the door prints one line naming the exit, the summary and the log, so a command cannot print evidence for itself. On a failure, read the log. A reused command reports the stored run's numbers. The code review and every probe always run. No commit or pull request gate reads a step receipt.

### Changed

- The skills that demand a fresh gate say when a proven reuse counts as fresh (STE-725). With the knob on, `/simplify` skips its gate re-run only when the new `gate_reuse.ts verdict` prints `clean`. `/implement` and `/gate-check` say a command reported `(reused)` counts as fresh because its key was recomputed, and that the code review never is. `docs/patterns.md` gains Pattern 32, Reuse of a Proven Result. With the knob off, which is the default, the toolkit behaves as v3.2.0, with two named differences. Probe #90 is new, so the conformance-probes summary counts one more probe and one more vacuous probe. `project_settings.ts get optimizations` now answers `{"gate_commands": "run"}`, and the unknown-section `Remedy:` list names `optimizations`.

### Fixed

- A failed gate step can no longer be shadowed by an earlier pass (STE-724). Claude Code records a non-zero exit as an error result, so a failing step was never vouched, and the door reused the earlier pass while `verdict` said `rerun`. The door now counts a fail without a vouch: a stored failed step newer than the pass, or an error-shaped door call for the same label after it, makes the command run again. A failed step stored with a null key, because the failing run changed the tree, counts too, so a piped or backgrounded call that was recorded as a success cannot hide the fail. A fail on a different non-null key is another tree and does not block.
- A tracked edit hidden from `git status` by local git state no longer earns a reuse (STE-724). The clean check now runs with `core.fsmonitor` and `core.untrackedCache` off and no optional locks, and gives no key when a clean, smudge or process filter applies to a tracked path or `core.ignoreStat` or `core.checkStat=minimal` is set. It also forces `core.trustctime=true`, `core.checkStat=default` and `core.fileMode=true`, so a local config cannot hide a same-size, time-restored edit or a mode change, and forces `core.ignorecase=false` and `core.precomposeunicode=false`, so the macOS defaults cannot hide a case-only or NFC/NFD rename made with plain `mv`. The key is also computed again after the run, and a run that left the tree changed is never reused. Reuse protects against stale evidence in ordinary use. It is not a defence against an agent or user that deliberately hides edits or disguises failures. The named residual remains, as `docs/settings-reference.md` lists it: git-ignored paths such as a local `.env`, `node_modules` and build output, runtimes other than Bun, inputs outside the repository (a sibling checkout reached through a `file:` link or a symlink, a local database or service, the clock), a line-ending-only edit that `eol` or `core.autocrlf` normalises away, an edit made and reverted within one run, git state set through the environment, a fail from running the gate command by hand outside the door, which does not block reuse, and a child appending to the door's stdout by path (the darwin task output file), which vouches nothing and so fails safe.
- A step whose result Claude Code also copied into an `api-request-blob` record is still vouched (STE-724). Claude Code 2.1.319 writes that copy, which has no `toolUseResult`, ahead of the real result record, and the door read the first copy, so a share of real passes were never vouched and always ran again. The door now vouches from the real record, preferring the one that carries `toolUseResult`, and never from a blob copy; a fail on any copy still counts.

Total test count at release: 22580 tests, 0 failures, 0 errors.

## [3.2.0] — 2026-11-07 — "Hindsight"

### Added

- A retrospective command grades a run's trace against fixed rules (STE-719). `/retro [<milestone> | <fr-id>]` reads the timeline, capture rows and token ledger a session can see, and grades four rules: `slow_gate_run`, `gate_rerun_unchanged_key`, `zero_yield_round` and `cost_per_changed_line`. Each rule has a fixed threshold in code and reports `tripped`, `clear` or `skipped: input not observable` with a reason, never `clear` from missing data. It writes one ignored report under `.dpt/ledger/retro/`, with sessions stored only as aliases. Running it by hand always works; the new `retro.enabled` key (off by default) only decides whether close-out offers it.
- Bug report payloads can hide home paths, session ids and branch names (STE-720). `/report-issue --redact-identifiers` runs a second pass after the secret scrub: home paths become `~`, session ids become `s<N>` aliases shared across every file, and branch redaction is best-effort: every branch the repository knows, other than `main`, `master`, `develop`, `trunk` and `HEAD`, becomes a short hash (`branch-<8 hex>`) in the forms the pass recognises, and every form takes the same hash. Those forms are the name standing as its own token, including after `refs/heads/`, a remote such as `origin/`, a `/tree/` or `/compare/` link, at the start of a line of recorded output (after a JSON `\n`, `\t` or `\r`, or after an ANSI colour code), and inside a worktree path such as `<worktree>/<branch>/src/a.ts`; its URL-encoded (`%2F`) and JSON-escaped (`\/`) forms; and a Claude project-folder slug such as `<config>/projects/-~-<worktree>-<branch>/`, where `feat/x` reads `feat-x`, under `.claude*`, `.config/claude` or the `CLAUDE_CONFIG_DIR` root, or alone on a line as `ls` prints it. Known gaps: other percent-encodings (`%3A`, `%20` and the rest), double-escaped JSON, a name wrapped in markdown emphasis such as `_<branch>_`, and over-redaction of a short branch name that is also an ordinary word, so check the preview before publishing. Without the flag a report is byte-identical to v3.1.0.
- A retrospective can seed a bug report and travel with it to brainstorm (STE-721). `/report-issue --from-retro <file>` takes a saved retrospective as the suggested answer to each of the four prompts, which are all still asked. It always runs the identifier pass and uploads `retro.json` as a fourth file, which `/brainstorm` reads back.
- Close-out offers a retrospective only when a rule tripped (STE-722). With `retro.enabled` on, `/implement` and `/deliver` ask once at close-out when at least one rule tripped. The switch rides the close-out calls the toolkit already makes, so with it off a close-out makes exactly the v3.1.0 tool calls and prints exactly its lines.
- A retrospective can propose a settings change the operator must approve (STE-728). When a rule skipped because a recording setting is off, `/retro` proposes turning that one setting on, with the evidence and a digest. The change is applied only after an explicit answer to its own question, checked against the session transcript, and each approval admits one apply. It can only turn a `tracking` recording on, never a gate off.

### Changed

- The out-of-scope list stops ruling out what the toolkit ships (STE-718). The new-slash-command and multi-agent lines are struck with a dated note; the fast-track line is kept, with a note saying why nothing here skips a gate.

Total test count at release: 22166 tests, 0 failures, 0 errors.

## [3.1.0] — 2026-11-06 — "Flight Recorder"

### Added

- A measured record of what tool-call hooks and the session log can see (STE-714). `specs/notes/ste-714-hook-payload-measurement.md` holds payload keys, failure cases, fork timing and a D1–D6 decision table from live runs: calls inside a forked skill carry `agent_id`, no field carries an exit code, a fork's token use lands only in its own `subagents/` file, a Skill call's PostToolUse fires when the skill launches, and a project-local hook fires. Scrubbed payloads and transcript slices ship as fixtures, guarded by a synthetic-identifier scan.
- Gate receipts can record whether the gate passed and the exact input it graded (STE-715). Behind `tracking.gate_outcomes` (off by default), the run receipt carries a reuse key over the commit, the working tree, the toolchain and toolkit versions, the gate commands and the settings. A new `gate_receipt.ts outcome` verb records pass or fail with `key_stable`. No commit or pull request gate reads an outcome. With the switch off every receipt, line and tool call is as in v3.0.0, and the outcome verb is silent.
- An opt-in capture hook records each Bash and Skill call as a privacy-safe row (STE-716). Behind `tracking.tool_calls` (off by default), it writes the call class, the toolkit skill name, tree digests on commits and Skill calls, and staged diff counts. It never writes command text, paths or branch names. It is never bundled: `hooks/hooks.json` is unchanged, and only an approved opt-in registers it in the user's own `.claude/settings.local.json`, pinned to the installed plugin version. The `capture-registration` upgrade step adds or removes it on approval, and `/setup --template` drops capture entries from copied settings.
- A timeline reader derives call timing, review rounds and gate runs from the session log (STE-717). `tool_call_timeline.ts` joins the transcript with capture rows and outcome receipts, and reports a field it cannot see as `not-observable`, never as zero. A forked round's result is read from its task notification. For a user who registered capture, the session-end hook saves the timeline next to the capture rows.

### Changed

- `/gate-check`, `/tdd` and `/spec-review` run the outcome call only when their receipt call printed `outcome: on`, so with the switch off they make exactly the v3.0.0 tool calls.

Total test count at release: 21516 tests, 0 failures, 0 errors.

## [3.0.0] — 2026-11-05 — "Home Base"

### Breaking changes

- A fresh `/setup` writes project settings to `specs/settings.yaml` and a slim CLAUDE.md (STE-710). The CLAUDE.md template no longer carries `## Docs`, `## Token Stats`, `## Release Files` or the commented Task Tracking, `milestone_scan_fetch`, Verification and Orchestration blocks; it gains a `## Project Settings` section whose pointer says the settings need toolkit 3.0.0 or newer. In a tracker mode CLAUDE.md also carries a generated binding stub for pre-3.0 hooks, removed in 4.0. Projects that have not moved keep reading and writing their CLAUDE.md headings through 3.x, with no change in behaviour.

### Added

- One settings file and one loader (STE-706). `specs/settings.yaml` holds every setting the toolkit reads, with closed key sets and a `min_dpt_version` floor. `project_settings.ts` reads it, or the old CLAUDE.md headings, tracker config and video files on a tree that has not moved, and refuses a tree with settings in both places. A foreign `specs/settings.yaml` (no `min_dpt_version`, and no `schema_version` beside a toolkit section) is ignored. Its `mode`, `get` and `set` front door serves code; skills keep reading the mode from CLAUDE.md.
- An upgrade step moves every setting into the settings file (STE-711). The `settings-file` migration moves each CLAUDE.md section, the standalone `milestone_scan_fetch:` line, `specs/tracker-config.yaml` and the video files, then removes each old copy, replaces shipped template comments with one pointer and writes the binding stub. Anything it cannot move faithfully is refused by name; a second run changes nothing.
- An opt-in upgrade offer at close-out (STE-712). With `close_out.upgrade_offer.enabled: true`, a standalone `/implement` and a `/deliver` run offer the pending `/upgrade` once. Off by default; with it off nothing is printed, asked or called.

### Changed

- Every settings read goes through the loader (STE-707). Each reader keeps its signature and now gets its value from `loadProjectSection`, so a value reads the same from either home, and citations and remedies name the file the value came from.
- Skills keep reading the tracker mode from CLAUDE.md, which the binding stub now carries (STE-708). The skills' prose mode read is unchanged and makes no extra call; the probe #21 migration helper now moves stray keys to a `## Tracker Notes` prose section.
- The settings file marks a tree as toolkit-managed, and the gate probes grade it (STE-709). Probes #18, #19, #21, #22, #25, #52, #69, #74, #80 and #87 gain a settings-file arm, and probe #25 grades the binding stub byte for byte.
- Recorded decisions, docs and test pins follow settings to their new home (STE-713). Reversed decisions carry dated supersession notes, NFR-2 gains its v3.0.0 amendment, the docs name the settings keys, and a defaults-unchanged test pins that a tree with no settings file behaves exactly as v2.101.5.

### Fixed

- A second `/upgrade` no longer breaks a moved tree that kept prose under `## Verification`. The `verification-run-keys` step wrote `run_cmd: none` back into CLAUDE.md, leaving settings in two places; it now skips any tree whose settings live in `specs/settings.yaml`. A new test walks the whole registry twice with prose kept under each moved heading.
- A `milestone_scan_fetch:` line, or a section key, inside an HTML comment now moves with the rest. The v2.101.5 readers read such lines, so the move takes the value and removes only that line from the comment; a line that also opens or closes the comment is refused by line.
- A project's own `specs/settings.yaml` that only shares `schema_version` is foreign again. A tree that never ran `/upgrade` reads, gates tracker writes and records token stats exactly as v2.101.5.
- A typo in one section of `specs/settings.yaml` breaks only that section's readers. The token ledger reports a settings refusal on stderr instead of stopping silently.
- An unreadable `specs/settings.yaml` is refused by name instead of reading as absent.
- `scripts/migrate-task-tracking-add-workspace.ts` prints a settings refusal instead of a stack trace.
- `writeProjectSettings` keeps a CRLF settings file, and a CRLF CLAUDE.md's binding stub, CRLF on the lines it writes.
- A `/setup --template` copy refuses instead of replacing a target's own (foreign) `specs/settings.yaml`.
- A project's own `specs/settings.yaml` beside an un-upgraded CLAUDE.md is ignored unless it has a column-0 `min_dpt_version:` line, even when it shares a toolkit section name, does not parse, or cannot be read. Readers, tracker-write gating and token stats match v2.101.5, and `/upgrade` names the file and refuses to move until it is renamed.
- The same holds on a repository the toolkit never set up, and on a tree whose own `## Project Settings` heading sits beside `## Task Tracking`. Only a CLAUDE.md that carries the pointer line `/upgrade` or `/setup` writes makes a tree migrated, where an unreadable or unmarked settings file is still refused. A migrated tree that lost both its `## Project Settings` section and `min_dpt_version` now refuses instead of reading defaults, as long as CLAUDE.md keeps the generated tracking stub or the move's settings comment.
- `/upgrade` stages every file its steps change. On a moved tree the Linear team-key repair now reports `specs/settings.yaml`, and the milestone-plan rename reports the old path it removed.
- Tests now grade the loader's own closed key sets (no new knob), the shipped `/setup` steps (no `new` key written), a leftover section that keeps prose, the move's single pointer, and legacy parity against values captured from v2.101.5.

### Migration notes

Run `/dev-process-toolkit:upgrade` to move an existing project's settings into `specs/settings.yaml`; it previews the change and applies it only after approval. Until then the project keeps working from its CLAUDE.md headings.

Total test count at release: 21182 tests, 0 failures, 0 errors.

## [2.101.5] — 2026-11-04 — "Borrowed Time"

### Fixed

- The token-stats bridge stays off when the session's own brainstorm was shared (STE-726). `filterRowsForFR` now decides whether to bridge from the session lineage instead of from the rows it has just selected: any lineage `dev-process-toolkit:brainstorm` row, in any claim state (unset, another FR's id, or `design/exploration`), turns the bridge off. A spec run that writes several FRs from one session no longer borrows unrelated earlier brainstorm sessions for its second and later FRs; a lineage with no brainstorm row is bridged as before.
- The legs-selector spawn test keeps its stub legs alive until the fence counts them (STE-727). The `runSpawnFence` harness in `tests/m121-ste-447-legs-selector.test.ts` holds its `claude` stub on a release file that the script touches after the Phase A fence prints its `launched=` line (capped under 10 s), and every spawn case asserts `launched=<k> live=<k>`. Instant-exit stubs had made the fence's live-count read `live=0`, abort and delete every pidfile, which turned two tests red on trunk; the fence itself is unchanged.

Total test count at release: 20192 tests, 0 failures, 0 errors.

## [2.101.4] — 2026-11-03 — "Loose Ends"

### Fixed

- The Epic close checks that every listed child belongs to the Epic (STE-701). `epic_close.ts` check (d) now accepts a child row only when its `fields.parent.key` names the Epic, compared without case; a row with no parent, a null or keyless parent, or a bare-string parent is refused as parent-missing and named apart from rows naming another Epic, with no receipt written. `isStatusOnlyTransition` now also requires a string `issueIdOrKey` and a present `transition`, the `/ship-milestone` close step names the children query (`parent = <P>-<N>` with `parent` requested), and one test pins the tracker-write hook and the live grader to the same verdict on one session.
- The pull request gate's archive-only pass grades the branch the pull request opens (STE-702). The pass now also needs `git ls-remote` to show the remote branch at exactly the local `HEAD`, so code pushed from another clone no longer rides a stale local archive-only diff; a detached HEAD, a missing or diverged remote branch, or a failed lookup withholds it. `pr_target_repo.ts` exposes every distinct base a command names and the hook grades each one. The lookup runs last, bounded to 4 s and non-interactive, so a silent remote cannot hang the hook.
- The token-stats bridge claims only a brainstorm that wrote no specs of its own (STE-703). `claimRowsForFR` skips any session holding a `dev-process-toolkit:spec-write` row, so a fresh spec run no longer adopts earlier sessions' design work; an older eligible brainstorm is still bridged.
- A ticket create is decided from the searches the session actually ran (STE-704). `create_idempotency_probe.ts decide` takes `--from-transcript <transcript_path> <tool_use_id>...`, reads each named search call and its result from the session log through the shared reader, and accepts only calls whose input equals the printed query (plus the page cursor, and `cloudId` on Jira); anything else refuses with `page-violates-query`, and page files beside the flag are refused unread. The adapters and `/spec-write` order the transcript form; the file form stays for callers outside a session.
- The docs name the archive-only pass and stop calling the session-blind leg the only one (STE-705). Every surface describing the commit or pull request gate now names the archive-only pass and points to `docs/hooks-reference.md`, the two false "only" claims are rewritten to name both evidence-free legs, and the allowed-edit list matches the classifier.

Total test count at release: 20186 tests, 0 failures, 0 errors.

## [2.101.3] — 2026-11-02 — "Closing Time"

### Fixed

- A shipped milestone's Epic can be closed from the repository that planned it (STE-699). `/ship-milestone` ordered closing an Epic-keyed milestone's Epic, but the tracker write gate refuses any write to an Epic, so the step could never run. A new receipt front door, `epic_close.ts <projectRoot> <EPIC-KEY> --children <listing>`, writes an `epic-close` receipt only when four checks hold: the plan is tracked in the git index, it shipped by the plan/ship coherence rule (read from the index), every `spans_repos` sibling is idle, and every child in the listing is done and parented to that Epic. With the receipt announced, the gate and the live grader admit a status-only `transitionJiraIssue` on that key and nothing else; the container refusal now routes to `epic_close.ts`, and the `/ship-milestone` close step runs the listing, the front door, then the transition.
- An archive-only commit or pull request needs no fresh gate or review run (STE-700). A shared classifier, `archive_only_change.ts`, says a change set is archive-only when every change is an FR or plan rename into `archive/` carrying only the archive edits (status and `archived_at`, plan ticks, an appended Implementation notes section, the token-stats block) or traceability rows appended to `specs/requirements.md`. The commit gate passes a plain `git commit` of such an index when the working tree matches it, and the PR gate passes when the branch diff from its merge-base is archive-only; everything else is graded as before. The classifier forces rename detection and full context, fails closed on anything it cannot grade, and now owns the spec-path rule the `/tdd` commit hook used to keep privately.

Total test count at release: 20087 tests, 0 failures, 0 errors.

## [2.101.2] — 2026-10-27 — "Single Copy"

### Fixed

- The tracker write gate reads a call written twice as one call (STE-696). Claude Code can write one tool call or one tool result twice under the same id. The commit gates already read the copies as one call, but the tracker write gate had its own reader and counted each copy, so one decide receipt could authorise two creates and one create could spend two receipts. The STE-695 merge-by-id rule now lives in one exported session-library helper, `firstCopies`: earliest line, first parseable stamp, id-less records never merged, first result copy decides. `scanSkillCalls` and the gate's `scanAnnouncements`, `createsBefore` and `priorCreates` all read through it, and a Skill call's later `is_error` copy no longer retires a call whose first result succeeded. The gate still reads message content only; the bare top-level record stays opt-in for the Skill scan.
- An interactively approved spec commit passes the post-hoc drift probe (STE-697). Probe #45 accepted only the two markers the headless path writes, so a spec commit the operator approved by hand failed the gate. /spec-write now writes `spec_write_commit_operator_approved` into the commit body on an interactive `y`, and on no other path; the probe accepts it as a third legitimacy marker and names all three in its message and remedy.
- A token claim survives the next session-end capture (STE-698). The capture hook re-derives a live session's ledger rows on every Stop and SessionEnd, and `writeSessionRows` dropped their `claimed_by` along the way, so the release rollup found no rows for an FR claimed mid-session. Each fresh row now inherits the claim of the dropped row with the same skill and model, design-bucket demotions included; other sessions' rows stay byte-identical.

Total test count at release: 19924 tests, 0 failures, 0 errors.

## [2.101.1] — 2026-10-26 — "Said Twice"

### Fixed

- A tool call written twice is read as one call (STE-695). Claude Code can write one tool_use as two records under the same id, one stamped and one not. The commit gates read the untimed copy as a second call, so a /tdd run's window closed before its own receipt and a valid commit was refused as `between-windows`. `scanSkillCalls` now merges Skill-call records that share an id into one call, at the earliest line and the first parseable stamp; id-less calls are never merged. A duplicated receipt mint keeps its first line, and each mint result is graded once per tool_use_id. All three command gates (commit gate-check, commit TDD, PR spec-review) read duplicates this way, and the session library still reads the transcript once. The tracker-write gate's own reader is unchanged.

Total test count at release: 19829 tests, 0 failures, 0 errors.

## [2.101.0] — 2026-10-22 — "Off Switch"

### Added

- A user can switch the tracker write gate off for themselves (STE-693). The plugin declares a `userConfig` option, `tracker_write_gate`, with the values `enforce` and `off`; the default is `enforce`. Set it with `/plugin configure dev-process-toolkit`. With `off`, the hook permits the write and prints one stderr line naming the tool and every key it did not check. Any other value enforces and is named. Measured live on Claude Code 2.1.308: only user settings reach the hook. A project settings `env` block naming the variable also reaches it, so the hook treats `off` as `enforce` there and names the file, and an unreadable settings file counts too. It looks in the session's launch directory (`CLAUDE_PROJECT_DIR`) as well as the working directory, since Claude Code loads project settings from the launch directory. A repository with no shared container stays silent whatever the setting. `/gate-check` probe #89, `tracker_write_gate_setting`, reports the effective setting in one row.

### Changed

- A typed answer naming the key adopts the ticket (STE-694). On an `Adopt <KEY>` question, a typed answer counts as consent when it names the key as a whole word, opens with adopt, yes, approve, post or go, and holds none of skip, no, not, don't, dont, cancel, never or an n't contraction (won't, isn't …). An answer naming any other ticket key withholds too. The rule lives once, in `typedAdopts`, which the hook and the live grader both reach through `perQuestionConsent`. `Import`, `Join`, `Create`, `Skip` and the answers block keep the exact label, and the refusal remedy says so.

Total test count at release: 19646 tests, 0 failures, 0 errors.

## [2.100.1] — 2026-10-22 — "Second Look"

### Fixed

- Base-relative tests read the shipped grammar and imports (STE-692). The sibling ship gate's stamp guard counts a stamp literal in either shipped form, `v<X.Y.Z>` alone or the shared grammar that admits `unreleased`, through one regex on main and in the tree, so merged main no longer fails a guard about its own previous self. The numeric-door control copies the transitive relative-import closure of its modules from a pinned commit, never from `merge-base HEAD main`, which equals HEAD once merged. A merged-tree simulation and mutation controls keep both honest.

Total test count at release: 19418 tests, 0 failures, 0 errors.

## [2.100.0] — 2026-10-22 — "Not Yet Numbered"

### Added

- A release can close a milestone without a version (STE-689). A new `## Docs` flag, `changelog_unversioned`, is for projects whose git tags and CI own the version. Under it, `release_config.ts <root> unreleased` merges the milestone's entries into `## [Unreleased]` by category, idempotently, and reports every other release file as skipped. The writer refuses when the version slot and the flag disagree. `/ship-milestone` documents the unversioned run: branch `release/<milestone>-unreleased`, stamp `shipped_in: unreleased`, and a migration pre-flight that checks registry presence only.
- An unreleased ship stamp counts as shipped (STE-690). `shipped_in: unreleased` joins the one stamp grammar. Plan/ship coherence and its sibling leg, the resume classifier, ship-readiness, release-surface agreement, the live-proof gate and the `Spans:` footer accept it only where the project, or the sibling, declares the flag. Without the flag it stays a corrupt stamp, and the remedy names the flag. `stampShippedIn` writes the sentinel verbatim and still refuses any other non-version value.

### Fixed

- A numbered Jira milestone has no children to grade (STE-691). Under a Jira shared binding, a numeric `M<N>` milestone has no Epic, so refusal #4's front door no longer demands `--children` for it. It prints `children=none (no container)` instead. Keyed Jira milestones and every Linear milestone still refuse without a listing.

Total test count at release: 19386 tests, 0 failures, 0 errors.

## [2.99.2] — 2026-10-21 — "Short Fuse"

### Fixed

- Nested test runs and the gate carry hard time limits (STE-685). Every test that starts a nested `bun test` now goes through one shared runner with a 300 s timeout, SIGKILL, the parent's own bun, and a depth guard that refuses at 3. A sweep test keeps direct spawns from coming back. The gate root's `bunfig.toml` sets a 30 s per-test budget, enforced by a `setDefaultTimeout` preload because bun 1.3.14 parses `[test] timeout` but does not apply it.
- Test waits and product child processes are bounded (STE-686). The STE-594/595 harness waits are async and their `ps` calls time out, so bun can stop a test that overruns. typedoc, the falsifiability assertion and the spawn receipt's ownership check stop at their bounds with SIGKILL. The gate run is bounded at 40 minutes and escalates SIGTERM to SIGKILL on its whole process group, so a runner that ignores SIGTERM still ends. `gate_capture.ts` names every failing test from the run's own report, says so when the report cannot be read, and reports a run killed on its bound. `docs/implement-reference.md` carries the capture recipe for a stalled gate.
- The supervisor mints the spawn receipt a worker cannot (STE-687). With no fifth argument, the receipt printer finds agent-toolkit's `owned.py` through the plugin registry, directory source first, and refuses by name when none resolves. `/deliver` has the supervisor run it and hand the line to the worker, which pastes it verbatim.
- The bug FR guide says a TODO regression fails probe #88 (STE-688). `docs/resolver-entry.md` § Bug FR body now states that a `Regression:` criterion with no body, or only a TODO marker, fails the gate until a test is named.

Total test count at release: 19260 tests, 0 failures, 0 errors.

## [2.99.1] — 2026-10-21 — "Fine Print"

### Fixed

- Gate-check probe #88 now grades each bug section where it belongs (STE-681). Steps to reproduce, Expected and Actual must sit under `## Requirement` and Root cause under `## Technical Design`; a section found anywhere else is reported as misplaced, naming where it was found. A `Regression:` criterion with no body or only a TODO marker no longer counts, so a freshly imported bug stays red until someone names the test. Fenced code is never read as a heading or a criterion. Import moves a Root cause the ticket supplies under `## Technical Design`, and Schema Q lists the `kind` key.
- Import refuses a ticket it cannot read for bug detection (STE-682). When no readable answer holds the ticket, or the answer lacks the Linear `labels` list or the Jira issue type name, the import stops in the NFR-10 shape before any file or tracker write, instead of filing a possible bug as a plain FR.
- The bun test-count fallback stops subtracting skips twice (STE-683). Output with no `Ran N tests` line now totals pass, fail and skip, so stage evidence reports the real pass count.
- The `--bug` issue-type check runs before a new milestone Epic exists (STE-684). The Jira Epic key is optional; without it the check still grades the type and names "the new milestone Epic". `/spec-write` orders the check before the Epic is created.

Total test count at release: 19157 tests, 0 failures, 0 errors.

## [2.99.0] — 2026-10-21 — "Field Report"

### Added

- `/spec-write --bug` files a bug as a bug (STE-679). The flag writes `kind: bug` into the FR frontmatter and defaults `changelog_category` to `Fixed`; `Security` is the only other category it accepts. The body asks for steps to reproduce, expected and actual results, the root cause and a `Regression:` acceptance criterion, and `--bug --no-tech` asks only the observable questions. In tracker mode the run first proves the bug type exists, by exact name: a Jira issue type that can sit under the milestone Epic (`jira_bug_issue_type`, default `Bug`), or a live Linear label (`linear_bug_label`, default `Bug`). A missing type refuses before any tracker write or file. `decide --bug` then carries the type in the create payload, and the Jira create step files it as that issue type.
- Bugs imported from the tracker stay bugs, and the gate grades them (STE-680). A Jira ticket whose issue type is the bug type, or a Linear issue carrying the bug label, imports as `kind: bug` with `changelog_category: Fixed`, from a fetched ticket or a listing page alike. Its body gets TODO bug sections and a TODO `Regression:` criterion unless the ticket already supplies them. New gate-check probe #88 `bug_fr_shape` fails an active bug FR that lacks any of those pieces, a bug whose category is not `Fixed` or `Security`, and any `kind:` value other than `bug`.

### Known defects

- An imported TODO `Regression:` criterion satisfies probe #88's regression check, because the probe checks only that an AC begins `Regression:`. The TODO bug sections still keep the imported FR red.
- Import fails open on a ticket answer it cannot read: the FR imports as a plain FR, not a bug. The ownership check already refuses an unreadable ticket on the join path.

Total test count at release: 19063 tests, 0 failures, 0 errors.

## [2.98.1] — 2026-10-19 — "Common Ancestor"

### Fixed

- A merge or rebase commit is graded on its own changes (STE-676). While a merge or rebase is in progress, the pre-commit `/tdd` guard waives a staged test or FR file whose bytes equal a `MERGE_HEAD` or `REBASE_HEAD` commit, or git's own merge result (`AUTO_MERGE`, else `git merge-tree`). A waived-only commit passes with one visible `Reminder:` and exit 1, never silently, because a hand-made merge can forge the waiver. A file edited by hand during resolution still needs evidence, and a mixed commit refuses naming only that file. Heads must be full shas outside HEAD's history; any git failure turns the waiver off for the whole commit. Squash, cherry-pick and revert are not covered, and the refusal says so.
- Session lookup finds transcripts under dotted and long paths (STE-677). `cwdToSlug` now follows Claude Code's project-folder rule: every character outside `[A-Za-z0-9]` becomes `-`, and a slug over 200 characters is cut and hash-suffixed, as read from the Claude Code 2.1.301 binary. `/report-issue` no longer loses its transcript in a directory with a dot in its path. Both session pickers skip a transcript whose recorded cwd differs, so two paths sharing one folder no longer swap transcripts.

### Known defects

- `video_commit_nudge.ts --commit` can silently conclude an in-progress merge when the merge staged only video-tooling paths (STE-678).
- The merge-tree fallback needs git 2.38 or later, and 2.40 during a rebase; on older git the waiver is off.

Total test count at release: 18923 tests, 0 failures, 0 errors.

## [2.98.0] — 2026-10-13 — "Final Mix"

### Added

- Offer to commit the house video style and tooling (STE-673). After the final cut is approved, `/video` lists the uncommitted style and tooling under `.dpt/video/` and asks once, default No. Yes stages exactly those paths and makes one commit. Nothing ever pushes, and `.dpt/video/work/` and `.dpt/.env` are never listed. The front door refuses when other changes are already staged, and it unstages its own paths if the commit fails. New gate-check probe #87 `video_tooling_uncommitted` reports the same paths as warnings and never fails the gate.

### Fixed

- Renders follow new footage, stay in sync and hit a loudness target (STE-674). The render stage now keys on the bytes of every clip, voice segment and music file the edit list names, so re-recorded footage re-renders. A variable-frame-rate clip no longer overruns its cut: each clip is trimmed again after `fps`, so later clips land on their placed times. Measured on the unfixed renderer, clips two and three started 0.5 s late. The final mix runs through one `loudnorm` pass at the new `loudness.target_lufs` style key, default −16. QA fails a cut more than 1 LU from the target, and a clips-only cut with a silent track is exempt.
- Readiness checks the caption filter; the edit list is documented (STE-675). With captions on, readiness asks ffmpeg for its filters. A build without `drawtext` now refuses before any paid voice or music call, instead of at the final render. Readiness and render share one remedy: `brew install ffmpeg-full` with that keg's `bin` first on `PATH`, or captions off. The video reference gains an `edl.json` section, pinned to the parser's accepted keys in both directions.

### Known defects

- The commit front door compares toplevel-relative git paths against `.dpt/video/`, so a project root below the git toplevel would list nothing. Toolkit project roots are the checkout root, so the case does not arise today.
- The front door commits the whole index. A pre-check refuses when anything outside the list is staged, but a writer that stages between the check and the commit is not caught.

Total test count at release: 18858 tests, 0 failures, 0 errors.

## [2.97.0] — 2026-10-13 — "House Style"

### Added

- Stored video style: music prompt and narration tone (STE-671). `style.yaml` gains `music.prompt` and `narration.tone`, each free text capped at 500 characters, counted as characters rather than UTF-16 units; the schema stays closed. The music stage sends the stored prompt exactly, and falls back to a new upbeat tech-explainer default that replaces the old calm one; it reads `style.yaml` only when the track is generated. `/video` reads the tone as house style and asks only about humor when it is set. Audio tags such as `[excited]` or `[laughs]` pass through ElevenLabs untouched and are stripped for Google, while `[short pause]` keeps its existing handling. `video_init` writes both keys, and a style refusal names its file through `videoStylePath`.

### Fixed

- Suite-edit guards measure against a pinned commit (STE-672). The 590 suite's m143-551 admission and mutation tests diffed against `main`, so the diff vanished once v2.96.0 merged and trunk went red. They now diff against `134fe2e6`, held in one named constant. A new scanner over `tests/` fences any test that requires a non-empty diff against `main` or `HEAD`, with planted fixtures proving it finds one.

### Known defects

- The moving-ref scanner works by shape: a ref passed through a variable, a range spelling, or an `expect` chain split across lines goes unseen. The limits are documented in the module header.
- Google synthesis drops any bracketed text, not just audio tags, so narration such as `[beta]` loses that word. The FR specifies tag stripping for Google.

Total test count at release: 18756 tests, 0 failures, 0 errors.

## [2.96.0] — 2026-10-12 — "Lights, Camera"

### Added

- Video workspace, keys and ignore rules (STE-663). Video settings live in a committed `.dpt/video/` folder whose paths all come from `dpt_paths.ts`; `.dpt/.env` and `.dpt/video/work/` are ignored by two new lines in the toolkit-owned `.dpt/.gitignore`, and the `dpt-gitignore-video` migration adds them to existing projects. `config.yaml` and `style.yaml` parse strictly, refusing an unknown key by its path; `.dpt/.env` is read without touching `process.env`; and one readiness check, with a `video_readiness.ts` front door, says whether a project can make a video and why not. A planted sentinel key never reaches output, errors or written files.
- Voice and music providers (STE-664). ElevenLabs and Google text to speech sit behind one interface that returns word timings; pause markup is rewritten per provider, failures retry 1s + 2s + 4s and refuse naming the provider and key variable, and every key travels in a header, never a URL. Music is generated, a committed track, or none.
- Stage cache, edit list and renderer (STE-665). An `edl.json` edit list with word-anchored cuts placed on the spoken word, a pure ffmpeg argument builder that refuses banned effects before ffmpeg starts, a SHA-256 stage cache so fixing one sentence re-voices only that sentence, and a QA pass that checks streams and duration and saves a still at every punchline.
- Recorder contract with footage and command recorders (STE-666). Every recorder yields `clips/<id>.mp4` plus `markers/<id>.json`, checked by `validateRecording`; footage and command recorders ship with a per-shot override and stale-output clearing, documented in `docs/video-recorders.md`.
- Web recorder (STE-667). Drives the project's own Playwright through a CDP screencast, always with `--use-mock-keychain` and `--password-store=basic`, encoding frames on their own clock at the style's viewport; a missing or broken scenario never launches Chromium.
- Simulator and emulator recorders (STE-668). `ios-sim` and `android-emu` record while the shot's driver runs, stop cleanly even when it fails, refuse before recording when a tool or booted device is missing, and respect Android's 180-second limit with a bounded stop.
- The `/video` skill (STE-669). `/video init` writes the settings and names every key it will need without asking for one; a run asks the brief one question at a time, cites every technical claim, and voices or records nothing until the script's hash is approved; the final cut is always reviewed. Skill counts move to 28 skills, 19 user-invocable.
- Video offer at `/ship-milestone` (STE-670). After the release commit, a video-ready project with Added or Changed FRs is asked once whether to make an explainer; declining or a non-interactive run prints `Run: /video <slug>`, and driven runs skip it.

### Known defects

- Sixteen advisory findings stayed open after three review rounds, among them no timeout on the command recorder, a footage path that can escape its folder, and an unchecked `adb pull` exit code; the full list is in each archived FR's implementation notes.
- Captions need ffmpeg's `drawtext` filter, which the stock Homebrew build lacks; the render now refuses up front naming the filter, but no captioned render has run end-to-end on the gate machine.
- The probe #73 dogfood test runs about 4.5 s against a 5 s timeout and timed out once under full-suite load.

Total test count at release: 18703 tests, 0 failures, 0 errors.

## [2.95.1] — 2026-10-06 — "Look Before You Run"

### Fixed

- Front doors check first and print their counts (STE-662). `runCapture` now calls the exported `assertCapturable` before it runs the gate, so an off-trunk or dirty capture refuses at once (measured: 0.038 s against a ~15-minute suite) with the same STE-527 refusal text; `captureSkipBaseline` keeps its late check because the tree can change during a long run. The `gate_capture.ts` front door prints one `gate_capture: pass <P>, fail <F>, skip <S>` line — or `totals unreadable — <reason>` — from the run it already makes, through `deriveRunCounts`, the one per-stack derivation the evidence fence uses; exit codes are unchanged. Three stale five-rule comments now describe the six-rule union, and a test names the splitter's list-item rule, completing AC-STE-661.3. A mutation battery proves the pre-flight call and the totals line are each load-bearing.

### Known defects

- Probe #45 (`socratic_first_turn_post_hoc_drift`) still reds a legitimately approved interactive spec commit while that commit is the branch's latest; it cleared here on the next commit, as before.
- The bun totals line would undercount `pass` on output lacking the `Ran N tests` summary line, through the existing `parseTestOutput` fallback; real bun runs always print it.
- No skip baseline is recorded for trunk 91893a1e, so this release's skip comparison rests on names, not the ratchet.
- Still open from v2.94.0: the `{codename}` regex replacement expands `$&`, `$1` and `$$`; probe #86's line-at-a-time reading; and the v2.93.0 items carried there.

Total test count at release: 18380 tests, 0 failures, 0 errors.

## [2.95.0] — 2026-10-05 — "Plainspoken"

### Added

- Summary sentences stay short and plain (STE-661). A plain-sentences rule, adapted from ASD-STE100, lives once in `docs/prose-altitude.md` and binds four human-facing surfaces: the FR Summary, the stage-report lead-in, the PR body Summary and the code-reviewer `CONCERN` explanation. One shared splitter, `plain_sentences.ts`, caps a sentence at `PLAIN_SENTENCE_WORD_CAP` = 20 words; a sentence ends at `.`, `!`, `?` or `;` before whitespace, at a blank line, at a heading or fence, and where a list item starts. Probe #67 gains `sentence_cap` on the Summary row, grandfathered by `FR_SENTENCE_CAP_EPOCH` the way `word_cap` is; `verifyStageReportAdoption` refuses a lead-in sentence over the cap, naming the line and the word count (adoption rule 7).

### Known defects

- Probe #45 (`socratic_first_turn_post_hoc_drift`) still reds a legitimately approved interactive spec commit while that commit is the branch's latest; it cleared here on the next commit, as before.
- A closing quote or bracket after a terminator (`"stop."`) does not end a sentence; this follows the AC's literal rule and is pinned by a test.
- Still open from v2.94.0: the `{codename}` regex replacement expands `$&`, `$1` and `$$`; probe #86's line-at-a-time reading; and the v2.93.0 items carried there.

Total test count at release: 18343 tests, 0 failures, 0 errors.

## [2.94.1] — 2026-10-03 — "Counted Once"

### Fixed

- The AC-STE-609.9 control counts a merged probe row once (STE-660). It hard-coded probe row #86 on top of main's positions, so once main carried the row it was expected twice and main went red. The control now derives the rows a branch adds from its difference with main through `compareProbePositions`, and its whole verdict lives in `probeControlViolations`, which holds the skill's split-line count to main's only when no probe row is added. Fixtures pin a main-equal tree, an added row, a moved row and a removed row.

### Known defects

- Probe #45 (`socratic_first_turn_post_hoc_drift`) still reds a legitimately approved interactive spec commit while that commit is the branch's latest.
- Still open from v2.94.0: the `{codename}` regex replacement expands `$&`, `$1` and `$$`; probe #86's line-at-a-time reading; and the v2.93.0 items carried there.

Total test count at release: 18262 tests, 0 failures, 0 errors.

## [2.94.0] — 2026-10-02 — "Unasked"

### Added

- Plans carry a validated codename composed at spec time (STE-657). One validator, `validateCodename` in `milestone_codename.ts`, owns the rules (non-empty after trimming, at most 32 characters, no backtick, no line break anywhere); one reader parses a plan's optional `codename:` key, reading an unquoted value without its ` # comment` tail and only a bare `null` as absent; its front door prints `codename=<value>` or `codename=absent` for a plan, and `--check <value>` validates a codename no plan holds yet. The plan template carries `codename: null`, and `/spec-write` composes the milestone title and codename from the approved design, checks the codename through the front door before the plan is written, and never asks for either.
- A gate probe keeps milestone-name prompts out of the skills (STE-659). Probe #86 `milestone_name_unasked` reds a skill line that asks for a milestone name, title or codename (an `Enter milestone …` prompt, a request to the operator, or an `AskUserQuestion` instruction; a negation in the few words before the shape clears it) and an active plan whose `codename:` breaks the rules. Every probe-count pin moved to 86.

### Changed

- `/ship-milestone` reads the codename instead of asking (STE-658). Step 3 resolves it by precedence — `--codename`, then the plan's `codename:`, then a value composed from the plan, checked through the front door, recomposed at most once and refused rather than written as a placeholder. The approval preview shows `Codename: <value> (source: flag|plan|composed)`; `release_config.ts` refuses an invalid `--codename` before touching any file; a composed codename is recorded in the plan by its own writer, `stampShipCodename`, beside the frozen `stampShippedIn`.
- The AC-STE-618.8 / AC-STE-648.8 kickoff freeze is re-based from dafb1edb onto this milestone's last implementation commit, and the AC-STE-589.7 / AC-STE-590 unedited-suite guards admit hunks marked `Amended by AC-STE-658.7` or `AC-STE-659.3` (operator rulings 2026-10-02). The live-proof suite's git helper pins `gc.auto=0`, so a detached repack can no longer race its cleanup.

### Known defects

- `release_config.ts` renders `{codename}` in a regex release-file entry with a string replacement, so a validator-legal `$&`, `$1` or `$$` in a codename is expanded rather than written literally.
- Probe #86 reads one line at a time: a negation after the shape still flags, and a prompt wrapped across two lines is missed. Its plan arm skips a plan whose frontmatter fails to parse rather than reporting it, and its line lookups scan the whole file for `codename:`.
- Probe #45 (`socratic_first_turn_post_hoc_drift`) cannot see an interactive `/spec-write` approval, which emits no marker, so it reds a legitimately approved spec commit while that commit is the branch's latest.
- Still open from v2.93.0: a `transitionJiraIssue` carrying `fields` or `update` on a joined Epic is not read through the labels envelope; an earlier Join, Import or Adopt stays in force while a later ask is unanswered on disk; a hard-linked plan file passes the declare's containment check; the Linear closed-status vocabulary is unmeasured live; `/gate-check`'s probe #25 and #77 entries are still wrong under the freeze; and the v2.92.0 items carried there.

Total test count at release: 18250 tests, 0 failures, 0 errors.

## [2.93.0] — 2026-10-02 — "Own Side Only"

### Changed

- Joining a spanning milestone writes only this repository's side (STE-651). This amends AC-STE-610.1/.2: `spans_repos.ts --declare` writes the invoking plan alone, refuses a plan file that resolves into another repository, grades the sibling read-only from any git source and prints the one command the sibling's own session runs. A `--sibling` join names where it found the sibling's plan in its gate line and receipt, and a Jira Epic listing row with no project field is refused naming that field.

### Fixed

- Import, backfill and drift leave archived, legacy and sibling work alone (STE-652). Import refuses a key any local FR binds, active or archived, before it reads the tracker or writes a file; a shared reconcile lists an unclaimed tracker milestone as a sibling's instead of a mismatch; the milestone-label backfill skips Jira FRs whose plan resolves and whose key lies outside the bound project, and reports them.
- The container listing grades only this project's open tickets (STE-653). The toolkit's own `needs-technical-review` label is never read as a sibling's tag; closed and archive-bound tickets are neither offered nor consented to, and, when container pages are supplied, not reported as drift; in a shared binding a page from another project or Linear team is refused; probe #49 reports a still-open Epic whose milestone has shipped, and the post-ship checklist names closing it.
- A tracker FR's title and ticket body round-trip with its FR file (STE-654). `/spec-write` re-syncs the ticket once after writing the FR file, so the ticket carries real AC ids and its back-link; titles YAML would misread (reserved words, colons, number-like strings, control characters) are quoted on write and read back exactly. The frontmatter reader now unescapes every double-quoted field that carries a backslash, not only titles; a value that must keep a literal backslash sequence belongs in single quotes.
- Every gate waits out lag alike, and hook and grader read one envelope and the latest answer (STE-655). The tdd commit gate now shares the gate-check and spec-review gates' bounded wait, which never re-enters the fail-open leg. An `editJiraIssue` labels write on a joined Epic carrying any edit beside the labels (another `fields` key, an `update` block, or any other top-level key) is refused, naming it. A later ask that offers the Join, Import, Adopt or Create and is answered Skip withdraws an earlier yes. The grader applies the hook's container prior-create rule, and link comments and Linear relation fields grade every side they write.
- Docs and archived specs say what the shipped code does (STE-656). No skill page or comment calls the branch-gate module a probe; the hooks reference names the receipt refusals in their shipped words; the CLAUDE.md template names both install shapes; probe #25's remedies name commands that actually write the fix; the Import/Adopt docs say the key must appear in the question text.

### Known defects

- A `transitionJiraIssue` carrying `fields` or `update` on a joined Epic the session owns is not read through the labels envelope; only `editJiraIssue` is.
- An earlier Join, Import or Adopt stays in force while a later ask about the same subject is still unanswered on disk; and a re-ask offering only Skip neither grants nor withdraws consent.
- A plan file that is a hard link into the sibling still passes the declare's containment check.
- The Linear closed-status vocabulary (statusType completed/canceled, completedAt/canceledAt) is not yet measured live; Linear `parentId` and `remove*` relation fields are not read as relation sides.
- `/gate-check`'s page is wrong in two places held by the AC-STE-618.8 freeze: probe #25's entry still names the migration helper as the missing-key remedy, and probe #77's entry still cites probe #66/#33. Probe #25's key-prefix remedy archives the file but leaves `status: active`.
- `/ship-milestone`'s description says it bumps "the four release files"; this repository's Release Files block lists five (held by the same freeze).
- Still open from v2.92.0: two calls of one message are graded without each other's lines, so a same-turn duplicate is refused only when its sibling's line has landed; a subagent's tracker call is graded with no wait; the grader re-derives a bundle's digest from its own file map; D-4 stays narrowed; and the sibling ship gate reads "archived on some ref" as "archived on every ref" (D-2).

Total test count at release: 18148 tests, 0 failures, 0 errors.

## [2.92.0] — 2026-10-01 — "Checked Routes"

### Changed

- The repoint declares, flips and verifies with one outcome or none (STE-646). Its declare route now takes `--shared <tag>` and `--issue-type <type>` and says when it wrote nothing; the rows route refuses those flags and names the declare-first command, checks the session id before any row, and restores CLAUDE.md byte for byte when its receipt cannot be written. `--verify` tells an untouched config (`verify UNCHANGED`) from a rewritten one that kept every status (`verify PASS`).
- A shared floor moves only when asked (STE-647). This amends STE-603's floor contract: a `--shared` re-run keeps `min_dpt_version` unless a validated `--floor <X.Y.Z>` is passed, and every shared run prints one line naming the floor change and the manifest the running version was read from. Probe #25's remedies stop asserting a false cause and name the repoint through `${CLAUDE_PLUGIN_ROOT}`, and following them never raises the floor.

### Fixed

- A bound tracker project changes only through the checked repoint rows (STE-645). Every door into the binding writer refuses a changed project, a changed key-shaped Linear team, and an overwrite of a declared block missing its project line; the repoint resumes only from a deferred project and refuses an absent one before any row. Closes D-3.
- The docs name the in-place install and never an unregistered probe (STE-648). The hooks reference describes both install shapes, including a local-directory marketplace that loads the source tree in place, and what waits for a restart or `/reload-plugins`; `/gate-check` and the patterns doc stop calling the branch-gate module a probe. Closes D-12.
- The tracker-write gate covers every link writer and names true causes (STE-649). `addTeamworkGraphContext` is gated under both server spellings, a link side that must be a Jira item resolves only from a key or a `/browse/` URL, and the ownership refusal routes by verdict. Two checkouts of one repository, an unreadable receipt directory and another session's receipt are each named as what they are. Closes D-5, D-6 and D-7.
- The grader mirrors the hook, and the commit and PR gates name a lagging transcript (STE-650). One ownership predicate serves the hook and the live grader, the grader mirrors the hook's remaining create and consent rules, and consent is read per question on both sides: every question about the subject must be answered with the consent label, so a "no" to one is never overridden by a "yes" to another. The gate-check commit gate and the spec-review PR gate, when their own receipt result has not reached the transcript, wait briefly and, if it never lands, say to retry unchanged instead of blaming the window; another gate's pending run, a claimed window, a detected tamper and a transcript that turns unreadable mid-wait are never called lag or passed. The tdd commit gate does not wait yet. A full 50-row Linear re-list gets the consent remedy instead of a re-list loop.

### Known defects

- The live grader re-derives a bundle's behaviour digest from the bundle's own file map, so a bundle whose hook-source entry and digest were rewritten together still grades as its forged source; bundles carry no hook bytes to check against.
- **D-4 is still narrowed, not closed.** A sibling's create that lands inside the 120 s re-list window, Jira's search-index lag, and the operator's permission prompt (shown after the hook permits, so its wait is outside any hook bound) can still let a duplicate container through. The narrowing holds only when every repository sharing the project runs v2.91.0 or later; to enforce it, raise each repository's floor with the binding writer's `--shared <tag> --floor <released version>` — since this release a `--shared` re-run alone keeps the existing floor.
- Still open from v2.91.0: a subagent's tracker call (a payload carrying `agent_id`) is graded on its first transcript read with no wait, and two calls of one message whose lines are not yet on disk are graded without each other, so a same-turn duplicate is refused as a parallel duplicate only when its sibling's line has landed.
- Still open, with no fix designed yet: the sibling ship gate reads "archived on some ref" as "archived on every ref" (D-2).
- `/ship-milestone`'s description says it bumps "the four release files"; this repository's Release Files block lists five.

Total test count at release: 17674 tests, 0 failures, 0 errors.

## [2.91.0] — 2026-09-29 — "Once, Asked, Fresh"

### Changed

- The tracker-write gate grades a transcript that holds as much of its own turn as has landed (STE-641). Claude Code writes a message's call lines only after the first call's hook has returned, so a later call of a batch now waits up to 2 s for its own line and is graded on a history that includes its turn, and a same-turn duplicate create whose sibling's line has landed is refused as a parallel duplicate. Every lone or first call into a declared shared target, whose line cannot land in time, waits the full 2 s and is then graded as the last of its turn, as before; nothing is refused for the lag.
- A `default=forbidden` decision authorises no write until it is answered (STE-643). The milestone decision door now prints the consent options beside a forbidden default, and a shared title join's labels edit, an FR create attached through it, and a possibly capped Linear milestone create are permitted only after an AskUserQuestion about that decision was answered exactly ``Join `<KEY>` `` or ``Create `<title>` ``. An Epic the session created itself needs no join consent; its labels write must still keep every listed label. Unattended runs stop at a forbidden default and wait for a person, by design.

### Fixed

- A ticket or container created in this session is never created again (STE-642). Once a create returns a key, or a success naming none, no receipt or decision authorises a second create of it; the refusal names the key instead of offering another `--attempt fast`. The mismatch refusal no longer names a receipt that is already spent, and a command that only mentions a deciding module is no longer reported as a failed invocation of it.
- A container create needs a fresh, complete re-list of its project (STE-644). This narrows D-4, the duplicate-container race v2.90.0 shipped as a known defect: an Epic or milestone create decided from a stale listing is now refused unless the session re-listed the project's containers canonically and completely in the last 120 s of grading time, and an open container of the same title in that re-list refuses the create by its key. The live grader holds runs recorded under this hook to the same rule; the committed proof bundles grade exactly as before.

### Known defects

- **D-4 is narrowed, not closed.** A sibling's create that lands inside the 120 s re-list window, Jira's search-index lag, and the operator's permission prompt (shown after the hook permits, so its wait is outside any hook bound) can still let a duplicate container through. The narrowing holds only when every repository sharing the project runs v2.91.0 or later; raise `min_dpt_version` to enforce it.
- A subagent's tracker call (a payload carrying `agent_id`) is graded on its first transcript read with no wait, and two calls of one message whose lines are not yet on disk are graded without each other, so a same-turn duplicate is refused as a parallel duplicate only when its sibling's line has landed.
- Still open from v2.90.0: the repoint's resume route skips its checks (D-3); three hook refusals name the wrong cause (D-5 to D-7); and `/gate-check`'s probe #41 entry still carries its false sentence (D-12). These are planned for the next milestone.
- Also still open, with no fix designed yet: the sibling ship gate reads "archived on some ref" as "archived on every ref" (D-2).
- `/ship-milestone`'s description says it bumps "the four release files"; this repository's Release Files block lists five.

Total test count at release: 17415 tests, 0 failures, 0 errors.

## [2.90.0] — 2026-09-26 — "Proven Live"

### Added

- Two repositories on one tracker double, with every guard shown able to fail (STE-616)
- A live two-repository smoke, graded from the harness records (STE-617)
- The programme's release waits for a passing live proof (STE-618). This release ships behind two passing live runs, one on Jira and one on Linear, re-graded by the test suite against the code being released.

### Fixed

- A tracker write the hook refused no longer uses up the receipt its corrected retry needs
- An answer such as "Skip DST-9" is no longer read as consent to import DST-9
- The repoint front door accepts both documented shapes of a Jira status listing
- Tracker answers are read in the shape the server actually sends
- A remedy that needs work in a sibling repository now says whose session does it
- The TDD commit hook no longer asks JSON data fixtures to prove they failed first
- `/spec-write` lists render their items again after a colon

### Known defects

- **A milestone created from a stale listing makes a duplicate container (D-4).** Two repositories sharing one container can race: B lists it, A creates the milestone, B's decision (which saw no milestone) answers create, and the tracker-write hook permits B's create because it cannot re-read the tracker. The result is two containers with one title. This is a write the programme exists to stop, and it goes through; the fix changes the hook's contract and is the first FR of the next milestone.
- **`/gate-check`'s probe #41 entry says a probe registers `commit_producing_skill_branch_gate`; none does (D-12).** This release ships that false sentence knowingly: the correction was written and then reverted, because this milestone's own byte-identity freeze on `skills/gate-check/SKILL.md` refused it rather than widen its list of permitted amendments.
- Measured and pinned, not repaired here (STE-616): the sibling ship gate reads "archived on some ref" as "archived on every ref" (D-2); the repoint's resume route skips its checks (D-3); three hook refusals name the wrong cause for a relocated checkout's receipt, an unreadable receipt directory and another session's receipt (D-5 to D-7).

Total test count at release: 17290 tests, 0 failures, 0 errors.

## [2.89.0] — 2026-09-20 — "Provenance"

### Changed

- Gate evidence counts only in the repository it was produced for (STE-614). Every commit and pull request in a toolkit-managed checkout now needs a gate receipt inside that checkout, shared or not. A gate run for one repository no longer clears an action in another, and a skill call that was denied or failed no longer counts as a run. Sessions started before this release keep the old hooks until restarted.

### Fixed

- A commit behind a wrapper, keyword or nested shell is still a commit (STE-601)
- Every way of changing directory moves the commit with it (STE-613)
- The pull-request gate finds the repository a request is opened from (STE-615)

Total test count at release: 15516 tests, 0 failures, 0 errors.

## [2.88.0] — 2026-09-19 — "Honest Join"

### Added

- Joining a milestone declares the span in both plans, and a one-sided span is held (STE-610)
- Re-pointing a repository at another tracker project is checked by code, not a checklist (STE-612)

### Fixed

- A milestone mint names the act it performs and never joins silently (STE-608)
- The sibling release gate refuses whenever it cannot prove the sibling is idle (STE-609)
- A feature request's milestone container is found before its ticket is created (STE-611)

Total test count at release: 14835 tests, 0 failures, 0 errors.

## [2.87.0] — 2026-09-18 — "Owned"

### Added

- A shared tracker container is declared once and read by code (STE-602)
- Setup declares a shared container and leaves a stop paragraph older clients obey (STE-603)
- A hook refuses shared-container tracker writes that skipped the deciding commands (STE-607)

### Fixed

- Creating a ticket in a shared container is decided by code on Jira and Linear (STE-604)
- The orphan list offers only this repository's tickets and names who filed the rest (STE-605)
- Implement confirms a ticket is this repository's before importing or claiming it (STE-606)

Total test count at release: 14279 tests, 0 failures, 0 errors.

## [2.86.0] — 2026-09-18 — "Right Tree"

### Added

- A fix with no feature request can still prove its tests were red (STE-598)

### Fixed

- Commit guards classify against the repository the commit writes to (STE-597)

Total test count at release: 13830 tests, 0 failures, 0 errors.

## [2.85.0] — 2026-09-17 — "Legible"

### Added

- Design references reach the project's verification step. The images an author pastes during design now travel with the run: Phase 4b″ takes the in-scope FR's own `## Design References` rows — each carrying its repo-root-relative path and the caption its author wrote — and threads the block one shared renderer produces into the resolved check skill's invocation, printing the same block beneath the `manual` reminder so a project whose check does not auto-run is not the quiet half. A cited image that no longer resolves is named and marked skipped rather than failing the phase, which probe #61 already owns at error severity, and an FR citing none is vacuous — byte-identical invocation, and one of two capability tokens says which case fired. The renderer is the sole definition of the block's shape on both sides of that boundary: a caller that re-types it in prose is now caught, which it was not when the gate first went green. M91 built the storage half and deferred the consuming half; M93 claimed that lineage and shipped the verification hook instead, and the archive now says so. (STE-596)

Total test count at release: 13608 tests, 0 failures, 0 errors.

## [2.84.1] — 2026-09-17 — "Unbundled"

### Fixed

- The release content approval stops authorising the pull request (STE-599)
- The target-repo sweep admits a plan that actually declares one (STE-600)

Total test count at release: 13575 tests, 0 failures, 0 errors.

## [2.84.0] — 2026-09-15 — "Leave No Trace"

### Added

- A smoke run's session debris is found by identity and removed by exact path. One cleanup module plans a run's sessions across ten stores from its spawn-ledger ids and a time window, deletes nothing without `--delete`, re-validates every exact path at delete time and names any survivor. The stores that carry no session id are planned only inside a manual time window, and a shell snapshot never while a live session could own it. The first real sweep removed the 27 old `dpt-test-project-*` dirs with zero survivors. (STE-593)
- Every spawned smoke session carries a recorded id. All 14 `claude -p` spawn sites in `/conformance-loop` and `/smoke-test` mint a `--session-id` and append it to a per-run ledger under `.dpt/ledger/` before they spawn. Termination removes a leg's sessions only when its verdict artifact reads `pass`, under bash and zsh alike. A failed, aborted or missing-verdict leg keeps every file for triage. (STE-594)
- A spawn script cannot be fed to bash through stdin. A repo-level PreToolUse hook refuses `bash`, `sh` or `zsh` reading a backgrounding script from stdin, the shape behind the 2026-09-11 runaway. Every spawn site runs its fence from a file, and every backgrounded spawn fence ends with a live-child count that aborts on a mismatch. (STE-595)

Total test count at release: 13551 tests, 0 failures, 0 errors.

## [2.83.0] — 2026-09-11 — "Knock First"

### Added

- `/ship-milestone` refuses while a sibling repository still holds active FRs bound to the milestone. This is pre-flight refusal #4, read through the one sibling predicate and never "the sibling has not shipped", which would deadlock two repos each waiting on the other. `--partial` is the only escape: it ships this repository's half and stamps a bare `ship_partial: true` beside `shipped_in:`. Release commits carry a measured `Spans: <repo>@<version|pending>` footer read from the sibling's own plan. (STE-589)

### Fixed

- Probe #63 grades a spanning milestone's sibling half. A located sibling with no plan, or one whose plan does not name this repository back, is a violation on the local plan; an unshipped or unlocatable sibling is a note, never silent. (STE-588)
- Every surface that offers the release asks the sibling gate first: `/implement`'s close prompt, the `/spec-archive` exit hint and the no-argument ship-debt offer. A milestone-scope resume over an archived plan now waits for a busy sibling, where before it ordered the ship tail. (STE-590)
- A sibling repository's FR is named by tracker ID only, because a path into the sibling always failed the traceability check. The orphan remedy names the sibling's plan and says what actually clears the row. `/pr`'s ship-state pre-flight runs the same gate, reads the plan wherever it lives, and carries the release's measured `Spans:` rows. (STE-591)
- `/spec-write`'s executing Epic-mint prose names the label step, the returned `labelled` flag and the `{ join: true }` join mode that raises the no-enumerator refusal. It now says the joining repo's only mint call is that join call, which never creates. (STE-592)

Total test count at release: 13166 tests, 0 failures, 0 errors.

## [2.82.0] — 2026-09-10 — "Kinship"

### Added

- A spanning declaration reader: `spans_repos:` in plan frontmatter reads as a nested map with exactly three arms — undeclared, declared, and malformed-and-refused — each entry resolved through the shipped repo probe and FR binding, with a front door that prints one line per repo. (STE-583)
- A spanning milestone waits for its sibling: a plan that would otherwise read ship-ready is held back while a sibling repo still carries active FRs bound to it, visible as an `awaiting-sibling` note on probe 75 and as a resume chain that orders no stage; an unlocatable sibling degrades to a `sibling-unlocatable` note with the verdict intact. (STE-584)
- The minted milestone Epic carries its `milestone-M_<key>` label, written once after the id is derived, outside the retry and refusal-free, so the Jira listing's label leg — the only leg that can see a title-only Epic — finds it. (STE-585)
- A two-root test fixture with a five-state falsifiability test over the ship-ready predicate, and a dated, re-derivable written acceptance in the plan that no smoke leg drives two roots. (STE-587)

### Changed

- A `target_repo:` value the parser turned into a non-string — a block list, an empty map, a bare key — is refused in the NFR-10 shape naming all three causes and pointing at `spans_repos:`, where it used to route silently to the invoking repo. (STE-582)

### Fixed

- Both milestone mints match on one shared normalizer, so a trailing space or a capital letter no longer mints a duplicate: one match joins, none creates, two or more refuse by name, and `{ join: true }` refuses rather than creates. (STE-586)

Total test count at release: 12910 tests, 0 failures, 0 errors.

## [2.81.0] — 2026-09-09 — "Assent"

### Added

- The create-idempotency probe narrows before it binds: JQL and Linear's structured parameters narrow the candidate page, a client-side normalized compare decides, and a non-empty page is not a hit. A match wearing a sibling repo's tag is neither reused nor created beside — the run stops and surfaces `tracker_idempotency_uncertain`, now a registered capability key with its emit directive. (STE-579)
- `/setup --resume-tracker-binding` is a real dispatch branch with a written contract: step 7b's workspace-binding probe and write plus step 7f's tracker-config write, every other step skipped, and a refusal rather than a partial write. `docs/setup-reference.md` gains § 0c and seven numbered repoint preconditions. (STE-581)

### Fixed

- `/spec-write` § 0.5 no longer auto-imports tracker orphans. The import writes an FR file and then pushes outward, and the guard the prose cited does not exist — so an import now happens only on an explicit per-orphan answer, with no default the auto-approve marker can apply. (STE-578)
- The milestone allocation guard orders a second repo to join an existing container rather than mint a rival, deriving the id from the key that already exists, and refuses rather than minting when the provider cannot enumerate what is there. The order is prose on the caller; the mint helper itself is unchanged. (STE-580)

Total test count at release: 12687 tests, 0 failures, 0 errors.

## [2.80.7] — 2026-09-08 — "Corpus"

### Fixed

- `/docs --full` regenerated the canonical tree from an empty spec corpus (FY-20)
- A `/docs` run that changed nothing read the same as one that failed (FY-20)
- `/report-issue` published with a `gh` flag that does not exist (FY-20)

Total test count at release: 12498 tests, 0 failures, 0 errors.

## [2.80.6] — 2026-09-08 — "Purview"

### Fixed

- The dogfood grades only the subject its milestone owns (STE-574)
- `/pr` transitions the ticket forward only (STE-575)
- The PR-title rule states two things that are not true (STE-576)
- The blocking-gate count is derived, not typed (STE-577)

Total test count at release: 12486 tests, 0 failures, 0 errors.

## [2.80.5] — 2026-09-07 — "Herald"

### Fixed

- The chains a consumer follows name the gates they will hit (STE-571)
- The manual for the gates is reachable from where an agent looks (STE-572)
- A gate that ships unannounced reds the run that ships it (STE-573)

Total test count at release: 12356 tests, 0 failures, 0 errors.

## [2.80.4] — 2026-09-06 — "Verity"

### Fixed

- One contract governs the docs step of the release, and it is one `/docs` accepts (STE-566)
- The front door describes what is actually behind it (STE-567)
- The docs tree stops describing a toolkit that no longer exists (STE-568)
- What a consumer copies works for the consumer, not for this repo (STE-569)
- Skills describe each other correctly (STE-570)

Total test count at release: 12234 tests, 0 failures, 0 errors.

## [2.80.3] — 2026-09-05 — "Anchor"

### Fixed

- The AC toggle survives a milestone-keyed branch (STE-563)
- Fixture arms key on the subject, not on a rendering that moved (STE-564)
- The harness keeps the evidence it gathered (STE-565)

Total test count at release: 12012 tests, 0 failures, 0 errors.

## [2.80.2] — 2026-09-05 — "Datum"

### Fixed

- Lowering the unreachable pin costs one edit, not three (STE-557)
- The two M143 scanners grade the tree, not just their own suites (STE-558)

Total test count at release: 11905 tests, 0 failures, 0 errors.

## [2.80.1] — 2026-09-05 — "Notary"

### Fixed

- The release writer writes every surface it claims to write (STE-554)
- The release writer fails loudly rather than silently (STE-555)
- The guards read what the writers write, and the docs stop overclaiming (STE-556)

Total test count at release: 11828 tests, 0 failures, 0 errors.

## [2.80.0] — 2026-09-04 — "Onward"

### Added

- A skill can tell whether an orchestrator is driving it (STE-549)

### Changed

- An inline phase does not close with a terminal report (STE-550)
- A continuation offer is not made when the answer was already given (STE-551)

### Fixed

- Chain-continuation prompts are registered so a delegation can reach them (STE-552)
- One review outcome, one instruction (STE-553)

Total test count at release: 11764 tests, 0 failures, 0 errors.

## [2.79.0] — 2026-09-04 — "Bearings"

### Added

- An unrecognised layout is a loud signal, not a silent pass (STE-548)

### Changed

- A repository whose stack the toolkit cannot identify no longer has its commit refused. Staging a source file and its test in a markerless repo previously exited 2 on a TypeScript-shaped guess; it now exits 0 and prints the unidentified-stack reminder. Blocking a commit on the toolkit's own ignorance gets the hook disabled, which costs more than the miss it prevents (STE-548)

### Fixed

- Derive the TDD hook's path predicates from the detected stack (STE-547)

Total test count at release: 11581 tests, 0 failures, 0 errors.

## [2.78.0] — 2026-09-04 — "Pulse"

### Added

- Classify, check, and record external links when they are authored (STE-542)
- Gate probe grading recorded external-link verdicts (STE-543)

Total test count at release: 11503 tests, 0 failures, 0 errors.

## [2.77.0] — 2026-09-04 — "Provenance"

### Changed

- Create the Linear milestone first, then derive its identity from it (STE-539)
- Bind Linear issues to milestones by key rather than by name (STE-540)
- Route the Linear branch through the minter and retarget the sequential scan (STE-541)

Total test count at release: 11411 tests, 0 failures, 0 errors.

## [2.76.0] — 2026-09-03 — "Answerable"

### Changed

- `/ship-milestone` now grades the release banner against the CHANGELOG **after** the version bump instead of before it. The detector existed, was tested against the real shipped line, and had zero callers; the check that did run fired while both surfaces still described the previous release, so they agreed by construction and it could never fail. It now carries a front door and a production caller in probe #63, locates the changelog entry by matching the released version rather than by taking the topmost heading, and stays silent on projects that never adopted the banner. (STE-546)

### Fixed

- `inferBump` now accepts either spelling of the two fields it reads. It read `changelogCategory` while the frontmatter writer emits `changelog_category`, so an FR handed over exactly as read fell through to the additive default and returned a minor version for a pure-fix milestone, with a rationale affirmatively stating the wrong thing. The tracker reference carried the same mismatch in the same function and closes with it. (STE-544)
- The release-file writer has a front door, and the ceremony now orders it instead of describing it. It carried no entry point and no non-test importer, so the write step was prose an operator carried out by hand and the mandated closing line was typed from memory — wrongly, three times on one release. Ordering it made eleven shipped promises checkable for the first time, and each was false: a `changelog_ci_owned` skip the module could not keep, a command that wrote to disk before the approval gate, CRLF and BOM blindness that left a CRLF-authored project unable to release at all, and unknown or value-less flags that silently swallowed the next argument. All eleven are closed. (STE-545)

Total test count at release: 11297 tests, 0 failures, 0 errors.

## [2.75.1] — 2026-09-02 — "Namesake"

### Fixed

- `/setup` now mints the tracker-less bootstrap plan's milestone identity when it writes the plan, so a `mode: none` project gets `specs/plan/M_<tail>.md` carrying the minted `id:` in frontmatter instead of the sequential `M1.md` that mode never uses. Both tracker modes stay byte-identical to before. (STE-537)
- `/spec-write`'s tracker-less branch now adopts the identity `/setup` already recorded rather than minting a second one, rewriting the bootstrap plan's frontmatter in place instead of renaming it. The single mint is pinned as a call count, because a second mint leaves no trace in the resulting filename. (STE-538)

Total test count at release: 11071 tests, 0 failures, 0 errors.

## [2.75.0] — 2026-09-01 — "Laconic"

### Added

- Stage reports are one fenced status block with a fixed section order and a hard line budget spanning the whole report, prose lead-in included — not the fence alone (STE-532)
- Word caps on FR narrative sections, added to the existing altitude probe rather than a new one — and what they inherited from that probe was its accumulator: Summary 80, Technical Design 120, Notes 60, with Requirement / Acceptance Criteria / Testing deliberately uncapped (STE-534)
- Plan narrative capped at 150 words by section KIND rather than section name, so a renamed heading cannot evade it; checkbox majority counts items, not lines, because the mandated two-line task entry sits at exactly 50% and could never clear the threshold (STE-535)

### Changed

- The eleven skills carrying a closing-summary contract now emit the status block in place of free-form narration, on their own fence banner with their own vocabulary — `deliver-stage-result` stays /deliver's, since a hand-off between machines and a human-facing summary were never the same artifact (STE-533)
- Authoring surfaces state the budgets where the writing happens, single-sourced from the scanner's exports and asserted in both drift directions; the plan template now clears the cap it states, which it did not (STE-536)

### Fixed

- Both altitude scanners grade an accumulating rule per section NAME per file, and the hole they closed predates the milestone. `line_cap` — the first rule on that walker to carry state across lines — shipped in STE-386 (M105), so probe #67 has been evadable by a repeated heading for 32 releases. M137 did not introduce the defect: it added a second accumulating rule to a walker whose first was already evadable, then copied the shape into a third scanner. The two closures ship as one entry because their consumer profiles are opposite. The word caps needed a grandfathering epoch — measured against this repository's own archived FRs, they flagged 616 violations across 319 files the moment they landed, on prose no consumer ever wrote. The per-name accumulation fix needs none: 616 before, 616 after, 0 newly flagged, and 0 archived FRs repeat a capped section name — re-derived under the corrected scanner rather than carried over, since a before/after equality is only evidence for the scanner it was measured on. Those figures moved from 638/320 as first measured because the SCANNER got more correct, not because the corpus changed: the FR walk now treats a level-2 heading inside a code fence as sample text rather than a section opener (`fenceAware: true`, matching the plan walk), and fenced content no longer counts toward a PROSE word cap. Both halves ship together — the flip alone raised the count to 644, because a fenced heading had also been truncating the real section, and ending that handed Technical Design its own worked examples as narration. (STE-534, STE-535)

- Probe #67's grandfathering arm could not fire through any door a user comes in by. The registration's imperative ordered the raw `scanFrSummaryAltitude`, the module's CLI called it, and skill prose named it, while `runFrSummaryAltitudeProbe` — which layers the epoch grading on top — appeared only in a descriptive clause. Measured on this repository's 447 archived FRs restored as active: 616 error rows through the raw path against 0 through the graded one, on prose no consumer ever wrote. Every test passed throughout, because tests call the graded function directly; the arm was verified across eight legs, mutation-tested, and had never run. All three doors now route graded, both scanners' CLIs disclose what they spared rather than going quiet, and a guard fails when any registration imperative names a raw scanner for a module exporting a graded wrapper. The test that should have caught this asserted the registration CONTAINED the graded name — which it did, in prose that described it: presence is not routing. (STE-534)
- Fence pairing follows CommonMark: a closer must match the opener's marker character, be at least as long, and carry no info string. `fencedFlags` closed on any fence-shaped line, so ```` ```bash ````, which is an opener, closed the block above it and every span after it shifted — and with the FR walk now fence-aware, a real `## Summary` could land inside a phantom span and never open, silencing the whole probe on that file rather than one rule. A single unclosed fence also abandoned the entire scan, hiding every later matched pair. (STE-534)
- Plan and FR provenance agree on what new work is. A plan git does not track, or one staged but never committed, classified `undecidable` where both sibling modules return `fresh` — and since `undecidable` downgrades to `warning` while `fresh` reports at `error`, a plan the operator had just written escaped with a warning while an old committed plan got the error. Absence of history because a file is new is not absence because it is severed. (STE-535)

Total test count at release: 10995 tests, 0 failures, 0 errors.

## [2.74.0] — 2026-08-27 — "Pawl"

### Added

- **STE-529 — The skip ratchet compares named skips and says which comparison it made.** When both sides can name their skipped tests the verdict is computed from the SET, so a run that removes one skip and adds a different one is caught where the count reported delta 0. When neither side can, the scalar stands and the row says out loud that it is count-only. A named baseline met by a run that cannot name its skips refuses rather than approximating. (STE-529)
- **STE-531 — The skip-baseline order is proven to fire, not merely reachable.** The shipped reachability probe classified both skip-baseline orders as `ordered` and `reachable: true` while neither could fire in this project at all — the certificate was accurate and the inference drawn from it was false. Whether the order fires is now decided by executing the ordering path against a project's own `CLAUDE.md`, and the limit of a green reachability row is recorded where the rule is documented. (STE-531)

### Changed

- **STE-527 — The skip baseline belongs to a trunk commit, measured in this checkout.** The store is re-keyed from branch name to the trunk commit a branch forked from, in a versioned envelope, writable only from a checkout standing on that commit with a clean tree and stamped with an identity no clone inherits. Measured: the same commit reports 15 skipped tests in the working tree and 27 in a detached worktree, because 12 tests guard on git-ignored fixtures — so a baseline is only comparable within the checkout that took it. The three v1 records on disk are dropped and named, never re-keyed: two were post-work counts and none could prove its checkout. (STE-527)

### Fixed

- **STE-528 — The skip-baseline capture has a caller that always fires.** The capture was ordered only inside a paragraph conditioned on an optional `branch_template:` key this project does not set, and only after a `git checkout -b` an already-acceptable branch never performs — so it had never run once. The order is now unconditional, names a runnable command rather than a function, and is carried by `/implement`, `/gate-check` and `/deliver` alike; `/gate-check` on a clean trunk is the path that captures with no operator step. (STE-528)
- **STE-530 — An unmeasurable skip baseline names the command that measures it.** Every non-pass outcome now hands the reader a copy-pasteable command instead of prose, and `incomparable` is a fourth outcome with its own sentence and its own per-cause remedy rather than a relabelled pass. The previous wording named no command at all, which is how a wrong baseline came to be filled in by hand and shipped green. (STE-530)

Total test count at release: 10299 tests, 0 failures, 0 errors.

## [2.73.1] — 2026-08-26 — "Concur"

### Fixed

- An Epic-keyed milestone now binds by KEY, and the attach never mints. The canonical name embeds the key Epic creation allocates, so the name could never be the join: every attach missed the real Epic, minted a second one under a fresh key, and left the ticket parented where the reader would never look. Name drift — en-dash, NBSP, a stray space, an ordinary retitle — can no longer cause a duplicate. (STE-521)
- Minting a milestone Epic has a real home and a computable name. The adapter documentation ordered `createJiraIssue(summary=<canonical name>)`, a value that does not exist until after the call it is an argument to has returned; minting now creates with the human title, reads the allocated key back, derives the id, then the plan file is written. Binding no longer creates at all. (STE-522)
- A grandfathered numeric milestone under the Epic binding writes to the surface its reader reads. The writer routed on the declared binding alone and set a parent while the reader's own grandfather clause looked at labels, so nothing converged and a backfill sweep reported the same work done on every pass forever. (STE-523)
- The archival gate re-checks the predicate it opened with. It returned `asserted` after any non-throwing attach — not because it asked again, but because nothing threw — stamping an affirmative verdict on the exact state its own opening question called false, at the one boundary nothing downstream revisits. Each of its refusal routes now carries a remedy that fits its cause, replacing one shared line that invited a duplicate write on three of them. (STE-524)
- The milestone-mismatch remedy names operations that exist. Three surfaces sent the operator to a `/spec-write --rename-milestone` flag that has never existed, and the same sentence named Linear while diagnosing a Jira Epic. (STE-525)
- The branch substitution's prose states what the code requires: bare digits for a numeric milestone, the full `M_<epic-key>` token for an Epic-keyed one. Six statements across four files said "digits", which for an Epic-keyed milestone renders a branch the acceptance check then rejects — and collides with a future numeric milestone. (STE-526)

Total test count at release: 10092 tests, 0 failures, 0 errors.

## [2.73.0] — 2026-08-26 — "Callsign"

### Added

- The worker's remote-control name is derived, never typed (STE-518)
- Every spawned worker carries a name, on both paths (STE-520)

### Changed

- The confirm gate names the worker's bridge (STE-519)

### Fixed

- `remote_control: none` withheld the worker's NAME as well as its bridge, so an operator dropping the bridge lost the collision-preventing name the derivation exists to supply (STE-519, STE-520)
- The fresh-idea path was ordered to run the name derivation in prose, with no command to run — the derivation now ships a command-line entry point and the clause names it (STE-518, STE-520)
- The identity segment was never guarded against sanitizing away, so an identity of `###` composed a grammar-legal name carrying no discriminator at all (STE-518)

Total test count at release: 9879 tests, 0 failures, 0 errors.

## [2.72.0] — 2026-08-25 — "Imperative"

Executable delivery decisions. Every module `/deliver` ordered "never by eye" was unreachable at runtime — none carried a command-line entry point — so the order was prose, and a reader who could not execute it rendered the classification in its own words instead. That is what happened on M130.

### Added

- One runnable front door for the delivery decision: a single command prints the whole pre-spawn record — argument kind, route, resume state, the chain with each step's placement, effective merge policy, gate class and whether that gate relays — assembled from the modules that already own each answer and mutation-verified per delegate, so a second answer cannot hide inside it. (STE-513)
- A gate check that generates the inventory of unrunnable orders rather than carrying a written one: every module reference on the shipped surfaces is classified ordered, descriptive or harness, reachability is decided mechanically, and the count of orders that are both given and unrunnable is pinned so the next one reddens the run that introduces it. (STE-517)

### Changed

- The confirm gate shows the command's bytes rather than a retelling, falsified against the one-line prose a worker actually produced and self-approved; the six unexecutable orders are retired, the undefined phrase that run leaned on is deleted rather than defined, placement stops being editable, `/deliver` is stated to be the top of a pipeline and never a step inside one, and the spawn pre-flight probe gains the resume trigger it never had. (STE-514)
- The resume confirm gate is a registered entry rather than one reaching its class through the fallback meant for gates nobody has thought about. (STE-515)
- A stage cannot report a spawn it did not perform: the hand-off carries a receipt whose handle the stage did not compose, resolved through the spawning tool's own ownership check, fail-closed on every non-zero outcome with a named halt each. (STE-516)

Total test count at release: 9704 tests, 0 failures, 0 errors.

## [2.71.0] — 2026-08-24 — "Receipt"

Evidence ledger. A stage could report success in prose and be believed: the hand-off block described a gate section carrying pass and skip counts, and nothing anywhere checked that it did. Every count a stage reports is now read from the captured output of the commands that actually ran.

### Added

- The test-count parser reports skipped tests. `TestCount` gains a fourth counter extracted per stack — bun's `N skip`, pytest's `N skipped`, flutter's `~N` — all three routed through the hoisted last-match helper against module-level constants, so a per-file counter cannot shadow the summary total. That anchoring clause is not defensive over-engineering: the module already carries a fix for exactly this bug on the counters it had, and a new counter written the naive way reproduces it. The audit stage found the same defect class displaced one layer out, where an unanchored flutter pattern let a `~<digits>` fragment in trailing stderr win over the real counter. `total` deliberately never folds skips in on any stack, because it feeds the release line below. (STE-508)
- Newly introduced skips are red; pre-existing skips are not. A zero-skip rule would have failed this repository on the day it shipped, so the rule is a ratchet against one number remembered at the branch point, stored under `.dpt/` through the shared path module and written once per branch — a baseline that refreshes mid-run always reports a zero delta, which is a guard that cannot fail. An absent baseline gets its own `unmeasured` outcome rather than collapsing into a boolean: read as zero it makes every pre-existing skip look new, read as equal to current it makes every new skip invisible, and both wrong answers are killed by their own test. (STE-509)
- `/implement` carries the same evidence in its own report. The hand-off fence exists only under the orchestrator, so the guarantee had been a property of one invocation path rather than of the work. Both paths now render from one renderer that the report module delegates to without re-deriving anything. The audit showed why the obvious guard was insufficient — a copy-paste second renderer leaves most legs green, and a partial impostor that delegates one row and hand-builds the rest passed every one — so the mutation leg counts marker-carrying rows instead of joining them. (STE-511)
- `/implement` adds or edits the end-to-end tests its change needs, giving the `e2e_cmd` key declared last release its first consumer. Unit tests are written per criterion by an agent that never sees the running system, which is correct for unit tests and exactly wrong for end-to-end ones, so the suite drifted from the product one change at a time. A change with no end-to-end observable surface now records that decision rather than silently adding nothing — the quiet half, and the one most likely to be under-delivered, because "none needed" is right often enough to become reflexive. (STE-512)

### Changed

- A stage cannot report `ok` without machine-read evidence. The `deliver-stage-result` fence gains `drive:` and `e2e:` sections in fixed order after `gate:`, which now carries pass, fail, skip and the baseline delta; the line cap moves with the section change in one sweep so the pinned value moves once. Counts disagreeing with the capture take the existing bounded-retry-then-halt path rather than a second failure mode, and `status: ok` is refused on both grounds separately — a required count absent, and a count indicating failure. Verification rather than review found four defects in the guards themselves, including one branch that could be silenced with every shipped test staying green. (STE-510)

### Fixed

- Three seams between the five FRs above, each confirmed by execution before being fixed. Nothing ever captured a skip baseline, and an unmeasured baseline is a refusal ground — so the ratchet was permanently unmeasured and every real branch refused `status: ok`; the milestone's headline feature could not have fired once. One item pattern demanded leading whitespace while its sibling did not, so a counts line at column zero was invisible to both the counts check and the cardinality check, and a stage reporting `fail 3` graded green by dedenting. And the required-section set defaulted to all three regardless of what a project declared, so a repository declaring `run_cmd: none` and no `e2e_cmd` — this one included — refused on every standalone report for commands it had said it does not have. All five per-FR audits reported no missing criteria; the milestone-level review found all three. (STE-509, STE-510, STE-511, STE-512)

Total test count at release: 9355 tests, 0 failures, 0 errors.

## [2.70.0] — 2026-08-24 — "Ignition"

Runnability contract. The check skill was opt-in, its failure was advisory by default, and under non-interactive stdin both the adopt offer and the scaffold offer declined themselves — three paths that each ended with the pipeline reporting done about an app nobody started.

### Added

- The `## Verification` block declares how the project is run. The closed key set widens from two keys to four (`run_cmd`, `e2e_cmd`), and `run_cmd: none` is an answer — this project cannot be run — distinct from an absent key, which is no answer at all. A block declaring only the original two keys parses byte-identically to before, asserted against the shipped output rather than restated as a paraphrase of the implementation. (STE-503)
- A repo that documents how to run itself has to say so. `detectRunnability` reads a closed, named four-source set — a `dev` or `start` script, a Makefile `run` target, a README run heading, a run block in CLAUDE.md — and `/gate-check` probe #80 fails a repo where detection fires and no `run_cmd` is declared, naming the source that fired so `none` is a considered answer rather than a reflex. The failure this is designed against is an over-eager detector, not a missed one, so every source is mutation-verified in both directions: `build` is not `dev`, `run-tests` is not `run`, and "Running the test suite" is not "Running". (STE-504)
- The toolkit declares its own `## Verification` block, so the contract covers the repository that ships it. The slug heuristic is deliberately NOT widened to reach this repo's two drivers — a wider net would make discovery guess, and discovery never guesses — and the frontmatter arm that makes the narrow net workable is now asserted end-to-end against the real scanner rather than assumed from its prose. The FR records the cost of the block it did declare: the dogfooding is discharged for the declaration half and not the drive half. (STE-506)
- `/setup` seeds the new keys at bootstrap on both paths, so neither the runnable nor the not-runnable path leaves the key absent, and `/upgrade` carries a `verification-run-keys` migration entry that SPLICES `run_cmd: none` into an existing block rather than re-rendering it — a whole-block rewrite would stamp `verify_mode: advisory` onto every migrated project and silently defeat the new default. The entry declines the runnable half rather than inventing a run command it cannot verify, and `/upgrade` now points that operator at the gate probe instead of saying "Nothing to do." (STE-507)

### Changed

- A project that declares it can be run is now driven. When `run_cmd` names a real command the resolved check skill runs rather than being offered, `verify_mode` defaults to `blocking`, and a headless run that cannot drive FAILS instead of declining itself — the shipped no-stall guarantee is preserved, because failing and stalling are different outcomes and only stalling was forbidden. The reach is exactly the projects whose author wrote a run command: declaring `none`, declaring nothing, or writing `verify_mode` explicitly all behave as before, asserted against the shipped outputs rather than assumed. This supersedes a deliberate, well-argued default; the argument for why its precondition changed is recorded in the FR, not in the commit log. (STE-505)

### Fixed

- A CRLF- or BOM-authored CLAUDE.md made the whole `## Verification` section invisible: the parser split on `\n` and matched the heading by exact equality, so a Windows-authored block returned defaults and the project's declared `verify_skill` was silently ignored. Worse, the closed-key-set check that exists to stop a typo disabling verification was itself disabled — an out-of-set key on such a file never threw. Shipped since the block was introduced; the parser now folds through the same shared CRLF/BOM normalizer its sibling readers in the shared adapter layer already route through. (STE-503)

Total test count at release: 9054 tests, 0 failures, 0 errors.

## [Unreleased]

## [2.69.0] — 2026-08-24 — "Pinpoint"

FR-scoped delivery. `/deliver` given the entry shape it advertised but did not have: naming one task now delivers that task.

### Added

- `/deliver` classifies a resumed FR at FR scope, in its own two-state vocabulary rather than the milestone's six, and reports whether building it would leave its milestone with nothing active left. Assembled from the shipped binding and review-flag helpers rather than a second scan, so the count that decides whether a release happens has one home. An FR bound to no such milestone, or already archived, refuses in the canonical shape and says which of the two it is. (STE-500)
- An FR-scoped chain stops at the pull request while siblings remain, and auto-extends through `/spec-archive` and `/ship-milestone` only when the FR is the last active one — with `/spec-archive` explicit and strictly before the ship step, because a single-FR `/implement` run leaves the FR at `status: active` and archives nothing. The confirm gate renders the remaining-FR count and which branch that count selected, so a miscount is visible before anything runs rather than after a release. (STE-501)

### Fixed

- Naming a single FR no longer delivers its whole milestone. `/deliver` read the FR's `milestone:` frontmatter, discarded the FR, and built, version-bumped and released every task in that milestone with nothing in the run saying the scope had widened. The routing now carries a scope discriminator alongside the resolved FR, and the milestone-identity path is asserted byte-identical rather than assumed so. (STE-499)
- The FR-scoped rule is stated on the surface a live run reads. The previous milestone repaired a defect caused by a contract living only in a reference the skill marks "not required reading", then reproduced it four requirements later; this one writes the rule — and the call shape that reaches it — onto the skill itself, asserts the two surfaces agree rather than checking each alone, and pins the placement with a mutation that moves the rule back into the reference and requires it to go red. (STE-502)

Total test count at release: 8688 tests, 0 failures, 0 errors.

## [2.68.0] — 2026-08-18 — "Compact"

Deliver pipeline contract repair and resume. Two field reports from a live three-repo run, plus the two entry shapes the pipeline lacked.

### Added

- Approval gates carry a class — content, mechanical, irreversible — each naming its decider. An operator can delegate the mechanical class for the rest of a run by saying so; it is restated once before taking effect and reaches later workers only through kickoff text. No statement, however general, ever delegates merge, push to trunk, deploy, publish, or an outward-facing message: that exclusion is a shared module plus `/gate-check` probe #78, with every guard drop-one mutation-verified. Relay-everything remains the shipped default — a run where the operator says nothing behaves exactly as before. (STE-493)
- Merge policy can be tightened conversationally and never loosened, enforced by a restriction-only ratchet and `/gate-check` probe #79. The legal transitions are exactly `offer → never`, `auto → offer` and `auto → never`; none targets `auto`, so the shipped "never inferred" and "strictly opt-in" guarantees hold by construction rather than by a runtime check that could drift. The override never persists to CLAUDE.md. (STE-494)
- A milestone plan can declare the repo it targets. Declaring none means the invoking session's repo, so every existing plan behaves exactly as it did. A cross-repo toolkit target runs its spec-writing inside that milestone's worker so tracker and specs bind correctly; a target with no toolkit runs a reduced chain — do the work, open a PR — and a target that cannot be located refuses rather than silently falling back to the invoking repo. (STE-495)
- `/pr` can open a pull request as a draft, on the tracker-mode path as well as the tracker-less one, with the state named in its closing report. The default remains non-draft. When the host or CLI cannot open a draft it says so rather than silently opening a normal pull request. (STE-496)
- `/deliver` can resume a milestone already under way, classifying it read-only from what is on disk into the states that change the entry point and rendering both the state and the intended chain before anything is spawned or claimed. Built as assembly over four existing helpers rather than new machinery. (STE-498)

### Fixed

- The `deliver-stage-result` hand-off contract now reaches the stage that must satisfy it. Every shipped check for this contract read `/deliver`'s own prose, which is exactly why a contract with no producer anywhere in the toolkit passed all of them — and why a live run produced three fully successful chains the contract, followed literally, would have halted. The contract now travels in the kickoff task text on the operative surface, and a new smoke fixture group grades a captured worker stage report; its predicate rejects the orchestrator's own well-formed example, which any token-grep would have accepted. (STE-492)
- `/deliver` recognises a milestone or FR identity instead of accepting it as a fresh feature idea. Naming one used to enter the design phase and begin brainstorming work whose specs already existed and were often already merged, with no signal until a Socratic question arrived about something that shipped last week. Recognition rides the shared milestone-token grammar, so all three minted forms are understood; an identity naming no plan file refuses and names both plausible intents. (STE-497)

Total test count at release: 8565 tests, 0 failures, 0 errors.

## [2.67.1] — 2026-08-17 — "Verdict"

The two driver-level findings from the 2026-08-16 `/conformance-loop` run. Both surfaces are the maintainer's own harness — the loop driver and the smoke driver — so nothing in this release changes anything a downstream project touches.

The first is a design collision rather than a defect in either half. An earlier release made each leg's exit code carry its verdict; the collection gate, written before that, aborted the whole iteration on any non-zero code. Both decisions were correct when they were made, and together they meant the loop could not emit its own report on the runs that matter most — because a capture-only leg that finds anything is exactly the case that reconciles to a non-zero code.

### Fixed

- The RC-collection gate classifies a non-zero leg against its verdict artifact instead of reading the bare code (STE-490). `RC_VERDICT_NON_PASS` (64) is the normal outcome of a capture-only leg that **declared** findings, so treating it as a crashed subprocess stopped the iteration before aggregation every time the legs found something. It is also not self-describing: a leg whose grandchild chain never completed reconciles to the *same* 64, so the integer alone cannot separate "we found things" from "the run never happened" — only the artifact can. At 64, and only at 64, the gate now reads it: a declared `fail` proceeds, while an armed trigger, a declared abort, a contradicting pass, and a missing, malformed, stale or unreadable artifact each still abort, as does every other non-zero code. The existing fail-closed hardening for the missing, empty and non-integer rc-file shapes is preserved byte-for-byte, verified by byte comparison rather than by substring. The gate's own bash fences are extracted and executed against both artifact classes, and four independent mutations confirm the decision path can fail: removing the artifact consult lets an armed *and* an artifact-less leg both proceed. The same lesson was recorded on 2026-08-01 and went unfixed; that recurrence is on the record rather than smoothed over.
- The fixture-roster line spelling is stated once, at the point a leg reads before writing its findings file (STE-491). One leg compacted its whole roster onto a single line, so a search for the documented `runtime check:` spelling returned zero matches there — byte-indistinguishable from a leg that skipped the roster entirely, which is the silent-skip shape this project treats as worse than a loud failure. The rule now names the authority module as the producer and refuses the compacted hand-tally outright, and fixture group 12's contract cites it instead of restating it. Preventive rather than corrective: no automated consumer depended on the spelling at the time of the fix, and the renderer itself was already emitting the canonical form on every leg.

Total test count at release: 8020 tests, 0 failures, 0 errors.

## [2.67.0] — 2026-08-17 — "Refutable"

Seven findings from the 2026-08-16 `/conformance-loop` run. The canonical chain ran 6/6 green on all three legs — every item below is an assertion defect in the maintainer's own harness (`.claude/skills/smoke-test/SKILL.md`), not a regression in a system under test. Nothing in this release changes a surface a downstream project touches.

Six of the findings were false REDs against healthy subjects; two were false GREENs, which is the more dangerous half and the reason the harness below checks non-vacuity in both directions.

### Added

- Falsifiability harness for repaired fixture assertions, with halt-on-vacuous (STE-483). A registry row names a SITE in the SKILL rather than carrying a shell, so the bytes executed are the bytes shipped; the mutation must remove an assertion's actual subject, and a rewording is refused rather than scored; every comparison is over counts, so a mutation that silently never applied cannot read as a pass. The halt token resolved to `harness-fails` against three archived captures, and all twelve registered clauses are falsifiable with a non-zero removal count.

### Fixed

- Fixture group 7's `tdd-result` count reads forked-child `tool_result` content (STE-484). The retired form anchored to line starts a streaming capture does not have and returned 0 on every run, healthy or dead; the documented repair returned 0 as well, because it projects assistant text and the orchestrator's children are forked. Correctly scoped: linear 8, jira 6, none 6. Both retired forms are recorded with their opposite vacuity reasons.
- Fixture 3c asserts the probe id and verdict as an `any-of` over measured renderings (STE-485). `/gate-check` composes its verdict block per run, so both were run-dependent: the same leg rendered probe #37's id underscored 17 / hyphenated 0 on one date and underscored 0 / hyphenated 2 on another. A token-vs-source check now resolves an asserted token against the source that emits it at the asserted layer, so a fixture cannot assert a token no shipped code emits.
- Phase 4's claim witness inherits fixture 10a's sampling-gap carve-out (STE-486). A run that claimed and finished inside one poll call was failed for evidence its own sampler never had a chance to record. The carve-out is single-sourced rather than restated, and 10a itself is byte-unchanged.
- Phase 9 artifacts carry the tracker segment and are written outside the repository (STE-487). Three concurrent legs previously wrote identical filenames and overwrote one another, leaving roughly two megabytes of untracked debris in the toolkit tree. An enumerator over both harness SKILLs turns the per-run-path rule into an enforced gate rather than a restated claim.
- Assertions contradicting documented runtime behaviour are retired (STE-488). Group 4 demanded an archive file after an invocation form the same document twice states does not archive; groups 9a and 9b demanded verbatim probe messages a reformatting renderer never emits. The propagation-commit greps are tightened onto the fixed subject, and M126's byte-unchanged scope guard is retired at the moment it named as authorised — it compared the working tree to `HEAD`, so it went green the instant its own milestone committed.
- Fixture group 2 matches safely on streaming captures and stages its subject in isolation (STE-489). One wildcard matched twice where the word it sought occurs zero times and matched nothing where the probe behaved correctly — opposite errors, same regex, same run. Staging is now committed and canonical-shaped so the group's verdict is attributable, and sub-fixture 2b reads probe #26's own row instead of the run's aggregate verdict.

Total test count at release: 7950 tests, 0 failures, 0 errors.

## [2.66.0] — 2026-08-17 — "Aloud"

M126 — Shipped-Surface Conformance Fixes. Six findings from the 2026-08-16 conformance run, every one of them on a surface a downstream project actually touches. The through-line is things that were happening silently: a commit subject that could not fit the hook the same toolkit installs, a run that created tracker state and then dropped its commit, a refusal only a human could recognise, a probe that read directory listings but not sentences, a second plan file nobody counted, and a permission merge that never said what it had done.

### Changed

- **`/setup` reports what the allow-list merge added, and the commit grants cover their real invocation forms.** `/setup` has always merged the canonical allow-list into whatever list the caller supplied rather than replacing it — intended, load-bearing, and now confirmed three separate times (2026-07-20, 2026-07-27, and 2026-08-16, where 22 caller entries became 43). What was missing was any signal, so the list a reviewer reads in a PR diff was the opening posture and not the effective policy. New `mergeAllowListReport` + registered `setup_allowlist_entries_added` row names the caller count, the added count and the merged total, and it fires on the quiet path too: when the caller supplied no list the added count IS the full scaffolded count, and when zero were added the row still renders saying so — there is no skip branch, because a silent skip and a broken report are indistinguishable. The merge itself is byte-unchanged (the wrapper delegates to an untouched `mergeAllowList`). Separately, `templates/permissions.json` moves `git log` and `git commit` to the `:*` prefix form and adds `echo:*`, so the chained and heredoc commit invocations the conformance legs were denied are covered by declared, covering-shaped grants — which is a documented posture under the prefix/exact rule semantics, not a measurement of what the live classifier admits. (STE-482)

### Fixed

- **The `§ 4b′` propagation-commit subject now fits the 72-character hook the toolkit ships.** The prescribed subject embedded the removed path between a fixed 55-character prefix and tail, leaving a 17-character path budget — `src/.placeholder.test.ts` rendered 79 and a plugin-internal module path rendered 110, so the template was unsatisfiable for nearly any real path rather than merely long ones. New `propagation_commit_message.ts` renders a fixed 59-character literal that no caller input can lengthen; the removed paths and every prose-mention `file:line` plus snippet move into the commit body, which the hook does not read. A pre-write cap assertion refuses in the NFR-10 shape before anything is handed back, `--no-verify` appears on no path in either its long or short form, and `templates/git-hooks/commit-msg.sh` is byte-unchanged — the 72-character rule is the authority, not the thing that bends. Reapplies the STE-461 resolution shape to a second site. (STE-477)
- **`/spec-write`'s trunk-invocation path reaches its commit, and says what it created if it does not.** Invoked from trunk with the auto-approve marker, the branch gate took its `created` outcome and the run then ended with the FR staged, zero commits ahead of trunk, and another skill's report as its closing output — while a real Epic and Task already existed on the tracker. The ordering that was only implied in prose is now a module the skill calls: `spec_write_trunk_invocation_path.ts` enumerates the ordered steps and the only three terminal states, `§ 7a` instructs the skill to classify its own run before `§ 7` emits and to treat anything else as a hard stop, and `§ 7` states that the closing output is `/spec-write`'s own summary and never another skill's report. Tracker items created before a staged-but-uncommitted exit now owe an explicit closing disclosure — scoped to the disclosure line, because the defective run narrated its own ticket ids fourteen times mid-flight and a presence-anywhere check would have scored it as disclosed. (STE-478)
- **`/brainstorm` raises the machine-readable refusal when it cannot ask.** Of the five skills carrying a FIRST ACTION clause, four named the canonical `<dpt:requires-input-refused>` marker and all four scored `ok-refused` on every conformance leg; `/brainstorm` omitted it and failed all three, differently each time — proceeding under stated assumptions, refusing in prose, and ending its turn on an unanswerable question. The clause now names the marker verbatim with the same rationale wording its compliant peers carry, and the refusal ships as a set: registered `brainstorm_socratic_refused` token, rendered closing-summary prose, and new gate probe #77 `first_turn_refusal_marker` proven non-vacuous against both a compliant fixture and a marker-stripped one. Second-order half: `assertFirstTurnShape` now returns `violation` rather than `vacuous` when a run wrote no scaffold and emitted neither an ask nor a refusal, so the breach names itself instead of scoring as inconclusive — while an empty transcript and a scoped-away scaffold stay genuinely inconclusive. (STE-479)
- **Gate probe #37 reads prose, not only directory-tree leaves.** A deleted file's name survived in ordinary sentences because the scan skipped everything outside a fence. Widening it surfaced 46 rows against this repo's own specs rather than the four the finding estimated, and most were not stale at all: a marketplace repo's specs address plugin-relative paths, which resolving against the repo root alone mislabels. So the probe now resolves a token under the project root or under any `plugins/<name>/` sub-root carrying a `.claude-plugin/plugin.json` manifest, skips `<placeholder>`-templated expressions scoped to the expression rather than the line, and tags every row `treeLeaf` or `proseMention` so the existing edit policy — delete leaves, record prose for operator amendment — holds unchanged. Prose rows carry their own reason and remedy wording and never the directory-tree sentence. The genuinely stale references in `specs/technical-spec.md` and `specs/testing-spec.md` are corrected rather than deleted, and the repo dogfoods clean at zero. (STE-480)
- **A tracker-less project ends up with one active plan file.** `/setup` scaffolded `specs/plan/M1.md` and the first `/spec-write` minted `specs/plan/M_<TAIL>.md` beside it, leaving two active plans under two naming schemes — hidden because probe #73 exempted the scaffold. New `consume_scaffold_plan.ts` consumes the scaffold at mint time instead: it renames in place, records the minted `id:`, drops the `kind:` line and keeps the body byte-identical, gated on the minted identity so consuming a tracker-mode scaffold is structurally impossible, refusing rather than clobbering an existing plan and restoring the file if the rename fails. The seeded content survives, which is why this was chosen over not scaffolding at all — `/setup` pre-fills that plan with real paths and gate commands. Probe #73's exemption is narrowed by co-presence rather than retired: a lone scaffold is still exempt, `kind: legacy` is untouched, the tracker arms are untouched, and an unconsumed scaffold beside an active minted plan is now an error. (STE-481)

Total test count at release: 7712 tests, 0 failures, 0 errors.

## [2.65.0] — 2026-08-15 — "Blueprint"

M125 — Template-Source Bootstrap. Starting a new project next to an existing one means re-deriving process config that already exists one directory over. This release lets `/setup` bootstrap from a template project: a read-only analyzer inventories what the template offers, and a Socratic child skill walks reuse selection, adapts names, previews one diff, and lands everything in the normal single bootstrap commit.

### Added

- **Template-source analyzer module.** New `template_source_analyzer.ts`: `analyzeTemplateSource(sourceRoot)` inventories a template tree into four reuse categories — process config (CLAUDE.md, settings, MCP, git-hook templates), curated manifests (per-entry rows delegated to the canonical deps/best-practices manifest modules — never re-parsed), scaffolding configs by name detection, and top-level source trees — plus `wholeProjectCandidate` and `isGitRepo` flags. Pure synchronous reads, zero mutation; missing or non-directory roots refuse in the NFR-10 canonical shape; malformed manifests surface as category-level warnings, never hard failures; dangling symlinks in a foreign tree are skipped, not crashes. Ships with an `import.meta.main` CLI leg (JSON on stdout, refusal on stderr, exit 2) so consumers invoke it executably. (STE-468)
- **`/setup --template <path>` flow via the `setup-template` dispatch child — the 27th skill, 9th dispatch child.** The flag lands as a net-zero-line change to the cap-bound setup SKILL and dispatches to a new non-fork child (`user-invocable: false`, model-invocable — the menu-exile precedent): analyzer run via bun → categorized inventory table → Socratic per-category selection (per-entry filtering for manifest rows; nothing copied without an explicit selection) → copy/adapt with project-identifying name rewrites → ONE unified diff behind an approval gate → files ride the normal single bootstrap commit with the porcelain pre-flight accounting for the copied set. Whole-project mode full-tree-copies (minus `.git` and deselections) with a collision-safe timestamped backup before any transform. Headless runs refuse with the machine-readable requires-input marker — reuse selection has no safe default, no auto-approve carve-out. Counts move 26→27 skills / 8→9 dispatch across every pinned surface; smoke fixture group 13 asserts the refusal with `SMOKE_LEGS` untouched; `docs/setup-template-reference.md` carries the narrative. (STE-469)

Total test count at release: 7489 tests, 0 failures, 0 errors.

## [2.64.0] — 2026-08-15 — "Playbook"

M124 — Best-Practice Sources. House rules live in scattered documents nobody checks at review time. This release gives projects a curated, gate-checked catalog of best-practice docs — a parallel twin of the deps stack — and makes `/implement`'s review actually consult it: scope-matched docs are read directly during Phase 3 and violations ride the existing bounded review loop, with a loud literal token when the lens legally skips.

### Added

- **`specs/best-practices.yaml` manifest module + day-one hygiene probe #76.** New `best_practices_manifest.ts` (read/write/add/remove/find) cloned verbatim from the deps-manifest idiom with two deliberate divergences: a closed entry schema (`{name, path, scope?, topics?, notes?}` — unknown keys refuse) and repo-relative path enforcement (POSIX absolute, Windows drive-letter, UNC, and `..`-traversal forms all refuse). Malformed manifests throw `BestPracticesManifestShapeError` in the NFR-10 canonical shape at read time — never a silent skip or partial parse; absent file ≡ empty manifest. Gate probe `best_practices_manifest_hygiene` (severity error, vacuous when the manifest is absent) validates shape and that every entry's `path` resolves on disk, registered day-one per the twin-parity lesson — probe-count pins move 75→76 across every surface. Review hardening: adjacent `**` glob segments collapse before regex compilation, and single-line field values are enforced against newline injection; 25 guard mutations killed. (STE-465)
- **`/best-practices` management skill + `/setup` seeding — the 18th user-invocable skill.** Add/edit/delete/list on the manifest, mirroring the `/deps` idiom; add/edit flows are Socratic (AskUserQuestion per step) and every write routes through the manifest module — shape errors refuse, invalid entries are never written. `/setup` gains an opt-in re-entrant seeding step: existing manifest as baseline, fresh proposal as a unified diff behind an approval gate, cancel keeps the file untouched. Skill counts move 17→18 user-invocable / 25→26 total across every pinned surface. (STE-466)
- **`/implement` Phase 3 best-practices conformance lens.** When the catalog has entries, deterministic scope-glob preselection (`selectEntriesForChangedFiles` + an executable `select` CLI leg) picks the docs whose globs match the FR's changed files — entries without `scope` always apply — the curated docs are read directly (no research fork), and violations are filed as ordinary review concerns inside the bounded 2-round resolve-or-escalate loop: never a new blocking gate, never an auto-fix outside the loop. MUST-emit disposition pair `best_practices_lens_applied` XOR `best_practices_lens_skipped_no_manifest` registered in the canonical capability map and probe #44 sites; smoke fixture group 12 asserts the disposition surface end-to-end with `SMOKE_LEGS` untouched. (STE-467)

Total test count at release: 7429 tests, 0 failures, 0 errors.

## [2.63.0] — 2026-08-15 — "Conductor"

M123 — Deliver Pipeline Orchestrator. The M122 cycle proved the full delivery pipeline works when a supervisor drives it by hand — one fresh worker per milestone, every approval gate relayed. This release automates that topology behind a single command, with an operator-controlled orchestration config deciding how hard spawned workers think and what happens to a finished pull request.

### Added

- **Closed-schema `## Orchestration` CLAUDE.md block + `readOrchestrationConfig(projectRoot)` reader.** Two operator knobs: `default_effort` (`low|medium|high|xhigh|max|ultracode`, default `ultracode`) and `merge_policy` (`offer|auto|never`, default `offer`). Absence ≡ defaults — no migration; invalid values and unknown top-level keys refuse in the NFR-10 canonical shape naming the offending line and the legal set; reads are CRLF/BOM-normalized; the template gains a commented stub documenting both keys. `auto` is never inferred — only the literal `merge_policy: auto` line enables it, an operator decision recorded in the FR. (STE-463)
- **`/deliver` pipeline orchestrator — the 17th user-invocable skill.** Inline `/brainstorm` + `/spec-write` with their Socratic contracts untouched (never proxied, never batched), then one fresh visible agent-toolkit worker per milestone running `/implement M<N>` → `/ship-milestone M<N>` → `/pr` strictly serially — parallel milestones collide on probe-count pins and release files, so serial is the invariant. Fenced `deliver-stage-result` hand-offs (fixed section order, line cap, `- (none found)` fallback) with one scoped retry then a deterministic halt naming the stage; every worker approval gate relayed to the operator via AskUserQuestion with the answer forwarded by keystroke — the auto-approve marker is never injected and no approval is ever fabricated; post-PR closure routes on `merge_policy`; a hard headless refusal carries the machine-readable refused marker with no carve-out; pre-flight halts with verbatim install instructions when the spawn-agent skill is missing rather than degrading to invisible subagents. Narrative lives in `docs/deliver-reference.md` (the SKILL stays at 92 lines under the NFR-1 cap); smoke fixture group 11 asserts the refusal end-to-end and is mutation-verified. Skill counts move 16→17 user-invocable / 24→25 total across every pinned surface. (STE-464)

Total test count at release: 7292 tests, 0 failures, 0 errors.

## [2.62.0] — 2026-08-15 — "Nudge"

M122 — Ship-Ready Milestone Nudge. Probe #63 turns the gate red only after a milestone's plan reaches the archive, and the `/implement` ship offer fired only on milestone-scoped runs — so a milestone whose feature work was all done but whose plan was never closed could linger unshipped behind a green gate indefinitely. This release closes the pre-archive gap with one shared predicate consumed by both surfaces, so the gate's definition of "ship-ready" and `/implement`'s can never drift apart.

### Added

- **Probe #75 `active_plan_ship_ready` names every ship-ready active milestone.** A plan is ship-ready ⇔ zero active FRs and ≥ 1 archived FR bind its milestone token — frontmatter reads only, `M<N>` and `M_<epic-key>` plans alike, no git and no network. Severity is warning by construction (the report's violations array cannot hold a member): one GATE PASSED WITH NOTES row names the milestones and the exact ceremony commands. `ship_state: parked` plans surface through the existing parked-note idiom instead of the nudge, the `shipped_in: null` template sentinel reads as unshipped rather than malformed, a plan with a real stamp is never nudged, and zero-FR or plan-less trees are vacuous. `/implement`'s single-FR runs consume the same `shipReadyMilestones` export through a read-only `bun run` CLI after Phase 4 close and offer the ceremony on the spot — `/spec-archive` then `/ship-milestone`, each behind its own approval gate; milestone-scope runs silently skip the offer because Phase 5 already owns that path, so no run ever double-offers. The FR's audit caught the offer's original command pinned in prose but unable to execute from a consumer project; the shipped plugin-rooted form is byte-pinned in a meta-test and exercised end-to-end by spawning the CLI against a fixture tree (STE-462)

Total test count at release: 7209 tests, 0 failures, 0 errors.

## [2.61.0] — 2026-08-10 — "Conformant"

**What the conformance run found, which is the reason this release exists.** The 2026-08-08 run was the first to exercise `mode: none` — the default configuration of every project this toolkit bootstraps — as a real leg rather than a bench fixture. It produced **five high-severity findings. Two are fixed here.** The other three are unfixed and no FR claims them.

**Five is a floor, not a count.** Two of the three legs were killed by a weekly usage limit after their canonical chains completed and lost their findings files entirely; only one leg wrote its findings incrementally. The run's own report says it "kept 6 findings and lost an unknown number", so any statement of the form "the run found N" describes what survived the kill, not what the run observed.

**The `/implement` claim defect is PRE-EXISTING and this milestone is why it became visible.** `LocalProvider.claimLock` built a commit subject whose fixed overhead is 62 characters, while the `commit-msg` hook `/setup` installs into every bootstrapped project caps subjects at 72 — so the branch could be at most ten characters, against a house convention that routinely produces thirty-five. Measured: `main` (4) accepted at 66; a 35-character branch refused at 97; a 68-character branch refused at 130. It had never been seen because the claim had no production caller and the autonomous legs never install the hook. Making the tracker-less claim a hard entry gate is what turned a latent defect into a blocking one, so the fix ships in the same release as the gate rather than after it.

**The honest boundary.** No offline test can prove a `claude -p` child actually follows corrected prose. Every prose surface here is pinned, executed where it is executable, and mutation-verified — but the instruction's effect on a real autonomous run is demonstrable only by the next conformance run. That is a limit of the method, not an omission.

**This release is not tidier than the work.** Several acceptance criteria are Partial by construction — the commitlint conformance arm cannot resolve upstream config inside a fixture and says so rather than fabricating a pass; one diagnostic branch is unit-asserted with no end-to-end fixture. Cross-commit atomicity between the leg enum and the fixture rosters is **unenforced by design** and documented as a known absence rather than covered by the green suite. `specs/notes/follow-ups.md` records gaps that remain deliberately open, including three high findings this milestone did not fix.

### Added

- **`mode: none` is now an always-on third leg** of the project-local `/conformance-loop` and `/smoke-test` skills, end to end, with a `--legs` selector carrying a fail-closed zero-legs guard (STE-447, STE-448)
- **Two new fixture groups** covering the tracker-less path: group 9 for identity surfaces, group 10 for the lock lifecycle (STE-450, STE-451)
- **A falsifiability harness and one-way derivation binding for `SMOKE_LEGS`**, plus an N-leg termination harness whose bash fences are lifted out of the document and executed rather than read (STE-445, STE-452)
- **A lock-provider fixture harness that installs a real shipped `commit-msg` hook.** Nothing in the suite had ever done this, so the toolkit's own producer and the toolkit's own gate had never met — which is why a full green gate sat over a shipped defect. It proves the hook live per fixture and carries a hook-free control, so a refusal can never be attributed to the fixture's own setup (STE-461)

### Changed

- **`SMOKE_LEGS` is the sole leg-set authority**, with five derivation surfaces, and every fixture group's roster was audited against it — resolving a contradiction `/setup` step 7c had carried (STE-446, STE-449)
- **A leg registered in `SMOKE_LEGS` but rostered by no fixture group is now refused instead of rendering a vacuous pass.** `smoke_fixture_groups.ts` gains `groupsCoveringLeg` and a second CLI boundary guard: such a leg exits 2 with a diagnostic naming the fault, where it previously exited 0 after rendering all eight groups `not-applicable` — indistinguishable, to any reader or downstream aggregator, from a clean run. The everything-applies fallback for genuinely *unrecognized* legs is untouched and deliberate: a typo'd leg still reports `not-reached` rather than acquiring a by-design exemption, so its gap stays visible. This is a behavior change to a surface that ships to every plugin consumer, not a test-only edit. It is **unreachable in production until M121's next FR widens the leg enum** — while the enum is `["linear","jira"]` every registered leg is rostered, so no input reaches the new path; it is exercised today only through the mutation harness, which reaches it by widening the enum in a temporary copy. The refusal is **CLI-boundary-only**: the library render and reconcile functions still resolve such a leg to eight `not-applicable` records, which matters only once a library caller exists or the enum widens (STE-445)

### Fixed

- **`LocalProvider` lock commits now conform to the hook this toolkit installs.** The branch leaves the commit subject and moves to a message body line, so subject length is **constant at 58 characters** and maximum branch length is unbounded rather than merely larger. Verified by execution against the real shipped hook on 4-, 35- and 68-character branches: three byte-identical subjects, three landed commits (STE-461)
- **A rejected lock commit no longer corrupts the tree, and still fails loudly.** All three lock operations assert their subject fits before touching anything, and on any rejection roll the tree back and **rethrow** with a diagnostic naming the subject, its length, the cap and the underlying hook stderr. A downstream project's own hook, a signing failure or a stale index lock now take the same path — none can leave a lock present with no witness commit. A failed rollback appends to the original error, never replaces it; a rollback that returned normally would make a project where every claim silently fails indistinguishable from one where they succeed (STE-461)
- **A rejected release no longer reads as a completed one.** It previously left the lock deleted with the deletion staged, which every check reading absence as proof-of-release reported as success — defeating the two-sided predicate two FRs were spent establishing (STE-461)
- **Step 0.d names which conjunct failed** instead of refusing opaquely, and its ownership check is re-homed onto the predicate `LocalProvider` already uses internally, so producer and verifier stop being independently-worded restatements of one rule (STE-461)
- **The tracker-less lock evidence is two-sided** — the durable claim witness plus the absence — and is captured before the phases a usage limit forfeits (STE-456)
- **The tracker-less claim step gained an instruction shaped like its siblings**, naming a module path and a call form where it previously named neither, and the artifact it produces is now verified (STE-457)
- **An acceptance criterion that no healthy run could satisfy was corrected** — it demanded a plan id byte-identical to an FR's, which a two-FR milestone cannot produce (STE-455)
- **A capture-equivalence guard compared a fixture against itself** across runs via basename identification; it is now bound to its own run (STE-458)
- **Milestone-scoped test files survive their own archival.** Archiving this milestone the first time took the gate from green to fourteen failures **and three silent skips** — the quiet half being the dangerous one, since a green pass count at an inflated skip count reads as success (STE-459)
- **Two lock-evidence guards could not detect the change that followed them.** The fence negative stayed green when the pattern lost its leading anchor or its trailing space — the two widenings a subject repair performs — and the window budget asserted only that headroom was positive, so its recorded figure could rot unnoticed. Repaired before the change they had to catch (STE-460)
- **`--dry-run` prose narrowed to what actually ships**, and the report shape generalized to N legs (STE-453)

Total test count at release: 7184 tests, 0 failures, 0 errors.

## [2.60.0] — 2026-08-05 — "Ledger"

M120 — Jira Milestone-Identity Enforcement. The second half of the defect v2.59.0 closed for tracker-less projects. Probe #73 was bidirectional but asymmetric: under `mode: none` a freshly created sequential plan is an error decided by git provenance, while under *any* tracker mode the only rule was that no plan may carry an identity key. A sequential `M<N>` plan in a Jira project was therefore fully gate-clean — which is how two consumer projects accumulated five of them in the fortnight after the Epic-first path shipped, with a green gate on every run and no signal to anyone. The asymmetry was invisible because both halves live in one module and each looked complete on its own.

### Fixed

- **Probe #73 polices sequential milestone plans under `mode: jira`.** The provenance classifier the tracker-less arm already uses gains an optional epoch parameter — defaulting to the existing constant, so every current caller keeps today's behaviour by construction — and a third branch dates non-minted sequential plans against a new `JIRA_EPIC_EPOCH` of this release's ship date. The four dispositions match the tracker-less arm: introduced at or after the epoch fails, before it stays silent, an undatable plan raises a clearable advisory naming `kind: legacy`, and `kind: scaffolding`/`kind: legacy` exempt outright through the same CRLF- and BOM-safe frontmatter path. The branch keys on the **mode string**, never on the not-tracker-less boolean, and that distinction is the whole FR: the boolean lumps together two modes with opposite expectations, since sequential numbering is correct for Linear by explicit prior decision and wrong for Jira — a widened branch would fail this repository on its own 118+ archived sequential plans. The epoch is deliberately a *second* constant rather than a reuse of the tracker-less one: reusing it would date the boundary ten days earlier and retroactively flag five plans in projects whose history cannot be edited, a forced migration through the side door. No plan extant today needs rewriting, and the pre-existing tracker-mode `id:`-absence rule still fires alongside the new check rather than being replaced, so a plan can violate both and report both. Because the arm cannot fire on this repository, fixture tests are the only evidence it works: every test was mutation-verified against a fully reverted pre-change tree, which caught two assertions that a green suite hid — a source pin satisfied by the module's own header comment, and an advisory row that asserted no epoch and so would have stayed green if handed the wrong one (STE-443)
- **The prose describing Jira milestone binding no longer contradicts the code.** `/spec-write` carried two instructions that could not both be followed: one section describing Epic-first allocation, and — on the path a run actually takes when it creates a feature ticket — a flat claim that Jira read-merge-writes a milestone label. A model reading the file in order met the second at the moment it acted, which is exactly what the consumer projects contain. `/gate-check`'s row for probe #26 carried two further falsehoods on one line: that the binding value is wired in production from the active adapter's Schema M frontmatter, when no code anywhere parses that key and the value comes from a caller-supplied deps object; and an enumeration naming two of the three binding kinds the code handles, omitting the epic branch the Jira adapter actually declares. Both are corrected, and because the FR's requirement is that *no* surface may carry either defect, the same two errors were removed from `/implement`, `/spec-archive`, the adapter reference doc, the probe's own JSDoc, and two stale test comments. The reference doc's label-only description was being held in place by a *passing* test asserting the row must mention the label and its read-merge-write; no test was weakened — the row is now Epic-first with the legacy label documented as the fallback, which satisfies those pins honestly (STE-444)

Total test count at release: 6620 tests, 0 failures, 0 errors.

## [2.59.0] — 2026-08-04 — "Provenance"

M119 — Mode-None Milestone Identity Enforcement. Reported from the field: two sibling repos under identical `mode: none` config diverged — one minted `specs/plan/M_JJW40A.md` recording its `id:`, the other produced `M2.md` and `M3.md` with sequential numbers and no `id:` key at all — and `/gate-check` reported CLEAN in both. Two independent halves: the producer made skipping the mint reachable, and the gate could not tell a freshly mis-named plan from a legitimately old one, because it grandfathered on filename shape alone. The invariant was unenforceable for exactly the new milestones the probe existed to protect.

### Added

- **`/upgrade` repairs projects already holding mis-named tracker-less plans.** New scripted registry entry `mode-none-sequential-milestone` mints a fresh identity, renames the plan, records the minted id verbatim, and rewrites the `milestone:` binding of every FR — active and archived — that referenced the old token, all in one approved commit. A plan that has already shipped is never renamed: relocating it would trip probe #63 `plan_ship_coherence`, so it is reported with that reason and left alone. This reverses the coexistence-without-migration stance taken when minting shipped (STE-417 AC.5); the reversal is deliberate, because the same shape is now also what a mis-named fresh plan looks like, so leaving it indefinitely means leaving real defects indistinguishable from cosmetic ones. Its `introduced_in` is the **shipping** version rather than the release that made the state legacy — the registry's prose says otherwise, but `assertMigrationDeclared` enforces equality with the version being shipped, so the documented reading passes every unit test and then refuses the release (STE-442)

### Changed

- **`/spec-write` routes milestone allocation through one dispatcher instead of three prose branches.** The allocation guard was a single ~900-word paragraph whose opening sentence commanded the sequential path and whose tracker-less mint branch was its final clause — a reader following it in order acted on the wrong instruction before reaching the one that applied. The plan template compounded it independently, scaffolding a literal `milestone: M<N>` while relegating the mint requirement to an HTML comment. `resolveMilestoneIdentity` now decides for every mode in code, so skipping the mint stopped being a reachable state rather than merely a discouraged one, and all three branches still route through the same `requireOrRefuse` gate site. Retiring the prose retired six meta-tests that pinned the removed wording — five in one file and a sixth in another that the FR's own acceptance criterion undercounted (STE-440)

### Fixed

- **Probe #73 tells a newly mis-named plan from a genuinely old one.** Grandfathering is re-keyed from filename shape onto git provenance against a `MINT_EPOCH` of v2.56.0's ship date: introduced before it stays silent, at or after it fails, an untracked plan is caught the moment the producer writes it, and a plan git cannot date raises a clearable advisory rather than passing silently. A `kind: legacy` frontmatter opt-out — extending the vocabulary `/setup` already writes for `kind: scaffolding` — lets an operator declare a plan old permanently. Provenance is keyed on the **milestone token**, not on git rename detection: a sequential plan can only live at two canonical paths, so the introduction date is the oldest add across them. That distinction is load-bearing, and every alternative was tried first. `--follow` matches by content similarity and template-shaped plan files clear the 50% threshold, so it laundered a fresh plan into legacy — the precise defect the probe exists to catch. Explicit per-commit rename detection failed three further ways, each reproduced against a real repository: `/implement` Phase 4 appends a Summary and a `shipped_in` stamp in the commit that archives, dropping the pair below git's rename threshold so a legacy plan re-dated to its archive commit and hard-failed; an archived-then-reopened plan walked in a circle into its own cycle guard, which left 31 of this repository's own 118 archived plans undecidable while a plain query could date all of them; and one commit that archived one plan while creating another paired them by greedy global similarity, laundering in both directions at once. Applicability now asks git rather than testing for a `.git` entry at the project root, so a monorepo package is dated instead of silently grandfathered — and `HEAD:<path>` takes a `./` prefix, without which every legacy plan in such a package would read fresh and hard-fail (STE-441)

Total test count at release: 6538 tests, 0 failures, 0 errors.

## [2.58.0] — 2026-07-31 — "Deed"

M118 — Unmanaged-Tree Probe Guards. Found by a live `/gate-check` run against a Flutter app the toolkit never bootstrapped: both deterministic gates were green, and the gate still failed — on a file the toolkit does not own, with a remedy telling the operator to paste toolkit content into it. Two probes promised a narrower scope in their own prose than their code implemented, and the narrower prose was the correct one in both cases.

### Added

- **A probe that reads `CLAUDE.md` now has to say whose tree it is.** New probe #74 `claudemd_probe_managed_guard` selects every module in the shared adapter layer that builds a path to `CLAUDE.md` and requires it to either consult the shared managed-tree predicate or carry a named exemption with a stated reason. Probe #18 drifted for forty-odd releases because the managed-tree question was answered by hand in five places and nobody owned the answer; this is the fuse that makes the next such module fail loudly at gate time instead of quietly on someone else's repo (STE-434)

### Fixed

- **Probe #18 no longer fails a project for having written its own `CLAUDE.md`.** Its only scope guard was `existsSync`, so it equated *file absent* with *tree not toolkit-managed* — two different predicates, and the gap between them is most of the world, since `CLAUDE.md` is a Claude Code convention rather than a toolkit one. Error severity made it a hard GATE FAILED, and on a project whose commit hook runs `/gate-check` it fired on every commit. The managed-tree test is now one shared predicate (`toolkit_managed.ts`) accepting the `/setup` marker or a `## Task Tracking` section, BOM- and CRLF-tolerant, which probe #69 also consumes. Deliberately **not** the marker-only guard the obvious fix suggests: this repo's own `CLAUDE.md` carries no marker, so marker-only would have made the probe permanently vacuous on the one tree where it has teeth — while the existing baseline test, which asserts an empty violation list, stayed green. That test is now two-sided. Probe #18 ignores the `## Docs` signal, because accepting it as evidence inside the probe that asserts it exists is circular. Severity stays error: post-guard, every tree the probe can fire on is one the toolkit wrote or maintains, where a missing section is the toolkit's own defect (STE-432)
- **Probe #37 reads the fence info string instead of counting backticks.** It toggled fence state on any ` ``` ` line, so ` ```dart `, ` ```sh ` and ` ```yaml ` blocks were all scanned as directory trees — six notes on the reporting project, six false positives, from package imports (`package:foo/foo.dart`) and app-relative asset paths that resolve fine from the asset root but not from the repo root. A third class, shell-command path arguments, turned up during verification and was never reported. The scanner now tracks the open fence's info string rather than a boolean — a boolean plus a skip-filter desynchronizes and leaks tagged content into the following prose — and scans only fences opened bare or tagged `text` / `tree`. Every directory tree in this repo's specs and templates is already in a bare fence, so no coverage was lost and no existing fixture changed (STE-433)

Total test count at release: 6375 tests, 0 failures, 0 errors.

## [2.57.1] — 2026-07-28 — "Abstain"

Post-release review of the M116 + M117 branch. Three gates answered "pass" when they could not read their own input, and one deferral was recorded everywhere except the release entry. No new milestone and no new FRs: these are defects in what M116 and M117 shipped, closed on the same branch before it merges.

### Fixed

- **An unreadable rc-file is a failure, not a zero.** `/conformance-loop`'s Phase A gate read each leg's rc-file as `$(cat … || echo 1)`. `cat` **succeeds** on a file that exists but is empty, so the fallback fired only on a missing file and left the variable empty for every other bad shape — and `[ "" -ne 0 ]` is a `test(1)` usage error whose non-zero status *skips* the abort branch, so the gate fell through. That input is reachable: STE-420 replaced a `echo $?` that always wrote an integer with a `bun … reconcile > rc-file` redirect, and the redirect creates the file *before* `bun` runs, so any invocation producing no stdout leaves 0 bytes. The same dead-gate outcome STE-420 exists to eliminate, by a quieter route. The read is now validated as a plain integer, which also closes the non-empty non-integer case a bare emptiness check would still miss, and passes a genuine reconciled code through untouched so STE-420's per-cause codes survive.
- **A misspelled `--outcome` is rejected, not discarded.** `smoke_verdict emit` folded any unrecognized `--outcome` to `undefined`, and the builder then computed `pass` — so `--outcome FAIL` wrote `{"outcome":"pass"}` and exited 0, as did `failed`, `Abort`, `abrt`, `fail (rc=1)` and an empty value from an unset shell variable in the documented fence. The asymmetry was the tell: a missing `--tracker` already produced a loud usage error and exit 2, while the one flag carrying the entire verdict was the only one whose bad value produced no diagnostic at all. It now exits 2 with a message naming the accepted values and writes no artifact. An **absent** `--outcome` remains supported — the usage line spells it optional and the two triggers decide the verdict on their own.
- **Phase 8 coverage is dated, not just measured.** The gate tested `-s` on a day-keyed fixture path, and the capture convention already conceded that key cannot separate two runs of the same leg on the same day. A second run whose spawn was denied one layer out — the Bash call itself refused, so no shell ran and no redirect truncated anything — found the earlier run's 100–450 KB capture at the identical path and counted the denial as covered. Reachable rather than theoretical, and reachable *because* STE-425's disposal rule keeps those captures on disk for replay. Each capture is now graded against a phase-start stamp: non-empty **and** newer. This is the freshness rule STE-420 already applies to the per-leg verdict artifacts, so the driver grades both kinds of evidence by one rule instead of two. Nothing is deleted to achieve it, and a gate that cannot find its stamp reports itself **unusable** and withholds the pass rather than granting one.
- **The one AC that shipped unproven says so in the release record.** AC-STE-418.4's deferral was recorded on the AC and in the M116 plan but not in the v2.56.1 entry, which listed eight clean bullets and read as a milestone that shipped whole. Added above under the `### Known limitations at ship` heading v1.15.0 established for the same case, and pinned by a test scoped to that release's own section.

All three guards are mutation-checked, and every shell assertion **executes** the snippet extracted from the driver SKILL rather than grepping it — a grep passes against prose describing a guard the snippet does not implement, which is the class of check being replaced here.

Total test count at release: 6300 tests, 0 failures, 0 errors.

## [2.57.0] — 2026-07-28 — "Litmus"

Smoke-driver hygiene: the ten medium and three low findings from the 2026-07-27 `/conformance-loop` run. None blocked a headless run alone — together they were what made a healthy run hard to read and a failing run hard to trust.

### Changed

- Phase 8 now prepares a scratch workspace per in-scope skill, inside the guarded test project, so each skill's Socratic entry is actually reachable and a pass and a violation are distinguishable outcomes; a `vacuous` result is reported as a named inconclusive that cannot count toward an aggregate pass (STE-429)

### Fixed

- The nested-spawn negative fixture is retired and its regression value re-homed at a deterministic detector mutation check. The tracked allow-list is not the operative gate under an auto default permission mode, so the fixture passed identically whether its detector worked or not — its third appearance. Fixture-group outcomes now render as passed / failed / not-reached / n-a-by-design, so a group that never executed is never absorbed into a pass; raw Phase 8 captures are git-ignored and an end-of-run check names every artifact the run created (STE-425)
- The Phase 1 step 6 scaffold snippet covers the tool-surface union the threat model requires and drops the glob shape, which was not merely untidy — a rule without a `:*` suffix is an exact rule matching only the literal string, so nine of its ten entries authorized nothing. The documented branch-template default is corrected, and a meta-test pins the snippet against the tracked settings file (STE-426)
- Two threat-model invariants measurement contradicted are restated: the cwd guard bounds the spawn working directory, not where a child's writes land, and the child layer does not deny every settings write. The parent-pre-creation rationale is re-derived on grounds that survive (STE-427)
- A correct `/report-issue` publish refusal now renders as a structured pass — the refusal must be surfaced verbatim so its canonical marker reaches the stream — and Phase 8 asserts all four in-scope fixtures exist before emitting any aggregate verdict, naming the skill it never reached (STE-428)
- The transient-failure retry covers connection drops, gated on a verifiably clean tree rather than on the error class, with per-attempt captures so the audit row can honestly record both attempts; probe #49 no longer reports a scaffolding milestone as an orphan, so a freshly bootstrapped project gates clean (STE-430)

Total test count at release: 6262 tests, 0 failures, 0 errors.

## [2.56.1] — 2026-07-27 — "Keystone"

M116 — Headless Conformance Unblock. Closes the eight high-severity findings from the 2026-07-27 `/conformance-loop` run plus a parallel short-ULID identity audit. The keystone is `/spec-write`, which had become undrivable under `claude -p`: `AskUserQuestion` is unregistered there and the Socratic interview has no safe default, so the chain truncated at step 2 and three of six canonical steps were unreachable.

### Fixed

- **Headless drivability of `/spec-write`.** A new `auto_answers` module supplies interview answers from an operator-authored, byte-fenced block admitted only when the auto-approve marker is present in the same prompt body. Answers land in `requireOrRefuse`'s existing pre-baked slot, so the interview is *answered*, never skipped — the unconditional Socratic loop entry survives verbatim for every unmarked caller, and unmarked prose is never an answer source. (STE-418)
- **Machine-recognizable refusals from the consolidated arbiter.** `gate_marker_refusal` omitted the canonical refusal marker its sibling appends, so a refusal raised through it projected as `vacuous` — indistinguishable from doing nothing. Both refusal sites now share one renderer. (STE-418)
- **`/setup` first-turn contract.** `/setup` declared the contract but never operationalized it: zero marker byte-greps, and write-producing steps reachable before any ask. It now routes through the same arbiter and answer source as `/spec-write`, so the two skills agree on what an absent ask tool means. (STE-419)
- **Driver abort verdicts.** Both drivers asserted an abort "MUST exit non-zero", which a model inside `claude -p` cannot do — so the parent's fail-fast was dead code and passed on a run where both legs aborted. A tracker-scoped verdict artifact plus rc reconciliation makes the existing gate truthful; every pinned clause stays byte-identical. (STE-420)
- **Capability-row assertions.** Raw-transcript greps could never be sound: the invoked skill's body arrives as a synthetic `user` event, so every token a skill documents is present in every capture of that skill. Assertions now score through an assistant-text projection with a positional refusal-marker gate that tells an emitted row from post-refusal prose. Nine sites rewritten; one token spelling corrected. (STE-421)
- **Phase 8 assert runner invocation.** The documented snippet passed two arguments where the runner takes three, so out-of-project writes counted as violations and manufactured run-killing false alarms against skills that behaved correctly. (STE-422)
- **Tracker-scoped smoke artifacts.** Five unscoped pidfile-glob literals across four lines — one of them on the destructive reap — plus a date-keyed fixture path whose rationale claimed the date prevented concurrent collision. A tandem fixture proves a scoped reap leaves a live partner untouched. (STE-423)
- **Short-ULID collision detection across the archive boundary.** Plan and feature-record walks gained cross-file duplicate detection spanning active and archived trees; feature-record minting gained the synchronous existence predicate the milestone minter already had; and the collision scan no longer fails open on an unreadable record that still owns the tail its filename spells. Two prevention-by-construction claims restated as detection within one working tree. (STE-424)

### Known limitations at ship

- **AC-STE-418.4 ships deferred — the chain-completion proof is recorded, not live.** The replay half landed: a six-capture set driven through `assertChainIntegrity` returns zero findings, and the negative direction reproduces both the `/implement` and the `/spec-review` truncation rows. The live half — an actual `/smoke-test` leg producing those six captures — is a ~10-minute `claude -p` fan-out with real tracker writes, and was not run in the implementation session. Closed by retroactive validation on the next conformance run, not by the shipped tests. (STE-418)

Total test count at release: 5958 tests, 0 failures, 0 errors.

## [2.56.0] — 2026-07-26 — "Mint"

M115 "Mint": tracker-less milestone identity minting. A project with no tracker picked its next milestone number by scanning whatever the local checkout happened to see — active plans, archived plans, the changelog, and whichever git refs were present. Two developers on branches neither had pushed would both scan the same visible history, both land on the same number, and find out only when the branches met. The fifth cross-branch scan leg added in M89 narrowed that window and said of itself that it was detection, not prevention.

### Changed

- Tracker-less milestone ids are minted, not allocated. In `mode: none`, `/spec-write` now takes a ULID from the same local minter that has produced tracker-less FR identity since M37 and derives an opaque `M_<short-ULID>` from its 6-char tail, bypassing the five-way scan exactly as the Jira Epic-first path does. Two independent mints cannot collide by construction, so the race closes rather than narrowing. This reverses the tracker-less carve-out recorded in M101, whose premise — that tracker-less mode had no key to claim from — was false: `Provider.mintId()` was already that key. The union milestone-token grammar accepted the shape before this change, so it adds a producer, not a grammar; Linear keeps its five-way scan and Jira keeps Epic-first, both byte-unchanged, and existing numeric plans keep resolving, archiving and shipping with no migration. Minting routes through the existing 3-attempt `mintUniqueId` retry, whose predicate checks the active *and* archive plan directories, so a 6-char tail collision re-mints instead of overwriting somebody's milestone. New gate probe #73 enforces the plan-frontmatter `id:` bimodally — present on a minted plan in `mode: none`, absent on every plan in tracker mode — and additionally requires that a recorded id derive its own filename, so the key stays load-bearing rather than decorative. It ships as a sibling module rather than widening probe #13 past its deliberate FR-only boundary, and its grandfather set is scoped to the minter's own output range so that neither legacy numeric plans nor Epic-keyed plans carried over by a mode switch are policed for an id that never existed. The ordinal is given up deliberately: in tracker-less mode there is no longer an answer to "which milestone is next", and chronology lives in the release version and codename instead (STE-417).

Total test count at release: 5462 tests, 0 failures, 0 errors.

## [2.55.3] — 2026-07-26 — "Toggle"

M114 "Toggle": Linear acceptance-criteria checkboxes. The Linear push path wrote acceptance criteria as plain bullets, so Linear rendered no togglable checkbox and the documented `pull_acs` / `push_ac_toggle` round-trip had nothing to operate on — the read step found no box to report and the write step no box to flip. This closes the push-side gap M52 explicitly scoped out.

### Fixed

- Linear AC push emits task-list checkboxes. `checkboxifyLinearACs` renders each acceptance criterion inside the `## Acceptance Criteria` section as a markdown task-list checkbox before the description reaches `save_issue`, restoring the pull-then-toggle round-trip for Linear-created tickets. Existing state is never reset — a checked box stays checked — and the transform is idempotent, section-scoped, and commutes with `formatLinearDescription` (the checkbox is a line prefix; the backtick-wrap touches the AC-ID token). Three sharp edges surfaced while building it are closed too: the push-side "already a box" predicate was narrower than `normalize`'s pull-side one, so a slack `- [x ]` came out as `- [ ] [x ] …` and destroyed the operator's checked state; skipping rather than canonicalizing let slack boxes reach Linear as GFM-invalid markup that renders as literal text with no togglable box; and splitting on `\n` without folding CRLF meant no bullet in a CRLF-sourced body converted at all — silently, because the section-boundary regexes trim while the line regexes anchor on end-of-string. Jira keeps its plain bullets, guarded against cross-adapter leakage (STE-416).

Total test count at release: 5334 tests, 0 failures, 0 errors.

## [2.55.2] — 2026-07-26 — "Canon"

M113 "Canon": milestone-name emit canonicalization. The plan-heading parser already normalized both `## M<N>: Title` and `## M<N> — Title` to the em-dash canonical form, but `/spec-write` and the plan template still *emitted* the colon form — so an LLM-emulated consumer reading the heading by eye created the tracker milestone under the colon name and gate-check probe #26 went red on an otherwise-clean chain. This closes the emit side and pins the create-side name and the probe-side expectation to the one shared normalizer, so they cannot drift again.

### Fixed

- `/spec-write` emits em-dash canonical milestone names. § 0b now states the name passed to the milestone create/attach call MUST be the em-dash form `M<N> — <Title>`, names the colon form forbidden at create time, and cross-references `parsePlanHeading` as the single source of truth; the "Stable anchor IDs" exemplar and `plan.md.template` stop emitting the colon separator while keeping the `{#M<N>}` anchor; and probe #32's heading matcher is widened to count both separators, still composed from the shared milestone-token union so `M_<epic-key>` plans keep counting. The parser stays colon-tolerant, so legacy plan files canonicalize exactly as before. Flipping the emit side also stranded five colon-only readers, now all separator-neutral or corrected: the `/setup` doctor anchor check and the `docs/patterns.md` missing-anchor grep had gone silently vacuous against the new template, two doc sites contradicted the very template they cite as their source of truth, and the plan-only archival prose claimed a heading-scoped scan the implementation never performed (STE-415).

Total test count at release: 5334 tests, 0 failures, 0 errors.

## [2.55.1] — 2026-07-26 — "Deadbolt"

M112 "Deadbolt": the non-tty smoke-driver hard gate. Both legs of a conformance run had exited rc=0 without running the canonical chain and left orphaned tracker data — one rationalized past the SMOKE-CTX advisory by narrating itself an "interactive parent" while headless, the other paused mid-run to ask the operator a rate-limit question and ended its turn, which under `-p` is a silent no-op. The tty probe is now binding rather than advisory, mid-run judgment calls route off the auto-approve marker instead of a prose question, and a driver about to end its turn with an unfinished chain or a live grandchild aborts loudly, reaps, and tears down instead of exiting quietly as success.

### Fixed

- Non-tty smoke-test driver hard gate against leg-stranding. The `[ -t 0 ]` result is the sole determinant of headless vs interactive and the classification is binding — the "interactive parent" self-narration is named as the forbidden rationalization and re-opens no background-wait or turn-yield path. A new discretionary-halt guard resolves every mid-run judgment call deterministically off the `<dpt:auto-approve>v1</dpt:auto-approve>` marker (present ⇒ proceed, absent ⇒ abort with full teardown), so no prose-ask-then-end-turn path survives under `-p`. The final-message self-check becomes a hard abort-with-teardown that must exit non-zero on either trigger — an incomplete chain or a live pidfile — retiring the `[~]` runtime-deferred posture into a byte-checkable contract. All three abort paths reap live pidfiles, confirming process identity with `ps` before signalling, and reap *before* the destructive teardown, so no abort strands a tracker project, a test directory, or a grandchild. Mirrored into `/conformance-loop`, itself a headless driver, and byte-pinned by a colocated meta-test across both drivers (STE-414).

Total test count at release: 5334 tests, 0 failures, 0 errors.

## [2.55.0] — 2026-07-23 — "Lineage"

M101 "Lineage": Jira milestones become first-class Epics. Each milestone is realized as a Jira Epic that owns its FR Tasks via the native `parent` field (membership is a `parent = <epic-key>` query, not a label scan), identified by a collision-free `M_<epic-key>` id minted from the Epic’s tracker key — no scan-to-allocate, no concurrent-allocation race. Jira-only: Linear keeps native milestone objects, `mode: none` keeps sequential `M<N>`, and existing label-milestones grandfather.

### Added

- `attach_project_milestone` gains the `epic` binding: find-or-create the milestone Epic by canonical plan-heading name, set the FR Task’s `parent`, read-back verify, idempotent re-attach, transient retries on the canonical backoff. Epic-absent Jira templates degrade to the legacy `label` binding with the new `milestone_epic_unsupported` capability row; the read-side surfaces (gate probe #26, the archival-boundary assertion, the backfill sweep) verify the epic binding through the shared `milestoneBindingPresent` predicate. Jira `listMilestones()` enumerates milestone Epics (`issuetype = Epic`, canonical sanitized ids) and unions them with grandfathered `milestone-M<N>` labels — never a full labelled-task scan (STE-375).
- `/spec-write` Jira-mode Epic-first allocation: the milestone Epic is created before any plan or FR file is written and the milestone id `M_<epic-key>` derives from the Epic’s unique key via the new `milestoneIdFromEpicKey` sanitizer — collision-free by construction, routed through the same milestone-allocation gate; Linear + `mode: none` keep the sequential `nextFreeMilestoneNumber` path byte-unchanged (STE-377).

### Changed

- The milestone-token grammar is centralized in `milestone_token.ts` as a union matcher (`M<N>` | `M_<epic-key>`) consumed by every milestone-aware surface: plan-heading parse, the sequential scans (`M_<key>` opaque to max+1), `/ship-milestone` stamping + the CHANGELOG convention, gate probes #16/#26/#32/#63/#68 including the archive walks, branch proposals (`{type}/m_<epic_key>-{slug}`), argument resolution, tracker-local reconciliation, root-spec hygiene, and the plan post-freeze scan (STE-376).

Total test count at release: 5163 tests, 0 failures, 0 errors.

## [2.54.0] — 2026-07-21 — "Semaphore"

M111 "Semaphore": make a legacy monolithic-specs tree announce itself, closing the two-facet gap the 2026-07-21 `/report-issue` gist surfaced (a hand-written CLAUDE.md tree got zero signal a migration exists; `/setup`'s `.gitkeep` scaffold defeated the detector even on the supported path).

### Changed

- Probe #69 (`upgrade_staleness`) now emits a warn-only legacy-monolith advisory row on unmanaged trees — one narrow read-only carve-out that runs only the monolith-split sniff and closes with the byte-pinned `LEGACY_MONOLITH_HINT`; it never fails the gate and the numbered probe count stays 72 (STE-410).
- `/upgrade` Step 0 renders the monolith-split row + hint on the never-bootstrapped path via a deterministic read-only CLI, instead of the misleading bare "nothing to migrate"; the ownership invariant ("Never migrate a file the toolkit does not own.") is unchanged (STE-411).
- `/setup` step 8 guards the `specs/frs/` scaffold on `monolithSplit.detect`: on a live monolithic tree it skips the `.gitkeep` seeding, never overwrites the existing `requirements.md`, and logs a `frs-scaffold-skipped` audit row routing to `/gate-check` (STE-412).

### Fixed

- The monolith-split detector's emptiness limb is now content-aware: a recursive, dot-skipping, regular-`.md`-only scan replaces the raw `readdirSync` listing check, so `/setup`'s `.gitkeep` scaffold (plus an empty `archive/`) no longer masquerades as a completed split and silently disables the migration (STE-409).

Total test count at release: 5003 tests, 0 failures, 0 errors.

## [2.53.0] — 2026-07-20 — "Legible"

M110 follow-up: closes the HIGH + low the v2.52.0 conformance re-run surfaced while confirming the v2.52.0 "Gatekeeper" fix worked.

### Fixed

- Make a correct non-tty requires-input refusal machine-recognizable: `RequiresInputRefusedError` now carries a canonical `<dpt:requires-input-refused>v1</dpt:requires-input-refused>` marker, and the stream parser maps that marker in an assistant text block to a `refusal` — so `assertFirstTurnShape` renders `ok-refused` (a pass) instead of `vacuous`. Previously a correct refusal under `claude -p` was prose-only and indistinguishable from doing nothing, so Phase 8 could catch a violation but never render a pass (F5) (STE-408).
- Fix tty-detection: `isStdinNonTty()` used `isTTY === false`, missing the `undefined` a heredoc/subshell stdin presents under `claude -p` — now `isTTY !== true`, so only a genuine interactive terminal is treated as tty (F3) (STE-408).

Total test count at release: 4956 tests, 0 failures, 0 errors.

## [2.52.0] — 2026-07-20 — "Gatekeeper"

M110 follow-up: closes the HIGH finding the 2026-07-20 `/conformance-loop` re-run surfaced while validating v2.51.0.

### Fixed

- Fence `/spec-write` against the autonomous-reminder gate-bypass: the tracker-create MCP tools (`mcp__atlassian__createJiraIssue`, `mcp__linear__save_issue`) are now forbidden before the first ask/refusal in the `assertFirstTurnShape` arbiter — closing the F4 magpie shape where, under the autonomous-mode reminder and no marker, the skill made a real tracker write before asking. New gate probe #72 pins the SKILL clause; the marker-absent non-tty soft-halt now requires the byte-checkable refusal (F2) (STE-404).

Total test count at release: 4950 tests, 0 failures, 0 errors.

## [2.51.0] — 2026-07-19 — "Crucible"

Fixes the five high-severity shipped-plugin defects the 2026-07-19 `/conformance-loop` run surfaced (M110).

### Added

- Liveness detector `checkSkillCompletionSignal` for clean-exit/zero-work smoke captures — a child that halts at a prose question under `claude -p` and exits success now fails chain-integrity on the missing closing-summary marker (STE-400).

### Fixed

- Widen the Linear AC-fence strip regex (`AC_LINEAR_XML_RE`) to tolerate the issue-mention `href` attribute Linear's MCP now emits; adds href coverage that had let the upstream HTML-shape change ship undetected (STE-398).
- socratic first-turn arbiter: distinct `vacuous` outcome (a no-loop transcript no longer reads as a pass) + project-scoped scaffolding detection (out-of-project writes no longer fail the run) (STE-399).
- Route `/spec-write`'s milestone-allocation gate through the marker/refusal contract — marker default-applies the recommendation, marker-absent + non-tty refuses loudly instead of a silent no-op; new probe #70 (STE-401).
- Gate `/report-issue`'s gist publish on the marker, not prose inference — marker-absent + non-tty refuses (no `gh gist create`); new probe #71 (STE-402).

Total test count at release: 4938 tests, 0 failures, 0 errors.

## [2.50.0] — 2026-07-19 — "Beacon"

Upgrade auto-detection (M109): a project no longer stays quietly stale. Gate probe #69 walks M108's migration registry on every gate run and reports consumer-artifact drift as notes that never block a merge, so discovery stops depending on an operator remembering a command exists — and with discovery solved, `/upgrade` leaves the slash menu entirely. Two silent-disable defects found along the way are repaired in the same release: probe #57's probe-count leg had been reading a fixed line index that never matched, so it had been enforcing nothing, and the token ledger never marked directly-claimed rows, so every FR written in a shared session reported the whole session's cost as its own.

### Added

- Warn-only gate probe #69 `upgrade_staleness`: walks the migration registry's detectors and renders one byte-pinned NOTES row per applying entry, closing with a single remedy line. A Step 0 applicability short-circuit keeps non-toolkit trees silent even when they carry similarly-named directories, and a throwing detector degrades to a row instead of crashing the gate run. Never emits GATE FAILED — pre-existing drift must not block merges. (STE-394)

### Changed

- `/upgrade` is no longer user-invocable: it carries `user-invocable: false` and is off the slash menu, while model invocation stays deliberately intact so probe #69's notification still leads to the skill running. Skill counts move 17→16 user-invocable / 7→8 non-user-invocable across README, `CLAUDE.md` and the technical spec, and `docs/skill-anatomy.md` gains the previously-missing taxonomy case: a non-user-invocable skill that is neither a fork child nor background knowledge. (STE-395)

### Fixed

- Probe #57's probe-count leg was dead: it read README line 10, but the `N numbered` token lives at line 14, so the parse never matched and the comparison was skipped with zero violations — the count it was supposed to guard had been unenforced. The parse is re-anchored by content and narrowed to the full `N numbered /gate-check probes` token, so it fires on real drift without misreading incidental prose like "the 3 numbered steps" in a consumer README. (STE-394)
- Token-stats same-session double-count: `filterRowsForFR` selected direct same-session rows but never marked them, so two FRs written in one session each reported the entire session's cost. Direct-path rows are now marked, and a row claimed by a second FR of the same session is demoted to the `design/exploration` bucket — shared cost was never separable, so it belongs to neither FR. This also restores the per-FR rollup subtotals promised by AC-STE-346.2, which had never been emitted because `rollupLabel` fell through whenever `claimed_by` was unset. Previously-recorded FR token numbers may decrease on first re-render; that is the fix landing. (STE-396)
- The structurally-inert stale-plugin advisory is deleted from `/upgrade`: the registry ships inside the plugin, so its comparison held by construction and the advisory could never fire for any consumer. (STE-394)

Total test count at release: 4908 tests, 0 failures, 0 errors.

## [2.49.0] — 2026-07-17 — "Passage"

### Added
- `/upgrade` skill + version-ordered consumer-artifact migration registry with four seed script entries — M104 legacy state, v1-era orphans, stale v2.21 hooks, and permission shapes (STE-391)
- Assisted monolith-split migration entry: status-aware split of monolithic specs into the per-FR layout, with a mandatory backup and a byte-for-byte freeze of shipped history (STE-392)
- Declared + gated migration coverage: a plan-level `migration:` declaration, a `/ship-milestone` pre-flight, and gate probe #68 `migration_coverage` (STE-393)

Total test count at release: 4726 tests, 0 failures, 0 errors.

## [2.48.1] — 2026-07-16 — "Errata"

Docs-drift sweep (M107): the shipped docs catch up with three milestones of branch-automation changes. The template’s trunk-OK comment now names only `ci`, the placeholder docs stop calling `{type}` LLM-inferred (deterministic via `branchTypeFor` since STE-381), the technical spec’s Schema L note names the single canonical seeded default `{type}/m{N}-{slug}` (STE-388), and all five standing probe-#37 tree-leaf advisories in the technical spec are cleared — with a doc-conformance meta-test pinning every correction so the retired phrasings cannot return.

### Fixed

- Three stale branch-automation phrasings retired and five probe-#37 tree-leaf advisories cleared: `templates/CLAUDE.md.template`’s trunk-OK comment names `ci` as the only trunk-permitted type; `docs/setup-tracker-mode.md` + `docs/patterns.md` describe `{type}` as deterministically derived via `branchTypeFor` from `changelog_category` (unknown-clamp kept, `{slug}` stays LLM-inferred); `specs/technical-spec.md`’s Schema L bullet names the single canonical seeded default in every mode; the three genuinely stale tree leaves resolve again (`agents/` directory leaf, plugin-anchored layout-reference path, `<topic>` placeholder) and the two illustrative example fences use angle-bracket placeholders the probe cannot mistake for paths. One doc-conformance meta-test (15 tests) pins presence + absence per site, and a dogfood assertion holds `runCrossCuttingSpecStaleFileRefsProbe` at zero violations on this repo — probe #37 is now a de-facto error here. (STE-390)

Total test count at release: 4447 tests, 0 failures, 0 errors.

## [2.48.0] — 2026-07-16 — "Eponym"

Milestone-keyed branch naming (M106): the toolkit's branches now name the unit that actually ships — the milestone. One canonical branch template — `{type}/m{N}-{slug}` — replaces the deliberate-but-inconsistent mode split across every branch-creating surface (`/spec-write`'s § 7a pre-commit gate, `/implement`'s 0.b″ proposal, `/setup`'s seeded defaults), with ticket-keyed naming surviving only as a milestone-less fallback and as legacy acceptance so existing branches never re-prompt. Riding along, `/pr` sheds the one argument it never honored: PR titles are now always derived from the dominant commit's Conventional Commits subject, and free text after `/pr` gets an explicit redirect instead of silence.

### Changed

- One canonical branch template `{type}/m{N}-{slug}` everywhere: new pure selector `canonicalBranchTemplate({ milestone })` in `adapters/_shared/src/branch_proposal.ts` (m-form for a milestone-bound FR, `{type}/{ticket-id}-{slug}` fallback otherwise) drives `/spec-write`'s § 7a gate and `/implement`'s 0.b″ proposal with `{N}` resolved from the FR's `milestone:` frontmatter; an explicit Schema L `branch_template:` value still wins and the absent-key skip is unchanged. FR-scoped acceptability is re-keyed — `RunScope` gains optional `milestoneNumber`, acceptable IFF off-trunk AND (word-bounded `m<N>` match OR legacy tracker-ID / short-ULID substring), word-boundary corpus extended (`m105` ≠ `m1051`) — so both naming generations pass without re-prompting. `/setup` step 7c seeds the single default in BOTH tracker mode and `mode: none`, `/setup --migrate` re-seeds only a value byte-identical to the retired seeded default (logged in `## /setup audit`; custom values untouched, absent stays absent, helper `reseedBranchTemplate`), and the four shipped docs no longer present the ticket-keyed form as a seeded default. (STE-388)

### Removed

- `/pr`'s `[PR title]` positional argument — the frontmatter `argument-hint` and the buried "use it" `$ARGUMENTS` Notes bullet are gone; the Step-5 Title bullet is hardened to derived-only (always the dominant commit's Conventional Commits subject, no user-supplied override path) and a Notes rule pins the exact redirect — "PR titles are derived from the commit subject; amend the commit to change the title" — for free text after `/pr`. README's Commands table renders the `/pr` Args cell as `—` with the new "— marks a skill that takes no arguments" note, `specs/testing-spec.md`'s Tier-1 frontmatter row is conditional ("argument-hint where the skill takes arguments") so a hint-less `/pr` conforms, and one doc-conformance meta-test pins every removal. (STE-389)

Total test count at release: 4432 tests, 0 failures, 0 errors.

## [2.47.0] — 2026-07-16 — "Synopsis"

FR Summary section + review contract (M105): the toolkit's first external-user feedback (GitHub issue #39, "specs are too detailed to review") ships additively — every FR `/spec-write` creates now opens with a plain-language `## Summary` written for human reviewers, a new gate-check probe holds that summary to a deterministic altitude rule, and the review contract is stated at every approval touchpoint: the human approves Summary + Requirement + Acceptance Criteria, while Technical Design + Testing are implementation-facing, verified by the deterministic gates and the TDD audit. No existing section loses precision; no existing FR is edited.

### Added

- `/spec-write` § 0b authors `## Summary` as the first FR body section on every new-FR create — 3–6 non-empty lines of plain prose under an altitude rule (zero backticks, no AC-ID tokens, no path-like tokens), included in the step 4 draft-gate preview and seeded naturally from `/brainstorm`'s approved-decision recap. `docs/layout-reference.md`'s FR-section contract names `## Summary` a third sanctioned optional section (first-in-body), probe #40's remedy names it optional instead of claiming a closed 5-section shape, and tracker-ride fixtures prove the Linear AC-sync normalize path is byte-blind to a leading Summary while the unchanged `ticket_description_template` opens every ticket description with it — zero adapter code changes. (STE-385)
- Gate-check probe #67 `fr_summary_altitude` (severity error): a new shared scanner enforces the four altitude rules over `## Summary` sections of active FRs only — closed rule-id set `line_cap` / `backtick` / `ac_id` / `path_token`, with `ac_id` matching every AC-ID flavor (tracker-mode and mode-none short-ULID alike) and the section bound at the next level-2 heading so an h3 subheading can never mask later violations — and is byte-identically vacuous when the section is absent, so pre-M105, tracker-imported, and hand-authored FRs never turn red. README probe pins move 66 → 67 with the count-drift meta-test regexes in the same commit; a dogfood assertion runs the scanner over this repo's own active FRs. (STE-386)
- The review contract — "the human approves the Summary, Requirement, and Acceptance Criteria; Technical Design and Testing are implementation-facing and are verified by the deterministic gates and the TDD audit" — is stated at the `/spec-write` draft gate, § 4 review-and-confirm, and the Rules draft-approval rule, in `docs/sdd-methodology.md` (new "Spec-Time Review Is Scoped" lifecycle entry) and `docs/workflow-overview.md`'s gate table, and as a reviewer-facing bullet in the consumer CLAUDE.md template — generalizing the `--no-tech` split from optional deferral to stated default, token-free at every site. (STE-387)

Total test count at release: 4368 tests, 0 failures, 0 errors.

## [2.46.0] — 2026-07-16 — "Homestead"

`.dpt` layout consolidation (M104): the toolkit's two root-level state folders — `.dpt-locks/` (tracked lock coordination) and `.dev-process/` (git-ignored token ledger) — collapse into one `.dpt/` tree that preserves their opposite VCS semantics: `.dpt/locks/` stays tracked, `.dpt/ledger/` + `.dpt/scratch/` are ignored via a committed `.dpt/.gitignore` the toolkit writes and owns. A new `dpt_paths.ts` is the single source of every `.dpt` path literal, and the relayout fixes two latent defects it exposed — a hard-coded lock-scan pathspec that would have silently double-claimed after the move, and a file/directory namespace collision that threw `EISDIR` — both dissolved structurally rather than papered over with a guard. A dot-anchored path-drift meta-test locks the retired literals out for good.

### Changed

- Consolidate `.dpt-locks/` + `.dev-process/` into one `.dpt/` tree governed by `adapters/_shared/src/dpt_paths.ts`, the sole composer of `.dpt` path literals (`dptRoot` / `locksDir` / `ledgerPath` / `scratchDir` / `scratchRoot`; pure path composition, no I/O). `LocalProvider.findRemoteBranchWithLock` now derives its `ls-tree` pathspec from `this.locksDir` (repo-root-relative via `relative`) instead of a hard-coded `.dpt-locks/${id}` literal — closing a latent double-claim after the move — and the file/directory `EISDIR` namespace collision is dissolved by separating tracked locks (`.dpt/locks/`) from ignored scratch (`.dpt/scratch/`) with no defensive guard added. Gate-check probes #41/#64 re-point to `.dpt/scratch/**` with vacuity preserved; the token ledger moves to `.dpt/ledger/`. (STE-382)
- `/setup` writes a committed, self-contained `.dpt/.gitignore` (`ledger/` + `scratch/`, deliberately relative so it is position-independent) via the idempotent byte-compare `writeDptGitignore` helper, replacing the retired `.dev-process/` append to the consumer's root `.gitignore` (AC-STE-344.5). The toolkit's own root `.gitignore` gains **no** `.dpt/` line — a blanket root entry would defeat the nested file, since git never descends into an excluded directory — and the legacy `.dev-process/` directory is deleted forward-only. Docs describe the tree, the tracked/ignored split, and the accepted blanket-root hazard. (STE-383)

### Added

- `tests/dpt-path-drift.test.ts` — a grep meta-test (STE-49 shape) that fails naming `file:line` if a retired `.dpt-locks` / `.dev-process` literal reappears under `docs/`, `skills/`, `adapters/`, `templates/`, `README.md`, or the cross-cutting specs. The `.dev-process` pattern is dot-anchored so it never matches `dev-process-toolkit`, the plugin's own name; `*.test.ts` decoy files and history surfaces (`CHANGELOG.md`, `specs/**/archive/`) are exempt with commented rationale, and tripwire fixtures prove the gate actually fires. (STE-384)

Total test count at release: 4318 tests, 0 failures, 0 errors.

## [2.45.0] — 2026-07-15 — "Signpost"

Spec-write flow determinism (M103): the `/spec-write` closing `Next:` line now points milestone-bound work at the milestone close — the variant rule is re-keyed from new-FR presence to **milestone binding**, guarded by new doc-shape probe #66 — and kickoff branch types become a pure function of FR frontmatter: `changelog_category`-keyed `branchTypeFor` replaces the freestyle LLM `{type}` pass, so identically-shaped FRs propose identically-typed branches every session.

### Changed

- `/spec-write` `Next:`-line variant rule re-keyed on **milestone binding**: a run that writes ≥ 1 milestone-bound FR recommends `/dev-process-toolkit:implement M<N>` (one `Next:` line per distinct milestone), milestone-less FRs keep the FR-id form, and the retired new-FR-presence discriminator sentence is deleted. The rule paragraph, both tail-template `Next:` lines, and the retired-sentence absence tripwire are pinned by gate-check probe #66 (`runSpecWriteNextLineDocProbe`; README probe count 65 → 66); `/implement`'s § Invocation forms lede drops the "`/spec-write`'s next step" claim. (STE-380)
- Deterministic branch-type derivation: pure `branchTypeFor({ changelogCategory, noTech })` (`--no-tech` ⇒ `chore`; `Fixed`/`Security` ⇒ `fix`; else `feat`) feeds both `buildBranchProposal` consumers (`/spec-write` § 7a and `/implement` 0.b″ — the LLM pass is rescoped to `{slug}` only), and `buildFRFrontmatter` gains a `changelogCategory` opt so every new FR carries an explicit `changelog_category:` line. (STE-381)

### Fixed

- `shipped_in: null` template sentinel handling: `plan_ship_coherence` now classifies the pre-ship sentinel as unshipped debt instead of a corrupt stamp (keeping `bun test` green during the archive-then-ship transient), and `stampShippedIn` overwrites the sentinel in place as the first real stamp instead of refusing as a double-ship. (mid-ceremony fix, no FR)

Total test count at release: 4181 tests, 0 failures, 0 errors.

## [2.44.0] — 2026-07-10 — "Consent"

Token-stats opt-in (M102): the per-skill token accounting introduced in M92 is now opt-in and **off by default**. A dedicated, always-emitted `## Token Stats` section in `CLAUDE.md` (closed key set `{enabled}`, default `false`) gates the feature end-to-end — when disabled, the bundled `SessionEnd`/`Stop` capture hook reads the flag and no-ops (no ledger writes; fail-off **and** fail-open, so a malformed or absent config never blocks session teardown), and all three render sites emit nothing. Existing projects stay off until they re-run `/setup`, for free via the `absent-section ⇒ off` parser convention. `/spec-write` now reports an honest `token_stats_disabled` disposition instead of falsely claiming a render. This repo dogfoods `enabled: true`, so the toolkit keeps accounting its own usage.

### Changed

- Token Stats opt-in config surface: an always-emitted `## Token Stats` `CLAUDE.md` section (closed `{enabled}` key set, default `false`), a `readTokenStatsConfig` parser mirroring `readVerificationConfig` (missing file or section ⇒ off), a one-at-a-time `/setup` interview step + a `## /setup audit` row, and documentation in `docs/layout-reference.md`. (STE-378)
- Token Stats enforcement: the bundled `session-token-ledger.ts` capture hook and all three `## Token Stats` render sites (`/spec-write`, `/implement` archival, `/ship-milestone` rollup) now gate on the flag — capture no-ops when disabled (fail-off + fail-open, never throwing at session-end) and `/spec-write` emits the `token_stats_disabled` XOR `token_stats_rendered` disposition (new capability key; canonical set 30 → 31). (STE-379)

Total test count at release: 4100 tests, 0 failures, 0 errors.

## [2.43.0] — 2026-07-09 — "Attested"

Fork-consumer reliability (M100): a scary-looking fork output no longer cascades into silent feature-death or a false high-severity alarm. Closes the `deps-research` fork enforcement asymmetry (the deterministic gate its `spec-research` twin already had) and makes `/report-issue` evidence-based — capturing the session that actually contains the incident and refusing to assert high severity without evidence. Origin: a 2026-07-09 `/report-issue` gist reporting a deps-research prompt-injection whose own attached transcript neither reproduced nor even invoked the fork.

### Added

- Deps-research fork enforcement parity: the deterministic `deps_research_result_shape` gate (#64) — a structural clone of the `spec-research` twin's #41 probe, reusing the `parseDepsResearchBlock` parser — plus a definition-level `deps_research_disposition_contract` gate (#65). Two no-silent-skip disposition tokens (`deps_research_skipped_no_manifest` / `_no_tech`) make the complete legal disposition set byte-checkable, with no legal token for "compromised"/"injected"/"disabled", and an anti-cascade rule forbids the cross-invocation "fork compromised" belief that caused the original incident. Retires the now-obsolete STE-318 A14 phantom-probe guard (the probe is real now). (STE-373)
- `/report-issue` evidence gate: marker-matched incident-session selection (`selectIncidentSession`) over the K most-recent candidate transcripts with the most-recent-mtime pick as fallback — fixing wrong-session capture — plus a pre-publish evidence check (`verifyIncidentEvidence`) and an advisory, never-blocking severity cap that tags a `high`/`critical` report whose incident is absent from its own captured transcript (`verified: false` + a `verification` block in `metadata.json`). (STE-374)

Total test count at release: 4059 tests, 0 failures, 0 errors.

## [2.42.0] — 2026-07-07 — "Tally"

Per-skill token-usage stats (M92): the toolkit now records what each SDD skill costs. A fail-open hook captures per-(skill, model) token aggregates from the session transcript into a git-ignored ledger, and machine-managed `## Token Stats` blocks project it into spec files only at moments a spec file is already being written/committed — never a standalone dirty-tree event. A deliberate, measurement-only reversal of the prior "no token counts" stance (no caps introduced).

### Added

- Token-usage capture layer: `parseTranscriptTokenUsage` groups every transcript line's `message.usage` by `(attributionSkill ?? "(main-loop)", model)` — `context:fork` children roll up into their parent skill for free — and a `SessionEnd`/`Stop` bundled hook writes the session's rows to the git-ignored `.dev-process/token-ledger.jsonl` (idempotent per `session_id`, fail-open exit 0, self-healing on corrupted lines, atomic temp-file + rename writes). `.gitignore` wiring lands here and as `/setup` step 6c. (STE-344)
- `## Token Stats` FR block: sentinel-fenced, machine-managed, placed last (after `## Notes`), byte-stable per-skill × per-model table with separate `brainstorm`/`spec-write` rows + subtotal; idempotent `upsertTokenStatsBlock` replace-in-place; convention test + FR-section-contract tolerance note; `/spec-write` renders it riding its own FR-file write and emits the `token_stats_rendered` capability row; brainstorm→FR bridging claims the most-recent unclaimed same-branch brainstorm session with durable `claimed_by` persistence (`claimRowsForFR`) so no FR double-counts. (STE-345)
- Commit-boundary renders: `/implement` Phase 4 re-renders each in-scope FR's block into the archive commit (after `git mv`/flip, before commit), and `/ship-milestone` renders a milestone rollup into `specs/plan/M<N>.md` inside the release commit — per-FR subtotals, `(main-loop)`, a `design/exploration` bucket for never-claimed brainstorm rows, and a per-model `total`; idempotent + non-interfering, proven by test. (STE-346)

Total test count at release: 3988 tests, 0 failures, 0 errors.

## [2.41.0] — 2026-07-06 — "Labeled"

Closes the milestone-label coverage holes (M97) found on a downstream Jira project, where an FR-backed ticket shipped without its `milestone-M5` label and the gap went permanently invisible the moment its FR archived. Enforcement is FR-backed-only by design — bugs and ad-hoc tickets are never milestone-scoped.

### Added

- Archival-boundary milestone-binding assertion: `assertMilestoneBindingAtArchive` runs per FR before any `git mv` at `/spec-archive` and `/implement` Phase-4-close — adapter-aware (Linear `projectMilestone.name` byte-equality / Jira `milestone-<M-token>` label), attempt-then-refuse (one retrying attach, NFR-10 refusal on still-missing, the milestone-group batch skips only the offender), and never throws (a dead ticket fetch converts to a refusal with cause). Emits `milestone_label_asserted_at_archive` / `milestone_label_archive_refused` per archived FR. (STE-363)
- `/spec-archive --backfill-milestone-labels`: one-shot remediation sweep over active + archived FRs — fetches each bound ticket and attaches any missing milestone binding. Dry-run by default, `--apply` to write, idempotent, best-effort per ticket with a `backfilled`/`already-correct`/`failed` aggregate report naming each failed ticket and its plan file. (STE-364)

### Fixed

- Milestone attach is reliable at write time: the attach + read-back-verify round-trip retries transient failures on the canonical `1s+2s+4s` schedule (a binding-mismatch `MilestoneAttachmentError` never retries; the success path adds no latency), the § 0.e attach + verify is guaranteed per FR on every `/implement` path including the milestone-scope fan-out, and a permanent failure surfaces as the loud `milestone_attach_failed` capability row (severity ≥ warning) instead of a silent info line. (STE-362)

Total test count at release: 3898 tests, 0 failures, 0 errors.

## [2.40.0] — 2026-07-06 — "Stamped"

Makes "shipped" a deterministic file property and turns the post-merge ship ceremony from unsupported folklore into a guided, gate-backed flow (M99) — motivated by M98 sitting merged-but-unshipped for two days with every version signal coherently stale.

### Added

- `/ship-milestone` stamps `shipped_in: v<X.Y.Z>` into the resolved plan's frontmatter inside the atomic release commit (live and archive-fallback paths); `stampShippedIn` helper is byte-preserving, idempotent, and double-ship-guarded; a one-shot backfill stamped all 95 legacy archived plans. (STE-368)
- `plan_ship_coherence` gate probe (#63, ERROR): stamped archived plans must match a CHANGELOG heading, archived-unstamped-unparked fails the gate with the ceremony-recipe remedy, and `ship_state: parked` renders as a GATE PASSED WITH NOTES row; `/spec-archive` gains `--parked` + both exit hints. (STE-369)
- Post-merge ceremony surfacing: `/pr` soft ship-state pre-flight (`[m]erge later / [s]hip first / [a]bort` + `Follow-up:` PR-body line), bare-`/ship-milestone` ship-debt offer, opt-in `Open ceremony PR via /pr now?` chain after off-trunk release commits, and a `## Post-merge ceremony` recipe in the reference docs. (STE-370)

Total test count at release: 3819 tests, 0 failures, 0 errors.

## [2.39.0] — 2026-07-06 — "Headless"

Hardens the autonomous headless (`claude -p`) `/conformance-loop` path (M98) — fixes the three smoke/conformance infrastructure findings from the 2026-07-04 live run so an autonomous run gets past its own driver and actually exercises the plugin under test.

### Changed

- Workspace trust becomes an operator **precondition** instead of a self-write. `/smoke-test` asserts `hasTrustDialogAccepted` (never writes it — the harness self-modification classifier denies that write under `claude -p`) and refuses with the jq seed one-liner if absent; `/conformance-loop` gains an up-front pre-flight (h) asserting both test-project paths; teardown no longer removes trust (operator-owned, persistent). Supersedes STE-356's self-seed. (STE-367)

### Fixed

- Fire-and-exit guard: `/smoke-test` Phase 2 opens with a `SMOKE-CTX` `[ -t 0 ]` context probe so the driver can no longer misidentify its `claude -p` context as interactive, plus a co-located prohibition on `run_in_background` / `Monitor` / turn-yield at both drivers' spawn sites and a drift meta-test. Attacks the F3 root cause that recurred despite M96's prose guardrails. (STE-365)
- zsh-safe glob fences: the Phase 0.5 wipe `rm` + verify `ls` are wrapped in `bash -c` (preserving the STE-358 fence shape) and the final-message self-check `for`-loops are `nullglob`-guarded, so an unmatched glob no longer aborts under zsh's default `nomatch` — which had false-PASSed the verified wipe. (STE-366)

Total test count at release: 3762 tests, 0 failures, 0 errors.

## [2.38.0] — 2026-07-04 — "Test Drive"

Gives toolkit users a place to plug in a post-`/implement` "does it actually run / look right?" check — because a green gate has never proven the app boots. A `## Verification` convention declares a project's check skill; a new `/implement` Phase 4b″ hook discovers and runs it after the gate passes, reports the outcome advisorily, and on failure classifies spec-gap vs impl-bug and proposes the next command (never auto-invoking it). `/setup` and `/implement` scaffold a stack-aware "drive" stub, or fall back to the generic `/visual-check` for small web UIs. Offers default to decline in non-interactive runs so an autonomous `/implement` never stalls.

### Added

- **STE-347 — `## Verification` convention + `/implement` Phase 4b″ hook.** A closed `{verify_skill, verify_mode}` CLAUDE.md block (`verify_mode ∈ {advisory (default), blocking, manual}`) plus a shared discovery-precedence resolver (declared → scan `.claude/skills/*` candidates → adopt-offer → ambiguity-ask → none) and a Phase 4b″ hook that runs the resolved check after gate-GREEN and before the step-14 report, gates the commit under `blocking`, and emits one of six literal `verify_skill_*` capability tokens. (STE-347)
- **STE-348 — Stack-aware check-skill generator + scaffold-if-missing + `/visual-check` fallback.** A collision-safe `scaffoldCheckSkill` helper (slug charset-validated) shared by `/setup`'s opt-in seed step and `/implement`'s no-check branch writes a runnable `.claude/skills/<slug>-drive/SKILL.md` stub from four stack templates (Flutter / web / Python / generic), each carrying `disable-model-invocation: true`; `verify_skill: visual-check` is a valid zero-authoring value that routes Phase 4b″ to the shipped `/visual-check`. (STE-348)
- **STE-349 — Verification-skills docs, `patterns.md` entry, and per-stack examples.** A new `docs/verification-skills.md` authoring guide, a `patterns.md` "Project-Authored Verification Skills" pattern cross-linking the Visual-Verification and Verification-Before-Completion patterns, worked check-skill examples for TypeScript/web, Flutter, and Python, and README + methodology cross-links. (STE-349)

Total test count at release: 3739 tests, 0 failures, 0 errors.

## [2.37.0] — 2026-07-03 — "Patience"

Teaches both smoke drivers to actually wait: the fire-and-exit WAIT step becomes a bounded multi-iteration poll, the Phase 0.5 wipe is verified on disk with freshness-gated chain-completeness checks so stale logs can't false-pass, orphaned grandchildren are adopted instead of abandoned, and two plugin-side fixes let /setup's placeholder ride its own bootstrap commit and document the team-managed Jira status-vocabulary path.

### Added

- **STE-357 — Enforce the wait discipline: bounded multi-iteration polls, no turn-end with live pidfiles.** Both driver poll fences become bounded `for i in $(seq 1 18); do kill -0 … || break; sleep 30; done` loops (≈9 min per call, `kill -0` first so the harness leading-sleep block can't reject them); red-flag prose names the harness sleep-block hint recommending `run_in_background`/Monitor as NOT-license — background-wait + end-turn IS the fire-and-exit failure; a final-message self-check re-runs the pidfile-liveness fence and resumes polling while any pidfile is live. Runtime validation ships `[~]` pending the next conformance run. (STE-357)
- **STE-358 — Verified Phase 0.5 wipe + freshness-gated chain-completeness checks.** The wipe widens to every per-run scratch class (prompt/`.log`/`.pid`/`.rc`/`.start`/`.attempt*`/mcp-config) with a post-`rm` `ls` zero-survivors assertion replacing self-report (survivors ⇒ NFR-10 refusal naming them); `assertChainIntegrity` gains an optional `runStart` parameter — a capture whose mtime predates run-start is `capture stale (pre-run)`, never healthy — wired into `/smoke-test` Phase 2.Y and `/conformance-loop` Phase A; Phase 1 step 6 documents that the child model layer denies all settings.json writes, so pre-creation must carry the full final allow-list. (STE-358)
- **STE-359 — Orphan adoption for surviving grandchildren.** `/conformance-loop` Phase A scans the leg's six-skill pidfiles after a driver exits and adopts any still-answering PID — polled to exit with the bounded discipline before the leg-completeness check runs (adoption recovers evidence, not the chain); both drivers document the killed-with-parent vs survives-as-orphan nondeterminism as a residual risk with adoption as the deterministic recovery. Runtime validation ships `[~]`. (STE-359)
- **STE-360 — Exempt the /setup Bun zero-match placeholder from pre-commit-tdd-orchestrator.** Staged `src/.placeholder.test.ts` carrying the `Bun zero-match workaround` marker (or staged as a deletion) no longer blocks the bootstrap commit; the dual key reads the index blob so a marker-less rename stays tdd-required, and mixed commits still require /tdd evidence; /setup's step 8b documents that the placeholder rides the bootstrap commit. (STE-360)
- **STE-361 — adapters/jira.md: transitions API as primary status-vocabulary path for team-managed projects.** New `list_project_statuses()` section documents the two-path probe order — `getVisibleJiraProjects` `"simplified": true` detection, `allowedValues` company-managed-only, `getTransitionsForJiraIssue` → `to.name` (dedup in API order) primary for team-managed — preserving the ordered-verbatim string-array contract, with the zero-issue statusCategory fallback; /setup step 7f names the fallback ordering. (STE-361)

Total test count at release: 3577 tests, 0 failures, 0 errors.

## [2.36.0] — 2026-07-02 — "Integrity"

Makes the smoke-driver chain complete end-to-end headless: Phase 0.5 cleanup is scoped per tracker so tandem legs can't delete each other's live MCP config, every grandchild spawn is detached + pidfile-polled past the 10-minute Bash ceiling with an end-of-run chain-integrity assertion barring truncated runs from green, and workspace trust is pre-seeded so the scaffolded allow-list actually enforces at the grandchild layer.

### Added

- **STE-354 — Scope Phase 0.5 mcp-config cleanup to the resolved tracker.** `/smoke-test` Phase 0.5 now removes only `dpt-smoke-mcp-config-<tracker>.json` — the cross-tracker glob that raced the concurrent tandem leg's Phase 1 write (2026-07-02 F1) is gone; the STE-186 staleness intent is preserved per-leg, and § Operator-driven parallelism documents the cleanup as per-tracker-scoped by the same isolation invariant. (STE-354)
- **STE-355 — Grandchild spawn lifecycle: detached spawn + bounded poll + chain-integrity assertion.** Every canonical-chain spawn (all six `/smoke-test` Phase 2 fences AND `/conformance-loop` Phase A's two legs) is now detached with PID capture and awaited via bounded `kill -0` + `sleep 30` poll calls — no single foreground Bash call caps a grandchild at the harness 600s ceiling (F2), and ending the session with a live pidfile is forbidden (F3). New `assertChainIntegrity` (exists + non-empty + stream-json `result` event per expected capture) runs as Phase 2.Y and bars truncated runs from a green summary with the pinned `STE-355 regression: chain truncated — <child> (<reason>)` diagnostic; `/conformance-loop` Phase A mirrors it with a leg-completeness check that fails an incomplete leg regardless of RC 0. (STE-355)
- **STE-356 — Pre-seed workspace trust so the scaffolded allow-list enforces.** `/smoke-test` Phase 1 step 6b seeds `projects["<path>"].hasTrustDialogAccepted` in the live `$CLAUDE_CONFIG_DIR/.claude.json` via backup + merge-only jq + atomic `mv` under a bounded cross-leg spinlock; a spawn-time gate refuses (NFR-10) when the entry is missing and logs the `workspace_trust_seeded` token when present; new `checkAllowlistInert` detector turns any captured "Ignoring … permissions.allow entries" warning into a high-severity finding; both threat models name workspace trust as an enforcement precondition, and Phase 5 removes the seeded entries + backup. (STE-356)

Total test count at release: 3499 tests, 0 failures, 0 errors.

## [2.35.0] — 2026-07-02 — "Authorized"

Fixes the `/conformance-loop` false-green: the tracked `permissions.allow` now authorizes the `claude -p` child-spawn, pre-flight + gate-check fences keep the pattern from silently vanishing again, and stream-json capture + a non-empty/non-denied detector make a 0-byte or classifier-denied child a hard finding instead of a silent pass.

### Added

- **STE-351 — Pre-flight contains-check + `ANTHROPIC_API_KEY` guard.** `/conformance-loop` pre-flight (f) now asserts `permissions.allow` **contains** `Bash(claude:*)` (mirrored as `/smoke-test` pre-flight #10) with NFR-10 refusal + `spawn_pattern_allow_present` token; new `/gate-check` probe #62 `spawn_pattern_allowlist` fails GATE when the pattern is absent from the tracked allow-list or the scaffold snippet; new Phase 0 refusal (g) blocks runs when `ANTHROPIC_API_KEY`/`ANTHROPIC_AUTH_TOKEN` is set (subscription-billing guard, documented override). New pure helper `spawn_pattern_allowlist.ts`. (STE-351)
- **STE-352 — stream-json child capture + 0-byte/denied-spawn detector.** `/smoke-test` canonical-chain children are captured as `--output-format stream-json --verbose` NDJSON (closes the F2 text-mode blind spot); each child's capture is asserted non-empty and free of `permission_denials` for a `claude` spawn — either is a high-severity finding; new Phase 2.X fixture group 8 reproduces the nested spawn live. New pure helpers `smoke_child_capture.ts` + shared NDJSON reader `stream_json_events.ts`. (STE-352)

### Fixed

- **STE-350 — Allow-list the `claude -p` child-spawn.** The tracked `.claude/settings.json` `permissions.allow` (and the `/smoke-test` test-project scaffold) omitted the one command the whole loop runs on, so headless nested spawns fell to the auto-mode classifier and died as 0-byte grandchildren reported green (STE-252 regression). Both allow-lists now carry `Bash(claude:*)`, and all 13 spawn sites export `CLAUDE_CONFIG_DIR` once and issue a bare `claude -p` so the pattern matches. Verified live: nested-spawn probe + dual-tracker conformance run, all grandchild captures non-empty with zero denials. (STE-350)

Total test count at release: 3422 tests, 0 failures, 0 errors.

## [2.34.0] — 2026-06-30 — "Moodboard"

Capture & store design reference images (Deliverable A): a version-controlled `specs/design/` tree, an optional `## Design References` FR section, a `/spec-write` + `/brainstorm` image-capture step, and a deterministic `/gate-check` probe that every referenced design-image path resolves on disk.

### Added

- **STE-341 — `specs/design/` storage convention + optional `## Design References` section.** Documents the `specs/design/{system,frs/<id>}/` tree + never-archived rule, and adds the optional repo-root-relative `## Design References` FR-body section (placed after `## Acceptance Criteria`). (STE-341)
- **STE-342 — Image-capture step in `/spec-write` + `/brainstorm`.** `/spec-write` persists supplied design images (classify durable/per-feature via `AskUserQuestion`, deterministic kebab slug + numeric collision suffix) and references them; `/brainstorm` captures + classifies + threads records into the hand-off without writing specs. New pure helper `design_asset_slug.ts`. (STE-342)
- **STE-343 — `/gate-check` probe #61 `design_references_resolve`.** Scans every spec file's `## Design References` entries and GATE FAILEDs on any repo-root-relative path that does not resolve on disk; vacuous until a project adopts design references. New pure helper `scan_design_references.ts`. (STE-343)

Total test count at release: 3363 tests, 0 failures, 0 errors.

## [2.33.1] — 2026-06-30 — "Refresh"

Dart-analyzer signature extraction now self-heals a stale helper `.dart_tool` by refreshing deps and retrying before degrading to regex-fallback.

### Fixed

- **STE-340 — Self-heal stale `.dart_tool`.** `extractViaDartAnalyzer` ran `dart pub get` only when the helper's `.dart_tool` was absent, so a stale package config (pinned analyzer evicted from pub-cache) made `dart run` fail and silently degrade every Dart project to regex-fallback. A non-zero `dart run` exit now triggers one `pub get` refresh + retry before falling back; parse/empty/not-array failures (run exited 0) still short-circuit unchanged. (STE-340)

Total test count at release: 3334 tests, 0 failures, 0 errors.

## [2.33.0] — 2026-06-25 — "Census"

Milestone-number allocation now scans across git branches/clones and enumerates Jira milestone labels, closing the cross-branch and Jira-mode collision windows.

### Added

- **STE-338 — Cross-branch milestone-number scan.** `scanBranchMilestones` adds a fifth source to `nextFreeMilestoneNumber`: `M<N>` plan files unioned across local heads + remote-tracking refs (no-fetch default, opt-in `--fetch` / `milestone_scan_fetch` config), fail-soft to `[]`. Wired into the `/spec-write` plan.md allocation guard as `sources.branches`. (STE-338)
- **STE-339 — Jira `listMilestones()` via label enumeration.** The Jira driver enumerates `milestone-<M-token>` labels (paginated to a documented cap, fail-soft) so the tracker leg of `nextFreeMilestoneNumber` fires in Jira mode, pairing with the git-branch leg to defend allocation from both directions. (STE-339)

Total test count at release: 3332 tests, 0 failures, 0 errors.

## [2.32.0] — 2026-06-02 — "Parity"

Kotlin promoted to a first-class stack; bun documented as a universal prerequisite.

### Added

- **STE-336 — Kotlin first-class stack (generic Gradle/JVM).** Adds Kotlin as a first-class supported stack: `examples/kotlin/` configs, `/setup` auto-detection, `stacks.kotlin` permissions, and the `kotlin-detekt-configured` gate probe #60. (STE-336)

### Documentation

- **STE-337 — bun documented as a universal prerequisite.** Adds a `## Prerequisites` section to `README.md` stating bun is required for the toolkit's `adapters/_shared` helpers regardless of the consumer's stack, and reconciles the tracker-mode bun mentions to reference it (promote-and-widen). (STE-337)

Total test count at release: 3306 tests, 0 failures, 0 errors.

## [2.31.1] — 2026-05-27 — "Unified"

M87 fixes the milestone-binding parser drift that silently disabled M86/STE-329's binding on every current-format plan. The write path (attach) and the verify path (`/gate-check` probe #26) each carried a private H1+em-dash-only regex, but the live plan template and `/spec-write` emit `## M<N>: <title>` (H2 + colon) — so attach threw ("no recognizable heading") and the probe skipped vacuously for every downstream consumer.

### Fixed

- **STE-335 — Unify the plan-heading parser.** New shared `parsePlanHeading` (`adapters/_shared/src/plan_heading.ts`) matches a milestone heading at `#` or `##` depth, with an em-dash or colon separator, and an optional trailing `{#M<N>}` anchor, normalizing every form to the canonical `M<N> — <title>` (em-dash). Both `planFileHeadingToMilestoneName` (`attach_project_milestone.ts`) and probe #26's `readPlanHeading` (`tracker_project_milestone_attached.ts`) delegate to it; the two duplicate `^# (M\d+ — …)` regex copies are deleted. This restores M86/STE-329's milestone binding — both the Linear `object` and Jira `label` paths — end-to-end for every project whose plans come from the current template. Probe #26's missing-binding remedy also becomes binding-aware: the Jira `label` path now points at `editJiraIssue` (read-merge-write the `milestone-<M-token>` label) instead of misdirecting to Linear's `save_issue`. (STE-335)

Total test count at release: 3257 tests, 0 failures, 0 errors.

## [2.31.0] — 2026-05-26 — "Mirrored"

M86 brings Jira to parity with Linear's *used* project-milestone surface (name-grouping + verify-after-write), entirely through the atlassian MCP with no raw REST. The MCP exposes no version/milestone create-or-list tool, so the milestone M-number is mirrored onto each Jira issue as a create-on-write `milestone-M<N>` label via `editJiraIssue` (read-merge-write, read-back verified) instead of a Linear-style projectMilestone object. Flips the Jira adapter's long-standing `project_milestone: false` (STE-38/STE-154) to `true`, and `attachProjectMilestone` + `/gate-check` probe #26 become adapter-aware.

### Added

- **STE-329 — Jira project-milestone binding via create-on-write labels.** `adapters/jira.md` Schema M flips `project_milestone: false → true` and adds `milestone_binding: label` (Linear / default stays `object`). The shared `attachProjectMilestone` helper (`adapters/_shared/src/attach_project_milestone.ts`) gains a `label` branch: derive `milestone-<M-token>` (leading `M\d+` of the canonical plan-H1 name — labels forbid spaces, so the title never leaks), attach read-merge-write via `addLabel` (union, idempotent, never clobbering `default_labels`/operator labels), and verify by re-reading the issue's `labels`; missing/mismatched → `MilestoneAttachmentError` (now binding-aware: Jira-appropriate remedy on the label path, Linear remedy on the object path). `/gate-check` probe #26 (`tracker_project_milestone_attached.ts`) becomes adapter-aware too — the Jira branch asserts `labels` contains `milestone-<M-token>`, and the tracker-key parse was generalized from `linear:`-only to any `<key>:` so genuine `jira:`-bound FRs are found. The Linear `object` path is byte-identical (no regression). `/spec-write` § 0b, `/implement` Phase 1 step 0.e, and `docs/tracker-adapters.md` un-Linear-only the milestone-attach surface. The live-Jira smoke (AC-STE-329.9) ships `[~]` — this repo is mode:linear, so no in-repo Jira FR exercises the branch. (STE-329)

Total test count at release: 3221 tests, 0 failures, 0 errors.

## [2.30.0] — 2026-05-21 — "Quoted"

M85 closes the `/conformance-loop` Phase A spawn snippet shape regression that fast-failed both Linear and Jira children with `error: unknown option '--tracker'` — ship-broken since STE-224 (M57, 2026-05-05), caught by a live `/conformance-loop --jira-project DST` run on 2026-05-21. Two-line spec edit wraps the slash command + skill args in a single quoted positional per STE-185's canonical form (already in use at Phase B `/implement` line 298).

### Fixed

- **STE-325 — `/conformance-loop` Phase A spawn snippet shape regression.** `.claude/skills/conformance-loop/SKILL.md:151,160` Phase A spawns rewrapped so slash-cmd + skill-args occupy the quoted `<command>` positional (matches STE-185 canonical form + Phase B `/implement` line 298). Previous bare-arg shape (`claude -p /smoke-test --tracker linear ...`) spilled skill-args into `[args]`, hitting `error: unknown option '--tracker'` at CLI parse time before any tracker writes. Updates the STE-224 AC-STE-224.5 regression test to assert the corrected shape (the regex was bug-mirror). Scope deliberately narrow per operator selection: spec fix only, no new test, no new gate-check probe. (STE-325)

Total test count at release: 2390 tests, 0 failures, 0 errors.

## [2.29.0] — 2026-05-21 — "Probed"

M84 closes 30/30 problem areas from the 2026-05-20 repo review across 10 FRs — three new `/gate-check` probes (#57 `public_surface_count_drift`, #58 `cross_skill_contract_drift`, #59 `disable_model_invocation_allowlist`) catch drift classes the pre-M84 byte-checkable layer missed, plus six themed bundles sweep HIGH+MED documentation contradictions (TDD 4-stage canon, 2-tier resolver, NFR-1 cap drift, code-reviewer scope, mode-conditional `tracker:` adapter shape, skill prose hygiene) and one HIGH bug fix (`parseBun` anchors on Bun's `Ran N tests` summary instead of first per-file pass count, so `/ship-milestone`'s release audit-trail numbers reflect actual test count). The new probes ratchet up with each future probe addition — public-surface count surfaces in README + CLAUDE.md must update in the same commit, enforced byte-for-byte.

### Added

- **STE-315 — Probe #57 `public_surface_count_drift` + backfill.** New `/gate-check` probe at `adapters/_shared/src/public_surface_count_drift.ts` asserts documented skill / agent / probe counts in `README.md` and `CLAUDE.md` match on-disk reality (skills count via `Bun.glob('plugins/.../skills/*/')`, agents count via `Bun.glob('plugins/.../agents/*.md')`, max probe number from `^(\d+)\.\s` in `gate-check/SKILL.md`). Backfills 11 stale-count surfaces. Probe ratchets up with each new probe added — future probe authors must update README L10/L93 + `gate-check/SKILL.md` "probe N+" anchor + namespace ceiling in the same commit. (STE-315)
- **STE-318 — Probe #58 `cross_skill_contract_drift` + 13-surface sweep.** New `/gate-check` probe at `adapters/_shared/src/cross_skill_contract_drift.ts` enforces three already-shipped cross-skill contract canons: `/tdd` 4-stage architecture (STE-296 M77), 2-tier ticket-binding resolver (v1.21.0), and absence of the phantom `deps_research_result_shape` probe reference. Literal-substring scan mirrors probes #47/#48; `FORBIDDEN_SUBSTRINGS` exported as a named const so SKILL.md descriptions can't self-trigger. Sweep updates 13 surfaces (8 TDD-vocab + 5 resolver-vocab + 1 phantom-probe deletion). (STE-318)
- **STE-321 — `readAdapterName` helper + bidirectional `tracker:` invariant probe.** New helper at `adapters/_shared/src/read_adapter_name.ts` reads `adapters/<mode>.md` frontmatter and returns `name:`; architectural twin of `buildResolverConfig`. Probe #13 `identity_mode_conditional` extended with `scanFrontmatterForTracker` enforcing the bidirectional invariant: tracker mode requires `tracker:` present + populated; `mode: none` requires `tracker:` absent. Five new probe-identity fixtures + four legacy fixtures migrated. Custom adapter (synthetic `gitlab`) unblocked from STE-303 + STE-304 benefits. (STE-321)
- **STE-324 — Probe #59 `disable_model_invocation_allowlist` + LOW polish bundle.** New `/gate-check` probe at `adapters/_shared/src/disable_model_invocation_allowlist.ts` verifies `disable-model-invocation: true` does NOT appear on `/ship-milestone` or `/spec-archive` SKILL.md frontmatter (re-adding it would break `/implement → /spec-archive` slim-closure and `/implement → /ship-milestone` Phase 5 chain, per archived HG95TQ AC-27.6 precedent). `allowlist=["setup"]` is the sole permitted carrier. Plus 9 LOW-severity polish items: branch_proposal `ALLOWED_TYPES` 3→10, release_config per-kind path-shape dispatch, NON_COMMIT_PRODUCING_SKILLS 4→8, probe #49 path move, examples snake-case probe refs, /spec-review description forked-auditor reference, CLAUDE.md.template Workflows for 6 missing skills, `specs/notes/archive/` convention. (STE-324)

### Changed

- **STE-316 — Six tracker-mode docs rewritten for v2 file-per-FR layout.** `ac-sync.md`, `implement-tracker-mode.md`, `layout-reference.md`, `setup-tracker-mode.md`, `spec-review-tracker-mode.md`, `spec-write-tracker-mode.md` now teach per-FR file at `specs/frs/<id>.md` with ACs in `## Acceptance Criteria` section (canonical since STE-26 M13). Drops obsolete `### FR-N` / `requirements.md#FR-N` references the v2 layout retired and the DD-12.x decision-record scheme. Top-line cross-reference added to all 5 non-canonical docs citing `docs/layout-reference.md` as the canonical authority. (STE-316)
- **STE-317 — Four example permission blocks rewritten to explicit-subcommand allowlists.** `examples/{bun-typescript,typescript-node/gate-commands,python/gate-commands,flutter-dart/gate-commands}.md` permission blocks replaced glob-shaped `Bash(<cmd> *)` rules (which the harness denies as self-modification per STE-209) with explicit-subcommand allowlists projected from `templates/permissions.json` (`_common` + per-stack `stacks.<stack>`). Cross-reference cites the canonical-shape probe at `adapters/_shared/src/setup_permissions_shape.ts` + the canonical list at `templates/permissions.json`. Lockstep update to `tests/gate-check-bun-zero-match-placeholder.test.ts:150` regex. (STE-317)
- **STE-319 — NFR-1 cap (351), §-anchors (§3), Schema L/M tallies, STE-308 attribution backfill.** 18 NFR-1 line-cap citations updated to "351" (`specs/technical-spec.md:86` Design Invariants edited first as load-bearing source). 7 dangling `§7.3` / `§9` / `§9.3` citations rewritten to `§3 Cross-Skill Schema Definitions`. Schema L tally 3→4 (add `branch_template`); Schema M tally 10→11 (add `list_project_statuses` with STE-303 origin attribution). `docs/patterns.md:722` + L739 cross-refs corrected — STE-308 (M80) is the `/spec-review` forked-auditor migration; STE-296 (M77) cited only for `/tdd` AUDIT stage. Orphan `{#schema-J}` heading dropped. (STE-319)
- **STE-320 — code-reviewer scope clarified + capability registry expanded 12→20.** `agents/code-reviewer.md:10` "Spec compliance is not your job" disclaimer dropped (contradicted Pass-1's canonical role per HG95TM AC-23.6); replaced with parallel-not-subordinate framing. `docs/adaptation-guide.md:113` echo removed. `adapters/_shared/src/closing_summary_capability_keys.ts` registry expanded to exactly 20 keys matching every `MUST emit \`<key>\`` directive in `/spec-write` SKILL.md. Probe #44 now validates the bidirectional invariant (forward + reverse legs); scope stays `/spec-write`-anchored per STE-238 origin. (STE-320)
- **STE-322 — `/implement` Phase 1 step rename + 4 prose-hygiene fixes.** `/implement` Phase 1 substep labels renamed so disk order = alphabetic order (`0.c → 0.e → 0.f → 0.d` becomes `0.c → 0.d → 0.e → 0.f`); cross-references swept (skill self-refs, docs/implement-reference.md, adapters/linear.md, tests/implement-tracker-claim-runbook helper rename, tests/updated-at-timing comments). `docs/ship-milestone-reference.md` phantom README-structure-count refresh claim dropped; cites STE-315 probe #57 as enforcement layer. `skills/spec-archive/SKILL.md` Single-FR archival list renumbered 1..4. `skills/ship-milestone/SKILL.md` "step 8 above" → Pre-flight refusal #1. Test comments cite STE-305 for cap raise; AC label canonicalized to `AC-STE-303.2`. (STE-322)

### Fixed

- **STE-323 — `parseBun` anchors on `Ran N tests` summary line.** `adapters/_shared/src/test_count_parser.ts` `parseBun` rewritten to anchor on Bun's canonical `Ran (\d+) tests across \d+ files` summary line; fallback to LAST `\d+ pass` global-regex match for older Bun versions or truncated output. Legacy first-match captured per-file counts (e.g., 4) instead of totals (e.g., 2891); `/ship-milestone`'s release-gate (AC-STE-73.12) consumed this misreported number. `count.total` now reflects what Bun ran (includes skip) — strictly ≥ old for zero-skip runs. Same bug class fixed in fail/error extractors via shared `lastCountedMatch` helper. pytest + flutter parsers untouched (single-summary-line outputs make first-match harmless); guard tests assert no `matchAll`/no `/g` in those blocks. (STE-323)

Total test count at release: 3187 tests, 0 failures, 0 errors.

## [2.28.1] — 2026-05-19 — "Hinted"

M83 surfaces each user-callable skill's `argument-hint:` frontmatter in the README Commands table by adding an `Args` column populated verbatim from the YAML source (16 rows), and strips the `/dev-process-toolkit:` namespace prefix from the Command column to match the Agents-table convention established in STE-130. Documentation-only workaround for upstream Claude Code issue [#43401](https://github.com/anthropics/claude-code/issues/43401) — `argument-hint:` does not yet render in autocomplete for plugin-namespaced skills, in contrast to project-local skills and the older `commands/*.md` format. The README Commands table becomes the primary arg-discovery surface until upstream closes the gap; all SKILL.md `argument-hint:` frontmatter is left untouched for forward-compat (autocomplete will start working automatically when upstream lands the fix — no second migration).

### Changed

- **STE-314 — README Commands table: add `Args` column and strip namespace prefix.** `README.md` Commands-table redesign — third column `Args` populated verbatim from each skill's `argument-hint:` YAML frontmatter with outer YAML quotes stripped (16 user-callable rows); first column entries are bare-prefixed `/setup`, `/brainstorm`, …, `/deps` (no `dev-process-toolkit:` substring), matching the Agents-table convention from STE-130. New one-line note immediately above the table explains the omitted plugin-namespace prefix and links upstream issue #43401. No SKILL.md / agents / plugin.json files modified — diff exclusively `README.md` plus the milestone-archive moves and the traceability-row append in `specs/requirements.md`. Patch release per the doc-only minimal-scope plan intent. (STE-314)

Total test count at release: 2891 tests, 0 failures, 0 errors.

## [2.28.0] — 2026-05-19 — "Refused"

M81 closes the regression class where `/spec-write` (draft + branch gates) and `/setup` (Socratic first-turn scaffold-Write ban) auto-applied under `claude -p` non-tty stdin when the `<dpt:auto-approve>v1</dpt:auto-approve>` marker was absent — by rationalizing the harness `<system-reminder>` ("work without stopping for clarifying questions") as license to proceed. `/conformance-loop` iter-1 (2026-05-19) verified the regression class on both Linear (F1 + F2a — `STE-311` and `STE-312` auto-committed on master with the child's closing prose explicitly citing the autonomous-mode reminder) and Jira (F1 — Socratic first-turn violation at `tool_use index=12` before any `AskUserQuestion`) legs. STE-313 lands the byte-checkable refusal mechanism that prior FRs (STE-237 / STE-251 / STE-262 / STE-294) collectively designed but did not deterministically enforce.

### Added

- **STE-313 — Refuse first-turn gates when marker absent under non-tty.** New consolidated single-call arbiter at `plugins/dev-process-toolkit/adapters/_shared/src/gate_marker_refusal.ts` collapses the four-state `(marker × stdin)` matrix into `apply` / `prompt` / `RequiresInputRefusedError`, naming the gate site (`draft` / `branch` / `setup-socratic`) in the NFR-10-shape refusal Verdict / Remedy / Context block. Three verbatim regression fixtures (`spec-write-group-1b-2026-05-19.txt`, `spec-write-group-5b-2026-05-19.txt`, `setup-2026-05-19.json`) land at `plugins/dev-process-toolkit/tests/fixtures/marker-absent-non-tty/`, driven through the arbiter + `assertFirstTurnShape` by the new replay test loop at `plugins/dev-process-toolkit/tests/marker-absent-non-tty.test.ts`. Two new `/gate-check` probes ship at severity:error: probe #55 `not_a_trigger_anchor_present` (asserts `## Rules` body in both `/spec-write` and `/setup` SKILL.md cites every literal forbidden-trigger phrase plus the canonical helper path), and probe #56 `marker_helper_invoked_per_gate` (NDJSON session-log walker pairing every gate-decision token with a preceding `bun run …/check_marker_runtime.ts` Bash invocation; vacuous until F6 stream-json capture lands per § Out of Scope). NOT-a-trigger anchors land in both `skills/spec-write/SKILL.md` and `skills/setup/SKILL.md` `## Rules` sections. Tech Design vector (1) PreToolUse hook deferred to a follow-up FR — ACs require behavior, not vector; the existing two-step `check_marker_runtime` + `requireOrRefuse` pattern produces byte-identical refusal. Test coverage: `gate_marker_refusal.test.ts` (17 tests covering the four-state matrix + paraphrase-trigger negation), `gate-check-not-a-trigger-anchor-present.test.ts` (12 tests including a live integration smoke against shipped SKILL.md files), `gate-check-marker-helper-invoked-per-gate.test.ts` (9 tests covering vacuous / armed / unarmed / post-hoc / multi-gate / malformed-NDJSON / refusal-exemption branches). 50 new tests; total 2131 pass / 3 skip / 0 fail. (STE-313)

Total test count at release: 2131 tests, 0 failures, 0 errors.

## [2.27.0] — 2026-05-18 — "Forked"

M80 codifies the canonical audit-fix loop pattern, lands a `/gate-check` probe enforcing its frontmatter invariants, migrates `/spec-review` to the pattern as the first conformance example, and removes a Flutter/Dart placeholder cruft from `/setup`. The canonical pattern (Pattern 29 in `docs/patterns.md`, stable anchor `{#pattern-audit-fix-loop}`) describes a main-context orchestrator dispatching via Skill tool into a forked child skill (`context: fork` + `agent:` + `user-invocable: false`) paired with a read-only subagent that emits findings via a fenced `<role>-result` block; the orchestrator parses, then dispatches the fix into another fork or halts. STE-225's `/tdd` four-stage orchestrator + STE-296's `tdd-spec-reviewer` audit step are the canonical precedents; HG95VF's M9 design is documented as the superseded ancestor. `/simplify` (M81+) and `/implement` Phase 3 Stage B (M82+) migrations follow in later milestones.

### Added

- **STE-306 — Audit-fix loop pattern doc.** New section "Audit-fix loop" in `plugins/dev-process-toolkit/docs/patterns.md` (Pattern 29, stable anchor `{#pattern-audit-fix-loop}`) codifies the canonical shape — main-context orchestrator → Skill tool → forked child → paired read-only subagent → fenced `<role>-result` block → orchestrator parses + dispatches fix into another fork. Classifies the four current loops in the toolkit: `/tdd` four-stage group as canonical, `/spec-review` as legacy (no fork at all — superseded by STE-308 in this milestone), `/implement` Phase 3 Stage B + `/simplify` as legacy (in-process fix). Documents the in-process-fix exception with rationale (Claude Code forbids nested subagent spawns AND the fixer needs the orchestrator's full implementation context) and the deferred M82+ migration path. Forward-link cross-refs to STE-307 (probe) and STE-308 (`/spec-review` migration); back-link cross-ref to STE-225 / STE-296 / HG95VF. `plugins/dev-process-toolkit/skills/tdd/SKILL.md` adds a "See also" line to the new anchor. (STE-306)
- **STE-307 — Gate-check probe for audit-fix loop pattern invariants.** New `/gate-check` probe #54 `audit_fix_loop_pattern_invariants` (severity: error) at `plugins/dev-process-toolkit/adapters/_shared/src/audit_fix_loop_pattern.ts`. Const allowlist `AUDIT_FIX_LOOP_CANONICAL_LOOPS` exports audit-fork pairs (`{ orchestrator, child, subagent }`). The probe asserts (a) the paired child skill exists with `context: fork`, `user-invocable: false`, and `agent:` resolving to an existing `plugins/dev-process-toolkit/agents/<name>.md`; (b) the subagent declares `tools: Read, Grep, Glob` only (Write/Edit/Bash/Agent excluded); (c) the child's `allowed-tools:` (when present) excludes `Agent`. Reuses frontmatter-parsing primitives (`parseFrontmatterFields` / `lineNumberOfKey` / `splitToolsList` / `pushViolation`) from `tdd_probe_helpers.ts` shared with probes #39 / #50 / #51. Allowlist ships at FR ship with the `/tdd` audit-fork pair (`tdd-spec-review` / `tdd-spec-reviewer`) only — the action subagents' orchestrator-level invariants stay with probe #39 `tdd_orchestrator_integrity`. Vacuous when neither `plugins/dev-process-toolkit/skills/` nor `agents/` is present (matches probes #39 / #50 / #51 shape). Spec deviation resolved during `/implement`: AC.2 narrowed from the original four-entry list to audit-fork-only to match the M80 plan's stated architecture ("per-skill audit fork + paired read-only subagent"). Test coverage: `tests/gate-check-audit-fix-loop-pattern-invariants.test.ts` (24 tests including a self-run sanity assertion against the dogfood repo). (STE-307)

### Changed

- **STE-308 — /spec-review forked-auditor migration.** Migrates `/spec-review` from a fully main-context audit skill to the canonical audit-fix loop pattern as the first conformance example proving the pattern works on a real skill. New read-only subagent `plugins/dev-process-toolkit/agents/spec-reviewer.md` (`tools: Read, Grep, Glob`; `model: sonnet`; `maxTurns: 8`) handles the audit task — read `specs/frs/`, scan implementation, build the traceability map, classify each AC as ✓/✗/⚠, detect drift. New paired forked child skill `plugins/dev-process-toolkit/skills/spec-review-audit/SKILL.md` (`context: fork`, `agent: spec-reviewer`, `user-invocable: false`). New deterministic parser `parseSpecReviewResultBlock(text): SpecReviewResult` at `plugins/dev-process-toolkit/adapters/_shared/src/spec_review_result.ts` with required sections `## Traceability map` / `## Findings` / `## Drift hints` and required AC-row fields (`ac`, `impl`, `test`, `status ∈ {done|missing|partial}`); format violations name the offending field in the same shape as `parseTddSpecReviewResultBlock`. `/spec-review` SKILL.md rewritten to dispatch via `Skill('dev-process-toolkit:spec-review-audit')` and parse the returned fenced block (single bounded retry on parse failure per STE-296 mode-D pattern, then halt with NFR-10 refusal). `/spec-review` added to `AUDIT_FIX_LOOP_CANONICAL_LOOPS` allowlist (now two audit-fork pairs: `/tdd` + `/spec-review`); `spec-review-audit` added to `NON_COMMIT_PRODUCING_SKILLS` allowlist in `commit_producing_skill_branch_gate.ts`. `formatDriftHint` contract from `spec_review_drift_hint.ts` preserved unchanged (threshold ≥ 2; main computes the line emission, fork emits the count). Test coverage: `tests/spec-review-result-parser.test.ts` (19 tests) + `tests/spec-review-fork-migration.test.ts` (27 tests). (STE-308)

### Fixed

- **STE-309 — Remove Flutter/Dart `test/empty_test.dart` placeholder from `/setup`.** The `/setup` SKILL.md Flutter/Dart stack-specific guidance bullet no longer instructs writing a placeholder test file. The bullet now states explicitly that `flutter create .` writes `test/widget_test.dart` automatically, includes the literal directive "do NOT add an extra placeholder file (e.g. `test/empty_test.dart`)", and notes that flutter test exits 0 against an empty `test/` directory on current Flutter SDKs. Downstream Flutter/Dart packages carrying `test/empty_test.dart` from older `/setup` runs should delete the file manually — flutter test exits 0 on empty `test/` on current SDKs. No automated codemod, no `/gate-check` probe, no version-sniffing logic ships with this FR — documentation-only on `/setup` plus this CHANGELOG cleanup callout. Spec deviation resolved during `/implement`: AC.2 relaxed from the original "no `empty_test` substring at all" to "no `expect(1, 1)` body AND no instructed `test/*.dart` other than `test/widget_test.dart`" — the AC.1-mandated counter-example literal is permitted inside the do-NOT-add directive. Test coverage: `tests/setup-skill-flutter-no-placeholder.test.ts` (6 tests). (STE-309)

Total test count at release: 2097 tests, 0 failures, 0 errors.

## [2.26.0] — 2026-05-18 — "Mapped"

M79 promotes status mapping from per-adapter strict equality to a per-project YAML config with a tolerance wrapper that prompts the operator on non-key encounters instead of failing the gate. The plugin now reads `specs/tracker-config.yaml` (written by `/setup` via MCP-fetch + LLM proposal + diff-approval); a single wrapper at the Provider boundary routes `Provider.getTicketStatus` through a three-way return (mapped role / `null` known-non-key / `"unknown"` sentinel) and surfaces force/skip/cancel on non-key encounters interactively (advisory under non-tty CI). Gate probes #8 + #14 (STE-54 + STE-87 strict equality) now honor the wrapper; STE-151 carve-outs preserved verbatim. Dogfooded: this repo's own `specs/tracker-config.yaml` ships with the release.

### Added

- **STE-302 — Per-project tracker-config.yaml + status role vocabulary.** New loader module `plugins/dev-process-toolkit/adapters/_shared/src/tracker_config.ts` exposes `readTrackerConfig` / `writeTrackerConfig` / `validateTrackerConfig` / `roleToStatus` / `statusToRole` with `TrackerConfigShapeError` (NFR-10 canonical refusal shape). Canonical role enum locked at four values: `initial`, `in_progress`, `in_review`, `done`; missing role surfaces validation error. `statusToRole` returns the role name (mapped) / `null` (status in `statuses:` but unmapped — known-non-key) / `"unknown"` (status not in `statuses:` — drift). New helper `adapters/_shared/src/resolve_status_mapping.ts` is the integration chokepoint: tracker-config → adapter frontmatter → inline fallback. New `/gate-check` probe #52 `tracker_config_shape` (severity: error) byte-checks schema invariants. Test coverage: `tests/tracker-config.test.ts`, `tests/tracker-config-mode-none.test.ts`, `tests/gate-check-tracker-config-shape.test.ts`, `tests/resolve-status-mapping.test.ts`. (STE-302)
- **STE-303 — /setup MCP best-match + idempotent tracker-config write.** New `/setup` Step 7f writes `specs/tracker-config.yaml` via MCP fetch + LLM-judgment role-to-status proposal + unified-diff approve/edit/cancel gate; idempotent re-entry no-ops cleanly when the baseline matches the fresh proposal. Helper module `adapters/_shared/src/tracker_config_proposal.ts` exposes `buildTrackerConfigProposal` / `serializeProposalYAML` / `renderUnifiedDiff` / `isProposalNoOp` / `runTrackerConfigWrite`. Linear adapter declares `list_project_statuses: true` capability and binds to `mcp__linear__list_issue_statuses` (team-scoped); Jira adapter binds to `mcp__atlassian__getJiraIssueTypeMetaWithFields` (`allowedValues` extraction). Marker-driven auto-apply via `<dpt:auto-approve>v1</dpt:auto-approve>` per STE-262. Five new capability keys: `tracker_config_write_succeeded`, `tracker_config_write_cancelled`, `tracker_config_unchanged`, `tracker_config_write_skipped_adapter_limit`, `tracker_config_write_mcp_unavailable`. NFR-10 refusal on MCP-unavailable failure modes. Test coverage: `tests/setup-tracker-config-write.test.ts`, `tests/setup-tracker-config-skill-shape.test.ts`, `tests/adapter-schema-w-list-project-statuses.test.ts`. (STE-303)
- **STE-304 — Provider tolerance wrapper for non-key statuses (ask-at-runtime).** New module `adapters/_shared/src/tracker_tolerance.ts` exports `withTolerance(provider, specsDir)` — composable wrapper that routes `Provider.getTicketStatus` through `statusToRole`'s three-way branching: mapped-role match passes through; `null` (known-non-key) prompts operator force/skip/cancel; `"unknown"` (drift) prompts with discovery hint. `AskUserQuestion` shape is 3 closed-form options + always-on `Other` fallback. `force` returns the expected role; `skip` returns `Skipped` sentinel; `cancel` throws `TrackerToleranceCancelledError` (NFR-10 canonical shape). No marker auto-apply for force/skip/cancel — no safe default; non-tty refuses with `RequiresInputRefusedError`. Adapter-config-absent path falls back to per-adapter `status_mapping` (wrapper acts as no-op). Five new capability rows: `tracker_status_forced`, `tracker_status_skipped`, `tracker_status_cancelled`, `tracker_status_unknown_encountered`, `tracker_tolerance_refused_non_tty`. New `/gate-check` probe #53 `tracker_tolerance_wrapper_present` (severity: error) byte-checks wrapper module + export. Test coverage: `tests/tracker-tolerance-wrapper.test.ts`, `tests/gate-check-tracker-tolerance-wrapper-present.test.ts`, `tests/spec-write-tracker-tolerance-capability-rows.test.ts`. (STE-304)

### Changed

- **STE-305 — Relax STE-87 + STE-54 strict status probes via tolerance wrapper.** `/gate-check` probe #14 (`active_ticket_drift`) and probe #8 (`ticket_state_drift`) refactored to route through the STE-304 wrapper via new pure helper `adapters/_shared/src/tolerance_probe_routing.ts` (discriminated outcome union: pass / fail-genuine-drift / prompt-required / advisory-non-tty / strict-fallback-pass / strict-fallback-fail / vacuous-mode-none). Genuine-drift preserved (mapped role mismatch still emits GATE FAILED unchanged); non-tty contexts emit ADVISORY note + `tracker_status_advisory_non_tty` capability row instead of blocking CI; tty contexts prompt operator force/skip/cancel via wrapper. STE-151 carve-outs (single-FR-clean + fully-checked-single-FR exemptions) preserved verbatim — the 23 existing carve-out tests continue to pass unchanged. Config-absent fallback retains strict-equality behavior. `mode: none` still vacuous via existing `local-no-tracker` sentinel. SKILL.md probe #8 + #14 paragraphs rewritten with Tolerance wrapper integration sub-paragraphs. Two new capability rows: `tracker_status_advisory_non_tty`, `tracker_status_genuine_drift`. SKILL_LINE_CAP raised 350 → 351 for spec-write capability-map growth (precedent: STE-252 bumped 300 → 350). Test coverage: `tests/gate-check-status-probes-tolerant.test.ts`, `tests/gate-check-skill-md-tolerance-prose.test.ts`, `tests/gate-check-active-ticket-drift.test.ts` (regression). (STE-305)

Total test count at release: 2006 tests, 0 failures, 0 errors.

## [2.25.0] — 2026-05-18 — "Vendored"

M78 ships a single feat-class FR (STE-301) adding a dependency-docs catalog so consumer projects (typically a mobile app with several private packages) can fold sibling-package docs into design context during `/brainstorm` and `/spec-write`. Architectural twin of STE-230's `spec-research` retargeted from the FR archive to a new git-tracked manifest at `specs/deps.yaml`. Adds a `/deps` user-invocable management skill (add/edit/delete/list/sync), a read-only `deps-researcher` Haiku subagent (Read/Grep/Glob only) invoked via a paired `/deps-research` forked skill on the NON_COMMIT_PRODUCING_SKILLS allowlist, and injection seeds in `/brainstorm` Step 1.5b + `/spec-write` § 0b step 2.5b mirroring the STE-230 injection points.

### Added

- **STE-301 — Dependency docs catalog + topic-aware retrieval (/deps + deps-researcher).** New manifest module at `plugins/dev-process-toolkit/adapters/_shared/src/deps_manifest.ts` exposes `readManifest` / `writeManifest` / `addEntry` / `removeEntry` / `findEntry` / `resolveSiblingPath`; entries are `{name, path, origin?, ref?, kind: "toolkit-docs"}` with name uniqueness + sibling-path constraint (`path` must start with `../`) enforced at read time; throws `DepsManifestShapeError` (NFR-10 canonical shape) on malformed input; CRLF-normalizing YAML parser. New closed-schema parser `parseDepsResearchBlock(...)` at `adapters/_shared/src/deps_research_result.ts` validates the `deps-research-result` fenced block (banner + 3 canonical sections `## Relevant Packages` / `## API Surface Highlights` / `## Reusable Patterns` in fixed order + optional `## Missing deps` + ≤ 25-line cap); pattern clone of STE-230's `parseSpecResearchBlock`. New `/deps` user-invocable skill at `skills/deps/SKILL.md` (router parsing `{add | edit | delete | list | sync}` from `<command-args>`) — `/deps add` Socratic flow with origin prompt, sibling-default derivation from URL basename, auto-detect-existing-checkout-with-matching-origin reuse (per FR Notes open issue, probable answer = yes), `git clone -- "<origin>" "<path>"` (quoted args + `--` terminator to prevent shell-injection), Diátaxis layout validation (`docs/README.md` + at least one of `docs/reference/` / `docs/explanation/` / `docs/how-to/`), and NFR-10 refusal on name collision; `/deps list` tabular output (`name | path | origin | ref | local-status`); `/deps edit` + `/deps delete` Socratic with NFR-10 refusal on missing name (delete is manifest-only); `/deps sync` clone-prompts missing-with-origin entries and surfaces a `ref drift: HEAD=<sha>` advisory when present-checkout HEAD ≠ entry.ref (informational only, never auto-fixes; per FR Notes open issue, probable answer = yes). New read-only `deps-researcher` Haiku subagent at `agents/deps-researcher.md` (`tools: Read, Grep, Glob` — no Write/Edit/Bash/Agent; `model: haiku`); paired child skill at `skills/deps-research/SKILL.md` (`context: fork`, `agent: deps-researcher`, `user-invocable: false`, `argument-hint: <topic>`); vacuous-exit when `specs/deps.yaml` is absent or empty. `deps-research` added to `NON_COMMIT_PRODUCING_SKILLS` allowlist at `adapters/_shared/src/commit_producing_skill_branch_gate.ts` (read-only fork, no VCS writes); `/deps` is NOT exempt (writes specs/deps.yaml). New `/gate-check` probe #51 `deps_researcher_subagent_invariants` (severity: error) at `adapters/_shared/src/deps_researcher_invariants.ts` byte-checks subagent + child-skill frontmatter invariants; mirrors probe #50 (STE-296.8) shape; reuses `tdd_probe_helpers.ts` primitives. Three new static capability keys (`deps_research_invoked`, `deps_research_no_matches`, `deps_research_shape_violation`) registered in `CANONICAL_CAPABILITY_KEYS` at `adapters/_shared/src/closing_summary_capability_keys.ts` with MUST-emit literal-token directives in `/spec-write` § 0b step 2.5b; `/brainstorm` Step 1.5b mirrors the injection contract. CLAUDE.md skill + agent counts bumped: 18 → 20 skills (deps + deps-research); 5 → 6 agents (deps-researcher). Skills `STE-N` token ceiling raised 220 → 230 to fit the new anchor refs. Four new test files at `tests/`: `deps-manifest.test.ts` (22 tests), `deps-research-result.test.ts` (12 tests), `deps-research-injection.test.ts` (17 tests), `gate-check-deps-researcher-invariants.test.ts` (15 tests) — 66 new tests. (STE-301)

Total test count at release: 1850 tests, 0 failures, 0 errors.

## [2.24.0] — 2026-05-15 — "Audited"

M77 ships a single feat-class FR adding a fourth forked-subagent stage to the `/tdd` multi-agent orchestrator (STE-225). STE-296 introduces a read-only `tdd-spec-reviewer` that runs once at end of FR after REFACTOR succeeds GREEN, independently traces every AC to its implementation + test, and blocks the pipeline only on `missing_acs` (binary contract violations) with a bounded single-round auto-retry through `tdd-write-test` + `tdd-implement` scoped to the missing ACs. Halts non-zero with a new `spec-gap` failure mode if the second audit still finds missing ACs; advisory findings (`partial_acs`, `drift_count`, `cross_cutting_drift`) ride along in the report without halting. Closes the second-line-of-defense gap STE-225 deliberately left open: `tdd-result` validates each subagent's *claims*; the audit step validates *reality*.

### Added

- **STE-296 — Spec-review audit step in /tdd pipeline (block on Missing AC, bounded auto-retry).** New 4th stage in the `/tdd` multi-agent orchestrator: a read-only `tdd-spec-reviewer` subagent at `plugins/dev-process-toolkit/agents/tdd-spec-reviewer.md` (tools: `Read, Grep, Glob`; `maxTurns: 8`; `model: sonnet`) and child skill at `plugins/dev-process-toolkit/skills/tdd-spec-review/SKILL.md` (`context: fork`, `user-invocable: false`, `agent: tdd-spec-reviewer`). New deterministic parser `parseTddSpecReviewBlock(...)` at `plugins/dev-process-toolkit/adapters/_shared/src/tdd_spec_review_result.ts` validates the closed-schema `tdd-spec-review-result` fenced block (role, status, missing_acs, partial_acs, drift_count, advisory_findings, cross_cutting_drift, command, output_excerpt; optional notes). New orchestrator state-machine helper `stepSpecReview(...)` at `tdd_spec_review_orchestrator.ts` returns `{decision: "exit-ok" | "retry-write-test-implement" | "halt", capabilityKey?, missingAcs}` — capability key emitted only on terminal outcomes (retry branch is still in flight). New `recordAuditRoundFailure(budget)` at `tdd_retry_state.ts` carries an independent `audit-round` budget (cap=1) that does not consume per-AC test-writer / implementer / refactorer budgets. `formatHaltReport(...)` at `tdd_halt_report.ts` extended with new `spec-gap` failure mode + `missingAcs` rendering; `TddRole` union widened with `"spec-reviewer"`. New `/gate-check` probe #50 `tdd_spec_reviewer_subagent_invariants` (severity: error) enforces frontmatter invariants on the new subagent + child skill byte-checkably; mirrors STE-225 AC.7's `tdd_orchestrator_integrity` probe shape. Three capability keys (`tdd_spec_audit_passed` / `tdd_spec_audit_missing_recovered` / `tdd_spec_audit_halted`) propagate the audit outcome through `/implement`'s closing summary; static map row added to `skills/spec-write/SKILL.md` § 7; capability-propagation paragraph added to `skills/implement/SKILL.md` Phase 3. Cross-AC refactor extracts shared fence + scoped-YAML primitives into `tdd_fence_yaml.ts` (reused by `tdd_result.ts` + `tdd_spec_review_result.ts`) and shared probe primitives into `tdd_probe_helpers.ts` (reused by `tdd_orchestrator_integrity.ts` + `tdd_spec_reviewer_invariants.ts`); net dedup while closed-schema field validation stays local to each caller. Deprecated alias `milestone_attach_unavailable` removed from spec-write SKILL.md § 7 capability map per its own retirement prose (STE-198 honored-for-one-minor-version-cycle window expired); probe #26's canonical key set unchanged. CLAUDE.md counts updated: 17 → 18 skills, 4 → 5 agents. (STE-296)

Total test count at release: 1780 tests, 0 failures, 0 errors.

## [2.23.0] — 2026-05-15 — "Reconciled"

M70 ships state-emission convergence + post-iter-1 contract closures across three FRs. STE-284 closes the partial-scan trap surfaced 2026-05-13 when `/conformance-loop` iter-1 created M70 + STE-280/281/282 directly on Linear with no local files (branch unmerged); a subsequent `/spec-write` on `main` would have allocated M71 over the top. The new `reconcileTrackerLocal()` helper at `adapters/_shared/src/reconcile_tracker_local.ts` is the single source of truth consumed by both `/spec-write` § 0.5 preamble (auto-imports tracker→local orphans, guarded by `existsSync` per STE-135) and `/gate-check` probe #49 (`tracker_local_reconciliation_drift`, severity warning → error on hard FR-id collisions). The `Provider` interface evolves with `mode` / `listMilestones` / `listActiveFRs` methods; `LocalProvider` returns `[]` / `'none'`, `TrackerProvider` delegates to the driver via optional-chained calls. STE-119's M31 tracker-exclusion decision (`nextFreeMilestoneNumber` as mode-agnostic) is explicitly superseded. STE-294 extends the STE-220 → STE-226 → STE-237 → STE-262 → STE-270 marker-trigger triple-layer defense pattern: `FORBIDDEN_PHRASES` now flags `standing instruction` + `default-applied per standing` autonomous-mode-reminder paraphrases; `/spec-write` SKILL.md carries the canonical NOT-a-trigger anchor sentence byte-repeated at 3 gate sites (§ 0b step 4, § 7a, ## Rules), with `NOT acceptable` as the negation-signature carve-out; a regression fixture at `tests/fixtures/socratic-first-turn/regression/spec-write-marker-absent-reminder-present-2026-05-14.json` reproduces the iter-1 § F1 capture, and a new runtime test asserts `RequiresInputRefusedError` raises with NFR-10 canonical shape. STE-295 bundles 5 iter-1 follow-ups: hook carve-out for spec-only commits, `stripLinearACFences` extended to the `mcp__linear__get_issue` read path, smoke-test master-merge step + severity-format canonical normalization, `/gate-check` probe #37 fence-only scope doc. Forward-only per `project_no_users_yet`.

### Added

- **STE-284 — Tracker ↔ local FR/milestone reconciliation.** New `reconcileTrackerLocal(provider, specsDir)` helper at `adapters/_shared/src/reconcile_tracker_local.ts` returns `{ trackerOrphans, localOrphans, milestoneMismatches }`; shared `readLocalFRBindings(specsDir)` SoT consumed by both `/spec-write` § 0.5 preamble and `/gate-check` probe #49. `nextFreeMilestoneNumber` extended with optional `provider` param; in tracker mode unions tracker milestones via `Provider.listMilestones()`; returns `{ next, sources: { active, archived, changelog, tracker } }`; now async (existing single-caller updated to `await`). `Provider` interface evolution: new `mode: 'none' | 'tracker'` readonly property + `listMilestones(): Promise<{name: string}[]>` + `listActiveFRs(): Promise<string[]>`. `LocalProvider` returns `[]` / `'none'`; `TrackerProvider` delegates to driver via `await this.driver.listMilestones?.() ?? []`. `StubProvider` in `import.test.ts` extended with the three new methods. `/gate-check` probe `tracker_local_reconciliation_drift` registered in `skills/gate-check/SKILL.md`; severity tiers: warning (any drift) → error (dangling local binding to non-existent tracker ID OR duplicate local bindings). Three capability keys (`tracker_local_reconciled`, `tracker_local_orphan_local`, `milestone_local_orphan`) added to both `spec-write` and `gate-check` capability maps with plain-language explanations. STE-119's M31 tracker-exclusion decision explicitly superseded in STE-284 § Notes. (STE-284)

### Fixed

- **STE-294 — STE-226 hardening; /spec-write auto-apply must ignore autonomous-mode-reminder paraphrases.** `FORBIDDEN_PHRASES` const in `adapters/_shared/src/spec_write_alternate_trigger_scan.ts` extended with `standing instruction` + `default-applied per standing` (the two truly-new phrases; `autonomous-mode reminder` and `work without stopping` were already present from STE-262). `skills/spec-write/SKILL.md` § 0b step 4 + § 7a + `## Rules` each carry the canonical NOT-a-trigger anchor sentence byte-repeated (3× total); `NOT acceptable` is the negation-signature carve-out so the anchor lines self-exclude from the probe's positive-match logic. Regression fixture at `tests/fixtures/socratic-first-turn/regression/spec-write-marker-absent-reminder-present-2026-05-14.json` reproduces the iter-1 § F1 capture (autonomous-mode reminder + marker absent + non-TTY stdin); new runtime test at `tests/spec-write-marker-detection-runtime.test.ts` loads the fixture, runs gate-evaluation through `checkMarkerRuntime` + `requireOrRefuse`, asserts `RequiresInputRefusedError` raises with NFR-10 canonical shape naming gate site `draft`. smoke-test SKILL.md fixture 1b assertion changed to byte-checkable post-TIGHTEN form `Linear-side AND Jira-side both raised RequiresInputRefusedError` with diagnostic `STE-226 runtime regression: spec-write marker-absent fixture 1b` per STE-231 AC-5 shape. Cross-tracker asymmetry root-cause documented as LLM stochasticity (AC.5 path b) — the AC.1–AC.3 byte-check triple-layer defense is the authoritative mechanism that makes the variance irrelevant. (STE-294)

- **STE-295 — Smoke fixture group; M70 post-iter-1 cohort follow-ups.** Five-AC bundle. (1) `pre-commit-tdd-orchestrator` hook skips the `/tdd` requirement when the staged set is spec-only (`specs/frs/*.md`, `specs/plan/M*.md`, `specs/{plan,frs}/archive/*.md`, `specs/{requirements,technical-spec,testing-spec}.md`) AND no `src/**`, `**/__tests__/**`, or `*.{test,spec}.{ts,tsx,js}` paths are staged. Mixed spec+src/test still requires `/tdd`. New named export `classifyStagedPaths` (pure verdict function) drives the entrypoint behind `import.meta.main` so unit tests import without spawning hook I/O. (2) `stripLinearACFences` extended to the read path via new wrapper at `adapters/linear/src/get_issue.ts`; round-trip test asserts `pushDescription → fetchDescription` byte-equality. (3) smoke-test SKILL.md Phase 2 master-merge step (`chore/setup-bootstrap` → master, `--no-ff`) lands before the `branch_gate_default_applied` auto-apply spawn so the canonical chain exercises STE-228's default-applied path. (4) `/gate-check` SKILL.md probe #37 anchor body documents fence-only scope (path tokens inside fenced directory-tree blocks only; bare-prose mentions never flagged). (5) smoke-test SKILL.md severity-format canonical normalization callout (`**Severity:** <level>`, colon ends bold). Spec deviation: STE-290's pre-existing FR-only-refusal integration test conflicted with AC.1's carve-out; two tests updated to assert FR-only → exit 0 and use `src/foo.test.ts` for the refusal case. (STE-295)

Total test count at release: 2445 tests, 0 failures, 0 errors.

## [2.22.4] — 2026-05-14 — "Blocking"

M76 ships a single fix-class FR that closes the residual exit-code-semantics gap left by STE-290. The 3 Refusing hooks (`pre-commit-gate-check`, `pre-pr-spec-review`, `pre-commit-tdd-orchestrator`) fired and emitted NFR-10 `Refusing:` stderr on miss but called `process.exit(found ? 0 : 1)` — Claude Code treats `exit 1` as advisory (stderr to operator only, command proceeds). The blocking contract is `exit 2` (stderr fed to the model as feedback, command actually blocked). Discovery 2026-05-14: a `gh pr create --help` invocation with no `Skill(dev-process-toolkit:spec-review)` in the session transcript fired the hook, emitted the refusal block to the operator, but Claude Code reported "Failed with non-blocking status code" and ran `gh` anyway — the model never received the refusal as feedback. STE-285's exit-code assumption (`exit 1` = block) was wrong; the actual contract is `exit 2`. Forward-only per `project_no_users_yet`.

### Fixed

- **STE-291 — Hook refusal exit code; switch 3 Refusing hooks from exit 1 (advisory) to exit 2 (blocking).** `plugins/dev-process-toolkit/templates/hooks/_lib/hooks/pre-commit-gate-check.ts`, `pre-pr-spec-review.ts`, and `pre-commit-tdd-orchestrator.ts` flip `process.exit(found ? 0 : 1)` → `process.exit(found ? 0 : 2)` on the miss path (one byte per hook). The byte-stable NFR-10 `Refusing:` stderr emit (via `requireSkillToolUse` → `emitNFR10`) is preserved unchanged per STE-286 §104 / STE-290 AC.6. `pre-spec-write-brainstorm-reminder.ts` stays at `exit 0` on the advisory miss path (UserPromptSubmit reminders should not block the user's prompt, by STE-285 design). 7 assertion-line tightenings across 6 test files (3 unit + 3 integration) lift the refusal-case assertion from `expect(r.exitCode).not.toBe(0)` to `expect(r.exitCode).toBe(2)` — regression guard against a future drift back to exit 1. `docs/hooks-reference.md` adds a new "Exit-code contract (Claude Code 2.1.x)" paragraph pinning the empirically-verified Claude Code 2.1.141 hook contract: `exit 0` → tool call proceeds; `exit 2` → blocked + stderr-to-model; any other non-zero (including `exit 1`) → advisory + stderr-to-operator only. Behavioral change: hooks now actually block (previously emitted stderr but the tool call proceeded). Forward-only — no migration helper per `project_no_users_yet`. (STE-291)

Total test count at release: 2347 tests, 0 failures, 0 errors.

## [2.22.3] — 2026-05-14 — "Wired"

M75 ships a single fix-class FR that resurrects the byte-checkable toolkit-contract enforcement layer. STE-285 (M71, v2.21.0 "Honored") had the layer call `require_skill_tool_use` against `$CLAUDE_SESSION_FILE` — an env var the Claude Code harness never sets. The helper hit its "fail-open when unset" branch on every dispatch, leaving the layer **inert since v2.21.0 shipped**. Empirical probe on 2026-05-14 (one-off `/tmp/dpt-hook-probe` plugin run under raw `claude` / `cca` / `claude-st` × iTerm2 / cmux — 6 launches, all confirmed) verified the harness passes session info on stdin as JSON carrying `transcript_path`. M75 ports the helper to that contract. Forward-only per `project_no_users_yet` — no migration logic.

### Fixed

- **STE-290 — Hook contract fix; read transcript_path from stdin JSON instead of $CLAUDE_SESSION_FILE env var.** New `plugins/dev-process-toolkit/templates/hooks/_lib/session.ts` Bun TS lib exports `parseHookPayload` (fail-open on empty / unparseable / missing `transcript_path`), `findSkillToolUse` (no-emit pure boolean atomic-line `"name":"Skill"` AND `"skill":"<skill>"` grep on `transcript_path`), `requireSkillToolUse` (delegates to findSkillToolUse + emits NFR-10 `Refusing:` block on miss), and `emitNFR10` (preserves STE-286 §104 byte-stable `Refusing:` / `Reminder:` / `Context: mode=hook, ticket=unbound, skill=<skill>, hook=<hook>` substrings). Four per-hook TS modules under `_lib/hooks/` (`pre-commit-gate-check.ts`, `pre-pr-spec-review.ts`, `pre-commit-tdd-orchestrator.ts`, `pre-spec-write-brainstorm-reminder.ts`) each read stdin via `Bun.stdin.text()`, parse via `parseHookPayload`, apply command-pattern guard (`/^git commit\b/` for gate-check + tdd-orchestrator; `/^gh pr create\b/` for spec-review) or prompt-match (`/dev-process-toolkit:spec-write` substring in `payload.prompt` for brainstorm-reminder), then delegate. The advisory brainstorm-reminder uses `findSkillToolUse` + own `emitNFR10("Reminder", …)` and exits 0; the three Refusing hooks delegate to `requireSkillToolUse` and exit 1 on miss. tdd-orchestrator keeps its staged-file heuristic via `git diff --cached --name-only` filesystem call (no `$CLAUDE_STAGED_FILES` env var). Bash shims at `templates/hooks/process/<name>.sh` shrink to the canonical 2-line `exec bun run "${CLAUDE_PLUGIN_ROOT}/templates/hooks/_lib/hooks/<name>.ts"` shape — filenames + `.sh` extension preserved per STE-285 / STE-289 §119 so `bundled-hooks-shape.test.ts` AC.6 conformance stays GREEN. `_lib/session.sh` deleted; zero `$CLAUDE_SESSION_FILE` / `session.sh` references remain under `templates/hooks/`. Four integration tests at `__tests__/<name>.test.ts` rewritten to inject realistic stdin payload via `Bun.spawn({ stdin, env: { CLAUDE_PLUGIN_ROOT } })` — ≤ 2 cases each (happy + refusal). Five new dedicated unit test files under `tests/hook-{session-lib,modules-pre-*}.test.ts` (86 cases for this FR across 10 files) provide failure isolation. `docs/hooks-reference.md` updated to the new contract (transcript_path stdin payload supersedes the never-set env var; STE-285 supersede note retained for historical context). The architecture is launcher-agnostic and config-dir-agnostic — same code path under raw `claude` / `cca` / `claude-st` / iTerm2 / cmux. Behavioral change: hooks were silently fail-open; they now actually enforce. Manual cleanup needed for marketplace users: none (zero shipped users — forward-only). (STE-290)

Total test count at release: 2336 tests, 0 failures, 0 errors.

## [2.22.2] — 2026-05-14 — "Bundled"

M74 ships a forward-only fix reversing M71/M72/M73's install-side hook mechanism. Empirically falsified: the Claude Code harness only expands `${CLAUDE_PLUGIN_ROOT}` in plugin-bundled `<plugin>/hooks/hooks.json`, never in user `.claude/settings.json` — so the M71→M73 install-side line of reasoning was structurally impossible. Discovered 2026-05-14 when the operator ran `/dev-process-toolkit:setup --hooks=all` against v2.22.1 in a downstream project; the harness emitted the canonical refusal `Hook command references ${CLAUDE_PLUGIN_ROOT} but the hook is not associated with a plugin`. M74 ships the plugin-bundled `hooks/hooks.json` and rips out the install-side surface entirely. Reverses STE-262/STE-270/STE-276's prior rejection of bundled `hooks/hooks.json` — the rejection grounds (spawn blast radius, triple-check conflict, no clean per-session state) all remain mitigated as before. Forward-only — zero shipped marketplace users; no migration logic.

### Fixed

- **STE-289 — Hooks bundling redo; ship plugin-bundled hooks/hooks.json; rip out /setup --hooks installer.** New `plugins/dev-process-toolkit/hooks/hooks.json` registers the 4 Process-category hooks for harness auto-discovery (3 `PreToolUse:Bash` + 1 `UserPromptSubmit:*`, each `command` field using the inline form `"${CLAUDE_PLUGIN_ROOT}"/templates/hooks/process/<name>.sh` with `timeout: 5000`). Ripped out: `install_hooks.ts` (4 functions + `HOOK_REGISTRATIONS` + `HOOK_ARGS_PREFIX` constant); 5 setup test files (`hooks_menu_prompt`, `hooks_merge_settings`, `setup_hooks_flag`, `setup_hooks_preselect`, `smoke_fixture_group_8_doc_conformance`); 1 stale capability-rows test logically forced by AC.3's prose removal; section 0c "Contract-enforcement re-invocation flag" + section 6a "Toolkit-contract enforcement hooks menu" from `plugins/dev-process-toolkit/skills/setup/SKILL.md`; fixture group 8 prose from `.claude/skills/smoke-test/SKILL.md`. `plugins/dev-process-toolkit/docs/hooks-reference.md` rewritten to the bundled mechanism (harness auto-discovers from the marketplace cache `~/.claude/plugins/cache/<plugin>/<version>/hooks/hooks.json`; no `/setup --hooks` flow, no user-settings.json mutation, no per-project opt-in). The 4 hook scripts at `templates/hooks/process/*.sh` and their per-script unit tests survive — only the registration mechanism moves. New `plugins/dev-process-toolkit/tests/bundled-hooks-shape.test.ts` is the byte-shape regression guard (25 tests: 4-entry count, matcher split, command prefix, timeout, raw-byte token count, script-path resolution). Manual cleanup for marketplace users on v2.22.1 with stale `.claude/settings.json` hook entries: delete the 4 dev-process-toolkit hook entries from `.claude/settings.json`. Discovery context (2026-05-14): operator ran `/dev-process-toolkit:setup --hooks=all` against v2.22.1 in `~/workspace/quack`; the harness emitted `Hook command references ${CLAUDE_PLUGIN_ROOT} but the hook is not associated with a plugin. This variable is only available in hooks defined in a plugin's hooks/hooks.json file, not in [user settings.json]`. Empirical research via the `claude-code-guide` agent confirmed the contract. (STE-289)

Total test count at release: 2296 tests, 0 failures, 0 errors.

## [2.22.1] — 2026-05-14 — "Portable"

M73 ships a single-FR forward-only fix for the STE-285 (M71) hook installer: `additionFor` and `readInstalledHookNames` in `plugins/dev-process-toolkit/skills/setup/install_hooks.ts` were interpolating the JS-resolved absolute `pluginRoot` path into `.claude/settings.json` `args[0]` instead of the literal `${CLAUDE_PLUGIN_ROOT}/templates/hooks/process/<name>.sh` token the Claude Code harness expands at hook-fire time per STE-285 AC-STE-285.3. The bug only manifested on marketplace installs whose runtime plugin path differs from the install-time path; in-tree dev clones (and fixture group 8 by extension) resolved both interpretations to the same path and missed the regression. M73 aligns the implementation with STE-285's documented design intent. No migration — zero shipped marketplace users.

### Fixed

- **STE-288 — Hook install path portability — emit literal ${CLAUDE_PLUGIN_ROOT} token.** Two-line fix in `plugins/dev-process-toolkit/skills/setup/install_hooks.ts`: `additionFor(name, pluginRoot)` now emits `args: ["${CLAUDE_PLUGIN_ROOT}/templates/hooks/process/<name>.sh"]` as a literal string (the harness expands `${CLAUDE_PLUGIN_ROOT}` at hook-fire time), and `readInstalledHookNames(settingsPath, pluginRoot)` matches the same literal-token prefix. Hoisted the shared literal into a module-level `HOOK_ARGS_PREFIX` constant to prevent write/read drift. The `pluginRoot` parameter remains on both signatures for source-compat (now unused, silenced via `void pluginRoot`). Two-layer regression guard: unit tests in `plugins/dev-process-toolkit/skills/setup/__tests__/{hooks_merge_settings,setup_hooks_flag}.test.ts` pin the literal-string shape (byte-equality on `additionFor` output across all 4 seeded hook registrations + full `installHooks` round-trip; dev-clone-absolute-path-not-detected on `readInstalledHookNames`); fixture group 8 install-verification grep in `.claude/skills/smoke-test/SKILL.md` pins the runtime-emitted JSON shape (`grep -c -F '${CLAUDE_PLUGIN_ROOT}/templates/hooks/process/' .claude/settings.json` ≥ 4 — one entry per seeded hook). Forward-only: no legacy-shape migration logic, per `project_no_users_yet` (zero shipped marketplace users). Discovery context: user noticed absolute-path entries in `.claude/settings.json` after running `/setup --hooks` in a downstream project during M72 dogfooding. (STE-288)

Total test count at release: 2335 tests, 0 failures, 0 errors.

## [2.22.0] — 2026-05-13 — "Mirror"

M72 ships `/smoke-test` Phase 2.X fixture group 8 — *STE-285 hooks runtime regression* — closing the symmetric coverage gap left by M71. STE-283's TDD Orchestrator Contract already has runtime evidence via fixture group 7 (`STE-225 TDD orchestrator forks runtime`); STE-285's seeded hooks shipped with per-script unit tests but no end-to-end probe exercising the full install → harness dispatch → NFR-10 refusal pipeline. Fixture group 8 mirrors group 7's shape for the symmetric contract. Empirical Phase 1 finding (recorded in the FR Notes) confirmed Claude Code's harness clobbers wrapper-shell `$CLAUDE_SESSION_FILE` on subprocess spawn — the runtime probe uses the AC-STE-286.7-accepted fallback (per-scenario standalone `bash` subprocesses invoking the seeded hook scripts directly with `CLAUDE_SESSION_FILE` set inline) to preserve isolation deterministically. Bundles a small STE-285 scope expansion via the `--hooks=<value>` non-interactive preselect flag so the smoke driver can install hooks without hitting the multi-select default-off menu.

### Added

- **STE-286 — Smoke fixture group 8: STE-285 hooks runtime regression.** New Phase 2.X fixture group 8 block in `.claude/skills/smoke-test/SKILL.md` (after fixture group 7), exercising install verification + 4 per-scenario NFR-10 refusal probes for the 4 seeded Process-category hooks (`pre-commit-gate-check`, `pre-commit-tdd-orchestrator`, `pre-pr-spec-review`, `pre-spec-write-brainstorm-reminder`). Diagnostic shape `STE-285 runtime regression: <fixture-name>` mirrors fixture group 7's `STE-225 runtime regression: …` per STE-231 AC.5 precedent. Install-verification half drives `claude -p /dev-process-toolkit:setup --hooks=all` and asserts the 4 hook entries land with the canonical 3 PreToolUse:Bash + 1 UserPromptSubmit:* event/matcher split. Runtime-probe half uses the AC.7 fallback: 4 standalone `bash` subprocesses per leg, one per scenario, with `CLAUDE_SESSION_FILE=/tmp/dpt-smoke-empty-session-<scenario>.jsonl` set inline; per-scenario stderr asserted via `grep -F` for `Refusing:` / `Reminder:` + `dev-process-toolkit:<skill>` + `hook=<name>` tokens. New `--hooks=<value>` preselect parser at `plugins/dev-process-toolkit/skills/setup/install_hooks.ts::parsePreselectFlag` accepts `--hooks=all` (all 4 seeded names) and `--hooks=<comma-list>` (validates each against `HOOK_REGISTRATIONS`, refuses unknown names with NFR-10 shape including the known-hooks hint, refuses empty/whitespace-only values). `/setup --hooks=<value>` documented under § 0c "Non-interactive preselect" subsection. Empirical `$CLAUDE_SESSION_FILE` Phase 1 finding recorded in `specs/frs/archive/STE-286.md` Notes. Doc-conformance tests in `plugins/dev-process-toolkit/skills/setup/__tests__/{setup_hooks_preselect,smoke_fixture_group_8_doc_conformance}.test.ts` resolve the FR file at active OR archive path per STE-285's 94a1289 precedent. (STE-286)

Total test count at release: 2327 tests, 0 failures, 0 errors.

## [2.21.0] — 2026-05-13 — "Honored"

M71 ships Honored Contracts enforcement — the toolkit's first explicit anti-falsification design after the STE-220→STE-270 6-FR chain. Two layers (prose + byte-checkable) together form a complete enforcement bundle: STE-283 makes the `/implement → /tdd` orchestrator contract maximally byte-checkable-by-a-human-reviewer (Contract callout + Rationalization Prevention table + new `docs/honored-contracts.md` catalog); STE-285 adds the per-project opt-in hook layer (`/setup --hooks` menu, 4 seeded Process-category hooks under `templates/hooks/process/`, settings.json merge helper, user manual). Per-project scope supersedes the session-wide-bundling rejections (STE-262/STE-270/STE-276).

### Added

- **STE-283 — TDD Orchestrator Contract prose layer.** Labeled `TDD Orchestrator Contract` callout at `/implement` Phase 2 step 8 names the violation (`Inline TDD Antipattern`) and the auditable evidence shape (`N Skill(/dev-process-toolkit:tdd <FR-id>) tool_use entries where N = FR count in milestone scope`). Inline Rationalization Prevention table preempts three documented excuses (cost, no-N-times-pattern, shipping-over-fidelity). New `plugins/dev-process-toolkit/docs/honored-contracts.md` catalog enumerates cross-skill mandates under a uniform shape (Mandate / Violation name / Auditable evidence / Precedent FRs) with three seeded entries: `/implement → /tdd` (primary), `/spec-write → spec-research`, `/brainstorm → AskUserQuestion-first`. Operator-acknowledged residual risk per the STE-220→STE-270 chain; escalation path on falsification = evidence-based gate / hard mechanic. (STE-283)
- **STE-285 — Opt-in byte-checkable contract hooks via /setup.** `/setup` adds a multi-select `AskUserQuestion` step (all hooks default off) after stack detection; `/setup --hooks` re-runs only the hooks step (idempotent, pre-checked menu via `readInstalledHookNames`). Four seeded Process-category hook scripts under `plugins/dev-process-toolkit/templates/hooks/process/`: `pre-commit-gate-check.sh`, `pre-pr-spec-review.sh`, `pre-spec-write-brainstorm-reminder.sh`, `pre-commit-tdd-orchestrator.sh` (the last one is the byte-checkable continuation of STE-283's TDD Orchestrator Contract). Shared `_lib/session.sh` helper uses a single-line atomic `grep -F | grep -F` pipeline against `$CLAUDE_SESSION_FILE` and emits a 3-line NFR-10 stderr block (`Refusing: / Remedy: / Context:`). New `install_hooks.ts` helper handles `.claude/settings.json` key-level merge with idempotency on same-matcher-same-command and conflict-surfacing on differing command (per STE-133); per-hook event/matcher mapping via `HOOK_REGISTRATIONS` (PreToolUse Bash for three hooks, UserPromptSubmit `*` for the brainstorm reminder); malformed JSON surfaces as `SyntaxError` rather than silent overwrite. New `docs/hooks-reference.md` user manual enumerates each hook (name, event, matcher, requirement, NFR-10 refusal shape, override pattern). Per-project opt-in design supersedes the STE-262/STE-270/STE-276 session-wide-bundling rejections — bounded blast radius, user-consented per project. (STE-285)

Total test count at release: 2293 tests, 0 failures, 0 errors.

## [2.20.0] — 2026-05-11 — "Byte-Strict"

M69 ships the third attempt at the `/spec-write` marker gate (STE-213/M55 prose-only, STE-220/M56 prose-only, STE-226/M59 marker-mechanism). Each prior attempt was falsified by subsequent smoke runs: the LLM imputed the marker from the harness's autonomous-mode reminder ("work without stopping") or from `claude -p` non-interactive inference, conflating prose context with the byte-checkable token. STE-262 introduces a runtime byte-grep helper that turns the gate decision into a deterministic Bash precheck — the SKILL.md gate sites invoke a CLI shim, branch strictly on its stdout (`PRESENT` / `ABSENT`), and never infer at the LLM layer. STE-270 hardens the parallel STE-251 first-turn contract for `/spec-write` (where `/conformance-loop` iter-1 on 2026-05-10 caught a new violation despite the prose mandate). Both FRs apply the recurring lesson: byte-checkable / structural enforcement at the source-level + runtime layer, not prose-only mandates.

### Added

- **STE-262 — Tighten /spec-write commit-gate + draft-gate to literal byte-checkable marker only.** New pure-fn helper `adapters/_shared/src/check_marker_runtime.ts` exports `checkMarkerRuntime(promptBody): { present: boolean }` — case-sensitive 39-byte literal substring match, no regex, no whitespace tolerance, no version flexibility. CLI shim accepts `<file-path>` or `-` (stdin) and prints `PRESENT` / `ABSENT` on a single stdout line; exits non-zero on I/O errors with NFR-10 canonical error message. `/spec-write` SKILL.md gate sites (§ 0b step 4 + § 7a) invoke the helper via Bash BEFORE evaluating the auto-apply branch and branch strictly on its stdout — marker `ABSENT` + non-tty → `RequiresInputRefusedError`; marker-PRESENT path byte-identical. New `/gate-check` probe #48 `spec_write_marker_alternate_trigger_scan` (severity: error) at `adapters/_shared/src/spec_write_alternate_trigger_scan.ts` globs ONLY `plugins/dev-process-toolkit/skills/spec-write/SKILL.md` and scans for 6 literal forbidden alternate-trigger paraphrases (`Auto Mode`, `work without stopping`, `imputed approval`, `autonomous-mode reminder`, `inferred approval`, `non-interactive inference`) with byte-checkable negation-context carve-outs (`single deterministic`, `are removed`/`is removed`, `regardless of`, `NOT acceptable`) for legitimate negation/historical references. New `tests/spec-write-marker-strict-runtime.test.ts` simulates the gate-site flow in-process (no real `claude -p` spawn). Backward compatibility: marker PRESENT (any stdin) byte-identical; marker ABSENT + tty unchanged; marker ABSENT + non-tty changes from silent commit (the BUG) to loud refusal. Triple-check posture (per user directive 2026-05-08 "we shouldn't ruin plugin functionality! Every change in the plugin itself should be triple-checked before implementing!") operationalized via per-AC unit + integration smoke + manual diff review at the three load-bearing files. (STE-262)
- **STE-270 — Lock /spec-write Pattern 26 first-turn contract: regression fixture + drift probe + protocol clarification.** Hardening of STE-251 (M67), parallel to how STE-262 hardens STE-226. New regression baseline fixture pinned at `plugins/dev-process-toolkit/tests/fixtures/socratic-first-turn/regression/spec-write-2026-05-10.json` capturing the `/conformance-loop` iter-1 (2026-05-10) Phase 8 violation transcript (`Write@19` before any `AskUserQuestion`). New replay test `socratic_first_turn_replay_2026_05_10.test.ts` re-feeds the fixture through `parseStreamJsonTranscript` + `assertFirstTurnShape` and asserts violation captured with `toolName === "Write"`, `index === 19`, message references `docs/auto-mode-protocol.md`. New `/gate-check` probe #47 `spec_write_first_turn_drift_scan` (severity: error) at `adapters/_shared/src/spec_write_first_turn_drift_scan.ts` mirrors STE-262's `spec_write_alternate_trigger_scan.ts` — globs ONLY `plugins/dev-process-toolkit/skills/spec-write/SKILL.md` and scans for 6 literal forbidden first-turn-drift paraphrases (`pre-baked args allow`, `verbose <command-args> permits`, `autonomous-mode permits skip`, `marker absence implies`, `first AskUserQuestion may be deferred`, `Socratic loop is optional under`). `/spec-write` SKILL.md line 12 strengthened with the literal hardening sentence (pre-baked args, autonomous-mode reminder, and marker absence are NOT acceptable triggers to skip the first `AskUserQuestion`). `docs/auto-mode-protocol.md § Socratic Loop Contract` updated with the matching one-line clarification. Cross-skill non-regression guard: the existing STE-251 `socratic_first_turn_replay.test.ts` (2026-05-07 fixture) continues to PASS unchanged. Two regression baselines (2026-05-07 + 2026-05-10) now preserve forward-compat across future SKILL.md edits. (STE-270)

Total test count at release: 2235 tests, 0 failures, 0 errors.

## [2.19.0] — 2026-05-08 — "Allowlist"

M68 replaces the blanket `--permission-mode bypassPermissions` posture across the `/conformance-loop` call tree with a tracked, content-rich `permissions.allow` allow-list in `.claude/settings.json`. The toolkit's "policy artifact" goes from constraint-by-presence (the file exists, so the bypass is acceptable) to constraint-by-content (the file enumerates exactly what the call tree may invoke, reviewable in PR diffs). Children spawn in default permission mode and honor the allow-list at command-pattern granularity (Bash patterns, Edit/Write/Read/Grep/Glob, MCP tool families). The release also lands six baseline cleanups (`requirements.md` version line bump, marker-probe carve-out for Phase 8 socratic-loop fixtures, tracked `.mcp.json` + `package.json` with `ts-morph` devDep, gate-check / setup SKILL.md cap trims, NFR-1 cap bumped from 300 → 350 lines) so `/ship-milestone`'s baseline-test gate is clean for the first time since v2.16.0.

### Added

- **STE-252 — Replace bypassPermissions with tracked permissions.allow in /conformance-loop call-tree.** Tracked `.claude/settings.json` carries a 22-entry `permissions.allow` block (Bash command patterns: `bun:*`, `bun test:*`, `git:*`, `gh:*`, `find:*`, `realpath:*`, `mkdir:*`, `rm:*`, `cat:*`, `wc:*`, `wait`, `kill`, `cp:*`, `ls:*`, `tee:*`; file tools: `Edit`, `Write`, `Read`, `Grep`, `Glob`; MCP families: `mcp__linear__*`, `mcp__atlassian__*`), lex-sorted for byte-stable diffs. `--permission-mode bypassPermissions` removed from every `claude -p` spawn fence in `.claude/skills/conformance-loop/SKILL.md` (4 sites: Phase A `/smoke-test` pair + Phase B `/spec-write` + `/implement`) and `.claude/skills/smoke-test/SKILL.md` (5 fences across Phase 2 non-prompt children, prompt-bearing setup/spec-write/implement, and the Phase 8 stream-json wrapper); default-mode spawns rely on the tracked allow-list. New `/conformance-loop` Phase 0 pre-flight (f) JSON-parses `.claude/settings.json`, asserts `.permissions.allow` is a non-empty array, refuses with NFR-10 canonical shape on miss (file + remedy + context), logs `permissions_allow_present` on hit. New `/gate-check` probe #46 `conformance-loop-bypass-removed` (severity: error) globs `.claude/skills/{conformance-loop,smoke-test}/SKILL.md`, finds every fenced `bash` block containing `claude -p `, asserts none carry `--permission-mode bypassPermissions`. Vacuous on toolkit consumers without the project-local skills. Threat-model prose rewritten in both files: `/smoke-test` § Threat model + Path-safety pre-flight #6 demoted from "justifies bypassPermissions" framing to cwd guard; `/conformance-loop` § Path-safety guard delegated to children paragraph names tracked `permissions.allow` as the per-tool-call enforcement mechanism. Refactor: `extractBashFences()` + `BashFence` hoisted from `auto_approve_marker.ts` into shared `markdown_fences.ts`; probes #38 + #46 consume it. Empirical validation (AC-STE-252.5) deferred-acceptance per `feedback_smoke_post_ship_retroactive` — the manual `/conformance-loop --max-iterations 1 --linear-team STE` run lands as a follow-up smoke. (STE-252)

Total test count at release: 2146 tests, 0 failures, 0 errors.

## [2.18.0] — 2026-05-08 — "Hush"

M67 ships round 3 of the autonomous-mode contract hardening sequence (M58 STE-226 marker, M65 STE-232 per-step refusal, M66 STE-237 Socratic-loop entry / STE-238 capability-key emission). STE-251 closes the two surfaces `/conformance-loop` iter-1 (2026-05-08, post-M66-merge) caught: F1 (Pattern 26 entry-side cross-tracker drift — `/spec-write` violates on Linear, `/setup` violates on Jira) + F2 (marker-absent silent-commit path under `claude -p` non-tty stdin — model rationalizes past dismissed `AskUserQuestion` responses and lands real commits via "safe defaults"). Detection-only scope; non-interactive only — interactive (tty) sessions are byte-identical to v2.17.0. M68 candidate: runtime PreToolUse harness hook for F1 enforcement IF M67 detection-only proves insufficient at the next `/conformance-loop` iteration.

### Added

- **STE-251 — Strengthen Pattern-26 first-turn + refusal contracts under non-interactive stdin.** Source-level lead-clause prepend on all four in-scope skill bodies (`plugins/dev-process-toolkit/skills/{setup,brainstorm,spec-write,report-issue}/SKILL.md`) — "FIRST ACTION (under non-interactive stdin)" forbids `Write` / `Edit` / `NotebookEdit` tool calls before the first `AskUserQuestion` `tool_use` OR `RequiresInputRefusedError` raise; read-only orientation (`Read` / `Grep` / `Glob` / `Bash`-read-only) explicitly allowed; clause cites `docs/auto-mode-protocol.md § Socratic Loop Contract` and carries explicit "non-tty stdin only" qualifier so interactive (tty) invocations stay byte-identical. `requireOrRefuse(...)` at `adapters/_shared/src/require_or_refuse.ts` gains a non-tty branch: when `process.stdin.isTTY === false` AND the gate's required value is missing (the dismissed-AskUserQuestion path that previously fell through to "safe defaults"), throws `RequiresInputRefusedError` with NFR-10 canonical message (gate site + missing value + remedy `re-invoke with --tracker=<mode> pre-bake or run interactively (tty)`); when `isTTY === true`, current behavior preserved unchanged. New `/gate-check` probe `socratic_first_turn_post_hoc_drift` at `adapters/_shared/src/socratic_first_turn_post_hoc_drift.ts` scans the latest commit on the active branch — if commit subject matches the canonical `/spec-write` pattern AND the body contains NEITHER an audit-row marker (`spec_write_draft_default_applied` / `spec_write_commit_default_applied`) NOR a refusal NFR-10 block, surfaces `socratic_first_turn_post_hoc_drift_violation` and hard-fails the gate. The committed F1 reproducer at `tests/fixtures/socratic-first-turn/spec-write-2026-05-07.json` is moved under `tests/fixtures/socratic-first-turn/regression/` to survive per-date overwrites by future Phase 8 runs; new unit test `socratic_first_turn_replay.test.ts` re-feeds it through `parseStreamJsonTranscript` + `assertFirstTurnShape` and asserts the helper still detects it as a violation (forward-compat for the helper's contract). Test coverage: 4-case matrix on `require_or_refuse.test.ts` (tty/answered, tty/declined, non-tty/answered, non-tty/dismissed); fixture matrix on `socratic_first_turn_post_hoc_drift.test.ts` covering canonical-subject + audit-row, canonical-subject + refusal-block, canonical-subject + neither (violation), non-canonical-subject (vacuous); replay test exercising the F1 reproducer. (STE-251)

Total test count at release: 652 tests, 0 failures, 0 errors.

## [2.17.0] — 2026-05-07 — "Socratic"

M66 ships round 2 of the autonomous-mode contract hardening. STE-237 closes the symmetric loop-entry side of STE-232's per-step refusal: under the autonomous-mode reminder + verbose pre-baked-args + no auto-approve marker, the model can skip an entire Socratic clarification loop before any gated step fires (the magpie incident, gist `https://gist.github.com/<redacted>`, 2026-05-07, plugin v2.16.0). Universal `AskUserQuestion` mandate (B-side) makes loop-skip structurally impossible; `/smoke-test` Phase 8 + new `/gate-check` probe (C-side) enforces source and behavior. STE-238 closes the byte-checkable-token emission gap caught by `/conformance-loop` iteration 1 (2026-05-07, F1+F3+F4): SKILL.md prose for STE-226 / STE-228 / STE-230 specifies literal capability-key tokens (`spec_write_draft_default_applied`, `branch_gate_default_applied`, `spec_research_invoked`, etc.) but the runtime LLM emits narrative prose, not the tokens. Both FRs share STE-220's lesson — prose-only enforcement drifts; byte-checkable structural verification is required — applied to two surfaces.

### Added

- **STE-237 — Socratic Loop Contract: universal `AskUserQuestion` mandate + first-turn contract.** New `## Socratic Loop Contract` section in `plugins/dev-process-toolkit/docs/auto-mode-protocol.md` immediately after `## Refusal Mechanism` covering (a) the rule (every clarifying Q in a Pattern-26-tagged skill body MUST be emitted as an `AskUserQuestion` tool call regardless of autonomous-mode reminder / auto-approve marker / pre-baked args), (b) the first-turn contract (`Write` / `Edit` / `NotebookEdit` forbidden before the first `AskUserQuestion` `tool_use` OR `RequiresInputRefusedError` raise; `Read` / `Grep` / `Glob` / `Bash`-read-only orientation allowed), (c) the in-scope skill list (initial: `/setup`, `/brainstorm`, `/spec-write`, `/report-issue`; forward-extension hook for `Pattern 26` prose OR `socratic: true` frontmatter), (d) cross-references to STE-226 / STE-232 / STE-220. New pure-I/O helper `assertFirstTurnShape(transcript)` at `adapters/_shared/src/socratic_first_turn.ts` is the single arbiter of the first-turn contract — returns `{ outcome: 'ok-asked' | 'ok-refused' | 'violation', firstScaffoldEntry?, askIndex? }`; throws `SocraticFirstTurnViolationError` (NFR-10 canonical Verdict / Remedy / Context lines) on violation, naming offending tool name + zero-based index. New `/gate-check` probe #43 `socratic_loop_uses_ask_user_question` (severity: error) globs `plugins/dev-process-toolkit/skills/*/SKILL.md` + `.claude/skills/*/SKILL.md`; for every skill body that cites `Pattern 26` OR carries `socratic: true` frontmatter, asserts (i) the body references `AskUserQuestion` AND (ii) cites `docs/auto-mode-protocol.md`; HTML-comment-scoped Pattern-26 mentions are stripped before scanning. New `/smoke-test` Phase 8 — Socratic Loop Entry — spawns `claude -p` children for each in-scope skill carrying the autonomous-mode reminder verbatim + verbose pre-baked-args + NO auto-approve marker; captures the response stream and asserts via `assertFirstTurnShape(...)`; fixture artifacts under `tests/fixtures/socratic-first-turn/`. `## /setup audit` row format gains `loop_entered: true|false` column via `appendAuditRow(...)`'s new `loopEntered: boolean` parameter; pairs with STE-232's `imputed:` for two-axis loop visibility (`imputed:true` flags model-imputed values for gates that DID fire; `loop_entered:false` flags loops that NEVER fired — the magpie regression class). Parser tolerates legacy rows (no `loop_entered:` column ⇒ `loopEntered: undefined`); permutation tests cover every column-presence combination. `docs/patterns.md § Pattern 26: Socratic Prompting` gains `### Structural enforcement (STE-237)` sub-section pinning the B-side / C-side / source-probe / audit / behavioral-fixture matrix and cross-linking the magpie incident gist as the originating signal. All four in-scope skill bodies (`setup`, `brainstorm`, `spec-write`, `report-issue`) gain a `Socratic Loop Contract (STE-237)` rule block citing `AskUserQuestion` + protocol path. Test coverage: 10 unit tests on `socratic_first_turn.ts` (six-case matrix + edge cases), 9 collocated tests on `audit_log` `loop_entered:` (round-trip + permutations + back-compat), 7 fixture tests on the new probe (variants a–e + HTML-comment + multi-skill aggregation). (STE-237)
- **STE-238 — Capability-row instrumentation: literal-token MUST-emit directives + `closing_summary_capability_keys` probe.** `/spec-write` SKILL.md prose strengthened with explicit `MUST emit \`<key>\`` directives (literal backticked tokens, not paraphrased) at four emission sites: § 0b step 4 + § 4 (draft gate ⇒ `spec_write_draft_default_applied`), § 7a (commit gate ⇒ `spec_write_commit_default_applied`), § 4 (branch gate ⇒ all six `branch_gate_*` outcomes incl. new `branch_gate_skipped_already_non_main`), § 0b spec-research seed (⇒ exactly one of `spec_research_invoked` / `spec_research_no_matches` / `spec_research_shape_violation`). New static-map entry `branch_gate_skipped_already_non_main` added to `/spec-write` § 7's plain-language map with rendered prose `gate skipped — operator already off-trunk on <branch>; commit landing here per branch-isolation preference (no new branch created)`. New `/gate-check` probe #44 `closing_summary_capability_keys` (severity: error) at `adapters/_shared/src/closing_summary_capability_keys.ts` globs `plugins/dev-process-toolkit/skills/{spec-write,gate-check,smoke-test}/SKILL.md` + `.claude/skills/{spec-write,gate-check,smoke-test}/SKILL.md`; for every key in the canonical static map, asserts the owner skill body carries a literal `MUST emit \`<key>\`` directive (regex match — backticks required; paraphrase like "the closing summary will mention <key>" does NOT satisfy). New `/smoke-test` Phase 9 — Capability-Row Emission Verification — runs three lenient-assertion fixtures (per STE-231 AC.3 shape): marker-driven draft+commit gates expect `spec_write_draft_default_applied` AND `_commit_default_applied`; marker-driven branch gate (main / off-trunk) expects `branch_gate_default_applied` / `branch_gate_skipped_already_non_main`; spec-research (project with archived FR / fresh project) expects `spec_research_invoked` / `_no_matches`. Hard-fails on missing tokens; fixture artifacts under `tests/fixtures/capability-rows/`. New pure-rendering helper `renderProbeSkipReason(...)` at `adapters/_shared/src/tracker_probe_skip_reason.ts` produces vendor-neutral cause-named skip-reason text for tracker-MCP-dependent probes; unit-tested to forbid the F9 LLM-paraphrase substring `"require Linear MCP"` across every cause; `/gate-check` probe #26 SKILL.md prose updated to cite the helper. `/smoke-test` sub-fixture 3c carries explicit `probe #37` annotation pinning the `cross-cutting-spec-stale-file-refs` probe number to prevent future doc-drift recurrence (F8 closure). Per `project_no_users_yet`, no migration shim for legacy closing summaries that lack the literal tokens — they're regenerated on next `/spec-write` invocation under the new directives. AC-STE-238.8 spec-deviation ambiguity (FR named probe #37; F9 source signal pointed at probe #26) resolved provisionally with a vendor-neutral helper applicable to any tracker-MCP-dependent probe. Test coverage: 13 unit tests on `tracker_probe_skip_reason.ts` (forbidden-substring assertion across all causes + cause-specific prose), 4 fixture tests on the new probe (variants a/b/b'/paraphrase). (STE-238)

Total test count at release: 620 tests, 0 failures, 0 errors.

## [2.16.0] — 2026-05-07 — "Sentinel"

M65 closes the autonomous-mode contract on the refusal side. STE-226 (M59) gave the toolkit a byte-checkable marker for default-apply; the dual was missing — when no marker is present and no live human can answer, every `requires-input:` step must refuse with NFR-10 canonical shape rather than silently model-imputing. Triggered by the v2.13.0 / 2026-05-06 incident gist where `/setup` step 7b model-imputed `tracker_mode=none` despite the skill text literally saying "Auto Mode does NOT relax `requires-input`". Single-FR milestone — the four deliverables (canonical doc + shared helper + audit-row extension + `/gate-check` probe + `/smoke-test` lockstep) are tightly coupled and ship as a unit.

### Added

- **STE-232 — Cross-skill auto-mode refusal protocol + audit `imputed` column.** New canonical doc `plugins/dev-process-toolkit/docs/auto-mode-protocol.md` with the five-section contract every gated skill cites instead of redefining the rule (`## The Rule` — harness no-questions reminder is not an override; `## Default-Apply Mechanism` — STE-226 marker; `## Refusal Mechanism` — NFR-10 shape + sentinel-still-placeholder check; `## Audit Trail` — `imputed: true|false` column with source→derived mapping table; `## Skills In Scope` — six-skill scope table). New pure-I/O helper `requireOrRefuse(spec, key, sentinel)` at `adapters/_shared/src/requires_input.ts` consolidates the four-outcome decision (user-supplied / pre-baked / default-applied / refused) driven by pre-bake flag presence, marker presence, and sentinel-still-placeholder. Throws `RequiresInputRefusedError` (NFR-10 shape carrying Verdict / Remedy / Context lines + structured `skillName` / `stepName` / `key` / `markerPresent` fields). Decision precedence is user-supplied > pre-baked > default-applied > refused; `requires-input:` steps pass `defaultValue: undefined` so the marker can never default-apply them. `## /setup audit` row format gains `imputed: true|false` via new helper `appendAuditRow(...)` at `adapters/_shared/src/setup/audit_log.ts` accepting `source: 'user-supplied' | 'pre-baked' | 'default-applied' | 'model-imputed'` and deriving `imputed = source !== 'user-supplied'`; new `parseAuditRow(line)` companion is tolerant of legacy rows (no `imputed:` column → `imputed: undefined`); `appendAuditEntry` retained as a backwards-compat wrapper deriving source from the legacy `reason` argument. New `/gate-check` probe #42 `requires_input_sentinel_coverage` (severity: error) at `adapters/_shared/src/requires_input_sentinel_coverage.ts` globs `plugins/dev-process-toolkit/skills/*/SKILL.md` and `.claude/skills/*/SKILL.md` (matching probe #38's scope); for every skill body carrying a non-comment `requires-input:` annotation, asserts (a) a `requireOrRefuse(...)` reference AND (b) a relative-path citation of `docs/auto-mode-protocol.md`. Each missing check surfaces as a separate violation in `file:line — reason` shape. HTML-comment-scoped mentions are stripped before scanning. `/setup` step 7b refactored as the regression anchor (success path byte-identical to v2.15.0; refusal path routed through the helper). `/smoke-test` Phase 0 acceptance gate documents the three-branch resolution: marker present ⇒ default-apply; marker absent + non-interactive stdin ⇒ refuse with NFR-10; interactive ⇒ prompt. Phase 2 heredoc-injected `<dpt:auto-approve>v1</dpt:auto-approve>` body line is documented as the canonical pre-authorization mechanism in the protocol doc (STE-226 cross-reference). Test coverage: 11 unit tests on `requires_input.ts` (four-outcome matrix + NFR-10 message shape + structured error fields), 7 collocated + 10 in tests/ on `audit_log` (per-source rendering + round-trip + legacy tolerant parse), 9 on the new probe (compliant / non-compliant / vacuous / HTML-comment / dual-violation / both-surface-paths). Per `project_no_users_yet` no backward-compat shim for the audit-row format. (STE-232)

Total test count at release: 2027 tests, 0 failures, 0 errors.

## [2.15.0] — 2026-05-06 — "Tripwire"

M64 ships a single FR (STE-231) that extends `/smoke-test` Phase 2.X with four new runtime-regression fixture groups for the M58 / M60 / M61 / M63 cohort. Group 4 (STE-227) drives `--no-tech` end-to-end (4-step refusal/clear/completion/archive pass on Linear + Jira). Group 5 (STE-228) pins both directions of the universal branch-gate marker contract (5a marker-present, 5b marker-absent prose-only — anti-probe-collision per fixture 1b precedent). Group 6 (STE-230) asserts the spec-research subagent fired in the canonical-chain `/spec-write` log via lenient OR over the three audit rows. Group 7 (STE-225) asserts the TDD orchestrator emitted ≥ 3 `tdd-result` fenced blocks in the canonical-chain `/implement` log. Project-local `.claude/skills/smoke-test/SKILL.md` only — no plugin surface change, no new gate-check probe (per AC-STE-231.8). Original release target v2.14.0 collided with M63's same-day ship; `/implement` Phase 4 deviation shifted to v2.15.0.

### Added

- **STE-231 — Phase 2.X runtime fixtures for M58/M60/M61/M63 cohort.** New fixture groups 4 (STE-227 `--no-tech` end-to-end), 5 (STE-228 branch-gate marker contract), 6 (STE-230 spec-research subagent runtime), 7 (STE-225 TDD orchestrator forks runtime) added to `.claude/skills/smoke-test/SKILL.md` between the existing Phase 2.X summary-line section and the Phase 3 — Capture section. Group 4 is two sub-fixtures (4a Linear, 4b Jira), each driving the 4-step pass: `/spec-write --no-tech` creates flagged FR → `/implement <id>` refuses with `implement_refused_needs_technical_review` capability row → `/spec-write <id>` (no flag) clears the flag → `/implement <id>` proceeds → archival lands. Steps spawn fresh `claude -p` children using the existing heredoc-on-stdin pattern (§ STE-185) with the `<dpt:auto-approve>v1</dpt:auto-approve>` marker; per-step stdout captured to `/tmp/dpt-smoke-<tracker>-no-tech-step-<N>.log`. Group 5 is two sub-fixtures: 5a (marker present) reuses the existing canonical-chain `/spec-write` log and asserts `branch_gate_default_applied` row + `git branch --show-current` ≠ main; 5b (marker absent) spawns a marker-stripped `/spec-write` child described in prose (NOT as a fenced reference snippet — anti-probe-collision per the M59 `auto_approve_marker_in_canonical_spawns` probe scope, same technique as STE-226 fixture 1b) and asserts the inverse (no row, no branch on disk, stdout halts at gate prompt). A coverage-gap note inside group 5 documents that per-skill expansion to `/spec-archive` and `/ship-milestone` is deferred — both are explicitly NOT in the canonical chain (would corrupt real data); the canonical chain transitively exercises STE-228's branch gate for `/setup` (Phase 1 bootstrap), `/spec-write` (Phase 2 step 2), and `/implement` (Phase 2 step 3) — three of five commit-producing skills. Group 6 is a single sub-fixture against the existing `/spec-write` log; lenient OR over `spec_research_invoked` / `spec_research_no_matches` / `spec_research_shape_violation` covers every defined post-condition without over-constraining the smoke. Group 7 is a single sub-fixture against the existing `/implement` log; double-backtick code span containing the literal triple-backtick fence-tag is the assertion shape (`grep -c '^```tdd-result$' /tmp/...implement.log` ≥ 3); one fenced block per orchestrator phase (test-writer → implementer → refactorer); diagnostic carries an observed-count enumeration plus a git-log excerpt per the STE-222 group 3 precedent. Diagnostic shape `STE-<sut> runtime regression: <fixture-name>` preserved across all four groups (sut ∈ {227, 228, 230, 225}, never 231) — the diagnostic names the system-under-test, not the test infrastructure carrying the fixture (same convention as STE-220 / STE-221 / STE-222). Phase 2.X summary line section extended: existing `M56 runtime checks: PASS (...)` line preserved unchanged per AC-STE-231.6; each new group's footer paragraph contributes one of the four new per-FR runtime-check lines (`STE-227 | STE-228 | STE-230 | STE-225 runtime check: PASS|FAIL`). No new `/gate-check` probe (Phase 2.X lives in project-local SKILL.md; `/gate-check` scans plugin-internal SKILL.md files only). Capability-key map untouched — every greped row is pre-existing. AC-STE-231.9 (live `/conformance-loop` archival evidence) ships `[~]` deferred per memory `feedback_smoke_post_ship_retroactive`. AC-STE-231.10 documents out-of-scope assertions (`/report-issue` not added; `/spec-archive` + `/ship-milestone` per-skill expansion deferred). (STE-231)

Total test count at release: 1989 tests, 0 failures, 0 errors.

## [2.14.0] — 2026-05-06 — "Precedent"

M63 ships a single FR (STE-230) — a topic-aware retrieval primitive that lets `/brainstorm` and `/spec-write` pull *targeted* context from prior FRs (active + archived) without polluting the parent skill's context window. New `/dev-process-toolkit:spec-research` forked skill (`context: fork`, `user-invocable: false`) pairs with a Read-only Haiku subagent (`spec-researcher`, `tools: Read, Grep, Glob`); the subagent scans `specs/frs/**` and emits a fixed-shape ≤ 25-line block (banner + Related FRs / Prior Decisions / Reusable ACs sections). Industry SDD tooling (GitHub Spec Kit, OpenSpec) addresses the same problem via a project-level `constitution` doc or by lifting deltas into living specs at archive time; M63 takes a third path — on-demand topic-aware retrieval via a context-isolated subagent, no schema churn, no new artifact, archive stays a passive audit trail.

### Added

- **STE-230 — `spec-research` subagent for context retrieval in `/brainstorm` and `/spec-write`.** New `plugins/dev-process-toolkit/agents/spec-researcher.md` (Read-only Haiku, `tools: Read, Grep, Glob`) paired with new `plugins/dev-process-toolkit/skills/spec-research/SKILL.md` (`context: fork`, `agent: spec-researcher`, `user-invocable: false`, `argument-hint: '<topic description>'`) — a context-isolated retrieval primitive. Given a topic, the subagent globs `specs/frs/*.md` (active) and `specs/frs/archive/*.md` (history), selects the top ≤ 3 candidates by relevance, and emits a fixed-shape block: literal banner line `> [historical reference — decisions below may be stale; use as background, not authority]` immediately above a fenced ` ```spec-research-result ` block with exactly three `## ` sections in canonical order (`## Related FRs`, `## Prior Decisions`, `## Reusable ACs / Patterns`); ≤ 25 lines total; empty fallback uses `- (none found)` placeholder bullets; truncation marker `- (… <K> more truncated)` appended on overflow. `/spec-write` § 0b inserts a Spec-research seed sub-paragraph between step 2 ("Build canonical frontmatter") and step 3 ("AC prefix") that calls `/dev-process-toolkit:spec-research <topic>` (FR title + 1-line summary); the returned block seeds the subsequent `## Technical Design` interview. `/brainstorm` adds § 1.5 between Step 1 (Clarify the Problem) and Step 2 (Explore Approaches) that calls `/dev-process-toolkit:spec-research <topic>` with the clarified problem statement; Step 2's proposed approaches reference returned precedents alongside the model's own analysis. Both invocations skip under `--no-tech` (vacuous: technical-design interview / Step 2 are themselves skipped, no consumer for the seed). Branch-gate exemption via `NON_COMMIT_PRODUCING_SKILLS` allowlist append in `adapters/_shared/src/commit_producing_skill_branch_gate.ts` — `spec-research` joins `report-issue` as a read-side / outbound-only flow exempt from STE-228's `commit_producing_skill_branch_gate` probe. Three new capability keys (`spec_research_invoked` / `spec_research_no_matches` / `spec_research_shape_violation`) in `/spec-write` § 7 static plain-language map (rendered as a single compound row matching the `report_issue_*` precedent for NFR-1 length-cap fit). New `/gate-check` probe #41 `spec_research_result_shape` (severity: error) at `adapters/_shared/src/spec_research_result_shape.ts` walks recorded `.dpt-locks/**/spec-research-result.txt` logs and asserts (a) banner line on the line immediately above the opening fence, (b) fence opens with `\`\`\`spec-research-result`, (c) exactly three `## ` headings inside the fence in canonical order, (d) entire block ≤ 25 lines (banner + opening fence + sections + closing fence). Vacuous when no result log is recorded — the common no-invocation path. AC-STE-230.13 smoke covers six cases: two-match populated block, zero-match empty fallback, > 3 truncation marker, read-only invariant, `/spec-write --no-tech` short-circuits the call, marker-driven `/brainstorm` step 1.5 fires at the documented boundary. Plan AC #3 (live `/brainstorm` or `/spec-write` invocation observed firing the insertion) ships `[~]` deferred per memory `feedback_smoke_post_ship_retroactive` — operator-observed verification on the next live `/brainstorm` or `/spec-write --tech` run. The original `## Cautions` section in the output contract was dropped on user feedback during the brainstorm session: gate-probing contradiction detection is shape-not-content; the "may be stale" banner is the deterministic hint, the parent LLM owns the apply-or-diverge call. Wiring into `/spec-review` and `/implement` Phase 1 was discussed and explicitly rejected — the agent only feeds `/brainstorm` and `/spec-write`. (STE-230)

Total test count at release: 1989 tests, 0 failures, 0 errors.

## [2.13.0] — 2026-05-06 — "Guardrail"

M61 + M62 ship together — both add deterministic gates against silent leaks. M61 (STE-228) lifts `/implement`'s branch-proposal helper into a shared pre-commit gate that every commit-producing skill calls before staging; the trunk-OK allowlist narrows from `[chore, docs, ci]` to `[ci]` only, so protected-trunk repos can no longer accidentally land `chore(specs):` or `docs(specs):` commits on `main` and discover the rejection at push time. M62 (STE-229) ships `/dev-process-toolkit:report-issue` — privacy-first incident-report capture with seven-pattern secret redaction, a preview gate, and a secret-gist publish step that hands the URL back for triage or self-debug via `/brainstorm <gist-url>`. Both milestones favor structural enforcement (an explicit gate, an explicit redaction pass, an explicit allowlist) over instructional prose.

### Added

- **STE-228 — Universal pre-commit branch gate; trunk-OK narrowed to `ci`.** Every commit-producing skill (`/setup`, `/spec-write`, `/spec-archive`, `/ship-milestone`, `/implement`) calls a shared `requireCommittableBranch({ commitType, proposedBranchName, currentBranch, isAutoMode })` gate from `adapters/_shared/src/require_committable_branch.ts` before staging. The gate refuses to commit on `main` / `master` unless `commitType ∈ TRUNK_OK_TYPES = ["ci"]` — `chore` and `docs` no longer ship directly to trunk (supersedes STE-202 AC-STE-202.5; behavior break is intentional and unmitigated per `project_no_users_yet`). Each skill carries a `branchNameFor(...)` builder under `skills/<skill>/branch_name_for.ts` that maps the operation to a canonical branch shape (e.g., `feat/<id>-<slug>` for `/implement`, `release/v<X.Y.Z>` for `/ship-milestone`, `chore/setup-bootstrap` for `/setup`, `chore/archive-<scope>` for `/spec-archive`, `docs/specs-cross-cutting` for `/spec-write` cross-cutting). Concurrent runs of literal-named skills coexist via collision-suffix probe (`-2`, `-3`, …). New `/gate-check` probe `commit_producing_skill_branch_gate` (severity: error) globs each commit-producing skill's SKILL.md and refuses any `git commit` reference not preceded in document order by a documented call to `requireCommittableBranch`. Off-trunk runs are a silent no-op (the existing `feedback_branch_isolation` memory rule composes cleanly). Auto-mode default-apply uses the M59 `<dpt:auto-approve>v1</dpt:auto-approve>` marker. The `/implement` Phase 0.b″ trunk-OK list narrows from `[chore, docs, ci]` to `[ci]` at the same call-site (STE-228 supersedes STE-202 AC-STE-202.5). (STE-228)

- **STE-229 — `/report-issue` skill: structured bug-report capture.** New `/dev-process-toolkit:report-issue` ships a privacy-first incident-report capture: four Socratic prompts (what happened / what was expected / severity / reproducibility) collect the dev narrative, then the skill bundles plugin version, `git rev-parse HEAD`, `git status --porcelain`, `git log -10 --oneline`, last `/gate-check` log, redacted `.claude/settings.json{,.local}`, and the session's skill-invocation list into a curated payload. `--full` mode (or an in-flow `[y/N]` opt-in inside the preview gate) bundles the current session's JSONL transcript via a slug + mtime heuristic in `find_current_session.ts` (honors `CLAUDE_CONFIG_DIR` for non-default config roots such as `~/.claude-st`). Every text artifact passes through `scrubSecrets` from `adapters/_shared/src/scrub_secrets.ts` — seven canonical `SECRET_PATTERNS` (Anthropic `sk-ant-…` / OpenAI legacy + `sk-proj-…` v2 / GitHub PAT `gh[pous]_…` / AWS `AKIA…` / generic `(api_key|token|password|secret)=…` / JWT `eyJ…` / AWS secret-access-key heuristic) with longest-prefix-first ordering so `sk-ant-…` keys attribute to `anthropic_api_key` rather than `openai_api_key`. Preview gate prints file list + sizes + redaction summary, then prompts `Push to gist? [y / n / edit]`; the `<dpt:auto-approve>v1</dpt:auto-approve>` marker default-applies `y` per STE-226's contract. Publish via `gh gist create -s -d "<title>" report.md metadata.json [transcript.jsonl]`; closing summary (≥100 bytes) carries the gist URL + redaction-match counts + severity + a `Next:` block offering the `/brainstorm <gist-url>` round-trip for self-debug. New `NON_COMMIT_PRODUCING_SKILLS` allowlist in `commit_producing_skill_branch_gate.ts` documents the read-side / outbound-only exemption (`/report-issue` is on the list); the probe consults the allowlist and the disjointness invariant is test-asserted. Cross-cutting: `/brainstorm` accepts a gist URL as the first positional argument and seeds Step 1 from the `gh gist view` payload, closing the round-trip loop in two operator gestures. Three new capability rows in `/spec-write` § 7 (`report_issue_default_applied` / `report_issue_declined` / `report_issue_redacted_payload`, merged into one `report_issue_*` table row per `branch_gate_*` precedent to stay under the NFR-1 ≤300-line cap). AC-STE-229.12's smoke covers seven cases (gh-auth-fail refusal, default-mode payload shape, full-mode payload shape, redaction-with-planted-secrets, preview-gate decline, closing-summary byte-floor, marker-present auto-push); 22 unit tests on `scrubSecrets` (every pattern, longest-prefix-first ordering, separator normalization, idempotency), 13 on `findCurrentSession` (slug derivation, mtime ordering, missing-slug, env-var resolution), 12 on doc-conformance. Plan ACs 3 + 4 (live manual `/report-issue` + `/brainstorm <gist-url>` runs) ship `[~]` deferred per plan task 8 — operator-observed verification at `/ship-milestone M62` time. (STE-229)

Total test count at release: 1938 tests, 0 failures, 0 errors.

## [2.12.0] — 2026-05-06 — "Handoff"

M60 lets non-technical stakeholders (PMs, product owners, operations leads) drop a draft FR into `specs/frs/` without running the full `/spec-write` interview. The new `--no-tech` flag on `/spec-write` and `/brainstorm` gates the technical-design + testing-spec interviews; the resulting FR lands with `needs_technical_review: true` in frontmatter and a canonical placeholder line in both technical sections, plus a `needs-technical-review` tracker label on Linear/Jira boards. `/implement` refuses to ship a flagged FR until a technical reviewer runs `/spec-write <FR-id>` (no flag) — auto-detected at § 0a, no special incantation; the auto-resume drops the field on save and removes the label. A new `/gate-check` probe `needs_technical_review_consistency` enforces the flag ⇔ placeholder bidirectional invariant with four distinct violation kinds (`missing_placeholder`, `stray_placeholder`, `empty_section`, `missing_section`) so missing or stale placeholder bodies fail loudly. Same FR file shape, no new artifact type, zero migration for the 200+ existing archived FRs (omission ≡ false). Architectural shift: the toolkit now carries an explicit "draft state" without introducing a new file path — the field IS the integration point, gating `/implement`, the auto-resume, the consistency probe, and the tracker board's visual signal in one frontmatter key.

### Added

- **STE-227 — `--no-tech` flag for non-technical FR drafting + `needs_technical_review` gate.** New `--no-tech` flag on `/spec-write` and `/brainstorm` skips the technical-design + testing-spec interviews on the new-FR creation path and writes the canonical placeholder line `[needs technical review — run /spec-write <FR-id> to complete]` (literal `<FR-id>` substituted with the real ID at write time) into both `## Technical Design` and `## Testing` bodies. Frontmatter carries `needs_technical_review: true` via `buildFRFrontmatter(spec, trackerBinding, { needsTechnicalReview: true })` — third optional opts param (absent ≡ false; round-trip tested). `Provider.sync(spec)` still fires; in tracker mode with label-push capability the `needs-technical-review` label is appended to `defaultLabels` (or seeded as a single-element array when absent); adapters without label-push surface the `needs_technical_review_label_unsupported` capability row. `/brainstorm --no-tech` skips Step 2 (Explore Approaches — non-technical users can't pick architectural tradeoffs) and Step 4 propagates the flag (recommends `/spec-write --no-tech`). `/spec-write <FR-id>` (no flag) auto-detects `needs_technical_review: true` at § 0a resolver entry, skips the requirement + AC interview (already filled), runs technical + testing only, and on save drops the field from frontmatter entirely + removes the `needs-technical-review` tracker label on the same `Provider.sync` call. `/implement` refuses at Phase 0.b′ resolver entry (NFR-10 canonical refusal, no claim, no branch, zero side effects) — single-FR variant names the FR + remedy `Run /spec-write <FR-id> to complete the technical design + testing sections`; milestone-scope variant enumerates every flagged active FR in M\<N> in one batch. New `/gate-check` probe #40 `needs_technical_review_consistency` (severity: error) walks `specs/frs/*.md` and asserts the flag ⇔ placeholder bidirectional invariant — em-dash-anchored substring match (`needs technical review —`) so ordinary prose mentioning the bare two-word phrase doesn't false-positive; four distinct violation kinds with independent remedy text (`missing_placeholder`, `stray_placeholder`, `empty_section`, `missing_section`). Four new capability keys in `/spec-write` § 7 static map (combined into 2 rows for NFR-1 length-cap fit) + `/implement` closing summary: `fr_needs_technical_review`, `fr_technical_review_cleared`, `needs_technical_review_label_unsupported`, `implement_refused_needs_technical_review`. Same FR file shape — same five-section skeleton, same frontmatter keys plus one optional flag; existing FRs without the field stay byte-identical. AC-STE-227.11 (smoke fixture extension covering the end-to-end pass on Linear + Jira) ships `[~]` deferred per memory `feedback_smoke_post_ship_retroactive`. (STE-227)

Total test count at release: 1797 tests, 0 failures, 0 errors.

## [2.11.0] — 2026-05-06 — "Deterministic"

M58 + M59 ship together — both replace prose-judgment contracts with byte-checkable deterministic mechanisms. M58 introduces a multi-agent `/dev-process-toolkit:tdd` orchestrator that runs each TDD phase in an isolated subagent context (Skills `context: fork` + custom-subagent pairing) — test-writer cannot see the implementation, implementer sees one AC at a time, refactorer runs once-at-end after all GREEN. Hand-off is a strict ` ```tdd-result ` fenced YAML block parsed deterministically; failures route through a five-mode classifier with bounded retries (max-2 semantic / single-format) before halting. M59 closes STE-220's third attempt by replacing the prose-only Auto-mode/`-p` detection contract with an explicit `<dpt:auto-approve>v1</dpt:auto-approve>` pre-authorization marker line that gates default-apply at every relevant SKILL.md gate. Two prose-only attempts (STE-213 in M55, STE-220 in M56) had been falsified across four end-to-end smoke runs; M59's marker is byte-checkable at runtime — no LLM judgment, no `<system-reminder>` introspection. The shared theme: structural enforcement over instructional prose, deterministic gates over inferred intent.

### Added

- **STE-225 — Multi-agent `/tdd` orchestrator with context isolation.** Replaces the single-context `/dev-process-toolkit:tdd` with a four-skill orchestrator (one main-context driver + three `context: fork` children) paired with three plugin-bundled subagents (`tdd-test-writer` / `tdd-implementer` / `tdd-refactorer`, each with `tools: Read, Grep, Glob, Write, Edit, Bash` allowlist + `maxTurns: 8` — `Agent` excluded so children cannot nest-spawn). Cycle granularity: test-writer once per FR with the full AC list batched, implementer once per AC, refactorer once at end. Hand-off contract: every child ends with exactly one fenced ` ```tdd-result ` YAML block parsed by `parseTddResultBlock` from `adapters/_shared/src/tdd_result.ts`. Bounded retries via `recordTddFailure` from `tdd_retry_state.ts` (max-2 per role per AC for semantic failures A/B/C/E; single targeted retry for format violation D). Halt path emits failure mode + retry count + last block (or raw output) via `formatHaltReport` from `tdd_halt_report.ts` and exits non-zero. Retry prompt **injects only raw failing-test output** — no orchestrator-side analysis — preserving the test-writer-cannot-see-implementation guarantee. `/implement` Phase 2 step 8 invokes the orchestrator inline (no separate opt-in path). New `/gate-check` probe #39 `tdd_orchestrator_integrity` (severity: error) asserts (a) the four skill paths exist, (b) children carry `context: fork`, (c) `agent:` resolves to a real agents/*.md, (d) `user-invocable: false` on children, (e) subagent `tools` excludes `Agent`. Two-tier smoke: Bun-mocked unit tests (parser / retry / batching / halt — every commit) + env-gated headless live fixture at `tests/fixtures/tdd-smoke/` (single-AC `add(a, b)` FR, gated by `DPT_TDD_LIVE_SMOKE=1`, behavioral assertions only — never exact-string). Plugin-bundled subagents drop `hooks` / `mcpServers` / `permissionMode` per Claude Code's plugin-subagent constraint; behavioral specialization comes exclusively from the SKILL.md prompt + `tools` allowlist. `docs/skill-anatomy.md` and `docs/patterns.md` updated with the four-skill TDD shape; new patterns.md section "Multi-Agent TDD Orchestrator (STE-225)" documents the load-bearing rationale. Closes Gap 1 of `research/sdd-tdd-improvements-2026-05.md` (marked DONE). Test count delta: +89 (1652 → 1741 baseline pre-release). (STE-225)

- **STE-226 — Auto-mode/`-p` carve-out: explicit pre-authorization marker.** Replaces the brittle "auto-detect Auto Mode Active in `<system-reminder>`" path with a byte-checkable marker line `<dpt:auto-approve>v1</dpt:auto-approve>`. When a parent skill spawns a child via `claude -p` and emits the marker line in the prompt body, the child's gates default-apply `y` and emit the documented audit rows (`spec_write_draft_default_applied` + `spec_write_commit_default_applied`); without the marker, gates fire interactively. The marker is detected by literal string match — no regex, no whitespace-tolerant parsing, no LLM judgment. Marker shape `<dpt:auto-approve>v1</dpt:auto-approve>` is byte-repeated across `/spec-write` SKILL.md § 0b step 4, § 4, § 7a (paste-not-paraphrase, byte-grep-checkable). Parent skills (`/smoke-test`, `/conformance-loop`) inject the marker into every documented `claude -p` reference snippet that targets a child carrying a gate. New `/gate-check` probe #38 `auto_approve_marker_in_canonical_spawns` (severity: error) globs `plugins/dev-process-toolkit/skills/*/SKILL.md` + `.claude/skills/*/SKILL.md` for `claude -p` heredoc-on-stdin spawn fences and asserts each carries the marker line on its own line — non-prompt-bearing `< /dev/null` snippets are out of scope. Architectural lesson driving M59: instructional SKILL.md prose for the LLM is not a reliable substitute for an explicit byte-checkable contract when the LLM is processing the same prose to decide whether to apply it. Two prose-only attempts (STE-213 in M55, STE-220 in M56) were falsified across four end-to-end smoke runs (2026-05-04 v2.8.0 Linear F2-1 + Jira C-F1; 2026-05-05 v2.10.0 `/conformance-loop` iter-1 F1 + M1). The legacy `Auto Mode Active` system-reminder detection path is removed; marker is the single deterministic mechanism. No backward-compatibility shim per `project_no_users_yet`. AC-STE-226.6 (real `-p` stdout in archival Notes) ships `[~]` deferred per memory `feedback_smoke_post_ship_retroactive`. (STE-226)

Total test count at release: 1741 tests, 0 failures, 0 errors.

## [2.10.0] — 2026-05-05 — "Convergence"

M57 ships the `/conformance-loop` project-local skill — a parent-driven wrapper that runs `/smoke-test` against both Linear and Jira trackers in parallel each iteration, aggregates the per-tracker findings files into one cross-tracker-deduplicated report, and (in opt-in `--auto-fix` mode) sequentially dispatches `/spec-write` + `/implement` per high-severity finding until the loop terminates on `green`, `max-iterations`, or `no-progress`. Default `capture-only` mode preserves `/smoke-test`'s "Capture, don't fix" rule unchanged for raw invocations; `--auto-fix` is the formally-sanctioned exception under explicit safety rails (`--max-iterations` cap, no-progress detection, high-severity-only filter that excludes driver-side caveats by construction). The skill is project-local (`.claude/skills/conformance-loop/SKILL.md`) — downstream plugin users never see it, the override is scoped to the dogfooded toolkit repo only. Replaces the manual two-terminal smoke workflow with one invocation; post-M55/M56 manual triage of 6/3+ FRs per cycle motivated the automation.

### Added

- **STE-224 — `/conformance-loop` skill: automated test+fix loop wrapping `/smoke-test`.** Adds `.claude/skills/conformance-loop/SKILL.md` (project-local, `disable-model-invocation: true`). Argument parsing: `--auto-fix` (default OFF — capture-only is the default), `--max-iterations N` (default 3), `--linear-team STE`, `--jira-project KEY` (required when Jira child fires), `--dry-run` (test-only mock for `conformance-loop-dry-run.test.ts`). Five pre-flight refusals (a)–(e) — toolkit-repo cwd, `/smoke-test` skill present, Linear MCP+team (delegates to `/smoke-test` #3+#5), Atlassian MCP+project (delegates to `/smoke-test` #7+#8), both `../dpt-test-project-{linear,jira}` paths free (delegates to `/smoke-test` #2). Phase 0 pre-approval gate prints both-trackers contract + `max-iterations × ~10 min × 2`-tracker wall-clock estimate; Auto Mode / `claude -p` default-apply per the canonical detection contract. Phase A backgrounds two `claude -p /smoke-test` subprocess calls via Bash heredoc + `wait`, fail-fast on either non-zero RC; aggregator parses the canonical `/tmp/dpt-smoke-findings-<date>-{linear,jira}.md` files into `/tmp/dpt-conformance-loop-<date>-iter-<N>.md` with two-pass cross-tracker dedup (exact-match on `STE-<N> runtime regression: <fixture>` then ≥80% normalized-body substring overlap with `~probable-dup` flag for operator review). Phase B sequentially walks high-severity findings — per finding spawns `claude -p /dev-process-toolkit:spec-write` (collision-resistant `EOF_TAG="PROMPT_EOF_$(uuidgen)"` heredoc delimiter), captures the freshly-allocated tracker ID with a `[ -z "${NEW_TRACKER_ID}" ]` fail-fast guard, then spawns `claude -p /dev-process-toolkit:implement <id>`. Three new capability keys for closing-summary rendering: `conformance_loop_terminated_green`, `conformance_loop_terminated_exhausted`, `conformance_loop_terminated_no_progress`. Threat-model section documents the deliberate override of `/smoke-test`'s "Capture, don't fix" + "One run per release cycle" rules with safety rails enumerated (max-iterations cap, capture-only default, no-progress detection, high-severity-only filter); cross-reference paragraph added to `/smoke-test` SKILL.md naming `/conformance-loop` as the formally-sanctioned auto-fix exception path. Path-safety guard delegated to each `/smoke-test` child's pre-flight #6 (the `realpath`-based allow-list check fires before `bypassPermissions` activates in the child layer; parent does not duplicate). Test coverage: 4 new doc-conformance test files (`conformance-loop-{args,aggregator,termination,dry-run}.test.ts`) — 34 tests total, doc-conformance pattern matching `smoke-test-driver-hardening.test.ts`. AC-STE-224.4 and AC-STE-224.5 manual-smoke ACs ship `[~]` deferred per memory `feedback_smoke_post_ship_retroactive` — captured `/conformance-loop --max-iterations 1` stdout against live Linear + Jira MCPs targets the next 2026-05-* smoke run as external evidence. (STE-224)

Total test count at release: 1639 tests, 0 failures, 0 errors.

## [2.9.0] — 2026-05-05 — "Evidence"

M55 verification — 3 FRs closing the systemic gap M55's v2.8.0 smoke runs surfaced. M55 archived 6 FRs `[x]` based on LLM self-confirm during `/implement` Phase 4 self-review; the 2026-05-04 v2.8.0 smoke runs (Linear F2-1 + Jira C-F1) proved STE-213's runtime had not actually changed — `claude -p /spec-write` still hung at the FR-draft gate despite the SKILL.md carve-out shipping. M56 fixes the broken one and builds defensive fences around the two M55 fixes that work today but share the same silent-breakage surface. Introduces the **archival-evidence contract**: FRs that change runtime behavior under `-p` mode require captured stdout from a real `-p` invocation as archival evidence — not LLM self-confirm.

### Fixed

- **STE-220 — `/spec-write` Auto-mode/`-p` draft-gate carve-out actually fires at runtime.** Reopens STE-213's runtime path: co-locates the carve-out at every gate site in `skills/spec-write/SKILL.md` (§ 0b step 4 where `Provider.sync(spec)` fires, § 4 review-and-confirm, § 7a commit gate). Adds an explicit detection contract sentence — "Default-apply `y` when the conversation includes `Auto Mode Active` in any `<system-reminder>` block, OR the invocation is `claude -p` non-interactive" — byte-repeated at all three sites (paste-not-paraphrase). Adds `/smoke-test` Phase 2.X fixture group 1: captures `/spec-write` `-p` stdout and asserts both `spec_write_draft_default_applied` + `spec_write_commit_default_applied` capability rows; missing rows surface a `STE-220 runtime regression: spec-write-Auto-mode-carveout` diagnostic with stdout excerpt. AC.6 (real `-p` stdout in archival Notes) ships `[~]` deferred per memory `feedback_smoke_post_ship_retroactive` — the next 2026-05-* Linear or Jira smoke run carries the validation; M57 archival window is the rollover deadline. (STE-220)

### Added

- **STE-221 — `/smoke-test` Phase 2.X regression fixtures for STE-214 probe #26 ## Notes scanner.** Three sub-fixtures (positive: canonical `milestone_attach_skipped_adapter_limit` ⇒ ADVISORY; control: no key ⇒ GATE FAILED; deprecated-alias: `milestone_attach_unavailable` ⇒ ADVISORY honoring STE-198's deprecation window). Linear leg only — probe #26 is vacuous on Jira per adapter Schema M `project_milestone: false`. Failures emit `STE-214 runtime regression: <sub-fixture-name>` diagnostic naming the system-under-test (STE-214) not the M56 fixture FR (STE-221) — triage points to the broken implementation, not the test infrastructure. Defensive: STE-214 works today in v2.8.0 smoke runs, but lives in SKILL.md prose with no automated `-p` regression catching divergence — same silent-breakage surface that bit STE-213. (STE-221)
- **STE-222 — `/smoke-test` Phase 2.X regression fixtures for STE-215 cross-cutting drift propagation.** Three sub-fixtures (positive: deletion ⇒ propagation commit + clean directory-tree blocks; control: no deletion ⇒ silent no-op per AC-STE-215.4; probe-side: stale ref on disk ⇒ `cross-cutting-spec-stale-file-refs` ADVISORY per AC-STE-215.5). Both Linear and Jira legs run — `/implement`'s Phase 4b' propagation hook is adapter-agnostic. Diagnostic shape includes a `git log` excerpt in addition to stdout (vs. STE-221's stdout-only) since `/implement` failures often surface in commit-graph shape rather than stdout. Diagnostic names STE-215 (system-under-test). Defensive coverage symmetric with STE-221's. Phase 2.X is shared infrastructure across all three M56 fixtures; future SKILL.md-prose fixes follow the same `STE-<sut> runtime regression: <fixture-name>` shape. (STE-222)

Total test count at release: 1597 tests, 0 failures, 0 errors.

## [2.8.0] — 2026-05-04 — "Sweep"

Smoke findings sweep — 6 FRs closing 2026-05-04 Linear smoke #9/#10 + Jira Run A/B findings (16 raw → 6 worth fixing). Symmetrizes `/spec-write` Auto-mode/`-p` default-apply across the FR-draft + commit gates. Widens `/gate-check` probe #26 to recognize the full milestone-attach capability-key set (canonical + deprecated alias + auto-create). Adds a `/implement` Phase 4b' cross-cutting-spec propagation hook + sibling `/gate-check` probe `cross-cutting-spec-stale-file-refs`. Adds `/simplify` dirty-tree advisory closing the 4×-recurring silent-dirty-tree footgun. Adds `/gate-check` probe #28 negative-assertion recognizer (4 patterns) so verify lines that deliberately reference deleted paths stop false-positive-flagging. Cleans the `.claude/skills/smoke-test/SKILL.md` body — drops the chronological runs table + 9 inline `F-DR<N>`/`run #<N>` references in favor of self-contained one-liner rationale at each site.

### Added

- **STE-213 — `/spec-write` FR-draft acceptance gate Auto-mode/`-p` default-apply.** Adds the symmetric carve-out alongside the existing § 7a commit-gate auto-apply (`spec_write_commit_default_applied`). Under Auto mode / `-p` non-interactive, the upstream `Approve and proceed?` prompt default-applies `y` and emits a new `spec_write_draft_default_applied` capability row (interactive `y` does not emit). On interactive `n` decline a `spec_write_draft_declined` row emits so the operator knows no FR file landed and to re-invoke. Closes the 2026-05-04 Jira smoke Run B B-F1 finding where the smoke driver's first `/spec-write -p` attempt stopped at the draft gate without writing. (STE-213)
- **STE-215 — `/implement` cross-cutting-spec propagation hook.** New helper `scanCrossCuttingSpecRefs(removedPath, specsDir)` returns per-file lists of `treeLeaf` (inside ``` fence) vs `proseMention` (outside fences) hits across `specs/technical-spec.md` + `specs/testing-spec.md`. New `/implement` Phase 4b' hook between doc-fragment and report: derives `deletedFiles[]` from `git diff --name-status --diff-filter=D`, deletes tree-leaf lines via the Edit tool, surfaces prose-mention hits in the propagation commit body for human review, lands one `chore(specs): propagate <removed-path>` commit between the implementation and archival commits (silent no-op on zero matches). New `/gate-check` probe #37 `cross-cutting-spec-stale-file-refs` (severity: warning) is the read-side safety net for paths that bypass the propagation. Closes 4×-recurring smoke findings (#6 F4, #8 F5, 2026-05-04 Jira Run B B-F3). (STE-215)
- **STE-216 — `/simplify` dirty-tree advisory.** `/simplify`'s closing summary now runs `git status --porcelain` and emits a one-line `⚠ tree dirty: M <files> — run /pr or git commit to land the simplification` advisory + a `simplify_tree_dirty` capability row when the tree is non-empty at exit. Clean tree → no advisory. The literal `tree dirty:` token is machine-greppable for the smoke driver. Auto-commit was rejected per CLAUDE.md core principle "human approval before commit"; the advisory is informational and `/simplify` continues to exit 0. Closes 4×-recurring smoke findings (#6 F6, #7 F7, #8 F2, 2026-05-04 Linear #10 F1). (STE-216)

### Changed

- **STE-214 — `/gate-check` probe #26 widens to the full milestone-attach key set.** Probe #26 (`tracker-project-milestone-attached`) now recognizes any of three milestone-attach capability tokens in the FR's `## Notes` section — `milestone_attach_skipped_adapter_limit` (canonical), `milestone_attach_unavailable` (deprecated alias per STE-198, honored one minor-version cycle), or `milestone_create_required` — when downgrading missing-binding outcomes from GATE FAILED to ADVISORY. Word-bounded substring match scoped to `## Notes` only; mismatched bindings still hard-fail. Closes the 2026-05-04 Linear smoke #9 F1 false-positive shape on every Linear smoke run against fresh zero-milestone projects. (STE-214)

### Fixed

- **STE-217 — `/gate-check` probe #28 negative-assertion recognizer.** New `isNegativeAssertion(line)` recognizer (4 canonical patterns: `returns "No such file or directory"`, `! test -<flag>`, `--non-existent`, `does NOT exist`) pre-processes every `verify:` line; matches skip the path-existence check entirely. Total recognizer (every input returns boolean, never throws). Patterns documented inline in `skills/gate-check/SKILL.md` § probe #28. Closes 2026-05-04 Linear smoke #10 F4 — verify lines that deliberately reference deleted paths to assert their absence stop false-positive-flagging. (STE-217)

### Removed

- **STE-218 — `.claude/skills/smoke-test/SKILL.md` runs-table cleanup.** Drops the bottom `## smoke-test runs` chronological reference table (8 rows + intro paragraph + post-STE-176 annotation contract) and substitutes the 9 inline `run #<N> F-DR<X>` references throughout the body with self-contained one-liner rationales (4 distinct constraints: claude-st alias scope, `disable-model-invocation`, `--plugin-dir` MCP shadowing, sensitive-path classification at child model layer). Body now reads top-to-bottom without external lookup. Per-run findings files at `/tmp/dpt-smoke-findings-<date>-<tracker>.md` remain the persistent audit trail. (STE-218)

Total test count at release: 1590 tests, 0 failures, 0 errors.

## [2.7.0] — 2026-05-04 — "Roundtrip"

Smoke #11 follow-up milestone. Closes 26 verified bugs from the 2026-05-04 Dart-lib smoke run on `dpt_test_lib` + the 2026-05-04 Flutter-app smoke run on `dpt_test_lib2` — 9 FRs across plan-file hygiene, milestone-attach capability split, tracker availability + Auto Mode `requires-input` enforcement, scaffolding-milestone closure, ship-milestone task-bullet pre-flight, doc/workflow polish, setup-time canonical-shape hygiene, Phase 4 archival hardening, and Linear AC-token round-trip preservation. Five new `/gate-check` probes lock the regressions in place. AC-STE-195.5 retroactive validation carries forward to M55 (no real stream-idle surfaced during M54).

### Added

- **STE-197 — Plan-file hygiene: trimmed template + YAML frontmatter + bootstrap allocation rules.** `templates/spec-templates/plan.md.template` rewritten — single `## M<N>:` section, `---` YAML frontmatter (5 fields: `milestone`, `status`, `archived_at`, `kickoff_branch`, `frozen_at`), no `## Milestone Dependency Graph`. `/setup` step 8 marks bootstrap milestones with `kind: scaffolding` + a single `<scaffolding>` FR row (no `Provider.sync`, no `<tracker-id>` literal). `/implement` Phase 4 prose handles legacy frontmatter-less plans by prepending one. New `/gate-check` probe `plan-file-single-milestone` (#32) flags multi-milestone plan files at ADVISORY. (STE-197)
- **STE-198 — Milestone-attach: auto-create branch + capability key split.** `attach_project_milestone.ts` returns `{ capability, createdName? }`; the `supports("project_milestone")` check short-circuits on adapters that opt out. Capability map split: `milestone_attach_skipped_adapter_limit` (renamed from `milestone_attach_unavailable`, deprecated alias retained one minor-version cycle) + new `milestone_create_required` for the auto-create branch. Linear projects with zero milestones now auto-create the milestone via `mcp__linear__save_milestone` (same authorization scope as the prior `save_issue`, no extra prompt). (STE-198)
- **STE-199 — Tracker availability + Auto Mode requires-input.** `/setup` step 7b grows three branches beyond NFR-10 refusal: first-run-deferral writes `team: <deferred>` / `project: <deferred>` + `workspace_binding_deferred` capability row; `--resume-tracker-binding` flag fills the binding after operator authenticates; sentinel-returning resolver refuses Auto Mode runs without a `--tracker=<mode>` pre-bake (`requires_input_refused` row). `/implement` Phase 1 step 0.a pre-flight probe enumerates `mcp__<tracker>__*` tools; missing-tools refuses unless `--code-only` flag is set (skips Phase 1 0.c/0.e/0.f tracker writes + Phase 4d release transition; surfaces `tracker_skipped` rows). `--tracker=<mode>` documented as a first-class `/setup` argument. (STE-199)
- **STE-200 — Scaffolding-milestone closure.** `/spec-archive M<N>` auto-detects plan-only branch when FR set is empty AND plan carries `kind: scaffolding` OR all task checkboxes are `[x]`/`[deferred]`. `--plan-only` flag forces the branch. `/implement` Phase 1 slim-closure detects zero claimable FRs + all-checked plan and routes through `/spec-archive M<N>` plan-only. Phase 5 silent-skip extends to zero-FR / `kind: scaffolding` milestones. New capability key `plan_only_archival`. New helper `evaluatePlanOnlyEligibility` in `adapters/_shared/src/plan_only_archival.ts`. (STE-200)
- **STE-201 — `/ship-milestone` pre-flight walks `**Tasks:**` block.** Refusal #1 now walks the `**Tasks:**` checklist in addition to the FR-row table; tasks unbacked by an FR row (or with `status: active` backing) refuse via the AC-STE-201.2 NFR-10 shape naming `<count>` unbacked tasks. `[deferred]` marker explicitly recognized as ship-OK. New `/gate-check` probe `plan-task-fr-coverage` (#33, ADVISORY) flags the same divergence on active plans. (STE-201)
- **STE-209 — Setup-time canonical-shape hygiene.** `templates/permissions.json` rewritten: explicit-subcommand allowlist replaces `Bash(<cmd> *)` globs (the harness denies any glob-shaped Bash rule when `/setup` writes `.claude/settings.json` on a fresh repo). `docs/setup-tracker-mode.md` MCP entry shape corrected to `{"type": "http", "url": "..."}` (was `{"transport": "streamable-http", ...}` — `/doctor` rejects). `/setup` step 1b doctor probe now reads the per-stack invocation prefix from `examples/<stack>/gate-commands.md` (`fvm flutter` when declared; bare `flutter` otherwise). New helper `doctorInvocationFor`. New `/gate-check` probes `mcp-config-shape` (#34, ERROR for toolkit templates / ADVISORY for user `.mcp.json`) + `setup-permissions-shape` (#35, ADVISORY). Backwards-compat: existing user files untouched; drift surfaces only in probes. (STE-209)
- **STE-210 — Phase 4 archival hardening.** `/ship-milestone` Step 1 grows an `archive/` fallback (reads from `specs/plan/archive/M<N>.md` when active path is missing AND every FR row is `status: archived`; refuses with NFR-10 on mixed-status). `/implement` Phase 4 archival reorder: `git mv` → frontmatter flip at archive path → `git add` (the previous order staged the rename with un-flipped index content). New helper `archiveFRWithFlip(repoRoot, frPath, archivedAt) → archivePath` wraps the post-`git mv` flip. New `/gate-check` probe `archive-frontmatter-coherent` (#36, ERROR) asserts archived files carry `status: archived` + non-null `archived_at:`. Fixed the F11 staging-order bug shipped in this very milestone's archival flow. (STE-210)
- **STE-211 — Linear AC-token round-trip preservation.** New `formatLinearDescription` (Linear adapter, `adapters/linear/src/format_description.ts`) wraps AC prefixes in inline-code fences before push (`AC-STE-NNN.N` → `` AC-`STE-NNN`.N ``); Linear's auto-linker treats backticked tokens as literal code and skips them. New `stripLinearACFences` strips both backticks AND legacy `<issue id="...">STE-NNN</issue>.N` XML wrappers on import — targeted by the AC-prefix shape so bare issue references in prose stay auto-linked. `importFromTracker` calls the strip helper for the Linear adapter. `/spec-write`'s AC-list diff/resolve loop normalizes both sides to plain shape before comparing, eliminating spurious "remote modified" diffs. Round-trip property: `strip(format(x)) === x`. Backwards-compat: existing mangled descriptions converge on next push. (STE-211)

### Changed

- **STE-202 — Doc & workflow polish (5 mechanical edits).** `templates/CLAUDE.md.template` Workflows block lists `/simplify` in the Feature row. `specs/plan.md` (singular) references in `/implement` SKILL.md replaced with `specs/plan/<M#>.md`. `adapters/_shared/src/resolve.ts` adds `milestone` as a first-class resolver kind (`^M\d+$`), routed before tracker-ID detection; `/implement` Phase 1 step 0.b' references it directly. `templates/CLAUDE.md.template` `## Task Tracking` documents the `branch_template:` trunk-OK allowlist (`chore`, `docs`, `ci` permitted on trunk; `feat`, `fix`, `refactor`, `perf` enforce derived branch). `/setup` step 7d emits a new `docs_default_applied` capability row in the closing summary when autonomous mode applies the all-false default. (AC-STE-202.4 superseded by STE-209's AC.1/AC.2.) (STE-202)

Total test count at release: 1516 tests, 0 failures, 0 errors.

## [2.6.0] — 2026-05-04 — "Sensitivity"

Smoke #10 follow-up milestone (3 FRs from the 2026-05-04 Linear + Jira smoke runs against v2.5.0). Calibrates `/gate-check` probe #26 to respect `/spec-write`'s capability-gap declaration channel — Linear smoke runs no longer false-positive-fail on missing project milestones. Builds in stream-idle retry-with-rollback for `/smoke-test` Phase 2 prompt-bearing child spawns, turning a known Anthropic-API transient into a quiet retry. Closes the four-run-old `/simplify` no-op-gate-skip documentation gap.

### Added

- **STE-194 — `/gate-check` probe #26 advisory on capability-gap declaration.** Probe #26 (`tracker-project-milestone-attached`) now reads each FR's `## Notes` body for the word-bounded `milestone_attach_unavailable` token (the canonical capability key `/spec-write` emits per its Step 7 map). Token + null binding routes the missing-binding outcome to ADVISORY (severity = note, NOT GATE FAILED) with the canonical prose `milestone-attach skipped — capability gap declared in FR Notes (milestone_attach_unavailable)`. Mismatched bindings still hard-fail — the token only excuses absence, not divergence. Closes the smoke-driver false-positive surface where Linear-mode runs created tickets in projects with zero milestones by construction. (STE-194)
- **STE-196 — `/simplify` SKILL.md no-op carve-out section.** Adds `## When this is a no-op {#when-this-is-a-no-op}` to `/simplify`'s SKILL.md naming both preconditions (working tree clean + prior `/gate-check` returned clean) and the rationale (re-running an unchanged tree against an already-clean gate produces no signal change → save tokens). Verify step + Rules section cross-link the new heading by name. Closes the four-run-old smoke gap (#6, #7, #8, #9). (STE-196)

### Changed

- **STE-195 — `/smoke-test` stream-idle retry-with-rollback for prompt-bearing children.** `/smoke-test` Phase 2 prompt-bearing spawns (`/setup`, `/spec-write`, `/implement`) gain a documented retry-with-rollback sub-flow on the `API Error: Stream idle timeout` Anthropic-API transient. One retry after `git clean -fdq -e .claude -e .mcp.json && git checkout -- .` in the test project's cwd; double-timeout aborts via NFR-10 canonical refusal naming both attempt timestamps + the recipe. AC-STE-195.5 (manual chain validation) ships `[~]` per smoke retroactive-validation framing — non-deterministic failure mode. (STE-195)

Total test count at release: 1452 tests, 0 failures, 0 errors.

## [2.5.0] — 2026-05-02 — "Heredoc"

Smoke #9 / Jira-run-2 follow-up (7 FRs from the 2026-05-01 Linear + Jira smoke runs against v2.4.0). Retires the `/tmp/dpt-smoke-prompt-*.txt` path entirely — heredoc-on-stdin replaces the file-on-disk prompt-delivery surface and closes the cross-tracker content-swap window that triggered the Jira-run-2 corruption recovery (the fourth escalation in the stale-`/tmp` family). Hardens the smoke driver across Phase 0.5 (cleanup glob widening), Phase 1 (Linear project-name auto-disambiguation), Phase 2 (`< /dev/null` discipline for non-prompt children + heredoc partition), and pre-flight #8 (single-hit name-match KEY surfacing). Tightens `/setup`'s scaffold-deliverable boundary so restrictive driver prompts can't license skips. Adds explicit ADF-escape-tolerance tests for the Jira `pull_acs` description-body parser (new canonical pull_acs module + 9 unit cases including indented-`##` boundary).

### Added

- **STE-187 — Auto-disambiguate same-day Linear project names.** `/smoke-test` Phase 1 Linear-path now lists existing projects by name before `save_project`; on collision, appends `-v<N>` where N is the smallest unused integer ≥ 2. Deterministic, inspectable, audit-trail-friendly. Worked example: smoke #8 → `(2026-05-01)`, smoke #9 same day → `(2026-05-01-v2)`. Closes the manual `-v2` workaround surfaced by the 2026-05-01 Linear smoke. (STE-187)
- **STE-190 — Jira `pull_acs` ADF-escape tolerance tests + canonical parser module.** New `plugins/dev-process-toolkit/adapters/_shared/src/jira_pull_acs.ts` exposes `parseJiraDescriptionAcs(body) → AC[]` for the description-body path; tolerates `[x]`/`[ ]` and ADF-escaped `\[x\]`/`\[ \]` round-trip forms by design. Co-located test file ships 9 cases covering canonical, ADF-escaped, section-boundary (including indented-`##`), and absent-section variants. `adapters/jira.md` § `pull_acs` now documents the ADF round-trip artifact and the failure mode if tolerance were dropped. (STE-190)

### Changed

- **STE-185 — Heredoc-on-stdin first-class; retire `/tmp/dpt-smoke-prompt-*.txt`.** `/smoke-test` Phase 2 prompt-bearing children (`/setup`, `/spec-write`, `/implement`) now receive their prompt body via single-quoted bash heredoc on stdin; the parent no longer writes prompt files to disk. Threat-model paragraph names the linter / external-process content-swap attack surface (Jira-run-2 F1: an external linter swapped a Jira-flavored prompt with a stale Linear-flavored stub mid-run, causing silent cross-tracker corruption); heredoc closes the window. Phase 0.5 `rm -f /tmp/dpt-smoke-prompt-*.txt` is retained as defense-in-depth against pre-STE-185 driver versions during transition; expected to be a no-op on post-STE-185 runs. (STE-185)
- **STE-186 — Phase 0.5 cleanup glob widens to `/tmp/dpt-smoke-mcp-config-*.json`.** Single regex covers both `linear` and `jira` variants. Audit-trail invariant explicitly documented: the findings file (`/tmp/dpt-smoke-findings-<date>-<tracker>.md`) and the approval record (`/tmp/dpt-smoke-<date>-<tracker>-approval.txt`) stay across runs and are never widened into the cleanup set. (STE-186)
- **STE-188 — `< /dev/null` for non-prompt Phase 2 child spawns.** `/spec-review`, `/simplify`, and `/gate-check` snippets pipe `< /dev/null` immediately before the log redirect to silence `claude -p`'s 3-second auto-stdin-detect wait. Partition prose explains the discipline: heredoc-on-stdin for prompt-bearing children (STE-185), `< /dev/null` for non-prompt-bearing children (this FR). End state: every Phase 2 spawn has explicit stdin handling. (STE-188)
- **STE-189 — `/setup` scaffold-deliverable inventory + restrictive-prompt rule.** Step 8 now names the six artifact classes `/setup` produces (`CLAUDE.md`, `.claude/settings.json`, `.mcp.json`, `specs/{requirements,technical-spec,testing-spec}.md`, `specs/plan/M1.md` + `.gitkeep` stubs, `src/.placeholder.test.ts` on Bun) with explicit "/setup deliverable, emitted unconditionally" labels. Restrictive driver phrasing ("only /setup completes here", "do not run /spec-write", "minimal mode") constrains downstream skills, not /setup's own deliverables — codified to prevent the LLM-misread that caused Jira-run-2 F2. (STE-189)
- **STE-191 — Pre-flight #8 single-hit name-match KEY surfacing.** When `mcp__atlassian__getVisibleJiraProjects(searchString=<X>)` returns exactly one entry whose `name` matched but `key` did NOT (the unambiguous "operator passed display name instead of KEY" case), the refusal now names the matching Space's KEY and tells the operator exactly which `--jira-project <KEY>` to retry with. Empty / multi-hit responses keep the generic refusal — surfacing one KEY out of zero or N would mislead. The defensive gate stays; only the message sharpens. (STE-191)

Total test count at release: 1447 tests, 0 failures, 0 errors.

## [2.4.0] — 2026-05-01 — "Janitor"

Smoke-findings cleanup milestone (5 FRs from the 2026-05-01 Linear + Jira smoke runs against v2.3.0). Closes the `??` toolkit-files trap on the canonical `/setup → /spec-write → /implement → /gate-check` chain, adds a probe #14 carve-out for the legitimate post-single-FR "milestone ready to close" state, documents the `/implement <FR-id>` vs `M<N>` Phase-5 divergence with a new doc-existence probe, sharpens `/spec-write` filename-policy-override prose for the no-user-override path, and drops the misleading `(v0.1.0)` suffix from `/setup`'s bootstrap commit subject (replaced by a `Toolkit:` body footer).

### Added

- **STE-179 — `/spec-write` commits its `specs/` outputs (Step 7a).** New Step 7a stages every file written under `specs/` and produces one commit per `/spec-write` invocation: `chore(specs): write FR <tracker-id>` for new-FR runs, `docs(specs): edit cross-cutting specs` otherwise. Auto / `-p` mode default-applies `y` and emits a `spec_write_commit_default_applied` row in the Step 7 summary; `n` decline leaves files staged with a `spec_write_commit_declined` advisory. Probe #22 renamed `setup-bootstrap-committed` → `toolkit-bootstrap-committed`; scan-set widened from `CLAUDE.md` only to `CLAUDE.md` + `.claude/settings.json` + `.mcp.json` + every active file under `specs/` (archive excluded). (STE-179)
- **STE-180 — `/gate-check` probe #14 fully-checked-single-FR carve-out.** Widens STE-151's carve-out: when the single-FR `/implement <FR-id>` run completes the milestone's last unchecked task (plan has zero `[ ]` lines, FR file still `status: active`, ticket Done), probe #14 now passes with an advisory `M<N> plan fully checked but not archived — run /spec-archive M<N> or /implement M<N> to close` rather than reporting drift. New `fullyCheckedSingleFrExempt` predicate added to `active_ticket_drift_predicate.ts` alongside the existing `singleFrCleanExempt`. M23-class drift detection (Phase 1 step 0.c skipped, wrong assignee, malformed-plan boundary `total = 0`) preserved unchanged. (STE-180)
- **STE-181 — `/implement` SKILL.md `## Invocation forms` section.** New section after the lede with a side-by-side phase-comparison table showing the `<FR-id>` vs `M<N>` divergence at Phase 5 (`silent-skip` vs `runs it`); names canonical use cases and cross-references STE-180's advisory. `/spec-write` Step 7 closing-summary `Next:` line tightens — new-FR runs recommend the FR-id form, cross-cutting-only runs recommend `M<N>`. Smoke-driver SKILL.md gains a post-Phase-4 advisory clarifying the single-FR end state. New conformance probe `implement-invocation-grammar-doc` (gate-check #31) enforces the documentation shape: heading present + table ≥6 rows + Phase-5 row carries both `silent-skip` and `runs it` literals. Vacuous on projects that don't ship the toolkit's own SKILL.md. (STE-181)
- **STE-183 — `setup-bootstrap-commit-subject` probe (gate-check #30).** Scans the most recent `chore: bootstrap dev-process-toolkit*` commit and asserts the subject is exactly `chore: bootstrap dev-process-toolkit` (no parenthesized version suffix), AND the body either has no `Toolkit:` line or carries exactly one `^Toolkit: dev-process-toolkit v\d+\.\d+\.\d+$` line. Backwards-compat carve-out: commits authored before 2026-05-01T00:00:00Z pass vacuously (covers downstream repos whose bootstrap commit predates this FR). Vacuous on non-git repos and when no matching commit exists. (STE-183)

### Changed

- **STE-182 — `/spec-write` `filename_policy_override` row renders conditionally.** Static plain-language map row collapses two variants: `(a) no user override: FR filename derived from tracker policy (Provider.filenameFor) → <filename> (no user override)` for the common pre-baked-stub path, `(b) user override: ... → <filename> (overrode user-proposed: <user-name>)` when the user typed an explicit alternative filename. The pre-fix prose `the user-proposed name was overridden by the adapter convention` read as a false-positive on every run; the conditional preserves the unconditional-emit rule (row still fires on every tracker-mode FR write/import) and the `mode: none` exemption verbatim. Annotation blockquote below the row documents which variant fires when. (STE-182)
- **STE-183 — `/setup` bootstrap commit subject + `Toolkit:` footer.** Subject changes from `chore: bootstrap dev-process-toolkit (v0.1.0)` to `chore: bootstrap dev-process-toolkit` — the `(v0.1.0)` referenced the project's `bun init` default, not the toolkit version. New `Toolkit: dev-process-toolkit v<plugin-version>` body footer appended after `Refs:` carries the actual toolkit version read from `plugins/dev-process-toolkit/.claude-plugin/plugin.json`. Read is fault-tolerant: missing/corrupt `plugin.json` → footer absent (no malformed `v<unknown>` line) + Step 7 advisory under `setup_toolkit_version_unreadable`. Bootstrap commit's load-bearing role takes priority over the audit footer. (STE-183)

Total test count at release: 1438 tests, 0 failures, 0 errors.

## [2.3.0] — 2026-05-01 — "Socratic"

Single-FR milestone tightening `/setup`'s prompt sequencing to match the one-question-at-a-time discipline `/brainstorm` and `/spec-write` already enforce. Extracts the rule into a canonical `docs/patterns.md § Pattern 26` so future skills inherit by reference.

### Changed

- **STE-177 — `/setup` Socratic prompt sequencing + shared `docs/patterns.md` rule.** Step 7d's lede no longer reads "Three yes/no prompts in this exact order" (LLM read this as "ask the trio in one turn"); rewritten to "Ask one at a time, in this order — wait for each answer before asking the next." New top-level Rules bullet names steps 7b/7c/7d/7e and forbids bundling. New `## Pattern 26: Socratic Prompting {#pattern-socratic-prompting}` in `docs/patterns.md` extracts `/brainstorm`'s rationalization-prevention table as the canonical cross-skill rule; `/setup`, `/spec-write`, and `/brainstorm` reference it by anchor. Audit of remaining prompt-bearing skills (`/implement`, `/ship-milestone`, `/gate-check`, `/docs`) confirms single-question-by-construction; no SKILL edits needed there. (STE-177)

Total test count at release: 1358 tests, 0 failures, 0 errors.

## [2.2.0] — 2026-05-01 — "Polish"

Smoke #6 (Jira) + smoke #7 (Linear) follow-up. Six FRs harden the `/implement` Stage D archive flow, sharpen `/spec-review`'s drift signaling, document conditional behaviors that prior smoke runs flagged as undocumented, and extend the `/smoke-test` driver with scratch reset, by-key team probe, `--reset`, ghost detector, and Jira comment-path coverage.

### Added

- **STE-172 — `/spec-review` live-spec drift refresh hint.** New `formatDriftHint(count)` helper in `adapters/_shared/src/spec_review_drift_hint.ts` owns the canonical line shape; SKILL.md emits `Live-spec refresh suggested — N drift(s) found in cross-cutting specs; consider rerunning /spec-write before next /implement.` after the verdict when `drift_count >= 2`. Threshold (`>= 2` not `> 0`) suppresses single-line cosmetic drifts during normal `/implement` churn so operators don't learn to ignore the hint. (STE-172)
- **STE-176 — `/smoke-test` coverage extension.** Optional Jira-only pre-flight #9 JQLs `project = <KEY> AND labels = "dpt-smoke" AND status != "Done"` and warns when ghost-cluster count exceeds threshold (default 5); Linear path skips. New Phase 2 stand-alone `mcp__atlassian__addCommentToJiraIssue` probe closes AC-STE-154.9 AC 6 coverage gap (chosen over side-effect-of-`/implement` to validate the MCP tool independent of narration policy). Runs-table annotation contract records `comment exercised` on post-STE-176 Jira runs. (STE-176)

### Changed

- **STE-171 — `/implement` Stage D archive hardening.** Three holes in the canonical archive flow closed: `appendTraceabilityRow(repoRoot, frId, acNumbers, implFiles, testFiles)` writes one idempotent row per archived FR to `specs/requirements.md` § 6; `isFRUntrackedInPorcelain` + `git add` before `git mv` preserves rename history under `git log --follow`; `cleanupPlanVerifyLines` gains a filesystem fallback (same regex shape as gate-check probe #28) so missing-path verify lines flip even when the LLM forgets `deletedFiles[]`. (STE-171)
- **STE-173 — `/setup` SKILL.md commit-msg hook prose.** Step 6b now states the install is best-effort under non-interactive runs (model-layer block on `.git/hooks/` writes is expected under `bypassPermissions` and logged in `## /setup audit` rather than failing the run) and names the manual fallback (`cp plugins/dev-process-toolkit/templates/git-hooks/commit-msg.sh .git/hooks/commit-msg && chmod +x .git/hooks/commit-msg`). (STE-173)
- **STE-174 — `/simplify` SKILL.md no-op gate-skip prose.** Verify step now documents the conditional: when no refactors are warranted, the gate re-run is skipped — re-running an unchanged tree against a clean gate is wasted tokens; the operator consults the prior `/implement` or `/gate-check` log for the active gate stamp. (STE-174)
- **STE-175 — `/smoke-test` driver hardening.** Phase 0.5 unconditionally `rm -f /tmp/dpt-smoke-prompt-*.txt /tmp/dpt-smoke-<tracker>-*.log` after operator approval (preserving findings + approval files). Pre-flight #5 probes Linear team by `key` first (`get_team` / `list_teams` filtered on `team.key == "<KEY>"`) with name-prefix `query=` only as fallback. New `--reset` flag wires pre-flight #2's existing-dir refusal into an auto `rm -rf ../dpt-test-project-<tracker>`; surfaced in the Phase 0 contract as `RESET: existing ../dpt-test-project-<tracker> will be deleted before run.`. Default behavior unchanged. (STE-175)

Total test count at release: 1358 tests, 0 failures, 0 errors.

## [2.1.0] — 2026-04-30 — "Portable"

End-user portability for `/ship-milestone`, `/gate-check`, and `/implement`. Three audit-driven FRs that decouple the plugin from its own toolkit-internal layout so it can run cleanly inside any host project.

### Added

- **STE-167 — `/ship-milestone` portability via `## Release Files` block.** The release-bump driver moves from a hard-coded four-file checklist to a YAML block in the host's `CLAUDE.md`. New `release_config` module parses the block and bumps each entry by `kind` — `json` / `toml` / `yaml` / `changelog` / `regex`. Per-stack defaults under `examples/{typescript-node,flutter-dart,python,plugin}/release.yml` seed new projects through `/setup`. The toolkit dogfoods the contract via its own block. (STE-167)

### Changed

- **STE-168 — `/gate-check` probe portability.** Probes #9b (`.claude-plugin/plugin.json` version match) and #10 (toolkit `CLAUDE.md.template` grep) wrap their toolkit-internal paths in existence guards. Absent path emits an `n/a` row with a "probe skipped" reason instead of crashing the gate in end-user projects; toolkit-self-runs continue to gate unchanged. (STE-168)
- **STE-169 — `/implement` chain-failure error message.** The chain-failure remedy line no longer points at `plugins/dev-process-toolkit/.claude-plugin/plugin.json`; it now directs the operator to `claude /plugin list`, a host-layout-agnostic check. (STE-169)

Total test count at release: 1289 tests, 0 failures, 0 errors.

## [2.0.0] — 2026-04-30 — "Threshold"

Major-version line bump. **No new FRs ship in this release** — v2.0.0 is a deliberate cut over the cumulative post-M36 era, marking the point at which the plugin-facing API stabilizes under SemVer compatibility going forward.

The 2.x line declares the following surfaces stable:

- **Skill set + slash-command surface** — every command exposed under `/dev-process-toolkit:*` is now under MAJOR-bump compatibility. Renames or removals require 2.x → 3.x.
- **`CLAUDE.md` `## Task Tracking` schema** — the `mode:` / `mcp_server:` / `jira_ac_field:` keys + the `### Linear` / `### Jira` sub-section shape (closed set in `task_tracking_canonical_keys.ts`).
- **FR-frontmatter bimodal-identity contract** — `mode: none` carries `id:`; tracker mode carries the compact `tracker: { <mode>: <tracker-id> }` block. The verbose `{ key, id, url }` form is rejected.
- **Adapter contract** — Linear + Jira adapter signatures (`upsertTicketMetadata`, `pullAcs`, `pushAcToggle`, `transitionStatus`, `mintIdentity`) under their current parameter shapes; the `UpsertMetadataInput.labels?: string[]` widening from M44 (v1.44.0) is now part of the canonical contract.

The cumulative span 2.0.0 acknowledges (without re-listing per FR — entries below carry the per-release detail):

- **M36 (v1.37.0) — Conventional Commits adoption.** First canonical CC commit; `commit-msg` hook hard-blocks non-conforming subjects with no grace period.
- **M43 (v1.43.0) — Jira live-MCP conformance.** Adapter spec aligned with live Atlassian Rovo MCP; seven F1–F7 corrections in one FR (snake_case → camelCase tool names, `transition_status` `statusCategory.key` fallback, `description` sentinel for `jira_ac_field`, `Task` default issue type, manual Space pre-creation prerequisite, no `deleteJiraIssue` available).
- **M44 (v1.44.0) — `/smoke-test --tracker jira` branch.** Tier 5 dogfood driver covers both Linear and Jira modes; Atlassian Rovo MCP entry pre-baked; `dpt-smoke` label end-to-end via `UpsertMetadataInput.labels` widening.
- **M45 (v1.45.0) — Idempotency hardening + smoke polish.** Gateway-Timeout retry path widens the JQL idempotency window with `1s + 2s + 4s` backoff before any fresh create; `tracker_idempotency_uncertain` warning row when ambiguous.
- **M46 (v1.46.0) — Per-tracker artifact isolation + No-claim-on-create.** Concurrent two-terminal smoke runs (one Linear, one Jira) without filesystem collision; `/spec-write` invariant: freshly-created tracker tickets land in default state, claim deferred to `/implement` Phase 1.
- **M47 (v1.47.0) — Skill-prose hygiene.** ~280 toolkit-internal `STE-<N>` / `AC-STE-<N>.<M>` cross-references scrubbed from `plugins/dev-process-toolkit/{skills,docs,adapters}/*.md`; provenance moved to FR files + commit history.

### Breaking changes

None at the source level. The 2.x line is the **first SemVer-compatible commitment** for the plugin-facing surface — pre-2.0 the plugin had no users (per project convention; see `project_no_users_yet.md`), and back-compat shims were considered dead weight. Going forward, the surfaces named above are under MAJOR-bump compatibility.

### Migration notes

Pre-2.0 installs do not exist (no marketplace consumers). For internal repos that vendored plugin contents directly: no behavior change in this bump — files are byte-identical to v1.47.0 except for the version string in `plugin.json` and `marketplace.json`. No CLAUDE.md edits required, no FR migration required, no test changes.

Test count at release: 437 tests, 0 failures, 0 errors (unchanged from v1.47.0).

## [1.47.0] — 2026-04-30 — "Plain"

M47 ships a single prose-only FR: a project-wide scrub of toolkit-internal tracker-ID cross-references from active skill prose, operator-facing docs, and adapter operator-facing sections. **STE-161 (low)** removes ~280 inline `STE-<N>` and `AC-STE-<N>.<M>` references across `plugins/dev-process-toolkit/skills/*/SKILL.md` (~189), `plugins/dev-process-toolkit/docs/*.md` (~141), and the operator-facing prose in `adapters/{linear,jira}.md` (~4) — replacing each with plain-language rule names (e.g., `STE-117 workspace binding` → `workspace-binding rule`, `AC-STE-110.4 flip` → "the prior warn-only severity flipped to error"). The downstream-operator argument dominates the rewrite: this plugin is installed in projects that bind to their own tracker (or none), so a Linear-workspace-internal `STE-117` is meaningless jargon to anyone outside our org; provenance for each rule lives in the FR file + commit history, not inline in the skill the LLM reads at runtime. Placeholder forms (`<tracker-id>`, `STE-<N>`, `AC-<tracker-id>.<N>`) are preserved as template markers; adapter-internal helper code (`adapters/_shared/src/*.ts` test names, internal capability keys) is untouched. Verified by `grep -rE 'STE-[0-9]+|AC-STE-[0-9]+' plugins/dev-process-toolkit/{skills/*/SKILL.md,docs/*.md,templates/spec-templates/*.template,adapters/*.md}` returning zero matches across the in-scope tree (excluding placeholder markers). The convention is now one-way: future skill-prose edits in any milestone should not reintroduce inline tracker-ID refs; a `/gate-check` probe enforcing this rule is a possible follow-up FR. Operator-deferred AC-STE-161.6 — post-scrub `/smoke-test` ships `[~]`; M48 carries the retroactive validation. Minor bump — skill-prose changes only; no plugin-facing API change. Test count: 437 → 437 (+0; the 8 skip remain skip).

### Changed

- **STE-161 — Skill-prose hygiene: scrub toolkit-meta tracker-ID refs.** Removes every `STE-<N>` / `AC-STE-<N>.<M>` cross-reference from `plugins/dev-process-toolkit/skills/*/SKILL.md` (~189 refs across 12 skills), `plugins/dev-process-toolkit/docs/*.md` (~141 across 17 reference docs), and the operator-facing prose in `plugins/dev-process-toolkit/adapters/{linear,jira}.md` (~4 refs in rule-statement subsections). Each ref is either dropped (parenthetical attribution) or rewritten to plain language naming the rule by description. Placeholder forms (`<tracker-id>`, `STE-<N>`, `AC-<tracker-id>.<N>`) preserved as template markers; adapter-internal helper code untouched per the FR's out-of-scope list (`adapters/_shared/src/*` test names + capability keys remain useful internal traceability). The scrub creates a one-way convention — future skill-prose edits must not reintroduce inline tracker-ID refs. (STE-161)

Total test count at release: 437 tests, 0 failures, 0 errors.

## [1.46.0] — 2026-04-30 — "Tandem"

M46 ships per-tracker artifact isolation in the project-local `/smoke-test` driver and a "No claim on create" invariant in `/spec-write`. Two FRs in Phase A, both prose-only — no plugin-facing API change. **STE-159 (low)** rewrites every per-run `/smoke-test` artifact to a `<tracker>`-keyed path so two terminals — one Linear, one Jira — can run concurrently in tandem without filesystem collision: test-project basename becomes `../dpt-test-project-{linear,jira}`, every `/tmp/dpt-smoke-*` artifact carries a tracker suffix (findings, per-skill logs, MCP config, approval record). Pre-flight #6's basename check is now a closed two-element allow-list (`{dpt-test-project-linear, dpt-test-project-jira}`); the reference-implementation snippet uses a `case` membership statement so the bare basename, garbage suffixes, and case-mismatched forms all refuse with NFR-10 canonical shape — three new negative cases (`dpt-test-project`, `dpt-test-project-foo`, `dpt-test-project-LINEAR`) join the existing six-case adversarial probe (verified original 2026-04-27 + M46 expansion). A new "Operator-driven parallelism" subsection codifies the two-terminal tandem run: no combined-mode flag, no parent-side fan-out, no merged findings, expected wall-clock win below 2× (~70% of theoretical, ~11–14 min vs. ~10 min solo) because both children bill the same Anthropic key concurrently. The threat-model section is rewritten to the two-basename framing — "scoped to two well-known throwaway directories, one per tracker" — and pre-flight #6 enforces basename membership. **STE-160 (low)** inserts the "No claim on create" invariant in `plugins/dev-process-toolkit/skills/spec-write/SKILL.md` § 0b step 4, immediately before the workspace-binding paragraph: freshly-created tracker tickets MUST land in the tracker's default state (Linear: `Backlog` unassigned; Jira: project start state); `/spec-write` writes the spec, it does not start the work — the claim (Backlog → In Progress + assign me) is `/implement` Phase 1's job. The invariant names both Linear (`save_issue.state` / `assignee`) and Jira (`transitionJiraIssue`) failure modes by canonical MCP-tool name. Origin: an LLM operator running `/spec-write` for STE-159 itself extrapolated from the implement-side claim rule and pre-transitioned the ticket to `In Progress` — caught and reverted manually; this FR documents the fix at the plugin level so the regression cannot recur on the next tracker-mode `/spec-write`. Operator-deferred AC-STE-159.6 (tandem-run smoke) and AC-STE-160.3 (default-state inspection smoke) ship `[~]` — pending an M47 amendment to carry retroactive-validation framing for these two ACs (M47 will roll the smoke gate forward into smoke #8). Minor bump — skill-prose changes only. Test count: 1240 → 1240 (+0).

### Added

- **STE-159 — `/smoke-test` per-tracker artifact isolation + operator-driven parallelism subsection.** `.claude/skills/smoke-test/SKILL.md` rewrites every per-run artifact to a `<tracker>`-keyed path so two terminals (one Linear, one Jira) can run concurrently without filesystem collision. Test-project basename: `../dpt-test-project-{linear,jira}`. `/tmp/dpt-smoke-*` artifacts: findings = `/tmp/dpt-smoke-findings-<date>-<tracker>.md`, per-skill logs = `/tmp/dpt-smoke-<tracker>-<skill>.log`, MCP config = `/tmp/dpt-smoke-mcp-config-<tracker>.json`, approval record = `/tmp/dpt-smoke-<date>-<tracker>-approval.txt`. Pre-flight #2 keys on the per-tracker basename (a Linear run does not refuse just because a concurrent Jira run owns the Jira basename). Pre-flight #6's basename check is now a closed two-element allow-list `{dpt-test-project-linear, dpt-test-project-jira}` enforced via `case` membership; reference-impl snippet updated; the verification comment cites the M46 expansion (canonical-good split into two valid forms; three new negative cases — bare basename, garbage suffix, case-mismatch — added on top of the existing six-case adversarial probe). New "Operator-driven parallelism" subsection (after "When to use") names the supported tandem mode, the rate-limit caveat (~70% of theoretical 2× wall-clock win, ~11–14 min total for tandem vs. ~10 min solo, single Anthropic key), the no-merged-findings invariant (no combined-mode flag, no parent-side fan-out — each terminal owns its own findings, log, and teardown checklist), and the failure-isolation guarantee (a hang in one terminal does not stall the other). Phase 0 contract block, Phase 1 setup print line, Phase 2 child invocation flags (`cwd`, `--mcp-config`, log file), Phase 3 findings template, Phase 4 verify-on-disk paths, Phase 5 Linear + Jira teardown checklists, and the Output section all reflect the renamed paths. Threat-model section rewritten to the two-basename framing: "scoped to two well-known throwaway directories, one per tracker"; the bare `dpt-test-project` basename is intentionally dropped (no back-compat scaffolding — project has no users; smoke-test is project-local). Operator-deferred AC-STE-159.6 — tandem clean-run smoke shipped `[~]`; rolls forward into M47's smoke #8. (STE-159)
- **STE-160 — `/spec-write` "No claim on create" invariant.** `plugins/dev-process-toolkit/skills/spec-write/SKILL.md` § 0b step 4 inserts an explicit "No claim on create" invariant paragraph immediately before the workspace-binding paragraph: freshly-created tracker tickets MUST land in the tracker's default state (Linear: `Backlog` unassigned; Jira: the project's start state); do NOT pass `state` / `assignee` (Linear `save_issue`) or pre-transition (Jira `transitionJiraIssue`) on the create call. The invariant prose names both adapters' canonical MCP-tool semantics by name so the rule is unambiguous regardless of which adapter the operator's project binds to. Cites the rationale (a ticket sitting in `In Progress` before any code work begins misrepresents board state and trips downstream `/gate-check` active-side drift probes that expect `In Progress` to mean active development) and the claim-handoff site (`/implement` Phase 1, not `/spec-write`). Origin: an LLM operator running `/spec-write` for STE-159 itself extrapolated from the implement-side claim rule and pre-transitioned the freshly-created Linear ticket to `In Progress` + assigned; the user caught the regression on the spot, reverted manually, and asked for a plugin-level fix instead of a memory-only fix. Plugin > memory for facts that travel to all downstream operators. Operator-deferred AC-STE-160.3 — `/smoke-test` confirms the contract end-to-end; rolls forward into M47's smoke #8 alongside AC-STE-159.6. (STE-160)

Total test count at release: 1240 tests, 0 failures, 0 errors.

## [1.45.0] — 2026-04-30 — "Backoff"

M45 closes the smoke #6 + #7 follow-up FRs that the M44 risk table routed via the `M44-followup` Linear label. Two FRs ship in one bundled atomic commit. **STE-157 (medium)** hardens `/spec-write`'s tracker-mode `upsertTicketMetadata(null, ...)` retry path against the orphan-duplicate failure mode that smoke #6 finding F6 surfaced (the create call returned a Gateway-Timeout while the server-side write had landed; the single-shot JQL idempotency probe missed the eventual-consistency window; the retry created an orphan-stub second ticket). The retry path now widens the idempotency window with three backoff probes — `1s + 2s + 4s` — before any fresh create fires; persistent miss after backoff surfaces a `tracker_idempotency_uncertain` warning row in /spec-write Step 7 so the operator manually verifies before downstream skills bind to the new id. `adapters/jira.md` § `upsert_ticket_metadata` documents the full schedule + fallback table; `adapters/linear.md` carries the symmetric one-line note (Linear's `save_issue` has the same Gateway-Timeout class of failure mode, even though smoke #6 surfaced the defect on Jira only). **STE-158 (low / bundle)** rolls up four smoke-side cosmetic / operator-UX polish items: (F1 Linear) /spec-write Step 7 prose explicitly fires in `claude -p` non-interactive runs even when no questions were asked (smoke #7 1-byte-stdout regression); (F1 Jira) /implement Phase 4 + /spec-archive single-FR + `docs/implement-reference.md` § Milestone Archival spec full ISO-8601 `archived_at` (date+time+Z, never date-only `T00:00:00Z` — pedantic prose so the LLM-rendered timestamp can't drift back to midnight UTC); (F2 Jira) /gate-check post-archive conformance-probes summary line uses canonical `[N active, M vacuous]` shape — operator-parseable, distinguishes active probes from FR-traversal probes that early-returned because no active FRs remained post-archive; (F5 Jira) /spec-write tracker mode unconditionally surfaces a `filename_policy_override` row regardless of whether the user proposed an alternative filename (mode: none is exempt — short-ULID is local-mint, never policy-overridden). Four new doc-conformance probe files (`spec-write-jira-retry-idempotency.test.ts`, `implement-archived-at-precision.test.ts`, `gate-check-post-archive-counts.test.ts`, `spec-write-step7-tracker-id-rendering.test.ts`) plus AC-STE-158.1 lock added to the existing `spec-write-final-summary.test.ts`. Shared `specWriteStep7Map` helper hoisted to `tests/_skill-md.ts` so the two consumers don't drift. Operator-deferred AC-STE-157.5 / AC-STE-158.5 — `/smoke-test --tracker jira --jira-project DST` smoke #8 re-runs against the post-fix tree before /ship-milestone M45 closes; same operator-deferred-smoke pattern as M44. Minor bump — skill-prose changes + new test fixtures; no plugin-facing API change. Test count: 1217 → 1240 (+23).

### Added

- **STE-157 — /spec-write idempotency hardening on Gateway-Timeout retry.** `skills/spec-write/SKILL.md` § 0b step 4 adds the canonical backoff retry contract for tracker-mode `upsertTicketMetadata(null, ...)`: on a network-error response (Gateway-Timeout / 504 / connection reset / equivalent), the retry path runs the JQL idempotency probe with three backoff attempts (`1s + 2s + 4s`) before falling through to a fresh create. The existing single-shot probe stays as the fast path (no extra latency on the success path). If any backoff attempt finds the original write, no duplicate create is issued. If all three backoff probes still miss, fall through to a fresh create AND surface a `tracker_idempotency_uncertain` warning row in /spec-write Step 7. New static map row added to the Step 7 plain-language table: `tracker_idempotency_uncertain` ⇒ `idempotency probe still ambiguous after backoff retry — possible duplicate ticket; operator should manually verify before downstream skills bind to the new id`. `adapters/jira.md` § `upsert_ticket_metadata` carries the full retry-with-backoff schedule table (one row per attempt with the wait time and JQL search action) + the still-ambiguous fallback (warning row) + the out-of-scope note (Atlassian Rovo MCP does not currently expose idempotency-key headers; revisit if a future MCP version surfaces them). `adapters/linear.md` § `upsert_ticket_metadata` carries the one-line symmetric note that Linear's `save_issue` shares the same Gateway-Timeout class of failure mode. New test file `tests/spec-write-jira-retry-idempotency.test.ts` (10 doc-conformance asserts) locks the prose contracts: spec-write step 4 names the schedule + JQL probe + Gateway-Timeout trigger + single-shot fast path + still-ambiguous fallback; Step 7 plain-language map carries the canonical key + operator-actionable rendered prose; jira.md upsert section names schedule + 3-attempt count + fallback key; linear.md upsert section names Gateway-Timeout failure mode + backoff. Operator-deferred AC-STE-157.5 — smoke #8 re-run against the post-fix tree gates /ship-milestone (run window check: only the FR's own canonical issue plus pre-existing orphans in the run window). Closes smoke #6 finding F6. (STE-157)

### Changed

- **STE-158 — Smoke #6+#7 minor polish bundle (-p stdout, archived_at precision, gate-check probe-count, filename-override).** Four prose-only fixes bundled into one FR per the M44 risk-table policy. **F1 (Linear) — /spec-write Step 7 fires in claude -p runs.** `skills/spec-write/SKILL.md` Step 7 adds the "Non-interactive / `-p` mode firing rule" paragraph explicitly mandating that the closing summary block emit even when no questions were asked (the smoke #7 regression: -p mode produced 1-byte stdout because the LLM short-circuited Step 7 on the silent path). The existing `>=100 byte` floor is the regression signal that the summary fired at all. **F1 (Jira) — full ISO-8601 archived_at across the archival path.** `skills/implement/SKILL.md` § Milestone Archival, `skills/spec-archive/SKILL.md` single-FR archive, and `docs/implement-reference.md` § Phase 4 Milestone Archival each spec the canonical timestamp shape pedantically: full ISO-8601 with date + time + Z (e.g., `2026-04-30T17:23:11Z`), never date-only with zeroed time (`2026-04-30T00:00:00Z` is the regression shape). The render-via call is now explicit: `date -u +%Y-%m-%dT%H:%M:%SZ`, never the shorter `date +%Y-%m-%d` form (which rounds to midnight UTC — the smoke #6 finding F1 root cause). **F2 (Jira) — /gate-check post-archive summary line.** `skills/gate-check/SKILL.md` § Conformance-probes summary line defines the canonical roll-up shape `conformance-probes pass: <N>/<N> [<active> active, <vacuous> vacuous]` and explains what counts as a vacuous probe post-archive (FR-traversal probes that early-return when no active FRs remain — probes #1 / #2 / #7 / #8 / #14 / #15 / #25 / #26 / #27). The bracketed shape is operator-parseable; the previous `(most vacuous post-archive)` parenthetical was soft. **F5 (Jira) — /spec-write filename_policy_override row.** `skills/spec-write/SKILL.md` Step 7 plain-language map gains a new key: `filename_policy_override` ⇒ `FR filename derived from tracker policy (Provider.filenameFor) — the user-proposed name was overridden by the adapter convention`. Tracker-mode runs surface the row unconditionally on every successful FR write or import, regardless of whether the user proposed an alternative filename. `mode: none` is exempt — short-ULID stems are local-mint via `Provider.mintId()`, never policy-overridden. Three new test files (`tests/implement-archived-at-precision.test.ts`, `tests/gate-check-post-archive-counts.test.ts`, `tests/spec-write-step7-tracker-id-rendering.test.ts`) cover the three codifiable F1/Jira / F2 / F5 fixes; AC-STE-158.1 (-p firing rule) is locked by extension to `tests/spec-write-final-summary.test.ts`. Shared `specWriteStep7Map(body)` helper extracted to `tests/_skill-md.ts` so the two consumers (`spec-write-jira-retry-idempotency.test.ts` + `spec-write-step7-tracker-id-rendering.test.ts`) don't drift. Operator-deferred AC-STE-158.5 — same smoke #8 gate as STE-157.5. Closes smoke #6 findings F1 / F2 / F5 + smoke #7 finding F1. (STE-158)

Total test count at release: 1240 tests, 0 failures, 0 errors.

## [1.44.0] — 2026-04-30 — "Tripwire"

M44 lands one driver-side `.claude/skills/smoke-test/SKILL.md` extension. STE-155 adds a `--tracker linear|jira` flag and a `--jira-project <KEY>` argument to `/smoke-test` so the dogfood driver this repo uses for Tier 5 conformance covers both adapter modes — Linear (default, `runs #1–#4 + #7`) and Jira (`runs #5 manual + #6 first automated`). Two new pre-flights gate the Jira path: #7 probes `mcp__atlassian__atlassianUserInfo` for an OAuth-bound principal, #8 probes `mcp__atlassian__getVisibleJiraProjects(searchString=KEY)` for the configured Space; both refuse with NFR-10 canonical shape on miss. Phase 1 step 4 + 6 + Phase 5 teardown each carry parallel sub-branches: Linear path is unchanged byte-for-byte (back-compat regression run #7 verified); Jira path writes the Atlassian Rovo MCP entry to `.mcp.json`, pre-bakes `### Jira` workspace binding (`project: <flag>` + `default_labels: [dpt-smoke]` + `jira_ac_field: description` zero-config sentinel), and tears down via `JQL: project = <KEY> AND labels = "dpt-smoke" AND created >= "<run-start>"` + `mcp__atlassian__transitionJiraIssue` to Done (Atlassian MCP exposes no `deleteJiraProject` / `deleteJiraIssue`, so the Space is reused across runs and only run-window labeled items get closed). The Phase 0 approval contract now branches per `--tracker` to render the correct "Real <tracker> writes will occur" line. Wiring the `dpt-smoke` label end-to-end required widening `UpsertMetadataInput` with `labels?: string[]`; `/spec-write` step 4 forwards it from `readWorkspaceBinding(...)` for both adapters (Linear → `save_issue.labels`; Jira → `createJiraIssue.additional_fields.labels`); update path is no-op (label mutations require explicit operator intent). Smoke #6 against the verified-good DST Space provided **retroactive validation for M43's AC-STE-154.9 steps 2–6** (pull, edit, transition, search, comment) — the operator-deferral pinned at v1.43.0 ship is now closed. Findings file at `/tmp/dpt-smoke-findings-2026-04-29-jira.md` (smoke #6) + `/tmp/dpt-smoke-findings-2026-04-29.md` (smoke #7 regression). One medium finding (F6 in smoke #6) — `/spec-write` left an orphan duplicate (DST-3) after a Gateway-Timeout retry where the JQL idempotency guard missed eventual-consistency lag — routes to a fresh post-ship FR labeled `M44-followup` per the milestone's risk table; does not block M44 ship (M43 cannot be re-opened). Minor bump — driver-side extension only; no plugin-facing API change beyond the `UpsertMetadataInput.labels` widening which is structurally back-compat. Test count: 1215 → 1217 (+2).

### Added

- **STE-155 — `/smoke-test --tracker jira` branch + Tier 5 automation hooks.** Adds `--tracker linear|jira` (default `linear` for back-compat) and `--jira-project <KEY>` to `.claude/skills/smoke-test/SKILL.md`. Pre-flight #7 probes the Atlassian MCP via `atlassianUserInfo`; pre-flight #8 probes Space visibility via `getVisibleJiraProjects`; both refuse with NFR-10 canonical shape on miss. Phase 1 step 4 (workspace setup) + step 6 (sensitive-file pre-creation + CLAUDE.md `### Jira` block) + Phase 5 (teardown) each carry parallel sub-branches keyed on `--tracker`. The Jira path emits the Atlassian Rovo MCP entry `{"type": "http", "url": "https://mcp.atlassian.com/v1/mcp/authv2"}` to `.mcp.json` and pre-bakes `### Jira` with `project: <flag>` + `default_labels: [dpt-smoke]` + `jira_ac_field: description` so the `/setup` child takes the idempotent-merge branch and the Jira adapter forwards the label into every `createJiraIssue.additional_fields.labels` call. Phase 5 teardown uses the verbatim JQL `project = <KEY> AND labels = "dpt-smoke" AND created >= "<run-start>"`, resolves the Done transition id once via `getTransitionsForJiraIssue` with `to.statusCategory.key == "done"` fallback, then transitions each match via `transitionJiraIssue` with the post-write silent-no-op guard from `adapters/jira.md`. The Phase 0 approval contract now branches per `--tracker` to render the correct "Real <tracker> writes will occur" line. The bottom-of-file `## smoke-test runs` table enumerates runs #1–#6 chronologically (with run #7 the Linear back-compat regression for M44). Driver-side wiring depends on the shared adapter contract: `UpsertMetadataInput` widens with `labels?: string[]` (back-compat optional field); `/spec-write` step 4 + `docs/spec-write-tracker-mode.md` step 2 forward `defaultLabels` from `readWorkspaceBinding(...)` into `upsertTicketMetadata`; `adapters/jira.md` `upsert_ticket_metadata` row documents the `additional_fields.labels` MCP path (the only Jira-MCP path for setting labels per the live `createJiraIssue` schema); `adapters/linear.md` operations-section signature includes `labels?` and documents the `save_issue.labels` parameter. Update path is no-op for `team` / `project` / `labels` — workspace mutations on existing tickets require explicit operator intent. Smoke #6 against DST executed end-to-end: full canonical chain pass, Phase 0 rendered Jira-specific writes line, pre-flights #7/#8 fired correctly, /setup idempotent merge worked, /implement claim → release worked (DST-2 Backlog → In Progress → Done), AC body sync via description sentinel worked, Phase 5 teardown transitioned 2 work items to Done; provides the retroactive validation for M43's AC-STE-154.9 steps 2–6 (pull, edit, transition, search, comment). Smoke #7 (Linear regression) confirms byte-for-byte back-compat with pre-M44 behavior. Closes /smoke-test runs #5 (M43 manual pilot) and #6 (M44 first automated Jira) — both retro and forward gaps closed in one milestone. (STE-155)

Total test count at release: 1217 tests, 0 failures, 0 errors.

## [1.43.0] — 2026-04-29 — "Sentinel"

M43 lands one /smoke-test run #5 fix. STE-154 aligns `adapters/jira.md` with the live Atlassian Rovo MCP after the first Tier 5 manual conformance pass against `dpt-smoke.atlassian.net` (the prerequisite that v1.0–v1.42 lacked — the provisional adapter spec was authored from public Rovo docs alone). Closes Phase H Task 2 by collapsing seven smoke-#5 discrepancies (F1–F7) into a single doc-and-config FR. Most-severe finding (F7): the spec MCP tool names were snake_case (`get_issue`, `update_issue`, `transition_issue`, `get_transitions`, `create_issue`); live names are camelCase + `Jira` infix (`getJiraIssue`, `editJiraIssue`, `transitionJiraIssue`, `getTransitionsForJiraIssue`, `createJiraIssue`, `addCommentToJiraIssue`) — the adapter as written could not dispatch a single call. F1 adds a `to.statusCategory.key` fallback to `transition_status` so default Kanban templates (To Do / In Progress / Done) work zero-config; `in_review` collapses to `indeterminate`. F2 documents the `contentFormat: "markdown"` parameter on `pull_acs` / `push_ac_toggle` / `upsert_ticket_metadata` / `addCommentToJiraIssue`. F3 extends the existing top-level Schema L key `jira_ac_field:` to accept the sentinel value `description` alongside `customfield_XXXXX` — when discovery returns `{ ok: false }` (the canonical state for team-managed Kanban templates that ship without an AC custom field), `/setup` prompts the operator to either create a custom field and re-run, or persist `jira_ac_field: description` so AC reads/writes target the issue description body's `## Acceptance Criteria` section. No new canonical key (`task_tracking_canonical_keys.ts` closed set unmodified). F4 swaps the hard-coded `issuetype="Story"` in `upsert_ticket_metadata` for a `Task` default + `jira_issue_type:` override in the `### Jira` block — Kanban projects ship Task/Epic/Subtask only. F5 documents the manual Space pre-creation prerequisite + `getVisibleJiraProjects` visibility probe (refuses with NFR-10 canonical shape on miss). F6 documents that `deleteJiraIssue` is not exposed by the MCP — `/spec-archive` for Jira transitions to Done, never deletes. All "Status: provisional (Phase H conformance)" warning blocks removed and replaced with one-line "Verified against live MCP 2026-04-29 (smoke-test #5)" provenance (F8/AC-STE-154.8). Smoke #5 trace at `specs/notes/jira-smoke-5.md` captures step 1 (`getVisibleJiraProjects`) live-verified; steps 2–6 partial (live writes deferred to a later operator-driven smoke run). Minor bump — extends `jira_ac_field:` value semantics with the `description` sentinel and adds operator-visible /setup prose for the Jira branch. Test count: 1196 → 1215 (+19).

### Fixed

- **STE-154 — `adapters/jira.md` Phase H live-MCP conformance.** Aligns the Jira adapter spec with the live Atlassian Rovo MCP after smoke-test run #5 against `dpt-smoke.atlassian.net`. Seven F1–F7 corrections in one FR: (F1) `transition_status` falls back to `to.statusCategory.key` when no exact `to.name` match exists, with `canonicalCategory(in_review) = indeterminate` collapsing the two when the workflow has no exact `In Review` named state — default Kanban templates work zero-config; (F2) `contentFormat: "markdown"` documented on the four write/read ops so markdown round-trips without ADF conversion; (F3) extends top-level Schema L key `jira_ac_field:` to accept the sentinel value `description` alongside `customfield_XXXXX` — `/setup` prompts on `discover_field.ts` `{ ok: false }` (which fires on team-managed Kanban templates that ship no AC custom field) and persists either choice; no new canonical key, no implicit fallback; (F4) `upsert_ticket_metadata` defaults `issueTypeName: "Task"` with `jira_issue_type:` in `### Jira` overriding — Kanban projects don't have `Story`; (F5) `/setup` for `mode: jira` documents manual Space pre-creation and validates `project_key` visibility via `getVisibleJiraProjects`, refusing with NFR-10 canonical shape on miss; (F6) `deleteJiraIssue` documented as unavailable on the MCP — `/spec-archive` transitions to Done, never deletes; (F7) MCP tool table uses live camelCase names (`getJiraIssue`, `editJiraIssue`, `transitionJiraIssue`, `getTransitionsForJiraIssue`, `createJiraIssue`, `addCommentToJiraIssue`) — adapter can now actually dispatch. All "Status: provisional (Phase H conformance)" warning blocks removed and replaced with one-line "Verified against live MCP 2026-04-29 (smoke-test #5)" provenance. Smoke #5 trace at `specs/notes/jira-smoke-5.md` captures step 1 live-verified (DST visibility + Task/Epic/Subtask issue types confirmed); steps 2–6 (create / assign / transition / comment / cleanup) partial pending operator authorization for live writes against DST. Two new conformance test files (`tests/jira-md-conformance.test.ts`, `tests/setup-jira-branch.test.ts`) lock AC.1–8 against doc regressions; `adapter-contract-parity.test.ts` provisional assertion flipped to assert the live-MCP provenance line. Closes /smoke-test run #5 findings F1–F7. (STE-154)

Total test count at release: 1215 tests, 0 failures, 0 errors.

## [1.42.0] — 2026-04-29 — "Provenance"

M42 lands one /smoke-test run #4 fix. STE-153 closes the all-explicit-answer gap in `/setup`'s `## /setup audit` synthesis: when the harness pre-baked all five Schema L answers (the canonical autonomous-mode path), step 7b/7c/7d's per-step `appendAuditEntry` calls were skipped (they only fired on default-applied outcomes), and step 8a's `synthesizeAuditSection` either no-oped on an empty resolved-defaults table or threw `AuditPostconditionUnsatisfiable`. The resulting `CLAUDE.md` landed without `## /setup audit`, and `/gate-check` probe #19 (`setup-audit-section-presence`) hard-failed on the next pass — toolkit marker present, `branch_template:` populated, `## Docs` present, audit heading absent. The fix flips the recording contract: every Schema L resolution at 7b/7c/7d records into the resolved-values table with a per-entry `reason:` field (`"user-supplied"` or `"default applied"`), so step 8a's synthesizer always has the full set of candidates to materialize. Renames `ResolvedDefaults` → `ResolvedSchemaLValues` and `ResolvedDefaultEntry<T>` → `ResolvedSchemaLEntry<T>` (no users yet — alias dropped). Probe #19 stays as-is (single source of truth for the trigger predicate); `AuditPostconditionUnsatisfiable` becomes truly unreachable on a well-formed run, with updated JSDoc clarifying it remains as a defensive invariant. Minor bump — extends the audit log with new `reason: "user-supplied"` entries that previously left no trace; existing default-applied bullets still land byte-identically. Test count: 1187 → 1196 (+9).

### Fixed

- **STE-153 — /setup synthesizes `## /setup audit` on every Schema L resolution.** Closes the canonical autonomous-mode path break where `/setup` ran with all five Schema L answers pre-baked (the most common scripted/CI scenario): the resulting `CLAUDE.md` landed without the `## /setup audit` section and `/gate-check` probe #19 hard-failed on the next pass. Recording contract now flows on `/setup`'s side — every resolved value at steps 7b/7c/7d (user-supplied or default-applied) records into the in-scope resolved Schema L values table with a per-entry `reason:` field. Step 8a's `synthesizeAuditSection` runs unconditionally when at least one Schema L surface is populated (`branch_template:` populated **or** `## Docs` present) and produces the audit section as a deterministic byproduct of every well-formed `/setup` run, not only of default-applied outcomes. Idempotent re-run with conflicting `reason` for the same `(step, field)` is a skip, not an overwrite, preserving STE-108's append-only contract. Renames internal types `ResolvedDefaults` → `ResolvedSchemaLValues` and `ResolvedDefaultEntry<T>` → `ResolvedSchemaLEntry<T>` (alias dropped — no users yet). Probe #19 trigger predicate `hasDefaultApplicableOutcomes` keeps its current shape; only the prose around it is reframed (FR Technical Design's "no probe code change" rule). New end-to-end fixture `tests/setup-audit-all-explicit.test.ts` locks the all-explicit, all-default, mixed, and `mode: none` + 7c-skip scenarios via `synthesize → probe`. Closes /smoke-test run #4 finding F1. (STE-153)

Total test count at release: 1196 tests, 0 failures, 0 errors.

## [1.41.0] — 2026-04-29 — "Exempt"

M41 lands one /smoke-test run #4 fix. STE-151 relaxes /gate-check probe #14 ("Ticket-state drift — active side") to exempt the single-FR-clean state — Done ticket + active FR + plan with unchecked tasks now passes, recognising the canonical mid-milestone shape that `/implement <FR-id>` Phase 4 Close produces. M23 drift cases (Backlog ticket, wrong assignee) and the "forgot bulk archive before /ship-milestone" regression (Done + all-checked + still-active plan) keep firing. Pure prose + predicate edit; no migration, no schema change, no tracker-side behaviour change. Minor bump — adds a new exemption surface visible to /gate-check operators. Test count: 1145 → 1187 (+42).

### Fixed

- **STE-151 — /gate-check probe #14 exempts single-FR-clean state.** Previously, `/gate-check` probe #14 fired a spurious **GATE FAILED** after `/implement <FR-id>` landed a single FR cleanly: Phase 4 Close transitioned the Linear ticket to **Done**, but `specs/frs/<FR-id>.md` intentionally stayed `status: active` per the milestone-bulk-archive design (`skills/implement/SKILL.md` § Milestone Archival). Probe #14's strict assertion (`status == in_progress AND assignee == currentUser`) then failed against the just-released ticket. The relaxation adds a single-FR-clean exemption: when the ticket is in `status_mapping.done` AND the FR's milestone plan is `status: active` AND has at least one unchecked task line, the probe skips the strict assertion. The exemption strictly weakens the predicate — every prior failing case still fails, and the failure-row shape (ULID + tracker ID + observed/expected status + observed/expected assignee) is unchanged for AC-STE-87.4(d) compatibility. Two new pure-function helpers: `readPlanTaskState(specsDir, milestone)` reads the plan task-list state; `activeTicketDriftPasses(summary, planTaskState, statusMapping, currentUser)` composes `inProgressMatches(...) || singleFrCleanExempt(...)`. Closes /smoke-test run #4 finding F-S4-1. (STE-151)

Total test count at release: 1187 tests, 0 failures, 0 errors.

## [1.40.0] — 2026-04-28 — "Surface"

M40 lands three /smoke-test 2026-04-28 fixes, all output-formatting / template edits — no schema changes, no migrations. STE-148 surfaces /implement Stage B Pass 2 advisory concerns into a structured `## Advisory notes` section in the end-of-run report and a `## Implementation notes` body section in the archived FR markdown, via a single shared formatter (byte-identical bullet bodies); zero-advisory case still emits the heading + literal `No advisory notes.` line so silence is never ambiguous between "no concerns" and "concerns hidden". STE-147 stops /spec-write Step 7 from leaking internal toolkit `AC-STE-<N>.<M>` identifiers into project owners' summary block; capability gaps render via a new static plain-language map keyed by capability name. STE-149 empties the `requirements.md` template's Traceability Matrix at /setup time and relocates the `AC-<tracker-id>.<N>` placeholder example into the top-of-file HTML comment. Minor bump — STE-148 adds new observable behavior surfaces. Test count: 1122 → 1145 (+23).

### Added

- **STE-148 — /implement Stage B advisory notes surface in report and archived FR.** Phase 3 Stage B captures Pass 2 CONCERNS routed to advisory in a structured `advisoryNote[]` array (schema `{ pass: 2, concern, rationale, classification: 'advisory' }`). The array threads into Phase 4 step 14 as a new `## Advisory notes` section (one bullet per advisory entry, body shape `<concern> — <rationale>`) and into Phase 4 § Milestone Archival as a new `## Implementation notes` body section appended after the FR's `## Notes`. Both renderings consume a single shared formatter, so bullet bodies are byte-identical; empty list ⇒ heading + literal `No advisory notes.` line so the audit trail is never absent. Closes the smoke-test 2026-04-28 finding F2 visibility gap (advisory concerns previously disappeared from non-interactive `claude -p` runs after Stage B exited). Full schema reference at `docs/implement-reference.md` § Advisory Notes. (STE-148)

### Fixed

- **STE-147 — /spec-write Step 7 no longer leaks internal toolkit AC IDs.** The Step 7 (Report) summary block previously surfaced the toolkit's *own* internal `AC-STE-<N>.<M>` identifiers (e.g., from milestone-attach-no-op paths) as opaque jargon to project owners running /spec-write on their own repo. Step 7 now mandates plain prose drawn from a static plain-language map keyed by capability name (`milestone_attach_unavailable`, `tracker_sync_failed`, `push_ac_unsupported`, `import_acs_empty`, `workspace_binding_missing`); user-authored AC references in the active project's FR markdown bodies pass through unchanged. Closes /smoke-test 2026-04-28 finding F1. (STE-147)
- **STE-149 — `requirements.md` template traceability matrix empty at /setup time.** The `templates/spec-templates/requirements.md.template` previously rendered two literal `AC-<tracker-id>.<N>` placeholder rows inside the §6 Traceability Matrix, where a careful first-time reader was briefly puzzled by the unresolved literal and a future `requirements-md-no-placeholder` gate-check rule could flag them as drift. Rendered matrix now contains only the table header + separator row; the `AC-<tracker-id>.<N>` example is folded into the existing top-of-file HTML comment alongside the placeholder convention documentation. /setup re-run on a canonical file remains a no-op (template-side: convention prose lives in exactly one place; runtime: /setup's existing idempotent-merge branch handles re-run safety). Closes /smoke-test 2026-04-28 finding F3. (STE-149)

Total test count at release: 1145 tests, 0 failures, 0 errors.

## [1.39.0] — 2026-04-28 — "Sweep"

M39 ships **audit cleanup tier 2** — the long tail of the 2026-04-27 audit that wasn't blocking ship. Seven FRs, all small and independently bisectable: extract overflow + per-skill length probe + 21 baseline self-checks; delete drifted JSON schemas; delete pre-M18 dead test infrastructure; override commitlint header-max-length to 72; strip the internal `STE-N` / `M<N>` namespace from adapters / skills / docs (Tier-2 + Tier-3); rename a stale fixture path in `testing-spec.md`; document the `allowed-tools` skill frontmatter convention. Minor bump — schema deletions and skill-overflow extraction are observable behavior changes for contributors. Test count: 1083 → 1122 (+39).

### Added

- **STE-139 — NFR-1 enforcement triple: extract overflow + per-skill probe + missing self-checks.** `setup/SKILL.md` (428 → 289 lines) and `implement/SKILL.md` (371 → 298 lines) trimmed under the 300-line cap; reference-grade detail (commit-msg hook procedure, audit-section post-condition, bootstrap commit, Phase 4b/4 close, Phase 5, milestone archival) extracted into the existing `docs/setup-tracker-mode.md` / `docs/setup-docs-mode.md` / `docs/implement-tracker-mode.md` / `docs/implement-reference.md` companions plus a new `docs/setup-reference.md`. New `tests/skill-nfr-1-length.test.ts` loops over every `skills/*/SKILL.md` and asserts `≤ 300` lines (14 tests, one per skill). Backfills 21 missing repo-self-check `describe` blocks across `tests/gate-check-*.test.ts` so live-repo drift now surfaces in `bun test` (audit's F0-class regression source). Each backfilled probe verified passing on the live repo before the assertion landed (AC-STE-139.8). (STE-139)
- **STE-145 — `allowed-tools` skill frontmatter convention documented.** `docs/skill-anatomy.md` gains a new section explaining when to declare `allowed-tools:` (read-only-by-design skills like `spec-review`) and when to omit it (write-capable skills inherit the session allowlist). Resolves the unexplained inconsistency where 1 of 14 skills carried the field. (STE-145)

### Changed

- **STE-143 — internal namespace stripped from adapter docs + skill prose + docs (F8-Tier-2 + Tier-3).** Tier 2: `adapters/linear.md`, `adapters/jira.md`, `adapters/_template.md`, `adapters/_shared/dart/pubspec.yaml` cleaned to zero internal `STE-N` / `M<N>` references — every `STE-67` example renamed to `LIN-67` / `<TICKET-ID>`, every `(STE-65)` historical-context parenthetical stripped. Tier 3: conservative scripted sweep across `skills/*/SKILL.md` (781 → 184 token count) and `docs/*.md` (320 → 216) — strips trailing `(STE-NN)` / `(STE-NN AC-STE-NN.X)` / `(AC-STE-NN.X)` parentheticals, preserves test-asserted load-bearing markers, never touches code blocks. New `tests/shipped-prose-no-internal-namespace.test.ts` calibrates ceilings (adapters ≤ 5, skills ≤ 220, docs ≤ 250) so future drift can't silently re-grow the surface. (STE-143)

### Removed

- **STE-140 — drifted JSON schemas + stale "validates against" doc claims deleted.** `adapters/_shared/schemas/fr.schema.json`, `plan.schema.json`, `lock.schema.json`, and `schemas.test.ts` deleted (zero `ajv` / `json-schema` consumers in the entire `plugins/` tree — the schemas described a pre-STE-76 / pre-archived-status world that no longer matched 121 of 153 archived FRs and 37 of 37 plans). `docs/layout-reference.md:30,37` rewritten to point at the live `/gate-check` probes (#2 `required-frontmatter`, #13 `identity_mode_conditional`, #16 `archive-plan-status`, #27 `frontmatter-milestone-not-archived`) and the canonical emitter (`buildFRFrontmatter` in `adapters/_shared/src/fr_frontmatter.ts`) that actually enforce frontmatter shape today. (STE-140)
- **STE-141 — pre-M18 dead test infrastructure deleted.** `tests/fixtures/v2-minimal/` (9 fixture files using the retired `fr_<ULID>.md` filename convention), `tests/scripts/{verify,capture}-regression.sh` (shell wrappers never invoked from `bun test` or CI), `tests/scripts/capture-regression.ts`, `tests/fixtures/baselines/*.snapshot` (4 byte-diff snapshots only consumed by the deleted script-mode), the `runSchemaMProbe` function, the `V2_FIXTURE` constant, and the `if (import.meta.main)` script-mode block of `tests/scripts/verify-regression.ts` all deleted. `verify-regression.ts` becomes import-only — exports `runSchemaLProbe` for `tests/scripts/verify-regression.test.ts` (the live Schema L probe used by `bun test`). The 4 resolver fixtures (`tests/fixtures/resolver/*`) consumed by `adapters/_shared/src/resolve.test.ts:436-486` are explicitly preserved. (STE-141)

### Fixed

- **STE-142 — commitlint variant now enforces the 72-byte subject cap.** `templates/git-hooks/commitlint.config.js` previously inherited `@commitlint/config-conventional`'s upstream default of 100 — silently relaxing the 72-byte cap that the shell hook (`commit-msg.sh`) and the spec promise. Fix adds `rules: { "header-max-length": [2, "always", 72] }` to the config. New `tests/commitlint-config.test.ts` reads the shipped config, asserts the rule value, and runs a 5-subject parity matrix (16 / 72 / 73 / 100 / 101 byte boundaries) against both the shell hook (via `Bun.spawn`) and a simulated commitlint header-length predicate, confirming both variants agree on accept/reject for every subject. (STE-142)
- **STE-144 — `mode-none-regression` fixture references renamed to `mode-none-baseline`.** `specs/testing-spec.md:59,144` referenced `tests/fixtures/mode-none-regression/` as a Tier-3 regression fixture, but the fixture tree under `plugins/dev-process-toolkit/tests/fixtures/projects/` contains `mode-none-baseline`, `mode-none-archived`, and `mode-none-fresh-setup` — never `mode-none-regression`. Renamed both lines to point at the real `mode-none-baseline` (consumed by `tests/scripts/verify-regression.test.ts`). Archived FRs (`STE-86.md`, `STE-76.md`) are immutable per archive-immutability invariant — left as-is. (STE-144)

Total test count at release: 1130 tests, 0 failures, 0 errors.

## [1.38.0] — 2026-04-28 — "Tighten"

M38 ships **branch ship-readiness** — four audit findings cleared before the long-running `feat/m12-tracker-integration` branch can merge to `main`. The 24-release stretch (v1.15.0 → v1.37.1) shipped 153 archived FRs and a structurally healthy toolkit; the 2026-04-27 audit (8 rounds, 35 findings, 5 zero-finding rounds) converged on a small mandatory set: a silent data-loss path in the resolver, a missing dogfood-side `## Docs` section, internal-namespace leaks in shipped templates, and a self-drifted Release Checklist. Four FRs, all small, independently bisectable. Minor bump: STE-137 alters user-visible template output.

### Fixed

- **STE-135 — `findFRByTrackerRef` no longer silently overwrites local edits in tracker mode.** STE-76 (M21) removed the `id:` line from tracker-mode FR frontmatter, but the resolver still required it — tracker-mode lookups always returned null, falling through to `importFromTracker`'s unconditional `writeFileSync` and clobbering local edits. Fix uses the FR's recommended Path B: a new `findFRPathByTrackerRef(specsDir, key, id, options)` helper in `plugins/dev-process-toolkit/adapters/_shared/src/resolve.ts` returns the file path on hit (no `id:` requirement), and skill prose in `/spec-write` § 0a, `/spec-archive` § 0a, and `/implement` § 0.b′ branches on mode at the resolver-entry step — tracker mode uses the new helper, `mode: none` keeps the original `findFRByTrackerRef` (now mode-none-only with a JSDoc note pointing at the new helper). Test coverage: `tests/resolver-single-pattern.test.ts` rewritten against post-STE-76 fixtures (no `id:` line, populated `tracker.<key>`) — the new row exercises AC-STE-135.7's "hit not null" contract. `docs/resolver-entry.md` decision table updated to reflect the mode-aware split. Reproduced live during the audit against `specs/frs/archive/STE-134.md`. (STE-135)
- **STE-136 — repo's own `CLAUDE.md` carries `## Docs` so probe #18 is green; repo-self-check added.** The dogfood `CLAUDE.md` predates STE-107 (M29) — `## Docs` was never appended, so probe #18 (`claudemd-docs-section-present`, error severity post-M29 STE-110) fired one violation against the live repo. `bun test` reported green only because `tests/gate-check-claudemd-docs-section.test.ts` exercised synthetic temp-dir fixtures with no repo-self-check. Fix: append `## Docs` with the dogfood-correct flags (`user_facing_mode: false`, `packages_mode: false`, `changelog_ci_owned: false` — the plugin's docs ARE the artifact, single package, hand-maintained CHANGELOG). Repo-self-check row added to the probe test (`AC-STE-136.3 — claudemd-docs-section-present runs clean on this repo's baseline`) mirroring `tests/gate-check-root-hygiene.test.ts:262-308`. Doubles as the canonical "F0 illustrates F3a" exhibit — the broader probe-self-check backfill across 23 probes lands as M39 STE-139. (STE-136)
- **STE-138 — `## Release Checklist` in `CLAUDE.md` matches reality.** Two drift bugs in the same paragraph: (G20) the prose claimed "**these four files** MUST all be updated together" but `specs/requirements.md:7` carries the `**Latest shipped release:**` line that has to flip every release — actual count is **five**, current sync was enforced by manual discipline; (G21) the README pointer named `## Structure`, but README's actual section is `## What's Inside` — a release-day reader doing `Cmd-F` for "## Structure" finds nothing and silently misses the count refresh. Fix: bump prose to "five files," add a new bullet for `specs/requirements.md`, and replace `## Structure` → `## What's Inside`. New regression test `tests/release-checklist-consistency.test.ts` enumerates the numbered list, asserts each path exists, every backticked `## <heading>` (excluding "add a new" additive entries) resolves in the target file, and the prose file-count claim matches the list length. Without the test, the same drift recurs on every checklist edit. (STE-138)

### Changed

- **STE-137 — internal `STE-N` / `M<N>` namespace stripped from shipped templates + examples (Tier-1).** `templates/CLAUDE.md.template`, `templates/spec-templates/{requirements,plan,testing-spec}.md.template`, `templates/docs-architecture.md.template`, and `examples/bun-typescript.md` no longer leak this repo's internal ticket / milestone IDs into surfaces that copy into adopting projects. A user installing the plugin into a Jira project would have seen `STE-42`, `Refs: M7`, `(STE-128)` parentheticals in their generated `CLAUDE.md` — confusing noise with no local context. Replacements use generic placeholders (`<TICKET-ID>`, `M<N>`, `<short-ULID>`) or surrounding-prose deletion when the parenthetical doesn't survive removal. Bundles G0: `testing-spec.md.template:11` carried a broken `docs/patterns.md` reference (path lives in the plugin's docs tree, not the adopting project's repo) — replaced with a two-sentence inline restatement of the layout policy. New regression test `tests/templates-no-internal-namespace.test.ts` strips fenced code blocks then asserts no `\bSTE-\d+\b` / `\bM\d+\b` literal in the listed surfaces (adapter-rendered placeholders like `STE-<N>` / `M<N>` survive — `<` is not a digit, so the regex doesn't match). Pre-existing STE-80 / STE-122 prose-shape tests narrowed to drop their internal-citation assertions while keeping the load-bearing `<tracker-id>` placeholder-convention guard. Adapter docs, skill prose, and the `~700-ref` `docs/` sweep are explicitly OUT of scope here — Tier-2 and Tier-3 cleanup land in M39 STE-143. (STE-137)

Total test count at release: 1091 tests, 0 failures, 0 errors.

## [1.37.1] — 2026-04-27 — "Disambiguate"

M37 ships a single user-facing FR: a one-paragraph prose tightening in `skills/spec-write/SKILL.md` § 0b step 1 that scopes ULID minting to `mode: none` and tells the tracker-mode reader to skip step 1. The "always local" qualifier on `Provider.mintId()` described *where* minting happens, not *whether* to mint — a tracker-mode operator walking § 0b top-to-bottom could land on step 1 and propose the call, only to be caught downstream by TypeScript (STE-85: `TrackerProvider` does not implement `IdentityMinter`) or `buildFRFrontmatter` (STE-76 forbids `id:` alongside `trackerBinding`). The runtime guarantees were already firm; the prose just leaked the wrong instruction to a reader following the steps in order. Single-FR milestone, patch bump (no public surface change). Test count: 1071 → 1071 (no test changes — the bug class is "ambiguous prose," caught by review, not assertion). Triggered by a parallel session walking into the structural violation; the fix is one paragraph, the discovery cost was a session-recovery turn.

### Fixed

- **STE-134 — `/spec-write` § 0b step 1 prose scoped to `mode: none`.** `plugins/dev-process-toolkit/skills/spec-write/SKILL.md:47` rewritten via Option A (bifurcate step 1) from the FR's Technical Design: step 1 now leads with `**\`mode: none\` only:**` and continues "**Tracker mode skips this step**: `TrackerProvider` does not implement `IdentityMinter` (STE-85 capability boundary — `mintId()` on a `Provider`-typed value is a TypeScript error by design), and `buildFRFrontmatter(spec, trackerBinding)` rejects `id:` alongside `trackerBinding` (STE-76 / AC-STE-110.2). The tracker ID returned by step 4 is the canonical identity in tracker mode." Walking § 0b top-to-bottom in tracker mode now never lands on a step that prescribes `Provider.mintId()`. Verification: `grep -nE "Provider\.mintId" plugins/dev-process-toolkit/skills/spec-write/SKILL.md` returns exactly one hit (line 47, inside the mode-none-scoped sentence); `/gate-check` clean (probes #11/#13/#14/#15/#23/#25/#26/#27/#28 all green). No code change, no template change, no new test. Out of scope (future FRs): the same prose-clarity audit for the other tracker-mode-conditional steps in § 0b; an automated probe asserting every numbered step in § 0b carries an explicit mode-scope when the underlying behavior is mode-conditional. (STE-134)

Total test count at release: 1071 tests, 0 failures, 0 errors.

## [1.37.0] — 2026-04-27 — "Conventional"

M36 ships a single user-facing FR: the cutover from the bespoke `M<N>: vX.Y.Z "Codename" — title (STE-<N>)` commit-message form used for M1–M35 to [Conventional Commits v1.0.0](https://www.conventionalcommits.org/en/v1.0.0/), enforced by a local `commit-msg` hook installed by `/setup`. Hybrid posture: pure POSIX-shell hook by default (zero-dep, works on Flutter / Python / mode-none projects); opt-in commitlint variant via `/setup --commitlint` for projects with Node/Bun tooling. Dogfooded — this repo's M36 implementation commit and this very ship commit are the first two canonical CC commits on `main`, both validated by the same hook before they could land. M1–M35 commit history is intentionally pre-CC and not rewritten. Single-FR milestone, minor bump (new public surface: hook template + `--commitlint` flag + `## Commit Convention` section in the CLAUDE.md template). Test count: 1049 → 1071 (+22 — fixture-driven shell-hook test plus updated assertion in the existing `ship-milestone-shape.test.ts` for the new CC release-commit form).

### Added

- **STE-133 — Conventional Commits v1.0.0 enforcement: commit-msg hook template + skill prose + `/setup` integration.** New `plugins/dev-process-toolkit/templates/git-hooks/commit-msg.sh` (~40 lines POSIX shell) validates the message file passed as `$1`: subject regex `^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([^)]+\))?!?: .+` plus ≤72-char length check; empty / comment-only messages allowed (interactive abort path); on invalid, exits 1 with stderr naming the failing rule (`type-prefix-missing` / `unknown-type` / `missing-colon-or-description` / `subject-too-long`) and the offending subject verbatim. Companion `commit-msg.commitlint.sh` delegates to `bunx commitlint --edit "$1"` for projects opting into full spec coverage; `commitlint.config.js` extends `@commitlint/config-conventional`. `/setup` step 6b installs the hook (default + `--commitlint` branches with idempotency tier — missing/byte-identical/different+diff prompt+manual install command on decline); `/setup` does NOT run `bun install` or `bun add` — the install command is surfaced for the user. `/implement` Phase 4 step 15 commit-message section instructs CC subject `<type>(<scope>): <title>` with a type heuristic (`feat` default, `fix`/`docs`/`chore`/`refactor` per FR class) + scope rule + `Refs: STE-<N>` footer, with the proposed type/scope rendered at the step 14 approval gate before commit; full type table + canonical example in `docs/implement-reference.md` § Commit message format (STE-133). `/ship-milestone` release-commit emits `chore(release): vX.Y.Z` with `Release: vX.Y.Z "<Codename>"` and `Refs: M<N>` footers; `/pr` PR title mirrors the feature commit's CC subject ≤72 chars. `templates/CLAUDE.md.template` and root `CLAUDE.md` gain `## Commit Convention` sections (CC v1.0.0 required, `Refs:` footer, `!` for breaking, three sample messages + commitlint opt-in note). Root `CLAUDE.md` notes M36-forward CC enforcement and that M1–M35 history is intentionally not rewritten — the user-prefs `## Git Commit Messages` style override (no Claude attribution, no robot emoji, short and humorous) composes with CC's format constraint. README `## Workflow` paragraph picks up a one-sentence CC-enforcement mention. Test coverage: `tests/conventional-commits-hook.test.ts` exercises the shell hook via `Bun.spawn` against 24 fixtures (6 valid: vanilla `feat:`, scoped `fix(adapters/linear):`, breaking `feat!:`, `chore(release): v1.37.0`, `docs(readme):`, plus subject+body+footer; 5 invalid: no type prefix, unknown `fixme:`, missing colon, empty description after `:`, >72 chars; 4 abort: empty / whitespace-only / comment-only / blank-prefix; 4 boundary: 72-char accept, 73-char reject, leading-whitespace trim, trailing-whitespace trim; 5 file-path / hook-presence). Live verification on this repo: `.git/hooks/commit-msg` rejected `git commit -m "broken"` with `type-prefix-missing` diagnostic, accepted `feat(setup): install commit-msg hook`, rejected a 94-char subject with `subject-too-long`. The M36 implementation commit (`feat(commits): adopt Conventional Commits v1.0.0`) and this ship commit (`chore(release): v1.37.0`) are the first two canonical CC commits on `main`. Out of scope (future FRs): auto-CHANGELOG generation from CC commit log; CI gate (GitHub Action) validating PR commits; CC-aware bump suggestion in `/ship-milestone`; M1–M35 history migration via `git filter-branch` (decisively rejected per /brainstorm 2026-04-27). (STE-133)

Total test count at release: 1071 tests, 0 failures, 0 errors.

## [1.36.1] — 2026-04-27 — "Spine"

M35 ships a single user-facing FR: a corrective patch on top of v1.36.0 "Compass" that adds two-tier visual hierarchy to the README workflow diagram and fixes a factually wrong prose paragraph beneath it. The classDef walk-back is deliberate — M34's "vanilla mermaid only" risk-scan call was conservative; GitHub's mermaid renderer has supported `classDef` since 2022. Single-FR milestone, patch bump (no new feature surface). Test count: 1049 → 1049 (no test changes — pure doc edit per the M34 simplicity carry-over). Per spec § Notes: "the factual prose error (3 of 4 wrong claims) is the more important half — it actively misleads new visitors about how `/implement` works." Approach 2 (phases kept, two-tier styling inside each subgraph, `/ship-milestone` elevated to spine) per /brainstorm decision 2026-04-27.

### Changed

- **STE-131 — README `## Workflow` diagram restructured with two-tier `classDef` styling, and orchestration prose rewritten to factually match `skills/implement/SKILL.md`.** Mermaid block declares two `classDef` rules: `spine` (stadium shape via `id(["/skill"])` syntax + green-tinted fill `#e1f5e1`, dark-green stroke `#2e7d32` at `stroke-width:3px`, black text — readable in both GitHub light and dark themes) and `secondary` (plain rectangle via `id["/skill"]` syntax + neutral-grey fill `#f5f5f5`, muted stroke `#999` at `stroke-width:1px`, dark-grey `#555` text). Five spine skills (`/setup`, `/brainstorm`, `/spec-write`, `/implement`, `/ship-milestone`) get the stadium shape + `:::spine`; nine secondary skills (`/tdd`, `/gate-check`, `/debug`, `/visual-check`, `/simplify`, `/spec-review`, `/spec-archive`, `/docs`, `/pr`) keep the plain rectangle + `:::secondary`. Four phase subgraphs (`Setup`, `Plan`, `Build`, `Ship`) and inter-phase arrows preserved verbatim from M34; per-skill placement unchanged. Prose paragraph below the diagram replaced (4 sentences, was 2 misleading ones): now states `/implement` performs TDD inline rather than invoking the `/tdd` skill, runs gate commands inline rather than invoking the `/gate-check` skill, does invoke `/docs --quick` for the Phase 4b doc fragment, and stops at the user-approval gate before commit (user opens PR via `/pr` separately). New one-sentence visual-encoding paragraph explains spine vs secondary semantics; tracker-integration line preserved verbatim. PR-preview manual render is the github.com gate (AC-STE-131.6, same shape as M34 STE-130.5). Out-of-scope per simplicity carry-over: no automated regression test asserts skill-name parity or spine/secondary classification — release-checklist + reviewer attention is the safety net. Cross-spec discipline added: release-checklist bullet at `/ship-milestone` time — "if `skills/implement/SKILL.md` Phase 2 or Phase 4b changed, re-verify README ## Workflow prose paragraph". (STE-131)

Total test count at release: 1049 tests, 0 failures, 0 errors.

## [1.36.0] — 2026-04-27 — "Compass"

M34 ships a single user-facing FR: a mermaid `flowchart TD` workflow diagram in `README.md` that collapses the 14-skill surface into four phased subgraphs (Setup → Plan → Build → Ship). The diagram makes the lifecycle legible at a glance for both first-time visitors landing on GitHub and mid-onboarding adopters scanning to their next step. Approach 2 (phased subgraphs) per /brainstorm decision 2026-04-27; Approach 1 (linear flowchart with optional branches) and Approach 3 (two-lane specs↔code) explicitly rejected on cluttered-iteration-loop and complexity grounds. Single-FR milestone. Test count: 1049 → 1049 (no test changes — STE-130 is a pure doc edit per the simplicity constraint, which also explicitly rejected a regression test asserting skill-name parity with `skills/*/SKILL.md`). Bundled bookkeeping fix: M33 ship-milestone left `specs/requirements.md` declaring `v1.34.0 ("Tripwires")` — the CLAUDE.md Release Checklist omits `specs/requirements.md` while gate probe #9 (`root_hygiene` version-freshness sub-check) enforces it; bumped inline at M34's baseline gate to unblock. Follow-up FR recommended to add `specs/requirements.md` as the fifth file in the CLAUDE.md Release Checklist.

### Added

- **STE-130 — Mermaid workflow diagram in `README.md`.** New `## Workflow` section between `## Install as Plugin` (the post-`/setup` paragraph) and `## What You Get` carries a fenced ` ```mermaid ` block with a `flowchart TD` declaration and four `subgraph` blocks (`Setup`, `Plan`, `Build`, `Ship`) rendering all 14 user-invoked skills as nodes — each skill in exactly one subgraph (`Setup`: `/setup`; `Plan`: `/brainstorm`, `/spec-write`; `Build`: `/implement`, `/tdd`, `/gate-check`, `/debug`, `/visual-check`, `/simplify`, `/spec-review`; `Ship`: `/spec-archive`, `/docs`, `/pr`, `/ship-milestone`). Inter-subgraph arrows show `Setup --> Plan --> Build --> Ship` lifecycle progression. Below the diagram, a 2-sentence prose paragraph names internal skill-to-skill orchestration (`/implement` invokes `/tdd`, `/gate-check`, `/docs --quick`, `/pr`; `/ship-milestone` invokes `/docs --commit --full`); a one-liner threads tracker integration (Linear / Jira / `mode: none`) through Plan → Build → Ship. Node labels use double-quoted strings (`setup["/setup"]`) defensively to avoid mermaid's `[/text/]` parallelogram-shape parse trap on GitHub's renderer. Per the FR's explicit "as simple as possible" constraint, no regression test asserts skill-name parity with `skills/*/SKILL.md` — release-checklist + reviewer attention is the safety net; a future FR may add probe #30 if drift becomes recurring. (STE-130)

### Fixed

- **`specs/requirements.md` "Latest shipped release" line bumped twice this release.** First bump v1.34.0 ("Tripwires") → v1.35.0 ("Trace") at M34's baseline gate (M33 ship-leftover); second bump v1.35.0 ("Trace") → v1.36.0 ("Compass") in this release commit (same root cause: probe #9 enforces five files but the Release Checklist lists four). Surfaced both times. **Strongly recommend follow-up FR** to add `specs/requirements.md` as the fifth file in the CLAUDE.md Release Checklist so future ships catch this on the first try without the loop. M33 ship-milestone (commit `5b7eb60`) updated the four release files in the checklist (`plugin.json`, `marketplace.json`, `CHANGELOG.md`, `README.md`) but gate-check probe #9 (`root_hygiene` version-freshness sub-check) ALSO enforces consistency for `specs/requirements.md`. (M33-leftover + reproduced here, classified `underspecified` per /implement Phase 2 step 9)

Total test count at release: 1049 tests, 0 failures, 0 errors.

## [1.35.0] — 2026-04-27 — "Trace"

M33 closes the M32-class gap surfaced by `/smoke-test` 2026-04-27 run #4 against v1.34.0 "Tripwires": cleanup work that `/implement`'s Phase 4 archival doesn't reach (F2 + F3), the `/spec-write` UX consistency miss (F1), and template-policy drift between gate / templates / plan task-lists (F4 + F5). Each fix shifts the contract from "discretionary path" to "in-band hook + probe at gate time" so the producing skill can no longer return clean while leaving stale prose. Two new gate-check probes (#28 plan-verify-line-validity, #29 requirements-md-no-placeholder) at warning severity stay as the safety net. Five FRs, two new helpers, one probe extension, four template/skill prose updates. Test count: 1009 → 1049 (+40).

### Added

- **STE-125 — `/implement` Phase 4 invokes `rewriteArchiveLinks` between `git mv` and the atomic commit.** New paragraph in `skills/implement/SKILL.md` § Milestone Archival wires `rewriteArchiveLinks(repoRoot, frId)` from the existing `adapters/_shared/src/spec_archive/rewrite_links.ts` for every FR being archived. The helper rewrites every `frs/<id>.md` reference in `specs/requirements.md`, every active `specs/plan/*.md`, every `specs/plan/archive/*.md`, and the unreleased prefix of `CHANGELOG.md` to `frs/archive/<id>.md` (both Markdown link forms and bare path mentions per AC-STE-111.2). Rewrites land in the same atomic commit as the FR moves and frontmatter flips. Failure semantics: any throw aborts archival cleanly — no commit, no `Provider.releaseLock`, NFR-10 canonical refusal naming the offending plan `file:line:column`. Phase 4 Step 14 report bullet now lists `rewrote N traceability links in M plan files` (or `no traceability links to rewrite` for orphans), mirroring `/spec-archive`'s report shape. Closes the smoke-test failure mode (F2) where `/gate-check` probe #23 failed on the commit `/implement` claimed was clean. Doc-conformance test at `tests/implement-phase4-rewrite-links.test.ts` (4 cases) asserts the SKILL.md prose carries the call placement, atomic-commit restatement, failure semantics, and report bullet. (STE-125)
- **STE-126 — `cleanupPlanVerifyLines` helper + gate-check probe #28 (`plan-verify-line-validity`, warning).** New `adapters/_shared/src/spec_archive/cleanup_plan_verify_lines.ts` exports `cleanupPlanVerifyLines(specsDir, deletedFiles, addedTestFiles?)` walking every active `specs/plan/M*.md` (excluding `archive/`) and updating each `verify:` line that references a deleted path: when the deleted file is `*.placeholder.test.*` and a single new test file was added, the verify line is rewritten to reference the replacement; otherwise the parent task is marked `[x]` and the verify line is dropped (parent walk is backwards through the buffered output). Empty `deletedFiles` ⇒ vacuous no-op. New companion probe `adapters/_shared/src/plan_verify_line_validity.ts` exports `runPlanVerifyLineValidityProbe(projectRoot)` at warning severity — scans active plan `verify:` lines for path-shaped tokens (must include `/`) that don't resolve to an existing file. Inline-backticked tokens are treated as prose references and skipped (so `verify: smoke-test re-run shows no \`tests/.placeholder.test.ts\` reference left` is vacuous). `/implement` SKILL.md § Milestone Archival now invokes the cleanup helper right after `rewriteArchiveLinks`; Phase 4 Step 14 report bullet names `updated N plan task-list verify lines` (or `no plan verify lines to update`). Catches the smoke-test failure mode (F3) where `/implement` deleted `tests/.placeholder.test.ts` but `specs/plan/M1.md:28` still carried `verify: head -1 tests/.placeholder.test.ts`. Test coverage: `tests/cleanup_plan_verify_lines.test.ts` (6 helper cases) + `tests/gate-check-plan-verify-line-validity.test.ts` (7 probe cases including repo-self-check). (STE-126)

### Changed

- **`/spec-write` Step 7 closing summary is unconditional.** `skills/spec-write/SKILL.md` § 7 Report flips from advisory ("Summarize what was completed") to mandatory ("MUST emit a closing summary on every successful run, regardless of mode … This is unconditional — non-interactive `-p` mode is not an exception"). Reference shape mimics `/implement`'s closing-table layout, scaled to spec-write surface (one row per FR touched + one row per spec file edited + open-questions/risks block + next-step reminder). Names the three required signals (FR id, FR file path, milestone), the >=100-byte stdout floor (smoke-test driver guards via `wc -c`), the mode-adaptive id rendering (tracker ID vs short-ULID tail from `acPrefix(spec)`), and the import-path branch (`importFromTracker` after a tracker-ID resolve miss). Closes the smoke-test failure mode (F1) where `/spec-write` returned 1 byte (a single newline) on success, leaving the operator and any driver with zero visible signal of what happened. Doc-conformance test at `tests/spec-write-final-summary.test.ts` (4 cases) asserts the prose is mandatory, lists all three signals, names the size floor, and covers the import path. (STE-127)
- **Test layout policy: `src/`-co-located is now the toolkit default.** New decision record at `docs/patterns.md` § Test Layout Policy documents the choice (gate is already permissive there, no placeholder workaround needed, mirrors mainstream Bun/TS convention). `templates/spec-templates/testing-spec.md.template` § 2 prescribes `src/foo.ts` + sibling `src/foo.test.ts` and shows the override path for projects that elect `tests/-mirror`. `templates/CLAUDE.md.template` `## Testing Conventions` block carries `- **Layout:** src/-co-located` as the canonical seeded line. `skills/setup/SKILL.md` step 2c places the Bun zero-match shield at `src/.placeholder.test.ts` (co-located) by default; `tests/.placeholder.test.ts` only when the project explicitly elected mirror. Probe #20 (`bun-zero-match-placeholder` in `adapters/_shared/src/bun_zero_match_placeholder.ts`) extended: reads CLAUDE.md `## Testing Conventions` § Layout, parses the line via mirror-first regex precedence (avoids parenthetical `src/` substring matches in mirror's example wording), strips HTML comments before scanning, and rejects test files in the wrong directory. Backwards-compat: when CLAUDE.md is absent or carries no `Layout:` line, the probe stays permissive — toolkit's own `tests/` mirror is grandfathered. Closes the smoke-test failure mode (F5) where the gate accepted any `*.test.ts` outside `node_modules` but the templates were strict, forcing every per-FR opt-in into the FR's Notes block. Test coverage: `tests/test_layout_policy.test.ts` (12 cases including HTML-comment-exemption fixtures + template/CLAUDE conformance). (STE-128)
- **`specs/requirements.md` scope: cross-cutting only.** `templates/spec-templates/requirements.md.template` flips per the M18 STE-60 architecture: per-FR detail lives in `specs/frs/<id>.md` exclusively. Top-of-file comment carries the explicit `scope: cross-cutting only` decision marker; § 2 drops the `### FR-1: [Feature Name] {#FR-1}` and `### FR-2: …` placeholder blocks entirely and replaces them with a comment block listing cross-cutting topic examples (auth scheme, observability surface, accessibility posture, tenancy model). `skills/spec-write/SKILL.md` § 3 (`#### requirements.md`) prose updated to match: opens with `Scope (STE-129 AC-STE-129.3): cross-cutting only`, routes per-FR work to `specs/frs/` without touching `requirements.md`, and only fires the per-section flow when the user is filling genuinely cross-cutting requirements. New gate-check probe #29 (`requirements-md-no-placeholder` in `adapters/_shared/src/requirements_md_no_placeholder.ts`) at warning severity scans for surviving `[Feature Name]` / `<tracker-id>` / `### FR-N: [Feature Name]` shapes outside fenced spans, inline-backticked tokens, and HTML comments. Closes the smoke-test failure mode (F4) where `/setup` scaffolded the FR-1 placeholder block but the architecture moved per-FR detail to `specs/frs/` post-M18, leaving the placeholder actively misleading with no probe catching the drift. Test coverage: `tests/gate-check-requirements-md-no-placeholder.test.ts` (8 probe cases including fenced-block exemption + repo-self-check) + `tests/requirements_md_template_scope.test.ts` (3 conformance cases). (STE-129)
- **`/gate-check` probe authoring contract (STE-82) bumped.** `skills/gate-check/SKILL.md` Conformance Probes count flips from 27 → 29 with the addition of probe #28 (`plan-verify-line-validity`) and probe #29 (`requirements-md-no-placeholder`); the trailing roster lists their corresponding test files. The "Contributors adding probe N+ must ship the matching test file in the same commit" line is bumped from `28+` → `30+`. Both new probes ship at warning severity (NotesOnly, never **GATE FAILED**) — they are read-side backstops on prose-drift surfaces. (STE-126, STE-129)

Total test count at release: 1049 tests, 0 failures, 0 errors.

## [1.34.0] — 2026-04-27 — "Tripwires"

M32 closes the producing-skill side of three M31-class discretionary checks surfaced by `/smoke-test` 2026-04-27 against v1.31.0 "Polyglot" — the LLM-as-runtime kept drifting past prose-only rules in `/spec-write` and `/setup` even though `/gate-check` probes #13/#15/#19 caught the malformed output post-hoc. Each fix shifts the contract from "SKILL.md prose" to "prose + helper + post-write self-check" so the producing skill cannot return clean while emitting malformed output. Probes #13/#15/#19 stay at gate time as the safety net for paths that bypass the producing skill (manual edits, downstream consumers). Three FRs, three new helpers, one /spec-write SKILL.md restructure (§0b), one /setup SKILL.md addition (§8a), one one-time migration script. Bundled bookkeeping fix: the v1.33.0 "Guardrails" ship-milestone left `specs/requirements.md` declaring `v1.32.0 ("Re-shelve")` — caught by the `gate-check-root-hygiene` baseline at M32 entry. Test count: 937 → 1005 (+68).

### Added

- **STE-121 — `buildFRFrontmatter` helper + `/spec-write` post-write probe-13 self-check.** New `adapters/_shared/src/fr_frontmatter.ts` exports `buildFRFrontmatter(spec, trackerBinding?)` returning canonical YAML between `---` delimiters with two branches (`mode: none` → `id: fr_<26-char ULID>` block, no `tracker:`; tracker mode → no `id:`, compact `tracker:\n  <key>: <id>` block). Mode/binding mismatch surfaces as `InvalidFrontmatterInputError`; the verbose `{ key, id, url }` shape surfaces as `InvalidTrackerShapeError` (NFR-10 canonical refusal citing STE-110 AC-STE-110.2). YAML-scalar escaping uses `JSON.stringify` only when titles carry `"` / `\` / `:` / `#` / leading whitespace — em-dash and other non-ASCII printables round-trip byte-identically. Companion `runFrontmatterShapeCheck(projectRoot, frFilePath)` re-runs probe-13's `runIdentityModeConditionalProbe` against the just-written file and throws `FRFrontmatterShapeError` (NFR-10 canonical) when violations surface. `/spec-write` SKILL.md §0b now mandates the helper at item 2 ("never author YAML by hand") and runs the post-write self-check at item 5 immediately after `Provider.sync(spec)` returns. One-time dry-run migration script at `scripts/migrate-fr-frontmatter-strip-id.ts` walks active tracker-mode FR files (excluding `archive/` per STE-22) and emits a unified diff stripping `id:` lines that survived the M29 STE-110 prose flip; pattern mirrors STE-114's `migrate-task-tracking-canonical.ts`. (STE-121)
- **STE-122 — `scanGuessedTrackerIdLiterals` post-write scanner + requirements template `AC-<tracker-id>.<N>` placeholders.** New `adapters/_shared/src/guessed_tracker_id_scan.ts` exports `scanGuessedTrackerIdLiterals(files)` returning `GuessedTrackerIdViolation[]` for any literal `\bAC-\d+\.\d+\b` token outside fenced / 4-space-indented / inline-backtick spans. The regex's `\d+` requirement excludes both canonical shapes — `AC-STE-1.1` (tracker-mode, letter-prefixed) and `AC-VDTAF4.1` (mode-none, alphanumeric short-ULID) — so the scanner only catches the bare-digit-milestone-numbered pre-substitution placeholder shape. `templates/spec-templates/requirements.md.template` flips per-FR ACs (lines 32–43) and traceability matrix rows (lines 78–79) from literal `AC-1.<N>` / `AC-2.<N>` to `AC-<tracker-id>.<N>`, mirroring STE-66's filename convention; the top-of-file comment block gains an explicit AC-IDs bullet referencing STE-50 (AC-prefix derivation), STE-66 (filename placeholder), and STE-122 (this AC). `/spec-write` SKILL.md §0b item 3 now carries the "Never emit literal `AC-<digit>.<N>` shape" rule, and item 5 runs the scanner against `[frFile, specs/requirements.md]` before /spec-write returns clean. Inline-backtick spans are stripped with space-padding so column positions remain accurate for any bare match later on the same line. (STE-122)
- **STE-123 — `/setup` step 8a audit-section post-condition + `synthesizeAuditSection` helper.** New `adapters/_shared/src/setup/synthesize_audit.ts` exports `synthesizeAuditSection(claudeMdPath, resolvedDefaults)` — deterministically writes one `## /setup audit` bullet per default-applied outcome (`branch_template` from step 7c plus the three `## Docs` flags from step 7d) using `appendAuditEntry` so output is byte-identical to per-step append output. Idempotent via `(step, field)` dedup keys parsed from existing entries; partial-section + complete-section + section-absent fixtures all green. Empty resolved-defaults table surfaces `AuditPostconditionUnsatisfiable` (NFR-10 canonical refusal) — invariant violation when CLAUDE.md shows default-applied outcomes but /setup's in-memory map is empty; aborts before step 8b's bootstrap commit lands. `hasDefaultApplicableOutcomes` is now exported from `setup_audit_section_presence.ts` for cross-module reuse — single source of truth between probe-19 at gate time and step 8a at /setup time. New `/setup` SKILL.md §8a sits between 7d (docs modes) and 8b (bootstrap commit), runs unconditionally regardless of prompt mode; vacuous on fully-interactive runs (`hasDefaultApplicableOutcomes` returns false). Option-5 fixture (smoke-test 2026-04-27 reproducer: pre-existing CLAUDE.md merged with defaults, no toolkit marker yet) confirms post-step-8a state satisfies probe-19 byte-identically. (STE-123)

### Changed

- **`/spec-write` SKILL.md §0b restructured.** Item 2 now mandates `buildFRFrontmatter` with the canonical signature; the inline YAML block is flagged "Helper output — do not author by hand." Item 3 carries the STE-122 "never emit literal `AC-<digit>.<N>`" rule alongside STE-50's `acPrefix(spec)` derivation. New item 5 runs both post-write self-checks (`runFrontmatterShapeCheck` + `scanGuessedTrackerIdLiterals`) immediately after `Provider.sync(spec)` returns and before /spec-write returns clean. Probes #13 / #15 retain error severity at gate time as the safety net. (STE-121, STE-122)
- **`/setup` SKILL.md gains §8a.** Audit-section post-condition runs unconditionally before step 8b; reuses probe-19's `hasDefaultApplicableOutcomes` predicate for the trigger condition; calls `synthesizeAuditSection` with the in-scope resolved-defaults table when synthesis is required. Probe-19 stays at error severity at gate time. (STE-123)
- **`templates/spec-templates/requirements.md.template` placeholder convention.** AC IDs flip from literal `AC-1.<N>` to `AC-<tracker-id>.<N>` (mirrors STE-66's filename rule); traceability matrix rows updated to match. Top-of-file comment block gains the AC-IDs bullet pointing at STE-50 + STE-66 + STE-122. (STE-122)
- **`specs/requirements.md` baseline.** "Latest shipped release: `v1.32.0 ('Re-shelve')`" → `v1.33.0 ('Guardrails')`. M31 ship-milestone landed v1.33.0 in `plugin.json` + `marketplace.json` + `CHANGELOG.md` + `README.md` but missed `specs/requirements.md`'s overview line — caught by `gate-check-root-hygiene` baseline at M32 entry, AC-STE-59.5 sub-check (b) "Version/status freshness".

Total test count at release: 1005 tests, 0 failures, 0 errors.

## [1.33.0] — 2026-04-27 — "Guardrails"

M31 converts three discretionary checks (memory rules that only helped the current session) into hard gates that survive across LLM sessions and users. All three failure modes were surfaced during M30 spec-write 2026-04-27: tickets created without `project` landed outside the user's expected board (silent landing trap), no Linear `projectMilestone` was attached so milestone-side aggregation broke, and the LLM picked an already-shipped `M28` after a truncated `ls` of the archive. Three FRs, three new `/gate-check` probes, two new shared helpers, one widened adapter contract, one migration script. Test count: 861 → 937 (+76).

### Added

- **STE-117 — Tracker workspace binding (`### Linear` / `### Jira` Schema L sub-sections + adapter contract widening).** New canonical sub-sections under `## Task Tracking` carry workspace identity: `### Linear` requires `team:` + `project:` (optional `default_labels:`); `### Jira` requires `project:` (optional `default_labels:`). Parser is greedy until the next `##` or `###` heading; values are opaque UTF-8 (em-dash byte-preserved). New shared helper `readWorkspaceBinding(claudeMdPath, "linear" | "jira")` at `adapters/_shared/src/workspace_binding.ts` returns `{ team?, project?, defaultLabels? }` with vacuous-on-mode-none. `UpsertMetadataInput` widens with `team?` + `project?` (back-compat optional in the canonical TS surface; per-adapter required-on-create rules: Linear rejects creates without `project` per the silent-landing trap, Jira rejects creates without `project` per the Jira API requirement). `/setup` step 7b.6 prompts via `mcp__linear__list_teams` + `mcp__linear__list_projects --team <selected>` (live probe — no typed-from-memory) or Jira project key. `/spec-write` and `/implement` thread the values into every tracker create. New `/gate-check` probe #25 `task-tracking-workspace-binding-present` hard-fails tracker mode without a populated sub-section (vacuous on mode-none and on custom adapters). One-time migration script `scripts/migrate-task-tracking-add-workspace.ts` (dry-run only; emits unified diff to stdout for `patch -p1`). Dogfood: this repo's `CLAUDE.md` carries `### Linear` with `team: STE` + `project: DPT — Dev Process Toolkit`. (STE-117)
- **STE-118 — Auto-attach Linear project milestone in `/spec-write` + `/implement`.** New shared helper `attachProjectMilestone(provider, project, milestoneName, ticketId)` at `adapters/_shared/src/attach_project_milestone.ts` runs list → find-or-create → attach → verify-round-trip; mismatch raises `MilestoneAttachmentError` (NFR-10 canonical shape) so a silently-dropped Linear param never goes unnoticed. Idempotent on re-attach. Companion `planFileHeadingToMilestoneName(planFilePath)` strips the optional `{#M<N>}` anchor and preserves em-dash byte-for-byte (matching the M27 round-trip precedent). `/spec-write` invokes after `Provider.sync(spec)` returns the freshly-allocated tracker ID; `/implement` Phase 1 step 0.f invokes after the claim verification (idempotent, vacuous on archived FRs and `mode: none`). New `/gate-check` probe #26 `tracker-project-milestone-attached` (deps-injected `getIssue`) asserts `projectMilestone.name` byte-equals the canonical local heading; missing or mismatched binding hard-fails with both names rendered (em-dash drift visible) plus a remedy pointing at the `--rename-milestone M<N>` escape hatch. Vacuous on mode-none, archived FRs, FRs without a tracker block, and FRs whose plan file is missing (probe #27 owns that). M30 backfill verified: STE-115 + STE-116 carry `projectMilestone: "M30 — Stale doc references"` (Linear milestone object id `a890fdb0-0b5e-4683-9cdc-21d2f71b5fe5`). (STE-118)
- **STE-119 — Pre-allocation milestone-number guard + collision probe.** New mode-agnostic shared helper `nextFreeMilestoneNumber(specsDir, changelogPath?)` at `adapters/_shared/src/next_free_milestone_number.ts` runs a three-way scan (active `specs/plan/M<N>.md`, archived `specs/plan/archive/M<N>.md`, CHANGELOG `M<N>` references) and returns `{ next: max(union)+1, sources: { active, archived, changelog } }`. Gap-preserving (`max+1`, never reuses gap numbers). CHANGELOG scan is best-effort: missing / empty / no-M-references all return `[]` cleanly. `/spec-write` invokes before claiming any new `M<N>`; refuses with NFR-10 canonical shape (showing all three source breakdowns and the proposed next-free number) when the user explicitly types a taken `M<N>`. New `/gate-check` probe #27 `frontmatter-milestone-not-archived` walks every active FR and hard-fails three kinds of drift: (a) collision — active FR's `milestone:` points at an archived plan file (the post-edit catch for the M28 partial-`ls` bug), (b) orphan — milestone matches no plan file at all, (c) malformed — `milestone:` frontmatter missing entirely. Archived FRs and FRs whose milestone matches an active plan file pass. Mode-agnostic. (STE-119)

### Changed

- **Adapter contract: `upsert_ticket_metadata` widened.** `docs/tracker-adapters.md` Operations table grows `team?` / `project?` columns with the per-adapter required-on-create rules and an "Adapter authors" callout instructing out-of-tree adapters to forward both fields even when their tracker has no equivalent concept (silently dropping them masks failed bindings later). `adapters/linear.md` `upsert_ticket_metadata` row + Operations section detail the new flow: on create, both fields are resolved from call argument or `### Linear` sub-section, and the call is rejected with NFR-10 canonical shape if neither source supplies a value; on update (existing `id`), neither is forwarded (Linear cannot reassign team/project on an existing issue without explicit operator intent). `adapters/jira.md` documents `project` required-on-create per the Jira API requirement and notes `team` is silently dropped if forwarded. (STE-117)
- **`docs/patterns.md` § Schema L gains a "Workspace binding sub-sections" subsection** codifying the closed key set, parser rule, vacuous-on-mode-none semantics, and em-dash UTF-8 invariant. Migration helper pointer added. (STE-117)
- **`/gate-check` probe inventory grows by three.** Probes #25 / #26 / #27 registered with full row metadata and corresponding test files (`tests/gate-check-task-tracking-workspace-binding-present.test.ts`, `tests/gate-check-tracker-project-milestone-attached.test.ts`, `tests/gate-check-frontmatter-milestone-not-archived.test.ts`) per the STE-82 probe-authoring contract. (STE-117 / STE-118 / STE-119)

Total test count at release: 937 tests, 0 failures, 0 errors.

## [1.32.0] — 2026-04-27 — "Re-shelve"

M30 cleans up plugin-side docs that encoded shipped-milestone history in their filenames and prose. Two FRs: STE-115 renames history-coupled doc filenames (`v2-layout-reference.md` → `layout-reference.md`, `fr-39-sync.md` → `ac-sync.md`) and rewrites every inbound reference on active surfaces with a strict forward-grep gate; STE-116 sweeps shipped-state framing out of doc bodies and SKILL.md preambles (e.g., "v2 is the only supported layout", "v2 conformance probes", "Pre-M18 archives... until STE-61's one-time rewrite lands") into present-tense current-state prose. AC citations that explain *current* behavior (e.g., `(AC-STE-60.1)`, `STE-22`, `STE-58`) are preserved unchanged — they are load-bearing for debugging. Surviving `v2` mentions are exclusively filesystem identifiers (`tests/fixtures/v2-minimal/`, `mode-none-v2-migration` snapshot). Bundled bookkeeping fix: `specs/requirements.md` "Latest shipped release" line jumps from a stale `v1.30.0` to `v1.31.0` (M27 ship-milestone gap caught by the root-hygiene baseline gate).

### Changed

- **STE-115 — Rename history-coupled doc filenames + fix inbound links.** `git mv plugins/dev-process-toolkit/docs/v2-layout-reference.md → layout-reference.md` and `fr-39-sync.md → ac-sync.md` (history preserved per file). 11 inbound references rewritten across plugin `docs/*.md`, plugin `skills/**/SKILL.md`, plugin `templates/CLAUDE.md.template`, root `README.md`. Out-of-scope by design: `**/archive/**` and `CHANGELOG.md`. Forward grep gate (`rg 'v2-layout-reference|fr-39-sync' plugins/dev-process-toolkit/ --glob '!**/archive/**' --glob '!CHANGELOG.md'` and same across `README.md` + root `specs/{requirements,technical-spec,testing-spec}.md`) returns zero hits; double-check pass confirms every cited new path resolves on disk and every relative markdown link in touched files resolves under the repo root.
- **STE-116 — Doc body prose cleanup.** Editorial pass across 17 active surfaces (plugin docs + SKILL.md files + CLAUDE.md.template) drops migration-era v1/v2 framing ("v2 is the only supported layout", "v2 file-per-FR layout", "v2 conformance probes" → "Conformance Probes", "v2 mode" / "v2 tracker mode" / "v2 projects" → drop, "(v2, M13)" / "(v2, STE-22)" / "(M13, v1.16.0)" → drop the version stamps, "v2 layout introduces" / "Two implementations ship at v1.16.0" / "Ships at v1.17.0" → present tense). "Pre-M\d+", "pre-STE-\d+", "post-STE-\d+", "until STE-\d+'s one-time", and "Pre-v1.21.0" historical noise dropped where it described one-time migrations now complete. AC citations like `(AC-STE-60.1)`, `M18 STE-60 AC-STE-60.4`, `(STE-58)` preserved unchanged. `docs/ac-sync.md` retitled from "STE-17 — Bidirectional AC Sync" to "Bidirectional AC Sync" (the `(STE-17)` citation moves into the lead paragraph, preserving debugging-pointer semantics). One stale monolithic `plan.md` reference at `docs/sdd-methodology.md:52` ("Each milestone in `plan.md` defines:") rewritten to `specs/plan/<M#>.md` — pre-existing prose that surfaced under the editorial pass; bundled in M30's spirit.
- **`specs/requirements.md` baseline.** "Latest shipped release: `v1.30.0 ('Loudly')`" → `v1.31.0 ('Polyglot')`. M27 ship-milestone landed v1.31.0 in `plugin.json` + `marketplace.json` + `CHANGELOG.md` + `README.md` but missed `specs/requirements.md`'s overview line (root-hygiene gate caught it on M30's baseline run, AC-STE-59.5 sub-check (b) "Version/status freshness").

Total test count at release: 861 tests, 0 failures, 0 errors.

## [1.31.0] — 2026-04-25 — "Polyglot"

M27 closes the Dart/Python parity gap in `/docs` packages-mode signature extraction. STE-72 shipped mechanical extraction for TypeScript only (`typedoc → ts-morph → regex-fallback`); Flutter and Python projects fell through to regex-fallback with a "manual review advised" banner — load-bearing for the NFR-22 anti-hallucination invariant, but degraded against TS. Three FRs add per-stack chains: a bundled `package:analyzer` Dart helper (STE-103), the user-installed `griffe` CLI for Python (STE-104), and the cross-cutting integration glue (STE-105) — toolchain probe shared between `/setup` and `/gate-check`, `/setup` stack-adaptive prompt, `/gate-check` probe #24 to catch "tool present at setup, gone now" drift, plus the Schema Z `Strategy` enum widening. Total test count: 815 → 861 (+46 running tests, plus 8 conditionally-skipped Python happy-path tests gated by `describe.skipIf(!hasGriffe)`).

### Added

- **STE-103 — Dart/Flutter signature extraction strategy via `package:analyzer`.** New bundled Dart helper at `adapters/_shared/dart/extract_signatures.dart` (~150 LOC) walks `lib/**/*.dart` via `package:analyzer ^7.0.0` and emits `ModuleSignatures[]` JSON to stdout. `signature_extractor.ts` adds the `dart-analyzer` strategy with detection (`pubspec.yaml` + `which dart`), first-use `pub get` against the bundled `pubspec.yaml`, and 60s subprocess timeouts. The whole signature_extractor refactors from a linear `typedoc → ts-morph → regex` chain to stack-aware dispatch — TS / Dart / Python detected independently, each running its own preferred-tool chain, results concatenated. Failure modes (missing dart, pub get failure, non-zero exit, invalid JSON, non-array JSON) emit AC-STE-72.5-shape warnings and fall through to regex-fallback for that stack while preserving any other stack's modules. 5 fixture files cover functions, generic classes, enums, private filtering, and mixin/extension squashing into kind="class". 12 new tests (7 happy-path gated by `describe.skipIf(!hasDart)`, 5 fallthrough using stub `dart` binaries via the `dartBinary` / `dartHelperDir` injection points).
- **STE-104 — Python signature extraction strategy via `griffe`.** New `griffe` strategy in `signature_extractor.ts` invoking the user-installed `griffe` CLI directly (no bundled helper — griffe is one `pip install griffe>=0.40.0` away). 6-tier `derivePackageName` precedence (`pyproject.toml` `[project].name` → `[tool.poetry].name` → `setup.cfg [metadata].name` → `setup.py setup(name=...)` regex → first `__init__.py`-bearing dir under projectRoot or src/, sanitized via `^[A-Za-z_][A-Za-z0-9_]*$` so a hostile or accidental directory name cannot reach the `griffe dump <pkg>` argument array). New `griffeJsonToModuleSignatures()` translator flattens griffe's recursive `module → members` tree into Schema Z's flat shape — class members live inside the class signature (mirroring TS+Dart strategies), and the kind mapping squashes Enum subclasses → `"enum"`, Protocol subclasses → `"interface"`, attributes with `TypeAlias` annotation or PEP 695 `type-alias` kind → `"type"`. Public-private filter via `_`-prefix with dunder allowlist. 5 fixtures cover functions, dataclasses, enums, private filtering, and PEP 544 + PEP 695 surfaces. 18 new tests (7 happy-path gated by `describe.skipIf(!hasGriffe)`, 5 fallthrough using stub binaries, 7 translator unit tests covering the kind-mapping decision tree without the griffe binary, plus 1 hostile-name pkg derivation guard).
- **STE-105 — `/setup` toolchain probe + `/gate-check` probe #24 + Schema Z enum widening.** New `adapters/_shared/src/toolchain_probe.ts` exports `probeToolchains(projectRoot): ToolchainStatus` shared between `/setup` (decide which strategy to record) and `/gate-check` (verify the recorded strategy still applies). Detection: typedoc via PATH or `node_modules/.bin/typedoc`; dart and griffe via PATH lookup + `--version` output check (10s timeout). `/setup` step 7d prompt 2 becomes stack-adaptive — TS-only branch unchanged, Dart and Python branches surface the missing-tool install command inline, mixed-stack lists each stack's status. `/setup` writes `docs/.dpt-docs-toolchain.json` recording the per-stack preferred strategy when `packages_mode == true`. New `/gate-check` probe #24 `signature-strategy-honors-setup` (`adapters/_shared/src/signature_strategy_honors_setup.ts`) reads that file and asserts each non-fallback recording still maps to a present toolchain via `probeToolchains` — vacuous on pre-M27 projects (no recorded preference), vacuous on `regex-fallback` recordings (no degradation possible), GATE FAILED with NFR-10 shape carrying the per-stack install command (`npm install --save-dev typedoc` / Dart SDK from https://dart.dev/get-dart / `pip install griffe>=0.40.0`) when a recorded preferred tool is missing now. Schema Z `Strategy` enum widens to `"typedoc" | "ts-morph" | "dart-analyzer" | "griffe" | "regex-fallback"` in `adapters/_shared/src/signature_extractor.ts`, `specs/technical-spec.md` (Schema Z prose), and `docs/docs-reference.md` (cross-references + new sections on stack-aware dispatch, dart-analyzer integration, griffe integration + translator kind-mapping, CI / local-dev expectations). 19 new tests (10 toolchain_probe unit, 12 gate-check probe including SKILL.md registration check).

### Changed

- **`signature_extractor.ts` strategy resolution.** The pre-M27 linear `typedoc → ts-morph → regex-fallback` chain is replaced by stack-aware dispatch: `detectStacks` flips a flag per detected stack root file, then each chain runs independently; mixed-stack repos concatenate results. Backwards-compatible for TS-only projects (existing typedoc cross-check + ts-morph signatures unchanged); the AC-STE-72.5 dart-fixture test is pinned with `dartBinary: null` so it preserves the regex-fallback assertion under the new dispatch.

Total test count at release: 861 tests, 0 failures, 0 errors.

## [1.30.0] — 2026-04-25 — "Loudly"

M29 closes the silent-feature-drop failure mode that made the v1.29.0 dogfood smoke tests miscarry on a fresh Bun project. Eight FRs surfaced from two consecutive smoke runs (2026-04-25 morning and afternoon, against `../dpt-test-project`): `/setup` self-aborted on `.claude/settings.json` and `.mcp.json` writes and silently swallowed the failures (F1, F2); the `## Docs` section was dropped (F4); the agent collapsed Q&A and verification under one "do not prompt" rule (F3, F5, F6); the `/setup` outputs leaked into the first feature PR because nothing committed them (F7); `/spec-write` emitted `id:` in tracker mode (F8); `/spec-archive` left `requirements.md` traceability links pointing at the live path after the FR moved to archive (F9); a Bun-stack scaffold-verify gap left `bun test` exiting 1 on a fresh project (Run 2 F1/F4); and `/setup` wrote five non-canonical Schema L keys when prompted with "team and project references" (Run 2 F2). Each is addressed by a load-bearing prose edit, a new helper, and a new `/gate-check` probe so the regression class is caught at gate-time on every future run. Total test count: 727 → 815 (+88).

### Added

- **STE-109 — `/setup` offers a bootstrap commit for its outputs.** New skill Phase 8b stages the canonical /setup output set (`CLAUDE.md`, `.claude/settings.json`, `.mcp.json` if written, the three root spec files, `specs/plan/M1.md`, plus `.gitkeep` stubs for empty `specs/frs/{,archive/}` + `specs/plan/archive/`) and produces a single `chore: bootstrap dev-process-toolkit (v<plugin-version>)` commit. Autonomous mode default-applies; interactive mode prompts `(y/n/edit)`. Pre-flight refuses to commit if the working tree carries unrelated changes (NFR-10 shape). New gate-check probe #22 `setup-bootstrap-committed` (`adapters/_shared/src/setup_bootstrap_committed.ts`) hard-fails when toolkit-managed CLAUDE.md is in the working tree but uncommitted; uses `execFileSync` array form to eliminate the shell-quoting surface. New `## After /setup` SKILL.md section documents follow-up commit conventions for re-runs.
- **STE-113 — `/setup` Bun-stack guidance for `bun test` zero-match exit 1.** Bun's `bun test` has no `passWithNoTests` flag — empty test directories exit 1 and kill the very first gate-check after `/setup`. New `examples/bun-typescript.md` documents the layout, the canonical gate command (`bunx tsc --noEmit && bun test`), the `tests/.placeholder.test.ts` workaround with marker comment `// generated by /dev-process-toolkit:setup — Bun zero-match workaround (see examples/bun-typescript.md)`, and the Bun permissions row from `templates/permissions.json`. SKILL.md step 2b splits the previously-collapsed "TypeScript/Node" bullet so Bun gets its own pointer; step 2c grows a Bun-specific scaffold-verify branch that writes the placeholder file before running the gate. New gate-check probe #20 `bun-zero-match-placeholder` (`adapters/_shared/src/bun_zero_match_placeholder.ts`) hard-fails Bun projects (detected via `bun.lock`) that have no `*.test.ts` files outside `node_modules/` AND no source carries the marker comment. Marker scan is bounded to `*.{ts,tsx,js,mjs,cjs,md}` files ≤64 KB so the probe stays fast on large projects. Vacuous on non-Bun projects.
- **STE-114 — `/setup` Schema L canonical-key enforcement.** `docs/patterns.md` § Schema L gains a "Canonical keys" subsection codifying the closed set as exactly `{mode, mcp_server, jira_ac_field, branch_template}`; tracker-specific metadata (project IDs, team names) belongs under sub-sections like `### Linear` or in adapter config — never as Schema L keys at the top level. New gate-check probe #21 `task-tracking-canonical-keys` (`adapters/_shared/src/task_tracking_canonical_keys.ts`) parses `## Task Tracking` line-by-line and hard-fails any non-canonical top-level key; sub-section contents are scoped out (the closed-set rule applies only to the top level). One-time migration helper at `scripts/migrate-task-tracking-canonical.ts` (dry-run only — outputs a unified diff via LCS-aware renderer; operator pipes to `patch -p1` if they want to apply). Skill SKILL.md step 7b explicitly references the closed-set rule.

### Changed

- **STE-108 — `/setup` autonomous-mode discipline.** SKILL.md is reorganized so every step carries one of three annotations: `verification:` (runs unconditionally regardless of prompt mode — `git status` baseline, `bun --version`, `linear list_teams`), `default: <value>` (proceeds with the named value when no answer is supplied; appends a `## /setup audit` entry naming the step + value + reason), or `requires-input: <reason>` (refuses to proceed without an answer; aborts non-interactive runs with NFR-10 canonical shape naming the step and the missing input). Step 7b (tracker mode opt-in) is `requires-input:` — even autonomous runs MUST pass a tracker mode; the skill never infers one. New helper `adapters/_shared/src/setup/audit_log.ts` exposes `appendAuditEntry(claudeMdPath, entry)`; bullet rendering uses `JSON.stringify` for both `value` and `reason` so embedded quotes round-trip correctly. New gate-check probe #19 `setup-audit-section-presence` (`adapters/_shared/src/setup_audit_section_presence.ts`) hard-fails toolkit-managed CLAUDE.md (carries the `<!-- generated by /dev-process-toolkit:setup -->` marker) when default-applied step outcomes are visible (`branch_template:` populated or `## Docs` block present) but the audit section is missing. The marker is the load-bearing distinction between hand-written and toolkit-managed CLAUDE.md files for probes #19 and #22. `templates/CLAUDE.md.template` carries the marker as the first line so downstream projects inherit it.

### Fixed

- **STE-106 — `/setup` reliably writes `.claude/settings.json` + `.mcp.json` (or aborts loudly).** Drops the "skip if sensitive path" guard around `.claude/` writes (category error — the skill is the canonical writer). New helper `adapters/_shared/src/setup/merge_settings.ts` exposes `canonicalAllowList(template, stack)` and `mergeAllowList(existing, canonical)` — pure functions, dedup-aware, preserves user additions. New canonical allow-list table at `templates/permissions.json` keyed by detected stack (`bun`, `node`, `flutter`, `python`, `generic`); adding a new stack = adding a row. Skill prose moves both writes from "best-effort" to "required, abort on failure" — any sandbox refusal / permissions / ENOSPC error emits an NFR-10-shape error naming the file and exits non-zero. Pre-existing `.claude/settings.json` is parsed and merged (malformed JSON aborts loudly, never silently rewrites). New gate-check probe #17 `setup-output-completeness` (`adapters/_shared/src/setup_output_completeness.ts`) hard-fails when CLAUDE.md `## Task Tracking` declares `mode: <tracker>` but `.mcp.json` is missing or has no matching `mcpServers.<adapter>` entry; vacuous in `mode: none`.
- **STE-107 — `/setup` always emits `## Docs` section in CLAUDE.md.** Closes the silent-feature-drop where /setup omitted the section entirely when not asked about docs mode, leaving `/docs` a no-op. SKILL.md step 7d now writes the section unconditionally — interactive mode lands the user's answers; autonomous mode default-applies all-false. `templates/CLAUDE.md.template` carries the literal `## Docs` block with all-false defaults so the skill's own template advertises the canonical shape. New gate-check probe #18 `claudemd-docs-section-present` (`adapters/_shared/src/claudemd_docs_section.ts`) hard-fails any CLAUDE.md missing the section; HTML-comment-stripped scan so a commented stub doesn't satisfy the contract. Updates `tests/claude-md-template-docs-stub.test.ts` to assert the new contract (literal heading + lowercase-literal `false` defaults) — the pre-M29 STE-68 commented-stub rule is superseded. Backward compat preserved at the read side: `readDocsConfig` returns all-false for absent sections (legacy projects unchanged).
- **STE-110 — `/spec-write` omits `id:` ULID frontmatter in tracker mode.** Closes the smoke-test regression where /spec-write emitted `id: 01KQ...` on tracker-mode FR files despite STE-86's bimodal-identity contract. SKILL.md step 0b explicitly branches FR-frontmatter generation: `mode: none` → `id: fr_<26-char ULID>` + no `tracker:` block; tracker mode → omit `id:`, emit compact `tracker: { <mode>: <tracker-id> }` (the verbose `{ key, id, url }` shape is forbidden). Gate-check probe #13 `identity_mode_conditional` severity flipped warning → **error** (`adapters/_shared/src/identity_mode_conditional.ts`) — now that the regression source is closed, future drift hard-fails rather than slipping through as a `GATE PASSED WITH NOTES`. Existing tracker-mode FRs with `id:` are flagged for actionable cleanup. Behavior covered by the existing `tests/gate-check-identity-mode-conditional.test.ts` six-fixture suite plus a new severity-flip case.
- **STE-111 — `/spec-archive` updates traceability links to the archive path.** Closes the smoke-test failure where `specs/requirements.md` traceability rows kept linking `frs/STE-102.md` after the FR moved to `frs/archive/`. New helper `adapters/_shared/src/spec_archive/rewrite_links.ts` exposes `rewriteArchiveLinks(repoRoot, frId)` — pure string replace `frs/<id>.md` → `frs/archive/<id>.md` across `specs/requirements.md`, every `specs/plan/*.md`, every `specs/plan/archive/*.md`, and `CHANGELOG.md` (scoped to lines above the first dated `## [X.Y.Z] — YYYY-MM-DD` header — released sections are frozen per AC-STE-111.6). Both Markdown link forms (`](frs/X.md)`, `](./frs/X.md)`) and bare path mentions are covered. Atomic with the `git mv` and frontmatter flip in `/spec-archive`'s single commit. Orphan FRs (no references anywhere) yield an empty rewrite, no error. New gate-check probe #23 `traceability-link-validity` (`adapters/_shared/src/traceability_link_validity.ts`) hard-fails any `frs/<id>.md` reference in `specs/requirements.md` or active plan files that doesn't resolve to a real file (live or archived).

Total test count at release: 815 tests, 0 failures, 0 errors.

## [1.29.0] — 2026-04-25 — "Runbook"

M28 closes the misinterpretation failure mode that caused M26's dogfood mistake — the `/implement` skill's `Provider.claimLock` / `Provider.releaseLock` / `Provider.getTicketStatus` references read as abstract TypeScript API the LLM-as-runtime couldn't dispatch on, combining with the "Do NOT call raw `mcp__<tracker>__save_issue`" forbidden-rule into "make zero tracker writes" (M26 shipped 8 FRs with 0 claim/release transitions; only manual user observation triggered the 16-call backfill). Single-FR mini-milestone (STE-101).

### Added

- **STE-101 — /implement Phase 1 tracker-claim runbook + Phase 1-exit self-check.** `docs/implement-tracker-mode.md` adds two adapter-agnostic runbook sections: **§ Claim runbook** (4-step decision routing — `claimed` / `already-ours` / `taken-elsewhere` / `already-released` — through-In-Progress hop per STE-65) and **§ Release runbook** (pre-state assertion narrowed to In Progress OR Done per STE-84, post-release verify with silent-no-op trap on missing `updatedAt` / `completedAt` advance). `skills/implement/SKILL.md` step 0.c, Phase 4d step (b), and Phase 4d step (c) replace the abstract Provider API references with runbook pointers — semantics unchanged, operational form readable for the LLM-as-runtime. New **step 0.e "Claim verification"** (Phase 1-exit self-check, tracker-mode only): re-fetch via `mcp__<tracker>__get_issue(<id>)` and assert `status == status_mapping[in_progress]` AND `assignee == currentUser`; mismatch → NFR-10 hard-refusal that blocks Phase 2 entry. `mode: none` skips it (LocalProvider's `local-no-tracker` sentinel makes the assertion vacuous). Forbidden-rule prose rewrites from "Route through `Provider.claimLock` / `Provider.releaseLock`" to "Tracker writes during /implement are exactly the calls in the Claim and Release runbooks. Other tracker writes mid-flow … are forbidden." Multi-tracker compat: both runbooks use `<tracker>` placeholder with per-tracker concrete tool calls living in `adapters/<tracker>.md` § Tool surface — no `mcp__linear__` / `mcp__atlassian__` baked into runbook prose. New `tests/implement-tracker-claim-runbook.test.ts` (25 prose-shape assertions per STE-82 contract, covering AC-STE-101.7 (a)-(e)). New `tests/_skill-md.ts` shared `rulesBlock` helper (eliminates the DRY violation with `tracker-write-routing-rules.test.ts`). `tracker-write-routing-rules.test.ts` AC-STE-87.3 assertions updated to match the M28 prose rewrite while preserving STE-87.3's original intent (rule still names `mcp__<tracker>__save_issue` / `transition_status`, scopes to in-flight or mid-flow work, allows reads, cites STE-65). **What this FR does NOT solve:** the LLM remains the only enforcement mechanism — stronger gates (pre-commit hooks, CI checks, Claude Code skill-invocation hooks) are tracked in M28's Out-of-scope list.

Total test count at release: 727 tests, 0 failures, 0 errors.

## [1.28.0] — 2026-04-25 — "Subtraction"

M26 deletes shipping surface that exists to protect a user base that does not exist. The plugin has zero external installs (per the working `project_no_users_yet.md` framing); every "transition window," "lenient-on-migrated-plans," "pre-M12 backward-compat," and "Linear V1 SSE retirement" surface was overhead. Eight FRs across three phases (deletions, prose rewrites, one portability test extension) — net ~600 LOC code removed and ~700 lines of doc prose either deleted or rewritten from transition-state framing into final-state framing. Total test count drops for the first time in the project's history (704 → 702): a feature, not a regression.

### Removed

- **STE-93 — Linear V1 SSE migration code + docs (D1).** Drops the 2026-05-11 V1 SSE shutdown warning, the `## Linear SSE retirement migration` section in `docs/setup-tracker-mode.md` (AC-STE-9.9 entirely), the `Endpoint migration (AC-30.9)` section in `adapters/linear.md`, and the SSE-retired callout in `docs/tracker-adapters.md`. `/setup` runtime no longer detects the V1 endpoint or offers the dry-run V1→V2 migration. `.mcp.json` already points at V2 (verified iteration 1); a future user who somehow ends up with V1 in `.mcp.json` gets an unhelpful tool-list error rather than a guided migration — acceptable given no users exist. `specs/technical-spec.md §5` drops the "deprecated (shutdown 2026-05-11)" clause; `specs/requirements.md:7` "Latest shipped release" pointer bumped to v1.27.0 ("Backfill") as a baseline correction (M25 ship-omission).
- **STE-94 — `strip_ulid` migration tool (D2).** `rm -rf adapters/_shared/src/migrations/` (3 files: `strip_ulid.ts`, `strip_ulid.cli.ts`, `strip_ulid.test.ts`). The tool was a one-shot M21 STE-86 helper that already ran on the maintainer's archive (commit af6d739); no pre-M21 projects exist outside this repo. Test count: 704 → 691 (−13 from `strip_ulid.test.ts`). Dead-surface reduction.
- **STE-95 — Orphan MCP fixtures + dead frontmatter exports (M11 + M18).** Two unrelated dead-code categories collapsed into one commit (same shape — delete-only, no replacement, no live consumers). Removes `tests/fixtures/mcp/linear/{get_issue, get_issue_empty_ac, update_issue}.json` (introduced for "FR-35 AC parser boundary" but never opened by a live test) and the `parseFrontmatterFlat` + `setTrackerBinding` exports plus their helpers (`extractTrackerMap`, `yamlQuoteIfNeeded`, `rewriteTrackerBlock`) from `adapters/_shared/src/frontmatter.ts`. `setTrackerBinding` was the FR-58 binding writer that `/setup --migrate` was meant to call but doesn't (the flow uses raw CLAUDE.md rewriting instead). Test count: 691 → 682 (−9).

### Changed

- **STE-96 — Strip transition-state framing (D3 + D4).** Drops "no v1 → v2 migration path" disclaimers in `docs/sdd-methodology.md`, `docs/adaptation-guide.md`, `skills/setup/SKILL.md` and the STE-60 → STE-61 transition-window framing on `/gate-check` probe #1. `skills/gate-check/SKILL.md` probe #1 rewritten as a strict-only contract ("Every base name must equal `Provider.filenameFor(spec)`"); cross-coupled prose test in `tests/gate-check-filename-frontmatter-match.test.ts` updated to assert the new contract instead of the old "AC-STE-61.5 / byte-for-byte / legacy fr_<ULID>.md" trio. `docs/patterns.md` Pattern 23 drops the "Superseded-by M18 STE-60 + M21 STE-76" callout and the matching transition annotation in the invariants list.
- **STE-97 — Final-state prose sweep (D5 + L10).** 26 occurrences of "pre-M12 / pre-M14 / pre-M18" framing rewritten across `plugins/dev-process-toolkit/docs` and `plugins/dev-process-toolkit/skills`. Pattern: "pre-M12 body runs unchanged" → "`mode: none` branch runs unchanged"; "pre-M14 free-form / by-ULID code path / contract" → functional framing; Pattern 9 "Backward-compat invariant (pre-M12)" → "Mode-none branch contract". `skills/gate-check/SKILL.md` probe #2 simplifies the inline `STE-76 AC-STE-76.1` citation; probe #6 rewrites "post-migration cross-cutting files" as "cross-cutting spec files." `docs/patterns.md:533/537` and `docs/fr-39-sync.md:104` retained per the FR Notes' historical-narrative-essay exception (Pattern 25 / Audit-trail essays describe what was retired, not stale framing). Probe-parity gate (`tests/probe-parity.test.ts`) held throughout.
- **STE-98 — `/setup --migrate` reframed as mode switching (D6).** Drops "atomicity guarantees / rollback prompts / migration ceremony" framing from `skills/setup/SKILL.md § 0b` and `docs/setup-tracker-mode.md § /setup --migrate entry`. CLI flag stays `--migrate` (operator muscle memory); the code's atomicity-by-construction is preserved. New failure path is "rerun from a clean working tree." Refusal copy updated: "Mode switch must change mode" instead of "Migration must change mode."
- **STE-99 — NFR-2 in `requirements.md` rewritten as live forward-compat constraint (D7).** Heading "Backward Compatibility" → "CLAUDE.md Schema Stability." Drops v1.7.0 / v1.8.0 / v1.15.0 specific compatibility pins (18+ releases stale). New text codifies what the plugin actually guarantees today: schema is forward-compat within a major version; absence of the Schema L block is the canonical mode-none form. Chose rewrite over delete-and-renumber to avoid cascade churn through `testing-spec.md` / `technical-spec.md` cites of NFR-21 / NFR-22.

### Added

- **STE-100 — Portable `bun run` paths in docs + extended portability test scope (M17).** Two consumer-installable docs (`docs/setup-tracker-mode.md` Jira AC discovery step, `docs/tracker-adapters.md` adapter helper template) prefixed with `${CLAUDE_PLUGIN_ROOT}/` so copy-paste from a consumer install doesn't run from project root where `adapters/` doesn't exist. `tests/skill-path-portability.test.ts` extended to scan `plugins/dev-process-toolkit/docs/*.md` with the same predicate that already guards `skills/**/SKILL.md`. Test count: 681 → 702 (+21 from per-file iteration over the docs/ tree).

Total test count at release: 702 tests, 0 failures, 0 errors.

## [1.27.0] — 2026-04-24 — "Backfill"

M25 sweeps the visible-staleness items the PR #4 ship-readiness audit surfaced: skill enumerations, version pins, archived-plan metadata, and 22 archived plans whose `status:` had drifted off canonical. Adds `/gate-check` probe #16 (archive plan-status invariant) plus the `/implement` Phase 4 prose that prevents future drift. No interface changes, no breaking changes — five mechanical FRs landing as one PR commit. Five FRs (STE-88, STE-89, STE-90, STE-91, STE-92).

### Added

- **STE-92 — Archive plan-status normalization + `/gate-check` probe #16.** New `/gate-check` probe #16 "Archive plan-status invariant" at `adapters/_shared/src/archive_plan_status.ts` walks every `specs/plan/archive/M*.md` and asserts frontmatter `status: archived` AND a non-null `archived_at` ISO-8601 string. Drift → **GATE FAILED** with `file:line — reason` notes in NFR-10 canonical shape. Backfill commit normalized 22 of 24 archived plans (M1–M11, M16, M18, M19, M20, M21, M22, M23 + M12–M15 archived_at fill) — the probe ships green. Dogfood: this would have caught the M20/M21/M23/M24 drift at gate time. STE-82-compliant integration test at `tests/gate-check-archive-plan-status.test.ts` with positive + 5 negative cases (status: active / complete / draft / archived_at null / archived_at absent / archived_at bare-key) plus a multi-violation aggregation case.

### Changed

- **STE-88 — CLAUDE.md skill enumeration fix.** `CLAUDE.md:15` drops the 12-skill name enumeration in favour of `→ 14 slash commands`, matching `README.md`'s phrasing. Future skill additions only nudge the count rather than invalidating the list.
- **STE-89 — Stale version pin sweep in `docs/`.** `docs/skill-anatomy.md:179` rewritten as final-state prose ("No skills in this plugin use this frontmatter…") with no version pin or skill count. `docs/adaptation-guide.md:111` rewritten the same way ("The plugin ships exactly one agent:"). `docs/parallel-execution.md:31`'s `As of v1.13.0` pin is preserved — it dates a concrete behavior change and is out of scope.
- **STE-90 — `M24.md` archived-plan metadata refresh.** `specs/plan/archive/M24.md` frontmatter flipped `status: active` → `archived` with `archived_at: 2026-04-24T19:54:51+04:00` (the git-mv commit time). Lines 10–11 prose updated to "**Release target:** v1.26.0. **Codename:** \"Symmetry\"." and "**Status:** shipped 2026-04-24 as v1.26.0 \"Symmetry\"." — body unchanged.
- **STE-91 — README workflow advertisement for `/docs` + `/ship-milestone`.** README's command table now advertises `/docs` (alongside the documentation/verification skills) and `/ship-milestone` (after `/pr` at the release step). Restores parity with the line-3 "14 commands" advertised count.
- **STE-92 — `/implement` Phase 4 prose update.** `skills/implement/SKILL.md:236` § Milestone Archival now flips the closing milestone's `specs/plan/<M#>.md` frontmatter `status: active` → `status: archived` and sets `archived_at` to the same timestamp used for the FR flips, in the **same atomic commit** as the FR moves and the plan `git mv`. Prevents future drift from the source — the probe is the read-side; this is the write-side. Locked by 3 new prose tests in `tests/implement-phase4-close.test.ts`.

Total test count at release: 704 tests, 0 failures, 0 errors.

## [1.26.0] — 2026-04-24 — "Symmetry"

M24 completes STE-54's half-finished active/archive symmetry and closes three M23-dogfood paper cuts that deterministic checks couldn't catch. Two new `/gate-check` probes (active-side ticket-state drift + guessed-tracker-ID scan), three skill-local `## Rules` additions (tracker-write routing + conversational-leak rule), and one additive Provider widening. One FR (STE-87).

### Added

- **STE-87 — /gate-check active-side drift + guessed-tracker-id probes + prose rules.** New `/gate-check` probe #14 "Ticket-state drift — active side" mirrors probe #8 symmetrically: for every `specs/frs/*.md` (non-archive) with `status: active` + a bound tracker ref, `Provider.getTicketStatus(<tracker-ref>)` must report `in_progress` AND assignee matching `currentUser`. Mismatch → **GATE FAILED** naming ULID + tracker ID + observed vs. expected status + assignee. Tolerates the STE-28 `already-ours` shape (observed state, not call-history). Skipped for `mode: none` via the `local-no-tracker` sentinel — same carve-out as probe #8. Completes STE-54's M15-era pair that stopped at archive-side coverage; M23's own `/implement` dogfood skipped `claimLock` entirely and then patched via a direct `mcp__linear__save_issue`, bypassing STE-65's `Backlog → Done` guardrail. New `/gate-check` probe #15 "Guessed tracker-ID scan": for each active FR with a bound `tracker.<key>`, every `AC-<PREFIX>.<N>` line's prefix must equal the file's own tracker ID. Mismatch → **GATE FAILED** with NFR-10 remedy citing STE-66's `<tracker-id>` substitution convention. Skipped for `mode: none` — short-ULID prefixes are covered by STE-50's existing `ac_prefix` duplicate-scan suite (mutually exclusive scopes). Catches the drafting hazard where an FR is authored with a guessed tracker number before the allocator responds (STE-87's own spec-write session leaked a specific unallocated ID in chat before Linear returned it). New `## Rules` line in `skills/implement/SKILL.md` forbids raw `mcp__<tracker>__save_issue` / `transition_status` / equivalent **write** operations for in-flight FRs during `/implement`; routes through `Provider.claimLock` / `Provider.releaseLock`; `get_issue` reads remain permitted. STE-65's precondition guardrail only fires on the Provider path; the rule ensures that path IS taken. New `## Rules` line in `skills/brainstorm/SKILL.md` and `skills/spec-write/SKILL.md` (verbatim) forbids conversational narration of unallocated tracker IDs — use `<tracker-id>` placeholder (or adapter rendering `STE-<N>` / `PROJ-<N>`) until the allocator returns. STE-66 covers draft files; this rule covers the chat-speech hazard probes cannot scan. Test files: `tests/gate-check-active-ticket-drift.test.ts` (13 cases), `tests/gate-check-guessed-tracker-id.test.ts` (11 cases), `tests/tracker-write-routing-rules.test.ts` (9 cases). Probe authoring contract (STE-82) updated: "Probes 1-15" with explicit test-file cross-references.

### Changed

- **STE-87 Provider widening (additive).** `Provider.getTicketStatus` return type widened from `Promise<{ status: string }>` to `Promise<{ status: string; assignee?: string | null }>` so probe #14 can assert `assignee == currentUser`. `TrackerProvider.getTicketStatus` now forwards `summary.assignee` verbatim; `LocalProvider.getTicketStatus` continues to return the `local-no-tracker` sentinel with `assignee` left undefined (no assignee concept in mode: none). Structurally backwards compatible — existing callers that only read `.status` are unaffected; no adapter driver changes (`TicketStatusSummary.assignee` was already in the driver interface, just stripped at the Provider layer). The FR's original Technical Design said "no runtime code changes"; the widening was backfilled there as part of the spec deviation resolution during implementation.

Total test count at release: 689 tests, 0 failures, 0 errors.

## [1.25.0] — 2026-04-24 — "Bimodal"

M21 strips `id: fr_<ULID>` ceremony from tracker-mode FRs — the tracker ID is the canonical identity; `findFRByTrackerRef` already handles tracker-workspace renames. Schema Q becomes mode-conditional (`id:` required in `mode: none`, absent in tracker mode). The `Provider` interface splits into a base contract + an `IdentityMinter` sub-interface, so accidental `mintId()` calls on tracker-mode code paths now fail as `TS2339` at compile time rather than tribal-knowledge convention. Three FRs (STE-76, STE-85, STE-86).

### Added

- **STE-86 — ULID strip migration tool + bimodal identity probe.** New one-shot migration at `adapters/_shared/src/migrations/strip_ulid.ts` — idempotent, dry-run-capable, line-based surgery (no YAML round-trip) preserving byte-identical output except for the removed line; `temp-file + rename` atomicity per file; first-failure stop keeps partial state small and git-recoverable. Mode-aware safety: archives carrying `tracker: {}` or no `tracker` key are classified as mode-none and skipped byte-identically (NFR-15 mode-scoped Invariant #2 — mode-none identity IS the `id:` value). New `/gate-check` probe 13 `identity_mode_conditional` at `adapters/_shared/src/identity_mode_conditional.ts` — enforces the bimodal invariant forward (mode-none active FRs require `id: fr_<26-char ULID>`; tracker-mode active FRs require its absence). Severity `warning` at ship; follow-up flip to `error` via an in-source `TODO(STE-<follow-up>)` grep anchor. Zero runtime dep on `ulid.ts` (`ULID_REGEX` inlined to preserve scope-3 isolation). STE-82-compliant integration test at `tests/gate-check-identity-mode-conditional.test.ts` with 6 fixtures under `tests/fixtures/probe-identity/` (mode-none-valid, tracker-mode-valid, mode-none-missing-id, mode-none-wrong-id, tracker-mode-has-id, tracker-mode-malformed-id). Probe 2 `Required frontmatter fields` rescoped to the 6 mode-invariant keys (`title`, `milestone`, `status`, `archived_at`, `tracker`, `created_at`); `id` enforcement delegates to probe 13.

### Changed

- **STE-76 — De-ULID tracker-mode FRs.** `specs/requirements.md` NFR-15 rewritten as mode-scoped: tracker-mode identity = tracker ID (filename stem + AC prefix); mode-none identity = short-ULID (6-char tail + filename stem + AC prefix + `id:` value). Invariant #2 (`id: ≡ filename stem`) becomes mode-scoped to `mode: none`; cross-mode symmetry explicitly dropped. `specs/technical-spec.md` Schema Q split into two explicit blocks — `mode: none` (required `id:`) and `mode: <tracker>` (absent `id:`) — each cross-referenced to NFR-15. §4 Provider Interface diagram + code block updated to reflect the STE-85 capability split (Provider base + IdentityMinter sub-interface). `adapters/_shared/src/import.ts` drops the `provider.mintId()` call on the tracker path, stops emitting `id:` in the generated frontmatter, and returns the tracker ID so downstream callers (`claimLock`, resolver) chain without a ULID round-trip; `docs/patterns.md` and `docs/v2-layout-reference.md` prose rewritten to describe bimodal identity instead of the pre-M21 "id: is always in frontmatter" framing. Archive migration atomic commit: 76 tracker-mode archived FRs stripped of `id:` lines via the STE-86 tool; 31 mode-none hybrid archives preserved byte-identical. `specs/requirements.md` §1 Overview bumped to v1.24.0 "Self-Hosted" as a baseline repair — M23's ship missed the §1 line, which had been silently failing the `gate-check-root-hygiene` self-check since 7e951cd.
- **STE-85 — Capability-split `Provider` interface.** `adapters/_shared/src/provider.ts` declares two exported interfaces — `Provider` (base, without `mintId`) and `IdentityMinter` (sub-interface carrying `mintId(): string`). `LocalProvider implements Provider, IdentityMinter` (method body unchanged). `TrackerProvider implements Provider` alone; `mintId()` method + the `import { mintId as mintIdImpl } from "./ulid"` line are deleted, along with the interim STE-76 TODO anchor that pointed to this refactor. Any future `const p: Provider = new TrackerProvider(...); p.mintId();` is a `TS2339` error — the "tracker-mode code never mints a ULID" invariant is now type-enforced rather than convention. The `TrackerProvider.mintId (AC-43.5)` test block is replaced with a prose marker explaining the type-system enforcement and cross-referencing `local_provider.test.ts`. No downstream skill/probe changes required — none of them had access to `mintId()` via a `Provider`-typed value.

Total test count at release: 656 tests, 0 failures, 0 errors.

## [1.24.0] — 2026-04-24 — "Self-Hosted"

M23 ships release hardening surfaced by M20's first self-hosted `/ship-milestone` dogfood run. Two paper cuts that bit the Diátaxis close are now fixed: `/ship-milestone`'s pre-flight refusal #1 no longer misdirects users who ship every FR through single-FR `/implement`, and `TrackerProvider.releaseLock` stops throwing on already-terminal tickets during bulk `/spec-archive`. Two FRs (STE-83, STE-84).

### Changed

- **STE-83 — `/ship-milestone` pre-flight #1 remedy rewrite.** Refusal #1 now probes tracker state via `Provider.getTicketStatus` for each `status: active` FR and emits one of two remedy shapes. When every unshipped ticket is already at the adapter's `status_mapping.done` (typical after per-FR `/implement <FR-id>` runs, which Done-transition each ticket in Phase 4 Close but intentionally leave `status: active` because milestone-scope archival is a separate step), the remedy names `/spec-archive M<N>` as the canonical bulk-archive pre-step. When any unshipped ticket is NOT at canonical Done, the remedy keeps the existing `/implement`-or-reschedule direction. `mode: none` falls through to the genuinely-unshipped branch because `LocalProvider.getTicketStatus` returns the `local-no-tracker` sentinel, which never matches any tracker's `status_mapping.done`. Both shapes exit non-zero and preserve the canonical `Context: milestone=M<N>, unshipped=<count>, skill=ship-milestone` line. `/implement` SKILL.md § Milestone Archival adds a one-sentence cross-reference so future readers understand why single-FR runs legitimately leave `status: active`. New prose-assertion test `tests/ship-milestone-remedy-shape.test.ts` (11 cases) locks both shapes, the `/spec-archive M<N>` literal substring, and the `Context:` line byte-identically across both branches. Full decision matrix: `docs/ship-milestone-reference.md` § Refusal #1 remedy shapes.
- **STE-84 — `TrackerProvider.releaseLock` idempotent-terminal branch.** `Provider.releaseLock` return type tightened from `Promise<void>` to `Promise<"transitioned" | "already-released">` so callers can report aggregate counts without an extra `getTicketStatus` probe (NFR-8 call-budget discipline). `TrackerProvider.releaseLock`: `in_progress` pre-state → `transitionStatus("done")` + `verifyWriteLanded` + return `"transitioned"`; `done` pre-state → return `"already-released"` immediately, no write performed; any other pre-state still throws `TrackerReleaseLockPreconditionError` (STE-65's `Backlog → Done` silent-leap guardrail preserved on the narrowed set `{backlog, unstarted, cancelled, completed}`). `LocalProvider.releaseLock` mirrors: lock-file-present → `"transitioned"` (rm + commit); lock-file-absent → `"already-released"` (silently idempotent). Three call-site prose updates land together: `/implement` Phase 4 Close step (b) names both return values as valid exit paths; `/spec-archive` single-FR Diff Preview shows both release outcomes; `/spec-archive` bulk-archival Diff Preview aggregates the two counts in a `releaseLock summary: <N transitioned, M already-released>` row. STE-54's ticket-state-drift probe (AC-STE-54.3) is unchanged — still reads archive-side tickets and asserts `status_mapping.done`. Six new unit tests (4 `tracker_provider.test.ts` + 2 `local_provider.test.ts`) + new integration-shape test `tests/releaselock-idempotent.test.ts` (5 cases) lock the invariant. **User-facing impact:** bulk `/spec-archive M<N>` after a milestone of per-FR `/implement` runs stops throwing on the second and subsequent tickets; `/implement`'s own Phase 4 Close gains a cleaner signal for the "ticket was already released out-of-band" case.

Total test count at release: 631 tests, 0 failures, 0 errors.

## [1.23.0] — 2026-04-24 — "Diátaxis"

M20 adds first-class docs generation to the toolkit. Two new skills — `/docs` (--quick / --commit / --full) and `/ship-milestone` (formalizes the Release Checklist + chains `/docs --commit --full`). `/setup` grows a `## Docs` configuration block; `/implement` grows a non-blocking Phase 4b doc-fragment hook; milestone-scope `/implement M<N>` grows an opt-in chain prompt into `/ship-milestone`. Deterministic ImpactSet + SignatureGroundTruth extractors ground the LLM prompt against code reality (NFR-22 — canonical reference docs never invent signatures). Eight FRs (STE-68..STE-75).

### Added

- **STE-68 — `/setup` CHANGELOG + docs-mode prompts.** Three new yes/no questions after the tracker-mode block, persisted to a new `## Docs` section in CLAUDE.md (Schema L-style): `user_facing_mode`, `packages_mode`, `changelog_ci_owned`. Absent section ≡ all three `false` (backward-compatible). Refuses if both docs-mode answers are `no`. New `adapters/_shared/src/docs_config.ts` exports `readDocsConfig(claudeMdPath)`; malformed values raise `MalformedDocsConfigError` (NFR-10).
- **STE-69 — `docs/` Diátaxis layout + shared nav contract.** Canonical tree with four anchors — `{#tutorials}`, `{#how-to}`, `{#reference}`, `{#explanation}` — each linking to an existing file. New `docs_layout.ts` seeds per enabled mode (shared `tutorials/` + `explanation/`, split `reference/` in mixed mode); new `docs_nav_contract.ts` validates the invariant. New `/gate-check` probe #12 (docs-mode only) with NFR-10 remedy pointing at `/docs --full`.
- **STE-70 — `/docs` skill scaffold.** Three modes: `--quick` writes `docs/.pending/<fr-id>.md` fragments; `--commit` merges staged fragments with human-approval gate; `--full` regenerates the entire tree. Fragment frontmatter (Schema AA) pins `target_section` + `target_file`; misrouted fragments rejected at merge time. Overflow to `docs/docs-reference.md` keeps SKILL.md under NFR-1's cap.
- **STE-71 — Code-driven impact set extractor.** New `impact_set.ts` exports `computeImpactSet(diffInput)` → `ImpactSet` (Schema Y: `symbols`, `routes`, `configKeys`, `stateEvents`). ts-morph AST walk; deterministic (same diff → same struct). `visibility: "internal"` entries filtered from the LLM-passed set. Consumed by `/docs --quick` as ground truth per NFR-22.
- **STE-72 — Mechanical API signature extractor.** New `signature_extractor.ts` exports `extractSignatures(projectRoot, config)` → `SignatureGroundTruth` (Schema Z). Three strategies in fallback order: `typedoc` (subprocess), `ts-morph` (in-process AST), `regex-fallback` (non-TS). Post-generation validator rejects LLM output whose signatures don't match ground truth; single retry; second failure fails `/docs` loudly per NFR-10.
- **STE-73 — `/ship-milestone` skill.** Formalizes the Release Checklist: reads `specs/plan/M<N>.md`, infers semver bump, prompts for codename (≤32 chars, strict validation), builds the 4-file bump, chains `/docs --commit --full` when docs enabled, presents a single unified diff with one human-approval gate. Refuses pre-flight on unshipped FRs, dirty working tree, or non-zero test failures. Never runs `git push`. Closing CHANGELOG line reports `<N> tests, <F> failures, <E> errors` (suppressed when `changelog_ci_owned: true`).
- **STE-74 — `/implement` Phase 4b doc-fragment hook.** Non-blocking sub-step between gate-pass (4a) and Close (4c/4d): invokes `/docs --quick` with a 60s timeout when docs enabled. Success appends a `| Doc fragment | added | docs/.pending/<fr-id>.md | — |` row to the Deviation Report; failure appends `skipped (error)` and continues. A missing fragment never blocks the implementation commit. Both-modes-false / section-absent is a silent no-op (byte-identical pre-STE-74 surface preserved).
- **STE-75 — `/implement` Phase 5 milestone close prompt.** Milestone-scope runs that ship every FR cleanly prompt once `All FRs in M<N> shipped.\n\nRun /ship-milestone M<N> now? (y/n):`. Case-insensitive `y`/`yes` chains into `/ship-milestone M<N>` in-session; anything else prints `Ready to close milestone. Run: /ship-milestone M<N>` and exits 0. Skipped entirely on single-FR arg, `all`/no arg, any FR still active, any gate-check failure, or non-TTY stdin (hint-only). `y` on the chain prompt does NOT pre-approve the release — ship-milestone's own approval gate decides. Prose-only skill edit; 22 new shape tests lock the surface.

Total test count at release: 610 tests, 0 failures, 0 errors.

## [1.22.0] — 2026-04-23 — "Branch Convention"

M19 adds opt-in branch-naming automation to `/implement`, hardens `TrackerProvider.releaseLock` against the `Backlog → Done` silent-leap trap, codifies the `<tracker-id>` placeholder convention in draft flows, retires 26-char ULIDs from tracker-mode user-facing prose, and sweeps 31 legacy files from the M12–M18 accumulation. Five FRs (STE-63..STE-67).

### Added

- **STE-64 — Branch automation in `/implement`.** New Schema L key `branch_template:` (additive, backward-compatible). Default values seeded by `/setup` step 7c: `{type}/m{N}-{slug}` in `mode: none`, `{type}/{ticket-id}-{slug}` in tracker modes. `/implement` Phase 1 adds sub-step 0.b″ between resolver entry and `claimLock`: if the current branch is `main`/`master` or fails to encode the milestone/FR identifier, run a single LLM pass for `{type, slug}`, render via new `adapters/_shared/src/branch_proposal.ts`, and prompt `[Y] accept / [e] edit / [n] abort`. `Y` → `git checkout -b`; `n` → clean exit with zero side effects; `git checkout -b` failure → NFR-10 canonical refusal. Absent `branch_template:` ⇒ branch automation disabled (existing projects tolerated silently). Sanitizer clamps LLM-returned `{type}`/`{slug}` to `[a-z0-9-]` before template substitution — defense in depth against shell-metachar injection (`$()`, backticks, newlines, path traversal, Unicode homoglyphs, all covered by adversarial-input unit tests). Rendered name exceeding 60 chars truncates the slug only; empty post-truncation slug throws `EmptySlugError` rather than ship a malformed `feat/m19-` branch. Two new test files (`branch_proposal.test.ts` — 28 tests in 5 describe blocks; `branch_acceptable.test.ts` — 15 tests in 4 describe blocks). New `/gate-check` probe #10 asserts `branch_template:` appears in `templates/CLAUDE.md.template`, backed by `tests/gate-check-branch-template-hygiene.test.ts`. Only `/implement` reads the key — `/tdd`, `/debug`, `/spec-write`, `/gate-check`, `/pr`, `/spec-archive`, `/spec-review`, `/visual-check`, `/simplify`, `/brainstorm` are explicitly out of scope. **User-facing impact:** downstream projects that re-run `/setup` (or hand-add `branch_template:` to their Schema L block) pick up branch automation; projects that don't touch their CLAUDE.md stay on the pre-M19 behavior. Full flow: `docs/implement-reference.md` § Branch Proposal (STE-64).
- **STE-65 — `TrackerProvider.releaseLock` pre-state assertion.** New `TrackerReleaseLockPreconditionError` (NFR-10 canonical shape) raised when the pre-release `getTicketStatus` probe returns anything other than `"in_progress"`. Guards against the `Backlog → Done` silent-leap path surfaced during the M18 dogfood (STE-60..STE-62 tickets got no `startedAt` timestamp because `claimLock` was skipped yet `releaseLock` happily transitioned to Done anyway). No extra MCP call — the check reuses the existing `getTicketStatus` fetch that the post-write `updatedAt` guard already performs (NFR-8 call budget preserved). `LocalProvider.releaseLock` is unchanged — `mode: none` has no tracker state to assert. Six new tests (5 parametrized negative-path — one per rejected pre-state `backlog` / `unstarted` / `cancelled` / `done` / `completed` — plus 1 error-shape test) assert the throw type, the canonical-shape error substrings, and that `transitionStatus` was not called. `adapters/linear.md` gains a "claimLock-skipped trap" subsection alongside the existing "Silent no-op trap". **User-facing impact:** `/implement` runs that accidentally skip Phase 1 `claimLock` (or operate on a ticket moved out-of-band) now fail loudly at Phase 4 Close with a `TrackerReleaseLockPreconditionError` naming the ticket + observed status + remedy, instead of silently transitioning Backlog → Done. Operators who manually moved a ticket to Done between claim and release must rerun the skill (or manually revert the status).
- **STE-66 — `<tracker-id>` placeholder convention in draft flows.** New prose rule in `/spec-write` step 0b and `/brainstorm` phase 4: when drafting a tracker-bound FR, use the literal placeholder `<tracker-id>` (rendered as `STE-<N>` for Linear, `PROJ-<N>` for Jira) throughout the draft — AC prefixes, filename, plan-file row, prose cross-references. **Never guess** the next sequential tracker number; the allocator decides, not the implementer. The real ID is known only after `Provider.sync(spec)` / `upsertTicketMetadata(null, …)` returns; substitute the placeholder globally once the ID is assigned, then write the FR file. New `docs/spec-write-tracker-mode.md` § "Tracker ID Assignment Order" with a concrete worked example. `docs/patterns.md` Pattern: Tracker Mode Probe gains a short callout cross-referencing both skills. New prose-assertion test `tests/spec-write-placeholder-convention.test.ts` grep-gates the `<tracker-id>` + "never guess" invariants against both SKILL.md files, following the shape of the existing prose-gate tests (`linear-adapter-doc-markers.test.ts`, `implement-phase4-close.test.ts`). **Dogfood origin:** M19's `/spec-write` session drafted STE-65 ACs using `AC-STE-65.*` prefixes before the Linear ticket existed — same class of regression as M16's `FR-N` retirement. Mode: none is exempt (short-ULID tail is local-mint, collision-proof).
- **STE-67 — Hide full 26-char ULIDs from tracker-mode user-facing prose.** `adapters/linear.md` `ticket_description_template` rewritten to drop the (implicit historical) `**ULID:**` header; canonical form is now `"{fr_body}\n\n---\n\nSource: specs/frs/{tracker_id}.md"`. The retired `{fr_anchor}` substitution variable (served the v1 `specs/requirements.md#FR-N` back-link) is replaced by `{tracker_id}` routing readers to the file-per-FR spec file — the v1 monolithic-requirements layout has no v2 equivalent. `adapters/jira.md` and `adapters/_template.md` converge on the same substitution for cross-adapter consistency. New `/gate-check` probe #11 (tracker-mode only, `mode: none` skipped) greps `specs/plan/*.md` (active), the current CHANGELOG release section, and `README.md` for `fr_[0-9A-HJKMNP-TV-Z]{26}` — each hit → **GATE PASSED WITH NOTES** (warn-only, never fails the gate). `docs/patterns.md` Pattern: Tracker Mode Probe gains a "Full ULIDs are internal-only" callout: the 26-char ULID lives only in frontmatter `id:` and code-internal references (resolver, `Provider.getMetadata`, `findFRByTrackerRef`); tracker mode references FRs by tracker ID in prose; mode: none uses the 6-char short-ULID tail. New test `tests/tracker-mode-ulid-hygiene.test.ts` (4 tests) asserts the Linear adapter template frontmatter no longer contains `ULID`, the back-link points at `specs/frs/`, and `importFromTracker`'s `renderFRFile` body omits both `${p.id}` interpolation and the `fr_` ULID prefix literal. Archived content is exempt (pre-M19 archive prose is frozen — rewriting history isn't worth it). **User-facing impact:** new Linear/Jira ticket descriptions written by `Provider.sync(spec)` carry `Source: specs/frs/<tracker-id>.md` instead of the v1 anchor form; plan-file FR-list tables drop the ULID column; cosmetic cleanup only, zero functional behavior change. AC-STE-67.2 completed during M22 release-prep via Linear-enabled `/implement` session — the 5 M19 ticket descriptions (STE-63/64/65/66/67) now carry `**Spec file:** specs/frs/<tracker-id>.md` in place of the `**ULID:** fr_...` header.

### Changed

- **STE-64 — Additions to the Schema L contract.** `docs/patterns.md` Pattern: Tracker Mode Probe section documents `branch_template:` as an additive key alongside `mode`, `mcp_server`, `jira_ac_field`. `specs/requirements.md` NFR-4 table row for Schema L updated to enumerate all four keys. `templates/CLAUDE.md.template` comment block (the one `/setup` emits into when tracker mode is chosen) now advertises `branch_template:` with both mode defaults so downstream projects discover the key without reading the source.
- **STE-64 — `/setup` step 7c.** New one-time question "Branch-naming template? (default: `<default-for-mode>`)" asked after Schema L is drafted (or skipped for projects that elected `1. none` in step 7b). Empty response accepts the default; non-empty is stored verbatim. Skip condition: if CLAUDE.md already has `branch_template:` under `## Task Tracking`, don't re-ask. `/setup --migrate` preserves existing keys.

### Removed

- **STE-63 — PR garbage sweep.** 31 files removed from the M12–M18 accumulation: 10 README-only fixture scenario stubs (`capability-degradation`, `clean-sync`, `empty-ac`, `migration-atomicity-fail`, `migration-linear-to-jira`, `migration-none-to-linear`, `migration-tracker-to-none`, `spec-review-tracker-only-ac`, `tracker-edited-mid-session`, `tracker-only-ac`) that were created during M12 planning but never wired to any `.ts` test, 20 files under `tests/fixtures/migration/v1-to-v2/` (planned regression fixture for the v1→v2 migration tool that never got a harness), and 1 M18 one-shot migration script `scripts/rewrite-fr-filenames.ts` (referenced only by CHANGELOG — migration already shipped in v1.21.0). Single atomic commit. `/gate-check` passes post-sweep (303 → 303 tests; no deletion broke a test). Ripgrep sanity inside `plugins/` returns zero straggling references for every deleted basename (CHANGELOG mentions are historical and intentionally preserved). Exemption list (`CHANGELOG.md`, `LICENSE`, `.gitignore`, `plugin.json`, `marketplace.json`, root `README.md`, and everything under `specs/frs/archive/` + `specs/plan/archive/`) untouched throughout. The sweep is explicitly **not** a reusable skill — one-time cleanup only, report lives in the PR description (not in the repo).

### Fixed

- **Root-spec hygiene baseline.** `specs/technical-spec.md` Schema L narrative paragraph dropped its `M18 STE-62` reference (replaced with the `v1.21.0` version pointer) so the STE-59 root-hygiene probe no longer flags archived-milestone leakage in live specs. Gitignored fix — local baseline only; this repo's `specs/` is not version-controlled.

Total test count at release: 422 tests, 0 failures, 0 errors.

## [1.21.0] — 2026-04-23 — "Filename Convention"

M18 swaps FR filenames to the human-facing identifier (tracker ID in tracker mode, short-ULID tail in `mode: none`), rewrites every existing archive to the new shape, and retires the documented-but-inert `active_ticket:` key. Three FRs (STE-60..STE-62).

### Added

- **STE-60 — `Provider.filenameFor(spec)`.** New method on the `Provider` interface; `LocalProvider` returns `<spec.id.slice(23, 29)>.md` (short-ULID tail, matching M16's AC-prefix rule) and `TrackerProvider` returns `<spec.tracker[driver.trackerKey]>.md` — falling back to the short-ULID form when the FR has no binding for the driver's tracker. `/spec-write` step 0b.2, `/implement` Phase 4 archival, `/spec-archive` single-FR + milestone-group paths, and `/setup --migrate` mode transitions all consume the new method instead of hard-coding `fr_<ULID>.md`. New test `tests/filename-convention.test.ts` covers both provider implementations plus `ShortUlidCollisionError` semantics under the new convention.
- **STE-60 — Mode-transition FR rename (`/setup --migrate`).** Every mode flip (`none ↔ tracker` / `tracker → tracker`) now re-computes `Provider.filenameFor(spec)` under the target mode and `git mv`s every active FR to its new name in the migration commit. Archive is untouched by mode transitions — pre-flip archives keep whatever shape they had at archival time. The only place skills rename FR files.
- **STE-61 — Strict filename-matches-frontmatter gate.** `/gate-check` v2 probe 1 flipped from the pre-M18 `filename ↔ id:` byte-equality check to `basename(file) == Provider.filenameFor(spec)`. Any legacy `fr_<ULID>.md` filename now fails the gate. New test `tests/resolver-single-pattern.test.ts` asserts the resolver refuses to find FRs by scanning when filenames don't match the tracker ID / short-ULID convention. Ripgrep gate `rg -n 'fr_[0-9A-HJKMNP-TV-Z]{26}\.md' plugins/ docs/ README.md specs/` returns zero matches (outside `CHANGELOG.md` + frozen byte-diff baseline fixtures).

### Changed

- **All 86 existing FR filenames rewritten.** Three active FRs + 83 archived FRs under `specs/frs/` (and `specs/frs/archive/`) are renamed to the new convention: tracker-bound → `<tracker-id>.md`, tracker-less → `<short-ULID>.md`. Frontmatter `id:` is unchanged (the full 26-char ULID stays as the stable collision-proof reference). The rewrite script is committed at `plugins/dev-process-toolkit/scripts/rewrite-fr-filenames.ts` for auditability.
- **`findFRByTrackerRef` collapsed to single-pattern.** The Phase 2 frontmatter-scan fallback introduced by STE-60 (transitional — tolerated pre-M18 ULID filenames during the rewrite window) is removed. The resolver now only reads `<specsDir>/frs/<trackerId>.md` (+ the archive mirror). Filename / frontmatter disagreement returns null rather than papering over broken files. The previous dual-pattern test (`resolver-dual-pattern.test.ts`) is deleted and replaced by `resolver-single-pattern.test.ts`.
- **`LocalProvider.getFrPath` updated.** Only consults `<short-ULID>.md` paths; the legacy `<id>.md` candidates are gone.
- **Pattern 23 renamed** from "ULID File-per-FR Layout" to "File-per-FR Layout" with a `Superseded-by M18 STE-60` note on the filename-keying rule. The rest of the pattern (stable ULID in frontmatter, stem preserved across archival, tracker refs as attributes) is unchanged.
- **v2-layout reference, sdd-methodology, skill-anatomy, adaptation-guide, resolver-entry, spec-review-tracker-mode, implement-reference, patterns, and the CLAUDE.md template** all refreshed to describe the new convention. Tree diagrams show `STE-42.md` / `VDTAF4.md` instead of `fr_01HZ7XJFKP.....md`.
- **STE-62 — `active_ticket:` retired from Schema L.** The documented-but-unwired Tier-2 fallback key is removed from the root `CLAUDE.md`, the `templates/CLAUDE.md.template`, and all three resolver fixture `CLAUDE.md` files (`linear-only`, `linear-and-jira`, `overlapping-prefixes`). `docs/ticket-binding.md` rewritten from the 3-tier resolver to a 2-tier (branch regex → interactive prompt); the old Tier-2 / Tier-1 conflict section is gone. `docs/patterns.md` Pattern 6, `docs/spec-review-tracker-mode.md`, `docs/implement-tracker-mode.md`, `docs/tracker-adapters.md`, `docs/setup-tracker-mode.md`, `specs/technical-spec.md` §7.3, `specs/requirements.md` edge-case table, `tests/scripts/verify-regression.test.ts` synthetic data, and the three fixture project READMEs (`migration-none-to-linear`, `clean-sync`, `spec-review-tracker-only-ac`) are all scrubbed of the literal key. Ripgrep gate `rg -n 'active_ticket' plugins/ specs/ CLAUDE.md` returns zero matches outside the M18 plan / STE-62 FR / archived history. **User-facing impact:** any downstream project that manually set `active_ticket: <id>` in their own `CLAUDE.md` will now fall through to the interactive Tier-2 prompt instead of binding silently. Remedy: rename the branch to encode the ticket ID (the Tier-1 branch-regex path that actually works) — same remedy the old conflict message already suggested.

### Removed

- **Phase 2 frontmatter-scan fallback in `findFRByTrackerRef`.** See "changed" above — retired by STE-61 once the one-time rewrite landed.
- **Legacy `fr_<ULID>.md` filename regex in `/gate-check`.** Replaced by the strict `Provider.filenameFor(spec)` check.
- **The `active_ticket:` key from Schema L.** See STE-62 above.

## [1.20.0] — 2026-04-23 — "Fixes and Cleanup"

Two consumer-install bug fixes plus a four-item deletion sweep of shipped-but-unused surface, plus a new root-spec hygiene gate. Seven FRs (STE-53..STE-59).

**Release smoke-test (AC-STE-53.5):** in a fresh consumer install, verify that `/dev-process-toolkit:setup`, `/dev-process-toolkit:spec-write`, `/dev-process-toolkit:implement`, `/dev-process-toolkit:spec-archive`, and `/dev-process-toolkit:gate-check` each reach their bundled-helper invocation without silent fallthrough. All five now use `${CLAUDE_PLUGIN_ROOT}/adapters/_shared/...` invocation paths; the `skill-path-portability.test.ts` grep-gate prevents regressions. Prior to v1.20.0 these paths were bare `adapters/_shared/...`, which failed to resolve in consumer installs and silently degraded through NFR-10 / fallthrough branches.

### Added

- **STE-53 — Portable plugin-internal paths (`${CLAUDE_PLUGIN_ROOT}`).** Five `skills/*/SKILL.md` files (implement, spec-write, spec-archive, gate-check, setup) now prefix every `bun run adapters/...` invocation with `${CLAUDE_PLUGIN_ROOT}/`. Claude Code substitutes the variable at shell-exec time — resolves to the installed plugin root in consumer installs, to the local `plugins/dev-process-toolkit/` in this repo. New test `tests/skill-path-portability.test.ts` grep-asserts every `bun run adapters/` occurrence carries the prefix; `docs/skill-anatomy.md` gains the convention paragraph.
- **STE-54 — Phase-4 close reliability.** `/implement` Phase 4 now has a single atomic Close procedure naming (in order) `git commit` → `Provider.releaseLock` → `Provider.getTicketStatus` post-release verification. Any exit path that skips `releaseLock` or fails the `status_mapping.done` assertion surfaces an NFR-10-shape refusal and exits non-zero. New `Provider.getTicketStatus` method: `LocalProvider` returns the `"local-no-tracker"` sentinel; `TrackerProvider` delegates to the adapter driver's `getTicketStatus` and returns the canonical status string verbatim. `/gate-check` gains a "Ticket-state drift" check that walks `specs/frs/archive/` and asserts every bound ticket has reached the adapter's `status_mapping.done` — the read-side backstop. Linear adapter gains the `read_status` capability string. Two test files: `tests/implement-phase4-close.test.ts` (prose assertions on the Close structure) and `tests/gate-check-ticket-state-drift.test.ts` (drift-check prose + `LocalProvider`/`TrackerProvider.getTicketStatus` unit tests against a mocked driver). Formalizes the "After Phase 4 commit, move tickets to Done via releaseLock" memory into SKILL.md prose + tests + gate.
- **STE-59 — Root spec-file hygiene — cleanup + gate.** Part 1: `specs/requirements.md` §1 Overview refreshed (`v1.19.0` / `M17` in-flight), §4 Edge Cases and §5 Out-of-Scope orphan milestone-scoped headers relabeled topic-scoped ("Parallel-safe layout edge cases", "Tracker-native entry out-of-scope", etc.); `specs/technical-spec.md` Schema Q/T placeholders use generic `M<N>` / `plan/M<N>-kickoff`; `specs/testing-spec.md` milestone-framed fixture notes rewritten. Part 2: new `/gate-check` probe 10 "Root spec hygiene" with two sub-checks — **(a)** milestone-ID leakage detector (grep `\bM\d+\b` in the three root specs, walk to the containing heading, skip allowlist (`Shipped milestones` / `Archived context` / `Shipped releases` / `Release notes` / `Release history`), flag any remaining match whose `specs/plan/archive/M<N>.md` exists); **(b)** version/status freshness detector (compare `requirements.md` §1 `Latest shipped release` against `plugin.json` version; verify in-flight milestone if named resolves to a live `specs/plan/M<N>.md`). New helper `adapters/_shared/src/root_hygiene.ts`, new test `tests/gate-check-root-hygiene.test.ts` (positive + negative fixtures + repo self-check), new `docs/patterns.md` § "Root Spec Hygiene" section. Motivated by the post-M12–M16 drift report (`/tmp/dpt-drift-2026-04-23.md`) surfacing that root specs had quietly accumulated milestone-framed language across three years of milestones. The gate makes the "root specs stay shape-only, current-only" invariant enforceable rather than aspirational.

### Removed

- **STE-55 — v1→v2 migrator.** Deleted the self-contained migrator module at `adapters/_shared/src/migrate/` (11 files — `index.ts` + `split_fr.ts` + `split_plan.ts` + `colocate.ts` + `convert_archive.ts` + `attribution.ts` + each of their `.test.ts` counterparts), `docs/setup-migrate.md`, and 6 migration tests (`tests/setup-migrate-*.test.ts`, `tests/setup-migration-detection.test.ts`). `skills/setup/SKILL.md` § 0b now only routes into tracker-mode migration — there is no v1→v2 path. v2 is the baseline; no v1 projects remain in production use. Ripgrep gate: `rg -n 'v1→v2|v1->v2|migrate/index|setup-migrate|migrateV1ToV2' plugins/` returns zero matches (excluding CHANGELOG + archived FRs).
- **STE-56 — `specs/.dpt-layout` + layout probes.** Deleted `specs/.dpt-layout`, `adapters/_shared/src/layout.ts` + test, `adapters/_shared/schemas/layout.schema.json`. Removed the "Layout probe" step-0 block from all five spec-touching skills (implement, spec-write, spec-archive, gate-check, setup) and from `/spec-review` — each now proceeds assuming v2 unconditionally. Brainstorm deferred decision #3 resolved: full-delete over retain-as-v3-guard (speculative). Ripgrep gate: `rg -n '\.dpt-layout|layout\.ts|[Ll]ayout probe|versionGate' plugins/ specs/` returns zero matches.
- **STE-57 — `specs/INDEX.md` + `regenerateIndex` helper.** Deleted `specs/INDEX.md`, `adapters/_shared/src/index_gen.ts` + test, `adapters/_shared/schemas/index.schema.json`. Removed `regenerateIndex(specsDir)` call sites from `/implement` Phase 4, `/spec-write` step 0b.5, `/spec-archive` step 4–5, and `importFromTracker`. Humans browse `specs/frs/*.md` directly; Linear's UI is the authoritative active-FR index in tracker mode. Per-unit `archive/index.md` files under `specs/frs/archive/` and `specs/plan/archive/` are explicitly preserved (different purpose, separate lifecycle). Ripgrep gate: `rg -n 'INDEX\.md|regenerateIndex' plugins/ specs/ CLAUDE.md` returns zero matches.
- **STE-58 — `### Sync log` subsection + `sync_log.ts` helper.** Deleted `adapters/_shared/src/sync_log.ts` + test. Removed the `### Sync log` subsection from `CLAUDE.md` + `templates/CLAUDE.md.template`. Simplified `resolver_config.ts`'s Schema L parser — no more sync-log exclusion logic (parser stops at any `## ` / `### ` heading, which is sufficient now that the subsection is gone). Removed sync-log append sites from `/setup`, `/spec-write`, and the tracker-mode migration flow. ADR added to `docs/patterns.md` § "Audit trail" documenting the tradeoff: `git log` is the authoritative audit trail; `git blame` on the specific FR file recovers per-AC resolution detail when needed. The FR-39 bidirectional AC sync mechanism is preserved unchanged — only the redundant audit emission is gone. Ripgrep gate: `rg -n 'sync_log|### Sync log|Sync log' plugins/ CLAUDE.md specs/` returns zero matches.

### Changed

- **Provider interface.** `Provider.getTicketStatus(ticketId: string): Promise<{ status: string }>` added to `adapters/_shared/src/provider.ts`; `technical-spec.md` §4 Architectural Contracts updated to match.
- **`frontmatter.ts` header comment.** Removed references to the deleted `index_gen` and `migrate` modules — the parser is now used by `local_provider`, `plan_lock`, and `resolver_config` only.
- **`import.ts`.** `importFromTracker` no longer calls `regenerateIndex` after the FR write + sync. The `specsDir` argument is still required for path construction.
- **`verify-regression.ts` Schema M probe.** No longer checks `specs/.dpt-layout` existence — the fixture marker is gone. The `mode-none-v2-migration.snapshot` baseline has been regenerated to reflect the deleted `INDEX.md` and `.dpt-layout`.
- **`schemas.test.ts`.** Schema-count assertion now expects 3 files (`fr.schema.json`, `lock.schema.json`, `plan.schema.json`) — down from 5. Layout and index schemas are gone.
- **`tracker_provider.ts` + `local_provider.ts`.** Both implement the new `getTicketStatus`. `LocalProvider` returns the `"local-no-tracker"` sentinel without touching the filesystem. `TrackerProvider` resolves the input as a ULID or already-tracker-ref, calls the driver's `getTicketStatus`, and returns the status string.

### Fixed

- **Pre-v1.17.0 regression:** plugin-internal helper paths have not resolved in consumer installs since v1.17.0 — every `bun run adapters/_shared/...` invocation silently failed, and skills degraded through NFR-10 / fallthrough branches without a visible error. STE-53 fixes the five SKILL.md files; `skill-path-portability.test.ts` prevents future regressions.
- **Phase-4 releaseLock drop:** `/implement` Phase 4 non-deterministically dropped `Provider.releaseLock`, leaving Linear tickets at `In Progress` after ship. STE-54's atomic Close step + the `/gate-check` ticket-state drift detector close the loop.

## [1.19.0] — 2026-04-22 — "FR Identity Stability"

Retires the scan-and-increment `FR-<N>` identifier in favor of collision-proof AC prefixes: the bound tracker ID in tracker mode (`AC-STE-50.1`), or the last 6 chars of the FR's ULID random portion in `mode: none` (`AC-VDTAF4.1`). The brainstorm question that motivated the milestone — *"is FR-N safe under concurrent FR creation across parallel branches?"* — answered no: FR-N was the one identifier derived from "scan + next-free-number," the classic race-condition shape. ULIDs (file identity) and server-allocated tracker IDs are collision-proof by construction; M16 brings AC prefixes and FR-facing references under the same rule.

The tail slice of the random portion (`slice(23, 29)`) is chosen deliberately over the head (`slice(13, 19)`): `ulid.ts` implements monotonic ULIDs — within the same millisecond, randomness is incremented at the least-significant byte, so burst mints share the leading random chars but differ in the tail (observed in this repo's own `fr_01KPTSA7W8N116XWSXXE0G1PY3` and `…PY4`, which share `slice(13, 19) == "N116XW"` but differ in `slice(23, 29)`). This spec deviation from the original M16 brainstorm (AC-STE-50.2) was caught during Phase A TDD and resolved before any code was written.

No behavior changes for `mode: none` projects aside from the new short-ULID AC-prefix form for **newly created** FRs — existing FRs in external projects keep their legacy `AC-<N>.M` prefixes (no backfill). The one-off purge of legacy references (STE-51) runs only on this repo.

### Added

- **STE-50 — Collision-proof AC prefixes.** New helper `acPrefix(spec)` in `adapters/_shared/src/ac_prefix.ts` derives the AC-prefix segment from an FR's frontmatter: in tracker mode, returns the first non-null tracker ID from the `tracker:` block (e.g., `STE-50`); in `mode: none`, returns `spec.id.slice(23, 29)` — the monotonic tail of the ULID's random portion (e.g., `VDTAF4`). `ShortUlidCollisionError` and a pre-write `scanShortUlidCollision(specsDir, spec)` abort `mode: none` writes that would collide with an existing FR's short-ULID tail (AC-STE-50.3). Tracker-bound FRs bypass the scan since tracker IDs are collision-proof by the allocator. The helper is wired into `importFromTracker` (tracker-imported FRs now emit `- AC-<TRACKER_ID>.<N>:` lines, AC-STE-50.1) and documented in `/spec-write` step 0b.
- **STE-50 — `ac_lint` module.** `adapters/_shared/src/ac_lint.ts` walks every active `specs/frs/*.md` (excluding `archive/`), extracts each `## Acceptance Criteria` section, and reports any `AC-<prefix>.<N>` pair appearing more than once within a single file. Added as v2 conformance probe #9 in `/gate-check`; cross-file duplicates are allowed (different FRs can legitimately share the same `.N` suffix).

### Changed

- **STE-51 — In-repo rewrite.** One-off mechanical rewrite of every legacy `FR-<N>` heading, `{#FR-N}` anchor, `AC-<N>.<M>` prefix, and prose citation across `specs/frs/`, `specs/plan/`, `plugins/dev-process-toolkit/docs/`, `plugins/dev-process-toolkit/skills/`, and `plugins/dev-process-toolkit/tests/` to the STE-50-derived prefix form. `CHANGELOG.md`, git commit history, top-level `README.md`, and anything under `specs/**/archive/` remain as historical record. Post-rewrite `rg '\bFR-\d+\b'` over the non-archive surface returns zero matches; the `ac_lint` duplicate-AC probe returns zero matches across the rewritten files. No reusable migration skill is packaged — the plugin has no external adopters yet, so a throwaway rewrite suffices.

### Removed

- **STE-52 — `findFRByFRCode` resolver branch.** `findFRByFRCode`, `FR_CODE_RE`, the `FRCode` type, the `kind: "fr-code"` branch, and `AmbiguousArgumentKind` are gone from `adapters/_shared/src/resolve.ts`; `ResolveKind` narrows to `ulid | tracker-id | url | fallthrough`. Passing a literal `FR-<N>` argument to `/spec-write`, `/implement`, or `/spec-archive` now resolves as `fallthrough` (skill-specific handling per pre-M14 contract). The FR-69 resolver test block and the `tests/fixtures/resolver/fr-code-lookup/` fixture are deleted; a replacement regression test in `resolve.test.ts` locks the branch removal. `docs/resolver-entry.md` decision table loses the `fr-code` row. `rg -n 'fr-code|FRCode|findFRByFRCode|FR_CODE_RE' plugins/` returns zero matches.

## [1.18.0] — 2026-04-22 — "Migration Hardening"

Tightens every surface that M13 (`/setup --migrate`) + M14 (tracker-native entry) shipped. M15 is a **dogfooding milestone**: running `/setup --migrate none → linear` against the plugin's own repo, then `/implement` against the resulting Linear tickets, surfaced 14 concrete doc-code gaps that the earlier milestones had not exercised end-to-end. Each gap became a dedicated FR filed as `Finding #N of M`, bundled into one "Hardening" milestone rather than drip-fed across patch releases. A 15th FR (this one — FR-64) carries the release work.

The headline user-visible changes: migration now walks the v2 layout (`specs/frs/`, not just v1's `specs/requirements.md`), writes tracker bindings to FR frontmatter in the canonical multi-line form, populates Linear's native project-milestone field, prompts for initial ticket state instead of defaulting silently to Backlog, and regenerates `INDEX.md` after any frontmatter write. Under the hood, `TrackerProvider` now detects Linear's silent-no-op write behavior (where `save_issue` returns a successful-looking payload for unknown keys), a shared `buildResolverConfig()` removes inline config assembly from every tracker-aware skill, and `/implement` Phase 4 releases the tracker lock on FR-scope runs instead of leaving tickets In Progress.

No behavior changes for `mode: none` projects — Pattern 9 mode-none byte-for-byte regression preserved across all 3 baselines.

### Added

- **Shared `buildResolverConfig()` loader** (FR-65 / AC-65.1..8): `adapters/_shared/src/resolver_config.ts` — single entry point that reads `CLAUDE.md` `mcp_server:` + adapter Schema W frontmatter and assembles the `ResolverConfig` every tracker-aware skill (`/spec-write`, `/implement`, `/spec-archive`) hands to `resolveFRArgument`. Eliminates the three inline config-assembly sites that M14 shipped; adapter-metadata errors now surface once as `MalformedAdapterMetadataError` in NFR-10 canonical shape instead of three silently diverging constructions.
- **Resolver FR-N code route** (FR-69 / AC-69.1..6): `resolveFRArgument` now accepts bare `FR-<N>` codes (e.g., `FR-42`) by scanning FR files' AC prefixes (`AC-<N>.*`) for a match. `{kind: 'fr-code', ulid}` on hit, `AmbiguousFRCodeError` (NFR-20 shape) if multiple active FRs share the number, `FRCodeNotFoundError` (NFR-10 shape) on miss. Enables `/implement FR-42` and `/spec-archive FR-42` as first-class arguments alongside ULIDs, tracker IDs, and URLs.
- **Linear `save_issue` silent no-op guard** (FR-67 / AC-67.1..6): `TrackerProvider.claimLock` + `releaseLock` now call `verifyWriteLanded(trackerRef, preUpdatedAt, operation)` after every `transition_status` + `upsert_ticket_metadata` call. If the post-write `updatedAt` didn't advance past the pre-call value, the write silently no-op'd (unknown-key echo) — surfaces as `TrackerWriteNoOpError` with NFR-10 canonical shape. Opt-in per adapter: drivers declaring `updatedAt` in `TicketStatusSummary` engage the guard; adapters that don't degrade gracefully.
- **Pattern 25: Dogfooding Discovery** (FR-64 / AC-64.5): `docs/patterns.md` gains a new entry capturing the M15 methodology — run the plugin on its own repo, log every judgment-call / workaround as an NFR-10-shape deviation, file each deviation as a dedicated FR with `Finding #N of M`, bundle into one hardening milestone. The pattern is the canonical escape hatch when doc-drift exceeds patch-release scope.
- **Gate probe: stale release marker scan** (FR-62 AC-62.5): `/gate-check` greps `specs/requirements.md` for `(in flight — v<X.Y.Z>)` / `(planned — v<X.Y.Z>)` markers whose CHANGELOG entry has already shipped, emits **GATE PASSED WITH NOTES** so the operator can rewrite the overview to past-tense. Catches the "changelog-by-accident" rot observed 2026-04-22.
- **Gate probe: per-milestone heading strip** (FR-63 AC-63.6): `/gate-check` greps `specs/technical-spec.md` and `specs/testing-spec.md` for `^#{1,3} M\d+` matches — any hit is **GATE FAILED** with a pointer to AC-40.3 (post-migration cross-cutting files must carry zero per-milestone headings).

### Changed

- **`/setup --migrate` detection** (FR-56 / AC-56.1..4): detection rule now covers the `mode: none → <tracker>` path explicitly. The SKILL.md:33 exclusion has been replaced with a mode-transition table enumerating every supported pair (`none → <tracker>`, `<tracker> → none`, `<tracker> → <other>`). Previously, migrating out of `mode: none` hit the migration-unsupported branch despite the procedure doc supporting it.
- **v2 layout-aware FR iteration** (FR-57 / AC-57.1..5): the `none → <tracker>` procedure now reads `specs/.dpt-layout` and branches iteration accordingly — `readdirSync(specsDir + '/frs')` on v2, `### FR-{N}:` blocks in `specs/requirements.md` on v1. Empty-tree refusal (both markers absent) surfaces the NFR-10 canonical shape with a `/setup` remedy pointer. Structured count summary + explicit user confirm precede any `upsert_ticket_metadata` call (AC-57.4).
- **Canonical tracker-binding writes** (FR-58 / AC-58.1..5): `setTrackerBinding(frFileContents, trackerKey, ticketId)` in `adapters/_shared/src/frontmatter.ts` writes the canonical multi-line `tracker:\n  <key>: <id>` form. Existing `tracker:` entries preserved alphabetically so `<tracker> → <other>` migrations merge instead of overwriting. Frontmatter-write failure after a successful push surfaces NFR-10 partial-failure shape listing un-bound FRs (tickets created, frontmatter NOT updated) so the operator can reverse before the CLAUDE.md `mode:` line is touched (atomicity AC-36.7 extended through step 4).
- **Linear project-milestone population on migration** (FR-59 / AC-59.1..3): adapters declaring `project_milestone: true` (Linear) now resolve each distinct `milestone: M<N>` to a tracker-milestone whose name starts with `M<N>` (case-sensitive, exact-prefix) on the configured project. Missing tracker-milestones prompt once per `M<N>` with [1] Create / [2] Skip / [3] Cancel. Adapters with `project_milestone: false` (Jira, `_template`) log one surprise-guard line and skip. Previously, shipped projects lost their milestone taxonomy on migration.
- **Initial ticket state prompt on migration** (FR-60 / AC-60.1..5): migration now prompts once before the bulk push: `[1] Backlog (new work) / [2] Done (shipped work) / [3] In Progress (in flight) / [4] ask per-FR. Default 1.` The chosen canonical state is resolved via the adapter's `status_mapping` (Schema M doubles as initial-state allowlist — unknown state fails the prompt with NFR-10 shape naming valid options). Option 4 defaults per-FR to frontmatter `status:` (`active → Backlog`, `in_progress → In Progress`). Sync-log records `(initial state: <Name>)` or `(initial state: per-FR)` so the log shows the choice was deliberate.
- **`INDEX.md` regeneration on migration** (FR-61 / AC-61.1..5): `/setup --migrate` now calls `regenerateIndex(specsDir)` inside the atomicity boundary after any frontmatter write (both directions). Required by FR-40 AC-40.4; previously, migration wrote N bindings and left INDEX stale.
- **`requirements.md` overview refresh** (FR-62 / AC-62.1..5): shipped releases now appear past-tense in the overview; in-flight markers were stripped. Gate probe (AC-62.5, listed under Added above) enforces the new discipline on future releases.
- **Cross-cutting spec files slimmed** (FR-63 / AC-63.1..6): the v1→v2 migration tool previously left per-milestone blocks in `specs/technical-spec.md` (1213 lines) and `specs/testing-spec.md` (578 lines), violating AC-40.3. Per-milestone content moved into `specs/frs/<ulid>.md` / `specs/plan/<M#>.md`; cross-cutting files now carry only cross-cutting content. Gate probe (AC-63.6, listed under Added above) enforces.
- **`updatedAt` recording timing** (FR-66 / AC-66.1..5): `/implement` Phase 1 step 0.d now records the ticket's `updatedAt` **after** `claimLock` has succeeded, not at skill entry. Recording earlier caused `/gate-check` Phase 4 drift probe to flag the skill's own claimLock write as external drift (dogfood-observed 2026-04-22). Rule applies to any tracker-writing pre-flight step.
- **`/implement` Phase 4 releaseLock on FR-scope runs** (FR-68 / AC-68.1..4): FR-scope runs (`/implement STE-43`, `/implement fr_…`) now call `Provider.releaseLock(id)` after commit approval, moving the tracker ticket to Done. Previously, releaseLock only fired during milestone archival, leaving FR-scope-completed tickets stranded In Progress.
- **`resolver_config` replaces inline assembly** in `/spec-write`, `/implement`, `/spec-archive` (FR-65 AC-65.5): all three skills now call `buildResolverConfig(claudeMdPath, adaptersDir)` at entry. The Linear adapter doc, Jira adapter doc, and `_template` adapter doc no longer have to document the config shape separately — Schema W is the single declaration surface.
- **Linear adapter doc** (FR-67 / AC-67.1, AC-67.4): `adapters/linear.md` now documents `state` (not `status`) and `assignee` (not `assigneeId`/`assigneeEmail`) as the canonical `save_issue` parameters, with a "Silent no-op trap" warning box and cross-reference to `TrackerWriteNoOpError`.

### Fixed

- **FR-56 / STE-35** — `/setup --migrate` correctly handles `mode: none → <tracker>` (previously hit migration-unsupported branch).
- **FR-58 / STE-37** — migration writes tracker bindings to FR frontmatter in canonical form (previously skipped on v2).
- **FR-60 / STE-39** — migration no longer defaults silently to Backlog (prompts for initial state).
- **FR-61 / STE-40** — INDEX.md regenerated after migration frontmatter writes (previously stale).
- **FR-66 / STE-45** — `/gate-check` no longer flags `/implement`'s own claimLock write as external drift.
- **FR-67 / STE-46** — Linear `save_issue` silent-no-op writes (unknown keys) surfaced as `TrackerWriteNoOpError` instead of falsely treated as successful.
- **FR-68 / STE-47** — FR-scope `/implement` runs releaseLock the ticket on completion (previously stranded In Progress).

### Removed

- **v1 `specs/archive/` path purged** (FR-70 / AC-70.1..5): README, three docs (`sdd-methodology.md`, `adaptation-guide.md`, `skill-anatomy.md`), three skills (`implement`, `spec-archive`, `spec-write`), and the cross-cutting live specs all referenced the dead v1 archive path (flat `specs/archive/M<N>-<slug>.md` + rolling `index.md`). FR-45 superseded it with per-unit archives at `specs/frs/archive/<ulid>.md` + `specs/plan/archive/<M#>.md`. Every reference rewritten to the v2 path; Schema G / Schema H / "traceability matrix" vocabulary replaced with FR-45 frontmatter-flip language.

### Cross-references

FRs: FR-56..FR-70 (15 FRs, ~80 ACs across Phase A skill+resolver fixes, Phase B adapter extensions, Phase C cross-cutting cleanup, Phase D release). M15 plan: `specs/plan/archive/M15.md`. Dogfood findings: 14 (#1..#14) plus the release FR. Total test count at release: 315 tests, 0 failures, 0 errors.

## [1.17.0] — 2026-04-21 — "Tracker-native Entry"

Accepts tracker IDs (`LIN-1234`, `PROJ-42`, `#982`) and full tracker URLs as first-class arguments to `/spec-write`, `/implement`, and `/spec-archive`. A shared resolver at each skill's entry detects the argument kind (ULID / tracker-ID / URL / fallthrough) and routes through a single code path; a shared import helper handles the "tracker ref with no local FR yet" case so the three skills cannot drift. Tracker teams no longer need to look up an internal ULID to work on a ticket whose "real" ID is `LIN-1234` — the plugin accepts what they already know.

Pre-M14 argument forms continue unchanged: ULIDs, milestone codes (`M12`), anchors (`{#M3}`, `{#FR-7}`), and keywords (`all`, `requirements`, `technical`, `testing`, `plan`) all fall through to their pre-existing handlers byte-for-byte (NFR-18).

### Added

- **Resolver utility** (FR-51 / AC-51.1..9): `adapters/_shared/src/resolve.ts` — `resolveFRArgument(arg, config)` returns `{kind: 'ulid' | 'tracker-id' | 'url' | 'fallthrough', …}` via deterministic string parsing + config lookup (pure function, no I/O — NFR-17). `findFRByTrackerRef(specsDir, trackerKey, trackerId, {includeArchive?})` scans `specs/frs/**` frontmatter for a matching `tracker.<key>: <id>` and returns the ULID or null; archive excluded by default. Ordering: explicit-prefix → ULID → URL → tracker-ID → fallthrough (§9.4). Ambiguity across configured trackers throws `AmbiguousArgumentError` with both `<tracker>:<id>` candidates — never silently picks a winner (NFR-20).
- **Import helper** (FR-52/FR-53 shared): `adapters/_shared/src/import.ts` — `importFromTracker(trackerKey, trackerId, provider, specsDir, promptMilestone)` mints a ULID, writes `specs/frs/<ulid>.md` with tracker ACs auto-accepted (no FR-39 per-AC prompt loop on initial import — AC-52.5), calls `Provider.sync`, and regenerates `INDEX.md`. Empty-AC tickets get a TODO marker under `## Acceptance Criteria` (AC-52.7).
- **Schema W adapter metadata**: `resolver:` frontmatter block on `adapters/{linear,jira,_template}.md` declaring `id_pattern`, `url_host`, and `url_path_regex`. Adapter authors opt in to auto-resolution by adding this block; adapters omitting it continue to work via ULID-only arguments.
- **`/spec-write` tracker import** (FR-52 / AC-52.1..8): resolver at entry after FR-47 layout gate; tracker-id/url + find hit → edit existing, no import; miss → `importFromTracker` with auto-accepted ACs; fallthrough → pre-M14 free-form handling unchanged.
- **`/implement` tracker-ID entry** (FR-53 / AC-53.1..7): resolver between Provider resolution (FR-43) and `Provider.claimLock` (FR-46); tracker-id/url + miss → `importFromTracker` then lock claim; branch-name interop (FR-32) — argument wins with NFR-10-shape warning when branch name disagrees (AC-53.5).
- **`/spec-archive` tracker-ID resolution** (FR-54 / AC-54.1..6): resolver at entry; tracker-id/url + hit → archive via `git mv` + status flip on resolved ULID; miss → refuse with NFR-10 canonical error (never auto-imports — AC-54.4); milestone codes (`M12`), anchors, and heading strings fall through unchanged.
- **Documentation** (FR-55 / AC-55.1..5): `docs/patterns.md` § Pattern 24 "Tracker-ID Auto-Resolution" (user-facing story + decision table); `docs/tracker-adapters.md` § "Registering tracker ID patterns for the resolver" (Schema W reference + custom-adapter example); `docs/resolver-entry.md` (canonical per-skill decision table — referenced from each skill to keep them under the NFR-1 300-line cap).
- **Regression fixtures**: `tests/fixtures/resolver/{linear-only,linear-and-jira,overlapping-prefixes,no-trackers}/` — four paired `CLAUDE.md` + `specs/frs/` trees covering AC-51.2..7 configuration combinations. Integration tests exercise resolver + `findFRByTrackerRef` against each.

### Changed

- `plugin.json` + `.claude-plugin/marketplace.json` version → `1.17.0`.
- `README.md` Latest: line → `v1.17.0 — "Tracker-native Entry"`.
- `/spec-write`, `/implement`, and `/spec-archive` each gained one resolver entry step (step 0a or 0.b′) before any side effect; v1-layout and fallthrough argument paths remain byte-identical.

### Known follow-ups

- **Tier 5 manual walkthrough** (AC-55.1 verify bullet): the live-Linear end-to-end walk documented in the M14 plan is deferred pending a configured Linear workspace — same precedent as M12's Tier 5 deferral documented in the v1.15.0 release. Executing `/spec-write https://linear.app/<workspace>/issue/<real-ticket>/...` against a real workspace remains post-ship verification work. **Status update from v1.18.0:** M15's dogfooding milestone exercised the `/setup --migrate` and `/implement` surfaces against a live Linear workspace end-to-end, which is adjacent to the Tier 5 target and surfaced the 14 gaps M15 closed.

### Cross-references

FRs: FR-51..FR-55 (5 FRs, ~32 ACs). NFRs: NFR-17..NFR-21. Design: `technical-spec.md` §9. Test strategy: `testing-spec.md` §8. Total M14 shared-adapter test count: 51 new tests (42 resolve + 9 import); full shared-adapter suite: 155 tests, 0 failures.

## [1.16.0] — 2026-04-21 — "Parallel-safe"

Restructures `specs/` from the monolithic 4-file layout (v1) to a file-per-FR + ULID layout (v2). Introduces a typed `Provider` interface that unifies ID lifecycle and tracker sync behind one contract, so skills never branch on "tracker configured vs. not." Eliminates the three merge-collision classes (ID, content, archival-hotspot) that made parallel-branch spec edits painful under v1. Ships with `/setup --migrate` as the one-way v1 → v2 path, backed by a backup tag, dry-run preview, clean-tree precondition, and two-commit sequence.

**Migration is explicit user invocation only.** Existing v1 projects continue to work unchanged — every spec-touching skill starts with a layout probe that falls through to v1 behavior when `specs/.dpt-layout` is absent. Pattern 9 byte-for-byte regression is preserved across all 3 mode-none baselines.

### Added

- **v2 spec tree** (FR-40 / AC-40.1..5): `specs/frs/<ulid>.md` per FR (active) with `specs/frs/archive/<ulid>.md` (archived), `specs/plan/<M#>.md` per milestone, generated `specs/INDEX.md` (deterministic, sort: milestone ASC → status → ULID ASC), `specs/.dpt-layout` YAML marker.
- **ULID minter** (FR-41 / AC-41.1..5): `adapters/_shared/src/ulid.ts`. `fr_` prefix + Crockford base32 (26 chars, excludes I/L/O/U). Monotonic within-millisecond, random across processes, always local (no network). NODE_ENV=test + DPT_TEST_ULID_SEED produces a deterministic sequence (AC-39.11 discipline). Filename ↔ `id:` frontmatter equality enforced by `/gate-check` conformance probe (NFR-15 invariants 1+2).
- **Provider interface** (FR-42, FR-43 / AC-42.1..5, AC-43.1..6): `adapters/_shared/src/provider.ts` — `mintId/getMetadata/sync/getUrl/claimLock/releaseLock`. Two implementations ship: `LocalProvider` (tracker-less, `.dpt-locks/` + remote scan) and `TrackerProvider` (composes over M12 adapter surface with injectable `AdapterDriver`).
- **Per-milestone plan files + kickoff discipline** (FR-44 / AC-44.1..6): `specs/plan/<M#>.md` with Schema T frontmatter (`milestone, status, kickoff_branch, frozen_at, revision`). Once `status: active`, edits require a sanctioned `plan/<M#>-replan-<N>` branch. `adapters/_shared/src/plan_lock.ts` exports `checkPlanWriteAllowed` + `findPostFreezeEdits` for `/gate-check` probe wiring.
- **Move-based archival** (FR-45 / AC-45.1..6): `/implement` Phase 4 and `/spec-archive` both use `git mv specs/frs/<ulid>.md specs/frs/archive/<ulid>.md` + frontmatter `status` flip in a single atomic commit. Milestone-level archival performs N moves + N flips + plan-file move in one commit.
- **One-ticket-one-branch enforcement** (FR-46 / AC-46.1..7): `Provider.claimLock/releaseLock` at `/implement` entry/exit. Tracker mode strict (status + assignee); tracker-less mode best-effort (`.dpt-locks/` + `git fetch --all` cross-branch scan). `DPT_SKIP_FETCH=1` escape hatch documented.
- **Layout version gate** (FR-47 / AC-47.1..5): `adapters/_shared/src/layout.ts` `readLayoutVersion(specsDir, {allowMissing?})`. `/setup` exempt via `allowMissing: true`. Mismatch → canonical message: `"Layout v<actual> detected; <skill> requires v2. Run /dev-process-toolkit:setup to migrate."`
- **Migration tooling** (FR-48 / AC-48.1..13, NFR-14): `adapters/_shared/src/migrate/{split_fr,colocate,split_plan,convert_archive,index}.ts`. `/setup --migrate` + `--migrate-dry-run` flags. Clean-tree precondition, `dpt-v1-snapshot-<ts>` backup tag, memory-staged transform (all writes computed in RAM before any filesystem mutation), two-commit sequence (`feat(specs): migrate to v2 layout` + `chore(specs): record v2 layout marker`), structured summary (FR count / milestone count / archive count / tag). Idempotent on already-v2 trees. **Recoverability, not strict atomicity**: a failure after the write phase but before commit 2 leaves the working tree in partial-v2 state; users recover via `git reset --hard <backup-tag>`. The backup tag is the always-available rollback path. Graceful degradation for gitignored-specs/ repos (filesystem-only path, no backup tag — that path is for repos where specs/ history is not tracked at all).
- **v2 skill retrofit** (FR-49 / AC-49.1..8): 6 spec-touching skills (`/setup`, `/spec-write`, `/implement`, `/gate-check`, `/spec-archive`, `/spec-review`) gained layout + Provider probes. Read-only skills (`/brainstorm`, `/tdd`, `/simplify`, `/debug`, `/pr`, `/visual-check`) verified layout-agnostic via regression fixture.
- **JSON Schema files** — `adapters/_shared/schemas/{fr,layout,lock,plan,index}.schema.json` (Schemas Q–U as machine-readable JSON Schema; canonical examples live in `technical-spec.md` §8.3).
- **Regression infrastructure** — `tests/fixtures/v2-minimal/` (golden v2 tree), `tests/fixtures/migration/v1-to-v2/{input,expected}/` (round-trip fixture with deterministic ULIDs), Schema M probe layer in `verify-regression.ts` (filename↔id equality, ULID regex, layout marker — AC-49.8).
- **Documentation** (FR-50 / AC-50.1..7): `docs/patterns.md` § Pattern 23 (ULID File-per-FR Layout), `docs/sdd-methodology.md` § Parallel-safe layout, `docs/v2-layout-reference.md` (canonical behavioral contract), `docs/tracker-adapters.md` § Provider Interface, `templates/CLAUDE.md.template` v2 tree description.

### Changed

- `plugin.json` + `.claude-plugin/marketplace.json` version → `1.16.0`.
- `README.md` Latest: line → `v1.16.0 — "Parallel-safe"`.
- Skills' first steps now run a layout probe before tracker-mode probe; v1 path preserved byte-for-byte when `.dpt-layout` is absent (Pattern 9 invariant).

### Spec deviations documented

- **AC-44.2 vs AC-48.7** — migrated active plans have `kickoff_branch: null` + `frozen_at: null` (AC-48.7), while AC-44.2 says those fields are null only for `status: draft`. Resolution: `plan.schema.json` permissive (allOf enforces draft-only null case); migration exception documented in `$comment`. `/gate-check` enforces the tighter AC-44.2 invariant behaviorally for non-migrated plans.
- **AC-49.8 interpretation** — "byte-identical skill outputs against v2-minimal" is structurally validated (Schema M probe: layout marker, ULID regex, filename↔id equality, INDEX.md determinism) rather than by executing each of 12 markdown skills against the fixture. Skills are documentation-style `.md` files, not shell-executable primitives.

### Known follow-ups

- CHANGELOG date refresh at merge (this section's date stamp will update to the actual merge day; AC-50.4 placeholder).
- Regenerated-per-archive `specs/frs/archive/INDEX.md` not shipped (out of scope per technical-spec §8.11).

### Cross-references

FRs: FR-40..FR-50 (11 FRs, 65+ ACs). NFRs: NFR-11..NFR-16. Design: `technical-spec.md` §8. Test strategy: `testing-spec.md` §7.

## [1.15.0] — 2026-04-17 — "Tracker Integration"

Opt-in tracker mode (Linear, Jira, custom) for teams whose ACs live in a task tracker. Default `mode: none` is byte-identical to pre-M12 — Pattern 9 regression gate (`tests/fixtures/baselines/m1-m11-regression.snapshot`) is the stop-ship guardrail.

### Added

- **`## Task Tracking` section in `templates/CLAUDE.md.template` (FR-29 / AC-29.1..5, Schema L)** — Optional block gated behind an HTML comment so `mode: none` renders byte-identical to pre-M12. Section presence = canonical mode probe anchor (see `docs/patterns.md` § Tracker Mode Probe).
- **`plugins/dev-process-toolkit/adapters/` with three adapters (FR-31 / AC-31.1..6, FR-38 / AC-38.1..6):**
  - `_template.md` + `_template/src/stub.ts` — starting point for custom trackers.
  - `linear.md` + `linear/src/normalize.ts` — description-section storage, round-trip idempotence (AC-39.6, AC-37.5), 12 unit tests.
  - `jira.md` + `jira/src/discover_field.ts` — per-tenant custom-field GID discovery against `/rest/api/3/field` fixture (AC-30.6), 6 unit tests.
  - `_shared/src/{classify_diff,sync_log}.ts` — adapter-agnostic FR-39 diff classifier (Schema K) and AC-39.8 sync-log formatter (Schema L), 14 unit tests.
- **`docs/tracker-adapters.md`** — 4-op contract (`pull_acs`, `push_ac_toggle`, `transition_status`, `upsert_ticket_metadata`), Schemas L–P walkthrough, conformance checklist (Tier 5, 35+ items), capability-degradation reference table (FR-38 AC-38.6), Bun-runtime prerequisite section, worked custom-tracker example (FR-38 / AC-38.5).
- **`docs/patterns.md` § Tracker Mode Probe** — the canonical Schema L probe every mode-aware skill runs as its first action.
- **`docs/ticket-binding.md` (FR-32 / AC-32.1..5, Pattern 6)** — 3-tier resolver (branch regex → `active_ticket:` → interactive prompt), mandatory confirmation, conflict handling, URL-paste fallback for custom adapters.
- **`docs/fr-39-sync.md` (FR-39 / AC-39.1..10)** — diff classifier + per-AC prompt (4 options, no bulk shortcuts per AC-39.7) + two-side convergence + sync-log append + cancel semantics + round-trip idempotence.
- **`docs/setup-tracker-mode.md` (FR-30 / AC-30.1..9)** — mode question + Bun check + Linear V1 SSE→V2 migration + `claude mcp list` detection + dry-run `settings.json` diff + test-call verification with hard-stop + Jira per-tenant discovery.
- **`docs/setup-migrate.md` (FR-36 / AC-36.1..8)** — `/setup --migrate` entry point with atomicity guarantee, retry/rollback prompt in NFR-10 canonical shape, and `none→tracker` / `tracker→none` / `<tracker>→<other>` transition procedures.
- **`docs/implement-tracker-mode.md`, `docs/gate-check-tracker-mode.md`, `docs/pr-tracker-mode.md`, `docs/spec-write-tracker-mode.md`, `docs/spec-review-tracker-mode.md`** — per-skill companion docs keeping each skill under NFR-1 (≤300 lines).
- **`tests/fixtures/projects/`** — scenario fixtures (`mode-none-baseline`, `clean-sync`, `tracker-only-ac`, `edited-both`, `tracker-edited-mid-session`, `empty-ac`, `migration-none-to-linear`, `migration-tracker-to-none`, `migration-linear-to-jira`, `migration-atomicity-fail`, `capability-degradation`, `spec-review-tracker-only-ac`) — each documents the expected flow, fail conditions, and AC refs.
- **`tests/fixtures/mcp/{linear,jira}/`** — hand-crafted JSON response fixtures (no recorded PII).
- **`tests/scripts/{capture,verify}-regression.{sh,ts}`** — Pattern 9 byte-diff gate against `tests/fixtures/baselines/m1-m11-regression.snapshot`.

### Changed

- **Mode-aware probe wired into seven skills** (`/setup`, `/spec-write`, `/implement`, `/gate-check`, `/pr`, `/spec-review`, `/spec-archive`). Absence of `## Task Tracking` ≡ `mode: none` per AC-29.5; the tracker-mode branches are literally unreachable on the pre-M12 path (Pattern 9).
- **`skills/setup/SKILL.md`** — +`0. Tracker mode probe` for existing projects, +`0b. --migrate` invocation routing, +`7b. Tracker mode` opt-in question near end of flow (default `none`, skippable). 228 lines (≤300).
- **`skills/implement/SKILL.md`** — Phase 1 step 0 gains ticket-binding + `updatedAt` recording + FR-39 diff/resolve in tracker mode. 279 lines (≤300).
- **`skills/gate-check/SKILL.md`** — Tracker Mode Probe header adds `updatedAt` re-check with AC-39.10 two-option warning and `push_ac_toggle` on gate pass. 131 lines.
- **`skills/pr/SKILL.md`** — Tracker Mode Probe header adds `transition_status(in_review)` + optional `upsert_ticket_metadata` for PR URL (NFR-8 ≤2 MCP calls).
- **`skills/spec-write/SKILL.md`** — step 0 adds ticket-binding + post-save FR-39 diff/resolve before `upsert_ticket_metadata` (AC-34.7, AC-39.9).
- **`skills/spec-review/SKILL.md`** — step 0 pulls ACs via active adapter's `pull_acs` in tracker mode; `mode: none` reads local `specs/requirements.md` as before.
- **`skills/spec-archive/SKILL.md`** — step 0 clarifies that tracker-ticket archival is out of scope; archival still operates on local `specs/` content only.

### Fixed

- `/gate-check` tracker-mode branch explicitly does **not** run full FR-39 resolution (AC-39.10) — it only warns on `updatedAt` mismatch with a two-option response. This prevents bidirectional writes from sneaking into gate checks, which are supposed to be read-mostly.
- **Pre-migration on-disk backup** for `<tracker> → none` and `<tracker> → <other tracker>` migrations (`docs/setup-migrate.md` § Pre-migration on-disk backup). Both paths copy `CLAUDE.md` and `specs/requirements.md` to timestamped `*.pre-migrate-backup-<ISO>` files **before any local mutation**. Defense-in-depth for the FR-39 reconciliation phases: if a partial failure or unwanted merge corrupts local source-of-truth, the operator restores with `mv`. `none → <tracker>` skips the backup (path doesn't write locally until success). Failed `cp` hard-stops migration. Backups are not auto-deleted; sort lexically by ISO timestamp so re-runs never overwrite earlier backups.

### Pattern 9 regression

- `diff <regression-output> tests/fixtures/baselines/m1-m11-regression.snapshot` is empty. `mode: none` output byte-identical to pre-M12 baseline. Stop-ship gate passed.
- **Coverage widened** post-review: `verify-regression.sh` now iterates over three real-shape fixtures — `mode-none-baseline` (Node/TypeScript, original), `mode-none-flutter` (Dart/Flutter), and `mode-none-archived` (Python/FastAPI with archive content that deliberately quotes the `## Task Tracking` heading to prove the Schema L probe only reads `CLAUDE.md`). All three byte-identical to baseline.
- **Probe-wording parity gate** added (`tests/probe-parity.test.ts`, 15 tests): all 7 mode-aware skills must reference the canonical `Schema L probe (see docs/patterns.md § Tracker Mode Probe)` anchor, and the 6 non-`setup` skills must carry the verbatim `mode: none` no-op guard sentence. Catches silent drift if a future edit "improves" the probe in one skill but forgets the others.

### FRs covered

FR-29, FR-30, FR-31, FR-32, FR-33, FR-34, FR-35, FR-36, FR-37, FR-38, FR-39 (11 FRs, 80+ ACs). NFR-1 (size cap) holds for all modified skills. NFR-7 (adapter source ≤500 lines) holds for all helpers. NFR-10 (canonical error shape) applied consistently across AC-30.5, AC-33.4, AC-34.5, AC-35.4, AC-36.7, AC-38.6.

### Known limitations at ship

- **Tier 5 manual conformance** shipped as documented checklist; **not executed** against live Linear / Jira at v1.15.0. MCP tool names in each adapter are marked "provisional (Phase H conformance)" — they follow each tracker's public MCP documentation but have not been verified via authenticated `tools/list` introspection. First operator to authenticate against live MCPs should lock the names.
- Skill file sizes for companion-doc extraction (`docs/*-tracker-mode.md`) chosen conservatively to leave buffer under NFR-1.

## [1.14.1] — 2026-04-14 — "Drift Catcher"

### Fixed

- **`README.md` "Latest:" line refreshed to v1.14.0 "Single File"** — The release line had been left at v1.13.0 "Second Look" during the v1.14.0 bump, advertising the wrong release to new users on the main entry point.
- **`README.md` pattern count corrected from 14 to 22** — The Structure list claimed `docs/patterns.md` held "14 proven patterns"; the file has carried 22 numbered patterns since v1.12.x. Count had drifted silently across multiple releases.

### Changed

- **`CLAUDE.md` Release Checklist promoted from 3 files to 4** — `README.md` added as item #4, with explicit guidance to refresh the "Latest:" line and any counts in the Structure list that the release changed (skill count, pattern count, etc.). Trailing "All three must stay in sync" updated to "All four." Prevents the two drift patterns caught this release from recurring.

### Motivation

Two audit passes on v1.14.0 surfaced that the README had been silently drifting across releases: the "Latest:" line was one version stale, and the `patterns.md` count was 8 patterns behind reality. Root cause: the Release Checklist in `CLAUDE.md` only listed three files, so `README.md` was never on the sync-at-release list. This patch fixes the stale facts and adds the guardrail so future bumps can't miss the README.

## [1.14.0] — 2026-04-13 — "Single File"

### Added

- **Canonical one-at-a-time sentence in `brainstorm/SKILL.md` and `spec-write/SKILL.md` Rules (FR-28 / AC-28.1, AC-28.4, AC-28.5)** — Both skills now carry the byte-identical sentence `Ask one clarifying question per turn. Wait for the answer before asking the next. This rule holds at phase transitions too — when two questions look independent, still ask the first, wait, then ask the second.` as a Rules bullet. Treated as a cross-skill schema (NFR-4 precedent): a Tier 1 `diff` check catches drift on future edits.
- **`### Rationalization Prevention` subsection in `brainstorm/SKILL.md` (FR-28 / AC-28.2)** — New 2-column table (`Excuse` | `Reality`) with 4 rows targeting the specific excuses observed in the v1.13.0-session violation: "These two questions are independent" / "Ask the first, wait, then the second"; "Efficiency wins — batch them" / "Efficiency ≠ batching; the socratic form is the gate"; "The user is responsive, I'll batch" / "Responsiveness is not license to batch"; "We're at the handoff, last chance" / "Phase transitions are where batching happens most — same rule applies". Mirrors the pattern shipped by FR-24 in `/gate-check`.

### Changed

- **Per-section question blocks in `spec-write/SKILL.md` (FR-28 / AC-28.3, AC-28.7)** — The 4 blocks under `#### requirements.md`, `#### technical-spec.md`, `#### testing-spec.md`, `#### plan.md` reshaped from bulleted simultaneous-question lists to explicit ordered-waiting prose ("Ask {Q1}. Wait for the answer. Then ask {Q2}."). Same questions, same steps — only framing changed. No heading renames, no removed steps, no new required user-facing questions.

### Motivation

At the tail of the v1.13.0 session, Claude batched two independent scope-lock questions at the `/brainstorm` → `/spec-write` handoff despite both skills' explicit one-question-at-a-time rule. The rule was documented but not followed rigorously at phase transitions, and `/spec-write`'s bulleted per-section question blocks implicitly encouraged the same batching. This release tightens the wording in both skill files (where downstream-project memory cannot reach) and reshapes `/spec-write`'s structure so the socratic form is visible in the skill body itself. The Rationalization Prevention table targets the three rationalizations observed in-session ("these are independent", "efficiency", "responsive user") plus the phase-transition trap explicitly. Both skills remain well under the NFR-1 300-line budget (`brainstorm` 69, `spec-write` 146).

## [1.13.0] — 2026-04-13 — "Second Look"

### Added

- **Two-pass `/implement` Phase 3 Stage B (FR-23 / AC-23.1..23.8)** — Stage B now delegates to `code-reviewer` **twice in sequence** via the `Agent` tool. **Pass 1 — Spec Compliance** (gated on `specs/requirements.md` existing; silently skipped when `specs/` is absent) asks the subagent whether every change in the diff traces to an AC and flags any undocumented behavior. **Pass 2 — Code Quality** runs only if Pass 1 returned `OVERALL: OK` or Pass 1 was skipped, and applies the canonical 5-criterion rubric. The literal fail-fast rule `If Pass 1 returns critical findings, do NOT run Pass 2; surface Pass 1 findings and stop.` is in the skill body verbatim. Skipped Pass 2 is reported as the literal line `Pass 2: Skipped (Pass 1 critical findings)` under a `### Pass 2: Code Quality` subheading — never silently omitted. `implement/SKILL.md` grew from 238 → 274 lines (still 26 under NFR-1).
- **`### Pass-Specific Return Contracts` in `agents/code-reviewer.md` (FR-23 / AC-23.6)** — New subsection documents the two prompt shapes. Pass 1 returns one `AC-X.Y — OK|CONCERN` line per AC plus one catch-all `Undocumented behavior` line; Pass 2 returns one line per rubric criterion. Both end with `OVERALL: OK` or `OVERALL: CONCERNS (N)` — the existing Schema J shape, reused unchanged at the line level.
- **`### Rationalization Prevention` table in `gate-check/SKILL.md` Red Flags (FR-24 / AC-24.1..24.4)** — Two-column table (`Excuse` | `Reality`) borrowed from the `superpowers` plugin with the 6 canonical rows (`Should work now` / `Run the verification`, `I'm confident` / `Confidence ≠ evidence`, `Just this once` / `No exceptions`, `Linter passed` / `Linter ≠ compiler / tests`, `Agent said success` / `Verify independently`, `Partial check is enough` / `Partial proves nothing`) in that order. No verdict strings changed (NFR-4 preserved).
- **`plugins/dev-process-toolkit/docs/parallel-execution.md` (FR-25 / AC-25.1..25.8)** — New 75-line advisory doc (budget ≤200) covering `## Native Subagents` (links `https://code.claude.com/docs/en/sub-agents`), `## Agent-Teams` (links `https://code.claude.com/docs/en/agent-teams`), and `## Worktree-per-Subagent Isolation`. The top-of-file **Advisory only** disclaimer makes the opt-in framing explicit. The worktree section documents merge-back via `/implement`'s existing recovery options and file-partitioning for conflict avoidance.
- **`## Parallelization` subsection in `implement/SKILL.md` (FR-25 / AC-25.6)** — Placed immediately before `## Phase 3` (not buried in Phase 2 prose) with the literal pointer line `For parallelizable work, see docs/parallel-execution.md before dispatching.` Ensures the new doc is consulted on every `/implement` run instead of becoming dead weight.
- **`### Task Sizing` in `templates/spec-templates/plan.md.template` (FR-26 / AC-26.1..26.3)** — Tasks now render as 2-line entries (`- [ ] Action` + indented `verify:` line). New sizing note carries the literal `Each task should be ≈ one commit's worth of work — small enough that the verification step is unambiguous`. Anti-pattern callout lists three bad task shapes (`Implement entire feature`, `Refactor and add tests and update docs`, `Clean up technical debt`) each with a one-line reason.
- **`Task Sizing` reference in `spec-write/SKILL.md` (FR-26 / AC-26.4)** — `plan.md` step now instructs `/spec-write` to generate tasks conforming to the template's 2-line shape and points back at the template for the anti-pattern callout.

### Changed

- **`disable-model-invocation: true` dropped from `/implement` and `/pr` (FR-27 / AC-27.1..27.6)** — The flag was a leaky workaround blocking legitimate composition from agent-teams subagents (a subagent could not invoke `/implement` via the `Skill` tool and had to read `SKILL.md` body manually). Flag is retained on `/setup` only (bootstrap skill — a subagent re-running `/setup` mid-flight would clobber the working tree). `docs/skill-anatomy.md` Best Practices narrowed to recommend the flag only for bootstrap-style skills.
- **`docs/skill-anatomy.md` § Subagent Execution** — Gained a brief "Sequential multi-pass variant" note pointing at the Stage B two-pass template as the canonical example of stacking the `Agent`-tool primitive.
- **Root `CLAUDE.md` agent line** — Updated to describe `code-reviewer` as "invoked twice by /implement Stage B: Pass 1 spec-compliance, Pass 2 code-quality".
- **`README.md`** — `/implement` row describes the two-pass Stage B; `code-reviewer` agent bullet enumerates the pass-specific return contracts; Latest-release pointer updated to v1.13.0.

### Motivation

The single Stage B review from v1.12.0 conflated "did we build the right thing" (spec compliance) with "did we build it well" (code quality), leaving the subagent with no way to escalate a wrong-feature finding over a minor style nit. Splitting Pass 1 and Pass 2 with fail-fast between them makes the cheaper gate (spec compliance) the one that runs first and stops the review early when the change is fundamentally wrong. The rationalization-prevention table in `/gate-check` is the cheap deterrent against "should work now" / "I'm confident" / "linter passed" reasoning — same cost as a single bullet list, roughly one order of magnitude higher salience. `docs/parallel-execution.md` closes the documentation gap for the worktree + subagents + agent-teams patterns the toolkit already relies on (M10 itself was implemented under a team-lead + implementer pair inside a worktree) without pushing implementation-pattern prose into the ~270-line `implement/SKILL.md`. The `plan.md.template` tightening is the lesson from prior milestones where "Task 1 — Implement entire feature" showed up and there was no obvious verification step to gate on.

### Dogfood validation

Task 12 of M10 ran `/implement` on M10 itself end-to-end through the new two-pass Stage B. Pass 1 and Pass 2 both fired on the M10 change set and returned `OVERALL: OK`; a synthetic spec-drift variant (adding an undocumented function) was reasoned through to confirm Pass 2 is reported as `Pass 2: Skipped (Pass 1 critical findings)` on fail-fast, per AC-23.5. All four FRs passed Tier 1 static verification and Tier 2 behavioral scenarios.

## [1.12.0] — 2026-04-11 — "Dead Branches"

### Added

- **`/implement` Phase 3 Stage B now delegates to `code-reviewer` via explicit `Agent`-tool invocation (FR-22 / AC-22.2)** — Stage B is no longer an inline rubric copy. The skill spells out the exact prompt template (changed files from `git diff --name-status <base-ref>`, Phase 1 AC checklist as context, stack hints from CLAUDE.md, explicit instruction to **not** check spec compliance), the expected return shape (`<criterion> — OK` / `<criterion> — CONCERN: file:line — <reason>`, ending with `OVERALL: OK` or `OVERALL: CONCERNS (N)`), and the Stage B pass/fail integration logic including an inline-fallback path if the subagent errors or returns an unparseable shape.
- **`docs/skill-anatomy.md` gains a concrete `Agent`-tool delegation example (AC-22.8)** — The Subagent Execution section now leads with a copy-pasteable example adapted from `/implement` Phase 3 Stage B as the reference implementation. The existing abstract `context: fork` example is retained but explicitly labeled "Alternative — unexercised in this plugin as of v1.12.0" since 0 of 12 skills use that frontmatter.
- **`docs/implement-reference.md` gains a Milestone Archival Procedure section** — Sub-steps a–i (archive target resolution, collapse rule, write-then-delete ordering, incomplete-matrix fallback) moved here from the skill body to free up line budget for the new delegation block while keeping the procedure fully documented.

### Changed

- **`agents/code-reviewer.md` is now the canonical review rubric for the plugin (AC-22.3, AC-22.5)** — Stack-specific review checklist (Flutter / React / MCP / API) moved here from `implement/SKILL.md` Stage B. The old Spec Compliance section is deleted — `/spec-review` remains the sole canonical home for AC→code traceability, and `code-reviewer` now covers quality, security, patterns, and stack-specific only. The agent file documents its exact return shape at the bottom so callers can parse findings deterministically.
- **`gate-check/SKILL.md` Code Review section points at `agents/code-reviewer.md` as its rubric source (AC-22.4)** — Gate-check continues to run the review **inline** (synchronous, no delegation) because a gate verdict must return in one turn. Only the rubric source is unified, not the execution path.
- **`simplify/SKILL.md` wording aligned with `code-reviewer.md` where they overlap (AC-22.6)** — Simplify is not converted to delegation; its scope (reuse / quality / efficiency cleanup) remains distinct. Where criteria overlap (naming, hardcoded values, pattern compliance), simplify now explicitly defers to the code-reviewer rubric to prevent contradictory guidance.
- **`docs/adaptation-guide.md` Step 6 rewritten (AC-22.7)** — The stale `test-writer` and `debugger` bullets are gone; `code-reviewer` is described as the canonical review agent with `/implement` Phase 3 Stage B as the reference delegation point and a link to the `docs/skill-anatomy.md` example.
- **`plugins/dev-process-toolkit/skills/implement/SKILL.md` shrunk from 276 → 238 lines (AC-22.9)** — 38-line reduction buffers NFR-1 (300-line skill cap) for future Phase 3 additions. Achieved by compressing Pre-flight + Partial Failure Recovery, moving the Milestone Archival sub-steps to `implement-reference.md`, and delegating the Stage B rubric body to `code-reviewer.md`.
- **Skill and agent count across `CLAUDE.md` and `README.md`** updated to reflect the single remaining agent.

### Removed

- **`plugins/dev-process-toolkit/agents/test-writer.md` deleted (AC-22.1)** — Orphaned since inception: zero skill invocation sites, weaker duplicate of `/tdd` (RED → GREEN → VERIFY with shallow-assertion anti-patterns). `rg 'test-writer' plugins/` now returns zero matches (CHANGELOG.md is the only remaining reference).
- **Spec Compliance section in `agents/code-reviewer.md`** — Deleted outright (not relocated). `/spec-review` was already the canonical home for AC→code traceability, and `code-reviewer` now covers quality, security, patterns, and stack-specific only.

### Motivation

A plugin audit on 2026-04-11 turned up two dead subagents (`code-reviewer` and `test-writer`) with zero invocation sites since the plugin's inception, plus duplicate review-rubric logic spread across four files (`gate-check`, `implement` Phase 3 Stage B, `simplify`, `code-reviewer.md`). `docs/skill-anatomy.md` documented `context: fork` + custom-agent delegation, but 0 of 12 skills exercised it — an advertised pattern that had never been road-tested. Meanwhile `implement/SKILL.md` sat at 276/300 against NFR-1 and its Stage B inlined ~60 lines of review rubric that would benefit from context-isolated delegation. v1.12.0 picks the boring, known-to-work path (explicit `Agent`-tool invocation from inside the skill body) rather than the unexercised `context: fork` alternative, gives `code-reviewer` a real delegation point so it stops being dead code, deletes `test-writer` so the plugin stops advertising an entry point that doesn't exist, and consolidates the review rubric into a single canonical home.

### Dogfood validation

As part of task 11 in M9, `/implement` was run against M9 itself and the new Stage B delegation was used to spawn `code-reviewer` on the in-flight change set. The subagent returned findings in the exact `OVERALL: CONCERNS (N)` shape the Stage B integration logic parses, caught legitimate issues (stale `test-writer` references in `CLAUDE.md` and `README.md`, an unresolved `<base-ref>` placeholder in the Stage B prompt template, skill-anatomy example missing an exclusion clause), and proved the delegation pattern is round-trip-executable by a fresh Claude instance reading the skill cold. All findings were resolved before the version bump.

## [1.11.0] — 2026-04-10 — "Residue Scan"

### Added

- **Post-archive drift check (FR-21)** — Every archival operation (both `/spec-archive` and `/implement` Phase 4 auto-archival) now runs a two-pass drift check and emits a unified Schema I advisory report. **Pass A** greps live spec files for orphan `M{N}` / `FR-{N}` / `AC-{N}.` token references that survived the archival (severity `high`). **Pass B** has Claude re-read each live spec with a bounded brief — just-archived IDs plus a one-paragraph title+goal excerpt of each new archive file — to flag scope-limiting narrative that assumes the archived milestones were the whole project (severity `medium`).
- **3-choice UX, never blocks archival** — When the drift report is non-empty, the user picks between addressing flags inline (with per-edit approval), saving the report to `specs/drift-{YYYY-MM-DD}.md` for later, or acknowledging and continuing. Empty reports emit the literal `No drift detected` and continue silently. The archival operation itself is never blocked by drift findings, and Pass B never auto-edits narrative.
- **`docs/patterns.md` — `### Pattern: Post-Archive Drift Check`** — Documents the two-pass rationale, the Flutter dogfood canary example verbatim, why Pass B is load-bearing despite its false-positive rate, and the accuracy-first tradeoff decision from the brainstorm session.

### Motivation

The v1.10.0 dogfood run on a Flutter project surfaced the residue problem: archiving M1–M4 (documentation milestones) cleanly moved the blocks and ACs, but left `requirements.md` Overview calling the project a "layered documentation set" and Out-of-Scope saying "Code changes — documentation only" while M5 (a code milestone) was in flight. Pure grep missed it — the phrasing uses no literal `M{N}` tokens — and a manual four-file consistency pass after every archival was the cost. FR-21 makes that scan automatic and advisory, keeping the archival flow fast and the live specs honest.

## [1.10.0] — 2026-04-09 — "Bounded Context"

### Added

- **Auto-archival in `/implement` Phase 4 (FR-16)** — When a milestone ships and the human approves the Phase 4 report, the milestone block and its traceability-matched ACs move automatically out of `plan.md` / `requirements.md` into `specs/archive/M{N}-{slug}.md`, leaving blockquote pointer lines in place. Live spec files stay size-bounded regardless of project age; hot-path token cost stays roughly constant.
- **`/spec-archive` escape-hatch skill (FR-17)** — Manual archival for any user-selected milestone, FR, or AC block, with an explicit diff approval gate. Covers reopens, cross-cutting ACs, and anything auto-archival can't reach. Reopened milestones produce `-r2` / `-r3` revision files; the archive is append-only.
- **Stable anchor IDs on spec headings (FR-18)** — `{#M{N}}` and `{#FR-{N}}` anchors are now baked into the spec templates and enforced by `/spec-write` and the `/setup` doctor check. Archival pointers survive heading renames and reorders.
- **`specs/archive/` directory convention and rolling index (FR-19)** — `/setup` scaffolds `specs/archive/index.md` from day one. `/implement` and `/gate-check` never read the archive; `/spec-review` may consult the index on explicit historical queries.
- **Documentation, README, and project CLAUDE.md coverage (FR-20)** — `docs/patterns.md` gains an Archival Lifecycle pattern; `docs/sdd-methodology.md` documents compactable specs; `docs/adaptation-guide.md` gains a `## Customizing Archival` section; README lists the 12th skill and links here; project CLAUDE.md updates skill count.
- **`CHANGELOG.md`** (this file) — Single place for release notes; replaces the previous "What's new" block in README.

### Changed

- Skill count: **11 → 12** (added `/spec-archive`).
- `plugins/dev-process-toolkit/skills/implement/SKILL.md` Phase 3 Stage C hardening examples extracted to `plugins/dev-process-toolkit/docs/implement-reference.md` to stay under NFR-1's 300-line cap. Final size: 272 lines.
- Release checklist in `CLAUDE.md` now includes a mandatory CHANGELOG.md update step.

### Dogfood validation

As part of the M7 milestone, the shipped v1.8/v1.9 content (M1–M6 in `specs/plan.md` and FR-1..FR-15 in `specs/requirements.md`) was retroactively compacted into `specs/archive/` using the new `/spec-archive` skill. This both validates the feature end-to-end and proves NFR-5:

- `specs/plan.md`: **374 → 139 lines (−63%)**
- `specs/requirements.md`: **440 → 218 lines (−50%)**
- 6 Schema G archive files created (one per shipped milestone) plus `specs/archive/index.md`.

### Opt out

Delete `specs/archive/` — the auto-path skips silently when the directory is absent. See `plugins/dev-process-toolkit/docs/adaptation-guide.md` § *Customizing Archival* for the full opt-out and manual-archival recipe.

## [1.9.0] — 2026-04-07 — M6: ADAPT Marker Cleanup

### Removed

- Manual setup path from docs and README — plugins run from the marketplace directory, users never edit skill files directly.
- `<!-- ADAPT -->` markers in `skills/**` and `agents/**` (converted to plain-text runtime LLM instructions that reference the project CLAUDE.md).

### Changed

- `docs/adaptation-guide.md` reframed as a "customize after `/setup`" reference rather than a manual-setup guide.
- Template `<!-- ADAPT -->` markers preserved (unchanged — templates are copied into user projects where manual edits are expected).

## [1.8.0] — 2026-04-07 — "Depth over Breadth"

### Added

- Drift detection in `/gate-check` and `/implement` Phase 4 (FR-1).
- Security scanning guidance in `/gate-check` Commands section (FR-2).
- CI/CD parity: structured JSON output from `/gate-check` plus starter GitHub Actions configs for TypeScript/Python/Flutter (FR-3).
- Doctor validation in `/setup` — checks tools, gate commands, CLAUDE.md, settings.json (FR-4).
- Spec deviation auto-extraction in `/implement` Phase 4 (FR-5).
- Spec breakout protocol in `/implement` (FR-6) — stop when ≥3 `contradicts`/`infeasible` deviations accumulate in one milestone.
- Spec-to-code traceability map in `/spec-review` (FR-7).
- Shallow test detection in `/tdd` and `/implement` (FR-8).
- Visual-check MCP fallback with manual verification checklist (FR-9).
- Structured risk scan in `/spec-write` with explicit categories + 3-tier severity (FR-10).
- Code-reviewer agent spec compliance section (FR-11).
- Worktree partial failure recovery in `/implement` (FR-12).
- Golden path workflows (Bugfix / Feature / Refactor) in CLAUDE.md template + `/setup` report (FR-13).
- Enhanced spec templates with security/abuse cases, measurable NFRs, negative ACs, ADR tables (FR-14).
- 6 cross-skill schemas (A–F) documented in `technical-spec.md` and enforced in NFR-4.

### Notes

- NFR-1 skill size cap: 300 lines per skill file with an overflow rule extracting long content to `docs/<skill-name>-reference.md`.

## [1.7.0] and earlier

See `git log --oneline` for the full history. Notable earlier releases:

- **v1.7.0** — Phase 3 hardening stage in `/implement`; spec deviation handling; 5 new patterns.
- **v1.6.0** — Added `/debug` and `/brainstorm` skills plus 6 process improvements.
- **v1.5.0** — Spec cross-check consistency step in `/spec-write`.
- **v1.4.x** — Initial marketplace metadata, MCP server config, bug-fix passes from real-world testing.
