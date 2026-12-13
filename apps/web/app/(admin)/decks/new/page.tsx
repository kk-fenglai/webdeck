import Link from "next/link";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { productCards } from "@/lib/db/schema";
import { requireMembership } from "@/lib/tenant";
import { createDeck, generateDeck } from "../actions";
import { LANGS } from "@/lib/templates";
import { themeIndex } from "@webdeck/deck";
import { aiAvailable } from "@/lib/ai/client";
import { Field, PageHeader } from "@/components/ui";
import { getI18n } from "@/lib/i18n/server";
import { translateMsg } from "@/lib/i18n/core";

export async function generateMetadata() { return { title: (await getI18n()).t("新建方案") }; }

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export default async function NewDeck({ searchParams }: { searchParams: Promise<{ error?: string; brief?: string }> }) {
  const m = await requireMembership();
  const sp = await searchParams;
  const { t, lang } = await getI18n();
  const cards = await db.select({ id: productCards.id, model: productCards.model, name: productCards.name, category: productCards.category }).from(productCards).where(and(eq(productCards.orgId, m.org.id), eq(productCards.approved, true))).orderBy(productCards.model);
  const ai = aiAvailable();
  return (
    <>
      <PageHeader title={t("新建方案")}>{t("一句话加知识库里的事实，生成一份可以直接发的方案；或者从模板手写。")}</PageHeader>
      {sp.error && <p className="mb-4 note-warn">{translateMsg(lang, sp.error)}</p>}
      <div className="grid gap-6 lg:grid-cols-2">
      <form action={generateDeck} className="card space-y-5">
        <div><div className="label">{t("AI 生成")}</div><p className="mt-1 text-[14px] text-muted">{t("agent 只引用知识库里「已审核」的卡片；找不到的事实会标成「待补充」，不会编数字。")}</p></div>
        {!ai && <p className="note-warn !text-[12px]">{t("未配置 AI 密钥，暂时无法生成。")}</p>}
        <Field label={t("一句话需求")}><textarea name="brief" rows={3} required defaultValue={sp.brief ?? ""} className="input-area" placeholder={t("给德国客户 Müller 做一份 K 系列橱柜方案，FOB 宁波，MOQ 50 套，强调 E0 环保板材和 Blum 五金")} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("客户公司")}><input name="customerName" className="input" placeholder="Müller Küchen GmbH" /></Field>
          <Field label={t("客户国家 / 地区")}><input name="customerCountry" className="input" placeholder="Germany" /></Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={t("方案语言")}><select name="lang" defaultValue={m.org.settings.defaultLang ?? "en"} className="input">{LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</select></Field>
          <Field label={t("贸易术语")}><select name="incoterm" className="input"><option value="FOB">FOB</option><option value="CIF">CIF</option><option value="EXW">EXW</option><option value="DDP">DDP</option></select></Field>
          <Field label={t("币种")}><select name="currency" className="input"><option>USD</option><option>EUR</option><option>GBP</option><option>CNY</option><option>AED</option></select></Field>
        </div>
        <Field label={t("方案标题（可留空让 agent 起）")}><input name="title" className="input" /></Field>
        <div>
          <div className="label mb-2">{t("指定产品（可选，不选则按需求自动挑）")}</div>
          {cards.length === 0 ? <p className="text-[14px] text-muted">{t("知识库里还没有已审核的产品卡片。")}<Link href="/knowledge" className="link">{t("去导入资料 →")}</Link></p> : (
            <div className="grid max-h-[220px] gap-1 overflow-auto rounded-[4px] border border-line p-3 sm:grid-cols-2">
              {cards.map((c) => <label key={c.id} className="flex items-center gap-2 text-[14px]"><input type="checkbox" name="cardIds" value={c.id} /> <span className="text-[12px]">{c.model}</span> {c.name}{c.category && <span className="text-muted">· {c.category}</span>}</label>)}
            </div>
          )}
        </div>
        <button className="btn-primary" type="submit" disabled={!ai}>{t("生成方案（约 30–90 秒）")}</button>
      </form>
      <form action={createDeck} className="card space-y-6">
        <div><div className="label">{t("从模板开始")}</div><p className="mt-1 text-[14px] text-muted">{t("八段式外贸方案骨架，手写或粘贴内容。")}</p></div>
        <Field label={t("方案标题（客户看到的）")}><input name="title" required className="input" placeholder={t("例如：K-Series Kitchen Cabinet Proposal")} /></Field>
        <div className="grid gap-6 sm:grid-cols-2">
          <Field label={t("客户公司")}><input name="customerName" className="input" placeholder="Müller Küchen GmbH" /></Field>
          <Field label={t("客户国家 / 地区")}><input name="customerCountry" className="input" placeholder="Germany" /></Field>
        </div>
        <div className="grid gap-6 sm:grid-cols-2">
          <Field label={t("方案主语言")}>
            <select name="lang" defaultValue={m.org.settings.defaultLang ?? "en"} className="input">{LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</select>
          </Field>
          <Field label={t("主题")}>
            <select name="theme" defaultValue={m.org.settings.defaultTheme ?? "vault"} className="input">{themeIndex.map((th) => <option key={th.slug} value={th.slug}>{th.name}</option>)}</select>
          </Field>
        </div>
        <button className="btn-ghost" type="submit">{t("创建并打开编辑器")}</button>
      </form>
      </div>
    </>
  );
}
