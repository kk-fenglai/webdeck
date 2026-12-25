# Emerald Editorial · design

Adapted from the Emerald Editorial template in beautiful-html-templates (MIT, see `../NOTICE`). The upstream system is a fixed 1920×1080 stage; this is the Allpage version on a 1280×720 canvas, styled only through the Markdown element vocabulary, with a scrolling web form (section 8).

## 1. Overview

A proposal that reads like the front of a serious magazine. One heavy display face, Bodoni Moda at weight 900, set on a saturated emerald page in deep navy ink. Decoration is printed-ink only: double rules borrowed from 19th-century playbills, solid colour blocks, heavy ink rules. There are no gradients, shadows, blur or rounded corners anywhere. The theme leads with type. It earns its boldness by being disciplined: three colours, two typefaces, one rule weight, and the same frame on every page.

## 2. Colours

| Token | Hex | Use |
| --- | --- | --- |
| `--ee-emerald` | `#3CD896` | Default page background. Text and rule colour on navy pages. Text in the table header band and in `strong` blocks. |
| `--ee-ink` | `#0F1A5C` | All text on emerald. Every structural rule. Table header band. Background of `.center` pages, `pre` and `strong`. |
| `--ee-paper` | `#F1E9D6` | `.wd-todo` slips, inline `code`, the stage behind the pages in read mode, the counter text. |
| `--ee-rule` | `rgba(15,26,92,.22)` | Hairlines between table rows. Nothing else. |

Colour flips are always emerald on navy or navy on emerald. Paper is a third surface for things that are not finished (open facts) or not prose (code). Do not add a fourth hue: no red for warnings, no yellow highlighter, no brand colours. Navy on emerald measures about 9:1, so small text stays in that direction.

## 3. Typography

Stacks (Latin first, Chinese after):

- Display: `"Bodoni Moda", "Noto Serif SC", "Songti SC", "STSong", Didot, Georgia, serif`
- Body and chrome: `"Manrope", "Noto Sans SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif`

Display text uses `font-variation-settings: "opsz" 14`. At its top optical size Bodoni's hairlines vanish on screen: hyphens, the crossbar of H and the diagonal of 4 disappear. The lower optical size keeps the Didone contrast and keeps every glyph readable.

Scale at 1280×720 (upstream sizes × 2/3, rounded):

| Role | Element | Size | Face |
| --- | --- | --- | --- |
| Cover title | `.cover h1` | 104px, line-height .92 | Bodoni 900 |
| Closing headline | `.center h2` | 96px | Bodoni 900 |
| Page title | `h1` / `h2` | 80px / 60px, line-height about .95, tracking −.02em | Bodoni 900 |
| Statement quote | `.center blockquote` | 56px | Bodoni 900 |
| Column / section title | `h3` | 29px under a 3px ink rule | Bodoni 800 |
| Step numeral | `ol li` | 36px | Bodoni 900 |
| Body | `p`, `li` | 21px, line-height 1.5 | Manrope 500 |
| Table cells | `td` | 18px | Manrope 500, first column 800 |
| Table head | `th` | 13px uppercase, tracking .12em | Manrope 800 |
| Cover subtitle, closing line | `.cover > p`, `.center > p` | 15px uppercase, tracking .16em | Manrope 800 |
| Source chip | `.wd-src` | 11px | Manrope 700 |

Chinese. Headings fall through to Noto Serif SC 900, whose mass matches Bodoni 900. Upstream suggests LXGW WenKai for headings. We tried it and rejected it: at weight 700 next to Bodoni 900 it looks thin and informal, and a customer proposal reads as a greeting card. Body text uses Noto Sans SC to stay in Manrope's register. Under `:lang(zh)`, letter-spacing is 0 and text-transform is none everywhere. Heading line-height goes to 1.1 and body to 1.65. Uppercase chrome becomes 18px weight 700 Chinese with no tracking. Authors should keep Pangu spacing (`2026 年`, `30 天`) and full-width punctuation, and drop the full stop at the end of headings.

## 4. Layouts

**Every page.** An 82/80/66px padding box. A 7px double rule (two hairlines) runs across the top, 34px from the edge: the masthead. The foot carries a folio, a small double bar and the two-digit page number in Bodoni 800. It is generated from a CSS counter, so authors write nothing. The folio sits bottom-left because the runtime counter occupies bottom-right.

**Plain page.** Title top-left, then content in normal flow. Bullets use a short ink dash instead of a dot. `h3` opens a section with a 3px ink rule above it. Content stays top-aligned, and the emerald field below is deliberate white space.

**`.cover`.** Centred playbill. Double rules top and bottom, the title centred and balanced, the subtitle in tracked uppercase between two short double-rule brackets drawn by `::before` and `::after`. Keep the subtitle to one or two lines: recipient, sender, date.

**`.center`.** The page flips to navy with emerald type. Use it for a customer quote (`blockquote` plus one attribution line) or for the closing page (`h2` plus a contact line plus links). Links render as rectangular outlined buttons in tracked uppercase. `strong` in the contact line becomes an emerald block, for example the contact person's name.

**`.split`.** `h2` spans both columns. Each `h3` opens a column with its ruled serif title. Use it for two parallel arguments, such as quality versus service or before versus after.

**Ordered lists** become agenda rows. Each item has an ink rule above it and a Bodoni numeral (01, 02 …) in the margin, and a closing rule seals the list. This is the process and timeline device.

**Tables.** A navy header band with emerald uppercase labels, 2px hairlines between rows, and a 3px ink rule to close. The first column is bold because it is usually the model or item name. Numbers use tabular lining figures, so price columns align.

**Blockquote** on a plain page: Bodoni 800 at 36px, no bar, no italics.

**`strong`** is a navy block with emerald type, the upstream mark pill set inline. A line that is entirely bold, such as the trade terms above a quotation, reads as a tag.

**`.wd-todo`** is an oat-paper slip with a 4px ink bar on its leading edge, bold navy text. It is clearly visible on emerald and on navy without bringing in a warning colour.

**`.wd-src`** is a small outlined chip in the current text colour at 62% opacity. It is present but quiet.

## 5. Decoration

Use: double rules made from CSS `border-style: double` or two 2px bars; solid 3px ink rules; colour-block inversion (navy page, navy table head, navy `strong`); Bodoni numerals.

Do not use: gradients as colour, shadows (the theme removes the runtime's frame and slide shadows), blur, glow, border-radius (the theme removes the runtime's rounded frames and code blocks), icons or emoji as decoration, dashed or dotted rules, a second display face.

## 6. Do and don't

Do:

- Let the headline carry the page. A short, strong `h2` at 60px does more than an extra bullet.
- Use `.center` once or twice per deck, for the proof quote and the close. Its weight comes from rarity.
- Use ordered lists for anything with sequence: lead time, onboarding, payment milestones.
- Put prices and specifications in tables, never in prose.

Don't:

- Write long headlines. More than about 6 English words or 12 Chinese characters wraps to three lines at this weight.
- Bold whole sentences. A navy block on every line turns the page into a barcode.
- Put paragraphs on `.center` pages. Its `p` is set as tracked uppercase, which suits one line and fails at three.
- Use `.cover` for anything but the first page.

## 7. Rules for the AI

When you rewrite a single slide in this theme:

- Headline: one `h2` per page, at most 6 English words or 12 Chinese characters, no trailing full stop. It states the point, not the topic ("35-day lead time, door to port" rather than "Lead time").
- Plain page: 3 to 5 bullets, each at most about 14 English words or 28 Chinese characters. Prefer one `h3` section. Use two `h3` sections only if each has 2 to 3 bullets.
- `.split`: exactly two `h3` columns with 2 to 4 bullets each, parallel in structure.
- Tables: at most 4 columns and 5 body rows. Put the item name in the first column. One bold line above the table may give terms (currency, Incoterm, validity). One plain line below may give payment terms.
- Ordered list: 3 to 5 steps. Each step is one line and leads with the action.
- Quote page: `<!-- .class: center -->`, one `blockquote` of at most 20 words, then one attribution line ("Name, Title, Company") with its `{{src: …}}` chip.
- Closing page: `<!-- .class: center -->`, `h2` of 2 to 3 words, one contact line with the person's name in `**bold**`, then at most two links on one line.
- Bold: at most one `**…**` per bullet, on the fact that matters (a number, a name).
- Keep every `[[待补充: …]]` / `[[To confirm: …]]` and `{{src: …}}` exactly as given. Never invent a fact to fill one.
- Never add images, emoji, HTML or inline styles to imitate decoration. The theme draws the rules, folio and brackets.
- If the content does not fit these limits, split it into two slides. Don't compress it.

## 8. Web form

The form a shared link opens in. Desktop and phone use one set of `clamp()` sizes: `h1` 40 to 92px, cover title 44 to 132px, `h2` 32 to 70px, closing headline 44 to 116px, statement quote 28 to 68px, `h3` 21 to 31px, body 16 to 22px, tracked uppercase lines 12 to 16px (Chinese 14 to 19px), step numerals 22 to 38px.

The page is one long emerald field. Tones `a`, `b` and `cover` are all emerald with navy ink, so the saturated page never thins out into a paler alternate. `.center` sections are the `band` tone and flip to navy with emerald type, with the light chart set. The flip stays as rare as it is in the deck.

Inside a section `--ee-ink` and `--ee-emerald` are remapped to `--wd-web-fg` and `--wd-web-bg`, so every ink rule, table band and `strong` block follows the tone and fades with the background. Oat-paper slips (`.wd-todo`, inline `code`) keep navy text on every tone.

Each section is still a page. It fills its frame, the double-rule masthead sits at its head and the folio at its foot, and the content is centred between them. The cover fills the first screen as a centred playbill; its closing double rule sits above the scroll hint. The subtitle keeps its brackets.

Motion is a little quicker and longer-travelled than the default: 22 to 40px, .7s, 80ms between blocks. Chrome is square: the present button has a 3px ink border, the section navigation and the table "more" button are tracked uppercase Manrope 800, the scroll hint is a square outline.
