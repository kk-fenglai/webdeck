import { after, NextRequest, NextResponse } from "next/server";
import { membershipForToken } from "@/lib/api-auth";
import { membershipForConnection } from "@/lib/connect/connections";
import { atOwnAddress, issuer, signInHere } from "@/lib/connect/request";
import { CALLS_PER_MINUTE, rateLimit } from "@/lib/connector/limits";
import type { Caller } from "@/lib/connector/generation";
import { answer } from "@/lib/connector/protocol";

export const dynamic = "force-dynamic";
/** generate_page answers at once and writes the page afterwards, in `after`; this is how long that may take. */
export const maxDuration = 300;

const perMinute = rateLimit(CALLS_PER_MINUTE, 60_000);

const rpcError = (status: number, code: number, message: string, headers?: Record<string, string>) =>
  NextResponse.json({ jsonrpc: "2.0", id: null, error: { code, message } }, { status, headers });

/** The connector: MCP over plain HTTP, one JSON answer per request, authorised by a member's access token or by an app they signed in to. */
export async function POST(req: NextRequest) {
  const authorization = req.headers.get("authorization");
  const own = atOwnAddress(req.headers);
  const m: Caller | null = await membershipForToken(authorization) ?? (own ? await membershipForConnection(authorization) : null);
  // not 401 or 403, which make an app ask for a sign-in, nor 421, which fetch sends again and then fails; and no path, since some apps blank those out
  if (!m && !own) return rpcError(410, -32001, `Signing in does not work at this address. Open ${issuer()}, go to Settings, My account, and copy the address shown under "Connect AI apps".`);
  if (!m) return rpcError(401, -32001, "Sign in to Allpage to connect, or use an access token made in Allpage under Settings.", { "www-authenticate": signInHere(!!authorization) });
  if (!perMinute(m.user.id).ok) return rpcError(429, -32002, `Too many calls: at most ${CALLS_PER_MINUTE} a minute. Wait a moment.`);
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
