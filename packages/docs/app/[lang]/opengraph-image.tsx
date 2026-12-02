import { DOCS_LANGUAGES } from '@boardsesh/docs-links';
import { readFile } from 'node:fs/promises';
import { ImageResponse } from 'next/og';
import { brandColorsDark, materialSurfaces } from '@boardsesh/velvet-tokens';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
export const alt = 'Boardsesh Docs';
export const dynamic = 'force-static';
export default async function Image() {
  const icon = await readFile('public/icons/icon-512.png');
  return new ImageResponse(
    <div
      style={{
        display: 'flex',
        width: '100%',
        height: '100%',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 40,
        background: materialSurfaces.dark.background,
        color: brandColorsDark.primary,
        fontSize: 74,
      }}
    >
      <img src={`data:image/png;base64,${icon.toString('base64')}`} width={180} height={180} alt="" />
      <div>Boardsesh Docs</div>
    </div>,
    size,
  );
}

export function generateStaticParams() {
  return DOCS_LANGUAGES.map((lang) => ({ lang }));
}
