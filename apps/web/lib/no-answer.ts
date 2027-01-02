// What a person reads when a request that changes something was sent and no answer came back. It may have been done, so
// nothing here says that it was not. Every place in the browser that sends one goes through here (no-answer.test.ts).
import { unstable_isUnrecognizedActionError, unstable_rethrow } from "next/navigation";
import { msg, readMessage, type Message, type Unsure } from "./i18n/errors";

/** For whatever a server action or `fetch` threw. A page older than the server is the one case where surely nothing was done. */
export function noAnswer(e: unknown, unsure: Unsure): Message {
  unstable_rethrow(e);
  return msg(unstable_isUnrecognizedActionError(e) ? "form.outdated" : unsure);
}

/** Why a route turned a request down: its own reason, else `refused`. An error of the server or the host, which gives none, is no answer. */
export function whyRefused(status: number, error: unknown, refused: Message, unsure: Unsure): Message {
  const said = error && typeof error === "object" ? readMessage(error) : null;
  if (said && said.code !== "unknown") return said;
  return status >= 500 ? msg(unsure) : refused;
}
