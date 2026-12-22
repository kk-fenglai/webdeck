import { codeOf, noConnection } from "@/lib/errors";

/**
 * Posts an alert to a WeCom or DingTalk robot. Returns null, or why it failed as a status or error code: the address holds the
 * robot's key, and both a failed fetch and the service's own message can quote it.
 */
export async function postWebhook(url: string, body: unknown): Promise<string | null> {
  try {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) return `HTTP ${r.status}`;
    const { errcode } = ((await r.json().catch(() => null)) ?? {}) as { errcode?: unknown };
    return errcode ? `errcode ${codeOf(errcode) ?? "?"}` : null;
  } catch (e) {
    return noConnection(e);
  }
}
