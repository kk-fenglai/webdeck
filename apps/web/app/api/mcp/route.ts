import { after, NextRequest, NextResponse } from "next/server";
import { membershipForToken } from "@/lib/api-auth";
import { CALLS_PER_MINUTE, rateLimit } from "@/lib/connector/limits";
import { answer } from "@/lib/connector/protocol";

export const dynamic = "force-dynamic";
/** generate_page answers at once and writes the page afterwards, in `after`; this is how long that may take. */
export const maxDuration = 300;

const perMinute = rateLimit(CALLS_PER_MINUTE, 60_000);

const rpcError = (status: number, code: number, message: string, headers?: Record<string, string>) =>
  NextResponse.json({ jsonrpc: "2.0", id: null, error: { code, message } }, { status, headers });

/** The connector: MCP over plain HTTP, one JSON answer per request, authorised by a member's access token. */
export async function POST(req: NextRequest) {
  const m = await membershipForToken(req.headers.get("authorization"));
  if (!m) return rpcError(401, -32001, "A valid WebDeck access token is required. Create one in WebDeck under Settings.", { "www-authenticate": "Bearer" });
  if (!perMinute(m.tokenId).ok) return rpcError(429, -32002, `Too many calls: at most ${CALLS_PER_MINUTE} a minute. Wait a moment.`);
  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return rpcError(400, -32700, "The request body is not JSON.");
  if (Array.isArray(body)) {
    const answers = (await Promise.all(body.map((msg) => answer(msg, m, after)))).filter(Boolean);
    return answers.length ? NextResponse.json(answers) : new NextResponse(null, { status: 202 });
  }
  const reply = await answer(body, m, after);
  return reply ? NextResponse.json(reply) : new NextResponse(null, { status: 202 });
}

/** This server never opens a stream of its own, so there is nothing to listen to. */
export function GET() {
  return new NextResponse(null, { status: 405, headers: { allow: "POST" } });
}
export const DELETE = GET;
