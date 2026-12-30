#!/usr/bin/env bash
# The shared launcher of the blocking hooks.
#   _launch-blocking.sh <commit|fork|tracker> <command ...>
# The first word names the rule for a crash; the rest is the command that runs
# the hook, whose last word is the hook's file. A hook that ends on purpose with
# 0 or 1 prints the proof as its last line; exit 2 needs none; 126 and 127 mean
# that Bun is missing; every other end is a crash. A hook that runs longer than
# its limit is ended and treated as crashed.

rule=$1
shift
hook=${!#}
hook=${hook##*/}
hook=${hook%.ts}
proof="$$-$RANDOM$RANDOM$RANDOM"
nl=$'\n'

# Says how the hook ended.
ending() {
  if [ "$1" -gt 128 ]; then
    printf 'killed by signal %s (exit %s)' "$(($1 - 128))" "$1"
  else
    printf 'exit code %s' "$1"
  fi
}

# Sets `found` to the program: a standard folder first, then the PATH, which may
# hold nothing but bun.
tool() {
  for found in "/bin/$1" "/usr/bin/$1"; do
    [ -x "$found" ] && return
  done
  found=$1
}

# Prints every "command" field of the payload with the escaped line breaks and
# tabs as spaces. Fails when no such field can be read.
command_field() {
  local fields
  tool grep
  fields=$(printf '%s' "$payload" 2>/dev/null |
    LC_ALL=C "$found" -Eo '"command"[[:space:]]*:[[:space:]]*"([^"\\]|\\.)*"') || return 1
  tool sed
  printf '%s\n' "$fields" | LC_ALL=C "$found" 's/\\[ntr]/ /g'
}

# True unless the command is read and holds neither git nor the word gh, in upper
# or lower case.
may_commit() {
  local text
  text=$(command_field) || return 0
  tool grep
  printf '%s\n' "$text" 2>/dev/null |
    LC_ALL=C "$found" -Eiq 'git|(^|[^[:alnum:]_])gh([^[:alnum:]_]|$)'
  # Only "no match" clears the call; a grep that failed does not.
  [ $? -ne 1 ]
}

# Lets a call that was not checked go on, and tells the operator.
go_on() {
  printf '{"systemMessage": "The %s hook %s, so it did not check this call. The call goes on."}\n' "$hook" "$1"
  exit 0
}

# True unless the payload is read and holds no match for the pattern. A quoted
# name inside a command text is escaped in JSON, so it does not match.
payload_has() {
  [ -z "$unread" ] || return 0
  tool grep
  printf '%s' "$payload" 2>/dev/null | LC_ALL=C "$found" -Eq "$1"
  [ $? -ne 1 ]
}

# True when the call comes from a DPT fork.
dpt_fork() {
  payload_has '"agent_type"[[:space:]]*:[[:space:]]*"dev-process-toolkit:' &&
    payload_has '"agent_id"[[:space:]]*:[[:space:]]*"[^"]'
}

background_run() {
  payload_has '"run_in_background"[[:space:]]*:[[:space:]]*true'
}

# Ends a call the hook did not check. The first word is crashed or late, the
# second how the hook crashed.
unchecked() {
  local how when again why remedy update through='; this rule lets those through'
  update='update Bun (bun upgrade, or brew upgrade bun) or the plugin (claude plugin update dev-process-toolkit@dev-process-toolkit)'
  if [ "$1" = late ]; then
    how="ran out of time after $limit seconds"
    when='When the check runs out of time'
    again='If it repeats, look for what keeps the check busy, such as a held git lock or a slow disk or network, or'
  else
    how="crashed ($2)"
    when='After a crash'
    again='If it repeats,'
  fi
  # Without the input every call is refused, an update too.
  [ -z "$unread" ] || through=
  case $rule in
    commit)
      may_commit || go_on "$how"
      why=" $when, a command that holds git anywhere (also in a path or an address) or the word gh is refused, as is one that can't be read."
      remedy="try again. $again $update$through. Until then you can run the command in a terminal of your own."
      ;;
    fork)
      # Outside DPT forks the fork guard guards nothing.
      dpt_fork || go_on "$how"
      background_run || may_commit || go_on "$how"
      why=" $when, a DPT fork's background run is refused, and so is its command that holds git anywhere or the word gh, or that can't be read."
      remedy="try again. A fork can't update anything: if it repeats, end with a report that names the $hook hook, so that the main session can update Bun or the plugin."
      ;;
    tracker)
      why=" $when, every tracker write is refused."
      remedy="try again. $again $update. Until then the operator can make the change in the tracker itself."
      ;;
    *)
      why=
      remedy='run the call again; if it ends the same way, update Bun or the plugin.'
      ;;
  esac
  printf 'Refusing: the %s hook %s, so this call was not checked.%s\n' "$hook" "$how" "$why" >&2
  printf 'Remedy: %s\n' "$remedy" >&2
  printf 'Context: mode=hook, ticket=unbound, skill=none, hook=%s\n' "$hook" >&2
  exit 2
}

# Sets `limit` to the seconds this hook may run: the timeout of its entry in
# hooks.json less 5. Empty when no such timeout can be read. The file is read in
# parts that end at a brace. The brace of ${CLAUDE_PLUGIN_ROOT} cuts the entry in
# two, so the timeout is in the part with the hook's name or in the one before.
read_limit() {
  local part last= number='"timeout"[[:space:]]*:[[:space:]]*([0-9]+)'
  local file=${BASH_SOURCE[0]%/*}/../../../hooks/hooks.json
  limit=
  [ -r "$file" ] || return
  while IFS= read -r -d '}' part || [ -n "$part" ]; do
    case $part in
      *"/$hook.sh"*)
        [[ $part =~ $number || $last =~ $number ]] || return
        [ "${BASH_REMATCH[1]}" -gt 5 ] && limit=$((BASH_REMATCH[1] - 5))
        return
        ;;
    esac
    last=$part
  done <"$file"
}

# Runs the command in a process group of its own and ends the whole group when
# the time is up. Its last line says how the command ended, so that a perl that
# could not do this is told apart. It loads no perl module. The three perl
# settings of the session come as arguments, empty for one that is not set and
# else after an "=", and the command gets them back.
watch='
my ($limit, $mark, @own) = splice @ARGV, 0, 5;
my $pid = fork;
exit 1 unless defined $pid;
if (!$pid) {
  setpgrp 0, 0;
  for my $name (qw(PERL5OPT PERL5LIB PERL_BADLANG)) {
    my $value = shift @own;
    if ($value =~ s/^=//) { $ENV{$name} = $value; } else { delete $ENV{$name}; }
  }
  exec { $ARGV[0] } @ARGV;
  exit($! + 0 == 2 ? 127 : 126);
}
setpgrp $pid, $pid;
my $late = 0;
$SIG{ALRM} = sub { $late = 1; kill "KILL", -$pid; };
for my $name (qw(TERM INT HUP)) {
  $SIG{$name} = sub { kill "KILL", -$pid; $SIG{$name} = "DEFAULT"; kill $name, $$; };
}
alarm $limit;
1 while waitpid($pid, 0) == -1 && $! + 0 == 4;
my $status = $?;
alarm 0;
$status = $status & 127 ? 128 + ($status & 127) : $status >> 8;
binmode STDOUT;
syswrite STDOUT, "\n$mark " . ($late ? "late" : $status) . "\n";
exit $status;
'

# Runs the hook. Sets `out` and `status`; `status` is late when it ran too long.
run_hook() {
  local mark="dpt-watch-end $proof" perl=/usr/bin/perl
  read_limit
  if [ -n "$limit" ] && [ -x "$perl" ]; then
    out=$(
      printf '%s' "$payload" 2>/dev/null |
        DPT_HOOK_PROOF=$proof PERL5OPT='' PERL5LIB='' PERL_BADLANG=0 "$perl" -e "$watch" "$limit" "$mark" \
          "${PERL5OPT+=$PERL5OPT}" "${PERL5LIB+=$PERL5LIB}" "${PERL_BADLANG+=$PERL_BADLANG}" "$@"
      exit "${PIPESTATUS[1]}"
    )
    status=$?
    case $out in
      *"$nl$mark "*)
        status=${out##*"$nl$mark "}
        out=${out%"$nl$mark "*}
        while [ "${out%"$nl"}" != "$out" ]; do out=${out%"$nl"}; done
        return
        ;;
    esac
    # A perl that was killed took the hook with it; any other did not run it.
    [ "$status" -gt 128 ] && return
  fi
  out=$(
    printf '%s' "$payload" 2>/dev/null |
      DPT_HOOK_PROOF=$proof "$@"
    exit "${PIPESTATUS[1]}"
  )
  status=$?
}

unread=
tool cat
payload=$("$found") || unread=1
if [ -n "$unread" ]; then
  payload=
  unchecked crashed 'its input could not be read'
fi

# The project's bunfig.toml and .env files are not for the hooks. Tried with Bun
# 1.0.36 to 1.4.4. Bun 1.0.0 does not run a hook with these options: it ends in
# silence, which counts as a crash.
if [ "$1" = bun ]; then
  shift
  set -- bun --config=/dev/null --env-file=/dev/null --no-env-file "$@"
fi
run_hook "$@"

case $status in
  late) unchecked late ;;
  2) exit 2 ;;
  126 | 127)
    printf '{"systemMessage": "bun could not be run, so the %s hook did not check this call."}\n' "$hook"
    exit 0
    ;;
esac

end="dpt-hook-end $proof $status"
case $out in
  "$end") body= ;;
  *"$nl$end") body=${out%"$nl$end"} ;;
  *) unchecked crashed "$(ending "$status")" ;;
esac
[ -n "$body" ] && printf '%s\n' "$body"
exit "$status"
