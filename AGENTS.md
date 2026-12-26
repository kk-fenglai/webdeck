# Allpage

## How work is split (decided by the user, 2026-12-27)

Who does what:

- **主人** (the user) decides what gets fixed, whether a PR may be merged, and when to release.
- **产品体验官** tries the product and gives the user a table of problems. It sends a new worker to review each PR, gives the user the table of PRs that wait for a merge, and merges after the user's yes. When the user says “正式上线”, it follows the steps in `docs/deploy-vercel.md` and then checks the live site. It writes no code. Nobody else merges or pushes `production`.
- **Allpage 主会话** (the session in the main checkout, the folder that has the branch `main`) turns what the user agreed to into tasks: it writes the brief, sets the risk level and sends a worker. The user's own feature ideas start here. It changes no code and does not merge.
- **The worker that writes code** changes its own branch only. It first writes a test that shows the problem, then the fix. It runs only the related tests locally, pushes when all is done, and opens a draft PR. It neither reviews its own code nor merges.
- **The worker that reviews** is new for each PR and changes nothing. It asks whether the cause is fixed at its source and whether more was changed than needed, then goes through the original problem again.

How to ask the user:

- Whatever needs the user's answer, eye or yes goes from the main session to 产品体验官, which asks for everyone. The main session and the workers do not ask the user directly. A worker tells the main session.
- 产品体验官 gives the user questions and to-dos as tables:
  - Questions: 编号, 问题, 谁碰到的, 严重程度, 建议怎么修, 要主人定什么.
  - PRs that wait for a merge: 编号, 改了什么, 检查, 复审结论, 没测到什么, 风险.

Where work happens:

- Whatever changes a file has its own branch and Orca worktree, small changes too. The worktree is named `<type>-<desc>`, the branch `<type>/<desc>` (e.g. `feat-mcp-free-page` / `feat/mcp-free-page`):
  `orca worktree create --name <type>-<desc> --branch <type>/<desc> --agent claude --prompt "<requirements>"`
- A question that only needs reading can go to an agent in the main checkout:
  `orca agent launch --agent claude --worktree path:<main checkout> --prompt "<question>"`
- Agents already working in a worktree or on such a question do their task there and never dispatch again. Only 产品体验官 and the main session send workers.

From code to a merge. A step that fails stops the ones after it:

1. Code and tests, pushed once as a draft PR.
2. The GitHub check is green.
3. Only when the interface changed: a walk through the changed pages, and no others.
4. The review. If the code changes after it, the check runs again and the review looks at the new part only. After two refusals, the user decides.
5. The table of PRs that wait for a merge, and the user's yes.
6. The merge.

What the user's words allow:

- “合并”: merge into `main`. That checks nothing and releases nothing.
- “正式上线”: release what is on `main`. The check runs once, by hand, and only a green commit goes to `production`, which Vercel deploys.
- “合并并上线”: both, for ordinary changes, and only a green commit here too.
- For the database, sign-in or charging, a yes covers the merge only, whichever words it came in: 产品体验官 asks again before the release.
- Never force push, and never delete a branch without the user's answer.

Every PR description has these four lines: 测试结果 (tests), 走查结果 (walk), 复审结论 (review), 没测到什么 (what was not tested).

## Running the tests

`npm test` fails under cmd/PowerShell (it sets an env var POSIX-style). Run it in bash:
`TSX_TSCONFIG_PATH=apps/web/tsconfig.json node --no-wasm-code-gc --import tsx --test "packages/**/*.test.ts" "apps/web/lib/**/*.test.ts"`

GitHub runs the same tests through `scripts/ci-tests.mjs`. It runs a test file again, once, only when Node itself crashed with `jit_page.has_value()` and nothing else failed; a warning on the check names the file. Any other red check is a real failure: do not rerun it, read it.
