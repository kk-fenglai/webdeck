import { NextResponse } from "next/server";
import { issuer } from "@/lib/connect/request";
import { appUrl } from "@/lib/urls";

/** RFC 8414: how an app gets somebody's consent and its tokens. */
export const GET = () => NextResponse.json({
  issuer: issuer(),
  authorization_endpoint: appUrl("/connect"),
  token_endpoint: appUrl("/api/connect/token"),
  revocation_endpoint: appUrl("/api/connect/revoke"),
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["none"],
  revocation_endpoint_auth_methods_supported: ["none"],
  client_id_metadata_document_supported: true,
  authorization_response_iss_parameter_supported: true,
});
