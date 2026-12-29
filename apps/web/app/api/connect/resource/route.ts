import { NextResponse } from "next/server";
import { issuer, resource } from "@/lib/connect/request";

/** RFC 9728: which address the tokens are for, and who gives them out. */
export const GET = () => NextResponse.json({ resource: resource(), resource_name: "Allpage", authorization_servers: [issuer()], bearer_methods_supported: ["header"] });
