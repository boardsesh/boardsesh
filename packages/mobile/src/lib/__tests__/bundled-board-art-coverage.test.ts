import { describe, expect, it, vi } from 'vitest';
import { SUPPORTED_BOARDS, type BoardName } from '@boardsesh/shared-schema';
import { getAllLayouts, ORPHANED_KILTER_LAYOUT_DEFAULTS } from '@boardsesh/board-constants/catalog-metadata';
import { QUANTUM_RELEASED_LAYOUT_IDS } from '@boardsesh/board-constants/quantum';
import { MOONBOARD_LAYOUTS, WOODS_LAYOUTS, getDefaultRenderBoard } from '@boardsesh/board-config';

// Every board a playlist cover, a list thumbnail or the play view can draw with
// no climb-specific information falls back to its layout's default render board
// (`getDefaultRenderBoard`, rung 4). This walks every layout of every board, takes
// that default, and checks each background layer resolves to a bundled file in
// every variant and colour scheme a surface asks for. A miss here is a grey
// placeholder block in the climb list, or a flat colour tile on a Discover cover.
//
// The generated manifest `require()`s the .webp binaries, which vitest has no
// loader for, so its key set is read as SOURCE TEXT (the Woods test in
// background-image-cache.test.ts does the same). The values are stand-in ids:
// what matters is which keys exist.
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));

vi.mock('../board-background-assets', async () => {
  const { readFileSync: readSource } = await import('node:fs');
  const { QUANTUM_BACKGROUND_ASSETS } = await import('../../components/quantum/quantum-board-artwork');
  const manifestSource = readSource(new URL('../board-backgrounds-manifest.ts', import.meta.url), 'utf8');
  const generatedKeys = [...manifestSource.matchAll(/^\s*'([^']+)':/gm)].map((match) => match[1]);
  const keys = [...generatedKeys, ...Object.keys(QUANTUM_BACKGROUND_ASSETS)];
  return { BOARD_BACKGROUND_ASSETS: Object.fromEntries(keys.map((key, index) => [key, index + 1])) };
});

const { BOARD_BACKGROUND_ASSETS } = await import('../board-background-assets');
const { resolveManifestKey } = await import('../bundled-board-art');
const { getBoardRenderData } = await import('../board-details');

/** Every layout id a playlist, tick or climb row can carry for a board. */
function layoutIdsFor(boardName: BoardName): number[] {
  if (boardName === 'moonboard') {
    return Object.values(MOONBOARD_LAYOUTS).map((layout) => layout.id);
  }
  if (boardName === 'woods') {
    return Object.values(WOODS_LAYOUTS).map((layout) => layout.id);
  }
  // The Belay Board has no released photograph yet, so it draws no board at all.
  if (boardName === 'quantum') {
    return [...QUANTUM_RELEASED_LAYOUT_IDS];
  }
  const catalogueLayoutIds = getAllLayouts(boardName).map((layout) => layout.id);
  if (boardName !== 'kilter') {
    return catalogueLayoutIds;
  }
  // Kilter's retired layouts (JUUL, Spire, Orbit...) are gone from the catalogue
  // but still arrive on old ticks, and as a synced circuit's `primaryLayoutId`.
  return [...catalogueLayoutIds, ...Object.keys(ORPHANED_KILTER_LAYOUT_DEFAULTS).map(Number)];
}

// A spray wall's background is the wall's own photo, downloaded per wall; it is
// never bundled, so there is no manifest entry to check.
const BUNDLED_BOARDS = SUPPORTED_BOARDS.filter((boardName) => boardName !== 'spray');

const layoutCases = BUNDLED_BOARDS.flatMap((boardName) =>
  layoutIdsFor(boardName).map((layoutId) => ({ boardName, layoutId })),
);

describe('bundled art for every layout default render board', () => {
  it('walks a non-trivial set of layouts', () => {
    // Guards the walk itself: an import that resolved to an empty catalogue
    // would make every case below vacuous.
    expect(layoutCases.length).toBeGreaterThanOrEqual(25);
    expect(new Set(layoutCases.map(({ boardName }) => boardName))).toEqual(new Set(BUNDLED_BOARDS));
  });

  it.each(layoutCases)(
    '$boardName layout $layoutId resolves every layer in every variant',
    ({ boardName, layoutId }) => {
      const renderBoard = getDefaultRenderBoard(boardName, layoutId);
      expect(renderBoard, `default render board for ${boardName}/${layoutId}`).not.toBeNull();
      if (!renderBoard) {
        return;
      }
      const renderData = getBoardRenderData({ boardName, ...renderBoard });
      expect(renderData, `render data for ${boardName}/${JSON.stringify(renderBoard)}`).not.toBeNull();
      expect(renderData?.backgroundImageKeys.length).toBeGreaterThan(0);

      const missing: string[] = [];
      for (const backgroundImageKey of renderData?.backgroundImageKeys ?? []) {
        for (const variant of ['full', 'thumb'] as const) {
          for (const colorScheme of ['light', 'dark'] as const) {
            const manifestKey = resolveManifestKey(backgroundImageKey, variant, colorScheme);
            if (BOARD_BACKGROUND_ASSETS[manifestKey] === undefined) {
              missing.push(`${variant}/${colorScheme}: ${manifestKey}`);
            }
            // Small surfaces ask for the 416px thumb so expo-image never resamples
            // a full-size photo on the main thread. Falling back to the full file
            // still draws, but it is the slow path, so it counts as a miss here.
            if (variant === 'thumb' && !manifestKey.includes('/thumbs/')) {
              missing.push(`thumb/${colorScheme}: no thumb for ${backgroundImageKey}`);
            }
          }
        }
      }
      expect(missing).toEqual([]);
    },
  );
});
