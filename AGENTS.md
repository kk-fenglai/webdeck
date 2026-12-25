# Allpage

## How work is split (decided by the user, 2026-12-19)

- The main checkout (`C:\Users\davin\OneDrive\Desktop\webdeck`, branch `main`) is for discussing requirements only. The session there does not change code.
- A new feature or a larger change gets its own branch and Orca worktree, named `<type>-<desc>` with branch `<type>/<desc>` (e.g. `feat-mcp-free-page` / `feat/mcp-free-page`), with an agent started in it:
  `orca worktree create --name <type>-<desc> --branch <type>/<desc> --agent claude --prompt "<requirements>"`
- A small read or write change (a question that needs digging, a copy or style tweak, a one-file fix) goes to a sub-chat: a new agent in the main workspace, not the main session itself:
  `orca agent launch --agent claude --worktree path:C:\Users\davin\OneDrive\Desktop\webdeck --prompt "<task>"`
- Agents already working in a worktree or sub-chat do their task there and never dispatch again.
- Never merge, push or delete branches without the user's answer. A push or merge to `main` only reaches GitHub: automatic deployments are off (`apps/web/vercel.json`), and the user deploys production by hand (`docs/deploy-vercel.md`).

## Running the tests

`npm test` fails under cmd/PowerShell (it sets an env var POSIX-style). Run it in bash:
`TSX_TSCONFIG_PATH=apps/web/tsconfig.json node --no-wasm-code-gc --import tsx --test "packages/**/*.test.ts" "apps/web/lib/**/*.test.ts"`

GitHub runs the same tests through `scripts/ci-tests.mjs`. It runs a test file again, once, only when Node itself crashed with `jit_page.has_value()` and nothing else failed; a warning on the check names the file. Any other red check is a real failure: do not rerun it, read it.
