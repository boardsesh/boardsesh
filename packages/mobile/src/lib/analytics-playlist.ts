import { SHARED_EVENTS, boardTypeProperty } from '@boardsesh/analytics';
import type { PrivacyAudience } from '@boardsesh/graphql/operations/privacy';
import { track } from './analytics';

export type PlaylistMadePublicSource = 'create' | 'edit' | 'share' | 'nudge';

/** `Playlist Made Public`: one event per playlist that becomes public. */
export function trackPlaylistMadePublic(source: PlaylistMadePublicSource, boardType: string | null | undefined): void {
  track(SHARED_EVENTS.PlaylistMadePublic, { source, ...boardTypeProperty(boardType) });
}

/** A saved audience change counts only when it moves a playlist into Public. */
export function isMadePublic(next: PrivacyAudience, previous: PrivacyAudience | null | undefined): boolean {
  return next === 'public' && previous !== 'public';
}
