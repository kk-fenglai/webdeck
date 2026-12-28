// The AI apps that people may let in by signing in. An app names itself by the address of a document of its own (OAuth Client ID
// Metadata Document), which says where it may be answered. Only the makers listed here count, so nobody else can pass for them.
import { fetchPublic, type FetchOptions } from "@/lib/net/public-fetch";

/** Where each maker keeps its apps' documents, and what people call the app: on the web, and when it runs on their own computer. */
const MAKERS: { at: string; web: string; local?: string }[] = [
  { at: "https://claude.ai/oauth/", web: "Claude", local: "Claude Code" },
  { at: "https://chatgpt.com/oauth/", web: "ChatGPT" },
];

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const parsed = (address: string) => { const u = URL.parse(address); return u && u.href === address && !u.username && !u.password && !u.hash ? u : null; };
/** Whether an address is on the computer of the person who opens it. */
export const isLocal = (address: string) => { const u = URL.parse(address); return u?.protocol === "http:" && LOOPBACK.has(u.hostname); };

export type Client = { id: string; app: string; redirectUri: string; local: boolean };
/** `unknown`: not an app we let in, or not an answer address of its own. `unreachable`: its document could not be read just now. */
export type Found = Client | "unknown" | "unreachable";

/** The maker whose document this is. The address has to be written the one way browsers write it, so that it is what it looks like. */
const makerOf = (clientId: string) => { const u = parsed(clientId); return u && !u.search ? MAKERS.find((m) => clientId.startsWith(m.at) && clientId.length > m.at.length) : undefined; };

/** Whether the document's address is the one asked for. On the person's own computer the port may differ: the app takes one that is free. */
function same(registered: string, asked: string): boolean {
  if (!isLocal(registered) || !isLocal(asked)) return registered === asked;
  const [r, a] = [new URL(registered), new URL(asked)];
  r.port = a.port;
  return r.href === a.href;
}

/** The app with this address, when it may be answered at `redirectUri`. Reads its document every time: what it says today counts. */
export async function findClient(clientId: string, redirectUri: string, opts: Partial<FetchOptions> = {}): Promise<Found> {
  const maker = makerOf(clientId), to = parsed(redirectUri);
  if (!maker || !to) return "unknown";
  const local = isLocal(redirectUri);
  if (local ? !maker.local : to.origin !== new URL(maker.at).origin) return "unknown";
  let doc: { client_id?: unknown; redirect_uris?: unknown } | null;
  try {
    const got = await fetchPublic(clientId, { maxBytes: 16 * 1024, timeoutMs: 3000, maxHops: 0, ...opts });
    if (got.status !== 200) return "unreachable";
    doc = JSON.parse(Buffer.from(got.data).toString());
  } catch {
    return "unreachable";
  }
  if (doc?.client_id !== clientId || !Array.isArray(doc.redirect_uris)) return "unknown";
  if (!doc.redirect_uris.some((uri) => typeof uri === "string" && same(uri, redirectUri))) return "unknown";
  return { id: clientId, app: (local && maker.local) || maker.web, redirectUri, local };
}
