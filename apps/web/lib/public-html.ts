// What a public link may show of a page stored in deck_versions or publication_langs. Pages stored by earlier versions
// hold what only the company should see, and they are cleaned when they are served, not in the database.
import { decodeEntities, esc, langAttrs, missingMarks, stripComments, wordsFor, type DeckData } from "@webdeck/deck";
import type { DeckKind } from "@/lib/kinds";
import { isUnnamed } from "@/lib/author";

/** Written by the builder in <head>, where the text around it is escaped: only the builder's own block can match there. */
const PUBLISH_DATA = /<script type="application\/json" id="webdeck-data">[^<]*<\/script>\n?/;
const CHART = /<figure class="wd-chart" data-key="[^"]*"(?: data-phone)?>[\s\S]*?<\/figure>/g;
const CHART_SOURCE = / ?<span class="wd-src" title="[^"]*">[^<]*<\/span>/g;

/** The key of a value or chart, which only the studio uses: a click there opens the data panel. */
const DATA_KEY = /(<(?:span class="wd-v"|figure class="wd-chart")) data-key="[^"]*"/g;
/** Marks for missing data with keys in them, side by side: a chart's caption lists its own that way. */
const MISSING = /<span class="wd-todo">(?:缺少数据：|Missing data: )[^<]*<\/span>(?: <span class="wd-todo">(?:缺少数据：|Missing data: )[^<]*<\/span>)*/g;
const MISSING_KEY = /：([^<]*)<|: ([^<]*)</g;

/** The wide drawing of a chart from before 84f3ef2, whose margins did not grow with its text: it cut the head off a long axis number. Each one since names its direction first. */
const NARROW_MARGINS = /(<figure class="wd-chart"[^>]*><svg)( viewBox="[\s\S]*?<\/svg>)/g;
/** An axis number of such a drawing. */
const AXIS_NUMBER = /<text x="42" y="[\d.]+" font-size="11" text-anchor="end"[^>]*>([^<]*)</g;
/** Lets its text show past the drawing. On a phone it scrolls in a box, which cuts at its edges as well, so it gets the room there that the text lacks. */
const SHOW_WHOLE = "<style>.wd-chart svg{overflow:visible;direction:ltr}@media screen and (max-width:760px){body.wd-web .wd-chart svg:not(.wd-phone){margin:0 72px 0 var(--wd-room,0)}body.wd-web .wd-chart[data-phone]{overflow:visible}}</style>\n";

/** The room a drawing's longest axis number lacks: a character takes at most 8px on a phone, and the drawing has 44. */
function withRoom(drawing: string): string {
  const lacks = Math.max(0, ...[...drawing.matchAll(AXIS_NUMBER)].map((m) => m[1].length * 8 - 44));
  return lacks ? ` style="--wd-room:${lacks}px"${drawing}` : drawing;
}

/** The one column of a split slide on a phone, as every page of the web page form was stored until SPLIT_FITS: it grew with a wide chart, table or line of code, and the whole page scrolled sideways. */
const SPLIT_GROWS = "\n  body.wd-web .slide.split { grid-template-columns: 1fr; }\n";
/** The lines runtime/webdeck.css has there now. */
const SPLIT_FITS = `
  body.wd-web .slide { overflow-wrap: anywhere; }
  body.wd-web .slide table { overflow-wrap: break-word; }
  body.wd-web .slide.split { grid-template-columns: minmax(0, 1fr); }
`;

/** The space a page is from, where a chat app reads it for the preview of a link. */
const PREVIEW_FROM = /(<meta (?:name|property)="(?:description|og:description|og:site_name)" content=")([^"]*?)(?= · |")/g;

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

/** The slides' own markup, without the scripts and styles around it. */
function onSlides(html: string, fn: (slides: string) => string): string {
  const start = html.indexOf('<main class="wd-deck">');
  const end = html.lastIndexOf("\n</main>\n<script>");
  return start < 0 || end < start ? html : html.slice(0, start) + fn(html.slice(start, end)) + html.slice(end);
}

/**
 * The slides page without its publish data (numbers with their origin and earlier value, file names, people), without
 * the source names under its charts, the comments of its Markdown and the keys of its data, and without the numbers
 * counting up, and with the text of its charts whole. Missing data goes by its name in `data`, the published version's.
 * A {{src: …}} the author wrote stays, and so does everything else in the text.
 *
 * A page published today has only its publish data to take off. The rest is for links published by versions before 80dce37,
 * PREVIEW_FROM for those of a space without a name, which held the name that stands for none, SHOW_WHOLE for those before 84f3ef2, and SPLIT_FITS for those that hold SPLIT_GROWS, whose stored pages nobody has
 * rendered again; each can go when no such link is served any more.
 */
export function publicHtml(html: string, data: DeckData | null): string {
  const [head, rest] = splitHead(html);
  const w = wordsFor(head.match(/<html lang="([^"]*)"/)?.[1]);
  const marks = (keys: string[]) => missingMarks(keys, data?.values, w, true);
  const keysOf = (run: string) => [...run.matchAll(MISSING_KEY)].map((m) => decodeEntities(m[1] ?? m[2]));
  return head.replace(PUBLISH_DATA, "").replace(SPLIT_GROWS, SPLIT_FITS).replace(PREVIEW_FROM, (_, open: string, from: string) => open + (isUnnamed(from) ? "Allpage" : from)) + (rest.search(NARROW_MARGINS) < 0 ? "" : SHOW_WHOLE) + onSlides(rest.replace(COUNT_UP, ""), (slides) => stripComments(slides)
    .replace(NARROW_MARGINS, (_, open: string, drawing: string) => open + withRoom(drawing))
    .replace(CHART, (figure) => figure.replace(/<figcaption>([\s\S]*)<\/figcaption>/, (_, caption: string) => {
      const kept = caption.replace(CHART_SOURCE, "").trim().replace(MISSING, (run) => marks(keysOf(run)));
      return kept && `<figcaption>${kept}</figcaption>`;
    }))
    .replace(MISSING, (run) => keysOf(run).map((key) => marks([key])).join(" "))
    .replace(DATA_KEY, "$1"));
}

const headText = (html: string, tag: RegExp) => {
  const text = splitHead(html)[0].match(tag)?.[1];
  return text === undefined ? null : decodeEntities(text);
};
const TITLE = /<title>([\s\S]*?)<\/title>/;
/** The customer a slides page was published for, or null. */
export const customerOf = (html: string) => headText(html, /<meta property="og:description" content="([^"]*)">/)?.match(/ · (?:给 (.+) 的幻灯片|(?:Slides|Proposal) for (.+))$/)?.slice(1).find(Boolean) ?? null;

/** The company a slides page was published under, or null when the HTML carries none. */
export const companyOf = (html: string) => {
  const name = headText(html, /<meta property="og:site_name" content="([^"]*)">/);
  return name === null ? null : (isUnnamed(name) ? "Allpage" : name);
};

/** The theme a slides page was rendered in. */
export const themeOf = (html: string) => headText(html, /<html\b[^>]* data-theme="([^"]*)"/);

/** What a chat app shows under the title of a shared link. */
export function shareDescription(company: string, customer: string | null, lang: string): string {
  const zh = lang.startsWith("zh");
  return `${company} · ${customer ? (zh ? `给 ${customer} 的幻灯片` : `Slides for ${customer}`) : zh ? "幻灯片" : "Slides"}`;
}

/** Link-preview metadata tags for a published free page. */
export function pageShareMeta({ title, company, url }: { title: string; company: string; url: string }): string {
  return [
    `<meta name="description" content="${esc(company)}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(company)}">`,
    `<meta property="og:site_name" content="${esc(company)}">`,
    `<meta property="og:url" content="${esc(url)}">`,
    `<meta name="robots" content="noindex">`,
  ].join("\n");
}

/**
 * A translation of the slides page `main` under the title, customer and company `main` was published with. Its own may be the
 * draft's: the languages of a link can be updated without publishing the slides again.
 */
export function namedAs(main: string, translation: string): string {
  const title = headText(main, TITLE);
  const [, rest] = splitHead(translation);
  let [head] = splitHead(translation);
  const meta = (name: string, text: string) => { head = head.replace(new RegExp(`(<meta (?:name|property)="${name}" content=")[^"]*"`), (_, open: string) => `${open}${esc(text)}"`); };
  if (title !== null) {
    head = head.replace(TITLE, () => `<title>${esc(title)}</title>`);
    meta("og:title", title);
  }
  const customer = customerOf(main);
  const company = companyOf(main) ?? companyOf(translation) ?? "";
  if (customerOf(translation) !== customer || companyOf(translation) !== company) {
    const text = shareDescription(company, customer, translation.match(/<html lang="([^"]*)"/)?.[1] ?? "");
    meta("description", text);
    meta("og:description", text);
    meta("og:site_name", company);
  }
  return head + rest;
}

/** The text of a free page's <title>, when it names something (not a [[…]] placeholder). */
export function documentTitle(html: string): string | null {
  const text = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  // the control characters an entity can name cannot be stored, and neither can half of an emoji cut in two
  const title = text ? decodeEntities(text).replace(/[\s\0-\x1f]+/g, " ").trim() : "";
  return title && !title.includes("[[") ? title.slice(0, 120).replace(/[\ud800-\udbff]$/, "").trim() : null;
}

/**
 * The title a version was published under; `draft` is what the deck is called now. Slides carry it in their HTML. A free
 * page's version records it as its second title, after the one it was saved under. Published before that was recorded,
 * a page renamed since may have been so before or after publishing, so it goes by the <title> its readers can already
 * see, else by null.
 */
export function publishedTitle(v: { kind: DeckKind; html: string; slideTitles: string[] }, draft: string): string | null {
  if (v.kind !== "page") return headText(v.html, TITLE);
  const [saved, published] = v.slideTitles;
  return published ?? (saved === draft ? draft : documentTitle(v.html));
}

/**
 * The company a version was published under; `current` is the org's public name now (`senderOf(org) ?? "Allpage"`).
 * Slides carry it in their HTML (`og:site_name`). A free page's version records it as the third entry of `slideTitles`,
 * after the saved and published titles; versions published before that was recorded fall back to `current`.
 */
export function publishedCompany(v: { kind: DeckKind; html: string; slideTitles: string[] }, current: string): string {
  if (v.kind !== "page") return companyOf(v.html) ?? current;
  const recorded = v.slideTitles[2];
  return recorded ? (isUnnamed(recorded) ? "Allpage" : recorded) : current;
}
