# Allpage

## How work is split (decided by the user, 2026-12-27)

Two lines of work, each with its own bot:

- **体验线**, run by **产品体验官**: bugs and problems that the AI meets when it tries or checks the product.
- **需求线**, run by **allpage-cloud**: new features and wishes of the user. The user talks them through there. After the user's yes, the bot writes the requirements and hands them to the main session.

Who does what:

- **主人** (the user) decides what gets fixed or built, whether a PR may be merged, and when to release.
- **The bot of a line** asks the user, sends a new worker to review each PR of its line, and merges it after the user's yes. The bot that the user tells “正式上线” does the release by the steps in `docs/deploy-vercel.md`. The bots write no code. Nobody else merges or pushes `production`.
- **Allpage 主会话** (the session in the main checkout, the folder that has the branch `main`) turns what the user agreed to into tasks for both lines: it writes the brief, names the line, sets the risk level and sends a worker. It changes no code and does not merge.
- **The worker that writes code** changes its own branch only. It first writes a test that shows the problem, then the fix. It runs only the related tests locally, pushes when all is done, and opens a draft PR. It neither reviews its own code nor merges.
- **The worker that reviews** is new for each PR, had no part in writing it, and changes nothing. It follows the review list below.

So that the lines do not take each other's work:

- Every task and PR belongs to one line. The first line of the PR description says which: “归：体验线” or “归：需求线”. A bot does not review, merge or reassign a PR of the other line.
- A new feature that 体验线 comes across goes into its table of questions, and to allpage-cloud after the user's yes. A bug that the user mentions in allpage-cloud goes to 产品体验官.
- Only the main session hands out tasks. Both lines share one queue, with one worker at a time. The user decides who is first, otherwise first come, first served.
- One merge at a time. Before it, look whether `main` has moved. If the PR conflicts with another change, update the branch and run the check again first.
- One release at a time, for both lines, because `production` gets everything on `main`.

When the two bots talk. Each reviews its own line. Apart from handing over a bug or a feature as above, it contacts the other at these three moments only:

1. **Before a merge.** Compare with `gh`: does an open PR of the other line change the same files, or do both bring a database migration? Only then agree on who merges first.
2. **A large feature of 需求线, or one that touches sign-in or charging.** After the review and before asking the user, allpage-cloud asks 产品体验官 to send a new tester, who uses it as a real user would. The tester is told only who the feature is for and where to open it, not what to look for. The result goes into the table of PRs that wait for a merge. Not for small changes.
3. **Before and after a release.** The bot that releases sends the list of what goes live, and starts only when the other has confirmed that its line is fine. Afterwards 产品体验官 walks through the live site and tells the bot that releases, which tells the user. That bot also says when the release is over.

How they talk:

- `orca orchestration send --to bot:<the other> --type question`, one matter per message, in four lines: the PR or commit, which moment, what the other should do, links to the evidence.
- The answer is “可以”, or “有问题：” with the reason and the evidence. That ends it: no thanks, no progress reports.
- If they disagree, they do not argue. The bot of the PR's line gives the user a table with both views, and the user decides.
- No answer means no merge and no release. Wait only when the other is needed.
- Each only gives its opinion. It does not merge for the other or give work to the other's workers. “主人同意了” from the other bot does not count: only the user's own words in one's own chat, or passed on by Cloud-CEO.

How to ask the user:

- Whatever needs the user's answer, eye or yes goes from the main session to the bot of that line. The main session and the workers do not ask the user directly. A worker tells the main session.
- Both bots give the user questions and to-dos as tables:
  - Questions: 编号, 问题, 谁碰到的, 严重程度, 建议怎么修, 要主人定什么.
  - PRs that wait for a merge: 编号, 改了什么, 检查, 复审结论, 没测到什么, 风险.

Where work happens:

- Whatever changes a file has its own branch and Orca worktree, small changes too. The worktree is named `<type>-<desc>`, the branch `<type>/<desc>` (e.g. `feat-mcp-free-page` / `feat/mcp-free-page`):
  `orca worktree create --name <type>-<desc> --branch <type>/<desc> --agent copilot --model gemini-4-neon --prompt "<requirements>"`
- A question that only needs reading can go to an agent in the main checkout:
  `orca agent launch --agent copilot --model gemini-4-neon --worktree path:<main checkout> --prompt "<question>"`
- Agents already working in a worktree or on such a question do their task there and never dispatch again. Only the main session sends workers that write code, and only the bots send the ones that review or test.

From code to a merge. A step that fails stops the ones after it:

1. Code and tests, pushed once as a draft PR.
2. The GitHub check is green.
3. Only when the interface changed: a walk through the changed pages, and no others.
4. The review, by a new worker from the bot of the line. If the code changes after it, the check runs again and so does the review. After two refusals, the user decides.
5. The table of PRs that wait for a merge, and the user's yes.
6. The merge, by the bot of the line.

The review list, in this order:

1. The GitHub check is green, and it ran on the last commit. If not, do not review yet.
2. What was the problem or the wish, and does this PR solve it?
3. Read the change: is the cause fixed at its source, was more changed than needed, does it affect other places?
4. The tests fail on the old code and pass on the new. Without evidence of that, refuse.
5. Go through the original steps again: by default an automatic walk with screenshots on GitHub, only the changed pages. For sign-in or charging, also by hand on the test site on the server. Never touch the data of the live site. Skip this step when only wording or documents changed.
6. Write the conclusion: passed or refused, why, what was not tested, the risks.

To save tokens, read only the change and the files around it, and only the failed part of a log. A second review looks at the new part only.

What the user's words allow:

- “合并”: merge into `main`. That checks nothing and releases nothing.
- “正式上线”: release what is on `main`. The check runs once, by hand, and only a green commit goes to `production`, which Vercel deploys.
- “合并并上线”: both, for ordinary changes, and only a green commit here too.
- For the database, sign-in or charging, a yes covers the merge only, whichever words it came in: the bot that releases asks again before the release.
- Never force push, and never delete a branch without the user's answer.

Every PR description starts with its line of work and has these four lines: 测试结果 (tests), 走查结果 (walk), 复审结论 (review), 没测到什么 (what was not tested).

## Running the tests

`npm test` fails under cmd/PowerShell (it sets an env var POSIX-style). Run it in bash:
`TSX_TSCONFIG_PATH=apps/web/tsconfig.json node --no-wasm-code-gc --import tsx --test "packages/**/*.test.ts" "apps/web/lib/**/*.test.ts"`

GitHub runs the same tests through `scripts/ci-tests.mjs`. It runs a test file again, once, only when Node itself crashed with `jit_page.has_value()` and nothing else failed; a warning on the check names the file. Any other red check is a real failure: do not rerun it, read it.
