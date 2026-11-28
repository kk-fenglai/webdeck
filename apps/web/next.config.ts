import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Dev only. The dev server runs on a remote box and is opened through its Tailscale address; without this Next serves
  // the HTML but refuses the client scripts, so the page shows and nothing on it responds.
  allowedDevOrigins: ["100.79.95.29"],
  transpilePackages: ["@webdeck/deck"],
  experimental: { serverActions: { bodySizeLimit: "60mb" } },
  serverExternalPackages: ["@sparticuz/chromium", "playwright-core", "pg", "@napi-rs/canvas"],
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
