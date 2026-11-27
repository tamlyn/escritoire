#!/bin/sh
# Asks the Escritoire terminal this runs in to open a file in its editor, with
# a private escape sequence that the terminal's screen in main picks up.
if [ $# -ne 1 ]; then
  echo "Usage: escritoire <file>" >&2
  exit 1
fi
case $1 in
  /*) path=$1 ;;
  *) path=$PWD/$1 ;;
esac
printf '\033]@OSC@;%s\033\\' "$path"
