/**
 * Sharing rules for reports (spec 6.9) and the view-only page guard. Pure: no @/lib/db.
 */
import { can, DEFAULT_SPACE_SETTINGS } from "./permissions-core";
import type { DocDefaults, Level, SpaceSettings } from "./types";
import { msg, type Message } from "@/lib/i18n/errors";

/** Levels from highest to lowest. */
export const LEVELS: Level[] = ["manage", "edit", "download", "view"];

/** Chinese source labels (translated with t()). */
export const LEVEL_NAMES: Record<Level, string> = { manage: "可管理", edit: "可编辑", download: "可查看/下载", view: "仅查看" };

/** What a level may do under these settings, in a sentence (translated with t()). */
export function levelSays(level: Level, ctx: { docDefaults: DocDefaults; space: SpaceSettings | null }): string {
  const downloads = can(level, "download", ctx);
  switch (level) {
    case "view": return "能看，不能改。";
    case "download": return downloads ? "能看，也能复制、下载、打印。" : "能看，不能改。现在的设置不允许这一级下载。";
    case "edit": return downloads ? "能改内容，也能复制、下载、打印。" : "能改内容，不能下载。";
    case "manage": return can(level, "shareExternal", ctx) ? "能改内容和权限，也能对外分享。" : "能改内容和权限。";
  }
}

const rank = (l: Level) => LEVELS.length - LEVELS.indexOf(l);

/** Levels a caller may hand out: never above their own. */
export function grantableLevels(caller: Level): Level[] {
  return LEVELS.filter((l) => rank(l) <= rank(caller));
}

/**
 * Why the caller may not grant `requested` (null when allowed). Adding needs "addCollaborator";
 * changing an existing grant's level needs "manage"; nobody grants above their own level.
 */
export function grantProblem(
  caller: Level | null,
  requested: Level,
  replacing: boolean,
  ctx: { docDefaults: DocDefaults; space: SpaceSettings | null },
): Message | null {
  if (!caller || !can(caller, "addCollaborator", ctx)) return msg("share.forbidden");
  if (replacing && !can(caller, "manage", ctx)) return msg("share.manage");
  if (rank(requested) > rank(caller)) return msg("share.level");
  return null;
}

/**
 * Why the caller may not publish (null when allowed). Creating the public link needs "shareExternal"
 * (可管理, external sharing allowed); an editor may publish a new version to a link that is already live,
 * as long as external sharing is still allowed. Revoking the link needs "manage".
 */
export function publishProblem(
  caller: Level | null,
  hasLiveLink: boolean,
  ctx: { docDefaults: DocDefaults; space: SpaceSettings | null },
): Message | null {
  if (can(caller, "shareExternal", ctx)) return null;
  const sharingOn = ctx.docDefaults.externalShare && (ctx.space ?? DEFAULT_SPACE_SETTINGS).allowExternalShare;
  if (!sharingOn) return msg("publish.external");
  if (hasLiveLink && can(caller, "edit", ctx)) return null;
  return hasLiveLink ? msg("publish.forbidden") : msg("publish.manage");
}

/**
 * The link settings (password, expiry, email gate) a publish may apply: only 可管理 sets them. An editor's publish
 * keeps the link's settings, whatever the form sent.
 */
export const linkSettings = <S extends object>(caller: Level | null, settings: S): Partial<S> => (caller === "manage" ? settings : {});

export type InheritedRow = { who: "owner" | "admins" | "lead" | "member" | "org"; name: string; level: Level; from: string | null };

/**
 * Access a report gets without explicit grants, for the share dialog: owner and admins always,
 * the department space when visibility is "inherit", everyone in the org when it is "org".
 * `from` names the department space the row is inherited from.
 */
export function inheritedAccess(input: {
  visibility: "inherit" | "private" | "org";
  department: string | null;
  space: SpaceSettings | null;
  owner: string;
}): InheritedRow[] {
  const rows: InheritedRow[] = [
    { who: "owner", name: input.owner, level: "manage", from: null },
    { who: "admins", name: "", level: "manage", from: null },
  ];
  if (input.visibility === "inherit" && input.department) {
    const space = input.space ?? DEFAULT_SPACE_SETTINGS;
    const member = space.defaultMemberLevel === "download" && !space.allowDownload ? "view" : space.defaultMemberLevel;
    rows.push({ who: "lead", name: input.department, level: "manage", from: input.department });
    rows.push({ who: "member", name: input.department, level: member, from: input.department });
  }
  if (input.visibility === "org") rows.push({ who: "org", name: "", level: "view", from: null });
  return rows;
}

const escapeXml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

const TILE = { width: 260, height: 150 };
/** "name · date" in thin, small black text (spec 6.9 watermark), as the SVG of one tile. */
// theme-lint:off — watermark SVG
const watermarkText = (name: string, date: string) =>
  `<text x='20' y='90' transform='rotate(-20 130 75)' fill='#000' font-family='"Noto Sans SC",sans-serif' font-size='11' font-weight='300'>${escapeXml(`${name} · ${date}`)}</text>`;
// theme-lint:on

/** The watermark as a tiled CSS background. An image cannot use the page's fonts, so this is for a reader's own browser, which has fonts for their name. */
export function watermarkBackground(name: string, date: string): string {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${TILE.width}' height='${TILE.height}'>${watermarkText(name, date)}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg).replace(/'/g, "%27")}")`;
}

/** Blocks text selection, copying, the context menu and printing inside a report page. */
const VIEW_ONLY_GUARD =
  "<style>html,body{-webkit-user-select:none;user-select:none}@media print{body{display:none!important}}</style>" +
  '<script>["contextmenu","copy","cut","dragstart"].forEach(function(t){document.addEventListener(t,function(e){e.preventDefault()},true)});' +
  'document.addEventListener("keydown",function(e){if((e.ctrlKey||e.metaKey)&&/^[ps]$/i.test(e.key))e.preventDefault()},true);</script>';

/**
 * A report page as a restricted viewer sees it: the view-only guard when they may not download,
 * and a watermark layer over the whole page when the space or company turns it on.
 */
export function protectHtml(html: string, opts: { viewOnly: boolean; watermark: { name: string; date: string } | null }): string {
  let out = html;
  if (opts.viewOnly) out = out.replace("</head>", `${VIEW_ONLY_GUARD}</head>`);
  if (opts.watermark) {
    const { name, date } = opts.watermark;
    const layer = `<svg class="wd-watermark" aria-hidden="true" style="position:fixed;inset:0;width:100%;height:100%;z-index:2147483647;pointer-events:none;user-select:none"><pattern id="wd-watermark" width="${TILE.width}" height="${TILE.height}" patternUnits="userSpaceOnUse">${watermarkText(name, date)}</pattern><rect width="100%" height="100%" fill="url(#wd-watermark)"/></svg>`;
    // the tag after the head: a page's styles and scripts can name <body> too
    out = out.replace(/<\/head>\s*<body[^>]*>/, (tag) => tag + layer);
  }
  return out;
}
