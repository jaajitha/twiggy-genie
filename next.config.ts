import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  serverExternalPackages: ['pg', 'bcryptjs'],
  outputFileTracingIncludes: {
    '/**': ['./twiggy_genie_v1/**/*', './evals/**/*'],
  },
};

export default nextConfig;
