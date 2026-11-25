import { NextRequest, NextResponse } from "next/server";
import { membershipForToken } from "@/lib/api-auth";
import { answer } from "@/lib/connector/protocol";

export const dynamic = "force-dynamic";

/** Calls a token may make in a minute; a runaway loop stops here. One process serves the site, so memory is enough. */
const PER_MINUTE = 60;
const calls = new Map<string, number[]>();
function allowed(tokenId: string) {
  const now = Date.now();
  const recent = (calls.get(tokenId) ?? []).filter((at) => now - at < 60_000);
  if (recent.length >= PER_MINUTE) { calls.set(tokenId, recent); return false; }
  calls.set(tokenId, [...recent, now]);
  return true;
}

const rpcError = (status: number, code: number, message: string, headers?: Record<string, string>) =>
  NextResponse.json({ jsonrpc: "2.0", id: null, error: { code, message } }, { status, headers });

/** The Claude connector: MCP over plain HTTP, one JSON answer per request, authorised by a member's access token. */
export async function POST(req: NextRequest) {
  const m = await membershipForToken(req.headers.get("authorization"));
  if (!m) return rpcError(401, -32001, "A valid WebDeck access token is required. Create one in WebDeck under Settings.", { "www-authenticate": "Bearer" });
  if (!allowed(m.tokenId)) return rpcError(429, -32002, `Too many calls: at most ${PER_MINUTE} a minute. Wait a moment.`);
  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return rpcError(400, -32700, "The request body is not JSON.");
  if (Array.isArray(body)) {
    const answers = (await Promise.all(body.map((msg) => answer(msg, m)))).filter(Boolean);
    return answers.length ? NextResponse.json(answers) : new NextResponse(null, { status: 202 });
  }
  const reply = await answer(body, m);
  return reply ? NextResponse.json(reply) : new NextResponse(null, { status: 202 });
}

/** This server never opens a stream of its own, so there is nothing to listen to. */
export function GET() {
  return new NextResponse(null, { status: 405, headers: { allow: "POST" } });
}
export const DELETE = GET;
