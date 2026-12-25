import type { NextRequest } from "next/server";
import { handlers } from "@/lib/auth";
import { firstLinkPage } from "@/lib/first-link-page";

export const { POST } = handlers;
export const GET = async (req: NextRequest) => (await firstLinkPage(req)) ?? handlers.GET(req);
