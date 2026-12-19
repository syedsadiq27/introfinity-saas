import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ['@saas/ui'],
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
