import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@webdeck/deck"],
  experimental: { serverActions: { bodySizeLimit: "60mb" } },
  serverExternalPackages: ["@sparticuz/chromium", "playwright-core", "pg"],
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
