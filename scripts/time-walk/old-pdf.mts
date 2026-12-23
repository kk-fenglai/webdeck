// Temporary: prints slides with the PDF route as it was before fix/local-time, `ahead` hours from now on the server's clock.
//   old-pdf.mts <user> <deck> <file> <ahead>
import { actAs } from "../../apps/web/lib/test-session"; // before anything of the app
import { writeFileSync } from "node:fs";

const [user, deck, file, ahead] = process.argv.slice(2), Now = Date, shift = Number(ahead) * 3_600_000;
globalThis.Date = class extends Now {
  constructor(...given: [] | [number]) { if (given.length) super(...given); else super(Now.now() + shift); }
  static now() { return Now.now() + shift; }
} as DateConstructor;

const { NextRequest } = await import("next/server");
// the workflow writes the old route here
const { GET } = await import("./old-route.ts" as string);
const { value } = await actAs(user, () => GET(new NextRequest(`http://localhost:3000/api/decks/${deck}/pdf`), { params: Promise.resolve({ id: deck }) }) as Promise<Response>);
if (value!.status !== 200) { console.log("the old route answered", value!.status, await value!.text()); process.exit(1); }
writeFileSync(file, Buffer.from(await value!.arrayBuffer()));
process.exit(0);
