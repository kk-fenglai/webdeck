// The Claude connector as an MCP server: tool definitions and JSON-RPC handling. Stateless: every request stands alone.
import { z } from "zod";
import { themeIndex } from "@webdeck/deck";
import { BANNED_PHRASES } from "@/lib/ai/style-rules";
import { MAX_MESSAGE } from "@/lib/reports/run-turn";
import { appUrl } from "@/lib/urls";
import { ConnectorError, MAX_SLIDES } from "./content";
import { POLL, startGeneration, type Caller, type Later } from "./generation";
import { GENERATIONS_PER_HOUR, MAX_SOURCES, MAX_TEXT_CHARS } from "./limits";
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

type Tool<S extends z.ZodType> = { name: string; description: string; input: S; run: (m: Caller, args: z.infer<S>, later: Later) => Promise<unknown> };
const tool = <S extends z.ZodType>(t: Tool<S>) => t as unknown as Tool<z.ZodType>;

const TOOLS = [
  tool({
    name: "list_pages", description: "Lists the WebDeck pages the user created, newest first, with each page's id.",
    input: z.object({}), run: (m) => listPages(m),
  }),
  tool({
    name: "read_page",
    description: 'Returns one page: its status, its slides as Markdown, its values and charts, the sources it was written from, and the revision that update_page needs. Always read a page before changing it. The status is "generating" while WebDeck is still writing the page (wait 15 seconds and read again), "ready" when it is written, and "failed" with the reason in "error" when the last generation did not finish.',
    input: z.object({ id: z.string() }), run: (m, a) => readPage(m, a.id),
  }),
  tool({
    name: "create_page",
    description: "Creates a new private WebDeck page from content you write, and returns its id and the link to open it in WebDeck. Only the user can see it until it is published.",
    input: z.object({ title: z.string(), slides: Slides, theme: Theme, values: z.array(Value).optional(), charts: z.array(Chart).optional() }),
    run: (m, a) => createPage(m, a),
  }),
  tool({
    name: "generate_page",
    description: `Has WebDeck's own model read material and write a new private page from it. Use it when the content is in files, at URLs or in a long text rather than in what you would write yourself. Returns at once with the page's id, the link to open it in WebDeck and the status "generating"; the page is written afterwards. ${POLL} At most ${GENERATIONS_PER_HOUR} generations an hour.`,
    input: z.object({
      instruction: z.string().min(1).max(MAX_MESSAGE).describe("one instruction: what the page is for and who reads it, as the user put it"),
      text: z.string().max(MAX_TEXT_CHARS).optional().describe("material as text: notes, a transcript, a document's contents"),
      urls: z.array(z.string()).max(MAX_SOURCES).optional().describe("public http(s) addresses WebDeck fetches: web pages, or links that download a file"),
      file_ids: z.array(z.string()).max(MAX_SOURCES).optional().describe("ids of files uploaded beforehand; see this server's instructions for the upload command"),
      mode: z.enum(["web", "present"]).optional().describe('"web" (the default) writes a page a reader scrolls through on their own; "present" writes slides to be presented aloud'),
      theme: Theme,
    }),
    run: (m, a, later) => startGeneration(m, a, later),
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
- There are two ways to make a page. When the content is what you and the user have discussed, write the slides yourself and call create_page. When the content is in files, at URLs, or in a text too long to rewrite, call generate_page and WebDeck's own model reads the material and writes the page: it reads Word, Excel, PowerPoint and PDF files including old Office formats and scanned pages, and pictures.
- Either way, do it straight away; do not ask the user to approve an outline first. Afterwards give them the studio_url and one sentence on how the page is organised.
- To change a page: read_page, then update_page with the revision you were given. If it is refused because the page changed, read it again.
- New pages are private. Publish only when the user asks to, with publish_page. After changing a published page, tell the user its public link still shows the old version until they ask you to publish again.

Having WebDeck write the page (generate_page)
- Give one instruction and the material: "text", "urls", "file_ids", in any mix. At most ${MAX_SOURCES} files and URLs together.
- A file on the user's computer is uploaded first, one command per file, with the same access token this connection uses:
  curl -sS -F "file=@/path/to/file" -H "Authorization: Bearer $WEBDECK_TOKEN" ${appUrl("/api/mcp/files")}
  It answers {"file_id": …} to pass in "file_ids", or {"error": …} saying why the file could not be read. Files up to 50 MB. If you cannot run commands or do not have the token, ask the user to run it, or use "text" and "urls".
- A file over 4 MB may be refused by the host as too large. Send it in three steps instead:
  curl -sS -H "Authorization: Bearer $WEBDECK_TOKEN" -H "content-type: application/json" -d '{"name":"report.pdf","size":<bytes>,"type":"application/pdf"}' ${appUrl("/api/mcp/files")}
  curl -sS -X PUT -H "content-type: application/pdf" --data-binary @/path/to/report.pdf "<upload_url>"
  curl -sS -H "Authorization: Bearer $WEBDECK_TOKEN" -H "content-type: application/json" -d '{"key":"<key>"}' ${appUrl("/api/mcp/files")}
  The first answers {"upload_url", "headers", "key"}; send the content-type it gives. The last answers {"file_id": …} as above.
- "urls" must be reachable from the public internet; addresses inside a private network are refused.
- generate_page answers at once and the page is written afterwards. ${POLL}
- When the status is "ready", check "sources" in what read_page returns: tell the user about any source with "read": false and its reason. When it is "failed", tell the user the reason in "error".
- WebDeck's model writes only what the material and the instruction say, and marks what is missing as a placeholder. Do not put facts in the instruction that the user did not give you.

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

/** Answers one JSON-RPC message as `m`. Null for a notification, which gets no answer. `later` runs work after the answer is sent. */
export async function answer(msg: Rpc, m: Caller, later: Later): Promise<object | null> {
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
        return result(msg.id, text(JSON.stringify(await found.run(m, args.data, later), null, 2)));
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
