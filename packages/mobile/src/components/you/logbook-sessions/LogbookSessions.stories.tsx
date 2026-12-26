// The Logbook with sessions on (epic #8761). The frame, glass bar, pinned
// headers, capsule row, header and summary are the screen's own
// (LogbookSessionsScreenView, LogbookSessionHeader, LogbookSessionSummary,
// LogbookControls with the real filter hooks); the climbs draw through the
// shared SessionHistoryRowView with story board art. Only the feed is fixture
// rows. For the largest text, capture `largest-text` with the simulator's text
// size at its accessibility maximum.

import { formatBoardDisplayName } from '@boardsesh/board-config';
import { buildLogbookSessionRows } from '@boardsesh/logbook';
import { getLayoutDisplayName } from '@boardsesh/profile-stats';
import type { FlashListRef } from '@shopify/flash-list';
import { useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useWindowDimensions } from 'react-native';
import type { SearchBarCommands } from 'react-native-screens';
import { LOG_VIDEOS } from '../../../dev/fixtures/log-videos';
import { buildLogbookSessionsFixture, type LogbookSessionsScenario } from '../../../dev/fixtures/logbook-sessions';
import { StoryLogbookSessionRow } from '../../../dev/fixtures/logbook-session-row';
import { useStoryBoardFixture } from '../../../dev/stories/story-board-fixture';
import { StoryClimbArtObserverProvider } from '../../../dev/stories/StoryClimbRow';
import type { StoryModule, StoryRenderControls } from '../../../dev/stories/types';
import { readFlashListViewport, useVisibleArtReadiness } from '../../../dev/stories/use-visible-art-readiness';
import { useStoryBottomInset } from '../../../dev/stories/use-story-bottom-inset';
import { useHeaderSearchField } from '../../../hooks/use-header-search-field';
import { LOGBOOK_DEFAULT_PINNED_CHIPS, type LogbookPinnableChipKind } from '../../../lib/logbook-pinnable-chips';
import { useSocialWords } from '../../comments/use-social-words';
import type { WorkoutHeadlineView } from '../../session/workout/types';
import { LogbookControls } from '../LogbookControls';
import { useLogbookFilterSurfaces } from '../use-logbook-filter-surfaces';
import { useLogbookFilters } from '../use-logbook-filters';
import type { LogbookGradeScale } from '../use-logbook-grade-scale';
import { buildLogbookSessionScreenRows, type LogbookSessionScreenRow } from './logbook-session-screen-rows';
import { LogbookControlsSlot } from './logbook-controls-slot';
import { LogbookSessionCardCell } from './LogbookSessionCardCell';
import { LogbookSessionHeader } from './LogbookSessionHeader';
import { LogbookSessionsScreenView } from './LogbookSessionsScreenView';
import { LogbookSessionSummary } from './LogbookSessionSummary';
import type { LogbookSessionActions } from './use-logbook-session-actions';

type StoryState = LogbookSessionsScenario | 'largestText' | 'videos' | 'social';

/** By the place of the climb in the list: some have videos, most have none. */
const VIDEOS_BY_ROW = new Map([
  [0, LOG_VIDEOS.mixed],
  [1, LOG_VIDEOS.one],
  [3, LOG_VIDEOS.onePrivate],
]);
/** The likes and comments of the same climbs, next to a video or without one. */
const SOCIAL_BY_ROW = new Map<number, readonly [likes: number, comments: number]>([
  [0, [2, 1]],
  [1, [1284, 316]],
  [2, [1, 0]],
  [4, [0, 3]],
]);

const noop = () => {};
const NO_GRADES: LogbookGradeScale = { grades: [], gradeStops: [] };
const isPinned = (kind: LogbookPinnableChipKind) => LOGBOOK_DEFAULT_PINNED_CHIPS.includes(kind);
const STORY_ACTIONS: LogbookSessionActions = {
  open: noop,
  menuActionsFor: () => [],
  selectMenuAction: noop,
  runningSessionId: null,
};
const TODAY_WORKOUT: WorkoutHeadlineView = {
  mainKind: 'fourByFour',
  mainTargetGrade: 'V4',
  blockCount: 3,
  extraMainBlocks: 0,
};
function rowAssetId(row: LogbookSessionScreenRow): string | null {
  return row.type === 'entry' ? row.item.climbUuid : null;
}

function LogbookSessionsStory({ state, onReady, onError }: { state: StoryState } & StoryRenderControls) {
  const fixture = useStoryBoardFixture();
  const { t } = useTranslation('you');
  const bottomInset = useStoryBottomInset();
  const { fontScale } = useWindowDimensions();
  const scenario: LogbookSessionsScenario =
    state === 'largestText' || state === 'videos' || state === 'social' ? 'typical' : state;
  const own = scenario !== 'other';
  const narrowed = scenario === 'filtered';
  const boardType = fixture.board.boardName;
  const now = useMemo(() => Date.now(), []);

  const { rows, stickyHeaderIndices } = useMemo(() => {
    const { items, sessions } = buildLogbookSessionsFixture(fixture, scenario, now);
    // Another climber's private session reaches this viewer without its id.
    const visible = own
      ? items
      : items.map((item) => (item.sessionId === 'story-session-comp' ? { ...item, sessionId: null } : item));
    const source = buildLogbookSessionRows(
      visible.map((item) => ({ ...item, wall: fixture.label })),
      {
        hasMore: false,
        narrowed,
        sessions: own ? sessions : sessions.filter((s) => s.sessionId !== 'story-session-comp'),
      },
    );
    return buildLogbookSessionScreenRows(source, { withControls: true, gradeStrip: false });
  }, [fixture, scenario, now, own, narrowed]);
  const socialWords = useSocialWords();
  const { videosByLog, socialByLog } = useMemo(() => {
    const logs = rows.flatMap((row) => (row.type === 'entry' ? [row.item.uuid] : []));
    return {
      videosByLog: new Map(
        state === 'videos' || state === 'social' ? logs.map((uuid, at) => [uuid, VIDEOS_BY_ROW.get(at)]) : [],
      ),
      socialByLog: new Map(
        state === 'social' ? logs.map((uuid, at) => [uuid, socialWords(...(SOCIAL_BY_ROW.get(at) ?? [0, 0]))]) : [],
      ),
    };
  }, [rows, state, socialWords]);
  const workoutHeadlines = useMemo(() => new Map([['story-session-today', TODAY_WORKOUT]]), []);

  const boardOptions = useMemo(
    () => [
      {
        boardType,
        label: formatBoardDisplayName(boardType),
        layouts: [{ layoutId: fixture.board.layoutId, label: getLayoutDisplayName(boardType, fixture.board.layoutId) }],
      },
    ],
    [boardType, fixture.board.layoutId],
  );
  const initialFilters = useMemo(() => (narrowed ? { includeAttempts: false } : null), [narrowed]);
  const logbookFilters = useLogbookFilters({ persist: false, own, initialFilters });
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
    name: '',
    searchReady: true,
    onChangeText: noop,
    onClear: noop,
    placement: 'stacked',
    clearOnClose: true,
  });

  const listRef = useRef<FlashListRef<LogbookSessionScreenRow>>(null);
  const { onDisplayed, onInitialViewport } = useVisibleArtReadiness(rowAssetId, onReady);
  const handleLoad = useCallback(() => {
    const list = listRef.current;
    if (list) {
      onInitialViewport(readFlashListViewport(list, rows));
    }
  }, [onInitialViewport, rows]);

  const headerFontScale = state === 'largestText' ? Math.max(fontScale, 2) : fontScale;
  const renderItem = useCallback(
    ({ item: row, target }: { item: LogbookSessionScreenRow; target: string }) => {
      switch (row.type) {
        case 'controls':
          return <LogbookControlsSlot />;
        case 'session-header':
        case 'day-header':
          return (
            <LogbookSessionHeader
              parent={row.header}
              importedFrom={row.importedFrom}
              pinned={target === 'StickyHeader'}
              viewerIsOwner={own}
              fontScale={headerFontScale}
              showDetails
              actions={STORY_ACTIONS}
            />
          );
        case 'session-summary':
          return (
            <LogbookSessionCardCell position={row.cardPosition}>
              <LogbookSessionSummary
                parent={row.header}
                onlyBoard={row.onlyBoard}
                workoutHeadlines={workoutHeadlines}
                showDetails
                showSocial
                gradeDistribution={row.gradeDistribution}
                actions={STORY_ACTIONS}
              />
            </LogbookSessionCardCell>
          );
        case 'entry':
          return (
            <LogbookSessionCardCell position={row.cardPosition ?? 'only'}>
              <StoryLogbookSessionRow
                ascent={row.item}
                groupTries={row.item.groupTries}
                videos={videosByLog.get(row.item.uuid)}
                social={socialByLog.get(row.item.uuid)}
              />
            </LogbookSessionCardCell>
          );
        default:
          return null;
      }
    },
    [own, headerFontScale, workoutHeadlines, videosByLog, socialByLog],
  );

  return (
    <StoryClimbArtObserverProvider onDisplayed={onDisplayed} onError={onError}>
      <LogbookSessionsScreenView
        title={t('tabs.logbook')}
        searchBarOptions={searchBarOptions}
        userId="story"
        viewerIsOwner={own}
        offline={{ isOffline: false, isBlocked: false, reason: null }}
        feed={{ isPending: false, isError: false, isRefetching: false, isFetchingNextPage: false }}
        isFiltered={narrowed}
        rows={rows}
        stickyHeaderIndices={stickyHeaderIndices}
        renderItem={renderItem}
        controls={
          <LogbookControls
            heading={false}
            topInset={0}
            searchInBar
            viewerIsOwner={own}
            logbookFilters={logbookFilters}
            surfaces={surfaces}
            pinned={LOGBOOK_DEFAULT_PINNED_CHIPS}
            gradeScale={NO_GRADES}
            boardOptions={boardOptions}
          />
        }
        paddingBottom={bottomInset + 24}
        handleRetry={noop}
        handleRefresh={noop}
        handleEndReached={noop}
        handleClearFilters={logbookFilters.handleClearFilters}
        listRef={listRef}
        onLoad={handleLoad}
      />
    </StoryClimbArtObserverProvider>
  );
}

function screenStory(name: string, state: StoryState) {
  return {
    name,
    layout: 'fullscreen' as const,
    tab: 'profile' as const,
    tabRoot: false,
    readiness: 'explicit' as const,
    render: (controls: StoryRenderControls) => <LogbookSessionsStory state={state} {...controls} />,
  };
}

const stories: StoryModule = {
  title: 'You / Logbook sessions',
  stories: {
    typical: screenStory('Your logbook, grouped by session', 'typical'),
    importer: screenStory('An importer: 2,000 loose ticks in day groups', 'importer'),
    filtered: screenStory('Sends only: compact headers with "N of M"', 'filtered'),
    other: screenStory("Another climber's logbook: no menu, private session as a day", 'other'),
    live: screenStory('Your live session at the top', 'live'),
    videos: screenStory('Climbs with videos, posted and private', 'videos'),
    social: screenStory('Climbs with likes, comments and videos', 'social'),
    largestText: screenStory('Largest text: the header stacks', 'largestText'),
  },
};

export default stories;
