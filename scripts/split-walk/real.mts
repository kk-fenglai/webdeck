// Temporary: Chrome on an Android emulator and Safari on an iPhone simulator print the page through the system's own print view.  real.mts android <name> | ios <type>
import { execFileSync } from "node:child_process"; import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import * as now from "../../apps/web/lib/pages/frame.ts"; import { sheetsOf } from "../verify-fit-free.ts"; import { lost, onlySentence, SAYS, serve } from "./site.mts";
const [system, name] = process.argv.slice(2), wait = (s: number) => new Promise((r) => setTimeout(r, s * 1000)), less = (a: string) => ({ ...now, frameWrapper: (o: Parameters<typeof now.frameWrapper>[0]) => { const h = now.frameWrapper(o); if (!h.includes(a)) throw new Error(a); return h.replace(a, ""); } }), site = await serve(8099, { now, "fixed body": less("position:static!important;"), margins: less("@page{margin:0}") }); mkdirSync("/tmp/shots", { recursive: true });
const says = (ok: boolean, what: string) => { console.log(`${ok ? "N" : "✗"} ${name}, ${what}`); if (!ok) process.exitCode = 1; };
const run = (c: string, ...a: string[]) => { try { return execFileSync(c, a, { maxBuffer: 1e8, timeout: c === "xcrun" ? 300000 : 60000, stdio: ["ignore", "pipe", "pipe"] }); } catch (e) { console.log(`N (${c} ${a.join(" ").slice(0, 80)}: ${String((e as Error).message).slice(0, 160)})`); return Buffer.alloc(0); } };
const twice = () => site.hits.length - new Set(site.hits).size;
if (system === "android") {
  const adb = (...a: string[]) => run("adb", ...a), sh = (c: string) => adb("shell", c).toString(), shot = (n: string) => writeFileSync(`/tmp/shots/${name}-${n}.png`, ((b) => b.subarray(Math.max(0, b.indexOf("\x89PNG", 0, "latin1"))))(adb("exec-out", "screencap", "-p")));
  adb("root"); await wait(3); adb("wait-for-device"); adb("reverse", "tcp:8099", "tcp:8099");
  sh("echo 'chrome --disable-fre --no-default-browser-check --no-first-run --disable-notifications' > /data/local/tmp/chrome-command-line; chmod 644 /data/local/tmp/chrome-command-line"); sh("am set-debug-app --persistent com.android.chrome");
  const nodes = () => { sh("uiautomator dump /sdcard/u.xml"); return [...sh("cat /sdcard/u.xml").matchAll(/<node [^>]*>/g)].map((m) => m[0]); };
  const tap = async (re: RegExp, tries = 5) => { let all: string[] = []; for (let i = 0; i < tries; i++) { all = nodes(); const n = all.find((x) => re.test(x)); if (n) { const x = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(n)!.slice(1).map(Number); sh(`input tap ${(x[0] + x[2]) >> 1} ${(x[1] + x[3]) >> 1}`); await wait(3); return true; } await wait(2); } console.log(`N (no ${re} among ${[...all.join("").matchAll(/(?:text|content-desc)="([^"]+)"/g)].map((m) => m[1]).slice(0, 25).join(" | ")})`); return false; };
  const open = async (path: string) => { site.hits = []; sh(`am start -a android.intent.action.VIEW -d '${site.O}${path}?key=secret' -p com.android.chrome`); await wait(14); };
  const print = async (as: string) => {
    sh("rm -f /sdcard/Download/*.pdf"); for (let i = 0; i < 3; i++) { site.go++; await wait(9); if (nodes().some((n) => /Paper size|Save as PDF|Select a printer/.test(n))) break; console.log(`N ${name}, ${as}: no print view yet`); } shot(`${as}-preview`);
    if (!(await tap(/(content-desc|text)="Save to PDF"/, 2))) { await tap(/text="Select a printer"|resource-id="[^"]*destination_spinner"/, 2); await tap(/text="Save as PDF"/, 2); await wait(4); shot(`${as}-preview`); await tap(/(content-desc|text)="Save to PDF"/); }
    await wait(2); await tap(/text="SAVE"/i); await wait(4);
    const f = sh("ls /sdcard/Download/*.pdf").trim().split("\n")[0]; if (!f.endsWith(".pdf")) { shot(`${as}-stuck`); sh("input keyevent 4"); await wait(2); sh("input keyevent 4"); await wait(2); return null; }
    adb("pull", f, `/tmp/shots/${name}-${as}.pdf`); return (await sheetsOf(readFileSync(`/tmp/shots/${name}-${as}.pdf`), { margin: -1 })).texts;
  };
  const phone = async (as: string, lang: "en" | "zh-CN") => { const t = await print(as); says(!!t && onlySentence(t, lang, `${site.O}/p/${lang === "en" ? "en" : "zh"}`) && !twice(), `${as}: ${t?.length} sheets: ${t?.join(" / ").slice(0, 160)}; ${site.hits.length} pictures fetched, ${twice()} of them twice`); };
  const whole = async (as: string) => { const t = await print(as), pics = t ? run("pdfimages", "-list", `/tmp/shots/${name}-${as}.pdf`).toString().split("\n").filter((l) => / image /.test(l)).length : 0, all = (t ?? []).join("").normalize("NFKC"); says(!!t && !lost(all) && pics === 10 && !all.includes("incomplete") && !all.includes(SAYS.en.replace(/\s/g, "")), `${as}: ${t?.length} sheets, ${lost(all)} of 210 lines lost or twice, ${pics} pictures on the paper, ${(all.match(/About\d;/g) ?? []).length} pictures described; ${site.hits.length} pictures fetched, ${twice()} of them twice`); };
  console.log(`N ${name}: ${sh("dumpsys package com.android.chrome | grep -m1 versionName").trim()}, ${sh("wm size").trim()}`); await open("/p/en"); await wait(12); await tap(/text="(No thanks|Not now|Got it|Accept[^"]*|Use without an account|Skip)"/, 1); shot("screen");
  if (name === "phone") { await open("/p/en"); await phone("english", "en"); await open("/p/zh"); await phone("chinese", "zh-CN"); }
  else if (name === "foldable") { sh("cmd device_state state 2"); await wait(4); await open("/p/en"); await whole("open"); sh("cmd device_state state 0"); await wait(6); site.hits = []; await phone("closed", "en"); sh("cmd device_state state 2"); await wait(12); await whole("open-again"); }
  else { await open("/p/en"); await whole("tablet"); }
} else {
  const x = (...a: string[]) => run("xcrun", "simctl", ...a).toString(), list = JSON.parse(x("list", "devices", "available", "-j")).devices as Record<string, { name: string; udid: string }[]>;
  const [os, ds] = Object.entries(list).filter(([k, v]) => /iOS/.test(k) && v.some((d) => /^iPhone/.test(d.name))).sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true })).at(-1)!, phone = ds.find((d) => d.name === name) ?? ds.find((d) => /^iPhone/.test(d.name))!, id = phone.udid; console.log(`N ${phone.name}, ${os}`); x("boot", id); x("bootstatus", id, "-b"); await wait(10);
 
  const open = async (path: string) => { const was = site.pages; for (let i = 0; i < 12 && site.pages === was; i++) { x("openurl", id, `${site.O}${path}`); await wait(12); } if (site.pages === was) says(false, `${path} does not open`); await wait(8); };
  await open("/p/en"); await wait(15);
  for (const [lang, which] of [["en", "now"], ["zh", "now"], ["en", "fixed body"], ["en", "margins"]]) { site.which = which; site.hits = []; x("terminate", id, "com.apple.mobilesafari"); await wait(3); await open(`/p/${lang}?key=secret`);
    for (let i = 0; i < 2; i++) { site.go++; await wait(8); } x("io", id, "screenshot", `/tmp/shots/ios-${lang}-${which.replace(" ", "-")}.png`); console.log(`N ${phone.name}, ${lang}, ${which}: ${site.hits.length} pictures fetched, ${twice()} of them twice; see the picture`); }
}
site.close(); process.exit();
