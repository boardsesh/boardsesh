import sharp from 'sharp';
import { OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH } from './headers';
import type { OgFamilyBoardPlacement } from './og-family';

export function gradientCanvas([start, end]: readonly [string, string]) {
  if (![start, end].every((stop) => /^#[0-9a-f]{6}$/i.test(stop))) {
    throw new Error('Invalid cover gradient');
  }
  return sharp(
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${OG_IMAGE_WIDTH}" height="${OG_IMAGE_HEIGHT}">
    <defs><linearGradient id="cover" x2="100%" y2="100%">
      <stop stop-color="${start}"/><stop offset="1" stop-color="${end}"/>
    </linearGradient></defs>
    <rect width="100%" height="100%" fill="url(#cover)"/>
  </svg>`),
  );
}

/** Dim only the unlit holds. The original plane is shared with other cached cards. */
export function dimCoverPlane(plane: Buffer): Buffer {
  const copy = Buffer.from(plane);
  for (let alpha = 3; alpha < copy.length; alpha += 4) {
    copy[alpha] = Math.round(copy[alpha] * 0.4);
  }
  return copy;
}

/** Cut the visible rectangle out of a board-sized raw plane when it is not the whole plane. */
export async function visiblePortion(
  raw: Buffer,
  width: number,
  height: number,
  placement: OgFamilyBoardPlacement,
): Promise<{ input: Buffer; raw: { width: number; height: number; channels: 4 } }> {
  const { sourceLeft, sourceTop, visibleWidth, visibleHeight } = placement;
  if (sourceLeft === 0 && sourceTop === 0 && visibleWidth === width && visibleHeight === height) {
    return { input: raw, raw: { width, height, channels: 4 } };
  }
  const input = await sharp(raw, { raw: { width, height, channels: 4 } })
    .extract({ left: sourceLeft, top: sourceTop, width: visibleWidth, height: visibleHeight })
    .raw()
    .toBuffer();
  return { input, raw: { width: visibleWidth, height: visibleHeight, channels: 4 } };
}
