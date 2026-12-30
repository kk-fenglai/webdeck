import type { NextRequest } from "next/server";
import { handlers } from "@/lib/auth";
import { firstLinkPage } from "@/lib/first-link-page";
import { fromProvider } from "@/lib/oauth/callback";
import { currentUser } from "@/lib/tenant";

export const POST = async (req: NextRequest) => (await fromProvider(req, handlers.POST, currentUser)) ?? handlers.POST(req);
export const GET = async (req: NextRequest) => (await firstLinkPage(req)) ?? (await fromProvider(req, handlers.GET, currentUser)) ?? handlers.GET(req);
