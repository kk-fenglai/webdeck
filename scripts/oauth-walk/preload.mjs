// Temporary: the built site asks the made-up Google and Microsoft instead of the real ones.
const real = globalThis.fetch;
globalThis.fetch = (to, init) => {
  const url = String(to);
  if (!/^https:\/\/(accounts\.google\.com|[\w.]+\.googleapis\.com|login\.microsoftonline\.com)\//.test(url)) return real(to, init);
  return real("http://127.0.0.1:3493/api", { ...init, method: "POST", headers: { ...Object.fromEntries(new Headers(init?.headers)), "x-for": url }, body: init?.body ? String(init.body) : "" });
};
