# Signal design specification

Adapted from the Signal template in [beautiful-html-templates](https://github.com/zarazhangrui/beautiful-html-templates) (MIT, see `../NOTICE`). The upstream is a viewport-fluid 1920×1080 deck with its own HTML components. This version keeps its design language and maps it onto the elements WebDeck Markdown produces, on a fixed 1280×720 canvas that turns into an article on phones.

## 1. Overview

Signal is a briefing, not a pitch. It should look like a quarterly review from a serious publication or a document an institution sends to a board: sober, ruled, and quietly expensive. Two surfaces carry the deck. Deep navy is for the moments that speak (the cover and statement slides). Bone paper is for the slides that are read (anything with lists or tables). One antique gold connects them, and it appears only as a 36px rule, a list mark, or an italic emphasis inside a sentence. Typography carries the authority: a serif voice for headlines, a plain grotesque for substance, a mono for metadata. Nothing has a shadow, a radius, or a gradient.

**Why navy for `.cover` and `.center` only.** Upstream alternates surfaces freely, but WebDeck has no per-slide surface class, and a customer proposal is mostly tables and lists that must be legible on screen and in print. So the rule is fixed by layout: navy where the deck speaks in one voice (cover, quote, closing call to action), bone where the reader works. A typical proposal opens navy, reads on bone, breaks once on navy for the customer quote, and closes on navy. That rhythm comes free from the layout classes the author already uses.

## 2. Colours

| Token | Hex | Use |
| --- | --- | --- |
| `--sg-navy` | `#1C2644` | Background of `.cover` and `.center`. Warmer than midnight. |
| `--sg-bone` | `#F0ECE3` | Background of every other slide. Aged paper, never white. |
| `--sg-bone-alt` | `#E6E0D4` | `--wd-surface`: code blocks and inline code. |
| `--sg-ink` | `#1A2030` | Text on bone. Near-black with a navy bias. |
| `--sg-warm` | `#E2DCD0` | Text on navy. Never `#FFFFFF`. |
| muted (bone) | `#5A6270` | Secondary text, table headers, folio on bone (5.2:1). |
| muted (navy) | `#8A96A8` | Secondary text and attributions on navy (5.0:1). |
| `--sg-gold` | `#C8A870` | Rules, bullet marks, and emphasis on navy (6.6:1). |
| `--sg-gold-deep` | `#806128` | The same gold deepened for text on bone (4.9:1). Gold `#C8A870` on bone is 1.9:1 and unreadable at small sizes. |
| `--sg-mark` | gold on navy, `#9A7A3C` on bone | 1px rules, the running-head lead-in and list marks. On bone a 1px line in `#C8A870` disappears, so marks use a deeper gold (3.3:1). |
| hairline (bone) | `#CAC4B4` | Row rules, column divider, running head. |
| hairline (navy) | `#2E3D5C` | Rules on navy. |
| strong rule | ink at 55% on bone, `#4E5A6E` on navy | Top and bottom of tables, under table headers. |

The navy slides redefine `--wd-bg`, `--wd-fg`, `--wd-muted` and the `--sg-rule*`, `--sg-accent-text`, `--sg-mark`, `--sg-meta` roles on the slide itself, so every component (links, todo marks, tables) adapts without extra rules.

Gold never fills a region and never colours a body paragraph. There is no second accent. If a slide needs differentiation, change the layout class, not the colour.

## 3. Type

| Role | Stack | Weight |
| --- | --- | --- |
| Voice: `h1`, `h2`, `blockquote`, `em` | `"Source Serif 4", "Noto Sans SC", "PingFang SC", Georgia, serif` | 600 headlines, 400 quotes |
| Substance: `p`, `li`, `td` | `"DM Sans", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif` | 400, `strong` 600 |
| Metadata: `h3`, `th`, folio, `.wd-src`, counter | `"IBM Plex Mono", "Noto Sans SC", ui-monospace, Menlo, monospace` | 500, uppercase, 0.14 to 0.16em |

Scale on the 1280×720 canvas. Upstream body (1.05vw) would be 13px here, too small for a deck that is read on a laptop, so body and table sizes are raised for the reading density WebDeck defaults to.

| Element | Size / line height |
| --- | --- |
| `.cover h1` | 76px / 1.02, tracking -0.02em |
| `.center h2` | 56px / 1.08 |
| `.center blockquote` | 44px / 1.24 |
| `h1` on a normal slide | 66px / 1.06 |
| `h2` slide title | 40px / 1.16 |
| `p`, `li` | 22px / 1.55 |
| `td` | 20px |
| `h3` kicker | 13px mono, 0.16em |
| `th` | 12px mono, 0.14em |
| folio | 12px mono |

Chinese follows upstream strategy A: Noto Sans SC is the CJK face in all three stacks, so a Chinese deck is one family throughout. Under `:lang(zh)`, headlines, quotes and `em` switch their whole stack to Noto Sans SC so Latin words inside a Chinese headline (`一份 deck 只是一个文件`) do not drop into the serif mid-sentence (upstream's "one font per sentence"). Headings at 700 with line height 1.25, body line height 1.75, letter spacing 0 everywhere, no uppercase, `em` keeps the gold but drops the italic (there is no CJK italic; a synthetic oblique reads as broken). Kickers rise to 15px and table headers to 14px because CJK at 12px mono sizes is hard to read.

## 4. Layouts

**Normal slide (bone).** Padding 112px top, 80px sides, 56px bottom. A running head sits at 44px from the top: a full-width hairline with a 36px gold lead-in at its start and the slide number at the end in mono (`03`, from a CSS counter). Title `h2` at 40px, then content. `h3` is a kicker, not a subheading: mono uppercase in deep gold, led by the 36px gold rule.

**`.cover` (navy).** Chromeless, with the grid texture. Content sits at the bottom left: a 36px gold rule, the title at 76px, then the subtitle line under a full-width hairline in muted warm grey. The subtitle is the place for client, sender and date.

**`.center` (navy).** A statement slide, chromeless with the grid texture. Despite the name it is set left on a vertical centre, with a wide right margin; a centred poster reads as a template, a left-aligned statement reads as an editorial page. A 36px gold rule leads the `h2` or the `blockquote`. A paragraph right after a blockquote is the attribution and turns mono uppercase. Links sit in warm text with a gold underline.

**`.split` (bone).** Two columns parted by a single vertical hairline. Each `h3` starts a column as a kicker. No boxes, no fills.

**Tables.** Ruled like a printed price schedule: a strong rule above the header and below the last row, a strong rule under the mono header, hairlines between rows, no vertical lines, no zebra fill. The first column is weight 500 so the row labels (model names) anchor the eye. Numbers use tabular lining figures so prices align. Keep a table to 6 rows and 5 columns on one slide.

**Blockquote.** Serif, roman, no side bar. A 36px gold rule sits above it instead of a quotation glyph, since quotes in content often carry their own quotation marks.

**Lists.** `ul` items get a gold mono em dash; `ol` items get `01 02 03` in mono deep gold.

## 5. Decoration

Used:

- The 36px × 1px gold rule. It is the system's punctuation: before kickers, above the cover title, above statements and quotes, at the start of the running head.
- 1px hairlines for every separation.
- The 80px grid at 3% white on navy slides. 80px divides 1280×720 into exactly 16 by 9 cells.
- Italic serif gold for `em`.

Not used: shadows, rounded corners, gradients, gold fills, icons, emoji, decorative quotation glyphs, background images, animation beyond the runtime's step reveal. Upstream's donut, pyramid, timeline and stat components need custom HTML and are not part of this theme.

## 6. Do and don't

Do:

- Put one `*emphasis*` in a headline where the point turns. That gold italic phrase is the most recognisable thing in the theme.
- Use `.center` for the customer quote and for the closing call to action, so the deck ends on navy.
- Keep prices, MOQ and lead times in a table, not in prose.
- Let `[[To confirm: …]]` marks stay visible until the fact is known. They are designed to be noticed.

Don't:

- Use bold for emphasis inside sentences. Bold is for names and labels; emphasis is `*italic*`.
- Put more than one emphasised phrase in a headline.
- Fill a slide edge to edge. If it needs more than eight list items or six table rows, split it.
- Use `h3` as a second headline. It renders as a small mono label.
- End a headline with a full stop.

## 7. Rules for the AI

When rewriting a single slide in this theme:

- **Pick the layout by job.** Cover: title plus one subtitle line naming client, sender and date. `.center`: one quote with an attribution line, or one closing headline with a contact line and at most two links. `.split`: a two-sided comparison or two parallel groups, each column opened by an `h3` of one to three words. Normal slide: everything else.
- **Headlines.** One `h2` per slide, at most 9 English words or 18 Chinese characters, stated as a point rather than a topic where the content allows ("Delivered in 35 days, inspected twice" beats "Lead time"). At most one `*emphasis*` phrase, two to four words, on the part that carries the claim. No full stop.
- **Density.** 3 to 6 list items on a normal slide, 2 to 4 per `.split` column, each item one line where possible and never more than two. Tables at most 6 rows by 5 columns, with cells of a few words. A short bold terms line above a table (for example **FOB Shenzhen · EUR · valid 30 days**) and one note line below it are fine.
- **Kickers.** Use `h3` as a short label above a group (`### Company`), never as a sentence.
- **Proposal marks.** Never invent a fact to replace `[[To confirm: …]]` or `[[待补充：…]]`; keep the mark. Keep `{{src: …}}` right after the claim it supports.
- **Quotes.** Put the quote in a `>` blockquote and the attribution as the next plain paragraph, name first, then role and company.
- **Chinese.** Same structure. Emphasis renders as gold without italic, so choose a phrase that still reads as emphasis by colour alone. Use full-width punctuation and a space between Chinese and Latin words.
- **Never** add HTML, inline styles, emoji, icons, or more than one `*emphasis*` in body text per slide.

## 8. Phone article mode (below 760px)

Slides become stacked sections the width of the screen. The theme overrides the base phone block after it loads:

- Padding 64px top, 22px sides; the running head moves to 24px from the top at 10px mono, so the folio and gold lead-in survive.
- Titles: cover 38px, statement 32px, slide `h2` 27px, quote 22 to 25px. Body 16px at 1.6 (1.75 in Chinese). Kickers 11px (13px in Chinese).
- Tables stay tables at 14px. Cells wrap, so a short spec or price table fits the screen; the first column (model names) and `[[…]]` marks do not wrap, and a table that is still too wide scrolls inside itself, never the page. Mono headers drop to 10px with tighter tracking (12px in Chinese).
- `.split` columns stack; the vertical hairline becomes a horizontal one between them.
- Cover keeps its bottom-left composition in a tall navy block; `.center` keeps left alignment.
- Navy and bone surfaces, the grid texture, and all marks are unchanged.
