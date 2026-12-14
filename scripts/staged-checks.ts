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
