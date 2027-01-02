import { createMMKV } from 'react-native-mmkv';

// How tall Home's Climb and Session tiles were last time, so their place is as tall before the board is read. A height
// is only good for the width and the text size it was drawn at. Every account boundary forgets it
// (`clearAccountScopedCaches`).

type MemoryStorage = Pick<ReturnType<typeof createMMKV>, 'getString' | 'set' | 'remove'>;
export type ClimbTilesHeight = { height: number; windowWidth: number; fontScale: number };

const KEY = 'height';
let opened: MemoryStorage | null = null;
const storage = () => (opened ??= createMMKV({ id: 'boardsesh-home-climb-tiles-v1' }));
/** Undefined until it was read. */
let kept: ClimbTilesHeight | null | undefined;

const isSize = (size: unknown): size is number => typeof size === 'number' && Number.isFinite(size) && size > 0;

function read(): ClimbTilesHeight | null {
  try {
    const stored = JSON.parse(storage().getString(KEY) ?? 'null') as Partial<ClimbTilesHeight> | null;
    const { height, windowWidth, fontScale } = stored ?? {};
    return isSize(height) && isSize(windowWidth) && isSize(fontScale) ? { height, windowWidth, fontScale } : null;
  } catch {
    return null;
  }
}

/** Null when there were no tiles yet, or they were drawn at another width or text size. */
export function rememberedClimbTilesHeight(windowWidth: number, fontScale: number): number | null {
  if (kept === undefined) {
    kept = read();
  }
  return kept && kept.windowWidth === windowWidth && kept.fontScale === fontScale ? kept.height : null;
}

export function rememberClimbTilesHeight(tiles: ClimbTilesHeight): void {
  if (rememberedClimbTilesHeight(tiles.windowWidth, tiles.fontScale) === tiles.height) {
    return;
  }
  kept = tiles;
  try {
    storage().set(KEY, JSON.stringify(tiles));
  } catch {
    // It still holds until the app is closed.
  }
}

/** The account is leaving, and its board with it. */
export function forgetClimbTilesHeight(): void {
  kept = null;
  try {
    storage().remove(KEY);
  } catch {
    // Nothing to forget.
  }
}
