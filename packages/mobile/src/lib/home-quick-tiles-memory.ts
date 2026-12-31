import { createMMKV } from 'react-native-mmkv';

// Which of Home's quick tiles there was something for last time, so the grid's first frame has the tiles it will keep.
// For the one account it names: every account boundary forgets it (`clearAccountScopedCaches`).

type MemoryStorage = Pick<ReturnType<typeof createMMKV>, 'getString' | 'set' | 'remove'>;
export type RememberedTiles = Readonly<Record<string, boolean>>;
type Kept = { account: string; tiles: RememberedTiles };

const KEY = 'tiles';
const NOTHING: RememberedTiles = {};
let opened: MemoryStorage | null = null;
const storage = () => (opened ??= createMMKV({ id: 'boardsesh-home-quick-tiles-v1' }));
/** Undefined until it was read. */
let kept: Kept | null | undefined;

function read(): Kept | null {
  try {
    const stored = JSON.parse(storage().getString(KEY) ?? 'null') as Partial<Kept> | null;
    if (typeof stored?.account !== 'string' || typeof stored.tiles !== 'object' || stored.tiles === null) {
      return null;
    }
    const tiles = Object.entries(stored.tiles).filter(([, hadTile]) => typeof hadTile === 'boolean');
    return { account: stored.account, tiles: Object.fromEntries(tiles) };
  } catch {
    return null;
  }
}

/** Null while the account is still being read: then it is whoever's this phone has, as a sign-out forgets it. */
export function rememberedQuickTiles(account: string | null): RememberedTiles {
  if (kept === undefined) {
    kept = read();
  }
  return kept && (account === null || kept.account === account) ? kept.tiles : NOTHING;
}

/** Only what is known now. A tile that is still on its way keeps what was remembered. */
export function rememberQuickTiles(account: string, known: RememberedTiles): void {
  const before = rememberedQuickTiles(account);
  if (Object.entries(known).every(([key, hasTile]) => before[key] === hasTile)) {
    return;
  }
  kept = { account, tiles: { ...before, ...known } };
  try {
    storage().set(KEY, JSON.stringify(kept));
  } catch {
    // It still holds until the app is closed.
  }
}

/** The account is leaving. */
export function forgetQuickTiles(): void {
  kept = null;
  try {
    storage().remove(KEY);
  } catch {
    // Nothing to forget.
  }
}
