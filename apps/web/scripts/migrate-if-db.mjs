// Runs the Drizzle migrations before `next build`. On Vercel only a production build does: a preview is built from any
// branch, so it must not change a database unless PREVIEW_MIGRATE=1 says that this one is its own. See docs/deploy-vercel.md.
import { execSync } from "node:child_process";
const { SKIP_MIGRATE, DATABASE_URL, VERCEL, VERCEL_ENV, PREVIEW_MIGRATE } = process.env;
const skip = (why) => { console.log(`· ${why}, skipping migrations`); process.exit(0); };
if (SKIP_MIGRATE === "1") skip("SKIP_MIGRATE=1");
if (!DATABASE_URL) skip("DATABASE_URL not set");
if (VERCEL && !VERCEL_ENV) {
  console.error("✗ This is a Vercel build, but VERCEL_ENV is not set, so it cannot tell whether to migrate. Turn on the system environment variables in the project's settings: docs/deploy-vercel.md");
  process.exit(1);
}
if (VERCEL && VERCEL_ENV !== "production" && PREVIEW_MIGRATE !== "1") skip(`VERCEL_ENV is ${VERCEL_ENV}, not production, and PREVIEW_MIGRATE is not 1`);
try { execSync("npx drizzle-kit migrate", { stdio: "inherit" }); }
catch (e) { console.error("✗ migration failed"); process.exit(1); }
