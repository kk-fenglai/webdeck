#!/bin/bash
# Temporary: the real Claude Code signs in to this site. It needs no Claude account for that; the browser is Chromium.
set -u
export CC_DIR="$(mktemp -d)"; cd "$CC_DIR"
claude --version
claude mcp add --transport http allpage http://localhost:3000/api/mcp
(cd "$GITHUB_WORKSPACE" && node --import tsx scripts/connect-walk/claude-code.mts)
claude mcp list
