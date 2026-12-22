import { codeOf, whyNoAnswer } from "@/lib/errors";
import { fetchWithin } from "@/lib/net/fetch-within";

/** A person waits for the test message. Not sent again after it: the group may have got the alert. */
const ANSWER_WITHIN_MS = 10_000;

/**
 * Posts an alert to a WeCom or DingTalk robot. Returns null, or why it failed as a status or error code: the address holds the
 * robot's key, and both a failed fetch and the service's own message can quote it.
 */
export async function postWebhook(url: string, body: unknown): Promise<string | null> {
  try {
    return await fetchWithin(ANSWER_WITHIN_MS, url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, async (r) => {
      if (!r.ok) return `HTTP ${r.status}`;
      const errcode = errcodeIn(await r.text());
      return errcode ? `errcode ${codeOf(errcode) ?? "?"}` : null;
    });
  } catch (e) {
    return whyNoAnswer(e);
  }
}

function errcodeIn(answer: string): unknown {
  try { return (JSON.parse(answer) as { errcode?: unknown } | null)?.errcode; } catch { return undefined; }
}
