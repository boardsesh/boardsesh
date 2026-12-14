// The Logbook screen once it knows whose logbook it shows and that the viewer
// may see it. The same hooks as the Profile tab's Logbook (LogbookTab), with
// two differences: the climb-name search is the bar's field instead of the
// filter sheet's, and a route scope (December, a board) opens as ordinary
// filters for this visit only.

import type { LogbookFilterState } from '@boardsesh/logbook';
import { useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { SearchBarCommands } from 'react-native-screens';
import { useBottomChromeMetrics } from '../../hooks/use-bottom-chrome-metrics';
import { useHeaderSearchField } from '../../hooks/use-header-search-field';
import { useToday } from '../../hooks/use-today';
import { useLogbookPinnedChips } from '../../lib/logbook-pinned-chips-store';
import { spacing } from '../../theme/tokens';
import { BoardLinkPrompt } from './BoardLinkPrompt';
import { LogbookControls } from './LogbookControls';
import { LogbookScreenView } from './LogbookScreenView';
import { countLogbookFilters } from './logbook-capsules';
import { logbookPinsWithScope } from './logbook-scope-pins';
import { useLogbookBoardOptions } from './use-logbook-board-options';
import { useLogbookFeed } from './use-logbook-feed';
import { useLogbookFilterSurfaces } from './use-logbook-filter-surfaces';
import { useLogbookFilters } from './use-logbook-filters';
import { useLogbookGradeScale } from './use-logbook-grade-scale';
import { useLogbookList } from './use-logbook-list';

export type LogbookScreenBodyProps = {
  userId: string;
  /** The viewer owns this logbook: edit, delete and swipes, and saved filters. */
  own: boolean;
  /** The route's scope (`parseLogbookRouteScope`), read once at mount. */
  preset: Partial<LogbookFilterState> | null;
};

export function LogbookScreenBody({ userId, own, preset }: LogbookScreenBodyProps) {
  const { t } = useTranslation('you');
  const gradeScale = useLogbookGradeScale();
  const boardOptions = useLogbookBoardOptions(userId);
  const { pinned: savedPins, isPinned } = useLogbookPinnedChips();
  // A scope's Board and When capsules join the row for this visit, so the screen
  // keeps one control row; the saved pins are not written.
  const pinnedChips = useMemo(() => logbookPinsWithScope(savedPins, preset), [savedPins, preset]);
  const bottomChrome = useBottomChromeMetrics();
  const paddingBottom = bottomChrome.scrollBottomPadding + spacing[4];
  const today = useToday();

  // Only your own logbook saves its filters, and only when no scope opened it.
  const logbookFilters = useLogbookFilters({ persist: own, own, initialFilters: preset });
  const { filters, sort, name, hydrated } = logbookFilters;
  const surfaces = useLogbookFilterSurfaces({ userId, filters, isPinned, changeFilters: logbookFilters.changeFilters });
  const logbookFeed = useLogbookFeed({ userId, filters, sort, name, today, hydrated });
  const isFiltered = countLogbookFilters(filters, name) > 0;
  const { renderItem, overlays } = useLogbookList({
    userId,
    viewerIsOwner: own,
    logbookFilters,
    surfaces,
    logbookFeed,
    gradeScale,
    boardOptions,
    today,
    sheetNameField: false,
  });

  // The bar's field feeds the same debounced name the sheet's field does, so
  // `Logbook Searched` fires once per committed term either way. Stacked keeps
  // it under the title, never in the bottom toolbar; collapsing it on Android
  // or the web clears the term, which nothing else on screen shows.
  const fieldRef = useRef<SearchBarCommands>(null);
  const searchBarOptions = useHeaderSearchField({
    enabled: true,
    fieldRef,
    placeholder: t('mobile.logbook.filterSheet.namePlaceholder'),
    name,
    searchReady: true,
    readPendingName: logbookFilters.readPendingName,
    onChangeText: logbookFilters.handleNameChange,
    onClear: logbookFilters.clearName,
    placement: 'stacked',
    clearOnClose: true,
  });

  return (
    <LogbookScreenView
      title={t('tabs.logbook')}
      searchBarOptions={searchBarOptions}
      userId={userId}
      viewerIsOwner={own}
      controls={
        <LogbookControls
          heading={false}
          topInset={0}
          searchInBar
          viewerIsOwner={own}
          logbookFilters={logbookFilters}
          surfaces={surfaces}
          pinned={pinnedChips}
          gradeScale={gradeScale}
          boardOptions={boardOptions}
        />
      }
      paddingBottom={paddingBottom}
      offline={logbookFeed.offline}
      isFiltered={isFiltered}
      listRows={logbookFeed.listRows}
      renderItem={renderItem}
      handleRetry={logbookFeed.handleRetry}
      handleRefresh={logbookFeed.handleRefresh}
      handleEndReached={logbookFeed.handleEndReached}
      handleClearFilters={logbookFilters.handleClearFilters}
      feed={logbookFeed.feed}
      boardLinkPrompt={<BoardLinkPrompt key={userId} viewerIsOwner={own} hasNoSends={!isFiltered} />}
      overlays={overlays}
    />
  );
}
