import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { glossary, knowledgeFiles, productCards } from "@/lib/db/schema";
import { requireMembership } from "@/lib/tenant";
import { aiAvailable, MOCK } from "@/lib/ai/client";
import { storageMode } from "@/lib/storage";
import { LANGS } from "@/lib/templates";
import { Empty, Field, PageHeader, Tabs, fmtDate } from "@/components/ui";
import { ConfirmButton } from "@/components/client";
import { addTerm, approveAll, createCard, deleteCard, deleteFile, importUrl, reextract, removeTerm, setApproved, updateCard, uploadFiles } from "./actions";

export const metadata = { title: "知识库" };
export const dynamic = "force-dynamic";
export const maxDuration = 300; // extraction runs in after() of the upload action

const KIND: Record<string, string> = { pdf: "PDF", xlsx: "Excel", csv: "CSV", pptx: "PPT", docx: "Word", url: "网页", image: "图片", text: "文本" };
const STATUS: Record<string, [string, string]> = { uploaded: ["排队中", "bg-black/[.06] text-black/60"], extracting: ["抽取中…", "bg-amber-50 text-amber-700"], ready: ["已完成", "bg-emerald-50 text-emerald-700"], failed: ["失败", "bg-red-50 text-red-700"] };

export default async function Knowledge({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const m = await requireMembership();
  const sp = await searchParams;
  const tab = sp.tab ?? "files";
  const files = await db.select().from(knowledgeFiles).where(eq(knowledgeFiles.orgId, m.org.id)).orderBy(desc(knowledgeFiles.createdAt));
  const cards = await db.select().from(productCards).where(eq(productCards.orgId, m.org.id)).orderBy(desc(productCards.updatedAt));
  const terms = await db.select().from(glossary).where(eq(glossary.orgId, m.org.id)).orderBy(glossary.term);
  const fileName = new Map(files.map((f) => [f.id, f.name]));
  const approved = cards.filter((c) => c.approved).length;
  const isAdmin = m.member.role === "admin";

  return (
    <>
      <PageHeader title="知识库" eyebrow={m.org.name}>
        把产品目录、报价单、公司介绍喂进来，agent 只会引用这里「已审核」的事实。{!aiAvailable() && <span className="ml-2 rounded-full bg-amber-50 px-2 py-0.5 font-mono text-[11px] uppercase text-amber-700">未配置 ANTHROPIC_API_KEY：PDF / PPT 不会自动抽取，Excel / CSV 仍可解析</span>}{MOCK && <span className="ml-2 rounded-full bg-amber-50 px-2 py-0.5 font-mono text-[11px] uppercase text-amber-700">AI mock 模式</span>}
      </PageHeader>
      {sp.error && <p className="mb-4 rounded-md bg-red-50 px-4 py-2 text-[13px] text-red-700">{sp.error}</p>}
      {sp.queued && <p className="mb-4 rounded-md bg-emerald-50 px-4 py-2 text-[13px] text-emerald-700">已收到，正在后台抽取产品卡片。刷新页面查看进度。</p>}
      {sp.saved && <p className="mb-4 rounded-md bg-emerald-50 px-4 py-2 text-[13px] text-emerald-700">卡片已保存。</p>}

      <div className="mb-6 grid gap-6 sm:grid-cols-3">
        <div className="border-l border-black/10 py-1 pl-4"><div className="h-serif text-[32px] leading-none">{files.length}</div><div className="mt-2 text-[13px] text-black/60">资料文件</div></div>
        <div className="border-l border-black/10 py-1 pl-4"><div className="h-serif text-[32px] leading-none">{cards.length}</div><div className="mt-2 text-[13px] text-black/60">产品卡片</div></div>
        <div className="border-l border-black/10 py-1 pl-4"><div className="h-serif text-[32px] leading-none">{approved}</div><div className="mt-2 text-[13px] text-black/60">已审核可用</div></div>
      </div>

      <Tabs base="/knowledge" current={tab} tabs={[{ key: "files", label: `资料 (${files.length})` }, { key: "cards", label: `产品卡片 (${cards.length})` }, { key: "glossary", label: `术语表 (${terms.length})` }]} />

      {tab === "files" && (
        <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
          <section className="card p-0">
            {files.length === 0 ? <div className="p-6"><Empty title="还没有资料">上传一份产品目录 PDF 或报价 Excel，几分钟后这里会出现产品卡片。</Empty></div> : (
              <ul className="divide-y divide-black/[.06]">
                {files.map((f) => {
                  const [st, cls] = STATUS[f.status];
                  return (
                    <li key={f.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-[14px]">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2"><span className="pill bg-black/[.06]">{KIND[f.kind]}</span><span className="truncate font-medium">{f.kind === "url" ? <a href={f.sourceUrl!} target="_blank" rel="noopener" className="hover:underline">{f.name}</a> : <a href={`/api/files/${f.id}`} target="_blank" className="hover:underline">{f.name}</a>}</span></div>
                        <div className="mt-0.5 text-[12px] text-black/50">{f.pageCount} {f.kind === "xlsx" ? "个工作表" : "页"} · {(f.size / 1024).toFixed(0)} KB · {fmtDate(f.createdAt)} · <span className={`pill ${cls}`}>{st}</span>{f.status === "ready" && ` · ${f.cardsExtracted} 张卡片`}{f.error && <span className="text-red-600"> · {f.error}</span>}</div>
                      </div>
                      <div className="flex gap-2">
                        {f.status === "ready" && f.cardsExtracted > 0 && isAdmin && <form action={approveAll}><input type="hidden" name="fileId" value={f.id} /><button className="btn-ghost h-8" type="submit">全部标为已审核</button></form>}
                        {(f.status === "ready" || f.status === "failed") && <form action={reextract}><input type="hidden" name="fileId" value={f.id} /><button className="btn-ghost h-8" type="submit">重新抽取</button></form>}
                        <form action={deleteFile}><input type="hidden" name="fileId" value={f.id} /><ConfirmButton confirm={`删除「${f.name}」及其抽取的卡片？`} className="btn-ghost h-8" type="submit">删除</ConfirmButton></form>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          <aside className="space-y-4">
            <form action={uploadFiles} className="card space-y-4">
              <div className="label">上传资料</div>
              <input type="file" name="files" multiple accept=".pdf,.xlsx,.xls,.csv,.pptx,.docx,.txt,.md,.png,.jpg,.jpeg,.webp" className="block w-full text-[13px] file:mr-3 file:rounded-full file:border-0 file:bg-black file:px-4 file:py-2 file:font-mono file:text-[12px] file:uppercase file:text-white" />
              <p className="text-[12px] text-black/50">PDF、Excel / CSV、PPT、Word、图片，单个 ≤ 50MB。Excel 和 CSV 按表头直接解析；PDF 和 PPT 由 Claude 抽取，每个参数都带页码来源。</p>
              <button className="btn-primary" type="submit">上传并抽取</button>
            </form>
            <form action={importUrl} className="card space-y-4">
              <div className="label">导入网页</div>
              <Field label="网址"><input name="url" className="input" placeholder="https://www.yourcompany.com/products" /></Field>
              <button className="btn-ghost" type="submit">抓取</button>
            </form>
            <p className="px-1 text-[12px] text-black/40">文件存储：{storageMode === "s3" ? "对象存储" : "数据库（开发模式，上线请配置 S3 兼容存储）"}</p>
          </aside>
        </div>
      )}

      {tab === "cards" && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[13px] text-black/60">未审核的卡片默认不会被 agent 引用。点开卡片可以逐字段修改；修改后的值失去原始来源标记。</p>
            {isAdmin && cards.some((c) => !c.approved) && <form action={approveAll}><button className="btn-ghost h-8" type="submit">全部标为已审核</button></form>}
          </div>
          {cards.length === 0 ? <Empty title="还没有产品卡片">上传资料后自动生成，或者在下方手工录入一张。</Empty> : (
            <ul className="space-y-3">
              {cards.map((c) => (
                <li key={c.id} className="card p-0">
                  <details>
                    <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 px-5 py-3 text-[14px]">
                      <div className="min-w-0">
                        <span className="font-mono text-[13px]">{c.model}</span> <span className="font-medium">{c.name}</span>{c.category && <span className="ml-2 text-black/50">{c.category}</span>}
                        <div className="mt-0.5 text-[12px] text-black/50">{[c.priceRange && `价格 ${c.priceRange.value}`, c.moq && `MOQ ${c.moq.value}`, c.leadTime && `交期 ${c.leadTime.value}`, c.certs && `认证 ${c.certs.value.join(", ")}`].filter(Boolean).join(" · ") || "缺少价格 / MOQ / 交期"} · {Object.keys(c.specs).length} 个参数 · 来源 {c.fileId ? fileName.get(c.fileId) ?? "已删除的文件" : "手工录入"}</div>
                      </div>
                      <form action={setApproved}><input type="hidden" name="cardId" value={c.id} /><input type="hidden" name="approved" value={c.approved ? "0" : "1"} /><button type="submit" className={`pill ${c.approved ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>{c.approved ? "已审核" : "待审核 · 点击通过"}</button></form>
                    </summary>
                    <form action={updateCard} className="space-y-4 border-t border-black/[.06] px-5 py-4">
                      <input type="hidden" name="cardId" value={c.id} />
                      <div className="grid gap-4 sm:grid-cols-3">
                        <Field label="型号"><input name="model" className="input" defaultValue={c.model} /></Field>
                        <Field label="名称"><input name="name" className="input" defaultValue={c.name} /></Field>
                        <Field label="类别"><input name="category" className="input" defaultValue={c.category ?? ""} /></Field>
                      </div>
                      <Field label="一句话描述"><input name="description" className="input" defaultValue={c.description ?? ""} /></Field>
                      <div className="grid gap-4 sm:grid-cols-4">
                        {(["priceRange", "moq", "leadTime", "packing"] as const).map((k) => (
                          <Field key={k} label={<>{{ priceRange: "价格", moq: "MOQ", leadTime: "交期", packing: "包装" }[k]} <Src s={c[k]?.source} /></>}><input name={k} className="input" defaultValue={c[k]?.value ?? ""} /></Field>
                        ))}
                      </div>
                      <Field label={<>认证（逗号分隔）<Src s={c.certs?.source} /></>}><input name="certs" className="input" defaultValue={c.certs?.value.join(", ") ?? ""} /></Field>
                      <div>
                        <div className="label mb-2">参数</div>
                        <div className="grid gap-2 sm:grid-cols-2">
                          {[...Object.entries(c.specs), ["", { value: "" }] as const].slice(0, 20).map(([k, v], i) => (
                            <div key={i} className="flex items-center gap-2 text-[13px]">
                              <input name={`spec_key_${i}`} defaultValue={k} placeholder="参数名" className="input !w-[40%]" />
                              <input name={`spec_val_${i}`} defaultValue={v.value} placeholder="值" className="input" />
                              <Src s={(v as { source?: { fileId: string; page?: number; quote?: string; fileName?: string } }).source} />
                            </div>
                          ))}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" name="approved" defaultChecked={c.approved} /> 已审核，agent 可以引用</label>
                        <div className="flex gap-2">
                          <button className="btn-primary h-8" type="submit">保存</button>
                          <button className="btn-ghost h-8" type="submit" formAction={deleteCard}>删除卡片</button>
                        </div>
                      </div>
                    </form>
                  </details>
                </li>
              ))}
            </ul>
          )}
          <form action={createCard} className="card space-y-4">
            <div className="label">手工录入一张卡片</div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="型号"><input name="model" required className="input" /></Field>
              <Field label="名称"><input name="name" className="input" /></Field>
              <Field label="类别"><input name="category" className="input" /></Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-4">
              <Field label="价格"><input name="priceRange" className="input" placeholder="USD 1,180 FOB Ningbo" /></Field>
              <Field label="MOQ"><input name="moq" className="input" /></Field>
              <Field label="交期"><input name="leadTime" className="input" /></Field>
              <Field label="认证"><input name="certs" className="input" placeholder="CE, ISO 9001" /></Field>
            </div>
            <Field label="描述"><input name="description" className="input" /></Field>
            <button className="btn-ghost" type="submit">添加（默认已审核）</button>
          </form>
        </div>
      )}

      {tab === "glossary" && (
        <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
          <section className="card p-0">
            {terms.length === 0 ? <div className="p-6"><Empty title="术语表为空">把品牌名、型号、材料名固定下来，所有语言版本都会保持一致。留空的语言表示原样保留。</Empty></div> : (
              <table className="w-full text-[13px]">
                <thead><tr className="label text-left"><th className="px-5 py-3 font-normal">术语</th><th className="px-5 py-3 font-normal">固定译法</th><th className="px-5 py-3 font-normal"></th></tr></thead>
                <tbody>{terms.map((t) => (
                  <tr key={t.id} className="border-t border-black/[.06]"><td className="px-5 py-2 font-medium">{t.term}</td><td className="px-5 py-2 text-black/60">{Object.entries(t.translations).map(([l, v]) => `${l}: ${v}`).join(" · ") || "各语言原样保留"}{t.note && <span className="ml-2 text-black/40">{t.note}</span>}</td><td className="px-5 py-2 text-right"><form action={removeTerm}><input type="hidden" name="termId" value={t.id} /><button className="btn-ghost h-7" type="submit">删除</button></form></td></tr>
                ))}</tbody>
              </table>
            )}
          </section>
          <form action={addTerm} className="card space-y-4">
            <div className="label">添加术语</div>
            <Field label="术语（原文）"><input name="term" required className="input" placeholder="K-Series / E1 板材 / Kaiyue" /></Field>
            <div className="grid grid-cols-2 gap-3">
              {LANGS.filter((l) => l.code !== "zh-CN").map((l) => <Field key={l.code} label={l.label}><input name={`t_${l.code}`} className="input" placeholder="留空 = 原样保留" /></Field>)}
            </div>
            <Field label="备注"><input name="note" className="input" /></Field>
            <button className="btn-primary" type="submit">保存</button>
          </form>
        </div>
      )}
      <p className="mt-8 text-[12px] text-black/40">下一步：<Link href="/decks/new" className="underline">用已审核的卡片生成一份方案 →</Link></p>
    </>
  );
}

function Src({ s }: { s?: { fileId: string; page?: number; quote?: string; fileName?: string } | null }) {
  if (!s) return null;
  const label = `${s.fileName ?? "来源"}${s.page ? ` p.${s.page}` : ""}`;
  const href = s.fileId ? `/api/files/${s.fileId}${s.page ? `#page=${s.page}` : ""}` : undefined;
  const el = <span className="ml-1 inline-block rounded border border-black/15 px-1 font-mono text-[10px] normal-case text-black/50" title={s.quote ?? label}>{label}</span>;
  return href ? <a href={href} target="_blank" rel="noopener">{el}</a> : el;
}
