# Bring in all of beautiful-html-templates as WebDeck themes

## Why

WebDeck has 6 slide themes. Three of them (Emerald Editorial, Signal, Monochrome) are ports from
[zarazhangrui/beautiful-html-templates](https://github.com/zarazhangrui/beautiful-html-templates) (MIT, © 2026 Zara Zhang).
That library has 34 templates. The user wants all of them in WebDeck, so people get a much wider range of styles, with
the original author's copyright stated as MIT requires.

## Goals

- Port the 31 templates not yet in WebDeck, each to the same standard as the three existing ports.
- Keep MIT attribution correct: `themes/NOTICE` already carries the licence; each ported theme is also listed there.
- Make the theme picker usable with 37 themes: a grid of cover thumbnails instead of a plain list of names.
- Let people choose the style **before** generating: on the home composer, when "幻灯片" is selected, a "风格" button
  opens the same thumbnail grid. The chosen theme is passed to `startReport` and used for the new deck. Not choosing
  keeps today's behaviour (the organisation's default theme). Hidden for "自由页面", which has no themes.
- Ship in four batches, deploying after each, so users get new themes early and problems surface early.

## Non-goals

- HTML free pages (`page-studio`) do not use themes; this work does not change them.
- No other template repositories (SlideHTML-100, ai-slide-templates) in this round.
- No new layout classes or Markdown syntax: themes only style what WebDeck's Markdown already produces.

## Anti-goals

- A theme that looks broken on phones, overflows the 16:9 slide, or fails contrast. A missing theme is better than a bad one.
- Copying upstream HTML structure: WebDeck content and style are separate, and authors never write extra HTML.
- Losing what makes each template recognisable. A port that is just "cream background, serif heading" is a failure.

## Constraints

- Every theme follows `themes/README.md`: `theme.css` with `[data-theme="<slug>"]` scoping, the web form in `@media screen`
  with the four tone variables, `--wd-chart-1..4`, sizes scaled from 1920×1080 to 1280×720 (×2/3), Chinese font fallbacks,
  Google Fonts css2 links in `index.json`.
- `design.md` follows the README's eight-part structure, rewritten for WebDeck (the upstream design.md is ~40 KB; ours are ~120 lines).
- Each theme gets an `index.json` entry with the existing fields (`tagline`, `mood`, `tone`, `formality`, `density`,
  `scheme`, `best_for`, `avoid_for`, `fonts`, `brand`), taken from the upstream `index.json` and translated where WebDeck's are Chinese.
- Acceptance per theme: `npm run lint:themes` passes, `node scripts/verify-themes.mjs <slug>` passes (no slide overflow,
  no horizontal scroll, nothing left hidden, contrast ≥ 4.5), and the desktop and phone screenshots are looked at by the user.
- Vercel Hobby, free tier: nothing here adds paid resources.

## Approaches considered

- **A. Hand-port each template to the full standard** (picked). Same quality as the existing three; slowest and most tokens.
- **B. Script a rough conversion, then fix by hand.** Faster on paper, but upstream CSS depends on its own HTML
  structure, so most conversions would break and the fixing would eat the savings.
- **C. Ship in batches.** A delivery rhythm, not a method.

The user picked **A delivered as C**: 8 themes per batch; after each batch the user reviews screenshots, then it is deployed.

## Batches

Ordered so the most business-appropriate styles (WebDeck's users are ToB company employees) arrive first.

Batch 1 also carries the shared work: per-theme CSS loading, the thumbnail grid (studio "换个风格" and the home
composer's "风格" button), and the picker credit line.

1. blue-professional, cobalt-grid, cartesian, biennale-yellow, vellum, soft-editorial, grove, broadside — plus the thumbnail picker
2. editorial-forest, editorial-tri-tone, mat, stencil-tablet, pink-script, long-table, coral, studio
3. neo-grid-bold, raw-grid, block-frame, bold-poster, creative-mode, capsule, peoples-platform, retro-zine
4. playful, pin-and-paper, scatterbrain, daisy-days, sakura-chroma, 8-bit-orbit, retro-windows

## Decided

- Slugs and English names match upstream, so the source is obvious and `source: "beautiful-html-templates/<slug>"` is set on each.
- `themes/NOTICE` intro line is rewritten to cover all ported themes ("All themes whose index.json entry has a `source`
  field are adapted from…"), so it does not need a line per theme.
- The theme picker also shows a small credit under the grid: "部分主题改编自 beautiful-html-templates（MIT，© Zara Zhang）",
  linking to the repo. (Claude's call; MIT only strictly requires the notice in the distributed source, but it costs nothing.)

- The AI connector (MCP) offers all 37 themes; nothing is hidden from it. Playful themes sit at the end of the grid,
  and people decide for themselves.
- Choosing happens before sending, from the grid. The alternative (AI proposes three real covers after reading the
  request) was considered and not picked.

## Claude's calls (user may overrule)

- **Lint conflicts.** Some upstream templates use fonts or colours our lint bans (purple, Montserrat, etc.). The port swaps
  in the closest allowed font or hue and notes the swap in that theme's `design.md`. Lint rules are not relaxed.
- **Thumbnails** are static images generated by a script from the same sample cover in every theme, committed under
  `apps/web/public/themes/<slug>.webp` (~37 small files), not live iframes: 37 live previews would be slow.
- **Who ports.** Themes in a batch are independent, so they are ported by parallel subagents (one theme each), then
  checked by Claude with lint, verify and the screenshots before the user sees them.

- **Theme CSS is loaded per theme, before batch 1.** Today `gen-runtime.mjs` inlines every `theme.css` into
  `themes.generated.ts` (72 KB for 6 themes), and the studio imports it, so all of it ships to the browser. At 37 themes
  that would be ~450 KB. Step 0 of the plan splits it: theme metadata stays in the bundle, each theme's CSS is fetched only
  when that theme is shown (the published page and PDF already build server-side and inline just the one theme).
- **Every port has a `card.md`** (≤ 60 lines), as `themes/README.md` requires and the existing ports have.
- **Picker order:** grouped by formality (formal first), following batch order within a group. The default theme does not change.
- **Vault's thumbnail** is not a static image: it is drawn with the organisation's own brand colours, since that is the
  whole point of the theme.

## Left to the builder

- Exact grid layout and size of the picker thumbnails.
- How the thumbnail script renders covers (reuse the Playwright setup in `scripts/verify-themes.mjs`).
- Chinese wording of each theme's `tagline` and `best_for`.
