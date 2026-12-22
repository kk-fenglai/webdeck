// Translation of a deck's Markdown into another language (PRD 5.3).
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { glossary } from "@/lib/db/schema";
import { AiFailure, describeAiError, newTrace, structured, traceAt, traceInput, MODEL, MOCK, logRun } from "./client";
import { Translation } from "./schemas";
import { lockProtected } from "./protect";

/** Splits Markdown into translatable segments; code, URLs, placeholders' brackets, src chips and glossary terms are protected. */
function segment(markdown: string) {
  const lines = markdown.split("\n");
  const segs: { id: number; text: string }[] = [];
  const template: (string | number)[] = [];
  let fence = false, fm = 0;
  lines.forEach((line) => {
    if (/^---\s*$/.test(line) && fm < 2 && (fm === 1 || template.length === 0)) { fm++; template.push(line); return; }
    if (fm === 1) { // frontmatter: translate only title
      const m = line.match(/^title:\s*(.*)$/); if (m) { const id = segs.length; segs.push({ id, text: m[1] }); template.push(`title: \u0000${id}\u0000`); } else template.push(line); return;
    }
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; template.push(line); return; }
    if (fence || /^\s*$/.test(line) || /^---\s*$/.test(line) || /^<!--/.test(line) || /^\s*\|?\s*(---\s*\|?\s*)+$/.test(line)) { template.push(line); return; }
    // keep Markdown prefix (#, -, 1., |, **) and translate the rest; table rows per cell
    if (line.trim().startsWith("|")) {
      const cells = line.split("|");
      template.push(cells.map((c, k) => { if (k === 0 || k === cells.length - 1 || !c.trim()) return c; const id = segs.length; segs.push({ id, text: c.trim() }); return ` \u0000${id}\u0000 `; }).join("|"));
      return;
    }
    const m = line.match(/^(\s*(?:#{1,6}\s+|[-*]\s+|\d+\.\s+|>\s+)?)(.*)$/)!;
    const id = segs.length; segs.push({ id, text: m[2] }); template.push(`${m[1]}\u0000${id}\u0000`);
  });
  return { segs, template };
}
function reassemble(template: (string | number)[], map: Map<number, string>) {
  return template.map((t) => (typeof t === "string" ? t.replace(/\u0000(\d+)\u0000/g, (_, id) => map.get(+id) ?? "") : "")).join("\n");
}

export async function translateMarkdown(opts: { orgId: string; deckId: string; userId: string; markdown: string; from: string; to: string }) {
  const terms = await db.select().from(glossary).where(eq(glossary.orgId, opts.orgId));
  const { segs, template } = segment(opts.markdown);
  // lock glossary terms and protected tokens behind ⟦n⟧ markers so the model cannot alter them
  const locked: string[] = [];
  const glossaryMap = new Map(terms.map((t) => [t.term, t.translations[opts.to] || t.term]));
  const prepared = segs.map((s) => ({ id: s.id, text: lockProtected(s.text, locked) }));
  const started = Date.now();
  const trace = newTrace();
  try {
    let out: { id: number; text: string }[]; let usage: { input_tokens: number; output_tokens: number } | null = null; let provider = MODEL;
    if (MOCK) { out = prepared.map((s) => ({ id: s.id, text: `[${opts.to}] ${s.text}` })); provider = "mock"; }
    else {
      const r = await structured(Translation, {
        name: "translation", maxTokens: 16000,
        system: translateSystem(opts.from, opts.to, [...glossaryMap.entries()]),
        user: JSON.stringify({ segments: prepared }),
        trace, at: { stage: "translate", deck: opts.deckId },
      });
      out = r.parsed.segments; usage = r.usage;
    }
    const map = new Map<number, string>();
    for (const s of out) map.set(s.id, s.text.replace(/⟦(\d+)⟧/g, (_, n) => locked[+n] ?? ""));
    for (const s of prepared) if (!map.has(s.id)) map.set(s.id, s.text.replace(/⟦(\d+)⟧/g, (_, n) => locked[+n] ?? ""));
    let result = reassemble(template, map).replace(/^lang:\s*.*$/m, `lang: ${opts.to}`);
    for (const [term, fixed] of glossaryMap) if (term !== fixed) result = result.split(term).join(fixed);
    await logRun({ orgId: opts.orgId, deckId: opts.deckId, userId: opts.userId, kind: "translate", input: { from: opts.from, to: opts.to, segments: segs.length, ...traceInput(trace) }, model: provider, usage, durationMs: Date.now() - started, status: "ok" });
    return { markdown: result, provider };
  } catch (e) {
    const reason = describeAiError(e, { stage: "translate", deck: opts.deckId, afterMs: Date.now() - started, ...traceAt(trace) });
    await logRun({ orgId: opts.orgId, deckId: opts.deckId, userId: opts.userId, kind: "translate", input: { from: opts.from, to: opts.to, ...traceInput(trace) }, durationMs: Date.now() - started, status: "failed", error: reason });
    throw new AiFailure(reason);
  }
}

function translateSystem(from: string, to: string, gl: [string, string][]) {
  return `You translate segments of a business slide deck from ${from} to ${to}.
Return every segment id with its translation. Keep markers like ⟦3⟧ exactly where they are — they stand for numbers, data values, links and protected terms. Do not translate or alter them.
Keep Markdown inline formatting. Use the register of a professional business document in ${to}.${gl.length ? `\nGlossary (always render the left side as the right side): ${gl.map(([a, b]) => `${a} → ${b}`).join("; ")}` : ""}`;
}
