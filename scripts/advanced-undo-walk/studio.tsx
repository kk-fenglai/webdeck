// Temporary: the real SlidesStudio over a made-up deck of three slides.
import { createRoot } from "react-dom/client";
import { I18nProvider } from "@/components/i18n";
import { SlidesStudio, type StudioProps } from "@/components/slides-studio";
import { themeCss } from "../../packages/deck/src/theme-css";
import { DEFAULT_DOC_DEFAULTS } from "@/lib/slides/permissions-core";
import { DECK } from "./deck";

const props = {
  deck: { id: "d", space: "s", title: "Kitchens", theme: "vellum", lang: "en", period: "", departmentId: null, department: "", owner: "Ann Lin", submitted: false, customerName: "", customerCountry: "" },
  markdown: new URLSearchParams(location.search).has("empty") ? "" : DECK, mark: "0", changedAt: "2026-01-01T00:00:00.000Z", themeCss: themeCss("vellum"), data: { values: {}, charts: {} }, messages: [], files: {}, internal: {}, people: {}, me: "ann",
  access: { level: "manage", docDefaults: DEFAULT_DOC_DEFAULTS, space: null }, watermark: null, brand: {}, versions: [{ id: "v1", version: 1, note: "First draft", at: "2026-01-01T00:00:00.000Z", published: false }], liveVersion: null, currentVersion: null, publication: null, lock: { state: "free", versionId: null }, slots: null,
} as unknown as StudioProps;
const root = createRoot(document.getElementById("root")!);
const draw = (more: object) => root.render(<I18nProvider lang={new URLSearchParams(location.search).get("lang") === "zh" ? "zh" : "en"} timeZone="UTC"><SlidesStudio {...props} {...more} /></I18nProvider>);
draw({});
/** The page as the server answers it later. */
addEventListener("answered", (e) => draw((e as CustomEvent).detail));
