import { createContext, useCallback, useContext, useMemo } from 'react';
import { View } from 'react-native';
import { selectByVariant } from '../../theme/variants';
import { useTheme as usePaperTheme } from 'react-native-paper';
import { STORY_CLIMBS } from '../../dev/fixtures/climbs';
import { StoryBoard } from '../../dev/stories/StoryBoard';
import { useStoryArtReadiness } from '../../dev/stories/StoryPage';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useTheme } from '../../providers/theme-provider';
import { WallStatusScene } from '../board-presence/WallStatus.stories';
import { BoardCarouselView } from '../board-discovery/BoardCarouselView';
import {
  BoardDiscoveryCardView,
  type BoardDiscoveryCardViewProps,
  type DiscoveryBoardItem,
} from '../board-discovery/BoardDiscoveryCardView';
import { OnboardingBoardStepView } from './OnboardingBoardStepView';
import { OnboardingPromptView } from './OnboardingPromptView';
const noop = () => {};
const EMPTY_BOARD = { ...STORY_CLIMBS[0], frames: '' };
const ReadyContext = createContext<{ onDisplayed: (key: string) => void; onError: (error: unknown) => void }>({
  onDisplayed: noop,
  onError: noop,
});
const BOARD_ITEMS: DiscoveryBoardItem[] = [
  {
    key: 'home',
    boardName: 'kilter',
    layoutId: 8,
    sizeId: 21,
    setIds: '26,27',
    title: 'Garage Homewall',
    subtitle: '10 x 10',
    isViewerOwner: true,
  },
  {
    key: 'gym',
    boardName: 'kilter',
    layoutId: 1,
    sizeId: 10,
    setIds: '1,20',
    title: 'Crux Kilter Original',
    subtitle: 'Crux · 12 x 12',
  },
];
// Cast, not String(): iOS system colours are PlatformColor objects, and the
// route passes them through the same way (app/onboarding.tsx).
function useOnboardingColors() {
  const { systemColors, variant } = useTheme();
  const paper = usePaperTheme();
  return {
    iconColor: selectByVariant(variant, { material: paper.colors.primary, liquidGlass: systemColors.accent }) as string,
    bodyColor: selectByVariant(variant, {
      material: paper.colors.onSurfaceVariant,
      liquidGlass: systemColors.secondaryLabel,
    }) as string,
    backgroundColor: selectByVariant(variant, {
      material: paper.colors.background,
      liquidGlass: systemColors.background,
    }) as string,
  };
}
function WelcomeStory({ onReady, onError }: StoryRenderControls) {
  return (
    <OnboardingPromptView
      onContinue={noop}
      onImageDisplayed={onReady}
      onImageError={onError}
      {...useOnboardingColors()}
    />
  );
}
/** A card whose board art reports when it has painted, so the capture waits for it. */
function StoryCard(props: Omit<BoardDiscoveryCardViewProps, 'boardImage'>) {
  const { onDisplayed, onError } = useContext(ReadyContext);
  const { item } = props;
  const onReady = useCallback(() => onDisplayed(item.key), [item.key, onDisplayed]);
  const board = useMemo(
    () => ({ boardName: item.boardName, layoutId: item.layoutId, sizeId: item.sizeId, setIds: item.setIds, angle: 40 }),
    [item.boardName, item.layoutId, item.sizeId, item.setIds],
  );
  return (
    <BoardDiscoveryCardView
      {...props}
      boardImage={
        <View style={{ width: '100%', height: '100%' }}>
          <StoryBoard climb={EMPTY_BOARD} board={board} onReady={onReady} onError={onError} />
        </View>
      }
    />
  );
}
const BOARD_KEYS = BOARD_ITEMS.map((item) => item.key);
function BoardStepWithBoards({ onReady, onError }: StoryRenderControls) {
  const { bodyColor, backgroundColor } = useOnboardingColors();
  const onDisplayed = useStoryArtReadiness(BOARD_KEYS, onReady);
  const observer = useMemo(() => ({ onDisplayed, onError }), [onDisplayed, onError]);
  return (
    <ReadyContext value={observer}>
      <OnboardingBoardStepView
        bodyColor={bodyColor}
        backgroundColor={backgroundColor}
        carousel={<BoardCarouselView Card={StoryCard} items={BOARD_ITEMS} onSelect={noop} />}
        isLoading={false}
        offlineDownloadsEnabled
        onSkipUnusable={null}
        onFindBoard={noop}
      />
    </ReadyContext>
  );
}
function BoardStepWithoutBoards({ offline }: { offline: boolean }) {
  const { bodyColor, backgroundColor } = useOnboardingColors();
  return (
    <OnboardingBoardStepView
      bodyColor={bodyColor}
      backgroundColor={backgroundColor}
      carousel={null}
      isLoading={false}
      offlineDownloadsEnabled
      onSkipUnusable={offline ? noop : null}
      onFindBoard={noop}
    />
  );
}
const stories: StoryModule = {
  title: 'Onboarding / Welcome',
  stories: {
    boardHistory: {
      name: 'Live board history',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <WallStatusScene {...controls} />,
    },
    welcome: {
      name: 'Live board history introduction',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <WelcomeStory {...controls} />,
    },
    boardStep: {
      name: 'Board step, with boards',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <BoardStepWithBoards {...controls} />,
    },
    boardStepEmpty: {
      name: 'Board step, no boards yet',
      layout: 'fullscreen',
      render: () => <BoardStepWithoutBoards offline={false} />,
    },
    boardStepOffline: {
      name: 'Board step, offline with nothing to pick',
      layout: 'fullscreen',
      render: () => <BoardStepWithoutBoards offline />,
    },
  },
};
export default stories;
