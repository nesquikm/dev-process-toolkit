#!/usr/bin/env bash
exec bun run "${CLAUDE_PLUGIN_ROOT}/templates/hooks/_lib/hooks/pre-fork-git-guard.ts"
