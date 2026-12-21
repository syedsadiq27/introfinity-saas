import type { NextConfig } from 'next';
import {
  buildWebAppSecurityHeaders,
  resolveDomainTopologyFromNextEnv,
} from '@saas/ui/security-headers';

const topology = resolveDomainTopologyFromNextEnv(process.env);
const isProduction = process.env.NODE_ENV === 'production';

const nextConfig: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  devIndicators: false,
  transpilePackages: ['@saas/ui', '@saas/api-client'],
  async headers() {
    return [
      {
        source: '/:path*',
        headers: buildWebAppSecurityHeaders({
          app: 'portal',
          topology,
          isProduction,
        }),
      },
    ];
  },
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
};

export default nextConfig;
