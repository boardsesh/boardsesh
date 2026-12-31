import { createMMKV } from 'react-native-mmkv';

// How tall Home's board card was last time, so its place is as tall before the board is read. A height is only good for
// the width and the text size it was drawn at. Every account boundary forgets it (`clearAccountScopedCaches`).

type MemoryStorage = Pick<ReturnType<typeof createMMKV>, 'getString' | 'set' | 'remove'>;
export type BoardCardHeight = { height: number; windowWidth: number; fontScale: number };

const KEY = 'height';
let opened: MemoryStorage | null = null;
const storage = () => (opened ??= createMMKV({ id: 'boardsesh-home-board-card-v1' }));
/** Undefined until it was read. */
let kept: BoardCardHeight | null | undefined;

const isSize = (size: unknown): size is number => typeof size === 'number' && Number.isFinite(size) && size > 0;

function read(): BoardCardHeight | null {
  try {
    const stored = JSON.parse(storage().getString(KEY) ?? 'null') as Partial<BoardCardHeight> | null;
    const { height, windowWidth, fontScale } = stored ?? {};
    return isSize(height) && isSize(windowWidth) && isSize(fontScale) ? { height, windowWidth, fontScale } : null;
  } catch {
    return null;
  }
}

/** Null when there was no card yet, or it was drawn at another width or text size. */
export function rememberedBoardCardHeight(windowWidth: number, fontScale: number): number | null {
  if (kept === undefined) {
    kept = read();
  }
  return kept && kept.windowWidth === windowWidth && kept.fontScale === fontScale ? kept.height : null;
}

export function rememberBoardCardHeight(card: BoardCardHeight): void {
  if (rememberedBoardCardHeight(card.windowWidth, card.fontScale) === card.height) {
    return;
  }
  kept = card;
  try {
    storage().set(KEY, JSON.stringify(card));
  } catch {
    // It still holds until the app is closed.
  }
}

/** The account is leaving, and its board with it. */
export function forgetBoardCardHeight(): void {
  kept = null;
  try {
    storage().remove(KEY);
  } catch {
    // Nothing to forget.
  }
}
