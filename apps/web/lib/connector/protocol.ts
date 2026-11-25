// The Claude connector as an MCP server: tool definitions and JSON-RPC handling. Stateless: every request stands alone.
import { z } from "zod";
import { themeIndex } from "@webdeck/deck";
import type { Membership } from "@/lib/tenant";
import { BANNED_PHRASES } from "@/lib/ai/style-rules";
import { ConnectorError, MAX_SLIDES } from "./content";
import { createPage, listPages, publishPage, readPage, updatePage } from "./pages";

const PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];

const Value = z.object({
  key: z.string().describe("lowercase letters, digits and underscores"),
  label: z.string().describe("what the number is, in the page's language"),
  value: z.union([z.number(), z.string()]),
  unit: z.string().optional().describe('shown after the value, e.g. "%" or "元"'),
  derived: z.object({ op: z.enum(["sum", "diff", "product", "pct_change", "ratio", "avg"]), of: z.array(z.string()) }).optional()
    .describe("for a number worked out from other values: the server recomputes it. diff is of[0]-of[1], pct_change is (of[0]-of[1])/of[1] in percent, ratio is of[0]/of[1]"),
});
const Chart = z.object({
  key: z.string(), type: z.enum(["bar", "line", "table"]), title: z.string().optional(), categories: z.array(z.string()),
  series: z.array(z.object({ name: z.string(), valueKeys: z.array(z.string()).describe("one value key per category") })),
});
const Slides = z.array(z.string()).describe("the page's slides in order, one Markdown string each; never separate slides with ---");
const Theme = z.string().optional().describe("a theme slug from this server's instructions; omit to keep the default");

type Tool<S extends z.ZodType> = { name: string; description: string; input: S; run: (m: Membership, args: z.infer<S>) => Promise<unknown> };
const tool = <S extends z.ZodType>(t: Tool<S>) => t as unknown as Tool<z.ZodType>;

const TOOLS = [
  tool({
    name: "list_pages", description: "Lists the WebDeck pages the user created, newest first, with each page's id.",
    input: z.object({}), run: (m) => listPages(m),
  }),
  tool({
    name: "read_page", description: "Returns one page: its slides as Markdown, its values and charts, and the revision that update_page needs. Always read a page before changing it.",
    input: z.object({ id: z.string() }), run: (m, a) => readPage(m, a.id),
  }),
  tool({
    name: "create_page",
    description: "Creates a new private WebDeck page from content you write, and returns its id and the link to open it in WebDeck. Only the user can see it until it is published.",
    input: z.object({ title: z.string(), slides: Slides, theme: Theme, values: z.array(Value).optional(), charts: z.array(Chart).optional() }),
    run: (m, a) => createPage(m, a),
  }),
  tool({
    name: "update_page",
    description: 'Changes a page and saves it as a new version. Pass the revision from read_page. Give "slides" to replace the whole page or "slide" to replace one slide; values and charts you pass are added or replaced by key.',
    input: z.object({
      id: z.string(), revision: z.string(), title: z.string().optional(), theme: Theme, slides: Slides.optional(),
      slide: z.object({ number: z.number().int().describe("1 for the first slide"), markdown: z.string() }).optional(),
      values: z.array(Value).optional(), charts: z.array(Chart).optional(),
    }),
    run: (m, a) => updatePage(m, a),
  }),
  tool({
    name: "publish_page",
    description: "Publishes the page's current content to a public link that anyone with the link can open, and returns the link. Call this only when the user has asked, in so many words, to publish.",
    input: z.object({ id: z.string() }), run: (m, a) => publishPage(m, a.id),
  }),
];

export const INSTRUCTIONS = `WebDeck turns Markdown slides into a web page a reader scrolls through, which can also be presented slide by slide and exported to PDF. Use these tools when the user wants what you have discussed made into a page, a report or a deck.

How to work
- Write the content yourself from the conversation, then call create_page straight away; do not ask the user to approve an outline first. Afterwards give them the studio_url and one sentence on how the page is organised.
- To change a page: read_page, then update_page with the revision you were given. If it is refused because the page changed, read it again.
- New pages are private. Publish only when the user asks to, with publish_page. After changing a published page, tell the user its public link still shows the old version until they ask you to publish again.

Writing the slides
- Work out what the content is (a summary, an introduction, a plan, a how-to …) and choose the sections it needs. At most ${MAX_SLIDES} slides.
- Open with a cover: a first line "<!-- .class: cover -->", then an h1 title, then one line under it.
- Every other slide starts with an h2 headline that states its point, followed by 1 to 3 short lines, or one table, or one chart. If it does not fit, split it into two slides. No paragraphs.
- A slide may start with "<!-- .class: split -->" (two columns, each opened by an h3) or "<!-- .class: center -->" (a single statement).
- Speaker notes are optional: put them after a line containing only "???" at the end of a slide.
- Write in the language of the conversation.

Facts
- Write only what the conversation established. A number, name, date or reason it did not give is written as a placeholder the user fills in later: [[To confirm: what is missing]], or [[待补充：缺什么]] in a Chinese page. Never fill a gap with a guess.
- A number may be written as plain text. To let the user correct it in one place, or to chart it, define it in "values" and write {{v:key}} where it appears. A number you calculate is a value with "derived", so the server computes it. A value's unit is shown with it, so do not write the unit again after {{v:key}}.
- A chart is defined in "charts" and placed with {{chart:key}} alone on a line.

Voice
- Specific, short, plain. No emoji, no exclamation marks.
- Never use these phrases or close variants: ${BANNED_PHRASES.join(", ")}.

Themes: ${themeIndex.map((t) => `${t.slug} (${t.tagline})`).join("; ")}.`;

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
const result = (id: Rpc["id"], value: unknown) => ({ jsonrpc: "2.0" as const, id: id ?? null, result: value });
const failure = (id: Rpc["id"], code: number, message: string) => ({ jsonrpc: "2.0" as const, id: id ?? null, error: { code, message } });
const text = (value: string, isError = false) => ({ content: [{ type: "text" as const, text: value }], ...(isError ? { isError: true } : {}) });

/** Answers one JSON-RPC message as `m`. Null for a notification, which gets no answer. */
export async function answer(msg: Rpc, m: Membership): Promise<object | null> {
  if (msg.id === undefined || msg.id === null) return null;
  switch (msg.method) {
    case "initialize": {
      const asked = String(msg.params?.protocolVersion ?? "");
      return result(msg.id, {
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: {} }, serverInfo: { name: "webdeck", title: "WebDeck", version: "1.0.0" }, instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return result(msg.id, {});
    case "tools/list":
      return result(msg.id, { tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: z.toJSONSchema(t.input) })) });
    case "tools/call": {
      const found = TOOLS.find((t) => t.name === msg.params?.name);
      if (!found) return failure(msg.id, -32602, `Unknown tool: ${String(msg.params?.name)}`);
      const args = found.input.safeParse(msg.params?.arguments ?? {});
      if (!args.success) return result(msg.id, text(`The arguments do not fit this tool: ${z.prettifyError(args.error)}`, true));
      try {
        return result(msg.id, text(JSON.stringify(await found.run(m, args.data), null, 2)));
      } catch (e) {
        if (e instanceof ConnectorError) return result(msg.id, text(e.message, true));
        console.error("[webdeck] connector", found.name, e);
        return result(msg.id, text("WebDeck could not do this because of an internal error. Nothing was saved.", true));
      }
    }
    default:
      return failure(msg.id, -32601, `Method not found: ${String(msg.method)}`);
  }
}
