import { useCallback, useMemo, useRef } from 'react';
import { useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { Climb as QueueClimb } from '@boardsesh/queue';
import type { Climb } from '@boardsesh/shared-schema';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { formatBoardDisplayName } from '@boardsesh/board-config';
import { ClimbListItemContent } from '../ClimbListItemContent';
import type { ClimbListRowRenderContentArgs } from '../ClimbListRow';
import type { PlaylistRowBoard } from '../playlist/PlaylistDetailPresentation';
import { useCreateClimbNavigation } from '../create-climb/use-create-climb-navigation';
import { useDeleteClimbAction } from '../climb-actions/use-delete-climb-action';
import { fetchMyDraftClimbsPage, useMyDraftClimbs } from '../../lib/graphql/hooks';
import { toQueueClimbs, toSchemaClimb } from '../../lib/climb-types';
import { formatRelativeTime } from '../../lib/format-relative-time';
import { nowMs } from '../../lib/clock';
import { track } from '../../lib/analytics';
import { hapticLight } from '../../lib/haptics';
import {
  countDraftHolds,
  draftAgeDays,
  draftEditBoard,
  draftRowSubtitle,
  isCrossBoardDraft,
} from '../../lib/my-climbs/my-climbs-drafts';

type ActiveBoardIdentity = { boardType: string; layoutId: number } | null | undefined;

/** Where the climber reached the drafts list, for `Climb Draft Opened`. */
export type DraftOpenSource = 'my_climbs' | 'climbs_menu';

/**
 * Everything My climbs › Drafts needs beyond the published list it shares a
 * page with: the owner's drafts from every board, a row tap that opens the
 * creator on the draft's board, the row's "15 holds · Kilter · 40° · 3 days
 * ago" line, a delete for a draft no board can draw, and a page loader so the
 * header's Play walks the drafts.
 */
export function useMyClimbsDrafts({
  userId,
  enabled,
  source,
  activeBoard,
}: {
  userId: string;
  enabled: boolean;
  source: DraftOpenSource;
  activeBoard: ActiveBoardIdentity;
}) {
  const { t } = useTranslation('playlists');
  const query = useMyDraftClimbs(userId || undefined, enabled);
  const { refetch } = query;

  // The creator is a modal over this page: coming back from it is where a
  // draft was saved, renamed, published or deleted, so catch up then. The
  // first focus is the page opening, which the query already covers.
  const focusedOnceRef = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (!focusedOnceRef.current) {
        focusedOnceRef.current = true;
        return;
      }
      if (enabled) {
        void refetch();
      }
    }, [enabled, refetch]),
  );

  const pages = query.data?.pages;
  const climbs = useMemo<QueueClimb[]>(() => toQueueClimbs(pages?.flatMap((page) => page.climbs) ?? []), [pages]);
  const totalCount = pages?.[0]?.totalCount;

  const { openEdit } = useCreateClimbNavigation();
  const activeBoardType = activeBoard?.boardType ?? null;
  const activeLayoutId = activeBoard?.layoutId ?? null;
  const onPressClimb = useCallback(
    (climb: Climb, rowBoard: PlaylistRowBoard) => {
      hapticLight();
      track(SHARED_EVENTS.ClimbDraftOpened, {
        source,
        boardType: climb.boardType ?? rowBoard.boardName,
        draftAgeDays: draftAgeDays(climb.updated_at, nowMs()),
        crossBoard: isCrossBoardDraft(
          climb,
          activeBoardType == null || activeLayoutId == null
            ? null
            : { boardType: activeBoardType, layoutId: activeLayoutId },
        ),
      });
      openEdit(climb, draftEditBoard(climb, rowBoard));
    },
    [openEdit, source, activeBoardType, activeLayoutId],
  );

  const requestDeleteClimb = useDeleteClimbAction();
  const onDeleteUnrenderableClimb = useCallback(
    (climb: QueueClimb) => {
      const schemaClimb = toSchemaClimb(climb);
      void requestDeleteClimb(schemaClimb, schemaClimb.boardType ?? '');
    },
    [requestDeleteClimb],
  );

  // One stable function for every row (it re-renders all of them when it
  // changes), so it reads only the translator.
  const renderRowContent = useCallback(
    (args: ClimbListRowRenderContentArgs) => {
      const { climb } = args;
      const subtitle = draftRowSubtitle({
        holds: t('library.smart.createdClimbs.drafts.holds', { count: countDraftHolds(climb.frames) }),
        board: formatBoardDisplayName(climb.boardType ?? args.boardName),
        angle: `${climb.angle}°`,
        edited: formatRelativeTime(climb.updated_at ?? climb.created_at),
      });
      return <ClimbListItemContent {...args} primarySubtitleOverride={subtitle} showAscentStatus={false} />;
    },
    [t],
  );

  // The header's Play and Play next / Play last walk the drafts, newest edit
  // first, on every board (the rows' own boards draw what the active one can't).
  const fetchPage = useCallback(
    async ({ page, pageSize, signal }: { page: number; pageSize: number; signal: AbortSignal }) => {
      const result = await fetchMyDraftClimbsPage(userId, page * pageSize, pageSize, signal);
      return { climbs: toQueueClimbs(result.climbs), hasMore: result.hasMore, totalCount: result.totalCount };
    },
    [userId],
  );

  return {
    query,
    climbs,
    totalCount,
    onPressClimb,
    onDeleteUnrenderableClimb,
    renderRowContent,
    fetchPage,
  };
}
