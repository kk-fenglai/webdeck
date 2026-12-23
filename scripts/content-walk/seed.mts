// Harmless made-up content in a throwaway database. Run from the new tree with DATABASE_URL set.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { eq } from "drizzle-orm";
const R = process.cwd();
const m = (p: string) => import(`${R}/${p}`);
const { chromium } = createRequire(`${R}/apps/web/package.json`)("playwright-core");
const { db } = await m("apps/web/lib/db/index.ts");
const s = await m("apps/web/lib/db/schema.ts");
const { publishDeck, createVersion } = await m("apps/web/lib/publish.ts");
const { replaceDeckData } = await m("apps/web/lib/slides/store.ts");
const { hashUserPassword } = await m("apps/web/lib/password.ts");
const { putObject } = await m("apps/web/lib/storage.ts");
const themes = JSON.parse(readFileSync(`${R}/themes/index.json`, "utf8")).themes.map((t: { slug: string }) => t.slug);
const v1 = await import(`${process.env.WALK}/v1/packages/deck/src/markdown.ts`);

const PROBE = `<script>(async()=>{const o={origin:self.origin};try{localStorage.length;o.storage="open"}catch(e){o.storage="denied"}try{const j=await (await fetch("/api/auth/session",{credentials:"include"})).json();o.session=j&&j.user?"READ "+j.user.email.length:"none"}catch(e){o.session="blocked"}try{o.parent=parent===self?"self":"READ "+parent.document.title.length}catch(e){o.parent="denied"}document.documentElement.dataset.mark=JSON.stringify(o)})()</script>`;
const EVIL = `# Marked slides for your stores\n\n${PROBE}\n\n<img src="data:image/png;base64,AAAA" onerror="document.documentElement.dataset.onerror='ran'">\n<a id="js" href="javascript:void(document.documentElement.dataset.js='ran')">script link</a>\n<form id="fm" action="/api/x"><button id="fb">send</button></form>\n<iframe id="nested" src="/login" width="10" height="10"></iframe>\n<svg width="1" height="1"><script>document.documentElement.dataset.svg='ran'</script></svg>\n\n---\n\n## The second page\n\nPlain text here.\n\n</section>\n</main>\n<script>document.documentElement.dataset.fake='ran'</script>\n\n---\n\n## Third`;

const [user] = await db.insert(s.users).values({ id: "u1", email: "test@gmail.com", name: "Test", passwordHash: await hashUserPassword("test1234"), emailVerified: new Date(), lang: "en" }).returning();
const [org] = await db.insert(s.orgs).values({ id: "o1", name: "Acme", slug: "acme" }).returning();
await db.insert(s.members).values({ orgId: "o1", userId: "u1", role: "admin" });
const out: Record<string, unknown> = { themes: {} };
const deck = async (id: string, title: string, markdown: string, o: Record<string, unknown> = {}) => (await db.insert(s.decks).values({ id, orgId: "o1", ownerId: "u1", kind: "slides", title, lang: "en", theme: "vault", markdown, ...o }).returning())[0];
const data = JSON.parse(readFileSync(`${R}/examples/fixtures/report-zh.data.json`, "utf8"));
const report = readFileSync(`${R}/examples/fixtures/report-zh.md`, "utf8").replace(/^---[\s\S]*?\n---\n/, "");
for (const theme of themes) {
  const d = await deck(`00000000-0000-4000-8000-${theme.replace(/[^a-z]/g, "").slice(0, 12).split("").map((c: string) => (c.charCodeAt(0) % 16).toString(16)).join("").padEnd(12, "0")}`, `Report ${theme}`, report, { lang: "zh-CN", theme });
  await replaceDeckData(d.id, data, db);
  const p = await publishDeck(d, org, "u1");
  (out.themes as Record<string, unknown>)[theme] = { id: d.id, slug: p.slug };
}
const LINKS = `# Vacuum bottles for your stores\n\nWe ship in 45 days. [WhatsApp](https://wa.me/123) · [Spec](https://example.com/spec.pdf) · [Mail](mailto:a@example.com) · [Site](https://example.com/) · [Go to 3](#/3)\n\n---\n\n## Prices\n\n| Item | Price |\n|---|---|\n| A1 | 12 |\n| B2 | 14 |\n\n- first point\n- second point\n\n---\n\n## Third page\n\n<!-- steps -->\n\n- one\n- two\n\n???\nA speaker note.\n\n---\n\n## Fourth page\n\n![photo](https://www.gstatic.com/webp/gallery/1.jpg)\n\nThe end of it.`;
const plain = await deck("10000000-0000-4000-8000-000000000001", "Bottles offer", LINKS, { customerName: "Globex" });
await db.insert(s.deckTranslations).values({ deckId: plain.id, lang: "de", markdown: LINKS.replace("Vacuum bottles for your stores", "Isolierflaschen für Ihre Filialen").replace("Third page", "Dritte Seite") });
out.plain = { id: plain.id, slug: (await publishDeck(plain, org, "u1")).slug };
const evil = await deck("10000000-0000-4000-8000-000000000002", "Marked", EVIL);
await db.insert(s.deckTranslations).values({ deckId: evil.id, lang: "de", markdown: EVIL.replace("Marked slides for your stores", "Das Angebot für Ihre Filialen") });
out.evil = { id: evil.id, slug: (await publishDeck(evil, org, "u1")).slug };
for (const [key, settings] of [["password", { password: "open-it-1" }], ["email", { requireEmail: true }], ["expired", { expiresAt: new Date(Date.now() - 1000) }], ["revoked", {}]] as const) {
  const d = await deck(`20000000-0000-4000-8000-00000000000${["password", "email", "expired", "revoked"].indexOf(key)}`, `Gate ${key}`, LINKS);
  const p = await publishDeck(d, org, "u1", settings);
  if (key === "revoked") await db.update(s.publications).set({ revokedAt: new Date() }).where(eq(s.publications.id, p.id));
  out[key] = { id: d.id, slug: p.slug };
}
// a link published by the first version, with that version's own builder and runtime
const old = await deck("10000000-0000-4000-8000-000000000003", "Old link", EVIL);
const op = await publishDeck(old, org, "u1");
await db.update(s.deckVersions).set({ html: v1.buildDeck(EVIL, { meta: { title: "Old link", lang: "en", theme: "vault" } }).html }).where(eq(s.deckVersions.id, op.versionId));
out.old = { id: old.id, slug: op.slug };
const page = await deck("30000000-0000-4000-8000-000000000001", "Free page", "", { kind: "page" });
const PAGE = `<!DOCTYPE html><html lang="en"><head><title>Free page</title></head><body><h1>Welcome to our open day</h1>${PROBE}<p style="height:1500px">Long</p><a href="https://example.com/">out</a><fieldset data-wd-question="q1"><legend>Coming?</legend><label><input type="radio" name="q1" value="yes">Yes</label><label><input type="radio" name="q1" value="no">No</label></fieldset></body></html>`;
const [pv] = await db.insert(s.deckVersions).values({ deckId: page.id, version: 1, markdown: "", html: PAGE, slides: 1, slideTitles: ["Free page"], createdBy: "u1" }).returning();
await db.update(s.decks).set({ currentVersionId: pv.id }).where(eq(s.decks.id, page.id));
out.page = { id: page.id, slug: (await publishDeck({ ...page, currentVersionId: pv.id }, org, "u1")).slug };
const files: Record<string, string> = {};
const MARKUP = `<!doctype html><title>x</title>${PROBE}`;
const printer = await chromium.launch(), sheet = await printer.newPage();
await sheet.setContent("<h1>One</h1><h1 style='break-before:page'>Two</h1>");
const pdf = await sheet.pdf();
await printer.close();
writeFileSync(`${process.env.WALK}/sample.pdf`, pdf);
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
for (const [name, mime, body, kind] of [["page.html", "text/html", MARKUP, "text"], ["drawing.svg", "image/svg+xml", `<svg xmlns="http://www.w3.org/2000/svg">${PROBE.replace("<script>", "<script><![CDATA[").replace("</script>", "]]></script>")}</svg>`, "image"], ["fake.pdf", "text/html", MARKUP, "pdf"], ["real.pdf", "application/pdf", pdf, "pdf"], ["photo.png", "image/png", png, "image"], ["list.csv", "text/csv", "a,b\n1,2", "csv"]] as const) {
  const key = `o1/${crypto.randomUUID()}/${name}`, bytes = new Uint8Array(Buffer.from(body as never));
  await putObject(key, bytes, mime);
  files[name] = (await db.insert(s.knowledgeFiles).values({ orgId: "o1", name, kind, mime, size: bytes.byteLength, storageKey: key, status: "ready", pageCount: 1, uploadedBy: "u1" }).returning())[0].id;
}
out.files = files;
// links whose charts were drawn before 84f3ef2, with that version's own builder: with a drawing for phones, and without
const before = await import(`${process.env.WALK}/charts-before/packages/deck/src/markdown.ts`);
const oldCss = (await import(`${process.env.WALK}/charts-before/packages/deck/src/theme-css.ts`)).themeCss;
const val = (key: string, value: number) => ({ key, label: key, value, unit: "", display: value.toLocaleString("en-US"), source: null, edited: null });
const six = { values: { d: val("d", 1234567890), a: val("a", 199499), b: val("b", 254120), c: val("c", 301877) }, charts: Object.fromEntries(["bar", "line"].map((type) => [type, { key: type, type, title: `Units, ${type}`, categories: ["Jul", "Aug", "Sep"], series: [{ name: "Units", valueKeys: ["a", "b", "c"] }] }])) };
Object.assign(six.charts, { large: { key: "large", type: "bar", title: "Units, large", categories: ["Jul"], series: [{ name: "Units", valueKeys: ["d"] }] } });
for (const [key, phone] of [["chart", true], ["chartNoPhone", false]] as const) {
  const text = "## Bars\n\n{{chart:bar}}\n\n---\n\n## Lines\n\n{{chart:line}}\n\n---\n\n## Large numbers\n\n{{chart:large}}";
  const d = await deck(`40000000-0000-4000-8000-00000000000${phone ? 1 : 2}`, `Old ${key}`, text), p = await publishDeck(d, org, "u1");
  let html: string = before.buildDeck(text, { meta: { title: d.title, lang: "en", theme: "vault" }, for: "readers", publishedAt: new Date(), data: six, themeCss: oldCss }).html;
  if (!phone) html = html.replace(/<svg class="wd-phone"[^]*?<\/svg>/g, "").replaceAll(" data-phone>", ">");
  await db.update(s.deckVersions).set({ html }).where(eq(s.deckVersions.id, p.versionId));
  out[key] = { id: d.id, slug: p.slug };
}
// a picture uploaded to a page, at the signed address the site gives it
const { signImageToken } = await m("apps/web/lib/pages/image-url.ts");
const jpg = new Uint8Array(readFileSync(`${R}/apps/web/public/themes/cobalt-grid.jpg`));
await putObject("o1/uploaded.jpg", jpg, "image/jpeg");
const [picture] = await db.insert(s.pageImages).values({ orgId: "o1", deckId: page.id, key: "o1/uploaded.jpg", mime: "image/jpeg", source: "upload", createdBy: "u1" }).returning();
writeFileSync(`${process.env.WALK}/uploaded.txt`, `http://localhost:3100/api/pages/img/${await signImageToken(picture.id, Date.now() + 6 * 3600_000)}`);
writeFileSync(`${process.env.WALK}/seed.json`, JSON.stringify(out));
process.exit(0);
