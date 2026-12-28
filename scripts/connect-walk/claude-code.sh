#!/bin/bash
# Temporary: the real Claude Code signs in to this site. It needs no Claude account for that; the browser is Chromium.
set -u
export CC_DIR="$(mktemp -d)"; cd "$CC_DIR"
claude --version
claude mcp add --transport http allpage http://localhost:3000/api/mcp
(cd "$GITHUB_WORKSPACE" && node --import tsx scripts/connect-walk/claude-code.mts)
claude mcp list
echo "--- at another address that leads here too"
claude mcp add --transport http other http://127.0.0.1:3000/api/mcp
timeout -k 5 30 claude mcp login --no-browser other < /dev/null 2>&1 | tail -5
claude mcp list | tee /tmp/cc.txt
grep -q 'go to Settings, My account, and copy the address' /tmp/cc.txt
