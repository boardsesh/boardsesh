// The Logbook screen (#8682) in each state it opens in. The frame, the bar's
// search field and the capsule row are the screen's own (LogbookScreenView,
// useHeaderSearchField, LogbookControls with the real filter hooks); only the
// feed is fixture rows.

import { formatBoardDisplayName } from '@boardsesh/board-config';
import { buildLogbookListRows } from '@boardsesh/logbook';
import { formatGrade } from '@boardsesh/play-view';
import { getLayoutDisplayName } from '@boardsesh/profile-stats';
import { useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useWindowDimensions } from 'react-native';
import type { SearchBarCommands } from 'react-native-screens';
import { buildStoryAscents } from '../../dev/fixtures/ascents';
import { buildCppLogbook, CPP_LOGBOOK_NOW } from '../../dev/fixtures/cpp-logbook';
import { buildCrossBoardLogbook, CROSS_BOARD_NOW, CROSS_BOARD_SESSIONS } from '../../dev/fixtures/cross-board-logbook';
import { useStoryBoardFixture } from '../../dev/stories/story-board-fixture';
import type { StoryModule } from '../../dev/stories/types';
import { useStoryBottomInset } from '../../dev/stories/use-story-bottom-inset';
import { useHeaderSearchField } from '../../hooks/use-header-search-field';
import { LOGBOOK_DEFAULT_PINNED_CHIPS, type LogbookPinnableChipKind } from '../../lib/logbook-pinnable-chips';
import { LogbookControls } from './LogbookControls';
import { LogbookDayDividerView, LogbookWallSubDivider } from './LogbookDayDividerView';
import { LogbookRowView, type LogbookRowViewProps } from './LogbookRowView';
import { LogbookScreenView } from './LogbookScreenView';
import { countLogbookFilters } from './logbook-capsules';
import type { LogbookScreenListRow } from './logbook-list-rows';
import { parseLogbookRouteScope } from './logbook-route-params';
import { logbookPinsWithScope } from './logbook-scope-pins';
import { useLogbookFilterSurfaces } from './use-logbook-filter-surfaces';
import { useLogbookFilters } from './use-logbook-filters';
import type { LogbookGradeScale } from './use-logbook-grade-scale';

type ScreenState =
  | 'populated'
  | 'cpp'
  | 'crossBoard'
  | 'december'
  | 'searching'
  | 'emptyFiltered'
  | 'empty'
  | 'offline'
  | 'other';

const noop = () => {};
const formatStoryGrade = (grade: string | null | undefined, board?: string | null) =>
  formatGrade(grade, 'v-grade', board);
const noDifficultyGrade = () => null;
const EMPTY_MENU: LogbookRowViewProps['menu'] = {
  rows: [],
  menuKey: 'story-logbook-screen',
  onSelectIndex: noop,
  accessibilityActions: [],
  onAccessibilityAction: noop,
};
const NO_GRADES: LogbookGradeScale = { grades: [], gradeStops: [] };
const isPinned = (kind: LogbookPinnableChipKind) => LOGBOOK_DEFAULT_PINNED_CHIPS.includes(kind);
// Two December 2026 sessions, for the scoped story.
const DECEMBER_TIMES = ['2026-12-12T18:40:00.000Z', '2026-12-12T18:20:00.000Z', '2026-12-04T19:10:00.000Z'];
const OCTOBER_NOW = Date.parse('2026-10-26T12:00:00Z');
const STORY_CLOCKS: Partial<Record<ScreenState, number>> = {
  cpp: CPP_LOGBOOK_NOW,
  december: Date.parse('2026-12-15T12:00:00Z'),
  crossBoard: CROSS_BOARD_NOW,
};

function storyScope(state: ScreenState, boardType: string) {
  if (state === 'december') {
    // The same params the Profile screen will push with.
    return parseLogbookRouteScope({ period: 'month', month: '2026-12', boardType, source: 'profile_card' }).preset;
  }
  // Benchmarks only, on a logbook with none: the filtered empty state.
  return state === 'emptyFiltered' ? { benchmarkOnly: true } : null;
}

function LogbookScreenStory({ state }: { state: ScreenState }) {
  const fixture = useStoryBoardFixture();
  const { t } = useTranslation('you');
  const bottomInset = useStoryBottomInset();
  const { fontScale } = useWindowDimensions();
  const own = state !== 'other';
  const boardType = fixture.board.boardName;
  const cpp = useMemo(() => (state === 'cpp' ? buildCppLogbook(fixture) : null), [fixture, state]);

  const ascents = useMemo(() => {
    if (cpp) {
      return cpp.ascents;
    }
    if (state === 'crossBoard') {
      return buildCrossBoardLogbook();
    }
    return buildStoryAscents(fixture).map((ascent, index) => ({
      ...ascent,
      wall: fixture.label,
      climbedAt: state === 'december' ? (DECEMBER_TIMES[index] ?? DECEMBER_TIMES[2]) : ascent.climbedAt,
    }));
  }, [cpp, fixture, state]);
  // Searching for the first word of the first climb's name, so a row matches.
  const searchTerm = state === 'searching' ? (ascents[0]?.climbName.split(' ')[0] ?? '') : '';
  const boardOptions = useMemo(() => {
    const boards = state === 'crossBoard' ? CROSS_BOARD_SESSIONS.map(({ fixture }) => fixture.board) : [fixture.board];
    return boards.map(({ boardName, layoutId }) => ({
      boardType: boardName,
      label: formatBoardDisplayName(boardName),
      layouts: [{ layoutId, label: getLayoutDisplayName(boardName, layoutId) }],
    }));
  }, [fixture.board, state]);

  // The real filter state, surfaces and scope pins; a story never saves (persist: false).
  const scope = useMemo(() => cpp?.scope ?? storyScope(state, boardType), [cpp, state, boardType]);
  const logbookFilters = useLogbookFilters({ persist: false, own, initialFilters: scope });
  const pinned = useMemo(() => logbookPinsWithScope(LOGBOOK_DEFAULT_PINNED_CHIPS, scope), [scope]);
  const surfaces = useLogbookFilterSurfaces({
    userId: 'story',
    filters: logbookFilters.filters,
    isPinned,
    changeFilters: logbookFilters.changeFilters,
  });
  const fieldRef = useRef<SearchBarCommands>(null);
  const searchBarOptions = useHeaderSearchField({
    enabled: true,
    fieldRef,
    placeholder: t('mobile.logbook.filterSheet.namePlaceholder'),
    name: searchTerm,
    searchReady: true,
    onChangeText: noop,
    onClear: noop,
    placement: 'stacked',
    clearOnClose: true,
  });

  const rows = useMemo(() => {
    const visible =
      state === 'empty' || state === 'emptyFiltered' || state === 'offline'
        ? []
        : ascents.filter((ascent) => !searchTerm || ascent.climbName.includes(searchTerm));
    return buildLogbookListRows(visible, { hasMore: false });
  }, [state, ascents, searchTerm]);

  const now = STORY_CLOCKS[state] ?? OCTOBER_NOW;
  const renderItem = useCallback(
    ({ item }: { item: LogbookScreenListRow }) => {
      if (item.type === 'divider') {
        return (
          <LogbookDayDividerView
            dayStartMs={item.dayStartMs}
            stats={item.stats}
            wallLabel={item.wallLabel}
            now={now}
            formatGrade={formatStoryGrade}
          />
        );
      }
      if (item.type === 'subdivider') {
        return <LogbookWallSubDivider wallLabel={item.wallLabel} />;
      }
      if (item.type !== 'entry') {
        return null;
      }
      return (
        <LogbookRowView
          ascent={item.item}
          onActivate={noop}
          menu={EMPTY_MENU}
          boardseshActive={false}
          formatGrade={formatStoryGrade}
          formatGradeByDifficultyId={noDifficultyGrade}
          fontScale={fontScale}
          showBoardInMeta={!item.wallCovered}
        />
      );
    },
    [fontScale, now],
  );

  return (
    <LogbookScreenView
      title={t('tabs.logbook')}
      searchBarOptions={searchBarOptions}
      userId="story"
      viewerIsOwner={own}
      controls={
        <LogbookControls
          heading={false}
          topInset={0}
          searchInBar
          viewerIsOwner={own}
          logbookFilters={logbookFilters}
          surfaces={surfaces}
          pinned={pinned}
          gradeScale={NO_GRADES}
          boardOptions={boardOptions}
        />
      }
      paddingBottom={bottomInset + 24}
      offline={{
        isOffline: state === 'offline',
        isBlocked: state === 'offline',
        reason: state === 'offline' ? 'offline' : null,
      }}
      isFiltered={countLogbookFilters(logbookFilters.filters, searchTerm) > 0}
      listRows={rows}
      renderItem={renderItem}
      handleRetry={noop}
      handleRefresh={noop}
      handleEndReached={noop}
      handleClearFilters={logbookFilters.handleClearFilters}
      feed={{ isPending: false, isError: false, isRefetching: false, isFetchingNextPage: false }}
    />
  );
}

function screenStory(name: string, state: ScreenState) {
  return {
    name,
    layout: 'fullscreen' as const,
    tab: 'profile' as const,
    tabRoot: false,
    render: () => <LogbookScreenStory state={state} />,
  };
}

// Only the custom product pages supply the matching board presentation.
export const cppLogbookStory = screenStory('Board logbook', 'cpp');

const stories: StoryModule = {
  title: 'You / Logbook screen',
  stories: {
    populated: screenStory('Your logbook, search in the bar', 'populated'),
    crossBoard: screenStory('Kilter, MoonBoard and Tension in one logbook', 'crossBoard'),
    december: screenStory('Opened on December 2026 and a board', 'december'),
    searching: screenStory('Searching by climb name', 'searching'),
    emptyFiltered: screenStory('No climbs match the filters', 'emptyFiltered'),
    empty: screenStory('No ascents yet', 'empty'),
    offline: screenStory('Offline without saved ascents', 'offline'),
    other: screenStory("Another climber's logbook", 'other'),
  },
};

export default stories;
