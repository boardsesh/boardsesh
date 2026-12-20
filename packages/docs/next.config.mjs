import { createMDX } from 'fumadocs-mdx/next';

export default createMDX()({
  output: 'export',
  images: { unoptimized: true },
  // Remote development needs the HMR transport for client hydration.
  allowedDevOrigins: process.env.DEV_ALLOWED_ORIGINS ? process.env.DEV_ALLOWED_ORIGINS.split(',') : [],
  experimental: { globalNotFound: true, cpus: 2 },
});
