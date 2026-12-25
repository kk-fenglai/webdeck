import { encode } from "next-auth/jwt";
import { chromium } from "playwright-core";
import { db } from "../../apps/web/lib/db";
import { invites, members, orgs, users } from "../../apps/web/lib/db/schema";

const side = process.env.SIDE!, after = side === "after", SITE = "http://localhost:3000", COOKIE = "authjs.session-token", DAY = 86_400_000;
let ran = 0, passed = 0;
const check = (name: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(ok ? "ok" : "FAIL", `${side} ${name}`, JSON.stringify(more)); };

await db.insert(users).values(["lin", "wei", "boss"].map((id) => ({ id, email: `${id}@example.com`, name: "Lin Wei" })));
const spaces = { unnamed: "Allpage 用户", named: "Kaiyue" };
for (const [id, name] of Object.entries(spaces)) {
  await db.insert(orgs).values({ id, name, slug: id });
  await db.insert(members).values({ orgId: id, userId: "boss", role: "admin" });
  await db.insert(invites).values([{ orgId: id, email: "lin@example.com", token: `${id}-open`, expiresAt: new Date(Date.now() + 7 * DAY) }, { orgId: id, email: "lin@example.com", token: `${id}-over`, expiresAt: new Date(0) }]);
}

type Lang = "zh" | "en";
/** The heading and the text of each answer to an invitation, for a space called this. */
const said = (lang: Lang, org: string) => (lang === "zh" ? {
  join: [`加入 ${org}`, "你被邀请以「业务员」身份加入。登录邮箱：lin@example.com"],
  member: [`你已经是 ${org} 的成员`, "不用再接受邀请，直接进入就可以。"],
  other: ["这个邀请是发给另一个邮箱的", `邀请发给了 l***@example.com，你现在登录的是 wei@example.com。请换成受邀的邮箱登录；没有账号就用它注册。也可以请 ${org} 的管理员按你现在的邮箱重新邀请。`],
  expired: ["这个邀请已经过期", `请联系 ${org} 的管理员，重新发一次邀请。`],
} : {
  join: [`Join ${org}`, "You're invited to join as Sales rep. Signed in as lin@example.com."],
  member: [`You're already a member of ${org}`, "There is nothing to accept. You can go straight in."],
  other: ["This invitation is for another email address", `It was sent to l***@example.com, and you are signed in as wei@example.com. Sign in with the invited address, or register with it if it has no account yet. You can also ask an admin of ${org} to invite the address you use now.`],
  expired: ["This invitation has expired", `Ask an admin of ${org} to send it again.`],
});
const nameless = (lang: Lang) => {
  const now = said(lang, "Allpage");
  const [person, person2] = lang === "zh"
    ? ["也可以请邀请你的人按你现在的邮箱重新邀请。", "请联系邀请你的人，重新发一次邀请。"]
    : ["You can also ask the person who invited you to send a new invitation to the address you use now.", "Ask the person who invited you to send it again."];
  return { join: now.join, member: [lang === "zh" ? "你已经是成员了" : "You're already a member", now.member[1]], other: [now.other[0], now.other[1].replace(lang === "zh" ? /也可以.*/ : /You can also.*/, person)], expired: [now.expired[0], person2] };
};
const WHO = { join: ["lin", "open"], member: ["boss", "open"], other: ["wei", "open"], expired: ["lin", "over"] } as const;

const browser = await chromium.launch();
for (const lang of ["zh", "en"] as const) for (const view of ["phone", "desktop"] as const) for (const space of ["unnamed", "named"] as const) for (const [state, [who, link]] of Object.entries(WHO) as [keyof typeof WHO, (typeof WHO)["join"]][]) {
  if (view === "desktop" && (state !== "join" || space === "named")) continue;
  const context = await browser.newContext({ viewport: view === "phone" ? { width: 390, height: 844 } : { width: 1366, height: 900 }, deviceScaleFactor: view === "phone" ? 2 : 1, reducedMotion: "reduce" });
  await context.addCookies([["lang", lang], [COOKIE, await encode({ token: { sub: who, sessionVersion: 0 }, secret: process.env.AUTH_SECRET!, salt: COOKIE })]].map(([name, value]) => ({ name, value, url: SITE })));
  const page = await context.newPage(), name = `${state}-${view}-${lang}`;
  await page.goto(`${SITE}/onboarding?invite=${space}-${link}`, { waitUntil: "networkidle" });
  const got = [await page.locator("main h1").innerText(), await page.locator("main h1 + p").innerText()];
  const wanted = space === "unnamed" && after ? nameless(lang)[state] : said(lang, spaces[space])[state];
  check(`${space} ${name}`, JSON.stringify(got) === JSON.stringify(wanted), got);
  if (space === "unnamed") {
    check(`${name} fits the window`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.evaluate(() => document.fonts.ready.then(() => {}));
    const jpg = await page.screenshot({ type: "jpeg", quality: 80 });
    jpg.toString("base64").match(/.{1,4000}/g)!.forEach((d, i) => console.log(`SHOT ${name}-${side} ${i} ${d}`));
  }
  await context.close();
}
await browser.close();
console.log(`walk ${side}: expected 28, ran ${ran}, passed ${passed}`);
process.exit(ran === 28 && passed === 28 ? 0 : 1);
