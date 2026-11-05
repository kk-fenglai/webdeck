"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { buildDeck } from "@webdeck/deck";
import { useT } from "@/components/i18n";

export function CopyButton({ text, label = "复制", className = "btn-ghost" }: { text: string; label?: string; className?: string }) {
  const [ok, setOk] = useState(false);
  const t = useT();
  return (
    <button type="button" className={className} onClick={async () => { try { await navigator.clipboard.writeText(text); setOk(true); setTimeout(() => setOk(false), 1500); } catch {} }}>
      {ok ? t("已复制") : t(label)}
    </button>
  );
}

export function ConfirmButton({ children, confirm, className = "btn-danger", ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { confirm: string }) {
  return (
    <button {...rest} className={className} onClick={(e) => { if (!window.confirm(confirm)) e.preventDefault(); }}>
      {children}
    </button>
  );
}

/** Markdown editor with live single-file preview rendered in the browser (same builder the server uses). */
export function DeckEditor({
  initial, title, lang, theme, brand, save, revise,
}: {
  initial: string; title: string; lang: string; theme: string; brand: { primary?: string; secondary?: string };
  save: (markdown: string) => Promise<{ ok: boolean; version?: number; error?: string }>;
  revise?: (markdown: string, slideIndex: number, instruction: string) => Promise<{ ok: boolean; markdown?: string; error?: string }>;
}) {
  const t = useT();
  const [slideNo, setSlideNo] = useState(1);
  const [instruction, setInstruction] = useState("");
  const [revising, setRevising] = useState(false);
  const [reviseMsg, setReviseMsg] = useState<string | null>(null);
  const [md, setMd] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [mode, setMode] = useState<"read" | "present">("read");
  const iframe = useRef<HTMLIFrameElement>(null);

  const built = useMemo(() => {
    try { return buildDeck(md, { meta: { title, lang, theme: theme as "vault" }, brand }); }
    catch (e) { return { html: `<pre>${(e as Error).message}</pre>`, slides: 0, meta: {}, slideTitles: [] }; }
  }, [md, title, lang, theme, brand]);

  // debounce the srcdoc swap so typing stays smooth
  const [doc, setDoc] = useState(built.html);
  useEffect(() => { const t = setTimeout(() => setDoc(built.html), 250); return () => clearTimeout(t); }, [built.html]);
  const src = useMemo(() => doc.replace("<body>", `<body>` ).replace("</head>", `<base target="_blank"></head>`), [doc]);

  const dirty = md !== saved;
  const doSave = () => start(async () => {
    const r = await save(md);
    if (r.ok) { setSaved(md); setMsg(t("已保存为第 {n} 版", { n: r.version ?? "" })); setTimeout(() => setMsg(null), 2500); }
    else setMsg(r.error ?? t("保存失败"));
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key === "s") { e.preventDefault(); if (dirty) doSave(); } };
    window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey);
  });
  useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent) => { if (dirty) { e.preventDefault(); } };
    window.addEventListener("beforeunload", onLeave); return () => window.removeEventListener("beforeunload", onLeave);
  }, [dirty]);

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <div className="card flex min-h-[70vh] flex-col p-0">
        <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-2">
          <span className="label">Markdown · {t("{n} 页", { n: built.slides })}</span>
          <div className="flex items-center gap-2">
            {msg && <span className="text-[12px] text-ash">{msg}</span>}
            <button type="button" className="btn-primary h-8" disabled={!dirty || pending} onClick={doSave}>{t(pending ? "保存中…" : dirty ? "保存新版本" : "已保存")}</button>
          </div>
        </div>
        <textarea value={md} onChange={(e) => setMd(e.target.value)} spellCheck={false}
          className="min-h-[60vh] flex-1 resize-none bg-transparent p-4 font-mono text-[13px] leading-[1.6] outline-none" />
        {revise && (
          <form className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2" onSubmit={async (e) => {
            e.preventDefault(); if (!instruction.trim()) return; setRevising(true); setReviseMsg(null);
            const r = await revise(md, slideNo, instruction.trim());
            setRevising(false);
            if (r.ok && r.markdown) { setMd(r.markdown); setInstruction(""); setReviseMsg(t("第 {n} 页已改好，确认后保存", { n: slideNo })); setTimeout(() => setReviseMsg(null), 4000); }
            else setReviseMsg(r.error ?? t("改写失败"));
          }}>
            <span className="label">{t("对 agent 说")}</span>
            <select value={slideNo} onChange={(e) => setSlideNo(+e.target.value)} className="input !w-auto !py-1 text-[12px]">
              {built.slideTitles.map((t, i) => <option key={i} value={i + 1}>{i + 1}. {t.slice(0, 18)}</option>)}
            </select>
            <input value={instruction} onChange={(e) => setInstruction(e.target.value)} placeholder={t("把这页改成对比表 / 强调 E0 板材 / 更简短")} className="input min-w-[200px] flex-1 !py-1 text-[13px]" />
            <button type="submit" className="btn-ghost h-8" disabled={revising || !instruction.trim()}>{t(revising ? "改写中…" : "改这一页")}</button>
            {reviseMsg && <span className="w-full text-[12px] text-ash">{reviseMsg}</span>}
          </form>
        )}
        <div className="border-t border-line px-4 py-2 text-[12px] text-ash">
          <code>---</code> {t("分页")} · <code>&lt;!-- .class: cover --&gt;</code> {t("封面")} · <code>[[待补充: E0 认证]]</code> {t("高亮占位")} · <code>{"{{src: 目录.pdf p.12}}"}</code> {t("来源标签")} · <code>???</code> {t("之后是备注")} · ⌘S {t("保存")}
        </div>
      </div>
      <div className="card flex min-h-[70vh] flex-col p-0">
        <div className="flex items-center justify-between border-b border-line px-4 py-2">
          <span className="label">{t("预览")}</span>
          <div className="lang" role="group" aria-label={t("预览模式")}>
            <button type="button" aria-pressed={mode === "read"} onClick={() => setMode("read")}>{t("手机 · 文章")}</button>
            <button type="button" aria-pressed={mode === "present"} onClick={() => setMode("present")}>{t("电脑 · 放映")}</button>
          </div>
        </div>
        <div className="flex flex-1 items-stretch justify-center bg-linen p-4">
          {mode === "read" ? (
            <iframe ref={iframe} title="preview" srcDoc={src.replace("</head>", '<script>history.replaceState=function(){};</script></head>')} className="h-[70vh] w-[390px] max-w-full rounded-[18px] border border-line bg-card shadow-xl" />
          ) : (
            <iframe ref={iframe} title="preview" srcDoc={src.replace("<main", '<script>location.hash="";</script><main').replace("</head>", '<script>history.replaceState=function(){};</script></head>')} className="aspect-video w-full self-center rounded-[6px] border border-line bg-card shadow-xl" />
          )}
        </div>
      </div>
    </div>
  );
}
