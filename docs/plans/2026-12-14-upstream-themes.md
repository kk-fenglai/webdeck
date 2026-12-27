# Upstream Themes, Batch 1 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the shared theme infrastructure (per-theme CSS loading, thumbnail grid, choose-style-first on the home page, attribution) and the first 8 ported themes from beautiful-html-templates.

**Architecture:** Theme CSS leaves the browser bundle: `gen-runtime.mjs` writes metadata and CSS to separate modules, and `buildDeck` gets the CSS through a resolver its caller supplies (server: the CSS module; studio: CSS fetched from a route). One `ThemeGrid` component, fed by static cover thumbnails, serves both the studio's "换个风格" dialog and a new "风格" button on the home composer. Each theme port is an independent task.

**Tech Stack:** Next.js (apps/web — read `node_modules/next/dist/docs/` before writing route handlers), TypeScript, Tailwind v4, `@webdeck/deck` workspace package, Node test runner via tsx, playwright-core with local Chrome.

**Spec:** `docs/specs/2026-12-14-upstream-themes-design.md`

## Global Constraints

- Every theme follows `themes/README.md` (three files `card.md` ≤ 60 lines, `design.md` eight parts, `theme.css`; `[data-theme="<slug>"]` scoping; web form in `@media screen`; `--wd-chart-1..4`; 1920×1080 → 1280×720 is ×2/3).
- Slugs and English names match upstream; each index entry has `"source": "beautiful-html-templates/<slug>"`.
- Lint rules are not relaxed. A banned font or purple hue is swapped for the closest allowed one and the swap is noted in that theme's `design.md`.
- Picker order: by formality `high` → `medium-high` → `medium` → `medium-low` → `low`; within a level, `index.json` order. Default theme does not change.
- Credit line under every grid: `部分主题改编自 beautiful-html-templates（MIT，© Zara Zhang）`, linking to https://github.com/zarazhangrui/beautiful-html-templates.
- Free pages (`kind: "page"`) never show the style button.
- Chrome for scripts: `CHROMIUM_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe"`. Upstream downloads go to the session scratchpad, never the repo.
- Free tier only: nothing adds paid resources.

## Review Focus

- A slide opened in the studio before its theme CSS has arrived must not flash unstyled: the studio's first render already has the deck's CSS (server-provided), and a theme switch only takes effect once the new CSS is loaded.
- A failed CSS fetch on theme switch leaves the old theme in place, like the existing `setReportTheme` failure path.
- A stale or unknown slug (removed theme, tampered form) passed to `startReport` falls back to the org default, not an error.
- Published pages and PDF export still inline exactly one theme's CSS; a published page built after this change must look identical to one built before.
- Vault's tile shows the org's brand colours, and an org with no brand set shows `DEFAULT_BRAND`.

---

### Task 1: Move theme CSS out of the client bundle

**Files:**
- Modify: `packages/deck/scripts/gen-runtime.mjs`, `packages/deck/src/themes.ts`, `packages/deck/src/markdown.ts:280-281`, `packages/deck/package.json` (exports), `packages/deck/src/index.ts`
- Create: `packages/deck/src/theme-css.ts` (re-exports the generated module), generated `packages/deck/src/theme-css.generated.ts`
- Create: `apps/web/app/api/themes/[slug]/route.ts`
- Modify callers: `apps/web/lib/publish.ts`, `apps/web/app/api/projects/[id]/cover/route.ts`, `apps/web/lib/ai/slides.ts:64`, `scripts/build-deck.ts`, `apps/web/app/(studio)/slides/[id]/page.tsx`, `apps/web/components/slides-studio.tsx` (lines 94, 128, 284-288)
- Test: `packages/deck/src/themes.test.ts` (new), `packages/deck/src/markdown.test.ts`

**Interfaces:**
- Produces: `themeCss(slug: unknown): string` from `@webdeck/deck/theme-css` (server only; falls back to `DEFAULT_THEME`'s CSS).
- Produces: `getTheme(slug: unknown): ThemeMeta` (was `ThemeEntry`; `ThemeEntry` is deleted).
- Produces: `BuildOptions.themeCss: (slug: ThemeSlug) => string` — required.
- Produces: `GET /api/themes/<slug>` → `text/css`, 404 for unknown slugs, `Cache-Control: public, max-age=3600`.
- Produces: `SlidesStudio` prop `themeCss: string` (CSS of the deck's current theme).

- [ ] **Step 1: Write failing tests** in `themes.test.ts`:
  - `the metadata module carries no CSS`: read `themes.generated.ts` as text; assert it does not contain `data-theme=`.
  - `themeCss returns the theme's own rules`: `themeCss("signal")` contains `[data-theme="signal"]`; `themeCss("nope") === themeCss(DEFAULT_THEME)`.
  - In `markdown.test.ts`, `buildDeck inlines only the chosen theme`: building with `theme: "signal"` and `themeCss` from the module yields HTML containing `[data-theme="signal"]` and not `[data-theme="monochrome"]`.
- [ ] **Step 2: Run** `npm test` — the new tests fail (`theme-css` module missing).
- [ ] **Step 3: Implement.** `gen-runtime.mjs` writes `THEME_INDEX`/`ThemeSlug`/slug set to `themes.generated.ts` and `THEME_CSS: Record<string, string>` to `theme-css.generated.ts`; add the `"./theme-css"` export. `markdown.ts` calls `opts.themeCss(theme.slug)`. Update the 17 existing `buildDeck` calls in `markdown.test.ts` through one local helper. Server callers pass `themeCss`; `ai/slides.ts` uses the new `getTheme` return.
- [ ] **Step 4: Studio.** The page server component passes `themeCss={themeCss(deck.theme)}`. `SlidesStudio` keeps `{ slug, css }` in one state; `changeTheme(slug)` fetches `/api/themes/${slug}`, and only on success sets the state and calls `setReportTheme`; on any failure the old theme stays. `buildDeck` gets `themeCss: () => state.css`.
- [ ] **Step 5: Verify.** `npm test` passes; `npx tsc --noEmit -p apps/web` clean; `npm run build -w web` succeeds. Note the studio route's First Load JS before and after from the build output — it must drop by roughly the size of the old CSS (~70 KB raw).
- [ ] **Step 6: Commit** `refactor(deck): load theme CSS per theme instead of bundling all of it`.

### Task 2: Cover thumbnails

**Files:**
- Create: `scripts/theme-thumbs.mjs`, output `apps/web/public/themes/<slug>.jpg`
- Modify: root `package.json` (script `"thumbs:themes": "node scripts/theme-thumbs.mjs"`)

**Interfaces:**
- Produces: `/themes/<slug>.jpg`, 320×180 JPEG, one per theme except `vault`.
- Usage: `CHROMIUM_PATH=… node scripts/theme-thumbs.mjs [slug ...]` (no args = all themes).

- [ ] **Step 1: Implement.** Build `examples/fixtures/proposal-zh.md` with the theme forced (same front-matter rewrite as `scripts/verify-themes.mjs:29`) via `scripts/build-deck.ts`; open in present mode at 1280×720; screenshot the first slide; resize to 320×180 (`deviceScaleFactor: 0.25` or a 1280×720 shot scaled in the page) as JPEG quality 80. Skip `vault`.
- [ ] **Step 2: Run** it for all 6 current themes. Expected: 5 files under `apps/web/public/themes/`, each under 40 KB; open two of them and check they show the cover, not a blank page.
- [ ] **Step 3: Commit** `feat(themes): cover thumbnails for the theme picker`.

### Task 3: ThemeGrid in the studio

**Files:**
- Modify: `packages/deck/src/themes.ts` (add `themesByFormality`), `packages/deck/src/themes.test.ts`
- Create: `apps/web/components/theme-grid.tsx`
- Modify: `apps/web/components/slides-studio.tsx:514-527`, `apps/web/lib/i18n/dict/shell.ts` (English for the credit line)
- Modify: `themes/NOTICE` (intro covers "every theme whose index.json entry has a `source` field")

**Interfaces:**
- Produces: `themesByFormality(): readonly ThemeMeta[]` from `@webdeck/deck`.
- Produces: `ThemeGrid({ value, onPick, disabled, brand }: { value: string; onPick: (slug: string) => void; disabled?: boolean; brand?: { primary?: string; secondary?: string } })`.

- [ ] **Step 1: Failing test** `themesByFormality orders formal first and keeps index order within a level`: with the current index, result slugs are `["signal", "monochrome", "vault", "emerald-editorial", "light", "dark"]`.
- [ ] **Step 2: Run** `npm test` — fails (function missing). **Step 3:** implement; **Step 4:** passes.
- [ ] **Step 5: ThemeGrid.** Responsive grid of 16:9 tiles (`/themes/<slug>.jpg`, `loading="lazy"`), name under each, `role="listbox"`/`role="option"` with `aria-selected`, selected tile outlined. Vault tile is a div with `brand.primary ?? DEFAULT_BRAND.primary` background and `brand.secondary` rule, theme name in white. Credit line with link at the bottom. Replace the studio's list dialog with it, passing `props.brand`.
- [ ] **Step 6: Verify** `npm run check:theme -w web`, lint, and a dev-server look at the dialog (sign-in required: ask the user to check if Claude cannot sign in).
- [ ] **Step 7: Commit** `feat(studio): theme picker as a thumbnail grid with attribution`.

### Task 4: Choose the style before generating

**Files:**
- Modify: `apps/web/app/(admin)/slides/actions.ts:63-79` (`startReport`), `apps/web/components/home/composer.tsx`, `apps/web/app/(admin)/home/page.tsx:34`, `apps/web/lib/i18n/dict/shell.ts`

**Interfaces:**
- Consumes: `ThemeGrid` (Task 3).
- Produces: `startReport(input: { departmentId?: string | null; period?: string; title?: string; theme?: string })`; stored theme is `parseTheme(input.theme, m.org.settings.defaultTheme)`.
- Produces: `Composer` props gain `brand` and `defaultTheme: string`.

- [ ] **Step 1: Server.** Change `startReport` as above. An unknown slug falls through `parseTheme` to the org default.
- [ ] **Step 2: Composer.** When `kind === "slides"`, show a "风格" pill (current theme's name once chosen) next to the kind switch; it opens a `Dialog` with `ThemeGrid`; picking closes it. The chosen slug goes into `startReport`. Not rendered when `kind === "page"`. Initial value is `defaultTheme`.
- [ ] **Step 3: Verify** tsc, lint, theme check; on the dev server create a slides deck with a non-default theme and confirm the studio opens in that theme (ask the user if sign-in blocks it).
- [ ] **Step 4: Commit** `feat(home): pick a style before generating slides`.

### Tasks 5–12: Port one theme (repeat per slug)

Batch 1 slugs, one task each, in this order: `blue-professional`, `cobalt-grid`, `cartesian`, `biennale-yellow`, `vellum`, `soft-editorial`, `grove`, `broadside`. Tasks are independent and may run in parallel; each touches only `themes/<slug>/`, its own `index.json` entry and its own thumbnail. Merge `index.json` entries in the order above.

**Files:**
- Create: `themes/<slug>/theme.css`, `themes/<slug>/design.md`, `themes/<slug>/card.md`, `apps/web/public/themes/<slug>.jpg`
- Modify: `themes/index.json` (append entry)

- [ ] **Step 1: Fetch upstream** `templates/<slug>/{template.html,design.md,template.json}` and the slug's `index.json` entry from zarazhangrui/beautiful-html-templates into the scratchpad (`gh api …/contents/templates/<slug>/<file> --jq .content | base64 -d`).
- [ ] **Step 2: Read** `themes/README.md` and one existing port (`themes/signal/`) as the model for structure and depth.
- [ ] **Step 3: Write** `theme.css`, `design.md` (≤ ~130 lines, eight parts, Chinese like the existing ports, note any lint swap), `card.md` (≤ 60 lines), and the `index.json` entry (fields from upstream; `tagline`/`best_for`/`avoid_for` translated to Chinese; `fonts` a css2 URL; `brand: false`; `source`).
- [ ] **Step 4: Verify.** `npm run lint:themes` → no errors. `CHROMIUM_PATH=… node scripts/verify-themes.mjs --out <scratchpad>/verify <slug>` → no overflow, scroll, hidden-content or contrast failures. Look at the desktop and phone screenshots yourself: overlapping cards, broken Chinese line breaks or unreadable colours fail the task even if the script passes.
- [ ] **Step 5: Thumbnail** `node scripts/theme-thumbs.mjs <slug>`.
- [ ] **Step 6: Commit** `feat(themes): add <Name> (from beautiful-html-templates)`, without the generated `packages/deck/src/*.generated.ts` (parallel ports would conflict on them; Task 13 regenerates once).

### Task 13: Batch review and deploy

- [ ] **Step 1:** `npm test`, `npm run lint:themes`, `npm run build -w web` all pass.
- [ ] **Step 2:** Show the user the 8 themes' desktop and phone screenshots (paths in the scratchpad) and the picker. **Wait for their OK**; fix or drop any theme they reject.
- [ ] **Step 3:** Run `npm run gen -w @webdeck/deck` and commit the regenerated `packages/deck/src/*.generated.ts` (they must include all new themes). Revert `apps/web/AGENTS.md` if `next dev` rewrote it. ~~Push `main` and wait for the Vercel deployment.~~ No longer valid: a push to `main` releases nothing. Release as `docs/deploy-vercel.md` says.

Batches 2–4 reuse Tasks 5–12 with the slugs listed in the spec, then Task 13.
