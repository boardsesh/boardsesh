import type { MetadataRoute } from 'next';
import { brandColors, materialSurfaces } from '@boardsesh/velvet-tokens';
export const dynamic = 'force-static';
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Boardsesh Docs',
    short_name: 'Boardsesh',
    start_url: '/',
    display: 'standalone',
    background_color: materialSurfaces.light.secondaryBackground,
    theme_color: brandColors.primaryFill,
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
