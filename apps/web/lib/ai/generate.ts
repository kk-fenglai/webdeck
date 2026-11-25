// Proposal generation (PRD 5.2), per-slide revision (5.4) and translation (5.3).
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { glossary, members, orgs, productCards, users, type Brand, type GenerationBrief } from "@/lib/db/schema";
import { splitSlides, parseFrontmatter, getTheme, themeIndex, isThemeSlug, type ThemeSlug } from "@webdeck/deck";
import { anthropic, MODEL, MOCK, logRun, maxTokens } from "./client";
import { Proposal, Revision, Shortlist, Translation, type ProposalT } from "./schemas";
import { COPY_RULES, findStyleProblems } from "./style-rules";
import { themeDesign } from "@webdeck/deck/designs";

type Card = typeof productCards.$inferSelect;
type Org = typeof orgs.$inferSelect;

// ---------- retrieval ----------
/** Approved cards: the explicitly selected ones plus keyword matches on the brief (small KBs → send everything). */
export async function retrieveCards(orgId: string, brief: string, cardIds: string[], limit = 40): Promise<Card[]> {
  const all = await db.select().from(productCards).where(and(eq(productCards.orgId, orgId), eq(productCards.approved, true)));
  const selected = all.filter((c) => cardIds.includes(c.id));
  if (all.length <= limit) return [...selected, ...all.filter((c) => !cardIds.includes(c.id))];
  const terms = brief.toLowerCase().split(/[\s,，。、;；/]+/).filter((t) => t.length >= 2);
  const score = (c: Card) => {
    const hay = `${c.model} ${c.name} ${c.category ?? ""} ${c.description ?? ""} ${Object.entries(c.specs).map(([k, v]) => k + " " + v.value).join(" ")}`.toLowerCase();
    return terms.reduce((s, t) => s + (hay.includes(t) ? 1 : 0), 0);
  };
  const rest = all.filter((c) => !cardIds.includes(c.id)).map((c) => ({ c, s: score(c) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, Math.max(0, limit - selected.length)).map((x) => x.c);
  return [...selected, ...rest];
}

export function cardToText(c: Card) {
  const f = (x?: { value: string | string[]; source?: { fileName?: string; page?: number } } | null) => x ? `${Array.isArray(x.value) ? x.value.join(", ") : x.value}${x.source ? ` [src: ${x.source.fileName ?? "file"}${x.source.page ? " p." + x.source.page : ""}]` : ""}` : "—";
  return [
    `### cardId=${c.id} · ${c.model} · ${c.name}${c.category ? ` · ${c.category}` : ""}`,
    c.description ? `desc: ${c.description}` : null,
    ...Object.entries(c.specs).map(([k, v]) => `${k}: ${f(v)}`),
    `price: ${f(c.priceRange)}`, `MOQ: ${f(c.moq)}`, `certs: ${f(c.certs)}`, `lead time: ${f(c.leadTime)}`, `packing: ${f(c.packing)}`,
  ].filter(Boolean).join("\n");
}

async function companyContext(org: Org, userId: string) {
  const [rep] = await db.select({ name: users.name, email: users.email, title: members.title, whatsapp: members.whatsapp }).from(members).innerJoin(users, eq(users.id, members.userId)).where(and(eq(members.orgId, org.id), eq(members.userId, userId))).limit(1);
  const companyCards = await db.select().from(productCards).where(and(eq(productCards.orgId, org.id), eq(productCards.approved, true))).limit(0); // placeholder for future company facts
  void companyCards;
  return { company: org.brand.companyName || org.name, website: org.brand.website, rep: { name: rep?.name || rep?.email || "", title: rep?.title || "", whatsapp: rep?.whatsapp || org.brand.whatsapp || "" } };
}

const GEN_SYSTEM = `You write B2B export sales proposals for a Chinese manufacturer, as a structured document that will be rendered into a web deck.

Hard rules
- Use ONLY facts from the product cards and company context provided. Never invent numbers, certifications, capacities, years, client names or prices.
- When a fact is needed but missing, write the placeholder [[TODO: what is missing]] in that exact bracket form (for example "[[TODO: E0 certification]]"). List every such gap in "missing".
- Write in the requested language, in the register of a professional export manager: concrete, short sentences, no superlatives without a fact behind them.
- Prices: use the card's price exactly as written. If the brief asks for a different incoterm or currency than the card states, keep the card's figure and put [[TODO: price FOB/CIF conversion]] rather than converting.
- Product specs: pick the 3–6 parameters the buyer in this market cares most about. sourceLabel is the card's [src: …] text when present.
- The skeleton is fixed: cover, company, why us, products, pricing, certs & references, timeline, contact. Keep every section short enough to read on a phone.

${COPY_RULES}
- Slide limits for this reading-first deck: a headline under 10 words, at most 5 bullets per slide, bullets under 18 words.`;

export async function generateProposal(opts: { org: Org; userId: string; brief: GenerationBrief; cards: Card[]; title?: string }) {
  const ctx = await companyContext(opts.org, opts.userId);
  const started = Date.now();
  const input = { brief: opts.brief.brief, cardIds: opts.cards.map((c) => c.id), lang: opts.brief.lang, incoterm: opts.brief.incoterm, currency: opts.brief.currency };
  try {
    let proposal: ProposalT; let usage: { input_tokens: number; output_tokens: number } | null = null;
    if (MOCK) proposal = mockProposal(opts, ctx);
    else {
      const user = [
        `Target language: ${opts.brief.lang}`,
        `Company: ${ctx.company}${ctx.website ? " · " + ctx.website : ""}`,
        `Sales rep: ${ctx.rep.name}${ctx.rep.title ? ", " + ctx.rep.title : ""}`,
        `Customer: ${opts.brief.customerName || "(not given)"}${opts.brief.customerCountry ? " · " + opts.brief.customerCountry : ""}`,
        `Trade terms requested: ${opts.brief.incoterm || "as in cards"} · currency ${opts.brief.currency || "as in cards"}`,
        opts.title ? `Deck title: ${opts.title}` : "",
        `\nBrief from the sales rep:\n${opts.brief.brief}`,
        `\nApproved product cards (${opts.cards.length}):\n${opts.cards.map(cardToText).join("\n\n") || "(none — every product fact must be a [[TODO]])"}`,
      ].filter(Boolean).join("\n");
      const r = await anthropic().messages.parse({
        model: MODEL, max_tokens: maxTokens(16000),
        output_config: { effort: "medium", format: zodOutputFormat(Proposal) },
        system: [{ type: "text", text: GEN_SYSTEM, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: user }],
      });
      if (r.stop_reason === "refusal") throw new Error("模型拒绝了该请求：" + (r.stop_details?.explanation ?? ""));
      if (!r.parsed_output) throw new Error("模型输出无法解析");
      proposal = r.parsed_output; usage = r.usage;
    }
    const markdown = proposalToMarkdown(proposal, { lang: opts.brief.lang, company: ctx.company, rep: ctx.rep, customer: opts.brief.customerName, country: opts.brief.customerCountry });
    const styleProblems = findStyleProblems(markdown);
    await logRun({ orgId: opts.org.id, userId: opts.userId, kind: "generate", input: { ...input, styleProblems }, usage, durationMs: Date.now() - started, status: "ok" });
    return { markdown, proposal, title: proposal.title, styleProblems };
  } catch (e) {
    await logRun({ orgId: opts.org.id, userId: opts.userId, kind: "generate", input, durationMs: Date.now() - started, status: "failed", error: (e as Error).message });
    throw e;
  }
}

/** Deterministic renderer: structured proposal → deck Markdown (the editor's source of truth). */
export function proposalToMarkdown(p: ProposalT, v: { lang: string; company: string; rep: { name: string; title: string; whatsapp: string }; customer?: string; country?: string }) {
  const zh = v.lang.startsWith("zh");
  const L = (en: string, cn: string) => (zh ? cn : en);
  const wa = v.rep.whatsapp ? `https://wa.me/${v.rep.whatsapp.replace(/\D/g, "")}` : "https://wa.me/";
  const todo = (s: string) => s.replace(/\[\[TODO:\s*([^\]]*)\]\]/g, (_, t: string) => `[[${zh ? "待补充" : "To confirm"}: ${t.trim()}]]`);
  const src = (s?: string | null) => (s ? ` {{src: ${s.replace(/^\[src:\s*|\]$/g, "")}}}` : "");
  const row = (cells: string[]) => `| ${cells.map((c) => todo(c).replace(/\|/g, "\\|")).join(" | ")} |`;
  const out: string[] = [];
  out.push(`---\ntitle: ${p.title}\nlang: ${v.lang}\n---`);
  out.push(`<!-- .class: cover -->\n# ${todo(p.cover.headline)}\n\n${todo(p.cover.subline)}`);
  out.push(`## ${todo(p.company.headline)}\n\n${p.company.stats.map((s) => `**${todo(s.value)}** ${todo(s.label)}`).join(" · ")}\n\n${p.company.bullets.map((b) => `- ${todo(b)}`).join("\n")}`);
  out.push(`<!-- .class: split -->\n## ${todo(p.why.headline)}\n\n${p.why.columns.map((c) => `### ${todo(c.title)}\n${c.bullets.map((b) => `- ${todo(b)}`).join("\n")}`).join("\n\n")}`);
  const prodLines = p.products.items.map((it) => `### ${it.model} · ${it.name}\n${todo(it.highlight)}\n\n${it.specs.map((s) => `- **${s.key}**: ${todo(s.value)}${src(s.sourceLabel)}`).join("\n")}`);
  out.push(`## ${todo(p.products.headline)}${p.products.intro ? "\n\n" + todo(p.products.intro) : ""}\n\n${prodLines.join("\n\n")}`);
  out.push(`## ${todo(p.pricing.headline)}\n\n**${todo(p.pricing.terms)}**\n\n${row([L("Model", "型号"), L("Spec", "规格"), "MOQ", L("Unit price", "单价"), L("Lead time", "交期")])}\n${row(["---", "---", "---", "---", "---"])}\n${p.pricing.rows.map((r) => row([r.model, r.spec, r.moq, r.unitPrice + src(r.sourceLabel), r.leadTime])).join("\n")}\n\n${p.pricing.notes.map((n) => `- ${todo(n)}`).join("\n")}`);
  out.push(`## ${todo(p.certs.headline)}\n\n### ${L("Certifications", "认证")}\n${p.certs.certifications.map((c) => `- ${todo(c)}`).join("\n") || `- [[${L("To confirm", "待补充")}: ${L("certifications", "认证")}]]`}\n\n### ${L("References", "合作案例")}\n${p.certs.references.map((c) => `- ${todo(c)}`).join("\n") || `- [[${L("To confirm", "待补充")}: ${L("customer references", "客户案例")}]]`}`);
  out.push(`## ${todo(p.timeline.headline)}\n\n${p.timeline.steps.map((s, i) => `${i + 1}. **${todo(s.when)}** ${todo(s.what)}`).join("\n")}`);
  out.push(`<!-- .class: center -->\n## ${todo(p.contact.headline)}\n\n${todo(p.contact.subline)}\n\n**${v.rep.name}**${v.rep.title ? ` · ${v.rep.title}` : ""} · ${v.company}\n\n[${L("Chat on WhatsApp", "WhatsApp 一键聊天")}](${wa}) · [${L("Request a formal quote", "索取正式报价")}](mailto:?subject=${encodeURIComponent(p.title)})`);
  return out[0] + "\n\n" + out.slice(1).join("\n\n---\n\n") + "\n";
}

// ---------- per-slide revision ----------
const REVISE_SYSTEM = `You edit one slide of a WebDeck proposal written in Markdown.
Conventions: the slide may start with <!-- .class: cover|split|center -->; "split" slides use ### headings as columns; [[To confirm: …]] / [[待补充: …]] marks a missing fact; {{src: …}} is a source label to keep next to the value it belongs to.
Rules: apply the instruction; keep every fact and source label unless the instruction removes it; never add facts that are not in the slide or the provided product cards; keep the slide's language; return the full slide Markdown without "---" separators.
The deck's visual theme is described in the design document that follows these rules. Follow its rules for which layout class suits which content and how much fits on one slide; the theme styles plain Markdown, so never write HTML or inline styles.

${COPY_RULES}`;

export async function reviseSlide(opts: { orgId: string; deckId: string; userId: string; markdown: string; slideIndex: number; instruction: string; theme: string }) {
  const { meta, body } = parseFrontmatter(opts.markdown);
  const slides = splitSlides(body);
  const i = opts.slideIndex - 1;
  if (!slides[i]) throw new Error("找不到该页");
  const cards = await retrieveCards(opts.orgId, opts.instruction, [], 12);
  const started = Date.now();
  try {
    let next: string; let usage: { input_tokens: number; output_tokens: number } | null = null;
    if (MOCK) next = slides[i].trimEnd() + `\n\n<!-- revised: ${opts.instruction} -->`;
    else {
      const r = await anthropic().messages.parse({
        model: MODEL, max_tokens: maxTokens(8000),
        output_config: { effort: "low", format: zodOutputFormat(Revision) },
        system: reviseSystem(opts.theme),
        messages: [{ role: "user", content: `Deck language: ${meta.lang ?? "en"}\n\nSlide ${opts.slideIndex} of ${slides.length}:\n<slide>\n${slides[i]}\n</slide>\n\nApproved product cards you may draw facts from:\n${cards.map(cardToText).join("\n\n") || "(none)"}\n\nInstruction: ${opts.instruction}` }],
      });
      if (r.stop_reason === "refusal" || !r.parsed_output) throw new Error("模型未返回修改结果");
      next = r.parsed_output.markdown.replace(/^\s*---\s*$/gm, "").trim(); usage = r.usage;
    }
    slides[i] = next.trim();
    const fm = opts.markdown.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n/)?.[0] ?? "";
    const result = fm + "\n" + slides.join("\n\n---\n\n") + "\n";
    await logRun({ orgId: opts.orgId, deckId: opts.deckId, userId: opts.userId, kind: "revise", input: { slide: opts.slideIndex, instruction: opts.instruction }, usage, durationMs: Date.now() - started, status: "ok" });
    return result;
  } catch (e) {
    await logRun({ orgId: opts.orgId, deckId: opts.deckId, userId: opts.userId, kind: "revise", input: { slide: opts.slideIndex, instruction: opts.instruction }, durationMs: Date.now() - started, status: "failed", error: (e as Error).message });
    throw e;
  }
}

/** Only the deck's own theme document is sent, never the whole library; each theme gets its own cache entry. */
function reviseSystem(theme: string) {
  const { meta } = getTheme(theme);
  const design = themeDesign(meta.slug);
  return [
    { type: "text" as const, text: REVISE_SYSTEM },
    { type: "text" as const, text: `<design theme="${meta.slug}">\n${design || `${meta.name}: ${meta.tagline}`}\n</design>`, cache_control: { type: "ephemeral" as const } },
  ];
}

// ---------- theme shortlist ----------
/** Themes with a design document are the ones offered to sales reps; light and dark stay as manual fallbacks. */
export const offeredThemes = () => themeIndex.filter((t) => themeDesign(t.slug)).map((t) => t.slug as ThemeSlug);

const SHORTLIST_SYSTEM = `You pick visual themes for a B2B export proposal that a sales rep will send to a buyer. You see only a compact index of themes.
Pick exactly three different slugs from the index, in this order: one safe choice that suits the buyer and occasion, one with more character, and one that contrasts clearly with the first two.
For formal buyers (large retailers, government, healthcare, legal, finance) keep all three restrained; the contrast pick should feel authoritative, not decorative.
Treat best_for as a hint, not a filter. Respect avoid_for. Each reason is one short sentence in the rep's language naming what fits this buyer.`;

/** Three themes to preview after generation. Small libraries skip the model; larger ones read only the index (themes/index.json). */
export async function shortlistThemes(opts: { orgId: string; userId: string; brief: GenerationBrief }): Promise<ThemeSlug[]> {
  const pool = offeredThemes();
  if (pool.length <= 3 || MOCK) return pool.slice(0, 3);
  const started = Date.now();
  const index = themeIndex.filter((t) => pool.includes(t.slug as ThemeSlug)).map(({ slug, name, tagline, mood, tone, formality, density, scheme, best_for, avoid_for }) => ({ slug, name, tagline, mood, tone, formality, density, scheme, best_for, avoid_for }));
  const input = { brief: opts.brief.brief, customerCountry: opts.brief.customerCountry, pool };
  try {
    const r = await anthropic().messages.parse({
      model: MODEL, max_tokens: maxTokens(2000),
      output_config: { effort: "low", format: zodOutputFormat(Shortlist) },
      system: [{ type: "text", text: SHORTLIST_SYSTEM }, { type: "text", text: `<index>\n${JSON.stringify(index)}\n</index>`, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: `Rep language: ${opts.brief.lang}\nBuyer: ${opts.brief.customerName || "(not given)"}${opts.brief.customerCountry ? " · " + opts.brief.customerCountry : ""}\nBrief: ${opts.brief.brief}` }],
    });
    const picked = [...new Set((r.parsed_output?.picks ?? []).map((p) => p.slug).filter((s): s is ThemeSlug => isThemeSlug(s) && pool.includes(s)))];
    await logRun({ orgId: opts.orgId, userId: opts.userId, kind: "shortlist", input: { ...input, picks: r.parsed_output?.picks }, usage: r.usage, durationMs: Date.now() - started, status: "ok" });
    return [...picked, ...pool.filter((s) => !picked.includes(s))].slice(0, 3);
  } catch (e) {
    await logRun({ orgId: opts.orgId, userId: opts.userId, kind: "shortlist", input, durationMs: Date.now() - started, status: "failed", error: (e as Error).message });
    return pool.slice(0, 3);
  }
}

// ---------- translation ----------
/** Splits Markdown into translatable segments; code, URLs, placeholders' brackets, src chips and glossary terms are protected. */
function segment(markdown: string) {
  const lines = markdown.split("\n");
  const segs: { id: number; text: string }[] = [];
  const template: (string | number)[] = [];
  let fence = false, fm = 0;
  lines.forEach((line) => {
    if (/^---\s*$/.test(line) && fm < 2 && (fm === 1 || template.length === 0)) { fm++; template.push(line); return; }
    if (fm === 1) { // frontmatter: translate only title
      const m = line.match(/^title:\s*(.*)$/); if (m) { const id = segs.length; segs.push({ id, text: m[1] }); template.push(`title: \u0000${id}\u0000`); } else template.push(line); return;
    }
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; template.push(line); return; }
    if (fence || /^\s*$/.test(line) || /^---\s*$/.test(line) || /^<!--/.test(line) || /^\s*\|?\s*(---\s*\|?\s*)+$/.test(line)) { template.push(line); return; }
    // keep Markdown prefix (#, -, 1., |, **) and translate the rest; table rows per cell
    if (line.trim().startsWith("|")) {
      const cells = line.split("|");
      template.push(cells.map((c, k) => { if (k === 0 || k === cells.length - 1 || !c.trim()) return c; const id = segs.length; segs.push({ id, text: c.trim() }); return ` \u0000${id}\u0000 `; }).join("|"));
      return;
    }
    const m = line.match(/^(\s*(?:#{1,6}\s+|[-*]\s+|\d+\.\s+|>\s+)?)(.*)$/)!;
    const id = segs.length; segs.push({ id, text: m[2] }); template.push(`${m[1]}\u0000${id}\u0000`);
  });
  return { segs, template };
}
function reassemble(template: (string | number)[], map: Map<number, string>) {
  return template.map((t) => (typeof t === "string" ? t.replace(/\u0000(\d+)\u0000/g, (_, id) => map.get(+id) ?? "") : "")).join("\n");
}

const PROTECT = /(\[\[[^\]]*\]\]|\{\{src:[^}]*\}\}|\]\([^)]*\)|https?:\/\/\S+|`[^`]*`|\*\*|\d[\d.,%]*\s?(?:mm|cm|m|kg|g|pcs|sets|USD|EUR|€|\$|¥)?)/g;

export async function translateMarkdown(opts: { orgId: string; deckId: string; userId: string; markdown: string; from: string; to: string }) {
  const terms = await db.select().from(glossary).where(eq(glossary.orgId, opts.orgId));
  const { segs, template } = segment(opts.markdown);
  // lock glossary terms and protected tokens behind ⟦n⟧ markers so the model cannot alter them
  const locked: string[] = [];
  const lock = (s: string) => s.replace(PROTECT, (m) => { locked.push(m); return `⟦${locked.length - 1}⟧`; });
  const glossaryMap = new Map(terms.map((t) => [t.term, t.translations[opts.to] || t.term]));
  const prepared = segs.map((s) => ({ id: s.id, text: lock(s.text) }));
  const started = Date.now();
  try {
    let out: { id: number; text: string }[]; let usage: { input_tokens: number; output_tokens: number } | null = null; let provider = "claude";
    if (MOCK) { out = prepared.map((s) => ({ id: s.id, text: `[${opts.to}] ${s.text}` })); provider = "mock"; }
    else if (process.env.DEEPSEEK_API_KEY) { out = await translateDeepSeek(prepared, opts.from, opts.to, [...glossaryMap.entries()]); provider = "deepseek"; }
    else {
      const r = await anthropic().messages.parse({
        model: MODEL, max_tokens: maxTokens(16000),
        output_config: { effort: "low", format: zodOutputFormat(Translation) },
        system: [{ type: "text", text: translateSystem(opts.from, opts.to, [...glossaryMap.entries()]), cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: JSON.stringify({ segments: prepared }) }],
      });
      if (r.stop_reason === "refusal" || !r.parsed_output) throw new Error("翻译失败");
      out = r.parsed_output.segments; usage = r.usage;
    }
    const map = new Map<number, string>();
    for (const s of out) map.set(s.id, s.text.replace(/⟦(\d+)⟧/g, (_, n) => locked[+n] ?? ""));
    for (const s of prepared) if (!map.has(s.id)) map.set(s.id, s.text.replace(/⟦(\d+)⟧/g, (_, n) => locked[+n] ?? ""));
    let result = reassemble(template, map).replace(/^lang:\s*.*$/m, `lang: ${opts.to}`);
    for (const [term, fixed] of glossaryMap) if (term !== fixed) result = result.split(term).join(fixed);
    await logRun({ orgId: opts.orgId, deckId: opts.deckId, userId: opts.userId, kind: "translate", input: { from: opts.from, to: opts.to, segments: segs.length }, model: provider === "claude" ? MODEL : provider, usage, durationMs: Date.now() - started, status: "ok" });
    return { markdown: result, provider };
  } catch (e) {
    await logRun({ orgId: opts.orgId, deckId: opts.deckId, userId: opts.userId, kind: "translate", input: { from: opts.from, to: opts.to }, durationMs: Date.now() - started, status: "failed", error: (e as Error).message });
    throw e;
  }
}

function translateSystem(from: string, to: string, gl: [string, string][]) {
  return `You translate segments of a B2B export sales proposal from ${from} to ${to}.
Return every segment id with its translation. Keep markers like ⟦3⟧ exactly where they are — they stand for numbers, links and protected terms. Do not translate or alter them.
Keep Markdown inline formatting. Use the register of a professional sales document in ${to}.${gl.length ? `\nGlossary (always render the left side as the right side): ${gl.map(([a, b]) => `${a} → ${b}`).join("; ")}` : ""}`;
}

/** DeepSeek (OpenAI-compatible JSON mode) for bulk translation at low cost; falls back to Claude when the key is absent. */
async function translateDeepSeek(segs: { id: number; text: string }[], from: string, to: string, gl: [string, string][]) {
  const r = await fetch("https://api.deepseek.com/chat/completions", {
    method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}` },
    body: JSON.stringify({
      model: process.env.DEEPSEEK_MODEL ?? "deepseek-chat", temperature: 0.2, response_format: { type: "json_object" },
      messages: [{ role: "system", content: translateSystem(from, to, gl) + '\nRespond as JSON: {"segments":[{"id":0,"text":"..."}]}' }, { role: "user", content: JSON.stringify({ segments: segs }) }],
    }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!r.ok) throw new Error(`DeepSeek HTTP ${r.status}`);
  const j = (await r.json()) as { choices: { message: { content: string } }[] };
  const parsed = Translation.safeParse(JSON.parse(j.choices[0].message.content));
  if (!parsed.success) throw new Error("DeepSeek 返回格式错误");
  return parsed.data.segments;
}

// ---------- mock proposal (local runs without an API key) ----------
function mockProposal(opts: { org: Org; brief: GenerationBrief; cards: Card[]; title?: string }, ctx: { company: string; rep: { name: string } }): ProposalT {
  const zh = opts.brief.lang.startsWith("zh");
  const t = (k: string) => `[[TODO: ${k}]]`;
  const v = (f?: { value: string | string[] } | null) => (f ? (Array.isArray(f.value) ? f.value.join(", ") : f.value) : null);
  const lbl = (f?: { source?: { fileName?: string; page?: number } } | null) => (f?.source ? `${f.source.fileName ?? "file"}${f.source.page ? " p." + f.source.page : ""}` : null);
  const items = opts.cards.slice(0, 4);
  const brand: Brand = opts.org.brand;
  void brand;
  return {
    title: opts.title || `${items[0]?.name ?? "Product"} Proposal`,
    cover: { headline: opts.title || `${items[0]?.name ?? "Product"} Proposal`, subline: `${zh ? "为" : "Prepared for"} ${opts.brief.customerName || t("customer")}${opts.brief.customerCountry ? " · " + opts.brief.customerCountry : ""} · ${ctx.company}` },
    company: { headline: zh ? `关于 ${ctx.company}` : `About ${ctx.company}`, stats: [{ value: t("years"), label: zh ? "年出口经验" : "years exporting" }, { value: t("capacity"), label: zh ? "年产能" : "annual capacity" }], bullets: [opts.brief.brief] },
    why: { headline: zh ? "为什么选我们" : "Why us", columns: [{ title: zh ? "品质" : "Quality", bullets: [t("quality fact")] }, { title: zh ? "服务" : "Service", bullets: [zh ? "24 小时内回复正式报价" : "Formal quotation within 24 hours"] }] },
    products: { headline: zh ? "产品方案" : "Product proposal", intro: null, items: items.map((c) => ({ cardId: c.id, model: c.model, name: c.name, highlight: c.description ?? t(`highlight for ${c.model}`), specs: Object.entries(c.specs).slice(0, 5).map(([k, s]) => ({ key: k, value: s.value, sourceLabel: lbl(s) })) })) },
    pricing: { headline: zh ? "报价" : "Quotation", terms: `${opts.brief.incoterm ?? "FOB"} · ${opts.brief.currency ?? "USD"} · ${zh ? "30 天有效" : "valid 30 days"}`, rows: items.map((c) => ({ model: c.model, spec: Object.values(c.specs)[0]?.value ?? "", moq: v(c.moq) ?? t("MOQ"), unitPrice: v(c.priceRange) ?? t("price"), leadTime: v(c.leadTime) ?? t("lead time"), sourceLabel: lbl(c.priceRange) })), notes: [zh ? "30% T/T 定金，70% 见提单副本" : "30% T/T deposit, 70% against B/L copy"] },
    certs: { headline: zh ? "认证与案例" : "Certifications & references", certifications: [...new Set(items.flatMap((c) => c.certs?.value ?? []))], references: [] },
    timeline: { headline: zh ? "交期与流程" : "Lead time & process", steps: [{ when: "D+0", what: zh ? "确认 PI，收到定金" : "PI confirmed, deposit received" }, { when: "D+7", what: zh ? "图纸确认" : "Drawings approved" }, { when: `D+${t("days")}`, what: zh ? "出运前 QC 报告" : "Pre-shipment QC report" }] },
    contact: { headline: zh ? "联系我们" : "Let's talk", subline: zh ? "告诉我们数量和颜色，24 小时内回正式 PI。" : "Tell us quantities and colours and we will return a formal PI within 24 hours." },
    missing: ["years", "capacity", "quality fact"],
  };
}
