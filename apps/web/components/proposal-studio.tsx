"use client";
import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Save, Send, Share2, Trash2 } from "lucide-react";
import { buildDeck } from "@webdeck/deck";
import { useT } from "@/components/i18n";
import { StudioShell } from "@/components/studio/studio-shell";
import { Canvas, type PreviewMode } from "@/components/studio/canvas";
import { Dialog } from "@/components/studio/dialog";
import { MoreMenu } from "@/components/studio/more-menu";
import { PanelComposer } from "@/components/studio/panel-composer";
import { STUDIO_KINDS, resolveStudioQuery, type DialogKey, type PanelKey } from "@/lib/studio-kinds";
import { assembleMarkdown, removeSlide, reportSlides } from "@/lib/reports/turn";
import { langLabel } from "@/lib/langs";

export type ProposalStudioProps = {
  deck: { id: string; title: string; theme: string; lang: string; customerName: string | null; customerCountry: string | null; onlineVersion: number | null; latestVersion: number };
  markdown: string;
  brand: { primary?: string; secondary?: string };
  canRevise: boolean;
  /** The deck's rep or an org admin; everyone else in the org may look but not change it (ownDeck still decides). */
  canEdit: boolean;
  save: (md: string) => Promise<{ ok: boolean; version?: number; error?: string }>;
  revise: (md: string, slideIndex: number, instruction: string) => Promise<{ ok: boolean; markdown?: string; error?: string }>;
  /** The page URL's query; old ?tab= values open the matching panel or dialog. */
  query: Record<string, string | undefined>;
  /** Server-rendered panels; `publishLabel` arrives translated. `theme` is null until the URL asks for it (?tab=theme or ?pick=). */
  slots: { publish: ReactNode; analytics: ReactNode; languages: ReactNode; versions: ReactNode; theme: ReactNode | null; info: ReactNode; publishLabel: string };
  styleWarning: string[] | null;
  generated: boolean;
  /** ?error=forbidden: the viewer is not the deck's rep or an admin. */
  forbidden?: boolean;
};

type Message = { id: number; role: "user" | "assistant"; text: string; error?: boolean };

/** The proposal studio: pages on the left, the live slide in the middle, AI / slide text / buyer analytics on the right. */
export function ProposalStudio({ deck, markdown, brand, canRevise, canEdit, save, revise, query, slots, styleWarning, generated, forbidden = false }: ProposalStudioProps) {
  const t = useT();
  const router = useRouter();
  const kind = STUDIO_KINDS.proposal;
  const [md, setMd] = useState(markdown);
  const [saved, setSaved] = useState(markdown);
  const [base, setBase] = useState(markdown);
  const [selected, setSelected] = useState<number | null>(null);
  const [panel, setPanel] = useState<PanelKey>(() => resolveStudioQuery("proposal", query).panel);
  const [dialog, setDialog] = useState<DialogKey | null>(() => resolveStudioQuery("proposal", query).dialog);
  const queryKey = JSON.stringify(query);
  const [seenQuery, setSeenQuery] = useState(queryKey);
  const [notice] = useState(() => resolveStudioQuery("proposal", query).notice);
  const [mode, setMode] = useState<PreviewMode>("web");
  const [draft, setDraft] = useState<{ index: number; text: string } | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState("");
  const [revising, setRevising] = useState(false);
  const [status, setStatus] = useState<{ text: string; warn: boolean } | null>(null);
  const [saving, startSave] = useTransition();
  // Earlier and undone states of the Markdown; edits made within a second of each other are one step.
  const history = useRef({ past: [] as string[], future: [] as string[], at: 0 });
  const analyticsRef = useRef<HTMLDivElement>(null);

  // A server action (restore, theme change) refreshed the page: take the new Markdown unless there are unsaved edits.
  if (markdown !== base) {
    setBase(markdown);
    setSaved(markdown);
    if (md === saved) { setMd(markdown); setDraft(null); }
  }
  // Dialog forms redirect back with a new ?tab=…; follow it (e.g. "collapse" links close the dialog).
  if (queryKey !== seenQuery) {
    setSeenQuery(queryKey);
    setDialog(resolveStudioQuery("proposal", query).dialog);
  }

  const build = useMemo(() => {
    try { return { ...buildDeck(md, { meta: { title: deck.title, lang: deck.lang, theme: deck.theme }, brand, editable: canEdit }), md }; }
    catch (e) { return { html: `<pre>${(e as Error).message}</pre>`, slides: 0, slideTitles: [] as string[], md }; }
  }, [md, deck.title, deck.lang, deck.theme, brand, canEdit]);

  // debounce the srcdoc swap so typing stays smooth; the page and the Markdown it was built from travel together
  const [shown, setShown] = useState({ html: build.html, md: build.md });
  useEffect(() => { const timer = setTimeout(() => setShown({ html: build.html, md: build.md }), 250); return () => clearTimeout(timer); }, [build.html, build.md]);

  const slides = useMemo(() => reportSlides(md), [md]);
  const current = selected !== null && selected < build.slides ? selected : null;
  const target = current ?? 0;
  const dirty = md !== saved;

  const edit = (next: string) => {
    if (next === md) return;
    const h = history.current;
    const now = Date.now();
    if (now - h.at > 1000) h.past.push(md);
    h.at = now;
    h.future = [];
    setMd(next);
  };
  const step = (from: "past" | "future") => {
    const h = history.current;
    const next = h[from].pop();
    if (next === undefined) return;
    h[from === "past" ? "future" : "past"].push(md);
    h.at = 0;
    setMd(next);
    setDraft(null);
  };

  const doSave = () => startSave(async () => {
    const snapshot = md;
    const r = await save(snapshot);
    if (r.ok) { setSaved(snapshot); setStatus({ text: t("已保存为第 {n} 版", { n: r.version ?? "" }), warn: false }); setTimeout(() => setStatus(null), 2500); }
    else setStatus({ text: r.error ?? t("保存失败"), warn: true });
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (key === "s") { e.preventDefault(); if (dirty && !saving) doSave(); }
      // text fields keep their own undo
      else if ((key === "z" || key === "y") && canEdit && !(e.target as Element).closest?.("input,textarea,[contenteditable]")) { e.preventDefault(); step(key === "y" || e.shiftKey ? "future" : "past"); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault(); };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, [dirty]);

  useEffect(() => {
    if (dialog !== "share") return;
    const frame = requestAnimationFrame(() => document.getElementById("deck-share")?.scrollIntoView({ block: "start" }));
    return () => cancelAnimationFrame(frame);
  }, [dialog]);

  // The analytics panel is server-rendered; mark the selected page's dwell row in it.
  useEffect(() => {
    const root = analyticsRef.current;
    if (!root || panel !== "analytics") return;
    root.querySelectorAll("[data-slide]").forEach((el) => el.removeAttribute("aria-current"));
    if (current === null) return;
    const row = root.querySelector(`[data-slide="${current + 1}"]`);
    row?.setAttribute("aria-current", "true");
    row?.scrollIntoView({ block: "nearest" });
  }, [current, panel]);

  async function sendRevise() {
    const instruction = text.trim();
    if (!canEdit || !canRevise || revising || !instruction) return;
    const page = target + 1;
    setMessages((ms) => [...ms, { id: Date.now(), role: "user", text: instruction }]);
    setText("");
    setRevising(true);
    try {
      const r = await revise(md, page, instruction);
      if (r.ok && r.markdown) {
        edit(r.markdown);
        setDraft(null);
        setMessages((ms) => [...ms, { id: Date.now(), role: "assistant", text: t("第 {n} 页已改好，确认后保存", { n: page }) }]);
      } else {
        setMessages((ms) => [...ms, { id: Date.now(), role: "assistant", text: r.error ? t(r.error) : t("改写失败"), error: true }]);
      }
    } catch {
      setMessages((ms) => [...ms, { id: Date.now(), role: "assistant", text: t("改写失败"), error: true }]);
    } finally {
      setRevising(false);
    }
  }

  const slideText = draft && draft.index === target ? draft.text : slides[target] ?? "";
  const editSlide = (value: string) => {
    setDraft({ index: target, text: value });
    // an emptied page stays as it was until there is text again: assembleMarkdown never writes an empty page
    if (!value.trim() || target >= slides.length) return;
    edit(assembleMarkdown(md, [value], target));
  };
  const deleteSlide = () => {
    if (slides.length < 2 || !confirm(t("删除第 {n} 页？保存新版本后生效。", { n: target + 1 }))) return;
    edit(removeSlide(md, target));
    setDraft(null);
    setSelected(target > 0 ? target - 1 : 0);
  };

  const label = (key: string) => t(kind.more.find((m) => m.key === key)?.label ?? key);
  const moreItems = [
    { key: "share", label: t("分享"), narrow: true, onSelect: () => setDialog("share") },
    { key: "languages", label: label("languages"), onSelect: () => setDialog("languages") },
    { key: "versions", label: label("versions"), onSelect: () => setDialog("versions") },
    // the theme previews build three whole decks, so the server renders them only once asked
    ...(canEdit ? [{ key: "theme", label: label("theme"), onSelect: () => { setDialog("theme"); if (!slots.theme) router.replace(`/decks/${deck.id}?tab=theme`, { scroll: false }); } }] : []),
    { key: "pdf", label: label("pdf"), href: `/api/decks/${deck.id}/pdf` },
    { key: "info", label: label("info"), onSelect: () => setDialog("info") },
  ];

  const actions = (
    <>
      {canEdit && dirty && (
        <button type="button" onClick={doSave} disabled={saving} aria-label={t(saving ? "保存中…" : "保存新版本")} className="btn-ghost h-9 gap-1.5 px-3">
          <Save size={16} /><span className="hidden sm:inline">{t(saving ? "保存中…" : "保存新版本")}</span>
        </button>
      )}
      <MoreMenu items={moreItems} />
      <button type="button" onClick={() => setDialog("share")} className="btn-ghost h-9 gap-1.5 px-3 max-sm:hidden"><Share2 size={16} />{t("分享")}</button>
      {canEdit && (
        <button type="button" onClick={() => setDialog("publish")} aria-label={slots.publishLabel} className="btn-primary h-9 gap-1.5 px-3">
          <Send size={16} /><span className="hidden sm:inline">{slots.publishLabel}</span>
        </button>
      )}
    </>
  );

  const aiBody = (
    <div className="flex flex-col gap-3 px-4 pb-4 pt-1 text-sm">
      {messages.length === 0 && <p className="text-muted">{t(!canEdit ? "只有方案的业务员或管理员可以修改这份方案。" : canRevise ? "选中一页，说一句话让 AI 改这一页。" : "未配置 AI")}</p>}
      {messages.map((m) => m.role === "user" ? (
        <div key={m.id} className="max-w-[85%] self-end whitespace-pre-wrap break-words rounded-[18px] bg-surface px-3 py-2">{m.text}</div>
      ) : (
        <div key={m.id} className={`break-words ${m.error ? "font-semibold" : ""}`}>{m.text}</div>
      ))}
      {revising && <div className="text-muted">{t("改写中…")}</div>}
    </div>
  );

  const textBody = slides.length === 0 ? (
    <p className="px-4 pt-1 text-sm text-muted">{t("还没有页面")}</p>
  ) : (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 px-4 pb-2">
        <span className="text-xs text-muted">{t("第 {n} 页", { n: target + 1 })}</span>
        {canEdit && <button type="button" onClick={deleteSlide} disabled={slides.length < 2} title={slides.length < 2 ? t("至少保留一页") : undefined}
          className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-xs text-muted hover:bg-hover disabled:opacity-45">
          <Trash2 size={14} />{t("删除此页")}
        </button>}
      </div>
      <textarea value={slideText} onChange={(e) => editSlide(e.target.value)} readOnly={!canEdit} spellCheck={false} aria-label={t("第 {n} 页", { n: target + 1 })}
        className="min-h-[240px] flex-1 resize-none border-y border-line bg-background px-4 py-3 text-sm leading-[1.6] tabular-nums outline-none" />
      <p className="shrink-0 px-4 py-3 text-xs leading-5 text-muted">
        <span className="text-text">---</span> {t("分页")} · <span className="text-text">&lt;!-- .class: cover --&gt;</span> {t("封面")} · <span className="text-text">[[待补充: E0 认证]]</span> {t("高亮占位")} · <span className="text-text">{"{{src: 目录.pdf p.12}}"}</span> {t("来源标签")} · <span className="text-text">???</span> {t("之后是备注")} · ⌘S {t("保存")}
      </p>
    </div>
  );

  const panels = [
    { key: "ai" as const, label: t(kind.panels[0].label), body: aiBody },
    { key: "text" as const, label: t(kind.panels[1].label), body: textBody },
    { key: "analytics" as const, label: t(kind.panels[2].label), body: <div ref={analyticsRef} className="px-4 pb-4 pt-1">{slots.analytics}</div> },
  ];

  const composer = canEdit && (
    <PanelComposer value={text} onChange={setText} onSubmit={() => void sendRevise()} disabled={!canRevise} busy={revising}
      placeholder={t(canRevise ? "说一句话让 AI 改" : "未配置 AI")}
      selectedLabel={build.slides ? t("正在改 第 {n} 页", { n: target + 1 }) : null} onClearSelected={current !== null ? () => setSelected(null) : undefined} />
  );

  const notes = [
    notice && !dialog && <p key="notice" role="status" className="note bg-background">{t(notice.key, notice.vars)}</p>,
    forbidden && <p key="forbidden" className="note-warn bg-background">{t("只有方案的业务员或管理员可以修改这份方案。")}</p>,
    generated && <p key="generated" className="note bg-background">{t("已根据知识库生成初稿。标着「待补充」的是知识库里没有的事实，发出前请逐页检查；也可以选中一页对 agent 说一句话让它改。")}</p>,
    styleWarning?.length ? <p key="style" className="note-warn bg-background">{t("这些措辞读起来像 AI 写的，建议换成具体事实：{words}", { words: styleWarning.join("、") })}</p> : null,
    status && <p key="status" role="status" className={`${status.warn ? "note-warn" : "note"} bg-background`}>{status.text}</p>,
  ].filter(Boolean);

  const online = deck.onlineVersion === null ? t("未发布")
    : t("线上第 {n} 版", { n: deck.onlineVersion }) + (deck.latestVersion > deck.onlineVersion ? ` · ${t("当前第 {n} 版", { n: deck.latestVersion })}` : "");

  return (
    <>
      <StudioShell
        back={{ href: "/home", label: t("工程") }}
        title={deck.title}
        subtitle={[deck.customerName || t("未填写客户"), langLabel(deck.lang), online].join(" · ")}
        actions={actions}
        pages={build.slideTitles}
        current={current}
        onSelect={setSelected}
        canvas={
          <div className="flex h-full min-h-0 flex-col">
            {notes.length > 0 && <div className="flex shrink-0 flex-col gap-2 px-4 pt-3">{notes}</div>}
            <div className="relative min-h-0 flex-1">
              <Canvas html={shown.html} mode={mode} onMode={setMode} current={current} onSelect={setSelected}
                edit={canEdit ? { source: shown.md, onSource: (next) => { edit(next); setDraft(null); }, locked: revising, undo: () => step("past"), redo: () => step("future"), save: () => { if (dirty && !saving) doSave(); } } : undefined}
                empty={build.slides ? undefined : <p className="self-center text-base text-muted">{t("还没有页面")}</p>} />
            </div>
          </div>
        }
        panels={panels}
        panel={panel}
        onPanel={setPanel}
        composer={composer || undefined}
      />

      <Dialog open={dialog === "publish" || dialog === "share"} onClose={() => setDialog(null)} title={t("发布与分享")}>{slots.publish}</Dialog>
      <Dialog open={dialog === "languages"} onClose={() => setDialog(null)} title={label("languages")}>{slots.languages}</Dialog>
      <Dialog open={dialog === "versions"} onClose={() => setDialog(null)} title={label("versions")}>{slots.versions}</Dialog>
      <Dialog open={dialog === "theme"} onClose={() => setDialog(null)} title={label("theme")}>{slots.theme ?? <p className="px-5 py-4 text-sm text-muted">{t("加载中…")}</p>}</Dialog>
      <Dialog open={dialog === "info"} onClose={() => setDialog(null)} title={label("info")}>{slots.info}</Dialog>
    </>
  );
}
