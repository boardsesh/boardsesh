import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import type { LogbookListRow } from '@boardsesh/logbook';
import { useCallback, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useWindowDimensions } from 'react-native';
import { useBottomChromeMetrics } from '../../hooks/use-bottom-chrome-metrics';
import { useHideOnScroll } from '../../hooks/use-hide-on-scroll';
import { useNativeRootHeader } from '../../hooks/use-native-root-header';
import { type ScrollEdgeBackdrop } from '../../hooks/use-scroll-edge-backdrop';
import { useToday } from '../../hooks/use-today';
import { useLogbookPinnedChips } from '../../lib/logbook-pinned-chips-store';
import { useTickListActivation } from '../../lib/playlists/use-tick-list-activation';
import { spacing } from '../../theme/tokens';
import { BoardLinkPrompt } from './BoardLinkPrompt';
import { LogbookControls } from './LogbookControls';
import { LogbookDayDivider, LogbookWallSubDivider } from './LogbookDayDivider';
import { LogbookEditSheet } from './LogbookEditSheet';
import { LogbookEntryChooserSheet } from './LogbookEntryChooserSheet';
import { LogbookFilterSheet } from './LogbookFilterSheet';
import { LogbookRow } from './LogbookRow';
import { LogbookView } from './LogbookView';
import { countLogbookFilters } from './logbook-capsules';
import type { LogbookGroupUnit } from './logbook-list-rows';
import { useLogbookBoardOptions } from './use-logbook-board-options';
import { useLogbookEntryActions } from './use-logbook-entry-actions';
import { useLogbookFeed } from './use-logbook-feed';
import { useLogbookFilterSurfaces } from './use-logbook-filter-surfaces';
import { useLogbookFilters } from './use-logbook-filters';
import { useLogbookGradeScale } from './use-logbook-grade-scale';

type LogbookTabProps = {
  userId: string | undefined;
  /** Measured chrome height — the fixed toolbar insets its top by this so it
   *  rests below the floating chrome and results scroll beneath the toolbar. */
  topInset?: number;
  /**
   * Whether the signed-in user owns this logbook. Defaults to true (the You
   * tab). When false (viewing another climber's profile) a row opens the climb
   * read-only in the play drawer instead of the editable LogbookEditSheet.
   */
  viewerIsOwner?: boolean;
  /** Compose controls into a measured profile header instead of the in-flow toolbar. */
  renderHeader?: (controls: ReactNode, onHeightChange: (height: number) => void) => ReactNode;
  scrollEdge?: ScrollEdgeBackdrop;
};

export function LogbookTab({ userId, topInset = 0, viewerIsOwner = true, renderHeader, scrollEdge }: LogbookTabProps) {
  const nativeRootHeader = useNativeRootHeader();
  // On the Profile tab the Android nav bar hides as this list scrolls down; each
  // sub-tab is its own scroll source, so switching sub-tabs never reads as a jump.
  const handleScroll = useHideOnScroll(scrollEdge?.listProps.onScroll);
  const [headerHeight, setHeaderHeight] = useState(0);
  const hasComposedHeader = renderHeader != null;
  const headerMeasured = !hasComposedHeader || headerHeight > 0;
  const scrollHeaderInset = hasComposedHeader && nativeRootHeader ? headerHeight : 0;
  const { t: tSession } = useTranslation('session');
  const gradeScale = useLogbookGradeScale();
  const boardOptions = useLogbookBoardOptions(userId);
  const { pinned: pinnedChips, isPinned } = useLogbookPinnedChips();
  const bottomChrome = useBottomChromeMetrics();
  // One dimension subscription for the whole list; rows take fontScale as a prop.
  const { fontScale } = useWindowDimensions();
  const paddingBottom = bottomChrome.scrollBottomPadding + spacing[4];
  // Day-granular: rolls over on focus and on foreground, so "Last 7 days" and
  // "This month" move with the calendar.
  const today = useToday();

  // Only your own logbook saves its filters; someone else's keeps them for the visit.
  const logbookFilters = useLogbookFilters({
    persist: viewerIsOwner,
    source: viewerIsOwner ? 'own_profile' : 'public_profile',
  });
  const { filters, sort, name, hydrated } = logbookFilters;
  const surfaces = useLogbookFilterSurfaces({ userId, filters, isPinned, changeFilters: logbookFilters.changeFilters });
  const logbookFeed = useLogbookFeed({ userId, filters, sort, name, today, hydrated });
  const { feed, entryRows } = logbookFeed;
  const isFiltered = countLogbookFilters(filters, name) > 0;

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
  } = useLogbookEntryActions({ viewerIsOwner });

  const renderItem = useCallback(
    ({ item: row }: { item: LogbookListRow<LogbookGroupUnit> }) => {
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
        />
      );
    },
    [handleActivate, handleOpenActions, handleEdit, handleDeleteRequest, viewerIsOwner, fontScale],
  );

  const controls = (
    <LogbookControls
      hasComposedHeader={hasComposedHeader}
      topInset={topInset}
      viewerIsOwner={viewerIsOwner}
      logbookFilters={logbookFilters}
      surfaces={surfaces}
      pinned={pinnedChips}
      gradeScale={gradeScale}
      boardOptions={boardOptions}
    />
  );

  return (
    <LogbookView
      userId={userId}
      viewerIsOwner={viewerIsOwner}
      hasComposedHeader={hasComposedHeader}
      controls={controls}
      header={renderHeader?.(controls, setHeaderHeight)}
      headerMeasured={headerMeasured}
      nativeRootHeader={nativeRootHeader}
      headerHeight={headerHeight}
      scrollHeaderInset={scrollHeaderInset}
      paddingBottom={paddingBottom}
      offline={logbookFeed.offline}
      isFiltered={isFiltered}
      listRows={logbookFeed.listRows}
      renderItem={renderItem}
      scrollEdge={scrollEdge}
      handleScroll={handleScroll}
      handleRetry={logbookFeed.handleRetry}
      handleRefresh={logbookFeed.handleRefresh}
      handleEndReached={logbookFeed.handleEndReached}
      handleClearFilters={logbookFilters.handleClearFilters}
      feed={feed}
      boardLinkPrompt={<BoardLinkPrompt key={userId} viewerIsOwner={viewerIsOwner} hasNoSends={!isFiltered} />}
      overlays={
        <>
          {viewerIsOwner ? (
            <LogbookEditSheet sheetRef={editSheetRef} ascent={editAscent} onClose={closeEditSheet} />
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
              onNameChange={logbookFilters.handleNameChange}
              onClearName={logbookFilters.clearName}
              onReset={logbookFilters.handleReset}
              onOpenSetters={surfaces.handleOpenSetters}
              initialSection={surfaces.sheetSection}
            />
          ) : null}
        </>
      }
    />
  );
}
