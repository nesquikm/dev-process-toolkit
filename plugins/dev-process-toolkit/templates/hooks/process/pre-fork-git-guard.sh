#!/usr/bin/env bash
exec "$BASH" "${CLAUDE_PLUGIN_ROOT}/templates/hooks/process/_launch-blocking.sh" fork bun run "${CLAUDE_PLUGIN_ROOT}/templates/hooks/_lib/hooks/pre-fork-git-guard.ts"
