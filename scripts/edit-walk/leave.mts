// Temporary: leaving the studio with words typed, special spaces, tags a browser doubles, and publishing with words not saved.   leave.mts chromium | firefox | webkit
import { check, company, finish, note, SITE, step, studio, until, wait, type Lang, type Project, type Studio } from "./common.mts";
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
}

await Promise.all((["zh", "en"] as const).map((lang) => step(`walk ${lang}`, () => walk(lang))));
await finish();
