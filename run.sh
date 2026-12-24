#!/bin/sh
# Starts the sandbox (restarts it if it is already running).
cd "$(dirname "$0")" || exit 1
[ -f .state/lab.pid ] && kill "$(cat .state/lab.pid)" 2>/dev/null && sleep 1
mkdir -p .state && echo $$ > .state/lab.pid
exec node lab.mjs
