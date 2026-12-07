# /tdd fork test runs

Every test run a /tdd fork makes is bounded, and every test cleans up after itself. A hung test host that outlives its fork stays behind as an orphan, often for hours.

## Bound every run

This covers every test run a fork makes:

- the test-writer's RED run;
- the implementer's first run and its GREEN run;
- the refactorer's baseline run and its run after the refactor;
- the gate run the spec-reviewer reads.

Each one runs under one outer bound of `<s>` seconds, using one of these three forms:

- `perl -e '$SIG{ALRM}=sub{$SIG{TERM}="IGNORE"; kill "TERM",-$$; sleep 5; kill "KILL",-$$}; setpgrp; alarm shift; system @ARGV; exit $?>>8' <s>`
- `timeout -k 5 <s>`
- `gtimeout -k 5 <s>`

Each form is a process-group timeout. At `<s>` it sends TERM to every process in the runner's process group, not only the shell, and KILL after a 5 s grace, so a host that ignores TERM ends too. The perl form needs no extra binary, and it sends KILL to the whole group after the grace. `timeout -k` sends KILL only while the runner it started is still alive, so prefer the perl form when a test host may ignore TERM. A bare `alarm`, or a runner's own per-test timeout, is not enough, because neither ends a synchronous hang. Set the Bash call's own timeout parameter above `<s>` plus the grace. Its default is 120 s.

**Limits.** A process that leaves the group escapes every form: one that starts its own session (`setsid`, or a spawn with `detached: true`) is out of reach of a group signal. Such a host falls to the teardown rule below, so the test that starts it must end it.

Never start a test run in the background: not with `run_in_background`, not with a trailing `&`, and not with `nohup … &`. A background run outlives the fork, and nobody is left to end it.

The implementer's defect check uses the same bound and keeps its own wording in the implementer's files.

## Release what a test holds

A test releases every held reply, gate, completer or fake timer it opens, in its own teardown. It never leaves one for the next test to release. Teardown runs whether or not the assertions passed, so a failing test cannot leave a host waiting forever.
