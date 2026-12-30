/**
 * Where Home's quick tiles sit (#9611). Some arrive late, and a tile must never
 * move under a thumb: a tile still on its way holds its place, whether each one
 * is on the grid is decided once per account per launch, and a place only closes
 * up when Home next comes into focus.
 */
export const QUICK_TILE_KEYS = ['topProject', 'climbLater', 'atLevel', 'yourVideos'] as const;
export type QuickTileKey = (typeof QUICK_TILE_KEYS)[number];

/** What the data says about a tile now. */
export type QuickTileState = 'tile' | 'pending' | 'none';
/** What its place draws: the tile, a box while it is on its way, or blank until the place closes up. */
export type QuickTileSlot = 'tile' | 'placeholder' | 'gap';

type Decisions = Partial<Record<QuickTileKey, boolean>>;

export type QuickTileGridMemory = {
  /** Null while the account is still being read. */
  account: string | null;
  decided: Decisions;
  /** The places drawn since Home last came into focus. */
  held: readonly QuickTileKey[];
  focused: boolean;
};

export const EMPTY_GRID_MEMORY: QuickTileGridMemory = { account: null, decided: {}, held: [], focused: false };

const launchDecisions = new Map<string, Decisions>();

export function rememberTileDecisions({ account, decided }: QuickTileGridMemory) {
  if (account !== null) {
    launchDecisions.set(account, decided);
  }
}

/** For tests: a new launch. */
export function forgetTileDecisions() {
  launchDecisions.clear();
}

function slotOf(isOn: boolean | undefined, state: QuickTileState, wasHeld: boolean): QuickTileSlot | null {
  if (isOn === undefined) {
    return 'placeholder';
  }
  if (!isOn) {
    return wasHeld ? 'gap' : null;
  }
  if (state === 'tile') {
    return 'tile';
  }
  return state === 'pending' ? 'placeholder' : 'gap';
}

function startingDecisions(previous: QuickTileGridMemory, account: string | null): Decisions {
  if (previous.account === account) {
    return { ...previous.decided };
  }
  return account === null ? {} : { ...launchDecisions.get(account) };
}

/** The grid after this render, and what each place draws. `previous` comes back as is when nothing changed. */
export function nextQuickTileGrid(
  previous: QuickTileGridMemory,
  {
    account,
    focused,
    states,
  }: { account: string | null; focused: boolean; states: Record<QuickTileKey, QuickTileState> },
): { memory: QuickTileGridMemory; slots: Partial<Record<QuickTileKey, QuickTileSlot>> } {
  const isSameAccount = previous.account === account;
  const isRefocus = focused && !previous.focused;
  const decided = startingDecisions(previous, account);
  if (account !== null) {
    for (const key of QUICK_TILE_KEYS) {
      if (decided[key] === undefined && states[key] !== 'pending') {
        decided[key] = states[key] === 'tile';
      }
      // Decided on, and nothing left to open: it goes while nobody is looking.
      if (isRefocus && states[key] === 'none') {
        decided[key] = false;
      }
    }
  }
  // Places held while the account was being read stay held once it is known.
  const carried = isRefocus || (!isSameAccount && previous.account !== null) ? [] : previous.held;
  const slots: Partial<Record<QuickTileKey, QuickTileSlot>> = {};
  const held: QuickTileKey[] = [];
  for (const key of QUICK_TILE_KEYS) {
    const slot = slotOf(decided[key], states[key], carried.includes(key));
    if (slot) {
      slots[key] = slot;
      held.push(key);
    }
  }
  const isUnchanged =
    isSameAccount &&
    previous.focused === focused &&
    previous.held.join() === held.join() &&
    QUICK_TILE_KEYS.every((key) => previous.decided[key] === decided[key]);
  return { memory: isUnchanged ? previous : { account, decided, held, focused }, slots };
}
