// Word and PowerPoint 97-2003 files for tests, put together byte by byte: nothing else here can write them.
import * as CFB from "cfb";

export const utf8 = (s: string) => new TextEncoder().encode(s);
export const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
export const utf16le = (s: string) => Uint8Array.from(s.split("").flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8]));
export const cat = (...parts: (Uint8Array | number[])[]) => Uint8Array.from(parts.flatMap((p) => [...p]));
export const u16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];
export const u32 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];

export function ole(streams: Record<string, Uint8Array>): Uint8Array {
  const cfb = CFB.utils.cfb_new();
  for (const [name, body] of Object.entries(streams)) CFB.utils.cfb_add(cfb, `/${name}`, Buffer.from(body));
  return new Uint8Array(CFB.write(cfb, { type: "buffer" }) as Buffer);
}

/** A Word 97-2003 file: text in the WordDocument stream, and a piece table that says where and in which width. */
export function doc(pieces: { text: string; wide: boolean }[], counts: { body: number; footnotes?: number; headers?: number; textboxes?: number }): Uint8Array {
  const TEXT_AT = 0x400;
  const bodies = pieces.map((p) => (p.wide ? utf16le(p.text) : latin1(p.text)));
  const word = new Uint8Array(TEXT_AT + bodies.reduce((n, b) => n + b.length, 0));
  const head = new DataView(word.buffer);
  head.setUint16(0, 0xa5ec, true);
  head.setUint16(2, 0xc1, true);
  head.setUint16(0x0a, 0x0200, true);
  head.setInt32(0x4c, counts.body, true);
  head.setInt32(0x50, counts.footnotes ?? 0, true);
  head.setInt32(0x54, counts.headers ?? 0, true);
  head.setInt32(0x64, counts.textboxes ?? 0, true);
  const cps = [0], pcds: number[] = [];
  let at = TEXT_AT;
  pieces.forEach((p, i) => {
    word.set(bodies[i], at);
    cps.push(cps[i] + p.text.length);
    pcds.push(...u16(0), ...u32(p.wide ? at : ((at * 2) | 0x40000000) >>> 0), ...u16(0));
    at += bodies[i].length;
  });
  const plc = [...cps.flatMap(u32), ...pcds];
  // a property block comes first in real files, and has to be stepped over
  const clx = [1, ...u16(2), 0xaa, 0xbb, 2, ...u32(plc.length), ...plc];
  const table = cat(new Uint8Array(16), clx);
  head.setUint32(0x1a2, 16, true);
  head.setUint32(0x1a6, clx.length, true);
  return ole({ WordDocument: word, "1Table": table });
}

export const rec = (type: number, body: Uint8Array | number[], head = 0) => cat(u16(head), u16(type), u32(body.length), body);
export const container = (type: number, children: Uint8Array[], instance = 0) => rec(type, cat(...children), (instance << 4) | 0xf);
export const chars = (s: string) => rec(0x0fa0, utf16le(s));
export const byteText = (s: string) => rec(0x0fa8, latin1(s));

/** A PowerPoint 97-2003 file saved twice: the first save's copy of slide 1 is still in the stream, and is dead. */
export function ppt(): Uint8Array {
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  const put = (r: Uint8Array) => { offsets.push(parts.reduce((n, p) => n + p.length, 0)); parts.push(r); return offsets.at(-1)!; };
  const slidePersist = (ref: number) => rec(0x03f3, cat(u32(ref), u32(0), u32(0), u32(0), u32(0)));
  const textbox = (s: string) => container(0xf00d, [chars(s)]);
  const stale = put(container(0x03ee, [textbox("第一次保存的旧文字")]));
  const document = put(container(0x03e8, [
    container(0x0ff0, [byteText("Master title")], 1),
    container(0x0ff0, [slidePersist(2), chars("产品介绍\r第一行"), slidePersist(3), byteText("Price list")], 0),
  ]));
  const slide2 = put(container(0x03ee, [container(0xf002, [textbox("单价 35 元")])]));
  const firstDir = put(rec(0x1772, cat(u32((3 << 20) | 1), u32(document), u32(stale), u32(slide2))));
  const firstEdit = put(rec(0x0ff5, cat(u32(0), u32(0), u32(0), u32(firstDir), u32(1), u32(4), u32(0))));
  const slide1 = put(container(0x03ee, [container(0xf002, [textbox("文本框：全新上市")])]));
  const lastDir = put(rec(0x1772, cat(u32((1 << 20) | 2), u32(slide1))));
  const lastEdit = put(rec(0x0ff5, cat(u32(0), u32(0), u32(firstEdit), u32(lastDir), u32(1), u32(4), u32(0))));
  return ole({ "PowerPoint Document": cat(...parts), "Current User": cat(u16(0), u16(0x0ff6), u32(0x14), u32(0x14), u32(0xe391c05f), u32(lastEdit)) });
}
