// Temporary: plays Stripe for the walk, on :3492. The API as the site calls it, and /_/… to say what happened there.
import { createServer } from "node:http";
const sessions = new Map(), payments = new Map(), refunds = [], disputes = []; let n = 0;
createServer(async (req, res) => {
  let sent = ""; for await (const c of req) sent += c;
  const url = new URL(req.url, "http://x"), q = url.searchParams, form = new URLSearchParams(sent), id = url.pathname.split("/").at(-1);
  const say = (o, status = 200) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
  const list = (all) => say({ object: "list", has_more: false, data: all.filter((x) => x.payment_intent === q.get("payment_intent")) });
  const no = () => say({ error: { type: "invalid_request_error", message: "no" } }, 404);
  if (url.pathname === "/v1/checkout/sessions") {
    const amount = Number(form.get("line_items[0][price_data][unit_amount]"));
    if (amount === 5000) return no(); // the walk uses $50 for a page that cannot be opened
    const key = `${process.pid}${++n}`, s = { id: `cs_test_${key}`, object: "checkout.session", url: `https://checkout.stripe.com/c/pay/cs_test_${key}`, payment_intent: `pi_${key}`, success_url: form.get("success_url"), cancel_url: form.get("cancel_url"), asked: Object.fromEntries(form) };
    sessions.set(s.id, s);
    payments.set(s.payment_intent, { id: s.payment_intent, object: "payment_intent", status: "requires_payment_method", currency: "usd", amount, amount_received: 0, metadata: { allpage_user: form.get("payment_intent_data[metadata][allpage_user]"), allpage_cents: form.get("payment_intent_data[metadata][allpage_cents]") } });
    return say(s);
  }
  if (url.pathname.startsWith("/v1/checkout/sessions/")) { const s = sessions.get(id); return s ? say({ ...s, payment_intent: payments.get(s.payment_intent) }) : no(); }
  if (url.pathname.startsWith("/v1/payment_intents/")) return payments.has(id) ? say(payments.get(id)) : no();
  if (url.pathname === "/v1/refunds") return list(refunds);
  if (url.pathname === "/v1/disputes") return list(disputes);
  if (url.pathname === "/_/session") return say(sessions.get(q.get("id")) ?? null);
  if (url.pathname === "/_/pay") { const p = payments.get(sessions.get(q.get("id")).payment_intent); p.status = "succeeded"; p.amount_received = p.amount; return say(p); }
  if (url.pathname === "/_/refund") { const r = { id: `re_${++n}`, object: "refund", payment_intent: q.get("payment"), amount: Number(q.get("cents")), currency: "usd", status: "succeeded" }; refunds.push(r); return say(r); }
  no();
}).listen(3492, "127.0.0.1");
