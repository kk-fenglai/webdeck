// Temporary: the built site asks the made-up Stripe instead of the real one.
const real = globalThis.fetch;
globalThis.fetch = (to, init) => real(typeof to === "string" ? to.replace("https://api.stripe.com:443", "http://127.0.0.1:3492").replace("https://api.stripe.com", "http://127.0.0.1:3492") : to, init);
