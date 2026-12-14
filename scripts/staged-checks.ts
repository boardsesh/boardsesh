const shellQuote = (filePath: string) => `'${filePath.replaceAll("'", "'\\''")}'`;
const isGeneratedFile = (filePath: string) =>
  filePath.includes('/generated/') ||
  filePath.includes('packages/board-renderer/wasm/pkg/') ||
  filePath.endsWith('packages/mobile/public/wasm/board_renderer_wasm.js') ||
  filePath.endsWith('packages/web/public/wasm/board_renderer_wasm.js');
// Shipped SQLite definitions preserve their recorded bytes. Validate this file
// without letting the staged formatter rewrite historical migration content.
const isHistoricalMigrationSource = (filePath: string) =>
  filePath.endsWith('/packages/shared/offline-sync/src/db/migrations.ts') ||
  filePath === 'packages/shared/offline-sync/src/db/migrations.ts';
// board-controller is a vendored minified bundle — re-formatting it
// in the pre-commit hook produces noisy diffs (Prettier rewraps long
// minified lines) every time someone stages an unrelated file
// elsewhere in the repo and the hook walks the working tree. Match
// the lint + fmt ignore below so the three stay consistent.
const isVendoredBundle = (filePath: string) => filePath.includes('/board-controller/');

export function stagedSourceChecks(stagedFileNames: readonly string[]) {
  const lintableFileNames = stagedFileNames.filter(
    (fileName) => !isGeneratedFile(fileName) && !isVendoredBundle(fileName) && !isHistoricalMigrationSource(fileName),
  );
  const historicalMigrationSources = stagedFileNames.filter(isHistoricalMigrationSource);
  return [
    ...(lintableFileNames.length > 0 ? [`vp check --fix ${lintableFileNames.map(shellQuote).join(' ')}`] : []),
    ...(historicalMigrationSources.length > 0
      ? [`vp check ${historicalMigrationSources.map(shellQuote).join(' ')}`]
      : []),
  ];
}

export const stagedChecks = {
  '*.{ts,tsx,js,mjs,cjs}': stagedSourceChecks,
  'packages/web/app/**/*.{ts,tsx}': () => ['vp run check:i18n', 'vp run check:i18n:orphans'],
  'packages/mobile/{src,app}/**/*.{ts,tsx}': () => 'vp run check:i18n:orphans',
  'packages/mobile/**/*.{ts,tsx,swift}': () => 'vp run check:mobile-board-art-network',
  'packages/shared/i18n/locales/**/*.json': () => 'vp run check:i18n:orphans',
  // Anything that can change what /api/internal/board-render draws has to move
  // the committed `&v=` constant with it, or Cloudflare keeps serving the old
  // pixels `immutable` for a year (#4773). Broad globs on purpose: the generator
  // derives its inputs from the board catalogue, so a narrow paths list here
  // would be a guard that silently stops guarding.
  //
  // `board-look` holds the Aura tuning the projection reads (glow reach, the
  // seam crossfade, the veil buckets), and the traced-art shards are hashed
  // into the version directly — both change pixels without touching anything
  // else listed here.
  '{packages/board-renderer/wasm/pkg/**,packages/shared/board-look/src/**,packages/shared/board-art-geometry/src/generated/**,packages/shared/board-render/{src/**,assets/**},packages/shared/frosted-bokeh/{src/**,assets/**},packages/backend/src/services/spray-og-card.ts,packages/shared/board-config/src/**,packages/board-constants/src/**,packages/web/public/images/**}':
    () => 'vp run check:board-render-version',
};
