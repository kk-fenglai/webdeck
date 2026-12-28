// Temporary: leaving the studio with words typed, special spaces, tags a browser doubles, and publishing with words not saved.   leave.mts chromium | firefox | webkit
import { check, company, finish, note, SITE, step as run, studio, until, wait, type Lang, type Project, type Studio } from "./common.mts";
import { report, words } from "./pages.mts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const LEFT = { zh: "你离开时这段字还没有保存", en: "You left before this was saved" }, FIRST = "还有字没有保存。先点重试，或选不要了，再发布或发给 AI。";
const text = (s: Studio) => s.page.evaluate(() => document.body.innerText) as Promise<string>;
const shown = async (s: Studio) => { try { return (await s.inner().evaluate(() => document.body.innerText)) as string; } catch { return ""; } };
/** Nothing is being loaded: what is broken off by the next step is no fault of the page. */
const calm = async (s: Studio) => { await s.page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {}); await wait(300); };
/** The preview is there; the studio may put another one in its place at first. */
const ready = async (s: Studio) => { await calm(s); if (!await until(async () => { try { return (await s.inner().evaluate(() => document.readyState)) === "complete"; } catch { return false; } }, 20_000)) throw new Error("no preview"); await calm(s); };
const reload = async (s: Studio) => { await calm(s); await s.page.reload({ waitUntil: "load" }); };
/** What the page reads, without what the printing copy adds. */
const pieces = (s: Studio) => s.inner().evaluate(() => [...document.querySelectorAll("body, body *")].filter((e) => !e.matches("style, script")).flatMap((e) => [...e.childNodes].filter((n) => n.nodeType === 3 && n.nodeValue!.trim()).map((n) => n.nodeValue!.trim()))) as Promise<string[]>;
const kept = (s: Studio) => s.page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.endsWith(":page-text")).length) as Promise<number>;

/** This time what concerns the place words go back to, and waiting for saves. */
const PARTS = ["walk zh", "walk en", "back while typing", "not saved, then the arrow", "publish and the AI with words not saved", "a row added above", "a row added above while away", "undo after a row was added", "publish while a save is on its way", "publish straight after coming back", "no answer"];
const step: typeof run = async (name, what) => { if (PARTS.includes(name)) await run(name, what); };

async function walk(lang: Lang) {
  const c = await company("leave", lang), w = words[lang], at = lang, more = lang === "zh" ? "（改）" : " (new)";
  const card = (s: Studio, p: Project) => s.page.locator(`a[href*="${p.path}"]`).first();
  /** To the list of projects and from there into the page, as a person gets there: the site is loaded once and stays. */
  const enter = async (s: Studio, p: Project) => { await calm(s); await card(s, p).waitFor({ timeout: 20_000 }); await card(s, p).click(); await s.page.waitForURL(`**${p.path}*`); await ready(s); };
  const open = async (title: string, html: string) => {
    const p = await c.project(title, title, html), s = await studio(c.id("ann"), lang, p), asked: string[] = [];
    s.page.on("dialog", (d: any) => { asked.push(d.type()); void d.accept(); });
    await s.page.goto(`${SITE}/home`, { waitUntil: "load" });
    await s.page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
    await s.page.evaluate(() => { (window as any).stays = true; });
    await enter(s, p);
    return { p, s, asked, stays: () => s.page.evaluate(() => (window as any).stays === true) as Promise<boolean> };
  };
  const home = (s: Studio) => s.page.waitForURL("**/home*", { timeout: 20_000 });
  const arrow = (s: Studio) => s.page.getByRole("link", { name: s.t("工程"), exact: true }).first().click();
  const says = (s: Studio, x: string) => s.says(s.t("你的字：{text}", { text: x }));

  await step("back while typing", async () => {
    const { p, s, asked, stays } = await open("back", report(lang)), next = w.lead + more, html = report(lang).replace(w.lead, next);
    await s.click(w.lead); await s.retype(next);
    await s.page.goBack(); await home(s);
    check(`${at}: Back while typing, without a question: the words are saved`, await until(async () => (await p.html()) === html) && !asked.length && await stays(), { asked, stays: await stays() });
    check(`${at}: and nothing is left in the tab`, await until(async () => (await kept(s)) === 0));
    await reload(s);
    await enter(s, p);
    check(`${at}: on return the page has them and nothing is said to be missing`, (await shown(s)).includes(next) && !(await text(s)).includes(s.t("不要了")), await text(s));
    await s.click(w.title); await s.retype(w.title + more);
    await s.page.goBack(); await home(s);
    await s.page.goForward();
    await ready(s);
    check(`${at}: straight back again, perhaps before the answer: nothing is said to be missing`, !(await text(s)).includes(s.t("不要了")) && (await p.html()).includes(w.title + more) && await until(async () => (await shown(s)).includes(w.title + more)), [await text(s), await shown(s)]);
    check(`${at}: no error`, !s.errors.length, s.errors);
    await s.context.close();
  });

  await step("not saved, then the arrow", async () => {
    const { p, s, asked, stays } = await open("arrow", report(lang)), next = w.lead + more;
    await s.click(w.lead); await s.retype(next);
    await p.hold("bob");
    await arrow(s); await home(s);
    check(`${at}: the arrow while a colleague has the AI write: no question, nothing saved, the words are kept`, !asked.length && await stays() && await until(async () => (await kept(s)) === 1) && await p.html() === report(lang), asked);
    await wait(600); await p.hold(null);
    await enter(s, p);
    check(`${at}: on return the words are there`, await says(s, next), await text(s));
    check(`${at}: with the reason`, (await text(s)).includes(lang === "zh" ? "Bob Wu 正在让 AI 修改" : "Bob Wu is having the AI edit"), await text(s));
    await s.shot("30-回来后字还在");
    await s.button("重试").click();
    check(`${at}: Retry saves them, and the notice goes`, await until(async () => (await p.html()) === report(lang).replace(w.lead, next)) && await until(async () => !(await text(s)).includes(s.t("不要了"))), await text(s));
    await s.settled();
    await arrow(s); await home(s); await enter(s, p);
    check(`${at}: and does not come back`, !(await text(s)).includes(s.t("不要了")) && await kept(s) === 0);
    await s.context.close();
  });

  await step("offline", async () => {
    const { p, s, asked } = await open("offline", report(lang)), next = w.lead + more, title = w.title + more;
    await s.click(w.title); await s.retype(title);
    await s.context.setOffline(true);
    await s.beside();
    check(`${at}: offline: not saved, said so`, await says(s, title), await text(s));
    await s.click(w.lead); await s.retype(next);
    await arrow(s).catch((e: Error) => note(`${at}: offline arrow: ${e.message.slice(0, 80)}`));
    await wait(1500);
    note(`${at}: offline, the arrow leads to ${s.page.url()}, asked ${JSON.stringify(asked)}`);
    await s.context.setOffline(false);
    await s.page.goto(`${SITE}/home`, { waitUntil: "load" });
    await enter(s, p);
    check(`${at}: online again and back in the page: both texts are there`, await says(s, title) && await says(s, next), await text(s));
    check(`${at}: the page is as it was`, await p.html() === report(lang));
    await s.shot("31-断网后回来");
    await s.button("复制").first().click();
    if (await s.page.evaluate(() => navigator.clipboard?.readText ? 1 : 0) && s.context.browser().browserType().name() === "chromium") check(`${at}: Copy copies them`, [title, next].includes(await s.page.evaluate(() => navigator.clipboard.readText())));
    await s.button("不要了").first().click();
    await s.button("重试").first().click();
    check(`${at}: one discarded, one saved`, await until(async () => { const h = await p.html(); return h !== report(lang) && h.includes(title) !== h.includes(next); }));
    await s.context.close();
  });

  await step("reload while typing", async () => {
    const { p, s, asked } = await open("reload", report(lang)), next = w.lead + more;
    await s.click(w.lead); await s.retype(next);
    await s.page.reload({ waitUntil: "load" }); await ready(s);
    check(`${at}: loaded again while typing: the browser asks, and the words are there, or saved`, asked.join() === "beforeunload" && ((await p.html()).includes(next) || (await says(s, next) && (await text(s)).includes(LEFT[lang]))), { asked, text: await text(s) });
    await s.context.close();
  });

  await step("spaces", async () => {
    const [first, sum, unit, to] = lang === "zh" ? ["今天天气好", "合计:", "元", "总计:"] : ["Fine weather today", "Sum:", "euros", "Total:"];
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>x</title></head><body style="font:24px/2 sans-serif;padding:60px"><p>\u3000\u3000${first}</p><p>&emsp;&emsp;${first} 2</p><p id="s">${sum}&nbsp;<b>288</b>&nbsp;${unit}</p></body></html>`;
    const { p, s } = await open("spaces", html);
    const line = async () => (await s.inner().evaluate(() => document.getElementById("s")!.textContent)) as string;
    // from the end of the box, as a person who leaves its beginning alone
    const place = async (n: string) => { const b = await s.inner().locator(n).boundingBox(); return { x: b.x + 80, y: b.y + b.height / 2 }; };
    const click = async (n: string) => { const a = await place(n); await s.page.mouse.move(a.x - 3, a.y); await s.page.mouse.move(a.x, a.y, { steps: 3 }); await s.hovering.waitFor(); await s.page.mouse.down(); await s.page.mouse.up(); await s.field.waitFor(); };
    const end = (x: Studio) => x.field.evaluate((e: HTMLTextAreaElement) => e.setSelectionRange(e.value.length, e.value.length));
    await click("p >> nth=0");
    check(`${at}: the box has the spaces at the beginning`, await s.field.inputValue() === `\u3000\u3000${first}`, await s.field.inputValue());
    await end(s); await s.page.keyboard.type("!"); await s.beside();
    let want = html.replace(`${first}<`, `${first}!<`);
    check(`${at}: two full-width spaces stay`, await until(async () => (await p.html()) === want), await p.html());
    await click("p >> nth=1"); await end(s); await s.page.keyboard.type("!"); await s.beside();
    want = want.replace(`${first} 2<`, `${first} 2!<`);
    check(`${at}: so does &emsp;`, await until(async () => (await p.html()) === want), await p.html());
    const b = await s.at("288"); await s.page.mouse.move(b.box.x - 25, b.y); await s.page.mouse.move(b.box.x - 22, b.y, { steps: 3 }); await s.hovering.waitFor(); await s.page.mouse.down(); await s.page.mouse.up(); await s.field.waitFor();
    check(`${at}: &nbsp; is in the box`, await s.field.inputValue() === `${sum}\u00a0`, await s.field.inputValue());
    await s.field.evaluate((e: HTMLTextAreaElement, n: number) => e.setSelectionRange(0, n), sum.length); await s.page.keyboard.type(to); await s.beside();
    want = want.replace(`${sum}&nbsp;`, `${to}&nbsp;`);
    check(`${at}: and stays before the bold number`, await until(async () => (await p.html()) === want), await p.html());
    check(`${at}: the preview shows the same`, await until(async () => (await line()) === `${to}\u00a0288\u00a0${unit}`), await line());
    await s.settled(); await s.shot("32-首尾空格");
    for (let i = 0; i < 3; i++) { await s.button("撤销@edit").click(); await wait(150); }
    check(`${at}: three times Undo: byte for byte the page it was`, await until(async () => (await p.html()) === html), await p.html());
    check(`${at}: in the preview too`, await line() === `${sum}\u00a0288\u00a0${unit}`, await line());
    await s.context.close();
  });

  await step("doubled tags", async () => {
    const same = lang === "zh" ? "重点" : "Key", html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>x</title></head><body style="font:24px/2 sans-serif;padding:60px"><h1>${w.title}</h1><p><b>${same}<p>${same}</p></b><table><font color=red>${same}<tr><td>${same}</table><i>a & b</i></body></html>`;
    const { p, s } = await open("tags", html), spots = await s.inner().getByText(same, { exact: true }).all();
    let boxes = 0;
    note(`${at}: ${spots.length} places read "${same}"`);
    for (const [i, l] of spots.entries()) {
      const b = await l.boundingBox(), before = await pieces(s);
      const x = b.x + 8, y = b.y + b.height / 2;
      await s.page.mouse.move(x - 3, y); await s.page.mouse.move(x, y, { steps: 3 }); await wait(300);
      if (!(await s.hovering.count())) {
        await s.page.mouse.click(x, y);
        check(`${at}: place ${i + 1} cannot be told for certain: no box, the way to the AI`, await s.says(s.t("这些字不能点着改，请让 AI 改。")) && !(await s.field.count()));
        await s.shot(`33-拿不准的字-${i + 1}`);
        await s.button("关闭").first().click();
        continue;
      }
      boxes++;
      await s.page.mouse.down(); await s.page.mouse.up(); await s.field.waitFor(); await s.retype(`N${i}`); await s.beside(); await s.settled(); await wait(300);
      const after = await pieces(s);
      const differ = before.flatMap((t: string, n: number) => (t === after[n] ? [] : [`${t}>${after[n]}`]));
      check(`${at}: place ${i + 1}: that one alone changed`, differ.length === 1 && differ[0] === `${same}>N${i}` && ((await p.html()).match(new RegExp(`N${i}`, "g")) ?? []).length === 1, { differ, html: await p.html() });
      const now = await s.inner().evaluate(() => document.body.innerText.replace(/\s+/g, " "));
      await reload(s); await ready(s);
      check(`${at}: place ${i + 1}: loaded again it reads the same`, await s.inner().evaluate(() => document.body.innerText.replace(/\s+/g, " ")) === now, now);
    }
    note(`${at}: ${boxes} of ${spots.length} can be typed over`);
    await s.click("a & b"); await s.retype("a &lt b"); await s.beside();
    check(`${at}: "a &lt b" is saved as it was typed`, await until(async () => (await p.html()).includes("<i>a &amp;lt b</i>")) && await until(async () => (await shown(s)).includes("a &lt b")), await p.html());
    check(`${at}: no error`, !s.errors.length, s.errors);
    await s.context.close();
  });

  await step("publish and the AI with words not saved", async () => {
    const { p, s } = await open("publish", report(lang)), next = w.lead + more, dialog = s.page.locator("dialog[open]");
    await s.click(w.lead); await s.retype(next);
    await p.hold("bob"); await s.beside();
    await says(s, next);
    await p.hold(null);
    await s.page.evaluate(() => window.dispatchEvent(new Event("focus")));
    const publish = s.button("发布").first();
    await until(() => publish.isEnabled(), 15_000);
    await publish.click();
    check(`${at}: Publish: no window, the notice says what comes first`, await s.says(s.t(FIRST)) && !(await dialog.count()), await text(s));
    await s.shot("34-先处理没存的字");
    const box = s.page.locator("form textarea").first(), ask = lang === "zh" ? "标题改成蓝色" : "Make the title blue";
    await box.fill(ask); await box.press("Enter"); await wait(1200);
    check(`${at}: nor does the AI begin; the request stays in the box`, await p.asked() === 0 && await box.inputValue() === ask && await s.says(s.t(FIRST)), await box.inputValue());
    await s.button("重试").click();
    check(`${at}: after Retry the notice is gone`, await until(async () => !(await text(s)).includes(s.t(FIRST))) && await until(async () => (await p.html()).includes(next)));
    await s.settled(); await publish.click();
    check(`${at}: and Publish opens its window`, await until(async () => (await dialog.count()) === 1));
    await s.context.close();
  });

  const GONE = "原来的字已经不在了，放不回去。请复制你的字，再找地方改。", names = lang === "zh" ? ["华北", "华东", "华南"] : ["North", "East", "South"];
  const table = (...rows: [string, string][]) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>x</title></head><body style="font:24px/2 sans-serif;padding:60px"><h1>${w.title}</h1><table>${rows.map(([a, b]) => `<tr><td style="width:240px">${a}</td><td>${b}</td></tr>`).join("")}</table></body></html>`;
  const two = table([names[1], "10%"], [names[2], "10%"]), three = table([names[0], "10%"], [names[1], "10%"], [names[2], "10%"]);
  /** Types over the nth place with these words. */
  const type = async (s: Studio, words: string, nth: number, next: string) => {
    const b = await s.inner().getByText(words, { exact: true }).nth(nth).boundingBox(), x = b.x + 12, y = b.y + b.height / 2;
    await s.page.mouse.move(x - 3, y); await s.page.mouse.move(x, y, { steps: 3 }); await s.hovering.waitFor(); await s.page.mouse.down(); await s.page.mouse.up(); await s.field.waitFor(); await s.retype(next);
  };
  /** Every save waits until the gate is opened. */
  const gate = async (s: Studio) => {
    let go = () => {}, posts = 0;
    const opened = new Promise<void>((r) => { go = r; });
    await s.page.route("**/pages/**", async (r: any) => { if (r.request().method() === "POST" && r.request().headers()["next-action"]) { posts++; await opened; } await r.continue().catch(() => {}); });
    return { go: () => go(), posts: () => posts };
  };
  const dialogs = (s: Studio) => s.page.locator("dialog[open]").count() as Promise<number>;

  await step("a row added above", async () => {
    const { p, s } = await open("rows", two);
    await type(s, "10%", 1, "25%");
    await p.other(three);
    await s.beside();
    check(`${at}: 25% for the south, a row was added above meanwhile: not saved, said so`, await says(s, "25%") && await until(async () => (await shown(s)).includes(names[0])), [await text(s), await shown(s)]);
    await until(() => s.button("重试").isEnabled(), 15_000); await s.button("重试").click();
    check(`${at}: Retry says that it cannot be told where the words belong`, await s.says(s.t(GONE)), await text(s));
    await wait(800);
    check(`${at}: and writes into no other row`, await p.html() === three && (await text(s)).includes("25%"), await p.html());
    await s.shot("35-多了一行后重试");
    await s.button("不要了").first().click();
    // these words stand once: they are found again
    await type(s, names[2], 0, `${names[2]} 2`);
    const four = three.replace("</table>", `<tr><td>${w.title} 4</td><td>10%</td></tr></table>`).replace("<table>", `<table><tr><td>${w.title} 0</td><td>5%</td></tr>`);
    await p.other(four); await s.beside(); await says(s, `${names[2]} 2`);
    await until(async () => (await shown(s)).includes(`${w.title} 0`)); await calm(s);
    await until(() => s.button("重试").isEnabled(), 15_000); await s.button("重试").click();
    const want = four.replace(`>${names[2]}<`, `>${names[2]} 2<`);
    check(`${at}: words that stand once go back to their place`, await until(async () => (await p.html()) === want), await p.html());
    check(`${at}: no error`, !s.errors.length, s.errors);
    await s.context.close();
  });

  await step("a row added above while away", async () => {
    const { p, s } = await open("rowsaway", two);
    await type(s, "10%", 1, "25%");
    await p.hold("bob"); await s.beside(); await says(s, "25%");
    await arrow(s); await home(s);
    await p.hold(null); await p.other(three);
    await enter(s, p);
    check(`${at}: away and back, a row was added meanwhile: the words are there`, await says(s, "25%"), await text(s));
    await until(() => s.button("重试").isEnabled(), 15_000); await s.button("重试").click();
    check(`${at}: Retry says that it cannot be told where they belong`, await s.says(s.t(GONE)), await text(s));
    await wait(800);
    check(`${at}: and writes into no other row, after being away`, await p.html() === three && (await text(s)).includes("25%"), await p.html());
    await s.shot("36-离开再回来后重试");
    await s.context.close();
  });

  await step("undo after a row was added", async () => {
    const { p, s } = await open("undo", two);
    await type(s, "10%", 1, "25%"); await s.beside();
    const mine = table([names[1], "10%"], [names[2], "25%"]), row = table([names[0], "25%"], [names[1], "25%"], [names[2], "25%"]);
    await until(async () => (await p.html()) === mine); await s.settled();
    await p.other(row);
    await s.button("撤销@edit").click(); await wait(1500);
    check(`${at}: Undo after somebody added a row: it changes no row`, await p.html() === row, await p.html());
    await s.context.close();
  });

  await step("publish while a save is on its way", async () => {
    const { p, s } = await open("wait", report(lang)), next = w.lead + more, publish = s.button("发布").first(), g = await gate(s);
    await s.click(w.lead); await s.retype(next);
    await publish.click(); await publish.click({ force: true }).catch(() => {});
    await wait(1500);
    check(`${at}: Publish while the save is on its way: no window yet, the button is off, "saving" is shown`, await dialogs(s) === 0 && await publish.isDisabled() && (await text(s)).includes(s.t("保存中…")) && !(await p.html()).includes(next), await text(s));
    await s.shot("37-等保存");
    g.go();
    check(`${at}: then the window opens, once`, await until(async () => (await dialogs(s)) === 1) && (await p.html()).includes(next));
    const dialog = s.page.locator("dialog[open]");
    await dialog.getByRole("button", { name: s.t("发布"), exact: true }).last().click();
    check(`${at}: what is published has the new words`, await until(async () => !!(await p.slug()), 15_000));
    const context = await s.context.browser().newContext(), page = await context.newPage();
    await page.goto(`${SITE}/p/${await p.slug()}`, { waitUntil: "load" });
    const read = async () => { let all = ""; for (const f of page.frames()) all += await f.evaluate(() => document.body?.innerText ?? "").catch(() => ""); return all; };
    check(`${at}: a reader sees them`, await until(async () => (await read()).includes(next)), await read());
    await context.close(); await s.context.close();
  });

  for (const refused of [false, true]) await step("publish straight after coming back", async () => {
    const { p, s } = await open(`back${refused ? 1 : 0}`, report(lang)), next = w.lead + more, g = await gate(s), how = refused ? "refused" : "saved";
    await s.click(w.lead); await s.retype(next);
    await arrow(s); await home(s); await card(s, p).click(); await s.page.waitForURL(`**${p.path}*`);
    const publish = s.button("发布").first();
    await publish.waitFor(); await until(() => publish.isEnabled());
    await wait(500);
    check(`${at}: straight back, the save has no answer yet: "saving" stands in the place of the page`, (await text(s)).includes(s.t("保存中…")) && !s.inner() && g.posts() === 1, [await text(s), g.posts()]);
    await publish.click(); await wait(800);
    check(`${at}: Publish waits`, await dialogs(s) === 0 && await publish.isDisabled(), await text(s));
    if (!refused) await s.shot("38-回来后等保存");
    if (refused) await p.hold("bob");
    g.go();
    if (refused) check(`${at}: ${how}: no window, the notice has the words`, await until(async () => (await text(s)).includes(next) && (await text(s)).includes(s.t(FIRST)), 20_000) && await dialogs(s) === 0, await text(s));
    else check(`${at}: ${how}: the window opens, and the page has the new words`, await until(async () => (await dialogs(s)) === 1, 20_000) && (await p.html()).includes(next), await text(s));
    await s.context.close();
  });

  await step("no answer", async () => {
    const { p, s } = await open("mute", report(lang)), next = w.lead + more, publish = s.button("发布").first(), g = await gate(s);
    await s.click(w.lead); await s.retype(next); await publish.click();
    const from = Date.now();
    check(`${at}: no answer at all: it gives up, and the notice has the words`, await until(async () => (await text(s)).includes(next) && (await text(s)).includes(s.t(FIRST)), 20_000) && Date.now() - from > 12_000 && await dialogs(s) === 0, [Date.now() - from, await text(s)]);
    note(`${at}: gave up after ${Date.now() - from} ms`);
    await until(() => publish.isEnabled());
    check(`${at}: the way out is there: Retry, Discard, Copy and Publish can be pressed`, await s.button("重试").isEnabled() && await s.button("不要了").isEnabled() && await publish.isEnabled());
    await s.shot("39-一直没有回答");
    g.go();
    check(`${at}: the answer comes late: the page is looked at again and the notice goes`, await until(async () => (await shown(s)).includes(next) && !(await text(s)).includes(s.t("不要了")), 15_000), [await text(s), await shown(s)]);
    check(`${at}: the page has the words once`, (await p.html()) === report(lang).replace(w.lead, next));
    await until(() => publish.isEnabled()); await publish.click();
    check(`${at}: and Publish opens its window`, await until(async () => (await dialogs(s)) === 1), await text(s));
    await s.context.close();
  });
}

await Promise.all((["zh", "en"] as const).map((lang) => step(`walk ${lang}`, () => walk(lang))));
await finish();
