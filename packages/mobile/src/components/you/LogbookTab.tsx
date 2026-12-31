import { useState, type ReactNode } from 'react';
import { useBottomChromeMetrics } from '../../hooks/use-bottom-chrome-metrics';
import { useHideOnScroll } from '../../hooks/use-hide-on-scroll';
import { useNativeRootHeader } from '../../hooks/use-native-root-header';
import { type ScrollEdgeBackdrop } from '../../hooks/use-scroll-edge-backdrop';
import { useToday } from '../../hooks/use-today';
import { useLogbookPinnedChips } from '../../lib/logbook-pinned-chips-store';
import { spacing } from '../../theme/tokens';
import { ImportEntry } from '../attempts/ImportEntry';
import { BoardLinkPrompt } from './BoardLinkPrompt';
import { LogbookControls } from './LogbookControls';
import { LogbookView } from './LogbookView';
import { countLogbookFilters } from './logbook-capsules';
import { useLogbookBoardOptions } from './use-logbook-board-options';
import { useLogbookFeed } from './use-logbook-feed';
import { useLogbookFilterSurfaces } from './use-logbook-filter-surfaces';
import { useLogbookFilters } from './use-logbook-filters';
import { useLogbookGradeScale } from './use-logbook-grade-scale';
import { useLogbookList } from './use-logbook-list';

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
  const gradeScale = useLogbookGradeScale();
  const boardOptions = useLogbookBoardOptions(userId);
  const { pinned: pinnedChips, isPinned } = useLogbookPinnedChips();
  const bottomChrome = useBottomChromeMetrics();
  const paddingBottom = bottomChrome.scrollBottomPadding + spacing[4];
  // Day-granular: rolls over on focus and on foreground, so "Last 7 days" and
  // "This month" move with the calendar.
  const today = useToday();

  // Only your own logbook saves its filters; someone else's keeps them for the visit.
  const logbookFilters = useLogbookFilters({
    persist: viewerIsOwner,
    own: viewerIsOwner,
  });
  const { filters, sort, name, hydrated } = logbookFilters;
  const surfaces = useLogbookFilterSurfaces({ userId, filters, isPinned, changeFilters: logbookFilters.changeFilters });
  const logbookFeed = useLogbookFeed({ userId, filters, sort, name, today, hydrated });
  const isFiltered = countLogbookFilters(filters, name) > 0;
  // Rows, what a tap does, and the edit / chooser / filter sheets: shared with
  // the Logbook screen.
  const { renderItem, overlays, gradeRecovery } = useLogbookList({
    userId,
    viewerIsOwner,
    logbookFilters,
    surfaces,
    logbookFeed,
    gradeScale,
    boardOptions,
    today,
    sheetNameField: true,
  });

  const controls = (
    <LogbookControls
      gradeRecovery={gradeRecovery}
      heading={!hasComposedHeader}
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
      importEntry={viewerIsOwner ? <ImportEntry /> : null}
      header={renderHeader?.(controls, setHeaderHeight)}
      headerMeasured={headerMeasured}
      nativeRootHeader={nativeRootHeader}
      headerHeight={headerHeight}
      scrollHeaderInset={scrollHeaderInset}
      paddingBottom={paddingBottom}
      requiresSignIn={logbookFeed.requiresSignIn}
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
      feed={logbookFeed.feed}
      boardLinkPrompt={<BoardLinkPrompt key={userId} viewerIsOwner={viewerIsOwner} hasNoSends={!isFiltered} />}
      overlays={overlays}
    />
  );
}
