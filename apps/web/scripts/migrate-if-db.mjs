// Runs Drizzle migrations before `next build` when DATABASE_URL is configured (Vercel), skips otherwise.
import { execSync } from "node:child_process";
if (!process.env.DATABASE_URL) { console.log("· DATABASE_URL not set, skipping migrations"); process.exit(0); }
if (process.env.SKIP_MIGRATE === "1") { console.log("· SKIP_MIGRATE=1, skipping migrations"); process.exit(0); }
try { execSync("npx drizzle-kit migrate", { stdio: "inherit" }); }
catch (e) { console.error("✗ migration failed"); process.exit(1); }
