import { selectByVariant } from '../../theme/variants';
import { useStoryBottomInset } from '../../dev/stories/use-story-bottom-inset';
import {
  buildLogbookListRows,
  DEFAULT_LOGBOOK_FILTERS,
  DEFAULT_LOGBOOK_SORT,
  type LogbookFilterState,
} from '@boardsesh/logbook';
import { formatGrade } from '@boardsesh/play-view';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useWindowDimensions, View } from 'react-native';
import { buildStoryAscents } from '../../dev/fixtures/ascents';
import { LOG_VIDEOS } from '../../dev/fixtures/log-videos';
import { useStoryRowVideos } from '../../dev/stories/StoryLogVideos';
import type { LogVideos } from '../../lib/climb-videos/log-videos';
import { useStoryBoardFixture } from '../../dev/stories/story-board-fixture';
import type { StoryModule } from '../../dev/stories/types';
import { useNativeRootHeader } from '../../hooks/use-native-root-header';
import { useTheme } from '../../providers/theme-provider';
import { useSocialWords } from '../comments/use-social-words';
import { UserAvatarToolbarActionView } from '../user-drawer/UserAvatarToolbarActionView';
import { LogbookChipRow } from './LogbookChipRow';
import { LogbookDayDividerView, LogbookWallSubDivider } from './LogbookDayDividerView';
import { LogbookRowView, type LogbookRowViewProps } from './LogbookRowView';
import type { LogbookScreenListRow } from './logbook-list-rows';
import { LogbookView } from './LogbookView';
import { ProfileTopChromeView } from './ProfileTopChromeView';
const noop = () => {};
const formatStoryGrade = (grade: string | null | undefined, board?: string | null) =>
  formatGrade(grade, 'v-grade', board);
const noDifficultyGrade = () => null;
const EMPTY_MENU: LogbookRowViewProps['menu'] = {
  rows: [],
  menuKey: 'story-logbook',
  onSelectIndex: noop,
  accessibilityActions: [],
  onAccessibilityAction: noop,
};
const NOW = Date.parse('2026-10-26T12:00:00Z');
const VIDEOS_BY_LOG: Partial<Record<string, LogVideos>> = {
  'story-ascent-0': LOG_VIDEOS.mixed,
  'story-ascent-1': LOG_VIDEOS.one,
  'story-ascent-2': LOG_VIDEOS.privatePile,
};
const NO_VIDEOS: typeof VIDEOS_BY_LOG = {};
/** Likes and comments: both, one of them, and numbers that take room next to a picture. */
const SOCIAL_BY_LOG: Partial<Record<string, readonly [likes: number, comments: number]>> = {
  'story-ascent-0': [2, 1],
  'story-ascent-1': [1, 0],
  'story-ascent-2': [1284, 316],
  'story-ascent-4': [0, 3],
};
const NO_SOCIAL: typeof SOCIAL_BY_LOG = {};
const NOTHING_SAID = [0, 0] as const;

function LogbookStory({
  state = 'ready',
  videosByLog = NO_VIDEOS,
  socialByLog = NO_SOCIAL,
}: {
  state?: 'ready' | 'loading' | 'empty' | 'error' | 'offline';
  videosByLog?: typeof VIDEOS_BY_LOG;
  socialByLog?: typeof SOCIAL_BY_LOG;
}) {
  const fixture = useStoryBoardFixture();
  const ascents = useMemo(() => buildStoryAscents(fixture), [fixture]);
  const { i18n } = useTranslation('you');
  const { variant } = useTheme();
  const nativeRootHeader = useNativeRootHeader();
  const bottomInset = useStoryBottomInset();
  const { fontScale } = useWindowDimensions();
  const rowVideosOf = useStoryRowVideos();
  const socialWords = useSocialWords();
  const [headerHeight, setHeaderHeight] = useState(0);
  const [filters, setFilters] = useState<LogbookFilterState>(() => ({
    ...DEFAULT_LOGBOOK_FILTERS,
    includeSends: !fixture.attemptsOnly,
    includeAttempts: true,
    boardType: fixture.board.boardName,
    layoutIds: [fixture.board.layoutId],
  }));
  const changeFilters = useCallback(
    (patch: Partial<LogbookFilterState>) => setFilters((previous) => ({ ...previous, ...patch })),
    [],
  );
  const rows = useMemo(
    () =>
      buildLogbookListRows(state === 'ready' ? ascents.map((ascent) => ({ ...ascent, wall: fixture.label })) : [], {
        hasMore: false,
      }),
    [state, ascents, fixture.label],
  );
  const renderItem = useCallback(
    ({ item }: { item: LogbookScreenListRow }) => {
      if (item.type === 'divider') {
        return (
          <LogbookDayDividerView
            dayStartMs={item.dayStartMs}
            stats={item.stats}
            wallLabel={item.wallLabel}
            now={NOW}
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
          rowVideos={rowVideosOf(videosByLog[item.item.uuid])}
          social={socialWords(...(socialByLog[item.item.uuid] ?? NOTHING_SAID))}
        />
      );
    },
    [fontScale, rowVideosOf, videosByLog, socialWords, socialByLog],
  );
  const controls = (
    <LogbookChipRow
      pinned={['status', 'date', 'sort']}
      filters={filters}
      sort={DEFAULT_LOGBOOK_SORT}
      name=""
      viewerIsOwner
      gradeStops={[]}
      boardOptions={[]}
      locale={i18n.language}
      openRail={null}
      onOpenFilters={noop}
      onOpenCustomDates={noop}
      onToggleRail={noop}
      onChangeFilters={changeFilters}
      onChangeSort={noop}
      onOpenSetters={noop}
    />
  );
  return (
    <View style={{ flex: 1 }}>
      <LogbookView
        userId="story"
        viewerIsOwner
        hasComposedHeader
        controls={controls}
        header={
          <ProfileTopChromeView
            activeTab="logbook"
            displayName="Alex"
            onSelectTab={noop}
            onHeightChange={setHeaderHeight}
            accountAction={
              <UserAvatarToolbarActionView
                avatarName="Alex"
                variant={selectByVariant(variant, { material: 'material', liquidGlass: 'glass' } as const)}
                onPress={noop}
              />
            }
          >
            {controls}
          </ProfileTopChromeView>
        }
        headerMeasured={headerHeight > 0}
        nativeRootHeader={nativeRootHeader}
        headerHeight={headerHeight}
        scrollHeaderInset={nativeRootHeader ? headerHeight : 0}
        paddingBottom={bottomInset + 24}
        offline={{
          isOffline: state === 'offline',
          isBlocked: state === 'offline',
          reason: state === 'offline' ? 'offline' : null,
        }}
        isFiltered={!!fixture.attemptsOnly}
        listRows={rows}
        renderItem={renderItem}
        handleRetry={noop}
        handleRefresh={noop}
        handleEndReached={noop}
        handleClearFilters={noop}
        feed={{
          isPending: state === 'loading',
          isError: state === 'error',
          isRefetching: false,
          isFetchingNextPage: false,
        }}
      />
    </View>
  );
}
const stories: StoryModule = {
  title: 'You / Logbook',
  stories: {
    populated: {
      name: 'Logged climbs grouped by day',
      layout: 'fullscreen',
      tab: 'profile',
      render: () => <LogbookStory />,
    },
    videos: {
      name: 'Logs with videos, posted and private',
      layout: 'fullscreen',
      tab: 'profile',
      render: () => <LogbookStory videosByLog={VIDEOS_BY_LOG} />,
    },
    social: {
      name: 'Logs with likes, comments and videos',
      layout: 'fullscreen',
      tab: 'profile',
      render: () => <LogbookStory videosByLog={VIDEOS_BY_LOG} socialByLog={SOCIAL_BY_LOG} />,
    },
    empty: {
      name: 'No ascents yet',
      layout: 'fullscreen',
      tab: 'profile',
      render: () => <LogbookStory state="empty" />,
    },
    loading: {
      name: 'Loading ascents',
      layout: 'fullscreen',
      tab: 'profile',
      render: () => <LogbookStory state="loading" />,
    },
    error: {
      name: 'Could not load ascents',
      layout: 'fullscreen',
      tab: 'profile',
      render: () => <LogbookStory state="error" />,
    },
    offline: {
      name: 'Offline without saved ascents',
      layout: 'fullscreen',
      tab: 'profile',
      render: () => <LogbookStory state="offline" />,
    },
  },
};
export default stories;
