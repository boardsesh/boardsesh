import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

type StickerTarget = 'kilter' | 'moonboard' | 'tension';
const imagesRoot = fileURLToPath(new URL('../../packages/web/public/', import.meta.url));

/** Story provenance already covers scripts, native fixtures, shared code and the icon. */
export function isCppBetaStickerSource(path: string): boolean {
  return (
    /^packages\/backend\/src\/services\/(?:board-render|og-family\/card-model|instagram-artwork\/render(?:-frame|-copy|-chart)?)\.ts$/.test(
      path,
    ) ||
    path.startsWith('packages/board-renderer/wasm/pkg/') ||
    /^packages\/web\/public\/images\/(?:kilter|moonboard|tension)\/.+\.webp$/.test(path)
  );
}

// The mobile package is CommonJS under tsx and ES modules under Vitest.
function mobileExports<Exports>(module: Exports & { default?: Exports }): Exports {
  return module.default ?? module;
}

async function loadRenderer() {
  // Importing board-render sets process-wide server limits on Sharp. Restore the
  // screenshot process's settings and only point the renderer at local assets.
  const { default: sharp } = await import('sharp');
  const { memory, files, items } = sharp.cache();
  const threads = sharp.concurrency();
  const previousRoot = process.env.BOARD_IMAGES_ROOT;
  try {
    const renderer = await import('../../packages/backend/src/services/board-render');
    const { renderInstagramArtwork } = await import('../../packages/backend/src/services/instagram-artwork/render');
    process.env.BOARD_IMAGES_ROOT = imagesRoot;
    await renderer.initBoardRenderer();
    await renderer.waitForBoardRenderWarmup();
    return renderInstagramArtwork;
  } finally {
    if (previousRoot === undefined) {
      delete process.env.BOARD_IMAGES_ROOT;
    } else {
      process.env.BOARD_IMAGES_ROOT = previousRoot;
    }
    sharp.concurrency(threads);
    sharp.cache({ memory: memory.max, files: files.max, items: items.max });
  }
}

let renderer: ReturnType<typeof loadRenderer> | undefined;

/** The server skips unreadable WebPs. Require every source to decode with
 * visible pixels, including the separate MoonBoard hold sets. */
async function checkBoardPhotos(target: StickerTarget, layers: string[]) {
  if (!layers.length) {
    throw new Error(`Missing local ${target} board photo`);
  }
  const { default: sharp } = await import('sharp');
  for (const layer of layers) {
    try {
      const alpha = await sharp(join(imagesRoot, layer))
        .resize(32, 32, { fit: 'fill', fastShrinkOnLoad: false })
        .ensureAlpha()
        .extractChannel('alpha')
        .raw()
        .toBuffer();
      if (!alpha.some((opacity) => opacity > 0)) {
        throw new Error('Empty layer');
      }
    } catch (cause) {
      throw new Error(`Unusable ${target} board photo: ${layer}`, { cause });
    }
  }
}

/** The same branded, transparent PNG the Reel handoff exports, using the featured ascent. */
export async function cppBetaSticker(target: StickerTarget): Promise<Buffer> {
  if (target !== 'kilter' && target !== 'moonboard' && target !== 'tension') {
    throw new Error('Reel stickers require a supported catalogue board');
  }
  const { createCppStoryPresentation } = mobileExports(
    await import('../../packages/mobile/src/dev/fixtures/cpp-presentation'),
  );
  const { cppBetaClimb } = mobileExports(await import('../../packages/mobile/src/dev/fixtures/cpp-beta'));
  const { formatGrade } = await import('../../packages/shared/play-view/src/grade-display');
  const { buildClimbArt } = await import('../../packages/backend/src/services/og-family/card-model');
  const { getBoardDetailsForBoard, getBackgroundRelPaths } =
    await import('../../packages/shared/board-render/src/index');
  const { parseFramesToHoldRows } = await import('../../packages/board-constants/src/hold-states');
  const presentation = createCppStoryPresentation(target, 'beta');
  const { board, label } = presentation;
  const climb = cppBetaClimb(presentation);
  const setIds = board.setIds.split(',').map(Number);
  const art = buildClimbArt(target, climb.frames, { ...board, setIds });
  const grade = formatGrade(climb.difficulty, 'v-grade', target);
  if (!art || !grade || board.boardName !== target) {
    throw new Error(`Missing ${target} sticker artwork or grade`);
  }

  // A store screenshot must show the whole climb, including start and finish.
  const details = getBoardDetailsForBoard({
    board_name: target,
    layout_id: board.layoutId,
    size_id: board.sizeId,
    set_ids: setIds,
  });
  await checkBoardPhotos(target, getBackgroundRelPaths(details, false));
  const placements = new Set(details.holdsData.map((hold) => hold.id));
  const holds = parseFramesToHoldRows(target, art.frames);
  const roles = new Set(holds.map((hold) => hold.holdState));
  if (!roles.has('STARTING') || !roles.has('FINISH') || holds.some((hold) => !placements.has(hold.holdId))) {
    throw new Error(`Incomplete ${target} sticker climb`);
  }
  const renderInstagramArtwork = await (renderer ??= loadRenderer());
  return renderInstagramArtwork(
    {
      kind: 'climb',
      name: climb.name,
      board: label,
      angle: board.angle,
      grade,
      setter: climb.setter_username || null,
      art,
    },
    'beta',
    true,
  );
}
