// What a public link may show of a page stored in deck_versions or publication_langs. Pages stored by earlier versions
// hold what only the company should see, and they are cleaned when they are served, not in the database.
import { langAttrs } from "@webdeck/deck";

/** Written by the builder in <head>, where the text around it is escaped: only the builder's own block can match there. */
const PUBLISH_DATA = /<script type="application\/json" id="webdeck-data">[^<]*<\/script>\n?/;
const CHART = /<figure class="wd-chart" data-key="[^"]*"(?: data-phone)?>[\s\S]*?<\/figure>/g;
const CHART_SOURCE = / ?<span class="wd-src" title="[^"]*">[^<]*<\/span>/g;

/** What started the numbers counting up from 0, the same line in every runtime that did. Text quoting it has its quotes escaped. */
const COUNT_UP = '    if (!calm()) each(s.querySelectorAll(".wd-v"), count);\n';

const splitHead = (html: string) => {
  const end = Math.max(0, html.indexOf("</head>"));
  return [html.slice(0, end), html.slice(end)] as const;
};

/** Whether a publish made this slides page: a version saved while editing has no publish data. */
export const wasPublished = (html: string) => PUBLISH_DATA.test(splitHead(html)[0]);

/** The slides page saying it is in `lang`: the runtime takes its buttons' words from there. */
export const inLang = (html: string, lang: string) => html.replace(/<html lang="[^"]*"(?: dir="rtl")?/, () => `<html ${langAttrs(lang)}`);

/**
 * The slides page without its publish data (numbers with their origin and earlier value, file names, people), without
 * the source names under its charts, and without the numbers counting up. A {{src: …}} the author wrote stays, and so
 * does everything else in the text.
 */
export function publicHtml(html: string): string {
  const [head, rest] = splitHead(html);
  return head.replace(PUBLISH_DATA, "") + rest.replace(COUNT_UP, "").replace(CHART, (figure) =>
    figure.replace(/<figcaption>([\s\S]*)<\/figcaption>/, (_, caption: string) => {
      const kept = caption.replace(CHART_SOURCE, "").trim();
      return kept && `<figcaption>${kept}</figcaption>`;
    }));
}
