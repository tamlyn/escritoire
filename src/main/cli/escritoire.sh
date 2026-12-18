#!/bin/sh
# Asks the Escritoire terminal this runs in to open a file in its editor (or a
# folder as a project), or to run a command under the IDE, with a private escape sequence that the
# terminal's screen in main picks up. The token proves it came from a program
# in this terminal rather than from text that was merely printed to it.
# Installed as both `escritoire` and `esc`.
name=${0##*/}

usage() {
  echo "Usage: $name <file or folder>" >&2
  echo "       $name run <command> [args...]" >&2
  exit 1
}

# Single quotes unless the argument is plainly safe, so the command reads as typed.
quote() {
  case $1 in
    '') printf "''" ;;
    *[!A-Za-z0-9_@%+=:,./-]*) printf "'%s'" "$(printf %s "$1" | sed "s/'/'\\\\''/g")" ;;
    *) printf %s "$1" ;;
  esac
}

if [ -z "$ESCRITOIRE_TERMINAL_TOKEN" ]; then
  echo "$name only works in an Escritoire terminal." >&2
  exit 1
fi

# Control characters can't be carried in an escape sequence. Checked before
# quoting, since command substitution would silently drop trailing newlines.
for arg in "$PWD" "$@"; do
  case $arg in
    *[[:cntrl:]]*) echo "$name: the arguments and directory can't contain newlines or control characters." >&2; exit 1 ;;
  esac
done

if [ "$1" = run ]; then
  shift
  [ $# -ge 1 ] || usage
  command=
  for arg in "$@"; do
    command="$command $(quote "$arg")"
  done
  command=${command# }
  cwd=$(printf %s "$PWD" | sed 's/%/%25/g; s/;/%3B/g')
  printf '\033]@OSC@;%s;run;%s;%s\033\\' "$ESCRITOIRE_TERMINAL_TOKEN" "$cwd" "$command"
  exit 0
fi

[ $# -eq 1 ] || usage
case $1 in
  /*) path=$1 ;;
  *) path=$PWD/$1 ;;
esac
printf '\033]@OSC@;%s;open;%s\033\\' "$ESCRITOIRE_TERMINAL_TOKEN" "$path"
