#!/usr/bin/env bash
# Runs a command with the local Supabase stack's env (scripts/dev/local-db.sh env).
#   scripts/dev/with-local-env.sh npx next build
#   scripts/dev/with-local-env.sh npx next start -p 3103
# Variables already set in the environment win, so you can override any of them.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
while IFS='=' read -r key value; do
  case "$key" in ''|\#*) continue ;; esac
  if [ -z "${!key:-}" ]; then export "$key=$value"; fi
done < <(bash "$ROOT/scripts/dev/local-db.sh" env)
exec "$@"
