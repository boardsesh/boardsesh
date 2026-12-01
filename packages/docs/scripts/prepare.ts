import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { STATIC_SHELL_ASSET_OBJECT_KEYS } from '@boardsesh/static-assets/shell';
import { brandColorsDark, materialSurfaces } from '@boardsesh/velvet-tokens';

for (const assetPath of Object.keys(STATIC_SHELL_ASSET_OBJECT_KEYS)) {
  const sourcePath = resolve(
    assetPath === '/favicon.ico' || assetPath === '/icon.png' ? '../web/app' : '../web/public',
    `.${assetPath}`,
  );
  const destinationPath = resolve('public', `.${assetPath}`);
  await mkdir(dirname(destinationPath), { recursive: true });
  await copyFile(sourcePath, destinationPath);
}
const surfaces = materialSurfaces.dark;
const tokens = {
  primary: brandColorsDark.primary,
  'primary-foreground': surfaces.background,
  background: surfaces.background,
  foreground: surfaces.label,
  card: surfaces.secondaryBackground,
  'card-foreground': surfaces.label,
  popover: surfaces.secondaryBackground,
  'popover-foreground': surfaces.label,
  muted: surfaces.elevatedSurface,
  'muted-foreground': surfaces.secondaryLabel,
  accent: surfaces.elevatedSurface,
  'accent-foreground': surfaces.label,
  border: surfaces.separator,
  ring: brandColorsDark.primary,
};
await writeFile(
  'app/velvet.generated.css',
  `/* Generated from @boardsesh/velvet-tokens. */\n:root, .dark {\n${Object.entries(tokens)
    .map(([role, color]) => `  --color-fd-${role}: ${color};`)
    .join('\n')}\n  --boardsesh-primary-fill: ${brandColorsDark.primaryFill};\n}\n`,
);
