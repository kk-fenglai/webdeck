// The repository is public to read. Nothing in it says who works on it, on which machine or in which network.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));

/** Mail addresses that are nobody's, besides those at example.com, which is reserved for examples. */
const MAILS = new Set([
  "you@company.com", "colleague@company.com", // shown in empty fields for a work address
  "onboarding@resend.dev", // the mail service's own sender for sites without a domain
  "noreply@anthropic.com", // signs commits
  "hello@zolzy.dev", // the site's public contact address, decided by the owner on 2026-12-26
]);
/** Addresses in the private ranges that stand for no machine: where a range starts or ends, and the examples of the tests. */
const HOSTS = new Set([
  "10.0.0.0", "100.64.0.0", "172.16.0.0", "192.168.0.0",
  "100.64.0.1", "100.127.255.255", "172.16.0.1", "172.31.255.255", "192.168.0.1", "192.168.1.1",
  "10.0.0.1", "10.0.0.2", "10.0.0.5", "10.0.0.7", "10.1.2.3",
]);
const KINDS: [kind: string, pattern: RegExp, fine?: (found: string) => boolean][] = [
  ["a mail address", /[\w.%+-]+@[a-z\d-]+(?:\.[a-z\d-]+)*\.[a-z]{2,}/gi, (mail) => /@example\.com$/i.test(mail) || MAILS.has(mail)],
  ["an address in a private network", /(?<![\d.])(?:10\.\d+|192\.168|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.\d+\.\d+(?![\d.]*\d)/g, (host) => HOSTS.has(host)],
  // Folders of the site are called home too: app/(admin)/home/, @/components/home/.
  ["a folder of a person", /(?<![\w).\]-])\/(?:home|Users)\/[\w.-]+\/|\b[a-z]:[\\/]+Users[\\/]+[\w.-]+/gi],
];

/** Which kinds are on which lines. It never repeats what it found: the log of a check is public as well. */
const personal = (text: string) => text.split("\n").flatMap((line, n) => {
  const words = line.replace(/:\/\/[^\s/"'`@]*@/g, "://"); // the name and password in the address of a database
  return KINDS.filter(([, pattern, fine]) => (words.match(pattern) ?? []).some((found) => !fine?.(found))).map(([kind]) => `${n + 1}: ${kind}`);
});

test("no file has a mail address, a machine or a folder of a person", () => {
  const files = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter((path) => path && existsSync(root + path));
  for (const path of ["AGENTS.md", "docs/research.md", "apps/web/next.config.ts", "apps/web/.env.example"]) assert.ok(files.includes(path), path);
  const found = files.flatMap((path) => {
    const text = readFileSync(root + path, "utf8");
    return text.includes("\0") ? [] : personal(text).map((where) => `${path}:${where}`);
  });
  assert.deepEqual(found, []);
});

// Put together here, so that this file passes its own check.
const at = (name: string, domain: string) => `${name}@${domain}`;
const folder = (...parts: string[]) => parts.join("/");

test("one of each kind is found, with its line and without its words", () => {
  for (const [kind, ...texts] of [
    ["a mail address", at("someone", "mail.test"), at("you", "mail.company.com"), at("someone", "notexample.com"), at("someone", "example.com.test"), at("someone", "zolzy.dev"), at("hello", "mail.zolzy.dev")],
    ["an address in a private network", ["10", "20.30.40"].join("."), `http://${["192", "168.7.8"].join(".")}:3000/`, ["172", "20.1.1"].join("."), ["100", "101.102.103"].join(".")],
    ["a folder of a person", folder("", "home", "someone", "x"), `cd ${folder("", "Users", "someone", "x")}`, ["C:", "Users", "someone"].join("\\"), ["C:", "Users", "someone"].join("\\\\"), folder("D:", "Users", "someone")],
  ]) for (const text of texts) assert.deepEqual(personal(`fine\n${text}\nfine`), [`2: ${kind}`], text);
});

test("examples, the site's own folders and addresses with a password in them are not personal", () => {
  for (const text of [
    "Lin.Wei@Example.com, you@company.com", "postgres://name:word@db.test.tech/x", "https://name@robot.test.com/send", "next@16.5.1 @webdeck/deck",
    "10.0.0.5, 100.64.0.1:3000, 100.128.0.1, 1.10.2.3.4", "app/(admin)/home/page.tsx, @/components/home/new/x.tsx, ./home/a/b", "C:\\Users\\<name>, /home/<name>/",
  ]) assert.deepEqual(personal(text), [], text);
});
