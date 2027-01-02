import type { RememberedTiles } from '../../../lib/home-quick-tiles-memory';

/**
 * Where Home's quick tiles sit (#9611). Some are only known after the first frame, and a tile must not move under a
 * thumb, nor leave a hole. So a tile that is still on its way has a box in its place, unless there was none last time.
 * One that turns up after that waits until Home or the app next comes to the front. One that is not coming closes up, once no
 * finger is on Home.
 */
export const QUICK_TILE_KEYS = ['lastPlaylist', 'climbLater', 'atLevel', 'yourVideos'] as const;
export type QuickTileKey = (typeof QUICK_TILE_KEYS)[number];

/** What the data says about a tile now. */
export type QuickTileState = 'tile' | 'pending' | 'none';
/** What its place draws: the tile, or a box while it is on its way. */
export type QuickTileSlot = 'tile' | 'placeholder';
export type QuickTileSlots = Partial<Record<QuickTileKey, QuickTileSlot>>;

export type QuickTileGridMemory = {
  /** Undefined before the first frame, null while the account is still being read. */
  account: string | null | undefined;
  slots: QuickTileSlots;
  focused: boolean;
};

export const EMPTY_GRID_MEMORY: QuickTileGridMemory = { account: undefined, slots: {}, focused: false };

type GridNow = {
  account: string | null;
  focused: boolean;
  states: Record<QuickTileKey, QuickTileState>;
  /** Which tiles there were last time. */
  remembered: RememberedTiles;
  /** A finger is down, so nothing closes up. */
  isTouched: boolean;
};

/** The grid after this render. `previous` comes back as is when nothing changed. */
export function nextQuickTileGrid(
  previous: QuickTileGridMemory,
  { account, focused, states, remembered, isTouched }: GridNow,
): QuickTileGridMemory {
  const isOtherAccount = typeof previous.account === 'string' && previous.account !== account;
  // Nothing of this visit is on screen yet, so every tile there is can take its place.
  const isBeginning = previous.account === undefined || isOtherAccount || !focused || !previous.focused;
  const slots: QuickTileSlots = {};
  for (const key of QUICK_TILE_KEYS) {
    const wasDrawn = previous.slots[key] !== undefined;
    if (states[key] === 'tile') {
      if (isBeginning || wasDrawn) {
        slots[key] = 'tile';
      }
    } else if (states[key] === 'pending') {
      if (wasDrawn || (isBeginning && remembered[key] !== false)) {
        slots[key] = 'placeholder';
      }
    } else if (wasDrawn && isTouched && !isBeginning) {
      slots[key] = 'placeholder';
    }
  }
  const isUnchanged =
    previous.account === account &&
    previous.focused === focused &&
    QUICK_TILE_KEYS.every((key) => previous.slots[key] === slots[key]);
  return isUnchanged ? previous : { account, slots, focused };
}

/** What to remember of these states: a tile that is still on its way says nothing. */
export function knownQuickTiles(states: Record<QuickTileKey, QuickTileState>): RememberedTiles {
  return Object.fromEntries(
    QUICK_TILE_KEYS.filter((key) => states[key] !== 'pending').map((key) => [key, states[key] === 'tile']),
  );
}
