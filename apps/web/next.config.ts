import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Dev only. A dev server on a remote box is opened through that box's address; without it here Next serves the HTML but
  // refuses the client scripts, so the page shows and nothing on it responds.
  allowedDevOrigins: (process.env.DEV_ORIGINS ?? "").split(",").map((host) => host.trim()).filter(Boolean),
  transpilePackages: ["@webdeck/deck"],
  redirects: async () => [
    // Reports and proposals became one kind, slides: links already sent keep working. The query (?tab=…) is passed on.
    ...["/reports", "/decks", "/api/reports"].map((from) => ({
      source: `${from}/:path*`, destination: `${from.startsWith("/api") ? "/api/slides" : "/slides"}/:path*`, permanent: true,
    })),
    // A form that is now the window for a new project, which ?new= opens with that kind chosen.
    { source: "/pages/new", destination: "/home?new=page", permanent: false },
  ],
  // No answer of the API is a page to find in a search, whether it is a document, a picture or a PDF.
  headers: async () => [{ source: "/api/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex" }] }],
  experimental: { serverActions: { bodySizeLimit: "60mb" } },
  serverExternalPackages: ["@sparticuz/chromium", "playwright-core", "pg", "@napi-rs/canvas"],
  // PDF export reads files from these packages by paths put together at run time, which file tracing cannot see, so they are
  // shipped whole; scripts/check-pdf.mjs prints a PDF from the traced files alone. The key is a glob ("[id]" would be a
  // character class); the paths are from apps/web to the workspace's hoisted node_modules.
  outputFileTracingIncludes: {
    "/api/decks/*/pdf": ["@sparticuz/chromium", "playwright-core", "@fontsource-variable/noto-sans-sc", "@fontsource-variable/noto-serif-sc"]
      .map((name) => `../../node_modules/${name}/**`),
    // the program that reads an uploaded file, for the four ways a file comes in; scripts/check-reader.mjs reads two files with it
    ...Object.fromEntries(["/api/slides/*/files", "/api/mcp/files", "/api/mcp", "/api/knowledge"].map((route) => [route, [".reader/reader.cjs"]])),
  },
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
