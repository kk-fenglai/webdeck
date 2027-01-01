import { after, type NextRequest } from "next/server";
import { confirmTopUp } from "@/lib/account-alerts";
import { logFailure } from "@/lib/errors";
import { aboutPayment, readNotice, settle } from "@/lib/topup";

/** Stripe's notices about payments. Nobody signs in here: the signature over the body says that it is Stripe. Any answer but 2xx makes Stripe send it again. */
export async function POST(req: NextRequest) {
  const event = readNotice(await req.text(), req.headers.get("stripe-signature"));
  if (!event) return new Response(null, { status: 503 });
  if (event === "unsigned") return new Response(null, { status: 400 });
  const about = aboutPayment(event);
  if (!about) return new Response(null, { status: 200 });
  try {
    const paid = await settle(about);
    if (paid && !about.takenBack) after(() => confirmTopUp(paid));
    return new Response(null, { status: 200 });
  } catch (e) {
    logFailure("Stripe notice", e, { payment: about.payment, kind: event.type });
    return new Response(null, { status: 500 });
  }
}
