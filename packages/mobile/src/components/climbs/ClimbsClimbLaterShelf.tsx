import { memo, useCallback, useMemo, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { climbLaterShelfTapped } from '@boardsesh/analytics';
import { toBoardName } from '@boardsesh/board-config';
import { climbLaterStore } from '@boardsesh/climb-actions';
import {
  GET_SMART_PLAYLIST,
  type GetSmartPlaylistInput,
  type GetSmartPlaylistQueryResponse,
} from '@boardsesh/graphql/operations/playlists';
import { smartPlaylistGeometryKey } from '@boardsesh/playlists-react';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { ClimbsClimbLater } from '../../hooks/climbs/use-climbs-climb-later';
import {
  FITTING_CLIMB_LATER_VIEW,
  asSavedOnBoard,
  type FittingClimbLater,
} from '../../hooks/climbs/use-fitting-climb-later';
import { useDisplayGrade } from '../../hooks/use-display-grade';
import { track } from '../../lib/analytics';
import { saveOfListedClimb } from '../../lib/climb-later/saved-climb-view';
import { toQueueClimbs } from '../../lib/climb-types';
import { offlineAwareRequest } from '../../lib/graphql/offline-request';
import { useViewportExposure } from '../../lib/offline-nudges/use-viewport-exposure';
import { listSourceId, playlistViewKey } from '../../lib/playlists/playlist-view';
import { usePlaylistActivation, type UsePlaylistActivationOptions } from '../../lib/playlists/use-playlist-activation';
import { smartPlaylistHref } from '../../lib/smart-playlists';
import { useIsSharedSession } from '../../providers/queue-provider';
import { spacing } from '../../theme/tokens';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import {
  ClimbLaterShelfView,
  type ClimbLaterShelfBoard,
  type ClimbLaterShelfClimb,
} from '../climb-later/ClimbLaterShelfView';

/** A taste of the list; See all has the rest. */
export const CLIMB_LATER_SHELF_CARDS = 6;

export type ClimbsClimbLaterShelfProps = {
  board: UserBoard;
  fitting: FittingClimbLater;
  userId: string;
} & Pick<ClimbsClimbLater, 'awaitingSight' | 'onSeen' | 'onHide'>;

/**
 * The Climb later shelf heading the Climbs list (#6002). Mounted only while it
 * shows, so a climber with nothing saved pays for none of this. A tap plays from
 * the saved climbs that fit the board, at the board's angle, the way a tap on
 * the Climb later screen does.
 */
export const ClimbsClimbLaterShelf = memo(function ClimbsClimbLaterShelf({
  board,
  fitting,
  userId,
  awaitingSight,
  onSeen,
  onHide,
}: ClimbsClimbLaterShelfProps) {
  const { t } = useTranslation('common');
  const router = useRouter();
  const isSharedSession = useIsSharedSession();
  const { resolveGrade } = useDisplayGrade();
  const savedCount = useSyncExternalStore(
    climbLaterStore.subscribe,
    climbLaterStore.getCount,
    climbLaterStore.getCount,
  );
  const { viewRef, onLayout } = useViewportExposure(awaitingSight, onSeen);

  const { boardInput, climbs, angle } = fitting;
  const { boardType, layoutId, sizeId, setIds } = board;
  const cards = useMemo<ClimbLaterShelfClimb[]>(
    () =>
      climbs.slice(0, CLIMB_LATER_SHELF_CARDS).map((climb) => {
        const savedAngle = saveOfListedClimb(climb)?.angle ?? null;
        const grade = resolveGrade(climb, boardType);
        return {
          uuid: climb.uuid,
          name: climb.name,
          frames: climb.frames,
          mirrored: climb.mirrored ?? false,
          gradeLabel: grade.label || null,
          gradeColor: grade.color,
          savedAngle: savedAngle === angle ? null : savedAngle,
        };
      }),
    [climbs, boardType, angle, resolveGrade],
  );
  const label = board.name.trim();
  const shelfBoard = useMemo<ClimbLaterShelfBoard>(
    () => ({ boardName: toBoardName(boardType), layoutId, sizeId, setIds, label }),
    [boardType, layoutId, sizeId, setIds, label],
  );

  // Pages the list the cards are the start of: this board's, not the one the
  // player happens to be on by then.
  const fetchPage = useCallback<UsePlaylistActivationOptions['fetchPage']>(
    async ({ page, pageSize, signal }) => {
      const input: GetSmartPlaylistInput = {
        type: 'CLIMB_LATER',
        userId,
        boardName: boardType,
        page,
        pageSize,
        ...boardInput,
        view: FITTING_CLIMB_LATER_VIEW,
      };
      const { smartPlaylist } = await offlineAwareRequest<GetSmartPlaylistQueryResponse>(
        GET_SMART_PLAYLIST,
        { input },
        { signal },
      );
      return {
        climbs: asSavedOnBoard(toQueueClimbs(smartPlaylist.climbs), board),
        hasMore: smartPlaylist.hasMore,
        totalCount: smartPlaylist.totalCount,
      };
    },
    [userId, boardType, board, boardInput],
  );
  const { activate } = usePlaylistActivation({
    sourceId: listSourceId(
      `smart:CLIMB_LATER:${userId}`,
      `${playlistViewKey(FITTING_CLIMB_LATER_VIEW)}|${smartPlaylistGeometryKey(boardInput)}`,
    ),
    allClimbs: climbs,
    fetchPage,
    label: t('climbLater.title'),
    // With a crew on the wall a tap is a look, as on every other list.
    previewOnly: isSharedSession,
    refreshErrorMessage: 'Failed to refresh climb later suggestions:',
    honorPlaylistLoadSetting: true,
  });

  const openAt = useCallback(
    (position: number) => {
      const climb = climbs[position];
      if (!climb) {
        return;
      }
      const event = climbLaterShelfTapped({ target: 'climb', position });
      track(event.name, event.properties);
      void activate(climb);
    },
    [climbs, activate],
  );
  // With its anchor, as Home opens a smart list: Back goes to Discover.
  const openAll = useCallback(
    () => router.push(smartPlaylistHref('CLIMB_LATER', 'climbs_shelf'), { withAnchor: true }),
    [router],
  );

  return (
    <View ref={viewRef} onLayout={onLayout} collapsable={false} style={styles.section}>
      <ClimbLaterShelfView
        climbs={cards}
        fitCount={fitting.totalCount}
        savedCount={savedCount}
        board={shelfBoard}
        onOpen={openAt}
        onSeeAll={openAll}
        onHide={onHide}
        Thumbnail={ClimbListThumbnail}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  // The shelf brings its own gap below; this lines its title up with the cards' top margin.
  section: { paddingTop: spacing[2] },
});
