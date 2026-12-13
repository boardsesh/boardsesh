import type { CommunityPlaylistsInput } from '@boardsesh/playlists-react';
import { playlistMixKind, type PlaylistMixKindSource } from '@boardsesh/playlist-covers';
import { mixesForBoard, mixKindKey, type AngledMix, type MixPreference } from './discover-hub-model';

// The shelf at the foot of a Boardsesh-made playlist. "More by Boardsesh" used
// to list every public list the Boardsesh account owns, and the nightly job
// writes a New benchmarks list for every layout and angle (Kilter has up to 15
// angles), so the shelf read as one New benchmarks list per angle. Now it holds
// one list of each kind on the playlist's layout, the one that fits the
// climber's board best, New benchmarks first. Pure, so the rules have tests.

/**
 * How many Boardsesh lists the shelf asks for: every kind at every size and
 * angle of one layout fits on the first page, so the best fit is always there.
 */
export const BOARDSESH_FOOTER_PAGE_SIZE = 50;

/** Every Boardsesh list on the playlist's layout, new benchmarks included. */
export function boardseshFooterInput(boardType: string, layoutId: number | null | undefined): CommunityPlaylistsInput {
  return {
    generatedRecommendation: true,
    sortBy: 'popular',
    boardType,
    ...(layoutId != null && { layoutId }),
  };
}

type FooterList = AngledMix & PlaylistMixKindSource & { uuid: string };

/**
 * One list per kind (`mixKindKey`), the best fit for the climber's size and
 * angle, with New benchmarks first and the rest in the server's order. The
 * playlist on screen and the other lists of its kind stay off: the climber is
 * already looking at that kind.
 */
export function boardseshFooterLists<List extends FooterList>(
  lists: readonly List[],
  preference: MixPreference,
  onScreen: { uuid: string; name: string; boardType: string; layoutId?: number | null },
): List[] {
  const onScreenKind = mixKindKey(onScreen);
  const others = lists.filter((list) => list.uuid !== onScreen.uuid && mixKindKey(list) !== onScreenKind);
  const chosen = mixesForBoard(others, preference, mixKindKey);
  const isNewBenchmarks = (list: List) => playlistMixKind(list) === 'new-benchmarks';
  return [...chosen.filter(isNewBenchmarks), ...chosen.filter((list) => !isNewBenchmarks(list))];
}
