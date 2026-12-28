// Temporary: whether the first keys after a click arrive.   keys.mts chromium | firefox | webkit
import { check, company, finish, note, step, studio, wait } from "./common.mts";
import { report, words } from "./pages.mts";

const TIMES = 20, w = words.en, targets = [w.title, w.lead, ...w.items, ...w.td, w.quote, w.small];
await step("keys", async () => {
  const c = await company("keys", "en"), p = await c.project("report", w.title, report("en")), s = await studio(c.id("ann"), "en", p);
  await s.load();
  // `rest`: how long the pointer is on the words before it presses; 0 is a press in the same moment it gets there
  for (const field of [false, true]) for (const rest of [250, 0]) for (const delay of [50, 100, 200, 300]) {
    let whole = 0, first = 0, none = 0;
    const lost: string[] = [], late: number[] = [];
    for (let i = 0; i < TIMES; i++) {
      const at = await s.at(targets[i % targets.length]);
      if (field) { await s.inner().locator("#ask").click(); await wait(60); }
      await s.page.mouse.move(at.x + 400, at.y + 3);
      await s.page.mouse.move(at.x, at.y, rest ? { steps: 4 } : {});
      if (rest) await wait(rest);
      await s.page.mouse.down();
      const t0 = Date.now();
      await s.page.mouse.up();
      await wait(Math.max(0, delay - (Date.now() - t0)));
      late.push(Date.now() - t0);
      await s.page.keyboard.press("Z");
      await wait(90);
      await s.page.keyboard.press("Q");
      await wait(200);
      const value = await s.field.count() ? await s.field.inputValue() as string : null;
      if (value === null) none++; else if (value.includes("ZQ")) whole++; else if (!value.includes("Z")) first++;
      if (!value?.includes("ZQ")) lost.push(JSON.stringify(value));
      await s.page.keyboard.press("Escape");
      await wait(60);
      if (value === null) await s.page.mouse.click(5, 400);
    }
    late.sort((a, b) => a - b);
    note(`first key ${delay} ms after the press, pointer ${rest ? "resting" : "just arrived"}${field ? ", the caret was in a field of the page" : ""}: ${whole}/${TIMES} whole, first key lost ${first}, no box ${none}; key really sent at ${late[0]} to ${late.at(-1)} ms ${lost.join(" ")}`);
    if (rest) check(`${delay} ms after the press${field ? ", from a field of the page" : ""}: no key lost`, whole === TIMES, lost);
  }
  check("nothing was saved by any of it", await p.html() === report("en"));
});
await finish();
