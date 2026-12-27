/** Structured data for search engines, in the page as text: "<" is written so that nothing in it can end the script. */
export function JsonLd({ data }: { data: object | null }) {
  return data && <script type="application/ld+json">{JSON.stringify(data).replace(/</g, "\\u003c")}</script>;
}
