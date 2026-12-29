// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
const config = vi.hoisted(() => ({ left: 0, right: 0, variant: 'liquidGlass', os: 'ios' }));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: config.left, right: config.right }),
}));
vi.mock('react-native', async () => {
  const { createElement } = await import('react');
  const { flattenStyle } = await import('../../../../test/flatten-style');
  return {
    Platform: {
      get OS() {
        return config.os;
      },
    },
    StyleSheet: { create: <T,>(styles: T) => styles },
    View: ({ children, style }: { children?: ReactNode; style?: unknown }) =>
      createElement('div', { 'data-style': JSON.stringify(flattenStyle(style)) }, children),
    RefreshControl: () => null,
  };
});
vi.mock('react-native-paper', () => ({ Appbar: { Action: () => null, Content: () => null } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ variant: config.variant, systemColors: {}, actionColors: {} }),
}));
vi.mock('../../../hooks/use-native-root-header', () => ({ useNativeRootHeader: () => true }));
vi.mock('../use-story-bottom-inset', () => ({ useStoryBottomInset: () => 0, useStorySessionFooterBottom: () => 0 }));
vi.mock('../story-board-fixture', () => ({
  useStoryBoardFixture: () => ({ board: { boardName: 'kilter' }, label: 'Kilter', climbs: [{ uuid: 'one' }] }),
}));
vi.mock('../../fixtures/profile', () => ({ profileStoryData: () => ({}), profileFewSendsStoryData: () => ({}) }));
vi.mock('../../../components/climb-actions/climb-menu-items', () => ({ buildClimbMenuItems: () => [] }));
vi.mock('../../../components/play-drawer/play-drawer-menu-rows', () => ({ buildPlayDrawerMenuRows: () => [] }));
vi.mock('../../../components/ClimbListRow', () => ({ ClimbListRowView: () => null }));
vi.mock('../../../components/ClimbListItemContent', () => ({
  ClimbListItemContentView: () => null,
  ClimbSubtitleView: () => null,
  ClimbAscentStatusView: () => null,
}));
vi.mock('../StoryClimbRow', () => ({
  StoryClimbArtObserverProvider: ({ children }: { children: ReactNode }) => children,
  renderStoryClimbContent: () => null,
  StoryClimbThumbnail: () => null,
  StoryClimbGrade: () => null,
}));
vi.mock('../../../components/ClimbListRowSkeleton', () => ({ ClimbListRowSkeletonView: () => null }));
vi.mock('../../../components/chrome/MaterialAngleButton', () => ({ MaterialAngleButton: () => null }));
vi.mock('../../../components/search/ClimbTopChrome', () => ({ ClimbTopChromeView: () => null }));
vi.mock('../../../components/search/FilterChipRow', () => ({ FilterChipRow: () => null }));
vi.mock('../../../components/chrome/NativeRootHeader', () => ({ NativeRootHeader: () => null }));
vi.mock('../../../components/chrome/CollapsingLargeTitleHeader', () => ({ CollapsingLargeTitleHeader: () => null }));
vi.mock('../../../components/chrome/GlassActionToolbar', () => ({
  GlassActionToolbar: () => null,
  GlassToolbarAction: () => null,
}));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ formatGrade: String }) }));
vi.mock('../../../components/Avatar', () => ({ Avatar: () => null }));
vi.mock('../../../components/queue-control/WallStatusCapsuleView', () => ({ WallStatusCapsuleView: () => null }));
vi.mock('../../../components/Icon', () => ({ Icon: () => null }));
vi.mock('../../../components/Text', () => ({ Text: () => null }));
vi.mock('../../../components/climbs/ClimbsEmptyState', () => ({ ClimbsEmptyState: () => null }));
vi.mock('../../../components/user-drawer/UserAvatarToolbarActionView', () => ({
  UserAvatarToolbarActionView: () => null,
}));
vi.mock('../../../components/you/ProfileTopChromeView', () => ({ ProfileTopChromeView: () => null }));
vi.mock('../../../components/you/ProgressView', () => ({ ProgressView: () => <div data-testid="progress-content" /> }));
vi.mock('../../../components/you/LogbookImportCardView', () => ({ LogbookImportCardView: () => null }));
vi.mock('../../../components/playlist/PublicPlaylistsShelf', () => ({ PublicPlaylistsShelf: () => null }));
vi.mock('../../../components/climbs/ClimbsView', async () => {
  const { flattenStyle } = await import('../../../../test/flatten-style');
  return {
    ClimbsView: ({ clipStyle }: { clipStyle: unknown }) => (
      <div data-testid="climbs-content" data-style={JSON.stringify(flattenStyle(clipStyle))} />
    ),
  };
});
vi.mock('../../../hooks/use-glass-capability', () => ({ useGlassCapability: () => null }));
vi.mock('../StorySprayBoard', () => ({ StorySprayBoard: () => null }));
vi.mock('../StoryBoard', () => ({
  StoryBoard: ({ onReady }: { onReady: () => void }) => <button onClick={onReady}>Paint board</button>,
}));
vi.mock('../../../components/boards/BoardSummaryCard', () => ({
  BoardSummaryCardView: ({ thumbnail }: { thumbnail: ReactNode }) => thumbnail,
}));
vi.mock('../../../components/session-screen/RecordTopChrome', () => ({ RecordTopChromeView: () => null }));
vi.mock('../../../components/session-screen/RestTimerArmRow', () => ({ RestTimerArmRowView: () => null }));
vi.mock('../../../components/session-screen/SessionVisibilityRow', () => ({ SessionVisibilityRow: () => null }));
vi.mock('../../../components/queue-control/RestTimerSheetViews', () => ({ RestTimerLengthSettingView: () => null }));
vi.mock('../../../components/session-screen/pre-session/GeneratorPickerCard', () => ({
  GeneratorPickerCardView: () => null,
}));
vi.mock('../../../components/session-screen/pre-session/PreSessionHeaderView', () => ({
  PreSessionHeaderView: ({ board }: { board: ReactNode }) => board,
}));
vi.mock('../../../components/session-screen/pre-session/WorkoutPreviewSection', () => ({
  WorkoutPreviewSection: () => null,
}));
vi.mock('../../../components/session-screen/pre-session/WorkoutPreviewRow', () => ({
  WorkoutPreviewRowView: () => null,
}));
vi.mock('../../../components/session-screen/SessionStartFab', () => ({
  SessionStartFab: () => null,
  SESSION_START_FAB_HEIGHT: 48,
}));
vi.mock('../../../lib/climb-to-queue-item', () => ({ climbToQueueItem: () => ({}) }));
vi.mock('../../fixtures/workout', () => ({ buildStoryWorkout: () => ({ climbs: [], targetGrade: 10 }) }));
const scrollToOffset = vi.hoisted(() => vi.fn());
type WorkoutCaptureProps = {
  header: ReactNode;
  listRef: { current: unknown };
  listProps: {
    onLoad: () => void;
    onScroll?: (event: { nativeEvent: { contentOffset: { y: number } } }) => void;
  };
};
vi.mock('../../../components/session-screen/pre-session/PreSessionPresentation', () => ({
  PreSessionPresentation: ({ header, listRef, listProps }: WorkoutCaptureProps) => {
    const scroll = (y: number) => listProps.onScroll?.({ nativeEvent: { contentOffset: { y } } });
    const load = () => {
      listRef.current = {
        scrollToOffset,
        computeVisibleIndices: () => ({ startIndex: 0, endIndex: -1 }),
        getAbsoluteLastScrollOffset: () => 300,
        getFirstItemOffset: () => 1000,
        getWindowSize: () => ({ height: 678 }),
      };
      listProps.onLoad();
    };
    return (
      <div data-testid="workout-content">
        {header}
        <button onClick={load}>Load list</button>
        <button onClick={() => scroll(0)}>At top</button>
        <button onClick={() => scroll(150)}>At compact workout</button>
        <button onClick={() => scroll(202)}>After title collapse</button>
        <button onClick={() => scroll(300)}>At workout</button>
        <button onClick={() => scroll(380)}>At Play workout</button>
      </div>
    );
  },
}));
import workoutStories from '../../../components/session-screen/pre-session/WorkoutGenerator.stories';
import { ClimbsStory } from '../../../components/climbs/Climbs.stories';
import progressStories from '../../../components/you/Progress.stories';
const noop = () => {};
function styleOf(element: Element | null): Record<string, unknown> {
  expect(element).not.toBeNull();
  return JSON.parse(element?.getAttribute('data-style') ?? '{}') as Record<string, unknown>;
}
beforeEach(() => Object.assign(config, { left: 0, right: 0, variant: 'liquidGlass', os: 'ios' }));
describe('story content beside native navigation', () => {
  it.each([
    { left: 280, right: 0 },
    { left: 0, right: 84 },
  ])('keeps climb rows out of side chrome %j', (insets) => {
    Object.assign(config, insets);
    const { getByTestId } = render(<ClimbsStory scene="populated" onReady={noop} />);
    expect(styleOf(getByTestId('climbs-content'))).toMatchObject(insets);
  });
  it('releases the side clearance when the native layout returns to portrait', () => {
    config.left = 280;
    const { getByTestId, rerender } = render(<ClimbsStory scene="populated" onReady={noop} />);
    config.left = 0;
    rerender(<ClimbsStory scene="populated" onReady={noop} />);
    expect(styleOf(getByTestId('climbs-content'))).toMatchObject({ left: 0, right: 0 });
  });
  it.each([
    { os: 'ios', offset: 300, position: 'At workout' },
    { os: 'android', offset: 380, position: 'At Play workout' },
  ])('waits for the $os workout scroll before reporting capture readiness', ({ os, offset, position }) => {
    config.os = os;
    scrollToOffset.mockClear();
    const onReady = vi.fn();
    const { getByText } = render(workoutStories.stories.options.render({ onReady, onError: noop }));
    getByText('Paint board').click();
    getByText('Load list').click();
    expect(scrollToOffset).toHaveBeenCalledWith({ offset, animated: false });
    getByText('At top').click();
    if (os === 'android') {
      getByText('At workout').click();
    }
    expect(onReady).not.toHaveBeenCalled();
    getByText(position).click();
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it.each(['At compact workout', 'After title collapse'])(
    'waits for the board and compact scroll at %s',
    (position) => {
      scrollToOffset.mockClear();
      const onReady = vi.fn();
      const { getByText } = render(workoutStories.stories.compact.render({ onReady, onError: noop }));
      getByText('Load list').click();
      expect(scrollToOffset).not.toHaveBeenCalled();
      getByText('Paint board').click();
      expect(scrollToOffset).toHaveBeenCalledWith({ offset: 150, animated: false });
      getByText('At workout').click();
      expect(onReady).not.toHaveBeenCalled();
      getByText(position).click();
      expect(onReady).toHaveBeenCalledTimes(1);
    },
  );

  it('keeps the workout form inside the production session side clearance', () => {
    config.left = 280;
    const { getByTestId } = render(workoutStories.stories.volume.render({ onReady: noop, onError: noop }));
    expect(styleOf(getByTestId('workout-content').parentElement)).toMatchObject({
      paddingLeft: 280,
      paddingRight: 0,
      flex: 1,
    });
  });
  it('uses the production readable column for profile content under a sidebar', () => {
    config.left = 280;
    const story = progressStories.stories.overview;
    const { getByTestId } = render(story.render({ onReady: noop, onError: noop }));
    expect(styleOf(getByTestId('progress-content').parentElement)).toMatchObject({
      paddingLeft: 280,
      paddingRight: 0,
      maxWidth: 952,
      flex: 1,
    });
  });
});
