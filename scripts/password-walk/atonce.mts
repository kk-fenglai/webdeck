// Temporary: many passwords at the same moment, from four running copies of the site's code with their own connections, on a PostgreSQL server
// that is not on UTC.
//   atonce.mts [<source whose statement has no limit>]
import { execFileSync } from "node:child_process";
import { checks, Client, HERE, start } from "./harness.mts";

const without = process.argv[2];
const { check, note, end } = checks(`at once${without ? ", control" : ""}`, without ? 1 : 12, !!without);
const name = "walk_atonce", at = new URL(process.env.DATABASE_URL!);
const server = new Client({ connectionString: at.href });
await server.connect();
await server.query(`drop database if exists ${name}`);
await server.query(`create database ${name}`);
await server.query(`alter database ${name} set timezone to 'Asia/Shanghai'`);
at.pathname = `/${name}`;
execFileSync("npx", ["drizzle-kit", "migrate"], { cwd: `${HERE}/apps/web`, env: { ...process.env, DATABASE_URL: at.href }, stdio: "pipe" });
const db = new Client({ connectionString: at.href });
await db.connect();
const sites = await Promise.all(Array.from({ length: 4 }, () => start(without ?? HERE, at.href)));
const OFFICE = "192.0.2.1", HOME = "198.51.100.7";
type Many = [door: string, id: string, from: string, times: number, kind?: string];
async function together(all: Many[]) {
  // each copy opens its connections first, so that they are in the database at the same moment
  await Promise.all(sites.map((s, i) => s.many(String(Date.now() + 300), "account", `warm-${i}`, OFFICE, "5", "right")));
  const when = String(Date.now() + 300);
  const each = await Promise.all(all.map(([door, id, from, times, kind = "wrong"], i) => sites[i].many(when, door, id, from, String(times), kind)));
  return { each, asked: each.reduce((n, x) => n + x.asked, 0), right: each.reduce((n, x) => n + x.right, 0), wait: each.reduce((n, x) => n + x.wait, 0) };
}
const four = (many: Many) => Array<Many>(4).fill(many);
type Row = { key: string; count: number; fresh: boolean };
const rows = async () => (await db.query("select key, count, now() at time zone 'utc' - window_start < interval '1 minute' as fresh from rate_limits order by count desc")).rows as Row[];
note(`${(await db.query("show server_version")).rows[0].server_version}, ${(await db.query("show timezone")).rows[0].TimeZone}`);

const first = await together(four(["account", "ann@example.com", OFFICE, 30]));
check("an account: of 120 wrong passwords at once, ten are compared", first.asked === 10, first, true);
if (!without) {
  check("the other 110 have to wait", first.wait === 110, first);
  const [row] = await rows();
  check("the row stands at ten, is of this minute, and names no address", row.count === 10 && row.fresh && !/example|192/.test(row.key), row);

  const link = await together([["link", "offer", OFFICE, 30], ["link", "offer", OFFICE, 30], ["link", "offer", HOME, 30], ["account", "bo@example.com", OFFICE, 3]]);
  check("a link: of 60 from one network, twenty are compared", link.each[0].asked + link.each[1].asked === 20, link);
  check("another network has twenty of its own", link.each[2].asked === 20, link);
  check("another account in the network that has to wait is not held up", link.each[3].asked === 3 && link.each[3].wait === 0, link);
  check("everything else has to wait", link.wait === 50, link);

  await db.query("delete from rate_limits");
  const right = [await together(four(["account", "cy@example.com", OFFICE, 2, "right"])), await together(four(["account", "cy@example.com", OFFICE, 2, "right"]))];
  check("sixteen right ones, eight at a time, all get in", right.every((r) => r.right === 8 && r.wait === 0), right);
  check("and none of them stays counted", (await rows()).every((r) => r.count === 0), await rows());

  await together([["account", "dee@example.com", OFFICE, 30]]);
  await db.query("update rate_limits set window_start = window_start - interval '16 minutes'");
  await db.query("insert into rate_limits values ('over', now() at time zone 'utc' - interval '1 hour', 3)");
  const again = await together(four(["account", "dee@example.com", OFFICE, 30]));
  check("when the time is over, four copies at once begin one new count, and ten are compared", again.asked === 10, again);
  const left = await rows();
  check("which stands at ten, and is of this minute", left[0].count === 10 && left[0].fresh, left);
  check("a row that was over is gone", !left.some((r) => r.key === "over"), left);
}
for (const s of sites) s.stop();
await db.end();
await server.end();
end();
