// Temporary: words of a free page changed by hand, as a person does it, in a production build.   flow.mts chromium | firefox | webkit
import { NO_EDIT_ON_PHONE } from "../../apps/web/lib/pages/phone";
import { check, company, finish, note, SITE, step as run, studio, until, wait, type Lang, type Project, type Studio } from "./common.mts";
import { busy, pasted, report, words } from "./pages.mts";

/* eslint-disable @typescript-eslint/no-explicit-any */
/** This time the parts for changing words, undo and publishing only. */
const PARTS = ["desktop zh", "desktop en", "edits", "one after another without a pause", "undo", "refresh, publish"];
const step: typeof run = async (name, what) => { if (PARTS.includes(name)) await run(name, what); };
const shown = async (s: Studio) => (await s.inner().evaluate(() => document.body.innerText)).replace(/\s+/g, " ") as string;
const same = async (p: Project, html: string) => { const now = await p.html(); return { ok: now === html, more: { now: now.slice(now.indexOf("<main>") + 1, now.indexOf("</main>")) } }; };
const edit = async (s: Studio, from: string, to: string) => { await s.click(from); await s.retype(to); await s.beside(); await s.field.waitFor({ state: "detached" }); };

async function desktop(lang: Lang) {
  const c = await company("flow", lang), w = words[lang], at = `desktop, ${lang}`, more = lang === "zh" ? "（改）" : " (new)";
  const p = await c.project("report", w.title, report(lang));
  let html = report(lang);
  const s = await studio(c.id("ann"), lang, p);
  await s.load();
  await s.shot("01-打开");

  await step("hover", async () => {
    await s.point(w.lead);
    const line = await s.page.locator("[data-edit-words] > div[aria-hidden]").evaluate((e: Element) => { const st = getComputedStyle(e), r = e.getBoundingClientRect(); return { style: st.outlineStyle, w: r.width, h: r.height }; });
    const box = (await s.at(w.lead)).box;
    check(`${at}: a dashed frame around the words the pointer is on`, line.style === "dashed" && Math.abs(line.h - box.height) < 20 && line.w > 100, { line, box });
    await s.shot("02-指着出现虚线框");
    await s.page.mouse.move(700, 5);
    check(`${at}: gone when the pointer leaves`, await until(async () => !(await s.hovering.count())));
  });

  await step("edits", async () => {
    const all: [string, string][] = [[w.title, w.title + more], [w.lead, w.lead + more], [w.items[1], w.items[1] + more], [w.td[1], w.td[1] + more], [w.quote, w.quote + more]];
    for (const [i, [from, to]] of all.entries()) {
      await s.click(from);
      check(`${at}: one click and the caret is in a box with those words: ${from}`, await s.field.evaluate((e: HTMLTextAreaElement) => document.activeElement === e && e.value) === from);
      await s.retype(to);
      if (i === 1) await s.shot("03-正在改");
      const before = await p.html();
      if (i === 0) check(`${at}: nothing is saved while typing`, before === html);
      await s.beside();
      html = html.replace(i === 0 ? `<h1>${from}` : `>${from}<`, i === 0 ? `<h1>${to}` : `>${to}<`);
      check(`${at}: a press beside it saves by itself, the rest stays byte for byte: ${from}`, await until(async () => (await same(p, html)).ok), (await same(p, html)).more);
      check(`${at}: and the page shows it: ${to}`, await until(async () => (await shown(s)).includes(to)), await shown(s));
    }
    check(`${at}: it says that it is saved`, await s.says(s.t("已保存")));
    await s.shot("04-已保存");
    check(`${at}: several changes are one version`, JSON.stringify(await p.versions()) === JSON.stringify(["1 first", "2 by-hand"]), await p.versions());
    check(`${at}: the AI was not asked`, await p.asked() === 0);
  });

  await step("one after another without a pause", async () => {
    await s.click(w.items[0]); await s.retype(w.items[0] + more);
    await s.click(w.items[2]); await s.retype(w.items[2] + more);
    await s.click(w.td[3]); await s.retype(w.td[3] + more);
    await s.page.keyboard.press("Enter");
    for (const x of [w.items[0], w.items[2], w.td[3]]) html = html.replace(`>${x}<`, `>${x}${more}<`);
    check(`${at}: three places one after another, straight from box to box: no word lost`, await until(async () => (await same(p, html)).ok), (await same(p, html)).more);
  });

  await step("undo", async () => {
    await s.page.keyboard.press("ControlOrMeta+Z");
    html = html.replace(`>${w.td[3]}${more}<`, `>${w.td[3]}<`);
    check(`${at}: Ctrl+Z takes the last change back`, await until(async () => (await same(p, html)).ok), (await same(p, html)).more);
    await s.beside();
    await s.button("撤销@edit").click();
    html = html.replace(`>${w.items[2]}${more}<`, `>${w.items[2]}<`);
    check(`${at}: Undo the one before`, await until(async () => (await same(p, html)).ok), (await same(p, html)).more);
    check(`${at}: the page shows it`, await until(async () => { const t = await shown(s); return t.includes(w.items[2]) && !t.includes(w.items[2] + more); }), await shown(s));
    await s.settled();
    await s.shot("05-撤销后");
  });

  await step("a tab and a link", async () => {
    await s.click(w.tabs[1]);
    check(`${at}: a click on a tab opens the box`, await s.field.inputValue() === w.tabs[1]);
    check(`${at}: and the tab turns as usual`, await until(async () => (await shown(s)).includes(w.panels[1])), await shown(s));
    await s.shot("06-选项卡照常切换");
    await s.retype(w.tabs[1] + more);
    await s.beside();
    html = html.replace(`<button>${w.tabs[1]}<`, `<button>${w.tabs[1]}${more}<`);
    check(`${at}: words of a button are saved`, await until(async () => (await same(p, html)).ok), (await same(p, html)).more);
    const url = s.inner().url();
    await s.point(w.link);
    const hint = s.t("按住 {key} 点打开链接", { key: "Ctrl" });
    check(`${at}: a link says how to open it`, await s.says(hint));
    await s.shot("07-链接旁的提示");
    await s.click(w.link);
    await s.retype(w.link + more);
    await s.beside();
    html = html.replace(`>${w.link}<`, `>${w.link}${more}<`);
    check(`${at}: a link's words are saved, and the page did not leave`, await until(async () => (await same(p, html)).ok) && s.inner()?.url() === url, (await same(p, html)).more);
    await s.context.route("https://fair.example/**", (r: any) => r.fulfill({ body: "fair" }));
    await s.point(w.link + more);
    const popup = s.context.waitForEvent("page", { timeout: 8000 });
    await s.page.keyboard.down("Control");
    await s.page.mouse.down(); await s.page.mouse.up();
    await s.page.keyboard.up("Control");
    const tab = await popup;
    await tab.waitForURL("https://fair.example/").catch(() => {});
    check(`${at}: Ctrl+click opens it in a new tab`, tab.url() === "https://fair.example/" && !(await s.field.count()), tab.url());
    await tab.close();
  });

  await step("drawn, emptied", async () => {
    const f = await s.at("1,240");
    await s.page.mouse.move(f.x, f.y); await wait(200);
    await s.page.mouse.click(f.x, f.y);
    check(`${at}: words the page writes itself: said so, no box`, await s.says(s.t("这些字不能点着改，请让 AI 改。")) && !(await s.field.count()));
    await s.shot("08-不能点的字");
    await s.button("关闭").first().click();
    await s.click(w.small); await s.page.keyboard.press("ControlOrMeta+A"); await s.page.keyboard.press("Backspace"); await s.beside();
    check(`${at}: all words deleted: nothing changed, said so`, await s.says(lang === "zh" ? "字没有变。" : "Nothing was changed.") && (await same(p, html)).ok, (await same(p, html)).more);
    await s.shot("09-删空");
    await s.button("让 AI 改").click();
    check(`${at}: one press and the box for the AI is ready`, await until(async () => s.page.evaluate(() => document.activeElement?.matches("form textarea") ?? false)));
  });

  await step("input method, paste", async () => {
    await s.click(w.small);
    await s.page.keyboard.press("ControlOrMeta+A");
    const cdp = engineCdp ? await s.context.newCDPSession(s.page) : null;
    const compose = async (text: string) => {
      if (cdp) return cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
      await s.field.evaluate((e: HTMLTextAreaElement, x: string) => { if (!(e as any).begun) { (e as any).begun = true; e.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); } e.value = x; e.setSelectionRange(x.length, x.length); e.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertCompositionText", isComposing: true, data: x })); }, text);
    };
    await compose("nian"); await wait(150);
    await s.field.evaluate((e: Element) => e.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 229, isComposing: true, bubbles: true, cancelable: true })));
    check(`${at}: Enter that picks a word leaves the box open, and nothing is saved`, await s.field.count() === 1 && (await same(p, html)).ok);
    await s.page.evaluate(() => { (document as any).hasFocus = () => false; });
    await s.field.evaluate((e: Element) => e.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
    await wait(500);
    check(`${at}: another window in the middle of a word: nothing half-written is saved`, (await same(p, html)).ok, (await same(p, html)).more);
    await s.page.evaluate(() => { delete (document as any).hasFocus; });
    await compose("nianhui"); await wait(150);
    if (cdp) await cdp.send("Input.insertText", { text: "年会" });
    else await s.field.evaluate((e: HTMLTextAreaElement) => { e.value = "年会"; e.dispatchEvent(new InputEvent("input", { bubbles: true, data: "年会" })); e.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "年会" })); (e as any).begun = false; });
    await compose("年会wan"); await wait(150);
    const inBox = await s.field.inputValue();
    await s.beside();
    await s.field.waitFor({ state: "detached" });
    const now = async () => /<small>(.*?)<\/small>/.exec(await p.html())![1];
    check(`${at}: a press elsewhere in the middle of a word: all that stood in the box is saved`, inBox.startsWith("年会") && await until(async () => (await now()) === inBox), { inBox, now: await now() });
    const was = await now();
    html = html.replace(`<small>${w.small}<`, `<small>${was}<`);
    const other = await s.context.newPage();
    await other.setContent(`<p id="x"><b style="color:red">Bold</b> <i>and</i></p><p>second &lt;line&gt;</p>`);
    await other.keyboard.press("ControlOrMeta+A"); await other.keyboard.press("ControlOrMeta+C");
    await other.close(); await s.page.bringToFront();
    await s.click(was); await s.page.keyboard.press("ControlOrMeta+A"); await s.page.keyboard.press("ControlOrMeta+V"); await wait(200);
    const pastedText = await s.field.inputValue();
    await s.beside();
    html = html.replace(`<small>${was}<`, `<small>Bold and second &lt;line&gt;<`);
    check(`${at}: formatted text pasted: the words only, on one line`, pastedText === "Bold and second <line>" && await until(async () => (await same(p, html)).ok), { pastedText, now: await now() });
  });

  await step("refresh, publish", async () => {
    await s.settled();
    await s.page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {}); await wait(300); note(`reload at ${new Date().toISOString()}`); await s.load(() => s.page.reload({ waitUntil: "load" }));
    check(`${at}: after loading again everything is there`, (await shown(s)).includes(w.title + more) && (await same(p, html)).ok, await shown(s));
    await s.shot("10-刷新后");
    const dialog = s.page.locator("dialog[open]"), submit = dialog.locator("form button[type=submit]").first();
    await s.button("发布").first().click();
    await dialog.waitFor();
    await dialog.getByRole("button", { name: s.t("发布"), exact: true }).last().click();
    check(`${at}: published`, await until(async () => !!(await p.slug()), 15_000));
    const link = `${SITE}/p/${await p.slug()}`;
    const reader = async () => {
      const context = await s.context.browser().newContext(), page = await context.newPage();
      await page.goto(link, { waitUntil: "load" }); await until(() => page.frames().length > 1); await wait(700);
      let text = "", source = "";
      for (const f of page.frames()) { text += await f.evaluate(() => document.body?.innerText ?? "").catch(() => ""); source += await f.content().catch(() => ""); }
      await context.close();
      return { text: text.replace(/\s+/g, " "), source };
    };
    let r = await reader();
    check(`${at}: a reader sees the changed words`, r.text.includes(w.title + more), r.text);
    check(`${at}: and gets nothing that is for editing`, !/data-wd-text|wd-texts|wd:words|wd:edit/.test(r.source));
    await s.page.keyboard.press("Escape");
    await until(async () => !(await dialog.count()));
    await edit(s, w.title + more, `${w.title} 2`);
    html = html.replace(`<h1>${w.title}${more}`, `<h1>${w.title} 2`);
    check(`${at}: changed again after publishing: a version of its own`, await until(async () => (await same(p, html)).ok) && (await p.versions()).length === 3, await p.versions());
    r = await reader();
    check(`${at}: the link stays as it was published`, r.text.includes(w.title + more) && !r.text.includes(`${w.title} 2`), r.text);
    await s.settled(); await wait(1200);
    await s.button("发布").first().click();
    await dialog.waitFor();
    check(`${at}: the window offers to publish the update`, await until(async () => await submit.innerText() === s.t("发布更新") || (await dialog.innerText()).includes(s.t("发布更新"))), await dialog.innerText());
    await s.shot("11-提示发布更新");
    await dialog.getByRole("button", { name: s.t("发布更新"), exact: true }).last().click();
    check(`${at}: then the link has it`, await until(async () => (await reader()).text.includes(`${w.title} 2`), 20_000));
    await s.page.keyboard.press("Escape");
    await until(async () => !(await dialog.count()));
  });

  await step("history", async () => {
    await s.page.getByRole("button", { name: s.t("更多"), exact: true }).click();
    await s.page.getByRole("menuitem").filter({ hasText: s.t("版本") }).first().click();
    const dialog = s.page.locator("dialog[open]");
    await dialog.waitFor();
    check(`${at}: the history names it`, (await dialog.innerText()).includes(s.t("改了文字")), await dialog.innerText());
    await s.shot("12-版本历史");
    await dialog.getByRole("button", { name: s.t("回退到这版"), exact: true }).last().click();
    check(`${at}: and goes back to before the changes`, await until(async () => (await same(p, report(lang))).ok) && await until(async () => { try { return !(await shown(s)).includes(more.trim()); } catch { return false; } }), await p.versions());
  });

  await step("a colleague", async () => {
    await s.page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {}); await wait(300); note(`reload at ${new Date().toISOString()}`); await s.load(() => s.page.reload({ waitUntil: "load" }));
    const b = await studio(c.id("bob"), lang, p);
    await b.load();
    await edit(b, w.quote, w.quote + " B");
    await until(async () => (await p.html()).includes(w.quote + " B"));
    await s.click(w.items[0]); await s.retype(w.items[0] + " A"); await s.beside();
    check(`${at}: a colleague was first: my words are kept, and it says why`, await s.says(s.t("你的字：{text}", { text: w.items[0] + " A" })) && !(await p.html()).includes(w.items[0] + " A"));
    await s.shot("13-同事先改了");
    check(`${at}: and the colleague's words arrive`, await until(async () => { try { return (await shown(s)).includes(w.quote + " B"); } catch { return false; } }));
    await wait(800);
    await s.button("重试").click();
    check(`${at}: Retry puts mine into the new page, both are there`, await until(async () => { const h = await p.html(); return h.includes(w.items[0] + " A") && h.includes(w.quote + " B"); }));
    await b.page.evaluate(() => window.dispatchEvent(new Event("focus")));
    check(`${at}: the colleague sees mine on coming back to the window`, await until(async () => { try { return (await shown(b)).includes(w.items[0] + " A"); } catch { return false; } }));
    await p.hold("bob");
    await s.page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {}); await wait(300); note(`reload at ${new Date().toISOString()}`); await s.load(() => s.page.reload({ waitUntil: "load" }));
    const l = await s.at(w.lead);
    await s.page.mouse.move(l.x, l.y); await wait(500); await s.page.mouse.click(l.x, l.y); await wait(400);
    check(`${at}: while somebody has the AI write, nothing opens`, !(await s.hovering.count()) && !(await s.field.count()));
    await p.hold(null);
    const e = await studio(c.id("eve"), lang, p);
    await e.load();
    const q = await e.at(w.lead);
    await e.page.mouse.move(q.x, q.y); await wait(500); await e.page.mouse.click(q.x, q.y); await wait(400);
    check(`${at}: who may only look has no frame, no box and nothing of it in the page`, !(await e.hovering.count()) && !(await e.field.count()) && !(await e.inner().content()).includes("data-wd-text") && !(await e.button("撤销@edit").count()));
    check(`${at}: no error in any page`, !s.errors.length && !b.errors.length && !e.errors.length, [s.errors, b.errors, e.errors]);
    await b.context.close(); await e.context.close();
  });
  await s.context.close();

  await step("pasted page", async () => {
    const o = await c.project("pasted", w.title, pasted(lang)), d = await studio(c.id("ann"), lang, o);
    await d.load();
    let want = pasted(lang);
    for (const x of [w.td[3], w.td[0], w.lead]) { await edit(d, x, x + more); want = want.replace(x, x + more); }
    check(`${at}: a pasted old page: three changes, everything else byte for byte`, await until(async () => (await same(o, want)).ok), (await same(o, want)).more);
    await d.settled(); await d.shot("14-粘贴的旧网页");
    await d.context.close();
  });

  await step("a page that keeps interrupting", async () => {
    const o = await c.project("busy", w.title, busy(lang)), d = await studio(c.id("ann"), lang, o);
    await d.load();
    await d.click(w.title);
    await d.page.keyboard.type("XYZ", { delay: 30 });
    const stopped = await d.says(d.t("这个网页一直在打断你打字，所以先停下了。请让 AI 改。"));
    const typed = stopped ? await d.says("XYZ") : (await d.field.inputValue().catch(() => "")).includes("XYZ");
    check(`${at}: a page that keeps interrupting: no letter lost${stopped ? ", editing stopped and said so" : ", the box kept the caret"}`, typed);
    note(`${at}: interrupting page: ${stopped ? "stopped" : "went on"}`);
    if (stopped) { await d.shot("15-网页一直打断"); check(`${at}: nothing half-written was saved`, await o.html() === busy(lang)); }
    await d.context.close();
  });
}

async function phone(lang: Lang) {
  const c = await company("phone", lang), w = words[lang], at = `phone, ${lang}`;
  const p = await c.project("report", w.title, report(lang)), s = await studio(c.id("ann"), lang, p, true);
  await s.load();
  const l = await s.at(w.lead);
  await s.inner().evaluate(() => { (window as any).heard = []; for (const n of ["touchstart", "touchend", "touchcancel", "mousedown", "click"]) addEventListener(n, (e) => (window as any).heard.push(n + (e.isTrusted ? "" : " made up") + " " + (e.target as Element).tagName), true); });
  await s.page.touchscreen.tap(l.x, l.y);
  await wait(700);
  note(`${at}: the page heard ${JSON.stringify(await s.inner().evaluate(() => (window as any).heard))}`);
  check(`${at}: a tap says to ask the AI or use a computer; no box`, await s.says(s.t(NO_EDIT_ON_PHONE)) && !(await s.field.count()) && !(await s.hovering.count()));
  check(`${at}: nothing goes sideways`, await s.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await wait(300);
  await s.shot("20-手机点字的提示");
  await s.button("让 AI 改").tap();
  check(`${at}: one tap from there to the chat, ready to type`, await until(async () => s.page.evaluate(() => { const a = document.activeElement; if (!a?.matches("form textarea")) return false; const r = a.getBoundingClientRect(); return r.width > 0 && r.top >= 0 && r.bottom <= innerHeight; })));
  await wait(500);
  await s.shot("21-手机打开AI对话");
  check(`${at}: nothing was changed`, await p.html() === report(lang) && !s.errors.length, s.errors);
  const plain = await studio(c.id("eve"), lang, p, true);
  await plain.load();
  await plain.button("工具").tap(); await wait(900);
  note(`${at}: resize notices: ${s.loops.length} with the tap on words, ${plain.loops.length} when somebody who may only look opens Tools, without any of this code`);
  await plain.context.close();
  await s.context.close();
}

const engineCdp = process.argv[2] === "chromium";
await Promise.all((["zh", "en"] as const).map(async (lang) => { await step(`desktop ${lang}`, () => desktop(lang)); await step(`phone ${lang}`, () => phone(lang)); }));
await finish();
