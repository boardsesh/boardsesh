import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { STATIC_SHELL_ASSET_OBJECT_KEYS } from '@boardsesh/static-assets/shell';
import {
  brandColors,
  brandColorsDark,
  materialOutline,
  materialSurfaceContainers,
  materialSurfaces,
} from '@boardsesh/velvet-tokens';

for (const assetPath of Object.keys(STATIC_SHELL_ASSET_OBJECT_KEYS)) {
  const sourcePath = resolve(
    assetPath === '/favicon.ico' || assetPath === '/icon.png' ? '../web/app' : '../web/public',
    `.${assetPath}`,
  );
  const destinationPath = resolve('public', `.${assetPath}`);
  await mkdir(dirname(destinationPath), { recursive: true });
  await copyFile(sourcePath, destinationPath);
}
/**
 * The docs site reads light by default, with a softer dark behind the theme switch.
 * Long-form text glares on the app's #0E0E0E page, so the docs dark theme sits one
 * step up the Graphite ladder (#161616) with #E2E2E2 text. Values velvet-tokens has
 * no role for (white reading page, #F7F7F7 panel, the softened text and the info
 * blue) live here, not in velvet-tokens, whose web and mobile parity tests pin it.
 *
 * Contrast (WCAG 2), light / dark: body text 17.4 / 14.0, muted text 6.9 / 7.6,
 * links 7.1 / 6.1, control outline 4.3 / 5.0.
 */
const light = materialSurfaces.light;
const dark = materialSurfaces.dark;
const lightTokens = {
  background: light.secondaryBackground,
  foreground: light.label,
  card: '#F7F7F7',
  'card-foreground': light.label,
  popover: light.secondaryBackground,
  'popover-foreground': light.label,
  muted: light.background,
  'muted-foreground': light.secondaryLabel,
  secondary: light.background,
  'secondary-foreground': light.label,
  accent: materialSurfaceContainers.light.lowest,
  'accent-foreground': light.label,
  border: materialSurfaceContainers.light.base,
  overlay: 'rgba(0, 0, 0, 0.24)',
  primary: brandColors.primary,
  'primary-foreground': brandColors.onPrimary,
  ring: brandColors.primary,
  info: '#2563EB',
  warning: brandColors.warning,
  error: brandColors.error,
  success: brandColors.success,
  idea: brandColors.warning,
};
const darkTokens = {
  background: materialSurfaceContainers.dark.low,
  foreground: '#E2E2E2',
  card: materialSurfaceContainers.dark.base,
  'card-foreground': '#E2E2E2',
  popover: dark.secondaryBackground,
  'popover-foreground': '#E2E2E2',
  muted: dark.elevatedSurface,
  'muted-foreground': '#A8A8A8',
  secondary: dark.elevatedSurface,
  'secondary-foreground': '#E2E2E2',
  accent: dark.elevatedSurface,
  'accent-foreground': '#E2E2E2',
  border: materialSurfaceContainers.dark.level4,
  overlay: 'rgba(0, 0, 0, 0.5)',
  primary: brandColorsDark.primary,
  'primary-foreground': brandColorsDark.onAccent,
  ring: brandColorsDark.primary,
  info: '#60A5FA',
  warning: brandColorsDark.warning,
  error: brandColorsDark.error,
  success: brandColorsDark.success,
  idea: brandColorsDark.warning,
};
function cssBlock(
  selector: string,
  scheme: 'light' | 'dark',
  tokens: Record<string, string>,
  extra: Record<string, string>,
) {
  const lines = [
    `  color-scheme: ${scheme};`,
    ...Object.entries(tokens).map(([role, color]) => `  --color-fd-${role}: ${color};`),
    ...Object.entries(extra).map(([name, value]) => `  --boardsesh-${name}: ${value};`),
  ];
  return `${selector} {\n${lines.join('\n')}\n}\n`;
}
await writeFile(
  'app/velvet.generated.css',
  `/* Generated from @boardsesh/velvet-tokens by scripts/prepare.ts. */\n${cssBlock(':root', 'light', lightTokens, {
    'primary-fill': brandColors.primaryFill,
    'link-underline': 'rgba(91, 34, 242, 0.35)',
    'control-outline': materialOutline.light,
  })}${cssBlock('.dark', 'dark', darkTokens, {
    'primary-fill': brandColorsDark.primaryFill,
    'link-underline': 'rgba(151, 132, 255, 0.4)',
    'control-outline': materialOutline.dark,
  })}`,
);
