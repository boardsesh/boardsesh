// The one-time "Share it?" card on an owner's own private playlist (#8387):
// who sees it, and the record that they have.
//
// The rules (owner decision, epic #8387):
// - Only the owner, only on a playlist that is not public, only once it holds
//   8 or more climbs. That covers playlists made private before public became
//   the default: they are asked once too, never flipped silently.
// - Once per playlist. The card counts as shown the moment it appears, so a
//   force-quit or scrolling past it still counts.
// - Two "Not now" taps, across any playlists, and it stops for that account.
// - Never on a Spraywall playlist: who can see a Spraywall's climbs is the
//   wall's own audience, so "climbers on your board can find it" is a promise
//   the card cannot keep there.
//
// Kept in the synchronous settings store under `playlistPublishNudgeV1`, per
// account on this install, read with `getSetting` (never `useSetting`: every
// settings write would re-render the playlist screen).

import { SHARED_EVENTS, boardTypeProperty } from '@boardsesh/analytics';
import { getSetting, setSetting } from '../../settings';
import type { PlaylistPublishNudgeAccount } from '../../settings/types';
import { track } from '../analytics';

/** The card asks once a playlist holds this many climbs. */
export const PUBLISH_NUDGE_MIN_CLIMBS = 8;
/** "Not now" this many times and the card stops for the account. */
export const PUBLISH_NUDGE_MAX_NOT_NOW = 2;
/** Playlists remembered per account. The oldest drops off first. */
export const PUBLISH_NUDGE_PLAYLIST_LIMIT = 200;
/** Accounts remembered per install. A shared phone rarely has more than two. */
export const PUBLISH_NUDGE_ACCOUNT_LIMIT = 20;

export type PublishNudgePlaylist = {
  uuid: string;
  boardType: string;
  isPublic: boolean;
  climbCount: number;
};

/** Whether this playlist, as it stands, is one the card may ask about. */
export function isPublishNudgePlaylist(playlist: PublishNudgePlaylist, isOwner: boolean): boolean {
  return (
    isOwner && !playlist.isPublic && playlist.boardType !== 'spray' && playlist.climbCount >= PUBLISH_NUDGE_MIN_CLIMBS
  );
}

/** Whether the account's record still lets the card show on this playlist. */
export function canOfferPublishNudge(account: PlaylistPublishNudgeAccount | null, playlistUuid: string): boolean {
  if (!account) {
    return true;
  }
  if (account.notNowCount >= PUBLISH_NUDGE_MAX_NOT_NOW) {
    return false;
  }
  return !account.shownPlaylistUuids.includes(playlistUuid);
}

function isAccountRecord(value: unknown): value is PlaylistPublishNudgeAccount {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.userId === 'string' &&
    Array.isArray(entry.shownPlaylistUuids) &&
    entry.shownPlaylistUuids.every((uuid) => typeof uuid === 'string') &&
    typeof entry.notNowCount === 'number' &&
    Number.isFinite(entry.notNowCount)
  );
}

/** Every account record that still has the right shape. Anything else is dropped. */
function readAccounts(): PlaylistPublishNudgeAccount[] {
  const stored: unknown = getSetting('playlistPublishNudgeV1');
  if (typeof stored !== 'object' || stored === null) {
    return [];
  }
  const accounts = (stored as { accounts?: unknown }).accounts;
  return Array.isArray(accounts) ? accounts.filter(isAccountRecord) : [];
}

/** This account's record, or null when the card has never shown for it. */
export function readPublishNudgeAccount(userId: string): PlaylistPublishNudgeAccount | null {
  return readAccounts().find((account) => account.userId === userId) ?? null;
}

function writeAccount(next: PlaylistPublishNudgeAccount): void {
  const others = readAccounts().filter((account) => account.userId !== next.userId);
  setSetting('playlistPublishNudgeV1', {
    accounts: [...others, next].slice(-PUBLISH_NUDGE_ACCOUNT_LIMIT),
  });
}

function emptyAccount(userId: string): PlaylistPublishNudgeAccount {
  return { userId, shownPlaylistUuids: [], notNowCount: 0 };
}

/** Record that the card showed on this playlist. Written as it appears. */
export function markPublishNudgeShown(userId: string, playlistUuid: string): void {
  const account = readPublishNudgeAccount(userId) ?? emptyAccount(userId);
  writeAccount({
    ...account,
    shownPlaylistUuids: [...account.shownPlaylistUuids.filter((uuid) => uuid !== playlistUuid), playlistUuid].slice(
      -PUBLISH_NUDGE_PLAYLIST_LIMIT,
    ),
  });
}

/** "Not now": one more toward the two that stop the card. Returns the new count. */
export function recordPublishNudgeNotNow(userId: string): number {
  const account = readPublishNudgeAccount(userId) ?? emptyAccount(userId);
  const notNowCount = account.notNowCount + 1;
  writeAccount({ ...account, notNowCount });
  return notNowCount;
}

export function trackPublishNudgeShown(boardType: string, climbCount: number): void {
  track(SHARED_EVENTS.PlaylistPublishNudgeShown, { climbCount, ...boardTypeProperty(boardType) });
}

export function trackPublishNudgeDismissed(boardType: string, notNowCount: number): void {
  track(SHARED_EVENTS.PlaylistPublishNudgeDismissed, { notNowCount, ...boardTypeProperty(boardType) });
}
