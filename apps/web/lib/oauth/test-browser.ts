// A browser on this site, for tests of signing in with Google or Microsoft: it keeps its cookies, presses the buttons and is sent to and
// fro. The site's own pages, actions and routes answer it, on the database of ../db/test-db. Imported after that and ../test-session.
import { mock } from "node:test";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../../components/i18n";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { ResponseCookies } from "next/dist/server/web/spec-extension/cookies";
import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { NextRequest } from "next/server";
import { form } from "../test-session";
import { agrees, answers, CLIENT, type Name, type Person, type Wrong } from "./test-provider";

export const SITE = "http://localhost:3000";
process.env.NEXT_PUBLIC_APP_URL = SITE;
export const VARIABLES = { GOOGLE_CLIENT_ID: CLIENT.google.id, GOOGLE_CLIENT_SECRET: CLIENT.google.secret, MICROSOFT_CLIENT_ID: CLIENT.microsoft.id, MICROSOFT_CLIENT_SECRET: CLIENT.microsoft.secret };

/** The providers answer, and mails go nowhere. Nothing leaves this computer. */
export function online(mails: { to: string; text: string }[] = []) {
  mock.method(globalThis, "fetch", async (url: string | URL | Request, init: RequestInit = {}) => {
    const answer = await answers(String(url), new URLSearchParams(String(init.body ?? "")), new Headers(init.headers));
    if (answer) return answer;
    if (!String(url).startsWith("https://api.resend.com/")) throw new Error(`nobody answers at ${new URL(String(url)).host}`);
    mails.push(JSON.parse(String(init.body)));
    return Response.json({ id: "1" });
  });
}

const app = {
  login: () => import("../../app/(auth)/login/actions"), LoginPage: () => import("../../app/(auth)/login/page"),
  account: () => import("../../app/(admin)/settings/account/actions"), AccountPage: () => import("../../app/(admin)/settings/account/page"),
  onboarding: () => import("../../app/onboarding/actions"), OnboardingPage: () => import("../../app/onboarding/page"),
  auth: () => import("../../app/api/auth/[...nextauth]/route"), firstLink: () => import("../../app/api/account/first-link/route"), tenant: () => import("../tenant"),
};
const pathOf = (url: URL) => url.pathname + url.search;

export class Browser {
  jar = new Map<string, string>([["lang", "zh"]]);
  /** When the browser throws a cookie away by itself. */
  until = new Map<string, number>();
  constructor(readonly host = "localhost:3000") {}
  private headers() { return new Headers({ host: this.host, "x-forwarded-proto": "http", cookie: [...this.jar].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("; ") }); }
  private keep(cookies: { name: string; value: string; maxAge?: number; expires?: Date | number }[]) {
    for (const { name, maxAge, expires } of cookies) if (maxAge || expires) this.until.set(name, maxAge ? Date.now() + maxAge * 1000 : Number(expires));
    for (const { name, value, maxAge } of cookies) if (!value || maxAge === 0) this.jar.delete(name); else this.jar.set(name, value);
  }

  /** Runs the site's code for a request of this browser: what it returned, or the address it sent the browser to. */
  async run<T>(run: () => Promise<T>): Promise<{ value?: T; to?: URL }> {
    const cookies = new ResponseCookies(new Headers()), headers = this.headers();
    for (const [name, value] of this.jar) cookies.set(name, value);
    const request = { type: "request", phase: "action", headers, cookies, mutableCookies: cookies, userspaceMutableCookies: cookies };
    const later: unknown[] = [];
    const work = { route: "/", incrementalCache: {}, afterContext: { after: (task: unknown) => { later.push(typeof task === "function" ? task() : task); } } };
    try {
      const value = await workAsyncStorage.run(work as never, () => workUnitAsyncStorage.run(request as never, run));
      await Promise.all(later);
      return { value };
    } catch (e) {
      const to = String((e as { digest?: string }).digest).match(/^NEXT_REDIRECT;\w+;(.*);\d+;$/)?.[1];
      if (!to) throw e;
      return { to: new URL(to, SITE) };
    } finally {
      this.keep(cookies.getAll());
    }
  }

  /** Opens an address under /api/auth. */
  async visit(url: URL, method: "GET" | "POST" = "GET"): Promise<{ status: number; to: string | null; html: string }> {
    const { GET, POST } = await app.auth();
    const { value } = await this.run(() => (method === "GET" ? GET : POST)(new NextRequest(url, { method, headers: this.headers() })));
    const set = new ResponseCookies(value!.headers), at = value!.headers.get("location");
    this.keep(set.getAll() as never);
    const to = at === null ? null : new URL(at, SITE);
    return { status: value!.status, to: to && (to.origin === SITE ? pathOf(to) : to.href), html: await value!.text() };
  }

  /** Presses a provider's button on the sign-in page: the provider's page, or where on the site they end up instead. */
  async press(by: Name, next = ""): Promise<URL> {
    const { continueWith } = await app.login();
    return (await this.run(() => continueWith(form({ by, next })))).to!;
  }
  /** The whole way in: the button, the provider's page, and back. Where they end up. */
  async signIn(by: Name, person: Person, { next, wrong }: { next?: string; wrong?: Wrong } = {}): Promise<string | null> {
    return (await this.visit(agrees(await this.press(by, next), person, wrong))).to;
  }
  async withPassword(email: string, password: string): Promise<string | undefined> {
    const { passwordLogin } = await app.login();
    const { to } = await this.run(() => passwordLogin(null, form({ email, password })));
    return to && pathOf(to);
  }
  /** On the account page. */
  async bind(by: Name, current: string): Promise<URL> {
    const { bindProvider } = await app.account();
    return (await this.run(() => bindProvider(form({ by, current })))).to!;
  }
  async unbind(by: Name, current: string): Promise<string> {
    const { unbindProvider } = await app.account();
    return pathOf((await this.run(() => unbindProvider(form({ by, current })))).to!);
  }
  async setPassword(fields: Record<string, string>): Promise<string> {
    const { setPassword } = await app.account();
    return pathOf((await this.run(() => setPassword(form(fields)))).to!);
  }
  async resetPassword(fields: Record<string, string>): Promise<string> {
    const { setNewPassword } = await app.login();
    return pathOf((await this.run(() => setNewPassword(null, form(fields)))).to!);
  }
  /** Presses the button of the page a first sign-in link opens. */
  async saveFirst(html: string, password: string): Promise<string | null> {
    const { POST } = await app.firstLink();
    const hidden = Object.fromEntries([...html.matchAll(/name="(\w+)" value="([^"]*)"/g)].map((m) => [m[1], m[2].replaceAll("&amp;", "&")]));
    const { value } = await this.run(() => POST(new NextRequest(`${SITE}/api/account/first-link`, { method: "POST", body: form({ ...hidden, password, confirm: password }) })));
    return value!.headers.get("location");
  }
  /** "I already have an account", on the page that makes a space. */
  async haveAccount(fields: Record<string, string> = {}): Promise<string> {
    const { haveAccount } = await app.onboarding();
    return pathOf((await this.run(() => haveAccount(form(fields)))).to!);
  }
  async skipCompany(next = ""): Promise<string> {
    const { skipCompany } = await app.onboarding();
    return pathOf((await this.run(() => skipCompany(form({ next })))).to!);
  }
  /** What the sign-up page says to them. */
  async register(email: string, password: string): Promise<string | undefined> {
    const { register } = await app.login();
    return (await this.run(() => register(null, form({ email, password, confirm: password })))).value?.error;
  }
  async mailLink(email: string, next = ""): Promise<string | undefined> {
    const { sendLink } = await app.login();
    const { to } = await this.run(() => sendLink(null, form({ email, next })));
    return to && pathOf(to);
  }
  async whoIs(): Promise<string | null> {
    const { currentUser } = await app.tenant();
    return (await this.run(() => currentUser())).value?.id ?? null;
  }
  async page(which: "login" | "account" | "onboarding", params: Record<string, string> = {}): Promise<{ html: string; to?: string }> {
    const Page = (await { login: app.LoginPage, account: app.AccountPage, onboarding: app.OnboardingPage }[which]()).default as (p: { searchParams: Promise<never> }) => Promise<ReactNode>;
    const { value, to } = await this.run(() => Page({ searchParams: Promise.resolve(params as never) }));
    return { html: value ? renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: {} as never }, createElement(I18nProvider, { lang: this.jar.get("lang") as "zh" | "en", timeZone: "UTC", children: value as ReactNode }))) : "", to: to && pathOf(to) };
  }
}
export const read = (address: string | null | undefined) => new URL(address ?? "", SITE).searchParams;
