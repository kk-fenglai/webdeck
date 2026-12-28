// Translation of a deck's Markdown into another language (PRD 5.3).
import { eq } from "drizzle-orm";
import { cellText, codeLines, NOTES, tableCells } from "@webdeck/deck";
import { db } from "@/lib/db";
import { glossary } from "@/lib/db/schema";
import { AiFailure, describeAiError, structured, MODEL, MOCK, logRun, type Usage } from "./client";
import { Translation } from "./schemas";
import { hasWords, lockProtected, NOT_WORDS, unlockProtected } from "./protect";

/** A line of the deck with \u0000id\u0000 where the translation of a segment goes; in a `row` of a table those are cells. */
type Line = { text: string; row?: true };

/** Splits Markdown into translatable segments; code, comments and settings other than the title are kept as they are. */
function segment(markdown: string) {
  // every line end the renderer knows, so that a page stored with those of Windows reads the same
  const lines = markdown.split(/\r\n?|\n/);
  const segs: { id: number; text: string }[] = [];
  const template: Line[] = [];
  const keep = (text: string) => { template.push({ text }); };
  const slot = (text: string) => { const id = segs.length; segs.push({ id, text }); return `\u0000${id}\u0000`; };
  const code = codeLines(lines);
  const tables = tableCells(lines);
  let fm = 0;
  lines.forEach((line, i) => {
    if (/^---\s*$/.test(line) && fm < 2 && (fm === 1 || template.length === 0)) { fm++; keep(line); return; }
    if (fm === 1) { // frontmatter: translate only title
      const m = line.match(/^title:\s*([^]*)$/); keep(m ? `title: ${slot(m[1])}` : line); return;
    }
    if (code[i] || NOTES.test(line) || /^\s*$/.test(line) || /^---\s*$/.test(line) || /^<!--/.test(line) || /^\s*\|?\s*(---\s*\|?\s*)+$/.test(line)) { keep(line); return; }
    const cells = tables[i];
    if (cells) {
      let text = "";
      let end = 0;
      for (const [from, to] of cells) {
        // without a | before it, a first cell that begins like a list or a heading would end the table
        text += line.slice(end, from) + (end === 0 && !line.slice(0, from).includes("|") ? "| " : "");
        if (to > from) text += slot(line.slice(from, to));
        end = to;
      }
      template.push({ text: text + line.slice(end), row: true });
      return;
    }
    // keep Markdown prefix (#, -, 1., >) and translate the rest
    const m = line.match(/^(\s*(?:#{1,6}\s+|[-*]\s+|\d+\.\s+|>\s+)?)([^]*)$/)!;
    keep(`${m[1]}${slot(m[2])}`);
  });
  return { segs, template };
}
/** The texts of a page that a translation translates; `untranslated` counts them from 0. */
export const translatableTexts = (markdown: string) => segment(markdown).segs.map((s) => s.text);

const LETTER = String.raw`[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{N}_]`;
/** A word as a pattern. Where it starts or ends with a letter it is not found inside a longer word; Chinese has no spaces to tell by. */
const whole = (word: string) => `(?<!${LETTER}(?=${LETTER}))${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!(?<=${LETTER})${LETTER})`;

/**
 * Puts the glossary's words into the translation of one text, for those the AI left. It goes over the text once and takes the
 * longest word first, so a word that was put in, or is there already, is not taken for another.
 */
function glossaryWords(terms: Map<string, string>): (text: string) => string {
  const fixed = new Set(terms.values());
  const words = [...new Set([...terms].flat())].filter(Boolean).sort((a, b) => b.length - a.length);
  if (!words.length) return (text) => text;
  const found = new RegExp(`${NOT_WORDS}|(${words.map(whole).join("|")})`, "gu");
  return (text) => text.replace(found, (all: string, word?: string) => (word === undefined || fixed.has(word) ? all : terms.get(word)!));
}

function reassemble(template: Line[], map: Map<number, string>) {
  const fill = (text: string, write: (translated: string) => string) => text.replace(/\u0000(\d+)\u0000/g, (_, id) => write(map.get(+id) ?? ""));
  return template.map(({ text, row }) => fill(text, row ? cellText : (t) => t)).join("\n");
}

/** `untranslated` are the texts that have words and kept their original, because the AI gave no translation that can be used. */
export async function translateMarkdown(opts: { orgId: string; deckId: string; userId: string; markdown: string; from: string; to: string; signal: AbortSignal }) {
  const terms = await db.select().from(glossary).where(eq(glossary.orgId, opts.orgId));
  const { segs, template } = segment(opts.markdown);
  // lock numbers, links and other protected tokens behind ⟦n⟧ markers so the model cannot alter them
  const locked: string[] = [];
  const glossaryMap = new Map(terms.map((t) => [t.term, t.translations[opts.to] || t.term]));
  const prepared = segs.map((s) => ({ id: s.id, text: lockProtected(s.text, locked) }));
  const started = Date.now();
  try {
    let out: { id: number; text: string }[]; let usage: Usage | null = null; let provider = MODEL;
    if (MOCK) { out = prepared.map((s) => ({ id: s.id, text: `[${opts.to}] ${s.text}` })); provider = "mock"; }
    else {
      const r = await structured(Translation, {
        name: "translation", maxTokens: 16000,
        system: translateSystem(opts.from, opts.to, [...glossaryMap.entries()]),
        user: JSON.stringify({ segments: prepared }), signal: opts.signal,
      });
      out = r.parsed.segments; usage = r.usage;
    }
    const answers = new Map(out.map((s) => [s.id, s.text]));
    const putIn = glossaryWords(glossaryMap);
    const map = new Map<number, string>();
    const untranslated: number[] = [];
    for (const { id, text } of prepared) {
      const translated = unlockProtected(text, answers.get(id), locked);
      if (translated === undefined && hasWords(text)) untranslated.push(id);
      map.set(id, translated === undefined ? segs[id].text : putIn(translated));
    }
    const result = reassemble(template, map).replace(/^lang:\s*.*$/m, `lang: ${opts.to}`);
    await logRun({ orgId: opts.orgId, deckId: opts.deckId, userId: opts.userId, kind: "translate", input: { from: opts.from, to: opts.to, segments: segs.length }, model: provider, usage, durationMs: Date.now() - started, status: "ok" });
    return { markdown: result, provider, untranslated };
  } catch (e) {
    const reason = describeAiError(e, { stage: "translate", deck: opts.deckId, afterMs: Date.now() - started });
    await logRun({ orgId: opts.orgId, deckId: opts.deckId, userId: opts.userId, kind: "translate", input: { from: opts.from, to: opts.to }, durationMs: Date.now() - started, status: "failed", error: reason });
    throw new AiFailure(reason);
  }
}

function translateSystem(from: string, to: string, gl: [string, string][]) {
  return `You translate segments of a business slide deck from ${from} to ${to}.
Return every segment id with its translation. Keep markers like ⟦3⟧ exactly where they are — they stand for numbers, data values, links and protected terms. Do not translate or alter them.
Keep Markdown inline formatting. Use the register of a professional business document in ${to}.${gl.length ? `\nGlossary (always render the left side as the right side): ${gl.map(([a, b]) => `${a} → ${b}`).join("; ")}` : ""}`;
}
