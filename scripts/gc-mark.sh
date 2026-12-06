#!/usr/bin/env bash
# The mark step of garbage collection (B9, FINDINGS R8): prints, one per line, every LFS oid
# that any ref of a repo reaches, in all of its history (`git lfs ls-files --all`).
#
#   GC_READ_TOKEN=<read token> bash scripts/gc-mark.sh <remote url>
#   bash scripts/gc-mark.sh <remote url>            (no token: public or local remote)
#
# It runs in two places: inside the sandbox container of the weekly cron job (copied to
# /usr/local/bin/gc-mark by sandbox/Dockerfile), and on an operator's machine through
# scripts/gc.ts. The remote is the Artifacts Git URL, not hoard's: this is a read of pointer
# files only, no LFS object is downloaded.
#
# Output is the oids and nothing else. Any failure exits non-zero with a message on stderr
# and no partial list on stdout, and callers must then not sweep the repo: a missing list is
# not an empty list.
#
# The token goes to git through the environment (GIT_CONFIG_*), so it never appears in a
# command line, `ps`, or this script's output.

set -euo pipefail

remote="${1:?usage: gc-mark.sh <remote url>}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

export GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
if [ -n "${GC_READ_TOKEN:-}" ]; then
  export GIT_CONFIG_COUNT=2
  export GIT_CONFIG_KEY_0=http.extraHeader
  export GIT_CONFIG_VALUE_0="Authorization: Bearer ${GC_READ_TOKEN}"
  export GIT_CONFIG_KEY_1=credential.helper
  export GIT_CONFIG_VALUE_1=
fi

git clone --quiet --mirror "$remote" "$work/mirror.git" >&2
cd "$work/mirror.git"
# `--long` prints the full 64 character oid. The list is built in a variable first, so a
# failure of git-lfs stops the script before anything reaches stdout.
oids="$(git lfs ls-files --all --long | awk '{print $1}' | sort -u)"
if [ -n "$oids" ]; then printf '%s\n' "$oids"; fi
