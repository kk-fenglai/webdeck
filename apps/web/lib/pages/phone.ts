// A free page is not printed from a phone: there Chrome prints without waiting for the pictures, so the first paper would lack them.
// The browser's own menu cannot be switched off, so the paper says to use a computer instead.
import { isZh } from "@/lib/privacy-note";

/**
 * Whether a reader is on a phone, asked in one place for the page and the page around it. It goes by the screen, never by the window:
 * 600 is where Android itself draws the line, and Firefox calls itself mobile on tablets too. A phone that was told to ask for desktop
 * sites calls itself a Mac or Linux; what gives it away is that a finger is its main pointer. Windows is never a phone.
 * A folding phone is one while it is closed. What cannot be told from a phone counts as one: a small tablet with its display
 * made larger, and an iPad browsing privately in a window under 600, for which Safari gives the window as the screen.
 */
export const ON_PHONE = String.raw`function onPhone(){var ua=navigator.userAgent;return /iPhone|iPod/.test(ua)||Math.min(screen.width,screen.height)<600&&(/Android|OpenHarmony/.test(ua)||/Macintosh|X11; Linux/.test(ua)&&matchMedia("(pointer: coarse)").matches)}`;

/** Same phone detection as ON_PHONE, for app-side UI behavior (e.g. Enter key on phones). */
export function isPhoneEnv({ userAgent: ua, screenWidth, screenHeight, coarsePointer }: { userAgent: string; screenWidth: number; screenHeight: number; coarsePointer: boolean }): boolean {
  return /iPhone|iPod/.test(ua)
    || (Math.min(screenWidth, screenHeight) < 600
      && (/Android|OpenHarmony/.test(ua) || (/Macintosh|X11; Linux/.test(ua) && coarsePointer)));
}

export function isPhone(): boolean {
  if (typeof navigator === "undefined" || typeof window === "undefined") return false;
  return isPhoneEnv({
    userAgent: navigator.userAgent,
    screenWidth: window.screen.width,
    screenHeight: window.screen.height,
    coarsePointer: window.matchMedia?.("(pointer: coarse)").matches ?? false,
  });
}

/** Runs in the page around. In time for the paper: while a browser prints it is too late to ask. A folding phone opens and closes. */
export const PHONE_SCRIPT = `(function(){${ON_PHONE}
function ask(){document.getElementById("wd-phone-paper").media=onPhone()?"print":"not all"}
ask();addEventListener("resize",ask);
document.getElementById("wd-address").textContent=location.origin+location.pathname})()`;

/**
 * All that a phone prints of a free page, with the address the reader has open but nothing that came after it, such as a password for a preview.
 * Without a margin of the sheet the browser does not add the whole address either. Safari prints an empty sheet when the body is fixed.
 */
export const phonePaper = (lang: string) => {
  const zh = isZh(lang);
  // theme-lint:off — black on white paper
  return `<style>#wd-phone{display:none}</style><style id="wd-phone-paper" media="not all">@page{margin:0}body{display:block!important;position:static!important;overflow:visible!important}body>:not(#wd-phone){display:none!important}#wd-phone{display:block;margin:40px;color:#000;font:16px/1.6 system-ui,sans-serif}#wd-address{display:block;margin-top:8px;font-weight:600;overflow-wrap:anywhere}</style><div id="wd-phone" lang="${zh ? "zh-CN" : "en"}" dir="ltr">${zh ? "请用电脑打开这个网址，再打印。" : "To print this page, open this address on a computer."}<span id="wd-address"></span></div>`;
  // theme-lint:on
};
