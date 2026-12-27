import { firefox, KEY } from "./firefox.mts";
const headless = process.argv[2] === "headless", f = await firefox(headless, headless ? 4444 : 4454), who = `firefox ${f.version} ${process.argv[2]}`;
const inner = "<!doctype html><body><h1>Inside</h1><a href=#x>link</a><p>words</p>";
const html = `<body><input id=before><div id=box><button id=menu>Menu</button><div id=pad style="padding:20px">words</div><button id=item>Item</button><button id=last>Last</button></div><iframe sandbox="allow-scripts" srcdoc="${inner}" width=300 height=200></iframe><button id=after>After</button>
<script>const name=(n)=>n===window?"window":n===document?"document":n?n.id||n.tagName:"null";window.log=[];const say=(e)=>{const i=log.push("")-1;log[i]=e.type+"@"+name(e.target)+">"+name(e.relatedTarget)+" active="+name(document.activeElement);setTimeout(()=>{log[i]+="/"+name(document.activeElement)})};for(const t of ["focusin","focusout"])document.addEventListener(t,say,true);for(const t of ["blur","focus"])window.addEventListener(t,(e)=>{if(e.target===window)say(e)})</script>`;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const did = async (what: string, run: () => Promise<unknown>) => { await f.run("log.length=0"); await run(); await wait(300); console.log(`FOCUS ${who} | ${what} | ${(await f.run('return log.join("; ")')) || "nothing"} | now ${await f.run("return document.activeElement.id||document.activeElement.tagName")}`); };
try {
  await f.open(`data:text/html,${encodeURIComponent(html)}`);
  await wait(500);
  await did("mouse on the menu's button", () => f.click(25, 45));
  await f.run('document.getElementById("last").focus()');
  await did("Tab from the last item into the frame", () => f.press(KEY.Tab));
  await did("Tab on", () => f.press(KEY.Tab));
  await did("Tab on", () => f.press(KEY.Tab));
  await f.run('document.getElementById("item").focus()');
  await did("another window and back", async () => { const me = await f.here(), other = await f.another(); await f.to(other); await f.open("data:text/html,<input autofocus>"); await wait(500); await f.to(me); await wait(500); });
} catch (e) { console.log(`FOCUS ${who} broke off`, String(e).slice(0, 400)); process.exitCode = 1; }
await f.end();
process.exit();
