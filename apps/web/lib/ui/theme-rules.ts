export type ThemeViolation = { line: number; match: string; rule: "old-token" | "color" | "old-font" };

const OLD_TOKENS = "rust-deep|paper|chalk|sand|linen|card|ink|soot|body|stone|ash|dust|rust|ember|flame|rule";
const PREFIXES = "bg|text|border|ring|divide|placeholder|outline|from|to|via|fill|stroke|decoration";
const OLD_TOKEN = new RegExp(`(?<![\\w-])(?:${PREFIXES})-(?:${OLD_TOKENS})(?:/\\d+)?(?![\\w-])`, "g");
const BLACK = new RegExp(`(?<![\\w-])(?:${PREFIXES})-black(?:/\\d+)?(?![\\w-])`, "g");
// Tailwind's own palette (text-red-600) and opacity modifiers on the new tokens (bg-text/85) both mint colours outside the ten.
const TW_PALETTE = new RegExp(`(?<![\\w-])(?:${PREFIXES})-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone)-\\d{2,3}(?:/\\d+)?(?![\\w-])`, "g");
const TOKEN_ALPHA = new RegExp(`(?<![\\w-])(?:${PREFIXES})-(?:background|sidebar|surface|hover|text|muted|placeholder|line|line-strong|send|white)/\\d+(?![\\w-])`, "g");
const OLD_FONT = /(?<![\w-])(?:font-serif|font-mono|font-display|h-serif)(?![\w-])/g;
const HEX = /#[0-9a-fA-F]{3,8}(?![\w-])/g;
const RGBA = /rgba?\(([^)]*)\)/gi;

const HEX_OK = new Set(["#ffffff", "#fcfcfc", "#f3f3f3", "#e8e8e8", "#0d0d0d", "#5d5d5d", "#8f8f8f", "#b7cdfa"]);

function hexAllowed(hex: string): boolean {
  let h = hex.toLowerCase();
  if (h.length === 4) h = `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}`;
  return HEX_OK.has(h);
}

function rgbaAllowed(args: string): boolean {
  const p = args.replace(/\s+/g, "").split(",").map(Number);
  return p.length === 4 && p[0] === 0 && p[1] === 0 && p[2] === 0 && (p[3] === 0.1 || p[3] === 0.2);
}

export function themeViolations(source: string): ThemeViolation[] {
  const out: ThemeViolation[] = [];
  source.split("\n").forEach((text, i) => {
    const found: { index: number; match: string; rule: ThemeViolation["rule"] }[] = [];
    for (const m of text.matchAll(OLD_TOKEN)) found.push({ index: m.index, match: m[0], rule: "old-token" });
    for (const m of text.matchAll(BLACK)) found.push({ index: m.index, match: m[0], rule: "color" });
    for (const m of text.matchAll(TW_PALETTE)) found.push({ index: m.index, match: m[0], rule: "color" });
    for (const m of text.matchAll(TOKEN_ALPHA)) found.push({ index: m.index, match: m[0], rule: "color" });
    for (const m of text.matchAll(OLD_FONT)) found.push({ index: m.index, match: m[0], rule: "old-font" });
    for (const m of text.matchAll(HEX)) if (!hexAllowed(m[0])) found.push({ index: m.index, match: m[0], rule: "color" });
    for (const m of text.matchAll(RGBA)) if (!rgbaAllowed(m[1])) found.push({ index: m.index, match: m[0], rule: "color" });
    found.sort((a, b) => a.index - b.index);
    for (const f of found) out.push({ line: i + 1, match: f.match, rule: f.rule });
  });
  return out;
}
