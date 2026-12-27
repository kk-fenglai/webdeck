// The real SlidesStudio over a made-up deck of four slides. `window.answer()` is the page read from the server again.
import { createRoot } from "react-dom/client";
import { I18nProvider } from "@/components/i18n";
import { SlidesStudio, type StudioProps } from "@/components/slides-studio";
import { themeCss } from "../../packages/deck/src/theme-css";
import { DEFAULT_DOC_DEFAULTS } from "@/lib/slides/permissions-core";
import { DECK } from "./deck";

const data = { values: { q1: { key: "q1", label: "报价有效天数", value: 45, unit: "天" } }, charts: {} };
window.server = { text: DECK, at: Date.parse("2026-01-01"), mark: "m0", data, saves: [], wait: 40 } as unknown as Window["server"];
const root = createRoot(document.getElementById("root")!);
window.answer = (more = {}) => {
  const s = window.server;
  const props = {
    deck: { id: "d", space: "s", title: "方案", theme: "vellum", lang: "zh-CN", period: "", departmentId: null, department: "", owner: "Ann Lin", submitted: false, customerName: "", customerCountry: "" },
    markdown: s.text, mark: s.mark, changedAt: new Date(s.at).toISOString(), themeCss: themeCss("vellum"), data: s.data, messages: [...[]], files: {}, internal: {}, people: {}, me: "ann",
    access: { level: "manage", docDefaults: DEFAULT_DOC_DEFAULTS, space: null }, watermark: null, brand: {}, versions: [{ id: "v1", version: 1, note: "First draft", at: "2026-01-01T00:00:00.000Z", published: false }], liveVersion: null, currentVersion: null, publication: null, lock: { state: window.held ? "held" : "free", ...(window.held ? { name: "Bo", elapsedMs: 1000 } : {}), versionId: null, changedAt: new Date(s.at).toISOString() }, slots: null, ...more,
  } as unknown as StudioProps;
  root.render(<I18nProvider lang="zh" timeZone="UTC"><SlidesStudio {...props} /></I18nProvider>);
};
window.answer();
