import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Dev only. The dev server runs on a remote box and is opened through its Tailscale address; without this Next serves
  // the HTML but refuses the client scripts, so the page shows and nothing on it responds.
  allowedDevOrigins: ["100.79.95.29"],
  transpilePackages: ["@webdeck/deck"],
  // Reports and proposals became one kind, slides: links already sent keep working. The query (?tab=…) is passed on.
  redirects: async () => ["/reports", "/decks", "/api/reports"].map((from) => ({
    source: `${from}/:path*`, destination: `${from.startsWith("/api") ? "/api/slides" : "/slides"}/:path*`, permanent: true,
  })),
  experimental: { serverActions: { bodySizeLimit: "60mb" } },
  serverExternalPackages: ["@sparticuz/chromium", "playwright-core", "pg", "@napi-rs/canvas"],
  // The serverless Chromium is unpacked at run time from bin/*.br, which file tracing does not find on its own; without
  // them PDF export fails on Vercel. The key is a glob ("[id]" would be a character class); the path is from apps/web to
  // the workspace's hoisted node_modules.
  outputFileTracingIncludes: { "/api/decks/*/pdf": ["../../node_modules/@sparticuz/chromium/bin/**"] },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
