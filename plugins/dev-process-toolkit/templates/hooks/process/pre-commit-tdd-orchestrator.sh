#!/usr/bin/env bash
exec "$BASH" "${CLAUDE_PLUGIN_ROOT}/templates/hooks/process/_launch-blocking.sh" commit bun run "${CLAUDE_PLUGIN_ROOT}/templates/hooks/_lib/hooks/pre-commit-tdd-orchestrator.ts"
