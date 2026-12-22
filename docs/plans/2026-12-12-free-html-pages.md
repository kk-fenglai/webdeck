# 自由页面（Free HTML Pages）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a third project kind, `page`, where the model composes a whole free-form HTML page, later edits arrive as targeted replacements (full rewrite as fallback), images come from uploads or Nano Banana 3, the page renders in a sandboxed iframe, and one person edits at a time.

**Architecture:** Pure modules under `apps/web/lib/pages/` (patching, image slots, frame document, lock rules, signed image URLs) carry the logic and the tests. A page turn (`lib/pages/run-page-turn.ts`) wires them to the existing AI client, storage and versioning, and is served over SSE like the report chat. Pages reuse the report permission model (department space + grants) plus the proposal publish flow; the reader wraps the page in a sandboxed iframe and reuses the existing tracker.

**Tech Stack:** Next.js 16 (apps/web, read `apps/web/AGENTS.md` first: this Next.js differs from what you know), Drizzle + Neon Postgres, Auth.js, OpenAI SDK against OpenRouter, Cloudflare R2 via `lib/storage.ts`, `node:test` + tsx.

**Spec:** `docs/specs/2026-12-12-free-html-pages-design.md`

## Global Constraints

- Vercel Hobby: every route's `maxDuration` ≤ 300.
- Stay inside free tiers: images go to R2 through `putObject`, never into Postgres rows; no new paid service, no new domain.
- Text model: `MODEL` from `lib/ai/client.ts`. Image model: new env `OPENAI_IMAGE_MODEL`, default `google/gemini-nano-banana-3`.
- `WEBDECK_AI_MOCK=1` calls no model: fixed sample page, fixed placeholder PNG.
- At most 6 generated images per turn (`MAX_IMAGES_PER_TURN = 6`); lock lifetime 5 minutes (`LOCK_TTL_MS = 5 * 60_000`).
- Page scripts get no cookies and cannot call WebDeck: iframe `sandbox` never includes `allow-same-origin`.
- UI copy: Chinese source strings as keys, English in `lib/i18n/dict/*.ts`; `dictConflicts()` must return `[]`. Email/HTML snippets follow theme-lint (`npm run check:theme` in apps/web passes).
- Do not read or edit `.env*`. Document new env vars in `README.md` and `docs/deploy-vercel.md` only.
- Tests run with: `TSX_TSCONFIG_PATH=apps/web/tsconfig.json node --import tsx --test "packages/**/*.test.ts" "apps/web/lib/**/*.test.ts"` from the repo root (bash; `npm test` breaks on Windows).
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A replacement whose `find` text appears twice (e.g. two identical buttons): must not patch the wrong one; whole batch falls back to rewrite. (Task 1)
2. Model output that is not a full document (a fragment, or prose around a ```html fence): must be unwrapped or rejected, never saved as a broken page. (Task 1)
3. The page's own `<script src="https://…">` or `fetch()` to another host: blocked by CSP, and the page still renders. (Task 3)
4. A request that dies mid-turn (tab closed, model timeout): nothing saved, lock released or expired within 5 minutes, next person can edit. (Tasks 4, 7)
5. A published page whose image URL is opened after the signature expired, or by someone without access: 403/404, never the raw R2 object. (Task 6)

---

## File Structure

| File | Responsibility |
| --- | --- |
| `apps/web/lib/pages/patch.ts` (+test) | apply replacement batches; extract a full HTML document from model output |
| `apps/web/lib/pages/slots.ts` (+test) | find image placeholders, fill them with stored image ids, list AI images |
| `apps/web/lib/pages/frame.ts` (+test) | build the sandboxed `srcdoc` document and the outer wrapper page |
| `apps/web/lib/pages/lock.ts` (+test) | pure lock rules + db acquire/release |
| `apps/web/lib/pages/image-url.ts` (+test) | sign/verify short-lived image tokens |
| `apps/web/lib/ai/image.ts` | call the image model, mock in MOCK mode |
| `apps/web/lib/ai/page.ts` | prompts and model calls for first draft / edit |
| `apps/web/lib/pages/images.ts` | generate + store images for a turn |
| `apps/web/lib/pages/run-page-turn.ts` (+test with fake io) | one chat turn end to end |
| `apps/web/app/api/pages/[id]/chat/route.ts` | SSE endpoint |
| `apps/web/app/api/pages/img/[token]/route.ts` | serve images |
| `apps/web/app/api/pages/[id]/lock/route.ts` | lock status for polling |
| `apps/web/app/(studio)/pages/[id]/page.tsx`, `apps/web/components/page-studio.tsx` | studio |
| `apps/web/app/(admin)/pages/actions.ts`, `apps/web/app/(admin)/pages/new/page.tsx` | create, info, publish, share, delete |

---

### Task 1: Patch engine and document extraction

**Files:**
- Create: `apps/web/lib/pages/patch.ts`
- Test: `apps/web/lib/pages/patch.test.ts`

**Interfaces:**
- Produces:
  - `type Edit = { find: string; replace: string }`
  - `applyEdits(html: string, edits: Edit[]): { ok: true; html: string } | { ok: false; reason: "missing" | "ambiguous" | "empty"; index: number }`
  - `extractDocument(output: string): string | null`

- [ ] **Step 1: Write the failing tests**

```ts
test("applies edits in order", () => {
  const r = applyEdits("<h1>Hi</h1><p>a</p>", [{ find: "<h1>Hi</h1>", replace: "<h1 style=\"color:blue\">Hi</h1>" }, { find: "<p>a</p>", replace: "<p>b</p>" }]);
  assert.deepEqual(r, { ok: true, html: "<h1 style=\"color:blue\">Hi</h1><p>b</p>" });
});
test("a find that occurs twice rejects the whole batch", () => {
  assert.deepEqual(applyEdits("<b>x</b><b>x</b>", [{ find: "<b>x</b>", replace: "y" }]), { ok: false, reason: "ambiguous", index: 0 });
});
test("a find made ambiguous by an earlier edit is caught", () => {
  assert.equal(applyEdits("<i>a</i><i>b</i>", [{ find: "<i>b</i>", replace: "<i>a</i>" }, { find: "<i>a</i>", replace: "z" }]).ok, false);
});
test("missing and empty finds fail", () => {
  assert.equal((applyEdits("abc", [{ find: "zzz", replace: "" }]) as { reason: string }).reason, "missing");
  assert.equal((applyEdits("abc", [{ find: "", replace: "x" }]) as { reason: string }).reason, "empty");
});
test("extractDocument unwraps a fenced document and rejects fragments", () => {
  assert.equal(extractDocument("Here:\n```html\n<!DOCTYPE html><html><body>x</body></html>\n```"), "<!DOCTYPE html><html><body>x</body></html>");
  assert.equal(extractDocument("<div>only a fragment</div>"), null);
});
```

- [ ] **Step 2: Run tests, expect FAIL (module not found).**
- [ ] **Step 3: Implement `applyEdits` and `extractDocument` in `lib/pages/patch.ts`.** Count occurrences against the html as it stands after the previous edits. `extractDocument` returns the trimmed text from the first `<!DOCTYPE html` or `<html` through the last `</html>`, case-insensitive; null when either end is missing.
- [ ] **Step 4: Run tests, expect PASS.**
- [ ] **Step 5: Commit** `feat(pages): replacement batches and document extraction`.

### Task 2: Image slots

**Files:**
- Create: `apps/web/lib/pages/slots.ts`
- Test: `apps/web/lib/pages/slots.test.ts`

**Interfaces:**
- Produces:
  - Placeholder the model writes for a generated image: `<img data-wd-gen="<prompt>" data-wd-aspect="16:9" alt="…">`. For an uploaded image: `<img data-wd-file="<knowledgeFileId>" alt="…">`.
  - Stored form after filling: `<img data-wd-img="<pageImageId>" [data-wd-ai] alt="…">` (no `src`; added at render time by Task 3).
  - `type Slot = { index: number; tag: string } & ({ kind: "gen"; prompt: string; aspect: Aspect } | { kind: "file"; fileId: string })`
  - `type Aspect = "1:1" | "4:3" | "3:4" | "16:9" | "9:16"` (anything else → `"16:9"`)
  - `findSlots(html: string): Slot[]`
  - `fillSlots(html: string, filled: Map<number, { imageId: string; ai: boolean }>): string` (slots not in the map stay as they are)
  - `aiImageIds(html: string): string[]`, `allImageIds(html: string): string[]`

- [ ] **Step 1: Write the failing tests** — `findSlots` returns one gen slot (prompt, aspect) and one file slot from a page with both, in document order; HTML entities in `data-wd-gen` are decoded; `fillSlots` replaces exactly the given slots and leaves an unfilled gen slot untouched; a filled AI slot has `data-wd-ai`; `aiImageIds` lists only AI images; unknown aspect becomes `"16:9"`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement with a regex over `<img\b[^>]*>` tags** (no DOM library in the server bundle); keep every other attribute of the tag (alt, class, style), drop `data-wd-gen`/`data-wd-aspect`/`data-wd-file` and any `src` when filling.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** `feat(pages): image placeholders`.

### Task 3: Sandboxed frame

**Files:**
- Create: `apps/web/lib/pages/frame.ts`
- Test: `apps/web/lib/pages/frame.test.ts`

**Interfaces:**
- Consumes: `allImageIds` (Task 2).
- Produces:
  - `pageDocument(source: string, imageUrl: (id: string) => string, opts: { badges: boolean }): string` — the srcdoc: sets each `data-wd-img` tag's `src`; injects as first child of `<head>` a CSP meta `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src <app origin> data: blob:; media-src <app origin>; connect-src 'none'; form-action 'none'`; removes `<script src=…>` tags; appends before `</body>` the height reporter (posts `{type:"wd:height", h}` to parent on load, resize and via `ResizeObserver`); when `badges` is true, also a style rule that overlays an "AI 生成" corner label on `img[data-wd-ai]` wrappers.
  - `frameWrapper(o: { title: string; lang: string; srcdoc: string; head?: string }): string` — a full HTML page: `<iframe sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" srcdoc="…" style="width:100%;border:0;display:block">`, a listener that sets iframe height from `wd:height` messages whose `event.source` is that iframe, and `window.dispatchEvent(new CustomEvent("webdeck:slidechange",{detail:{index:0}}))` on load so the existing tracker counts the whole page as slide 1 (dwell and `maxScroll` then work unchanged).

- [ ] **Step 1: Write the failing tests** — sandbox attribute present and does not contain `allow-same-origin`; CSP meta is the first element in head and contains `connect-src 'none'`; `<script src="https://x.test/a.js"></script>` is gone while inline `<script>` stays; `data-wd-img="abc"` gets `src` from `imageUrl("abc")`; srcdoc is attribute-escaped (a `"` in the source cannot close the attribute); badge CSS only when `badges: true`; wrapper dispatches `webdeck:slidechange`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** App origin comes from `appUrl("")` in `lib/urls.ts`. Escape srcdoc with the existing `esc` from `@webdeck/deck`.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** `feat(pages): sandboxed frame document`.

### Task 4: Schema, migration and lock

**Files:**
- Modify: `apps/web/lib/db/schema.ts` (decks.kind union, decks lock columns, new `pageImages` table)
- Create: `apps/web/drizzle/0008_free_pages.sql` + meta (via `npx drizzle-kit generate --name free_pages` in apps/web)
- Create: `apps/web/lib/pages/lock.ts`, Test: `apps/web/lib/pages/lock.test.ts`

**Interfaces:**
- Produces:
  - `decks.kind`: `"proposal" | "report" | "page"`; `decks.lockedBy: text | null` (user id), `decks.lockedUntil: timestamp | null`.
  - `pageImages` table `page_images`: `id` text pk uuid, `orgId` text not null, `deckId` text → decks cascade, `key` text not null (R2 key), `mime` text not null, `source` `"upload" | "ai"` not null, `prompt` text null, `createdBy` text → users, `createdAt` timestamp default now; index on `(orgId, createdAt)` for the monthly count.
  - `LOCK_TTL_MS = 5 * 60_000`
  - `lockState(row: { lockedBy: string | null; lockedUntil: Date | null }, me: string, now: Date): "free" | "mine" | { heldBy: string }` (expired counts as free)
  - `acquireLock(deckId: string, userId: string, now?: Date): Promise<boolean>` — one conditional `UPDATE … WHERE id = $1 AND (locked_by IS NULL OR locked_until < now OR locked_by = $user)` returning rows.
  - `releaseLock(deckId: string, userId: string): Promise<void>` — clears only if held by userId.

- [ ] **Step 1: Write the failing tests for `lockState`** — free when null; free when expired; mine when held by me and unexpired; `{ heldBy }` otherwise.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Add schema, generate migration, implement `lock.ts`.** Migration must only add (no drops); check the generated SQL by eye.
- [ ] **Step 4: Run tests, expect PASS; run `npx tsc --noEmit` in apps/web (ignore `.next/` noise), expect no errors.**
- [ ] **Step 5: Commit** `feat(pages): page kind, image table and edit lock`.

### Task 5: Permissions and project lists treat `page` like a report

**Files:**
- Modify: `apps/web/lib/reports/permissions.ts` (every `kind !== "report"` / `kind === "report"` check), `apps/web/lib/projects.ts`, `apps/web/lib/projects-query.ts`, `apps/web/lib/notify.ts`, `apps/web/app/api/projects/[id]/cover/route.ts`
- Create: `apps/web/lib/kinds.ts`
- Test: `apps/web/lib/projects.test.ts` (extend)

**Interfaces:**
- Produces:
  - `spaceKind(kind: string): boolean` — true for `"report"` and `"page"` (the kinds governed by `resolveLevel`).
  - `ProjectFilter.kind` accepts `"page"`; `projectKindLabel` returns `"自由页面"` for it; `projectHref` returns `/pages/<id>` for it.

- [ ] **Step 1: Write failing tests** — `projectHref({ id: "x", kind: "page" }) === "/pages/x"`; `projectKindLabel` of a page card is `"自由页面"`; `selectProjects` with `filter.kind = "page"` keeps only pages.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement `spaceKind` and replace the report-only checks** in the listed files with it (permissions: `resolve`, `levelsFor`, `requireLevel`, `canDownloadReportFile` keeps `"report"` only; cover route: render pages via Task 3's `pageDocument` is out of scope, show the kind's default cover).
- [ ] **Step 4: Run all tests, expect PASS.**
- [ ] **Step 5: Commit** `feat(pages): pages use space permissions and appear in project lists`.

### Task 6: Image generation, storage and serving

**Files:**
- Create: `apps/web/lib/ai/image.ts`, `apps/web/lib/pages/images.ts`, `apps/web/lib/pages/image-url.ts` (+ `image-url.test.ts`), `apps/web/app/api/pages/img/[token]/route.ts`
- Modify: `apps/web/lib/ai/client.ts` (export `IMAGE_MODEL`; `logRun` kind union adds `"page"` and `"image"`)

**Interfaces:**
- Consumes: `findSlots`, `fillSlots` (Task 2); `pageImages` (Task 4); `putObject`, `getObject` (`lib/storage.ts`).
- Produces:
  - `IMAGE_MODEL = process.env.OPENAI_IMAGE_MODEL ?? "google/gemini-nano-banana-3"`
  - `generateImage(prompt: string, aspect: Aspect, signal: AbortSignal): Promise<{ data: Uint8Array; mime: string }>` — chat completion with `modalities: ["image", "text"]` and `image_config: { aspect_ratio }`; reads the first `message.images[].image_url.url` data URL. MOCK: a fixed small PNG.
  - `MAX_IMAGES_PER_TURN = 6`
  - `resolveImages(o: { html: string; deck: { id: string; orgId: string }; userId: string; signal: AbortSignal }): Promise<{ html: string; generated: number; uploaded: number; leftover: number; failed: number }>` — file slots: copy the knowledge file's bytes (must belong to the org) into a `page_images` row with `source: "upload"`; gen slots: up to 6 in parallel, `source: "ai"`; a failed image leaves its slot unfilled and counts in `failed`.
  - `signImageToken(imageId: string, ttlMs: number): Promise<string>` / `verifyImageToken(token: string, now?: number): Promise<string | null>` — HMAC with `AUTH_SECRET`, same pattern as `signPut`/`verifyPut` in `lib/upload-ticket.ts`. Studio preview TTL 1 h; published page TTL 24 h (the reader re-signs on every load).
  - `GET /api/pages/img/[token]` → verifies, loads the `page_images` row, streams `getObject(key)` with its mime and `cache-control: private, max-age=3600`; 404 on bad/expired token or missing row.

- [ ] **Step 1: Write failing tests for `image-url.ts`** — round trip returns the id; expired token returns null; tampered token returns null.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement the four files.** Before writing `generateImage`, check OpenRouter's image-generation request/response shape against its current docs; if the shape differs from the above, follow the docs and note it in the commit.
- [ ] **Step 4: Run tests, expect PASS. With `WEBDECK_AI_MOCK=1`, a one-off script in the scratchpad calls `resolveImages` on a two-slot page against the local DB and prints the counts; expect `generated: 1, uploaded: 1` (needs a knowledge file; if the local DB has none, generate two gen slots and expect `generated: 2`).**
- [ ] **Step 5: Commit** `feat(pages): image generation, storage and signed serving`.

### Task 7: Page turn and chat endpoint

**Files:**
- Create: `apps/web/lib/ai/page.ts`, `apps/web/lib/pages/run-page-turn.ts`, `apps/web/lib/pages/run-page-turn.test.ts`, `apps/web/app/api/pages/[id]/chat/route.ts`, `apps/web/app/api/pages/[id]/lock/route.ts`
- Modify: `apps/web/lib/publish.ts` (add `createPageVersion`)

**Interfaces:**
- Consumes: Tasks 1, 2, 4, 6; `deckMessages`; `requireLevel(…, "edit")`.
- Produces:
  - `draftPage(o: { message: string; attachments: { id: string; name: string; text: string; isImage: boolean }[]; signal: AbortSignal }): AsyncGenerator<string | StreamEnd>` — streams a full HTML document. System prompt states: one self-contained HTML document; inline CSS and inline scripts only; Google Fonts allowed; image placeholders exactly as in Task 2; uploaded images referenced by id; only facts from the message and attachments, missing facts as visible `[[待补充：…]]` text; language of the message.
  - `editPage(o: { html: string; message: string; attachments: …same…; signal: AbortSignal }): Promise<{ mode: "patch"; edits: Edit[]; reply: string } | { mode: "rewrite"; reply: string }>` — via `structured()` with a zod schema; "rewrite" means "call draft-style rewrite next".
  - `rewritePage(o: { html: string; message: string; attachments; signal }): AsyncGenerator<string | StreamEnd>`
  - `createPageVersion(deck: Deck, html: string, userId: string, note: string): Promise<{ versionId: string; version: number }>` — stores `markdown: ""`, `html: source`, `slideTitles: [title]`; updates `decks.currentVersionId`, `decks.updatedAt`; title taken from the document `<title>` when the deck still has its provisional title.
  - `runPageTurn(o: { deck; userId; message; attachments; signal; onEvent: (e: PageEvent) => void }, io?: PageTurnIo): Promise<{ status: "saved"; versionId: string } | { status: "failed"; message: string } | { status: "aborted" }>`
  - `type PageEvent = { type: "progress"; chars: number } | { type: "images"; generated: number; leftover: number; failed: number } | { type: "reply"; text: string } | { type: "done"; versionId: string } | { type: "error"; message: string }`
  - `PageTurnIo = { draft; edit; rewrite; resolveImages; save: typeof createPageVersion; acquire: typeof acquireLock; release: typeof releaseLock; log: typeof logRun }` — injected so the test runs without DB or model.
  - Flow: acquire lock (fail → `failed` with "{name} 正在让 AI 修改，请稍等"); first turn when the deck has no version → draft; otherwise edit → `applyEdits`, on `ok: false` or `mode: "rewrite"` → rewrite (once); `extractDocument` on streamed output (null → failed "AI 没有写出完整的页面，请再试一次"); `resolveImages`; save; release lock in `finally`. A message matching "补上/生成剩下的图" needs no special path: leftover gen slots are still in the html and `resolveImages` fills them on any turn.
  - `POST /api/pages/[id]/chat` — same shape as `app/api/reports/[id]/chat/route.ts` (deck must be `kind === "page"`, `requireLevel(..., "edit")`, store user message in `deck_messages`, SSE events named after `PageEvent.type`, `maxDuration = 300`).
  - `GET /api/pages/[id]/lock` → `{ state: "free" | "mine" | "held", name?: string, versionId: string | null }` for the studio to poll (requires `view`).

- [ ] **Step 1: Write failing tests for `runPageTurn` with fake io** — first turn calls draft and saves; edit with valid edits saves the patched html without calling rewrite; edit whose edit is ambiguous calls rewrite exactly once; rewrite output without `</html>` fails and saves nothing; lock held by someone else fails without calling the model; lock is released after success, after failure and after a thrown error; aborted signal saves nothing.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement `lib/ai/page.ts`, `run-page-turn.ts`, `createPageVersion`, both routes.** MOCK mode: draft returns a fixed sample document with one gen slot; edit returns one patch that changes the `<h1>` colour.
- [ ] **Step 4: Run all tests, expect PASS; `npx tsc --noEmit` clean.**
- [ ] **Step 5: Commit** `feat(pages): chat turn with patch-first edits`.

### Task 8: Reader and studio preview

**Files:**
- Modify: `apps/web/app/p/[slug]/route.ts`, `apps/web/lib/publish.ts` (`publishDeck` / `snapshotLanguages` for pages), `apps/web/app/api/decks/[id]/preview/route.ts`
- Test: extend `apps/web/lib/pages/frame.test.ts` only if new pure helpers appear

**Interfaces:**
- Consumes: `pageDocument`, `frameWrapper` (Task 3); `signImageToken` (Task 6).
- Produces:
  - Published page: the publication stores the version's source; `/p/[slug]` for `deck.kind === "page"` returns `frameWrapper({ srcdoc: pageDocument(source, id => appUrl('/api/pages/img/' + token(id, 24h)), { badges: false }) })` with gates, owner detection and the tracker exactly as today. No language switcher for pages.
  - Studio preview: `GET /api/decks/[id]/preview` for pages returns the same wrapper with `badges: true` and 1 h tokens; requires `view`.

- [ ] **Step 1: Implement.** `publishDeck` must snapshot the page's current source unchanged (no Markdown re-render) and must not call `snapshotLanguages` for pages.
- [ ] **Step 2: Verify with MOCK against the local dev server:** create a page through the chat endpoint (curl with a session cookie or through the UI after Task 9), publish, open `/p/<slug>` logged out. Expected: page renders, image loads through `/api/pages/img/…`, response has no `allow-same-origin`, one `visits` row with `max_scroll > 0` and `total_dwell_ms > 0` after scrolling and leaving.
- [ ] **Step 3: Security check:** put `<script>document.title=String(document.cookie.length);fetch('/api/projects').then(()=>document.title='LEAK')</script>` into a page via an edit. Expected in the reader and the preview: title shows `0`, never `LEAK`; browser console shows the CSP block.
- [ ] **Step 4: Commit** `feat(pages): sandboxed reader and studio preview`.

### Task 9: Studio, creation entry and lock UI

**Files:**
- Create: `apps/web/app/(studio)/pages/[id]/page.tsx`, `apps/web/components/page-studio.tsx`, `apps/web/app/(admin)/pages/actions.ts`, `apps/web/app/(admin)/pages/new/page.tsx`
- Modify: `apps/web/lib/studio-kinds.ts` (+ its test), `apps/web/components/home/composer.tsx`, `apps/web/app/(admin)/home/page.tsx`

**Interfaces:**
- Consumes: Tasks 5, 7, 8; `StudioShell`, `PanelComposer`, `MoreMenu`, `Dialog` from `components/studio/`; share dialog and `grant`/`revoke`/`setVisibility`/`loadShare` patterns from `app/(admin)/reports/actions.ts`; publish panel from `app/(studio)/decks/[id]/publish-panel.tsx`; analytics panel from `app/(studio)/decks/[id]/analytics-panel.tsx`.
- Produces:
  - `STUDIO_KINDS.page = { panels: [{ key: "ai", label: "AI" }, { key: "analytics", label: "谁看了" }], more: [versions "版本", info "页面信息", delete "删除"], primary: "发布" }`; `DIALOGS.page = ["publish", "share", "versions", "info"]`.
  - `startPage(input: { title?: string; departmentId?: string | null }): Promise<{ id: string } | { error: string }>`; `publishPage`, `revokePageLink`, `updatePageInfo`, `deletePage`, `restorePageVersion` — mirror the report actions, gated by `publishProblem` / `requireLevel`.
  - Composer: a three-way kind choice (汇报 / 方案 / 自由页面) defaulting to the current behaviour; choosing 自由页面 calls `startPage` and routes to `/pages/<id>` with the first turn in sessionStorage (`saveFirstTurn`). Home "No AI?" line unchanged.
  - Lock UI: while a turn of someone else runs, the composer is disabled with "{name} 正在让 AI 修改"; the studio polls `/api/pages/[id]/lock` every 5 s while held and reloads the preview when `versionId` changes.
  - Analytics panel for pages shows only opens, total time and max scroll depth.

- [ ] **Step 1: Write failing test in `studio-kinds.test.ts`** — `resolveStudioQuery("page", { tab: "analytics" }).panel === "analytics"`; `resolveStudioQuery("page", { tab: "languages" }).dialog === null`.
- [ ] **Step 2: Run, expect FAIL; implement `studio-kinds.ts`; run, expect PASS.**
- [ ] **Step 3: Build the actions, studio page and component, composer choice.**
- [ ] **Step 4: Verify in the browser with MOCK (two accounts):** create from home → first draft appears with an "AI 生成" badge on the image; "标题换成蓝色" → new version, only the h1 changed; account B with edit grant sees the lock message while A's turn runs, then the new version; publish → link opens.
- [ ] **Step 5: Commit** `feat(pages): studio, creation entry and edit lock`.

### Task 10: Image counts in settings, translations, docs, final checks

**Files:**
- Modify: `apps/web/app/(admin)/settings/account/page.tsx` (my count), `apps/web/app/(admin)/settings/page.tsx` (org count, admins only), `apps/web/lib/i18n/dict/*.ts`, `README.md`, `docs/deploy-vercel.md`

**Interfaces:**
- Consumes: `pageImages` (Task 4).
- Produces: `imagesThisMonth(orgId: string, userId?: string): Promise<number>` in `apps/web/lib/pages/images.ts` (counts `source = "ai"` since the first day of the current month, UTC).

- [ ] **Step 1: Add the counts and every new Chinese string's English entry.** Run `node --import tsx -e 'const {dictConflicts}=require("./lib/i18n/dict/index.ts");console.log(dictConflicts())'` in apps/web; expect `[]`.
- [ ] **Step 2: Document `OPENAI_IMAGE_MODEL` in README (AI bullet) and the deploy doc.**
- [ ] **Step 3: Full checks:** tests (all pass), `npx tsc --noEmit` (clean), `npm run check:theme` (pass), `rm -rf apps/web/.next/dev && npx next build` in apps/web (exit 0, lists `/pages/[id]`, `/api/pages/[id]/chat`, `/api/pages/img/[token]`).
- [ ] **Step 4: Commit** `feat(pages): monthly image counts, translations and docs`.

---

## Spec coverage check

| Spec section | Task |
| --- | --- |
| 2 kind next to proposal/report; chat edits; uploads vs AI images; collaboration; one editor at a time; approach 2; report permissions + publish; announce-only images | 4, 5, 6, 7, 9 |
| 3 goals 1–4, non-goals (no translate/theme/PDF/MCP/manual edit) | 7, 8, 9 (none of the non-goals are built) |
| 4 constraints (300 s, free tiers, models, MOCK, i18n) | Global Constraints, 6, 7, 10 |
| 6.1 data | 4 |
| 6.2 first draft, cap 6, prompt rules | 6, 7 |
| 6.3 patch, fallback once, lock + expiry, nothing saved on error | 1, 4, 7 |
| 6.4 sandbox, CSP, height sync, gates, signed image URLs, AI badge in preview only | 3, 6, 8 |
| 6.5 opens / total time / scroll depth | 3 (slidechange), 8, 9 |
| 6.6 studio config | 9 |
| 6.7 counts, no amounts | 7 (reply), 10 |
| 8 verification | 1–4, 6, 7 tests; 8, 9 browser; 10 build |
