import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { glossary, knowledgeFiles, productCards, type CardSource } from "@/lib/db/schema";
import { requireMembership } from "@/lib/tenant";
import { aiState, MOCK } from "@/lib/ai/client";
import { noCardsReason, noModelCount, skippedColumns } from "@/lib/ai/extract";
import { reextractWarnings } from "@/lib/knowledge/reextract-warning";
import { FIELD_LABELS, SPEC_FIELD } from "@/lib/knowledge/cards";
import { internalFields, isInternalName } from "@/lib/knowledge/internal";
import { mayDelete } from "@/lib/knowledge/may-delete";
import { inProgress, progressMark, stagesOf, type Stage } from "@/lib/knowledge/progress";
import { sheetName, sourcePlace } from "@/lib/knowledge/source-place";
import { LANGS } from "@/lib/templates";
import { Empty, Field, PageHeader, Tabs } from "@/components/ui";
import { getI18n } from "@/lib/i18n/server";
import { InSpace } from "@/components/shell/in-space";
import { ConfirmButton } from "@/components/client";
import { addColumnBack, approveAll, createCard, deleteCard, deleteFile, importUrl, reextract, removeTerm, setApproved, updateCard } from "./actions";
import { FollowProgress } from "./follow-progress";
import { SpecRows } from "./spec-rows";
import { TermForm } from "./term-form";
import { UploadForm } from "./upload-form";
import { FormCheck, FormInput, SaveButton, SaveForm } from "@/components/save-form";
import { cardFields } from "@/lib/form-fields";
import { errorInUrl, msg, saidNow, sentence } from "@/lib/i18n/errors";

export async function generateMetadata() { return { title: (await getI18n()).t("知识库") }; }
export const dynamic = "force-dynamic";
export const maxDuration = 300; // cards are extracted in after() of three actions: importing a web page, extracting again, adding a column back

const KIND: Record<string, string> = { pdf: "PDF", xlsx: "Excel", csv: "CSV", pptx: "PPT", docx: "Word", url: "网页", image: "图片", text: "文本" };
const STAGE: Record<Stage, string> = { queued: "排队中", extracting: "抽取中…", stopped: "抽取中断", empty: "没有整理出卡片", ready: "已完成", failed: "失败" };

export default async function Knowledge({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const m = await requireMembership();
  const space = m.org.id;
  const sp = await searchParams;
  const error = errorInUrl(sp.error);
  const [{ t, lang, fmtDate }, ai] = await Promise.all([getI18n(), aiState()]);
  const tab = sp.tab ?? "files";
  const files = await db.select().from(knowledgeFiles).where(and(eq(knowledgeFiles.orgId, m.org.id), eq(knowledgeFiles.purpose, "knowledge"))).orderBy(desc(knowledgeFiles.createdAt));
  const cards = await db.select().from(productCards).where(eq(productCards.orgId, m.org.id)).orderBy(desc(productCards.updatedAt));
  const terms = await db.select().from(glossary).where(eq(glossary.orgId, m.org.id)).orderBy(glossary.term);
  const stages = stagesOf(files);
  const waiting = [...stages.values()].filter(inProgress).length;
  const fileName = new Map(files.map((f) => [f.id, f.name]));
  const fileById = new Map(files.map((f) => [f.id, f]));
  const source = (s?: CardSource | null) => {
    if (!s) return null;
    const file = fileById.get(s.fileId);
    return <Src s={s} place={sourcePlace(t, { file: s.fileName ?? "", kind: file?.kind, page: s.page, sheet: sheetName(file, s.page) })} />;
  };
  const cardLabels = {
    ...Object.fromEntries(Object.entries({ ...FIELD_LABELS, model: "型号", category: "类别", description: "一句话描述" }).map(([k, v]) => [k, { label: t(v) }])),
    approved: { label: t("已审核"), as: "box" as const },
  };
  const approved = cards.filter((c) => c.approved).length;
  const warnings = reextractWarnings(cards);
  const isAdmin = m.member.role === "admin";
  const list = (names: string[]) => [...new Set(names)].join(lang === "zh" ? "、" : ", ");
  /** What each card holds that looks internal, by the names the card shows. */
  const internal = new Map(cards.map((c) => [c.id, internalFields(c).map((f) => (f.startsWith(SPEC_FIELD) ? f.slice(SPEC_FIELD.length) : t(FIELD_LABELS[f])))]));
  /**
   * One click approves the ordinary cards, and asks first when some lack what a quotation needs. The ones with internal
   * details have a button of their own that says what they hold. Each sends the cards it counted.
   */
  const approveButtons = (of: typeof cards) => {
    const pending = of.filter((c) => !c.approved);
    const held = pending.filter((c) => internal.get(c.id)!.length);
    const plain = pending.filter((c) => !internal.get(c.id)!.length);
    const lacking = plain.filter((c) => !c.priceRange || !c.moq || !c.leadTime).length;
    const all = `${t("全部标为已审核")} (${plain.length})`;
    const sent = (which: typeof cards) => <input type="hidden" name="cards" value={which.map((c) => c.id).join()} />;
    return isAdmin && <>
      {plain.length > 0 && <form action={approveAll.bind(null, space)}>{sent(plain)}{lacking > 0
        ? <ConfirmButton confirm={t("有 {n} 张缺价格、起订量或交期。确定全部通过？", { n: lacking })} className="btn-ghost h-8" type="submit">{all}</ConfirmButton>
        : <button className="btn-ghost h-8" type="submit">{all}</button>}</form>}
      {held.length > 0 && <form action={approveAll.bind(null, space)}>{sent(held)}<input type="hidden" name="internal" value="1" /><ConfirmButton confirm={t("这 {n} 张卡片含内部信息：{names}。标为已审核后，AI 可能把它写进给客户的内容。确定全部通过？", { n: held.length, names: list(held.flatMap((c) => internal.get(c.id)!)) })} className="btn-ghost h-8" type="submit">{t("通过含内部信息的 {n} 张", { n: held.length })}</ConfirmButton></form>}
    </>;
  };

  return (
    <InSpace space={space}>
      <PageHeader title={t("知识库")} eyebrow={m.org.name}>
        {t("把产品目录和报价单传上来，整理成产品卡片。AI 写页面时会引用与要求相关、「已审核」的卡片；幻灯片里引用的数字，可以在工作台的「数据」里看到来源。")}{MOCK && <span className="ml-2 pill ">{t("AI mock 模式")}</span>}
      </PageHeader>
      {ai !== "ok" && <p className="mb-4 note-warn">{t("AI 暂时用不了，现在只有 Excel 和 CSV 能整理出产品卡片。PDF、PPT、Word 和网页会显示「失败」，请等 AI 恢复后再传。这不是你的问题；如果一直这样，请联系技术支持。")}</p>}
      {error && <p className="mb-4 note-warn">{sentence(lang, error)}</p>}
      {tab === "files" && waiting > 0 && <FollowProgress space={space} mark={progressMark(stages)} files={waiting} />}

      <div className="mb-6 grid gap-6 sm:grid-cols-3">
        <div className="border-l border-line py-1 pl-4"><div className="text-[24px] leading-none">{files.length}</div><div className="mt-2 text-[14px] text-muted">{t("资料文件")}</div></div>
        <div className="border-l border-line py-1 pl-4"><div className="text-[24px] leading-none">{cards.length}</div><div className="mt-2 text-[14px] text-muted">{t("产品卡片")}</div></div>
        <div className="border-l border-line py-1 pl-4"><div className="text-[24px] leading-none">{approved}</div><div className="mt-2 text-[14px] text-muted">{t("已审核可用")}</div></div>
      </div>

      <Tabs base="/knowledge" current={tab} tabs={[{ key: "files", label: `${t("资料")} (${files.length})` }, { key: "cards", label: `${t("产品卡片")} (${cards.length})` }, { key: "glossary", label: `${t("术语表")} (${terms.length})` }]} />

      {tab === "files" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_360px]">
          <section className="card p-0">
            {files.length === 0 ? <div className="p-6"><Empty title={t("还没有资料")}>{t(ai === "ok" ? "上传一份产品目录 PDF 或报价 Excel，几分钟后就能在「产品卡片」里看到结果。" : "现在请先传 Excel 或 CSV 报价单，表头里要有「型号」「产品型号」或「货号」这样一列。传完就能在「产品卡片」里看到结果。")}</Empty></div> : (
              <ul className="divide-y divide-line">
                {files.map((f) => {
                  const stage = stages.get(f.id)!;
                  const skipped = skippedColumns(f.error);
                  const missed = noModelCount(f.error);
                  return (
                    <li key={f.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-[14px]">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2"><span className="pill">{t(KIND[f.kind])}</span><span className="truncate font-medium">{f.kind === "url" ? <a href={f.sourceUrl!} target="_blank" rel="noopener" className="hover:text-text">{f.name}</a> : <a href={`/api/files/${f.id}`} target="_blank" className="hover:text-text">{f.name}</a>}</span></div>
                        <div className="mt-0.5 text-[12px] text-muted">{f.kind !== "csv" && `${t(f.kind === "xlsx" ? "{n} 个工作表" : "{n} 页@file", { n: f.pageCount })} · `}{(f.size / 1024).toFixed(0)} KB · {fmtDate(f.createdAt)} · <span className={`pill bg-surface ${stage === "queued" ? "text-muted" : "text-text"}`}>{t(STAGE[stage])}</span>{stage === "ready" && ` · ${t("{n} 张卡片", { n: f.cardsExtracted })}`}{f.error && !skipped.length && !missed && <span className="text-text"> · {sentence(lang, saidNow(f.error, ai))}</span>}</div>
                        {stage === "empty" && <div className="mt-1 text-[12px]">{t(noCardsReason(f))}</div>}
                        {stage === "stopped" && <div className="mt-1 text-[12px]">{t("好几分钟没有进展，多半是中断了，不会自己继续。请点「重新抽取」。")}</div>}
                        {missed > 0 && <div className="mt-1 text-[12px]">{sentence(lang, msg("cards.noModel", { n: missed }))}</div>}
                        {skipped.length > 0 && (
                          <div className="mt-2 text-[12px]">
                            {t("下面的内容像内部信息，没有收进产品卡片。能给客户看的，可以加回来。")}
                            <ul className="mt-1 space-y-1">
                              {skipped.map((column) => (
                                <li key={column} className="flex flex-wrap items-center gap-2">
                                  <span className="min-w-0 font-medium wrap-anywhere">{column}</span>
                                  {isInternalName(column) && <form action={addColumnBack.bind(null, space)}><input type="hidden" name="fileId" value={f.id} /><input type="hidden" name="column" value={column} /><ConfirmButton confirm={t("把「{name}」加进产品卡片？这个文件会重新抽取，手工改过的内容会丢失，卡片都要重新审核。审核后，AI 可能把它写进给客户的内容。", { name: column })} className="btn-ghost h-7 px-3" type="submit">{t("加回来")}</ConfirmButton></form>}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {stage === "ready" && approveButtons(cards.filter((c) => c.fileId === f.id))}
                        {!inProgress(stage) && <form action={reextract.bind(null, space)}><input type="hidden" name="fileId" value={f.id} />{warnings.has(f.id) ? <ConfirmButton confirm={t(warnings.get(f.id)!)} className="btn-ghost h-8" type="submit">{t("重新抽取")}</ConfirmButton> : <button className="btn-ghost h-8" type="submit">{t("重新抽取")}</button>}</form>}
                        {mayDelete(m.member, f) && <form action={deleteFile.bind(null, space)}><input type="hidden" name="fileId" value={f.id} /><ConfirmButton confirm={t("删除「{name}」及其抽取的卡片？", { name: f.name })} className="btn-ghost h-8" type="submit">{t("删除")}</ConfirmButton></form>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          <aside className="space-y-4">
            <UploadForm space={space} errorShown={!!error} />
            <form action={importUrl.bind(null, space)} className="card space-y-4">
              <div className="label">{t("导入网页")}</div>
              <Field label={t("网址")}><input name="url" className="input" placeholder="https://www.yourcompany.com/products" /></Field>
              <button className="btn-ghost" type="submit">{t("抓取")}</button>
            </form>
          </aside>
        </div>
      )}

      {tab === "cards" && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[14px] text-muted">{t("未审核的卡片不会被 AI 引用。点开卡片可以逐字段修改；修改后的值失去原始来源标记。")}</p>
            <div className="flex flex-wrap gap-2">{approveButtons(cards)}</div>
          </div>
          {cards.length === 0 ? <Empty title={t("还没有产品卡片")}>{t("上传资料后自动生成，或者在下方手工录入一张。")}</Empty> : (
            <ul className="space-y-3">
              {cards.map((c) => {
                const deletable = mayDelete(m.member, c.fileId ? fileById.get(c.fileId) : null);
                return <li key={c.id} className="card p-0">
                  <details>
                    <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 px-5 py-3 text-[14px]">
                      <div className="min-w-0">
                        <span className="text-[14px]">{c.model}</span> <span className="font-medium">{c.name}</span>{c.category && <span className="ml-2 text-muted">{c.category}</span>}
                        <div className="mt-0.5 text-[12px] text-muted">{[c.priceRange && `${t("价格")} ${c.priceRange.value}`, c.moq && `${t("起订量")} ${c.moq.value}`, c.leadTime && `${t("交期")} ${c.leadTime.value}`, c.certs && `${t("认证")} ${c.certs.value.join(", ")}`].filter(Boolean).join(" · ") || t("缺少价格 / 起订量 / 交期")} · {t("{n} 个参数", { n: Object.keys(c.specs).length })} · {t("来源")} {c.fileId ? fileName.get(c.fileId) ?? t("已删除的文件") : t("手工录入")}</div>
                        {internal.get(c.id)!.length > 0 && <div className="mt-1 text-[12px] font-semibold wrap-anywhere">{t("含内部信息：{names}", { names: list(internal.get(c.id)!) })}</div>}
                      </div>
                      <form action={setApproved.bind(null, space)}><input type="hidden" name="cardId" value={c.id} /><input type="hidden" name="approved" value={c.approved ? "0" : "1"} />{!c.approved && internal.get(c.id)!.length > 0
                        ? <ConfirmButton type="submit" className="pill bg-surface text-text" confirm={t("这张卡片含内部信息：{names}。标为已审核后，AI 可能把它写进给客户的内容。确定通过？", { names: list(internal.get(c.id)!) })}>{t("待审核 · 点击通过")}</ConfirmButton>
                        : <button type="submit" className={`pill ${c.approved ? "bg-surface text-text" : "bg-surface text-text"}`}>{t(c.approved ? "已审核" : "待审核 · 点击通过")}</button>}</form>
                    </summary>
                    {deletable && <form id={`delete-${c.id}`} action={deleteCard.bind(null, space)}><input type="hidden" name="cardId" value={c.id} /></form>}
                    <SaveForm fields={cardFields(c)} labels={cardLabels} save={updateCard.bind(null, space, c.id)} className="space-y-4 border-t border-line px-5 py-4">
                      <div className="grid gap-4 sm:grid-cols-3">
                        <Field label={t("型号")}><FormInput name="model" className="input" /></Field>
                        <Field label={t("名称")}><FormInput name="name" className="input" /></Field>
                        <Field label={t("类别")}><FormInput name="category" className="input" /></Field>
                      </div>
                      <Field label={t("一句话描述")}><FormInput name="description" className="input" /></Field>
                      <div className="grid gap-4 sm:grid-cols-4">
                        {(["priceRange", "moq", "leadTime", "packing"] as const).map((k) => (
                          <Field key={k} label={<>{t({ priceRange: "价格", moq: "起订量", leadTime: "交期", packing: "包装" }[k])} {source(c[k]?.source)}</>}><FormInput name={k} className="input" /></Field>
                        ))}
                      </div>
                      <Field label={<>{t("认证（逗号分隔）")}{source(c.certs?.source)}</>}><FormInput name="certs" className="input" /></Field>
                      <div>
                        <div className="label mb-2">{t("参数")}</div>
                        <SpecRows sources={Object.fromEntries(Object.entries(c.specs).map(([k, v]) => [k, source(v.source)]))} />
                      </div>
                      <label className="flex items-center gap-2 text-[14px]"><FormCheck name="approved" /> {t("已审核，AI 可以引用")}</label>
                      {/* reversed, so that the Tab key still comes to saving first */}
                      <div className="flex flex-row-reverse justify-between gap-3">
                        <SaveButton className="btn-primary h-8">{t("保存")}</SaveButton>
                        {deletable && <button className="btn-ghost h-8" type="submit" form={`delete-${c.id}`}>{t("删除卡片")}</button>}
                      </div>
                    </SaveForm>
                  </details>
                </li>;
              })}
            </ul>
          )}
          <form action={createCard.bind(null, space)} className="card space-y-4">
            <div className="label">{t("手工录入一张卡片")}</div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label={t("型号")}><input name="model" required className="input" /></Field>
              <Field label={t("名称")}><input name="name" className="input" /></Field>
              <Field label={t("类别")}><input name="category" className="input" /></Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-4">
              <Field label={t("价格")}><input name="priceRange" className="input" placeholder="USD 1,180 FOB Ningbo" /></Field>
              <Field label={t("起订量")}><input name="moq" className="input" /></Field>
              <Field label={t("交期")}><input name="leadTime" className="input" /></Field>
              <Field label={t("认证")}><input name="certs" className="input" placeholder="CE, ISO 9001" /></Field>
            </div>
            <Field label={t("描述")}><input name="description" className="input" /></Field>
            <button className="btn-ghost" type="submit">{t("添加（默认已审核）")}</button>
          </form>
        </div>
      )}

      {tab === "glossary" && (
        <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
          <section className="card p-0">
            {terms.length === 0 ? <div className="p-6"><Empty title={t("术语表为空")}>{t("把品牌名、型号、材料名固定下来，所有语言版本都会保持一致。留空的语言表示原样保留。")}</Empty></div> : (
              <table className="w-full text-[14px]">
                <thead><tr className="label text-left"><th className="px-5 py-3 font-normal">{t("术语")}</th><th className="px-5 py-3 font-normal">{t("固定译法")}</th><th className="px-5 py-3 font-normal"></th></tr></thead>
                <tbody>{terms.map((g) => (
                  <tr key={g.id} className="border-t border-line"><td className="px-5 py-2 font-medium">{g.term}</td><td className="px-5 py-2 text-muted">{Object.entries(g.translations).map(([l, v]) => `${l}: ${v}`).join(" · ") || t("各语言原样保留")}{g.note && <span className="ml-2 text-muted">{g.note}</span>}</td><td className="px-5 py-2 text-right"><form action={removeTerm.bind(null, space)}><input type="hidden" name="termId" value={g.id} /><button className="btn-ghost h-7" type="submit">{t("删除")}</button></form></td></tr>
                ))}</tbody>
              </table>
            )}
          </section>
          <TermForm space={space}>
            <div className="label">{t("添加术语")}</div>
            <Field label={t("术语（原文）")}><input name="term" required className="input" placeholder={t("K-Series / E1 板材 / Kaiyue")} /></Field>
            <div className="grid grid-cols-2 gap-3">
              {LANGS.filter((l) => l.code !== "zh-CN").map((l) => <Field key={l.code} label={l.label}><input name={`t_${l.code}`} className="input" placeholder={t("留空 = 原样保留")} /></Field>)}
            </div>
            <Field label={t("备注")}><input name="note" className="input" /></Field>
          </TermForm>
        </div>
      )}
    </InSpace>
  );
}

/** One line. The place in the file matters most: a long file name is cut first, and a phone leaves it to the card's heading. */
function Src({ s, place }: { s: CardSource; place: string | null }) {
  const name = s.fileName ?? "src";
  const href = s.fileId ? `/api/files/${s.fileId}${s.page ? `#page=${s.page}` : ""}` : undefined;
  const box = "ml-1 inline-flex max-w-[140px] shrink-0 rounded border border-line px-1 align-bottom text-[12px] sm:max-w-[172px] normal-case text-muted";
  const text = <><span className={`min-w-0 truncate ${place ? "max-sm:hidden" : ""}`}>{name}</span>{place && <span className="max-w-[min(100%,150px)] shrink-0 truncate"><span className="whitespace-pre max-sm:hidden"> · </span>{place}</span>}</>;
  const title = [[name, place].filter(Boolean).join(" · "), s.quote].filter(Boolean).join("\n");
  return href ? <a href={href} target="_blank" rel="noopener" title={title} className={box}>{text}</a> : <span title={title} className={box}>{text}</span>;
}
