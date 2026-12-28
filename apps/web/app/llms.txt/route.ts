import { llmsText } from "@/lib/public-site";

export const dynamic = "force-static";

export function GET() {
  const text = llmsText();
  return new Response(text ?? "Not found", { status: text ? 200 : 404, headers: { "content-type": "text/plain; charset=utf-8" } });
}
