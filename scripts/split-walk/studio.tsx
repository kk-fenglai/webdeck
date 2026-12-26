// Temporary: the real SlidesStudio over a deck the walk puts in the page.
import { createRoot } from "react-dom/client";
import { I18nProvider } from "@/components/i18n";
import { SlidesStudio, type StudioProps } from "@/components/slides-studio";
import { themeCss } from "../../packages/deck/src/theme-css";
import { DEFAULT_DOC_DEFAULTS } from "@/lib/slides/permissions-core";

const { md, theme, lang, level = "manage" } = (window as unknown as { DECK: { md: string; theme: string; lang: "zh" | "en"; level?: string } }).DECK;
const props = {
  deck: { id: "d", space: "s", title: "HX", theme, lang: lang === "zh" ? "zh-CN" : "en", period: "", departmentId: null, department: "", owner: "Ann Lin", submitted: false, customerName: "", customerCountry: "" },
  markdown: md, mark: "0", changedAt: "2026-01-01T00:00:00.000Z", themeCss: themeCss(theme), data: { values: {}, charts: {} }, messages: [], files: {}, internal: {}, people: {}, me: "ann",
  access: { level, docDefaults: DEFAULT_DOC_DEFAULTS, space: null }, watermark: null, brand: {}, versions: [], liveVersion: null, currentVersion: null, publication: null, lock: { state: "free", versionId: null }, slots: null,
} as unknown as StudioProps;
createRoot(document.getElementById("root")!).render(<I18nProvider lang={lang} timeZone="UTC"><SlidesStudio {...props} /></I18nProvider>);
