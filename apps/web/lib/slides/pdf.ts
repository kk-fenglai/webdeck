import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { Browser } from "playwright-core";

// scripts/check-pdf.mjs runs this file as it is, on nothing but the files the deployed route gets: import packages only.

/** With `offline` in print: the browser has no network, in any of its pages. Each of the two covers connections that the other does not. */
const NO_NETWORK = "--host-resolver-rules=MAP * ~NOTFOUND";

/**
 * On Vercel the browser comes from @sparticuz/chromium, the only one that fits in a function. It is built for Amazon Linux
 * on x64, so a developer's own machine and a self-hosted server name theirs in CHROMIUM_PATH. The launch is all that differs.
 */
async function launch() {
  const { chromium } = await import("playwright-core");
  const installed = process.env.VERCEL ? undefined : process.env.CHROMIUM_PATH;
  if (installed) return chromium.launch({ executablePath: installed, args: ["--no-sandbox", NO_NETWORK], headless: true });
  const { default: sparticuz } = await import("@sparticuz/chromium");
  return chromium.launch({ executablePath: await sparticuz.executablePath(), args: [...sparticuz.args, NO_NETWORK], headless: true });
}

/** Answered from the font packages below, never by the network. */
const FONT_HOST = "https://fonts.invalid/";
const CJK_FONTS = ["noto-sans-sc", "noto-serif-sc"];
const fontDir = (name: string) => dirname(createRequire(join(process.cwd(), "package.json")).resolve(`@fontsource-variable/${name}/index.css`));

/** The Chinese fonts the themes name. The serverless browser has none; they are split by unicode-range, so only the parts a page uses are read. */
const cjkFontCss = () => CJK_FONTS.map((name) => readFileSync(join(fontDir(name), "index.css"), "utf8")
  .replace(/ SC Variable'/g, " SC'").replaceAll("url(./files/", `url(${FONT_HOST}${name}/`)).join("\n");

/** Where the themes' other fonts come from. The server fetches them. */
const FONT_SERVICES = ["https://fonts.googleapis.com/", "https://fonts.gstatic.com/"];
/**
 * What is asked of them: all but the Chinese fonts above. A face of the same name from there would be chosen before ours, and
 * if its file then does not come, the browser does not go back to ours: without a Chinese font of its own it prints empty boxes.
 */
const withoutOurs = (url: string) => url.replace(/(?<=[?&])family=Noto\+(?:Sans|Serif)\+SC(?::[^&]*)?(?:&|$)/g, "");

const LOAD_MS = 20_000;
/** For all fonts from outside together. Those that are not there by then are done without: the text is printed in the next font its theme names. */
const FONTS_MS = 10_000;
/** For each answer of a font service, as for a picture (EACH_BYTES in pictures.ts). A bigger one is done without. */
const FONT_BYTES = 10 * 1024 * 1024;
/** A browser that has not closed by then goes on closing while the answer is sent. */
const CLOSE_MS = 5_000;

/** An outside picture as the server fetched it; null when it may not or cannot be had. */
export type PictureLoader = (url: string) => Promise<{ data: Uint8Array; type: string | null } | null>;

/**
 * Prints a deck's HTML: 16:9 pages, selectable text, clickable links. The browser has no network: the server gets the
 * fonts and, through `picture`, the pictures, and hands them to the page. Every other request is refused.
 * A slide that does not fit goes on on further pages: `continued` names those slides, from 1. Once `signal` fires it
 * throws the signal's reason, and the browser is closed, also one that starts only later. `wait` is for tests.
 */
export async function renderPdf(html: string, picture: PictureLoader, signal: AbortSignal, wait = { fonts: FONTS_MS, close: CLOSE_MS }): Promise<{ pdf: Uint8Array; continued: number[] }> {
  signal.throwIfAborted();
  const late = new Promise<never>((_, no) => signal.addEventListener("abort", () => no(signal.reason), { once: true }));
  const browser = launch();
  try {
    return await Promise.race([late, browser.then((b) => print(b, html, picture, wait.fonts))]);
  } finally {
    await Promise.race([browser.then((b) => b.close()).catch(() => {}), new Promise((r) => setTimeout(r, wait.close).unref())]);
  }
}

async function print(browser: Browser, html: string, picture: PictureLoader, fontsMs: number): Promise<{ pdf: Uint8Array; continued: number[] }> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, offline: true });
  const fontsBy = Date.now() + fontsMs;
  await page.routeWebSocket(/.*/, (socket) => socket.close());
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    try {
      if (url.startsWith(FONT_HOST)) {
        const [name, file] = new URL(url).pathname.slice(1).split("/");
        if (!CJK_FONTS.includes(name) || !/^[\w-]+\.woff2$/.test(file)) return await route.abort();
        return await route.fulfill({ path: join(fontDir(name), "files", file), contentType: "font/woff2", headers: { "access-control-allow-origin": "*" } });
      }
      if (FONT_SERVICES.some((s) => url.startsWith(s))) {
        // fetched here, because a request that the browser makes cannot be called back, and the page would wait for it
        const timeout = fontsBy - Date.now();
        const response = timeout > 0 ? await route.fetch({ url: withoutOurs(url), timeout, maxRedirects: 0 }).catch(() => null) : null;
        return response?.ok() && (await response.body()).length <= FONT_BYTES ? await route.fulfill({ response }) : await route.abort();
      }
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
}
