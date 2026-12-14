import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { QUANTUM_MODELS, QUANTUM_RELEASED_MODELS, getQuantumBundledGeometry } from '@boardsesh/board-constants/quantum';
import { HOLD_STATE_MAP } from '@boardsesh/board-constants/hold-states';
import { loadBoardArtGeometry } from '@boardsesh/board-art-geometry';
import { getBoardDetailsForBoard } from '../board-details';
import { getBackgroundRelPaths } from '../background';
import { buildRenderConfig } from '../render-config';
import { renderBoardImageBuffer } from '../pipeline';
import { createOverlayRenderer } from '../wasm';
import { MAX_RENDER_OUTPUT_PIXELS } from '../validation';

const repositoryRoot = path.resolve(import.meta.dirname, '../../../../..');
const publicRoot = path.join(repositoryRoot, 'packages/web/public');
const mobileArtRoot = path.join(repositoryRoot, 'packages/mobile/src/components/quantum/board-art');
const overlayRenderer = createOverlayRenderer(async () =>
  readFileSync(path.join(repositoryRoot, 'packages/board-renderer/wasm/pkg/board_renderer_wasm_bg.wasm')),
);

function resolveImagePath(relativePath: string): string | null {
  const filename = path.join(publicRoot, relativePath);
  return existsSync(filename) ? filename : null;
}

describe('Quantum public artwork and WASM rendering', () => {
  it.each(QUANTUM_RELEASED_MODELS)(
    'renders %s board and social previews from authoritative placements',
    async (modelName) => {
      const model = QUANTUM_MODELS[modelName];
      const details = getBoardDetailsForBoard({
        board_name: 'quantum',
        layout_id: model.layoutId,
        size_id: model.sizeId,
        set_ids: [1],
      });
      const geometry = getQuantumBundledGeometry(model.layoutId, model.sizeId)!;
      expect(details.holdsData.map((hold) => hold.id)).toEqual(geometry.placements.map((hold) => hold.placementId));
      expect(details.boardWidth * details.boardHeight).toBeLessThan(MAX_RENDER_OUTPUT_PIXELS);
      const artworkName = `quantum-${modelName === 's' ? 's-fitness' : modelName}`;
      for (const thumbnail of [false, true]) {
        const [backgroundPath] = getBackgroundRelPaths(details, thumbnail);
        expect(readFileSync(path.join(publicRoot, backgroundPath))).toEqual(
          readFileSync(path.join(mobileArtRoot, `${artworkName}${thumbnail ? '-thumb' : ''}.webp`)),
        );
      }
      const holdGeometry = loadBoardArtGeometry({
        boardName: 'quantum',
        layoutId: model.layoutId,
        sizeId: model.sizeId,
      });
      expect(holdGeometry).not.toBeNull();
      if (!holdGeometry) {
        throw new Error('Expected bundled Quantum silhouettes');
      }
      const frames = geometry.placements
        .slice(0, 3)
        .map((placement, index) => `p${placement.placementId}r${[12, 13, 14][index]}`)
        .join('');
      for (const isOgVariant of [false, true]) {
        const rendered = buildRenderConfig({
          boardName: 'quantum',
          boardDetails: details,
          frames,
          thumbnail: !isOgVariant,
          isOgVariant,
          boardStates: HOLD_STATE_MAP.quantum,
          renderMode: 'aura',
          holdGeometry,
        });
        expect([12, 13, 14].map((role) => rendered.config.hold_state_map[role]?.role)).toEqual([
          'starting',
          'hand',
          'finish',
        ]);
        expect(rendered.config.frames).toBe(frames);
        const overlay = await overlayRenderer.render(JSON.stringify(rendered.config));
        let visibleOverlayPixels = 0;
        for (let offset = 3; offset < overlay.rgba.length; offset += 4) {
          if (overlay.rgba[offset] > 0) {
            visibleOverlayPixels += 1;
          }
        }
        expect(visibleOverlayPixels).toBeGreaterThan(0);
        const image = await renderBoardImageBuffer({
          overlayBuffer: Buffer.from(overlay.rgba),
          width: overlay.width,
          height: overlay.height,
          isOgVariant,
          format: 'jpeg',
          thumbnail: !isOgVariant,
          includeBackground: true,
          dimBackground: 0,
          boardDetails: details,
          resolveImagePath,
        });
        const metadata = await sharp(image.buffer).metadata();
        expect(metadata.format).toBe('jpeg');
        expect(metadata.width).toBe(isOgVariant ? 1200 : rendered.config.output_width);
        if (isOgVariant) {
          expect(metadata.height).toBe(630);
        }
        expect(image.buffer.length).toBeGreaterThan(1000);
      }
    },
  );

  it.each([
    { layout_id: 9105, size_id: 9205, set_ids: [1] },
    { layout_id: 9101, size_id: 9204, set_ids: [1] },
    { layout_id: 9101, size_id: 9201, set_ids: [] },
    { layout_id: 9101, size_id: 9201, set_ids: [1, 2] },
    { layout_id: 9999, size_id: 9201, set_ids: [1] },
  ])('refuses unreleased or stale configuration %j', (config) => {
    expect(() => getBoardDetailsForBoard({ board_name: 'quantum', ...config })).toThrow();
  });
});
