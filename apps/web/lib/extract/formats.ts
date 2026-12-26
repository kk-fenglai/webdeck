// The file extensions an upload may carry. Imported by client pickers, so no server-only imports here.
import type { FileKind } from "@/lib/db/schema";

/** FileKind is what the lists label and switch on. The extractor decides how to read a file from its bytes. */
const EXTENSIONS: Record<Exclude<FileKind, "url">, string[]> = {
  pdf: ["pdf"],
  docx: ["docx", "docm", "dotx", "doc", "dot", "wps", "wpt", "odt", "rtf"],
  pptx: ["pptx", "pptm", "ppsx", "potx", "ppt", "pps", "pot", "dps", "dpt", "odp"],
  xlsx: ["xlsx", "xlsm", "xlsb", "xls", "et", "ett", "ods", "numbers"],
  csv: ["csv", "tsv"],
  image: ["png", "jpg", "jpeg", "webp", "gif"],
  text: ["txt", "md", "markdown", "html", "htm", "json", "xml", "yaml", "yml", "log", "epub", "rst", "ini", "toml", "srt"],
};

const KIND_OF = new Map(Object.entries(EXTENSIONS).flatMap(([kind, exts]) => exts.map((ext) => [ext, kind as FileKind] as const)));

/** Whether an upload may carry this extension. */
export const isKnownExt = (ext: string) => KIND_OF.has(ext);

/** The value of a file input's accept attribute, the same for every picker. */
export const UPLOAD_ACCEPT = [...KIND_OF.keys()].map((ext) => `.${ext}`).join(",");

/** Lower-case extension without the dot, "" when the name has none. */
export function extOf(name: string): string {
  const base = name.slice(name.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

/** The kind a file's name suggests. extractContent returns the kind its bytes say, which is the one to store. */
export function kindFromName(name: string, mime?: string | null): FileKind {
  const known = KIND_OF.get(extOf(name));
  if (known) return known;
  if (mime === "application/pdf") return "pdf";
  if (mime?.startsWith("image/")) return "image";
  return "text";
}
