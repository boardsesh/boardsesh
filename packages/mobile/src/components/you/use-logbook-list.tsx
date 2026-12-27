// What every Logbook list shares, whether it sits in the Profile tab or on the
// Logbook screen: how a row draws, what a tap on it does (the climb opens
// playing from this logbook) and the sheets the rows and capsules open (edit,
// the day-entries chooser, a log's likes and comments, filters).

import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useWindowDimensions } from 'react-native';
import { useLogbookViewOptions } from '../../lib/logbook-view-options';
import { useTickListActivation } from '../../lib/playlists/use-tick-list-activation';
import { useLogExtras } from '../climb-videos/use-log-extras';
import { useLogPictures } from '../climb-videos/use-log-videos';
import { usePlayLogbook } from '../climb-videos/use-play-logbook';
import { logsOf } from '../climb-videos/use-row-logs';
import { LogbookDayDivider, LogbookWallSubDivider } from './LogbookDayDivider';
import { LogbookGradeReminder } from './LogbookGradeReminder';
import { LogbookEditSheet } from './LogbookEditSheet';
import { LogbookEntryChooserSheet } from './LogbookEntryChooserSheet';
import { LogbookFilterSheet } from './LogbookFilterSheet';
import { LogbookRow } from './LogbookRow';
import type { LogbookScreenListRow } from './logbook-list-rows';
import type { LogbookBoardOption } from './use-logbook-board-options';
import { useLogbookEntryActions } from './use-logbook-entry-actions';
import { useLogbookSocial } from './use-logbook-social';
import type { LogbookFeed } from './use-logbook-feed';
import type { LogbookFilterSurfaces } from './use-logbook-filter-surfaces';
import type { LogbookFilters } from './use-logbook-filters';
import type { LogbookGradeScale } from './use-logbook-grade-scale';

export type UseLogbookListOptions = {
  userId: string | undefined;
  /** Edit, delete and their swipes are the owner's; another climber's rows open read-only. */
  viewerIsOwner: boolean;
  logbookFilters: LogbookFilters;
  surfaces: LogbookFilterSurfaces;
  logbookFeed: LogbookFeed;
  gradeScale: LogbookGradeScale;
  boardOptions: readonly LogbookBoardOption[];
  /** Local midnight of today (`useToday`): the latest day the sheet's date rows offer. */
  today: Date;
  /** The filter sheet's climb-name field. Off on the Logbook screen, whose search is in the bar. */
  sheetNameField: boolean;
};

export function useLogbookList({
  userId,
  viewerIsOwner,
  logbookFilters,
  surfaces,
  logbookFeed,
  gradeScale,
  boardOptions,
  today,
  sheetNameField,
}: UseLogbookListOptions) {
  const { t: tSession } = useTranslation('session');
  // One dimension subscription for the whole list; rows take fontScale as a prop.
  const { fontScale } = useWindowDimensions();
  const { feed, entryRows } = logbookFeed;

  // Asked for here and not in the rows, so a page of them is one request.
  const pictures = useLogPictures(viewerIsOwner);
  const logUuids = useMemo(() => entryRows.flatMap(logsOf), [entryRows]);
  const [{ social: showSocial }] = useLogbookViewOptions();
  useLogExtras(logUuids, pictures === 'all' || showSocial);
  const playLogbook = usePlayLogbook({
    rows: entryRows,
    hasMore: feed.hasNextPage ?? false,
    loadMore: logbookFeed.loadMoreEntries,
    pictures,
  });
  const onPlayVideos = viewerIsOwner ? playLogbook : undefined;
  const { openSocial, overlay: socialOverlay } = useLogbookSocial(userId, onPlayVideos);

  // Tap → the climb opens playing from this logbook (own and another climber's
  // alike, issue #6665): swipes walk the rows on screen, in their order, and
  // page on through the feed. Driving the wall decides whether it goes up or
  // opens as a preview.
  const handleActivate = useTickListActivation<AscentFeedItem>({
    sourceId: `logbook:${userId ?? ''}`,
    label: tSession('playView.track.logbook'),
    rows: entryRows,
    hasMore: feed.hasNextPage ?? false,
    loadMore: logbookFeed.loadMoreEntries,
    listKey: logbookFeed.listKey,
  });
  const {
    editSheetRef,
    editAscent,
    closeEditSheet,
    chooser,
    chooserEmptied,
    visibleChooserEntries,
    closeChooser,
    handleChooserPick,
    handleChooserDeleteAll,
    handleEdit,
    handleDeleteRequest,
    handleOpenActions,
    handleOpenSocial,
  } = useLogbookEntryActions({ viewerIsOwner, onOpenSocial: openSocial });

  const renderItem = useCallback(
    ({ item: row }: { item: LogbookScreenListRow }) => {
      // Session rows only reach the session list (logbook-sessions), which draws its own.
      if (row.type === 'session-header' || row.type === 'day-header' || row.type === 'session-summary') {
        return null;
      }
      if (row.type === 'divider') {
        // The divider owns its "now" clock (focus-refreshed) so this callback's
        // identity survives tab focus — a `now` dep here would re-render every
        // climb row for a value only dividers read.
        return <LogbookDayDivider dayStartMs={row.dayStartMs} stats={row.stats} wallLabel={row.wallLabel} />;
      }
      if (row.type === 'subdivider') {
        return <LogbookWallSubDivider wallLabel={row.wallLabel} />;
      }
      return (
        <LogbookRow
          ascent={row.item}
          groupTries={row.item.groupTries}
          showBoardInMeta={!row.wallCovered}
          fontScale={fontScale}
          onActivate={handleActivate}
          onOpenActions={handleOpenActions}
          onEdit={viewerIsOwner ? handleEdit : undefined}
          onDeleteRequest={viewerIsOwner ? handleDeleteRequest : undefined}
          canSaveForLater={!viewerIsOwner}
          climberId={userId}
          pictures={pictures}
          onPlayVideos={onPlayVideos}
          showSocial={showSocial}
          onOpenSocial={handleOpenSocial}
        />
      );
    },
    [
      handleActivate,
      handleOpenActions,
      handleOpenSocial,
      handleEdit,
      handleDeleteRequest,
      userId,
      viewerIsOwner,
      fontScale,
      pictures,
      onPlayVideos,
      showSocial,
    ],
  );

  const { filters, sort, name } = logbookFilters;
  const overlays = (
    <>
      {viewerIsOwner ? (
        <LogbookEditSheet
          sheetRef={editSheetRef}
          ascent={editAscent}
          gradeRequired={!!editAscent && 'gradeRequired' in editAscent}
          onClose={closeEditSheet}
        />
      ) : null}
      {chooser && !chooserEmptied ? (
        <LogbookEntryChooserSheet
          entries={visibleChooserEntries}
          intent={chooser.intent}
          onPick={handleChooserPick}
          onDeleteAll={handleChooserDeleteAll}
          onDismiss={closeChooser}
        />
      ) : null}
      {socialOverlay}
      {surfaces.filterSheetOpen ? (
        <LogbookFilterSheet
          onDismiss={surfaces.handleCloseFilters}
          filters={filters}
          sort={sort}
          name={name}
          viewerIsOwner={viewerIsOwner}
          grades={gradeScale.grades}
          boardOptions={boardOptions}
          matchCount={logbookFeed.matchCount}
          today={today}
          onChangeFilters={logbookFilters.handleSheetFilters}
          onChangeSort={logbookFilters.handleSheetSort}
          onNameChange={sheetNameField ? logbookFilters.handleNameChange : undefined}
          onClearName={sheetNameField ? logbookFilters.clearName : undefined}
          readPendingName={logbookFilters.readPendingName}
          onReset={logbookFilters.handleReset}
          onOpenSetters={surfaces.handleOpenSetters}
          initialSection={surfaces.sheetSection}
        />
      ) : null}
    </>
  );

  // The session list (logbook-sessions) draws its own rows with the same handlers.
  const entryHandlers = useMemo(
    () => ({
      onActivate: handleActivate,
      onOpenActions: handleOpenActions,
      onOpenSocial: handleOpenSocial,
      onEdit: viewerIsOwner ? handleEdit : undefined,
      onDeleteRequest: viewerIsOwner ? handleDeleteRequest : undefined,
      onPlayVideos,
    }),
    [handleActivate, handleOpenActions, handleOpenSocial, handleEdit, handleDeleteRequest, viewerIsOwner, onPlayVideos],
  );

  const gradeRecovery =
    viewerIsOwner && userId ? <LogbookGradeReminder key={userId} owner={userId} onEdit={handleEdit} /> : null;
  return { renderItem, overlays, entryHandlers, fontScale, gradeRecovery, pictures };
}

export type LogbookEntryHandlers = ReturnType<typeof useLogbookList>['entryHandlers'];
