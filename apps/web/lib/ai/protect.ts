/** Replaces every protected token in `text` with a ⟦n⟧ marker, appending the token to `locked`. */
export function lockProtected(text: string, locked: string[]): string {
  return text.replace(PROTECT, (m) => { locked.push(m); return `⟦${locked.length - 1}⟧`; });
}

// {{v:key}} and {{chart:key}} are slides' data placeholders: every language renders them from the same published numbers
const PROTECT = /(\[\[[^\]]*\]\]|\{\{(?:src|v|chart):[^}]*\}\}|\]\([^)]*\)|https?:\/\/\S+|`[^`]*`|\*\*|\d[\d.,%]*\s?(?:mm|cm|m|kg|g|pcs|sets|USD|EUR|€|\$|¥)?)/g;
