import { useSyncExternalStore } from 'react';
import { createMMKV } from 'react-native-mmkv';
import type { PlaylistCoverGradeProps } from './playlist-cover-grade';

// The playlist opened last, with all its tile on Home draws, so the tile is there on the first frame and without a
// signal. For the one account it names: every account boundary forgets it (`clearAccountScopedCaches`).

type MemoryStorage = Pick<ReturnType<typeof createMMKV>, 'getString' | 'set' | 'remove'>;
export type LastPlaylist = {
  uuid: string;
  name: string;
  color?: string;
  icon?: string;
  cover: PlaylistCoverGradeProps;
};
type Kept = { account: string; playlist: LastPlaylist };

const KEY = 'playlist';
let opened: MemoryStorage | null = null;
const storage = () => (opened ??= createMMKV({ id: 'boardsesh-last-playlist-v1' }));
/** Undefined until it was read. */
let kept: Kept | null | undefined;
const listeners = new Set<() => void>();

function read(): Kept | null {
  try {
    const stored = JSON.parse(storage().getString(KEY) ?? 'null') as Partial<Kept> | null;
    const { account, playlist } = stored ?? {};
    if (typeof account !== 'string' || typeof playlist?.uuid !== 'string' || typeof playlist.name !== 'string') {
      return null;
    }
    return { account, playlist: { ...playlist, cover: playlist.cover ?? {} } };
  } catch {
    return null;
  }
}

function keep(next: Kept | null): void {
  kept = next;
  try {
    if (next) {
      storage().set(KEY, JSON.stringify(next));
    } else {
      storage().remove(KEY);
    }
  } catch {
    // It still holds until the app is closed.
  }
  listeners.forEach((listener) => listener());
}

/** Null when this account opened none yet. The same object until it changes. */
export function lastPlaylist(account: string | null): LastPlaylist | null {
  if (kept === undefined) {
    kept = read();
  }
  return kept && kept.account === account ? kept.playlist : null;
}

export function rememberLastPlaylist(account: string, playlist: LastPlaylist): void {
  if (JSON.stringify(lastPlaylist(account)) !== JSON.stringify(playlist)) {
    keep({ account, playlist });
  }
}

/** That playlist is gone, or, without a uuid, the account is leaving. */
export function forgetLastPlaylist(uuid?: string): void {
  if (kept === undefined) {
    kept = read();
  }
  if (kept && (uuid === undefined || kept.playlist.uuid === uuid)) {
    keep(null);
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function useLastPlaylist(account: string | null): LastPlaylist | null {
  return useSyncExternalStore(
    subscribe,
    () => lastPlaylist(account),
    () => null,
  );
}
