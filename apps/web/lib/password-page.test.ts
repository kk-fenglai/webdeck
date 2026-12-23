// A published link before and after its password. The site's own route runs against a real database.
import { actAs, form } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { hashPassword } from "./crypto";
import { db } from "./db";
import { decks, deckVersions, orgs, publications, users } from "./db/schema";

process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
let link: typeof import("../app/p/[slug]/route");
const HTML = `<!DOCTYPE html><html lang="en"><head><title>SECRET quote for Mueller</title></head><body><h1>SECRET quote for Mueller</h1></body></html>`;
const publish = async (id: string, kind: "slides" | "page", gate: { passwordHash?: string; requireEmail?: boolean }) => {
  await db.insert(decks).values({ id, orgId: "org", ownerId: "a", kind, title: "SECRET quote for Mueller", status: "published" });
  await db.insert(deckVersions).values({ id: `v-${id}`, deckId: id, version: 1, markdown: "# SECRET quote for Mueller\n", html: HTML, slides: 1, slideTitles: ["SECRET quote for Mueller"] });
  await db.insert(publications).values({ deckId: id, orgId: "org", slug: id, versionId: `v-${id}`, version: 1, ...gate });
};
before(async () => {
  await migrated();
  link = await import("../app/p/[slug]/route");
  await db.insert(users).values({ id: "a", email: "a@example.com" });
  await db.insert(orgs).values({ id: "org", name: "Kaiyue Trading", slug: "kaiyue" });
  const passwordHash = await hashPassword("right");
  await publish("slides", "slides", { passwordHash });
  await publish("page", "page", { passwordHash });
  await publish("mail", "page", { requireEmail: true });
});

const at = (slug: string) => ({ params: Promise.resolve({ slug }) });
async function read(slug: string, query = "", cookies: Record<string, string> = {}) {
  const { value } = await actAs("nobody", () => link.GET(new NextRequest(`http://localhost:3000/p/${slug}${query}`), at(slug)), { cookies });
  return { status: value!.status, headers: JSON.stringify([...value!.headers]), html: await value!.text() };
}
const give = async (slug: string, password: string) => (await actAs("nobody", () => link.POST(new NextRequest(`http://localhost:3000/p/${slug}`, { method: "POST", body: form({ kind: "password", password }) }), at(slug)))).value!;

for (const [slug, zh, en] of [["slides", "受密码保护的幻灯片", "Password-protected deck"], ["page", "受密码保护的页面", "Password-protected page"]] as const) {
  test(`the title of a ${slug} link shows only after its password, also when a wrong one was given`, async () => {
    for (const query of ["", new URL((await give(slug, "wrong")).headers.get("location")!).search]) {
      const { status, headers, html } = await read(slug, query);
      assert.equal(status, 401);
      assert.doesNotMatch(html + headers, /SECRET|Mueller/);
      assert.match(html, new RegExp(`<title>${zh}</title>`));
      assert.match(html, new RegExp(`<h1>${zh}<span class="en" lang="en">${en}</span></h1>`));
      assert.match(html, /请输入发送者给你的密码。<span class="en" lang="en">Enter the password the sender gave you\.<\/span>/);
      assert.match(html, /Kaiyue Trading/);
      assert.equal(/role="alert"/.test(html), query !== "");
    }
    const passed = (await give(slug, "right")).headers.get("set-cookie")!.match(/^([^=]+)=([^;]+)/)!;
    const { status, html } = await read(slug, "", { [passed[1]]: decodeURIComponent(passed[2]) });
    assert.equal(status, 200);
    assert.match(html, /<title>SECRET quote for Mueller/);
  });
}

test("a link that asks for an email goes on showing its title", async () => {
  const { status, html } = await read("mail");
  assert.equal(status, 401);
  assert.match(html, /<title>SECRET quote for Mueller<\/title>/);
  assert.match(html, /<h1>SECRET quote for Mueller<\/h1>/);
});
