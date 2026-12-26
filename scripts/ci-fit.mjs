// `npm run verify:fit` as check.yml runs it: for a pull request only when it can break it, because it downloads a browser first.
// Started by hand it always runs: that is the check before a release, and HEAD is then only the last of the merges since the one before.
// What changed is what HEAD brings to its first parent; for a pull request, GitHub checks out a merge into main. When that
// cannot be told, the check runs. Without a browser it fails: a check that did not run is never a pass.
//   node scripts/ci-fit.mjs [--dry-run] [commit]
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
/** What verify-fit.ts builds its slides from, itself, the version of the browser, and where it is run. */
const FROM = ["runtime/", "themes/", "packages/deck/", "scripts/verify-fit.ts", "scripts/verify-fit-paper.ts", "scripts/verify-fit-free.ts", "apps/web/lib/slides/frame.ts", "apps/web/lib/slides/pdf.ts", "apps/web/lib/slides/sharing.ts", "apps/web/lib/pages/frame.ts", "apps/web/lib/pages/paper.ts", "apps/web/lib/pages/phone.ts", "scripts/ci-fit.mjs", "package-lock.json", ".github/workflows/check.yml"];

/** The files `commit` changed against its first parent, or null when git cannot say. */
export function changedFiles(commit = "HEAD", cwd = ROOT) {
  const git = spawnSync("git", ["diff", "--name-only", "--no-renames", "-z", `${commit}^1`, commit], { cwd, encoding: "utf8", maxBuffer: 1 << 26 });
  return git.status === 0 ? git.stdout.split("\0").filter(Boolean) : null;
}
export const needed = (files) => files === null || files.some((file) => FROM.some((path) => (path.endsWith("/") ? file.startsWith(path) : file === path)));

function main() {
  const args = process.argv.slice(2), dry = args.includes("--dry-run"), files = changedFiles(args.find((a) => a !== "--dry-run"));
  const byHand = process.env.GITHUB_EVENT_NAME === "workflow_dispatch", run = byHand || needed(files);
  console.log(byHand ? "Started by hand: checking." : files === null ? "Cannot tell what changed: checking." : `${files.length} files changed: ${run ? "checking." : "none of them can move what fits on a slide. Not checked."}`);
  if (!run || dry) return 0;
  const playwright = dirname(createRequire(join(ROOT, "apps/web/package.json")).resolve("playwright-core/package.json"));
  const env = { ...process.env, TSX_TSCONFIG_PATH: join(ROOT, "apps/web/tsconfig.json") };
  const does = (...command) => spawnSync(process.execPath, command, { cwd: ROOT, stdio: "inherit", env }).status ?? 1;
  return does(join(playwright, "cli.js"), "install", "--only-shell", "--no-progress", "chromium") || does("--import", "tsx", "scripts/verify-fit.ts");
}
if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main();
