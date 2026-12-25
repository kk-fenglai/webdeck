import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { fetchPublic, isPublicAddress, UrlRefused } from "./public-fetch";

test("addresses that are not on the public internet are told apart from those that are", () => {
  for (const ip of [
    "127.0.0.1", "127.8.8.8", "0.0.0.0", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254",
    "100.64.0.1", "100.127.255.255", "224.0.0.1", "255.255.255.255", "::1", "::", "fe80::1", "fc00::1", "fd12:3456::1", "ff02::1",
    "::ffff:127.0.0.1", "::ffff:10.0.0.1", "64:ff9b::7f00:1", "not an address", "",
  ]) assert.equal(isPublicAddress(ip), false, ip);
  for (const ip of ["8.8.8.8", "1.1.1.1", "172.32.0.1", "100.128.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"]) assert.equal(isPublicAddress(ip), true, ip);
});

test("a URL that names a loopback, private or link-local address is refused before anything is sent", async () => {
  for (const url of [
    "http://127.0.0.1:1/", "http://[::1]:1/", "http://10.0.0.5/", "http://169.254.169.254/latest/meta-data/", "http://192.168.0.1/",
    "http://2130706433/", "http://0x7f.1/", "http://100.127.255.255:8020/", "file:///etc/passwd", "ftp://example.com/x", "not a url",
  ]) await assert.rejects(fetchPublic(url, { maxBytes: 1000 }), UrlRefused, url);
});

test("a name that resolves to a private address is refused, also when only one of its addresses is private", async () => {
  const to = (...ips: string[]) => async () => ips.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  await assert.rejects(fetchPublic("http://intranet.test/", { maxBytes: 1000, resolve: to("10.0.0.7") }), UrlRefused);
  await assert.rejects(fetchPublic("http://localhost:1/", { maxBytes: 1000 }), UrlRefused);
  await assert.rejects(fetchPublic("http://mixed.test/", { maxBytes: 1000, resolve: to("8.8.8.8", "127.0.0.1") }), UrlRefused);
});

/** A local server stands in for a public site: in these tests 127.0.0.1 counts as public and 127.0.0.2 as private. */
async function withSite(handler: http.RequestListener, run: (origin: string) => Promise<void>) {
  const server = http.createServer(handler);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try { await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`); } finally { server.close(); }
}
const local = { maxBytes: 1000, isPublic: (ip: string) => ip === "127.0.0.1" };

test("a public page is fetched, through redirects, with its content type", async () => {
  await withSite((req, res) => {
    if (req.url === "/start") { res.writeHead(302, { location: "/page" }); res.end(); return; }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end("<title>Hi</title>");
  }, async (origin) => {
    const r = await fetchPublic(`${origin}/start`, local);
    assert.equal(r.status, 200);
    assert.equal(r.url, `${origin}/page`);
    assert.equal(r.contentType, "text/html; charset=utf-8");
    assert.equal(Buffer.from(r.data).toString(), "<title>Hi</title>");
    const named = await fetchPublic(`http://site.test:${new URL(origin).port}/page`, { ...local, resolve: async () => [{ address: "127.0.0.1", family: 4 }] });
    assert.equal(named.status, 200, "a name is connected to at the address that was checked");
  });
});

test("a public page that redirects to a private address is refused", async () => {
  let reached = false;
  await withSite((req, res) => {
    if (req.url === "/secret") { reached = true; res.end("secret"); return; }
    res.writeHead(302, { location: `http://127.0.0.2:${req.socket.localPort}/secret` }); res.end();
  }, async (origin) => {
    await assert.rejects(fetchPublic(`${origin}/`, local), UrlRefused);
  });
  assert.equal(reached, false, "the private address was never asked");
});

test("a redirect loop ends, and a body over the cap is refused", async () => {
  await withSite((req, res) => {
    if (req.url === "/loop") { res.writeHead(302, { location: "/loop" }); res.end(); return; }
    res.end("x".repeat(5000));
  }, async (origin) => {
    await assert.rejects(fetchPublic(`${origin}/loop`, local), UrlRefused);
    await assert.rejects(fetchPublic(`${origin}/big`, local), UrlRefused);
  });
});
