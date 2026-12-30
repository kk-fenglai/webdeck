import type { DeckKind } from "@/lib/kinds";
import { loginUrl } from "@/lib/next-path";
import { projectHref } from "@/lib/projects";
import { appUrl } from "@/lib/urls";

/**
 * A project's studio, for the owner to open from a mail or a message. It goes through sign-in: a browser that is not signed
 * in is taken for a customer's at the studio's own address, and sent to the public page. Signed in, it opens at once.
 */
export const studioUrl = (deck: { id: string; kind: DeckKind }, query: "" | `?${string}` = "") => appUrl(loginUrl(projectHref(deck) + query));
