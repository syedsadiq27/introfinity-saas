import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ['@saas/ui', '@saas/api-client'],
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
