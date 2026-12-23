// Every answer whose body is HTML is made here (lint rule made-content): who wrote the page decides the headers it
// needs, and a route that names "text/html" itself can forget them.
import { slidesCsp } from "@/lib/slides/frame";

type Init = { status?: number; headers?: Record<string, string> };

const respond = (html: string, own: Record<string, string>, { status = 200, headers }: Init = {}) =>
  new Response(html, { status, headers: { ...headers, ...own, "content-type": "text/html; charset=utf-8", "x-content-type-options": "nosniff" } });

/** A page WebDeck wrote itself, such as a password form. What people typed is in it only as escaped text. */
export const ownPage = (html: string, init?: Init) => respond(html, {}, init);

/** A page of WebDeck's that frames made content (frameWrapper, slidesReader), under the policy that goes with it. */
export const framingPage = (html: string, csp: string, init?: Init) => respond(html, { "content-security-policy": csp }, init);

/**
 * Slides themselves, opened at their own address. Their Markdown may hold any HTML, so the header puts the page in an
 * origin of its own: it works, and has no part in the account of whoever opened it.
 */
export const slidesResponse = (html: string, init?: Init) => respond(html, { "content-security-policy": slidesCsp }, init);

/** Slides as a file to keep. The browser saves it and opens nothing. */
export const htmlDownload = (html: string, name: string) =>
  respond(html, { "cache-control": "private, no-store", "content-disposition": `attachment; filename="slides.html"; filename*=UTF-8''${encodeURIComponent(name)}` });
