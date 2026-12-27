// The session list's rows and how each draws (epic #8761, verdict §2): the
// capsule row first, then per session a pinned header and one inset card with
// the summary and the climbs. Climbs inside a card draw like the Session tab's
// list (LogbookSessionTickRow); a climb outside any parent (a non-date sort)
// keeps today's LogbookRow. One batched workout-headline query covers every
// loaded session.

import type { FlashListProps } from '@shopify/flash-list';
import { useCallback, useMemo, useRef } from 'react';
import { useSessionWorkoutHeadlines } from '../../session/workout/use-session-workout-view';
import type { LogPictures } from '../../climb-videos/use-log-videos';
import { LogbookDayDivider, LogbookWallSubDivider } from '../LogbookDayDivider';
import { LogbookRow } from '../LogbookRow';
import type { LogbookFeed } from '../use-logbook-feed';
import type { LogbookEntryHandlers } from '../use-logbook-list';
import { LogbookControlsSlot } from './logbook-controls-slot';
import {
  buildLogbookSessionScreenRows,
  type LogbookSessionScreenRow,
  type LogbookSessionScreenRows,
} from './logbook-session-screen-rows';
import { LogbookSessionCardCell } from './LogbookSessionCardCell';
import { LogbookSessionHeader } from './LogbookSessionHeader';
import { LogbookSessionSummary } from './LogbookSessionSummary';
import { LogbookSessionTickRow } from './LogbookSessionTickRow';
import { useLogbookSessionActions } from './use-logbook-session-actions';

export type UseLogbookSessionListOptions = {
  logbookFeed: Pick<LogbookFeed, 'listRows' | 'viewOptions' | 'sessionIdPages' | 'sessionMode'>;
  /** Whose logbook it is. */
  userId: string | undefined;
  viewerIsOwner: boolean;
  entryHandlers: LogbookEntryHandlers;
  fontScale: number;
  /** Which videos the rows show (`useLogbookList`). */
  pictures: LogPictures;
};

const NO_SESSION_SCREEN_ROWS: LogbookSessionScreenRows = { rows: [], stickyHeaderIndices: [] };

export function useLogbookSessionList({
  logbookFeed,
  userId,
  viewerIsOwner,
  entryHandlers,
  fontScale,
  pictures,
}: UseLogbookSessionListOptions) {
  const { listRows, viewOptions, sessionIdPages, sessionMode } = logbookFeed;
  // The last build, so rows a new page leaves alone keep their objects (and their cells skip the render).
  const previousRowsRef = useRef<readonly LogbookSessionScreenRow[]>([]);
  // With the flag off the screen renders the classic list, so build nothing.
  const { rows, stickyHeaderIndices } = useMemo(() => {
    if (!sessionMode) {
      return NO_SESSION_SCREEN_ROWS;
    }
    const built = buildLogbookSessionScreenRows(listRows, {
      withControls: true,
      gradeStrip: viewOptions.gradeStrip,
      previous: previousRowsRef.current,
    });
    previousRowsRef.current = built.rows;
    return built;
  }, [sessionMode, listRows, viewOptions.gradeStrip]);
  const workoutHeadlines = useSessionWorkoutHeadlines(sessionIdPages);
  const { actions, overlay } = useLogbookSessionActions({ viewerIsOwner });
  const { onActivate, onOpenActions, onOpenSocial, onEdit, onDeleteRequest, onPlayVideos } = entryHandlers;
  const { headerDetails, headerSocial, tickTime, social: showSocial } = viewOptions;

  const renderItem = useCallback<NonNullable<FlashListProps<LogbookSessionScreenRow>['renderItem']>>(
    ({ item: row, target }) => {
      switch (row.type) {
        case 'controls':
          // Data row 0, so the pinned headers line up under the bar.
          return <LogbookControlsSlot />;
        case 'session-header':
        case 'day-header':
          return (
            <LogbookSessionHeader
              parent={row.header}
              importedFrom={row.importedFrom}
              pinned={target === 'StickyHeader'}
              viewerIsOwner={viewerIsOwner}
              fontScale={fontScale}
              showDetails={headerDetails}
              actions={actions}
            />
          );
        case 'session-summary':
          return (
            <LogbookSessionCardCell position={row.cardPosition}>
              <LogbookSessionSummary
                parent={row.header}
                onlyBoard={row.onlyBoard}
                workoutHeadlines={workoutHeadlines}
                showDetails={headerDetails}
                showSocial={headerSocial}
                gradeDistribution={row.gradeDistribution}
                actions={actions}
              />
            </LogbookSessionCardCell>
          );
        case 'divider':
          return <LogbookDayDivider dayStartMs={row.dayStartMs} stats={row.stats} wallLabel={row.wallLabel} />;
        case 'subdivider':
          return (
            <LogbookSessionCardCell position={row.cardPosition}>
              <LogbookWallSubDivider wallLabel={row.wallLabel} />
            </LogbookSessionCardCell>
          );
        case 'entry':
          if (row.cardPosition == null) {
            return (
              <LogbookRow
                ascent={row.item}
                groupTries={row.item.groupTries}
                showBoardInMeta={!row.wallCovered}
                fontScale={fontScale}
                onActivate={onActivate}
                onOpenActions={onOpenActions}
                onEdit={onEdit}
                onDeleteRequest={onDeleteRequest}
                canSaveForLater={!viewerIsOwner}
                climberId={userId}
                pictures={pictures}
                onPlayVideos={onPlayVideos}
                showSocial={showSocial}
                onOpenSocial={onOpenSocial}
              />
            );
          }
          return (
            <LogbookSessionCardCell position={row.cardPosition}>
              <LogbookSessionTickRow
                ascent={row.item}
                groupTries={row.item.groupTries}
                showTime={tickTime}
                onActivate={onActivate}
                onOpenActions={onOpenActions}
                onEdit={onEdit}
                onDeleteRequest={onDeleteRequest}
                canSaveForLater={!viewerIsOwner}
                climberId={userId}
                pictures={pictures}
                onPlayVideos={onPlayVideos}
                showSocial={showSocial}
                onOpenSocial={onOpenSocial}
              />
            </LogbookSessionCardCell>
          );
      }
    },
    [
      userId,
      viewerIsOwner,
      fontScale,
      pictures,
      headerDetails,
      headerSocial,
      tickTime,
      showSocial,
      actions,
      workoutHeadlines,
      onActivate,
      onOpenActions,
      onOpenSocial,
      onEdit,
      onDeleteRequest,
      onPlayVideos,
    ],
  );

  return { rows, stickyHeaderIndices, renderItem, overlay };
}
