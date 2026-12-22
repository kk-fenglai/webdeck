# Free page questions (survey) design

Decided by the user on 2026-12-19.

## Goal

A published Free page (kind "page") can ask its readers single-choice and multiple-choice questions. The reader gives their name, answers, and submits; they may change answers and submit again. The page owner sees, in the page studio, how many people picked each option (each name's latest submission) and the full history of submissions.

## Constraints

- The page document stays in its sandbox. `pageCsp` (connect-src 'none', form-action 'none', no allow-same-origin) does not change.
- Answers leave through the trusted wrapper: the frame posts a message to its parent, the wrapper checks it came from its own frame and posts it to a WebDeck route on its own origin (the wrapper CSP already allows connect-src 'self').
- Neon free plan: one small table, capped rows, no new services. Rate limiting uses that table.

## Markup contract (what the AI writes)

```html
<div data-wd-survey>
  <fieldset data-wd-question="budget">
    <legend>Which budget should we go with?</legend>
    <label><input type="radio" name="budget" value="low"> 50k</label>
    <label><input type="radio" name="budget" value="high"> 120k</label>
  </fieldset>
  <fieldset data-wd-question="channels">
    <legend>Which channels? (pick any)</legend>
    <label><input type="checkbox" name="channels" value="email"> Email</label>
    <label><input type="checkbox" name="channels" value="ads"> Ads</label>
  </fieldset>
</div>
```

- A question is a `<fieldset data-wd-question="id">`. Its type comes from its inputs: radio means single choice, checkbox means multiple choice.
- The question text is the `<legend>`; an option's text is its enclosing `<label>`.
- ids and values: `[a-z0-9_-]{1,40}`. Fieldsets do not nest.
- The AI writes no name field and no submit button. WebDeck adds them at the end of `[data-wd-survey]` (or after the last question when there is no container), in the page's language (`<html lang>`), so name-before-submit is enforced in one place.

## Data shape

```ts
type Question = { id: string; text: string; multiple: boolean; options: { value: string; label: string }[] };
type Answers = Record<string, string[]>;               // question id → chosen option values
type Submission = { name: string; answers: Answers };
```

`lib/pages/survey.ts` holds the pure parts: `parseQuestions(html)`, `parseSubmission(body, questions)` (the boundary parser, returns a typed result or an error code), `tally(questions, rows)` and the frame runtime script.

## Storage

`page_responses`: id, deck_id (fk, cascade), version (published version answered), name, answers jsonb, ip_hash, created_at. Index (deck_id, created_at). Keyed by deck so re-publishing or a new link keeps the answers.

## Route

`POST /p/<slug>/answers` (under `/p/<slug>` so the password gate cookie, path `/p/<slug>`, reaches it). Accepts only a live publication of a page, passes the same password / email gates as the reader, validates against the questions of the published version, caps the body (16 KB), the name (60 chars) and the answers, and rate-limits per IP hash per page (10 per 10 minutes) with a total cap per page.

## Owner view

A third studio panel "回答 / Answers", shown only where the analytics panel is (people who can edit). Per question: option counts over each name's latest submission (names compared trimmed, spaces collapsed, case-insensitive). Below: every submission, newest first, with name, time and answers.
