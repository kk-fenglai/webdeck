// The Claude connector as an MCP server: tool definitions and JSON-RPC handling. Stateless: every request stands alone.
import { z } from "zod";
import { themeIndex } from "@webdeck/deck";
import { COPY_RULES, PROGRESS_RULES } from "@/lib/ai/style-rules";
import { GENERATIONS_PER_HOUR } from "@/lib/account-limits";
import { logFailure } from "@/lib/errors";
import { translate } from "@/lib/i18n/core";
import { FILES_GO } from "@/lib/slides/files-go";
import { MAX_MESSAGE } from "@/lib/slides/run-turn";
import { appUrl } from "@/lib/urls";
import { ConnectorError, MAX_SLIDES } from "./content";
import { POLL, resumeGeneration, startGeneration, type Caller, type GenerateInput, type Later } from "./generation";
import { MAX_SOURCES, MAX_TEXT_CHARS } from "./limits";
import { BATCH_FILES, BATCH_MINUTES } from "@/lib/connect/files";
import { addFiles } from "./add-files";
import { createPage, deletePage, listPages, publishPage, readPage, updatePage } from "./pages";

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
const Slides = z.array(z.string()).describe('slides only: the slides in order, one Markdown string each; never separate slides with ---');
const Theme = z.string().optional().describe("slides only: a theme slug from this server's instructions; omit to keep the default");
const Kind = z.enum(["slides", "page"]).optional()
  .describe('"slides" (the default): Markdown slides in an Allpage theme, read by scrolling or presented one by one. "page": a Free page, one HTML document with a layout and design of its own, read by scrolling, never presented as slides');
const Html = z.string().optional().describe('Free pages only: the complete HTML document, from <!DOCTYPE html> to </html>; see "Writing a Free page" in this server\'s instructions');

type Tool<S extends z.ZodType> = { name: string; description: string; input: S; run: (m: Caller, args: z.infer<S>, later: Later) => Promise<unknown> };
const tool = <S extends z.ZodType>(t: Tool<S>) => t as unknown as Tool<z.ZodType>;

const GENERATE = tool({
  name: "generate_page",
  description: `A paid feature: has Allpage's own model read material and write a new private page from it, slides or a Free page. Do not reach for it by default, also not for files or URLs: read them and write the page yourself with create_page, which is free. Call this only after the user has agreed to it, as this server's instructions say; without "user_agreed": true it is refused. Returns at once with the page's id, the link to open it in Allpage and the status "generating"; the page is written afterwards. ${POLL} At most ${GENERATIONS_PER_HOUR} generations an hour.`,
  input: z.object({
    user_agreed: z.boolean().optional().describe("true only when you told the user that Allpage's AI writing is a paid feature and they said yes to it for this page. Never pass true on your own judgement: asking for a page, or giving you files, is not agreeing. Left out or false, nothing is written"),
    instruction: z.string().min(1).max(MAX_MESSAGE).describe("one instruction: what the page is for and who reads it, as the user put it, with any wording they asked for word for word"),
    title: z.string().max(120).optional().describe("the page's name in Allpage; omit to have it named after what Allpage writes"),
    kind: Kind,
    text: z.string().max(MAX_TEXT_CHARS).optional().describe("material as text: notes, a transcript, a document's contents"),
    urls: z.array(z.string()).max(MAX_SOURCES).optional().describe("public http(s) addresses Allpage fetches: web pages, or links that download a file"),
    file_ids: z.array(z.string()).max(MAX_SOURCES).optional().describe("ids of files uploaded beforehand; this server's instructions say how"),
    mode: z.enum(["read", "present"]).optional().describe('slides only, and either way the result is slides, never a Free page: "read" (the default) words the slides to be read on screen without a speaker; "present" writes them to be presented aloud'),
    theme: Theme,
    include_internal_columns: z.boolean().optional().describe("spreadsheet columns that look internal to the company (cost, margin, purchase price, \"do not share\") are left out of what Allpage's model reads, and named in \"left_out\". Pass true only when the user has asked for them in the page, for example for an internal report"),
  }),
  run: (m: Caller, a: GenerateInput, later: Later) => startGeneration(m, a, later),
});
/** For an app that somebody signed in to. One with an access token sends files with that. */
const ADD_FILES = tool({
  name: "add_files",
  description: `Gets the user's own files to Allpage as they are, for generate_page. Call it only after the user agreed to have Allpage write the page. Without "upload_id" it opens an upload of at most ${BATCH_FILES} files that lasts ${BATCH_MINUTES} minutes, and returns the commands that send a file and a page where the user can add files themselves. With "upload_id" it lists the files that arrived, with the file_id of each.`,
  input: z.object({ upload_id: z.uuid().optional().describe("the upload_id this tool returned before, to see which files arrived; leave out to open a new upload") }),
  run: (m, a) => addFiles(m, a.upload_id),
});

const TOOLS = [
  tool({
    name: "list_pages", description: 'Lists the Allpage pages the user created, newest first, with each page\'s id and kind ("slides" or "page" for a Free page).',
    input: z.object({}), run: (m) => listPages(m),
  }),
  tool({
    name: "read_page",
    description: 'Returns one page: its kind, its status, and the revision that update_page needs. Slides come back as Markdown with their values and charts; a Free page comes back as its HTML document in "html", which is the way to check its text (in Allpage it renders in a sandboxed frame that browser tools cannot read). Also the sources it was written from; "internal_columns" names what looks internal in a spreadsheet, and "internal_columns_included" says whether Allpage\'s model was given it. Always read a page before changing it. The status is "generating" while Allpage is still writing the page (wait 15 seconds and read again), "ready" when it is written, and "failed" with the reason in "error" when the last generation did not finish. A generation cut off by an Allpage restart is restarted once by itself, and reads as "generating" meanwhile.',
    input: z.object({ id: z.string() }), run: (m, a, later) => readPage(m, a.id, (deck) => resumeGeneration(m, deck, later)),
  }),
  tool({
    name: "create_page",
    description: 'Creates a new private Allpage page from content you write, and returns its id and the link to open it in Allpage. Slides (kind "slides", the default) take "slides" and optionally "values", "charts" and "theme". A Free page (kind "page") takes one complete HTML document in "html". Only the user can see it until it is published.',
    input: z.object({ kind: Kind, title: z.string(), lang: z.string().optional().describe('the code of the language you write the page in, such as "en", "de" or "zh-CN". Tables, quotations, names and technical terms in another language do not count. It picks the language of the buttons and hints readers see'), slides: Slides.optional(), html: Html, theme: Theme, values: z.array(Value).optional(), charts: z.array(Chart).optional() }),
    run: (m, a) => createPage(m, a),
  }),
  GENERATE,
  tool({
    name: "update_page",
    description: 'Changes a page and saves it as a new version. Pass the revision from read_page. For slides, give "slides" to replace the whole page or "slide" to replace one slide; values and charts you pass are added or replaced by key. For a Free page, give the whole new HTML document in "html". "title" renames either kind.',
    input: z.object({
      id: z.string(), revision: z.string(), title: z.string().optional(), html: Html, theme: Theme, slides: Slides.optional(),
      slide: z.object({ number: z.number().int().describe("1 for the first slide"), markdown: z.string() }).optional().describe("slides only"),
      values: z.array(Value).optional(), charts: z.array(Chart).optional(),
    }),
    run: (m, a) => updatePage(m, a),
  }),
  tool({
    name: "publish_page",
    description: "Publishes the page's current content to a public link that anyone with the link can open, and returns the link. Call this only when the user has asked, in so many words, to publish.",
    input: z.object({ id: z.string() }), run: (m, a) => publishPage(m, a.id),
  }),
  tool({
    name: "delete_page",
    description: `Deletes one of the user's own pages for good: its versions and its public link. ${translate("en", FILES_GO)} It cannot be undone. Call this only when the user has asked, in so many words, to delete this page; never to clean up on your own, and never to replace a page you could change with update_page.`,
    input: z.object({ id: z.string() }), run: (m, a) => deletePage(m, a.id),
  }),
];

// How material gets to generate_page: files go with the access token, or through add_files from an app that somebody signed in to.
const WITH_TOKEN = `Only when the user says yes, upload the files and call generate_page with "user_agreed": true. One yes covers one page: ask again before another one, or before having the same page written again.
- Give one instruction and the material: "text", "urls", "file_ids", in any mix. At most ${MAX_SOURCES} files and URLs together. Pass kind "page" for a Free page, and "title" when the user named the page.
- A file on the user's computer is uploaded first, one command per file, with the same access token this connection uses:
  curl -sS -F "file=@/path/to/file" -H "Authorization: Bearer $WEBDECK_TOKEN" ${appUrl("/api/mcp/files")}
  It answers {"file_id": …} to pass in "file_ids", or {"error": …} saying why the file could not be read. Files up to 50 MB. If you cannot run commands or do not have the token, ask the user to run it, or use "text" and "urls".
- A file over 4 MB may be refused by the host as too large. Send it in three steps instead:
  curl -sS -H "Authorization: Bearer $WEBDECK_TOKEN" -H "content-type: application/json" -d '{"name":"report.pdf","size":<bytes>,"type":"application/pdf"}' ${appUrl("/api/mcp/files")}
  curl -sS -X PUT -H "content-type: application/pdf" --data-binary @/path/to/report.pdf "<upload_url>"
  curl -sS -H "Authorization: Bearer $WEBDECK_TOKEN" -H "content-type: application/json" -d '{"key":"<key>"}' ${appUrl("/api/mcp/files")}
  The first answers {"upload_url", "headers", "key"}; send the content-type it gives. The last answers {"file_id": …} as above.`;
const SIGNED_IN = `Only when the user says yes, get the files to Allpage and call generate_page with "user_agreed": true. One yes covers one page: ask again before another one, or before having the same page written again.
- Give one instruction and the material: "text", "urls", "file_ids", in any mix. At most ${MAX_SOURCES} files and URLs together. Pass kind "page" for a Free page, and "title" when the user named the page.
- For files, call add_files. When you can run commands where the files are, send each file with the command it gives. When you cannot, or the command does not reach Allpage, give the user the link it gives and say, in their language: "Open this link, drop your files there, and tell me when you are done." In Chinese: "请打开这个链接，把文件拖进去，好了告诉我。" Do not ask the user to change network settings, and do not copy a file's words into "text" instead: some would be lost.
- Then call add_files with the "upload_id" to see what arrived, and pass each "file_id" in "file_ids". When a name is not one the user spoke of, ask them before you use the file. When the link has run out, call add_files again for a new one.`;

const instructions = (files: string, uploaded = "") => `Allpage makes web pages from content, in two kinds. Use these tools when the user wants what you have discussed, or material they have, made into a page, a report or a deck.

Two kinds of page
- Slides (kind "slides", the default): a sequence of Markdown slides in one of Allpage's themes. Readers scroll through them as a web page, and they can also be presented slide by slide and exported to PDF. Use them for reports, plans, summaries and anything presented.
- Free page (kind "page"): one free-scrolling HTML web page with a layout and design of its own, as a web designer would make it: a landing page, an event or product page, an introduction. It has no slides, no theme, and is not presented or exported to PDF. Use it when the user asks for a web page, a landing page, a 网页 or a 自由页面 rather than slides or a deck.
- If the user does not say which, make slides. The kind of a page never changes; to switch, make a new page.

How to work
- Write the page yourself and call create_page, with the language you write in as "lang". This is free, and it is the way to make a page unless the user has agreed to the other one. When the content is in files or at URLs, read them with your own tools first; do not hand them to Allpage.
- Do it straight away; do not ask the user to approve an outline first. Afterwards give them the studio_url and one sentence on how the page is organised.
- To change a page: read_page, then update_page with the revision you were given. If it is refused because the page changed, read it again.
- New pages are private. Publish only when the user asks to, with publish_page. After changing a published page, tell the user its public link still shows the old version until they ask you to publish again.
- Delete a page with delete_page only when the user asks to delete it.

Having Allpage write the page (generate_page): paid, and only after the user agreed
- Allpage's own model can read the material and write the page instead of you. It reads Word, Excel, PowerPoint and PDF files including old Office formats and scanned pages, and pictures. Offer it only when it clearly helps: many or large files, tables full of figures, or material you cannot read. Otherwise do not mention it.
- Offer it once for a page, and say plainly that it is a paid feature and that writing the page yourself is free. You do not know the price, so do not name one. When the user says no or does not answer the offer, write the page yourself and do not bring it up again.
- ${files}
- "urls" must be reachable from the public internet; addresses inside a private network are refused.
- generate_page answers at once and the page is written afterwards. ${POLL} If Allpage restarts meanwhile, the generation starts again once by itself.
- When the status is "ready", check "sources" in what read_page returns: tell the user about any source with "read": false and its reason. When it is "failed", tell the user the reason in "error".
- When read_page returns "paid" after generate_page, tell the user what it says: how much was read and written, what it took from their balance and what is left. Say it once.
- Columns of a spreadsheet that look internal (cost, margin, purchase price, "do not share") are not given to Allpage's model. ${uploaded}generate_page names them in "left_out", and read_page in "sources", also for a file behind a URL. Tell the user which were left out. When they want them in the page, having it written again is paid again: ask, then call generate_page with "include_internal_columns": true. Columns in "text" are not recognised, and neither are those in a PDF or Word file: there the model is only told to leave out what is marked as internal.
- Allpage's model writes only what the material, the instruction and the company's reviewed product cards in Allpage say, and marks what is missing as a placeholder. Do not put facts in the instruction that the user did not give you.

Writing the slides
- Work out what the content is (a summary, an introduction, a plan, a how-to …) and choose the sections it needs. At most ${MAX_SLIDES} slides.
- Open with a cover: a first line "<!-- .class: cover -->", then an h1 title, then one line under it.
- Every other slide starts with an h2 headline that states its point, followed by 1 to 3 short lines, or one table, or one chart. If it does not fit, split it into two slides. No paragraphs.
- A slide may start with "<!-- .class: split -->" (two columns, each opened by an h3) or "<!-- .class: center -->" (a single statement).
- Speaker notes are optional: put them after a line containing only "???" at the end of a slide.
- Write in the language of the conversation.

Writing a Free page
- One self-contained HTML document, from <!DOCTYPE html> to </html>, with a <title> that names the page. Design its sections, layout and look for its content; it must read well on a phone and on a wide screen.
- CSS only in <style> elements and style attributes; JavaScript only in inline <script> elements. No external scripts, stylesheets, frames or media, and no network requests: the page runs in a sandbox that blocks them. Google Fonts through a <link> to fonts.googleapis.com is the one exception.
- No image URLs or data: URLs. A picture is a placeholder Allpage draws later: <img data-wd-gen="what the picture shows, in detail" data-wd-aspect="16:9" alt="…"> (aspect 1:1, 4:3, 3:4, 16:9 or 9:16). Tell the user they can have the pictures drawn by asking in the page's Allpage chat. Keep the data-wd-img attribute of an image already in the page exactly as it is.
- A link to another site opens in a new tab: target="_blank" rel="noopener".
- To change a Free page, read its "html", change what was asked, and pass the whole document back to update_page.
- Write in the language of the conversation.

${PROGRESS_RULES}

Facts
- Write only what the conversation and the material the user gave you established. A number, name, date or reason they did not give is written as a placeholder the user fills in later: [[To confirm: what is missing]], or [[待补充：缺什么]] in a Chinese page. Never fill a gap with a guess.
- What looks internal to the company in that material (cost, margin, purchase price, "do not share") stays out of the page unless the user asks for it. Tell the user what you left out.
- In slides, a number may be written as plain text. To let the user correct it in one place, or to chart it, define it in "values" and write {{v:key}} where it appears. A number you calculate is a value with "derived", so the server computes it. A value's unit is shown with it, so do not write the unit again after {{v:key}}.
- In slides, a chart is defined in "charts" and placed with {{chart:key}} alone on a line. A Free page has no values or charts: write numbers into its HTML.

${COPY_RULES}
- After a save, and in read_page, "notices" names the discouraged wording the page has. Tell the user which words these are. Reword only what you chose yourself; what the user asked for, or what was already in the page, stays unless they say otherwise.

Themes for slides: ${themeIndex.map((t) => `${t.slug} (${t.tagline})`).join("; ")}.`;
/** For a connection made with an access token. */
export const INSTRUCTIONS = instructions(WITH_TOKEN, `The upload's answer names them in "internal_columns", `);
/** For one that somebody signed in to: nothing in it asks for a token, which such an app never sees. */
export const SIGNED_IN_INSTRUCTIONS = instructions(SIGNED_IN, `add_files names them in "internal_columns", `);

const instructionsFor = (m: Caller) => (m.tokenId === undefined ? SIGNED_IN_INSTRUCTIONS : INSTRUCTIONS);
const toolsFor = (m: Caller) => (m.tokenId === undefined ? [...TOOLS, ADD_FILES] : TOOLS);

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
        capabilities: { tools: {} }, serverInfo: { name: "webdeck", title: "Allpage", version: "1.0.0" }, instructions: instructionsFor(m),
      });
    }
    case "ping":
      return result(msg.id, {});
    case "tools/list":
      return result(msg.id, { tools: toolsFor(m).map((t) => ({ name: t.name, description: t.description, inputSchema: z.toJSONSchema(t.input) })) });
    case "tools/call": {
      const found = toolsFor(m).find((t) => t.name === msg.params?.name);
      if (!found) return failure(msg.id, -32602, `Unknown tool: ${String(msg.params?.name)}`);
      const args = found.input.safeParse(msg.params?.arguments ?? {});
      if (!args.success) return result(msg.id, text(`The arguments do not fit this tool: ${z.prettifyError(args.error)}`, true));
      try {
        return result(msg.id, text(JSON.stringify(await found.run(m, args.data, later), null, 2)));
      } catch (e) {
        if (e instanceof ConnectorError) return result(msg.id, text(e.message, true));
        logFailure("connector", e, { tool: found.name });
        return result(msg.id, text("Allpage could not finish this because of an internal error, and it may not have been saved. Check with read_page or list_pages before you try again; if it keeps happening, tell the user to contact the site's administrator.", true));
      }
    }
    default:
      return failure(msg.id, -32601, `Method not found: ${String(msg.method)}`);
  }
}
