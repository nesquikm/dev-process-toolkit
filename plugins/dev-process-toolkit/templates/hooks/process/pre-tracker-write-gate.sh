#!/usr/bin/env bash
exec "$BASH" "${CLAUDE_PLUGIN_ROOT}/templates/hooks/process/_launch-blocking.sh" tracker bun run "${CLAUDE_PLUGIN_ROOT}/templates/hooks/_lib/hooks/pre-tracker-write-gate.ts"
