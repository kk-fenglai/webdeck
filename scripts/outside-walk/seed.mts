// Temporary: the made-up company the walk of fix/outside-input looks at.
import { eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db/index";
import { decks, deckVersions, members, notifyChannels, orgs, publications, users } from "../../apps/web/lib/db/schema";
import type { Lang } from "../../apps/web/lib/i18n/core";
import { hashUserPassword } from "../../apps/web/lib/password";
import { draftForReaders } from "../../apps/web/lib/publish";
import { OUTSIDE, SHORT } from "./judge.mts";

export const PASSWORD = "walk-only-1234";
export const address = {
  wecom: (key: string) => `https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=KEY-${key}`,
  dingtalk: (key: string) => `https://oapi.dingtalk.com/robot/send?access_token=KEY-${key}`,
  old: (key: string) => `https://old.example.com/send?key=KEY-${key}`,
};
const PAGE = `<!DOCTYPE html><html lang="en"><head><title>Offer</title></head><body><h1>Offer</h1><fieldset data-wd-question="budget"><legend>Which budget?</legend><label><input type="radio" name="budget" value="low"> 50k</label><label><input type="radio" name="budget" value="high"> 120k</label></fieldset></body></html>`;

/** An admin, a colleague who owns the slides and the page, and someone about to change their address. Only `id` tells one company from another. */
export async function seed(id: string, lang: Lang) {
  const passwordHash = await hashUserPassword(PASSWORD);
  const [org] = await db.insert(orgs).values({ name: `Kaiyue ${OUTSIDE}`, slug: id }).returning();
  const person = async (who: string, role: "admin" | "rep") => {
    const [user] = await db.insert(users).values({ email: `${id}-${who}@example.com`, name: `${who} ${SHORT}`, lang, passwordHash }).returning();
    await db.insert(members).values({ orgId: org.id, userId: user.id, role });
    return { id: user.id, email: user.email! };
  };
  const boss = await person("boss", "admin"), rep = await person("rep", "rep"), mover = await person("mover", "rep");
  const robot = async (type: "wecom" | "dingtalk", webhook: string, userId: string | null) => (await db.insert(notifyChannels).values({ orgId: org.id, userId, type, config: { webhook } }).returning())[0].id;
  const robots = {
    everyone: await robot("dingtalk", address.dingtalk(`${id}-all`), null),
    own: await robot("wecom", address.wecom(`${id}-rep`), rep.id),
    old: await robot("wecom", address.old(id), rep.id),
    redirects: await robot("dingtalk", address.dingtalk(`${id}-redirect`), boss.id),
  };
  const project = async (kind: "slides" | "page") => {
    const markdown = kind === "slides" ? "# Cups\n\nHello\n\n---\n\n## Terms\n\n- 45 days" : "";
    const [deck] = await db.insert(decks).values({ orgId: org.id, ownerId: rep.id, kind, title: `${kind} ${OUTSIDE}`, customerName: OUTSIDE, lang: "en", markdown, status: "published" }).returning();
    const [version] = await db.insert(deckVersions).values({ deckId: deck.id, version: 1, markdown, html: kind === "slides" ? await draftForReaders(deck, org) : PAGE, slides: 2, slideTitles: ["Cups", "Terms"], createdBy: rep.id }).returning();
    await db.update(decks).set({ currentVersionId: version.id }).where(eq(decks.id, deck.id));
    const [pub] = await db.insert(publications).values({ orgId: org.id, deckId: deck.id, versionId: version.id, version: 1, slug: `${id}-${kind}` }).returning();
    return { id: deck.id, slug: pub.slug, publicationId: pub.id };
  };
  return { id, lang, org: org.id, boss, rep, mover, robots, slides: await project("slides"), page: await project("page") };
}
export type Company = Awaited<ReturnType<typeof seed>>;
