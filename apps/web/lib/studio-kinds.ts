export type StudioKind = "slides" | "page";
export type PanelKey = "ai" | "data" | "text" | "analytics" | "answers";
export type DialogKey = "publish" | "share" | "languages" | "versions" | "theme" | "info";
type MoreKey = DialogKey | "download" | "pdf" | "delete";

/** What differs between the studios (spec §6.4). Labels are Chinese source strings for t(). */
export const STUDIO_KINDS: Record<StudioKind, { panels: { key: PanelKey; label: string }[]; more: { key: MoreKey; label: string }[]; primary: string }> = {
  slides: {
    panels: [{ key: "ai", label: "AI" }, { key: "data", label: "数据" }, { key: "text", label: "高级@panel" }, { key: "analytics", label: "谁看了" }],
    more: [
      { key: "languages", label: "多语言" },
      { key: "versions", label: "版本" },
      { key: "download", label: "下载" },
      { key: "pdf", label: "导出 PDF" },
      { key: "theme", label: "换个风格" },
      { key: "info", label: "幻灯片信息" },
      { key: "delete", label: "删除" },
    ],
    primary: "发布",
  },
  page: {
    panels: [{ key: "ai", label: "AI" }, { key: "analytics", label: "谁看了" }, { key: "answers", label: "回答" }],
    more: [
      { key: "versions", label: "版本" },
      { key: "info", label: "页面信息" },
      { key: "delete", label: "删除" },
    ],
    primary: "发布",
  },
};

/** What the button that opens the publish window is called: with a live link, by whether readers have the old version. */
export const publishButton = (kind: StudioKind, link: { outdated: boolean } | null): string =>
  !link ? STUDIO_KINDS[kind].primary : link.outdated ? "发布更新" : "发布设置";

const DIALOGS: Record<StudioKind, DialogKey[]> = {
  slides: ["publish", "share", "languages", "versions", "theme", "info"],
  page: ["publish", "share", "versions", "info"],
};

// Old ?tab= values (links in reminder emails, server action redirects) that now open a dialog.
const TAB_DIALOG: Record<string, DialogKey> = {
  publish: "publish", share: "share", languages: "languages", versions: "versions", theme: "theme", settings: "info", info: "info",
};

/** What an address says once: how something ended. */
const ONCE = ["published", "restored", "done", "untranslated", "error"];
const opened = (kind: StudioKind, tab: string | null): DialogKey | null => {
  const dialog = TAB_DIALOG[tab ?? ""];
  return dialog && DIALOGS[kind].includes(dialog) ? dialog : null;
};

/**
 * The studio's query without what it said once and, when its window was `closed`, without what opened that. Null when it
 * has nothing of it. Everything else in it stays.
 */
export function withoutAsked(kind: StudioKind, search: string, closed: boolean): string | null {
  const query = new URLSearchParams(search);
  const over = [...ONCE, ...(closed ? ["pick", ...(opened(kind, query.get("tab")) ? ["tab"] : [])] : [])].filter((name) => query.has(name));
  if (!over.length) return null;
  for (const name of over) query.delete(name);
  return query.toString();
}

/** Maps the studio URL's query (old ?tab= values included) to the open panel, dialog and a one-off notice. */
export function resolveStudioQuery(kind: StudioKind, sp: Record<string, string | undefined>): {
  panel: PanelKey;
  dialog: DialogKey | null;
  notice: { key: string; vars?: Record<string, string> } | null;
} {
  const tab = sp.tab ?? "";
  const panel = STUDIO_KINDS[kind].panels.find((p) => p.key === tab)?.key ?? "ai";
  const dialog = opened(kind, sp.pick !== undefined ? "theme" : tab);
  const notice = sp.published === "1" ? { key: "已发布" }
    : sp.restored ? { key: "已回退到第 {n} 版", vars: { n: sp.restored } }
    : null;
  return { panel, dialog, notice };
}
