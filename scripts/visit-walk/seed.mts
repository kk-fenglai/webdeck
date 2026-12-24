// Temporary: made-up companies and links for the walk of fix/visit-beacon.
import { eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db/index";
import { decks, members, orgs, publications, users } from "../../apps/web/lib/db/schema";
import type { Lang } from "../../apps/web/lib/i18n/core";
import { createPageVersion, publishDeck, type PublishSettings } from "../../apps/web/lib/publish";

export const PASSWORD = "walk-only-1234";
export const GATES = { open: {}, password: { password: PASSWORD }, email: { requireEmail: true } } satisfies Record<string, PublishSettings>;
export type Gate = keyof typeof GATES;
export type Kind = "slides" | "page";
/** Never asked for: the walk answers it itself. */
export const CHAT = "https://whatsapp.example.com/walk";

const SLIDES = `# Cups for spring\n\nFirst part.\n\n---\n\n## Prices\n\n[Chat with us](${CHAT})\n\n---\n\n## Terms\n\n- 45 days`;
const PAGE = `<!DOCTYPE html><html lang="en"><head><title>Cups for spring</title></head><body><h1>Cups for spring</h1><p style="margin-bottom:1500px">First part.</p><p id="end"><a href="${CHAT}">Chat with us</a></p></body></html>`;

export async function company(name: string, lang: Lang) {
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: name }).returning();
  const [owner] = await db.insert(users).values({ email: `${name}@example.com`, name: "Lin", lang }).returning();
  await db.insert(members).values({ orgId: org.id, userId: owner.id, role: "admin" });
  /** A published link, called `<company>-<what>`; so is what it shows, so its mails can be told apart. */
  const link = async (kind: Kind, gate: Gate, what = `${kind}-${gate}`) => {
    const title = `${name}-${what}`;
    let [deck] = await db.insert(decks).values({ orgId: org.id, ownerId: owner.id, kind, title, lang: "en", markdown: kind === "slides" ? SLIDES : "" }).returning();
    if (kind === "page") {
      await createPageVersion(deck, PAGE, owner.id, "", null);
      [deck] = await db.select().from(decks).where(eq(decks.id, deck.id));
    }
    const pub = await publishDeck(deck, org, owner.id, GATES[gate]);
    await db.update(publications).set({ slug: title }).where(eq(publications.id, pub.id));
    return { kind, gate, title, slug: title, id: pub.id, panel: `/${kind === "page" ? "pages" : "slides"}/${deck.id}?tab=analytics` };
  };
  return { name, lang, owner: owner.id, link };
}
export type Company = Awaited<ReturnType<typeof company>>;
export type Link = Awaited<ReturnType<Company["link"]>>;

export const setPasswordHash = (link: Link, passwordHash: string) => db.update(publications).set({ passwordHash }).where(eq(publications.id, link.id));
