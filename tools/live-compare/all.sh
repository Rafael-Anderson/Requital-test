#!/usr/bin/env bash
# all.sh <outdir> <hosts file>: look.mjs over the hosts, two at a time per process.
set -u
d="$(cd "$(dirname "$0")" && pwd)"; read -ra h < "$2"
export NODE_USE_ENV_PROXY=1 NODE_NO_WARNINGS=1
for ((i = 0; i < ${#h[@]}; i += 2)); do node "$d/look.mjs" "$1" "${h[@]:i:2}" & done
wait
