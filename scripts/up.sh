#!/bin/sh
# Start stoXastic and its panel together, and stop them together.
#
#   sh scripts/up.sh [--config <path>]
#
# Every argument goes to both, so each reads the same config. PORT gives the
# panel a fixed port, and RUN_FLAGS goes to `run` alone, such as --no-check.
# Ctrl-C stops both. If either one ends by itself, the other is stopped too,
# so nobody watches a panel on work that is not going on.

stoxastic="$(dirname "$0")/../bin/stoxastic.js"
run=
panel=
stopped=
trap 'stopped=1; kill $run $panel 2>/dev/null' INT TERM

echo 'Starting stoXastic and its panel. Ctrl-C stops both.'
node "$stoxastic" panel ${PORT:+--port "$PORT"} "$@" &
panel=$!
# shellcheck disable=SC2086 # RUN_FLAGS is a list of flags.
node "$stoxastic" run $RUN_FLAGS "$@" &
run=$!

while kill -0 "$run" 2>/dev/null && kill -0 "$panel" 2>/dev/null; do sleep 1; done
kill "$run" "$panel" 2>/dev/null
wait "$run"
ran=$?
wait "$panel"
shown=$?

[ -n "$stopped" ] && exit 0
[ "$ran" -ne 0 ] && exit "$ran"
exit "$shown"
