# /tdd fork test runs

Every test run a /tdd fork makes is bounded, and every test cleans up after itself. A hung test host that outlives its fork stays behind as an orphan, often for hours.

## Bound every run

This covers every test run a fork or the orchestrator makes:

- the test-writer's RED run;
- the implementer's first run and its GREEN run;
- the refactorer's baseline run and its run after the refactor;
- the gate run the spec-reviewer reads;
- the orchestrator's own re-runs: after the test-writer, after each implementer, after a restore, after the refactor.

Each one runs under one outer bound of `<s>` seconds. Use the shipped wrapper first; the three forms after it are accepted too:

- `"${CLAUDE_PLUGIN_ROOT}/adapters/_shared/bin/bounded-run" <s> <test command>` — the STE-917 perl form below as a shipped executable. It also ends every process still in the run's group after a runner that exits on its own, and prints `bounded-run: reaped <n> leftover process(es)` on stderr when it did. Wrap the project's own test command (its Key Commands entry), not a runner called by hand. TERM, INT or HUP sent to the wrapper itself ends the whole group the same way, so an interrupted call leaves no orphan; the three stay blocked from before the fork until the wrapper's handlers are set, so one that lands in between is held, not lost.
- `perl -e '$t=shift; $p=fork; if(!$p){setpgrp; exec @ARGV or exit 127} $SIG{ALRM}=sub{kill "TERM",-$p; for(1..50){select undef,undef,undef,.1; waitpid $p,1; kill(0,-$p) or exit 124} kill "KILL",-$p; exit 137}; alarm $t; waitpid $p,0; exit($?&127 ? 128+($?&127) : $?>>8)' <s>`
- `timeout -k 5 <s>`
- `gtimeout -k 5 <s>`

Each form is a process-group timeout. In a tdd fork the `pre-fork-git-guard` hook refuses a known test runner (`flutter test`, `pytest`, `make test` and the like) run outside these forms, and prints the command wrapped in `bounded-run`. At `<s>` it sends TERM to every process in the runner's process group, not only the shell, and KILL after a 5 s grace, so a host that ignores TERM ends too. A `trap … EXIT` in the runner's shell runs on the TERM, before any KILL. The perl form needs no extra binary. It starts the runner in a group of its own and watches that whole group: it exits 124 as soon as the group is gone after the TERM, or sends KILL to the whole group after the grace and exits 137, as `timeout -k` does. A runner killed by a signal exits 128 plus the signal number, so a crash never reads as a pass. Exit 137 is therefore ambiguous: the KILL after the grace and a runner the system killed (an out-of-memory kill is a SIGKILL too) both give it, so read the run's output before calling a 137 a hang. `timeout -k` sends KILL only while the runner it started is still alive, so prefer the perl form when a test host may ignore TERM. A bare `alarm`, or a runner's own per-test timeout, is not enough, because neither ends a synchronous hang. Set the Bash call's own timeout parameter above `<s>` plus the grace. Its default is 120 s.

**Limits.** A process that leaves the group escapes every form: one that starts its own session (`setsid`, or a spawn with `detached: true`) is out of reach of a group signal. Such a host falls to the teardown rule below, so the test that starts it must end it.

Never start a test run in the background: not with `run_in_background`, not with a trailing `&`, and not with `nohup … &`. A background run outlives the fork, and nobody is left to end it.

**What the guard reads.** A bound counts per command, wherever that command stands: in a nested shell, a condition, a loop or a substitution. A bound on one command covers nothing else in the chain. The guard refuses a background start from every toolkit fork: a `&` after any command (a brace group, `if`, a loop or `case` included), `( … ) &`, `disown`, zsh's `&!`, `nohup`, `setsid` and `coproc`. Only `bounded-run` reaps a job its command leaves behind: under `timeout -k`, `gtimeout -k` or the perl form the job outlives the call, so the guard refuses it there; one started with `setsid` leaves the group, and no bound reaps it. Text a heredoc or here-string feeds a shell on stdin is read like `bash -c`, for test runs and git calls alike. A kill-after of `0` is no bound.

**What still passes.** The guard cannot read a runner named through a variable (`b=bun; $b test`) or a script file run by path. Bound those yourself. A runner word from a variable (`bun $t`) is refused as unreadable, since it may be `test`. A runner word that holds a `/` names a file, not a subcommand; to run a script whose path is in a variable, write `bun run "$f"`.

The implementer's defect check uses the perl form alone, written out in the implementer's files. Its runner is always a `bash -c` wrapper that ends on the TERM so its restore trap can run; `timeout -k` then sees its runner gone and never sends the KILL, so a descendant that ignores TERM survives. The same holds for a plain test run whose command is a wrapper that ends on TERM.

## Release what a test holds

A test releases every held reply, gate, completer or fake timer it opens, in its own teardown. It never leaves one for the next test to release. Teardown runs whether or not the assertions passed, so a failing test cannot leave a host waiting forever.
