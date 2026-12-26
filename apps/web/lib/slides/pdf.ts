import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

// scripts/check-pdf.mjs runs this file as it is, on nothing but the files the deployed route gets: import packages only.

/**
 * On Vercel the browser comes from @sparticuz/chromium, the only one that fits in a function. It is built for Amazon Linux
 * on x64, so a developer's own machine and a self-hosted server name theirs in CHROMIUM_PATH. The launch is all that differs.
 */
async function launch() {
  const { chromium } = await import("playwright-core");
  const installed = process.env.VERCEL ? undefined : process.env.CHROMIUM_PATH;
  if (installed) return chromium.launch({ executablePath: installed, args: ["--no-sandbox"], headless: true });
  const { default: sparticuz } = await import("@sparticuz/chromium");
  return chromium.launch({ executablePath: await sparticuz.executablePath(), args: sparticuz.args, headless: true });
}

/** Answered from the font packages below, never by the network. */
const FONT_HOST = "https://fonts.invalid/";
const CJK_FONTS = ["noto-sans-sc", "noto-serif-sc"];
const fontDir = (name: string) => dirname(createRequire(join(process.cwd(), "package.json")).resolve(`@fontsource-variable/${name}/index.css`));

/** The Chinese fonts the themes name. The serverless browser has none; they are split by unicode-range, so only the parts a page uses are read. */
const cjkFontCss = () => CJK_FONTS.map((name) => readFileSync(join(fontDir(name), "index.css"), "utf8")
  .replace(/ SC Variable'/g, " SC'").replaceAll("url(./files/", `url(${FONT_HOST}${name}/`)).join("\n");

/** Where the themes' other fonts come from. The browser may go nowhere else. */
const FONT_SERVICES = ["https://fonts.googleapis.com/", "https://fonts.gstatic.com/"];

const LOAD_MS = 20_000;

/** An outside picture as the server fetched it; null when it may not or cannot be had. */
export type PictureLoader = (url: string) => Promise<{ data: Uint8Array; type: string | null } | null>;

/**
 * Prints a deck's HTML: 16:9 pages, selectable text, clickable links. The browser runs beside the server,
 * inside its network, and the HTML is a person's: every request is refused but the fonts, and pictures come from `picture`.
 * A slide that does not fit goes on on further pages: `continued` names those slides, from 1.
 */
export async function renderPdf(html: string, picture: PictureLoader): Promise<{ pdf: Uint8Array; continued: number[] }> {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.routeWebSocket(/.*/, (socket) => socket.close());
    await page.route("**/*", async (route) => {
      const url = route.request().url();
      try {
        if (url.startsWith(FONT_HOST)) {
          const [name, file] = new URL(url).pathname.slice(1).split("/");
          if (!CJK_FONTS.includes(name) || !/^[\w-]+\.woff2$/.test(file)) return await route.abort();
          return await route.fulfill({ path: join(fontDir(name), "files", file), contentType: "font/woff2", headers: { "access-control-allow-origin": "*" } });
        }
        if (FONT_SERVICES.some((s) => url.startsWith(s))) return await route.continue();
        const got = route.request().resourceType() === "image" ? await picture(url) : null;
        if (!got) return await route.abort();
        await route.fulfill({ body: Buffer.from(got.data), ...(got.type ? { contentType: got.type } : {}) });
      } catch {
        // the page was printed and closed before the answer came
      }
    });
    const doc = html.replace("</head>", () => `<style>${cjkFontCss()}</style></head>`);
    await page.setContent(doc, { waitUntil: "networkidle", timeout: LOAD_MS }).catch((e: Error) => { if (e.name !== "TimeoutError") throw e; });
    await page.evaluate(() => (window as unknown as { webdeck?: { setMode: (m: string) => void } }).webdeck?.setMode("read"));
    await page.emulateMedia({ media: "print" });
    await page.evaluate(() => document.fonts.ready.then(() => {}));
    const pdf = await page.pdf({ width: "1280px", height: "720px", printBackground: true, preferCSSPageSize: true, margin: { top: "0", right: "0", bottom: "0", left: "0" } });
    const continued = await page.evaluate(() => (window as unknown as { webdeck?: { printed: { slide: number; pages: number }[] } }).webdeck?.printed.filter((s) => s.pages > 1).map((s) => s.slide) ?? []);
    return { pdf, continued };
  } finally {
    await browser.close();
  }
}
